/**
 * Orquestra carga de notas + tipagem A/B/C (Auditoria Fiscal).
 */
const { decryptFaturamentoRows } = require('../../utils/encryptFields');
const { extrairItensCfopDoXml } = require('../../utils/nfeMercadoriaXmlParse');
const { parsePa, listar12MesesAtePa } = require('../../utils/pgdasReceitasOpcao');
const tipagem = require('./af-tipagem');
let maps = require('./af-maps');
const afFatorR = require('./af-fator-r');
const { AsyncLocalStorage } = require('async_hooks');
const mapsContext = new AsyncLocalStorage();
const mapsDefault = maps;
maps = new Proxy({}, {
  get(_target, prop) {
    const api = mapsContext.getStore() || mapsDefault;
    const value = api[prop];
    return typeof value === 'function' ? value.bind(api) : value;
  },
});

function round2(n) {
  return Math.round((Number(n) + Number.EPSILON) * 100) / 100;
}

function cnaesDaEmpresa(empresa) {
  const out = [];
  const add = (c) => {
    const d = maps.onlyDigits(c);
    if (d && !out.includes(d)) out.push(d);
  };
  add(empresa?.cnae_fiscal);
  const sec = empresa?.cnaes_secundarios;
  if (Array.isArray(sec)) {
    for (const x of sec) {
      if (typeof x === 'string') add(x);
      else if (x && typeof x === 'object') add(x.codigo || x.cnae || x.code);
    }
  } else if (typeof sec === 'string') {
    try {
      const parsed = JSON.parse(sec);
      if (Array.isArray(parsed)) {
        for (const x of parsed) {
          if (typeof x === 'string') add(x);
          else if (x && typeof x === 'object') add(x.codigo || x.cnae || x.code);
        }
      }
    } catch {
      add(sec);
    }
  }
  return out;
}

function itensDaNota(row) {
  const dp = row.dados_parseados || {};
  if (Array.isArray(dp.itens) && dp.itens.length) {
    return dp.itens
      .map((i) => ({
        cfop: String(i.cfop || '').replace(/\D/g, ''),
        valor: Number(i.valor) || 0,
        ncm: String(i.ncm || '').replace(/\D/g, '') || null,
        xProd: i.xProd ? String(i.xProd).trim() : null,
      }))
      .filter((i) => i.cfop);
  }
  if (row.xml_conteudo) {
    return extrairItensCfopDoXml(row.xml_conteudo).map((i) => ({
      cfop: i.cfop,
      valor: i.valor,
      ncm: i.ncm || null,
      xProd: i.xProd ? String(i.xProd).trim() : null,
    }));
  }
  return [];
}

async function resolverPa(pool, empresaId) {
  const n = await pool.query(
    `SELECT MAX(competencia) AS pa FROM empresa_faturamento_notas
      WHERE empresa_id = $1
        AND situacao IS DISTINCT FROM 'cancelada'
        AND COALESCE(apenas_contabil, false) = false`,
    [empresaId]
  );
  return parsePa(n.rows[0]?.pa);
}

async function carregarNotasJanela(pool, empresaId, competencias) {
  const comps = [...new Set(
    (competencias || [])
      .map((c) => String(c || '').replace(/\D/g, '').slice(0, 6))
      .filter((c) => c.length === 6)
  )];
  if (!comps.length) return [];
  const sqlBase = `SELECT id, origem, valor_servico, codigo_servico, descricao_servico,
            dados_parseados, competencia
       FROM empresa_faturamento_notas
      WHERE empresa_id = $1
        AND competencia = ANY($2::text[])
        AND situacao IS DISTINCT FROM 'cancelada'
        AND COALESCE(apenas_contabil, false) = false`;
  const params = [empresaId, comps];
  let r;
  try {
    r = await pool.query(`${sqlBase}
        AND COALESCE(impacta_faturamento, COALESCE(sentido, 'emitida') = 'emitida') = true`, params);
  } catch (err) {
    // Schema local sem tenant-073 (coluna sentido) — trata tudo como emitida
    if (err && err.code === '42703') {
      r = await pool.query(sqlBase, params);
    } else {
      throw err;
    }
  }
  const rows = decryptFaturamentoRows(r.rows || []);
  // XML é a coluna mais pesada. Só buscar o conteúdo integral quando o JSON
  // parseado não contém itens e a nota tampouco tem dados suficientes de serviço.
  const precisaXml = rows.filter((row) => {
    const itens = row.dados_parseados?.itens;
    return !(Array.isArray(itens) && itens.length)
      && !(row.codigo_servico || row.descricao_servico || Number(row.valor_servico) > 0);
  }).map((row) => row.id);
  if (precisaXml.length) {
    const xmlPorId = new Map();
    for (let i = 0; i < precisaXml.length; i += 500) {
      const lote = precisaXml.slice(i, i + 500);
      const xr = await pool.query('SELECT id, xml_conteudo FROM empresa_faturamento_notas WHERE empresa_id=$1 AND id=ANY($2::bigint[])', [empresaId, lote]);
      for (const row of decryptFaturamentoRows(xr.rows || [])) xmlPorId.set(row.id, row.xml_conteudo);
    }
    for (const row of rows) row.xml_conteudo = xmlPorId.get(row.id) || null;
  }
  return rows;
}

