/**
 * Migration 037: contas referenciais novas (trânsito + outras receitas) sem resetar planos.
 * Executar: node migrations/037_contabilidade_referencial_transitoria.js
 */
require('dotenv').config({ path: require('path').join(__dirname, '..', '..', '.env') });
const { pool } = require('../../config/database');

const NOVAS = [
  { codigo: '1.01.01.03', descricao: 'VALORES EM TRÂNSITO', tipo: 'A', nivel: 4, analitica: false, pai: '1.01.01' },
  { codigo: '1.01.01.03.01', descricao: 'Contas transitórias', tipo: 'A', nivel: 5, analitica: true, pai: '1.01.01.03' },
  { codigo: '3.01.01.09', descricao: 'OUTRAS RECEITAS OPERACIONAIS', tipo: 'R', nivel: 4, analitica: false, pai: '3.01.01' },
  { codigo: '3.01.01.09.01', descricao: 'Outras receitas operacionais', tipo: 'R', nivel: 5, analitica: true, pai: '3.01.01.09' },
];

async function run() {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    let upserted = 0;
    for (const c of NOVAS) {
      await client.query(
        `INSERT INTO plano_contas_referencial
          (codigo, descricao, tipo, nivel, analitica, pai_codigo, versao_sped, plano_sped)
         VALUES ($1, $2, $3, $4, $5, $6, '2025', 'P150')
         ON CONFLICT (codigo) DO UPDATE SET
           descricao = EXCLUDED.descricao,
           tipo = EXCLUDED.tipo,
           nivel = EXCLUDED.nivel,
           analitica = EXCLUDED.analitica,
           pai_codigo = EXCLUDED.pai_codigo`,
        [c.codigo, c.descricao, c.tipo, c.nivel, c.analitica, c.pai || null]
      );
      upserted += 1;
    }
    await client.query('COMMIT');
    console.log(`Migration 037: ${upserted} contas referenciais upsertadas (trânsito + outras receitas).`);
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
    await pool.end();
  }
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
