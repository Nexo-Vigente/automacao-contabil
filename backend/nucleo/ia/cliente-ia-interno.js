/**
 * Funções Anthropic puras (sem loop) — evita dependência circular com compactação.
 */

const Anthropic = require('@anthropic-ai/sdk');
const segredos = require('../seguranca/segredos');
const modelosConsultor = require('./modelos-consultor');
const openaiCliente = require('./cliente-openai');

const MODELO_PADRAO = segredos.obter('ANTHROPIC_MODEL', 'claude-haiku-4-5');

const _clientes = new Map();
function cliente(apiKey) {
  const chave = apiKey || segredos.chaveAnthropic();
  if (!chave) throw new Error('Chave Anthropic ausente (.env ou SECRETS_FILE).');
  if (!_clientes.has(chave)) _clientes.set(chave, new Anthropic({ apiKey: chave }));
  return _clientes.get(chave);
}

async function completarTexto({ system, mensagens, maxTokens = 2000, apiKey, model }) {
  const modeloId = model || MODELO_PADRAO;
  if (modelosConsultor.provedorDe(modeloId) === 'openai') {
    return openaiCliente.completarTexto({ system, mensagens, maxTokens, apiKey, model: modeloId });
  }

  const resp = await cliente(apiKey).messages.create({
    model: modeloId,
    max_tokens: maxTokens,
    system: system || '',
    messages: mensagens,
  });
  const texto = (resp.content || [])
    .filter((b) => b.type === 'text')
    .map((b) => b.text)
    .join('');
  return {
    texto,
    tokensEntrada: resp.usage?.input_tokens || 0,
    tokensSaida: resp.usage?.output_tokens || 0,
  };
}

module.exports = { completarTexto, MODELO_PADRAO, cliente };
