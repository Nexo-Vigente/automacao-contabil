/**
 * Lançamentos contábeis — partidas dobradas.
 */
const { pool } = require('../../config/database');
const crypto = require('crypto');
const {
  assertEmpresa,
  competenciaFromDate,
  round2,
} = require('./contabilidade.helpers');
const { dataIso } = require('./data-contabil');
const planoContasService = require('./plano-contas.service');
const { SPED_REF } = require('./sped-referencial.constants');

const REFERENCIAIS_PAGAVEIS = new Set([
  SPED_REF.FORNECEDORES,
  SPED_REF.TRIBUTOS_FEDERAIS,
  SPED_REF.TRIBUTOS_ESTADUAIS,
  SPED_REF.TRIBUTOS_MUNICIPAIS,
  SPED_REF.DAS_RECOLHER,
  SPED_REF.SALARIOS_PAGAR,
  SPED_REF.DECIMO_PAGAR,
  SPED_REF.FERIAS_PAGAR,
  SPED_REF.RESCISAO_PAGAR,
  SPED_REF.PROLABORE_PAGAR,
  SPED_REF.INSS_RECOLHER,
  SPED_REF.FGTS_RECOLHER,
]);

const ORIGENS_SEM_BAIXA_MANUAL = /^(faturamento|notas_entrada|extrato|baixa_|estorno|saldo_abertura|encerramento_anual|reversao_encerramento_anual|cmv_estoque|depreciacao_imobilizado|nota_mercadoria)/;

function shapeLancamentoResumo(row, partidas = []) {
  const deb = partidas.find((p) => p.debito > 0);
  const cred = partidas.find((p) => p.credito > 0);
  const creditosPagaveis = ORIGENS_SEM_BAIXA_MANUAL.test(String(row.origem || ''))
    ? []
    : partidas.filter((p) => p.credito > 0 && REFERENCIAIS_PAGAVEIS.has(p.referencialCodigo));
  return {
    id: row.id,
    data: row.data,
    historico: row.historico,
    descricaoSimples: row.descricao_simples || null,
    documento: row.documento,
    origem: row.origem,
    origemId: row.origem_id,
    competencia: row.competencia,
    status: row.status,
    valor: deb ? deb.debito : cred?.credito || 0,
    debito: deb ? `${deb.contaCodigo} ${deb.contaDescricao}` : '—',
    credito: cred ? `${cred.contaCodigo} ${cred.contaDescricao}` : '—',
    contaDebitoId: deb?.contaId || null,
    contaCreditoId: cred?.contaId || null,
    partidas,
    pagavel: creditosPagaveis.length > 0,
    valorPagar: round2(creditosPagaveis.reduce((s, p) => s + p.credito, 0)),
    pago: Boolean(row.baixa_id),
    baixaId: row.baixa_id ? Number(row.baixa_id) : null,
    dataPagamento: row.data_pagamento || null,
  };
}

function shapePartida(row) {
  return {
    id: row.id,
    contaId: row.conta_id,
    contaCodigo: row.codigo,
    contaDescricao: row.descricao,
    referencialCodigo: row.referencial_codigo || null,
    debito: Number(row.debito || 0),
    credito: Number(row.credito || 0),
  };
}

function validarPartidas(partidas) {
  if (!Array.isArray(partidas) || partidas.length < 2) {
    throw new Error('Lançamento exige ao menos 2 partidas (débito e crédito).');
  }
  let totalD = 0;
  let totalC = 0;
  for (const p of partidas) {
    const d = round2(p.debito || 0);
    const c = round2(p.credito || 0);
    if (d < 0 || c < 0) throw new Error('Valores negativos não permitidos nas partidas.');
    if (d > 0 && c > 0) throw new Error('Partida não pode ter débito e crédito simultâneos.');
    if (d === 0 && c === 0) throw new Error('Partida zerada não permitida.');
    totalD += d;
    totalC += c;
  }
  if (round2(totalD) !== round2(totalC)) {
    throw new Error(`Partidas desbalanceadas: débito ${totalD} ≠ crédito ${totalC}.`);
  }
  return { totalD, totalC };
}

