/**
 * 📚 POPULAR BASE JURÍDICA - APENAS LEIS FEDERAIS (Planalto)
 * Adiciona à tabela legal_documents somente leis federais com url_origem Planalto.
 * Não apaga o que já existe: só insere o que ainda não estiver (evita duplicar).
 *
 * ⚠️ Este script insere só METADADOS (conteudo_texto = NULL).
 * Para o painel Leis do Consultor exibir texto, rode depois:
 *   node scripts/popular-texto-leis.js --apply
 * (incluso automaticamente em `npm run popular:referencia`)
 *
 * Executar: node scripts/popular-base-juridica.js
 */

require('dotenv').config({ path: require('path').join(__dirname, '..', '.env') });
const { poolReferencia: pool } = require('../config/database');

/** Verifica se já existe (por categoria + tipo + numero + ano, ou categoria + titulo quando numero/ano nulos) */
async function existe(client, doc) {
  if (doc.numero != null && doc.ano != null) {
    const r = await client.query(
      `SELECT 1 FROM legal_documents WHERE categoria = $1 AND tipo = $2 AND numero = $3 AND ano = $4 LIMIT 1`,
      [doc.categoria, doc.tipo, String(doc.numero), doc.ano]
    );
    return r.rows.length > 0;
  }
  const r = await client.query(
    `SELECT 1 FROM legal_documents WHERE categoria = $1 AND titulo = $2 LIMIT 1`,
    [doc.categoria, doc.titulo]
  );
  return r.rows.length > 0;
}

async function inserirSeNaoExistir(client, doc) {
  const ja = await existe(client, doc);
  if (ja) return false;
  await client.query(
    `INSERT INTO legal_documents 
     (categoria, tipo, numero, ano, orgao, titulo, descricao, icone, url_origem, caminho_arquivo, conteudo_texto, conteudo_json, regimes_aplicaveis)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, NULL, NULL, NULL, $10)`,
    [
      doc.categoria,
      doc.tipo,
      doc.numero,
      doc.ano,
      doc.orgao,
      doc.titulo,
      doc.descricao,
      doc.icone || '📜',
      doc.url_origem,
      doc.regimes_aplicaveis || ['TODOS']
    ]
  );
  return true;
}

