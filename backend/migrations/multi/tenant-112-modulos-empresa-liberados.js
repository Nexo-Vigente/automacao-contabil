'use strict';

/**
 * tenant-112 — módulos da empresa liberados por padrão.
 *
 * A instalação é do próprio escritório: Simples, Lucro Presumido, MEI, eSocial,
 * Notas, Situação fiscal e Caixa postal abrem sem pedido de implementação.
 * Remove só as travas gravadas automaticamente pela tenant-098; uma trava
 * marcada à mão (outro `atualizado_por`) continua valendo.
 */
const sql = `
  DELETE FROM empresa_modulos_implementacao
  WHERE status = 'IMPLEMENTACAO_NECESSARIA'
    AND atualizado_por = 'migration:tenant-098';
`;

async function aplicar(db) {
  await db.query(sql);
}

module.exports = { aplicar, sql };

if (require.main === module) {
  require('dotenv').config({ path: require('path').join(__dirname, '..', '..', '.env') });
  const { getTenantPool, encerrarPools } = require('../../config/conexao');
  const dbName = process.env.DB_NAME;
  if (!dbName) throw new Error('Informe DB_NAME no backend/.env.');
  aplicar(getTenantPool(dbName))
    .then(() => console.log('tenant-112: módulos da empresa liberados'))
    .catch((erro) => { console.error(erro.message); process.exitCode = 1; })
    .finally(encerrarPools);
}
