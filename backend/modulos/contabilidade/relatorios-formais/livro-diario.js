const {
  paraCentavos,
  deCentavos,
  formatarMoeda,
  formatarData,
  escaparHtml,
  documentoHtml,
} = require('./base');

function chaveCronologica(lancamento, indice) {
  const data = String(lancamento.data || '');
  const lote = Number(lancamento.lote ?? lancamento.numeroLote ?? lancamento.id);
  return { data, lote: Number.isFinite(lote) ? lote : indice, indice };
}

function normalizarPartida(partida) {
  const debito = paraCentavos(partida.debito);
  const credito = paraCentavos(partida.credito);
  if (debito < 0 || credito < 0 || (debito > 0 && credito > 0) || (debito === 0 && credito === 0)) {
    throw new Error('Partida inválida: informe somente débito ou crédito, com valor positivo.');
  }
  return {
    contaId: partida.contaId ?? partida.conta_id ?? null,
    contaCodigo: String(partida.contaCodigo ?? partida.codigo ?? ''),
    contaDescricao: String(partida.contaDescricao ?? partida.descricao ?? ''),
    debito: deCentavos(debito),
    credito: deCentavos(credito),
  };
}

function montarDadosLivroDiario({ empresa = {}, periodo = '', lancamentos = [] } = {}) {
  if (!Array.isArray(lancamentos)) throw new TypeError('Lançamentos devem ser uma lista.');

  const ordenados = lancamentos
    .map((lancamento, indice) => ({ lancamento, ordem: chaveCronologica(lancamento, indice) }))
    .sort((a, b) => a.ordem.data.localeCompare(b.ordem.data)
      || a.ordem.lote - b.ordem.lote
      || a.ordem.indice - b.ordem.indice);

  let totalDebito = 0;
  let totalCredito = 0;
  const lotes = ordenados.map(({ lancamento }, indice) => {
    const partidas = (lancamento.partidas || []).map(normalizarPartida);
    if (partidas.length < 2) {
      throw new Error(`Lote ${lancamento.lote || lancamento.id || indice + 1} exige ao menos duas partidas.`);
    }
    const debitoLote = partidas.reduce((total, partida) => total + paraCentavos(partida.debito), 0);
    const creditoLote = partidas.reduce((total, partida) => total + paraCentavos(partida.credito), 0);
    if (debitoLote !== creditoLote) {
      throw new Error(`Lote ${lancamento.lote || lancamento.id || indice + 1} desbalanceado: débito diferente de crédito.`);
    }
    totalDebito += debitoLote;
    totalCredito += creditoLote;
    return {
      lote: lancamento.lote ?? lancamento.numeroLote ?? lancamento.id ?? indice + 1,
      data: lancamento.data,
      historico: String(lancamento.historico || ''),
      documento: String(lancamento.documento || ''),
      origem: String(lancamento.origem || ''),
      partidas,
      totais: {
        debito: deCentavos(debitoLote),
        credito: deCentavos(creditoLote),
      },
    };
  });

  return {
    tipo: 'livro_diario',
    empresa,
    periodo,
    lotes,
    totais: {
      lotes: lotes.length,
      partidas: lotes.reduce((total, lote) => total + lote.partidas.length, 0),
      debito: deCentavos(totalDebito),
      credito: deCentavos(totalCredito),
      balanceado: totalDebito === totalCredito,
    },
  };
}

function gerarLivroDiarioHtml(entrada = {}, opcoes = {}) {
  const dados = entrada.tipo === 'livro_diario' ? entrada : montarDadosLivroDiario(entrada);
  const linhas = dados.lotes.map((lote) => {
    const cabecalho = `<tr class="grupo"><td colspan="4">Lote ${escaparHtml(lote.lote)} · ${formatarData(lote.data)}
      ${lote.documento ? ` · Documento ${escaparHtml(lote.documento)}` : ''}
      <br>${escaparHtml(lote.historico || 'Sem histórico')}</td></tr>`;
    const partidas = lote.partidas.map((partida) => `<tr>
      <td>${escaparHtml(partida.contaCodigo)}</td>
      <td>${escaparHtml(partida.contaDescricao)}</td>
      <td class="num">${partida.debito ? formatarMoeda(partida.debito) : '—'}</td>
      <td class="num">${partida.credito ? formatarMoeda(partida.credito) : '—'}</td>
    </tr>`).join('');
    const total = `<tr class="subtotal"><td></td><td>Total do lote</td>
      <td class="num">${formatarMoeda(lote.totais.debito)}</td>
      <td class="num">${formatarMoeda(lote.totais.credito)}</td></tr>`;
    return cabecalho + partidas + total;
  }).join('');
  const corpo = `<table>
    <colgroup><col style="width:18%"><col style="width:48%"><col style="width:17%"><col style="width:17%"></colgroup>
    <thead><tr><th>Conta</th><th>Histórico / partida</th><th class="num">Débito</th><th class="num">Crédito</th></tr></thead>
    <tbody>${linhas || '<tr><td colspan="4">Sem lançamentos no período.</td></tr>'}</tbody>
    <tfoot><tr class="total"><td></td><td>Total geral</td><td class="num">${formatarMoeda(dados.totais.debito)}</td>
      <td class="num">${formatarMoeda(dados.totais.credito)}</td></tr></tfoot>
  </table>`;
  return documentoHtml({
    titulo: 'LIVRO DIÁRIO',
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
  montarDadosLivroDiario,
  gerarLivroDiarioHtml,
};
