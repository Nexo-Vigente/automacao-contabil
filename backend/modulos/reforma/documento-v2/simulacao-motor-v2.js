/**
 * Motor de simulação v2 — monta átomos e caminhos a partir de fatos.
 *
 * Regras (não quebram):
 * 1. Cada átomo tem o próprio fator LC 214 (mercadoria ≠ serviço).
 * 2. Cenários de anexo (III×IV×V) NUNCA se somam — viram caminhos separados.
 * 3. Dentro de um caminho (guia ou mix), átomos SOMAM; `partes` lista cada um com fator.
 * 4. Mix de fator no serviço rateia a fatia DAS pela % da emissão.
 *
 * UI lê `partes` (sempre com fator) — não decide por número de “Caso”.
 */
'use strict';

const reformaReceita = require('../reforma-receita.service');
const reformaSim = require('../reforma-simulacao.service');
const { mesclarAnos } = require('./simulacao-mesclar-v2');
const {
  extrairFatos,
  perfilDeFatos,
  casoDePerfil,
  matchFatorFamilia,
  rotuloFator,
  normAnexo,
  isMerc,
  isServ,
  familiaAnexo,
  round2,
} = require('./simulacao-fatos-v2');

function aliqEfetiva(dasMes, receitaMes) {
  const d = Number(dasMes) || 0;
  const r = Number(receitaMes) || 0;
  if (r <= 0) return 0;
  return round2((d / r) * 100);
}

function simularAtomo({
  anexo,
  receitaMes,
  dasMes,
  match,
  rbt12,
  mesLabel,
  cenario,
  pctEmissao,
  porRedutor,
}) {
  const an = normAnexo(anexo);
  const aliq = aliqEfetiva(dasMes, receitaMes);
  const sim = reformaSim.simular({
    anexo: an,
    receitaBruta12m: rbt12,
    aliquotaEfetivaDAS: aliq,
    dasMesReferencia: dasMes,
    receitaMesReferencia: receitaMes,
    fatorAliquota: match.fatorAliquota,
    creditoAdquirente: match.creditoAdquirente !== false,
    hibridoCompetitivo: match.hibridoCompetitivo !== false,
    // O C4 aplica uma única fonte de crédito, baseada nas notas tomadas.
    // Manter heurística aqui duplicava o benefício (default setorial + notas).
    percInsumosCreditaveis: 0,
    percCredita: 0,
    percB2B: 0,
  });
  const fam = familiaAnexo(an);
  return {
    tipo: porRedutor ? 'fatia_redutor' : (cenario ? 'cenario_anexo' : 'fatia'),
    anexo: an,
    anexosLabel: an,
    familia: fam,
    cenario: !!cenario,
    guiaTotal: false,
    porRedutor: !!porRedutor,
    mixRedutores: false,
    receitaMes: round2(receitaMes),
    dasMes: round2(dasMes),
    aliquotaEfetiva: aliq,
    fatorAliquota: match.fatorAliquota,
    temRedutor: !!match.temRedutor || Number(match.fatorAliquota) < 1,
    perfilNome: match.perfilNome || null,
    perfilId: match.perfilId || null,
    pctEmissao: pctEmissao != null ? pctEmissao : null,
    rotuloFator: rotuloFator(match.fatorAliquota, match.perfilNome),
    mesLabel: mesLabel || null,
    anos: sim?.anos || [],
    _peso: receitaMes > 0 ? receitaMes : (dasMes > 0 ? dasMes : 1),
  };
}

function parteDeAtomo(a) {
  return {
    anexo: a.anexo,
    familia: a.familia || familiaAnexo(a.anexo),
    receitaMes: a.receitaMes,
    dasMes: a.dasMes,
    fatorAliquota: a.fatorAliquota,
    temRedutor: !!a.temRedutor,
    perfilNome: a.perfilNome || null,
    pctEmissao: a.pctEmissao,
    cenario: !!a.cenario,
    rotuloFator: a.rotuloFator || rotuloFator(a.fatorAliquota, a.perfilNome),
  };
}

/**
 * Rateia fatia DAS pelos grupos de fator da família (serviço ou comércio).
 * Mesma regra para as duas famílias — não é “caso novo”.
 */
