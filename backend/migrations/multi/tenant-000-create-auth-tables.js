/**
 * 🔐 MIGRATION: CRIAÇÃO DAS TABELAS DE AUTENTICAÇÃO
 * Sistema: Nexo Automação Contábil
 * Versão: tabelas de usuário e sessão do escritório.
 */

const path = require('path');
const { Pool } = require('pg');
require('dotenv').config({ path: path.resolve(__dirname, '../../.env') });

const pool = new Pool({
  host: process.env.DB_HOST || 'localhost',
  port: Number(process.env.DB_PORT) || 5432,
  database: process.env.DB_NAME || (console.error('Preencha DB_NAME em backend/.env'), process.exit(1)),
  user: process.env.DB_USER || 'postgres',
  password: process.env.DB_PASS || process.env.DB_PASSWORD || '',
});

async function createAuthTables() {
  const client = await pool.connect();
  
  try {
    console.log('🔐 Iniciando criação das tabelas de autenticação...\n');

    // ============================================
    // 1️⃣ TABELA: users
    // ============================================
    console.log('📋 Criando tabela: users...');
    await client.query(`
      CREATE TABLE IF NOT EXISTS users (
        id SERIAL PRIMARY KEY,
        id_hash VARCHAR(128) UNIQUE NOT NULL,
        
        -- OAuth IDs (Google e Apple)
        google_id VARCHAR(255) UNIQUE,
        apple_id VARCHAR(255) UNIQUE,
        
        -- Dados básicos do usuário
        email VARCHAR(255) NOT NULL UNIQUE,
        name VARCHAR(255),
        picture VARCHAR(500),
        
        -- Controle de uso (60 pesquisas gratuitas por mês)
        chat_messages_used INTEGER DEFAULT 0,
        chat_messages_limit INTEGER DEFAULT 60,
        last_reset_month DATE DEFAULT CURRENT_DATE,
        
        -- Timestamps
        created_at TIMESTAMPTZ DEFAULT NOW(),
        last_login TIMESTAMPTZ DEFAULT NOW()
      );
    `);
    console.log('✅ Tabela users criada com sucesso!\n');

    // Índices da tabela users
    console.log('📌 Criando índices da tabela users...');
    await client.query(`
      CREATE INDEX IF NOT EXISTS idx_users_google_id ON users(google_id);
    `);
    await client.query(`
      CREATE INDEX IF NOT EXISTS idx_users_apple_id ON users(apple_id);
    `);
    await client.query(`
      CREATE INDEX IF NOT EXISTS idx_users_email ON users(email);
    `);
    await client.query(`
      CREATE UNIQUE INDEX IF NOT EXISTS idx_users_id_hash ON users(id_hash);
    `);
    console.log('✅ Índices da tabela users criados!\n');

    // ============================================
    // 2️⃣ TABELA: user_sessions
    // ============================================
    console.log('📋 Criando tabela: user_sessions...');
    await client.query(`
      CREATE TABLE IF NOT EXISTS user_sessions (
        id SERIAL PRIMARY KEY,
        user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        
        -- JWT e metadata
        jwt_token TEXT NOT NULL UNIQUE,
        ip_address VARCHAR(45),
        user_agent TEXT,
        
        -- Controle de expiração
        expires_at TIMESTAMPTZ NOT NULL,
        created_at TIMESTAMPTZ DEFAULT NOW()
      );
    `);
    console.log('✅ Tabela user_sessions criada com sucesso!\n');

    // Índices da tabela user_sessions
    console.log('📌 Criando índices da tabela user_sessions...');
    await client.query(`
      CREATE INDEX IF NOT EXISTS idx_user_sessions_user_id ON user_sessions(user_id);
    `);
    await client.query(`
      CREATE INDEX IF NOT EXISTS idx_user_sessions_jwt_token ON user_sessions(jwt_token);
    `);
    await client.query(`
      CREATE INDEX IF NOT EXISTS idx_user_sessions_expires_at ON user_sessions(expires_at);
    `);
    console.log('✅ Índices da tabela user_sessions criados!\n');

    // ============================================
    // 🧹 LIMPEZA AUTOMÁTICA DE SESSÕES EXPIRADAS
    // ============================================
    console.log('🧹 Configurando limpeza automática de sessões expiradas...');
    await client.query(`
      CREATE OR REPLACE FUNCTION cleanup_expired_sessions()
      RETURNS void AS $$
      BEGIN
        DELETE FROM user_sessions WHERE expires_at < NOW();
      END;
      $$ LANGUAGE plpgsql;
    `);
    console.log('✅ Função de limpeza criada com sucesso!\n');

    // ============================================
    // 📊 VERIFICAÇÃO FINAL
    // ============================================
    console.log('📊 Verificando tabelas criadas...\n');
    
    const tables = await client.query(`
      SELECT tablename 
      FROM pg_tables 
      WHERE schemaname = 'public' 
      AND tablename IN ('users', 'user_sessions')
      ORDER BY tablename;
    `);

    console.log('✅ Tabelas criadas:');
    tables.rows.forEach((table, index) => {
      console.log(`   ${index + 1}. ${table.tablename}`);
    });

    console.log('\n🎉 SUCESSO! Todas as tabelas de autenticação foram criadas!\n');
    console.log('📝 Próximos passos:');
    console.log('   1. Configure as variáveis de ambiente (GOOGLE_CLIENT_ID, JWT_SECRET)');
    console.log('   2. Instale as dependências: npm install jsonwebtoken google-auth-library');
    console.log('   3. Implemente os services e middleware\n');

  } catch (error) {
    console.error('❌ ERRO ao criar tabelas:', error.message);
    console.error('Stack:', error.stack);
    throw error;
  } finally {
    client.release();
    await pool.end();
  }
}

// Executar
createAuthTables()
  .then(() => {
    console.log('✅ Script finalizado com sucesso!');
    process.exit(0);
  })
  .catch((error) => {
    console.error('❌ Erro fatal:', error);
    process.exit(1);
  });
