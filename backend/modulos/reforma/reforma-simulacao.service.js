/**
 * Motor de simulação da Reforma Tributária — Simples Nacional: normal × híbrido.
 *
 * @module modulos/reforma/reforma-simulacao
 */
const path = require('path');
const fs = require('fs');

const DATA_DIR = path.join(__dirname, '..', '..', 'data');

let _params = null;
function getParams() {
  if (_params) return _params;
  const p = path.join(DATA_DIR, 'reforma_tributaria', 'parametros_motor.json');
  _params = JSON.parse(fs.readFileSync(p, 'utf8'));
  return _params;
}

function round2(n) {
  return Math.round((Number(n) + Number.EPSILON) * 100) / 100;
}

function labelIcmsIss(rep) {
  const icms = Number(rep?.icms) || 0;
  const iss = Number(rep?.iss) || 0;
  if (icms > 0 && iss > 0) return 'ICMS/ISS';
  if (iss > 0) return 'ISS';
  if (icms > 0) return 'ICMS';
  return 'ICMS/ISS';
}

function fundirLabelIcmsIss(labels) {
  const set = new Set((labels || []).filter(Boolean));
  if (set.has('ICMS/ISS') || (set.has('ICMS') && set.has('ISS'))) return 'ICMS/ISS';
  if (set.has('ISS')) return 'ISS';
  if (set.has('ICMS')) return 'ICMS';
  return 'ICMS/ISS';
}

/**
 * Fatias da sobra do DAS (o que continua no Simples no híbrido).
 * Renda/folha (fica) nunca sai. ICMS/ISS saem na proporção do ibs_fator.
 * IPI (Anexo II) não entra em removidoDAS — permanece na sobra.
 */
function partesSobraDas({ rep, ibsFator, dasAnual, receita }) {
  const fIbs = Number(ibsFator) || 0;
  const das = Number(dasAnual) || 0;
  const rec = Number(receita) || 0;
  const rendaAnual = das * ((Number(rep?.fica) || 0) / 100);
  const icmsIssAnual = das
    * (((Number(rep?.icms) || 0) + (Number(rep?.iss) || 0)) / 100)
    * (1 - fIbs);
  const ipiAnual = das * ((Number(rep?.ipi) || 0) / 100);
  const rate = (anual) => (rec > 0 ? round2((anual / rec) * 100) : 0);
  return {
    dasSobraRendaRatePct: rate(rendaAnual),
    dasSobraIcmsIssRatePct: rate(icmsIssAnual),
    dasSobraIpiRatePct: rate(ipiAnual),
    dasSobraIcmsIssLabel: labelIcmsIss(rep),
  };
}

const SOBRA_NULA = {
  dasSobraAnual: null,
  dasSobraRatePct: null,
  dasSobraRendaRatePct: null,
  dasSobraIcmsIssRatePct: null,
  dasSobraIpiRatePct: null,
  dasSobraIcmsIssLabel: null,
};

function fPctSobra(n) {
  return `${(Number(n) || 0).toFixed(2).replace('.', ',')}%`;
}

/** HTML da sobra: `+ sobra 5,05% (IRPJ/CSLL/CPP 3,05% · ISS 2,00%)`. */
function htmlSobraDetalhe(row) {
  if (row?.dasSobraRatePct == null) return '';
  const tot = fPctSobra(row.dasSobraRatePct);
  const visivel = (n) => Number.isFinite(Number(n)) && Number(n) > 0.004;
  const parts = [];
  if (visivel(row.dasSobraRendaRatePct)) {
    parts.push(`IRPJ/CSLL/CPP ${fPctSobra(row.dasSobraRendaRatePct)}`);
  }
  if (visivel(row.dasSobraIcmsIssRatePct)) {
    const lab = row.dasSobraIcmsIssLabel || 'ICMS/ISS';
    parts.push(`${lab} ${fPctSobra(row.dasSobraIcmsIssRatePct)}`);
  }
  if (visivel(row.dasSobraIpiRatePct)) {
    parts.push(`IPI ${fPctSobra(row.dasSobraIpiRatePct)}`);
  }
  if (!parts.length) {
    return `<span class="aliq-sobra"> + sobra ${tot}</span>`;
  }
  return `<span class="aliq-sobra"> + sobra ${tot}</span> <span class="aliq-sobra-det">(${parts.join(' · ')})</span>`;
}

/** Converte número em formato BR ("180.000,00" / "4,00%") para Number. */
function brToNum(s) {
  return Number(String(s == null ? '' : s).replace(/\./g, '').replace(',', '.').replace('%', '')) || 0;
}

