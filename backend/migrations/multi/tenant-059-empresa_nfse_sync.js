/**
 * Controle de sincronização de NFS-e por API (ADN e futuros providers).
 * Guarda o último NSU consumido por empresa → importação incremental (não re-baixa tudo).
 */
require('dotenv').config({ path: require('path').join(__dirname, '..', '..', '.env') });
const { pool } = require('../../config/database');

const SQL = `
CREATE TABLE IF NOT EXISTS empresa_nfse_sync (
  empresa_id INTEGER NOT NULL REFERENCES empresas(id) ON DELETE CASCADE,
  provider VARCHAR(24) NOT NULL DEFAULT 'adn',
  ultimo_nsu BIGINT NOT NULL DEFAULT 0,
  ultima_qtd INTEGER NOT NULL DEFAULT 0,
  sincronizado_em TIMESTAMPTZ,
  PRIMARY KEY (empresa_id, provider)
);
`;

async function run() {
  try {
    await pool.query(SQL);
    console.log('Tabela empresa_nfse_sync criada/verificada.');
  } finally {
    await pool.end();
  }
}

run().catch((err) => { console.error(err); process.exit(1); });
