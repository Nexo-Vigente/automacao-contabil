/**
 * Cliente CNPJá (API comercial) — consulta CNPJ com cache ou tempo real.
 * Doc: https://cnpja.com/api/reference · SDK: @cnpja/sdk (usamos fetch direto).
 *
 * Shape de saída = compatível com BrasilAPI (mapearParaBrasilApi), para reusar
 * mapearReceitaParaEmpresa / cadastro sem duplicar campos.
 */
const segredos = require('../nucleo/seguranca/segredos');

const API_BASE = 'https://api.cnpja.com';

/** Fontes aceitas no lote / receita.service */
const FONTES = Object.freeze({
  BRASILAPI: 'brasilapi',
  CNPJA: 'cnpja',           // tempo real (CACHE_IF_FRESH + maxAge=1)
  CNPJA_CACHE: 'cnpja_cache', // só cache CNPJá (0 crédito se já houver)
});

function apiKey() {
  return (segredos.obter('CNPJA_API_KEY') || '').trim();
}

function configurado() {
  return apiKey().length > 10;
}

function soDigitos(v) {
  return String(v || '').replace(/\D/g, '');
}

/**
 * Converte office CNPJá → objeto estilo BrasilAPI.
 * @param {object} office
 * @returns {object}
 */
function mapearParaBrasilApi(office) {
  if (!office || typeof office !== 'object') {
    const err = new Error('Resposta CNPJá vazia.');
    err.status = 502;
    throw err;
  }

  const company = office.company || {};
  const address = office.address || {};
  const status = office.status || {};
  const nature = company.nature || {};
  const size = company.size || {};
  const main = office.mainActivity || {};
  const side = Array.isArray(office.sideActivities) ? office.sideActivities : [];
  const phones = Array.isArray(office.phones) ? office.phones : [];
  const emails = Array.isArray(office.emails) ? office.emails : [];
  const members = Array.isArray(company.members) ? company.members : [];
  const simples = company.simples || {};
  const simei = company.simei || {};
  const reason = office.reason || {};
  const special = office.special || {};
  const country = (address.country && typeof address.country === 'object')
    ? address.country
    : null;

  const phoneAt = (i) => {
    const p = phones[i];
    if (!p) return { ddd: null, num: null };
    return {
      ddd: p.area != null ? String(p.area) : null,
      num: p.number != null ? String(p.number) : null,
    };
  };
  const p0 = phoneAt(0);
  const p1 = phoneAt(1);

  const qsa = members.map((m) => {
    const person = m.person || {};
    const role = m.role || {};
    const tipo = String(person.type || '').toUpperCase();
    return {
      nome_socio: person.name || null,
      cnpj_cpf_do_socio: person.taxId || null,
      qualificacao_socio: role.text || null,
      codigo_qualificacao_socio: role.id != null ? Number(role.id) : null,
      data_entrada_sociedade: m.since || null,
      faixa_etaria: person.age || null,
      identificador_de_socio: tipo === 'LEGAL' ? 1 : 2,
      pais: person.country?.name || null,
      codigo_pais: person.country?.id != null ? Number(person.country.id) : null,
      cpf_representante_legal: null,
      nome_representante_legal: '',
      qualificacao_representante_legal: 'Não informada',
      codigo_qualificacao_representante_legal: 0,
      codigo_faixa_etaria: null,
    };
  });

  const cnaeId = main.id != null ? Number(main.id) : null;

  return {
    cnpj: soDigitos(office.taxId).slice(0, 14),
    razao_social: company.name || null,
    nome_fantasia: office.alias || null,
    porte: size.text || size.acronym || null,
    codigo_porte: size.id != null ? Number(size.id) : null,
    natureza_juridica: nature.text || null,
    codigo_natureza_juridica: nature.id != null ? Number(nature.id) : null,
    identificador_matriz_filial: office.head === true ? 1 : (office.head === false ? 2 : null),
    descricao_identificador_matriz_filial: office.head === true
      ? 'MATRIZ'
      : (office.head === false ? 'FILIAL' : null),
    descricao_situacao_cadastral: status.text || null,
    situacao_cadastral: status.id != null ? Number(status.id) : null,
    data_situacao_cadastral: office.statusDate || null,
    descricao_motivo_situacao_cadastral: reason.text || null,
    data_inicio_atividade: office.founded || null,
    capital_social: company.equity != null ? Number(company.equity) : null,
    situacao_especial: special.text || null,
    data_situacao_especial: office.specialDate || null,
    pais: country?.name || null,
    codigo_pais: country?.id != null ? Number(country.id) : null,
    logradouro: address.street || null,
    numero: address.number != null ? String(address.number) : null,
    complemento: address.details || null,
    bairro: address.district || null,
    municipio: address.city || null,
    codigo_municipio_ibge: address.municipality != null ? Number(address.municipality) : null,
    codigo_municipio: address.municipality != null ? Number(address.municipality) : null,
    uf: address.state || null,
    cep: soDigitos(address.zip).slice(0, 8) || null,
    ddd_telefone_1: p0.ddd,
    ddd_telefone_2: p1.ddd,
    email: emails[0]?.address || null,
    cnae_fiscal: cnaeId,
    cnae_fiscal_descricao: main.text || null,
    cnaes_secundarios: side
      .filter((a) => a && a.id != null)
      .map((a) => ({
        codigo: Number(a.id),
        descricao: a.text || '',
      })),
    opcao_pelo_simples: !!simples.optant,
    data_opcao_pelo_simples: simples.since || null,
    data_exclusao_do_simples: null,
    opcao_pelo_mei: !!simei.optant,
    data_opcao_pelo_mei: simei.since || null,
    data_exclusao_do_mei: null,
    qsa,
    _fonte: 'cnpja',
    _cnpja_updated: office.updated || null,
  };
}

