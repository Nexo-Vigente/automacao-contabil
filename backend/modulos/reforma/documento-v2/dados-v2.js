/**
 * Bases de dados v2 da Reforma (estudo → PDF novo).
 * Fonte: backend/data/auditoria_fiscal/V2/*_v2.json
 */
'use strict';

const fs = require('fs');
const path = require('path');

const DIR = path.join(__dirname, '..', '..', '..', 'data', 'auditoria_fiscal', 'V2');

const ARQUIVOS = {
  catalogo_enquadramento: 'catalogo_enquadramento_v2.json',
  cnae_x_codigo_servico: 'cnae_x_codigo_servico_v2.json',
  cfop_natureza: 'cfop_natureza_v2.json',
  ncm_redutor: 'ncm_redutor_v2.json',
  cnae_x_ncm: 'cnae_x_ncm_v2.json',
  cnae_x_ncm_ibge: 'cnae_x_ncm_ibge_v2.json',
  ncm_universo_oficial: 'ncm_universo_oficial_v2.json',
};

const cache = Object.create(null);

function lerJson(nomeArquivo) {
  const abs = path.join(DIR, nomeArquivo);
  if (!fs.existsSync(abs)) {
    throw new Error(`Base v2 ausente: ${abs}`);
  }
  return JSON.parse(fs.readFileSync(abs, 'utf8'));
}

function carregar(chave) {
  if (!ARQUIVOS[chave]) throw new Error(`Chave v2 desconhecida: ${chave}`);
  if (!cache[chave]) {
    cache[chave] = lerJson(ARQUIVOS[chave]);
  }
  return cache[chave];
}

function resumoBases() {
  const cat = carregar('catalogo_enquadramento');
  const mapa = carregar('cnae_x_codigo_servico');
  const cfop = carregar('cfop_natureza');
  const ncm = carregar('ncm_redutor');
  return {
    catalogo_enquadramento: cat.versao || '?',
    sessoes: Array.isArray(cat.indice_sessoes) ? cat.indice_sessoes.length : Object.keys(cat.sessoes || {}).length,
    cnae_x_codigo_servico: mapa.versao || '?',
    cfop_natureza: cfop.versao || '?',
    ncm_redutor: ncm.versao || '?',
  };
}

/** Sessão do catálogo (ex.: "130", "127"). */
function sessaoEnquadramento(id) {
  const cat = carregar('catalogo_enquadramento');
  const key = String(id || '').replace(/\D/g, '');
  return cat.sessoes?.[key] || cat.sessoes?.[String(id)] || null;
}

function listarSessoes() {
  const cat = carregar('catalogo_enquadramento');
  return cat.indice_sessoes || Object.keys(cat.sessoes || {}).map((s) => ({ sessao: s }));
}

/** Pacote completo p/ ctx dos blocos do PDF v2. */
function pacoteBasesV2() {
  return {
    catalogo: carregar('catalogo_enquadramento'),
    cnaeXCodigo: carregar('cnae_x_codigo_servico'),
    cfopNatureza: carregar('cfop_natureza'),
    ncmRedutor: carregar('ncm_redutor'),
    resumo: resumoBases(),
    sessao: sessaoEnquadramento,
    listarSessoes,
  };
}

function limparCache() {
  Object.keys(cache).forEach((k) => { delete cache[k]; });
}

module.exports = {
  ARQUIVOS,
  DIR,
  carregar,
  resumoBases,
  sessaoEnquadramento,
  listarSessoes,
  pacoteBasesV2,
  limparCache,
};
