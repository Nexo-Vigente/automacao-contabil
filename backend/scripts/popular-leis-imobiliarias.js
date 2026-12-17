/**
 * Popula a tabela leis_imobiliarias: normas da Lei 6.530/1978 e estudo complementar
 * (ex.: EC 132/2023 e LC 214/2025 — reforma tributária).
 *
 * Executar:
 *   node scripts/popular-leis-imobiliarias.js
 */
require('dotenv').config({ path: require('path').join(__dirname, '..', '.env') });
const fetch = require('node-fetch');
const cheerio = require('cheerio');
const { poolReferencia: pool } = require('../config/database');

const DOCUMENTOS_CITADOS = [
  {
    tipo: 'LEI',
    numero: '6.530',
    ano: 1978,
    titulo: 'Regulamenta a profissao de Corretor de Imoveis',
    orgao: 'PLANALTO',
    urls: [
      'https://www.planalto.gov.br/ccivil_03/leis/l6530.htm',
      'https://www.planalto.gov.br/ccivil_03/leis/L6530.htm',
    ],
  },
  {
    tipo: 'DECRETO',
    numero: '81.871',
    ano: 1978,
    titulo: 'Regulamenta a Lei 6.530/1978 (atividade de corretor de imoveis)',
    orgao: 'PLANALTO',
    urls: [
      'https://www.planalto.gov.br/ccivil_03/decreto/antigos/d81871.htm',
      'https://www.planalto.gov.br/ccivil_03/decreto/antigos/D81871.htm',
    ],
  },
  {
    tipo: 'LEI',
    numero: '10.795',
    ano: 2003,
    titulo: 'Altera a Lei 6.530/1978 (sistema COFECI/CRECI)',
    orgao: 'PLANALTO',
    urls: [
      'https://www.planalto.gov.br/ccivil_03/leis/2003/l10.795.htm',
      'https://www.planalto.gov.br/ccivil_03/leis/2003/L10.795.htm',
    ],
  },
  {
    tipo: 'LEI',
    numero: '13.097',
    ano: 2015,
    titulo: 'Altera dispositivos da Lei 6.530/1978 (corretor associado)',
    orgao: 'PLANALTO',
    urls: [
      'https://www.planalto.gov.br/ccivil_03/_ato2015-2018/2015/lei/l13097.htm',
      'https://www.planalto.gov.br/ccivil_03/_ato2015-2018/2015/Lei/L13097.htm',
    ],
  },
  {
    tipo: 'LEI',
    numero: '4.116',
    ano: 1962,
    titulo: 'Lei anterior sobre profissao de corretor de imoveis (revogada)',
    orgao: 'PLANALTO',
    urls: [
      'https://www.planalto.gov.br/ccivil_03/leis/1950-1969/l4116.htm',
      'https://www.planalto.gov.br/ccivil_03/leis/L4116.htm',
    ],
  },
  {
    tipo: 'DECRETO_LEI',
    numero: '5.452',
    ano: 1943,
    titulo: 'Consolidacao das Leis do Trabalho - CLT',
    orgao: 'PLANALTO',
    urls: [
      'https://www.planalto.gov.br/ccivil_03/decreto-lei/del5452.htm',
      'https://www.planalto.gov.br/ccivil_03/decreto-lei/Del5452.htm',
    ],
  },
  {
    tipo: 'DECRETO_LEGISLATIVO',
    numero: '5.595',
    ano: 1928,
    titulo: 'Decreto do Poder Legislativo citado na Lei 6.530/1978',
    orgao: 'CAMARA_DOS_DEPUTADOS',
    urls: [
      'https://www.planalto.gov.br/ccivil_03/decreto/1910-1929/d5595.htm',
      'https://www.planalto.gov.br/ccivil_03/decreto/1910-1929/D5595.htm',
      'https://www2.camara.leg.br/legin/fed/decret/1920-1929/decreto-5595-6-dezembro-1928-776739-publicacaooriginal-140728-pl.html',
    ],
  },
  {
    tipo: 'LEI',
    numero: '6.839',
    ano: 1980,
    titulo: 'Registro de empresas nas entidades fiscalizadoras do exercicio de profissoes',
    orgao: 'PLANALTO',
    urls: [
      'https://www.planalto.gov.br/ccivil_03/leis/l6839.htm',
      'https://www.planalto.gov.br/ccivil_03/leis/L6839.htm',
    ],
  },
  {
    tipo: 'LC',
    numero: '116',
    ano: 2003,
    titulo: 'Lista de servicos sujeitos ao ISS (inclui corretagem imobiliaria)',
    orgao: 'PLANALTO',
    urls: [
      'https://www.planalto.gov.br/ccivil_03/leis/lcp/lcp116.htm',
      'https://www.planalto.gov.br/ccivil_03/leis/lcp/Lcp116.htm',
    ],
  },
  {
    tipo: 'LC',
    numero: '123',
    ano: 2006,
    titulo: 'Simples Nacional - regime tributario para ME e EPP',
    orgao: 'PLANALTO',
    urls: [
      'https://www.planalto.gov.br/ccivil_03/leis/lcp/lcp123.htm',
      'https://www.planalto.gov.br/ccivil_03/leis/lcp/Lcp123.htm',
    ],
  },
  {
    tipo: 'EC',
    numero: '132',
    ano: 2023,
    titulo: 'EC 132/2023 - Reforma Tributaria do consumo (IBS, CBS, IS)',
    orgao: 'PLANALTO',
    urls: [
      'https://www.planalto.gov.br/ccivil_03/constituicao/emendas/emc/emc132.htm',
      'https://www.planalto.gov.br/ccivil_03/constituicao/emendas/emc/Emc132.htm',
    ],
  },
  {
    tipo: 'LC',
    numero: '214',
    ano: 2025,
    titulo: 'LC 214/2025 - Regulamentacao da Reforma Tributaria (IBS, CBS, IS)',
    orgao: 'PLANALTO',
    urls: [
      'https://www.planalto.gov.br/ccivil_03/leis/lcp/lcp214.htm',
      'https://www.planalto.gov.br/ccivil_03/leis/lcp/Lcp214.htm',
    ],
  },
  {
    tipo: 'LEI',
    numero: '10.406',
    ano: 2002,
    titulo: 'Codigo Civil - Contrato de Corretagem (Arts. 722 a 729)',
    orgao: 'PLANALTO',
    urls: [
      'https://www.planalto.gov.br/ccivil_03/leis/2002/l10406compilada.htm',
      'https://www.planalto.gov.br/ccivil_03/leis/2002/L10406compilada.htm',
    ],
  },
];

