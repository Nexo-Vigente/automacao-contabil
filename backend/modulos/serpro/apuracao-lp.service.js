/**
 * Apuração Lucro Presumido — faturamento + cálculo + MIT.
 */
const { pool } = require('../../config/database');
const empresasService = require('../../services/empresas.service');
const integraContador = require('./fiscal/integra-contador.service');
const { getConfig } = require('./fiscal/serpro-config');
const {
  PRESETS_LUCRO_PRESUMIDO,
  calcLucroPresumido,
  mesesDoTrimestre,
  trimestreDoMes,
  indiceMesNoTrimestre,
  isFechamentoTrimestre,
} = require('../../utils/calcLucroPresumido');
const { buildMitJson } = require('../../utils/mitLpJson');
const { pickSocioPrincipal, resolverCpfResponsavel } = require('../../utils/cpfResponsavel');
const { isLucroPresumido } = require('../../utils/regimeTributario');
const lpEntregaService = require('./lp-entrega.service');
const dctfwebService = require('./dctfweb.service');
const faturamentoImportacao = require('../financeiro/faturamento-importacao.service');

const MESES_NOME = [
  'Janeiro', 'Fevereiro', 'Março', 'Abril', 'Maio', 'Junho',
  'Julho', 'Agosto', 'Setembro', 'Outubro', 'Novembro', 'Dezembro',
];

function competenciaParam(ano, mes) {
  const y = Number(ano);
  const m = Number(mes);
  if (!y || y < 2000 || y > 2100 || !m || m < 1 || m > 12) return null;
  return `${y}${String(m).padStart(2, '0')}`;
}

async function assertEmpresa(userId, empresaId) {
  const empresa = await empresasService.buscarPorId(empresaId, userId);
  if (!empresa) return null;
  return empresa;
}

async function receitaCompetencia(empresaId, competencia) {
  const r = await pool.query(
    `SELECT
       COALESCE(SUM(COALESCE(valor_receita, valor_servico)), 0)::numeric AS total,
       COALESCE(SUM(valor_iss), 0)::numeric AS total_iss,
       COUNT(*) FILTER (WHERE situacao = 'ativa')::int AS qtd_ativas,
       COUNT(*) FILTER (WHERE situacao = 'cancelada')::int AS qtd_canceladas
     FROM empresa_faturamento_notas
     WHERE empresa_id = $1 AND competencia = $2 AND situacao = 'ativa'
       AND COALESCE(apenas_contabil, false) = false
       AND COALESCE(impacta_faturamento, COALESCE(sentido, 'emitida') = 'emitida') = true`,
    [empresaId, competencia]
  );
  const row = r.rows[0] || {};
  return {
    total: Number(row.total) || 0,
    totalIss: Number(row.total_iss) || 0,
    qtdAtivas: row.qtd_ativas || 0,
    qtdCanceladas: row.qtd_canceladas || 0,
  };
}

/**
 * Lançamentos SÓ-CONTÁBEIS (OFX/Pix/banco, apenas_contabil=true) da competência.
 * Ficam FORA do cálculo fiscal — usados só para o aviso de auditoria (T2).
 */
function moedaBr(v) {
  return Number(v || 0).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
}

/** Aviso curto (o que houve + o que fazer) para a divergência importação × notas. Não bloqueia. */
function avisoConferenciaFaturamento(conferencia) {
  if (!conferencia || conferencia.ok) return null;
  const acao = 'Reimporte o mês em Faturamento e clique em Recalcular.';
  if (conferencia.tipo === 'quantidade') {
    return `As notas mudaram depois da importação (eram ${conferencia.importado}, agora ${conferencia.atual}). ${acao}`;
  }
  if (conferencia.tipo === 'total') {
    return `O total das notas mudou depois da importação (era ${moedaBr(conferencia.importado)}, agora ${moedaBr(conferencia.atual)}). ${acao}`;
  }
  if (conferencia.tipo === 'trailer') {
    return `O arquivo da prefeitura indica ${conferencia.importado} nota(s), mas ${conferencia.atual} foram importadas. Reimporte o arquivo completo em Faturamento e clique em Recalcular.`;
  }
  return `A importação do faturamento não confere com as notas. ${acao}`;
}

