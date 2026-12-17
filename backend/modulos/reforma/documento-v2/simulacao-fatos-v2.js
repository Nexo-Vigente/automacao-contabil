/**
 * Fatos da simulação v2 — o que a empresa “é” neste mês.
 * Independente de Caso 1/2/3/4: o motor lê fatos e monta caminhos.
 */
'use strict';

const reformaReceita = require('../reforma-receita.service');
const reformaSim = require('../reforma-simulacao.service');

function round2(n) {
  return reformaReceita.round2(Number(n) || 0);
}

function normAnexo(a) {
  return reformaSim.normalizarAnexo(a) || String(a || '').toUpperCase();
}

function isMerc(a) {
  const A = normAnexo(a);
  return A === 'I' || A === 'II';
}

function isServ(a) {
  const A = normAnexo(a);
  return A === 'III' || A === 'IV' || A === 'V';
}

function familiaAnexo(a) {
  if (isMerc(a)) return 'mercadoria';
  if (isServ(a)) return 'serviço';
  return 'outro';
}

/**
 * Agrupa linhas da emissão por fator LC 214 (opcional filtro de tipo).
 * @param {'servico'|'comercio'|null} tipo
 */
function gruposFatorEmissao(emissao, tipo = null) {
  const by = new Map();
  for (const l of emissao?.linhas || []) {
    if (tipo && l.tipo && l.tipo !== tipo) continue;
    if (!(Number(l.receita) > 0) || l.fatorAliquota == null) continue;
    const f = Number(l.fatorAliquota);
    if (!Number.isFinite(f)) continue;
    const k = String(f);
    if (!by.has(k)) {
      by.set(k, {
        fatorAliquota: f,
        perfilId: l.perfilId || null,
        perfilNome: l.perfilNome
          || (f < 1 ? `Redutor −${Math.round((1 - f) * 100)}%` : 'Sem redutor setorial'),
        receita: 0,
        temRedutor: f < 1,
        tipo: l.tipo || tipo || null,
      });
    }
    const g = by.get(k);
    g.receita = round2(g.receita + Number(l.receita));
    if (l.perfilNome) g.perfilNome = l.perfilNome;
    if (l.perfilId) g.perfilId = l.perfilId;
  }
  return [...by.values()].sort((a, b) => Number(a.fatorAliquota) - Number(b.fatorAliquota));
}

function comPeso(grupos) {
  const denom = (grupos || []).reduce((s, g) => s + Number(g.receita), 0);
  if (!(denom > 0) || !grupos.length) return [];
  return grupos.map((g) => ({
    ...g,
    _peso: g.receita / denom,
    _pct: round2((g.receita / denom) * 100),
  }));
}

/**
 * Match de fator para uma família (comércio/serviço) ou fallback C0E.
 */
function matchFatorFamilia({ familia, enquadramentoLeve, emissaoCnae }) {
  const pool = familia === 'mercadoria' ? 'comercio' : 'servico';
  const grupos = gruposFatorEmissao(emissaoCnae, pool);
  if (grupos.length === 1) {
    const g = grupos[0];
    return {
      fatorAliquota: g.fatorAliquota,
      perfilId: g.perfilId,
      perfilNome: g.perfilNome,
      temRedutor: g.temRedutor,
      creditoAdquirente: true,
      hibridoCompetitivo: true,
    };
  }
  if (grupos.length > 1) {
    const top = [...grupos].sort((a, b) => Number(b.receita) - Number(a.receita))[0];
    return {
      fatorAliquota: top.fatorAliquota,
      perfilId: top.perfilId,
      perfilNome: top.perfilNome,
      temRedutor: top.temRedutor,
      creditoAdquirente: true,
      hibridoCompetitivo: true,
    };
  }
  const enq = enquadramentoLeve?.enquadramento || null;
  if (enq?.fatorAliquota != null && Number.isFinite(Number(enq.fatorAliquota))) {
    const f = Number(enq.fatorAliquota);
    return {
      fatorAliquota: f,
      perfilId: enq.perfilId,
      perfilNome: enq.perfilNome,
      temRedutor: f < 1,
      creditoAdquirente: enq.creditoAdquirente !== false,
      hibridoCompetitivo: enq.hibridoCompetitivo !== false,
    };
  }
  return {
    fatorAliquota: 1,
    perfilId: null,
    perfilNome: null,
    temRedutor: false,
    creditoAdquirente: true,
    hibridoCompetitivo: true,
  };
}