function agregarAchados(achados) {
  const porTipo = { A: [], B: [], C: [], OK: [] };
  const totais = {
    valorTotal: 0,
    valorOk: 0,
    valorA: 0,
    valorB: 0,
    valorC: 0,
    qtdItens: 0,
    qtdOk: 0,
    qtdA: 0,
    qtdB: 0,
    qtdC: 0,
  };
  for (const a of achados) {
    const v = Number(a.valor) || 0;
    totais.valorTotal = round2(totais.valorTotal + v);
    totais.qtdItens += 1;
    const t = a.tipagem?.tipo;
    if (t === 'A' || t === 'B' || t === 'C') {
      porTipo[t].push(a);
      totais[`valor${t}`] = round2(totais[`valor${t}`] + v);
      totais[`qtd${t}`] += 1;
    } else {
      porTipo.OK.push(a);
      totais.valorOk = round2(totais.valorOk + v);
      totais.qtdOk += 1;
    }
  }
  const base = totais.valorTotal || 0;
  const perc = (x) => (base > 0 ? Math.round((x / base) * 1000) / 10 : 0);
  return {
    porTipo,
    totais: {
      ...totais,
      percOk: perc(totais.valorOk),
      percA: perc(totais.valorA),
      percB: perc(totais.valorB),
      percC: perc(totais.valorC),
    },
  };
}

/** Agrega por código de serviço / NCM — visão tipo Reforma (emissão). */
function agregarPorCodigo(itens, fatorR) {
  const serv = new Map();
  const merc = new Map();
  for (const it of itens) {
    const v = Number(it.valor) || 0;
    const status = it.tipagem?.tipo || 'OK';
    if (it.especie === 'servico') {
      const cod = it.codigo_servico || it.norm?.itemLc116 || it.norm?.cTribNac || 'sem-código';
      const key = String(cod);
      const cur = serv.get(key) || {
        codigo: key,
        itemLc116: it.norm?.itemLc116 || null,
        cTribNac: it.norm?.cTribNac || null,
        cnaeResolvido: it.cnaeResolvido || null,
        cnaesMapa: it.cnaesMapa || [],
        valor: 0,
        qtd: 0,
        tipados: { OK: 0, A: 0, B: 0, C: 0 },
      };
      cur.valor = round2(cur.valor + v);
      cur.qtd += 1;
      cur.tipados[status] = (cur.tipados[status] || 0) + 1;
      if (!cur.cnaeResolvido && it.cnaeResolvido) cur.cnaeResolvido = it.cnaeResolvido;
      serv.set(key, cur);
    } else {
      const ncm = it.ncmNorm || it.ncm || 'sem-ncm';
      const key = `${ncm}|${it.cfop || ''}`;
      const cur = merc.get(key) || {
        ncm: ncm === 'sem-ncm' ? null : ncm,
        cfop: it.cfop || null,
        xProd: it.xProd || null,
        cnaeResolvido: it.cnaeResolvido || null,
        entradaId: it.entradaId || null,
        cnaesMapa: it.cnaesMapa || [],
        valor: 0,
        qtd: 0,
        tipados: { OK: 0, A: 0, B: 0, C: 0 },
      };
      cur.valor = round2(cur.valor + v);
      cur.qtd += 1;
      cur.tipados[status] = (cur.tipados[status] || 0) + 1;
      if (!cur.cnaeResolvido && it.cnaeResolvido) cur.cnaeResolvido = it.cnaeResolvido;
      if (!cur.xProd && it.xProd) cur.xProd = it.xProd;
      merc.set(key, cur);
    }
  }
  const sortV = (a, b) => (b.valor || 0) - (a.valor || 0);
  const comDesc = (g) => ({
    ...g,
    cnaeResolvidoDesc: g.cnaeResolvido ? maps.descricaoCnae(g.cnaeResolvido) : null,
    anexoSimples: g.cnaeResolvido ? anexoDoCnae(g.cnaeResolvido, fatorR) : null,
  });
  return {
    servico: [...serv.values()].map(comDesc).sort(sortV),
    mercadoria: [...merc.values()].map(comDesc).sort(sortV),
  };
}