async function contabilCompetencia(empresaId, competencia) {
  const r = await pool.query(
    `SELECT COUNT(*)::int AS qtd, COALESCE(SUM(valor_servico), 0)::numeric AS total
       FROM empresa_faturamento_notas
      WHERE empresa_id = $1 AND competencia = $2 AND situacao = 'ativa'
        AND COALESCE(apenas_contabil, false) = true`,
    [empresaId, competencia]
  );
  const row = r.rows[0] || {};
  return { qtd: row.qtd || 0, total: Number(row.total) || 0 };
}

function isTodosFiltro(v) {
  return !v || v === 'todos' || v === 'all';
}

async function competenciasComFaturamento(empresaId, ano, mes) {
  const where = [
    'empresa_id = $1',
    "situacao = 'ativa'",
    'COALESCE(apenas_contabil, false) = false',
    "COALESCE(impacta_faturamento, COALESCE(sentido, 'emitida') = 'emitida') = true",
  ];
  const params = [empresaId];
  let idx = 2;

  if (!isTodosFiltro(ano) && !isTodosFiltro(mes)) {
    const comp = competenciaParam(ano, mes);
    if (!comp) return [];
    where.push(`competencia = $${idx++}`);
    params.push(comp);
  } else if (!isTodosFiltro(ano)) {
    where.push(`competencia LIKE $${idx++}`);
    params.push(`${String(ano)}%`);
  } else if (!isTodosFiltro(mes)) {
    where.push(`RIGHT(competencia, 2) = $${idx++}`);
    params.push(String(Number(mes)).padStart(2, '0'));
  }

  const r = await pool.query(
    `SELECT competencia,
            COALESCE(SUM(COALESCE(valor_receita, valor_servico)), 0)::numeric AS total,
            COUNT(*)::int AS qtd
     FROM empresa_faturamento_notas
     WHERE ${where.join(' AND ')}
     GROUP BY competencia
     HAVING COALESCE(SUM(COALESCE(valor_receita, valor_servico)), 0) > 0
     ORDER BY competencia ASC`,
    params
  );

  return r.rows.map((row) => {
    const comp = String(row.competencia);
    return {
      competencia: comp,
      ano: Number(comp.slice(0, 4)),
      mes: Number(comp.slice(4, 6)),
      receita: Number(row.total) || 0,
      qtdNotas: row.qtd || 0,
    };
  });
}

async function receitasTrimestre(empresaId, ano, mes) {
  const trimestre = trimestreDoMes(mes);
  const meses = mesesDoTrimestre(trimestre);
  const itens = [];
  for (const m of meses) {
    const comp = competenciaParam(ano, m);
    const rec = await receitaCompetencia(empresaId, comp);
    itens.push({
      mes: m,
      competencia: comp,
      nome: MESES_NOME[m - 1],
      receita: rec.total,
      qtdNotas: rec.qtdAtivas,
    });
  }
  return {
    trimestre,
    meses: itens,
    total: itens.reduce((s, i) => s + i.receita, 0),
    fechamento: isFechamentoTrimestre(mes),
  };
}

function resolverPresetKey(empresa) {
  const cnae = String(empresa.cnae_fiscal || '');
  if (/^47|^45|^46/.test(cnae)) return 'comercio';
  if (/^1[0-4]|^15|^16|^17|^18|^19|^20|^21|^22|^23|^24|^25|^26|^27|^28|^29|^30|^31|^32|^33/.test(cnae)) {
    return 'industria';
  }
  return 'servicos';
}

function resolverPreset(empresa) {
  return PRESETS_LUCRO_PRESUMIDO[resolverPresetKey(empresa)];
}

