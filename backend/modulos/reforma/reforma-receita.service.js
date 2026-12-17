/**
 * Receita para o motor da Reforma: RBT12 (janela de 12 competências),
 * faturamento do mês real e detector de competências faltantes.
 *
 * @module modulos/reforma/reforma-receita
 */
const {
  parsePa,
  paLabel,
  listar12MesesAntesPa,
  listarCompetenciasEntre,
} = require('../../utils/pgdasReceitasOpcao');
const reformaAnexoCfop = require('./reforma-anexo-cfop.service');

function round2(n) {
  return Math.round((Number(n) + Number.EPSILON) * 100) / 100;
}

function compStr(pa) {
  const n = parsePa(pa);
  return n ? String(n) : null;
}

/**
 * PA (mês de apuração) = maior competência com nota ativa; senão maior PGDAS; senão null.
 */
async function resolverPeriodoApuracao(pool, empresaId, { competenciaMaxima = null } = {}) {
  const n = await pool.query(
    `SELECT MAX(competencia) AS pa FROM empresa_faturamento_notas
      WHERE empresa_id = $1
        AND situacao IS DISTINCT FROM 'cancelada'
        AND COALESCE(apenas_contabil, false) = false
        ${competenciaMaxima ? 'AND competencia <= $2' : ''}`,
    competenciaMaxima ? [empresaId, competenciaMaxima] : [empresaId]
  );
  const paNotas = parsePa(n.rows[0]?.pa);
  if (paNotas) return paNotas;

  const p = await pool.query(
    `SELECT MAX(competencia) AS pa FROM empresa_pgdas_transmissao WHERE empresa_id = $1
      ${competenciaMaxima ? 'AND competencia <= $2' : ''}`,
    competenciaMaxima ? [empresaId, competenciaMaxima] : [empresaId]
  );
  return parsePa(p.rows[0]?.pa);
}

/**
 * Mapa competencia(AAAAMM string) → soma valor_servico (notas ativas),
 * já descontando fatias de CFOP que não são receita (transferência/devolução/remessa).
 */
async function mapaReceitaNotas(pool, empresaId, competencias, opts = {}) {
  const comps = (competencias || []).map(compStr).filter(Boolean);
  const map = Object.create(null);
  if (!comps.length) return map;
  for (const c of comps) map[c] = 0;

  const r = await pool.query(
    `SELECT competencia, COALESCE(SUM(COALESCE(valor_receita, valor_servico)), 0)::float AS total
       FROM empresa_faturamento_notas
      WHERE empresa_id = $1
        AND competencia = ANY($2::text[])
        AND situacao IS DISTINCT FROM 'cancelada'
        AND COALESCE(apenas_contabil, false) = false
        AND COALESCE(impacta_faturamento, COALESCE(sentido, 'emitida') = 'emitida') = true
      GROUP BY competencia`,
    [empresaId, comps]
  );
  for (const row of r.rows) {
    const c = compStr(row.competencia);
    if (c) map[c] = round2(Number(row.total) || 0);
  }

  // Legado sem valor_receita: ainda desconta CFOP não-receita na leitura.
  // Notas já com valor_receita preenchido NÃO entram de novo no mapaExcluido.
  const excluidos = await reformaAnexoCfop.mapaExcluidoNaoReceita(pool, empresaId, comps, {
    soSemValorReceita: true,
    rows: opts.rows,
  });
  for (const c of comps) {
    const exc = Number(excluidos[c]) || 0;
    if (exc > 0) map[c] = round2(Math.max(0, (map[c] || 0) - exc));
  }
  return map;
}

/**
 * Mapa competencia → receita_pa do PGDAS (quando houver).
 */
async function mapaReceitaPgdas(pool, empresaId, competencias) {
  const comps = (competencias || []).map(compStr).filter(Boolean);
  const map = Object.create(null);
  if (!comps.length) return map;
  const r = await pool.query(
    `SELECT competencia, receita_pa::numeric AS total
       FROM empresa_pgdas_transmissao
      WHERE empresa_id = $1 AND competencia = ANY($2::text[])`,
    [empresaId, comps]
  );
  for (const row of r.rows) {
    const c = compStr(row.competencia);
    if (c) map[c] = round2(Number(row.total) || 0);
  }
  return map;
}

/**
 * Competências “conhecidas” (têm nota ou registro de importação — inclusive zerado).
 */
