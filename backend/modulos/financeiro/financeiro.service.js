/**
 * Financeiro — receita recorrente do escritório a partir do CPS de cada empresa.
 *
 * Fonte do valor: empresas.cps_snapshot (JSON criptografado) → draft do formulário
 * "Gerar CPS". O honorário mensal vem do plano (CPS_PLANS) ou do valor personalizado;
 * o dia de vencimento vem de draft.diaVencimentoHonorarios (padrão 20, cláusula 7ª).
 *
 * A cláusula oitava prevê um honorário extra em dezembro (13º), refletido na projeção anual.
 */
const { pool } = require('../../config/database');
const { decryptSensitiveFieldsArray } = require('../../utils/encryptFields');
const cpsService = require('../cps/cps.service');
const { isEmpresaSandbox } = require('../../utils/empresa-sandbox');

const REGIME_LABELS = {
  simples_nacional: 'Simples Nacional',
  simples: 'Simples Nacional',
  mei: 'MEI',
  lucro_presumido: 'Lucro Presumido',
  lucro_real: 'Lucro Real',
  pessoa_fisica: 'Pessoa física',
};

function regimeLabel(raw) {
  if (!raw) return '—';
  const key = String(raw).trim().toLowerCase();
  return REGIME_LABELS[key] || String(raw);
}

/** Rótulos dos 3 modelos, quando CPS_TRES_VARIANTES_SLUGS libera o seletor. */
const VARIANT_LABELS_CI = {
  cps_3d: 'Portal + contabilidade',
  cps_ci: 'Contabilidade',
  cps_co: 'Apoio administrativo',
};

/** Demais tenants: um único modelo de contabilidade — zero marca CI/portal. */
const VARIANT_LABELS_GENERICO = {
  cps_3d: 'Contabilidade',
  cps_ci: 'Contabilidade',
  cps_co: 'Contabilidade',
};

/**
 * Labels de variante conforme o tenant.
 * @param {{ slug?: string }|null|undefined} tenant
 */
function variantLabelsParaTenant(tenant) {
  return cpsService.tenantTemTresVariantesCps(tenant)
    ? VARIANT_LABELS_CI
    : VARIANT_LABELS_GENERICO;
}

/** Normaliza o cps_snapshot (string JSON ou objeto) para objeto. */
function parseSnapshot(raw) {
  if (!raw) return null;
  if (typeof raw === 'object') return raw;
  if (typeof raw === 'string') {
    try {
      return JSON.parse(raw);
    } catch (_) {
      return null;
    }
  }
  return null;
}

/**
 * Resolve honorário + rótulo do plano.
 * @param {object|null} draft
 * @param {{ slug?: string }|null|undefined} [tenant] — para tirar "Portal" / marca CI em tenant terceiro
 */
function resolverHonorario(draft, tenant) {
  if (!draft || typeof draft !== 'object') return null;
  // CPS Contador (cps_co): valor livre no campo contadorValor; sem plano.
  if (draft.cpsVariant === 'cps_co') {
    const v = parseFloat(String(draft.contadorValor ?? '').replace(/\s/g, '').replace(',', '.'));
    if (Number.isNaN(v) || v <= 0) return null;
    const itens = Array.isArray(draft.contadorItens)
      ? draft.contadorItens
      : (Array.isArray(draft.contadorServicos) ? draft.contadorServicos : []);
    const label = itens.length
      ? `Contador — ${itens.length} item(ns) selecionado(s)`
      : 'Contador — escopo aberto sob demanda';
    return { valor: v, label, maxFuncionarios: null };
  }
  if (!draft.planId) return null;
  try {
    const resolved = cpsService.resolvePlanForContract(draft.planId, {
      valor_mensal: draft.valorCustom,
      funcionarios_max: draft.funcionariosCustom,
    });
    const variant = variantDoDraft(draft);
    // Catálogo CI fala "Portal + contabilidade"; em cps_ci / tenant sem 3 modelos → Contabilidade.
    let label = typeof cpsService.adaptPlanLabelForVariant === 'function'
      ? cpsService.adaptPlanLabelForVariant(resolved.label, variant)
      : resolved.label;
    if (!cpsService.tenantTemTresVariantesCps(tenant) && draft.planId === cpsService.CPS_PLAN_CUSTOM_ID) {
      // Tabela Financeiro: texto curto, sem portal / sem prosa de folha.
      label = `Contabilidade — ${cpsService.formatMoney(resolved.valor)}/mês`;
    }
    return { ...resolved, label };
  } catch (_) {
    return null;
  }
}