async function registrarLoteAuditavel(client, lancamento, {
  userId,
  partidas,
  tipo = 'integracao',
  loteRevertidoId = null,
  motivo = null,
} = {}) {
  const versaoResult = await client.query(
    `SELECT COALESCE(MAX(versao), 0)::int + 1 AS versao
     FROM lancamento
     WHERE empresa_id = $1 AND origem = $2
       AND (($3::text IS NULL AND origem_id IS NULL) OR origem_id = $3)
       AND id <> $4`,
    [lancamento.empresa_id, lancamento.origem, lancamento.origem_id, lancamento.id]
  );
  const versao = Number(versaoResult.rows[0]?.versao || 1);
  const conteudo = {
    data: dataIso(lancamento.data),
    historico: lancamento.historico,
    documento: lancamento.documento || null,
    origem: lancamento.origem,
    origemId: lancamento.origem_id,
    partidas: (partidas || []).map((p) => ({
      contaId: Number(p.contaId ?? p.conta_id),
      debito: round2(p.debito || 0),
      credito: round2(p.credito || 0),
    })),
  };
  const hash = crypto.createHash('sha256').update(JSON.stringify(conteudo)).digest('hex');
  const periodo = await client.query(
    `SELECT id FROM periodo_contabil
     WHERE empresa_id = $1 AND ano = $2 AND mes = $3`,
    [
      lancamento.empresa_id,
      Number(String(lancamento.competencia).slice(0, 4)),
      Number(String(lancamento.competencia).slice(4, 6)),
    ]
  );
  // A versão descreve a evolução da origem, mas não é uma identidade global:
  // bases antigas podem conter um lote órfão ou uma versão legada que já use
  // o mesmo código. O id imutável do lançamento torna cada lote inequívoco
  // sem perder a leitura humana origem/origemId/versão.
  const codigoBase = `${lancamento.origem}-${lancamento.origem_id || lancamento.id}-v${versao}-l${lancamento.id}`;
  const sufixoUnico = `-l${lancamento.id}-${hash.slice(0, 16)}`;
  const codigo = codigoBase.length <= 80
    ? codigoBase
    : `${codigoBase.slice(0, Math.max(0, 80 - sufixoUnico.length))}${sufixoUnico}`;
  const lote = await client.query(
    `INSERT INTO contabil_lote
      (empresa_id, periodo_id, codigo, tipo, descricao, status, lote_revertido_id,
       hash_conteudo, postado_por, criado_por, postado_em)
     VALUES ($1, $2, $3, $4, $5, 'postado', $6, $7, $8, $8, NOW())
     RETURNING *`,
    [
      lancamento.empresa_id,
      periodo.rows[0]?.id || null,
      codigo,
      tipo,
      String(motivo || lancamento.historico).slice(0, 500),
      loteRevertidoId,
      hash,
      userId || null,
    ]
  );
  await client.query(
    `UPDATE lancamento
     SET lote_id = $1, versao = $2, status = 'postado', postado_em = NOW(),
         motivo_status = $3, atualizado_em = NOW()
     WHERE id = $4`,
    [lote.rows[0].id, versao, motivo, lancamento.id]
  );
  await client.query(
    `INSERT INTO contabil_evento
      (lote_id, empresa_id, lancamento_id, sequencia, tipo, descricao,
       dados_depois, hash_evento, usuario_id)
     VALUES ($1, $2, $3, 1, $4, $5, $6::jsonb, $7, $8)`,
    [
      lote.rows[0].id,
      lancamento.empresa_id,
      lancamento.id,
      tipo === 'reversao' ? 'reversao' : 'postagem',
      String(motivo || lancamento.historico).slice(0, 500),
      JSON.stringify(conteudo),
      hash,
      userId || null,
    ]
  );
  return { ...lancamento, lote_id: lote.rows[0].id, versao, status: 'postado' };
}

async function buscarPartidas(lancamentoId, client = pool) {
  const r = await client.query(
    `SELECT lp.*, epc.codigo, epc.descricao, epc.referencial_codigo
     FROM lancamento_partida lp
     JOIN empresa_plano_conta epc ON epc.id = lp.conta_id
     WHERE lp.lancamento_id = $1
     ORDER BY lp.id`,
    [lancamentoId]
  );
  return r.rows.map(shapePartida);
}

async function assertPeriodoAberto(empresaId, competencia, client = pool) {
  if (!competencia || String(competencia).length < 6) return;
  const ano = Number(String(competencia).slice(0, 4));
  const mes = Number(String(competencia).slice(4, 6));
  const r = await client.query(
    `SELECT status FROM periodo_contabil WHERE empresa_id = $1 AND ano = $2 AND mes = $3`,
    [empresaId, ano, mes]
  );
  if (r.rows[0]?.status === 'fechado') {
    throw new Error('Período contábil fechado — não é possível alterar lançamentos.');
  }
}

async function buscarPorId(empresaId, lancamentoId, client = pool) {
  const r = await client.query(
    `SELECT * FROM lancamento WHERE empresa_id = $1 AND id = $2`,
    [empresaId, lancamentoId]
  );
  return r.rows[0] || null;
}

