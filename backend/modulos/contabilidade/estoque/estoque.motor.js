const { dataIso } = require('../data-contabil');

const TIPOS = Object.freeze({
  COMPRA: 'compra',
  VENDA: 'venda',
  DEVOLUCAO_COMPRA: 'devolucao_compra',
  DEVOLUCAO_VENDA: 'devolucao_venda',
});

const CFOP_DEVOLUCAO_VENDA = new Set(['1201', '1202', '1410', '1411', '2201', '2202', '2410', '2411']);
const CFOP_DEVOLUCAO_COMPRA = new Set(['5201', '5202', '5410', '5411', '6201', '6202', '6410', '6411']);
const CFOP_COMPRA_ESTOQUE = new Set([
  '1101', '1102', '1111', '1113', '1116', '1120', '1121', '1122',
  '2101', '2102', '2111', '2113', '2116', '2120', '2121', '2122',
  '3101', '3102', '3127',
]);
const CFOP_VENDA_ESTOQUE = new Set([
  '5101', '5102', '5103', '5104', '5105', '5106',
  '5401', '5403', '5405',
  '6101', '6102', '6103', '6104', '6105', '6106', '6107', '6108',
  '6401', '6403', '6404', '6405',
  '7101', '7102',
]);

function texto(valor) {
  return String(valor ?? '').trim();
}

function somenteDigitos(valor) {
  return texto(valor).replace(/\D/g, '');
}

function numero(valor) {
  if (typeof valor === 'number') return Number.isFinite(valor) ? valor : null;
  const bruto = texto(valor);
  if (!bruto) return null;
  const normalizado = bruto.includes(',') && !bruto.includes('.')
    ? bruto.replace(',', '.')
    : bruto.replace(/,/g, '');
  const n = Number(normalizado);
  return Number.isFinite(n) ? n : null;
}

function round(valor, casas = 6) {
  const fator = 10 ** casas;
  return Math.round((Number(valor) + Number.EPSILON) * fator) / fator;
}

function numeroNaoNegativo(valor) {
  return typeof valor === 'number' && Number.isFinite(valor) && valor >= 0;
}

function normalizarDescricao(valor) {
  return texto(valor)
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toUpperCase()
    .replace(/[^A-Z0-9]+/g, ' ')
    .trim()
    .replace(/\s+/g, ' ');
}

function normalizarUnidade(valor) {
  const unidade = texto(valor).toUpperCase().replace(/[^A-Z0-9]/g, '');
  const equivalencias = {
    UN: 'UN',
    UND: 'UN',
    UNID: 'UN',
    UNIDADE: 'UN',
    PC: 'PC',
    PCA: 'PC',
    PECA: 'PC',
    KG: 'KG',
    KILO: 'KG',
    QUILO: 'KG',
    G: 'G',
    GR: 'G',
    GRAMA: 'G',
    L: 'L',
    LT: 'L',
    LITRO: 'L',
    ML: 'ML',
    CX: 'CX',
    CAIXA: 'CX',
  };
  return equivalencias[unidade] || unidade || null;
}

function normalizarGtin(valor) {
  const gtin = somenteDigitos(valor);
  if (!gtin || /^0+$/.test(gtin) || ![8, 12, 13, 14].includes(gtin.length)) return null;
  return gtin;
}

function normalizarProduto(item = {}) {
  const codigo = texto(item.cProd ?? item.codigoProduto ?? item.codigo_produto ?? item.codigo)
    .toUpperCase()
    .replace(/\s+/g, ' ');
  const gtin = normalizarGtin(item.cEAN ?? item.cEANTrib ?? item.gtin ?? item.ean);
  const ncm = somenteDigitos(item.NCM ?? item.ncm).slice(0, 8) || null;
  const descricao = normalizarDescricao(item.xProd ?? item.descricao ?? item.nome);
  const unidade = normalizarUnidade(item.uCom ?? item.uTrib ?? item.unidade);
  const emitente = somenteDigitos(
    item.emitenteCnpj ?? item.emitente_cnpj ?? item.fornecedorCnpj ?? item.fornecedor_cnpj
  );

  let identidade = null;
  if (gtin) identidade = `gtin:${gtin}`;
  else if (codigo) {
    const escopoCodigo = emitente || `${ncm || 'sem-ncm'}:${descricao || 'sem-desc'}`;
    identidade = `codigo:${escopoCodigo}:${codigo}`;
  }
  else if (ncm && descricao) identidade = `ncm-desc:${ncm}:${descricao}`;
  else if (descricao) identidade = `desc:${descricao}`;

  return {
    identidade,
    codigo: codigo || null,
    gtin,
    ncm,
    descricao: descricao || null,
    unidade,
  };
}

