const { resolveDb } = require('../../utils/resolveDb');
const { encryptSensitiveFields, decryptSensitiveFields } = require('../../utils/encryptFields');

const CAMPOS = [
  'atividade_descricao', 'municipio', 'uf', 'mei_ocupacao_id', 'nbs_codigo', 'cnae',
  'profissao_regulamentada', 'profissao_regulamentada_id', 'conselho_profissional',
  'registro_profissional', 'ano_simulacao', 'receita_mensal', 'percentual_receita_pj',
  'despesas_mensais', 'despesas_creditaveis_mensais', 'outras_rendas_mensais', 'dependentes',
  'contribui_inss', 'inss_base_mensal', 'anexo_simples', 'percentual_folha',
  'iss_percentual', 'presuncao_irpj_percentual', 'presuncao_csll_percentual', 'observacoes',
];

function numero(valor, campo, { min = 0, max = Number.MAX_SAFE_INTEGER } = {}) {
  if (valor == null || String(valor).trim() === '') return null;
  const n = Number(String(valor).replace(',', '.'));
  if (!Number.isFinite(n) || n < min || n > max) {
    const err = new Error(`${campo} inválido.`);
    err.status = 400;
    throw err;
  }
  return Math.round(n * 100) / 100;
}

function normalizar(body = {}) {
  const out = {};
  for (const campo of CAMPOS) {
    if (body[campo] === undefined) continue;
    out[campo] = body[campo];
  }
  out.atividade_descricao = String(out.atividade_descricao || '').trim().slice(0, 240);
  out.municipio = String(out.municipio || '').trim().slice(0, 120);
  out.uf = String(out.uf || '').trim().toUpperCase().slice(0, 2);
  out.profissao_regulamentada = out.profissao_regulamentada === true;
  out.conselho_profissional = String(out.conselho_profissional || '').trim().slice(0, 80);
  out.registro_profissional = String(out.registro_profissional || '').trim().slice(0, 60);
  out.mei_ocupacao_id = String(out.mei_ocupacao_id || '').trim().slice(0, 30);
  out.nbs_codigo = String(out.nbs_codigo || '').trim().slice(0, 20);
  out.cnae = String(out.cnae || '').replace(/\D/g, '').slice(0, 7);
  out.profissao_regulamentada_id = String(out.profissao_regulamentada_id || '').trim().slice(0, 80);
  out.ano_simulacao = Math.min(2033, Math.max(2027, Number(out.ano_simulacao) || 2027));
  out.receita_mensal = numero(out.receita_mensal, 'Receita mensal');
  out.percentual_receita_pj = numero(out.percentual_receita_pj, 'Percentual de clientes PJ', { max: 100 });
  out.despesas_mensais = numero(out.despesas_mensais, 'Despesas mensais');
  out.despesas_creditaveis_mensais = numero(out.despesas_creditaveis_mensais, 'Despesas creditáveis');
  out.outras_rendas_mensais = numero(out.outras_rendas_mensais, 'Outras rendas mensais');
  out.dependentes = Math.min(99, Math.max(0, Math.trunc(Number(out.dependentes) || 0)));
  out.contribui_inss = ['nao', 'simplificado', 'normal', 'empresa', 'outro_vinculo', 'teto'].includes(out.contribui_inss)
    ? out.contribui_inss : 'nao';
  out.inss_base_mensal = numero(out.inss_base_mensal, 'Base mensal do INSS');
  out.anexo_simples = ['I', 'II', 'III', 'IV', 'V'].includes(String(out.anexo_simples || '').toUpperCase())
    ? String(out.anexo_simples).toUpperCase() : 'III';
  out.percentual_folha = numero(out.percentual_folha, 'Percentual de folha', { max: 100 });
  out.iss_percentual = numero(out.iss_percentual, 'ISS', { max: 5 });
  out.presuncao_irpj_percentual = numero(out.presuncao_irpj_percentual, 'Presunção do IRPJ', { max: 100 });
  out.presuncao_csll_percentual = numero(out.presuncao_csll_percentual, 'Presunção da CSLL', { max: 100 });
  out.observacoes = String(out.observacoes || '').trim().slice(0, 2000);
  return out;
}

async function buscar(empresaId, { dbPool } = {}) {
  const db = resolveDb({ dbPool });
  const { rows } = await db.query(
    'SELECT dados_json, atualizado_em FROM empresa_reforma_cnpj_tech_config WHERE empresa_id = $1',
    [empresaId],
  );
  if (!rows[0]) return { dados: {}, atualizado_em: null };
  const dec = decryptSensitiveFields('empresa_reforma_cnpj_tech_config', rows[0]);
  let dados = {};
  try { dados = JSON.parse(dec.dados_json || '{}'); } catch (_) {}
  return { dados, atualizado_em: rows[0].atualizado_em };
}

async function salvar(empresaId, userId, body, { dbPool } = {}) {
  const db = resolveDb({ dbPool });
  const dados = normalizar(body);
  const enc = encryptSensitiveFields('empresa_reforma_cnpj_tech_config', {
    dados_json: JSON.stringify(dados),
  });
  const { rows } = await db.query(
    `INSERT INTO empresa_reforma_cnpj_tech_config
       (empresa_id, dados_json, atualizado_por, atualizado_em)
     VALUES ($1, $2, $3, NOW())
     ON CONFLICT (empresa_id) DO UPDATE SET
       dados_json = EXCLUDED.dados_json,
       atualizado_por = EXCLUDED.atualizado_por,
       atualizado_em = NOW()
     RETURNING atualizado_em`,
    [empresaId, enc.dados_json, userId || null],
  );
  return { dados, atualizado_em: rows[0]?.atualizado_em || null };
}

module.exports = { buscar, salvar, normalizar };
