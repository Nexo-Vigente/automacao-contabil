/**
 * RICMS/SP Anexo I — isenções (CST 40 / CSOSN 400) com amparo objetivo.
 *
 * Fontes:
 * - Art. 36 hortifrutigranjeiros (estado natural, exceto industrialização)
 *   https://legislacao.fazenda.sp.gov.br/Paginas/an1art036.aspx
 *   cBenef SP010360
 * - Art. 103 leite cru/pasteurizado/reidratado — SP011030
 * - Art. 123 farinha de mandioca (op. interna) — SP011230
 * - Art. 135 farinha de trigo + derivados (só Simples) — SP011350
 * - Art. 140 maçã e pêra (operações internas) — SP011400
 * - Art. 168 arroz — SP011680 · Art. 169 feijão — SP011690
 * - Art. 16 cadeiras de rodas / próteses / órteses (NCM taxativos) — SP010160
 * - Art. 173 AME (NCM taxativos) — SP011730
 * - Art. 179 Trikafta (NCM + princípio ativo) — SP011790
 *
 * Não automáticos (exigem destinatário/condição): art. 101 (ave viva→abatedouro),
 * art. 104 (horti→indústria), art. 137 (óleo usado→insumo), art. 176, etc.
 */

const FONTE = 'ricms_sp_anexo_i';
const URL_INDICE =
  'https://legislacao.fazenda.sp.gov.br/Paginas/ind_art_an1.aspx';

/** Nomes do art. 36 (incisos I–XII + variantes comuns), normalizados sem acento. */
const HORTI_NOMES = [
  'abobora', 'abobrinha', 'acelga', 'agriao', 'aipim', 'aipo', 'alcachofra',
  'alecrim', 'alface', 'alfavaca', 'alfazema', 'almeirao', 'aneto', 'anis',
  'araruta', 'arruda', 'azedim', 'bardana', 'batata', 'batata doce', 'berinjela',
  'bertalha', 'beterraba', 'brocolos', 'brocolis', 'brotos', 'camomila', 'cara',
  'cardo', 'catalonha', 'cebola', 'cebolinha', 'cenoura', 'chicoria', 'chuchu',
  'coentro', 'cogumelo', 'cominho', 'couve', 'couve flor', 'endivia',
  'erva cidreira', 'erva doce', 'ervilha', 'escarola', 'espargo', 'espinafre',
  'funcho', 'gengibre', 'hortela', 'inhame', 'jilo', 'losna', 'macaxeira',
  'mandioca', 'manjericao', 'manjerona', 'maxixe', 'milho verde', 'moranga',
  'mostarda', 'nabo', 'palmito', 'pepino', 'pimenta', 'pimentao', 'quiabo',
  'rabanete', 'repolho', 'rucula', 'ruibarbo', 'salsa', 'salsao', 'segurelha',
  'taioba', 'tomate', 'tomilho', 'vagem',
  // frutas frescas (inciso V) — genérico “fruta” só com NCM 08 + sem exclusão
  'banana', 'laranja', 'limao', 'mamao', 'manga', 'melancia', 'melao', 'uva',
  'abacaxi', 'abacate', 'goiaba', 'maracuja', 'morango', 'kiwi', 'caqui',
  'figo', 'ameixa', 'pessego', 'nectarina', 'cereja', 'framboesa', 'mirtilo',
];

/** Exclusões do inciso V (não entram como “fruta fresca” genérica no art. 36). */
const HORTI_EXC_FRUTA = ['amendoa', 'avela', 'castanha', 'noz', 'nozes', 'pera', 'maca', 'maça'];

const INDUSTRIALIZADO = [
  'industrializ', 'processad', 'conserva', 'em calda', 'geleia', 'doce de',
  'cristaliz', 'desidrat', 'farinha', 'polpa', 'suco', 'néctar', 'nectar',
  'molho', 'ketchup', 'extrato', 'passata', 'chips', 'fritura', 'assado',
  'cozido', 'enlatad', 'congelado pronto',
];

