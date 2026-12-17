/**
 * Subledger AR/AP.
 *
 * Contrato de persistência assumido:
 * - contabil_titulo: AR/AP por competência, contraparte, valor original/aberto.
 * - contabil_titulo_baixa: vínculo idempotente com OFX e lançamento de liquidação.
 *
 * O isolamento é sempre aplicado por empresa_id; o banco já é o tenant ativo.
 */
const { pool } = require('../../../config/database');
const {
  dinheiro,
  tipoTituloNormalizado,
  tipoMovimentoNormalizado,
  sugerirMatchesOfx,
  contasDaBaixa,
} = require('./match-score');
const { dataIso, exigirDataIso, tempoUtcDaData } = require('../data-contabil');

const STATUS_ABERTOS = Object.freeze(['aberto', 'parcial', 'vencido']);

function tipoBanco(tipo) {
  const normalizado = tipoTituloNormalizado(tipo);
  if (normalizado === 'receber') return 'AR';
  if (normalizado === 'pagar') return 'AP';
  throw new Error('Tipo de título inválido.');
}

function exigirEmpresaId(empresaId) {
  const id = Number(empresaId);
  if (!Number.isInteger(id) || id <= 0) throw new Error('Empresa inválida.');
  return id;
}

function exigirData(value, campo) {
  return exigirDataIso(value, campo);
}

function campo(nota, ...nomes) {
  for (const nome of nomes) {
    if (nota[nome] != null && nota[nome] !== '') return nota[nome];
  }
  return null;
}

function tituloDeNota(nota, { origem } = {}) {
  if (!nota || typeof nota !== 'object') throw new Error('Nota inválida.');
  const sentido = String(campo(nota, 'sentido') || '').toLowerCase();
  const tipo = tipoTituloNormalizado(sentido);
  if (!tipo) throw new Error('Nota deve ter sentido emitida ou tomada.');

  const origemId = campo(nota, 'id', 'origemId', 'origem_id');
  if (origemId == null) throw new Error('Identidade da nota ausente.');

  const emitida = tipo === 'receber';
  const valor = dinheiro(campo(
    nota,
    'valorTitulo',
    'valor_titulo',
    'valorLiquido',
    'valor_liquido',
    'valorServico',
    'valor_servico',
    'valor',
  ));
  const situacao = String(campo(nota, 'situacao') || 'ativa').toLowerCase();

  return {
    tipo,
    origem: String(origem || campo(nota, 'origemSubledger', 'origem_subledger') || 'nota_fiscal'),
    origemId: String(origemId),
    documento: campo(nota, 'numeroNfse', 'numero_nfse', 'numero', 'documento') || String(origemId),
    contraparteNome: emitida
      ? campo(nota, 'tomadorNome', 'tomador_nome', 'destinatarioNome', 'destinatario_nome')
      : campo(nota, 'prestadorNome', 'prestador_nome', 'emitenteNome', 'emitente_nome'),
    contraparteDocumento: emitida
      ? campo(nota, 'tomadorDocumento', 'tomador_documento', 'tomadorCnpj', 'tomador_cnpj')
      : campo(nota, 'prestadorDocumento', 'prestador_documento', 'prestadorCnpj', 'prestador_cnpj'),
    dataEmissao: exigirData(
      campo(nota, 'dataEmissao', 'data_emissao', 'data'),
      'Data de emissão',
    ),
    dataVencimento: exigirData(
      campo(nota, 'dataVencimento', 'data_vencimento', 'dataEmissao', 'data_emissao', 'data'),
      'Data de vencimento',
    ),
    valor,
    cancelado: situacao !== 'ativa' || valor <= 0,
  };
}

function diasEntre(dataInicial, dataFinal) {
  const inicio = tempoUtcDaData(dataInicial);
  const fim = tempoUtcDaData(dataFinal);
  if (inicio == null || fim == null) return 0;
  return Math.floor((fim - inicio) / 86400000);
}

