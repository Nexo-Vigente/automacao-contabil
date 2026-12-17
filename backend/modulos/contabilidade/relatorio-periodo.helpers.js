/**
 * Período dos relatórios contábeis — mês, intervalo ou ano inteiro.
 */
const MESES_NOME = [
  'Janeiro', 'Fevereiro', 'Março', 'Abril', 'Maio', 'Junho',
  'Julho', 'Agosto', 'Setembro', 'Outubro', 'Novembro', 'Dezembro',
];

function competenciaParam(ano, mes) {
  const y = Number(ano);
  const m = Number(mes);
  if (!y || !m || m < 1 || m > 12) return null;
  return `${y}${String(m).padStart(2, '0')}`;
}

function parsePeriodoRelatorio(query = {}) {
  const anoInicioRaw = Number(query.anoInicio);
  const anoFimRaw = Number(query.anoFim);
  if (anoInicioRaw && anoFimRaw) {
    const anoInicio = Math.min(anoInicioRaw, anoFimRaw);
    const anoFim = Math.max(anoInicioRaw, anoFimRaw);
    if (anoInicio < 2000 || anoFim > 2100 || anoFim - anoInicio > 20) {
      throw new Error('Intervalo de anos inválido.');
    }
    return {
      ano: anoInicio,
      anoInicio,
      anoFim,
      mesIni: 1,
      mesFim: 12,
      modo: 'multi_ano',
      compIni: competenciaParam(anoInicio, 1),
      compFim: competenciaParam(anoFim, 12),
      label: `01/01/${anoInicio} - 31/12/${anoFim}`,
      labelCurto: `${anoInicio} a ${anoFim}`,
    };
  }
  const ano = Number(query.ano) || new Date().getFullYear();
  const rawMes = query.mes;
  const rawFim = query.mesFim;

  if (rawMes === 'todos' || rawMes === 'all' || rawMes === '' || rawMes == null) {
    return {
      ano,
      mesIni: 1,
      mesFim: 12,
      modo: 'ano',
      compIni: competenciaParam(ano, 1),
      compFim: competenciaParam(ano, 12),
      label: `01/01/${ano} - 31/12/${ano}`,
      labelCurto: String(ano),
    };
  }

  const mesIni = Number(rawMes);
  const mesFim = rawFim != null && rawFim !== '' ? Number(rawFim) : mesIni;
  if (!mesIni || mesIni < 1 || mesIni > 12) {
    throw new Error('Mês inválido.');
  }
  const ini = Math.min(mesIni, mesFim);
  const fim = Math.max(mesIni, mesFim);
  const ultimoDia = new Date(ano, fim, 0).getDate();

  let label;
  if (ini === fim) {
    label = `01/${String(ini).padStart(2, '0')}/${ano} - ${ultimoDia}/${String(fim).padStart(2, '0')}/${ano}`;
  } else {
    label = `01/${String(ini).padStart(2, '0')}/${ano} - ${ultimoDia}/${String(fim).padStart(2, '0')}/${ano}`;
  }

  return {
    ano,
    mesIni: ini,
    mesFim: fim,
    modo: ini === fim ? 'mes' : 'intervalo',
    compIni: competenciaParam(ano, ini),
    compFim: competenciaParam(ano, fim),
    label,
    labelCurto: ini === fim
      ? `${MESES_NOME[ini - 1]}/${ano}`
      : `${MESES_NOME[ini - 1]} a ${MESES_NOME[fim - 1]}/${ano}`,
  };
}

module.exports = {
  MESES_NOME,
  competenciaParam,
  parsePeriodoRelatorio,
};
