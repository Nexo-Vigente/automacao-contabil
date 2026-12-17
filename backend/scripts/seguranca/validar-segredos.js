/**
 * Boot check de segredos: arquivo legível, chaves obrigatórias, round-trip encrypt/decrypt.
 * Uso: node scripts/seguranca/validar-segredos.js
 * npm run seguranca:validar
 */
require('dotenv').config({ path: require('path').join(__dirname, '../../.env') });

const fs = require('fs');
const path = require('path');
const segredos = require('../../nucleo/seguranca/segredos');
const { encrypt, decrypt } = require('../../utils/encryption');
const {
  encryptConsultorPassos,
  decryptConsultorPassos,
  encryptSensitiveFields,
  decryptFaturamentoRow,
  decryptSocioRow,
} = require('../../utils/encryptFields');

const OBRIGATORIAS = ['ENCRYPTION_KEY', 'JWT_SECRET'];
const RECOMENDADAS = ['APP_SECRET', 'GOOGLE_CLIENT_ID'];

let falhas = 0;

function ok(msg) { console.log(`  ✅ ${msg}`); }
function fail(msg) { console.log(`  ❌ ${msg}`); falhas += 1; }
function warn(msg) { console.log(`  ⚠️  ${msg}`); }

console.log('\n🔐 seguranca:validar\n');

const secretsPath = process.env.SECRETS_FILE;
if (secretsPath) {
  if (fs.existsSync(secretsPath)) {
    ok(`SECRETS_FILE legível: ${secretsPath}`);
    try {
      const stat = fs.statSync(secretsPath);
      const mode = stat.mode & 0o777;
      if (mode !== 0o600 && mode !== 0o400) {
        warn(`Permissão ${mode.toString(8)} — recomendado chmod 600`);
      } else {
        ok(`Permissão ${mode.toString(8)} OK`);
      }
    } catch (e) {
      warn(`Não foi possível verificar permissão: ${e.message}`);
    }
  } else {
    fail(`SECRETS_FILE definido mas arquivo não existe: ${secretsPath}`);
  }
} else {
  warn('SECRETS_FILE não definido — usando .env (dev). Migre com npm run seguranca:importar-env');
}

for (const chave of OBRIGATORIAS) {
  const v = segredos.obter(chave);
  if (v) ok(`${chave} presente`);
  else fail(`${chave} ausente`);
}

for (const chave of RECOMENDADAS) {
  const v = segredos.obter(chave);
  if (v) ok(`${chave} presente`);
  else warn(`${chave} ausente (recomendado em produção)`);
}

const temIa = !!(segredos.chaveOpenai() || segredos.chaveAnthropic());
if (temIa) ok('Pelo menos uma chave IA (OpenAI ou Anthropic) configurada');
else warn('Nenhuma chave IA global — Consultor/Leis podem falhar');

try {
  const passos = [{ tipo: 'resposta', markdown: 'roundtrip-consultor' }];
  const cifradoPassos = encryptConsultorPassos(passos);
  const decPassos = decryptConsultorPassos(cifradoPassos);
  if (JSON.stringify(decPassos) === JSON.stringify(passos)) {
    ok('Consultor passos encrypt/decrypt OK');
  } else {
    fail('Consultor passos round-trip falhou');
  }
} catch (e) {
  fail(`Consultor passos erro: ${e.message}`);
}

try {
  const fatEnc = encryptSensitiveFields('empresa_faturamento_notas', {
    tomador_nome: 'Teste NFS-e',
    dados_parseados: JSON.stringify({ cnpjPrestador: '12345678000199' }),
  });
  const fatDec = decryptFaturamentoRow(fatEnc);
  if (fatDec.tomador_nome === 'Teste NFS-e') ok('Faturamento encrypt/decrypt OK');
  else fail('Faturamento round-trip falhou');
} catch (e) {
  fail(`Faturamento erro: ${e.message}`);
}

try {
  const encSocio = encryptSensitiveFields('empresa_socios', {
    nome: 'Maria', cpf: '11144477735', nis: '12345678901',
  });
  const decSocio = decryptSocioRow(encSocio);
  if (decSocio.nome === 'Maria' && decSocio.cpf === '11144477735') ok('Sócios encrypt/decrypt OK');
  else fail('Sócios round-trip falhou');
} catch (e) {
  fail(`Sócios erro: ${e.message}`);
}

try {
  const texto = 'roundtrip-segredos-validar';
  const cifrado = encrypt(texto);
  const decifrado = decrypt(cifrado);
  const partesCifrado = cifrado ? cifrado.split(':') : [];
  const formatoOk = (partesCifrado.length === 5 && partesCifrado[0] === 'v2') || partesCifrado.length === 4;
  if (decifrado === texto && formatoOk) {
    ok('Round-trip encrypt/decrypt OK');
  } else {
    fail('Round-trip encrypt/decrypt falhou');
  }
} catch (e) {
  fail(`Round-trip encrypt/decrypt erro: ${e.message}`);
}

console.log('');
if (falhas > 0) {
  console.log(`❌ ${falhas} falha(s) — corrija antes do deploy.\n`);
  process.exit(1);
}
console.log('✅ Segredos validados.\n');
