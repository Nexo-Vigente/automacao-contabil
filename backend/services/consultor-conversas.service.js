/**
 * Sessões do Consultor — CRUD no banco do tenant (estilo Claude Code).
 *
 * Cada conversa pertence a um user_id. Mensagens guardam passos completos (ferramentas)
 * cifrados em TEXT para o transcript e auditoria (AES-256-GCM via encryptFields.js).
 */

const {
  encryptSensitiveFields,
  decryptSensitiveFields,
  encryptConsultorPassos,
} = require('../utils/encryptFields');

function decryptConversaRow(row) {
  if (!row) return row;
  return decryptSensitiveFields('consultor_conversas', { ...row });
}

function decryptMensagemRow(row) {
  if (!row) return row;
  return decryptSensitiveFields('consultor_mensagens', { ...row });
}

function mapConversa(row) {
  const dec = decryptConversaRow(row);
  return {
    id: dec.id,
    titulo: dec.titulo,
    temResumo: Boolean(dec.resumo_contexto),
    tokensContexto: dec.tokens_contexto || 0,
    resumosContexto: dec.resumos_contexto || 0,
    criadoEm: new Date(dec.criado_em).getTime(),
    atualizadoEm: new Date(dec.atualizado_em).getTime(),
  };
}

function mapMensagemFrontend(row) {
  const dec = decryptMensagemRow(row);
  if (dec.papel === 'user') {
    return { role: 'user', texto: dec.conteudo || '' };
  }
  return {
    role: 'assistant',
    passos: dec.passos || [],
    meta: {
      tokens: (dec.tokens_in || 0) + (dec.tokens_out || 0),
      tokensEntrada: dec.tokens_in || 0,
      tokensSaida: dec.tokens_out || 0,
    },
    streaming: false,
  };
}

const COLUNAS_CONVERSA = `id, titulo, resumo_contexto, tokens_contexto,
  COALESCE(resumos_contexto, 0) AS resumos_contexto, criado_em, atualizado_em`;

async function listar(db, userId) {
  const r = await db.tenant.query(
    `SELECT ${COLUNAS_CONVERSA}
     FROM consultor_conversas
     WHERE user_id = $1 AND NOT arquivada
     ORDER BY atualizado_em DESC`,
    [userId],
  );
  return r.rows.map(mapConversa);
}

async function totalResumosUsuario(db, userId) {
  const r = await db.tenant.query(
    `SELECT COALESCE(SUM(COALESCE(resumos_contexto, 0)), 0)::int AS total
     FROM consultor_conversas
     WHERE user_id = $1 AND NOT arquivada`,
    [userId],
  );
  return r.rows[0]?.total || 0;
}

