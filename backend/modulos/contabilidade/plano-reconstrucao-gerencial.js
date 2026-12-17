/**
 * Plano finito para reconstrução financeira com notas + OFX.
 *
 * Não é um segundo plano desconectado: cada folha é extensão de um referencial
 * SPED já existente. O prefixo `gerencial:` permite explicar a origem e excluir
 * estimativas dos livros formais. Favorecido fica como dimensão/histórico; nunca
 * nasce uma conta permanente por PIX.
 */
const { SPED_REF } = require('./sped-referencial.constants');
const planoContasService = require('./plano-contas.service');

const CONTAS_RECONSTRUCAO_GERENCIAL = Object.freeze([
  { chave: 'banco', referencial: SPED_REF.BANCO_MOVIMENTO, slug: 'gerencial:ofx:banco', descricao: 'Bancos identificados pelo OFX' },
  { chave: 'clientes_informados', referencial: SPED_REF.CLIENTES, slug: 'gerencial:informado:clientes', descricao: 'Clientes e valores a receber informados' },
  { chave: 'estoque_informado', referencial: SPED_REF.ESTOQUE_MERCADORIAS, slug: 'gerencial:informado:estoque', descricao: 'Estoque declarado pelo responsável' },
  { chave: 'imobilizado_informado', referencial: SPED_REF.IMOBILIZADO_MAQUINAS, slug: 'gerencial:informado:imobilizado', descricao: 'Imobilizado informado' },
  { chave: 'transferencia', referencial: SPED_REF.TRANSITORIA, slug: 'gerencial:ofx:transferencia-provavel', descricao: 'Transferências prováveis entre contas — a conciliar' },
  { chave: 'fornecedores_informados', referencial: SPED_REF.FORNECEDORES, slug: 'gerencial:informado:fornecedores', descricao: 'Fornecedores e obrigações informados' },
  { chave: 'das_estimado_pagar', referencial: SPED_REF.DAS_RECOLHER, slug: 'gerencial:estimado:das-pagar', descricao: 'DAS estimado sobre entradas OFX' },
  { chave: 'capital_social', referencial: SPED_REF.CAPITAL_SOCIAL, slug: 'gerencial:informado:capital-social', descricao: 'Capital social informado' },
  { chave: 'ajuste_implantacao', referencial: SPED_REF.LUCROS_ACUMULADOS, slug: 'gerencial:ajuste:implantacao', descricao: 'Ajustes da reconstrução gerencial' },
  { chave: 'entrada_sem_documento', referencial: SPED_REF.OUTRAS_RECEITAS, slug: 'gerencial:ofx:entrada-sem-documento', descricao: 'Possível receita OFX — sem documento' },
  { chave: 'entrada_a_esclarecer', referencial: SPED_REF.OUTRAS_RECEITAS, slug: 'gerencial:ofx:entrada-a-esclarecer', descricao: 'Entradas bancárias a esclarecer' },
  { chave: 'saida_sem_documento', referencial: SPED_REF.DESP_OPER_OUTRAS, slug: 'gerencial:ofx:saida-sem-documento', descricao: 'Possível despesa OFX — sem documento' },
  { chave: 'saida_a_esclarecer', referencial: SPED_REF.DESP_OPER_OUTRAS, slug: 'gerencial:ofx:saida-a-esclarecer', descricao: 'Saídas bancárias a esclarecer' },
  { chave: 'tarifa_bancaria', referencial: SPED_REF.DESP_FINANCEIRAS, slug: 'gerencial:ofx:tarifa-bancaria', descricao: 'Tarifas bancárias via OFX — a reclassificar' },
  { chave: 'consumo_identificado', referencial: SPED_REF.DESP_CONSUMO, slug: 'gerencial:ofx:consumo-identificado', descricao: 'Consumo identificado no OFX — a reclassificar' },
  { chave: 'tributo_identificado', referencial: SPED_REF.DESP_TRIBUTARIAS, slug: 'gerencial:ofx:tributo-identificado', descricao: 'Tributos identificados no OFX — competência/documento a identificar' },
  { chave: 'das_estimado_despesa', referencial: SPED_REF.DED_DAS, slug: 'gerencial:estimado:das-despesa', descricao: 'DAS estimado sobre receita OFX' },
  { chave: 'stone_a_identificar', referencial: SPED_REF.OUTRAS_RECEITAS, slug: 'gerencial:ofx:stone-a-identificar', descricao: 'Recebimentos Stone via OFX — origem a reclassificar' },
  { chave: 'das_pago_a_identificar', referencial: SPED_REF.DESP_TRIBUTARIAS, slug: 'gerencial:ofx:das-pago-a-identificar', descricao: 'DAS pago via OFX — competência/documento a identificar' },
  { chave: 'pagamento_a_identificar', referencial: SPED_REF.DESP_OPER_OUTRAS, slug: 'gerencial:ofx:pagamento-a-identificar', descricao: 'Pagamentos via OFX — obrigação ou despesa a reclassificar' },
]);

