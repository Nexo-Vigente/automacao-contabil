const { pool } = require('../../../config/database');
const { assertEmpresa } = require('../contabilidade.helpers');
const {
  montarDadosLivroDiario,
  gerarLivroDiarioHtml,
  montarDadosDfcIndireta,
  gerarDfcIndiretaHtml,
  montarDadosDmpl,
  gerarDmplHtml,
} = require('./index');

function periodoDatas(ano, mes = 'todos') {
  const y = Number(ano);
  if (!y) throw new Error('Ano inválido.');
  if (mes === 'todos' || mes == null) {
    return { inicio: `${y}-01-01`, fim: `${y}-12-31`, legenda: String(y) };
  }
  const m = Number(mes);
  if (m < 1 || m > 12) throw new Error('Mês inválido.');
  const fim = new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10);
  return {
    inicio: `${y}-${String(m).padStart(2, '0')}-01`,
    fim,
    legenda: `${String(m).padStart(2, '0')}/${y}`,
  };
}

function nomeEmpresa(empresa) {
  return {
    nome: empresa.razao_social || empresa.nome || empresa.nome_fantasia || 'Empresa',
    cnpj: empresa.cnpj || '',
  };
}

async function opcoesDocumento(empresaId, periodo) {
  const data = new Date(`${periodo.fim}T00:00:00Z`);
  const status = await pool.query(
    `SELECT status FROM periodo_contabil
     WHERE empresa_id = $1 AND ano = $2 AND mes = $3`,
    [empresaId, data.getUTCFullYear(), data.getUTCMonth() + 1]
  );
  return { situacao: status.rows[0]?.status === 'fechado' ? 'fechado' : 'rascunho' };
}

async function livroDiario(userId, empresaId, { ano, mes = 'todos' } = {}) {
  const empresa = await assertEmpresa(userId, empresaId);
  if (!empresa) return null;
  const periodo = periodoDatas(ano, mes);
  const lancamentos = await pool.query(
    `SELECT l.*, COALESCE(l.lote_id, l.id) AS lote
     FROM lancamento l
     WHERE l.empresa_id = $1 AND l.data BETWEEN $2::date AND $3::date
       AND l.status <> 'rascunho'
     ORDER BY l.data, COALESCE(l.lote_id, l.id), l.id`,
    [empresaId, periodo.inicio, periodo.fim]
  );
  const ids = lancamentos.rows.map((row) => row.id);
  const partidas = ids.length
    ? await pool.query(
      `SELECT lp.*, c.codigo, c.descricao
       FROM lancamento_partida lp JOIN empresa_plano_conta c ON c.id = lp.conta_id
       WHERE lp.lancamento_id = ANY($1::int[])
       ORDER BY lp.lancamento_id, lp.id`,
      [ids]
    )
    : { rows: [] };
  const porLancamento = new Map();
  for (const partida of partidas.rows) {
    const lista = porLancamento.get(partida.lancamento_id) || [];
    lista.push(partida);
    porLancamento.set(partida.lancamento_id, lista);
  }
  const dados = montarDadosLivroDiario({
    empresa: nomeEmpresa(empresa),
    periodo: periodo.legenda,
    lancamentos: lancamentos.rows.map((row) => ({
      ...row,
      partidas: porLancamento.get(row.id) || [],
    })),
  });
  return { dados, html: gerarLivroDiarioHtml(dados, await opcoesDocumento(empresaId, periodo)) };
}

async function saldosPorConta(empresaId, dataLimite) {
  const result = await pool.query(
    `SELECT c.id, c.codigo, c.descricao, TRIM(c.tipo) AS tipo,
      COALESCE(SUM(CASE WHEN l.data <= $2::date THEN lp.debito - lp.credito ELSE 0 END), 0) AS saldo
     FROM empresa_plano_conta c
     LEFT JOIN lancamento_partida lp ON lp.conta_id = c.id
     LEFT JOIN lancamento l ON l.id = lp.lancamento_id AND l.empresa_id = c.empresa_id
       AND l.status <> 'rascunho'
     WHERE c.empresa_id = $1
     GROUP BY c.id, c.codigo, c.descricao, c.tipo
     ORDER BY c.codigo`,
    [empresaId, dataLimite]
  );
  return result.rows;
}

