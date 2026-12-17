/**
 * 📚 CATÁLOGO DOS ESTUDOS — quais artigos da LC 214 têm estudo auditado e onde ele mora.
 *
 * A base auditada guarda o estudo de um artigo em até QUATRO arquivos, um por camada:
 *
 *   norma    lei_art_NNN.json        regra, base normativa, gates, certeza, pendências
 *   serviço  serv_art_NNN.json       mapa por profissão/inciso, CNAE entra·dúvida·excluído
 *   produto  ncm_art_NNN.json        itens do anexo, NCM literal e expandido, cruzamentos
 *   anexo    anexo_X_art_NNN.json    tratamento, gates, códigos expressos (vários por artigo)
 *
 * Este módulo funde as quatro pelo NÚMERO DO ARTIGO — a unidade que o leitor entende.
 * São 257 artigos distintos; 40 deles têm mais de uma camada.
 *
 * Não lê os arquivos de estudo: lê só os quatro `INDEX.json`. Abrir 325 arquivos para
 * montar uma lista custaria caro e não daria nada a mais.
 *
 * ⚠️ Os índices carregam metadados congelados em 19/08/2026 — `plugado_no_motor: false`,
 * `status_auditoria: "nao_auditado"` e a nota "não é lido pelo runtime". Os três
 * envelheceram: o `motor-v3/fonte/carregar.js` lê estas quatro pastas desde então, e o
 * status real de cada artigo está no próprio arquivo, não no índice. Nada disso é
 * exportado daqui — quem precisa de status lê o arquivo (ver `ficha-estudo.js`).
 *
 * Isolamento: não importa `motor-v3` nem nada da Reforma. Lê os mesmos JSONs, e só.
 */
'use strict';

const fs = require('fs');
const path = require('path');
const clt = require('./clt-estudos');

/** A base auditada vive fora do módulo; só o caminho é compartilhado, não código. */
const BASE = path.join(__dirname, '..', '..', '..', 'data', 'auditoria_fiscal', 'V3');

/** Todo o corpus auditado é da LC 214/2025 — é o slug do Leitor que o expõe. */
const SLUG = 'lc-214-2025';

/**
 * As quatro camadas. `chave` é o nome no índice, `lista` é onde ficam as entradas
 * (os índices divergem: três usam `artigos`, o de anexos usa `itens`).
 */
const CAMADAS = [
  { id: 'norma', dir: 'artigos_isolados', lista: 'artigos', varias: false },
  { id: 'servico', dir: 'serv_por_artigo', lista: 'artigos', varias: false },
  { id: 'produto', dir: 'ncm_por_artigo', lista: 'artigos', varias: false },
  { id: 'anexo', dir: 'anexos_isolados', lista: 'itens', varias: true },
];

let _cache = null;

/** Assinatura de invalidação: mtime + tamanho dos quatro índices. */
function assinatura() {
  return CAMADAS.map((c) => {
    try {
      const st = fs.statSync(path.join(BASE, c.dir, 'INDEX.json'));
      return `${c.dir}:${st.mtimeMs}:${st.size}`;
    } catch (_) {
      return `${c.dir}:ausente`;
    }
  }).join('|');
}

function lerIndice(dir) {
  const arquivo = path.join(BASE, dir, 'INDEX.json');
  return JSON.parse(fs.readFileSync(arquivo, 'utf8'));
}

/**
 * Número de artigo normalizado. A base escreve `7-A`/`218-A`; o parser do Leitor usa a
 * mesma forma, então basta caixa alta e aparar. Entrada que não começa com dígito não é
 * artigo (o corpus tem um `serv_art_sem_redutor_atividade.json`, que é catálogo de apoio).
 */
function normalizar(valor) {
  const n = String(valor == null ? '' : valor).trim().toUpperCase();
  return /^\d/.test(n) ? n : null;
}