function montarImpostos(calc, mes, trimestreInfo) {
  const idx = indiceMesNoTrimestre(mes);
  const pisMes = calc.pis[`mes${idx}`] || 0;
  const cofinsMes = calc.cofins[`mes${idx}`] || 0;
  const fechamento = trimestreInfo.fechamento;

  return {
    pis: {
      valor: pisMes,
      aliquota: calc.aliquotaPis,
      periodicidade: 'mensal',
      devidoNoMes: pisMes > 0,
    },
    cofins: {
      valor: cofinsMes,
      aliquota: calc.aliquotaCofins,
      periodicidade: 'mensal',
      devidoNoMes: cofinsMes > 0,
    },
    irpj: {
      valor: calc.irpjTrimestral,
      adicional: calc.adicionalIrpjTrimestral,
      valorTotal: calc.irpjTotalTrimestral,
      periodicidade: 'trimestral',
      devidoNoMes: fechamento && calc.irpjTotalTrimestral > 0,
      competenciaPagamento: fechamento
        ? competenciaParam(trimestreInfo.meses[2].competencia.slice(0, 4), trimestreInfo.meses[2].mes)
        : null,
    },
    csll: {
      valor: calc.csllTrimestral,
      periodicidade: 'trimestral',
      devidoNoMes: fechamento && calc.csllTrimestral > 0,
      competenciaPagamento: fechamento
        ? competenciaParam(trimestreInfo.meses[2].competencia.slice(0, 4), trimestreInfo.meses[2].mes)
        : null,
    },
    iss: {
      valor: 0,
      periodicidade: 'mensal',
      observacao: 'ISS retido/destacado nas NFS-e importadas.',
      devidoNoMes: false,
    },
  };
}

/** ISS municipal — padrão histórico 2%. A alíquota real varia por município/atividade
 *  (ex.: São Paulo construção 5%) e é cadastrada por empresa em empresas.iss_aliquota. */
const ALIQUOTA_ISS_PADRAO = Number(process.env.ALIQUOTA_ISS_PADRAO || 0.02);

/** Alíquota efetiva: a cadastrada para a empresa (decimal > 0) ou o padrão. */
function aliquotaIssEfetiva(aliquotaEmpresa) {
  const a = Number(aliquotaEmpresa);
  return Number.isFinite(a) && a > 0 ? a : ALIQUOTA_ISS_PADRAO;
}

function montarIss(receitaMes, aliquotaEmpresa) {
  const aliquota = aliquotaIssEfetiva(aliquotaEmpresa);
  const cadastrada = Number.isFinite(Number(aliquotaEmpresa)) && Number(aliquotaEmpresa) > 0;
  const receita = Number(receitaMes.total) || 0;
  const issNotas = Number(receitaMes.totalIss) || 0;
  const issCalculado = Math.round(receita * aliquota * 100) / 100;
  const semFaturamento = receita <= 0;
  const valor = receita > 0
    ? (issNotas > 0 ? Math.max(issNotas, issCalculado) : issCalculado)
    : 0;
  const pct = (aliquota * 100).toFixed(1).replace('.', ',');
  const avisoPadrao = cadastrada ? '' : ' (alíquota padrão — cadastre a do município)';
  return {
    valor,
    aliquota,
    aliquotaCadastrada: cadastrada,
    periodicidade: 'mensal',
    isento: semFaturamento,
    observacao: semFaturamento
      ? 'ISS isento — sem faturamento no mês (sem guia na prefeitura).'
      : issNotas > 0
        ? `ISS: maior valor entre NFS-e (R$ ${issNotas.toFixed(2)}) e ${pct}% da receita${avisoPadrao}.`
        : `ISS ${pct}% sobre a receita do mês${avisoPadrao}.`,
    devidoNoMes: valor > 0,
  };
}

function recalcularTotalDevidoMes(impostos) {
  if (!impostos) return 0;
  return (
    (impostos.pis?.devidoNoMes ? impostos.pis.valor : 0) +
    (impostos.cofins?.devidoNoMes ? impostos.cofins.valor : 0) +
    (impostos.irpj?.devidoNoMes ? impostos.irpj.valorTotal : 0) +
    (impostos.csll?.devidoNoMes ? impostos.csll.valor : 0) +
    (impostos.iss?.devidoNoMes ? impostos.iss.valor : 0)
  );
}

