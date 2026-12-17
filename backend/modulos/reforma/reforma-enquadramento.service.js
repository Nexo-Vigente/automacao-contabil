/**
 * Enquadramento da Reforma (LC 214/2025) por empresa.
 *
 * Desfechos (obrigatório distinguir):
 *   - enquadrado_com_redutor — regime com redução/zero/isenção/específico simulável
 *   - enquadrado_sem_redutor — atividade no catálogo sem redutor (alíquota cheia = conclusão positiva)
 *   - nao_mapeado — fora do catálogo → PDF bloqueado (nunca fallback 26,5%)
 *   - regime_especifico_nao_simulavel — regime próprio (financeiro, imóveis…) → PDF com aviso, sem número falso
 *
 * Efeitos de crédito (campo próprio — arts. 47§10 / 49 / 51 / 52):
 *   - reducao | aliquota_zero | isencao | padrao
 *
 * @module modulos/reforma/reforma-enquadramento
 */
const path = require('path');
const fs = require('fs');

const DATA = path.join(__dirname, '..', '..', 'data', 'reforma_tributaria', 'catalogo_enquadramento.json');
let _cat = null;
function catalogo() {
  if (!_cat) _cat = JSON.parse(fs.readFileSync(DATA, 'utf8'));
  return _cat;
}

/** Comércio (CNAE 45–47): nunca inferir saúde/educação só pela descrição. */
function cnaeEhComercio(digitos) {
  const d = onlyDigits(digitos);
  return d.startsWith('45') || d.startsWith('46') || d.startsWith('47');
}

/**
 * Texto sugere serviço de saúde humana (Anexo III) — não comércio de artigos médicos.
 * @param {string} textoNorm
 * @param {string} [cnaeDig]
 */
function textoIndicaSaudeHumana(textoNorm, cnaeDig) {
  const t = String(textoNorm || '');
  if (!t) return false;
  if (cnaeDig && cnaeEhComercio(cnaeDig)) return false;
  if (t.includes('veterinar') || t.includes('zootecn')) return false;
  // “artigos/produtos médicos”, varejo — não é prestação de saúde
  if (/artigos?\s+medic|produtos?\s+medic|comercio.*medic|varejista.*medic|medicamentos?\s+e\s+ortoped|ortopedicos/.test(t)
    && /comercio|varejista|artigos?|produtos?/.test(t)) {
    return false;
  }
  const saudeFrases = [
    'atividade medica', 'clinica medica', ' hospital', 'hospital ', 'odontolog',
    'enfermagem', 'fisioterap', 'psicolog', 'nutricion', 'farmaceut', 'fonoaudiolog',
    'terapia ocupacional', 'analises clinicas', 'ambulatorial',
  ];
  if (saudeFrases.some((f) => t.includes(f))) return true;
  return /\bmedic[oa]s?\b/.test(t);
}

