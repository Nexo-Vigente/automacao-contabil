/**
 * Monta rascunho DEFIS conforme manual PGDAS-D/DEFIS (RFB) e LC 123/2006 art. 14.
 */
const { pool } = require('../config/database');
const integraContador = require('../modulos/serpro/fiscal/integra-contador.service');
const faturamentoService = require('../modulos/financeiro/faturamento.service');
const empresaSociosService = require('../services/empresa-socios.service');
const { agregarTotaisContabilidade } = require('./defisContabilidade');
const { extrairReceitaPeriodoIndice } = require('./pgdasReceitaParser');
const { onlyDigits } = require('../modulos/serpro/fiscal/serpro-config');

function round2(n) {
  return Math.round(Number(n || 0) * 100) / 100;
}

function codMunicipioTom(empresa) {
  const ibge = String(empresa?.codigo_municipio_ibge || '').replace(/\D/g, '');
  if (ibge.length >= 4) return ibge.slice(-4);
  const tom = String(empresa?.codigo_municipio || '').replace(/\D/g, '');
  return tom.slice(-4).padStart(4, '0') || '0000';
}

function normalizarPa(v) {
  const p = String(v ?? '').replace(/\D/g, '').slice(0, 6);
  return p.length === 6 ? p : null;
}

function indexarPeriodosPgdas(dados) {
  const mapa = new Map();
  if (!dados) return mapa;
  const lista =
    dados?.periodos ||
    dados?.declaracoes ||
    dados?.listaPeriodos ||
    (Array.isArray(dados) ? dados : []);
  if (!Array.isArray(lista)) return mapa;
  for (const p of lista) {
    const pa = normalizarPa(p.periodoApuracao ?? p.pa ?? p.periodo ?? p.competencia);
    if (pa) mapa.set(pa, p);
  }
  return mapa;
}

async function receitaMesPgdas(cnpj, pa, periodoRaw) {
  const indice = extrairReceitaPeriodoIndice(periodoRaw);
  if (indice?.receitaTotal > 0) return { ...indice, fonte: 'pgdas_serpro' };

  try {
    const docs = await integraContador.consultarUltimaDeclaracaoReciboPgdas(cnpj, pa);
    const interno = Number(docs.receitaPaCompetenciaInterno || 0);
    const externo = Number(docs.receitaPaCompetenciaExterno || 0);
    if (interno + externo > 0) {
      return {
        receitaInterno: interno,
        receitaExterno: externo,
        receitaTotal: interno + externo,
        fonte: 'pgdas_serpro',
      };
    }
    const bruta = Number(docs.receitaBruta || 0);
    if (bruta > 0) {
      return {
        receitaInterno: bruta,
        receitaExterno: 0,
        receitaTotal: bruta,
        fonte: 'pgdas_serpro',
      };
    }
  } catch {
    /* PA sem declaração */
  }
  return null;
}

async function agregarReceitaAno(userId, empresaId, cnpj, ano) {
  const meses = [];
  let totalInterno = 0;
  let totalExterno = 0;
  let fontes = new Set();

  let pgdasPeriodos = new Map();
  try {
    const decl = await integraContador.consultarDeclaracoesPgdas(cnpj, ano);
    pgdasPeriodos = indexarPeriodosPgdas(decl?.dados);
  } catch {
    /* Serpro indisponível — usa faturamento */
  }

  for (let m = 1; m <= 12; m += 1) {
    const pa = `${ano}${String(m).padStart(2, '0')}`;
    let receitaInterno = 0;
    let receitaExterno = 0;
    let mesFonte = 'zerado';

    const periodoRaw = pgdasPeriodos.get(pa);
    if (periodoRaw) {
      const pgdas = await receitaMesPgdas(cnpj, pa, periodoRaw);
      if (pgdas?.receitaTotal > 0) {
        receitaInterno = pgdas.receitaInterno;
        receitaExterno = pgdas.receitaExterno;
        mesFonte = pgdas.fonte;
        fontes.add('pgdas_serpro');
      }
    }

    if (receitaInterno + receitaExterno <= 0) {
      try {
        const fat = await faturamentoService.listarMes(userId, empresaId, ano, String(m));
        const total = Number(fat?.resumo?.totalServico) || 0;
        if (total > 0) {
          receitaInterno = total;
          mesFonte = periodoRaw ? 'faturamento_fallback' : 'faturamento';
          fontes.add('faturamento');
        }
      } catch {
        /* sem faturamento no mês */
      }
    }

    totalInterno += receitaInterno;
    totalExterno += receitaExterno;
    meses.push({
      mes: m,
      pa,
      receitaInterno: round2(receitaInterno),
      receitaExterno: round2(receitaExterno),
      receitaTotal: round2(receitaInterno + receitaExterno),
      fonte: mesFonte,
    });
  }

  let fonte = 'zerado';
  if (fontes.has('pgdas_serpro') && fontes.has('faturamento')) fonte = 'pgdas_serpro+faturamento';
  else if (fontes.has('pgdas_serpro')) fonte = 'pgdas_serpro';
  else if (fontes.has('faturamento')) fonte = 'faturamento';

  return {
    fonte,
    meses,
    receitaInterno: round2(totalInterno),
    receitaExterno: round2(totalExterno),
    receitaTotal: round2(totalInterno + totalExterno),
  };
}

