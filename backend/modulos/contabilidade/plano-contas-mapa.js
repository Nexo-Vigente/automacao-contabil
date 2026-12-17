/**
 * Mapa de classificação da nota de ENTRADA → conta contábil.
 *
 * Este é o elo que faltava: as duas bases já existiam separadas —
 * `af-cfop-tabela` (natureza do CFOP) e `codigos_servico_lc116.json` (337
 * itens) — mas nenhuma dizia em que conta lançar.
 *
 * **Por que CFOP e código de serviço, e não IA.** A nota de entrada é
 * determinística: o documento declara o que é. Mercadoria diz pelo CFOP,
 * serviço diz pelo item da LC 116. O mesmo padrão vale para toda empresa,
 * todo mês — e é isso que torna o lançamento auditável em vez de opinativo.
 *
 * **Leitura pelo sufixo.** A nota tomada carrega o CFOP escrito pelo
 * *emitente*, que é de saída (`5102`, `5405`). Por isso a chave é o sufixo
 * (últimos 3 dígitos), igual ao `af-cfop-tabela`: `5102`, `6102` e `1102`
 * têm a mesma natureza para quem recebe.
 *
 * **O que não está no mapa vira pendência, nunca chute.** Sufixo
 * desconhecido cai em "a classificar" e aparece na auditoria. Foi assim que
 * as 978 contas por favorecido nasceram (#902) — natureza é finita, nome de
 * favorecido não é.
 *
 * @module modulos/contabilidade/plano-contas-mapa
 */
const { SPED_REF } = require('./sped-referencial.constants');
const { sufixoCfop } = require('../auditoria-fiscal/af-cfop-tabela');

/**
 * Referenciais acrescentados ao `plano_referencial_sped.json` para o motor de
 * entrada fechar — o plano original só tinha custo de SERVIÇO (não havia onde
 * lançar CMV de comércio) e não tinha conta de controle para entrada sem
 * contraprestação. Mantidos aqui como contrato: se sumirem do JSON, o mapa
 * quebra e o teste acusa.
 */
const REFERENCIAIS_EXIGIDOS = Object.freeze([
  { codigo: '4.01.02.01', descricao: 'Custo das mercadorias vendidas (CMV)', tipo: 'D' },
  { codigo: '1.09.01.01', descricao: 'Entradas por bonificação (controle)', tipo: 'A' },
  { codigo: '1.09.01.02', descricao: 'Devoluções (controle)', tipo: 'A' },
  { codigo: '1.09.01.03', descricao: 'Remessa e retorno (controle)', tipo: 'A' },
]);

/**
 * Natureza de entrada por sufixo de CFOP.
 *
 * - `debito`  → contrapartida patrimonial/resultado da entrada
 * - `credito` → obrigação gerada (null = não gera passivo)
 * - `titulo`  → cria título AP no subledger
 * - `estoque` → alimenta o motor de custo médio
 */
