/**
 * Config Consultor IA por escritório (modelo, limite USD, chaves API no banco central).
 */
const {
  encryptSensitiveFields,
  decryptSensitiveFields,
} = require('../../utils/encryptFields');
const modelosConsultor = require('../../nucleo/ia/modelos-consultor');
const segredos = require('../../nucleo/seguranca/segredos');
const { limparCacheTenant } = require('../../nucleo/tenant/resolver-tenant');

function maskSecret(value, visible = 4) {
  const s = String(value || '').trim();
  if (!s) return null;
  if (s.length <= visible * 2) return '***';
  return `${s.slice(0, visible)}…${s.slice(-visible)}`;
}

function registrarChavesNoSegredos(slug, rowDecrypted) {
  segredos.registrarChavesDb(slug, {
    anthropic: rowDecrypted.anthropic_api_key || null,
    openai: rowDecrypted.openai_api_key || null,
  });
}

async function obterConfig(centralPool, escritorioId, slug) {
  const res = await centralPool.query(
    `SELECT consultor_modelo, consultor_limite_usd, anthropic_api_key, openai_api_key
     FROM escritorios WHERE id = $1 LIMIT 1`,
    [escritorioId]
  );
  const raw = res.rows[0] || {};
  const dec = decryptSensitiveFields('escritorios', { ...raw });
  registrarChavesNoSegredos(slug, dec);

  const anthropicDb = !!(dec.anthropic_api_key && String(dec.anthropic_api_key).trim());
  const openaiDb = !!(dec.openai_api_key && String(dec.openai_api_key).trim());
  const anthropicEnv = segredos.temChavePropria(slug);
  const openaiEnv = segredos.temChaveOpenaiPropria(slug);

  return {
    consultorModelo: raw.consultor_modelo || modelosConsultor.PADRAO,
    consultorLimiteUsd: raw.consultor_limite_usd != null ? Number(raw.consultor_limite_usd) : null,
    chaves: {
      anthropicConfigurada: anthropicDb || anthropicEnv || !!segredos.chaveAnthropic(slug),
      openaiConfigurada: openaiDb || openaiEnv || !!segredos.chaveOpenai(slug),
      anthropicNoBanco: anthropicDb,
      openaiNoBanco: openaiDb,
      /** Chaves completas do escritório — visíveis para o dono. */
      anthropicApiKey: anthropicDb ? String(dec.anthropic_api_key).trim() : '',
      openaiApiKey: openaiDb ? String(dec.openai_api_key).trim() : '',
      anthropicMascarada: anthropicDb ? maskSecret(dec.anthropic_api_key) : null,
      openaiMascarada: openaiDb ? maskSecret(dec.openai_api_key) : null,
      usaChaveGlobalAnthropic: !anthropicDb && !anthropicEnv,
      usaChaveGlobalOpenai: !openaiDb && !openaiEnv,
    },
    modelosDisponiveis: modelosConsultor.listarComChaves(slug),
  };
}

