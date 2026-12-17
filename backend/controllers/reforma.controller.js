/**
 * Controller da Reforma Tributária — expõe o motor de simulação (Simples: normal × híbrido).
 * Stateless: recebe os parâmetros da empresa e devolve a simulação ano a ano.
 */
const reformaSim = require('../modulos/reforma/reforma-simulacao.service');
const reformaDoc = require('../modulos/reforma/reforma-documento.service');
const reformaDocV2 = require('../modulos/reforma/documento-v2');
const reformaComunicado = require('../modulos/reforma/reforma-comunicado.service');
const reformaPerfil = require('../modulos/reforma/reforma-perfil.service');
const reformaEnq = require('../modulos/reforma/reforma-enquadramento.service');
const reformaReceita = require('../modulos/reforma/reforma-receita.service');
const reformaAnexoCfop = require('../modulos/reforma/reforma-anexo-cfop.service');
const empresasService = require('../services/empresas.service');
const { pool } = require('../config/database');
const reformaAuditoriaJob = require('../modulos/reforma/reforma-auditoria-job.service');
const documentoV3 = require('../modulos/reforma/documento-v3');
const documentoV3Job = require('../modulos/reforma/documento-v3/job-cache');
const { nomeArquivoDiagnosticoReforma } = require('../modulos/reforma/nome-arquivo-reforma');
const { limiteCompetenciaDemo } = require('../nucleo/tenant/demo-periodo');
const cnpjTechConfig = require('../modulos/reforma/cnpj-tech-config.service');
const cnpjTecnicoSimulador = require('../modulos/reforma/cnpj-tecnico-simulador.service');

async function exigirClientePf(req) {
  const userId = req.user?.id;
  if (!userId) throw Object.assign(new Error('Não autenticado.'), { status: 401 });
  const empresaId = Number(req.params.empresaId);
  if (!Number.isInteger(empresaId) || empresaId <= 0) {
    throw Object.assign(new Error('empresaId inválido.'), { status: 400 });
  }
  const empresa = await empresasService.buscarPorId(empresaId, userId, { dbPool: req.db?.tenant });
  if (!empresa) throw Object.assign(new Error('Cliente não encontrado.'), { status: 404 });
  if (!['PF', 'PF_CEI'].includes(empresa.tipo_pessoa)) {
    throw Object.assign(new Error('O Simulador CNPJ Técnico exige um cliente cadastrado por CPF.'), { status: 422 });
  }
  return { empresaId, userId };
}

async function buscarCnpjTech(req, res) {
  try {
    const { empresaId } = await exigirClientePf(req);
    const out = await cnpjTechConfig.buscar(empresaId, { dbPool: req.db?.tenant });
    res.setHeader('Cache-Control', 'no-store, private');
    return res.json(out);
  } catch (err) {
    return res.status(err.status || 500).json({ error: err.message || 'Erro ao carregar o Simulador CNPJ Técnico.' });
  }
}

async function salvarCnpjTech(req, res) {
  try {
    const { empresaId, userId } = await exigirClientePf(req);
    const out = await cnpjTechConfig.salvar(empresaId, userId, req.body || {}, { dbPool: req.db?.tenant });
    res.setHeader('Cache-Control', 'no-store, private');
    return res.json(out);
  } catch (err) {
    return res.status(err.status || 500).json({ error: err.message || 'Erro ao salvar o Simulador CNPJ Técnico.' });
  }
}

async function catalogosCnpjTecnico(req, res) {
  try {
    await exigirClientePf(req);
    res.setHeader('Cache-Control', 'private, max-age=3600');
    return res.json(cnpjTecnicoSimulador.catalogos());
  } catch (err) {
    return res.status(err.status || 500).json({ error: err.message || 'Erro ao carregar os catálogos do CNPJ Técnico.' });
  }
}

async function simularCnpjTecnico(req, res) {
  try {
    const { empresaId, userId } = await exigirClientePf(req);
    const salvo = await cnpjTechConfig.salvar(empresaId, userId, req.body || {}, { dbPool: req.db?.tenant });
    const simulacao = cnpjTecnicoSimulador.simular(salvo.dados);
    res.setHeader('Cache-Control', 'no-store, private');
    return res.json({ ...salvo, simulacao });
  } catch (err) {
    return res.status(err.status || 500).json({ error: err.message || 'Erro ao simular o CNPJ Técnico.' });
  }
}

function competenciaReforma(req, valor = null) {
  const pedida = String(valor || '').replace(/\D/g, '');
  const limite = limiteCompetenciaDemo(req);
  if (!limite) return /^\d{6}$/.test(pedida) ? pedida : null;
  return /^\d{6}$/.test(pedida) && pedida <= limite ? pedida : limite;
}