/** Perfis do motor — LC 214. */
const PERFIS = {
  // —— Regimes específicos já simuláveis (fator) ——
  restaurante_bar: {
    id: 'restaurante_bar',
    nome: 'Bares, restaurantes e lanchonetes',
    artigos: ['273', '274', '275', '276'],
    baseLegal: 'LC 214/2025, arts. 273 a 276',
    fatorAliquota: 0.6,
    creditoAdquirente: false,
    permiteCreditoComprasProprio: true,
    hibridoCompetitivo: false,
    efeitoCredito: 'reducao',
    regimeEspecifico: true,
    simulavel: true,
    desfechoBase: 'enquadrado_com_redutor',
    resumoTecnico:
      'Alimentação preparada no estabelecimento. Alíquotas −40% (art. 275). Adquirente não credita (art. 276).',
    exclusoes: 'Art. 273 §2: alimentação sob contrato a PJ, produtos de terceiros sem preparo, bebidas alcoólicas.',
  },
  hotelaria: {
    id: 'hotelaria',
    nome: 'Hotelaria, parques de diversão e temáticos',
    artigos: ['277', '278', '279', '280', '281', '282', '283'],
    baseLegal: 'LC 214/2025, arts. 277 a 283',
    fatorAliquota: 0.6,
    creditoAdquirente: false,
    permiteCreditoComprasProprio: true,
    hibridoCompetitivo: false,
    efeitoCredito: 'reducao',
    regimeEspecifico: true,
    simulavel: true,
    desfechoBase: 'enquadrado_com_redutor',
    resumoTecnico: 'Hospedagem/parques: −40%. Fornecedor credita compras; adquirente do serviço não credita (art. 283).',
    exclusoes: 'Alimentação no hotel segue bares/restaurantes (art. 280 p.ú.).',
  },

  // —— A) Redutores sobre a referência ——
  profissao_art127: {
    id: 'profissao_art127',
    nome: 'Profissão intelectual (art. 127 — rol taxativo)',
    artigos: ['127'],
    baseLegal: 'LC 214/2025, art. 127 (18 incisos taxativos — redução de 30%)',
    fatorAliquota: 0.7,
 // Único redutor com condição de PJ uniprofissional (art. 127 §1º II).
    condicaoPJUniprofissional: true,
    creditoAdquirente: true,
    permiteCreditoComprasProprio: true,
    hibridoCompetitivo: true,
    efeitoCredito: 'reducao',
    regimeEspecifico: false,
    simulavel: true,
    desfechoBase: 'enquadrado_com_redutor',
    resumoTecnico:
      'Serviço intelectual do rol do art. 127 (−30%). Saúde humana NÃO está neste rol (vai ao art. 130, −60%).',
    exclusoes: 'Médicos, dentistas, psicólogos, nutricionistas, fisioterapeutas, farmacêuticos etc. → art. 130.',
  },
  educacao_art129: {
    id: 'educacao_art129',
    nome: 'Serviços de educação (art. 129)',
    artigos: ['129'],
    baseLegal: 'LC 214/2025, art. 129 + Anexo II (NBS)',
    fatorAliquota: 0.4,
    creditoAdquirente: true,
    permiteCreditoComprasProprio: true,
    hibridoCompetitivo: true,
    efeitoCredito: 'reducao',
    regimeEspecifico: false,
    simulavel: true,
    desfechoBase: 'enquadrado_com_redutor',
    confirmacaoAnexo: 'nbs_anexo_ii',
    resumoTecnico:
      'Educação formal (Anexo II): alíquotas −60%. CNAE 851x–854x sugere; NBS do Anexo II confirma. '
      + 'Cursos livres / treinamento / idiomas / preparatórios (859x) e apoio à educação (8550) NÃO entram.',
    exclusoes:
      'CNAE 8550 (apoio à educação) e 859x (treinamento, cursos livres, idiomas, preparatórios, etc.) → alíquota cheia.',
  },
  saude_art130: {
    id: 'saude_art130',
    nome: 'Serviços de saúde (art. 130)',
    artigos: ['130'],
    baseLegal: 'LC 214/2025, art. 130 + Anexo III (NBS)',
    fatorAliquota: 0.4,
    creditoAdquirente: true,
    permiteCreditoComprasProprio: true,
    hibridoCompetitivo: true,
    efeitoCredito: 'reducao',
    regimeEspecifico: false,
    simulavel: true,
    desfechoBase: 'enquadrado_com_redutor',
    confirmacaoAnexo: 'nbs_anexo_iii',
    resumoTecnico: 'Saúde humana: −60%. Não confundir com art. 127 (−30%).',
    exclusoes: null,
  },
  dispositivos_medicos_art131: {
    id: 'dispositivos_medicos_art131',
    nome: 'Dispositivos médicos (art. 131)',
    artigos: ['131'],
    baseLegal: 'LC 214/2025, art. 131',
    fatorAliquota: 0.4,
    creditoAdquirente: true,
    permiteCreditoComprasProprio: true,
    hibridoCompetitivo: true,
    efeitoCredito: 'reducao',
    regimeEspecifico: false,
    simulavel: true,
    desfechoBase: 'enquadrado_com_redutor',
    confirmacaoAnexo: 'anexo_proprio',
    resumoTecnico: 'Dispositivos médicos: −60%. Confirmar NCM do anexo do art. 131.',
    exclusoes: null,
  },
  dispositivos_acessibilidade_art132: {
    id: 'dispositivos_acessibilidade_art132',
    nome: 'Dispositivos de acessibilidade PcD (art. 132)',
    artigos: ['132'],
    baseLegal: 'LC 214/2025, art. 132',
    fatorAliquota: 0.4,
    creditoAdquirente: true,
    permiteCreditoComprasProprio: true,
    hibridoCompetitivo: true,
    efeitoCredito: 'reducao',
    regimeEspecifico: false,
    simulavel: true,
    desfechoBase: 'enquadrado_com_redutor',
    resumoTecnico: 'Dispositivos de acessibilidade: −60%.',
    exclusoes: null,
  },
  medicamentos_art133: {
    id: 'medicamentos_art133',
    nome: 'Medicamentos (art. 133)',
    artigos: ['133'],
    baseLegal: 'LC 214/2025, art. 133',
    fatorAliquota: 0.4,
    creditoAdquirente: true,
    permiteCreditoComprasProprio: true,
    hibridoCompetitivo: true,
    efeitoCredito: 'reducao',
    regimeEspecifico: false,
    simulavel: true,
    desfechoBase: 'enquadrado_com_redutor',
    confirmacaoAnexo: 'anexo_proprio',
    resumoTecnico: 'Medicamentos: −60%. Confirmar NCM do anexo.',
    exclusoes: null,
  },
  alimentos_art135: {
    id: 'alimentos_art135',
    nome: 'Alimentos para consumo humano (art. 135)',
    artigos: ['135'],
    baseLegal: 'LC 214/2025, art. 135 + Anexo VII (NCM)',
    fatorAliquota: 0.4,
    creditoAdquirente: true,
    permiteCreditoComprasProprio: true,
    hibridoCompetitivo: true,
    efeitoCredito: 'reducao',
    regimeEspecifico: false,
    simulavel: true,
    desfechoBase: 'enquadrado_com_redutor',
    confirmacaoAnexo: 'ncm_anexo_vii',
    resumoTecnico: 'Alimentos: −60%. CNAE de fabricação sugere; NCM do Anexo VII confirma.',
    exclusoes: null,
  },
  higiene_art136: {
    id: 'higiene_art136',
    nome: 'Higiene pessoal e limpeza (art. 136)',
    artigos: ['136'],
    baseLegal: 'LC 214/2025, art. 136',
    fatorAliquota: 0.4,
    creditoAdquirente: true,
    permiteCreditoComprasProprio: true,
    hibridoCompetitivo: true,
    efeitoCredito: 'reducao',
    regimeEspecifico: false,
    simulavel: true,
    desfechoBase: 'enquadrado_com_redutor',
    resumoTecnico: 'Higiene/limpeza: −60%. Confirmar NCM do anexo.',
    exclusoes: null,
  },
  produtos_agropecuarios_art137: {
    id: 'produtos_agropecuarios_art137',
    nome: 'Produtos agropecuários in natura (art. 137)',
    artigos: ['137'],
    baseLegal: 'LC 214/2025, art. 137',
    fatorAliquota: 0.4,
    creditoAdquirente: true,
    permiteCreditoComprasProprio: true,
    hibridoCompetitivo: true,
    efeitoCredito: 'reducao',
    regimeEspecifico: false,
    simulavel: true,
    desfechoBase: 'enquadrado_com_redutor',
    resumoTecnico: 'Agropecuário in natura: −60%.',
    exclusoes: null,
  },
  insumos_agropecuarios_art138: {
    id: 'insumos_agropecuarios_art138',
    nome: 'Insumos agropecuários e aquícolas (art. 138)',
    artigos: ['138'],
    baseLegal: 'LC 214/2025, art. 138',
    fatorAliquota: 0.4,
    creditoAdquirente: true,
    permiteCreditoComprasProprio: true,
    hibridoCompetitivo: true,
    efeitoCredito: 'reducao',
    regimeEspecifico: false,
    simulavel: true,
    desfechoBase: 'enquadrado_com_redutor',
    resumoTecnico: 'Insumos agropecuários/aquícolas: −60%.',
    exclusoes: null,
  },
  producoes_artisticas_art139: {
    id: 'producoes_artisticas_art139',
    nome: 'Produções artísticas, culturais, jornalísticas e audiovisuais (art. 139)',
    artigos: ['139'],
    baseLegal: 'LC 214/2025, art. 139',
    fatorAliquota: 0.4,
    creditoAdquirente: true,
    permiteCreditoComprasProprio: true,
    hibridoCompetitivo: true,
    efeitoCredito: 'reducao',
    regimeEspecifico: false,
    simulavel: true,
    desfechoBase: 'enquadrado_com_redutor',
    resumoTecnico: 'Cultura/jornalismo/audiovisual: −60%.',
    exclusoes: null,
  },
  comunicacao_institucional_art140: {
    id: 'comunicacao_institucional_art140',
    nome: 'Comunicação institucional (art. 140)',
    artigos: ['140'],
    baseLegal: 'LC 214/2025, art. 140',
    fatorAliquota: 0.4,
    creditoAdquirente: true,
    permiteCreditoComprasProprio: true,
    hibridoCompetitivo: true,
    efeitoCredito: 'reducao',
    regimeEspecifico: false,
    simulavel: true,
    desfechoBase: 'enquadrado_com_redutor',
    resumoTecnico: 'Comunicação institucional / publicidade: −60%.',
    exclusoes: null,
  },
  atividades_desportivas_art141: {
    id: 'atividades_desportivas_art141',
    nome: 'Atividades desportivas (art. 141)',
    artigos: ['141'],
    baseLegal: 'LC 214/2025, art. 141',
    fatorAliquota: 0.4,
    creditoAdquirente: true,
    permiteCreditoComprasProprio: true,
    hibridoCompetitivo: true,
    efeitoCredito: 'reducao',
    regimeEspecifico: false,
    simulavel: true,
    desfechoBase: 'enquadrado_com_redutor',
    resumoTecnico: 'Atividades desportivas: −60%. Educação física regulada pode cair no art. 127.',
    exclusoes: null,
  },
  soberania_art142: {
    id: 'soberania_art142',
    nome: 'Soberania / segurança nacional e da informação (art. 142)',
    artigos: ['142'],
    baseLegal: 'LC 214/2025, art. 142',
    fatorAliquota: 0.4,
    creditoAdquirente: true,
    permiteCreditoComprasProprio: true,
    hibridoCompetitivo: true,
    efeitoCredito: 'reducao',
    regimeEspecifico: false,
    simulavel: true,
    desfechoBase: 'enquadrado_com_redutor',
    resumoTecnico: 'Soberania/segurança: −60%.',
    exclusoes: null,
  },
  reabilitacao_urbana_art158: {
    id: 'reabilitacao_urbana_art158',
    nome: 'Reabilitação urbana de zonas históricas / áreas críticas (art. 158)',
    artigos: ['158'],
    baseLegal: 'LC 214/2025, art. 158',
    fatorAliquota: 0.4,
    creditoAdquirente: true,
    permiteCreditoComprasProprio: true,
    hibridoCompetitivo: true,
    efeitoCredito: 'reducao',
    regimeEspecifico: false,
    simulavel: true,
    desfechoBase: 'enquadrado_com_redutor',
    resumoTecnico:
      'Projetos de reabilitação urbana de zonas históricas e de áreas críticas de recuperação/reconversão urbanística (Municípios/DF): −60%.',
    exclusoes: null,
  },
 /** Construção civil (obra/acabamento), NÃO confundir com regime de imóveis. */
  construcao_civil_art252: {
    id: 'construcao_civil_art252',
    nome: 'Construção civil (art. 252, V — −50% art. 261)',
    artigos: ['252', '261'],
    baseLegal: 'LC 214/2025, art. 252, V (serviços de construção civil) · art. 261 (redução de 50% da alíquota)',
    fatorAliquota: 0.5,
    creditoAdquirente: true,
    permiteCreditoComprasProprio: true,
    hibridoCompetitivo: true,
    efeitoCredito: 'reducao',
    regimeEspecifico: false,
    simulavel: true,
    desfechoBase: 'enquadrado_com_redutor',
    resumoTecnico:
      'Serviços de construção civil (edificação, infraestrutura, acabamento): alíquota −50% (art. 261). Varejo de materiais de construção permanece comércio sem este redutor.',
    exclusoes:
      'Incorporação/locação/corretagem/administração de imóveis → perfis imovel_* (arts. 252/261). Comércio varejista de materiais (CNAE 47…) → comercio_geral.',
  },

 // —— bens imóveis por operação (art. 252) + redutor art. 261 —
  // Regime específico: mostra alíquota (−50%/−70%); NÃO simula base (ajuste 257 / social 259) nem híbrido SN.
  imovel_venda_art252: {
    id: 'imovel_venda_art252',
    nome: 'Imóveis — incorporação / venda / loteamento (art. 252 — −50% art. 261)',
    artigos: ['252', '261', '257', '259'],
    baseLegal: 'LC 214/2025, art. 252 (I–III) · art. 261 caput (−50%) · redutores de base arts. 257 e 259',
    fatorAliquota: 0.5,
    creditoAdquirente: true,
    permiteCreditoComprasProprio: true,
    hibridoCompetitivo: false,
    efeitoCredito: 'reducao',
    regimeEspecifico: true,
 // NÃO simulável, e o motivo é a BASE (não é "ser regime específico"):
    // a base da alienação abate o redutor de ajuste (art. 257, vinculado a cada imóvel desde
    // 01/01/2027) e o redutor social (art. 259: R$ 100 mil residencial novo / R$ 30 mil lote).
    // A plataforma não tem esse dado imóvel a imóvel ⇒ simular seria inventar número.
    simulavel: false,
    desfechoBase: 'regime_especifico_nao_simulavel',
    operacaoImovel: 'venda',
    resumoTecnico:
      'Operação de incorporação, compra e venda ou loteamento de imóveis próprios: alíquota −50% (art. 261). '
      + 'A base abate redutor de ajuste (257) e social (259), que dependem do custo e da natureza de cada imóvel — '
      + 'dado que este relatório não possui. Por isso a simulação não é exibida: falta a base, não o enquadramento.',
    exclusoes: 'Locação/cessão/arrendamento de imóvel próprio → −70% (perfil imovel_locacao). Construção civil (obra) → construcao_civil_art252.',
  },
  imovel_locacao_art252: {
    id: 'imovel_locacao_art252',
    nome: 'Imóveis — locação própria (art. 252 — −70% art. 261 § único)',
    artigos: ['252', '261'],
    baseLegal: 'LC 214/2025, art. 252 · art. 261 § único (−70% locação/cessão/arrendamento)',
    fatorAliquota: 0.3,
    creditoAdquirente: true,
    permiteCreditoComprasProprio: true,
    hibridoCompetitivo: false,
    efeitoCredito: 'reducao',
    regimeEspecifico: true,
 // NÃO simulável pela BASE: o art. 260 abate R$ 600/mês por imóvel RESIDENCIAL locado,
    // e a plataforma não sabe quantos imóveis residenciais existem no contrato. Simular sem isso
    // superestimaria o imposto. Liberar quando houver o campo "nº de imóveis residenciais locados".
    // Obs.: locação de imóveis próprios é vedada ao Simples (LC 123, art. 17, XV) — caso raro aqui.
    simulavel: false,
    desfechoBase: 'regime_especifico_nao_simulavel',
    operacaoImovel: 'locacao',
    resumoTecnico:
      'Locação, cessão onerosa ou arrendamento de bem imóvel próprio: alíquota −70% (art. 261 § único). '
      + 'A base abate R$ 600/mês por imóvel residencial (art. 260) — quantidade não conhecida por este relatório.',
    exclusoes: 'Corretagem de aluguel (intermediação) → −50% (imovel_corretagem), não −70%.',
  },
  imovel_corretagem_art252: {
    id: 'imovel_corretagem_art252',
    nome: 'Imóveis — corretagem (art. 252, IV — −50% art. 261)',
    artigos: ['252', '261'],
    baseLegal: 'LC 214/2025, art. 252, IV · art. 261 caput (−50%)',
    fatorAliquota: 0.5,
    creditoAdquirente: true,
    permiteCreditoComprasProprio: true,
    hibridoCompetitivo: true,
    efeitoCredito: 'reducao',
    regimeEspecifico: true,
 // SIMULÁVEL. Está no capítulo de bens imóveis (regime específico), mas a base é a
    // COMISSÃO do intermediário: art. 253 fixa a base no valor DA OPERAÇÃO de intermediação
    // (não no valor do imóvel), e os redutores de base do capítulo não alcançam esta operação
    // (art. 257 §1º = exclusivo de alienação · art. 259 = exclusivo de alienação residencial/lote).
    // Sem incógnita na base ⇒ simula igual a qualquer serviço com redutor de alíquota (ex.: art. 127).
    simulavel: true,
    desfechoBase: 'enquadrado_com_redutor',
    operacaoImovel: 'corretagem',
    resumoTecnico:
      'Corretagem/intermediação de imóveis (art. 252, IV): alíquota −50% (art. 261 caput). '
      + 'A base é a comissão do intermediário — não o valor do imóvel — e não sofre redutor de base '
      + '(art. 257 §1º e art. 259 alcançam só a alienação). '
      + 'Regulamentação setorial (COFECI) ainda assentando — monitorar.',
    exclusoes: 'Locação do próprio imóvel → imovel_locacao (−70%). Venda de imóvel próprio → imovel_venda.',
  },
  imovel_administracao_art252: {
    id: 'imovel_administracao_art252',
    nome: 'Imóveis — administração da propriedade (art. 252, IV — −50% art. 261)',
    artigos: ['252', '261'],
    baseLegal: 'LC 214/2025, art. 252, IV · art. 261 caput (−50%)',
    fatorAliquota: 0.5,
    creditoAdquirente: true,
    permiteCreditoComprasProprio: true,
    hibridoCompetitivo: true,
    efeitoCredito: 'reducao',
    regimeEspecifico: true,
 // SIMULÁVEL pelo mesmo motivo da corretagem: art. 253 fixa a base no valor da
    // operação de administração (a taxa), não no aluguel administrado, e não há redutor de base
    // (arts. 257 §1º / 259 são exclusivos de alienação).
    simulavel: true,
    desfechoBase: 'enquadrado_com_redutor',
    operacaoImovel: 'administracao',
    resumoTecnico:
      'Administração de imóveis de terceiros (art. 252, IV): alíquota −50% (art. 261 caput). '
      + 'A base é a taxa de administração — não o aluguel administrado — e não sofre redutor de base.',
    exclusoes: 'Locação do imóvel próprio (receita de aluguel) → imovel_locacao (−70%).',
  },

  // —— B) Alíquota zero / isenção ——
  cesta_basica_art125: {
    id: 'cesta_basica_art125',
    nome: 'Cesta Básica Nacional (art. 125 — alíquota zero)',
    artigos: ['125'],
    baseLegal: 'LC 214/2025, art. 125 + Anexo I (NCM) · efeito crédito art. 52',
    fatorAliquota: 0,
    creditoAdquirente: false,
    permiteCreditoComprasProprio: true,
    hibridoCompetitivo: false,
    efeitoCredito: 'aliquota_zero',
    regimeEspecifico: false,
    simulavel: true,
    desfechoBase: 'enquadrado_com_redutor',
    confirmacaoAnexo: 'ncm_anexo_i',
    resumoTecnico: 'Alíquota zero. Adquirente não credita (art. 49); vendedor mantém créditos anteriores (art. 52).',
    exclusoes: null,
  },
  horticolas_art148: {
    id: 'horticolas_art148',
    nome: 'Hortícolas, frutas e ovos (art. 148 — alíquota zero)',
    artigos: ['148'],
    baseLegal: 'LC 214/2025, art. 148 + Anexo XV (NCM) · art. 52',
    fatorAliquota: 0,
    creditoAdquirente: false,
    permiteCreditoComprasProprio: true,
    hibridoCompetitivo: false,
    efeitoCredito: 'aliquota_zero',
    regimeEspecifico: false,
    simulavel: true,
    desfechoBase: 'enquadrado_com_redutor',
    confirmacaoAnexo: 'ncm_anexo_xv',
    resumoTecnico: 'Alíquota zero (Anexo XV). Créditos anteriores mantidos (art. 52).',
    exclusoes: null,
  },
  transporte_coletivo_urbano_art157: {
    id: 'transporte_coletivo_urbano_art157',
    nome: 'Transporte público coletivo urbano (art. 157 — ISENÇÃO)',
    artigos: ['157', '51'],
    baseLegal: 'LC 214/2025, art. 157 (isenção) · art. 51 (anula créditos anteriores)',
    fatorAliquota: 0,
    creditoAdquirente: false,
    permiteCreditoComprasProprio: false,
    hibridoCompetitivo: false,
    efeitoCredito: 'isencao',
    regimeEspecifico: false,
    simulavel: true,
    desfechoBase: 'enquadrado_com_redutor',
    resumoTecnico:
      'ISENÇÃO (não é alíquota zero): anula créditos das operações anteriores (art. 51). Efeito oposto ao art. 52.',
    exclusoes: 'Transporte intermunicipal/interestadual → arts. 284–287 (regime específico).',
  },

  // —— C) Regimes específicos NÃO simuláveis com fator ——
  combustiveis_art172: mkEspecifico('combustiveis_art172', 'Combustíveis monofásicos', ['172', '173', '174', '175', '176', '177', '178', '179', '180'], 'LC 214/2025, arts. 172–180'),
 // Art. 233 (LC 227): soma IBS+CBS própria (escada 10,85%→12,50%), NÃO 1×26,5.
  // Segue NÃO simulável pela BASE do capítulo financeiro (spread/operações art. 189+), não pela alíquota.
  servicos_financeiros_art181: {
    id: 'servicos_financeiros_art181',
    nome: 'Serviços financeiros (art. 181 — alíquota própria art. 233)',
    artigos: ['181', '189', '228', '233'],
    baseLegal:
      'LC 214/2025, arts. 181–233 · art. 233 (LC 227: soma IBS+CBS 10,85% em 2027/28 → … → 12,50% em 2033) · '
      + 'art. 228 (intermediação de seguros/previdência/capitalização)',
    // âncora relatório = 10,85% (2027/28). fator = 10,85/26,5 (derivado; não é redutor %).
    fatorAliquota: 10.85 / 26.5,
    aliquotaEfetivaTotal: 10.85,
    creditoAdquirente: true,
    permiteCreditoComprasProprio: true,
    hibridoCompetitivo: false,
    efeitoCredito: 'padrao',
    regimeEspecifico: true,
    simulavel: false,
    desfechoBase: 'regime_especifico_nao_simulavel',
    resumoTecnico:
      'Alíquota própria do art. 233 (LC 227): soma IBS+CBS = 10,85% em 2027 e 2028, subindo até 12,50% em 2033 '
      + '— não é a referência cheia de 26,5%. A base do capítulo financeiro (operações do art. 189) é própria '
      + '(spread / receitas financeiras), por isso a simulação híbrida não é exibida. '
      + 'Intermediação de seguros/previdência/capitalização: art. 228 (mesma alíquota, base = comissão).',
    exclusoes:
      'Intermediação de PLANOS de assistência à saúde → art. 240 (perfil intermediacao_planos_art240), '
 + 'só com evidência na nota. Operadora do plano → planos_saude_art234.',
  },
 // Art. 237: alíquota = referência REDUZIDA EM 60%. Estava com mkEspecifico (fator 1
  // = 26,5%), que nunca foi afirmação sobre a lei — era "não li o capítulo".
  // Segue NÃO simulável, mas agora pela BASE: art. 235 monta a base com prêmios/contraprestações
  // pelo regime de caixa + receitas financeiras dos ativos garantidores, deduzidos os eventos —
  // não é a receita bruta que a plataforma conhece.
  planos_saude_art234: {
    id: 'planos_saude_art234',
    nome: 'Planos de assistência à saúde (art. 234 — −60% art. 237)',
    artigos: ['234', '235', '237', '238'],
    baseLegal: 'LC 214/2025, arts. 234–243 · art. 237 (−60%) · art. 235 (base própria) · art. 238 (crédito vedado ao adquirente)',
    fatorAliquota: 0.4,
    creditoAdquirente: false, // art. 238 — vedado ao adquirente do plano
    permiteCreditoComprasProprio: true,
    hibridoCompetitivo: false,
    efeitoCredito: 'reducao',
    regimeEspecifico: true,
    simulavel: false,
    desfechoBase: 'regime_especifico_nao_simulavel',
    resumoTecnico:
      'Alíquota reduzida em 60% (art. 237) — não é alíquota cheia. A base (art. 235) é própria: '
      + 'prêmios e contraprestações pelo regime de caixa + receitas financeiras dos ativos garantidores, '
      + 'com as deduções do capítulo — por isso não se simula aqui. '
      + 'Planos funerários entram no mesmo regime (art. 236); planos de saúde animal são −30% (art. 243).',
    exclusoes:
      'INTERMEDIAÇÃO de planos (corretor) NÃO é este perfil: art. 240 tributa a comissão pela mesma alíquota, '
      + 'e o § único trata expressamente do optante do Simples. '
 + 'Perfil `intermediacao_planos_art240` — só com evidência na nota.',
  },
 // Art. 240: intermediação de PLANOS (não seguros). Base = comissão; mesma
  // alíquota do plano (−60% art. 237). NÃO mapear pelo CNAE 6622 (mistura seguro/previdência/
  // plano). Ativar só com NBS 1.0910.20.00 · cClassTrib 011003 · texto inequívoco.
  intermediacao_planos_art240: {
    id: 'intermediacao_planos_art240',
    nome: 'Intermediação de planos de assistência à saúde (art. 240 — −60%)',
    artigos: ['240', '237'],
    baseLegal:
      'LC 214/2025, art. 240 (intermediação · mesma alíquota do plano) · art. 237 (−60%) · '
      + '§ único (Simples normal × regime regular)',
    fatorAliquota: 0.4,
    creditoAdquirente: true,
    permiteCreditoComprasProprio: true,
    hibridoCompetitivo: true,
    efeitoCredito: 'reducao',
    regimeEspecifico: true,
 // Espelho base = comissão (valor da operação de intermediação), sem base própria
    // tipo art. 235 (operadora). Sem evidência na nota → não usar este perfil.
    simulavel: true,
    desfechoBase: 'enquadrado_com_redutor',
    resumoTecnico:
      'Corretor/intermediário de planos de assistência à saúde: alíquota = a do plano (−60% art. 237), '
      + 'base = valor da operação (comissão) — art. 240. Optante do Simples no DAS permanece no Simples; '
      + 'no híbrido (regime regular) aplica-se esta alíquota (§ único). '
      + 'Corretagem de SEGUROS/previdência → arts. 228/233 (financeiro), não este perfil.',
    exclusoes:
      'CNAE 6622300 sozinho NÃO basta (mistura seguros + planos). Sem NBS/cClassTrib/texto de plano → '
      + 'servicos_financeiros_art181. Operadora do plano → planos_saude_art234.',
  },
  concursos_art244: mkEspecifico('concursos_art244', 'Concursos de prognósticos', ['244'], 'LC 214/2025, arts. 244–250'),
  bens_imoveis_art251: mkEspecifico('bens_imoveis_art251', 'Bens imóveis (incorporação, locação, corretagem)', ['251', '257', '259'], 'LC 214/2025, arts. 251–270 — redutor de ajuste (257) e social (259)'),
  cooperativas_art271: mkEspecifico('cooperativas_art271', 'Sociedades cooperativas', ['271', '272'], 'LC 214/2025, arts. 271–272'),
 // Art. 286: "as alíquotas... ficam reduzidas em 40%". Estava com fator 1 (26,5%).
  // SIMULÁVEL: o capítulo 284–287 não cria base própria — a base é o valor do serviço (regra geral).
  // Só falta o redutor de alíquota, que agora está aplicado. Mesmo caso da corretagem de imóveis.
  // ⚠️ O capítulo é de PASSAGEIROS (art. 284, caput). Carga NÃO entra — ver `servico_geral`.
  transporte_intermunicipal_art284: {
    id: 'transporte_intermunicipal_art284',
    nome: 'Transporte coletivo de passageiros intermunicipal/interestadual (art. 284 — −40% art. 286)',
    artigos: ['284', '286'],
    baseLegal: 'LC 214/2025, arts. 284–287 · art. 286 (−40% e crédito nas aquisições pelo fornecedor)',
    fatorAliquota: 0.6,
    creditoAdquirente: true, // não há vedação no art. 286 (a do art. 285, III é do regime de −100%)
    permiteCreditoComprasProprio: true, // art. 286, § único — expressamente permitido
    hibridoCompetitivo: true,
    efeitoCredito: 'reducao',
    regimeEspecifico: true,
    simulavel: true,
    desfechoBase: 'enquadrado_com_redutor',
    resumoTecnico:
      'Transporte coletivo de passageiros rodoviário, ferroviário e hidroviário intermunicipal e '
      + 'interestadual: alíquota reduzida em 40% (art. 286). O capítulo não cria base própria — '
      + 'a base é o valor do serviço, por isso a simulação é exibida. '
      + 'O fornecedor pode se creditar das aquisições (art. 286, § único).',
    exclusoes:
      'Transporte de CARGA não está no capítulo (art. 284 é de passageiros) → serviço geral, alíquota cheia. '
      + 'Ferroviário/hidroviário urbano, semiurbano e metropolitano → −100% (art. 285). '
      + 'Rodoviário urbano → isenção (art. 157). '
      + 'Aéreo REGIONAL (passageiros ou carga) → −40% pelo art. 287, mas "regional" não se identifica pelo CNAE — confirmar caso a caso.',
  },
 // Art. 285: −100% para transporte público coletivo de passageiros FERROVIÁRIO e
  // HIDROVIÁRIO de caráter urbano, semiurbano e metropolitano. Antes esses CNAEs caíam no
  // perfil de −40% (ou em nada). Crédito vedado nas duas pontas (art. 285, II e III).
  transporte_urbano_ferro_hidro_art285: {
    id: 'transporte_urbano_ferro_hidro_art285',
    nome: 'Transporte público ferroviário/hidroviário urbano e metropolitano (art. 285 — −100%)',
    artigos: ['285'],
    baseLegal: 'LC 214/2025, art. 285 (I −100% · II e III crédito vedado nas duas pontas)',
    fatorAliquota: 0,
    creditoAdquirente: false, // art. 285, III
    permiteCreditoComprasProprio: false, // art. 285, II
    hibridoCompetitivo: false,
    efeitoCredito: 'reducao',
    regimeEspecifico: true,
    simulavel: true,
    desfechoBase: 'enquadrado_com_redutor',
    resumoTecnico:
      'Alíquota reduzida em 100% (art. 285, I): metrô, trem urbano/metropolitano e travessia '
      + 'hidroviária municipal. Não há crédito nem para o fornecedor (II) nem para o adquirente (III).',
    exclusoes: 'Intermunicipal/interestadual → −40% (art. 286). Rodoviário urbano → isenção (art. 157).',
  },
 // Art. 289, II: "a alíquota é a mesma aplicável aos serviços de hotelaria", e o
  // art. 281 reduz a de hotelaria em 40%. Estava com fator 1 (26,5%) — errado.
  // NÃO simulável pela BASE: art. 289, I manda deduzir "os valores repassados para os
  // fornecedores intermediados" (aérea, hotel, locadora) e o § 1º diz que o valor da operação
  // é o TOTAL cobrado do usuário. Sem os repasses, a base não é calculável aqui.
  // Diferença relevante para hotelaria: aqui o adquirente CREDITA (art. 290); na hotelaria é
  // vedado (art. 283). Mesma alíquota, crédito oposto.
  agencia_turismo_art288: {
    id: 'agencia_turismo_art288',
    nome: 'Agências de turismo (art. 288 — −40% art. 289, II c/c 281)',
    artigos: ['288', '289', '290', '291', '281'],
    baseLegal: 'LC 214/2025, arts. 288–291 · art. 289, II c/c art. 281 (−40%) · art. 289, I (base = operação − repasses) · art. 290 (adquirente credita)',
    fatorAliquota: 0.6,
    creditoAdquirente: true, // art. 290 — expressamente permitido
    permiteCreditoComprasProprio: true, // art. 291, vedado o crédito do que foi deduzido da base
    hibridoCompetitivo: true,
    efeitoCredito: 'reducao',
    regimeEspecifico: true,
    simulavel: false,
    desfechoBase: 'regime_especifico_nao_simulavel',
    resumoTecnico:
      'Alíquota reduzida em 40% (art. 289, II c/c art. 281) — a mesma da hotelaria. '
      + 'A base é o valor total cobrado do usuário MENOS os valores repassados aos fornecedores '
      + 'intermediados (art. 289, I e § 1º): sobra a margem de agenciamento. '
      + 'O adquirente pode se creditar (art. 290) — ao contrário da hotelaria, onde é vedado (art. 283). '
      + 'A simulação não é exibida porque os repasses não são conhecidos por este relatório.',
    exclusoes: 'Hotelaria própria (meio de hospedagem) → perfil hotelaria. Transporte próprio → capítulo dos arts. 284–287.',
  },
  saf_futebol_art292: mkEspecifico('saf_futebol_art292', 'SAF — futebol', ['292'], 'LC 214/2025, arts. 292–299'),
  zfm_art439: mkEspecifico('zfm_art439', 'Zona Franca de Manaus / ALC', ['439'], 'LC 214/2025, art. 439 e seguintes'),

  // —— Sem redutor (conclusão positiva) ——
  comercio_geral: {
    id: 'comercio_geral',
    nome: 'Comércio em geral (sem redutor setorial)',
    artigos: ['14', '16', '18'],
    baseLegal: 'LC 214/2025, arts. 14, 16 e 18 — alíquota-padrão (sem regime diferenciado)',
    fatorAliquota: 1,
    creditoAdquirente: true,
    permiteCreditoComprasProprio: true,
    hibridoCompetitivo: true,
    efeitoCredito: 'padrao',
    regimeEspecifico: false,
    simulavel: true,
    desfechoBase: 'enquadrado_sem_redutor',
    resumoTecnico: 'Comércio fora dos regimes diferenciados (Título IV). Alíquota de referência cheia — conclusão positiva.',
    exclusoes: null,
  },
  industria: {
    id: 'industria',
    nome: 'Indústria / produção (sem redutor setorial)',
    artigos: ['14', '16', '18'],
    baseLegal: 'LC 214/2025, arts. 14, 16 e 18 — alíquota-padrão (sem regime diferenciado)',
    fatorAliquota: 1,
    creditoAdquirente: true,
    permiteCreditoComprasProprio: true,
    hibridoCompetitivo: true,
    efeitoCredito: 'padrao',
    regimeEspecifico: false,
    simulavel: true,
    desfechoBase: 'enquadrado_sem_redutor',
    resumoTecnico: 'Indústria sem regime diferenciado (alimentos/medicamentos têm artigos próprios). Alíquota cheia.',
    exclusoes: null,
  },
  servico_geral: {
    id: 'servico_geral',
    nome: 'Serviços em geral (sem redutor setorial)',
    artigos: ['14', '16', '18'],
    baseLegal: 'LC 214/2025, arts. 14, 16 e 18 — alíquota-padrão (sem regime diferenciado)',
    fatorAliquota: 1,
    creditoAdquirente: true,
    permiteCreditoComprasProprio: true,
    hibridoCompetitivo: true,
    efeitoCredito: 'padrao',
    regimeEspecifico: false,
    simulavel: true,
    desfechoBase: 'enquadrado_sem_redutor',
    resumoTecnico: 'Serviço fora dos redutores setoriais (saúde/educação/art. 127 etc.). Alíquota cheia — conclusão positiva.',
    exclusoes: null,
  },
};

