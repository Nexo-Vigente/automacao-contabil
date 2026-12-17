const TOLERANCIA = 0.01;

function numero(valor) {
  const n = Number(valor || 0);
  return Number.isFinite(n) ? n : 0;
}

function check(codigo, titulo, ok, detalhe, dados = {}) {
  return {
    codigo,
    titulo,
    ok: Boolean(ok),
    bloqueante: !ok,
    detalhe,
    ...dados,
  };
}

function avaliarGatesMensais(diagnostico = {}) {
  const partidas = diagnostico.partidas || {};
  const ofx = diagnostico.ofx || {};
  const titulos = diagnostico.titulos || {};
  const estoque = diagnostico.estoque || {};
  const obrigacoes = diagnostico.obrigacoes || diagnostico.tributosFolha || {};
  const imobilizado = diagnostico.imobilizado || {};
  const equacao = diagnostico.equacaoPatrimonial || diagnostico.equacao || {};

  const diferencaPartidas = Math.abs(numero(partidas.totalDebitos) - numero(partidas.totalCreditos));
  const partidasInvalidas = numero(partidas.desbalanceadas) + numero(partidas.invalidas);
  const ofxPendentes = numero(ofx.pendentes) + numero(ofx.sugeridos) + numero(ofx.semLancamento);
  const titulosInconsistentes = numero(titulos.baixasSemTitulo)
    + numero(titulos.saldoNegativo)
    + numero(titulos.baixasExcedentes);
  const estoquePendencias = numero(estoque.movimentosSemCusto)
    + numero(estoque.estoquesNegativos)
    + numero(estoque.cmvPendente);
  const obrigacoesPendentes = numero(obrigacoes.provisoesSemObrigacao)
    + numero(obrigacoes.baixasEmDespesa)
    + numero(obrigacoes.pagamentosSemProvisao);
  const imobilizadoPendencias = numero(imobilizado.ativosSemVidaUtil)
    + numero(imobilizado.ativosSemResidual)
    + numero(imobilizado.depreciacoesPendentes)
    + numero(imobilizado.depreciacaoExcedente);
  const diferencaEquacao = Math.abs(
    numero(equacao.diferenca)
      || (numero(equacao.ativo) - numero(equacao.passivo) - numero(equacao.patrimonioLiquido)
        - numero(equacao.resultado)),
  );

  const gates = [
    check(
      'PARTIDAS_BALANCEADAS',
      'Partidas dobradas',
      partidasInvalidas === 0 && diferencaPartidas <= TOLERANCIA,
      partidasInvalidas
        ? `${partidasInvalidas} lançamento(s) com partidas inválidas.`
        : `Diferença entre débitos e créditos: ${diferencaPartidas.toFixed(2)}.`,
    ),
    check(
      'OFX_CONCLUIDO',
      'OFX classificado e lançado',
      ofxPendentes === 0,
      `${ofxPendentes} movimento(s) pendente(s), sugerido(s) ou sem lançamento.`,
    ),
    check(
      'TITULOS_CONSISTENTES',
      'Títulos e baixas',
      titulosInconsistentes === 0,
      `${titulosInconsistentes} inconsistência(s) em títulos/baixas.`,
      { abertos: numero(titulos.abertos) },
    ),
    check(
      'ESTOQUE_CMV_CONCLUIDO',
      'Estoque e CMV',
      estoquePendencias === 0,
      `${estoquePendencias} pendência(s) de custo, saldo ou CMV.`,
    ),
    check(
      'TRIBUTOS_FOLHA_CONCILIADOS',
      'Tributos e folha',
      obrigacoesPendentes === 0,
      `${obrigacoesPendentes} obrigação(ões) sem provisão/baixa correta.`,
    ),
    check(
      'IMOBILIZADO_DEPRECIADO',
      'Imobilizado e depreciação',
      imobilizadoPendencias === 0,
      `${imobilizadoPendencias} pendência(s) cadastral(is) ou de depreciação.`,
    ),
    check(
      'EQUACAO_PATRIMONIAL',
      'Equação patrimonial',
      diferencaEquacao <= TOLERANCIA,
      `Diferença patrimonial: ${diferencaEquacao.toFixed(2)}.`,
    ),
  ];
  const bloqueios = gates.filter((gate) => gate.bloqueante);
  return {
    podeFechar: bloqueios.length === 0,
    gates,
    bloqueios,
    quantidadeBloqueios: bloqueios.length,
  };
}

module.exports = {
  TOLERANCIA,
  avaliarGatesMensais,
};
