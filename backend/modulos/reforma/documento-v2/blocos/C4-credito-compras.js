/**
 * Bloco C4 — Crédito nas compras + híbrido com crédito (após C3).
 * Matriz estimativa · casca = C2 (`renderCascaHtml`) com com|sem crédito.
 */
'use strict';

const reformaReceita = require('../../reforma-receita.service');
const reformaSim = require('../../reforma-simulacao.service');
const { esc } = require('../tema');
const C2 = require('./C2-simulacao');

const META = {
  id: 'C4',
  titulo: 'Crédito nas compras',
  descricao: 'Estimativa IBS/CBS + híbrido com crédito (casca = C2)',
};

const LEG = 'Projeção baseada nas notas tomadas da janela RBT12. <b>Conservador</b>: somente Lucro Real/Presumido identificados. <b>Provável</b>: inclui 50% da base com regime ainda incerto. <b>Potencial máximo</b>: inclui 100% dessa base incerta. Simples/MEI não entram enquanto não houver valor fiscal mensurável.';

function fBRL(n) {
  return C2.fBRL(n);
}

function fBRL2(n) {
  return (Number(n) || 0).toLocaleString('pt-BR', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
}

function fPct(n) {
  return C2.fPct(n);
}

function dinheiroMes(custoAnual) {
  return C2.dinheiroMes(custoAnual);
}

const CENARIOS = [
  { chave: 'conservador', titulo: 'Conservador', nota: 'Regime regular identificado', classe: 'c4-cenario--conservador' },
  { chave: 'provavel', titulo: 'Provável', nota: 'Inclui parte da base incerta', classe: 'c4-cenario--provavel' },
  { chave: 'potencial', titulo: 'Potencial máximo', nota: 'Teto teórico, não promessa', classe: 'c4-cenario--potencial' },
];

function matrizHtml(cred) {
  if (!cred || cred.semNotas) {
    return `<div class="reco-clientes reco-credito-compras">
      <div class="reco-clientes__t">Estimativa de crédito nas compras (IBS/CBS)</div>
      <p class="txt muted">Não há notas tomadas na janela RBT12 para estimar crédito.</p>
    </div>`;
  }
  if (!cred.temCredito) {
    return `<div class="reco-clientes reco-credito-compras">
      <div class="reco-clientes__t">Estimativa de crédito nas compras (IBS/CBS)</div>
      <p class="txt">Há notas tomadas, mas nenhum fornecedor classificado como Presumido/Real na janela. Compras de Simples/MEI não geram o crédito cheio desta tabela.</p>
    </div>`;
  }

  const rates = cred.rates || [];
  const headAnos = rates.map((r) =>
    `<th class="r">${r.ano}<br><span class="fase">${esc(fPct(r.ratePct))}</span></th>`
  ).join('');
  const rows = (cred.linhas || []).map((l, i) => {
    const cells = rates.map((r) =>
      `<td class="r">${fBRL2(l.creditos?.[r.ano] || 0)}</td>`
    ).join('');
    return `<tr>
      <td class="n">${i + 1}</td>
      <td class="nome">${esc(l.nome)}</td>
      <td class="r">${fBRL2(l.compra12m)}</td>
      <td>${esc(l.regimeLabel || '—')}</td>
      ${cells}
    </tr>`;
  }).join('');
  const tot = cred.totais || [];
  const totCells = rates.map((r) => {
    const t = tot.find((x) => x.ano === r.ano);
    return `<td class="r"><b>${fBRL2(t?.valor || 0)}</b></td>`;
  }).join('');
  const medCells = rates.map((r) => {
    const t = tot.find((x) => x.ano === r.ano);
    return `<td class="r">${fBRL2(t?.mediaMensal || 0)}</td>`;
  }).join('');

  return `<div class="reco-clientes reco-credito-compras">
    <div class="reco-clientes__t">Base potencial de crédito nas compras (IBS/CBS)</div>
    <div class="satable-wrap satable-wrap--credito"><table class="satable satable--tom satable--credito">
      <thead><tr>
        <th class="n">#</th><th>Fornecedor</th><th class="r">Compra 12m</th><th>Regime</th>${headAnos}
      </tr></thead>
      <tbody>${rows}
        <tr class="credito-tot"><td></td><td class="nome"><b>Total</b></td><td class="r"><b>${fBRL2(cred.totalCompra12m)}</b></td><td></td>${totCells}</tr>
        <tr class="credito-med"><td></td><td class="nome">Média mensal</td><td></td><td></td>${medCells}</tr>
      </tbody>
    </table></div>
    <div class="leg">${LEG}</div>
  </div>`;
}

function htmlComparacaoCredito(custoComAnual, custoSemAnual) {
  const comMes = dinheiroMes(custoComAnual);
  const semMes = dinheiroMes(custoSemAnual);
  if (comMes == null) return '—';
  if (semMes == null || custoSemAnual == null) return fBRL(comMes);
  const sem = Number(custoSemAnual) || 0;
  const com = Number(custoComAnual) || 0;
  let redTxt = ' (0%)';
  let clsCom = 'sim-cred--igual';
  let clsSem = 'sim-cred--igual';
  if (sem > 0) {
    const red = reformaReceita.round2(((sem - com) / sem) * 100);
    if (red > 0.005) {
      redTxt = ` (−${fPct(red)})`;
      clsCom = 'sim-cred--menor';
      clsSem = 'sim-cred--maior';
    } else if (red < -0.005) {
      redTxt = ` (+${fPct(Math.abs(red))})`;
      clsCom = 'sim-cred--maior';
      clsSem = 'sim-cred--menor';
    }
  } else if (com < sem) {
    clsCom = 'sim-cred--menor';
    clsSem = 'sim-cred--maior';
  } else if (com > sem) {
    clsCom = 'sim-cred--maior';
    clsSem = 'sim-cred--menor';
  }
  return `<span class="sim-com-cred ${clsCom}">${fBRL(comMes)}</span>`
    + ` <span class="sim-sep">|</span> `
    + `<span class="sim-sem-cred ${clsSem}">sem créd. ${fBRL(semMes)}${redTxt}</span>`;
}

function cellHibridoCredito(row) {
  if (!row || !row.hibridoDisponivel) {
    return '<td class="cell-aliq-val"><span class="val">—</span></td>';
  }
  const aliq = C2.aliqHibrido(row);
  const valorHtml = (row.custoHibridoSemCredito != null)
    ? htmlComparacaoCredito(row.custoHibridoAbsorve, row.custoHibridoSemCredito)
    : fBRL(dinheiroMes(row.custoHibridoAbsorve));
  const aliqSpan = aliq ? `<span class="aliq">${aliq}</span>` : '';
  return `<td class="cell-aliq-val">${aliqSpan}<span class="val">${valorHtml}</span></td>`;
}

function tabelaAnosComCredito(anos, dasAliq) {
  if (!anos?.length) return '';
  const rows = anos.map((a) => {
    const normalMes = dinheiroMes(a.custoNormal);
    const cur = a.ano === 2033 ? ' cur' : '';
    return `<tr class="${cur}">
      <td class="col-ano"><b>${a.ano}</b> <span class="fase">${esc(a.fase || '')}</span></td>
      <td class="cell-aliq-val"><span class="aliq">DAS ${dasAliq}</span><span class="val">${normalMes != null ? fBRL(normalMes) : '—'}</span></td>
      ${cellHibridoCredito(a)}
    </tr>`;
  }).join('');
  return `<div class="satable-wrap"><table class="satable satable--sim">
    <thead><tr>
      <th class="col-ano">Ano</th>
      <th>Simples normal</th>
      <th>Híbrido — provável | sem créditos</th>
    </tr></thead>
    <tbody>${rows}</tbody>
  </table></div>`;
}

/** Fatias rateiam por receita; totais/cenários = share 1 (caminhos alternativos). */
function aplicarCreditoNosPacks(packs, creditoPorAno, { ratear } = {}) {
  const list = (packs || []).filter((p) => (p.anos || []).length);
  if (!list.length) return [];
  const denom = ratear
    ? list.reduce((s, p) => s + (Number(p.receitaMes) || 0), 0) || 1
    : null;
  return list.map((p) => {
    const recAnual = reformaReceita.round2((Number(p.receitaMes) || 0) * 12);
    const share = ratear ? ((Number(p.receitaMes) || 0) / denom) : 1;
    const anos = reformaSim.anosParaHtmlComCreditoTomado(p.anos || [], {
      receitaAnual: recAnual,
      creditoPorAno,
      share,
    });
    return { ...p, anos };
  });
}

function simulacaoComCredito(simulacao, creditoTomado, creditoPorAnoOverride = null) {
  if (!creditoTomado?.temCredito || !simulacao || !simulacao.caso) return null;
  const creditoPorAno = creditoPorAnoOverride || creditoTomado.creditoPorAno || {};
  const fatias = aplicarCreditoNosPacks(simulacao.packsFatias || [], creditoPorAno, { ratear: true });
  const totais = aplicarCreditoNosPacks(simulacao.packsTotais || [], creditoPorAno, { ratear: false });
  if (!fatias.length && !totais.length) return null;
  return {
    ...simulacao,
    packsFatias: fatias,
    packsTotais: totais,
  };
}

function resumoCenariosHtml(simulacao, creditoTomado) {
  if (!creditoTomado?.temCredito) return '';
  const cenarios = creditoTomado?.cenariosCredito || {};
  const cards = CENARIOS.map((meta) => {
    const c = cenarios[meta.chave];
    if (!c) return '';
    const data = simulacaoComCredito(simulacao, creditoTomado, c.creditoPorAno);
    const pack = data?.packsTotais?.[0] || data?.packsFatias?.[0];
    const ano = pack?.anos?.find((a) => a.ano === 2033);
    const carga = dinheiroMes(ano?.custoHibridoAbsorve);
    const credito = (Number(c.creditoPorAno?.[2033]) || 0) / 12;
    return `<div class="c4-cenario ${meta.classe}">
      <div class="c4-cenario__nome">${meta.titulo}</div>
      <div class="c4-cenario__valor">${carga == null ? '—' : fBRL(carga)} <span>/ mês</span></div>
      <div class="c4-cenario__base">Crédito projetado: ${fBRL(credito)}/mês</div>
      <div class="c4-cenario__nota">${meta.nota}</div>
    </div>`;
  }).join('');
  if (!cards) return '';
  const versao = esc(creditoTomado?.metodologia?.versao || '2026.08-v1');
  return `<div class="c4-cenarios-wrap">
    <div class="c4-cenarios__top"><b>Faixa de estimativa — cenário 2033</b><span>Metodologia ${versao}</span></div>
    <div class="c4-cenarios">${cards}</div>
    <div class="c4-aviso"><b>Estudo preliminar.</b> Não representa apuração, promessa de economia ou alíquota definitiva. O resultado será substituído progressivamente pelo IBS/CBS destacado, NCM, cClassTrib, elegibilidade da operação e regime efetivo do fornecedor.</div>
  </div>`;
}

/** Linha da tabela "o que fazemos com cada fornecedor". */
function linhaFornecedor(tipo, tratamento, porque) {
  return `<tr><td>${tipo}</td><td>${tratamento}</td><td>${porque}</td></tr>`;
}

/**
 * Quadro "Como calculamos este crédito" — fórmula, alíquota, tratamento por fornecedor,
 * base jurídica e o que ainda falta. Fica entre a faixa de estimativa e a simulação
 * detalhada, para o leitor validar o resultado de baixo com a tese de cima.
 */
function metodologiaHtml(creditoTomado) {
  if (!creditoTomado?.temCredito) return '';
  const params = reformaSim.getParams();
  const ref = params.aliquota_referencia || {};
  const cbs = Number(ref.cbs) || 0;
  const ibs = Number(ref.ibs) || 0;
  const total = Number(ref.total) || reformaReceita.round2(cbs + ibs);
  const estimada = String(ref.status || '').toLowerCase() === 'estimativa';
  const rates = (creditoTomado.rates || []).filter((r) => Number(r.ratePct) > 0);
  const pri = rates[0];
  const ult = rates[rates.length - 1];
  const versao = esc(creditoTomado?.metodologia?.versao || '2026.08-v1');

  const simples = creditoTomado.creditoSimples || {};
  const premCompra = simples.premissa?.compra;
  const premServico = simples.premissa?.servico;
  const pctSimples2033 = premCompra?.porAno?.[ult?.ano];
  const trataSimples = simples.base12m > 0.005
    ? `${fPct(pctSimples2033 || 0)} do valor da nota em ${ult?.ano || 2033}`
    : 'crédito próprio, menor';

  return `<div class="c4-metodo">
    <div class="c4-metodo__top"><b>Como calculamos este crédito</b><span>Metodologia ${versao}</span></div>

    <div class="c4-metodo__item">
      <div class="c4-metodo__k">A fórmula</div>
      <div class="c4-metodo__v"><b>Crédito do ano = valor comprado nos últimos 12 meses × alíquota de IBS/CBS daquele ano.</b>
      O crédito abate apenas a parte de IBS/CBS. Não reduz IRPJ, CSLL, CPP nem a parcela de ICMS/ISS que permanece no Simples.</div>
    </div>

    <div class="c4-metodo__item">
      <div class="c4-metodo__k">A alíquota que usamos</div>
      <div class="c4-metodo__v">CBS ${fPct(cbs)} + IBS ${fPct(ibs)} = <b>${fPct(total)}</b> no regime pleno.
      ${pri && ult && pri.ano !== ult.ano
        ? `Nos anos de transição é menor: de <b>${fPct(pri.ratePct)}</b> em ${pri.ano} a <b>${fPct(ult.ratePct)}</b> em ${ult.ano}.`
        : ''}
      ${estimada
        ? ' <b>Esta alíquota de referência ainda não foi fixada pelo Senado</b> — usamos a estimativa em discussão. Se a alíquota final for outra, todos os valores desta seção mudam na mesma proporção.'
        : ''}</div>
    </div>

    <div class="c4-metodo__item">
      <div class="c4-metodo__k">O que fazemos com cada fornecedor</div>
      <div class="satable-wrap"><table class="satable satable--tom c4-metodo__tab">
        <thead><tr><th>Fornecedor</th><th>Crédito estimado</th><th>Por quê</th></tr></thead>
        <tbody>
          ${linhaFornecedor('Lucro Real ou Presumido', 'Alíquota cheia, integral', 'A alíquota de referência é a mesma para todos os contribuintes do regime regular.')}
          ${linhaFornecedor('Regime não identificado', 'Alíquota cheia, metade da base', 'A consulta não retornou o regime. Entra com peso reduzido no cenário provável, e integralmente só no potencial máximo.')}
          ${linhaFornecedor('Simples Nacional', `${trataSimples}`, 'A lei garante o crédito, mas no valor que o fornecedor recolheu — não na alíquota cheia. Ver a observação abaixo.')}
          ${linhaFornecedor('MEI', 'Sem crédito', 'O crédito na compra de optante do Simples é calculado pela alíquota dos Anexos I a V da LC 123 (art. 23, § 2º). O MEI não é tributado por esses anexos: recolhe IBS e CBS em <b>valores fixos</b> do Anexo VII (art. 18-A, § 3º, V, “d”). Sem alíquota nos Anexos I a V, não há base de cálculo definida para o crédito.')}
          ${linhaFornecedor('Imune ou isento', 'Sem crédito', 'Não há tributo na origem para ser creditado.')}
        </tbody>
      </table></div>
    </div>

    ${simples.base12m > 0.005 ? `<div class="c4-metodo__item">
      <div class="c4-metodo__k">Por que o crédito do Simples é estimado por faixa</div>
      <div class="c4-metodo__v">A lei manda creditar a compra de optante do Simples pelo valor de IBS/CBS que
      <b>aquele fornecedor</b> recolheu. Esse valor depende do faturamento anual dele — quanto maior o fornecedor,
      maior a alíquota do Simples e maior o crédito que ele repassa. <b>O faturamento do fornecedor não é uma
      informação que tenhamos como levantar ou estimar:</b> ela só existirá quando vier declarada na própria nota.
      Enquanto isso, adotamos a <b>faixa inicial</b> como referência — a mais conservadora, que produz o menor crédito —
      aplicando o Anexo ${esc(premCompra?.anexo || 'I')} às compras de mercadoria e o Anexo ${esc(premServico?.anexo || 'III')} aos serviços tomados.
      É a mesma premissa de faixa já usada na composição do DAS desta análise. Se os fornecedores forem maiores que
      a faixa inicial, o crédito real será <b>maior</b> do que o mostrado aqui.</div>
    </div>` : ''}

    <div class="c4-metodo__falta">
      <b>O que precisamos e ainda não temos: o destaque de IBS e CBS na nota.</b>
      O crédito correto é o valor de IBS e de CBS <b>destacado em cada documento fiscal</b> e efetivamente pago pelo
      fornecedor. Hoje as notas ainda não trazem esse destaque, então trabalhamos com o valor total do documento e a
      alíquota de referência — por isso tudo nesta seção é <b>estimativa</b>, e não apuração. Também não conseguimos,
      sem o destaque, confirmar a base do tributo, o pagamento pelo fornecedor, nem separar o que é uso ou consumo
      pessoal. Assim que o destaque existir na nota, esta seção deixa de ser projeção e passa a ser cálculo.
    </div>

    <div class="c4-metodo__lei">
      <div class="c4-metodo__k">Base jurídica</div>
      <ul>
        <li><b>LC 214/2025, art. 47</b> — dá o direito ao crédito e define seu valor: o IBS e a CBS <b>destacados no documento fiscal</b> e efetivamente extintos. O § 3º e o § 9º, II, estendem o crédito às compras de optante do Simples Nacional, no montante devido por aquele regime.</li>
        <li><b>LC 214/2025, art. 48</b> — dispensa a comprovação de extinção quando não houve nem recolhimento na liquidação financeira (split payment) nem recolhimento pelo adquirente; nessa hipótese o crédito fica condicionado ao destaque dos valores corretos na nota.</li>
        <li><b>LC 214/2025, art. 53</b> — crédito não usado no mês não se perde: compensa nos períodos seguintes.</li>
        <li><b>LC 214/2025, art. 57</b> — define o que é uso ou consumo pessoal; é a única hipótese que o art. 47 exclui expressamente do crédito.</li>
        <li><b>LC 123/2006, art. 23, §§ 1º-A e 2º</b> — na compra de optante do Simples, o crédito equivale ao cobrado por aquele regime, calculado pelos percentuais dos <b>Anexos I a V</b> conforme a faixa do fornecedor, e <b>a alíquota será informada no documento fiscal</b>.</li>
        <li><b>LC 123/2006, art. 18-A, § 3º, V, “d”</b> — o MEI recolhe IBS e CBS em valores fixos do Anexo VII, fora dos Anexos I a V.</li>
      </ul>
    </div>
  </div>`;
}

function hibridoCreditoHtml(simulacao, creditoTomado) {
  const creditoProvavel = creditoTomado?.cenariosCredito?.provavel?.creditoPorAno;
  const data = simulacaoComCredito(simulacao, creditoTomado, creditoProvavel);
  if (!data) return '';

  const casca = C2.renderCascaHtml(data, {
    tabelaAnosHtml: tabelaAnosComCredito,
    introSufixo: 'Híbrido no cenário <b>provável | sem créditos</b>.',
    fatiasTitulo: '<b>Fatias</b> — mesma divisão da simulação (crédito rateado pela receita).',
    subAglutExtra: 'cenário <b>provável | sem créditos</b> · <b>não</b> muda a reco',
    omitLegenda: false,
    rodape: '<div class="leg">Valores <b>por mês</b>. Comparação: cenário <b>provável</b> <span class="sim-sep">|</span> <b>sem créditos</b>. O crédito é aplicado uma única vez. Cenários de anexo <b>não se somam</b>.</div>',
  });

  return `<div class="c4-hibrido">
    <div class="c4-hibrido__cap">Simulação detalhada — cenário provável</div>
    <hr class="c4-hibrido__rule">
    ${casca}
  </div>`;
}

/**
 * @param {{ creditoCompras?: object, simulacao?: object }} ctx
 */
function render(ctx = {}) {
  const cred = ctx.creditoCompras;
  const sim = ctx.simulacao;

  return `<div class="bloco bloco-C4" data-bloco="C4">
  <div class="sec">
    <div class="c4-cap">Crédito nas compras</div>
    <hr class="c4-cap-rule">
    <p class="txt">Estimativa com base nos fornecedores da janela RBT12 (fora do Simples/MEI).</p>
    ${matrizHtml(cred)}
    ${resumoCenariosHtml(sim, cred)}
    ${metodologiaHtml(cred)}
    ${hibridoCreditoHtml(sim, cred)}
  </div>
</div>`;
}

module.exports = { META, render, simulacaoComCredito, resumoCenariosHtml };
