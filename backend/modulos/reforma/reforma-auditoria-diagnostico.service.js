/**
 * Catálogo + motor de diagnóstico leigo (Auditoria no PDF).
 * Formato: Aconteceu · Porque · O que fazer. Extensível: novo motivo = nova linha.
 * Zero hardcode de CNPJ/empresa.
 */

/** @typedef {{ id: string, eixo: string, aconteceu: string, porque: string, acao: string }} EntradaCatalogo */

/** @type {Record<string, EntradaCatalogo>} */
const CATALOGO = {
  // —— CFOP ——
  cfop_sem_familia: {
    id: 'cfop_sem_familia',
    eixo: 'cfop',
    aconteceu: 'A nota usa CFOP {cfop} que não é venda de mercadoria (nem …102 revenda nem …101 produção).',
    porque: 'Sem natureza de venda na tabela CFOP, o sistema não encaixa a nota em comércio nem em produção.',
    acao: 'Confira o CFOP no XML/emissor. Se for remessa, transferência ou baixa de estoque, não é “falta de CNAE” — a nota pode ficar fora da receita ou com CFOP errado.',
  },
  cfop_servico: {
    id: 'cfop_servico',
    eixo: 'cfop',
    aconteceu: 'A nota de mercadoria veio com CFOP de serviço ({cfop}).',
    porque: 'CFOP de transporte/comunicação/ISSQN não classifica por NCM — a receita de serviço entra pela NFS-e / código de serviço.',
    acao: 'Se a operação é serviço, emita NFS-e (ou use o CFOP/documento certo). Não tente “corrigir NCM” nesta nota.',
  },
  cfop_fora_do_mapa: {
    id: 'cfop_fora_do_mapa',
    eixo: 'cfop',
    aconteceu: 'O CFOP {cfop} não está na tabela de saídas que o sistema conhece.',
    porque: 'Sem mapeamento, não dá para saber se é revenda, produção ou operação fora da receita.',
    acao: 'Confira o CFOP digitado na nota. Se estiver certo e for venda, avise o suporte para incluir o código na tabela — não é problema de NCM nem de CNAE sozinho.',
  },
  outra_saida_nao_especificada: {
    id: 'outra_saida_nao_especificada',
    eixo: 'cfop',
    aconteceu: 'A nota usa CFOP …949 (“outra saída não especificada”) · {cfop}.',
    porque: 'Esse CFOP é residual: a própria nota não diz se é venda, remessa ou outro movimento.',
    acao: 'Troque no emissor por um CFOP específico da operação (venda …101/…102, remessa, etc.). Cadastrar CNAE ou mudar NCM não resolve esse caso.',
  },
  energia_eletrica_sem_familia: {
    id: 'energia_eletrica_sem_familia',
    eixo: 'cfop',
    aconteceu: 'A nota usa CFOP de energia elétrica ({cfop}).',
    porque: 'A tabela CFOP não separa geração (produção) de comercialização (revenda) nesses códigos.',
    acao: 'Confirme com o contador a natureza real (geração × comercialização) e o CNAE do cartão. Não use “corrigir NCM” como solução automática.',
  },
  cfop_producao_sem_cnae_origem: {
    id: 'cfop_producao_sem_cnae_origem',
    eixo: 'cfop',
    aconteceu: 'A nota usa CFOP de produção do estabelecimento ({cfop}){ncmSlot}, mas o CNPJ só tem CNAE de comércio/revenda ({cnaesCartao}).',
    porque: 'CFOP …101 significa “venda da produção própria”. Sem CNAE de indústria, metalurgia, preparo de comida (ou outro que origine o produto), o sistema não encaixa a nota.',
    acao: 'Se a venda é de mercadoria de terceiros (revenda), corrija o CFOP para …102. Se realmente produz, inclua no CNPJ o CNAE da atividade produtora. Não adianta só “corrigir NCM”.',
  },
  cfop_revenda_sem_comercio: {
    id: 'cfop_revenda_sem_comercio',
    eixo: 'cfop',
    aconteceu: 'A nota usa CFOP de revenda ({cfop}){ncmSlot}, mas o CNPJ não tem CNAE de comércio ({cnaesCartao}).',
    porque: 'CFOP …102 é venda de mercadoria de terceiros. Sem CNAE varejista/atacadista no cartão, não há casa para a receita de revenda.',
    acao: 'Inclua o CNAE de comércio no CNPJ ou confira se o CFOP deveria ser …101 (produção própria). O NCM sozinho não cria a atividade de comércio.',
  },

  // —— NCM ——
  ncm_sujo: {
    id: 'ncm_sujo',
    eixo: 'ncm',
    aconteceu: 'Há item(ns) com NCM inválido ou zerado na nota ({ncm}).',
    porque: 'Sem NCM válido não dá para ligar o produto às atividades do CNPJ.',
    acao: 'Corrija o cadastro do produto no PDV/emissor (NCM com 8 dígitos reais do produto vendido).',
  },
  ncm_invalido_ou_placeholder: {
    id: 'ncm_invalido_ou_placeholder',
    eixo: 'ncm',
    aconteceu: 'Há NCM inválido ou placeholder (ex. 00000000 / 11111111) · {ncm}.',
    porque: 'Placeholder nunca classifica — evita chute silencioso para o CNAE errado.',
    acao: 'Troque o NCM no PDV pelo código fiscal correto do produto. Não é falta de CNAE no cartão.',
  },
  ncm_ausente_multiplos_cnaes: {
    id: 'ncm_ausente_multiplos_cnaes',
    eixo: 'ncm',
    aconteceu: 'Item sem NCM na nota e o CNPJ tem vários CNAEs ({cnaesCartao}).',
    porque: 'Sem NCM o sistema não sabe qual atividade do cartão recebe a receita.',
    acao: 'Preencha o NCM no item da NF-e/NFC-e. Com um único CNAE elegível o sistema até resolve; com vários, o NCM é obrigatório.',
  },
  ncm_sem_cnae_no_cnpj: {
    id: 'ncm_sem_cnae_no_cnpj',
    eixo: 'ncm',
    aconteceu: 'O NCM {ncm} da nota não combina com as atividades do CNPJ ({cnaesCartao}).',
    porque: 'Em geral o NCM no PDV não é o do produto vendido (descrição × código fiscal). Menos comum: a empresa exerce outra atividade e o CNAE ainda não está no cartão.',
    acao: 'Olhe a descrição do item na nota. Na maioria dos casos, corrija o NCM no PDV para o código fiscal do que foi realmente vendido. Só altere o CNAE do CNPJ se a empresa de fato exerce essa outra atividade — nunca cadastre CNAE só para “passar” na nota.',
  },
  ncm_sem_regra_e_sem_comercio: {
    id: 'ncm_sem_regra_e_sem_comercio',
    eixo: 'ncm',
    aconteceu: 'O NCM {ncm} não encaixa nas atividades do CNPJ ({cnaesCartao}).',
    porque: 'O código fiscal do item e o cartão da empresa não se encontram — quase sempre NCM errado no PDV ou natureza da nota (CFOP) incoerente.',
    acao: 'Confira o NCM no PDV (código do produto real) e o CFOP. Se for revenda de terceiros, o CNPJ precisa de CNAE de comércio; se for produção própria, CNAE de origem e CFOP …101 coerentes.',
  },

  // —— CNAE / fator ——
  sem_match: {
    id: 'sem_match',
    eixo: 'cnae',
    aconteceu: 'A nota não encontrou CNAE do CNPJ compatível com o código/NCM informado.',
    porque: 'Falta cruzamento entre o que a nota diz e as atividades cadastradas no cartão.',
    acao: 'Confira código de serviço ou NCM na nota e os CNAEs do CNPJ. Corrija o que estiver errado — um dos dois lados precisa casar.',
  },
  sem_cnae_familia: {
    id: 'sem_cnae_familia',
    eixo: 'cnae',
    aconteceu: 'O CNPJ não tem CNAE da natureza da nota ({natureza}).',
    porque: 'A nota pede uma família (revenda, produção ou serviço) que o cartão não cobre.',
    acao: 'Cadastre a atividade correta no CNPJ ou ajuste CFOP/código da nota para a natureza real. Não use só “corrigir NCM” se o eixo for CFOP.',
  },
  ambiguidade_fator: {
    id: 'ambiguidade_fator',
    eixo: 'cnae',
    aconteceu: 'Vários CNAEs do CNPJ casam com a nota, mas com redutores (fatores) diferentes ({cnaesCartao}).',
    porque: 'O sistema não inventa qual atividade é a da nota quando o impacto no imposto muda.',
    acao: 'Confirme qual CNAE é o da operação (e se o principal do cartão está certo) ou separe a emissão por atividade no emissor.',
  },
  multiplos_cnaes_familia: {
    id: 'multiplos_cnaes_familia',
    eixo: 'cnae',
    aconteceu: 'Há vários CNAEs na mesma natureza e o NCM/código não desambiguou ({cnaesCartao}).',
    porque: 'Com mais de uma casa possível, falta sinal na nota para escolher a atividade.',
    acao: 'Preencha NCM/código com precisão ou deixe claro no cadastro qual CNAE recebe esse tipo de venda.',
  },

  // —— Serviço NFS-e ——
  sem_codigo: {
    id: 'sem_codigo',
    eixo: 'servico',
    aconteceu: 'A NFS-e está sem código de serviço (LC 116 / municipal).',
    porque: 'Sem código de serviço não dá para ligar a nota às atividades do CNPJ nem aplicar o redutor certo.',
    acao: 'Preencha o código de serviço no emissor da NFS-e e reimporte a nota. Não é problema de NCM.',
  },
  // alias legado / genérico serviço já coberto por sem_match
  fallback_sem_ncm: {
    id: 'fallback_sem_ncm',
    eixo: 'ncm',
    aconteceu: 'Item sem NCM; o sistema usou o único CNAE elegível do CNPJ como proxy.',
    porque: 'Havia só uma atividade possível — classificação com confiança baixa.',
    acao: 'Ainda assim preencha o NCM no PDV para a classificação ficar firme e auditável.',
  },
};

