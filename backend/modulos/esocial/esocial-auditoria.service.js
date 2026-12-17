/**
 * Auditoria append-only e-Social — registra TODA interação (envio, resposta, erro interno).
 */
const { pool } = require('../../config/database');

const JSONB_COLS = new Set(['payload', 'erros', 'ocorrencias']);

function criarContexto({
  empresaId,
  socioId,
  competencia,
  passoId,
  fase,
  ambiente,
  modoOperacao,
  userId,
  eventoId,
}) {
  return {
    empresaId,
    socioId: socioId ?? null,
    competencia: competencia ?? null,
    passoId: passoId ?? null,
    fase: fase ?? null,
    ambiente: ambiente ?? null,
    modoOperacao: modoOperacao ?? null,
    userId: userId ?? null,
    eventoId: eventoId ?? null,
  };
}

/**
 * Insere linha de auditoria. Nunca lança — falha silenciosa com console.error.
 */
async function registrar(ctx, acao, dados = {}) {
  if (!ctx?.empresaId || !acao) return null;
  try {
    const audit = dados.audit || {};
    const res = await pool.query(
      `INSERT INTO esocial_transmissao_log (
        empresa_id, socio_id, evento_id, competencia, passo_id, acao, fase, ambiente,
        modo_operacao, mock, http_status, cd_resposta, desc_resposta, protocolo, nr_recibo,
        url, soap_request, soap_response, payload, erros, ocorrencias, duracao_ms, usuario_id
      ) VALUES (
        $1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19::jsonb,$20::jsonb,$21::jsonb,$22,$23
      ) RETURNING id, criado_em`,
      [
        ctx.empresaId,
        ctx.socioId,
        dados.eventoId ?? ctx.eventoId ?? null,
        ctx.competencia,
        ctx.passoId,
        acao,
        ctx.fase,
        ctx.ambiente,
        ctx.modoOperacao,
        !!dados.mock,
        audit.httpStatus ?? dados.httpStatus ?? null,
        dados.cdResposta ?? dados.cd_resposta ?? null,
        dados.descResposta ?? dados.desc_resposta ?? null,
        dados.protocolo ?? dados.protocoloEnvio ?? null,
        dados.nrRecibo ?? dados.nr_recibo ?? null,
        audit.url ?? dados.url ?? null,
        audit.soapRequest ?? dados.soapRequest ?? null,
        audit.soapResponse ?? dados.soapResponse ?? null,
        JSON.stringify(dados.payload ?? {}),
        JSON.stringify(dados.erros ?? []),
        JSON.stringify(dados.ocorrencias ?? []),
        audit.duracaoMs ?? dados.duracaoMs ?? null,
        ctx.userId,
      ]
    );
    return res.rows[0];
  } catch (err) {
    console.error('[ESOCIAL_AUDITORIA]', acao, err.message);
    return null;
  }
}

async function listarPorSocio(socioId, { limit = 100, passoId } = {}) {
  const params = [socioId, limit];
  let filtro = '';
  if (passoId) {
    filtro = ' AND passo_id = $3';
    params.push(passoId);
  }
  const res = await pool.query(
    `SELECT id, passo_id, acao, ambiente, modo_operacao, mock, http_status, cd_resposta,
            desc_resposta, protocolo, nr_recibo, erros, ocorrencias, duracao_ms, criado_em
     FROM esocial_transmissao_log
     WHERE socio_id = $1${filtro}
     ORDER BY criado_em DESC
     LIMIT $2`,
    params
  );
  return res.rows;
}

async function listarResumoUi(socioId, limit = 40) {
  const rows = await listarPorSocio(socioId, { limit });
  return rows.map((row) => {
    const erros = Array.isArray(row.erros) ? row.erros : [];
    let resultado = 'info';
    if (row.acao === 'erro_interno' || (row.cd_resposta && row.cd_resposta >= 401)) resultado = 'erro';
    else if (row.cd_resposta === 201 || row.nr_recibo) resultado = 'ok';
    else if (row.cd_resposta === 101 || row.protocolo) resultado = 'aguardando';

    const msg = erros[0]?.msg
      || row.desc_resposta
      || (row.acao === 'passo_iniciado' ? `Início: ${row.passo_id}` : row.acao);

    return {
      id: row.id,
      passoId: row.passo_id,
      acao: row.acao,
      quando: row.criado_em,
      cdResposta: row.cd_resposta,
      protocolo: row.protocolo,
      nrRecibo: row.nr_recibo,
      mensagem: msg,
      resultado,
      mock: row.mock,
      duracaoMs: row.duracao_ms,
    };
  });
}

async function buscarDetalhe(logId, socioId, userId) {
  const res = await pool.query(
    `SELECT l.*
     FROM esocial_transmissao_log l
     WHERE l.id = $1 AND l.socio_id = $2`,
    [logId, socioId]
  );
  return res.rows[0] || null;
}

module.exports = {
  criarContexto,
  registrar,
  listarPorSocio,
  listarResumoUi,
  buscarDetalhe,
  JSONB_COLS,
};