/**
 * Condições legais por perfil (espelho `docs/modulos/reforma.md` § camada 3).
 * Só informa no PDF; **nunca** altera fator/cálculo.
 * autoFlag: 'art127_atividade_diversa' → ⚠️ quando `riscoArt127AtividadeDiversa`;
 * 'anexo' / null → listar sem auto-destaque (motor não lê NBS/NCM/contrato).
 */
const CONDICOES_POR_PERFIL = {
  profissao_art127: {
    titulo: 'Condições para usar o redutor (−30% · art. 127)',
    itens: [
      {
        id: 'a',
        texto: '(a) Sócios pessoas físicas habilitados no conselho profissional (ex.: CRMV, CRC, CREA).',
        autoFlag: null,
      },
      {
        id: 'b',
        texto: '(b) Sem pessoa jurídica como sócia da empresa.',
        autoFlag: null,
      },
      {
        id: 'c',
        texto: '(c) A empresa não é sócia de outra pessoa jurídica.',
        autoFlag: null,
      },
      {
        id: 'd',
        texto: '(d) Não exercer atividade diversa das habilitações profissionais dos sócios (LC 214 art. 127 §1º II "d").',
        autoFlag: 'art127_atividade_diversa',
      },
      {
        id: 'e',
        texto: '(e) Serviço prestado pelos próprios sócios (não por empregados/terceiros no lugar deles).',
        autoFlag: null,
      },
    ],
    notaExtra:
      '§2º: não impede natureza jurídica, união de profissões do rol nem forma de distribuição de lucros. '
      + '§3º: educação física PJ pode dispensar §1º/§2º se sob conselho.',
    rodapeCalculo:
      'Os números desta análise ainda mostram o −30%. Este bloco só informa; confirmar no contrato social. Decisão final assistida pelo contador.',
  },
  saude_art130: {
    titulo: 'Condições para usar o redutor (−60% · art. 130)',
    itens: [
      {
        id: 'anexo',
        texto: 'Confirmar o serviço no Anexo III (NBS) da LC 214. Valores glosados pela auditoria médica não entram na base.',
        autoFlag: 'anexo',
      },
    ],
    rodapeCalculo: 'Os números usam o redutor do CNAE; este bloco só pede conferência do item. Decisão do contador.',
  },
  educacao_art129: {
    titulo: 'Condições para usar o redutor (−60% · art. 129)',
    itens: [
      {
        id: 'anexo',
        texto: 'Confirmar o serviço no Anexo II (NBS) — ensino formal. Cursos livres / treinamento (859x) não entram.',
        autoFlag: 'anexo',
      },
    ],
    rodapeCalculo: 'Os números usam o redutor do CNAE; este bloco só pede conferência do item. Decisão do contador.',
  },
  alimentos_art135: {
    titulo: 'Condições para usar o redutor (−60% · art. 135)',
    itens: [
      {
        id: 'anexo',
        texto: 'Confirmar o produto no Anexo VII (NCM/SH) da LC 214.',
        autoFlag: 'anexo',
      },
    ],
    rodapeCalculo: 'Os números usam o redutor do CNAE; confirmar o NCM do item. Decisão do contador.',
  },
  medicamentos_art133: {
    titulo: 'Condições para usar o redutor (−60% · art. 133)',
    itens: [
      { id: 'anexo', texto: 'Confirmar o item no anexo próprio (NCM) da LC 214.', autoFlag: 'anexo' },
    ],
    rodapeCalculo: 'Os números usam o redutor do CNAE; confirmar o NCM. Decisão do contador.',
  },
  dispositivos_medicos_art131: {
    titulo: 'Condições para usar o redutor (−60% · art. 131)',
    itens: [
      { id: 'anexo', texto: 'Confirmar o item no anexo próprio (NCM) da LC 214.', autoFlag: 'anexo' },
    ],
    rodapeCalculo: 'Os números usam o redutor do CNAE; confirmar o NCM. Decisão do contador.',
  },
  dispositivos_acessibilidade_art132: {
    titulo: 'Condições para usar o redutor (−60% · art. 132)',
    itens: [
      { id: 'anexo', texto: 'Confirmar o item no anexo próprio (NCM) da LC 214.', autoFlag: 'anexo' },
    ],
    rodapeCalculo: 'Os números usam o redutor do CNAE; confirmar o NCM. Decisão do contador.',
  },
  higiene_art136: {
    titulo: 'Condições para usar o redutor (−60% · art. 136)',
    itens: [
      { id: 'anexo', texto: 'Confirmar o item no anexo próprio (NCM) da LC 214.', autoFlag: 'anexo' },
    ],
    rodapeCalculo: 'Os números usam o redutor do CNAE; confirmar o NCM. Decisão do contador.',
  },
  produtos_agropecuarios_art137: {
    titulo: 'Condições para usar o redutor (−60% · art. 137)',
    itens: [
      { id: 'anexo', texto: 'Confirmar o item no anexo próprio (NCM) da LC 214.', autoFlag: 'anexo' },
    ],
    rodapeCalculo: 'Os números usam o redutor do CNAE; confirmar o NCM. Decisão do contador.',
  },
  insumos_agropecuarios_art138: {
    titulo: 'Condições para usar o redutor (−60% · art. 138)',
    itens: [
      { id: 'anexo', texto: 'Confirmar o item no anexo próprio (NCM) da LC 214.', autoFlag: 'anexo' },
    ],
    rodapeCalculo: 'Os números usam o redutor do CNAE; confirmar o NCM. Decisão do contador.',
  },
  producoes_artisticas_art139: {
    titulo: 'Condições para usar o redutor (−60% · art. 139)',
    itens: [
      { id: 'ativ', texto: 'Confirmar se a atividade/serviço está na condição do artigo/anexo da LC 214.', autoFlag: null },
    ],
    rodapeCalculo: 'Bloco informativo; decisão do contador.',
  },
  comunicacao_institucional_art140: {
    titulo: 'Condições para usar o redutor (−60% · art. 140)',
    itens: [
      { id: 'ativ', texto: 'Confirmar se a atividade/serviço está na condição do artigo/anexo da LC 214.', autoFlag: null },
    ],
    rodapeCalculo: 'Bloco informativo; decisão do contador.',
  },
  atividades_desportivas_art141: {
    titulo: 'Condições para usar o redutor (−60% · art. 141)',
    itens: [
      { id: 'ativ', texto: 'Confirmar se a atividade/serviço está na condição do artigo/anexo da LC 214.', autoFlag: null },
    ],
    rodapeCalculo: 'Bloco informativo; decisão do contador.',
  },
  soberania_art142: {
    titulo: 'Condições para usar o redutor (−60% · art. 142)',
    itens: [
      { id: 'ativ', texto: 'Confirmar se a atividade/serviço está na condição do artigo/anexo da LC 214.', autoFlag: null },
    ],
    rodapeCalculo: 'Bloco informativo; decisão do contador.',
  },
  reabilitacao_urbana_art158: {
    titulo: 'Condições para usar o redutor (−60% · art. 158)',
    itens: [
      {
        id: 'proj',
        texto: 'Ser projeto de reabilitação urbana de zona histórica/área crítica (Município/DF) — confirmar o projeto.',
        autoFlag: null,
      },
    ],
    rodapeCalculo: 'Bloco informativo; decisão do contador.',
  },
  cesta_basica_art125: {
    titulo: 'Condições para alíquota zero (art. 125 — cesta básica)',
    itens: [
      {
        id: 'anexo',
        texto: 'Confirmar o produto no Anexo I (NCM/SH). Mantém créditos (art. 126 §§1–2).',
        autoFlag: 'anexo',
      },
    ],
    rodapeCalculo: 'Os números usam alíquota zero do perfil; confirmar o NCM. Decisão do contador.',
  },
  horticolas_art148: {
    titulo: 'Condições para alíquota zero (art. 148 — hortícolas)',
    itens: [
      {
        id: 'anexo',
        texto: 'Confirmar o produto no Anexo XV (NCM). Mantém créditos (art. 52).',
        autoFlag: 'anexo',
      },
    ],
    rodapeCalculo: 'Os números usam alíquota zero do perfil; confirmar o NCM. Decisão do contador.',
  },
  transporte_coletivo_urbano_art157: {
    titulo: 'Condições para isenção (art. 157 — transporte coletivo urbano)',
    itens: [
      {
        id: 'perm',
        texto: 'Coletivo urbano/semiurbano/metropolitano sob autorização, permissão ou concessão pública. Isenção anula créditos (art. 51).',
        autoFlag: null,
      },
    ],
    rodapeCalculo: 'Bloco informativo; decisão do contador.',
  },
  restaurante_bar: {
    titulo: 'Condições do regime (−40% · arts. 273–276)',
    itens: [
      {
        id: 'cred',
        texto: 'Regime específico: crédito vedado ao adquirente (art. 276). Não se aplica a alimentação para PJ sob contrato; bebida alcoólica fora do redutor.',
        autoFlag: null,
      },
    ],
    rodapeCalculo: 'O perfil já aplica −40% e vedação de crédito. Confirmar exclusões no caso concreto.',
  },
  hotelaria: {
    titulo: 'Condições do regime (−40% · arts. 277–283)',
    itens: [
      {
        id: 'cred',
        texto: 'Regime específico: crédito vedado ao adquirente do serviço (art. 283).',
        autoFlag: null,
      },
    ],
    rodapeCalculo: 'O perfil já aplica −40% e vedação de crédito. Confirmar o caso concreto.',
  },
  construcao_civil_art252: {
    titulo: 'Condições do redutor (−50% · construção civil art. 261)',
    itens: [
      {
        id: 'obra',
        texto: 'Operações de construção civil no artigo. Incorporação/locação/corretagem → perfis imovel_* (arts. 252/261).',
        autoFlag: null,
      },
    ],
    rodapeCalculo: 'Bloco informativo; decisão do contador.',
  },
  imovel_venda_art252: {
    titulo: 'Condições — imóveis venda/incorporação (−50% art. 261)',
    itens: [
      {
        id: 'base',
        texto: 'A alíquota é −50%, mas a base abate o redutor de ajuste (art. 257, vinculado a cada imóvel) '
          + 'e o redutor social (art. 259: R$ 100 mil por imóvel residencial novo / R$ 30 mil por lote). '
          + 'Esses valores dependem do custo e da natureza de cada imóvel.',
        autoFlag: null,
      },
      {
        id: 'porque',
        texto: 'Por isso a simulação normal × híbrido não é exibida nesta atividade: falta o dado da base, '
          + 'imóvel a imóvel — não é limitação do enquadramento. Cálculo a fazer pelo contador.',
        autoFlag: null,
      },
    ],
    rodapeCalculo: 'Mostra a alíquota reduzida. Simulação depende do custo por imóvel (arts. 257/259).',
  },
  imovel_locacao_art252: {
    titulo: 'Condições — locação de imóvel próprio (−70% art. 261 § único)',
    itens: [
      {
        id: 'op',
        texto: 'Redutor −70% só para locação/cessão/arrendamento do próprio imóvel (não para corretagem de aluguel de terceiros).',
        autoFlag: null,
      },
      {
        id: 'base',
        texto: 'A base abate R$ 600 por mês por imóvel residencial locado (art. 260) — quantidade que este '
          + 'relatório não conhece. Por isso a simulação não é exibida.',
        autoFlag: null,
      },
      {
        id: 'sn',
        texto: 'Locação de imóveis próprios é vedada ao Simples Nacional (LC 123, art. 17, XV), salvo quando '
          + 'a receita for de serviço tributado pelo ISS — conferir o enquadramento da empresa.',
        autoFlag: null,
      },
    ],
    rodapeCalculo: 'Mostra a alíquota (−70%). Simulação depende do nº de imóveis residenciais (art. 260).',
  },
  imovel_corretagem_art252: {
    titulo: 'Condições — corretagem de imóveis (−50% art. 261)',
    itens: [
      {
        id: 'base',
        texto: 'O imposto incide sobre a COMISSÃO recebida, não sobre o valor do imóvel intermediado. '
          + 'Esta operação não tem redutor de base: o redutor de ajuste (art. 257 §1º) e o social (art. 259) '
          + 'alcançam apenas a alienação feita pelo dono do imóvel.',
        autoFlag: null,
      },
      {
        id: 'regime',
        texto: 'O redutor de −50% só vale se a empresa optar pelo regime regular (híbrido, art. 41 §3º). '
          + 'Permanecendo no Simples normal, a receita continua integralmente no DAS.',
        autoFlag: null,
      },
      {
        id: 'cofeci',
        texto: '−50% pela LC 214; regulamentação setorial (COFECI) ainda assentando — monitorar.',
        autoFlag: null,
      },
    ],
    rodapeCalculo: 'Simulação exibida: base = comissão, alíquota −50%. Não cravar sem acompanhar COFECI.',
  },
  imovel_administracao_art252: {
    titulo: 'Condições — administração de imóveis (−50% art. 261)',
    itens: [
      {
        id: 'base',
        texto: 'O imposto incide sobre a TAXA DE ADMINISTRAÇÃO recebida, não sobre o aluguel administrado '
          + '(o aluguel é receita do proprietário, não da administradora). Sem redutor de base.',
        autoFlag: null,
      },
      {
        id: 'regime',
        texto: 'O redutor de −50% só vale se a empresa optar pelo regime regular (híbrido, art. 41 §3º). '
          + 'Permanecendo no Simples normal, a receita continua integralmente no DAS.',
        autoFlag: null,
      },
      {
        id: 'op',
        texto: 'Operação do art. 252, IV — confirmar o escopo do contrato de administração.',
        autoFlag: null,
      },
    ],
    rodapeCalculo: 'Simulação exibida: base = taxa de administração, alíquota −50%.',
  },
  bens_imoveis_art251: {
    titulo: 'Condições do regime (bens imóveis · arts. 251–270) — confirmar operação',
    itens: [
      {
        id: 'conf',
        texto: 'CNAE genérico (sem subclasse 7 dígitos): confirmar se a operação é venda/incorporação (−50%), locação própria (−70%), corretagem (−50%) ou administração (−50%).',
        autoFlag: null,
      },
      {
        id: 'base',
        texto: 'Redutor de ajuste (257) + social (259) na base de venda — não calculados aqui.',
        autoFlag: null,
      },
    ],
    rodapeCalculo: 'Fallback: completar o CNAE de 7 dígitos no cadastro para o redutor certo. Análise manual.',
  },
  planos_saude_art234: {
    titulo: 'Condições — planos de assistência à saúde (−60% art. 237)',
    itens: [
      {
        id: 'aliq',
        texto: 'A alíquota NÃO é cheia: o art. 237 fixa as alíquotas do regime nas de referência '
          + 'reduzidas em 60%. Planos de assistência FUNERÁRIA entram no mesmo regime (art. 236); '
          + 'planos de saúde de animais domésticos são −30% (art. 243).',
        autoFlag: null,
      },
      {
        id: 'base',
        texto: 'A base é própria (art. 235): prêmios e contraprestações pelo regime de caixa mais as '
          + 'receitas financeiras dos ativos garantidores das reservas técnicas. Não é a receita bruta '
          + 'do faturamento — por isso a simulação não é exibida.',
        autoFlag: null,
      },
      {
        id: 'cred',
        texto: 'O adquirente do plano NÃO se credita (art. 238) — logo não há tese de competitividade B2B.',
        autoFlag: null,
      },
      {
        id: 'interm',
        texto: 'Se a empresa for CORRETORA de planos (intermediação), o caso é o art. 240 '
          + '(perfil intermediacao_planos_art240): incide sobre o valor da comissão, pela mesma '
          + 'alíquota do plano (−60%), e o § único trata expressamente do optante do Simples. '
          + 'Só aplica com evidência na nota (NBS 1.0910.20.00 · cClassTrib 011003 · texto de plano) '
 + '— o CNAE 6622 sozinho mistura seguro e plano.',
        autoFlag: null,
      },
    ],
    rodapeCalculo: 'Mostra a alíquota (−60%). Simulação depende da base do art. 235.',
  },
  intermediacao_planos_art240: {
    titulo: 'Condições — intermediação de planos de saúde (−60% art. 240)',
    itens: [
      {
        id: 'aliq',
        texto: 'Art. 240: mesma alíquota do plano de assistência à saúde = referência reduzida em 60% '
          + '(art. 237). Base = valor da operação (comissão), não o prêmio do plano.',
        autoFlag: null,
      },
      {
        id: 'simples',
        texto: '§ único: optante do Simples que NÃO escolhe o regime regular permanece no DAS; '
          + 'quem opta pelo híbrido fica sujeito a esta alíquota.',
        autoFlag: null,
      },
      {
        id: 'evid',
        texto: 'Este enquadramento exige evidência na nota (NBS 1.0910.20.00, cClassTrib 011003 '
          + 'ou discriminação inequívoca de intermediação de plano). CNAE 6622 sozinho não basta.',
        autoFlag: null,
      },
      {
        id: 'seg',
        texto: 'Corretagem de seguros / previdência / capitalização → arts. 228 e 233 (regime financeiro), '
          + 'não este −60%.',
        autoFlag: null,
      },
    ],
    rodapeCalculo: 'Simulação exibida: base = comissão, alíquota −60% (art. 240 c/c 237).',
  },
  agencia_turismo_art288: {
    titulo: 'Condições — agências de turismo (−40% art. 289, II c/c 281)',
    itens: [
      {
        id: 'aliq',
        texto: 'A alíquota NÃO é cheia: o art. 289, II manda aplicar a mesma alíquota da hotelaria, '
          + 'que o art. 281 reduz em 40%.',
        autoFlag: null,
      },
      {
        id: 'base',
        texto: 'A base é o valor total cobrado do usuário MENOS os valores repassados aos fornecedores '
          + 'intermediados — aérea, hotel, locadora (art. 289, I e § 1º). Sobra a margem de agenciamento. '
          + 'Comissões e incentivos pagos por terceiros também entram na base (§ 2º).',
        autoFlag: null,
      },
      {
        id: 'cred',
        texto: 'O cliente PODE se creditar do serviço de intermediação (art. 290) — diferente da hotelaria, '
          + 'onde o crédito é vedado (art. 283). A agência credita suas aquisições, exceto o que foi '
          + 'deduzido da base (art. 291).',
        autoFlag: null,
      },
      {
        id: 'porque',
        texto: 'A simulação não é exibida porque os repasses aos fornecedores não são conhecidos por este '
          + 'relatório — é o dado que falta para a base, não uma limitação do enquadramento.',
        autoFlag: null,
      },
    ],
    rodapeCalculo: 'Mostra a alíquota (−40%). Simulação depende dos repasses (art. 289, I).',
  },
  transporte_intermunicipal_art284: {
    titulo: 'Condições — transporte coletivo de passageiros intermunicipal/interestadual (−40% art. 286)',
    itens: [
      {
        id: 'passageiro',
        texto: 'O capítulo é de PASSAGEIROS (art. 284). Transporte de CARGA não entra e permanece na '
          + 'alíquota cheia — conferir se a empresa também faz carga.',
        autoFlag: null,
      },
      {
        id: 'escopo',
        texto: 'Urbano/metropolitano tem tratamento diferente: rodoviário urbano é isento (art. 157) e '
          + 'ferroviário/hidroviário urbano é −100% (art. 285). Confirmar a abrangência das linhas.',
        autoFlag: null,
      },
      {
        id: 'aereo',
        texto: 'Transporte aéreo REGIONAL (passageiros ou carga) também é −40% (art. 287), mas "regional" '
          + 'não se identifica pelo CNAE — se for o caso, confirmar manualmente.',
        autoFlag: null,
      },
    ],
    rodapeCalculo: 'Simulação exibida: base = valor do serviço, alíquota −40% (art. 286).',
  },
  transporte_urbano_ferro_hidro_art285: {
    titulo: 'Condições — ferroviário/hidroviário urbano e metropolitano (−100% art. 285)',
    itens: [
      {
        id: 'escopo',
        texto: 'Só transporte público coletivo de passageiros ferroviário e hidroviário de caráter urbano, '
          + 'semiurbano e metropolitano (art. 285). Linha intermunicipal/interestadual → −40% (art. 286).',
        autoFlag: null,
      },
      {
        id: 'cred',
        texto: 'Crédito vedado nas DUAS pontas: o fornecedor não se credita das aquisições (art. 285, II) '
          + 'e o adquirente não se credita do serviço (art. 285, III).',
        autoFlag: null,
      },
    ],
    rodapeCalculo: 'Alíquota zerada pelo art. 285, I. Sem crédito em nenhuma ponta.',
  },
  combustiveis_art172: {
    titulo: 'Regime específico (combustíveis)',
    itens: [
      { id: 'reg', texto: 'Capítulo próprio (arts. 172–180): a base é a QUANTIDADE de combustível (art. 173) e a alíquota é específica por unidade de medida (art. 174) — não existe percentual sobre o valor. Incidência monofásica. Análise manual.', autoFlag: null },
    ],
    rodapeCalculo: 'Sem simulação automática neste relatório.',
  },
  servicos_financeiros_art181: {
    titulo: 'Condições — serviços financeiros (alíquota própria art. 233)',
    itens: [
      {
        id: 'aliq',
        texto: 'A alíquota NÃO é a referência cheia (26,5%): o art. 233 (redação LC 227/2026) fixa a '
          + 'soma IBS+CBS sobre os serviços financeiros do art. 189 — escada: 10,85% (2027 e 2028) · '
          + '11,00% (2029) · 11,15% (2030) · 11,30% (2031) · 11,50% (2032) · 12,50% (2033). '
          + 'Este relatório ancora em 10,85% (âncora 2027/28).',
        autoFlag: null,
      },
      {
        id: 'base',
        texto: 'A base é própria do capítulo financeiro (operações do art. 189 — spread / receitas '
          + 'financeiras), não a receita bruta do faturamento que a plataforma conhece — por isso a '
          + 'simulação híbrida não é exibida.',
        autoFlag: null,
      },
      {
        id: 'interm_seg',
        texto: 'Intermediação de seguros, resseguros, previdência e capitalização: art. 228 — mesma '
          + 'alíquota dos serviços financeiros, base = valor da operação (comissão).',
        autoFlag: null,
      },
      {
        id: 'cnae6622',
        texto: 'CNAE 6622 mistura corretor de seguro e intermediário de plano de saúde. Sem NBS '
          + '1.0910.20.00 / cClassTrib 011003 / texto de plano na nota, NÃO aplicamos o −60% do '
 + 'art. 240 — permanece neste regime financeiro.',
        autoFlag: null,
      },
    ],
    rodapeCalculo: 'Mostra a alíquota do art. 233 (10,85% âncora). Simulação depende da base do capítulo.',
  },
 // planos_saude_art234 — condições detalhadas acima. Não redeclarar aqui:
  // chave repetida em objeto literal sobrescreve a anterior.
  concursos_art244: {
    titulo: 'Regime específico (concursos de prognósticos)',
    itens: [
      { id: 'reg', texto: 'Capítulo próprio (arts. 244–250) — não é redutor/híbrido padrão. Análise manual.', autoFlag: null },
    ],
    rodapeCalculo: 'Sem simulação automática neste relatório.',
  },
  cooperativas_art271: {
    titulo: 'Regime específico (cooperativas)',
    itens: [
      { id: 'reg', texto: 'Capítulo próprio (arts. 271–272) — não é redutor/híbrido padrão. Análise manual.', autoFlag: null },
    ],
    rodapeCalculo: 'Sem simulação automática neste relatório.',
  },
  // transporte_intermunicipal_art284 / transporte_urbano_ferro_hidro_art285 / agencia_turismo_art288
 // — condições detalhadas acima. Não redeclarar aqui.
  saf_futebol_art292: {
    titulo: 'Regime específico (SAF — futebol)',
    itens: [
      { id: 'reg', texto: 'Capítulo próprio (arts. 292–299) — forma societária SAF; não é redutor/híbrido padrão.', autoFlag: null },
    ],
    rodapeCalculo: 'Sem simulação automática neste relatório.',
  },
  zfm_art439: {
    titulo: 'Regime específico (ZFM / ALC)',
    itens: [
      { id: 'reg', texto: 'Capítulo próprio (art. 439+) — não é redutor/híbrido padrão. Análise manual.', autoFlag: null },
    ],
    rodapeCalculo: 'Sem simulação automática neste relatório.',
  },
};

