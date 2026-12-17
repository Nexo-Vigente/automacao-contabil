/**
 * tenant-108 — histórico de folha baixado do eSocial.
 *
 * - esocial_historico_folha: um evento baixado (S-1200, S-5001…) por linha, com o XML cifrado.
 * - esocial_historico_folha_progresso: onde a consulta de cada sócio parou (retoma no dia seguinte).
 * - esocial_download_cota: acessos do dia por empresa (limite do eSocial: 10/dia, MOD §7.7.7).
 */
'use strict';

const SQL = `
CREATE TABLE IF NOT EXISTS esocial_historico_folha (
  id SERIAL PRIMARY KEY,
  empresa_id INTEGER NOT NULL REFERENCES empresas(id) ON DELETE CASCADE,
  socio_id INTEGER REFERENCES empresa_socios(id) ON DELETE SET NULL,
  evento_id VARCHAR(40) NOT NULL,
  tipo_evento VARCHAR(10),
  competencia CHAR(7),
  ind_apuracao SMALLINT,
  valor_remuneracao NUMERIC(14,2),
  base_inss NUMERIC(14,2),
  inss_segurado NUMERIC(14,2),
  nr_recibo VARCHAR(60),
  xml TEXT,
  baixado_em TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (empresa_id, evento_id)
);
CREATE INDEX IF NOT EXISTS idx_esocial_hist_folha_socio_comp
  ON esocial_historico_folha (empresa_id, socio_id, competencia);

CREATE TABLE IF NOT EXISTS esocial_historico_folha_progresso (
  id SERIAL PRIMARY KEY,
  empresa_id INTEGER NOT NULL REFERENCES empresas(id) ON DELETE CASCADE,
  socio_id INTEGER NOT NULL REFERENCES empresa_socios(id) ON DELETE CASCADE,
  competencia_ini CHAR(7) NOT NULL,
  competencia_fim CHAR(7) NOT NULL,
  cursor_recepcao VARCHAR(30) NOT NULL,
  fim_recepcao VARCHAR(30) NOT NULL,
  ids_pendentes JSONB NOT NULL DEFAULT '[]'::jsonb,
  status VARCHAR(20) NOT NULL DEFAULT 'pendente',
  mensagem TEXT,
  janelas_feitas INTEGER NOT NULL DEFAULT 0,
  janelas_total INTEGER NOT NULL DEFAULT 0,
  eventos_baixados INTEGER NOT NULL DEFAULT 0,
  atualizado_em TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (empresa_id, socio_id)
);

CREATE TABLE IF NOT EXISTS esocial_download_cota (
  empresa_id INTEGER NOT NULL REFERENCES empresas(id) ON DELETE CASCADE,
  dia DATE NOT NULL,
  acessos INTEGER NOT NULL DEFAULT 0,
  em_execucao_desde TIMESTAMPTZ,
  PRIMARY KEY (empresa_id, dia)
);
`;

async function aplicar(pool) {
  await pool.query(SQL);
}

module.exports = { SQL, aplicar };

if (require.main === module) {
  require('dotenv').config({ path: require('path').join(__dirname, '..', '..', '.env') });
  const { getTenantPool, encerrarPools } = require('../../config/conexao');
  const dbName = process.env.DB_NAME
    || process.env[`TENANT_DB_${String(process.env.DEV_TENANT || '').toUpperCase()}`]
    || null;
  if (!dbName) throw new Error('Informe DB_NAME ou DEV_TENANT com TENANT_DB_* correspondente.');
  aplicar(getTenantPool(dbName))
    .then(() => console.log('tenant-108: histórico de folha eSocial OK'))
    .catch((err) => { console.error(err); process.exitCode = 1; })
    .finally(encerrarPools);
}
