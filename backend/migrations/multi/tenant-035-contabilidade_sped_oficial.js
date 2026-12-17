/**
 * Migration 035: plano referencial SPED oficial + colunas origem/slug + regras por referencial.
 * Executar: node migrations/035_contabilidade_sped_oficial.js
 */
require('dotenv').config({ path: require('path').join(__dirname, '..', '..', '.env') });
const fs = require('fs');
const path = require('path');
const { pool } = require('../../config/database');

const SQL = `
ALTER TABLE plano_contas_referencial
  ADD COLUMN IF NOT EXISTS plano_sped VARCHAR(10) NOT NULL DEFAULT 'U100';

ALTER TABLE empresa_plano_conta
  ADD COLUMN IF NOT EXISTS origem VARCHAR(20) NOT NULL DEFAULT 'referencial',
  ADD COLUMN IF NOT EXISTS slug VARCHAR(80);

CREATE INDEX IF NOT EXISTS idx_empresa_plano_slug ON empresa_plano_conta (empresa_id, slug)
  WHERE slug IS NOT NULL;

ALTER TABLE regra_classificacao_extrato
  ADD COLUMN IF NOT EXISTS conta_debito_referencial VARCHAR(30),
  ADD COLUMN IF NOT EXISTS conta_credito_referencial VARCHAR(30),
  ADD COLUMN IF NOT EXISTS despesa_slug VARCHAR(80),
  ADD COLUMN IF NOT EXISTS despesa_nome VARCHAR(120);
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
       VALUES ($1, $2, $3, $4, $5, $6, '2025', 'U100')`,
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
      `Migration 035: SPED oficial OK — ${inseridos} contas referenciais; planos de empresa resetados (reinicializam no próximo acesso).`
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