/** Núcleo da descrição (sem acento/caixa/local) para agrupar o mesmo serviço. */
function normalizarDescChave(desc) {
  const s = String(desc || '')
    .normalize('NFD').replace(/[̀-ͯ]/g, '')
    .toUpperCase().replace(/\s+/g, ' ').trim();
  if (!s) return null;
  // corta no 1º separador (vírgula/ponto/; ) — o local costuma vir depois
  const nucleo = s.split(/[,.;]/)[0].trim();
  return nucleo.length >= 8 ? nucleo : null;
}

/**
 * Mesma descrição de serviço emitida sob itens LC 116 diferentes na janela.
 * Sinal FORTE de erro de emissão — independe do mapa/CNAE (hidrômetro
 * emitido como 07.02 e 17.12).
 */
function detectarDescricaoMultiCodigo(achados) {
  const grupos = new Map(); // chave → Map(codigo → { codigo, valor, qtd })
  for (const it of achados) {
    if (it.especie !== 'servico') continue;
    const chave = normalizarDescChave(it.discriminacao);
    if (!chave) continue;
    const cod = it.norm?.itemLc116 || (it.codigo_servico ? String(it.codigo_servico) : null);
    if (!cod) continue;
    if (!grupos.has(chave)) grupos.set(chave, { desc: it.discriminacao, cods: new Map() });
    const g = grupos.get(chave);
    const cur = g.cods.get(cod) || { codigo: cod, valor: 0, qtd: 0 };
    cur.valor = round2(cur.valor + (Number(it.valor) || 0));
    cur.qtd += 1;
    g.cods.set(cod, cur);
  }
  const conflitos = [];
  for (const g of grupos.values()) {
    if (g.cods.size < 2) continue; // só é conflito com >1 código
    const codigos = [...g.cods.values()].sort((a, b) => b.valor - a.valor);
    conflitos.push({
      descricao: String(g.desc || '').replace(/\s+/g, ' ').trim().slice(0, 100),
      qtdCodigos: codigos.length,
      codigos,
      valorTotal: round2(codigos.reduce((s, c) => s + c.valor, 0)),
    });
  }
  return conflitos.sort((a, b) => b.valorTotal - a.valorTotal).slice(0, 50);
}

/** Anexo do Simples do CNAE resolvido (+ Fator R decidido quando há folha). */
function anexoDoCnae(cnae, fatorR) {
  const a = cnae ? maps.anexoSimplesDoCnae(cnae) : null;
  if (!a) return null;
  const res = { anexos: a.anexos || [], fator_r: !!a.fator_r, permitido_simples: a.permitido_simples || null };
  // Atividade Fator R + folha informada → decide III ou V de fato.
  if (a.fator_r && fatorR?.anexo) {
    res.anexoEfetivo = fatorR.anexo;
    res.fatorRPerc = fatorR.perc;
  } else if (a.fator_r && fatorR && !fatorR.temFolha) {
    res.avisoFatorR = 'Informe a folha (Fator R) para decidir III ou V.';
  }
  return res;
}

/** Cruzamento NBS/cClassTrib (IBS-CBS) do item LC 116 de um serviço. Null se não há. */
function nbsDoServico(itemLc116) {
  const c = itemLc116 ? maps.nbsPorItemLc116(itemLc116) : null;
  if (!c) return null;
  const nbs = (c.nbs || []).map((n) => n.codigo);
  return {
    qtdNbs: nbs.length,
    nbs: nbs.slice(0, 6),
    cClassTrib: (c.cClassTrib || []).map((x) => x.codigo).slice(0, 6),
    indOp: c.indOp || null,
  };
}

