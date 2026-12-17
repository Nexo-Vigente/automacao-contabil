/** Códigos de receita previdenciários (e-Social / INSS) na DCTFWeb v3. */
const COD_RECEITA_ESOCIAL_PREFIXES = ['1082', '1138', '0561', '1646', '1099', '0588', '1080', '1091'];

/** Códigos típicos MIT (PIS/COFINS/IRPJ/CSLL). */
const COD_RECEITA_MIT_PREFIXES = ['2172', '8109', '2372', '2089', '5856', '6912'];

/** idsSistemaOrigem — domínio Serpro GERARGUIA31 (DCTFWeb). */
const DCTF_IDS_SISTEMA_ORIGEM = {
  ESOCIAL: 1,
  MIT: 8,
};

function receitaTemPrefixo(cod, prefixes) {
  const c = String(cod || '').replace(/\D/g, '');
  return prefixes.some((p) => c.startsWith(p));
}

function parseValorDctf(str) {
  const s = String(str || '').trim();
  if (!s) return 0;
  if (s.includes(',')) {
    const n = Number(s.replace(/\./g, '').replace(',', '.'));
    return Number.isFinite(n) ? n : 0;
  }
  const n = Number(s);
  return Number.isFinite(n) ? n : 0;
}

/**
 * Extrai indicadores do XML DCTF (CONSXMLDECLARACAO38 / declaração assinada).
 * @param {string} xmlUtf8
 */
function parseDctfXmlIndicadores(xmlUtf8) {
  if (!xmlUtf8 || typeof xmlUtf8 !== 'string') {
    return {
      temEsocial: false,
      temMit: false,
      receitas: [],
      debitoApurado: 0,
      indRetificacao: null,
      indZerada: null,
    };
  }

  const receitas = [...xmlUtf8.matchAll(/<codReceita>(\d+)<\/codReceita>/gi)].map((m) => m[1]);
  const valores = [...xmlUtf8.matchAll(/<ctValor>([^<]+)<\/ctValor>/gi)].map((m) => parseValorDctf(m[1]));

  const temEsocial = receitas.some((r) => receitaTemPrefixo(r, COD_RECEITA_ESOCIAL_PREFIXES));
  const temMit = receitas.some((r) => receitaTemPrefixo(r, COD_RECEITA_MIT_PREFIXES));
  const indRetificacao = xmlUtf8.match(/<indRetificacao>(\d+)<\/indRetificacao>/i)?.[1] ?? null;
  const indZerada = xmlUtf8.match(/<indZerada>(\d+)<\/indZerada>/i)?.[1] ?? null;
  const debitoApurado = valores.reduce((acc, v) => acc + v, 0);

  return {
    temEsocial,
    temMit,
    receitas,
    debitoApurado,
    indRetificacao,
    indZerada,
  };
}

function mapTipoDeclaracao(indRetificacao, indZerada, debitoApurado) {
  const ret = String(indRetificacao ?? '');
  const debito = Number(debitoApurado) || 0;
  const zerada = debito === 0 && (String(indZerada ?? '') === '1');
  if (ret === '2' || ret === '3') {
    return zerada ? 'Retificadora sem movimento' : 'Retificadora';
  }
  return zerada ? 'Original sem movimento' : 'Original';
}

function montarOrigemDctf({ temEsocial, temMit }) {
  const partes = [];
  if (temEsocial) partes.push('eSocial');
  if (temMit) partes.push('MIT');
  return partes.length ? partes.join(', ') : '—';
}

/** Número do recibo de entrega (OutrasInformacoes) — usado no GERARGUIA31. */
function extrairNumeroReciboEntregaDctfXml(xmlUtf8) {
  if (!xmlUtf8) return null;
  const m = xmlUtf8.match(/<numeroRecibo>(\d{10,})<\/numeroRecibo>/i);
  return m ? m[1] : null;
}

/** Débitos apurados no XML DCTF (A050). */
function parseDebitosDctfXml(xmlUtf8) {
  if (!xmlUtf8) return [];
  const blocos = [...xmlUtf8.matchAll(/<CreditoTributarioApurado>([\s\S]*?)<\/CreditoTributarioApurado>/gi)];
  return blocos.map((b) => {
    const frag = b[1];
    const codReceita = frag.match(/<codReceita>(\d+)<\/codReceita>/i)?.[1] || '';
    const grupo = frag.match(/<ctDescGrupo>([^<]+)<\/ctDescGrupo>/i)?.[1] || '';
    const descricao = frag.match(/<ctDescricaoTributo>([^<]+)<\/ctDescricaoTributo>/i)?.[1] || '';
    const valor = parseValorDctf(frag.match(/<saldoaPagar>([^<]+)<\/saldoaPagar>/i)?.[1]
      || frag.match(/<ctValor>([^<]+)<\/ctValor>/i)?.[1]);
    const origem = receitaTemPrefixo(codReceita, COD_RECEITA_ESOCIAL_PREFIXES) ? 'esocial'
      : receitaTemPrefixo(codReceita, COD_RECEITA_MIT_PREFIXES) ? 'mit' : 'outro';
    return { codReceita, grupo, descricao, valor, origem };
  });
}

function totalDebitosPorOrigem(debitos, origem) {
  return (debitos || [])
    .filter((d) => d.origem === origem)
    .reduce((acc, d) => acc + (Number(d.valor) || 0), 0);
}

/** DARF só existe a partir de R$ 10,00 (Lei 9.430/1996, art. 68). */
const LIMITE_DARF_CENTAVOS = 1000;
const MESES_DARF = [
  'janeiro', 'fevereiro', 'março', 'abril', 'maio', 'junho',
  'julho', 'agosto', 'setembro', 'outubro', 'novembro', 'dezembro',
];

