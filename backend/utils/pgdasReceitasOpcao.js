/**
 * Receitas brutas anteriores à opção pelo Simples + janela RBT12 (12 meses antes do PA).
 * Manual PGDAS-D §6.3 · Serpro TRANSDECLARACAO11 — ReceitaBrutaAnterior { pa, valorInterno, valorExterno }.
 */

function onlyDigits(v) {
  return String(v ?? '').replace(/\D/g, '');
}

function numOrZero(v) {
  const n = Number(v);
  return Number.isNaN(n) ? 0 : Math.round(n * 100) / 100;
}

function parsePa(periodo) {
  const s = onlyDigits(periodo).slice(0, 6);
  if (s.length !== 6) return null;
  const n = Number(s);
  return Number.isFinite(n) ? n : null;
}

function paLabel(pa) {
  const s = String(pa);
  if (s.length !== 6) return s;
  return `${s.slice(4, 6)}/${s.slice(0, 4)}`;
}

/** 12 competências imediatamente anteriores ao PA (RBT12 na declaração PGDAS — exclui o PA). */
function listar12MesesAntesPa(periodoApuracao) {
  const pa = parsePa(periodoApuracao);
  if (!pa) return [];
  let ano = Math.floor(pa / 100);
  let mes = pa % 100;
  const out = [];
  for (let i = 0; i < 12; i += 1) {
    mes -= 1;
    if (mes <= 0) {
      mes = 12;
      ano -= 1;
    }
    out.unshift(ano * 100 + mes);
  }
  return out;
}

/**
 * Janela rolante de 12 competências terminando no PA (inclusive).
 * Ex.: PA 202606 → 202507 … 202606. Mês sem movimento = R$ 0 e ocupa slot.
 * Usada no relatório da Reforma (não confundir com listar12MesesAntesPa do PGDAS).
 */
function listar12MesesAtePa(periodoApuracao) {
  const pa = parsePa(periodoApuracao);
  if (!pa) return [];
  let ano = Math.floor(pa / 100);
  let mes = pa % 100;
  const out = [];
  for (let i = 0; i < 12; i += 1) {
    out.unshift(ano * 100 + mes);
    mes -= 1;
    if (mes <= 0) {
      mes = 12;
      ano -= 1;
    }
  }
  return out;
}

/** Competências contínuas de `de` até `ate` (AAAAMM numéricos, inclusive). */
function listarCompetenciasEntre(de, ate) {
  const a = parsePa(de);
  const b = parsePa(ate);
  if (!a || !b || a > b) return [];
  let ano = Math.floor(a / 100);
  let mes = a % 100;
  const fimAno = Math.floor(b / 100);
  const fimMes = b % 100;
  const out = [];
  while (ano < fimAno || (ano === fimAno && mes <= fimMes)) {
    out.push(ano * 100 + mes);
    mes += 1;
    if (mes > 12) {
      mes = 1;
      ano += 1;
    }
  }
  return out;
}

function parseDateIso(v) {
  if (!v) return null;
  const d = new Date(v);
  return Number.isNaN(d.getTime()) ? null : d;
}

/**
 * Competência (AAAAMM numérico) de uma data. Extrai ano-mês da STRING ISO quando possível
 * (evita bug de timezone: `new Date('2025-07-01')` vira jun/2025 em fuso negativo).
 */
function paDeData(v) {
  if (!v) return null;
  const m = String(v).match(/^(\d{4})-(\d{2})/);
  if (m) return Number(m[1]) * 100 + Number(m[2]);
  const d = parseDateIso(v);
  if (!d) return null;
  return d.getUTCFullYear() * 100 + (d.getUTCMonth() + 1);
}

/**
 * Meses do ano-calendário anterior à opção (aba Receitas Anteriores à Opção).
 * Ex.: opção em mar/2024 → jan–dez/2023 (respeitando início de atividade).
 */