function montarAging(titulos, dataBase = new Date()) {
  const base = dataIso(dataBase);
  const buckets = {
    aVencer: { quantidade: 0, valor: 0 },
    vencido1a30: { quantidade: 0, valor: 0 },
    vencido31a60: { quantidade: 0, valor: 0 },
    vencido61a90: { quantidade: 0, valor: 0 },
    vencidoMais90: { quantidade: 0, valor: 0 },
  };

  for (const titulo of Array.isArray(titulos) ? titulos : []) {
    const saldo = dinheiro(
      titulo.saldoAberto ?? titulo.saldo_aberto ?? titulo.valorAberto ?? titulo.valor_aberto
    );
    if (saldo <= 0) continue;
    const atraso = diasEntre(
      titulo.dataVencimento ?? titulo.data_vencimento ?? titulo.vencimento,
      base
    );
    let nome = 'aVencer';
    if (atraso > 90) nome = 'vencidoMais90';
    else if (atraso > 60) nome = 'vencido61a90';
    else if (atraso > 30) nome = 'vencido31a60';
    else if (atraso > 0) nome = 'vencido1a30';
    buckets[nome].quantidade += 1;
    buckets[nome].valor = dinheiro(buckets[nome].valor + saldo);
  }

  return {
    dataBase: base,
    buckets,
    total: Object.values(buckets).reduce(
      (acc, item) => ({
        quantidade: acc.quantidade + item.quantidade,
        valor: dinheiro(acc.valor + item.valor),
      }),
      { quantidade: 0, valor: 0 },
    ),
  };
}

