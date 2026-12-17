/**
 * Tipagem A/B/C da Auditoria Fiscal (sem redutor LC 214).
 *
 * A — estrutural (NCM/código inválido / PDV)
 * B — coerência descrição × código
 * C — código ok × CNAE do cartão (mapas próprios)
 */
const { AsyncLocalStorage } = require('async_hooks');
const mapsDefault = require('./af-maps');
const mapsContext = new AsyncLocalStorage();
const maps = new Proxy({}, {
  get(_target, prop) {
    const api = mapsContext.getStore() || mapsDefault;
    const value = api[prop];
    return typeof value === 'function' ? value.bind(api) : value;
  },
});
const cfopTabela = require('./af-cfop-tabela');

const FRASE_A_PDV =
  'NCM inválido ou genérico de PDV/SAT — corrija o cadastro do produto no emissor antes de classificar CNAE.';
const FRASE_A_INEXISTENTE =
  'NCM de 8 dígitos que não consta na TEC oficial (RFB/Siscomex) — código digitado errado ou revogado; corrija o cadastro do produto.';
const FRASE_A_CODIGO = 'Código de serviço ausente ou não reconhecido na nota.';
const FRASE_C_NCM =
  'Revisar: NCM válido, mas o CNAE do CNPJ não explica essa mercadoria. Pode ser NCM/produto errado, CNAE faltando no cartão, ou operação fora do objeto — o contador decide.';
const FRASE_C_SERV =
  'Revisar: código válido, mas o CNAE do CNPJ não explica esse serviço. Pode ser código errado, CNAE faltando no cartão, ou autorização municipal não refletida no cadastro federal — o contador decide.';
const FRASE_B = 'Descrição do item não combina com o NCM/código informado.';

/** Regras B — descrição × NCM (determinístico; ampliar com gates ouro). */
const REGRAS_B_NCM = [
  {
    id: 'fogao_vs_refeicao',
    padroesDesc: [/\bfog[aã]o\b/i, /\bcooktop\b/i, /\bforno\s+industrial\b/i, /\bequipamento\b/i],
    ncmNaoDeveComecar: ['2106', '02', '16', '19', '20'],
    rotulo: 'equipamento/fogão com NCM de alimento',
  },
  {
    id: 'refeicao_vs_equipamento',
    padroesDesc: [/\brefei[cç][aã]o\b/i, /\bmarmita\b/i, /\bprato\s+feito\b/i, /\blanche\b/i],
    ncmDeveComecar: ['21', '02', '16', '19', '20'],
    rotulo: 'refeição com NCM fora de alimento',
  },
];

const REGRAS_B_SERV = [
  {
    id: 'gesso_vs_codigo',
    padroesDesc: [/\bgesso\b/i, /\bdry[\s-]?wall\b/i, /\bestuque\b/i],
    itemLc116Esperado: '07.06',
    rotulo: 'gesso/drywall com item LC 116 diferente de 07.06',
  },
];

/**
 * T-AUD-C12 — descrição da nota → item LC 116 que ela realmente descreve.
 *
 * Serve para separar dois problemas que hoje caem no mesmo balde C:
 *   C1 — a empresa TEM a atividade e emitiu no código errado  → corrigir a emissão
 *   C2 — a atividade é real e NÃO está no cartão CNPJ          → incluir o CNAE
 *
 * Determinístico e conservador (mesma linha das REGRAS_B_*): só dispara com padrão
 * explícito. Sem regra → mantém o C genérico de hoje, sem inventar veredito.
 * ⚠️ ORDEM IMPORTA: a regra mais específica vem primeiro ("administração de locação"
 * tem de vencer "locação", senão vira corretagem indevidamente).
 */
