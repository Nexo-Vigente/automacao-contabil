// ═══════════════════════════════════════════════════════════════════════════
// LEGADO V2 — CÓPIA INTEGRAL IMUTÁVEL
//
// Fonte: backend/modulos/reforma/documento-v2/blocos/C4-credito-compras.js
// Remover apenas o prefixo "// " reconstitui o arquivo byte a byte.
// Não é importado, não é executado: existe para auditar a conversão.
// ═══════════════════════════════════════════════════════════════════════════
// /**
//  * Bloco C4 — Crédito nas compras + híbrido com crédito (após C3).
// * Matriz estimativa · casca = C2 (`renderCascaHtml`) com com|sem crédito.
//  */
// 'use strict';
//
// const reformaReceita = require('../../reforma-receita.service');
// const reformaSim = require('../../reforma-simulacao.service');
// const { esc } = require('../tema');
// const C2 = require('./C2-simulacao');
//
// const META = {
//   id: 'C4',
//   titulo: 'Crédito nas compras',
//   descricao: 'Estimativa IBS/CBS + híbrido com crédito (casca = C2)',
// };
//
// const LEG = 'Projeção baseada nas notas tomadas da janela RBT12. <b>Conservador</b>: somente Lucro Real/Presumido identificados. <b>Provável</b>: inclui 50% da base com regime ainda incerto. <b>Potencial máximo</b>: inclui 100% dessa base incerta. Simples/MEI não entram enquanto não houver valor fiscal mensurável.';
//
// function fBRL(n) {
//   return C2.fBRL(n);
// }
//
// function fBRL2(n) {
//   return (Number(n) || 0).toLocaleString('pt-BR', {
//     minimumFractionDigits: 2,
//     maximumFractionDigits: 2,
//   });
// }
//
// function fPct(n) {
//   return C2.fPct(n);
// }
//
// function dinheiroMes(custoAnual) {
//   return C2.dinheiroMes(custoAnual);
// }
//
// const CENARIOS = [
//   { chave: 'conservador', titulo: 'Conservador', nota: 'Regime regular identificado', classe: 'c4-cenario--conservador' },
//   { chave: 'provavel', titulo: 'Provável', nota: 'Inclui parte da base incerta', classe: 'c4-cenario--provavel' },
//   { chave: 'potencial', titulo: 'Potencial máximo', nota: 'Teto teórico, não promessa', classe: 'c4-cenario--potencial' },
// ];
//
// function matrizHtml(cred) {
//   if (!cred || cred.semNotas) {
//     return `<div class="reco-clientes reco-credito-compras">
//       <div class="reco-clientes__t">Estimativa de crédito nas compras (IBS/CBS)</div>
//       <p class="txt muted">Não há notas tomadas na janela RBT12 para estimar crédito.</p>
//     </div>`;
//   }
//   if (!cred.temCredito) {
//     return `<div class="reco-clientes reco-credito-compras">
//       <div class="reco-clientes__t">Estimativa de crédito nas compras (IBS/CBS)</div>
//       <p class="txt">Há notas tomadas, mas nenhum fornecedor classificado como Presumido/Real na janela. Compras de Simples/MEI não geram o crédito cheio desta tabela.</p>
//     </div>`;
//   }
//
//   const rates = cred.rates || [];
//   const headAnos = rates.map((r) =>
//     `<th class="r">${r.ano}<br><span class="fase">${esc(fPct(r.ratePct))}</span></th>`
//   ).join('');
//   const rows = (cred.linhas || []).map((l, i) => {
//     const cells = rates.map((r) =>
//       `<td class="r">${fBRL2(l.creditos?.[r.ano] || 0)}</td>`
//     ).join('');
//     return `<tr>
//       <td class="n">${i + 1}</td>
//       <td class="nome">${esc(l.nome)}</td>
//       <td class="r">${fBRL2(l.compra12m)}</td>
//       <td>${esc(l.regimeLabel || '—')}</td>
//       ${cells}
//     </tr>`;
//   }).join('');
//   const tot = cred.totais || [];
//   const totCells = rates.map((r) => {
//     const t = tot.find((x) => x.ano === r.ano);
//     return `<td class="r"><b>${fBRL2(t?.valor || 0)}</b></td>`;
//   }).join('');
//   const medCells = rates.map((r) => {
//     const t = tot.find((x) => x.ano === r.ano);
//     return `<td class="r">${fBRL2(t?.mediaMensal || 0)}</td>`;
//   }).join('');
//
//   return `<div class="reco-clientes reco-credito-compras">
//     <div class="reco-clientes__t">Base potencial de crédito nas compras (IBS/CBS)</div>
//     <div class="satable-wrap satable-wrap--credito"><table class="satable satable--tom satable--credito">
//       <thead><tr>
//         <th class="n">#</th><th>Fornecedor</th><th class="r">Compra 12m</th><th>Regime</th>${headAnos}
//       </tr></thead>
//       <tbody>${rows}
//         <tr class="credito-tot"><td></td><td class="nome"><b>Total</b></td><td class="r"><b>${fBRL2(cred.totalCompra12m)}</b></td><td></td>${totCells}</tr>
//         <tr class="credito-med"><td></td><td class="nome">Média mensal</td><td></td><td></td>${medCells}</tr>
//       </tbody>
//     </table></div>
//     <div class="leg">${LEG}</div>
//   </div>`;
// }
//
// function htmlComparacaoCredito(custoComAnual, custoSemAnual) {
//   const comMes = dinheiroMes(custoComAnual);
//   const semMes = dinheiroMes(custoSemAnual);
//   if (comMes == null) return '—';
//   if (semMes == null || custoSemAnual == null) return fBRL(comMes);
//   const sem = Number(custoSemAnual) || 0;
//   const com = Number(custoComAnual) || 0;
//   let redTxt = ' (0%)';
//   let clsCom = 'sim-cred--igual';
//   let clsSem = 'sim-cred--igual';
//   if (sem > 0) {
//     const red = reformaReceita.round2(((sem - com) / sem) * 100);
//     if (red > 0.005) {
//       redTxt = ` (−${fPct(red)})`;
//       clsCom = 'sim-cred--menor';
//       clsSem = 'sim-cred--maior';
//     } else if (red < -0.005) {
//       redTxt = ` (+${fPct(Math.abs(red))})`;
//       clsCom = 'sim-cred--maior';
//       clsSem = 'sim-cred--menor';
//     }
//   } else if (com < sem) {
//     clsCom = 'sim-cred--menor';
//     clsSem = 'sim-cred--maior';
//   } else if (com > sem) {
//     clsCom = 'sim-cred--maior';
//     clsSem = 'sim-cred--menor';
//   }
//   return `<span class="sim-com-cred ${clsCom}">${fBRL(comMes)}</span>`
//     + ` <span class="sim-sep">|</span> `
//     + `<span class="sim-sem-cred ${clsSem}">sem créd. ${fBRL(semMes)}${redTxt}</span>`;
// }
//
// function cellHibridoCredito(row) {
//   if (!row || !row.hibridoDisponivel) {
//     return '<td class="cell-aliq-val"><span class="val">—</span></td>';
//   }
//   const aliq = C2.aliqHibrido(row);
//   const valorHtml = (row.custoHibridoSemCredito != null)
//     ? htmlComparacaoCredito(row.custoHibridoAbsorve, row.custoHibridoSemCredito)
//     : fBRL(dinheiroMes(row.custoHibridoAbsorve));
//   const aliqSpan = aliq ? `<span class="aliq">${aliq}</span>` : '';
//   return `<td class="cell-aliq-val">${aliqSpan}<span class="val">${valorHtml}</span></td>`;
// }
//
// function tabelaAnosComCredito(anos, dasAliq) {
//   if (!anos?.length) return '';
//   const rows = anos.map((a) => {
//     const normalMes = dinheiroMes(a.custoNormal);
//     const cur = a.ano === 2033 ? ' cur' : '';
//     return `<tr class="${cur}">
//       <td class="col-ano"><b>${a.ano}</b> <span class="fase">${esc(a.fase || '')}</span></td>
//       <td class="cell-aliq-val"><span class="aliq">DAS ${dasAliq}</span><span class="val">${normalMes != null ? fBRL(normalMes) : '—'}</span></td>
//       ${cellHibridoCredito(a)}
//     </tr>`;
//   }).join('');
//   return `<div class="satable-wrap"><table class="satable satable--sim">
//     <thead><tr>
//       <th class="col-ano">Ano</th>
//       <th>Simples normal</th>
//       <th>Híbrido — provável | sem créditos</th>
//     </tr></thead>
//     <tbody>${rows}</tbody>
//   </table></div>`;
// }
//
// /** Fatias rateiam por receita; totais/cenários = share 1 (caminhos alternativos). */
// function aplicarCreditoNosPacks(packs, creditoPorAno, { ratear } = {}) {
//   const list = (packs || []).filter((p) => (p.anos || []).length);
//   if (!list.length) return [];
//   const denom = ratear
//     ? list.reduce((s, p) => s + (Number(p.receitaMes) || 0), 0) || 1
//     : null;
//   return list.map((p) => {
//     const recAnual = reformaReceita.round2((Number(p.receitaMes) || 0) * 12);
//     const share = ratear ? ((Number(p.receitaMes) || 0) / denom) : 1;
//     const anos = reformaSim.anosParaHtmlComCreditoTomado(p.anos || [], {
//       receitaAnual: recAnual,
//       creditoPorAno,
//       share,
//     });
//     return { ...p, anos };
//   });
// }
//
// function simulacaoComCredito(simulacao, creditoTomado, creditoPorAnoOverride = null) {
//   if (!creditoTomado?.temCredito || !simulacao || !simulacao.caso) return null;
//   const creditoPorAno = creditoPorAnoOverride || creditoTomado.creditoPorAno || {};
//   const fatias = aplicarCreditoNosPacks(simulacao.packsFatias || [], creditoPorAno, { ratear: true });
//   const totais = aplicarCreditoNosPacks(simulacao.packsTotais || [], creditoPorAno, { ratear: false });
//   if (!fatias.length && !totais.length) return null;
//   return {
//     ...simulacao,
//     packsFatias: fatias,
//     packsTotais: totais,
//   };
// }
//
// function resumoCenariosHtml(simulacao, creditoTomado) {
//   if (!creditoTomado?.temCredito) return '';
//   const cenarios = creditoTomado?.cenariosCredito || {};
//   const cards = CENARIOS.map((meta) => {
//     const c = cenarios[meta.chave];
//     if (!c) return '';
//     const data = simulacaoComCredito(simulacao, creditoTomado, c.creditoPorAno);
//     const pack = data?.packsTotais?.[0] || data?.packsFatias?.[0];
//     const ano = pack?.anos?.find((a) => a.ano === 2033);
//     const carga = dinheiroMes(ano?.custoHibridoAbsorve);
//     const credito = (Number(c.creditoPorAno?.[2033]) || 0) / 12;
//     return `<div class="c4-cenario ${meta.classe}">
//       <div class="c4-cenario__nome">${meta.titulo}</div>
//       <div class="c4-cenario__valor">${carga == null ? '—' : fBRL(carga)} <span>/ mês</span></div>
//       <div class="c4-cenario__base">Crédito projetado: ${fBRL(credito)}/mês</div>
//       <div class="c4-cenario__nota">${meta.nota}</div>
//     </div>`;
//   }).join('');
//   if (!cards) return '';
//   const versao = esc(creditoTomado?.metodologia?.versao || '2026.08-v1');
//   return `<div class="c4-cenarios-wrap">
//     <div class="c4-cenarios__top"><b>Faixa de estimativa — cenário 2033</b><span>Metodologia ${versao}</span></div>
//     <div class="c4-cenarios">${cards}</div>
//     <div class="c4-aviso"><b>Estudo preliminar.</b> Não representa apuração, promessa de economia ou alíquota definitiva. O resultado será substituído progressivamente pelo IBS/CBS destacado, NCM, cClassTrib, elegibilidade da operação e regime efetivo do fornecedor.</div>
//   </div>`;
// }
//
// /** Linha da tabela "o que fazemos com cada fornecedor". */
// function linhaFornecedor(tipo, tratamento, porque) {
//   return `<tr><td>${tipo}</td><td>${tratamento}</td><td>${porque}</td></tr>`;
// }
//
// /**
//  * Quadro "Como calculamos este crédito" — fórmula, alíquota, tratamento por fornecedor,
//  * base jurídica e o que ainda falta. Fica entre a faixa de estimativa e a simulação
//  * detalhada, para o leitor validar o resultado de baixo com a tese de cima.
//  */
// function metodologiaHtml(creditoTomado) {
//   if (!creditoTomado?.temCredito) return '';
//   const params = reformaSim.getParams();
//   const ref = params.aliquota_referencia || {};
//   const cbs = Number(ref.cbs) || 0;
//   const ibs = Number(ref.ibs) || 0;
//   const total = Number(ref.total) || reformaReceita.round2(cbs + ibs);
//   const estimada = String(ref.status || '').toLowerCase() === 'estimativa';
//   const rates = (creditoTomado.rates || []).filter((r) => Number(r.ratePct) > 0);
//   const pri = rates[0];
//   const ult = rates[rates.length - 1];
//   const versao = esc(creditoTomado?.metodologia?.versao || '2026.08-v1');
//
//   const simples = creditoTomado.creditoSimples || {};
//   const premCompra = simples.premissa?.compra;
//   const premServico = simples.premissa?.servico;
//   const pctSimples2033 = premCompra?.porAno?.[ult?.ano];
//   const trataSimples = simples.base12m > 0.005
//     ? `${fPct(pctSimples2033 || 0)} do valor da nota em ${ult?.ano || 2033}`
//     : 'crédito próprio, menor';
//
//   return `<div class="c4-metodo">
//     <div class="c4-metodo__top"><b>Como calculamos este crédito</b><span>Metodologia ${versao}</span></div>
//
//     <div class="c4-metodo__item">
//       <div class="c4-metodo__k">A fórmula</div>
//       <div class="c4-metodo__v"><b>Crédito do ano = valor comprado nos últimos 12 meses × alíquota de IBS/CBS daquele ano.</b>
//       O crédito abate apenas a parte de IBS/CBS. Não reduz IRPJ, CSLL, CPP nem a parcela de ICMS/ISS que permanece no Simples.</div>
//     </div>
//
//     <div class="c4-metodo__item">
//       <div class="c4-metodo__k">A alíquota que usamos</div>
//       <div class="c4-metodo__v">CBS ${fPct(cbs)} + IBS ${fPct(ibs)} = <b>${fPct(total)}</b> no regime pleno.
//       ${pri && ult && pri.ano !== ult.ano
//         ? `Nos anos de transição é menor: de <b>${fPct(pri.ratePct)}</b> em ${pri.ano} a <b>${fPct(ult.ratePct)}</b> em ${ult.ano}.`
//         : ''}
//       ${estimada
//         ? ' <b>Esta alíquota de referência ainda não foi fixada pelo Senado</b> — usamos a estimativa em discussão. Se a alíquota final for outra, todos os valores desta seção mudam na mesma proporção.'
//         : ''}</div>
//     </div>
//
//     <div class="c4-metodo__item">
//       <div class="c4-metodo__k">O que fazemos com cada fornecedor</div>
//       <div class="satable-wrap"><table class="satable satable--tom c4-metodo__tab">
//         <thead><tr><th>Fornecedor</th><th>Crédito estimado</th><th>Por quê</th></tr></thead>
//         <tbody>
//           ${linhaFornecedor('Lucro Real ou Presumido', 'Alíquota cheia, integral', 'A alíquota de referência é a mesma para todos os contribuintes do regime regular.')}
//           ${linhaFornecedor('Regime não identificado', 'Alíquota cheia, metade da base', 'A consulta não retornou o regime. Entra com peso reduzido no cenário provável, e integralmente só no potencial máximo.')}
//           ${linhaFornecedor('Simples Nacional', `${trataSimples}`, 'A lei garante o crédito, mas no valor que o fornecedor recolheu — não na alíquota cheia. Ver a observação abaixo.')}
//           ${linhaFornecedor('MEI', 'Sem crédito', 'O crédito na compra de optante do Simples é calculado pela alíquota dos Anexos I a V da LC 123 (art. 23, § 2º). O MEI não é tributado por esses anexos: recolhe IBS e CBS em <b>valores fixos</b> do Anexo VII (art. 18-A, § 3º, V, “d”). Sem alíquota nos Anexos I a V, não há base de cálculo definida para o crédito.')}
//           ${linhaFornecedor('Imune ou isento', 'Sem crédito', 'Não há tributo na origem para ser creditado.')}
//         </tbody>
//       </table></div>
//     </div>
//
//     ${simples.base12m > 0.005 ? `<div class="c4-metodo__item">
//       <div class="c4-metodo__k">Por que o crédito do Simples é estimado por faixa</div>
//       <div class="c4-metodo__v">A lei manda creditar a compra de optante do Simples pelo valor de IBS/CBS que
//       <b>aquele fornecedor</b> recolheu. Esse valor depende do faturamento anual dele — quanto maior o fornecedor,
//       maior a alíquota do Simples e maior o crédito que ele repassa. <b>O faturamento do fornecedor não é uma
//       informação que tenhamos como levantar ou estimar:</b> ela só existirá quando vier declarada na própria nota.
//       Enquanto isso, adotamos a <b>faixa inicial</b> como referência — a mais conservadora, que produz o menor crédito —
//       aplicando o Anexo ${esc(premCompra?.anexo || 'I')} às compras de mercadoria e o Anexo ${esc(premServico?.anexo || 'III')} aos serviços tomados.
//       É a mesma premissa de faixa já usada na composição do DAS desta análise. Se os fornecedores forem maiores que
//       a faixa inicial, o crédito real será <b>maior</b> do que o mostrado aqui.</div>
//     </div>` : ''}
//
//     <div class="c4-metodo__falta">
//       <b>O que precisamos e ainda não temos: o destaque de IBS e CBS na nota.</b>
//       O crédito correto é o valor de IBS e de CBS <b>destacado em cada documento fiscal</b> e efetivamente pago pelo
//       fornecedor. Hoje as notas ainda não trazem esse destaque, então trabalhamos com o valor total do documento e a
//       alíquota de referência — por isso tudo nesta seção é <b>estimativa</b>, e não apuração. Também não conseguimos,
//       sem o destaque, confirmar a base do tributo, o pagamento pelo fornecedor, nem separar o que é uso ou consumo
//       pessoal. Assim que o destaque existir na nota, esta seção deixa de ser projeção e passa a ser cálculo.
//     </div>
//
//     <div class="c4-metodo__lei">
//       <div class="c4-metodo__k">Base jurídica</div>
//       <ul>
//         <li><b>LC 214/2025, art. 47</b> — dá o direito ao crédito e define seu valor: o IBS e a CBS <b>destacados no documento fiscal</b> e efetivamente extintos. O § 3º e o § 9º, II, estendem o crédito às compras de optante do Simples Nacional, no montante devido por aquele regime.</li>
//         <li><b>LC 214/2025, art. 48</b> — dispensa a comprovação de extinção quando não houve nem recolhimento na liquidação financeira (split payment) nem recolhimento pelo adquirente; nessa hipótese o crédito fica condicionado ao destaque dos valores corretos na nota.</li>
//         <li><b>LC 214/2025, art. 53</b> — crédito não usado no mês não se perde: compensa nos períodos seguintes.</li>
//         <li><b>LC 214/2025, art. 57</b> — define o que é uso ou consumo pessoal; é a única hipótese que o art. 47 exclui expressamente do crédito.</li>
//         <li><b>LC 123/2006, art. 23, §§ 1º-A e 2º</b> — na compra de optante do Simples, o crédito equivale ao cobrado por aquele regime, calculado pelos percentuais dos <b>Anexos I a V</b> conforme a faixa do fornecedor, e <b>a alíquota será informada no documento fiscal</b>.</li>
//         <li><b>LC 123/2006, art. 18-A, § 3º, V, “d”</b> — o MEI recolhe IBS e CBS em valores fixos do Anexo VII, fora dos Anexos I a V.</li>
//       </ul>
//     </div>
//   </div>`;
// }
//
// function hibridoCreditoHtml(simulacao, creditoTomado) {
//   const creditoProvavel = creditoTomado?.cenariosCredito?.provavel?.creditoPorAno;
//   const data = simulacaoComCredito(simulacao, creditoTomado, creditoProvavel);
//   if (!data) return '';
//
//   const casca = C2.renderCascaHtml(data, {
//     tabelaAnosHtml: tabelaAnosComCredito,
//     introSufixo: 'Híbrido no cenário <b>provável | sem créditos</b>.',
//     fatiasTitulo: '<b>Fatias</b> — mesma divisão da simulação (crédito rateado pela receita).',
//     subAglutExtra: 'cenário <b>provável | sem créditos</b> · <b>não</b> muda a reco',
//     omitLegenda: false,
//     rodape: '<div class="leg">Valores <b>por mês</b>. Comparação: cenário <b>provável</b> <span class="sim-sep">|</span> <b>sem créditos</b>. O crédito é aplicado uma única vez. Cenários de anexo <b>não se somam</b>.</div>',
//   });
//
//   return `<div class="c4-hibrido">
//     <div class="c4-hibrido__cap">Simulação detalhada — cenário provável</div>
//     <hr class="c4-hibrido__rule">
//     ${casca}
//   </div>`;
// }
//
// /**
//  * @param {{ creditoCompras?: object, simulacao?: object }} ctx
//  */
// function render(ctx = {}) {
//   const cred = ctx.creditoCompras;
//   const sim = ctx.simulacao;
//
//   return `<div class="bloco bloco-C4" data-bloco="C4">
//   <div class="sec">
//     <div class="c4-cap">Crédito nas compras</div>
//     <hr class="c4-cap-rule">
//     <p class="txt">Estimativa com base nos fornecedores da janela RBT12 (fora do Simples/MEI).</p>
//     ${matrizHtml(cred)}
//     ${resumoCenariosHtml(sim, cred)}
//     ${metodologiaHtml(cred)}
//     ${hibridoCreditoHtml(sim, cred)}
//   </div>
// </div>`;
// }
//
// module.exports = { META, render, simulacaoComCredito, resumoCenariosHtml };