let _simplesTab = null;
function getSimplesTabela() {
  if (_simplesTab) return _simplesTab;
  const p = path.join(DATA_DIR, 'regimes', 'simples_nacional_tabela.json');
  _simplesTab = JSON.parse(fs.readFileSync(p, 'utf8'));
  return _simplesTab;
}

/**
 * Calcula a alíquota efetiva do DAS a partir do RBT12 e do anexo (tabela do Simples, LC 123).
 * @returns {{ aliquotaEfetiva: number, faixa: number|null }}
 */
function aliquotaEfetivaSimples(rbt12, anexo) {
  const rb = Number(rbt12) || 0;
  if (!rb) return { aliquotaEfetiva: 0, faixa: null };
  const A = normalizarAnexo(anexo);
  const tab = getSimplesTabela();
  const anexoObj = (tab.anexos || []).find((a) => a.anexo === A);
  if (!anexoObj) return { aliquotaEfetiva: 0, faixa: null };
  const faixa =
    anexoObj.faixas.find((f) => rb >= brToNum(f.receita_bruta_12_meses_de) && rb <= brToNum(f.receita_bruta_12_meses_ate)) ||
    anexoObj.faixas[anexoObj.faixas.length - 1];
  const aliqNom = brToNum(faixa.aliquota_nominal) / 100;
  const pd = brToNum(faixa.valor_deduzir);
  const efetiva = ((rb * aliqNom - pd) / rb) * 100;
  return { aliquotaEfetiva: Math.max(0, round2(efetiva)), faixa: faixa.faixa };
}

/**
 * Resolve o IBS do cronograma sem converter uma alíquota legal fixa em
 * aproximação da referência estimada. `ibs_fator` permanece como fallback
 * para os anos de transição proporcional (2029 em diante).
 */
function resolverIbsCronograma(cronograma, referenciaIbs) {
  const referencia = Number(referenciaIbs) || 0;
  const absoluta = Number(cronograma?.ibs_aliquota_absoluta);
  if (Number.isFinite(absoluta) && absoluta >= 0) {
    return {
      aliquotaCheia: absoluta,
      fatorTransicao: referencia > 0 ? absoluta / referencia : 0,
    };
  }
  const fatorTransicao = Number(cronograma?.ibs_fator) || 0;
  return { aliquotaCheia: fatorTransicao * referencia, fatorTransicao };
}

/** Normaliza o anexo para 'I'..'V'. */
function normalizarAnexo(anexo) {
  const s = String(anexo || '').toUpperCase().trim();
  if (['I', 'II', 'III', 'IV', 'V'].includes(s)) return s;
 // "II+III" / "II + IV" — não colapsar em "IIIIII"→I
  if (/[+]/.test(s)) {
    const parts = s.split('+')
      .map((p) => p.replace(/[^IV]/g, ''))
      .filter((p) => ['I', 'II', 'III', 'IV', 'V'].includes(p));
    return parts[parts.length - 1] || 'I';
  }
  const roman = s.replace(/[^IV]/g, '');
  return ['I', 'II', 'III', 'IV', 'V'].includes(roman) ? roman : 'I';
}

/**
 * Base anual de consumo (IBS/CBS) na MESMA escala do DAS anual.
 * Se o PDF usa DAS do mês × 12, CBS/IBS também usa (receita do mês × 12).
 * Usar só o RBT12 curto (1–2 meses) com DAS×12 gerava híbrido R$ mentiroso.
 * LC 214 art. 41 §3 — IBS/CBS no regime regular incidem sobre as operações; a simulação
 * mensal do PDF compara na base do chip do mês (anualizada), não numa janela RBT12 incompleta.
 */
function receitaConsumoAnual({ receitaBruta12m, receitaMesReferencia, dasMesReferencia, aliquotaEfetivaDAS }) {
  const rbt12 = Number(receitaBruta12m) || 0;
  const dasMes = dasMesReferencia != null ? Number(dasMesReferencia) : null;
  const aliq = Number(aliquotaEfetivaDAS) || 0;
  let mes = receitaMesReferencia != null ? Number(receitaMesReferencia) : NaN;
  if (!(mes > 0) && dasMes != null && Number.isFinite(dasMes) && dasMes > 0 && aliq > 0) {
    mes = round2(dasMes / (aliq / 100));
  }
  if (dasMes != null && Number.isFinite(dasMes) && mes > 0) {
    return round2(mes * 12);
  }
  return rbt12;
}

