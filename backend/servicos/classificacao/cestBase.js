/**
 * Fonte da verdade local — CEST (Convênio ICMS 142/2018).
 *
 * O alcance de um item do Convênio é NCM **+
 * descrição**, nunca o código sozinho. O índice `por_prefixo` de
 * data/classificacao/cest_universo_oficial.json guarda a citação de NCM no
 * tamanho em que a norma citou (`cit_len`, 4 a 8 dígitos), e este lookup só
 * autoriza o preenchimento quando o código, por si, já delimita o item:
 *
 *   cit_len = 8  → o código identifica a mercadoria  → pode atribuir
 *   cit_len < 8  → posição/subposição: a norma ainda depende da descrição
 *                  → NÃO atribui, devolve motivo `cest_requer_descricao`
 *
 * Foi por ignorar isso que produtos de padaria caíam no segmento de sorvetes: o
 * Anexo XXII cita uma POSIÇÃO de 4 dígitos, que é a mesma de vários produtos
 * que nada têm a ver com o item descrito. O código batia; a mercadoria, não.
 *
 * Todo caminho que não preenche devolve `motivo` — nunca vazio mudo.
 */

const MOTIVO = Object.freeze({
  OK: 'ok',
  SEM_CEST: 'sem_cest_no_convenio',
  REQUER_DESCRICAO: 'cest_requer_descricao',
  EXCLUIDO: 'cest_excluido_por_descricao',
  REVOGADO: 'cest_ncm_revogado',
  AMBIGUO: 'cest_ambiguo',
});

const soDigitos = (v) => String(v || '').replace(/\D/g, '');

function formatCest(codigo) {
  const d = soDigitos(codigo);
  if (d.length !== 7) return codigo || null;
  return `${d.slice(0, 2)}.${d.slice(2, 5)}.${d.slice(5, 7)}`;
}

/**
 * NCM que a própria descrição do item exclui.
 * A norma escreve, por exemplo: "…exceto pigmentos à base de dióxido de titânio
 * classificados no código NCM 3206.11.10". Códigos no formato de CEST
 * (dd.ddd.dd) são ignorados de propósito — exclusão por CEST é remissão a outro
 * item, não exclusão do NCM.
 */
function ncmsExcluidosNaDescricao(descricao) {
  const txt = String(descricao || '');
  const fora = new Set();
  const re = /\b(exceto|salvo|exclu(í|i)d[oa]s?|não\s+compreendid[oa]s?)\b([\s\S]{0,220})/gi;
  let m;
  while ((m = re.exec(txt))) {
    const trecho = m[3].replace(/\b\d{2}\.\d{3}\.\d{2}\b/g, ' '); // tira CEST
    for (const c of trecho.matchAll(/\b\d{4}\.\d{2}(?:\.\d{2})?\b/g)) fora.add(soDigitos(c[0]));
  }
  return fora;
}

/** A descrição do item exclui explicitamente este NCM? */
function descricaoExcluiNcm(descricao, ncm8) {
  for (const ex of ncmsExcluidosNaDescricao(descricao)) {
    if (ex.length >= 6 && ncm8.startsWith(ex)) return true;
  }
  return false;
}

/**
 * Procura o item do Convênio que alcança o NCM, do mais específico (8 dígitos)
 * para o mais genérico. Para na PRIMEIRA citação que casa: a citação mais
 * específica é a que rege — não se desce para uma citação mais curta só para
 * conseguir preencher.
 *
 * @returns {null|{motivo, cest, cestFmt, citLen, ...}} `motivo` sempre presente.
 */
