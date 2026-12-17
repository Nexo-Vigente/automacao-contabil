/**
 * Motor de Classificação de Produtos.
 *
 * Reforma (cst_reforma / cClassTrib / ibs / cbs) — copia de ncm_base, NÃO altera.
 * Operação (PIS/CFOP/CST ICMS/CEST) — perfil empresa + ST SP + SPED especial.
 *
 * Regras de classificação:
 *  · CEST só com amparo — citação de 8 dígitos do Convênio 142/18 e descrição
 *    que não exclui o NCM. Citação de posição/subposição não preenche (o
 *    alcance do item é NCM + descrição). Regra e motivos ficam em cestBase.js.
 *  · Sem CEST não há ST — CFOP de venda comum e CST ICMS vazio com motivo.
 *  · PIS/COFINS: tabela SPED 4.3.x vence (Lei 10.925/2004 art. 1º etc.).
 *    `conflitos_pis.json` (gabarito × SPED) só gera alerta informativo — não
 *    zera a célula. Nenhum NCM de gabarito é escrito neste arquivo.
 *  · CST ICMS SP: ST → `60`; fora de ST + fabricante/atacadista + NCM
 *    no art. 39 Anexo II RICMS → `20` + cBenef `SP020390`; senão vazio.
 *  · Simples/MEI: CFOP por atividade×ST; CSOSN `102` fora de ST;
 *    ST+indústria `202` · ST+varejo `500` · ST+atacado vazio (papel incerto).
 *  · Anexo I: hortifruti art. 36 · maçã/pêra 140 · arroz 168 · feijão 169
 *    · AME 173 → CST `40` / CSOSN `400` + cBenef SEFAZ (antes do art. 39).
 *
 * Sugestão de CEST:
 *  · Quando o CEST fica vazio porque o código não delimita o item, o motor
 *    SUGERE (cestSugerido/cestSugestaoPor/cestCandidatos) — e só. `cest`
 *    continua vazio com o mesmo motivo, a sugestão não é persistida, não entra
 *    em export nem em resync e só vira valor se a contadora confirmar na tela.
 *
 * Sugestão de NCM:
 *  · Sugere NCM pelo nome (`ncmSugerido`/`ncmSugestaoPor`/`ncmCandidatos`) —
 *    nunca sobrescreve o NCM do cliente. Calculado na leitura; sem coluna no
 *    banco; só vira valor se a contadora aceitar na tela.
 */
const fs = require('fs');
const path = require('path');
const { lookupCest, MOTIVO: MOTIVO_CEST } = require('./cestBase');
const { sugerirCest } = require('./cestSugestao');
const { sugestaoNcmDoItem, descricaoCadeiaTec } = require('./ncmSugestao');
const { melhorDescricaoNcm, auditarProdutoNcm } = require('./ncmAuditoria');
const { resolverArt39 } = require('./ricmsSpArt39');
const { resolverArt61 } = require('./ricmsSpArt61');
const { resolverArt33 } = require('./ricmsSpArt33');
const { resolverArt55 } = require('./ricmsSpArt55');
const { resolverAnexoI } = require('./ricmsSpAnexoI');
const { resolveCbenef } = require('./cbenefSp');
const { resolverCsosn } = require('./csosnSimples');
const { residualTributadaIntegral } = require('./cstIcmsResidual');

const DIR_DADOS = path.join(__dirname, '..', '..', 'data', 'classificacao');
const CEST_JSON = path.join(DIR_DADOS, 'cest_universo_oficial.json');
const PIS_ESP_JSON = path.join(DIR_DADOS, 'pis_cofins_especial.json');
const CONFLITOS_PIS_JSON = path.join(DIR_DADOS, 'conflitos_pis.json');

let _cestPorPrefixo = null;
let _pisEspecial = null;
let _conflitosPis = null;

function cestPorPrefixo() {
  if (!_cestPorPrefixo) {
    const u = JSON.parse(fs.readFileSync(CEST_JSON, 'utf8'));
    _cestPorPrefixo = u.por_prefixo || {};
  }
  return _cestPorPrefixo;
}

function pisEspecialMap() {
  if (!_pisEspecial) {
    const u = JSON.parse(fs.readFileSync(PIS_ESP_JSON, 'utf8'));
    _pisEspecial = new Map((u.rows || []).map((r) => [r.codigo, r]));
  }
  return _pisEspecial;
}