/** Apurações salvas antes do ISS automático — recalcula 2% ao carregar. */
function enriquecerIssNoResultado(resultado, aliquotaEmpresa) {
  if (!resultado?.impostos) return resultado;
  const receita = Number(resultado.receita?.mes) || 0;
  const issAtual = resultado.impostos.iss;
  const issValor = Number(issAtual?.valor) || 0;
  // Recalcula se faltou ISS OU se a alíquota cadastrada mudou desde o cálculo salvo.
  const aliqEfetiva = aliquotaIssEfetiva(aliquotaEmpresa);
  const aliqDivergente = Number(issAtual?.aliquota) > 0 && Math.abs(Number(issAtual.aliquota) - aliqEfetiva) > 1e-9;
  const precisaIss = receita > 0 && (!issAtual || (!issAtual.devidoNoMes && issValor <= 0) || aliqDivergente);
  if (!precisaIss) return resultado;

  const iss = montarIss({
    total: receita,
    totalIss: Number(resultado.receita?.issMes) || 0,
  }, aliquotaEmpresa);
  const impostos = { ...resultado.impostos, iss };
  return {
    ...resultado,
    impostos,
    totalDevidoMes: recalcularTotalDevidoMes(impostos),
  };
}

function validarApuracao({ empresa, receitaMes, receitaTrimestre, calc, mes }) {
  const erros = [];
  const alertas = [];

  if (!isLucroPresumido(empresa.regime_tributario)) {
    erros.push('Empresa não está no regime Lucro Presumido.');
  }
  if (receitaMes.qtdAtivas === 0 && receitaMes.total === 0) {
    alertas.push('Sem faturamento ativo no mês selecionado.');
  }
  if (receitaTrimestre.total === 0) {
    alertas.push('Sem faturamento no trimestre — IRPJ/CSLL zerados.');
  }
  if (!isFechamentoTrimestre(mes) && calc && calc.irpjTotalTrimestral > 0) {
    alertas.push(
      `IRPJ/CSLL do ${trimestreDoMes(mes)}º trimestre serão devidos no fechamento (${MESES_NOME[trimestreDoMes(mes) * 3 - 1]}).`
    );
  }
  if (calc?.temAdicional) {
    alertas.push(
      `Adicional de IRPJ 10% aplicado (excedente R$ ${calc.excedenteBase.toFixed(2)} sobre o limite trimestral).`
    );
  }

  return { ok: erros.length === 0, erros, alertas };
}

