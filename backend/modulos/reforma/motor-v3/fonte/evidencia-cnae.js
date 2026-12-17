'use strict';

function digitos(valor) {
  return String(valor == null ? '' : valor).replace(/\D/g, '');
}

function localizarNoNode(node, cnae, contexto = {}, saida = [], vistos = new Set()) {
  if (!node || typeof node !== 'object' || vistos.has(node)) return saida;
  vistos.add(node);
  if (Array.isArray(node)) {
    node.forEach((item) => localizarNoNode(item, cnae, contexto, saida, vistos));
    return saida;
  }
  const ctx = {
    ...contexto,
    inciso: node.inciso || contexto.inciso || null,
    bloco: node.id || node.bloco || contexto.bloco || null,
  };
  for (const status of ['entra', 'duvida', 'excluido']) {
    const linhas = Array.isArray(node[status]) ? node[status] : [];
    for (const row of linhas) {
      if (digitos(row?.cnae).slice(0, 7) !== cnae) continue;
      saida.push(Object.freeze({ ...row, status, inciso: row.inciso || ctx.inciso, bloco: ctx.bloco }));
    }
  }
  for (const [chave, valor] of Object.entries(node)) {
    if (['entra', 'duvida', 'excluido'].includes(chave)) continue;
    localizarNoNode(valor, cnae, ctx, saida, vistos);
  }
  return saida;
}

function localizar({ base, cnae, artigo, inciso = null, origem = null } = {}) {
  const codigo = digitos(cnae).slice(0, 7);
  if (!codigo) return null;
  const fonte = (base?.servicos || []).find(({ doc }) => String(doc?.artigo) === String(artigo));
  if (!fonte) return null;
  const linhas = [];
  localizarNoNode(fonte.doc.mapa_operacional, codigo, {}, linhas);
  for (const [nome, bloco] of Object.entries(fonte.doc.blocos_operacionais || {})) {
    localizarNoNode(bloco?.mapa_operacional || bloco, codigo, { inciso: nome, bloco: nome }, linhas);
  }
  return linhas.find((linha) => inciso && String(linha.inciso) === String(inciso)
    && (!origem || linha.status === origem))
    || linhas.find((linha) => !origem || linha.status === origem)
    || linhas[0]
    || null;
}

module.exports = { localizar, localizarNoNode };