/**
 * Divergências SPED × planilha manual (auditáveis). NÃO desempatam o valor:
 * a lei/tabela 4.3.x manda. O arquivo continua existindo só para alerta.
 */
function conflitosPisMap() {
  if (!_conflitosPis) {
    _conflitosPis = new Map();
    if (fs.existsSync(CONFLITOS_PIS_JSON)) {
      const u = JSON.parse(fs.readFileSync(CONFLITOS_PIS_JSON, 'utf8'));
      for (const c of u.conflitos || []) _conflitosPis.set(String(c.ncm), c);
    }
  }
  return _conflitosPis;
}

function digitos(v, n) {
  const d = String(v || '').replace(/\D/g, '');
  return n ? d.slice(0, n) : d;
}

function derivarAtividade(cnae) {
  const c = digitos(cnae);
  if (!c) return 'outros';
  const pref2 = c.slice(0, 2);
  if (pref2 === '46') return 'atacado';
  if (pref2 === '47') return 'varejo';
  // Seção C — indústrias de transformação (CNAE 10–33): fabricante
  const n = Number(pref2);
  if (n >= 10 && n <= 33) return 'industria';
  return 'outros';
}

function normalizarRegime(raw) {
  const s = String(raw || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '');
  if (s.includes('simples')) return 'simples_nacional';
  if (s.includes('presumido')) return 'lucro_presumido';
  if (s.includes('real')) return 'lucro_real';
  if (s.includes('mei')) return 'mei';
  return s || '';
}

function isCumulativo(regime) {
  return regime === 'lucro_presumido' || regime === 'lucro_real';
}

/**
 * CEST: só preenche com amparo no Convênio 142/18 — citação de 8 dígitos, item
 * único e descrição que não exclui o NCM. Qualquer outro caminho devolve vazio
 * COM motivo (cestBase.MOTIVO), nunca vazio mudo.
 * @returns {{cest: string, motivo: string}}
 */
function cestDoLookup(hit) {
  if (!hit) return { cest: '', motivo: MOTIVO_CEST.SEM_CEST };
  if (hit.motivo !== MOTIVO_CEST.OK || !hit.cest) {
    return { cest: '', motivo: hit.motivo || MOTIVO_CEST.SEM_CEST };
  }
  return { cest: digitos(hit.cest, 7), motivo: MOTIVO_CEST.OK };
}

/**
 * Motivos em que o CEST ficou vazio porque o CÓDIGO não delimita o item — a
 * norma ainda depende da descrição. São os únicos casos que admitem sugestão:
 * revogado, excluído por descrição e sem citação não têm o que sugerir.
 */
const MOTIVOS_SUGERIVEIS = new Set([MOTIVO_CEST.REQUER_DESCRICAO, MOTIVO_CEST.AMBIGUO]);

/**
 * Sugestão de CEST para célula vazia — NUNCA vira valor.
 * A célula continua vazia com o motivo original; isto aqui só devolve o que a
 * contadora poderia confirmar na tela, sempre com o porquê (`por`).
 *
 * @param {string} ncm NCM de 8 dígitos
 * @param {string} descricao descrição do produto (a do cliente)
 * @param {string} motivoVazio motivo (ou motivos separados por `|`) da célula
 * @returns {null|object} null quando o caso não admite sugestão
 */
function sugestaoCestDoItem(ncm, descricao, motivoVazio) {
  const motivos = String(motivoVazio || '').split('|');
  if (!motivos.some((m) => MOTIVOS_SUGERIVEIS.has(m))) return null;
  return sugerirCest(ncm, descricao, cestPorPrefixo());
}

/** CFOP interno SP por atividade × ST. */
function cfopPorAtividade(atividade, isSt) {
  if (atividade === 'industria') return isSt ? '5401' : '5101';
  return isSt ? '5405' : '5102';
}

/**
 * PIS/COFINS cumulativo: default 01; SPED especial (4.3.x) sobrescreve.
 * Fonte: Lei 10.925/2004 (alíquota zero) / monofásico etc. via tabela SPED.
 * Divergência de gabarito manual → alerta, nunca célula vazia.
 */
