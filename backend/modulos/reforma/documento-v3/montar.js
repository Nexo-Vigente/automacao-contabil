/**
 * Montador do documento 3.001 — blocos atômicos.
 *
 * Duas saídas irmãs, decididas AQUI e nunca no frontend:
 *
 *   montarFragmento()  → Tela   · só os blocos. Sem DOCTYPE, sem <style>,
 *                                 sem marca-d'água, sem moldura de folha.
 *   montarDocumento()  → PDF    · documento completo, com CSS embutido,
 *                                 marca-d'água e paginação A4.
 *
 * Foi a ausência dessa separação que quebrou a tentativa anterior: o backend
 * entregava documento de PDF e o painel arrancava o <style> no cliente, o que
 * deixava a marca-d'água sem regra e imprimia o logo em tamanho natural antes
 * da primeira página. O `travarFragmento()` no fim deste arquivo existe para
 * que isso falhe em teste, e não em produção.
 *
 * Isolamento: este módulo não importa `documento-v2/`, `reforma-documento.service`
 * nem catálogo legado. O número tributário vem do `motor-v3/`; do CPS vem só a
 * impressora (`htmlToPdf`), nunca o CSS do documento antigo.
 *
 * Namespace: a moldura é `rt3-` (raiz, corpo, marca-d'água) e é só da 3.001.
 * Já as classes de conteúdo dos blocos (`bloco-H1`…) são compartilhadas com a
 * 2.001 de propósito, enquanto o desenho for o mesmo: é o que faz o `Reforma.css`
 * pintar as duas telas igual e a comparação lado a lado ter valor. Quando o
 * desenho divergir, o bloco troca o próprio prefixo — decisão por bloco, não global.
 */
'use strict';

const docPdf = require('../../cps/escritorio-documento-pdf.service');

/** Blocos renderizados fora do corpo (faixa de marca no topo). */
const BLOCOS_CABECALHO = new Set(['H1']);

/**
 * Registro dos blocos. Cada bloco novo entra com uma linha no fim deste arquivo
 * e um arquivo em `blocos/`. A ordem de registro é a ordem no documento.
 * @type {Record<string, { META: object, render: (ctx: object) => string }>}
 */
const REGISTRO = Object.create(null);
const VARIANTES = Object.create(null);

/** Registra um bloco. Id duplicado é erro — dois blocos não disputam a mesma posição. */
function registrarBloco(id, bloco, variante = 'padrao') {
  const chave = String(id || '').trim().toUpperCase();
  const nomeVariante = String(variante || 'padrao').trim().toLowerCase();
  if (!chave) throw new Error('DOCUMENTO_V3_BLOCO_SEM_ID');
  if (!/^[a-z0-9-]{1,40}$/.test(nomeVariante)) throw new Error(`DOCUMENTO_V3_VARIANTE_INVALIDA: ${chave}.${nomeVariante}`);
  if (!bloco || typeof bloco.render !== 'function') {
    throw new Error(`DOCUMENTO_V3_BLOCO_SEM_RENDER: ${chave}`);
  }
  VARIANTES[chave] ||= Object.create(null);
  if (VARIANTES[chave][nomeVariante]) throw new Error(`DOCUMENTO_V3_BLOCO_DUPLICADO: ${chave}.${nomeVariante}`);
  VARIANTES[chave][nomeVariante] = bloco;
  if (nomeVariante === 'padrao') REGISTRO[chave] = bloco;
  return chave;
}

/** Bloco de uma apresentação específica; não altera a ordem canônica detalhada. */
function registrarBlocoAuxiliar(id, bloco) {
  const chave = String(id || '').trim().toUpperCase();
  if (!chave || !bloco || typeof bloco.render !== 'function') {
    throw new Error(`DOCUMENTO_V3_BLOCO_AUXILIAR_INVALIDO: ${chave || 'sem_id'}`);
  }
  if (VARIANTES[chave]) throw new Error(`DOCUMENTO_V3_BLOCO_DUPLICADO: ${chave}.padrao`);
  VARIANTES[chave] = Object.assign(Object.create(null), { padrao: bloco });
  return chave;
}

function listarBlocos() {
  return Object.entries(REGISTRO).map(([id, b]) => ({
    id, ...(b.META || {}), variantes: Object.freeze(Object.keys(VARIANTES[id] || {})),
  }));
}

