/**
 * tenant-105 — idempotência do S-1299 sem movimento por empresa/competência.
 */
'use strict';

const SQL = `
CREATE UNIQUE INDEX IF NOT EXISTS idx_esocial_sem_movimento_competencia
  ON esocial_eventos (empresa_id, competencia, passo_id, COALESCE(modo_operacao, 'producao'))
  WHERE socio_id IS NULL
    AND competencia IS NOT NULL
    AND passo_id = 'sem_movimento_s1299';
`;

async function aplicar(pool) {
  await pool.query(SQL);
}

module.exports = { SQL, aplicar };

if (require.main === module) {
  require('dotenv').config({ path: require('path').join(__dirname, '..', '..', '.env') });
  const { getTenantPool, encerrarPools } = require('../../config/conexao');
  const dbName = process.env.DB_NAME
    || process.env[`TENANT_DB_${String(process.env.DEV_TENANT || '').toUpperCase()}`]
    || null;
  if (!dbName) throw new Error('Informe DB_NAME ou DEV_TENANT com TENANT_DB_* correspondente.');
  aplicar(getTenantPool(dbName))
    .then(() => console.log('tenant-105: idempotência eSocial sem movimento OK'))
    .catch((err) => { console.error(err); process.exitCode = 1; })
    .finally(encerrarPools);
}
