/** Status comercial da carteira, independente da situação cadastral na Receita. */
async function aplicar(pool) {
  await pool.query(`ALTER TABLE empresas ADD COLUMN IF NOT EXISTS status_cliente TEXT NOT NULL DEFAULT 'ativo'
    CHECK (status_cliente IN ('ativo', 'inativo', 'inadimplente'))`);
}
module.exports = { aplicar };

if (require.main === module) {
  require('dotenv').config({ path: require('path').join(__dirname, '../../../.env.local'), quiet: true });
  if (!process.env.DB_NAME) throw new Error('Informe DB_NAME do tenant explicitamente.');
  const { getTenantPool, encerrarPools } = require('../../config/conexao');
  aplicar(getTenantPool(process.env.DB_NAME))
    .then(() => console.log('Status comercial da carteira disponível.'))
    .catch((err) => { console.error(err.message); process.exitCode = 1; })
    .finally(encerrarPools);
}