/** Opções da 3.001. Tenant e pool vêm do middleware — nunca são escolhidos aqui. */
function opcoesV3(req) {
  if (!req.user?.id) throw Object.assign(new Error('Não autenticado.'), { status: 401 });
  const empresaId = Number(req.params.empresaId);
  if (!Number.isInteger(empresaId) || empresaId <= 0) {
    throw Object.assign(new Error('empresaId inválido'), { status: 400 });
  }
  const dbPool = req.db?.tenant;
  const tenantSlug = String(req.tenant?.slug || '').trim();
  if (!dbPool || !tenantSlug) {
    throw Object.assign(new Error('Tenant não resolvido para a versão 3.001.'), { status: 400 });
  }
  const filialId = Number(req.query?.empresaFilialId);
  const lp = String(req.query?.includeLucroPresumido || '').toLowerCase();
  return {
    dbPool,
    tenantSlug,
    empresaId,
    empresaFilialId: Number.isInteger(filialId) && filialId > 0 ? filialId : null,
    includeLucroPresumido: lp === '1' || lp === 'true' || lp === 'sim',
    userId: req.user.id,
    competenciaSolicitada: competenciaReforma(req, req.query?.mesReferencia),
  };
}

/** Erro de dado ausente é 404/422; o resto é 500. Nunca devolve documento pela metade. */
function statusV3(err) {
  if (err?.status) return err.status;
  const msg = String(err?.message || '');
  if (msg.includes('EMPRESA_AUSENTE')) return 404;
  if (msg.includes('SEM_FATURAMENTO') || msg.includes('SEM_NOTAS') || msg.includes('SEM_ITENS')) return 422;
  if (msg.includes('MODO_INVALIDO') || msg.includes('FORMATO_INVALIDO')
    || msg.includes('FILIAL_IGUAL_MATRIZ') || msg.includes('FILIAL_RAIZ_DIVERGENTE')) return 400;
  return 500;
}

function numeroDecimalInformado(valor, campo) {
  if (valor === null || valor === undefined || String(valor).trim() === '') return null;
  const texto = String(valor).trim();
  const normalizado = texto.includes(',')
    ? texto.replace(/\./g, '').replace(',', '.')
    : texto;
  const numero = Number(normalizado);
  if (!Number.isFinite(numero) || numero < 0) {
    throw Object.assign(new Error(`${campo} inválido.`), { status: 400 });
  }
  return numero;
}

function tributosManuaisLp(body = {}) {
  const iss = numeroDecimalInformado(body.issPercentual, 'ISS');
  const icms = numeroDecimalInformado(body.icmsValor, 'ICMS');
  const ipi = numeroDecimalInformado(body.ipiValor, 'IPI');
  if (iss !== null && (iss < 2 || iss > 5 || !Number.isInteger(iss * 100))) {
    throw Object.assign(new Error('ISS deve estar entre 2,00% e 5,00%, com até duas casas decimais.'),
      { status: 400 });
  }
  const paraCentavos = (valor, campo) => {
    if (valor === null) return null;
    const centavos = Math.round(valor * 100);
    if (!Number.isSafeInteger(centavos) || Math.abs((valor * 100) - centavos) > 1e-7) {
      throw Object.assign(new Error(`${campo} deve ter no máximo duas casas decimais.`), { status: 400 });
    }
    return centavos;
  };
  return Object.freeze({
    issPercentualBp: iss === null ? null : Math.round(iss * 100),
    icmsValorMesCentavos: paraCentavos(icms, 'ICMS'),
    ipiValorMesCentavos: paraCentavos(ipi, 'IPI'),
  });
}

/** POST .../lucro-presumido/simular — cálculo isolado, sem alterar o cache/PDF V3. */
async function simularLucroPresumido(req, res) {
  try {
    const opcoes = opcoesV3(req);
    const resultado = await documentoV3.simularLucroPresumido({
      dbPool: opcoes.dbPool,
      tenantSlug: opcoes.tenantSlug,
      empresaId: opcoes.empresaId,
      userId: opcoes.userId,
      competenciaSolicitada: opcoes.competenciaSolicitada,
      tributosManuais: tributosManuaisLp(req.body || {}),
    });
    res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, private');
    return res.json(resultado);
  } catch (err) {
    console.error('[reforma-lp-simular] falha:', err.message || err);
    return res.status(statusV3(err)).json({ error: err.message || 'Erro ao calcular o Lucro Presumido.' });
  }
}

