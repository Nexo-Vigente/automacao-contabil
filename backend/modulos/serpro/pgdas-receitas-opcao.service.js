/**
 * Receitas brutas anteriores à opção pelo Simples Nacional.
 */
const { pool } = require('../../config/database');
const empresasService = require('../../services/empresas.service');
const faturamentoService = require('../financeiro/faturamento.service');
const {
  aplicaReceitasOpcao,
  normalizarLinhasReceitas,
  montarReceitasBrutas12Meses,
  paLabel,
  parsePa,
  paDeData,
} = require('../../utils/pgdasReceitasOpcao');

async function assertEmpresa(userId, empresaId) {
  return empresasService.buscarPorId(empresaId, userId);
}

async function buscarLinhasSalvas(empresaId) {
  const r = await pool.query(
    `SELECT ano_calendario, linhas, atualizado_em
     FROM empresa_pgdas_receitas_opcao
     WHERE empresa_id = $1`,
    [empresaId]
  );
  return r.rows[0] || null;
}

async function sugerirFaturamentoPorPas(userId, empresaId, pas) {
  const sugestoes = {};
  await Promise.all(
    pas.map(async (pa) => {
      const s = String(pa);
      const ano = s.slice(0, 4);
      const mes = String(Number(s.slice(4, 6)));
      try {
        const fat = await faturamentoService.listarMes(userId, empresaId, ano, mes);
        const total = Number(fat?.resumo?.totalServico) || 0;
        if (total > 0) {
          sugestoes[pa] = { valorInterno: total, valorExterno: 0 };
        }
      } catch {
        /* ignore */
      }
    })
  );
  return sugestoes;
}

async function obterContexto(userId, empresaId) {
  const empresa = await assertEmpresa(userId, empresaId);
  if (!empresa) return null;

  const ctx = aplicaReceitasOpcao(empresa);
  const salvo = await buscarLinhasSalvas(empresaId);
  const linhasSalvas = normalizarLinhasReceitas(salvo?.linhas || []);

  let sugestoesPorPa = {};
  if (ctx.aplica && ctx.meses?.length) {
    sugestoesPorPa = await sugerirFaturamentoPorPas(
      userId,
      empresaId,
      ctx.meses.map((m) => m.pa)
    );
  }

  const linhas = (ctx.meses || []).map((m) => {
    const salva = linhasSalvas.find((l) => l.pa === m.pa);
    const sug = sugestoesPorPa[m.pa];
    return {
      pa: m.pa,
      label: m.label,
      valorInterno: salva?.valorInterno ?? sug?.valorInterno ?? 0,
      valorExterno: salva?.valorExterno ?? sug?.valorExterno ?? 0,
      sugestaoInterno: sug?.valorInterno ?? null,
      sugestaoExterno: sug?.valorExterno ?? null,
      salvo: !!salva,
    };
  });

  const totalInterno = linhas.reduce((s, l) => s + (l.valorInterno || 0), 0);
  const totalExterno = linhas.reduce((s, l) => s + (l.valorExterno || 0), 0);

  return {
    empresaId: empresa.id,
    razaoSocial: empresa.razao_social,
    cnpj: empresa.cnpj,
    aplica: ctx.aplica,
    motivo: ctx.motivo || null,
    anoCalendario: ctx.anoCalendario || salvo?.ano_calendario || null,
    dataOpcaoSimples: ctx.dataOpcaoSimples || empresa.data_opcao_simples || null,
    dataInicioAtividade: ctx.dataInicioAtividade || empresa.data_inicio_atividade || null,
    linhas,
    totais: {
      interno: Math.round(totalInterno * 100) / 100,
      externo: Math.round(totalExterno * 100) / 100,
      geral: Math.round((totalInterno + totalExterno) * 100) / 100,
    },
    salvoEm: salvo?.atualizado_em || null,
    hint:
      'Informe receitas auferidas no regime de competência, mesmo se a empresa ainda não era optante no mês.',
  };
}

async function salvar(userId, empresaId, linhasInput) {
  const empresa = await assertEmpresa(userId, empresaId);
  if (!empresa) return null;

  const ctx = aplicaReceitasOpcao(empresa);
  if (!ctx.aplica) {
    const err = new Error(ctx.motivo || 'Receitas anteriores à opção não se aplicam a esta empresa.');
    err.status = 400;
    throw err;
  }

  const permitidos = new Set((ctx.meses || []).map((m) => m.pa));
  const linhasNorm = normalizarLinhasReceitas(linhasInput).filter((l) => permitidos.has(l.pa));

  if (!linhasNorm.length) {
    const err = new Error('Informe ao menos um mês com valores.');
    err.status = 400;
    throw err;
  }

  await pool.query(
    `INSERT INTO empresa_pgdas_receitas_opcao
       (empresa_id, user_id, ano_calendario, linhas, atualizado_em)
     VALUES ($1, $2, $3, $4::jsonb, NOW())
     ON CONFLICT (empresa_id)
     DO UPDATE SET
       user_id = EXCLUDED.user_id,
       ano_calendario = EXCLUDED.ano_calendario,
       linhas = EXCLUDED.linhas,
       atualizado_em = NOW()`,
    [empresaId, userId, ctx.anoCalendario, JSON.stringify(linhasNorm)]
  );

  return obterContexto(userId, empresaId);
}

/** Monta receitasBrutasAnteriores[] (12 meses) para TRANSDECLARACAO11. */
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
  const linhasSalvas = normalizarLinhasReceitas(salvo?.linhas || []);
  // T4: não incluir competências anteriores à existência da empresa (Serpro recusa
  // "período desnecessário"). Corta pela data de início de atividade; se ausente, pela opção.
  const cortarAntesDe = paDeData(empresa.data_inicio_atividade) || paDeData(empresa.data_opcao_simples) || null;
  const { pas } = montarReceitasBrutas12Meses({
    periodoApuracao: pa,
    linhasSalvas,
    sugestoesPorPa: {},
    cortarAntesDe,
  });

  const sugestoes = await sugerirFaturamentoPorPas(userId, empresaId, pas);
  const montado = montarReceitasBrutas12Meses({
    periodoApuracao: pa,
    linhasSalvas,
    sugestoesPorPa: sugestoes,
    cortarAntesDe,
  });

  return {
    periodoApuracao: pa,
    periodoLabel: paLabel(pa),
    linhas: montado.linhas.map(({ pa: p, valorInterno, valorExterno, fonte }) => ({
      pa: p,
      label: paLabel(p),
      valorInterno,
      valorExterno,
      fonte,
    })),
    rbt12: montado.rbt12,
    payload: montado.linhas.map(({ pa: p, valorInterno, valorExterno }) => ({
      pa: p,
      valorInterno,
      valorExterno,
    })),
  };
}

module.exports = {
  obterContexto,
  salvar,
  montarParaDeclaracao,
};
