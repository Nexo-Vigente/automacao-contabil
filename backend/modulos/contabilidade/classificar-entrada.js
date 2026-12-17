/**
 * Classificador da nota de entrada — do documento para as partidas.
 *
 * É a peça entre a tabela (`plano-contas-mapa`) e o motor
 * (`integracao/integracao-entradas`). Mesmo papel do `classificar-cnae-v2`
 * na Reforma: lê o catálogo e devolve o resultado pronto, sem tocar banco.
 *
 * **Por que item a item.** Uma nota mistura naturezas: a mesma NF-e traz
 * item de revenda (CFOP 5102) e item de bonificação (5910). O motor antigo
 * olhava só `origem IN ('nfe','nfce','sat')` e mandava a nota inteira para
 * Estoque × Fornecedores — bonificação virava dívida com fornecedor que
 * ninguém deve.
 *
 * **Acessórios.** A soma dos itens raramente bate com o total da nota: IPI,
 * frete, seguro e ST somam, desconto subtrai — e o XML declara isso em `vNF`,
 * fora dos itens. A diferença é rateada proporcionalmente entre as naturezas,
 * porque compõe o custo de aquisição de cada uma.
 *
 * Função pura: recebe a nota já decifrada, devolve o plano de partidas.
 * @module modulos/contabilidade/classificar-entrada
 */
const { round2 } = require('./contabilidade.helpers');
const {
  NATUREZAS,
  classificarEntradaPorCfop,
  classificarServicoTomado,
} = require('./plano-contas-mapa');

const LAYOUTS_MERCADORIA = Object.freeze(['nfe', 'nfce', 'sat']);

/** Documento de mercadoria tem itens com CFOP; serviço tem código LC 116. */
function ehMercadoria(nota) {
  const dados = nota?.dados_parseados || {};
  const layout = String(dados.layoutDetectado || nota?.origem || '').toLowerCase();
  if (LAYOUTS_MERCADORIA.includes(layout)) return true;
  return Array.isArray(dados.itens) && dados.itens.length > 0
    && dados.itens.some((i) => i?.cfop);
}

function valorDoItem(item) {
  const v = Number(item?.valor ?? item?.vProd ?? item?.valorTotal ?? 0);
  return Number.isFinite(v) ? v : 0;
}

/**
 * Agrupa os itens da nota por natureza contábil.
 * @returns {Array<{natureza, rotulo, valor, itens, cfops, conta, revisar}>}
 */
function agruparPorNatureza(itens) {
  const grupos = new Map();
  for (const item of itens) {
    const { natureza, cfop } = classificarEntradaPorCfop(item?.cfop);
    const atual = grupos.get(natureza) || {
      natureza,
      rotulo: NATUREZAS[natureza].rotulo,
      conta: NATUREZAS[natureza],
      revisar: Boolean(NATUREZAS[natureza].revisar),
      valor: 0,
      itens: 0,
      cfops: new Set(),
    };
    atual.valor = round2(atual.valor + valorDoItem(item));
    atual.itens += 1;
    if (cfop) atual.cfops.add(cfop);
    grupos.set(natureza, atual);
  }
  return [...grupos.values()]
    .map((g) => ({ ...g, cfops: [...g.cfops].sort() }))
    .sort((a, b) => b.valor - a.valor);
}

/**
 * Rateia entre as naturezas a diferença entre o total da nota e a soma dos
 * itens.
 *
 * A diferença **não é erro**: é IPI, frete, seguro e ST somando, ou desconto
 * subtraindo — todos componentes do custo de aquisição, que o XML declara no
 * total (`vNF`) e não dentro de cada item (`vProd`). Medido em nota real:
 * `vNF 24.926 = vProd 20.474,83 + IPI 3.725,17 + frete 726`.
 *
 * O rateio é **proporcional ao valor de cada natureza**. Jogar tudo no maior
 * grupo era mais simples e distorcia até 23% numa nota só.
 *
 * O resíduo de centavos do rateio vai para o maior grupo, senão ΣD≠ΣC.
 */
