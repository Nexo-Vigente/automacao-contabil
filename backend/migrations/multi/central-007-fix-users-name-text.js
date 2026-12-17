/**
 * Migration CENTRAL 007 — users.name e users.picture para TEXT.
 *
 * Problema: name e picture são CRIPTOGRAFADOS antes de gravar (utils/encryptFields.js →
 * `users: ['name','picture',...]`). O resultado da cifra (iv:salt:tag:encrypted) excede
 * VARCHAR(255)/(500) → erro "value too long for type character varying(255)" no LOGIN
 * (Google/Apple). Um login real quebrou por isso.
 *
 * Solução: alterar para TEXT (sem limite prático). Espelha a migration legada
 * `migrations/011_fix_users_name_column.js` para o central multi-tenant.
 *
 * Idempotente: ALTER TYPE TEXT em coluna já TEXT é no-op seguro.
 */
const SQL = `
ALTER TABLE users ALTER COLUMN name TYPE TEXT;
ALTER TABLE users ALTER COLUMN picture TYPE TEXT;
`;

async function aplicar(pool) {
  await pool.query(SQL);
}

module.exports = { nome: 'central-007-fix-users-name-text', aplicar };
