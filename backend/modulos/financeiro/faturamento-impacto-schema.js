'use strict';

/**
 * Coluna documental que distingue direção (emitida/tomada) do efeito na receita.
 * NULL preserva o legado: emitida impacta, tomada não impacta.
 */
async function aplicar(pool) {
  await pool.query(`
    ALTER TABLE empresa_faturamento_notas
      ADD COLUMN IF NOT EXISTS impacta_faturamento BOOLEAN;

    COMMENT ON COLUMN empresa_faturamento_notas.impacta_faturamento IS
      'Override documental do efeito na receita. NULL usa a regra legado: emitida=true, tomada=false.';
  `);
}

module.exports = { aplicar };
