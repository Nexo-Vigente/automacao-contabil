/**
 * Migration CENTRAL 004 — Telegram (1 bot por escritório + chat_id por usuário).
 * Banco: cerebro_central
 */
const SQL = `
ALTER TABLE escritorios
  ADD COLUMN IF NOT EXISTS telegram_bot_token TEXT,
  ADD COLUMN IF NOT EXISTS telegram_ativo BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS telegram_digest_mode VARCHAR(24) NOT NULL DEFAULT 'resumo',
  ADD COLUMN IF NOT EXISTS telegram_interval_min INTEGER NOT NULL DEFAULT 60;

COMMENT ON COLUMN escritorios.telegram_bot_token IS 'Token do BotFather (AES-256-GCM via ENCRYPTION_KEY).';
COMMENT ON COLUMN escritorios.telegram_ativo IS 'Robô de obrigações ligado para o escritório.';
COMMENT ON COLUMN escritorios.telegram_digest_mode IS 'resumo | por_empresa';

ALTER TABLE users
  ADD COLUMN IF NOT EXISTS telegram_chat_id TEXT,
  ADD COLUMN IF NOT EXISTS telegram_notificacoes_ativo BOOLEAN NOT NULL DEFAULT false;

COMMENT ON COLUMN users.telegram_chat_id IS 'Chat ID Telegram do usuário (criptografado).';
COMMENT ON COLUMN users.telegram_notificacoes_ativo IS 'Usuário recebe digest de obrigações.';
`;

async function aplicar(pool) {
  await pool.query(SQL);
}

module.exports = { nome: 'central-004-telegram', aplicar };
