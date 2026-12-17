/**
 * Treinamentos IA por lei: inventário salvo com nome/versão, um marcado como padrão no chat.
 * Executar: node migrations/018_leis_imobiliarias_treinamentos.js
 */
require('dotenv').config({ path: require('path').join(__dirname, '..', '..', '.env') });
const { poolReferencia: pool } = require('../../config/database');

const SQL = `
CREATE TABLE IF NOT EXISTS leis_imobiliarias_treinamentos (
  id SERIAL PRIMARY KEY,
  lei_id INTEGER NOT NULL REFERENCES leis_imobiliarias(id) ON DELETE CASCADE,
  nome TEXT NOT NULL,
  texto_estudo TEXT NOT NULL,
  meta JSONB NOT NULL DEFAULT '{}'::jsonb,
  is_padrao_chat BOOLEAN NOT NULL DEFAULT false,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_treinamentos_lei_created
  ON leis_imobiliarias_treinamentos(lei_id, created_at DESC);

CREATE UNIQUE INDEX IF NOT EXISTS uk_lei_treinamento_padrao_chat
  ON leis_imobiliarias_treinamentos(lei_id)
  WHERE is_padrao_chat = true;
`;

async function migrarMapaLegado() {
  const r = await pool.query(`
    INSERT INTO leis_imobiliarias_treinamentos (lei_id, nome, texto_estudo, meta, is_padrao_chat)
    SELECT
      l.id,
      l.tipo || ' ' || l.numero || '/' || l.ano || ' — legado (importado)',
      l.mapa_estudo_texto,
      COALESCE(l.mapa_estudo_meta, '{}'::jsonb) || jsonb_build_object('importado_de_mapa_estudo', true),
      true
    FROM leis_imobiliarias l
    WHERE l.mapa_estudo_texto IS NOT NULL
      AND TRIM(l.mapa_estudo_texto) <> ''
      AND NOT EXISTS (
        SELECT 1 FROM leis_imobiliarias_treinamentos t WHERE t.lei_id = l.id
      )
  `);
  return r.rowCount || 0;
}

async function run() {
  try {
    await pool.query(SQL);
    const n = await migrarMapaLegado();
    console.log('Tabela leis_imobiliarias_treinamentos OK.');
    if (n > 0) console.log(`Importados ${n} treinamento(s) a partir de mapa_estudo_texto legado.`);
  } catch (err) {
    console.error('Erro migration 018:', err.message);
    process.exit(1);
  } finally {
    await pool.end();
  }
}

run();
