/**
 * Contas bancárias da empresa — cada banco vira subconta SPED (1.01.01.02.01.xxxx).
 */
const { pool } = require('../../config/database');
const { assertEmpresa } = require('./contabilidade.helpers');
const planoContasService = require('./plano-contas.service');

function shapeContaBanco(row, saldo = null) {
  if (!row) return null;
  const numeroInterno = String(row.numero || '').startsWith('contabil:');
  return {
    id: row.id,
    bancoCodigo: row.banco_codigo,
    bancoNome: row.banco_nome,
    banco: row.banco_nome || row.banco_codigo || 'Banco',
    agencia: row.agencia,
    numero: numeroInterno ? null : row.numero,
    conta: numeroInterno ? null : row.numero,
    numeroPendente: numeroInterno,
    descricao: row.descricao,
    contaPlanoId: row.conta_plano_id,
    codigoContabil: row.conta_codigo || null,
    ativo: row.ativo,
    saldo: saldo != null ? Number(saldo) : null,
  };
}

async function saldoConta(contaBancariaId) {
  const r = await pool.query(
    `SELECT
       COALESCE(SUM(CASE WHEN em.tipo = 'C' THEN em.valor ELSE 0 END), 0)
       - COALESCE(SUM(CASE WHEN em.tipo = 'D' THEN em.valor ELSE 0 END), 0) AS saldo
     FROM extrato_movimento em
     WHERE em.conta_bancaria_id = $1`,
    [contaBancariaId]
  );
  return Number(r.rows[0]?.saldo || 0);
}

/**
 * Vincula ao cadastro bancário as contas criadas diretamente no Plano de contas.
 *
 * O plano é a origem contábil; `conta_bancaria` é o cadastro operacional usado
 * pelos seletores de pagamento e extrato. Só entram filhos diretos de Bancos
 * Conta Movimento. Uma conta aninhada dentro de outro banco não é promovida
 * silenciosamente como se a hierarquia estivesse correta.
 */
async function sincronizarContasDoPlano(empresaId) {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await client.query(
      `SELECT pg_advisory_xact_lock(hashtext('contabilidade:contas-bancarias-plano'), $1::integer)`,
      [empresaId]
    );
    const r = await client.query(
      `INSERT INTO conta_bancaria
        (empresa_id, banco_nome, numero, descricao, conta_plano_id)
       SELECT epc.empresa_id,
              epc.descricao,
              'contabil:' || epc.codigo,
              'Cadastrada pelo plano de contas',
              epc.id
       FROM empresa_plano_conta epc
       JOIN empresa_plano_conta pai
         ON pai.id = epc.pai_id
        AND pai.empresa_id = epc.empresa_id
        AND pai.ativo = true
       WHERE epc.empresa_id = $1
         AND epc.ativo = true
         AND epc.analitica = true
         AND epc.origem = 'extensao'
         AND epc.referencial_codigo = $2
         AND pai.codigo = $2
         AND COALESCE(epc.slug, '') <> 'banco:nao-informado'
         AND NOT EXISTS (
           SELECT 1
           FROM conta_bancaria cb
           WHERE cb.empresa_id = epc.empresa_id
             AND cb.conta_plano_id = epc.id
         )
       RETURNING id`,
      [empresaId, planoContasService.SPED_REF.BANCO_MOVIMENTO]
    );
    await client.query('COMMIT');
    return r.rowCount || 0;
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}

async function listar(userId, empresaId) {
  const empresa = await assertEmpresa(userId, empresaId);
  if (!empresa) return null;
  await planoContasService.inicializarPlanoEmpresa(empresaId);
  await sincronizarContasDoPlano(empresaId);
  const r = await pool.query(
    `SELECT cb.*, epc.codigo AS conta_codigo
     FROM conta_bancaria cb
     LEFT JOIN empresa_plano_conta epc ON epc.id = cb.conta_plano_id
     WHERE cb.empresa_id = $1 AND cb.ativo = true
     ORDER BY cb.id`,
    [empresaId]
  );
  const contas = [];
  for (const row of r.rows) {
    const saldo = await saldoConta(row.id);
    contas.push(shapeContaBanco(row, saldo));
  }
  return contas;
}

async function criar(userId, empresaId, dados) {
  const empresa = await assertEmpresa(userId, empresaId);
  if (!empresa) return null;
  await planoContasService.inicializarPlanoEmpresa(empresaId);

  const bancoCodigo = dados.bancoCodigo || null;
  const bancoNome = dados.bancoNome || dados.banco || planoContasService.nomeBanco(bancoCodigo, null);
  const numeroInformado = String(dados.numero || dados.conta || '').trim() || null;

  const contaPlano = await planoContasService.ensureContaBanco(empresaId, {
    bancoCodigo,
    bancoNome,
    numero: numeroInformado,
    agencia: dados.agencia,
  });

  const existente = await pool.query(
    `SELECT cb.*, epc.codigo AS conta_codigo
     FROM conta_bancaria cb
     LEFT JOIN empresa_plano_conta epc ON epc.id = cb.conta_plano_id
     WHERE cb.empresa_id = $1 AND cb.conta_plano_id = $2 AND cb.ativo = true
     ORDER BY cb.id LIMIT 1`,
    [empresaId, contaPlano.id]
  );
  if (existente.rows[0]) return shapeContaBanco(existente.rows[0], 0);

  // `numero` representa a conta bancária física, não o código contábil. Quando
  // ela ainda não foi informada, preservamos um identificador interno estável;
  // o código verdadeiro do plano continua em empresa_plano_conta.codigo.
  const numero = numeroInformado || `contabil:${contaPlano.codigo}`;

  const r = await pool.query(
    `INSERT INTO conta_bancaria
      (empresa_id, banco_codigo, banco_nome, agencia, numero, descricao, conta_plano_id)
     VALUES ($1, $2, $3, $4, $5, $6, $7)
     RETURNING *`,
    [
      empresaId,
      bancoCodigo,
      bancoNome,
      dados.agencia || null,
      numero,
      dados.descricao || null,
      contaPlano.id,
    ]
  );
  return shapeContaBanco({ ...r.rows[0], conta_codigo: contaPlano.codigo }, 0);
}

module.exports = {
  listar,
  criar,
  shapeContaBanco,
  sincronizarContasDoPlano,
};