/** Ordena por número e, no empate, pela letra (7 < 7-A < 8). */
function ordemArtigo(a) {
  const m = /^(\d+)(?:-([A-Z]+))?$/.exec(a);
  if (!m) return [Number.MAX_SAFE_INTEGER, a];
  return [Number(m[1]), m[2] || ''];
}

function compararArtigo(a, b) {
  const [na, la] = ordemArtigo(a);
  const [nb, lb] = ordemArtigo(b);
  return na !== nb ? na - nb : String(la).localeCompare(String(lb));
}

/**
 * Funde os quatro índices numa entrada por artigo.
 *
 * A camada `norma` é quem dá bloco temático, prioridade e tema — é a única que cobre o
 * corpus inteiro. Artigo que só aparece nas outras (371 e 409 só têm anexo) entra assim
 * mesmo, sem bloco: sumir com ele seria esconder estudo que existe.
 */
function construir() {
  const porArtigo = new Map();
  const blocos = new Map();

  const pegar = (numero) => {
    if (!porArtigo.has(numero)) {
      porArtigo.set(numero, {
        artigo: numero,
        rotulo: `Art. ${numero}`,
        tema: null,
        bloco: null,
        blocoNome: null,
        prioridade: null,
        camada: null,
        camadas: { norma: null, servico: null, produto: null, anexo: [] },
      });
    }
    return porArtigo.get(numero);
  };

  for (const camada of CAMADAS) {
    let indice;
    try {
      indice = lerIndice(camada.dir);
    } catch (erro) {
      // Índice ausente ou ilegível não derruba o catálogo: a camada some, as outras ficam.
      console.error(`❌ [estudos] índice ${camada.dir} ilegível:`, erro.message);
      continue;
    }

    if (camada.id === 'norma' && Array.isArray(indice.blocos)) {
      for (const b of indice.blocos) blocos.set(b.id, b);
    }

    for (const item of indice[camada.lista] || []) {
      const numero = normalizar(item.artigo);
      if (!numero) continue;
      const entrada = pegar(numero);

      if (camada.varias) {
        entrada.camadas.anexo.push({
          anexo: item.anexo,
          arquivo: item.arquivo,
          tipo: item.tipo || null,
          contagens: item.contagens || null,
        });
        continue;
      }

      entrada.camadas[camada.id] = {
        arquivo: item.arquivo,
        tipo: item.tipo || null,
        ncms: item.ncms_8dig_unicos != null ? item.ncms_8dig_unicos : null,
        anexos: Array.isArray(item.anexos) ? item.anexos : null,
      };

      if (camada.id === 'norma') {
        entrada.tema = item.tema || null;
        entrada.bloco = item.bloco || null;
        entrada.prioridade = item.prioridade || null;
        entrada.camada = item.camada || null;
      }
    }
  }

  for (const entrada of porArtigo.values()) {
    entrada.camadas.anexo.sort((a, b) => String(a.anexo).localeCompare(String(b.anexo)));
    const b = entrada.bloco ? blocos.get(entrada.bloco) : null;
    entrada.blocoNome = b ? b.nome : null;
    if (!entrada.prioridade && b) entrada.prioridade = b.prioridade || null;
  }

  const artigos = [...porArtigo.values()].sort((a, b) => compararArtigo(a.artigo, b.artigo));

  return {
    slug: SLUG,
    artigos,
    porArtigo,
    blocos: [...blocos.values()],
    totais: {
      artigos: artigos.length,
      norma: artigos.filter((a) => a.camadas.norma).length,
      servico: artigos.filter((a) => a.camadas.servico).length,
      produto: artigos.filter((a) => a.camadas.produto).length,
      anexo: artigos.filter((a) => a.camadas.anexo.length).length,
      multicamada: artigos.filter((a) => contarCamadas(a) > 1).length,
    },
  };
}

function contarCamadas(entrada) {
  const c = entrada.camadas;
  return [c.norma, c.servico, c.produto, c.anexo.length ? c.anexo : null].filter(Boolean).length;
}

