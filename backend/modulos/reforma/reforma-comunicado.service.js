/**
 * Comunicado Simples — opção pelo regime híbrido IBS/CBS (2027).
 * História: começo (empresa + tomadores) → meio (reforma, prazos, estratégias) → fim (lei + termo gov.br).
 * Texto-base do comunicado do Simples sobre o regime híbrido.
 * Motor separado: NÃO mistura com documento-v2 (análise) nem com reformamei.
 */
'use strict';

const empresasService = require('../../services/empresas.service');
const docPdf = require('../cps/escritorio-documento-pdf.service');
const { rotuloRegimeHumano } = require('./documento-v2/empresa-leve-v2');
const { carregarFaturamentoLeve } = require('./documento-v2/faturamento-leve-v2');
const { carregarTopTomadoresLeve } = require('./documento-v2/tomadores-leve-v2');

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

function slugArquivo(nome) {
  return String(nome || 'empresa')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-zA-Z0-9]+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 40)
    .toLowerCase() || 'empresa';
}

function fBRL2(n) {
  return (Number(n) || 0).toLocaleString('pt-BR', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
}

function ehPj(t) {
  const doc = String(t?.doc || '').replace(/\D/g, '');
  if (doc.length === 14) return true;
  return String(t?.docFmt || '').includes('/');
}

function ehPf(t) {
  const doc = String(t?.doc || '').replace(/\D/g, '');
  if (doc.length === 11) return true;
  return String(t?.docFmt || '').toUpperCase() === 'CPF';
}

/** Simples = híbrido. Presumido/Real = porta do Simples (débitos) + os dois modelos. */
function varianteDoRegime(raw) {
  const s = String(raw || '')
    .trim()
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '');
  if (s.includes('simples')) return 'simples';
  if (s.includes('presumido') || s.includes('real') || s.includes('lucro')) return 'presumido';
  return 'simples';
}

function ehPresumido(variante) {
  return variante === 'presumido';
}

function listaTomadores(top) {
  const venda = Array.isArray(top?.venda) ? top.venda : [];
  const servico = Array.isArray(top?.servico) ? top.servico : [];
  return [...venda, ...servico]
    .sort((a, b) => (Number(b.valor) || 0) - (Number(a.valor) || 0) || (Number(b.notas) || 0) - (Number(a.notas) || 0))
    .slice(0, 8);
}

function labelCreditoLinha(t) {
  if (pareceInstituicaoFinanceira(t)) return 'regime próprio — confirmar';
  if (t.credita) return 'pode querer crédito';
  if (t.statusCredito === 'incerto') return 'incerto — conferir';
  if (ehPf(t)) return 'não toma (pessoa física)';
  const motivo = String(t.motivoCredito || t.labelCredito || '').toLowerCase();
  if (/imune|governo|p[uú]blic|munic[ií]p|estado|uni[aã]o|autarquia/.test(motivo)) {
    return 'confirmar com o cliente';
  }
  return 'provavelmente não toma';
}

function pareceSaude(cnaeLabel) {
  const d = String(cnaeLabel || '').replace(/\D/g, '').slice(0, 2);
  return d === '86';
}

function pareceInstituicaoFinanceira(t) {
  const n = String(t?.nome || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '');
  return /\bbanco\b|financeira|\bcredito\b|seguradora|consorcio|cooperativa de credito/.test(n);
}

