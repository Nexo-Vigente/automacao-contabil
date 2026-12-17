'use strict';
const { pool } = require('../../config/database');

async function run() {
  await pool.query(`CREATE TABLE IF NOT EXISTS reforma_auditoria_resumo_cache (
    empresa_id BIGINT NOT NULL, janela_chave TEXT NOT NULL, versao TEXT NOT NULL,
    fingerprint TEXT NOT NULL, payload TEXT NOT NULL, atualizado_em TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    PRIMARY KEY (empresa_id, janela_chave, versao)
  )`);
  console.log('tenant-094: cache de resumo da Auditoria da Reforma OK');
}
if (require.main === module) run().then(() => process.exit(0)).catch((e) => { console.error(e); process.exit(1); });
module.exports = { run };