const REGRAS_ITEM_POR_DESCRICAO = [
  {
    id: 'imovel_administracao',
    padroes: [
      /\badministra[çc][ãa]o\s+(de\s+|d[oa]\s+)?(loca[çc][ãa]o|im[óo]ve|alugu|condom[íi]nio)/i,
      /\btaxa\s+de\s+administra[çc][ãa]o\b/i,
      /\badministra[çc][ãa]o\s+predial\b/i,
    ],
    itemLc116: '17.12',
    cnaeTipico: '6822600',
    rotulo: 'administração de bens imóveis de terceiros',
  },
  {
    id: 'imovel_corretagem',
    padroes: [/\b(comiss[ãa]o|corretagem|intermedia[çc][ãa]o|agenciamento)\b/i],
    exigeTambem: [/\bim[óo]ve/i, /\balugu/i, /\bloca[çc][ãa]o\b/i],
    itemLc116: '10.05',
    cnaeTipico: '6821801',
    rotulo: 'corretagem/intermediação de imóveis',
  },
];

function normalizarNcm(ncm) {
  const d = maps.onlyDigits(ncm);
  if (!d) return { ok: false, motivo: 'vazio', ncm: null };
  if (/^1+$/.test(d) || d === '00000000') return { ok: false, motivo: 'placeholder', ncm: d };
  if (d === '98' || d.startsWith('98')) return { ok: false, motivo: 'pdv_generico', ncm: d };
  if (d.length < 2) return { ok: false, motivo: 'curto', ncm: d };
  // Existência na TEC oficial — só decide para NCM completo (8 díg); parcial não afirma nada.
  if (maps.ncmExiste(d) === false) return { ok: false, motivo: 'ncm_inexistente', ncm: d };
  return { ok: true, ncm: d, motivo: null };
}

function tipagemA_ncm(ncmInfo) {
  if (ncmInfo.ok) return null;
  return {
    tipo: 'A',
    motivo: ncmInfo.motivo || 'ncm_invalido',
    frase: ncmInfo.motivo === 'ncm_inexistente' ? FRASE_A_INEXISTENTE : FRASE_A_PDV,
  };
}

function tipagemB_mercadoria({ xProd, ncm }) {
  const desc = String(xProd || '').trim();
  const d = maps.onlyDigits(ncm);
  if (!desc || !d) return null;
  for (const r of REGRAS_B_NCM) {
    if (!r.padroesDesc.some((re) => re.test(desc))) continue;
    if (r.ncmNaoDeveComecar?.some((p) => d.startsWith(p))) {
      return { tipo: 'B', motivo: r.id, frase: `${FRASE_B} (${r.rotulo})`, regra: r.id };
    }
    if (r.ncmDeveComecar && !r.ncmDeveComecar.some((p) => d.startsWith(p))) {
      return { tipo: 'B', motivo: r.id, frase: `${FRASE_B} (${r.rotulo})`, regra: r.id };
    }
  }
  return null;
}

function tipagemB_servico({ discriminacao, itemLc116 }) {
  const desc = String(discriminacao || '').trim();
  if (!desc) return null;
  for (const r of REGRAS_B_SERV) {
    if (!r.padroesDesc.some((re) => re.test(desc))) continue;
    if (r.itemLc116Esperado && String(itemLc116 || '') !== r.itemLc116Esperado) {
      return {
        tipo: 'B',
        motivo: r.id,
        frase: `${FRASE_B} (${r.rotulo})`,
        regra: r.id,
        itemLc116Sugerido: r.itemLc116Esperado,
      };
    }
  }
  return null;
}

