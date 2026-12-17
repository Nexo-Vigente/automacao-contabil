/**
 * Campos de cada evento de cadastro do empregador (S-1000, S-1005, S-1010, S-1020),
 * com a regra do leiaute S-1.3 (XSD + MOS) em linguagem de contador.
 *
 * `editavel` = chave do PUT /empregador-config (o contador escolhe na tela);
 * sem `editavel` = valor fixo da plataforma, com o motivo em `ajuda`.
 * Base de estudo completa: docs/modulos/esocial-leiautes.md.
 */

const CLASS_TRIB = [
  { valor: '01', label: '01 — Simples Nacional, CPP substituída (dentro do DAS)' },
  { valor: '02', label: '02 — Simples Nacional, CPP não substituída (só Anexo IV)' },
  { valor: '03', label: '03 — Simples Nacional, substituída e não substituída (Anexo IV + outro)' },
  { valor: '04', label: '04 — MEI' },
  { valor: '99', label: '99 — Demais pessoas jurídicas (Presumido / Real)' },
];

function camposS1000(cfg) {
  return [
    {
      tag: 'iniValid', label: 'Início no eSocial', editavel: 'iniValid', tipo: 'mes', valor: cfg.iniValid,
      ajuda: 'Mês a partir do qual estas informações valem (AAAA-MM). Normalmente o mês do primeiro pró-labore ou da primeira folha.',
    },
    {
      tag: 'classTrib', label: 'Classificação tributária', editavel: 'classTrib', tipo: 'opcao', valor: cfg.classTrib, opcoes: CLASS_TRIB,
      ajuda: 'Tabela 08. Define como o eSocial calcula a contribuição patronal (CPP) e os Terceiros.',
    },
    {
      tag: 'indCoop', label: 'Cooperativa', editavel: 'indCoop', tipo: 'opcao', valor: cfg.indCoop,
      opcoes: [
        { valor: '0', label: '0 — Não é cooperativa' },
        { valor: '1', label: '1 — Cooperativa de trabalho' },
        { valor: '2', label: '2 — Cooperativa de produção' },
        { valor: '3', label: '3 — Outras cooperativas' },
      ],
      ajuda: 'Diferente de 0 só se a natureza jurídica for 214-3 (cooperativa).',
    },
    {
      tag: 'indConstr', label: 'Construtora', editavel: 'indConstr', tipo: 'opcao', valor: cfg.indConstr,
      opcoes: [{ valor: '0', label: '0 — Não é construtora' }, { valor: '1', label: '1 — Empresa construtora' }],
      ajuda: 'Construtora exige depois o S-1005 das obras (CNO).',
    },
    {
      tag: 'indDesFolha', label: 'Desoneração da folha', editavel: 'indDesFolha', tipo: 'opcao', valor: cfg.indDesFolha,
      opcoes: [
        { valor: '0', label: '0 — Não aplicável' },
        { valor: '1', label: '1 — Empresa enquadrada (CPRB)' },
        { valor: '2', label: '2 — Município enquadrado' },
      ],
      ajuda: '1 só para classificação 02, 03 ou 99; 2 só para municípios. Nos demais casos, 0.',
    },
    {
      tag: 'indPorte', label: 'Porte ME/EPP', editavel: 'indPorte', tipo: 'opcao', valor: cfg.indPorte,
      opcoes: [{ valor: '', label: 'Não informar' }, { valor: 'S', label: 'S — Microempresa ou EPP' }],
      ajuda: 'Opcional. "S" libera o módulo simplificado do eSocial; não informar se não for ME/EPP.',
    },
    {
      tag: 'indOptRegEletron', label: 'Registro eletrônico de empregados', tipo: 'fixo',
      valor: String(cfg.iniValid || '') >= '2026-01' ? 'não vai no XML' : String(cfg.indOptRegEletron ?? 0),
      ajuda: 'Extinto pela NT S-1.3 nº 07/2026 (produção em 23/11/2026): o eSocial recusa o campo preenchido. Desde 02/01/2026 o registro é só eletrônico.',
    },
  ];
}

function formatarCnae(codigo) {
  const d = String(codigo || '').replace(/\D/g, '').padStart(7, '0');
  return d.length === 7 ? `${d.slice(0, 4)}-${d.slice(4, 5)}/${d.slice(5)}` : d;
}

/**
 * CNAE preponderante: lista com os CNAEs da própria empresa (principal + secundários).
 * Valor salvo fora da lista continua como opção, para nunca sumir da tela.
 */
