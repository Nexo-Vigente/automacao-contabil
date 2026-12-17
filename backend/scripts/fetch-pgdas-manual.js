#!/usr/bin/env node
/**
 * Baixa Manual PGDAS-D/DEFIS 2018 (Receita Federal), converte para .txt
 * e gera trechos/regras para consultor IA (backend/data/serpro).
 *
 * Uso: node backend/scripts/fetch-pgdas-manual.js
 */
const fs = require('fs');
const path = require('path');
const { execFileSync, execSync } = require('child_process');
const fetch = require('node-fetch');

const OUT_DIR = path.join(__dirname, '../data/serpro');

const MANUAL_PDF_URL =
  'https://www8.receita.fazenda.gov.br/simplesnacional/arquivos/manual/manual_pgdas-d_2018_v4.pdf';

const FILES = {
  pdf: 'MANUAL_PGDAS_D_2018_V4.pdf',
  fullTxt: 'MANUAL_PGDAS_D_2018.txt',
  atividadesFull: 'PGDAS_MANUAL_ATIVIDADES_FULL.txt',
  atividadesExcerpt: 'PGDAS_MANUAL_ATIVIDADES_EXCERPT.txt',
  regras: 'PGDAS_REGRAS_ATIVIDADE.txt',
  decisao: 'PGDAS_DECISAO_ATIVIDADE.txt',
  indice: 'INDICE_DOCUMENTACAO_SIMPLES.txt',
};

function hasPdftotext() {
  try {
    execSync('which pdftotext', { stdio: 'pipe' });
    return true;
  } catch {
    return false;
  }
}

async function downloadPdf(url) {
  const res = await fetch(url, {
    headers: { 'User-Agent': 'NexoAutomacaoContabil/1.0' },
  });
  if (!res.ok) throw new Error(`HTTP ${res.status} ao baixar ${url}`);
  return Buffer.from(await res.arrayBuffer());
}

function pdfToText(pdfPath, txtPath) {
  if (hasPdftotext()) {
    execFileSync('pdftotext', ['-layout', pdfPath, txtPath], { stdio: 'pipe' });
    return 'pdftotext';
  }
  const pdfParse = require('pdf-parse');
  const buf = fs.readFileSync(pdfPath);
  return pdfParse(buf).then((data) => {
    fs.writeFileSync(txtPath, data.text, 'utf8');
    return 'pdf-parse';
  });
}

function extractSection(fullText, startMarker, endMarker) {
  let idx = 0;
  let best = null;
  while (idx < fullText.length) {
    const start = fullText.indexOf(startMarker, idx);
    if (start < 0) break;
    const tail = fullText.slice(start, start + 200);
    // Ignorar linha do sumário (muitos pontos) — corpo real começa com parágrafo "As atividades"
    if (!/\.{5,}/.test(tail) && /As atividades/i.test(tail)) {
      const end = endMarker ? fullText.indexOf(endMarker, start + startMarker.length) : -1;
      best = end < 0 ? fullText.slice(start).trim() : fullText.slice(start, end).trim();
      break;
    }
    idx = start + startMarker.length;
  }
  return best;
}

