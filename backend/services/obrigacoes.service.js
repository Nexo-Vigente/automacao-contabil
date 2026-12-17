/**
 * Serviço: obrigações acessórias por regime.
 * Usa tabelas obrigacoes_regime e empresa_obrigacoes (migration 009).
 * JSONs em data/regimes/ são a fonte; ao vincular, carrega em obrigacoes_regime se vazio.
 */
const fs = require('fs');
const path = require('path');
const { pool } = require('../config/database');
const { decryptSensitiveFields } = require('../utils/encryptFields');
const { assertEmpresaExiste } = require('../utils/carteiraEscritorio');

const DATA_REGIMES = path.join(__dirname, '..', 'data', 'regimes');

const TIPO_POR_CODIGO = {
  PGDAS_D: 'federal', DAS: 'federal', DEFIS: 'federal', DCTFWEB: 'federal',
  EFD_REINF: 'federal', EFD_CONTRIBUICOES: 'federal', IRPJ_CSLL_TRIMESTRAL: 'federal',
  IRPJ_CSLL_APURACAO: 'federal', PIS_COFINS_CUMULATIVO: 'federal', PIS_COFINS_NAO_CUMULATIVO: 'federal',
  ECF: 'federal', ECD: 'federal', DASN_SIMEI: 'federal', DAS_MEI: 'federal',
  DIRF_SUBSTITUIDA: 'federal', LIVROS_E_DOCUMENTOS: 'federal', LALUR_LACS: 'federal',
  DIRBI: 'federal', PERDCOMP_WEB: 'federal', LIVROS_ESCRITURACAO: 'federal',
  DEMONSTRACOES_CONTABEIS: 'federal', LIVROS_ESCRITURACAO_COMPLETA: 'federal',
  DESTDA: 'estadual', NF_E_NFC_E: 'estadual', EFD_ICMS_IPI: 'estadual', GIA_ESTADUAL: 'estadual',
  NFS_E_MUNICIPAL: 'municipal', LIVRO_CAIXA_MEI: 'municipal', NF_E_DOCUMENTOS: 'municipal', ALVARA_LICENCAS: 'municipal',
  ESOCIAL: 'trabalhista', ESOCIAL_MEI_EMPREGADO: 'trabalhista', GFIP_MEI: 'trabalhista',
  RAIS_MEI: 'trabalhista', RAIS_ESOCIAL: 'trabalhista', CAGED_ESOCIAL: 'trabalhista',
};

function getTipo(codigo) {
  return TIPO_POR_CODIGO[codigo] || 'federal';
}

/**
 * Carrega obrigações do JSON do regime em obrigacoes_regime (se vazio).
 * @returns {Promise<boolean>} true se carregou algo
 */
async function carregarRegimeNoBanco(regimeNorm, q) {
  const filePath = path.join(DATA_REGIMES, `${regimeNorm}.json`);
  if (!fs.existsSync(filePath)) return false;
  let data;
  try {
    data = JSON.parse(fs.readFileSync(filePath, 'utf8'));
  } catch (_) {
    return false;
  }
  const obrigacoes = data.obrigacoes || [];
  if (obrigacoes.length === 0) return false;
  const maxOrdem = await q(
    'SELECT COALESCE(MAX(ordem_exibicao), 0)::int AS ordem FROM obrigacoes_regime'
  );
  let ordem = maxOrdem.rows[0]?.ordem ?? 0;
  for (const o of obrigacoes) {
    const codigo = (o.codigo || '').trim();
    if (!codigo) continue;
    ordem += 1;
    const tipo = getTipo(codigo);
    await q(
      `INSERT INTO obrigacoes_regime (
        regime, codigo, nome, quando_se_aplica, periodicidade, prazo, sistema,
        documento_arrecadacao, fonte, fonte_url, tipo, ordem_exibicao
      ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12)
      ON CONFLICT (regime, codigo) DO UPDATE SET
        nome = EXCLUDED.nome, quando_se_aplica = EXCLUDED.quando_se_aplica,
        periodicidade = EXCLUDED.periodicidade, prazo = EXCLUDED.prazo,
        sistema = EXCLUDED.sistema, documento_arrecadacao = EXCLUDED.documento_arrecadacao,
        fonte = EXCLUDED.fonte, fonte_url = EXCLUDED.fonte_url,
        tipo = EXCLUDED.tipo, ordem_exibicao = EXCLUDED.ordem_exibicao`,
      [
        regimeNorm, codigo, o.nome || codigo, o.quando_se_aplica || null, o.periodicidade || null, o.prazo || null,
        o.sistema || null, o.documento_arrecadacao || null, o.fonte || null, o.fonte_url || null, tipo, ordem,
      ]
    );
  }
  return true;
}

