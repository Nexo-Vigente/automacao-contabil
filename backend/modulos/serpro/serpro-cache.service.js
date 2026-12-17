/**
 * Cache de respostas Serpro no banco — serve dados sem nova chamada (sem cobrança).
 * Só o fluxo de "Sincronizar" deve gravar/atualizar (setCache).
 * Carregamento de tela usa getCache → custo R$ 0.
 */
const { pool } = require('../../config/database');
const { detalharPainel, normalizarDocumentosPagamentos } = require('./fiscal/pagtoweb-contrato');
const {
  encryptSensitiveFields,
  decryptSerproCachePayload,
} = require('../../utils/encryptFields');

function normCnpj(cnpj) {
  return String(cnpj || '').replace(/\D/g, '').slice(0, 14);
}

/**
 * Lê o cache. Retorna { payload, sincronizadoEm } ou null.
 */
async function getCache(cnpj, metodo, chave = '') {
  const r = await pool.query(
    `SELECT payload, sincronizado_em
       FROM serpro_cache
      WHERE cnpj = $1 AND metodo = $2 AND chave = $3`,
    [normCnpj(cnpj), String(metodo), String(chave || '')]
  );
  if (r.rowCount === 0) return null;
  let payload = decryptSerproCachePayload(r.rows[0].payload);
  if (metodo === 'das-painel') {
    const raw = await pool.query(
      `SELECT payload FROM serpro_cache WHERE cnpj = $1 AND metodo = 'raw:Consultar:PAGAMENTOS71' ORDER BY sincronizado_em DESC`,
      [normCnpj(cnpj)]
    );
    const documentos = raw.rows.flatMap((row) => {
      const cached = decryptSerproCachePayload(row.payload);
      let dados = cached?.sp?.dados;
      if (typeof dados === 'string') { try { dados = JSON.parse(dados); } catch { return []; } }
      return normalizarDocumentosPagamentos(dados);
    });
    payload = detalharPainel(payload, documentos);
  }
  return {
    payload,
    sincronizadoEm: r.rows[0].sincronizado_em,
  };
}

/**
 * Grava/atualiza o cache (upsert). Chamar apenas no fluxo de Sincronizar.
 */
async function setCache(cnpj, metodo, chave, payload) {
  const enc = encryptSensitiveFields('serpro_cache', {
    payload: JSON.stringify(payload),
  });
  await pool.query(
    `INSERT INTO serpro_cache (cnpj, metodo, chave, payload, sincronizado_em)
     VALUES ($1, $2, $3, $4, NOW())
     ON CONFLICT (cnpj, metodo, chave)
     DO UPDATE SET payload = EXCLUDED.payload, sincronizado_em = NOW()`,
    [normCnpj(cnpj), String(metodo), String(chave || ''), enc.payload]
  );
}

/**
 * Última resposta gravada de um método para o CNPJ (qualquer chave). Leitura do
 * banco — custo R$ 0. Ex.: último relatório SITFIS emitido.
 */
async function getUltimoPorMetodo(cnpj, metodo) {
  const r = await pool.query(
    `SELECT payload, sincronizado_em
       FROM serpro_cache
      WHERE cnpj = $1 AND metodo = $2
      ORDER BY sincronizado_em DESC
      LIMIT 1`,
    [normCnpj(cnpj), String(metodo)]
  );
  if (r.rowCount === 0) return null;
  return { payload: decryptSerproCachePayload(r.rows[0].payload), sincronizadoEm: r.rows[0].sincronizado_em };
}

module.exports = { getCache, setCache, getUltimoPorMetodo };
