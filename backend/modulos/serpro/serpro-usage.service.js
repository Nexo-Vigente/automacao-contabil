/**
 * Consumo Serpro (Integra Contador): registro por chamada + resumo.
 * O custo é ESTIMATIVA (tabela de referência, Faixa 1 = teto); o valor real
 * vem da fatura do Serpro. Útil para o contador acompanhar/controlar o gasto.
 */
const { pool } = require('../../config/database');
const { encrypt, decrypt } = require('../../utils/encryption');
const { getStore } = require('../../utils/serproRequestContext');

// Preço de referência por método (Faixa 1 — teto). Apoiar/Monitorar não cobram.
const CUSTO_REF = {
  Consultar: 0.24,
  Emitir: 0.32,
  Declarar: 0.40,
  Apoiar: 0,
  Monitorar: 0,
};

// FAQ oficial do Integra Contador: apenas retornos 200, 202 e 403 são cobrados.
// Apoiar/Monitorar continuam gratuitos independentemente do status.
const STATUS_FATURAVEIS = new Set([200, 202, 403]);

function custoEstimado(metodo) {
  return CUSTO_REF[metodo] != null ? CUSTO_REF[metodo] : 0;
}

function statusFaturavel(httpStatus) {
  return STATUS_FATURAVEIS.has(Number(httpStatus));
}

function custoEstimadoDaResposta(metodo, httpStatus, ambiente = 'producao') {
  if (ambiente !== 'producao' || !statusFaturavel(httpStatus)) return 0;
  return custoEstimado(metodo);
}

/**
 * Acumula custo da chamada na requisição HTTP atual (AsyncLocalStorage).
 * Síncrono — o toast do front lê isso nos headers ao final do `res.json`.
 */
function acumularGastoNaRequisicao({ metodo, httpStatus, ambiente = 'producao' } = {}) {
  const store = getStore();
  if (!store) return;
  const amb = ambiente || 'producao';
  const custo = custoEstimadoDaResposta(metodo, httpStatus, amb);
  if (!store.gastoReq) {
    store.gastoReq = { custo: 0, chamadas: 0, porMetodo: {} };
  }
  store.gastoReq.chamadas += 1;
  store.gastoReq.custo += custo;
  const m = String(metodo || '—');
  store.gastoReq.porMetodo[m] = (store.gastoReq.porMetodo[m] || 0) + 1;
}

/**
 * Registra 1 chamada ao Serpro.
 * Best-effort: NUNCA lança — não pode quebrar a chamada real.
 */
async function recordSerproUsage({
  userId,
  cnpj,
  metodo,
  servico,
  httpStatus,
  sincronizacao = false,
  origem = null,
  sucesso = null,
  erro = null,
  requestPedido = null,
  resposta = null,
  ambiente = 'producao',
}) {
  const amb = ambiente || 'producao';
  const custo = custoEstimadoDaResposta(metodo, httpStatus, amb);
  // Toast / headers da requisição — síncrono, antes do INSERT.
  acumularGastoNaRequisicao({ metodo, httpStatus, ambiente: amb });
  try {
    await pool.query(
      `INSERT INTO serpro_consumo_events
         (user_id, cnpj, metodo, servico, custo_estimado, sincronizacao, http_status,
          sucesso, erro, request_pedido, resposta, origem, ambiente)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13)`,
      [
        userId || null,
        cnpj ? String(cnpj).replace(/\D/g, '').slice(0, 14) : null,
        String(metodo || '').slice(0, 16),
        servico ? String(servico).slice(0, 96) : null,
        custo,
        !!sincronizacao,
        httpStatus || null,
        typeof sucesso === 'boolean' ? sucesso : null,
        erro ? encrypt(String(erro).slice(0, 4000)) : null,
        requestPedido != null ? encrypt(JSON.stringify(requestPedido)) : null,
        resposta != null ? encrypt(JSON.stringify(resposta)) : null,
        origem ? String(origem).slice(0, 120) : null,
        amb,
      ]
    );
    return true;
  } catch (e) {
    return false; // silencioso de propósito (auditoria nunca quebra a chamada)
  }
}

/**
 * Guard de procuração e-CAC. Olha a ÚLTIMA chamada Serpro (metodo Consultar) deste
 * CNPJ: se falhou com HTTP 403, o Serpro negou por falta de procuração — não vale
 * repetir a consulta paga, que vai falhar de novo. Um sync bem-sucedido depois vira
 * o evento mais recente e zera o bloqueio automaticamente.
 * Best-effort: em qualquer erro, NÃO bloqueia (retorna { bloqueada: false }).
 */
async function statusProcuracao(cnpj) {
  const digits = String(cnpj || '').replace(/\D/g, '').slice(0, 14);
  if (digits.length !== 14) return { bloqueada: false };
  try {
    const r = await pool.query(
      `SELECT http_status, servico, criado_em
         FROM serpro_consumo_events
        WHERE cnpj = $1 AND metodo = 'Consultar'
        ORDER BY criado_em DESC
        LIMIT 1`,
      [digits]
    );
    const ev = r.rows[0];
    if (!ev) return { bloqueada: false };
    return {
      bloqueada: Number(ev.http_status) === 403,
      httpStatus: ev.http_status || null,
      servico: ev.servico || null,
      ultimoEm: ev.criado_em || null,
    };
  } catch {
    return { bloqueada: false };
  }
}

/**
 * Resumo de consumo (totais + quebra por serviço), filtrável por usuário/período.
 */
async function getResumoConsumo({ userId = null, desde = null, ate = null } = {}) {
  const cond = [];
  const params = [];
  if (userId) {
    params.push(userId);
    cond.push(`user_id = $${params.length}`);
  }
  if (desde) {
    params.push(desde);
    cond.push(`criado_em >= $${params.length}`);
  }
  if (ate) {
    params.push(ate);
    cond.push(`criado_em <= $${params.length}`);
  }
  const where = cond.length ? `WHERE ${cond.join(' AND ')}` : '';

  const totais = await pool.query(
    `SELECT COUNT(*)::int AS chamadas,
            COALESCE(SUM(CASE
              WHEN ambiente = 'producao' AND http_status IN (200, 202, 403)
                THEN custo_estimado
              ELSE 0
            END), 0)::numeric AS custo_estimado
       FROM serpro_consumo_events ${where}`,
    params
  );
  const porServico = await pool.query(
    `SELECT metodo, servico,
            COUNT(*)::int AS chamadas,
            COALESCE(SUM(CASE
              WHEN ambiente = 'producao' AND http_status IN (200, 202, 403)
                THEN custo_estimado
              ELSE 0
            END), 0)::numeric AS custo_estimado
       FROM serpro_consumo_events ${where}
       GROUP BY metodo, servico
       ORDER BY COUNT(*) DESC`,
    params
  );

  return {
    chamadas: totais.rows[0].chamadas,
    custoEstimado: parseFloat(totais.rows[0].custo_estimado) || 0,
    porServico: porServico.rows.map((r) => ({
      metodo: r.metodo,
      servico: r.servico,
      chamadas: r.chamadas,
      custoEstimado: parseFloat(r.custo_estimado) || 0,
    })),
  };
}

module.exports = {
  recordSerproUsage,
  acumularGastoNaRequisicao,
  getResumoConsumo,
  statusProcuracao,
  custoEstimado,
  custoEstimadoDaResposta,
  statusFaturavel,
  CUSTO_REF,
  STATUS_FATURAVEIS,
};
