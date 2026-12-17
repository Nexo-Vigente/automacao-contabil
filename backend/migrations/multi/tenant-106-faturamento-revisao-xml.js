'use strict';

const sqlCriacao = `
  CREATE TABLE IF NOT EXISTS fat_xml_revisao (
    id uuid PRIMARY KEY,
    empresa_id integer NOT NULL REFERENCES empresas(id) ON DELETE CASCADE,
    usuario_id integer NOT NULL,
    arquivos integer NOT NULL,
    contexto jsonb NOT NULL,
    bloqueios jsonb NOT NULL DEFAULT '[]',
    ultimo_pedido uuid,
    recibo jsonb,
    criado_em timestamptz NOT NULL DEFAULT now(),
    atualizado_em timestamptz NOT NULL DEFAULT now()
  );
  CREATE INDEX IF NOT EXISTS fat_xml_revisao_empresa ON fat_xml_revisao (empresa_id, atualizado_em DESC);
  CREATE TABLE IF NOT EXISTS fat_xml_revisao_nota (
    revisao_id uuid NOT NULL REFERENCES fat_xml_revisao(id) ON DELETE CASCADE,
    id text NOT NULL,
    vinculo text NOT NULL,
    dados jsonb NOT NULL,
    plano_cifrado text,
    decisao_cifrada text,
    gravado_em timestamptz,
    PRIMARY KEY (revisao_id, id)
  );
  -- "Tirar desta importação": a nota sai da revisão sem ser gravada.
  ALTER TABLE fat_xml_revisao_nota ADD COLUMN IF NOT EXISTS descartado_em timestamptz;
`;

async function aplicar(db) {
  await db.query(sqlCriacao);
}

module.exports = { aplicar, sqlCriacao };

if (require.main === module) {
  require('dotenv').config({ path: require('path').join(__dirname, '..', '..', '.env') });
  const { getTenantPool, encerrarPools } = require('../../config/conexao');
  const dbName = process.env.DB_NAME || process.env[`TENANT_DB_${String(process.env.DEV_TENANT || '').toUpperCase()}`];
  if (!dbName) throw new Error('Informe DB_NAME ou DEV_TENANT com TENANT_DB_* correspondente.');
  aplicar(getTenantPool(dbName))
    .then(() => console.log('tenant-106: revisão XML disponível'))
    .catch((erro) => { console.error(erro.message); process.exitCode = 1; })
    .finally(encerrarPools);
}
