/**
 * Bloco C0E — Base legal / enquadramento (fator · redutor)
 * Cards por ramo com emissão; badge Dúvida / Classificado.
 */
'use strict';

const { esc } = require('../tema');

const META = {
  id: 'C0E',
  titulo: 'Base legal / enquadramento',
  descricao: 'Fator/redutor LC 214 — por atividade com emissão',
};

function fPct(n) {
  const v = Number(n);
  if (!Number.isFinite(v)) return '—';
  return `${String(v).replace('.', ',')}%`;
}

function textoEnquadramento(e) {
  if (!e) return '—';
  if (e.fatorAliquota === 0) {
    return e.efeitoCredito === 'isencao'
      ? 'Isenção nesta operação (a lei anula créditos anteriores do vendedor)'
      : 'Alíquota zero nesta operação (o vendedor mantém créditos anteriores)';
  }
  if (e.reducaoPct > 0) {
    return `Atividade com redução de <b>${esc(String(e.reducaoPct))}%</b> sobre a alíquota de referência (redutor setorial da LC 214)`;
  }
  return 'Sem redutor setorial nesta atividade — alíquota de referência cheia.';
}

function badgeHtml(badge) {
  if (!badge?.label) return '';
  let cls = 'enq-badge enq-badge--classificado';
  if (badge.tipo === 'duvida') cls = 'enq-badge enq-badge--duvida';
  else if (badge.tipo === 'classificado_sem_redutor') cls = 'enq-badge enq-badge--sem-redutor';
  else if (badge.tipo === 'classificado_redutor') cls = 'enq-badge enq-badge--com-redutor';
  return `<span class="${cls}">${esc(badge.label)}</span>`;
}

function textoBaseLegal(e) {
  // “Docinho”: artigo + breve do que fala (texto completo no final do PDF depois)
  if (e?.baseLegal) return esc(e.baseLegal);
  if (e?.artigosLabel && e?.resumoTecnico) {
    const breve = String(e.resumoTecnico).replace(/\s+/g, ' ').trim().split(/(?<=\.)\s/)[0];
    const curto = breve.length > 110 ? `${breve.slice(0, 107)}…` : breve;
    return `${esc(e.artigosLabel)} — ${esc(curto)}`;
  }
  return esc(e?.artigosLabel || '—');
}

function textoCodigosServico(e) {
  const det = Array.isArray(e.codigosDetalhe) ? e.codigosDetalhe : [];
  if (det.length) {
    const partes = det.slice(0, 4).map((d) => {
      const cod = esc(String(d.codigo || ''));
      const nome = d.nome ? ` — ${esc(d.nome)}` : '';
      return `<b>${cod}</b>${nome}`;
    });
    return partes.join('<br>') + (det.length > 4 ? '<br>…' : '');
  }
  if ((e.codigos || []).length) {
    return esc(e.codigos.slice(0, 6).join(', ')) + (e.codigos.length > 6 ? '…' : '');
  }
  return null;
}

function ramoCardHtml(e, ctx) {
  if (!e) return '';
  const ref = e.aliquotaReferencia || { total: 26.5 };
  const aliq = e.aliquotaEfetiva || {};
  const aliqEfetivaTxt = aliq.total != null ? fPct(aliq.total) : '—';
  const cnae = e.cnae || '—';
  const cnaeNome = e.cnaeNome ? ` — ${esc(e.cnaeNome)}` : '';
  const regime = ctx.enquadramentoLeve?.regimeLabel || ctx.empresa?.regimeLabel || '';
  const isSimples = /simples/i.test(String(regime || ctx.empresa?.regime || ''));

  const itens = [
    ['Atividade', esc(e.perfilNome || '—')],
    ['CNAE', `<b>${esc(String(cnae))}</b>${cnaeNome}`],
  ];
  const codSrv = textoCodigosServico(e);
  if (codSrv) {
    itens.push(['Cód. serviço', codSrv]);
  } else if ((e.ncms || []).length) {
    itens.push(['NCM', esc(e.ncms.slice(0, 6).join(', ')) + (e.ncms.length > 6 ? '…' : '')]);
  }
  itens.push(
    ['Base legal', textoBaseLegal(e)],
    ['Enquadramento', textoEnquadramento(e)],
  );
  if (isSimples) {
    itens.push(['Simples Nacional', 'LC 123 arts. 13 e 18 (redação LC 214/2025 e LC 227/2026)']);
  }
  if (aliq.total != null) {
    itens.push(['Alíquota estimada', `${fPct(ref.total)} → <b>${aliqEfetivaTxt}</b> após o ajuste setorial`]);
  }

  const flag = e.badge?.tipo === 'duvida' && e.flagTexto
    ? `<div class="leg enq-flag">${esc(e.flagTexto)}</div>`
    : '';

  return `<div class="enq-card${e.badge?.tipo === 'duvida' ? ' enq-card--duvida' : ''}">
    <div class="enq-card__top">${badgeHtml(e.badge)}</div>
    <div class="enq-list">
      ${itens.map(([k, v]) => `<div class="enq-item"><span>${esc(k)}</span><div>${v}</div></div>`).join('')}
    </div>
    ${flag}
  </div>`;
}

