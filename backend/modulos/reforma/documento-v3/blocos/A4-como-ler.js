/**
 * Bloco A4 — guia editorial de leitura do estudo.
 *
 * Não interpreta dados nem consulta o Motor. Explica, na ordem real do Documento
 * V3, como o contador deve ler evidências, enquadramento, simulação e créditos.
 */
'use strict';

const { familiaRegime } = require('../situacao-atual-v3');

const META = {
  id: 'A4',
  titulo: 'Como ler este estudo',
  descricao: 'Sumário editorial da ordem, dos cenários e das condições jurídicas',
};

const ETAPAS = [
  ['1', 'Confira a empresa e os documentos', 'Cadastro, notas de entrada e saída, atividades, NCMs e códigos de serviço formam a evidência usada no estudo.'],
  ['2', 'Entenda a situação atual', 'RBT12, anexo, faixa, alíquota efetiva, DAS e sua composição mostram como a empresa está hoje.'],
  ['3', 'Leia o enquadramento jurídico', 'A base auditada indica regra geral, redutor, alíquota zero ou dúvida, além do artigo e das condições que precisam ser confirmadas.'],
  ['4', 'Compare as simulações', 'A receita é separada por tratamento e artigo. Quando há condição jurídica, compare “com hipótese” e “sem hipótese”. São alternativas e não se somam.'],
  ['5', 'Avalie créditos e fundamentos', 'O crédito das compras é potencial e aparece com e sem aproveitamento. Ao final, fornecedores, metodologia e texto legal permitem revisar a conclusão.'],
];

const ETAPA_ATUAL_LP = [
  '2',
  'Entenda a situação atual',
  'RBT12, presunção da Lei 9.249 e tributos atuais (IRPJ, CSLL, PIS, Cofins, ISS, ICMS, IPI) mostram como a empresa está hoje. Não há DAS neste regime.',
];

function etapasDoRegime(ctx = {}) {
  if (familiaRegime(ctx.empresa) !== 'lucro_presumido') return ETAPAS;
  return [ETAPAS[0], ETAPA_ATUAL_LP, ...ETAPAS.slice(2)];
}

function render(ctx = {}) {
  const etapas = etapasDoRegime(ctx).map(([n, titulo, texto]) => `<div class="a4-etapa">
    <div class="a4-etapa__n">${n}</div>
    <div><div class="a4-etapa__t">${titulo}</div><div class="a4-etapa__p">${texto}</div></div>
  </div>`).join('');
  return `<div class="rt3-bloco bloco-A4" data-bloco="A4">
    <div class="sec">
      <div class="a4-cap">Como ler este estudo</div>
      <hr class="a4-cap-rule">
      <p class="a4-lead">Este documento transforma os dados fiscais da empresa em um estudo da Reforma Tributária. Leia na ordem abaixo: primeiro os fatos, depois o enquadramento, os cenários e, por último, os créditos e a lei.</p>
      <div class="a4-etapas">${etapas}</div>
      <div class="a4-legenda">
        <div><span class="a4-sinal a4-sinal--geral"></span><b>Regra geral</b><small>Sem tratamento específico.</small></div>
        <div><span class="a4-sinal a4-sinal--beneficio"></span><b>Benefício identificado</b><small>Redutor ou alíquota zero previsto na lei.</small></div>
        <div><span class="a4-sinal a4-sinal--condicao"></span><b>Condição ou dúvida</b><small>Exige confirmação profissional e documental.</small></div>
      </div>
      <div class="a4-chave">
        <div><b>Com hipótese jurídica</b><span>Simula a condição legal atendida.</span></div>
        <div><b>Sem hipótese jurídica</b><span>Mostra o caminho conservador se a condição não for comprovada.</span></div>
        <div><b>Com crédito potencial</b><span>Estima o efeito das entradas elegíveis; não é crédito apurado.</span></div>
      </div>
      <div class="a4-aviso"><b>Importante:</b> os caminhos apresentados são comparações sobre a mesma receita. Não some cenários, anexos alternativos ou resultados com e sem hipótese. O estudo orienta a análise do contador e não substitui a apuração nem a comprovação da operação.</div>
    </div>
  </div>`;
}

