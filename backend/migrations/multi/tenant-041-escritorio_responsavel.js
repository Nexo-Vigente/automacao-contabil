/**
 * Escritório responsável (contratante Serpro) — um por usuário da plataforma.
 * Executar: node migrations/041_escritorio_responsavel.js
 */
const path = require('path');
const { Pool } = require('pg');
require('dotenv').config({ path: path.resolve(__dirname, '../../.env') });

const pool = new Pool({
  host: process.env.DB_HOST || 'localhost',
  port: Number(process.env.DB_PORT) || 5432,
  database: process.env.DB_NAME || (console.error('Preencha DB_NAME em backend/.env'), process.exit(1)),
  user: process.env.DB_USER || 'postgres',
  password: process.env.DB_PASS || process.env.DB_PASSWORD || '',
});

const SQL = `
CREATE TABLE IF NOT EXISTS escritorio_responsavel (
  id SERIAL PRIMARY KEY,
  user_id INTEGER NOT NULL UNIQUE REFERENCES users(id) ON DELETE CASCADE,
  razao_social TEXT,
  nome_fantasia TEXT,
  cnpj VARCHAR(14) NOT NULL,
  serpro_consumer_key_enc TEXT NOT NULL,
  serpro_consumer_secret_enc TEXT NOT NULL,
  pfx_criptografado TEXT NOT NULL,
  senha_criptografada TEXT NOT NULL,
  cert_titular TEXT,
  cert_valido_de TIMESTAMPTZ,
  cert_valido_ate TIMESTAMPTZ,
  contador_nome TEXT,
  contador_cpf VARCHAR(11),
  contador_crc VARCHAR(64),
  endereco TEXT,
  procuracao_lembrete TEXT,
  criado_em TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  atualizado_em TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_escritorio_responsavel_user
  ON escritorio_responsavel (user_id);

COMMENT ON TABLE escritorio_responsavel IS
  'Contratante Integra Contador (e-CNPJ + credenciais API) por usuário — white-label';
`;

async function run() {
  try {
    await pool.query(SQL);
    console.log('Tabela escritorio_responsavel criada/verificada.');
  } catch (err) {
    console.error('Erro:', err.message);
    process.exit(1);
  } finally {
    await pool.end();
  }
}

run();
