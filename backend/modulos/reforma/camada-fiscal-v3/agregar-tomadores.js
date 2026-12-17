'use strict';

function digitos(valor) {
  return String(valor == null ? '' : valor).replace(/\D/g, '');
}

function nome(valor) {
  return String(valor == null ? '' : valor).replace(/\s+/g, ' ').trim() || null;
}

function tipoDocumento(documento) {
  const d = digitos(documento);
  if (d.length === 11) return 'cpf';
  if (d.length === 14) return 'cnpj';
  return d ? 'outro' : 'ausente';
}

function formatarDocumento(documento) {
  const d = digitos(documento);
  if (d.length === 11) return 'CPF';
  if (d.length === 14) {
    return `${d.slice(0, 2)}.${d.slice(2, 5)}.${d.slice(5, 8)}/${d.slice(8, 12)}-${d.slice(12)}`;
  }
  return d || '—';
}

function familiaPainel(doc) {
  return doc.familia === 'servico' || doc.tipo === 'nfse' ? 'servico' : 'venda';
}

function identidade(doc, painel) {
  // NFC-e representa venda ao consumidor; o ranking executivo consolida os
  // cupons e não promove eventual CPF de fidelidade a "cliente principal".
  if (doc.tipo === 'nfce') {
    return {
      chave: 'sem-identificacao:venda', documento: null,
      nome: 'Cupom sem identificação (várias NFC-e)',
    };
  }
  const documento = digitos(doc.destinatario?.documento);
  const nomeTomador = nome(doc.destinatario?.nome);
  if (documento) return { chave: `doc:${documento}`, documento, nome: nomeTomador || 'Cliente sem nome' };
  if (nomeTomador) return { chave: `nome:${nomeTomador.toLocaleLowerCase('pt-BR')}`, documento: null, nome: nomeTomador };
  return {
    chave: `sem-identificacao:${painel}`,
    documento: null,
    nome: painel === 'venda' ? 'Cupom sem identificação (várias NFC-e)' : 'Tomador não identificado',
  };
}

function parcelasPorNota(parcelas) {
  const mapa = new Map();
  for (const parcela of parcelas || []) {
    const notaId = parcela?.unidade?.notaId;
    if (!notaId) continue;
    const chave = String(notaId);
    const lista = mapa.get(chave) || [];
    lista.push(parcela);
    mapa.set(chave, lista);
  }
  return mapa;
}

function novoGrupo(painel, id) {
  return {
    painel,
    ...id,
    valorCentavos: 0,
    notas: new Set(),
    creditosRamo: new Set(),
    ramoConfirmado: true,
  };
}

function concluirCreditoRamo(grupo) {
  if (!grupo.creditosRamo.size || !grupo.ramoConfirmado) return null;
  if (grupo.creditosRamo.size !== 1) return null;
  return [...grupo.creditosRamo][0] === 'true';
}

/**
 * Top de compradores por quantidade de documentos. Não consulta CNPJ nem deduz
 * atividade do cliente: CPF é fato documental; crédito do ramo só é conclusivo
 * quando todas as parcelas relacionadas estão confirmadas pelo Motor V3.
 */
function agregarTomadores({ documentos = [], parcelas = [], limite = 10 } = {}) {
  const grupos = new Map();
  const motor = parcelasPorNota(parcelas);
  let totalDocumentalCentavos = 0;
  let documentosComValor = 0;
  let documentosSemValor = 0;

  for (const doc of documentos.filter((item) => item.sentido === 'saida')) {
    if (!Number.isInteger(doc.valorTotalCentavos)) {
      documentosSemValor += 1;
      continue;
    }
    documentosComValor += 1;
    totalDocumentalCentavos += doc.valorTotalCentavos;
    const painel = familiaPainel(doc);
    const id = identidade(doc, painel);
    const chave = `${painel}|${id.chave}`;
    const grupo = grupos.get(chave) || novoGrupo(painel, id);
    grupo.valorCentavos += doc.valorTotalCentavos;
    grupo.notas.add(String(doc.id));
    for (const parcela of motor.get(String(doc.id)) || []) {
      const credito = parcela.tratamento?.creditoAdquirente;
      if (credito != null) grupo.creditosRamo.add(String(!!credito));
      if (!parcela.resultado?.confirmado) grupo.ramoConfirmado = false;
    }
    grupos.set(chave, grupo);
  }

  const todos = [...grupos.values()].map((grupo) => Object.freeze({
    painel: grupo.painel,
    nome: grupo.nome,
    documento: grupo.documento,
    docTipo: tipoDocumento(grupo.documento),
    docFmt: formatarDocumento(grupo.documento),
    valorCentavos: grupo.valorCentavos,
    notas: grupo.notas.size,
    creditoCliente: tipoDocumento(grupo.documento) === 'cpf' ? false : null,
    creditoRamo: concluirCreditoRamo(grupo),
  })).sort((a, b) => b.notas - a.notas || b.valorCentavos - a.valorCentavos || a.nome.localeCompare(b.nome));

  const totalGrupos = todos.reduce((soma, item) => soma + item.valorCentavos, 0);
  if (totalGrupos !== totalDocumentalCentavos) {
    throw new Error(`CAMADA_FISCAL_V3_TOMADORES_CONSERVACAO: ${totalGrupos} != ${totalDocumentalCentavos}`);
  }
  const n = Number.isInteger(Number(limite)) && Number(limite) > 0 ? Number(limite) : 10;
  return Object.freeze({
    venda: Object.freeze(todos.filter((item) => item.painel === 'venda').slice(0, n)),
    servico: Object.freeze(todos.filter((item) => item.painel === 'servico').slice(0, n)),
    totalDocumentalCentavos,
    totalGruposCentavos: totalGrupos,
    documentosComValor,
    documentosSemValor,
    quantidadeTomadores: todos.length,
  });
}

module.exports = { agregarTomadores, formatarDocumento, tipoDocumento, identidade, familiaPainel };
