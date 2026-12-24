/**
 * Folha de salários do PGDAS-D: FS12 e, desde 11/2026, o próprio PA.
 *
 * Espelha pgdas-receitas-opcao.service.js, mas para a folha do Fator R:
 * - obterContexto: monta as competências exigidas (salvo + sugestão do pró-labore);
 * - salvar: acumula os meses informados (folha de um mês é fato fixo);
 * - montarParaDeclaracao: entrega folhasSalario[] { pa, valor } ao Serpro.
 *
 * Sugestão vem de empresa_prolabore_mensal (pró-labore + INSS patronal), quando o
 * fluxo do eSocial já tiver a competência; o resto o operador informa manualmente.
 */
const { pool } = require('../../config/database');
const empresasService = require('../../services/empresas.service');
const {
  paLabel,
  parsePa,
  listar12MesesAntesPa,
  listarMesesAno,
  normalizarLinhasFolha,
  montarFolhaDeclaracao,
  montarFolhaPorPas,
  listarCompetenciasFolhaDeclaracao,
  numOrZero,
  prolaboreTransmitido,
} = require('../../utils/pgdasFolhaAnterior');
const { paDeData } = require('../../utils/pgdasReceitasOpcao');

async function assertEmpresa(userId, empresaId) {
  return empresasService.buscarPorId(empresaId, userId);
}

async function buscarLinhasSalvas(empresaId) {
  const r = await pool.query(
    `SELECT linhas, atualizado_em
       FROM empresa_pgdas_folha_anterior
      WHERE empresa_id = $1`,
    [empresaId]
  );
  return r.rows[0] || null;
}

/**
 * Sugere a folha (pró-labore + INSS patronal) que a Nexo Automação Contábil já tem no pró-labore mensal.
 * @param {number} empresaId
 * @param {number[]} pas - PAs (AAAAMM) a buscar.
 * @returns {Promise<Object>} { [pa]: { valor } }
 */
async function sugerirFolhaPorPas(empresaId, pas) {
  if (!pas.length) return {};
  const comps = pas.map((pa) => `${String(pa).slice(0, 4)}-${String(pa).slice(4, 6)}`);
  const r = await pool.query(
    `SELECT substring(pm.competencia::text from 1 for 7) AS comp,
            pm.valor, pm.inss_patronal, pm.status, pm.recibo
       FROM empresa_prolabore_mensal pm
       INNER JOIN empresa_socios s ON s.id = pm.socio_id
      WHERE s.empresa_id = $1
        AND substring(pm.competencia::text from 1 for 7) = ANY($2::text[])`,
    [empresaId, comps]
  );
  const sug = {};
  for (const row of r.rows) {
    const pa = Number(String(row.comp).replace('-', '').slice(0, 6));
    if (!pa) continue;
    const valor = numOrZero(row.valor) + numOrZero(row.inss_patronal);
    const atual = sug[pa] || { valor: 0, transmitido: 0 };
    atual.valor = Math.round((atual.valor + valor) * 100) / 100;
    if (prolaboreTransmitido(row)) {
      atual.transmitido = Math.round((atual.transmitido + valor) * 100) / 100;
    }
    sug[pa] = atual;
  }
  return sug;
}

/** Mês resolvido: informado pelo operador ou vindo do pró-labore transmitido. */
function linhaResolvida(fonte) {
  return fonte === 'salvo' || fonte === 'esocial';
}

