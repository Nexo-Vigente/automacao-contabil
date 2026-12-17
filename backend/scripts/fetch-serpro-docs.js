#!/usr/bin/env node
/**
 * Baixa páginas principais da documentação Serpro Integra Contador como .txt
 * Uso: node scripts/fetch-serpro-docs.js
 */
const fs = require('fs');
const path = require('path');
const fetch = require('node-fetch');

const OUT_DIR = path.join(__dirname, '../data/serpro');

const PAGES = [
  { file: 'INTRO.txt', url: 'https://apicenter.estaleiro.serpro.gov.br/documentacao/api-integra-contador/pt/integra_contador/' },
  { file: 'QUICK_START_AUTENTICACAO.txt', url: 'https://apicenter.estaleiro.serpro.gov.br/documentacao/api-integra-contador/pt/quick_start/' },
  { file: 'CATALOGO_SERVICOS_URL.txt', url: 'https://apicenter.estaleiro.serpro.gov.br/documentacao/api-integra-contador/pt/catalogo_de_servicos/' },
  { file: 'FAQ.txt', url: 'https://apicenter.estaleiro.serpro.gov.br/documentacao/api-integra-contador/pt/faq/' },
  { file: 'SOLUCOES_VISAO_GERAL.txt', url: 'https://apicenter.estaleiro.serpro.gov.br/documentacao/api-integra-contador/pt/solucoes/' },
  { file: 'SITFIS_SOLICITAR_PROTOCOLO.txt', url: 'https://apicenter.estaleiro.serpro.gov.br/documentacao/api-integra-contador/pt/solucoes/integra-sitfis/sitfis/servicos/apoiar_relatorio/' },
  { file: 'SERVICOS_VS_PROCURACOES.txt', url: 'https://apicenter.estaleiro.serpro.gov.br/documentacao/api-integra-contador/pt/servicos_vs_procuracoes/' },
];

function htmlToText(html) {
  return html
    .replace(/<script[\s\S]*?<\/script>/gi, '')
    .replace(/<style[\s\S]*?<\/style>/gi, '')
    .replace(/<\/(p|div|h[1-6]|li|tr|br)>/gi, '\n')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/\s+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .replace(/[ \t]{2,}/g, ' ')
    .trim();
}

async function main() {
  fs.mkdirSync(OUT_DIR, { recursive: true });

  for (const { file, url } of PAGES) {
    process.stdout.write(`Fetching ${file}... `);
    try {
      const res = await fetch(url, {
        headers: { 'User-Agent': 'NexoAutomacaoContabil/1.0', Accept: 'text/html' },
      });
      const html = await res.text();
      const text = `# Fonte: ${url}\n# Baixado: ${new Date().toISOString()}\n# HTTP ${res.status}\n\n${htmlToText(html)}`;
      fs.writeFileSync(path.join(OUT_DIR, file), text, 'utf8');
      console.log('ok');
    } catch (err) {
      console.log('erro:', err.message);
    }
  }

  console.log(`\nArquivos em: ${OUT_DIR}`);
}

main();
