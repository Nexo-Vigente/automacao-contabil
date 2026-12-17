/**
 * Bloco P0 — Auditoria Fiscal no PDF Reforma (tipagem A/B/C).
 * Lógica = módulo auditoria-fiscal (nota × código/NCM × resposta).
 * Visual = casca do PDF v2 (cap + cards do escritório).
 */
'use strict';

const { esc } = require('../../documento-v2/tema');

const META = {
  id: 'P0',
  titulo: 'Auditoria fiscal',
  descricao: 'Tipagem A/B/C por nota · código/NCM · resposta',
};

const BRL = new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' });
const fmt = (n) => BRL.format(Number(n) || 0);

const FRASE_LEGENDA = {
  A: 'NCM/código inválido ou genérico de PDV — corrija o cadastro no emissor.',
  B: 'Texto da nota não combina com o NCM/código informado.',
  C: 'Revisar: código válido, mas o CNAE do CNPJ não explica — pode ser código errado, CNAE faltando ou autorização municipal.',
  OK: 'Código coerente com o CNAE do cartão.',
};

function fmtCompetencia(comp) {
  const d = String(comp == null ? '' : comp).replace(/\D/g, '');
  if (d.length === 6) return `${d.slice(4, 6)}/${d.slice(0, 4)}`;
  return comp ? String(comp) : '—';
}

function fmtCnae(c) {
  const d = String(c || '').replace(/\D/g, '');
  if (d.length === 7) return `${d.slice(0, 4)}-${d.slice(4, 5)}/${d.slice(5)}`;
  return d || '—';
}

function statusOf(it) {
  return it?.tipagem?.tipo || 'OK';
}

function competenciaKey(comp) {
  const d = String(comp == null ? '' : comp).replace(/\D/g, '');
  if (d.length >= 6) return d.slice(0, 6);
  return '000000';
}

