/**
 * cBenef SP — tabela SEFAZ-SP × CST (port de classificacaoncm/cbenefSpBase).
 * Com CST 00/02/10/15/60/61 a UF não exige preenchimento.
 */
const fs = require('fs');
const path = require('path');

const ARQ = path.join(
  __dirname,
  '..',
  '..',
  'data',
  'classificacao',
  'cbenef_sp_universo_oficial.json',
);

const CSTS_SEM = new Set(['00', '02', '10', '15', '60', '61']);

let _universo = null;

function universo() {
  if (!_universo) {
    _universo = JSON.parse(fs.readFileSync(ARQ, 'utf8'));
  }
  return _universo;
}

/**
 * @returns {{ cBenef: string, origem: string }}
 */
function resolveCbenef(cstIcms, codigoNcm) {
  const cst = String(cstIcms || '').padStart(2, '0');
  const u = universo();
  const sem = new Set(
    (u.regra_sem_preenchimento && u.regra_sem_preenchimento.csts) || [...CSTS_SEM],
  );
  if (sem.has(cst) || !cstIcms) {
    return { cBenef: '', origem: 'sp_sem_preenchimento' };
  }

  const lista = (u.ncm_mencoes_exatas && u.ncm_mencoes_exatas[codigoNcm]) || [];
  if (lista.length === 1) {
    return { cBenef: lista[0], origem: 'sp_ncm_unico' };
  }
  if (lista.length > 1) {
    return { cBenef: '', origem: 'sp_ncm_ambiguo' };
  }
  return { cBenef: '', origem: 'sp_sem_mapeamento' };
}

/**
 * Catálogo pra ▾ da UI (não altera o motor). Busca por código ou texto do objeto.
 * @returns {{ codigo: string, fmt: string, descricao: string }[]}
 */
function buscarCatalogoCbenef(q, limit = 40) {
  const lim = Math.min(100, Math.max(1, Number(limit) || 40));
  const termo = String(q || '').trim().toLowerCase();
  const dig = termo.replace(/\D/g, '');
  const lista = universo().codigos || [];
  let rows = lista.filter((c) => c && c.codigo);
  if (termo) {
    rows = rows.filter((c) => {
      const cod = String(c.codigo || '').toLowerCase();
      const obj = String(c.objeto || '').toLowerCase();
      const obs = String(c.observacao || '').toLowerCase();
      if (cod.includes(termo) || obj.includes(termo) || obs.includes(termo)) return true;
      if (dig.length >= 2 && cod.replace(/\D/g, '').includes(dig)) return true;
      return false;
    });
  }
  return rows.slice(0, lim).map((c) => ({
    codigo: c.codigo,
    fmt: c.codigo,
    descricao: String(c.objeto || c.observacao || '').slice(0, 180),
  }));
}

module.exports = { resolveCbenef, universo, buscarCatalogoCbenef };
