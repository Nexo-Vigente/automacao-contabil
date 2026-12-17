const TIPOS = Object.freeze(['tributo', 'folha']);

function dinheiro(valor) {
  const numero = Number(valor);
  if (!Number.isFinite(numero) || numero <= 0) throw new Error('Valor da obrigação deve ser positivo.');
  return Math.round((numero + Number.EPSILON) * 100) / 100;
}

function exigirTipo(tipo) {
  const normalizado = String(tipo || '').trim().toLowerCase();
  if (!TIPOS.includes(normalizado)) throw new Error('Tipo deve ser tributo ou folha.');
  return normalizado;
}

function exigirConta(contaId, nome) {
  if (!contaId) throw new Error(`Conta de ${nome} é obrigatória.`);
  return contaId;
}

function baseObrigacao(dados = {}) {
  const tipo = exigirTipo(dados.tipo);
  const valor = dinheiro(dados.valor);
  const competencia = String(dados.competencia || '');
  if (!/^\d{6}$/.test(competencia) || Number(competencia.slice(4)) > 12) {
    throw new Error('Competência inválida.');
  }
  const identidade = String(
    dados.chaveIdempotencia
      ?? dados.origemId
      ?? dados.origem_id
      ?? `${tipo}:${competencia}`,
  ).trim();
  if (!identidade) throw new Error('Identidade da obrigação é obrigatória.');
  return { tipo, valor, competencia, identidade };
}

/** Reconhece a despesa uma única vez, contra a obrigação a pagar. */
function prepararProvisaoObrigacao(dados = {}) {
  const base = baseObrigacao(dados);
  const contaDespesaId = exigirConta(dados.contaDespesaId, 'despesa');
  const contaObrigacaoId = exigirConta(dados.contaObrigacaoId, 'obrigação');
  return {
    data: dados.data || `${base.competencia.slice(0, 4)}-${base.competencia.slice(4)}-01`,
    competencia: base.competencia,
    historico: dados.historico || `Provisão de ${base.tipo} — ${base.competencia}`,
    documento: dados.documento || `PROV-${base.tipo.toUpperCase()}-${base.competencia}`,
    origem: `provisao_${base.tipo}`,
    origemId: base.identidade,
    chaveIdempotencia: `provisao:${base.identidade}`,
    partidas: [
      { contaId: contaDespesaId, debito: base.valor, credito: 0 },
      { contaId: contaObrigacaoId, debito: 0, credito: base.valor },
    ],
  };
}

/**
 * Liquida o passivo contra banco. A conta de despesa não participa da baixa,
 * impedindo reconhecer novamente a despesa já apropriada na provisão.
 */
function prepararBaixaObrigacao(dados = {}) {
  const base = baseObrigacao(dados);
  const contaObrigacaoId = exigirConta(dados.contaObrigacaoId, 'obrigação');
  const contaBancoId = exigirConta(dados.contaBancoId, 'banco');
  if (dados.contaDespesaId && Number(dados.contaDespesaId) === Number(contaObrigacaoId)) {
    throw new Error('Conta de obrigação não pode ser a conta de despesa.');
  }
  return {
    data: dados.dataBaixa || dados.data || `${base.competencia.slice(0, 4)}-${base.competencia.slice(4)}-01`,
    competencia: base.competencia,
    historico: dados.historicoBaixa || `Baixa de ${base.tipo} provisionado — ${base.competencia}`,
    documento: dados.documento || `BAIXA-${base.tipo.toUpperCase()}-${base.competencia}`,
    origem: `baixa_${base.tipo}`,
    origemId: base.identidade,
    chaveIdempotencia: `baixa:${base.identidade}`,
    reconheceDespesa: false,
    partidas: [
      { contaId: contaObrigacaoId, debito: base.valor, credito: 0 },
      { contaId: contaBancoId, debito: 0, credito: base.valor },
    ],
  };
}

module.exports = {
  TIPOS,
  prepararProvisaoObrigacao,
  prepararBaixaObrigacao,
};