/**
 * Crédito necessário para o híbrido empatar o Simples atual.
 * custo = dasReduzido + ibsCbsBruto − crédito  ⇒  crédito_eq = ibsCbsBruto − (dasAnual − dasReduzido)
 * fator = crédito_eq / ibsCbsBruto = 1 − (dasAnual − dasReduzido) / ibsCbsBruto
 * Informativo — não altera custo/recomendação. ibsCbsBruto=0 → null.
 */
function calcularFatorCreditoEquilibrio({ dasAnual, dasReduzido, ibsCbsBruto }) {
  const bruto = Number(ibsCbsBruto) || 0;
  if (!(bruto > 0)) return null;
  const dasA = Number(dasAnual) || 0;
  const dasR = Number(dasReduzido) || 0;
  const creditoEquilibrioAnual = bruto - (dasA - dasR);
  const fatorCreditoEquilibrio = 1 - (dasA - dasR) / bruto;
  return {
    fatorCreditoEquilibrio,
    creditoEquilibrioAnual: round2(creditoEquilibrioAnual),
    creditoEquilibrioMes: round2(creditoEquilibrioAnual / 12),
  };
}

/**
 * @param {number} fator 0–1 (pode ser <0 ou >1)
 * @param {number} percSetor % insumos default do setor (ex.: 55)
 */
function vereditoFatorCreditoEquilibrio(fator, percSetor) {
  const f = Number(fator);
  const setor = Math.min(100, Math.max(0, Number(percSetor) || 0));
  if (!(Number.isFinite(f))) {
    return { chave: 'n/a', texto: '—' };
  }
  if (f <= 0) {
    return { chave: 'empata_sem', texto: 'híbrido já empata/ganha mesmo sem crédito' };
  }
  const fatorPct = f * 100;
  if (fatorPct <= setor) {
    return { chave: 'alcance', texto: 'ao seu alcance — o híbrido pode empatar ou ganhar' };
  }
  if (f <= 1) {
    return { chave: 'dificil', texto: `difícil — acima do que o seu setor costuma creditar (~${round2(setor)}%)` };
  }
  return { chave: 'inalcancavel', texto: 'não alcançável — o híbrido sempre custará mais neste cenário' };
}

/**
 * Simula a reforma para uma empresa do Simples.
 * @param {object} inp
 * @param {number} [inp.dasMesReferencia] — DAS do mês (R$); se informado, custoNormal = este × 12 (alinha PDF)
 * @param {number} [inp.receitaMesReferencia] — fat. do mês do chip; se informado c/ DAS, CBS/IBS = mês×12
 * @param {boolean} [inp.creditoAdquirente] — false = art. 276 (cliente não credita)
 * @param {boolean} [inp.hibridoCompetitivo] — false = não empurrar híbrido por B2B
 * @param {object} [inp.reparticaoDas] — composição efetiva da fatia documental
 */
