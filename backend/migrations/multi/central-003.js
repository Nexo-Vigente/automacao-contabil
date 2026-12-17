/**
 * Migration CENTRAL 003 — limite de CNPJs (empresas) por escritório.
 * Banco: cerebro_central
 */
const SQL = `
ALTER TABLE escritorios
  ADD COLUMN IF NOT EXISTS max_companies INTEGER NOT NULL DEFAULT 10;

COMMENT ON COLUMN escritorios.max_companies IS
  'Máximo de CNPJs/empresas na carteira deste escritório (plano comercial).';
`;

async function aplicar(pool) {
  await pool.query(SQL);
}

module.exports = { nome: 'central-003', aplicar };
