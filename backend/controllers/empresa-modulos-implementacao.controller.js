const service = require('../services/empresa-modulos-implementacao.service');
async function listar(req, res) {
  const empresaId = Number(req.params.id);
  if (!Number.isInteger(empresaId) || empresaId <= 0) return res.status(400).json({ error: 'ID inválido.' });
  try { return res.json({ empresaId, modulos: await service.listar(empresaId) }); }
  catch (err) { return res.status(err.status || 500).json({ error: err.status ? err.message : 'Erro ao consultar módulos da empresa.' }); }
}
module.exports = { listar };