const IDS_OBRIGATORIOS = [
  'cfop_sem_familia',
  'cfop_servico',
  'cfop_fora_do_mapa',
  'outra_saida_nao_especificada',
  'energia_eletrica_sem_familia',
  'cfop_producao_sem_cnae_origem',
  'cfop_revenda_sem_comercio',
  'ncm_sujo',
  'ncm_invalido_ou_placeholder',
  'ncm_ausente_multiplos_cnaes',
  'ncm_sem_cnae_no_cnpj',
  'ncm_sem_regra_e_sem_comercio',
  'sem_match',
  'sem_cnae_familia',
  'ambiguidade_fator',
  'multiplos_cnaes_familia',
  'sem_codigo',
];

function onlyDigits(s) {
  return String(s == null ? '' : s).replace(/\D/g, '');
}

function preencherSlots(tpl, slots) {
  let out = String(tpl || '');
  for (const [k, v] of Object.entries(slots || {})) {
    out = out.split(`{${k}}`).join(v == null || v === '' ? '—' : String(v));
  }
  // limpa slots opcionais não usados
  out = out.replace(/\{[a-zA-Z0-9_]+\}/g, '—');
  return out.replace(/\s{2,}/g, ' ').trim();
}

function naturezaLabel(familia, tipo) {
  if (tipo === 'servico') return 'serviço (NFS-e)';
  if (familia === 'II') return 'produção (CFOP …101)';
  if (familia === 'I') return 'revenda (CFOP …102)';
  return familia ? String(familia) : 'não definida';
}

