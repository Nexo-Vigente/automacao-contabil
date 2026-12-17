/**
 * Emissão por CNAE (leve) — janela RBT12, sem tabela monstro de auditoria.
 * Agrega notas via; **fator** = catálogo v2 (+ gate art. 273 / NCM).
 */
'use strict';

const { pool } = require('../../../config/database');
const reformaReceita = require('../reforma-receita.service');
const reformaCodigoServico = require('../reforma-codigo-servico.service');
const reformaAnexoCfop = require('../reforma-anexo-cfop.service');
const cnaeAnexoSimples = require('../../../services/cnae-anexo-simples.service');
const { statusCnaeCatalogo, resolverEnquadramentoCatalogoV2 } = require('./catalogo-cnae-status-v2');
const { carregar } = require('./dados-v2');
const {
  listarCnaesEmpresaV2,
  empresaParaMotorV2,
} = require('./classificar-cnae-v2');
const { carregarNotasProjecao } = require('./notas-projecao-v2');

let _ncmPrefs = null;

function ncmPrefsOrdenados() {
  if (_ncmPrefs) return _ncmPrefs;
  const ncm = carregar('ncm_redutor');
  _ncmPrefs = Object.entries(ncm.por_prefixo || {}).sort((a, b) => b[0].length - a[0].length);
  return _ncmPrefs;
}

/** Lookup fator NCM no mapa v2 (prefixo mais longo). */
function hitNcmRedutorV2(ncm) {
  const d = onlyDigits(ncm);
  if (!d) return null;
  for (const [pref, row] of ncmPrefsOrdenados()) {
    if (!pref || !d.startsWith(pref)) continue;
    if (row == null || row.excluido) return null;
    if (row.fator != null && Number.isFinite(Number(row.fator))) {
      return {
        fator: Number(row.fator),
        perfil: row.perfil || null,
        artigo: row.artigo != null ? String(row.artigo) : null,
        anexo: row.anexo || null,
        redutor: row.redutor || null,
      };
    }
    if (row.redutor === 'zero') {
      return { fator: 0, perfil: row.perfil || null, artigo: row.artigo != null ? String(row.artigo) : null, anexo: row.anexo || null, redutor: 'zero' };
    }
    if (row.redutor === 'reducao_60') {
      return { fator: 0.4, perfil: row.perfil || null, artigo: row.artigo != null ? String(row.artigo) : null, anexo: row.anexo || null, redutor: 'reducao_60' };
    }
    return null;
  }
  return null;
}

/**
 * Art. 273 §2º II/III — NCMs que, na linha de comércio, indicam fora do regime
 * (álcool; água/gelo; refrigerante industrial). Não cobre todo §2º II.
 */
function ncmSugereFora273(ncm) {
  const d = onlyDigits(ncm);
  if (!d) return false;
  if (/^220[34568]/.test(d)) return true; // álcool (§2º III)
  if (/^2201/.test(d)) return true; // água / gelo (§2º II típico)
  if (/^220210/.test(d)) return true; // refrigerante (§2º II típico)
  return false;
}

function coletarNcmsLinha(row) {
  const out = new Set();
  for (const p of row?.topItens || []) {
    const n = onlyDigits(p?.ncm);
    if (n.length >= 4) out.add(n);
  }
  for (const n of row?.ncms || []) {
    const d = onlyDigits(n);
    if (d.length >= 4) out.add(d);
  }
  return [...out];
}

/**
 * Fator da linha C0D: catálogo v2 (como C0E).
 * - Art. 273: gate por NCM só em **comércio** (álcool/água/refri → cheia).
 * - Serviço: **nunca** consulta ncm_redutor (código LC 116 ≠ NCM).
 * - Entra/dúvida no catálogo → usa fator do catálogo (127/130/288…).
 * - Mercadoria fora de regime setorial → tenta ncm_redutor_v2; senão cheia.
 */