const SEM_BLOCO_CONDICOES = new Set(['comercio_geral', 'industria', 'servico_geral']);

/**
 * Qual perfil alimentar o bloco de condições no PDF.
 * Art. 127 mista: prioriza checklist 127 mesmo se o cabeçalho for comércio.
 */
function perfilIdParaCondicoes(dados) {
  if (dados?.riscoArt127AtividadeDiversa) return 'profissao_art127';
  const id = dados?.enquadramento?.perfilId || null;
  if (!id || SEM_BLOCO_CONDICOES.has(id)) return null;
  if (!CONDICOES_POR_PERFIL[id]) return null;
  return id;
}

/**
 * Resolve itens com flag (só dados — sem HTML).
 * @returns {null|{ perfilId: string, titulo: string, itens: object[], notaExtra?: string, rodapeCalculo?: string, art127Mista?: object }}
 */
function resolverCondicoesRedutor(dados) {
  const perfilId = perfilIdParaCondicoes(dados);
  if (!perfilId) return null;
  const base = CONDICOES_POR_PERFIL[perfilId];
  if (!base) return null;
  const risco127 = !!dados?.riscoArt127AtividadeDiversa;
  const itens = (base.itens || []).map((it) => {
    const flagged = it.autoFlag === 'art127_atividade_diversa' && risco127;
    return {
      id: it.id,
      texto: it.texto,
      autoFlag: it.autoFlag || null,
      flagged,
    };
  });
 // Se o cabeçalho é financeiro mas o CNAE é 6622, reforça o aviso (já está no
  // checklist estático; flagged quando cnaeUsado confirma a ambiguidade).
  if (perfilId === 'servicos_financeiros_art181') {
    const cnae = onlyDigits(dados?.enquadramento?.cnaeUsado || '');
    if (cnae.startsWith('6622')) {
      for (const it of itens) {
        if (it.id === 'cnae6622') it.flagged = true;
      }
    }
  }
  return {
    perfilId,
    titulo: base.titulo,
    itens,
    notaExtra: base.notaExtra || null,
    rodapeCalculo: base.rodapeCalculo || null,
    art127Mista: risco127 ? (dados.art127Mista || null) : null,
  };
}

