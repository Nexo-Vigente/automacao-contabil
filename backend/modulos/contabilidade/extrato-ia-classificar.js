/**
 * Classificação residual de OFX via OpenAI (só o que as regras não fecharam).
 * A IA nunca aprova o próprio palpite: toda resposta continua `sugerido` até
 * confirmação humana. Falha de API também mantém o item na fila.
 */
const { chamarOpenAIJson } = require('../serpro/pgdas-ia-openai');
const { SPED_REF } = require('./sped-referencial.constants');
const planoContasService = require('./plano-contas.service');
const { extrairFavorecido } = require('./extrato-favorecido.helpers');
const { contaProvisoriaPorRegra } = require('./plano-reconstrucao-gerencial');
const { getTenantContext } = require('../../nucleo/tenant/tenant-context');

const MODELO = 'gpt-5.4'; // gpt-5 aposentado pela OpenAI em 11/12/2026

/**
 * Empresas que usam a classificação residual por IA (custo de API por lote).
 * EXTRATO_IA_EMPRESAS: números de pasta separados por vírgula (ex.: "12,240"),
 * ou "*" para todas. Vazio: a IA não roda e o extrato fica só com as regras.
 */
function empresasMotorIa() {
  const bruto = String(process.env.EXTRATO_IA_EMPRESAS || '').trim();
  if (!bruto) return { todas: false, numeros: new Set() };
  if (bruto === '*') return { todas: true, numeros: new Set() };
  const numeros = new Set(
    bruto
      .split(',')
      .map((n) => n.replace(/\D/g, '').replace(/^0+/, ''))
      .filter(Boolean)
  );
  return { todas: false, numeros };
}

const CONTAS_IA = [
  { codigo: SPED_REF.RECEITA_MERCADORIAS, papel: 'receita de venda de mercadorias (cliente pagou na loja)' },
  { codigo: SPED_REF.RECEITA_SERVICOS, papel: 'receita de serviços prestados' },
  { codigo: SPED_REF.OUTRAS_RECEITAS, papel: 'outras receitas / bonificação' },
  { codigo: SPED_REF.ESTOQUE_MERCADORIAS, papel: 'compra de mercadoria para revenda (estoque, NÃO despesa)' },
  { codigo: SPED_REF.FORNECEDORES, papel: 'pagamento a fornecedor (passivo)' },
  { codigo: SPED_REF.DED_DAS, papel: 'pagamento DAS / Simples Nacional (dedução da receita)' },
  { codigo: SPED_REF.DESP_FINANCEIRAS, papel: 'tarifa bancária / cesta / IOF' },
  { codigo: SPED_REF.DESP_CONSUMO, papel: 'água, energia, telefone' },
  { codigo: SPED_REF.DESP_TRIBUTARIAS_DESP, papel: 'ISS / taxa municipal / prefeitura' },
  { codigo: SPED_REF.DESP_SERVICOS_PJ, papel: 'contador, advogado, PJ prestador' },
  { codigo: SPED_REF.DESP_PESSOAL, papel: 'salário / folha' },
  { codigo: SPED_REF.PROLABORE, papel: 'pró-labore do sócio' },
  { codigo: SPED_REF.DESP_FGTS, papel: 'FGTS' },
  { codigo: SPED_REF.DESP_13, papel: '13º salário' },
  { codigo: SPED_REF.DESP_FERIAS, papel: 'férias' },
  { codigo: SPED_REF.DESP_ALUGUEL, papel: 'aluguel' },
  { codigo: SPED_REF.DESP_VEICULOS, papel: 'combustível / Uber / 99' },
  { codigo: SPED_REF.DESP_JUROS, papel: 'juros (não operacional)' },
  { codigo: SPED_REF.DESP_MULTAS, papel: 'multa' },
  { codigo: SPED_REF.SOCIOS_CC, papel: 'retirada ou aporte do sócio' },
  { codigo: SPED_REF.DESP_ADMIN_OUTRAS, papel: 'despesa administrativa residual' },
  { codigo: SPED_REF.RECEITA_FINANCEIRA, papel: 'juros de aplicação / CDB' },
  { codigo: SPED_REF.APLICACAO_FINANCEIRA, papel: 'aplicação ou resgate CDB' },
];

