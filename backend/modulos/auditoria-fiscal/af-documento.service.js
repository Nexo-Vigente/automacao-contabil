/**
 * PDF — Laudo de Auditoria Fiscal (tipagem A/B/C).
 *
 * Ordem: apresentação → cards → divergências → linha assunto → OK (todas).
 * Sem page-break em bloco grande (evita meia página em branco).
 */
const docPdf = require('../cps/escritorio-documento-pdf.service');
const af = require('./af-auditoria.service');
const maps = require('./af-maps');

const BRL = new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' });
const fmt = (n) => BRL.format(Number(n) || 0);
const { esc } = docPdf;

/** AAAAMM → MM/AAAA (ex.: 202606 → 06/2026). */
function fmtCompetencia(comp) {
  const d = String(comp == null ? '' : comp).replace(/\D/g, '');
  if (d.length === 6) return `${d.slice(4, 6)}/${d.slice(0, 4)}`;
  if (d.length === 4) return d; // só ano
  return comp ? String(comp) : '—';
}

function onlyDigits(v) {
  return String(v == null ? '' : v).replace(/\D/g, '');
}

/** Descrições vindas do cartão (principal + secundários). */
function mapaDescricoesEmpresa(empresa) {
  const map = Object.create(null);
  const prin = onlyDigits(empresa?.cnae_fiscal);
  if (prin && empresa?.cnae_fiscal_descricao) {
    map[prin] = String(empresa.cnae_fiscal_descricao).trim();
  }
  let sec = empresa?.cnaes_secundarios;
  if (typeof sec === 'string') {
    try { sec = JSON.parse(sec); } catch (_) { sec = []; }
  }
  if (Array.isArray(sec)) {
    for (const s of sec) {
      const d = onlyDigits(typeof s === 'string' ? s : (s?.codigo || s?.cnae || s?.code));
      if (!d) continue;
      const desc = (s && typeof s === 'object')
        ? (s.descricao || s.nome || s.cnae_descricao || '')
        : '';
      if (desc && !map[d]) map[d] = String(desc).trim();
    }
  }
  return map;
}

function descricaoCnae(digitos, empresaMap) {
  const d = onlyDigits(digitos);
  if (!d) return '';
  // 1º o nome do próprio cartão; senão o catálogo canônico do módulo (subclasse 7 / classe 4).
  return empresaMap[d] || maps.descricaoCnae(d) || '';
}

/**
 * Lista alinhada: principal + secundários, código formatado + nome completo.
 * @returns {{ principal: object|null, secundarios: object[] }}
 */
function listaCnaesComNome(empresa, resultado) {
  const empresaMap = mapaDescricoesEmpresa(empresa);
  const todos = (resultado.cnaesEmpresa?.length
    ? resultado.cnaesEmpresa
    : af.cnaesDaEmpresa(empresa)).map(onlyDigits).filter(Boolean);
  const principalDig = onlyDigits(resultado.cnaePrincipal || empresa?.cnae_fiscal) || todos[0] || null;
  const mk = (dig) => ({
    digitos: dig,
    codigo: fmtCnae(dig),
    nome: descricaoCnae(dig, empresaMap),
  });
  const principal = principalDig ? mk(principalDig) : null;
  const secundarios = todos
    .filter((d) => d !== principalDig)
    .map(mk);
  return { principal, secundarios };
}

function cnaesListaHtml(empresa, resultado) {
  const { principal, secundarios } = listaCnaesComNome(empresa, resultado);
  const linha = (c) => `<tr>
    <td class="af-cnae-cod">${esc(c.codigo)}</td>
    <td class="af-cnae-nome">${esc(c.nome || '—')}</td>
  </tr>`;

  let html = '<div class="af-cnaes wide">';
  html += '<div class="af-cnaes__bloco"><span class="af-cnaes__lab">CNAE principal</span>';
  if (principal) {
    html += `<table class="af-cnaes__tab"><tbody>${linha(principal)}</tbody></table>`;
  } else {
    html += '<b>—</b>';
  }
  html += '</div>';

  html += '<div class="af-cnaes__bloco"><span class="af-cnaes__lab">CNAEs secundários</span>';
  if (secundarios.length) {
    html += `<table class="af-cnaes__tab"><tbody>${secundarios.map(linha).join('')}</tbody></table>`;
  } else {
    html += '<b>nenhum</b>';
  }
  html += '</div></div>';
  return html;
}

