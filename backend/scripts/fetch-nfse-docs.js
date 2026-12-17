#!/usr/bin/env node
/**
 * Baixa documentação NFS-e Nacional (PDF, XSD, páginas) para backend/data/nfse
 * Uso: node scripts/fetch-nfse-docs.js
 */
const fs = require('fs');
const path = require('path');
const { execSync } = require('child_process');
const fetch = require('node-fetch');

const OUT_DIR = path.join(__dirname, '../data/nfse');
const XSD_DIR = path.join(OUT_DIR, 'xsd-v1-01');

const PDFS = [
  {
    file: 'manual-api-contribuintes-v1-2-out2025.pdf',
    url: 'https://www.gov.br/nfse/pt-br/biblioteca/documentacao-tecnica/documentacao-atual/manual-contribuintes-emissor-publico-api-sistema-nacional-nfs-e-v1-2-out2025.pdf',
    txt: 'MANUAL_API_CONTRIBUINTES.txt',
  },
  {
    file: 'manual-adn-municipios-v1-2-out2025.pdf',
    url: 'https://www.gov.br/nfse/pt-br/biblioteca/documentacao-tecnica/documentacao-atual/manual-municipios-apis-adn-sistema-nacional-nfs-e-v1-2-out21025.pdf',
    txt: 'MANUAL_ADN_MUNICIPIOS.txt',
  },
  {
    file: 'manual-contribuintes-apis-adn.pdf',
    url: 'https://www.gov.br/nfse/pt-br/biblioteca/documentacao-tecnica/documentacao-atual/manual-contribuintes-apis-adn-sistema-nacional-nfse.pdf',
    txt: 'MANUAL_API_ADN_CONTRIBUINTE.txt',
  },
];

const ZIP = {
  file: 'nfse-esquemas_xsd-v1-01-20260209.zip',
  url: 'https://www.gov.br/nfse/pt-br/biblioteca/documentacao-tecnica/documentacao-atual/nfse-esquemas_xsd-v1-01-20260209.zip',
};

async function download(url, dest) {
  const res = await fetch(url, {
    headers: { 'User-Agent': 'NexoAutomacaoContabil/1.0' },
  });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const buf = Buffer.from(await res.arrayBuffer());
  fs.writeFileSync(dest, buf);
}

function pdftotextIfAvailable(pdfPath, txtPath) {
  try {
    execSync(`pdftotext "${pdfPath}" "${txtPath}"`, { stdio: 'pipe' });
    return true;
  } catch {
    return false;
  }
}

async function main() {
  fs.mkdirSync(OUT_DIR, { recursive: true });

  for (const { file, url, txt } of PDFS) {
    process.stdout.write(`PDF ${file}... `);
    try {
      const pdfPath = path.join(OUT_DIR, file);
      await download(url, pdfPath);
      if (pdftotextIfAvailable(pdfPath, path.join(OUT_DIR, txt))) {
        console.log('ok + txt');
      } else {
        console.log('ok (sem pdftotext)');
      }
    } catch (err) {
      console.log('erro:', err.message);
    }
  }

  process.stdout.write(`ZIP ${ZIP.file}... `);
  try {
    const zipPath = path.join(OUT_DIR, ZIP.file);
    await download(ZIP.url, zipPath);
    fs.mkdirSync(XSD_DIR, { recursive: true });
    execSync(`unzip -o -q "${zipPath}" -d "${XSD_DIR}"`, { stdio: 'pipe' });
    console.log('ok');
  } catch (err) {
    console.log('erro:', err.message);
  }

  console.log(`\nArquivos em: ${OUT_DIR}`);
}

main();
