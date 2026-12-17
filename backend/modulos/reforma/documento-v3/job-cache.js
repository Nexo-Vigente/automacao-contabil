'use strict';

const crypto = require('crypto');
const path = require('path');
const { spawn } = require('child_process');
const { encrypt, decrypt } = require('../../../utils/encryption');

const VERSAO = 'documento-v3-job-v38-cbs-11-3-ibs-18-7';
const STATUS_ATIVOS = new Set(['fila', 'processando']);
const LIMITE_ORFAO_MS = 25 * 1000;
const INICIO_PROCESSO = Date.now();
const WORKER = path.join(__dirname, '../../../workers/reforma-documento-v3.worker.js');
const tabelasGarantidas = new WeakSet();

const SQL_SCHEMA = `
CREATE TABLE IF NOT EXISTS reforma_documento_v3_job (
  id UUID PRIMARY KEY,
  empresa_id BIGINT NOT NULL REFERENCES empresas(id) ON DELETE CASCADE,
  competencia_chave TEXT NOT NULL,
  versao TEXT NOT NULL,
  geracao INTEGER NOT NULL DEFAULT 1,
  status TEXT NOT NULL CHECK (status IN ('fila', 'processando', 'pronto', 'erro')),
  solicitado_por BIGINT,
  payload TEXT,
  erro TEXT,
  solicitado_em TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  iniciado_em TIMESTAMPTZ,
  concluido_em TIMESTAMPTZ,
  atualizado_em TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (empresa_id, competencia_chave, versao)
)`;

function competenciaChave(valor, empresaFilialId, includeLucroPresumido = false) {
  const limpa = String(valor || '').replace(/\D/g, '');
  const base = /^20\d{4}$/.test(limpa) ? limpa : 'auto';
  const filial = Number(empresaFilialId);
  const comFilial = Number.isInteger(filial) && filial > 0 ? `${base}:f${filial}` : base;
  return includeLucroPresumido ? `${comFilial}:lp` : comFilial;
}

function parseCompetenciaChave(chave) {
  const s = String(chave || '');
  const m = s.match(/^(auto|20\d{4})(?::f(\d+))?(?::lp)?$/);
  if (!m) return { competencia: null, empresaFilialId: null, includeLucroPresumido: false };
  return {
    competencia: m[1] === 'auto' ? null : m[1],
    empresaFilialId: m[2] ? Number(m[2]) : null,
    includeLucroPresumido: /:lp$/.test(s),
  };
}

function workerDoProcessoAnterior(row) {
  if (!row || row.status !== 'processando') return false;
  if (!row.iniciado_em) return true;
  return new Date(row.iniciado_em).getTime() < INICIO_PROCESSO;
}

async function garantirTabela(pool) {
  if (tabelasGarantidas.has(pool)) return;
  await pool.query(SQL_SCHEMA);
  tabelasGarantidas.add(pool);
}

function publico(row, modo = 'tela', formato = 'detalhado') {
  if (!row) return { status: 'ausente' };
  const base = {
    status: row.status,
    jobId: row.id,
    geracao: Number(row.geracao),
    solicitadoEm: row.solicitado_em,
    iniciadoEm: row.iniciado_em,
    concluidoEm: row.concluido_em,
    erro: row.erro || null,
  };
  if (row.status !== 'pronto' || !row.payload) return base;
  try {
    const pacote = JSON.parse(decrypt(row.payload));
    const projecao = pacote?.[formato];
    if (!projecao) throw new Error('FORMATO_AUSENTE');
    return { ...base, formato, ...(modo === 'pdf' ? projecao.pdf : projecao.tela) };
  } catch {
    return { ...base, status: 'erro', erro: 'CACHE_DOCUMENTO_V3_INVALIDO' };
  }
}

function despachar({ tenantSlug, jobId, geracao }) {
  const filho = spawn(process.execPath, [WORKER, '--tenant', tenantSlug, '--job', jobId,
    '--geracao', String(geracao)], {
    detached: true,
    stdio: 'ignore',
    env: process.env,
  });
  filho.on('error', (err) => console.error('[reforma-v3-job] não foi possível iniciar worker:', err.message));
  filho.unref();
}