function tipagemC_mercadoria({ ncm, cfop, cnaesEmpresa }) {
  const familia = cfopTabela.anexoPorCfop(cfop);
  if (cfopTabela.isCfopNaoReceita(cfop)) {
    return { status: 'cfop_nao_receita', tipagem: null };
  }
  if (!familia) {
    return {
      status: 'cfop_sem_familia',
      tipagem: { tipo: 'A', motivo: 'cfop_sem_familia', frase: 'CFOP sem natureza de receita mapeada.' },
    };
  }
  const entrada = maps.entradaPorNcm(ncm, { familia });
  let inter = maps.intersecaoNcm(cnaesEmpresa, entrada);
  if (entrada?.exclui_cnaes_prefixos?.length) {
    inter = inter.filter((c) => !maps.cnaesCasaPrefixo(c, entrada.exclui_cnaes_prefixos));
  }
  if (!entrada) {
    // Sem regra no mapa: se empresa tem CNAE comércio/indústria amplo, não marca C
    return { status: 'sem_regra', tipagem: null, cnaesMapa: [], cnaesCandidatos: [] };
  }
  if (!inter.length) {
    return {
      status: 'sem_match',
      tipagem: { tipo: 'C', motivo: 'ncm_sem_cnae_no_cnpj', frase: FRASE_C_NCM },
      cnaesMapa: entrada.cnaes || [],
      cnaesCandidatos: [],
      entradaId: entrada.id,
    };
  }
  return {
    status: 'ok',
    tipagem: null,
    cnaesMapa: entrada.cnaes || [],
    cnaesCandidatos: inter,
    cnaeResolvido: inter[0],
    entradaId: entrada.id,
  };
}

/** Formata CNAE 7 díg como 0000-0/00 (leitura do contador). */
function fmtCnae(c) {
  const d = maps.onlyDigits(c);
  if (d.length !== 7) return d || String(c || '');
  return `${d.slice(0, 4)}-${d[4]}/${d.slice(5)}`;
}

function rotuloCnae(c) {
  const desc = maps.descricaoCnae(c);
  return desc ? `${fmtCnae(c)} — ${desc}` : fmtCnae(c);
}

/**
 * T-AUD-C12 — sub-tipo do achado C: código errado (C1) × CNAE faltando (C2).
 *
 * Regra: a descrição da nota aponta um item da LC 116. Se a empresa TEM CNAE que
 * habilita esse item, o erro está na nota (C1). Se não tem, o erro é o cadastro (C2).
 *
 * @returns {{subtipo:'C1'|'C2', motivo:string, frase:string, acao:string, ...}}
 */
function subtipoC_servico({ discriminacao, norm, cnaesEmpresa, cnaesMapa }) {
  const desc = String(discriminacao || '').trim();
  const itemEmitido = norm?.itemLc116 || null;

  let regra = null;
  if (desc) {
    for (const r of REGRAS_ITEM_POR_DESCRICAO) {
      if (!r.padroes.some((re) => re.test(desc))) continue;
      if (r.exigeTambem && !r.exigeTambem.some((re) => re.test(desc))) continue;
      regra = r;
      break;
    }
  }

  // C1 — a descrição é de OUTRO item, e a empresa tem CNAE para esse outro item.
  if (regra && regra.itemLc116 !== itemEmitido) {
    const cnaesDoSugerido = maps.cnaesDoItemLc116(regra.itemLc116);
    const explica = maps.intersecaoServico(cnaesDoSugerido, cnaesEmpresa);
    if (explica.length) {
      // Preferir CNAE típico da regra (ou 6821802 se a desc for locação/aluguel).
      const tipicoDig = maps.onlyDigits(regra.cnaeTipico || '');
      const querAluguel = /\b(alugu|loca[çc][ãa]o)\b/i.test(desc);
      const preferido = (querAluguel && explica.find((c) => maps.onlyDigits(c).startsWith('6821802')))
        || (tipicoDig && explica.find((c) => maps.onlyDigits(c).startsWith(tipicoDig)))
        || explica[0];
      return {
        subtipo: 'C1',
        motivo: 'codigo_errado_na_nota',
        regra: regra.id,
        itemSugerido: regra.itemLc116,
        cnaeQueExplica: preferido,
        cnaesQueExplicam: explica,
        acao: 'corrigir_codigo_emissao',
        onde: 'prefeitura',
        // Frase curta: mismatch primeiro (emitido → certo). Sem listar todos os CNAEs.
        frase:
          `Trocar o código na emissão: nota saiu LC ${itemEmitido || '—'}, `
          + `mas a descrição é ${regra.rotulo} → item ${regra.itemLc116}. `
          + `CNPJ já tem ${fmtCnae(preferido)}. Não alterar o CNPJ.`,
      };
    }
  }

  // C2 — a atividade descrita é real, mas nenhum CNAE do cartão a habilita.
  const itemAlvo = regra?.itemLc116 || itemEmitido;
  const cnaesFaltando = regra
    ? maps.cnaesDoItemLc116(regra.itemLc116)
    : (cnaesMapa || []);
  const sugerido = regra?.cnaeTipico
    && cnaesFaltando.some((c) => maps.onlyDigits(regra.cnaeTipico).startsWith(maps.onlyDigits(c)))
    ? regra.cnaeTipico
    : null;

  return {
    subtipo: 'C2',
    motivo: 'cnae_faltando_no_cnpj',
    regra: regra?.id || null,
    itemSugerido: itemAlvo,
    cnaesFaltando,
    cnaeSugerido: sugerido,
    acao: 'incluir_cnae',
    onde: 'receita',
    frase:
      `Incluir CNAE no CNPJ: descrição é ${regra ? regra.rotulo : `serviço do item ${itemAlvo || '—'}`}`
      + ` (item ${itemAlvo || '—'}) → falta ${sugerido ? fmtCnae(sugerido) : (cnaesFaltando.slice(0, 2).map(fmtCnae).join(' · ') || 'CNAE compatível')}. `
      + `Resolver na Receita.`,
  };
}

