/**
 * Script para baixar LEIS FEDERAIS (Planalto)
 * APENAS LEIS - Não popula o banco
 * INs e manuais: scripts separados futuros
 * Uso: node scripts/legal/fetch-legal-content.js
 */
require('dotenv').config();
const fs = require('fs');
const path = require('path');
const https = require('https');
const { URL } = require('url');

// Configuração do Banco - REMOVIDO (não popula mais)

// Diretórios Base
const DATA_DIR = path.join(__dirname, '../../data/base_legal');
const DIRS = {
  FEDERAL: path.join(DATA_DIR, 'federal'),
  RFB: path.join(DATA_DIR, 'normas_rfb'),
  MANUAL: path.join(DATA_DIR, 'manuais'),
};

// Lista de LEIS para Baixar (Planalto - funcionam via fetch)
// INs e manuais: scripts separados futuros
const TARGETS = [
  // ============================================
  // 1. LEIS COMPLEMENTARES (Planalto)
  // ============================================
  {
    tipo: 'LC',
    numero: '123',
    ano: 2006,
    orgao: 'PLANALTO',
    titulo: 'Estatuto Nacional da Microempresa e da Empresa de Pequeno Porte',
    url: 'https://www.planalto.gov.br/ccivil_03/leis/lcp/lcp123.htm',
    folder: DIRS.FEDERAL,
    regimes: ['SIMPLES', 'MEI'],
  },
  {
    tipo: 'LC',
    numero: '116',
    ano: 2003,
    orgao: 'PLANALTO',
    titulo: 'Lei do ISS - Imposto Sobre Serviços',
    url: 'https://www.planalto.gov.br/ccivil_03/leis/lcp/lcp116.htm',
    folder: DIRS.FEDERAL,
    regimes: ['TODOS'],
  },
  {
    tipo: 'LC',
    numero: '87',
    ano: 1996,
    orgao: 'PLANALTO',
    titulo: 'Lei Kandir - ICMS nas Operações Interestaduais',
    url: 'https://www.planalto.gov.br/ccivil_03/leis/lcp/lcp87.htm',
    folder: DIRS.FEDERAL,
    regimes: ['TODOS'],
  },
  
  // ============================================
  // 2. LEIS ORDINÁRIAS FUNDAMENTAIS (Planalto)
  // ============================================
  {
    tipo: 'LEI',
    numero: '5172',
    ano: 1966,
    orgao: 'PLANALTO',
    titulo: 'Código Tributário Nacional - CTN',
    url: 'https://www.planalto.gov.br/ccivil_03/leis/l5172compilado.htm',
    folder: DIRS.FEDERAL,
    regimes: ['TODOS'],
  },
  {
    tipo: 'LEI',
    numero: '8212',
    ano: 1991,
    orgao: 'PLANALTO',
    titulo: 'Lei da Seguridade Social - Contribuições Previdenciárias',
    url: 'https://www.planalto.gov.br/ccivil_03/leis/l8212cons.htm',
    folder: DIRS.FEDERAL,
    regimes: ['TODOS'],
  },
  {
    tipo: 'LEI',
    numero: '8213',
    ano: 1991,
    orgao: 'PLANALTO',
    titulo: 'Lei dos Benefícios da Previdência Social',
    url: 'https://www.planalto.gov.br/ccivil_03/leis/l8213cons.htm',
    folder: DIRS.FEDERAL,
    regimes: ['TODOS'],
  },
  {
    tipo: 'LEI',
    numero: '9249',
    ano: 1995,
    orgao: 'PLANALTO',
    titulo: 'Imposto de Renda das Pessoas Jurídicas - Base Lucro Presumido',
    url: 'https://www.planalto.gov.br/ccivil_03/leis/l9249.htm',
    folder: DIRS.FEDERAL,
    regimes: ['LUCRO_REAL', 'LUCRO_PRESUMIDO'],
  },
  {
    tipo: 'LEI',
    numero: '9430',
    ano: 1996,
    orgao: 'PLANALTO',
    titulo: 'Legislação Tributária Federal - Processo de Consulta',
    url: 'https://www.planalto.gov.br/ccivil_03/leis/l9430.htm',
    folder: DIRS.FEDERAL,
    regimes: ['LUCRO_REAL', 'LUCRO_PRESUMIDO'],
  },
  {
    tipo: 'LEI',
    numero: '10406',
    ano: 2002,
    orgao: 'PLANALTO',
    titulo: 'Código Civil - Parte Tributária (Empresas)',
    url: 'https://www.planalto.gov.br/ccivil_03/leis/2002/l10406compilada.htm',
    folder: DIRS.FEDERAL,
    regimes: ['TODOS'],
  },
  {
    tipo: 'LEI',
    numero: '10833',
    ano: 2003,
    orgao: 'PLANALTO',
    titulo: 'Lei da COFINS não-cumulativa',
    url: 'https://www.planalto.gov.br/ccivil_03/leis/2003/l10.833.htm',
    folder: DIRS.FEDERAL,
    regimes: ['LUCRO_REAL'],
  },
  {
    tipo: 'LEI',
    numero: '10865',
    ano: 2004,
    orgao: 'PLANALTO',
    titulo: 'Lei do PIS/PASEP e COFINS - Importação',
    url: 'https://www.planalto.gov.br/ccivil_03/_ato2004-2006/2004/lei/l10.865.htm',
    folder: DIRS.FEDERAL,
    regimes: ['TODOS'],
  },
  
  // ============================================
  // 3. REFORMA TRIBUTÁRIA (2023-2025)
  // ============================================
  {
    tipo: 'EC',
    numero: '132',
    ano: 2023,
    orgao: 'PLANALTO',
    titulo: 'Emenda Constitucional 132/2023 - Reforma Tributária',
    url: 'https://www.planalto.gov.br/ccivil_03/constituicao/emendas/emc/emc132.htm',
    folder: DIRS.FEDERAL,
    regimes: ['TODOS'],
  },
  {
    tipo: 'LC',
    numero: '214',
    ano: 2025,
    orgao: 'PLANALTO',
    titulo: 'Lei Complementar 214/2025 - Regulamentação da Reforma Tributária',
    url: 'https://www.planalto.gov.br/ccivil_03/leis/lcp/lcp214.htm',
    folder: DIRS.FEDERAL,
    regimes: ['TODOS'],
  },
];

