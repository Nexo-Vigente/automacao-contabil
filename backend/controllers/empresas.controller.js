/**
 * Controller: cadastro de empresas.
 */
const empresasService = require('../services/empresas.service');
const obrigacoesService = require('../services/obrigacoes.service');
const logger = require('../utils/logger');

const { tenantDbFromReq } = require('../utils/resolveDb');

function tenantDb(req) {
  return tenantDbFromReq(req);
}

/**
 * GET /api/empresas
 * Lista empresas do usuário autenticado.
 */
async function listar(req, res) {
  try {
    const userId = req.user?.id;
    if (!userId) {
      return res.status(401).json({ error: 'Usuário não autenticado.' });
    }
    
    const lista = await empresasService.listar(userId, tenantDb(req));
    return res.json(lista);
  } catch (err) {
    logger.error('EMPRESAS_LISTAR', err.message, req);
    return res.status(500).json({ error: 'Erro ao listar empresas.' });
  }
}

/**
 * GET /api/empresas/:id
 * Retorna uma empresa completa por id (para tela de detalhe).
 */
async function buscarPorId(req, res) {
  const id = parseInt(req.params.id, 10);
  if (isNaN(id)) return res.status(400).json({ error: 'ID inválido.' });
  const userId = req.user?.id;
  if (!userId) return res.status(401).json({ error: 'Usuário não autenticado.' });
  try {
    const empresa = await empresasService.buscarPorId(id, userId, tenantDb(req));
    if (!empresa) return res.status(404).json({ error: 'Empresa não encontrada.' });
    return res.json(empresa);
  } catch (err) {
    logger.error('EMPRESAS_BUSCAR', err.message, req);
    return res.status(500).json({ error: 'Erro ao buscar empresa.' });
  }
}

/**
 * DELETE /api/empresas/:id
 * Exclui PERMANENTEMENTE uma empresa do banco de dados (apenas se pertencer ao usuário).
 */
async function excluir(req, res) {
  const id = parseInt(req.params.id, 10);
  if (isNaN(id)) return res.status(400).json({ error: 'ID inválido.' });
  
  const userId = req.user?.id;
  if (!userId) {
    return res.status(401).json({ error: 'Usuário não autenticado.' });
  }
  
  try {
    const ok = await empresasService.excluir(id, userId, tenantDb(req));
    if (!ok) return res.status(404).json({ error: 'Empresa não encontrada.' });
    logger.request(req, 'EMPRESAS_EXCLUIR', [`Empresa ID: ${id}`]);
    return res.status(204).send();
  } catch (err) {
    logger.error('EMPRESAS_EXCLUIR', err.message, req);
    const status = err.status || 500;
    return res.status(status).json({ error: err.message || 'Erro ao excluir empresa.' });
  }
}

/**
 * POST /api/empresas
 * Cadastra uma empresa (body com dados mapeados da Receita) e vincula ao usuário.
 */
async function criar(req, res) {
  const userId = req.user?.id;
  if (!userId) {
    return res.status(401).json({ error: 'Usuário não autenticado.' });
  }

  try {
    const row = await empresasService.criar(req.body, userId, tenantDb(req));
    logger.request(req, 'EMPRESAS_CRIAR', [
      `Documento: ${['PF', 'PF_CEI'].includes(req.body?.tipo_pessoa) ? 'CPF' : (req.body?.cnpj || '—')}`,
      `Razão social: ${(req.body?.razao_social || '').substring(0, 50)}`,
      `Empresa ID: ${row?.id}`,
    ]);
    return res.status(201).json(row);
  } catch (err) {
    logger.error('EMPRESAS_CRIAR', err.message, req);
    if (err.code === '23505') {
      return res.status(409).json({ error: 'Documento já cadastrado.' });
    }
    const status = err.status || 500;
    return res.status(status).json({ error: err.message || 'Erro ao cadastrar empresa.' });
  }
}

/**
 * GET /api/empresas/:id/obrigacoes
 * Lista obrigações acessórias da empresa (federal, estadual, municipal, trabalhista).
 */
async function getObrigacoes(req, res) {
  const id = parseInt(req.params.id, 10);
  if (isNaN(id)) return res.status(400).json({ error: 'ID inválido.' });
  const userId = req.user?.id;
  if (!userId) return res.status(401).json({ error: 'Usuário não autenticado.' });
  try {
    const lista = await obrigacoesService.listarPorEmpresa(id, userId);
    return res.json(lista);
  } catch (err) {
    logger.error('EMPRESAS_OBRIGACOES', err.message, req);
    return res.status(500).json({ error: 'Erro ao listar obrigações.' });
  }
}

/**
 * PUT /api/empresas/:id
 * Atualiza dados da empresa (QSA, contato, endereço, regime, etc.).
 */
async function atualizar(req, res) {
  const id = parseInt(req.params.id, 10);
  if (isNaN(id)) return res.status(400).json({ error: 'ID inválido.' });
  const userId = req.user?.id;
  if (!userId) return res.status(401).json({ error: 'Usuário não autenticado.' });
  try {
    const empresa = await empresasService.atualizar(id, userId, req.body || {}, tenantDb(req));
    if (!empresa) return res.status(404).json({ error: 'Empresa não encontrada.' });
    logger.request(req, 'EMPRESAS_ATUALIZAR', [`Empresa ID: ${id}`]);
    return res.json(empresa);
  } catch (err) {
    logger.error('EMPRESAS_ATUALIZAR', err.message, req);
    return res.status(err.status || 500).json({ error: err.message || 'Erro ao atualizar empresa.' });
  }
}

