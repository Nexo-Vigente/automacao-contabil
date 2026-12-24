/**
 * tenant-114 — Histórico de folha pelo totalizador da empresa (S-5011), mês a mês.
 *
 * Uma linha por empresa + competência: se o eSocial tem S-5011 (competência fechada) e,
 * depois do download, a base de INSS da folha (sócios + empregados). O XML do S-5011 fica
 * cifrado em esocial_historico_folha (tenant-108), com socio_id NULL.
 */
'use strict';

const SQL = `
CREATE TABLE IF NOT EXISTS esocial_folha_empresa_mes (
  id SERIAL PRIMARY KEY,
  empresa_id INTEGER NOT NULL REFERENCES empresas(id) ON DELETE CASCADE,
  competencia CHAR(7) NOT NULL,
  status VARCHAR(20) NOT NULL DEFAULT 'pendente',
  ids_evento JSONB NOT NULL DEFAULT '[]'::jsonb,
  evento_id VARCHAR(40),
  base_total NUMERIC(14,2),
  base_socios NUMERIC(14,2),
  base_empregados NUMERIC(14,2),
  inss_segurados NUMERIC(14,2),
  mensagem TEXT,
  consultado_em TIMESTAMPTZ,
  atualizado_em TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (empresa_id, competencia)
);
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
    .then(() => console.log('tenant-114: folha da empresa por mês (S-5011) OK'))
    .catch((err) => { console.error(err); process.exitCode = 1; })
    .finally(encerrarPools);
}
