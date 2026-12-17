const { avaliarGatesMensais } = require('./fechamento-gates');

function exigirEmpresaId(valor) {
  const id = Number(valor);
  if (!Number.isInteger(id) || id <= 0) throw new Error('Empresa inválida.');
  return id;
}

function exigirCompetencia(valor) {
  const competencia = String(valor || '');
  if (!/^\d{6}$/.test(competencia) || Number(competencia.slice(4)) < 1
    || Number(competencia.slice(4)) > 12) {
    throw new Error('Competência inválida.');
  }
  return competencia;
}

function linha(resultado) {
  return resultado?.rows?.[0] || {};
}

function numeros(row) {
  return Object.fromEntries(Object.entries(row).map(([chave, valor]) => [
    chave,
    typeof valor === 'string' && /^-?\d+(?:\.\d+)?$/.test(valor) ? Number(valor) : valor,
  ]));
}

function criarDiagnosticoMensalService({ db } = {}) {
  const banco = db || require('../../../config/database').pool;

  async function diagnosticar(empresaId, competencia) {
    const empresa = exigirEmpresaId(empresaId);
    const comp = exigirCompetencia(competencia);
    const [partidasR, ofxR, titulosR, estoqueR, obrigacoesR, imobilizadoR, equacaoR] = await Promise.all([
      banco.query(
        `/* ciclos:partidas */
         SELECT
           COALESCE(SUM(x.debitos), 0) AS "totalDebitos",
           COALESCE(SUM(x.creditos), 0) AS "totalCreditos",
           COUNT(*) FILTER (WHERE ABS(x.debitos - x.creditos) > 0.01)::int AS desbalanceadas,
           COUNT(*) FILTER (WHERE x.debitos <= 0 OR x.creditos <= 0)::int AS invalidas
         FROM (
           SELECT l.id, SUM(lp.debito)::numeric AS debitos, SUM(lp.credito)::numeric AS creditos
           FROM lancamento l
           JOIN lancamento_partida lp ON lp.lancamento_id = l.id
           WHERE l.empresa_id = $1 AND l.competencia = $2 AND l.status <> 'rascunho'
           GROUP BY l.id
         ) x`,
        [empresa, comp],
      ),
      banco.query(
        `/* ciclos:ofx */
         SELECT
           COUNT(*) FILTER (WHERE status = 'pendente')::int AS pendentes,
           COUNT(*) FILTER (WHERE status = 'sugerido')::int AS sugeridos,
           COUNT(*) FILTER (WHERE lancamento_id IS NULL AND status NOT IN ('pendente', 'sugerido'))::int AS "semLancamento"
         FROM extrato_movimento
         WHERE empresa_id = $1 AND TO_CHAR(data, 'YYYYMM') = $2`,
        [empresa, comp],
      ),
      banco.query(
        `/* ciclos:titulos */
         SELECT
           COUNT(*) FILTER (WHERE t.status IN ('aberto', 'parcial', 'vencido'))::int AS abertos,
           COUNT(*) FILTER (WHERE t.valor_aberto < -0.01)::int AS "saldoNegativo",
           COUNT(*) FILTER (WHERE COALESCE(b.total_baixado, 0) > t.valor_original + 0.01)::int AS "baixasExcedentes",
           0::int AS "baixasSemTitulo"
         FROM contabil_titulo t
         LEFT JOIN (
           SELECT empresa_id, titulo_id, SUM(valor_principal) AS total_baixado
           FROM contabil_titulo_baixa
           WHERE empresa_id = $1
           GROUP BY empresa_id, titulo_id
         ) b ON b.empresa_id = t.empresa_id AND b.titulo_id = t.id
         WHERE t.empresa_id = $1
           AND t.competencia <= $2
           AND t.status <> 'cancelado'`,
        [empresa, comp],
      ),
      banco.query(
        `/* ciclos:estoque-cmv */
         SELECT
           COUNT(*) FILTER (
             WHERE m.tipo = 'entrada' AND m.custo_unitario <= 0
           )::int AS "movimentosSemCusto",
           CASE WHEN EXISTS (
             SELECT 1 FROM contabil_cmv_execucao cb
             WHERE cb.empresa_id = $1
               AND cb.competencia_inicio <= $2 AND cb.competencia_fim >= $2
               AND cb.status = 'erro'
           ) THEN 1 ELSE 0 END::int AS "estoquesNegativos",
           CASE WHEN EXISTS (
             SELECT 1 FROM contabil_estoque_movimento em
             WHERE em.empresa_id = $1 AND TO_CHAR(em.data, 'YYYYMM') = $2
           ) AND NOT EXISTS (
             SELECT 1 FROM contabil_cmv_execucao ce
             WHERE ce.empresa_id = $1
               AND ce.competencia_inicio <= $2 AND ce.competencia_fim >= $2
               AND ce.status IN ('calculado', 'postado')
           ) THEN 1 ELSE 0 END::int AS "cmvPendente"
         FROM contabil_estoque_movimento m
         WHERE m.empresa_id = $1 AND TO_CHAR(m.data, 'YYYYMM') = $2`,
        [empresa, comp],
      ),
      banco.query(
        `/* ciclos:tributos-folha */
         SELECT
           COUNT(*) FILTER (
             WHERE l.origem IN ('pgdas', 'das_estimado', 'prolabore', 'prolabore_estimado', 'prolabore_configurado',
               'apuracao_lp_pis', 'apuracao_lp_cofins', 'apuracao_lp_iss',
               'apuracao_lp_irpj', 'apuracao_lp_csll')
               AND NOT EXISTS (
                 SELECT 1 FROM lancamento_partida po
                 JOIN empresa_plano_conta co ON co.id = po.conta_id
                 WHERE po.lancamento_id = l.id
                   AND po.credito > 0
                   AND TRIM(co.tipo) IN ('P', 'PL')
               )
           )::int AS "provisoesSemObrigacao",
           COUNT(*) FILTER (
             WHERE l.origem IN ('baixa_tributo', 'baixa_folha')
               AND EXISTS (
                 SELECT 1 FROM lancamento_partida pd
                 JOIN empresa_plano_conta cd ON cd.id = pd.conta_id
                 WHERE pd.lancamento_id = l.id AND pd.debito > 0
                   AND (TRIM(cd.tipo) IN ('D', 'DR') OR cd.codigo LIKE '4.%')
               )
           )::int AS "baixasEmDespesa",
           0::int AS "pagamentosSemProvisao"
         FROM lancamento l
         WHERE l.empresa_id = $1 AND l.competencia = $2 AND l.status <> 'rascunho'`,
        [empresa, comp],
      ),
      banco.query(
        `/* ciclos:imobilizado */
         SELECT
           COUNT(*) FILTER (WHERE COALESCE(i.vida_util_meses, 0) <= 0)::int AS "ativosSemVidaUtil",
           COUNT(*) FILTER (WHERE i.valor_residual IS NULL OR i.valor_residual < 0)::int AS "ativosSemResidual",
           COUNT(*) FILTER (
             WHERE COALESCE(i.data_disponivel_uso, i.data_aquisicao) <= ($2 || '01')::date
               AND COALESCE(i.data_baixa, 'infinity'::date) > ($2 || '01')::date
               AND d.id IS NULL
           )::int AS "depreciacoesPendentes",
           COUNT(*) FILTER (
             WHERE COALESCE(d.depreciacao_acumulada, 0)
               > i.valor_aquisicao - i.valor_residual + 0.01
           )::int AS "depreciacaoExcedente"
         FROM contabil_bem i
         LEFT JOIN contabil_depreciacao d
           ON d.empresa_id = i.empresa_id AND d.bem_id = i.id AND d.competencia = $2
         WHERE i.empresa_id = $1`,
        [empresa, comp],
      ),
      banco.query(
        `/* ciclos:equacao */
         SELECT
           COALESCE(SUM(CASE WHEN TRIM(c.tipo) = 'A' THEN lp.debito - lp.credito ELSE 0 END), 0) AS ativo,
           COALESCE(SUM(CASE WHEN TRIM(c.tipo) = 'P' THEN lp.credito - lp.debito ELSE 0 END), 0) AS passivo,
           COALESCE(SUM(CASE WHEN TRIM(c.tipo) = 'PL' THEN lp.credito - lp.debito ELSE 0 END), 0) AS "patrimonioLiquido",
           COALESCE(SUM(CASE
             WHEN TRIM(c.tipo) IN ('R', 'DR') OR c.codigo LIKE '3.%' THEN lp.credito - lp.debito
             WHEN TRIM(c.tipo) = 'D' OR c.codigo LIKE '4.%' THEN lp.credito - lp.debito
             ELSE 0 END), 0) AS resultado
         FROM lancamento l
         JOIN lancamento_partida lp ON lp.lancamento_id = l.id
         JOIN empresa_plano_conta c ON c.id = lp.conta_id
         WHERE l.empresa_id = $1 AND l.competencia <= $2 AND l.status <> 'rascunho'`,
        [empresa, comp],
      ),
    ]);

    const diagnostico = {
      empresaId: empresa,
      competencia: comp,
      partidas: numeros(linha(partidasR)),
      ofx: numeros(linha(ofxR)),
      titulos: numeros(linha(titulosR)),
      estoque: numeros(linha(estoqueR)),
      obrigacoes: numeros(linha(obrigacoesR)),
      imobilizado: numeros(linha(imobilizadoR)),
      equacaoPatrimonial: numeros(linha(equacaoR)),
    };
    diagnostico.equacaoPatrimonial.diferenca = Math.round((
      Number(diagnostico.equacaoPatrimonial.ativo || 0)
      - Number(diagnostico.equacaoPatrimonial.passivo || 0)
      - Number(diagnostico.equacaoPatrimonial.patrimonioLiquido || 0)
      - Number(diagnostico.equacaoPatrimonial.resultado || 0)
    ) * 100) / 100;
    return { ...diagnostico, ...avaliarGatesMensais(diagnostico) };
  }

  async function diagnosticarEPersistir(empresaId, competencia) {
    const resultado = await diagnosticar(empresaId, competencia);
    const ano = Number(resultado.competencia.slice(0, 4));
    const mes = Number(resultado.competencia.slice(4, 6));
    const periodo = await banco.query(
      `INSERT INTO periodo_contabil (empresa_id, ano, mes, status)
       VALUES ($1, $2, $3, 'aberto')
       ON CONFLICT (empresa_id, ano, mes) DO UPDATE SET ano = EXCLUDED.ano
       RETURNING id`,
      [resultado.empresaId, ano, mes],
    );
    for (const gate of resultado.gates) {
      await banco.query(
        `INSERT INTO contabil_fechamento_check
          (empresa_id, periodo_id, codigo, descricao, severidade, status,
           evidencia, verificado_em)
         VALUES ($1, $2, $3, $4, $5, $6, $7::jsonb, NOW())
         ON CONFLICT (periodo_id, codigo) DO UPDATE SET
           descricao = EXCLUDED.descricao,
           severidade = EXCLUDED.severidade,
           status = EXCLUDED.status,
           evidencia = EXCLUDED.evidencia,
           verificado_em = NOW()`,
        [
          resultado.empresaId,
          periodo.rows[0].id,
          gate.codigo,
          gate.detalhe,
          gate.bloqueante ? 'bloqueio' : 'aviso',
          gate.ok ? 'aprovado' : 'reprovado',
          JSON.stringify(gate),
        ],
      );
    }
    return resultado;
  }

  return { diagnosticar, diagnosticarEPersistir };
}

const service = criarDiagnosticoMensalService();

module.exports = {
  ...service,
  criarDiagnosticoMensalService,
  exigirCompetencia,
};
