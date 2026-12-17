#!/usr/bin/env node
/**
 * Liga a tela (next dev) com limite de memória, igual no Mac, Linux e Windows.
 *
 * O formato `NODE_OPTIONS='...' next dev` só funciona no Mac/Linux; no Windows o
 * npm roda os scripts pelo cmd.exe, que não entende essa sintaxe. Aqui o limite vai
 * em NODE_OPTIONS pelo próprio Node, e o Next o repassa ao processo que compila.
 *
 * Uso: node scripts/next-dev.js <memória em MB> [argumentos do next dev]
 */
const { spawn } = require('child_process');

const [memoria, ...args] = process.argv.slice(2);
const mb = Number(memoria);
if (!Number.isInteger(mb) || mb < 512) {
  console.error('Uso: node scripts/next-dev.js <memória em MB> [argumentos do next dev]');
  process.exit(1);
}

const opcoes = String(process.env.NODE_OPTIONS || '')
  .split(/\s+/)
  .filter((o) => o && !/^--max[-_]old[-_]space[-_]size/.test(o));
opcoes.push(`--max-old-space-size=${mb}`);

const next = require.resolve('next/dist/bin/next');
const filho = spawn(process.execPath, [next, 'dev', ...args], {
  stdio: 'inherit',
  env: { ...process.env, NODE_OPTIONS: opcoes.join(' ') },
});

for (const sinal of ['SIGINT', 'SIGTERM']) {
  process.on(sinal, () => filho.kill(sinal));
}
filho.on('exit', (codigo, sinal) => {
  if (sinal) process.kill(process.pid, sinal);
  else process.exit(codigo ?? 0);
});