function sortLista(a, b) {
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

function cnaeCelula(it) {
  const cod = it.cnaeResolvido;
  if (!cod) return it?.tipagem?.tipo === 'C' ? 'sem CNAE no cartão' : '—';
  const desc = it.cnaeResolvidoDesc ? String(it.cnaeResolvidoDesc).slice(0, 40) : '';
  return desc ? `${cod} · ${desc}` : String(cod);
}

function cardsHtml(cards) {
  const itens = [
    { k: 'ok', rotulo: 'OK', cls: 'ok' },
    { k: 'A', rotulo: 'A — Estrutural', cls: 'a' },
    { k: 'B', rotulo: 'B — Desc. × código', cls: 'b' },
    { k: 'C', rotulo: 'C — Revisar', cls: 'c' },
  ];
  return `<div class="aud-stats">${itens.map((i) => {
    const c = cards?.[i.k] || {};
    return `<div class="aud-stat aud-stat--${i.cls}">
      <span class="aud-stat__k">${esc(i.rotulo)}</span>
      <b>${esc(fmt(c.valor))}</b>
      <small>${esc(String(c.perc ?? 0))}% · ${esc(String(c.qtd ?? 0))} itens</small>
    </div>`;
  }).join('')}</div>`;
}

function planoAcaoHtml(planoAcao) {
  const lista = (planoAcao || []).filter((g) => g.qtd > 0);
  if (!lista.length) return '';
  const linhas = lista.map((g) => {
    const c1 = g.subtipo === 'C1';
    const oQue = c1
      ? `Reemitir no item <b>LC ${esc(g.itemSugerido || '—')}</b>`
      : `Incluir o CNAE <b>${esc(fmtCnae(g.cnaeSugerido) || '—')}</b> no cartão`;
    const porque = c1
      ? `Nota no item errado; descrição pede LC ${esc(g.itemSugerido || '—')}.`
      : `Descrição pede atividade sem CNAE no cartão${g.cnaeSugerido ? ` — incluir ${esc(fmtCnae(g.cnaeSugerido))}` : ''}.`;
    return `<tr class="aud-row--${c1 ? 'c1' : 'c2'}">
      <td><span class="aud-pill aud-pill--${c1 ? 'c1' : 'c2'}">${esc(g.subtipo)}</span></td>
      <td>${oQue}</td>
      <td class="aud-desc">${porque}</td>
      <td>${esc(c1 ? 'Prefeitura' : 'Receita')}</td>
      <td class="r">${esc(String(g.qtd))}</td>
      <td class="r">${esc(fmt(g.valor))}</td>
    </tr>`;
  }).join('');
  return `<div class="aud-sec">
    <div class="aud-sec__t">O que fazer</div>
    <p class="aud-leg">C1 — corrigir o código na emissão. C2 — incluir CNAE no CNPJ.</p>
    <div class="satable-wrap"><table class="satable aud-tab">
      <thead><tr>
        <th>Grupo</th><th>O que fazer</th><th>Por quê</th><th>Onde</th>
        <th class="r">Notas</th><th class="r">Valor</th>
      </tr></thead>
      <tbody>${linhas}</tbody>
    </table></div>
  </div>`;
}

function inconsHtml(inconsistencias) {
  const lista = inconsistencias || [];
  if (!lista.length) return '';
  const linhas = lista.slice(0, 20).map((c) => {
    const cods = (c.codigos || [])
      .map((cd) => `<b>LC ${esc(cd.codigo)}</b> · ${esc(String(cd.qtd))}× · ${esc(fmt(cd.valor))}`)
      .join(' · ');
    return `<tr>
      <td class="aud-desc"><b>${esc(String(c.descricao || '').slice(0, 90))}</b></td>
      <td class="aud-desc">${cods}</td>
    </tr>`;
  }).join('');
  return `<div class="aud-sec">
    <div class="aud-sec__t">Mesma descrição × códigos diferentes — ${lista.length}</div>
    <p class="aud-leg aud-leg--warn">Sinal forte de erro de emissão. Revisar.</p>
    <div class="satable-wrap"><table class="satable aud-tab">
      <thead><tr><th>Descrição</th><th>Códigos usados</th></tr></thead>
      <tbody>${linhas}</tbody>
    </table></div>
  </div>`;
}

function rowHtml(it) {
  const st = statusOf(it);
  const frase = it.tipagem?.frase || FRASE_LEGENDA[st] || '';
  const sub = it.tipagem?.subtipo || null;
  const rotulo = sub || st;
  const cls = sub ? sub.toLowerCase() : st.toLowerCase();
  return `<tr class="aud-row--${st.toLowerCase()}">
    <td><span class="aud-pill aud-pill--${cls}">${esc(rotulo)}</span></td>
    <td>${esc(codigoCelula(it))}</td>
    <td class="aud-desc">${esc(cnaeCelula(it))}</td>
    <td class="aud-desc">${esc(descCelula(it))}</td>
    <td class="r">${esc(fmt(it.valor))}</td>
    <td>${esc(fmtCompetencia(it.competencia))}</td>
    <td class="aud-desc">${esc(String(frase).slice(0, 220))}</td>
  </tr>`;
}

function tabelaHtml(itens, vazioMsg) {
  const body = itens.length
    ? itens.map(rowHtml).join('')
    : `<tr><td colspan="7">${esc(vazioMsg)}</td></tr>`;
  return `<div class="satable-wrap aud-flow"><table class="satable aud-tab">
    <thead><tr>
      <th>Status</th><th>Código / NCM</th><th>CNAE</th>
      <th>Descrição</th><th class="r">Valor</th><th>Comp.</th><th>Leitura</th>
    </tr></thead>
    <tbody>${body}</tbody>
  </table></div>`;
}

function tabelasPorEspecie(itens, vazioServico, vazioComercio) {
  const serv = itens.filter(ehServico).sort(sortLista);
  const merc = itens.filter((it) => !ehServico(it)).sort(sortLista);
  return `<div class="aud-esp">
      <div class="aud-esp__h">Serviço — ${serv.length}</div>
      ${tabelaHtml(serv, vazioServico)}
    </div>
    <div class="aud-esp">
      <div class="aud-esp__h">Comércio — ${merc.length}</div>
      ${tabelaHtml(merc, vazioComercio)}
    </div>`;
}

/**
 * @param {{ auditoriaFiscal?: object, empresaNome?: string, empresa?: object }} ctx
 */
function render(ctx = {}) {
  const af = ctx.auditoriaFiscal || {};
  const nome = ctx.empresaNome || ctx.empresa?.nome || '';
  const itens = af.itens || [];
  const erradasTodas = itens.filter((it) => statusOf(it) !== 'OK');
  const certasTodas = itens.filter((it) => statusOf(it) === 'OK');
  const totalErradas = ['A', 'B', 'C'].reduce((s, k) => s + (Number(af.cards?.[k]?.qtd) || 0), 0);
  const totalCertas = Number(af.cards?.ok?.qtd) || certasTodas.length;
  const erradas = erradasTodas.slice(0, 250);
  const certas = certasTodas.slice(0, 50);

  if (af.vazio || !(af.notasLidas > 0 || itens.length)) {
    return `<div class="bloco bloco-P0" data-bloco="P0">
  <div class="sec">
    <div class="aud-cap">Auditoria fiscal</div>
    <hr class="aud-cap-rule">
    <div class="aud-ok enq-card">
      <div class="aud-ok__tit">Sem notas no período</div>
      <p class="aud-ok__txt">Não há emissão para analisar${nome ? ` em <b>${esc(nome)}</b>` : ''}.</p>
    </div>
  </div>
</div>`;
  }

  const pa = fmtCompetencia(af.pa);
  const resumo = `<div class="aud-meta">
    <span>Período <b>${esc(pa)}</b></span>
    <span>${esc(String(af.notasLidas || 0))} notas</span>
    <span><b>${esc(fmt(af.resumo?.valorTotal))}</b></span>
  </div>`;

  return `<div class="bloco bloco-P0" data-bloco="P0">
  <div class="sec">
    <div class="aud-cap">Auditoria fiscal</div>
    <hr class="aud-cap-rule">
    ${resumo}
    ${cardsHtml(af.cards)}
    ${planoAcaoHtml(af.planoAcao)}
    ${inconsHtml(af.inconsistencias)}
    <div class="aud-sec">
      <div class="aud-sec__t">Divergências e revisões — ${totalErradas}</div>
      <p class="aud-leg">A e B pedem correção na emissão. C pede revisão (código ou CNAE).</p>
      ${totalErradas > erradas.length ? `<p class="aud-leg aud-leg--warn">Detalhe limitado às primeiras ${erradas.length} ocorrências; os totais acima consideram todo o período.</p>` : ''}
      ${tabelasPorEspecie(
        erradas,
        'Nenhuma divergência de serviço.',
        'Nenhuma divergência de comércio.',
      )}
    </div>
    <div class="aud-sec">
      <div class="aud-sec__t">OK — ${totalCertas}</div>
      ${totalCertas > certas.length ? `<p class="aud-leg">Amostra limitada aos primeiros ${certas.length} itens OK; os totais acima consideram todo o período.</p>` : ''}
      ${tabelasPorEspecie(
        certas,
        'Nenhum item OK de serviço.',
        'Nenhum item OK de comércio.',
      )}
    </div>
  </div>
</div>`;
}

module.exports = { META, render };
