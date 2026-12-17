const { pool } = require('../../config/database');
const { assertEmpresa, round2 } = require('./contabilidade.helpers');
const { dataIso, exigirDataIso } = require('./data-contabil');
const lancamentoService = require('./lancamento.service');

const REGIMES = new Set(['simples_nacional', 'lucro_presumido']);
const METODOS_ESTOQUE = new Set(['media_movel', 'peps', 'inventario_periodico']);

function validarPerfil(dados = {}) {
  const regime = String(dados.regime || '').toLowerCase();
  const metodoEstoque = String(dados.metodoEstoque || dados.metodo_estoque || 'media_movel');
  const inicioEscrituracao = dataIso(
    dados.inicioEscrituracao || dados.inicio_escrituracao
  );
  if (!REGIMES.has(regime)) throw new Error('Regime deve ser simples_nacional ou lucro_presumido.');
  if (!METODOS_ESTOQUE.has(metodoEstoque)) throw new Error('Método de estoque inválido.');
  if (!inicioEscrituracao) {
    throw new Error('Data de início da escrituração inválida.');
  }
  const materialidade = round2(dados.materialidade ?? 0.01);
  if (materialidade < 0) throw new Error('Materialidade não pode ser negativa.');
  return {
    regime,
    metodoEstoque,
    inicioEscrituracao,
    periodicidadeCmv: dados.periodicidadeCmv || dados.periodicidade_cmv || 'mensal',
    configuracao: {
      ...(dados.configuracao || {}),
      contasPadrao: dados.contasPadrao || dados.contas_padrao || dados.configuracao?.contasPadrao || {},
      materialidade,
      competenciaAberta: dados.competenciaAberta || dados.competencia_aberta || null,
    },
  };
}

function validarSaldosAbertura(saldos, contas = []) {
  if (!Array.isArray(saldos) || saldos.length < 2) {
    throw new Error('Informe ao menos duas contas no saldo de abertura.');
  }
  const tipos = new Map(contas.map((conta) => [Number(conta.id), conta.tipo]));
  let debitos = 0;
  let creditos = 0;
  let ativo = 0;
  let passivoPl = 0;
  const partidas = saldos.map((item) => {
    const contaId = Number(item.contaId || item.conta_id);
    const natureza = String(item.natureza || '').toUpperCase();
    const valor = round2(item.valor);
    if (!contaId || !tipos.has(contaId)) throw new Error(`Conta de abertura inválida: ${contaId || 'ausente'}.`);
    if (!['D', 'C'].includes(natureza)) throw new Error('Natureza deve ser D ou C.');
    if (!(valor > 0)) throw new Error('Saldo de abertura deve ser positivo.');
    const tipo = tipos.get(contaId);
    if (!['A', 'P', 'PL'].includes(tipo)) {
      throw new Error('Saldo de abertura aceita somente contas patrimoniais.');
    }
    if (natureza === 'D') debitos += valor;
    else creditos += valor;
    if (tipo === 'A') ativo += natureza === 'D' ? valor : -valor;
    if (['P', 'PL'].includes(tipo)) passivoPl += natureza === 'C' ? valor : -valor;
    return {
      contaId,
      natureza,
      valor,
      historico: item.historico || null,
      origemDocumento: item.origemDocumento || item.origem_documento || null,
      debito: natureza === 'D' ? valor : 0,
      credito: natureza === 'C' ? valor : 0,
    };
  });
  debitos = round2(debitos);
  creditos = round2(creditos);
  ativo = round2(ativo);
  passivoPl = round2(passivoPl);
  if (debitos !== creditos) {
    throw new Error(`Abertura desbalanceada: débitos ${debitos} ≠ créditos ${creditos}.`);
  }
  if (ativo !== passivoPl) {
    throw new Error(`Equação patrimonial da abertura inválida: Ativo ${ativo} ≠ Passivo + PL ${passivoPl}.`);
  }
  return { partidas, totalDebitos: debitos, totalCreditos: creditos, ativo, passivoPl };
}

async function obterPerfil(userId, empresaId) {
  const empresa = await assertEmpresa(userId, empresaId);
  if (!empresa) return null;
  const result = await pool.query(
    'SELECT * FROM empresa_perfil_contabil WHERE empresa_id = $1',
    [empresaId]
  );
  return result.rows[0] || null;
}

async function salvarPerfil(userId, empresaId, dados) {
  const empresa = await assertEmpresa(userId, empresaId);
  if (!empresa) return null;
  const perfil = validarPerfil(dados);
  const result = await pool.query(
    `INSERT INTO empresa_perfil_contabil
      (empresa_id, regime, inicio_escrituracao, metodo_estoque, periodicidade_cmv,
       configuracao, criado_por, atualizado_por)
     VALUES ($1, $2, $3, $4, $5, $6::jsonb, $7, $7)
     ON CONFLICT (empresa_id) DO UPDATE SET
       regime = EXCLUDED.regime,
       inicio_escrituracao = EXCLUDED.inicio_escrituracao,
       metodo_estoque = EXCLUDED.metodo_estoque,
       periodicidade_cmv = EXCLUDED.periodicidade_cmv,
       configuracao = EXCLUDED.configuracao,
       atualizado_por = EXCLUDED.atualizado_por,
       atualizado_em = NOW()
     RETURNING *`,
    [
      empresaId,
      perfil.regime,
      perfil.inicioEscrituracao,
      perfil.metodoEstoque,
      perfil.periodicidadeCmv,
      JSON.stringify(perfil.configuracao),
      userId,
    ]
  );
  return result.rows[0];
}