function campoCnaePrep(cfg, ctx) {
  const ajuda = 'Atividade com mais trabalhadores. Sem empregados, use a atividade principal. Define a alíquota RAT (1%, 2% ou 3%) pela lei.';
  const lista = Array.isArray(ctx.cnaesEmpresa) ? ctx.cnaesEmpresa : [];
  if (!lista.length) {
    return { tag: 'cnaePrep', label: 'CNAE preponderante', editavel: 'cnaePrep', tipo: 'texto', valor: cfg.cnaePrep, mascara: '7 dígitos', ajuda };
  }
  const opcoes = lista.map((c) => ({
    valor: c.codigo,
    label: `${formatarCnae(c.codigo)}${c.principal ? ' (principal)' : ''}${c.descricao ? ` — ${c.descricao}` : ''}`,
  }));
  const atual = String(cfg.cnaePrep || '').replace(/\D/g, '');
  if (atual && !opcoes.some((o) => o.valor === atual)) {
    opcoes.unshift({ valor: atual, label: `${formatarCnae(atual)} (salvo — não está no cadastro da empresa)` });
  }
  if (!atual) opcoes.unshift({ valor: '', label: 'Escolha o CNAE' });
  return { tag: 'cnaePrep', label: 'CNAE preponderante', editavel: 'cnaePrep', tipo: 'opcao', valor: atual, opcoes, ajuda };
}

function camposS1005(cfg, ctx) {
  return [
    {
      tag: 'nrInsc', label: 'Estabelecimento (CNPJ)', tipo: 'fixo', valor: ctx.cnpjFormatado,
      ajuda: 'Tipo 1 = CNPJ completo. CAEPF e obra (CNO) não se aplicam a esta carteira.',
    },
    {
      tag: 'iniValid', label: 'Início no eSocial', tipo: 'fixo', valor: cfg.iniValid,
      ajuda: 'O mesmo início do S-1000 (edite lá).',
    },
    campoCnaePrep(cfg, ctx),
    {
      tag: 'fap', label: 'FAP (Fator Acidentário de Prevenção)', editavel: 'fap', tipo: 'texto', valor: cfg.fap, mascara: '0,5000 a 2,0000',
      ajuda: 'Deixe VAZIO na primeira tentativa: o eSocial usa o FAP publicado da empresa. Só preencha (1,0000) se o eSocial recusar com o erro 1801 "FAP não localizado". Preencher quando a empresa já tem FAP publicado dá o erro 1737 "Campo Fap não pode ser preenchido".',
    },
  ];
}

function camposRubrica(ctx, { codRubr, dscRubr, natRubr, tpRubr, codIncCP, codIncIRRF }) {
  return [
    { tag: 'codRubr', label: 'Código da rubrica', tipo: 'fixo', valor: codRubr, ajuda: 'O S-1200 de cada mês cita este código. Fixo para não quebrar o pró-labore.' },
    { tag: 'ideTabRubr', label: 'Tabela de rubricas', tipo: 'fixo', valor: ctx.ideTabRubr, ajuda: 'Identificador da tabela de rubricas da empresa.' },
    { tag: 'dscRubr', label: 'Descrição', tipo: 'fixo', valor: dscRubr, ajuda: 'Nome da rubrica na folha.' },
    { tag: 'natRubr', label: 'Natureza (Tabela 03)', tipo: 'fixo', valor: natRubr.valor, ajuda: natRubr.ajuda },
    { tag: 'tpRubr', label: 'Tipo', tipo: 'fixo', valor: tpRubr.valor, ajuda: tpRubr.ajuda },
    { tag: 'codIncCP', label: 'Incidência INSS', tipo: 'fixo', valor: codIncCP.valor, ajuda: codIncCP.ajuda },
    { tag: 'codIncIRRF', label: 'Incidência IRRF (Tabela 21)', tipo: 'fixo', valor: codIncIRRF.valor, ajuda: codIncIRRF.ajuda },
    { tag: 'codIncFGTS', label: 'Incidência FGTS', tipo: 'fixo', valor: '00', ajuda: '00 — sócio não tem FGTS.' },
  ];
}

const TABELA04 = require('../../data/esocial/tabela04-fpas-terceiros.json');

function rotuloTerceiros(t) {
  const comp = t.composicao?.length ? ` — ${t.composicao.map((x) => x.charAt(0) + x.slice(1).toLowerCase()).join(' + ')}` : '';
  const grupo = t.grupo ? ` (${t.grupo})` : '';
  return `${t.codigo}${grupo}${comp} · ${t.aliquota}`;
}

/**
 * FPAS e Terceiros como listas da Tabela 04 oficial (eSocial S-1.3, cons. NT 07/2026).
 * Terceiros depende do FPAS escolhido; Simples/MEI (classTrib 01–04) só aceita 0000.
 */