function lookupCest(codigo, porPrefixo) {
  const d = soDigitos(codigo).padStart(8, '0').slice(0, 8);
  if (!d || !porPrefixo) return null;

  for (let len = 8; len >= 2; len -= 1) {
    const key = d.slice(0, len);
    const hits = porPrefixo[key];
    if (!hits || !hits.length) continue;

    const uniq = [];
    const seen = new Set();
    for (const h of hits) {
      const c = soDigitos(h.cest);
      if (!c || seen.has(c)) continue;
      seen.add(c);
      uniq.push(h);
    }
    if (!uniq.length) continue;

    const citLen = Number(uniq[0].cit_len) || len;
    const comum = {
      prefixoUsado: key,
      prefixoLen: len,
      citLen,
      anexo: uniq[0].anexo || null,
      segmento: uniq[0].segmento || null,
      candidatos: uniq.length,
      cestCandidatos: uniq.map((u) => u.cest_fmt || formatCest(u.cest)),
    };

    // 1. Citação que saiu da TEC — a norma aponta para um código que não existe.
    if (uniq.every((u) => u.ncm_revogado)) {
      return { ...comum, motivo: MOTIVO.REVOGADO, cest: null, cestFmt: null, item: null, descricao: null };
    }

    // 2. Descrição do item exclui explicitamente este NCM.
    const vivos = uniq.filter((u) => !u.ncm_revogado);
    const validos = vivos.filter((u) => !descricaoExcluiNcm(u.descricao, d));
    if (!validos.length) {
      return {
        ...comum,
        motivo: MOTIVO.EXCLUIDO,
        cest: null,
        cestFmt: null,
        item: null,
        descricao: vivos[0]?.descricao || null,
      };
    }

    // 3. Posição/subposição: o código sozinho não delimita o item.
    if (citLen < 8) {
      return {
        ...comum,
        motivo: MOTIVO.REQUER_DESCRICAO,
        cest: null,
        cestFmt: null,
        item: validos.length === 1 ? validos[0].item : null,
        descricao: validos.length === 1 ? validos[0].descricao : null,
        candidatos: validos.length,
      };
    }

    // 4. Mais de um item com a mesma citação de 8 dígitos.
    if (validos.length > 1) {
      return {
        ...comum,
        motivo: MOTIVO.AMBIGUO,
        cest: null,
        cestFmt: null,
        item: null,
        descricao: null,
        candidatos: validos.length,
        cestCandidatos: validos.map((u) => u.cest_fmt || formatCest(u.cest)),
      };
    }

    // 5. Amparo: citação de 8 dígitos, item único, descrição não exclui.
    const h = validos[0];
    return {
      ...comum,
      motivo: MOTIVO.OK,
      cest: soDigitos(h.cest),
      cestFmt: h.cest_fmt || formatCest(h.cest),
      item: h.item || null,
      descricao: h.descricao || null,
      candidatos: 1,
    };
  }

  return { motivo: MOTIVO.SEM_CEST, cest: null, cestFmt: null, citLen: null, candidatos: 0 };
}

let _universoCest = null;

function universoCest() {
  if (!_universoCest) {
    const path = require('path');
    const fs = require('fs');
    const arq = path.join(__dirname, '..', '..', 'data', 'classificacao', 'cest_universo_oficial.json');
    _universoCest = JSON.parse(fs.readFileSync(arq, 'utf8'));
  }
  return _universoCest;
}

/**
 * Catálogo pra ▾ da UI (não altera o motor). Busca por CEST, segmento ou descrição.
 * @returns {{ codigo: string, fmt: string, descricao: string }[]}
 */
function buscarCatalogoCest(q, limit = 40) {
  const lim = Math.min(100, Math.max(1, Number(limit) || 40));
  const termo = String(q || '').trim().toLowerCase();
  const dig = soDigitos(termo);
  const lista = universoCest().items || [];
  let rows = lista.filter((it) => it && it.cest);
  if (termo) {
    rows = rows.filter((it) => {
      const fmt = String(it.cest_fmt || formatCest(it.cest) || '').toLowerCase();
      const cest = soDigitos(it.cest);
      const seg = String(it.segmento || '').toLowerCase();
      const desc = String(it.descricao || '').toLowerCase();
      if (fmt.includes(termo) || seg.includes(termo) || desc.includes(termo)) return true;
      if (dig.length >= 2 && cest.startsWith(dig)) return true;
      return false;
    });
  }
  return rows.slice(0, lim).map((it) => ({
    codigo: soDigitos(it.cest),
    fmt: it.cest_fmt || formatCest(it.cest),
    descricao: `${it.segmento || ''} · ${String(it.descricao || '').slice(0, 140)}`.replace(/^ · /, ''),
  }));
}

module.exports = {
  lookupCest,
  formatCest,
  ncmsExcluidosNaDescricao,
  descricaoExcluiNcm,
  buscarCatalogoCest,
  MOTIVO,
};