async function listar(userId, empresaId, { ano, mes, q, limite = 200 } = {}) {
  const empresa = await assertEmpresa(userId, empresaId);
  if (!empresa) return null;

  let sql = `SELECT l.*,
    baixa.id AS baixa_id,
    baixa.data AS data_pagamento
    FROM lancamento l
    LEFT JOIN LATERAL (
      SELECT b.id, b.data
      FROM lancamento b
      WHERE b.empresa_id = l.empresa_id
        AND b.origem = 'baixa_lancamento'
        AND b.origem_id::text = l.id::text
        AND b.status <> 'estornado'
      ORDER BY b.id DESC LIMIT 1
    ) baixa ON true
    WHERE l.empresa_id = $1`;
  const params = [empresaId];
  if (ano && mes && mes !== 'todos') {
    const comp = `${ano}${String(mes).padStart(2, '0')}`;
    params.push(comp);
    sql += ` AND l.competencia = $${params.length}`;
  } else if (ano && mes === 'todos') {
    params.push(`${ano}%`);
    sql += ` AND l.competencia LIKE $${params.length}`;
    if (limite < 500) limite = 500;
  }
  const busca = String(q || '').trim();
  if (busca) {
    params.push(`%${busca}%`);
    const p = `$${params.length}`;
    sql += ` AND (
      l.historico ILIKE ${p}
      OR COALESCE(l.descricao_simples, '') ILIKE ${p}
      OR COALESCE(l.documento, '') ILIKE ${p}
      OR EXISTS (
        SELECT 1 FROM lancamento_partida lp
        JOIN empresa_plano_conta epc ON epc.id = lp.conta_id
        WHERE lp.lancamento_id = l.id
          AND (epc.descricao ILIKE ${p} OR epc.codigo ILIKE ${p})
      )
    )`;
  }
  sql += ` ORDER BY l.data DESC, l.id DESC LIMIT $${params.length + 1}`;
  params.push(limite);

  const r = await pool.query(sql, params);
  const out = [];
  for (const row of r.rows) {
    const partidas = await buscarPartidas(row.id);
    out.push(shapeLancamentoResumo(row, partidas));
  }
  return out;
}

async function ultimos(userId, empresaId, limite = 10) {
  return listar(userId, empresaId, { limite });
}

async function criar(userId, empresaId, dados) {
  const empresa = await assertEmpresa(userId, empresaId);
  if (!empresa) return null;
  await planoContasService.inicializarPlanoEmpresa(empresaId);

  const { data, historico, documento, partidas, origem = 'manual', origemId = null } = dados;
  if (!data || !historico) throw new Error('Data e histórico são obrigatórios.');
  validarPartidas(partidas);

  const competencia = competenciaFromDate(data);
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await assertPeriodoAberto(empresaId, competencia, client);
    const ins = await client.query(
      `INSERT INTO lancamento
        (empresa_id, data, historico, documento, origem, origem_id, competencia, status, criado_por)
       VALUES ($1, $2, $3, $4, $5, $6, $7, 'postado', $8)
       RETURNING *`,
      [empresaId, data, historico, documento || null, origem, origemId, competencia, userId]
    );
    let lanc = ins.rows[0];
    for (const p of partidas) {
      await client.query(
        `INSERT INTO lancamento_partida (lancamento_id, conta_id, debito, credito)
         VALUES ($1, $2, $3, $4)`,
        [lanc.id, p.contaId, round2(p.debito || 0), round2(p.credito || 0)]
      );
    }
    lanc = await registrarLoteAuditavel(client, lanc, {
      userId,
      partidas,
      tipo: origem === 'manual' ? 'manual' : 'integracao',
    });
    await client.query('COMMIT');
    const partidasSalvas = await buscarPartidas(lanc.id);
    return shapeLancamentoResumo(lanc, partidasSalvas);
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}

async function existeOrigem(client, empresaId, origem, origemId) {
  const db = client || pool;
  const r = await db.query(
    `SELECT id FROM lancamento
     WHERE empresa_id = $1 AND origem = $2 AND origem_id = $3
       AND status <> 'estornado'
     LIMIT 1`,
    [empresaId, origem, origemId]
  );
  return r.rowCount > 0;
}

