/**
 * Tenant demonstrativo: marca o banco isolado e vincula-o ao escritório que
 * pode abri-lo. A flag é a fronteira de segurança; nome/CNPJ nunca decidem.
 */
module.exports = {
  id: 'central-015-tenant-demo',
  async aplicar(client) {
    await client.query(`
      ALTER TABLE escritorios
        ADD COLUMN IF NOT EXISTS ambiente_tipo VARCHAR(16) NOT NULL DEFAULT 'operacional',
        ADD COLUMN IF NOT EXISTS demo_owner_escritorio_id INTEGER REFERENCES escritorios(id) ON DELETE SET NULL,
        ADD COLUMN IF NOT EXISTS demo_seed_version VARCHAR(32)
    `);
    await client.query(`
      ALTER TABLE escritorios DROP CONSTRAINT IF EXISTS escritorios_ambiente_tipo_check
    `);
    await client.query(`
      ALTER TABLE escritorios ADD CONSTRAINT escritorios_ambiente_tipo_check
        CHECK (ambiente_tipo IN ('operacional', 'demo'))
    `);
    await client.query(`
      CREATE UNIQUE INDEX IF NOT EXISTS idx_escritorios_demo_owner
        ON escritorios (demo_owner_escritorio_id)
        WHERE ambiente_tipo = 'demo' AND demo_owner_escritorio_id IS NOT NULL
    `);
  },
};