async function obterContexto(userId, empresaId, periodoApuracao) {
  const empresa = await assertEmpresa(userId, empresaId);
  if (!empresa) return null;

  const pa = parsePa(periodoApuracao);
  if (!pa) {
    const err = new Error('Período inválido (AAAAMM).');
    err.status = 400;
    throw err;
  }

  const salvo = await buscarLinhasSalvas(empresaId);
  const linhasSalvas = normalizarLinhasFolha(salvo?.linhas || []);
  // Empresa aberta há menos de 12 meses não tem folha antes da abertura.
  const inicioAtividade = empresa.data_inicio_atividade || null;
  const pas = listarCompetenciasFolhaDeclaracao(pa, { inicioAtividade });
  const sugestoes = await sugerirFolhaPorPas(empresaId, pas);
  const montado = montarFolhaDeclaracao({
    periodoApuracao: pa,
    linhasSalvas,
    sugestoesPorPa: sugestoes,
    inicioAtividade,
  });

  const linhas = montado.linhas.map((l) => ({
    pa: l.pa,
    label: paLabel(l.pa),
    valor: l.valor,
    sugestao: sugestoes[l.pa]?.valor ?? null,
    salvo: linhaResolvida(l.fonte),
    origem: l.fonte,
  }));
  const janelaSalva = linhas.length === pas.length && linhas.every((l) => l.salvo);

  return {
    empresaId: empresa.id,
    razaoSocial: empresa.razao_social,
    cnpj: empresa.cnpj,
    periodoApuracao: pa,
    periodoLabel: paLabel(pa),
    linhas,
    fs12: montado.linhas
      .filter((l) => l.pa !== pa)
      .reduce((total, l) => total + l.valor, 0),
    quantidadeObrigatoria: pas.length,
    salvoEm: salvo?.atualizado_em || null,
    dataInicioAtividade: empresa.data_inicio_atividade || null,
    janelaSalva,
    hint:
      'Folha de salários (pró-labore + encargos) dos 12 meses anteriores ao período '
      + '(ou desde o início de atividade, se a empresa tem menos de 12 meses). '
      + 'Informe R$ 0,00 nos meses sem folha. Obrigatória em toda declaração a partir do '
      + 'PA 11/2026 e usada no cálculo do Fator R quando aplicável.',
  };
}

/**
 * Acumula os meses informados na folha da empresa (a folha de um mês é fato fixo:
 * sobrescreve só os meses enviados, nunca apaga o resto).
 * @param {number} userId
 * @param {number} empresaId
 * @param {Array} linhasInput - [{ pa, valor }]
 */
async function persistirLinhas(userId, empresaId, linhasInput) {
  const novas = normalizarLinhasFolha(linhasInput);
  if (!novas.length) {
    const err = new Error('Informe ao menos um mês de folha.');
    err.status = 400;
    throw err;
  }

  const salvo = await buscarLinhasSalvas(empresaId);
  const map = new Map(normalizarLinhasFolha(salvo?.linhas || []).map((l) => [l.pa, l]));
  for (const l of novas) map.set(l.pa, l);
  const merged = [...map.values()].sort((a, b) => a.pa - b.pa);

  await pool.query(
    `INSERT INTO empresa_pgdas_folha_anterior (empresa_id, user_id, linhas, atualizado_em)
     VALUES ($1, $2, $3::jsonb, NOW())
     ON CONFLICT (empresa_id)
     DO UPDATE SET user_id = EXCLUDED.user_id, linhas = EXCLUDED.linhas, atualizado_em = NOW()`,
    [empresaId, userId, JSON.stringify(merged)]
  );
}

async function salvar(userId, empresaId, linhasInput, periodoApuracao) {
  const empresa = await assertEmpresa(userId, empresaId);
  if (!empresa) return null;

  await persistirLinhas(userId, empresaId, linhasInput);
  return obterContexto(userId, empresaId, periodoApuracao);
}

/** Competência corrente (AAAAMM) — o que já pode ter folha lançada. */
function paCorrente() {
  const d = new Date();
  return d.getFullYear() * 100 + (d.getMonth() + 1);
}

/**
 * Histórico de folha por ano-calendário — cadastro contínuo, fora da declaração.
 * Serve para lançar o pró-labore no mês em que ele acontece; a grade do FS12 no
 * PGDAS-D lê a mesma tabela e vem preenchida sozinha depois.
 * @param {number} userId
 * @param {number} empresaId
 * @param {number|string} ano - ano-calendário (AAAA); default = ano corrente.
 */