function resolverPisCofins(ncm, regime, motivos) {
  let cstPis = '';
  let cstCofins = '';
  let alertaPis = '';

  if (!regime) {
    motivos.push('sem_empresa_pis');
    return { cstPis, cstCofins, alertaPis };
  }
  if (regime === 'simples_nacional' || regime === 'mei') {
    motivos.push('simples_pis_sem_gabarito');
    return { cstPis, cstCofins, alertaPis };
  }
  if (!isCumulativo(regime)) {
    motivos.push('regime_pis_sem_regra');
    return { cstPis, cstCofins, alertaPis };
  }

  cstPis = '01';
  cstCofins = '01';

  const esp = pisEspecialMap().get(ncm);
  if (!esp) return { cstPis, cstCofins, alertaPis };

  const spedPis = String(esp.cst_pis || '').trim();
  const spedCofins = String(esp.cst_cofins || spedPis).trim();
  if (spedPis) cstPis = spedPis;
  if (spedCofins) cstCofins = spedCofins;

  // Auditoria: planilha manual divergiu da lei/tabela — não anula o SPED.
  const conflito = conflitosPisMap().get(String(ncm));
  if (conflito && spedPis && spedPis !== String(conflito.gabarito || '').trim()) {
    alertaPis = `divergencia_gabarito_manual sped=${spedPis} gabarito=${conflito.gabarito}`
      + ` fonte=${conflito.fonte} (motor segue SPED/Lei 10.925)`;
  }

  return { cstPis, cstCofins, alertaPis };
}

/** Campos de sugestão de NCM — nunca substituem `ncm`. */
function camposSugestaoNcm(item) {
  const sug = sugestaoNcmDoItem(item.descricao, item.ncm, item.apoio);
  if (!sug) {
    return {
      ncmSugerido: '',
      ncmSugeridoFmt: '',
      ncmSugestaoScore: 0,
      ncmSugestaoPor: [],
      ncmCandidatos: [],
      ncmAlertaCapitulo: false,
      ncmSugestaoMotivo: '',
      ncmValidacaoCliente: null,
    };
  }
  const sugerido = sug.sugerido || '';
  return {
    ncmSugerido: sugerido,
    ncmSugeridoFmt: sugerido ? (sug.sugeridoFmt || '') : '',
    ncmSugestaoScore: sugerido ? (sug.score || 0) : 0,
    ncmSugestaoPor: sugerido ? (sug.por || []) : [],
    ncmCandidatos: sug.candidatos || [],
    ncmAlertaCapitulo: Boolean(sug.alertaCapitulo),
    ncmSugestaoMotivo: sug.motivo || '',
    ncmValidacaoCliente: sug.validacaoCliente || null,
  };
}

function emptyFiscal(item) {
  return {
    indice: item.indice,
    codigoItem: item.codigoItem,
    descricao: item.descricao,
    ncmBruto: item.ncmBruto,
    ncm: item.ncm || '',
    ncmFmt: item.ncm ? `${item.ncm.slice(0, 4)}.${item.ncm.slice(4, 6)}.${item.ncm.slice(6)}` : '',
    descricaoOficial: '',
    ...camposSugestaoNcm(item),
    cstIcms: '',
    csosn: '',
    cstPis: '',
    cstCofins: '',
    cfop: '',
    cest: '',
    cestSugerido: '',
    cestSugestaoScore: 0,
    cestSugestaoPor: [],
    cestCandidatos: [],
    cBenef: '',
    cstReforma: '',
    cClassTrib: '',
    ibs: '',
    cbs: '',
    baseLegal: '',
    motivoVazio: '',
    linhaOrigem: item.linhaOrigem,
  };
}

/**
 * @param {object} perfil { regime, uf, cnae } — já descriptografado
 * @param {Set<string>} stCests — CEST com ST na UF
 */
