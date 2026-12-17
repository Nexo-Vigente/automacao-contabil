/**
 * Aplica migration 054 (Consultor) no banco de DB_NAME.
 * Idempotente — seguro rodar várias vezes.
 *
 * Uso: node scripts/aplicar-migration-consultor.js
 */
require('dotenv').config({ path: require('path').join(__dirname, '..', '.env') });
const { up } = require('../migrations/multi/tenant-054-consultor');

up()
  .then(() => {
    console.log('Consultor: migration aplicada.');
    process.exit(0);
  })
  .catch((e) => {
    console.error('Falha:', e.message);
    process.exit(1);
  });