const REFERENCIAIS_PATRIMONIAIS_SEM_PROVISAO = new Set([
  SPED_REF.CLIENTES,
  SPED_REF.FORNECEDORES,
  SPED_REF.DAS_RECOLHER,
  SPED_REF.TRIBUTOS_FEDERAIS,
  SPED_REF.TRIBUTOS_ESTADUAIS,
  SPED_REF.TRIBUTOS_MUNICIPAIS,
  SPED_REF.SALARIOS_PAGAR,
  SPED_REF.DECIMO_PAGAR,
  SPED_REF.FERIAS_PAGAR,
  SPED_REF.RESCISAO_PAGAR,
  SPED_REF.PROLABORE_PAGAR,
  SPED_REF.INSS_RECOLHER,
  SPED_REF.FGTS_RECOLHER,
  SPED_REF.SOCIOS_CC,
]);

/**
 * Traduz um palpite determinístico do OFX para uma contrapartida provisória.
 *
 * Um extrato comprova caixa, mas não comprova sozinho receita, despesa ou a
 * baixa de um título. Por isso o motor nunca cria automaticamente saldo em
 * Clientes/Fornecedores/tributos a pagar sem uma provisão documental anterior.
 * A natureza provável continua no referencial e no nome; a incerteza fica
 * explícita no slug/descrição até a reclassificação humana.
 */
function contaProvisoriaPorRegra(mov, regra = {}) {
  const debRef = regra.conta_debito_referencial || regra.contaDebitoReferencial;
  const credRef = regra.conta_credito_referencial || regra.contaCreditoReferencial;
  const nomeRegra = String(regra.nome || 'Movimento bancário').trim();
  const nomeConta = String(regra.despesa_nome || regra.despesaNome || nomeRegra).trim();
  const texto = `${nomeRegra} ${nomeConta} ${mov?.descricao || ''}`.toLowerCase();
  const alvo = debRef === SPED_REF.BANCO_MOVIMENTO ? credRef : debRef;

  // Movimentações patrimoniais que não representam resultado permanecem no
  // grupo patrimonial, sempre com o rótulo de conciliação pendente.
  if (alvo === SPED_REF.TRANSITORIA || alvo === SPED_REF.APLICACAO_FINANCEIRA) {
    return {
      referencial: alvo,
      slug: alvo === SPED_REF.TRANSITORIA
        ? 'gerencial:ofx:transferencia-provavel'
        : 'gerencial:ofx:aplicacao-a-conciliar',
      descricao: alvo === SPED_REF.TRANSITORIA
        ? 'Transferências prováveis entre contas — a conciliar'
        : 'Aplicações e resgates via OFX — a conciliar',
    };
  }

  if (mov?.tipo === 'C') {
    if (/stone/.test(texto)) {
      return {
        referencial: SPED_REF.OUTRAS_RECEITAS,
        slug: 'gerencial:ofx:stone-a-identificar',
        descricao: 'Recebimentos Stone via OFX — origem a reclassificar',
      };
    }
    return {
      referencial: SPED_REF.OUTRAS_RECEITAS,
      slug: `gerencial:ofx:entrada:${String(regra.despesa_slug || regra.despesaSlug || 'a-identificar')}`.slice(0, 80),
      descricao: `${nomeConta} via OFX — origem a reclassificar`,
    };
  }

  if (/\bdas\b|simples\s+nacional/.test(texto)) {
    return {
      referencial: SPED_REF.DESP_TRIBUTARIAS,
      slug: 'gerencial:ofx:das-pago-a-identificar',
      descricao: 'DAS pago via OFX — competência/documento a identificar',
    };
  }

  const referencial = REFERENCIAIS_PATRIMONIAIS_SEM_PROVISAO.has(alvo)
    ? SPED_REF.DESP_OPER_OUTRAS
    : (alvo || SPED_REF.DESP_OPER_OUTRAS);
  const descricao = REFERENCIAIS_PATRIMONIAIS_SEM_PROVISAO.has(alvo)
    ? `${nomeConta} via OFX — obrigação ou despesa a reclassificar`
    : `${nomeConta} via OFX — a reclassificar`;
  return {
    referencial,
    slug: `gerencial:ofx:saida:${String(regra.despesa_slug || regra.despesaSlug || 'a-identificar')}`.slice(0, 80),
    descricao,
  };
}