const FRASE_LEGENDA = {
  A: 'NCM/código inválido ou genérico de PDV — corrija o cadastro no emissor.',
  B: 'Texto da nota não combina com o NCM/código informado.',
  C: 'Revisar: código válido, mas o CNAE do CNPJ não explica — pode ser código errado, CNAE faltando ou autorização municipal. O contador decide.',
  OK: 'Código coerente com o CNAE do cartão.',
};

/** "4711 · Comércio varejista…" — CNAE resolvido com descrição do catálogo IBGE. */
function cnaeCelula(it) {
  const cod = it.cnaeResolvido;
  if (!cod) return it && it.tipagem?.tipo === 'C' ? 'sem match' : '—';
  const desc = it.cnaeResolvidoDesc ? String(it.cnaeResolvidoDesc).slice(0, 40) : '';
  return desc ? `${cod} · ${desc}` : String(cod);
}

function slugArquivo(nome) {
  return String(nome || 'empresa')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-zA-Z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .toLowerCase() || 'empresa';
}

function fmtCnpj(cnpj) {
  const d = String(cnpj || '').replace(/\D/g, '');
  if (d.length !== 14) return cnpj || '—';
  return d.replace(/^(\d{2})(\d{3})(\d{3})(\d{4})(\d{2})$/, '$1.$2.$3/$4-$5');
}

function fmtCnae(c) {
  const d = String(c || '').replace(/\D/g, '');
  if (d.length === 7) return `${d.slice(0, 4)}-${d.slice(4, 5)}/${d.slice(5)}`;
  return d || '—';
}

function rotuloAnexo(lista) {
  if (!Array.isArray(lista) || !lista.length) return '—';
  const map = { I: 'Anexo I', II: 'Anexo II', III: 'Anexo III', IV: 'Anexo IV', V: 'Anexo V' };
  return lista.map((a) => map[String(a).toUpperCase()] || `Anexo ${a}`).join(', ');
}

function rotuloRegime(r) {
  const s = String(r || '').toLowerCase();
  if (s.includes('simples')) return 'Simples Nacional';
  if (s.includes('presumido')) return 'Lucro Presumido';
  if (s.includes('real')) return 'Lucro Real';
  if (s.includes('mei')) return 'MEI';
  return r || '—';
}

function codigoCelula(it) {
  if (it.especie === 'servico') {
    return [
      it.codigo_servico ? `Cód. ${it.codigo_servico}` : null,
      it.itemLc116 ? `LC ${it.itemLc116}` : null,
    ].filter(Boolean).join(' · ') || 'sem código';
  }
  return [
    it.ncm ? `NCM ${it.ncm}` : null,
    it.cfop ? `CFOP ${it.cfop}` : null,
  ].filter(Boolean).join(' · ') || 'sem NCM';
}

function descCelula(it) {
  const d = it.especie === 'servico' ? it.discriminacao : it.xProd;
  return d ? String(d).slice(0, 90) : '—';
}

function statusOf(it) {
  return it?.tipagem?.tipo || 'OK';
}

/** AAAAMM numérico p/ ordenar competência (mais recente primeiro). */
function competenciaKey(comp) {
  const d = String(comp == null ? '' : comp).replace(/\D/g, '');
  if (d.length >= 6) return d.slice(0, 6);
  if (d.length === 4) return `${d}00`;
  return '000000';
}

/** Comp. desc → tipagem A/B/C/OK → valor desc. */
function sortListaAuditoria(a, b) {
  const dc = competenciaKey(b.competencia).localeCompare(competenciaKey(a.competencia));
  if (dc !== 0) return dc;
  const rank = { A: 0, B: 1, C: 2, OK: 3 };
  const dr = (rank[statusOf(a)] ?? 4) - (rank[statusOf(b)] ?? 4);
  if (dr !== 0) return dr;
  return (Number(b.valor) || 0) - (Number(a.valor) || 0);
}

function ehServico(it) {
  return it?.especie === 'servico';
}

