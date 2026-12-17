/**
 * Funções compartilhadas de provisionamento multi-tenant (setup + novo escritório).
 */
const path = require('path');
const {
  listarTenantPaths,
  aplicarMigracoesTenant,
  aplicarMigracoesReferencia,
} = require('./migration-runner');

/**
 * Lista caminhos absolutos das migrations tenant (multi/tenant-*).
 * @returns {string[]}
 */
function listarMigrationsTenant() {
  return listarTenantPaths().map((p) => path.basename(p));
}

/**
 * Cria banco tenant e aplica migrations via runner único (O2).
 * @param {string} slug
 * @param {string} dbTenant
 * @param {{ recriar?: boolean }} [opts]
 */
async function criarTenantERodarMigrations(slug, dbTenant, opts = {}) {
  const { criarBancoSeNaoExistir, recriarBanco, encerrarPools } = require('../../config/conexao');
  const recriar = !!opts.recriar;

  console.log(`\n🏢 Tenant "${slug}" (${dbTenant})`);
  await (recriar ? recriarBanco : criarBancoSeNaoExistir)(dbTenant);
  await encerrarPools();

  const migs = listarTenantPaths();
  console.log(`   📜 Rodando ${migs.length} migrations tenant contra ${dbTenant}...`);
  await aplicarMigracoesTenant(slug, dbTenant);
  return dbTenant;
}

/**
 * Insere ou atualiza escritório na central.
 * @param {object} params
 * @param {string[]|null} [params.modulos] Lista para INSERT ou UPDATE (default: MODULOS_COMPLETOS)
 * @param {string} [params.pacote] cerebro | completo | custom
 * @param {boolean} [params.atualizarModulos] Se true em UPDATE, sobrescreve `escritorios.modulos`
 */
async function provisionarEscritorioCentral({
  slug,
  nome,
  emails,
  dbTenant,
  dominio,
  maxCompanies,
  consultorLimiteUsd,
  consultorModelo,
  modulos,
  pacote = 'completo',
  atualizarModulos = false,
}) {
  const { getCentralPool } = require('../../config/conexao');
  const { resolverModulosProvisionamento } = require('../../nucleo/entitlements/modulos');
  const { PACOTES } = require('../../nucleo/entitlements/catalogo');
  const modelosConsultor = require('../../nucleo/ia/modelos-consultor');
  const modelo = consultorModelo || modelosConsultor.modeloRecomendadoPorFaixa(maxCompanies);
  const pool = getCentralPool();
  const subdominio = `${slug}.${dominio}`;
  const listaModulos = modulos ?? resolverModulosProvisionamento(null);
  const pacoteFinal = [PACOTES.CEREBRO, PACOTES.COMPLETO, PACOTES.CUSTOM].includes(pacote)
    ? pacote
    : PACOTES.CUSTOM;

  const existente = await pool.query('SELECT id FROM escritorios WHERE slug = $1 LIMIT 1', [slug]);
  if (existente.rows.length > 0) {
    if (atualizarModulos) {
      await pool.query(
        `UPDATE escritorios SET nome=$1, database_name=$2, subdominio=$3, status='ativo',
         emails_autorizados=$4, max_companies=$5, modulos=$6, pacote=$7,
         consultor_limite_usd=COALESCE(consultor_limite_usd, $8),
         consultor_modelo=COALESCE(consultor_modelo, $9)
         WHERE slug=$10`,
        [nome, dbTenant, subdominio, emails, maxCompanies, listaModulos, pacoteFinal, consultorLimiteUsd, modelo, slug]
      );
    } else {
      await pool.query(
        `UPDATE escritorios SET nome=$1, database_name=$2, subdominio=$3, status='ativo',
         emails_autorizados=$4, max_companies=$5, pacote=COALESCE(pacote, $6),
         consultor_limite_usd=COALESCE(consultor_limite_usd, $7),
         consultor_modelo=COALESCE(consultor_modelo, $8)
         WHERE slug=$9`,
        [nome, dbTenant, subdominio, emails, maxCompanies, pacoteFinal, consultorLimiteUsd, modelo, slug]
      );
    }
    await pool.query(
      `UPDATE users SET max_companies = $1 WHERE escritorio_id = $2`,
      [maxCompanies, existente.rows[0].id]
    );
    const acao = atualizarModulos
      ? `atualizado (módulos: ${listaModulos.length})`
      : 'atualizado';
    console.log(`   ℹ️  Escritório "${slug}" ${acao} (id=${existente.rows[0].id})`);
    return existente.rows[0].id;
  }

  const r = await pool.query(
    `INSERT INTO escritorios (slug, nome, database_name, subdominio, modulos, pacote, tema, emails_autorizados, max_companies, consultor_limite_usd, consultor_modelo)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) RETURNING id`,
    [
      slug,
      nome,
      dbTenant,
      subdominio,
      listaModulos,
      pacoteFinal,
      JSON.stringify({ marca: nome }),
      emails,
      maxCompanies,
      consultorLimiteUsd,
      modelo,
    ]
  );
  console.log(`   ✅ Escritório "${slug}" provisionado (id=${r.rows[0].id}, pacote=${pacoteFinal}, ${listaModulos.length} módulos)`);
  return r.rows[0].id;
}

