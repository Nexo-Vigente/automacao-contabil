/**
 * Bloco C0D — Emissão por atividade (CNAE) — ponte antes da base legal.
 * Leve: CNAE · nome · tipo · receita · % · fator. Sem auditoria monstro.
 * Fora = emitido sem CNAE no cadastro (lista curta; detalhe na auditoria).
 */
'use strict';

const { esc } = require('../tema');

const META = {
  id: 'C0D',
  titulo: 'Emissão por atividade',
  descricao: 'Classificação da emissão por CNAE (janela RBT12)',
};

function fBRL2(n) {
  return (Number(n) || 0).toLocaleString('pt-BR', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
}

function fPct(n) {
  const v = Number(n);
  if (!Number.isFinite(v)) return '—';
  return `${String(v).replace('.', ',')}%`;
}

function fFator(n) {
  if (n == null || !Number.isFinite(Number(n))) return '—';
  return String(Number(n)).replace('.', ',');
}

function tipoLabel(t) {
  if (t === 'servico') return 'Serviço';
  if (t === 'comercio') return 'Comércio';
  return '—';
}

function cellCod(l) {
  if (l.tipo === 'comercio') {
    const ncms = l.ncms || [];
    return ncms.length
      ? esc(ncms.slice(0, 4).join(', ')) + (ncms.length > 4 ? '…' : '')
      : '—';
  }
  const dets = l.codigosDetalhe || [];
  if (dets.length) {
    return dets.slice(0, 3).map((d) => {
      const n = d.nome ? ` — ${esc(d.nome)}` : '';
      return `<b>${esc(d.codigo)}</b>${n}`;
    }).join('<br>') + (dets.length > 3 ? '<br>…' : '');
  }
  const cods = l.codigos || [];
  return cods.length
    ? esc(cods.slice(0, 4).join(', ')) + (cods.length > 4 ? '…' : '')
    : '—';
}

/** Anexos SN da base CNAE (possível na atividade emitida). */
function cellAnexo(l) {
  const anexos = Array.isArray(l.anexosSn) ? l.anexosSn : [];
  if (!anexos.length) return '—';
  const txt = anexos.map((a) => esc(String(a))).join(' · ');
  return l.fator_r ? `${txt} <span class="muted">(FR)</span>` : txt;
}

/**
 * @param {{ emissaoCnae?: object }} ctx
 */
function render(ctx = {}) {
  const data = ctx.emissaoCnae;
  const linhas = data?.linhas || [];
  const fora = data?.fora || [];

  if (!linhas.length && !fora.length) {
    return `<div class="bloco bloco-C0D" data-bloco="C0D">
  <div class="sec">
    <div class="c0d-cap">Emissão por atividade</div>
    <hr class="c0d-cap-rule">
    <p class="txt muted">Sem notas classificadas por CNAE na janela RBT12.</p>
  </div>
</div>`;
  }

  const ini = data.competenciaInicial || '';
  const fim = data.competenciaFinal || '';
  const janela = ini && fim && ini !== fim
    ? `${esc(ini)}–${esc(fim)}`
    : esc(ini || fim || 'RBT12');

  const rows = linhas.map((l, i) => {
    const zebra = i % 2 ? ' zebra' : '';
    const nome = l.cnaeNome ? ` — ${esc(l.cnaeNome)}` : '';
    return `<tr class="${zebra.trim()}">
      <td><b>${esc(l.cnae)}</b>${nome}</td>
      <td>${cellCod(l)}</td>
      <td>${cellAnexo(l)}</td>
      <td>${esc(tipoLabel(l.tipo))}</td>
      <td class="r">${fBRL2(l.receita)}</td>
      <td class="r">${fPct(l.pctTotal != null ? l.pctTotal : l.pct)}</td>
      <td class="r">${fFator(l.fatorAliquota)}</td>
      <td class="r">${l.notas || '—'}</td>
    </tr>`;
  }).join('');

  const tabelaPrincipal = linhas.length
    ? `<div class="satable-wrap"><table class="satable satable--bate">
      <thead><tr>
        <th>CNAE</th>
        <th>Cód. / NCM</th>
        <th>Anexo</th>
        <th>Tipo</th>
        <th class="r">Receita</th>
        <th class="r">% emissão</th>
        <th class="r">Fator</th>
        <th class="r">Notas</th>
      </tr></thead>
      <tbody>${rows}</tbody>
    </table></div>`
    : '';

  let tabelaFora = '';
  if (fora.length) {
    const rowsFora = fora.map((l, i) => {
      const zebra = i % 2 ? ' zebra' : '';
      return `<tr class="${zebra.trim()}">
        <td>Sem atividade no cadastro</td>
        <td>${cellCod(l)}</td>
        <td>—</td>
        <td>${esc(tipoLabel(l.tipo))}</td>
        <td class="r">${fBRL2(l.receita)}</td>
        <td class="r">${fPct(l.pctTotal)}</td>
        <td class="r">${l.notas || '—'}</td>
      </tr>`;
    }).join('');
    tabelaFora = `
    <div class="sec-h" style="margin-top:12px"><div class="bar"></div><h2>Emissão sem atividade no cadastro</h2></div>
    <div class="satable-wrap"><table class="satable satable--bate">
      <thead><tr>
        <th>Situação</th>
        <th>Cód. / NCM</th>
        <th>Anexo</th>
        <th>Tipo</th>
        <th class="r">Receita</th>
        <th class="r">% emissão</th>
        <th class="r">Notas</th>
      </tr></thead>
      <tbody>${rowsFora}</tbody>
    </table></div>
    <div class="leg">Só o que a nota trouxe e não casou com CNAE do CNPJ. Detalhe na auditoria.</div>`;
  }

  return `<div class="bloco bloco-C0D" data-bloco="C0D">
  <div class="sec">
    <div class="c0d-cap">Emissão por atividade</div>
    <hr class="c0d-cap-rule">
    ${tabelaPrincipal}
    ${tabelaFora}
    <div class="leg">Janela RBT12 (${janela}). Serviço = cód. NFS-e · Comércio = NCM. Anexo = base CNAE×SN (FR = Fator R). Explica o enquadramento abaixo.</div>
  </div>
</div>`;
}

module.exports = { META, render };