const NATUREZAS = Object.freeze({
  revenda: {
    rotulo: 'Compra para revenda',
    debito: { referencial: SPED_REF.ESTOQUE_MERCADORIAS, slug: 'ctb:estoque:revenda', descricao: 'Estoque — mercadoria para revenda' },
    credito: { referencial: SPED_REF.FORNECEDORES, slug: 'ctb:forn:revenda', descricao: 'Fornecedores — compra para revenda' },
    titulo: true,
    estoque: 'compra',
  },
  industrializacao: {
    rotulo: 'Compra para industrialização',
    debito: { referencial: SPED_REF.ESTOQUE_MERCADORIAS, slug: 'ctb:estoque:industrializacao', descricao: 'Estoque — industrialização' },
    credito: { referencial: SPED_REF.FORNECEDORES, slug: 'ctb:forn:industrializacao', descricao: 'Fornecedores — industrialização' },
    titulo: true,
    estoque: 'compra',
  },
  bonificacao: {
    // Brinde e bonificação não geram dívida: a empresa recebeu sem pagar.
    // Lançar em Fornecedores inflaria o passivo com valor que ninguém deve.
    rotulo: 'Bonificação / brinde recebido',
    debito: { referencial: '1.09.01.01', slug: 'ctb:controle:bonificacao', descricao: 'Entradas por bonificação (CFOP 910/911)' },
    credito: { referencial: SPED_REF.OUTRAS_RECEITAS, slug: 'ctb:receita:bonificacao', descricao: 'Receita/bonificações/brindes' },
    titulo: false,
    estoque: null,
  },
  devolucao: {
    rotulo: 'Devolução',
    debito: { referencial: '1.09.01.02', slug: 'ctb:controle:devolucao', descricao: 'Devoluções (CFOP 410/411)' },
    credito: { referencial: SPED_REF.ESTOQUE_MERCADORIAS, slug: 'ctb:estoque:revenda', descricao: 'Estoque — mercadoria para revenda' },
    titulo: false,
    estoque: 'devolucao_compra',
  },
  remessa: {
    // Remessa e retorno voltam: não é compra nem dívida, é controle.
    rotulo: 'Remessa / retorno',
    debito: { referencial: '1.09.01.03', slug: 'ctb:controle:remessa', descricao: 'Remessa e retorno (CFOP 9xx)' },
    credito: { referencial: '1.09.01.03', slug: 'ctb:controle:remessa', descricao: 'Remessa e retorno (CFOP 9xx)' },
    titulo: false,
    estoque: null,
  },
  pendente: {
    rotulo: 'A classificar',
    debito: { referencial: SPED_REF.ESTOQUE_MERCADORIAS, slug: 'ctb:estoque:a-classificar', descricao: 'Entradas — a classificar' },
    credito: { referencial: SPED_REF.FORNECEDORES, slug: 'ctb:forn:a-classificar', descricao: 'Fornecedores — a classificar' },
    titulo: true,
    estoque: null,
    revisar: true,
  },
});

/** Sufixo de CFOP → natureza. Fora daqui é `pendente`, por decisão. */
const CFOP_NATUREZA_ENTRADA = Object.freeze({
  // compra de mercadoria de terceiros (revenda), inclusive ST e interestadual
  102: 'revenda', 104: 'revenda', 106: 'revenda', 115: 'revenda', 117: 'revenda',
  120: 'revenda', 401: 'revenda', 403: 'revenda', 404: 'revenda', 405: 'revenda',
  655: 'revenda', 656: 'revenda',
  // compra de produção do emitente
  101: 'industrializacao', 103: 'industrializacao', 105: 'industrializacao', 118: 'industrializacao',
  // bonificação, doação, brinde
  910: 'bonificacao', 911: 'bonificacao',
  // devolução
  410: 'devolucao', 411: 'devolucao',
  // remessa, retorno, comodato, conserto, demonstração
  201: 'remessa', 202: 'remessa', 408: 'remessa', 551: 'remessa', 661: 'remessa',
  904: 'remessa', 908: 'remessa', 909: 'remessa', 912: 'remessa', 915: 'remessa',
  916: 'remessa', 917: 'remessa', 920: 'remessa', 921: 'remessa', 922: 'remessa',
  923: 'remessa', 929: 'remessa',
});

/**
 * Família de serviço tomado → conta de despesa.
 * Chave = item da LC 116 (`17.19`), derivada do `cTribNac` (`171901`).
 * Todas penduram em «Serviços de Terceiros — PJ», que é o referencial que
 * existe; o slug separa a família dentro dele.
 */