function buildRegrasAtividade(manualSection) {
  return `# PGDAS — Regras para escolha de idAtividade (gerado localmente)
# Fonte principal: Manual PGDAS-D 2018 item 6.5 + domínio Serpro Integra Contador (ids 1–43)
# Gerado: ${new Date().toISOString()}

## Árvore de decisão (ordem prática)

1. NATUREZA DA RECEITA (o que foi vendido/prestado)
   → Revenda / industrialização / locação / serviço / comunicação+transporte interestadual / IPI+ISS
   → Define o ITEM do Manual (1 a 14), não o id numérico ainda.

2. NFS-e DO MÊS (fato gerador ISS — LC 116/2003)
   → Código de serviço municipal ou cTribNac (lista LC 116)
   → Discriminação (obra, evento, transporte, construção)
   → Ex.: 16.01 = transporte municipal → Manual item 8 (NÃO item 7 genérico)

3. ISS NA NOTA
   → Retido? (sim → id com retenção/substituição ISS)
   → Devido ao município do prestador ou de outro? (par 25↔26, 13↔14, etc.)

4. CNAE + ANEXO SIMPLES (LC 123/2006)
   → Anexo III / IV / V — define alíquota e se tem Fator R
   → Auxiliar: não substitui código LC 116 da nota

5. ICMS (quando item 1, 3, 11)
   → ST/substituto vs substituído → ids 1↔2, 4↔5, 34↔35

6. REGIME DE APURAÇÃO
   → Competência vs caixa (qual receita entra no PA)

## Mapeamento Manual item 6.5 → ids Serpro (Integra Contador)

| Item Manual | Descrição resumida | ids Serpro |
|-------------|-------------------|------------|
| 1 | Revenda sem ST/monofásica | 1 |
| 1 | Revenda com ST/monofásica (substituído ICMS) | 2 |
| 2 | Revenda exterior | 3 |
| 3 | Industrializada sem ST | 4 |
| 3 | Industrializada com ST | 5 |
| 4 | Industrializada exterior | 6 |
| 5 | Locação móveis | 7 |
| 6 | Locação exterior | 8 |
| 7 | Serviços genéricos (Anexo III/IV, fator R, ISS próprio/outro/retido) | 9–18 |
| 8 | Construção 7.02/7.05 LC 116 | 19–24 |
| 8 | Transporte coletivo municipal 16.01 LC 116 | 25–27 |
| 9 | Serviços exterior | 28–31 |
| 10 | Construção exterior | 32–33 |
| 11 | Comunicação / transporte intermunicipal art. 17 VI LC 123 | 34–37 |
| 12 | Comunicação/transporte exterior | 38–39 |
| 13 | IPI + ISS simultâneos | 40–42 |
| 14 | IPI + ISS exterior | 43 |

## O que NÃO basta sozinho

- CNPJ / razão social → identifica empresa, não classifica receita do mês
- Só CNAE principal → pode divergir da nota (ex.: CNAE fretamento intermunicipal + NFS-e código 16.01)
- Só tabela ids Serpro → sem nota não dá para saber ISS próprio vs outro município
- Só valor da receita → não define natureza

## O que é obrigatório por competência

- Todas as NFS-e xml/manual do PA (código, tomador, endereço, ISS, discriminação)
- Sede do prestador (município/UF)
- CNAEs cadastrados + anexo SN
- Tabela ids 1–43 + trecho Manual item 6.5 (abaixo)

---

${manualSection || '(Seção 6.5 não extraída — rodar fetch-pgdas-manual.js)'}
`;
}

function buildDecisaoDoc() {
  return `# PGDAS — Documentos necessários para saber qual atividade tributar no Simples

Gerado: ${new Date().toISOString()}
Projeto: Nexo Automacao Contabil — consultor IA idAtividade

---

## Pergunta: o que preciso para escolher a atividade no PGDAS-D?

A "atividade" no PGDAS **não é o CNAE**. É o **item 1–14 do Manual** (mapeado ao **idAtividade 1–43** da Serpro),
segregando a receita do mês por natureza + tributação (ISS, ICMS, ST, anexo, fator R).

---

## Documentos / dados — por prioridade

### Obrigatórios (decisão)

| Fonte | O que traz | Para quê |
|-------|------------|----------|
| **NFS-e do mês (PA)** | Código serviço, discriminação, valor, ISS retido, tomador/endereço | Natureza LC 116, local ISS, tipo serviço |
| **Manual PGDAS-D item 6.5** | Itens 1–14 e subitens | Qual linha marcar no PGDAS |
| **Tabela idAtividade Serpro** | ids 1–43 (Integra Contador) | Código no JSON TRANSDECLARACAO11 |
| **LC 116/2003** | Lista de serviços (16.01 transporte, 7.02 obra, 10.05 corretagem…) | Interpretar código da nota |
| **Empresa — sede** | Município/UF do estabelecimento | ISS "próprio município" vs "outro" |

### Importantes (refinam o id)

| Fonte | O que traz | Para quê |
|-------|------------|----------|
| **CNAEs + anexos SN** | Anexo III/IV/V, fator R | Item 7: fator R sim/não; anexo III vs IV |
| **LC 123/2006 art. 17** | Transporte intermunicipal SN | Item 11 (ids 34–35) vs item 8 (25–27) |
| **Nota — ICMS** | ST substituto/substituído | ids 1↔2, 34↔35 |
| **Regime apuração** | Competência ou caixa | Qual receita entra no PA |

### Contexto (não decide sozinho)

| Fonte | Uso |
|-------|-----|
| **CNPJ** | Identificar prestador; consultar Serpro |
| **Declarações PGDAS anteriores** | Histórico (não traz idAtividade na API) |
| **DEFIS** | Anual — não substitui classificação mensal |
| **Resolução CGSN 140/2018** | Regras gerais SN |

---

## Os códigos Serpro (1–43) vêm de onde?

Sim — são o **domínio oficial** do PGDAS-D / Integra Contador (campo idAtividade).
Cada id = combinação de:
- Item Manual (1–14)
- Subitem (ISS próprio / outro / retido; ST ICMS; anexo; fator R…)

O Manual **não usa o número 14 como id** — usa **item 7, subitem X**.
A Serpro numera 1–43 para transmissão eletrônica.

---

## O que enviar à IA (checklist implementado)

1. Empresa: razão, CNPJ, regime, município/UF sede
2. CNAEs: todos + anexo SN + fator R
3. Notas do PA: todas xml/manual (completo por nota)
4. Classificação derivada: LC 116 inferida, item Manual, ids permitidos/proibidos
5. Tabela completa ids 1–43
6. Trecho Manual PGDAS item 6.5 (${FILES.atividadesExcerpt})
7. Perfil/recorrência + tomadores novos
8. Histórico declarações (opcional)

Não enviar: XML bruto inteiro, notas de outros meses, catálogo completo códigos municipais.

---

## Arquivos locais (backend/data)

- ${FILES.fullTxt} — manual completo
- ${FILES.atividadesFull} — seção 6.5 extraída
- ${FILES.atividadesExcerpt} — trecho usado no prompt IA
- ${FILES.regras} — árvore de decisão + mapeamento
- base_legal/federal/LC_123_2006.txt
- base_legal/federal/LC_116_2003.txt
- utils/pgdasAtividadesDominio.js — ids 1–43

Fonte PDF: ${MANUAL_PDF_URL}
`;
}

