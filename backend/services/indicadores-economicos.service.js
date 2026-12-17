const https = require('https');
const fetch = require('node-fetch');
const { poolReferencia: pool } = require('../config/database');
const logger = require('../utils/logger');

const CHAVE_CACHE = 'bcb-painel-v2';
const CACHE_MS = 20 * 60 * 60 * 1000;
const FETCH_TIMEOUT_MS = 15000;
const agent = new https.Agent({ family: 4, keepAlive: true });

const SERIES = {
  selicMeta: 432,
  selicEfetiva: 1178,
  cdi: 4389,
  ipca: 433,
  igpm: 189,
  inpc: 188,
  ibcBr: 24364,
  reservas: 13621,
};

const MODALIDADES_CREDITO = [
  { id: 'capital_giro', label: 'Capital de giro', nome: 'Capital de giro com prazo até 365 dias - Prefixado' },
  { id: 'conta_garantida', label: 'Conta garantida', nome: 'Conta garantida - Prefixado' },
  { id: 'desconto_duplicatas', label: 'Desconto de duplicatas', nome: 'Desconto de duplicatas - Prefixado' },
];

let refreshEmAndamento = null;
let timerDiario = null;

async function garantirTabela() {
  await pool.query(`
    CREATE TABLE IF NOT EXISTS indicadores_economicos_cache (
      chave TEXT PRIMARY KEY,
      payload JSONB NOT NULL,
      referencia_max DATE,
      atualizado_em TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
  `);
}

async function fetchJson(url, timeoutMs = FETCH_TIMEOUT_MS) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const resposta = await fetch(url, {
      signal: controller.signal,
      agent,
      headers: { Accept: 'application/json', 'User-Agent': 'Nexo Automação Contábil/1.0' },
    });
    if (!resposta.ok) throw new Error(`HTTP ${resposta.status}`);
    const texto = await resposta.text();
    return JSON.parse(texto.replace(/^\/\*/, '').replace(/\*\/$/, ''));
  } finally {
    clearTimeout(timer);
  }
}

function dataBrParaIso(data) {
  const match = String(data || '').match(/^(\d{2})\/(\d{2})\/(\d{4})$/);
  return match ? `${match[3]}-${match[2]}-${match[1]}` : null;
}

function dataIsoParaBrApi(data) {
  const [ano, mes, dia] = data.split('-');
  return `${mes}-${dia}-${ano}`;
}

function dataHojeIso() {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo' }).format(new Date());
}

function menosDiasIso(iso, dias) {
  const data = new Date(`${iso}T12:00:00-03:00`);
  data.setDate(data.getDate() - dias);
  return data.toISOString().slice(0, 10);
}

function ordenarSerieValida(itens, hoje = dataHojeIso()) {
  return itens
    .map((item) => ({ data: dataBrParaIso(item.data), valor: Number(item.valor) }))
    .filter((item) => item.data && item.data <= hoje && Number.isFinite(item.valor))
    .sort((a, b) => a.data.localeCompare(b.data));
}

function ultimo(itens) {
  return itens.length ? itens[itens.length - 1] : null;
}

function acumularPercentuais(itens, quantidade = 12) {
  const janela = itens.slice(-quantidade);
  if (janela.length < quantidade) return null;
  return (janela.reduce((fator, item) => fator * (1 + item.valor / 100), 1) - 1) * 100;
}

function referenciaMes(iso) {
  return iso ? `${iso.slice(5, 7)}/${iso.slice(0, 4)}` : null;
}

async function buscarSerie(codigo, ultimos = 15) {
  const url = `https://api.bcb.gov.br/dados/serie/bcdata.sgs.${codigo}/dados/ultimos/${ultimos}?formato=json`;
  return ordenarSerieValida(await fetchJson(url, 30000));
}

async function buscarSeriePeriodo(codigo, dias) {
  const fim = dataHojeIso();
  const inicio = menosDiasIso(fim, dias);
  const url = `https://api.bcb.gov.br/dados/serie/bcdata.sgs.${codigo}/dados?formato=json&dataInicial=${inicio.split('-').reverse().join('/')}&dataFinal=${fim.split('-').reverse().join('/')}`;
  return ordenarSerieValida(await fetchJson(url, 30000));
}

