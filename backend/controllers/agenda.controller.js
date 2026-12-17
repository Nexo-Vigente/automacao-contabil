/**
 * Controller: agenda tributária (ato declaratório + obrigações por mês).
 */
const path = require('path');
const { spawn } = require('child_process');
const agendaService = require('../services/agenda.service');
const dashboardAgendaService = require('../services/dashboard-agenda.service');

const BACKEND_DIR = path.join(__dirname, '..');
const SCRIPT_FETCH = path.join(BACKEND_DIR, 'scripts', 'fetch-agenda-oficial.js');
const SOLICITAR_TIMEOUT_MS = 120000;
const SOLICITAR_MAX_BUFFER = 2 * 1024 * 1024; // 2MB, equivalente ao maxBuffer do spawnSync anterior

// 🔒 Lock single-flight em memória: só uma importação de agenda por vez no processo.
// spawnSync travava o event loop inteiro (pior ainda); com spawn assíncrono o event loop
// segue livre, mas ainda não queremos dois `fetch-agenda-oficial.js` concorrentes.
let solicitarEmAndamento = false;

/**
 * Roda o script fetch-agenda-oficial.js de forma assíncrona (spawn), com timeout,
 * captura de stdout+stderr limitada a SOLICITAR_MAX_BUFFER e resultado equivalente
 * ao antigo spawnSync: { status, signal, timedOut, stdout, stderr }.
 */
function runFetchAgenda(year, month) {
  return new Promise((resolve) => {
    const child = spawn(
      process.execPath,
      [SCRIPT_FETCH, '--year=' + year, '--month=' + month, '--force'],
      { cwd: BACKEND_DIR }
    );

    let stdout = '';
    let stderr = '';
    let stdoutBytes = 0;
    let stderrBytes = 0;
    let timedOut = false;
    let settled = false;

    const timer = setTimeout(() => {
      timedOut = true;
      child.kill('SIGTERM');
    }, SOLICITAR_TIMEOUT_MS);

    child.stdout.on('data', (chunk) => {
      stdoutBytes += chunk.length;
      if (stdoutBytes <= SOLICITAR_MAX_BUFFER) stdout += chunk.toString('utf8');
    });
    child.stderr.on('data', (chunk) => {
      stderrBytes += chunk.length;
      if (stderrBytes <= SOLICITAR_MAX_BUFFER) stderr += chunk.toString('utf8');
    });

    child.on('error', (err) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve({ status: null, signal: null, timedOut: false, stdout, stderr, error: err });
    });

    child.on('close', (code, signal) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve({ status: code, signal, timedOut, stdout, stderr });
    });
  });
}

/**
 * GET /api/agenda/mes?year=2026&month=1&origem=tributos|declaracoes
 * Retorna ato declaratório e obrigações do mês. origem opcional: tributos, declaracoes ou omitido (todos).
 */
async function getMes(req, res) {
  const year = req.query.year != null ? parseInt(req.query.year, 10) : new Date().getFullYear();
  const month = req.query.month != null ? parseInt(req.query.month, 10) : new Date().getMonth() + 1;
  const origem = typeof req.query.origem === 'string' ? req.query.origem.trim().toLowerCase() : null;
  if (isNaN(year) || isNaN(month) || month < 1 || month > 12) {
    return res.status(400).json({ error: 'Parâmetros year e month inválidos.' });
  }
  const origemValida = origem === 'tributos' || origem === 'declaracoes' ? origem : undefined;
  try {
    const [ato, obrigacoes] = await Promise.all([
      agendaService.getAtoPorMes(year, month),
      agendaService.getObrigacoesPorMes(year, month, origemValida),
    ]);
    return res.json({ year, month, ato, obrigacoes });
  } catch (err) {
    console.error('[Agenda] Erro ao buscar mês:', err.message);
    return res.status(500).json({ error: 'Erro ao buscar agenda do mês.' });
  }
}

/**
 * GET /api/agenda/meses
 * Lista anos/meses disponíveis (para o filtro).
 */
async function getMesesDisponiveis(req, res) {
  try {
    const meses = await agendaService.getMesesDisponiveis();
    return res.json(meses);
  } catch (err) {
    console.error('[Agenda] Erro ao listar meses:', err.message);
    return res.status(500).json({ error: 'Erro ao listar meses disponíveis.' });
  }
}

/**
 * GET /api/agenda/lista
 * Lista meses no intervalo (ano-1 até ano+1) com flag disponivel.
 */
async function getLista(req, res) {
  try {
    const meses = await agendaService.getListaMeses();
    return res.json({ meses });
  } catch (err) {
    console.error('[Agenda] Erro ao listar:', err.message);
    return res.status(500).json({ error: 'Erro ao listar meses.' });
  }
}

/**
 * POST /api/agenda/solicitar
 * Body: { year, month }. Dispara o fetch oficial (ato + planilha) para o mês.
 */