/**
 * T-AUD-C12 — agrupa os achados C por AÇÃO, não por tipo.
 *
 * O contador não precisa de 101 linhas iguais: precisa saber que existem dois
 * problemas distintos, resolvidos em lugares diferentes —
 *   C1 → corrigir o código na emissão (prefeitura)
 *   C2 → incluir o CNAE no cartão CNPJ (Receita)
 */
function agruparPlanoAcao(itens) {
  const grupos = new Map();
  for (const it of itens || []) {
    const t = it.tipagem;
    if (t?.tipo !== 'C' || !t.subtipo) continue;
    const chave = `${t.subtipo}|${t.itemSugerido || '-'}|${t.cnaeSugerido || '-'}`;
    if (!grupos.has(chave)) {
      grupos.set(chave, {
        subtipo: t.subtipo,
        acao: t.acao || null,
        onde: t.onde || null,
        itemSugerido: t.itemSugerido || null,
        cnaeSugerido: t.cnaeSugerido || null,
        cnaesQueExplicam: t.cnaesQueExplicam || null,
        qtd: 0,
        valor: 0,
      });
    }
    const g = grupos.get(chave);
    g.qtd += 1;
    g.valor = round2(g.valor + (Number(it.valor) || 0));
  }
  return [...grupos.values()].sort((a, b) => b.valor - a.valor);
}

function serializarItem(it, fatorR) {
  const tipo = it.tipagem?.tipo || null;
  const itemLc116 = it.norm?.itemLc116 || null;
  return {
    especie: it.especie,
    notaId: it.notaId,
    competencia: it.competencia,
    valor: round2(Number(it.valor) || 0),
    status: tipo ? 'tipado' : (it.status === 'ok' || !it.status ? 'ok' : it.status),
    tipagem: it.tipagem
      ? {
        tipo: it.tipagem.tipo,
        motivo: it.tipagem.motivo,
        frase: it.tipagem.frase,
        // A/B = erro claro (corrigir); C = revisar (pergunta pro contador).
        natureza: it.tipagem.tipo === 'C' ? 'revisar' : 'erro',
        // T-AUD-C12 — C1 (código errado na nota) × C2 (CNAE faltando no CNPJ).
        ...(it.tipagem.subtipo
          ? {
            subtipo: it.tipagem.subtipo,
            acao: it.tipagem.acao || null,
            onde: it.tipagem.onde || null,
            itemSugerido: it.tipagem.itemSugerido || null,
            cnaeSugerido: it.tipagem.cnaeSugerido || null,
            cnaesQueExplicam: it.tipagem.cnaesQueExplicam || null,
            cnaesFaltando: it.tipagem.cnaesFaltando || null,
            regra: it.tipagem.regra || null,
          }
          : {}),
      }
      : null,
    // serviço
    codigo_servico: it.codigo_servico || null,
    itemLc116,
    cTribNac: it.norm?.cTribNac || null,
    discriminacao: it.discriminacao
      ? String(it.discriminacao).replace(/\s+/g, ' ').trim().slice(0, 120)
      : null,
    // mercadoria
    ncm: it.ncmNorm || it.ncm || null,
    cfop: it.cfop || null,
    xProd: it.xProd ? String(it.xProd).slice(0, 80) : null,
    // resolução
    cnaeResolvido: it.cnaeResolvido || null,
    cnaeResolvidoDesc: it.cnaeResolvido ? maps.descricaoCnae(it.cnaeResolvido) : null,
    // cruzamento base nova (motor cruzar)
    anexoSimples: anexoDoCnae(it.cnaeResolvido, fatorR),
    nbsCruzamento: it.especie === 'servico' ? nbsDoServico(itemLc116) : null,
    cnaesMapa: (it.cnaesMapa || []).slice(0, 12),
    entradaId: it.entradaId || null,
  };
}

/**
 * @param {object} pool
 * @param {number} empresaId
 * @param {object} empresa — row empresas
 * @param {{ competencias?: string[] }} [opts]
 */