function normalizarTexto(texto) {
  return (texto || '')
    .replace(/\r/g, '\n')
    .replace(/\u00a0/g, ' ')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .replace(/[ \t]{2,}/g, ' ')
    .trim();
}

function extrairTextoLegal(html) {
  const $ = cheerio.load(html);
  $('script, style, noscript').remove();

  // Conteudo do Planalto costuma estar no body com texto legal completo.
  const textoBruto = $('body').text();
  return normalizarTexto(textoBruto);
}

function pontuarRuidoEncoding(texto) {
  if (!texto) return Number.MAX_SAFE_INTEGER;
  const ruido =
    (texto.match(/�/g) || []).length +
    (texto.match(/Ã./g) || []).length +
    (texto.match(/Â./g) || []).length;
  return ruido;
}

function decodificarHtmlComFallback(buffer) {
  const utf8 = buffer.toString('utf8');
  const latin1 = buffer.toString('latin1');
  const melhor = pontuarRuidoEncoding(latin1) < pontuarRuidoEncoding(utf8) ? latin1 : utf8;
  return melhor;
}

async function baixarPrimeiraUrlValida(urls) {
  let ultimoErro = null;

  for (const url of urls) {
    try {
      const res = await fetch(url, {
        headers: {
          'User-Agent': 'Mozilla/5.0 (compatible; NexoAutomacaoContabil/1.0)',
          Accept: 'text/html,application/xhtml+xml',
        },
      });

      if (!res.ok) {
        ultimoErro = new Error(`Falha HTTP ${res.status} em ${url}`);
        continue;
      }

      const arrayBuffer = await res.arrayBuffer();
      const buffer = Buffer.from(arrayBuffer);
      const html = decodificarHtmlComFallback(buffer);
      const texto = extrairTextoLegal(html);
      if (!texto || texto.length < 800) {
        ultimoErro = new Error(`Conteudo insuficiente para ${url}`);
        continue;
      }

      return { url, texto };
    } catch (err) {
      ultimoErro = err;
    }
  }

  throw ultimoErro || new Error('Nao foi possivel baixar a lei.');
}

