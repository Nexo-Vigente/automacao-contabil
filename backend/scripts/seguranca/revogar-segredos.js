/**
 * Revogação de emergência — APENAS manual pelo dono.
 * Renomeia SECRETS_FILE, invalida sessões JWT no central, instrui restart.
 *
 * Uso: node scripts/seguranca/revogar-segredos.js --confirmar
 * npm run seguranca:revogar -- --confirmar
 *
 * PROIBIDO rodar em CI ou sem --confirmar.
 */
require('dotenv').config({ path: require('path').join(__dirname, '../../.env') });

const fs = require('fs');
const path = require('path');
const { poolCentral } = require('../../config/database');

const CONFIRMAR = process.argv.includes('--confirmar');

async function main() {
  if (!CONFIRMAR) {
    console.error('\n🛑 REVOGAÇÃO BLOQUEADA — exige flag --confirmar\n');
    console.error('   Isso invalida TODAS as sessões e renomeia o SECRETS_FILE.');
    console.error('   Uso: npm run seguranca:revogar -- --confirmar\n');
    process.exit(1);
  }

  const secretsPath = process.env.SECRETS_FILE;
  if (!secretsPath) {
    console.error('❌ SECRETS_FILE não definido no .env — nada a revogar.');
    process.exit(1);
  }

  console.log('\n🛑 REVOGAÇÃO DE SEGREDOS — iniciando...\n');

  if (fs.existsSync(secretsPath)) {
    const backup = `${secretsPath}.revogado.${Date.now()}`;
    fs.renameSync(secretsPath, backup);
    console.log(`✅ SECRETS_FILE renomeado para: ${backup}`);
    console.log('   Guarde offline (cifrado) se precisar restaurar.');
  } else {
    console.log(`⚠️  SECRETS_FILE não encontrado: ${secretsPath}`);
  }

  try {
    const r = await poolCentral.query('DELETE FROM user_sessions');
    console.log(`✅ Sessões invalidadas no central: ${r.rowCount} linha(s) em user_sessions`);
  } catch (e) {
    console.error(`❌ Erro ao limpar user_sessions: ${e.message}`);
  } finally {
    await poolCentral.end().catch(() => {});
  }

  console.log('');
  console.log('Próximos passos MANUAIS:');
  console.log('   1. Gere novo secrets.json: npm run seguranca:criar-secrets');
  console.log('   2. Ou restaure backup offline com novas chaves');
  console.log('   3. Reinicie o backend (PM2/systemd): pm2 restart all');
  console.log('   4. Todos os usuários precisarão fazer login novamente');
  console.log('');
}

main().catch((e) => {
  console.error('Erro fatal:', e.message);
  process.exit(1);
});