function contaEhProvisoria(conta = {}) {
  return String(conta.slug || '').startsWith('gerencial:')
    || /a reclassificar|a identificar|a esclarecer|sem documento|a conciliar/i.test(String(conta.descricao || conta.nome || ''));
}

async function garantirPlanoReconstrucaoGerencial(empresaId, client) {
  const contas = {};
  for (const definicao of CONTAS_RECONSTRUCAO_GERENCIAL) {
    contas[definicao.chave] = await planoContasService.resolveContaPorReferencial(
      empresaId,
      definicao.referencial,
      { descricao: definicao.descricao, slug: definicao.slug, client }
    );
    // Slugs `gerencial:*` são contas de sistema. Mantemos o nome canônico
    // sincronizado para que empresas já inicializadas também exibam a ressalva
    // de reclassificação; nunca alcança conta criada manualmente pelo contador.
    if (contas[definicao.chave]?.id
      && contas[definicao.chave].descricao !== definicao.descricao) {
      await client.query(
        `UPDATE empresa_plano_conta
         SET descricao = $1
         WHERE empresa_id = $2 AND id = $3 AND slug = $4`,
        [definicao.descricao, empresaId, contas[definicao.chave].id, definicao.slug]
      );
      contas[definicao.chave] = {
        ...contas[definicao.chave],
        descricao: definicao.descricao,
      };
    }
  }
  return contas;
}

function faixaDaSugestao(confianca) {
  return Number(confianca) >= 80 ? 'pre_classificado' : 'duvida';
}

function categoriaPorMovimento(mov, regraNome = '') {
  const texto = `${regraNome} ${mov?.descricao || ''}`.toLowerCase();
  if (/transfer[eê]ncia|entre contas|mesma titularidade/.test(texto)) return 'transferencia_provavel';
  if (/tarifa|cesta|encargo|juros/.test(texto)) return 'tarifa_bancaria';
  if (/das|darf|tribut|sefaz|prefeitura/.test(texto)) return 'tributo_identificado';
  if (/energia|sabesp|agua|água|telefone|internet|comunica/.test(texto)) return 'consumo_identificado';
  return mov?.tipo === 'C' ? 'entrada_bancaria' : 'saida_bancaria';
}

module.exports = {
  CONTAS_RECONSTRUCAO_GERENCIAL,
  garantirPlanoReconstrucaoGerencial,
  faixaDaSugestao,
  categoriaPorMovimento,
  contaProvisoriaPorRegra,
  contaEhProvisoria,
};