function cssComunicado() {
  return `
/* Uma folha contínua: o Chrome pagina o A4. Sem 3 .page forçados (virava folha em branco). */
.page.rcom-flow{min-height:0;page-break-after:auto;padding-bottom:14mm}
.rcom-wrap{color:var(--ink);font-size:10.4px;line-height:1.5}
.rcom-wrap .rcom-eyebrow{display:inline-block;font-size:8.6px;font-weight:700;letter-spacing:.16em;
  color:var(--title-safe,var(--navy));margin:0 0 6px;text-transform:uppercase}
.rcom-wrap h2{font-size:13.5px;color:var(--title-safe,var(--navy));margin:14px 0 6px;font-weight:800;
  break-after:avoid;page-break-after:avoid;break-inside:avoid}
.rcom-wrap h2 + *{break-before:avoid;page-break-before:avoid}
.rcom-wrap p{margin:0 0 7px;orphans:3;widows:3}
.rcom-wrap .accent{color:var(--title-safe,var(--navy));font-weight:700}
.rcom-legal{background:var(--soft);border-left:3px solid var(--surface,var(--navy));
  padding:8px 11px;margin:8px 0;break-inside:avoid;page-break-inside:avoid}
.rcom-legal .rcom-legal-tag{display:block;font-size:8px;font-weight:700;letter-spacing:.08em;
  color:var(--title-safe,var(--navy));text-transform:uppercase;margin:0 0 4px;padding:0;
  background:transparent;border:none;border-radius:0;text-align:left;width:auto}
.rcom-legal .quote{font-style:italic;color:#33404c;margin:0 0 4px}
.rcom-legal .note{font-size:8.6px;color:var(--muted);margin:0}
.rcom-wrap table{width:100%;border-collapse:collapse;margin:6px 0 4px;font-size:9.4px;
  break-inside:auto;page-break-inside:auto}
.rcom-wrap thead{display:table-header-group}
.rcom-wrap tr{break-inside:avoid;page-break-inside:avoid}
.rcom-wrap thead th{background:var(--surface,var(--navy));color:var(--on-surface,#fff);text-align:left;
  font-weight:600;padding:6px 9px;font-size:9px}
.rcom-wrap tbody td{padding:6px 9px;border-bottom:1px solid var(--line);vertical-align:top}
.rcom-wrap tbody tr:nth-child(even){background:var(--soft)}
.rcom-wrap td .d{color:var(--title-safe,var(--navy));font-weight:700;white-space:nowrap}
.rcom-wrap td.r{text-align:right;font-variant-numeric:tabular-nums;white-space:nowrap}
.rcom-callout{background:var(--soft);border-left:3px solid var(--highlight,var(--gold));
  border-radius:0 4px 4px 0;padding:8px 11px;margin:10px 0;break-inside:avoid;page-break-inside:avoid}
.rcom-callout .rcom-callout-tag{font-size:9.4px;font-weight:700;color:var(--title-safe,var(--navy));margin-bottom:2px}
.rcom-callout p{margin:0}
.rcom-callout.urgente{border-left-color:var(--surface,var(--navy));background:#f4f7fb}
.rcom-band{color:#fff;padding:8px 12px;border-radius:4px 4px 0 0;margin-top:6px;
  break-after:avoid;page-break-after:avoid}
.rcom-band.agg{background:#55606b}
.rcom-band.con{background:var(--surface,var(--navy))}
.rcom-band .eb{font-size:8px;font-weight:700;letter-spacing:.14em;opacity:.85;text-transform:uppercase}
.rcom-band .tt{font-size:13px;font-weight:800;margin-top:1px}
.rcom-body{border:1px solid var(--line);border-top:0;border-radius:0 0 4px 4px;padding:9px 12px}
.rcom-steps{list-style:none;margin:6px 0;padding:0;counter-reset:s}
.rcom-steps li{position:relative;padding-left:22px;margin:0 0 4px;break-inside:avoid;page-break-inside:avoid;orphans:2;widows:2}
.rcom-steps li::before{counter-increment:s;content:counter(s);position:absolute;left:0;top:0;
  width:15px;height:15px;border-radius:50%;background:var(--surface,var(--navy));color:#fff;
  font-size:8.2px;font-weight:700;display:flex;align-items:center;justify-content:center}
.rcom-mini{font-size:8px;font-weight:700;letter-spacing:.08em;color:var(--muted);text-transform:uppercase;margin:8px 0 3px;
  break-after:avoid;page-break-after:avoid}
.rcom-dot{margin:4px 0;padding-left:0;list-style:none}
.rcom-dot li{position:relative;padding-left:13px;margin-bottom:3px;break-inside:avoid;page-break-inside:avoid}
.rcom-dot li::before{content:"";position:absolute;left:2px;top:5px;width:4px;height:4px;border-radius:50%;
  background:var(--surface,var(--navy))}
.rcom-decision{border:1.5px dashed var(--surface,var(--navy));border-radius:6px;padding:11px 13px;margin:10px 0}
.rcom-decision .dt{font-size:12px;font-weight:800;color:var(--title-safe,var(--navy));margin-bottom:8px;
  break-after:avoid;page-break-after:avoid}
.rcom-decision .cols{display:flex;gap:14px;break-inside:avoid;page-break-inside:avoid}
.rcom-decision .opt{flex:1;font-size:9.4px}
.rcom-box{display:inline-block;width:11px;height:11px;border:1.4px solid var(--ink);vertical-align:-1px;
  margin-right:5px;border-radius:2px}
.rcom-sign{display:flex;gap:14px;margin-top:16px;break-inside:avoid;page-break-inside:avoid}
.rcom-sign div{flex:1;border-top:1px solid #b9c2cc;padding-top:3px;font-size:8.4px;color:var(--muted);text-align:center}
.rcom-foot-note{font-size:8.6px;color:var(--muted);margin:5px 0 0}
.rcom-empresa{margin:0 0 12px;break-inside:avoid;page-break-inside:avoid}
.rcom-cred{font-weight:700;color:var(--title-safe,var(--navy))}
.rcom-gov{background:var(--soft);border:1px solid var(--line);border-radius:6px;padding:8px 11px;margin:8px 0 0;
  break-inside:avoid;page-break-inside:avoid}
.rcom-gov strong{color:var(--title-safe,var(--navy))}
`;
}

function legalHtml(tag, quote, note) {
  return `<div class="rcom-legal">
    <div class="rcom-legal-tag">${esc(tag)}</div>
    <p class="quote">${quote}</p>
    ${note ? `<p class="note">${note}</p>` : ''}
  </div>`;
}

function valorTomador(t) {
  return Number(t?.valor) || 0;
}

function textoUrgenciaTomadores(top, list, variante = 'simples') {
  const venda = Array.isArray(top?.venda) ? top.venda : [];
  const servico = Array.isArray(top?.servico) ? top.servico : [];
  const pjs = list.filter(ehPj);
  const pjsCredito = pjs.filter((t) => t.credita || t.statusCredito === 'incerto');
  const tot = list.reduce((s, t) => s + valorTomador(t), 0);
  const vPj = pjs.reduce((s, t) => s + valorTomador(t), 0);
  const maiorPartePf = list.length > 0 && (tot <= 0 ? pjs.length === 0 : vPj <= tot / 2);
  const lp = ehPresumido(variante);

  let atividade = 'vende ou presta serviço';
  if (servico.length && !venda.length) atividade = 'presta serviço';
  else if (venda.length && !servico.length) atividade = 'vende';
  else if (venda.length && servico.length) atividade = 'vende e presta serviço';

  if (!list.length) {
    return {
      tag: 'Confira com seus clientes PJ',
      html: lp
        ? `Não identificamos tomadores nas notas deste período. No Lucro Presumido a empresa estará no <strong>regime regular</strong> do IBS e da CBS, permitindo ao cliente sujeito ao regime regular aproveitar os <strong>créditos admitidos pela legislação</strong>. No Simples unificado, o crédito do cliente fica <strong>limitado ao IBS e à CBS devidos por meio do Simples</strong>. Confirme com os principais clientes.`
        : `Não identificamos tomadores nas notas deste período. Se você <strong>${atividade} para empresas (CNPJ)</strong>, fale com os principais clientes <strong>com urgência</strong>: pergunte se eles vão querer <strong>crédito de IBS/CBS</strong> a partir de 2027. A resposta deles pesa na escolha entre as duas estratégias.`,
    };
  }
  if (maiorPartePf) {
    const comPj = pjs.length
      ? ` Confirme só com os <strong>clientes PJ da lista</strong> se vão querer crédito em 2027.`
      : ` Ainda assim, se houver algum cliente PJ relevante fora desta lista, confirme com ele.`;
    return {
      tag: 'Carteira majoritariamente pessoa física',
      html: lp
        ? `Pelas notas, a <strong>maior parte dos seus maiores clientes é pessoa física</strong> — quem compra no varejo <strong>não aproveita crédito</strong>. Ir ao Simples unificado ou ao híbrido tende a ter <strong>pouco efeito</strong> nesse perfil.${comPj}`
        : `Pelas notas, a <strong>maior parte dos seus maiores clientes é pessoa física</strong> — quem compra no varejo <strong>não aproveita crédito</strong> de IBS/CBS. O híbrido tende a ter <strong>pouco efeito</strong> nesse perfil.${comPj}`,
    };
  }
  const pjsFin = pjs.filter(pareceInstituicaoFinanceira);
  if (lp && pjsFin.length) {
    return {
      tag: 'Ação urgente — fale com seus clientes',
      html: `Parte dos seus clientes são <strong>instituições financeiras</strong>, sujeitas a regime próprio de IBS/CBS. Confirme com cada uma se e como aproveitam o IBS/CBS da sua nota. No Lucro Presumido a empresa estará no <strong>regime regular</strong>; no Simples unificado o crédito do cliente fica <strong>limitado ao IBS e à CBS devidos por meio do Simples</strong>.`,
    };
  }
  if (pjsCredito.length) {
    return {
      tag: 'Ação urgente — fale com os clientes PJ da lista',
      html: lp
        ? `Na lista abaixo há <strong>cliente PJ</strong>. No Lucro Presumido a empresa estará no <strong>regime regular</strong> do IBS e da CBS, permitindo ao cliente sujeito ao regime regular aproveitar os <strong>créditos admitidos pela legislação</strong>. <strong>Verifique com eles</strong> se vão querer esse crédito em 2027: no Simples unificado, o crédito fica <strong>limitado ao IBS e à CBS devidos por meio do Simples</strong>.`
        : `Na lista abaixo há <strong>cliente PJ</strong>. <strong>Verifique com eles</strong> se vão querer <strong>crédito de IBS/CBS</strong> nas compras que fazem de você. No unificado, o crédito do cliente PJ fica <strong>limitado ao IBS e à CBS devidos no Simples</strong>. Se quiserem o crédito do regime regular, o híbrido pode ser o que eles passam a exigir.`,
    };
  }
  return {
    tag: 'Clientes PJ nesta carteira',
    html: lp
      ? `Na lista abaixo há <strong>cliente PJ</strong>. Confirme com eles o tratamento de IBS/CBS — isso pesa se a ideia for ir ao Simples.`
      : `Na lista abaixo há <strong>cliente PJ</strong>. Confirme com eles o tratamento de IBS/CBS — a regra muda em 2027 e o cliente grande é quem puxa a decisão.`,
  };
}