async function apurar(userId, empresaId, ano, mes) {
  const empresa = await assertEmpresa(userId, empresaId);
  if (!empresa) return null;

  const competencia = competenciaParam(ano, mes);
  if (!competencia) {
    const err = new Error('Ano/mês inválidos.');
    err.status = 400;
    throw err;
  }

  await faturamentoImportacao.assertImportacaoConfirmada(empresaId, competencia);
  const conferencia = await faturamentoImportacao.conferirImportacaoComNotas(empresaId, competencia);
  const contabilMes = await contabilCompetencia(empresaId, competencia);
  // T2: a divergência importação × notas NÃO bloqueia a apuração. Só NF (apenas_contabil=false)
  // entra no cálculo; lançamento contábil/banco (sem NF) vira AVISO de auditoria, fora do imposto.
  const avisosFaturamento = [];
  const aviso = avisoConferenciaFaturamento(conferencia);
  if (aviso) avisosFaturamento.push(aviso);
  if (contabilMes.qtd > 0) {
    avisosFaturamento.push(
      `${contabilMes.qtd} lançamento(s) sem nota fiscal (${moedaBr(contabilMes.total)}) ficaram fora do imposto. `
      + 'Se existe nota, importe-a em Faturamento; se não, pode ignorar.'
    );
  }

  const receitaMes = await receitaCompetencia(empresaId, competencia);
  const trimestreInfo = await receitasTrimestre(empresaId, ano, mes);
  const preset = resolverPreset(empresa);

  const [m1, m2, m3] = trimestreInfo.meses.map((i) => i.receita);
  const calc = calcLucroPresumido({
    receitaMes1: m1,
    receitaMes2: m2,
    receitaMes3: m3,
    pctIrpj: preset.pctIrpj,
    pctCsll: preset.pctCsll,
    cumulativo: true,
  });

  const impostosBase = calc
    ? montarImpostos(calc, mes, trimestreInfo)
    : {
        pis: { valor: 0, aliquota: 0.0065, periodicidade: 'mensal', devidoNoMes: false },
        cofins: { valor: 0, aliquota: 0.03, periodicidade: 'mensal', devidoNoMes: false },
        irpj: { valor: 0, adicional: 0, valorTotal: 0, periodicidade: 'trimestral', devidoNoMes: false },
        csll: { valor: 0, periodicidade: 'trimestral', devidoNoMes: false },
      };
  const impostos = { ...impostosBase, iss: montarIss(receitaMes, empresa.iss_aliquota) };

  const validacoes = validarApuracao({
    empresa,
    receitaMes,
    receitaTrimestre: trimestreInfo,
    calc,
    mes: Number(mes),
  });
  // Avisos de auditoria do faturamento (não-bloqueantes) entram nos alertas exibidos.
  if (avisosFaturamento.length) {
    validacoes.alertas = [...(validacoes.alertas || []), ...avisosFaturamento];
  }

  const totalDevidoMes = recalcularTotalDevidoMes(impostos);

  const socio = pickSocioPrincipal(empresa.qsa);
  let responsavelInterno = null;
  try {
    responsavelInterno = resolverCpfResponsavel(empresa);
  } catch {
    responsavelInterno = {
      cpf: null,
      nome: socio.nome,
      qualificacao: socio.qualificacao,
      origem: null,
      pendente: true,
    };
  }
  const responsavel = {
    nome: responsavelInterno.nome || socio.nome,
    qualificacao: responsavelInterno.qualificacao || socio.qualificacao,
    cpfCadastrado: !!(responsavelInterno.cpf && !responsavelInterno.pendente),
    pendente: !!responsavelInterno.pendente || !responsavelInterno.cpf,
  };

  const resultado = {
    empresa: {
      id: empresa.id,
      razaoSocial: empresa.razao_social,
      cnpj: empresa.cnpj,
      regimeTributario: empresa.regime_tributario,
      municipio: empresa.municipio,
      uf: empresa.uf,
    },
    responsavel,
    competencia,
    ano: Number(ano),
    mes: Number(mes),
    mesNome: MESES_NOME[Number(mes) - 1],
    trimestre: trimestreInfo.trimestre,
    fechamentoTrimestre: trimestreInfo.fechamento,
    preset: resolverPresetKey(empresa),
    presuncao: { pctIrpj: preset.pctIrpj, pctCsll: preset.pctCsll },
    receita: {
      mes: receitaMes.total,
      issMes: receitaMes.totalIss,
      qtdNotasMes: receitaMes.qtdAtivas,
      trimestre: trimestreInfo,
    },
    memoria: calc,
    impostos,
    totalDevidoMes,
    validacoes,
    avisosFaturamento,
    apuradoEm: new Date().toISOString(),
  };

  await salvarApuracao(userId, empresaId, competencia, resultado);

  // Sem NF no mês → sem movimento → ISS isento, mesmo com lançamento contábil/divergência.
  if (receitaMes.total <= 0) {
    await dispensarIssSemFaturamento(userId, empresaId, competencia);
  }

  return resultado;
}

/** Sem faturamento confirmado por importação → ISS isento (sem guia). */
async function dispensarIssSemFaturamento(userId, empresaId, competencia) {
  const arquivos = {
    isento: true,
    validacao: {
      valido: true,
      erros: [],
      avisos: ['ISS isento — faturamento zerado com importação confirmada'],
      metodo: 'importacao_zerada',
      validadoEm: new Date().toISOString(),
    },
  };
  await pool.query(
    `INSERT INTO empresa_obrigacao_entrega
       (empresa_id, user_id, competencia, tipo, feito, feito_em, observacao, arquivos, atualizado_em)
     VALUES ($1, $2, $3, 'iss', true, NOW(), 'Isento — faturamento zerado (importação confirmada)', $4::jsonb, NOW())
     ON CONFLICT (empresa_id, competencia, tipo)
     DO UPDATE SET
       feito = true,
       observacao = 'Isento — sem faturamento no mês',
       arquivos = EXCLUDED.arquivos,
       atualizado_em = NOW()
     WHERE empresa_obrigacao_entrega.arquivos->>'isento' IS DISTINCT FROM 'true'`,
    [empresaId, userId, competencia, JSON.stringify(arquivos)]
  );
}

