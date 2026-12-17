/**
 * Gera CPS (texto + PDF) reutilizavel pela API e pelo Consultor (agente).
 */
const cpsService = require('./cps.service');
const empresasService = require('../../services/empresas.service');
const { nomeArquivoDocumentoExpedido } = require('../../utils/nomeArquivoFiscal');

function buildCpsSnapshotForDb(cpsFormDraft, contractText) {
  const slug = require('../../nucleo/tenant/tenant-context').getTenantContext()?.tenant?.slug;
  const model = require('./modelos-tenant').carregar(slug);
  return {
    v: 1,
    modelo: model ? { id: model.id, version: model.version } : { id: 'padrao', version: 1 },
    updated_at: new Date().toISOString(),
    draft: cpsFormDraft && typeof cpsFormDraft === 'object' ? cpsFormDraft : null,
    contract_text: typeof contractText === 'string' && contractText.trim() ? contractText.trim() : null,
  };
}

function normalizarOverrides(input = {}, tenantSlug) {
  return {
    escopo_contrato: input.escopo_contrato,
    valor_escalonado: input.valor_escalonado,
    organizacao_crc: input.organizacao_crc,
    representante_nome: input.representante_nome,
    representante_cpf: input.representante_cpf,
    representante_endereco: input.representante_endereco,
    representante_qualificacao: input.representante_qualificacao,
    valor_mensal: input.valor_mensal,
    funcionarios_max: input.funcionarios_max != null ? input.funcionarios_max : 0,
    regime_contratacao: input.regime_contratacao,
    quantidade_funcionarios_folha: input.quantidade_funcionarios_folha,
    data_inicio_vigencia: input.data_inicio_vigencia,
    data_assinatura: input.data_assinatura,
    dia_vencimento_honorarios: input.dia_vencimento_honorarios,
    pagamento_metodo: input.pagamento_metodo,
    cps_variant: input.cps_variant,
    servicos_contador: input.servicos_contador,
    contador_itens: input.contador_itens,
    dia_visita_semanal: input.dia_visita_semanal,
    cps_form_draft: input.cps_form_draft,
    tenantSlug,
  };
}

/**
 * Monta texto do contrato (preview).
 */
async function previewCps({ empresaId, userId, tenantSlug, overrides = {} }) {
  const empresa = await empresasService.buscarPorId(empresaId, userId);
  if (!empresa) {
    const err = new Error('Empresa nao encontrada.');
    err.status = 404;
    throw err;
  }
  const ov = normalizarOverrides(overrides, tenantSlug);
  const honorariosLivres = typeof cpsService.tenantUsaHonorariosLivres === 'function'
    ? cpsService.tenantUsaHonorariosLivres(tenantSlug)
    : !cpsService.tenantTemTresVariantesCps({ slug: tenantSlug });
  const variantNorm = cpsService.resolverVarianteCpsParaTenant(
    ov.cps_variant || 'cps_ci',
    { slug: tenantSlug },
  );
  ov.cps_variant = variantNorm;
  const ehContador = variantNorm === cpsService.CPS_VARIANT_CO;
  const planIdEfetivo = honorariosLivres && !ehContador
    ? cpsService.CPS_PLAN_CUSTOM_ID
    : (overrides.plan_id || cpsService.CPS_PLAN_CUSTOM_ID);

  if (!ehContador && ov.valor_mensal == null && honorariosLivres) {
    const err = new Error('Informe valor_mensal dos honorarios.');
    err.status = 400;
    throw err;
  }

  const text = await cpsService.buildContractText({
    empresa,
    planId: planIdEfetivo,
    overrides: ov,
  });
  const resolved = ehContador
    ? { valor: parseFloat(String(ov.valor_mensal || '0').replace(',', '.')) || 0, label: 'Contador' }
    : cpsService.resolvePlanForContract(planIdEfetivo, ov);

  return { text, empresa, plan: resolved, variantNorm, overrides: ov, planIdEfetivo };
}

/**
 * Gera PDF do CPS, persiste snapshot na empresa e retorna buffer.
 */
async function gerarCpsPdf({ empresaId, userId, tenantSlug, overrides = {}, contractText }) {
  const prev = await previewCps({ empresaId, userId, tenantSlug, overrides });
  const text = typeof contractText === 'string' && contractText.trim()
    ? contractText.trim()
    : prev.text;

  const buffer = await cpsService.generatePdfBuffer(text, {
    variant: prev.variantNorm,
    empresa: prev.empresa,
    overrides: prev.overrides,
    tenantSlug,
  });

  try {
    await empresasService.persistCpsSnapshot(
      empresaId,
      userId,
      buildCpsSnapshotForDb(prev.overrides.cps_form_draft, text),
    );
  } catch (_) { /* snapshot nao pode travar */ }

  const filename = nomeArquivoDocumentoExpedido('CPS', prev.empresa);
  return {
    text,
    buffer: Buffer.from(buffer),
    filename,
    mime: 'application/pdf',
    empresa: prev.empresa,
    plan: prev.plan,
  };
}

module.exports = {
  buildCpsSnapshotForDb,
  previewCps,
  gerarCpsPdf,
};
