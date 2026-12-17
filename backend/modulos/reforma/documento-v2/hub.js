/**
 * Entrada hub — PDF / HTML Reforma **v2** (código novo).
 *
 * - Bases: dados-v2.js (catalogo / mapa / cfop / ncm *_v2.json)
 * - Enquadramento/fator CNAE: classificar-cnae-v2 + catalogo-cnae-status-v2 (sem motor antigo)
 * - Empresa: empresa-leve-v2.js (sem montarDados legado)
 * - Faturamento: faturamento-leve-v2.js (RBT12 via reforma-receita)
 * - Resumo hoje: resumo-hoje-v2.js (+ DAS/alíquota)
 * - Composição DAS: composicao-das-v2.js (partilha tributos)
 * - Tabela Simples: tabela-simples-v2.js (faixas por anexo)
 * - Base simulação: C0 (partilha + progressão CBS/IBS)
 * - Emissão: C0D (por CNAE) — **acima do B0** (tabela RBT12) · ver docs/modulos/REFORMA_PDF_V2_REESTRUTURA.md
 * - Clientes: C0T (top tomadores) — **entre C0D e B0**
 * - Enquadramento: C0E (fator/redutor + badge Dúvida/Classificado)
 * - O que muda: C1 (1 ilustração HOJE→DEPOIS)
 * - Simulação: C2 motor por fatos (simulacao-motor-v2) — ver docs/modulos/REFORMA_PDF_V2_REESTRUTURA.md
 * - Fornecedores: C3 (top) — **após C2**
 * - Crédito compras: C4 (matriz + híbrido com crédito) — **após C3**
 * - Anexo LC 214: páginas após o cliente (`documento-anexo-lc214-v2/`) — escape REFORMA_PDF_ANEXO_LC214=0
 * - Auditoria: tipagem A/B/C do módulo Auditoria Fiscal (`documento-auditoria-v2/`) — escape REFORMA_PDF_AUDITORIA=0
 * - Blocos: blocos-ativos.js
 *
 * Monólito `reforma-documento.service.js` = LEGADO (consulta). Não editar para o PDF novo.
 * Escape: REFORMA_PDF_V2=0 → controller volta ao legado.
 */
'use strict';

const { montarHtml, idsAtivos } = require('./montar');
const { pacoteBasesV2, resumoBases } = require('./dados-v2');
const { carregarEmpresaLeve } = require('./empresa-leve-v2');
const { carregarFaturamentoLeve } = require('./faturamento-leve-v2');
const { carregarResumoHoje } = require('./resumo-hoje-v2');
const { montarComposicaoDas } = require('./composicao-das-v2');
const { montarTabelasSimples } = require('./tabela-simples-v2');
const { carregarEmissaoCnaeLeve } = require('./emissao-cnae-leve-v2');
const { montarEnquadramentoLeve } = require('./enquadramento-leve-v2');
const { carregarTopTomadoresLeve } = require('./tomadores-leve-v2');
const { carregarTopFornecedoresLeve } = require('./fornecedores-leve-v2');
const { carregarCreditoComprasLeve } = require('./credito-compras-leve-v2');
const { montarSimulacaoV2 } = require('./simulacao-v2');
const auditoriaV2 = require('../documento-auditoria-v2');
const anexoLc214V2 = require('../documento-anexo-lc214-v2');
const auditoriaJob = require('../reforma-auditoria-job.service');

const BASE_HTML_TTL_MS = 15 * 60 * 1000;
const baseHtmlCache = new Map();

function chaveBase(tenantSlug, empresaId, opts = {}) {
  return [
    String(tenantSlug || '').toLowerCase(), Number(empresaId),
    String(opts.anexoRelatorio || 'auto').toUpperCase(),
    String(opts.competenciaReferencia || 'auto'), 'base-v1',
  ].join('|');
}

async function guardarBaseHtml(tenantPool, tenantSlug, empresaId, opts, html, meta = {}) {
  if (!tenantPool || !html) return;
  const fp = await auditoriaJob.fingerprint(tenantPool, empresaId, opts.competenciaReferencia || null);
  baseHtmlCache.set(chaveBase(tenantSlug, empresaId, opts), {
    html, meta, fingerprint: fp, criadoEm: Date.now(),
  });
}

