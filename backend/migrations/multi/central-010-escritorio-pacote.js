/**
 * Coluna pacote comercial do escritório (cerebro | completo | custom).
 * Fonte explícita — não inferir CPS/UI pela ausência de módulos.
 */
module.exports = {
  id: 'central-010-escritorio-pacote',
  async aplicar(client) {
    await client.query(`
      ALTER TABLE escritorios
        ADD COLUMN IF NOT EXISTS pacote TEXT NOT NULL DEFAULT 'cerebro'
    `);
    await client.query(`
      COMMENT ON COLUMN escritorios.pacote IS
        'Pacote comercial: cerebro | completo | custom (gravado no provisionar)'
    `);
    // Backfill: quem tem módulos extras fica completo; os demais ficam cerebro
    await client.query(`
      UPDATE escritorios
      SET pacote = 'completo'
      WHERE pacote = 'cerebro'
        AND modulos IS NOT NULL
        AND (
          'simples' = ANY(modulos)
          OR 'lucro_presumido' = ANY(modulos)
          OR 'mei' = ANY(modulos)
        )
    `);
  },
};
