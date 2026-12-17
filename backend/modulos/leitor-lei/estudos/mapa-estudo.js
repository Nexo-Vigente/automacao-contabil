/**
 * 🗺️ MAPA DO ESTUDO — as listas pesadas, servidas em fatias.
 *
 * Por que existe: `serv_art_127.json` tem **4,7 MB** (18 profissões × 1.450 linhas de
 * CNAE, cada uma com a tese escrita por extenso). Todo o resto do corpus somado dá 3 MB.
 * Mandar esse arquivo para o navegador seria o mesmo defeito de sempre em outra roupa —
 * então a ficha leva só o envelope e as contagens, e a lista vem por aqui, filtrada e
 * paginada.
 *
 * Por que é genérico: os 29 arquivos de serviço usam **dez `modelo` diferentes de
 * `mapa_operacional`** (`por_profissao_e_inciso`, `blocos_por_operacao_com_cnae_proxy`,
 * `classificacao_cnae_com_ponte_nbs_auditavel`…), e os de produto usam outro formato
 * ainda. Escrever um leitor por modelo seria dez leitores para manter, e o próximo
 * arquivo auditado traria o décimo primeiro.
 *
 * Em vez disso este módulo **descobre a forma pelo próprio dado**: procura coleções
 * (arrays de objetos) onde elas estiverem, deduz as colunas a partir das linhas e serve.
 * Não há nome de schema, nome de modelo nem número de artigo em lugar nenhum daqui — a
 * mesma regra que o motor v3 impôs a si mesmo.
 *
 * O que ele nunca faz: achatar. Coluna com texto longo (a tese, o `porque`) não viaja na
 * listagem — viaja o aviso de que existe, e o texto inteiro sai em `linha()`, sob demanda.
 * Truncar a tese dentro da tabela daria a impressão de que ela cabe ali.
 */
'use strict';

const fs = require('fs');
const path = require('path');
const { BASE } = require('./catalogo-estudos');

/** Uma célula com mais que isto é prosa, não dado de tabela. */
const LIMITE_CELULA = 200;
/** Linhas por página: padrão e teto. */
const PAGINA_PADRAO = 25;
const PAGINA_MAX = 200;
/** Sub-lista até este tamanho vem aberta junto da linha; maior fica atrás de um clique. */
const LIMITE_INLINE = 12;
/** Quantas linhas inspecionar para deduzir as colunas. */
const AMOSTRA_COLUNAS = 60;
/** Profundidade máxima da varredura por coleções (fora de arrays). */
const PROFUNDIDADE = 4;
/** Arquivos grandes ficam em memória; poucos, e os mais recentes. */
const CACHE_MAX = 6;

const _cache = new Map();

/** Lê e parseia um arquivo do corpus, com cache por mtime+tamanho. */
function carregar(dir, arquivo) {
  const alvo = path.join(BASE, dir, arquivo);
  // Nome vem sempre do índice do catálogo, mas confirmar que não escapou da pasta é barato.
  const dentro = path.resolve(alvo).startsWith(path.resolve(path.join(BASE, dir)) + path.sep);
  if (!dentro) throw new Error('Arquivo fora da base auditada');

  const st = fs.statSync(alvo);
  const assina = `${st.mtimeMs}:${st.size}`;
  const chave = `${dir}/${arquivo}`;
  const guardado = _cache.get(chave);
  if (guardado && guardado.assinatura === assina) {
    _cache.delete(chave);
    _cache.set(chave, guardado); // recente vai para o fim
    return guardado.dados;
  }

  const dados = JSON.parse(fs.readFileSync(alvo, 'utf8'));
  _cache.set(chave, { assinatura: assina, dados });
  while (_cache.size > CACHE_MAX) _cache.delete(_cache.keys().next().value);
  return dados;
}

/* ── caminhos ─────────────────────────────────────────────────────────────
   Sintaxe: `mapa_operacional.profissoes` · `mapa_operacional.profissoes[3].excluido`
   É o endereço que a listagem devolve e que o cliente manda de volta. Aceita só
   identificador e índice — nada de expressão. */

const CAMINHO_VALIDO = /^[A-Za-z0-9_]+(\[\d+\]|\.[A-Za-z0-9_]+)*$/;