async function obterOuEnfileirar({ pool, tenantSlug, empresaId, userId, competencia, modo, forcar = false,
  formato = 'detalhado', empresaFilialId = null, includeLucroPresumido = false,
  despacharWorker = despachar }) {
  await garantirTabela(pool);
  const chave = competenciaChave(competencia, empresaFilialId, includeLucroPresumido);
  const agora = Date.now();
  let atual = (await pool.query(`SELECT * FROM reforma_documento_v3_job
    WHERE empresa_id=$1 AND competencia_chave=$2 AND versao=$3`, [empresaId, chave, VERSAO])).rows[0];

  if (workerDoProcessoAnterior(atual)) {
    await pool.query(`UPDATE reforma_documento_v3_job
      SET status='erro', erro='WORKER_INTERROMPIDO', payload=NULL, atualizado_em=NOW()
      WHERE id=$1 AND status='processando'`, [atual.id]);
    atual = { ...atual, status: 'erro', payload: null, erro: 'WORKER_INTERROMPIDO' };
  }

  const idade = atual?.atualizado_em ? agora - new Date(atual.atualizado_em).getTime() : 0;
  const orfao = atual && STATUS_ATIVOS.has(atual.status) && idade > LIMITE_ORFAO_MS;
  const deveRenovar = !atual || orfao || atual.status === 'erro'
    || (forcar && !STATUS_ATIVOS.has(atual.status));

  if (deveRenovar) {
    const id = crypto.randomUUID();
    const r = await pool.query(`INSERT INTO reforma_documento_v3_job
      (id,empresa_id,competencia_chave,versao,geracao,status,solicitado_por,solicitado_em,atualizado_em)
      VALUES ($1,$2,$3,$4,1,'fila',$5,NOW(),NOW())
      ON CONFLICT (empresa_id,competencia_chave,versao) DO UPDATE SET
        id=EXCLUDED.id, geracao=reforma_documento_v3_job.geracao+1, status='fila',
        solicitado_por=EXCLUDED.solicitado_por, payload=NULL, erro=NULL,
        solicitado_em=NOW(), iniciado_em=NULL, concluido_em=NULL, atualizado_em=NOW()
      WHERE reforma_documento_v3_job.status NOT IN ('fila','processando')
         OR reforma_documento_v3_job.atualizado_em < NOW() - INTERVAL '25 seconds'
      RETURNING *`, [id, empresaId, chave, VERSAO, userId || null]);
    if (r.rows[0]) {
      atual = r.rows[0];
      despacharWorker({ tenantSlug, jobId: atual.id, geracao: atual.geracao });
    } else {
      atual = (await pool.query(`SELECT * FROM reforma_documento_v3_job
        WHERE empresa_id=$1 AND competencia_chave=$2 AND versao=$3`, [empresaId, chave, VERSAO])).rows[0];
    }
  } else if (atual && atual.status === 'fila') {
    despacharWorker({ tenantSlug, jobId: atual.id, geracao: atual.geracao });
  }
  return publico(atual, modo, formato);
}

async function obterPronto({ pool, empresaId, competencia, modo, formato = 'detalhado',
  empresaFilialId = null, includeLucroPresumido = false }) {
  await garantirTabela(pool);
  const r = await pool.query(`SELECT * FROM reforma_documento_v3_job
    WHERE empresa_id=$1 AND competencia_chave=$2 AND versao=$3`,
  [empresaId, competenciaChave(competencia, empresaFilialId, includeLucroPresumido), VERSAO]);
  return publico(r.rows[0], modo, formato);
}

function cifrarPacote(pacote) { return encrypt(JSON.stringify(pacote)); }

module.exports = {
  VERSAO,
  SQL_SCHEMA,
  competenciaChave,
  parseCompetenciaChave,
  garantirTabela,
  publico,
  obterOuEnfileirar,
  obterPronto,
  cifrarPacote,
  despachar,
};
