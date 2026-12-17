/**
 * Lembra o último mês aberto por empresa e por módulo (ex.: Lucro Presumido, Simples).
 * Ao sair e voltar para a empresa, a tela reabre na competência que estava sendo apurada.
 */
const PREFIXO = 'competencia-lembrada';

function chave(modulo, empresaId) {
  return `${PREFIXO}:${modulo}:${empresaId}`;
}

export function lerCompetenciaLembrada(modulo, empresaId) {
  if (typeof window === 'undefined' || !empresaId) return null;
  try {
    const v = JSON.parse(window.localStorage.getItem(chave(modulo, empresaId)) || 'null');
    const ano = Number(v?.ano);
    const mes = Number(v?.mes);
    if (!Number.isInteger(ano) || ano < 2000 || ano > 2100) return null;
    if (!Number.isInteger(mes) || mes < 1 || mes > 12) return null;
    return { ano: String(ano), mes: String(mes) };
  } catch {
    return null;
  }
}

export function gravarCompetenciaLembrada(modulo, empresaId, ano, mes) {
  if (typeof window === 'undefined' || !empresaId || !ano || !mes) return;
  try {
    window.localStorage.setItem(chave(modulo, empresaId), JSON.stringify({ ano: String(ano), mes: String(mes) }));
  } catch {
    /* armazenamento cheio ou bloqueado: só não lembra */
  }
}
