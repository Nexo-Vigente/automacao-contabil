/**
 * Segregação de receita por Anexo do Simples via CFOP (NF-e/NFC-e).
 * LC 123/2006 art. 18 §5º — natureza da receita (produção × revenda × serviço).
 *
 * @module modulos/reforma/reforma-anexo-cfop
 */
const { decryptFaturamentoRows } = require('../../utils/encryptFields');
const { extrairItensCfopDoXml } = require('../../utils/nfeMercadoriaXmlParse');
const reformaSim = require('./reforma-simulacao.service');
const reformaNcm = require('./reforma-ncm.service');
const cfopTabela = require('./reforma-cfop-tabela.service');
const { anexosDoCadastro } = require('./reforma-perfil.service');
const { classificarCnaeDigitoV2 } = require('./documento-v2/classificar-cnae-v2');
const { familiaReceitaParaPerfil } = require('./documento-v2/familia-receita-v2');

/**
 * Tabela CFOP completa em `reforma-cfop-tabela.service` (fonte única).
 * Aqui só o reexport para não quebrar quem já importava daqui.
 */
const {
  CFOP_SUFIXO_NAO_RECEITA,
  CFOP_SUFIXO_ANEXO_I,
  CFOP_SUFIXO_ANEXO_II,
  CFOP_SUFIXO_SERVICO,
  sufixoCfop,
  naturezaCfop,
  isCfopNaoReceita,
  isCfopEntrada,
  isCfopDevolucaoVenda,
  isCfopServico,
  anexoPorCfop,
  motivoCfopSemFamilia,
  rotuloCfop,
} = cfopTabela;

function round2(n) {
  return Math.round((Number(n) + Number.EPSILON) * 100) / 100;
}