function camposS1020(cfg, ctx) {
  const simples = ['01', '02', '03', '04'].includes(String(cfg.classTrib || ''));
  const opcoesFpas = TABELA04.fpas.map((f) => ({ valor: f.fpas, label: `${f.fpas} — ${f.resumo}` }));
  const atualFpas = String(cfg.fpas || '');
  if (atualFpas && !opcoesFpas.some((o) => o.valor === atualFpas)) {
    opcoesFpas.unshift({ valor: atualFpas, label: `${atualFpas} (salvo — fora da Tabela 04)` });
  }
  const opcoesPor = {};
  for (const f of TABELA04.fpas) {
    opcoesPor[f.fpas] = simples
      ? [{ valor: '0000', label: '0000 — Simples Nacional / MEI: Terceiros dentro do DAS · 0%' }]
      : f.terceiros.map((t) => ({ valor: t.codigo, label: rotuloTerceiros(t) }));
  }
  return [
    { tag: 'codLotacao', label: 'Código da lotação', tipo: 'fixo', valor: ctx.codLotacao, ajuda: 'O S-1200 cita esta lotação. Fixo para não quebrar o pró-labore.' },
    { tag: 'tpLotacao', label: 'Tipo de lotação (Tabela 10)', tipo: 'fixo', valor: '01', ajuda: '01 — atividade econômica da própria empresa. Neste tipo não se informa inscrição.' },
    {
      tag: 'fpas', label: 'FPAS (Tabela 04)', editavel: 'fpas', tipo: 'opcao', valor: atualFpas, opcoes: opcoesFpas,
      ajuda: 'Enquadramento da atividade para o INSS. Comércio, serviços e imobiliárias = 515; indústria = 507; transporte rodoviário = 612. Vale a atividade preponderante (objeto social).',
    },
    {
      tag: 'codTercs', label: 'Código de Terceiros', editavel: 'codTercs', tipo: 'opcao', valor: String(cfg.codTercs || ''),
      dependeDe: 'fpas', opcoesPor,
      ajuda: simples
        ? 'Simples Nacional/MEI (classificação 01 a 04): o eSocial exige 0000 — Terceiros já estão no DAS.'
        : 'Soma das entidades (Salário-Educação, Incra, Senac, Sesc, Sebrae…) que incidem sobre a folha de empregados. Só aparecem os códigos válidos para o FPAS escolhido. Incompatível gera erro 247.',
    },
  ];
}

const EVENTOS = Object.freeze({
  s1000: {
    evento: 'S-1000', titulo: 'Empregador',
    objetivo: 'Cadastra a empresa como empregadora no eSocial. Vem antes de qualquer outro evento.',
    campos: (cfg) => camposS1000(cfg),
  },
  s1005: {
    evento: 'S-1005', titulo: 'Estabelecimento',
    objetivo: 'Cadastra o estabelecimento (o CNPJ), com CNAE preponderante e, se preciso, o FAP.',
    campos: (cfg, ctx) => camposS1005(cfg, ctx),
  },
  s1010: {
    evento: 'S-1010', titulo: 'Rubrica pró-labore',
    objetivo: 'Cadastra a rubrica que o S-1200 usa para informar o pró-labore.',
    campos: (cfg, ctx) => camposRubrica(ctx, {
      codRubr: ctx.codRubr, dscRubr: 'PROLABORE',
      natRubr: { valor: '3508', ajuda: '3508 — pró-labore de sócio/diretor.' },
      tpRubr: { valor: '1', ajuda: '1 — vencimento/provento.' },
      codIncCP: { valor: '11', ajuda: '11 — base de cálculo mensal do INSS.' },
      codIncIRRF: { valor: '11', ajuda: '11 — remuneração mensal (tributável).' },
    }),
  },
  s1010_inss: {
    evento: 'S-1010', titulo: 'Rubrica INSS segurado',
    objetivo: 'Cadastra a rubrica do desconto de 11% de INSS do sócio.',
    campos: (cfg, ctx) => camposRubrica(ctx, {
      codRubr: '843', dscRubr: 'INSS EMPREGADOR',
      natRubr: { valor: '9201', ajuda: '9201 — contribuição previdenciária do segurado.' },
      tpRubr: { valor: '2', ajuda: '2 — desconto.' },
      codIncCP: { valor: '31', ajuda: '31 — contribuição descontada do segurado.' },
      codIncIRRF: { valor: '41', ajuda: '41 — dedução: previdência oficial.' },
    }),
  },
  s1020: {
    evento: 'S-1020', titulo: 'Lotação tributária',
    objetivo: 'Cadastra a lotação com FPAS e Terceiros — define a guia do INSS (DCTFWeb).',
    campos: (cfg, ctx) => camposS1020(cfg, ctx),
  },
});

function formatarCnpj(cnpj) {
  const d = String(cnpj || '').replace(/\D/g, '');
  return d.length === 14 ? d.replace(/^(\d{2})(\d{3})(\d{3})(\d{4})(\d{2})$/, '$1.$2.$3/$4-$5') : d;
}

/** Campos de um evento com os valores atuais (cfg da empresa + contexto do XML). */
function camposDoEvento(passoId, cfg, ctx = {}) {
  const def = EVENTOS[passoId];
  if (!def) return null;
  const c = { ...ctx, cnpjFormatado: formatarCnpj(ctx.cnpj), codRubr: ctx.codRubr || '100', ideTabRubr: ctx.ideTabRubr || '0001', codLotacao: ctx.codLotacao || '1' };
  return { passoId, evento: def.evento, titulo: def.titulo, objetivo: def.objetivo, campos: def.campos(cfg, c) };
}

module.exports = { EVENTOS, camposDoEvento, CLASS_TRIB };