function resolverFatorEmissaoV2({ dig, tipo, row, ncms }) {
  const enq = resolverEnquadramentoCatalogoV2(dig);
  const lista = Array.isArray(ncms) && ncms.length ? ncms : coletarNcmsLinha(row);
  const ehServico = tipo === 'servico';
  const ehMercadoria = tipo === 'comercio' || tipo === 'industria';

  const art273 = String(enq.artigos?.[0] || '') === '273'
    && (enq.mapaStatus === 'entra' || enq.mapaStatus === 'duvida');

  let usa273 = art273;
  if (art273 && ehMercadoria && lista.length) {
    const temAlcool = lista.some((n) => /^220[34568]/.test(onlyDigits(n)));
    const todosFora = lista.every((n) => ncmSugereFora273(n));
    if (temAlcool || todosFora) usa273 = false;
  }

  if (usa273) {
    return {
      fatorAliquota: enq.fatorAliquota,
      perfilId: enq.perfilId,
      perfilNome: enq.perfilNome,
      origemFator: 'catalogo_v2_273',
      mapaStatus: enq.mapaStatus,
      artigos: enq.artigos,
    };
  }

  // Gate 273: CNAE entrava, operação fora → cheia (não atropelar com NCM de produto
  // nem com fator 273). Em comércio ainda pode haver redutor de produto (ncm_redutor).
  const origemGate = art273 && !usa273 ? 'gate_273_operacao' : null;
  if (origemGate) {
    if (ehMercadoria && lista.length) {
      const hits = lista.map((n) => ({ n, hit: hitNcmRedutorV2(n) }));
      const semHit = hits.some((x) => !x.hit || x.hit.fator == null);
      if (!semHit) {
        const fator = Math.max(...hits.map((x) => Number(x.hit.fator)));
        const primeiro = hits[0].hit;
        return {
          fatorAliquota: fator,
          perfilId: primeiro.perfil || 'ncm_redutor_v2',
          perfilNome: primeiro.artigo
            ? `NCM · art. ${primeiro.artigo}`
            : 'Redutor por NCM',
          origemFator: 'gate_273_operacao+ncm',
          mapaStatus: enq.mapaStatus,
          artigos: primeiro.artigo ? [String(primeiro.artigo)] : enq.artigos,
        };
      }
    }
    return {
      fatorAliquota: 1,
      perfilId: enq.perfilId,
      perfilNome: enq.perfilNome,
      origemFator: 'gate_273_operacao',
      mapaStatus: enq.mapaStatus,
      artigos: enq.artigos,
    };
  }

  // Catálogo entra/dúvida (127, 130, 288, …) → fator do catálogo. Serviço para aqui.
  if (enq.mapaStatus === 'entra' || enq.mapaStatus === 'duvida') {
    return {
      fatorAliquota: Number.isFinite(Number(enq.fatorAliquota)) ? Number(enq.fatorAliquota) : 1,
      perfilId: enq.perfilId,
      perfilNome: enq.perfilNome,
      origemFator: enq.origem || 'catalogo_v2',
      mapaStatus: enq.mapaStatus,
      artigos: enq.artigos,
    };
  }

  // Só mercadoria consulta redutor por NCM (nunca código LC 116 de NFS-e).
  if (ehMercadoria && lista.length) {
    const hits = lista.map((n) => ({ n, hit: hitNcmRedutorV2(n) }));
    const semHit = hits.some((x) => !x.hit || x.hit.fator == null);
    if (!semHit) {
      const fator = Math.max(...hits.map((x) => Number(x.hit.fator)));
      const primeiro = hits[0].hit;
      return {
        fatorAliquota: fator,
        perfilId: primeiro.perfil || 'ncm_redutor_v2',
        perfilNome: primeiro.artigo
          ? `NCM · art. ${primeiro.artigo}`
          : 'Redutor por NCM',
        origemFator: 'ncm_redutor_v2',
        mapaStatus: enq.mapaStatus,
        artigos: primeiro.artigo ? [String(primeiro.artigo)] : enq.artigos,
      };
    }
  }

  return {
    fatorAliquota: 1,
    perfilId: enq.perfilId,
    perfilNome: enq.perfilNome,
    origemFator: enq.origem || 'residual_v2',
    mapaStatus: enq.mapaStatus,
    artigos: enq.artigos,
  };
}

function onlyDigits(v) {
  return String(v || '').replace(/\D/g, '');
}

function empresaParaMotor(empresa) {
  return empresaParaMotorV2(empresa);
}

function janelaComps(faturamento, resumoHoje) {
  const set = new Set();
  for (const m of faturamento?.meses || []) {
    const c = String(m.competencia || '').replace(/\D/g, '').slice(0, 6);
    if (c.length === 6) set.add(c);
  }
  const pa = String(faturamento?.pa || resumoHoje?.competencia || '').replace(/\D/g, '').slice(0, 6);
  if (pa.length === 6) set.add(pa);
  return [...set].sort();
}

function nomeCnae(dig, empresa, cat) {
  if (cat?.nome) return cat.nome;
  if (cat?.nomeCompleto) return String(cat.nomeCompleto).replace(/^\d[\d.\-\/]*\s*[—\-]\s*/i, '').trim();
  const ativ = (empresa?.atividades || []).find((a) => onlyDigits(a.codigo) === dig);
  if (ativ?.descricao) return ativ.descricao;
  return null;
}

