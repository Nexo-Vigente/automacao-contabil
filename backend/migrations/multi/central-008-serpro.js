/**
 * Migration CENTRAL 008 — flags Serpro por escritório (trial = cache-only).
 * Banco central (DB_CENTRAL).
 */
const SQL = `
ALTER TABLE escritorios
  ADD COLUMN IF NOT EXISTS serpro_ativo BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS serpro_trial BOOLEAN NOT NULL DEFAULT true;

COMMENT ON COLUMN escritorios.serpro_ativo IS 'Admin liberou chamadas Serpro live para o escritório.';
COMMENT ON COLUMN escritorios.serpro_trial IS 'true = cache/mock only (sem custo Serpro).';
`;

async function aplicar(pool) {
  await pool.query(SQL);
}

module.exports = { nome: 'central-008-serpro', aplicar };
