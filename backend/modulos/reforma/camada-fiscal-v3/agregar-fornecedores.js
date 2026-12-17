'use strict';

/**
 * Quem são os fornecedores da empresa, pela nota que ela **tomou**.
 *
 * Espelho do `agregar-tomadores.js`, com dois eixos invertidos e um acrescentado:
 *
 *  - o filtro é `sentido === 'entrada'`, não `'saida'`;
 *  - quem identifica o parceiro é o **emitente**, não o destinatário — na nota tomada,
 *    o outro lado é quem emitiu;
 *  - o regime do fornecedor importa. Na saída o CNPJ do cliente é só identificação; na
 *    entrada ele decide se a compra gera crédito, e é isso que o C4 vai perguntar.
 *
 * Não decide crédito nem alíquota: devolve o CNPJ e a contagem. Quem responde "gera
 * crédito?" é o Motor V3, com o perfil do fornecedor, e isso acontece fora daqui.
 *
 * Conservação, como no irmão: a soma dos grupos tem de bater com a soma documental das
 * entradas com valor. Documento sem valor é contado à parte, nunca somado como zero.
 */

const { formatarDocumento, tipoDocumento } = require('./agregar-tomadores');

function digitos(valor) {
  return String(valor == null ? '' : valor).replace(/\D/g, '');
}

function nome(valor) {
  return String(valor == null ? '' : valor).replace(/\s+/g, ' ').trim() || null;
}

/**
 * Compra de mercadoria e serviço tomado são painéis distintos: o crédito, a alíquota e
 * a conversa com o fornecedor são outras. NF-e/NFC-e/SAT caem em `compra`; NFS-e em
 * `servico`; o que a origem não classificou segue a família do documento.
 */
function painelDaEntrada(doc) {
  if (doc.tipo === 'nfse') return 'servico';
  if (doc.familia === 'servico') return 'servico';
  return 'compra';
}

/**
 * O fornecedor é o emitente. Entrada sem emitente identificado não vira "fornecedor
 * desconhecido" isolado por nota: agrupa num só, com o nome dizendo o que é — dez notas
 * sem CNPJ não são dez fornecedores.
 */
function identidadeDoFornecedor(doc, painel) {
  const documento = digitos(doc.emitente?.documento);
  const razao = nome(doc.emitente?.nome);

  if (!documento && !razao) {
    return {
      chave: `sem-identificacao:${painel}`,
      documento: null,
      nome: 'Fornecedor não identificado na nota',
    };
  }
  return {
    chave: documento || `nome:${razao.toLowerCase()}`,
    documento: documento || null,
    nome: razao || formatarDocumento(documento),
  };
}

function novoGrupo(painel, identidade) {
  return {
    painel,
    nome: identidade.nome,
    documento: identidade.documento,
    valorCentavos: 0,
    valorBaseCreditoCentavos: 0,
    notas: new Set(),
    competencias: new Set(),
  };
}

/**
 * @param {{ documentos?: object[], limite?: number }} entrada
 * @returns {{ compra: object[], servico: object[], … }} congelado
 */
function agregarFornecedores({ documentos = [], limite = 10 } = {}) {
  const grupos = new Map();
  let totalDocumentalCentavos = 0;
  let documentosComValor = 0;
  let documentosSemValor = 0;

  for (const doc of documentos.filter((item) => item.sentido === 'entrada')) {
    if (!Number.isInteger(doc.valorTotalCentavos)) {
      documentosSemValor += 1;
      continue;
    }
    documentosComValor += 1;
    totalDocumentalCentavos += doc.valorTotalCentavos;

    const painel = painelDaEntrada(doc);
    const id = identidadeDoFornecedor(doc, painel);
    const chave = `${painel}|${id.chave}`;
    const grupo = grupos.get(chave) || novoGrupo(painel, id);
    grupo.valorCentavos += doc.valorTotalCentavos;
    grupo.valorBaseCreditoCentavos += Number.isInteger(doc.valorBaseCreditoCentavos)
      ? doc.valorBaseCreditoCentavos : doc.valorTotalCentavos;
    grupo.notas.add(String(doc.id));
    if (doc.competencia) grupo.competencias.add(String(doc.competencia));
    grupos.set(chave, grupo);
  }

  const todos = [...grupos.values()]
    .map((grupo) => Object.freeze({
      painel: grupo.painel,
      nome: grupo.nome,
      documento: grupo.documento,
      docTipo: tipoDocumento(grupo.documento),
      docFmt: formatarDocumento(grupo.documento),
      valorCentavos: grupo.valorCentavos,
      valorBaseCreditoCentavos: grupo.valorBaseCreditoCentavos,
      notas: grupo.notas.size,
      competencias: grupo.competencias.size,
    }))
    /* Ordem do C3: quantidade de notas primeiro — fornecedor recorrente pesa mais na
       conversa que uma compra única de valor alto. Valor e nome desempatam. */
    .sort((a, b) => b.notas - a.notas || b.valorCentavos - a.valorCentavos || String(a.nome).localeCompare(String(b.nome), 'pt-BR'));

  const totalGrupos = todos.reduce((soma, item) => soma + item.valorCentavos, 0);
  if (totalGrupos !== totalDocumentalCentavos) {
    throw new Error(`CAMADA_FISCAL_V3_FORNECEDORES_CONSERVACAO: ${totalGrupos} != ${totalDocumentalCentavos}`);
  }

  const n = Number.isInteger(Number(limite)) && Number(limite) > 0 ? Number(limite) : 10;
  return Object.freeze({
    compra: Object.freeze(todos.filter((item) => item.painel === 'compra').slice(0, n)),
    servico: Object.freeze(todos.filter((item) => item.painel === 'servico').slice(0, n)),
    /* A lista inteira, sem o corte do ranking. O C3 mostra o top 10; o C4 precisa de
       todos, porque crédito de compra não é privilégio de fornecedor grande. */
    todos: Object.freeze(todos),
    totalDocumentalCentavos,
    totalGruposCentavos: totalGrupos,
    documentosComValor,
    documentosSemValor,
    quantidadeFornecedores: todos.length,
  });
}

module.exports = { agregarFornecedores, painelDaEntrada, identidadeDoFornecedor };
