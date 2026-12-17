/**
 * CPS — preview de texto e exportação PDF.
 */
const empresasService = require('../services/empresas.service');
const cpsService = require('../modulos/cps/cps.service');
const { isCpsTenantConfigError } = require('../modulos/cps/cps-tenant-config');
const logger = require('../utils/logger');

function statusErroCps(err) {
  if (isCpsTenantConfigError(err)) return 422;
  return err.status || 500;
}

function buildCpsSnapshotForDb(cpsFormDraft, contractText) {
  return require('../modulos/cps/cps-gerar.service').buildCpsSnapshotForDb(cpsFormDraft, contractText);
}

async function listarPlanos(req, res) {
  try {
    const modelo = require('../modulos/cps/modelos-tenant').carregar(req.tenant?.slug);
    const marca = modelo ? await require('../modulos/cps/marca-escritorio.service').loadMarcaEscritorio(req.tenant?.slug) : null;
    return res.json({ plans: cpsService.listPlans(), modelo: modelo ? { id: modelo.id, version: modelo.version, permiteExcedentes: modelo.permiteExcedentes, organizacaoCrc: marca?.organizacao_crc || '' } : null });
  } catch (err) {
    logger.error('CPS_PLANOS', err.message, req);
    return res.status(500).json({ error: 'Erro ao listar planos.' });
  }
}

/**
 * Catálogos de serviços do CPS Contador e da licença da plataforma.
 * Frontend usa pra montar os checkboxes do modal. Lista cresce no backend, sem deploy do front.
 */
async function listarServicosContador(req, res) {
  try {
    return res.json({
      modulos: cpsService.CPS_CO_MODULOS,
      plataforma_modulos: cpsService.CPS_PLATAFORMA_MODULOS,
      plataforma_itens_padrao: cpsService.CPS_PLATAFORMA_ITENS_PADRAO,
      // Compat com versões anteriores do frontend (lista plana):
      servicos: cpsService.CPS_CO_SERVICOS_SAAS,
      modelo_contador_id: cpsService.CPS_CO_MODELO_CONTADOR_ID,
    });
  } catch (err) {
    logger.error('CPS_CO_MODULOS', err.message, req);
    return res.status(500).json({ error: 'Erro ao listar módulos do contador.' });
  }
}

