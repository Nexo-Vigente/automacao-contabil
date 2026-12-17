/**
 * Enquadramento LC 214 (leve) p/ PDF v2 — **só catálogo v2**.
 * Sem reforma-enquadramento.service / PERFIS / catálogo legado.
 */
'use strict';

const {
  statusCnaeCatalogo,
  resolverEnquadramentoCatalogoV2,
} = require('./catalogo-cnae-status-v2');
const {
  listarCnaesEmpresaV2,
  empresaParaMotorV2,
  onlyDigits,
} = require('./classificar-cnae-v2');

function nomeDoCnae(dig, empresa, cat, ativLinha) {
  if (cat?.nome) return cat.nome;
  if (cat?.nomeCompleto) {
    return String(cat.nomeCompleto).replace(/^\d[\d.\-\/]*\s*[—\-]\s*/i, '').trim();
  }
  if (ativLinha?.descricao) return ativLinha.descricao;
  const ativ = (empresa?.atividades || []).find((a) => onlyDigits(a.codigo) === dig);
  if (ativ?.descricao) return ativ.descricao;
  return null;
}

function badgeDoCatalogo(res) {
  if (res.mapaStatus === 'duvida') {
    return { tipo: 'duvida', label: 'Dúvida' };
  }
  if (res.mapaStatus === 'excluido') {
    return null;
  }
  const f = Number(res.fatorAliquota);
  if (Number.isFinite(f) && f < 1) {
    return { tipo: 'classificado_redutor', label: 'Classificado com redutor' };
  }
  return { tipo: 'classificado_sem_redutor', label: 'Classificado sem redutor setorial' };
}

function aliquotasDeFator(fator) {
  const ref = require('../reforma-simulacao.service').aliquotaReferenciaPadrao();
  const f = Number(fator);
  if (!Number.isFinite(f)) {
    return { aliquotaReferencia: ref, aliquotaEfetiva: null };
  }
  return {
    aliquotaReferencia: ref,
    aliquotaEfetiva: {
      total: Math.round(ref.total * f * 100) / 100,
      cbs: Math.round(ref.cbs * f * 100) / 100,
      ibs: Math.round(ref.ibs * f * 100) / 100,
    },
  };
}

function montarRamoBase(dig, empresa, cruz, em = null) {
  const res = resolverEnquadramentoCatalogoV2(dig);
  const cat = res.cat || statusCnaeCatalogo(dig);
  const aliq = aliquotasDeFator(res.fatorAliquota);
  return {
    cnae: dig,
    cnaeNome: nomeDoCnae(dig, empresa, cat, cruz || em),
    perfilId: res.perfilId,
    perfilNome: res.perfilNome,
    artigosLabel: res.artigosLabel,
    artigos: res.artigos,
    artigoPrincipal: res.artigos[0] || '16',
    baseLegal: res.baseLegal,
    resumoTecnico: null,
    fatorAliquota: res.fatorAliquota,
    reducaoPct: res.reducaoPct,
    aliquotaReferencia: aliq.aliquotaReferencia,
    aliquotaEfetiva: aliq.aliquotaEfetiva,
    receitaEmissao: Number(em?.receita) || Number(cruz?.receitaEmissao) || 0,
    notas: Number(em?.notas) || 0,
    tipoEmissao: em?.tipo || null,
    codigos: Array.isArray(em?.codigos) ? em.codigos : [],
    codigosDetalhe: Array.isArray(em?.codigosDetalhe) ? em.codigosDetalhe : [],
    ncms: Array.isArray(em?.ncms) ? em.ncms : [],
    mapaStatus: res.mapaStatus,
    badge: badgeDoCatalogo(res),
    flagTexto: cat?.flagTexto || null,
    creditoAdquirente: true,
    efeitoCredito: null,
    desfecho: res.fatorAliquota < 1 ? 'enquadrado_com_redutor' : 'enquadrado_sem_redutor',
    confirmacaoAnexo: null,
    origemEnq: res.origem,
    incisoCatalogo: res.inciso || null,
  };
}

function cruzarCadastroComEmissao(atividades, receitaPorCnae) {
  return (atividades || []).map((a) => {
    const dig = onlyDigits(a.cnae || a.cnaeUsado).slice(0, 7);
    const rec = dig && receitaPorCnae ? Number(receitaPorCnae[dig]) || 0 : 0;
    return {
      ...a,
      cnae: dig,
      cnaeUsado: dig,
      receitaEmissao: rec,
      ativoEmissao: rec > 0,
    };
  });
}

