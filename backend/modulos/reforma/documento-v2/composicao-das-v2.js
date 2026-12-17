/**
 * Partilha do DAS → composição por tributo (v2).
 * Mesma lógica do legado (reparticao_tributos + teto ISS 5%).
 *
 * Totais da guia (legado simTotaisCenario):
 * - mercadoria real + cenários de serviço → I+III e I+V (não soma III+V)
 * - blend real (I+III sem multi) → um total I+III
 * - só cenários de serviço (III×IV mesma base) → sem junção
 */
'use strict';

const reformaReceita = require('../reforma-receita.service');
const reformaSim = require('../reforma-simulacao.service');

function decompDas(anexoDas, dasValor, receitaFatia) {
  const an = reformaSim.normalizarAnexo(anexoDas) || String(anexoDas || '').toUpperCase();
  const params = reformaSim.getParams();
  const rt = params.reparticao_tributos[an] || params.reparticao_tributos.I;
  const rep = params.reparticao_das[an] || params.reparticao_das.I;
  const baseIss = Number(receitaFatia) > 0 ? Number(receitaFatia) : 0;
  let iss = Math.min((rt.iss / 100) * dasValor, baseIss > 0 ? 0.05 * baseIss : (rt.iss / 100) * dasValor);
  let icms = (rt.icms / 100) * dasValor;
  let ipi = (rt.ipi / 100) * dasValor;

  if (['III', 'IV', 'V'].includes(an)) {
    if (icms > 0 && rt.icms === 0) {
      iss += icms;
      icms = 0;
    }
  } else if (['I', 'II'].includes(an)) {
    if (iss > 0 && rt.iss === 0) {
      icms += iss;
      iss = 0;
    }
  }

  iss = reformaReceita.round2(iss);
  icms = reformaReceita.round2(icms);
  ipi = reformaReceita.round2(ipi);
  const fedTotal = dasValor - iss - icms - ipi;
  const fedRep = rt.irpj + rt.csll + rt.cpp + rt.cofins + rt.pis;
  const k = fedRep > 0 ? fedTotal / fedRep : 0;
  const comp = {
    irpj: reformaReceita.round2(rt.irpj * k),
    csll: reformaReceita.round2(rt.csll * k),
    cpp: reformaReceita.round2(rt.cpp * k),
    cofins: reformaReceita.round2(rt.cofins * k),
    pis: reformaReceita.round2(rt.pis * k),
    icms,
    iss,
    ipi,
    total: reformaReceita.round2(Number(dasValor) || 0),
  };

  const chaves = ['irpj', 'csll', 'cofins', 'pis', 'cpp', 'icms', 'iss', 'ipi'];
  const soma = reformaReceita.round2(chaves.reduce((s, key) => s + (Number(comp[key]) || 0), 0));
  const diff = reformaReceita.round2(comp.total - soma);
  if (diff !== 0) {
    const alvo = Number(comp.cpp) >= Number(comp.icms) ? 'cpp' : 'icms';
    comp[alvo] = reformaReceita.round2((Number(comp[alvo]) || 0) + diff);
  }

  const viraCbs = reformaReceita.round2(comp.cofins + comp.pis);
  const viraIbs = reformaReceita.round2(comp.icms + comp.iss);
  const decomp = {
    viraCbs,
    viraIbs,
    permanece: reformaReceita.round2(comp.total - viraCbs - viraIbs),
    ipi: comp.ipi || 0,
    consumoPct: rep.consumo,
    ficaPct: rep.fica,
  };
  return { comp, decomp };
}

function labelMes(resumo) {
  const bases = resumo?.bases || [];
  if (bases.length === 1 && bases[0].label) return String(bases[0].label);
  const c = String(resumo?.competencia || '').replace(/\D/g, '');
  if (/^\d{6}$/.test(c)) return `${c.slice(4, 6)}/${c.slice(0, 4)}`;
  return '';
}

function somarCampos(objs, keys) {
  const out = {};
  for (const k of keys) {
    out[k] = reformaReceita.round2(objs.reduce((s, o) => s + (Number(o?.[k]) || 0), 0));
  }
  return out;
}

/**
 * Totais da guia a partir do detalheAnexos (mesma regra do legado).
 * @param {object[]} detalhe
 * @param {{ multiCenario?: boolean, mesLabel?: string }} [opts]
 */