/**
 * @param {string} cnpj
 * @param {{ fonte?: string }} [opts]
 *   fonte `cnpja` → quase tempo real (maxAge 1 dia)
 *   fonte `cnpja_cache` → só cache (strategy CACHE)
 */
async function consultarCnpj(cnpj, opts = {}) {
  const dig = soDigitos(cnpj);
  if (dig.length !== 14) {
    const err = new Error('CNPJ inválido.');
    err.status = 400;
    throw err;
  }

  const key = apiKey();
  if (!key) {
    const err = new Error(
      'CNPJá não configurado. Defina CNPJA_API_KEY no .env ou SECRETS_FILE (e reinicie o backend).'
    );
    err.status = 503;
    throw err;
  }

  const fonte = opts.fonte === FONTES.CNPJA_CACHE ? FONTES.CNPJA_CACHE : FONTES.CNPJA;
  const strategy = fonte === FONTES.CNPJA_CACHE ? 'CACHE' : 'CACHE_IF_FRESH';
  const maxAge = fonte === FONTES.CNPJA_CACHE ? 3650 : 1;

  const qs = new URLSearchParams({
    simples: 'true',
    strategy,
    maxAge: String(maxAge),
  });

  let response;
  try {
    response = await fetch(`${API_BASE}/office/${dig}?${qs}`, {
      headers: {
        Authorization: key,
        Accept: 'application/json',
        'User-Agent': 'Nexo Automação Contábil/1.0',
      },
    });
  } catch (err) {
    const e = new Error('Não foi possível conectar ao CNPJá. Tente de novo.');
    e.status = 503;
    throw e;
  }

  if (!response.ok) {
    let detail = '';
    try {
      const j = await response.json();
      detail = j.message || j.error || JSON.stringify(j);
    } catch (_) {
      detail = await response.text().catch(() => '');
    }
    if (response.status === 401 || response.status === 403) {
      const e = new Error('Chave CNPJá inválida ou sem permissão.');
      e.status = 401;
      throw e;
    }
    if (response.status === 404) {
      const e = new Error('CNPJ não encontrado no CNPJá.');
      e.status = 404;
      throw e;
    }
    if (response.status === 429) {
      const e = new Error('Limite de consultas CNPJá (por minuto). Aguarde e tente de novo.');
      e.status = 429;
      throw e;
    }
    const e = new Error(detail || `Erro CNPJá (${response.status}).`);
    e.status = response.status >= 400 && response.status < 600 ? response.status : 502;
    throw e;
  }

  const office = await response.json();
  return mapearParaBrasilApi(office);
}

module.exports = {
  FONTES,
  configurado,
  apiKeyPresente: configurado,
  mapearParaBrasilApi,
  consultarCnpj,
};