function enrichItem(item, baseRow, perfil, stCests) {
  if (!item.ncm || item.ncm.length !== 8) {
    return {
      ...emptyFiscal(item),
      status: 'sem_ncm',
      alerta: 'NCM ausente ou incompleto na planilha',
      motivoVazio: 'sem_ncm',
    };
  }
  if (!baseRow) {
    return {
      ...emptyFiscal(item),
      status: 'ncm_invalido',
      alerta: `NCM ${item.ncm} não existe na Base oficial`,
      motivoVazio: 'ncm_invalido',
    };
  }

  // Descrição oficial TEC = cadeia completa (capítulo › … › folha), não só o nome final.
  const cadeia = descricaoCadeiaTec(item.ncm);
  const descricaoOficial = cadeia
    || melhorDescricaoNcm(baseRow.descricaoOficial, item.ncmBruto);
  let alerta = auditarProdutoNcm(item.descricao, descricaoOficial, baseRow.codigo);
  const regime = normalizarRegime(perfil?.regime);
  const uf = String(perfil?.uf || '').toUpperCase().slice(0, 2);
  const atividade = derivarAtividade(perfil?.cnae);
  const motivos = [];

  // ——— Reforma: só da base (não mexer) ———
  const cstReforma = baseRow.cstReforma || '';
  const cClassTrib = baseRow.cClassTrib || '';
  const ibs = baseRow.ibs || '';
  const cbs = baseRow.cbs || '';
  const baseLegal = baseRow.baseLegal || '';

  // ——— CEST (só com amparo: NCM + descrição, ver cestBase.js) ———
  const hit = lookupCest(item.ncm, cestPorPrefixo());
  const resCest = cestDoLookup(hit);
  const cest = resCest.cest;
  if (!cest) motivos.push(resCest.motivo);

  // Sugestão: acompanha a célula vazia, não a preenche. Se ninguém confirmar,
  // o valor entregue continua sendo vazio + motivo.
  const sug = cest ? null : sugestaoCestDoItem(item.ncm, item.descricao, resCest.motivo);

  // ——— PIS/COFINS ———
  const pis = resolverPisCofins(item.ncm, perfil?.regime ? regime : '', motivos);
  const cstPis = pis.cstPis;
  const cstCofins = pis.cstCofins;
  if (pis.alertaPis) {
    alerta = alerta ? `${alerta} · ${pis.alertaPis}` : pis.alertaPis;
  }

  // ——— ICMS / CFOP / CSOSN ———
  let cstIcms = '';
  let csosn = '';
  let cfop = '';
  let cBenef = '';

  if (!perfil?.regime || !uf) {
    motivos.push('sem_empresa_operacao');
  } else if (regime === 'simples_nacional' || regime === 'mei') {
    // Simples: CSOSN (Anexo III-A), não CST ICMS. PIS/COFINS ficam no DAS.
    const isSt = Boolean(cest && stCests && stCests.has(cest));
    cfop = cfopPorAtividade(atividade, isSt);
    if (!isSt) {
      const an1 = resolverAnexoI({
        ncm: item.ncm, descricao: item.descricao, uf, regime,
      });
      if (an1) {
        csosn = an1.csosn; // 400
        cBenef = an1.cBenef;
        alerta = alerta ? `${alerta} · ${an1.alerta}` : an1.alerta;
      }
    }
    if (!csosn) {
      const sn = resolverCsosn({ isSt, atividade });
      csosn = sn.csosn;
      if (sn.motivo) motivos.push(sn.motivo);
      if (sn.alerta) alerta = alerta ? `${alerta} · ${sn.alerta}` : sn.alerta;
    }
  } else {
    // Sem CEST não há ST: sem o CEST não existe enquadramento na lista da UF.
    const isSt = Boolean(cest && stCests && stCests.has(cest));
    cfop = cfopPorAtividade(atividade, isSt);
    if (isSt) {
      cstIcms = '60';
      // SEFAZ-SP: CST 60 não exige cBenef
    } else {
      const an1 = resolverAnexoI({
        ncm: item.ncm, descricao: item.descricao, uf, regime,
      });
      if (an1) {
        cstIcms = an1.cstIcms;
        cBenef = an1.cBenef;
        alerta = alerta ? `${alerta} · ${an1.alerta}` : an1.alerta;
      } else {
        // Anexo II (redução BC): arts específicos antes do 39 (alimentos genérico)
        const art61 = resolverArt61({ ncm: item.ncm, uf, atividade, isSt: false });
        const art33 = art61 ? null : resolverArt33({
          ncm: item.ncm, uf, atividade, isSt: false,
        });
        const art55 = (art61 || art33) ? null : resolverArt55({
          ncm: item.ncm, descricao: item.descricao, uf, atividade, isSt: false,
        });
        const art39 = (art61 || art33 || art55) ? null : resolverArt39({
          ncm: item.ncm, uf, atividade, isSt: false,
        });
        const red = art61 || art33 || art55 || art39;
        if (red) {
          cstIcms = red.cstIcms;
          cBenef = red.cBenef;
          alerta = alerta ? `${alerta} · ${red.alerta}` : red.alerta;
        } else {
          // Residual SINIEF Tabela B: tributada integralmente
          const res = residualTributadaIntegral();
          cstIcms = res.cstIcms;
          alerta = alerta ? `${alerta} · ${res.alerta}` : res.alerta;
        }
      }
    }
    if (cstIcms && !cBenef) {
      const cb = resolveCbenef(cstIcms, item.ncm);
      if (cb.cBenef) cBenef = cb.cBenef;
    }
  }

  const sugNcm = camposSugestaoNcm(item);
  if (sugNcm.ncmAlertaCapitulo) {
    const msg = `ncm_capitulo_diverge sugerido=${sugNcm.ncmSugeridoFmt}`;
    alerta = alerta ? `${alerta} · ${msg}` : msg;
  }

  return {
    indice: item.indice,
    codigoItem: item.codigoItem,
    descricao: item.descricao,
    ncmBruto: item.ncmBruto,
    ncm: baseRow.codigo,
    ncmFmt: baseRow.ncm,
    descricaoOficial,
    ...sugNcm,
    cstIcms,
    csosn,
    cstPis,
    cstCofins,
    cfop,
    cest,
    cestSugerido: sug?.sugerido || '',
    cestSugestaoScore: sug?.sugerido ? sug.score : 0,
    cestSugestaoPor: sug?.sugerido ? sug.por : [],
    cestCandidatos: sug?.candidatos || [],
    cBenef,
    cstReforma,
    cClassTrib,
    ibs,
    cbs,
    baseLegal,
    status: 'classificado',
    alerta,
    motivoVazio: motivos.join('|') || '',
    atividade,
    linhaOrigem: item.linhaOrigem,
  };
}

