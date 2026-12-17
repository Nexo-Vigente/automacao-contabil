/**
 * Bloco A2 — Dados da empresa (cadastro)
 * Card "Sua empresa": razão, CNPJ, regime humano, todas as atividades, município.
 */
'use strict';

const { esc } = require('../tema');
const { rotuloRegimeHumano } = require('../empresa-leve-v2');

const META = {
  id: 'A2',
  titulo: 'Dados da empresa',
  descricao: 'Card SUA EMPRESA — razão, CNPJ, regime, atividades (todas), município',
};

function fmtCnpj(v) {
  const d = String(v || '').replace(/\D/g, '').slice(0, 14);
  if (d.length !== 14) return esc(v || '—');
  return `${d.slice(0, 2)}.${d.slice(2, 5)}.${d.slice(5, 8)}/${d.slice(8, 12)}-${d.slice(12)}`;
}

function fmtCnae(cod) {
  const d = String(cod || '').replace(/\D/g, '');
  if (d.length === 7) return `${d.slice(0, 4)}-${d.slice(4, 5)}/${d.slice(5)}`;
  return d || '';
}

/** Texto plano (logs / fallback). */
function rotuloRegime(emp) {
  const base = emp.regimeLabel || rotuloRegimeHumano(emp.regime || emp.raw?.regime_tributario);
  const anexos = emp.anexos || [];
  if (!base && !anexos.length) return '—';
  if (base === 'Simples Nacional' && anexos.length === 1) {
    return `Simples Nacional · Anexo ${anexos[0]}`;
  }
  if (base === 'Simples Nacional' && anexos.length > 1) {
    const ult = anexos[anexos.length - 1];
    const resto = anexos.slice(0, -1).join(', ');
    return `Simples Nacional · Anexos ${resto} e ${ult}`;
  }
  if (base) return base;
  return '—';
}

/** Regime em badge (+ anexos). */
function regimeHtml(emp) {
  const base = emp.regimeLabel || rotuloRegimeHumano(emp.regime || emp.raw?.regime_tributario);
  const anexos = Array.isArray(emp.anexos) ? emp.anexos : [];
  const badgeRegime = base
    ? `<span class="a2-badge a2-badge--regime">${esc(base)}</span>`
    : '';
  const badgesAnexo = anexos
    .map((a) => `<span class="a2-badge a2-badge--anexo">Anexo ${esc(String(a))}</span>`)
    .join('');

  if (!badgeRegime && !badgesAnexo) return '—';
  return `${badgeRegime}${badgesAnexo}`;
}

function municipioTxt(emp) {
  const m = String(emp.municipio || '').trim();
  const uf = String(emp.uf || '').trim();
  if (m && uf) return `${m}/${uf}`;
  return m || uf || '—';
}

function atividadesHtml(emp) {
  const lista = Array.isArray(emp.atividades) && emp.atividades.length
    ? emp.atividades
    : [{
      codigo: emp.cnae_principal,
      descricao: emp.cnae_descricao,
      principal: true,
    }].filter((a) => a.codigo || a.descricao);

  if (!lista.length) return '';

  const itens = lista.map((a) => {
    const cod = fmtCnae(a.codigo);
    const desc = String(a.descricao || '').trim();
    const anexosAtiv = Array.isArray(a.anexos) ? a.anexos : [];
    const anexoEnd = anexosAtiv
      .map((x) => `<span class="a2-badge a2-badge--anexo">Anexo ${esc(String(x))}</span>`)
      .join('');
    const badgeFr = a.fator_r
      ? ' <span class="a2-badge a2-badge--fator-r">Fator R</span>'
      : '';
    const badgePri = a.principal
      ? ' <span class="a2-badge a2-badge--pri">Principal</span>'
      : '';
    // Ordem numa linha: CNAE — nome + anexo + Fator R (se houver)
    const partes = [];
    if (cod) partes.push(`<b class="a2-cod">${esc(cod)}</b>`);
    if (desc) partes.push(`<b class="a2-nome">${esc(desc)}</b>`);
    const meio = partes.length ? partes.join(' — ') : '—';
    return `<li>${meio}${anexoEnd ? ` ${anexoEnd}` : ''}${badgeFr}${badgePri}</li>`;
  }).join('');

  return `<div class="wide a2-ativs"><span class="a2-lbl">Atividades</span><ul class="a2-ativ-list">${itens}</ul></div>`;
}

/**
 * @param {{ empresa?: object }} ctx
 */
function render(ctx = {}) {
  const emp = ctx.empresa;
  if (!emp) {
    return `<div class="bloco bloco-A2" data-bloco="A2">
  <div class="sec"><div class="sec-h"><div class="bar"></div><h2>Sua empresa</h2></div>
    <p class="txt">Empresa não carregada.</p>
  </div></div>`;
  }

  const pasta = emp.pasta || emp.raw?.numero_pasta || emp.raw?.pasta || null;

  return `<div class="bloco bloco-A2" data-bloco="A2">
  <div class="sec">
    <div class="sec-h"><div class="bar"></div><h2>Sua empresa</h2></div>
    <div class="apres">
      <div><span class="a2-lbl">Razão social</span><b>${esc(emp.razao || emp.nome || '—')}</b></div>
      <div><span class="a2-lbl">CNPJ</span><b>${fmtCnpj(emp.cnpj)}</b></div>
      <div><span class="a2-lbl">Regime</span><b class="a2-regime">${regimeHtml(emp)}</b></div>
      <div><span class="a2-lbl">Município</span><b>${esc(municipioTxt(emp))}</b></div>
      ${pasta ? `<div><span class="a2-lbl">Pasta</span><b>${esc(String(pasta))}</b></div>` : ''}
      ${atividadesHtml(emp)}
    </div>
  </div>
</div>`;
}

module.exports = { META, render, fmtCnpj, rotuloRegime, regimeHtml };