function blocoResolvido(id, opts = {}) {
  const variante = String(opts.variantes?.[id] || 'padrao').trim().toLowerCase();
  const bloco = VARIANTES[id]?.[variante];
  if (!bloco) throw new Error(`DOCUMENTO_V3_VARIANTE_DESCONHECIDA: ${id}.${variante}`);
  return bloco;
}

/** Ids pedidos, ou todos os registrados na ordem de registro. */
function idsAtivos(opts = {}) {
  const pedidos = Array.isArray(opts.blocos) ? opts.blocos : null;
  const ids = pedidos && pedidos.length
    ? pedidos.map((id) => String(id).trim().toUpperCase()).filter(Boolean)
    : Object.keys(REGISTRO);
  if (!ids.length) throw new Error('DOCUMENTO_V3_SEM_BLOCOS');
  for (const id of ids) {
    if (!VARIANTES[id]) {
      const conhecidos = Object.keys(VARIANTES).join(', ') || '(nenhum registrado)';
      throw new Error(`DOCUMENTO_V3_BLOCO_DESCONHECIDO: ${id}. Registrados: ${conhecidos}`);
    }
  }
  return ids;
}

/** Renderiza os blocos pedidos, separando cabeçalho de corpo. */
function renderizarBlocos(opts) {
  const ctx = opts.ctx;
  if (!ctx || typeof ctx !== 'object') throw new Error('DOCUMENTO_V3_CONTEXTO_AUSENTE');
  const cabecalho = [];
  const corpo = [];
  for (const id of idsAtivos(opts)) {
    const html = blocoResolvido(id, opts).render(ctx);
    if (typeof html !== 'string') throw new Error(`DOCUMENTO_V3_BLOCO_NAO_RETORNOU_HTML: ${id}`);
    (BLOCOS_CABECALHO.has(id) ? cabecalho : corpo).push(html);
  }
  return { cabecalho: cabecalho.join('\n'), corpo: corpo.join('\n') };
}

/**
 * Mesmo ritmo documental da 2.001: blocos do corpo não ficam colados. O
 * separador pertence à casca, não ao bloco — assim todo bloco novo herda o
 * padrão sem carregar margem estrutural própria.
 */
