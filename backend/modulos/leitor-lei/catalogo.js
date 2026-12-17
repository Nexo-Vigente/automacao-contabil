/**
 * Leitor de Lei — catálogo das leis disponíveis para leitura.
 *
 * Fonte: os .txt oficiais já versionados em `backend/data/base_legal/` (os mesmos que
 * o Consultor e o motor da Reforma usam). Nada de rede: leitura é offline e de graça.
 *
 * Cada lei tem um slug estável (`lc-214-2025`) — é ele que vai na URL do módulo e no
 * caminho do cache de explicações (`data/leitor_lei/<slug>/art-NNN.json`).
 */
'use strict';

const fs = require('fs');
const path = require('path');

const RAIZ = path.join(__dirname, '../../data/base_legal');
const MANIFESTO_ATUALIZACOES = path.join(RAIZ, 'atualizacoes-oficiais.json');

/** Pastas lidas, na ordem em que aparecem na tela. */
const GRUPOS = [
  { pasta: 'projetos', rotulo: 'Projetos aprovados — ainda não vigentes' },
  { pasta: 'federal', rotulo: 'Leis federais' },
  { pasta: 'infralegais', rotulo: 'Decretos e atos infralegais' },
  { pasta: 'normas_rfb', rotulo: 'Normas da Receita Federal' },
  { pasta: 'manuais', rotulo: 'Manuais oficiais' },
];

/**
 * Eixo temático — é assim que o seletor agrupa, e não mais por pasta.
 * A Reforma vem primeiro porque é ela que manda no calendário de 2026/2027:
 * a lei, depois o regulamento que a detalha, depois os atos que marcam prazo.
 */
const CATEGORIAS = [
  { chave: 'reforma-lei', rotulo: 'Reforma Tributária — a lei' },
  { chave: 'reforma-regulamento', rotulo: 'Reforma — regulamentos do IBS e da CBS' },
  { chave: 'reforma-atos', rotulo: 'Reforma — atos, prazos e obrigações' },
  { chave: 'simples', rotulo: 'Simples Nacional e MEI' },
  { chave: 'tributos-atuais', rotulo: 'Tributos do sistema atual' },
  { chave: 'base-geral', rotulo: 'Base geral — Trabalho, CTN, Civil e Previdência' },
  { chave: 'projetos', rotulo: 'Projetos aprovados — ainda não vigentes' },
];

