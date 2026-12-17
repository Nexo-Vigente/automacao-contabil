const {
  paraCentavos,
  deCentavos,
  formatarMoeda,
  escaparHtml,
  documentoHtml,
} = require('./base');

function itemMonetario(item, valor) {
  return {
    descricao: String(item.descricao || item.nome || 'Item sem descrição'),
    valor: deCentavos(paraCentavos(valor)),
  };
}

function normalizarLista(itens = []) {
  if (!Array.isArray(itens)) throw new TypeError('Os movimentos da DFC devem ser listas.');
  return itens.map((item) => itemMonetario(item, item.valor ?? item.efeitoCaixa));
}

function efeitoVariacaoPatrimonial(item) {
  if (item.efeitoCaixa != null) return paraCentavos(item.efeitoCaixa);
  const variacao = paraCentavos(item.saldoFinal) - paraCentavos(item.saldoInicial);
  const tipo = String(item.tipo || item.natureza || '').toLowerCase();
  if (['ativo', 'ativo_operacional', 'ativo-circulante'].includes(tipo)) return -variacao;
  if (['passivo', 'passivo_operacional', 'passivo-circulante'].includes(tipo)) return variacao;
  throw new Error(`Tipo de variação patrimonial inválido em "${item.descricao || item.nome || 'item'}".`);
}

function somarCentavos(itens) {
  return itens.reduce((total, item) => total + paraCentavos(item.valor), 0);
}

function montarDadosDfcIndireta({
  empresa = {},
  periodo = '',
  dre = {},
  variacoesPatrimoniais = [],
  investimentos = [],
  financiamentos = [],
  caixaInicial = 0,
  caixaFinal = 0,
} = {}) {
  const resultadoLiquido = paraCentavos(
    dre.resultadoLiquido ?? dre.totais?.resultadoLiquido ?? dre.resultado ?? 0,
  );
  const ajustes = normalizarLista(dre.ajustes || dre.ajustesSemEfeitoCaixa || []);
  const variacoes = variacoesPatrimoniais.map((item) => {
    const efeito = efeitoVariacaoPatrimonial(item);
    return {
      descricao: String(item.descricao || item.nome || 'Variação patrimonial'),
      tipo: String(item.tipo || item.natureza || ''),
      saldoInicial: deCentavos(paraCentavos(item.saldoInicial)),
      saldoFinal: deCentavos(paraCentavos(item.saldoFinal)),
      variacao: deCentavos(paraCentavos(item.saldoFinal) - paraCentavos(item.saldoInicial)),
      valor: deCentavos(efeito),
    };
  });
  const itensInvestimento = normalizarLista(investimentos);
  const itensFinanciamento = normalizarLista(financiamentos);

  const operacional = resultadoLiquido + somarCentavos(ajustes) + somarCentavos(variacoes);
  const investimento = somarCentavos(itensInvestimento);
  const financiamento = somarCentavos(itensFinanciamento);
  const variacaoCalculada = operacional + investimento + financiamento;
  const inicial = paraCentavos(caixaInicial);
  const final = paraCentavos(caixaFinal);
  const variacaoCaixa = final - inicial;
  const diferenca = variacaoCalculada - variacaoCaixa;

  return {
    tipo: 'dfc_indireta',
    empresa,
    periodo,
    resultadoLiquido: deCentavos(resultadoLiquido),
    ajustes,
    variacoesPatrimoniais: variacoes,
    investimentos: itensInvestimento,
    financiamentos: itensFinanciamento,
    totais: {
      fluxoOperacional: deCentavos(operacional),
      fluxoInvestimento: deCentavos(investimento),
      fluxoFinanciamento: deCentavos(financiamento),
      variacaoCalculada: deCentavos(variacaoCalculada),
      caixaInicial: deCentavos(inicial),
      caixaFinal: deCentavos(final),
      variacaoCaixa: deCentavos(variacaoCaixa),
      diferencaReconciliacao: deCentavos(diferenca),
      reconciliado: diferenca === 0,
    },
  };
}

function linhasHtml(itens) {
  return itens.map((item) => `<tr><td>${escaparHtml(item.descricao)}</td>
    <td class="num ${item.valor > 0 ? 'positivo' : item.valor < 0 ? 'negativo' : 'neutro'}">${formatarMoeda(item.valor)}</td></tr>`).join('');
}

function gerarDfcIndiretaHtml(entrada = {}, opcoes = {}) {
  const dados = entrada.tipo === 'dfc_indireta' ? entrada : montarDadosDfcIndireta(entrada);
  const status = dados.totais.reconciliado
    ? '<div class="ok">A variação calculada reconcilia com os saldos de caixa e equivalentes.</div>'
    : `<div class="aviso">Diferença de reconciliação: ${formatarMoeda(dados.totais.diferencaReconciliacao)}.</div>`;
  const corpo = `<table>
    <colgroup><col style="width:76%"><col style="width:24%"></colgroup>
    <thead><tr><th>Descrição</th><th class="num">Valor</th></tr></thead><tbody>
      <tr class="grupo"><td>Lucro (prejuízo) líquido do exercício</td><td class="num">${formatarMoeda(dados.resultadoLiquido)}</td></tr>
      ${linhasHtml(dados.ajustes)}
      <tr class="grupo"><td>Variações nos ativos e passivos operacionais</td><td></td></tr>
      ${linhasHtml(dados.variacoesPatrimoniais)}
      <tr class="subtotal"><td>Caixa líquido das atividades operacionais</td><td class="num">${formatarMoeda(dados.totais.fluxoOperacional)}</td></tr>
      <tr class="grupo"><td>Atividades de investimento</td><td></td></tr>
      ${linhasHtml(dados.investimentos)}
      <tr class="subtotal"><td>Caixa líquido das atividades de investimento</td><td class="num">${formatarMoeda(dados.totais.fluxoInvestimento)}</td></tr>
      <tr class="grupo"><td>Atividades de financiamento</td><td></td></tr>
      ${linhasHtml(dados.financiamentos)}
      <tr class="subtotal"><td>Caixa líquido das atividades de financiamento</td><td class="num">${formatarMoeda(dados.totais.fluxoFinanciamento)}</td></tr>
      <tr class="total"><td>Aumento (redução) líquido de caixa e equivalentes</td><td class="num">${formatarMoeda(dados.totais.variacaoCalculada)}</td></tr>
      <tr><td>Caixa e equivalentes no início do exercício</td><td class="num">${formatarMoeda(dados.totais.caixaInicial)}</td></tr>
      <tr><td>Caixa e equivalentes no fim do exercício</td><td class="num">${formatarMoeda(dados.totais.caixaFinal)}</td></tr>
    </tbody></table>${status}`;
  return documentoHtml({
    titulo: 'DEMONSTRAÇÃO DOS FLUXOS DE CAIXA — MÉTODO INDIRETO',
    empresa: dados.empresa,
    periodo: dados.periodo,
    marca: opcoes.marca,
    emitidoEm: opcoes.emitidoEm,
    situacao: opcoes.situacao,
    assinaturas: opcoes.assinaturas,
    orientacao: 'portrait',
    corpo,
  });
}

module.exports = {
  montarDadosDfcIndireta,
  gerarDfcIndiretaHtml,
};