function listarMesesAnoAnteriorOpcao(dataOpcaoSimples, dataInicioAtividade = null) {
  const dOpcao = parseDateIso(dataOpcaoSimples);
  if (!dOpcao) return [];

  const anoOpcao = dOpcao.getFullYear();
  const anoAlvo = anoOpcao - 1;
  let mesInicio = 1;

  const dInicio = parseDateIso(dataInicioAtividade);
  if (dInicio) {
    const anoInicio = dInicio.getFullYear();
    if (anoInicio > anoAlvo) return [];
    if (anoInicio === anoAlvo) mesInicio = dInicio.getMonth() + 1;
  }

  const meses = [];
  for (let m = mesInicio; m <= 12; m += 1) {
    const pa = anoAlvo * 100 + m;
    meses.push({ pa, ano: anoAlvo, mes: m, label: paLabel(pa) });
  }
  return meses;
}

function normalizarLinhaReceita(row) {
  const pa = parsePa(row?.pa);
  if (!pa) return null;
  return {
    pa,
    valorInterno: numOrZero(row?.valorInterno),
    valorExterno: numOrZero(row?.valorExterno),
  };
}

function normalizarLinhasReceitas(linhas) {
  if (!Array.isArray(linhas)) return [];
  const map = new Map();
  for (const row of linhas) {
    const norm = normalizarLinhaReceita(row);
    if (norm) map.set(norm.pa, norm);
  }
  return [...map.values()].sort((a, b) => a.pa - b.pa);
}

/**
 * Indica se a aba "Receitas anteriores à opção" costuma ser necessária.
 * Não replica 100% a regra Serpro de ocultar após 12 PA — exibe aviso na UI.
 */
function aplicaReceitasOpcao(empresa) {
  if (!empresa?.opcao_pelo_simples && !empresa?.data_opcao_simples) {
    return { aplica: false, motivo: 'Empresa sem data de opção pelo Simples Nacional cadastrada.' };
  }
  const meses = listarMesesAnoAnteriorOpcao(
    empresa.data_opcao_simples,
    empresa.data_inicio_atividade
  );
  if (!meses.length) {
    return {
      aplica: false,
      motivo: 'Não há meses no ano anterior à opção (verifique data de opção e início de atividade).',
    };
  }
  return {
    aplica: true,
    anoCalendario: meses[0].ano,
    meses,
    dataOpcaoSimples: empresa.data_opcao_simples,
    dataInicioAtividade: empresa.data_inicio_atividade || null,
  };
}

/**
 * Mescla linhas salvas + sugestões para os 12 meses RBT12 de um PA.
 * `cortarAntesDe` (AAAAMM): remove competências anteriores à existência da empresa
 * (T4 — Serpro recusa "receita bruta de período desnecessário" p/ mês pré-abertura).
 */
function montarReceitasBrutas12Meses({ periodoApuracao, linhasSalvas = [], sugestoesPorPa = {}, cortarAntesDe = null }) {
  let pas = listar12MesesAntesPa(periodoApuracao);
  const corte = Number(cortarAntesDe) || null;
  if (corte) pas = pas.filter((pa) => pa >= corte);
  const mapSalvas = new Map(
    normalizarLinhasReceitas(linhasSalvas).map((l) => [l.pa, l])
  );

  const linhas = pas.map((pa) => {
    const salva = mapSalvas.get(pa);
    if (salva) {
      return { ...salva, fonte: 'salvo' };
    }
    const sug = sugestoesPorPa[pa] || sugestoesPorPa[String(pa)] || null;
    return {
      pa,
      valorInterno: numOrZero(sug?.valorInterno),
      valorExterno: numOrZero(sug?.valorExterno),
      fonte: sug ? 'sugestao' : 'zero',
    };
  });

  const rbt12 = linhas.reduce((s, l) => s + l.valorInterno + l.valorExterno, 0);
  return { linhas, rbt12: Math.round(rbt12 * 100) / 100, pas };
}

module.exports = {
  parsePa,
  paLabel,
  paDeData,
  listar12MesesAntesPa,
  listar12MesesAtePa,
  listarCompetenciasEntre,
  listarMesesAnoAnteriorOpcao,
  normalizarLinhaReceita,
  normalizarLinhasReceitas,
  aplicaReceitasOpcao,
  montarReceitasBrutas12Meses,
  numOrZero,
};
