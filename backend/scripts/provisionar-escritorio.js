/**
 * PASSO 3 — Provisiona UM escritório.
 *
 * Pré-requisitos:
 *   1) npm run casca:multi-tenant
 *   2) npm run popular:referencia
 *   DB_CENTRAL preenchido em backend/.env
 *
 * Faz (só o básico para entrar):
 *   - banco plataforma_{slug} + migrations do tenant
 *   - registro na central (e-mails, módulos, limite CNPJs, consultor)
 *   - opcional: identidade mínima (CNPJ/razão)
 *
 * Não grava logo, cores nem PIX. Isso fica em /config-escritorio.
 * Sem marca completa, os PDFs recusam gerar.
 *
 * O domínio público, se houver, vem de TENANT_DOMINIO_BASE. Vazio = localhost.
 *
 * Uso:
 *   npm run provisionar:escritorio -- \
 *     --slug escritorio --nome "Escritório" \
 *     --emails "pessoa@gmail.com" --max-empresas 20
 */
require('dotenv').config({ path: require('path').join(__dirname, '..', '.env') });

const central001 = require('../migrations/multi/central-001');
const {
  criarBancoSeNaoExistir,
  getCentralPool,
  encerrarPools,
} = require('../config/conexao');
const { normalizarEmailLista } = require('../nucleo/seguranca/email-autorizado');
const { limparCacheTenant } = require('../nucleo/tenant/resolver-tenant');
const modelosConsultor = require('../nucleo/ia/modelos-consultor');
const { resolverModulosProvisionamento } = require('../nucleo/entitlements/modulos');
const { resolverPacoteProvisionamento } = require('../nucleo/entitlements/catalogo');
const {
  criarTenantERodarMigrations,
  provisionarEscritorioCentral,
  gravarMarcaTenant,
  garantirCentralExtras,
  nomeBancoTenant,
} = require('./lib/provisioning');

function arg(nome, def = null) {
  const i = process.argv.indexOf(nome);
  return i >= 0 ? process.argv[i + 1] : def;
}

async function garantirCentral() {
  const DB_CENTRAL = String(process.env.DB_CENTRAL || '').trim();
  if (!DB_CENTRAL) {
    console.error('❌ Preencha DB_CENTRAL em backend/.env');
    process.exit(1);
  }
  await criarBancoSeNaoExistir(DB_CENTRAL);
  await encerrarPools();
  const pool = getCentralPool();
  await central001.aplicar(pool).catch(() => {});
  await garantirCentralExtras();
}

