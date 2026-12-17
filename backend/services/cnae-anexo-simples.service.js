/**
 * CNAE → Anexo do Simples — fonte: cnae_simples_completo.json
 * Usa as fichas auditadas `cenarios_anexo` e `fator_r`.
 * Uso no cadastro: união dos anexos dos CNAEs da empresa (só acrescentar).
 * Não usa a lista curada antiga (anexo_*.json / cnae_anexos.json).
 * Runtime = data/cnaes_permitidos_sn/ (espelho em auditoria_fiscal/).
 * Não expor nome de fornecedor de ficha na API/UI.
 */
const fs = require('fs');
const path = require('path');

const ARQUIVO = path.join(__dirname, '..', 'data', 'cnaes_permitidos_sn', 'cnae_simples_completo.json');
const ANEXOS_OK = new Set(['I', 'II', 'III', 'IV', 'V']);

let cacheMap = null;
let cacheMeta = null;
let cacheRawMap = null;

function soDigitos(v) {
  return String(v || '').replace(/\D/g, '');
}

function dig7(v) {
  const d = soDigitos(v);
  if (d.length >= 7) return d.slice(0, 7);
  if (d.length > 0) return d.padStart(7, '0');
  return null;
}

function ordenarAnexos(lista) {
  const ordem = { I: 1, II: 2, III: 3, IV: 4, V: 5 };
  return [...new Set(lista.map((a) => String(a).toUpperCase()).filter((a) => ANEXOS_OK.has(a)))]
    .sort((a, b) => (ordem[a] || 9) - (ordem[b] || 9));
}

function carregarMapa() {
  if (cacheMap) return cacheMap;
  const raw = JSON.parse(fs.readFileSync(ARQUIVO, 'utf8'));
  const itens = Array.isArray(raw.itens) ? raw.itens : [];
  const map = new Map();
  const rawMap = new Map();
  for (const it of itens) {
    const cod = dig7(it.codigo);
    if (!cod) continue;
    rawMap.set(cod, it);
    map.set(cod, {
      codigo: cod,
      permitido: it.permitido_simples,
      anexos: ordenarAnexos(Array.isArray(it.anexos) ? it.anexos : []),
      fator_r: !!it.fator_r,
      confianca: it.confianca || null,
      fonte_anexo: it.fonte_anexo || null,
      fonte_auditoria: it.fonte_auditoria || null,
      auditado_em: it.auditado_em || null,
      tem_cenarios: Array.isArray(it.cenarios_anexo) && it.cenarios_anexo.length > 0,
    });
  }
  cacheMap = map;
  cacheRawMap = rawMap;
  const auditados = [...map.values()].filter((r) => !!r.fonte_auditoria).length;
  cacheMeta = {
    total: map.size,
    atualizado_em: raw.atualizado_em || null,
    arquivo: path.basename(ARQUIVO),
    auditados_ficha: auditados,
  };
  return cacheMap;
}

function textoSemFornecedor(valor) {
  return String(valor || '')
    .replace(/\s*\([^)]*econet[^)]*\)/gi, '')
    .replace(/\beconet\b/gi, 'base de pesquisa')
    .replace(/\becoclass\b/gi, 'classificação fiscal aplicável')
    .replace(/\s+/g, ' ')
    .trim();
}

function primeiraAliquota(valor) {
  const match = String(valor || '').match(/\b\d{1,2}(?:[.,]\d{1,2})?%/);
  return match ? match[0] : null;
}

function resumirEncargo(campo, tipo) {
  if (!campo || typeof campo !== 'object') return null;
  const regra = String(campo.aliquota_ou_regra || '');
  const aliquota = primeiraAliquota(regra);
  const dispensado = /dispensad|n[aã]o\s+(?:procede|recolhe)/i.test(regra);
  let situacao = 'verificar';
  if (dispensado) situacao = tipo === 'cpp' ? 'incluida_no_das' : 'dispensado';
  else if (aliquota) situacao = 'aliquota_identificada';
  return {
    situacao,
    aliquota,
    codigo: campo.codigo ? String(campo.codigo) : null,
    fundamento: textoSemFornecedor(campo.base_legal) || null,
  };
}