function expandirPorGruposFator({ anexo, baseRec, baseDas, grupos, rbt12, mesLabel, cenario }) {
  return grupos.map((g) => simularAtomo({
    anexo,
    receitaMes: round2(baseRec * g._peso),
    dasMes: round2(baseDas * g._peso),
    match: {
      fatorAliquota: g.fatorAliquota,
      perfilId: g.perfilId,
      perfilNome: g.perfilNome,
      temRedutor: g.temRedutor,
      creditoAdquirente: true,
      hibridoCompetitivo: true,
    },
    rbt12,
    mesLabel,
    cenario,
    pctEmissao: g._pct,
    porRedutor: true,
  }));
}

/**
 * Expande um item DAS em 1+ átomos.
 * Mix de fator na família (serviço OU comércio) → N átomos rateados pela % da emissão.
 * Caso contrário → 1 átomo com fator da família.
 */
function expandirItem(item, p, fatos, matchOverride = null) {
  const anexo = normAnexo(item.anexo);
  const baseRec = round2(Number(item.receita) || 0);
  const baseDas = round2(Number(item.das) || 0);
  const mesLabel = item.mesLabel || fatos.mesLabel;
  const cenario = !!item.cenario;

  if (isServ(anexo) && fatos.mixFatorServico && fatos.gruposServico.length >= 2) {
    return expandirPorGruposFator({
      anexo,
      baseRec,
      baseDas,
      grupos: fatos.gruposServico,
      rbt12: fatos.rbt12,
      mesLabel,
      cenario,
    });
  }

  if (isMerc(anexo) && fatos.mixFatorComercio && fatos.gruposComercio.length >= 2) {
    return expandirPorGruposFator({
      anexo,
      baseRec,
      baseDas,
      grupos: fatos.gruposComercio,
      rbt12: fatos.rbt12,
      mesLabel,
      cenario,
    });
  }

  const fam = familiaAnexo(anexo);
  const match = matchOverride || matchFatorFamilia({
    familia: fam,
    enquadramentoLeve: p.enquadramentoLeve,
    emissaoCnae: p.emissaoCnae,
  });
  return [simularAtomo({
    anexo,
    receitaMes: baseRec,
    dasMes: baseDas,
    match,
    rbt12: fatos.rbt12,
    mesLabel,
    cenario,
    pctEmissao: null,
    porRedutor: false,
  })];
}

function packAglut({
  tipo,
  anexosLabel,
  atomos,
  mesLabel,
  guiaTotal,
  cenario,
  receitaMes,
  dasMes,
}) {
  const sims = atomos.map((a) => {
    const copy = { ...a };
    const denom = atomos.reduce((s, x) => s + (Number(x._peso) || 0), 0);
    copy._peso = denom > 0 ? (Number(a._peso) || 0) / denom : (1 / atomos.length);
    return copy;
  });
  const partes = atomos.map(parteDeAtomo);
  const fatores = new Set(partes.map((x) => String(Number(x.fatorAliquota))));
  const mixRedutores = fatores.size >= 2 || atomos.some((a) => a.porRedutor);
  const rec = receitaMes != null
    ? round2(receitaMes)
    : round2(atomos.reduce((s, a) => s + (Number(a.receitaMes) || 0), 0));
  const das = dasMes != null
    ? round2(dasMes)
    : round2(atomos.reduce((s, a) => s + (Number(a.dasMes) || 0), 0));

  return {
    tipo,
    anexo: anexosLabel,
    anexosLabel,
    cenario: !!cenario,
    guiaTotal: !!guiaTotal,
    porRedutor: false,
    mixRedutores,
    receitaMes: rec,
    dasMes: das,
    aliquotaEfetiva: aliqEfetiva(das, rec),
    fatorAliquota: fatores.size === 1 ? Number(partes[0].fatorAliquota) : null,
    temRedutor: atomos.some((a) => a.temRedutor),
    perfilNome: mixRedutores
      ? (guiaTotal ? 'Mix da guia + fatores' : 'Mix de redutores')
      : (atomos[0]?.perfilNome || null),
    mesLabel: mesLabel || null,
    anos: mesclarAnos(sims),
    /** Sempre: cada linha do aglutinado com fator — UI global. */
    partes,
    /** Compat legado C2. */
    partesGuia: guiaTotal
      ? partes.map((x) => ({
        anexo: x.anexo,
        receitaMes: x.receitaMes,
        dasMes: x.dasMes,
        cenario: x.cenario,
        familia: x.familia,
        fatorAliquota: x.fatorAliquota,
        temRedutor: x.temRedutor,
        rotuloFator: x.rotuloFator,
        perfilNome: x.perfilNome,
      }))
      : undefined,
    partesMix: mixRedutores ? partes.filter((x) => x.familia === 'serviço' || !guiaTotal) : undefined,
  };
}