async function buscarPtax(codigoMoeda) {
  const fim = dataHojeIso();
  const inicio = menosDiasIso(fim, 45);
  const params = new URLSearchParams({
    '@moeda': `'${codigoMoeda}'`,
    '@dataInicial': `'${dataIsoParaBrApi(inicio)}'`,
    '@dataFinalCotacao': `'${dataIsoParaBrApi(fim)}'`,
    '$format': 'json',
    '$orderby': 'dataHoraCotacao desc',
    '$top': '240',
  });
  const base = 'https://olinda.bcb.gov.br/olinda/servico/PTAX/versao/v1/odata/';
  const funcao = 'CotacaoMoedaPeriodo(moeda=@moeda,dataInicial=@dataInicial,dataFinalCotacao=@dataFinalCotacao)';
  const payload = await fetchJson(`${base}${funcao}?${params.toString().replace(/\+/g, '%20')}`);
  const itens = payload.value || [];
  const porDia = itens.reduce((acc, cotacao) => {
    const data = String(cotacao.dataHoraCotacao).slice(0, 10);
    const atual = acc[data];
    if (!atual || cotacao.tipoBoletim === 'Fechamento' || String(cotacao.dataHoraCotacao) > String(atual.dataHoraCotacao)) acc[data] = cotacao;
    return acc;
  }, {});
  const fechamentos = Object.values(porDia).sort((a, b) => String(b.dataHoraCotacao).localeCompare(String(a.dataHoraCotacao)));
  const item = fechamentos[0];
  if (!item || !Number.isFinite(Number(item.cotacaoVenda))) throw new Error(`PTAX ${codigoMoeda} sem fechamento`);
  return {
    valor: Number(item.cotacaoVenda),
    data: String(item.dataHoraCotacao).slice(0, 10),
    tipo: item.tipoBoletim || 'Fechamento',
    historico: fechamentos.slice(0, 30).reverse().map((cotacao) => Number(cotacao.cotacaoVenda)).filter(Number.isFinite),
  };
}

function mediana(valores) {
  const ordenados = valores.filter(Number.isFinite).sort((a, b) => a - b);
  if (!ordenados.length) return null;
  const meio = Math.floor(ordenados.length / 2);
  return ordenados.length % 2
    ? ordenados[meio]
    : (ordenados[meio - 1] + ordenados[meio]) / 2;
}

async function buscarPeriodoCredito() {
  const url = 'https://olinda.bcb.gov.br/olinda/servico/taxaJuros/versao/v2/odata/TaxasJurosDiariaPorInicioPeriodo?%24top=1&%24format=json';
  const payload = await fetchJson(url, 30000);
  const item = payload.value?.[0];
  if (!item?.InicioPeriodo) throw new Error('BCB crédito sem período disponível');
  return { inicio: item.InicioPeriodo, fim: item.FimPeriodo };
}

