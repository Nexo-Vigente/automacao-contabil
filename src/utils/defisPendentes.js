/**
 * Campos que o autopreenchimento não resolveu — destaque visual na UI.
 */
export function camposPendentesDefis(rascunho) {
  const pendentes = new Set();
  if (!rascunho) return pendentes;

  const m = rascunho.memoria || {};
  const est = rascunho.empresa?.estabelecimentos?.[0] || {};
  const socios = rascunho.empresa?.socios || [];
  const inativa = Number(rascunho.inatividade) === 1;
  const receitaTotal = Number(m.receitaTotal || est.totalEntradas || 0);

  if (!inativa && receitaTotal <= 0) {
    pendentes.add('estabelecimento.totalEntradas');
  }

  if (!inativa && Number(m.prolaboreTotal || 0) <= 0 && Number(est.totalDespesas || 0) <= 0) {
    pendentes.add('estabelecimento.totalDespesas');
  } else if (
    m.despesaFonte &&
    !['dre', 'lancamentos_prolabore', 'prolabore_folha'].includes(m.despesaFonte) &&
    Number(est.totalDespesas || 0) <= 0
  ) {
    pendentes.add('estabelecimento.totalDespesas');
  }

  if (!socios.length) {
    pendentes.add('socios');
    return pendentes;
  }

  socios.forEach((s, i) => {
    const cpf = String(s.cpf || '').replace(/\D/g, '');
    if (cpf.length !== 11) pendentes.add(`socios.${i}.cpf`);

    const rend = Number(s.rendimentosTributaveis || 0);
    const prolaboreAuto = Number(m.prolaboreTotal || 0) > 0;
    if (!inativa && receitaTotal > 0 && !prolaboreAuto && rend <= 0) {
      pendentes.add(`socios.${i}.rendimentosTributaveis`);
    }
  });

  return pendentes;
}

export function contarPendentes(rascunho) {
  return camposPendentesDefis(rascunho).size;
}