function montarGuias(fatos, p) {
  const caminhos = [];
  const packsFatias = [];
  let totais = fatos.totaisGuia || [];

  if (!totais.length) {
    const reals = fatos.items.filter((it) => !it.cenario);
    const scenes = fatos.items.filter((it) => it.cenario);
    if (reals.length && !scenes.length && reals.length >= 2) {
      totais = [{
        anexosLabel: reals.map((r) => normAnexo(r.anexo)).join('+'),
        receitaTotal: round2(reals.reduce((s, r) => s + (Number(r.receita) || 0), 0)),
        dasMesTotal: round2(reals.reduce((s, r) => s + (Number(r.das) || 0), 0)),
        mesLabel: fatos.mesLabel,
        guiaBlend: true,
        fatias: reals,
      }];
    } else if (reals.length && scenes.length) {
      totais = scenes.map((sc) => ({
        anexosLabel: [...reals.map((r) => normAnexo(r.anexo)), normAnexo(sc.anexo)].join('+'),
        receitaTotal: round2(
          reals.reduce((s, r) => s + (Number(r.receita) || 0), 0) + (Number(sc.receita) || 0)
        ),
        dasMesTotal: round2(
          reals.reduce((s, r) => s + (Number(r.das) || 0), 0) + (Number(sc.das) || 0)
        ),
        mesLabel: fatos.mesLabel,
        guiaBlend: false,
        fatias: [...reals, sc],
      }));
    } else if (fatos.temMercadoria && fatos.temServico) {
      totais = [{
        anexosLabel: fatos.items.map((r) => normAnexo(r.anexo)).join('+'),
        receitaTotal: round2(fatos.items.reduce((s, r) => s + (Number(r.receita) || 0), 0)),
        dasMesTotal: round2(fatos.items.reduce((s, r) => s + (Number(r.das) || 0), 0)),
        mesLabel: fatos.mesLabel,
        guiaBlend: !fatos.items.some((it) => it.cenario),
        fatias: fatos.items,
      }];
    }
  }

  for (const it of fatos.items) {
    for (const a of expandirItem(it, p, fatos)) {
      packsFatias.push(a);
    }
  }

  for (const tot of totais) {
    const fatiasRaw = Array.isArray(tot.fatias) ? tot.fatias : [];
    const atomos = [];
    for (const f of fatiasRaw) {
      if (!(Number(f.das != null ? f.das : f.dasMes) > 0) && !(Number(f.receita) > 0)) continue;
      const item = {
        anexo: f.anexo,
        receita: Number(f.receita) || 0,
        das: Number(f.das != null ? f.das : f.dasMes) || 0,
        cenario: !!f.cenario,
        aliquotaEfetiva: f.aliquotaEfetiva,
        mesLabel: tot.mesLabel || fatos.mesLabel,
      };
      for (const a of expandirItem(item, p, fatos)) {
        atomos.push(a);
      }
    }
    if (!atomos.length) continue;
    const label = tot.anexosLabel || atomos.map((a) => a.anexo).join('+');
    caminhos.push({
      id: label,
      tipo: 'guia',
      label,
      atomos,
      pack: packAglut({
        tipo: 'guia',
        anexosLabel: label,
        atomos,
        mesLabel: tot.mesLabel || fatos.mesLabel,
        guiaTotal: true,
        cenario: atomos.some((a) => a.cenario) || fatiasRaw.some((f) => f.cenario),
        receitaMes: tot.receitaTotal,
        dasMes: tot.dasMesTotal,
      }),
    });
  }

  return { packsFatias, caminhos };
}

function montarMixFator(fatos, p) {
  const packsFatias = [];
  const caminhos = [];
  for (const it of fatos.itemsServ) {
    const atomos = expandirItem(it, p, fatos);
    packsFatias.push(...atomos);
    if (atomos.length < 2) continue;
    const anexo = normAnexo(it.anexo);
    caminhos.push({
      id: anexo,
      tipo: 'mix',
      label: anexo,
      atomos,
      pack: packAglut({
        tipo: 'mix_redutor',
        anexosLabel: anexo,
        atomos,
        mesLabel: it.mesLabel || fatos.mesLabel,
        guiaTotal: false,
        cenario: !!it.cenario,
        receitaMes: Number(it.receita) || 0,
        dasMes: Number(it.das) || 0,
      }),
    });
  }
  return { packsFatias, caminhos };
}

