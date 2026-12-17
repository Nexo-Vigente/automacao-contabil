/**
 * Cálculo estimado INSS/IRRF pró-labore (sócio diretor/empresário).
 * Tabelas 2026: teto INSS — Portaria MPS/MF nº 13/2026 (R$ 8.475,55);
 * IRRF — Lei 15.270/2025: isenção efetiva até R$ 5.000/mês + redutor até R$ 7.350.
 *
 * CPP patronal (20%) sobre o pró-labore — quem recolhe à parte na guia previdenciária:
 *   • Lucro Presumido / Lucro Real → sempre recolhe.
 *   • Simples Anexo IV → recolhe (LC 123/2006, art. 18, §5º-C: a CPP do art. 13, VI
 *     NÃO está incluída no DAS, é recolhida em separado).
 *   • Simples Anexos I, II, III e V → NÃO recolhe à parte (CPP já está dentro do DAS).
 *   • MEI → não recolhe.
 */
const { isLucroPresumido, isSimplesNacional, isMei } = require('../../utils/regimeTributario');

const TETO_INSS_2026 = 8475.55;
const ALIQ_INSS_SOCIO = 0.11;
const ALIQ_INSS_PATRONAL = 0.20;

/** Tabela IRRF mensal — valores oficiais da Receita vigentes desde mai/2025 (isenção R$ 2.428,80). */
const FAIXAS_IRRF = [
  { ate: 2428.8, aliq: 0, ded: 0 },
  { ate: 2826.65, aliq: 0.075, ded: 182.16 },
  { ate: 3751.05, aliq: 0.15, ded: 394.16 },
  { ate: 4664.68, aliq: 0.225, ded: 675.49 },
  { ate: Infinity, aliq: 0.275, ded: 908.73 },
];

function round2(n) {
  return Math.round(n * 100) / 100;
}

function calcularIrrf(base, rendimentoMensal) {
  if (base <= 0) return 0;
  let imposto = 0;
  for (const f of FAIXAS_IRRF) {
    if (base <= f.ate) {
      imposto = Math.max(0, base * f.aliq - f.ded);
      break;
    }
  }
  // Lei 15.270/2025 — o redutor incide conforme o RENDIMENTO mensal (não a base):
  // até R$ 5.000 zera o imposto; de 5.000,01 a 7.350 aplica 978,62 − 0,133145 × rendimento.
  const rend = Number(rendimentoMensal) || base;
  if (rend <= 5000) return 0;
  if (rend <= 7350) {
    const redutor = Math.max(0, 978.62 - 0.133145 * rend);
    return round2(Math.max(0, imposto - redutor));
  }
  return round2(imposto);
}

/** Tabela IRRF 2026 para exibição (faixas, alíquota e parcela a deduzir). */
const IRRF_TABELA = [
  { de: 0,       ate: 2428.80, aliq: 0,     ded: 0,      label: 'Isenta' },
  { de: 2428.81, ate: 2826.65, aliq: 0.075, ded: 182.16, label: '7,5%' },
  { de: 2826.66, ate: 3751.05, aliq: 0.15,  ded: 394.16, label: '15%' },
  { de: 3751.06, ate: 4664.68, aliq: 0.225, ded: 675.49, label: '22,5%' },
  { de: 4664.69, ate: null,    aliq: 0.275, ded: 908.73, label: '27,5%' },
];

/**
 * Detalha a tributação IRRF: faixa da tabela em que a base se enquadra + regra da
 * Lei 15.270/2025 (isenção até R$ 5.000 / redutor até R$ 7.350).
 */
function detalharIrrf(base, rendimentoMensal) {
  const b = Math.max(0, Number(base) || 0);
  let faixa = IRRF_TABELA.findIndex((f) => f.ate == null || b <= f.ate);
  if (faixa < 0) faixa = IRRF_TABELA.length - 1;
  const rend = Number(rendimentoMensal) || b;
  let regra = 'tabela';
  let redutor = 0;
  if (rend <= 5000) {
    regra = 'isento';
  } else if (rend <= 7350) {
    regra = 'redutor';
    redutor = round2(Math.max(0, 978.62 - 0.133145 * rend));
  }
  return { faixaIrrf: faixa, aliqIrrf: IRRF_TABELA[faixa].aliq, regraIrrf: regra, redutorIrrf: redutor };
}

/**
 * LC 123/2006, art. 18, §5º-C — atividades de serviço tributadas no Anexo IV
 * (a CPP do art. 13, VI NÃO entra no DAS, é recolhida à parte). Casa por prefixo
 * de CNAE (subclasse, só dígitos). Lista PRÓPRIA, derivada direto do texto do § 5º-C —
 * não vem da base curada desativada. Usado só na decisão do patronal
 * (CPP dentro ou fora do DAS); NÃO define o anexo do DAS, que é manual.
 *   I   — construção de imóveis e obras de engenharia / paisagismo (Seção F + 8130)
 *   VI  — vigilância, limpeza ou conservação (80xx segurança, 812x/8129 limpeza)
 *   VII — serviços advocatícios (6911)
 */
