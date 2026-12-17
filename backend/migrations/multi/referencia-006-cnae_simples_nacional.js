/**
 * Migration 006: tabela CNAE x Simples Nacional.
 * Armazena, por código CNAE (subclasse), se a atividade pode optar pelo Simples Nacional
 * e em qual anexo (I a V) se enquadra. Textos descritivos, sem links.
 * Fonte: Resolução CGSN nº 140/2018 e alterações; LC 123/2006 art. 17 (impedidos).
 * Executar: node migrations/006_cnae_simples_nacional.js
 */
require('dotenv').config({ path: require('path').join(__dirname, '..', '..', '.env') });
const { poolReferencia: pool } = require('../../config/database');

const SQL = `
-- CNAE x Simples Nacional: permitido ou não e anexo (I a V). Dados em texto, sem link.
CREATE TABLE IF NOT EXISTS cnae_simples_nacional (
  id SERIAL PRIMARY KEY,
  codigo_cnae VARCHAR(10) NOT NULL UNIQUE,
  descricao_atividade TEXT NOT NULL,
  permitido_simples BOOLEAN NOT NULL DEFAULT true,
  anexo VARCHAR(4) NULL,
  nome_anexo TEXT NULL,
  tem_fator_r BOOLEAN NOT NULL DEFAULT false,
  anexo_fator_r VARCHAR(4) NULL,
  nome_anexo_fator_r TEXT NULL,
  observacoes TEXT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

COMMENT ON TABLE cnae_simples_nacional IS 'Mapeamento CNAE (subclasse) x Simples Nacional: permitido, anexo (I a V) e Fator R. Textos oficiais, sem links. Fonte: Res. CGSN 140/2018, LC 123/2006.';
COMMENT ON COLUMN cnae_simples_nacional.codigo_cnae IS 'Código da subclasse CNAE (ex.: 6201501).';
COMMENT ON COLUMN cnae_simples_nacional.descricao_atividade IS 'Descrição textual da atividade, conforme classificação.';
COMMENT ON COLUMN cnae_simples_nacional.permitido_simples IS 'true = pode optar pelo Simples; false = impedido (art. 17 LC 123/2006).';
COMMENT ON COLUMN cnae_simples_nacional.anexo IS 'Anexo do Simples quando Fator R < 28% (ou anexo padrão se não tem Fator R). NULL se permitido_simples = false.';
COMMENT ON COLUMN cnae_simples_nacional.nome_anexo IS 'Nome do anexo em texto (ex.: Comércio, Indústria, Serviços).';
COMMENT ON COLUMN cnae_simples_nacional.tem_fator_r IS 'Se true, o anexo varia conforme Fator R (folha/receita >= 28%).';
COMMENT ON COLUMN cnae_simples_nacional.anexo_fator_r IS 'Anexo alternativo quando Fator R >= 28%. NULL se não tem Fator R.';
COMMENT ON COLUMN cnae_simples_nacional.nome_anexo_fator_r IS 'Nome do anexo alternativo quando Fator R >= 28%.';

CREATE INDEX IF NOT EXISTS idx_cnae_simples_codigo ON cnae_simples_nacional(codigo_cnae);
CREATE INDEX IF NOT EXISTS idx_cnae_simples_anexo ON cnae_simples_nacional(anexo);
CREATE INDEX IF NOT EXISTS idx_cnae_simples_permitido ON cnae_simples_nacional(permitido_simples);
CREATE INDEX IF NOT EXISTS idx_cnae_simples_fator_r ON cnae_simples_nacional(tem_fator_r);
CREATE INDEX IF NOT EXISTS idx_cnae_simples_descricao ON cnae_simples_nacional(descricao_atividade);
`;

async function run() {
  try {
    await pool.query(SQL);
    console.log('Tabela cnae_simples_nacional criada com sucesso.');
  } catch (err) {
    console.error('Erro:', err.message);
    process.exit(1);
  } finally {
    pool.end();
  }
}

run();