function resumirPrevidencia(item) {
  const blocos = [
    ...(Array.isArray(item.previdencia) ? item.previdencia : []),
    ...(Array.isArray(item.previdencia_outros_regimes) ? item.previdencia_outros_regimes : []),
  ].filter((bloco) => {
    // Algumas fichas de origem repetem um cenário do Simples dentro do bloco
    // de outros regimes. Ele é descartado para não apresentar um rótulo falso.
    if (bloco?.regime !== 'lucro_presumido_ou_real') return true;
    const textoCpp = String(bloco?.cpp?.aliquota_ou_regra || '');
    return !/simples\s+nacional/i.test(textoCpp);
  });
  return blocos.map((bloco) => ({
    regime: bloco.regime || null,
    anexo: bloco.anexo || null,
    anexos_aplicaveis: ordenarAnexos(Array.isArray(bloco.anexos_aplicaveis) ? bloco.anexos_aplicaveis : []),
    cpp: resumirEncargo(bloco.cpp, 'cpp'),
    rat: resumirEncargo(bloco.rat, 'rat'),
    terceiros: resumirEncargo(bloco.terceiros, 'terceiros'),
    codigos: bloco.codigos ? {
      fpas: bloco.codigos.fpas || null,
      gps_folha: bloco.codigos.gps_folha || null,
      gps_folha_pf: bloco.codigos.gps_folha_pf || null,
      fundamento_fpas: textoSemFornecedor(bloco.codigos.fpas_base_legal) || null,
    } : null,
  })).filter((bloco) => bloco.cpp || bloco.rat || bloco.terceiros || bloco.codigos);
}

function resumirLucroPresumido(item) {
  const lp = item.lucro_presumido;
  if (!lp || typeof lp !== 'object') return null;
  const tributo = (valor) => valor && typeof valor === 'object' ? {
    presuncao_ate_5mi: valor.presuncao_ate_5mi || null,
    presuncao_excedente_5mi: valor.presuncao_excedente_5mi || null,
    aliquota: valor.aliquota || null,
    darf: valor.darf || null,
  } : null;
  return {
    irpj: tributo(lp.irpj),
    csll: tributo(lp.csll),
    pis_cofins: lp.pis_cofins ? {
      pis_aliquota: lp.pis_cofins.pis_aliquota || null,
      cofins_aliquota: lp.pis_cofins.cofins_aliquota || null,
    } : null,
  };
}

/**
 * DTO autoral para a consulta pública. Expõe apenas fatos estruturados e
 * fundamentos, nunca notas, redação ou identidade visual do fornecedor usado
 * durante a auditoria interna.
 */
function obterAnalisePublica(codigo) {
  carregarMapa();
  const item = cacheRawMap?.get(dig7(codigo));
  if (!item?.fonte_auditoria) return null;

  const cenarios = (Array.isArray(item.cenarios_anexo) ? item.cenarios_anexo : [])
    .map((cenario) => ({
      anexo: ANEXOS_OK.has(String(cenario.anexo || '').toUpperCase())
        ? String(cenario.anexo).toUpperCase()
        : null,
      fator_r: !!cenario.fator_r,
      fundamento: textoSemFornecedor(cenario.fundamento) || null,
    }))
    .filter((cenario) => cenario.anexo);

  return {
    cobertura: 'ficha_revisada',
    auditado_em: item.auditado_em || null,
    permitido_simples: item.permitido_simples || null,
    anexos: ordenarAnexos(Array.isArray(item.anexos) ? item.anexos : []),
    fator_r: !!item.fator_r,
    cenarios,
    previdencia: resumirPrevidencia(item),
    lucro_presumido: resumirLucroPresumido(item),
    aviso: 'Análise indicativa por CNAE. A atividade efetivamente exercida, a natureza da receita e as condições da empresa confirmam o tratamento tributário.',
  };
}

