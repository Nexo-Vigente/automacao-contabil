'use strict';

/**
 * tenant-111 — lote SIEG executado no servidor.
 *
 * O lote (fila de empresas) deixou de depender da página aberta: o backend
 * guarda a fila aqui, executa uma empresa depois da outra e retoma sozinho
 * depois de um reinício. A tela só lê este estado.
 *
 * `fila`        [{ empresaId, pedido?, linhasBase? }] — itens processados em ordem.
 * `resultados`  { "<empresaId>": resultado da empresa } — o que a tela mostra.
 * Só um lote ativo (rodando/parando) por escritório: a chave da SIEG e o
 * limite de chamadas são do escritório.
 */
const sqlCriacao = `
  CREATE TABLE IF NOT EXISTS sieg_lote (
    id bigserial PRIMARY KEY,
    usuario_id integer NOT NULL,
    status text NOT NULL DEFAULT 'rodando'
      CHECK (status IN ('rodando', 'parando', 'concluido', 'parado', 'erro')),
    pedido jsonb NOT NULL,
    fila jsonb NOT NULL,
    nomes jsonb NOT NULL DEFAULT '{}',
    idx integer NOT NULL DEFAULT 0,
    resultados jsonb NOT NULL DEFAULT '{}',
    job_id text,
    parar_solicitado boolean NOT NULL DEFAULT false,
    mensagem text,
    iniciado_em timestamptz NOT NULL DEFAULT now(),
    atualizado_em timestamptz NOT NULL DEFAULT now(),
    concluido_em timestamptz
  );
  CREATE UNIQUE INDEX IF NOT EXISTS sieg_lote_um_ativo
    ON sieg_lote ((true)) WHERE status IN ('rodando', 'parando');
  CREATE INDEX IF NOT EXISTS sieg_lote_recentes ON sieg_lote (id DESC);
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
    .then(() => console.log('tenant-111: lote SIEG no servidor disponível'))
    .catch((erro) => { console.error(erro.message); process.exitCode = 1; })
    .finally(encerrarPools);
}