function inferirTipo(item = {}, contexto = {}) {
  const explicito = texto(item.tipoMovimento ?? item.tipo_movimento ?? item.tipo ?? contexto.tipo)
    .toLowerCase()
    .replace(/[\s-]+/g, '_');
  const aliases = {
    entrada: TIPOS.COMPRA,
    compra: TIPOS.COMPRA,
    saida: TIPOS.VENDA,
    venda: TIPOS.VENDA,
    devolucao_compra: TIPOS.DEVOLUCAO_COMPRA,
    devolucao_de_compra: TIPOS.DEVOLUCAO_COMPRA,
    devolucao_venda: TIPOS.DEVOLUCAO_VENDA,
    devolucao_de_venda: TIPOS.DEVOLUCAO_VENDA,
  };
  if (aliases[explicito]) return aliases[explicito];

  const cfop = somenteDigitos(item.CFOP ?? item.cfop);
  if (CFOP_DEVOLUCAO_VENDA.has(cfop)) return TIPOS.DEVOLUCAO_VENDA;
  if (CFOP_DEVOLUCAO_COMPRA.has(cfop)) return TIPOS.DEVOLUCAO_COMPRA;
  if (CFOP_COMPRA_ESTOQUE.has(cfop)) return TIPOS.COMPRA;
  if (CFOP_VENDA_ESTOQUE.has(cfop)) return TIPOS.VENDA;
  return null;
}

function extrairQuantidade(item) {
  return numero(item.qCom ?? item.qTrib ?? item.quantidade ?? item.qtd);
}

function extrairCustoUnitario(item, quantidade, tipo, contexto = {}) {
  const custoExplicito = numero(item.custoUnitario ?? item.custo_unitario);
  if (custoExplicito != null) return custoExplicito;
  if (![TIPOS.COMPRA, TIPOS.DEVOLUCAO_COMPRA].includes(tipo)) return null;
  const base = numero(
    item.custoTotal ?? item.custo_total ?? item.vProd ?? item.valorTotal ?? item.valor
  );
  const acrescimos = [
    item.vFrete,
    item.vSeg,
    item.vOutro,
    item.vIPI,
    item.vICMSST,
  ].reduce((total, valor) => total + (numero(valor) || 0), 0);
  const desconto = numero(item.vDesc) || 0;
  const recuperaveis = new Set(
    (contexto.tributosRecuperaveis || []).map((tributo) => String(tributo).toUpperCase())
  );
  const tributosRecuperaveis = [
    ['ICMS', item.vICMS],
    ['IPI', item.vIPI],
    ['PIS', item.vPIS],
    ['COFINS', item.vCOFINS],
  ].reduce(
    (total, [tributo, valor]) => total + (recuperaveis.has(tributo) ? numero(valor) || 0 : 0),
    0
  );
  if (base != null && quantidade > 0) {
    return Math.max(0, base + acrescimos - desconto - tributosRecuperaveis) / quantidade;
  }
  const direto = numero(item.vUnCom ?? item.vUnTrib ?? item.valorUnitario);
  return direto != null ? direto : null;
}

function gerarMovimentos(itens, contexto = {}) {
  if (!Array.isArray(itens)) throw new TypeError('Itens devem ser um array.');
  return itens.map((item, indice) => {
    const produto = normalizarProduto(item);
    const quantidade = extrairQuantidade(item);
    const tipo = inferirTipo(item, contexto);
    const custoUnitario = extrairCustoUnitario(item, quantidade, tipo, contexto);
    return {
      id: item.id ?? item.itemId ?? `${contexto.origemId ?? contexto.documento ?? 'item'}:${indice + 1}`,
      sequencia: Number(item.sequencia ?? item.nItem ?? indice + 1),
      data: dataIso(item.data ?? item.dataEmissao ?? item.data_emissao ?? contexto.data),
      tipo,
      produto,
      quantidade,
      unidade: produto.unidade,
      custoUnitario,
      documento: texto(item.documento ?? contexto.documento) || null,
      origem: texto(item.origem ?? contexto.origem) || null,
      origemId: item.origemId ?? contexto.origemId ?? null,
      itemIndice: indice,
    };
  });
}

