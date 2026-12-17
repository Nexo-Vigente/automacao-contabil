/**
 * Migration 036: plano referencial P100/P150A (Lucro Presumido) — substitui U100/U150A.
 * Executar: node migrations/036_contabilidade_sped_lp.js
 */
require('dotenv').config({ path: require('path').join(__dirname, '..', '..', '.env') });
const fs = require('fs');
const path = require('path');
const { pool } = require('../../config/database');

const SQL = `
COMMENT ON TABLE plano_contas_referencial IS 'Plano referencial SPED P100/P150A — Lucro Presumido (PJ em geral)';
`;

async function seedReferencial(client) {
  const jsonPath = path.join(__dirname, '..', '..', 'data', 'contabilidade', 'plano_referencial_sped.json');
  const contas = JSON.parse(fs.readFileSync(jsonPath, 'utf8'));
  await client.query('DELETE FROM plano_contas_referencial');
  let inseridos = 0;
  for (const c of contas) {
    await client.query(
      `INSERT INTO plano_contas_referencial
        (codigo, descricao, tipo, nivel, analitica, pai_codigo, versao_sped, plano_sped)
       VALUES ($1, $2, $3, $4, $5, $6, '2025', 'P150')`,
      [c.codigo, c.descricao, c.tipo, c.nivel, !!c.analitica, c.pai || null]
    );
    inseridos += 1;
  }
  return inseridos;
}

async function resetPlanosEmpresa(client) {
  await client.query('UPDATE conta_bancaria SET conta_plano_id = NULL');
  await client.query('DELETE FROM regra_classificacao_extrato');
  await client.query('DELETE FROM empresa_plano_conta');
}

async function run() {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await client.query(SQL);
    const inseridos = await seedReferencial(client);
    await resetPlanosEmpresa(client);
    await client.query('COMMIT');
    console.log(
      `Migration 036: SPED Lucro Presumido (P150) OK — ${inseridos} contas; planos resetados.`
    );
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