async function competenciasConhecidas(pool, empresaId) {
  const r = await pool.query(
    `SELECT DISTINCT competencia FROM (
        SELECT competencia FROM empresa_faturamento_notas
         WHERE empresa_id = $1
           AND situacao IS DISTINCT FROM 'cancelada'
           AND COALESCE(apenas_contabil, false) = false
        UNION
        SELECT competencia FROM empresa_faturamento_importacao
         WHERE empresa_id = $1
      ) t`,
    [empresaId]
  );
  return r.rows.map((x) => compStr(x.competencia)).filter(Boolean).sort();
}

/**
 * RBT12 = soma dos 12 meses anteriores ao PA. Mês sem movimento = 0 e ocupa a janela.
 * Prefere notas; se o mês não tem nota mas tem PGDAS, usa PGDAS.
 */
async function calcularRbt12(pool, empresaId, periodoApuracao, opts = {}) {
  const pa = parsePa(periodoApuracao);
  if (!pa) {
    return {
      rbt12: 0,
      pa: null,
      janela: [],
      fonte: 'vazio',
      meses: [],
      temSplitTipo: false,
      totalServico: 0,
      totalComercio: 0,
    };
  }
  const pas = listar12MesesAntesPa(pa);
  const comps = pas.map(compStr);
  const [notas, pgdas] = await Promise.all([
    mapaReceitaNotas(pool, empresaId, comps, { rows: opts.rows }),
    mapaReceitaPgdas(pool, empresaId, comps),
  ]);

  const porFamilia = await reformaAnexoCfop.mapaReceitaPorFamiliaPorCompetencia(pool, empresaId, comps, { rows: opts.rows });

  let temNota = false;
  const mesesFinal = comps.map((c) => {
    const vn = Number(notas[c]) || 0;
    const vp = pgdas[c] != null ? Number(pgdas[c]) || 0 : null;
    let valor = 0;
    let fonte = 'zero';
    if (vn > 0) {
      valor = vn;
      fonte = 'notas';
      temNota = true;
    } else if (vp != null && vp > 0) {
      valor = vp;
      fonte = 'pgdas';
    }
    const fam = porFamilia[c] || { servico: 0, comercio: 0, I: 0, II: 0 };
    const servico = fonte === 'notas' ? round2(Number(fam.servico) || 0) : null;
    const comercio = fonte === 'notas' ? round2(Number(fam.comercio) || 0) : null;
    const anexoI = fonte === 'notas' ? round2(Number(fam.I) || 0) : null;
    const anexoII = fonte === 'notas' ? round2(Number(fam.II) || 0) : null;
    // Linha Total = Serviço + Comércio (evita 1.312,01 × 1.312,00 no PDF)
    if (fonte === 'notas' && (servico != null || comercio != null)) {
      valor = round2((Number(servico) || 0) + (Number(comercio) || 0));
    } else {
      valor = round2(valor);
    }
    return {
      competencia: c,
      label: paLabel(c),
      valor,
      fonte,
      servico,
      comercio,
      I: anexoI,
      II: anexoII,
    };
  });

  const rbt12 = round2(mesesFinal.reduce((s, m) => s + m.valor, 0));
  const totServico = round2(mesesFinal.reduce((s, m) => s + (Number(m.servico) || 0), 0));
  const totComercio = round2(mesesFinal.reduce((s, m) => s + (Number(m.comercio) || 0), 0));
  return {
    rbt12,
    pa,
    janela: comps,
    fonte: temNota ? 'notas_12m' : (rbt12 > 0 ? 'pgdas_12m' : 'zero'),
    meses: mesesFinal,
    temSplitTipo: totServico > 0 || totComercio > 0,
    totalServico: totServico,
    totalComercio: totComercio,
  };
}

/**
 * Faturamento do mês de apuração: real das notas (ou PGDAS); só cai na média se zerado.
 */
function resolverFaturamentoMes({ pa, receitaMes, rbt12 }) {
  const real = round2(Number(receitaMes) || 0);
  if (real > 0) {
    return {
      faturamentoMes: real,
      fonteFatMes: 'real',
      labelFatMes: pa ? `competência ${paLabel(pa)} (real)` : 'real',
    };
  }
  const media = round2((Number(rbt12) || 0) / 12);
  return {
    faturamentoMes: media,
    fonteFatMes: 'media_rbt12',
    labelFatMes: pa
      ? `estimado — ${paLabel(pa)} sem movimento (média RBT12÷12)`
      : 'estimado (média RBT12÷12)',
  };
}