function naoMapeadoHtml(e) {
  const nm = e?.naoMapeado || {};
  return `<div class="enq-card">
    <div class="enq-list">
      <div class="enq-item"><span>Atividade</span><div>${esc(e?.perfilNome || 'Não mapeado')}</div></div>
      <div class="enq-item"><span>CNAE</span><div>${esc(nm.cnae || e?.cnaeUsado || '—')}</div></div>
      <div class="enq-item"><span>Enquadramento</span><div>Atividade ainda não mapeada no catálogo LC 214 — simulação ilustra alíquota cheia.</div></div>
    </div>
  </div>`;
}

/**
 * @param {{ enquadramentoLeve?: object, empresa?: object }} ctx
 */
function render(ctx = {}) {
  const data = ctx.enquadramentoLeve;
  const e = data?.enquadramento;
  const ramos = data?.ramos || [];

  if (!e && !ramos.length) {
    return `<div class="bloco bloco-C0E" data-bloco="C0E">
  <div class="sec">
    <div class="c0e-cap">Base legal / enquadramento</div>
    <hr class="c0e-cap-rule">
    <p class="txt muted">Sem dados de CNAE para classificar o redutor.</p>
  </div>
</div>`;
  }

  let corpo = '';
  if (e?.desfecho === 'nao_mapeado' && !ramos.length) {
    corpo = naoMapeadoHtml(e);
  } else if (ramos.length) {
    corpo = ramos.map((r) => ramoCardHtml(r, ctx)).join('\n');
  } else if (e?.desfecho === 'regime_especifico_nao_simulavel') {
    corpo = ramoCardHtml({
      ...e,
      cnae: e.cnaeUsado,
      cnaeNome: null,
      badge: null,
    }, ctx);
  } else {
    corpo = ramoCardHtml({
      ...e,
      cnae: e.cnaeUsado,
      cnaeNome: null,
      badge: null,
    }, ctx);
  }

  const fatorLeg = data?.fatorAliquota != null && data.fatorAliquota < 1
    ? `<div class="leg">Fator âncora: <b>${esc(String(data.fatorAliquota).replace('.', ','))}</b> (maior receita). Simulação rateia por emissão quando há mix de redutores.</div>`
    : (data?.fatorAliquota === 1
      ? '<div class="leg">Fator âncora: <b>1</b> (maior receita sem redutor). Se a emissão misturar redutores, a simulação rateia — ver bloco Simulação.</div>'
      : '');

  const origemLeg = data?.origem === 'emissao'
    ? '<div class="leg">Âncora pela emissão (CNAEs com nota). Badge = posição do mapa de estudo — contador confirma.</div>'
    : '';

  return `<div class="bloco bloco-C0E" data-bloco="C0E">
  <div class="sec">
    <div class="c0e-cap">Base legal / enquadramento</div>
    <hr class="c0e-cap-rule">
    ${corpo}
    ${fatorLeg}
    ${origemLeg}
  </div>
</div>`;
}

module.exports = { META, render };