/** Categoria de cada arquivo. O que não estiver aqui cai no padrão da pasta. */
const CATEGORIA_DO_ARQUIVO = {
  'EC_132_2023.txt': 'reforma-lei',
  'LC_214_2025.txt': 'reforma-lei',
  'LC_227_2026.txt': 'reforma-lei',

  'DECRETO_12955_2026.txt': 'reforma-regulamento',
  'DECRETO_13075_2026.txt': 'reforma-regulamento',
  'RESOLUCAO_CGIBS_6_2026.txt': 'reforma-regulamento',
  'RESOLUCAO_CGIBS_13_2026.txt': 'reforma-regulamento',

  'ATO_CONJUNTO_RFB_CGIBS_1_2025.txt': 'reforma-atos',
  'ATO_CONJUNTO_RFB_CGIBS_2_2026.txt': 'reforma-atos',
  'ATO_CONJUNTO_RFB_CGIBS_3_2026.txt': 'reforma-atos',
  'ATO_CONJUNTO_RFB_CGIBS_4_2026.txt': 'reforma-atos',
  'ATO_CONJUNTO_RFB_CGIBS_5_2026.txt': 'reforma-atos',
  'ATO_CONJUNTO_RFB_CGIBS_6_2026.txt': 'reforma-atos',
  'ATO_CONJUNTO_RFB_CGIBS_7_2026.txt': 'reforma-atos',
  'ATO_TECNICO_CONJUNTO_RFB_CGIBS_1_2026.txt': 'reforma-atos',
  'ATO_TECNICO_CONJUNTO_RFB_CGIBS_2_2026.txt': 'reforma-atos',
  'ATO_TECNICO_CONJUNTO_RFB_CGIBS_3_2026.txt': 'reforma-atos',
  'ATO_TECNICO_CONJUNTO_RFB_CGIBS_4_2026.txt': 'reforma-atos',
  'ATO_TECNICO_CONJUNTO_RFB_CGIBS_5_2026.txt': 'reforma-atos',
  'ATO_TECNICO_CONJUNTO_RFB_CGIBS_6_2026.txt': 'reforma-atos',
  'ATO_TECNICO_CONJUNTO_RFB_CGIBS_7_2026.txt': 'reforma-atos',
  'ATO_TECNICO_CONJUNTO_RFB_CGIBS_8_2026.txt': 'reforma-atos',
  'PORTARIA_CONJUNTA_MF_CGIBS_7_2026.txt': 'reforma-atos',
  'RESOLUCAO_CGIBS_1_2026.txt': 'reforma-atos',
  'RESOLUCAO_CGIBS_2_2026.txt': 'reforma-atos',
  'RESOLUCAO_CGIBS_3_2026.txt': 'reforma-atos',
  'RESOLUCAO_CGIBS_4_2026.txt': 'reforma-atos',
  'RESOLUCAO_CGIBS_5_2026.txt': 'reforma-atos',
  'RESOLUCAO_CGIBS_7_2026.txt': 'reforma-atos',
  'RESOLUCAO_CGIBS_8_2026.txt': 'reforma-atos',
  'RESOLUCAO_CGIBS_9_2026.txt': 'reforma-atos',
  'RESOLUCAO_CGIBS_10_2026.txt': 'reforma-atos',
  'RESOLUCAO_CGIBS_11_2026.txt': 'reforma-atos',
  'RESOLUCAO_CGIBS_12_2026.txt': 'reforma-atos',
  'RESOLUCAO_CGIBS_14_2026.txt': 'reforma-atos',
  'RESOLUCAO_CGIBS_15_2026.txt': 'reforma-atos',
  'RESOLUCAO_CGIBS_16_2026.txt': 'reforma-atos',
  'RESOLUCAO_CGIBS_17_2026.txt': 'reforma-atos',
  'RESOLUCAO_CGIBS_18_2026.txt': 'reforma-atos',

  'LC_123_2006.txt': 'simples',
  'RESOLUCAO_CGSN_140_2018.txt': 'simples',
  'RESOLUCAO_CGSN_176_2024.txt': 'simples',
  'RESOLUCAO_CGSN_177_2024.txt': 'simples',
  'RESOLUCAO_CGSN_178_2024.txt': 'simples',
  'RESOLUCAO_CGSN_179_2025.txt': 'simples',
  'RESOLUCAO_CGSN_180_2025.txt': 'simples',
  'RESOLUCAO_CGSN_181_2025.txt': 'simples',
  'RESOLUCAO_CGSN_182_2025.txt': 'simples',
  'RESOLUCAO_CGSN_183_2025.txt': 'simples',
  'RESOLUCAO_CGSN_184_2025.txt': 'simples',
  'RESOLUCAO_CGSN_185_2026.txt': 'simples',
  'RESOLUCAO_CGSN_186_2026.txt': 'simples',
  'RESOLUCAO_CGSN_187_2026.txt': 'simples',
  'RESOLUCAO_CGSN_190_2026.txt': 'simples',
  'RESOLUCAO_CGSN_191_2026.txt': 'simples',
  'RESOLUCAO_CGSN_192_2026.txt': 'simples',
  'RESOLUCAO_CGSN_193_2026.txt': 'simples',
  'RESOLUCAO_CGSN_194_2026.txt': 'simples',
  'PORTARIA_CGSN_56_2026.txt': 'simples',
  'PORTARIA_CGSN_57_2026.txt': 'simples',
  'PORTARIA_CGSN_58_2026.txt': 'simples',

  'LC_116_2003.txt': 'tributos-atuais',
  'LC_87_1996.txt': 'tributos-atuais',
  'LC_235_2026.txt': 'tributos-atuais',
  'LC_237_2026.txt': 'tributos-atuais',
  'LEI_9249_1995.txt': 'tributos-atuais',
  'LEI_9430_1996.txt': 'tributos-atuais',
  'DECRETO_LEI_1598_1977.txt': 'tributos-atuais',
  'DECRETO_9580_2018.txt': 'tributos-atuais',
  'IN_RFB_1700_2017.txt': 'tributos-atuais',
  'IN_RFB_2342_2026.txt': 'tributos-atuais',
  'IN_RFB_2343_2026.txt': 'tributos-atuais',
  'IN_RFB_2344_2026.txt': 'tributos-atuais',
  'LEI_10833_2003.txt': 'tributos-atuais',
  'LEI_10865_2004.txt': 'tributos-atuais',

  'CF_1988.txt': 'base-geral',
  'LEI_5172_1966.txt': 'base-geral',
  'LEI_8212_1991.txt': 'base-geral',
  'LEI_8213_1991.txt': 'base-geral',
  'LEI_10406_2002.txt': 'base-geral',
  'DECRETO_LEI_5452_1943.txt': 'base-geral',

  'PL_462_2011_APROVADO_CAMARA.txt': 'projetos',
};

/** Categoria padrão por pasta, para lei nova largada no disco sem cadastro. */
const CATEGORIA_DA_PASTA = {
  projetos: 'projetos',
  federal: 'base-geral',
  infralegais: 'reforma-atos',
  normas_rfb: 'reforma-atos',
  manuais: 'reforma-atos',
};

/**
 * Data oficial da norma (ISO). É o que ordena o "últimas atualizações" do seletor.
 * Quem não está aqui tem a data lida do próprio cabeçalho do .txt.
 */
