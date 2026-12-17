const {
  calcularDepreciacaoMensal,
  prepararPartidaDepreciacao,
} = require('./depreciacao');

function criarDepreciacaoService({ db, lancamentos } = {}) {
  const banco = db || require('../../../config/database').pool;
  const lancamentoService = lancamentos || require('../lancamento.service');

  async function listarBens(empresaId) {
    const result = await banco.query(
      `SELECT * FROM contabil_bem WHERE empresa_id = $1 ORDER BY codigo, id`,
      [empresaId],
    );
    return result.rows;
  }

  async function cadastrarBem(empresaId, userId, dados = {}) {
    const valorAquisicao = Number(dados.valorAquisicao ?? dados.valor_aquisicao);
    const valorResidual = Number(dados.valorResidual ?? dados.valor_residual ?? 0);
    const vidaUtilMeses = Number(dados.vidaUtilMeses ?? dados.vida_util_meses);
    if (!(valorAquisicao > 0)) throw new Error('Valor de aquisição inválido.');
    if (valorResidual < 0 || valorResidual >= valorAquisicao) throw new Error('Valor residual inválido.');
    if (!Number.isInteger(vidaUtilMeses) || vidaUtilMeses <= 0) throw new Error('Vida útil inválida.');
    const result = await banco.query(
      `INSERT INTO contabil_bem
        (empresa_id, codigo, descricao, categoria, data_aquisicao, data_disponivel_uso,
         documento, valor_aquisicao, valor_residual, vida_util_meses, conta_ativo_id,
         conta_depreciacao_acumulada_id, conta_despesa_depreciacao_id, status, criado_por)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, 'ativo', $14)
       ON CONFLICT (empresa_id, codigo) DO UPDATE SET
         descricao = EXCLUDED.descricao, categoria = EXCLUDED.categoria,
         data_aquisicao = EXCLUDED.data_aquisicao,
         data_disponivel_uso = EXCLUDED.data_disponivel_uso,
         documento = EXCLUDED.documento, valor_aquisicao = EXCLUDED.valor_aquisicao,
         valor_residual = EXCLUDED.valor_residual, vida_util_meses = EXCLUDED.vida_util_meses,
         conta_ativo_id = EXCLUDED.conta_ativo_id,
         conta_depreciacao_acumulada_id = EXCLUDED.conta_depreciacao_acumulada_id,
         conta_despesa_depreciacao_id = EXCLUDED.conta_despesa_depreciacao_id,
         atualizado_em = NOW()
       RETURNING *`,
      [
        empresaId,
        String(dados.codigo || '').trim(),
        String(dados.descricao || '').trim(),
        dados.categoria || null,
        dados.dataAquisicao || dados.data_aquisicao,
        dados.dataDisponivelUso || dados.data_disponivel_uso || dados.dataAquisicao || dados.data_aquisicao,
        dados.documento || null,
        valorAquisicao,
        valorResidual,
        vidaUtilMeses,
        Number(dados.contaAtivoId || dados.conta_ativo_id),
        Number(dados.contaDepreciacaoAcumuladaId || dados.conta_depreciacao_acumulada_id),
        Number(dados.contaDespesaDepreciacaoId || dados.conta_despesa_depreciacao_id),
        userId || null,
      ],
    );
    return result.rows[0];
  }

  async function calcularCompetencia({
    empresaId,
    userId,
    competencia,
    contaDespesaId,
    contaDepreciacaoAcumuladaId,
  } = {}) {
    const id = Number(empresaId);
    if (!Number.isInteger(id) || id <= 0) throw new Error('Empresa inválida.');
    const ativos = await banco.query(
      `SELECT i.*,
              COALESCE(SUM(d.valor) FILTER (WHERE d.competencia < $2), 0) AS depreciacao_acumulada
       FROM contabil_bem i
       LEFT JOIN contabil_depreciacao d
         ON d.empresa_id = i.empresa_id AND d.bem_id = i.id
       WHERE i.empresa_id = $1
         AND COALESCE(i.data_baixa, 'infinity'::date) > ($2 || '01')::date
         AND i.status = 'ativo'
       GROUP BY i.id
       ORDER BY i.id`,
      [id, String(competencia)],
    );

    const client = await banco.connect();
    const resultados = [];
    try {
      await client.query('BEGIN');
      for (const ativo of ativos.rows) {
        const calculo = calcularDepreciacaoMensal(ativo, competencia);
        if (!calculo.elegivel) {
          resultados.push({ calculo, ignorado: true });
          continue;
        }
        const existente = await client.query(
          `SELECT * FROM contabil_depreciacao
           WHERE empresa_id = $1 AND bem_id = $2 AND competencia = $3
           FOR UPDATE`,
          [id, ativo.id, String(competencia)],
        );
        if (existente.rowCount) {
          resultados.push({ calculo, idempotente: true, depreciacao: existente.rows[0] });
          continue;
        }
        const preparado = prepararPartidaDepreciacao(calculo, {
          contaDespesaId: contaDespesaId || ativo.conta_despesa_depreciacao_id,
          contaDepreciacaoAcumuladaId:
            contaDepreciacaoAcumuladaId || ativo.conta_depreciacao_acumulada_id,
        });
        const lancamento = await lancamentoService.criarIntegracao(client, {
          ...preparado,
          empresaId: id,
          userId,
          tipoLote: 'depreciacao',
        });
        const gravada = await client.query(
          `INSERT INTO contabil_depreciacao
            (empresa_id, bem_id, competencia, valor, depreciacao_acumulada,
             valor_contabil_liquido, status, lancamento_id, calculado_por)
           VALUES ($1, $2, $3, $4, $5, $6, 'postada', $7, $8)
           RETURNING *`,
          [
            id,
            ativo.id,
            String(competencia),
            calculo.valor,
            calculo.depreciacaoAcumuladaDepois,
            calculo.valorContabilLiquido,
            lancamento.id,
            userId || null,
          ],
        );
        resultados.push({
          calculo,
          idempotente: false,
          lancamento,
          depreciacao: gravada.rows[0],
        });
      }
      await client.query('COMMIT');
      return resultados;
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    } finally {
      client.release();
    }
  }

  return { listarBens, cadastrarBem, calcularCompetencia };
}

const service = criarDepreciacaoService();

module.exports = {
  ...service,
  criarDepreciacaoService,
};