function criarDiagnostico() {
  return { bloqueios: [], avisos: [] };
}

function adicionarDiagnostico(diagnostico, nivel, codigo, mensagem, dados = {}) {
  diagnostico[nivel].push({ codigo, mensagem, ...dados });
}

function diagnosticarMovimentos(movimentos) {
  const diagnostico = criarDiagnostico();
  const unidades = new Map();

  for (const movimento of movimentos || []) {
    const referencia = { movimentoId: movimento.id, itemIndice: movimento.itemIndice };
    if (!movimento.produto?.identidade) {
      adicionarDiagnostico(diagnostico, 'bloqueios', 'ITEM_AUSENTE', 'Item sem identidade de produto.', referencia);
    }
    if (!(movimento.quantidade > 0)) {
      adicionarDiagnostico(diagnostico, 'bloqueios', 'QUANTIDADE_AUSENTE', 'Quantidade positiva não informada.', referencia);
    }
    if (!movimento.unidade) {
      adicionarDiagnostico(diagnostico, 'bloqueios', 'UNIDADE_AUSENTE', 'Unidade comercial não informada.', referencia);
    }
    if (!movimento.tipo) {
      adicionarDiagnostico(diagnostico, 'bloqueios', 'TIPO_AUSENTE', 'Tipo do movimento não identificado.', referencia);
    }
    if (
      [TIPOS.COMPRA, TIPOS.DEVOLUCAO_COMPRA].includes(movimento.tipo)
      && !numeroNaoNegativo(movimento.custoUnitario)
    ) {
      adicionarDiagnostico(diagnostico, 'bloqueios', 'CUSTO_AUSENTE', 'Custo de aquisição não informado.', referencia);
    }

    const identidade = movimento.produto?.identidade;
    if (identidade && movimento.unidade) {
      const anterior = unidades.get(identidade);
      if (anterior && anterior !== movimento.unidade) {
        adicionarDiagnostico(
          diagnostico,
          'bloqueios',
          'UNIDADE_INCOMPATIVEL',
          `Produto movimentado em unidades incompatíveis (${anterior} e ${movimento.unidade}).`,
          { ...referencia, produtoIdentidade: identidade, unidadeAnterior: anterior, unidadeAtual: movimento.unidade }
        );
      } else {
        unidades.set(identidade, movimento.unidade);
      }
    }
  }
  return diagnostico;
}

function ordenarCronologicamente(movimentos) {
  return [...movimentos].sort((a, b) => {
    const data = texto(a.data).localeCompare(texto(b.data));
    if (data !== 0) return data;
    const sequencia = Number(a.sequencia || 0) - Number(b.sequencia || 0);
    if (sequencia !== 0) return sequencia;
    return texto(a.id).localeCompare(texto(b.id));
  });
}

function aplicarConversoesUnidade(movimentos, saldosIniciais = [], conversoes = []) {
  const unidadeBase = new Map();
  for (const saldo of saldosIniciais || []) {
    const produto = saldo.produto?.identidade ? saldo.produto : normalizarProduto(saldo);
    const unidade = normalizarUnidade(saldo.unidade ?? produto.unidade);
    if (produto.identidade && unidade) unidadeBase.set(produto.identidade, unidade);
  }
  const regras = Array.isArray(conversoes) ? conversoes : [];
  return ordenarCronologicamente(movimentos || []).map((movimento) => {
    const identidade = movimento.produto?.identidade;
    const origem = normalizarUnidade(movimento.unidade);
    if (!identidade || !origem) return movimento;
    const destino = unidadeBase.get(identidade) || origem;
    unidadeBase.set(identidade, destino);
    if (origem === destino) return movimento;
    const direta = regras.find((regra) =>
      String(regra.produtoIdentidade ?? regra.identidade) === identidade
      && normalizarUnidade(regra.unidadeOrigem ?? regra.unidade_origem) === origem
      && normalizarUnidade(regra.unidadeDestino ?? regra.unidade_destino) === destino
    );
    const inversa = regras.find((regra) =>
      String(regra.produtoIdentidade ?? regra.identidade) === identidade
      && normalizarUnidade(regra.unidadeOrigem ?? regra.unidade_origem) === destino
      && normalizarUnidade(regra.unidadeDestino ?? regra.unidade_destino) === origem
    );
    const fator = numero(direta?.fator ?? inversa?.fator);
    if (!(fator > 0)) return movimento;
    const quantidade = direta
      ? round(movimento.quantidade * fator)
      : round(movimento.quantidade / fator);
    const custoUnitario = movimento.custoUnitario == null
      ? null
      : direta
        ? round(movimento.custoUnitario / fator)
        : round(movimento.custoUnitario * fator);
    return {
      ...movimento,
      quantidade,
      unidade: destino,
      custoUnitario,
      conversaoAplicada: {
        unidadeOrigem: origem,
        unidadeDestino: destino,
        fator: direta ? fator : 1 / fator,
      },
    };
  });
}

