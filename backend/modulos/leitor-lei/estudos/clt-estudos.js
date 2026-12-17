/**
 * Estudo estrutural da CLT.
 *
 * Diferentemente da base tributária da LC 214, a primeira camada do estudo da CLT
 * organiza o texto consolidado pelos Títulos oficiais e mostra, em cada artigo, sua
 * posição, o recorte normativo e as remissões internas. Não fabrica jurisprudência,
 * prazo ou conclusão trabalhista que não esteja no corpus oficial.
 */
'use strict';

const catalogoLeis = require('../catalogo');
const { parseArquivo, tituloCurto } = require('../parser-lei');

const SLUG = 'clt-decreto-lei-5452-1943';
const FONTE = 'https://www2.camara.leg.br/legin/fed/declei/1940-1949/decreto-lei-5452-1-maio-1943-415500-norma-pe.html';

const TITULOS = {
  '1': ['Introdução', 'Conceitos fundamentais, fontes do Direito do Trabalho e definição de empregador e empregado.'],
  '13': ['Normas gerais de tutela do trabalho', 'Identificação profissional, jornada, descansos, trabalho noturno, salário mínimo, férias e segurança e saúde no trabalho.'],
  '223-A': ['Dano extrapatrimonial', 'Regras da CLT para a reparação de danos de natureza extrapatrimonial decorrentes da relação de trabalho.'],
  '224': ['Normas especiais de tutela do trabalho', 'Regras próprias para categorias e condições especiais, além da proteção do trabalho da mulher e do menor.'],
  '442': ['Contrato individual do trabalho', 'Formação, alteração, suspensão, remuneração, rescisão, aviso-prévio, estabilidade e disposições especiais do contrato.'],
  '510-A': ['Representação dos empregados', 'Representação dos trabalhadores no local de trabalho e funcionamento da comissão de representantes.'],
  '511': ['Organização sindical', 'Associação sindical, enquadramento, administração, eleições, contribuições e estrutura sindical.'],
  '611': ['Convenções coletivas de trabalho', 'Negociação coletiva, conteúdo dos instrumentos, vigência, registro e limites do negociado.'],
  '625-A': ['Comissões de Conciliação Prévia', 'Instituição, composição e procedimento das comissões de conciliação prévia.'],
  '626': ['Processo de multas administrativas', 'Fiscalização trabalhista, autuação, defesa, recursos e cobrança das penalidades administrativas.'],
  '642-A': ['Prova de quitação de débitos trabalhistas', 'Certidão Negativa de Débitos Trabalhistas e efeitos da existência de obrigações inadimplidas.'],
  '643': ['Justiça do Trabalho', 'Jurisdição, composição, competência e funcionamento dos órgãos da Justiça do Trabalho.'],
  '736': ['Ministério Público do Trabalho', 'Organização e atribuições previstas pela CLT para a atuação do Ministério Público do Trabalho.'],
  '763': ['Processo judiciário do trabalho', 'Atos, prazos, partes, audiência, provas, decisões, recursos, liquidação e execução no processo trabalhista.'],
  '911': ['Disposições finais e transitórias', 'Regras finais de aplicação, transição e vigência da Consolidação.'],
};

let cache = null;

function carregar() {
  const lei = catalogoLeis.porSlug(SLUG);
  if (!lei) return null;
  const doc = parseArquivo(lei.caminho);
  if (cache && cache.doc === doc) return cache;

  const blocos = [];
  const porArtigo = new Map();
  let bloco = null;
  for (const artigo of doc.artigos) {
    if (TITULOS[artigo.numero]) {
      const [nome, resumo] = TITULOS[artigo.numero];
      bloco = { id: `clt-${artigo.numero.toLowerCase()}`, nome, resumo, prioridade: 'P2', artigos: 0 };
      blocos.push(bloco);
    }
    if (!bloco) continue;
    bloco.artigos += 1;
    porArtigo.set(artigo.numero, { artigo, bloco });
  }
  cache = { doc, blocos, porArtigo };
  return cache;
}

function numerosEstudados() {
  return [...(carregar()?.porArtigo.keys() || [])];
}

function resumo() {
  const c = carregar();
  return c ? { slug: SLUG, totais: { artigos: c.porArtigo.size }, blocos: c.blocos } : null;
}

function blocoPorArtigo() {
  const mapa = new Map();
  for (const [numero, entrada] of carregar()?.porArtigo || []) {
    mapa.set(numero, { bloco: entrada.bloco.id, prioridade: 'P2' });
  }
  return mapa;
}

function caminho(artigo) {
  return (artigo.caminho || []).map((no) => `${no.rotulo}${no.titulo ? ` — ${no.titulo}` : ''}`);
}

function remissoes(artigo) {
  const texto = (artigo.blocos || []).map((b) => `${b.marcador || ''} ${b.texto || ''}`).join(' ');
  const vistos = new Set();
  for (const m of texto.matchAll(/\barts?\.\s*(\d+(?:-[A-Z])?)/gi)) {
    const numero = String(m[1]).toUpperCase();
    if (numero !== artigo.numero && carregar().porArtigo.has(numero)) vistos.add(numero);
  }
  return [...vistos].slice(0, 12);
}

function gerarMarkdown(numero) {
  const entrada = carregar()?.porArtigo.get(String(numero).toUpperCase());
  if (!entrada) return null;
  const { artigo, bloco } = entrada;
  const local = caminho(artigo);
  const refs = remissoes(artigo);
  const tipos = [...new Set((artigo.blocos || []).map((b) => b.tipo).filter(Boolean))];

  const partes = [
    `# ${artigo.rotulo} · ${tituloCurto(artigo, 120)}`,
    `*${bloco.nome}*`,
    '## 1. Onde este artigo está',
    local.map((item) => `- ${item}`).join('\n'),
    '## 2. Visão do título',
    bloco.resumo,
    '## 3. Recorte deste artigo',
    `O dispositivo trata de **${tituloCurto(artigo, 220)}**`,
    tipos.length ? `A leitura oficial está estruturada em: ${tipos.join(', ')}.` : '',
  ];
  if (refs.length) {
    partes.push('## 4. Remissões internas identificadas');
    partes.push(refs.map((n) => `- [Art. ${n}](artigo:${n})`).join('\n'));
  }
  partes.push('## Como usar este estudo');
  partes.push('- Leia o texto oficial ao lado, inclusive parágrafos, incisos e notas de alteração.\n- Confira norma coletiva, contrato, categoria profissional e fatos do caso antes de aplicar o dispositivo.\n- Valide vigência e interpretação jurisprudencial quando a decisão depender delas.');
  partes.push('> Esta é a camada estrutural do estudo da CLT. Ela organiza o diploma e suas remissões; não substitui parecer jurídico nem declara, sozinha, a solução de um caso concreto.');
  partes.push('---');
  partes.push(`*CLT — Decreto-Lei 5.452/1943 · texto consolidado oficial da Câmara dos Deputados · fonte conferida em 04/09/2026*\n\n[Conferir a fonte oficial](${FONTE})`);
  return partes.filter(Boolean).join('\n\n');
}

module.exports = { SLUG, numerosEstudados, resumo, blocoPorArtigo, gerarMarkdown };
