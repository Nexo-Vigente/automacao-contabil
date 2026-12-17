'use strict';

/**
 * Crédito nas compras — o que a empresa pode aproveitar do que ela comprou.
 *
 * De onde vem o dado. A 2.001 fazia query própria (`credito-compras-leve-v2` →
 * `reforma-perfil.estimarCreditoTomadoCompras`, que ia ao banco por conta). Aqui as
 * entradas já chegaram pela `camada-fiscal-v3` — as mesmas notas que o C0N resumiu e o
 * C3 rankeou —, agregadas por emitente e com o regime cadastral aplicado. Uma leitura
 * do banco serve os três blocos.
 *
 * A DOUTRINA, QUE NÃO É ARITMÉTICA
 *
 * Fornecedor não gera crédito por ser grande; gera por causa do regime dele. A separação
 * que manda é o `regimeId`:
 *
 *   lucro_real · lucro_presumido   crédito confirmado — entra nos três cenários
 *   incerto · fora_simples         crédito provável — entra pelo peso do parâmetro
 *   simples                        regra própria (LC 214 art. 47 §§3º e 9º II ·
 *                                  LC 123 art. 23 §1º-A): o crédito é o efetivamente
 *                                  devido, calculado pela faixa 1 do anexo da família
 *   mei                            FORA. O §2º do art. 23 ancora a alíquota do crédito
 *                                  nos Anexos I a V, e o MEI não é tributado por eles —
 *                                  recolhe em valores fixos do Anexo VII (art. 18-A §3º,
 *                                  IV "b" e V "d"). Não confundir com o art. 23 §4º, I,
 *                                  que afasta o crédito por valor fixo só quanto ao ICMS.
 *   imune_isento                   fora até do teto: não há tributo na origem
 *   pf                             não emite crédito
 *
 * Três cenários, porque a certeza é desigual: `conservador` só o confirmado, `provavel`
 * soma o incerto pelo peso do parâmetro, `potencial` soma o incerto inteiro. É o mesmo
 * desenho da 2.001 — e é honesto: quem não foi consultado não vira nem zero nem cheio.
 *
 * Centavos: a camada fiscal soma em centavos; a aritmética e a saída trabalham em reais,
 * como o bloco espera. A conversão acontece uma vez, em `reais()`.
 */

const reformaSim = require('../reforma-simulacao.service');
const reformaPerfil = require('../reforma-perfil.service');

/** Regimes cujo crédito nasce da alíquota cheia de IBS/CBS do fornecedor. */
const CONFIRMADO = new Set(['lucro_real', 'lucro_presumido']);
const PROVAVEL = new Set(['incerto', 'fora_simples']);

function reais(centavos) {
  return Math.round(Number(centavos) || 0) / 100;
}

function baseCredito(fornecedor) {
  return Number.isInteger(fornecedor?.valorBaseCreditoCentavos)
    ? fornecedor.valorBaseCreditoCentavos : fornecedor?.valorCentavos;
}

function round2(n) {
  return Math.round((Number(n) + Number.EPSILON) * 100) / 100;
}

/** A família do fornecedor no vocabulário do crédito: compra ou serviço tomado. */
function familiaDoCredito(item) {
  return item.painel === 'servico' ? 'servico' : 'compra';
}

/**
 * Uma linha da matriz: o quanto se comprou e o crédito que isso gera em cada ano.
 * `ratePct` é a alíquota cheia de IBS/CBS do ano — fornecedor regular não tem redutor
 * do nosso lado.
 */
function montarLinha(f, rates) {
  const compra12m = round2(f.compra12m);
  const creditos = {};
  const porAno = rates.map((r) => {
    const valor = round2(compra12m * (r.ratePct / 100));
    creditos[r.ano] = valor;
    return { ano: r.ano, ratePct: r.ratePct, valor };
  });
  return {
    nome: f.nome,
    doc: f.documento || null,
    docFmt: f.docFmt || '—',
    regimeId: f.regimeId,
    regimeLabel: f.regimeLabel,
    regimeTom: f.regimeTom,
    compra12m,
    notas: f.notas,
    familia: familiaDoCredito(f),
    porAno,
    creditos,
  };
}

/**
 * @param {{ topFornecedores?: object, limite?: number }} entrada
 * @returns {object} congelado, no contrato que o bloco C4 consome
 */