async function agregarProlaboreAno(empresaId, ano) {
  const r = await pool.query(
    `SELECT pl.competencia, pl.valor, s.cpf, s.nome, s.pro_labore_mensal
     FROM empresa_prolabore_mensal pl
     JOIN empresa_socios s ON s.id = pl.socio_id
     WHERE pl.empresa_id = $1
       AND pl.competencia LIKE $2
     ORDER BY pl.competencia`,
    [empresaId, `${ano}-%`]
  );
  const porSocio = {};
  let total = 0;
  for (const row of r.rows) {
    const cpf = onlyDigits(row.cpf).slice(0, 11);
    if (!porSocio[cpf]) {
      porSocio[cpf] = { cpf, nome: row.nome, total: 0, meses: 0 };
    }
    const v = Number(row.valor) || 0;
    porSocio[cpf].total += v;
    porSocio[cpf].meses += 1;
    total += v;
  }
  return {
    total: round2(total),
    porSocio: Object.values(porSocio).map((s) => ({
      ...s,
      total: round2(s.total),
    })),
  };
}

async function contarEmpregados(empresaId) {
  const r = await pool.query(
    `SELECT COUNT(*)::int AS n
     FROM empresa_socios
     WHERE empresa_id = $1
       AND ativo_esocial = true
       AND COALESCE(pro_labore_mensal, 0) > 0`,
    [empresaId]
  );
  return Number(r.rows[0]?.n) || 0;
}

function issRetidoNota(nota) {
  const dp = nota?.dadosParseados || nota?.dados_parseados || {};
  return dp.issRetido === true || dp.iss_retido === true;
}

async function agregarIssRetidoAno(userId, empresaId, empresa, ano) {
  const ufPadrao = String(empresa.uf || '').toUpperCase().slice(0, 2);
  const codMunPadrao = codMunicipioTom(empresa);
  const mapa = {};
  let total = 0;

  for (let m = 1; m <= 12; m += 1) {
    try {
      const fat = await faturamentoService.listarMes(userId, empresaId, ano, String(m));
      for (const nota of fat?.notas || []) {
        if (nota.situacao === 'cancelada' || !issRetidoNota(nota)) continue;
        const valor = Number(nota.valorIss) || 0;
        if (valor <= 0) continue;
        const dp = nota.dadosParseados || nota.dados_parseados || {};
        const uf = String(dp.tomadorUf || dp.prestadorUf || ufPadrao)
          .toUpperCase()
          .slice(0, 2);
        const codRaw = String(
          dp.codigoMunicipioTomador || dp.codigo_municipio_tomador || codMunPadrao
        ).replace(/\D/g, '');
        const codMunicipio = codRaw.slice(-4).padStart(4, '0');
        const chave = `${uf}-${codMunicipio}`;
        mapa[chave] = (mapa[chave] || 0) + valor;
        total += valor;
      }
    } catch {
      /* mês sem faturamento */
    }
  }

  const issRetidosFonte = Object.entries(mapa).map(([chave, valor]) => {
    const [uf, codMunicipio] = chave.split('-');
    return { uf, codMunicipio, valor: round2(valor) };
  });

  return { total: round2(total), issRetidosFonte };
}

function cpfFromQsa(empresa, nomeSocio, cpfSocio) {
  const cpfCad = onlyDigits(cpfSocio).slice(0, 11);
  if (cpfCad.length === 11) return cpfCad;
  const qsa = Array.isArray(empresa?.qsa) ? empresa.qsa : [];
  const nomeNorm = String(nomeSocio || '')
    .trim()
    .toUpperCase();
  const match = qsa.find((q) => {
    const n = String(q.nome_socio || q.nome || '')
      .trim()
      .toUpperCase();
    return n && nomeNorm && n === nomeNorm;
  });
  const cpfQsa = onlyDigits(match?.cnpj_cpf_do_socio || match?.cpf).slice(0, 11);
  return cpfQsa.length === 11 ? cpfQsa : cpfCad;
}

function participacaoSocios(n) {
  if (!n) return [];
  const pctBase = round2(100 / n);
  let pctRestante = 100;
  return Array.from({ length: n }, (_, idx) => {
    const pct = idx === n - 1 ? round2(pctRestante) : pctBase;
    pctRestante -= pct;
    return pct;
  });
}

async function montarSociosDefis(empresa, prolabore) {
  const rows = await empresaSociosService.listarPorEmpresa(empresa.id);
  const pcts = participacaoSocios(rows.length);

  return rows.map((s, idx) => {
    const cpf = cpfFromQsa(empresa, s.nome, s.cpf);
    const cpfValido = cpf.length === 11;
    const pro = prolabore.porSocio.find((p) => p.cpf === cpf);
    const rendTrib = pro
      ? pro.total
      : round2(Number(s.pro_labore_mensal || 0) * 12);
    return {
      cpf: cpfValido ? cpf : cpf,
      cpfValido,
      nome: s.nome,
      rendimentosIsentos: 0,
      rendimentosTributaveis: round2(rendTrib),
      participacaoCapitalSocial: pcts[idx] ?? round2(100 / rows.length),
      irRetidoFonte: 0,
    };
  });
}