const CODIGOS_OK = new Set(CONTAS_IA.map((c) => c.codigo));
function lotesDe(arr, tam) {
  const out = [];
  for (let i = 0; i < arr.length; i += tam) out.push(arr.slice(i, i + tam));
  return out;
}

function numeroEmpresaNormalizado(empresa) {
  const n = String(empresa?.numero_empresa || '').replace(/\D/g, '').replace(/^0+/, '');
  return n || '0';
}

function empresaUsaMotorInteligente(empresa) {
  const { todas, numeros } = empresasMotorIa();
  return todas || numeros.has(numeroEmpresaNormalizado(empresa));
}

function responseFormat() {
  return {
    type: 'json_schema',
    json_schema: {
      name: 'classificacao_extrato_contabil',
      strict: true,
      schema: {
        type: 'object',
        additionalProperties: false,
        required: ['itens'],
        properties: {
          itens: {
            type: 'array',
            items: {
              type: 'object',
              additionalProperties: false,
              required: ['memo', 'codigo', 'nome', 'confianca', 'justificativa', 'duvida'],
              properties: {
                memo: { type: 'string', minLength: 1 },
                codigo: { type: 'string', enum: [...CODIGOS_OK] },
                nome: { type: 'string', minLength: 1 },
                confianca: { type: 'integer', minimum: 0, maximum: 100 },
                justificativa: { type: 'string', minLength: 1 },
                duvida: { type: 'string' },
              },
            },
          },
        },
      },
    },
  };
}