async function run() {
  const client = await pool.connect();
  try {
    console.log('\n━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━');
    console.log('📚 POPULAÇÃO DA BASE JURÍDICA (apenas Leis Federais)');
    console.log('━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━\n');

    await client.query('BEGIN');
    console.log('📌 Inserindo apenas itens que ainda não existem (não apaga o que já está no banco).\n');

    let totalNovos = 0;

    // ==================== 1. LEIS FEDERAIS (Planalto) ====================
    console.log('📜 LEIS FEDERAIS');
    const leisFederais = [
      { tipo: 'LC', numero: '214', ano: 2025, titulo: 'Regulamentação da Reforma Tributária (IBS, CBS, IS)', descricao: 'Regulamenta a EC 132/2023.', url_origem: 'https://www.planalto.gov.br/ccivil_03/leis/lcp/lcp214.htm', regimes: ['TODOS'] },
      { tipo: 'LC', numero: '123', ano: 2006, titulo: 'Estatuto Nacional da Microempresa e da Empresa de Pequeno Porte', descricao: 'Simples Nacional.', url_origem: 'https://www.planalto.gov.br/ccivil_03/leis/lcp/lcp123.htm', regimes: ['MEI', 'SIMPLES'] },
      { tipo: 'LC', numero: '116', ano: 2003, titulo: 'Lei do ISS', descricao: 'Imposto Sobre Serviços.', url_origem: 'https://www.planalto.gov.br/ccivil_03/leis/lcp/lcp116.htm', regimes: ['TODOS'] },
      { tipo: 'LC', numero: '87', ano: 1996, titulo: 'Lei Kandir - ICMS', descricao: 'ICMS nas operações interestaduais.', url_origem: 'https://www.planalto.gov.br/ccivil_03/leis/lcp/lcp87.htm', regimes: ['TODOS'] },
      { tipo: 'EC', numero: '132', ano: 2023, titulo: 'Emenda Constitucional da Reforma Tributária', descricao: 'IBS, CBS, Imposto Seletivo.', url_origem: 'https://www.planalto.gov.br/ccivil_03/constituicao/emendas/emc/emc132.htm', regimes: ['TODOS'] },
      { tipo: 'LEI', numero: '14.754', ano: 2023, titulo: 'Marco Legal das Garantias', descricao: 'Garantias creditórias e temas empresariais.', url_origem: 'https://www.planalto.gov.br/ccivil_03/_ato2023-2026/2023/lei/l14754.htm', regimes: ['TODOS'] },
      { tipo: 'LEI', numero: '14.430', ano: 2022, titulo: 'Lei das Sociedades Empresárias (parte societária)', descricao: 'Altera Código Civil e Lei de Sociedades.', url_origem: 'https://www.planalto.gov.br/ccivil_03/_ato2019-2022/2022/lei/l14430.htm', regimes: ['TODOS'] },
      { tipo: 'LEI', numero: '6.404', ano: 1976, titulo: 'Lei das S.A. - Sociedades por Ações', descricao: 'Disposições sobre sociedades anônimas.', url_origem: 'https://www.planalto.gov.br/ccivil_03/leis/l6404consol.htm', regimes: ['TODOS'] },
      { tipo: 'LEI', numero: '5.172', ano: 1966, titulo: 'Código Tributário Nacional (CTN)', descricao: 'Sistema Tributário Nacional.', url_origem: 'https://www.planalto.gov.br/ccivil_03/leis/l5172compilado.htm', regimes: ['TODOS'] },
      { tipo: 'LEI', numero: '8.212', ano: 1991, titulo: 'Lei da Seguridade Social (Plano de Custeio)', descricao: 'Organização da Seguridade Social.', url_origem: 'https://www.planalto.gov.br/ccivil_03/leis/l8212cons.htm', regimes: ['TODOS'] },
      { tipo: 'LEI', numero: '8.213', ano: 1991, titulo: 'Lei dos Benefícios da Previdência Social', descricao: 'Planos de Benefícios.', url_origem: 'https://www.planalto.gov.br/ccivil_03/leis/l8213cons.htm', regimes: ['TODOS'] },
      { tipo: 'LEI', numero: '9.249', ano: 1995, titulo: 'IRPJ - Lucro Presumido e Real', descricao: 'Altera legislação do IRPJ e CSLL.', url_origem: 'https://www.planalto.gov.br/ccivil_03/leis/l9249.htm', regimes: ['LUCRO_PRESUMIDO', 'LUCRO_REAL'] },
      { tipo: 'LEI', numero: '9.430', ano: 1996, titulo: 'Legislação Tributária Federal', descricao: 'Processo de consulta e demais normas.', url_origem: 'https://www.planalto.gov.br/ccivil_03/leis/l9430.htm', regimes: ['LUCRO_PRESUMIDO', 'LUCRO_REAL'] },
      { tipo: 'LEI', numero: '10.406', ano: 2002, titulo: 'Código Civil (Parte Empresarial)', descricao: 'Empresas e obrigações civis.', url_origem: 'https://www.planalto.gov.br/ccivil_03/leis/2002/l10406compilada.htm', regimes: ['TODOS'] },
      { tipo: 'LEI', numero: '10.833', ano: 2003, titulo: 'COFINS não-cumulativa', descricao: 'Altera legislação tributária - COFINS.', url_origem: 'https://www.planalto.gov.br/ccivil_03/leis/2003/l10.833.htm', regimes: ['LUCRO_REAL'] },
      { tipo: 'LEI', numero: '10.865', ano: 2004, titulo: 'PIS/PASEP e COFINS - Importação', descricao: 'Contribuições na importação.', url_origem: 'https://www.planalto.gov.br/ccivil_03/_ato2004-2006/2004/lei/l10.865.htm', regimes: ['TODOS'] },
      { tipo: 'LEI', numero: '10.637', ano: 2002, titulo: 'PIS e COFINS - regime cumulativo', descricao: 'Contribuições para PIS e COFINS.', url_origem: 'https://www.planalto.gov.br/ccivil_03/leis/2002/l10637.htm', regimes: ['TODOS'] },
      { tipo: 'LEI', numero: '11.196', ano: 2005, titulo: 'Lei do Bem - incentivos à inovação', descricao: 'Incentivos fiscais à pesquisa e desenvolvimento.', url_origem: 'https://www.planalto.gov.br/ccivil_03/_ato2004-2006/2005/lei/l11196.htm', regimes: ['LUCRO_REAL'] },
      { tipo: 'LEI', numero: '12.546', ano: 2011, titulo: 'Reforma tributária (REPASS, redução tributária)', descricao: 'Altera PIS, COFINS, CIDE, IPI.', url_origem: 'https://www.planalto.gov.br/ccivil_03/_ato2011-2014/2011/lei/l12546.htm', regimes: ['TODOS'] },
      { tipo: 'LEI', numero: '12.814', ano: 2013, titulo: 'Cooperativas de trabalho', descricao: 'Cooperativas de trabalho e obrigações.', url_origem: 'https://www.planalto.gov.br/ccivil_03/_ato2011-2014/2013/lei/l12814.htm', regimes: ['TODOS'] },
      { tipo: 'LEI', numero: '13.874', ano: 2019, titulo: 'Lei da Liberdade Econômica', descricao: 'Direito à livre iniciativa e Carta de Direitos.', url_origem: 'https://www.planalto.gov.br/ccivil_03/_ato2019-2022/2019/lei/l13874.htm', regimes: ['TODOS'] },
    ];

    for (const lei of leisFederais) {
      const inserido = await inserirSeNaoExistir(client, {
        categoria: 'FEDERAL',
        tipo: lei.tipo,
        numero: lei.numero,
        ano: lei.ano,
        orgao: 'PLANALTO',
        titulo: lei.titulo,
        descricao: lei.descricao,
        url_origem: lei.url_origem,
        regimes_aplicaveis: lei.regimes
      });
      if (inserido) totalNovos++;
    }
    console.log(`   Leis federais: ${totalNovos} novas inseridas (já existentes foram mantidas).\n`);

    await client.query('COMMIT');
    console.log('━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━');
    console.log('✅ BASE JURÍDICA (LEIS FEDERAIS) ATUALIZADA');
    console.log('━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━');
    console.log(`📚 Novas leis inseridas nesta execução: ${totalNovos}`);
    console.log('   (Leis que já existiam no banco foram mantidas.)');
    console.log('━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━\n');
  } catch (err) {
    await client.query('ROLLBACK');
    console.error('❌ ERRO:', err.message);
    throw err;
  } finally {
    client.release();
    await pool.end();
  }
}

run()
  .then(() => process.exit(0))
  .catch(() => process.exit(1));
