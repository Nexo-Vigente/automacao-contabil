/**
 * API Key do Cofre SIEG do escritório (1 linha por tenant).
 *
 * A chave é gerada pelo próprio escritório em app.sieg.com > Minha Conta >
 * Integrações API SIEG (precisa ser usuário administrador) e colada aqui.
 *
 * REGRA: a chave é WRITE-ONLY. Nunca sai deste módulo em direção ao front —
 * `getStatus` devolve só os 4 últimos caracteres. Quem precisa da chave crua é
 * o sieg-client, que roda no backend.
 */
const { pool } = require('../../config/database');
const { encryptSensitiveFields, decryptSensitiveFields } = require('../../utils/encryptFields');

const NIVEIS = ['read', 'write', 'fullAccess'];

async function lerLinha() {
  const r = await pool.query('SELECT * FROM sieg_config WHERE id = 1');
  return r.rows[0] || null;
}

/** Chave em claro — uso interno do backend. `null` quando não configurada. */
async function getApiKey() {
  const row = await lerLinha();
  if (!row || !row.ativo || !row.api_key) return null;
  const dec = decryptSensitiveFields('sieg_config', { api_key: row.api_key });
  return dec.api_key || null;
}

/** O que o front pode ver. Nunca inclui a chave. */
async function getStatus() {
  const row = await lerLinha();
  if (!row || !row.api_key) {
    return { configurado: false, ativo: false };
  }
  const expiraEm = row.expira_em ? new Date(row.expira_em) : null;
  const diasParaExpirar = expiraEm
    ? Math.ceil((expiraEm.getTime() - Date.now()) / 86400000)
    : null;
  return {
    configurado: true,
    ativo: !!row.ativo,
    mascara: `••••••••${row.api_key_ultimos4 || ''}`,
    nivelAcesso: row.nivel_acesso || null,
    expiraEm: row.expira_em || null,
    diasParaExpirar,
    // Avisa antes de morrer: a chave expira sem qualquer aviso da SIEG.
    expirando: diasParaExpirar != null && diasParaExpirar <= 30,
    expirada: diasParaExpirar != null && diasParaExpirar < 0,
    ultimaValidacao: row.ultima_validacao || null,
    ultimoErro: row.ultimo_erro || null,
  };
}

async function salvar({ apiKey, nivelAcesso = null, expiraEm = null }) {
  const chave = String(apiKey || '').trim();
  if (!chave) { const e = new Error('Informe a chave da API SIEG.'); e.status = 400; throw e; }
  if (nivelAcesso && !NIVEIS.includes(nivelAcesso)) {
    const e = new Error('Nível de acesso inválido.'); e.status = 400; throw e;
  }

  const enc = encryptSensitiveFields('sieg_config', { api_key: chave });
  await pool.query(
    `INSERT INTO sieg_config (id, api_key, api_key_ultimos4, nivel_acesso, expira_em, ativo, ultimo_erro, atualizado_em)
     VALUES (1, $1, $2, $3, $4, TRUE, NULL, NOW())
     ON CONFLICT (id) DO UPDATE SET
       api_key = EXCLUDED.api_key,
       api_key_ultimos4 = EXCLUDED.api_key_ultimos4,
       nivel_acesso = EXCLUDED.nivel_acesso,
       expira_em = EXCLUDED.expira_em,
       ativo = TRUE,
       ultimo_erro = NULL,
       atualizado_em = NOW()`,
    [enc.api_key, chave.slice(-4), nivelAcesso, expiraEm || null],
  );
  return getStatus();
}

async function remover() {
  await pool.query(
    `UPDATE sieg_config
        SET api_key = NULL, api_key_ultimos4 = NULL, ativo = FALSE,
            ultima_validacao = NULL, ultimo_erro = NULL, atualizado_em = NOW()
      WHERE id = 1`,
  );
  return getStatus();
}

async function registrarValidacao({ ok, erro = null }) {
  await pool.query(
    `UPDATE sieg_config
        SET ultima_validacao = CASE WHEN $1 THEN NOW() ELSE ultima_validacao END,
            ultimo_erro = $2, atualizado_em = NOW()
      WHERE id = 1`,
    [!!ok, ok ? null : String(erro || '').slice(0, 500)],
  );
}

module.exports = { getApiKey, getStatus, salvar, remover, registrarValidacao, NIVEIS };