function mkEspecifico(id, nome, artigos, baseLegal) {
  return {
    id,
    nome,
    artigos,
    baseLegal,
    fatorAliquota: 1,
    creditoAdquirente: true,
    permiteCreditoComprasProprio: true,
    hibridoCompetitivo: false,
    efeitoCredito: 'padrao',
    regimeEspecifico: true,
    simulavel: false,
    desfechoBase: 'regime_especifico_nao_simulavel',
    resumoTecnico:
      `Regime específico (${baseLegal}). Não cabe simular com fatorAliquota — análise manual (base própria / redutores especiais).`,
    exclusoes: null,
  };
}

function onlyDigits(v) {
  return String(v || '').replace(/\D/g, '');
}

function normTxt(s) {
  return String(s || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase();
}

function cnaeDigits(empresa) {
  const principal = onlyDigits(empresa?.cnae_fiscal);
  const secundarios = [];
  let sec = empresa?.cnaes_secundarios;
  if (typeof sec === 'string') {
    try { sec = JSON.parse(sec); } catch (_) { sec = []; }
  }
  if (Array.isArray(sec)) {
    for (const s of sec) {
      const d = onlyDigits(s?.codigo || s?.cnae || s);
      if (d) secundarios.push(d);
    }
  }
  return { principal, secundarios, todos: [principal, ...secundarios].filter(Boolean) };
}

/** Art. 127: CNAE ou frase explícita do rol — nunca keyword ampla (médico ≠ 127). */
function matchArt127(digitosLista, texto) {
  const cat = catalogo();
  const t = normTxt(texto);
  for (const dig of digitosLista) {
    for (const inc of cat.art127_incisos) {
      for (const pref of inc.cnae_prefixos || []) {
        if (dig.startsWith(pref)) {
          return { inciso: inc.inciso, nome: inc.nome, origem: 'cnae', cnaeUsado: dig };
        }
      }
    }
  }
  for (const inc of cat.art127_incisos) {
    for (const fr of inc.frases || []) {
      if (t.includes(normTxt(fr))) {
        return { inciso: inc.inciso, nome: inc.nome, origem: 'frase_explicita', cnaeUsado: digitosLista[0] || null };
      }
    }
  }
  return null;
}

function matchCnaeRegra(digitosLista, opts = {}) {
  const soEspecificos = !!opts.soEspecificos;
  const genericos = new Set(['servico_geral', 'comercio_geral', 'industria']);
  const regras = [...(catalogo().cnae_regras || [])].sort((a, b) => {
    if (b.prioridade !== a.prioridade) return b.prioridade - a.prioridade;
    const la = Math.max(...(a.prefixos || []).map((p) => p.length), 0);
    const lb = Math.max(...(b.prefixos || []).map((p) => p.length), 0);
    return lb - la;
  });
  for (const dig of digitosLista) {
    for (const regra of regras) {
      if (soEspecificos && genericos.has(regra.perfil)) continue;
      for (const pref of regra.prefixos || []) {
        if (dig.startsWith(pref)) {
          return {
            perfilId: regra.perfil,
            cnaeUsado: dig,
            confirmacaoAnexo: regra.confirmacaoAnexo || null,
          };
        }
      }
    }
  }
  return null;
}

/** Cache IBGE digitos → { secao, descricao }. */
let _ibgeMap = null;
let _ibgePromise = null;

async function ensureIbgeCache() {
  if (_ibgeMap) return _ibgeMap;
  if (_ibgePromise) return _ibgePromise;
  _ibgePromise = (async () => {
    const { poolReferencia } = require('../../config/database');
    const { rows } = await poolReferencia.query(
      `SELECT sub.codigo, sub.descricao, sec.codigo AS secao
         FROM cnae_subclasses sub
         JOIN cnae_classes cl ON cl.id = sub.classe_id
         JOIN cnae_grupos gr ON gr.id = cl.grupo_id
         JOIN cnae_divisoes div ON div.id = gr.divisao_id
         JOIN cnae_secoes sec ON sec.id = div.secao_id`
    );
    const map = new Map();
    for (const r of rows) {
      const dig = onlyDigits(r.codigo);
      if (!dig) continue;
      map.set(dig, { secao: String(r.secao || '').toUpperCase(), descricao: String(r.descricao || '') });
    }
    _ibgeMap = map;
    return map;
  })();
  try {
    return await _ibgePromise;
  } catch (err) {
    _ibgePromise = null;
    throw err;
  }
}

function lookupIbge(digitos) {
  if (!_ibgeMap) return null;
  const dig = onlyDigits(digitos);
  if (!dig) return null;
  return _ibgeMap.get(dig) || null;
}

/** Testes / fixtures — substitui o mapa em memória. */
function setIbgeCacheForTest(entries) {
  const map = new Map();
  for (const [k, v] of Object.entries(entries || {})) {
    const dig = onlyDigits(k);
    if (!dig) continue;
    map.set(dig, {
      secao: String(v.secao || '').toUpperCase(),
      descricao: String(v.descricao || ''),
    });
  }
  _ibgeMap = map;
  _ibgePromise = Promise.resolve(map);
}

function clearIbgeCacheForTest() {
  _ibgeMap = null;
  _ibgePromise = null;
}

/**
 * Camada 3 — descrição oficial indica prestação de serviço (mesmo sob seção C/G).
 * Não inventa redutor — só perfil genérico servico_geral.
 */
function descricaoIndicaServico(descricao) {
  const t = normTxt(descricao);
  if (!t) return false;
  if (/^servicos?\s+de\b/.test(t) || /^servico\s+de\b/.test(t)) return true;
  if (/\bservicos?\s+de\b/.test(t)) return true;
  const kws = [
    'manutencao', 'reparacao', 'reparo', 'lanternagem', 'funilaria',
    'corte e dobra',
  ];
  return kws.some((k) => t.includes(k));
}

function perfilPorSecaoIbge(secao) {
  const s = String(secao || '').toUpperCase();
  if (s === 'C') return 'industria';
  if (s === 'G') return 'comercio_geral';
  if (s === 'F') return 'servico_geral';
  if (['M', 'N', 'J', 'S', 'P', 'Q', 'R', 'I', 'K', 'L', 'O'].includes(s)) return 'servico_geral';
  if (s === 'H') return 'servico_geral'; // transporte genérico; regras específicas já passaram
  return null;
}

/**
 * Camada 3: natureza inteligível (serviço × indústria × comércio).
 * @returns {{ perfilId: string, origem: string }|null}
 */
function naturezaInteligente({ secao, descricaoIbge, descricaoCadastro }) {
  const desc = descricaoIbge || descricaoCadastro || '';
  if (descricaoIndicaServico(desc)) {
    return { perfilId: 'servico_geral', origem: 'ibge_natureza_desc' };
  }
  const porSecao = perfilPorSecaoIbge(secao);
  if (porSecao) return { perfilId: porSecao, origem: 'ibge_secao' };
  return null;
}

/** Resolve perfil genérico: IBGE → natureza; senão prefixo catálogo (fallback). */
function resolverGenerico(dig, opts = {}) {
  const ibge = opts.ibge || lookupIbge(dig) || null;
  const descCad = String(opts.descricao || '');
  const nat = naturezaInteligente({
    secao: opts.secao || ibge?.secao,
    descricaoIbge: ibge?.descricao,
    descricaoCadastro: descCad,
  });
  if (nat && PERFIS[nat.perfilId]) {
    return {
      perfilId: nat.perfilId,
      origem: nat.origem,
      cnaeUsado: dig,
      confirmacaoAnexo: null,
      ibgeSecao: ibge?.secao || opts.secao || null,
      ibgeDescricao: ibge?.descricao || null,
    };
  }
  // Fallback: prefixos genéricos do JSON (só se não houve hit IBGE de seção)
  const regraGen = matchCnaeRegra([dig], { soEspecificos: false });
  if (regraGen && ['servico_geral', 'comercio_geral', 'industria'].includes(regraGen.perfilId)) {
    return {
      perfilId: regraGen.perfilId,
      origem: 'cnae_prefixo',
      cnaeUsado: dig,
      confirmacaoAnexo: null,
      ibgeSecao: ibge?.secao || null,
      ibgeDescricao: ibge?.descricao || null,
    };
  }
  return null;
}

function montarNaoMapeado(empresa, meta = {}) {
  const { principal } = cnaeDigits(empresa);
  const atividade = empresa?.cnae_fiscal_descricao || '';
  const fantasia = empresa?.nome_fantasia || empresa?.razao_social || '';
  return {
    desfecho: 'nao_mapeado',
    perfilId: null,
    perfilNome: 'Não mapeado — enquadramento pendente',
    artigos: [],
    artigosLabel: '—',
    baseLegal: null,
    fatorAliquota: null,
    reducaoPct: null,
    aliquotaReferencia: require('./reforma-simulacao.service').aliquotaReferenciaPadrao(),
    aliquotaEfetiva: null,
    creditoAdquirente: null,
    permiteCreditoComprasProprio: null,
    hibridoCompetitivo: null,
    efeitoCredito: null,
    regimeEspecifico: false,
    simulavel: false,
    resumoTecnico:
      'Esta atividade ainda não está no catálogo da LC 214 do motor. O PDF não é gerado com alíquota cheia por padrão — cadastre o perfil e regenere.',
    exclusoes: null,
    origem: meta.origem || 'nao_mapeado',
    confianca: 'baixa',
    cnaeUsado: principal || meta.cnaeUsado || null,
    statusAliquotaRef: 'estimativa',
    naoMapeado: {
      cnae: principal || null,
      atividade,
      nomeFantasia: fantasia,
      sugestao:
        'Informar o regime da LC 214 (artigo) desta atividade para incluirmos no catálogo. Enquanto isso, o documento fica bloqueado.',
    },
  };
}

function montarResultado(perfil, meta) {
  const ref = require('./reforma-simulacao.service').aliquotaReferenciaPadrao();
  let fator = Number(perfil.fatorAliquota);
  let efetivaTotal;
  let efetivaCbs;
  let efetivaIbs;
  let reducaoPct;
 // Alíquota própria (ex. art. 233): não inventar "redutor %" a partir do fator derivado.
  if (perfil.aliquotaEfetivaTotal != null && Number.isFinite(Number(perfil.aliquotaEfetivaTotal))) {
    efetivaTotal = Math.round(Number(perfil.aliquotaEfetivaTotal) * 100) / 100;
    if (!Number.isFinite(fator)) fator = efetivaTotal / ref.total;
    efetivaCbs = Math.round(ref.cbs * (efetivaTotal / ref.total) * 100) / 100;
    efetivaIbs = Math.round((efetivaTotal - efetivaCbs) * 100) / 100;
    reducaoPct = 0;
  } else {
    efetivaTotal = Math.round(ref.total * fator * 100) / 100;
    efetivaCbs = Math.round(ref.cbs * fator * 100) / 100;
    efetivaIbs = Math.round(ref.ibs * fator * 100) / 100;
    reducaoPct = fator < 1 ? Math.round((1 - fator) * 100) : 0;
  }

  let desfecho = perfil.desfechoBase || 'enquadrado_sem_redutor';
  if (!perfil.simulavel && perfil.regimeEspecifico) {
    desfecho = 'regime_especifico_nao_simulavel';
  }

  return {
    desfecho,
    perfilId: perfil.id,
    perfilNome: perfil.nome,
    artigos: perfil.artigos,
    artigosLabel: perfil.artigos.map((a) => `art. ${a}`).join(', '),
    baseLegal: perfil.baseLegal,
    fatorAliquota: fator,
    reducaoPct,
    aliquotaReferencia: ref,
    aliquotaEfetiva: { cbs: efetivaCbs, ibs: efetivaIbs, total: efetivaTotal },
    creditoAdquirente: perfil.creditoAdquirente,
    permiteCreditoComprasProprio: perfil.permiteCreditoComprasProprio,
    hibridoCompetitivo: perfil.hibridoCompetitivo,
    efeitoCredito: perfil.efeitoCredito || 'padrao',
    regimeEspecifico: !!perfil.regimeEspecifico,
    simulavel: perfil.simulavel !== false,
    resumoTecnico: perfil.resumoTecnico,
    exclusoes: perfil.exclusoes,
    origem: meta.origem,
    confianca: meta.confianca,
    cnaeUsado: meta.cnaeUsado,
    statusAliquotaRef: 'estimativa',
    confirmacaoAnexo: meta.confirmacaoAnexo || perfil.confirmacaoAnexo || null,
    art127Inciso: meta.art127Inciso || null,
    art127Nome: meta.art127Nome || null,
    condicaoPJUniprofissional: !!perfil.condicaoPJUniprofissional,
    redutorArt127Aplicavel: perfil.condicaoPJUniprofissional ? true : null,
    operacaoImovel: perfil.operacaoImovel || null,
    naoMapeado: null,
  };
}

/**
 * @param {object} empresa
 * @param {{ overridePerfil?: string|null }} [opts]
 */
function classificarEmpresa(empresa, opts = {}) {
  if (opts.overridePerfil && PERFIS[opts.overridePerfil]) {
    return montarResultado(PERFIS[opts.overridePerfil], {
      origem: 'manual',
      cnaeUsado: onlyDigits(empresa?.cnae_fiscal) || null,
      confianca: 'alta',
    });
  }

  const { principal, todos } = cnaeDigits(empresa);
  const texto = [empresa?.cnae_fiscal_descricao, empresa?.nome_fantasia, empresa?.razao_social]
    .filter(Boolean)
    .join(' | ');

  // 1) Art. 127 — lista explícita (antes de saúde só se CNAE/frase do rol; saúde humana não está no rol)
  const a127 = matchArt127(todos, texto);
  // Camada 1: só regras específicas (não comércio/indústria/serviço genéricos)
  const regraCnae = matchCnaeRegra(todos, { soEspecificos: true });
  if (regraCnae && regraCnae.perfilId === 'saude_art130') {
    return montarResultado(PERFIS.saude_art130, {
      origem: 'cnae',
      cnaeUsado: regraCnae.cnaeUsado,
      confianca: 'alta',
      confirmacaoAnexo: 'nbs_anexo_iii',
    });
  }
  if (a127 && PERFIS.profissao_art127) {
    return montarResultado(PERFIS.profissao_art127, {
      origem: a127.origem,
      cnaeUsado: a127.cnaeUsado || principal,
      confianca: a127.origem === 'cnae' ? 'alta' : 'media',
      art127Inciso: a127.inciso,
      art127Nome: a127.nome,
    });
  }

  if (regraCnae && PERFIS[regraCnae.perfilId]) {
    const p = PERFIS[regraCnae.perfilId];
    const confianca = (p.confirmacaoAnexo || regraCnae.confirmacaoAnexo) ? 'media' : 'alta';
    return montarResultado(p, {
      origem: 'cnae',
      cnaeUsado: regraCnae.cnaeUsado,
      confianca,
      confirmacaoAnexo: regraCnae.confirmacaoAnexo || p.confirmacaoAnexo || null,
    });
  }

  // Texto: saúde / educação (quando CNAE não decidiu regime específico)
  const t = normTxt(texto);
  if (t.includes('consorcio') || t.includes('consórcio')) {
    return montarResultado(PERFIS.servicos_financeiros_art181, {
      origem: 'descricao',
      cnaeUsado: principal,
      confianca: 'media',
    });
  }
  if (textoIndicaSaudeHumana(t, principal)) {
    return montarResultado(PERFIS.saude_art130, {
      origem: 'descricao',
      cnaeUsado: principal,
      confianca: 'media',
      confirmacaoAnexo: 'nbs_anexo_iii',
    });
  }
  const educFrases = [
    'educacao infantil', 'ensino fundamental', 'ensino medio', 'ensino superior',
    'escola ', 'faculdade', 'curso tecnico', 'creche',
  ];
  if (!cnaeEhComercio(principal) && educFrases.some((f) => t.includes(f))) {
    return montarResultado(PERFIS.educacao_art129, {
      origem: 'descricao',
      cnaeUsado: principal,
      confianca: 'media',
      confirmacaoAnexo: 'nbs_anexo_ii',
    });
  }

  // camada 2–3: IBGE + natureza (CNAE principal)
  const gen = resolverGenerico(principal, {
    descricao: empresa?.cnae_fiscal_descricao || '',
  });
  if (gen && PERFIS[gen.perfilId]) {
    return montarResultado(PERFIS[gen.perfilId], {
      origem: gen.origem,
      cnaeUsado: gen.cnaeUsado || principal,
      confianca: gen.origem === 'cnae_prefixo' ? 'media' : 'alta',
      confirmacaoAnexo: null,
    });
  }

  // Sem fallback por Anexo do Simples e sem perfil generico — bloqueia.
  return montarNaoMapeado(empresa, { cnaeUsado: principal });
}

/**
 * Classifica UM CNAE isolado (sem razão social / fantasia da empresa).
 * Camadas: (1) catálogo específico LC 214 → (2) IBGE → (3) natureza.
 * @param {string} digitosCnae
 * @param {{ descricao?: string, secao?: string, ibge?: { secao?: string, descricao?: string } }} [opts]
 */
function classificarCnaeDigito(digitosCnae, opts = {}) {
  const dig = onlyDigits(digitosCnae);
  if (!dig) {
    return montarNaoMapeado({ cnae_fiscal: '' }, { cnaeUsado: null });
  }
  const lista = [dig];
  // Só descrição do próprio CNAE — nunca razão/fantasia (anti-contaminação)
  const texto = String(opts.descricao || '');

 // Art. 127 só por prefixo do CNAE — frases ficam em classificarEmpresa (anti-contaminação)
  const a127 = matchArt127(lista, '');
  const regraCnae = matchCnaeRegra(lista, { soEspecificos: true });
  if (regraCnae && regraCnae.perfilId === 'saude_art130') {
    return montarResultado(PERFIS.saude_art130, {
      origem: 'cnae',
      cnaeUsado: dig,
      confianca: 'alta',
      confirmacaoAnexo: 'nbs_anexo_iii',
    });
  }
  if (a127 && PERFIS.profissao_art127) {
    return montarResultado(PERFIS.profissao_art127, {
      origem: a127.origem === 'frase_explicita' ? 'cnae_desc' : a127.origem,
      cnaeUsado: dig,
      confianca: a127.origem === 'cnae' ? 'alta' : 'media',
      art127Inciso: a127.inciso,
      art127Nome: a127.nome,
    });
  }

  if (regraCnae && PERFIS[regraCnae.perfilId]) {
    const p = PERFIS[regraCnae.perfilId];
    const confianca = (p.confirmacaoAnexo || regraCnae.confirmacaoAnexo) ? 'media' : 'alta';
    return montarResultado(p, {
      origem: 'cnae',
      cnaeUsado: dig,
      confianca,
      confirmacaoAnexo: regraCnae.confirmacaoAnexo || p.confirmacaoAnexo || null,
    });
  }

  // Descrição do CNAE (não da empresa): saúde / educação
  const t = normTxt(texto);
  if (t.includes('consorcio') || t.includes('consórcio')) {
    return montarResultado(PERFIS.servicos_financeiros_art181, {
      origem: 'cnae_desc',
      cnaeUsado: dig,
      confianca: 'media',
    });
  }
  if (textoIndicaSaudeHumana(t, dig)) {
    return montarResultado(PERFIS.saude_art130, {
      origem: 'cnae_desc',
      cnaeUsado: dig,
      confianca: 'media',
      confirmacaoAnexo: 'nbs_anexo_iii',
    });
  }
  const educFrases = [
    'educacao infantil', 'ensino fundamental', 'ensino medio', 'ensino superior',
    'escola ', 'faculdade', 'curso tecnico', 'creche',
  ];
  if (!cnaeEhComercio(dig) && educFrases.some((f) => t.includes(f))) {
    return montarResultado(PERFIS.educacao_art129, {
      origem: 'cnae_desc',
      cnaeUsado: dig,
      confianca: 'media',
      confirmacaoAnexo: 'nbs_anexo_ii',
    });
  }

 // IBGE + natureza (não inventa redutor)
  const gen = resolverGenerico(dig, {
    descricao: texto,
    secao: opts.secao,
    ibge: opts.ibge,
  });
  if (gen && PERFIS[gen.perfilId]) {
    return montarResultado(PERFIS[gen.perfilId], {
      origem: gen.origem,
      cnaeUsado: dig,
      confianca: gen.origem === 'cnae_prefixo' ? 'media' : 'alta',
      confirmacaoAnexo: null,
    });
  }

  return montarNaoMapeado({ cnae_fiscal: dig, cnae_fiscal_descricao: texto }, { cnaeUsado: dig });
}

function mapaDescricoesCnae(empresa) {
  const map = Object.create(null);
  const principal = onlyDigits(empresa?.cnae_fiscal);
  if (principal && empresa?.cnae_fiscal_descricao) {
    map[principal] = String(empresa.cnae_fiscal_descricao);
  }
  let sec = empresa?.cnaes_secundarios;
  if (typeof sec === 'string') {
    try { sec = JSON.parse(sec); } catch (_) { sec = []; }
  }
  if (Array.isArray(sec)) {
    for (const s of sec) {
      const d = onlyDigits(s?.codigo || s?.cnae || s);
      if (!d) continue;
      const desc = s?.descricao || s?.nome || s?.cnae_descricao || '';
      if (desc && !map[d]) map[d] = String(desc);
    }
  }
  return map;
}

/**
 * Uma linha por CNAE do cadastro (principal + secundários), deduplicada.
 * Preferência de descrição: IBGE oficial > cadastro da empresa.
 * @returns {Array<object>}
 */
function classificarCnaes(empresa) {
  const { principal, todos } = cnaeDigits(empresa);
  const descs = mapaDescricoesCnae(empresa);
  const seen = new Set();
  const out = [];
  for (const dig of todos) {
    if (!dig || seen.has(dig)) continue;
    seen.add(dig);
    const ibge = lookupIbge(dig);
    const desc = (ibge && ibge.descricao) || descs[dig] || '';
    const enq = classificarCnaeDigito(dig, {
      descricao: descs[dig] || '',
      ibge: ibge || undefined,
      secao: ibge?.secao,
    });
    const fator = enq.fatorAliquota;
    out.push({
      ...enq,
      cnae: dig,
      descricao: desc,
      principal: dig === principal,
      temRedutor: fator != null && Number(fator) < 1 && Number(fator) >= 0,
      ibgeSecao: ibge?.secao || null,
    });
  }
  return out;
}

/**
 * Família de receita proxy por perfil LC 214 (notas sem NBS/CNAE por item).
 * NÃO usar “tem redutor ⇒ só NFS-e” — restaurante/bens com redutor faturam NFC-e/NF-e.
 *
 * @returns {'merc'|'serv'|'ambos'}
 */
function familiaReceitaParaPerfil(perfilId) {
  const id = String(perfilId || '');
  // Bens / comércio / indústria (NF-e I/II) — inclusive com redutor NCM
  const merc = new Set([
    'comercio_geral',
    'industria',
    'alimentos_art135',
    'higiene_art136',
    'produtos_agropecuarios_art137',
    'insumos_agropecuarios_art138',
    'medicamentos_art133',
    'dispositivos_medicos_art131',
    'dispositivos_acessibilidade_art132',
    'cesta_basica_art125',
    'horticolas_art148',
    'combustiveis_art172',
    'imovel_venda_art252',
    'imovel_locacao_art252',
  ]);
  if (merc.has(id)) return 'merc';

  // Prestação típica de serviço (NFS-e)
  const serv = new Set([
    'servico_geral',
    'profissao_art127',
    'educacao_art129',
    'saude_art130',
    'producoes_artisticas_art139',
    'comunicacao_institucional_art140',
    'atividades_desportivas_art141',
    'soberania_art142',
    'transporte_coletivo_urbano_art157',
    'transporte_intermunicipal_art284',
    'transporte_urbano_ferro_hidro_art285',
    'servicos_financeiros_art181',
    'planos_saude_art234',
    'intermediacao_planos_art240',
    'bens_imoveis_art251',
    'imovel_corretagem_art252',
    'imovel_administracao_art252',
    'construcao_civil_art252',
    'reabilitacao_urbana_art158',
    'agencia_turismo_art288',
  ]);
  if (serv.has(id)) return 'serv';

  // Operam com NFC-e/NF-e e/ou NFS-e conforme o caso (restaurante pode ser só comércio)
  if (id === 'restaurante_bar' || id === 'hotelaria') return 'ambos';

  // Heurística residual (ids novos): nunca mentir “sem receita” se há fat em qualquer família
  if (id.includes('servico') || id.includes('saude') || id.includes('educacao') || id.includes('construcao')) return 'serv';
  if (id.includes('comercio') || id.includes('industria') || id.includes('alimento')) return 'merc';
  return 'ambos';
}

/**
 * Proxy “tem faturamento nessa atividade” (notas sem NBS).
 * @param {object} enqLinha — resultado de classificarCnaeDigito / linha de classificarCnaes
 * @param {{ I?: number, II?: number, servico?: number }} porFamilia
 */
function perfilTemReceitaProxy(enqLinha, porFamilia) {
  const pf = porFamilia || { I: 0, II: 0, servico: 0 };
  const merc = (Number(pf.I) || 0) + (Number(pf.II) || 0);
  const serv = Number(pf.servico) || 0;
  const fam = familiaReceitaParaPerfil(enqLinha?.perfilId);
  if (fam === 'merc') return merc > 0;
  if (fam === 'serv') return serv > 0;
  return merc > 0 || serv > 0;
}

/** Perfil reivindica o pool de notas mercadoria (I/II) ou serviço. */
function perfilReivindicaPool(enqLinha, pool, porFamilia) {
  const pf = porFamilia || { I: 0, II: 0, servico: 0 };
  const merc = (Number(pf.I) || 0) + (Number(pf.II) || 0);
  const serv = Number(pf.servico) || 0;
  const fam = familiaReceitaParaPerfil(enqLinha?.perfilId);
  if (pool === 'merc') return merc > 0 && (fam === 'merc' || fam === 'ambos');
  if (pool === 'serv') return serv > 0 && (fam === 'serv' || fam === 'ambos');
  return false;
}

/**
 * Peso de receita REAL por CNAE (emissão: código de serviço + CFOP),
 * quando disponível. Chave = CNAE só dígitos; valor = R$ na janela usada pelo chamador
 * (reusa `atividadesEmissaoServico`/`atividadesEmissaoComercio`, escopo RBT12).
 * `null`/objeto vazio ⇒ motor cai 100% no proxy de família (comportamento anterior).
 */
function pesoReceitaCnae(receitaPorCnae, cnae) {
  if (!receitaPorCnae) return null;
  const dig = onlyDigits(cnae);
  if (!dig) return null;
  const v = Number(receitaPorCnae[dig]);
  return Number.isFinite(v) ? v : 0;
}

/**
 * Cruza candidatos LC 214 × notas → ativo | órfão | ambíguo.
 * Órfão (sem receita / secundário na mesma família) não alimenta fator/reco.
 * Mesma família de nota + vários CNAEs → prioriza quem **realmente emitiu**
 * (`opts.receitaPorCnae`); sem esse dado, cai no cadastro (principal
 * ou primeiro) — comportamento anterior, sem regressão.
 *
 * @param {object[]} atividades — classificarCnaes()
 * @param {{ I?: number, II?: number, servico?: number }} porFamilia
 * @param {{ receitaPorCnae?: Object<string, number> }} [opts] — valor real
 *   de emissão por CNAE (dígitos), ex. de `agregarReceitaServicoPorCnae`/`agregarEmissaoComercioPorCnae`.
 * @returns {object[]}
 */
function cruzarAtividadesComNotas(atividades, porFamilia, opts = {}) {
  const receitaPorCnae = opts?.receitaPorCnae || null;
  const rows = (atividades || []).map((a) => {
    const temProxy = perfilTemReceitaProxy(a, porFamilia);
    const pesoReal = pesoReceitaCnae(receitaPorCnae, a.cnae);
    return {
      ...a,
      temReceita: temProxy,
      semReceita: !temProxy,
      status: temProxy ? 'ativo' : 'orfao',
      alertaAmbiguidade: null,
      // null = sem dado de emissão pra este CNAE (preenchido abaixo p/ ativos, com fallback de família)
      receitaEmissao: pesoReal,
    };
  });

  for (const pool of ['merc', 'serv']) {
    const claim = rows.filter(
      (a) => a.status === 'ativo' && perfilReivindicaPool(a, pool, porFamilia),
    );
    if (claim.length <= 1) continue;
 // Entre candidatos da mesma família, quem TEM emissão real vence
    // não o cadastro (principal) cego. Sem emissão em nenhum, mantém o desempate antigo.
    let keeper = null;
    const comReceita = claim.filter((a) => Number(a.receitaEmissao) > 0);
    if (comReceita.length) {
      keeper = comReceita.reduce(
        (m, a) => (Number(a.receitaEmissao) > Number(m.receitaEmissao) ? a : m),
        comReceita[0],
      );
    }
    if (!keeper) keeper = claim.find((a) => a.principal) || claim[0];
    for (const a of claim) {
      if (a === keeper) continue;
      a.status = 'orfao';
      a.temReceita = false;
      a.semReceita = true;
      a.alertaAmbiguidade = comReceita.length ? 'cadastro_ambiguo_emissao_diverge' : 'cadastro_ambiguo_mesma_familia';
    }
  }

 // Peso final por linha ativa — usado por escolherEnquadramentoAtivo pra
  // desempatar entre famílias diferentes (merc × serv) pela receita real, não pelo
  // cadastro. Sem dado de emissão específico do CNAE, cai no total da família (ainda
  // assim melhor que "principal cego": família com mais receita ganha).
  for (const a of rows) {
    if (a.status !== 'ativo' || a.receitaEmissao != null) continue;
    const fam = familiaReceitaParaPerfil(a.perfilId);
    const merc = (Number(porFamilia?.I) || 0) + (Number(porFamilia?.II) || 0);
    const serv = Number(porFamilia?.servico) || 0;
    a.receitaEmissao = fam === 'merc' ? merc : fam === 'serv' ? serv : Math.max(merc, serv);
  }

  return rows;
}

/**
 * Perfil para simOptsBase / reco: CNAE ativo do cruzamento (não classificarEmpresa(todos)).
 *
 * Quando há sinal de receita real diferenciando os ativos (`receitaEmissao`,
 * vindo de `cruzarAtividadesComNotas`), o cabeçalho segue quem **de fato** faturou mais
 * — não o CNAE principal do cadastro por padrão. Sem sinal (todos empatados/zerados,
 * ex. empresa nova sem notas), cai no desempate antigo (principal → sem redutor → 1º).
 *
 * @param {object[]} cruzados — cruzarAtividadesComNotas()
 * @param {object} [empresa]
 * @param {{ overridePerfil?: string|null }} [opts]
 */
function escolherEnquadramentoAtivo(cruzados, empresa, opts = {}) {
  if (opts.overridePerfil && PERFIS[opts.overridePerfil]) {
    return classificarEmpresa(empresa || {}, opts);
  }
  const ativos = (cruzados || []).filter(
    (a) => a
      && a.status === 'ativo'
      && a.desfecho !== 'nao_mapeado'
      && a.desfecho !== 'regime_especifico_nao_simulavel',
  );
  let pick = null;
  if (ativos.length > 1) {
    const maxPeso = Math.max(...ativos.map((a) => Number(a.receitaEmissao) || 0));
    if (maxPeso > 0) {
      const top = ativos.filter((a) => (Number(a.receitaEmissao) || 0) === maxPeso);
      pick = top.find((a) => a.principal) || top[0];
    }
  }
  if (!pick) {
    pick = ativos.find((a) => a.principal)
      || ativos.find((a) => !a.temRedutor)
      || ativos[0]
      || (cruzados || []).find((a) => a.principal)
      || (cruzados || [])[0];
  }
  if (!pick) return classificarEmpresa(empresa || {}, opts);
  // linha de classificarCnaes já é montarResultado + meta
  return { ...pick };
}

/**
 * Filtra perfis simuláveis com receita e fatores distintos (coluna híbrido extra).
 * Se a linha já passou por cruzarAtividadesComNotas (tem `status`), usa só `ativo`
 * — esse `status` agora já é emissão-consciente (receita real por CNAE),
 * então a lista de fatores aqui também reflete o que a empresa realmente faturou,
 * sem precisar duplicar lógica de emissão aqui.
 * @returns {object[]}
 */
function cenariosFatorComReceita(atividades, porFamilia) {
  const comRec = [];
  for (const a of atividades || []) {
    if (!a || a.simulavel === false) continue;
    if (a.fatorAliquota == null || Number.isNaN(Number(a.fatorAliquota))) continue;
    if (a.desfecho === 'nao_mapeado' || a.desfecho === 'regime_especifico_nao_simulavel') continue;
    const tem = a.status != null
      ? a.status === 'ativo'
      : perfilTemReceitaProxy(a, porFamilia);
    if (!tem) continue;
    comRec.push(a);
  }
  const byFator = new Map();
  for (const a of comRec) {
    const k = String(Number(a.fatorAliquota));
    if (!byFator.has(k)) byFator.set(k, a);
  }
  return [...byFator.values()];
}

/** Receita para gatilho emissão por CNAE (mesmo órfão) ou ativo com proxy. */
function linhaComReceitaAtiva(a) {
  if (!a) return false;
  if (a.desfecho === 'nao_mapeado' || a.desfecho === 'regime_especifico_nao_simulavel') return false;
  // Emissão real no CNAE conta mesmo se o cruzamento marcou órfão (mesma família).
  if (Number(a.receitaEmissao) > 0) return true;
  return a.status === 'ativo' && !!a.temReceita;
}

function ehPerfilArt127Uniprofissional(a) {
  return !!(a && (a.perfilId === 'profissao_art127' || a.condicaoPJUniprofissional));
}

/**
 * LC 214 art. 127 §1º II "d": detecta PJ com atividade diversa + receita
 * (só art. 127; não −60%/−50%/−70%). **Só alerta** — não altera fator/cálculo.
 * @returns {{ risco: boolean, ativProf?: object, ativDiversa?: object }}
 */
function avaliarRiscoArt127AtividadeDiversa(cruzados) {
  const comRec = (cruzados || []).filter(linhaComReceitaAtiva);
  const art127 = comRec.filter(ehPerfilArt127Uniprofissional);
  const diversa = comRec.filter((a) => !ehPerfilArt127Uniprofissional(a));
  if (!art127.length || !diversa.length) {
    return { risco: false };
  }
  const pickMaior = (arr) => arr.reduce(
    (m, a) => ((Number(a.receitaEmissao) || 0) > (Number(m.receitaEmissao) || 0) ? a : m),
    arr[0],
  );
  return {
    risco: true,
    ativProf: pickMaior(art127),
    ativDiversa: pickMaior(diversa),
  };
}

/**
 * Marca risco + dados do card. **Não** mexe em fatorAliquota / simulação.
 * @returns {{ atividades: object[], riscoArt127AtividadeDiversa: boolean, art127Mista: object|null }}
 */
function aplicarTravaArt127Mista(cruzados) {
  const av = avaliarRiscoArt127AtividadeDiversa(cruzados);
  if (!av.risco) {
    return {
      atividades: cruzados || [],
      riscoArt127AtividadeDiversa: false,
      art127Mista: null,
    };
  }
  const labelDiversa = av.ativDiversa?.perfilNome
    || av.ativDiversa?.descricao
    || 'outra atividade';
  return {
    atividades: cruzados || [],
    riscoArt127AtividadeDiversa: true,
    art127Mista: {
      ativProf: av.ativProf?.perfilNome || av.ativProf?.art127Nome || 'profissão art. 127',
      rProf: Number(av.ativProf?.receitaEmissao) || 0,
      cnaeProf: av.ativProf?.cnae || null,
      ativDiversa: labelDiversa,
      rDiversa: Number(av.ativDiversa?.receitaEmissao) || 0,
      cnaeDiversa: av.ativDiversa?.cnae || null,
      perfilDiversaId: av.ativDiversa?.perfilId || null,
    },
  };
}

function listarPerfis() {
  return Object.values(PERFIS).map((p) => ({
    id: p.id,
    nome: p.nome,
    artigos: p.artigos,
    desfechoBase: p.desfechoBase,
    fatorAliquota: p.fatorAliquota,
    simulavel: p.simulavel !== false,
    efeitoCredito: p.efeitoCredito,
  }));
}

/** PDF só quando mapeado e (simulável OU específico com análise). Bloqueio = nao_mapeado. */
function podeGerarPdf(enq) {
  if (!enq || enq.desfecho === 'nao_mapeado') {
    return {
      ok: false,
      erro: 'nao_mapeado',
      payload: enq?.naoMapeado || null,
    };
  }
  return { ok: true };
}

/**
 * Evidência de intermediação de PLANOS de saúde (art. 240).
 * Nunca usa só o CNAE 6622. Discriminadores oficiais: NBS 1.0910.20.00 · cClassTrib 011003.
 * Texto só se for inequívoco (plano + intermediação/corretagem) — "seguro saúde" NÃO entra.
 *
 * @returns {{ ok: boolean, via: null|'nbs'|'cClassTrib'|'descricao' }}
 */
function evidenciaIntermediacaoPlanosSaude({ nbs, cClassTrib, descricao } = {}) {
  const cclass = onlyDigits(cClassTrib);
  if (cclass === '011003' || cclass.endsWith('011003')) {
    return { ok: true, via: 'cClassTrib' };
  }

  const nbsDig = onlyDigits(nbs);
  // 1.0910.20.00 → 109102000 (9 dígitos). Aceita também sem zeros à direita.
  if (nbsDig === '109102000' || nbsDig === '1091020' || nbsDig === '10910200') {
    return { ok: true, via: 'nbs' };
  }

  const t = normTxt(descricao);
  if (!t) return { ok: false, via: null };

  const temPlanoSaude = /planos?\s+(privad[oa]s?\s+)?(de\s+)?(assistencia\s+(a\s+)?)?saude/.test(t)
    || /planos?\s+de\s+saude/.test(t)
    || /assistencia\s+(a\s+)?saude/.test(t)
    || /plano\s+privado\s+de\s+assistencia/.test(t);
  const temIntermed = /intermediacao|corretagem|corretor|comissao|agenciamento/.test(t);
  if (temPlanoSaude && temIntermed) return { ok: true, via: 'descricao' };
  if (/corretagem\s+de\s+planos/.test(t) && /saude/.test(t)) return { ok: true, via: 'descricao' };
  return { ok: false, via: null };
}

/**
 * Enquadra art. 240 se houver evidência; senão null (chamador mantém CNAE).
 * @param {{ nbs?: string, cClassTrib?: string, descricao?: string, cnaeUsado?: string }} opts
 */
function classificarPorEvidenciaNota(opts = {}) {
  const ev = evidenciaIntermediacaoPlanosSaude(opts);
  if (!ev.ok) return null;
  return montarResultado(PERFIS.intermediacao_planos_art240, {
    origem: `evidencia_${ev.via}`,
    cnaeUsado: onlyDigits(opts.cnaeUsado) || null,
    confianca: ev.via === 'descricao' ? 'media' : 'alta',
  });
}

module.exports = {
  PERFIS,
  CONDICOES_POR_PERFIL,
  classificarEmpresa,
  classificarCnaeDigito,
  classificarCnaes,
  cnaeDigits,
  perfilTemReceitaProxy,
  familiaReceitaParaPerfil,
  cruzarAtividadesComNotas,
  escolherEnquadramentoAtivo,
  cenariosFatorComReceita,
  avaliarRiscoArt127AtividadeDiversa,
  aplicarTravaArt127Mista,
  perfilIdParaCondicoes,
  resolverCondicoesRedutor,
  evidenciaIntermediacaoPlanosSaude,
  classificarPorEvidenciaNota,
  ensureIbgeCache,
  lookupIbge,
  setIbgeCacheForTest,
  clearIbgeCacheForTest,
  descricaoIndicaServico,
  naturezaInteligente,
  listarPerfis,
  podeGerarPdf,
  montarNaoMapeado,
};