async function montarRascunhoDefis(userId, empresa, anoCalendario) {
  const ano = onlyDigits(String(anoCalendario)).slice(0, 4);
  const cnpj = onlyDigits(empresa.cnpj).slice(0, 14);
  const uf = String(empresa.uf || '').toUpperCase().slice(0, 2);
  const codMun = codMunicipioTom(empresa);

  const [receitas, prolabore, issRetido, qtdEmpregados, contabilidade] = await Promise.all([
    agregarReceitaAno(userId, empresa.id, cnpj, ano),
    agregarProlaboreAno(empresa.id, ano),
    agregarIssRetidoAno(userId, empresa.id, empresa, ano),
    contarEmpregados(empresa.id),
    agregarTotaisContabilidade(userId, empresa.id, ano),
  ]);

  const sociosRaw = await montarSociosDefis(empresa, prolabore);
  const sociosValidos = sociosRaw.filter((s) => s.cpfValido);
  const inativa = receitas.receitaTotal <= 0.009;

  let totalDespesas = round2(prolabore.total);
  let despesaFonte = prolabore.total > 0 ? 'prolabore_folha' : 'zerado';
  if (contabilidade?.totalDespesas > 0) {
    totalDespesas = contabilidade.totalDespesas;
    despesaFonte = contabilidade.fonte;
  }

  const avisos = [];
  if (receitas.fonte.includes('faturamento')) {
    avisos.push('receita_faturamento');
  }
  if (totalDespesas <= 0 && prolabore.total <= 0) {
    avisos.push('despesas_manual');
  } else if (despesaFonte === 'dre') {
    avisos.push('despesas_dre');
  }

  if (!sociosRaw.length) {
    avisos.push('sem_socios');
  } else if (sociosValidos.length < sociosRaw.length) {
    avisos.push('cpf_incompleto');
  }

  const memoria = {
    receitaFonte: receitas.fonte,
    receitaTotal: receitas.receitaTotal,
    receitaExportacao: receitas.receitaExterno,
    prolaboreTotal: prolabore.total,
    totalDespesas,
    despesaFonte,
    contabilidade: {
      temLancamentos: contabilidade?.temLancamentos || false,
      qtdLancamentos: contabilidade?.qtdLancamentos || 0,
      receitaDre: contabilidade?.receitaDre || 0,
      prolaboreLancamentos: contabilidade?.prolaboreLancamentos || 0,
      periodoLabel: contabilidade?.periodoLabel || ano,
    },
    issRetidoTotal: issRetido.total,
    receitaConfirmada: receitas.receitaTotal > 0,
    avisos,
  };

  const estabelecimento = {
    cnpjCompleto: cnpj,
    estoqueInicial: 0,
    estoqueFinal: 0,
    saldoCaixaInicial: 0,
    saldoCaixaFinal: 0,
    aquisicoesMercadoInterno: 0,
    importacoes: 0,
    totalEntradasPorTransferencia: 0,
    totalSaidasPorTransferencia: 0,
    totalDevolucoesVendas: 0,
    totalEntradas: round2(receitas.receitaTotal),
    totalDevolucoesCompras: 0,
    totalDespesas,
    operacoesInterestaduais: [],
    issRetidosFonte: issRetido.issRetidosFonte,
    prestacoesServicoComunicacao: [],
    mudancaOutroMunicipio: [],
    prestacoesServicoTransporte: [],
  };

  const sociosPayload =
    sociosRaw.length > 0
      ? sociosRaw
      : [
          {
            cpf: '',
            cpfValido: false,
            nome: 'Sócio não cadastrado',
            rendimentosIsentos: 0,
            rendimentosTributaveis: 0,
            participacaoCapitalSocial: 100,
            irRetidoFonte: 0,
          },
        ];

  return {
    ano: Number(ano),
    inatividade: inativa ? 1 : 0,
    situacaoEspecial: null,
    empresa: {
      ganhoCapital: 0,
      qtdEmpregadoInicial: qtdEmpregados,
      qtdEmpregadoFinal: qtdEmpregados,
      lucroContabil: null,
      receitaExportacaoDireta: round2(receitas.receitaExterno),
      comerciaisExportadoras: [],
      socios: sociosPayload,
      participacaoCotasTesouraria: 0,
      ganhoRendaVariavel: 0,
      doacoesCampanhaEleitoral: [],
      estabelecimentos: [estabelecimento],
      naoOptante: null,
    },
    memoria,
    receitas,
    prolabore,
    issRetido,
    contabilidade,
    uf,
    codMunicipio: codMun,
  };
}

module.exports = {
  montarRascunhoDefis,
  agregarReceitaAno,
  agregarProlaboreAno,
  agregarIssRetidoAno,
  codMunicipioTom,
  round2,
};
