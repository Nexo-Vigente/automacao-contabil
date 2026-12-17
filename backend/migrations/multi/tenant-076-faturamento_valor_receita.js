/**
 * T-FAT-CFOP1 — valor_receita: fatia da NF que é receita bruta (LC 123 art. 3º).
 *
 * `valor_servico` continua = valor documentado da NF (vNF / ValorServicos).
 * `valor_receita` = valor_servico − CFOP não-receita (remessa, transferência, baixa,
 * devolução, entrada no emitente…). NULL = legado ainda não backfillado →
 * COALESCE(valor_receita, valor_servico) nas somas.
 *
 * Notas 100% não-receita também ficam com apenas_contabil=true (fora da apuração).
 */
require('dotenv').config({ path: require('path').join(__dirname, '..', '..', '.env') });
const { pool } = require('../../config/database');

const SQL = `
ALTER TABLE empresa_faturamento_notas
  ADD COLUMN IF NOT EXISTS valor_receita NUMERIC(14,2);

COMMENT ON COLUMN empresa_faturamento_notas.valor_receita IS
  'Receita bruta fiscal da nota (exclui CFOP não-receita). NULL = usar valor_servico.';
`;

async function run() {
  try {
    await pool.query(SQL);
    console.log('Coluna valor_receita criada/verificada.');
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
