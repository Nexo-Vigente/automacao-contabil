const {
  paraCentavos,
  deCentavos,
  formatarMoeda,
  escaparHtml,
  documentoHtml,
} = require('./base');

function montarDadosDmpl({
  empresa = {},
  periodo = '',
  colunas = [],
  movimentos = [],
  modelo = 'dmpl',
} = {}) {
  if (!Array.isArray(colunas) || !colunas.length) {
    throw new Error('DMPL/DLPA exige ao menos uma coluna do Patrimônio Líquido.');
  }
  if (!Array.isArray(movimentos)) throw new TypeError('Movimentos do PL devem ser uma lista.');

  const ids = new Set();
  const colunasNormalizadas = colunas.map((coluna) => {
    const id = String(coluna.id || coluna.codigo || '').trim();
    if (!id || ids.has(id)) throw new Error(`Coluna do PL inválida ou duplicada: ${id || 'sem identificador'}.`);
    ids.add(id);
    return {
      id,
      descricao: String(coluna.descricao || coluna.nome || id),
      saldoInicial: deCentavos(paraCentavos(coluna.saldoInicial)),
      saldoFinalInformado: coluna.saldoFinal == null ? null : deCentavos(paraCentavos(coluna.saldoFinal)),
    };
  });

  const movimentosNormalizados = movimentos.map((movimento) => {
    const valoresEntrada = movimento.valores || movimento.colunas || {};
    for (const id of Object.keys(valoresEntrada)) {
      if (!ids.has(id)) throw new Error(`Movimento informa coluna desconhecida do PL: ${id}.`);
    }
    const valores = {};
    let total = 0;
    for (const coluna of colunasNormalizadas) {
      const centavos = paraCentavos(valoresEntrada[coluna.id]);
      valores[coluna.id] = deCentavos(centavos);
      total += centavos;
    }
    return {
      descricao: String(movimento.descricao || movimento.nome || 'Movimento do período'),
      valores,
      total: deCentavos(total),
    };
  });

  const saldosFinais = {};
  let totalInicial = 0;
  let totalMovimentos = 0;
  let totalFinal = 0;
  let rollforwardValido = true;
  for (const coluna of colunasNormalizadas) {
    const inicial = paraCentavos(coluna.saldoInicial);
    const movimento = movimentosNormalizados.reduce(
      (total, item) => total + paraCentavos(item.valores[coluna.id]),
      0,
    );
    const final = inicial + movimento;
    if (coluna.saldoFinalInformado != null && final !== paraCentavos(coluna.saldoFinalInformado)) {
      rollforwardValido = false;
    }
    saldosFinais[coluna.id] = deCentavos(final);
    coluna.movimentos = deCentavos(movimento);
    coluna.saldoFinal = deCentavos(final);
    coluna.reconciliado = coluna.saldoFinalInformado == null
      || final === paraCentavos(coluna.saldoFinalInformado);
    totalInicial += inicial;
    totalMovimentos += movimento;
    totalFinal += final;
  }

  return {
    tipo: modelo === 'dlpa' ? 'dlpa' : 'dmpl',
    empresa,
    periodo,
    colunas: colunasNormalizadas,
    movimentos: movimentosNormalizados,
    saldosFinais,
    totais: {
      saldoInicial: deCentavos(totalInicial),
      movimentos: deCentavos(totalMovimentos),
      saldoFinal: deCentavos(totalFinal),
      rollforwardValido,
    },
  };
}

function montarDadosDlpa(entrada = {}) {
  return montarDadosDmpl({ ...entrada, modelo: 'dlpa' });
}

function gerarDmplDlpaHtml(entrada = {}, opcoes = {}) {
  const dados = entrada.tipo === 'dmpl' || entrada.tipo === 'dlpa'
    ? entrada
    : montarDadosDmpl(entrada);
  const cabecalhos = dados.colunas.map((coluna) => `<th class="num">${escaparHtml(coluna.descricao)}</th>`).join('');
  const saldoInicial = dados.colunas.map((coluna) => `<td class="num">${formatarMoeda(coluna.saldoInicial)}</td>`).join('');
  const movimentos = dados.movimentos.map((movimento) => `<tr><td>${escaparHtml(movimento.descricao)}</td>
    ${dados.colunas.map((coluna) => `<td class="num">${formatarMoeda(movimento.valores[coluna.id])}</td>`).join('')}
    <td class="num">${formatarMoeda(movimento.total)}</td></tr>`).join('');
  const saldoFinal = dados.colunas.map((coluna) => `<td class="num">${formatarMoeda(coluna.saldoFinal)}</td>`).join('');
  const corpo = `<table>
    <thead><tr><th>Movimentação</th>${cabecalhos}<th class="num">Total PL</th></tr></thead>
    <tbody><tr class="grupo"><td>Saldos iniciais</td>${saldoInicial}<td class="num">${formatarMoeda(dados.totais.saldoInicial)}</td></tr>
      ${movimentos || `<tr><td colspan="${dados.colunas.length + 2}">Sem movimentos no período.</td></tr>`}
      <tr class="total"><td>Saldos finais</td>${saldoFinal}<td class="num">${formatarMoeda(dados.totais.saldoFinal)}</td></tr>
    </tbody></table>
    ${dados.totais.rollforwardValido
    ? '<div class="ok">Saldos finais reconciliados com saldos iniciais e movimentos do período.</div>'
    : '<div class="aviso">Há saldo final informado que não reconcilia com os movimentos do período.</div>'}`;
  return documentoHtml({
    titulo: dados.tipo === 'dlpa'
      ? 'DEMONSTRAÇÃO DE LUCROS OU PREJUÍZOS ACUMULADOS'
      : 'DEMONSTRAÇÃO DAS MUTAÇÕES DO PATRIMÔNIO LÍQUIDO',
    empresa: dados.empresa,
    periodo: dados.periodo,
    marca: opcoes.marca,
    emitidoEm: opcoes.emitidoEm,
    situacao: opcoes.situacao,
    assinaturas: opcoes.assinaturas,
    orientacao: dados.colunas.length > 3 ? 'landscape' : 'portrait',
    corpo,
  });
}

function gerarDmplHtml(entrada = {}, opcoes = {}) {
  const dados = entrada.tipo === 'dmpl' ? entrada : montarDadosDmpl(entrada);
  return gerarDmplDlpaHtml(dados, opcoes);
}

function gerarDlpaHtml(entrada = {}, opcoes = {}) {
  const dados = entrada.tipo === 'dlpa' ? entrada : montarDadosDlpa(entrada);
  return gerarDmplDlpaHtml(dados, opcoes);
}

module.exports = {
  montarDadosDmpl,
  montarDadosDlpa,
  gerarDmplHtml,
  gerarDlpaHtml,
  gerarDmplDlpaHtml,
};