async function dfcIndireta(userId, empresaId, { ano, mes = 'todos' } = {}) {
  const empresa = await assertEmpresa(userId, empresaId);
  if (!empresa) return null;
  const periodo = periodoDatas(ano, mes);
  const anterior = new Date(`${periodo.inicio}T00:00:00Z`);
  anterior.setUTCDate(anterior.getUTCDate() - 1);
  const dataAnterior = anterior.toISOString().slice(0, 10);
  const [inicial, final, bancos, resultado, depreciacao] = await Promise.all([
    saldosPorConta(empresaId, dataAnterior),
    saldosPorConta(empresaId, periodo.fim),
    pool.query(
      'SELECT conta_plano_id FROM conta_bancaria WHERE empresa_id = $1 AND ativo = true AND conta_plano_id IS NOT NULL',
      [empresaId]
    ),
    pool.query(
      `SELECT COALESCE(SUM(CASE
         WHEN c.codigo LIKE '3.%' OR TRIM(c.tipo) IN ('R', 'DR') THEN lp.credito - lp.debito
         WHEN c.codigo LIKE '4.%' OR TRIM(c.tipo) = 'D' THEN lp.credito - lp.debito
         ELSE 0 END), 0) AS resultado
       FROM lancamento l JOIN lancamento_partida lp ON lp.lancamento_id = l.id
       JOIN empresa_plano_conta c ON c.id = lp.conta_id
       WHERE l.empresa_id = $1 AND l.data BETWEEN $2::date AND $3::date
         AND l.status <> 'rascunho'`,
      [empresaId, periodo.inicio, periodo.fim]
    ),
    pool.query(
      `SELECT COALESCE(SUM(lp.debito), 0) AS valor
       FROM lancamento l JOIN lancamento_partida lp ON lp.lancamento_id = l.id
       JOIN empresa_plano_conta c ON c.id = lp.conta_id
       WHERE l.empresa_id = $1 AND l.data BETWEEN $2::date AND $3::date
         AND l.origem = 'depreciacao_imobilizado'
         AND (c.codigo LIKE '4.%' OR TRIM(c.tipo) = 'D')`,
      [empresaId, periodo.inicio, periodo.fim]
    ),
  ]);
  const mapaInicial = new Map(inicial.map((row) => [Number(row.id), Number(row.saldo)]));
  const bancoIds = new Set(bancos.rows.map((row) => Number(row.conta_plano_id)));
  const caixaInicial = inicial
    .filter((row) => bancoIds.has(Number(row.id)))
    .reduce((total, row) => total + Number(row.saldo), 0);
  const caixaFinal = final
    .filter((row) => bancoIds.has(Number(row.id)))
    .reduce((total, row) => total + Number(row.saldo), 0);
  const variacoesPatrimoniais = final
    .filter((row) => !bancoIds.has(Number(row.id)))
    .filter((row) => row.codigo.startsWith('1.1.') || row.codigo.startsWith('2.1.'))
    .map((row) => ({
      descricao: `${row.codigo} ${row.descricao}`,
      tipo: row.codigo.startsWith('1.') ? 'ativo' : 'passivo',
      saldoInicial: row.codigo.startsWith('1.')
        ? mapaInicial.get(Number(row.id)) || 0
        : -(mapaInicial.get(Number(row.id)) || 0),
      saldoFinal: row.codigo.startsWith('1.') ? Number(row.saldo) : -Number(row.saldo),
    }));
  const dados = montarDadosDfcIndireta({
    empresa: nomeEmpresa(empresa),
    periodo: periodo.legenda,
    dre: {
      resultadoLiquido: Number(resultado.rows[0].resultado),
      ajustes: [{ descricao: 'Depreciação e amortização', valor: Number(depreciacao.rows[0].valor) }],
    },
    variacoesPatrimoniais,
    investimentos: [],
    financiamentos: [],
    caixaInicial,
    caixaFinal,
  });
  return { dados, html: gerarDfcIndiretaHtml(dados, await opcoesDocumento(empresaId, periodo)) };
}

async function dmpl(userId, empresaId, { ano, mes = 'todos', modelo = 'dmpl' } = {}) {
  const empresa = await assertEmpresa(userId, empresaId);
  if (!empresa) return null;
  const periodo = periodoDatas(ano, mes);
  const anterior = new Date(`${periodo.inicio}T00:00:00Z`);
  anterior.setUTCDate(anterior.getUTCDate() - 1);
  const inicial = await saldosPorConta(empresaId, anterior.toISOString().slice(0, 10));
  const contasPl = inicial.filter((row) => row.codigo.startsWith('2.3.') || row.tipo === 'PL');
  if (!contasPl.length) throw new Error('Plano de contas sem contas analíticas de Patrimônio Líquido.');
  const movimentosResult = await pool.query(
    `SELECT l.historico, c.id AS conta_id, SUM(lp.credito - lp.debito) AS valor
     FROM lancamento l JOIN lancamento_partida lp ON lp.lancamento_id = l.id
     JOIN empresa_plano_conta c ON c.id = lp.conta_id
     WHERE l.empresa_id = $1 AND l.data BETWEEN $2::date AND $3::date
       AND (c.codigo LIKE '2.3.%' OR TRIM(c.tipo) = 'PL')
       AND l.status <> 'rascunho'
     GROUP BY l.historico, c.id ORDER BY MIN(l.data), MIN(l.id)`,
    [empresaId, periodo.inicio, periodo.fim]
  );
  const movimentos = new Map();
  for (const row of movimentosResult.rows) {
    if (!movimentos.has(row.historico)) movimentos.set(row.historico, {});
    movimentos.get(row.historico)[String(row.conta_id)] = Number(row.valor);
  }
  const dados = montarDadosDmpl({
    empresa: nomeEmpresa(empresa),
    periodo: periodo.legenda,
    modelo,
    colunas: contasPl.map((row) => ({
      id: String(row.id),
      descricao: `${row.codigo} ${row.descricao}`,
      saldoInicial: -Number(row.saldo),
    })),
    movimentos: [...movimentos.entries()].map(([descricao, valores]) => ({ descricao, valores })),
  });
  return { dados, html: gerarDmplHtml(dados, await opcoesDocumento(empresaId, periodo)) };
}

async function gerar(userId, empresaId, tipo, periodo) {
  if (tipo === 'diario') return livroDiario(userId, empresaId, periodo);
  if (tipo === 'dfc') return dfcIndireta(userId, empresaId, periodo);
  if (['dmpl', 'dlpa'].includes(tipo)) return dmpl(userId, empresaId, { ...periodo, modelo: tipo });
  throw new Error('Livro/demonstração formal inválido.');
}

module.exports = {
  periodoDatas,
  livroDiario,
  dfcIndireta,
  dmpl,
  gerar,
};