function montarCenariosAnexo(fatos, p) {
  const match = matchFatorFamilia({
    familia: 'serviço',
    enquadramentoLeve: p.enquadramentoLeve,
    emissaoCnae: p.emissaoCnae,
  });
  const packsFatias = [];
  const caminhos = [];
  for (const it of fatos.itemsServ) {
    const [a] = expandirItem(it, p, { ...fatos, mixFatorServico: false }, match);
    a.tipo = 'cenario_anexo';
    a.cenario = true;
    packsFatias.push(a);
    caminhos.push({
      id: a.anexo,
      tipo: 'cenario',
      label: a.anexo,
      atomos: [a],
      pack: {
        ...a,
        tipo: 'cenario_anexo',
        cenario: true,
        partes: [parteDeAtomo(a)],
      },
    });
  }
  return { packsFatias, caminhos };
}

function montarUnico(fatos, p) {
  const it = fatos.items[0];
  const atomos = expandirItem(it, p, fatos);
  const a = atomos[0];
  return {
    packsFatias: atomos,
    caminhos: [{
      id: a.anexo,
      tipo: 'unico',
      label: a.anexo,
      atomos,
      pack: {
        ...a,
        partes: atomos.map(parteDeAtomo),
      },
    }],
  };
}

/**
 * Validações estruturais do motor (para smoke em lote).
 * Retorna lista de erros (vazia = ok).
 */
function validarMotor(out) {
  const erros = [];
  if (!out || out.motivo) {
    if (out?.motivo === 'sem_das' || out?.motivo === 'vazio') return erros;
    if (out?.motivo) erros.push(`motivo:${out.motivo}`);
    return erros;
  }
  const caminhos = out.caminhos || [];
  if (!caminhos.length && !(out.packsFatias || []).length) {
    erros.push('sem_caminhos');
  }
  for (const c of caminhos) {
    const partes = c.pack?.partes || [];
    if (c.tipo === 'guia' || c.tipo === 'mix') {
      if (partes.length < 1) erros.push(`${c.id}:partes_vazio`);
      for (const pt of partes) {
        if (pt.fatorAliquota == null || !Number.isFinite(Number(pt.fatorAliquota))) {
          erros.push(`${c.id}:parte_sem_fator`);
        }
        if (!pt.rotuloFator) erros.push(`${c.id}:parte_sem_rotulo`);
      }
      if (c.tipo === 'guia' && partes.length >= 2) {
        const fams = new Set(partes.map((x) => x.familia));
        if (fams.has('mercadoria') && fams.has('serviço')) {
          const fMerc = partes.filter((x) => x.familia === 'mercadoria').map((x) => Number(x.fatorAliquota));
          const fServ = partes.filter((x) => x.familia === 'serviço').map((x) => Number(x.fatorAliquota));
          // Se emissão tem fatores distintos entre famílias, partes devem refletir
          if (out.fatos?.nFatoresEmissao >= 2 && fMerc.length && fServ.length) {
            const setM = new Set(fMerc.map(String));
            const setS = new Set(fServ.map(String));
            const overlap = [...setM].some((x) => setS.has(x));
            // Não obriga fatores diferentes se emissão coincidir; obriga cada parte ter fator
            if (!overlap && setM.size && setS.size) {
              /* ok — fatores distintos */
            }
          }
        }
      }
    }
    if (c.tipo === 'guia' || c.tipo === 'mix') {
      if (!c.pack?.anos?.length) erros.push(`${c.id}:sem_anos`);
    }
  }

  // Regra de ouro: se há ≥2 fatores na emissão (qualquer) e há guia/mix,
  // o aglutinado deve listar fator por linha (não sumir redutor)
  const packsTotais = out.packsTotais || caminhos.map((c) => c.pack);
  if ((out.fatos?.nFatoresEmissao || 0) >= 2) {
    for (const t of packsTotais) {
      if (!t?.partes || t.partes.length < 2) {
        // Caso 4 cenários: 1 parte por caminho ok
        if (out.perfil === 'cenarios_anexo') continue;
        if (out.perfil === 'unico') continue;
        if (!(t.partes && t.partes.length >= 1 && t.partes.every((x) => x.fatorAliquota != null))) {
          erros.push(`aglut:${t?.anexosLabel || '?'}:faltam_partes_com_fator`);
        }
      } else {
        const semFator = t.partes.filter((x) => x.fatorAliquota == null);
        if (semFator.length) erros.push(`aglut:${t.anexosLabel}:parte_sem_fator`);
      }
    }
  }

  // Não somar cenários: se multiAnexo, caminhos de serviço distintos não devem ser 1 só
  if (out.perfil === 'cenarios_anexo' && (out.fatos?.anexosServico || []).length >= 2) {
    if (caminhos.length < 2) erros.push('cenarios_aglutinados_indevido');
  }

  return erros;
}