function criarSubledgerService({ db = pool } = {}) {
  async function cancelarPorOrigem(empresaId, origem, origemId, { client = db } = {}) {
    const id = exigirEmpresaId(empresaId);
    if (!origem || origemId == null) throw new Error('Origem do título inválida.');
    const result = await client.query(
      `UPDATE contabil_titulo
       SET status = 'cancelado', cancelado_em = NOW(), atualizado_em = NOW()
       WHERE empresa_id = $1 AND origem = $2 AND origem_id = $3
         AND status <> 'cancelado'
       RETURNING *`,
      [id, String(origem), String(origemId)],
    );
    return result.rows[0] || null;
  }

  async function sincronizarTituloNota(empresaId, nota, options = {}) {
    const id = exigirEmpresaId(empresaId);
    const titulo = tituloDeNota(nota, options);
    const client = options.client || db;
    if (titulo.cancelado) {
      return cancelarPorOrigem(id, titulo.origem, titulo.origemId, { client });
    }

    // Duas notas distintas podem apontar para o MESMO documento fiscal — e o
    // caso da NFS-e que entra pelo padrao nacional e pelo SIGISS da
    // prefeitura. O indice `uq_contabil_titulo_documento_contraparte` existe
    // justamente para impedir dois titulos do mesmo documento; aqui a violacao
    // e tratada como duplicidade de origem, nao como falha da importacao.
    //
    // SAVEPOINT e obrigatorio: sem ele o erro aborta a transacao inteira do
    // lote e derruba as outras notas junto.
    const emTransacao = Boolean(options.client);
    if (emTransacao) await client.query('SAVEPOINT sp_titulo');

    let result;
    try {
      result = await client.query(
      `INSERT INTO contabil_titulo
        (empresa_id, tipo, origem, origem_id, numero, contraparte_nome,
         contraparte_documento, emissao, competencia, vencimento, valor_original,
         valor_aberto, status, conta_contabil_id, lancamento_id, criado_por)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8::date,
               TO_CHAR($8::date, 'YYYYMM'), $9::date, $10, $10, 'aberto', $11, $12, $13)
       ON CONFLICT (empresa_id, origem, origem_id, tipo) WHERE origem_id IS NOT NULL DO UPDATE SET
         tipo = EXCLUDED.tipo,
         numero = EXCLUDED.numero,
         contraparte_nome = EXCLUDED.contraparte_nome,
         contraparte_documento = EXCLUDED.contraparte_documento,
         emissao = EXCLUDED.emissao,
         competencia = EXCLUDED.competencia,
         vencimento = EXCLUDED.vencimento,
         valor_original = EXCLUDED.valor_original,
         conta_contabil_id = COALESCE(EXCLUDED.conta_contabil_id, contabil_titulo.conta_contabil_id),
         lancamento_id = COALESCE(EXCLUDED.lancamento_id, contabil_titulo.lancamento_id),
         valor_aberto = GREATEST(
           EXCLUDED.valor_original
             - GREATEST(contabil_titulo.valor_original - contabil_titulo.valor_aberto, 0),
           0
         ),
         status = CASE
           WHEN EXCLUDED.valor_original <= GREATEST(
             contabil_titulo.valor_original - contabil_titulo.valor_aberto,
             0
           ) THEN 'baixado'
           WHEN contabil_titulo.valor_original - contabil_titulo.valor_aberto > 0
             THEN 'parcial'
           ELSE 'aberto'
         END,
         cancelado_em = NULL,
         atualizado_em = NOW()
       RETURNING *`,
      [
        id,
        tipoBanco(titulo.tipo),
        titulo.origem,
        titulo.origemId,
        titulo.documento,
        titulo.contraparteNome,
        titulo.contraparteDocumento,
        titulo.dataEmissao,
        titulo.dataVencimento,
        titulo.valor,
        options.contaContabilId || null,
        options.lancamentoId || null,
        options.userId || null,
      ],
      );
    } catch (err) {
      const duplicidadeDeDocumento = err?.code === '23505'
        && String(err.constraint || '').includes('documento_contraparte');
      if (emTransacao) await client.query('ROLLBACK TO SAVEPOINT sp_titulo');
      if (!duplicidadeDeDocumento) throw err;
      // Ja existe titulo para este documento + contraparte, vindo de outra
      // nota. Nao duplica o passivo; devolve o aviso para quem chamou.
      return {
        duplicado: true,
        documento: titulo.documento,
        contraparteDocumento: titulo.contraparteDocumento,
        origemId: titulo.origemId,
      };
    }
    if (emTransacao) await client.query('RELEASE SAVEPOINT sp_titulo');
    return result.rows[0];
  }

  async function listarTitulos(empresaId, {
    tipo,
    status,
    dataVencimentoInicio,
    dataVencimentoFim,
    limite = 500,
  } = {}) {
    const id = exigirEmpresaId(empresaId);
    const params = [id];
    let sql = 'SELECT * FROM contabil_titulo WHERE empresa_id = $1';

    if (tipo) {
      const normalizado = tipoTituloNormalizado(tipo);
      if (!normalizado) throw new Error('Tipo de título inválido.');
      params.push(tipoBanco(normalizado));
      sql += ` AND tipo = $${params.length}`;
    }
    if (status) {
      params.push(String(status));
      sql += ` AND status = $${params.length}`;
    }
    if (dataVencimentoInicio) {
      params.push(exigirData(dataVencimentoInicio, 'Data inicial'));
      sql += ` AND vencimento >= $${params.length}::date`;
    }
    if (dataVencimentoFim) {
      params.push(exigirData(dataVencimentoFim, 'Data final'));
      sql += ` AND vencimento <= $${params.length}::date`;
    }
    params.push(Math.min(Math.max(Number(limite) || 500, 1), 2000));
    sql += ` ORDER BY vencimento, id LIMIT $${params.length}`;

    const result = await db.query(sql, params);
    return result.rows;
  }

  async function aging(empresaId, { tipo, dataBase = new Date() } = {}) {
    const id = exigirEmpresaId(empresaId);
    const params = [id];
    let sql = `SELECT * FROM contabil_titulo
               WHERE empresa_id = $1 AND status = ANY($2::text[])`;
    params.push(STATUS_ABERTOS);
    if (tipo) {
      const normalizado = tipoTituloNormalizado(tipo);
      if (!normalizado) throw new Error('Tipo de título inválido.');
      params.push(tipoBanco(normalizado));
      sql += ` AND tipo = $${params.length}`;
    }
    sql += ' ORDER BY vencimento, id';
    const result = await db.query(sql, params);
    return {
      tipo: tipo ? tipoTituloNormalizado(tipo) : null,
      ...montarAging(result.rows, dataBase),
      titulos: result.rows,
    };
  }

  async function sugerirMatchOfx(empresaId, movimento, options = {}) {
    const id = exigirEmpresaId(empresaId);
    const movimentoIsolado = { ...movimento, empresaId: id };
    const direcao = tipoMovimentoNormalizado(movimento.tipo);
    if (!direcao) throw new Error('Tipo de movimento OFX inválido.');
    const tipo = direcao === 'C' ? 'receber' : 'pagar';
    const result = await db.query(
      `SELECT * FROM contabil_titulo
       WHERE empresa_id = $1 AND tipo = $2 AND status = ANY($3::text[])
       ORDER BY vencimento, id`,
      [id, tipoBanco(tipo), STATUS_ABERTOS],
    );
    return sugerirMatchesOfx(movimentoIsolado, result.rows, options);
  }

  async function aplicarBaixa(empresaId, tituloId, {
    valor,
    dataBaixa,
    extratoMovimentoId = null,
    chaveIdempotencia,
    contaBanco,
    client: clientExterno = null,
    lancamentoId = null,
  } = {}) {
    const id = exigirEmpresaId(empresaId);
    const tituloNumero = Number(tituloId);
    const valorBaixa = dinheiro(valor);
    if (!Number.isInteger(tituloNumero) || tituloNumero <= 0) throw new Error('Título inválido.');
    if (valorBaixa <= 0) throw new Error('Valor da baixa deve ser positivo.');
    if (!chaveIdempotencia) throw new Error('Chave de idempotência obrigatória.');
    const data = exigirData(dataBaixa, 'Data da baixa');

    const client = clientExterno || await db.connect();
    const transacaoPropria = !clientExterno;
    try {
      if (transacaoPropria) await client.query('BEGIN');
      const existente = await client.query(
        `SELECT b.*, t.tipo, t.valor_aberto, t.status
         FROM contabil_titulo_baixa b
         JOIN contabil_titulo t
           ON t.id = b.titulo_id AND t.empresa_id = b.empresa_id
         WHERE b.empresa_id = $1 AND b.chave_idempotencia = $2`,
        [id, String(chaveIdempotencia)],
      );
      if (existente.rowCount) {
        if (transacaoPropria) await client.query('COMMIT');
        const row = existente.rows[0];
        return {
          idempotente: true,
          baixa: row,
          contas: contasDaBaixa(row.tipo, contaBanco),
        };
      }

      const tituloResult = await client.query(
        `SELECT * FROM contabil_titulo
         WHERE empresa_id = $1 AND id = $2
         FOR UPDATE`,
        [id, tituloNumero],
      );
      const titulo = tituloResult.rows[0];
      if (!titulo) throw new Error('Título não encontrado para esta empresa.');
      if (!STATUS_ABERTOS.includes(titulo.status)) {
        throw new Error(`Título não aceita baixa no status ${titulo.status}.`);
      }

      const saldoAnterior = dinheiro(titulo.valor_aberto);
      if (valorBaixa > saldoAnterior + 0.01) {
        throw new Error('Valor da baixa excede o saldo aberto.');
      }
      const saldoAberto = dinheiro(Math.max(0, saldoAnterior - valorBaixa));
      const status = saldoAberto <= 0.01 ? 'baixado' : 'parcial';
      const contas = contasDaBaixa(titulo.tipo, contaBanco);

      const baixaResult = await client.query(
        `INSERT INTO contabil_titulo_baixa
          (empresa_id, titulo_id, extrato_movimento_id, chave_idempotencia,
           valor_principal, valor_movimentado, data_baixa, lancamento_id)
         VALUES ($1, $2, $3, $4, $5, $5, $6::date, $7)
         ON CONFLICT (empresa_id, chave_idempotencia)
           WHERE chave_idempotencia IS NOT NULL
         DO NOTHING
         RETURNING *`,
        [
          id,
          tituloNumero,
          extratoMovimentoId ? Number(extratoMovimentoId) : null,
          String(chaveIdempotencia),
          valorBaixa,
          data,
          lancamentoId,
        ],
      );

      if (!baixaResult.rowCount) {
        const concorrente = await client.query(
          `SELECT * FROM contabil_titulo_baixa
           WHERE empresa_id = $1 AND chave_idempotencia = $2`,
          [id, String(chaveIdempotencia)],
        );
        if (transacaoPropria) await client.query('COMMIT');
        return {
          idempotente: true,
          baixa: concorrente.rows[0],
          contas,
        };
      }

      const atualizado = await client.query(
        `UPDATE contabil_titulo
         SET valor_aberto = $3, status = $4, atualizado_em = NOW()
         WHERE empresa_id = $1 AND id = $2
         RETURNING *`,
        [id, tituloNumero, saldoAberto, status],
      );
      if (transacaoPropria) await client.query('COMMIT');
      return {
        idempotente: false,
        baixa: baixaResult.rows[0],
        titulo: atualizado.rows[0],
        tipoBaixa: status === 'baixado' ? 'total' : 'parcial',
        contas,
      };
    } catch (error) {
      if (transacaoPropria) {
        try {
          await client.query('ROLLBACK');
        } catch {
          // Preserva o erro original.
        }
      }
      throw error;
    } finally {
      if (transacaoPropria) client.release();
    }
  }

  return {
    sincronizarTituloNota,
    cancelarPorOrigem,
    listarTitulos,
    aging,
    sugerirMatchOfx,
    aplicarBaixa,
  };
}

const service = criarSubledgerService();

module.exports = {
  ...service,
  criarSubledgerService,
  tituloDeNota,
  montarAging,
};
