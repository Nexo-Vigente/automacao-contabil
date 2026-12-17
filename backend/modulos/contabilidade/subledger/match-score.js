/**
 * Motor puro de sugestão OFX × título.
 *
 * O score só ordena candidatos; empate ou baixa parcial continuam sujeitos à
 * confirmação do chamador. Nenhum acesso a banco acontece neste arquivo.
 */
const { SPED_REF } = require('../sped-referencial.constants');
const { diferencaEmDias } = require('../data-contabil');

const TIPO_TITULO = Object.freeze({
  RECEBER: 'receber',
  PAGAR: 'pagar',
});

const TIPO_MOVIMENTO = Object.freeze({
  RECEBIMENTO: 'C',
  PAGAMENTO: 'D',
});

function textoNormalizado(value) {
  return String(value || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

function documentoNormalizado(value) {
  return textoNormalizado(value).replace(/\s+/g, '');
}

function dinheiro(value) {
  const number = Number(value);
  return Number.isFinite(number) ? Math.round(Math.abs(number) * 100) / 100 : 0;
}

function tipoTituloNormalizado(value) {
  const tipo = textoNormalizado(value);
  if (['receber', 'ar', 'cliente', 'emitida'].includes(tipo)) return TIPO_TITULO.RECEBER;
  if (['pagar', 'ap', 'fornecedor', 'tomada'].includes(tipo)) return TIPO_TITULO.PAGAR;
  return null;
}

function tipoMovimentoNormalizado(value) {
  const tipo = textoNormalizado(value);
  if (['c', 'credito', 'credit', 'entrada', 'recebimento'].includes(tipo)) {
    return TIPO_MOVIMENTO.RECEBIMENTO;
  }
  if (['d', 'debito', 'debit', 'saida', 'pagamento'].includes(tipo)) {
    return TIPO_MOVIMENTO.PAGAMENTO;
  }
  return null;
}

function direcaoCompativel(tipoTitulo, tipoMovimento) {
  const titulo = tipoTituloNormalizado(tipoTitulo);
  const movimento = tipoMovimentoNormalizado(tipoMovimento);
  return (titulo === TIPO_TITULO.RECEBER && movimento === TIPO_MOVIMENTO.RECEBIMENTO)
    || (titulo === TIPO_TITULO.PAGAR && movimento === TIPO_MOVIMENTO.PAGAMENTO);
}

function tokens(value) {
  return new Set(textoNormalizado(value).split(' ').filter((token) => token.length >= 2));
}

function similaridadeNome(a, b) {
  const aa = tokens(a);
  const bb = tokens(b);
  if (!aa.size || !bb.size) return 0;
  let intersecao = 0;
  for (const token of aa) {
    if (bb.has(token)) intersecao += 1;
  }
  return intersecao / new Set([...aa, ...bb]).size;
}

const diferencaDias = diferencaEmDias;

function valorDoTitulo(titulo) {
  return dinheiro(
    titulo.saldoAberto
      ?? titulo.saldo_aberto
      ?? titulo.valorAberto
      ?? titulo.valor_aberto
      ?? titulo.valorOriginal
      ?? titulo.valor_original
      ?? titulo.valor,
  );
}

function pontuarMatchOfx(movimento, titulo) {
  const empresaMovimento = Number(movimento.empresaId ?? movimento.empresa_id);
  const empresaTitulo = Number(titulo.empresaId ?? titulo.empresa_id);
  if (!empresaMovimento || empresaMovimento !== empresaTitulo) {
    return { elegivel: false, score: 0, motivo: 'empresa_diferente' };
  }

  const tipoTitulo = tipoTituloNormalizado(titulo.tipo);
  const tipoMovimento = tipoMovimentoNormalizado(movimento.tipo);
  if (!direcaoCompativel(tipoTitulo, tipoMovimento)) {
    return { elegivel: false, score: 0, motivo: 'direcao_incompativel' };
  }

  const detalhes = {};
  let score = 0;

  const documentoMovimento = documentoNormalizado(
    movimento.documento ?? movimento.numeroDocumento ?? movimento.numero_documento,
  );
  const documentoTitulo = documentoNormalizado(titulo.documento ?? titulo.numero);
  if (documentoMovimento && documentoTitulo && documentoMovimento === documentoTitulo) {
    detalhes.documento = 30;
    score += detalhes.documento;
  }

  const docContraparteMovimento = documentoNormalizado(
    movimento.contraparteDocumento ?? movimento.contraparte_documento,
  );
  const docContraparteTitulo = documentoNormalizado(
    titulo.contraparteDocumento ?? titulo.contraparte_documento,
  );
  if (
    docContraparteMovimento
    && docContraparteTitulo
    && docContraparteMovimento === docContraparteTitulo
  ) {
    detalhes.contraparte = 25;
    score += detalhes.contraparte;
  } else {
    const nomeMovimento = movimento.contraparteNome
      ?? movimento.contraparte_nome
      ?? movimento.contraparte;
    const nomeTitulo = titulo.contraparteNome
      ?? titulo.contraparte_nome
      ?? titulo.contraparte;
    const similaridade = similaridadeNome(nomeMovimento, nomeTitulo);
    detalhes.similaridadeNome = Math.round(similaridade * 100) / 100;
    if (similaridade === 1) detalhes.contraparte = 20;
    else if (similaridade >= 0.6) detalhes.contraparte = 14;
    else if (similaridade >= 0.35) detalhes.contraparte = 8;
    else detalhes.contraparte = 0;
    score += detalhes.contraparte;
  }

  const valorMovimento = dinheiro(movimento.valor);
  const saldoTitulo = valorDoTitulo(titulo);
  let tipoValor = 'incompativel';
  if (valorMovimento > 0 && Math.abs(valorMovimento - saldoTitulo) <= 0.01) {
    detalhes.valor = 30;
    tipoValor = 'total';
  } else if (valorMovimento > 0 && valorMovimento < saldoTitulo - 0.01) {
    detalhes.valor = 18;
    tipoValor = 'parcial';
  } else {
    detalhes.valor = 0;
  }
  score += detalhes.valor;

  const dataMovimento = movimento.data;
  const dataTitulo = titulo.dataVencimento
    ?? titulo.data_vencimento
    ?? titulo.vencimento
    ?? titulo.dataEmissao
    ?? titulo.data_emissao
    ?? titulo.emissao;
  const dias = diferencaDias(dataMovimento, dataTitulo);
  detalhes.diferencaDias = dias;
  if (dias != null && dias <= 3) detalhes.data = 15;
  else if (dias != null && dias <= 7) detalhes.data = 10;
  else if (dias != null && dias <= 30) detalhes.data = 5;
  else detalhes.data = 0;
  score += detalhes.data;

  return {
    elegivel: tipoValor !== 'incompativel',
    score: Math.min(100, score),
    motivo: tipoValor === 'incompativel' ? 'valor_incompativel' : null,
    tipoTitulo,
    tipoMovimento,
    tipoValor,
    detalhes,
  };
}

function sugerirMatchesOfx(movimento, titulos, {
  scoreMinimo = 60,
  scoreExato = 90,
  margemAmbiguidade = 8,
  limite = 5,
} = {}) {
  const candidatos = (Array.isArray(titulos) ? titulos : [])
    .map((titulo) => ({ titulo, ...pontuarMatchOfx(movimento, titulo) }))
    .filter((item) => item.elegivel && item.score >= scoreMinimo)
    .sort((a, b) => b.score - a.score || Number(a.titulo.id) - Number(b.titulo.id))
    .slice(0, limite);

  if (!candidatos.length) {
    return { status: 'sem_match', candidato: null, candidatos: [] };
  }

  const primeiro = candidatos[0];
  const segundo = candidatos[1];
  const ambiguo = segundo && primeiro.score - segundo.score < margemAmbiguidade;
  if (ambiguo) {
    return { status: 'ambiguo', candidato: null, candidatos };
  }

  return {
    status: primeiro.score >= scoreExato && primeiro.tipoValor === 'total' ? 'exato' : 'sugerido',
    candidato: primeiro,
    candidatos,
  };
}

function contasDaBaixa(tipoTitulo, contaBanco = SPED_REF.BANCO_MOVIMENTO) {
  const tipo = tipoTituloNormalizado(tipoTitulo);
  if (tipo === TIPO_TITULO.RECEBER) {
    return {
      debito: contaBanco,
      credito: SPED_REF.CLIENTES,
      operacao: 'recebimento',
    };
  }
  if (tipo === TIPO_TITULO.PAGAR) {
    return {
      debito: SPED_REF.FORNECEDORES,
      credito: contaBanco,
      operacao: 'pagamento',
    };
  }
  throw new Error('Tipo de título inválido para baixa.');
}

module.exports = {
  TIPO_TITULO,
  TIPO_MOVIMENTO,
  textoNormalizado,
  documentoNormalizado,
  dinheiro,
  tipoTituloNormalizado,
  tipoMovimentoNormalizado,
  direcaoCompativel,
  similaridadeNome,
  diferencaDias,
  pontuarMatchOfx,
  sugerirMatchesOfx,
  contasDaBaixa,
};
