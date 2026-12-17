/**
 * Entrada do servidor: carrega a aplicação e inicia a escuta.
 * Detecta ambiente: NODE_ENV=production | development
 */
require('dotenv').config();
// Arquivos do escritório ficam em backend/storage/ (instalações antigas: move de backend/data/).
require('./utils/pastas-cliente').migrarPastasAntigas();

const app = require('./app');
const config = require('./config');
const { poolReferencia } = require('./config/database');
const knowledgeBase = require('./services/ia/knowledge-base.service');
const logger = require('./utils/logger');

const isProduction = config.nodeEnv === 'production';
const envLabel = isProduction ? 'production' : 'development';

// Ouve só este computador: nem a rede do escritório nem a do café alcançam o
// servidor, e o firewall do Windows não pergunta nada. Na VPS o Nginx também
// chega por 127.0.0.1. Só troque (HOST=0.0.0.0) se outra máquina precisar
// acessar o servidor direto, sabendo que ele passa a ficar exposto na rede.
const HOST = String(process.env.HOST || '127.0.0.1').trim();

app.listen(config.port, HOST, async () => {
  const lines = [
    `Backend Nexo Automação Contábil: http://localhost:${config.port} (ouvindo em ${HOST})`,
    `Ambiente: ${envLabel}`,
  ];

  const faltasBanco = ['DB_HOST', 'DB_PORT', 'DB_USER', 'DB_PASS', 'DB_CENTRAL', 'DB_REFERENCIA', 'DEV_TENANT']
    .filter((nome) => !String(process.env[nome] || '').trim());
  if (faltasBanco.length) {
    lines.push(`Banco: faltam ${faltasBanco.join(', ')}`);
  } else {
    try {
      await poolReferencia.query('SELECT 1');
      lines.push(`Banco compartilhado (referência): conectado (${envLabel})`);
    } catch (err) {
      lines.push(`Banco de dados: ERRO — ${err.message}`);
    }
  }

  // As chaves podem estar no .env ou no secrets.json (SECRETS_FILE): confere
  // pelo mesmo leitor que a criptografia e o login usam, senão o aviso é falso.
  const segredos = require('./nucleo/seguranca/segredos');
  if (!String(segredos.obter('ENCRYPTION_KEY') || '').trim()) {
    lines.push('Criptografia: ENCRYPTION_KEY vazia');
  }
  if (!String(segredos.obter('JWT_SECRET') || '').trim()) {
    lines.push('Sessão: JWT_SECRET vazio');
  }

  try {
    await knowledgeBase.carregar();
    lines.push('Base de conhecimento: OK');
  } catch (err) {
    lines.push('Base de conhecimento: ERRO');
  }

  const iaProvider = require('./services/ia/ia-provider.service');
  const providers = iaProvider.getProvidersDisponiveis();
  const defaultProvider = iaProvider.getDefaultProvider();
  if (providers.length > 0) {
    providers.forEach(p => {
      const padrao = p.name === defaultProvider ? ' (padrão)' : '';
      lines.push(`Provedor IA: ${p.name} - modelo ${p.model}${padrao}`);
    });
  } else {
    lines.push('Provedor IA: nenhum configurado');
  }

  const notificacoes = require('./services/notificacoes.service');
  const tg = notificacoes.iniciarAgendadorGlobal();
  if (tg.ativo) {
    const horarios = (tg.horasBr || []).map((h) => `${String(h).padStart(2, '0')}:00`).join(' e ');
    lines.push(`Telegram obrigações: ${horarios} (${tg.tz || 'America/Sao_Paulo'})`);
  } else {
    lines.push('Telegram obrigações: desligado (TELEGRAM_NOTIFY_ON_STARTUP=true para ligar)');
  }

  logger.block(lines);

  // Radar Contábil: se tabela vazia, coleta já no boot; agendador segue 2×/dia.
  // Desligar com NOTICIAS_AGENDADOR=false no .env.
  if (process.env.NOTICIAS_AGENDADOR !== 'false') {
    setTimeout(async () => {
      try {
        const noticiasSvc = require('./services/noticias.service');
        await noticiasSvc.garantirNoticiasIniciais();
        noticiasSvc.iniciarAgendadorNoticias();
      } catch (err) {
        logger.warn('noticias', `boot/agendador: ${err.message}`);
      }
    }, 3000);
  }

  // Lotes SIEG que estavam rodando antes do reinício continuam sozinhos.
  setTimeout(async () => {
    try {
      const siegLote = require('./modulos/sieg/sieg-lote.service');
      const { retomados } = await siegLote.retomarLotesPendentes();
      if (retomados) console.log(`[sieg-lote] ${retomados} lote(s) retomado(s) após o reinício`);
    } catch (err) {
      logger.warn('sieg-lote', `retomada no boot: ${err.message}`);
    }
  }, 5000);

  // Indicadores econômicos oficiais: cache compartilhado e refresh diário às 06:10 BRT.
  if (process.env.INDICADORES_BCB_AGENDADOR !== 'false') {
    const indicadores = require('./services/indicadores-economicos.service');
    const jobBcb = indicadores.iniciarAgendadorIndicadores();
    console.log(`[indicadores-bcb] agendador ${jobBcb.horario} (${jobBcb.timezone})`);
  }
});
