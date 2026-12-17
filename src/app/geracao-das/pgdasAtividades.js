/** Passos do PGDAS-D (barra superior — igual e-CAC). */
export const PGDAS_PASSOS = [
  { id: 'pa', label: 'PA' },
  { id: 'rpa', label: 'RPA' },
  { id: 'atividades', label: 'Atividades' },
  { id: 'folha', label: 'Folha' },
  { id: 'receitas', label: 'Receitas' },
  { id: 'valores-fixos', label: 'Val. Fixos' },
  { id: 'resumo', label: 'Resumo' },
];

/** Códigos de tributo — domínio oficial Serpro PGDASD. */
export const PGDAS_TRIBUTOS = {
  1001: 'IRPJ',
  1002: 'CSLL',
  1004: 'COFINS',
  1005: 'PIS',
  1006: 'INSS/CPP',
  1007: 'ICMS',
  1008: 'IPI',
  1010: 'ISS',
};

export const PGDAS_TRIBUTOS_ORDEM = [1001, 1002, 1004, 1005, 1006, 1007, 1008, 1010];

/**
 * Árvore de atividades PGDAS-D — domínio oficial Serpro Integra Contador.
 * https://apicenter.estaleiro.serpro.gov.br/.../pgdasd/dados_de_dominio/
 */