/* ═══════════════════════════════════════════════════════════════════════════
   V3 ATIVA — única região executada.

   Bloco C4 — Crédito nas compras, e o híbrido descontando esse crédito.
   Matriz estimativa · casca do C2 (`renderCascaHtml`), com e sem crédito.

   O QUE MUDOU EM RELAÇÃO À 2.001

   Fonte. A 2.001 fazia query própria (`credito-compras-leve-v2` →
   `reforma-perfil.estimarCreditoTomadoCompras`). Aqui o dado chega pronto:
   `credito-compras-v3` monta a estimativa a partir dos fornecedores que a
   `camada-fiscal-v3` já agregou das entradas — as mesmas notas que o C0N resumiu
   e o C3 rankeou. Uma leitura do banco serve os três blocos.

   A doutrina do crédito é a mesma e está escrita em `credito-compras-v3.js`:
   confirmado (Presumido/Real) × provável (incerto) × Simples com regra própria,
   e MEI fora por falta de base de cálculo. Este bloco só desenha.

   Dependência do C2. Continua importando `./C2-simulacao` para reusar a casca —
   dependência interna à V3, permitida pela regra 5 do isolamento. Manter é
   deliberado: a casca é uma só, e duplicá-la faria a tabela do C4 divergir da do
   C2 no primeiro ajuste visual.

   Apresentação. HTML e classes preservados da 2.001; a raiz troca `bloco` por
   `rt3-bloco`, e o CSS que lá morava no montador e no `documento.css` mora aqui.
   ═══════════════════════════════════════════════════════════════════════════ */
