/**
 * Comunicado MEI · Reforma Tributária.
 * Textos e CSS dos blocos do comunicado do MEI.
 * Cabeçalho da empresa (razão/CNPJ/CNAEs/badge) é extra da plataforma.
 * Motor separado: NÃO mistura com reforma-* do Simples.
 */
const empresasService = require('../../services/empresas.service');
const reformaEnq = require('../reforma/reforma-enquadramento.service');
const docPdf = require('../cps/escritorio-documento-pdf.service');

const BLOCO_IDS = {
  comercio: 1,
  servico: 2,
  credito: 3,
  limite: 4,
};

function esc(s) {
  return String(s == null ? '' : s)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function formatCnpj(cnpj) {
  const d = String(cnpj || '').replace(/\D/g, '');
  if (d.length !== 14) return String(cnpj || '');
  return d.replace(/^(\d{2})(\d{3})(\d{3})(\d{4})(\d{2})$/, '$1.$2.$3/$4-$5');
}

function formatCnaeCodigo(dig) {
  const d = String(dig || '').replace(/\D/g, '');
  if (d.length !== 7) return d || String(dig || '');
  return d.replace(/^(\d{2})(\d{2})(\d)(\d{2})$/, '$1.$2-$3-$4');
}

/** Food service → NFC-e (comércio). Hospedagem → NFS-e (serviço). Só reformamei. */
const CNAE4_FOOD = new Set(['5611', '5612', '5620', '5630']);
const CNAE4_HOTEL = new Set(['5510', '5590']);

function prefixoCnae4(codigo) {
  return String(codigo || '').replace(/\D/g, '').slice(0, 4);
}

/**
 * Documento fiscal esperado pelo CNAE/perfil.
 * NÃO usa o `'ambos'` genérico de restaurante_bar/hotelaria.
 * @returns {'merc'|'serv'|'ambos'}
 */
function documentoPorCnaeMei(cnae, perfilId) {
  const p4 = prefixoCnae4(cnae);
  if (CNAE4_FOOD.has(p4)) return 'merc';
  if (CNAE4_HOTEL.has(p4)) return 'serv';
  const pid = String(perfilId || '');
  if (pid === 'restaurante_bar') return 'merc';
  if (pid === 'hotelaria') return 'serv';
  const fam = reformaEnq.familiaReceitaParaPerfil(perfilId);
  if (fam === 'merc' || fam === 'serv') return fam;
  return 'ambos';
}

/**
 * Lista CNAEs do cadastro (código + descrição).
 * @returns {Array<{codigo:string,codigoFmt:string,descricao:string,principal:boolean,documento:string}>}
 */
function listarCnaesMei(empresa) {
  const linhas = reformaEnq.classificarCnaes(empresa || {});
  return linhas.map((lin) => {
    const codigo = String(lin.cnae || '').replace(/\D/g, '') || String(lin.cnaeUsado || '').replace(/\D/g, '');
    return {
      codigo,
      codigoFmt: formatCnaeCodigo(codigo),
      descricao: String(lin.descricao || '').trim(),
      principal: !!lin.principal,
      documento: documentoPorCnaeMei(codigo, lin.perfilId),
    };
  }).filter((c) => c.codigo);
}

function badgeAtividadeHtml(atividade) {
  const a = String(atividade || 'ambos');
  const label = a === 'comercio' ? 'Empresa comércio'
    : a === 'servico' ? 'Empresa serviço'
      : 'Empresa comércio e serviço';
  return `<span class="rme-ativ-badge">${esc(label)}</span>`;
}

function cnaesApresHtml(cnaes) {
  const list = Array.isArray(cnaes) ? cnaes : [];
  if (!list.length) {
    return `<div class="wide rme-cnaes"><span>CNAEs</span><b>—</b></div>`;
  }
  const rows = list.map((c) => {
    const desc = c.descricao ? ` — ${esc(c.descricao)}` : '';
    const pri = c.principal ? ' <i class="rme-cnae-pri">(principal)</i>' : '';
    return `<div class="rme-cnae-row">`
      + `<span class="rme-cnae-cod">${esc(c.codigoFmt)}</span>`
      + `<span class="rme-cnae-desc">${desc}${pri}</span></div>`;
  }).join('');
  return `<div class="wide rme-cnaes"><span>CNAEs</span><div class="rme-cnaes-list">${rows}</div></div>`;
}

/**
 * Conta emissão real (NFC-e/NF-e vs NFS-e). Preferência sobre CNAE quando houver notas.
 * @returns {Promise<{temComercio:boolean,temServico:boolean}|null>}
 */
async function consultarEmissaoMei(empresaId) {
  try {
    const { resolveDb } = require('../../utils/resolveDb');
    const db = resolveDb({});
    const r = await db.query(
      `SELECT LOWER(COALESCE(origem, '')) AS origem, COUNT(*)::int AS n
         FROM empresa_faturamento_notas
        WHERE empresa_id = $1
          AND situacao IS DISTINCT FROM 'cancelada'
          AND COALESCE(apenas_contabil, false) = false
          AND COALESCE(impacta_faturamento, COALESCE(sentido, 'emitida') = 'emitida') = true
        GROUP BY 1`,
      [empresaId]
    );
    if (!r.rows.length) return null;
    let temComercio = false;
    let temServico = false;
    for (const row of r.rows) {
      const o = String(row.origem || '').toLowerCase();
      if (!row.n) continue;
      if (['nfe', 'nfce', 'sat'].includes(o)) temComercio = true;
      else temServico = true; // xml|adn|nfse|manual|…
    }
    if (!temComercio && !temServico) return null;
    return { temComercio, temServico };
  } catch (_) {
    return null;
  }
}

/**
 * @param {object} empresa
 * @param {{ emissao?: { temComercio:boolean, temServico:boolean }|null }} [opts]
 * @returns {'comercio'|'servico'|'ambos'}
 */
function detectarAtividadeMei(empresa, opts = {}) {
  const em = opts.emissao;
  if (em && (em.temComercio || em.temServico)) {
    if (em.temComercio && em.temServico) return 'ambos';
    if (em.temComercio) return 'comercio';
    return 'servico';
  }

  const linhas = reformaEnq.classificarCnaes(empresa || {});
  let temMerc = false;
  let temServ = false;
  for (const lin of linhas) {
    const codigo = String(lin.cnae || '').replace(/\D/g, '') || String(lin.cnaeUsado || '').replace(/\D/g, '');
    const doc = documentoPorCnaeMei(codigo, lin.perfilId);
    if (doc === 'merc') temMerc = true;
    else if (doc === 'serv') temServ = true;
    else {
      temMerc = true;
      temServ = true;
    }
  }
  if (temMerc && temServ) return 'ambos';
  if (temMerc) return 'comercio';
  if (temServ) return 'servico';
  return 'ambos';
}

/** Títulos/lead = comunicados-mei/build.py (sep por tipo · UNICO se ambos). */
function cabecalhoPorAtividade(atividade, escritorio) {
  const a = String(atividade || 'ambos');
  const marca = escritorio || 'seu escritório contábil';
  if (a === 'comercio') {
    return {
      eyebrow: 'MEI · Venda de produtos',
      title: 'MEI que vende: nota fiscal obrigatória em 2027',
      lead: 'Uma mudança importante da Reforma Tributária (LC 214/2025) para quem tem atividade de comércio.',
    };
  }
  if (a === 'servico') {
    return {
      eyebrow: 'MEI · Prestação de serviço',
      title: 'MEI de serviço: cadastro no Emissor Nacional da NFS-e',
      lead: 'Como você vai emitir suas notas de serviço a partir da Reforma Tributária (LC 214/2025).',
    };
  }
  return {
    eyebrow: 'MEI · Reforma Tributária · Regras a partir de 01/01/2027',
    title: 'O que muda para o MEI com a Reforma Tributária',
    lead: `A Lei Complementar 214/2025 traz novas obrigações para o MEI a partir de 1º de janeiro de 2027. Reunimos, de forma direta, o que se aplica a você — e o que ${marca} já vai organizar com antecedência.`,
  };
}

/** Frase “porquê” — liga atividade → documento → o que precisa fazer. */
function porqueAtividadeHtml(atividade, cnaes = []) {
  const a = String(atividade || 'ambos');
  const list = Array.isArray(cnaes) ? cnaes : [];
  const principal = list.find((c) => c.principal) || list[0];
  const desc = String(principal?.descricao || '').trim() || 'sua atividade';
  const mercDesc = list.find((c) => c.documento === 'merc')?.descricao;
  const servDesc = list.find((c) => c.documento === 'serv')?.descricao;

  if (a === 'comercio') {
    return `<p class="rme-porque">Sua empresa se enquadra como <strong>comércio</strong> porque <strong>tem atividade de comércio</strong> (${esc(desc)}) — por isso precisa se preparar para a obrigatoriedade da nota eletrônica (NFC-e / NF-e) nas vendas a partir de 2027.</p>`;
  }
  if (a === 'servico') {
    return `<p class="rme-porque">Sua empresa se enquadra como <strong>serviço</strong> porque <strong>tem atividade de serviço</strong> (${esc(desc)}) — por isso o passo essencial é o cadastro no Emissor Nacional da NFS-e.</p>`;
  }
  const venda = mercDesc || 'comércio';
  const serv = servDesc || 'serviço';
  return `<p class="rme-porque">Sua empresa se enquadra como <strong>comércio</strong> porque <strong>tem atividade de comércio</strong> (${esc(venda)}), e como <strong>serviço</strong> porque <strong>tem atividade de serviço</strong> (${esc(serv)}) — por isso precisa tanto da nota de venda (NFC-e/NF-e) quanto do Emissor Nacional da NFS-e.</p>`;
}

/** Blocos: 3 e 4 sempre; 1 só comércio; 2 só serviço. */
function blocosParaAtividade(atividade) {
  const a = String(atividade || 'ambos');
  if (a === 'comercio') return [1, 3, 4];
  if (a === 'servico') return [2, 3, 4];
  return [1, 2, 3, 4];
}

/** Base legal — markup igual a comunicados-mei; classe `legal-tag` (NÃO `.tag` do header PDF). */
function legalHtml(pairs) {
  return pairs
    .map(
      ([tag, txt]) =>
        `<div class="legal"><div class="legal-tag">${esc(tag)}</div><p class="art">${txt}</p></div>`
    )
    .join('');
}

/**
 * Textos dos 4 blocos — cópia fiel de build.py (c1–c4).
 * O nome do escritório entra no texto (white-label).
 */
function htmlBloco1(escritorio) {
  return `<div class="mei-item" data-bloco="1">
  <h3 class="mei-item__t">Nota fiscal obrigatória em todas as vendas</h3>
  <p>Hoje o MEI de comércio não precisa dar nota ao consumidor pessoa física. <strong>A partir de 01/01/2027 isso muda:</strong> passa a ser obrigatório emitir nota eletrônica (NFC-e / NF-e) em <strong>toda venda</strong>, inclusive ao cliente final.</p>
  <p class="mei-acao"><span class="mei-k">O que fazer</span>Contratar um sistema emissor (automação) já preparado para os campos de IBS e CBS — prazo de adequação até <strong>04/01/2027</strong>. ${escritorio} indica as opções e deixa tudo pronto antes da virada.</p>
${legalHtml([
  ['Base legal — LC 214/2025, art. 47, §1º, II', 'O crédito de IBS/CBS “está condicionado à comprovação da operação por meio de documento fiscal eletrônico idôneo” — a nota eletrônica passa a ser a base de todo o sistema.'],
  ['LC 214/2025, arts. 31 a 34 e art. 60', 'O recolhimento na liquidação financeira (split payment) e a obrigatoriedade de emissão de documento fiscal eletrônico exigem a nota em cada operação.'],
  ['Operacionalização — Nota Técnica NF-e 2025.002 (Encat/RFB)', 'Fixa o prazo do MEI/Simples para os campos de IBS/CBS na NFC-e/NF-e a partir de janeiro/2027 (adequação até 04/01/2027).'],
])}
</div>`;
}

function htmlBloco2(escritorio) {
  return `<div class="mei-item" data-bloco="2">
  <h3 class="mei-item__t">Notas de serviço pelo Emissor Nacional da NFS-e</h3>
  <p>Suas notas de serviço passam a ser emitidas num <strong>padrão nacional único e gratuito</strong> — o Emissor Nacional da NFS-e (site <strong>nfse.gov.br</strong> ou o app “NFS-e Mobile”).</p>
  <p class="mei-acao"><span class="mei-k">O que fazer</span>Criar o acesso: conta <strong>gov.br nível prata ou ouro</strong>, ou o <strong>código de acesso do MEI</strong>. Sem o cadastro não é possível emitir. ${escritorio} te orienta no passo a passo.</p>
${legalHtml([
  ['Base legal — LC 214/2025 (documento fiscal eletrônico)', 'A reforma exige o documento fiscal eletrônico nas operações de serviço (base para apuração e para o crédito do IBS/CBS — art. 47, §1º, II).'],
  ['Padrão Nacional da NFS-e', 'A emissão de serviço é unificada no Emissor Nacional da NFS-e (Convênio NFS-e / Comitê Gestor da NFS-e), obrigatório aos prestadores, com acesso via gov.br ou código do MEI.'],
])}
</div>`;
}

function htmlBloco3(escritorio) {
  return `<div class="mei-item" data-bloco="3">
  <h3 class="mei-item__t">Se você vende para empresas: atenção à competitividade</h3>
  <p>O MEI paga o imposto por <strong>valor fixo</strong> e fica <strong>fora</strong> do novo IBS/CBS “por fora”. Por isso, a empresa (CNPJ) que compra de você <strong>aproveita muito pouco crédito</strong> — e pode preferir um fornecedor que dê crédito cheio.</p>
  <p class="mei-acao"><span class="mei-k">O que fazer</span>Se a maior parte das suas vendas é para <strong>empresas</strong>, vale avaliar com ${escritorio} deixar de ser MEI e virar ME no Simples. Se você vende <strong>direto ao consumidor</strong>, isso não te afeta.</p>
${legalHtml([
  ['Base legal — LC 214/2025, art. 47, §9º, I e II', 'Quando o IBS/CBS é pago pelo Simples/MEI (sem a opção pelo regime regular), “não será permitida a apropriação de créditos pelo optante” e o adquirente credita apenas “em montante equivalente ao devido por meio desse regime” — que, no MEI de valor fixo, é ínfimo.'],
  ['LC 214/2025, art. 41, §§ 2º e 3º', 'A opção pelo regime regular (que gera crédito ao cliente) é dos optantes pelo Simples Nacional; o MEI permanece sujeito às regras do seu regime (valor fixo).'],
])}
</div>`;
}

function htmlBloco4(escritorio) {
  return `<div class="mei-item" data-bloco="4">
  <h3 class="mei-item__t">O limite do MEI pode aumentar (ainda não é lei)</h3>
  <p>Está em tramitação na Câmara o <strong>PLP 108/2021</strong>, que propõe elevar o teto do MEI — hoje <strong>R$ 81 mil/ano</strong> — para algo entre <strong>R$ 130 mil e ~R$ 145 mil</strong>.</p>
  <p class="mei-acao"><span class="mei-k">Atenção</span>O projeto <strong>ainda não foi aprovado</strong> — votação esperada para o 2º semestre de 2026. Continue planejando com o limite atual; ${escritorio} avisa assim que houver definição.</p>
${legalHtml([
  ['Fonte — PLP 108/2021, Câmara dos Deputados', 'Projeto de Lei Complementar em regime de urgência que altera a LC 123/2006 para elevar o limite do MEI. Ainda em tramitação — não aprovado.'],
])}
</div>`;
}

const BLOCO_HTML = {
  1: htmlBloco1,
  2: htmlBloco2,
  3: htmlBloco3,
  4: htmlBloco4,
};

const ACCENT_FALLBACK = '#c6a23a';

function normalizarHexCor(valor) {
  const raw = String(valor || '').trim();
  if (/^#[0-9a-f]{6}$/i.test(raw)) return raw.toLowerCase();
  if (/^#[0-9a-f]{3}$/i.test(raw)) {
    return `#${raw.slice(1).split('').map((c) => `${c}${c}`).join('')}`.toLowerCase();
  }
  return '';
}

function corComAlpha(hex, alpha) {
  const cor = normalizarHexCor(hex) || ACCENT_FALLBACK;
  const r = parseInt(cor.slice(1, 3), 16);
  const g = parseInt(cor.slice(3, 5), 16);
  const b = parseInt(cor.slice(5, 7), 16);
  return `rgba(${r},${g},${b},${alpha})`;
}

/**
 * Paleta do corpo do comunicado. O tema já foi resolvido para o tenant atual
 * por `getPdfTheme(tenantSlug)`; aqui só validamos os valores antes de usá-los
 * no CSS. `highlightSafe` preserva a identidade sem deixar traço claro sumir
 * no papel. Tema ausente/inválido cai no dourado neutro do layout, nunca na
 * marca de outro escritório.
 */
function resolverPaletaComunicado(theme = {}) {
  const tema = theme || {};
  const accent = [
    tema.highlightSafe,
    tema.highlight,
    tema.gold,
    tema.titleSafe,
    tema.title,
    tema.navy,
  ].map(normalizarHexCor).find(Boolean) || ACCENT_FALLBACK;
  return {
    accent,
    tint: corComAlpha(accent, 0.065),
  };
}

/**
 * CSS dos blocos MEI.
 * Contorno/acentos = paleta da marca do tenant, já resolvida pelo mesmo
 * getPdfTheme usado no cabeçalho white-label.
 */
function cssComunicadoPdf(theme) {
  const { accent, tint } = resolverPaletaComunicado(theme);
  const ink = '#1b2733';
  const muted = '#5a6570';
  const soft = '#f6f7f9';
  const line = '#e6e8ec';
  return `
.rme-wrap{color:${ink};font-size:10.6px;line-height:1.55;-webkit-print-color-adjust:exact;print-color-adjust:exact}
.rme-wrap .rme-eyebrow{display:inline-block;font-size:8.4px;font-weight:700;letter-spacing:.18em;color:${accent};
  margin:0 0 7px;text-transform:uppercase}
.rme-wrap .title{font-size:22px;line-height:1.14;margin:0 0 6px;color:${ink};font-weight:800;letter-spacing:-.015em}
.rme-wrap .title em{font-style:normal;color:${ink}}
.rme-wrap .lead{font-size:11px;color:#48525e;margin:0 0 17px;max-width:640px}
.rme-wrap .rme-empresa{margin:0 0 18px}
.rme-wrap .rme-empresa .sec-h{display:flex;align-items:center;gap:9px;margin-bottom:9px}
.rme-wrap .rme-empresa .sec-h .bar{width:4px;height:15px;background:${accent};border-radius:2px}
.rme-wrap .rme-empresa .sec-h h2{font-size:11px;font-weight:800;letter-spacing:1.4px;color:${ink};text-transform:uppercase;margin:0}
.rme-ativ-row{margin:0 0 9px}
.rme-ativ-badge{display:inline-block;font-size:8.2px;font-weight:800;letter-spacing:.08em;text-transform:uppercase;
  padding:3px 10px;border-radius:20px;border:1px solid ${accent};color:${accent};background:#fff;white-space:nowrap}
.rme-wrap .rme-porque{font-size:10.6px;line-height:1.55;color:${ink};margin:0 0 13px;
  background:${tint};border-left:3px solid ${accent};border-radius:0 6px 6px 0;padding:9px 13px}
.rme-wrap .rme-porque strong{color:${ink}}
.rme-wrap .apres{background:${soft};border:1px solid ${line};border-radius:8px}
.rme-wrap .apres b{color:${ink}}
.rme-wrap .apres span{color:${muted}}
.rme-cnaes-list{display:flex;flex-direction:column;gap:4px;margin-top:2px}
.rme-cnae-row{display:flex;flex-wrap:wrap;align-items:baseline;gap:4px 6px;font-size:9.6px;line-height:1.35;color:${ink}}
.rme-cnae-cod{font-weight:800;color:${ink};font-variant-numeric:tabular-nums}
.rme-cnae-desc{color:${muted};font-weight:500}
.rme-cnae-pri{font-style:normal;font-size:8.4px;color:${muted};font-weight:600}
/* Linha que envolve o item = destaque da marca do tenant */
.rme-wrap .mei-items{counter-reset:mei}
.rme-wrap .mei-item{counter-increment:mei;border:1.5px solid ${accent}!important;border-radius:10px;
  padding:12px 14px 10px;margin:0 0 10px;background:#fff;break-inside:auto;page-break-inside:auto}
.rme-wrap .mei-item__t{font-size:12.5px;font-weight:800;color:${ink};margin:0 0 8px;line-height:1.35;
  display:flex;align-items:flex-start;gap:10px;break-after:avoid;page-break-after:avoid}
.rme-wrap .mei-item__t::before{content:counter(mei);flex:0 0 auto;width:20px;height:20px;border-radius:50%;
  background:${accent};color:#fff;font-size:10.5px;font-weight:800;display:flex;align-items:center;justify-content:center}
.rme-wrap .mei-item p{margin:0;font-size:10.5px;line-height:1.55;color:#2a3540}
.rme-wrap .mei-item strong{color:${ink};font-weight:700}
.rme-wrap .mei-acao{background:${tint};border-radius:7px;padding:8px 12px;margin:8px 0 0;
  break-inside:avoid;page-break-inside:avoid}
.rme-wrap .mei-k{display:inline-block;font-size:7.8px;font-weight:800;letter-spacing:.08em;text-transform:uppercase;
  color:${accent};margin-right:7px}
.rme-wrap .legal{background:${soft};border:none;border-left:3px solid ${accent};border-radius:0 6px 6px 0;
  padding:7px 10px;margin:7px 0 0;break-inside:avoid;page-break-inside:avoid}
.rme-wrap .legal-tag{display:block!important;font-size:7.8px!important;font-weight:700!important;letter-spacing:.06em!important;
  color:${accent}!important;text-transform:uppercase!important;margin:0 0 3px!important;padding:0!important;
  background:transparent!important;border:none!important;border-radius:0!important;text-align:left!important;width:auto!important}
.rme-wrap .legal p,.rme-wrap .legal .art{margin:0!important;font-size:9px!important;line-height:1.4!important;
  color:#33404c!important;font-style:italic}
.rme-wrap .date-band{background:${accent};color:#fff;border:none;padding:9px 14px;border-radius:7px;
  font-size:11px;font-weight:700;margin:14px 0 0;break-inside:avoid}
.rme-wrap .cta{font-size:10px;color:#48525e;margin-top:12px;padding-top:10px;border-top:1px solid ${line}}
.rme-wrap .cta strong{color:${ink}}
`;
}

function montarCorpo({
  atividade,
  razao,
  cnpjFmt,
  municipio,
  uf,
  nomeEscritorio,
  cnaes = [],
  temaHub = false,
  theme = null,
}) {
  const blocos = blocosParaAtividade(atividade);
  const escritorio = esc(nomeEscritorio || 'seu escritório contábil');
  const cab = cabecalhoPorAtividade(atividade, nomeEscritorio || 'seu escritório contábil');
  const blocosHtml = blocos.map((id) => BLOCO_HTML[id](escritorio)).join('\n');
  const mun = [municipio, uf].filter(Boolean).join('/');
  const razaoOk = String(razao || '').trim() || '—';
  const cnpjOk = String(cnpjFmt || '').trim() || '—';

  // Hub: CSS em Reforma.css (tokens). PDF: CSS espelhando comunicados-mei + marca.
  const style = temaHub ? '' : `<style>${cssComunicadoPdf(theme)}</style>`;

  return `${style}
<div class="rme-wrap" data-atividade="${esc(atividade)}" data-blocos="${blocos.join(',')}" data-tema="${temaHub ? 'hub' : 'pdf'}">
  <div class="rme-eyebrow">${esc(cab.eyebrow)}</div>
  <div class="title">${esc(cab.title)}</div>
  <p class="lead">${esc(cab.lead)}</p>

  <div class="rme-empresa">
    <div class="sec-h"><div class="bar"></div><h2>Sua empresa</h2></div>
    <div class="rme-ativ-row">${badgeAtividadeHtml(atividade)}</div>
    ${porqueAtividadeHtml(atividade, cnaes)}
    <div class="apres">
      <div class="wide"><span>Razão social</span><b>${esc(razaoOk)}</b></div>
      <div><span>CNPJ</span><b>${esc(cnpjOk)}</b></div>
      ${cnaesApresHtml(cnaes)}
      <div><span>Regime</span><b>MEI</b></div>
      ${mun ? `<div><span>Município</span><b>${esc(mun)}</b></div>` : ''}
    </div>
  </div>

  <div class="mei-items">${blocosHtml}</div>
  <div class="date-band">Estas regras passam a valer a partir de 1º de janeiro de 2027.</div>
  <div class="cta"><strong>Estamos organizando cada cliente com antecedência.</strong> Qualquer dúvida sobre o seu caso, fale com a gente — ${escritorio} cuida disso com você.</div>
</div>`;
}

async function montarDados(userId, empresaId) {
  const empresa = await empresasService.buscarPorId(empresaId, userId);
  if (!empresa) return null;
  const regime = String(empresa.regime_tributario || '').toLowerCase();
  const isMei = regime === 'mei' || regime.includes('microempreendedor');
  const emissao = await consultarEmissaoMei(empresaId);
  const atividade = detectarAtividadeMei(empresa, { emissao });
  const blocos = blocosParaAtividade(atividade);
  return {
    empresa,
    isMei,
    atividade,
    blocos,
    emissao,
    razao: empresa.razao_social || empresa.nome_fantasia || '',
    cnpj: empresa.cnpj || '',
    cnpjFmt: formatCnpj(empresa.cnpj),
    numeroPasta: empresa.numero_empresa != null ? empresa.numero_empresa : null,
    municipio: empresa.municipio || '',
    uf: empresa.uf || '',
    cnaes: listarCnaesMei(empresa),
  };
}

async function obterDados(userId, empresaId) {
  const d = await montarDados(userId, empresaId);
  if (!d) return null;
  return {
    empresaId: Number(empresaId),
    isMei: d.isMei,
    razao_social: d.razao,
    cnpj: d.cnpj,
    cnpj_formatado: d.cnpjFmt,
    numero_empresa: d.numeroPasta,
    atividade: d.atividade,
    blocos: d.blocos,
    regime_tributario: d.empresa.regime_tributario || null,
  };
}

async function gerarDocumentoHtml(userId, empresaId, tenantSlug, opts = {}) {
  const d = await montarDados(userId, empresaId);
  if (!d) return null;
  if (!d.isMei) {
    const err = new Error('Comunicado MEI disponível apenas para empresas MEI.');
    err.status = 422;
    err.code = 'nao_mei';
    throw err;
  }

  const theme = await docPdf.getPdfTheme(tenantSlug);
  const temaHub = !!(opts.temaHub || opts.semCabecalhoMarca);
  const corpo = montarCorpo({
    atividade: d.atividade,
    razao: d.razao,
    cnpjFmt: d.cnpjFmt,
    municipio: d.municipio,
    uf: d.uf,
    cnaes: d.cnaes,
    nomeEscritorio: theme.marca || theme.subtitulo || theme.nome,
    temaHub,
    theme,
  });

  let html;
  if (temaHub) {
    html = corpo;
  } else {
    const head = await docPdf.headerPageHtml('COMUNICADO', 'REFORMA TRIBUTÁRIA · MEI', tenantSlug);
    const css = await docPdf.cssDocumento(tenantSlug);
    html = `<!DOCTYPE html><html lang="pt-BR"><head><meta charset="UTF-8"><style>${css}</style></head><body>
<div class="page">${head}<div class="body">${corpo}</div></div></body></html>`;
  }

  return {
    html,
    atividade: d.atividade,
    blocos: d.blocos,
    razao_social: d.razao,
    cnpj: d.cnpjFmt,
    numero_empresa: d.numeroPasta,
  };
}

async function gerarDocumentoPdf(userId, empresaId, tenantSlug) {
  const rel = await gerarDocumentoHtml(userId, empresaId, tenantSlug, { temaHub: false });
  if (!rel) return null;
  const buffer = await docPdf.htmlToPdf(rel.html);
  const slugNome = String(rel.razao_social || 'mei')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-zA-Z0-9]+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 40)
    .toLowerCase() || 'mei';
  return {
    buffer,
    nomeArquivo: `reforma-mei-${slugNome}.pdf`,
    atividade: rel.atividade,
    blocos: rel.blocos,
  };
}

module.exports = {
  BLOCO_IDS,
  detectarAtividadeMei,
  documentoPorCnaeMei,
  cabecalhoPorAtividade,
  porqueAtividadeHtml,
  blocosParaAtividade,
  listarCnaesMei,
  resolverPaletaComunicado,
  cssComunicadoPdf,
  montarCorpo,
  obterDados,
  gerarDocumentoHtml,
  gerarDocumentoPdf,
  formatCnpj,
  formatCnaeCodigo,
};
