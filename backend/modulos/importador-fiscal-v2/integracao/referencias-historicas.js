'use strict';

const { pool } = require('../../../config/database');

function chave(valor) {
  return String(valor || '').replace(/\D/g, '');
}

function chavesSemAlvoNoPacote(identidades) {
  const presentes = new Set();
  for (const documento of identidades?.documentos || []) {
    for (const valor of [documento?.identidade?.chave, ...(documento?.identidade?.chavesAlternativas || [])]) {
      const normalizada = chave(valor);
      if (normalizada) presentes.add(normalizada);
    }
  }

  const procuradas = new Set();
  for (const documento of identidades?.documentos || []) {
    for (const referencia of documento?.referencias || []) {
      if (!['devolucao', 'substituicao'].includes(referencia?.tipo)) continue;
      const normalizada = chave(referencia?.chave);
      if (normalizada && !presentes.has(normalizada)) procuradas.add(normalizada);
    }
  }
  return [...procuradas].sort();
}

function comprovaReceita(row) {
  if (String(row?.situacao || '').toLowerCase() === 'cancelada') return false;
  if (row?.apenas_contabil === true) return false;
  if (row?.impacta_faturamento != null) return row.impacta_faturamento === true;
  return String(row?.sentido || 'emitida').toLowerCase() === 'emitida';
}

async function carregarReferenciasHistoricas({ empresaId, identidades, db = pool } = {}) {
  const chaves = chavesSemAlvoNoPacote(identidades);
  if (!empresaId || !chaves.length) return [];
  const resultado = await db.query(
    `SELECT id, chave_acesso, competencia, numero_nfse, data_emissao,
            sentido, impacta_faturamento, apenas_contabil, situacao
       FROM empresa_faturamento_notas
      WHERE empresa_id = $1
        AND chave_acesso = ANY($2::varchar[])`,
    [empresaId, chaves],
  );
  return resultado.rows.map((row) => ({
    chave: chave(row.chave_acesso),
    notaId: row.id,
    competencia: row.competencia || null,
    numero: row.numero_nfse || null,
    dataEmissao: row.data_emissao || null,
    sentido: row.sentido || null,
    situacao: row.situacao || null,
    comprovaReceita: comprovaReceita(row),
    criterio: 'empresa_faturamento_notas_mes_anterior',
  }));
}

module.exports = { carregarReferenciasHistoricas, chavesSemAlvoNoPacote, comprovaReceita };