function calcularCustoMedioMovel(movimentos, saldosIniciais = [], conversoes = []) {
  const movimentosConvertidos = aplicarConversoesUnidade(movimentos, saldosIniciais, conversoes);
  const diagnostico = diagnosticarMovimentos(movimentosConvertidos);
  const estados = new Map();
  const processados = [];
  let cmv = 0;

  for (const saldo of saldosIniciais || []) {
    const produto = saldo.produto?.identidade ? saldo.produto : normalizarProduto(saldo);
    const quantidade = numero(saldo.quantidade);
    const custoUnitario = numero(saldo.custoUnitario ?? saldo.custo_unitario);
    if (
      produto.identidade
      && numeroNaoNegativo(quantidade)
      && numeroNaoNegativo(custoUnitario)
    ) {
      estados.set(produto.identidade, {
        produto,
        unidade: normalizarUnidade(saldo.unidade ?? produto.unidade),
        quantidade: round(quantidade),
        valor: round(quantidade * custoUnitario),
        custoMedio: round(custoUnitario),
      });
    }
  }

  for (const movimento of movimentosConvertidos) {
    const identidade = movimento.produto?.identidade;
    if (!identidade || !(movimento.quantidade > 0) || !movimento.tipo) {
      processados.push({ ...movimento, bloqueado: true, valorCusto: null });
      continue;
    }
    const estado = estados.get(identidade) || {
      produto: movimento.produto,
      unidade: movimento.unidade,
      quantidade: 0,
      valor: 0,
      custoMedio: 0,
    };
    const quantidadeAntes = estado.quantidade;
    const custoMedioAntes = estado.custoMedio;
    let custoAplicado = movimento.custoUnitario;
    let valorCusto = null;

    if (estado.unidade && movimento.unidade && estado.unidade !== movimento.unidade) {
      adicionarDiagnostico(
        diagnostico,
        'bloqueios',
        'UNIDADE_INCOMPATIVEL',
        `Produto movimentado em unidade incompatível com o saldo (${estado.unidade} e ${movimento.unidade}).`,
        {
          movimentoId: movimento.id,
          produtoIdentidade: identidade,
          unidadeAnterior: estado.unidade,
          unidadeAtual: movimento.unidade,
        }
      );
    }

    if (movimento.tipo === TIPOS.COMPRA || movimento.tipo === TIPOS.DEVOLUCAO_VENDA) {
      if (!numeroNaoNegativo(custoAplicado)) custoAplicado = estado.custoMedio;
      if (movimento.tipo === TIPOS.DEVOLUCAO_VENDA && !(custoAplicado > 0)) {
        adicionarDiagnostico(
          diagnostico,
          'bloqueios',
          'CUSTO_AUSENTE',
          'Devolução de venda sem custo histórico disponível.',
          { movimentoId: movimento.id, produtoIdentidade: identidade }
        );
      }
      valorCusto = round(movimento.quantidade * custoAplicado);
      estado.quantidade = round(estado.quantidade + movimento.quantidade);
      estado.valor = round(estado.valor + valorCusto);
      if (movimento.tipo === TIPOS.DEVOLUCAO_VENDA) {
        cmv = round(cmv - valorCusto, 2);
      }
    } else {
      if (!numeroNaoNegativo(custoAplicado) || movimento.tipo === TIPOS.VENDA) {
        custoAplicado = estado.custoMedio;
      }
      valorCusto = round(movimento.quantidade * custoAplicado);
      if (movimento.quantidade > estado.quantidade) {
        adicionarDiagnostico(
          diagnostico,
          'bloqueios',
          'ESTOQUE_NEGATIVO',
          'Saída maior que o saldo disponível.',
          {
            movimentoId: movimento.id,
            produtoIdentidade: identidade,
            saldoDisponivel: estado.quantidade,
            quantidadeSaida: movimento.quantidade,
          }
        );
      } else {
        estado.quantidade = round(estado.quantidade - movimento.quantidade);
        estado.valor = round(Math.max(0, estado.valor - valorCusto));
        if (movimento.tipo === TIPOS.VENDA) cmv = round(cmv + valorCusto, 2);
      }
    }

    estado.custoMedio = estado.quantidade > 0 ? round(estado.valor / estado.quantidade) : 0;
    estados.set(identidade, estado);
    processados.push({
      ...movimento,
      custoUnitarioAplicado: round(custoAplicado ?? 0),
      valorCusto: round(valorCusto ?? 0, 2),
      quantidadeAntes,
      quantidadeDepois: estado.quantidade,
      custoMedioAntes,
      custoMedioDepois: estado.custoMedio,
      bloqueado: movimento.quantidade > quantidadeAntes
        && [TIPOS.VENDA, TIPOS.DEVOLUCAO_COMPRA].includes(movimento.tipo),
    });
  }

  return {
    metodo: 'custo_medio_movel',
    cmv: round(cmv, 2),
    movimentos: processados,
    saldos: [...estados.values()],
    diagnostico,
    bloqueado: diagnostico.bloqueios.length > 0,
  };
}

