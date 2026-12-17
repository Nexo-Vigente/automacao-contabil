/**
 * Grafo jurídico automático do Leitor de Lei.
 *
 * O índice é global porque o corpus legal é público e idêntico para todos os tenants.
 * Nenhum dado de escritório/empresa entra aqui. A construção ocorre em background,
 * uma norma por tick, e o snapshot só é trocado quando o novo índice está completo.
 */
'use strict';

const fs = require('fs');
const crypto = require('crypto');

const catalogo = require('./catalogo');
const { parseArquivo } = require('./parser-lei');
const correlacoesCuradas = require('./correlacoes');

const SCHEMA = 'leitor_grafo_juridico_v1';
const ENGINE_VERSION = '2026.08.25-v2-anexos';
const CHECK_INTERVAL_MS = 15_000;
const MAX_TEMA = 3;
const MIN_SCORE_TEMA = 0.24;

const STOPWORDS = new Set(`
  a ao aos aquela aquelas aquele aqueles aquilo as até com como da das de dela delas
  dele deles depois do dos e ela elas ele eles em entre era essa essas esse esses esta
  estas este estes eu foi foram há isso isto já lhe lhes mais mas me mesmo mesma mesmas
  mesmos meu minha muito na nas não no nos nós o os ou para pela pelas pelo pelos por
  qual quando que quem se sem ser seu seus sua suas são também tem tendo tenha tiver um
  uma umas uns sobre sob mediante conforme observado observada disposto disposta termos
  forma poderá poderão será serão deve deverão fica ficam trata artigo artigos art inciso
  incisos parágrafo parágrafos caput alínea alíneas item itens lei leis complementar
  decreto resolução ato portaria número nos termos deste desta desse dessa aquele aquela
  fins efeitos efeito aplicação aplicável estabelecido estabelecida previsto prevista
  referidos referidas considerado considerada considera seguinte seguintes inclusive
`.trim().split(/\s+/));