async function salvarApuracao(userId, empresaId, competencia, resultado) {
  const receitaMes = resultado.receita?.mes || 0;
  const receitaTrim = resultado.receita?.trimestre?.total || 0;
  await pool.query(
    `INSERT INTO empresa_apuracao_lp
       (empresa_id, user_id, competencia, receita_mes, receita_trimestre, resultado, atualizado_em)
     VALUES ($1, $2, $3, $4, $5, $6::jsonb, NOW())
     ON CONFLICT (empresa_id, competencia)
     DO UPDATE SET
       user_id = EXCLUDED.user_id,
       receita_mes = EXCLUDED.receita_mes,
       receita_trimestre = EXCLUDED.receita_trimestre,
       resultado = EXCLUDED.resultado,
       atualizado_em = NOW()`,
    [empresaId, userId, competencia, receitaMes, receitaTrim, JSON.stringify(resultado)]
  );
}

async function buscarSalva(userId, empresaId, ano, mes) {
  const empresa = await assertEmpresa(userId, empresaId);
  if (!empresa) return null;
  const competencia = competenciaParam(ano, mes);
  if (!competencia) return null;
  const r = await pool.query(
    `SELECT * FROM empresa_apuracao_lp WHERE empresa_id = $1 AND competencia = $2`,
    [empresaId, competencia]
  );
  if (!r.rows[0]) return null;
  const row = r.rows[0];
  const semMovimento = dctfwebService.inferirSemMovimento(row);
  const base = {
    ...row.resultado,
    id: row.id,
    mitJson: row.mit_json,
    transmitidoEm: row.transmitido_em,
    protocoloMit: row.protocolo_mit,
    dctfTransmitidoEm: row.dctf_transmitido_em,
    dctfNumeroRecibo: row.dctf_numero_recibo,
    semMovimento,
    dctfPendente: !!row.transmitido_em && !semMovimento && !row.dctf_transmitido_em,
    fechadoEm: row.fechado_em,
    salvoEm: row.atualizado_em,
    receitaMesSalva: Number(row.receita_mes) || 0,
  };
  const enriquecido = enriquecerIssNoResultado(base, empresa.iss_aliquota);
  if (enriquecido !== base && enriquecido.impostos?.iss) {
    await pool.query(
      `UPDATE empresa_apuracao_lp SET resultado = $3::jsonb, atualizado_em = NOW()
       WHERE empresa_id = $1 AND competencia = $2`,
      [empresaId, competencia, JSON.stringify(enriquecido)]
    );
  }
  return enriquecido;
}

async function gerarMitJson(userId, empresaId, ano, mes, cpfResponsavel) {
  const empresa = await assertEmpresa(userId, empresaId);
  if (!empresa) return null;

  let apuracao = await buscarSalva(userId, empresaId, ano, mes);
  if (!apuracao) {
    apuracao = await apurar(userId, empresaId, ano, mes);
  }
  if (!apuracao) return null;

  const resp = resolverCpfResponsavel(empresa, cpfResponsavel);
  const { resolverContadorEscritorio } = require('../cps/contador-escritorio.service');
  const contador = await resolverContadorEscritorio();
  if (!contador.crc || contador.crc === '—') {
    const err = new Error('MIT: CRC do contador ausente na marca. Cadastre em Config. escritório → Dados.');
    err.status = 422;
    throw err;
  }
  const mit = buildMitJson({
    ano,
    mes,
    impostos: apuracao.impostos,
    cpfResponsavel: resp.cpf,
    cnpj: empresa.cnpj,
    empresa,
    contadorCrc: contador.crc,
    contadorEmail: null,
    contadorTelefone: null,
  });

  const competencia = competenciaParam(ano, mes);
  await pool.query(
    `UPDATE empresa_apuracao_lp SET mit_json = $3::jsonb, atualizado_em = NOW()
     WHERE empresa_id = $1 AND competencia = $2`,
    [empresaId, competencia, JSON.stringify(mit.mitJson)]
  );

  return {
    apuracao,
    mitJson: mit.mitJson,
    semMovimento: mit.semMovimento,
    nomeArquivo: mit.nomeArquivo,
    observacaoMit: mit.observacao,
    responsavel: {
      nome: resp.nome,
      cpfCadastrado: true,
      pendente: false,
    },
  };
}

