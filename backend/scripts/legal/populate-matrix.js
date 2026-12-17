/**
 * Script para popular a Matriz de Obrigações no Banco de Dados
 * Lê de backend/data/obrigacoes-por-regime.json
 * Uso: node scripts/legal/populate-matrix.js
 */
require('dotenv').config();
const fs = require('fs');
const path = require('path');
const { Pool } = require('pg');

const pool = new Pool({
  host: process.env.DB_HOST,
  port: process.env.DB_PORT,
  database: process.env.DB_NAME,
  user: process.env.DB_USER,
  password: process.env.DB_PASSWORD,
});

const JSON_PATH = path.join(__dirname, '../../data/obrigacoes-por-regime.json');

// Mapeamento Chaves JSON -> Valores DB
const REGIME_MAP = {
  'mei': 'MEI',
  'simples_nacional': 'SIMPLES_NACIONAL',
  'lucro_presumido': 'LUCRO_PRESUMIDO',
  'lucro_real': 'LUCRO_REAL'
};

async function run() {
  console.log('--- INICIANDO POPULAÇÃO DA MATRIZ ---');
  
  if (!fs.existsSync(JSON_PATH)) {
    console.error('Arquivo JSON não encontrado:', JSON_PATH);
    process.exit(1);
  }

  const data = JSON.parse(fs.readFileSync(JSON_PATH, 'utf-8'));
  const regimes = data.regimes;

  if (!regimes) {
    console.error('Estrutura do JSON inválida (sem chave "regimes").');
    process.exit(1);
  }

  // Limpar tabela antes? Opcional. Vamos fazer Upsert ou Limpar por regime.
  // Para garantir limpeza inicial:
  // await pool.query('TRUNCATE TABLE obligations_matrix RESTART IDENTITY');

  for (const [key, info] of Object.entries(regimes)) {
    const regimeDb = REGIME_MAP[key] || key.toUpperCase();
    console.log(`> Processando regime: ${info.nome} (${regimeDb})`);

    // Opcional: Limpar dados deste regime antes de inserir
    await pool.query('DELETE FROM obligations_matrix WHERE regime = $1', [regimeDb]);

    for (const ob of info.obrigacoes_acessorias) {
      console.log(`  - Inserindo: ${ob.nome}`);
      
      const query = `
        INSERT INTO obligations_matrix 
        (regime, codigo_obrigacao, nome_obrigacao, periodicidade, prazo_regra, condicoes, doc_pagamento, fonte_info, updated_at)
        VALUES ($1, $2, $3, $4, $5, $6, $7, $8, NOW())
      `;
      
      const condicoes = { quando_se_aplica: ob.quando_se_aplica };
      
      await pool.query(query, [
        regimeDb,
        ob.codigo,
        ob.nome,
        ob.periodicidade,
        ob.prazo_resumo,
        condicoes,
        ob.documento_arrecadacao,
        ob.fonte
      ]);
    }
  }

  // Inserir Normas na Tabela de Documentos (seção _normas_resolucoes)
  if (data._normas_resolucoes) {
    console.log('> Processando normas adicionais do JSON...');
    // Aqui poderíamos inserir referências em legal_documents se quiséssemos
    // Mas o fetch-legal-content.js já cuida da maior parte.
    // Vamos apenas logar por enquanto.
  }

  await pool.end();
  console.log('--- FIM DA POPULAÇÃO ---');
}

run();
