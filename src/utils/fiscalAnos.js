/** PGDASD no Integra Contador — declarações a partir de 01/2018 (Manual Serpro). */
export const PGDAS_ANO_MINIMO = 2018;

/** Anos-calendário para seletores fiscais (atual → mínimo Serpro). */
export function buildAnosCalendario({
  ate = new Date().getFullYear(),
  desde = PGDAS_ANO_MINIMO,
} = {}) {
  const fim = Number(ate);
  const inicio = Math.max(PGDAS_ANO_MINIMO, Number(desde));
  const anos = [];
  for (let y = fim; y >= inicio; y -= 1) anos.push(y);
  return anos;
}
