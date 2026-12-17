/**
 * Vínculos jurídicos curados para o bloco "Continuar o estudo".
 *
 * Esta fonte é deliberadamente separada das fichas produzidas por IA: cada relação
 * é revisada e versionada no repositório, sem inferência ou pesquisa em runtime.
 */
'use strict';

const catalogo = require('../../data/leitor_lei/correlacoes.json');

const TIPOS_VALIDOS = new Set([
  'fundamenta',
  'define',
  'regulamenta',
  'remete',
  'restringe',
  'exige_comprovacao',
  'interpreta',
]);

function normalizarNumero(numero) {
  const valor = String(numero || '').trim().toUpperCase();
  const match = /^(\d+)(?:-([A-Z]))?$/.exec(valor);
  if (!match) return valor;
  return `${Number(match[1])}${match[2] ? `-${match[2]}` : ''}`;
}

function chave(lei, artigo) {
  return `${String(lei || '').trim()}:${normalizarNumero(artigo)}`;
}

function validar() {
  if (catalogo.schema !== 'leitor_correlacoes_v1' || !Array.isArray(catalogo.artigos)) {
    throw new Error('Catálogo de correlações do Leitor de Lei inválido.');
  }

  const vistas = new Set();
  for (const estudo of catalogo.artigos) {
    const id = chave(estudo.lei, estudo.artigo);
    if (!estudo.lei || !estudo.artigo || vistas.has(id)) {
      throw new Error(`Correlação duplicada ou sem identidade: ${id}`);
    }
    vistas.add(id);
    if (!Array.isArray(estudo.vinculos) || estudo.vinculos.length === 0) {
      throw new Error(`Correlação sem vínculos: ${id}`);
    }
    for (const vinculo of estudo.vinculos) {
      if (!TIPOS_VALIDOS.has(vinculo.tipo)) {
        throw new Error(`Tipo de vínculo inválido em ${id}: ${vinculo.tipo}`);
      }
      if (!vinculo.norma || !vinculo.resumo || !vinculo.ligacao
        || !Array.isArray(vinculo.texto_relacionado) || !vinculo.texto_relacionado.length
        || !Array.isArray(vinculo.fontes) || !vinculo.fontes.length) {
        throw new Error(`Vínculo incompleto em ${id}: ${vinculo.norma || 'sem norma'}`);
      }
      for (const bloco of vinculo.texto_relacionado) {
        if (!bloco.marcador || !bloco.texto) {
          throw new Error(`Texto relacionado incompleto em ${id}: ${vinculo.norma}`);
        }
      }
      for (const fonte of vinculo.fontes) {
        if (!fonte.rotulo || !/^https:\/\//.test(fonte.url || '')) {
          throw new Error(`Fonte oficial incompleta em ${id}: ${vinculo.norma}`);
        }
      }
    }
  }
}

validar();

const indice = new Map(catalogo.artigos.map((estudo) => [chave(estudo.lei, estudo.artigo), estudo]));

function buscar(lei, artigo) {
  const estudo = indice.get(chave(lei, artigo));
  if (!estudo) return null;
  return JSON.parse(JSON.stringify({ ...estudo, schema: catalogo.schema, atualizadoEm: catalogo.atualizado_em }));
}

module.exports = { buscar, validar, normalizarNumero, TIPOS_VALIDOS };