function montarRamos({ empresa, atividadesCruzadas, emissao }) {
  const porDig = new Map();
  for (const lin of emissao?.linhas || []) {
    if (!lin?.cnae || !(Number(lin.receita) > 0)) continue;
    const prev = porDig.get(lin.cnae);
    if (!prev || Number(lin.receita) > Number(prev.receita)) porDig.set(lin.cnae, lin);
  }

  const cruzByCnae = new Map(
    (atividadesCruzadas || [])
      .map((a) => [onlyDigits(a.cnae || a.cnaeUsado).slice(0, 7), a])
      .filter(([d]) => d),
  );

  const digs = [...porDig.keys()];
  if (!digs.length) return [];

  return digs
    .map((dig) => {
      const em = porDig.get(dig);
      const cruz = cruzByCnae.get(dig) || null;
      return montarRamoBase(dig, empresa, cruz, em);
    })
    .sort((a, b) => b.receitaEmissao - a.receitaEmissao);
}

/**
 * @param {{
 *   empresa?: object,
 *   emissaoCnae?: object|null,
 * }} p
 */
function montarEnquadramentoLeve(p = {}) {
  const empresa = p.empresa || {};
  const emissao = p.emissaoCnae || null;
  const atividades = listarCnaesEmpresaV2(empresa);
  const temEmissao = !!(emissao?.linhas?.length);
  const receitaPorCnae = emissao?.receitaPorCnae || null;

  const atividadesCruzadas = temEmissao && receitaPorCnae
    ? cruzarCadastroComEmissao(atividades, receitaPorCnae)
    : atividades.map((a) => ({ ...a, receitaEmissao: 0, ativoEmissao: false }));

  let ramos = montarRamos({ empresa, atividadesCruzadas, emissao });

  const digsJa = new Set(ramos.map((r) => onlyDigits(r.cnae).slice(0, 7)).filter(Boolean));
  for (const cruz of atividadesCruzadas || []) {
    const dig = onlyDigits(cruz.cnae || cruz.cnaeUsado).slice(0, 7);
    if (!dig || digsJa.has(dig)) continue;
    digsJa.add(dig);
    const ramo = montarRamoBase(dig, empresa, cruz, null);
    ramo.semFaturamento = true;
    ramos.push(ramo);
  }

  for (const ativ of empresa.atividades || []) {
    const dig = onlyDigits(ativ.codigo).slice(0, 7);
    if (!dig || digsJa.has(dig)) continue;
    digsJa.add(dig);
    const ramo = montarRamoBase(dig, empresa, ativ, null);
    ramo.semFaturamento = true;
    ramos.push(ramo);
  }

  ramos = ramos.sort((a, b) => {
    const fa = Number(a.receitaEmissao) > 0 ? 1 : 0;
    const fb = Number(b.receitaEmissao) > 0 ? 1 : 0;
    if (fb !== fa) return fb - fa;
    return (Number(b.receitaEmissao) || 0) - (Number(a.receitaEmissao) || 0);
  });

  if (!ramos.length) {
    const dig = onlyDigits(empresa.cnae_principal).slice(0, 7);
    if (dig) ramos.push(montarRamoBase(dig, empresa, null, null));
  }

  const ramoAtivo = ramos.find((r) => Number(r.receitaEmissao) > 0) || ramos[0] || null;
  const enqV2 = ramoAtivo
    ? {
      perfilId: ramoAtivo.perfilId,
      perfilNome: ramoAtivo.perfilNome,
      artigos: ramoAtivo.artigos,
      artigosLabel: ramoAtivo.artigosLabel,
      baseLegal: ramoAtivo.baseLegal,
      fatorAliquota: ramoAtivo.fatorAliquota,
      reducaoPct: ramoAtivo.reducaoPct,
      aliquotaReferencia: ramoAtivo.aliquotaReferencia,
      aliquotaEfetiva: ramoAtivo.aliquotaEfetiva,
      desfecho: ramoAtivo.desfecho,
      cnaeUsado: ramoAtivo.cnae,
      origem: ramoAtivo.origemEnq,
      creditoAdquirente: true,
      hibridoCompetitivo: true,
      simulavel: true,
    }
    : null;

  const fator = enqV2?.fatorAliquota;
  const fatorNum = fator != null && Number.isFinite(Number(fator)) ? Number(fator) : null;

  return {
    enquadramento: enqV2,
    atividades: atividadesCruzadas,
    ramos,
    fatorAliquota: fatorNum,
    creditoAdquirente: enqV2?.creditoAdquirente !== false,
    hibridoCompetitivo: enqV2?.hibridoCompetitivo !== false,
    simulavel: !!enqV2,
    mapeado: !!enqV2,
    regime: empresa.regime || empresa.regimeLabel || null,
    regimeLabel: empresa.regimeLabel || null,
    origem: temEmissao ? 'emissao' : 'cadastro',
  };
}

module.exports = {
  montarEnquadramentoLeve,
  empresaParaMotor: empresaParaMotorV2,
};