/** GET .../documento-html-v3?modo=tela|pdf — quem decide o modo é o servidor. */
async function documentoHtmlV3(req, res) {
  try {
    const modo = String(req.query?.modo || 'tela').toLowerCase();
    const formato = documentoV3.exigirFormato(req.query?.formato || 'detalhado');
    if (!documentoV3.MODOS.includes(modo)) throw new Error(`DOCUMENTO_V3_MODO_INVALIDO: ${modo}`);
    const opcoes = opcoesV3(req);
    const rel = await documentoV3Job.obterOuEnfileirar({
      pool: opcoes.dbPool, tenantSlug: opcoes.tenantSlug, empresaId: opcoes.empresaId,
      empresaFilialId: opcoes.empresaFilialId,
      includeLucroPresumido: opcoes.includeLucroPresumido,
      userId: opcoes.userId, competencia: opcoes.competenciaSolicitada, modo, formato,
    });
    res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, private');
    return res.status(rel.status === 'pronto' ? 200 : 202).json(rel);
  } catch (err) {
    console.error('[reforma-html-v3] falha:', err.message || err);
    return res.status(statusV3(err)).json({ error: err.message || 'Erro ao montar a versão 3.001.' });
  }
}

async function recarregarDocumentoHtmlV3(req, res) {
  try {
    const modo = String(req.query?.modo || 'tela').toLowerCase();
    const formato = documentoV3.exigirFormato(req.query?.formato || 'detalhado');
    if (!documentoV3.MODOS.includes(modo)) throw new Error(`DOCUMENTO_V3_MODO_INVALIDO: ${modo}`);
    const opcoes = opcoesV3(req);
    const rel = await documentoV3Job.obterOuEnfileirar({
      pool: opcoes.dbPool, tenantSlug: opcoes.tenantSlug, empresaId: opcoes.empresaId,
      empresaFilialId: opcoes.empresaFilialId,
      includeLucroPresumido: opcoes.includeLucroPresumido,
      userId: opcoes.userId, competencia: opcoes.competenciaSolicitada, modo, formato, forcar: true,
    });
    res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, private');
    return res.status(rel.status === 'pronto' ? 200 : 202).json(rel);
  } catch (err) {
    console.error('[reforma-html-v3-recarregar] falha:', err.message || err);
    return res.status(statusV3(err)).json({ error: err.message || 'Erro ao recarregar a versão 3.001.' });
  }
}

/** GET .../documento-v3 — PDF da 3.001. */
async function documentoV3Pdf(req, res) {
  try {
    const opcoes = opcoesV3(req);
    const formato = documentoV3.exigirFormato(req.query?.formato || 'detalhado');
    const cached = await documentoV3Job.obterPronto({ pool: opcoes.dbPool,
      empresaId: opcoes.empresaId, empresaFilialId: opcoes.empresaFilialId,
      includeLucroPresumido: opcoes.includeLucroPresumido,
      competencia: opcoes.competenciaSolicitada, modo: 'pdf', formato });
    if (cached.status !== 'pronto') {
      return res.status(409).json({ error: 'A análise ainda não está pronta. Aguarde a conclusão.',
        status: cached.status });
    }
    const empresa = await empresasService.buscarIdentificacaoPorId(
      opcoes.empresaId,
      opcoes.userId,
      { dbPool: opcoes.dbPool }
    );
    if (!empresa) {
      return res.status(404).json({ error: 'Empresa não encontrada neste escritório.' });
    }
    let empresaFilial = null;
    if (opcoes.empresaFilialId) {
      empresaFilial = await empresasService.buscarIdentificacaoPorId(
        opcoes.empresaFilialId,
        opcoes.userId,
        { dbPool: opcoes.dbPool }
      );
    }
    const nomeArquivo = nomeArquivoDiagnosticoReforma(empresa, opcoes.empresaId, empresaFilial);
    const pdf = await documentoV3.gerarPdfDeHtml(cached.html);
    res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, private');
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `attachment; filename="${nomeArquivo}"`);
    return res.send(pdf);
  } catch (err) {
    console.error('[reforma-pdf-v3] falha:', err.message || err);
    return res.status(statusV3(err)).json({ error: err.message || 'Erro ao gerar o PDF da 3.001.' });
  }
}

/** PDF do cliente usa o documento v2. REFORMA_PDF_V2=0 volta ao gerador anterior. */
function docMotor() {
  return reformaDocV2.usarV2() ? reformaDocV2 : reformaDoc;
}