function montarTomadoresHtml(top, variante = 'simples') {
  const list = listaTomadores(top);
  const urg = textoUrgenciaTomadores(top, list, variante);
  let tabela = '';
  if (list.length) {
    const rows = list.map((t, i) => {
      const fam = t.familia === 'venda' ? 'Mercadoria' : 'Serviço';
      return `<tr>
        <td>${i + 1}</td>
        <td>${esc(t.nome || 'Cliente sem nome')}</td>
        <td>${esc(t.docFmt || '—')}</td>
        <td>${esc(fam)}</td>
        <td class="r">${fBRL2(t.valor)}</td>
        <td class="r">${t.notas || 0}</td>
        <td><span class="rcom-cred">${esc(labelCreditoLinha(t))}</span></td>
      </tr>`;
    }).join('');
    tabela = `<table>
      <thead><tr>
        <th style="width:6%">#</th><th>Cliente</th><th style="width:18%">CNPJ / doc</th>
        <th style="width:12%">Tipo</th><th class="r" style="width:14%">Valor</th>
        <th class="r" style="width:8%">Notas</th><th>Crédito?</th>
      </tr></thead>
      <tbody>${rows}</tbody>
    </table>
    <p class="rcom-foot-note">Lista pelos maiores valores na janela do RBT12 (até 8). “Pode querer crédito” é leitura do tipo de cliente — <strong>só o próprio cliente confirma</strong>.</p>`;
  }

  return `<h2>Seus principais clientes</h2>
  <div class="rcom-callout urgente">
    <div class="rcom-callout-tag">${esc(urg.tag)}</div>
    <p>${urg.html}</p>
  </div>
  ${tabela}`;
}

/** Começo: título, empresa, tomadores. */
function montarCorpo({ razao, cnpjFmt, regimeLabel, municipio, uf, cnaeLabel, topTomadores, variante = 'simples' }) {
  const razaoOk = esc(String(razao || '').trim() || '—');
  const cnpjOk = esc(String(cnpjFmt || '').trim() || '—');
  const regimeOk = esc(String(regimeLabel || '').trim() || '—');
  const mun = [municipio, uf].filter(Boolean).join('/');
  const cnae = String(cnaeLabel || '').trim();
  const lp = ehPresumido(variante);
  const eyebrow = lp ? 'Lucro Presumido · IBS/CBS 2027' : 'Simples Nacional · IBS/CBS 2027';
  const titulo = lp
    ? 'Ficar no Lucro Presumido ou ir ao Simples'
    : 'Duas estratégias de opção pelo regime híbrido';
  const lead = lp
    ? 'Este comunicado é para você decidir se permanece no Lucro Presumido em 2027 ou se pede o Simples — e, se pedir, qual dos dois modelos de IBS/CBS segue. Ir ao Simples exige receita bruta anual de até R$ 4,8 milhões (LC 123, art. 3º, II), ausência das vedações do art. 3º, § 4º, e débitos regularizados (art. 17, V).'
    : 'Este comunicado é para você decidir, com calma e com os seus clientes na mesa, se a empresa entra no regime regular de IBS/CBS em 2027 — ou se espera.';

  return `<div class="rcom-wrap">
  <div class="rcom-eyebrow">${eyebrow}</div>
  <div class="title">${titulo}</div>
  <p class="lead">${lead}</p>

  <h2>Sua empresa</h2>
  <div class="rcom-empresa">
    <div class="apres">
      <div class="wide"><span>Razão social</span><b>${razaoOk}</b></div>
      <div><span>CNPJ</span><b>${cnpjOk}</b></div>
      <div><span>Regime</span><b>${regimeOk}</b></div>
      ${cnae ? `<div class="wide"><span>Atividade</span><b>${esc(cnae)}</b></div>` : ''}
      ${mun ? `<div><span>Município</span><b>${esc(mun)}</b></div>` : ''}
    </div>
  </div>

  ${montarTomadoresHtml(topTomadores, variante)}
</div>`;
}

