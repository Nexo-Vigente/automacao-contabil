/**
 * Número/pasta da empresa no escritório (apelido do contador, ex. 0008).
 * Exibido antes do nome no Empresa Hub.
 *
 *   DB_NAME=plataforma_escritorio node migrations/multi/tenant-077-empresa_numero.js
 */
require('dotenv').config({ path: require('path').join(__dirname, '..', '..', '.env') });
const { pool } = require('../../config/database');

const SQL = `
ALTER TABLE empresas
  ADD COLUMN IF NOT EXISTS numero_empresa VARCHAR(20);

COMMENT ON COLUMN empresas.numero_empresa IS
  'Código/pasta interno do escritório (ex. 0008). Opcional.';
`;

async function run() {
  try {
    await pool.query(SQL);
    console.log('Coluna numero_empresa criada/verificada.');
  } finally {
    await pool.end();
  }
}

if (require.main === module) {
  run().catch((err) => {
    console.error(err);
    process.exit(1);
  });
}

module.exports = { run };
