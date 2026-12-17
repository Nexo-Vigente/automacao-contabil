/**
 * Apresentação editorial por tenant.
 *
 * Padrão global sempre existe. Um tenant pode ter
 * `data/marca-escritorio/<slug>/reforma-v3.json` para escolher ordem,
 * visibilidade, variantes cadastradas e densidade — nunca CSS arbitrário.
 */
'use strict';

const fs = require('fs');
const path = require('path');

const { pastaMarcaEscritorio } = require('../../../utils/pastas-cliente');

const RAIZ_MARCA = pastaMarcaEscritorio();
const DENSIDADES = new Set(['compacta', 'padrao', 'confortavel']);

function exigirSlug(tenantSlug) {
  const slug = String(tenantSlug || '').trim().toLowerCase();
  if (!/^[a-z0-9-]{2,40}$/.test(slug)) throw new Error('DOCUMENTO_V3_APRESENTACAO_TENANT_INVALIDO');
  return slug;
}

function numeroLimitado(valor, fallback, min, max) {
  const n = Number(valor);
  return Number.isFinite(n) && n >= min && n <= max ? n : fallback;
}

function normalizar(raw = {}, idsDisponiveis = []) {
  const conhecidos = new Set(idsDisponiveis.map((id) => String(id).toUpperCase()));
  const blocos = raw.blocos && typeof raw.blocos === 'object' ? raw.blocos : {};
  const validarIds = (lista, campo) => (Array.isArray(lista) ? lista : []).map((id) => {
    const chave = String(id || '').trim().toUpperCase();
    if (!conhecidos.has(chave)) throw new Error(`DOCUMENTO_V3_APRESENTACAO_BLOCO_INVALIDO: ${campo}.${chave}`);
    return chave;
  });
  const ordemPedida = validarIds(blocos.ordem, 'ordem');
  const ocultar = new Set(validarIds(blocos.ocultar, 'ocultar'));
  const ordemBase = ordemPedida.length
    ? [...ordemPedida, ...idsDisponiveis.filter((id) => !ordemPedida.includes(id))]
    : [...idsDisponiveis];
  const ordem = Object.freeze([...new Set(ordemBase)].filter((id) => !ocultar.has(id)));
  const variantes = Object.freeze(Object.fromEntries(Object.entries(blocos.variantes || {}).map(([id, nome]) => {
    const chave = String(id).trim().toUpperCase();
    if (!conhecidos.has(chave)) throw new Error(`DOCUMENTO_V3_APRESENTACAO_BLOCO_INVALIDO: variantes.${chave}`);
    const variante = String(nome || '').trim().toLowerCase();
    if (!/^[a-z0-9-]{1,40}$/.test(variante)) throw new Error(`DOCUMENTO_V3_APRESENTACAO_VARIANTE_INVALIDA: ${chave}`);
    return [chave, variante];
  })));
  const visual = raw.visual && typeof raw.visual === 'object' ? raw.visual : {};
  const densidade = DENSIDADES.has(visual.densidade) ? visual.densidade : 'padrao';

  return Object.freeze({
    schema: 'reforma_apresentacao_v3',
    preset: String(raw.preset || 'padrao').trim().toLowerCase(),
    ordem,
    variantes,
    visual: Object.freeze({
      densidade,
      escalaFonte: numeroLimitado(visual.escalaFonte, 1, 0.85, 1.2),
      raioPx: numeroLimitado(visual.raioPx, 7, 0, 24),
    }),
  });
}

function resolver({ tenantSlug, idsDisponiveis } = {}) {
  const slug = exigirSlug(tenantSlug);
  const arquivo = path.join(RAIZ_MARCA, slug, 'reforma-v3.json');
  if (!fs.existsSync(arquivo)) return normalizar({}, idsDisponiveis);
  let raw;
  try { raw = JSON.parse(fs.readFileSync(arquivo, 'utf8')); }
  catch (erro) { throw new Error(`DOCUMENTO_V3_APRESENTACAO_JSON_INVALIDO: ${slug}: ${erro.message}`); }
  return normalizar(raw, idsDisponiveis);
}

function css(config) {
  const visual = config?.visual || {};
  const escala = numeroLimitado(visual.escalaFonte, 1, 0.85, 1.2);
  const raio = numeroLimitado(visual.raioPx, 7, 0, 24);
  const densidade = DENSIDADES.has(visual.densidade) ? visual.densidade : 'padrao';
  const paddingTabela = densidade === 'compacta' ? '1px 5px' : densidade === 'confortavel' ? '4px 8px' : '2px 6px';
  return `
:root{--rt3-font-scale:${escala};--rt3-radius:${raio}px}
.rt3-doc{font-size:calc(11px * var(--rt3-font-scale))}
.rt3-doc .satable-wrap,.rt3-doc .stat,.rt3-doc .comp-table,.rt3-doc .reco-clientes{border-radius:var(--rt3-radius)}
.rt3-doc .satable th,.rt3-doc .satable td{padding:${paddingTabela}}
`.trim();
}

module.exports = { resolver, normalizar, css, exigirSlug, RAIZ_MARCA };
