'use strict';

const { aplicar, sqlCriacao, validarSchema } = require('../../modulos/importador-fiscal-v2/staging/schema-postgres');

module.exports = { aplicar, sqlCriacao, validarSchema };

if (require.main === module) {
  require('dotenv').config({ path: require('path').join(__dirname, '..', '..', '.env') });
  const { getTenantPool, encerrarPools } = require('../../config/conexao');
  const dbName = process.env.DB_NAME
    || process.env[`TENANT_DB_${String(process.env.DEV_TENANT || '').toUpperCase()}`]
    || null;
  if (!dbName) throw new Error('Informe DB_NAME ou DEV_TENANT com TENANT_DB_* correspondente.');
  aplicar(getTenantPool(dbName))
    .then(() => console.log('tenant-103: staging Importador Fiscal V2 OK'))
    .catch((erro) => { console.error(erro); process.exitCode = 1; })
    .finally(encerrarPools);
}