function montarTotaisGuia(detalhe, opts = {}) {
  const rows = (Array.isArray(detalhe) ? detalhe : []).filter(
    (d) => (Number(d.das) || 0) > 0 || (Number(d.receita) || 0) > 0
  );
  const reals = rows.filter((d) => !d.cenario);
  const scenes = rows.filter((d) => d.cenario);
  const mesLabel = opts.mesLabel || '';

  const packFatias = (fatias, extra = {}) => {
    const packs = fatias.map((f) => {
      const { comp, decomp } = decompDas(
        f.anexo,
        reformaReceita.round2(Number(f.das) || 0),
        reformaReceita.round2(Number(f.receita) || 0)
      );
      return { anexo: f.anexo, receita: f.receita, das: f.das, cenario: !!f.cenario, comp, decomp };
    });
    const dasMesTotal = reformaReceita.round2(
      fatias.reduce((s, f) => s + (Number(f.das) || 0), 0)
    );
    const receitaTotal = reformaReceita.round2(
      fatias.reduce((s, f) => s + (Number(f.receita) || 0), 0)
    );
    const comp = somarCampos(
      packs.map((p) => p.comp),
      ['irpj', 'csll', 'cpp', 'cofins', 'pis', 'icms', 'iss', 'ipi', 'total']
    );
    comp.total = dasMesTotal;
    const decomp = somarCampos(
      packs.map((p) => p.decomp),
      ['viraCbs', 'viraIbs', 'permanece', 'ipi']
    );
    decomp.permanece = reformaReceita.round2(
      dasMesTotal - (Number(decomp.viraCbs) || 0) - (Number(decomp.viraIbs) || 0)
    );
    return {
      anexosLabel: fatias.map((f) => f.anexo).join('+'),
      dasMesTotal,
      receitaTotal,
      mesLabel,
      guiaBlend: !fatias.some((f) => f.cenario),
      fatias: packs,
      comp,
      decomp,
      ...extra,
    };
  };

  // Comércio/mercadoria + cenários de serviço → I+III · I+V
  if (reals.length && scenes.length) {
    return scenes.map((sc) => packFatias([...reals, sc], { anexoServico: sc.anexo }));
  }

  // Blend real (ex. I+III sem Fator R em dúvida) → uma guia
  if (!opts.multiCenario && reals.length >= 2 && !scenes.length) {
    return [packFatias(reals)];
  }

  // Só cenários de serviço (III×IV mesma receita) → sem junção
  return [];
}

/**
 * @param {object} resumo — saída de carregarResumoHoje
 */
function montarComposicaoDas(resumo) {
  if (!resumo) return { items: [], totaisGuia: [], multiCenario: false, temGuiaMista: false };
  const mes = labelMes(resumo);
  const detalhe = Array.isArray(resumo.detalheAnexos) ? resumo.detalheAnexos : [];
  const items = [];

  const pushItem = (anexo, receita, das, cenario) => {
    const dasN = reformaReceita.round2(Number(das) || 0);
    const recN = reformaReceita.round2(Number(receita) || 0);
    if (dasN <= 0 && recN <= 0) return;
    const { comp, decomp } = decompDas(anexo, dasN || 0, recN || resumo.faturamentoMes);
    items.push({
      anexo: anexo || resumo.anexo || '—',
      receita: recN || reformaReceita.round2(Number(resumo.faturamentoMes) || 0),
      das: dasN,
      cenario: !!cenario,
      mesLabel: mes,
      comp,
      decomp,
    });
  };

  if (detalhe.length > 1) {
    for (const d of detalhe) {
      pushItem(d.anexo, d.receita, d.das, d.cenario);
    }
  } else if (detalhe.length === 1) {
    pushItem(detalhe[0].anexo, detalhe[0].receita, detalhe[0].das, detalhe[0].cenario);
  } else if (Number(resumo.dasMes) > 0) {
    pushItem(resumo.anexo, resumo.faturamentoMes, resumo.dasMes, false);
  }

  const totaisGuia = montarTotaisGuia(detalhe.length ? detalhe : items, {
    multiCenario: !!resumo.multiCenario,
    mesLabel: mes,
  });
  const temGuiaMista = totaisGuia.some((t) => !t.guiaBlend);

  return {
    items,
    totaisGuia,
    temGuiaMista,
    multiCenario: !!resumo.multiCenario,
    segregacaoOk: resumo.segregacaoOk !== false,
  };
}

module.exports = { decompDas, montarTotaisGuia, montarComposicaoDas };