/** Meio: história da reforma, prazos, as duas estratégias. */
function montarPagina2(variante = 'simples', opts = {}) {
  if (ehPresumido(variante)) return montarPagina2Presumido();
  const saude = pareceSaude(opts.cnaeLabel);
  const aliqSaude = saude
    ? ' Para serviços de saúde há <strong>redução de 60%</strong> (LC 214, arts. 128 e 130) — o híbrido leva essa redução (art. 41).'
    : '';
  return `<div class="rcom-wrap">
  <h2>O que muda na Reforma</h2>
  <p>A partir de 2027, <strong>PIS e Cofins serão substituídos pela CBS</strong>. O IBS inicia sua transição, enquanto <strong>ICMS e ISS permanecem vigentes</strong> durante o período de transição. IRPJ, CSLL e CPP <strong>continuam no DAS</strong> — a reforma não mexe em renda nem em folha.</p>
  <p>A empresa do Simples possui dois caminhos para o IBS e a CBS em 2027:</p>
  <ul class="rcom-dot">
    <li><strong>Simples unificado</strong> (como hoje) — IBS e CBS entram no DAS. O crédito do cliente PJ fica <strong>limitado ao IBS e à CBS devidos no Simples</strong>, observadas as regras legais; e você <strong>não se credita</strong> das suas compras.</li>
    <li><strong>Híbrido</strong> (regime regular de IBS/CBS “por fora”) — você permanece no Simples para o resto e recolhe IBS/CBS em separado, para o cliente sujeito ao regime regular aproveitar os créditos admitidos pela legislação.</li>
  </ul>
  <p><span class="accent">Alíquota de referência IBS+CBS: ~26,5%</span> — referência ainda <strong>não fixada pelo Senado</strong> (estimativa SERTMF/Fazenda, 2024: ~17,7% IBS + ~8,8% CBS). Não é a carga de 2027.${aliqSaude}</p>

  <h2>Os prazos que mandam na decisão</h2>
  <table>
    <thead><tr><th style="width:34%">Marco</th><th style="width:20%">Data</th><th>O que significa</th></tr></thead>
    <tbody>
      <tr><td>Janela de opção pelo híbrido</td><td><span class="d">01–30/09/2026</span></td><td>Único período para optar com efeito em jan–jun/2027</td></tr>
      <tr><td>Fixação da alíquota — regra geral</td><td><span class="d">até 31/10/2026</span></td><td>Senado publica a alíquota de referência por Resolução</td></tr>
      <tr><td>Fixação da alíquota — 1ª vez (CBS 2027)</td><td><span class="d">até 15/12/2026</span></td><td>Prazos do art. 349 prorrogados em 45 dias (art. 353, § 2º)</td></tr>
      <tr><td>Cancelamento da opção</td><td><span class="d">até 30/11/2026</span></td><td>Último dia de novembro — última chance de desistir para jan–jun/2027</td></tr>
      <tr><td>2ª janela (semestral)</td><td><span class="d">março/2027</span></td><td>Opção para o 2º semestre (jul–dez/2027)</td></tr>
    </tbody>
  </table>

  <div class="rcom-callout">
    <div class="rcom-callout-tag">O nó de calendário</div>
    <p>O cancelamento fecha em <strong>30/11</strong>; a 1ª fixação da CBS 2027 pode ir até <strong>15/12</strong> (art. 353, § 2º). Se o Senado passar de <strong>22/12</strong> sem publicar, valem as alíquotas calculadas pelo <strong>TCU</strong> até a Resolução (art. 349, § 2º). Por isso existem duas posturas — nenhuma é “a certa” no papel: depende da sua carteira e do que seus clientes PJ responderem.</p>
  </div>

  <h2>Estratégia 1 — Agressiva (entrar agora)</h2>
  <div class="rcom-band agg">
    <div class="eb">Estratégia agressiva</div>
    <div class="tt">Optar pelo híbrido em setembro/2026</div>
  </div>
  <div class="rcom-body">
    <p><strong>Aposta:</strong> o governo publica a alíquota em <strong>outubro</strong>; se vier alta demais, <strong>desistimos até ~30/11</strong>.</p>
    <ol class="rcom-steps">
      <li><strong>Set/2026</strong> — formalizar a opção no Portal do Simples.</li>
      <li><strong>Out–Nov/2026</strong> — monitorar a alíquota no Senado.</li>
      <li><strong>Até ~30/11/2026</strong> — se inviabilizar, <strong>cancelar</strong> (volta ao unificado, sem prejuízo).</li>
      <li><strong>Não cancelando</strong> — a opção vale jan–jun/2027; nova decisão em março/2027.</li>
    </ol>
    <div class="rcom-mini">Riscos a declarar</div>
    <ul class="rcom-dot">
      <li><strong>Calendário:</strong> a 1ª fixação pode ir até <strong>15/12/2026</strong>; se o Senado passar de 22/12, valem as alíquotas do TCU até a Resolução.</li>
      <li><strong>Trava de crédito (art. 41, § 5º):</strong> se em 2027 a empresa <strong>receber ressarcimento</strong> de créditos, fica impedida de voltar ao unificado naquele ano e no seguinte.</li>
      <li><strong>Pouco efeito</strong> se a receita for para consumidor final — crédito não se transfere para PF.</li>
    </ul>
  </div>

  <h2>Estratégia 2 — Conservadora (aguardar)</h2>
  <div class="rcom-band con">
    <div class="eb">Estratégia conservadora</div>
    <div class="tt">Aguardar e reavaliar em março/2027</div>
  </div>
  <div class="rcom-body">
    <p><strong>Movimento: não</strong> optar em setembro. Segue no Simples unificado e reavalia na <strong>janela de março/2027</strong> para o 2º semestre — já com alíquota publicada e o sistema rodando.</p>
    <ol class="rcom-steps">
      <li><strong>Set–Nov/2026</strong> — nenhuma ação no Portal.</li>
      <li><strong>Dez/2026</strong> — alíquota conhecida.</li>
      <li><strong>Jan–Fev/2027</strong> — observar os primeiros meses de CBS.</li>
      <li><strong>Março/2027</strong> — se fizer sentido, optar para jul–dez/2027.</li>
    </ol>
    <ul class="rcom-dot">
      <li>Decide com o <strong>número na mão</strong> e o sistema testado.</li>
      <li>Zero exposição ao risco de a alíquota sair depois da desistência.</li>
      <li><strong>Custo de oportunidade:</strong> se o híbrido for vantajoso já no 1º semestre, perde-se jan–jun/2027.</li>
    </ul>
  </div>

  <p><strong>A Agressiva</strong> tende a caber quando há sinal de alíquota em outubro <strong>e</strong> volume relevante para quem aproveita crédito — e a empresa está ciente da trava do art. 41, § 5º. <strong>A Conservadora</strong>, quando a receita é para consumidor final ou a empresa prefere decidir com a alíquota já publicada. <strong>Este documento não escolhe por você.</strong></p>
</div>`;
}

