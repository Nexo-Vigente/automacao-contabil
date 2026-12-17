/**
 * Gera secrets.json com chaves mestras novas (openssl rand).
 * Uso: node scripts/seguranca/criar-secrets-file.js [caminho]
 * npm run seguranca:criar-secrets
 */
require('dotenv').config({ path: require('path').join(__dirname, '../../.env') });

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const outPath = process.argv[2]
  || process.env.SECRETS_FILE
  || path.join(process.env.HOME || '/tmp', '.config/plataforma/secrets.json');

function randHex(bytes) {
  return crypto.randomBytes(bytes).toString('hex');
}

const secrets = {
  _instrucoes: 'Preencha ANTHROPIC_API_KEY, OPENAI_API_KEY e GOOGLE_CLIENT_ID* manualmente ou rode npm run seguranca:importar-env',
  ENCRYPTION_KEY: randHex(32),
  JWT_SECRET: randHex(32),
  APP_SECRET: randHex(24),
  ANTHROPIC_API_KEY: '',
  OPENAI_API_KEY: '',
  GOOGLE_CLIENT_ID: '',
  GOOGLE_CLIENT_ID_ANDROID: '',
  GOOGLE_CLIENT_ID_ANDROID_PROD: '',
  GOOGLE_CLIENT_ID_ANDROID_PLAY: '',
  GOOGLE_CLIENT_ID_IOS: '',
  GOOGLE_CLIENT_SECRET: '',
};

const dir = path.dirname(outPath);
fs.mkdirSync(dir, { recursive: true });

if (fs.existsSync(outPath)) {
  console.error(`❌ Arquivo já existe: ${outPath}`);
  console.error('   Use outro caminho ou apague manualmente antes de recriar.');
  process.exit(1);
}

fs.writeFileSync(outPath, JSON.stringify(secrets, null, 2), { mode: 0o600 });

console.log(`✅ secrets.json criado em ${outPath}`);
console.log('   Permissão 600 aplicada.');
console.log('');
console.log('Próximos passos:');
console.log(`   1. Adicione ao .env: SECRETS_FILE=${outPath}`);
console.log('   2. Preencha chaves de API: npm run seguranca:importar-env (migra do .env atual)');
console.log('   3. Valide: npm run seguranca:validar');
console.log('   4. Remova chaves sensíveis do .env (mantenha só DB, PORT, flags)');
