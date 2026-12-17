/**
 * PASSO 1 (legado) — redireciona para a casca pura.
 *
 * Antes este script também provisionava o 1º cliente (misturava passos).
 * Agora: só central + referência. Cliente = provisionar:escritorio.
 *
 * Uso: npm run setup:multi-tenant [-- --recriar]
 */
require('dotenv').config({ path: require('path').join(__dirname, '..', '.env') });

console.log('\nℹ️  setup:multi-tenant agora = só CASCA (central + referência).');
console.log('   Cliente novo → npm run provisionar:escritorio\n');

process.argv.push('--via-setup-alias');
require('./criar-casca-multi-tenant.js');
