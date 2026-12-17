/**
 * Definição do pipeline e-Social — pró-labore LP (1 sócio, cat. 721/722/723).
 * FGTS: categorias 722/723 → NÃO incide FGTS no pró-labore (MOS).
 */

const STATUS = {
  PENDENTE: 'pendente',
  AGUARDANDO_101: 'aguardando_101',
  SUCESSO: 'sucesso_201',
  ERRO: 'erro',
  DISPENSADO: 'dispensado',
  BLOQUEADO: 'bloqueado',
};

/** Passos fixos de cadastro (FASE A) — uma vez por empresa/sócio */
const PASSOS_CADASTRO = [
  {
    id: 'consulta_nacional',
    ordem: 0,
    fase: 'prep',
    titulo: 'Consultar histórico nacional',
    descricao: 'OBRIGATÓRIO primeiro passo. Consulta a Receita (zero envio), pré-preenche Início contrato/cadIni e dispensa etapas que já têm recibo.',
    eventos: [],
    acoes: ['consultar'],
    regraFgts: null,
  },
  {
    id: 's1000',
    ordem: 1,
    fase: 'cadastro',
    titulo: 'S-1000 — Empregador',
    descricao: 'Cadastro do empregador. nrInsc = CNPJ raiz (8 dígitos).',
    eventos: ['S-1000'],
    acoes: ['gerar_xml', 'transmitir', 'consultar_lote'],
    grupoLote: 1,
  },
  {
    id: 's1005',
    ordem: 2,
    fase: 'cadastro',
    titulo: 'S-1005 — Estabelecimento',
    descricao: 'Estabelecimento matriz do empregador.',
    eventos: ['S-1005'],
    acoes: ['gerar_xml', 'transmitir', 'consultar_lote'],
    grupoLote: 1,
  },
  {
    id: 's1010',
    ordem: 3,
    fase: 'cadastro',
    titulo: 'S-1010 — Rubrica pró-labore (100)',
    descricao: 'Rubrica PROLABORE codRubr 100 + ideTabRubr 0001.',
    eventos: ['S-1010'],
    acoes: ['gerar_xml', 'transmitir', 'consultar_lote'],
    grupoLote: 1,
  },
  {
    id: 's1010_inss',
    ordem: 4,
    fase: 'cadastro',
    titulo: 'S-1010 — Rubrica INSS segurado (843)',
    descricao: 'Desconto INSS 11% do segurado (tpRubr 2, codIncCP 31).',
    eventos: ['S-1010'],
    acoes: ['gerar_xml', 'transmitir', 'consultar_lote'],
    grupoLote: 1,
  },
  {
    id: 's1020',
    ordem: 5,
    fase: 'cadastro',
    titulo: 'S-1020 — Lotação tributária',
    descricao: 'Lotação referenciada no S-1200 (codLotacao).',
    eventos: ['S-1020'],
    acoes: ['gerar_xml', 'transmitir', 'consultar_lote'],
    grupoLote: 1,
  },
  {
    id: 's2300',
    ordem: 6,
    fase: 'cadastro',
    titulo: 'S-2300 — Admissão sócio (TSV)',
    descricao: 'Obrigatório para categorias 721/722/723. Sem FGTS para 722/723.',
    eventos: ['S-2300'],
    acoes: ['gerar_xml', 'transmitir', 'consultar_lote'],
    grupoLote: 2,
    regraFgts: 'Categoria 722/723: sem FGTS. Categoria 721: com FGTS (não é o caso típico LP).',
  },
];

