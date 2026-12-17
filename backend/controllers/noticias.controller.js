/**
 * Controller: notícias do ramo contábil/tributário (jornal interno).
 */
const noticiasService = require('../services/noticias.service');
const cotacoesService = require('../services/cotacoes.service');
const indicadoresService = require('../services/indicadores-economicos.service');

/** GET /api/noticias?tema=&fonte=&busca=&limit=&offset= */
async function listar(req, res) {
  try {
    const data = await noticiasService.listarNoticias({
      tema: req.query.tema,
      fonte: req.query.fonte,
      busca: req.query.busca,
      limit: req.query.limit != null ? parseInt(req.query.limit, 10) : 40,
      offset: req.query.offset != null ? parseInt(req.query.offset, 10) : 0,
    });
    return res.json(data);
  } catch (err) {
    console.error('[Noticias] listar:', err.message);
    return res.status(500).json({ error: 'Erro ao listar notícias.' });
  }
}

/** POST /api/noticias/atualizar — coleta das fontes oficiais e guarda as novas. */
async function atualizar(req, res) {
  try {
    const r = await noticiasService.atualizarNoticias();
    return res.json(r);
  } catch (err) {
    console.error('[Noticias] atualizar:', err.message);
    return res.status(500).json({ error: 'Erro ao atualizar notícias.' });
  }
}

/** POST /api/noticias/digest — coleta e envia o digest no Telegram agora (teste/manual). */
async function digest(req, res) {
  try {
    const r = await noticiasService.coletarEEnviarDigest('manual');
    return res.json(r);
  } catch (err) {
    console.error('[Noticias] digest:', err.message);
    return res.status(500).json({ error: 'Erro ao enviar digest.' });
  }
}

/** GET /api/noticias/cotacoes — ticker público, com cache no servidor. */
async function cotacoes(req, res) {
  try {
    return res.json(await cotacoesService.listarCotacoes());
  } catch (err) {
    console.error('[Noticias] cotacoes:', err.message);
    return res.status(err.statusCode || 500).json({ error: 'Cotações temporariamente indisponíveis.' });
  }
}

/** GET /api/noticias/indicadores-economicos — cache diário oficial do BCB. */
async function indicadoresEconomicos(req, res) {
  try {
    return res.json(await indicadoresService.obterIndicadores());
  } catch (err) {
    console.error('[Noticias] indicadores econômicos:', err.message);
    return res.status(503).json({ error: 'Indicadores econômicos temporariamente indisponíveis.' });
  }
}

module.exports = { listar, atualizar, digest, cotacoes, indicadoresEconomicos };
