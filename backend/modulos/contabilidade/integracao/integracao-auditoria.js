/**
 * Auditoria documental -> razao.
 *
 * Esta superficie e deliberadamente local/cache-only: nunca chama Serpro.
 * Documento ausente nao vira zero e cadastro isolado nao vira lancamento.
 */
const { pool } = require('../../../config/database');
const { assertEmpresa, competenciaParam, round2 } = require('../contabilidade.helpers');
const lancamentoService = require('../lancamento.service');
const { importarDas } = require('./integracao-fiscal-simples');
const { mapContas, ultimoDiaCompetencia, partidasProvisaoProlabore } = require('./integracao.helpers');
const esocialDocumentado = require('./prolabore-esocial-documentado');
const patronalDocumentado = require('./patronal-esocial-documentado');

async function sincronizarPatronal(client, userId, empresaId, comp, fonte, contas) {
  if (!fonte.documentado) return { pendente: true, motivo: fonte.motivo };
  if (fonte.valor === 0) return { estornado: await lancamentoService.removerIntegracao(client,
    empresaId, patronalDocumentado.ORIGEM, fonte.origemId, userId) };
  return lancamentoService.sincronizarIntegracao(client, {
    empresaId, userId, data: ultimoDiaCompetencia(comp),
    historico: `INSS patronal contribuintes individuais — ${comp} — S-5011 CR 113804`,
    documento: fonte.recibo, origem: patronalDocumentado.ORIGEM, origemId: fonte.origemId,
    partidas: [
      { contaId: contas.inssPatronal, debito: fonte.valor, credito: 0 },
      { contaId: contas.inssRecolher, debito: 0, credito: fonte.valor },
    ],
  });
}

const FONTES_AUDITORIA = new Set(['pgdas', 'das_guia', 'prolabore', 'parcelamentos', 'completa']);

function normalizarFonteAuditoria(fonte) {
  const valor = String(fonte || 'completa').trim().toLowerCase();
  if (!FONTES_AUDITORIA.has(valor)) {
    const err = new Error('Fonte de auditoria inválida. Use pgdas, das_guia, prolabore, parcelamentos ou completa.');
    err.status = 400;
    throw err;
  }
  return valor;
}

async function prolaboresDocumentados(empresaId, comp) {
  const compPl = `${comp.slice(0, 4)}-${comp.slice(4, 6)}`;
  const result = await pool.query(
    `SELECT pl.*, s.nome AS socio_nome,
       CASE
         WHEN pl.status = 'fechado_receita' AND NULLIF(pl.recibo, '') IS NOT NULL THEN 'recibo_prolabore'
         WHEN EXISTS (
           SELECT 1 FROM esocial_eventos ee
           WHERE ee.empresa_id = pl.empresa_id
             AND ee.socio_id = pl.socio_id
             AND ee.competencia = pl.competencia
             AND ee.status = 'sucesso_201'
             AND NULLIF(ee.nr_recibo, '') IS NOT NULL
         ) THEN 'evento_esocial'
         WHEN EXISTS (
           SELECT 1 FROM empresa_obrigacao_entrega oe
           WHERE oe.empresa_id = pl.empresa_id
             AND oe.competencia = $2
             AND oe.tipo = 'esocial'
             AND oe.feito = true
             AND COALESCE(oe.arquivos->>'semProlabore', 'false') <> 'true'
             AND COALESCE(oe.arquivos->>'isento', 'false') <> 'true'
             AND oe.arquivos->'validacao'->>'valido' = 'true'
         ) THEN 'auditoria_manual_validada'
         ELSE NULL
       END AS evidencia_tipo
     FROM empresa_prolabore_mensal pl
     JOIN empresa_socios s ON s.id = pl.socio_id
     WHERE pl.empresa_id = $1 AND pl.competencia = $3
       AND COALESCE(pl.valor, 0) > 0`,
    [empresaId, comp, compPl]
  );
  const eventos = await esocialDocumentado.buscar(pool, empresaId, comp);
  // O evento aceito é fonte do valor, mesmo quando o cadastro antigo do sócio
  // foi removido e o FK do evento ficou nulo. Nunca alterar o cadastro no status.
  const sociosDocumentados = new Set(eventos.map(row => Number(row.socio_id)));
  return [...result.rows.filter(row => !sociosDocumentados.has(Number(row.socio_id))),
    ...eventos.map(row => ({ ...row, legadosIds: result.rows.filter(pl => Number(pl.socio_id) === Number(row.socio_id)).map(pl => pl.id) }))];
}

