/**
 * Compartimento do Ambiente Simulado.
 *
 * Regra única da plataforma (chave "Ambiente" em Configuração do escritório):
 *
 *  - O que é cadastro e documento de origem é o mesmo nos dois ambientes:
 *    empresas, sócios, certificados, notas fiscais, SIEG, contabilidade,
 *    configuração e usuários (schema `public`).
 *  - O que vem do governo ou vai para ele fica separado por ambiente. Em
 *    Simulado essas tabelas são lidas e gravadas no schema `simulado` do
 *    mesmo banco; em Produção, no `public`. A troca acontece num ponto só:
 *    o pool do escritório (search_path), escolhido em `poolDoEscritorio`.
 *    Nenhuma consulta precisa saber em que ambiente está.
 *
 * Assim, nada que foi feito em Simulado aparece em Produção, e vice-versa.
 * Arquivos (PDF, guias, recibos) seguem a mesma regra em `pastaDoAmbiente`.
 *
 * Fail-closed: se o compartimento não puder ser preparado ou conferido, a
 * requisição é recusada. Nunca se usa o `public` no lugar do simulado.
 *
 * O escritório de demonstração (ambiente_tipo = 'demo') não usa compartimento:
 * o banco inteiro dele já é fictício.
 */
const path = require('path');
const { Pool } = require('pg');
const { configBase } = require('../../config/conexao');
const { emSimulacao } = require('./simulacao');
const { getTenantContext } = require('../tenant/tenant-context');

const SCHEMA = 'simulado';

/**
 * Tabelas separadas por ambiente. Ao criar uma tabela nova que guarde resposta
 * do governo, entrega, recibo ou dado calculado a partir deles, inclua aqui.
 */
const TABELAS_POR_AMBIENTE = Object.freeze([
  // Receita / Integra Contador
  'serpro_cache', // respostas guardadas da Receita
  'serpro_consumo_events', // consumo pago por chamada
  'empresa_caixa_postal_leitura', // mensagens lidas da caixa postal
  // Simples Nacional e MEI
  'empresa_pgdas_transmissao', // PGDAS-D, DAS e DEFIS transmitidos
  // Lucro Presumido
  'empresa_apuracao_lp', // apuração, MIT e DCTFWeb
  // Auditoria (entregas de todos os regimes)
  'empresa_obrigacao_entrega',
  // eSocial
  'empresa_prolabore_mensal',
  'esocial_folha_empresa_mes',
  'esocial_eventos',
  'esocial_transmissao_log',
  'esocial_consulta_nacional',
  'esocial_dctfweb_folha',
  'esocial_historico_folha',
  'esocial_historico_folha_progresso',
  'esocial_download_cota',
  // Reforma: resultados calculados sobre as entregas acima
  'reforma_auditoria_resumo_cache',
  'reforma_documento_v3_job',
]);

const poolsSimulados = new Map();
const preparos = new Map();

/** O escritório usa o compartimento simulado? (Simulado e não-demo) */
function usaCompartimentoSimulado(tenant) {
  if (!tenant || tenant.ambiente_tipo === 'demo') return false;
  return emSimulacao(tenant);
}

function nomeSeguro(nome) {
  if (!/^[a-z_][a-z0-9_]*$/.test(nome)) throw new Error(`Nome de tabela inválido: ${nome}`);
  return nome;
}

/**
 * Cria o schema e as tabelas que faltam, e acrescenta colunas que o `public`
 * ganhou depois (migrations novas). Idempotente.
 */