/**
 * Monta slots a partir da linha agregada + contexto da empresa.
 * @param {{
 *   motivos?: string[],
 *   familia?: string|null,
 *   topItens?: object[],
 *   mapaAuditoria?: object[],
 *   cnaesEmpresa?: string[],
 *   tipo?: 'mercadoria'|'servico',
 * }} p
 */
function montarSlots(p = {}) {
  const top = Array.isArray(p.topItens) ? p.topItens : [];
  const mapas = Array.isArray(p.mapaAuditoria) ? p.mapaAuditoria : [];
  const cfops = [...new Set(top.flatMap((t) => (Array.isArray(t.cfops) ? t.cfops : [])).filter(Boolean))];
  const ncms = [...new Set(top.map((t) => t.ncm).filter(Boolean))].slice(0, 4);
  const cnaesCartao = (p.cnaesEmpresa || []).map(onlyDigits).filter(Boolean).slice(0, 6);
  const cnaesMapaSet = new Set();
  for (const m of mapas) {
    for (const c of m.cnaesMapa || []) cnaesMapaSet.add(String(c));
  }
  const cnaesMapa = [...cnaesMapaSet].slice(0, 8);
  const temMapa = mapas.some((m) => (m.cnaesMapa || []).length > 0);
  const ncmSlot = ncms.length ? ` · NCM ${ncms.join('/')}` : '';

  return {
    cfop: cfops.length ? cfops.slice(0, 3).join('/') : '—',
    ncm: ncms.length ? ncms.join('/') : '—',
    ncmSlot,
    cnaesCartao: cnaesCartao.length ? cnaesCartao.join(', ') : 'nenhum CNAE no cartão',
    cnaesMapa: cnaesMapa.length ? cnaesMapa.join(', ') : '—',
    natureza: naturezaLabel(p.familia, p.tipo),
    temMapa,
  };
}

