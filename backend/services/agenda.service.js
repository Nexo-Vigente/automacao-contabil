/**
 * Service: agenda tributária (ato declaratório + obrigações mensais).
 */
const path = require('path');
const fs = require('fs');
const { poolReferencia: pool } = require('../config/database'); // banco compartilhado (referência)

let _mapeamentoDeclaracoesRegimes = null;

/**
 * Carrega o mapeamento declaração → regimes (data/declaracoes_agenda_por_regime.json).
 * @returns {{ descricao_contem: string, regimes: string[] }[]}
 */
function getMapeamentoDeclaracoesRegimes() {
  if (_mapeamentoDeclaracoesRegimes) return _mapeamentoDeclaracoesRegimes;
  try {
    const filePath = path.join(__dirname, '..', 'data', 'declaracoes_agenda_por_regime.json');
    const raw = fs.readFileSync(filePath, 'utf8');
    const data = JSON.parse(raw);
    _mapeamentoDeclaracoesRegimes = Array.isArray(data.mapeamento) ? data.mapeamento : [];
    return _mapeamentoDeclaracoesRegimes;
  } catch (err) {
    return [];
  }
}

/**
 * Atribui regimes a uma declaração com base na descrição (primeiro match no mapeamento).
 * @param {string} descricao
 * @returns {string[]}
 */
function regimesParaDeclaracao(descricao) {
  const texto = (descricao || '').trim();
  if (!texto) return [];
  const mapeamento = getMapeamentoDeclaracoesRegimes();
  for (const item of mapeamento) {
    const padrao = (item.descricao_contem || '').trim();
    if (padrao && texto.toLowerCase().includes(padrao.toLowerCase())) {
      return Array.isArray(item.regimes) ? [...item.regimes] : [];
    }
  }
  return [];
}

/**
 * Enriquece linhas da aba Declarações com campo regimes (array de regime_tributario).
 */
function enriquecerDeclaracoesComRegimes(rows) {
  if (!Array.isArray(rows)) return rows;
  return rows.map((row) => {
    const origemAba = row.origem_aba || 'tributos';
    if (origemAba !== 'declaracoes') return row;
    return { ...row, regimes: regimesParaDeclaracao(row.descricao) };
  });
}

const MESES_PT = [
  'Janeiro', 'Fevereiro', 'Março', 'Abril', 'Maio', 'Junho',
  'Julho', 'Agosto', 'Setembro', 'Outubro', 'Novembro', 'Dezembro',
];

/** Último dia ÚTIL do mês (pula sábado/domingo; feriados nacionais não são considerados). */
function ultimoDiaUtil(year, month) {
  const d = new Date(Number(year), Number(month), 0); // último dia do mês (month 1-based)
  while (d.getDay() === 0 || d.getDay() === 6) {
    d.setDate(d.getDate() - 1);
  }
  return d.getDate();
}

/**
 * Lembrete fixo de ISS (guia municipal) para Lucro Presumido/Real.
 * O ISS é imposto municipal (LC 116/2003) e NÃO consta na planilha CORAT da Receita;
 * injetamos uma linha sintética no dia 5 para o contador lembrar de emitir a guia do LP/LR.
 * (No Simples o ISS já está dentro do DAS — por isso só LP/LR.)
 */
function linhaIssMunicipal(year, month) {
  const mm = String(month).padStart(2, '0');
  let refMes = Number(month) - 1;
  let refAno = Number(year);
  if (refMes < 1) { refMes = 12; refAno -= 1; }
  return {
    id: 'iss-municipal',
    year: Number(year),
    month: Number(month),
    dia_vencimento: 5,
    data_entrega: `${year}-${mm}-05`,
    codigo_receita: null,
    grupo_tributo: 'Municipal',
    descricao: 'ISS – Imposto Sobre Serviços (guia municipal — emitir guia do Lucro Presumido/Real)',
    periodo_apuracao: `${MESES_PT[refMes - 1]}/${refAno}`,
    periodicidade: 'Mensal',
    documento_arrecadacao: 'Guia ISS municipal',
    categoria_declaracao: null,
    origem_escrituracao: null,
    fundamentacao_legal: 'LC 116/2003 — imposto municipal (vencimento varia por município; dia 5 = lembrete)',
    fundamentacao_legal_url: 'https://www.planalto.gov.br/ccivil_03/leis/lcp/lcp116.htm',
    anexo_url: null,
    origem_aba: 'declaracoes',
    regimes: ['lucro_presumido', 'lucro_real'],
  };
}