/** Meio LP: reforma no Presumido → porta do Simples (débitos) → os dois modelos. */
function montarPagina2Presumido() {
  return `<div class="rcom-wrap">
  <h2>O que muda na Reforma no Lucro Presumido</h2>
  <p>Você já está no <strong>regime regular</strong>. Em 2027, <strong>PIS e Cofins serão substituídos pela CBS</strong>. O IBS inicia sua transição, enquanto <strong>ICMS e ISS permanecem vigentes</strong> durante o período de transição. IRPJ e CSLL <strong>continuam</strong> — a reforma não mexe em renda.</p>
  <p>No Lucro Presumido, a empresa estará no regime regular do IBS e da CBS, permitindo ao cliente sujeito ao regime regular aproveitar os <strong>créditos admitidos pela legislação</strong>. No Simples unificado, o crédito do cliente fica <strong>limitado ao IBS e à CBS devidos por meio do Simples</strong>.</p>
  <p>A lei prevê <strong>split payment</strong>, com implantação <strong>gradual</strong> — não se deve presumir recolhimento automático em todas as operações desde 1º/01/2027.</p>
  <p><span class="accent">Alíquota de referência IBS+CBS: ~26,5%</span> — referência ainda <strong>não fixada pelo Senado</strong>. Não é a carga de 2027 (em 2027 a CBS entra e o IBS começa em 0,1%; ICMS/ISS seguem na transição).</p>

  <h2>Se quiser ir ao Simples: teto de receita e débitos</h2>
  <p>Ir ao Simples exige receita bruta anual de até <strong>R$ 4,8 milhões</strong> (LC 123, art. 3º, II), ausência das vedações do art. 3º, § 4º, e débitos regularizados (art. 17, V). Sem caber no teto, a Estratégia 1 não existe — a empresa permanece no Presumido.</p>
  <p>A lei também trava a porta por débito. <strong>Não entra</strong> no Simples a empresa que possua débito com o INSS ou com as Fazendas Públicas Federal, Estadual ou Municipal <strong>cuja exigibilidade não esteja suspensa</strong>.</p>
  <ul class="rcom-dot">
    <li><strong>Pagar à vista</strong> ou <strong>parcelar</strong> — parcelamento em dia suspende a exigibilidade (CTN, art. 151, VI). Atraso no parcelamento reabre o débito.</li>
    <li>Não é só imposto federal: <strong>Estado</strong> (ICMS) e <strong>Município</strong> (ISS) também. Dívida de outro tributo inscrita (IPTU, IPVA, multa) pode barrar.</li>
    <li>Cadastro fiscal <strong>regular</strong> (federal; estadual se houver ICMS; municipal).</li>
    <li>A janela para <strong>2027 não é mais janeiro</strong>: opção de <strong>01 a 30/09/2026</strong>, efeito em 01/01/2027. Dá para <strong>cancelar até ~30/11/2026</strong>.</li>
    <li>Se a opção for <strong>indeferida por pendência</strong>, há <strong>30 dias</strong> para regularizar — regularizando, o indeferimento cai e a opção é deferida.</li>
  </ul>
  <div class="rcom-callout urgente">
    <div class="rcom-callout-tag">Acerto de débitos antes de setembro</div>
    <p>Sem débito quitado ou parcelado em dia, a opção pelo Simples <strong>não passa</strong>. Resolva União, Estado e Município <strong>antes</strong> da janela — não deixe para o dia 30/09.</p>
  </div>

  <h2>Os prazos (entrada no Simples e os dois modelos)</h2>
  <table>
    <thead><tr><th style="width:34%">Marco</th><th style="width:20%">Data</th><th>O que significa</th></tr></thead>
    <tbody>
      <tr><td>Opção pelo Simples (quem está fora)</td><td><span class="d">01–30/09/2026</span></td><td>Entra em 01/01/2027 — mesma janela do híbrido</td></tr>
      <tr><td>Opção pelo híbrido (já no Simples ou optando junto)</td><td><span class="d">01–30/09/2026</span></td><td>IBS/CBS por fora; efeito jan–jun/2027</td></tr>
      <tr><td>Fixação da alíquota — regra geral</td><td><span class="d">até 31/10/2026</span></td><td>Senado publica a alíquota de referência por Resolução</td></tr>
      <tr><td>Fixação da alíquota — 1ª vez (CBS 2027)</td><td><span class="d">até 15/12/2026</span></td><td>Prazos do art. 349 prorrogados em 45 dias (art. 353, § 2º)</td></tr>
      <tr><td>Cancelamento (Simples e/ou híbrido)</td><td><span class="d">até 30/11/2026</span></td><td>Último dia de novembro — volta ao Presumido se cancelar a entrada</td></tr>
      <tr><td>2ª janela do híbrido</td><td><span class="d">março/2027</span></td><td>Só para quem já estiver no Simples; efeito jul–dez/2027</td></tr>
    </tbody>
  </table>

  <div class="rcom-callout">
    <div class="rcom-callout-tag">O nó de calendário</div>
    <p>O cancelamento fecha em <strong>30/11</strong>; a 1ª fixação da CBS 2027 pode ir até <strong>15/12</strong> (art. 353, § 2º). Se o Senado passar de <strong>22/12</strong> sem publicar, valem as alíquotas do <strong>TCU</strong> (art. 349, § 2º). Permanecer no Presumido <strong>não</strong> depende dessa janela. Ir ao Simples, sim.</p>
  </div>

  <h2>Estratégia 1 — Agressiva (ir ao Simples agora + híbrido)</h2>
  <div class="rcom-band agg">
    <div class="eb">Estratégia agressiva</div>
    <div class="tt">Optar pelo Simples e pelo híbrido em setembro/2026</div>
  </div>
  <div class="rcom-body">
    <p><strong>Condição:</strong> débitos regularizados para o deferimento da opção, observado o prazo previsto na regulamentação. <strong>Aposta:</strong> o governo publica a alíquota em <strong>outubro</strong>; se vier alta demais, <strong>cancelamos até ~30/11</strong> e você permanece no Presumido.</p>
    <ol class="rcom-steps">
      <li><strong>Preferencialmente até set/2026</strong> — quitar ou parcelar eventuais débitos (União, Estado, Município, INSS).</li>
      <li><strong>Set/2026</strong> — formalizar a opção pelo Simples <strong>e</strong> pelo híbrido no Portal.</li>
      <li><strong>Out–Nov/2026</strong> — monitorar a alíquota no Senado.</li>
      <li><strong>Até ~30/11/2026</strong> — se inviabilizar, <strong>cancelar</strong> (volta ao Presumido, sem prejuízo da opção).</li>
    </ol>
    <div class="rcom-mini">Riscos a declarar</div>
    <ul class="rcom-dot">
      <li><strong>Débito:</strong> pendência descoberta na análise <strong>indefere</strong> a opção; o prazo de 30 dias para regularizar é curto.</li>
      <li><strong>Calendário:</strong> a 1ª fixação pode ir até <strong>15/12/2026</strong>; se o Senado passar de 22/12, valem as alíquotas do TCU até a Resolução.</li>
      <li><strong>Trava de crédito (art. 41, § 5º):</strong> se em 2027 a empresa <strong>receber ressarcimento</strong> de créditos, fica impedida de voltar ao unificado naquele ano e no seguinte.</li>
    </ul>
  </div>

  <h2>Estratégia 2 — Conservadora (permanecer ou Simples unificado)</h2>
  <div class="rcom-band con">
    <div class="eb">Estratégia conservadora</div>
    <div class="tt">Ficar no Presumido — ou entrar no Simples sem híbrido</div>
  </div>
  <div class="rcom-body">
    <p><strong>Movimento:</strong> <strong>não</strong> pedir o Simples agora, <strong>ou</strong> pedir o Simples unificado (IBS/CBS no DAS) e só olhar o híbrido em <strong>março/2027</strong>. No Presumido a empresa permanece no <strong>regime regular</strong>.</p>
    <ol class="rcom-steps">
      <li><strong>Set–Nov/2026</strong> — nenhuma opção, ou só o Simples unificado (débitos em dia se for entrar).</li>
      <li><strong>Dez/2026</strong> — alíquota conhecida.</li>
      <li><strong>Jan–Fev/2027</strong> — observar os primeiros meses de CBS (no Presumido você já está no regular).</li>
      <li><strong>Março/2027</strong> — se tiver ido ao Simples, aí sim avaliar o híbrido para jul–dez/2027.</li>
    </ol>
    <ul class="rcom-dot">
      <li>Decide com o <strong>número na mão</strong> e o sistema rodando.</li>
      <li>Zero exposição ao risco de a alíquota sair depois da desistência.</li>
      <li><strong>Se entrar no Simples unificado:</strong> o crédito do cliente fica <strong>limitado ao IBS e à CBS devidos por meio do Simples</strong> — confirme com ele antes.</li>
    </ul>
  </div>

  <p><strong>A Agressiva</strong> tende a caber quando os débitos estão limpos, há sinal de alíquota em outubro <strong>e</strong> o cliente PJ exige o crédito do regime regular — e a empresa está ciente da trava do art. 41, § 5º. <strong>A Conservadora</strong>, quando a receita é para consumidor final, quando há débito ainda em acerto, ou quando a empresa prefere permanecer no Presumido. <strong>Este documento não escolhe por você.</strong></p>
</div>`;
}

