/**
 * Competência (AAAAMM) — extração e conferência em qualquer layout/formato.
 * Migrado de auditoria-das-validacao.service.js. Inclui a base robusta anterior
 * (competenciaPresenteNoTexto) + a âncora "Período de Apuração" com fallback OCR.
 */

const MESES_NOME = {
  janeiro: 1, fevereiro: 2, marco: 3, março: 3, abril: 4, maio: 5, junho: 6,
  julho: 7, agosto: 8, setembro: 9, outubro: 10, novembro: 11, dezembro: 12,
};

const MESES_ABREV = {
  jan: 1, fev: 2, mar: 3, abr: 4, mai: 5, jun: 6,
  jul: 7, ago: 8, set: 9, out: 10, nov: 11, dez: 12,
};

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

function extrairCompetenciaPeriodoApuracao(texto) {
  const t = String(texto || '');
  const tn = t.normalize('NFD').replace(/\p{M}/gu, '');

  // PGDAS-D impresso pelo navegador/"Microsoft Print to PDF": o PA vem como
  // intervalo civil (ex.: "01/08/2026 a 31/08/2026"). Esta evidência precisa
  // ser resolvida antes dos MM/AAAA históricos das tabelas RBT12/RBA. Sem esta
  // camada, o fallback por frequência pode escolher 01/2025, embora o PA real
  // esteja explicitamente no cabeçalho.
  let m = tn.match(
    /periodo\s*(?:de\s*)?apura[cg]ao[:\s]*(?:[0-3]?\d\s*[\/\-.]\s*)?(0?[1-9]|1[0-2])\s*[\/\-.]\s*(20\d{2})\b/i
  );
  if (m) return competenciaDeAnoMes(m[2], m[1]);

  m = t.match(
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

  // PGMEI / Serpro: período compacto AAAAMM
  m = t.match(/per[ií]odo\s*(?:de\s*)?apura[cç][aã]o[:\s]*(20\d{2})(0[1-9]|1[0-2])\b/i);
  if (m) return `${m[1]}${m[2]}`;

  m = t.match(/(?:compet[eê]ncia|refer[eê]ncia)[:\s]*(\d{1,2})[\/\-.](20\d{2})/i);
  if (m) return competenciaDeAnoMes(m[2], m[1]);

  // Fallback OCR-tolerante: quando o texto vem de OCR, a âncora "Período de Apuração"
  // some (OCR troca ç por g → "Apuragao") e o layout em tabela separa rótulo do valor.
  // Mas o DAS repete a competência (MM/AAAA) em cada tributo, enquanto o vencimento
  // aparece poucas vezes. Pega o MM/AAAA mais frequente (mín. 2 ocorrências).
  // remove datas completas (DD/MM/AAAA, ex.: vencimento) pra não confundir com a competência
  const semDatasCompletas = t.replace(/\b\d{2}\/(?:0[1-9]|1[0-2])\/20\d{2}\b/g, ' ');
  const ocorrencias = semDatasCompletas.match(/\b(0[1-9]|1[0-2])\/(20\d{2})\b/g) || [];
  if (ocorrencias.length >= 2) {
    const cont = {};
    for (const oc of ocorrencias) cont[oc] = (cont[oc] || 0) + 1;
    const ranking = Object.entries(cont).sort((a, b) => b[1] - a[1]);
    const maisFrequente = ranking[0];
    // Empate é ambíguo (tabelas históricas do PGDAS repetem todos os meses).
    // Não inventa um PA: deixa o nome do arquivo reforçar ou retorna não identificado.
    if (maisFrequente && maisFrequente[1] >= 2 && maisFrequente[1] > (ranking[1]?.[1] || 0)) {
      const [mes, ano] = maisFrequente[0].split('/');
      return competenciaDeAnoMes(ano, mes);
    }
  }

  return null;
}

// Auditoria de verdade: confirma que o mês ESPERADO (AAAAMM) aparece no documento
// em QUALQUER formato comum — 06/2026, 06-2026, 062026, 2026/06, 202606, junho/2026 —
// independente do layout (recibo, declaração, guia; texto ou OCR). Se o documento
// menciona o mês que está sendo conferido, a competência é dada como confirmada.
function competenciaPresenteNoTexto(texto, compEsperada) {
  const comp = String(compEsperada || '').replace(/\D/g, '');
  if (comp.length !== 6) return false;
  const ano = comp.slice(0, 4);
  const mes = comp.slice(4, 6);
  const t = String(texto || '').toLowerCase();
  const numericos = [
    `${mes}/${ano}`, `${mes}-${ano}`, `${mes}.${ano}`, `${mes} ${ano}`, `${mes}${ano}`,
    `${ano}/${mes}`, `${ano}-${mes}`, `${ano}${mes}`,
  ];
  if (numericos.some((a) => t.includes(a))) return true;
  const NOMES = ['janeiro', 'fevereiro', 'mar', 'abril', 'maio', 'junho',
    'julho', 'agosto', 'setembro', 'outubro', 'novembro', 'dezembro'];
  const nome = NOMES[Number(mes) - 1];
  if (nome) {
    const re = new RegExp(`${nome}[a-zç]*\\s*(?:\\/|de\\s+|\\s+)?${ano}`, 'i');
    if (re.test(t)) return true;
  }
  return false;
}

/** Competência e CNPJ deduzidos do nome do arquivo (reforço, nunca fonte única). */
function extrairDoNomeArquivo(filename) {
  const base = String(filename || '');
  const out = { cnpj: null, competencia: null };
  let m = base.match(/(?:^|[^\d])(\d{2})[ _-](20\d{2})(?:[^\d]|$)/);
  if (m) out.competencia = `${m[2]}${m[1]}`;
  m = base.match(/(?:^|[^\d])(20\d{2})[ _-](0[1-9]|1[0-2])(?:[^\d]|$)/);
  if (m && !out.competencia) out.competencia = `${m[1]}${m[2]}`;
  m = base.match(/(?:^|[^\d])(20\d{2})(0[1-9]|1[0-2])(?:[^\d]|$)/);
  if (m && !out.competencia) out.competencia = `${m[1]}${m[2]}`;
  // MMAAAA colado (ex.: RECIBO-062026)
  m = base.match(/(?:^|[^\d])(0[1-9]|1[0-2])(20\d{2})(?:[^\d]|$)/);
  if (m && !out.competencia) out.competencia = `${m[2]}${m[1]}`;
  // Número de guia/recibo frequentemente contém 14+ dígitos e pode até passar
  // no DV por coincidência. CNPJ no filename só é evidência quando rotulado.
  m = base.match(/cnpj[^\d]*(\d{2})[. _-]?(\d{3})[. _-]?(\d{3})[\/_-]?(\d{4})[-_ ]?(\d{2})/i);
  if (m) out.cnpj = `${m[1]}${m[2]}${m[3]}${m[4]}${m[5]}`;
  return out;
}

/** Confere competência do documento contra a competência aberta; empurra erro claro. */
function conferirCompetencia(compEsperada, compDocumento, origem, erros) {
  if (!compEsperada) return null;
  if (!compDocumento) {
    erros.push(
      `Competência ${competenciaLabel(compEsperada)} não identificada no PDF. Verifique o período de apuração (ex.: Abril/2026).`
    );
    return null;
  }
  if (compDocumento !== compEsperada) {
    const via = origem === 'nome_arquivo' ? 'nome do arquivo' : 'período de apuração no PDF';
    erros.push(
      `A guia é de ${competenciaLabel(compDocumento)} (${via}), mas a auditoria aberta é ${competenciaLabel(compEsperada)}. Troque o mês ou envie a guia correta.`
    );
    return null;
  }
  return compDocumento;
}

module.exports = {
  MESES_NOME,
  MESES_ABREV,
  competenciaDeAnoMes,
  competenciaLabel,
  normalizarMesToken,
  competenciaDeMesNome,
  extrairCompetenciaPeriodoApuracao,
  competenciaPresenteNoTexto,
  extrairDoNomeArquivo,
  conferirCompetencia,
};