/**
 * Lembrete fixo de Parcelamento — a parcela mensal vence no último dia útil do mês.
 * Vale para quem tem parcelamento ativo cadastrado (o cruzamento por empresa é feito na auditoria).
 */
function linhaParcelamento(year, month) {
  const dia = ultimoDiaUtil(year, month);
  const mm = String(month).padStart(2, '0');
  const dd = String(dia).padStart(2, '0');
  return {
    id: 'parcelamento-rfb',
    year: Number(year),
    month: Number(month),
    dia_vencimento: dia,
    data_entrega: `${year}-${mm}-${dd}`,
    codigo_receita: null,
    grupo_tributo: 'Parcelamento',
    descricao: 'Parcelamento – vencimento da parcela mensal (pagar a guia do parcelamento ativo)',
    periodo_apuracao: `${MESES_PT[Number(month) - 1]}/${year}`,
    periodicidade: 'Mensal',
    documento_arrecadacao: 'Guia de parcelamento',
    categoria_declaracao: null,
    origem_escrituracao: null,
    fundamentacao_legal: 'Parcela mensal de parcelamento RFB/PGFN — vence no último dia útil do mês',
    fundamentacao_legal_url: null,
    anexo_url: null,
    origem_aba: 'declaracoes',
    regimes: ['simples_nacional', 'lucro_presumido', 'lucro_real'],
  };
}

/**
 * Busca o ato declaratório do mês (year, month).
 */
async function getAtoPorMes(year, month) {
  const result = await pool.query(
    `SELECT id, year, month, url, document_ref, conteudo_texto, fetched_at
     FROM ato_declaratorio WHERE year = $1 AND month = $2`,
    [year, month]
  );
  return result.rows[0] || null;
}

/**
 * Lista obrigações da agenda mensal (planilha) do mês.
 * @param {number} year
 * @param {number} month
 * @param {string} [origem] - 'tributos' | 'declaracoes' | omitido = todos
 */
async function getObrigacoesPorMes(year, month, origem) {
  let sql = `SELECT id, year, month, dia_vencimento, codigo_receita, grupo_tributo, descricao, periodo_apuracao,
            periodicidade, documento_arrecadacao, categoria_declaracao, origem_escrituracao, fundamentacao_legal,
            fundamentacao_legal_url, data_entrega, anexo_url, COALESCE(origem_aba, 'tributos') AS origem_aba, created_at
     FROM agenda_mensal WHERE year = $1 AND month = $2`;
  const params = [year, month];
  if (origem === 'tributos' || origem === 'declaracoes') {
    sql += ` AND COALESCE(origem_aba, 'tributos') = $3`;
    params.push(origem);
  }
  sql += ` ORDER BY data_entrega ASC NULLS LAST, id ASC`;
  const result = await pool.query(sql, params);
  const rows = result.rows || [];
  const enriquecidas = enriquecerDeclaracoesComRegimes(rows);
  // Lembretes fixos que não vêm da planilha CORAT (aba Declarações do dashboard):
  // NÃO reordenar o resto — só ISS no início (dia 5) e parcelamento no fim (último dia útil).
  if (origem === 'declaracoes') {
    enriquecidas.unshift(linhaIssMunicipal(year, month)); // ISS municipal (dia 5) — início
    enriquecidas.push(linhaParcelamento(year, month));    // Parcelamento (último dia útil) — fim
  }
  return enriquecidas;
}