function centavosDarf(valor) {
  const n = Number(valor);
  if (!Number.isFinite(n)) return null;
  return Math.round(n * 100);
}

function moedaDarf(centavos) {
  const abs = Math.abs(Number(centavos) || 0);
  const reais = Math.floor(abs / 100);
  const cents = String(abs % 100).padStart(2, '0');
  const reaisFmt = String(reais).replace(/\B(?=(\d{3})+(?!\d))/g, '.');
  return `${centavos < 0 ? '-' : ''}R$ ${reaisFmt},${cents}`;
}

function labelCompetenciaDarf(competencia) {
  const c = String(competencia || '');
  const mes = Number(c.slice(4, 6));
  const ano = c.slice(0, 4);
  if (!ano || mes < 1 || mes > 12) return c || 'competência';
  return `${MESES_DARF[mes - 1]}/${ano}`;
}

/** Frase da Receita quando o GERARGUIA31 recusa a guia. Outros erros de negócio não entram. */
function ehSaldoAbaixoDoMinimoDarf(texto) {
  const t = String(texto || '');
  return /saldo a pagar/i.test(t) && /inferior a R\$\s*10[,.]00/i.test(t);
}

/**
 * Soma o saldo a pagar dos tributos do MIT no XML já salvo.
 * Devolve null se não houver saldo do MIT, se for zero ou se for R$ 10,00 ou mais.
 * Não usa esse número para contradizer a Receita.
 */
function saldoMitNoXmlDctf(xmlUtf8) {
  const debitos = parseDebitosDctfXml(xmlUtf8).filter((d) => d.origem === 'mit');
  if (!debitos.length) return { valor: null };
  const centavos = debitos.reduce((acc, d) => acc + (centavosDarf(d.valor) || 0), 0);
  if (centavos <= 0 || centavos >= LIMITE_DARF_CENTAVOS) return { valor: null };
  return { valor: centavos / 100 };
}

/** Linhas do MIT com saldo a pagar, na ordem do XML. Não inventa tributo. */
function linhasMitNoXmlDctf(xmlUtf8) {
  return parseDebitosDctfXml(xmlUtf8)
    .filter((d) => d.origem === 'mit' && (centavosDarf(d.valor) || 0) > 0)
    .map((d) => ({
      tributo: String(d.descricao || d.grupo || 'Tributo').trim() || 'Tributo',
      codigo: d.codReceita || '-',
      valor: (centavosDarf(d.valor) || 0) / 100,
    }));
}

function resumirSaldosAcumulados(itens) {
  const lista = (itens || []).map((item) => {
    const centavos = item?.valor == null ? null : centavosDarf(item.valor);
    return {
      competencia: String(item?.competencia || ''),
      valor: centavos == null ? null : centavos / 100,
    };
  }).filter((item) => item.competencia);
  const conhecidos = lista.filter((item) => item.valor != null);
  const somaCentavos = conhecidos.reduce((acc, item) => acc + centavosDarf(item.valor), 0);
  const somaConfiavel = lista.length > 0 && conhecidos.length === lista.length;
  return {
    itens: lista,
    soma: conhecidos.length ? somaCentavos / 100 : null,
    somaConfiavel,
    atingeMinimo: somaConfiavel && somaCentavos >= LIMITE_DARF_CENTAVOS,
  };
}

function mensagemSaldosAcumulados(resumo) {
  const itens = resumo?.itens || [];
  if (!itens.length) return '';
  const partes = itens.map((item) => (
    item.valor == null
      ? `${labelCompetenciaDarf(item.competencia)} (valor não veio no XML)`
      : `${labelCompetenciaDarf(item.competencia)} (${moedaDarf(centavosDarf(item.valor))})`
  ));
  const lista = partes.join(', ');
  if (!resumo.somaConfiavel) {
    return `Em aberto na Receita: ${lista}. Sem multa e sem juros. A soma fica para quando cada XML tiver o saldo.`;
  }
  const soma = moedaDarf(centavosDarf(resumo.soma));
  if (resumo.atingeMinimo) {
    return `Em aberto na Receita: ${lista}. A soma é ${soma}. No e-CAC, emita o DARF em lote marcando essas competências. Cada declaração segue abaixo de R$ 10,00.`;
  }
  return `Em aberto na Receita: ${lista}. Soma ${soma}. Sem multa e sem juros até atingir R$ 10,00.`;
}

function textoAuditoriaGuiaAcumulada(valor) {
  if (valor == null) {
    return 'Saldo acumulado abaixo de R$ 10,00. A Receita não emitiu a DARF. Sem multa e sem juros. O valor não veio no XML da declaração.';
  }
  return `Saldo acumulado abaixo de R$ 10,00. ${moedaDarf(centavosDarf(valor))} seguem em aberto na DCTFWeb, sem multa e sem juros.`;
}

module.exports = {
  parseValorDctf,
  parseDctfXmlIndicadores,
  parseDebitosDctfXml,
  extrairNumeroReciboEntregaDctfXml,
  totalDebitosPorOrigem,
  ehSaldoAbaixoDoMinimoDarf,
  saldoMitNoXmlDctf,
  linhasMitNoXmlDctf,
  resumirSaldosAcumulados,
  mensagemSaldosAcumulados,
  textoAuditoriaGuiaAcumulada,
  labelCompetenciaDarf,
  centavosDarf,
  moedaDarf,
  mapTipoDeclaracao,
  montarOrigemDctf,
  COD_RECEITA_ESOCIAL_PREFIXES,
  COD_RECEITA_MIT_PREFIXES,
  DCTF_IDS_SISTEMA_ORIGEM,
};
