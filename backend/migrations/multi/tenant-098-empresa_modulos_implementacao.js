/** Estado individual de módulos sensíveis por empresa. Sem linha = liberado; a trava é opcional (tenant-112). */
const { Pool } = require('pg');
const MODULOS_SENSIVEIS = ['simples', 'lucro', 'mei', 'esocial', 'notas', 'situacao', 'caixa-postal'];
const SQL = `
CREATE TABLE IF NOT EXISTS empresa_modulos_implementacao (
  empresa_id INTEGER NOT NULL REFERENCES empresas(id) ON DELETE CASCADE,
  modulo TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'IMPLEMENTACAO_NECESSARIA'
    CHECK (status IN ('IMPLEMENTACAO_NECESSARIA', 'ATIVO')),
  atualizado_em TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  atualizado_por TEXT,
  PRIMARY KEY (empresa_id, modulo),
  CHECK (modulo IN ('simples','lucro','mei','esocial','notas','situacao','caixa-postal'))
);
`;
async function aplicar(pool) { await pool.query(SQL); }
if (require.main === module) {
  require('dotenv').config({ path: require('path').join(__dirname, '../../../.env.local') });
  const pool = new Pool({ host: process.env.DB_HOST || 'localhost', port: Number(process.env.DB_PORT) || 5432, user: process.env.DB_USER || 'postgres', password: process.env.DB_PASS || process.env.DB_PASSWORD || '', database: process.env.DB_NAME });
  aplicar(pool).then(() => console.log('empresa_modulos_implementacao pronta.')).finally(() => pool.end());
}
module.exports = { aplicar, MODULOS_SENSIVEIS };
