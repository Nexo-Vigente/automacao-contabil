/**
 * Controller do Pipeline de Execução Mensal.
 * Agrega o status de auditoria de todas as empresas do usuário
 * e classifica nas colunas: FATURAMENTO → APURAÇÃO → ENTREGAS → CONCLUÍDO.
 */
const pipelineService = require('../modulos/serpro/pipeline.service');

async function statusPipeline(req, res) {
  const userId = req.user?.id;
  if (!userId) return res.status(401).json({ error: 'Não autenticado.' });

  const { ano, mes } = req.query;
  if (!ano || !mes) {
    return res.status(400).json({ error: 'Informe ano e mês (query: ?ano=YYYY&mes=MM).' });
  }

  try {
    const data = await pipelineService.statusPipeline(userId, Number(ano), Number(mes));
    return res.json(data);
  } catch (err) {
    const status = err.status || 500;
    return res.status(status).json({ error: err.message || 'Erro ao montar pipeline.' });
  }
}

module.exports = { statusPipeline };
