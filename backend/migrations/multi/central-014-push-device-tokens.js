/**
 * Migration CENTRAL 014 — (obsoleta para o produto)
 * A tentativa com FCM foi abandonada. O fluxo atual é a notificação local no app.
 * Tabelas/coluna podem existir sem uso; preferência fica no SharedPreferences.
 */
module.exports = {
  id: 'central-014-push-device-tokens',
  async aplicar(client) {
    await client.query(`
      ALTER TABLE users
        ADD COLUMN IF NOT EXISTS push_digest_ativo BOOLEAN NOT NULL DEFAULT true
    `);
    await client.query(`
      COMMENT ON COLUMN users.push_digest_ativo IS
        'OBSOLETO — digest do app é local (SharedPreferences). Coluna sem uso.'
    `);

    await client.query(`
      CREATE TABLE IF NOT EXISTS user_device_tokens (
        id BIGSERIAL PRIMARY KEY,
        user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        escritorio_id INTEGER NOT NULL REFERENCES escritorios(id) ON DELETE CASCADE,
        token TEXT NOT NULL,
        platform VARCHAR(16) NOT NULL DEFAULT 'unknown',
        ativo BOOLEAN NOT NULL DEFAULT true,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        UNIQUE (token)
      )
    `);
    await client.query(`
      CREATE INDEX IF NOT EXISTS idx_user_device_tokens_user
        ON user_device_tokens (user_id) WHERE ativo = true
    `);
    await client.query(`
      CREATE INDEX IF NOT EXISTS idx_user_device_tokens_escritorio
        ON user_device_tokens (escritorio_id) WHERE ativo = true
    `);
    await client.query(`
      COMMENT ON TABLE user_device_tokens IS
        'OBSOLETO — FCM removido. Tabela sem uso.'
    `);
  },
};