/**
 * Vincula à empresa todas as obrigações do regime.
 * Se obrigacoes_regime estiver vazia, carrega do JSON e depois insere em empresa_obrigacoes.
 * @returns {Promise<number>} Quantidade de obrigações vinculadas (inseridas em empresa_obrigacoes)
 */
async function vincularObrigacoesParaEmpresa(empresaId, regime, dbClient = null) {
  const q = dbClient ? dbClient.query.bind(dbClient) : pool.query.bind(pool);
  const regimeNorm = (regime || '').toLowerCase().trim().replace(/\s+/g, '_');
  if (!regimeNorm) return 0;

  let result = await q(
    'SELECT id FROM obrigacoes_regime WHERE regime = $1 ORDER BY ordem_exibicao',
    [regimeNorm]
  );
  if (result.rows.length === 0) {
    const carregou = await carregarRegimeNoBanco(regimeNorm, q);
    if (carregou) {
      result = await q(
        'SELECT id FROM obrigacoes_regime WHERE regime = $1 ORDER BY ordem_exibicao',
        [regimeNorm]
      );
    }
  }
  if (result.rows.length === 0) return 0;

  let inseridas = 0;
  for (const row of result.rows) {
    const ins = await q(
      `INSERT INTO empresa_obrigacoes (empresa_id, obrigacao_id, ativo) VALUES ($1, $2, true)
       ON CONFLICT (empresa_id, obrigacao_id) DO NOTHING RETURNING id`,
      [empresaId, row.id]
    );
    if (ins.rowCount > 0) inseridas += 1;
  }
  return inseridas;
}

/**
 * Lista obrigações da empresa por regime (direto de obrigacoes_regime).
 * Sem vínculo: pega regime da empresa → busca obrigacoes_regime daquele regime.
 * Para novas obrigações/prazos: editar JSON + rodar seed → frontend puxa automaticamente.
 */
async function listarPorEmpresa(empresaId, userId) {
  try {
    await assertEmpresaExiste(empresaId);
  } catch {
    return [];
  }

  const empRow = await pool.query(
    'SELECT regime_tributario FROM empresas WHERE id = $1',
    [empresaId]
  );
  if (empRow.rows.length === 0) return [];

  const dec = decryptSensitiveFields('empresas', { regime_tributario: empRow.rows[0].regime_tributario });
  const regimeRaw = dec.regime_tributario || empRow.rows[0].regime_tributario;
  const regime = (regimeRaw || '').toLowerCase().trim().replace(/\s+/g, '_');
  if (!regime) return [];

  let result = await pool.query(
    `SELECT o.id, o.codigo, o.nome, o.tipo, o.periodicidade, o.prazo, o.quando_se_aplica, o.sistema, o.documento_arrecadacao
     FROM obrigacoes_regime o WHERE o.regime = $1 ORDER BY
       CASE o.tipo WHEN 'federal' THEN 1 WHEN 'estadual' THEN 2 WHEN 'municipal' THEN 3 WHEN 'trabalhista' THEN 4 ELSE 5 END,
       o.ordem_exibicao, o.nome`,
    [regime]
  );
  if (result.rows.length === 0) {
    await carregarRegimeNoBanco(regime, pool.query.bind(pool));
    result = await pool.query(
    `SELECT o.id, o.codigo, o.nome, o.tipo, o.periodicidade, o.prazo, o.quando_se_aplica, o.sistema, o.documento_arrecadacao
     FROM obrigacoes_regime o
     WHERE o.regime = $1 ORDER BY
       CASE o.tipo WHEN 'federal' THEN 1 WHEN 'estadual' THEN 2 WHEN 'municipal' THEN 3 WHEN 'trabalhista' THEN 4 ELSE 5 END,
       o.ordem_exibicao, o.nome`,
      [regime]
    );
  }

  return result.rows;
}

module.exports = {
  vincularObrigacoesParaEmpresa,
  listarPorEmpresa,
};
