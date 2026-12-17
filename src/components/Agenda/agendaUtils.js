import { hubUrl, HUB_PATH } from '@/lib/hubRoutes';

export const REGIME_LABEL = {
  simples_nacional: 'Simples',
  lucro_presumido: 'Lucro Presumido',
  lucro_real: 'Lucro Real',
  mei: 'MEI',
};

/** Ordem visual: SN e LP em destaque; LR por último. */
export const REGIME_ORDEM = ['simples_nacional', 'mei', 'lucro_presumido', 'lucro_real'];

export function regimeBadgeClass(regime) {
  const map = {
    simples_nacional: 'agenda-tabela__badge-regime--sn',
    lucro_presumido: 'agenda-tabela__badge-regime--lp',
    lucro_real: 'agenda-tabela__badge-regime--lr',
    mei: 'agenda-tabela__badge-regime--mei',
  };
  return map[regime] || '';
}

export function ordenarRegimes(regimes = []) {
  return [...regimes].sort(
    (a, b) => REGIME_ORDEM.indexOf(a) - REGIME_ORDEM.indexOf(b)
  );
}

export function regimeEmpresaBadgeClass(regime) {
  const map = {
    simples_nacional: 'dash-proximo__emp-reg--sn',
    lucro_presumido: 'dash-proximo__emp-reg--lp',
    lucro_real: 'dash-proximo__emp-reg--lr',
    mei: 'dash-proximo__emp-reg--mei',
  };
  return map[regime] || '';
}

export function normalizarRegime(regime) {
  const r = String(regime || '').toLowerCase().trim();
  if (r.includes('mei')) return 'mei';
  if (r.includes('simples')) return 'simples_nacional';
  if (r.includes('real')) return 'lucro_real';
  if (r.includes('presumido')) return 'lucro_presumido';
  return 'outro';
}

export function competenciaRef(anoCalendario, mesCalendario) {
  let y = Number(anoCalendario);
  let m = Number(mesCalendario) - 1;
  if (m < 1) {
    m = 12;
    y -= 1;
  }
  return { ano: y, mes: m, competencia: `${y}${String(m).padStart(2, '0')}` };
}

export function formatDataEntrega(value) {
  if (value == null || value === '') return '—';
  const s = String(value).trim();
  const m = s.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (m) return `${m[3]}/${m[2]}/${m[1]}`;
  return s;
}

export function getDiaDisplay(r) {
  const v = r.dia_vencimento ?? (r.data_entrega ? formatDataEntrega(r.data_entrega) : '');
  return String(v || '').trim() || '—';
}

/** Dia numérico do prazo (1–31) a partir da linha da agenda. */
export function parseDiaPrazo(row) {
  const raw = getDiaDisplay(row);
  const m = String(raw).match(/^(\d{1,2})/);
  if (m) {
    const d = Number(m[1]);
    if (d >= 1 && d <= 31) return d;
  }
  if (row?.data_entrega) {
    const iso = String(row.data_entrega).match(/^(\d{4})-(\d{2})-(\d{2})/);
    if (iso) return Number(iso[3]);
  }
  return null;
}

/**
 * Próximo dia de prazo da agenda em relação a hoje.
 * Ex.: hoje 12 → retorna 15 se existir linha com prazo 15 no mês selecionado.
 */
export function calcProximoPrazoDia(rows, hoje = new Date(), calAno, calMes) {
  const dias = [...new Set(
    (rows || []).map(parseDiaPrazo).filter((d) => d != null)
  )].sort((a, b) => a - b);
  if (!dias.length) return null;

  const ano = Number(calAno);
  const mes = Number(calMes);
  const mesAtual = hoje.getMonth() + 1;
  const anoAtual = hoje.getFullYear();

  if (ano > anoAtual || (ano === anoAtual && mes > mesAtual)) {
    return dias[0];
  }
  if (ano < anoAtual || (ano === anoAtual && mes < mesAtual)) {
    return dias[dias.length - 1];
  }

  const diaHoje = hoje.getDate();
  const proximo = dias.find((d) => d >= diaHoje);
  return proximo ?? dias[dias.length - 1];
}

export function tituloCurtoAgenda(descricao) {
  const linha = (descricao || '').split(/\r?\n/)[0].trim();
  return linha.length > 56 ? `${linha.slice(0, 54)}…` : linha;
}

/** Mapeia linha da agenda → tipos rastreados na carteira (pode ser mais de um). */
export function tracksObrigacao(descricao, regimes = []) {
  const lower = (descricao || '').toLowerCase();
  const regs = Array.isArray(regimes) ? regimes : [];
  const tracks = [];

  if (lower.includes('pgdas')) {
    tracks.push({ tipo: 'das', regimes: ['simples_nacional'], rotulo: 'DAS / PGDAS' });
  }
  if (lower.includes('efd-contribuições') || lower.includes('efd-contribuicoes')) {
    tracks.push({ tipo: 'efd', regimes: ['lucro_presumido', 'lucro_real'], rotulo: 'EFD-Contribuições' });
  }
  if (lower.includes('dctfweb')) {
    if (regs.some((r) => r === 'lucro_presumido' || r === 'lucro_real')) {
      tracks.push({ tipo: 'mit', regimes: ['lucro_presumido', 'lucro_real'], rotulo: 'MIT / DCTFWeb' });
    }
    if (regs.includes('simples_nacional')) {
      tracks.push({ tipo: 'esocial', regimes: ['simples_nacional'], rotulo: 'DCTFWeb (e-Social)' });
    }
  }

  if (tracks.length) return tracks;
  return [{ tipo: null, regimes: regs, manual: true, rotulo: null }];
}

/** @deprecated use tracksObrigacao */
export function extrairTipoObrigacao(descricao, regimes = []) {
  const tracks = tracksObrigacao(descricao, regimes);
  return tracks[0];
}

export function linhasDoPrazo(rows, diaPrazo) {
  if (diaPrazo == null) return [];
  return (rows || []).filter((r) => parseDiaPrazo(r) === diaPrazo);
}

export function linkAcaoEmpresa(regimeNorm, empresaId, refAno, refMes) {
  if (regimeNorm === 'lucro_presumido' || regimeNorm === 'lucro_real') {
    return hubUrl({ tab: 'lucro', empresa: empresaId, ano: refAno, mes: refMes });
  }
  if (regimeNorm === 'simples_nacional' || regimeNorm === 'mei') {
    return hubUrl({ tab: 'simples', empresa: empresaId, ano: refAno, mes: refMes });
  }
  return HUB_PATH;
}

export function empresasPendentesPorObrigacao(linhasCarteira, tipo, regimesPermitidos) {
  if (!tipo || !linhasCarteira?.length) return [];
  return linhasCarteira.filter((emp) => {
    const rn = emp.regimeNorm || normalizarRegime(emp.regime);
    if (!regimesPermitidos.includes(rn)) return false;
    const ob = emp.obrigacoes?.[tipo];
    return ob?.aplica && !ob?.feito;
  });
}