async function buscarModalidadeCredito(modalidade) {
  const inicio = menosDiasIso(dataHojeIso(), 120);
  const filtro = `InicioPeriodo ge '${inicio}' and Segmento eq 'PESSOA JURÍDICA' and Modalidade eq '${modalidade.nome}'`;
  const params = new URLSearchParams({
    '$filter': filtro,
    '$select': 'InicioPeriodo,FimPeriodo,TaxaJurosAoAno',
    '$orderby': 'InicioPeriodo desc',
    '$top': '1000',
    '$format': 'json',
  });
  const base = 'https://olinda.bcb.gov.br/olinda/servico/taxaJuros/versao/v2/odata/TaxasJurosDiariaPorInicioPeriodo';
  const payload = await fetchJson(`${base}?${params.toString().replace(/\+/g, '%20')}`, 30000);
  const periodos = (payload.value || []).reduce((acc, item) => {
    const taxa = Number(item.TaxaJurosAoAno);
    if (!Number.isFinite(taxa) || taxa <= 0) return acc;
    if (!acc[item.InicioPeriodo]) acc[item.InicioPeriodo] = { fim: item.FimPeriodo, taxas: [] };
    acc[item.InicioPeriodo].taxas.push(taxa);
    return acc;
  }, {});
  const serie = Object.entries(periodos).map(([data, grupo]) => ({
    data,
    fim: grupo.fim,
    valor: mediana(grupo.taxas),
    amostra: grupo.taxas.length,
  })).sort((a, b) => a.data.localeCompare(b.data)).slice(-12);
  const atual = serie.at(-1);
  const taxas = atual?.amostra ? periodos[atual.data].taxas : [];
  const valor = atual?.valor;
  if (valor == null) throw new Error(`BCB crédito sem dados para ${modalidade.label}`);
  return {
    id: modalidade.id,
    label: modalidade.label,
    valor,
    amostra: taxas.length,
    referencia: atual.fim,
    inicio: atual.data,
    historico: serie.map((item) => item.valor),
  };
}

async function buscarExpectativa(indicador) {
  const ano = dataHojeIso().slice(0, 4);
  const filtro = `Indicador eq '${indicador}' and DataReferencia eq '${ano}'`;
  const params = new URLSearchParams({
    '$filter': filtro,
    '$orderby': 'Data desc',
    '$top': '16',
    '$format': 'json',
  });
  const base = 'https://olinda.bcb.gov.br/olinda/servico/Expectativas/versao/v1/odata/ExpectativasMercadoAnuais';
  const payload = await fetchJson(`${base}?${params.toString().replace(/\+/g, '%20')}`);
  const itens = payload.value || [];
  const item = itens[0];
  if (!item || !Number.isFinite(Number(item.Mediana))) throw new Error(`Focus sem ${indicador}`);
  return {
    indicador,
    valor: Number(item.Mediana),
    data: item.Data,
    ano: item.DataReferencia,
    respondentes: Number(item.numeroRespondentes) || null,
    historico: itens.slice().reverse().map((registro) => Number(registro.Mediana)).filter(Number.isFinite),
  };
}

function itemPainel(id, label, valor, referencia, extra = {}) {
  return { id, label, valor, referencia, ...extra };
}