function simular(inp) {
  const params = getParams();
  const anexo = normalizarAnexo(inp.anexo);
  const rep = inp.reparticaoDas || params.reparticao_das[anexo];
  const ref = inp.aliquotaReferencia || params.aliquota_referencia;
  const fator = Math.min(1, Math.max(0, Number(inp.fatorAliquota != null ? inp.fatorAliquota : 1)));
  // Redutor setorial aplica sobre a referência (e sobre o −0,1 p.p. da CBS — art. 347 §1, proporcional).
  const refCbsCheia = Number(ref.cbs);
  const refIbsCheia = Number(ref.ibs);
  const creditoAdquirente = inp.creditoAdquirente !== false && inp.creditoAdquirente !== 0;
  const hibridoCompetitivo = inp.hibridoCompetitivo !== false && inp.hibridoCompetitivo !== 0;

  const rbt12 = Number(inp.receitaBruta12m) || 0;
  const aliqDAS = Number(inp.aliquotaEfetivaDAS) || 0;
  // Preferir DAS do mês × 12 (bate com o card “como está hoje”); fallback RBT12 × alíq.
  const dasMesRef = inp.dasMesReferencia != null ? Number(inp.dasMesReferencia) : null;
  const dasAnual = dasMesRef != null && Number.isFinite(dasMesRef)
    ? round2(dasMesRef * 12)
    : round2((aliqDAS / 100) * rbt12);
 // IBS/CBS na mesma escala do DAS anual
  const receita = receitaConsumoAnual({
    receitaBruta12m: rbt12,
    receitaMesReferencia: inp.receitaMesReferencia,
    dasMesReferencia: dasMesRef,
    aliquotaEfetivaDAS: aliqDAS,
  });
  // Tese de competitividade: preferir % que credita; fallback % B2B legado
  const percCreditaInp = inp.percCredita != null ? Number(inp.percCredita) : null;
  const percTese = Math.min(100, Math.max(0, percCreditaInp != null ? percCreditaInp : (Number(inp.percB2B) || 0))) / 100;
  const percB2B = Math.min(100, Math.max(0, Number(inp.percB2B) || 0)) / 100;
  const percIns = Math.min(100, Math.max(0, Number(inp.percInsumosCreditaveis) || 0)) / 100;

  const fracPisCofins = (rep.pis_cofins || 0) / 100;
  const fracIcmsIss = ((rep.icms || 0) + (rep.iss || 0)) / 100;

  const anos = Object.keys(params.cronograma).sort();
  const linhas = [];

  for (const ano of anos) {
    const c = params.cronograma[ano];

    if (!c.simples_pode_optar_efeito) {
      linhas.push({
        ano: Number(ano), fase: c.fase, hibridoDisponivel: false,
        custoNormal: round2(dasAnual),
        custoHibridoAbsorve: null, custoHibridoRepassa: null,
        deltaAbsorve: null, deltaRepassa: null,
        creditoClienteNormal: 0, creditoClienteHibrido: 0, ganhoCreditoCliente: 0, vantagemB2B: 0,
        ibsCbsRatePct: 0, cbsRatePct: 0, ibsRatePct: 0,
        ...SOBRA_NULA,
        obs: c.obs,
      });
      continue;
    }

    const ibsCronograma = resolverIbsCronograma(c, refIbsCheia);
    const removidoDAS = (c.pis_cofins_extinto ? fracPisCofins : 0)
      + fracIcmsIss * ibsCronograma.fatorTransicao;
    const dasReduzido = round2(dasAnual * (1 - removidoDAS));
    const dasSobraRatePct = receita > 0 ? round2((dasReduzido / receita) * 100) : null;
    const partesSobra = partesSobraDas({
      rep, ibsFator: ibsCronograma.fatorTransicao, dasAnual, receita,
    });

    // CBS: (referência + ajuste art. 347 em p.p.) × fator setorial × fator do ano
    const cbsPp = Number(c.cbs_pp_ajuste) || 0;
    const cbsRate = Math.max(0, round2(c.cbs_fator * (refCbsCheia + cbsPp) * fator));
    const ibsRate = round2(ibsCronograma.aliquotaCheia * fator);
    const ibsCbsRatePct = round2(cbsRate + ibsRate);
    const ibsCbsBruto = (ibsCbsRatePct / 100) * receita;
    const ibsCbsLiquido = ibsCbsBruto * (1 - percIns);

    const custoHibridoAbsorve = dasReduzido + ibsCbsLiquido;
    const custoHibridoRepassa = dasReduzido;

    const creditoClienteNormal = creditoAdquirente ? removidoDAS * dasAnual : 0;
    const creditoClienteHibrido = creditoAdquirente ? ibsCbsBruto : 0;
    const ganhoCreditoCliente = creditoClienteHibrido - creditoClienteNormal;
    const vantagemB2B = ganhoCreditoCliente * percTese;

 // Informativo: crédito necessário para empatar o Simples (não altera custo/reco)
    const eq = calcularFatorCreditoEquilibrio({ dasAnual, dasReduzido, ibsCbsBruto });

    linhas.push({
      ano: Number(ano), fase: c.fase, hibridoDisponivel: true,
      custoNormal: round2(dasAnual),
      custoHibridoAbsorve: round2(custoHibridoAbsorve),
      custoHibridoRepassa: round2(custoHibridoRepassa),
      deltaAbsorve: round2(custoHibridoAbsorve - dasAnual),
      deltaRepassa: round2(custoHibridoRepassa - dasAnual),
      creditoClienteNormal: round2(creditoClienteNormal),
      creditoClienteHibrido: round2(creditoClienteHibrido),
      ganhoCreditoCliente: round2(ganhoCreditoCliente),
      vantagemB2B: round2(vantagemB2B),
      ibsCbsRatePct: round2(ibsCbsRatePct),
      cbsRatePct: cbsRate,
      ibsRatePct: ibsRate,
      removidoDoDasPct: round2(removidoDAS * 100),
      dasSobraAnual: dasReduzido,
      dasSobraRatePct,
      ...partesSobra,
      ...(eq || {}),
      obs: c.obs,
    });
  }

  const refCbsEfetiva = round2(refCbsCheia * fator);
  const refIbsEfetiva = round2(refIbsCheia * fator);

  return {
    empresa: {
      anexo, anexoNome: rep.nome,
      receitaBruta12m: rbt12,
      receitaBaseConsumoAnual: receita,
      aliquotaEfetivaDAS: aliqDAS,
      percB2B: percB2B * 100,
      percCredita: percTese * 100,
      percInsumosCreditaveis: percIns * 100,
      fatorAliquota: fator, creditoAdquirente, hibridoCompetitivo,
    },
    aliquotaReferencia: {
      cbs: refCbsCheia, ibs: refIbsCheia, total: round2(refCbsCheia + refIbsCheia),
      status: ref.status || 'estimativa',
      efetivaAposFator: { cbs: refCbsEfetiva, ibs: refIbsEfetiva, total: round2(refCbsEfetiva + refIbsEfetiva), fator },
    },
    anos: linhas,
    recomendacao: recomendar(linhas, percTese, { creditoAdquirente, hibridoCompetitivo }),
    premissas: [
      'DAS do Simples normal tratado como constante (regras do Simples na transição dependem do CGSN).',
      `Alíquota de referência: CBS ${String(refCbsCheia).replace('.', ',')}% (cálculo do TCU para 2027, resolução do Senado pendente; demais anos projetados) + IBS ${String(refIbsCheia).replace('.', ',')}% (premissa do CGIBS, Res. CGIBS 14/2026) — LC 214 art. 349.`,
 'Base IBS/CBS alinhada ao DAS do mês × 12 (LC 214 art. 41 §3 — mesma escala do chip).',
      fator < 1
        ? `Alíquota efetiva da operação = (referência ± ajuste art. 347) × ${fator} (redução setorial proporcional).`
        : 'Sem redução setorial de alíquota identificada — usa referência cheia.',
      !creditoAdquirente
        ? 'Crédito ao adquirente VEDADO neste enquadramento (ex.: art. 276 — alimentação de bares/restaurantes).'
        : 'Adquirente PJ no regime regular pode se creditar (art. 47); adm. pública / imunes / não-contribuintes tipicamente não (arts. 9º, 26, 370).',
      '% que credita (heurística por nome do tomador) sustenta a tese do híbrido — não o % B2B bruto.',
      'Híbrido (art. 41 §3) é opção de competitividade — não indicação automática de economia.',
    ],
  };
}

