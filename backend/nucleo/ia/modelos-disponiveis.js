/**
 * Busca IDs disponiveis nas APIs Anthropic + OpenAI (com cache).
 */

const modelosApi = require('./modelos-api');
const modelosOpenaiApi = require('./modelos-openai-api');
const segredos = require('../seguranca/segredos');

async function buscarIdsPorProvedor(slug) {
  const anthropicKey = segredos.chaveAnthropic(slug);
  const openaiKey = segredos.chaveOpenai(slug);

  const [anthropic, openai] = await Promise.all([
    anthropicKey ? modelosApi.buscarIds(anthropicKey).catch(() => new Set()) : Promise.resolve(new Set()),
    openaiKey ? modelosOpenaiApi.buscarIds(openaiKey).catch(() => new Set()) : Promise.resolve(new Set()),
  ]);

  return { anthropic, openai };
}

module.exports = { buscarIdsPorProvedor };