function tipagemC_servico({ codigo_servico, cnaesEmpresa }) {
  if (!codigo_servico) {
    return {
      status: 'sem_codigo',
      tipagem: { tipo: 'A', motivo: 'sem_codigo', frase: FRASE_A_CODIGO },
    };
  }
  const norm = maps.normalizarCodigoServico(codigo_servico);
  if (!norm.cTribNac && !norm.itemLc116) {
    return {
      status: 'sem_match',
      tipagem: { tipo: 'A', motivo: 'codigo_nao_reconhecido', frase: FRASE_A_CODIGO },
      norm,
    };
  }
  let cand = maps.cnaesDoMapaServico(norm);
  let inter = maps.intersecaoServico(cand, cnaesEmpresa);
  if (!inter.length && norm.cTribNac && norm.itemLc116) {
    cand = maps.cnaesDoMapaServico(norm, { amploItem: true });
    inter = maps.intersecaoServico(cand, cnaesEmpresa);
  }
  if (!cand.length) {
    return {
      status: 'sem_regra',
      tipagem: null,
      norm,
      cnaesMapa: [],
      cnaesCandidatos: [],
    };
  }
  if (!inter.length) {
    return {
      status: 'sem_match',
      tipagem: { tipo: 'C', motivo: 'codigo_sem_cnae_no_cnpj', frase: FRASE_C_SERV },
      norm,
      cnaesMapa: cand,
      cnaesCandidatos: [],
    };
  }
  return {
    status: 'ok',
    tipagem: null,
    norm,
    cnaesMapa: cand,
    cnaesCandidatos: inter,
    cnaeResolvido: inter[0],
  };
}

/**
 * Classifica um item de mercadoria → achado A/B/C ou ok.
 * Ordem: A → B → C (primeira tipagem vence).
 */