const CNAE_ANEXO_IV_5C = [
  '41', '42', '43', // construção e obras de engenharia
  '8130',           // paisagismo
  '8011', '8012', '8020', // vigilância / segurança / monitoramento
  '8121', '8122', '8129', // limpeza, imunização e conservação
  '6911',           // serviços advocatícios
];

/** True se o CNAE for um serviço do §5º-C (Anexo IV obrigatório, CPP à parte). */
function cnaeServicoAnexoIV(cnae) {
  const c = String(cnae || '').replace(/\D/g, '');
  if (!c) return false;
  return CNAE_ANEXO_IV_5C.some((p) => c.startsWith(p));
}

/**
 * Decide se a CPP patronal (20%) sobre o pró-labore é recolhida à parte na guia
 * previdenciária, conforme regime e (no Simples) os anexos da empresa.
 * @param {{ regime?: string, anexos?: string[] }} ctx
 * @returns {{ incide: boolean, regime: string, anexoIV: boolean, motivo: string }}
 */
function regimeIncluiPatronal({ regime, anexos } = {}) {
  const anx = Array.isArray(anexos) ? anexos.map((a) => String(a).toUpperCase().trim()) : [];
  const temAnexoIV = anx.includes('IV') || anx.includes('4');

  if (isMei(regime)) {
    return {
      incide: false,
      regime: 'mei',
      anexoIV: false,
      motivo: 'MEI — não há CPP patronal (20%) sobre pró-labore.',
    };
  }
  if (isSimplesNacional(regime)) {
    if (temAnexoIV) {
      return {
        incide: true,
        regime: 'simples_nacional',
        anexoIV: true,
        motivo: 'Simples Anexo IV: a CPP patronal (20%) NÃO está no DAS (LC 123/2006, art. 18, §5º-C) — recolhida na guia previdenciária.',
      };
    }
    return {
      incide: false,
      regime: 'simples_nacional',
      anexoIV: false,
      motivo: 'Simples (Anexo I/II/III/V): a CPP patronal já está incluída no DAS — não recolhe os 20% à parte.',
    };
  }
  if (isLucroPresumido(regime)) {
    return {
      incide: true,
      regime: 'lucro_presumido',
      anexoIV: false,
      motivo: 'Lucro Presumido: CPP patronal (20%) recolhida na guia previdenciária (DCTFWeb).',
    };
  }
  // Lucro Real ou regime não identificado → regime fora do Simples recolhe a CPP normalmente.
  return {
    incide: true,
    regime: regime ? String(regime) : 'desconhecido',
    anexoIV: false,
    motivo: 'Regime fora do Simples: CPP patronal (20%) recolhida na guia previdenciária.',
  };
}

/**
 * @param {number} valorBruto
 * @param {{ temPatronal?: boolean }} [opts] temPatronal=false zera a CPP (Simples I/II/III/V, MEI).
 */
function calcularProlabore(valorBruto, opts = {}) {
  const bruto = Number(valorBruto);
  if (!Number.isFinite(bruto) || bruto <= 0) {
    const err = new Error('Informe um valor de pró-labore válido.');
    err.status = 400;
    throw err;
  }
  const temPatronal = opts.temPatronal !== false; // default: recolhe (LP/LR)

  const baseInss = Math.min(bruto, TETO_INSS_2026);
  const inssSocio = round2(baseInss * ALIQ_INSS_SOCIO);
  const inssPatronal = temPatronal ? round2(baseInss * ALIQ_INSS_PATRONAL) : 0;
  const baseIrrf = Math.max(0, bruto - inssSocio);
  const irrf = calcularIrrf(baseIrrf, bruto);
  const liquido = round2(bruto - inssSocio - irrf);
  const irrfDet = detalharIrrf(baseIrrf, bruto);

  return {
    valor: round2(bruto),
    baseInss: round2(baseInss),
    inssSocio,
    inssPatronal,
    irrf,
    liquido,
    aliqInssSocio: ALIQ_INSS_SOCIO,
    aliqInssPatronal: temPatronal ? ALIQ_INSS_PATRONAL : 0,
    tetoInss: TETO_INSS_2026,
    temPatronal,
    baseIrrf: round2(baseIrrf),
    faixaIrrf: irrfDet.faixaIrrf,
    aliqIrrf: irrfDet.aliqIrrf,
    regraIrrf: irrfDet.regraIrrf,
    redutorIrrf: irrfDet.redutorIrrf,
    irrfTabela: IRRF_TABELA,
  };
}

module.exports = {
  calcularProlabore,
  regimeIncluiPatronal,
  cnaeServicoAnexoIV,
  detalharIrrf,
  IRRF_TABELA,
  TETO_INSS_2026,
};