/**
 * Base mensal = ÚLTIMO mês com faturamento de CADA família (serviço × comércio).
 * Se `competenciaOverride` (AAAAMM) vier preenchido, usa ESSE mês para todas as famílias.
 *
 * @param {{ rbt12Detalhe?: object, anexosCadastro?: string[], competenciaOverride?: string|null }} p
 */
function escolherCompetenciaReferencia(p) {
  const cad = [...new Set((p.anexosCadastro || []).map((a) => String(a).toUpperCase()).filter(Boolean))];
  const querServ = cad.length
    ? cad.some((a) => ['III', 'IV', 'V'].includes(a))
    : true;
  const querMerc = cad.some((a) => a === 'I' || a === 'II');

  const meses = [...(p.rbt12Detalhe?.meses || [])]
    .filter((m) => m && m.competencia)
    .sort((a, b) => String(a.competencia).localeCompare(String(b.competencia)));

  const overrideRaw = String(p.competenciaOverride || '').replace(/\D/g, '');
  const competenciaOverride = /^\d{6}$/.test(overrideRaw) ? overrideRaw : null;

  function ultimoCom(pred) {
    for (let i = meses.length - 1; i >= 0; i -= 1) {
      if (pred(meses[i])) return meses[i];
    }
    return null;
  }

  function mesPorCompetencia(comp) {
    return meses.find((m) => String(m.competencia) === String(comp)) || null;
  }

  const porFamilia = { I: 0, II: 0, servico: 0 };
  const bases = [];
  const notasSemFat = [];
  const fonteFatMes = competenciaOverride ? 'manual_contador' : 'ultimo_mes_por_anexo';

  function pushServico(m) {
    const v = round2(Number(m.servico) || 0);
    if (v <= 0) return false;
    porFamilia.servico = v;
    const anexosServ = cad.filter((a) => ['III', 'IV', 'V'].includes(a));
    bases.push({
      familia: 'servico',
      tipoLabel: 'Serviço',
      anexos: anexosServ,
      anexosLabel: anexosServ.join('/') || 'serviço',
      competencia: String(m.competencia),
      label: m.label || paLabel(m.competencia),
      valor: v,
    });
    return true;
  }

  function pushComercio(m) {
    const vCom = round2(Number(m.comercio) || 0);
    if (vCom <= 0) return false;
    const vI = round2(Number(m.I) || 0);
    const vII = round2(Number(m.II) || 0);
    if (vI > 0 || vII > 0) {
      porFamilia.I = vI;
      porFamilia.II = vII;
    } else {
      const mercCad = cad.find((a) => a === 'I' || a === 'II') || 'II';
      if (mercCad === 'I') porFamilia.I = vCom;
      else porFamilia.II = vCom;
    }
    const anexosMerc = cad.filter((a) => a === 'I' || a === 'II');
    bases.push({
      familia: 'comercio',
      tipoLabel: 'Comércio',
      anexos: anexosMerc,
      anexosLabel: anexosMerc.join('/') || 'comércio',
      competencia: String(m.competencia),
      label: m.label || paLabel(m.competencia),
      valor: vCom,
    });
    return true;
  }

  if (competenciaOverride) {
    const m = mesPorCompetencia(competenciaOverride);
    if (!m) {
      notasSemFat.push(`mês ${paLabel(competenciaOverride)} (sem dados na janela RBT12)`);
    } else {
      const temServ = pushServico(m);
      const temCom = pushComercio(m);
      if (!temServ && querServ && cad.some((a) => ['III', 'IV', 'V'].includes(a))) {
        notasSemFat.push('serviço');
      }
      if (!temCom && querMerc) notasSemFat.push('comércio');
      // Cadastro sem anexo tipado → usa valor total do mês
      if (!querMerc && !cad.some((a) => ['III', 'IV', 'V'].includes(a))) {
        const v = round2(Number(m.valor) || 0);
        if (v > 0) {
          porFamilia.servico = v;
          bases.push({
            familia: 'servico',
            tipoLabel: 'Receita',
            anexos: [],
            anexosLabel: '',
            competencia: String(m.competencia),
            label: m.label || paLabel(m.competencia),
            valor: v,
          });
        }
      }
    }
  } else {
    if (querServ) {
      const m = ultimoCom((x) => round2(Number(x.servico) || 0) > 0);
      if (m) pushServico(m);
      else if (cad.some((a) => ['III', 'IV', 'V'].includes(a))) notasSemFat.push('serviço');
    }

    if (querMerc) {
      const m = ultimoCom((x) => round2(Number(x.comercio) || 0) > 0);
      if (m) pushComercio(m);
      else notasSemFat.push('comércio');
    }

    // Cadastro sem anexo de serviço nem mercadoria classificado → último mês com qualquer valor
    if (!querMerc && !cad.some((a) => ['III', 'IV', 'V'].includes(a))) {
      const m = ultimoCom((x) => round2(Number(x.valor) || 0) > 0);
      if (m) {
        const v = round2(Number(m.valor) || 0);
        porFamilia.servico = v;
        bases.push({
          familia: 'servico',
          tipoLabel: 'Receita',
          anexos: [],
          anexosLabel: '',
          competencia: String(m.competencia),
          label: m.label || paLabel(m.competencia),
          valor: v,
        });
      }
    }
  }

  const faturamentoMes = round2(porFamilia.I + porFamilia.II + porFamilia.servico);
  const fmtR = (n) => Number(n || 0).toLocaleString('pt-BR', {
    minimumFractionDigits: 0,
    maximumFractionDigits: 0,
  });
  const partes = bases.map((b) => {
    const anx = b.anexosLabel ? ` (Anexo ${b.anexosLabel})` : '';
    return `${b.tipoLabel}${anx}: ${b.label} — R$ ${fmtR(b.valor)}`;
  });
  for (const tipo of notasSemFat) {
    partes.push(`sem faturamento de ${tipo} nos últimos 12 meses`);
  }

  const comps = [...new Set(bases.map((b) => b.competencia))];
  // Um mês só → rótulo único; meses mistos → null (o PDF lista cada base)
  const competencia = comps.length === 1 ? comps[0] : (competenciaOverride || null);

  let labelFatMes = partes.join(' · ') || 'sem faturamento nos últimos 12 meses';
  if (competenciaOverride) {
    const lab = paLabel(competenciaOverride);
    labelFatMes = `Base do mês: ${lab} (escolhida pelo contador)`
      + (partes.length ? ` · ${partes.join(' · ')}` : '');
  }

  return {
    competencia,
    faturamentoMes,
    fonteFatMes,
    labelFatMes,
    porFamilia,
    bases,
    notasSemFat,
    usarFamiliaPa: false,
    competenciaOverride: competenciaOverride || null,
  };
}