/**
 * Grava identidade/marca no tenant (obrigatório para CPS/PDF).
 * Sem Serpro — só razão, CNPJ, fantasia, endereço, contador.
 *
 * @param {object} p
 * @param {string} p.dbTenant
 * @param {number|null} p.escritorioCentralId
 * @param {string} p.razaoSocial
 * @param {string} p.cnpj 14 dígitos
 * @param {string} [p.nomeFantasia]
 * @param {string} [p.endereco]
 * @param {string} [p.contadorNome]
 * @param {string} [p.contadorCpf]
 * @param {string} [p.contadorCrc]
 */
async function gravarMarcaTenant(p) {
  const { getTenantPool } = require('../../config/conexao');
  const { encryptSensitiveFields } = require('../../utils/encryptFields');
  const onlyDigits = (s) => String(s || '').replace(/\D/g, '');

  const cnpj = onlyDigits(p.cnpj).slice(0, 14);
  const razao = String(p.razaoSocial || '').trim();
  if (!razao || cnpj.length !== 14) {
    throw new Error('Marca inválida: informe --razao e --cnpj (14 dígitos).');
  }

  const cifrado = encryptSensitiveFields('escritorio_responsavel', {
    contador_nome: (p.contadorNome || '').trim() || null,
    contador_cpf: onlyDigits(p.contadorCpf).slice(0, 11) || null,
    contador_crc: (p.contadorCrc || '').trim() || null,
  });

  const pool = getTenantPool(p.dbTenant);
  const existente = await pool.query(
    `SELECT id FROM escritorio_responsavel
     WHERE ($1::int IS NOT NULL AND escritorio_central_id = $1)
        OR id = (SELECT id FROM escritorio_responsavel ORDER BY id LIMIT 1)
     LIMIT 1`,
    [p.escritorioCentralId || null]
  );

  if (existente.rows[0]) {
    await pool.query(
      `UPDATE escritorio_responsavel SET
         escritorio_central_id = COALESCE($1, escritorio_central_id),
         razao_social = $2,
         nome_fantasia = $3,
         cnpj = $4,
         endereco = $5,
         contador_nome = $6,
         contador_cpf = $7,
         contador_crc = $8,
         atualizado_em = NOW()
       WHERE id = $9`,
      [
        p.escritorioCentralId || null,
        razao,
        (p.nomeFantasia || '').trim() || null,
        cnpj,
        (p.endereco || '').trim() || null,
        cifrado.contador_nome,
        cifrado.contador_cpf,
        cifrado.contador_crc,
        existente.rows[0].id,
      ]
    );
    console.log('   ✅ Marca/identidade atualizada em escritorio_responsavel');
  } else {
    await pool.query(
      `INSERT INTO escritorio_responsavel (
         user_id, escritorio_central_id, razao_social, nome_fantasia, cnpj,
         endereco, contador_nome, contador_cpf, contador_crc
       ) VALUES (NULL, $1, $2, $3, $4, $5, $6, $7, $8)`,
      [
        p.escritorioCentralId || null,
        razao,
        (p.nomeFantasia || '').trim() || null,
        cnpj,
        (p.endereco || '').trim() || null,
        cifrado.contador_nome,
        cifrado.contador_cpf,
        cifrado.contador_crc,
      ]
    );
    console.log('   ✅ Marca/identidade gravada em escritorio_responsavel');
  }
}

/**
 * Garante migrations centrais extras (idempotente) — central-002..010.
 */
async function garantirCentralExtras() {
  const { aplicarMigracoesCentral } = require('./migration-runner');
  const { getCentralPool } = require('../../config/conexao');
  await aplicarMigracoesCentral(getCentralPool(), { apenasExtras: true });
}

function nomeBancoTenant(slug) {
  const slugBanco = String(slug || '').toLowerCase().replace(/-/g, '_');
  if (!/^[a-z0-9_]{2,40}$/.test(slugBanco)) throw new Error('Slug inválido para nome de banco tenant.');
  return process.env[`TENANT_DB_${String(slug).toUpperCase().replace(/-/g, '_')}`]
    || `plataforma_${slugBanco}`;
}

module.exports = {
  listarMigrationsTenant,
  criarTenantERodarMigrations,
  provisionarEscritorioCentral,
  gravarMarcaTenant,
  garantirCentralExtras,
  nomeBancoTenant,
  aplicarMigracoesReferencia,
};
