/**
 * Formatação de saídas do Consultor — linguagem de escritório, sem ids internos.
 */
const REGIME_LABEL = {
  simples_nacional: 'Simples Nacional',
  lucro_presumido: 'Lucro Presumido',
  lucro_real: 'Lucro Real',
  mei: 'MEI',
};

function fmtCnpj(v) {
  const d = String(v || '').replace(/\D/g, '').slice(0, 14);
  if (d.length !== 14) return String(v || '');
  return `${d.slice(0, 2)}.${d.slice(2, 5)}.${d.slice(5, 8)}/${d.slice(8, 12)}-${d.slice(12)}`;
}

function fmtCpf(v) {
  const d = String(v || '').replace(/\D/g, '').slice(0, 11);
  if (d.length !== 11) return String(v || '');
  return `${d.slice(0, 3)}.${d.slice(3, 6)}.${d.slice(6, 9)}-${d.slice(9)}`;
}

function fmtDataBr(v) {
  if (!v) return '';
  if (v instanceof Date && !Number.isNaN(v.getTime())) {
    const d = String(v.getDate()).padStart(2, '0');
    const m = String(v.getMonth() + 1).padStart(2, '0');
    const y = v.getFullYear();
    return `${d}/${m}/${y}`;
  }
  const s = String(v).trim();
  const iso = s.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (iso) return `${iso[3]}/${iso[2]}/${iso[1]}`;
  const br = s.match(/^(\d{2})\/(\d{2})\/(\d{4})/);
  if (br) return `${br[1]}/${br[2]}/${br[3]}`;
  const d = new Date(s);
  if (!Number.isNaN(d.getTime())) return fmtDataBr(d);
  return s;
}

function nomeExibicao(row) {
  const fan = (row.nomeFantasia || row.nome_fantasia || '').trim();
  const raz = (row.razaoSocial || row.razao_social || '').trim();
  if (fan) return fan;
  return raz || fmtCnpj(row.cnpj) || 'Empresa';
}

function regimeLabel(row) {
  const r = row.regimeNorm || row.regime_tributario || row.regime || '';
  return REGIME_LABEL[r] || r || '?';
}

function municipioUf(row) {
  const mun = [row.municipio, row.uf].filter(Boolean).join('/');
  return mun || '—';
}

/** Linha pública — sem id interno (para resposta ao contador via IA). */
function linhaEmpresaPublica(row, extras = '') {
  const fan = (row.nomeFantasia || row.nome_fantasia || '').trim();
  const raz = (row.razaoSocial || row.razao_social || '').trim();
  const nome = nomeExibicao(row);
  const razaoExtra = fan && raz && fan.toLowerCase() !== raz.toLowerCase()
    ? ` (razão: ${raz})`
    : '';
  const sep = ' · ';
  const base = `${nome}${razaoExtra}${sep}${regimeLabel(row)}${sep}${municipioUf(row)}${sep}CNPJ ${fmtCnpj(row.cnpj)}`;
  return extras ? `${base}${sep}${extras}` : base;
}

/** Linha interna — inclui ref para a IA resolver empresa em chamadas seguintes. */
function linhaEmpresaInterna(row, extras = '') {
  const ref = row.empresaId || row.id;
  return `[ref:${ref}] ${linhaEmpresaPublica(row, extras)}`;
}

function normalizarBusca(s) {
  return String(s || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function tokensBusca(termo) {
  return normalizarBusca(termo).split(' ').filter((t) => t.length >= 2);
}

function matchTokens(hayNorm, tokens) {
  if (!tokens.length) return true;
  return tokens.every((t) => hayNorm.includes(t));
}

module.exports = {
  REGIME_LABEL,
  fmtCnpj,
  fmtCpf,
  fmtDataBr,
  nomeExibicao,
  regimeLabel,
  municipioUf,
  linhaEmpresaPublica,
  linhaEmpresaInterna,
  normalizarBusca,
  tokensBusca,
  matchTokens,
};
