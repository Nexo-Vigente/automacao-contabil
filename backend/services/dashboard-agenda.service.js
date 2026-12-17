/**
 * Dashboard — agenda Receita (aba Declarações) agrupada por regime.
 * Sem cruzamento com empresas / auditoria (só o calendário oficial + observações).
 */
const path = require('path');
const fs = require('fs');
const agendaService = require('./agenda.service');

const REGRAS_PATH = path.join(__dirname, '..', 'data', 'declaracoes_regras_dashboard.json');

const BLOCOS_REGIME = [
  { id: 'sn', titulo: 'Simples Nacional', regimes: ['simples_nacional'] },
  { id: 'mei', titulo: 'MEI', regimes: ['mei'] },
  { id: 'lp', titulo: 'Lucro Presumido', regimes: ['lucro_presumido'] },
  { id: 'lr', titulo: 'Lucro Real', regimes: ['lucro_real'] },
];

const BLOCO_REGIME_MAP = Object.fromEntries(
  BLOCOS_REGIME.flatMap((b) => b.regimes.map((r) => [r, b.id]))
);

let _regrasCache = null;

function getRegras() {
  if (_regrasCache) return _regrasCache;
  try {
    const raw = fs.readFileSync(REGRAS_PATH, 'utf8');
    _regrasCache = JSON.parse(raw).regras || [];
  } catch {
    _regrasCache = [];
  }
  return _regrasCache;
}

function competenciaRef(anoCalendario, mesCalendario) {
  let y = Number(anoCalendario);
  let m = Number(mesCalendario) - 1;
  if (m < 1) {
    m = 12;
    y -= 1;
  }
  return { ano: y, mes: m, competencia: `${y}${String(m).padStart(2, '0')}` };
}

function descricaoContem(descricao, padrao) {
  return (descricao || '').toLowerCase().includes(String(padrao || '').toLowerCase());
}

function formatDataEntrega(value) {
  if (value == null || value === '') return null;
  if (value instanceof Date && !Number.isNaN(value.getTime())) {
    const d = String(value.getDate()).padStart(2, '0');
    const m = String(value.getMonth() + 1).padStart(2, '0');
    return `${d}/${m}/${value.getFullYear()}`;
  }
  const iso = String(value).trim().match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (iso) return `${iso[3]}/${iso[2]}/${iso[1]}`;
  return null;
}

function prazoCurtoFromRow(row) {
  const fmt = formatDataEntrega(row?.data_entrega);
  if (fmt) {
    const m = fmt.match(/^(\d{2})\/(\d{2})/);
    if (m) return `${m[1]}/${m[2]}`;
  }
  if (row?.dia_vencimento != null && row.dia_vencimento !== '') {
    return String(row.dia_vencimento);
  }
  return '';
}

function prazoSortKey(prazo) {
  const m = String(prazo || '').match(/^(\d{2})\/(\d{2})/);
  if (m) return Number(m[1]) * 100 + Number(m[2]);
  const n = Number(prazo);
  if (!Number.isNaN(n) && n > 0) return n;
  return 9999;
}

function tituloCurto(descricao) {
  const linha = (descricao || '').split(/\r?\n/)[0].trim();
  return linha.length > 56 ? `${linha.slice(0, 54)}…` : linha;
}

function regraParaLinha(descricao, regimeNorm) {
  const regras = getRegras().filter((r) => descricaoContem(descricao, r.descricao_contem));
  if (!regras.length) return null;
  const especifica = regras.find((r) => r.regimes?.includes(regimeNorm));
  if (especifica) return especifica;
  const generica = regras.find((r) => !r.regimes?.length);
  return generica || regras[0];
}

function montarObservacao(regra) {
  if (!regra) return null;
  const partes = [];
  if (regra.condicao) partes.push(regra.condicao);
  if (regra.nota) partes.push(regra.nota);
  if (regra.sem_movimento_obrigatorio === true) {
    partes.push('Obrigatório mesmo sem movimento.');
  } else if (regra.sem_movimento_obrigatorio === 'primeira_competencia') {
    partes.push('Sem movimento → não precisa entregar (exceto 1ª competência, se aplicável).');
  }
  return partes.length ? partes.join(' · ') : null;
}

function montarLinhaFromAgenda(row, blocoId, regimeNorm) {
  const descricao = row.descricao || '';
  const regra = regraParaLinha(descricao, regimeNorm);

  return {
    key: `ag-${row.id}-${blocoId}`,
    agendaId: row.id,
    label: tituloCurto(descricao),
    descricaoAgenda: descricao,
    prazo: prazoCurtoFromRow(row) || '—',
    periodoApuracao: row.periodo_apuracao || '—',
    observacao: montarObservacao(regra),
    periodicidade: regra?.periodicidade || row.periodicidade || null,
    condicional: !!(regra?.condicao || regra?.sem_movimento_obrigatorio === 'primeira_competencia'),
  };
}

function montarBlocosAgenda(agendaRows) {
  const usados = new Set();
  const blocos = [];

  for (const bloco of BLOCOS_REGIME) {
    const linhas = [];
    for (const row of agendaRows || []) {
      const regimes = row.regimes || agendaService.regimesParaDeclaracao(row.descricao);
      if (!regimes.length) continue;
      const regimeBloco = bloco.regimes.find((r) => regimes.includes(r));
      if (!regimeBloco) continue;
      usados.add(row.id);
      linhas.push(montarLinhaFromAgenda(row, bloco.id, regimeBloco));
    }
    if (!linhas.length) continue;
    linhas.sort((a, b) => prazoSortKey(a.prazo) - prazoSortKey(b.prazo));
    blocos.push({
      id: bloco.id,
      titulo: bloco.titulo,
      linhas,
      resumo: { obrigacoes: linhas.length },
    });
  }

  const restantes = (agendaRows || []).filter((r) => !usados.has(r.id));
  if (restantes.length) {
    blocos.push({
      id: 'outros',
      titulo: 'Demais declarações',
      linhas: restantes
        .map((row) => montarLinhaFromAgenda(row, 'outros', null))
        .sort((a, b) => prazoSortKey(a.prazo) - prazoSortKey(b.prazo)),
      resumo: { obrigacoes: restantes.length },
    });
  }

  return blocos;
}

async function getDashboardAgenda(_userId, anoCalendario, mesCalendario) {
  const ano = Number(anoCalendario);
  const mes = Number(mesCalendario);
  if (!ano || mes < 1 || mes > 12) {
    const err = new Error('Ano e mês inválidos.');
    err.status = 400;
    throw err;
  }

  const ref = competenciaRef(ano, mes);
  const agendaDecl = await agendaService.getObrigacoesPorMes(ano, mes, 'declaracoes');
  const blocos = montarBlocosAgenda(agendaDecl);

  return {
    calendario: { ano, mes },
    competenciaRef: ref,
    blocos,
    resumo: {
      linhasAgenda: agendaDecl.length,
      totalBlocos: blocos.length,
      totalLinhas: blocos.reduce((s, b) => s + b.linhas.length, 0),
    },
  };
}

/** Alias público — mesma resposta, sem depender de carteira. */
async function getAgendaPorRegime(anoCalendario, mesCalendario) {
  return getDashboardAgenda(null, anoCalendario, mesCalendario);
}

module.exports = {
  getDashboardAgenda,
  getAgendaPorRegime,
  competenciaRef,
  montarBlocosAgenda,
  BLOCO_REGIME_MAP,
};