function classificarItemMercadoria({ cfop, ncm, xProd, valor, cnaesEmpresa, notaId, competencia }) {
  const base = {
    especie: 'mercadoria',
    notaId: notaId || null,
    competencia: competencia || null,
    cfop: cfop ? String(cfop) : null,
    ncm: ncm ? String(ncm) : null,
    xProd: xProd || null,
    valor: Number(valor) || 0,
  };
  const ncmInfo = normalizarNcm(ncm);
  const a = tipagemA_ncm(ncmInfo);
  if (a) return { ...base, status: 'tipado', tipagem: a, ncmNorm: ncmInfo.ncm };

  const b = tipagemB_mercadoria({ xProd, ncm: ncmInfo.ncm });
  if (b) return { ...base, status: 'tipado', tipagem: b, ncmNorm: ncmInfo.ncm };

  const c = tipagemC_mercadoria({ ncm: ncmInfo.ncm, cfop, cnaesEmpresa });
  if (c.tipagem) {
    return {
      ...base,
      status: 'tipado',
      tipagem: c.tipagem,
      ncmNorm: ncmInfo.ncm,
      cnaesMapa: c.cnaesMapa,
      entradaId: c.entradaId,
    };
  }
  return {
    ...base,
    status: c.status || 'ok',
    tipagem: null,
    ncmNorm: ncmInfo.ncm,
    cnaeResolvido: c.cnaeResolvido || null,
    cnaesMapa: c.cnaesMapa,
    entradaId: c.entradaId,
  };
}

function extrairDiscriminacao(row) {
  if (!row || typeof row !== 'object') return '';
  const dp = row.dados_parseados && typeof row.dados_parseados === 'object' ? row.dados_parseados : {};
  const candidatos = [
    row.descricao_servico,
    dp.discriminacao,
    dp.Discriminacao,
    dp.descricaoServico,
    dp.xServ,
    dp.descricao,
  ];
  for (const c of candidatos) {
    if (c == null) continue;
    const s = String(c).replace(/\s+/g, ' ').trim();
    if (s) return s;
  }
  return '';
}

function classificarNotaServico({ codigo_servico, discriminacao, valor, cnaesEmpresa, notaId, competencia }) {
  const base = {
    especie: 'servico',
    notaId: notaId || null,
    competencia: competencia || null,
    codigo_servico: codigo_servico != null ? String(codigo_servico) : null,
    discriminacao: discriminacao || null,
    valor: Number(valor) || 0,
  };
  const c = tipagemC_servico({ codigo_servico, cnaesEmpresa });
  if (c.tipagem?.tipo === 'A') {
    return { ...base, status: 'tipado', tipagem: c.tipagem, norm: c.norm };
  }
  const b = tipagemB_servico({
    discriminacao,
    itemLc116: c.norm?.itemLc116,
  });
  if (b) return { ...base, status: 'tipado', tipagem: b, norm: c.norm };

  if (c.tipagem) {
    // T-AUD-C12 — C não é veredito único: separa "código errado" de "CNAE faltando".
    let tipagem = c.tipagem;
    if (tipagem.tipo === 'C') {
      const sub = subtipoC_servico({
        discriminacao,
        norm: c.norm,
        cnaesEmpresa,
        cnaesMapa: c.cnaesMapa,
      });
      tipagem = { ...tipagem, ...sub, fraseGenerica: tipagem.frase };
    }
    return {
      ...base,
      status: 'tipado',
      tipagem,
      norm: c.norm,
      cnaesMapa: c.cnaesMapa,
    };
  }
  return {
    ...base,
    status: c.status || 'ok',
    tipagem: null,
    norm: c.norm,
    cnaeResolvido: c.cnaeResolvido || null,
    cnaesMapa: c.cnaesMapa,
  };
}

module.exports = {
  FRASE_A_PDV,
  FRASE_A_INEXISTENTE,
  FRASE_A_CODIGO,
  FRASE_B,
  FRASE_C_NCM,
  FRASE_C_SERV,
  normalizarNcm,
  classificarItemMercadoria,
  classificarNotaServico,
  extrairDiscriminacao,
  tipagemA_ncm,
  tipagemB_mercadoria,
  tipagemB_servico,
  tipagemC_mercadoria,
  tipagemC_servico,
  subtipoC_servico,
  REGRAS_ITEM_POR_DESCRICAO,
  withMaps: (adapter, fn) => mapsContext.run(adapter || mapsDefault, fn),
  getMapsModo: () => maps.getMapasModo(),
};