function cardsHtml(cards) {
  const itens = [
    { k: 'ok', rotulo: 'OK', cls: 'ok' },
    { k: 'A', rotulo: 'A — Estrutural', cls: 'a' },
    { k: 'B', rotulo: 'B — Descrição × código', cls: 'b' },
    { k: 'C', rotulo: 'C — Revisar (código × CNAE)', cls: 'c' },
  ];
  return `<div class="af-stats">${itens.map((i) => {
    const c = cards?.[i.k] || {};
    return `<div class="af-stat af-stat--${i.cls}">
      <span class="af-stat__k">${esc(i.rotulo)}</span>
      <b>${esc(fmt(c.valor))}</b>
      <small>${esc(String(c.perc ?? 0))}% · ${esc(String(c.qtd ?? 0))} itens</small>
    </div>`;
  }).join('')}</div>`;
}

/**
 * T-AUD-C12 — "O que fazer": os achados C separados por AÇÃO.
 *
 * C1 = a empresa TEM a atividade e emitiu no código errado → resolve na prefeitura.
 * C2 = a atividade é real e não está no cartão CNPJ        → resolve na Receita.
 * Sem isso o contador recebe N linhas idênticas e tem de ler uma a uma para
 * descobrir que são dois problemas com donos diferentes.
 */
function planoAcaoHtml(planoAcao) {
  const lista = (planoAcao || []).filter((g) => g.qtd > 0);
  if (!lista.length) return '';
  const linhas = lista.map((g) => {
    const c1 = g.subtipo === 'C1';
    const oQue = c1
      ? `Reemitir no item <b>LC ${esc(g.itemSugerido || '—')}</b>`
      : `Incluir o CNAE <b>${esc(fmtCnaeDoc(g.cnaeSugerido) || '—')}</b> no cartão`;
    const porque = c1
      ? `Nota no item errado; descrição pede LC ${esc(g.itemSugerido || '—')}. CNPJ já cobre${g.cnaeQueExplica || g.cnaesQueExplicam?.[0] ? ` (${esc(fmtCnaeDoc(g.cnaeQueExplica || g.cnaesQueExplicam[0]))})` : ''}.`
      : `Descrição pede atividade sem CNAE no cartão${g.cnaeSugerido ? ` — incluir ${esc(fmtCnaeDoc(g.cnaeSugerido))}` : ''}.`;
    return `<tr class="af-row--${c1 ? 'c1' : 'c2'}">
      <td><span class="af-pill af-pill--${c1 ? 'c1' : 'c2'}">${esc(g.subtipo)}</span></td>
      <td>${oQue}</td>
      <td class="af-desc">${porque}</td>
      <td>${esc(c1 ? 'Prefeitura (emissão)' : 'Receita Federal (CNPJ)')}</td>
      <td class="r">${esc(String(g.qtd))}</td>
      <td class="r">${esc(fmt(g.valor))}</td>
    </tr>`;
  }).join('');
  return `<div class="af-bloco">
    <div class="sec-h"><span class="bar"></span><h2>O que fazer — achados C por ação</h2></div>
    <p class="af-leg">O bloco <b>C</b> junta duas situações diferentes. Aqui elas estão separadas
    pelo que resolve cada uma, com o número de notas e o valor de cada grupo.</p>
    <div class="satable-wrap"><table class="satable af-satable">
      <thead><tr>
        <th>Grupo</th><th>O que fazer</th><th>Por quê</th><th>Onde</th>
        <th class="r">Notas</th><th class="r">Valor</th>
      </tr></thead>
      <tbody>${linhas}</tbody>
    </table></div>
  </div>`;
}

/** CNAE 7 díg → 0000-0/00 (leitura do contador). */
function fmtCnaeDoc(c) {
  const d = String(c == null ? '' : c).replace(/\D/g, '');
  if (d.length !== 7) return d || '';
  return `${d.slice(0, 4)}-${d[4]}/${d.slice(5)}`;
}