// INs e manuais: scripts separados futuros (Receita usa JS, não funciona fetch simples)

// Função Helper: Download HTML com encoding correto para sites .gov.br
function fetchHtml(url) {
  return new Promise((resolve, reject) => {
    const proto = url.startsWith('https') ? https : require('http');
    const req = proto.get(url, { headers: { 'User-Agent': 'Mozilla/5.0' } }, (res) => {
      if (res.statusCode >= 300 && res.statusCode < 400 && res.headers.location) {
        return fetchHtml(res.headers.location).then(resolve).catch(reject); // Follow redirect
      }
      
      // Ler como buffer primeiro
      const chunks = [];
      res.on('data', (chunk) => chunks.push(chunk));
      res.on('end', () => {
        const buffer = Buffer.concat(chunks);
        
        // Sites brasileiros (.gov.br, .planalto.gov.br) SEMPRE vêm em Latin1
        // mesmo quando declaram UTF-8 no header
        const isBrazilianGov = url.includes('.gov.br') || url.includes('planalto.gov.br');
        
        let data;
        if (isBrazilianGov) {
          // Forçar Latin1 para sites do governo brasileiro
          data = buffer.toString('latin1');
        } else {
          // Outros sites: tentar detectar do header
          const contentType = res.headers['content-type'] || '';
          const charset = contentType.match(/charset=([^\s;]+)/i);
          const encoding = charset ? charset[1].toLowerCase() : 'utf-8';
          
          if (encoding === 'iso-8859-1' || encoding === 'latin1') {
            data = buffer.toString('latin1');
          } else {
            data = buffer.toString('utf8');
          }
        }
        
        resolve(data);
      });
    });
    req.on('error', reject);
  });
}

// Função Helper: Limpar HTML para Texto
function htmlToText(html) {
  if (!html) return '';
  // Remover scripts e styles
  let text = html.replace(/<script[^>]*>([\s\S]*?)<\/script>/gi, '');
  text = text.replace(/<style[^>]*>([\s\S]*?)<\/style>/gi, '');
  // Converter tags de bloco em quebras de linha
  text = text.replace(/<(br|p|div|li|tr)[^>]*>/gi, '\n');
  // Remover tags restantes
  text = text.replace(/<[^>]+>/g, '');
  // Decodificar entidades HTML
  text = text
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&#(\d+);/g, (match, dec) => String.fromCharCode(dec))
    .replace(/&#x([0-9a-f]+);/gi, (match, hex) => String.fromCharCode(parseInt(hex, 16)));
  
  // Normalizar espaços
  return text.split('\n').map((l) => l.trim()).filter((l) => l).join('\n');
}

async function run() {
  console.log('\n━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━');
  console.log('📥 DOWNLOAD DAS LEIS FEDERAIS (Planalto)');
  console.log('━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━\n');
  
  // Garantir diretórios
  Object.values(DIRS).forEach(dir => fs.mkdirSync(dir, { recursive: true }));

  let sucessos = 0;
  let erros = 0;

  for (const item of TARGETS) {
    console.log(`📄 ${item.tipo} ${item.numero}/${item.ano} - ${item.titulo}`);
    
    try {
      // 1. Baixar Conteúdo
      let conteudo = '';
      if (item.url) {
        console.log(`   🌐 Baixando de: ${item.url}`);
        const html = await fetchHtml(item.url);
        conteudo = htmlToText(html);
      } else {
        console.log('   ⚠️  Sem URL definida, criando placeholder.');
        conteudo = `[Texto não baixado automaticamente. Inserir manualmente para ${item.titulo}]`;
      }

      // 2. Salvar Arquivo TXT com encoding UTF-8 explícito
      const filename = `${item.tipo}_${item.numero}_${item.ano}.txt`.replace(/[^a-z0-9_.]/gi, '_');
      const filepath = path.join(item.folder, filename);
      fs.writeFileSync(filepath, conteudo, { encoding: 'utf8' });
      console.log(`   ✅ Salvo em: ${filename}\n`);
      sucessos++;

    } catch (err) {
      console.error(`   ❌ ERRO: ${err.message}\n`);
      erros++;
    }
  }

  console.log('━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━');
  console.log('📊 RESUMO DO DOWNLOAD');
  console.log('━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━');
  console.log(`✅ Sucessos: ${sucessos}`);
  console.log(`❌ Erros: ${erros}`);
  console.log(`📁 Total: ${TARGETS.length}`);
  console.log('━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━\n');
  console.log('🎯 Próximo passo: node scripts/popular-base-juridica.js\n');
  console.log('   (INs e manuais: scripts separados futuros)\n');
}

run();
