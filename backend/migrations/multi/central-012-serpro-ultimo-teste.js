/**
 * Último teste de conexão Receita por escritório (central).
 * Verde no header = ok no ambiente atual; trocar ambiente exige novo teste.
 */
module.exports = {
  id: 'central-012-serpro-ultimo-teste',
  async aplicar(client) {
    await client.query(`
      ALTER TABLE escritorios
        ADD COLUMN IF NOT EXISTS serpro_ultimo_teste_ok BOOLEAN NOT NULL DEFAULT false,
        ADD COLUMN IF NOT EXISTS serpro_ultimo_teste_em TIMESTAMPTZ,
        ADD COLUMN IF NOT EXISTS serpro_ultimo_teste_ambiente TEXT,
        ADD COLUMN IF NOT EXISTS serpro_ultimo_teste_mensagem TEXT
    `);
    await client.query(`
      COMMENT ON COLUMN escritorios.serpro_ultimo_teste_ok IS
        'true se o último POST /escritorio/testar retornou ok'
    `);
    await client.query(`
      COMMENT ON COLUMN escritorios.serpro_ultimo_teste_ambiente IS
        'Ambiente do último teste: mock | trial | producao'
    `);
  },
};