/** Mesma descrição × códigos diferentes — bloco de alerta no laudo. */
function inconsHtml(inconsistencias) {
  const lista = inconsistencias || [];
  if (!lista.length) return '';
  const linhas = lista.slice(0, 20).map((c) => {
    const cods = (c.codigos || [])
      .map((cd) => `<b>LC ${esc(cd.codigo)}</b> · ${esc(String(cd.qtd))}× · ${esc(fmt(cd.valor))}`)
      .join(' &nbsp;·&nbsp; ');
    return `<tr>
      <td class="af-inc-desc">${esc(String(c.descricao || '').slice(0, 90))}</td>
      <td class="af-inc-cods">${cods}</td>
    </tr>`;
  }).join('');
  return `<div class="af-bloco">
    <div class="sec-h"><span class="bar"></span><h2>Mesma descrição × códigos diferentes — ${lista.length}</h2></div>
    <p class="af-inc-lead">O mesmo serviço foi emitido com itens LC 116 diferentes na janela — sinal forte de erro de emissão. Revisar.</p>
    <div class="satable-wrap"><table class="satable af-inc-tab">
      <thead><tr><th>Descrição do serviço</th><th>Códigos usados</th></tr></thead>
      <tbody>${linhas}</tbody>
    </table></div>
  </div>`;
}

function apresentacaoHtml(empresa, resultado) {
  const nome = empresa.razao_social || empresa.nome_fantasia || 'Empresa';
  const fantasia = empresa.nome_fantasia && empresa.nome_fantasia !== empresa.razao_social
    ? empresa.nome_fantasia
    : null;
  const anexos = empresa.anexos_simples_efetivos?.length
    ? empresa.anexos_simples_efetivos
    : empresa.anexos_simples_manual;
  const municipio = [empresa.municipio, empresa.uf].filter(Boolean).join('/') || '—';

  return `<div class="af-bloco">
    <div class="sec-h"><span class="bar"></span><h2>Apresentação da empresa</h2></div>
    <div class="apres">
      <div class="wide"><span>Razão social</span><b>${esc(nome)}</b></div>
      ${fantasia ? `<div class="wide"><span>Nome fantasia</span><b>${esc(fantasia)}</b></div>` : ''}
      <div><span>CNPJ</span><b>${esc(fmtCnpj(empresa.cnpj))}</b></div>
      <div><span>Regime</span><b>${esc(rotuloRegime(empresa.regime_tributario))}</b></div>
      <div><span>Anexo (Simples)</span><b>${esc(rotuloAnexo(anexos))}</b></div>
      <div><span>Município</span><b>${esc(municipio)}</b></div>
      <div><span>PA / janela</span><b>${esc(fmtCompetencia(resultado.pa))}</b></div>
      <div><span>Notas na janela</span><b>${esc(String(resultado.notasLidas ?? 0))}</b></div>
      <div><span>Itens tipados</span><b>${esc(String(resultado.resumo?.qtdItens ?? 0))}</b></div>
      <div><span>Valor tipado</span><b>${esc(fmt(resultado.resumo?.valorTotal))}</b></div>
      ${cnaesListaHtml(empresa, resultado)}
    </div>
  </div>`;
}

function rowHtml(it, { comEspecie = false } = {}) {
  const st = statusOf(it);
  const frase = it.tipagem?.frase || FRASE_LEGENDA[st] || '';
  // T-AUD-C12 — C vira C1/C2 no rótulo (a cor/classe segue a do C).
  const sub = it.tipagem?.subtipo || null;
  const rotulo = sub || st;
  const cls = sub ? sub.toLowerCase() : st.toLowerCase();
  return `<tr class="af-row--${st.toLowerCase()}">
    <td><span class="af-pill af-pill--${cls}">${esc(rotulo)}</span></td>
    ${comEspecie ? `<td>${esc(ehServico(it) ? 'Serviço' : 'Comércio')}</td>` : ''}
    <td>${esc(codigoCelula(it))}</td>
    <td>${esc(cnaeCelula(it))}</td>
    <td class="af-desc">${esc(descCelula(it))}</td>
    <td class="r">${esc(fmt(it.valor))}</td>
    <td>${esc(fmtCompetencia(it.competencia))}</td>
    <td class="af-desc">${esc(String(frase).slice(0, 240))}</td>
  </tr>`;
}

function theadHtml({ comEspecie = false } = {}) {
  return `<thead><tr>
  <th>Status</th>${comEspecie ? '<th>Espécie</th>' : ''}
  <th>Código / NCM</th><th>CNAE</th>
  <th>Descrição</th><th class="r">Valor</th><th>Comp.</th><th>Leitura</th>
</tr></thead>`;
}