/**
 * Meses do meio da série sem nota e sem importação confirmada.
 */
async function detectarCompetenciasFaltantes(pool, empresaId) {
  const conhecidas = await competenciasConhecidas(pool, empresaId);
  if (conhecidas.length < 2) {
    return { faltantes: [], serieContinua: conhecidas.map((c) => ({ competencia: c, faltante: false })) };
  }
  const de = conhecidas[0];
  const ate = conhecidas[conhecidas.length - 1];
  const set = new Set(conhecidas);
  const continua = listarCompetenciasEntre(de, ate).map(compStr);
  const serieContinua = continua.map((c) => ({
    competencia: c,
    faltante: !set.has(c),
  }));
  const faltantes = serieContinua.filter((x) => x.faltante).map((x) => x.competencia);
  return { faltantes, serieContinua, de, ate };
}

/**
 * Série mensal para o gráfico: contínua entre min e max, com flag faltante + valores.
 */
async function serieFaturamentoContinua(pool, empresaId, { impostoPorComp = null } = {}) {
  const { faltantes, serieContinua, de, ate } = await detectarCompetenciasFaltantes(pool, empresaId);
  if (!serieContinua.length) return { serie: [], faltantes: [] };

  const comps = serieContinua.map((x) => x.competencia);
  const [notas, pgdas] = await Promise.all([
    mapaReceitaNotas(pool, empresaId, comps),
    mapaReceitaPgdas(pool, empresaId, comps),
  ]);

  const serie = serieContinua.map((x) => {
    const c = x.competencia;
    const vn = Number(notas[c]) || 0;
    const vp = pgdas[c] != null ? Number(pgdas[c]) || 0 : 0;
    const fat = vn > 0 ? vn : vp;
    const imposto = impostoPorComp && impostoPorComp[c] != null
      ? Number(impostoPorComp[c]) || 0
      : 0;
    return {
      competencia: c,
      faturamento: round2(fat),
      imposto,
      faltante: x.faltante,
    };
  });

  return { serie, faltantes, de, ate };
}

module.exports = {
  resolverPeriodoApuracao,
  calcularRbt12,
  resolverFaturamentoMes,
  escolherCompetenciaReferencia,
  detectarCompetenciasFaltantes,
  serieFaturamentoContinua,
  mapaReceitaNotas,
  mapaReceitaPgdas,
  round2,
};
