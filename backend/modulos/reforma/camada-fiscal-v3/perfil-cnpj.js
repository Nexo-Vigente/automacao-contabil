'use strict';

const perfilLegado = require('../reforma-perfil.service');

function digitos(valor) {
  return String(valor == null ? '' : valor).replace(/\D/g, '');
}

function textoRegime(cadastro) {
  return perfilLegado.textoRegimeReceita(cadastro?.regimeRaw).trim();
}

/**
 * Perfil cadastral não é prova do crédito da operação. Ele responde somente
 * se o adquirente parece apto a entrar no regime de crédito; Motor V3, uso e
 * documento fiscal continuam gates separados.
 */
function classificarPerfilCnpj({ documento, cadastro = null } = {}) {
  const doc = digitos(documento);
  if (doc.length === 11) {
    return Object.freeze({ estado: 'nao_elegivel', credito: false, rotulo: 'não toma (PF)',
      fundamento: null, fonte: 'documento_fiscal', confianca: 'alta', regime: 'PF' });
  }
  if (doc.length !== 14) {
    return Object.freeze({ estado: 'indeterminado', credito: null, rotulo: 'não identificado',
      fundamento: null, fonte: 'documento_fiscal', confianca: 'baixa', regime: null });
  }
  if (!cadastro || cadastro.ok === false) {
    return Object.freeze({ estado: 'indeterminado', credito: null, rotulo: 'cadastro não confirmado',
      fundamento: null, fonte: cadastro?.fromDb ? 'cache_cnpj' : 'consulta_cnpj',
      confianca: 'baixa', regime: null });
  }

  const natureza = perfilLegado.classificarCreditoPorNatureza(cadastro.codigo);
  const regime = textoRegime(cadastro);
  const fonte = cadastro.fromDb ? 'cache_cnpj' : 'consulta_cnpj';
  if (natureza?.status === 'nao_credita') {
    return Object.freeze({ estado: 'nao_elegivel', credito: false,
      rotulo: natureza.label || 'não toma crédito', fundamento: natureza.artigos?.join(', ') || null,
      fonte, confianca: 'media', regime: regime || null, naturezaCodigo: cadastro.codigo || null });
  }
  if (natureza?.status === 'incerto') {
    return Object.freeze({ estado: 'condicionado', credito: null, rotulo: 'natureza jurídica a confirmar',
      fundamento: natureza.artigos?.join(', ') || null, fonte, confianca: 'media',
      regime: regime || null, naturezaCodigo: cadastro.codigo || null });
  }
  if (cadastro.opcaoMei === true) {
    return Object.freeze({ estado: 'condicionado', credito: null, rotulo: 'MEI · confirmar tratamento',
      fundamento: 'art. 47', fonte, confianca: 'alta', regime: 'MEI', naturezaCodigo: cadastro.codigo || null });
  }
  if (cadastro.opcaoSimples === true) {
    return Object.freeze({ estado: 'condicionado', credito: null, rotulo: 'Simples · crédito condicionado',
      fundamento: 'art. 47', fonte, confianca: 'alta', regime: 'Simples Nacional', naturezaCodigo: cadastro.codigo || null });
  }
  const regular = /presumido|lucro\s*real|\breal\b/i.test(regime);
  if (natureza?.credita && regular) {
    return Object.freeze({ estado: 'potencial', credito: true, rotulo: 'art. 47 · crédito potencial',
      fundamento: 'art. 47', fonte, confianca: 'alta', regime, naturezaCodigo: cadastro.codigo || null });
  }
  if (natureza?.credita) {
    return Object.freeze({ estado: 'indicio', credito: null, rotulo: 'art. 47 · indício empresarial',
      fundamento: 'art. 47', fonte, confianca: 'media', regime: regime || null,
      naturezaCodigo: cadastro.codigo || null });
  }
  return Object.freeze({ estado: 'indeterminado', credito: null, rotulo: 'regime/natureza a confirmar',
    fundamento: null, fonte, confianca: 'baixa', regime: regime || null,
    naturezaCodigo: cadastro.codigo || null });
}

/**
 * Consulta o cadastro de cada CNPJ e classifica o perfil.
 *
 * `cadastrosOut`, quando passado, recebe o cadastro **cru** de cada documento. O perfil
 * classificado responde "toma crédito?"; o `regimeId` do fornecedor precisa de
 * `opcaoSimples`/`opcaoMei`/`regimeRaw`, que a classificação já consumiu e descartou.
 * Em vez de consultar duas vezes, a mesma ida devolve as duas leituras.
 */