function montarSimulacaoMotor(p = {}) {
  const fatos = extrairFatos(p);
  const perfil = perfilDeFatos(fatos);
  const caso = casoDePerfil(perfil);

  if (perfil === 'vazio') {
    return { caso: null, motivo: 'sem_das', motor: 'fatos-v1', fatos, perfil };
  }

  let montado;
  if (perfil === 'guia' || perfil === 'guia_mix') {
    montado = montarGuias(fatos, p);
  } else if (perfil === 'mix_fator') {
    montado = montarMixFator(fatos, p);
  } else if (perfil === 'cenarios_anexo') {
    montado = montarCenariosAnexo(fatos, p);
  } else {
    montado = montarUnico(fatos, p);
  }

  const packsTotais = montado.caminhos.map((c) => c.pack);
  const packsFatias = montado.packsFatias;

  if (!packsFatias.length) {
    return { caso: null, motivo: 'sem_das', motor: 'fatos-v1', fatos, perfil };
  }

  const out = {
    motor: 'fatos-v1',
    perfil,
    caso,
    fatos: {
      temMercadoria: fatos.temMercadoria,
      temServico: fatos.temServico,
      temGuiaMista: fatos.temGuiaMista,
      multiAnexoServico: fatos.multiAnexoServico,
      mixFatorServico: fatos.mixFatorServico,
      mixFatorComercio: fatos.mixFatorComercio,
      nFatoresEmissao: fatos.nFatoresEmissao,
      anexosServico: fatos.anexosServico,
    },
    multiCenario: fatos.multiAnexoServico,
    temGuiaMista: fatos.temGuiaMista,
    packsFatias,
    packsTotais,
    caminhos: montado.caminhos,
    gruposFator: (() => {
      const list = [];
      if (fatos.mixFatorServico) {
        for (const g of fatos.gruposServico) {
          list.push({
            fatorAliquota: g.fatorAliquota,
            perfilNome: g.perfilNome,
            pctEmissao: g._pct,
            temRedutor: g.temRedutor,
            familia: 'serviço',
          });
        }
      }
      if (fatos.mixFatorComercio) {
        for (const g of fatos.gruposComercio) {
          list.push({
            fatorAliquota: g.fatorAliquota,
            perfilNome: g.perfilNome,
            pctEmissao: g._pct,
            temRedutor: g.temRedutor,
            familia: 'mercadoria',
          });
        }
      }
      return list.length ? list : undefined;
    })(),
    fatorUnico: perfil === 'cenarios_anexo' || perfil === 'unico'
      ? (() => {
        const a = packsFatias[0];
        return a ? {
          fatorAliquota: a.fatorAliquota,
          perfilNome: a.perfilNome,
          temRedutor: a.temRedutor,
        } : undefined;
      })()
      : undefined,
  };

  // Caso 1 shape (compat render antigo se ainda houver)
  if (perfil === 'unico' && packsFatias.length === 1) {
    const a = packsFatias[0];
    Object.assign(out, {
      anexo: a.anexo,
      receitaMes: a.receitaMes,
      dasMes: a.dasMes,
      aliquotaEfetiva: a.aliquotaEfetiva,
      fatorAliquota: a.fatorAliquota,
      temRedutor: a.temRedutor,
      perfilNome: a.perfilNome,
      mesLabel: a.mesLabel,
      anos: a.anos,
    });
  }

  out._errosValidacao = validarMotor(out);
  return out;
}

module.exports = {
  montarSimulacaoMotor,
  validarMotor,
  expandirItem,
  packAglut,
  parteDeAtomo,
};
