/**
 * Contas a pagar do escritório.
 *
 * Uma despesa gera um título por vencimento (único, mensal ou parcelado). O título
 * não é gravado enquanto está em aberto; a baixa ou o cancelamento grava uma linha
 * em `financeiro_pagamentos`. Reabrir apaga essa linha. Mesmo contrato do contas a
 * receber: chave estável `despesa:<id>:<AAAA-MM>`.
 */
const { pool } = require('../../config/database');

const CATEGORIAS = ['empresa', 'tributo', 'parcelamento', 'cartao', 'pessoal', 'outro'];

function erro(status, mensagem) {
  const err = new Error(mensagem);
  err.status = status;
  return err;
}

function isoDate(value) {
  if (!value) return null;
  if (value instanceof Date) {
    return `${value.getFullYear()}-${String(value.getMonth() + 1).padStart(2, '0')}-${String(value.getDate()).padStart(2, '0')}`;
  }
  const s = String(value).slice(0, 10);
  return /^\d{4}-\d{2}-\d{2}$/.test(s) ? s : null;
}

function hojeIso() {
  return isoDate(new Date());
}

function ultimoDia(ano, mes0) {
  return new Date(Date.UTC(ano, mes0 + 1, 0)).getUTCDate();
}

/** Vencimento do mês `deslocamento` a partir do primeiro vencimento. */
function vencimentoDoMes(primeiro, deslocamento, diaDefinido) {
  const [ano, mes, dia] = primeiro.split('-').map(Number);
  const base = new Date(Date.UTC(ano, mes - 1 + deslocamento, 1));
  const a = base.getUTCFullYear();
  const m0 = base.getUTCMonth();
  const ultimo = ultimoDia(a, m0);
  const d = diaDefinido ? Math.min(dia, ultimo) : ultimo;
  return `${a}-${String(m0 + 1).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
}

function mesesEntre(inicioIso, fimIso) {
  const [a1, m1] = inicioIso.split('-').map(Number);
  const [a2, m2] = fimIso.split('-').map(Number);
  return (a2 - a1) * 12 + (m2 - m1);
}

function normalizarPeriodo(inicio, fim) {
  const ini = isoDate(inicio);
  const end = isoDate(fim);
  if (!ini || !end || ini > end) throw erro(400, 'Período inválido.');
  if (mesesEntre(ini, end) > 36) throw erro(400, 'Período máximo de 36 meses.');
  return { inicio: ini, fim: end };
}

/** Títulos que a despesa gera dentro do período (sem considerar baixas). */
function ocorrencias(despesa, periodo) {
  const primeiro = isoDate(despesa.primeiro_vencimento);
  const diaDefinido = despesa.dia_definido !== false;
  const lista = [];
  const total = despesa.recorrente ? Math.max(0, mesesEntre(primeiro, periodo.fim)) : 0;
  for (let k = 0; k <= total; k += 1) {
    const parcela = despesa.parcela_inicial == null ? null : Number(despesa.parcela_inicial) + k;
    if (parcela != null && despesa.parcela_final != null && parcela > Number(despesa.parcela_final)) break;
    const vencimento = vencimentoDoMes(primeiro, k, diaDefinido);
    if (vencimento < periodo.inicio || vencimento > periodo.fim) continue;
    lista.push({ vencimento, parcela, chave: `despesa:${despesa.id}:${vencimento.slice(0, 7)}` });
  }
  return lista;
}

function montarTitulo(despesa, oc, baixa) {
  return {
    chave: oc.chave,
    despesaId: Number(despesa.id),
    descricao: despesa.descricao,
    categoria: despesa.categoria,
    observacao: despesa.observacao || '',
    recorrente: despesa.recorrente,
    vencimento: oc.vencimento,
    diaDefinido: despesa.dia_definido !== false,
    parcela: oc.parcela,
    totalParcelas: despesa.total_parcelas == null ? null : Number(despesa.total_parcelas),
    valor: Number(baixa?.valor ?? despesa.valor),
    status: baixa?.status || 'aberto',
    pagoEm: isoDate(baixa?.pago_em),
    valorPago: baixa?.valor_pago == null ? null : Number(baixa.valor_pago),
  };
}

async function listar({ inicio, fim } = {}) {
  const periodo = normalizarPeriodo(inicio, fim);
  const despesas = (await pool.query(
    'SELECT * FROM financeiro_despesas WHERE ativo = TRUE ORDER BY primeiro_vencimento, id'
  )).rows;
  const baixas = (await pool.query(
    'SELECT * FROM financeiro_pagamentos WHERE vencimento BETWEEN $1 AND $2',
    [periodo.inicio, periodo.fim]
  )).rows;
  const porChave = new Map(baixas.map((b) => [b.chave, b]));

  const titulos = [];
  for (const d of despesas) {
    for (const oc of ocorrencias(d, periodo)) titulos.push(montarTitulo(d, oc, porChave.get(oc.chave)));
  }
  titulos.sort((a, b) => a.vencimento.localeCompare(b.vencimento) || a.descricao.localeCompare(b.descricao));

  const hoje = hojeIso();
  const kpis = titulos.reduce((acc, t) => {
    if (t.status === 'pago') acc.pago += t.valorPago ?? t.valor;
    if (t.status === 'aberto') {
      acc.emAberto += t.valor;
      if (t.vencimento < hoje) acc.vencido += t.valor;
    }
    return acc;
  }, { emAberto: 0, vencido: 0, pago: 0, quantidade: titulos.length });

  return {
    periodo,
    kpis,
    titulos,
    despesas: despesas.map((d) => ({
      id: Number(d.id),
      descricao: d.descricao,
      categoria: d.categoria,
      valor: Number(d.valor),
      recorrente: d.recorrente,
      primeiroVencimento: isoDate(d.primeiro_vencimento),
      diaDefinido: d.dia_definido !== false,
      parcelaInicial: d.parcela_inicial == null ? null : Number(d.parcela_inicial),
      parcelaFinal: d.parcela_final == null ? null : Number(d.parcela_final),
      totalParcelas: d.total_parcelas == null ? null : Number(d.total_parcelas),
      observacao: d.observacao || '',
    })),
  };
}

function validarDespesa(body = {}) {
  const descricao = String(body.descricao || '').trim();
  if (!descricao || descricao.length > 160) throw erro(400, 'Informe a descrição (até 160 caracteres).');
  const categoria = CATEGORIAS.includes(body.categoria) ? body.categoria : null;
  if (!categoria) throw erro(400, 'Categoria inválida.');
  const valor = Number(body.valor);
  if (!Number.isFinite(valor) || valor <= 0 || valor > 10_000_000) throw erro(400, 'Valor inválido.');
  const primeiro = isoDate(body.primeiroVencimento);
  if (!primeiro) throw erro(400, 'Informe o primeiro vencimento.');
  const recorrente = body.recorrente !== false;
  const inteiroOuNulo = (v, nome) => {
    if (v == null || v === '') return null;
    const n = Number(v);
    if (!Number.isInteger(n) || n < 1 || n > 999) throw erro(400, `${nome} inválida.`);
    return n;
  };
  const parcelaInicial = recorrente ? inteiroOuNulo(body.parcelaInicial, 'Parcela inicial') : null;
  const totalParcelas = recorrente ? inteiroOuNulo(body.totalParcelas, 'Quantidade de parcelas') : null;
  let parcelaFinal = recorrente ? inteiroOuNulo(body.parcelaFinal, 'Parcela final') : null;
  if (totalParcelas != null && parcelaInicial == null) throw erro(400, 'Informe a parcela do primeiro vencimento.');
  if (totalParcelas != null && parcelaFinal == null) parcelaFinal = totalParcelas;
  if (parcelaFinal != null && parcelaInicial != null && parcelaFinal < parcelaInicial) {
    throw erro(400, 'A parcela final não pode ser menor que a inicial.');
  }
  const observacao = String(body.observacao || '').trim().slice(0, 300) || null;
  return {
    descricao,
    categoria,
    valor: Math.round(valor * 100) / 100,
    recorrente,
    primeiro,
    diaDefinido: body.diaDefinido !== false,
    parcelaInicial,
    parcelaFinal,
    totalParcelas,
    observacao,
  };
}

async function criar(body) {
  const d = validarDespesa(body);
  const r = await pool.query(
    `INSERT INTO financeiro_despesas
       (descricao, categoria, valor, recorrente, primeiro_vencimento, dia_definido,
        parcela_inicial, parcela_final, total_parcelas, observacao)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)
     RETURNING id`,
    [d.descricao, d.categoria, d.valor, d.recorrente, d.primeiro, d.diaDefinido,
      d.parcelaInicial, d.parcelaFinal, d.totalParcelas, d.observacao]
  );
  return { id: Number(r.rows[0].id) };
}

async function atualizar(id, body) {
  const d = validarDespesa(body);
  const r = await pool.query(
    `UPDATE financeiro_despesas
        SET descricao=$2, categoria=$3, valor=$4, recorrente=$5, primeiro_vencimento=$6,
            dia_definido=$7, parcela_inicial=$8, parcela_final=$9, total_parcelas=$10,
            observacao=$11, atualizado_em=NOW()
      WHERE id=$1 AND ativo = TRUE
      RETURNING id`,
    [Number(id), d.descricao, d.categoria, d.valor, d.recorrente, d.primeiro, d.diaDefinido,
      d.parcelaInicial, d.parcelaFinal, d.totalParcelas, d.observacao]
  );
  if (!r.rows[0]) throw erro(404, 'Conta não encontrada.');
  return { id: Number(r.rows[0].id) };
}

async function excluir(id) {
  const r = await pool.query('DELETE FROM financeiro_despesas WHERE id = $1 RETURNING id', [Number(id)]);
  if (!r.rows[0]) throw erro(404, 'Conta não encontrada.');
  return { id: Number(r.rows[0].id) };
}

async function atualizarStatus(chave, body = {}) {
  const status = ['aberto', 'pago', 'cancelado'].includes(body.status) ? body.status : null;
  if (!status) throw erro(400, 'Status inválido.');
  const m = /^despesa:(\d+):(\d{4}-\d{2})$/.exec(String(chave));
  if (!m) throw erro(400, 'Título inválido.');
  const despesa = (await pool.query(
    'SELECT * FROM financeiro_despesas WHERE id = $1 AND ativo = TRUE', [Number(m[1])]
  )).rows[0];
  if (!despesa) throw erro(404, 'Conta não encontrada.');
  const mes = m[2];
  const [ano, mm] = mes.split('-').map(Number);
  const periodo = { inicio: `${mes}-01`, fim: `${mes}-${String(ultimoDia(ano, mm - 1)).padStart(2, '0')}` };
  const oc = ocorrencias(despesa, periodo).find((o) => o.chave === chave);
  if (!oc) throw erro(404, 'Esta conta não vence neste mês.');

  if (status === 'aberto') {
    await pool.query('DELETE FROM financeiro_pagamentos WHERE chave = $1', [chave]);
    return { chave, status };
  }
  const pagoEm = status === 'pago' ? (isoDate(body.pagoEm) || hojeIso()) : null;
  const valorPago = status === 'pago'
    ? Math.round(Number(body.valorPago || despesa.valor) * 100) / 100
    : null;
  if (status === 'pago' && (!Number.isFinite(valorPago) || valorPago <= 0)) throw erro(400, 'Valor pago inválido.');
  await pool.query(
    `INSERT INTO financeiro_pagamentos (despesa_id, chave, vencimento, valor, status, pago_em, valor_pago)
     VALUES ($1,$2,$3,$4,$5,$6,$7)
     ON CONFLICT (chave) DO UPDATE SET status=EXCLUDED.status, pago_em=EXCLUDED.pago_em,
       valor_pago=EXCLUDED.valor_pago, atualizado_em=NOW()`,
    [despesa.id, chave, oc.vencimento, despesa.valor, status, pagoEm, valorPago]
  );
  return { chave, status, pagoEm, valorPago };
}

// A seleção pode incluir atrasados. Nunca substituir uma baixa ou cancelamento concorrente.
async function baixarLote(body) {
  const { categoria, itens } = body || {};
  if (!CATEGORIAS.includes(categoria) || !Array.isArray(itens) || !itens.length) {
    throw erro(400, 'Selecione contas de um grupo.');
  }
  const chaves = new Set();
  const ids = itens.map((item) => {
    const m = /^despesa:([1-9]\d*):(\d{4}-(?:0[1-9]|1[0-2]))$/.exec(item?.chave);
    if (!m || typeof item.chave !== 'string' || !Number.isSafeInteger(Number(m[1])) || chaves.has(item.chave)
      || isoDate(item.vencimento) !== item.vencimento || !item.vencimento?.startsWith(m[2])
      || !Number.isFinite(item.valor) || item.valor <= 0) {
      throw erro(400, 'Seleção inválida ou repetida.');
    }
    chaves.add(item.chave);
    return Number(m[1]);
  });
  const conflito = () => erro(409, 'Uma conta mudou. Atualize a lista e confira a seleção.');
  const db = await pool.connect();
  try {
    await db.query('BEGIN');
    const { rows } = await db.query(
      'SELECT * FROM financeiro_despesas WHERE ativo AND categoria=$1 AND id=ANY($2::bigint[]) ORDER BY id FOR UPDATE',
      [categoria, ids]
    );
    const despesas = new Map(rows.map((d) => [Number(d.id), d]));
    const pagoEm = hojeIso();
    for (const [i, item] of itens.entries()) {
      const d = despesas.get(ids[i]);
      const periodo = { inicio: item.vencimento, fim: item.vencimento };
      if (!d || Number(d.valor) !== item.valor || d.descricao !== item.descricao
        || ocorrencias(d, periodo)[0]?.chave !== item.chave) throw conflito();
    }
    const result = await db.query(
      `INSERT INTO financeiro_pagamentos (despesa_id, chave, vencimento, valor, status, pago_em, valor_pago)
       SELECT d.id, i.chave, i.vencimento, d.valor, 'pago', $4, d.valor
         FROM unnest($1::bigint[], $2::text[], $3::date[]) AS i(id, chave, vencimento)
         JOIN financeiro_despesas d ON d.id = i.id
       ON CONFLICT (chave) DO NOTHING`,
      [ids, itens.map((t) => t.chave), itens.map((t) => t.vencimento), pagoEm]
    );
    if (result.rowCount !== itens.length) throw conflito();
    await db.query('COMMIT');
    return { quantidade: itens.length, pagoEm };
  } catch (err) {
    await db.query('ROLLBACK');
    throw err;
  } finally {
    db.release();
  }
}

module.exports = {
  baixarLote,
  CATEGORIAS,
  listar,
  criar,
  atualizar,
  excluir,
  atualizarStatus,
  // exportados para teste
  _ocorrencias: ocorrencias,
  _vencimentoDoMes: vencimentoDoMes,
  _validarDespesa: validarDespesa,
};