/** Fim: bases legais + termo de ciência (assinatura gov.br). */
function montarPagina3({ nomeEscritorio, razao, variante = 'simples' }) {
  if (ehPresumido(variante)) return montarPagina3Presumido({ nomeEscritorio, razao });
  const marca = esc(nomeEscritorio || 'seu escritório contábil');
  const razaoOk = esc(String(razao || '').trim() || 'a empresa');
  return `<div class="rcom-wrap">
  <h2>Base legal</h2>
  <p>Os trechos abaixo são o fundamento do que foi dito. Não substituem a leitura da lei; amparam a decisão.</p>

  ${legalHtml(
    '▷ LC 214/2025, art. 41, § 3º — o híbrido',
    '“Os optantes pelo Simples Nacional poderão exercer a opção de apurar e recolher o IBS e a CBS pelo regime regular, hipótese na qual o IBS e a CBS serão apurados e recolhidos conforme o disposto nesta Lei Complementar.”',
    'A empresa permanece no Simples para os demais tributos e apura IBS/CBS pela não cumulatividade (débito e crédito).',
  )}
  ${legalHtml(
    '▷ Res. CGSN nº 186/2026, art. 2º, caput — janela de setembro',
    '“Para o período de janeiro a junho de 2027, a opção por apurar e recolher o IBS e a CBS […] deverá ser exercida no Portal do Simples Nacional no período do dia 01 de setembro de 2026 ao dia 30 de setembro de 2026 […], produzindo efeitos a partir de 1º de janeiro de 2027.”',
  )}
  ${legalHtml(
    '▷ Res. CGSN nº 186/2026, art. 2º, parágrafo único — cancelamento',
    '“A opção de que trata o caput poderá ser cancelada pelo solicitante em caráter irretratável até o último dia do mês de novembro de 2026.”',
  )}
  ${legalHtml(
    '▷ LC 214/2025, art. 41, § 5º — trava de crédito',
    '“É vedado ao contribuinte do Simples Nacional ou ao contribuinte que venha a fazer a opção por esse regime retirar-se do regime regular do IBS e da CBS caso tenha recebido ressarcimento de créditos desses tributos no ano-calendário corrente ou anterior, nos termos do art. 39 desta Lei Complementar.”',
    'Gatilho = ressarcimento (art. 39). O § 6º estende a regra às demais opções facultativas pelo regime regular.',
  )}
  ${legalHtml(
    '▷ LC 214/2025, arts. 349 e 353, § 2º — alíquota e o calendário',
    'Compete ao <strong>Senado</strong> fixar, por Resolução, as alíquotas de referência da CBS (2027–2033) e do IBS (2029–2033), a partir de cálculo do <strong>TCU</strong> (envio até 15/09; fixação até 31/10). Na 1ª fixação, os prazos do art. 349 são prorrogados em 45 dias (<strong>art. 353, § 2º</strong>) — publicação até <strong>15/12/2026</strong>.',
    'Se a fixação passar de <strong>22/12</strong>, valem as alíquotas calculadas pelo TCU até a Resolução (art. 349, § 2º).',
  )}
  ${legalHtml(
    '▷ LC 214/2025, art. 475, § 11 — avaliação quinquenal (26,5%)',
    'Se a soma das alíquotas de referência do IBS e da CBS, <strong>estimadas para 2033</strong>, <strong>exceder 26,5%</strong>, o Poder Executivo da União, após consulta ao Comitê Gestor do IBS, <strong>proporá ao Congresso</strong> medidas para reduzir a patamar igual ou inferior a esse percentual.',
    'Não é teto da alíquota de 2027. É gatilho de revisão futura (avaliação quinquenal).',
  )}

  <div class="rcom-decision">
    <div class="dt">Termo de ciência e decisão</div>
    <p>Eu, representante legal de <strong>${razaoOk}</strong>, declaro que fui informado(a) por ${marca} sobre:</p>
    <ul class="rcom-dot">
      <li>a opção do Simples pelo regime regular de IBS/CBS (híbrido) a partir de 2027;</li>
      <li>os prazos de <strong>setembro</strong> e <strong>novembro de 2026</strong>, inclusive o risco de a alíquota sair depois do cancelamento;</li>
      <li>a trava de crédito do art. 41, § 5º, se houver ressarcimento;</li>
      <li>a necessidade de <strong>confirmar com meus principais clientes PJ</strong> se eles vão querer crédito.</li>
    </ul>
    <p style="margin-top:8px">Diante disso, escolho:</p>
    <div class="cols">
      <div class="opt"><span class="rcom-box"></span><strong>Estratégia 1 — Agressiva</strong> · optar em set/2026 e, se preciso, cancelar até ~30/11</div>
      <div class="opt"><span class="rcom-box"></span><strong>Estratégia 2 — Conservadora</strong> · não optar agora; reavaliar em março/2027</div>
    </div>
    <div class="rcom-gov">
      <p><strong>Assinatura pelo gov.br.</strong> Este termo deve ser assinado pelo representante legal com <strong>conta gov.br nível prata ou ouro</strong> (assinatura eletrônica avançada — Lei 14.063/2020), em <strong>assinatura.iti.gov.br</strong> ou pelo app gov.br. Devolva o PDF assinado a ${marca}.</p>
    </div>
    <div class="rcom-sign">
      <div>Representante legal · nome · CPF · data</div>
      <div>Contador responsável · CRC</div>
    </div>
  </div>

  <p class="rcom-foot-note">As alíquotas de referência ainda <strong>não foram fixadas pelo Senado</strong>. O percentual de 26,5% é uma estimativa para 2033 e não representa a carga de 2027. A decisão é sua, com o acompanhamento de ${marca}.</p>
</div>`;
}

