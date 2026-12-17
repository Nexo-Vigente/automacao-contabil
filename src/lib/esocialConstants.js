export const CATEGORIAS_SEFIP = [
  { v: '5', l: '5 — Diretor não empregado com FGTS → e-Social 721' },
  { v: '11', l: '11 — Diretor/empresário sem FGTS → e-Social 722/723' },
  { v: '13', l: '13 — Autônomo com contribuição → e-Social 701' },
];

export const CATEGORIAS_ESOCIAL = [
  { v: '721', l: '721 — Diretor sem vínculo (com FGTS)' },
  { v: '722', l: '722 — Diretor sem vínculo (sem FGTS)' },
  { v: '723', l: '723 — Sócio / empresário / conselheiro' },
  { v: '701', l: '701 — Contribuinte individual (autônomo)' },
];

export const SEXO_OPCOES = [
  { v: 'M', l: 'Masculino' },
  { v: 'F', l: 'Feminino' },
];

export const RACA_OPCOES = [
  { v: '1', l: 'Branca' },
  { v: '2', l: 'Preta' },
  { v: '3', l: 'Parda' },
  { v: '4', l: 'Amarela' },
  { v: '5', l: 'Indígena' },
];

export const GRAU_INSTR_OPCOES = [
  { v: '01', l: 'Analfabeto' },
  { v: '05', l: 'Ensino fundamental completo' },
  { v: '06', l: 'Ensino médio incompleto' },
  { v: '07', l: 'Ensino médio completo' },
  { v: '08', l: 'Superior incompleto' },
  { v: '09', l: 'Superior completo' },
  { v: '10', l: 'Pós-graduação' },
  { v: '11', l: 'Mestrado' },
  { v: '12', l: 'Doutorado' },
];

export const ESTADO_CIVIL_OPCOES = [
  { v: '1', l: 'Solteiro(a)' },
  { v: '2', l: 'Casado(a)' },
  { v: '3', l: 'Divorciado(a)' },
  { v: '4', l: 'Separado(a)' },
  { v: '5', l: 'Viúvo(a)' },
];

export const MESES = [
  { v: 1, l: 'Janeiro' }, { v: 2, l: 'Fevereiro' }, { v: 3, l: 'Março' },
  { v: 4, l: 'Abril' }, { v: 5, l: 'Maio' }, { v: 6, l: 'Junho' },
  { v: 7, l: 'Julho' }, { v: 8, l: 'Agosto' }, { v: 9, l: 'Setembro' },
  { v: 10, l: 'Outubro' }, { v: 11, l: 'Novembro' }, { v: 12, l: 'Dezembro' },
];

export function competenciaFromAnoMes(ano, mes) {
  return `${ano}-${String(mes).padStart(2, '0')}`;
}

export function mesAnteriorDefaults() {
  const d = new Date();
  d.setMonth(d.getMonth() - 1);
  return { ano: d.getFullYear(), mes: d.getMonth() + 1 };
}

export function formatCpf(v) {
  const d = String(v || '').replace(/\D/g, '').slice(0, 11);
  if (d.length !== 11) return d;
  return `${d.slice(0, 3)}.${d.slice(3, 6)}.${d.slice(6, 9)}-${d.slice(9)}`;
}

export function formatMoney(v) {
  if (v == null || v === '') return '—';
  const n = Number(v);
  if (!Number.isFinite(n)) return '—';
  return n.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
}

/** Converte "R$ 1.621,00" / "1621" / "1.621,00" em número. */
export function parseMoney(v) {
  if (v == null || v === '') return 0;
  if (typeof v === 'number') return Number.isFinite(v) ? v : 0;
  let s = String(v).replace(/[^\d,.]/g, '');
  if (!s) return 0;
  const hasComma = s.includes(',');
  if (hasComma) {
    const [intPart, decPart] = s.split(',');
    s = `${(intPart || '').replace(/\./g, '')}.${(decPart || '0').slice(0, 2)}`;
  } else if (s.includes('.')) {
    const parts = s.split('.');
    if (parts.length === 2 && parts[1].length <= 2) {
      s = `${parts[0]}.${parts[1]}`;
    } else {
      s = s.replace(/\./g, '');
    }
  }
  const n = parseFloat(s);
  return Number.isFinite(n) ? n : 0;
}

/** Digita só centavos → exibe "R$ 1.621,00". */
export function formatMoneyFromCents(digits) {
  const cents = String(digits || '').replace(/\D/g, '');
  const n = Number(cents || '0') / 100;
  return n.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
}

export function moneyToCents(v) {
  const n = typeof v === 'number' ? v : parseMoney(v);
  if (!Number.isFinite(n)) return '';
  return String(Math.round(n * 100));
}

/** Exibe data ISO ou Date como DD/MM/AAAA. */
export function formatDataBr(val) {
  if (val == null || val === '') return '—';
  if (val instanceof Date && !Number.isNaN(val.getTime())) {
    const y = val.getFullYear();
    const m = String(val.getMonth() + 1).padStart(2, '0');
    const d = String(val.getDate()).padStart(2, '0');
    return `${d}/${m}/${y}`;
  }
  const s = String(val).trim();
  const iso = s.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (iso) return `${iso[3]}/${iso[2]}/${iso[1]}`;
  const parsed = new Date(s);
  if (!Number.isNaN(parsed.getTime())) {
    return parsed.toLocaleDateString('pt-BR');
  }
  return '—';
}

export function statusProlaboreLabel(s) {
  const map = {
    rascunho: 'Rascunho',
    calculado: 'Calculado',
    xml_gerado: 'XML gerado',
    transmitido: 'Transmitido',
    erro: 'Erro',
  };
  return map[s] || s || '—';
}

export const MODO_OPERACAO_ESOCIAL = [
  { v: 'sandbox', l: 'Simulado' },
  { v: 'producao', l: 'Produção' },
];

export function labelModoOperacao(modo) {
  return MODO_OPERACAO_ESOCIAL.find((o) => o.v === modo)?.l || modo;
}

export function storageModoEsocial(socioId) {
  return `esocial_modo_${socioId}`;
}