const DATA_DO_ARQUIVO = {
  'CF_1988.txt': '1988-10-05',
  'EC_132_2023.txt': '2023-12-20',
  'LC_214_2025.txt': '2025-01-16',
  'LC_227_2026.txt': '2026-01-13',
  'DECRETO_12955_2026.txt': '2026-04-29',
  'DECRETO_13075_2026.txt': '2026-07-21',
  'RESOLUCAO_CGIBS_6_2026.txt': '2026-04-30',
  'RESOLUCAO_CGIBS_13_2026.txt': '2026-07-22',
  'ATO_CONJUNTO_RFB_CGIBS_1_2025.txt': '2025-12-22',
  'ATO_CONJUNTO_RFB_CGIBS_2_2026.txt': '2026-05-27',
  'ATO_CONJUNTO_RFB_CGIBS_3_2026.txt': '2026-06-19',
  'ATO_CONJUNTO_RFB_CGIBS_4_2026.txt': '2026-07-30',
  'ATO_TECNICO_CONJUNTO_RFB_CGIBS_1_2026.txt': '2026-07-31',
  'ATO_CONJUNTO_RFB_CGIBS_5_2026.txt': '2026-08-12',
  'ATO_CONJUNTO_RFB_CGIBS_6_2026.txt': '2026-08-28',
  'ATO_CONJUNTO_RFB_CGIBS_7_2026.txt': '2026-11-13',
  'ATO_TECNICO_CONJUNTO_RFB_CGIBS_2_2026.txt': '2026-08-21',
  'ATO_TECNICO_CONJUNTO_RFB_CGIBS_3_2026.txt': '2026-09-02',
  'ATO_TECNICO_CONJUNTO_RFB_CGIBS_4_2026.txt': '2026-08-28',
  'ATO_TECNICO_CONJUNTO_RFB_CGIBS_5_2026.txt': '2026-09-22',
  'ATO_TECNICO_CONJUNTO_RFB_CGIBS_6_2026.txt': '2026-09-28',
  'ATO_TECNICO_CONJUNTO_RFB_CGIBS_7_2026.txt': '2026-09-28',
  'ATO_TECNICO_CONJUNTO_RFB_CGIBS_8_2026.txt': '2026-09-29',
  'PORTARIA_CONJUNTA_MF_CGIBS_7_2026.txt': '2026-04-30',
  'RESOLUCAO_CGIBS_1_2026.txt': '2026-02-23',
  'RESOLUCAO_CGIBS_2_2026.txt': '2026-03-10',
  'RESOLUCAO_CGIBS_3_2026.txt': '2026-03-10',
  'RESOLUCAO_CGIBS_4_2026.txt': '2026-04-08',
  'RESOLUCAO_CGIBS_5_2026.txt': '2026-04-30',
  'RESOLUCAO_CGIBS_7_2026.txt': '2026-05-18',
  'RESOLUCAO_CGIBS_8_2026.txt': '2026-05-26',
  'RESOLUCAO_CGIBS_9_2026.txt': '2026-06-10',
  'RESOLUCAO_CGIBS_10_2026.txt': '2026-06-29',
  'RESOLUCAO_CGIBS_11_2026.txt': '2026-06-30',
  'RESOLUCAO_CGIBS_12_2026.txt': '2026-07-17',
  'RESOLUCAO_CGIBS_14_2026.txt': '2026-07-29',
  'RESOLUCAO_CGIBS_15_2026.txt': '2026-07-29',
  'RESOLUCAO_CGIBS_16_2026.txt': '2026-07-29',
  'RESOLUCAO_CGIBS_17_2026.txt': '2026-07-30',
  'RESOLUCAO_CGIBS_18_2026.txt': '2026-09-15',
  'LC_123_2006.txt': '2006-12-14',
  'RESOLUCAO_CGSN_140_2018.txt': '2018-05-22',
  'RESOLUCAO_CGSN_176_2024.txt': '2024-06-19',
  'RESOLUCAO_CGSN_177_2024.txt': '2024-06-19',
  'RESOLUCAO_CGSN_178_2024.txt': '2024-12-10',
  'RESOLUCAO_CGSN_179_2025.txt': '2025-05-23',
  'RESOLUCAO_CGSN_180_2025.txt': '2025-09-03',
  'RESOLUCAO_CGSN_181_2025.txt': '2025-09-26',
  'RESOLUCAO_CGSN_182_2025.txt': '2025-09-26',
  'RESOLUCAO_CGSN_183_2025.txt': '2025-09-26',
  'RESOLUCAO_CGSN_184_2025.txt': '2025-11-04',
  'RESOLUCAO_CGSN_185_2026.txt': '2026-03-11',
  'RESOLUCAO_CGSN_186_2026.txt': '2026-04-09',
  'RESOLUCAO_CGSN_187_2026.txt': '2026-04-09',
  'RESOLUCAO_CGSN_190_2026.txt': '2026-08-04',
  'RESOLUCAO_CGSN_191_2026.txt': '2026-08-04',
  'RESOLUCAO_CGSN_192_2026.txt': '2026-08-04',
  'RESOLUCAO_CGSN_193_2026.txt': '2026-08-04',
  'RESOLUCAO_CGSN_194_2026.txt': '2026-09-25',
  'PORTARIA_CGSN_56_2026.txt': '2026-03-03',
  'PORTARIA_CGSN_57_2026.txt': '2026-03-11',
  'PORTARIA_CGSN_58_2026.txt': '2026-09-02',
  'LC_116_2003.txt': '2003-07-31',
  'LC_87_1996.txt': '1996-09-13',
  'LC_235_2026.txt': '2026-08-27',
  'LC_237_2026.txt': '2026-09-15',
  'LEI_9249_1995.txt': '1995-12-26',
  'LEI_9430_1996.txt': '1996-12-27',
  'DECRETO_LEI_1598_1977.txt': '1977-12-26',
  'DECRETO_9580_2018.txt': '2018-11-22',
  'IN_RFB_1700_2017.txt': '2017-03-14',
  'IN_RFB_2342_2026.txt': '2026-09-15',
  'IN_RFB_2343_2026.txt': '2026-09-17',
  'IN_RFB_2344_2026.txt': '2026-09-18',
  'LEI_10833_2003.txt': '2003-12-29',
  'LEI_10865_2004.txt': '2004-04-30',
  'LEI_5172_1966.txt': '1966-10-25',
  'LEI_8212_1991.txt': '1991-07-24',
  'LEI_8213_1991.txt': '1991-07-24',
  'LEI_10406_2002.txt': '2002-01-10',
  'DECRETO_LEI_5452_1943.txt': '1943-05-01',
  'PL_462_2011_APROVADO_CAMARA.txt': '2026-08-12',
};

/**
 * Metadados curados por arquivo. O que não estiver aqui entra com o nome derivado
 * do arquivo — nenhuma lei fica de fora do leitor por falta de cadastro.
 */