async function criarEstornoNoClient(client, {
  empresaId,
  userId,
  lancamento,
  motivo,
}) {
  const justificativa = String(motivo || '').trim();
  if (!justificativa) throw new Error('O motivo do estorno é obrigatório.');
  if (lancamento.status === 'estornado') throw new Error('Lançamento já estornado.');
  await assertPeriodoAberto(empresaId, lancamento.competencia, client);

  const partidasOriginais = await client.query(
    `SELECT conta_id, debito, credito
     FROM lancamento_partida
     WHERE lancamento_id = $1
     ORDER BY id`,
    [lancamento.id]
  );
  const estornoResult = await client.query(
    `INSERT INTO lancamento
      (empresa_id, data, historico, documento, origem, origem_id, competencia, status, criado_por)
     VALUES ($1, $2, $3, $4, 'estorno', $5, $6, 'postado', $7)
     RETURNING *`,
    [
      empresaId,
      lancamento.data,
      `Estorno: ${lancamento.historico} — ${justificativa}`.slice(0, 500),
      lancamento.documento || null,
      lancamento.id,
      lancamento.competencia,
      userId,
    ]
  );
  const partidasEstorno = partidasOriginais.rows.map((p) => ({
    contaId: p.conta_id,
    debito: round2(p.credito),
    credito: round2(p.debito),
  }));
  for (const p of partidasEstorno) {
    await client.query(
      `INSERT INTO lancamento_partida (lancamento_id, conta_id, debito, credito)
       VALUES ($1, $2, $3, $4)`,
      [estornoResult.rows[0].id, p.contaId, p.debito, p.credito]
    );
  }
  const estorno = await registrarLoteAuditavel(client, estornoResult.rows[0], {
    userId,
    partidas: partidasEstorno,
    tipo: 'reversao',
    loteRevertidoId: lancamento.lote_id || null,
    motivo: justificativa,
  });
  await client.query(
    `UPDATE lancamento
     SET status = 'estornado', motivo_status = $3, atualizado_em = NOW()
     WHERE id = $1 AND empresa_id = $2`,
    [lancamento.id, empresaId, justificativa]
  );
  if (lancamento.lote_id) {
    await client.query(
      `UPDATE contabil_lote
       SET status = 'estornado', estornado_por = $2, estornado_em = NOW(), atualizado_em = NOW()
       WHERE id = $1`,
      [lancamento.lote_id, userId || null]
    );
    await client.query(
      `INSERT INTO contabil_evento
        (lote_id, empresa_id, lancamento_id, sequencia, tipo, descricao, usuario_id)
       SELECT $1, $2, $3, COALESCE(MAX(sequencia), 0) + 1, 'estorno', $4, $5
       FROM contabil_evento WHERE lote_id = $1`,
      [lancamento.lote_id, empresaId, lancamento.id, justificativa, userId || null]
    );
  }
  return estorno;
}

async function criarIntegracao(client, {
  empresaId,
  userId,
  data,
  historico,
  documento,
  origem,
  origemId,
  partidas,
  tipoLote = null,
}) {
  validarPartidas(partidas);
  const competencia = competenciaFromDate(data);
  await assertPeriodoAberto(empresaId, competencia, client);
  const ins = await client.query(
    `INSERT INTO lancamento
      (empresa_id, data, historico, documento, origem, origem_id, competencia, status, criado_por)
     VALUES ($1, $2, $3, $4, $5, $6, $7, 'postado', $8)
     RETURNING *`,
    [empresaId, data, historico, documento || null, origem, origemId, competencia, userId]
  );
  let lanc = ins.rows[0];
  for (const p of partidas) {
    await client.query(
      `INSERT INTO lancamento_partida (lancamento_id, conta_id, debito, credito)
       VALUES ($1, $2, $3, $4)`,
      [lanc.id, p.contaId, round2(p.debito || 0), round2(p.credito || 0)]
    );
  }
  lanc = await registrarLoteAuditavel(client, lanc, {
    userId,
    partidas,
    tipo: tipoLote || (origem === 'manual' ? 'manual' : 'integracao'),
  });
  return lanc;
}