/** Decisão usando 2033 (regime pleno) como âncora — percTese = % que credita (0–1). */
function recomendar(linhas, percTese, opts = {}) {
  const pleno = linhas.find((l) => l.ano === 2033) || linhas[linhas.length - 1];
  if (!pleno || !pleno.hibridoDisponivel) {
    return { decisao: 'simples_normal', motivo: 'Sem efeito de IBS/CBS no horizonte avaliado.', anoAncora: pleno?.ano };
  }
  const pct = percTese * 100;
  const creditoAdquirente = opts.creditoAdquirente !== false;
  const hibridoCompetitivo = opts.hibridoCompetitivo !== false;

  if (!creditoAdquirente || !hibridoCompetitivo) {
    return {
      decisao: 'simples_normal',
      anoAncora: 2033,
      motivo: `Neste enquadramento o adquirente ${!creditoAdquirente ? 'não se credita (ex.: art. 276)' : 'não ganha tese de competitividade'}. Indicação: permanecer no Simples normal.`,
    };
  }

  if (pct < 30) {
    return {
      decisao: 'simples_normal',
      anoAncora: 2033,
      motivo: `Pouca receita para clientes que creditam (~${round2(pct)}%). Governo, imunes e consumidor final não aproveitam crédito — híbrido sem vantagem competitiva. Indicação: Simples normal.`,
    };
  }
  if (pct < 60) {
    return {
      decisao: 'avaliar',
      anoAncora: 2033,
      motivo: `Parcela intermediária credita (~${round2(pct)}%). Candidata pela fatia que credita — confirmar com os clientes antes de optar (prazo 30/09/2026).`,
    };
  }
  return {
    decisao: 'avaliar',
    anoAncora: 2033,
    motivo: `Maior parte da receita para clientes que provavelmente creditam (~${round2(pct)}%). Candidata ao híbrido por competitividade (art. 41 §3), não por economia automática.`,
  };
}