/**
 * Lista anos/meses disponíveis (para o filtro).
 */
async function getMesesDisponiveis() {
  const result = await pool.query(
    `SELECT DISTINCT year, month FROM ato_declaratorio
     UNION
     SELECT DISTINCT year, month FROM agenda_mensal
     ORDER BY year DESC, month DESC`
  );
  return result.rows;
}

/**
 * Lista meses do ano atual e do próximo (ex.: 2026 e 2027). Sem anos anteriores.
 * Ordem: Janeiro do ano atual até Dezembro do próximo ano (cronológica).
 */
async function getListaMeses() {
  const now = new Date();
  const startYear = now.getFullYear();
  const endYear = now.getFullYear() + 1;
  const existentes = await pool.query(
    `SELECT DISTINCT year, month FROM ato_declaratorio
     UNION SELECT DISTINCT year, month FROM agenda_mensal`
  );
  const setDisponivel = new Set(existentes.rows.map((r) => `${r.year}-${r.month}`));
  const meses = [];
  for (let y = startYear; y <= endYear; y++) {
    for (let m = 1; m <= 12; m++) {
      meses.push({
        year: y,
        month: m,
        disponivel: setDisponivel.has(`${y}-${m}`),
      });
    }
  }
  return meses;
}

function tituloCurtoDeclaracao(descricao) {
  const linha = (descricao || '').split(/\r?\n/)[0].trim();
  const curto = linha.split('–')[0].split('(')[0].trim();
  if (!curto) return '';
  return curto.length > 80 ? `${curto.slice(0, 78)}…` : curto;
}

function diaDeclaracao(row) {
  if (row?.dia_vencimento != null && row.dia_vencimento !== '') {
    const d = Number(row.dia_vencimento);
    if (d >= 1 && d <= 31) return d;
  }
  const iso = String(row?.data_entrega || '').match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (iso) return Number(iso[3]);
  return null;
}

/**
 * Texto da agenda de DECLARAÇÕES (aba CORAT) — mesmo conteúdo do Dashboard e "Copiar agenda".
 */
async function formatarAgendaDeclaracoesTexto(year, month, dataHoje = '') {
  const rows = await getObrigacoesPorMes(year, month, 'declaracoes');
  const mm = String(month).padStart(2, '0');
  if (!rows.length) {
    return `Sem declarações cadastradas para ${mm}/${year}.${dataHoje ? ` Hoje: ${dataHoje}.` : ''} O contador pode solicitar atualização no painel Agenda.`;
  }
  const itens = rows
    .map((o) => ({
      dia: diaDeclaracao(o),
      titulo: tituloCurtoDeclaracao(o.descricao),
      interessado: o.grupo_tributo || o.categoria_declaracao || '',
      periodo: o.periodo_apuracao || '',
    }))
    .filter((x) => x.dia && x.titulo)
    .sort((a, b) => a.dia - b.dia || a.titulo.localeCompare(b.titulo, 'pt-BR'));

  const linhas = itens.map((x) => {
    const dia = String(x.dia).padStart(2, '0');
    const meta = [x.interessado, x.periodo].filter(Boolean).join(' · ');
    return `dia ${dia} — ${x.titulo}${meta ? ` (${meta})` : ''}`;
  });

  return [
    `Declarações do mês ${mm}/${year} (planilha CORAT — aba Declarações, igual ao Dashboard).${dataHoje ? ` Hoje: ${dataHoje}.` : ''}`,
    `Total: ${itens.length} declarações.`,
    ...linhas,
  ].join('\n');
}

module.exports = {
  getAtoPorMes,
  getObrigacoesPorMes,
  getMesesDisponiveis,
  getListaMeses,
  regimesParaDeclaracao,
  formatarAgendaDeclaracoesTexto,
  tituloCurtoDeclaracao,
  diaDeclaracao,
};