/** Uma tabela contínua — pode quebrar página por linha (sem buraco em branco). */
function tabelaFluxoHtml(itens, vazioMsg, opts = {}) {
  const cols = opts.comEspecie ? 8 : 7;
  const body = itens.length
    ? itens.map((it) => rowHtml(it, opts)).join('')
    : `<tr><td colspan="${cols}">${esc(vazioMsg)}</td></tr>`;
  return `<div class="satable-wrap af-flow"><table class="satable af-satable">${theadHtml(opts)}<tbody>${body}</tbody></table></div>`;
}

/**
 * Duas tabelas: Serviço (comp. recente→antiga) e Comércio (idem).
 * Espécie já está no título — coluna Espécie omitida.
 */
function tabelasPorEspecieHtml(itens, vazioServico, vazioComercio) {
  const serv = itens.filter(ehServico).sort(sortListaAuditoria);
  const merc = itens.filter((it) => !ehServico(it)).sort(sortListaAuditoria);
  return `<div class="af-esp-bloco">
      <h3 class="af-esp-h">Serviço — ${serv.length}</h3>
      ${tabelaFluxoHtml(serv, vazioServico)}
    </div>
    <div class="af-esp-bloco">
      <h3 class="af-esp-h">Comércio — ${merc.length}</h3>
      ${tabelaFluxoHtml(merc, vazioComercio)}
    </div>`;
}

function cssAfExtra() {
  return `
.af-stats{display:grid;grid-template-columns:repeat(4,1fr);gap:8px;margin:6px 0 8px}
.af-stat{border:1.5px solid #c8d0dc;border-radius:8px;padding:8px 10px;background:#fff}
.af-stat__k{display:block;font-size:8px;font-weight:800;letter-spacing:.4px;text-transform:uppercase;color:var(--muted);margin-bottom:2px}
.af-stat b{display:block;font-size:12px;color:var(--title-safe,var(--ink,#1f2733));font-weight:800}
.af-stat small{display:block;font-size:7.5px;color:var(--muted);margin-top:3px;line-height:1.3}
.af-stat--ok{border-color:#16a34a}
.af-stat--ok b{color:#15803d}
.af-stat--a{border-color:#d97706}
.af-stat--a b{color:#b45309}
.af-stat--b{border-color:var(--gold)}
.af-stat--b b{color:var(--title-safe,var(--ink,#1f2733))}
.af-stat--c{border-color:var(--highlight,var(--gold))}
.af-stat--c b{color:var(--title-safe,var(--ink,#1f2733))}
.af-pill{display:inline-block;padding:1px 6px;border-radius:4px;font-size:8px;font-weight:800}
.af-pill--ok{background:#dcfce7;color:#15803d}
.af-pill--a{background:#ffedd5;color:#c2410c}
.af-pill--b{background:#fef3c7;color:#a16207}
.af-pill--c{background:#e0f2fe;color:#0369a1}
/* T-AUD-C12 — C1 (código errado, resolve na emissão) × C2 (falta CNAE no CNPJ) */
.af-pill--c1{background:#e0f2fe;color:#0369a1}
.af-pill--c2{background:#ede9fe;color:#6d28d9}
.af-row--c1 td{background:#f8fcff}
.af-row--c2 td{background:#faf9ff}
.af-leg{font-size:8px;color:var(--muted);margin:2px 0 6px;line-height:1.4}
.af-desc{max-width:140px;font-size:8px;color:#334155;line-height:1.25}
.satable td.r,.satable th.r{text-align:right}
.af-bloco{margin-top:4px}
.af-bloco .sec-h{margin-bottom:4px}
.af-inc-lead{font-size:8px;color:#b45309;margin:2px 0 5px;line-height:1.35}
.af-inc-tab td{vertical-align:top}
.af-inc-desc{font-weight:700;color:var(--navy);width:52%}
.af-inc-cods{font-size:8px;color:#334155}
.af-inc-cods b{color:#b91c1c}
.af-esp-bloco{margin-top:8px}
.af-esp-h{margin:0 0 4px;font-size:10px;font-weight:800;letter-spacing:.3px;text-transform:uppercase;color:var(--title-safe,var(--ink,#1f2733))}
/* Fluxo: não empurrar bloco inteiro p/ próxima página */
.af-flow,.af-flow .satable,.af-satable{page-break-inside:auto;break-inside:auto}
.af-satable tr{page-break-inside:avoid;break-inside:avoid}
.af-satable thead{display:table-header-group}
.doc-compact .af-stats{gap:6px;margin:4px 0 6px}
.doc-compact .af-stat{padding:6px 8px;border-radius:6px}
.doc-compact .af-stat b{font-size:11px}
.doc-compact .apres{gap:6px;row-gap:8px;padding:8px 10px}
.doc-compact .sec-h{margin-bottom:3px}
.doc-compact hr.assunto{margin:0.35cm 0}
.af-cnaes{grid-column:1/-1;margin-top:4px;display:flex;flex-direction:column;gap:8px}
.af-cnaes__lab{display:block;font-size:8px;letter-spacing:.4px;text-transform:uppercase;font-weight:800;color:#9aa4b2;margin-bottom:3px}
.af-cnaes__tab{width:100%;border-collapse:collapse;table-layout:fixed}
.af-cnaes__tab td{padding:2px 0;vertical-align:top;font-size:10px;color:var(--ink);font-weight:700;line-height:1.35}
.af-cnae-cod{width:88px;white-space:nowrap;color:var(--title-safe,var(--ink,#1f2733));font-variant-numeric:tabular-nums}
.af-cnae-nome{padding-left:10px;font-weight:600}
`;
}

