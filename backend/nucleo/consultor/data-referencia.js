/**
 * Data de referência do Consultor (fuso America/Sao_Paulo).
 * Usada no system prompt e nas ferramentas agenda/obrigações.
 */
function dataReferenciaSaoPaulo(base = new Date()) {
  const fmt = new Intl.DateTimeFormat('pt-BR', {
    timeZone: 'America/Sao_Paulo',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  });
  const parts = Object.fromEntries(
    fmt.formatToParts(base).filter((p) => p.type !== 'literal').map((p) => [p.type, p.value]),
  );
  const ano = Number(parts.year);
  const mes = Number(parts.month);
  const dia = Number(parts.day);
  return {
    dataHoje: `${parts.day}/${parts.month}/${parts.year}`,
    ano,
    mes,
    dia,
    competencia: `${ano}${String(mes).padStart(2, '0')}`,
  };
}

/** Competência de rotina mensal = mês anterior (mesma regra do Telegram / carteira). */
function competenciaReferenciaRotina(ref = null) {
  const hoje = ref || dataReferenciaSaoPaulo();
  let y = hoje.ano;
  let m = hoje.mes - 1;
  if (m < 1) {
    m = 12;
    y -= 1;
  }
  return {
    ano: y,
    mes: m,
    competencia: `${y}${String(m).padStart(2, '0')}`,
    label: `${String(m).padStart(2, '0')}/${y}`,
  };
}

/** Prefixo injetado na pergunta do contador (data + competências). */
function prefixoDataSistema(ref = null) {
  const hoje = ref || dataReferenciaSaoPaulo();
  const rotina = competenciaReferenciaRotina(hoje);
  const mm = String(hoje.mes).padStart(2, '0');
  return `[Sistema: hoje ${hoje.dataHoje}; calendário ${mm}/${hoje.ano}; rotina mensal típica = competência ${rotina.label}]`;
}

module.exports = {
  dataReferenciaSaoPaulo,
  competenciaReferenciaRotina,
  prefixoDataSistema,
};