function css() {
  return `
/* Guia em fluxo contínuo; protege somente títulos e cartões, não a seção inteira. */
.bloco-A4 .a4-cap,.bloco-A4 .a4-cap-rule,.bloco-A4 .a4-lead{break-after:avoid}
.bloco-A4 .a4-legenda,.bloco-A4 .a4-chave,.bloco-A4 .a4-aviso{break-inside:avoid}
.bloco-A4 .a4-cap{font-size:19px;line-height:1.2;text-align:center;font-weight:800;color:var(--title-safe,var(--ink,#1f2733));margin:4px 0 7px}
.bloco-A4 .a4-cap-rule{border:0;border-top:1.5px solid var(--brand,var(--navy,#15223f));margin:0 auto 13px;width:220px}
.bloco-A4 .a4-lead{max-width:660px;margin:0 auto 14px;text-align:center;font-size:10.5px;line-height:1.5;color:var(--muted,#5a6473)}
.bloco-A4 .a4-etapas{display:grid;gap:7px;margin:0 0 12px}
.bloco-A4 .a4-etapa{display:grid;grid-template-columns:28px minmax(0,1fr);gap:9px;align-items:start;padding:8px 10px;border:1px solid var(--line,#e1e5eb);border-radius:7px;background:#fbfcfd;break-inside:avoid}
.bloco-A4 .a4-etapa__n{display:flex;align-items:center;justify-content:center;width:25px;height:25px;border-radius:50%;background:var(--brand,var(--navy,#15223f));color:#fff;font-size:10px;font-weight:800}
.bloco-A4 .a4-etapa__t{font-size:10.5px;font-weight:800;color:var(--ink,#1f2733);margin:0 0 2px}
.bloco-A4 .a4-etapa__p{font-size:8.5px;line-height:1.4;color:var(--muted,#5a6473)}
.bloco-A4 .a4-legenda{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:7px;margin:0 0 9px}
.bloco-A4 .a4-legenda>div{position:relative;padding:8px 8px 8px 19px;border:1px solid var(--line,#e1e5eb);border-radius:6px;background:#fff}
.bloco-A4 .a4-legenda b,.bloco-A4 .a4-legenda small{display:block}.bloco-A4 .a4-legenda b{font-size:8.5px;color:var(--ink,#1f2733)}.bloco-A4 .a4-legenda small{font-size:7px;line-height:1.3;color:var(--muted,#5a6473);margin-top:2px}
.bloco-A4 .a4-sinal{position:absolute;left:8px;top:10px;width:5px;height:24px;border-radius:4px}.bloco-A4 .a4-sinal--geral{background:#4f8fc4}.bloco-A4 .a4-sinal--beneficio{background:#42a66d}.bloco-A4 .a4-sinal--condicao{background:#d0ad32}
.bloco-A4 .a4-chave{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));border:1px solid var(--line,#e1e5eb);border-radius:7px;overflow:hidden;margin:0 0 10px}
.bloco-A4 .a4-chave>div{padding:8px 9px;border-right:1px solid var(--line,#e1e5eb);background:#f6f8fa}.bloco-A4 .a4-chave>div:last-child{border-right:0}.bloco-A4 .a4-chave b,.bloco-A4 .a4-chave span{display:block}.bloco-A4 .a4-chave b{font-size:8px;color:var(--ink,#1f2733);margin-bottom:3px}.bloco-A4 .a4-chave span{font-size:7px;line-height:1.35;color:var(--muted,#5a6473)}
.bloco-A4 .a4-aviso{padding:9px 11px;border-left:4px solid var(--gold,#c6a23a);background:#fff9e9;font-size:8px;line-height:1.45;color:#4b5565;border-radius:0 6px 6px 0}.bloco-A4 .a4-aviso b{color:#1f2733}
`.trim();
}

module.exports = { META, render, css, ETAPAS, etapasDoRegime };