'use strict';

const reformaReceita = require('../../reforma-receita.service');
const reformaSim = require('../../reforma-simulacao.service');
const { esc } = require('../tema-v3');
const C2 = require('./C2-simulacao');
const { familiaRegime } = require('../situacao-atual-v3');

const META = {
  id: 'C4',
  titulo: 'Crédito nas compras',
  descricao: 'Estimativa IBS/CBS + híbrido com crédito (casca = C2)',
};

const LEG = 'Projeção baseada nas notas tomadas da janela RBT12. <b>Conservador</b>: somente Lucro Real/Presumido identificados. <b>Provável</b>: inclui 50% da base com regime ainda incerto. <b>Potencial máximo</b>: inclui 100% dessa base incerta. Simples/MEI não entram enquanto não houver valor fiscal mensurável.';

/** Híbrido com DAS só no Simples. Sem cadastro (teste isolado do bloco) o C4 permanece completo. */
function mostrarHibridoDas(empresa) {
  if (!empresa) return true;
  const texto = String(empresa.regime || empresa.regimeLabel || empresa.raw?.regime_tributario || '').trim();
  if (!texto) return true;
  return familiaRegime(empresa) === 'simples';
}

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
  return `<span class="sim-com-cred ${clsCom}"><span class="sim-cred-rotulo">com crédito</span> ${fBRL(comMes)}</span>`
    + ` <span class="sim-sep">|</span> `
    + `<span class="sim-sem-cred ${clsSem}"><span class="sim-cred-rotulo">sem crédito</span> ${fBRL(semMes)}${redTxt}</span>`;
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
      <th>Híbrido — cenário provável</th>
    </tr></thead>
    <tbody>${rows}</tbody>
  </table></div>`;
}

function tabelaAnosCondicionalComCredito(packCom, packSem, dasAliq) {
  const semPorAno = new Map((packSem?.anos || []).map((linha) => [linha.ano, linha]));
  const rows = (packCom?.anos || []).map((com) => {
    const sem = semPorAno.get(com.ano) || {};
    const normalMes = dinheiroMes(com.custoNormal);
    const cur = com.ano === 2033 ? ' cur' : '';
    return `<tr class="${cur}">
      <td class="col-ano"><b>${com.ano}</b> <span class="fase">${esc(com.fase || sem.fase || '')}</span></td>
      <td class="cell-aliq-val"><span class="aliq">DAS ${dasAliq}</span><span class="val">${normalMes != null ? fBRL(normalMes) : '—'}</span></td>
      ${cellHibridoCredito(com)}
      ${cellHibridoCredito(sem)}
    </tr>`;
  }).join('');
  return `<div class="satable-wrap"><table class="satable satable--sim satable--sim-cond satable--sim-cond-credit">
    <thead><tr>
      <th class="col-ano">Ano</th>
      <th>Simples normal</th>
      <th>Com hipótese jurídica</th>
      <th>Sem hipótese jurídica</th>
    </tr></thead>
    <tbody>${rows}</tbody>
  </table></div>`;
}

/**
 * Cada caminho jurídico é uma simulação completa e independente. O crédito é
 * rateado somente entre as fatias que coexistem naquele caminho; alternativas
 * de anexo ou de condição nunca entram juntas no mesmo denominador.
 */
function aplicarCreditoNosPacks(packs, creditoPorAno, { ratear } = {}) {
  const list = (packs || []).filter((p) => (p.anos || []).length);
  if (!list.length) return [];
  const denom = ratear
    ? list.reduce((s, pack) => s + (Number(pack.receitaMes) || 0), 0) || 1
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
  const caminhos = (simulacao.caminhos || []).map((caminho) => {
    const atomos = aplicarCreditoNosPacks(caminho.atomos || [], creditoPorAno, { ratear: true });
    const pack = aplicarCreditoNosPacks([caminho.pack], creditoPorAno, { ratear: false })[0];
    return { ...caminho, atomos, pack };
  });
  const fatias = caminhos.length
    ? caminhos.flatMap((caminho) => caminho.atomos)
    : aplicarCreditoNosPacks(simulacao.packsFatias || [], creditoPorAno, { ratear: true });
  const totais = caminhos.length
    ? caminhos.map((caminho) => caminho.pack).filter(Boolean)
    : aplicarCreditoNosPacks(simulacao.packsTotais || [], creditoPorAno, { ratear: false });
  if (!fatias.length && !totais.length) return null;
  return {
    ...simulacao,
    caminhos,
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
    tabelaAnosCondicionalHtml: tabelaAnosCondicionalComCredito,
    introSufixo: 'Híbrido no cenário <b>provável</b>: com e sem crédito potencial.',
    fatiasTitulo: '<b>Fatias</b> — mesma divisão da simulação (crédito rateado pela receita).',
    subAglutExtra: 'cenário <b>provável</b> · com e sem crédito potencial · <b>não</b> muda a reco',
    omitLegenda: false,
    rodape: '<div class="leg">Valores <b>por mês</b>. Cada hipótese mostra o valor sem crédito e o valor com crédito potencial. O crédito é aplicado uma única vez. Cenários de anexo <b>não se somam</b>.</div>',
  });

  return `<div class="c4-hibrido">
    <div class="c4-hibrido__cap">Simulação detalhada — cenário provável</div>
    <hr class="c4-hibrido__rule">
    ${casca}
  </div>`;
}

function tituloFaixa(texto) {
  return `<div class="sec-h c4-faixa-h"><div class="bar"></div><h2>${esc(texto)}</h2></div>`;
}

function corpo(cred, sim, empresa) {
  const hibridoDas = mostrarHibridoDas(empresa);
  return `${matrizHtml(cred)}
    ${hibridoDas ? resumoCenariosHtml(sim, cred) : ''}
    ${metodologiaHtml(cred)}
    ${hibridoDas ? hibridoCreditoHtml(sim, cred) : ''}`;
}

/**
 * @param {{ creditoCompras?: object, simulacao?: object }} ctx
 */
function render(ctx = {}) {
  const cred = ctx.creditoCompras;
  const sim = ctx.simulacao;
  const cabeca = `<div class="rt3-bloco bloco-C4" data-bloco="C4">
  <div class="sec">
    <div class="c4-cap">Crédito nas compras</div>
    <hr class="c4-cap-rule">
    <p class="txt">Estimativa com base nos fornecedores da janela RBT12 (fora do Simples/MEI).</p>`;
  if (ctx.creditoComprasPessoaJuridica) {
    return cabeca
      + tituloFaixa('Pessoa jurídica') + corpo(
        ctx.creditoComprasPessoaJuridica, ctx.simulacaoPessoaJuridica, ctx.empresa)
      + '<div class="leg">Crédito e híbrido da pessoa jurídica: compras e DAS no RBT12 somado. As fatias por redutor permanecem no mix de fatores.</div>'
      + `</div></div>`;
  }
  return cabeca + corpo(cred, sim, ctx.empresa) + `</div></div>`;
}


/**
 * CSS do bloco, no próprio bloco.
 *
 * Traz também as regras de `.satable--sim`, porque a casca do C2 é reusada aqui: se o
 * C4 sair sozinho num documento, a tabela de anos precisa vir estilizada mesmo sem o C2
 * presente.
 *
 * Regras da 2.001 com o seletor recortado para este bloco: lá uma regra só atendia
 * vários, e copiar o seletor inteiro traria estilo que não é deste.
 *
 * As da matriz de crédito (`satable--credito`, `credito-tot`, `credito-med`,
 * `reco-credito-compras`) não estavam no `documento.css`: vinham dos overrides
 * `.doc-compact` do serviço de PDF e do `Reforma.css` da tela. É o caso que o §5.1 da
 * doc de construção previu — copiar só o `documento.css` deixaria a matriz sem estilo.
 * Aqui elas entram escopadas no bloco, com a estrutura do Reforma.css e a compactação
 * do serviço.
 */
function css() {
  return `.bloco-C4 .c4-cap{margin:10px 0 8px;font-size:18px;line-height:1.2;text-align:center;font-weight:700;color:var(--title-safe,var(--ink,#1f2733));letter-spacing:.02em}
.bloco-C4 .c4-cap-rule{border:0;height:0;border-top:1.5px solid var(--brand,var(--surface,var(--navy,#15223f)));margin:0 auto 14px;width:min(220px,55%)}
.bloco-C4 .reco-clientes{margin-top:8px}
.bloco-C4 p.txt.muted{color:var(--muted,#5a6473)}
.bloco-C4 .c4-hibrido{margin:16px 0 0;text-align:center}
.bloco-C4 .c4-hibrido__cap{margin:0 0 6px;font-size:15px;line-height:1.25;font-weight:800;color:var(--title-safe,var(--ink,#1f2733))}
.bloco-C4 .c4-hibrido__rule{border:0;height:0;border-top:1.5px solid var(--brand,var(--surface,var(--navy,#15223f)));margin:0 auto 10px;width:min(200px,50%)}
.bloco-C4 .c4-cenarios-wrap{margin:12px 0;padding:10px;border:1px solid #d9dee7;border-radius:9px;background:#f8fafc;break-inside:avoid}
.bloco-C4 .c4-cenarios__top{display:flex;align-items:center;justify-content:space-between;gap:8px;margin-bottom:8px;color:var(--ink,#1f2733);font-size:10px}
.bloco-C4 .c4-cenarios__top span{font-size:7px;color:var(--muted,#5a6473);font-weight:700;text-transform:uppercase;letter-spacing:.35px}
.bloco-C4 .c4-cenarios{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:7px}
.bloco-C4 .c4-cenario{padding:8px;border:1px solid #d9dee7;border-radius:7px;background:#fff;text-align:left}
.bloco-C4 .c4-cenario--provavel{border:2px solid var(--gold,#c6a23a);background:#fffdf5}
.bloco-C4 .c4-cenario__nome{font-size:9px;font-weight:800;color:var(--ink,#1f2733);text-transform:uppercase;letter-spacing:.25px}
.bloco-C4 .c4-cenario__valor{margin-top:4px;font-size:14px;font-weight:850;color:var(--brand,var(--navy,#15223f))}
.bloco-C4 .c4-cenario__valor span{font-size:7px;font-weight:600;color:var(--muted,#5a6473)}
.bloco-C4 .c4-cenario__base,.bloco-C4 .c4-cenario__nota{margin-top:3px;font-size:7px;line-height:1.3;color:var(--muted,#5a6473)}
.bloco-C4 .c4-aviso{margin-top:8px;padding-top:7px;border-top:1px solid #d9dee7;font-size:7.5px;line-height:1.35;color:var(--muted,#5a6473);text-align:left}
.bloco-C4 .c4-metodo{margin:12px 0;padding:10px;border:1px solid #d9dee7;border-radius:9px;background:#fff;text-align:left;break-inside:avoid}
.bloco-C4 .c4-metodo__top{display:flex;align-items:center;justify-content:space-between;gap:8px;margin-bottom:8px;color:var(--ink,#1f2733);font-size:10px}
.bloco-C4 .c4-metodo__top span{font-size:7px;color:var(--muted,#5a6473);font-weight:700;text-transform:uppercase;letter-spacing:.35px}
.bloco-C4 .c4-metodo__item{margin-top:8px}
.bloco-C4 .c4-metodo__k{font-size:8px;font-weight:800;color:var(--muted,#5a6473);text-transform:uppercase;letter-spacing:.25px;margin-bottom:3px}
.bloco-C4 .c4-metodo__v{font-size:8.5px;line-height:1.45;color:var(--ink,#1f2733)}
.bloco-C4 .c4-metodo__tab{font-size:8px}
.bloco-C4 .c4-metodo__falta{margin-top:10px;padding:9px 10px;border:1.5px solid var(--gold,#c6a23a);border-radius:8px;background:#fffdf5;font-size:8.5px;line-height:1.45;color:var(--ink,#1f2733)}
.bloco-C4 .c4-metodo__lei{margin-top:10px;padding-top:7px;border-top:1px solid #d9dee7}
.bloco-C4 .c4-metodo__lei ul{margin:0;padding-left:14px}
.bloco-C4 .c4-metodo__lei li{font-size:7.5px;line-height:1.4;color:var(--muted,#5a6473);margin-bottom:3px}
.bloco-C4 .c4-hibrido .c2-aglut{margin:8px 0 0;text-align:center}
.bloco-C4 .c4-hibrido .c2-fatias-tit{margin:0 0 6px;text-align:left}
.bloco-C4 .c4-hibrido .c2-legenda{margin:8px 0 0;font-size:9.5px;text-align:left}
.bloco-C4 .c4-hibrido .c2-aglut__cap{margin:0 0 6px;font-size:15px;line-height:1.25;font-weight:800;color:var(--title-safe,var(--ink,#1f2733));letter-spacing:.02em}
.bloco-C4 .c4-hibrido .c2-aglut__rule{border:0;height:0;border-top:1.5px solid var(--brand,var(--surface,var(--navy,#15223f)));margin:0 auto 10px;width:min(200px,50%)}
.bloco-C4 .c4-hibrido .c2-aglut__sub{margin:0 0 10px;font-size:9.5px;line-height:1.4;color:var(--muted,#5a6473);text-align:center}
.bloco-C4 .c4-hibrido .c2-pack{margin-top:22px;padding:10px 11px 12px;border:1px solid #d8e0ea;border-left:3px solid var(--brand,#2f7db7);border-radius:7px;background:rgba(255,255,255,.42);text-align:left}
.bloco-C4 .c4-hibrido .c2-pack:first-of-type{margin-top:8px}
.bloco-C4 .c4-hibrido .c2-pack__head{margin:0 0 12px;padding:8px 10px;border:1px solid #dde3ea;border-radius:6px;background:#f7f9fb;text-align:center;break-after:avoid;page-break-after:avoid}
.bloco-C4 .c4-hibrido .c2-pack__t{margin:0;font-size:11px;line-height:1.35;text-align:center;color:var(--title-safe,var(--ink,#1f2733));letter-spacing:.02em}
.bloco-C4 .c4-hibrido .c2-pack__rule{display:none}
.bloco-C4 .c4-hibrido .c2-pack__titulo-principal{display:flex;align-items:center;justify-content:center;flex-wrap:wrap;gap:4px 6px;font-size:11px;font-weight:800;line-height:1.25}
.bloco-C4 .c4-hibrido .c2-pack__redutor-badge{display:inline-flex;align-items:center;padding:2px 7px;border:1px solid #8fcdb0;border-radius:4px;background:#d8f0e2;color:#1b6b3a;font-size:8px;font-weight:850;line-height:1.2;white-space:nowrap}
.bloco-C4 .c4-hibrido .c2-pack__titulo-texto{min-width:0}
.bloco-C4 .c4-hibrido .c2-pack__meta{display:block;margin-top:3px;font-size:8.5px;font-weight:650;line-height:1.3;color:var(--muted,#5a6473);text-transform:none;letter-spacing:0}
.bloco-C4 .c4-hibrido .c2-cenario{margin:14px 0 0;padding:10px 12px;border:1px solid #e1e5eb;border-radius:8px;background:#fbfcfd;text-align:left}
.bloco-C4 .c4-hibrido .c2-cenario__top{display:flex;align-items:center;justify-content:space-between;gap:8px;margin:0 0 4px;flex-wrap:wrap}
.bloco-C4 .c4-hibrido .c2-cenario__t{font-size:11px;font-weight:800;color:var(--ink,#1f2733);line-height:1.3}
.bloco-C4 .c4-hibrido .c2-cenario__badge{display:inline-block;font-size:7px;font-weight:800;letter-spacing:.3px;text-transform:uppercase;border-radius:4px;padding:2px 7px;line-height:1.25;color:#7a6410;background:#f5e87a;border:1px solid #e0cc3a;white-space:nowrap}
.bloco-C4 .c4-hibrido .c2-cenario__hint{margin:0 0 6px;font-size:9.5px;line-height:1.4;color:var(--muted,#5a6473)}
.bloco-C4 .c4-hibrido .c2-cenario .c2-pack{margin-top:18px}
.bloco-C4 .c4-hibrido .c2-cenario__hint + .c2-pack{margin-top:6px}
.bloco-C4 .c4-hibrido .c2-pack--tem-proximo{margin-bottom:18px}
.bloco-C4 .c4-hibrido .c2-aglut .c2-cenario,.bloco-C4 .c4-hibrido .c2-aglut .c2-pack{text-align:left}
.bloco-C4 .c4-hibrido .c2-cenario--aglut{border-color:#c6a23a;background:#fffdf6}
.bloco-C4 .c4-hibrido .c2-cenario__badge--aglut{color:#fff;background:var(--gold,#c6a23a);border-color:var(--gold,#c6a23a)}
.bloco-C4 .c4-hibrido .c2-mix-passos{margin:6px 0 10px;padding:8px 10px;border:1px solid #e8e4d4;border-radius:6px;background:#fff}
.bloco-C4 .c4-hibrido .c2-mix-passos__tit{font-size:9px;font-weight:800;color:var(--muted,#5a6473);margin:0 0 8px;text-transform:uppercase;letter-spacing:.25px}
.bloco-C4 .c4-hibrido .c2-mix-passo{margin:0 0 7px;padding:8px 9px;border:1px solid #dde3ea;border-radius:6px;background:rgba(255,255,255,.035)}
.bloco-C4 .c4-hibrido .c2-mix-passo:last-child{margin-bottom:0}
.bloco-C4 .c4-hibrido .c2-mix-passo__top{display:flex;align-items:center;justify-content:space-between;gap:8px;margin:0 0 3px}
.bloco-C4 .c4-hibrido .c2-mix-passo__lado{font-size:10px;font-weight:800;color:var(--ink,#1f2733);line-height:1.3}
.bloco-C4 .c4-hibrido .c2-mix-passo__cen{display:inline-block;margin-left:4px;font-size:7px;font-weight:800;letter-spacing:.2px;text-transform:uppercase;color:#7a6410;background:#f5e87a;border:1px solid #e0cc3a;border-radius:3px;padding:1px 5px;vertical-align:middle;line-height:1.2}
.bloco-C4 .c4-hibrido .c2-mix-passo__badge{flex:0 0 auto;display:inline-block;font-size:7.5px;font-weight:800;letter-spacing:.2px;text-transform:uppercase;border-radius:4px;padding:2px 7px;line-height:1.25;white-space:nowrap}
.bloco-C4 .c4-hibrido .c2-mix-passo__badge--redutor{color:#1b6b3a;background:#d8f0e2;border:1px solid #8fcdb0}
.bloco-C4 .c4-hibrido .c2-mix-passo__badge--cheio{color:#1a4f8a;background:#d6e8f8;border:1px solid #7eb0d9}
.bloco-C4 .c4-hibrido .c2-mix-passo__badge--zero{color:#5a6473;background:#eef1f4;border:1px solid #c4ccd6}
.bloco-C4 .c4-hibrido .c2-mix-passo__nums{display:flex;flex-wrap:wrap;align-items:baseline;gap:4px 10px;font-size:10px;line-height:1.35;margin:0 0 2px}
.bloco-C4 .c4-hibrido .c2-mix-passo__fat{font-weight:800;font-variant-numeric:tabular-nums;color:var(--ink,#1f2733)}
.bloco-C4 .c4-hibrido .c2-mix-passo__pct{font-size:9px;font-weight:600;color:var(--muted,#5a6473)}
.bloco-C4 .c4-hibrido .c2-mix-passo__nome{font-size:9px;line-height:1.35;color:var(--muted,#5a6473)}
.bloco-C4 .c4-hibrido .c2-mix-passo__evidencias{display:grid;gap:2px;margin:5px 0 0;padding:5px 6px;border:1px solid #e5e9ef;border-radius:4px;background:#f7f9fb;font-size:8px;line-height:1.3;color:var(--muted,#5a6473)}
.bloco-C4 .c4-hibrido .c2-mix-passo__evidencias>div{display:flex;gap:5px;align-items:baseline;min-width:0}
.bloco-C4 .c4-hibrido .c2-mix-passo__evidencias b{flex:0 0 auto;color:var(--ink,#1f2733);font-size:7px;text-transform:uppercase;letter-spacing:.15px}
.bloco-C4 .c4-hibrido .c2-mix-passo__evidencias span{min-width:0}
.bloco-C4 .c4-hibrido .c2-mix-passo__condicao{padding-top:3px;margin-top:2px;border-top:1px solid #e1e6ec}
.bloco-C4 .c4-hibrido .c2-origem{margin:5px 0 9px;padding:6px 8px;border-left:3px solid var(--brand,var(--gold,#c6a23a));background:rgba(148,163,184,.1);font-size:8.8px;line-height:1.4;color:var(--muted,#5a6473)}
.bloco-C4 .c4-hibrido .c2-mix-passo__origem{margin-top:3px;font-size:8px;line-height:1.35;color:var(--muted,#5a6473)}
.bloco-C4 .c4-hibrido .c2-origem__periodo{display:block;margin-top:2px;font-weight:600;color:var(--ink,#1f2733)}
.bloco-C4 .c4-hibrido .c2-fiscal{margin:7px 0 10px;padding:8px 9px;border:1px solid #d8e0ea;border-radius:6px;background:#fff;break-inside:auto;page-break-inside:auto}
.bloco-C4 .c4-hibrido .c2-fiscal__cabecalho{margin:0 0 7px;padding:0 0 7px;border-bottom:1px solid #e1e6ec;break-after:avoid;page-break-after:avoid}
.bloco-C4 .c4-hibrido .c2-fiscal__titulo{margin:0 0 5px;font-size:8.5px;font-weight:800;letter-spacing:.2px;text-transform:uppercase;color:var(--ink,#1f2733)}
.bloco-C4 .c4-hibrido .c2-fiscal__motivo,.bloco-C4 .c4-hibrido .c2-fiscal__condicao{display:flex;align-items:flex-start;gap:5px;font-size:7px;line-height:1.35;color:var(--muted,#5a6473)}
.bloco-C4 .c4-hibrido .c2-fiscal__motivo b,.bloco-C4 .c4-hibrido .c2-fiscal__condicao b{flex:0 0 auto;color:var(--ink,#1f2733);font-size:6.8px;text-transform:uppercase;letter-spacing:.15px}
.bloco-C4 .c4-hibrido .c2-fiscal__condicao{margin-top:3px;padding-top:3px;border-top:1px solid #eef1f4}
.bloco-C4 .c4-hibrido .c2-fiscal__tabela-wrap{margin-top:0;overflow:visible}
.bloco-C4 .c4-hibrido .c2-fiscal__tabela{width:100%;border-collapse:collapse;table-layout:fixed;border:1px solid #cfd8e4}
.bloco-C4 .c4-hibrido .c2-fiscal__tabela th{padding:4px 5px;border-right:1px solid rgba(255,255,255,.28);background:var(--brand,#2f7db7);color:#fff;font-size:6.8px;line-height:1.2;text-align:left}
.bloco-C4 .c4-hibrido .c2-fiscal__tabela th:nth-child(1){width:12%}.bloco-C4 .c4-hibrido .c2-fiscal__tabela th:nth-child(2){width:25%}.bloco-C4 .c4-hibrido .c2-fiscal__tabela th:nth-child(3){width:12%}.bloco-C4 .c4-hibrido .c2-fiscal__tabela th:nth-child(4){width:10%}.bloco-C4 .c4-hibrido .c2-fiscal__tabela th:nth-child(5){width:41%}
.bloco-C4 .c4-hibrido .c2-fiscal__tabela--sem-descricao th:nth-child(1){width:18%}.bloco-C4 .c4-hibrido .c2-fiscal__tabela--sem-descricao th:nth-child(2){width:15%}.bloco-C4 .c4-hibrido .c2-fiscal__tabela--sem-descricao th:nth-child(3){width:12%}.bloco-C4 .c4-hibrido .c2-fiscal__tabela--sem-descricao th:nth-child(4){width:55%}
.bloco-C4 .c4-hibrido .c2-fiscal__tabela td{padding:4px 5px;border-right:1px solid #d8e0ea;border-bottom:1px solid #d8e0ea;font-size:7px;line-height:1.25;vertical-align:top;color:var(--ink,#1f2733);overflow-wrap:anywhere}
.bloco-C4 .c4-hibrido .c2-fiscal__tabela tr:last-child td{border-bottom:0}.bloco-C4 .c4-hibrido .c2-fiscal__tabela th:last-child,.bloco-C4 .c4-hibrido .c2-fiscal__tabela td:last-child{border-right:0}
.bloco-C4 .c4-hibrido .c2-fiscal__codigo{font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-weight:800;white-space:nowrap}
.bloco-C4 .c4-hibrido .c2-fiscal__codigo-link{display:inline-flex;align-items:center;padding:1px 4px;border:1px solid currentColor;border-radius:3px;color:var(--brand,#2f7db7);font:inherit;line-height:1.25;text-decoration:none}
.bloco-C4 .c4-hibrido .c2-fiscal__codigo-link:hover{text-decoration:underline}
.bloco-C4 .c4-hibrido .c2-fiscal__valor,.bloco-C4 .c4-hibrido .c2-fiscal__pct{text-align:right;font-weight:750;white-space:nowrap;font-variant-numeric:tabular-nums}
.bloco-C4 .c4-hibrido .c2-fiscal__oficial{font-weight:700}.bloco-C4 .c4-hibrido .c2-fiscal__notas{color:var(--muted,#5a6473)}.bloco-C4 .c4-hibrido .c2-fiscal__sem-nome{font-weight:500;color:var(--muted,#5a6473)}
.bloco-C4 .c4-hibrido .c2-fiscal__restantes{margin:5px 0 0;font-size:7px;line-height:1.3;color:var(--muted,#5a6473)}
.bloco-C4 .c4-hibrido .c2-observacao{display:flex;align-items:flex-start;gap:6px;margin:8px 0 0;padding:6px 8px;border:1px solid #dde3ea;border-radius:5px;background:#f8fafc;color:var(--muted,#5a6473);font-size:8px;line-height:1.35;text-align:left}
.bloco-C4 .c4-hibrido .c2-observacao__badge{flex:0 0 auto;display:inline-block;padding:1px 5px;border:1px solid var(--brand,var(--surface,var(--navy,#15223f)));border-radius:3px;color:var(--brand,var(--surface,var(--navy,#15223f)));font-size:6.8px;font-weight:800;letter-spacing:.2px;line-height:1.25;text-transform:uppercase;white-space:nowrap}
.bloco-C4 .c4-hibrido .c2-observacao__texto{min-width:0}
.bloco-C4 .c4-hibrido p.txt.muted{color:var(--muted,#5a6473)}
.bloco-C4 .c4-hibrido p.txt,.bloco-C4 .c4-hibrido .leg{text-align:left}
.satable--sim{border-collapse:collapse;width:100%;border:1.5px solid #94a3b8}
.satable--sim th,.satable--sim td{padding:7px 7px;font-size:9px;vertical-align:middle;border-right:1.5px solid #94a3b8;border-bottom:1.5px solid #94a3b8}
.satable--sim th:last-child,.satable--sim td:last-child{border-right:none}
.satable--sim thead th{border-bottom:1.5px solid #0f1a30;border-right:1px solid rgba(255,255,255,.28);letter-spacing:.2px}
.satable--sim thead th:last-child{border-right:none}
.satable--sim tbody tr:nth-child(even) td{background:#eef2f7}
.satable--sim tbody tr.cur td{background:#fff6df}
.satable--sim .col-ano{width:72px;max-width:78px;padding-left:7px;padding-right:5px;white-space:nowrap;background:#e2e8f0;border-right:1.5px solid #64748b}
.satable--sim .col-ano .fase{display:block;color:#64748b;font-size:7px;font-weight:600;line-height:1.2;margin-top:1px}
.satable--sim .cell-aliq-val{text-align:left;white-space:nowrap;line-height:1.25}
.satable--sim .cell-aliq-val .aliq{color:#64748b;font-size:7.2px;font-weight:600;margin-right:5px;letter-spacing:-0.01em}
.satable--sim .cell-aliq-val .aliq .aliq-tot{color:#475569}
.satable--sim .cell-aliq-val .aliq .aliq-sobra{color:#1e293b;font-weight:700}
.satable--sim .cell-aliq-val .aliq .aliq-sobra-det{color:#475569;font-weight:600}
.satable--sim .cell-aliq-val .val{color:var(--title-safe,var(--ink));font-weight:800;font-size:9.4px;white-space:nowrap}
.satable--sim .cell-aliq-val .val:has(.sim-sep){display:inline;white-space:nowrap}
.satable--sim .cell-aliq-val .sim-sep{margin:0 4px;opacity:.55;font-weight:700;color:var(--ink,#1f2733)}
.satable--sim .cell-aliq-val .sim-com-cred,.satable--sim .cell-aliq-val .sim-sem-cred{display:inline-flex;align-items:baseline;gap:3px;white-space:nowrap;font-weight:800;font-size:9.4px;opacity:1}
.satable--sim .cell-aliq-val .sim-cred-rotulo{font-size:7px;font-weight:800;text-transform:uppercase;letter-spacing:.18px}
.satable--sim .cell-aliq-val .sim-cred--menor,.leg .sim-cred--menor{color:#15803d!important}
.satable--sim .cell-aliq-val .sim-cred--maior,.leg .sim-cred--maior{color:#b42318!important}
.satable--sim .cell-aliq-val .sim-cred--igual{color:var(--title-safe,var(--ink,#1f2733))}
.satable--sim-cond-credit th,.satable--sim-cond-credit td{padding:6px 5px;font-size:7.7px}
.satable--sim-cond-credit .col-ano{width:48px;max-width:52px}
.satable--sim-cond-credit .cell-aliq-val{white-space:normal;line-height:1.2}
.satable--sim-cond-credit .cell-aliq-val .aliq{display:block;margin:0 0 3px;font-size:6.2px;white-space:normal}
.satable--sim-cond-credit .cell-aliq-val .val{display:block;white-space:normal}
.satable--sim-cond-credit .cell-aliq-val .sim-com-cred,.satable--sim-cond-credit .cell-aliq-val .sim-sem-cred{display:block;font-size:8px;line-height:1.25}
.satable--sim-cond-credit .cell-aliq-val .sim-sep{display:none}
.satable--sim-cond-credit .cell-aliq-val .sim-cred-rotulo{display:inline-block;min-width:48px;font-size:5.9px}
.satable--sim tr.cur .cell-aliq-val .val{color:var(--title-safe,var(--ink))}
.cred-ok{display:inline-block;font-size:7px;font-weight:800;color:#166534;background:#dcfce7;border:1px solid #86efac;border-radius:4px;padding:1px 5px;white-space:nowrap}
.cred-no{display:inline-block;font-size:7px;font-weight:800;color:#fff;background:var(--brand,var(--surface,var(--navy,#15223f)));border:1px solid var(--brand,var(--surface,var(--navy,#15223f)));border-radius:4px;padding:1px 5px;white-space:nowrap}
.cred-warn{display:inline-block;font-size:7px;font-weight:800;color:#92400e;background:#fef3c7;border:1px solid #fcd34d;border-radius:4px;padding:1px 5px;white-space:nowrap}
.bloco-C4 .reco-credito-compras{margin-top:8px}
.bloco-C4 .satable-wrap--credito{overflow-x:auto}
.bloco-C4 .satable--credito{border-collapse:collapse;width:100%;font-size:6.5px}
.bloco-C4 .satable--credito th,.bloco-C4 .satable--credito td{padding:4px 5px;border-bottom:1px solid #cbd5e1}
.bloco-C4 .satable--credito th .fase{font-weight:500;opacity:.9;font-size:6px}
.bloco-C4 .satable--credito tr.credito-tot td{background:#e2e8f0;font-weight:700;border-top:1.5px solid #94a3b8}
.bloco-C4 .satable--credito tr.credito-med td{background:#f1f5f9;font-weight:600}
.bloco-C4 .c4-faixa-h{display:flex;align-items:center;gap:6px;margin:12px 0 4px;break-after:avoid}
.bloco-C4 .c4-faixa-h .bar{width:4px;height:11px;background:var(--gold);border-radius:2px}
.bloco-C4 .c4-faixa-h h2{font-size:10px;font-weight:800;letter-spacing:.7px;text-transform:uppercase;margin:0;color:#1f2733!important}`;
}

module.exports = { META, css, render, simulacaoComCredito, resumoCenariosHtml };