async function obterBaseHtml(tenantPool, tenantSlug, empresaId, opts) {
  if (!tenantPool) return null;
  const key = chaveBase(tenantSlug, empresaId, opts);
  const item = baseHtmlCache.get(key);
  if (!item || Date.now() - item.criadoEm > BASE_HTML_TTL_MS) {
    baseHtmlCache.delete(key);
    return null;
  }
  const fp = await auditoriaJob.fingerprint(tenantPool, empresaId, opts.competenciaReferencia || null);
  if (fp !== item.fingerprint) {
    baseHtmlCache.delete(key);
    return null;
  }
  return item;
}

/** Injeta style + page(s) no HTML completo do cliente. */
function injetarPaginas(htmlCliente, { styleHtml, pageHtml }) {
  if (!pageHtml) return htmlCliente;
  let html = htmlCliente;
  if (styleHtml && html.includes('</head>')) {
    html = html.replace('</head>', `${styleHtml}</head>`);
  } else if (styleHtml) {
    html = `${styleHtml}${html}`;
  }
  if (html.includes('</body>')) {
    html = html.replace('</body>', `${pageHtml}</body>`);
  } else {
    html = `${html}${pageHtml}`;
  }
  return html;
}

/**
 * Ordem dos anexos após o PDF cliente:
 * 1) Anexo LC 214 (texto da lei)
 * 2) Auditoria fiscal (tipagem A/B/C — mesma lógica do módulo)
 */
async function anexarCapitulosExtras(htmlCliente, {
  userId, empresaId, tenantSlug, empresa, enquadramentoLeve, faturamento,
  includeAuditoria = false,
  competenciaReferencia = null,
  tenantPool = null,
}) {
  let html = htmlCliente;
  const meta = {
    blocosAnexoLc214: [],
    artigosLc214: [],
    blocosAuditoria: [],
    nDivergenciasAuditoria: 0,
  };

  if (process.env.REFORMA_PDF_ANEXO_LC214 !== '0') {
    const anexo = await anexoLc214V2.montarAnexo(userId, empresaId, tenantSlug, {
      empresa,
      enquadramentoLeve,
    });
    if (anexo?.pageHtml) {
      html = injetarPaginas(html, anexo);
      meta.blocosAnexoLc214 = anexo.ids || [];
      meta.artigosLc214 = anexo.nums || [];
    }
  }

  if (includeAuditoria && process.env.REFORMA_PDF_AUDITORIA !== '0') {
    const inicioAuditoria = Date.now();
    const pronto = auditoriaJob.obter(tenantSlug, empresaId, competenciaReferencia);
    const persistido = pronto?.status === 'pronto' ? null : await auditoriaJob.buscarPersistido(
      tenantPool || require('../../../config/database').obterPoolAtivo(), empresaId, competenciaReferencia
    );
    if (pronto?.status !== 'pronto' && !persistido) {
      const err = new Error('A Auditoria Fiscal ainda está sendo preparada. Aguarde a conclusão antes de gerar o PDF.');
      err.status = 409;
      throw err;
    }
    const aud = pronto?.status === 'pronto' ? pronto.anexo : persistido;
    if (aud?.pageHtml) {
      html = injetarPaginas(html, aud);
      meta.blocosAuditoria = aud.ids || [];
      meta.nDivergenciasAuditoria = aud.nDivergencias || 0;
    }
    console.log(`[reforma-v2] auditoria empresa=${empresaId} tenant=${tenantSlug} ms=${Date.now() - inicioAuditoria}`);
  }

  return { html, ...meta };
}

function slugArquivo(nome) {
  return String(nome || 'empresa')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-zA-Z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .toLowerCase() || 'empresa';
}

