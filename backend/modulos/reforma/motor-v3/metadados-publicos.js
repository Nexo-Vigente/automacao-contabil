/**
 * Metadados públicos e reproduzíveis do estudo produzido pelo Motor LC 214.
 *
 * Esta é uma fronteira deliberadamente estreita. O bloco pode acompanhar uma
 * resolução ou, futuramente, um documento, mas não revela fatos fiscais,
 * classificadores, valores, método de decisão nem qualquer dado da empresa.
 */
'use strict';

const crypto = require('crypto');

const VERSAO_MOTOR = '3.1.0';
const DATA_CORTE_LEGISLATIVO = '2026-08-22';
const FONTES_LEGAIS_RESUMIDAS = Object.freeze([
  'Lei Complementar 214/2025',
  'Lei Complementar 227/2026',
]);

function somenteChaves(obj, permitidas, campo) {
  if (!obj || typeof obj !== 'object' || Array.isArray(obj)) {
    throw new Error(`MOTOR_LC214_METADATA_${campo.toUpperCase()}_INVALIDO`);
  }
  const extras = Object.keys(obj).filter((chave) => !permitidas.includes(chave));
  if (extras.length) {
    throw new Error(`MOTOR_LC214_METADATA_CAMPO_NAO_PUBLICO: ${campo}.${extras.join(',')}`);
  }
}

function isoData(valor, campo) {
  const s = String(valor || '').trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) {
    throw new Error(`MOTOR_LC214_METADATA_${campo.toUpperCase()}_INVALIDA`);
  }
  const data = new Date(`${s}T00:00:00.000Z`);
  if (Number.isNaN(data.getTime()) || data.toISOString().slice(0, 10) !== s) {
    throw new Error(`MOTOR_LC214_METADATA_${campo.toUpperCase()}_INVALIDA`);
  }
  return s;
}

/** Hash determinístico apenas das fontes efetivamente carregadas pelo V3. */
function hashBaseAuditada(base) {
  const familias = ['servicos', 'ncms', 'anexos'];
  const hash = crypto.createHash('sha256');
  for (const familia of familias) {
    const docs = [...(base?.[familia] || [])].sort((a, b) =>
      String(a.arquivo || '').localeCompare(String(b.arquivo || '')));
    for (const fonte of docs) {
      hash.update(familia);
      hash.update('\0');
      hash.update(String(fonte.arquivo || ''));
      hash.update('\0');
      hash.update(JSON.stringify(fonte.doc || null));
      hash.update('\0');
    }
  }
  return hash.digest('hex');
}

function manifestoBase(base) {
  return Object.freeze({
    versaoMotor: VERSAO_MOTOR,
    versaoBase: base?.versao || null,
    hashBaseSha256: hashBaseAuditada(base),
  });
}

/**
 * Cria a única forma pública dos metadados. Campos extras do chamador são
 * ignorados por construção para evitar exposição acidental.
 */
function criar({
  manifesto,
  processadoEm = new Date(),
  dataCorteLegislativo = DATA_CORTE_LEGISLATIVO,
} = {}) {
  if (!manifesto?.versaoMotor || !manifesto?.hashBaseSha256) {
    throw new Error('MOTOR_LC214_METADATA_MANIFESTO_AUSENTE');
  }
  const instante = processadoEm instanceof Date ? processadoEm : new Date(processadoEm);
  if (Number.isNaN(instante.getTime())) {
    throw new Error('MOTOR_LC214_METADATA_PROCESSAMENTO_INVALIDO');
  }

  return Object.freeze({
    natureza: 'estudo_tecnico_de_simulacao',
    aviso: 'Simulação informativa baseada na legislação vigente na data de corte; não constitui determinação tributária.',
    versaoMotor: manifesto.versaoMotor,
    baseLegal: Object.freeze({
      versao: manifesto.versaoBase || null,
      dataCorte: isoData(dataCorteLegislativo, 'data_corte'),
      fontes: FONTES_LEGAIS_RESUMIDAS,
    }),
    processadoEm: instante.toISOString(),
  });
}

/** Valida também objetos reidratados, impedindo que contornem a fábrica segura. */
function validar(estudo) {
  somenteChaves(estudo,
    ['natureza', 'aviso', 'versaoMotor', 'baseLegal', 'processadoEm'],
    'estudo');
  somenteChaves(estudo.baseLegal, ['versao', 'dataCorte', 'fontes'], 'baseLegal');
  if (estudo.natureza !== 'estudo_tecnico_de_simulacao') {
    throw new Error('MOTOR_LC214_METADATA_NATUREZA_INVALIDA');
  }
  if (!/^[0-9]+\.[0-9]+\.[0-9]+$/.test(String(estudo.versaoMotor || ''))
      || (estudo.baseLegal.versao != null
        && !/^[a-zA-Z0-9+._-]+$/.test(String(estudo.baseLegal.versao)))) {
    throw new Error('MOTOR_LC214_METADATA_IDENTIDADE_INVALIDA');
  }
  isoData(estudo.baseLegal.dataCorte, 'data_corte');
  if (!Array.isArray(estudo.baseLegal.fontes)
      || estudo.baseLegal.fontes.length !== FONTES_LEGAIS_RESUMIDAS.length
      || estudo.baseLegal.fontes.some((fonte, i) => fonte !== FONTES_LEGAIS_RESUMIDAS[i])) {
    throw new Error('MOTOR_LC214_METADATA_FONTES_INVALIDAS');
  }
  const processado = new Date(estudo.processadoEm);
  if (Number.isNaN(processado.getTime())) {
    throw new Error('MOTOR_LC214_METADATA_PROCESSAMENTO_INVALIDO');
  }
  return estudo;
}

module.exports = {
  VERSAO_MOTOR,
  DATA_CORTE_LEGISLATIVO,
  FONTES_LEGAIS_RESUMIDAS,
  hashBaseAuditada,
  manifestoBase,
  criar,
  validar,
};