const META = {
  'CF_1988.txt': {
    slug: 'constituicao-federal-1988',
    titulo: 'Constituição Federal de 1988',
    nome: 'Constituição da República Federativa do Brasil',
    ementa: 'Texto compilado da Constituição de 5 de outubro de 1988.',
    url: 'https://www.planalto.gov.br/ccivil_03/constituicao/constituicao.htm',
  },
  'PL_462_2011_APROVADO_CAMARA.txt': {
    slug: 'pl-462-2011-aprovado-camara',
    titulo: 'PL 462/2011',
    nome: 'Aluguel consignado — texto aprovado pela Câmara',
    ementa:
      'Texto aprovado pela Câmara dos Deputados em 12/08/2026. Permite consignar aluguel e encargos locatícios em folha de pagamento. Ainda não é lei e aguarda apreciação do Senado Federal.',
    destaque: true,
    url: 'https://www.camara.leg.br/proposicoesWeb/fichadetramitacao?idProposicao=492267',
  },
  'LC_214_2025.txt': {
    slug: 'lc-214-2025',
    titulo: 'LC 214/2025',
    nome: 'Regulamentação da Reforma Tributária (IBS, CBS e IS)',
    ementa:
      'Institui o Imposto sobre Bens e Serviços (IBS), a Contribuição Social sobre Bens e Serviços (CBS) e o Imposto Seletivo (IS); cria o Comitê Gestor do IBS.',
    destaque: true,
    url: 'https://www.planalto.gov.br/ccivil_03/leis/lcp/lcp214.htm',
  },
  'LC_227_2026.txt': {
    slug: 'lc-227-2026',
    titulo: 'LC 227/2026',
    nome: 'Ajustes na LC 214/2025',
    ementa: 'Altera a LC 214/2025 (Reforma Tributária) — texto das alterações.',
    url: 'https://www.planalto.gov.br/ccivil_03/leis/lcp/lcp227.htm',
  },
  'LC_123_2006.txt': {
    slug: 'lc-123-2006',
    titulo: 'LC 123/2006',
    nome: 'Simples Nacional e Estatuto da ME/EPP',
    ementa:
      'Institui o Estatuto Nacional da Microempresa e da Empresa de Pequeno Porte — regime do Simples Nacional e do MEI.',
    destaque: true,
    url: 'https://www.planalto.gov.br/ccivil_03/leis/lcp/lcp123.htm',
  },
  'LC_116_2003.txt': {
    slug: 'lc-116-2003',
    titulo: 'LC 116/2003',
    nome: 'ISS — Imposto Sobre Serviços',
    ementa: 'Dispõe sobre o ISS de competência dos Municípios e do Distrito Federal (lista de serviços).',
    url: 'https://www.planalto.gov.br/ccivil_03/leis/lcp/lcp116.htm',
  },
  'LC_87_1996.txt': {
    slug: 'lc-87-1996',
    titulo: 'LC 87/1996',
    nome: 'Lei Kandir — ICMS',
    ementa: 'Dispõe sobre o ICMS — imposto dos Estados sobre circulação de mercadorias e serviços.',
    url: 'https://www.planalto.gov.br/ccivil_03/leis/lcp/lcp87.htm',
  },
  'EC_132_2023.txt': {
    slug: 'ec-132-2023',
    titulo: 'EC 132/2023',
    nome: 'Emenda Constitucional da Reforma Tributária',
    ementa: 'Altera a Constituição para instituir a Reforma Tributária sobre o consumo.',
    url: 'https://www.planalto.gov.br/ccivil_03/constituicao/emendas/emc/emc132.htm',
  },
  'LEI_5172_1966.txt': {
    slug: 'ctn-lei-5172-1966',
    titulo: 'CTN — Lei 5.172/1966',
    nome: 'Código Tributário Nacional',
    ementa: 'Normas gerais de direito tributário aplicáveis à União, Estados e Municípios.',
    url: 'https://www.planalto.gov.br/ccivil_03/leis/l5172compilado.htm',
  },
  'LEI_9249_1995.txt': {
    slug: 'lei-9249-1995',
    titulo: 'Lei 9.249/1995',
    nome: 'IRPJ e CSLL — regras gerais',
    ementa: 'Altera a legislação do imposto de renda das pessoas jurídicas e da contribuição social sobre o lucro líquido.',
    url: 'https://www.planalto.gov.br/ccivil_03/leis/l9249.htm',
  },
  'LEI_9430_1996.txt': {
    slug: 'lei-9430-1996',
    titulo: 'Lei 9.430/1996',
    nome: 'Lucro Presumido, Lucro Real e fiscalização',
    ementa: 'Legislação tributária federal — apuração do IRPJ/CSLL, retenções e processo administrativo.',
    url: 'https://www.planalto.gov.br/ccivil_03/leis/l9430.htm',
  },
  'DECRETO_LEI_1598_1977.txt': {
    slug: 'decreto-lei-1598-1977',
    titulo: 'Decreto-Lei 1.598/1977',
    nome: 'Estrutura do Lucro Real e do Lalur',
    ementa: 'Altera a legislação do imposto sobre a renda e estabelece a estrutura fundamental de apuração do lucro real.',
    url: 'https://www2.camara.leg.br/legin/fed/declei/1970-1979/decreto-lei-1598-26-dezembro-1977-367436-norma-pe.html',
  },
  'DECRETO_9580_2018.txt': {
    slug: 'decreto-9580-2018',
    titulo: 'Decreto 9.580/2018',
    nome: 'Regulamento do Imposto sobre a Renda — RIR/2018',
    ementa: 'Regulamenta a tributação, a fiscalização, a arrecadação e a administração do Imposto sobre a Renda.',
    url: 'https://www2.camara.leg.br/legin/fed/decret/2018/decreto-9580-22-novembro-2018-787360-norma-pe.html',
  },
  'IN_RFB_1700_2017.txt': {
    slug: 'in-rfb-1700-2017',
    titulo: 'IN RFB 1.700/2017',
    nome: 'IRPJ, CSLL, PIS/Pasep e Cofins',
    ementa: 'Disciplina a determinação e o pagamento do IRPJ e da CSLL e o tratamento tributário de PIS/Pasep e Cofins relacionado à Lei 12.973/2014.',
    url: 'https://normas.receita.fazenda.gov.br/sijut2consulta/link.action?idAto=81268',
  },
  'IN_RFB_2342_2026.txt': {
    slug: 'in-rfb-2342-2026',
    titulo: 'IN RFB 2.342/2026',
    nome: 'CSLL — regras GloBE/OCDE',
    ementa: 'Altera a IN RFB 2.228/2024 sobre a CSLL no processo de adaptação às regras globais contra a erosão da base tributária (GloBE).',
    url: 'https://www.in.gov.br/web/dou/-/instrucao-normativa-rfb-n-2.342-de-15-de-setembro-de-2026-732885968',
  },
  'IN_RFB_2343_2026.txt': {
    slug: 'in-rfb-2343-2026',
    titulo: 'IN RFB 2.343/2026',
    nome: 'Serviços hospitalares e perdas em créditos',
    ementa:
      'Altera a IN RFB 1.700/2017 quanto a serviços hospitalares e ao tratamento tributário de perdas em créditos de instituições financeiras. A consolidação da IN 1.700 no Leitor permanece pendente.',
    url: 'https://www.in.gov.br/web/dou/-/instrucao-normativa-rfb-n-2.343-de-17-de-setembro-de-2026-732611655',
  },
  'IN_RFB_2344_2026.txt': {
    slug: 'in-rfb-2344-2026',
    titulo: 'IN RFB 2.344/2026',
    nome: 'PIS/Cofins — saldos credores de etanol',
    ementa:
      'Disciplina a utilização de saldos credores de PIS/Pasep e Cofins por produtores de etanol para compensação, nos termos do art. 5º da LC 235/2026.',
    url: 'https://www.in.gov.br/web/dou/-/instrucao-normativa-rfb-n-2.344-de-18-de-setembro-de-2026-733208159',
  },
  'LC_235_2026.txt': {
    slug: 'lc-235-2026',
    titulo: 'LC 235/2026',
    nome: 'Renúncias de receita e benefícios tributários excepcionais',
    ementa:
      'Dispõe sobre regras para renúncias de receita diante do choque energético e excepcionaliza benefícios tributários; base da IN RFB 2.344/2026 sobre créditos de PIS/Cofins de etanol.',
    url: 'https://www.planalto.gov.br/ccivil_03/leis/lcp/lcp235.htm',
  },
  'LC_237_2026.txt': {
    slug: 'lc-237-2026',
    titulo: 'LC 237/2026',
    nome: 'Exceções a regras de benefícios tributários (LC 229)',
    ementa:
      'Altera a LC 229/2026 para incluir exceções (datacenter, programas federais e desoneração de IRPJ/CSLL de resseguradoras locais, entre outras). Há mensagem de veto — conferir trechos vetados.',
    url: 'https://www.planalto.gov.br/ccivil_03/leis/lcp/lcp237.htm',
  },
  'LEI_10833_2003.txt': {
    slug: 'lei-10833-2003',
    titulo: 'Lei 10.833/2003',
    nome: 'COFINS não cumulativa',
    ementa: 'Cobrança não cumulativa da COFINS e retenções na fonte.',
    url: 'https://www.planalto.gov.br/ccivil_03/leis/2003/l10.833.htm',
  },
  'LEI_10865_2004.txt': {
    slug: 'lei-10865-2004',
    titulo: 'Lei 10.865/2004',
    nome: 'PIS/COFINS-Importação',
    ementa: 'Contribuição para o PIS/Pasep e COFINS incidentes na importação de bens e serviços.',
    url: 'https://www.planalto.gov.br/ccivil_03/_ato2004-2006/2004/lei/l10.865.htm',
  },
  'LEI_10406_2002.txt': {
    slug: 'codigo-civil-2002',
    titulo: 'Código Civil',
    nome: 'Lei 10.406/2002',
    ementa: 'Institui o Código Civil — contratos, empresa, sociedades e obrigações.',
    url: 'https://www.planalto.gov.br/ccivil_03/leis/2002/l10406compilada.htm',
  },
  'LEI_8212_1991.txt': {
    slug: 'lei-8212-1991',
    titulo: 'Lei 8.212/1991',
    nome: 'Custeio da Previdência Social',
    ementa: 'Organização da Seguridade Social e plano de custeio (contribuições previdenciárias).',
    url: 'https://www.planalto.gov.br/ccivil_03/leis/l8212cons.htm',
  },
  'LEI_8213_1991.txt': {
    slug: 'lei-8213-1991',
    titulo: 'Lei 8.213/1991',
    nome: 'Benefícios da Previdência Social',
    ementa: 'Planos de benefícios da Previdência Social.',
    url: 'https://www.planalto.gov.br/ccivil_03/leis/l8213cons.htm',
  },
  'DECRETO_LEI_5452_1943.txt': {
    slug: 'clt-decreto-lei-5452-1943',
    titulo: 'CLT — Decreto-Lei 5.452/1943',
    nome: 'Consolidação das Leis do Trabalho',
    ementa: 'Aprova a Consolidação das Leis do Trabalho (CLT), em texto atualizado.',
    destaque: true,
    area: 'Departamento Pessoal',
    url: 'https://www2.camara.leg.br/legin/fed/declei/1940-1949/decreto-lei-5452-1-maio-1943-415500-norma-pe.html',
  },
  'DECRETO_12955_2026.txt': {
    slug: 'decreto-12955-2026',
    titulo: 'Decreto 12.955/2026',
    nome: 'Regulamento da CBS',
    ementa: 'Regulamenta a Contribuição Social sobre Bens e Serviços (CBS).',
    destaque: true,
    url: 'https://www.planalto.gov.br/ccivil_03/_ato2023-2026/2026/decreto/d12955.htm',
  },
  'DECRETO_13075_2026.txt': {
    slug: 'decreto-13075-2026',
    titulo: 'Decreto 13.075/2026',
    nome: 'Ajustes no Regulamento da CBS',
    ementa: 'Altera o Decreto 12.955/2026 (Regulamento da CBS).',
  },
  'RESOLUCAO_CGIBS_6_2026.txt': {
    slug: 'resolucao-cgibs-6-2026',
    titulo: 'Resolução CGIBS 6/2026',
    nome: 'Regulamento do IBS',
    ementa:
      'Regulamenta o IBS no âmbito do Comitê Gestor (espelho do Regulamento da CBS). Art. 396 regulamenta o regime de bares/restaurantes da LC 214 art. 273.',
    destaque: true,
    url: 'https://cgibs.gov.br/regulamentos',
  },
  'RESOLUCAO_CGIBS_13_2026.txt': {
    slug: 'resolucao-cgibs-13-2026',
    titulo: 'Resolução CGIBS 13/2026',
    nome: 'Nova vigência do Regulamento do IBS',
    ementa:
      'Dá nova redação ao art. 617 do Regulamento do IBS (Resolução CGIBS 6/2026): escalona o que produz efeito já, o que vale a partir de 2027 e o que só em 2029 — inclusive as pessoas físicas do art. 105, adiadas para 1º/1/2027.',
    destaque: true,
    url: 'https://www.cgibs.gov.br/resolucoes',
  },
  'ATO_CONJUNTO_RFB_CGIBS_2_2026.txt': {
    slug: 'ato-conjunto-rfb-cgibs-2-2026',
    titulo: 'Ato Conjunto RFB/CGIBS 2/2026',
    nome: 'Split Payment — manual de integração',
    ementa:
      'Autoriza a publicação do Manual de Integração e do Swagger da Plataforma Pública do Split Payment, para os prestadores de serviços de pagamento que farão a segregação e o recolhimento de IBS e CBS na liquidação financeira.',
    url: 'https://www.cgibs.gov.br/atos-conjuntos',
  },
  'ATO_CONJUNTO_RFB_CGIBS_3_2026.txt': {
    slug: 'ato-conjunto-rfb-cgibs-3-2026',
    titulo: 'Ato Conjunto RFB/CGIBS 3/2026',
    nome: 'DeRE — documentação técnica',
    ementa:
      'Publica a documentação técnica da Declaração de Regimes Específicos (DeRE) na versão 1.1.0 — manual, leiautes, tabelas, regras de validação e XSD. Atinge serviços financeiros, planos de saúde e concursos de prognósticos.',
    url: 'https://www.cgibs.gov.br/atos-conjuntos',
  },
  'ATO_CONJUNTO_RFB_CGIBS_4_2026.txt': {
    slug: 'ato-conjunto-rfb-cgibs-4-2026',
    titulo: 'Ato Conjunto RFB/CGIBS 4/2026',
    nome: 'Cronograma dos documentos fiscais do IBS/CBS',
    ementa:
      'Define quando cada documento fiscal eletrônico passa a ser obrigatório: NF-e, NFC-e, CT-e e MDF-e em 3/8/2026; NFS-e em geral em 1º/10/2026 e os casos do inciso III em 1º/12/2026; NFCom em 1º/10; NF-e ABI (imóveis) em 1º/12; Duimp em 1º/1/2027. Optantes do Simples só em 1º/1/2027.',
    destaque: true,
    url: 'https://www.cgibs.gov.br/atos-conjuntos',
  },
  'ATO_CONJUNTO_RFB_CGIBS_7_2026.txt': {
    slug: 'ato-conjunto-rfb-cgibs-7-2026',
    titulo: 'Ato Conjunto RFB/CGIBS 7/2026',
    nome: 'Novas datas dos documentos fiscais do IBS/CBS',
    ementa:
      'Altera o Ato Conjunto 4/2026. Fora do Simples, parte da NFS-e, do bilhete de passagem e da nota de imóvel vai para 1/3/2027; gás, água, condomínio, locação e demais serviços vão para 1/1/2027. No Simples, as alíneas d a h do inciso III continuam em 1/1/2027 e as demais hipóteses passam para 1/3/2027. A DeRE mensal do regime regular, que vencia em 15/11 com outubro, passa para 15/12 com novembro.',
    destaque: true,
    url: 'https://www.in.gov.br/web/dou/-/ato-conjunto-rfb/cgibs-n-7-de-11-de-novembro-de-2026-744148934',
  },
  'ATO_TECNICO_CONJUNTO_RFB_CGIBS_1_2026.txt': {
    slug: 'ato-tecnico-conjunto-rfb-cgibs-1-2026',
    titulo: 'Ato Técnico Conjunto RFB/CGIBS 1/2026',
    nome: 'Notas Técnicas dos documentos fiscais',
    ementa:
      'Aprova e ratifica as Notas Técnicas de IBS e CBS dos documentos fiscais eletrônicos (NF-e/NFC-e, CT-e, BP-e, NF3e, NFCom, NFGas, NFAg) e as NTs SE/CGNFS-e 008 e 009 da NFS-e.',
    url: 'https://www.cgibs.gov.br/atos-tecnicos-conjuntos',
  },
  'ATO_TECNICO_CONJUNTO_RFB_CGIBS_5_2026.txt': {
    slug: 'ato-tecnico-conjunto-rfb-cgibs-5-2026',
    titulo: 'Ato Técnico Conjunto RFB/CGIBS 5/2026',
    nome: 'Split Payment — manuais atualizados',
    ementa:
      'Aprova documentação técnica da Plataforma Pública do Split Payment (manuais 1.0.1/1.1.1, openAPI, tempos, redes e segurança) e autoriza versões sequenciais só para correção material/redacional.',
    url: 'https://www.in.gov.br/web/dou/-/ato-tecnico-conjunto-rfb/suara/cgibs/diretoria-executiva-n-5-de-22-de-setembro-de-2026-733661547',
  },
  'ATO_TECNICO_CONJUNTO_RFB_CGIBS_6_2026.txt': {
    slug: 'ato-tecnico-conjunto-rfb-cgibs-6-2026',
    titulo: 'Ato Técnico Conjunto RFB/CGIBS 6/2026',
    nome: 'DeRE — documentação técnica 1.3',
    ementa:
      'Aprova a documentação técnica da Declaração de Regimes Específicos (DeRE) na versão 1.3 — MOD, leiautes, tabelas, regras de validação e XSD.',
    url: 'https://www.in.gov.br/web/dou/-/ato-tecnico-conjunto-rfb/sufis/cgibs/diretoria-executiva-n-6-de-28-de-setembro-de-2026-736014864',
  },
  'ATO_TECNICO_CONJUNTO_RFB_CGIBS_7_2026.txt': {
    slug: 'ato-tecnico-conjunto-rfb-cgibs-7-2026',
    titulo: 'Ato Técnico Conjunto RFB/CGIBS 7/2026',
    nome: 'NFS-e e NFS-e Via — notas técnicas',
    ementa:
      'Aprova documentação técnica da NFS-e (NT SE/CGNFS-e 009 v1.01 e anexos) e da NFS-e Via (NT 010 v1.00 e manual v1.02).',
    url: 'https://www.in.gov.br/web/dou/-/ato-tecnico-conjunto-rfb/sufis/cgibs/diretoria-executiva-n-7-de-28-de-setembro-de-2026-735924607',
  },
  'ATO_TECNICO_CONJUNTO_RFB_CGIBS_8_2026.txt': {
    slug: 'ato-tecnico-conjunto-rfb-cgibs-8-2026',
    titulo: 'Ato Técnico Conjunto RFB/CGIBS 8/2026',
    nome: 'NF-e, NFC-e, CT-e e demais DF-e — NTs',
    ementa:
      'Aprova notas técnicas de NF-e/NFC-e, CT-e, NFCom, BP-e, NF3e, NFAg e NFGas aplicáveis à CBS e ao IBS.',
    url: 'https://www.in.gov.br/web/dou/-/ato-tecnico-conjunto-rfb/sufis/cgibs/diretoria-executiva-n-8-de-29-de-setembro-de-2026-736014957',
  },
  'ATO_CONJUNTO_RFB_CGIBS_5_2026.txt': {
    slug: 'ato-conjunto-rfb-cgibs-5-2026',
    titulo: 'Ato Conjunto RFB/CGIBS 5/2026',
    nome: 'Contador responsável pela conformidade fiscal — PNCT',
    ementa:
      'Regulamenta o Programa Nacional de Conformidade Tributária em 2026 e disciplina a indicação do profissional da contabilidade para acompanhar inconsistências e a autorregularização dos documentos fiscais.',
    destaque: true,
    url: 'https://www.in.gov.br/web/dou/-/ato-conjunto-rfb/cgibs-n-5-de-12-de-agosto-de-2026-725206421',
  },
  'RESOLUCAO_CGSN_186_2026.txt': {
    slug: 'resolucao-cgsn-186-2026',
    titulo: 'Resolução CGSN 186/2026',
    nome: 'Opção pelo Simples e pelo regime regular do IBS/CBS em 2027',
    ementa:
      'Define a janela excepcional de setembro de 2026 para a opção pelo Simples Nacional em 2027 e, para os optantes, pelo regime regular do IBS e da CBS no primeiro semestre de 2027.',
    destaque: true,
    url: 'https://www.in.gov.br/web/dou/-/resolucao-cgsn-n-186-de-9-de-abril-de-2026-700230741',
  },
  'RESOLUCAO_CGSN_194_2026.txt': {
    slug: 'resolucao-cgsn-194-2026',
    titulo: 'Resolução CGSN 194/2026',
    nome: 'Prorrogação da opção Simples e regime regular IBS/CBS 2027',
    ementa:
      'Altera a Resolução CGSN 186/2026: opção pelo Simples 2027 de 01/09 a 15/10/2026; opção pelo regime regular do IBS/CBS (jan–jun/2027) de 01/09 a 30/10/2026; cancelamento irretratável de 03/11 a 20/12/2026.',
    destaque: true,
    url: 'https://www.in.gov.br/web/dou/-/resolucao-cgsn-n-194-de-25-de-setembro-de-2026-735097948',
  },
  'RESOLUCAO_CGSN_190_2026.txt': {
    slug: 'resolucao-cgsn-190-2026',
    titulo: 'Resolução CGSN 190/2026',
    nome: 'Simples Nacional na Reforma',
    ementa: 'Dispõe sobre o Simples Nacional diante do IBS e da CBS.',
  },
  'RESOLUCAO_CGSN_191_2026.txt': {
    slug: 'resolucao-cgsn-191-2026',
    titulo: 'Resolução CGSN 191/2026',
    nome: 'Ajustes do Simples Nacional',
    ementa: 'Altera resoluções do Comitê Gestor do Simples Nacional.',
  },
  'RESOLUCAO_CGSN_192_2026.txt': {
    slug: 'resolucao-cgsn-192-2026',
    titulo: 'Resolução CGSN 192/2026',
    nome: 'Ajustes do Simples Nacional',
    ementa: 'Altera resoluções do Comitê Gestor do Simples Nacional.',
  },
  'ATO_CONJUNTO_RFB_CGIBS_1_2025.txt': {
    slug: 'ato-conjunto-rfb-cgibs-1-2025',
    titulo: 'Ato Conjunto RFB/CGIBS 1/2025',
    nome: 'Obrigações acessórias do IBS/CBS',
    ementa: 'Ato conjunto da Receita Federal e do Comitê Gestor do IBS.',
  },
  'PORTARIA_CONJUNTA_MF_CGIBS_7_2026.txt': {
    slug: 'portaria-conjunta-mf-cgibs-7-2026',
    titulo: 'Portaria Conjunta MF/CGIBS 7/2026',
    nome: 'Procedimentos IBS/CBS',
    ementa: 'Portaria conjunta do Ministério da Fazenda e do Comitê Gestor do IBS.',
  },
};

