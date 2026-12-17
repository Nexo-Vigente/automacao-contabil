'use strict';

const auditoriaV2 = require('./documento-auditoria-v2');
const { carregarEmpresaLeve } = require('./documento-v2/empresa-leve-v2');
const { carregarFaturamentoLeve } = require('./documento-v2/faturamento-leve-v2');
const { encrypt, decrypt } = require('../../utils/encryption');
const { runWithTenantContext } = require('../../nucleo/tenant/tenant-context');
const { parsePa, listar12MesesAtePa } = require('../../utils/pgdasReceitasOpcao');

const VERSAO = 'aud-resumo-v1';
const TTL_MS = 30 * 60 * 1000;
const jobs = new Map();

async function ensureCache(pool) {
  await pool.query(`CREATE TABLE IF NOT EXISTS reforma_auditoria_resumo_cache (
    empresa_id BIGINT NOT NULL, janela_chave TEXT NOT NULL, versao TEXT NOT NULL,
    fingerprint TEXT NOT NULL, payload TEXT NOT NULL, atualizado_em TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    PRIMARY KEY (empresa_id, janela_chave, versao)
  )`);
}

async function fingerprint(pool, empresaId, janelaChave) {
  let pa = parsePa(janelaChave);
  if (!pa) {
    const pr = await pool.query(`SELECT MAX(competencia) pa FROM empresa_faturamento_notas
      WHERE empresa_id=$1 AND situacao IS DISTINCT FROM 'cancelada'
        AND COALESCE(apenas_contabil,false)=false`, [empresaId]);
    pa = parsePa(pr.rows[0]?.pa);
  }
  const comps = pa ? listar12MesesAtePa(pa).map(String) : [];
  if (!comps.length) return '0:0:0:0';
  const base = `SELECT
      COUNT(*) FILTER (WHERE situacao IS DISTINCT FROM 'cancelada'
        AND COALESCE(apenas_contabil,false)=false %SENTIDO%)::bigint qtd,
      COALESCE(MAX(id) FILTER (WHERE situacao IS DISTINCT FROM 'cancelada'
        AND COALESCE(apenas_contabil,false)=false %SENTIDO%),0)::bigint max_id,
      COALESCE(MAX(atualizado_em),TIMESTAMPTZ 'epoch') alterado,
      COALESCE(SUM(id),0)::numeric soma_ids
    FROM empresa_faturamento_notas WHERE empresa_id=$1 AND competencia=ANY($2::text[])`;
  let r;
  try {
    r = await pool.query(base.replaceAll('%SENTIDO%', " AND COALESCE(impacta_faturamento, COALESCE(sentido,'emitida')='emitida')=true"), [empresaId, comps]);
  } catch (err) {
    if (err?.code !== '42703') throw err;
    try {
      r = await pool.query(base.replaceAll('%SENTIDO%', " AND COALESCE(sentido,'emitida')='emitida'"), [empresaId, comps]);
    } catch (legacyErr) {
      if (legacyErr?.code !== '42703') throw legacyErr;
      const legado = base
        .replaceAll('%SENTIDO%', '')
        .replace("COALESCE(MAX(atualizado_em),TIMESTAMPTZ 'epoch') alterado", "COALESCE(MAX(xmin::text::bigint),0)::text alterado");
      r = await pool.query(legado, [empresaId, comps]);
    }
  }
  const x = r.rows[0] || {};
  return `${comps[0]}-${comps[comps.length - 1]}:${x.qtd || 0}:${x.max_id || 0}:${x.soma_ids || 0}:${String(x.alterado || 0)}`;
}

async function buscarPersistido(pool, empresaId, competenciaReferencia = null) {
  const janela = competenciaReferencia || 'auto';
  await ensureCache(pool);
  const fp = await fingerprint(pool, empresaId, janela);
  const r = await pool.query(`SELECT payload FROM reforma_auditoria_resumo_cache
    WHERE empresa_id=$1 AND janela_chave=$2 AND versao=$3 AND fingerprint=$4`,
  [empresaId, janela, VERSAO, fp]);
  if (!r.rowCount) return null;
  try { return JSON.parse(decrypt(r.rows[0].payload)); } catch { return null; }
}

function chave(tenantSlug, empresaId, competenciaReferencia) {
  return `${String(tenantSlug || '').toLowerCase()}|${Number(empresaId)}|${competenciaReferencia || 'auto'}|${VERSAO}`;
}

function publico(job) {
  if (!job) return { status: 'ausente' };
  return {
    status: job.status,
    iniciadoEm: job.iniciadoEm,
    concluidoEm: job.concluidoEm || null,
    erro: job.erro || null,
    ...(job.status === 'pronto' ? { anexo: job.anexo } : {}),
  };
}

function obter(tenantSlug, empresaId, competenciaReferencia = null) {
  const key = chave(tenantSlug, empresaId, competenciaReferencia);
  const job = jobs.get(key);
  if (job?.status === 'pronto' && Date.now() - job.concluidoMs > TTL_MS) {
    jobs.delete(key);
    return null;
  }
  return job || null;
}

function iniciar({ userId, empresaId, tenantSlug, competenciaReferencia = null, tenantPool }) {
  const existente = obter(tenantSlug, empresaId, competenciaReferencia);
  if (existente?.status === 'processando' || existente?.status === 'pronto') return publico(existente);
  const key = chave(tenantSlug, empresaId, competenciaReferencia);
  const job = { status: 'processando', iniciadoEm: new Date().toISOString() };
  jobs.set(key, job);

  // Responde imediatamente; o pool do tenant é capturado explicitamente.
  setImmediate(() => runWithTenantContext({ tenantPool, slug: tenantSlug, tenant: { slug: tenantSlug } }, async () => {
    const inicio = Date.now();
    try {
      const empresa = await carregarEmpresaLeve(userId, empresaId);
      if (!empresa) throw new Error('Empresa não encontrada.');
      const faturamento = await carregarFaturamentoLeve(empresaId, { competenciaReferencia });
      job.anexo = await auditoriaV2.montarAnexo(userId, empresaId, tenantSlug, {
        empresa, faturamento, pool: tenantPool,
      });
      await ensureCache(tenantPool);
      const janela = competenciaReferencia || 'auto';
      const fp = await fingerprint(tenantPool, empresaId, janela);
      await tenantPool.query(`INSERT INTO reforma_auditoria_resumo_cache
        (empresa_id, janela_chave, versao, fingerprint, payload, atualizado_em)
        VALUES ($1,$2,$3,$4,$5,NOW()) ON CONFLICT (empresa_id,janela_chave,versao)
        DO UPDATE SET fingerprint=EXCLUDED.fingerprint,payload=EXCLUDED.payload,atualizado_em=NOW()`,
      [empresaId, janela, VERSAO, fp, encrypt(JSON.stringify(job.anexo))]);
      job.status = 'pronto';
      job.concluidoMs = Date.now();
      job.concluidoEm = new Date(job.concluidoMs).toISOString();
      console.log(`[reforma-v2] auditoria-job pronto empresa=${empresaId} tenant=${tenantSlug} ms=${Date.now() - inicio}`);
    } catch (err) {
      job.status = 'erro';
      job.erro = err.message || String(err);
      console.error(`[reforma-v2] auditoria-job falha empresa=${empresaId} tenant=${tenantSlug}:`, job.erro);
    }
  }));
  return publico(job);
}

module.exports = { iniciar, obter, publico, chave, buscarPersistido, fingerprint, VERSAO };