function metaBase() {
  carregarMapa();
  return cacheMeta;
}

/**
 * Coleta códigos 7 dígitos a partir do payload de empresa (principal + secundários).
 */
function coletarCodigosCnae({ cnae_fiscal, cnaes_secundarios } = {}) {
  const out = [];
  const seen = new Set();
  const push = (v) => {
    const c = dig7(typeof v === 'object' && v != null ? (v.codigo ?? v.cnae ?? v.code) : v);
    if (!c || seen.has(c)) return;
    seen.add(c);
    out.push(c);
  };
  push(cnae_fiscal);
  let secs = cnaes_secundarios;
  if (typeof secs === 'string') {
    try { secs = JSON.parse(secs); } catch (_) { secs = []; }
  }
  if (Array.isArray(secs)) secs.forEach(push);
  return out;
}

/**
 * União dos anexos dos CNAEs. Impeditivo/sem anexo → ignora aquele CNAE.
 * Fator R → garante III+V.
 * @returns {{ anexos: string[], detalhes: object[], semMatch: string[] }}
 */
function sugerirAnexosPorCnaes(codigos) {
  const map = carregarMapa();
  const set = new Set();
  const detalhes = [];
  const semMatch = [];
  for (const raw of codigos || []) {
    const cod = dig7(raw);
    if (!cod) continue;
    const row = map.get(cod);
    if (!row) {
      semMatch.push(cod);
      detalhes.push({ codigo: cod, status: 'fora_da_base' });
      continue;
    }
    if (row.permitido === 'impeditivo' || row.permitido === false) {
      detalhes.push({
        codigo: cod,
        status: 'impeditivo',
        permitido: row.permitido,
        anexos: [],
      });
      continue;
    }
    const anexos = [...row.anexos];
    if (row.fator_r) {
      if (!anexos.includes('III')) anexos.push('III');
      if (!anexos.includes('V')) anexos.push('V');
    }
    anexos.forEach((a) => set.add(a));
    detalhes.push({
      codigo: cod,
      status: 'ok',
      permitido: row.permitido,
      anexos: ordenarAnexos(anexos),
      fator_r: row.fator_r,
      confianca: row.confianca,
      tem_cenarios: row.tem_cenarios,
    });
  }
  return { anexos: ordenarAnexos([...set]), detalhes, semMatch };
}

/** União: atuais ∪ sugeridos (nunca remove). */
function uniaoAnexos(atuais, sugeridos) {
  return ordenarAnexos([...(atuais || []), ...(sugeridos || [])]);
}

/**
 * Anexos para gravar no cadastro a partir do body da empresa.
 * @returns {string[]|null} null se nada a gravar
 */
function anexosParaCadastro(body = {}, { anexosAtuais } = {}) {
  const codigos = coletarCodigosCnae(body);
  if (!codigos.length) return anexosAtuais?.length ? ordenarAnexos(anexosAtuais) : null;

  const { anexos: sugeridos } = sugerirAnexosPorCnaes(codigos);
  const manuaisBody = Array.isArray(body.anexos_simples_manual)
    ? body.anexos_simples_manual
    : [];
  const finais = uniaoAnexos(uniaoAnexos(anexosAtuais, manuaisBody), sugeridos);
  return finais.length ? finais : null;
}

function invalidarCache() {
  cacheMap = null;
  cacheMeta = null;
  cacheRawMap = null;
}

module.exports = {
  coletarCodigosCnae,
  sugerirAnexosPorCnaes,
  uniaoAnexos,
  anexosParaCadastro,
  metaBase,
  obterAnalisePublica,
  invalidarCache,
  dig7,
  ordenarAnexos,
};
