/**
 * Controller CNAE: pesquisa e busca por código (para agente e cadastros).
 * Rotas públicas — log com IP e User-Agent para monitorar solicitações.
 */
const cnaeService = require('../services/cnae.service');
const cnaeAnexoSimples = require('../services/cnae-anexo-simples.service');
const logger = require('../utils/logger');

/**
 * GET /api/cnae?q=termo&limit=50
 * Pesquisa subclasses por texto (descrição ou código); retorna hierarquia completa.
 */
async function pesquisar(req, res, next) {
  try {
    const q = req.query.q;

    if (!q || typeof q !== 'string' || q.trim().length < 2) {
      return res.status(400).json({
        erro: 'Parâmetro "q" é obrigatório e deve ter pelo menos 2 caracteres.',
        exemplo: '/api/cnae?q=contabilidade'
      });
    }

    const limit = req.query.limit ? parseInt(req.query.limit, 10) : 50;
    const resultados = await cnaeService.pesquisar(q, limit);

    logger.request(req, 'CNAE_PESQUISA', [
      '📋 Pesquisa livre CNAE',
      `  Termo: ${q.trim()}`,
      `  Limit: ${limit}`,
      `  Total resultados: ${resultados.length}`,
    ]);

    const metaBase = cnaeAnexoSimples.metaBase();
    res.json({
      total: resultados.length,
      itens: resultados,
      meta: {
        fichas_revisadas: metaBase.auditados_ficha,
        atualizado_em: metaBase.atualizado_em,
      },
    });
  } catch (err) {
    next(err);
  }
}

/** GET /api/cnae/catalogo — subclasses oficiais para o índice do leitor. */
async function catalogo(req, res, next) {
  try {
    const itens = await cnaeService.listarCatalogo();
    const metaBase = cnaeAnexoSimples.metaBase();
    res.json({
      total: itens.length,
      itens,
      meta: {
        fichas_revisadas: metaBase.auditados_ficha,
        atualizado_em: metaBase.atualizado_em,
      },
    });
  } catch (err) {
    next(err);
  }
}

/**
 * GET /api/cnae/anexo-simples?codigos=7500100,4789004
 * Anexos + Fator R por CNAE (base cnae_simples_completo.json).
 */
function anexoSimples(req, res, next) {
  try {
    const raw = req.query.codigos;
    const lista = Array.isArray(raw)
      ? raw
      : String(raw || '')
        .split(/[,;\s]+/)
        .map((s) => s.trim())
        .filter(Boolean);
    if (!lista.length) {
      return res.status(400).json({
        erro: 'Parâmetro "codigos" é obrigatório.',
        exemplo: '/api/cnae/anexo-simples?codigos=7500100,4789004',
      });
    }
    const { anexos, detalhes, semMatch } = cnaeAnexoSimples.sugerirAnexosPorCnaes(lista);
    res.json({
      anexos,
      detalhes,
      semMatch,
      meta: cnaeAnexoSimples.metaBase(),
    });
  } catch (err) {
    next(err);
  }
}

/**
 * GET /api/cnae/:codigo
 * Busca uma subclasse por código exato (ex.: 62.01-5-00).
 */
async function buscarPorCodigo(req, res, next) {
  try {
    const codigo = req.params.codigo;
    const item = await cnaeService.buscarPorCodigo(codigo);

    if (!item) {
      logger.request(req, 'CNAE_BUSCA', ['📋 Busca CNAE por código', `  Código: ${codigo}`, '  Resultado: não encontrado']);
      return res.status(404).json({ erro: 'Subclasse CNAE não encontrada.' });
    }

    logger.request(req, 'CNAE_BUSCA', [
      '📋 Busca CNAE por código',
      `  Código: ${codigo}`,
      `  Descrição: ${(item.descricao || item.subclasse?.descricao || '—').substring(0, 60)}`,
    ]);

    // A ficha tributária é um resumo autoral de fatos estruturados da auditoria
    // interna. O DTO não expõe fornecedor, notas ou redação de terceiros.
    res.json({
      ...item,
      analise_tributaria: cnaeAnexoSimples.obterAnalisePublica(codigo),
    });
  } catch (err) {
    next(err);
  }
}

module.exports = { pesquisar, catalogo, buscarPorCodigo, anexoSimples };