async function upsertSucesso(client, doc, conteudoTexto, urlOrigem) {
  await client.query(
    `
    INSERT INTO leis_imobiliarias
      (tipo, numero, ano, titulo, orgao, url_origem, conteudo_texto, status_download, downloaded_at, updated_at)
    VALUES
      ($1, $2, $3, $4, $5, $6, $7, 'BAIXADO', NOW(), NOW())
    ON CONFLICT (tipo, numero, ano)
    DO UPDATE SET
      titulo = EXCLUDED.titulo,
      orgao = EXCLUDED.orgao,
      url_origem = EXCLUDED.url_origem,
      conteudo_texto = EXCLUDED.conteudo_texto,
      status_download = 'BAIXADO',
      downloaded_at = NOW(),
      updated_at = NOW()
    `,
    [
      doc.tipo,
      doc.numero,
      doc.ano,
      doc.titulo,
      doc.orgao,
      urlOrigem,
      conteudoTexto,
    ]
  );
}

async function upsertErro(client, doc, erroMensagem) {
  await client.query(
    `
    INSERT INTO leis_imobiliarias
      (tipo, numero, ano, titulo, orgao, url_origem, conteudo_texto, status_download, downloaded_at, updated_at)
    VALUES
      ($1, $2, $3, $4, $5, $6, NULL, 'ERRO', NULL, NOW())
    ON CONFLICT (tipo, numero, ano)
    DO UPDATE SET
      titulo = EXCLUDED.titulo,
      orgao = EXCLUDED.orgao,
      url_origem = EXCLUDED.url_origem,
      status_download = 'ERRO',
      updated_at = NOW()
    `,
    [
      doc.tipo,
      doc.numero,
      doc.ano,
      doc.titulo,
      doc.orgao,
      doc.urls?.[0] || '',
    ]
  );
  console.warn(`⚠️ ${doc.tipo} ${doc.numero}/${doc.ano}: ${erroMensagem}`);
}

async function run() {
  const client = await pool.connect();
  try {
    console.log('Iniciando download das normas citadas na Lei 6.530/1978...');
    const resumo = { baixadas: 0, erro: 0 };

    for (const doc of DOCUMENTOS_CITADOS) {
      await client.query('BEGIN');
      try {
        const baixada = await baixarPrimeiraUrlValida(doc.urls || []);
        await upsertSucesso(client, doc, baixada.texto, baixada.url);
        await client.query('COMMIT');
        resumo.baixadas += 1;
        console.log(`✅ ${doc.tipo} ${doc.numero}/${doc.ano} baixada.`);
      } catch (err) {
        await client.query('ROLLBACK');
        await client.query('BEGIN');
        await upsertErro(client, doc, err.message || 'Falha no download');
        await client.query('COMMIT');
        resumo.erro += 1;
      }
    }

    console.log('------------------------------------------------------------');
    console.log(`Resumo: ${resumo.baixadas} baixadas | ${resumo.erro} com erro.`);
  } catch (err) {
    console.error('Erro ao popular leis imobiliarias:', err.message);
    process.exitCode = 1;
  } finally {
    client.release();
    await pool.end();
  }
}

run();
