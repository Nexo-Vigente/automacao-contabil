/**
 * Motor contábil profissional para empresas do Simples Nacional e Lucro Presumido.
 * Estruturas operacionais e auditáveis; nenhum dado atravessa o banco do tenant.
 *
 *   DB_NAME=plataforma_<slug> node migrations/multi/tenant-089-motor_contabil_profissional_sn_lp.js
 */
require('dotenv').config({ path: require('path').join(__dirname, '..', '..', '.env') });
const { Pool } = require('pg');

function poolDoAlvo() {
  const slug = String(process.env.DEV_TENANT || '').trim().toLowerCase();
  const database = String(process.env.DB_NAME || '').trim() || (slug ? `plataforma_${slug}` : '');
  if (!database) {
    console.error('Preencha DB_NAME ou DEV_TENANT em backend/.env');
    process.exit(1);
  }
  return {
    database,
    pool: new Pool({
      host: process.env.DB_HOST || 'localhost',
      port: Number(process.env.DB_PORT) || 5432,
      user: process.env.DB_USER || 'postgres',
      password: process.env.DB_PASS || process.env.DB_PASSWORD || '',
      database,
      max: 2,
    }),
  };
}

const SQL = `
ALTER TABLE lancamento
  ALTER COLUMN origem_id TYPE VARCHAR(160) USING origem_id::text,
  ADD COLUMN IF NOT EXISTS lote_id BIGINT,
  ADD COLUMN IF NOT EXISTS versao INTEGER NOT NULL DEFAULT 1,
  ADD COLUMN IF NOT EXISTS lancamento_substituido_id INTEGER REFERENCES lancamento(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS motivo_status VARCHAR(500),
  ADD COLUMN IF NOT EXISTS postado_em TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS atualizado_em TIMESTAMPTZ NOT NULL DEFAULT NOW();

UPDATE lancamento
SET status = 'postado', postado_em = COALESCE(postado_em, criado_em)
WHERE status = 'lancado';

ALTER TABLE periodo_contabil
  ADD COLUMN IF NOT EXISTS reaberto_em TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS reaberto_por INTEGER REFERENCES users(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS motivo_reabertura TEXT,
  ADD COLUMN IF NOT EXISTS fechamento_versao INTEGER NOT NULL DEFAULT 0;

CREATE TABLE IF NOT EXISTS empresa_perfil_contabil (
  empresa_id INTEGER PRIMARY KEY REFERENCES empresas(id) ON DELETE CASCADE,
  regime VARCHAR(20) NOT NULL CHECK (regime IN ('simples_nacional', 'lucro_presumido')),
  inicio_escrituracao DATE NOT NULL,
  regime_competencia BOOLEAN NOT NULL DEFAULT true,
  metodo_estoque VARCHAR(20) NOT NULL DEFAULT 'media_movel'
    CHECK (metodo_estoque IN ('media_movel', 'peps', 'inventario_periodico')),
  periodicidade_cmv VARCHAR(15) NOT NULL DEFAULT 'mensal'
    CHECK (periodicidade_cmv IN ('mensal', 'trimestral', 'anual')),
  permite_periodo_negativo BOOLEAN NOT NULL DEFAULT false,
  configuracao JSONB NOT NULL DEFAULT '{}'::jsonb,
  criado_por INTEGER REFERENCES users(id) ON DELETE SET NULL,
  atualizado_por INTEGER REFERENCES users(id) ON DELETE SET NULL,
  criado_em TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  atualizado_em TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS contabil_implantacao (
  id BIGSERIAL PRIMARY KEY,
  empresa_id INTEGER NOT NULL REFERENCES empresas(id) ON DELETE CASCADE,
  data_base DATE NOT NULL,
  status VARCHAR(20) NOT NULL DEFAULT 'rascunho'
    CHECK (status IN ('rascunho', 'validada', 'implantada', 'cancelada')),
  descricao VARCHAR(255),
  lancamento_id INTEGER REFERENCES lancamento(id) ON DELETE SET NULL,
  lote_id BIGINT,
  total_debitos NUMERIC(18, 2) NOT NULL DEFAULT 0 CHECK (total_debitos >= 0),
  total_creditos NUMERIC(18, 2) NOT NULL DEFAULT 0 CHECK (total_creditos >= 0),
  criado_por INTEGER REFERENCES users(id) ON DELETE SET NULL,
  validado_por INTEGER REFERENCES users(id) ON DELETE SET NULL,
  implantado_por INTEGER REFERENCES users(id) ON DELETE SET NULL,
  validado_em TIMESTAMPTZ,
  implantado_em TIMESTAMPTZ,
  criado_em TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  atualizado_em TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (empresa_id, data_base),
  UNIQUE (id, empresa_id)
);

CREATE TABLE IF NOT EXISTS contabil_saldo_abertura (
  id BIGSERIAL PRIMARY KEY,
  implantacao_id BIGINT NOT NULL,
  empresa_id INTEGER NOT NULL REFERENCES empresas(id) ON DELETE CASCADE,
  conta_id INTEGER NOT NULL REFERENCES empresa_plano_conta(id) ON DELETE RESTRICT,
  natureza CHAR(1) NOT NULL CHECK (natureza IN ('D', 'C')),
  valor NUMERIC(18, 2) NOT NULL CHECK (valor >= 0),
  historico VARCHAR(500),
  origem_documento VARCHAR(255),
  criado_em TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  FOREIGN KEY (implantacao_id, empresa_id)
    REFERENCES contabil_implantacao(id, empresa_id) ON DELETE CASCADE,
  UNIQUE (implantacao_id, conta_id)
);

CREATE TABLE IF NOT EXISTS contabil_lote (
  id BIGSERIAL PRIMARY KEY,
  empresa_id INTEGER NOT NULL REFERENCES empresas(id) ON DELETE CASCADE,
  periodo_id INTEGER REFERENCES periodo_contabil(id) ON DELETE RESTRICT,
  codigo VARCHAR(80) NOT NULL,
  tipo VARCHAR(30) NOT NULL DEFAULT 'manual'
    CHECK (tipo IN (
      'manual', 'integracao', 'abertura', 'fechamento', 'cmv',
      'depreciacao', 'baixa', 'ajuste', 'reversao'
    )),
  descricao VARCHAR(500),
  status VARCHAR(15) NOT NULL DEFAULT 'rascunho'
    CHECK (status IN ('rascunho', 'postado', 'estornado')),
  lote_revertido_id BIGINT REFERENCES contabil_lote(id) ON DELETE RESTRICT,
  hash_conteudo VARCHAR(128),
  postado_por INTEGER REFERENCES users(id) ON DELETE SET NULL,
  estornado_por INTEGER REFERENCES users(id) ON DELETE SET NULL,
  criado_por INTEGER REFERENCES users(id) ON DELETE SET NULL,
  postado_em TIMESTAMPTZ,
  estornado_em TIMESTAMPTZ,
  criado_em TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  atualizado_em TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (empresa_id, codigo),
  UNIQUE (id, empresa_id),
  CHECK (lote_revertido_id IS NULL OR tipo = 'reversao')
);

CREATE UNIQUE INDEX IF NOT EXISTS uq_contabil_lote_reversao
  ON contabil_lote (lote_revertido_id)
  WHERE lote_revertido_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_contabil_lote_empresa_status
  ON contabil_lote (empresa_id, status, criado_em DESC);
CREATE INDEX IF NOT EXISTS idx_contabil_lote_periodo
  ON contabil_lote (empresa_id, periodo_id);

CREATE TABLE IF NOT EXISTS contabil_evento (
  id BIGSERIAL PRIMARY KEY,
  lote_id BIGINT NOT NULL,
  empresa_id INTEGER NOT NULL REFERENCES empresas(id) ON DELETE CASCADE,
  lancamento_id INTEGER REFERENCES lancamento(id) ON DELETE SET NULL,
  sequencia INTEGER NOT NULL CHECK (sequencia > 0),
  tipo VARCHAR(30) NOT NULL
    CHECK (tipo IN ('criacao', 'alteracao', 'postagem', 'estorno', 'reversao', 'vinculo')),
  descricao VARCHAR(500),
  dados_antes JSONB,
  dados_depois JSONB,
  hash_evento VARCHAR(128),
  usuario_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
  ocorrido_em TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  FOREIGN KEY (lote_id, empresa_id)
    REFERENCES contabil_lote(id, empresa_id) ON DELETE CASCADE,
  UNIQUE (lote_id, sequencia)
);

CREATE INDEX IF NOT EXISTS idx_contabil_evento_empresa_data
  ON contabil_evento (empresa_id, ocorrido_em DESC);
CREATE INDEX IF NOT EXISTS idx_contabil_evento_lancamento
  ON contabil_evento (lancamento_id) WHERE lancamento_id IS NOT NULL;

ALTER TABLE lancamento
  DROP CONSTRAINT IF EXISTS lancamento_lote_id_fkey;
ALTER TABLE lancamento
  ADD CONSTRAINT lancamento_lote_id_fkey
  FOREIGN KEY (lote_id) REFERENCES contabil_lote(id) ON DELETE SET NULL;
CREATE INDEX IF NOT EXISTS idx_lancamento_lote ON lancamento (empresa_id, lote_id);

ALTER TABLE contabil_implantacao
  DROP CONSTRAINT IF EXISTS contabil_implantacao_lote_id_fkey;
ALTER TABLE contabil_implantacao
  ADD CONSTRAINT contabil_implantacao_lote_id_fkey
  FOREIGN KEY (lote_id) REFERENCES contabil_lote(id) ON DELETE SET NULL;

CREATE TABLE IF NOT EXISTS contabil_titulo (
  id BIGSERIAL PRIMARY KEY,
  empresa_id INTEGER NOT NULL REFERENCES empresas(id) ON DELETE CASCADE,
  tipo CHAR(2) NOT NULL CHECK (tipo IN ('AR', 'AP')),
  numero VARCHAR(100) NOT NULL,
  parcela VARCHAR(30) NOT NULL DEFAULT '1',
  contraparte_documento VARCHAR(20),
  contraparte_nome VARCHAR(255),
  emissao DATE NOT NULL,
  competencia CHAR(6),
  vencimento DATE NOT NULL,
  valor_original NUMERIC(18, 2) NOT NULL CHECK (valor_original > 0),
  valor_aberto NUMERIC(18, 2) NOT NULL CHECK (valor_aberto >= 0),
  status VARCHAR(20) NOT NULL DEFAULT 'aberto'
    CHECK (status IN ('aberto', 'parcial', 'baixado', 'cancelado', 'vencido')),
  conta_contabil_id INTEGER REFERENCES empresa_plano_conta(id) ON DELETE RESTRICT,
  lancamento_id INTEGER REFERENCES lancamento(id) ON DELETE SET NULL,
  origem VARCHAR(40) NOT NULL DEFAULT 'manual',
  origem_id VARCHAR(120),
  criado_por INTEGER REFERENCES users(id) ON DELETE SET NULL,
  cancelado_por INTEGER REFERENCES users(id) ON DELETE SET NULL,
  cancelado_em TIMESTAMPTZ,
  criado_em TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  atualizado_em TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (empresa_id, tipo, numero, parcela),
  UNIQUE (id, empresa_id),
  CHECK (valor_aberto <= valor_original)
);

CREATE UNIQUE INDEX IF NOT EXISTS uq_contabil_titulo_origem
  ON contabil_titulo (empresa_id, origem, origem_id, tipo)
  WHERE origem_id IS NOT NULL;
ALTER TABLE contabil_titulo
  DROP CONSTRAINT IF EXISTS contabil_titulo_empresa_id_tipo_numero_parcela_key;
CREATE UNIQUE INDEX IF NOT EXISTS uq_contabil_titulo_documento_contraparte
  ON contabil_titulo (
    empresa_id, tipo, numero, parcela, COALESCE(contraparte_documento, '')
  );
CREATE INDEX IF NOT EXISTS idx_contabil_titulo_abertos
  ON contabil_titulo (empresa_id, tipo, vencimento)
  WHERE status IN ('aberto', 'parcial', 'vencido');

CREATE TABLE IF NOT EXISTS contabil_titulo_baixa (
  id BIGSERIAL PRIMARY KEY,
  titulo_id BIGINT NOT NULL,
  empresa_id INTEGER NOT NULL REFERENCES empresas(id) ON DELETE CASCADE,
  data_baixa DATE NOT NULL,
  valor_principal NUMERIC(18, 2) NOT NULL CHECK (valor_principal > 0),
  juros NUMERIC(18, 2) NOT NULL DEFAULT 0 CHECK (juros >= 0),
  multa NUMERIC(18, 2) NOT NULL DEFAULT 0 CHECK (multa >= 0),
  desconto NUMERIC(18, 2) NOT NULL DEFAULT 0 CHECK (desconto >= 0),
  valor_movimentado NUMERIC(18, 2) NOT NULL CHECK (valor_movimentado >= 0),
  meio_pagamento VARCHAR(30),
  extrato_movimento_id INTEGER REFERENCES extrato_movimento(id) ON DELETE SET NULL,
  chave_idempotencia VARCHAR(160),
  conta_financeira_id INTEGER REFERENCES empresa_plano_conta(id) ON DELETE RESTRICT,
  lancamento_id INTEGER REFERENCES lancamento(id) ON DELETE SET NULL,
  estorno_baixa_id BIGINT REFERENCES contabil_titulo_baixa(id) ON DELETE RESTRICT,
  status VARCHAR(15) NOT NULL DEFAULT 'efetivada'
    CHECK (status IN ('efetivada', 'estornada')),
  criado_por INTEGER REFERENCES users(id) ON DELETE SET NULL,
  estornado_por INTEGER REFERENCES users(id) ON DELETE SET NULL,
  estornado_em TIMESTAMPTZ,
  criado_em TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  FOREIGN KEY (titulo_id, empresa_id)
    REFERENCES contabil_titulo(id, empresa_id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_contabil_titulo_baixa_titulo
  ON contabil_titulo_baixa (titulo_id, data_baixa);
CREATE UNIQUE INDEX IF NOT EXISTS uq_contabil_titulo_baixa_idempotencia
  ON contabil_titulo_baixa (empresa_id, chave_idempotencia)
  WHERE chave_idempotencia IS NOT NULL;

CREATE TABLE IF NOT EXISTS contabil_produto (
  id BIGSERIAL PRIMARY KEY,
  empresa_id INTEGER NOT NULL REFERENCES empresas(id) ON DELETE CASCADE,
  identidade VARCHAR(255) NOT NULL,
  codigo VARCHAR(100) NOT NULL,
  descricao VARCHAR(500) NOT NULL,
  gtin VARCHAR(14),
  ncm VARCHAR(8),
  unidade VARCHAR(10) NOT NULL,
  metodo_custeio VARCHAR(20) NOT NULL DEFAULT 'media_movel'
    CHECK (metodo_custeio IN ('media_movel', 'peps', 'inventario_periodico')),
  conta_estoque_id INTEGER REFERENCES empresa_plano_conta(id) ON DELETE RESTRICT,
  conta_cmv_id INTEGER REFERENCES empresa_plano_conta(id) ON DELETE RESTRICT,
  ativo BOOLEAN NOT NULL DEFAULT true,
  criado_em TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  atualizado_em TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (empresa_id, codigo),
  UNIQUE (id, empresa_id)
);

CREATE INDEX IF NOT EXISTS idx_contabil_produto_empresa_ativo
  ON contabil_produto (empresa_id, ativo);
ALTER TABLE contabil_produto
  DROP CONSTRAINT IF EXISTS contabil_produto_empresa_id_codigo_key;
CREATE UNIQUE INDEX IF NOT EXISTS uq_contabil_produto_identidade
  ON contabil_produto (empresa_id, identidade);
CREATE INDEX IF NOT EXISTS idx_contabil_produto_gtin
  ON contabil_produto (empresa_id, gtin) WHERE gtin IS NOT NULL;

CREATE TABLE IF NOT EXISTS contabil_produto_unidade_conversao (
  id BIGSERIAL PRIMARY KEY,
  empresa_id INTEGER NOT NULL REFERENCES empresas(id) ON DELETE CASCADE,
  produto_id BIGINT NOT NULL,
  unidade_origem VARCHAR(10) NOT NULL,
  unidade_destino VARCHAR(10) NOT NULL,
  fator NUMERIC(18, 8) NOT NULL CHECK (fator > 0),
  criado_por INTEGER REFERENCES users(id) ON DELETE SET NULL,
  criado_em TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  atualizado_em TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  FOREIGN KEY (produto_id, empresa_id)
    REFERENCES contabil_produto(id, empresa_id) ON DELETE CASCADE,
  UNIQUE (produto_id, unidade_origem, unidade_destino)
);

CREATE TABLE IF NOT EXISTS contabil_estoque_movimento (
  id BIGSERIAL PRIMARY KEY,
  empresa_id INTEGER NOT NULL REFERENCES empresas(id) ON DELETE CASCADE,
  produto_id BIGINT NOT NULL,
  execucao_id BIGINT,
  data DATE NOT NULL,
  tipo VARCHAR(20) NOT NULL
    CHECK (tipo IN ('entrada', 'saida', 'ajuste_entrada', 'ajuste_saida', 'transferencia')),
  quantidade NUMERIC(18, 6) NOT NULL CHECK (quantidade > 0),
  unidade VARCHAR(10) NOT NULL,
  item_indice INTEGER NOT NULL DEFAULT 0,
  custo_unitario NUMERIC(18, 6) NOT NULL DEFAULT 0 CHECK (custo_unitario >= 0),
  custo_total NUMERIC(18, 2) NOT NULL DEFAULT 0 CHECK (custo_total >= 0),
  documento VARCHAR(100),
  origem VARCHAR(40) NOT NULL DEFAULT 'manual',
  origem_id VARCHAR(120),
  lancamento_id INTEGER REFERENCES lancamento(id) ON DELETE SET NULL,
  movimento_estornado_id BIGINT REFERENCES contabil_estoque_movimento(id) ON DELETE RESTRICT,
  status VARCHAR(15) NOT NULL DEFAULT 'postado'
    CHECK (status IN ('rascunho', 'postado', 'estornado')),
  criado_por INTEGER REFERENCES users(id) ON DELETE SET NULL,
  criado_em TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  FOREIGN KEY (produto_id, empresa_id)
    REFERENCES contabil_produto(id, empresa_id) ON DELETE RESTRICT
);

CREATE UNIQUE INDEX IF NOT EXISTS uq_contabil_estoque_mov_origem
  ON contabil_estoque_movimento (empresa_id, origem, origem_id, item_indice)
  WHERE origem_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_contabil_estoque_mov_produto_data
  ON contabil_estoque_movimento (empresa_id, produto_id, data, id);

CREATE TABLE IF NOT EXISTS contabil_estoque_saldo (
  id BIGSERIAL PRIMARY KEY,
  empresa_id INTEGER NOT NULL REFERENCES empresas(id) ON DELETE CASCADE,
  produto_id BIGINT NOT NULL,
  competencia CHAR(6) NOT NULL,
  quantidade NUMERIC(18, 6) NOT NULL DEFAULT 0,
  custo_medio NUMERIC(18, 6) NOT NULL DEFAULT 0 CHECK (custo_medio >= 0),
  valor_total NUMERIC(18, 2) NOT NULL DEFAULT 0,
  ultima_movimentacao_id BIGINT REFERENCES contabil_estoque_movimento(id) ON DELETE SET NULL,
  calculado_em TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  FOREIGN KEY (produto_id, empresa_id)
    REFERENCES contabil_produto(id, empresa_id) ON DELETE CASCADE,
  UNIQUE (empresa_id, produto_id, competencia)
);

CREATE INDEX IF NOT EXISTS idx_contabil_estoque_saldo_comp
  ON contabil_estoque_saldo (empresa_id, competencia);

CREATE TABLE IF NOT EXISTS contabil_inventario (
  id BIGSERIAL PRIMARY KEY,
  empresa_id INTEGER NOT NULL REFERENCES empresas(id) ON DELETE CASCADE,
  data_base DATE NOT NULL,
  competencia CHAR(6) NOT NULL,
  execucao_id BIGINT,
  tipo VARCHAR(20) NOT NULL DEFAULT 'periodico'
    CHECK (tipo IN ('abertura', 'periodico', 'fechamento', 'extraordinario')),
  status VARCHAR(20) NOT NULL DEFAULT 'rascunho'
    CHECK (status IN ('rascunho', 'em_contagem', 'conferido', 'postado', 'cancelado')),
  valor_total NUMERIC(18, 2) NOT NULL DEFAULT 0 CHECK (valor_total >= 0),
  lancamento_ajuste_id INTEGER REFERENCES lancamento(id) ON DELETE SET NULL,
  criado_por INTEGER REFERENCES users(id) ON DELETE SET NULL,
  conferido_por INTEGER REFERENCES users(id) ON DELETE SET NULL,
  postado_por INTEGER REFERENCES users(id) ON DELETE SET NULL,
  conferido_em TIMESTAMPTZ,
  postado_em TIMESTAMPTZ,
  criado_em TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  atualizado_em TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (empresa_id, data_base, tipo),
  UNIQUE (id, empresa_id)
);

CREATE TABLE IF NOT EXISTS contabil_inventario_item (
  id BIGSERIAL PRIMARY KEY,
  inventario_id BIGINT NOT NULL,
  empresa_id INTEGER NOT NULL REFERENCES empresas(id) ON DELETE CASCADE,
  produto_id BIGINT NOT NULL,
  quantidade_sistema NUMERIC(18, 6) NOT NULL DEFAULT 0,
  quantidade_contada NUMERIC(18, 6) NOT NULL DEFAULT 0,
  unidade VARCHAR(10) NOT NULL,
  custo_unitario NUMERIC(18, 6) NOT NULL DEFAULT 0 CHECK (custo_unitario >= 0),
  valor_contado NUMERIC(18, 2) NOT NULL DEFAULT 0 CHECK (valor_contado >= 0),
  justificativa VARCHAR(500),
  FOREIGN KEY (inventario_id, empresa_id)
    REFERENCES contabil_inventario(id, empresa_id) ON DELETE CASCADE,
  FOREIGN KEY (produto_id, empresa_id)
    REFERENCES contabil_produto(id, empresa_id) ON DELETE RESTRICT,
  UNIQUE (inventario_id, produto_id)
);

CREATE INDEX IF NOT EXISTS idx_contabil_inventario_item_produto
  ON contabil_inventario_item (empresa_id, produto_id);

CREATE TABLE IF NOT EXISTS contabil_cmv_execucao (
  id BIGSERIAL PRIMARY KEY,
  empresa_id INTEGER NOT NULL REFERENCES empresas(id) ON DELETE CASCADE,
  periodo_id INTEGER REFERENCES periodo_contabil(id) ON DELETE RESTRICT,
  competencia_inicio CHAR(6) NOT NULL,
  competencia_fim CHAR(6) NOT NULL,
  metodo VARCHAR(20) NOT NULL
    CHECK (metodo IN ('media_movel', 'peps', 'inventario_periodico')),
  status VARCHAR(20) NOT NULL DEFAULT 'rascunho'
    CHECK (status IN ('rascunho', 'calculando', 'calculado', 'postado', 'estornado', 'erro')),
  estoque_inicial NUMERIC(18, 2) NOT NULL DEFAULT 0,
  compras NUMERIC(18, 2) NOT NULL DEFAULT 0,
  estoque_final NUMERIC(18, 2) NOT NULL DEFAULT 0,
  cmv NUMERIC(18, 2) NOT NULL DEFAULT 0,
  lote_id BIGINT REFERENCES contabil_lote(id) ON DELETE SET NULL,
  lancamento_id INTEGER REFERENCES lancamento(id) ON DELETE SET NULL,
  memoria_calculo JSONB NOT NULL DEFAULT '{}'::jsonb,
  erro TEXT,
  executado_por INTEGER REFERENCES users(id) ON DELETE SET NULL,
  executado_em TIMESTAMPTZ,
  criado_em TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  atualizado_em TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (empresa_id, competencia_inicio, competencia_fim, metodo),
  UNIQUE (id, empresa_id),
  CHECK (competencia_inicio <= competencia_fim)
);

CREATE INDEX IF NOT EXISTS idx_contabil_cmv_execucao_status
  ON contabil_cmv_execucao (empresa_id, status, competencia_fim DESC);

CREATE TABLE IF NOT EXISTS contabil_cmv_item (
  id BIGSERIAL PRIMARY KEY,
  execucao_id BIGINT NOT NULL,
  empresa_id INTEGER NOT NULL REFERENCES empresas(id) ON DELETE CASCADE,
  produto_id BIGINT NOT NULL,
  quantidade_vendida NUMERIC(18, 6) NOT NULL DEFAULT 0 CHECK (quantidade_vendida >= 0),
  custo_unitario NUMERIC(18, 6) NOT NULL DEFAULT 0 CHECK (custo_unitario >= 0),
  valor_cmv NUMERIC(18, 2) NOT NULL DEFAULT 0 CHECK (valor_cmv >= 0),
  memoria_calculo JSONB NOT NULL DEFAULT '{}'::jsonb,
  FOREIGN KEY (execucao_id, empresa_id)
    REFERENCES contabil_cmv_execucao(id, empresa_id) ON DELETE CASCADE,
  FOREIGN KEY (produto_id, empresa_id)
    REFERENCES contabil_produto(id, empresa_id) ON DELETE RESTRICT,
  UNIQUE (execucao_id, produto_id)
);

CREATE TABLE IF NOT EXISTS contabil_bem (
  id BIGSERIAL PRIMARY KEY,
  empresa_id INTEGER NOT NULL REFERENCES empresas(id) ON DELETE CASCADE,
  codigo VARCHAR(80) NOT NULL,
  descricao VARCHAR(500) NOT NULL,
  categoria VARCHAR(100),
  data_aquisicao DATE NOT NULL,
  data_disponivel_uso DATE,
  documento VARCHAR(100),
  valor_aquisicao NUMERIC(18, 2) NOT NULL CHECK (valor_aquisicao >= 0),
  valor_residual NUMERIC(18, 2) NOT NULL DEFAULT 0 CHECK (valor_residual >= 0),
  vida_util_meses INTEGER NOT NULL CHECK (vida_util_meses > 0),
  metodo_depreciacao VARCHAR(20) NOT NULL DEFAULT 'linear'
    CHECK (metodo_depreciacao IN ('linear')),
  conta_ativo_id INTEGER NOT NULL REFERENCES empresa_plano_conta(id) ON DELETE RESTRICT,
  conta_depreciacao_acumulada_id INTEGER NOT NULL REFERENCES empresa_plano_conta(id) ON DELETE RESTRICT,
  conta_despesa_depreciacao_id INTEGER NOT NULL REFERENCES empresa_plano_conta(id) ON DELETE RESTRICT,
  status VARCHAR(20) NOT NULL DEFAULT 'ativo'
    CHECK (status IN ('em_implantacao', 'ativo', 'baixado', 'vendido')),
  data_baixa DATE,
  valor_baixa NUMERIC(18, 2),
  lancamento_aquisicao_id INTEGER REFERENCES lancamento(id) ON DELETE SET NULL,
  lancamento_baixa_id INTEGER REFERENCES lancamento(id) ON DELETE SET NULL,
  criado_por INTEGER REFERENCES users(id) ON DELETE SET NULL,
  criado_em TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  atualizado_em TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (empresa_id, codigo),
  UNIQUE (id, empresa_id),
  CHECK (valor_residual <= valor_aquisicao)
);

CREATE INDEX IF NOT EXISTS idx_contabil_bem_empresa_status
  ON contabil_bem (empresa_id, status);

CREATE TABLE IF NOT EXISTS contabil_depreciacao (
  id BIGSERIAL PRIMARY KEY,
  empresa_id INTEGER NOT NULL REFERENCES empresas(id) ON DELETE CASCADE,
  bem_id BIGINT NOT NULL,
  competencia CHAR(6) NOT NULL,
  valor NUMERIC(18, 2) NOT NULL CHECK (valor >= 0),
  depreciacao_acumulada NUMERIC(18, 2) NOT NULL CHECK (depreciacao_acumulada >= 0),
  valor_contabil_liquido NUMERIC(18, 2) NOT NULL,
  status VARCHAR(15) NOT NULL DEFAULT 'calculada'
    CHECK (status IN ('calculada', 'postada', 'estornada')),
  lote_id BIGINT REFERENCES contabil_lote(id) ON DELETE SET NULL,
  lancamento_id INTEGER REFERENCES lancamento(id) ON DELETE SET NULL,
  calculado_por INTEGER REFERENCES users(id) ON DELETE SET NULL,
  calculado_em TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  FOREIGN KEY (bem_id, empresa_id)
    REFERENCES contabil_bem(id, empresa_id) ON DELETE CASCADE,
  UNIQUE (bem_id, competencia)
);

CREATE INDEX IF NOT EXISTS idx_contabil_depreciacao_comp
  ON contabil_depreciacao (empresa_id, competencia, status);

CREATE TABLE IF NOT EXISTS contabil_fechamento_check (
  id BIGSERIAL PRIMARY KEY,
  empresa_id INTEGER NOT NULL REFERENCES empresas(id) ON DELETE CASCADE,
  periodo_id INTEGER NOT NULL REFERENCES periodo_contabil(id) ON DELETE CASCADE,
  codigo VARCHAR(80) NOT NULL,
  descricao VARCHAR(500) NOT NULL,
  severidade VARCHAR(15) NOT NULL DEFAULT 'bloqueio'
    CHECK (severidade IN ('informativo', 'aviso', 'bloqueio')),
  status VARCHAR(20) NOT NULL DEFAULT 'pendente'
    CHECK (status IN ('pendente', 'aprovado', 'dispensado', 'reprovado')),
  evidencia JSONB NOT NULL DEFAULT '{}'::jsonb,
  verificado_por INTEGER REFERENCES users(id) ON DELETE SET NULL,
  verificado_em TIMESTAMPTZ,
  criado_em TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  atualizado_em TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (periodo_id, codigo)
);

CREATE INDEX IF NOT EXISTS idx_contabil_fechamento_check_status
  ON contabil_fechamento_check (empresa_id, periodo_id, status, severidade);

CREATE TABLE IF NOT EXISTS contabil_fechamento_snapshot (
  id BIGSERIAL PRIMARY KEY,
  empresa_id INTEGER NOT NULL REFERENCES empresas(id) ON DELETE CASCADE,
  periodo_id INTEGER NOT NULL REFERENCES periodo_contabil(id) ON DELETE RESTRICT,
  versao INTEGER NOT NULL DEFAULT 1 CHECK (versao > 0),
  hash_conteudo VARCHAR(128) NOT NULL,
  total_debitos NUMERIC(18, 2) NOT NULL DEFAULT 0,
  total_creditos NUMERIC(18, 2) NOT NULL DEFAULT 0,
  resultado_periodo NUMERIC(18, 2) NOT NULL DEFAULT 0,
  quantidade_lancamentos INTEGER NOT NULL DEFAULT 0 CHECK (quantidade_lancamentos >= 0),
  dados JSONB NOT NULL DEFAULT '{}'::jsonb,
  fechado_por INTEGER REFERENCES users(id) ON DELETE SET NULL,
  fechado_em TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  criado_em TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (periodo_id, versao),
  UNIQUE (id, empresa_id)
);

CREATE INDEX IF NOT EXISTS idx_contabil_fechamento_snapshot_periodo
  ON contabil_fechamento_snapshot (empresa_id, periodo_id, versao DESC);

CREATE TABLE IF NOT EXISTS contabil_fechamento_snapshot_saldo (
  id BIGSERIAL PRIMARY KEY,
  snapshot_id BIGINT NOT NULL,
  empresa_id INTEGER NOT NULL REFERENCES empresas(id) ON DELETE CASCADE,
  conta_id INTEGER NOT NULL REFERENCES empresa_plano_conta(id) ON DELETE RESTRICT,
  total_debitos NUMERIC(18, 2) NOT NULL DEFAULT 0,
  total_creditos NUMERIC(18, 2) NOT NULL DEFAULT 0,
  saldo NUMERIC(18, 2) NOT NULL DEFAULT 0,
  natureza CHAR(1) NOT NULL CHECK (natureza IN ('D', 'C')),
  FOREIGN KEY (snapshot_id, empresa_id)
    REFERENCES contabil_fechamento_snapshot(id, empresa_id) ON DELETE CASCADE,
  UNIQUE (snapshot_id, conta_id)
);

CREATE INDEX IF NOT EXISTS idx_contabil_snapshot_saldo_conta
  ON contabil_fechamento_snapshot_saldo (empresa_id, conta_id);

CREATE TABLE IF NOT EXISTS contabil_fechamento_reabertura (
  id BIGSERIAL PRIMARY KEY,
  empresa_id INTEGER NOT NULL REFERENCES empresas(id) ON DELETE CASCADE,
  periodo_id INTEGER NOT NULL REFERENCES periodo_contabil(id) ON DELETE RESTRICT,
  snapshot_id BIGINT NOT NULL,
  motivo TEXT NOT NULL CHECK (LENGTH(TRIM(motivo)) >= 10),
  solicitado_por INTEGER REFERENCES users(id) ON DELETE SET NULL,
  autorizado_por INTEGER REFERENCES users(id) ON DELETE SET NULL,
  status VARCHAR(20) NOT NULL DEFAULT 'solicitada'
    CHECK (status IN ('solicitada', 'autorizada', 'rejeitada', 'executada', 'cancelada')),
  solicitado_em TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  autorizado_em TIMESTAMPTZ,
  executado_em TIMESTAMPTZ,
  criado_em TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  FOREIGN KEY (snapshot_id, empresa_id)
    REFERENCES contabil_fechamento_snapshot(id, empresa_id) ON DELETE RESTRICT
);

CREATE INDEX IF NOT EXISTS idx_contabil_reabertura_periodo
  ON contabil_fechamento_reabertura (empresa_id, periodo_id, solicitado_em DESC);
CREATE UNIQUE INDEX IF NOT EXISTS uq_contabil_reabertura_ativa
  ON contabil_fechamento_reabertura (periodo_id)
  WHERE status IN ('solicitada', 'autorizada');

INSERT INTO contabil_lote
  (empresa_id, periodo_id, codigo, tipo, descricao, status, postado_por,
   estornado_por, criado_por, postado_em, estornado_em, criado_em)
SELECT l.empresa_id, p.id, 'legado-' || l.id || '-v1',
  CASE WHEN l.origem = 'manual' THEN 'manual' ELSE 'integracao' END,
  l.historico,
  CASE WHEN l.status = 'estornado' THEN 'estornado' ELSE 'postado' END,
  l.criado_por,
  CASE WHEN l.status = 'estornado' THEN l.criado_por ELSE NULL END,
  l.criado_por,
  COALESCE(l.postado_em, l.criado_em),
  CASE WHEN l.status = 'estornado' THEN l.atualizado_em ELSE NULL END,
  l.criado_em
FROM lancamento l
LEFT JOIN periodo_contabil p ON p.empresa_id = l.empresa_id
  AND p.ano = CASE WHEN l.competencia ~ '^[0-9]{6}$'
    THEN SUBSTRING(l.competencia, 1, 4)::integer END
  AND p.mes = CASE WHEN l.competencia ~ '^[0-9]{6}$'
    THEN SUBSTRING(l.competencia, 5, 2)::integer END
WHERE l.lote_id IS NULL
ON CONFLICT (empresa_id, codigo) DO NOTHING;

UPDATE lancamento l
SET lote_id = cl.id
FROM contabil_lote cl
WHERE l.lote_id IS NULL AND cl.empresa_id = l.empresa_id
  AND cl.codigo = 'legado-' || l.id || '-v1';

INSERT INTO contabil_evento
  (lote_id, empresa_id, lancamento_id, sequencia, tipo, descricao,
   dados_depois, usuario_id, ocorrido_em)
SELECT l.lote_id, l.empresa_id, l.id, 1,
  CASE WHEN l.status = 'estornado' THEN 'estorno' ELSE 'postagem' END,
  'Migração da escrituração anterior para lote auditável',
  jsonb_build_object(
    'data', l.data, 'historico', l.historico, 'documento', l.documento,
    'origem', l.origem, 'origemId', l.origem_id
  ),
  l.criado_por, l.criado_em
FROM lancamento l
WHERE l.lote_id IS NOT NULL
ON CONFLICT (lote_id, sequencia) DO NOTHING;

COMMENT ON TABLE empresa_perfil_contabil IS
  'Configuração da escrituração profissional por empresa SN ou LP';
COMMENT ON TABLE contabil_lote IS
  'Unidade auditável de postagem, estorno e reversão de eventos contábeis';
COMMENT ON TABLE contabil_evento IS
  'Trilha imutável de eventos e alterações associadas ao lote contábil';
COMMENT ON TABLE contabil_implantacao IS
  'Processo controlado de implantação e saldos contábeis de abertura';
COMMENT ON TABLE contabil_titulo IS
  'Títulos a receber (AR) e a pagar (AP), com saldo e baixas rastreáveis';
COMMENT ON TABLE contabil_cmv_execucao IS
  'Execução reproduzível do cálculo de custo das mercadorias vendidas';
COMMENT ON TABLE contabil_fechamento_snapshot IS
  'Fotografia auditável dos saldos no fechamento de um período contábil';
COMMENT ON TABLE contabil_fechamento_reabertura IS
  'Solicitação e autorização rastreável para reabrir período fechado';
`;

async function main() {
  const { database, pool } = poolDoAlvo();
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await client.query(SQL);
    await client.query('COMMIT');
    console.log(`  ✅ tenant-089-motor_contabil_profissional_sn_lp em ${database}`);
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
    await pool.end();
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