/** Catálogo fundido, recarregado só quando um dos índices muda no disco. */
function catalogo() {
  const assina = assinatura();
  if (_cache && _cache.assinatura === assina) return _cache.dados;
  const dados = construir();
  _cache = { assinatura: assina, dados };
  return dados;
}

/** A lei do Leitor cujo corpus está estudado. Outras leis não têm estudo — ainda. */
function slugDoEstudo() {
  return SLUG;
}

function temEstudo(slug, numero) {
  return numerosEstudados(slug).includes(String(numero || '').toUpperCase());
}

/** Entrada fundida de um artigo, ou null. */
function porArtigo(numero) {
  const n = normalizar(numero);
  if (!n) return null;
  return catalogo().porArtigo.get(n) || null;
}

/**
 * Só os números — é o que o índice do Leitor precisa para desenhar o losango.
 * Saber QUAIS artigos foram estudados não é o estudo; o conteúdo continua atrás do login.
 */
function numerosEstudados(slug) {
  if (String(slug || '') === clt.SLUG) return clt.numerosEstudados();
  if (String(slug || '') !== SLUG) return [];
  return catalogo().artigos.map((a) => a.artigo);
}

/**
 * Resumo público: os blocos temáticos com prioridade e quantos artigos cada um tem.
 *
 * É o sumário do estudo — o equivalente ao LIVRO/TÍTULO/CAPÍTULO da lei, só que na
 * organização que a auditoria usou. Não expõe conteúdo: nome de bloco e contagem.
 */
function resumo(slug) {
  if (String(slug || '') === clt.SLUG) return clt.resumo();
  if (String(slug || '') !== SLUG) return null;
  const c = catalogo();
  const porBloco = new Map();
  for (const a of c.artigos) {
    const id = a.bloco || '_sem_bloco';
    porBloco.set(id, (porBloco.get(id) || 0) + 1);
  }

  const blocos = c.blocos
    .map((b) => ({
      id: b.id,
      nome: b.nome,
      prioridade: b.prioridade || 'P2',
      artigos: porBloco.get(b.id) || 0,
    }))
    .filter((b) => b.artigos > 0);

  /* Artigo sem bloco temático (o estudo dele é só o anexo) não pode sumir do sumário. */
  if (porBloco.get('_sem_bloco')) {
    blocos.push({
      id: '_sem_bloco',
      nome: 'Anexos',
      prioridade: 'P2',
      artigos: porBloco.get('_sem_bloco'),
    });
  }

  /* Ordem alfabética, a mesma que a tela usa. A auditoria classifica cada bloco em
     P0/P1/P2, mas isso é prioridade da nossa fila de trabalho — ordenar por ela deixaria
     a lista com três corridas alfabéticas seguidas, sem nada na tela que explicasse o
     corte. O campo `prioridade` continua no payload; só não manda mais na ordem. */
  blocos.sort((a, b) => String(a.nome).localeCompare(String(b.nome), 'pt-BR'));

  return { slug: SLUG, totais: c.totais, blocos };
}

/** Mapa `artigo → { bloco, prioridade }`, para marcar o índice do Leitor. */
function blocoPorArtigo(slug) {
  if (String(slug || '') === clt.SLUG) return clt.blocoPorArtigo();
  if (String(slug || '') !== SLUG) return new Map();
  const mapa = new Map();
  for (const a of catalogo().artigos) {
    mapa.set(a.artigo, { bloco: a.bloco || '_sem_bloco', prioridade: a.prioridade || 'P2' });
  }
  return mapa;
}

/** Só para teste: força releitura na próxima chamada. */
function limparCache() {
  _cache = null;
}

module.exports = {
  BASE,
  SLUG,
  catalogo,
  slugDoEstudo,
  temEstudo,
  porArtigo,
  numerosEstudados,
  resumo,
  blocoPorArtigo,
  normalizar,
  contarCamadas,
  limparCache,
};