export const PGDAS_ATIVIDADES_TREE = [
  {
    grupo: '1 - Revenda de mercadorias, exceto para o exterior',
    anexos: ['I'],
    opcoes: [
      {
        id: 1,
        descricao:
          'Sem substituição tributária/tributação monofásica/antecipação com encerramento de tributação (o substituto tributário do ICMS deve utilizar essa opção)',
      },
      {
        id: 2,
        descricao:
          'Com substituição tributária/tributação monofásica/antecipação com encerramento de tributação (o substituído tributário do ICMS deve utilizar essa opção)',
      },
    ],
  },
  {
    grupo: '2 - Revenda de mercadorias para o exterior',
    anexos: ['I'],
    opcoes: [{ id: 3, descricao: 'Revenda de mercadorias para o exterior' }],
  },
  {
    grupo: '3 - Venda de mercadorias industrializadas pelo contribuinte, exceto para o exterior',
    anexos: ['I', 'II'],
    opcoes: [
      {
        id: 4,
        descricao:
          'Sem substituição tributária/tributação monofásica/antecipação com encerramento de tributação (o substituto tributário do ICMS deve utilizar essa opção)',
      },
      {
        id: 5,
        descricao:
          'Com substituição tributária/tributação monofásica/antecipação com encerramento de tributação (o substituído tributário do ICMS deve utilizar essa opção)',
      },
    ],
  },
  {
    grupo: '4 - Venda de mercadorias industrializadas pelo contribuinte para o exterior',
    anexos: ['I', 'II'],
    opcoes: [{ id: 6, descricao: 'Venda de mercadorias industrializadas pelo contribuinte para o exterior' }],
  },
  {
    grupo: '5 - Locação de bens móveis, exceto para o exterior',
    anexos: ['I'],
    opcoes: [{ id: 7, descricao: 'Locação de bens móveis, exceto para o exterior' }],
  },
  {
    grupo: '6 - Locação de bens móveis para o exterior',
    anexos: ['I'],
    opcoes: [{ id: 8, descricao: 'Locação de bens móveis para o exterior' }],
  },
  {
    grupo: '7 - Prestação de serviços, exceto para o exterior',
    anexos: ['III', 'IV', 'V'],
    opcoes: [
      {
        id: 9,
        descricao:
          'Escritórios de serviços contábeis autorizados pela legislação municipal a pagar o ISS em valor fixo em guia do Município',
        valorFixo: true,
      },
      {
        id: 10,
        descricao:
          'Sujeitos ao fator "r", sem retenção/substituição tributária de ISS, com ISS devido a outro(s) Município(s)',
        anexos: ['III', 'V'],
      },
      {
        id: 11,
        descricao:
          'Sujeitos ao fator "r", sem retenção/substituição tributária de ISS, com ISS devido ao próprio Município do estabelecimento',
        anexos: ['III', 'V'],
      },
      {
        id: 12,
        descricao: 'Sujeitos ao fator "r", com retenção/substituição tributária de ISS',
        anexos: ['III', 'V'],
      },
      {
        id: 13,
        descricao:
          'Não sujeitos ao fator "r" e tributados pelo Anexo III, sem retenção/substituição tributária de ISS, com ISS devido a outro(s) Município(s)',
        anexos: ['III'],
      },
      {
        id: 14,
        descricao:
          'Não sujeitos ao fator "r" e tributados pelo Anexo III, sem retenção/substituição tributária de ISS, com ISS devido ao próprio Município do estabelecimento',
        anexos: ['III'],
      },
      {
        id: 15,
        descricao:
          'Não sujeitos ao fator "r" e tributados pelo Anexo III, com retenção/substituição tributária de ISS',
        anexos: ['III'],
      },
      {
        id: 16,
        descricao:
          'Sujeitos ao Anexo IV, sem retenção/substituição tributária de ISS, com ISS devido a outro(s) Município(s)',
        anexos: ['IV'],
      },
      {
        id: 17,
        descricao:
          'Sujeitos ao Anexo IV, sem retenção/substituição tributária de ISS, com ISS devido ao próprio Município do estabelecimento',
        anexos: ['IV'],
      },
      {
        id: 18,
        descricao: 'Sujeitos ao Anexo IV, com retenção/substituição tributária de ISS',
        anexos: ['IV'],
      },
    ],
  },
  {
    grupo:
      '8 - Prestação de Serviços relacionados nos subitens 7.02, 7.05 e 16.1 da lista anexa à LC 116/2003, exceto para o exterior',
    anexos: ['III', 'IV'],
    opcoes: [
      {
        id: 19,
        descricao:
          'Serviços da área da construção civil relacionados nos subitens 7.02 e 7.05 da lista anexa à LC 116/2003 e tributados pelo Anexo III, sem retenção/substituição tributária de ISS, com ISS devido a outro(s) Município(s)',
      },
      {
        id: 20,
        descricao:
          'Serviços da área da construção civil relacionados nos subitens 7.02 e 7.05 da lista anexa à LC 116/2003 e tributados pelo Anexo III, sem retenção/substituição tributária de ISS, com ISS devido ao próprio Município do estabelecimento',
      },
      {
        id: 21,
        descricao:
          'Serviços da área da construção civil relacionados nos subitens 7.02 e 7.05 da lista anexa à LC 116/2003 e tributados pelo Anexo III, com retenção/substituição tributária de ISS',
      },
      {
        id: 22,
        descricao:
          'Serviços da área da construção civil relacionados nos subitens 7.02 e 7.05 da lista anexa à LC 116/2003 e tributados pelo Anexo IV, sem retenção/substituição tributária de ISS, com ISS devido a outro(s) Município(s)',
      },
      {
        id: 23,
        descricao:
          'Serviços da área da construção civil relacionados nos subitens 7.02 e 7.05 da lista anexa à LC 116/2003 e tributados pelo Anexo IV, sem retenção/substituição tributária de ISS, com ISS devido ao próprio Município do estabelecimento',
      },
      {
        id: 24,
        descricao:
          'Serviços da área da construção civil relacionados nos subitens 7.02 e 7.05 da lista anexa à LC 116/2003 e tributados pelo Anexo IV, com retenção/substituição tributária de ISS',
      },
      {
        id: 25,
        descricao:
          'Serviços de transporte coletivo municipal rodoviário, metroviário, ferroviário e aquaviário de passageiros, sem retenção/substituição tributária de ISS, com ISS devido a outro(s) Município(s)',
      },
      {
        id: 26,
        descricao:
          'Serviços de transporte coletivo municipal rodoviário, metroviário, ferroviário e aquaviário de passageiros, sem retenção/substituição tributária de ISS, com ISS devido ao próprio Município do estabelecimento',
      },
      {
        id: 27,
        descricao:
          'Serviços de transporte coletivo municipal rodoviário, metroviário, ferroviário e aquaviário de passageiros, com retenção/substituição tributária de ISS',
      },
    ],
  },
  {
    grupo: '9 - Prestação de serviços para o exterior',
    anexos: ['III', 'IV', 'V'],
    opcoes: [
      {
        id: 28,
        descricao:
          'Escritórios de serviços contábeis autorizados pela legislação municipal a pagar o ISS em valor fixo em guia do Município',
        valorFixo: true,
      },
      { id: 29, descricao: 'Sujeitos ao fator "r"', anexos: ['III', 'V'] },
      { id: 30, descricao: 'Não sujeitos ao fator "r" e tributados pelo Anexo III', anexos: ['III'] },
      { id: 31, descricao: 'Sujeitos ao Anexo IV', anexos: ['IV'] },
    ],
  },
  {
    grupo:
      '10 - Prestação de Serviços relacionados nos subitens 7.02 e 7.05 da lista anexa à LC 116/2003, para o exterior',
    anexos: ['III', 'IV'],
    opcoes: [
      {
        id: 32,
        descricao:
          'Serviços da área da construção civil relacionados nos subitens 7.02 e 7.05 da lista anexa à LC 116/2003 e tributados pelo Anexo III',
      },
      {
        id: 33,
        descricao:
          'Serviços da área da construção civil relacionados nos subitens 7.02 e 7.05 da lista anexa à LC 116/2003 e tributados pelo Anexo IV',
      },
    ],
  },
  {
    grupo:
      '11 - Serviços de comunicação; de transporte intermunicipal e interestadual de carga; e de transporte intermunicipal e interestadual de passageiros autorizados no inciso VI do art. 17 da LC 123, exceto para o exterior',
    anexos: ['I', 'III'],
    opcoes: [
      {
        id: 34,
        descricao: 'Transporte sem substituição tributária de ICMS (o substituto tributário deve utilizar essa opção)',
      },
      {
        id: 35,
        descricao: 'Transporte com substituição tributária de ICMS (o substituído tributário deve utilizar essa opção)',
      },
      {
        id: 36,
        descricao: 'Comunicação sem substituição tributária de ICMS (o substituto tributário deve utilizar essa opção)',
      },
      {
        id: 37,
        descricao: 'Comunicação com substituição tributária de ICMS (o substituído tributário deve utilizar essa opção)',
      },
    ],
  },
  {
    grupo:
      '12 - Serviços de comunicação; de transporte intermunicipal e interestadual de carga; e de transporte intermunicipal e interestadual de passageiros autorizados no inciso VI do art. 17 da LC 123, para o exterior',
    anexos: ['I', 'III'],
    opcoes: [
      { id: 38, descricao: 'Transporte' },
      { id: 39, descricao: 'Comunicação' },
    ],
  },
  {
    grupo: '13 - Atividades com incidência simultânea de IPI e de ISS, exceto para o exterior',
    anexos: ['I', 'III'],
    opcoes: [
      {
        id: 40,
        descricao: 'Sem retenção/substituição tributária de ISS, com ISS devido a outro(s) Município(s)',
      },
      {
        id: 41,
        descricao: 'Sem retenção/substituição tributária de ISS, com ISS devido ao próprio Município do estabelecimento',
      },
      { id: 42, descricao: 'Com retenção/substituição tributária de ISS' },
    ],
  },
  {
    grupo: '14 - Atividades com incidência simultânea de IPI e de ISS para o exterior',
    anexos: ['I', 'III'],
    opcoes: [{ id: 43, descricao: 'Atividades com incidência simultânea de IPI e de ISS para o exterior' }],
  },
];