/** POST /reforma/simular — body: { receitaBruta12m, anexo, aliquotaEfetivaDAS, percB2B, percInsumosCreditaveis, fatorAliquota?, creditoAdquirente?, hibridoCompetitivo? } */
async function simular(req, res) {
  try {
    const b = req.body || {};
    const resultado = reformaSim.simular({
      receitaBruta12m: Number(b.receitaBruta12m) || 0,
      anexo: b.anexo || 'III',
      aliquotaEfetivaDAS: Number(b.aliquotaEfetivaDAS) || 0,
      percB2B: Number(b.percB2B) || 0,
      percInsumosCreditaveis: Number(b.percInsumosCreditaveis) || 0,
      aliquotaReferencia: b.aliquotaReferencia || undefined,
      fatorAliquota: b.fatorAliquota != null ? Number(b.fatorAliquota) : undefined,
      creditoAdquirente: b.creditoAdquirente,
      hibridoCompetitivo: b.hibridoCompetitivo,
    });
    res.json(resultado);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
}

/** GET /reforma/parametros — devolve os parâmetros (alíquotas ano a ano + repartição) para a tela. */
async function parametros(req, res) {
  try {
    res.json(reformaSim.getParams());
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
}

/**
 * GET /reforma/empresa/:empresaId/dados?anexo=I
 * Pré-preenche o simulador com dados reais (RBT12, anexo do cadastro, % B2B por valor).
 */
async function dadosEmpresa(req, res) {
  try {
    const empresaId = Number(req.params.empresaId);
    if (!empresaId) return res.status(400).json({ error: 'empresaId inválido' });

    let cfg = null;
    try {
      const cfgRes = await pool.query(
        'SELECT anexo, perc_b2b, perc_insumos, perc_b2b_manual, mes_referencia FROM empresa_reforma_config WHERE empresa_id = $1',
        [empresaId]
      );
      cfg = cfgRes.rows[0] || null;
    } catch (_) {
      try {
        const cfgRes = await pool.query(
          'SELECT anexo, perc_b2b, perc_insumos, perc_b2b_manual FROM empresa_reforma_config WHERE empresa_id = $1',
          [empresaId]
        );
        cfg = cfgRes.rows[0] || null;
      } catch (_) {
        const cfgRes = await pool.query(
          'SELECT anexo, perc_b2b, perc_insumos FROM empresa_reforma_config WHERE empresa_id = $1',
          [empresaId]
        );
        cfg = cfgRes.rows[0] || null;
      }
    }

    const empresa = await empresasService.buscarPorId(empresaId, req.user?.id);
    const anexosCadastro = reformaAnexoCfop.anexosDoCadastro(empresa);
    const anexoCadastro = anexosCadastro[0] || null;

    // Anexo: query (UI) > config Reforma salva > cadastro da empresa (Anexo I–V) > III
    // Se cadastro tem múltiplos anexos, a query/config não “mata” a lista — devolve todos.
    const anexo = req.query.anexo || cfg?.anexo || anexoCadastro || 'III';

    const pa = await reformaReceita.resolverPeriodoApuracao(pool, empresaId, {
      competenciaMaxima: limiteCompetenciaDemo(req),
    });
    const rbt = await reformaReceita.calcularRbt12(pool, empresaId, pa);
    const rbt12 = Math.round(rbt.rbt12);
    const fonteReceita = rbt.fonte;

    const mesKey = pa ? String(pa) : null;
    let receitaMes = 0;
    if (mesKey) {
      const mapa = await reformaReceita.mapaReceitaNotas(pool, empresaId, [mesKey]);
      receitaMes = Number(mapa[mesKey]) || 0;
      if (!receitaMes) {
        const pg = await reformaReceita.mapaReceitaPgdas(pool, empresaId, [mesKey]);
        receitaMes = Number(pg[mesKey]) || 0;
      }
    }
    const fat = reformaReceita.resolverFaturamentoMes({ pa, receitaMes, rbt12 });

    const compsAnalise = (rbt.janela && rbt.janela.length) ? rbt.janela.map(String) : (mesKey ? [mesKey] : []);
    let tipoDoc = compsAnalise.length
      ? await reformaAnexoCfop.analisarReceitaPorTipoDocumento(pool, empresaId, compsAnalise)
      : { porFamilia: { I: 0, II: 0, servico: 0 } };
    if (mesKey && !(tipoDoc.porFamilia.I || tipoDoc.porFamilia.II || tipoDoc.porFamilia.servico)) {
      const soPa = await reformaAnexoCfop.analisarReceitaPorTipoDocumento(pool, empresaId, [mesKey]);
      if (soPa.porFamilia.I || soPa.porFamilia.II || soPa.porFamilia.servico) tipoDoc = soPa;
    }
    const tipoDocMes = mesKey
      ? await reformaAnexoCfop.analisarReceitaPorTipoDocumento(pool, empresaId, [mesKey])
      : tipoDoc;
    const remapAno = reformaAnexoCfop.remapearMercadoriaParaCadastro(tipoDoc.porFamilia, anexosCadastro);
    const remapMes = reformaAnexoCfop.remapearMercadoriaParaCadastro(
      (tipoDocMes.porFamilia.I || tipoDocMes.porFamilia.II || tipoDocMes.porFamilia.servico)
        ? tipoDocMes.porFamilia
        : tipoDoc.porFamilia,
      anexosCadastro
    );
    const porFamiliaDas = remapMes.porFamilia;
    const porFamiliaCenarios = remapAno.porFamilia;

    const dasCalc = reformaAnexoCfop.calcularDasPorTipoDocumento({
      rbt12,
      faturamentoMes: receitaMes > 0 ? receitaMes : fat.faturamentoMes,
      anexosCadastro: anexosCadastro.length ? anexosCadastro : [anexo],
      porFamilia: porFamiliaDas,
      porFamiliaCenarios,
      anexosRelatorio: null,
    });
    // Checkboxes do PDF: sempre os anexos do cadastro (Automático = todos)
    const anexosParaRelatorio = (anexosCadastro.length ? anexosCadastro : [anexo])
      .map((a) => reformaAnexoCfop.normalizarAnexo(a))
      .filter(Boolean);

    const gaps = await reformaReceita.detectarCompetenciasFaltantes(pool, empresaId);

    const perfil = await reformaPerfil.calcularPerfilTomadores(pool, empresaId, {
      competencias: rbt.janela || [],
    });
    const { percB2B, percB2BOrigem } = reformaPerfil.resolverPercB2B(cfg, perfil);
    try {
      await reformaEnq.ensureIbgeCache();
    } catch (_) { /* ok */ }
    const atividadesCnae = reformaEnq.cruzarAtividadesComNotas(
      reformaEnq.classificarCnaes(empresa || {}),
      porFamiliaDas,
    );
    const enquadramento = reformaEnq.escolherEnquadramentoAtivo(atividadesCnae, empresa || {});
    const insumosDefault = reformaSim.defaultInsumosCreditaveis(
      enquadramento.perfilId,
      dasCalc.anexoPrincipal || anexo
    );
    const percInsumos = cfg?.perc_insumos != null ? Number(cfg.perc_insumos) : insumosDefault;
    const percInsumosOrigem = cfg?.perc_insumos != null ? 'manual' : 'premissa_perfil';
    const { aliquotaEfetiva, faixa } = dasCalc.segregacaoOk
      ? { aliquotaEfetiva: dasCalc.aliquotaEfetiva, faixa: dasCalc.faixa }
      : reformaSim.aliquotaEfetivaSimples(rbt12, anexo);

    res.json({
      anexo: dasCalc.anexoPrincipal || anexo,
      anexos: anexosCadastro.length ? anexosCadastro : [anexo],
      anexoCadastro,
      anexosCadastro,
      anexoSugerido: anexoCadastro,
      detalheAnexos: dasCalc.detalheAnexos,
      alertaAnexo: dasCalc.alertaAnexo,
      segregacaoOk: dasCalc.segregacaoOk,
      multiCenario: !!dasCalc.multiCenario,
      notaCenarios: dasCalc.notaCenarios || null,
      anexosParaRelatorio,
      porFamiliaTipoDoc: porFamiliaDas,
      configSalva: !!cfg,
      receitaBruta12m: rbt12,
      periodoApuracao: pa,
      rbt12Meses: rbt.meses,
      faturamentoMes: fat.faturamentoMes,
      fonteFatMes: fat.fonteFatMes,
      labelFatMes: fat.labelFatMes,
      dasMes: dasCalc.dasMes,
      aliquotaEfetivaDAS: aliquotaEfetiva,
      faixa,
      percB2B,
      percB2Bderivado: perfil.percB2Bderivado,
      percB2BOrigem,
      percB2BManual: cfg?.perc_b2b_manual === true,
      mesReferencia: (() => {
        const m = String(cfg?.mes_referencia || '').replace(/\D/g, '');
        return /^\d{6}$/.test(m) ? m : null;
      })(),
      percInsumos,
      percInsumosOrigem,
      insumosDefault,
      notasClassificaveis: perfil.notasTotal,
      notasTotal: perfil.notasTotal,
      notasPJ: perfil.notasPJ,
      notasPF: perfil.notasPF,
      notasSemTomador: perfil.notasSemTomador,
      valorTotal: perfil.valorTotal,
      valorPJ: perfil.valorPJ,
      valorB2C: perfil.valorB2C,
      fonteReceita,
      metodoB2B: perfil.metodo,
      competenciasFaltantes: gaps.faltantes || [],
      enquadramento,
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
}

/** POST /reforma/empresa/:empresaId/config — salva anexo + % B2B + % insumos + mês referência. */
async function salvarConfig(req, res) {
  try {
    const empresaId = Number(req.params.empresaId);
    if (!empresaId) return res.status(400).json({ error: 'empresaId inválido' });
    const { anexo, percB2B, percInsumos, percB2BManual, mesReferencia } = req.body || {};
    // Termômetro PJ: ao salvar % B2B, marca override manual (senão as notas ganham no PDF).
    // percB2BManual === false → volta ao Auto das notas.
    const manualExplicit = percB2BManual === false || percB2BManual === true || percB2BManual === 0 || percB2BManual === 1;
    const setManual = manualExplicit
      ? !!percB2BManual
      : (percB2B != null && percB2B !== '');

    // null, vazio ou 'auto' voltam ao automático; AAAAMM fixa o mês.
    let mesRefDb = null;
    if (mesReferencia !== undefined) {
      const raw = mesReferencia == null || mesReferencia === '' || String(mesReferencia).toLowerCase() === 'auto'
        ? ''
        : String(mesReferencia).replace(/\D/g, '');
      mesRefDb = /^\d{6}$/.test(raw) ? raw : null;
    }

    try {
      await pool.query(
        `INSERT INTO empresa_reforma_config (empresa_id, anexo, perc_b2b, perc_insumos, perc_b2b_manual, mes_referencia, atualizado_em)
         VALUES ($1, $2, $3, $4, $5, $6, NOW())
         ON CONFLICT (empresa_id) DO UPDATE SET
           anexo = COALESCE(EXCLUDED.anexo, empresa_reforma_config.anexo),
           perc_b2b = COALESCE(EXCLUDED.perc_b2b, empresa_reforma_config.perc_b2b),
           perc_insumos = COALESCE(EXCLUDED.perc_insumos, empresa_reforma_config.perc_insumos),
           perc_b2b_manual = $5,
           mes_referencia = CASE WHEN $7::boolean THEN EXCLUDED.mes_referencia ELSE empresa_reforma_config.mes_referencia END,
           atualizado_em = NOW()`,
        [
          empresaId,
          anexo || null,
          percB2B != null && percB2B !== '' ? Number(percB2B) : null,
          percInsumos != null && percInsumos !== '' ? Number(percInsumos) : null,
          setManual,
          mesReferencia !== undefined ? mesRefDb : null,
          mesReferencia !== undefined,
        ]
      );
    } catch (e) {
      const msg = String(e.message || '');
      if (msg.includes('mes_referencia')) {
        // Coluna ainda não migrada — salva sem mês.
        await pool.query(
          `INSERT INTO empresa_reforma_config (empresa_id, anexo, perc_b2b, perc_insumos, perc_b2b_manual, atualizado_em)
           VALUES ($1, $2, $3, $4, $5, NOW())
           ON CONFLICT (empresa_id) DO UPDATE SET
             anexo = COALESCE(EXCLUDED.anexo, empresa_reforma_config.anexo),
             perc_b2b = COALESCE(EXCLUDED.perc_b2b, empresa_reforma_config.perc_b2b),
             perc_insumos = COALESCE(EXCLUDED.perc_insumos, empresa_reforma_config.perc_insumos),
             perc_b2b_manual = $5,
             atualizado_em = NOW()`,
          [
            empresaId,
            anexo || null,
            percB2B != null && percB2B !== '' ? Number(percB2B) : null,
            percInsumos != null && percInsumos !== '' ? Number(percInsumos) : null,
            setManual,
          ]
        );
      } else if (msg.includes('perc_b2b_manual')) {
        await pool.query(
          `INSERT INTO empresa_reforma_config (empresa_id, anexo, perc_b2b, perc_insumos, atualizado_em)
           VALUES ($1, $2, $3, $4, NOW())
           ON CONFLICT (empresa_id) DO UPDATE SET
             anexo = EXCLUDED.anexo, perc_b2b = EXCLUDED.perc_b2b,
             perc_insumos = EXCLUDED.perc_insumos, atualizado_em = NOW()`,
          [
            empresaId,
            anexo || null,
            percB2B != null && percB2B !== '' ? Number(percB2B) : null,
            percInsumos != null && percInsumos !== '' ? Number(percInsumos) : null,
          ]
        );
      } else {
        throw e;
      }
    }
    res.json({
      ok: true,
      percB2BManual: setManual,
      mesReferencia: mesReferencia !== undefined ? mesRefDb : undefined,
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
}

/** GET /reforma/empresa/:empresaId/documento — PDF "Carta + Análise" da reforma para o cliente.
 * Query: anexoRelatorio=auto|II|II,III · mesReferencia=AAAAMM|auto.
 */
function parseDocumentoQuery(req) {
  const arRaw = String(req.query.anexoRelatorio || 'auto').trim();
  const anexoRelatorio = (!arRaw || arRaw.toLowerCase() === 'auto')
    ? 'auto'
    : arRaw.toUpperCase().replace(/\s+/g, '');
  const mesRaw = String(req.query.mesReferencia || '').trim();
  const competenciaReferencia = competenciaReforma(req, mesRaw);
  const includeAuditoria = ['1', 'true', 'sim'].includes(
    String(req.query.includeAuditoria || '').trim().toLowerCase()
  );
  return { anexoRelatorio, competenciaReferencia, includeAuditoria };
}

async function documento(req, res) {
  try {
    const userId = req.user?.id;
    if (!userId) return res.status(401).json({ error: 'Não autenticado.' });
    const empresaId = Number(req.params.empresaId);
    if (!empresaId) return res.status(400).json({ error: 'empresaId inválido' });
    console.log(`[reforma-pdf] início empresa=${empresaId} tenant=${req.tenant?.slug || '?'} user=${userId}`);
    const { anexoRelatorio, competenciaReferencia, includeAuditoria } = parseDocumentoQuery(req);
    const rel = await docMotor().gerarDocumentoPdf(userId, empresaId, req.tenant?.slug, {
      anexoRelatorio,
      competenciaReferencia,
      includeAuditoria,
      tenantPool: req.db?.tenant,
    });
    if (!rel) return res.status(404).json({ error: 'Empresa não encontrada.' });
    // Sem cache: o mesmo GET reaproveitava um PDF antigo.
    res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, private');
    res.setHeader('Pragma', 'no-cache');
    res.setHeader('Expires', '0');
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `attachment; filename="${rel.nomeArquivo}"`);
    console.log(`[reforma-pdf] ok empresa=${empresaId} bytes=${rel.buffer?.length || 0} file=${rel.nomeArquivo} v=${rel.versao || 'v1'}`);
    return res.send(rel.buffer);
  } catch (err) {
    console.error(`[reforma-pdf] falha:`, err.message || err);
    if (err.code === 'nao_mapeado' || err.status === 422) {
      return res.status(422).json({
        error: err.message,
        erro: 'nao_mapeado',
        ...(err.payload || {}),
      });
    }
    return res.status(err.status || 500).json({ error: err.message || 'Erro ao gerar o documento da reforma.' });
  }
}

/** GET /reforma/empresa/:empresaId/documento-html — HTML idêntico ao PDF (corpo) p/ hub com tokens. */
async function documentoHtml(req, res) {
  try {
    const userId = req.user?.id;
    if (!userId) return res.status(401).json({ error: 'Não autenticado.' });
    const empresaId = Number(req.params.empresaId);
    if (!empresaId) return res.status(400).json({ error: 'empresaId inválido' });
    const { anexoRelatorio, competenciaReferencia, includeAuditoria } = parseDocumentoQuery(req);
    const rel = await docMotor().gerarDocumentoHtml(userId, empresaId, req.tenant?.slug, {
      anexoRelatorio,
      competenciaReferencia,
      includeAuditoria,
      tenantPool: req.db?.tenant,
      temaHub: true,
    });
    if (!rel) return res.status(404).json({ error: 'Empresa não encontrada.' });
    res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, private');
    return res.json(rel);
  } catch (err) {
    console.error(`[reforma-html] falha:`, err.message || err);
    if (err.code === 'nao_mapeado' || err.status === 422) {
      return res.status(422).json({
        error: err.message,
        erro: 'nao_mapeado',
        ...(err.payload || {}),
      });
    }
    return res.status(err.status || 500).json({ error: err.message || 'Erro ao gerar o documento da reforma.' });
  }
}

/** GET .../auditoria-resumo — inicia em background e permite polling curto. */
async function auditoriaResumo(req, res) {
  try {
    const userId = req.user?.id;
    if (!userId) return res.status(401).json({ error: 'Não autenticado.' });
    const empresaId = Number(req.params.empresaId);
    if (!empresaId) return res.status(400).json({ error: 'empresaId inválido' });
    const tenantSlug = req.tenant?.slug;
    if (!tenantSlug || !req.db?.tenant) return res.status(400).json({ error: 'Tenant inválido.' });
    const { competenciaReferencia } = parseDocumentoQuery(req);
    const existente = reformaAuditoriaJob.obter(tenantSlug, empresaId, competenciaReferencia);
    const persistido = existente ? null : await reformaAuditoriaJob.buscarPersistido(req.db.tenant, empresaId, competenciaReferencia);
    const resultado = persistido
      ? { status: 'pronto', anexo: persistido, origem: 'cache' }
      : (existente
        ? reformaAuditoriaJob.publico(existente)
        : (req.method === 'POST'
          ? reformaAuditoriaJob.iniciar({ userId, empresaId, tenantSlug, competenciaReferencia, tenantPool: req.db.tenant })
          : { status: 'ausente' }));
    res.setHeader('Cache-Control', 'no-store');
    return res.status(resultado.status === 'processando' ? 202 : 200).json(resultado);
  } catch (err) {
    return res.status(500).json({ error: err.message || 'Erro ao preparar a auditoria.' });
  }
}

/** GET /reforma/empresa/:empresaId/relatorio — JSON do mesmo motor do PDF (hub nativo, estilo Auditoria). */
async function relatorio(req, res) {
  try {
    const userId = req.user?.id;
    if (!userId) return res.status(401).json({ error: 'Não autenticado.' });
    const empresaId = Number(req.params.empresaId);
    if (!empresaId) return res.status(400).json({ error: 'empresaId inválido' });
    const { anexoRelatorio, competenciaReferencia } = parseDocumentoQuery(req);
    const dados = await reformaDoc.montarDados(userId, empresaId, {
      anexoRelatorio,
      competenciaReferencia,
    });
    if (!dados) return res.status(404).json({ error: 'Empresa não encontrada.' });

    const gate = reformaEnq.podeGerarPdf(dados.enquadramento);
    if (!gate.ok) {
      return res.status(422).json({
        error: 'Atividade não mapeada no catálogo da Reforma (LC 214).',
        erro: 'nao_mapeado',
        ...(gate.payload || dados.enquadramento?.naoMapeado || {}),
        cnae: gate.payload?.cnae || dados.cnae || null,
        atividade: gate.payload?.atividade || dados.atividade || null,
      });
    }

    res.setHeader('Cache-Control', 'no-store');
    return res.json(dados);
  } catch (err) {
    console.error(`[reforma-relatorio] falha:`, err.message || err);
    return res.status(err.status || 500).json({ error: err.message || 'Erro ao montar o relatório.' });
  }
}

/** GET /reforma/empresa/:empresaId/comunicado-html — preview do comunicado de estratégias. */
async function comunicadoHtml(req, res) {
  try {
    const userId = req.user?.id;
    if (!userId) return res.status(401).json({ error: 'Não autenticado.' });
    const empresaId = Number(req.params.empresaId);
    if (!empresaId) return res.status(400).json({ error: 'empresaId inválido' });
    const rel = await reformaComunicado.gerarDocumentoHtml(userId, empresaId, req.tenant?.slug);
    if (!rel) return res.status(404).json({ error: 'Empresa não encontrada.' });
    res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, private');
    return res.json(rel);
  } catch (err) {
    console.error('[reforma-comunicado-html] falha:', err.message || err);
    return res.status(err.status || 500).json({ error: err.message || 'Erro ao gerar o comunicado.' });
  }
}

/** GET /reforma/empresa/:empresaId/comunicado — PDF do comunicado de estratégias. */
async function comunicado(req, res) {
  try {
    const userId = req.user?.id;
    if (!userId) return res.status(401).json({ error: 'Não autenticado.' });
    const empresaId = Number(req.params.empresaId);
    if (!empresaId) return res.status(400).json({ error: 'empresaId inválido' });
    const rel = await reformaComunicado.gerarDocumentoPdf(userId, empresaId, req.tenant?.slug);
    if (!rel) return res.status(404).json({ error: 'Empresa não encontrada.' });
    res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, private');
    res.setHeader('Pragma', 'no-cache');
    res.setHeader('Expires', '0');
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `attachment; filename="${rel.nomeArquivo}"`);
    return res.send(rel.buffer);
  } catch (err) {
    console.error('[reforma-comunicado-pdf] falha:', err.message || err);
    return res.status(err.status || 500).json({ error: err.message || 'Erro ao gerar o PDF do comunicado.' });
  }
}

module.exports = {
  simular,
  parametros,
  dadosEmpresa,
  salvarConfig,
  documento,
  documentoHtml,
  auditoriaResumo,
  relatorio,
  comunicadoHtml,
  comunicado,
  documentoHtmlV3,
  recarregarDocumentoHtmlV3,
  documentoV3Pdf,
  simularLucroPresumido,
  buscarCnpjTech,
  salvarCnpjTech,
  catalogosCnpjTecnico,
  simularCnpjTecnico,
};