function montarCreditoCompras({ topFornecedores, limite = 10 } = {}) {
  const todos = (topFornecedores && topFornecedores.todos) || [];
  if (!todos.length) {
    return Object.freeze({
      semNotas: true, temCredito: false,
      linhas: Object.freeze([]), totais: Object.freeze([]), rates: Object.freeze([]),
    });
  }

  const rates = reformaSim.aliquotasIbsCbsPorAno({ fatorAliquota: 1 });

  /* Base projetável: regime regular identificado ou incerto. Imune/isento não entra nem
     no teto — não há tributo na origem para creditar. */
  const creditaveis = todos
    .filter((f) => f.regimeTom === 'fora' && f.regimeId !== 'imune_isento')
    .map((f) => ({ ...f, compra12m: reais(baseCredito(f)) }))
    .sort((a, b) => b.compra12m - a.compra12m);

  const n = Number.isInteger(Number(limite)) && Number(limite) > 0 ? Number(limite) : creditaveis.length;
  const top = creditaveis.slice(0, n);
  const resto = creditaveis.slice(n);
  const linhas = top.map((f) => montarLinha(f, rates));

  /* O que sobrou do corte não some: vira uma linha só, dizendo quantos são. */
  if (resto.length) {
    linhas.push(montarLinha({
      nome: `Demais fornecedores fora do Simples (${resto.length})`,
      documento: null, docFmt: '—',
      regimeId: 'fora_simples', regimeLabel: 'Presumido/Real', regimeTom: 'fora',
      compra12m: round2(resto.reduce((s, f) => s + f.compra12m, 0)),
      notas: resto.reduce((s, f) => s + (Number(f.notas) || 0), 0),
      painel: 'compra',
    }, rates));
  }

  /* ── o crédito de quem compra do Simples ──────────────────────────────
     Não é a alíquota cheia: é o efetivamente devido pelo fornecedor, ancorado na faixa 1
     do anexo da família. MEI fica de fora — ver a doutrina no topo do arquivo. */
  const baseSimples = { compra: 0, servico: 0 };
  for (const f of todos) {
    if (f.regimeTom !== 'simples') continue;
    baseSimples[familiaDoCredito(f)] += reais(baseCredito(f));
  }
  const pctSimples = {
    compra: reformaPerfil.percentualCreditoSimplesPorAno('compra'),
    servico: reformaPerfil.percentualCreditoSimplesPorAno('servico'),
  };
  const creditoSimplesPorAno = {};
  for (const r of rates) {
    creditoSimplesPorAno[r.ano] = round2(
      baseSimples.compra * ((pctSimples.compra.porAno[r.ano] || 0) / 100)
      + baseSimples.servico * ((pctSimples.servico.porAno[r.ano] || 0) / 100)
    );
  }
  const baseSimples12m = round2(baseSimples.compra + baseSimples.servico);
  const qtdSimples = todos.filter((f) => f.regimeTom === 'simples').length;

  if (baseSimples12m > 0.005) {
    linhas.push({
      nome: `Fornecedores do Simples Nacional (${qtdSimples})`,
      doc: null, docFmt: '—',
      regimeId: 'simples', regimeLabel: 'Simples', regimeTom: 'simples',
      compra12m: baseSimples12m,
      notas: todos.filter((f) => f.regimeTom === 'simples').reduce((s, f) => s + (Number(f.notas) || 0), 0),
      familia: 'compra',
      creditoProprio: true,
      porAno: rates.map((r) => ({ ano: r.ano, ratePct: r.ratePct, valor: creditoSimplesPorAno[r.ano] || 0 })),
      creditos: { ...creditoSimplesPorAno },
    });
  }

  /* ── totais e cenários ───────────────────────────────────────────────── */
  const creditoPorAno = {};
  const totais = rates.map((r) => {
    const valor = round2(linhas.reduce((s, l) => s + (Number(l.creditos[r.ano]) || 0), 0));
    creditoPorAno[r.ano] = valor;
    return { ano: r.ano, ratePct: r.ratePct, valor, mediaMensal: round2(valor / 12) };
  });

  const params = reformaSim.getParams().credito_compras_estimativa || {};
  const pesoIncerto = Math.min(1, Math.max(0, Number(params.peso_fornecedor_incerto_provavel ?? 0.5)));
  const valorConfirmado = creditaveis.filter((f) => CONFIRMADO.has(f.regimeId))
    .reduce((s, f) => s + f.compra12m, 0);
  const valorIncerto = creditaveis.filter((f) => PROVAVEL.has(f.regimeId))
    .reduce((s, f) => s + f.compra12m, 0);

  const bases = {
    conservador: valorConfirmado,
    provavel: valorConfirmado + valorIncerto * pesoIncerto,
    potencial: valorConfirmado + valorIncerto,
  };
  const cenariosCredito = {};
  for (const [chave, base] of Object.entries(bases)) {
    const porAno = {};
    for (const r of rates) {
      porAno[r.ano] = round2(base * (r.ratePct / 100) + (creditoSimplesPorAno[r.ano] || 0));
    }
    cenariosCredito[chave] = Object.freeze({
      chave,
      baseCompra12m: round2(base),
      baseSimples12m,
      creditoSimplesPorAno,
      creditoPorAno: porAno,
    });
  }

  const porRegime = { fora: 0, simples: 0, mei: 0, imune_isento: 0, pf: 0 };
  for (const f of todos) {
    const chave = f.regimeId === 'imune_isento' ? 'imune_isento'
      : (porRegime[f.regimeTom] != null ? f.regimeTom : 'fora');
    porRegime[chave] += reais(baseCredito(f));
  }

  return Object.freeze({
    semNotas: false,
    temCredito: totais.some((t) => t.valor > 0.005),
    /* Soma das compras que entram na matriz — a linha "Total" do bloco lê daqui. Sem
       este campo a coluna saía R$ 0,00 com a matriz cheia embaixo; só apareceu no PDF. */
    totalCompra12m: round2(linhas.reduce((soma, l) => soma + (Number(l.compra12m) || 0), 0)),
    linhas: Object.freeze(linhas),
    totais: Object.freeze(totais),
    rates: Object.freeze(rates),
    creditoPorAno,
    cenariosCredito: Object.freeze(cenariosCredito),
    creditoSimples: Object.freeze({
      base12m: baseSimples12m,
      qtdFornecedores: qtdSimples,
      creditoPorAno: creditoSimplesPorAno,
      premissa: pctSimples,
    }),
    porRegime: Object.freeze(Object.fromEntries(
      Object.entries(porRegime).map(([k, v]) => [k, round2(v)])
    )),
    /* Quantos fornecedores ficaram fora do crédito e por quê — o bloco precisa poder
       dizer isso em vez de simplesmente não os mostrar. */
    foraDoCredito: Object.freeze({
      mei: todos.filter((f) => f.regimeTom === 'mei').length,
      imuneIsento: todos.filter((f) => f.regimeId === 'imune_isento').length,
      pf: todos.filter((f) => f.regimeTom === 'pf').length,
    }),
  });
}

module.exports = { montarCreditoCompras, familiaDoCredito, CONFIRMADO, PROVAVEL };