async function sincronizarIntegracao(client, {
  empresaId,
  userId,
  data,
  historico,
  documento,
  origem,
  origemId,
  partidas,
  tipoLote = null,
}) {
  validarPartidas(partidas);
  const competencia = competenciaFromDate(data);
  await assertPeriodoAberto(empresaId, competencia, client);
  // O FOR UPDATE abaixo não serializa duas criações simultâneas quando ainda
  // não existe linha. A trava por identidade cobre também esse primeiro uso e
  // mantém a garantia no serviço, independentemente do botão que o chamou.
  // Os chamadores de integração já trabalham em transação; o lock é liberado
  // automaticamente no COMMIT/ROLLBACK.
  await client.query(
    'SELECT pg_advisory_xact_lock($1::integer, hashtext($2))',
    [empresaId, `ctb-origem-${origem}-${origemId}`]
  );
  const existente = await client.query(
    `SELECT * FROM lancamento
     WHERE empresa_id = $1 AND origem = $2 AND origem_id = $3
       AND status <> 'estornado'
     ORDER BY id DESC
     LIMIT 1
     FOR UPDATE`,
    [empresaId, origem, origemId]
  );
  if (!existente.rowCount) {
    const lancamento = await criarIntegracao(client, {
      empresaId,
      userId,
      data,
      historico,
      documento,
      origem,
      origemId,
      partidas,
      tipoLote,
    });
    return { lancamento, criado: true, atualizado: false };
  }

  const lanc = existente.rows[0];
  await assertPeriodoAberto(empresaId, lanc.competencia, client);
  const atuais = await client.query(
    `SELECT conta_id, debito, credito
     FROM lancamento_partida
     WHERE lancamento_id = $1
     ORDER BY conta_id, debito, credito`,
    [lanc.id]
  );
  const serializar = (lista) => JSON.stringify(
    lista.map((p) => ({
      contaId: Number(p.contaId ?? p.conta_id),
      debito: round2(p.debito || 0),
      credito: round2(p.credito || 0),
    })).sort((a, b) => a.contaId - b.contaId || a.debito - b.debito || a.credito - b.credito)
  );
  const semMudanca = dataIso(lanc.data) === dataIso(data)
    && lanc.historico === historico
    && String(lanc.documento || '') === String(documento || '')
    && lanc.competencia === competencia
    && serializar(atuais.rows) === serializar(partidas);
  if (semMudanca) {
    return { lancamento: lanc, criado: false, atualizado: false };
  }
  await criarEstornoNoClient(client, {
    empresaId,
    userId,
    lancamento: lanc,
    motivo: `Substituição automática da origem ${origem}/${origemId}`,
  });
  const substituto = await criarIntegracao(client, {
    empresaId,
    userId,
    data,
    historico,
    documento,
    origem,
    origemId,
    partidas,
    tipoLote,
  });
  // Uma revalidação pode corrigir apenas a conta da provisão depois de ela já
  // ter sido paga. A baixa continua sendo o mesmo fato financeiro; transfere
  // o vínculo para a nova versão para não voltar a oferecer "Pagar" nem gerar
  // pagamento duplicado.
  await client.query(
    `UPDATE lancamento
     SET origem_id = $1, atualizado_em = NOW()
     WHERE empresa_id = $2 AND origem = 'baixa_lancamento'
       AND origem_id::text = $3 AND status <> 'estornado'`,
    [substituto.id, empresaId, String(lanc.id)]
  );
  return { lancamento: substituto, criado: false, atualizado: true, substituidoId: lanc.id };
}

async function removerIntegracao(client, empresaId, origem, origemId, userId = null) {
  const existente = await client.query(
    `SELECT id, competencia FROM lancamento
     WHERE empresa_id = $1 AND origem = $2 AND origem_id = $3
       AND status <> 'estornado'
     ORDER BY id DESC
     LIMIT 1
     FOR UPDATE`,
    [empresaId, origem, origemId]
  );
  if (!existente.rowCount) return false;
  const lancamento = await buscarPorId(empresaId, existente.rows[0].id, client);
  await criarEstornoNoClient(client, {
    empresaId,
    userId,
    lancamento,
    motivo: `Cancelamento da origem ${origem}/${origemId}`,
  });
  return true;
}

async function criarDeExtrato(client, {
  empresaId,
  userId,
  movimento,
  contaDebitoId,
  contaCreditoId,
  historico,
  descricaoSimples,
}) {
  const valor = round2(movimento.valor);
  const partidas = [
    { contaId: contaDebitoId, debito: valor, credito: 0 },
    { contaId: contaCreditoId, debito: 0, credito: valor },
  ];

  validarPartidas(partidas);
  const competencia = competenciaFromDate(movimento.data);
  await assertPeriodoAberto(empresaId, competencia, client);
  const ins = await client.query(
    `INSERT INTO lancamento
      (empresa_id, data, historico, descricao_simples, origem, origem_id, competencia, status, criado_por)
     VALUES ($1, $2, $3, $4, 'extrato', $5, $6, 'postado', $7)
     RETURNING *`,
    [
      empresaId,
      movimento.data,
      historico || movimento.descricao,
      descricaoSimples || movimento.descricao_simples || null,
      movimento.id,
      competencia,
      userId,
    ]
  );
  let lanc = ins.rows[0];
  for (const p of partidas) {
    await client.query(
      `INSERT INTO lancamento_partida (lancamento_id, conta_id, debito, credito)
       VALUES ($1, $2, $3, $4)`,
      [lanc.id, p.contaId, p.debito, p.credito]
    );
  }
  lanc = await registrarLoteAuditavel(client, lanc, {
    userId,
    partidas,
    tipo: 'baixa',
  });
  return lanc;
}