const SERVICOS_PJ = '4.02.02.04.03';
const LC116_CONTA = Object.freeze({
  '17.19': { slug: 'ctb:serv:contabilidade', descricao: 'Contabilidade e serviços auxiliares' },
  '17.12': { slug: 'ctb:serv:administracao', descricao: 'Administração de bens e negócios' },
  '17.01': { slug: 'ctb:serv:consultoria', descricao: 'Assessoria e consultoria' },
  '17.02': { slug: 'ctb:serv:apoio-adm', descricao: 'Digitação, secretaria e apoio administrativo' },
  '17.25': { slug: 'ctb:serv:publicidade', descricao: 'Publicidade e propaganda' },
  '01.03': { slug: 'ctb:serv:ti', descricao: 'Processamento de dados' },
  '01.04': { slug: 'ctb:serv:ti', descricao: 'Software e tecnologia' },
  '01.05': { slug: 'ctb:serv:ti', descricao: 'Software e tecnologia' },
  '01.07': { slug: 'ctb:serv:ti', descricao: 'Software e tecnologia' },
  '08.02': { slug: 'ctb:serv:treinamento', descricao: 'Treinamento e instrução' },
  '11.02': { slug: 'ctb:serv:seguranca', descricao: 'Vigilância e segurança' },
  '14.01': { slug: 'ctb:serv:manutencao', descricao: 'Manutenção e conservação' },
  '14.12': { slug: 'ctb:serv:manutencao', descricao: 'Manutenção e conservação' },
  '21.01': { slug: 'ctb:serv:cartorio', descricao: 'Cartório e registros públicos' },
  '04.02': { slug: 'ctb:serv:saude', descricao: 'Saúde e análises clínicas' },
  '04.22': { slug: 'ctb:serv:saude', descricao: 'Planos de saúde e convênios' },
  '05.01': { slug: 'ctb:serv:veterinaria', descricao: 'Medicina veterinária' },
  '09.02': { slug: 'ctb:serv:turismo', descricao: 'Turismo e passagens' },
  '10.02': { slug: 'ctb:serv:intermediacao', descricao: 'Corretagem e intermediação' },
  '10.05': { slug: 'ctb:serv:intermediacao', descricao: 'Corretagem e intermediação' },
});

const SERVICO_PENDENTE = Object.freeze({
  slug: 'ctb:serv:a-classificar',
  descricao: 'Serviço tomado — a classificar',
});

/** `171901` → `17.19`. Aceita já formatado. */
function itemLc116(codigoServico) {
  const bruto = String(codigoServico || '').trim();
  if (/^\d{2}\.\d{2}$/.test(bruto)) return bruto;
  const digitos = bruto.replace(/\D/g, '');
  if (digitos.length < 4) return null;
  return `${digitos.slice(0, 2)}.${digitos.slice(2, 4)}`;
}

/**
 * Natureza contábil de um item de nota de entrada, pelo CFOP.
 * @param {string} cfop CFOP do item, como veio no XML
 * @returns {{ natureza: string, conta: object }}
 */
function classificarEntradaPorCfop(cfop) {
  const sufixo = sufixoCfop(String(cfop || ''));
  const natureza = (sufixo != null && CFOP_NATUREZA_ENTRADA[sufixo]) || 'pendente';
  return { natureza, cfop: String(cfop || ''), sufixo, conta: NATUREZAS[natureza] };
}

/**
 * Conta de despesa de um serviço tomado, pelo código de serviço da NFS-e.
 * @param {string} codigoServico `cTribNac` ou item da LC 116
 */
function classificarServicoTomado(codigoServico) {
  const item = itemLc116(codigoServico);
  const alvo = (item && LC116_CONTA[item]) || SERVICO_PENDENTE;
  return {
    item,
    revisar: alvo === SERVICO_PENDENTE,
    debito: { referencial: SERVICOS_PJ, ...alvo },
    credito: { referencial: SPED_REF.FORNECEDORES, slug: 'ctb:forn:servicos', descricao: 'Fornecedores — serviços tomados PJ' },
    titulo: true,
  };
}

/** Toda conta que o motor pode criar — usado para semear o plano de uma vez. */
function contasDoMapa() {
  const contas = new Map();
  const push = (c) => { if (c?.slug) contas.set(c.slug, c); };
  for (const n of Object.values(NATUREZAS)) { push(n.debito); push(n.credito); }
  for (const [item, alvo] of Object.entries(LC116_CONTA)) {
    push({ referencial: SERVICOS_PJ, ...alvo, itemLc116: item });
  }
  push({ referencial: SERVICOS_PJ, ...SERVICO_PENDENTE });
  return [...contas.values()];
}

module.exports = {
  NATUREZAS,
  CFOP_NATUREZA_ENTRADA,
  LC116_CONTA,
  SERVICOS_PJ,
  REFERENCIAIS_EXIGIDOS,
  itemLc116,
  classificarEntradaPorCfop,
  classificarServicoTomado,
  contasDoMapa,
};
