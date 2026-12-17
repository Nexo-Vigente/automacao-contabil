/**
 * Sugestão de CEST por descrição.
 *
 * Não preenche CEST quando o Convênio 142/18 cita apenas a POSIÇÃO
 * (4 a 7 dígitos) em vez do código de 8: nesses casos o alcance do item é
 * NCM **+ descrição**, e o código sozinho não delimita a mercadoria. Isso está
 * certo — e vira trabalho manual. Este módulo devolve uma **sugestão
 * confirmável** para essas células, nunca um valor.
 *
 * Contrato (não negociável):
 *   · quem chama continua entregando `cest` VAZIO com o motivo original;
 *   · a sugestão é um campo separado (`cestSugerido`) que só vira valor se a
 *     contadora aceitar na tela — aí grava como edição manual, como qualquer
 *     outra;
 *   · sugestão sem explicação não existe: sem termos casados, não sugere.
 *
 * Como casa (determinístico, auditável, sem IA):
 *   1. candidatos = itens do Convênio cuja citação é prefixo do NCM, no nível
 *      de citação mais específico que bate (é o que rege) e só de anexo
 *      indexável — o índice `por_prefixo` já exclui o resto;
 *   2. normaliza descrição do produto e do item: minúsculas, sem acento, sem
 *      pontuação, sem unidade/peso/embalagem e sem número;
 *   3. pontua pela COBERTURA dos termos significativos do item dentro da
 *      descrição do produto (stopwords fora);
 *   4. termo em oração negativa do item ("exceto", "salvo", "não", "nem") que
 *      casar com o produto ELIMINA o candidato — a norma está dizendo que o
 *      produto não é aquilo;
 *   5. só sugere se um candidato vence com folga (score ≥ LIMIAR **e** ≥ 2× o
 *      segundo). Empate → devolve a lista de candidatos e não sugere.
 *
 * Os limiares são conservadores de propósito: sugestão errada custa mais caro
 * que sugestão ausente — a errada a contadora aceita sem conferir.
 */

const { descricaoExcluiNcm, formatCest } = require('./cestBase');

/** Cobertura mínima dos termos do item dentro da descrição do produto. */
const LIMIAR = 0.5;
/** Vantagem mínima do 1º sobre o 2º colocado (folga). */
const FOLGA = 2;
/** Termos casados mínimos — 1 só termo basta apenas em cobertura total. */
const MIN_TERMOS = 2;
/** Quantos candidatos devolver para a tela. */
const MAX_CANDIDATOS = 5;

/** Unidade, peso e embalagem: não identificam a mercadoria, só o volume. */
const UNIDADES = new Set([
  'kg', 'kgs', 'g', 'gr', 'grs', 'grama', 'gramas', 'mg', 'ml', 'l', 'lt', 'lts',
  'litro', 'litros', 'un', 'und', 'unid', 'unidade', 'unidades', 'pct', 'pcte',
  'pacote', 'pacotes', 'pc', 'pcs', 'cx', 'cxs', 'caixa', 'caixas', 'fd', 'fardo',
  'dz', 'duzia', 'duzias', 'sc', 'saco', 'sacos', 'embalagem', 'embalagens',
  'frasco', 'frascos', 'lata', 'latas', 'pote', 'potes', 'garrafa', 'garrafas',
]);

/** Palavras vazias — aparecem em tudo e não distinguem mercadoria nenhuma. */
const STOPWORDS = new Set([
  'de', 'da', 'do', 'das', 'dos', 'e', 'ou', 'a', 'o', 'as', 'os', 'em', 'no',
  'na', 'nos', 'nas', 'um', 'uma', 'uns', 'umas', 'para', 'por', 'com', 'sem',
  'ao', 'aos', 'que', 'se', 'seu', 'sua', 'seus', 'suas', 'entre', 'sob',
  'sobre', 'ate', 'apos', 'cada', 'tais', 'tal', 'alem', 'ainda', 'quando',
  'desde', 'tipo', 'tipos', 'modo', 'modos', 'forma', 'formas', 'outro',
  'outros', 'outra', 'outras', 'qualquer', 'quaisquer', 'mesmo', 'mesma',
  'mesmos', 'mesmas', 'demais', 'inclusive', 'seja', 'sejam', 'ser', 'esta',
  'este', 'estas', 'estes', 'aos', 'pela', 'pelo', 'pelas', 'pelos',
  // enchimento jurídico: "de qualquer espécie/natureza" não restringe nada
  'especie', 'especies', 'natureza',
]);