async function atualizar(userId, empresaId, lancamentoId, dados) {
  const empresa = await assertEmpresa(userId, empresaId);
  if (!empresa) return null;

  const existente = await buscarPorId(empresaId, lancamentoId);
  if (!existente) throw new Error('Lançamento não encontrado.');

  const data = dados.data || existente.data;
  const historico = String(dados.historico ?? existente.historico).trim();
  const documento = dados.documento !== undefined ? dados.documento : existente.documento;
  if (!historico) throw new Error('Histórico é obrigatório.');

  const partidas = dados.partidas;
  if (!partidas) throw new Error('Partidas são obrigatórias para atualizar o lançamento.');
  validarPartidas(partidas);

  const competenciaNova = competenciaFromDate(data);
  await assertPeriodoAberto(empresaId, existente.competencia);
  if (competenciaNova !== existente.competencia) {
    await assertPeriodoAberto(empresaId, competenciaNova);
  }

  const valor = round2(partidas.find((p) => p.debito > 0)?.debito || 0);
  const debId = partidas.find((p) => p.debito > 0)?.contaId;
  const credId = partidas.find((p) => p.credito > 0)?.contaId;

  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await criarEstornoNoClient(client, {
      empresaId,
      userId,
      lancamento: existente,
      motivo: String(dados.motivo || 'Substituição manual revisada'),
    });
    const substituto = await criarIntegracao(client, {
      empresaId,
      userId,
      data,
      historico,
      documento,
      origem: existente.origem,
      origemId: existente.origem_id,
      partidas,
    });
    if (existente.origem === 'extrato' && existente.origem_id) {
      await client.query(
        `UPDATE extrato_movimento
         SET data = $1, valor = $2, descricao = $3, conta_debito_id = $4, conta_credito_id = $5,
             lancamento_id = $6
         WHERE id = $7 AND empresa_id = $8`,
        [data, valor, historico, debId, credId, substituto.id, existente.origem_id, empresaId]
      );
    }
    await client.query('COMMIT');
    const row = await buscarPorId(empresaId, substituto.id);
    const partidasSalvas = await buscarPartidas(substituto.id);
    return shapeLancamentoResumo(row, partidasSalvas);
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}

async function estornar(userId, empresaId, lancamentoId, motivo) {
  const empresa = await assertEmpresa(userId, empresaId);
  if (!empresa) return null;
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const existente = await buscarPorId(empresaId, lancamentoId, client);
    if (!existente) throw new Error('Lançamento não encontrado.');
    const estorno = await criarEstornoNoClient(client, {
      empresaId,
      userId,
      lancamento: existente,
      motivo,
    });
    await client.query('COMMIT');
    const partidas = await buscarPartidas(estorno.id);
    return shapeLancamentoResumo(estorno, partidas);
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}

function creditosPagaveis(lancamento, partidas) {
  if (!lancamento || ORIGENS_SEM_BAIXA_MANUAL.test(String(lancamento.origem || ''))) return [];
  return (partidas || []).filter(
    (p) => Number(p.credito || 0) > 0 && REFERENCIAIS_PAGAVEIS.has(p.referencialCodigo)
  );
}

async function contaCreditoParaBaixa(client, empresaId, { contaBancariaId, origemRecursos } = {}) {
  if (origemRecursos === 'a_conciliar') {
    const conta = await planoContasService.resolveContaPorReferencial(empresaId, SPED_REF.BANCO_MOVIMENTO, {
      slug: 'banco:nao-informado',
      descricao: 'Banco não informado — pagamentos a conciliar',
      client,
    });
    return { contaId: Number(conta.id), origemRecursos: 'a_conciliar' };
  }
  const id = Number(contaBancariaId);
  if (!id) throw new Error('Escolha a conta bancária usada no pagamento.');
  const r = await client.query(
    `SELECT cb.*, epc.id AS conta_plano_confirmada
     FROM conta_bancaria cb
     LEFT JOIN empresa_plano_conta epc
       ON epc.id = cb.conta_plano_id AND epc.empresa_id = cb.empresa_id AND epc.ativo = true
     WHERE cb.id = $1 AND cb.empresa_id = $2 AND cb.ativo = true`,
    [id, empresaId]
  );
  const conta = r.rows[0];
  if (!conta) throw new Error('Conta bancária não pertence a esta empresa ou está inativa.');
  if (!conta.conta_plano_confirmada) {
    const plano = await planoContasService.ensureContaBanco(empresaId, {
      bancoCodigo: conta.banco_codigo,
      bancoNome: conta.banco_nome,
      numero: conta.numero,
      agencia: conta.agencia,
    }, client);
    await client.query('UPDATE conta_bancaria SET conta_plano_id = $1 WHERE id = $2', [plano.id, id]);
    return { contaId: Number(plano.id), origemRecursos: 'banco' };
  }
  return { contaId: Number(conta.conta_plano_confirmada), origemRecursos: 'banco' };
}