async function preview(req, res) {
  const userId = req.user?.id;
  if (!userId) return res.status(401).json({ error: 'Não autenticado.' });
  const {
    empresa_id,
    plan_id,
    representante_nome,
    representante_cpf,
    representante_endereco,
    representante_qualificacao,
    valor_mensal,
    funcionarios_max,
    regime_contratacao,
    quantidade_funcionarios_folha,
    data_inicio_vigencia,
    data_assinatura,
    dia_vencimento_honorarios,
    pagamento_metodo,
    cps_form_draft,
    cps_variant,
    servicos_contador,
    contador_itens,
    dia_visita_semanal,
    plataforma_itens,
    valor_implantacao,
  } = req.body || {};
  const eid = parseInt(empresa_id, 10);
  // Sem CPS_TRES_VARIANTES_SLUGS, o escritório fica no modelo único cps_ci.
  const variantNorm = cpsService.resolverVarianteCpsParaTenant(cps_variant, req.tenant);
  const ehContador = variantNorm === cpsService.CPS_VARIANT_CO;
  const ehPlataforma = variantNorm === cpsService.CPS_VARIANT_PLATAFORMA;
  const ehContratoLivre = ehContador || ehPlataforma;
  if (isNaN(eid)) {
    return res.status(400).json({ error: 'Informe empresa_id.' });
  }
  if (!ehContratoLivre) {
    if (!plan_id) {
      return res.status(400).json({ error: 'Informe plan_id.' });
    }
    if (plan_id !== cpsService.CPS_PLAN_CUSTOM_ID && !cpsService.getPlan(plan_id)) {
      return res.status(400).json({ error: 'Plano inválido.' });
    }
  }
  try {
    const empresa = await empresasService.buscarPorId(eid, userId);
    if (!empresa) return res.status(404).json({ error: 'Empresa não encontrada.' });
    const overrides = {
      escopo_contrato: req.body?.escopo_contrato,
      valor_escalonado: req.body?.valor_escalonado,
      organizacao_crc: req.body?.organizacao_crc,
      representante_nome,
      representante_cpf,
      representante_endereco,
      representante_qualificacao,
      valor_mensal,
      funcionarios_max,
      regime_contratacao,
      quantidade_funcionarios_folha,
      data_inicio_vigencia,
      data_assinatura,
      dia_vencimento_honorarios,
      pagamento_metodo,
      cps_variant: variantNorm,
      servicos_contador,
      contador_itens,
      dia_visita_semanal,
      plataforma_itens,
      valor_implantacao,
      tenantSlug: req.tenant?.slug,
    };
    const text = await cpsService.buildContractText({
      empresa,
      planId: plan_id || (ehPlataforma ? cpsService.CPS_PLATAFORMA_MODELO_ID : cpsService.CPS_CO_MODELO_CONTADOR_ID),
      overrides,
    });
    if (ehContratoLivre) {
      const v = parseFloat(String(valor_mensal ?? '').replace(/\s/g, '').replace(',', '.'));
      const valor = Number.isNaN(v) ? 0 : v;
      try {
        await empresasService.persistCpsSnapshot(eid, userId, buildCpsSnapshotForDb(cps_form_draft, text));
      } catch (persistErr) {
        logger.error('CPS_SNAPSHOT_PREVIEW_CO', persistErr.message, req);
      }
      return res.json({
        text,
        plan: {
          id: plan_id || (ehPlataforma ? cpsService.CPS_PLATAFORMA_MODELO_ID : cpsService.CPS_CO_MODELO_CONTADOR_ID),
          label: (() => {
            const itens = ehPlataforma
              ? (Array.isArray(plataforma_itens) ? plataforma_itens : [])
              : (Array.isArray(contador_itens) ? contador_itens
                : Array.isArray(servicos_contador) ? servicos_contador : []);
            return itens.length
              ? `${ehPlataforma ? 'Plataforma' : 'Contador'} — ${itens.length} item(ns) contratado(s)`
              : `${ehPlataforma ? 'Plataforma' : 'Contador'} — escopo aberto sob demanda`;
          })(),
          valor,
          valor_formatado: cpsService.formatMoney(valor),
          max_funcionarios: null,
        },
      });
    }
    const resolved = cpsService.resolvePlanForContract(plan_id, overrides);
    try {
      await empresasService.persistCpsSnapshot(eid, userId, buildCpsSnapshotForDb(cps_form_draft, text));
    } catch (persistErr) {
      logger.error('CPS_SNAPSHOT_PREVIEW', persistErr.message, req);
    }
    return res.json({
      text,
      plan: {
        id: plan_id,
        label: resolved.label,
        valor: resolved.valor,
        valor_formatado: cpsService.formatMoney(resolved.valor),
        max_funcionarios: resolved.maxFuncionarios,
      },
    });
  } catch (err) {
    logger.error('CPS_PREVIEW', err.message, req);
    if (isCpsTenantConfigError(err)) {
      return res.status(422).json({ error: err.message, code: err.code });
    }
    const status = /Plano|Plataforma|servi[cç]o|implanta[cç][aã]o|valor_mensal|funcionarios|Dia de vencimento/i.test(err.message) ? 400 : 500;
    return res.status(status).json({ error: err.message || 'Erro ao gerar CPS.' });
  }
}

function safeFilenamePart(s) {
  return String(s || 'cps').replace(/[^\w.-]+/g, '_').slice(0, 80);
}