/** Dia de vencimento dos honorários (cláusula 7ª). Padrão 20; faixa válida 1–31. */
function resolverDiaVencimento(draft) {
  const n = parseInt(String(draft?.diaVencimentoHonorarios ?? '').replace(/\D/g, ''), 10);
  if (Number.isNaN(n) || n < 1 || n > 31) return 20;
  return n;
}

function variantDoDraft(draft) {
  const v = draft?.cpsVariant;
  if (v === 'cps_co') return 'cps_co';
  if (v === 'cps_ci') return 'cps_ci';
  return 'cps_3d';
}

/**
 * CNPJs que não entram no Financeiro. A lista fica em
 * FINANCEIRO_EXCLUIR_CNPJS ou CPS_CONTRATADO_CNPJ. Vazio = nenhum excluído.
 */
function cnpjsExcluidos() {
  const raw =
    process.env.FINANCEIRO_EXCLUIR_CNPJS ||
    process.env.CPS_CONTRATADO_CNPJ ||
    '';
  return new Set(
    String(raw)
      .split(',')
      .map((c) => c.replace(/\D/g, ''))
      .filter((c) => c.length === 14)
  );
}

function incrementar(mapa, chave, rotulo, valor) {
  if (!mapa[chave]) mapa[chave] = { chave, rotulo, quantidade: 0, total: 0 };
  mapa[chave].quantidade += 1;
  mapa[chave].total += valor;
}

/**
 * Carteira financeira do usuário: linha por empresa + KPIs agregados.
 * @param {number} userId
 * @param {{ slug?: string }|null|undefined} [tenant]
 */