async function baixarLancamentoNoClient(client, {
  userId, empresaId, lancamentoId, data, contaCreditoId, origemRecursos,
}) {
  const existente = await buscarPorId(empresaId, lancamentoId, client);
  if (!existente || existente.status === 'estornado') throw new Error('Lançamento a pagar não encontrado.');
  const jaPago = await existeOrigem(client, empresaId, 'baixa_lancamento', lancamentoId);
  if (jaPago) return { ignorado: true, motivo: 'Lançamento já estava pago.' };
  const partidas = await buscarPartidas(lancamentoId, client);
  const obrigacoes = creditosPagaveis(existente, partidas);
  if (!obrigacoes.length) throw new Error('Este lançamento não possui obrigação elegível para baixa.');
  const total = round2(obrigacoes.reduce((s, p) => s + Number(p.credito || 0), 0));
  const partidasBaixa = obrigacoes.map((p) => ({
    contaId: Number(p.contaId),
    debito: round2(p.credito),
    credito: 0,
  }));
  partidasBaixa.push({ contaId: contaCreditoId, debito: 0, credito: total });
  const baixa = await criarIntegracao(client, {
    empresaId,
    userId,
    data,
    historico: `${origemRecursos === 'a_conciliar' ? 'Pagamento confirmado — origem bancária a conciliar' : 'Pagamento'} — ${existente.historico}`.slice(0, 500),
    documento: existente.documento || `BAIXA-${lancamentoId}`,
    origem: 'baixa_lancamento',
    origemId: lancamentoId,
    partidas: partidasBaixa,
    tipoLote: 'baixa',
  });
  return { criado: true, lancamentoId, baixaId: baixa.id, valor: total };
}

/**
 * Substitui a conta bancária provisória de uma baixa pelo banco comprovado no
 * OFX. O casamento é deliberadamente estrito: uma única baixa ativa, mesma
 * empresa, data e valor. Se houver zero ou mais de uma candidata, não adivinha.
 *
 * Retorna null quando o movimento deve seguir o fluxo normal do extrato.
 */
async function conciliarBaixaProvisoriaComExtrato(client, {
  userId, empresaId, movimento, contaBancoId,
}) {
  if (!movimento || movimento.tipo !== 'D' || !Number(contaBancoId)) return null;
  const valor = round2(Math.abs(Number(movimento.valor || 0)));
  const data = dataIso(movimento.data);
  if (!valor || !data) return null;

  const candidatas = await client.query(
    `SELECT b.*
     FROM lancamento b
     JOIN lancamento_partida credito
       ON credito.lancamento_id = b.id AND credito.credito > 0
     JOIN empresa_plano_conta conta_provisoria
       ON conta_provisoria.id = credito.conta_id
      AND conta_provisoria.empresa_id = b.empresa_id
      AND conta_provisoria.slug = 'banco:nao-informado'
     WHERE b.empresa_id = $1
       AND b.origem = 'baixa_lancamento'
       AND b.status <> 'estornado'
       AND b.data = $2::date
       AND ABS(credito.credito - $3::numeric) <= 0.005
       AND NOT EXISTS (
         SELECT 1 FROM extrato_movimento em
         WHERE em.empresa_id = b.empresa_id AND em.lancamento_id = b.id
       )
     ORDER BY b.id
     FOR UPDATE OF b`,
    [empresaId, data, valor]
  );
  if (candidatas.rowCount !== 1) return null;

  const baixa = candidatas.rows[0];
  const partidasAtuais = await buscarPartidas(baixa.id, client);
  const partidas = partidasAtuais.map((p) => ({
    contaId: p.credito > 0 ? Number(contaBancoId) : Number(p.contaId),
    debito: round2(p.debito),
    credito: round2(p.credito),
  }));
  const sincronizada = await sincronizarIntegracao(client, {
    empresaId,
    userId,
    data,
    historico: baixa.historico.replace('Pagamento confirmado — origem bancária a conciliar', 'Pagamento conciliado por OFX'),
    documento: baixa.documento,
    origem: baixa.origem,
    origemId: baixa.origem_id,
    partidas,
    tipoLote: 'baixa',
  });
  const baixaId = Number(sincronizada.lancamento.id);
  await client.query(
    `UPDATE extrato_movimento
     SET status = 'conciliado', lancamento_id = $1,
         conta_debito_id = $2, conta_credito_id = $3,
         classificacao_origem = 'conciliacao_baixa',
         classificacao_faixa = 'no_razao',
         documentacao_status = 'informado'
     WHERE id = $4 AND empresa_id = $5 AND lancamento_id IS NULL`,
    [baixaId, partidas.find((p) => p.debito > 0)?.contaId || null, contaBancoId, movimento.id, empresaId]
  );
  return {
    conciliado: true,
    baixaAnteriorId: Number(baixa.id),
    baixaId,
    valor,
  };
}