async function auditarEmpresaInterno(pool, empresaId, empresa, opts = {}) {
  let comps = opts.competencias;
  let pa = null;
  if (!comps?.length) {
    pa = await resolverPa(pool, empresaId);
    comps = pa ? listar12MesesAtePa(pa).map(String) : [];
  }
  const cnaesEmpresa = cnaesDaEmpresa(empresa);
  const rows = await carregarNotasJanela(pool, empresaId, comps);
  const achados = [];

  for (const row of rows) {
    const itens = itensDaNota(row);
    if (itens.length) {
      for (const it of itens) {
        achados.push(tipagem.classificarItemMercadoria({
          ...it,
          cnaesEmpresa,
          notaId: row.id,
          competencia: row.competencia,
        }));
      }
      continue;
    }
    if (row.codigo_servico || tipagem.extrairDiscriminacao(row) || Number(row.valor_servico) > 0) {
      achados.push(tipagem.classificarNotaServico({
        codigo_servico: row.codigo_servico,
        discriminacao: tipagem.extrairDiscriminacao(row),
        valor: row.valor_servico,
        cnaesEmpresa,
        notaId: row.id,
        competencia: row.competencia,
      }));
    }
  }

  const agg = agregarAchados(achados);
  const paNum = pa || parsePa(comps[comps.length - 1]);
  const fatorR = paNum
    ? await afFatorR.calcularFatorR(pool, empresaId, paNum, agg.totais.valorTotal)
    : null;
  const itens = achados
    .map((it) => serializarItem(it, fatorR))
    .sort((a, b) => (b.valor || 0) - (a.valor || 0));
  const problemas = itens.filter((i) => i.tipagem?.tipo);
  const porCodigo = agregarPorCodigo(achados, fatorR);
  const inconsistencias = detectarDescricaoMultiCodigo(achados);
  const listaCompleta = Boolean(opts.listaCompleta);

  return {
    empresaId,
    pa: pa ? String(pa) : (comps[comps.length - 1] || null),
    competencias: comps,
    cnaesEmpresa,
    cnaePrincipal: maps.onlyDigits(empresa?.cnae_fiscal) || null,
    cnaePrincipalDesc: maps.descricaoCnae(empresa?.cnae_fiscal),
    cnaePrincipalAnexo: anexoDoCnae(empresa?.cnae_fiscal, fatorR),
    cnaesEmpresaDesc: cnaesEmpresa.map((c) => ({
      cnae: c,
      descricao: maps.descricaoCnae(c),
      anexoSimples: anexoDoCnae(c, fatorR),
    })),
    fatorR,
    resumo: agg.totais,
    cards: {
      ok: { valor: agg.totais.valorOk, perc: agg.totais.percOk, qtd: agg.totais.qtdOk },
      A: { valor: agg.totais.valorA, perc: agg.totais.percA, qtd: agg.totais.qtdA, label: 'Estrutural (PDV/código)' },
      B: { valor: agg.totais.valorB, perc: agg.totais.percB, qtd: agg.totais.qtdB, label: 'Descrição × código' },
      C: { valor: agg.totais.valorC, perc: agg.totais.percC, qtd: agg.totais.qtdC, label: 'Revisar · código × CNAE', natureza: 'revisar' },
    },
    /** Só A/B/C (compat). */
    achados: listaCompleta ? problemas : problemas.slice(0, 500),
    /** Lista tipada — PDF usa listaCompleta; API painel limita 800. */
    itens: listaCompleta ? itens : itens.slice(0, 800),
    porCodigo,
    /** Mesma descrição × códigos diferentes na janela — revisar emissão. */
    inconsistencias,
    /** T-AUD-C12 — C separado por ação: C1 corrigir emissão · C2 incluir CNAE. */
    planoAcao: agruparPlanoAcao(itens),
    notasLidas: rows.length,
  };
}

async function auditarEmpresa(pool, empresaId, empresa, opts = {}) {
  const adapter = opts.mapsAdapter || mapsDefault;
  return mapsContext.run(adapter, () => tipagem.withMaps(
    adapter,
    () => auditarEmpresaInterno(pool, empresaId, empresa, opts),
  ));
}

module.exports = {
  auditarEmpresa,
  cnaesDaEmpresa,
  itensDaNota,
  agregarAchados,
  carregarNotasJanela,
  detectarDescricaoMultiCodigo,
};
