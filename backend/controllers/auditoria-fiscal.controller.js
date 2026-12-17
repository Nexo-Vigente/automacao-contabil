/**
 * Controller — Auditoria Fiscal (tipagem A/B/C).
 */
const { pool } = require('../config/database');
const empresasService = require('../services/empresas.service');
const af = require('../modulos/auditoria-fiscal/af-auditoria.service');
const afDoc = require('../modulos/auditoria-fiscal/af-documento.service');

/** GET /auditoria-fiscal/empresa/:empresaId — painel + achados + itens */
async function analisar(req, res) {
  try {
    const empresaId = Number(req.params.empresaId);
    if (!empresaId) return res.status(400).json({ error: 'empresaId inválido' });

    const empresa = await empresasService.buscarPorId(empresaId, req.user?.id);
    if (!empresa) return res.status(404).json({ error: 'Empresa não encontrada' });

    const resultado = await af.auditarEmpresa(pool, empresaId, empresa, {});
    res.json({
      ok: true,
      empresa: {
        id: empresaId,
        razao: empresa.razao_social || empresa.nome_fantasia || null,
        cnpj: empresa.cnpj || null,
        cnae_fiscal: empresa.cnae_fiscal || null,
      },
      ...resultado,
    });
  } catch (err) {
    console.error('[auditoria-fiscal]', err);
    res.status(500).json({ error: err.message || 'Erro na auditoria fiscal' });
  }
}

/** GET /auditoria-fiscal/empresa/:empresaId/documento — PDF laudo */
async function documento(req, res) {
  try {
    const empresaId = Number(req.params.empresaId);
    if (!empresaId) return res.status(400).json({ error: 'empresaId inválido' });
    const slug = req.tenant?.slug;
    if (!slug) return res.status(400).json({ error: 'Tenant não resolvido' });

    console.log(`[auditoria-fiscal-pdf] início empresa=${empresaId} tenant=${slug}`);
    const empresa = await empresasService.buscarPorId(empresaId, req.user?.id);
    if (!empresa) return res.status(404).json({ error: 'Empresa não encontrada' });

    const rel = await afDoc.gerarDocumentoPdf(pool, empresa, slug);
    res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, private');
    res.setHeader('Pragma', 'no-cache');
    res.setHeader('Expires', '0');
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `attachment; filename="${rel.nomeArquivo}"`);
    console.log(`[auditoria-fiscal-pdf] ok bytes=${rel.buffer?.length || 0} file=${rel.nomeArquivo}`);
    return res.send(rel.buffer);
  } catch (err) {
    console.error('[auditoria-fiscal-pdf] falha:', err.message || err);
    const status = err.status || (err.code === 'MARCA_AUSENTE' ? 422 : 500);
    return res.status(status).json({ error: err.message || 'Erro ao gerar PDF da auditoria fiscal' });
  }
}

/** GET /auditoria-fiscal/status — health do módulo */
async function status(_req, res) {
  res.json({
    ok: true,
    modulo: 'auditoria-fiscal',
    tipagens: ['A', 'B', 'C'],
    pdf: true,
    pgdas: false,
  });
}

module.exports = { analisar, documento, status };
