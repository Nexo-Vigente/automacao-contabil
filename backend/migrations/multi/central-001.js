/**
 * Migration CENTRAL 001 — escritórios + usuários + sessões.
 * Banco: cerebro_central
 */
const SQL = `
CREATE TABLE IF NOT EXISTS escritorios (
  id SERIAL PRIMARY KEY,
  slug VARCHAR(63) NOT NULL UNIQUE,
  nome TEXT NOT NULL,
  database_name VARCHAR(63) NOT NULL UNIQUE,
  subdominio VARCHAR(127),
  status VARCHAR(20) NOT NULL DEFAULT 'ativo',
  modulos TEXT[] NOT NULL DEFAULT ARRAY['base'],
  tema JSONB NOT NULL DEFAULT '{}',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_escritorios_slug ON escritorios(slug);
CREATE INDEX IF NOT EXISTS idx_escritorios_status ON escritorios(status);

CREATE TABLE IF NOT EXISTS users (
  id SERIAL PRIMARY KEY,
  id_hash VARCHAR(128) UNIQUE NOT NULL,
  escritorio_id INTEGER NOT NULL REFERENCES escritorios(id) ON DELETE RESTRICT,
  -- Conta Google/Apple pode existir em N escritórios (unicidade POR escritório — fix 09/07)
  google_id VARCHAR(255),
  apple_id VARCHAR(255),
  email VARCHAR(255) NOT NULL,
  name TEXT,
  picture TEXT,
  chat_messages_used INTEGER DEFAULT 0,
  chat_messages_limit INTEGER DEFAULT 60,
  last_reset_month DATE DEFAULT CURRENT_DATE,
  max_companies INTEGER NOT NULL DEFAULT 10,
  created_at TIMESTAMPTZ DEFAULT NOW(),
  last_login TIMESTAMPTZ DEFAULT NOW(),
  UNIQUE (escritorio_id, email),
  UNIQUE (escritorio_id, google_id),
  UNIQUE (escritorio_id, apple_id)
);

CREATE INDEX IF NOT EXISTS idx_users_escritorio ON users(escritorio_id);
CREATE INDEX IF NOT EXISTS idx_users_google_id ON users(google_id);
CREATE INDEX IF NOT EXISTS idx_users_apple_id ON users(apple_id);
CREATE INDEX IF NOT EXISTS idx_users_email ON users(email);
CREATE UNIQUE INDEX IF NOT EXISTS idx_users_id_hash ON users(id_hash);

CREATE TABLE IF NOT EXISTS user_sessions (
  id SERIAL PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  jwt_token TEXT NOT NULL UNIQUE,
  ip_address VARCHAR(45),
  user_agent TEXT,
  expires_at TIMESTAMPTZ NOT NULL,
  created_at TIMESTAMPTZ DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_user_sessions_user_id ON user_sessions(user_id);
CREATE INDEX IF NOT EXISTS idx_user_sessions_jwt ON user_sessions(jwt_token);
CREATE INDEX IF NOT EXISTS idx_user_sessions_expires ON user_sessions(expires_at);

CREATE TABLE IF NOT EXISTS migracoes_aplicadas (
  id SERIAL PRIMARY KEY,
  nome VARCHAR(255) NOT NULL UNIQUE,
  aplicada_em TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
`;

async function aplicar(pool) {
  await pool.query(SQL);
}

module.exports = { nome: 'central-001', aplicar };