function ratearAcessorios(grupos, valorNota) {
  const somaItens = round2(grupos.reduce((acc, g) => acc + g.valor, 0));
  const acessorios = round2(valorNota - somaItens);
  if (Math.abs(acessorios) < 0.01 || !grupos.length) {
    return { grupos, acessorios: 0 };
  }

  // XML sem valor nos itens (`vProd: 0`), só no total: não há proporção para
  // ratear. O valor inteiro vai para o único grupo e a nota fica marcada para
  // revisão — a natureza veio do CFOP, mas o valor veio do total, não do item.
  if (somaItens <= 0) {
    grupos[0].valor = round2(grupos[0].valor + acessorios);
    grupos[0].acessorios = acessorios;
    grupos[0].revisar = true;
    return { grupos, acessorios, semValorNosItens: true };
  }

  let distribuido = 0;
  for (const grupo of grupos) {
    const parte = round2(acessorios * (grupo.valor / somaItens));
    grupo.acessorios = parte;
    grupo.valor = round2(grupo.valor + parte);
    distribuido = round2(distribuido + parte);
  }

  const residuo = round2(acessorios - distribuido);
  if (Math.abs(residuo) >= 0.01) {
    grupos[0].valor = round2(grupos[0].valor + residuo);
    grupos[0].acessorios = round2((grupos[0].acessorios || 0) + residuo);
  }
  return { grupos, acessorios };
}

/**
 * Plano contábil de uma nota de entrada.
 *
 * @param {object} nota Linha já decifrada por `notaDoBanco`
 * @param {object} contas Mapa de contas resolvidas (`mapContas`) — usado só
 *   como fallback quando a conta da natureza ainda não existe no plano.
 * @returns {{
 *   tipo: 'mercadoria'|'servico',
 *   grupos: Array<object>,
 *   geraTitulo: boolean,
 *   valorTitulo: number,
 *   revisar: boolean,
 *   descricao: string
 * }}
 */
function classificarNotaEntrada(nota, { valor } = {}) {
  const dados = nota?.dados_parseados || {};
  const valorNota = round2(valor ?? nota?.valor_servico ?? 0);

  if (!ehMercadoria(nota)) {
    const servico = classificarServicoTomado(nota?.codigo_servico);
    return {
      tipo: 'servico',
      itemLc116: servico.item,
      grupos: [{
        natureza: 'servico',
        rotulo: servico.debito.descricao,
        conta: { debito: servico.debito, credito: servico.credito, titulo: true, estoque: null },
        revisar: servico.revisar,
        valor: valorNota,
        itens: 1,
        cfops: [],
      }],
      geraTitulo: true,
      valorTitulo: valorNota,
      revisar: servico.revisar,
      descricao: servico.debito.descricao,
    };
  }

  const itens = Array.isArray(dados.itens) ? dados.itens : [];
  if (!itens.length) {
    // NF-e sem item no XML: não dá para ler CFOP, então não se inventa
    // natureza — vai para pendência com o valor cheio.
    const pendente = NATUREZAS.pendente;
    return {
      tipo: 'mercadoria',
      grupos: [{
        natureza: 'pendente', rotulo: pendente.rotulo, conta: pendente,
        revisar: true, valor: valorNota, itens: 0, cfops: [],
      }],
      geraTitulo: true,
      valorTitulo: valorNota,
      revisar: true,
      descricao: 'Entrada sem itens no XML',
    };
  }

  const { grupos, acessorios } = ratearAcessorios(agruparPorNatureza(itens), valorNota);

  // O título cobre só o que a empresa realmente deve. Bonificação, devolução
  // e remessa não entram — é a correção central deste motor.
  const valorTitulo = round2(
    grupos.filter((g) => g.conta.titulo).reduce((acc, g) => acc + g.valor, 0)
  );

  return {
    tipo: 'mercadoria',
    grupos,
    acessoriosRateados: acessorios,
    geraTitulo: valorTitulo > 0.009,
    valorTitulo,
    revisar: grupos.some((g) => g.revisar),
    descricao: grupos.length === 1
      ? grupos[0].rotulo
      : `${grupos.length} naturezas: ${grupos.map((g) => g.rotulo).join(' + ')}`,
  };
}

/**
 * Converte o plano em partidas dobradas.
 * @param {object} plano Saída de `classificarNotaEntrada`
 * @param {(alvo: object) => Promise<number>} resolverConta Recebe
 *   `{ referencial, slug, descricao }` e devolve o id da conta no plano da
 *   empresa (cria se não existir).
 */
async function montarPartidas(plano, resolverConta) {
  const partidas = [];
  for (const grupo of plano.grupos) {
    if (Math.abs(grupo.valor) < 0.01) continue;
    const debitoId = await resolverConta(grupo.conta.debito);
    const creditoId = await resolverConta(grupo.conta.credito);
    partidas.push({ contaId: debitoId, debito: grupo.valor, credito: 0 });
    partidas.push({ contaId: creditoId, debito: 0, credito: grupo.valor });
  }
  return partidas;
}

module.exports = {
  ehMercadoria,
  agruparPorNatureza,
  ratearAcessorios,
  classificarNotaEntrada,
  montarPartidas,
};