function linhaDeEmissao({ tipo, row, empresa }) {
  const dig = onlyDigits(row.cnae).slice(0, 7);
  if (!dig || row.naoResolvido) return null;
  const cat = statusCnaeCatalogo(dig);
  const ncms = coletarNcmsLinha(row);
  const fat = resolverFatorEmissaoV2({ dig, tipo, row, ncms });
  const codigos = Array.isArray(row.codigos) ? row.codigos.filter(Boolean) : [];
  const { detalhes } = cnaeAnexoSimples.sugerirAnexosPorCnaes([dig]);
  const metaAnexo = detalhes[0] && detalhes[0].status === 'ok' ? detalhes[0] : null;
  const anexosSn = Array.isArray(metaAnexo?.anexos) ? metaAnexo.anexos : [];
  const fatorR = !!metaAnexo?.fator_r;
  // Cód. serviço com nome (LC 116) — “docinho” no PDF
  let codigosDetalhe = [];
  if (tipo === 'servico') {
    const fromTop = (row.topItens || [])
      .filter((p) => p?.ncm)
      .map((p) => ({
        codigo: String(p.ncm),
        nome: p.nome || reformaCodigoServico.descricaoCodigoServico(p.ncm) || null,
      }));
    if (fromTop.length) {
      codigosDetalhe = fromTop;
    } else {
      codigosDetalhe = codigos.map((c) => ({
        codigo: String(c),
        nome: reformaCodigoServico.descricaoCodigoServico(c) || null,
      }));
    }
    // dedupe por código
    const seen = new Set();
    codigosDetalhe = codigosDetalhe.filter((x) => {
      if (seen.has(x.codigo)) return false;
      seen.add(x.codigo);
      return true;
    });
  }
  return {
    tipo, // 'servico' | 'comercio'
    cnae: dig,
    cnaeNome: nomeCnae(dig, empresa, cat),
    perfilId: fat.perfilId || null,
    perfilNome: fat.perfilNome || null,
    fatorAliquota: Number.isFinite(fat.fatorAliquota) ? fat.fatorAliquota : null,
    origemFator: fat.origemFator || null,
    receita: reformaReceita.round2(Number(row.valor) || 0),
    notas: Number(row.notas) || 0,
    pct: Number(row.pct) || 0,
    codigos,
    codigosDetalhe,
    ncms,
    anexosSn,
    fator_r: fatorR,
    mapaStatus: fat.mapaStatus != null ? fat.mapaStatus : (cat?.status || null),
    viraFlag: !!cat?.viraFlag,
    flagTexto: cat?.flagTexto || null,
  };
}

/** Emissão que não achou CNAE no CNPJ — só listar (auditoria explica depois). */
function linhaFora({ tipo, row }) {
  if (!row?.naoResolvido) return null;
  const receita = reformaReceita.round2(Number(row.valor) || 0);
  if (receita <= 0) return null;
  const codigos = Array.isArray(row.codigos) ? row.codigos.filter(Boolean) : [];
  const ncms = [...new Set(
    (row.topItens || [])
      .map((p) => String(p?.ncm || '').replace(/\D/g, ''))
      .filter((n) => n.length >= 4),
  )];
  let codigosDetalhe = [];
  if (tipo === 'servico') {
    const fromTop = (row.topItens || [])
      .filter((p) => p?.ncm)
      .map((p) => ({
        codigo: String(p.ncm),
        nome: p.nome || reformaCodigoServico.descricaoCodigoServico(p.ncm) || null,
      }));
    const seen = new Set();
    codigosDetalhe = (fromTop.length
      ? fromTop
      : codigos.map((c) => ({
        codigo: String(c),
        nome: reformaCodigoServico.descricaoCodigoServico(c) || null,
      }))
    ).filter((x) => {
      if (seen.has(x.codigo)) return false;
      seen.add(x.codigo);
      return true;
    });
  }
  return {
    tipo,
    receita,
    notas: Number(row.notas) || 0,
    codigos,
    codigosDetalhe,
    ncms,
    motivos: Array.isArray(row.motivosNaoResolvido) ? row.motivosNaoResolvido : [],
    familia: row.familia || null,
    topItens: Array.isArray(row.topItens) ? row.topItens : [],
    outrosQtd: Number(row.outrosQtd) || 0,
    outrosValor: Number(row.outrosValor) || 0,
    mapaAuditoria: Array.isArray(row.mapaAuditoria) ? row.mapaAuditoria : [],
  };
}

/**
 * @param {{
 *   empresa: object,
 *   faturamento?: object|null,
 *   resumoHoje?: object|null,
 * }} p
 */
