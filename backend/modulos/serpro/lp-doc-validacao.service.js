/**
 * Validação de comprovantes LP — CNPJ, competência e conteúdo do PDF.
 */
const pdfTexto = require('../../services/pdf-texto.service');

let pdfParse;
try {
  pdfParse = require('pdf-parse');
} catch {
  pdfParse = null;
}

const MESES_NOME = {
  janeiro: 1, fevereiro: 2, marco: 3, março: 3, abril: 4, maio: 5, junho: 6,
  julho: 7, agosto: 8, setembro: 9, outubro: 10, novembro: 11, dezembro: 12,
};

const MESES_ABREV = {
  jan: 1, fev: 2, mar: 3, abr: 4, mai: 5, jun: 6,
  jul: 7, ago: 8, set: 9, out: 10, nov: 11, dez: 12,
};

function normalizarMesToken(raw) {
  const t = String(raw || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .trim();
  if (MESES_NOME[t]) return MESES_NOME[t];
  const abrev = t.slice(0, 3);
  if (MESES_ABREV[abrev]) return MESES_ABREV[abrev];
  return null;
}

function competenciaDeMesNome(mesToken, ano) {
  const mes = normalizarMesToken(mesToken);
  if (!mes) return null;
  return competenciaDeAnoMes(ano, mes);
}

function onlyDigits(v) {
  return String(v || '').replace(/\D/g, '');
}

function normalizarCnpj(v) {
  const d = onlyDigits(v);
  return d.length === 14 ? d : null;
}

/** Competência AAAAMM plausível — ano 2000–2099 e mês 01–12 (descarta lixo tipo "000150"). */
function competenciaAAAAMMValida(v) {
  const d = onlyDigits(v);
  if (d.length !== 6) return null;
  const ano = Number(d.slice(0, 4));
  const mes = Number(d.slice(4, 6));
  if (ano < 2000 || ano > 2099) return null;
  if (mes < 1 || mes > 12) return null;
  return d;
}

/** CNPJ com dígito verificador correto — descarta 14 dígitos que são timestamp (ex.: 07072026155918). */
function cnpjDvValido(v) {
  const d = onlyDigits(v);
  if (d.length !== 14) return false;
  if (/^(\d)\1{13}$/.test(d)) return false;
  const dv = (base, pesos) => {
    const soma = pesos.reduce((acc, p, i) => acc + Number(base[i]) * p, 0);
    const r = soma % 11;
    return r < 2 ? 0 : 11 - r;
  };
  const p1 = [5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2];
  const p2 = [6, 5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2];
  if (dv(d.slice(0, 12), p1) !== Number(d[12])) return false;
  return dv(d.slice(0, 13), p2) === Number(d[13]);
}

function competenciaDeAnoMes(ano, mes) {
  const y = Number(ano);
  const m = Number(mes);
  if (!y || m < 1 || m > 12) return null;
  return `${y}${String(m).padStart(2, '0')}`;
}

function competenciaLabel(comp) {
  if (!comp || comp.length !== 6) return comp;
  return `${comp.slice(4, 6)}/${comp.slice(0, 4)}`;
}

async function extrairTextoPdf(buf) {
  if (!pdfParse || !buf?.length) return '';
  try {
    const parsed = await pdfParse(buf);
    return String(parsed.text || '').replace(/\s+/g, ' ').trim();
  } catch {
    return '';
  }
}

function extrairCnpjsDeTexto(texto) {
  const found = new Set();
  const t = String(texto || '');
  const reFmt = /\d{2}\.?\d{3}\.?\d{3}\/?\d{4}-?\d{2}/g;
  let m;
  while ((m = reFmt.exec(t)) !== null) {
    const c = normalizarCnpj(m[0]);
    if (c) found.add(c);
  }
  const reLabel = /CNPJ[:\s]*([\d./-]{14,20})/gi;
  while ((m = reLabel.exec(t)) !== null) {
    const c = normalizarCnpj(m[1]);
    if (c) found.add(c);
  }
  const reCpfCnpj = /CPF\s*\/\s*CNPJ[:\s]*([\d./-]{14,20})/gi;
  while ((m = reCpfCnpj.exec(t)) !== null) {
    const c = normalizarCnpj(m[1]);
    if (c) found.add(c);
  }
  return [...found];
}

/** DAMSP SP e guias com mês por extenso/abrev — ex.: Incidência MAI / 2026, Abril/2026, Abril 2026 */
function extrairCompetenciaMesNome(texto) {
  const t = String(texto || '');

  let m = t.match(/incid[eê]ncia[:\s]*([a-zA-ZçÇáéíóúãõÃÕ]+)\s*\/\s*(20\d{2})/i);
  if (m) {
    const comp = competenciaDeMesNome(m[1], m[2]);
    if (comp) return comp;
  }

  const reMesAno = /\b(janeiro|fevereiro|mar[cç]o|abril|maio|junho|julho|agosto|setembro|outubro|novembro|dezembro|jan|fev|mar|abr|mai|jun|jul|ago|set|out|nov|dez)\b\s*(?:\/\s*|\s+de\s+|\s+)(20\d{2})\b/gi;
  let hit = null;
  while ((m = reMesAno.exec(t)) !== null) {
    const comp = competenciaDeMesNome(m[1], m[2]);
    if (comp) hit = comp;
  }
  if (hit) return hit;

  return null;
}

/**
 * Coleta competências escritas com mês por extenso sem escolher pela ordem do PDF.
 * Alguns geradores SENDA achatam as colunas e deixam o valor do PA centenas de
 * caracteres depois do rótulo "Período de Apuração". Nesses casos, só há prova
 * suficiente quando resta um único mês/ano no documento após retirar vencimentos.
 */
function extrairCompetenciasMesNomeUnicas(texto) {
  const encontrados = new Set();
  const reMesAno = /\b(janeiro|fevereiro|mar[cç]o|abril|maio|junho|julho|agosto|setembro|outubro|novembro|dezembro|jan|fev|mar|abr|mai|jun|jul|ago|set|out|nov|dez)\b\s*(?:\/\s*|\s+de\s+|\s+)(20\d{2})(?=\D|$|(?:0[1-9]|[12]\d|3[01])\/(?:0[1-9]|1[0-2])\/20\d{2}\b)/gi;
  let m;
  while ((m = reMesAno.exec(String(texto || ''))) !== null) {
    const comp = competenciaDeMesNome(m[1], m[2]);
    if (comp) encontrados.add(comp);
  }
  return [...encontrados];
}

function pareceGuiaDasSispar(texto) {
  const t = String(texto || '').toLowerCase();
  return (t.includes('simples nacional') || t.includes('documento de arrecada') || t.includes('doc arrecadacao'))
    && (t.includes('sispar') || t.includes('pgfn') || t.includes('rec.divida') || t.includes('rec divida') || t.includes('divida ativa'));
}

/**
 * DAS da apuração mensal (PGDAS-D) SEM nenhum traço de parcelamento:
 * a guia da declaração mensal era aceita no slot Parcelamento. Guia de parcela sempre
 * carrega SISPAR/PGFN/dívida ativa/PARCSN/PERT etc.; a DAS mensal não carrega nenhum.
 */
function pareceDasDeclaracaoMensal(texto) {
  const t = String(texto || '').toLowerCase();
  const ehDas = t.includes('documento de arrecada') && t.includes('simples nacional');
  if (!ehDas) return false;
  const temTracoParcela =
    /sispar|pgfn|rec\.?\s*divida|d[ií]vida\s*ativa|parcsn|parcelament|parcela|pert|refis|paes|paex/i.test(t);
  return !temTracoParcela;
}

/** Remove trechos de vencimento — evita confundir 29/05/2026 com competência. */
function textoSemDatasVencimento(texto) {
  return String(texto || '')
    .replace(/data\s*de\s*vencimento[\s\S]{0,50}?\d{1,2}\/\d{1,2}\/\d{2,4}/gi, ' ')
    .replace(/pagar\s*este\s*documento\s*at[eé][\s\S]{0,50}?\d{1,2}\/\d{1,2}\/\d{2,4}/gi, ' ')
    .replace(/vencimento[\s\S]{0,30}?\d{1,2}\/\d{1,2}\/(20\d{2})/gi, ' ');
}

/** DAS SENDA / SISPAR — competência só do período de apuração no PDF (nunca vencimento nem mês aberto). */
function extrairCompetenciaDasParcelamento(texto) {
  const bruto = String(texto || '');
  const t = textoSemDatasVencimento(bruto);

  let m = t.match(
    /per[ií]odo\s*(?:de\s*)?apura[cç][aã]o[\s\S]{0,220}?([a-zA-ZçÇáéíóúãõ]{3,14})\s*\/\s*(20\d{2})/i
  );
  if (m) {
    const comp = competenciaDeMesNome(m[1], m[2]);
    if (comp) return comp;
  }

  m = t.match(
    /per[ií]odo\s*(?:de\s*)?apura[cç][aã]o[\s\S]{0,180}?\b(janeiro|fevereiro|mar[cç]o|abril|maio|junho|julho|agosto|setembro|outubro|novembro|dezembro|jan|fev|mar|abr|mai|jun|jul|ago|set|out|nov|dez)\b\s*(?:\/\s*|\s+de\s+|\s+)(20\d{2})\b/i
  );
  if (m) {
    const comp = competenciaDeMesNome(m[1], m[2]);
    if (comp) return comp;
  }

  m = t.match(
    /per[ií]odo\s*(?:de\s*)?apura[cç][aã]o[\s\S]{0,180}?(\d{1,2})\s*\/\s*(20\d{2})\b/i
  );
  if (m) return competenciaDeAnoMes(m[2], m[1]);

  const idxApura = bruto.toLowerCase().search(/per[ií]odo\s*(?:de\s*)?apura[cç]/i);
  if (idxApura >= 0) {
    const trecho = textoSemDatasVencimento(bruto.slice(idxApura, idxApura + 220));
    m = trecho.match(
      /\b(janeiro|fevereiro|mar[cç]o|abril|maio|junho|julho|agosto|setembro|outubro|novembro|dezembro|jan|fev|mar|abr|mai|jun|jul|ago|set|out|nov|dez)\b\s*(?:\/\s*|\s+de\s+|\s+)(20\d{2})\b/i
    );
    if (m) {
      const comp = competenciaDeMesNome(m[1], m[2]);
      if (comp) return comp;
    }
    m = trecho.match(/(\d{1,2})\s*\/\s*(20\d{2})\b/);
    if (m) return competenciaDeAnoMes(m[2], m[1]);
  }

  // SENDA/SISPAR pode extrair as colunas fora da ordem visual: o rótulo do PA
  // aparece no cabeçalho e o valor só depois de CNPJ, razão social, vencimento e
  // observações. Não ampliamos uma janela arbitrária: exigimos a âncora oficial,
  // marcador inequívoco de parcelamento e um único mês/ano por extenso.
  const temMarcadorParcelamento = pareceGuiaDasSispar(bruto)
    || /parcelament|parcsn|refis|pert|paes|paex/i.test(bruto);
  if (idxApura >= 0 && temMarcadorParcelamento) {
    const candidatos = extrairCompetenciasMesNomeUnicas(t);
    if (candidatos.length === 1) return candidatos[0];
  }

  return null;
}

/** Período de Apuração — DAS SN (Abril/2026), DARF MM/YYYY, etc. */
function extrairCompetenciaPeriodoApuracao(texto) {
  const t = String(texto || '');

  let m = t.match(
    /per[ií]odo\s*(?:de\s*)?apura[cç][aã]o[:\s]*([a-zA-ZçÇáéíóúãõÂÊÔ]+)\s*\/\s*(20\d{2})/i
  );
  if (m) {
    const comp = competenciaDeMesNome(m[1], m[2]);
    if (comp) return comp;
  }

  m = t.match(/per[ií]odo\s*(?:de\s*)?apura[cç][aã]o[:\s]*(\d{1,2})[\/\-.](20\d{2})/i);
  if (m) return competenciaDeAnoMes(m[2], m[1]);

  m = t.match(/per[ií]odo\s*(?:de\s*)?apura[cç][aã]o[:\s]*(\d{1,2})\s*\/\s*(20\d{2})/i);
  if (m) return competenciaDeAnoMes(m[2], m[1]);

  m = t.match(
    /per[ií]odo\s*(?:de\s*)?apura[cç][aã]o[:\s]*\b(janeiro|fevereiro|mar[cç]o|abril|maio|junho|julho|agosto|setembro|outubro|novembro|dezembro|jan|fev|mar|abr|mai|jun|jul|ago|set|out|nov|dez)\b\s*(?:\/\s*|\s+de\s+|\s+)(20\d{2})\b/i
  );
  if (m) {
    const comp = competenciaDeMesNome(m[1], m[2]);
    if (comp) return comp;
  }

  return null;
}

/** Nome do arquivo — só aceita se o mês/ano do nome for igual à competência aberta. */
function extrairCompetenciaNomeParcelamento(filename, competenciaEsperada) {
  if (!competenciaEsperada || String(competenciaEsperada).length !== 6) return null;

  const base = String(filename || '').toLowerCase();
  const pareceGuia = /(parcelamento|parc|das|guia|refis|pert|sispar|arrecad|simples)/.test(base)
    || /^(0[1-9]|1[0-2])\.pdf$/.test(base)
    || /\b(0[1-9]|1[0-2])[ _-](20\d{2})\b/.test(base);

  if (!pareceGuia) return null;

  let compArquivo = null;

  let m = base.match(/(?:^|[^\d])(\d{2})[ _-](20\d{2})(?:[^\d]|$)/);
  if (m) compArquivo = competenciaDeAnoMes(m[2], m[1]);

  if (!compArquivo) {
    m = base.match(/(?:^|[^\d])(20\d{2})[ _-](\d{2})(?:[^\d]|$)/);
    if (m) compArquivo = competenciaDeAnoMes(m[1], m[2]);
  }

  if (!compArquivo) {
    m = base.match(/(?:^|[^\d])(20\d{2})(0[1-9]|1[0-2])(?:[^\d]|$)/);
    if (m) compArquivo = competenciaDeAnoMes(m[1], m[2]);
  }

  if (!compArquivo) {
    m = base.match(/^(0[1-9]|1[0-2])\.pdf$/);
    if (m) compArquivo = competenciaDeAnoMes(competenciaEsperada.slice(0, 4), m[1]);
  }

  if (!compArquivo || compArquivo !== competenciaEsperada) return null;
  return compArquivo;
}

/** SIGISS / Meu Município — ex.: "ISSQN do mes de competencia 05 ano 2026" (Caraguatatuba). */
function extrairCompetenciaIssSigiss(texto) {
  const t = String(texto || '');

  let m = t.match(
    /(?:issqn\s+)?(?:do\s+)?mes\s+de\s+compet[eê]?ncia\s*(\d{1,2})\s*ano\s*(20\d{2})/i
  );
  if (m) return competenciaDeAnoMes(m[2], m[1]);

  m = t.match(/compet[eê]?ncia\s*(\d{1,2})\s*ano\s*(20\d{2})/i);
  if (m) return competenciaDeAnoMes(m[2], m[1]);

  // Período colado ao valor no boleto: "Período ... R$5/20263.960"
  m = t.match(/per[ií]odo[^0-9]{0,24}r\$?\s*(\d{1,2})\/(20\d{2})/i);
  if (m) return competenciaDeAnoMes(m[2], m[1]);

  m = t.match(/\bref[:\s]*issqn[^0-9]{0,40}(\d{1,2})\s*ano\s*(20\d{2})/i);
  if (m) return competenciaDeAnoMes(m[2], m[1]);

  return null;
}

/** Nome do arquivo ISS com mês explícito — ex.: iss 05 guia 1.pdf + competência 202605 */
function extrairCompetenciaNomeIss(filename, competenciaEsperada) {
  if (!competenciaEsperada || competenciaEsperada.length !== 6) return null;
  const base = String(filename || '').toLowerCase();
  if (!/(iss|guia|damsp|dam\b)/.test(base)) return null;

  const m = base.match(/(?:^|[^\d])(0[1-9]|1[0-2])(?:\s+guia|\s+comp|[_-]guia)/i)
    || base.match(/(?:iss|guia|dam)[^\d]{0,24}(0[1-9]|1[0-2])(?:[^\d]|$)/i)
    || base.match(/(?:^|[^\d])(20\d{2})(0[1-9]|1[0-2])(?:[^\d]|$)/)
    || base.match(/(?:^|[^\d])(0[1-9]|1[0-2])(20\d{2})(?:[^\d]|$)/);
  if (!m) return null;

  let mesArq;
  let anoArq;
  if (m[0].length >= 6 && /20\d{2}/.test(m[0])) {
    if (String(m[1]).length === 4) {
      anoArq = Number(m[1]);
      mesArq = Number(m[2]);
    } else {
      mesArq = Number(m[1]);
      anoArq = Number(m[2]);
    }
  } else {
    mesArq = Number(m[1]);
    anoArq = Number(competenciaEsperada.slice(0, 4));
  }

  const mesEsp = Number(competenciaEsperada.slice(4, 6));
  const anoEsp = Number(competenciaEsperada.slice(0, 4));
  if (mesArq !== mesEsp || (anoArq && anoArq !== anoEsp)) return null;
  return competenciaEsperada;
}

/** Intervalo mensal completo no PDF (ex.: 01/01/2026 a 31/01/2026 no recibo EFD). */
function extrairCompetenciaIntervaloMes(texto) {
  const t = String(texto || '');
  const re = /(\d{1,2})\/(\d{1,2})\/(20\d{2})\s+a\s+(\d{1,2})\/(\d{1,2})\/(20\d{2})/i;
  const m = t.match(re);
  if (!m) return null;

  const d1 = Number(m[1]);
  const mes1 = Number(m[2]);
  const ano1 = Number(m[3]);
  const d2 = Number(m[4]);
  const mes2 = Number(m[5]);
  const ano2 = Number(m[6]);

  if (ano1 !== ano2 || mes1 !== mes2 || d1 !== 1) return null;
  const ultimoDia = new Date(ano1, mes1, 0).getDate();
  if (d2 !== ultimoDia) return null;

  return competenciaDeAnoMes(ano1, mes1);
}

/**
 * Competência do DARF da DCTFWeb — o texto tabular do PDF vem "achatado" (o "Período de
 * Apuração" costuma se separar do valor e o mês cola no vencimento). Extrai o mês por extenso
 * do cabeçalho (ex.: "Junho/2026") ou o padrão "PA:MM/AAAA".
 */
function extrairCompetenciaDctfwebDarf(texto) {
  const t = String(texto || '');
  if (!/documento de arrecada|\bpa\s*:/i.test(t)) return null;

  // 1) Mês por extenso do cabeçalho (sem \b final — o ano vem colado ao vencimento).
  let m = t.match(
    /\b(janeiro|fevereiro|mar[cç]o|abril|maio|junho|julho|agosto|setembro|outubro|novembro|dezembro)\s*\/\s*(20\d{2})/i
  );
  if (m) {
    const comp = competenciaDeMesNome(m[1], m[2]);
    if (comp) return comp;
  }

  // 2) Débito mensal (PIS/COFINS): "PA:06/2026".
  m = t.match(/\bpa\s*:?\s*(0?[1-9]|1[0-2])\s*\/\s*(20\d{2})\b/i);
  if (m) return competenciaDeAnoMes(m[2], m[1]);

  return null;
}

/**
 * Competência oficial do documento — ignora datas soltas (ex.: transmissão em 02/2026 no recibo de 01/2026).
 */
function extrairCompetenciaPrincipal(texto, tipo) {
  const t = String(texto || '');

  const periodoApuracao = extrairCompetenciaPeriodoApuracao(t);
  if (periodoApuracao) return periodoApuracao;

  if (tipo === 'mit' || tipo === 'dctfweb') {
    const darf = extrairCompetenciaDctfwebDarf(t);
    if (darf) return darf;
    const m = t.match(/per[ií]odo\s*de\s*apura[cç][aã]o\s*(\d{1,2})\/(\d{4})/i);
    if (m) return competenciaDeAnoMes(m[2], m[1]);
  }

  if (tipo === 'efd') {
    const intervalo = extrairCompetenciaIntervaloMes(t);
    if (intervalo) return intervalo;

    const m = t.match(/compet[eê]ncia[:\s]*(\d{1,2})[\/\-.](20\d{2})/i)
      || t.match(/m[eê]s\s*(?:de\s*)?apura[cç][aã]o[:\s]*(\d{1,2})[\/\-.](20\d{2})/i);
    if (m) return competenciaDeAnoMes(m[2], m[1]);
  }

  if (tipo === 'iss') {
    const sigiss = extrairCompetenciaIssSigiss(t);
    if (sigiss) return sigiss;

    const mesNome = extrairCompetenciaMesNome(t);
    if (mesNome) return mesNome;

    const m = t.match(/compet[eê]ncia[:\s]*(\d{1,2})[\/\-.](20\d{2})/i)
      || t.match(/per[ií]odo\s*(?:de\s*)?refer[eê]ncia[:\s]*(\d{1,2})[\/\-.](20\d{2})/i)
      || t.match(/refer[eê]ncia[:\s]*(\d{1,2})[\/\-.](20\d{2})/i)
      || t.match(/exerc[ií]cio[:\s]*(\d{1,2})[\/\-.](20\d{2})/i)
      || t.match(/fato\s*gerador[:\s]*(\d{1,2})[\/\-.](20\d{2})/i);
    if (m) return competenciaDeAnoMes(m[2], m[1]);

    const intervalo = extrairCompetenciaIntervaloMes(t);
    if (intervalo) return intervalo;
  }

  if (tipo === 'esocial') {
    const m = t.match(/compet[eê]ncia[:\s]*(\d{1,2})[\/\-.](20\d{2})/i)
      || t.match(/per[ií]odo\s*(?:de\s*)?apura[cç][aã]o[:\s]*(\d{1,2})[\/\-.](20\d{2})/i);
    if (m) return competenciaDeAnoMes(m[2], m[1]);
  }

  if (tipo === 'parcelamento') {
    const dasComp = extrairCompetenciaDasParcelamento(t);
    if (dasComp) return dasComp;

    const m = t.match(/compet[eê]ncia[:\s]*(\d{1,2})[\/\-.](20\d{2})/i)
      || t.match(/m[eê]s\s*(?:de\s*)?refer[eê]ncia[:\s]*(\d{1,2})[\/\-.](20\d{2})/i);
    if (m) return competenciaDeAnoMes(m[2], m[1]);
  }

  return null;
}

/** Resolve competência — parcelamento exige período no PDF; arquivo só reforça se bater com o mês aberto. */
function resolverCompetenciaDocumento(doNome, texto, tipo, filename, competenciaEsperada, { auditoriaEstrita = false } = {}) {
  const principal = extrairCompetenciaPrincipal(texto, tipo);
  if (principal) return { competencia: principal, origem: 'periodo_apuracao' };
  if (auditoriaEstrita) return { competencia: null, origem: null };

  if (tipo === 'parcelamento') {
    const doNomeParc = extrairCompetenciaNomeParcelamento(filename, competenciaEsperada);
    if (doNomeParc) return { competencia: doNomeParc, origem: 'nome_arquivo' };
    return { competencia: null, origem: null };
  }

  if (doNome.competencia) return { competencia: doNome.competencia, origem: 'nome_arquivo' };
  if (tipo === 'iss') {
    const doNomeIss = extrairCompetenciaNomeIss(filename, competenciaEsperada);
    if (doNomeIss) return { competencia: doNomeIss, origem: 'nome_arquivo' };
  }
  return { competencia: null, origem: null };
}

function conferirCompetenciaEstrita(compEsperada, compDocumento, origem, erros) {
  if (!compEsperada) return null;
  if (!compDocumento) {
    erros.push(
      `Competência ${competenciaLabel(compEsperada)} não identificada no documento. Verifique o período de apuração no PDF (ex.: Abril/2026).`
    );
    return null;
  }
  if (compDocumento !== compEsperada) {
    const via = origem === 'nome_arquivo' ? 'nome do arquivo' : 'período de apuração no PDF';
    const docLabel = competenciaLabel(compDocumento);
    const espLabel = competenciaLabel(compEsperada);
    if (compDocumento < compEsperada) {
      erros.push(
        `A guia é de ${docLabel} (${via}), mas a auditoria aberta é ${espLabel}. Troque o mês no topo da tela ou envie a guia de ${espLabel.slice(0, 2)}/${espLabel.slice(3)}.`
      );
    } else {
      erros.push(
        `A guia é de ${docLabel} (${via}), mas a auditoria aberta é ${espLabel}. Envie a guia do mês correto.`
      );
    }
    return null;
  }
  return compDocumento;
}

function extrairDoNomeArquivo(filename) {
  const base = String(filename || '');
  const out = { cnpj: null, competencia: null, protocolo: null };

  let m = base.match(/Recibo[_\s-]*(\d{14})[_\s-]*(\d{2})(\d{4})/i);
  if (m) {
    out.cnpj = m[1];
    out.competencia = `${m[3]}${m[2]}`;
    const proto = base.match(/_40_(\d{10,})/) || base.match(/_(\d{16,})(?:\.pdf|\s|\(|$)/i);
    if (proto) out.protocolo = proto[1];
    return out;
  }

  m = base.match(/(\d{14})[_\s-]*(?:MIT|EFD|SPED)[_\s-]*(\d{6})/i);
  if (m) {
    out.cnpj = m[1];
    out.competencia = m[2];
    return out;
  }

  m = base.match(/(\d{14})[_\s-]*EFD[_\s-]*Contribuic[oõ]es[_\s-]*(\d{6})/i);
  if (m) {
    out.cnpj = m[1];
    out.competencia = m[2];
    return out;
  }

  m = base.match(/(\d{6})[_\s-].*?(\d{14})/i);
  if (m) {
    // Só confia no nome se o 1º grupo for competência AAAAMM real E o 2º um CNPJ com DV válido.
    // Evita ler "GuiaPagamento_<cnpj>_07072026155918" como CNPJ=timestamp e competência=fim do CNPJ.
    const compCand = competenciaAAAAMMValida(m[1]);
    const cnpjCand = cnpjDvValido(m[2]) ? m[2] : null;
    if (compCand && cnpjCand) {
      out.competencia = compCand;
      out.cnpj = cnpjCand;
      return out;
    }
  }

  m = base.match(/(?:^|[^\d])(\d{2})[ _-](20\d{2})(?:[^\d]|$)/);
  if (m) {
    out.competencia = `${m[2]}${m[1]}`;
  }

  m = base.match(/(?:^|[^\d])(20\d{2})[ _-](\d{2})(?:[^\d]|$)/);
  if (m && !out.competencia) {
    out.competencia = `${m[1]}${m[2]}`;
  }

  return out;
}

const LABEL_TIPO = {
  mit: 'MIT (DCTFWeb)',
  efd: 'EFD-Contribuições',
  iss: 'ISS',
  esocial: 'e-Social / DCTF Web',
  parcelamento: 'Parcelamento',
};

/** Indicadores exclusivos — evita EFD passar no slot MIT (e vice-versa). */
function pontuarTipoDocumento(texto, filename) {
  const t = String(texto || '').toLowerCase();
  const f = String(filename || '').toLowerCase();
  const scores = { mit: 0, efd: 0, iss: 0, esocial: 0, parcelamento: 0 };

  if (/recibo[_\s-]*\d{14}[_\s-]*\d{2}\d{4}/i.test(f) && /_40_/i.test(f)) scores.mit += 8;
  if (t.includes('dctfweb')) scores.mit += 8;
  if (t.includes('débitos e créditos tributários') || t.includes('debitos e creditos tributarios')) {
    scores.mit += 6;
  }
  if (t.includes('identificação da apuração de débitos') || t.includes('identificacao da apuracao de debitos')) {
    scores.mit += 5;
  }
  if (/\bmit\b/.test(t) || t.includes('módulo de inclusão') || t.includes('modulo de inclusao')) {
    scores.mit += 4;
  }
  // DARF de débito da DCTFWeb (encerramento MIT no LP): "Documento de Arrecadação" com nº do recibo
  // da declaração e códigos de receita do Lucro Presumido (2089 IRPJ + 2372 CSLL). Não é parcelamento.
  if (/recibo\s+(?:d[ae]\s+)?declara[cç][aã]o/i.test(texto)) scores.mit += 6;
  if (/\b2089\b/.test(t) && /\b2372\b/.test(t)) scores.mit += 5;

  if (f.includes('efd') || f.includes('sped') || f.includes('contribuic')) scores.efd += 5;
  if (t.includes('efd-contribui') || t.includes('efd contribui')) scores.efd += 8;
  if (t.includes('escrituração fiscal digital') || t.includes('escrituracao fiscal digital')) scores.efd += 7;
  if (t.includes('apuração das contribuições sociais') || t.includes('apuracao das contribuicoes sociais')) {
    scores.efd += 8;
  }
  if (t.includes('pis/pasep') || t.includes('pis / pasep') || (t.includes('pis') && t.includes('cofins') && t.includes('cumulativo'))) {
    scores.efd += 5;
  }
  if (t.includes('programa validador') || t.includes('pva')) scores.efd += 3;

  if (t.includes('imposto sobre serviço') || t.includes('imposto sobre servicos') || /\biss\b/.test(t)) {
    scores.iss += 3;
  }
  if (t.includes('prefeitura') || t.includes('damsp') || t.includes('dam') || t.includes('guia de recolhimento')) {
    scores.iss += 4;
  }
  if (t.includes('guia de recolhimento')) scores.iss += 4;
  if (t.includes('iss mensal') || t.includes('issqn')) scores.iss += 3;
  if (t.includes('caraguatatuba') || t.includes('sigiss') || t.includes('meumunicipio')) scores.iss += 2;

  if (t.includes('esocial') || t.includes('e-social')) scores.esocial += 5;
  if (t.includes('dctf web') && !t.includes('dctfweb')) scores.esocial += 2;

  const sinalParcelamento = t.includes('parcelamento') || t.includes('refis') || t.includes('pert')
    || t.includes('parcsn') || t.includes('sispar') || t.includes('pgfn');
  if (sinalParcelamento) scores.parcelamento += 6;
  if (t.includes('simples nacional')) scores.parcelamento += 7;
  if (t.includes('sispar') || t.includes('pgfn')) scores.parcelamento += 6;
  // "Documento de Arrecadação" sozinho é DARF comum (ex.: guia da DCTFWeb LP). Só pontua
  // parcelamento quando houver sinal real de parcelamento/Simples — senão marcava DARF DCTFWeb como parcelamento.
  if ((t.includes('documento de arrecada') || t.includes('doc arrecadacao')) && (sinalParcelamento || t.includes('simples'))) {
    scores.parcelamento += 5;
  }
  if (t.includes('guia de recolhimento') && (t.includes('darf') || t.includes('simples') || t.includes('federal'))) {
    scores.parcelamento += 4;
  }
  if (f.includes('parcelamento') || f.includes('refis') || f.includes('pert')) scores.parcelamento += 3;

  if (scores.mit >= 5 && scores.efd >= 5) {
    if (t.includes('dctfweb')) scores.efd -= 6;
    else if (t.includes('contribuições sociais') || t.includes('contribuicoes sociais')) scores.mit -= 6;
  }

  return scores;
}

function classificarDocumento(texto, filename) {
  const scores = pontuarTipoDocumento(texto, filename);
  const ordenado = Object.entries(scores)
    .filter(([, v]) => v > 0)
    .sort((a, b) => b[1] - a[1]);

  if (!ordenado.length) return { tipo: null, scores, confianca: 0 };

  const [melhor, pontos] = ordenado[0];
  const segundo = ordenado[1]?.[1] || 0;
  const confianca = pontos - segundo;

  if (pontos < 3) return { tipo: null, scores, confianca: 0 };
  return { tipo: melhor, scores, confianca };
}

/** mit e dctfweb são a mesma família (guia/recibo da DCTFWeb do encerramento MIT). */
function familiaTipo(tipo) {
  return tipo === 'dctfweb' ? 'mit' : tipo;
}

function exigeIndicadoresTipo(tipo, texto, filename, erros) {
  const t = String(texto || '').toLowerCase();
  const f = String(filename || '').toLowerCase();
  const classif = classificarDocumento(texto, filename);

  if (classif.tipo && familiaTipo(classif.tipo) !== familiaTipo(tipo) && classif.confianca >= 2) {
    erros.push(
      `Este arquivo é recibo de ${LABEL_TIPO[classif.tipo] || classif.tipo}, não de ${LABEL_TIPO[tipo] || tipo}. Envie no campo correto.`
    );
    return;
  }

  if (tipo === 'mit') {
    const pareceMit = classif.tipo === 'mit'
      || /recibo[_\s-]*\d{14}[_\s-]*\d{2}\d{4}/i.test(f)
      || (t.includes('dctfweb') && (/\bmit\b/.test(t) || t.includes('débitos e créditos')));
    if (!pareceMit) {
      erros.push('O PDF não é recibo MIT (DCTFWeb). Use o comprovante da transmissão do Módulo de Inclusão de Tributos.');
    }
    if (t.includes('apuração das contribuições sociais') || t.includes('apuracao das contribuicoes sociais')) {
      erros.push('Este PDF é recibo EFD-Contribuições (PIS/COFINS), não MIT.');
    }
  }

  if (tipo === 'iss') {
    const pareceIss = classif.tipo === 'iss'
      || t.includes('imposto sobre serviço')
      || t.includes('imposto sobre servicos')
      || (/\biss\b/.test(t) && (t.includes('guia') || t.includes('prefeitura') || t.includes('dam')));
    if (!pareceIss) {
      erros.push('O PDF não parece ser guia/comprovante ISS da prefeitura.');
    }
  }

  if (tipo === 'esocial') {
    const pareceEsocial = classif.tipo === 'esocial'
      || t.includes('esocial')
      || t.includes('e-social')
      || (t.includes('dctf') && t.includes('pró-labore'))
      || t.includes('pro-labore');
    // A grafia acentuada é tão válida quanto a sem acento.
    if (!pareceEsocial && !t.includes('pró-labore')) {
      erros.push('O PDF não parece ser comprovante e-Social ou DCTF Web (pró-labore).');
    }
  }

  if (tipo === 'efd') {
    const pareceEfd = classif.tipo === 'efd'
      || f.includes('efd')
      || f.includes('sped')
      || t.includes('efd-contribui')
      || t.includes('apuração das contribuições sociais')
      || t.includes('apuracao das contribuicoes sociais')
      || (t.includes('pis') && t.includes('cofins') && t.includes('cumulativo'));
    if (!pareceEfd) {
      erros.push('O PDF não é recibo EFD-Contribuições (PVA/SPED). Use o comprovante da escrituração fiscal.');
    }
    if (t.includes('dctfweb') && /\bmit\b/.test(t)) {
      erros.push('Este PDF é recibo MIT (DCTFWeb), não EFD-Contribuições.');
    }
    if (/recibo[_\s-]*\d{14}[_\s-]*\d{2}\d{4}/i.test(f) && /_40_/i.test(f)) {
      erros.push('O nome do arquivo é padrão de recibo MIT, não EFD.');
    }
  }

  if (tipo === 'parcelamento') {
    const pareceParc = classif.tipo === 'parcelamento'
      || t.includes('parcelamento')
      || t.includes('refis')
      || t.includes('pert')
      || t.includes('parcsn')
      || t.includes('sispar')
      || t.includes('pgfn')
      || t.includes('simples nacional')
      || t.includes('documento de arrecada')
      || (t.includes('guia de recolhimento') && (t.includes('darf') || t.includes('simples')));
    if (!pareceParc) {
      erros.push('O PDF não parece ser guia de parcelamento tributário (DAS, REFIS, PERT, DARF).');
    }
  }
}

function montarResultado({ valido, erros, avisos, extraido, metodo, textoExtraido = '' }) {
  return {
    valido: !!valido && erros.length === 0,
    erros,
    avisos,
    extraido,
    metodo,
    textoExtraido: textoExtraido || '',
    validadoEm: new Date().toISOString(),
  };
}

const TIPOS_AUDITORIA_ESTRITA = new Set(['mit', 'efd', 'iss']);
const MIN_TEXTO_PDF_LEGIVEL = pdfTexto.MIN_TEXTO_UTIL;

function conferirCnpj(cnpjEsperado, candidatos, erros, campo, obrigatorio = false) {
  const esp = normalizarCnpj(cnpjEsperado);
  if (!esp) {
    erros.push('CNPJ da empresa não cadastrado.');
    return null;
  }
  const lista = candidatos.map(normalizarCnpj).filter(Boolean);
  if (!lista.length) {
    if (obrigatorio) {
      erros.push(
        `${campo} não identificado no PDF. Baixe o comprovante original (texto legível) — não use foto, print ou scan.`
      );
    }
    return null;
  }
  if (lista.includes(esp)) return esp;
  erros.push(`${campo}: CNPJ do documento (${lista[0]}) não confere com a empresa (${esp}).`);
  return lista[0];
}

function parseValorBr(raw, { permitirZero = false } = {}) {
  if (raw == null || raw === '') return null;
  const s = String(raw).trim().replace(/[^\d,.-]/g, '');
  if (!s) return null;
  const norm = s.includes(',')
    ? s.replace(/\./g, '').replace(',', '.')
    : s;
  const n = Number(norm);
  if (!Number.isFinite(n)) return null;
  if (!permitirZero && n <= 0) return null;
  if (permitirZero && n < 0) return null;
  return Math.round(n * 100) / 100;
}

function toleranciaValor(esperado) {
  const e = Number(esperado) || 0;
  return Math.max(0.15, e * 0.015);
}

function valoresProximos(doc, esperado) {
  const d = Number(doc) || 0;
  const e = Number(esperado) || 0;
  return Math.abs(d - e) <= toleranciaValor(Math.max(d, e, 0.01));
}

function formatMoedaErro(v) {
  return `R$ ${(Number(v) || 0).toFixed(2).replace('.', ',')}`;
}

function exigePdfLegivel({ ext, texto, erros, tipo, metodoExtracao }) {
  if (!ext.endsWith('.pdf')) {
    erros.push(`Envie o PDF original do ${LABEL_TIPO[tipo] || tipo} — imagem/foto não passa na auditoria.`);
    return false;
  }
  if (texto.length <= MIN_TEXTO_PDF_LEGIVEL) {
    const tools = pdfTexto.ferramentasDisponiveis();
    if (!tools.tesseract || !tools.pdftoppm) {
      erros.push(
        'PDF sem texto embutido (ex.: DAMSP São Paulo). Instale OCR no servidor: brew install poppler tesseract tesseract-lang'
      );
    } else {
      erros.push(
        'Não foi possível ler o PDF (texto ou OCR). Baixe novamente no portal da prefeitura/Receita — não use foto ou print.'
      );
    }
    if (metodoExtracao) {
      erros.push(`Métodos tentados: ${metodoExtracao}.`);
    }
    return false;
  }
  return true;
}

/** Débitos no recibo MIT/DCTFWeb — ex.: PIS R$ 148,59 / COFINS R$ 685,78 */
function extrairDebitosMitDctfweb(texto) {
  const t = String(texto || '');
  const out = { pis: null, cofins: null, irpj: null, csll: null, total: null, semMovimento: false };
  const labels = [
    ['pis', 'PIS'],
    ['cofins', 'COFINS'],
    ['irpj', 'IRPJ'],
    ['csll', 'CSLL'],
  ];
  for (const [key, label] of labels) {
    const m = t.match(new RegExp(`${label}\\s+R\\$\\s*([\\d.,]+)`, 'i'));
    if (m) out[key] = parseValorBr(m[1], { permitirZero: true });
  }
  const totalM = t.match(/TOTAL\s+R\$\s*([\d.,]+)/i);
  if (totalM) out.total = parseValorBr(totalM[1], { permitirZero: true });
  const temDebito = labels.some(([key]) => (out[key] ?? 0) > 0) || (out.total ?? 0) > 0;
  out.semMovimento = /Sem Movimento/i.test(t) && !temDebito;
  return out;
}

/** PIS/COFINS cumulativos no recibo EFD-Contribuições */
function extrairValoresEfd(texto) {
  const t = String(texto || '');
  const re = /=?\s*Valor da Contribuição Social a Recolher\s*R\$\s*([\d.,]+)\s*R\$\s*([\d.,]+)/gi;
  let m;
  let melhor = null;
  while ((m = re.exec(t)) !== null) {
    const cofins = parseValorBr(m[1], { permitirZero: true });
    const pis = parseValorBr(m[2], { permitirZero: true });
    if (cofins == null || pis == null) continue;
    melhor = { cofins, pis };
    if (cofins > 0 || pis > 0) break;
  }
  if (melhor) return melhor;

  const m2 = t.match(
    /Valor Total da Contribuição Apurada\s*R\$\s*([\d.,]+)\s*R\$\s*([\d.,]+)\s*Valor Total da Contribuição Apurada\s*R\$\s*([\d.,]+)\s*R\$\s*([\d.,]+)/i
  );
  if (m2) {
    return {
      pis: parseValorBr(m2[3], { permitirZero: true }),
      cofins: parseValorBr(m2[2], { permitirZero: true }),
    };
  }
  return { pis: null, cofins: null };
}

function debitosEsperadosMit(impostos) {
  const imp = impostos || {};
  const pis = imp.pis?.devidoNoMes ? Number(imp.pis.valor) || 0 : 0;
  const cofins = imp.cofins?.devidoNoMes ? Number(imp.cofins.valor) || 0 : 0;
  const irpj = imp.irpj?.devidoNoMes ? Number(imp.irpj.valorTotal ?? imp.irpj.valor) || 0 : 0;
  const csll = imp.csll?.devidoNoMes ? Number(imp.csll.valor) || 0 : 0;
  const total = Math.round((pis + cofins + irpj + csll) * 100) / 100;
  return { pis, cofins, irpj, csll, total, semMovimento: total <= 0 };
}

function debitosEsperadosEfd(impostos) {
  const imp = impostos || {};
  return {
    pis: imp.pis?.devidoNoMes ? Number(imp.pis.valor) || 0 : 0,
    cofins: imp.cofins?.devidoNoMes ? Number(imp.cofins.valor) || 0 : 0,
  };
}

function conferirParValorTributo({ doc, esperado, nome, erros }) {
  const d = doc ?? 0;
  const e = esperado ?? 0;
  if (d == null && e > 0) {
    erros.push(`${nome} não encontrado no PDF. Apuração: ${formatMoedaErro(e)}.`);
    return false;
  }
  if (!valoresProximos(d, e)) {
    erros.push(
      `${nome} do documento (${formatMoedaErro(d)}) não confere com a apuração (${formatMoedaErro(e)}).`
    );
    return false;
  }
  return true;
}

function conferirAuditoriaEstrita({ tipo, texto, cnpjEmpresa, cnpjCand, impostosEsperados, valorIssEsperado, extraido, erros }) {
  extraido.auditoriaEstrita = true;

  const cnpjDoc = conferirCnpj(cnpjEmpresa, cnpjCand, erros, 'CNPJ', true);
  if (cnpjDoc) extraido.cnpj = cnpjDoc;

  if (!impostosEsperados && tipo !== 'iss') {
    erros.push('Apuração do mês não encontrada — execute Apurar antes de enviar o comprovante.');
    return;
  }

  if (tipo === 'iss') {
    const valorDoc = extrairValorIss(texto);
    extraido.valorIss = valorDoc;
    const esperado = Number(valorIssEsperado) || 0;
    extraido.valorIssEsperado = esperado > 0 ? esperado : null;
    if (esperado <= 0) {
      erros.push('Apuração do mês sem ISS calculado — execute Apurar antes de enviar a guia.');
      return;
    }
    if (valorDoc == null) {
      erros.push(`Valor ISS não encontrado no PDF. Apuração: ${formatMoedaErro(esperado)}.`);
      return;
    }
    if (!valoresProximos(valorDoc, esperado)) {
      erros.push(
        `Valor ISS do documento (${formatMoedaErro(valorDoc)}) não confere com a apuração (${formatMoedaErro(esperado)}).`
      );
    }
    extraido.debitosConferidos = erros.length === 0;
    return;
  }

  if (tipo === 'mit') {
    const esperado = debitosEsperadosMit(impostosEsperados);
    const doc = extrairDebitosMitDctfweb(texto);
    extraido.debitosDocumento = doc;
    extraido.debitosEsperados = esperado;

    if (esperado.semMovimento) {
      if (!doc.semMovimento && (doc.total ?? 0) > 0) {
        erros.push('Apuração sem movimento, mas o recibo MIT declara débitos.');
      }
      for (const k of ['pis', 'cofins', 'irpj', 'csll']) {
        if ((doc[k] ?? 0) > 0) {
          erros.push(`Apuração sem movimento — ${k.toUpperCase()} no recibo deveria ser R$ 0,00.`);
        }
      }
    } else {
      for (const k of ['pis', 'cofins', 'irpj', 'csll']) {
        conferirParValorTributo({ doc: doc[k], esperado: esperado[k], nome: k.toUpperCase(), erros });
      }
      if (doc.total != null && esperado.total > 0 && !valoresProximos(doc.total, esperado.total)) {
        erros.push(
          `Total MIT do documento (${formatMoedaErro(doc.total)}) não confere com a apuração (${formatMoedaErro(esperado.total)}).`
        );
      }
    }
    extraido.debitosConferidos = erros.length === 0;
    return;
  }

  if (tipo === 'efd') {
    const esperado = debitosEsperadosEfd(impostosEsperados);
    const doc = extrairValoresEfd(texto);
    extraido.debitosDocumento = doc;
    extraido.debitosEsperados = esperado;
    conferirParValorTributo({ doc: doc.pis, esperado: esperado.pis, nome: 'PIS', erros });
    conferirParValorTributo({ doc: doc.cofins, esperado: esperado.cofins, nome: 'COFINS', erros });
    extraido.debitosConferidos = erros.length === 0;
  }
}

/** Valor ISS no PDF — DAMSP SP, SIGISS Caraguatatuba, etc. */
function extrairValorIss(texto) {
  const t = String(texto || '');

  // DAMSP São Paulo — valor principal na linha da incidência (MAI / 2026 420,87)
  let m = t.match(
    /\b(janeiro|fevereiro|mar[cç]o|abril|maio|junho|julho|agosto|setembro|outubro|novembro|dezembro|jan|fev|mar|abr|mai|jun|jul|ago|set|out|nov|dez)\s*\/\s*(20\d{2})\s*([\d.,]+)/i
  );
  if (m) {
    const v = parseValorBr(m[3]);
    if (v != null) return v;
  }

  // DAMSP — código receita ISS 01023
  m = t.match(/r\$\s*([\d.,]+)\s*\(\s*0?1023\s*\)/i);
  if (m) {
    const v = parseValorBr(m[1]);
    if (v != null) return v;
  }

  const padroes = [
    /valor\s*iss\s*r\$?\s*([\d.,]+)/i,
    /vr\s*principal\s*:\s*r\$?\s*([\d.,]+)/i,
    /valor\s*documento[^0-9]{0,30}([\d.,]+)/i,
    /=\)\s*valor\s*cobrado[^0-9]{0,20}([\d.,]+)/i,
    /total\s*\(?\s*r\$\s*\)?\s*([\d.,]+)/i,
  ];
  for (const re of padroes) {
    const hit = t.match(re);
    if (hit) {
      const v = parseValorBr(hit[1]);
      if (v != null) return v;
    }
  }
  return null;
}

/** Valor em guias de parcelamento — DAS, DARF, REFIS, PERT. */
function extrairValorParcelamento(texto) {
  const t = String(texto || '');
  const padroes = [
    /valor\s*total\s*(?:do\s*)?documento[^0-9]{0,30}([\d.,]+)/i,
    /valor\s*(?:total|documento|principal)\s*[:\s]*r\$?\s*([\d.,]+)/i,
    /total\s*a\s*pagar\s*[:\s]*r\$?\s*([\d.,]+)/i,
    /valor\s*cobrado\s*[:\s]*r\$?\s*([\d.,]+)/i,
    /vr\s*principal\s*[:\s]*r\$?\s*([\d.,]+)/i,
    /pagar\s*este\s*documento\s*at[eé][^0-9]{0,40}([\d.,]+)/i,
  ];
  for (const re of padroes) {
    const hit = t.match(re);
    if (hit) {
      const v = parseValorBr(hit[1]);
      if (v != null) return v;
    }
  }
  const todos = [...t.matchAll(/r\$\s*([\d.,]+)/gi)].map((m) => parseValorBr(m[1])).filter((v) => v != null);
  if (todos.length) return Math.max(...todos);
  return null;
}

function extrairMetadadosParcelamento(texto) {
  const t = String(texto || '');
  const out = { referenciaSispar: null, numeroDocumento: null, razaoSocial: null };
  const sispar = t.match(/PGFN[-\s]*SISPAR[:\s]*([0-9.]+)/i);
  if (sispar) out.referenciaSispar = sispar[1].replace(/[.]+$/, '');
  const num = t.match(/n[uú]mero\s*do\s*documento[:\s]*([0-9.\-]+)/i);
  if (num) out.numeroDocumento = num[1].trim();
  const razao = t.match(/raz[aã]o\s*social[:\s]*([A-Z0-9&\s./-]{4,80}?)(?:\s+per[ií]odo|\s+cnpj|\s+cpf|$)/i);
  if (razao) out.razaoSocial = razao[1].trim();
  return out;
}

function formatCnpjIdent(cnpj) {
  const d = onlyDigits(cnpj);
  if (d.length !== 14) return cnpj || '—';
  return `${d.slice(0, 2)}.${d.slice(2, 5)}.${d.slice(5, 8)}/${d.slice(8, 12)}-${d.slice(12)}`;
}

function montarIdentificacaoParcelamento({ extraido, compDoc, origemComp, valorDoc, meta }) {
  const partes = [];
  if (extraido.cnpj) partes.push(`CNPJ ${formatCnpjIdent(extraido.cnpj)}`);
  if (meta?.razaoSocial) partes.push(`razão social “${meta.razaoSocial}”`);
  const comp = compDoc || extraido.competencia;
  if (comp) {
    const via = origemComp === 'periodo_apuracao'
      ? 'período de apuração no PDF'
        : origemComp === 'nome_arquivo'
          ? 'nome do arquivo'
          : 'período de apuração no PDF';
    partes.push(`competência ${competenciaLabel(comp)} (${via})`);
  }
  if (valorDoc != null) partes.push(`valor ${formatMoedaErro(valorDoc)}`);
  if (meta?.numeroDocumento) partes.push(`doc nº ${meta.numeroDocumento}`);
  if (meta?.referenciaSispar) partes.push(`SISPAR ${meta.referenciaSispar}`);
  return partes.length ? `Identificado no PDF: ${partes.join(' · ')}.` : null;
}

function conferirAuditoriaParcelamento({
  texto,
  cnpjEmpresa,
  cnpjCand,
  valorParcelaEsperado,
  compDoc,
  origemComp,
  extraido,
  erros,
  avisos,
}) {
  extraido.auditoriaEstrita = true;
  extraido.tipoDocumento = 'parcelamento';

  // DAS da declaração mensal não é guia de parcela — barrar antes de qualquer conferência.
  if (pareceDasDeclaracaoMensal(texto)) {
    erros.push(
      'Este arquivo é a guia DAS da apuração mensal (PGDAS-D), não a guia do parcelamento. Envie a guia da parcela (SISPAR/PARCSN).'
    );
    return;
  }

  const valorDoc = extrairValorParcelamento(texto);
  extraido.valorParcela = valorDoc;

  const meta = extrairMetadadosParcelamento(texto);
  if (meta.referenciaSispar) extraido.referenciaSispar = meta.referenciaSispar;
  if (meta.numeroDocumento) extraido.numeroDocumento = meta.numeroDocumento;
  if (meta.razaoSocial) extraido.razaoSocial = meta.razaoSocial;

  const cnpjDoc = conferirCnpj(cnpjEmpresa, cnpjCand, erros, 'CNPJ', true);
  if (cnpjDoc) extraido.cnpj = cnpjDoc;

  if (valorParcelaEsperado != null && Number(valorParcelaEsperado) > 0) {
    const esperado = Number(valorParcelaEsperado);
    extraido.valorParcelaEsperado = esperado;
    if (valorDoc == null) {
      erros.push(
        `Valor da parcela não encontrado no PDF. Cadastrado: ${formatMoedaErro(esperado)}.`
      );
    } else if (valoresProximos(valorDoc, esperado)) {
      // Guia bate com a parcela cadastrada (pago no prazo, sem acréscimo).
    } else if (valorDoc > esperado) {
      // Guia maior que a parcela cadastrada = juros/multa (guia gerada/paga com Selic + multa).
      // É legítimo no parcelamento — libera e registra o acréscimo como aviso (não erro).
      const acrescimo = Number((valorDoc - esperado).toFixed(2));
      extraido.valorAcrescimoParcela = acrescimo;
      avisos.push(
        `Guia ${formatMoedaErro(valorDoc)} = parcela ${formatMoedaErro(esperado)} + ${formatMoedaErro(acrescimo)} de juros/multa.`
      );
    } else {
      // Guia menor que a parcela cadastrada — guia provavelmente errada.
      erros.push(
        `Valor da guia (${formatMoedaErro(valorDoc)}) é menor que a parcela cadastrada (${formatMoedaErro(esperado)}). Confira a guia ou o valor cadastrado.`
      );
    }
  }

  const ident = montarIdentificacaoParcelamento({
    extraido,
    compDoc,
    origemComp,
    valorDoc,
    meta,
  });
  if (ident) avisos.push(ident);

  extraido.debitosConferidos = erros.length === 0 && !!(extraido.cnpj && (compDoc || extraido.competencia));
}

/**
 * @param {object} opts
 * @param {string} opts.tipo — mit | efd | iss | esocial | parcelamento
 * @param {Buffer} opts.buf
 * @param {string} opts.filename
 * @param {string} opts.cnpjEmpresa
 * @param {string} opts.competencia — AAAAMM
 * @param {number} [opts.valorIssEsperado]
 * @param {object} [opts.impostosEsperados] — impostos da apuração LP (mit/efd)
 * @param {number} [opts.valorParcelaEsperado]
 */
async function validarDocumentoLp({
  tipo,
  buf,
  filename,
  cnpjEmpresa,
  competencia,
  valorIssEsperado = null,
  impostosEsperados = null,
  valorParcelaEsperado = null,
  leitura = null,
}) {
  const erros = [];
  const avisos = [];
  const extraido = { cnpj: null, competencia: null, protocolo: null };
  const ext = String(filename || '').toLowerCase();
  const auditoriaEstrita = TIPOS_AUDITORIA_ESTRITA.has(tipo);

  if (!buf?.length) {
    return montarResultado({
      valido: false,
      erros: ['Arquivo vazio.'],
      avisos,
      extraido,
      metodo: 'nenhum',
      textoExtraido: '',
    });
  }

  const doNome = extrairDoNomeArquivo(filename);
  Object.assign(extraido, doNome);

  if (doNome.cnpj && cnpjEmpresa && normalizarCnpj(doNome.cnpj) !== normalizarCnpj(cnpjEmpresa)) {
    erros.push(
      `CNPJ no nome do arquivo (${doNome.cnpj}) não confere com a empresa (${normalizarCnpj(cnpjEmpresa)}).`
    );
  }

  let texto = String(leitura?.texto || '');
  let metodoExtracao = leitura?.metodo || 'nenhum';
  let camadasExtracao = Array.isArray(leitura?.camadas) ? leitura.camadas : [];
  if (!leitura && ext.endsWith('.pdf')) {
    const extraidoPdf = await pdfTexto.extrairTextoDocumento(buf, { ext });
    texto = extraidoPdf.texto;
    metodoExtracao = extraidoPdf.metodo;
    camadasExtracao = extraidoPdf.camadas || [];
  }

  if (auditoriaEstrita && !exigePdfLegivel({ ext, texto, erros, tipo, metodoExtracao: camadasExtracao.join(' → ') })) {
    return montarResultado({
      valido: false,
      erros,
      avisos,
      extraido: { ...extraido, auditoriaEstrita: true, metodoExtracao, camadasExtracao },
      metodo: metodoExtracao,
      textoExtraido: texto.slice(0, 8000),
    });
  }

  if (metodoExtracao === 'ocr-tesseract' || metodoExtracao === 'ocr-tesseract-parcial') {
    avisos.push('Texto extraído por OCR (guia sem camada de texto — ex.: DAMSP São Paulo).');
  }

  const cnpjsTexto = extrairCnpjsDeTexto(texto);
  const cnpjCand = [extraido.cnpj, ...cnpjsTexto];

  let { competencia: compDoc, origem: origemComp } = resolverCompetenciaDocumento(
    doNome,
    texto,
    tipo,
    filename,
    competencia,
    { auditoriaEstrita }
  );
  let compConfirmada = conferirCompetenciaEstrita(competencia, compDoc, origemComp, erros);
  if (compConfirmada) extraido.competencia = compConfirmada;

  if (texto.length > MIN_TEXTO_PDF_LEGIVEL && tipo !== 'parcelamento') {
    exigeIndicadoresTipo(tipo, texto, filename, erros);
  }

  if (auditoriaEstrita) {
    conferirAuditoriaEstrita({
      tipo,
      texto,
      cnpjEmpresa,
      cnpjCand,
      impostosEsperados,
      valorIssEsperado,
      extraido,
      erros,
    });
  } else if (tipo === 'parcelamento') {
    if (!ext.endsWith('.pdf')) {
      erros.push('Envie o PDF original da guia de parcelamento — imagem/foto não passa na auditoria.');
    } else if (texto.length <= MIN_TEXTO_PDF_LEGIVEL) {
      exigePdfLegivel({
        ext,
        texto,
        erros,
        tipo: 'parcelamento',
        metodoExtracao: camadasExtracao.join(' → '),
      });
      const identParc = montarIdentificacaoParcelamento({
        extraido,
        compDoc: compDoc || compConfirmada,
        origemComp,
        valorDoc: null,
        meta: {},
      });
      if (identParc) avisos.push(identParc);
    } else {
      exigeIndicadoresTipo(tipo, texto, filename, erros);
      conferirAuditoriaParcelamento({
        texto,
        cnpjEmpresa,
        cnpjCand,
        valorParcelaEsperado,
        compDoc: compDoc || compConfirmada,
        origemComp,
        extraido,
        erros,
        avisos,
      });

      if (
        !extraido.competencia
        && !compDoc
        && !erros.some((erro) => /Competência .*não identificada no documento/i.test(erro))
      ) {
        erros.push('Competência/período de apuração não identificado na guia de parcelamento.');
      } else if (extraido.competencia === competencia && erros.length === 0) {
        extraido.debitosConferidos = true;
      }
    }
  } else if (tipo !== 'iss') {
    conferirCnpj(cnpjEmpresa, cnpjCand, erros, 'CNPJ', false);
    const cnpjResolvido = extraido.cnpj || cnpjsTexto[0] || null;
    if (!cnpjResolvido) {
      erros.push('CNPJ não identificado no documento.');
    }
  }

  const metodo = origemComp === 'periodo_apuracao'
    ? 'periodo_apuracao'
    : metodoExtracao !== 'nenhum'
      ? metodoExtracao
      : texto.length > MIN_TEXTO_PDF_LEGIVEL
        ? 'pdf'
        : 'nenhum';

  const classif = classificarDocumento(texto, filename);

  return montarResultado({
    valido: erros.length === 0,
    erros,
    avisos,
    extraido: {
      cnpj: extraido.cnpj || cnpjsTexto[0] || null,
      competencia: extraido.competencia || compDoc || null,
      competenciaOrigem: origemComp,
      protocolo: extraido.protocolo || null,
      tipoDetectado: classif.tipo,
      valorIss: extraido.valorIss ?? null,
      valorIssEsperado: extraido.valorIssEsperado ?? null,
      valorParcela: extraido.valorParcela ?? null,
      valorParcelaEsperado: extraido.valorParcelaEsperado ?? null,
      tipoDocumento: extraido.tipoDocumento ?? null,
      debitosDocumento: extraido.debitosDocumento ?? null,
      debitosEsperados: extraido.debitosEsperados ?? null,
      debitosConferidos: extraido.debitosConferidos ?? null,
      auditoriaEstrita: auditoriaEstrita || extraido.auditoriaEstrita || tipo === 'parcelamento',
      referenciaSispar: extraido.referenciaSispar ?? null,
      numeroDocumento: extraido.numeroDocumento ?? null,
      razaoSocial: extraido.razaoSocial ?? null,
      metodoExtracao,
      camadasExtracao,
    },
    metodo,
    textoExtraido: texto.slice(0, 8000),
  });
}

// O veredito de status "feito" saiu daqui: agora é decisão por tipo em
// `modulos/auditoria/veredito.js` (entregaValidada), que confia no `validacao.valido`
// que o validador do tipo já produziu. Sem função genérica adivinhando por arquivos.*.

module.exports = {
  validarDocumentoLp,
  extrairDoNomeArquivo,
  extrairTextoPdf,
  extrairCompetenciaPrincipal,
  extrairCompetenciaMesNome,
  extrairCompetenciaIssSigiss,
  extrairCompetenciaNomeIss,
  extrairValorIss,
  extrairValorParcelamento,
  extrairDebitosMitDctfweb,
  extrairValoresEfd,
  debitosEsperadosMit,
  debitosEsperadosEfd,
  resolverCompetenciaDocumento,
};
