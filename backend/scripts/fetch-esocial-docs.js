#!/usr/bin/env node
/**
 * Baixa documentação oficial e-Social (gov.br) como .txt, .pdf e .zip
 * Uso: node backend/scripts/fetch-esocial-docs.js
 */
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');
const fetch = require('node-fetch');

const OUT_DIR = path.join(__dirname, '../data/esocial');
const BASE = 'https://www.gov.br/esocial/pt-br';

const HTML_PAGES = [
  { file: 'INTRO_DOCUMENTACAO_TECNICA.txt', url: `${BASE}/documentacao-tecnica` },
  { file: 'AMBIENTE_PRODUCAO_RESTRITA.txt', url: `${BASE}/acesso-ao-sistema/ambiente-de-producao-restrita` },
  { file: 'ASSINATURA_DIGITAL_PROCURACAO.txt', url: `${BASE}/acesso-ao-sistema/orientacoes-assinatura-digital-e-procuracao-eletronica` },
  { file: 'CERTIFICADO_SECTIGO_2026.txt', url: `${BASE}/noticias/atualizacao-de-certificado-do-esocial-para-um-novo-padrao-de-seguranca` },
  { file: 'EMPRESAS_ORIENTACOES.txt', url: `${BASE}/empresas/orientacoes` },
  { file: 'EMPRESAS_FAQ.txt', url: `${BASE}/empresas/perguntas-frequentes` },
];

const PDF_DOCS = [
  {
    file: 'MOD_MANUAL_DESENVOLVEDOR_v1_15.txt',
    pdf: 'MOD_MANUAL_DESENVOLVEDOR_v1_15.pdf',
    url: `${BASE}/documentacao-tecnica/manuais/manualorientacaodesenvolvedoresocialv1-15.pdf`,
  },
  {
    file: 'MENSAGENS_SISTEMA_v2_5.txt',
    pdf: 'MENSAGENS_SISTEMA_v2_5.pdf',
    url: `${BASE}/documentacao-tecnica/manuais/998566-mensagensdosistema-v2-5.pdf`,
  },
  {
    file: 'MOS_S_1_3_NO_11_2026.txt',
    pdf: 'MOS_S_1_3_NO_11_2026.pdf',
    url: `${BASE}/documentacao-tecnica/manuais/mos-s-1-3-consolidada-ate-a-no-s-1-3-11-2026-retificada.pdf`,
  },
];

const ZIP_DOCS = [
  {
    file: '2026-04-27_esquemas_xsd_v_s_01_03_00.zip',
    url: `${BASE}/documentacao-tecnica/manuais/2026-04-27_esquemas_xsd_v_s_01_03_00.zip`,
    desc: 'Esquemas XSD leiaute S-1.3 (NT 06/2026) — produção 27/04/2026',
  },
  {
    file: 'pacote-de-comunicacao-esocial-v1-6.zip',
    url: `${BASE}/documentacao-tecnica/manuais/pacote-de-comunicacao-esocial-v1-6.zip`,
    desc: 'Pacote de Comunicação (WSDL) v1.6',
  },
  {
    file: 'nota-tecnica-s-1-3-06-2026-rev-pdf.zip',
    url: `${BASE}/documentacao-tecnica/manuais/nota-tecnica-s-1-3-06-2026-rev-pdf.zip`,
    desc: 'Leiautes eSocial S-1.3 NT 06/2026 rev — PDFs',
  },
];

const WEBSERVICES_REF = `# Endpoints WebService e-Social (referência)
# Fonte: gov.br/eSocial — Ambiente de Produção Restrita
# Atualizado: script fetch-esocial-docs.js

## Produção Restrita (homologação)
EnviarLoteEventos:
  https://webservices.producaorestrita.esocial.gov.br/servicos/empregador/enviarloteeventos/WsEnviarLoteEventos.svc

ConsultarLoteEventos:
  https://webservices.producaorestrita.esocial.gov.br/servicos/empregador/consultarloteeventos/WsConsultarLoteEventos.svc

## Produção
EnviarLoteEventos:
  https://webservices.esocial.gov.br/servicos/empregador/enviarloteeventos/WsEnviarLoteEventos.svc

ConsultarLoteEventos:
  https://webservices.esocial.gov.br/servicos/empregador/consultarloteeventos/WsConsultarLoteEventos.svc

## Autenticação
- Certificado digital A1/A3 (e-CNPJ ou e-CPF com procuração)
- TLS mútuo (mTLS) — ver MOD v1.15
- 2026+: cadeia Sectigo no servidor cliente (CERTIFICADO_SECTIGO_2026.txt)
`;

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

