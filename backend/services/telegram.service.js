/**
 * Telegram — envio via Bot API (adaptado do Nexo Automação Contábil).
 * Token e chatId vêm do banco (escritório + usuário); fallback .env só para Radar Notícias.
 */
const logger = require('../utils/logger');

const API = 'https://api.telegram.org';
const LIMITE_TELEGRAM = 4096;

function dividirEmPartes(texto, limite = LIMITE_TELEGRAM) {
  if (texto.length <= limite) return [texto];
  const partes = [];
  let atual = '';
  for (const linha of texto.split('\n')) {
    if ((atual + linha + '\n').length > limite) {
      if (atual) partes.push(atual.trimEnd());
      if (linha.length > limite) {
        for (let i = 0; i < linha.length; i += limite) {
          partes.push(linha.slice(i, i + limite));
        }
        atual = '';
        continue;
      }
      atual = '';
    }
    atual += linha + '\n';
  }
  if (atual.trim()) partes.push(atual.trimEnd());
  return partes;
}

function getConfig() {
  const token = process.env.TELEGRAM_BOT_TOKEN;
  const chatId = process.env.TELEGRAM_CHAT_ID;
  return { token, chatId, configurado: Boolean(token && chatId) };
}

/**
 * @param {string} texto
 * @param {{ token?: string, chatId?: string, parseMode?: 'HTML'|'MarkdownV2', disablePreview?: boolean }} [opts]
 */
async function enviarMensagem(texto, opts = {}) {
  const env = getConfig();
  const token = opts.token || env.token;
  const chatId = opts.chatId || env.chatId;

  if (!token || !chatId) {
    logger.warn('telegram', 'token ou chatId ausente — mensagem não enviada.');
    return { ok: false, motivo: 'nao_configurado' };
  }
  if (!texto || !texto.trim()) return { ok: false, motivo: 'texto_vazio' };

  const partes = dividirEmPartes(texto);
  let enviadas = 0;
  for (const parte of partes) {
    try {
      const resp = await fetch(`${API}/bot${token}/sendMessage`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          chat_id: chatId,
          text: parte,
          parse_mode: opts.parseMode || 'HTML',
          disable_web_page_preview: opts.disablePreview !== false,
        }),
      });
      const json = await resp.json();
      if (!json.ok) {
        logger.error('telegram', `erro no envio: ${JSON.stringify(json)}`);
        return { ok: false, motivo: json.description || 'erro_api', enviadas };
      }
      enviadas += 1;
    } catch (err) {
      logger.error('telegram', `falha de rede: ${err.message}`);
      return { ok: false, motivo: err.message, enviadas };
    }
  }
  return { ok: true, enviadas };
}

function mascararToken(token) {
  if (!token || typeof token !== 'string') return null;
  const [id, secret] = token.split(':');
  if (!id || !secret) return '***';
  const fim = secret.length > 4 ? secret.slice(-4) : '****';
  return `${id.slice(0, Math.min(7, id.length))}:***${fim}`;
}

module.exports = {
  enviarMensagem,
  dividirEmPartes,
  getConfig,
  mascararToken,
};