/**
 * Simulação com várias fatias de DAS (ex.: II real + III cenário).
 * Normal = soma das fatias; híbrido = residual de cada fatia + IBS/CBS sobre a receita total.
 * @param {object} inp — mesmos campos de `simular`, mais `fatias: [{ anexo, dasMes }]`
 */
function simularFatias(inp) {
  const fatias = (inp.fatias || [])
    .map((f) => ({
      anexo: normalizarAnexo(f.anexo),
      dasMes: round2(Number(f.dasMes) || 0),
    }))
    .filter((f) => f.dasMes > 0 && f.anexo);
  if (!fatias.length) return simular(inp);

  const dasMesTotal = round2(fatias.reduce((s, f) => s + f.dasMes, 0));
  const anexoPrincipal = fatias.reduce((m, f) => (f.dasMes > m.dasMes ? f : m), fatias[0]).anexo;

  const params = getParams();
  const ref = inp.aliquotaReferencia || params.aliquota_referencia;
  const fator = Math.min(1, Math.max(0, Number(inp.fatorAliquota != null ? inp.fatorAliquota : 1)));
  const refCbsCheia = Number(ref.cbs);
  const refIbsCheia = Number(ref.ibs);
  const creditoAdquirente = inp.creditoAdquirente !== false && inp.creditoAdquirente !== 0;
  const hibridoCompetitivo = inp.hibridoCompetitivo !== false && inp.hibridoCompetitivo !== 0;
  const rbt12 = Number(inp.receitaBruta12m) || 0;
  const aliqDAS = Number(inp.aliquotaEfetivaDAS) || 0;
  const dasAnual = round2(dasMesTotal * 12);
 // Mesma escala DAS×12 × consumo (mês do chip)
  const receita = receitaConsumoAnual({
    receitaBruta12m: rbt12,
    receitaMesReferencia: inp.receitaMesReferencia,
    dasMesReferencia: dasMesTotal,
    aliquotaEfetivaDAS: aliqDAS,
  });
  const percCreditaInp = inp.percCredita != null ? Number(inp.percCredita) : null;
  const percTese = Math.min(100, Math.max(0, percCreditaInp != null ? percCreditaInp : (Number(inp.percB2B) || 0))) / 100;
  const percIns = Math.min(100, Math.max(0, Number(inp.percInsumosCreditaveis) || 0)) / 100;

  const anos = Object.keys(params.cronograma).sort();
  const linhas = [];

  for (const ano of anos) {
    const c = params.cronograma[ano];
    if (!c.simples_pode_optar_efeito) {
      linhas.push({
        ano: Number(ano), fase: c.fase, hibridoDisponivel: false,
        custoNormal: dasAnual,
        custoHibridoAbsorve: null, custoHibridoRepassa: null,
        deltaAbsorve: null, deltaRepassa: null,
        creditoClienteNormal: 0, creditoClienteHibrido: 0, ganhoCreditoCliente: 0, vantagemB2B: 0,
        ibsCbsRatePct: 0, cbsRatePct: 0, ibsRatePct: 0,
        ...SOBRA_NULA,
        obs: c.obs,
      });
      continue;
    }

    const ibsCronograma = resolverIbsCronograma(c, refIbsCheia);
    let dasReduzido = 0;
    let creditoClienteNormal = 0;
    let rendaAnual = 0;
    let icmsIssAnual = 0;
    let ipiAnual = 0;
    const labelsIcmsIss = [];
    for (const f of fatias) {
      const rep = params.reparticao_das[f.anexo] || params.reparticao_das.III;
      const fracPisCofins = (rep.pis_cofins || 0) / 100;
      const fracIcmsIss = ((rep.icms || 0) + (rep.iss || 0)) / 100;
      const removido = (c.pis_cofins_extinto ? fracPisCofins : 0)
        + fracIcmsIss * ibsCronograma.fatorTransicao;
      const dasAnualFatia = f.dasMes * 12;
      dasReduzido = round2(dasReduzido + dasAnualFatia * (1 - removido));
      if (creditoAdquirente) creditoClienteNormal = round2(creditoClienteNormal + removido * dasAnualFatia);
      rendaAnual += dasAnualFatia * ((Number(rep.fica) || 0) / 100);
      icmsIssAnual += dasAnualFatia * fracIcmsIss * (1 - ibsCronograma.fatorTransicao);
      ipiAnual += dasAnualFatia * ((Number(rep.ipi) || 0) / 100);
      labelsIcmsIss.push(labelIcmsIss(rep));
    }
    const dasSobraRatePct = receita > 0 ? round2((dasReduzido / receita) * 100) : null;
    const rateSobra = (anual) => (receita > 0 ? round2((anual / receita) * 100) : 0);

    const cbsPp = Number(c.cbs_pp_ajuste) || 0;
    const cbsRate = Math.max(0, round2(c.cbs_fator * (refCbsCheia + cbsPp) * fator));
    const ibsRate = round2(ibsCronograma.aliquotaCheia * fator);
    const ibsCbsRatePct = round2(cbsRate + ibsRate);
    const ibsCbsBruto = (ibsCbsRatePct / 100) * receita;
    const ibsCbsLiquido = ibsCbsBruto * (1 - percIns);
    const custoHibridoAbsorve = round2(dasReduzido + ibsCbsLiquido);
    const custoHibridoRepassa = dasReduzido;
    const creditoClienteHibrido = creditoAdquirente ? ibsCbsBruto : 0;
    const eq = calcularFatorCreditoEquilibrio({ dasAnual, dasReduzido, ibsCbsBruto });

    linhas.push({
      ano: Number(ano), fase: c.fase, hibridoDisponivel: true,
      custoNormal: dasAnual,
      custoHibridoAbsorve,
      custoHibridoRepassa: round2(custoHibridoRepassa),
      deltaAbsorve: round2(custoHibridoAbsorve - dasAnual),
      deltaRepassa: round2(custoHibridoRepassa - dasAnual),
      creditoClienteNormal: round2(creditoClienteNormal),
      creditoClienteHibrido: round2(creditoClienteHibrido),
      ganhoCreditoCliente: round2(creditoClienteHibrido - creditoClienteNormal),
      vantagemB2B: round2((creditoClienteHibrido - creditoClienteNormal) * percTese),
      ibsCbsRatePct,
      cbsRatePct: cbsRate,
      ibsRatePct: ibsRate,
      dasSobraAnual: dasReduzido,
      dasSobraRatePct,
      dasSobraRendaRatePct: rateSobra(rendaAnual),
      dasSobraIcmsIssRatePct: rateSobra(icmsIssAnual),
      dasSobraIpiRatePct: rateSobra(ipiAnual),
      dasSobraIcmsIssLabel: fundirLabelIcmsIss(labelsIcmsIss),
      ...(eq || {}),
      obs: c.obs,
    });
  }

  const refCbsEfetiva = round2(refCbsCheia * fator);
  const refIbsEfetiva = round2(refIbsCheia * fator);
  const aliqBlend = receita > 0 ? round2((dasAnual / receita) * 100) : 0;

  return {
    empresa: {
      anexo: anexoPrincipal,
      anexoNome: `fatias ${fatias.map((f) => f.anexo).join('+')}`,
      receitaBruta12m: rbt12,
      receitaBaseConsumoAnual: receita,
      aliquotaEfetivaDAS: aliqBlend,
      percB2B: Math.min(100, Math.max(0, Number(inp.percB2B) || 0)),
      percCredita: percTese * 100,
      percInsumosCreditaveis: percIns * 100,
      fatorAliquota: fator, creditoAdquirente, hibridoCompetitivo,
      fatias,
      dasMesTotal,
    },
    aliquotaReferencia: {
      cbs: refCbsCheia, ibs: refIbsCheia, total: round2(refCbsCheia + refIbsCheia),
      status: ref.status || 'estimativa',
      efetivaAposFator: { cbs: refCbsEfetiva, ibs: refIbsEfetiva, total: round2(refCbsEfetiva + refIbsEfetiva), fator },
    },
    anos: linhas,
    recomendacao: recomendar(linhas, percTese, { creditoAdquirente, hibridoCompetitivo }),
    premissas: [
 'Multi-anexo: DAS normal = soma das fatias; híbrido = residual por fatia + IBS/CBS sobre a receita do mês × 12.',
    ],
  };
}