async function fetchHtmlPage({ file, url }) {
  process.stdout.write(`HTML ${file}... `);
  const res = await fetch(url, {
    headers: { 'User-Agent': 'NexoAutomacaoContabil/1.0', Accept: 'text/html' },
  });
  const html = await res.text();
  const text = `# Fonte: ${url}\n# Baixado: ${new Date().toISOString()}\n# HTTP ${res.status}\n\n${htmlToText(html)}`;
  fs.writeFileSync(path.join(OUT_DIR, file), text, 'utf8');
  console.log(`ok (${res.status})`);
}

async function fetchPdfAsTxt({ file, pdf, url }) {
  process.stdout.write(`PDF ${pdf}... `);
  const res = await fetch(url, {
    headers: { 'User-Agent': 'NexoAutomacaoContabil/1.0' },
  });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const pdfPath = path.join(OUT_DIR, pdf);
  const buf = Buffer.from(await res.arrayBuffer());
  fs.writeFileSync(pdfPath, buf);
  const txtPath = path.join(OUT_DIR, file);
  execFileSync('pdftotext', ['-layout', pdfPath, txtPath], { stdio: 'pipe' });
  const header = `# Fonte: ${url}\n# PDF local: ${pdf}\n# Baixado: ${new Date().toISOString()}\n# HTTP ${res.status}\n\n`;
  const body = fs.readFileSync(txtPath, 'utf8');
  fs.writeFileSync(txtPath, header + body, 'utf8');
  console.log(`ok (${(buf.length / 1024).toFixed(0)} KB → txt)`);
}

async function fetchZip({ file, url, desc }) {
  process.stdout.write(`ZIP ${file}... `);
  const res = await fetch(url, {
    headers: { 'User-Agent': 'NexoAutomacaoContabil/1.0' },
  });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const buf = Buffer.from(await res.arrayBuffer());
  const zipPath = path.join(OUT_DIR, file);
  fs.writeFileSync(zipPath, buf);
  console.log(`ok (${(buf.length / 1024).toFixed(0)} KB)`);
  return { file, url, desc, bytes: buf.length };
}

async function main() {
  fs.mkdirSync(OUT_DIR, { recursive: true });
  fs.writeFileSync(path.join(OUT_DIR, 'WEBSERVICES_ENDPOINTS.txt'), WEBSERVICES_REF, 'utf8');
  console.log('=== e-Social — download documentação ===\n');

  for (const page of HTML_PAGES) {
    try {
      await fetchHtmlPage(page);
    } catch (err) {
      console.log(`erro: ${err.message}`);
    }
  }

  for (const doc of PDF_DOCS) {
    try {
      await fetchPdfAsTxt(doc);
    } catch (err) {
      console.log(`erro: ${err.message}`);
    }
  }

  const zips = [];
  for (const zip of ZIP_DOCS) {
    try {
      zips.push(await fetchZip(zip));
    } catch (err) {
      console.log(`erro: ${err.message}`);
    }
  }

  const index = [
    '# Índice — documentação e-Social (espelho local)',
    `# Gerado: ${new Date().toISOString()}`,
    '# Portal: https://www.gov.br/esocial/pt-br/documentacao-tecnica',
    '',
    '## TXT (páginas HTML)',
    ...HTML_PAGES.map((p) => `- ${p.file} ← ${p.url}`),
    '',
    '## TXT (PDFs convertidos)',
    ...PDF_DOCS.map((p) => `- ${p.file} ← ${p.url}`),
    '',
    '## ZIP (binários — XSD, WSDL, leiautes)',
    ...zips.map((z) => `- ${z.file} (${Math.round(z.bytes / 1024)} KB) — ${z.desc}`),
    '',
    '## Referência rápida',
    '- WEBSERVICES_ENDPOINTS.txt — URLs Enviar/Consultar Lote',
    '- MOD_MANUAL_DESENVOLVEDOR_v1_15.txt — **principal para integração**',
    '- pacote-de-comunicacao-esocial-v1_6.zip — WSDLs',
    '- 2026-04-27_esquemas_xsd_v_s_01_03_00.zip — XSD eventos',
    '',
    '## Leiautes HTML (online, não baixado — muito grande)',
    `- ${BASE}/documentacao-tecnica/leiautes-esocial-versao-s-1-3-nt-06-2026-rev-09-04-2026/index.html`,
    '',
  ].join('\n');

  fs.writeFileSync(path.join(OUT_DIR, 'INDICE_DOCUMENTACAO.txt'), index, 'utf8');
  console.log(`\nÍndice: ${path.join(OUT_DIR, 'INDICE_DOCUMENTACAO.txt')}`);
  console.log(`Pasta: ${OUT_DIR}`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