function montarPagina3Presumido({ nomeEscritorio, razao }) {
  const marca = esc(nomeEscritorio || 'seu escritório contábil');
  const razaoOk = esc(String(razao || '').trim() || 'a empresa');
  return `<div class="rcom-wrap">
  <h2>Base legal</h2>
  <p>Os trechos abaixo são o fundamento do que foi dito. Não substituem a leitura da lei; amparam a decisão.</p>

  ${legalHtml(
    '▷ LC 123/2006, art. 17, V — débito trava a porta',
    '“Não poderão recolher os impostos e contribuições na forma do Simples Nacional a microempresa ou empresa de pequeno porte: […] V - que possua débito com o Instituto Nacional do Seguro Social - INSS, ou com as Fazendas Públicas Federal, Estadual ou Municipal, cuja exigibilidade não esteja suspensa;”',
    'A Receita confirma: regularize União, Estados, DF e Municípios no período da opção (Perguntas e Respostas do Simples, item 2.12). Dívida de outro tributo inscrita (IPTU, IPVA, multa) também pode barrar.',
  )}
  ${legalHtml(
    '▷ CTN, art. 151, VI — parcelamento suspende',
    '“Suspendem a exigibilidade do crédito tributário: […] VI – o parcelamento.”',
    'Parcelamento em dia = débito com exigibilidade suspensa = a vedação do art. 17, V não se aplica. Atraso ou rescisão reabre o débito.',
  )}
  ${legalHtml(
    '▷ LC 123/2006, art. 17, XVI — cadastro regular',
    'Não poderá recolher na forma do Simples quem estiver “com ausência de inscrição ou com irregularidade em cadastro fiscal federal, municipal ou estadual, quando exigível.”',
  )}
  ${legalHtml(
    '▷ LC 123/2006, art. 16, § 2º (redação LC 214/2025) — opção em setembro',
    '“A opção de que trata o caput deste artigo deverá ser realizada no mês de setembro, até o seu último dia útil, produzindo efeitos a partir do primeiro dia do ano-calendário seguinte ao da opção […].”',
    'Para 2027 a janela deixou de ser janeiro.',
  )}
  ${legalHtml(
    '▷ Res. CGSN nº 186/2026, art. 1º — janela 2027 e 30 dias para acertar débito',
    '“Para o ano-calendário 2027, a opção pelo […] Simples Nacional […] deverá ser exercida no período do dia 01 de setembro de 2026 ao dia 30 de setembro de 2026 e produzirá efeitos a partir de 1º de janeiro de 2027.”',
    '§ 1º, I: cancelamento irretratável até o último dia de novembro/2026. § 1º, II: se indeferida (inclusive por débito), 30 dias corridos para regularizar; regularizando, o indeferimento é cancelado e a opção deferida (§ 3º).',
  )}
  ${legalHtml(
    '▷ LC 214/2025, art. 41, § 3º — o híbrido (só no Simples)',
    '“Os optantes pelo Simples Nacional poderão exercer a opção de apurar e recolher o IBS e a CBS pelo regime regular […].”',
    'No Lucro Presumido essa opção não existe: você já está no regular. O híbrido só entra em cena se for ao Simples.',
  )}
  ${legalHtml(
    '▷ Res. CGSN nº 186/2026, art. 2º — híbrido na mesma janela',
    'Para janeiro a junho de 2027, a opção pelo regime regular de IBS/CBS no Simples também é de 01 a 30/09/2026, com cancelamento até o último dia de novembro/2026.',
  )}
  ${legalHtml(
    '▷ LC 214/2025, art. 41, § 5º — trava de crédito',
    '“É vedado ao contribuinte do Simples Nacional ou ao contribuinte que venha a fazer a opção por esse regime retirar-se do regime regular do IBS e da CBS caso tenha recebido ressarcimento de créditos desses tributos no ano-calendário corrente ou anterior […].”',
  )}

  <div class="rcom-decision">
    <div class="dt">Termo de ciência e decisão</div>
    <p>Eu, representante legal de <strong>${razaoOk}</strong>, declaro que fui informado(a) por ${marca} sobre:</p>
    <ul class="rcom-dot">
      <li>que no Lucro Presumido a empresa estará no <strong>regime regular</strong> do IBS e da CBS, permitindo ao cliente sujeito ao regime regular aproveitar os créditos admitidos pela legislação;</li>
      <li>que ir ao Simples em 2027 exige <strong>débitos regularizados</strong> (LC 123, art. 17, V) — pagar ou parcelar União, Estado, Município e INSS <strong>antes</strong> de setembro/2026;</li>
      <li>que a opção pelo Simples (e pelo híbrido) é de <strong>01 a 30/09/2026</strong>, com cancelamento até <strong>~30/11/2026</strong>;</li>
      <li>os dois modelos, se for ao Simples: híbrido (agressiva) ou unificado / permanecer no Presumido (conservadora);</li>
      <li>a necessidade de <strong>confirmar com meus principais clientes PJ</strong> se eles vão querer crédito.</li>
    </ul>
    <p style="margin-top:8px">Diante disso, escolho:</p>
    <div class="cols">
      <div class="opt"><span class="rcom-box"></span><strong>Permanecer no Lucro Presumido</strong> · regime regular; sem opção de setembro</div>
      <div class="opt"><span class="rcom-box"></span><strong>Estratégia 1 — Agressiva</strong> · ir ao Simples + híbrido em set/2026 (débitos ok)</div>
    </div>
    <p style="margin-top:8px"><span class="rcom-box"></span><strong>Estratégia 2 — Conservadora</strong> · Simples unificado agora, ou esperar; híbrido só em março/2027 se já estiver no Simples</p>
    <div class="rcom-gov">
      <p><strong>Assinatura pelo gov.br.</strong> Este termo deve ser assinado pelo representante legal com <strong>conta gov.br nível prata ou ouro</strong> (assinatura eletrônica avançada — Lei 14.063/2020), em <strong>assinatura.iti.gov.br</strong> ou pelo app gov.br. Devolva o PDF assinado a ${marca}.</p>
    </div>
    <div class="rcom-sign">
      <div>Representante legal · nome · CPF · data</div>
      <div>Contador responsável · CRC</div>
    </div>
  </div>

  <p class="rcom-foot-note">As alíquotas de referência ainda <strong>não foram fixadas pelo Senado</strong>. O percentual de 26,5% é uma estimativa para 2033 e não representa a carga de 2027. A decisão é sua, com o acompanhamento de ${marca}.</p>
</div>`;
}