/**
 * Alíquotas IBS/CBS por ano do cronograma (mesmo motor da simulação).
 * Para crédito nas compras use fatorAliquota=1 (alíquota do fornecedor, sem redutor do comprador).
 * @returns {{ ano: number, fase: string, cbsRatePct: number, ibsRatePct: number, ratePct: number }[]}
 */
/** Referência CBS/IBS/total (fonte única: parametros_motor.json). */
function aliquotaReferenciaPadrao() {
  const ref = getParams().aliquota_referencia || {};
  return { cbs: Number(ref.cbs), ibs: Number(ref.ibs), total: Number(ref.total) };
}

function aliquotasIbsCbsPorAno(opts = {}) {
  const params = getParams();
  const refCbs = Number(params.aliquota_referencia?.cbs) || 11.3;
  const refIbs = Number(params.aliquota_referencia?.ibs) || 18.7;
  const fator = opts.fatorAliquota != null ? Number(opts.fatorAliquota) : 1;
  const out = [];
  const anos = Object.keys(params.cronograma || {}).sort();
  for (const ano of anos) {
    const c = params.cronograma[ano];
    if (!c?.simples_pode_optar_efeito) continue;
    const cbsPp = Number(c.cbs_pp_ajuste) || 0;
    const cbsRate = Math.max(0, round2((Number(c.cbs_fator) || 0) * (refCbs + cbsPp) * fator));
    const ibsRate = round2(resolverIbsCronograma(c, refIbs).aliquotaCheia * fator);
    out.push({
      ano: Number(ano),
      fase: c.fase || '',
      cbsRatePct: cbsRate,
      ibsRatePct: ibsRate,
      ratePct: round2(cbsRate + ibsRate),
    });
  }
  return out;
}

