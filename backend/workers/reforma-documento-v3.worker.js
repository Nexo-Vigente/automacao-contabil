#!/usr/bin/env node
'use strict';

const path = require('path');
const os = require('os');
require('dotenv').config({ path: path.join(__dirname, '..', '.env') });

const { getCentralPool, getTenantPool, encerrarPools } = require('../config/conexao');
const { runWithTenantContext } = require('../nucleo/tenant/tenant-context');
const documentoV3 = require('../modulos/reforma/documento-v3');
const jobCache = require('../modulos/reforma/documento-v3/job-cache');
const { poolDoEscritorio } = require('../nucleo/ambiente/compartimento-simulado');

function argumentos(argv) {
  const out = {};
  for (let i = 2; i < argv.length; i += 1) {
    if (argv[i] === '--tenant') out.tenant = String(argv[++i] || '').trim().toLowerCase();
    else if (argv[i] === '--job') out.job = String(argv[++i] || '').trim();
    else if (argv[i] === '--geracao') out.geracao = Number(argv[++i]);
  }
  if (!/^[a-z0-9-]{2,40}$/.test(out.tenant || '')) throw new Error('WORKER_TENANT_INVALIDO');
  if (!/^[0-9a-f-]{36}$/i.test(out.job || '')) throw new Error('WORKER_JOB_INVALIDO');
  if (!Number.isInteger(out.geracao) || out.geracao <= 0) throw new Error('WORKER_GERACAO_INVALIDA');
  return out;
}

async function executar(opcoes = argumentos(process.argv)) {
  const central = getCentralPool();
  const tenant = await central.query(`SELECT slug,database_name,status,serpro_ambiente,ambiente_tipo FROM escritorios
    WHERE slug=$1 LIMIT 1`, [opcoes.tenant]);
  if (!tenant.rows[0] || tenant.rows[0].status === 'inativo') throw new Error('WORKER_TENANT_AUSENTE');
  // Mesmo ambiente (Simulado/Produção) da requisição que criou o job.
  const pool = await poolDoEscritorio(tenant.rows[0], getTenantPool(tenant.rows[0].database_name));
  await jobCache.garantirTabela(pool);
  /* Um único Motor pesado por VPS. O lock vive na conexão central e não mistura
     dados: ele ordena CPU, enquanto cada job continua no banco físico do tenant. */
  const trava = await central.connect();
  try {
    await trava.query('SELECT pg_advisory_lock($1,$2)', [214, 3001]);
    try { os.setPriority(0, 10); } catch { /* prioridade é proteção adicional */ }
    const claim = await pool.query(`UPDATE reforma_documento_v3_job
      SET status='processando', iniciado_em=NOW(), atualizado_em=NOW(), erro=NULL
      WHERE id=$1 AND geracao=$2 AND versao=$3 AND status='fila'
      RETURNING *`, [opcoes.job, opcoes.geracao, jobCache.VERSAO]);
    if (!claim.rows[0]) return { reivindicado: false };
    const job = claim.rows[0];
    const inicio = Date.now();
    const batimento = setInterval(() => {
      pool.query(`UPDATE reforma_documento_v3_job SET atualizado_em=NOW()
        WHERE id=$1 AND geracao=$2 AND status='processando'`, [job.id, job.geracao]).catch(() => {});
    }, 8000);
    try {
      const chave = jobCache.parseCompetenciaChave(job.competencia_chave);
      const pacote = await runWithTenantContext({ tenantPool: pool, slug: opcoes.tenant,
        tenant: tenant.rows[0] }, () => documentoV3.gerarPacoteHtml({
        dbPool: pool,
        tenantSlug: opcoes.tenant,
        empresaId: Number(job.empresa_id),
        empresaFilialId: chave.empresaFilialId,
        includeLucroPresumido: !!chave.includeLucroPresumido,
        userId: job.solicitado_por ? Number(job.solicitado_por) : null,
        competenciaSolicitada: chave.competencia,
      }));
      await pool.query(`UPDATE reforma_documento_v3_job SET status='pronto',payload=$3,
        erro=NULL,concluido_em=NOW(),atualizado_em=NOW()
        WHERE id=$1 AND geracao=$2 AND status='processando'`,
      [job.id, job.geracao, jobCache.cifrarPacote(pacote)]);
      console.log(`[reforma-v3-worker] pronto tenant=${opcoes.tenant} empresa=${job.empresa_id} ms=${Date.now() - inicio}`);
      return { reivindicado: true, pronto: true };
    } catch (err) {
      await pool.query(`UPDATE reforma_documento_v3_job SET status='erro',payload=NULL,
        erro=$3,concluido_em=NOW(),atualizado_em=NOW()
        WHERE id=$1 AND geracao=$2`, [job.id, job.geracao, String(err.message || err).slice(0, 2000)]);
      console.error(`[reforma-v3-worker] falha tenant=${opcoes.tenant} empresa=${job.empresa_id}:`, err.message || err);
      return { reivindicado: true, pronto: false };
    } finally {
      clearInterval(batimento);
    }
  } finally {
    await trava.query('SELECT pg_advisory_unlock($1,$2)', [214, 3001]).catch(() => {});
    trava.release();
  }
}

if (require.main === module) {
  executar().then(() => encerrarPools()).then(() => process.exit(0)).catch(async (err) => {
    console.error('[reforma-v3-worker] fatal:', err.message || err);
    await encerrarPools().catch(() => {});
    process.exit(1);
  });
}

module.exports = { argumentos, executar };
