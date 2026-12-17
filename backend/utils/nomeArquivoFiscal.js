'use strict';

/**
 * Padrão de nomes de arquivo para downloads e storage:
 *   {empresa}-{oque}-{mes}-{ano}-{nome}.{ext}
 *
 * Ex.: empresa-exemplo-faturamento-05-2026-relatorio.pdf
 *      empresa-exemplo-impostolucro-mit-05-2026.json
 *      empresa-exemplo-simulacao-05-2026-impostos.pdf
 *
 * mes=00 → ano inteiro; ano=0000 → histórico / sem competência fixa.
 */

const TIPOS = Object.freeze({
  FATURAMENTO: 'faturamento',
  SIMULACAO: 'simulacao',
  PGDAS_RECIBO: 'pgdas-recibo',
  PGDAS_DECLARACAO: 'pgdas-declaracao',
  PGDAS_GUIA: 'pgdas-guia',
  PGDAS_PREVIA: 'pgdas-previa',
  PGDAS_EXTRATO: 'pgdas-extrato',
  IMPOSTO_RECIBO: 'impostolucro-recibo',
  IMPOSTO_GUIA: 'impostolucro-guia',
  IMPOSTO_MIT: 'impostolucro-mit',
  IMPOSTO_EFD: 'impostolucro-efd',
  SITFIS: 'sitfis',
  CONTABIL_BALANCETE: 'contabil-balancete',
  CONTABIL_DRE: 'contabil-dre',
  CONTABIL_BALANCO: 'contabil-balanco',
  CONTABIL_RAZAO: 'contabil-razao',
});

const NOMES = Object.freeze({
  RELATORIO: 'relatorio',
  IMPOSTOS: 'impostos',
  HISTORICO: 'historico',
  RECIBO: 'recibo',
  GUIA: 'guia',
  CONSULTA: 'consulta',
});

