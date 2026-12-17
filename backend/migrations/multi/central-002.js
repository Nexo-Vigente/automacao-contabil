/**
 * Migration CENTRAL 002 — whitelist de e-mails por escritório.
 * Banco: cerebro_central
 */
const SQL = `
ALTER TABLE escritorios
  ADD COLUMN IF NOT EXISTS emails_autorizados TEXT[] NOT NULL DEFAULT '{}';

COMMENT ON COLUMN escritorios.emails_autorizados IS
  'E-mails autorizados a logar neste escritório (Google/Apple). Vazio = ninguém entra.';
`;

async function aplicar(pool) {
  await pool.query(SQL);
}

module.exports = { nome: 'central-002', aplicar };
