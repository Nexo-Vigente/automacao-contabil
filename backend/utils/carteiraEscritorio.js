/**
 * Carteira compartilhada do escritório.
 * Multi-tenant: 1 banco = 1 escritório — todos os usuários autorizados veem a mesma carteira.
 *
 * Inclui helpers do Consultor para resolver por CNPJ/nome e produzir sugestões.
 */
const { pool, poolCentral } = require('../config/database');
const {
  linhaEmpresaInterna,
  nomeExibicao: nomeExibicaoFmt,
  normalizarBusca,
} = require('../nucleo/consultor/formato-consultor');

const DEFAULT_MAX_EMPRESAS = parseInt(process.env.MAX_COMPANIES_PER_USER, 10) || 10;

async function empresaExiste(empresaId, db = pool) {
  const id = Number(empresaId);
  if (!id) return false;
  const r = await db.query('SELECT 1 FROM empresas WHERE id = $1', [id]);
  return r.rowCount > 0;
}

async function assertEmpresaExiste(empresaId, db = pool) {
  if (!(await empresaExiste(empresaId, db))) {
    const err = new Error('Empresa não encontrada.');
    err.status = 404;
    throw err;
  }
}

async function limiteEmpresasEscritorio(userId) {
  const r = await poolCentral.query(
    `SELECT COALESCE(e.max_companies, u.max_companies, $2::int) AS limite
     FROM users u
     LEFT JOIN escritorios e ON e.id = u.escritorio_id
     WHERE u.id = $1`,
    [userId, DEFAULT_MAX_EMPRESAS]
  );
  if (r.rows.length === 0) return DEFAULT_MAX_EMPRESAS;
  return parseInt(r.rows[0].limite, 10) || DEFAULT_MAX_EMPRESAS;
}

/**
 * Multi-tenant: carteira compartilhada do escritório.
 */
async function verificarAcessoEmpresa(empresaId, _userId, db = pool) {
  await assertEmpresaExiste(empresaId, db);
}

// ── Consultor: resolução de empresa na carteira ───────────────────────────

function nomeExibicaoLocal(row) {
  return nomeExibicaoFmt(row);
}

function linhaIdentificacao(row) {
  return linhaEmpresaInterna({
    empresaId: row.empresaId || row.id,
    nomeFantasia: row.nomeFantasia || row.nome_fantasia,
    razaoSocial: row.razaoSocial || row.razao_social,
    regimeNorm: row.regimeNorm || row.regime_tributario,
    regime_tributario: row.regime_tributario,
    regime: row.regime,
    municipio: row.municipio,
    uf: row.uf,
    cnpj: row.cnpj,
  });
}

function scoreEmpresa(emp, qNorm, tokens) {
  const raz = normalizarBusca(emp.razao_social);
  const fan = normalizarBusca(emp.nome_fantasia);
  const mun = normalizarBusca(emp.municipio);
  const cnpj = String(emp.cnpj || '').replace(/\D/g, '');
  if (qNorm.length >= 8 && cnpj.includes(qNorm.replace(/\s/g, ''))) return 120;
  if (fan && (fan === qNorm || fan.includes(qNorm))) return 100;
  if (raz && (raz === qNorm || raz.includes(qNorm))) return 85;
  if (tokens.length && tokens.every((t) => `${fan} ${raz} ${mun}`.includes(t))) return 65 + tokens.length;
  return 0;
}

async function listarCarteiraResumo(userId) {
  if (!userId) return [];
  const empresasService = require('../services/empresas.service');
  return empresasService.listarFiscais(userId);
}

function formatarSugestoes(lista) {
  return lista.map((e) => {
    const fan = (e.nome_fantasia || '').trim();
    const raz = (e.razao_social || '').trim();
    const nome = nomeExibicaoLocal({ nome_fantasia: fan, razao_social: raz, cnpj: e.cnpj });
    const extra = fan && raz && fan.toLowerCase() !== raz.toLowerCase() ? ` — razão: ${raz}` : '';
    return `  · [ref:${e.id}] ${nome}${extra}`;
  }).join('\n');
}

/**
 * Resolve empresa + sugestões em caso de ambiguidade (Consultor).
 */
async function resolverEmpresaComSugestoes(termo, ctx) {
  const empresasService = require('../services/empresas.service');
  const userId = ctx?.userId;
  if (!userId) return { empresa: null, sugestoes: [], mensagemErro: 'Usuário não identificado.' };

  const raw = String(termo || '').trim();
  if (!raw) return { empresa: null, sugestoes: [], mensagemErro: 'Informe CNPJ, nome fantasia ou razão social.' };

  const digits = raw.replace(/\D/g, '');
  const lista = await listarCarteiraResumo(userId);

  if (digits.length >= 8 && digits.length <= 14) {
    const cnpj = digits.slice(0, 14);
    const match = lista.find((e) => String(e.cnpj || '').replace(/\D/g, '') === cnpj);
    if (match) {
      const empresa = await empresasService.buscarPorId(match.id, userId);
      return { empresa, sugestoes: [], mensagemErro: null };
    }
  }

  if (/^\d+$/.test(raw) && Number(raw) > 0 && Number(raw) < 1000000) {
    const porId = await empresasService.buscarPorId(Number(raw), userId);
    if (porId) return { empresa: porId, sugestoes: [], mensagemErro: null };
  }

  const qNorm = normalizarBusca(raw);
  const tokens = qNorm.split(' ').filter((t) => t.length >= 2);
  const scored = lista
    .map((e) => ({ e, score: scoreEmpresa(e, qNorm, tokens) }))
    .filter((x) => x.score > 0)
    .sort((a, b) => b.score - a.score);

  if (!scored.length) {
    return {
      empresa: null,
      sugestoes: lista.slice(0, 8),
      mensagemErro: `Nenhuma empresa na carteira combina com "${raw}". Use listar_empresas para ver nomes fantasia.`,
    };
  }

  if (scored.length === 1 || scored[0].score >= scored[1].score + 15) {
    const empresa = await empresasService.buscarPorId(scored[0].e.id, userId);
    return { empresa, sugestoes: [], mensagemErro: null };
  }

  const top = scored.slice(0, 5).map((x) => x.e);
  return {
    empresa: null,
    sugestoes: top,
    mensagemErro: `Várias empresas combinam com "${raw}". Qual delas?\n${formatarSugestoes(top)}`,
  };
}

async function resolverEmpresaCarteira(termo, ctx) {
  const { empresa } = await resolverEmpresaComSugestoes(termo, ctx);
  return empresa;
}

async function listarEmpresasCarteira(ctx, limite = 0) {
  const lista = await listarCarteiraResumo(ctx?.userId);
  if (limite > 0 && lista.length > limite) return lista.slice(0, limite);
  return lista;
}

function formatarLinhaListagem(emp) {
  return linhaIdentificacao({
    empresaId: emp.id,
    nomeFantasia: emp.nome_fantasia,
    razaoSocial: emp.razao_social,
    cnpj: emp.cnpj,
    regime: emp.regime_tributario,
    regimeNorm: emp.regime_tributario,
    municipio: emp.municipio,
    uf: emp.uf,
  });
}

module.exports = {
  DEFAULT_MAX_EMPRESAS,
  empresaExiste,
  assertEmpresaExiste,
  verificarAcessoEmpresa,
  limiteEmpresasEscritorio,
  listarCarteiraResumo,
  resolverEmpresaCarteira,
  resolverEmpresaComSugestoes,
  listarEmpresasCarteira,
  formatarLinhaListagem,
  normalizarBusca,
};