function resolver(raiz, caminho) {
  if (!CAMINHO_VALIDO.test(String(caminho || ''))) return undefined;
  let atual = raiz;
  const partes = String(caminho).split(/\.|(?=\[)/).filter(Boolean);
  for (const parte of partes) {
    if (atual == null) return undefined;
    const idx = /^\[(\d+)\]$/.exec(parte);
    if (idx) {
      if (!Array.isArray(atual)) return undefined;
      atual = atual[Number(idx[1])];
    } else {
      if (typeof atual !== 'object' || Array.isArray(atual)) return undefined;
      if (!Object.prototype.hasOwnProperty.call(atual, parte)) return undefined;
      atual = atual[parte];
    }
  }
  return atual;
}

/* ── classificação de valores ─────────────────────────────────────────── */

function ehLinha(v) {
  return v != null && typeof v === 'object' && !Array.isArray(v);
}

function ehColecao(v) {
  return Array.isArray(v) && v.length > 0 && ehLinha(v[0]);
}

/** Array de valores simples (lista de NCM, de fontes…) — vira tabela de uma coluna. */
function ehLista(v) {
  return Array.isArray(v) && v.length > 0 && !ehLinha(v[0]);
}

function textoDe(v) {
  if (v == null) return '';
  if (typeof v === 'string') return v;
  if (typeof v === 'number' || typeof v === 'boolean') return String(v);
  return '';
}

function ehLongo(v) {
  return typeof v === 'string' && v.length > LIMITE_CELULA;
}

/* ── descoberta ───────────────────────────────────────────────────────── */

/**
 * Descreve as coleções de um objeto: onde estão, quantas linhas têm e o que cada
 * linha oferece. Não entra em arrays — linha de coleção é assunto de `fatiar`.
 */
function descreverColecoes(raiz, { base = '', profundidade = PROFUNDIDADE } = {}) {
  const achados = [];

  const andar = (no, caminho, resta) => {
    if (resta <= 0 || !ehLinha(no)) return;
    for (const [chave, valor] of Object.entries(no)) {
      const aqui = caminho ? `${caminho}.${chave}` : chave;
      if (ehColecao(valor)) {
        achados.push(descrever(valor, aqui, chave));
      } else if (ehLinha(valor)) {
        andar(valor, aqui, resta - 1);
      }
    }
  };

  andar(raiz, base, profundidade);
  return achados;
}

/** Colunas, sub-coleções e tamanho de uma coleção, deduzidos das próprias linhas. */
function descrever(linhas, caminho, rotulo) {
  const colunas = new Map();
  const subs = new Map();

  for (const linha of linhas.slice(0, AMOSTRA_COLUNAS)) {
    if (!ehLinha(linha)) continue;
    for (const [chave, valor] of Object.entries(linha)) {
      if (ehColecao(valor) || ehLista(valor)) {
        const s = subs.get(chave) || { chave, linhas: 0, tipo: ehColecao(valor) ? 'tabela' : 'lista' };
        s.linhas = Math.max(s.linhas, valor.length);
        subs.set(chave, s);
        continue;
      }
      if (ehLinha(valor)) {
        // Objeto aninhado numa linha (ex.: `orgao`, `resumo`) — vira coluna de resumo.
        const c = colunas.get(chave) || { chave, tipo: 'objeto', longo: false };
        colunas.set(chave, c);
        continue;
      }
      const c = colunas.get(chave) || { chave, tipo: 'texto', longo: false };
      if (ehLongo(valor)) c.longo = true;
      colunas.set(chave, c);
    }
  }

  return {
    caminho,
    rotulo,
    linhas: linhas.length,
    colunas: [...colunas.values()],
    subcolecoes: [...subs.values()],
  };
}

/* ── busca ────────────────────────────────────────────────────────────── */

function normalizarBusca(s) {
  return String(s || '')
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase();
}

/**
 * Busca — e o escopo dela, que não é detalhe.
 *
 * Por padrão procura **só nos campos que a tabela mostra**. A tentação era varrer tudo,
 * inclusive a prosa; medido no art. 127, isso destrói a busca: a tese de cada linha cita
 * outros CNAEs para justificar a posição, então procurar `4399` na prosa devolve as 651
 * linhas do inciso XI em vez das 6 que são daquele CNAE. Buscar no que está à vista é o
 * que o leitor espera de uma tabela.
 *
 * `emTexto` liga a varredura da prosa, para quem está caçando um argumento e não um
 * código. É escolha explícita de quem procura, com o resultado rotulado na tela.
 */
function combina(linha, termo, emTexto) {
  if (!termo) return true;
  if (!ehLinha(linha)) return normalizarBusca(textoDe(linha)).includes(termo);
  for (const valor of Object.values(linha)) {
    if (Array.isArray(valor)) {
      if (valor.some((v) => !ehLinha(v) && normalizarBusca(textoDe(v)).includes(termo))) return true;
      continue;
    }
    if (ehLinha(valor)) {
      if (Object.values(valor).some((v) => normalizarBusca(textoDe(v)).includes(termo))) return true;
      continue;
    }
    if (!emTexto && ehLongo(valor)) continue;
    if (normalizarBusca(textoDe(valor)).includes(termo)) return true;
  }
  return false;
}

/* ── projeção de linha ────────────────────────────────────────────────── */

/**
 * Linha enxuta. Texto longo não entra: entra `_longos`, dizendo quais campos existem e
 * ficaram de fora — o cliente pede a linha inteira quando o leitor abrir.
 *
 * Sub-lista curta vem **aberta** em `_inline`. No art. 127, "entram" tem no máximo 2
 * itens e "em dúvida" 8: esconder três CNAEs atrás de um clique era esconder justamente
 * a conclusão do mapa. "Fora do mapa" tem até 651 e continua atrás do clique — abrir
 * isso junto da linha devolveria o dump que a tela acabou de deixar de ser.
 */
function projetar(linha, indice) {
  if (!ehLinha(linha)) return { _i: indice, valor: linha };

  const saida = { _i: indice };
  const longos = [];
  const listas = {};
  const inline = {};

  for (const [chave, valor] of Object.entries(linha)) {
    if (ehColecao(valor) || ehLista(valor)) {
      listas[chave] = valor.length;
      if (valor.length > 0 && valor.length <= LIMITE_INLINE) {
        inline[chave] = valor.map((v, i) => projetarSimples(v, i));
      }
      continue;
    }
    if (ehLinha(valor)) {
      const partes = Object.entries(valor)
        .filter(([, v]) => !Array.isArray(v) && !ehLinha(v) && textoDe(v))
        .map(([, v]) => textoDe(v));
      saida[chave] = partes.join(' · ').slice(0, LIMITE_CELULA) || null;
      continue;
    }
    if (ehLongo(valor)) {
      longos.push(chave);
      continue;
    }
    saida[chave] = valor;
  }

  if (longos.length) saida._longos = longos;
  if (Object.keys(listas).length) saida._listas = listas;
  if (Object.keys(inline).length) saida._inline = inline;
  return saida;
}

/** Projeção rasa, para linha que já está dentro de outra: sem descer mais um nível. */
function projetarSimples(linha, indice) {
  if (!ehLinha(linha)) return { _i: indice, valor: linha };
  const saida = { _i: indice };
  const longos = [];
  for (const [chave, valor] of Object.entries(linha)) {
    if (Array.isArray(valor) || ehLinha(valor)) continue;
    if (ehLongo(valor)) { longos.push(chave); continue; }
    saida[chave] = valor;
  }
  if (longos.length) saida._longos = longos;
  return saida;
}

/* ── API ──────────────────────────────────────────────────────────────── */

/**
 * Uma fatia de coleção. `caminho` vem sempre de uma descrição devolvida antes —
 * o cliente não o inventa.
 */
function fatiar(raiz, caminho, { q = '', pagina = 1, tamanho = PAGINA_PADRAO, emTexto = false } = {}) {
  const alvo = resolver(raiz, caminho);
  if (!Array.isArray(alvo)) return null;

  const porPagina = Math.min(Math.max(1, Number(tamanho) || PAGINA_PADRAO), PAGINA_MAX);
  const termo = normalizarBusca(q);

  // O índice original viaja junto: filtrar não pode fazer a linha perder o endereço dela.
  const comIndice = alvo.map((linha, i) => ({ linha, i }));
  const filtradas = termo ? comIndice.filter(({ linha }) => combina(linha, termo, emTexto)) : comIndice;

  const paginas = Math.max(1, Math.ceil(filtradas.length / porPagina));
  const atual = Math.min(Math.max(1, Number(pagina) || 1), paginas);
  const inicio = (atual - 1) * porPagina;

  const descricao = ehColecao(alvo)
    ? descrever(alvo, caminho, caminho.split(/[.[]/).pop().replace(/\]$/, ''))
    : { caminho, rotulo: caminho, linhas: alvo.length, colunas: [{ chave: 'valor', tipo: 'texto', longo: false }], subcolecoes: [] };

  return {
    caminho,
    colunas: descricao.colunas,
    subcolecoes: descricao.subcolecoes,
    total: alvo.length,
    encontradas: filtradas.length,
    busca: termo ? { termo: q, emTexto: !!emTexto } : null,
    pagina: atual,
    paginas,
    porPagina,
    linhas: filtradas.slice(inicio, inicio + porPagina).map(({ linha, i }) => projetar(linha, i)),
  };
}

/** Uma linha inteira, com a prosa que a tabela não carrega. */
function linha(raiz, caminho, indice) {
  const alvo = resolver(raiz, caminho);
  if (!Array.isArray(alvo)) return null;
  const i = Number(indice);
  if (!Number.isInteger(i) || i < 0 || i >= alvo.length) return null;
  const bruta = alvo[i];
  if (!ehLinha(bruta)) return { _i: i, valor: bruta };

  const saida = { _i: i };
  const dentro = [];
  for (const [chave, valor] of Object.entries(bruta)) {
    if (ehColecao(valor) || ehLista(valor)) {
      dentro.push({ chave, linhas: valor.length, tipo: ehColecao(valor) ? 'tabela' : 'lista', caminho: `${caminho}[${i}].${chave}` });
      continue;
    }
    saida[chave] = valor;
  }
  if (dentro.length) saida._colecoes = dentro;
  return saida;
}

module.exports = {
  carregar,
  descreverColecoes,
  descrever,
  fatiar,
  linha,
  resolver,
  LIMITE_CELULA,
  LIMITE_INLINE,
  PAGINA_PADRAO,
  PAGINA_MAX,
};
