const { pool } = require('../config/database');
const { assertEmpresaExiste } = require('../utils/carteiraEscritorio');
const MODULOS_SENSIVEIS = ['simples', 'lucro', 'mei', 'esocial', 'notas', 'situacao', 'caixa-postal'];
async function listar(empresaId) {
  await assertEmpresaExiste(empresaId);
  const { rows } = await pool.query('SELECT modulo, status FROM empresa_modulos_implementacao WHERE empresa_id=$1', [empresaId]);
  const gravados = Object.fromEntries(rows.map((row) => [row.modulo, row.status]));
  // Sem registro = liberado. Só fica travado o módulo que alguém marcou de propósito.
  return Object.fromEntries(MODULOS_SENSIVEIS.map((modulo) => [modulo, gravados[modulo] || 'ATIVO']));
}
async function estaAtivo(empresaId, modulo) {
  if (!MODULOS_SENSIVEIS.includes(modulo)) return true;
  const { rows } = await pool.query('SELECT status FROM empresa_modulos_implementacao WHERE empresa_id=$1 AND modulo=$2', [empresaId, modulo]);
  return !rows[0] || rows[0].status === 'ATIVO';
}
async function empresaIdDoSocio(socioId) {
  const { rows } = await pool.query('SELECT empresa_id FROM empresa_socios WHERE id=$1 LIMIT 1', [socioId]);
  return rows[0]?.empresa_id || null;
}
module.exports = { listar, estaAtivo, empresaIdDoSocio, MODULOS_SENSIVEIS };