async function transmitirMit(userId, empresaId, ano, mes, cpfResponsavel) {
  const empresa = await assertEmpresa(userId, empresaId);
  if (!empresa) return null;

  const mitGerado = await gerarMitJson(userId, empresaId, ano, mes, cpfResponsavel);
  const { apuracao, mitJson, semMovimento, nomeArquivo, observacaoMit } = mitGerado;
  if (!apuracao.validacoes?.ok) {
    const err = new Error(apuracao.validacoes.erros.join(' '));
    err.status = 400;
    throw err;
  }

  const resp = await integraContador.encerrarApuracaoMit(empresa.cnpj, mitJson, { semMovimento });
  const competencia = competenciaParam(ano, mes);
  const dadosSerpro = resp.dadosParsed || resp.mit || {};
  const protocoloReceita =
    dadosSerpro.protocoloEncerramento ||
    dadosSerpro.protocolo ||
    dadosSerpro.numeroProtocolo ||
    dadosSerpro.Protocolo ||
    null;
  // Simulado: o protocolo fica marcado para nunca ser confundido com entrega real.
  const protocolo = resp.mock
    ? `SIMULADO-${protocoloReceita || Date.now()}`
    : protocoloReceita;
  const transmitidoEm = resp.transmitidoEm || new Date().toISOString();

  await pool.query(
    `UPDATE empresa_apuracao_lp
     SET transmitido_em = NOW(), protocolo_mit = $3, mit_json = $4::jsonb, atualizado_em = NOW()
     WHERE empresa_id = $1 AND competencia = $2`,
    [empresaId, competencia, protocolo, JSON.stringify(mitJson)]
  );

  const comprovante = await lpEntregaService.registrarMitTransmissaoSerpro(
    userId,
    empresaId,
    competencia,
    {
      cnpj: empresa.cnpj,
      protocolo,
      semMovimento,
      serproResp: resp,
      mitJson,
    }
  );

  let dctfAutomatica = null;
  if (semMovimento) {
    dctfAutomatica = await dctfwebService.registrarDctfAutomatica(
      userId,
      empresaId,
      competencia,
      { cnpj: empresa.cnpj, protocoloMit: protocolo }
    );
  }

  return {
    empresaId: empresa.id,
    competencia,
    semMovimento,
    nomeArquivo,
    observacaoMit,
    transmitidoEm,
    protocolo,
    mock: !!resp.mock,
    mensagens: resp.mensagens || [],
    comprovante: {
      nome: `MIT-Serpro-${competencia}.json`,
      validado: true,
    },
    mitAuditoriaOk: true,
    dctfPendente: !semMovimento,
    dctfAutomatica: !!dctfAutomatica,
  };
}

async function listarMitSerpro(userId, empresaId, ano, mes) {
  const empresa = await assertEmpresa(userId, empresaId);
  if (!empresa) return null;

  const res = await integraContador.consultarListaApuracoesMit(empresa.cnpj, { ano, mes });
  return {
    empresaId,
    cnpj: empresa.cnpj,
    ...res,
  };
}

async function consultarMitSerpro(userId, empresaId, idApuracao) {
  const empresa = await assertEmpresa(userId, empresaId);
  if (!empresa) return null;

  const res = await integraContador.consultarApuracaoMit(empresa.cnpj, idApuracao);
  return {
    empresaId,
    cnpj: empresa.cnpj,
    ...res,
  };
}

function competenciaDePeriodoApuracao(periodo) {
  const d = String(periodo || '').replace(/\D/g, '');
  if (d.length >= 6) return d.slice(0, 6);
  return null;
}

function extrairProtocoloMit(dados) {
  if (!dados || typeof dados !== 'object') return null;
  return (
    dados.protocoloEncerramento
    || dados.ProtocoloEncerramento
    || dados.protocolo
    || dados.Protocolo
    || dados.numeroProtocolo
    || dados.NumeroProtocolo
    || null
  );
}