function normalizarAnexo(a) {
  return reformaSim.normalizarAnexo(a);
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

/**
 * Fatia da nota que não é receita (rateio por itens CFOP).
 * Sem itens CFOP → 0 (NFS-e/serviço permanece receita).
 */
function valorNaoReceitaDaNota(row) {
  const valorNota = Number(row.valor_servico) || 0;
  const itens = itensDaNota(row);
  if (!itens.length || !valorNota) return 0;
  const somaItens = itens.reduce((s, i) => s + (i.valor || 0), 0);
  let excluido = 0;
  for (const it of itens) {
    if (!isCfopNaoReceita(it.cfop)) continue;
    const peso = somaItens > 0 ? it.valor / somaItens : 1 / itens.length;
    excluido = round2(excluido + valorNota * peso);
  }
  return excluido;
}

/**
 * Soma, por competência, o valor excluído (CFOP não-receita) das notas ativas.
 */
async function mapaExcluidoNaoReceita(pool, empresaId, competencias, opts = {}) {
  const comps = (competencias || []).map((c) => String(c || '').replace(/\D/g, '').slice(0, 6)).filter(Boolean);
  const map = Object.create(null);
  if (!comps.length) return map;
  for (const c of comps) map[c] = 0;

  let rows;
  if (Array.isArray(opts.rows)) rows = opts.rows;
  else {
    const r = await pool.query(
    `SELECT id, competencia, origem, valor_servico, valor_receita, xml_conteudo, dados_parseados
       FROM empresa_faturamento_notas
      WHERE empresa_id = $1
        AND competencia = ANY($2::text[])
        AND situacao IS DISTINCT FROM 'cancelada'
        AND COALESCE(apenas_contabil, false) = false
        AND COALESCE(impacta_faturamento, COALESCE(sentido, 'emitida') = 'emitida') = true`,
    [empresaId, comps]
  );
    rows = decryptFaturamentoRows(r.rows);
  }
  let itensExcluidos = 0;
  for (const row of rows) {
    const c = String(row.competencia || '').replace(/\D/g, '').slice(0, 6);
    if (!c || map[c] == null) continue;
    // Já netado em valor_receita → não descontar de novo na soma da reforma
    if (opts.soSemValorReceita && row.valor_receita != null) continue;
    const itens = itensDaNota(row);
    const qtd = itens.filter((i) => isCfopNaoReceita(i.cfop)).length;
    itensExcluidos += qtd;
    const exc = valorNaoReceitaDaNota(row);
    if (exc > 0) map[c] = round2(map[c] + exc);
  }
  if (itensExcluidos > 0) {
    const totalExc = round2(Object.keys(map).reduce((s, k) => s + (map[k] || 0), 0));
    console.info(
      `[reforma-cfop] empresa=${empresaId} itens CFOP não-receita=${itensExcluidos} valorExcluido=${totalExc}`
    );
  }
  return map;
}

/**
 * Soma receita do mês por anexo a partir das notas (CFOP nos itens).
 * NFS-e sem CFOP: se o cadastro tem exatamente um anexo de serviço (III–V), atribui a ele;
 * caso contrário fica como não classificado.
 * CFOP não-receita: fora da base (excluidoNaoReceita), não entra em anexo nem em “não classificado”.
 */
async function segregarReceitaMes(pool, empresaId, competencia, anexosCadastro) {
  const anexos = (anexosCadastro || []).map(normalizarAnexo);
  const comp = String(competencia || '').replace(/\D/g, '').slice(0, 6);
  const porAnexo = Object.create(null);
  for (const a of anexos) porAnexo[a] = 0;
  let naoClassificado = 0;
  let excluidoNaoReceita = 0;
  let itensExcluidos = 0;
  let valorItens = 0;
  let notasComCfop = 0;
  let notasSemCfop = 0;

  const r = await pool.query(
    `SELECT id, origem, valor_servico, xml_conteudo, dados_parseados
       FROM empresa_faturamento_notas
      WHERE empresa_id = $1
        AND competencia = $2
        AND situacao IS DISTINCT FROM 'cancelada'
        AND COALESCE(apenas_contabil, false) = false
        AND COALESCE(impacta_faturamento, COALESCE(sentido, 'emitida') = 'emitida') = true`,
    [empresaId, comp]
  );
  const rows = decryptFaturamentoRows(r.rows);
  const servicosCad = anexos.filter((a) => ['III', 'IV', 'V'].includes(a));

  for (const row of rows) {
    const valorNota = Number(row.valor_servico) || 0;
    const itens = itensDaNota(row);
    const somaItens = itens.reduce((s, i) => s + (i.valor || 0), 0);

    if (itens.length) {
      notasComCfop += 1;
      for (const it of itens) {
        const peso = somaItens > 0 ? it.valor / somaItens : 1 / itens.length;
        const fatia = round2(valorNota * peso);
        if (isCfopNaoReceita(it.cfop)) {
          excluidoNaoReceita = round2(excluidoNaoReceita + fatia);
          itensExcluidos += 1;
          continue;
        }
        const an = anexoPorCfop(it.cfop);
        valorItens += fatia;
        if (an && (!anexos.length || anexos.includes(an))) {
          porAnexo[an] = round2((porAnexo[an] || 0) + fatia);
        } else if (an && anexos.length && !anexos.includes(an)) {
          porAnexo[an] = round2((porAnexo[an] || 0) + fatia);
        } else {
          naoClassificado = round2(naoClassificado + fatia);
        }
      }
    } else {
      notasSemCfop += 1;
      if (servicosCad.length === 1) {
        const a = servicosCad[0];
        porAnexo[a] = round2((porAnexo[a] || 0) + valorNota);
      } else if (anexos.length === 1) {
        const a = anexos[0];
        porAnexo[a] = round2((porAnexo[a] || 0) + valorNota);
      } else {
        naoClassificado = round2(naoClassificado + valorNota);
      }
    }
  }

  if (itensExcluidos > 0) {
    console.info(
      `[reforma-cfop] segregar ${comp} empresa=${empresaId} itensExcluidos=${itensExcluidos} valor=${excluidoNaoReceita}`
    );
  }

  const totalClassificado = round2(
    Object.keys(porAnexo).reduce((s, k) => s + (porAnexo[k] || 0), 0)
  );
  const total = round2(totalClassificado + naoClassificado);
  return {
    porAnexo,
    naoClassificado,
    excluidoNaoReceita,
    itensExcluidos,
    total,
    notasComCfop,
    notasSemCfop,
  };
}

/**
 * Decide anexo(s) e DAS do mês. Não escolhe em silêncio se multi-anexo sem segregação.
 *
 * @returns {{
 *   anexos: string[],
 *   anexoPrincipal: string|null,
 *   aliquotaEfetiva: number,
 *   faixa: number|null,
 *   dasMes: number,
 *   detalheAnexos: object[],
 *   alertaAnexo: string|null,
 *   segregacaoOk: boolean,
 * }}
 */
function calcularDasMultiAnexo({ rbt12, faturamentoMes, anexosCadastro, seg }) {
  const anexos = (anexosCadastro || []).map(normalizarAnexo);
  const receitaMes = round2(Number(faturamentoMes) || 0);

  // Um só anexo (ou nenhum): comportamento clássico
  if (anexos.length <= 1) {
    const anexo = anexos[0] || 'III';
    const { aliquotaEfetiva, faixa } = reformaSim.aliquotaEfetivaSimples(rbt12, anexo);
    const dasMes = round2((aliquotaEfetiva / 100) * receitaMes);
    return {
      anexos: [anexo],
      anexoPrincipal: anexo,
      aliquotaEfetiva,
      faixa,
      dasMes,
      detalheAnexos: [{ anexo, receita: receitaMes, aliquotaEfetiva, faixa, das: dasMes }],
      alertaAnexo: null,
      segregacaoOk: true,
    };
  }

  const totalSeg = round2(Number(seg?.total) || 0);
  const naoClass = round2(Number(seg?.naoClassificado) || 0);
  const porAnexo = seg?.porAnexo || {};
  const cobertura = totalSeg > 0 ? (totalSeg - naoClass) / totalSeg : 0;

  // Segregação confiável: ≥90% classificado e alguma fatia > 0
  const temFatia = anexos.some((a) => (porAnexo[a] || 0) > 0);
  if (temFatia && cobertura >= 0.9 && naoClass / Math.max(totalSeg, 1) <= 0.1) {
    const detalhe = [];
    let dasMes = 0;
    for (const a of anexos) {
      const rec = round2(porAnexo[a] || 0);
      if (rec <= 0) continue;
      const { aliquotaEfetiva, faixa } = reformaSim.aliquotaEfetivaSimples(rbt12, a);
      const das = round2((aliquotaEfetiva / 100) * rec);
      dasMes = round2(dasMes + das);
      detalhe.push({ anexo: a, receita: rec, aliquotaEfetiva, faixa, das });
    }
    // Anexos detectados fora do cadastro
    for (const a of Object.keys(porAnexo)) {
      if (anexos.includes(a)) continue;
      const rec = round2(porAnexo[a] || 0);
      if (rec <= 0) continue;
      const { aliquotaEfetiva, faixa } = reformaSim.aliquotaEfetivaSimples(rbt12, a);
      const das = round2((aliquotaEfetiva / 100) * rec);
      dasMes = round2(dasMes + das);
      detalhe.push({ anexo: a, receita: rec, aliquotaEfetiva, faixa, das });
    }
    detalhe.sort((x, y) => y.receita - x.receita);
    const principal = detalhe[0]?.anexo || anexos[0];
    const aliqBlend = receitaMes > 0 ? round2((dasMes / receitaMes) * 100) : 0;
    const faixaPrinc = detalhe[0]?.faixa ?? null;
    return {
      anexos: detalhe.map((d) => d.anexo),
      anexoPrincipal: principal,
      aliquotaEfetiva: aliqBlend,
      faixa: faixaPrinc,
      dasMes,
      detalheAnexos: detalhe,
      alertaAnexo: null,
      segregacaoOk: true,
    };
  }

  // Não foi possível segregar com confiança — NÃO escolher em silêncio
  return {
    anexos,
    anexoPrincipal: null,
    aliquotaEfetiva: 0,
    faixa: null,
    dasMes: 0,
    detalheAnexos: anexos.map((a) => {
      const { aliquotaEfetiva, faixa } = reformaSim.aliquotaEfetivaSimples(rbt12, a);
      return {
        anexo: a,
        receita: null,
        aliquotaEfetiva,
        faixa,
        das: round2((aliquotaEfetiva / 100) * receitaMes),
        hipotetico: true,
      };
    }),
    alertaAnexo:
      `Empresa com Anexos ${anexos.join(' e ')} no cadastro, mas não foi possível segregar a receita do mês por CFOP/natureza. `
      + 'Conferir antes de usar o DAS do relatório — não aplicar um anexo só automaticamente.',
    segregacaoOk: false,
  };
}

/**
 * NFS-e / serviço (sem CFOP de mercadoria) vs NF-e/NFC-e com CFOP.
 * origens típicas: xml|adn = NFS-e; nfe|nfce = mercadoria.
 */
function isNotaServico(row) {
  const itens = itensDaNota(row);
  if (itens.some((i) => !isCfopNaoReceita(i.cfop) && anexoPorCfop(i.cfop))) return false;
  if (itens.length && itens.every((i) => isCfopNaoReceita(i.cfop))) return false;
  const orig = String(row.origem || '').toLowerCase();
  if (['nfe', 'nfce', 'sat'].includes(orig)) {
    // NF-e/NFC-e/SAT = mercadoria (nunca serviço), mesmo sem CFOP nos itens
    return false;
  }
  // xml, adn, nfse, manual, vazio → serviço
  return true;
}

/**
 * Soma receita por família de documento: I (revenda), II (produção), servico (NFS-e).
 * Competências: lista AAAAMM (ex.: mês do PA ou janela RBT12).
 */
async function analisarReceitaPorTipoDocumento(pool, empresaId, competencias) {
  const comps = (competencias || []).map((c) => String(c || '').replace(/\D/g, '').slice(0, 6)).filter(Boolean);
  const porFamilia = { I: 0, II: 0, servico: 0 };
  let naoClassificado = 0;
  let excluidoNaoReceita = 0;
  let notasServico = 0;
  let notasMercadoria = 0;

  if (!comps.length) {
    return { porFamilia, naoClassificado, excluidoNaoReceita, total: 0, notasServico, notasMercadoria };
  }

  const r = await pool.query(
    `SELECT id, origem, valor_servico, xml_conteudo, dados_parseados
       FROM empresa_faturamento_notas
      WHERE empresa_id = $1
        AND competencia = ANY($2::text[])
        AND situacao IS DISTINCT FROM 'cancelada'
        AND COALESCE(apenas_contabil, false) = false
        AND COALESCE(impacta_faturamento, COALESCE(sentido, 'emitida') = 'emitida') = true`,
    [empresaId, comps]
  );
  const rows = decryptFaturamentoRows(r.rows);

  for (const row of rows) {
    const valorNota = Number(row.valor_servico) || 0;
    const itens = itensDaNota(row);
    const somaItens = itens.reduce((s, i) => s + (i.valor || 0), 0);

    if (itens.length) {
      let fatiaMerc = 0;
      for (const it of itens) {
        const peso = somaItens > 0 ? it.valor / somaItens : 1 / itens.length;
        const fatia = round2(valorNota * peso);
        if (isCfopNaoReceita(it.cfop)) {
          excluidoNaoReceita = round2(excluidoNaoReceita + fatia);
          continue;
        }
        const an = anexoPorCfop(it.cfop);
        if (an === 'I' || an === 'II') {
          porFamilia[an] = round2(porFamilia[an] + fatia);
          fatiaMerc = round2(fatiaMerc + fatia);
        } else {
          naoClassificado = round2(naoClassificado + fatia);
        }
      }
      if (fatiaMerc > 0) notasMercadoria += 1;
    } else if (isNotaServico(row)) {
      porFamilia.servico = round2(porFamilia.servico + valorNota);
      notasServico += 1;
    } else {
      naoClassificado = round2(naoClassificado + valorNota);
    }
  }

  const total = round2(porFamilia.I + porFamilia.II + porFamilia.servico + naoClassificado);
  return { porFamilia, naoClassificado, excluidoNaoReceita, total, notasServico, notasMercadoria };
}

/**
 * Mesmo critério de `analisarReceitaPorTipoDocumento`, por competência (AAAAMM).
 * comércio = I + II; serviço = NFS-e.
 * @returns {Record<string, { I:number, II:number, servico:number, comercio:number, total:number }>}
 */
async function mapaReceitaPorFamiliaPorCompetencia(pool, empresaId, competencias, opts = {}) {
  const comps = (competencias || []).map((c) => String(c || '').replace(/\D/g, '').slice(0, 6)).filter(Boolean);
  const map = Object.create(null);
  for (const c of comps) {
    map[c] = { I: 0, II: 0, servico: 0, comercio: 0, total: 0 };
  }
  if (!comps.length) return map;

  let rows;
  if (Array.isArray(opts.rows)) rows = opts.rows;
  else {
    const r = await pool.query(
    `SELECT id, competencia, origem, valor_servico, xml_conteudo, dados_parseados
       FROM empresa_faturamento_notas
      WHERE empresa_id = $1
        AND competencia = ANY($2::text[])
        AND situacao IS DISTINCT FROM 'cancelada'
        AND COALESCE(apenas_contabil, false) = false
        AND COALESCE(impacta_faturamento, COALESCE(sentido, 'emitida') = 'emitida') = true`,
    [empresaId, comps]
  );
    rows = decryptFaturamentoRows(r.rows);
  }

  for (const row of rows) {
    const c = String(row.competencia || '').replace(/\D/g, '').slice(0, 6);
    if (!c || !map[c]) continue;
    const valorNota = Number(row.valor_servico) || 0;
    const itens = itensDaNota(row);
    const somaItens = itens.reduce((s, i) => s + (i.valor || 0), 0);

    if (itens.length) {
      for (const it of itens) {
        const peso = somaItens > 0 ? it.valor / somaItens : 1 / itens.length;
        const fatia = round2(valorNota * peso);
        if (isCfopNaoReceita(it.cfop)) continue;
        const an = anexoPorCfop(it.cfop);
        if (an === 'I' || an === 'II') {
          map[c][an] = round2(map[c][an] + fatia);
        }
      }
    } else if (isNotaServico(row)) {
      map[c].servico = round2(map[c].servico + valorNota);
    }
  }

  for (const c of comps) {
    const m = map[c];
    m.comercio = round2(m.I + m.II);
    m.total = round2(m.servico + m.comercio);
  }
  return map;
}

/**
 * Família de mercadoria que um CNAE do cadastro pode gerar, a partir do
 * perfil LC 214 que o motor de enquadramento já atribuiu:
 *   comercio_geral → I (revenda) · industria → II (produção) · demais bens → qualquer.
 * Retorna null quando o CNAE não é de mercadoria (serviço).
 */
function familiaMercadoriaDoPerfil(perfilId) {
  const id = String(perfilId || '');
  if (id === 'comercio_geral') return 'I';
  if (id === 'industria') return 'II';
  const fam = familiaReceitaParaPerfil(id);
  if (fam === 'merc' || fam === 'ambos') return 'qualquer';
  return null;
}

/** Natureza CFOP (só texto interno / fallback). Anexo do Simples = outro eixo. */
const LABEL_FAMILIA_MERC = {
  I: 'Revenda',
  II: 'Produção',
};

/**
 * Anexo I/II do **Simples (cadastro/DAS)** onde a receita de mercadoria cai
 * depois do remap **não** o eixo CFOP …101/…102.
 * Ex.: CFOP 5101 (família II) + cadastro só Anexo I → retorna `I`.
 */
function anexoSimplesMercadoria(familiaCfop, anexosCadastro) {
  const cad = [...new Set(
    (anexosCadastro || [])
      .map((a) => normalizarAnexo(a))
      .filter((a) => a === 'I' || a === 'II')
  )];
  const hasI = cad.includes('I');
  const hasII = cad.includes('II');
  const fam = familiaCfop === 'I' || familiaCfop === 'II' ? familiaCfop : null;
  if (fam === 'II') {
    if (hasII) return 'II';
    if (hasI) return 'I';
  } else if (fam === 'I') {
    if (hasI) return 'I';
    if (hasII) return 'II';
  }
  if (cad.length === 1) return cad[0];
  return null;
}

/**
 * Célula Natureza: Produção/Revenda (CFOP) + **Anexo do Simples da atividade**.
 * @param {string|null} familiaCfop — 'I' | 'II' (eixo CFOP)
 * @param {string[]} anexosCadastro — anexos do cadastro da empresa
 */
function rotuloFamiliaMercadoria(familiaCfop, anexosCadastro) {
  const nat = (familiaCfop === 'I' || familiaCfop === 'II')
    ? LABEL_FAMILIA_MERC[familiaCfop]
    : null;
  const anx = anexoSimplesMercadoria(familiaCfop, anexosCadastro);
  if (nat && anx) return `${nat} · Anexo ${anx}`;
  if (anx) return `Anexo ${anx}`;
  if (nat) return nat;
  return '—';
}

/**
 * + % de emissão de mercadoria por CNAE na janela RBT12.
 * Ordem: CFOP (fila I/II) → NCM → ∩ CNAEs do CNPJ (espelho código de serviço).
 * Sem resolução NCM → linha "não resolvido" / auditoria (não chuta principal).
 *
 * @param {import('pg').Pool} pool
 * @param {number} empresaId
 * @param {string[]} competencias — janela AAAAMM (RBT12)
 * @param {object[]} atividadesCnae — linhas de cruzarAtividadesComNotas/classificarCnaes
 */
async function agregarEmissaoComercioPorCnae(pool, empresaId, competencias, atividadesCnae, opts = {}) {
  const comps = [...new Set(
    (competencias || []).map((c) => String(c || '').replace(/\D/g, '').slice(0, 6)).filter((c) => c.length === 6)
  )].sort();
  const vazio = {
    escopo: 'rbt12',
    competencias: comps,
    competenciaInicial: comps[0] || null,
    competenciaFinal: comps[comps.length - 1] || null,
    origem: 'cfop_ncm_mercadoria',
    valorTotal: 0,
    notasTotal: 0,
    porCnae: [],
    naoReceita: { valor: 0, itens: 0, porCfop: [] },
  };
  if (!comps.length) return vazio;

  let rows;
  if (Array.isArray(opts.rows)) {
    rows = opts.rows;
  } else {
    const r = await pool.query(
      `SELECT id, competencia, origem, valor_servico, xml_conteudo, dados_parseados
       FROM empresa_faturamento_notas
      WHERE empresa_id = $1
        AND competencia = ANY($2::text[])
        AND situacao IS DISTINCT FROM 'cancelada'
        AND COALESCE(apenas_contabil, false) = false
        AND COALESCE(impacta_faturamento, COALESCE(sentido, 'emitida') = 'emitida') = true`,
      [empresaId, comps]
    );
    rows = decryptFaturamentoRows(r.rows);
  }

  const cnaesEmpresa = (atividadesCnae || [])
    .map((a) => String(a.cnae || '').replace(/\D/g, ''))
    .filter(Boolean);
  const cnaePrincipal = (atividadesCnae || []).find((a) => a.principal)?.cnae
    || cnaesEmpresa[0]
    || null;
  const metaPorCnae = new Map();
  for (const a of atividadesCnae || []) {
    const dig = String(a.cnae || '').replace(/\D/g, '');
    if (dig) {
      metaPorCnae.set(dig, {
        perfilId: a.perfilId || null,
        perfilNome: a.perfilNome || null,
        fatorAliquota: a.fatorAliquota != null ? Number(a.fatorAliquota) : null,
      });
    }
  }

  /** @type {Map<string, { valor: number, notas: number, familia: string|null, perfilId: string|null, perfilNome: string|null, fatorAliquota: number|null, naoResolvido: boolean, label?: string, motivos?: string[], cnaesCandidatos?: string[], cnae?: string|null, produtos?: Map<string, { ncm: string|null, nome: string|null, valor: number, cnaesMapa?: string[], entradaId?: string|null }> }>} */
  const acc = new Map();
  const bump = (key, patch) => {
    const cur = acc.get(key) || {
      valor: 0,
      notas: 0,
      familia: patch.familia || null,
      perfilId: patch.perfilId || null,
      perfilNome: patch.perfilNome || null,
      fatorAliquota: patch.fatorAliquota != null ? patch.fatorAliquota : null,
      naoResolvido: !!patch.naoResolvido,
      label: patch.label || null,
      motivos: patch.motivos || [],
      cnaesCandidatos: patch.cnaesCandidatos || [],
      cnae: patch.cnae || null,
      produtos: new Map(),
    };
    cur.valor = round2(cur.valor + (patch.valor || 0));
    if (patch.contaNota) cur.notas += 1;
    if (patch.produto && patch.valor > 0) {
      const pk = patch.produto.key;
      const prev = cur.produtos.get(pk) || {
        ncm: patch.produto.ncm || null,
        nome: patch.produto.nome || null,
        cfops: new Set(),
        valor: 0,
        cnaesMapa: [],
        entradaId: null,
      };
      prev.valor = round2(prev.valor + patch.valor);
      if (!prev.nome && patch.produto.nome) prev.nome = patch.produto.nome;
      if (!prev.ncm && patch.produto.ncm) prev.ncm = patch.produto.ncm;
      if (patch.produto.cfop) prev.cfops.add(patch.produto.cfop);
 // CNAEs do mapa por NCM (só Auditoria; explica sem_match)
      if ((patch.produto.cnaesMapa || []).length && !(prev.cnaesMapa || []).length) {
        prev.cnaesMapa = [...patch.produto.cnaesMapa];
      }
      if (patch.produto.entradaId && !prev.entradaId) prev.entradaId = patch.produto.entradaId;
      cur.produtos.set(pk, prev);
    }
    acc.set(key, cur);
  };

  const produtoPatch = (it) => {
    const ncm = it.ncm || null;
    let nome = it.xProd || null;
    if (nome && nome.length > 48) nome = `${nome.slice(0, 45)}…`;
    const cfop = String(it.cfop || '').replace(/\D/g, '') || null;
    const key = `${ncm || 'sem-ncm'}|${(nome || '').toLowerCase()}`;
    return { key, ncm, nome, cfop };
  };

 // O que saiu da base por natureza do CFOP (baixa de estoque, remessa, transferência…)
  const naoReceitaPorCfop = new Map();
  let naoReceitaValor = 0;
  let naoReceitaItens = 0;

  let notasComMerc = 0;

  for (const row of rows) {
    const valorNota = Number(row.valor_servico) || 0;
    const itens = itensDaNota(row);
    if (!itens.length) continue;
    const somaItens = itens.reduce((s, i) => s + (i.valor || 0), 0);
    let tocou = false;
    const keysNota = new Set();

    for (const it of itens) {
      const peso = somaItens > 0 ? it.valor / somaItens : 1 / itens.length;
      const fatia = round2(valorNota * peso);

      if (isCfopNaoReceita(it.cfop)) {
        const cf = String(it.cfop || '').replace(/\D/g, '') || '—';
        const cur = naoReceitaPorCfop.get(cf) || { cfop: cf, rotulo: rotuloCfop(cf), valor: 0, itens: 0 };
        cur.valor = round2(cur.valor + Math.max(fatia, 0));
        cur.itens += 1;
        naoReceitaPorCfop.set(cf, cur);
        naoReceitaValor = round2(naoReceitaValor + Math.max(fatia, 0));
        naoReceitaItens += 1;
        continue;
      }
      if (fatia <= 0) continue;

      const cls = reformaNcm.classificarNotaMercadoria({
        cfop: it.cfop,
        ncm: it.ncm,
        cnaesEmpresa,
        cnaePrincipal,
      });

      const prod = produtoPatch(it);

      if (cls.status === 'resolvido' && cls.cnaeResolvido) {
        const meta = metaPorCnae.get(cls.cnaeResolvido) || {};
        const key = `ok:${cls.cnaeResolvido}`;
        bump(key, {
          cnae: cls.cnaeResolvido,
          familia: cls.familia,
          perfilId: cls.perfilId || meta.perfilId,
          perfilNome: cls.perfilNome || meta.perfilNome,
          fatorAliquota: cls.fator != null ? cls.fator : meta.fatorAliquota,
          naoResolvido: false,
          valor: fatia,
          cnaesCandidatos: [cls.cnaeResolvido],
          produto: prod,
        });
        keysNota.add(key);
        tocou = true;
        continue;
      }

      // não resolvido / auditoria — CFOP sem família usa o motivo fino (serviço · gap · fora do mapa)
      const motivo = cls.status === 'cfop_sem_familia'
        ? (cls.auditoria || cls.status)
        : (cls.status || cls.auditoria || 'sem_match');
      const key = `nr:${cls.familia || 'x'}:${motivo}`;
      bump(key, {
        cnae: null,
        familia: cls.familia,
        naoResolvido: true,
        label: cls.familia
          ? `${LABEL_FAMILIA_MERC[cls.familia] || cls.familia} — NCM sem CNAE resolvido`
          : `Mercadoria sem família de CFOP (${rotuloCfop(it.cfop)})`,
        motivos: [motivo],
        valor: fatia,
        cnaesCandidatos: cls.cnaesCandidatos || [],
        perfilId: null,
        perfilNome: null,
        fatorAliquota: null,
        produto: {
          ...prod,
          cnaesMapa: cls.cnaesMapa || [],
          entradaId: cls.entradaId || null,
        },
      });
      keysNota.add(key);
      tocou = true;
    }

    if (tocou) {
      notasComMerc += 1;
      for (const k of keysNota) {
        const cur = acc.get(k);
        if (cur) cur.notas += 1;
      }
    }
  }

  const naoReceita = {
    valor: naoReceitaValor,
    itens: naoReceitaItens,
    porCfop: [...naoReceitaPorCfop.values()].sort((a, b) => b.valor - a.valor),
  };

  const valorTotal = round2([...acc.values()].reduce((s, x) => s + x.valor, 0));
  if (valorTotal <= 0) return { ...vazio, naoReceita };

  const pct = (v) => Math.round((v / valorTotal) * 1000) / 10;
 const DETALHES_TOP_LIMITE = 100; // lista aberta p/ debug (antes 10)
  const topItensDe = (produtosMap, valorLinha) => {
    const arr = [...(produtosMap || new Map()).values()].sort((a, b) => b.valor - a.valor);
    const itensQtd = arr.length;
    const top = arr.slice(0, DETALHES_TOP_LIMITE).map((p) => ({
      ncm: p.ncm,
      nome: p.nome,
      cfops: [...(p.cfops || new Set())].sort(),
      valor: p.valor,
      pct: valorLinha > 0 ? Math.round((p.valor / valorLinha) * 1000) / 10 : 0,
    }));
    const resto = arr.slice(DETALHES_TOP_LIMITE);
    const outrosValor = round2(resto.reduce((s, p) => s + p.valor, 0));
    return {
      topItens: top,
      itensQtd,
      outrosQtd: resto.length,
      outrosValor,
    };
  };

  const linhas = [...acc.values()].map((x) => {
    const { topItens, itensQtd, outrosQtd, outrosValor } = topItensDe(x.produtos, x.valor);
 // Sob Auditoria: NCM → CNAEs do mapa (ação: corrigir NCM ou cadastrar CNAE)
    const mapa = x.naoResolvido
      ? reformaNcm.montarMapaAuditoriaDeProdutos(x.produtos.values(), {
        valorLinha: x.valor,
        cnaesEmpresa,
        limite: 8,
      })
      : { mapaAuditoria: [], mapaOutrosQtd: 0 };
    return {
      cnae: x.cnae,
      familia: x.familia,
      naoResolvido: !!x.naoResolvido,
      label: x.label || undefined,
      motivosNaoResolvido: x.naoResolvido ? (x.motivos || []) : undefined,
      perfilId: x.perfilId,
      perfilNome: x.perfilNome,
      fatorAliquota: x.fatorAliquota,
      valor: x.valor,
      notas: x.notas,
      pct: pct(x.valor),
      cnaesCandidatos: x.cnaesCandidatos || (x.cnae ? [x.cnae] : []),
      topItens,
      itensQtd,
      outrosQtd,
      outrosValor,
      mapaAuditoria: mapa.mapaAuditoria,
      mapaOutrosQtd: mapa.mapaOutrosQtd,
    };
  });

  linhas.sort((a, b) => {
    if (a.naoResolvido !== b.naoResolvido) return a.naoResolvido ? 1 : -1;
    return b.valor - a.valor;
  });

  return {
    ...vazio,
    valorTotal,
    notasTotal: notasComMerc,
    porCnae: linhas,
    naoReceita,
  };
}

/**
 * Agrupa linhas de `agregarEmissaoComercioPorCnae` por fator LC 214
 * (espelho de `agregarReceitaServicoPorFator`). Só linhas resolvidas.
 *
 * @param {object[]} porCnae
 * @returns {{ porFator: object[], valorResolvido: number, resolvidas: number }}
 */
function agregarEmissaoComercioPorFator(porCnae) {
  const byFator = new Map();
  let valorResolvido = 0;
  let resolvidas = 0;
  for (const l of porCnae || []) {
    if (l.naoResolvido || !l.cnae) continue;
    const f = Number(l.fatorAliquota);
    if (!Number.isFinite(f)) continue;
    const valor = Number(l.valor) || 0;
    if (valor <= 0) continue;
    resolvidas += 1;
    valorResolvido += valor;
    const k = String(f);
    if (!byFator.has(k)) {
      const dig = String(l.cnae || '').replace(/\D/g, '');
      const enq = dig ? classificarCnaeDigitoV2(dig) : {};
      byFator.set(k, {
        fatorAliquota: f,
        perfilId: l.perfilId || enq.perfilId || null,
        perfilNome: l.perfilNome || enq.perfilNome || 'Comércio',
        baseMes: 0,
        notas: 0,
        temRedutor: !!enq.temRedutor || f < 1,
        creditoAdquirente: enq.creditoAdquirente,
        hibridoCompetitivo: enq.hibridoCompetitivo,
        reducaoPct: enq.reducaoPct != null
          ? Number(enq.reducaoPct)
          : (f < 1 ? Math.round((1 - f) * 100) : 0),
      });
    }
    const g = byFator.get(k);
    g.baseMes = round2(g.baseMes + valor);
    g.notas += Number(l.notas) || 1;
  }
  return {
    porFator: [...byFator.values()].sort((a, b) => Number(b.fatorAliquota) - Number(a.fatorAliquota)),
    valorResolvido: round2(valorResolvido),
    resolvidas,
  };
}

/**
 * Se o cadastro tem só II (indústria) e a nota veio como I (CFOP revenda),
 * ou o inverso: remapeia a fatia de mercadoria para o anexo do **cadastro** (DAS).
 * Evita falso “não segregou” (ex.: CFOP 5102→I com cadastro II+III+IV).
 *
 * Natureza CFOP ≠ Anexo. Se cartão tem preparo/indústria (origem) e só Anexo I,
 * CFOP …101 não gera alarme “abra Anexo II” — DAS já no I; SEFAZ-SP espera 5101 em comida.
 *
 * @param {object} porFamilia
 * @param {string[]} anexosCadastro
 * @param {{ cnaesEmpresa?: string[] }} [opts]
 * @returns {{ porFamilia: {I:number,II:number,servico:number}, avisos: object[] }}
 */
function remapearMercadoriaParaCadastro(porFamilia, anexosCadastro, opts = {}) {
  const pf = {
    I: round2(Number(porFamilia?.I) || 0),
    II: round2(Number(porFamilia?.II) || 0),
    servico: round2(Number(porFamilia?.servico) || 0),
  };
  const cad = (anexosCadastro || []).map(normalizarAnexo);
  const hasI = cad.includes('I');
  const hasII = cad.includes('II');
  const avisos = [];
  const cnaesEmpresa = opts.cnaesEmpresa || [];
  const origemExplicaProducao = reformaNcm.empresaTemOrigemProducao(cnaesEmpresa);

  if (!hasI && hasII && pf.I > 0) {
    avisos.push({
      tipo: 'cfop_sem_cadastro',
      anexoNota: 'I',
      anexoCadastro: 'II',
      valor: pf.I,
      texto:
        `Empresa emitiu nota(s) com natureza de revenda (CFOP …102, R$ ${pf.I.toFixed(2).replace('.', ',')}), `
        + 'mas o cadastro não tem Anexo I — só Anexo II (e demais). '
        + 'No relatório a receita foi tratada no II; confira o CFOP da NF-e ou inclua o Anexo I no cadastro se houver revenda de fato.',
    });
    pf.II = round2(pf.II + pf.I);
    pf.I = 0;
  } else if (!hasII && hasI && pf.II > 0) {
    if (origemExplicaProducao) {
      // Produção do estabelecimento (ex. refeição) com Simples no I — esperado; sem alarme falso
      avisos.push({
        tipo: 'cfop_producao_com_anexo_I',
        anexoNota: 'II',
        anexoCadastro: 'I',
        valor: pf.II,
        severidade: 'info',
        texto:
          `Há notas com CFOP de produção do estabelecimento (…101, R$ ${pf.II.toFixed(2).replace('.', ',')}). `
          + 'Com o CNAE de preparo/origem no cartão e Anexo I no Simples, o DAS permanece no I '
          + '(natureza do CFOP ≠ Anexo). Em SP, preparo de alimentação costuma usar 5101.',
      });
    } else {
      avisos.push({
        tipo: 'cfop_sem_cadastro',
        anexoNota: 'II',
        anexoCadastro: 'I',
        valor: pf.II,
        texto:
          `Empresa emitiu nota(s) com CFOP de produção do estabelecimento (…101, R$ ${pf.II.toFixed(2).replace('.', ',')}), `
          + 'mas o cadastro não tem Anexo II — só Anexo I (e demais) e o CNAE não explica produção. '
          + 'No relatório a receita foi tratada no I; confira o CFOP na NF-e (erro comum em PDV) ou o cadastro.',
      });
    }
    pf.I = round2(pf.I + pf.II);
    pf.II = 0;
  }
  return { porFamilia: pf, avisos };
}

/**
 * Cadastro ∩ famílias presentes nas notas.
 * Mercadoria: I ou II nas notas libera I e/ou II do cadastro (mesma família).
 * Ex.: cadastro II+III+V e só NFS-e → [III, V] (elimina II).
 */
function filtrarAnexosPorTipoDocumento(anexosCadastro, porFamilia) {
  const cad = (anexosCadastro || []).map(normalizarAnexo);
  const pf = porFamilia || {};
  const temMerc = (Number(pf.I) || 0) + (Number(pf.II) || 0) > 0;
  const temServ = (Number(pf.servico) || 0) > 0;
  const out = [];
  for (const a of cad) {
    if ((a === 'I' || a === 'II') && temMerc) out.push(a);
    else if (['III', 'IV', 'V'].includes(a) && temServ) out.push(a);
  }
  return out;
}

/** Receita de mercadoria a lançar no anexo do cadastro (I ou II). */
function receitaMercadoriaNoAnexo(anexo, pf, mercViaveis) {
  const a = normalizarAnexo(anexo);
  const exata = round2(Number(pf[a]) || 0);
  if (exata > 0) return exata;
  const totalMerc = round2((Number(pf.I) || 0) + (Number(pf.II) || 0));
  if (totalMerc <= 0) return 0;
  // Um só anexo de mercadoria no cadastro/viáveis: toda a mercadoria vai nele
  if (mercViaveis.length === 1 && mercViaveis[0] === a) return totalMerc;
  return 0;
}

/**
 * Query/UI: `auto` | `II` | `II,III` | `['II','III']` → null (auto) ou lista.
 */
function parseAnexosRelatorio(raw) {
  if (raw == null || raw === '') return null;
  if (Array.isArray(raw)) {
    const list = [...new Set(raw.map((a) => normalizarAnexo(a)).filter(Boolean))];
    return list.length ? list : null;
  }
  const s = String(raw).trim();
  if (!s || s.toLowerCase() === 'auto') return null;
  const list = [...new Set(
    s.split(/[,+;]/).map((x) => normalizarAnexo(x.trim())).filter(Boolean)
  )];
  return list.length ? list : null;
}

/**
 * DAS / cenários do relatório.
 * - Automático: todos os anexos do cadastro.
 * - Seleção manual: só os preponderantes (ex.: II+III).
 * - I/II com CFOP real: segrega e soma.
 * - Vários III/IV/V: cenários (Fator R fora de escopo).
 * - 100% NFS-e → cenários **só** dos anexos de serviço do cadastro;
 *   I/II sem NF-e **fora** (nunca herdam receita de serviço).
 */
function calcularDasPorTipoDocumento({
  rbt12,
  faturamentoMes,
  anexosCadastro,
  porFamilia,
  anexoPreponderante,
  anexosRelatorio,
  porFamiliaCenarios,
}) {
  const receitaMes = round2(Number(faturamentoMes) || 0);
  const pf = porFamilia || { I: 0, II: 0, servico: 0 };
 // porFamiliaCenarios: legado (média anual) — não inventa base a partir dele
  void porFamiliaCenarios;
  const cad = [...new Set((anexosCadastro || []).map(normalizarAnexo).filter(Boolean))];
  const selecionados = anexosRelatorio?.length
    ? [...new Set(anexosRelatorio.map(normalizarAnexo).filter(Boolean))]
    : (anexoPreponderante ? [normalizarAnexo(anexoPreponderante)].filter(Boolean) : null);

  let viaveis = selecionados?.length
    ? selecionados.filter((a) => cad.includes(a))
    : cad.slice();
  if (!viaveis.length) viaveis = cad.length ? cad.slice() : ['III'];

  const anexosParaUi = cad.length ? cad.slice() : viaveis.slice();

  const pack = (extra) => ({
    anexosViaveis: anexosParaUi,
    alertaAnexo: null,
    segregacaoOk: true,
    ...extra,
  });

  if (viaveis.length === 1) {
    const anexo = viaveis[0];
    const isMerc = anexo === 'I' || anexo === 'II';
    let receitaAnexo = 0;
    if (isMerc) {
      receitaAnexo = receitaMercadoriaNoAnexo(anexo, pf, [anexo]);
 // I/II sem NF-e → não calcula DAS sobre receita de serviço
      if (receitaAnexo <= 0) {
        return pack({
          anexos: [],
          anexoPrincipal: null,
          aliquotaEfetiva: 0,
          faixa: null,
          dasMes: 0,
          detalheAnexos: [],
          multiCenario: false,
          notaCenarios: `Anexo ${anexo} sem receita de mercadoria (NF-e) no período — não se usa faturamento de serviço.`,
        });
      }
    } else if (['III', 'IV', 'V'].includes(anexo)) {
      receitaAnexo = round2(pf.servico || 0);
      // Mês 100% serviço (sem NF-e de mercadoria) → receita do mês pode ser o serviço
      if (receitaAnexo <= 0 && receitaMes > 0 && (pf.I || 0) <= 0 && (pf.II || 0) <= 0) {
        receitaAnexo = receitaMes;
      }
 // III/IV/V sem NFS-e → NUNCA copiar faturamento de comércio
      if (receitaAnexo <= 0) {
        return pack({
          anexos: [],
          anexoPrincipal: null,
          aliquotaEfetiva: 0,
          faixa: null,
          dasMes: 0,
          detalheAnexos: [],
          multiCenario: false,
          notaCenarios: `Anexo ${anexo} sem receita de serviço (NFS-e) no período — não se usa faturamento de mercadoria.`,
        });
      }
    } else {
      receitaAnexo = receitaMes;
    }
    const { aliquotaEfetiva, faixa } = reformaSim.aliquotaEfetivaSimples(rbt12, anexo);
    const dasMes = round2((aliquotaEfetiva / 100) * receitaAnexo);
    return pack({
      anexos: [anexo],
      anexoPrincipal: anexo,
      aliquotaEfetiva,
      faixa,
      dasMes,
      detalheAnexos: [{ anexo, receita: receitaAnexo, aliquotaEfetiva, faixa, das: dasMes, cenario: false }],
      multiCenario: false,
      notaCenarios: selecionados?.length === 1
        ? `Anexo ${anexo} marcado como preponderante no relatório.`
        : null,
    });
  }

  const merc = viaveis.filter((a) => a === 'I' || a === 'II');
  const servicos = viaveis.filter((a) => ['III', 'IV', 'V'].includes(a));
  const detalheMerc = [];
  let dasMerc = 0;

  for (const a of merc) {
    const rec = receitaMercadoriaNoAnexo(a, pf, merc);
    if (rec <= 0) continue;
    const { aliquotaEfetiva, faixa } = reformaSim.aliquotaEfetivaSimples(rbt12, a);
    const das = round2((aliquotaEfetiva / 100) * rec);
    dasMerc = round2(dasMerc + das);
    detalheMerc.push({ anexo: a, receita: rec, aliquotaEfetiva, faixa, das, cenario: false });
  }

  let recServ = round2(pf.servico || 0);
  let servicoEstimadoDoAno = false;
 // Se não há serviço no último mês da família, fica 0 — nunca inventar média RBT12÷12
  if (recServ <= 0 && servicos.length && receitaMes > 0 && detalheMerc.length === 0) {
    // Mês/base só com receita total e sem mercadoria → trata como serviço
    recServ = receitaMes;
  }

  // Um serviço + mercadoria real → soma (blend verdadeiro)
  if (servicos.length === 1 && recServ > 0 && detalheMerc.length > 0) {
    const a = servicos[0];
    const { aliquotaEfetiva, faixa } = reformaSim.aliquotaEfetivaSimples(rbt12, a);
    const das = round2((aliquotaEfetiva / 100) * recServ);
    const detalhe = [
      ...detalheMerc,
      { anexo: a, receita: recServ, aliquotaEfetiva, faixa, das, cenario: false, estimadoAno: servicoEstimadoDoAno },
    ];
    const dasMes = round2(dasMerc + (servicoEstimadoDoAno ? 0 : das));
    const principal = detalhe.reduce((m, d) => (d.receita > m.receita ? d : m), detalhe[0]);
    return pack({
      anexos: detalhe.map((d) => d.anexo),
      anexoPrincipal: principal.anexo,
      aliquotaEfetiva: receitaMes > 0 && !servicoEstimadoDoAno
        ? round2((dasMes / receitaMes) * 100)
        : principal.aliquotaEfetiva,
      faixa: principal.faixa,
      dasMes: servicoEstimadoDoAno ? (dasMerc || principal.das) : dasMes,
      detalheAnexos: detalhe,
      multiCenario: false,
      notaCenarios: servicoEstimadoDoAno
        ? 'Parcela de serviço estimada (PA/janela sem NFS-e ou média RBT12) — conferir Fator R.'
        : null,
    });
  }

 // Só um serviço (sem mercadoria real) → DAS daquele anexo; I/II órfãos omitidos
  if (servicos.length === 1 && recServ > 0 && detalheMerc.length === 0) {
    const a = servicos[0];
    const { aliquotaEfetiva, faixa } = reformaSim.aliquotaEfetivaSimples(rbt12, a);
    const das = round2((aliquotaEfetiva / 100) * recServ);
    return pack({
      anexos: [a],
      anexoPrincipal: a,
      aliquotaEfetiva,
      faixa,
      dasMes: das,
      detalheAnexos: [{ anexo: a, receita: recServ, aliquotaEfetiva, faixa, das, cenario: false, estimadoAno: servicoEstimadoDoAno }],
      multiCenario: false,
      notaCenarios: servicoEstimadoDoAno
        ? 'Parcela de serviço estimada (PA/janela sem NFS-e ou média RBT12).'
        : (merc.length
          ? `Cadastro tem Anexo ${merc.join('/')} sem NF-e no período — omitido. DAS só do Anexo ${a} sobre serviço.`
          : null),
    });
  }

  // Vários serviços (± mercadoria real) → cenários de serviço (I/II órfãos fora)
  if (servicos.length > 1) {
    const soServico = detalheMerc.length === 0;
    // Base de serviço: NFS-e real, ou mês 100% serviço (sem mercadoria).
 // NUNCA `baseServ || receitaMes` com mercadoria — isso copiava comércio p/ III/V.
    const baseServ = soServico
      ? (receitaMes > 0 && !servicoEstimadoDoAno ? receitaMes : recServ)
      : (recServ > 0 ? recServ : 0);

 // Cadastro III/IV/V sem NFS-e + mercadoria real → só mercadoria (simétrico a)
    if (baseServ <= 0) {
      if (detalheMerc.length) {
        const principal = detalheMerc.reduce((m, d) => (d.receita > m.receita ? d : m), detalheMerc[0]);
        return pack({
          anexos: detalheMerc.map((d) => d.anexo),
          anexoPrincipal: principal.anexo,
          aliquotaEfetiva: receitaMes > 0 ? round2((dasMerc / receitaMes) * 100) : principal.aliquotaEfetiva,
          faixa: principal.faixa,
          dasMes: dasMerc,
          detalheAnexos: detalheMerc,
          multiCenario: false,
          notaCenarios: `Cadastro tem Anexo ${servicos.join('/')} sem NFS-e no período — omitido. DAS só de mercadoria (não se copia faturamento de comércio para serviço).`,
        });
      }
      return pack({
        anexos: [],
        anexoPrincipal: null,
        aliquotaEfetiva: 0,
        faixa: null,
        dasMes: 0,
        detalheAnexos: [],
        multiCenario: false,
        notaCenarios: `Anexos ${servicos.join('/')} sem receita de serviço (NFS-e) no período.`,
      });
    }

    const detalhe = [...detalheMerc];
    for (const a of servicos) {
      const { aliquotaEfetiva, faixa } = reformaSim.aliquotaEfetivaSimples(rbt12, a);
      const das = round2((aliquotaEfetiva / 100) * baseServ);
      detalhe.push({
        anexo: a,
        receita: baseServ,
        aliquotaEfetiva,
        faixa,
        das,
        cenario: true,
        estimadoAno: servicoEstimadoDoAno,
      });
    }
    detalhe.sort((x, y) => {
      if (!!x.cenario !== !!y.cenario) return x.cenario ? 1 : -1;
      return String(x.anexo).localeCompare(String(y.anexo));
    });
    const principal = detalhe.find((d) => !d.cenario) || detalhe[0];
    const nota = soServico
      ? `Receita 100% NFS-e (serviço). Anexos ${servicos.join(' e ')} — a diferença depende do Fator R (folha), fora deste relatório. Simulamos cada anexo sobre a receita de serviço.${merc.length ? ` Anexo ${merc.join('/')} sem NF-e omitido.` : ''}`
      : (servicoEstimadoDoAno
        ? `Mercadoria segregada por CFOP. Cenários de serviço (Anexos ${servicos.join(' e ')}) estimados — PA sem NFS-e ou sem serviço na janela.`
        : `Parcela de serviço (NFS-e): cenários Anexos ${servicos.join(' e ')} (Fator R define qual vale). Mercadoria segregada por CFOP.`);

    const dasCenarioRef = detalhe.find((d) => d.cenario)?.das || 0;
    const dasMes = round2(dasMerc + (soServico || servicoEstimadoDoAno ? 0 : dasCenarioRef));
    const dasExibicao = soServico ? principal.das : (servicoEstimadoDoAno ? dasMerc : dasMes);

    return pack({
      anexos: detalhe.map((d) => d.anexo),
      anexoPrincipal: principal.anexo,
      aliquotaEfetiva: principal.aliquotaEfetiva,
      faixa: principal.faixa,
      dasMes: dasExibicao,
      detalheAnexos: detalhe,
      multiCenario: true,
      dasPorCenario: true,
      notaCenarios: nota,
    });
  }

  // Só mercadoria real
  if (detalheMerc.length) {
    const principal = detalheMerc.reduce((m, d) => (d.receita > m.receita ? d : m), detalheMerc[0]);
    return pack({
      anexos: detalheMerc.map((d) => d.anexo),
      anexoPrincipal: principal.anexo,
      aliquotaEfetiva: receitaMes > 0 ? round2((dasMerc / receitaMes) * 100) : principal.aliquotaEfetiva,
      faixa: principal.faixa,
      dasMes: dasMerc,
      detalheAnexos: detalheMerc,
      multiCenario: false,
      notaCenarios: null,
    });
  }

 // Só I/II no relatório, sem NF-e → nada a simular
  if (merc.length && !servicos.length) {
    return pack({
      anexos: [],
      anexoPrincipal: null,
      aliquotaEfetiva: 0,
      faixa: null,
      dasMes: 0,
      detalheAnexos: [],
      multiCenario: false,
      notaCenarios: `Anexo(s) ${merc.join('/')} sem receita de mercadoria (NF-e) no período.`,
    });
  }

  return calcularDasMultiAnexo({
    rbt12,
    faturamentoMes: receitaMes,
    anexosCadastro: viaveis,
    seg: null,
  });
}


module.exports = {
  CFOP_SUFIXO_NAO_RECEITA,
  CFOP_SUFIXO_ANEXO_I,
  CFOP_SUFIXO_ANEXO_II,
  CFOP_SUFIXO_SERVICO,
  sufixoCfop,
  naturezaCfop,
  isCfopNaoReceita,
  isCfopEntrada,
  isCfopDevolucaoVenda,
  isCfopServico,
  motivoCfopSemFamilia,
  rotuloCfop,
  anexoPorCfop,
  valorNaoReceitaDaNota,
  mapaExcluidoNaoReceita,
  segregarReceitaMes,
  calcularDasMultiAnexo,
  analisarReceitaPorTipoDocumento,
  mapaReceitaPorFamiliaPorCompetencia,
  agregarEmissaoComercioPorCnae,
  agregarEmissaoComercioPorFator,
  LABEL_FAMILIA_MERC,
  anexoSimplesMercadoria,
  rotuloFamiliaMercadoria,
  familiaMercadoriaDoPerfil,
  filtrarAnexosPorTipoDocumento,
  remapearMercadoriaParaCadastro,
  receitaMercadoriaNoAnexo,
  calcularDasPorTipoDocumento,
  parseAnexosRelatorio,
  isNotaServico,
  anexosDoCadastro,
  normalizarAnexo,
};