async function carregarEmissaoCnaeLeve(p = {}) {
  const empresa = p.empresa || {};
  const id = Number(empresa.id);
  const comps = janelaComps(p.faturamento, p.resumoHoje);
  const vazio = {
    escopo: 'rbt12',
    competencias: comps,
    linhas: [],
    fora: [],
    receitaPorCnae: {},
    valorTotal: 0,
    notasTotal: 0,
  };
  if (!id || !comps.length) return vazio;

  const empMotor = empresaParaMotorV2(empresa);
  const cnaesCrus = listarCnaesEmpresaV2(empresa);
  const linhas = [];
  const fora = [];
  const receitaPorCnae = Object.create(null);
  let rowsCompartilhadas = Array.isArray(p.notasRows) ? p.notasRows : null;
  if (!rowsCompartilhadas) {
    rowsCompartilhadas = await carregarNotasProjecao(id, comps);
  }

  try {
    const rowsServ = rowsCompartilhadas;
    if (rowsServ.length) {
      const agg = reformaCodigoServico.agregarReceitaServicoPorFator(rowsServ, empMotor);
      if (agg.detalhes?.length) {
        const porCnae = reformaCodigoServico.agregarReceitaServicoPorCnae(agg.detalhes, {
          competencias: comps,
          escopo: 'rbt12',
          cnaesEmpresa: cnaesCrus.map((a) => a.cnae).filter(Boolean),
        });
        for (const row of porCnae.porCnae || []) {
          if (row.naoResolvido) {
            const f = linhaFora({ tipo: 'servico', row });
            if (f) fora.push(f);
            continue;
          }
          const lin = linhaDeEmissao({ tipo: 'servico', row, empresa });
          if (!lin || lin.receita <= 0) continue;
          linhas.push(lin);
          receitaPorCnae[lin.cnae] = reformaReceita.round2(
            (Number(receitaPorCnae[lin.cnae]) || 0) + lin.receita,
          );
        }
      }
    }
  } catch (err) {
    console.warn('[reforma-v2] emissão serviço falhou', err?.message || err);
  }

  try {
    const comercio = await reformaAnexoCfop.agregarEmissaoComercioPorCnae(
      pool, id, comps, cnaesCrus, { rows: rowsCompartilhadas },
    );
    for (const row of comercio.porCnae || []) {
      if (row.naoResolvido) {
        const f = linhaFora({ tipo: 'comercio', row });
        if (f) fora.push(f);
        continue;
      }
      const lin = linhaDeEmissao({ tipo: 'comercio', row, empresa });
      if (!lin || lin.receita <= 0) continue;
      linhas.push(lin);
      receitaPorCnae[lin.cnae] = reformaReceita.round2(
        (Number(receitaPorCnae[lin.cnae]) || 0) + lin.receita,
      );
    }
  } catch (err) {
    console.warn('[reforma-v2] emissão comércio falhou', err?.message || err);
  }

  linhas.sort((a, b) => b.receita - a.receita);
  fora.sort((a, b) => b.receita - a.receita);
  const valorResolvido = reformaReceita.round2(linhas.reduce((s, l) => s + l.receita, 0));
  const valorFora = reformaReceita.round2(fora.reduce((s, l) => s + l.receita, 0));
  const valorTotal = reformaReceita.round2(valorResolvido + valorFora);
  const notasTotal = linhas.reduce((s, l) => s + (l.notas || 0), 0)
    + fora.reduce((s, l) => s + (l.notas || 0), 0);

  // % sobre o total emitido (resolvido + fora)
  for (const lin of linhas) {
    lin.pctTotal = valorTotal > 0
      ? Math.round((lin.receita / valorTotal) * 1000) / 10
      : 0;
  }
  for (const f of fora) {
    f.pctTotal = valorTotal > 0
      ? Math.round((f.receita / valorTotal) * 1000) / 10
      : 0;
  }

  return {
    escopo: 'rbt12',
    competencias: comps,
    competenciaInicial: comps[0] || null,
    competenciaFinal: comps[comps.length - 1] || null,
    linhas,
    fora,
    receitaPorCnae,
    valorTotal,
    valorResolvido,
    valorFora,
    notasTotal,
    porFamilia: {
      I: reformaReceita.round2(Number(p.faturamento?.totalComercio) || 0),
      II: 0,
      servico: reformaReceita.round2(Number(p.faturamento?.totalServico) || 0),
    },
  };
}

module.exports = {
  carregarEmissaoCnaeLeve,
  // testes / regressão do fator 1
  resolverFatorEmissaoV2,
  ncmSugereFora273,
  hitNcmRedutorV2,
};