async function coletarIndicadores() {
  const fontes = {
    selicMeta: () => buscarSeriePeriodo(SERIES.selicMeta, 1825),
    selicEfetiva: () => buscarSeriePeriodo(SERIES.selicEfetiva, 120),
    cdi: () => buscarSeriePeriodo(SERIES.cdi, 120),
    ipca: () => buscarSeriePeriodo(SERIES.ipca, 1000),
    igpm: () => buscarSeriePeriodo(SERIES.igpm, 1000),
    inpc: () => buscarSeriePeriodo(SERIES.inpc, 1000),
    ibcBr: () => buscarSeriePeriodo(SERIES.ibcBr, 1000),
    reservas: () => buscarSeriePeriodo(SERIES.reservas, 120),
    dolar: () => buscarPtax('USD'),
    euro: () => buscarPtax('EUR'),
    periodoCredito: buscarPeriodoCredito,
  };
  const nomes = Object.keys(fontes);
  const resultados = await Promise.allSettled(nomes.map((nome) => fontes[nome]()));
  const dados = resultados.reduce((acc, resultado, indice) => {
    if (resultado.status === 'fulfilled') acc[nomes[indice]] = resultado.value;
    else logger.warn('indicadores-bcb', `${nomes[indice]}: ${resultado.reason?.message || 'falha'}`);
    return acc;
  }, {});
  const obrigatorias = ['selicMeta', 'selicEfetiva', 'cdi', 'ipca', 'igpm', 'inpc', 'dolar', 'euro'];
  const ausentes = obrigatorias.filter((nome) => !dados[nome]?.length && !dados[nome]?.valor);
  if (ausentes.length) throw new Error(`fontes essenciais indisponíveis: ${ausentes.join(', ')}`);

  const { selicMeta, selicEfetiva, cdi, ipca, igpm, inpc, ibcBr = [], reservas = [], dolar, euro, periodoCredito } = dados;
  const creditoResultados = await Promise.allSettled(MODALIDADES_CREDITO.map(buscarModalidadeCredito));
  const credito = creditoResultados.filter((item) => item.status === 'fulfilled').map((item) => item.value);
  const focusResultados = await Promise.allSettled(['IPCA', 'PIB Total', 'Selic', 'Câmbio'].map(buscarExpectativa));
  const focus = focusResultados.filter((item) => item.status === 'fulfilled').map((item) => item.value);

  const ipcaAtual = ultimo(ipca);
  const igpmAtual = ultimo(igpm);
  const inpcAtual = ultimo(inpc);
  const selicMetaAtual = ultimo(selicMeta);
  const selicEfetivaAtual = ultimo(selicEfetiva);
  const cdiAtual = ultimo(cdi);
  const ibcBrAtual = ultimo(ibcBr);
  const reservasAtual = ultimo(reservas);

  const historico = (serie) => serie.slice(-16).map((item) => item.valor);
  const historico12m = (serie) => serie.slice(-19).map((_, indice, lista) => {
    const fim = lista.slice(0, indice + 1);
    return acumularPercentuais(fim, 12);
  }).filter(Number.isFinite).slice(-16);

  const grupos = {
    inflacao: [
      itemPainel('ipca_mes', 'IPCA mês', ipcaAtual.valor, referenciaMes(ipcaAtual.data), { historico: historico(ipca) }),
      itemPainel('ipca_12m', 'IPCA 12m', acumularPercentuais(ipca), referenciaMes(ipcaAtual.data), { historico: historico12m(ipca) }),
      itemPainel('igpm_mes', 'IGP-M mês', igpmAtual.valor, referenciaMes(igpmAtual.data), { historico: historico(igpm) }),
      itemPainel('igpm_12m', 'IGP-M 12m', acumularPercentuais(igpm), referenciaMes(igpmAtual.data), { historico: historico12m(igpm) }),
      itemPainel('inpc_mes', 'INPC mês', inpcAtual.valor, referenciaMes(inpcAtual.data), { historico: historico(inpc) }),
      itemPainel('inpc_12m', 'INPC 12m', acumularPercentuais(inpc), referenciaMes(inpcAtual.data), { historico: historico12m(inpc) }),
    ],
    juros: [
      itemPainel('selic_meta', 'Selic meta', selicMetaAtual.valor, selicMetaAtual.data, { unidade: '% a.a.', historico: historico(selicMeta) }),
      itemPainel('selic_efetiva', 'Selic efetiva', selicEfetivaAtual.valor, selicEfetivaAtual.data, { unidade: '% a.a.', historico: historico(selicEfetiva) }),
      itemPainel('cdi', 'CDI', cdiAtual.valor, cdiAtual.data, { unidade: '% a.a.', historico: historico(cdi) }),
    ],
    cambio: [
      itemPainel('usd_ptax', 'Dólar venda', dolar.valor, dolar.data, { unidade: 'BRL', historico: dolar.historico }),
      itemPainel('eur_ptax', 'Euro venda', euro.valor, euro.data, { unidade: 'BRL', historico: euro.historico }),
    ],
    credito: credito.map((item) => itemPainel(item.id, item.label, item.valor, item.referencia, {
      unidade: '% a.a.',
      amostra: item.amostra,
      historico: item.historico,
    })),
    atividade: [
      ibcBrAtual && itemPainel('ibc_br', 'IBC-Br', ibcBrAtual.valor, referenciaMes(ibcBrAtual.data), { unidade: 'pontos', historico: historico(ibcBr) }),
      reservasAtual && itemPainel('reservas', 'Reservas internacionais', reservasAtual.valor, reservasAtual.data, { unidade: 'US$ milhões', historico: historico(reservas) }),
    ].filter(Boolean),
    expectativas: focus.map((item) => itemPainel(
      `focus_${item.indicador.toLowerCase().replace(/\W+/g, '_')}`,
      `${item.indicador} ${item.ano}`,
      item.valor,
      item.data,
      {
        unidade: item.indicador === 'PIB Total' ? '%' : item.indicador === 'Câmbio' ? 'BRL' : '%',
        respondentes: item.respondentes,
        historico: item.historico,
      }
    )),
  };

  const referencias = Object.values(grupos).flat().map((item) => item.referencia).filter((ref) => /^\d{4}-\d{2}-\d{2}$/.test(ref));
  return {
    fonte: 'Banco Central do Brasil',
    grupos,
    creditoPeriodo: periodoCredito || null,
    referenciaMax: referencias.sort().at(-1) || dataHojeIso(),
    coletadoEm: new Date().toISOString(),
    stale: false,
  };
}

