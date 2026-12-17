/** Modelo fiscal não é canal de ingestão. Histórico ausente permanece ausente. */
const CANAIS = Object.freeze(['xml', 'sieg', 'txt', 'csv', 'api', 'manual', 'pgdas']);
const ROTULOS = Object.freeze({ xml: 'XML', sieg: 'SIEG', txt: 'TXT', csv: 'CSV', api: 'API NFS-e', manual: 'Manual', pgdas: 'PGDAS', nao_identificada: 'Canal não registrado' });
function canalDaOrigem(origem) {
  const valor = String(origem || '').trim().toLowerCase();
  if (valor === 'pasta') return 'xml';
  if (valor === 'sp_txt') return 'txt';
  if (valor === 'sp_csv') return 'csv';
  if (valor === 'osasco_csv') return 'csv';
  return CANAIS.includes(valor) ? valor : 'nao_identificada';
}
function resolverCanal(nota) {
  const evidencia = nota?.dados_parseados?.provenienciaImportacao;
  if (evidencia?.versao === 1 && CANAIS.includes(evidencia.canal)) return evidencia.canal;
  const log = canalDaOrigem(nota?._fonte_importacao);
  if (log !== 'nao_identificada') return log;
  // Esses valores descrevem uma ingestão inequívoca; xml/nfe/sat NÃO.
  return ({ adn: 'api', manual: 'manual', pgdas: 'pgdas' })[nota?.origem] || 'nao_identificada';
}
function anexarProveniencia(parsed, canal, formato) {
  const normalizado = canalDaOrigem(canal);
  const { provenienciaImportacao: descartada, ...dados } = parsed.dados_parseados || {};
  return { ...parsed, dados_parseados: { ...dados,
    ...(normalizado === 'nao_identificada' ? {} : { provenienciaImportacao: {
      versao: 1, canal: normalizado, formato: formato || null,
    } }),
  } };
}
async function carregarCanaisDoLog(pool, empresaId, notas) {
  if (!notas.length) return notas;
  const { rows } = await pool.query(`SELECT DISTINCT ON (ids.nota_id)
      ids.nota_id, s.origem
    FROM fat_import_arquivo a JOIN fat_import_sessao s ON s.id = a.sessao_id
    CROSS JOIN LATERAL UNNEST(COALESCE(a.nota_ids, '{}'::integer[])) ids(nota_id)
    WHERE s.empresa_id = $1 AND ids.nota_id = ANY($2::integer[])
      AND a.resultado IN ('salva', 'cancelamento')
    ORDER BY ids.nota_id,
      CASE s.origem WHEN 'sieg' THEN 1 WHEN 'sp_txt' THEN 2 WHEN 'sp_csv' THEN 2 WHEN 'osasco_csv' THEN 2 WHEN 'xml' THEN 3 WHEN 'pasta' THEN 4 ELSE 9 END, a.id`,
  [empresaId, notas.map((nota) => nota.id)]);
  const fontes = new Map(rows.map((row) => [Number(row.nota_id), canalDaOrigem(row.origem)]));
  return notas.map((nota) => ({ ...nota, _fonte_importacao: fontes.get(Number(nota.id)) || 'nao_identificada' }));
}
module.exports = { CANAIS, ROTULOS, canalDaOrigem, resolverCanal, anexarProveniencia, carregarCanaisDoLog };
