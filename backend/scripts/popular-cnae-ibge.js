/**
 * Popula as tabelas CNAE a partir da API do IBGE (v2).
 * Base: https://servicodados.ibge.gov.br/api/v2/cnae/
 * Executar após a migration 005: node scripts/popular-cnae-ibge.js
 * Resposta da API: id, descricao e, quando existir, observacoes (array de texto).
 */
require('dotenv').config({ path: require('path').join(__dirname, '..', '.env') });
const { poolReferencia: pool } = require('../config/database');

const BASE = 'https://servicodados.ibge.gov.br/api/v2/cnae';

function obs(arr) {
  if (!Array.isArray(arr) || arr.length === 0) return null;
  return arr.join('\n\n');
}

// Delay para evitar rate limiting da API IBGE
function delay(ms) {
  return new Promise(resolve => setTimeout(resolve, ms));
}

async function get(url) {
  await delay(150); // 150ms entre requisições (segurança)
  const res = await fetch(url);
  if (!res.ok) throw new Error(`${url} ${res.status}`);
  return res.json();
}

async function run() {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');

    // 1. Seções
    const secoes = await get(`${BASE}/secoes`);
    for (const s of secoes) {
      await client.query(
        `INSERT INTO cnae_secoes (codigo, descricao, observacoes) VALUES ($1, $2, $3)
         ON CONFLICT (codigo) DO UPDATE SET descricao = EXCLUDED.descricao, observacoes = EXCLUDED.observacoes`,
        [s.id, s.descricao || '', obs(s.observacoes)]
      );
    }
    console.log('Seções:', secoes.length);

    // 2. Divisões (por seção)
    let totalDiv = 0;
    console.log('\n📂 Processando divisões...');
    for (const s of secoes) {
      console.log(`  Seção ${s.id}: ${s.descricao.substring(0, 50)}...`);
      const divs = await get(`${BASE}/secoes/${encodeURIComponent(s.id)}/divisoes`);
      const [{ id: secaoId }] = (await client.query('SELECT id FROM cnae_secoes WHERE codigo = $1', [s.id])).rows;
      for (const d of divs) {
        await client.query(
          `INSERT INTO cnae_divisoes (codigo, descricao, observacoes, secao_id) VALUES ($1, $2, $3, $4)
           ON CONFLICT (codigo, secao_id) DO UPDATE SET descricao = EXCLUDED.descricao, observacoes = EXCLUDED.observacoes`,
          [String(d.id), d.descricao || '', obs(d.observacoes), secaoId]
        );
        totalDiv++;
      }
      console.log(`    ✅ ${divs.length} divisões`);
    }
    console.log(`✅ Total de divisões: ${totalDiv}`);

    // 3. Grupos (por divisão)
    const divisoesRows = (await client.query('SELECT id, codigo, secao_id FROM cnae_divisoes')).rows;
    let totalGr = 0;
    console.log('\n📁 Processando grupos...');
    for (const div of divisoesRows) {
      let grupos;
      try {
        grupos = await get(`${BASE}/divisoes/${div.codigo}/grupos`);
      } catch (e) {
        console.warn(`  ⚠️ Erro ao buscar grupos da divisão ${div.codigo}: ${e.message}`);
        continue;
      }
      for (const g of grupos) {
        await client.query(
          `INSERT INTO cnae_grupos (codigo, descricao, observacoes, divisao_id) VALUES ($1, $2, $3, $4)
           ON CONFLICT (codigo, divisao_id) DO UPDATE SET descricao = EXCLUDED.descricao, observacoes = EXCLUDED.observacoes`,
          [String(g.id), g.descricao || '', obs(g.observacoes), div.id]
        );
        totalGr++;
      }
    }
    console.log(`✅ Total de grupos: ${totalGr}`);

    // 4. Classes (por grupo)
    const gruposRows = (await client.query('SELECT id, codigo, divisao_id FROM cnae_grupos')).rows;
    let totalCl = 0;
    console.log('\n📄 Processando classes...');
    for (const gr of gruposRows) {
      let classes;
      try {
        classes = await get(`${BASE}/grupos/${encodeURIComponent(gr.codigo)}/classes`);
      } catch (e) {
        console.warn(`  ⚠️ Erro ao buscar classes do grupo ${gr.codigo}: ${e.message}`);
        continue;
      }
      for (const c of classes) {
        await client.query(
          `INSERT INTO cnae_classes (codigo, descricao, observacoes, grupo_id) VALUES ($1, $2, $3, $4)
           ON CONFLICT (codigo, grupo_id) DO UPDATE SET descricao = EXCLUDED.descricao, observacoes = EXCLUDED.observacoes`,
          [String(c.id), c.descricao || '', obs(c.observacoes), gr.id]
        );
        totalCl++;
      }
    }
    console.log(`✅ Total de classes: ${totalCl}`);

    // 5. Subclasses (por classe)
    const classesRows = (await client.query('SELECT id, codigo, grupo_id FROM cnae_classes')).rows;
    let totalSub = 0;
    console.log('\n📋 Processando subclasses...');
    for (const cl of classesRows) {
      let subclasses;
      try {
        subclasses = await get(`${BASE}/classes/${encodeURIComponent(cl.codigo)}/subclasses`);
      } catch (e) {
        console.warn(`  ⚠️ Erro ao buscar subclasses da classe ${cl.codigo}: ${e.message}`);
        continue;
      }
      for (const sub of subclasses) {
        await client.query(
          `INSERT INTO cnae_subclasses (codigo, descricao, observacoes, classe_id) VALUES ($1, $2, $3, $4)
           ON CONFLICT (codigo) DO UPDATE SET descricao = EXCLUDED.descricao, observacoes = EXCLUDED.observacoes, classe_id = EXCLUDED.classe_id`,
          [String(sub.id), sub.descricao || '', obs(sub.observacoes), cl.id]
        );
        totalSub++;
      }
    }
    console.log(`✅ Total de subclasses: ${totalSub}`);

    await client.query('COMMIT');
    console.log('\n🎉 CNAE populado com sucesso!');
    console.log(`\n📊 Resumo:`);
    console.log(`   Seções: ${secoes.length}`);
    console.log(`   Divisões: ${totalDiv}`);
    console.log(`   Grupos: ${totalGr}`);
    console.log(`   Classes: ${totalCl}`);
    console.log(`   Subclasses: ${totalSub}`);
    console.log(`   TOTAL: ${secoes.length + totalDiv + totalGr + totalCl + totalSub} registros\n`);
  } catch (err) {
    await client.query('ROLLBACK');
    console.error('\n❌ Erro ao popular CNAE:', err.message);
    console.error('Stack:', err.stack);
    process.exit(1);
  } finally {
    client.release();
    pool.end();
  }
}

run();
