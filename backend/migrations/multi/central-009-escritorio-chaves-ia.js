/**
 * Migration CENTRAL 009 — chaves IA por escritório (Consultor).
 * Banco central (DB_CENTRAL).
 */
const SQL = `
ALTER TABLE escritorios
  ADD COLUMN IF NOT EXISTS anthropic_api_key TEXT,
  ADD COLUMN IF NOT EXISTS openai_api_key TEXT;

COMMENT ON COLUMN escritorios.anthropic_api_key IS 'Chave Anthropic do escritório (AES-256-GCM). Fallback: env ANTHROPIC_KEY__SLUG ou global.';
COMMENT ON COLUMN escritorios.openai_api_key IS 'Chave OpenAI do escritório (AES-256-GCM). Fallback: env OPENAI_KEY__SLUG ou global.';
`;

async function aplicar(pool) {
  await pool.query(SQL);
}

module.exports = { nome: 'central-009-escritorio-chaves-ia', aplicar };
