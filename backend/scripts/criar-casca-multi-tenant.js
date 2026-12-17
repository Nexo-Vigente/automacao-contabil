/**
 * PASSO 1 — Casca multi-tenant (só infraestrutura).
 *
 * Cria/aplica os bancos nomeados em DB_CENTRAL e DB_REFERENCIA.
 * Os dois precisam estar preenchidos em backend/.env. Não há nome padrão.
 *
 * NÃO cria cliente. NÃO popula CNAE/agenda. NÃO grava marca.
 *
 * Uso:
 *   node scripts/criar-casca-multi-tenant.js
 *   node scripts/criar-casca-multi-tenant.js --recriar
 *
 * Depois:
 *   npm run popular:referencia
 *   npm run provisionar:escritorio -- --slug ... --emails ... --modulos ... --cnpj ...
 */
require('dotenv').config({ path: require('path').join(__dirname, '..', '.env') });

const central001 = require('../migrations/multi/central-001');
const {
  criarBancoSeNaoExistir,
  recriarBanco,
  getCentralPool,
  getReferenciaPool,
  encerrarPools,
} = require('../config/conexao');
const {
  garantirCentralExtras,
  aplicarMigracoesReferencia,
} = require('./lib/provisioning');

async function aplicarCentral(recriar) {
  const DB_CENTRAL = String(process.env.DB_CENTRAL || '').trim();
  if (!DB_CENTRAL) {
    console.error('❌ Preencha DB_CENTRAL em backend/.env');
    process.exit(1);
  }
  console.log(`\n📦 Central (${DB_CENTRAL})`);
  await (recriar ? recriarBanco : criarBancoSeNaoExistir)(DB_CENTRAL);
  await encerrarPools();
  const pool = getCentralPool();
  await central001.aplicar(pool);
  console.log('   ✅ central-001 (escritorios/users/sessions)');
  await garantirCentralExtras();
  console.log('   ✅ central extras (002+)');
}

async function criarReferencia(recriar) {
  const DB_REF = String(process.env.DB_REFERENCIA || '').trim();
  if (!DB_REF) {
    console.error('❌ Preencha DB_REFERENCIA em backend/.env');
    process.exit(1);
  }
  console.log(`\n📚 Referência (${DB_REF}) — só estrutura (migrations)`);
  await aplicarMigracoesReferencia(DB_REF, { recriar });
  getReferenciaPool();
}

async function run() {
  const recriar = process.argv.includes('--recriar');

  console.log('\n━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━');
  console.log('🏗️  PASSO 1 — CASCA (central + referência)');
  if (recriar) console.log('   ⚠️  --recriar: DROP + CREATE desses dois bancos');
  console.log('   Não cria cliente. Não popula dados.');
  console.log('━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━');

  await aplicarCentral(recriar);
  await criarReferencia(recriar);

  console.log('\n━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━');
  console.log('✅ CASCA OK');
  console.log(`   Central:    ${process.env.DB_CENTRAL}`);
  console.log(`   Referência: ${process.env.DB_REFERENCIA}`);
  console.log('\n   PASSO 2: npm run popular:referencia');
  console.log('   PASSO 3: npm run provisionar:escritorio -- --slug ... (cliente)');
  console.log('━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━\n');

  await encerrarPools();
}

run().catch(async (err) => {
  console.error('\n❌ Erro na casca:', err.message);
  await encerrarPools().catch(() => {});
  process.exit(1);
});
