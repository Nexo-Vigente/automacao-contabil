/**
 * Ambiente da conexão Receita por escritório: mock | trial | producao.
 * O dono escolhe na Config escritório; o teste de conexão usa este valor.
 */
module.exports = {
  id: 'central-011-serpro-ambiente',
  async aplicar(client) {
    await client.query(`
      ALTER TABLE escritorios
        ADD COLUMN IF NOT EXISTS serpro_ambiente TEXT NOT NULL DEFAULT 'mock'
    `);
    await client.query(`
      COMMENT ON COLUMN escritorios.serpro_ambiente IS
        'mock = só valida cadastro local; trial = autentica no gateway de testes; producao = autentica na Receita'
    `);
    // Alinha com flags antigas
    await client.query(`
      UPDATE escritorios
      SET serpro_ambiente = CASE
        WHEN serpro_ativo = true AND serpro_trial = false THEN 'producao'
        WHEN serpro_ativo = true THEN 'trial'
        ELSE 'mock'
      END
      WHERE serpro_ambiente = 'mock'
        AND (serpro_ativo = true OR serpro_trial = false)
    `);
  },
};
