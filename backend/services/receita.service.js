/**
 * Serviço de integração com dados da Receita Federal.
 * Padrão: BrasilAPI (grátis, pode atrasar ~mensal).
 * Lote: opcional CNPJá tempo real (crédito) — ver cnpja.service.js.
 */
const cnpjaService = require('./cnpja.service');

const BRASIL_API_CNPJ = 'https://brasilapi.com.br/api/cnpj/v1';

const FONTES = Object.freeze({
  BRASILAPI: 'brasilapi',
  CNPJA: 'cnpja',
  CNPJA_CACHE: 'cnpja_cache',
});

function normalizarFonte(fonte) {
  const f = String(fonte || FONTES.BRASILAPI).toLowerCase().trim();
  if (f === FONTES.CNPJA || f === 'cnpja_rt' || f === 'tempo_real' || f === 'realtime') {
    return FONTES.CNPJA;
  }
  if (f === FONTES.CNPJA_CACHE || f === 'cnpja_cacheado') {
    return FONTES.CNPJA_CACHE;
  }
  return FONTES.BRASILAPI;
}

async function consultarBrasilApi(cnpj) {
  let response;
  try {
    response = await fetch(`${BRASIL_API_CNPJ}/${cnpj}`, {
      headers: {
        'User-Agent': 'Nexo Automação Contábil/1.0 (backend)',
        Accept: 'application/json',
      },
    });
  } catch (err) {
    const e = new Error('Não foi possível conectar à Receita. Tente de novo.');
    e.status = 503;
    throw e;
  }

  if (!response.ok) {
    const body = await response.text();
    let detail = body;
    try {
      const j = JSON.parse(body);
      detail = j.message || j.error || body;
    } catch (_) {}
    const err = new Error(
      response.status === 404 ? 'CNPJ não encontrado.' : (detail || 'Erro ao consultar CNPJ.')
    );
    err.status = response.status;
    throw err;
  }
  const data = await response.json();
  data._fonte = 'brasilapi';
  return data;
}

/**
 * Consulta dados cadastrais de CNPJ.
 * @param {string} cnpj - 14 dígitos (apenas números).
 * @param {{ fonte?: string }} [opts] - `brasilapi` (padrão) | `cnpja` | `cnpja_cache`
 * @returns {Promise<object>} Dados no shape BrasilAPI (+ `_fonte`).
 */
async function consultarCnpj(cnpj, opts = {}) {
  const dig = String(cnpj || '').replace(/\D/g, '');
  const fonte = normalizarFonte(opts.fonte);

  if (fonte === FONTES.CNPJA || fonte === FONTES.CNPJA_CACHE) {
    return cnpjaService.consultarCnpj(dig, { fonte });
  }
  return consultarBrasilApi(dig);
}

function statusProvedores() {
  return {
    brasilapi: true,
    cnpja: cnpjaService.configurado(),
  };
}

module.exports = {
  FONTES,
  normalizarFonte,
  consultarCnpj,
  statusProvedores,
};