async function montarDados(userId, empresaId) {
  const empresa = await empresasService.buscarPorId(empresaId, userId);
  if (!empresa) return null;

  let topTomadores = { venda: [], servico: [] };
  try {
    const fat = await carregarFaturamentoLeve(empresaId);
    const janela = Array.isArray(fat?.janela) ? fat.janela : [];
    const top = await carregarTopTomadoresLeve(empresaId, { janela });
    if (top) topTomadores = top;
  } catch (_) {
    /* lista vazia — o HTML já trata */
  }

  const cnaeCod = String(empresa.cnae_fiscal || empresa.cnae_principal || '').replace(/\D/g, '');
  const cnaeDesc = String(empresa.cnae_fiscal_descricao || '').trim();
  let cnaeLabel = '';
  if (cnaeCod.length === 7) {
    const fmt = cnaeCod.replace(/^(\d{2})(\d{2})(\d)(\d{2})$/, '$1.$2-$3-$4');
    cnaeLabel = cnaeDesc ? `${fmt} — ${cnaeDesc}` : fmt;
  } else if (cnaeDesc) {
    cnaeLabel = cnaeDesc;
  }

  return {
    empresa,
    razao: empresa.razao_social || empresa.nome_fantasia || '',
    cnpj: empresa.cnpj || '',
    cnpjFmt: formatCnpj(empresa.cnpj),
    regimeLabel: rotuloRegimeHumano(empresa.regime_tributario),
    municipio: empresa.municipio || empresa.cidade || '',
    uf: empresa.uf || '',
    cnaeLabel,
    numeroPasta: empresa.numero_empresa != null ? empresa.numero_empresa : null,
    topTomadores,
    variante: varianteDoRegime(empresa.regime_tributario),
  };
}

async function gerarDocumentoHtml(userId, empresaId, tenantSlug) {
  const d = await montarDados(userId, empresaId);
  if (!d) return null;

  const variante = d.variante || 'simples';
  const theme = await docPdf.getPdfTheme(tenantSlug);
  const nomeEscritorio = theme.marca || theme.subtitulo || theme.nome || 'seu escritório contábil';
  const subHead = ehPresumido(variante)
    ? 'REFORMA TRIBUTÁRIA · LUCRO PRESUMIDO'
    : 'REFORMA TRIBUTÁRIA · SIMPLES';
  const head = await docPdf.headerPageHtml('COMUNICADO', subHead, tenantSlug);
  const css = await docPdf.cssDocumento(tenantSlug);
  const extra = cssComunicado();

  const p1 = montarCorpo({
    razao: d.razao,
    cnpjFmt: d.cnpjFmt,
    regimeLabel: d.regimeLabel,
    municipio: d.municipio,
    uf: d.uf,
    cnaeLabel: d.cnaeLabel,
    topTomadores: d.topTomadores,
    variante,
  });
  const p2 = montarPagina2(variante, { cnaeLabel: d.cnaeLabel });
  const p3 = montarPagina3({
    nomeEscritorio,
    razao: d.razao,
    variante,
  });

  const html = `<!DOCTYPE html><html lang="pt-BR"><head><meta charset="UTF-8"><style>${css}\n${extra}</style></head><body>
<div class="page rcom-flow">${head}<div class="body">${p1}${p2}${p3}</div></div>
</body></html>`;

  return {
    html,
    versao: 'comunicado',
    documentoCompleto: true,
    razao_social: d.razao,
    cnpj: d.cnpjFmt,
    numero_empresa: d.numeroPasta,
    meses: [],
    variante,
  };
}

async function gerarDocumentoPdf(userId, empresaId, tenantSlug) {
  const rel = await gerarDocumentoHtml(userId, empresaId, tenantSlug);
  if (!rel) return null;
  const buffer = await docPdf.htmlToPdf(rel.html);
  return {
    buffer,
    nomeArquivo: `reforma-comunicado-${ehPresumido(rel.variante) ? 'lp-' : ''}${slugArquivo(rel.razao_social)}.pdf`,
    versao: 'comunicado',
  };
}

module.exports = {
  formatCnpj,
  listaTomadores,
  textoUrgenciaTomadores,
  montarTomadoresHtml,
  montarCorpo,
  montarPagina2,
  montarPagina3,
  varianteDoRegime,
  gerarDocumentoHtml,
  gerarDocumentoPdf,
};
