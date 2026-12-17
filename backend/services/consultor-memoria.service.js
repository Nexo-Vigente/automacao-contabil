/**
 * Memória do escritório — preferências persistentes por tenant.
 * Entram no system prompt do Consultor para personalizar respostas.
 */

async function listar(db) {
  const r = await db.tenant.query(
    `SELECT chave, valor, atualizado_em FROM consultor_memoria ORDER BY chave`,
  );
  return r.rows;
}

async function obter(db, chave) {
  const r = await db.tenant.query(
    `SELECT valor FROM consultor_memoria WHERE chave = $1`,
    [chave],
  );
  return r.rows[0]?.valor || null;
}

async function salvar(db, chave, valor) {
  await db.tenant.query(
    `INSERT INTO consultor_memoria (chave, valor)
     VALUES ($1, $2)
     ON CONFLICT (chave) DO UPDATE SET valor = $2, atualizado_em = NOW()`,
    [chave, valor],
  );
}

async function remover(db, chave) {
  const r = await db.tenant.query(
    `DELETE FROM consultor_memoria WHERE chave = $1`,
    [chave],
  );
  return r.rowCount > 0;
}

async function todasComoTexto(db) {
  const memorias = await listar(db);
  if (!memorias.length) return '';
  return memorias
    .map((m) => `- ${m.chave}: ${m.valor}`)
    .join('\n');
}

module.exports = { listar, obter, salvar, remover, todasComoTexto };
