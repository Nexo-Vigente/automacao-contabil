/**
 * Migration 044: Log append-only de auditoria e-Social — cada interação com a Receita.
 * Uso: node migrations/044_esocial_auditoria.js
 */
require('dotenv').config({ path: require('path').join(__dirname, '..', '..', '.env') });
const { pool } = require('../../config/database');

const SQL = `
CREATE TABLE IF NOT EXISTS esocial_transmissao_log (
  id BIGSERIAL PRIMARY KEY,
  empresa_id INTEGER NOT NULL REFERENCES empresas(id) ON DELETE CASCADE,
  socio_id INTEGER REFERENCES empresa_socios(id) ON DELETE SET NULL,
  evento_id INTEGER REFERENCES esocial_eventos(id) ON DELETE SET NULL,
  competencia CHAR(7),
  passo_id VARCHAR(40),
  acao VARCHAR(60) NOT NULL,
  fase VARCHAR(20),
  ambiente VARCHAR(20),
  modo_operacao VARCHAR(20),
  mock BOOLEAN NOT NULL DEFAULT false,
  http_status INTEGER,
  cd_resposta INTEGER,
  desc_resposta TEXT,
  protocolo TEXT,
  nr_recibo TEXT,
  url TEXT,
  soap_request TEXT,
  soap_response TEXT,
  payload JSONB NOT NULL DEFAULT '{}'::jsonb,
  erros JSONB NOT NULL DEFAULT '[]'::jsonb,
  ocorrencias JSONB NOT NULL DEFAULT '[]'::jsonb,
  duracao_ms INTEGER,
  usuario_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
  criado_em TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_esocial_tx_log_empresa
  ON esocial_transmissao_log (empresa_id, criado_em DESC);
CREATE INDEX IF NOT EXISTS idx_esocial_tx_log_socio
  ON esocial_transmissao_log (socio_id, criado_em DESC);
CREATE INDEX IF NOT EXISTS idx_esocial_tx_log_passo
  ON esocial_transmissao_log (socio_id, passo_id, criado_em DESC);
CREATE INDEX IF NOT EXISTS idx_esocial_tx_log_evento
  ON esocial_transmissao_log (evento_id, criado_em DESC);

ALTER TABLE esocial_eventos
  ADD COLUMN IF NOT EXISTS resposta_envio TEXT,
  ADD COLUMN IF NOT EXISTS resposta_consulta TEXT,
  ADD COLUMN IF NOT EXISTS eventos_retorno JSONB NOT NULL DEFAULT '[]'::jsonb,
  ADD COLUMN IF NOT EXISTS modo_operacao VARCHAR(20),
  ADD COLUMN IF NOT EXISTS xml_lista JSONB NOT NULL DEFAULT '[]'::jsonb;

COMMENT ON TABLE esocial_transmissao_log IS
  'Auditoria append-only e-Social: cada envio, consulta, erro interno e resposta da Receita';
COMMENT ON COLUMN esocial_transmissao_log.acao IS
  'Ex: passo_iniciado, gerar_xml, assinar_xml, enviar_lote, consultar_lote, erro_interno, calcular_prolabore';
COMMENT ON COLUMN esocial_eventos.resposta_envio IS 'SOAP/XML bruto retornado no EnviarLoteEventos';
COMMENT ON COLUMN esocial_eventos.resposta_consulta IS 'SOAP/XML bruto retornado no ConsultarLoteEventos';
`;

async function run() {
  try {
    await pool.query(SQL);
    console.log('Migration 044: auditoria e-Social aplicada.');
  } catch (err) {
    console.error('Erro:', err.message);
    process.exit(1);
  } finally {
    await pool.end();
  }
}

run();