async function ctxDocumento(empresa, tenantSlug, opts = {}) {
  const inicioCtx = Date.now();
  const bases = pacoteBasesV2();
  const inicioFaturamento = Date.now();
  const faturamento = await carregarFaturamentoLeve(empresa.id, {
    competenciaReferencia: opts.competenciaReferencia || null,
    tenantPool: opts.tenantPool || null,
  });
  console.log(`[reforma-v2] ctx-faturamento empresa=${empresa.id} tenant=${tenantSlug} notas=${faturamento?.notasRows?.length || 0} ms=${Date.now() - inicioFaturamento}`);
  const resumoHoje = carregarResumoHoje({
    empresa,
    faturamento,
    competenciaReferencia: opts.competenciaReferencia || null,
    tenantPool: opts.tenantPool || null,
    anexoRelatorio: opts.anexoRelatorio || null,
  });
  const composicaoDas = montarComposicaoDas(resumoHoje);
  const tabelasSimples = montarTabelasSimples(resumoHoje);
  const inicioParalelo = Date.now();
  const naturezaCache = new Map();
  const [emissaoCnae, topTomadores] = await Promise.all([
    carregarEmissaoCnaeLeve({ empresa, faturamento, resumoHoje, notasRows: faturamento.notasRows }),
    carregarTopTomadoresLeve(empresa.id, {
      janela: faturamento?.janela || [],
      naturezaCache,
    }),
  ]);
  delete faturamento.notasRows;
  console.log(`[reforma-v2] ctx-paralelo empresa=${empresa.id} tenant=${tenantSlug} ms=${Date.now() - inicioParalelo}`);
  const enquadramentoLeve = montarEnquadramentoLeve({
    empresa,
    emissaoCnae,
  });
  const topFornecedores = await carregarTopFornecedoresLeve(empresa.id, {
    janela: faturamento?.janela || [],
    naturezaCache: topTomadores?.naturezaCache || naturezaCache,
  });
  const creditoCompras = await carregarCreditoComprasLeve(empresa.id, {
    janela: faturamento?.janela || [],
    naturezaCache: topFornecedores?.naturezaCache || topTomadores?.naturezaCache || naturezaCache,
  });
  const simulacao = montarSimulacaoV2({
    resumoHoje,
    composicaoDas,
    faturamento,
    enquadramentoLeve,
    emissaoCnae,
  });
  console.log(`[reforma-v2] ctx-total empresa=${empresa.id} tenant=${tenantSlug} ms=${Date.now() - inicioCtx}`);
  return {
    empresaNome: empresa.nome,
    empresa,
    tenantSlug,
    basesV2: bases,
    basesResumo: bases.resumo,
    faturamento,
    resumoHoje,
    composicaoDas,
    tabelasSimples,
    emissaoCnae,
    enquadramentoLeve,
    topTomadores,
    topFornecedores,
    creditoCompras,
    simulacao,
  };
}

async function gerarDocumentoPdf(userId, empresaId, tenantSlug, opts = {}) {
  const inicio = Date.now();
  if (opts.includeAuditoria === true) {
    const base = await obterBaseHtml(opts.tenantPool, tenantSlug, empresaId, opts);
    if (!base) {
      const err = new Error('A base da Reforma ainda não está preparada ou mudou. Abra/Recarregue a análise antes de gerar o PDF com auditoria.');
      err.status = 409;
      throw err;
    }
    const pronto = auditoriaJob.obter(tenantSlug, empresaId, opts.competenciaReferencia || null);
    const aud = pronto?.status === 'pronto' ? pronto.anexo : await auditoriaJob.buscarPersistido(
      opts.tenantPool, empresaId, opts.competenciaReferencia || null
    );
    if (!aud) {
      const err = new Error('A Auditoria Fiscal ainda está sendo preparada. Aguarde a conclusão antes de gerar o PDF.');
      err.status = 409;
      throw err;
    }
    const html = injetarPaginas(base.html, aud);
    const docPdf = require('../../cps/escritorio-documento-pdf.service');
    const pdf = await docPdf.htmlToPdf(html);
    console.log(`[reforma-v2] pdf-cache empresa=${empresaId} tenant=${tenantSlug} auditoria=1 ms=${Date.now() - inicio}`);
    return {
      buffer: pdf,
      nomeArquivo: `reforma-v2-${slugArquivo(base.meta.empresaNome)}.pdf`,
      versao: 'v2', blocos: base.meta.blocos || idsAtivos({}),
      blocosAnexoLc214: base.meta.blocosAnexoLc214 || [],
      artigosLc214: base.meta.artigosLc214 || [],
      blocosAuditoria: aud.ids || [], bases: resumoBases(),
    };
  }
  const empresa = await carregarEmpresaLeve(userId, empresaId);
  if (!empresa) return null;

  const ctx = await ctxDocumento(empresa, tenantSlug, opts);
  const htmlCliente = await montarHtml({
    tenantSlug,
    hubFragment: false,
    ctx,
  });
  const {
    html,
    blocosAuditoria,
    blocosAnexoLc214,
    artigosLc214,
  } = await anexarCapitulosExtras(htmlCliente, {
    userId,
    empresaId,
    tenantSlug,
    empresa,
    enquadramentoLeve: ctx.enquadramentoLeve,
    faturamento: ctx.faturamento,
    includeAuditoria: opts.includeAuditoria === true,
    competenciaReferencia: opts.competenciaReferencia || null,
  });
  const docPdf = require('../../cps/escritorio-documento-pdf.service');
  const pdf = await docPdf.htmlToPdf(html);
  console.log(`[reforma-v2] pdf empresa=${empresaId} tenant=${tenantSlug} auditoria=${opts.includeAuditoria === true ? 1 : 0} ms=${Date.now() - inicio}`);

  return {
    buffer: pdf,
    nomeArquivo: `reforma-v2-${slugArquivo(empresa.nome)}.pdf`,
    versao: 'v2',
    blocos: idsAtivos({}),
    blocosAnexoLc214,
    artigosLc214,
    blocosAuditoria,
    bases: resumoBases(),
  };
}