function norm(s) {
  return String(s || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function ncmDig(ncm) {
  return String(ncm || '').replace(/\D/g, '').slice(0, 8);
}

function temIndustrializacao(descN) {
  return INDUSTRIALIZADO.some((t) => descN.includes(t));
}

function casaNome(descN, nome) {
  const n = norm(nome);
  if (!n) return false;
  if (n.includes(' ')) return descN.includes(n);
  return new RegExp(`(?:^|\\s)${n}(?:s)?(?:\\s|$)`).test(descN);
}

function resolverArt36(ncm, descricao) {
  const codigo = ncmDig(ncm);
  const cap = codigo.slice(0, 2);
  const descN = norm(descricao);
  if (!codigo || codigo.length !== 8) return null;
  if (temIndustrializacao(descN)) return null;

  // Capítulos típicos de hortifruti in natura (07 vegetais · 08 frutas)
  if (cap !== '07' && cap !== '08') return null;

  // Exclusões do inciso V quando a descrição é só a fruta excluída
  if (HORTI_EXC_FRUTA.some((x) => casaNome(descN, x))) return null;

  const hit = HORTI_NOMES.find((nome) => casaNome(descN, nome));
  if (!hit && !(cap === '07' || cap === '08')) return null;
  // Sem nome na lista: só aceita se for capítulo 07 (hortaliça) — frutas
  // genéricas sem nome listado não chutamos (inciso V é aberto mas com exclusões).
  if (!hit && cap === '08') return null;
  if (!hit && cap === '07') {
    // hortaliça genérica cap. 07 em estado natural — lista do art. 36 é exemplificativa
    // por nome; sem casar nome, não atribuímos (evita falso positivo).
    return null;
  }

  return {
    cstIcms: '40',
    csosn: '400',
    cBenef: 'SP010360',
    artigo: '36',
    alerta:
      `${FONTE}_art36 cBenef=SP010360 (hortifruti estado natural; `
      + 'não aplica se destinado à industrialização)',
  };
}

function resolverArt140(ncm, descricao) {
  const codigo = ncmDig(ncm);
  const descN = norm(descricao);
  if (!codigo.startsWith('0808')) return null;
  if (!casaNome(descN, 'maca') && !casaNome(descN, 'pera') && !casaNome(descN, 'maça')) {
    return null;
  }
  if (temIndustrializacao(descN)) return null;
  return {
    cstIcms: '40',
    csosn: '400',
    cBenef: 'SP011400',
    artigo: '140',
    alerta: `${FONTE}_art140 cBenef=SP011400 (maçã/pêra — operações internas)`,
  };
}

function resolverArt168(ncm, descricao) {
  const codigo = ncmDig(ncm);
  const descN = norm(descricao);
  if (!codigo.startsWith('1006')) return null;
  if (!casaNome(descN, 'arroz')) return null;
  if (temIndustrializacao(descN) && !descN.includes('arroz')) return null;
  return {
    cstIcms: '40',
    csosn: '400',
    cBenef: 'SP011680',
    artigo: '168',
    alerta: `${FONTE}_art168 cBenef=SP011680 (arroz)`,
  };
}

function resolverArt169(ncm, descricao) {
  const codigo = ncmDig(ncm);
  const descN = norm(descricao);
  // Feijão seco — posição 0713
  if (!codigo.startsWith('0713')) return null;
  if (!casaNome(descN, 'feijao')) return null;
  return {
    cstIcms: '40',
    csosn: '400',
    cBenef: 'SP011690',
    artigo: '169',
    alerta: `${FONTE}_art169 cBenef=SP011690 (feijão)`,
  };
}

/** NCM taxativos art. 16 (só dígitos; match exato ou prefixo conforme o código). */
const ART16_NCMS = [
  '87131000', '87139000', '87142000',
  '90213110', '90213120', '90213190',
  '90211010', '90211020', '90211091', '90211099',
  '90213991', '90213999',
  '90214000', '90219092', '90219019',
  '76152000',
];

function ncmCasaLista(codigo, lista) {
  return lista.some((lei) => {
    if (lei.length === 8) return codigo === lei;
    return codigo.startsWith(lei);
  });
}

/**
 * Art. 16 — cadeiras de rodas, próteses, órteses e afins (NCM taxativos).
 * DN CAT 04/07: 9021.10.10 / 9021.10.20 excluem uso odontológico.
 * Fonte: https://legislacao.fazenda.sp.gov.br/Paginas/an1art016.aspx
 */
function resolverArt16(ncm, descricao) {
  const codigo = ncmDig(ncm);
  const descN = norm(descricao);
  if (!ncmCasaLista(codigo, ART16_NCMS)) return null;
  if ((codigo === '90211010' || codigo === '90211020') && descN.includes('odontolog')) {
    return null;
  }
  return {
    cstIcms: '40',
    csosn: '400',
    cBenef: 'SP010160',
    artigo: '16',
    alerta: `${FONTE}_art16 cBenef=SP010160 (cadeira de rodas/prótese/órtese — NCM taxativo)`,
  };
}

function resolverArt173(ncm, descricao) {
  const codigo = ncmDig(ncm);
  const descN = norm(descricao);
  // NCM taxativos do art. 173 (redação vigente)
  const mapa = {
    30049079: 'spinraza|nusinersen',
    30029092: 'zolgensma|onasemnogene',
  };
  const chave = Object.keys(mapa).find((k) => k === codigo);
  if (!chave) return null;
  // Exige indício do medicamento (NCM 3004.90.79/3002.90.92 também abrigam outros)
  if (!mapa[chave].split('|').some((t) => descN.includes(t))) return null;
  return {
    cstIcms: '40',
    csosn: '400',
    cBenef: 'SP011730',
    artigo: '173',
    alerta: `${FONTE}_art173 cBenef=SP011730 (AME — medicamento taxativo)`,
  };
}

/**
 * Art. 179 — medicamento Trikafta (NCM 3004.90.69 + princípio ativo).
 * Mesmo padrão do art. 173.
 */
function resolverArt179(ncm, descricao) {
  const codigo = ncmDig(ncm);
  const descN = norm(descricao);
  if (codigo !== '30049069') return null;
  const ativos = ['trikafta', 'elexacaftor', 'tezacaftor', 'ivacaftor'];
  if (!ativos.some((t) => descN.includes(t))) return null;
  return {
    cstIcms: '40',
    csosn: '400',
    cBenef: 'SP011790',
    artigo: '179',
    alerta: `${FONTE}_art179 cBenef=SP011790 (Trikafta — medicamento taxativo)`,
  };
}

function resolverArt103(ncm, descricao) {
  const codigo = ncmDig(ncm);
  const descN = norm(descricao);
  // Leite cru / pasteurizado / reidratado — tipicamente posição 0401
  if (!codigo.startsWith('0401')) return null;
  if (!casaNome(descN, 'leite')) return null;
  // Fora do alcance: compostos, aromatizados sem ser leite, etc.
  if (/\b(po|po |em po|condensad|creme de leite|iogurte|fermentad|shake)\b/.test(descN)) {
    return null;
  }
  return {
    cstIcms: '40',
    csosn: '400',
    cBenef: 'SP011030',
    artigo: '103',
    alerta: `${FONTE}_art103 cBenef=SP011030 (leite cru/pasteurizado/reidratado — saída interna)`,
  };
}

function resolverArt123(ncm, descricao) {
  const codigo = ncmDig(ncm);
  const descN = norm(descricao);
  // Farinha de mandioca — NCM 1106.20 (féculas/farinhas de mandioca)
  if (!codigo.startsWith('110620') && !(codigo.startsWith('1106') && descN.includes('mandioca'))) {
    return null;
  }
  if (!(descN.includes('farinha') && descN.includes('mandioca'))
    && !(descN.includes('farinha') && descN.includes('aipim'))
    && !(descN.includes('farinha') && descN.includes('macaxeira'))) {
    return null;
  }
  // Temperada / outros preparos — DN CAT 03/07 fora do art. 123
  if (descN.includes('temperad')) return null;
  return {
    cstIcms: '40',
    csosn: '400',
    cBenef: 'SP011230',
    artigo: '123',
    alerta:
      `${FONTE}_art123 cBenef=SP011230 (farinha de mandioca — op. interna;`
      + ' isenção parcial art. 8º)',
  };
}

/**
 * Art. 135 — só contribuinte do Simples Nacional; saída interna; NCM taxativos.
 * Fonte: https://legislacao.fazenda.sp.gov.br/Paginas/an1art135.aspx
 */
function resolverArt135(ncm, descricao, regime) {
  const r = String(regime || '').toLowerCase();
  if (r !== 'simples_nacional' && r !== 'mei') return null;
  const codigo = ncmDig(ncm);
  const descN = norm(descricao);

  // I — farinha de trigo (posição 1101)
  if (codigo.startsWith('1101')) {
    if (!descN.includes('farinha') || !descN.includes('trigo')) return null;
    return hit135('I — farinha de trigo 1101');
  }

  // II — mistura pré-preparada panificação ≥95% farinha — 1901.20
  if (codigo.startsWith('190120')) {
    const mistura = /pre\s*mistura|premistura|mistura\s+pre|pre\s*preparad|prepreparad/.test(descN)
      || (descN.includes('mistura') && (descN.includes('panifica') || descN.includes('trigo')));
    if (!mistura) return null;
    return hit135('II — mistura pré-preparada 1901.20');
  }

  // III — massas não cozidas/recheadas — 1902.11 ou 1902.19
  if (codigo.startsWith('190211') || codigo.startsWith('190219')) {
    if (/rechead|cozid|preparad|instantane|\bpronta\b/.test(descN)) return null;
    if (!(descN.includes('massa') || descN.includes('macarrao') || descN.includes('espaguete')
      || descN.includes('nhoque') || descN.includes('talharim') || descN.includes('penne'))) {
      return null;
    }
    return hit135('III — massa alimentícia 1902.11/19');
  }

  // IV — pão francês/de sal — 1905.90 · ≤ 1000 g se peso explícito
  if (codigo.startsWith('190590')) {
    const pao = /pao\s+(frances|de\s+sal|sal)\b|\bfrances\b.*\bpao\b|\bpao\b.*\bfrances\b/.test(descN);
    if (!pao) return null;
    const pesoG = descN.match(/\b(\d+)\s*(g|gr|gramas?)\b/);
    const pesoKg = descN.match(/\b(\d+(?:[.,]\d+)?)\s*kg\b/);
    if (pesoG && Number(pesoG[1]) > 1000) return null;
    if (pesoKg && Number(String(pesoKg[1]).replace(',', '.')) > 1) return null;
    return hit135('IV — pão francês/sal 1905.90');
  }

  // V — cream cracker / água e sal / maisena / maria — 1905.31
  if (codigo.startsWith('190531')) {
    if (/\b(rechead|cobert|amanteig|cacau|chocolate)\b/.test(descN)) return null;
    const tipo = /cream\s*cracker|agua\s*e\s*sal|maisena|\bmaria\b|biscoito|bolacha/.test(descN);
    if (!tipo) return null;
    return hit135('V — biscoito popular 1905.31');
  }

  return null;
}

function hit135(detalhe) {
  return {
    cstIcms: '40',
    csosn: '400',
    cBenef: 'SP011350',
    artigo: '135',
    alerta: `${FONTE}_art135 cBenef=SP011350 (Simples — ${detalhe})`,
  };
}

/**
 * @returns {null|{ cstIcms: string, csosn: string, cBenef: string, artigo: string, alerta: string }}
 */
function resolverAnexoI({ ncm, descricao, uf, regime }) {
  if (String(uf || '').toUpperCase() !== 'SP') return null;
  return (
    resolverArt179(ncm, descricao)
    || resolverArt173(ncm, descricao)
    || resolverArt16(ncm, descricao)
    || resolverArt135(ncm, descricao, regime)
    || resolverArt123(ncm, descricao)
    || resolverArt103(ncm, descricao)
    || resolverArt140(ncm, descricao)
    || resolverArt168(ncm, descricao)
    || resolverArt169(ncm, descricao)
    || resolverArt36(ncm, descricao)
  );
}

module.exports = {
  FONTE,
  URL_INDICE,
  HORTI_NOMES,
  resolverAnexoI,
  resolverArt16,
  resolverArt36,
  resolverArt103,
  resolverArt123,
  resolverArt135,
  resolverArt140,
  resolverArt168,
  resolverArt169,
  resolverArt173,
  resolverArt179,
};