/** Abre oração negativa: o que vier depois é o que o item NÃO alcança. */
const NEGACOES = new Set(['exceto', 'salvo', 'nao', 'nem', 'excluido', 'excluidos', 'excluida', 'excluidas', 'excetuado', 'excetuados']);
/** Fecha a oração negativa e devolve a leitura para o lado positivo. */
const RETOMADAS = new Set(['que', 'quando', 'desde', 'sendo']);

function semAcento(txt) {
  return String(txt || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase();
}

/**
 * Códigos (CEST, NCM e remissões a posição) não são descrição de mercadoria:
 * saem antes de tokenizar para não virarem termo.
 */
function limparCodigos(txt) {
  return String(txt || '')
    .replace(/\b\d{2}\.\d{3}\.\d{2}\b/g, ' ')
    .replace(/\b\d{4}\.\d{2}(?:\.\d{2})?\b/g, ' ')
    .replace(/\b\d{2}\.\d{2}\b/g, ' ');
}

/**
 * Radical simples: tira plural e a vogal final de gênero. Não é stemmer de
 * linguística — é só o suficiente para "massas" casar com "massa" e
 * "recheadas" com "recheada" sem inventar parentesco entre palavras curtas.
 */
function radical(token) {
  let t = token;
  if (t.length >= 5 && t.endsWith('s')) t = t.slice(0, -1);
  if (t.length >= 5 && /[aeo]$/.test(t)) t = t.slice(0, -1);
  return t;
}

/** Palavra que descreve mercadoria (fora número, unidade, stopword e sigla). */
function ehSignificativo(token) {
  if (!token || token.length < 3) return false;
  if (/^\d/.test(token)) return false;
  if (UNIDADES.has(token)) return false;
  if (STOPWORDS.has(token)) return false;
  return true;
}

/** Texto → tokens normalizados, na ordem (inclui stopwords: a negação usa). */
function tokenizar(txt) {
  return semAcento(limparCodigos(txt))
    .replace(/[^a-z0-9]+/g, ' ')
    .trim()
    .split(/\s+/)
    .filter(Boolean);
}

/** Descrição do produto → conjunto de radicais significativos. */
function radicaisDoProduto(descricao) {
  const set = new Set();
  for (const tk of tokenizar(descricao)) {
    if (ehSignificativo(tk)) set.add(radical(tk));
  }
  // Sinônimos comerciais → termos da norma (Convênio 142), sem amarrar CEST.
  const n = semAcento(descricao);
  if (/pao\s*de\s*queijo|\bp\s*\.\s*q\s*\.|\bpq\b/.test(n)) {
    for (const t of ['misturas', 'preparacoes', 'paes', 'polvilho']) {
      set.add(radical(t));
    }
  }
  return set;
}

/** Peso do produto em kg (null se não der para ler). */
function pesoKgDoProduto(descricao) {
  const n = semAcento(descricao);
  const kg = n.match(/(\d+(?:[.,]\d+)?)\s*kg\b/);
  if (kg) return Number(String(kg[1]).replace(',', '.'));
  const g = n.match(/(\d+(?:[.,]\d+)?)\s*(?:g|gr|gramas?)\b/);
  if (g) return Number(String(g[1]).replace(',', '.')) / 1000;
  return null;
}

/**
 * Faixa de embalagem citada no item do Convênio (kg).
 * Ex.: "inferior 5 kg", "igual a 5 kg", "superior a 5 kg e inferior ou igual a 25".
 * @returns {null|{ min: number, max: number, igual?: number }}
 */
function faixaEmbalagemItem(descricaoItem) {
  const n = semAcento(descricaoItem).replace(/,/g, '.');
  const igual = n.match(/igual\s+a\s+(\d+(?:\.\d+)?)\s*kg/);
  if (igual) {
    const v = Number(igual[1]);
    return { min: v, max: v, igual: v };
  }
  const entre = n.match(
    /superior\s+a\s+(\d+(?:\.\d+)?)\s*kg\s+e\s+inferior\s+ou\s+igual\s+a\s+(\d+(?:\.\d+)?)/,
  );
  if (entre) return { min: Number(entre[1]) + 1e-9, max: Number(entre[2]) };
  const inf = n.match(/inferior\s+(?:a\s+)?(\d+(?:\.\d+)?)\s*kg/);
  if (inf) return { min: 0, max: Number(inf[1]) - 1e-9 };
  const sup = n.match(/superior\s+a\s+(\d+(?:\.\d+)?)\s*kg/);
  if (sup) return { min: Number(sup[1]) + 1e-9, max: Infinity };
  return null;
}

function pesoCasaNaFaixa(pesoKg, faixa) {
  if (pesoKg == null || !faixa) return false;
  if (faixa.igual != null) return Math.abs(pesoKg - faixa.igual) < 1e-6;
  return pesoKg > faixa.min - 1e-9 && pesoKg <= faixa.max + 1e-9;
}

/**
 * Descrição do item da norma → termos positivos (o que o item alcança) e
 * negativos (o que ele expressamente exclui), já com radical e palavra
 * original para poder explicar o casamento na tela.
 */
function termosDoItem(descricao) {
  const positivos = new Map();
  const negativos = new Map();
  let negando = false;
  for (const tk of tokenizar(String(descricao || '').replace(/;/g, ' que '))) {
    if (NEGACOES.has(tk)) {
      negando = true;
      continue;
    }
    if (RETOMADAS.has(tk)) {
      negando = false;
      continue;
    }
    if (!ehSignificativo(tk)) continue;
    const alvo = negando ? negativos : positivos;
    if (!alvo.has(radical(tk))) alvo.set(radical(tk), tk);
  }
  return { positivos, negativos };
}

/**
 * Pontua um item do Convênio contra a descrição do produto.
 * @returns {{score:number, casados:string[], eliminadoPor:string|null}}
 */
function pontuarItem(descricaoItem, radicaisProduto) {
  const { positivos, negativos } = termosDoItem(descricaoItem);

  for (const [rad, palavra] of negativos) {
    if (radicaisProduto.has(rad)) {
      return { score: 0, casados: [], eliminadoPor: palavra };
    }
  }
  if (!positivos.size) return { score: 0, casados: [], eliminadoPor: null };

  const casados = [];
  for (const [rad, palavra] of positivos) {
    if (radicaisProduto.has(rad)) casados.push(palavra);
  }
  return {
    score: casados.length / positivos.size,
    casados,
    eliminadoPor: null,
  };
}

/**
 * Itens do Convênio que alcançam o NCM pelo nível de citação mais específico
 * que existe no índice (a citação mais específica é a que rege — mesma regra
 * do lookupCest). Descarta citação revogada e item cuja descrição exclui o NCM.
 */
function candidatosDoNcm(ncm8, porPrefixo) {
  const d = String(ncm8 || '').replace(/\D/g, '');
  if (d.length !== 8 || !porPrefixo) return [];
  for (let len = 8; len >= 4; len -= 1) {
    const hits = porPrefixo[d.slice(0, len)];
    if (!hits || !hits.length) continue;
    const vistos = new Set();
    const out = [];
    for (const h of hits) {
      const cest = String(h.cest || '').replace(/\D/g, '');
      if (!cest || vistos.has(cest)) continue;
      if (h.ncm_revogado) continue;
      if (descricaoExcluiNcm(h.descricao, d)) continue;
      vistos.add(cest);
      out.push(h);
    }
    if (out.length) return out;
  }
  return [];
}

/**
 * Sugestão de CEST para uma célula que o motor deixou vazia.
 *
 * NÃO devolve valor: quem chama continua com `cest` vazio. Só sugere quando um
 * candidato vence com folga; empate devolve `sugerido: null` + candidatos.
 *
 * @param {string} ncm8 NCM de 8 dígitos do produto
 * @param {string} descricao descrição do produto (a do cliente)
 * @param {object} porPrefixo índice de cest_universo_oficial.json
 * @returns {{sugerido:string|null, sugeridoFmt:string|null, score:number,
 *            por:string[], candidatos:Array, motivo:string}}
 */
function sugerirCest(ncm8, descricao, porPrefixo) {
  const vazio = (motivo, candidatos = []) => ({
    sugerido: null,
    sugeridoFmt: null,
    score: 0,
    por: [],
    candidatos,
    motivo,
  });

  const radicaisProduto = radicaisDoProduto(descricao);
  if (!radicaisProduto.size) return vazio('sugestao_sem_descricao');

  const candidatos = candidatosDoNcm(ncm8, porPrefixo);
  if (!candidatos.length) return vazio('sugestao_sem_candidato');

  const pontuados = [];
  for (const c of candidatos) {
    const p = pontuarItem(c.descricao, radicaisProduto);
    if (p.eliminadoPor) continue; // a norma diz que o produto não é este item
    pontuados.push({
      cest: String(c.cest || '').replace(/\D/g, ''),
      cestFmt: c.cest_fmt || formatCest(c.cest),
      item: c.item || null,
      anexo: c.anexo || null,
      segmento: c.segmento || null,
      descricao: c.descricao || '',
      citLen: Number(c.cit_len) || null,
      score: Number(p.score.toFixed(4)),
      por: p.casados,
    });
  }
  pontuados.sort((a, b) => b.score - a.score || a.cest.localeCompare(b.cest));

  // Desempate pela faixa de embalagem do Convênio (quando o produto traz peso).
  // Vale também quando a cobertura textual difere só por palavras da própria faixa
  // (“inferior”, “superior”, “igual”) — o peso do produto é o critério da norma.
  const pesoKg = pesoKgDoProduto(descricao);
  let desempatePeso = false;
  if (pesoKg != null && pontuados.length >= 2) {
    const comFaixa = pontuados
      .map((p) => ({ ...p, _faixa: faixaEmbalagemItem(p.descricao) }))
      .filter((p) => p._faixa && p.score > 0);
    const queCasam = comFaixa.filter((p) => pesoCasaNaFaixa(pesoKg, p._faixa));
    if (queCasam.length === 1) {
      const vencedor = queCasam[0].cest;
      pontuados.sort((a, b) => {
        if (a.cest === vencedor) return -1;
        if (b.cest === vencedor) return 1;
        return b.score - a.score || a.cest.localeCompare(b.cest);
      });
      pontuados[0] = {
        ...pontuados[0],
        por: [...new Set([...(pontuados[0].por || []), `embalagem_${pesoKg}kg`])],
      };
      desempatePeso = true;
    }
  }

  const lista = pontuados.slice(0, MAX_CANDIDATOS);

  const melhor = pontuados[0];
  if (!melhor || melhor.score <= 0 || !melhor.por.length) {
    return vazio('sugestao_sem_termo_casado', lista);
  }
  if (melhor.score < LIMIAR) return vazio('sugestao_abaixo_do_limiar', lista);
  if (melhor.por.length < MIN_TERMOS && melhor.score < 1) {
    return vazio('sugestao_termo_unico', lista);
  }

  const segundo = pontuados[1];
  if (segundo && !desempatePeso && segundo.score * FOLGA > melhor.score) {
    return vazio('sugestao_empate', lista);
  }

  return {
    sugerido: melhor.cest,
    sugeridoFmt: melhor.cestFmt,
    score: melhor.score,
    por: melhor.por,
    candidatos: lista,
    motivo: 'sugestao_ok',
  };
}

// Só sai daqui o que alguém chama: `sugerirCest` (motor) e as duas peças que
// os testes precisam isolar (pontuação e normalização do produto).
module.exports = {
  sugerirCest,
  pontuarItem,
  radicaisDoProduto,
};