async function gerarDocumentoHtml(userId, empresaId, tenantSlug, opts = {}) {
  const inicio = Date.now();
  if (opts.includeAuditoria === true) {
    const base = await obterBaseHtml(opts.tenantPool, tenantSlug, empresaId, opts);
    if (!base) {
      const err = new Error('A base da Reforma ainda não está preparada ou mudou. Abra/Recarregue a análise antes de adicionar a auditoria.');
      err.status = 409;
      throw err;
    }
    const pronto = auditoriaJob.obter(tenantSlug, empresaId, opts.competenciaReferencia || null);
    const aud = pronto?.status === 'pronto' ? pronto.anexo : await auditoriaJob.buscarPersistido(
      opts.tenantPool, empresaId, opts.competenciaReferencia || null
    );
    if (!aud) {
      const err = new Error('A Auditoria Fiscal ainda está sendo preparada.');
      err.status = 409;
      throw err;
    }
    return {
      ...base.meta.resposta,
      html: injetarPaginas(base.html, aud),
      blocosAuditoria: aud.ids || [],
    };
  }
  const empresa = await carregarEmpresaLeve(userId, empresaId);
  if (!empresa) return null;

  const ctx = await ctxDocumento(empresa, tenantSlug, opts);
  const htmlCliente = await montarHtml({
    tenantSlug,
    hubFragment: false,
    ctx,
  });
  const {
    html,
    blocosAuditoria,
    blocosAnexoLc214,
    artigosLc214,
  } = await anexarCapitulosExtras(htmlCliente, {
    userId,
    empresaId,
    tenantSlug,
    empresa,
    enquadramentoLeve: ctx.enquadramentoLeve,
    faturamento: ctx.faturamento,
    includeAuditoria: opts.includeAuditoria === true,
    competenciaReferencia: opts.competenciaReferencia || null,
  });

  const fat = ctx.faturamento;
  const resposta = {
    html,
    empresaNome: empresa.nome,
    meses: Array.isArray(fat?.meses) ? fat.meses : [],
    competencia: fat?.pa || ctx.resumoHoje?.competencia || null,
    versao: 'v2',
    documentoCompleto: true,
    blocos: idsAtivos({}),
    blocosAnexoLc214,
    artigosLc214,
    blocosAuditoria,
    bases: resumoBases(),
  };
  if (opts.includeAuditoria !== true) {
    await guardarBaseHtml(opts.tenantPool, tenantSlug, empresaId, opts, html, {
      empresaNome: empresa.nome,
      blocos: resposta.blocos,
      blocosAnexoLc214,
      artigosLc214,
      resposta: { ...resposta, html: undefined },
    });
  }
  console.log(`[reforma-v2] html empresa=${empresaId} tenant=${tenantSlug} auditoria=${opts.includeAuditoria === true ? 1 : 0} ms=${Date.now() - inicio}`);
  return resposta;
}

function usarV2() {
  return process.env.REFORMA_PDF_V2 !== '0';
}

module.exports = {
  gerarDocumentoPdf,
  gerarDocumentoHtml,
  usarV2,
  _baseHtmlCache: { chaveBase, guardarBaseHtml, obterBaseHtml, clear: () => baseHtmlCache.clear() },
};