function calcularCmvPeriodico({
  estoqueInicial,
  compras,
  devolucoesCompra = 0,
  estoqueFinal,
}) {
  const diagnostico = criarDiagnostico();
  const valores = {
    estoqueInicial: numero(estoqueInicial),
    compras: numero(compras),
    devolucoesCompra: numero(devolucoesCompra),
    estoqueFinal: numero(estoqueFinal),
  };
  for (const [campo, valor] of Object.entries(valores)) {
    if (!numeroNaoNegativo(valor)) {
      adicionarDiagnostico(
        diagnostico,
        'bloqueios',
        'VALOR_INVENTARIO_AUSENTE',
        `Valor inválido ou ausente: ${campo}.`,
        { campo }
      );
    }
  }
  const comprasLiquidas = round((valores.compras || 0) - (valores.devolucoesCompra || 0), 2);
  const cmv = round((valores.estoqueInicial || 0) + comprasLiquidas - (valores.estoqueFinal || 0), 2);
  if (cmv < 0) {
    adicionarDiagnostico(
      diagnostico,
      'bloqueios',
      'CMV_NEGATIVO',
      'Estoque final supera estoque inicial mais compras líquidas.'
    );
  }
  return {
    metodo: 'periodico',
    estoqueInicial: valores.estoqueInicial,
    compras: valores.compras,
    devolucoesCompra: valores.devolucoesCompra,
    comprasLiquidas,
    estoqueFinal: valores.estoqueFinal,
    cmv,
    diagnostico,
    bloqueado: diagnostico.bloqueios.length > 0,
  };
}

function prepararLancamentoCmv({
  empresaId,
  userId,
  competencia,
  data,
  cmv,
  contaCmvId,
  contaEstoqueId,
  metodo,
}) {
  const valor = round(cmv, 2);
  if (!(valor > 0)) throw new Error('CMV deve ser positivo para gerar lançamento.');
  if (!contaCmvId || !contaEstoqueId) throw new Error('Contas de CMV e Estoque são obrigatórias.');
  const comp = texto(competencia);
  if (!/^\d{6}$/.test(comp)) throw new Error('Competência inválida.');
  return {
    empresaId,
    userId,
    data: data || `${comp.slice(0, 4)}-${comp.slice(4, 6)}-01`,
    historico: `Apropriação de CMV — ${comp.slice(4, 6)}/${comp.slice(0, 4)} (${metodo || 'estoque'})`,
    documento: `CMV-${comp}`,
    origem: 'cmv_estoque',
    origemId: comp,
    tipoLote: 'cmv',
    partidas: [
      { contaId: contaCmvId, debito: valor, credito: 0 },
      { contaId: contaEstoqueId, debito: 0, credito: valor },
    ],
  };
}

module.exports = {
  TIPOS,
  normalizarDescricao,
  normalizarUnidade,
  normalizarProduto,
  inferirTipo,
  gerarMovimentos,
  diagnosticarMovimentos,
  calcularCustoMedioMovel,
  aplicarConversoesUnidade,
  calcularCmvPeriodico,
  prepararLancamentoCmv,
};
