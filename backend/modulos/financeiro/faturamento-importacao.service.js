/**
 * Confirmação de importação de faturamento por competência.
 * Apuração LP só pode rodar após import confirmado (mesmo zerado).
 */
const { pool } = require('../../config/database');
const { resolveUserIdParaNota } = require('./faturamento-user-fk');

function onlyDigits(v) {
  return String(v || '').replace(/\D/g, '');
}

function competenciaFromHeader(header) {
  if (!header?.dataInicio) return null;
  const d = String(header.dataInicio);
  const m = d.match(/^(\d{4})-(\d{2})/);
  if (!m) return null;
  return `${m[1]}${m[2]}`;
}

async function totaisNotasCompetencia(empresaId, competencia, db = pool) {
  const r = await db.query(
    `SELECT
       COUNT(*) FILTER (WHERE situacao = 'ativa' AND COALESCE(apenas_contabil, false) = false)::int AS qtd,
       COALESCE(SUM(COALESCE(valor_receita, valor_servico)) FILTER (
         WHERE situacao = 'ativa' AND COALESCE(apenas_contabil, false) = false
       ), 0)::numeric AS total,
       COALESCE(SUM(valor_iss) FILTER (
         WHERE situacao = 'ativa' AND COALESCE(apenas_contabil, false) = false
       ), 0)::numeric AS total_iss
     FROM empresa_faturamento_notas
     WHERE empresa_id = $1 AND competencia = $2
       AND COALESCE(impacta_faturamento, COALESCE(sentido, 'emitida') = 'emitida') = true`,
    [empresaId, competencia]
  );
  const row = r.rows[0] || {};
  return {
    qtd: row.qtd || 0,
    total: Number(row.total) || 0,
    totalIss: Number(row.total_iss) || 0,
  };
}

async function buscarImportacao(empresaId, competencia) {
  const r = await pool.query(
    `SELECT * FROM empresa_faturamento_importacao
     WHERE empresa_id = $1 AND competencia = $2`,
    [empresaId, competencia]
  );
  return r.rows[0] || null;
}

async function importacaoConfirmada(empresaId, competencia) {
  const row = await buscarImportacao(empresaId, competencia);
  return !!row && !row.metadados?.parcial;
}

async function assertImportacaoConfirmada(empresaId, competencia) {
  const row = await buscarImportacao(empresaId, competencia);
  if (row?.metadados?.parcial) {
    const err = new Error('A importação desta competência ainda está parcial. Confira a revisão de XML no Faturamento.');
    err.status = 400;
    err.code = 'FATURAMENTO_IMPORTACAO_PARCIAL';
    throw err;
  }
  if (!row) {
    const err = new Error(
      `Faturamento de ${competencia.slice(4, 6)}/${competencia.slice(0, 4)} não importado. `
      + 'Importe o arquivo da prefeitura (mesmo zerado) na aba Faturamento antes de apurar.',
    );
    err.status = 400;
    err.code = 'FATURAMENTO_NAO_IMPORTADO';
    throw err;
  }
  return row;
}

async function conferirImportacaoComNotas(empresaId, competencia) {
  const imp = await buscarImportacao(empresaId, competencia);
  if (!imp) return { ok: false, motivo: 'Importação não confirmada.' };
  const notas = await totaisNotasCompetencia(empresaId, competencia);
  const qtdImp = imp.qtd_notas || 0;
  const totalImp = Number(imp.total_servico) || 0;
  if (qtdImp !== notas.qtd) {
    return {
      ok: false,
      motivo: `Quantidade diverge: importação=${qtdImp}, notas no banco=${notas.qtd}.`,
      tipo: 'quantidade',
      importado: qtdImp,
      atual: notas.qtd,
    };
  }
  if (Math.abs(totalImp - notas.total) > 0.02) {
    return {
      ok: false,
      motivo: `Total diverge: importação=R$ ${totalImp.toFixed(2)}, notas=R$ ${notas.total.toFixed(2)}.`,
      tipo: 'total',
      importado: totalImp,
      atual: notas.total,
    };
  }
  if (imp.trailer_quantidade != null && imp.trailer_quantidade !== qtdImp) {
    return {
      ok: false,
      motivo: `Trailer do arquivo (${imp.trailer_quantidade}) não confere com as notas importadas (${qtdImp}).`,
      tipo: 'trailer',
      importado: imp.trailer_quantidade,
      atual: qtdImp,
    };
  }
  return { ok: true, importacao: imp, notas };
}