/** Slug derivado do arquivo, quando a lei não está no META. */
function slugDoArquivo(arquivo) {
  return arquivo
    .replace(/\.txt$/i, '')
    .toLowerCase()
    .replace(/_/g, '-')
    .replace(/[^a-z0-9-]/g, '');
}

/** Nome legível derivado do arquivo ("LEI_9430_1996" → "Lei 9.430/1996"). */
function tituloDoArquivo(arquivo) {
  const base = arquivo.replace(/\.txt$/i, '').replace(/_/g, ' ');
  const m = /^(LC|LEI|EC|DECRETO|RESOLUCAO|PORTARIA|ATO)\s+(.+?)\s+(\d{4})$/i.exec(base);
  if (!m) return base;
  const tipo = { LC: 'LC', LEI: 'Lei', EC: 'EC', DECRETO: 'Decreto', RESOLUCAO: 'Resolução', PORTARIA: 'Portaria', ATO: 'Ato' }[m[1].toUpperCase()] || m[1];
  const numero = m[2].replace(/^(\d)(\d{3})$/, '$1.$2');
  return `${tipo} ${numero}/${m[3]}`;
}

const MESES = {
  janeiro: '01', fevereiro: '02', março: '03', marco: '03', abril: '04',
  maio: '05', junho: '06', julho: '07', agosto: '08', setembro: '09',
  outubro: '10', novembro: '11', dezembro: '12',
};