/** Passos mensais (FASE B) — por competência */
function passosMensais(competencia) {
  return [
    {
      id: 'calcular_prolabore',
      ordem: 10,
      fase: 'mensal',
      titulo: 'Calcular pró-labore',
      descricao: 'INSS sócio 11%, patronal 20%, IRRF Lei 15.270/2025. Não gera evento e-Social.',
      eventos: [],
      acoes: ['calcular'],
      competencia,
    },
    {
      id: 'data_pagamento',
      ordem: 11,
      fase: 'mensal',
      titulo: 'Data de pagamento',
      descricao: 'Automática: último dia útil do mês da competência (S-1210 / evtPgtos na mesma competência).',
      eventos: [],
      acoes: ['salvar_data'],
      competencia,
    },
    {
      id: 'l1_transmitir',
      ordem: 12,
      fase: 'mensal',
      titulo: 'S-1200 + S-1210 — Remuneração e pagamentos',
      descricao: `Eventos periódicos no mesmo lote (igual Domínio) — competência ${competencia}.`,
      eventos: ['S-1200', 'S-1210'],
      acoes: ['gerar_xml', 'transmitir'],
      grupoLote: 3,
      competencia,
      regraFgts: 'Pró-labore 722/723: sem bases FGTS no S-1200.',
    },
    {
      id: 'l1_consultar',
      ordem: 13,
      fase: 'mensal',
      titulo: 'Consultar retorno S-1200 + S-1210',
      descricao: 'Aguardar 101 → 201 e salvar nrRecibo de cada evento.',
      eventos: ['S-1200', 'S-1210'],
      acoes: ['consultar_lote'],
      competencia,
    },
    {
      id: 'l2_transmitir',
      ordem: 14,
      fase: 'mensal',
      titulo: 'S-1299 — Fechamento dos eventos periódicos',
      descricao: `Fecha o período ${competencia}. Marque transDCTFWeb para totalizar na DCTFWeb (igual Domínio).`,
      eventos: ['S-1299'],
      acoes: ['gerar_xml', 'transmitir'],
      grupoLote: 3,
      competencia,
    },
    {
      id: 'l2_consultar',
      ordem: 15,
      fase: 'mensal',
      titulo: 'Consultar fechamento S-1299',
      descricao: 'cdResposta 201 no S-1299 = mês fechado no e-Social. DCTFWeb é alimentada pela Receita se transDCTFWeb=S.',
      eventos: ['S-1299'],
      acoes: ['consultar_lote'],
      competencia,
    },
  ];
}

function todosPassos(competencia) {
  return [...PASSOS_CADASTRO, ...passosMensais(competencia)];
}

function passoPorId(id, competencia) {
  return todosPassos(competencia).find((p) => p.id === id) || null;
}

function passoAnterior(id, competencia) {
  const todos = todosPassos(competencia);
  const idx = todos.findIndex((p) => p.id === id);
  return idx > 0 ? todos[idx - 1] : null;
}

/** cdResposta — referência rápida para UI */
const CD_RESPOSTA_LOTE = {
  101: { label: 'Aguardando processamento', cor: 'amarelo', proximo: 'consultar' },
  201: { label: 'Lote processado com sucesso', cor: 'verde', proximo: 'avancar' },
  202: { label: 'Processado com advertências', cor: 'amarelo', proximo: 'avancar' },
  401: { label: 'Lote inválido — preenchimento', cor: 'vermelho', proximo: 'corrigir' },
  402: { label: 'Lote inválido — schema', cor: 'vermelho', proximo: 'corrigir' },
  403: { label: 'Lote inválido — versão', cor: 'vermelho', proximo: 'corrigir' },
  404: { label: 'Lote inválido — certificado', cor: 'vermelho', proximo: 'corrigir' },
  405: { label: 'Lote inválido — vazio', cor: 'vermelho', proximo: 'corrigir' },
  406: { label: 'Totalização em andamento — aguardar', cor: 'amarelo', proximo: 'aguardar' },
  407: { label: 'Empregador não autorizado — cert/procuração', cor: 'vermelho', proximo: 'corrigir' },
};

/** Sequência interna Fase A — cadastramento inicial (MOD § 7.9.7, lote a lote). */
const PASSOS_CADASTRO_ENVIO = ['s1000', 's1005', 's1010', 's1010_inss', 's1020', 's2300'];

/** Ações de alto nível expostas na UI (estilo Domínio). */
const ACOES_DOMINIO = {
  /** Tabelas do empregador (S-1000 → S-1020) — uma vez por empresa. */
  CADASTRO_EMPRESA: 'cadastro_empresa',
  /** Cadastro do sócio (S-2300); exige o cadastro da empresa concluído. */
  CADASTRO_INICIAL: 'cadastramento_inicial',
  EVENTOS_PERIODICOS: 'eventos_periodicos',
  FECHAMENTO: 'fechamento_mensal',
};

module.exports = {
  STATUS,
  PASSOS_CADASTRO,
  PASSOS_CADASTRO_ENVIO,
  ACOES_DOMINIO,
  passosMensais,
  todosPassos,
  passoPorId,
  passoAnterior,
  CD_RESPOSTA_LOTE,
};
