'use strict';
const { pool } = require('../../../config/database');
const { decryptFaturamentoRows } = require('../../../utils/encryptFields');

async function carregarNotasProjecao(empresaId, competencias) {
  const comps = [...new Set((competencias || []).map(String).filter((c) => /^\d{6}$/.test(c)))];
  if (!comps.length) return [];
  const r = await pool.query(`SELECT id, competencia, origem, valor_servico, valor_receita,
      codigo_servico, descricao_servico, dados_parseados,
      impacta_faturamento
    FROM empresa_faturamento_notas WHERE empresa_id=$1 AND competencia=ANY($2::text[])
      AND situacao IS DISTINCT FROM 'cancelada' AND COALESCE(apenas_contabil,false)=false
      AND COALESCE(impacta_faturamento, COALESCE(sentido,'emitida')='emitida')=true`, [empresaId, comps]);
  const rows = decryptFaturamentoRows(r.rows || []);
  const precisaXml = rows.filter((row) => {
    const itens = row.dados_parseados?.itens;
    return !(Array.isArray(itens) && itens.length)
      && ['nfe', 'nfce', 'sat', 'xml'].includes(String(row.origem || '').toLowerCase());
  }).map((row) => row.id);
  for (let i = 0; i < precisaXml.length; i += 500) {
    const lote = precisaXml.slice(i, i + 500);
    const xr = await pool.query('SELECT id, xml_conteudo FROM empresa_faturamento_notas WHERE empresa_id=$1 AND id=ANY($2::bigint[])', [empresaId, lote]);
    const mapa = new Map(decryptFaturamentoRows(xr.rows || []).map((x) => [x.id, x.xml_conteudo]));
    for (const row of rows) if (mapa.has(row.id)) row.xml_conteudo = mapa.get(row.id);
  }
  return rows;
}
module.exports = { carregarNotasProjecao };