/**
 * Data lida do cabeçalho do próprio .txt ("… Nº 4, DE 30 DE JULHO DE 2026").
 * Só o começo do arquivo é lido — tem norma aqui com 620 artigos.
 */
function dataDoCabecalho(caminho) {
  let inicio = '';
  try {
    const fd = fs.openSync(caminho, 'r');
    const buf = Buffer.alloc(512);
    const lidos = fs.readSync(fd, buf, 0, 512, 0);
    fs.closeSync(fd);
    inicio = buf.slice(0, lidos).toString('utf8');
  } catch (_) {
    return null;
  }
  const m = /\bDE\s+(\d{1,2})\s+DE\s+([A-Za-zÇçÃãÂâÉé]+)\s+DE\s+(\d{4})/i.exec(inicio);
  if (!m) return null;
  const mes = MESES[m[2].toLowerCase()];
  if (!mes) return null;
  return `${m[3]}-${mes}-${String(m[1]).padStart(2, '0')}`;
}

let _cache = null;

/** Lê o disco e monta a lista de leis. Cache em memória (o disco não muda em runtime). */
function listar({ recarregar = false } = {}) {
  if (_cache && !recarregar) return _cache;

  let atualizacoes = {};
  try {
    atualizacoes = JSON.parse(fs.readFileSync(MANIFESTO_ATUALIZACOES, 'utf8')).normas || {};
  } catch (_) {
    /* manifesto é opcional: a base versionada continua funcionando sozinha */
  }
  const leis = [];
  for (const grupo of GRUPOS) {
    const dir = path.join(RAIZ, grupo.pasta);
    let arquivos = [];
    try {
      arquivos = fs.readdirSync(dir).filter((f) => f.toLowerCase().endsWith('.txt'));
    } catch (_) {
      continue;
    }
    for (const arquivo of arquivos.sort()) {
      const dinamica = atualizacoes[arquivo] || {};
      const meta = { ...dinamica, ...(META[arquivo] || {}) };
      const caminho = path.join(dir, arquivo);
      let bytes = 0;
      try {
        bytes = fs.statSync(caminho).size;
      } catch (_) {
        continue;
      }
      const categoria =
        CATEGORIA_DO_ARQUIVO[arquivo] || CATEGORIA_DA_PASTA[grupo.pasta] || 'base-geral';

      leis.push({
        slug: meta.slug || slugDoArquivo(arquivo),
        titulo: meta.titulo || tituloDoArquivo(arquivo),
        nome: meta.nome || '',
        ementa: meta.ementa || '',
        url: meta.url || '',
        destaque: !!meta.destaque,
        area: meta.area || '',
        grupo: grupo.pasta,
        grupoRotulo: grupo.rotulo,
        categoria: meta.categoria || categoria,
        categoriaRotulo: (CATEGORIAS.find((c) => c.chave === (meta.categoria || categoria)) || {}).rotulo || '',
        data: DATA_DO_ARQUIVO[arquivo] || meta.data || dataDoCabecalho(caminho),
        arquivo,
        caminho,
        bytes,
      });
    }
  }

  _cache = leis;
  return leis;
}

/** Lei pelo slug (ou null). */
function porSlug(slug) {
  return listar().find((l) => l.slug === String(slug || '').toLowerCase()) || null;
}

module.exports = { listar, porSlug, GRUPOS, CATEGORIAS };
