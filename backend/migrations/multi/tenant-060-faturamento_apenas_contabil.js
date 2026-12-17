/**
 * Faturamento: separar receita CONTÁBIL da base FISCAL.
 *
 * Um crédito bancário (OFX/Pix) importado como faturamento é receita para a
 * contabilidade, mas NEM sempre é receita de serviço tributável — quem classifica
 * é o contador. A flag `apenas_contabil` tira a nota da base da apuração fiscal
 * (MIT/DCTFWeb/PIS/COFINS/ISS) SEM apagar nada: continua na contabilidade e fica
 * auditável, com `motivo_fiscal` guardando a justificativa.
 *
 * Backfill: tudo que veio de OFX/Pix (dados_parseados.origemImportacao começa com
 * 'ofx') entra já como apenas_contabil = true (decisão "automático p/ OFX/Pix").
 */
require('dotenv').config({ path: require('path').join(__dirname, '..', '..', '.env') });
const { pool } = require('../../config/database');

const MOTIVO_PADRAO_OFX =
  'Crédito bancário (OFX/Pix) — lançado na contabilidade, mas não é receita de '
  + 'serviço tributável (sem NFS-e). Fora da base fiscal por classificação do contador.';

const SQL = `
ALTER TABLE empresa_faturamento_notas
  ADD COLUMN IF NOT EXISTS apenas_contabil BOOLEAN NOT NULL DEFAULT false;

ALTER TABLE empresa_faturamento_notas
  ADD COLUMN IF NOT EXISTS motivo_fiscal TEXT;

CREATE INDEX IF NOT EXISTS idx_fat_notas_apenas_contabil
  ON empresa_faturamento_notas (empresa_id, competencia, apenas_contabil);
`;

async function run() {
  try {
    await pool.query(SQL);
    console.log('Colunas apenas_contabil / motivo_fiscal criadas/verificadas.');

    // Backfill: OFX/Pix já importados → só contábil (automático).
    const bf = await pool.query(
      `UPDATE empresa_faturamento_notas
          SET apenas_contabil = true,
              motivo_fiscal = COALESCE(motivo_fiscal, $1)
        WHERE apenas_contabil = false
          AND dados_parseados->>'origemImportacao' LIKE 'ofx%'
        RETURNING id`,
      [MOTIVO_PADRAO_OFX]
    );
    console.log(`Backfill OFX/Pix → apenas_contabil: ${bf.rowCount} nota(s).`);
  } finally {
    await pool.end();
  }
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
