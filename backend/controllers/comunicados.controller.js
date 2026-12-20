'use strict';

const service = require('../modulos/comunicados/comunicados.service');
const iaService = require('../modulos/comunicados/comunicados-ia.service');
const pesquisaService = require('../modulos/comunicados/comunicados-pesquisa.service');
const empresasService = require('../services/empresas.service');
const iaConfigService = require('../modulos/cps/escritorio-ia-config.service');
const { estimateCostUsd } = require('../config/openai-leis-assistente-models');
const logger = require('../utils/logger');
const consultorUsoService = require('../services/consultor-uso.service');

function db(req) { return req.db?.tenant; }
function uid(req) { return req.user?.id; }
function enviarErro(req, res, err, evento) {
  const status = err.status || 500;
  if (status >= 500) logger.error(evento, err.message, req);
  return res.status(status).json({ error: err.message || 'Erro na Central de Comunicados.', code: err.code });
}

async function registrarUsoIa(pool, userId, modelo, usage = {}) {
  const prompt = Math.max(0, Number.parseInt(usage.prompt_tokens, 10) || 0);
  const completion = Math.max(0, Number.parseInt(usage.completion_tokens, 10) || 0);
  const total = Math.max(0, Number.parseInt(usage.total_tokens, 10) || prompt + completion);
  const custo = estimateCostUsd(modelo, usage);
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await client.query(`INSERT INTO openai_usage_events
      (user_id, model, source, prompt_tokens, completion_tokens, total_tokens, cost_usd)
      VALUES ($1,$2,'comunicados',$3,$4,$5,$6)`, [userId, modelo, prompt, completion, total, custo]);
    await client.query(`UPDATE users SET
      openai_spend_usd_lifetime=COALESCE(openai_spend_usd_lifetime,0)+$2::numeric,
      openai_input_tokens_lifetime=COALESCE(openai_input_tokens_lifetime,0)+$3,
      openai_output_tokens_lifetime=COALESCE(openai_output_tokens_lifetime,0)+$4
      WHERE id=$1`, [userId, custo, prompt, completion]);
    await client.query('COMMIT');
  } catch (e) {
    await client.query('ROLLBACK').catch(() => {});
    throw e;
  } finally { client.release(); }
}