const RE_NORMA = /\b(Lei\s+Complementar|LC|Lei|Decreto(?:-Lei)?|Emenda\s+Constitucional|EC|Resolu(?:ç|c)[aã]o(?:\s+(CGIBS|CGSN))?|Ato\s+(?:T[eé]cnico\s+)?Conjunto(?:\s+RFB\s*\/\s*CGIBS)?|Portaria\s+Conjunta(?:\s+MF\s*\/\s*CGIBS)?)\s*(?:n\s*[.ºo°]*\s*)?([\d.]+)\s*(?:\/\s*|,?\s+de(?:\s+\d{1,2}\s+de\s+[\p{L}]+\s+de)?\s+)(\d{4})\b/giu;
const RE_NORMA_SEM_ANO = /\b(Lei\s+Complementar|LC|Lei|Decreto(?:-Lei)?|Emenda\s+Constitucional|EC|Resolu(?:ç|c)[aã]o(?:\s+(CGIBS|CGSN))?|Ato\s+(?:T[eé]cnico\s+)?Conjunto(?:\s+RFB\s*\/\s*CGIBS)?|Portaria\s+Conjunta(?:\s+MF\s*\/\s*CGIBS)?)\s*(?:n\s*[.ºo°]*\s*)?([\d.]+)\b/giu;
const RE_NORMA_NOME = /\b(Constituição\s+Federal|Código\s+Civil|Código\s+Tributário\s+Nacional)\b/giu;
const RE_ARTIGOS = /\b(?:art(?:igo)?s?)\.?\s*((?:\d+\s*[ºo°]?(?:\s*-\s*[A-Z])?)(?:\s*(?:,|e|a)\s*(?:\d+\s*[ºo°]?(?:\s*-\s*[A-Z])?))*)/giu;
const RE_ANEXO = /\b(Anexos?)\s+([IVXLCDM]+|\d+)\b/g;
const RE_QUALIFICADOR = /^\s*(?:,|do|da|e)?\s*((?:§\s*\d+\s*[ºo°]?(?:\s*-\s*[A-Z])?)|(?:(?:inciso|incisos)\s+[IVXLCDM]+)|(?:(?:alínea|alíneas)\s+["“”']?[a-z]))/iu;

let estado = {
  status: 'frio',
  assinatura: null,
  indice: null,
  erro: null,
  inicio: null,
  concluido: null,
  promise: null,
  proximaChecagem: 0,
};

function semAcento(valor) {
  return String(valor || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase();
}

function numeroCanonico(valor) {
  const match = /^(\d+)\s*(?:-\s*([A-Z]))?/i.exec(String(valor || '').trim());
  if (!match) return String(valor || '').trim().toUpperCase();
  return `${Number(match[1])}${match[2] ? `-${match[2].toUpperCase()}` : ''}`;
}

function artigoKey(slug, numero) {
  return `${slug}:${numeroCanonico(numero)}`;
}

function tipoNormaCanonico(tipo, orgao = '') {
  const limpo = semAcento(tipo).replace(/\s+/g, ' ').trim();
  if (limpo === 'lc' || limpo === 'lei complementar') return 'lei_complementar';
  if (limpo === 'lei') return 'lei';
  if (limpo === 'ec' || limpo === 'emenda constitucional') return 'emenda_constitucional';
  if (limpo.startsWith('decreto-lei')) return 'decreto_lei';
  if (limpo.startsWith('decreto')) return 'decreto';
  if (limpo.startsWith('resolucao')) return `resolucao${orgao ? `_${semAcento(orgao)}` : ''}`;
  if (limpo.startsWith('ato tecnico conjunto')) return 'ato_tecnico_conjunto';
  if (limpo.startsWith('ato conjunto')) return 'ato_conjunto';
  if (limpo.startsWith('portaria conjunta')) return 'portaria_conjunta';
  return limpo.replace(/[^a-z0-9]+/g, '_');
}

function identidadeDaLei(lei) {
  const base = String(lei.arquivo || '').replace(/\.txt$/i, '');
  const partes = base.split('_');
  const ano = /^\d{4}$/.test(partes[partes.length - 1]) ? partes.pop() : '';
  let numero = partes.pop() || '';
  let tipo = partes.join('_');

  if (tipo === 'LC') tipo = 'lei_complementar';
  else if (tipo === 'LEI') tipo = 'lei';
  else if (tipo === 'EC') tipo = 'emenda_constitucional';
  else if (tipo === 'DECRETO') tipo = 'decreto';
  else if (tipo === 'RESOLUCAO_CGIBS') tipo = 'resolucao_cgibs';
  else if (tipo === 'RESOLUCAO_CGSN') tipo = 'resolucao_cgsn';
  else if (tipo === 'ATO_CONJUNTO_RFB_CGIBS') tipo = 'ato_conjunto';
  else if (tipo === 'ATO_TECNICO_CONJUNTO_RFB_CGIBS') tipo = 'ato_tecnico_conjunto';
  else if (tipo === 'PORTARIA_CONJUNTA_MF_CGIBS') tipo = 'portaria_conjunta';
  else if (tipo === 'PL') tipo = 'projeto_lei';
  else tipo = semAcento(tipo).toLowerCase();

  numero = String(numero).replace(/^0+/, '') || '0';
  return { tipo, numero, ano };
}

function aliasesDaLei(lei) {
  const id = identidadeDaLei(lei);
  const base = `${id.numero}:${id.ano}`;
  const aliases = new Set([`${id.tipo}:${base}`, `${id.tipo}:${id.numero}`, `qualquer:${base}`, `qualquer:${id.numero}`]);
  if (id.tipo.startsWith('resolucao_')) aliases.add(`resolucao:${base}`);
  if (id.tipo.includes('conjunto')) aliases.add(`ato_conjunto:${base}`);
  if (lei.slug === 'codigo-civil-2002') aliases.add('nome:codigo_civil');
  if (lei.slug === 'ctn-lei-5172-1966') aliases.add('nome:codigo_tributario_nacional');
  return [...aliases];
}

function extrairNormas(texto) {
  const achados = [];
  RE_NORMA.lastIndex = 0;
  for (const match of String(texto || '').matchAll(RE_NORMA)) {
    const tipo = tipoNormaCanonico(match[1], match[2]);
    achados.push({
      inicio: match.index,
      fim: match.index + match[0].length,
      texto: match[0],
      tipo,
      numero: String(match[3]).replace(/\./g, '').replace(/^0+/, '') || '0',
      ano: match[4],
    });
  }
  RE_NORMA_SEM_ANO.lastIndex = 0;
  for (const match of String(texto || '').matchAll(RE_NORMA_SEM_ANO)) {
    const inicio = match.index;
    const fim = inicio + match[0].length;
    if (achados.some((item) => inicio >= item.inicio && fim <= item.fim)) continue;
    achados.push({
      inicio,
      fim,
      texto: match[0],
      tipo: tipoNormaCanonico(match[1], match[2]),
      numero: String(match[3]).replace(/\./g, '').replace(/^0+/, '') || '0',
      ano: null,
    });
  }
  RE_NORMA_NOME.lastIndex = 0;
  for (const match of String(texto || '').matchAll(RE_NORMA_NOME)) {
    const nome = semAcento(match[1]).replace(/\s+/g, '_');
    achados.push({
      inicio: match.index,
      fim: match.index + match[0].length,
      texto: match[0],
      tipo: 'nome',
      numero: nome,
      ano: null,
      alias: `nome:${nome}`,
    });
  }
  achados.sort((a, b) => a.inicio - b.inicio);
  return achados;
}

function extrairNumerosArtigos(lista) {
  const brutos = [...String(lista || '').matchAll(/\d+\s*[ºo°]?(?:\s*-\s*[A-Z])?/gi)]
    .map((m) => numeroCanonico(m[0]));
  const conectorFaixa = /^\s*\d+\s*[ºo°]?\s+a\s+\d+\s*[ºo°]?\s*$/i.test(lista);
  if (!conectorFaixa || brutos.length !== 2) return [...new Set(brutos)];
  const inicio = parseInt(brutos[0], 10);
  const fim = parseInt(brutos[1], 10);
  if (!Number.isFinite(inicio) || !Number.isFinite(fim) || fim < inicio || fim - inicio > 30) {
    return [...new Set(brutos)];
  }
  return Array.from({ length: fim - inicio + 1 }, (_, i) => String(inicio + i));
}

function normaMaisProxima(normas, inicio, fim) {
  const candidatas = normas
    .map((norma) => {
      const distancia = norma.fim < inicio ? inicio - norma.fim : norma.inicio > fim ? norma.inicio - fim : 0;
      return { norma, distancia };
    })
    .filter(({ distancia }) => distancia <= 180)
    .sort((a, b) => a.distancia - b.distancia);
  return candidatas[0]?.norma || null;
}

function contextoTrecho(texto, inicio, fim, raio = 100) {
  const valor = String(texto || '');
  const de = Math.max(0, inicio - raio);
  const ate = Math.min(valor.length, fim + raio);
  return valor.slice(de, ate).replace(/\s+/g, ' ').trim();
}

function naturezaDaRelacao(texto, nota = false) {
  const t = semAcento(texto);
  if (/\b(regulamenta|regulamentar|regulamentacao)\b/.test(t)) return 'regulamenta';
  if (nota && /\b(redacao dada|incluido|incluida|acrescido|acrescida|revogado|revogada|renumerado)\b/.test(t)) {
    return 'alterado_por';
  }
  if (/\b(altera|alteram|passa a vigorar|acresce|acrescenta|revoga)\b/.test(t)) return 'altera';
  return 'citacao_expressa';
}

function grupoDaNatureza(tipo) {
  return ['regulamenta', 'altera', 'alterado_por'].includes(tipo) ? 'regulacao_alteracao' : 'cita';
}

function textoBloco(artigo, bloco) {
  if (bloco.tipo === 'caput') return String(bloco.texto || '').trim();
  return `${bloco.marcador || ''} ${bloco.texto || ''}`.trim();
}

function resolverLei(ref, leiAtual, aliasMap) {
  if (!ref) return leiAtual;
  if (ref.alias) {
    const candidatasNome = aliasMap.get(ref.alias) || [];
    return candidatasNome.length === 1 ? candidatasNome[0] : null;
  }
  if (!ref.ano) {
    const semAno = aliasMap.get(`${ref.tipo}:${ref.numero}`) || [];
    if (semAno.length === 1) return semAno[0];
    const genericasSemAno = aliasMap.get(`qualquer:${ref.numero}`) || [];
    return genericasSemAno.length === 1 ? genericasSemAno[0] : null;
  }
  const exata = `${ref.tipo}:${ref.numero}:${ref.ano}`;
  const generica = `qualquer:${ref.numero}:${ref.ano}`;
  const candidatasExatas = aliasMap.get(exata) || [];
  if (candidatasExatas.length === 1) return candidatasExatas[0];
  const candidatasGenericas = aliasMap.get(generica) || [];
  return candidatasGenericas.length === 1 ? candidatasGenericas[0] : null;
}

function normalizarToken(token) {
  let t = semAcento(token).replace(/[^a-z0-9]/g, '');
  if (t.length < 4 || STOPWORDS.has(t) || /^\d+$/.test(t)) return '';
  if (t.length > 6 && t.endsWith('mente')) t = t.slice(0, -5);
  if (t.length > 5 && t.endsWith('coes')) t = `${t.slice(0, -4)}cao`;
  else if (t.length > 5 && t.endsWith('s')) t = t.slice(0, -1);
  return STOPWORDS.has(t) ? '' : t;
}

function termosDoTexto(texto) {
  const tokens = String(texto || '').split(/\s+/).map(normalizarToken).filter(Boolean);
  const termos = [];
  for (let i = 0; i < tokens.length; i += 1) {
    termos.push(tokens[i]);
    if (i + 1 < tokens.length && tokens[i] !== tokens[i + 1]) {
      termos.push(`~${tokens[i]}_${tokens[i + 1]}`);
    }
  }
  return termos;
}

function mapaTf(termos) {
  const tf = new Map();
  for (const termo of termos) tf.set(termo, (tf.get(termo) || 0) + 1);
  return tf;
}

function assinaturaArquivos(leis, versao = ENGINE_VERSION) {
  const partes = [versao];
  for (const lei of [...leis].sort((a, b) => a.slug.localeCompare(b.slug))) {
    const st = fs.statSync(lei.caminho);
    partes.push(`${lei.slug}:${st.mtimeMs}:${st.size}`);
  }
  return crypto.createHash('sha256').update(partes.join('|')).digest('hex');
}

function criarAliasMap(leis) {
  const map = new Map();
  for (const lei of leis) {
    for (const alias of aliasesDaLei(lei)) {
      const lista = map.get(alias) || [];
      lista.push(lei);
      map.set(alias, lista);
    }
  }
  return map;
}

function artigoPorNumero(doc, numero) {
  const alvo = numeroCanonico(numero);
  return doc.artigos.find((artigo) => numeroCanonico(artigo.numero) === alvo) || null;
}

function marcadorDoQualificador(qualificador) {
  const q = String(qualificador || '').trim();
  if (!q) return null;
  const paragrafo = /§\s*(\d+)/i.exec(q);
  if (paragrafo) return `§ ${Number(paragrafo[1])}`;
  const inciso = /incisos?\s+([IVXLCDM]+)/i.exec(q);
  if (inciso) return `${inciso[1].toUpperCase()} -`;
  const alinea = /alíneas?\s+["“”']?([a-z])/i.exec(q);
  if (alinea) return `${alinea[1].toLowerCase()})`;
  return null;
}

function blocosAlvo(artigo, qualificador) {
  if (!artigo?.blocos?.length) return [];
  const marcador = marcadorDoQualificador(qualificador);
  if (!marcador) return [0];
  const indice = artigo.blocos.findIndex((bloco) => String(bloco.marcador || '').startsWith(marcador));
  return [indice >= 0 ? indice : 0];
}

function edgeId(origem, alvo, tipo, evidencia) {
  const base = `${origem.leiSlug}|${origem.artigo}|${alvo.leiSlug || alvo.normaTexto}|${alvo.artigo || alvo.anexo || ''}|${tipo}|${evidencia.blocoIndice}`;
  return crypto.createHash('sha1').update(base).digest('hex').slice(0, 16);
}

function construirIndice(corpus, { assinatura = 'teste', versao = ENGINE_VERSION } = {}) {
  const leis = corpus.map((item) => item.lei);
  const aliasMap = criarAliasMap(leis);
  const leisPorSlug = new Map(corpus.map((item) => [item.lei.slug, item]));
  const artigos = new Map();
  const saidas = new Map();
  const entradas = new Map();
  const docsTema = [];

  for (const { lei, doc } of corpus) {
    for (const artigo of doc.artigos) {
      const key = artigoKey(lei.slug, artigo.numero);
      const registro = { key, lei, artigo };
      artigos.set(key, registro);
      const texto = artigo.blocos.map((bloco) => textoBloco(artigo, bloco)).join(' ');
      docsTema.push({ key, leiSlug: lei.slug, tf: mapaTf(termosDoTexto(texto)), blocos: artigo.blocos });
    }
  }

  const adicionarSaida = (key, edge) => {
    const lista = saidas.get(key) || [];
    if (!lista.some((item) => item.id === edge.id)) lista.push(edge);
    saidas.set(key, lista);
  };
  const adicionarEntrada = (key, edge) => {
    const lista = entradas.get(key) || [];
    if (!lista.some((item) => item.id === edge.id)) lista.push(edge);
    entradas.set(key, lista);
  };

  for (const { lei, doc } of corpus) {
    for (const artigo of doc.artigos) {
      const origemKey = artigoKey(lei.slug, artigo.numero);
      artigo.blocos.forEach((bloco, blocoIndice) => {
        const corpo = textoBloco(artigo, bloco);
        const normas = extrairNormas(corpo);
        const artigosAchados = [];

        RE_ARTIGOS.lastIndex = 0;
        for (const match of corpo.matchAll(RE_ARTIGOS)) {
          const numeros = extrairNumerosArtigos(match[1]);
          if (!numeros.length) continue;
          const depois = corpo.slice(match.index + match[0].length, match.index + match[0].length + 80);
          const qualificador = (RE_QUALIFICADOR.exec(depois) || [])[1] || '';
          const normaRef = normaMaisProxima(normas, match.index, match.index + match[0].length);
          artigosAchados.push({ match, numeros, qualificador, normaRef });
        }

        for (const achado of artigosAchados) {
          const leiAlvo = resolverLei(achado.normaRef, lei, aliasMap);
          for (const numero of achado.numeros) {
            if (leiAlvo?.slug === lei.slug && numeroCanonico(numero) === numeroCanonico(artigo.numero)) continue;
            const artigoAlvo = leiAlvo ? artigoPorNumero(leisPorSlug.get(leiAlvo.slug)?.doc, numero) : null;
            const tipo = naturezaDaRelacao(corpo);
            const evidencia = {
              blocoIndice,
              marcador: bloco.marcador || (bloco.tipo === 'caput' ? artigo.rotulo : ''),
              blocoCompleto: corpo,
              trecho: contextoTrecho(corpo, achado.match.index, achado.match.index + achado.match[0].length),
              referenciaLiteral: achado.match[0],
            };
            const alvo = {
              leiSlug: leiAlvo?.slug || null,
              normaTexto: achado.normaRef?.texto || (leiAlvo ? leiAlvo.titulo : 'Norma não identificada'),
              artigo: numero,
              qualificador: achado.qualificador || null,
              disponivel: !!artigoAlvo,
              motivoIndisponivel: artigoAlvo
                ? null
                : leiAlvo
                  ? 'O dispositivo citado não foi localizado no texto parseado da norma.'
                  : 'A norma citada ainda não integra o corpus local.',
            };
            const origem = { leiSlug: lei.slug, artigo: artigo.numero };
            const edge = {
              id: edgeId(origem, alvo, tipo, evidencia),
              grupo: grupoDaNatureza(tipo),
              tipo,
              confianca: 'confirmada',
              score: 1,
              origem,
              alvo,
              evidencia,
              destaqueAlvo: artigoAlvo ? blocosAlvo(artigoAlvo, achado.qualificador) : [],
            };
            adicionarSaida(origemKey, edge);
            if (artigoAlvo) adicionarEntrada(artigoKey(leiAlvo.slug, artigoAlvo.numero), edge);
          }
        }

        // Norma textual sem artigo individualizado: preserva a trilha, mas não fabrica artigo.
        for (const normaRef of normas) {
          const ligadaAArtigo = artigosAchados.some(({ match }) => {
            const distancia = normaRef.fim < match.index
              ? match.index - normaRef.fim
              : normaRef.inicio > match.index + match[0].length
                ? normaRef.inicio - (match.index + match[0].length)
                : 0;
            return distancia <= 180;
          });
          if (ligadaAArtigo) continue;
          const leiAlvo = resolverLei(normaRef, lei, aliasMap);
          const nota = (bloco.notas || []).some((item) => String(item).includes(normaRef.texto));
          const tipo = naturezaDaRelacao(corpo, nota);
          const evidencia = {
            blocoIndice,
            marcador: bloco.marcador || (bloco.tipo === 'caput' ? artigo.rotulo : ''),
            blocoCompleto: corpo,
            trecho: contextoTrecho(corpo, normaRef.inicio, normaRef.fim),
            referenciaLiteral: normaRef.texto,
          };
          const alvo = {
            leiSlug: leiAlvo?.slug || null,
            normaTexto: normaRef.texto,
            artigo: null,
            disponivel: false,
            motivoIndisponivel: leiAlvo
              ? 'A referência identifica a norma, mas não individualiza um artigo.'
              : 'A norma citada ainda não integra o corpus local.',
          };
          const origem = { leiSlug: lei.slug, artigo: artigo.numero };
          adicionarSaida(origemKey, {
            id: edgeId(origem, alvo, tipo, evidencia),
            grupo: grupoDaNatureza(tipo),
            tipo,
            confianca: 'confirmada',
            score: 1,
            origem,
            alvo,
            evidencia,
            destaqueAlvo: [],
          });
        }

        RE_ANEXO.lastIndex = 0;
        for (const match of corpo.matchAll(RE_ANEXO)) {
          const normaRef = normaMaisProxima(normas, match.index, match.index + match[0].length);
          const leiAlvo = resolverLei(normaRef, lei, aliasMap);
          const evidencia = {
            blocoIndice,
            marcador: bloco.marcador || (bloco.tipo === 'caput' ? artigo.rotulo : ''),
            blocoCompleto: corpo,
            trecho: contextoTrecho(corpo, match.index, match.index + match[0].length),
            referenciaLiteral: match[0],
          };
          const slugAlvo = leiAlvo?.slug || lei.slug;
          const docAlvo = leisPorSlug.get(slugAlvo)?.doc;
          const anexoAlvo = docAlvo?.anexos?.find(
            (anexo) => String(anexo.numero).toUpperCase() === String(match[2]).toUpperCase()
          );
          const alvo = {
            leiSlug: slugAlvo,
            normaTexto: normaRef?.texto || lei.titulo,
            artigo: null,
            anexo: match[2],
            disponivel: !!anexoAlvo,
            motivoIndisponivel: anexoAlvo ? null : 'O anexo citado não foi localizado no texto oficial da norma.',
          };
          const origem = { leiSlug: lei.slug, artigo: artigo.numero };
          const lista = saidas.get(origemKey) || [];
          const existente = lista.find((item) =>
            item.tipo === 'anexo' && item.alvo.leiSlug === alvo.leiSlug && item.alvo.anexo === alvo.anexo
          );
          if (existente) {
            existente.evidencias = [...(existente.evidencias || [existente.evidencia]), evidencia];
            continue;
          }
          adicionarSaida(origemKey, {
            id: edgeId(origem, alvo, 'anexo', evidencia),
            grupo: 'cita',
            tipo: 'anexo',
            confianca: 'confirmada',
            score: 1,
            origem,
            alvo,
            evidencia,
            evidencias: [evidencia],
            destaqueAlvo: [],
          });
        }

        // Notas de alteração são evidência distinta do corpo e não viram citação comum.
        artigo.blocos.forEach((blocoNota, indiceNota) => {
          for (const nota of blocoNota.notas || []) {
            const refs = extrairNormas(nota);
            for (const ref of refs) {
              const tipo = naturezaDaRelacao(nota, true);
              if (tipo !== 'alterado_por') continue;
              const leiAlvo = resolverLei(ref, lei, aliasMap);
              const evidencia = {
                blocoIndice: indiceNota,
                marcador: blocoNota.marcador || (blocoNota.tipo === 'caput' ? artigo.rotulo : ''),
                blocoCompleto: nota,
                trecho: nota,
                referenciaLiteral: ref.texto,
              };
              const alvo = {
                leiSlug: leiAlvo?.slug || null,
                normaTexto: ref.texto,
                artigo: null,
                disponivel: false,
                motivoIndisponivel: leiAlvo
                  ? 'A nota identifica a norma alteradora, sem individualizar o artigo alterador.'
                  : 'A norma alteradora ainda não integra o corpus local.',
              };
              const origem = { leiSlug: lei.slug, artigo: artigo.numero };
              adicionarSaida(origemKey, {
                id: edgeId(origem, alvo, tipo, evidencia),
                grupo: 'regulacao_alteracao',
                tipo,
                confianca: 'confirmada',
                score: 1,
                origem,
                alvo,
                evidencia,
                destaqueAlvo: [],
              });
            }
          }
        });
      });
    }
  }

  const df = new Map();
  for (const docTema of docsTema) {
    for (const termo of docTema.tf.keys()) df.set(termo, (df.get(termo) || 0) + 1);
  }
  const invertido = new Map();
  const totalDocs = docsTema.length;
  const temas = new Map();
  for (const docTema of docsTema) {
    const vetor = new Map();
    let norma = 0;
    for (const [termo, frequencia] of docTema.tf) {
      const frequenciaDocs = df.get(termo) || 1;
      const idf = Math.log((totalDocs + 1) / (frequenciaDocs + 1)) + 1;
      const peso = (1 + Math.log(frequencia)) * idf * (termo.startsWith('~') ? 1.35 : 1);
      vetor.set(termo, peso);
      norma += peso * peso;
      if (frequenciaDocs <= Math.max(80, Math.ceil(totalDocs * 0.08))) {
        const lista = invertido.get(termo) || [];
        lista.push(docTema.key);
        invertido.set(termo, lista);
      }
    }
    temas.set(docTema.key, { ...docTema, vetor, norma: Math.sqrt(norma) });
  }

  return {
    schema: SCHEMA,
    versao,
    assinatura,
    construidaEm: new Date().toISOString(),
    leis: leisPorSlug,
    artigos,
    saidas,
    entradas,
    temas,
    invertido,
    estatisticas: {
      normas: corpus.length,
      artigos: artigos.size,
      arestasExplicitas: [...saidas.values()].reduce((soma, lista) => soma + lista.length, 0),
      arestasInversas: [...entradas.values()].reduce((soma, lista) => soma + lista.length, 0),
    },
  };
}

function tituloAlvo(indice, edge, alvoKeyOverride = null) {
  const key = alvoKeyOverride || (edge.alvo.leiSlug && edge.alvo.artigo
    ? artigoKey(edge.alvo.leiSlug, edge.alvo.artigo)
    : null);
  const registro = key ? indice.artigos.get(key) : null;
  if (registro) return `${registro.lei.titulo} · ${registro.artigo.rotulo}`;
  if (edge.alvo.anexo) return `${edge.alvo.normaTexto} · Anexo ${edge.alvo.anexo}`;
  return `${edge.alvo.normaTexto || 'Norma externa'}${edge.alvo.artigo ? ` · Art. ${edge.alvo.artigo}` : ''}`;
}

function artigoPublico(registro) {
  if (!registro) return null;
  return {
    lei: {
      slug: registro.lei.slug,
      titulo: registro.lei.titulo,
      nome: registro.lei.nome,
      url: registro.lei.url,
    },
    artigo: registro.artigo,
  };
}

function anexoPublico(indice, edge, anexo) {
  if (!anexo) return null;
  const registroLei = indice.leis.get(edge.alvo.leiSlug);
  return {
    lei: registroLei ? {
      slug: registroLei.lei.slug,
      titulo: registroLei.lei.titulo,
      nome: registroLei.lei.nome,
      url: registroLei.lei.url,
    } : null,
    anexo,
  };
}

function materializarSaida(indice, edge) {
  const alvoKey = edge.alvo.leiSlug && edge.alvo.artigo
    ? artigoKey(edge.alvo.leiSlug, edge.alvo.artigo)
    : null;
  const registroAlvo = alvoKey ? indice.artigos.get(alvoKey) : null;
  const registroAnexo = edge.alvo.anexo && edge.alvo.leiSlug
    ? indice.leis.get(edge.alvo.leiSlug)?.doc?.anexos?.find(
        (anexo) => String(anexo.numero).toUpperCase() === String(edge.alvo.anexo).toUpperCase()
      )
    : null;
  return {
    id: edge.id,
    grupo: edge.grupo,
    tipo: edge.tipo,
    confianca: edge.confianca,
    score: edge.score,
    titulo: tituloAlvo(indice, edge),
    alvo: {
      ...edge.alvo,
      disponivel: !!(registroAlvo || registroAnexo),
      href: registroAlvo
        ? `/leitor-lei?lei=${registroAlvo.lei.slug}&art=${registroAlvo.artigo.numero}`
        : registroAnexo
          ? `/leitor-lei?lei=${edge.alvo.leiSlug}&anexo=${registroAnexo.numero}`
          : null,
    },
    evidencia: edge.evidencia,
    evidencias: edge.evidencias || [edge.evidencia],
    conteudo: artigoPublico(registroAlvo) || anexoPublico(indice, edge, registroAnexo),
    destaqueBlocos: registroAlvo ? edge.destaqueAlvo : [],
    direcao: 'saida',
  };
}

function materializarEntrada(indice, edge) {
  const origemKey = artigoKey(edge.origem.leiSlug, edge.origem.artigo);
  const registroOrigem = indice.artigos.get(origemKey);
  if (!registroOrigem) return null;
  return {
    id: `inv-${edge.id}`,
    grupo: edge.grupo === 'regulacao_alteracao' ? 'regulacao_alteracao' : 'citado_por',
    tipo: edge.tipo === 'citacao_expressa' ? 'citado_por' : edge.tipo,
    confianca: 'confirmada',
    score: 1,
    titulo: `${registroOrigem.lei.titulo} · ${registroOrigem.artigo.rotulo}`,
    alvo: {
      leiSlug: registroOrigem.lei.slug,
      normaTexto: registroOrigem.lei.titulo,
      artigo: registroOrigem.artigo.numero,
      disponivel: true,
      href: `/leitor-lei?lei=${registroOrigem.lei.slug}&art=${registroOrigem.artigo.numero}`,
    },
    evidencia: edge.evidencia,
    conteudo: artigoPublico(registroOrigem),
    destaqueBlocos: [edge.evidencia.blocoIndice],
    direcao: 'entrada',
  };
}

function melhorBlocoTematico(registro, termosOrigem, pesosOrigem, df, totalDocs) {
  let melhor = { indice: 0, score: 0, termos: [] };
  registro.artigo.blocos.forEach((bloco, indice) => {
    const termos = new Set(termosDoTexto(textoBloco(registro.artigo, bloco)));
    const comuns = [...termos].filter((termo) => termosOrigem.has(termo));
    const score = comuns.reduce((soma, termo) => {
      const idf = Math.log((totalDocs + 1) / ((df.get(termo) || 1) + 1)) + 1;
      return soma + (pesosOrigem.get(termo) || 0) * idf;
    }, 0);
    if (score > melhor.score) melhor = { indice, score, termos: comuns };
  });
  return melhor;
}

function temasRelacionados(indice, key, excluir = new Set()) {
  const origem = indice.temas.get(key);
  const registroOrigem = indice.artigos.get(key);
  if (!origem || !registroOrigem || !origem.norma) return [];

  const candidatos = new Set();
  for (const termo of origem.vetor.keys()) {
    for (const candidato of indice.invertido.get(termo) || []) candidatos.add(candidato);
  }

  const pontuados = [];
  for (const candidatoKey of candidatos) {
    if (candidatoKey === key || excluir.has(candidatoKey)) continue;
    const candidato = indice.temas.get(candidatoKey);
    const registro = indice.artigos.get(candidatoKey);
    if (!candidato || !registro || registro.lei.slug === registroOrigem.lei.slug || !candidato.norma) continue;
    let dot = 0;
    const comuns = [];
    const [menor, maior] = origem.vetor.size < candidato.vetor.size
      ? [origem.vetor, candidato.vetor]
      : [candidato.vetor, origem.vetor];
    for (const [termo, peso] of menor) {
      const outro = maior.get(termo);
      if (!outro) continue;
      dot += peso * outro;
      if (!termo.startsWith('~')) comuns.push(termo);
    }
    const score = dot / (origem.norma * candidato.norma);
    if (score < MIN_SCORE_TEMA || new Set(comuns).size < 3) continue;
    pontuados.push({ candidatoKey, score, comuns: [...new Set(comuns)] });
  }

  const df = new Map();
  for (const tema of indice.temas.values()) for (const termo of tema.vetor.keys()) df.set(termo, (df.get(termo) || 0) + 1);
  return pontuados
    .sort((a, b) => b.score - a.score)
    .slice(0, MAX_TEMA)
    .map(({ candidatoKey, score, comuns }, posicao) => {
      const registro = indice.artigos.get(candidatoKey);
      const termosOrdenados = comuns
        .sort((a, b) => (df.get(a) || 0) - (df.get(b) || 0))
        .slice(0, 6);
      const melhor = melhorBlocoTematico(registro, new Set(comuns), origem.vetor, df, indice.temas.size);
      return {
        id: `tema-${key}-${candidatoKey}-${posicao}`,
        grupo: 'mesmo_tema',
        tipo: 'relacao_tematica_provavel',
        confianca: 'provavel',
        score: Number(score.toFixed(4)),
        titulo: `${registro.lei.titulo} · ${registro.artigo.rotulo}`,
        alvo: {
          leiSlug: registro.lei.slug,
          normaTexto: registro.lei.titulo,
          artigo: registro.artigo.numero,
          disponivel: true,
          href: `/leitor-lei?lei=${registro.lei.slug}&art=${registro.artigo.numero}`,
        },
        evidencia: {
          blocoIndice: melhor.indice,
          marcador: registro.artigo.blocos[melhor.indice]?.marcador || registro.artigo.rotulo,
          blocoCompleto: textoBloco(registro.artigo, registro.artigo.blocos[melhor.indice]),
          trecho: `Termos jurídicos em comum: ${termosOrdenados.join(', ')}.`,
          referenciaLiteral: null,
          termosComuns: termosOrdenados,
        },
        conteudo: artigoPublico(registro),
        destaqueBlocos: [melhor.indice],
        direcao: 'semantica',
      };
    });
}

function curadasPublicas(slug, numero) {
  const estudo = correlacoesCuradas.buscar(slug, numero);
  if (!estudo?.vinculos?.length) return [];
  return estudo.vinculos.map((vinculo, indice) => ({
    id: `curada-${slug}-${numero}-${indice}`,
    grupo: 'revisadas',
    tipo: vinculo.tipo,
    confianca: 'revisada',
    score: 1,
    titulo: `${vinculo.norma}${vinculo.dispositivo ? ` · ${vinculo.dispositivo}` : ''}`,
    alvo: { leiSlug: null, normaTexto: vinculo.norma, artigo: null, disponivel: false, href: vinculo.fontes?.[0]?.url || null },
    evidencia: {
      blocoIndice: null,
      marcador: vinculo.dispositivo || vinculo.norma,
      blocoCompleto: vinculo.ligacao,
      trecho: vinculo.ligacao,
      referenciaLiteral: null,
    },
    conteudo: {
      lei: { slug: null, titulo: vinculo.norma, nome: '', url: vinculo.fontes?.[0]?.url || '' },
      artigo: {
        numero: vinculo.dispositivo || '',
        rotulo: vinculo.dispositivo || vinculo.norma,
        caminho: [],
        blocos: vinculo.texto_relacionado.map((bloco) => ({
          tipo: 'texto',
          marcador: bloco.marcador,
          texto: bloco.texto,
          notas: [],
        })),
      },
    },
    destaqueBlocos: vinculo.texto_relacionado.map((_, blocoIndice) => blocoIndice),
    direcao: 'curada',
    ligacao: vinculo.ligacao,
    fontes: vinculo.fontes,
  }));
}

function consultarIndice(indice, slug, numero) {
  const key = artigoKey(slug, numero);
  if (!indice?.artigos.has(key)) return null;

  const saidas = (indice.saidas.get(key) || []).map((edge) => materializarSaida(indice, edge));
  const entradasMaterializadas = (indice.entradas.get(key) || [])
    .map((edge) => materializarEntrada(indice, edge))
    .filter(Boolean);
  const explicitasAlvo = new Set([
    ...saidas,
    ...entradasMaterializadas,
  ].filter((item) => item.alvo.leiSlug && item.alvo.artigo)
    .map((item) => artigoKey(item.alvo.leiSlug, item.alvo.artigo)));

  const grupos = {
    cita: saidas.filter((item) => item.grupo === 'cita'),
    citado_por: entradasMaterializadas.filter((item) => item.grupo === 'citado_por'),
    regulacao_alteracao: [
      ...saidas.filter((item) => item.grupo === 'regulacao_alteracao'),
      ...entradasMaterializadas.filter((item) => item.grupo === 'regulacao_alteracao'),
    ],
    mesmo_tema: temasRelacionados(indice, key, explicitasAlvo),
    revisadas: curadasPublicas(slug, numero),
  };
  const contadores = Object.fromEntries(Object.entries(grupos).map(([grupo, itens]) => [grupo, itens.length]));

  return {
    schema: SCHEMA,
    versao: indice.versao,
    status: 'pronto',
    assinatura: indice.assinatura,
    construidaEm: indice.construidaEm,
    estatisticas: indice.estatisticas,
    contadores,
    grupos,
  };
}

function compactarResposta(resposta, slug, numero) {
  if (!resposta) return null;
  const grupos = Object.fromEntries(Object.entries(resposta.grupos).map(([grupo, itens]) => [
    grupo,
    itens.map((item) => ({
      ...item,
      conteudo: null,
      detalheUrl: `/api/leitor-lei/grafo/relacoes/${encodeURIComponent(item.id)}?lei=${encodeURIComponent(slug)}&art=${encodeURIComponent(numero)}`,
    })),
  ]));
  return { ...resposta, grupos };
}

function detalhar(indice, slug, numero, relacaoId) {
  const resposta = consultarIndice(indice, slug, numero);
  if (!resposta) return null;
  for (const itens of Object.values(resposta.grupos)) {
    const item = itens.find((relacao) => relacao.id === relacaoId);
    if (item) return item;
  }
  return null;
}

function construirCorpusAssincrono(leis) {
  return new Promise((resolve, reject) => {
    const corpus = [];
    let indiceLei = 0;
    const proxima = () => {
      if (indiceLei >= leis.length) {
        resolve(corpus);
        return;
      }
      const lei = leis[indiceLei++];
      try {
        corpus.push({ lei, doc: parseArquivo(lei.caminho) });
      } catch (_) {
        // Uma norma ilegível não derruba todas as conexões; ela fica fora do snapshot.
      }
      setImmediate(proxima);
    };
    try {
      setImmediate(proxima);
    } catch (erro) {
      reject(erro);
    }
  });
}

function iniciarAquecimento({ forcar = false } = {}) {
  if (estado.promise && !forcar) return estado.promise;
  const leis = catalogo.listar({ recarregar: true });
  let assinatura;
  try {
    assinatura = assinaturaArquivos(leis);
  } catch (erro) {
    estado = { ...estado, status: estado.indice ? 'pronto' : 'erro', erro: erro.message, promise: null };
    return Promise.resolve(null);
  }
  if (!forcar && estado.indice?.assinatura === assinatura) return Promise.resolve(estado.indice);

  estado = { ...estado, status: estado.indice ? 'atualizando' : 'aquecendo', erro: null, inicio: new Date().toISOString() };
  const promise = construirCorpusAssincrono(leis)
    .then((corpus) => construirIndice(corpus, { assinatura }))
    .then((indice) => {
      estado = {
        ...estado,
        status: 'pronto',
        assinatura,
        indice,
        erro: null,
        concluido: new Date().toISOString(),
        promise: null,
      };
      return indice;
    })
    .catch((erro) => {
      estado = { ...estado, status: estado.indice ? 'pronto' : 'erro', erro: erro.message, promise: null };
      return null;
    });
  estado.promise = promise;
  return promise;
}

function verificarAtualizacao() {
  const agora = Date.now();
  if (agora < estado.proximaChecagem) return;
  estado.proximaChecagem = agora + CHECK_INTERVAL_MS;
  try {
    const leis = catalogo.listar({ recarregar: true });
    const assinatura = assinaturaArquivos(leis);
    if (assinatura !== estado.indice?.assinatura && !estado.promise) iniciarAquecimento();
  } catch (_) {
    // O snapshot anterior continua servindo se o disco estiver momentaneamente indisponível.
  }
}

function buscar(slug, numero) {
  verificarAtualizacao();
  if (!estado.indice) {
    if (!estado.promise) iniciarAquecimento();
    return {
      schema: SCHEMA,
      versao: ENGINE_VERSION,
      status: estado.status,
      erro: estado.erro,
      contadores: { cita: 0, citado_por: 0, regulacao_alteracao: 0, mesmo_tema: 0, revisadas: curadasPublicas(slug, numero).length },
      grupos: { cita: [], citado_por: [], regulacao_alteracao: [], mesmo_tema: [], revisadas: curadasPublicas(slug, numero) },
    };
  }
  const resposta = compactarResposta(consultarIndice(estado.indice, slug, numero), slug, numero);
  return resposta ? { ...resposta, status: estado.status === 'atualizando' ? 'atualizando' : 'pronto' } : null;
}

function buscarDetalhe(slug, numero, relacaoId) {
  verificarAtualizacao();
  if (!estado.indice) return null;
  return detalhar(estado.indice, slug, numero, relacaoId);
}

function status() {
  return {
    schema: SCHEMA,
    versao: ENGINE_VERSION,
    status: estado.status,
    assinatura: estado.assinatura,
    erro: estado.erro,
    inicio: estado.inicio,
    concluido: estado.concluido,
    estatisticas: estado.indice?.estatisticas || null,
  };
}

function agendarAquecimento() {
  const timer = setTimeout(() => iniciarAquecimento(), 3200);
  if (typeof timer.unref === 'function') timer.unref();
}

agendarAquecimento();

module.exports = {
  buscar,
  buscarDetalhe,
  status,
  iniciarAquecimento,
  construirIndice,
  consultarIndice,
  detalhar,
  assinaturaArquivos,
  extrairNormas,
  extrairNumerosArtigos,
  numeroCanonico,
  _estado: () => estado,
  SCHEMA,
  ENGINE_VERSION,
};
