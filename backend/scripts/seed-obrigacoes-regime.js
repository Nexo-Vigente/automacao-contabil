/**
 * Seed: popula obrigacoes_regime a partir dos JSONs em data/regimes/.
 * Mapeia cada obrigação para tipo: federal | estadual | municipal | trabalhista.
 * Executar após a migration 009: node scripts/seed-obrigacoes-regime.js
 */
require('dotenv').config({ path: require('path').join(__dirname, '..', '.env') });
const fs = require('fs');
const path = require('path');
const { pool } = require('../config/database');

const DATA_DIR = path.join(__dirname, '..', 'data', 'regimes');

// Regime no JSON -> regime no banco (snake_case, igual empresas.regime_tributario)
const REGIME_MAP = {
  SIMPLES_NACIONAL: 'simples_nacional',
  LUCRO_PRESUMIDO: 'lucro_presumido',
  LUCRO_REAL: 'lucro_real',
  MEI: 'mei',
};

// codigo -> tipo (federal, estadual, municipal, trabalhista)
const TIPO_POR_CODIGO = {
  PGDAS_D: 'federal',
  DAS: 'federal',
  DEFIS: 'federal',
  DCTFWEB: 'federal',
  EFD_REINF: 'federal',
  EFD_CONTRIBUICOES: 'federal',
  IRPJ_CSLL_TRIMESTRAL: 'federal',
  IRPJ_CSLL_APURACAO: 'federal',
  PIS_COFINS_CUMULATIVO: 'federal',
  PIS_COFINS_NAO_CUMULATIVO: 'federal',
  ECF: 'federal',
  ECD: 'federal',
  DASN_SIMEI: 'federal',
  DAS_MEI: 'federal',
  DIRF_SUBSTITUIDA: 'federal',
  LIVROS_E_DOCUMENTOS: 'federal',
  LALUR_LACS: 'federal',
  DESTDA: 'estadual',
  NF_E_NFC_E: 'estadual',
  EFD_ICMS_IPI: 'estadual',
  GIA_ESTADUAL: 'estadual',
  NFS_E_MUNICIPAL: 'municipal',
  LIVRO_CAIXA_MEI: 'municipal',
  NF_E_DOCUMENTOS: 'municipal',
  ALVARA_LICENCAS: 'municipal',
  ESOCIAL: 'trabalhista',
  ESOCIAL_MEI_EMPREGADO: 'trabalhista',
  GFIP_MEI: 'trabalhista',
  RAIS_MEI: 'trabalhista',
  RAIS_ESOCIAL: 'trabalhista',
  CAGED_ESOCIAL: 'trabalhista',
};

const ARQUIVOS = [
  'simples_nacional.json',
  'lucro_presumido.json',
  'lucro_real.json',
  'mei.json',
];

function getTipo(codigo) {
  return TIPO_POR_CODIGO[codigo] || 'federal';
}

async function run() {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');

    await client.query('DELETE FROM empresa_obrigacoes');
    await client.query('DELETE FROM obrigacoes_regime');

    let ordemGlobal = 0;
    for (const arquivo of ARQUIVOS) {
      const filePath = path.join(DATA_DIR, arquivo);
      if (!fs.existsSync(filePath)) {
        console.warn('Arquivo não encontrado:', filePath);
        continue;
      }
      const raw = fs.readFileSync(filePath, 'utf8');
      const data = JSON.parse(raw);
      const regimeKey = data.regime || arquivo.replace('.json', '').toUpperCase().replace(/-/g, '_');
      const regime = REGIME_MAP[regimeKey] || regimeKey.toLowerCase().replace(/-/g, '_');
      const obrigacoes = data.obrigacoes || [];
      for (let i = 0; i < obrigacoes.length; i++) {
        const o = obrigacoes[i];
        const codigo = (o.codigo || '').trim();
        if (!codigo) continue;
        const tipo = getTipo(codigo);
        ordemGlobal += 1;
        await client.query(
          `INSERT INTO obrigacoes_regime (
            regime, codigo, nome, quando_se_aplica, periodicidade, prazo, sistema,
            documento_arrecadacao, fonte, fonte_url, tipo, ordem_exibicao
          ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12)
          ON CONFLICT (regime, codigo) DO UPDATE SET
            nome = EXCLUDED.nome,
            quando_se_aplica = EXCLUDED.quando_se_aplica,
            periodicidade = EXCLUDED.periodicidade,
            prazo = EXCLUDED.prazo,
            sistema = EXCLUDED.sistema,
            documento_arrecadacao = EXCLUDED.documento_arrecadacao,
            fonte = EXCLUDED.fonte,
            fonte_url = EXCLUDED.fonte_url,
            tipo = EXCLUDED.tipo,
            ordem_exibicao = EXCLUDED.ordem_exibicao`,
          [
            regime,
            codigo,
            o.nome || codigo,
            o.quando_se_aplica || null,
            o.periodicidade || null,
            o.prazo || null,
            o.sistema || null,
            o.documento_arrecadacao || null,
            o.fonte || null,
            o.fonte_url || null,
            tipo,
            ordemGlobal,
          ]
        );
      }
      console.log('  ', arquivo, '→', obrigacoes.length, 'obrigações');
    }

    const count = await client.query('SELECT COUNT(*)::int AS total FROM obrigacoes_regime');
    console.log('Total obrigacoes_regime:', count.rows[0].total);

    await client.query('COMMIT');
    console.log('✅ Seed obrigacoes_regime concluído.');
  } catch (err) {
    await client.query('ROLLBACK');
    console.error('❌ Erro:', err.message);
    process.exit(1);
  } finally {
    client.release();
    pool.end();
  }
}

run();