async function listar(req, res) {
  try { return res.json({ itens: await service.listar(db(req), req.query.tipo) }); }
  catch (e) { return enviarErro(req, res, e, 'COMUNICADOS_LISTAR'); }
}
async function buscar(req, res) {
  try { return res.json(await service.buscar(db(req), req.params.id)); }
  catch (e) { return enviarErro(req, res, e, 'COMUNICADOS_BUSCAR'); }
}
async function criar(req, res) {
  try { return res.status(201).json(await service.criar(db(req), uid(req), req.body)); }
  catch (e) { return enviarErro(req, res, e, 'COMUNICADOS_CRIAR'); }
}
async function atualizar(req, res) {
  try { return res.json(await service.atualizar(db(req), uid(req), req.params.id, req.body)); }
  catch (e) { return enviarErro(req, res, e, 'COMUNICADOS_ATUALIZAR'); }
}
async function gravarModelo(req, res) {
  try {
    const modelo = await service.gravarModelo(db(req), uid(req), req.params.id, req.body);
    return res.status(req.params.id ? 200 : 201).json(modelo);
  } catch (e) { return enviarErro(req, res, e, 'COMUNICADOS_GRAVAR_MODELO'); }
}
async function salvarModelo(req, res) {
  try { return res.status(201).json(await service.salvarComoModelo(db(req), uid(req), req.params.id, req.body)); }
  catch (e) { return enviarErro(req, res, e, 'COMUNICADOS_MODELO'); }
}
async function aplicarModelo(req, res) {
  try { return res.status(201).json(await service.aplicarModelo(db(req), uid(req), req.params.id, req.body)); }
  catch (e) { return enviarErro(req, res, e, 'COMUNICADOS_APLICAR_MODELO'); }
}
async function duplicarModelo(req, res) {
  try { return res.status(201).json(await service.duplicarModelo(db(req), uid(req), req.params.id)); }
  catch (e) { return enviarErro(req, res, e, 'COMUNICADOS_DUPLICAR_MODELO'); }
}
async function restaurar(req, res) {
  try { return res.json(await service.restaurarVersao(db(req), uid(req), req.params.id, req.params.versaoId)); }
  catch (e) { return enviarErro(req, res, e, 'COMUNICADOS_RESTAURAR'); }
}
async function preview(req, res) {
  try {
    const html = await service.preview(db(req), uid(req), req.params.id, req.tenant?.slug);
    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    res.setHeader('Content-Security-Policy', "default-src 'none'; img-src data:; style-src 'unsafe-inline'");
    return res.send(html);
  } catch (e) { return enviarErro(req, res, e, 'COMUNICADOS_PREVIEW'); }
}
async function previewLive(req, res) {
  try {
    const empresaId = req.body?.empresa_id || null;
    if (empresaId) {
      const empresa = await empresasService.buscarPorId(empresaId, uid(req), { dbPool: db(req) });
      if (!empresa) return res.status(404).json({ error: 'Empresa não encontrada neste escritório.' });
    }
    const html = await service.montarHtml(db(req), uid(req), {
      id: null,
      empresa_id: empresaId,
      competencia: req.body?.competencia || null,
      nome: String(req.body?.nome || 'Novo comunicado').slice(0, 160),
      conteudo: req.body?.conteudo || {},
      indicadores: req.body?.indicadores || [],
    }, req.tenant?.slug);
    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    res.setHeader('Content-Security-Policy', "default-src 'none'; img-src data:; style-src 'unsafe-inline'");
    return res.send(html);
  } catch (e) { return enviarErro(req, res, e, 'COMUNICADOS_PREVIEW_LIVE'); }
}
async function gerarPdf(req, res) {
  try {
    const out = await service.gerarPdf(db(req), uid(req), req.params.id, req.tenant?.slug);
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `attachment; filename="${out.nomeArquivo}"`);
    res.setHeader('X-Comunicado-Geracao', String(out.geracaoId));
    return res.send(out.pdf);
  } catch (e) { return enviarErro(req, res, e, 'COMUNICADOS_PDF'); }
}
async function baixarGeracao(req, res) {
  try {
    const out = await service.baixarGeracao(db(req), req.params.id);
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `attachment; filename="${out.nome_arquivo}"`);
    return res.send(out.pdf);
  } catch (e) { return enviarErro(req, res, e, 'COMUNICADOS_PDF_HISTORICO'); }
}
async function ia(req, res) {
  try {
    // Registra no cofre somente a chave do tenant atual; nunca usa cache/chave de outro slug.
    await iaConfigService.obterConfig(req.db.central, req.tenant.id, req.tenant.slug);
    const c = await service.buscar(db(req), req.params.id);
    const empresa = c.empresa_id
      ? await empresasService.buscarPorId(c.empresa_id, uid(req), { dbPool: db(req) })
      : null;
    const pesquisarTema = !req.body?.bloco_id && req.body?.pesquisar !== false;
    const pesquisa = pesquisarTema ? await pesquisaService.pesquisar({
      tenant: req.tenant,
      db: req.db,
      instrucao: req.body?.instrucao,
      empresa,
      competencia: c.competencia,
      usuario: req.user,
      userId: uid(req),
    }) : null;
    const sugestao = await iaService.sugerir({
      tenantSlug: req.tenant.slug,
      instrucao: req.body?.instrucao,
      alvoId: req.body?.bloco_id || null,
      conteudoAtual: c.conteudo,
      empresa,
      competencia: c.competencia,
      indicadores: c.indicadores,
      pesquisa: pesquisa?.texto || null,
    });
    const salvo = await service.atualizar(db(req), uid(req), c.id, { conteudo: sugestao.conteudo }, {
      origem: 'ia', instrucaoResumo: req.body?.instrucao, modeloIa: sugestao.modelo, usoIa: sugestao.usage,
    });
    try { await registrarUsoIa(db(req), uid(req), sugestao.modelo, sugestao.usage); }
    catch (_) { /* infraestrutura antiga sem ledger: versão já guarda usage */ }
    if (pesquisa) await consultorUsoService.registrar({
      db: req.db,
      modelo: pesquisa.modelo,
      tokensEntrada: pesquisa.usage.prompt_tokens,
      tokensSaida: pesquisa.usage.completion_tokens,
      buscas: pesquisa.ferramentas.filter((nome) => nome === 'web_search').length,
    }).catch(() => {});
    return res.json({
      ...salvo,
      modelo_ia: sugestao.modelo,
      usage: sugestao.usage,
      pesquisa: pesquisa ? { modelo: pesquisa.modelo, ferramentas: pesquisa.ferramentas, usage: pesquisa.usage } : null,
    });
  } catch (e) { return enviarErro(req, res, e, 'COMUNICADOS_IA'); }
}

module.exports = {
  listar, buscar, criar, atualizar, gravarModelo, salvarModelo, aplicarModelo, duplicarModelo,
  restaurar, preview, previewLive, gerarPdf, baixarGeracao, ia,
};