async function pagar(userId, empresaId, lancamentoId, { data, contaBancariaId, origemRecursos } = {}) {
  const empresa = await assertEmpresa(userId, empresaId);
  if (!empresa) return null;
  const dataPagamento = dataIso(data);
  if (!dataPagamento) throw new Error('Informe uma data de pagamento válida.');
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const destino = await contaCreditoParaBaixa(client, empresaId, { contaBancariaId, origemRecursos });
    const resultado = await baixarLancamentoNoClient(client, {
      userId,
      empresaId,
      lancamentoId,
      data: dataPagamento,
      contaCreditoId: destino.contaId,
      origemRecursos: destino.origemRecursos,
    });
    await client.query('COMMIT');
    return resultado;
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}

async function pagarTodos(userId, empresaId, {
  ano, mes, data, contaBancariaId, origemRecursos,
} = {}) {
  const empresa = await assertEmpresa(userId, empresaId);
  if (!empresa) return null;
  const dataPagamento = dataIso(data);
  if (!dataPagamento) throw new Error('Informe uma data de pagamento válida.');
  const anoN = Number(ano);
  const mesN = Number(mes);
  if (!anoN || mesN < 1 || mesN > 12) throw new Error('Competência inválida para pagamento em lote.');
  const competencia = `${anoN}${String(mesN).padStart(2, '0')}`;
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const destino = await contaCreditoParaBaixa(client, empresaId, { contaBancariaId, origemRecursos });
    const resultado = await baixarTodosNoClient(client, {
      userId,
      empresaId,
      competencia,
      data: dataPagamento,
      contaCreditoId: destino.contaId,
      origemRecursos: destino.origemRecursos,
    });
    await client.query('COMMIT');
    return resultado;
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}

async function baixarTodosNoClient(client, {
  userId, empresaId, competencia, data, contaCreditoId, origemRecursos,
}) {
  const candidatos = await client.query(
      `SELECT l.id
       FROM lancamento l
       WHERE l.empresa_id = $1 AND l.competencia = $2 AND l.status <> 'estornado'
         AND l.origem !~ $3
         AND NOT EXISTS (
           SELECT 1 FROM lancamento b
           WHERE b.empresa_id = l.empresa_id AND b.origem = 'baixa_lancamento'
             AND b.origem_id::text = l.id::text AND b.status <> 'estornado'
         )
         AND EXISTS (
           SELECT 1 FROM lancamento_partida lp
           JOIN empresa_plano_conta epc ON epc.id = lp.conta_id
           WHERE lp.lancamento_id = l.id AND lp.credito > 0
             AND epc.referencial_codigo = ANY($4::text[])
         )
       ORDER BY l.data, l.id
       FOR UPDATE OF l`,
    [empresaId, competencia, ORIGENS_SEM_BAIXA_MANUAL.source, Array.from(REFERENCIAIS_PAGAVEIS)]
  );
  const resultados = [];
  for (const row of candidatos.rows) {
    resultados.push(await baixarLancamentoNoClient(client, {
      userId,
      empresaId,
      lancamentoId: Number(row.id),
      data,
      contaCreditoId,
      origemRecursos,
    }));
  }
  return {
    competencia,
    pagos: resultados.filter((r) => r.criado).length,
    ignorados: resultados.filter((r) => r.ignorado).length,
    valor: round2(resultados.reduce((s, r) => s + Number(r.valor || 0), 0)),
    resultados,
  };
}

module.exports = {
  listar,
  ultimos,
  criar,
  atualizar,
  estornar,
  pagar,
  pagarTodos,
  buscarPorId,
  existeOrigem,
  criarIntegracao,
  sincronizarIntegracao,
  removerIntegracao,
  criarDeExtrato,
  validarPartidas,
  buscarPartidas,
  assertPeriodoAberto,
  creditosPagaveis,
  REFERENCIAIS_PAGAVEIS,
  contaCreditoParaBaixa,
  baixarLancamentoNoClient,
  baixarTodosNoClient,
  conciliarBaixaProvisoriaComExtrato,
};
