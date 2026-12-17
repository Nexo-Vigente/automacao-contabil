/**
 * T-FAT-LOG1 — histórico de importações do Faturamento (chip "Logs").
 *
 * `fat_import_sessao`  — 1 linha por clique em Importar (ou por "sessão lógica"
 *   de pasta em blocos, correlacionada via metadados.correlationId).
 * `fat_import_arquivo` — 1 linha por arquivo processado dentro da sessão.
 *   `docs_no_arquivo` × `notas_geradas` é o par que denuncia envelope lido
 *   pela metade (ex.: lote SAT/NFS-e com N documentos dentro).
 *
 * NÃO mexe em `empresa_faturamento_importacao` (carimbo por competência,
 * UNIQUE (empresa_id, competencia) — outros fluxos dependem dela).
 *
 *   DB_NAME=plataforma_escritorio node migrations/multi/tenant-079-faturamento_import_log.js
 */
require('dotenv').config({ path: require('path').join(__dirname, '..', '..', '.env') });
const { pool } = require('../../config/database');

const SQL = `
CREATE TABLE IF NOT EXISTS fat_import_sessao (
  id SERIAL PRIMARY KEY,
  empresa_id INTEGER NOT NULL REFERENCES empresas(id) ON DELETE CASCADE,
  user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
  origem VARCHAR(24) NOT NULL,
  rotulo TEXT,
  iniciado_em TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  finalizado_em TIMESTAMPTZ,
  arquivos INTEGER NOT NULL DEFAULT 0,
  docs_lidos INTEGER NOT NULL DEFAULT 0,
  notas_salvas INTEGER NOT NULL DEFAULT 0,
  duplicadas INTEGER NOT NULL DEFAULT 0,
  fora_faturamento INTEGER NOT NULL DEFAULT 0,
  cancelamentos INTEGER NOT NULL DEFAULT 0,
  erros INTEGER NOT NULL DEFAULT 0,
  status VARCHAR(16) NOT NULL DEFAULT 'em_andamento',
  metadados JSONB NOT NULL DEFAULT '{}'::jsonb
);

CREATE INDEX IF NOT EXISTS idx_fat_import_sessao_empresa_data
  ON fat_import_sessao (empresa_id, iniciado_em DESC);

CREATE INDEX IF NOT EXISTS idx_fat_import_sessao_correlation
  ON fat_import_sessao (empresa_id, ((metadados->>'correlationId')))
  WHERE status = 'em_andamento';

CREATE TABLE IF NOT EXISTS fat_import_arquivo (
  id SERIAL PRIMARY KEY,
  sessao_id INTEGER NOT NULL REFERENCES fat_import_sessao(id) ON DELETE CASCADE,
  nome_arquivo TEXT,
  sha256 CHAR(64),
  tamanho_bytes INTEGER,
  docs_no_arquivo INTEGER,
  notas_geradas INTEGER,
  resultado VARCHAR(24) NOT NULL,
  motivo TEXT,
  nota_ids INTEGER[],
  chave_acesso VARCHAR(44),
  competencia CHAR(6),
  valor NUMERIC(15,2),
  xml_conteudo TEXT,
  criado_em TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_fat_import_arquivo_sessao
  ON fat_import_arquivo (sessao_id);

CREATE INDEX IF NOT EXISTS idx_fat_import_arquivo_sessao_resultado
  ON fat_import_arquivo (sessao_id, resultado);

COMMENT ON TABLE fat_import_sessao IS
  'T-FAT-LOG1: 1 linha por clique em Importar no Faturamento (histórico — não sobrescreve, ao contrário de empresa_faturamento_importacao).';
COMMENT ON TABLE fat_import_arquivo IS
  'T-FAT-LOG1: 1 linha por arquivo processado numa sessão de importação. xml_conteudo só é gravado quando resultado=erro (retenção — os que entraram já têm o XML na nota, ver nota_ids).';
COMMENT ON COLUMN fat_import_arquivo.docs_no_arquivo IS
  'Quantos documentos o arquivo tinha dentro (lote ou envelope). Comparar com notas_geradas: se docs_no_arquivo for maior, o envelope não foi lido por completo.';
COMMENT ON COLUMN fat_import_arquivo.notas_geradas IS
  'Quantos documentos do arquivo viraram nota salva.';
`;

async function run() {
  try {
    await pool.query(SQL);
    console.log('  ✅ tenant-079-faturamento_import_log em ' + (process.env.DB_NAME || 'DEV_TENANT'));
  } finally {
    await pool.end();
  }
}

if (require.main === module) {
  run().catch((err) => {
    console.error(err);
    process.exit(1);
  });
}

module.exports = { run };
