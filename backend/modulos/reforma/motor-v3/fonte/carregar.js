/**
 * Carga da base auditada. **Zero decisão tributária aqui** — só I/O e validação.
 *
 * Falha alto e cedo: pasta ausente, JSON inválido ou arquivo não auditado
 * interrompem o carregamento. Um motor que silencia a falta de fonte é um motor
 * que inventa resultado.
 */
'use strict';

const fs = require('fs');
const path = require('path');

const BASE = path.join(__dirname, '..', '..', '..', '..', 'data', 'auditoria_fiscal', 'V3');

const PASTAS = Object.freeze({
  servicos: { dir: path.join(BASE, 'serv_por_artigo'), prefixo: 'serv_art_' },
  ncms: { dir: path.join(BASE, 'ncm_por_artigo'), prefixo: 'ncm_art_' },
  anexos: { dir: path.join(BASE, 'anexos_isolados'), prefixo: 'anexo_' },
  artigos: { dir: path.join(BASE, 'artigos_isolados'), prefixo: 'lei_art_' },
});

let cache = null;

function auditado(status) {
  return /^auditado(?:_|$)/.test(String(status || ''));
}

function statusDoDoc(doc) {
  return doc?.metadata?.status_auditoria || doc?.status || doc?.auditoria?.status || '';
}

/** Lê um JSON e exige que ele esteja auditado. */
function lerAuditado(abs, { exigirAuditoria = true } = {}) {
  let doc;
  try {
    doc = JSON.parse(fs.readFileSync(abs, 'utf8'));
  } catch (e) {
    throw new Error(`MOTOR_LC214_JSON_INVALIDO: ${path.basename(abs)} — ${e.message}`);
  }
  if (exigirAuditoria && !auditado(statusDoDoc(doc))) {
    throw new Error(
      `MOTOR_LC214_FONTE_NAO_AUDITADA: ${path.basename(abs)} (${statusDoDoc(doc) || 'sem status'})`
    );
  }
  return doc;
}

function listar(dir, prefixo) {
  if (!fs.existsSync(dir)) throw new Error(`MOTOR_LC214_PASTA_AUSENTE: ${dir}`);
  return fs.readdirSync(dir)
    .filter((n) => n.startsWith(prefixo) && n.endsWith('.json') && n !== 'INDEX.json')
    .sort()
    .map((n) => ({ nome: n, abs: path.join(dir, n) }));
}

/**
 * Carrega serviços e NCMs — as duas famílias que produzem tratamento tributário.
 * Anexos e artigos isolados são dossiê: carregados sob demanda, não no caminho quente.
 */
function carregar() {
  if (cache) return cache;

  const servicos = [];
  for (const { nome, abs } of listar(PASTAS.servicos.dir, PASTAS.servicos.prefixo)) {
    const doc = lerAuditado(abs);
    if (!String(doc.artigo || '').trim()) {
      throw new Error(`MOTOR_LC214_FONTE_SEM_ARTIGO: ${nome}`);
    }
    servicos.push({ arquivo: nome, doc });
  }

  const ncms = [];
  for (const { nome, abs } of listar(PASTAS.ncms.dir, PASTAS.ncms.prefixo)) {
    const doc = lerAuditado(abs);
    if (!String(doc.artigo || '').trim()) {
      throw new Error(`MOTOR_LC214_FONTE_SEM_ARTIGO: ${nome}`);
    }
    ncms.push({ arquivo: nome, doc });
  }

  // Anexos da lei: trazem `codigos_expressos.nbs_referencias_expressas` — as
  // citações EXPRESSAS da LC 214. É a fonte mais precisa de NBS que existe, e a
  // única que não corre o risco de incluir código que a lei não mencionou.
  const anexos = [];
  for (const { nome, abs } of listar(PASTAS.anexos.dir, PASTAS.anexos.prefixo)) {
    // Anexo participa da compilação ao acrescentar NBS expresso às normas.
    // Logo ele é fonte executável, não mero dossiê: sem status auditado o
    // carregamento precisa falhar, exatamente como serviços e NCMs.
    const doc = lerAuditado(abs);
    if (doc?.artigo) anexos.push({ arquivo: nome, doc });
  }

  if (!servicos.length || !ncms.length) throw new Error('MOTOR_LC214_FONTE_VAZIA');

  cache = Object.freeze({
    servicos: Object.freeze(servicos),
    ncms: Object.freeze(ncms),
    anexos: Object.freeze(anexos),
    /** identidade da base, para o contrato dizer sobre qual versão decidiu */
    versao: `${servicos.length}s+${ncms.length}n+${anexos.length}a`,
  });
  return cache;
}

/** Dossiê legal de um artigo — texto da lei, sob demanda. */
function artigoIsolado(numero) {
  const n = String(numero || '').replace(/[^0-9A-Za-z-]/g, '');
  const abs = path.join(PASTAS.artigos.dir, `lei_art_${n}.json`);
  if (!fs.existsSync(abs)) return null;
  return lerAuditado(abs, { exigirAuditoria: false });
}

function limparCache() { cache = null; }

module.exports = { BASE, PASTAS, carregar, artigoIsolado, limparCache, lerAuditado };
