'use strict';

/**
 * A identidade origem/origem_id deve ser única somente entre versões ativas.
 *
 * A migration 034 incluía também o lançamento original já estornado. Isso
 * impedia a postagem da versão substituta, embora o diário histórico estivesse
 * corretamente preservado. A troca do índice ocorre dentro de uma transação:
 * não existe janela sem a proteção de unicidade.
 */
const { pool } = require('../../config/database');

const SQL = `
DROP INDEX IF EXISTS idx_lancamento_origem_unica;

CREATE UNIQUE INDEX idx_lancamento_origem_unica
  ON lancamento (empresa_id, origem, origem_id)
  WHERE origem_id IS NOT NULL
    AND origem <> 'manual'
    AND status <> 'estornado';

COMMENT ON INDEX idx_lancamento_origem_unica IS
  'Uma versão ativa por empresa/origem/origem_id; versões estornadas permanecem no diário';
`;

async function run() {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await client.query(SQL);
    await client.query('COMMIT');
    console.log('tenant-096: unicidade restrita à versão contábil ativa OK');
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}

if (require.main === module) {
  run().then(() => process.exit(0)).catch((err) => {
    console.error(err);
    process.exit(1);
  });
}

module.exports = { SQL, run };
