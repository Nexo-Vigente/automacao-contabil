/**
 * Migra segredos do .env atual para secrets.json (uma vez, manual).
 * NÃO commitar o output gerado.
 * Uso: node scripts/seguranca/importar-secrets-do-env.js [caminho-saida]
 * npm run seguranca:importar-env
 */
require('dotenv').config({ path: require('path').join(__dirname, '../../.env') });

const fs = require('fs');
const path = require('path');

const outPath = process.argv[2]
  || process.env.SECRETS_FILE
  || path.join(process.env.HOME || '/tmp', '.config/plataforma/secrets.json');

/** Chaves que devem sair do .env e ir para SECRETS_FILE. */
const CHAVES_IMPORTAR = [
  'ENCRYPTION_KEY',
  'JWT_SECRET',
  'APP_SECRET',
  'ANTHROPIC_API_KEY',
  'OPENAI_API_KEY',
  'GOOGLE_CLIENT_ID',
  'GOOGLE_CLIENT_ID_ANDROID',
  'GOOGLE_CLIENT_ID_ANDROID_PROD',
  'GOOGLE_CLIENT_ID_ANDROID_PLAY',
  'GOOGLE_CLIENT_ID_IOS',
  'GOOGLE_CLIENT_SECRET',
];

function carregarExistente() {
  try {
    if (fs.existsSync(outPath)) {
      return JSON.parse(fs.readFileSync(outPath, 'utf8'));
    }
  } catch {
    /* novo arquivo */
  }
  return {};
}

const saida = carregarExistente();
let importadas = 0;

for (const chave of CHAVES_IMPORTAR) {
  const valor = process.env[chave];
  if (valor != null && valor !== '') {
    saida[chave] = valor;
    importadas += 1;
  }
}

// Preservar chaves por tenant já no arquivo
for (const [k, v] of Object.entries(process.env)) {
  if ((k.startsWith('ANTHROPIC_KEY__') || k.startsWith('OPENAI_KEY__')) && v) {
    saida[k] = v;
    importadas += 1;
  }
}

if (importadas === 0) {
  console.error('❌ Nenhuma chave sensível encontrada no .env para importar.');
  process.exit(1);
}

saida._importado_em = new Date().toISOString();
saida._instrucoes = 'Não commitar este arquivo. chmod 600. Remova chaves do .env após validar boot.';

const dir = path.dirname(outPath);
fs.mkdirSync(dir, { recursive: true });
fs.writeFileSync(outPath, JSON.stringify(saida, null, 2), { mode: 0o600 });

console.log(`✅ ${importadas} chave(s) importada(s) para ${outPath}`);
console.log('');
console.log('Próximos passos:');
console.log(`   1. Adicione ao .env: SECRETS_FILE=${outPath}`);
console.log('   2. Rode: npm run seguranca:validar');
console.log('   3. Rode: npm run validar:boot');
console.log('   4. Remova do .env as chaves importadas (ENCRYPTION_KEY, JWT_SECRET, APP_SECRET, OPENAI_*, ANTHROPIC_*, GOOGLE_CLIENT_*)');