/**
 * Recalcula o híbrido “empresa paga” abatendo crédito real das compras (R$ ano).
 * Abate do IBS/CBS já embutido em custoHibridoAbsorve (mesma base da simulação C2),
 * para “com crédito” nunca ficar acima do “sem créd.” da simulação.
 * Não altera custoNormal. share = fração do crédito global desta fatia (0–1).
 */
function aplicarCreditoTomadoEmAnos(anos, opts = {}) {
  const creditoPorAno = opts.creditoPorAno || {};
  const share = Math.min(1, Math.max(0, Number(opts.share) != null ? Number(opts.share) : 1));
  return (anos || []).map((a) => {
    if (!a || !a.hibridoDisponivel) {
      return { ...a, custoHibridoComCredito: null, creditoTomadoAlocado: 0,
        creditoTomadoAplicado: 0, creditoTomadoShare: share, ibsCbsBruto: null };
    }
    const dasSobra = Number(a.dasSobraAnual) || 0;
    const hibSem = Number(a.custoHibridoAbsorve) || 0;
    // Trecho IBS/CBS que a simulação já cobra (após premissa % insumos, se houver).
    const ibsCbsPago = round2(Math.max(0, hibSem - dasSobra));
    const creditoAlocado = round2((Number(creditoPorAno[a.ano]) || 0) * share);
    const creditoAplicado = round2(Math.min(creditoAlocado, ibsCbsPago));
    const liquido = Math.max(0, round2(ibsCbsPago - creditoAplicado));
    const custo = round2(dasSobra + liquido);
    return {
      ...a,
      ibsCbsBruto: ibsCbsPago,
      creditoTomadoAlocado: creditoAlocado,
      creditoTomadoAplicado: creditoAplicado,
      creditoTomadoShare: share,
      custoHibridoComCredito: custo,
    };
  });
}

/** Clona anos: híbrido com crédito em custoHibridoAbsorve; guarda o sem crédito p/ comparação no PDF. */
function anosParaHtmlComCreditoTomado(anos, opts = {}) {
  return aplicarCreditoTomadoEmAnos(anos, opts).map((a) => ({
    ...a,
    custoHibridoSemCredito: a.custoHibridoAbsorve,
    custoHibridoAbsorve: a.custoHibridoComCredito,
  }));
}

module.exports = {
  simular,
  simularFatias,
  receitaConsumoAnual,
  normalizarAnexo,
  getParams,
  aliquotaEfetivaSimples,
  resolverIbsCronograma,
  getSimplesTabela,
  aliquotasIbsCbsPorAno,
  aliquotaReferenciaPadrao,
  aplicarCreditoTomadoEmAnos,
  anosParaHtmlComCreditoTomado,
  calcularFatorCreditoEquilibrio,
  vereditoFatorCreditoEquilibrio,
  partesSobraDas,
  htmlSobraDetalhe,
  fundirLabelIcmsIss,
  /** Premissa % insumos creditáveis por perfil de enquadramento (ou anexo). */
  defaultInsumosCreditaveis(perfilId, anexo) {
    const p = getParams().insumos_creditaveis_default || {};
    if (perfilId && p[perfilId] != null) return Number(p[perfilId]);
    const A = normalizarAnexo(anexo);
    if (A === 'I') return Number(p.comercio_geral) || 55;
    if (A === 'II') return Number(p.industria) || 45;
    if (['III', 'IV', 'V'].includes(A)) return Number(p.servico_geral) || 10;
    return Number(p.generico) || 20;
  },
};