/**
 * Escolhe o id do catálogo a partir dos motivos técnicos já emitidos pelo motor.
 * NÃO altera classificação — só escolhe o texto leigo.
 * Pode refinar sem_match/ncm_* → eixo CFOP×natureza quando o cartão não tem CNAE da família.
 *
 * @param {string[]} motivos
 * @param {{ familia?: string|null, tipo?: string, cnaesEmpresa?: string[], temMapa?: boolean }} [ctx]
 */
function escolherIdMotivo(motivos, ctx = {}) {
  const list = (motivos || []).map(String).filter(Boolean);
  const prio = [
    'cfop_servico',
    'outra_saida_nao_especificada',
    'energia_eletrica_sem_familia',
    'cfop_fora_do_mapa',
    'cfop_sem_familia',
    'cfop_producao_sem_cnae_origem',
    'cfop_revenda_sem_comercio',
    'ncm_invalido_ou_placeholder',
    'ncm_ausente_multiplos_cnaes',
    'ncm_sujo',
    'ncm_sem_cnae_no_cnpj',
    'ncm_sem_regra_e_sem_comercio',
    'sem_codigo',
    'ambiguidade_fator',
    'multiplos_cnaes_familia',
    'sem_cnae_familia',
    'sem_match',
  ];
  let id = null;
  for (const cand of prio) {
    if (list.includes(cand)) { id = cand; break; }
  }
  if (!id) id = list[0] || 'sem_match';

  // Refino leigo (só texto): cartão sem CNAE da natureza do CFOP → não culpar NCM
  const genericosNcmOuMatch = new Set([
    'sem_match', 'sem_cnae_familia', 'ncm_sem_cnae_no_cnpj', 'ncm_sem_regra_e_sem_comercio',
  ]);
  if (ctx.tipo !== 'servico' && genericosNcmOuMatch.has(id)) {
    const fam = ctx.familia;
    const cnaes = ctx.cnaesEmpresa || [];
    if (fam === 'II' || fam === 'I') {
      let elegiveis = [];
      try {
        // leitura do helper existente — não muda classificação
        const reformaNcm = require('./reforma-ncm.service');
        elegiveis = reformaNcm.cnaesElegiveisFamilia(cnaes, fam) || [];
      } catch (_) {
        elegiveis = [];
      }
      if (!elegiveis.length && cnaes.length) {
        return fam === 'II' ? 'cfop_producao_sem_cnae_origem' : 'cfop_revenda_sem_comercio';
      }
    }
 // Tem mapa NCM com lista → texto de NCM×CNPJ
    if (ctx.temMapa && (id === 'sem_match' || id === 'ncm_sem_cnae_no_cnpj')) {
      return 'ncm_sem_cnae_no_cnpj';
    }
  }
  return id;
}

/**
 * @returns {{
 *   id: string,
 *   eixo: string,
 *   aconteceu: string,
 *   porque: string,
 *   acao: string,
 *   mostrarMapa: boolean,
 *   slots: object,
 * }}
 */
function montarDiagnosticoLinha(p = {}) {
  const slots = montarSlots(p);
  const id = escolherIdMotivo(p.motivosNaoResolvido || p.motivos, {
    familia: p.familia,
    tipo: p.tipo,
    cnaesEmpresa: p.cnaesEmpresa,
    temMapa: slots.temMapa,
  });
  const entrada = CATALOGO[id] || CATALOGO.sem_match;
  const eixo = entrada.eixo || 'cnae';
  // Cliente não vê lista interna NCM→CNAE (expõe motor; sugere CNAE errado em PDV sujo).
  const mostrarMapa = false;

  return {
    id: entrada.id,
    eixo,
    aconteceu: preencherSlots(entrada.aconteceu, slots),
    porque: preencherSlots(entrada.porque, slots),
    acao: preencherSlots(entrada.acao, slots),
    mostrarMapa,
    slots,
  };
}

function listarIdsCatalogo() {
  return Object.keys(CATALOGO);
}

function entradaCatalogo(id) {
  return CATALOGO[id] || null;
}

function catalogoCompleto() {
  return { ...CATALOGO };
}

/** Rótulo do bucket no PDF. */
const ROTULO_ITENS_REVISAR = 'Itens para revisar na emissão';

/**
 * Frases fixas A/B/C. Sem mapa, sem sugerir CNAE interno.
 * Prioridade se misturar: A > C > B.
 * Comércio (NF-e/NFC-e/SAT) = NCM/PDV/CFOP · Serviço (NFS-e) = código LC 116 (nunca “PDV”).
 */
