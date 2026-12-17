function centavos(valor) {
  const numero = Number(valor || 0);
  if (!Number.isFinite(numero)) throw new TypeError('Saldo de conta inválido.');
  return Math.round((numero + Number.EPSILON) * 100);
}

function moeda(valor) {
  return Number(valor || 0) / 100;
}

function contaResultado(conta = {}) {
  const codigo = String(conta.codigo || '');
  return codigo === '3' || codigo.startsWith('3.')
    || codigo === '4' || codigo.startsWith('4.');
}

function saldoLiquidoCentavos(conta = {}) {
  if (conta.saldoDevedor != null || conta.saldoCredor != null) {
    return centavos(conta.saldoDevedor) - centavos(conta.saldoCredor);
  }
  return centavos(conta.debito) - centavos(conta.credito);
}

function validarPartidas(partidas) {
  const debitos = partidas.reduce((total, p) => total + centavos(p.debito), 0);
  const creditos = partidas.reduce((total, p) => total + centavos(p.credito), 0);
  if (debitos !== creditos) throw new Error('Partidas de encerramento desbalanceadas.');
  return true;
}

/**
 * Zera contas 3/4 contra Resultado do Exercício e transfere o lucro/prejuízo
 * desse resultado para o patrimônio líquido.
 */
function prepararEncerramentoAnual({
  empresaId,
  ano,
  contas,
  contaResultadoId,
  contaPatrimonioLiquidoId,
  data,
} = {}) {
  const exercicio = Number(ano);
  if (!Number.isInteger(exercicio) || exercicio < 1900 || exercicio > 9999) {
    throw new Error('Ano do encerramento inválido.');
  }
  if (!contaResultadoId || !contaPatrimonioLiquidoId) {
    throw new Error('Contas de resultado e patrimônio líquido são obrigatórias.');
  }

  const partidasZeramento = [];
  let saldoResultado = 0;
  for (const conta of Array.isArray(contas) ? contas : []) {
    if (!contaResultado(conta) || !conta.id) continue;
    const saldoDevedor = saldoLiquidoCentavos(conta);
    if (saldoDevedor === 0) continue;
    if (saldoDevedor > 0) {
      partidasZeramento.push(
        { contaId: contaResultadoId, debito: moeda(saldoDevedor), credito: 0 },
        { contaId: conta.id, debito: 0, credito: moeda(saldoDevedor) },
      );
      saldoResultado -= saldoDevedor;
    } else {
      const saldoCredor = Math.abs(saldoDevedor);
      partidasZeramento.push(
        { contaId: conta.id, debito: moeda(saldoCredor), credito: 0 },
        { contaId: contaResultadoId, debito: 0, credito: moeda(saldoCredor) },
      );
      saldoResultado += saldoCredor;
    }
  }
  if (!partidasZeramento.length) throw new Error('Não há saldos de contas 3/4 para encerrar.');
  validarPartidas(partidasZeramento);

  const lucro = saldoResultado > 0;
  const valorResultado = Math.abs(saldoResultado);
  const partidasTransferencia = valorResultado === 0
    ? []
    : lucro
    ? [
      { contaId: contaResultadoId, debito: moeda(valorResultado), credito: 0 },
      { contaId: contaPatrimonioLiquidoId, debito: 0, credito: moeda(valorResultado) },
    ]
    : [
      { contaId: contaPatrimonioLiquidoId, debito: moeda(valorResultado), credito: 0 },
      { contaId: contaResultadoId, debito: 0, credito: moeda(valorResultado) },
    ];
  if (partidasTransferencia.length) validarPartidas(partidasTransferencia);

  const chave = `${empresaId ?? 'empresa'}:${exercicio}`;
  const dataEncerramento = data || `${exercicio}-12-31`;
  const lancamentos = [{
    data: dataEncerramento,
    competencia: `${exercicio}12`,
    historico: `Encerramento das contas de resultado — exercício ${exercicio}`,
    documento: `ENC-${exercicio}-01`,
    origem: 'encerramento_anual',
    origemId: `${chave}:zeramento`,
    partidas: partidasZeramento,
  }];
  if (partidasTransferencia.length) {
    lancamentos.push({
      data: dataEncerramento,
      competencia: `${exercicio}12`,
      historico: `Transferência do ${lucro ? 'lucro' : 'prejuízo'} do exercício ao patrimônio líquido — ${exercicio}`,
      documento: `ENC-${exercicio}-02`,
      origem: 'encerramento_anual',
      origemId: `${chave}:pl`,
      partidas: partidasTransferencia,
    });
  }
  return {
    empresaId,
    ano: exercicio,
    resultado: moeda(saldoResultado),
    natureza: valorResultado === 0 ? 'equilibrio' : lucro ? 'lucro' : 'prejuizo',
    chaveIdempotencia: `encerramento:${chave}`,
    lancamentos,
  };
}

function prepararReversaoEncerramento(encerramento, { data, motivo } = {}) {
  if (!encerramento?.lancamentos?.length) throw new Error('Encerramento inválido para reversão.');
  const justificativa = String(motivo || '').trim();
  if (!justificativa) throw new Error('Motivo da reversão é obrigatório.');
  return {
    empresaId: encerramento.empresaId,
    ano: encerramento.ano,
    reversaoDe: encerramento.chaveIdempotencia,
    chaveIdempotencia: `reversao:${encerramento.chaveIdempotencia}`,
    lancamentos: [...encerramento.lancamentos].reverse().map((lancamento, indice) => {
      const partidas = lancamento.partidas.map((partida) => ({
        contaId: partida.contaId,
        debito: partida.credito,
        credito: partida.debito,
      }));
      validarPartidas(partidas);
      return {
        ...lancamento,
        data: data || lancamento.data,
        historico: `Reversão: ${lancamento.historico} — ${justificativa}`,
        documento: `REV-${encerramento.ano}-${String(indice + 1).padStart(2, '0')}`,
        origem: 'reversao_encerramento_anual',
        origemId: `${lancamento.origemId}:reversao`,
        partidas,
      };
    }),
  };
}

module.exports = {
  contaResultado,
  prepararEncerramentoAnual,
  prepararReversaoEncerramento,
  validarPartidas,
};