async function pdf(req, res) {
  const userId = req.user?.id;
  if (!userId) return res.status(401).json({ error: 'Não autenticado.' });
  const {
    empresa_id,
    plan_id,
    contract_text,
    representante_nome,
    representante_cpf,
    representante_endereco,
    representante_qualificacao,
    valor_mensal,
    funcionarios_max,
    regime_contratacao,
    quantidade_funcionarios_folha,
    data_inicio_vigencia,
    data_assinatura,
    dia_vencimento_honorarios,
    pagamento_metodo,
    cps_form_draft,
    cps_variant,
    servicos_contador,
    contador_itens,
    dia_visita_semanal,
    plataforma_itens,
    valor_implantacao,
  } = req.body || {};
  const eid = parseInt(empresa_id, 10);
  // Sem CPS_TRES_VARIANTES_SLUGS, o escritório fica no modelo único cps_ci.
  const variantNorm = cpsService.resolverVarianteCpsParaTenant(cps_variant, req.tenant);
  const ehContador = variantNorm === cpsService.CPS_VARIANT_CO;
  const ehPlataforma = variantNorm === cpsService.CPS_VARIANT_PLATAFORMA;
  const ehContratoLivre = ehContador || ehPlataforma;
  if (isNaN(eid)) {
    return res.status(400).json({ error: 'empresa_id inválido.' });
  }
  try {
    const empresa = await empresasService.buscarPorId(eid, userId);
    if (!empresa) return res.status(404).json({ error: 'Empresa não encontrada.' });

    const overrides = {
      escopo_contrato: req.body?.escopo_contrato,
      valor_escalonado: req.body?.valor_escalonado,
      organizacao_crc: req.body?.organizacao_crc,
      representante_nome,
      representante_cpf,
      representante_endereco,
      representante_qualificacao,
      valor_mensal,
      funcionarios_max,
      regime_contratacao,
      quantidade_funcionarios_folha,
      data_inicio_vigencia,
      data_assinatura,
      dia_vencimento_honorarios,
      pagamento_metodo,
      cps_variant: variantNorm,
      servicos_contador,
      contador_itens,
      dia_visita_semanal,
      plataforma_itens,
      valor_implantacao,
      tenantSlug: req.tenant?.slug,
    };

    let text = typeof contract_text === 'string' ? contract_text.trim() : '';
    if (!text) {
      if (!ehContratoLivre && !plan_id) {
        return res.status(400).json({ error: 'Informe contract_text gerado ou plan_id para montar o CPS.' });
      }
      if (!ehContratoLivre && plan_id !== cpsService.CPS_PLAN_CUSTOM_ID && !cpsService.getPlan(plan_id)) {
        return res.status(400).json({ error: 'Plano inválido.' });
      }
      text = await cpsService.buildContractText({
        empresa,
        planId: plan_id || (ehPlataforma
          ? cpsService.CPS_PLATAFORMA_MODELO_ID
          : (ehContador ? cpsService.CPS_CO_MODELO_CONTADOR_ID : null)),
        overrides,
      });
    }

    const buffer = await cpsService.generatePdfBuffer(text, {
      variant: variantNorm,
      empresa,
      overrides,
      tenantSlug: req.tenant?.slug,
    });
    try {
      await empresasService.persistCpsSnapshot(eid, userId, buildCpsSnapshotForDb(cps_form_draft, text));
    } catch (persistErr) {
      logger.error('CPS_SNAPSHOT_PDF', persistErr.message, req);
    }
    const cnpjPart = safeFilenamePart(cpsService.formatCnpj(empresa.cnpj).replace(/\D/g, ''));
    const fname = `CPS-${cnpjPart}-${new Date().toISOString().slice(0, 10)}.pdf`;
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `attachment; filename="${fname}"`);
    return res.send(Buffer.from(buffer));
  } catch (err) {
    logger.error('CPS_PDF', err.message, req);
    if (isCpsTenantConfigError(err)) {
      return res.status(422).json({ error: err.message, code: err.code });
    }
    return res.status(statusErroCps(err)).json({ error: err.message || 'Erro ao gerar PDF.' });
  }
}

module.exports = {
  listarPlanos,
  listarServicosContador,
  preview,
  pdf,
};