const FRASES_AUDITORIA_PDF = {
  A: 'NCM inválido ou zerado no PDV. Cadastre o NCM real do produto e reimporte. Não é falta de CNAE.',
  B: 'NCM da nota não combina com a atividade do CNPJ — na prática costuma ser NCM errado no PDV. Confira descrição × código no caixa. Só mude CNAE se a empresa realmente exercer outra atividade.',
  C: 'CFOP indica produção/revenda sem CNAE coerente no cartão. Ajuste CFOP (…102 se for revenda) ou CNAE, conforme a operação real.',
};

/** Mesmas famílias A/B/C, texto só para NFS-e (sem NCM/PDV). */
const FRASES_AUDITORIA_PDF_SERVICO = {
  A: 'NFS-e sem código de serviço (LC 116) ou código inválido. Preencha o item no emissor e reimporte. Não é problema de NCM.',
  B: 'Código de serviço da NFS-e não combina com a atividade do CNPJ. Confira descrição × item LC 116 no emissor. Só mude CNAE se a empresa realmente exercer outra atividade.',
  C: 'A natureza do serviço na nota não encontra CNAE coerente no cartão. Ajuste o código de serviço no emissor ou o CNAE, conforme a operação real.',
};

const IDS_FAMILIA_A = new Set(['ncm_sujo', 'ncm_invalido_ou_placeholder']);
const IDS_FAMILIA_A_SERVICO = new Set(['sem_codigo']);
const IDS_FAMILIA_C = new Set(['cfop_producao_sem_cnae_origem', 'cfop_revenda_sem_comercio']);

/** NCM placeholder / inválido típico de PDV (00000000, 11111111, 98…). */
function ncmEhSujoPdf(ncm) {
  const d = onlyDigits(ncm);
  if (!d) return false;
  if (d === '00000000' || /^1+$/.test(d)) return true;
  if (d === '98' || d === '00000098' || /^9+$/.test(d)) return true;
  return false;
}

/**
 * Escolhe família A/B/C a partir dos motivos já tipados (+ refino CFOP de escolherIdMotivo).
 * Só seletor de frase — NÃO monta Aconteceu/Porque/mapa.
 * @returns {'A'|'B'|'C'}
 */
function escolherFamiliaFrase(p = {}) {
  const tipo = p.tipo === 'servico' ? 'servico' : 'mercadoria';
  const motivos = (p.motivosNaoResolvido || p.motivos || []).map(String).filter(Boolean);
  const top = Array.isArray(p.topItens) ? p.topItens : [];
  const slots = montarSlots(p);
  const idRefinado = escolherIdMotivo(motivos, {
    familia: p.familia,
    tipo,
    cnaesEmpresa: p.cnaesEmpresa,
    temMapa: slots.temMapa,
  });
  const ids = new Set([...motivos, idRefinado]);

  if (tipo === 'servico') {
    // NFS-e: não usa NCM/PDV nem CFOP de mercadoria.
    if ([...ids].some((x) => IDS_FAMILIA_A_SERVICO.has(x))) return 'A';
    return 'B';
  }

  const temA = [...ids].some((x) => IDS_FAMILIA_A.has(x))
    || top.some((t) => ncmEhSujoPdf(t.ncm));
  if (temA) return 'A';

  const temC = [...ids].some((x) => IDS_FAMILIA_C.has(x));
  if (temC) return 'C';

  return 'B';
}

/**
 * @returns {{ familia: 'A'|'B'|'C', rotulo: string, frase: string, tipo: 'mercadoria'|'servico' }}
 */
function fraseFixaAuditoria(p = {}) {
  const tipo = p.tipo === 'servico' ? 'servico' : 'mercadoria';
  const familia = escolherFamiliaFrase({ ...p, tipo });
  const frases = tipo === 'servico' ? FRASES_AUDITORIA_PDF_SERVICO : FRASES_AUDITORIA_PDF;
  return {
    familia,
    rotulo: ROTULO_ITENS_REVISAR,
    frase: frases[familia],
    tipo,
  };
}

module.exports = {
  CATALOGO,
  IDS_OBRIGATORIOS,
  montarDiagnosticoLinha,
  escolherIdMotivo,
  montarSlots,
  preencherSlots,
  listarIdsCatalogo,
  entradaCatalogo,
  catalogoCompleto,
  ROTULO_ITENS_REVISAR,
  FRASES_AUDITORIA_PDF,
  FRASES_AUDITORIA_PDF_SERVICO,
  ncmEhSujoPdf,
  escolherFamiliaFrase,
  fraseFixaAuditoria,
};