/** Baixa comprovante MIT do e-CAC (apuração encerrada) e grava na auditoria LP. */
async function sincronizarReciboMit(userId, empresaId, ano, mes) {
  const empresa = await assertEmpresa(userId, empresaId);
  if (!empresa) return null;

  const cfg = getConfig();
  if (!cfg.ready && !cfg.mock) {
    const err = new Error(
      'Sincronização indisponível — configure certificado Serpro e procuração e-CAC.'
    );
    err.status = 503;
    throw err;
  }

  const competencia = competenciaParam(ano, mes);
  if (!competencia) {
    const err = new Error('Competência inválida.');
    err.status = 400;
    throw err;
  }

  const lista = await integraContador.consultarListaApuracoesMit(empresa.cnpj, { ano, mes });
  const candidatas = (lista.apuracoes || []).filter(
    (a) => competenciaDePeriodoApuracao(a.periodoApuracao) === competencia
  );

  if (!candidatas.length) {
    const err = new Error(
      `Nenhuma apuração MIT encontrada no e-CAC para ${String(mes).padStart(2, '0')}/${ano}.`
    );
    err.status = 404;
    throw err;
  }

  const encerrada = candidatas.find((a) => a.situacao === 3) || candidatas[0];
  if (encerrada.situacao !== 3) {
    const err = new Error(
      `Apuração MIT de ${String(mes).padStart(2, '0')}/${ano} ainda não está encerrada no e-CAC (${encerrada.situacaoLabel || 'em edição'}).`
    );
    err.status = 400;
    throw err;
  }

  const consulta = await integraContador.consultarApuracaoMit(empresa.cnpj, encerrada.idApuracao);
  const dados = consulta.dados || {};
  const protocolo = extrairProtocoloMit(dados) || extrairProtocoloMit(consulta.apuracao);
  const valorTotal = Number(
    encerrada.valorTotalApurado ?? dados.valorTotalApurado ?? dados.ValorTotalApurado ?? 0
  );
  const semMovimento = valorTotal <= 0;

  await lpEntregaService.registrarMitSincronizacaoSerpro(userId, empresaId, competencia, {
    cnpj: empresa.cnpj,
    idApuracao: encerrada.idApuracao,
    protocolo,
    semMovimento,
    valorTotalApurado: valorTotal,
    consultaResp: consulta,
    listaResp: lista,
  });

  await pool.query(
    `UPDATE empresa_apuracao_lp
     SET transmitido_em = COALESCE(transmitido_em, NOW()),
         protocolo_mit = COALESCE(protocolo_mit, $3),
         atualizado_em = NOW()
     WHERE empresa_id = $1 AND competencia = $2`,
    [empresaId, competencia, protocolo ? String(protocolo) : null]
  );

  const auditoria = await lpEntregaService.statusAuditoria(userId, empresaId, ano, mes);

  return {
    empresaId,
    competencia,
    idApuracao: encerrada.idApuracao,
    protocolo: protocolo ? String(protocolo) : null,
    semMovimento,
    valorTotalApurado: valorTotal,
    mock: !!(lista.mock || consulta.mock),
    mensagens: [...(lista.mensagens || []), ...(consulta.mensagens || [])],
    mitAuditoriaOk: true,
    auditoria,
  };
}

async function apurarHistorico(userId, empresaId, ano = 'todos', mes = 'todos') {
  const empresa = await assertEmpresa(userId, empresaId);
  if (!empresa) return null;

  if (!isLucroPresumido(empresa.regime_tributario)) {
    const err = new Error('Apuração disponível apenas para Lucro Presumido.');
    err.status = 400;
    throw err;
  }

  const competencias = await competenciasComFaturamento(empresaId, ano, mes);
  const linhas = [];

  for (const item of competencias) {
    const resultado = await apurar(userId, empresaId, item.ano, item.mes);
    if (resultado) linhas.push(resultado);
  }

  return {
    empresaId,
    apuradas: linhas.length,
    linhas,
  };
}

module.exports = {
  apurar,
  apurarHistorico,
  buscarSalva,
  competenciasComFaturamento,
  gerarMitJson,
  listarMitSerpro,
  consultarMitSerpro,
  sincronizarReciboMit,
  transmitirMit,
  isLucroPresumido,
};