async function run() {
  const slug = (arg('--slug') || '').toLowerCase().trim();
  const nome = arg('--nome') || slug;
  const emailsRaw = arg('--emails') || '';
  const maxEmpresasArg = arg('--max-empresas');
  const limiteConsultorArg = arg('--limite-consultor-usd');
  const maxCompanies = (() => {
    const n = parseInt(maxEmpresasArg || process.env.TENANT_MAX_COMPANIES || process.env.MAX_COMPANIES_PER_USER, 10);
    return Number.isFinite(n) && n > 0 ? n : 10;
  })();
  const consultorLimiteUsd = (() => {
    const n = parseFloat(limiteConsultorArg || process.env.CONSULTOR_LIMITE_USD_DEFAULT || '2');
    return Number.isFinite(n) && n >= 0 ? n : 2;
  })();
  const consultorModeloArg = arg('--consultor-modelo')
    || modelosConsultor.modeloRecomendadoPorFaixa(maxCompanies);
  const dominio = String(process.env.TENANT_DOMINIO_BASE || '').trim() || 'localhost';
  const temFlagModulos = process.argv.includes('--modulos');
  let listaModulos;
  let pacote;
  try {
    listaModulos = resolverModulosProvisionamento(temFlagModulos ? arg('--modulos', '') : null);
    pacote = resolverPacoteProvisionamento(temFlagModulos ? arg('--modulos', '') : null);
  } catch (err) {
    console.error(`❌ ${err.message}`);
    process.exit(1);
  }

  const cnpj = arg('--cnpj') || '';
  const razao = arg('--razao') || '';
  const fantasia = arg('--fantasia') || '';
  const endereco = arg('--endereco') || '';
  const contadorNome = arg('--contador-nome') || '';
  const contadorCpf = arg('--contador-cpf') || '';
  const contadorCrc = arg('--contador-crc') || '';

  if (!slug) {
    console.error(`Uso:
  npm run provisionar:escritorio -- \\
    --slug silva --nome "Contabilidade Silva" \\
    --emails "a@x.com" --max-empresas 20 \\
    --modulos faturamento,auditoria,reforma,financeiro,consultor

  Sempre liberados: base, configuracao, cps, distrato, carta_migracao
  Dados do escritório / marca PDF = tela /config-escritorio (não neste script).`);
    process.exit(1);
  }

  const emails = normalizarEmailLista(emailsRaw.split(','));
  if (emails.length === 0) {
    console.error('❌ Informe ao menos 1 e-mail em --emails');
    process.exit(1);
  }

  const temIdentidade = razao.trim() && String(cnpj).replace(/\D/g, '').length === 14;
  if ((razao || cnpj) && !temIdentidade) {
    console.error('❌ Se informar identidade: --razao e --cnpj (14 dígitos) juntos.');
    process.exit(1);
  }

  const databaseName = nomeBancoTenant(slug);

  console.log('\n━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━');
  console.log(`📋 PASSO 3 — Provisionar cliente: ${nome} (${slug})`);
  console.log(`   Banco: ${databaseName}`);
  console.log(`   Subdomínio: ${slug}.${dominio}`);
  console.log(`   E-mails: ${emails.join(', ')}`);
  console.log(`   Limite CNPJs: ${maxCompanies}`);
  console.log(`   Consultor: US$ ${consultorLimiteUsd.toFixed(2)}/mês · ${consultorModeloArg}`);
  console.log(`   Módulos: ${listaModulos.length} (${listaModulos.join(', ')})`);
  console.log(`   Pacote: ${pacote}`);
  console.log(`   Identidade DB: ${temIdentidade ? String(cnpj).replace(/\D/g, '') : '(depois na Config)'}`);
  console.log('   Marca visual: /config-escritorio (não neste script)');
  console.log('━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━');

  await garantirCentral();
  await criarTenantERodarMigrations(slug, databaseName);

  console.log('\n👤 Registrando na central...');
  const escritorioId = await provisionarEscritorioCentral({
    slug,
    nome,
    emails,
    dbTenant: databaseName,
    dominio,
    maxCompanies,
    consultorLimiteUsd,
    consultorModelo: consultorModeloArg,
    modulos: listaModulos,
    pacote,
    atualizarModulos: temFlagModulos,
  });

  if (temIdentidade) {
    console.log('\n🏷️  Gravando identidade mínima (CNPJ/razão) — marca visual fica na Config...');
    await gravarMarcaTenant({
      dbTenant: databaseName,
      escritorioCentralId: escritorioId,
      razaoSocial: razao,
      cnpj,
      nomeFantasia: fantasia,
      endereco,
      contadorNome,
      contadorCpf,
      contadorCrc,
    });
  } else {
    console.log('\n🏷️  Identidade/marca: preencher em /config-escritorio após o login.');
  }

  limparCacheTenant();
  await encerrarPools();

  console.log('\n━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━');
  console.log('✅ Escritório provisionado (banco + módulos + e-mails).');
  console.log('   Marca, logo e PIX: /config-escritorio, depois do login.');
  console.log(`   Local: DEV_TENANT=${slug} → http://localhost:3000`);
  if (dominio !== 'localhost') console.log(`   Domínio: https://${slug}.${dominio}`);
  console.log('━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━\n');
}

run().catch(async (e) => {
  console.error('❌', e.message);
  await encerrarPools().catch(() => {});
  process.exit(1);
});