async function lookupNcmMap(pool, codigos) {
  const uniq = [...new Set(codigos.filter((c) => c && c.length === 8))];
  if (!uniq.length) return new Map();
  const res = await pool.query(
    `SELECT
      codigo,
      ncm_fmt AS ncm,
      descricao AS "descricaoOficial",
      COALESCE(NULLIF(TRIM(cst_reforma), ''), '') AS "cstReforma",
      COALESCE(NULLIF(TRIM(c_class_trib), ''), '') AS "cClassTrib",
      COALESCE(NULLIF(TRIM(ibs), ''), '') AS ibs,
      COALESCE(NULLIF(TRIM(cbs), ''), '') AS cbs,
      COALESCE(NULLIF(TRIM(base_legal), ''), '') AS "baseLegal",
      COALESCE(NULLIF(TRIM(cest), ''), '') AS cest
    FROM ncm_base WHERE codigo = ANY($1::char(8)[])`,
    [uniq],
  );
  return new Map(res.rows.map((r) => [r.codigo, r]));
}

async function carregarStCests(pool, uf) {
  const u = String(uf || 'SP').toUpperCase().slice(0, 2);
  const { rows } = await pool.query(
    `SELECT cest FROM st_uf_base WHERE uf = $1 AND operacao_interna = 'S'`,
    [u],
  );
  return new Set(rows.map((r) => digitos(r.cest, 7)));
}

async function enrichItens(pool, itens, perfil) {
  const map = await lookupNcmMap(pool, itens.map((i) => i.ncm));
  const stCests = await carregarStCests(pool, perfil?.uf || 'SP');
  return itens.map((it) => enrichItem(it, map.get(it.ncm), perfil, stCests));
}

async function enrichOneByNcm(pool, ncmDigits, baseItem, perfil) {
  const map = await lookupNcmMap(pool, [ncmDigits]);
  const stCests = await carregarStCests(pool, perfil?.uf || 'SP');
  return enrichItem(
    { ...baseItem, ncm: ncmDigits, ncmBruto: baseItem.ncmBruto || ncmDigits },
    map.get(ncmDigits),
    perfil,
    stCests,
  );
}

module.exports = {
  enrichItens,
  enrichOneByNcm,
  lookupNcmMap,
  carregarStCests,
  derivarAtividade,
  normalizarRegime,
  enrichItem,
  pisEspecialMap,
  conflitosPisMap,
  cestPorPrefixo,
  cestDoLookup,
  sugestaoCestDoItem,
  cfopPorAtividade,
  resolverPisCofins,
};
