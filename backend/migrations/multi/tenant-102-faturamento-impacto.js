'use strict';

const { aplicar } = require('../../modulos/financeiro/faturamento-impacto-schema');

module.exports = { aplicar };

if (require.main === module) {
  require('dotenv').config({ path: require('path').join(__dirname, '..', '..', '.env') });
  const { getTenantPool, encerrarPools } = require('../../config/conexao');
  const dbName = process.env.DB_NAME
    || process.env[`TENANT_DB_${String(process.env.DEV_TENANT || '').toUpperCase()}`]
    || null;
  if (!dbName) throw new Error('Informe DB_NAME ou DEV_TENANT com TENANT_DB_* correspondente.');
  aplicar(getTenantPool(dbName))
    .then(() => console.log('tenant-102: impacto documental no faturamento OK'))
    .catch((err) => { console.error(err); process.exitCode = 1; })
    .finally(encerrarPools);
}