async function registrarImportacao({
  userId,
  empresaId,
  competencia,
  cnpj,
  origem,
  qtdNotas = 0,
  totalServico = 0,
  totalIss = null,
  nomeArquivo = null,
  header = null,
  trailer = null,
  metadados = {},
}, db = pool) {
  const comp = String(competencia || '').replace(/\D/g, '').slice(0, 6);
  const cnpjVal = onlyDigits(cnpj).slice(0, 14);
  if (comp.length !== 6 || !cnpjVal) {
    const err = new Error('Competência ou CNPJ inválido para registrar importação.');
    err.status = 400;
    throw err;
  }

  const r = await db.query(
    `INSERT INTO empresa_faturamento_importacao (
       empresa_id, user_id, competencia, cnpj_validado, origem,
       qtd_notas, total_servico, total_iss, nome_arquivo,
       trailer_quantidade, trailer_valor, header_data_inicio, header_data_fim, metadados
     ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14::jsonb)
     ON CONFLICT (empresa_id, competencia)
     DO UPDATE SET
       user_id = EXCLUDED.user_id,
       cnpj_validado = EXCLUDED.cnpj_validado,
       origem = EXCLUDED.origem,
       qtd_notas = EXCLUDED.qtd_notas,
       total_servico = EXCLUDED.total_servico,
       total_iss = EXCLUDED.total_iss,
       nome_arquivo = EXCLUDED.nome_arquivo,
       trailer_quantidade = EXCLUDED.trailer_quantidade,
       trailer_valor = EXCLUDED.trailer_valor,
       header_data_inicio = EXCLUDED.header_data_inicio,
       header_data_fim = EXCLUDED.header_data_fim,
       metadados = EXCLUDED.metadados,
       confirmado_em = NOW()
     RETURNING *`,
    [
      empresaId,
      await resolveUserIdParaNota(userId, db),
      comp,
      cnpjVal,
      origem,
      qtdNotas,
      totalServico,
      totalIss,
      nomeArquivo,
      trailer?.quantidade ?? null,
      trailer?.valorServicos ?? null,
      header?.dataInicio ?? null,
      header?.dataFim ?? null,
      JSON.stringify(metadados || {}),
    ]
  );
  return r.rows[0];
}

/** Após salvar notas, registra/atualiza importação por competência afetada. */
async function registrarImportacoesDasNotas(userId, empresaId, cnpj, notas, meta = {}, db = pool) {
  const comps = [...new Set((notas || []).map((n) => n.competencia).filter((c) => c?.length === 6))];
  const out = [];
  for (const comp of comps) {
    const t = await totaisNotasCompetencia(empresaId, comp, db);
    const row = await registrarImportacao({
      userId,
      empresaId,
      competencia: comp,
      cnpj,
      origem: meta.origem || 'xml_batch',
      qtdNotas: t.qtd,
      totalServico: t.total,
      totalIss: t.totalIss,
      nomeArquivo: meta.nomeArquivo || null,
      header: meta.header || null,
      trailer: meta.trailer || null,
      metadados: {
        ...meta,
        ...(meta.competenciasParciais ? { parcial: meta.competenciasParciais.includes(comp) } : {}),
        conferidoEm: new Date().toISOString(),
      },
    }, db);
    out.push(row);
  }
  return out;
}

/** Importação zerada (TXT SP header+trailer sem notas). */
async function registrarImportacaoZerada(userId, empresaId, cnpj, payload = {}) {
  const { header, trailer, nomeArquivo, competencia: compArg } = payload;
  const competencia = compArg || competenciaFromHeader(header);
  if (!competencia) {
    const err = new Error('Não foi possível identificar a competência do arquivo.');
    err.status = 400;
    throw err;
  }
  const cnpjEmp = onlyDigits(cnpj).slice(0, 14);
  if (trailer && trailer.quantidade > 0) {
    const err = new Error('Arquivo indica notas no trailer — use importação normal.');
    err.status = 400;
    throw err;
  }
  return registrarImportacao({
    userId,
    empresaId,
    competencia,
    cnpj: cnpjEmp,
    origem: 'sp_txt_zerado',
    qtdNotas: 0,
    totalServico: 0,
    totalIss: 0,
    nomeArquivo,
    header,
    trailer,
    metadados: { zerado: true },
  });
}

module.exports = {
  buscarImportacao,
  importacaoConfirmada,
  assertImportacaoConfirmada,
  conferirImportacaoComNotas,
  registrarImportacao,
  registrarImportacoesDasNotas,
  registrarImportacaoZerada,
  totaisNotasCompetencia,
  competenciaFromHeader,
};