function slugSegmento(s) {
  return String(s || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-zA-Z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .toLowerCase();
}

function slugEmpresa(empresaOrNome) {
  let nome = empresaOrNome;
  if (empresaOrNome && typeof empresaOrNome === 'object') {
    nome =
      empresaOrNome.nome_fantasia ||
      empresaOrNome.nomeFantasia ||
      empresaOrNome.razao_social ||
      empresaOrNome.razaoSocial ||
      'empresa';
  }
  return slugSegmento(nome || 'empresa').slice(0, 32);
}

function safeFilenamePartEmpresa(empresa) {
  return slugEmpresa(empresa);
}

function dataExpedicaoIso(dataExpedicao = new Date()) {
  const d = dataExpedicao instanceof Date ? dataExpedicao : new Date(dataExpedicao);
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

/** Documento expedido: {Tipo}-{EMPRESA}-{AAAA-MM-DD}.pdf */
function nomeArquivoDocumentoExpedido(tipoDocumento, empresa, dataExpedicao = new Date()) {
  const prefix = String(tipoDocumento || 'Documento').replace(/[^\w-]+/g, '');
  const nomePart = safeFilenamePartEmpresa(empresa);
  const dt = dataExpedicaoIso(dataExpedicao);
  return `${prefix}-${nomePart}-${dt}.pdf`;
}

function segmentoMesAno(ano, mes) {
  const yRaw = ano == null || ano === '' || ano === 'todos' || ano === 'all'
    ? null
    : String(ano).replace(/\D/g, '').slice(0, 4);
  const y = yRaw || '0000';
  let m = '00';
  if (mes != null && mes !== '' && mes !== 'todos' && mes !== 'all') {
    m = String(mes).padStart(2, '0').slice(-2);
  }
  return { mes: m, ano: y };
}

/** Monta nome no padrão empresa-oque-mes-ano-nome.ext */
function nomeArquivoPadrao(empresaOrSlug, oque, ano, mes, ext = 'pdf', nome = null) {
  const slug = slugEmpresa(empresaOrSlug);
  const oqueNorm = slugSegmento(oque);
  const { mes: m, ano: y } = segmentoMesAno(ano, mes);
  const extNorm = String(ext || 'pdf').replace(/^\./, '');
  const parts = [slug, oqueNorm, m, y];
  if (nome) parts.push(slugSegmento(nome));
  return `${parts.join('-')}.${extNorm}`;
}

/** @deprecated Preferir nomeArquivoPadrao — mantido para compatibilidade interna. */
function periodoMmAaaa(ano, mes) {
  const { mes: m, ano: y } = segmentoMesAno(ano, mes);
  return `${m}-${y}`;
}

function parseCompetencia(comp) {
  const c = String(comp || '').replace(/\D/g, '').slice(0, 6);
  if (c.length !== 6) {
    return { ano: '', mes: '', label: c || '' };
  }
  return {
    ano: c.slice(0, 4),
    mes: c.slice(4, 6),
    label: `${c.slice(4, 6)}-${c.slice(0, 4)}`,
  };
}

function nomeArquivoFiscal(tipo, empresaOrSlug, ano, mes, ext = 'pdf', nome = null) {
  return nomeArquivoPadrao(empresaOrSlug, tipo, ano, mes, ext, nome);
}

function nomeArquivoCompetencia(tipo, empresaOrSlug, competencia, ext = 'pdf', nome = null) {
  const { ano, mes, label } = parseCompetencia(competencia);
  if (!ano || !mes) {
    const slug = slugEmpresa(empresaOrSlug);
    const extNorm = String(ext || 'pdf').replace(/^\./, '');
    const oqueNorm = slugSegmento(tipo);
    const suffix = nome ? `-${slugSegmento(nome)}` : '';
    return `${slug}-${oqueNorm}-${label || 'competencia'}${suffix}.${extNorm}`;
  }
  return nomeArquivoFiscal(tipo, empresaOrSlug, ano, mes, ext, nome);
}

function nomeArquivoFaturamento(empresa, ano, mes) {
  const { mes: m, ano: y } = segmentoMesAno(ano, mes);
  const nome = y === '0000' ? NOMES.HISTORICO : NOMES.RELATORIO;
  return nomeArquivoPadrao(empresa, TIPOS.FATURAMENTO, ano, mes, 'pdf', nome);
}

function nomeArquivoSimulacao(empresa, ano, mes) {
  return nomeArquivoPadrao(empresa, TIPOS.SIMULACAO, ano, mes, 'pdf', NOMES.IMPOSTOS);
}

function nomeArquivoContabil(tipo, empresa, periodo) {
  const map = {
    balancete: TIPOS.CONTABIL_BALANCETE,
    dre: TIPOS.CONTABIL_DRE,
    balanco: TIPOS.CONTABIL_BALANCO,
    razao: TIPOS.CONTABIL_RAZAO,
  };
  const oque = map[String(tipo || '').toLowerCase()] || `contabil-${slugSegmento(tipo)}`;
  if (!periodo) {
    return nomeArquivoPadrao(empresa, oque, '0000', '00', 'pdf', NOMES.RELATORIO);
  }
  if (periodo.modo === 'ano') {
    return nomeArquivoPadrao(empresa, oque, periodo.ano, '00', 'pdf', NOMES.RELATORIO);
  }
  if (periodo.modo === 'multi_ano') {
    return nomeArquivoPadrao(empresa, oque, '0000', '00', 'pdf', `${periodo.anoInicio}-${periodo.anoFim}-${NOMES.HISTORICO}`);
  }
  if (periodo.modo === 'intervalo') {
    const nome = `${String(periodo.mesIni).padStart(2, '0')}-${String(periodo.mesFim).padStart(2, '0')}-${NOMES.RELATORIO}`;
    return nomeArquivoPadrao(empresa, oque, periodo.ano, periodo.mesIni, 'pdf', nome);
  }
  return nomeArquivoPadrao(empresa, oque, periodo.ano, periodo.mesIni, 'pdf', NOMES.RELATORIO);
}

function nomeArquivoSitfis(empresaOrNome, consultadoEm) {
  const dt = consultadoEm ? new Date(consultadoEm) : new Date();
  const stamp = dt.toISOString().slice(0, 10).replace(/-/g, '');
  return nomeArquivoPadrao(
    empresaOrNome,
    TIPOS.SITFIS,
    '0000',
    '00',
    'pdf',
    `${NOMES.CONSULTA}-${stamp}`,
  );
}

function nomeArquivoUploadLp(tipo, empresa, competencia, ext = 'pdf') {
  const { ano, mes } = parseCompetencia(competencia);
  const map = {
    mit: { oque: TIPOS.IMPOSTO_MIT, nome: NOMES.RECIBO },
    efd: { oque: TIPOS.IMPOSTO_EFD, nome: NOMES.RECIBO },
    iss: { oque: TIPOS.IMPOSTO_GUIA, nome: null },
    dctfweb: { oque: TIPOS.IMPOSTO_RECIBO, nome: null },
    esocial: { oque: 'esocial-comprovante', nome: NOMES.RECIBO },
    parcelamento: { oque: 'parcelamento-guia', nome: NOMES.GUIA },
  };
  const cfg = map[String(tipo || '').toLowerCase()] || { oque: slugSegmento(tipo), nome: NOMES.RECIBO };
  return nomeArquivoPadrao(empresa, cfg.oque, ano, mes, ext, cfg.nome);
}

/** Nome de download na auditoria LP — MIT JSON (Serpro/sync) sem sufixo -recibo. */
function nomeArquivoDownloadLp(tipo, empresa, competencia, ext = 'pdf') {
  const tipoNorm = String(tipo || '').toLowerCase();
  const extNorm = String(ext || 'pdf').replace(/^\./, '');
  if (tipoNorm === 'mit' && extNorm === 'json') {
    return nomeArquivoCompetencia(TIPOS.IMPOSTO_MIT, empresa, competencia, extNorm);
  }
  return nomeArquivoUploadLp(tipoNorm, empresa, competencia, extNorm);
}

function aplicarNomesPgdasDocs(empresa, periodo, resultado) {
  if (!resultado) return resultado;
  const pa = String(periodo || resultado.periodoApuracao || '')
    .replace(/\D/g, '')
    .slice(0, 6);
  const copy = { ...resultado };
  if (copy.recibo) {
    copy.recibo = {
      ...copy.recibo,
      nomeArquivo: nomeArquivoCompetencia(TIPOS.PGDAS_RECIBO, empresa, pa),
    };
  }
  if (copy.declaracao) {
    copy.declaracao = {
      ...copy.declaracao,
      nomeArquivo: nomeArquivoCompetencia(TIPOS.PGDAS_DECLARACAO, empresa, pa),
    };
  }
  return copy;
}

function nomeGuiaDas(empresa, periodo) {
  return nomeArquivoCompetencia(TIPOS.PGDAS_GUIA, empresa, periodo);
}

function nomeExtratoDas(empresa, periodo) {
  return nomeArquivoCompetencia(TIPOS.PGDAS_EXTRATO, empresa, periodo);
}

module.exports = {
  TIPOS,
  NOMES,
  slugEmpresa,
  slugSegmento,
  segmentoMesAno,
  periodoMmAaaa,
  parseCompetencia,
  nomeArquivoPadrao,
  nomeArquivoFiscal,
  nomeArquivoDocumentoExpedido,
  nomeArquivoCompetencia,
  nomeArquivoFaturamento,
  nomeArquivoSimulacao,
  nomeArquivoContabil,
  nomeArquivoSitfis,
  nomeArquivoUploadLp,
  nomeArquivoDownloadLp,
  aplicarNomesPgdasDocs,
  nomeGuiaDas,
  nomeExtratoDas,
};