async function salvarCache(payload) {
  await garantirTabela();
  await pool.query(
    `INSERT INTO indicadores_economicos_cache (chave, payload, referencia_max, atualizado_em)
     VALUES ($1, $2::jsonb, $3, NOW())
     ON CONFLICT (chave) DO UPDATE
       SET payload = EXCLUDED.payload,
           referencia_max = EXCLUDED.referencia_max,
           atualizado_em = NOW()`,
    [CHAVE_CACHE, JSON.stringify(payload), payload.referenciaMax]
  );
}

async function lerCache() {
  await garantirTabela();
  const resultado = await pool.query(
    `SELECT payload, atualizado_em FROM indicadores_economicos_cache WHERE chave = $1`,
    [CHAVE_CACHE]
  );
  if (!resultado.rows.length) return null;
  return { payload: resultado.rows[0].payload, atualizadoEm: resultado.rows[0].atualizado_em };
}

async function atualizarIndicadores() {
  if (refreshEmAndamento) return refreshEmAndamento;
  refreshEmAndamento = (async () => {
    const payload = await coletarIndicadores();
    await salvarCache(payload);
    console.log(`[indicadores-bcb] atualizados · referência ${payload.referenciaMax}`);
    return payload;
  })().finally(() => {
    refreshEmAndamento = null;
  });
  return refreshEmAndamento;
}

async function obterIndicadores() {
  const cache = await lerCache();
  if (!cache) return atualizarIndicadores();
  const idade = Date.now() - new Date(cache.atualizadoEm).getTime();
  if (idade >= CACHE_MS) {
    atualizarIndicadores().catch((erro) => logger.warn('indicadores-bcb', `refresh: ${erro.message}`));
  }
  return { ...cache.payload, stale: idade >= CACHE_MS };
}

function msAteProximaExecucao() {
  const agora = new Date();
  const partes = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'America/Sao_Paulo', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', hour12: false,
  }).formatToParts(agora).reduce((acc, parte) => ({ ...acc, [parte.type]: parte.value }), {});
  const alvo = new Date(`${partes.year}-${partes.month}-${partes.day}T06:10:00-03:00`);
  if (alvo <= agora) alvo.setDate(alvo.getDate() + 1);
  return alvo.getTime() - agora.getTime();
}

function iniciarAgendadorIndicadores() {
  if (timerDiario) return { ativo: true };
  const agendar = () => {
    timerDiario = setTimeout(async () => {
      try {
        await atualizarIndicadores();
      } catch (erro) {
        logger.warn('indicadores-bcb', `job diário: ${erro.message}`);
      } finally {
        timerDiario = null;
        agendar();
      }
    }, msAteProximaExecucao());
    timerDiario.unref?.();
  };
  obterIndicadores().catch((erro) => logger.warn('indicadores-bcb', `boot: ${erro.message}`));
  agendar();
  return { ativo: true, horario: '06:10', timezone: 'America/Sao_Paulo' };
}

module.exports = {
  acumularPercentuais,
  atualizarIndicadores,
  coletarIndicadores,
  iniciarAgendadorIndicadores,
  mediana,
  obterIndicadores,
  ordenarSerieValida,
};
