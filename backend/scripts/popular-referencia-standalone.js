/**
 * Popula o banco de referência (DB_REFERENCIA, ex.: nexo_referencia) com fontes próprias (sem banco legado).
 * Uso: npm run popular:referencia
 *
 * Ordem: CNAE IBGE → CNAE Simples → Agenda 12 meses → Base jurídica → Texto leis → Leis imobiliárias.
 * Notícias: coleta automática no final deste script (+ cron do server.js).
 */
require('dotenv').config({ path: require('path').join(__dirname, '..', '.env') });

const path = require('path');
const { spawnSync } = require('child_process');
const { getReferenciaPool } = require('../config/database');

const SCRIPTS_DIR = __dirname;
const BACKEND_DIR = path.join(__dirname, '..');

const PASSOS_ANTES_AGENDA = [
  { id: 'cnae-ibge', script: 'popular-cnae-ibge.js', args: [] },
  { id: 'cnae-simples', script: 'popular-cnae-simples.js', args: [] },
];

const PASSOS_DEPOIS_AGENDA = [
  { id: 'base-juridica', script: 'popular-base-juridica.js', args: [] },
  { id: 'texto-leis', script: 'popular-texto-leis.js', args: ['--apply'] },
  { id: 'leis-imobiliarias', script: 'popular-leis-imobiliarias.js', args: [] },
];

const TABELAS_CONTAGEM = [
  'cnae_subclasses',
  'cnae_simples_nacional',
  'agenda_mensal',
  'legal_documents',
  'leis_imobiliarias',
  'noticias',
];

/** Últimos 12 meses calendário (mês atual −11 até atual). */
function mesesUltimos12() {
  const now = new Date();
  const lista = [];
  for (let i = 11; i >= 0; i -= 1) {
    const d = new Date(now.getFullYear(), now.getMonth() - i, 1);
    lista.push({ year: d.getFullYear(), month: d.getMonth() + 1 });
  }
  return lista;
}

function executarScript(script, args = []) {
  const scriptPath = path.join(SCRIPTS_DIR, script);
  const r = spawnSync(process.execPath, [scriptPath, ...args], {
    cwd: BACKEND_DIR,
    stdio: 'inherit',
    env: process.env,
  });
  return r.status ?? 1;
}

async function validarBancoReferencia() {
  const nome = String(process.env.DB_REFERENCIA || '').trim() || 'DB_REFERENCIA';
  const pool = getReferenciaPool();
  try {
    await pool.query('SELECT 1');
    const chk = await pool.query(
      `SELECT 1 FROM information_schema.tables
       WHERE table_schema = 'public' AND table_name = 'cnae_subclasses' LIMIT 1`
    );
    if (!chk.rowCount) {
      console.error(`❌ Tabela cnae_subclasses ausente em ${nome}. Rode npm run setup:multi-tenant primeiro.`);
      process.exit(1);
    }
    console.log(`✅ Banco referência OK: ${nome}\n`);
  } catch (err) {
    console.error(`❌ Não foi possível conectar em ${nome}: ${err.message}`);
    console.error('   Rode: npm run setup:multi-tenant');
    process.exit(1);
  }
}

async function imprimirContagens() {
  const pool = getReferenciaPool();
  console.log('\n━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━');
  console.log(`📊 Contagens finais (${process.env.DB_REFERENCIA || 'DB_REFERENCIA'})`);
  console.log('━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━');
  for (const tabela of TABELAS_CONTAGEM) {
    try {
      const r = await pool.query(`SELECT COUNT(*)::int AS n FROM ${tabela}`);
      console.log(`  ${tabela}: ${r.rows[0].n}`);
    } catch (err) {
      console.log(`  ${tabela}: (erro — ${err.message})`);
    }
  }
  try {
    const txt = await pool.query(
      `SELECT COUNT(*)::int AS n FROM legal_documents
       WHERE categoria = 'FEDERAL' AND conteudo_texto IS NOT NULL AND length(trim(conteudo_texto)) > 0`
    );
    console.log(`  legal_documents (com texto FEDERAL): ${txt.rows[0].n}`);
  } catch (err) {
    console.log(`  legal_documents (com texto): (erro — ${err.message})`);
  }
  console.log('━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━');
  console.log('ℹ️  noticias: coletadas neste script + cron do server (2×/dia)');
  console.log('━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━\n');
}

async function main() {
  console.log('\n🌐 popular:referencia — standalone (sem banco legado)\n');
  await validarBancoReferencia();

  const mesesAgenda = mesesUltimos12();
  const totalPassos = PASSOS_ANTES_AGENDA.length + mesesAgenda.length + PASSOS_DEPOIS_AGENDA.length;
  let passo = 0;

  for (const p of PASSOS_ANTES_AGENDA) {
    passo += 1;
    console.log(`\n→ passo ${passo}/${totalPassos}: ${p.id}`);
    const code = executarScript(p.script, p.args);
    if (code !== 0) {
      console.error(`❌ ${p.script} falhou (exit ${code})`);
      process.exit(1);
    }
  }

  for (const { year, month } of mesesAgenda) {
    passo += 1;
    console.log(`\n→ passo ${passo}/${totalPassos}: agenda ${String(month).padStart(2, '0')}/${year}`);
    const code = executarScript('fetch-agenda-oficial.js', [
      `--year=${year}`,
      `--month=${month}`,
    ]);
    if (code !== 0) {
      console.warn(`  ⚠️ Agenda ${month}/${year}: sem publicação ou parcial (exit ${code}) — continuando`);
    }
  }

  for (const p of PASSOS_DEPOIS_AGENDA) {
    passo += 1;
    console.log(`\n→ passo ${passo}/${totalPassos}: ${p.id}`);
    const code = executarScript(p.script, p.args);
    if (code !== 0) {
      console.error(`❌ ${p.script} falhou (exit ${code})`);
      process.exit(1);
    }
  }

  // Notícias oficiais — sempre coleta no provisionar (não deixa tabela vazia)
  console.log('\n→ notícias: coleta das fontes oficiais…');
  try {
    const noticiasSvc = require('../services/noticias.service');
    const r = await noticiasSvc.garantirNoticiasIniciais({ forcar: true });
    console.log(`   ✅ notícias: +${r.novas} · total ${r.total}`);
  } catch (err) {
    console.warn(`   ⚠️ notícias: falha na coleta (${err.message}) — cron do server tenta de novo`);
  }

  await imprimirContagens();

  const pool = getReferenciaPool();
  const cnae = await pool.query('SELECT COUNT(*)::int AS n FROM cnae_subclasses');
  const cnaeSn = await pool.query('SELECT COUNT(*)::int AS n FROM cnae_simples_nacional');
  const leis = await pool.query('SELECT COUNT(*)::int AS n FROM legal_documents');

  const nCnae = cnae.rows[0].n;
  const nSn = cnaeSn.rows[0].n;
  const nLeis = leis.rows[0].n;

  if (nCnae < 1000 || nSn < 100 || nLeis < 1) {
    console.error(`❌ Contagens mínimas não atingidas: cnae_subclasses=${nCnae} (≥1000), cnae_simples_nacional=${nSn} (≥100), legal_documents=${nLeis} (≥1)`);
    process.exit(1);
  }

  console.log('✅ Referência populada com sucesso.\n');
}

main().catch((err) => {
  console.error('Erro fatal:', err.message);
  process.exit(1);
});
