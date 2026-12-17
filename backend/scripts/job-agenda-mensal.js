/**
 * Job: agenda oficial (ato + planilha). Roda a partir do dia 25 de cada mês
 * até a Receita publicar os dados; quando encontrar, popula ato_declaratorio e agenda_mensal.
 *
 * Uso: node scripts/job-agenda-mensal.js
 * Ou via cron: 0 8 25-31 * * (todo dia às 8h do dia 25 ao 31)
 *
 * Lógica: se hoje >= 25, busca o PRÓXIMO mês (ex.: 25/jan -> busca fev).
 *         Se hoje < 25, busca o mês ATUAL (permite rodar manual ou backfill).
 */
const { spawn } = require('child_process');
const path = require('path');

const now = new Date();
const day = now.getDate();
const year = now.getFullYear();
let month = now.getMonth() + 1;

let targetYear = year;
if (day >= 25) {
  month += 1;
  if (month > 12) {
    month = 1;
    targetYear = year + 1;
  }
}
// Se day < 25, mantém mês atual (backfill ou teste)

const scriptPath = path.join(__dirname, 'fetch-agenda-oficial.js');
const child = spawn(process.execPath, [scriptPath, `--year=${targetYear}`, `--month=${month}`], {
  stdio: 'inherit',
  cwd: path.join(__dirname, '..'),
  env: { ...process.env, NODE_ENV: process.env.NODE_ENV || 'production' },
});

child.on('close', (code) => {
  process.exit(code ?? 0);
});

child.on('error', (err) => {
  console.error('[job-agenda-mensal] Erro ao executar fetch:', err.message);
  process.exit(1);
});