async function resumoCarteira(userId, tenant) {
  const mostraModelosCps = cpsService.tenantTemTresVariantesCps(tenant);
  const variantLabels = variantLabelsParaTenant(tenant);

  const result = await pool.query(
    `SELECT e.id, e.cnpj, e.tipo_pessoa, e.cpf, e.razao_social, e.nome_fantasia, e.regime_tributario,
            e.municipio, e.uf, e.cps_snapshot, e.observacao,
            COALESCE(to_jsonb(e)->>'status_cliente', 'ativo') AS status_cliente
     FROM empresas e
     ORDER BY e.razao_social`
  );
  const todasRows = decryptSensitiveFieldsArray('empresas', result.rows);
  const excluidos = cnpjsExcluidos();
  // Sem sandbox: MOCK SN/LP não entram em MRR nem na tabela.
  const rows = todasRows.filter(
    (r) =>
      !excluidos.has(String(r.cnpj || '').replace(/\D/g, '')) &&
      !isEmpresaSandbox(r)
  );

  const empresas = [];
  const porPlano = {};
  const porVariante = {};
  const porRegime = {};

  let mrr = 0;
  let comCps = 0;

  for (const row of rows) {
    const snap = parseSnapshot(row.cps_snapshot);
    const draft = snap?.draft || null;
    const honorario = resolverHonorario(draft, tenant);
    const temContrato = !!(snap && (snap.contract_text || draft));
    const valorMensal = honorario ? Number(honorario.valor) || 0 : 0;
    const temCps = honorario != null && valorMensal > 0;
    const diaVencimento = resolverDiaVencimento(draft);
    const variant = variantDoDraft(draft);

    const statusCliente = row.status_cliente || 'ativo';
    const incluidoNaReceita = statusCliente === 'ativo';

    if (temCps && incluidoNaReceita) {
      mrr += valorMensal;
      comCps += 1;
      incrementar(porPlano, draft.planId || `sem_plano:${variant}`, honorario.label, valorMensal);
      if (mostraModelosCps) {
        incrementar(porVariante, variant, variantLabels[variant], valorMensal);
      }
      incrementar(porRegime, String(row.regime_tributario || 'sem_regime'), regimeLabel(row.regime_tributario), valorMensal);
    }

    empresas.push({
      empresaId: row.id,
      statusCliente,
      incluidoNaReceita,
      cnpj: row.cnpj,
      cpf: row.cpf,
      tipoPessoa: row.tipo_pessoa || 'PJ',
      razaoSocial: row.razao_social || null,
      nomeFantasia: row.nome_fantasia || null,
      municipio: row.municipio || null,
      uf: row.uf || null,
      regime: row.regime_tributario || null,
      regimeLabel: regimeLabel(row.regime_tributario),
      temCps,
      temContrato,
      planoId: temCps ? draft.planId : null,
      planoLabel: temCps ? honorario.label : null,
      variant,
      variantLabel: variantLabels[variant],
      valorMensal,
      diaVencimento,
      atualizadoEm: snap?.updated_at || null,
    });
  }

  // Ordena: quem tem CPS e maior valor primeiro; sem CPS no fim.
  empresas.sort((a, b) => {
    if (a.incluidoNaReceita !== b.incluidoNaReceita) return a.incluidoNaReceita ? -1 : 1;
    if (a.temCps !== b.temCps) return a.temCps ? -1 : 1;
    return b.valorMensal - a.valorMensal;
  });

  const totalEmpresas = empresas.filter((e) => e.incluidoNaReceita).length;
  const semCps = totalEmpresas - comCps;
  const ticketMedio = comCps > 0 ? mrr / comCps : 0;
  const receitaAnual = mrr * 12;
  const decimoTerceiro = mrr; // cláusula 8ª: 1 honorário extra em dezembro
  const receitaAnualCom13 = mrr * 13;

  const ordenarBreakdown = (mapa) =>
    Object.values(mapa).sort((a, b) => b.total - a.total);

  return {
    mostraModelosCps,
    kpis: {
      mrr,
      receitaAnual,
      receitaAnualCom13,
      decimoTerceiro,
      ticketMedio,
      totalEmpresas,
      totalCarteira: empresas.length,
      inativos: empresas.filter((e) => e.statusCliente === 'inativo').length,
      inadimplentes: empresas.filter((e) => e.statusCliente === 'inadimplente').length,
      comCps,
      semCps,
    },
    breakdown: {
      porPlano: ordenarBreakdown(porPlano),
      porVariante: mostraModelosCps ? ordenarBreakdown(porVariante) : [],
      porRegime: ordenarBreakdown(porRegime),
    },
    empresas,
  };
}

/**
 * Extrai honorário/plano do snapshot CPS (uso no Consultor e dados_empresa).
 * @param {unknown} snap
 * @param {{ slug?: string }|null|undefined} [tenant]
 */
function extrairHonorarioCps(snap, tenant) {
  const parsed = parseSnapshot(snap);
  const draft = parsed?.draft || null;
  const honorario = resolverHonorario(draft, tenant);
  const valorMensal = honorario ? Number(honorario.valor) || 0 : 0;
  const labels = variantLabelsParaTenant(tenant);
  return {
    temCps: honorario != null && valorMensal > 0,
    valorMensal,
    planoLabel: honorario?.label || null,
    planoId: draft?.planId || null,
    diaVencimento: resolverDiaVencimento(draft),
    variant: variantDoDraft(draft),
    variantLabel: labels[variantDoDraft(draft)],
    temContrato: !!(parsed && (parsed.contract_text || draft)),
    atualizadoEm: parsed?.updated_at || null,
  };
}

module.exports = {
  resumoCarteira,
  regimeLabel,
  extrairHonorarioCps,
  /** @deprecated use variantLabelsParaTenant — mantido p/ Consultor legado */
  VARIANT_LABELS: VARIANT_LABELS_CI,
  variantLabelsParaTenant,
};