async function classificarResidualIa(empresaId, movimentos, bancoPorMov, client, empresa, hooks = {}) {
  const { onLote, deveCancelar } = hooks;
  const pendentes = (movimentos || []).filter((m) => m && m.descricao);
  if (!pendentes.length || !empresaUsaMotorInteligente(empresa)) {
    return { analisados: 0, sugeridos: 0, ignorados: pendentes.length, modelo: null };
  }

  const unicos = [];
  const visto = new Set();
  for (const m of pendentes) {
    const key = String(m.descricao).trim().toUpperCase();
    if (visto.has(key)) continue;
    visto.add(key);
    unicos.push({
      memo: m.descricao,
      tipo: m.tipo === 'C' ? 'entrada_credito_ofx' : 'saida_debito_ofx',
      valor: Math.abs(Number(m.valor) || 0),
      data: m.data,
    });
  }

  const systemPrompt = [
    'Você classifica lançamentos de extrato bancário brasileiro (Sicredi/OFX).',
    'Sua resposta obedece ao schema JSON fornecido.',
    'Analise natureza, direção, favorecido, documento e texto; não classifique só por uma palavra isolada.',
    'Use APENAS estes códigos:',
    CONTAS_IA.map((c) => `${c.codigo} — ${c.papel}`).join('\n'),
    'Compra de arma/munição/fornecedor de mercadoria = estoque 1.01.04.01, nunca despesa.',
    'PIX recebido de pessoa/cliente = 3.01.01.01 (mercadorias), nome = favorecido.',
    'Não invente nota fiscal, fornecedor, cliente ou finalidade que o OFX não prova.',
    'Se houver dúvida, ainda escolha a melhor conta, reduza confiança e descreva exatamente o que o contador precisa confirmar.',
    'A decisão final é humana: você apenas sugere e justifica.',
  ].join('\n');

  const mapa = new Map();
  const fatias = lotesDe(unicos, 40).slice(0, 4);
  if (typeof onLote === 'function') onLote({ atual: 0, totalLotes: fatias.length });
  for (let li = 0; li < fatias.length; li += 1) {
    if (typeof deveCancelar === 'function' && deveCancelar()) break;
    const fatia = fatias[li];
    try {
      const resp = await chamarOpenAIJson({
        model: MODELO,
        systemPrompt,
        userMessage: JSON.stringify({
          empresa: { numero: empresa.numero_empresa, cnpj: empresa.cnpj, atividade: empresa.cnae_fiscal || null },
          movimentos: fatia,
        }),
        maxTokens: 8000,
        slug: getTenantContext()?.tenant?.slug,
        responseFormat: responseFormat(),
      });
      const itens = resp?.json?.itens || [];
      for (const it of itens) {
        const memo = String(it.memo || '').trim().toUpperCase();
        const codigo = String(it.codigo || '').trim();
        if (!memo || !CODIGOS_OK.has(codigo)) continue;
        mapa.set(memo, {
          codigo,
          nome: String(it.nome || '').trim() || extrairFavorecido(it.memo),
          confianca: Math.max(0, Math.min(100, Number(it.confianca) || 0)),
          justificativa: String(it.justificativa || '').trim(),
          duvida: String(it.duvida || '').trim(),
        });
      }
    } catch {
      /* sem chave / API fora — segue com regra */
    }
    if (typeof onLote === 'function') onLote({ atual: li + 1, totalLotes: fatias.length });
  }
  if (!mapa.size) return { analisados: unicos.length, sugeridos: 0, ignorados: pendentes.length, modelo: MODELO };

  let sugeridos = 0;
  for (const mov of pendentes) {
    const hit = mapa.get(String(mov.descricao || '').trim().toUpperCase());
    if (!hit) continue;
    const bancoId = bancoPorMov.get(mov.id);
    if (!bancoId) continue;
    const entrada = mov.tipo === 'C';
    const fav = hit.nome || extrairFavorecido(mov.descricao);
    const regraIa = {
      nome: `Sugestão IA: ${fav}`,
      contaDebitoReferencial: entrada ? SPED_REF.BANCO_MOVIMENTO : hit.codigo,
      contaCreditoReferencial: entrada ? hit.codigo : SPED_REF.BANCO_MOVIMENTO,
      despesaSlug: `ia-${String(hit.codigo).replace(/\./g, '-')}`,
      despesaNome: fav,
    };
    const provisoria = contaProvisoriaPorRegra(mov, regraIa);
    try {
      const conta = await planoContasService.resolveContaPorReferencial(empresaId, provisoria.referencial, {
        slug: provisoria.slug,
        descricao: provisoria.descricao,
        client,
      });
      const contaDebitoId = entrada ? bancoId : conta.id;
      const contaCreditoId = entrada ? conta.id : bancoId;
      await client.query(
        `UPDATE extrato_movimento
         SET status = 'sugerido', conta_debito_id = $1, conta_credito_id = $2,
             motivo = $3, confianca = $4, ia_modelo = $5,
             ia_justificativa = $6, ia_duvida = $7, ia_analisado_em = NOW(),
             classificacao_origem = 'ia_opt_in', classificacao_faixa = $8,
             documentacao_status = 'sem_documento'
         WHERE empresa_id = $9 AND id = $10 AND status = 'sugerido'`,
        [
          contaDebitoId,
          contaCreditoId,
          hit.duvida ? `IA: ${hit.duvida}`.slice(0, 160) : 'IA: sugestão para revisão',
          hit.confianca,
          MODELO,
          (hit.justificativa || 'Sugestão contábil do GPT-5 baseada no histórico do OFX; revisar o documento de suporte.').slice(0, 500),
          hit.duvida.slice(0, 500),
          hit.confianca >= 80 ? 'pre_classificado' : 'duvida',
          empresaId,
          mov.id,
        ]
      );
      sugeridos += 1;
    } catch {
      /* conta inválida — ignora */
    }
  }
  return { analisados: unicos.length, sugeridos, ignorados: pendentes.length - sugeridos, modelo: MODELO };
}

module.exports = {
  classificarResidualIa,
  empresaUsaMotorInteligente,
  numeroEmpresaNormalizado,
  responseFormat,
  MODELO,
};