async function salvarConfig(centralPool, escritorioId, slug, payload = {}) {
  const atualRes = await centralPool.query(
    `SELECT consultor_modelo, consultor_limite_usd, anthropic_api_key, openai_api_key
     FROM escritorios WHERE id = $1 LIMIT 1`,
    [escritorioId]
  );
  const atualRaw = atualRes.rows[0] || {};
  const atualDec = decryptSensitiveFields('escritorios', { ...atualRaw });

  const patch = {};

  if (payload.consultorModelo != null) {
    const modelo = modelosConsultor.validar(String(payload.consultorModelo).trim());
    patch.consultor_modelo = modelo.id;
  }

  if (payload.consultorLimiteUsd !== undefined) {
    const n = Number(payload.consultorLimiteUsd);
    if (Number.isNaN(n) || n < 0) {
      const err = new Error('Limite USD inválido (use 0 para ilimitado).');
      err.status = 400;
      throw err;
    }
    patch.consultor_limite_usd = n;
  }

  const anthropicKey = String(payload.anthropicApiKey || '').trim();
  if (anthropicKey) {
    patch.anthropic_api_key = anthropicKey;
  }

  const openaiKey = String(payload.openaiApiKey || '').trim();
  if (openaiKey) {
    patch.openai_api_key = openaiKey;
  }

  if (payload.removerAnthropicKey) {
    patch.anthropic_api_key = null;
  }
  if (payload.removerOpenaiKey) {
    patch.openai_api_key = null;
  }

  if (!Object.keys(patch).length) {
    return obterConfig(centralPool, escritorioId, slug);
  }

  const sets = [];
  const vals = [escritorioId];
  let i = 2;

  if (patch.consultor_modelo !== undefined) {
    sets.push(`consultor_modelo = $${i++}`);
    vals.push(patch.consultor_modelo);
  }
  if (patch.consultor_limite_usd !== undefined) {
    sets.push(`consultor_limite_usd = $${i++}`);
    vals.push(patch.consultor_limite_usd);
  }

  const encPatch = encryptSensitiveFields('escritorios', {
    anthropic_api_key: patch.anthropic_api_key,
    openai_api_key: patch.openai_api_key,
  });

  if (patch.anthropic_api_key !== undefined) {
    sets.push(`anthropic_api_key = $${i++}`);
    vals.push(encPatch.anthropic_api_key ?? null);
  }
  if (patch.openai_api_key !== undefined) {
    sets.push(`openai_api_key = $${i++}`);
    vals.push(encPatch.openai_api_key ?? null);
  }

  await centralPool.query(
    `UPDATE escritorios SET ${sets.join(', ')}, updated_at = NOW() WHERE id = $1`,
    vals
  );

  limparCacheTenant();
  return obterConfig(centralPool, escritorioId, slug);
}

/**
 * Testa se a chave Anthropic ou OpenAI responde (lista modelos).
 * Usa a chave do body, ou a do banco, ou a da plataforma.
 * @param {import('pg').Pool} centralPool
 * @param {number} escritorioId
 * @param {string} slug
 * @param {{ provedor: 'anthropic'|'openai', apiKey?: string }} payload
 */
async function testarChave(centralPool, escritorioId, slug, payload = {}) {
  const provedor = String(payload.provedor || '').toLowerCase();
  if (provedor !== 'anthropic' && provedor !== 'openai') {
    const err = new Error('Informe o provedor: anthropic ou openai.');
    err.status = 400;
    throw err;
  }

  const atual = await obterConfig(centralPool, escritorioId, slug);
  let chave = String(payload.apiKey || '').trim();
  if (!chave) {
    chave =
      provedor === 'anthropic'
        ? atual.chaves.anthropicApiKey || segredos.chaveAnthropic(slug) || ''
        : atual.chaves.openaiApiKey || segredos.chaveOpenai(slug) || '';
  }
  if (!chave) {
    const err = new Error(
      provedor === 'anthropic'
        ? 'Nenhuma chave Anthropic para testar. Cole a chave no campo.'
        : 'Nenhuma chave OpenAI para testar. Cole a chave no campo.'
    );
    err.status = 400;
    throw err;
  }

  try {
    if (provedor === 'anthropic') {
      const modelosApi = require('../../nucleo/ia/modelos-api');
      modelosApi.limparCache(chave);
      const ids = await modelosApi.buscarIds(chave);
      return {
        ok: true,
        provedor,
        modelos: ids.size,
        mensagem: `Anthropic OK — ${ids.size} modelo(s) na conta.`,
      };
    }
    const openaiApi = require('../../nucleo/ia/modelos-openai-api');
    openaiApi.limparCache(chave);
    const ids = await openaiApi.buscarIds(chave);
    return {
      ok: true,
      provedor,
      modelos: ids.size,
      mensagem: `OpenAI OK — ${ids.size} modelo(s) na conta.`,
    };
  } catch (e) {
    const msg = e?.message || String(e);
    const err = new Error(
      provedor === 'anthropic'
        ? `Anthropic falhou: ${msg}`
        : `OpenAI falhou: ${msg}`
    );
    err.status = 400;
    throw err;
  }
}

module.exports = {
  obterConfig,
  salvarConfig,
  testarChave,
  registrarChavesNoSegredos,
};