function rotuloFator(fatorAliquota, perfilNome) {
  const f = Number(fatorAliquota);
  if (!Number.isFinite(f) || f >= 1) {
    return perfilNome ? `sem redutor · ${perfilNome}` : 'sem redutor (alíquota cheia)';
  }
  if (f <= 0) return 'alíquota zero';
  const pct = Math.round((1 - f) * 100);
  return perfilNome ? `redutor −${pct}% · ${perfilNome}` : `redutor −${pct}%`;
}

/**
 * Extrai fatos do mês a partir de composição DAS + emissão + C0E.
 */
function extrairFatos(p = {}) {
  const composicaoDas = p.composicaoDas || {};
  const resumo = p.resumoHoje || {};
  const emissao = p.emissaoCnae || null;
  const items = (composicaoDas.items || []).filter((it) => (Number(it.das) || 0) > 0);
  const totaisGuia = Array.isArray(composicaoDas.totaisGuia) ? composicaoDas.totaisGuia : [];

  const itemsMerc = items.filter((it) => isMerc(it.anexo));
  const itemsServ = items.filter((it) => isServ(it.anexo));
  const anexosServico = [...new Set(itemsServ.map((it) => normAnexo(it.anexo)))];
  const temMercadoria = itemsMerc.length > 0;
  const temServico = itemsServ.length > 0;
  const multiAnexoServico = anexosServico.length >= 2
    || itemsServ.some((it) => it.cenario)
    || !!resumo.multiCenario;

  const gServ = gruposFatorEmissao(emissao, 'servico');
  const gMerc = gruposFatorEmissao(emissao, 'comercio');
  const gTodos = gruposFatorEmissao(emissao, null);
  const gruposServico = comPeso(gServ);
  const gruposComercio = comPeso(gMerc);
  const mixFatorServico = gruposServico.length >= 2;
  const mixFatorComercio = gruposComercio.length >= 2;

  /** Fatores distintos que entram no híbrido (qualquer família). */
  const fatoresUnicos = new Set(gTodos.map((g) => String(g.fatorAliquota)));
  const temGuiaMista = (temMercadoria && temServico) || totaisGuia.length > 0;

  return {
    items,
    itemsMerc,
    itemsServ,
    totaisGuia,
    temMercadoria,
    temServico,
    temGuiaMista,
    anexosServico,
    multiAnexoServico,
    gruposServico,
    gruposComercio,
    gruposTodos: comPeso(gTodos),
    mixFatorServico,
    mixFatorComercio,
    nFatoresEmissao: fatoresUnicos.size,
    mesLabel: resumo.labelFatMes || null,
    rbt12: Number(resumo.faturamento12m) || Number(p.faturamento?.faturamento12m) || 0,
    faturamentoMes: Number(resumo.faturamentoMes) || 0,
  };
}

/**
 * Perfil derivado dos fatos (rótulo interno — não manda a UI).
 * unico | guia | guia_mix | mix_fator | cenarios_anexo
 */
function perfilDeFatos(fatos) {
  if (!fatos.items.length) return 'vazio';
  if (fatos.temGuiaMista) {
    return fatos.mixFatorServico ? 'guia_mix' : 'guia';
  }
  if (fatos.mixFatorServico && fatos.temServico) return 'mix_fator';
  if (fatos.multiAnexoServico && fatos.temServico && !fatos.temMercadoria) {
    return 'cenarios_anexo';
  }
  if (fatos.items.length === 1 && !fatos.items[0].cenario) return 'unico';
  if (fatos.multiAnexoServico) return 'cenarios_anexo';
  if (fatos.items.length >= 2) return 'guia';
  return 'unico';
}

/** Compat escada antiga (só para logs / checklist). */
function casoDePerfil(perfil) {
  if (perfil === 'guia' || perfil === 'guia_mix') return '2';
  if (perfil === 'mix_fator') return '3';
  if (perfil === 'cenarios_anexo') return '4';
  if (perfil === 'unico') return '1';
  return null;
}

module.exports = {
  extrairFatos,
  perfilDeFatos,
  casoDePerfil,
  gruposFatorEmissao,
  comPeso,
  matchFatorFamilia,
  rotuloFator,
  normAnexo,
  isMerc,
  isServ,
  familiaAnexo,
  round2,
};