const MAPA_ATIVIDADES = new Map();
PGDAS_ATIVIDADES_TREE.forEach((g) => {
  g.opcoes.forEach((o) => MAPA_ATIVIDADES.set(o.id, { ...o, grupo: g.grupo }));
});

function normAnexos(anexos) {
  if (!Array.isArray(anexos) || !anexos.length) return null;
  return anexos.map((a) => String(a).toUpperCase().replace(/\s/g, ''));
}

/** Filtra grupos relevantes aos anexos da empresa; se vazio, retorna árvore completa. */
export function filtrarGruposAtividades(anexos) {
  const norm = normAnexos(anexos);
  if (!norm) return PGDAS_ATIVIDADES_TREE;
  const filtrados = PGDAS_ATIVIDADES_TREE.map((g) => {
    const grupoOk = g.anexos.some((a) => norm.includes(String(a).toUpperCase()));
    if (!grupoOk) return null;
    const opcoes = g.opcoes.filter((o) => {
      if (!o.anexos) return true;
      return o.anexos.some((a) => norm.includes(String(a).toUpperCase()));
    });
    if (!opcoes.length) return null;
    return { ...g, opcoes };
  }).filter(Boolean);
  return filtrados.length ? filtrados : PGDAS_ATIVIDADES_TREE;
}

/** Sugere idAtividade padrão conforme anexos do CNAE. */
export function sugerirIdAtividade(anexos) {
  const norm = normAnexos(anexos) || [];
  if (norm.includes('III')) return 14;
  if (norm.includes('V')) return 11;
  if (norm.includes('IV')) return 17;
  if (norm.includes('II')) return 4;
  if (norm.includes('I')) return 1;
  return 14;
}

export function labelAtividade(id) {
  const a = MAPA_ATIVIDADES.get(Number(id));
  if (!a) return `Atividade ${id}`;
  return a.descricao;
}

export function atividadeRequerValorFixo(id) {
  const a = MAPA_ATIVIDADES.get(Number(id));
  return !!a?.valorFixo;
}

/**
 * Atividade sujeita ao Fator "r" (Anexo III × V) — exige folha dos 12 meses (FS12).
 * São as que podem cair no Anexo III ou V conforme o Fator R (anexos ['III','V']).
 */
export function atividadeSujeitaFatorR(id) {
  const a = MAPA_ATIVIDADES.get(Number(id));
  if (!a) return false;
  const anexos = (a.anexos || []).map(String);
  return anexos.includes('III') && anexos.includes('V');
}

/** Monta linhas da tabela de tributos no formato e-CAC (todos + total). */
export function montarTabelaTributos(valoresDevidos) {
  const mapa = new Map();
  (valoresDevidos || []).forEach((v) => {
    mapa.set(Number(v.codigoTributo), Number(v.valor) || 0);
  });
  const linhas = PGDAS_TRIBUTOS_ORDEM.map((cod) => ({
    codigo: cod,
    nome: PGDAS_TRIBUTOS[cod] || String(cod),
    valor: mapa.get(cod) ?? 0,
  }));
  const total = linhas.reduce((s, l) => s + l.valor, 0);
  return { linhas, total };
}