async function obterHistorico(userId, empresaId, ano) {
  const empresa = await assertEmpresa(userId, empresaId);
  if (!empresa) return null;

  const anoAlvo = Number(String(ano || '').replace(/\D/g, '').slice(0, 4)) || new Date().getFullYear();
  const pas = listarMesesAno(anoAlvo);
  if (!pas.length) {
    const err = new Error('Ano inválido (AAAA).');
    err.status = 400;
    throw err;
  }

  const salvo = await buscarLinhasSalvas(empresaId);
  const linhasSalvas = normalizarLinhasFolha(salvo?.linhas || []);
  const sugestoes = await sugerirFolhaPorPas(empresaId, pas);
  const montado = montarFolhaPorPas({ pas, linhasSalvas, sugestoesPorPa: sugestoes });

  const agora = paCorrente();
  // Antes de existir empresa não há folha a cobrar: não conta como pendência.
  const inicio = paDeData(empresa.data_inicio_atividade) || null;

  const linhas = montado.linhas.map((l) => {
    const futuro = l.pa > agora;
    const corrente = l.pa === agora;
    const anteriorInicio = inicio ? l.pa < inicio : false;
    return {
      pa: l.pa,
      label: paLabel(l.pa),
      mes: l.pa % 100,
      valor: l.valor,
      sugestao: sugestoes[l.pa]?.valor ?? null,
      salvo: linhaResolvida(l.fonte),
      origem: l.fonte,
      futuro,
      corrente,
      anteriorInicio,
      // Só cobra mês já fechado: a folha do mês corrente pode ainda não ter sido paga.
      pendente: !futuro && !corrente && !anteriorInicio && !linhaResolvida(l.fonte),
    };
  });

  return {
    empresaId: empresa.id,
    razaoSocial: empresa.razao_social,
    cnpj: empresa.cnpj,
    ano: anoAlvo,
    anoCorrente: new Date().getFullYear(),
    paCorrente: agora,
    dataInicioAtividade: empresa.data_inicio_atividade || null,
    linhas,
    totalAno: montado.fs12,
    pendentes: linhas.filter((l) => l.pendente).map((l) => l.label),
    salvoEm: salvo?.atualizado_em || null,
    hint:
      'Lance a folha (pró-labore bruto + encargos recolhidos por fora do DAS) no mês em que '
      + 'foi paga. Ela só entra no Fator R a partir da declaração do mês SEGUINTE (LC 123/2006, '
      + 'art. 18, §24: FS12 = 12 meses anteriores ao período de apuração).',
  };
}

/** Salva meses avulsos do histórico e devolve o ano recarregado. */
async function salvarHistorico(userId, empresaId, linhasInput, ano) {
  const empresa = await assertEmpresa(userId, empresaId);
  if (!empresa) return null;

  await persistirLinhas(userId, empresaId, linhasInput);
  return obterHistorico(userId, empresaId, ano);
}

/** Monta folhasSalario[] para TRANSDECLARACAO11. */
async function montarParaDeclaracao(userId, empresaId, periodoApuracao) {
  const empresa = await assertEmpresa(userId, empresaId);
  if (!empresa) return null;

  const pa = parsePa(periodoApuracao);
  if (!pa) {
    const err = new Error('Período inválido (AAAAMM).');
    err.status = 400;
    throw err;
  }

  const salvo = await buscarLinhasSalvas(empresaId);
  const linhasSalvas = normalizarLinhasFolha(salvo?.linhas || []);
  // Empresa aberta há menos de 12 meses não tem folha antes da abertura.
  const inicioAtividade = empresa.data_inicio_atividade || null;
  const pas = listarCompetenciasFolhaDeclaracao(pa, { inicioAtividade });
  const sugestoes = await sugerirFolhaPorPas(empresaId, pas);
  const montado = montarFolhaDeclaracao({
    periodoApuracao: pa,
    linhasSalvas,
    sugestoesPorPa: sugestoes,
    inicioAtividade,
  });

  return {
    periodoApuracao: pa,
    periodoLabel: paLabel(pa),
    fs12: montado.linhas
      .filter((l) => l.pa !== pa)
      .reduce((total, l) => total + l.valor, 0),
    temSalvo: pa >= 202611
      ? montado.linhas.every((l) => linhaResolvida(l.fonte))
      : linhasSalvas.length > 0 || montado.linhas.some((l) => l.fonte === 'esocial'),
    payload: montado.linhas.map(({ pa: p, valor }) => ({ pa: p, valor })),
  };
}

module.exports = {
  obterContexto,
  salvar,
  obterHistorico,
  salvarHistorico,
  montarParaDeclaracao,
};
