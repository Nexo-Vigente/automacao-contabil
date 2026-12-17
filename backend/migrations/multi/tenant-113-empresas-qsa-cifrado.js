'use strict';

/**
 * tenant-113 — cifra o quadro de sócios (empresas.qsa).
 *
 * O QSA traz o CPF completo dos sócios e ficava em texto aberto no banco,
 * enquanto razão social, endereço e demais campos já eram cifrados.
 * A partir daqui `qsa` entra em SENSITIVE_FIELDS/JSONB_DB_FIELDS (encryptFields):
 * grava como string JSON cifrada dentro da coluna JSONB e a leitura decifra.
 *
 * Esta migração converte o que já existe. Idempotente: só toca linhas cujo
 * `qsa` ainda é array/objeto aberto (jsonb_typeof <> 'string').
 */
const { encryptSensitiveFields } = require('../../utils/encryptFields');

async function aplicar(db) {
  const { rows } = await db.query(
    `SELECT id, qsa FROM empresas
      WHERE qsa IS NOT NULL AND jsonb_typeof(qsa) IN ('array', 'object')`
  );
  let convertidas = 0;
  for (const row of rows) {
    const cifrado = encryptSensitiveFields('empresas', { qsa: JSON.stringify(row.qsa) }).qsa;
    if (!cifrado || cifrado === JSON.stringify(row.qsa)) {
      throw new Error(`Falha ao cifrar o QSA da empresa ${row.id}: confira ENCRYPTION_KEY.`);
    }
    await db.query('UPDATE empresas SET qsa = $1::jsonb WHERE id = $2', [cifrado, row.id]);
    convertidas += 1;
  }
  return convertidas;
}

module.exports = { aplicar };

if (require.main === module) {
  require('dotenv').config({ path: require('path').join(__dirname, '..', '..', '.env') });
  const { getTenantPool, encerrarPools } = require('../../config/conexao');
  const dbName = process.env.DB_NAME;
  if (!dbName) throw new Error('Informe DB_NAME no backend/.env.');
  aplicar(getTenantPool(dbName))
    .then((n) => console.log(`tenant-113: QSA cifrado em ${n} empresa(s)`))
    .catch((erro) => { console.error(erro.message); process.exitCode = 1; })
    .finally(encerrarPools);
}
