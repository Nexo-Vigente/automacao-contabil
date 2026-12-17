/**
 * Controller da Reforma para o MEI — comunicado personalizado.
 */
const reformameiDoc = require('../modulos/reformamei/reformamei-documento.service');

async function dados(req, res) {
  try {
    const userId = req.user?.id;
    if (!userId) return res.status(401).json({ error: 'Não autenticado.' });
    const empresaId = Number(req.params.empresaId);
    if (!empresaId) return res.status(400).json({ error: 'empresaId inválido' });
    const d = await reformameiDoc.obterDados(userId, empresaId);
    if (!d) return res.status(404).json({ error: 'Empresa não encontrada.' });
    return res.json(d);
  } catch (err) {
    return res.status(err.status || 500).json({ error: err.message || 'Erro ao obter dados MEI.' });
  }
}

async function documentoHtml(req, res) {
  try {
    const userId = req.user?.id;
    if (!userId) return res.status(401).json({ error: 'Não autenticado.' });
    const empresaId = Number(req.params.empresaId);
    if (!empresaId) return res.status(400).json({ error: 'empresaId inválido' });
    const rel = await reformameiDoc.gerarDocumentoHtml(userId, empresaId, req.tenant?.slug, {
      temaHub: true,
    });
    if (!rel) return res.status(404).json({ error: 'Empresa não encontrada.' });
    res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, private');
    return res.json(rel);
  } catch (err) {
    console.error('[reformamei-html] falha:', err.message || err);
    if (err.code === 'nao_mei' || err.status === 422) {
      return res.status(422).json({ error: err.message, erro: err.code || 'nao_mei' });
    }
    return res.status(err.status || 500).json({ error: err.message || 'Erro ao gerar comunicado MEI.' });
  }
}

async function documento(req, res) {
  try {
    const userId = req.user?.id;
    if (!userId) return res.status(401).json({ error: 'Não autenticado.' });
    const empresaId = Number(req.params.empresaId);
    if (!empresaId) return res.status(400).json({ error: 'empresaId inválido' });
    const rel = await reformameiDoc.gerarDocumentoPdf(userId, empresaId, req.tenant?.slug);
    if (!rel) return res.status(404).json({ error: 'Empresa não encontrada.' });
    res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, private');
    res.setHeader('Pragma', 'no-cache');
    res.setHeader('Expires', '0');
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `attachment; filename="${rel.nomeArquivo}"`);
    return res.send(rel.buffer);
  } catch (err) {
    console.error('[reformamei-pdf] falha:', err.message || err);
    if (err.code === 'nao_mei' || err.status === 422) {
      return res.status(422).json({ error: err.message, erro: err.code || 'nao_mei' });
    }
    return res.status(err.status || 500).json({ error: err.message || 'Erro ao gerar PDF MEI.' });
  }
}

module.exports = { dados, documentoHtml, documento };