async function main() {
  fs.mkdirSync(OUT_DIR, { recursive: true });
  console.log('=== Manual PGDAS-D — download e conversão ===\n');

  const pdfPath = path.join(OUT_DIR, FILES.pdf);
  process.stdout.write(`Baixando PDF... `);
  const pdfBuf = await downloadPdf(MANUAL_PDF_URL);
  fs.writeFileSync(pdfPath, pdfBuf);
  console.log(`ok (${(pdfBuf.length / 1024).toFixed(0)} KB)`);

  const txtPath = path.join(OUT_DIR, FILES.fullTxt);
  process.stdout.write(`Convertendo PDF → TXT... `);
  const converter = await pdfToText(pdfPath, txtPath);
  let body = fs.readFileSync(txtPath, 'utf8');
  const header = `# Fonte: ${MANUAL_PDF_URL}\n# PDF: ${FILES.pdf}\n# Conversor: ${converter}\n# Baixado: ${new Date().toISOString()}\n\n`;
  fs.writeFileSync(txtPath, header + body, 'utf8');
  console.log(`ok (${converter}, ${body.length} chars)`);

  const section65 = extractSection(
    body,
    '6.5. ATIVIDADES ECONÔMICAS COM RECEITA NO PERÍODO DE APURAÇÃO',
    '6.6. INFORMAR VALOR DAS RECEITAS DO PERÍODO DE APURAÇÃO'
  );

  const atividadesHeader = `# Manual PGDAS-D 2018 — Item 6.5 (Atividades econômicas)\n# Fonte: ${MANUAL_PDF_URL}\n# Extraído: ${new Date().toISOString()}\n\n`;
  fs.writeFileSync(
    path.join(OUT_DIR, FILES.atividadesFull),
    atividadesHeader + (section65 || body.slice(0, 15000)),
    'utf8'
  );

  const excerpt = section65 || body.slice(body.indexOf('7 - Prestação de Serviços'), body.indexOf('6.6.'));
  fs.writeFileSync(
    path.join(OUT_DIR, FILES.atividadesExcerpt),
    atividadesHeader + (excerpt || '').trim(),
    'utf8'
  );

  fs.writeFileSync(path.join(OUT_DIR, FILES.regras), buildRegrasAtividade(section65), 'utf8');
  fs.writeFileSync(path.join(OUT_DIR, FILES.decisao), buildDecisaoDoc(), 'utf8');

  const indice = [
    '# Índice — documentação Simples Nacional / PGDAS (espelho local)',
    `# Gerado: ${new Date().toISOString()}`,
    '',
    '## Manual oficial',
    `- ${FILES.pdf} ← PDF Receita Federal`,
    `- ${FILES.fullTxt} ← manual completo convertido`,
    `- ${FILES.atividadesFull} ← item 6.5 (atividades)`,
    `- ${FILES.atividadesExcerpt} ← trecho prompt IA`,
    `- ${FILES.regras} ← árvore decisão + mapa ids`,
    `- ${FILES.decisao} ← o que precisamos para tributar`,
    '',
    '## Base legal (já no projeto)',
    '- ../base_legal/federal/LC_123_2006.txt',
    '- ../base_legal/federal/LC_116_2003.txt',
    '',
    '## Código',
    '- ../utils/pgdasAtividadesDominio.js — domínio idAtividade 1–43',
    '- ../utils/pgdasClassificacaoServico.js — NFS-e → LC 116 → item Manual',
    '',
    `URL: ${MANUAL_PDF_URL}`,
  ].join('\n');
  fs.writeFileSync(path.join(OUT_DIR, FILES.indice), indice, 'utf8');

  console.log('\nArquivos gerados:');
  Object.values(FILES).forEach((f) => console.log(`  ${path.join(OUT_DIR, f)}`));
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
