/**
 * Bloco R1 - regimes especiais que exigem analise individual.
 *
 * Conteudo editorial fixo. Nao consulta nem interpreta o Motor V3 e nao
 * participa de classificacao, fator ou calculo. A finalidade e impedir que
 * hipoteses sem seletor fiscal seguro desaparecam do estudo entregue.
 */
'use strict';

const META = {
  id: 'R1',
  titulo: 'Regimes especiais que exigem análise individual',
  descricao: 'Hipóteses legais sem identificação automática segura por código fiscal',
};

const HIPOTESES = Object.freeze([
  ['137', 'Produtos in natura e serviços ambientais ou florestais', 'Redução de 60%'],
  ['140', 'Comunicação institucional destinada à administração pública', 'Redução de 60%'],
  ['156', 'Pesquisa e desenvolvimento por ICT sem fins lucrativos', 'Alíquota zero'],
  ['181', 'Serviços financeiros', 'Regime específico, sem redutor único'],
  ['234', 'Planos de assistência à saúde', 'Redução de 60%'],
  ['244', 'Concursos, loterias, apostas e fantasy sport', 'Regime específico'],
  ['253', 'Locação residencial por prazo não superior a 90 dias', 'Redução de 40%, se equiparada à hotelaria'],
  ['271', 'Sociedades cooperativas', 'Possibilidade de alíquota zero, sujeita a opção e requisitos'],
  ['292', 'Sociedade Anônima do Futebol - SAF', 'Regime específico'],
  ['297', 'Operações alcançadas por tratado ou convenção internacional', 'Tratamento conforme o instrumento aplicável'],
  ['308', 'Educação superior vinculada ao Prouni', 'Alíquota zero da CBS'],
]);

const VERIFICACOES = Object.freeze([
  'natureza efetiva da operação',
  'partes envolvidas e destinação',
  'contratos e documentos comprobatórios',
  'opção, registro ou credenciamento exigido',
  'vigência e demais condições previstas na lei',
]);

function render() {
  const linhas = HIPOTESES.map(([artigo, hipotese, efeito]) => `<tr>
    <td class="r1-art">Art. ${artigo}</td>
    <td>${hipotese}</td>
    <td>${efeito}</td>
  </tr>`).join('');
  const verificacoes = VERIFICACOES.map((item) => `<li>${item}</li>`).join('');

  return `<div class="rt3-bloco bloco-R1 rt3-quebra" data-bloco="R1">
    <div class="sec r1-sec">
      <div class="r1-cap">Regimes especiais que exigem análise individual</div>
      <hr class="r1-cap-rule">
      <p class="r1-lead">A LC 214/2025 contém tratamentos que não podem ser identificados com segurança apenas pelo CNAE, NCM, NBS ou código de serviço. Nenhuma das hipóteses abaixo foi aplicada automaticamente ao cálculo deste estudo. Cabe ao contador avaliar a operação e comprovar os requisitos legais.</p>
      <div class="r1-table-wrap">
        <table class="r1-table">
          <thead><tr><th>Artigo</th><th>Hipótese para análise</th><th>Efeito possível</th></tr></thead>
          <tbody>${linhas}</tbody>
        </table>
      </div>
      <div class="r1-uso">
        <div class="r1-uso__titulo">Como usar esta relação</div>
        <p>Se a empresa realizar alguma dessas operações, confirme:</p>
        <ul>${verificacoes}</ul>
      </div>
      <div class="r1-aviso"><b>Atenção:</b> esta seção é informativa. Nenhum benefício ou regime especial listado acima foi incluído automaticamente na simulação. Consulte o artigo correspondente no Leitor de Lei antes de concluir o enquadramento.</div>
    </div>
  </div>`;
}

function css() {
  return `
.bloco-R1{break-before:page}
.bloco-R1 .r1-cap{font-size:19px;line-height:1.2;text-align:center;font-weight:800;color:var(--title-safe,var(--ink,#1f2733));margin:4px 0 7px}
.bloco-R1 .r1-cap-rule{border:0;border-top:1.5px solid var(--brand,var(--navy,#15223f));margin:0 auto 13px;width:310px}
.bloco-R1 .r1-lead{max-width:690px;margin:0 auto 14px;text-align:center;font-size:9.5px;line-height:1.5;color:var(--muted,#5a6473)}
.bloco-R1 .r1-table-wrap{border:1px solid var(--line,#e1e5eb);border-radius:7px;overflow:hidden}
.bloco-R1 .r1-table{width:100%;border-collapse:collapse;table-layout:fixed}
.bloco-R1 .r1-table th{padding:7px 8px;text-align:left;background:var(--brand,var(--navy,#15223f));color:#fff;font-size:8px;text-transform:uppercase;letter-spacing:.02em}
.bloco-R1 .r1-table th:first-child{width:72px}.bloco-R1 .r1-table th:last-child{width:205px}
.bloco-R1 .r1-table td{padding:6px 8px;border-top:1px solid var(--line,#e1e5eb);vertical-align:top;font-size:8px;line-height:1.35;color:var(--ink,#1f2733);background:#fff}
.bloco-R1 .r1-table tr{break-inside:avoid}.bloco-R1 .r1-art{font-weight:800;white-space:nowrap}
.bloco-R1 .r1-uso{margin-top:12px;padding:10px 12px;border:1px solid var(--line,#e1e5eb);border-radius:7px;background:#fbfcfd;break-inside:avoid}
.bloco-R1 .r1-uso__titulo{font-size:10px;font-weight:800;color:var(--ink,#1f2733);margin-bottom:4px}.bloco-R1 .r1-uso p{margin:0 0 5px;font-size:8px;color:var(--muted,#5a6473)}
.bloco-R1 .r1-uso ul{display:grid;grid-template-columns:1fr 1fr;gap:4px 24px;margin:0;padding-left:16px}.bloco-R1 .r1-uso li{font-size:8px;line-height:1.35;color:var(--ink,#1f2733)}
.bloco-R1 .r1-aviso{margin-top:10px;padding:9px 11px;border-left:4px solid var(--gold,#c6a23a);background:#fff9e9;font-size:8px;line-height:1.45;color:#4b5565;border-radius:0 6px 6px 0;break-inside:avoid}.bloco-R1 .r1-aviso b{color:#1f2733}
`.trim();
}

module.exports = { META, HIPOTESES, VERIFICACOES, render, css };