async function prepararCompartimento(poolPublico) {
  const client = await poolPublico.connect();
  try {
    await client.query('BEGIN');
    // Um preparo por vez por banco (vários processos podem subir juntos).
    await client.query("SELECT pg_advisory_xact_lock(hashtext('compartimento-simulado'))");
    await client.query(`CREATE SCHEMA IF NOT EXISTS ${SCHEMA}`);
    for (const tabela of TABELAS_POR_AMBIENTE.map(nomeSeguro)) {
      const existe = await client.query(
        `SELECT to_regclass($1) AS pub, to_regclass($2) AS sim`,
        [`public.${tabela}`, `${SCHEMA}.${tabela}`],
      );
      if (!existe.rows[0].pub) continue; // tabela ainda não criada pelas migrations
      if (!existe.rows[0].sim) {
        await client.query(`CREATE TABLE ${SCHEMA}.${tabela} (LIKE public.${tabela} INCLUDING ALL)`);
      }
      // LIKE preserva o default nextval do SERIAL de origem. Nunca consumir a sequência real.
      const seriais = await client.query(
        `SELECT a.attname, pg_get_serial_sequence($1, a.attname) AS sequencia
           FROM pg_attribute a WHERE a.attrelid = $1::regclass AND a.attnum > 0
             AND NOT a.attisdropped AND a.attidentity = ''
             AND pg_get_serial_sequence($1, a.attname) IS NOT NULL`, [`public.${tabela}`]);
      // Colunas novas do public
      const faltam = await client.query(
        `SELECT a.attname, format_type(a.atttypid, a.atttypmod) AS tipo,
                pg_get_expr(d.adbin, d.adrelid) AS padrao, a.attnotnull
           FROM pg_attribute a
           LEFT JOIN pg_attrdef d ON d.adrelid = a.attrelid AND d.adnum = a.attnum
          WHERE a.attrelid = $1::regclass AND a.attnum > 0 AND NOT a.attisdropped
            AND NOT EXISTS (
              SELECT 1 FROM pg_attribute b
               WHERE b.attrelid = $2::regclass AND b.attname = a.attname AND NOT b.attisdropped)`,
        [`public.${tabela}`, `${SCHEMA}.${tabela}`],
      );
      for (const c of faltam.rows) {
        const padrao = c.padrao ? ` DEFAULT ${c.padrao}` : '';
        await client.query(
          `ALTER TABLE ${SCHEMA}.${tabela} ADD COLUMN "${c.attname}" ${c.tipo}${padrao}${c.attnotnull && c.padrao ? ' NOT NULL' : ''}`,
        );
      }
      for (const { attname } of seriais.rows) {
        const coluna = nomeSeguro(attname);
        const seq = nomeSeguro(`${tabela}_${coluna}_seq`);
        await client.query(`CREATE SEQUENCE IF NOT EXISTS ${SCHEMA}.${seq} OWNED BY ${SCHEMA}.${tabela}.${coluna}`);
        await client.query(`ALTER TABLE ${SCHEMA}.${tabela} ALTER COLUMN ${coluna} SET DEFAULT nextval('${SCHEMA}.${seq}')`);
        // Simulado que já tinha registros: a numeração própria continua depois do maior existente.
        await client.query(
          `SELECT setval('${SCHEMA}.${seq}', m.maior)
             FROM (SELECT MAX(${coluna}) AS maior FROM ${SCHEMA}.${tabela}) m, ${SCHEMA}.${seq} s
            WHERE m.maior >= s.last_value`
        );
      }
      // Chaves estrangeiras: as que apontam para tabelas separadas apontam
      // para a cópia simulada; as demais, para o public (empresas, sócios, usuários).
      const fks = await client.query(
        `SELECT conname, pg_get_constraintdef(oid) AS def, confrelid::regclass::text AS alvo
           FROM pg_constraint WHERE contype = 'f' AND conrelid = $1::regclass`,
        [`public.${tabela}`],
      );
      for (const fk of fks.rows) {
        const ja = await client.query(
          'SELECT 1 FROM pg_constraint WHERE conrelid = $1::regclass AND conname = $2',
          [`${SCHEMA}.${tabela}`, fk.conname],
        );
        if (ja.rowCount) continue;
        const alvo = fk.alvo.replace(/^public\./, '');
        const destino = TABELAS_POR_AMBIENTE.includes(alvo) ? `${SCHEMA}.${alvo}` : `public.${alvo}`;
        const def = fk.def.replace(/REFERENCES\s+("?[\w.]+"?)\s*\(/, `REFERENCES ${destino}(`);
        await client.query(`ALTER TABLE ${SCHEMA}.${tabela} ADD CONSTRAINT "${fk.conname}" ${def}`);
      }
    }
    await client.query('COMMIT');
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    throw err;
  } finally {
    client.release();
  }
}

function poolSimulado(databaseName) {
  if (!poolsSimulados.has(databaseName)) {
    const pool = new Pool({
      ...configBase(databaseName),
      options: `-c search_path=${SCHEMA},public`,
      max: 4,
    });
    pool.on('error', (err) => console.error('Pool de simulação:', err.message));
    poolsSimulados.set(databaseName, pool);
  }
  return poolsSimulados.get(databaseName);
}

/** Prepara (uma vez por processo e banco) e confere que o pool lê o schema certo. */
async function garantirCompartimento(databaseName, poolPublico) {
  if (!preparos.has(databaseName)) {
    const p = (async () => {
      await prepararCompartimento(poolPublico);
      const r = await poolSimulado(databaseName).query('SELECT (current_schemas(false))[1] AS s');
      if (r.rows[0]?.s !== SCHEMA) throw new Error('Compartimento simulado sem search_path.');
    })();
    preparos.set(databaseName, p);
    p.catch(() => preparos.delete(databaseName)); // tenta de novo na próxima requisição
  }
  return preparos.get(databaseName);
}

/**
 * Pool do escritório conforme o Ambiente. Ponto único de escolha.
 * @param {object} tenant linha de escritorios (database_name, serpro_ambiente, ambiente_tipo)
 * @param {import('pg').Pool} poolPublico pool normal do banco do escritório
 */
async function poolDoEscritorio(tenant, poolPublico) {
  if (!usaCompartimentoSimulado(tenant)) return poolPublico;
  try {
    await garantirCompartimento(tenant.database_name, poolPublico);
  } catch (err) {
    const e = new Error('Ambiente Simulado indisponível no momento. Nada foi lido nem gravado.');
    e.status = 503;
    e.code = 'COMPARTIMENTO_SIMULADO_INDISPONIVEL';
    e.causa = err.message;
    throw e;
  }
  return poolSimulado(tenant.database_name);
}

/**
 * Pasta de arquivos do módulo no ambiente da requisição atual. Em Simulado,
 * os arquivos ficam em `<pasta>/simulado/`, sem nunca sobrescrever os reais.
 */
function pastaDoAmbiente(pastaBase) {
  const tenant = getTenantContext()?.tenant;
  if (!usaCompartimentoSimulado(tenant)) return pastaBase;
  if (!/^[a-z0-9-]{2,40}$/.test(tenant.slug || '')) throw new Error('Escritório não identificado.');
  return path.join(pastaBase, SCHEMA, tenant.slug);
}

async function encerrarSimulados() {
  const pools = [...poolsSimulados.values()];
  poolsSimulados.clear();
  preparos.clear();
  await Promise.all(pools.map((pool) => pool.end()));
}

module.exports = {
  encerrarSimulados,
  SCHEMA,
  TABELAS_POR_AMBIENTE,
  usaCompartimentoSimulado,
  prepararCompartimento,
  poolDoEscritorio,
  poolSimulado,
  pastaDoAmbiente,
};
