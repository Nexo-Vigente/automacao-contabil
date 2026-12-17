const { Pool } = require('pg');
require('dotenv').config();

const pool = new Pool({
  host: process.env.DB_HOST || 'localhost',
  port: Number(process.env.DB_PORT) || 5432,
  database: process.env.DB_NAME || (console.error('Preencha DB_NAME em backend/.env'), process.exit(1)),
  user: process.env.DB_USER || 'postgres',
  password: process.env.DB_PASS || process.env.DB_PASSWORD || '',
});

async function up() {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');

    // ============================================
    // TABELA: legal_documents
    // Biblioteca completa de normas, leis e documentos jurídicos
    // ============================================
    await client.query(`
      CREATE TABLE IF NOT EXISTS legal_documents (
        id SERIAL PRIMARY KEY,
        
        -- Categorização
        categoria VARCHAR(50) NOT NULL,  -- FEDERAL, NORMAS_RFB, REFORMA, REGIMES
        tipo VARCHAR(50) NOT NULL,       -- LEI, LC, IN, RES, MANUAL, GUIA
        numero VARCHAR(50),               -- Número da lei/norma
        ano INTEGER,                      -- Ano de publicação
        orgao VARCHAR(50),                -- PLANALTO, RFB, CGSN
        
        -- Identificação
        titulo TEXT NOT NULL,             -- Título completo
        descricao TEXT,                   -- Descrição resumida
        icone VARCHAR(50) DEFAULT '📜',  -- Ícone do card
        
        -- Conteúdo
        url_origem TEXT,                  -- URL oficial
        caminho_arquivo TEXT,             -- Path local do .txt
        conteudo_texto TEXT,              -- Texto completo (para busca)
        conteudo_json JSONB,              -- JSON estruturado (para regimes/reforma)
        
        -- Aplicabilidade
        regimes_aplicaveis TEXT[],        -- ['MEI', 'SIMPLES', 'LUCRO_PRESUMIDO', 'LUCRO_REAL']
        
        -- Metadata
        created_at TIMESTAMPTZ DEFAULT NOW(),
        updated_at TIMESTAMPTZ DEFAULT NOW()
      );
    `);

    // ============================================
    // TABELA: obligations_matrix
    // Regras de negócio e obrigações fiscais
    // ============================================
    await client.query(`
      CREATE TABLE IF NOT EXISTS obligations_matrix (
        id SERIAL PRIMARY KEY,
        regime VARCHAR(50) NOT NULL,         -- MEI, SIMPLES, LUCRO_PRESUMIDO, LUCRO_REAL
        codigo_obrigacao VARCHAR(100) NOT NULL, -- ex: DCTFWEB, DAS, DEFIS
        nome_obrigacao VARCHAR(255) NOT NULL,
        periodicidade VARCHAR(50),           -- MENSAL, ANUAL, POR_OPERACAO
        prazo_regra VARCHAR(255),            -- ex: "DIA_20_MES_SEGUINTE"
        condicoes JSONB,                     -- ex: {"tem_empregado": true}
        doc_pagamento VARCHAR(50),           -- DAS, DARF, DAE, GNRE
        base_legal_refs JSONB,               -- Referências aos IDs de legal_documents
        fonte_info TEXT,
        updated_at TIMESTAMPTZ DEFAULT NOW()
      );
    `);

    // ============================================
    // ÍNDICES PARA PERFORMANCE
    // ============================================
    
    // Índices legal_documents
    await client.query(`CREATE INDEX IF NOT EXISTS idx_legal_docs_categoria ON legal_documents(categoria);`);
    await client.query(`CREATE INDEX IF NOT EXISTS idx_legal_docs_tipo_num ON legal_documents(tipo, numero, ano);`);
    await client.query(`CREATE INDEX IF NOT EXISTS idx_legal_docs_regimes ON legal_documents USING gin(regimes_aplicaveis);`);
    await client.query(`CREATE INDEX IF NOT EXISTS idx_legal_docs_busca ON legal_documents USING gin(to_tsvector('portuguese', titulo || ' ' || COALESCE(descricao, '')));`);
    
    // Índices obligations_matrix
    await client.query(`CREATE INDEX IF NOT EXISTS idx_obligations_regime ON obligations_matrix(regime);`);
    await client.query(`CREATE INDEX IF NOT EXISTS idx_obligations_codigo ON obligations_matrix(codigo_obrigacao);`);

    await client.query('COMMIT');
    console.log('✅ Migration 004: Tabelas legal_documents e obligations_matrix criadas com sucesso!');
    console.log('📚 Pronta para receber:');
    console.log('   - Leis federais (LC 123/2006, etc.)');
    console.log('   - Normas RFB (INs, Resoluções)');
    console.log('   - Reforma Tributária (IBS/CBS)');
    console.log('   - Regimes Tributários (MEI, SN, LP, LR)');
  } catch (err) {
    await client.query('ROLLBACK');
    console.error('❌ Erro na migration:', err);
    throw err;
  } finally {
    client.release();
    await pool.end();
  }
}

up();