const MESES_NOME = ['janeiro', 'fevereiro', 'março', 'abril', 'maio', 'junho', 'julho', 'agosto', 'setembro', 'outubro', 'novembro', 'dezembro'];

async function solicitar(req, res) {
  const year = req.body?.year != null ? parseInt(req.body.year, 10) : null;
  const month = req.body?.month != null ? parseInt(req.body.month, 10) : null;
  if (year == null || month == null || isNaN(year) || isNaN(month) || month < 1 || month > 12) {
    return res.status(400).json({ error: 'Envie year e month no body (ex.: { "year": 2026, "month": 2 }).' });
  }

  const mesLabel = MESES_NOME[month - 1] || month;

  if (solicitarEmAndamento) {
    console.warn(`[Agenda solicitar] Rejeitado (409): ${year}/${month} (${mesLabel}) — já existe uma importação em andamento.`);
    return res.status(409).json({
      error: 'Já existe uma importação de agenda em andamento. Aguarde.',
    });
  }
  solicitarEmAndamento = true;

  console.log(`[Agenda solicitar] Iniciando: ${year}/${month} (${mesLabel})`);

  try {
    const child = await runFetchAgenda(year, month);

    if (child.error) {
      // Falha ao sequer iniciar o processo filho (ex.: ENOENT) — mesmo tratamento
      // que o antigo catch(err) de spawnSync.
      throw child.error;
    }

    if (child.status === 0) {
      console.log(`[Agenda solicitar] Sucesso: ${year}/${month} (${mesLabel}) — ato e planilha importados.`);
      return res.json({ success: true, year, month });
    }

    // Parcial (exit 2): o Ato saiu, mas a Receita ainda não publicou a planilha de obrigações do mês.
    if (child.status === 2) {
      console.warn(`[Agenda solicitar] Parcial: ${year}/${month} (${mesLabel}) — Ato publicado, planilha de obrigações ainda não.`);
      return res.status(200).json({
        success: false,
        parcial: true,
        year,
        month,
        aviso: `O Ato Declaratório de ${mesLabel}/${year} já foi publicado, mas a Receita Federal ainda não liberou a planilha de obrigações deste mês. Tente novamente em alguns dias.`,
      });
    }

    // Junta stderr+stdout: se só stderr tiver ruído, o || antigo descartava o log útil do script.
    const raw = String([child.stderr, child.stdout].filter(Boolean).join('\n') || 'Script terminou sem sucesso.').slice(0, 600);
    const aindaSemPublicacao = /Página ainda sem|Ato Declaratório|Anexo.*obrigações acessórias|Tentar novamente|HTTP 404|página não existe/i.test(raw);
    const errorMsg = aindaSemPublicacao
      ? 'A Receita Federal ainda não publicou o ato ou a planilha para este mês. Tente novamente em outro momento.'
      : 'Falha ao importar agenda.';

    if (child.signal) {
      console.error(`[Agenda solicitar] Falha: ${year}/${month} (${mesLabel}) — script interrompido (signal: ${child.signal}).`);
    } else if (child.timedOut) {
      console.error(`[Agenda solicitar] Falha: ${year}/${month} (${mesLabel}) — timeout (${SOLICITAR_TIMEOUT_MS}ms).`);
    } else if (aindaSemPublicacao) {
      console.warn(`[Agenda solicitar] Falha: ${year}/${month} (${mesLabel}) — Receita ainda não publicou ato/planilha para este mês.`);
    } else {
      console.error(`[Agenda solicitar] Falha: ${year}/${month} (${mesLabel}) — saída do script:`, raw);
    }

    return res.status(502).json({ error: errorMsg, detalhe: aindaSemPublicacao ? undefined : raw });
  } catch (err) {
    console.error(`[Agenda solicitar] Erro: ${year}/${month} (${mesLabel}) —`, err.message);
    return res.status(500).json({ error: 'Erro ao solicitar agenda.' });
  } finally {
    solicitarEmAndamento = false;
  }
}

/**
 * GET /api/agenda/declaracoes-por-regime?year=2026&month=6
 * Agenda Receita (Declarações) agrupada por regime — sem cruzamento com carteira.
 */
async function getDeclaracoesPorRegime(req, res) {
  const year = req.query.year != null ? parseInt(req.query.year, 10) : new Date().getFullYear();
  const month = req.query.month != null ? parseInt(req.query.month, 10) : new Date().getMonth() + 1;
  if (isNaN(year) || isNaN(month) || month < 1 || month > 12) {
    return res.status(400).json({ error: 'Parâmetros year e month inválidos.' });
  }
  try {
    const data = await dashboardAgendaService.getAgendaPorRegime(year, month);
    return res.json(data);
  } catch (err) {
    console.error('[Agenda] Erro ao agrupar declarações por regime:', err.message);
    return res.status(err.status || 500).json({ error: err.message || 'Erro ao carregar agenda.' });
  }
}

module.exports = {
  getMes,
  getMesesDisponiveis,
  getLista,
  solicitar,
  getDeclaracoesPorRegime,
};
