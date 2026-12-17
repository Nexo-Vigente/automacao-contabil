/**
 * Opt-in do usuário para receber Radar Contábil (notícias) no Telegram.
 */
module.exports = {
  id: 'central-013-telegram-noticias',
  async aplicar(client) {
    await client.query(`
      ALTER TABLE users
        ADD COLUMN IF NOT EXISTS telegram_noticias_ativo BOOLEAN NOT NULL DEFAULT false
    `);
    await client.query(`
      COMMENT ON COLUMN users.telegram_noticias_ativo IS
        'Usuário quer receber digest de notícias (Radar Contábil) no Telegram'
    `);
  },
};