async function importarProlaboreDocumentado(userId, empresaId, ano, mes, { dryRun = false } = {}) {
  const empresa = await assertEmpresa(userId, empresaId);
  if (!empresa) return null;
  const comp = competenciaParam(ano, mes);
  const rows = await prolaboresDocumentados(empresaId, comp);
  const elegiveis = rows.filter((row) => row.evidencia_tipo);
  const semDocumento = rows.filter((row) => !row.evidencia_tipo);
  const patronal = await patronalDocumentado.buscar(pool, empresaId, comp);
  const client = await pool.connect();
  let gerados = 0;
  let corrigidos = 0;
  let ignorados = 0;
  let estimativaEstornada = false;
  let configuradoEstornado = false;
  let resultadoPatronal;
  try {
    await client.query('BEGIN');
    await client.query('SELECT pg_advisory_xact_lock($1::integer, hashtext($2))', [empresaId, `prolabore-${comp}`]);
    const contas = await mapContas(empresaId, client);
    estimativaEstornada = elegiveis.length > 0
      ? await lancamentoService.removerIntegracao(
        client,
        empresaId,
        'prolabore_estimado',
        Number(comp),
        userId
      )
      : false;
    configuradoEstornado = elegiveis.length > 0
      ? await lancamentoService.removerIntegracao(
        client,
        empresaId,
        'prolabore_configurado',
        Number(comp),
        userId
      )
      : false;
    for (const row of elegiveis) {
      for (const id of row.legadosIds || []) {
        await lancamentoService.removerIntegracao(client, empresaId, 'prolabore', id, userId);
      }
      const valor = round2(row.valor);
      const inss = row.evidencia_tipo === 'xml_s1200_aceito' ? round2(row.inss_socio || 0) : 0;
      const sync = await lancamentoService.sincronizarIntegracao(client, {
        empresaId,
        userId,
        data: ultimoDiaCompetencia(comp),
        historico: `Pró-labore ${row.socio_nome || 'sócio'} — ${row.competencia} — fonte ${row.evidencia_tipo}`.slice(0, 500),
        documento: row.recibo || `ESOCIAL-${row.competencia}-${row.socio_id}`,
        origem: 'prolabore',
        origemId: row.id,
        partidas: partidasProvisaoProlabore(contas, valor, inss),
      });
      if (sync.criado) gerados += 1;
      else if (sync.atualizado) corrigidos += 1;
      else ignorados += 1;
    }
    resultadoPatronal = await sincronizarPatronal(client, userId, empresaId, comp, patronal, contas);
    if (resultadoPatronal.criado) gerados += 1;
    if (resultadoPatronal.atualizado) corrigidos += 1;
    await client.query(dryRun ? 'ROLLBACK' : 'COMMIT');
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
  return {
    competencia: comp,
    simulado: dryRun,
    patronal: { ...patronal, ...resultadoPatronal },
    fonte: 'prolabore',
    registros: rows.length,
    documentosValidos: elegiveis.length,
    semDocumentoConfiavel: semDocumento.length,
    valorDocumentado: elegiveis.reduce((s, row) => round2(s + Number(row.valor || 0)), 0),
    gerados,
    corrigidos,
    ignorados,
    estimativaEstornada,
    configuradoEstornado,
    motivo: !elegiveis.length
      ? 'Nenhum pró-labore com valor e evidência documental confiável nesta competência.'
      : null,
  };
}

async function lerParcelamentosValidados(userId, empresaId, ano, mes) {
  const empresa = await assertEmpresa(userId, empresaId);
  if (!empresa) return null;
  const comp = competenciaParam(ano, mes);
  const result = await pool.query(
    `SELECT p.id, p.tipo, p.descricao, p.valor_parcela,
            oe.id AS entrega_id, oe.tipo AS entrega_tipo,
            CASE
              WHEN REPLACE(
                COALESCE(oe.arquivos->'validacao'->'extraido'->>'valorParcela', ''),
                ',',
                '.'
              ) ~ '^[0-9]+([.][0-9]+)?$'
              THEN REPLACE(
                oe.arquivos->'validacao'->'extraido'->>'valorParcela',
                ',',
                '.'
              )::numeric
              ELSE NULL
            END AS valor_documento,
            oe.arquivos->'validacao'->'extraido'->>'numeroDocumento' AS numero_documento,
            oe.arquivos->'validacao'->'extraido'->>'competencia' AS competencia_documento
     FROM empresa_parcelamento p
     LEFT JOIN empresa_obrigacao_entrega oe
       ON oe.empresa_id = p.empresa_id
      AND oe.competencia = $2
      AND oe.tipo = ('parc_' || p.id::text)
      AND oe.feito = true
      AND oe.arquivos->'validacao'->>'valido' = 'true'
      AND oe.arquivos->'validacao'->'extraido'->>'debitosConferidos' = 'true'
     WHERE p.empresa_id = $1 AND p.ativo = true
       AND p.data_inicio <= (DATE_TRUNC('month', TO_DATE($2, 'YYYYMM')) + INTERVAL '1 month - 1 day')::date
       AND (p.data_fim IS NULL OR p.data_fim >= DATE_TRUNC('month', TO_DATE($2, 'YYYYMM'))::date)
     ORDER BY p.ordem, p.id`,
    [empresaId, comp]
  );
  const validos = result.rows.filter((row) => (
    row.entrega_id
    && row.competencia_documento === comp
    && Number(row.valor_documento) > 0
  ));
  return {
    competencia: comp,
    fonte: 'parcelamentos',
    cadastradosVigentes: result.rows.length,
    documentosValidos: validos.length,
    valorDocumentado: validos.reduce((s, row) => round2(s + Number(row.valor_documento || 0)), 0),
    gerados: 0,
    pendentesComposicao: validos.length,
    documentos: validos.map((row) => ({
      parcelamentoId: row.id,
      entregaId: row.entrega_id,
      tipo: row.tipo,
      descricao: row.descricao,
      valor: Number(row.valor_documento),
      numeroDocumento: row.numero_documento || null,
    })),
    motivo: validos.length
      ? 'Guia(s) validada(s) lida(s), sem escrituração automática: o documento não segrega principal, juros e multa nem identifica com segurança a obrigação original.'
      : 'Nenhuma guia de parcelamento validada com competência e valor confiáveis.',
  };
}

async function importarDasLocal(userId, empresaId, ano, mes, fonte) {
  const resultado = await importarDas(userId, empresaId, ano, mes, fonte);
  return resultado ? { fonte, somenteLocal: true, ...resultado } : null;
}

async function importarAuditoria(userId, empresaId, ano, mes, fonte = 'completa') {
  const fonteNorm = normalizarFonteAuditoria(fonte);
  if (fonteNorm === 'pgdas' || fonteNorm === 'das_guia') {
    return importarDasLocal(userId, empresaId, ano, mes, fonteNorm);
  }
  if (fonteNorm === 'prolabore') return importarProlaboreDocumentado(userId, empresaId, ano, mes);
  if (fonteNorm === 'parcelamentos') return lerParcelamentosValidados(userId, empresaId, ano, mes);

  const etapas = [{ passo: 'das', ...(await importarDasLocal(userId, empresaId, ano, mes, 'auto')) }];
  for (const item of ['prolabore', 'parcelamentos']) {
    etapas.push({ passo: item, ...(await importarAuditoria(userId, empresaId, ano, mes, item)) });
  }
  return {
    competencia: competenciaParam(ano, mes),
    fonte: 'completa',
    etapas,
    gerados: etapas.reduce((s, item) => s + Number(item.gerados || 0), 0),
    corrigidos: etapas.reduce((s, item) => s + Number(item.corrigidos || 0), 0),
    valorDocumentado: etapas.reduce((s, item) => round2(s + Number(item.valorDocumentado || item.valor || 0)), 0),
  };
}

module.exports = {
  normalizarFonteAuditoria,
  prolaboresDocumentados,
  importarProlaboreDocumentado,
  sincronizarPatronal,
  lerParcelamentosValidados,
  importarPgdasLocal: (userId, empresaId, ano, mes) => importarDasLocal(userId, empresaId, ano, mes, 'pgdas'),
  importarDasLocal,
  importarAuditoria,
};
