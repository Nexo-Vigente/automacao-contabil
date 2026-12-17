/**
 * Migration CENTRAL 005 — limite mensal de IA (Consultor) por escritório, em US$.
 *
 * Default US$ 2,00/mês (custo estimado tokens + buscas web).
 * Ajuste por cliente: UPDATE escritorios SET consultor_limite_usd = X WHERE slug = '...';
 * 0 = sem limite (uso ilimitado na nossa chave).
 */
const SQL = `
ALTER TABLE escritorios
  ADD COLUMN IF NOT EXISTS consultor_limite_usd NUMERIC(10, 4) NOT NULL DEFAULT 2.0000;

COMMENT ON COLUMN escritorios.consultor_limite_usd IS
  'Teto mensal estimado (US$) do Consultor IA para este escritório. 0 = sem limite.';
`;

async function aplicar(pool) {
  await pool.query(SQL);
}

module.exports = { nome: 'central-005-consultor-limite', aplicar };
