/**
 * Condições, gates e exceções da lei → `Exigencia[]`.
 *
 * ## O que estas condições SÃO
 *
 * São o texto que a auditoria extraiu da lei para o contador ler no rodapé do card:
 *
 *   "PJ (b): não ter pessoa jurídica como sócia (§1º II b)."
 *
 * São **ressalva**, não porta. Quem decide se o benefício se aplica é o status que a
 * auditoria já deu no `mapa_operacional` — `entra`, `duvida` ou `excluido`. A condição
 * explica o porquê e o que observar; ela não trava o cálculo.
 *
 * ## O que elas NÃO são
 *
 * Não são pergunta a ser respondida. Tratá-las como gate fazia todo artigo com
 * condição virar `condicionado`, jogando fora o veredito que a auditoria já tinha
 * dado. `na_ausencia: 'informativo'` preserva o status da base.
 */
'use strict';

const { Exigencia } = require('../contratos-internos');

/** Extrai o dispositivo citado no texto (§1º II b, art. 252 V, inciso III…). */
function dispositivoDoTexto(texto) {
  const t = String(texto || '');
  const m = t.match(/§\s*\d+º?(?:\s*[,·]?\s*[IVXLC]+)?(?:\s*["“]?[a-z]["”]?)?/i)
    || t.match(/\binciso\s+[IVXLC]+/i)
    || t.match(/\bal[íi]nea\s+["“]?[a-z]["”]?/i);
  return m ? m[0].replace(/\s+/g, ' ').trim() : null;
}

/** Normaliza uma entrada que pode ser string ou objeto `{ id, texto }`. */
function normalizarEntrada(bruto, i) {
  if (bruto == null) return null;
  if (typeof bruto === 'string') {
    const texto = bruto.trim();
    return texto ? { id: null, texto, extra: {} } : null;
  }
  if (typeof bruto === 'object') {
    const texto = String(bruto.texto || bruto.regra || bruto.descricao || bruto.condicao || '').trim();
    if (!texto) return null;
    const { texto: _t, regra: _r, descricao: _d, condicao: _c, id: _i, ...extra } = bruto;
    return { id: bruto.id != null ? String(bruto.id) : null, texto, extra };
  }
  return null;
}

/**
 * Uma frase de lei vira exigência `manual`. O contador responde; o motor não adivinha.
 *
 * @param {object} p
 * @param {string} p.texto      a frase da lei, preservada literalmente
 * @param {string} p.natureza   'gate' | 'condicao' | 'exclusao'
 * @param {object} p.contexto   { artigo, arquivo, anexo, item }
 */
function exigenciaDeTexto({ id, texto, natureza, contexto, ordem, extra = {} }) {
  const dispositivo = dispositivoDoTexto(texto);
  return Exigencia({
    id: id || `${contexto.artigo}.${natureza}.${ordem}`,
    rotulo: texto.length > 120 ? `${texto.slice(0, 117)}…` : texto,
    fonte: {
      artigo: contexto.artigo,
      dispositivo,
      anexo: contexto.anexo || null,
      item: contexto.item ?? null,
      arquivo: contexto.arquivo || null,
    },
    natureza,
    cumulativa: true,
    // `manual` é honesto: a máquina não sabe ler a frase, então pergunta.
    proposicao: { fato: null, operador: 'manual', valor: null },
    forca_minima: 'prova',
    // Informativo: a condição é ressalva de leitura, não porta de entrada.
    na_ausencia: 'informativo',
    prova_que_resolve: {
      documento: extra.documento || null,
      texto,
      // Texto público estruturado pela compilação. Mantém o escopo material do
      // item sem expor observações técnicas usadas na construção da base.
      texto_publico: extra.texto_publico || null,
      quem: 'contador',
      auto_flag: extra.auto_flag_sugerido || null,
    },
    efeito_se_refutada: natureza === 'exclusao' ? 'derruba_norma' : 'derruba_norma',
  });
}

/**
 * Compila todas as exigências de uma `regra_tributaria`.
 *
 * `gates_cumulativos` e `condicoes` são AND — todas precisam ser satisfeitas.
 * `excecoes` são hipóteses que, se ocorrerem, derrubam a norma.
 */
function compilar(regraTributaria, contexto) {
  const rt = regraTributaria || {};
  const out = [];

  const familias = [
    { campo: 'gates_cumulativos', natureza: 'gate' },
    { campo: 'condicoes', natureza: 'condicao' },
    { campo: 'excecoes', natureza: 'exclusao' },
  ];

  for (const { campo, natureza } of familias) {
    const bruto = rt[campo];
    if (!bruto) continue;
    const lista = Array.isArray(bruto) ? bruto : [bruto];
    lista.forEach((entrada, i) => {
      const n = normalizarEntrada(entrada, i);
      if (!n) return;
      out.push(exigenciaDeTexto({
        id: n.id ? `${contexto.artigo}.${n.id}` : null,
        texto: n.texto,
        natureza,
        contexto,
        ordem: i,
        extra: n.extra,
      }));
    });
  }

  // Segregação documental obrigatória é gate: sem segregar, o tratamento não se aplica.
  const seg = rt.segregacao_documento_fiscal;
  if (seg?.obrigatoria) {
    out.push(Exigencia({
      id: `${contexto.artigo}.segregacao`,
      rotulo: seg.regra || 'Segregar valores sujeitos ao regime específico',
      fonte: { artigo: contexto.artigo, dispositivo: null, arquivo: contexto.arquivo },
      natureza: 'gate',
      proposicao: { fato: 'segregacao_documental', operador: 'existe', valor: null },
      forca_minima: 'prova',
      na_ausencia: 'informativo',
      prova_que_resolve: {
        documento: 'documento_fiscal_segregado',
        texto: seg.regra || 'Segregar os valores por tratamento no documento fiscal.',
        quem: 'contador',
        consequencia: seg.consequencia_sem_segregacao || null,
      },
      efeito_se_refutada: 'derruba_norma',
    }));
  }

  return out;
}

/** Uma condição de item de anexo NCM (`item.condicao`) também é exigência. */
function daCondicaoDeItem(condicao, contexto, extra = {}) {
  const texto = String(condicao || '').trim();
  if (!texto) return null;
  return exigenciaDeTexto({
    id: `${contexto.artigo}.${contexto.anexo || 'x'}.${contexto.item ?? 'x'}.cond`,
    texto, natureza: 'condicao', contexto, ordem: 0, extra,
  });
}

module.exports = { compilar, daCondicaoDeItem, exigenciaDeTexto, dispositivoDoTexto, normalizarEntrada };
