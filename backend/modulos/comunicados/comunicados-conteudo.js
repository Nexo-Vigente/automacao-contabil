'use strict';

const MAX_TITULO = 180;
const MAX_BLOCOS = 30;
const MAX_TEXTO_BLOCO = 12000;
const TIPOS = new Set(['paragrafo', 'lista', 'destaque', 'quadro', 'fontes']);
const VARIAVEIS = new Set([
  'empresa.razao_social',
  'empresa.nome_fantasia',
  'empresa.cnpj',
  'competencia',
]);

function limparTexto(value, max = MAX_TEXTO_BLOCO) {
  return String(value == null ? '' : value)
    .replace(/\u0000/g, '')
    .replace(/[\u0001-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '')
    .slice(0, max);
}

function esc(value) {
  return limparTexto(value, 100000)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#039;');
}

function idSeguro(value, index) {
  const id = String(value || '').trim();
  return /^[a-zA-Z0-9_-]{1,80}$/.test(id) ? id : `bloco-${index + 1}`;
}

function normalizarConteudo(input = {}) {
  const titulo = limparTexto(input.titulo || 'Novo comunicado', MAX_TITULO).trim() || 'Novo comunicado';
  const raw = Array.isArray(input.blocos) ? input.blocos.slice(0, MAX_BLOCOS) : [];
  const blocos = raw.map((bloco, index) => {
    const tipo = TIPOS.has(bloco?.tipo) ? bloco.tipo : 'paragrafo';
    const base = { id: idSeguro(bloco?.id, index), tipo };
    if (tipo === 'lista' || tipo === 'fontes') {
      return {
        ...base,
        titulo: tipo === 'fontes' ? 'Fontes e base legal' : limparTexto(bloco?.titulo, 180).trim(),
        itens: (Array.isArray(bloco?.itens) ? bloco.itens : [])
          .slice(0, 30)
          .map((item) => limparTexto(item, 1000).trim())
          .filter(Boolean),
      };
    }
    if (tipo === 'quadro') {
      return {
        ...base,
        titulo: limparTexto(bloco?.titulo, 180).trim(),
        texto: limparTexto(bloco?.texto),
      };
    }
    return { ...base, texto: limparTexto(bloco?.texto) };
  });
  return {
    titulo,
    exibir_destinatario: input.exibir_destinatario !== false,
    blocos: blocos.length ? blocos : [{ id: 'bloco-1', tipo: 'paragrafo', texto: '' }],
  };
}

function normalizarIndicadores(input) {
  const vistos = new Set();
  return (Array.isArray(input) ? input : []).slice(0, 20).flatMap((item) => {
    const chave = String(item?.chave || '').trim().toLowerCase();
    if (!/^[a-z0-9_]{1,60}$/.test(chave) || vistos.has(chave)) return [];
    vistos.add(chave);
    return [{
      chave,
      rotulo: limparTexto(item?.rotulo || chave, 100).trim(),
      valor: limparTexto(item?.valor, 300).trim(),
    }];
  });
}

function variaveisPermitidas(indicadores = []) {
  const set = new Set(VARIAVEIS);
  for (const i of normalizarIndicadores(indicadores)) set.add(`indicador.${i.chave}`);
  return set;
}

function resolverVariaveis(texto, dados = {}, indicadores = []) {
  const permitidas = variaveisPermitidas(indicadores);
  const mapaIndicadores = Object.fromEntries(normalizarIndicadores(indicadores).map((i) => [i.chave, i.valor]));
  const valores = {
    'empresa.razao_social': dados.empresa?.razao_social || '',
    'empresa.nome_fantasia': dados.empresa?.nome_fantasia || '',
    'empresa.cnpj': dados.empresa?.cnpj || '',
    competencia: dados.competencia || '',
  };
  return limparTexto(texto, 100000).replace(/\{\{\s*([a-zA-Z0-9_.-]+)\s*\}\}/g, (match, chave) => {
    if (!permitidas.has(chave)) return match;
    if (chave.startsWith('indicador.')) return mapaIndicadores[chave.slice(10)] || '';
    return String(valores[chave] || '');
  });
}

function renderizarBlocos(conteudo, dados, indicadores) {
  const c = normalizarConteudo(conteudo);
  const renderText = (txt) => esc(resolverVariaveis(txt, dados, indicadores)).replace(/\n/g, '<br>');
  return c.blocos.map((bloco) => {
    if (bloco.tipo === 'lista' || bloco.tipo === 'fontes') {
      const titulo = bloco.titulo ? `<h2>${renderText(bloco.titulo)}</h2>` : '';
      return `<section class="com-bloco com-bloco--${bloco.tipo}">${titulo}<ul>${bloco.itens.map((i) => `<li>${renderText(i)}</li>`).join('')}</ul></section>`;
    }
    if (bloco.tipo === 'destaque') {
      return `<aside class="com-bloco com-bloco--destaque">${renderText(bloco.texto)}</aside>`;
    }
    if (bloco.tipo === 'quadro') {
      const titulo = bloco.titulo ? `<h2>${renderText(bloco.titulo)}</h2>` : '';
      return `<section class="com-bloco com-bloco--quadro">${titulo}<p>${renderText(bloco.texto)}</p></section>`;
    }
    return `<p class="com-bloco com-bloco--paragrafo">${renderText(bloco.texto)}</p>`;
  }).join('');
}

function nomeArquivoSeguro(nome) {
  return limparTexto(nome || 'comunicado', 100)
    .normalize('NFD').replace(/[\u0300-\u036f]/g, '')
    .toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'comunicado';
}

module.exports = {
  MAX_BLOCOS,
  normalizarConteudo,
  normalizarIndicadores,
  resolverVariaveis,
  renderizarBlocos,
  nomeArquivoSeguro,
  esc,
};