async function criar(db, userId, { id, titulo } = {}) {
  const convId = id || `c${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
  const tit = String(titulo || 'Nova conversa').trim() || 'Nova conversa';
  await db.tenant.query(
    `INSERT INTO consultor_conversas (id, user_id, titulo)
     VALUES ($1, $2, $3)
     ON CONFLICT (id) DO NOTHING`,
    [convId, userId, tit],
  );
  const r = await db.tenant.query(
    `SELECT ${COLUNAS_CONVERSA}
     FROM consultor_conversas WHERE id = $1 AND user_id = $2`,
    [convId, userId],
  );
  if (!r.rows[0]) throw new Error('Não consegui criar a conversa.');
  return mapConversa(r.rows[0]);
}

async function obter(db, userId, conversaId) {
  const r = await db.tenant.query(
    `SELECT ${COLUNAS_CONVERSA}
     FROM consultor_conversas
     WHERE id = $1 AND user_id = $2 AND NOT arquivada`,
    [conversaId, userId],
  );
  return r.rows[0] ? mapConversa(r.rows[0]) : null;
}

async function obterRaw(db, userId, conversaId) {
  const r = await db.tenant.query(
    `SELECT * FROM consultor_conversas
     WHERE id = $1 AND user_id = $2 AND NOT arquivada`,
    [conversaId, userId],
  );
  return r.rows[0] ? decryptConversaRow(r.rows[0]) : null;
}

async function listarMensagens(db, userId, conversaId) {
  const ok = await obter(db, userId, conversaId);
  if (!ok) return null;
  const r = await db.tenant.query(
    `SELECT papel, conteudo, passos, tokens_in, tokens_out, criado_em
     FROM consultor_mensagens
     WHERE conversa_id = $1 AND user_id = $2
     ORDER BY id ASC`,
    [conversaId, userId],
  );
  return r.rows.map(mapMensagemFrontend);
}

async function listarMensagensRaw(db, userId, conversaId) {
  const r = await db.tenant.query(
    `SELECT * FROM consultor_mensagens
     WHERE conversa_id = $1 AND user_id = $2
     ORDER BY id ASC`,
    [conversaId, userId],
  );
  return r.rows.map(decryptMensagemRow);
}

async function renomear(db, userId, conversaId, titulo) {
  const t = String(titulo || '').trim();
  if (!t) return false;
  const r = await db.tenant.query(
    `UPDATE consultor_conversas SET titulo = $3, atualizado_em = NOW()
     WHERE id = $1 AND user_id = $2 AND NOT arquivada`,
    [conversaId, userId, t],
  );
  return r.rowCount > 0;
}

async function apagar(db, userId, conversaId) {
  const r = await db.tenant.query(
    `UPDATE consultor_conversas SET arquivada = TRUE, atualizado_em = NOW()
     WHERE id = $1 AND user_id = $2`,
    [conversaId, userId],
  );
  return r.rowCount > 0;
}

function textoFinalPassos(passos) {
  const lista = passos || [];
  const resposta = [...lista].reverse().find((p) => p.tipo === 'resposta' || p.tipo === 'texto');
  return resposta?.markdown || '';
}

/** Grava pergunta + resposta do assistente após streaming concluir. */
async function gravarTurno(db, userId, conversaId, {
  pergunta,
  passos,
  tokensEntrada,
  tokensSaida,
  titulo,
}) {
  const conv = await obterRaw(db, userId, conversaId);
  if (!conv) throw new Error('Conversa não encontrada.');

  const encUser = encryptSensitiveFields('consultor_mensagens', {
    conteudo: String(pergunta || '').trim(),
    passos: [],
  });

  await db.tenant.query(
    `INSERT INTO consultor_mensagens (conversa_id, user_id, papel, conteudo, passos)
     VALUES ($1, $2, 'user', $3, $4)`,
    [conversaId, userId, encUser.conteudo, encUser.passos ?? encryptConsultorPassos([])],
  );

  const encAssist = encryptSensitiveFields('consultor_mensagens', {
    conteudo: textoFinalPassos(passos),
    passos: passos || [],
  });

  const passosCifrados =
    encAssist.passos ?? encryptConsultorPassos(passos || []);

  await db.tenant.query(
    `INSERT INTO consultor_mensagens
       (conversa_id, user_id, papel, conteudo, passos, tokens_in, tokens_out)
     VALUES ($1, $2, 'assistant', $3, $4, $5, $6)`,
    [
      conversaId,
      userId,
      encAssist.conteudo,
      passosCifrados,
      tokensEntrada || 0,
      tokensSaida || 0,
    ],
  );

  const tokensTurno = tokensEntrada || 0;
  const updates = ['tokens_contexto = GREATEST(COALESCE(tokens_contexto, 0), $3)', 'atualizado_em = NOW()'];
  const params = [conversaId, userId, tokensTurno];
  if (titulo) {
    updates.push(`titulo = $${params.length + 1}`);
    params.push(titulo);
  }
  await db.tenant.query(
    `UPDATE consultor_conversas SET ${updates.join(', ')}
     WHERE id = $1 AND user_id = $2`,
    params,
  );
}

async function atualizarResumo(db, userId, conversaId, resumo, tokensContexto) {
  const enc = encryptSensitiveFields('consultor_conversas', {
    resumo_contexto: resumo,
  });
  await db.tenant.query(
    `UPDATE consultor_conversas
     SET resumo_contexto = $3,
         tokens_contexto = $4,
         resumos_contexto = COALESCE(resumos_contexto, 0) + 1,
         atualizado_em = NOW()
     WHERE id = $1 AND user_id = $2`,
    [conversaId, userId, enc.resumo_contexto, tokensContexto || 0],
  );
}

async function salvarPlano(db, userId, conversaId, planoJson) {
  await db.tenant.query(
    `UPDATE consultor_conversas SET plano_json = $3, atualizado_em = NOW()
     WHERE id = $1 AND user_id = $2`,
    [conversaId, userId, JSON.stringify(planoJson)],
  );
}

async function obterPlano(db, userId, conversaId) {
  const r = await db.tenant.query(
    `SELECT plano_json FROM consultor_conversas
     WHERE id = $1 AND user_id = $2 AND NOT arquivada`,
    [conversaId, userId],
  );
  return r.rows[0]?.plano_json || null;
}

module.exports = {
  listar,
  totalResumosUsuario,
  criar,
  obter,
  obterRaw,
  listarMensagens,
  listarMensagensRaw,
  renomear,
  apagar,
  gravarTurno,
  atualizarResumo,
  textoFinalPassos,
  mapMensagemFrontend,
  decryptConversaRow,
  decryptMensagemRow,
  salvarPlano,
  obterPlano,
};