async function salvarAbertura(userId, empresaId, {
  dataBase,
  descricao,
  saldos,
} = {}) {
  const empresa = await assertEmpresa(userId, empresaId);
  if (!empresa) return null;
  const data = exigirDataIso(dataBase, 'Data-base');
  const contaIds = [...new Set((saldos || []).map((item) => Number(item.contaId || item.conta_id)).filter(Boolean))];
  const contas = await pool.query(
    `SELECT id, tipo FROM empresa_plano_conta
     WHERE empresa_id = $1 AND id = ANY($2::int[]) AND ativo = true`,
    [empresaId, contaIds]
  );
  const validacao = validarSaldosAbertura(saldos, contas.rows);
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const existente = await client.query(
      `SELECT status FROM contabil_implantacao
       WHERE empresa_id = $1 AND data_base = $2 FOR UPDATE`,
      [empresaId, data]
    );
    if (existente.rows[0]?.status === 'implantada') {
      throw new Error('Abertura já implantada; use estorno auditável antes de substituí-la.');
    }
    const implantacao = await client.query(
      `INSERT INTO contabil_implantacao
        (empresa_id, data_base, status, descricao, total_debitos, total_creditos,
         criado_por, validado_por, validado_em)
       VALUES ($1, $2, 'validada', $3, $4, $5, $6, $6, NOW())
       ON CONFLICT (empresa_id, data_base) DO UPDATE SET
         status = 'validada', descricao = EXCLUDED.descricao,
         total_debitos = EXCLUDED.total_debitos, total_creditos = EXCLUDED.total_creditos,
         validado_por = EXCLUDED.criado_por, validado_em = NOW(), atualizado_em = NOW()
       RETURNING *`,
      [empresaId, data, descricao || 'Implantação de saldos', validacao.totalDebitos, validacao.totalCreditos, userId]
    );
    await client.query(
      'DELETE FROM contabil_saldo_abertura WHERE implantacao_id = $1',
      [implantacao.rows[0].id]
    );
    for (const saldo of validacao.partidas) {
      await client.query(
        `INSERT INTO contabil_saldo_abertura
          (implantacao_id, empresa_id, conta_id, natureza, valor, historico, origem_documento)
         VALUES ($1, $2, $3, $4, $5, $6, $7)`,
        [
          implantacao.rows[0].id,
          empresaId,
          saldo.contaId,
          saldo.natureza,
          saldo.valor,
          saldo.historico,
          saldo.origemDocumento,
        ]
      );
    }
    await client.query('COMMIT');
    return { ...implantacao.rows[0], validacao };
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}

async function postarAbertura(userId, empresaId, implantacaoId) {
  const empresa = await assertEmpresa(userId, empresaId);
  if (!empresa) return null;
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const implantacaoResult = await client.query(
      `SELECT * FROM contabil_implantacao
       WHERE empresa_id = $1 AND id = $2 FOR UPDATE`,
      [empresaId, implantacaoId]
    );
    const implantacao = implantacaoResult.rows[0];
    if (!implantacao) throw new Error('Implantação não encontrada.');
    if (implantacao.status === 'implantada') {
      await client.query('COMMIT');
      return implantacao;
    }
    if (implantacao.status !== 'validada') throw new Error('Abertura precisa estar validada.');
    const saldos = await client.query(
      `SELECT * FROM contabil_saldo_abertura
       WHERE implantacao_id = $1 ORDER BY id`,
      [implantacaoId]
    );
    const lancamento = await lancamentoService.criarIntegracao(client, {
      empresaId,
      userId,
      data: implantacao.data_base,
      historico: implantacao.descricao || 'Implantação dos saldos de abertura',
      documento: `ABERTURA-${implantacaoId}`,
      origem: 'saldo_abertura',
      origemId: Number(implantacaoId),
      tipoLote: 'abertura',
      partidas: saldos.rows.map((saldo) => ({
        contaId: saldo.conta_id,
        debito: saldo.natureza === 'D' ? Number(saldo.valor) : 0,
        credito: saldo.natureza === 'C' ? Number(saldo.valor) : 0,
      })),
    });
    const atualizado = await client.query(
      `UPDATE contabil_implantacao
       SET status = 'implantada', lancamento_id = $2, lote_id = $3,
           implantado_por = $4, implantado_em = NOW(), atualizado_em = NOW()
       WHERE id = $1 RETURNING *`,
      [implantacaoId, lancamento.id, lancamento.lote_id, userId]
    );
    await client.query('COMMIT');
    return atualizado.rows[0];
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}

async function statusAbertura(userId, empresaId) {
  const empresa = await assertEmpresa(userId, empresaId);
  if (!empresa) return null;
  const result = await pool.query(
    `SELECT i.*,
       CASE WHEN i.status = 'implantada' THEN 'balanco_final'
            ELSE 'movimento_do_periodo' END AS qualidade_relatorio
     FROM contabil_implantacao i
     WHERE i.empresa_id = $1
     ORDER BY i.data_base DESC LIMIT 1`,
    [empresaId]
  );
  return result.rows[0] || { status: 'ausente', qualidade_relatorio: 'movimento_do_periodo' };
}

module.exports = {
  REGIMES,
  METODOS_ESTOQUE,
  validarPerfil,
  validarSaldosAbertura,
  obterPerfil,
  salvarPerfil,
  salvarAbertura,
  postarAbertura,
  statusAbertura,
};