async function carregarPerfisCnpj({ dbPool, tomadores = [], consultarCnpj = null, cadastrosOut = null } = {}) {
  const documentos = [...new Set(tomadores.map((item) => digitos(item.documento))
    .filter((doc) => doc.length === 14))];
  const cache = new Map();
  const consultar = consultarCnpj || ((cnpj) => perfilLegado.obterNaturezaCnpj(cnpj, cache, dbPool));
  const perfis = new Map();
  const concorrencia = 5;
  for (let i = 0; i < documentos.length; i += concorrencia) {
    await Promise.all(documentos.slice(i, i + concorrencia).map(async (documento) => {
      const cadastro = await consultar(documento);
      if (cadastrosOut instanceof Map) cadastrosOut.set(documento, cadastro);
      perfis.set(documento, classificarPerfilCnpj({ documento, cadastro }));
    }));
  }
  return perfis;
}

function aplicarPerfisTomadores(top, perfis = new Map()) {
  const aplicar = (item) => {
    const perfil = item.docTipo === 'cnpj'
      ? (perfis.get(digitos(item.documento)) || classificarPerfilCnpj({ documento: item.documento }))
      : classificarPerfilCnpj({ documento: item.documento });
    const estadoCombinado = item.creditoRamo === false ? 'vedado_ramo'
      : perfil.credito === false ? 'nao_elegivel_cliente'
        : item.creditoRamo === true && perfil.credito === true ? 'potencial' : 'a_confirmar';
    return Object.freeze({ ...item, perfilCliente: perfil, creditoCliente: perfil.credito, estadoCombinado });
  };
  return Object.freeze({ ...top,
    venda: Object.freeze((top.venda || []).map(aplicar)),
    servico: Object.freeze((top.servico || []).map(aplicar)),
  });
}

/**
 * O regime do fornecedor, e só ele.
 *
 * `classificarPerfilCnpj` responde "este parceiro **toma** crédito?" — pergunta do
 * adquirente, que é o que o C0T precisa saber do cliente. Do fornecedor a pergunta é
 * outra: "comprar dele **gera** crédito para nós?", e ela depende do tratamento da
 * operação, não do cadastro dele. São coisas diferentes e o C3 não responde a segunda:
 * ele lista o regime, que é fato cadastral, e para por aí. Quem decide crédito é o C4,
 * com o Motor V3 — por isso `credito` **não** é copiado para o item de fornecedor.
 *
 * `tom` é só a cor do selo, no vocabulário que o bloco já usa.
 */
function tomDoRegime(regime) {
  const r = String(regime || '');
  if (/^PF$/i.test(r)) return 'pf';
  if (/MEI/i.test(r)) return 'mei';
  if (/simples/i.test(r)) return 'simples';
  if (/presumido|real/i.test(r)) return 'fora';
  return 'incerto';
}

/**
 * Aplica o perfil cadastral a cada fornecedor.
 *
 * Além do rótulo do regime (que o C3 mostra), sai o `regimeId` — a chave que separa
 * `lucro_real`/`lucro_presumido` (crédito confirmado) de `incerto`/`fora_simples`
 * (crédito provável) e de `simples`/`mei`/`imune_isento` (regra própria). O C4 depende
 * dessa separação para montar os três cenários; o C3 ignora e mostra só o rótulo.
 *
 * A classificação é a mesma da 2.001 (`classificarRegimeFornecedor`): é doutrina de
 * cadastro, não consulta banco, e reescrevê-la aqui criaria uma segunda leitura do mesmo
 * CNPJ.
 */
function aplicarPerfisFornecedores(top, perfis = new Map(), cadastros = new Map()) {
  const aplicar = (item) => {
    const doc = digitos(item.documento);
    const perfil = perfis.get(doc) || classificarPerfilCnpj({ documento: item.documento });
    const cadastro = cadastros.get(doc) || null;
    const reg = perfilLegado.classificarRegimeFornecedor({
      /* O classificador decide pelo COMPRIMENTO do documento, não pelo documento. */
      docLen: doc.length,
      regimeConsultado: !!cadastro,
      opcaoMei: cadastro?.opcaoMei,
      opcaoSimples: cadastro?.opcaoSimples,
      regimeRaw: cadastro?.regimeRaw,
      ok: cadastro?.ok,
    });
    const regime = perfil.regime || null;
    return Object.freeze({
      ...item,
      regime,
      regimeId: reg.regimeId,
      /* Sem regime confirmado a tela diz que não consultou — não chuta "fora do Simples". */
      regimeLabel: regime || reg.regimeLabel || 'não conseguido consultar',
      regimeTom: regime ? tomDoRegime(regime) : reg.regimeTom || 'incerto',
      regimeFonte: perfil.fonte || null,
      regimeConfianca: perfil.confianca || 'baixa',
    });
  };
  return Object.freeze({
    ...top,
    compra: Object.freeze((top.compra || []).map(aplicar)),
    servico: Object.freeze((top.servico || []).map(aplicar)),
    todos: Object.freeze((top.todos || []).map(aplicar)),
  });
}

module.exports = {
  classificarPerfilCnpj,
  carregarPerfisCnpj,
  aplicarPerfisTomadores,
  aplicarPerfisFornecedores,
  tomDoRegime,
  textoRegime,
};