function bufferDoPdfBody(body) {
  const b64 = body && body.arquivoBase64;
  if (!b64 || typeof b64 !== 'string') {
    const err = new Error('Envie o PDF da relação (arquivoBase64).');
    err.status = 400;
    throw err;
  }
  try {
    return Buffer.from(b64.replace(/^data:[^,]*,/, ''), 'base64');
  } catch (_) {
    const err = new Error('Arquivo inválido.');
    err.status = 400;
    throw err;
  }
}

/**
 * POST /api/empresas/lote/preview
 * Extrai a relação e classifica (novo / já existe / CPF) — sem gravar.
 */
async function lotePreview(req, res) {
  const userId = req.user?.id;
  if (!userId) return res.status(401).json({ error: 'Usuário não autenticado.' });
  try {
    const { validarPdf } = require('../nucleo/seguranca/arquivo-seguro');
    const empresaLote = require('../services/empresa-lote.service');
    const buffer = bufferDoPdfBody(req.body);
    validarPdf(buffer);
    const out = await empresaLote.previewDePdf(buffer, tenantDb(req));
    logger.request(req, 'EMPRESAS_LOTE_PREVIEW', [
      `PDF: ${(req.body.nome || '—').toString().slice(0, 80)}`,
      `Total: ${out.resumo.total} · novos: ${out.resumo.novos} · já: ${out.resumo.ja_existe} · ignorados: ${out.resumo.ignorados}`,
    ]);
    return res.json(out);
  } catch (err) {
    logger.error('EMPRESAS_LOTE_PREVIEW', err.message, req);
    return res.status(err.status || 500).json({ error: err.message || 'Erro no preview do lote.' });
  }
}

/**
 * POST /api/empresas/lote/aplicar
 * Consulta CNPJ (BrasilAPI ou CNPJá) e cadastra os novos; opcionalmente preenche nº pasta.
 */
async function loteAplicar(req, res) {
  const userId = req.user?.id;
  if (!userId) return res.status(401).json({ error: 'Usuário não autenticado.' });
  try {
    const { validarPdf } = require('../nucleo/seguranca/arquivo-seguro');
    const empresaLote = require('../services/empresa-lote.service');
    const receitaService = require('../services/receita.service');
    const buffer = bufferDoPdfBody(req.body);
    validarPdf(buffer);
    const atualizarNumeros = req.body.atualizarNumeros !== false;
    const quadro_id = req.body.quadro_id || null;
    const fonte_cnpj = receitaService.normalizarFonte(req.body.fonte_cnpj || req.body.fonteCnpj);
    const out = await empresaLote.aplicarDePdf(buffer, userId, {
      ...tenantDb(req),
      atualizarNumeros,
      quadro_id,
      fonte_cnpj,
    });
    logger.request(req, 'EMPRESAS_LOTE_APLICAR', [
      `PDF: ${(req.body.nome || '—').toString().slice(0, 80)}`,
      `Fonte: ${fonte_cnpj}`,
      `Criadas: ${out.resumo.criadas} · nº atualizados: ${out.resumo.numeros_atualizados} · erros: ${out.resumo.erros}`,
    ]);
    return res.json(out);
  } catch (err) {
    logger.error('EMPRESAS_LOTE_APLICAR', err.message, req);
    return res.status(err.status || 500).json({ error: err.message || 'Erro ao aplicar o lote.' });
  }
}

/**
 * POST /api/empresas/lote/aplicar-um
 * Cadastra uma empresa do preview (CNPJ + nº pasta + fonte_cnpj).
 */
async function loteAplicarUm(req, res) {
  const userId = req.user?.id;
  if (!userId) return res.status(401).json({ error: 'Usuário não autenticado.' });
  try {
    const empresaLote = require('../services/empresa-lote.service');
    const receitaService = require('../services/receita.service');
    const cnpj = String(req.body?.cnpj || req.body?.documento || '').replace(/\D/g, '');
    if (cnpj.length !== 14) {
      return res.status(400).json({ error: 'Informe um CNPJ com 14 dígitos.' });
    }
    const fonte_cnpj = receitaService.normalizarFonte(req.body?.fonte_cnpj || req.body?.fonteCnpj);
    const out = await empresaLote.aplicarUma(
      {
        cnpj,
        numero_empresa: req.body?.numero_empresa,
        nome_pdf: req.body?.nome_pdf,
        fonte_cnpj,
      },
      userId,
      {
        ...tenantDb(req),
        quadro_id: req.body?.quadro_id || null,
        fonte_cnpj,
      }
    );
    logger.request(req, 'EMPRESAS_LOTE_UMA', [
      `CNPJ: ${cnpj}`,
      `Nº: ${req.body?.numero_empresa || '—'}`,
      `Fonte: ${fonte_cnpj}`,
      `Ação: ${out.acao}`,
      `Empresa ID: ${out.empresa_id || '—'}`,
    ]);
    return res.status(out.acao === 'criada' ? 201 : 200).json(out);
  } catch (err) {
    logger.error('EMPRESAS_LOTE_UMA', err.message, req);
    return res.status(err.status || 500).json({ error: err.message || 'Erro ao cadastrar empresa.' });
  }
}

module.exports = {
  listar,
  buscarPorId,
  excluir,
  criar,
  atualizar,
  getObrigacoes,
  lotePreview,
  loteAplicar,
  loteAplicarUm,
};