/**
 * @param {object} pool
 * @param {object} empresa
 * @param {string} tenantSlug
 */
async function gerarDocumentoPdf(pool, empresa, tenantSlug) {
  const empresaId = Number(empresa.id || empresa.empresa_id);
  const resultado = await af.auditarEmpresa(pool, empresaId, empresa, { listaCompleta: true });
  const theme = await docPdf.getPdfTheme(tenantSlug);
  const nome = empresa.razao_social || empresa.nome_fantasia || `Empresa ${empresaId}`;
  const head = await docPdf.headerPageHtml('AUDITORIA FISCAL', 'TIPAGEM A/B/C', tenantSlug);

  const itens = resultado.itens || [];
  const erradas = itens.filter((it) => statusOf(it) !== 'OK');
  const certas = itens.filter((it) => statusOf(it) === 'OK');

  const htmlBody = `<div class="page page--flow">${head}
  <div class="body">
    <div class="title">Auditoria Fiscal — <em>${esc(nome)}</em></div>

    ${apresentacaoHtml(empresa, resultado)}

    <div class="af-bloco">
      <div class="sec-h"><span class="bar"></span><h2>Validação</h2></div>
      ${cardsHtml(resultado.cards)}
    </div>

    ${resultado.planoAcao?.length ? `<hr class="assunto" />\n    ${planoAcaoHtml(resultado.planoAcao)}` : ''}

    ${resultado.inconsistencias?.length ? `<hr class="assunto" />\n    ${inconsHtml(resultado.inconsistencias)}` : ''}

    <hr class="assunto" />

    <div class="af-bloco">
      <div class="sec-h"><span class="bar"></span><h2>Divergências e revisões (A/B = erro · C = revisar) — ${erradas.length}</h2></div>
      ${tabelasPorEspecieHtml(
        erradas,
        'Nenhuma divergência de serviço na janela.',
        'Nenhuma divergência de comércio na janela.',
      )}
    </div>

    <hr class="assunto" />

    <div class="af-bloco">
      <div class="sec-h"><span class="bar"></span><h2>OK — ${certas.length}</h2></div>
      ${tabelasPorEspecieHtml(
        certas,
        'Nenhum item OK de serviço na janela.',
        'Nenhum item OK de comércio na janela.',
      )}
    </div>

    ${docPdf.assinaturaContadorHtml(theme)}
  </div>
  ${docPdf.footHtml('Auditoria Fiscal', theme,
    `Laudo gerado por ${esc(theme.nome)}. Responsável: <b>${esc(theme.contadora)} — ${esc(theme.crc || '')}</b>.`)}
  </div>`;

  const css = `${await docPdf.cssDocumento(tenantSlug)}\n${cssAfExtra()}`;
  const html = `<!DOCTYPE html><html lang="pt-BR"><head><meta charset="UTF-8"><style>${css}</style></head>
<body class="doc-compact">${htmlBody}</body></html>`;

  const buffer = await docPdf.htmlToPdf(html, {
    timeout: 180000,
    waitUntil: 'domcontentloaded',
  });
  return {
    buffer,
    nomeArquivo: `auditoria-fiscal-${slugArquivo(nome)}.pdf`,
  };
}

module.exports = { gerarDocumentoPdf };