function separarCorpo(html) {
  return String(html || '').replace(/<\/div>\n<div class="rt3-bloco /g, '</div>\n<hr class="rt3-sep" />\n<div class="rt3-bloco ');
}

const PROIBIDO_NO_FRAGMENTO = [
  ['<!DOCTYPE', 'documento HTML completo'],
  ['<html', 'documento HTML completo'],
  ['<style', 'CSS do PDF'],
  ['rt3-marca-dagua', 'marca-d’água'],
];

/**
 * Trava do fragmento. A Tela recebe só conteúdo; mobília de PDF aqui é defeito,
 * não detalhe visual — falha alto em vez de vazar para o navegador.
 */
function travarFragmento(html) {
  const alvo = String(html);
  for (const [marca, oque] of PROIBIDO_NO_FRAGMENTO) {
    if (alvo.toLowerCase().includes(marca.toLowerCase())) {
      throw new Error(`DOCUMENTO_V3_FRAGMENTO_CONTAMINADO: ${oque} (${marca})`);
    }
  }
  return alvo;
}

function atributosApresentacao(config = {}) {
  const densidade = ['compacta', 'padrao', 'confortavel'].includes(config.visual?.densidade)
    ? config.visual.densidade : 'padrao';
  const escala = Number(config.visual?.escalaFonte);
  const raio = Number(config.visual?.raioPx);
  const fonte = Number.isFinite(escala) && escala >= 0.85 && escala <= 1.2 ? escala : 1;
  const radius = Number.isFinite(raio) && raio >= 0 && raio <= 24 ? raio : 7;
  const preset = String(config.preset || 'padrao').replace(/[^a-z0-9-]/g, '') || 'padrao';
  return `data-preset="${preset}" data-densidade="${densidade}" style="--rt3-font-scale:${fonte};--rt3-radius:${radius}px"`;
}

/**
 * Tela. Devolve só os blocos, sob a raiz `rt3-doc`. Quem pinta é o CSS de tela
 * do frontend; nada de estilo viaja junto.
 */
function montarFragmento(opts = {}) {
  const { cabecalho, corpo } = renderizarBlocos(opts);
  return travarFragmento(
    `<div class="rt3-doc" data-doc="reforma-3001" ${atributosApresentacao(opts.apresentacao)}>${cabecalho}<div class="rt3-corpo">${separarCorpo(corpo)}</div></div>`
  );
}

/**
 * PDF. Documento completo e autossuficiente: o CSS (`tema-v3.cssPdf`, já com o
 * `cssDosBlocos`) e a marca-d'água vêm de fora e são exigidos — documento sem
 * estilo sairia como texto cru, então falha em vez de imprimir errado.
 */
function montarDocumento(opts = {}) {
  const css = String(opts.cssPdf || '').trim();
  if (!css) throw new Error('DOCUMENTO_V3_CSS_PDF_AUSENTE');
  const { cabecalho, corpo } = renderizarBlocos(opts);
  const marca = opts.marcaDaguaHtml ? String(opts.marcaDaguaHtml) : '';
  const titulo = opts.titulo ? String(opts.titulo) : 'Reforma Tributária';
  return '<!DOCTYPE html><html lang="pt-BR"><head><meta charset="UTF-8">'
    + `<title>${titulo}</title><style>${css}</style></head><body>${marca}`
    + `<div class="rt3-doc rt3-doc--pdf" data-doc="reforma-3001" ${atributosApresentacao(opts.apresentacao)}>${cabecalho}`
    + `<div class="rt3-corpo">${separarCorpo(corpo)}</div></div></body></html>`;
}

/** PDF impresso. A impressora é a do CPS; o documento é inteiramente da 3.001. */
async function montarPdf(opts = {}) {
  const html = montarDocumento(opts);
  const pdf = await docPdf.htmlToPdf(html);
  return { html, pdf };
}

/**
 * CSS dos blocos pedidos, na ordem em que aparecem. O montador não guarda
 * estilo: recolhe o que cada bloco declara e entrega para o `tema-v3` colar na
 * folha do PDF. Bloco sem `css()` simplesmente não contribui.
 */
function cssDosBlocos(opts = {}) {
  return idsAtivos(opts)
    .map((id) => {
      const bloco = blocoResolvido(id, opts);
      return typeof bloco.css === 'function' ? bloco.css() : '';
    })
    .filter(Boolean);
}

// ── Blocos registrados ──────────────────────────────────────────────────────
// Uma linha por bloco, na ordem em que saem no documento.
registrarBloco('H1', require('./blocos/H1-header'));
registrarBloco('A1', require('./blocos/A1-intro'));
registrarBloco('A3', require('./blocos/A3-timeline'));
registrarBloco('A4', require('./blocos/A4-como-ler'));
registrarBloco('A2', require('./blocos/A2-dados-empresa'));
registrarBloco('C0N', require('./blocos/C0N-notas-entrada'));
registrarBloco('C0D', require('./blocos/C0D-emissao-cnae'));
registrarBloco('C0T', require('./blocos/C0T-tomadores'));
registrarBloco('B0', require('./blocos/B0-base-analise'));
registrarBloco('B1', require('./blocos/B1-como-esta-hoje'));
registrarBloco('B2', require('./blocos/B2-composicao-das'));
registrarBloco('B3', require('./blocos/B3-tabela-simples'));
registrarBloco('C0', require('./blocos/C0-base-simulacao'));
registrarBloco('C0E', require('./blocos/C0E-enquadramento'));
registrarBloco('C1', require('./blocos/C1-o-que-muda'));
registrarBloco('C2', require('./blocos/C2-simulacao'));
registrarBloco('C3', require('./blocos/C3-fornecedores'));
registrarBloco('C4', require('./blocos/C4-credito-compras'));
registrarBloco('C5', require('./blocos/C5-lucro-presumido'));
registrarBloco('C5D', require('./blocos/C5D-emissao-atividade'));
registrarBloco('C5B0', require('./blocos/C5B0-rbt12'));
registrarBloco('C5LP', require('./blocos/C5LP-simulacao-lucro-presumido'));
registrarBloco('L1', require('./blocos/L1-texto-lei'));
registrarBloco('R1', require('./blocos/R1-regimes-especiais'));
registrarBlocoAuxiliar('N1', require('./blocos/N1-resumo-normal'));

module.exports = {
  REGISTRO,
  VARIANTES,
  cssDosBlocos,
  BLOCOS_CABECALHO,
  registrarBloco,
  registrarBlocoAuxiliar,
  listarBlocos,
  idsAtivos,
  montarFragmento,
  montarDocumento,
  montarPdf,
  separarCorpo,
  atributosApresentacao,
};
