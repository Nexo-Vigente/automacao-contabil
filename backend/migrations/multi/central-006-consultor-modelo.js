/**
 * Migration CENTRAL 006 - modelo padrao do Consultor IA por escritorio.
 */
const SQL = `
ALTER TABLE escritorios
  ADD COLUMN IF NOT EXISTS consultor_modelo VARCHAR(80) NOT NULL DEFAULT 'claude-haiku-4-5';

COMMENT ON COLUMN escritorios.consultor_modelo IS
  'Modelo Anthropic padrao do Consultor (ex.: claude-haiku-4-5, claude-opus-4-5).';
`;

async function aplicar(pool) {
  await pool.query(SQL);
}

module.exports = { nome: 'central-006-consultor-modelo', aplicar };
