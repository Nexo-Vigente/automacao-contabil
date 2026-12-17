/**
 * API fiscal — Fase 1: situação fiscal (Serpro Integra Contador / SITFIS).
 */
const empresasService = require('../services/empresas.service');
const faturamentoService = require('../modulos/financeiro/faturamento.service');
const faturamentoRelatorioService = require('../modulos/financeiro/faturamento-relatorio.service');
const faturamentoImportLog = require('../modulos/financeiro/faturamento-import-log.service');
const pgdasPreviaPdfService = require('../modulos/serpro/pgdas-previa-pdf.service');
const pgdasTransmissaoService = require('../modulos/serpro/pgdas-transmissao.service');
const faturamentoPgdasSync = require('../modulos/financeiro/faturamento-pgdas-sync.service');
const apuracaoLpService = require('../modulos/serpro/apuracao-lp.service');
const apuracaoLpRelatorioPdfService = require('../modulos/serpro/apuracao-lp-relatorio-pdf.service');
const efdContribuicoesService = require('../modulos/serpro/efd-contribuicoes.service');
const obrigacoesMesService = require('../modulos/serpro/obrigacoes-mes.service');
const dashboardAgendaService = require('../services/dashboard-agenda.service');
const lpEntregaService = require('../modulos/serpro/lp-entrega.service');
const snEntregaService = require('../modulos/serpro/sn-entrega.service');
const meiEntregaService = require('../modulos/serpro/mei-entrega.service');
const pgdasReceitasOpcaoService = require('../modulos/serpro/pgdas-receitas-opcao.service');
const pgdasFolhaAnteriorService = require('../modulos/serpro/pgdas-folha-anterior.service');
const pgdasRegimeApuracaoService = require('../modulos/serpro/pgdas-regime-apuracao.service');
const pgdasDefisService = require('../modulos/serpro/pgdas-defis.service');
const dctfwebService = require('../modulos/serpro/dctfweb.service');
const certificadoService = require('../modulos/serpro/empresa-certificado.service');
const caixaPostalService = require('../modulos/serpro/caixa-postal.service');
const integraContador = require('../modulos/serpro/fiscal/integra-contador.service');
const serproCache = require('../modulos/serpro/serpro-cache.service');
const serproUsage = require('../modulos/serpro/serpro-usage.service');
const nfseImport = require('../modulos/nfse/nfse-import.service');
const nfseEmissao = require('../modulos/nfse/nfse-emissao.service');
const { getStore } = require('../utils/serproRequestContext');
const quadroService = require('../services/quadro.service');
const { buildDeclaracaoPgdasPayload } = require('../utils/pgdasDeclaracaoPayload');
const {
  competenciasRbt12,
  montarMemoriaCalculo,
} = require('../utils/pgdasMemoriaCalculo');
const { getConfig, onlyDigits } = require('../modulos/serpro/fiscal/serpro-config');
const {
  aplicarNomesPgdasDocs,
  nomeGuiaDas,
  nomeExtratoDas,
} = require('../utils/nomeArquivoFiscal');
const logger = require('../utils/logger');
const PDFDocument = require('pdfkit');
const { limiteCompetenciaDemo } = require('../nucleo/tenant/demo-periodo');
const { percentuaisParcela, repartirCentavos } = require('../modulos/reforma/documento-v3/composicao-das-v3');

/** Código de tributo do PGDAS-D por chave da repartição oficial do Simples. */
const CODIGO_TRIBUTO_PGDAS = Object.freeze({
  irpj: 1001, csll: 1002, cofins: 1004, pis: 1005, cpp: 1006, icms: 1007, ipi: 1008, iss: 1010,
});

function numOrZero(v) {
  const n = Number(v);
  return Number.isNaN(n) ? 0 : n;
}

/** Resposta da API sem payload bruto do Serpro; PDF em campo dedicado. */
function shapeSituacaoFiscalResponse(resultado) {
  const dados = resultado?.relatorio?.dados || {};
  const pdfBase64 = dados.pdf || dados.relatorioPdf || null;
  const { pdf, relatorioPdf, ...dadosResumo } = dados;

  const relatorio = {
    status: resultado.relatorio?.status,
    mensagens: resultado.relatorio?.mensagens || [],
    pdfDisponivel: !!pdfBase64,
    pdfBase64: pdfBase64 || undefined,
    dados: Object.keys(dadosResumo).length ? dadosResumo : undefined,
  };

  const {
    relatorio: _r,
    ...resto
  } = resultado;

  return { ...resto, relatorio };
}

function empresaExigeProcuracaoEcac(cnpjEmpresa) {
  const cfg = getConfig();
  const contratante = onlyDigits(cfg.cnpjContratante);
  const empresa = onlyDigits(cnpjEmpresa);
  return contratante.length === 14 && empresa.length === 14 && contratante !== empresa;
}

function gerarSituacaoFiscalDemoPdf(empresa) {
  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({ size: 'A4', margin: 48 });
    const chunks = [];
    doc.on('data', (chunk) => chunks.push(chunk));
    doc.on('error', reject);
    doc.on('end', () => resolve(Buffer.concat(chunks).toString('base64')));
    const finalCnpj = String(empresa.cnpj || '').replace(/\D/g, '');
    const variante = Number(finalCnpj.slice(-3)) % 3;
    const cenarios = [
      ['REGULAR', 'Nenhuma pendência fiscal simulada.'],
      ['ATENÇÃO', 'DCTFWeb de 05/2026 pendente — cenário fictício para demonstração.'],
      ['ATENÇÃO', 'Divergência de pagamento do DAS — cenário fictício para demonstração.'],
    ];
    const [status, detalhe] = cenarios[variante];
    doc.fontSize(18).text('SITUAÇÃO FISCAL — DEMONSTRAÇÃO', { align: 'center' });
    doc.moveDown().fontSize(10).text('DOCUMENTO FICTÍCIO · NÃO EMITIDO PELA RECEITA FEDERAL', { align: 'center' });
    doc.moveDown(2).fontSize(12).text(`Empresa: ${empresa.razao_social || empresa.nome_fantasia || 'Empresa demonstração'}`);
    doc.text(`CNPJ fictício: ${empresa.cnpj || '—'}`);
    doc.text(`Regime: ${empresa.regime_tributario || '—'}`);
    doc.moveDown(2).fontSize(15).text(`Resultado simulado: ${status}`);
    doc.moveDown().fontSize(11).text(detalhe);
    doc.moveDown(2).fontSize(9).text('Este relatório existe somente para apresentar e testar a plataforma. Não representa consulta, certidão, diagnóstico ou posição oficial da Receita Federal.');
    doc.end();
  });
}

function dataVencimentoDas(competencia) {
  const ano = Number(String(competencia).slice(0, 4));
  const mes = Number(String(competencia).slice(4, 6));
  const d = new Date(ano, mes, 20);
  while (d.getDay() === 0 || d.getDay() === 6) d.setDate(d.getDate() - 1);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

async function painelDasDemo(req, empresa, ano) {
  const limite = limiteCompetenciaDemo(req);
  const { rows } = await req.db.tenant.query(
    `SELECT competencia,
            COALESCE(SUM(COALESCE(valor_receita, valor_servico)), 0)::float AS receita
       FROM empresa_faturamento_notas
      WHERE empresa_id = $1
        AND competencia LIKE $2
        AND competencia <= $3
        AND situacao IS DISTINCT FROM 'cancelada'
        AND COALESCE(apenas_contabil, false) = false
        AND COALESCE(impacta_faturamento, COALESCE(sentido, 'emitida') = 'emitida') = true
      GROUP BY competencia
      ORDER BY competencia DESC`,
    [empresa.id, `${ano}%`, limite]
  );
  const calculos = [];
  for (const row of rows) {
    // Sequencial: cada cálculo consulta o faturamento e a folha da demonstração.
    calculos.push(await calcularDasDemo(req, empresa, String(row.competencia), { receitaPa: Number(row.receita) || 0 }));
  }
  const competencias = rows.map((row, index) => {
    const periodo = String(row.competencia);
    const receita = Number(row.receita) || 0;
    const valorDas = calculos[index].valor;
    const pago = index > 0;
    return {
      periodoApuracao: periodo,
      competenciaLabel: `${periodo.slice(4, 6)}/${periodo.slice(0, 4)}`,
      operacao: 'Declaração original · demonstração',
      numeroDeclaracao: `DEMO${empresa.id}${periodo}`,
      numeroDas: `99${String(empresa.id).padStart(5, '0')}${periodo}`,
      // Contrato do painel real: valorDeclarado/valorPrincipal = imposto declarado
      // (DAS), nunca a receita. A receita fica em receitaBruta para conferência.
      receitaBruta: receita,
      valorDeclarado: valorDas,
      valorPrincipal: pago ? valorDas : undefined,
      valorDas,
      dataVencimento: dataVencimentoDas(periodo),
      status: pago ? 'pago' : 'aberto',
      pago,
      pagamento: pago
        ? { dataArrecadacao: `${periodo.slice(0, 4)}-${periodo.slice(4, 6)}-18`, valorPrincipal: valorDas, valorTotal: valorDas }
        : null,
      valorTotalPago: pago ? valorDas : undefined,
      mock: true,
    };
  });
  // Transmissões da demonstração entram no painel no mesmo formato do escritório.
  const painel = await pgdasTransmissaoService.comporPainelComTransmissoesLocais(empresa.id, ano, { competencias });
  const lista = painel?.competencias || competencias;
  return {
    ...painel,
    empresaId: empresa.id,
    razaoSocial: empresa.razao_social,
    cnpj: empresa.cnpj,
    regimeTributario: empresa.regime_tributario,
    anoCalendario: ano,
    competencias: lista,
    totalDeclaradas: lista.length,
    consultadoEm: new Date().toISOString(),
    demonstracao: true,
    fromCache: false,
  };
}

async function receitaPeriodoDemo(req, empresaId, periodo) {
  const r = await req.db.tenant.query(
    `SELECT COALESCE(SUM(COALESCE(valor_receita, valor_servico)), 0)::float AS receita
       FROM empresa_faturamento_notas
      WHERE empresa_id=$1 AND competencia=$2
        AND situacao IS DISTINCT FROM 'cancelada'
        AND COALESCE(apenas_contabil, false)=false
        AND COALESCE(impacta_faturamento, COALESCE(sentido, 'emitida')='emitida')=true`,
    [empresaId, periodo]
  );
  return Number(r.rows[0]?.receita) || 0;
}

/**
 * DAS da demonstração pelo mesmo motor da plataforma: memória de cálculo do PGDAS
 * (RBT12, anexo, faixa e fator R) e repartição oficial por tributo.
 * Painel, guia, extrato e transmissão de demonstração usam este único cálculo.
 */
async function calcularDasDemo(req, empresa, periodo, opts = {}) {
  const userId = req.user?.id;
  const receita = opts.receitaPa != null ? numOrZero(opts.receitaPa) : await receitaPeriodoDemo(req, empresa.id, periodo);
  const totaisPorCompetencia = await faturamentoService.totaisPorCompetencias(userId, empresa.id, competenciasRbt12(periodo));
  let anexoCadastro = null;
  if (!opts.idAtividade) {
    const anexos = await quadroService.getAnexosFromEmpresa(empresa).catch(() => []);
    anexoCadastro = (anexos || [])[0] || 'III';
  }
  let fs12 = opts.fs12;
  if (fs12 === undefined) {
    const folha = await pgdasFolhaAnteriorService.montarParaDeclaracao(userId, empresa.id, periodo).catch(() => null);
    fs12 = folha?.temSalvo
      ? folha.payload.filter((f) => Number(f.pa) !== Number(periodo)).reduce((t, f) => t + numOrZero(f.valor), 0)
      : null;
  }
  const memoria = montarMemoriaCalculo({
    periodoApuracao: periodo,
    receitaPa: receita,
    idAtividade: opts.idAtividade || null,
    anexo: anexoCadastro,
    fs12,
    dataInicioAtividade: empresa.data_inicio_atividade,
    totaisPorCompetencia,
  });
  const dasCentavos = Math.max(0, Math.round(numOrZero(memoria.dasEstimado) * 100));
  let valoresDevidos = [];
  if (dasCentavos > 0) {
    const { percentuais } = percentuaisParcela({
      anexo: memoria.anexoEfetivo,
      faixa: memoria.faixa,
      percentualCalculo: memoria.aliquotaEfetiva * 100,
      dasCentavos,
      valorCentavos: Math.round(receita * 100),
    });
    const centavos = repartirCentavos(dasCentavos, percentuais);
    valoresDevidos = Object.entries(centavos)
      .filter(([, c]) => c > 0)
      .map(([chave, c]) => ({ codigoTributo: CODIGO_TRIBUTO_PGDAS[chave], valor: c / 100 }));
  }
  return { receita, memoria, valor: dasCentavos / 100, valoresDevidos };
}

function gerarPgdasDemoPdf({ titulo, empresa, periodo, linhas = [] }) {
  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({ size: 'A4', margin: 48 });
    const chunks = [];
    doc.on('data', (chunk) => chunks.push(chunk));
    doc.on('error', reject);
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.fontSize(18).text(`${titulo} — DEMONSTRAÇÃO`, { align: 'center' });
    doc.moveDown().fontSize(10).text('DOCUMENTO FICTÍCIO · NÃO EMITIDO PELO SIMPLES NACIONAL OU RECEITA FEDERAL', { align: 'center' });
    doc.moveDown(2).fontSize(12).text(`Empresa: ${empresa.razao_social || empresa.nome_fantasia || 'Empresa demonstração'}`);
    doc.text(`CNPJ fictício: ${empresa.cnpj || '—'}`);
    doc.text(`Competência: ${periodo.slice(4, 6)}/${periodo.slice(0, 4)}`);
    doc.moveDown();
    for (const linha of linhas) doc.text(linha);
    doc.moveDown(2).fontSize(9).text('Arquivo gerado localmente para apresentação. Não possui validade fiscal, jurídica ou financeira.');
    doc.end();
  });
}

async function dadosDasDemo(req, empresa, periodo, titulo = 'GUIA DAS') {
  const { receita, valor, memoria } = await calcularDasDemo(req, empresa, periodo);
  const buffer = await gerarPgdasDemoPdf({
    titulo, empresa, periodo,
    linhas: [
      `Receita bruta demonstrativa: R$ ${receita.toLocaleString('pt-BR', { minimumFractionDigits: 2 })}`,
      `Anexo ${memoria.anexoEfetivo} · faixa ${memoria.faixa} · alíquota efetiva ${(memoria.aliquotaEfetiva * 100).toFixed(4).replace('.', ',')}%`,
      `Valor demonstrativo do DAS: R$ ${valor.toLocaleString('pt-BR', { minimumFractionDigits: 2 })}`,
      `Vencimento demonstrativo: ${dataVencimentoDas(periodo).split('-').reverse().join('/')}`,
    ],
  });
  return { receita, valor, buffer };
}

async function statusConfig(req, res) {
  try {
    const userId = req.user?.id;
    if (userId) {
      const escritorioService = require('../modulos/cps/escritorio-responsavel.service');
      const statusData = await escritorioService.getStatus(userId);
      return res.json({
        escritorio: statusData,
        serpro: statusData.serpro,
      });
    }
    const cfg = getConfig();
    return res.json({
      serpro: {
        mock: cfg.mock,
        ready: cfg.ready,
        certConfigured: cfg.certExists,
        certPasswordConfigured: !!cfg.certPassword,
        consumerKeyConfigured: !!cfg.consumerKey,
        cnpjContratante: cfg.cnpjContratante,
      },
    });
  } catch (err) {
    logger.error('FISCAL_STATUS', err.message, req);
    return res.status(500).json({ error: 'Erro ao verificar configuração Serpro.' });
  }
}

async function consultarSituacao(req, res) {
  const userId = req.user?.id;
  if (!userId) return res.status(401).json({ error: 'Não autenticado.' });

  const empresaId = parseInt(req.params.empresaId, 10);
  if (Number.isNaN(empresaId)) {
    return res.status(400).json({ error: 'empresaId inválido.' });
  }

  // Só sincroniza (Apoiar + Emitir) com ?sync/?force — load sem sync = R$ 0.
  const sync = req.query.sync === 'true' || req.query.force === 'true';

  try {
    const empresa = await empresasService.buscarPorId(empresaId, userId);
    if (!empresa) {
      return res.status(404).json({ error: 'Empresa não encontrada.' });
    }

    const baseInfo = {
      empresaId: empresa.id,
      razaoSocial: empresa.razao_social,
      cnpj: empresa.cnpj,
      regimeTributario: empresa.regime_tributario,
      exigeProcuracaoEcac: empresaExigeProcuracaoEcac(empresa.cnpj),
    };

    if (req.tenant?.ambiente_tipo === 'demo') {
      const pdfBase64 = await gerarSituacaoFiscalDemoPdf(empresa);
      return res.json({
        ...baseInfo,
        demonstracao: true,
        consultadoEm: new Date().toISOString(),
        fromCache: false,
        relatorio: {
          status: 200,
          mensagens: ['Relatório fictício gerado localmente para demonstração.'],
          pdfDisponivel: true,
          pdfBase64,
        },
      });
    }

    // Carregamento normal: NÃO chama o Serpro. Devolve o último relatório SITFIS já
    // emitido e gravado no banco (custo R$ 0), em qualquer navegador.
    if (!sync) {
      const ultimo = await serproCache.getUltimoPorMetodo(empresa.cnpj, 'raw:Emitir:RELATORIOSITFIS92').catch(() => null);
      const sp = ultimo?.payload?.sp || null;
      let dadosRel = sp?.dados ?? null;
      if (typeof dadosRel === 'string') {
        try { dadosRel = JSON.parse(dadosRel); } catch { dadosRel = null; }
      }
      if (dadosRel && (dadosRel.pdf || dadosRel.relatorioPdf)) {
        return res.json({
          ...baseInfo,
          ...shapeSituacaoFiscalResponse({
            relatorio: { status: sp.status, mensagens: sp.mensagens || [], dados: dadosRel },
            consultadoEm: new Date(ultimo.sincronizadoEm).toISOString(),
          }),
          fromCache: true,
        });
      }
      return res.json({
        ...baseInfo,
        naoSincronizado: true,
        fromCache: false,
        relatorio: { pdfDisponivel: false, mensagens: [], status: 200 },
      });
    }

    const cfg = getConfig();
    if (!cfg.ready && !cfg.mock) {
      return res.status(503).json({
        error:
          'Integração Serpro não configurada. Preencha SERPRO_* no .env ou use SERPRO_MOCK=true.',
        serpro: {
          mock: cfg.mock,
          certPasswordConfigured: !!cfg.certPassword,
        },
      });
    }

    const store = getStore();
    if (store) store.permitirSerpro = true;

    const resultado = await integraContador.consultarSituacaoFiscal(empresa.cnpj);

    return res.json({
      ...baseInfo,
      ...shapeSituacaoFiscalResponse(resultado),
    });
  } catch (err) {
    return handleFiscalSerproError(
      err,
      req,
      res,
      'FISCAL_SITUACAO',
      'Erro ao consultar situação fiscal.'
    );
  }
}

function handleFiscalSerproError(err, req, res, logTag, fallbackMsg) {
  logger.error(logTag, err.message, req);
  const msg = err.message || fallbackMsg;
  if (err.code === 'SERPRO_INDISPONIVEL') {
    return res.status(503).json({
      error: msg,
      code: 'SERPRO_INDISPONIVEL',
      serpro: true,
      retryable: true,
    });
  }
  const isAuth = /autenticação|token|certificado|senha|SERPRO_CERT/i.test(msg);
  const isProcuracao = /procuração|procuracao|autorização|permissão/i.test(msg);
  const status = isAuth ? 502 : isProcuracao ? 403 : 502;
  return res.status(status).json({ error: msg });
}

async function painelDas(req, res) {
  const userId = req.user?.id;
  if (!userId) return res.status(401).json({ error: 'Não autenticado.' });

  const empresaId = parseInt(req.params.empresaId, 10);
  if (Number.isNaN(empresaId)) {
    return res.status(400).json({ error: 'empresaId inválido.' });
  }

  const ano = String(req.query.ano || new Date().getFullYear()).replace(/\D/g, '').slice(0, 4);
  if (ano.length !== 4) {
    return res.status(400).json({ error: 'Informe o ano-calendário (AAAA).' });
  }

  // Só sincroniza (chama o Serpro, que é pago) quando pedido explicitamente.
  const sync = req.query.sync === 'true' || req.query.force === 'true';

  try {
    const empresa = await empresasService.buscarPorId(empresaId, userId);
    if (!empresa) {
      return res.status(404).json({ error: 'Empresa não encontrada.' });
    }

    const baseInfo = {
      empresaId: empresa.id,
      razaoSocial: empresa.razao_social,
      cnpj: empresa.cnpj,
      regimeTributario: empresa.regime_tributario,
      exigeProcuracaoEcac: empresaExigeProcuracaoEcac(empresa.cnpj),
    };

    if (req.tenant?.ambiente_tipo === 'demo') {
      return res.json(await painelDasDemo(req, empresa, ano));
    }

    // 💾 Carregamento normal: serve do cache do banco. NÃO chama o Serpro → custo R$ 0.
    if (!sync) {
      const cached = await serproCache.getCache(empresa.cnpj, 'das-painel', ano);
      const painel = await pgdasTransmissaoService.comporPainelComTransmissoesLocais(
        empresa.id,
        ano,
        cached?.payload || { competencias: [] }
      );
      if (cached) {
        return res.json({ ...baseInfo, ...painel, fromCache: true, sincronizadoEm: cached.sincronizadoEm });
      }
      // Sem fotografia Serpro: transmissões da plataforma continuam disponíveis a custo zero.
      return res.json({
        ...baseInfo,
        ...painel,
        naoSincronizado: true,
        fromCache: false,
      });
    }

    // 🔄 Sincronizar (explícito): aí sim chama o Serpro e atualiza o cache.
    const cfg = getConfig();
    if (!cfg.ready && !cfg.mock) {
      return res.status(503).json({
        error:
          'Integração Serpro não configurada. Preencha SERPRO_* no .env ou use SERPRO_MOCK=true.',
        serpro: { mock: cfg.mock, certPasswordConfigured: !!cfg.certPassword },
      });
    }

    // 🛡️ Guard de procuração e-CAC: se a ÚLTIMA consulta Serpro deste CNPJ falhou por
    // falta de procuração (HTTP 403), não repetimos a chamada paga que vai falhar de
    // novo. Só libera com confirmação explícita (após o contador regularizar a procuração).
    const confirmarSemProcuracao = req.query.confirmarSemProcuracao === 'true';
    if (!confirmarSemProcuracao && baseInfo.exigeProcuracaoEcac) {
      const proc = await serproUsage.statusProcuracao(empresa.cnpj);
      if (proc.bloqueada) {
        const cached = await serproCache.getCache(empresa.cnpj, 'das-painel', ano);
        const painel = await pgdasTransmissaoService.comporPainelComTransmissoesLocais(
          empresa.id,
          ano,
          cached?.payload || { competencias: [] }
        );
        return res.json({
          ...baseInfo,
          ...painel,
          fromCache: !!cached,
          sincronizadoEm: cached?.sincronizadoEm || null,
          naoSincronizado: !cached,
          semProcuracao: true,
          procuracaoUltimaFalhaEm: proc.ultimoEm,
        });
      }
    }

    const store = getStore();
    if (store) store.permitirSerpro = true; // marca a chamada como sincronização explícita

    // Sync incremental: reaproveita do cache os valores dos meses passados; só reconsulta o mês mais recente.
    let valoresConhecidos = null;
    try {
      const cachePrev = await serproCache.getCache(empresa.cnpj, 'das-painel', ano);
      const comps = cachePrev?.payload?.competencias;
      if (Array.isArray(comps) && comps.length) {
        const maisRecente = comps
          .map((c) => c.periodoApuracao)
          .filter(Boolean)
          .sort((a, b) => String(b).localeCompare(String(a)))[0];
        valoresConhecidos = {};
        for (const c of comps) {
          if (
            c.periodoApuracao &&
            c.periodoApuracao !== maisRecente &&
            c.valorDeclarado != null &&
            c.valorDeclarado !== ''
          ) {
            valoresConhecidos[c.periodoApuracao] = c.valorDeclarado;
          }
        }
      }
    } catch {
      valoresConhecidos = null;
    }

    const resultado = await integraContador.consultarPainelDasSimples(empresa.cnpj, ano, { valoresConhecidos });
    try {
      await serproCache.setCache(empresa.cnpj, 'das-painel', ano, resultado);
    } catch {
      /* cache best-effort: não bloqueia a resposta */
    }

    const painel = await pgdasTransmissaoService.comporPainelComTransmissoesLocais(
      empresa.id,
      ano,
      resultado
    );
    return res.json({ ...baseInfo, ...painel, fromCache: false, sincronizadoEm: new Date().toISOString() });
  } catch (err) {
    return handleFiscalSerproError(err, req, res, 'FISCAL_DAS_PAINEL', 'Erro ao consultar painel DAS.');
  }
}

async function pgdasDeclaracaoRecibo(req, res) {
  const userId = req.user?.id;
  if (!userId) return res.status(401).json({ error: 'Não autenticado.' });

  const empresaId = parseInt(req.params.empresaId, 10);
  const periodo = String(req.query.periodo || '').replace(/\D/g, '');
  if (Number.isNaN(empresaId)) {
    return res.status(400).json({ error: 'empresaId inválido.' });
  }
  if (periodo.length !== 6) {
    return res.status(400).json({ error: 'Informe periodo no formato AAAAMM.' });
  }

  try {
    const empresa = await empresasService.buscarPorId(empresaId, userId);
    if (!empresa) {
      return res.status(404).json({ error: 'Empresa não encontrada.' });
    }

    if (req.tenant?.ambiente_tipo === 'demo') {
      const receita = await receitaPeriodoDemo(req, empresa.id, periodo);
      const recibo = await gerarPgdasDemoPdf({ titulo: 'RECIBO PGDAS-D', empresa, periodo, linhas: [`Receita declarada fictícia: R$ ${receita.toLocaleString('pt-BR', { minimumFractionDigits: 2 })}`, `Protocolo demonstrativo: DEMO-${empresa.id}-${periodo}`] });
      const declaracao = await gerarPgdasDemoPdf({ titulo: 'DECLARAÇÃO PGDAS-D', empresa, periodo, linhas: [`Receita bruta fictícia: R$ ${receita.toLocaleString('pt-BR', { minimumFractionDigits: 2 })}`, 'Operação: declaração original demonstrativa'] });
      return res.json({
        empresaId: empresa.id, razaoSocial: empresa.razao_social, cnpj: empresa.cnpj,
        demonstracao: true,
        numeroDeclaracao: `DEMO-${empresa.id}-${periodo}`,
        recibo: { pdf: recibo.toString('base64'), nomeArquivo: `recibo-demonstracao-${periodo}.pdf` },
        declaracao: { pdf: declaracao.toString('base64'), nomeArquivo: `declaracao-demonstracao-${periodo}.pdf` },
      });
    }

    const cfg = getConfig();
    if (!cfg.ready && !cfg.mock) {
      return res.status(503).json({ error: 'Integração Serpro não configurada.' });
    }

    const resultado = aplicarNomesPgdasDocs(
      empresa,
      periodo,
      await integraContador.consultarUltimaDeclaracaoReciboPgdas(empresa.cnpj, periodo)
    );

    return res.json({
      empresaId: empresa.id,
      razaoSocial: empresa.razao_social,
      cnpj: empresa.cnpj,
      ...resultado,
    });
  } catch (err) {
    return handleFiscalSerproError(err, req, res, 'FISCAL_PGDAS_DOCS', 'Erro ao baixar declaração/recibo PGDAS.');
  }
}

async function extratoDas(req, res) {
  const userId = req.user?.id;
  if (!userId) return res.status(401).json({ error: 'Não autenticado.' });

  const empresaId = parseInt(req.params.empresaId, 10);
  if (Number.isNaN(empresaId)) {
    return res.status(400).json({ error: 'empresaId inválido.' });
  }

  const numeroDas = String(req.query.numeroDas || '').trim();
  const periodo = String(req.query.periodo || '').replace(/\D/g, '').slice(0, 6);
  if (!numeroDas) {
    return res.status(400).json({ error: 'Informe numeroDas.' });
  }

  try {
    const empresa = await empresasService.buscarPorId(empresaId, userId);
    if (!empresa) {
      return res.status(404).json({ error: 'Empresa não encontrada.' });
    }

    if (req.tenant?.ambiente_tipo === 'demo') {
      const doc = await dadosDasDemo(req, empresa, periodo || limiteCompetenciaDemo(req), 'EXTRATO DAS');
      return res.json({
        empresaId: empresa.id, razaoSocial: empresa.razao_social, cnpj: empresa.cnpj,
        demonstracao: true, nomeArquivoExtrato: `extrato-das-demonstracao-${periodo}.pdf`,
        dados: { extrato: { pdf: doc.buffer.toString('base64'), nomeArquivo: `extrato-das-demonstracao-${periodo}.pdf` } },
      });
    }

    const cfg = getConfig();
    if (!cfg.ready && !cfg.mock) {
      return res.status(503).json({
        error:
          'Integração Serpro não configurada. Preencha SERPRO_* no .env ou use SERPRO_MOCK=true.',
        serpro: { mock: cfg.mock, certPasswordConfigured: !!cfg.certPassword },
      });
    }

    const resultado = await integraContador.consultarExtratoDas(empresa.cnpj, numeroDas);
    const nomeArquivoExtrato =
      periodo.length === 6 ? nomeExtratoDas(empresa, periodo) : nomeExtratoDas(empresa, '000000');

    return res.json({
      empresaId: empresa.id,
      razaoSocial: empresa.razao_social,
      cnpj: empresa.cnpj,
      nomeArquivoExtrato,
      ...resultado,
    });
  } catch (err) {
    return handleFiscalSerproError(err, req, res, 'FISCAL_DAS_EXTRATO', 'Erro ao consultar extrato do DAS.');
  }
}

async function gerarDas(req, res) {
  const userId = req.user?.id;
  if (!userId) return res.status(401).json({ error: 'Não autenticado.' });

  const empresaId = parseInt(req.params.empresaId, 10);
  if (Number.isNaN(empresaId)) {
    return res.status(400).json({ error: 'empresaId inválido.' });
  }

  const periodo = String(req.query.periodo || '').replace(/\D/g, '');
  if (periodo.length !== 6) {
    return res.status(400).json({ error: 'Informe o período no formato AAAAMM (ex.: 202605).' });
  }

  try {
    const empresa = await empresasService.buscarPorId(empresaId, userId);
    if (!empresa) {
      return res.status(404).json({ error: 'Empresa não encontrada.' });
    }

    if (req.tenant?.ambiente_tipo === 'demo') {
      const doc = await dadosDasDemo(req, empresa, periodo);
      return res.json({
        empresaId: empresa.id, razaoSocial: empresa.razao_social, cnpj: empresa.cnpj,
        regimeTributario: empresa.regime_tributario, demonstracao: true,
        nomeArquivoGuia: `guia-das-demonstracao-${periodo}.pdf`, periodoApuracao: periodo,
        das: { pdf: doc.buffer.toString('base64'), detalhamento: [{ pdf: doc.buffer.toString('base64'), dataVencimento: dataVencimentoDas(periodo), valores: { total: doc.valor, totalMoeda: doc.valor.toLocaleString('pt-BR', { minimumFractionDigits: 2 }) } }] },
      });
    }

    const cfg = getConfig();
    if (!cfg.ready && !cfg.mock) {
      return res.status(503).json({
        error:
          'Integração Serpro não configurada. Preencha SERPRO_* no .env ou use SERPRO_MOCK=true.',
        serpro: { mock: cfg.mock, certPasswordConfigured: !!cfg.certPassword },
      });
    }

    const resultado = await integraContador.gerarDasSimples(empresa.cnpj, periodo, null, {
      semRetry: true,
    });

    return res.json({
      empresaId: empresa.id,
      razaoSocial: empresa.razao_social,
      cnpj: empresa.cnpj,
      regimeTributario: empresa.regime_tributario,
      nomeArquivoGuia: nomeGuiaDas(empresa, periodo),
      ...resultado,
    });
  } catch (err) {
    return handleFiscalSerproError(err, req, res, 'FISCAL_DAS', 'Erro ao gerar o DAS.');
  }
}

async function pgdasPreparar(req, res) {
  const userId = req.user?.id;
  if (!userId) return res.status(401).json({ error: 'Não autenticado.' });

  const empresaId = parseInt(req.params.empresaId, 10);
  const periodo = String(req.query.periodo || '').replace(/\D/g, '');
  if (Number.isNaN(empresaId)) {
    return res.status(400).json({ error: 'empresaId inválido.' });
  }
  if (periodo.length !== 6) {
    return res.status(400).json({ error: 'Informe periodo no formato AAAAMM.' });
  }

  try {
    const cfg = getConfig();
    if (!cfg.ready && !cfg.mock) {
      return res.status(503).json({ error: 'Integração Serpro não configurada.' });
    }

    const empresa = await empresasService.buscarPorId(empresaId, userId);
    if (!empresa) {
      return res.status(404).json({ error: 'Empresa não encontrada.' });
    }

    const ano = periodo.slice(0, 4);
    const mes = String(Number(periodo.slice(4, 6)));
    const faturamento = await faturamentoService.listarMes(userId, empresaId, ano, mes);
    const painel = await integraContador.consultarPainelDasSimples(empresa.cnpj, ano);
    const comp = (painel.competencias || []).find((c) => c.periodoApuracao === periodo);
    // Detecção robusta de "já declarado": o painel vem do cache Serpro, que só atualiza no
    // Sincronizar (transmitir não mexe nele). Então cruza com o registro LOCAL de transmissões
    // (custo zero, cross-sessão) — assim uma competência recém-enviada já aparece como declarada.
    let transmissaoLocal = null;
    try {
      const mapaTx = await pgdasTransmissaoService.buscarUltimaPorCompetencia([empresaId], periodo);
      transmissaoLocal = mapaTx.get(empresaId) || null;
    } catch (_) {
      /* sem registro local — segue só com o painel */
    }
    const jaDeclarado = !!comp?.numeroDeclaracao || !!transmissaoLocal;
    const numeroDeclaracaoAnterior = comp?.numeroDeclaracao || transmissaoLocal?.numero_declaracao || null;
    const anexosSimples = await quadroService.getAnexosFromEmpresa(empresa);
    const pgdasPerfilService = require('../modulos/serpro/pgdas-perfil.service');
    const perfilPgdas = await pgdasPerfilService.buscarPerfil(empresaId, userId);
    const notasCompetencia = await pgdasPerfilService.listarNotasCompetencia(empresaId, periodo, {
      razaoSocial: empresa.razao_social,
      cnpj: empresa.cnpj,
      municipio: empresa.municipio,
      uf: empresa.uf,
    });
    const recorrencia = pgdasPerfilService.avaliarRecorrenciaAtividade(perfilPgdas, notasCompetencia);
    const idAtividadePerfil = pgdasPerfilService.sugerirIdDoPerfil(perfilPgdas);
    const idAtividadeSugerido = recorrencia.recorrente
      ? recorrencia.idAtividade
      : recorrencia.idAtividade || idAtividadePerfil;

    let regimeApuracao = 'Competência';
    let regimeApuracaoCodigo = 'COMPETENCIA';
    try {
      const regimeResp = await integraContador.consultarOpcaoRegimeApuracao(
        empresa.cnpj,
        periodo.slice(0, 4)
      );
      if (regimeResp?.opcao?.regimeApuracao) {
        regimeApuracao = regimeResp.opcao.regimeApuracao;
        regimeApuracaoCodigo = regimeResp.opcao.regimeCodigo || regimeApuracaoCodigo;
      }
    } catch {
      /* fallback — competência */
    }

    return res.json({
      empresaId: empresa.id,
      razaoSocial: empresa.razao_social,
      cnpj: empresa.cnpj,
      regimeTributario: empresa.regime_tributario,
      dataInicioAtividade: empresa.data_inicio_atividade || null,
      anexosSimples,
      regimeApuracao,
      regimeApuracaoCodigo,
      periodoApuracao: periodo,
      receitaInternoSugerida: faturamento?.resumo?.totalServico ?? 0,
      receitaExternoSugerida: 0,
      qtdNotasFaturamento: faturamento?.notas?.length ?? 0,
      qtdNotasCompetencia: notasCompetencia.length,
      tipoDeclaracao: jaDeclarado ? 2 : 1,
      jaDeclarado,
      numeroDeclaracaoAnterior,
      transmitidoEmAnterior: transmissaoLocal?.transmitido_em || null,
      semMovimentoAnterior: transmissaoLocal ? !!transmissaoLocal.sem_movimento : null,
      operacaoAnterior: comp?.operacao || null,
      mock: painel.mock,
      perfilPgdas: perfilPgdas?.configurado ? perfilPgdas : null,
      idAtividadeSugerido: idAtividadeSugerido || null,
      atividadeRecorrente: recorrencia.recorrente,
      requerAnaliseIa: recorrencia.requerAnalise,
      motivoAnalise: recorrencia.motivo,
      novosTomadores: recorrencia.novosTomadores || [],
      novosCodigosServico: recorrencia.novosCodigos || [],
    });
  } catch (err) {
    return handleFiscalSerproError(err, req, res, 'FISCAL_PGDAS_PREP', 'Erro ao preparar declaração PGDAS.');
  }
}

async function pgdasDeclarar(req, res) {
  const userId = req.user?.id;
  if (!userId) return res.status(401).json({ error: 'Não autenticado.' });

  const empresaId = parseInt(req.params.empresaId, 10);
  if (Number.isNaN(empresaId)) {
    return res.status(400).json({ error: 'empresaId inválido.' });
  }

  const body = req.body || {};
  const periodo = String(body.periodoApuracao || '').replace(/\D/g, '');
  if (periodo.length !== 6) {
    return res.status(400).json({ error: 'Informe periodoApuracao no formato AAAAMM.' });
  }

  try {
    const cfg = getConfig();
    if (!cfg.ready && !cfg.mock) {
      return res.status(503).json({ error: 'Integração Serpro não configurada.' });
    }

    const empresa = await empresasService.buscarPorId(empresaId, userId);
    if (!empresa) {
      return res.status(404).json({ error: 'Empresa não encontrada.' });
    }

    // Fator R: se a UI não mandou a folha dos 12 meses, usa a salva (quando existir).
    let folhasSalarioAnteriores = body.folhasSalarioAnteriores?.length
      ? body.folhasSalarioAnteriores
      : undefined;
    if (!folhasSalarioAnteriores) {
      const folhaCtx = await pgdasFolhaAnteriorService
        .montarParaDeclaracao(userId, empresaId, periodo)
        .catch(() => null);
      if (folhaCtx?.temSalvo) folhasSalarioAnteriores = folhaCtx.payload;
    }

    const payload = buildDeclaracaoPgdasPayload({
      ...body,
      cnpj: empresa.cnpj,
      uf: empresa.uf,
      codigoMunicipio: empresa.codigo_municipio,
      periodoApuracao: periodo,
      dataInicioAtividade: empresa.data_inicio_atividade || null,
      folhasSalarioAnteriores,
      receitasBrutasAnteriores: body.receitasBrutasAnteriores?.length
        ? body.receitasBrutasAnteriores
        : (await pgdasReceitasOpcaoService.montarParaDeclaracao(userId, empresaId, periodo))
            ?.payload,
    });

    const resultado = await integraContador.transmitirDeclaracaoPgdas(empresa.cnpj, payload);

    // Laboratório: o mock não conhece o RBT12. Os valores devidos passam a sair do
    // motor da plataforma (mesma memória/repartição do painel e da guia demo).
    if (resultado.mock && req.tenant?.ambiente_tipo === 'demo') {
      const fs12Demo = Array.isArray(folhasSalarioAnteriores) && folhasSalarioAnteriores.length
        ? folhasSalarioAnteriores.filter((f) => Number(f.pa) !== Number(periodo)).reduce((t, f) => t + numOrZero(f.valor), 0)
        : null;
      const calc = await calcularDasDemo(req, empresa, periodo, {
        receitaPa: numOrZero(body.receitaInterno) + numOrZero(body.receitaExterno),
        idAtividade: body.atividadesReceita?.[0]?.idAtividade || body.idAtividade || null,
        fs12: fs12Demo,
      });
      resultado.valoresDevidos = calc.valoresDevidos;
      resultado.demonstracao = true;
    }

    let dasPreGerado = null;
    if (resultado.transmitido) {
      const totalDevidoImediato = (resultado.valoresDevidos || []).reduce(
        (s, v) => s + numOrZero(v.valor),
        0
      );
      if (totalDevidoImediato > 0.009) {
        try {
          dasPreGerado = await integraContador.gerarDasSimples(empresa.cnpj, periodo, null, {
            semRetry: true,
          });
        } catch (errDas) {
          dasPreGerado = { erro: errDas.message || 'Falha ao gerar guia DAS.' };
        }
      }
    }

    const receitaPa =
      numOrZero(body.receitaInterno) + numOrZero(body.receitaExterno);
    const idAtividade =
      body.atividadesReceita?.[0]?.idAtividade || body.idAtividade || null;
    const competencias = competenciasRbt12(periodo);
    const totaisPorCompetencia = await faturamentoService.totaisPorCompetencias(
      userId,
      empresaId,
      competencias
    );
    const totalDevido = (resultado.valoresDevidos || []).reduce(
      (s, v) => s + numOrZero(v.valor),
      0
    );
    // FS12 real = soma somente dos 12 meses anteriores. Desde 11/2026 o payload
    // também leva o PA atual, mas ele não integra o Fator R desta apuração.
    const fs12 = Array.isArray(folhasSalarioAnteriores) && folhasSalarioAnteriores.length
      ? folhasSalarioAnteriores
          .filter((f) => Number(f.pa) !== Number(periodo))
          .reduce((s, f) => s + numOrZero(f.valor), 0)
      : null;
    const memoriaCalculo = montarMemoriaCalculo({
      periodoApuracao: periodo,
      receitaPa,
      idAtividade,
      folhaSalario: body.folhaSalario,
      fs12,
      dataInicioAtividade: empresa.data_inicio_atividade,
      totaisPorCompetencia,
      dadosSerpro: resultado.dados,
      totalDevidoSerpro: totalDevido,
    });

    let auditoria = null;
    if (resultado.transmitido) {
      try {
        auditoria = await pgdasTransmissaoService.registrarTransmissao({
          userId,
          empresaId: empresa.id,
          empresa,
          periodoApuracao: periodo,
          body,
          payload,
          resultado: { ...resultado, memoriaCalculo },
          memoriaCalculo,
          dasPreGerado,
        });
      } catch (errArq) {
        logger.error('PGDAS_ARQ_SAVE', `${empresa.id}/${periodo}: ${errArq.message}`);
        auditoria = { erro: errArq.message };
      }
    }

    const resultadoComNomes = aplicarNomesPgdasDocs(empresa, periodo, resultado);
    const guiaDas = auditoria?.guiaDas || null;

    return res.json({
      empresaId: empresa.id,
      razaoSocial: empresa.razao_social,
      cnpj: empresa.cnpj,
      regimeTributario: empresa.regime_tributario,
      memoriaCalculo,
      auditoria,
      guiaDas,
      dasErro: auditoria?.dasErro || null,
      numeroDas: auditoria?.numeroDas || null,
      nomeArquivoGuia: nomeGuiaDas(empresa, periodo),
      ...resultadoComNomes,
    });
  } catch (err) {
    if (err.code === 'PGDAS_FOLHA_OBRIGATORIA') {
      return res.status(400).json({ error: err.message, code: err.code });
    }
    if (/Atividade \d+ exige ISS/.test(String(err.message || ''))) {
      return res.status(400).json({ error: err.message });
    }
    return handleFiscalSerproError(err, req, res, 'FISCAL_PGDAS_DECL', 'Erro ao declarar/retificar PGDAS.');
  }
}

async function dasCobranca(req, res) {
  const userId = req.user?.id;
  if (!userId) return res.status(401).json({ error: 'Não autenticado.' });

  const empresaId = parseInt(req.params.empresaId, 10);
  const periodo = String(req.body?.periodoApuracao || req.query?.periodo || '').replace(/\D/g, '');
  if (Number.isNaN(empresaId)) {
    return res.status(400).json({ error: 'empresaId inválido.' });
  }
  if (periodo.length !== 6) {
    return res.status(400).json({ error: 'Informe periodoApuracao (AAAAMM).' });
  }

  try {
    const cfg = getConfig();
    if (!cfg.ready && !cfg.mock) {
      return res.status(503).json({ error: 'Integração Serpro não configurada.' });
    }

    const empresa = await empresasService.buscarPorId(empresaId, userId);
    if (!empresa) {
      return res.status(404).json({ error: 'Empresa não encontrada.' });
    }

    const resultado = await integraContador.gerarDasCobranca(empresa.cnpj, periodo);
    return res.json({
      empresaId: empresa.id,
      razaoSocial: empresa.razao_social,
      cnpj: empresa.cnpj,
      tipo: 'cobranca',
      nomeArquivoGuia: nomeGuiaDas(empresa, periodo),
      ...resultado,
    });
  } catch (err) {
    return handleFiscalSerproError(err, req, res, 'FISCAL_DAS_COBRANCA', 'Erro ao gerar DAS de cobrança.');
  }
}

async function dasProcesso(req, res) {
  const userId = req.user?.id;
  if (!userId) return res.status(401).json({ error: 'Não autenticado.' });

  const empresaId = parseInt(req.params.empresaId, 10);
  const numeroProcesso = String(req.body?.numeroProcesso || '').trim();
  if (Number.isNaN(empresaId)) {
    return res.status(400).json({ error: 'empresaId inválido.' });
  }
  if (!numeroProcesso) {
    return res.status(400).json({ error: 'Informe numeroProcesso.' });
  }

  try {
    const cfg = getConfig();
    if (!cfg.ready && !cfg.mock) {
      return res.status(503).json({ error: 'Integração Serpro não configurada.' });
    }

    const empresa = await empresasService.buscarPorId(empresaId, userId);
    if (!empresa) {
      return res.status(404).json({ error: 'Empresa não encontrada.' });
    }

    const resultado = await integraContador.gerarDasProcesso(empresa.cnpj, numeroProcesso);
    const periodoGuia = String(resultado.periodoApuracao || '').replace(/\D/g, '').slice(0, 6);
    return res.json({
      empresaId: empresa.id,
      razaoSocial: empresa.razao_social,
      cnpj: empresa.cnpj,
      tipo: 'processo',
      numeroProcesso,
      nomeArquivoGuia:
        periodoGuia.length === 6 ? nomeGuiaDas(empresa, periodoGuia) : nomeGuiaDas(empresa, '000000'),
      ...resultado,
    });
  } catch (err) {
    return handleFiscalSerproError(err, req, res, 'FISCAL_DAS_PROCESSO', 'Erro ao gerar DAS de processo.');
  }
}

/**
 * NFS-e Nacional — emissão DPS v1.01 → SEFIN (homolog liberada; produção via NFSE_EMISSAO_PRODUCAO).
 */
async function emitirNfse(req, res) {
  try {
    const empresaId = Number(req.params.empresaId);
    const userId = req.user?.id;
    if (!empresaId || !userId) {
      return res.status(400).json({ error: 'empresaId inválido.' });
    }

    const empresa = await empresasService.buscarPorId(empresaId, userId);
    if (!empresa) {
      return res.status(404).json({ error: 'Empresa não encontrada.' });
    }

    if (!req.body?.infDPS) {
      return res.status(400).json({ error: 'Payload DPS inválido (esperado infDPS).' });
    }

    const resultado = await nfseEmissao.emitir(userId, empresa, req.body);
    // O logger da plataforma não tem `info`; a chamada antiga derrubava com 500 uma
    // emissão que já tinha sido concluída e gravada.
    logger.request(req, 'FISCAL_NFSE_OK', [
      `empresaId=${empresaId} chave=${resultado.chaveAcesso || '—'}`,
      `ambiente=${resultado.ambiente || '—'} persistida=${!!resultado.persistida}`,
    ]);
    return res.status(201).json({
      empresaId: empresa.id,
      cnpj: empresa.cnpj,
      ...resultado,
    });
  } catch (err) {
    const status = err.status || 500;
    logger.error('FISCAL_NFSE_ERR', {
      message: err.message,
      codigo: err.codigo,
      status,
      sefin: err.sefin,
    });
    return res.status(status).json({
      error: err.message || 'Erro ao emitir NFS-e.',
      codigo: err.codigo || (status >= 500 ? 'NFSE_ERRO' : undefined),
      idDps: err.idDps,
      nDPS: err.nDPS,
      sefin: err.sefin,
      convenioHttp: err.convenioHttp,
    });
  }
}

async function faturamentoUltimaCompetencia(req, res) {
  const userId = req.user?.id;
  if (!userId) return res.status(401).json({ error: 'Não autenticado.' });
  const empresaId = parseInt(req.params.empresaId, 10);
  try {
    const data = await faturamentoService.ultimaCompetencia(userId, empresaId, {
      competenciaMaxima: limiteCompetenciaDemo(req),
    });
    if (!data) return res.status(404).json({ error: 'Empresa não encontrada.' });
    return res.json(data);
  } catch (err) {
    return res.status(err.status || 500).json({ error: err.message || 'Erro ao buscar última competência.' });
  }
}

/** Cobertura RBT12 de todas as empresas do escritório (lote SIEG). */
async function faturamentoCoberturaRbt12(req, res) {
  const userId = req.user?.id;
  if (!userId) return res.status(401).json({ error: 'Não autenticado.' });
  try {
    const data = await faturamentoService.coberturaRbt12Lote(userId);
    return res.json(data);
  } catch (err) {
    console.error('[faturamento] cobertura-rbt12', err?.message);
    return res.status(err.status || 500).json({ error: err.message || 'Erro ao calcular cobertura RBT12.' });
  }
}

async function faturamentoListar(req, res) {
  const userId = req.user?.id;
  if (!userId) return res.status(401).json({ error: 'Não autenticado.' });
  const empresaId = parseInt(req.params.empresaId, 10);
  const { ano, mes } = req.query;
  const t0 = Date.now();
  const heap0 = process.memoryUsage().heapUsed;
  try {
    const data = await faturamentoService.listarMes(userId, empresaId, ano, mes, {
      competenciaMaxima: limiteCompetenciaDemo(req),
    });
    if (!data) return res.status(404).json({ error: 'Empresa não encontrada.' });
    const n = Array.isArray(data?.notas) ? data.notas.length : null;
    console.log(
      `[FAT-IMPORT] listarMes emp=${empresaId} ${ano}/${mes} notas=${n} `
      + `${Date.now() - t0}ms heapΔ=${Math.round((process.memoryUsage().heapUsed - heap0) / 1048576)}MB`
    );
    return res.json(data);
  } catch (err) {
    console.error(`[FAT-IMPORT] listarMes ERRO emp=${empresaId}`, err?.message);
    return res.status(err.status || 500).json({ error: err.message || 'Erro ao listar faturamento.' });
  }
}

async function faturamentoResumoCarteira(req, res) {
  const userId = req.user?.id;
  if (!userId) return res.status(401).json({ error: 'Não autenticado.' });
  try {
    const data = await faturamentoService.resumoCarteira(userId, req.query.ano, req.query.mes, req.query.empresaId);
    return res.json(data);
  } catch (err) {
    return res.status(500).json({ error: err.message || 'Erro ao somar o faturamento da carteira.' });
  }
}

async function faturamentoCurvas(req, res) {
  const userId = req.user?.id;
  if (!userId) return res.status(401).json({ error: 'Não autenticado.' });
  const empresaId = parseInt(req.params.empresaId, 10);
  try {
    const data = await faturamentoService.resumoCurvas(
      userId,
      empresaId,
      req.query.meses,
      req.query.ano,
      { competenciaMaxima: limiteCompetenciaDemo(req) }
    );
    if (!data) return res.status(404).json({ error: 'Empresa não encontrada.' });
    return res.json(data);
  } catch (err) {
    return res.status(500).json({ error: err.message || 'Erro ao carregar curvas.' });
  }
}

async function faturamentoPreviewXml(req, res) {
  const userId = req.user?.id;
  if (!userId) return res.status(401).json({ error: 'Não autenticado.' });
  const empresaId = parseInt(req.params.empresaId, 10);
  const xml = req.body?.xml || req.body?.xmlConteudo;
  const arquivo = req.body?.arquivo || 'arquivo.xml';
  if (!xml || typeof xml !== 'string') {
    return res.status(400).json({ error: 'Envie o campo xml com o conteúdo do arquivo.' });
  }
  try {
    const item = await faturamentoService.previewXml(userId, empresaId, xml, arquivo);
    if (!item) return res.status(404).json({ error: 'Empresa não encontrada.' });
    return res.json({ item });
  } catch (err) {
    return res.status(err.status || 500).json({ error: err.message || 'Erro ao analisar XML.' });
  }
}

async function faturamentoPreviewImport(req, res) {
  const userId = req.user?.id;
  if (!userId) return res.status(401).json({ error: 'Não autenticado.' });
  const empresaId = parseInt(req.params.empresaId, 10);
  const conteudo = req.body?.conteudo || req.body?.xml || req.body?.txt;
  const arquivo = req.body?.arquivo || 'arquivo';
  const formato = req.body?.formato || null;
  const competenciaPasta = req.body?.competenciaPasta || null;
  const anoHint = req.body?.anoHint || null;
  const mesHint = req.body?.mesHint || null;
  const gate = require('../utils/faturamentoImportSeguranca').validarConteudoImport(conteudo, arquivo);
  if (!gate.ok) {
    return res.status(gate.status || 400).json({ error: gate.error });
  }
  try {
    const preview = await faturamentoService.previewImportacao(userId, empresaId, conteudo, gate.arquivo, {
      formato,
      competenciaPasta,
      anoHint,
      mesHint,
    });
    if (!preview) return res.status(404).json({ error: 'Empresa não encontrada.' });
    // O navegador já tem o arquivo e reidrata na confirmação. Ecoar xml/conteudo
    // no JSON aumenta a memória e derruba a importação.
    return res.json(omitXmlDoPreviewImport(preview));
  } catch (err) {
    return res.status(err.status || 500).json({ error: err.message || 'Erro ao analisar arquivo.' });
  }
}

/** Remove blobs XML do payload de preview (metadados bastam). */
function omitXmlDoPreviewImport(preview) {
  if (!preview || typeof preview !== 'object') return preview;
  const limpar = (it) => {
    if (!it || typeof it !== 'object') return it;
    // TXT/CSV são envelopes: o confirm espera a linha da nota, não o arquivo inteiro.
    // O frontend não pode reconstruí-la a partir do fallback usado para XML.
    if (it.formato === 'sp_txt' || it.formato === 'sp_csv' || it.formato === 'osasco_csv') {
      const { xml, ...rest } = it;
      return rest;
    }
    const { xml, conteudo, ...rest } = it;
    return rest;
  };
  const out = { ...preview };
  if (Array.isArray(out.itens)) out.itens = out.itens.map(limpar);
  if (out.item) out.item = limpar(out.item);
  if (out.xml != null || out.conteudo != null) {
    const { xml, conteudo, ...rest } = out;
    return rest;
  }
  return out;
}

async function faturamentoChavesImportadas(req, res) {
  const userId = req.user?.id;
  if (!userId) return res.status(401).json({ error: 'Não autenticado.' });
  const empresaId = parseInt(req.params.empresaId, 10);
  try {
    const data = await faturamentoService.listarChavesImportadas(userId, empresaId);
    if (!data) return res.status(404).json({ error: 'Empresa não encontrada.' });
    return res.json(data);
  } catch (err) {
    return res.status(err.status || 500).json({ error: err.message || 'Erro ao listar chaves.' });
  }
}

async function faturamentoConfirmarImport(req, res) {
  const userId = req.user?.id;
  if (!userId) return res.status(401).json({ error: 'Não autenticado.' });
  const empresaId = parseInt(req.params.empresaId, 10);
  const payload = req.body || {};
  const nItens = Array.isArray(payload.itens) ? payload.itens.length : 0;
  const bytesApprox = Array.isArray(payload.itens)
    ? payload.itens.reduce((s, it) => s + String(it?.conteudo || '').length, 0)
    : 0;
  const t0 = Date.now();
  const heap0 = process.memoryUsage().heapUsed;
  console.log(
    `[FAT-IMPORT] confirm-import IN emp=${empresaId} itens=${nItens} `
    + `bytes≈${bytesApprox} heap=${Math.round(heap0 / 1048576)}MB`
  );
  try {
    const result = await faturamentoService.confirmarImportacao(userId, empresaId, payload);
    if (!result) return res.status(404).json({ error: 'Empresa não encontrada.' });
    console.log(
      `[FAT-IMPORT] confirm-import OK emp=${empresaId} salvos=${result.salvos} `
      + `falhas=${result.falhas} ${Date.now() - t0}ms `
      + `heapΔ=${Math.round((process.memoryUsage().heapUsed - heap0) / 1048576)}MB`
    );
    return res.status(201).json(result);
  } catch (err) {
    console.error(`[FAT-IMPORT] confirm-import ERRO emp=${empresaId}`, err?.message);
    return res.status(err.status || 500).json({
      error: err.message || 'Erro ao salvar importação.',
      code: err.code || undefined,
      bloqueios: Array.isArray(err.bloqueios) ? err.bloqueios : undefined,
    });
  }
}

async function faturamentoImportXml(req, res) {
  const userId = req.user?.id;
  if (!userId) return res.status(401).json({ error: 'Não autenticado.' });
  const empresaId = parseInt(req.params.empresaId, 10);
  const xml = req.body?.xml || req.body?.xmlConteudo;
  if (!xml || typeof xml !== 'string') {
    return res.status(400).json({ error: 'Envie o campo xml com o conteúdo do arquivo.' });
  }
  try {
    const nota = await faturamentoService.importarXml(userId, empresaId, xml);
    if (!nota) return res.status(404).json({ error: 'Empresa não encontrada.' });
    return res.status(201).json({ nota });
  } catch (err) {
    return res.status(err.status || 500).json({ error: err.message || 'Erro ao importar XML.' });
  }
}

async function faturamentoManual(req, res) {
  const userId = req.user?.id;
  if (!userId) return res.status(401).json({ error: 'Não autenticado.' });
  const empresaId = parseInt(req.params.empresaId, 10);
  try {
    const nota = await faturamentoService.lancamentoManual(userId, empresaId, req.body || {});
    if (!nota) return res.status(404).json({ error: 'Empresa não encontrada.' });
    return res.status(201).json({ nota });
  } catch (err) {
    return res.status(err.status || 500).json({ error: err.message || 'Erro ao lançar faturamento.' });
  }
}

/** GET /faturamento/:empresaId/importacoes?ano=&mes= : sessões, mais recente primeiro. */
async function faturamentoImportacoesListar(req, res) {
  const userId = req.user?.id;
  if (!userId) return res.status(401).json({ error: 'Não autenticado.' });
  const empresaId = parseInt(req.params.empresaId, 10);
  try {
    const empresa = await empresasService.buscarPorId(empresaId, userId);
    if (!empresa) return res.status(404).json({ error: 'Empresa não encontrada.' });
    const sessoes = await faturamentoImportLog.listarSessoes(empresaId, {
      ano: req.query.ano,
      mes: req.query.mes,
    });
    return res.json({ sessoes });
  } catch (err) {
    return res.status(err.status || 500).json({ error: err.message || 'Erro ao listar histórico de importações.' });
  }
}

/** GET /faturamento/:empresaId/importacoes/:sessaoId : arquivos da sessão. */
async function faturamentoImportacaoDetalhe(req, res) {
  const userId = req.user?.id;
  if (!userId) return res.status(401).json({ error: 'Não autenticado.' });
  const empresaId = parseInt(req.params.empresaId, 10);
  const sessaoId = parseInt(req.params.sessaoId, 10);
  try {
    const empresa = await empresasService.buscarPorId(empresaId, userId);
    if (!empresa) return res.status(404).json({ error: 'Empresa não encontrada.' });
    const detalhe = await faturamentoImportLog.obterSessaoDetalhe(empresaId, sessaoId, {
      resultado: req.query.resultado,
    });
    if (!detalhe) return res.status(404).json({ error: 'Sessão de importação não encontrada.' });
    return res.json(detalhe);
  } catch (err) {
    return res.status(err.status || 500).json({ error: err.message || 'Erro ao carregar sessão de importação.' });
  }
}

/** GET /faturamento/:empresaId/importacoes/:sessaoId/arquivo/:id/xml : baixa o XML. */
async function faturamentoImportacaoArquivoXml(req, res) {
  const userId = req.user?.id;
  if (!userId) return res.status(401).json({ error: 'Não autenticado.' });
  const empresaId = parseInt(req.params.empresaId, 10);
  const sessaoId = parseInt(req.params.sessaoId, 10);
  const arquivoId = parseInt(req.params.id, 10);
  try {
    const empresa = await empresasService.buscarPorId(empresaId, userId);
    if (!empresa) return res.status(404).json({ error: 'Empresa não encontrada.' });
    const arquivo = await faturamentoImportLog.obterArquivoXml(empresaId, sessaoId, arquivoId);
    if (!arquivo || !arquivo.xml) {
      return res.status(404).json({ error: 'XML não disponível para este arquivo.' });
    }
    const nomeSeguro = String(arquivo.nomeArquivo || 'arquivo.xml').replace(/[^\w.\-]/g, '_');
    res.setHeader('Content-Type', 'application/xml; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="${nomeSeguro}"`);
    return res.send(arquivo.xml);
  } catch (err) {
    return res.status(err.status || 500).json({ error: err.message || 'Erro ao baixar XML.' });
  }
}

async function apuracaoExecutar(req, res) {
  const userId = req.user?.id;
  if (!userId) return res.status(401).json({ error: 'Não autenticado.' });
  const empresaId = parseInt(req.params.empresaId, 10);
  const { ano, mes } = req.query;
  if (!ano || !mes || mes === 'todos') {
    return res.status(400).json({ error: 'Informe ano e mês (1–12).' });
  }
  try {
    const data = await apuracaoLpService.apurar(userId, empresaId, ano, mes);
    if (!data) return res.status(404).json({ error: 'Empresa não encontrada.' });
    return res.json(data);
  } catch (err) {
    return res.status(err.status || 500).json({
      error: err.message || 'Erro ao apurar.',
      code: err.code || undefined,
    });
  }
}

async function apuracaoDefinirIssAliquota(req, res) {
  const userId = req.user?.id;
  if (!userId) return res.status(401).json({ error: 'Não autenticado.' });
  const empresaId = parseInt(req.params.empresaId, 10);
  const { aliquotaPercent } = req.body || {};
  try {
    // Recebe percentual (ex.: 5 = 5%); vazio/null limpa o cadastro (volta ao padrão).
    let decimal = null;
    if (aliquotaPercent !== null && aliquotaPercent !== undefined && aliquotaPercent !== '') {
      const p = Number(String(aliquotaPercent).replace(',', '.'));
      if (!Number.isFinite(p) || p < 0 || p > 100) {
        return res.status(400).json({ error: 'Alíquota inválida (0 a 100%).' });
      }
      decimal = Math.round((p / 100) * 1e6) / 1e6;
    }
    const empresa = await empresasService.definirIssAliquota(empresaId, userId, decimal);
    if (!empresa) return res.status(404).json({ error: 'Empresa não encontrada.' });
    return res.json({ issAliquota: empresa.iss_aliquota != null ? Number(empresa.iss_aliquota) : null });
  } catch (err) {
    return res.status(err.status || 500).json({ error: err.message || 'Erro ao salvar alíquota.' });
  }
}

async function apuracaoBuscarSalva(req, res) {
  const userId = req.user?.id;
  if (!userId) return res.status(401).json({ error: 'Não autenticado.' });
  const empresaId = parseInt(req.params.empresaId, 10);
  const { ano, mes } = req.query;
  if (!ano || !mes) {
    return res.status(400).json({ error: 'Informe ano e mês.' });
  }
  try {
    const data = await apuracaoLpService.buscarSalva(userId, empresaId, ano, mes);
    if (!data) return res.json({ apurada: false });
    return res.json({ apurada: true, ...data });
  } catch (err) {
    return res.status(err.status || 500).json({ error: err.message || 'Erro ao buscar apuração.' });
  }
}

async function apuracaoMitJson(req, res) {
  const userId = req.user?.id;
  if (!userId) return res.status(401).json({ error: 'Não autenticado.' });
  const empresaId = parseInt(req.params.empresaId, 10);
  const { ano, mes, cpfResponsavel } = req.query;
  if (!ano || !mes) {
    return res.status(400).json({ error: 'Informe ano e mês.' });
  }
  try {
    const data = await apuracaoLpService.gerarMitJson(userId, empresaId, ano, mes, cpfResponsavel);
    if (!data) return res.status(404).json({ error: 'Empresa não encontrada.' });
    return res.json(data);
  } catch (err) {
    return res.status(err.status || 500).json({ error: err.message || 'Erro ao gerar MIT JSON.' });
  }
}

async function apuracaoMitLista(req, res) {
  const userId = req.user?.id;
  if (!userId) return res.status(401).json({ error: 'Não autenticado.' });
  const empresaId = parseInt(req.params.empresaId, 10);
  const { ano, mes } = req.query;
  if (!ano) {
    return res.status(400).json({ error: 'Informe o ano.' });
  }
  try {
    const data = await apuracaoLpService.listarMitSerpro(userId, empresaId, ano, mes);
    if (!data) return res.status(404).json({ error: 'Empresa não encontrada.' });
    return res.json(data);
  } catch (err) {
    return handleFiscalSerproError(err, req, res, 'FISCAL_MIT_LISTA', 'Erro ao listar apurações MIT.');
  }
}

async function apuracaoMitConsulta(req, res) {
  const userId = req.user?.id;
  if (!userId) return res.status(401).json({ error: 'Não autenticado.' });
  const empresaId = parseInt(req.params.empresaId, 10);
  const idApuracao = req.query.idApuracao || req.query.id;
  if (!idApuracao) {
    return res.status(400).json({ error: 'Informe idApuracao.' });
  }
  try {
    const data = await apuracaoLpService.consultarMitSerpro(userId, empresaId, idApuracao);
    if (!data) return res.status(404).json({ error: 'Empresa não encontrada.' });
    return res.json(data);
  } catch (err) {
    return handleFiscalSerproError(err, req, res, 'FISCAL_MIT_CONSULTA', 'Erro ao consultar apuração MIT.');
  }
}

async function apuracaoTransmitirMit(req, res) {
  const userId = req.user?.id;
  if (!userId) return res.status(401).json({ error: 'Não autenticado.' });
  const empresaId = parseInt(req.params.empresaId, 10);
  const ano = req.body?.ano || req.query?.ano;
  const mes = req.body?.mes || req.query?.mes;
  const cpfResponsavel = req.body?.cpfResponsavel || req.query?.cpfResponsavel;
  if (!ano || !mes) {
    return res.status(400).json({ error: 'Informe ano e mês.' });
  }
  try {
    const cfg = getConfig();
    if (!cfg.ready && !cfg.mock) {
      return res.status(503).json({
        error: 'Conexão com a Receita incompleta. Cadastre chave, senha e certificado em Configuração do escritório, ou gere o arquivo e importe no portal da Receita.',
      });
    }
    const data = await apuracaoLpService.transmitirMit(userId, empresaId, ano, mes, cpfResponsavel);
    if (!data) return res.status(404).json({ error: 'Empresa não encontrada.' });
    return res.json({
      ok: true,
      competencia: data.competencia,
      semMovimento: data.semMovimento,
      observacaoMit: data.observacaoMit,
      transmitidoEm: data.transmitidoEm,
      protocolo: data.protocolo,
      mock: data.mock,
      mensagens: data.mensagens,
      comprovante: data.comprovante,
      mitAuditoriaOk: data.mitAuditoriaOk,
      dctfPendente: data.dctfPendente,
      dctfAutomatica: data.dctfAutomatica,
    });
  } catch (err) {
    return handleFiscalSerproError(err, req, res, 'FISCAL_MIT', 'Erro ao transmitir MIT.');
  }
}

async function apuracaoSincronizarMit(req, res) {
  const userId = req.user?.id;
  if (!userId) return res.status(401).json({ error: 'Não autenticado.' });
  const empresaId = parseInt(req.params.empresaId, 10);
  const ano = req.body?.ano || req.query?.ano;
  const mes = req.body?.mes || req.query?.mes;
  if (!ano || !mes) {
    return res.status(400).json({ error: 'Informe ano e mês.' });
  }
  try {
    const cfg = getConfig();
    if (!cfg.ready && !cfg.mock) {
      return res.status(503).json({
        error: 'Sincronização indisponível — configure certificado Serpro e procuração e-CAC.',
      });
    }
    const data = await apuracaoLpService.sincronizarReciboMit(userId, empresaId, ano, mes);
    if (!data) return res.status(404).json({ error: 'Empresa não encontrada.' });
    return res.json({
      ok: true,
      competencia: data.competencia,
      idApuracao: data.idApuracao,
      protocolo: data.protocolo,
      semMovimento: data.semMovimento,
      valorTotalApurado: data.valorTotalApurado,
      mock: data.mock,
      mensagens: data.mensagens,
      mitAuditoriaOk: data.mitAuditoriaOk,
      auditoria: data.auditoria,
    });
  } catch (err) {
    return handleFiscalSerproError(err, req, res, 'FISCAL_MIT_SYNC', 'Erro ao sincronizar recibo MIT.');
  }
}

async function apuracaoTransmitirDctfweb(req, res) {
  const userId = req.user?.id;
  if (!userId) return res.status(401).json({ error: 'Não autenticado.' });
  const empresaId = parseInt(req.params.empresaId, 10);
  const ano = req.body?.ano || req.query?.ano;
  const mes = req.body?.mes || req.query?.mes;
  if (!ano || !mes) {
    return res.status(400).json({ error: 'Informe ano e mês.' });
  }
  try {
    const cfg = getConfig();
    if (!cfg.ready && !cfg.mock) {
      return res.status(503).json({
        error: 'Transmissão DCTFWeb indisponível no momento. Verifique certificado e procuração e-CAC.',
      });
    }
    const data = await dctfwebService.transmitirDctfWeb(userId, empresaId, ano, mes);
    if (!data) return res.status(404).json({ error: 'Empresa não encontrada.' });
    return res.json({
      ok: true,
      ...data,
    });
  } catch (err) {
    return handleFiscalSerproError(err, req, res, 'FISCAL_DCTFWEB', 'Erro ao transmitir DCTFWeb.');
  }
}

async function apuracaoDctfwebStatus(req, res) {
  const userId = req.user?.id;
  if (!userId) return res.status(401).json({ error: 'Não autenticado.' });
  const empresaId = parseInt(req.params.empresaId, 10);
  const { ano, mes } = req.query;
  if (!ano || !mes) {
    return res.status(400).json({ error: 'Informe ano e mês.' });
  }
  try {
    const data = await dctfwebService.statusDctfWeb(userId, empresaId, ano, mes);
    if (!data) return res.status(404).json({ error: 'Empresa não encontrada.' });
    return res.json(data);
  } catch (err) {
    return res.status(err.status || 500).json({ error: err.message || 'Erro ao consultar DCTFWeb.' });
  }
}

async function apuracaoGerarGuiaDctfweb(req, res) {
  const userId = req.user?.id;
  if (!userId) return res.status(401).json({ error: 'Não autenticado.' });
  const empresaId = parseInt(req.params.empresaId, 10);
  const ano = req.body?.ano || req.query?.ano;
  const mes = req.body?.mes || req.query?.mes;
  if (!ano || !mes) {
    return res.status(400).json({ error: 'Informe ano e mês.' });
  }
  try {
    const cfg = getConfig();
    if (!cfg.ready && !cfg.mock) {
      return res.status(503).json({ error: 'Integração Serpro indisponível no momento.' });
    }
    const data = await dctfwebService.gerarGuiaDctfWeb(userId, empresaId, ano, mes);
    if (!data) return res.status(404).json({ error: 'Empresa não encontrada.' });
    return res.json({ ok: true, ...data });
  } catch (err) {
    return handleFiscalSerproError(err, req, res, 'FISCAL_DCTFWEB_GUIA', 'Erro ao gerar guia DARF.');
  }
}

async function apuracaoDownloadDctfweb(req, res) {
  const userId = req.user?.id;
  if (!userId) return res.status(401).json({ error: 'Não autenticado.' });
  const empresaId = parseInt(req.params.empresaId, 10);
  const { ano, mes, tipo } = req.query;
  if (!ano || !mes || !tipo) {
    return res.status(400).json({ error: 'Informe ano, mês e tipo (recibo, guia ou acumulado).' });
  }
  try {
    const data = await dctfwebService.baixarArquivoDctf(userId, empresaId, ano, mes, tipo);
    if (!data) return res.status(404).json({ error: 'Empresa não encontrada.' });
    return res.download(data.fullPath, data.filename, (err) => {
      if (err && !res.headersSent) {
        res.status(500).json({ error: 'Erro ao enviar arquivo.' });
      }
    });
  } catch (err) {
    return res.status(err.status || 500).json({ error: err.message || 'Erro ao baixar arquivo.' });
  }
}

async function efdContribuicoesGerar(req, res) {
  const userId = req.user?.id;
  if (!userId) return res.status(401).json({ error: 'Não autenticado.' });
  const empresaId = parseInt(req.params.empresaId, 10);
  const { ano, mes } = req.query;
  if (!ano || !mes) {
    return res.status(400).json({ error: 'Informe ano e mês.' });
  }
  try {
    const data = await efdContribuicoesService.gerarEfd(userId, empresaId, ano, mes);
    if (!data) return res.status(404).json({ error: 'Empresa não encontrada.' });
    return res.json(data);
  } catch (err) {
    return res.status(err.status || 500).json({ error: err.message || 'Erro ao gerar EFD-Contribuições.' });
  }
}

async function pgdasGuiaDownload(req, res) {
  const userId = req.user?.id;
  if (!userId) return res.status(401).json({ error: 'Não autenticado.' });

  const empresaId = parseInt(req.params.empresaId, 10);
  const periodo = String(req.query.periodo || '').replace(/\D/g, '').slice(0, 6);
  if (Number.isNaN(empresaId)) {
    return res.status(400).json({ error: 'empresaId inválido.' });
  }
  if (periodo.length !== 6) {
    return res.status(400).json({ error: 'Informe periodo no formato AAAAMM.' });
  }

  try {
    if (req.tenant?.ambiente_tipo === 'demo') {
      const empresa = await empresasService.buscarPorId(empresaId, userId);
      if (!empresa) return res.status(404).json({ error: 'Empresa não encontrada.' });
      const doc = await dadosDasDemo(req, empresa, periodo);
      res.setHeader('Content-Type', 'application/pdf');
      res.setHeader('Content-Disposition', `attachment; filename="guia-das-demonstracao-${periodo}.pdf"`);
      return res.send(doc.buffer);
    }
    const cfg = getConfig();
    if (!cfg.ready && !cfg.mock) return res.status(503).json({ error: 'Integração Serpro não configurada.' });

    const data = await pgdasTransmissaoService.baixarGuiaDas(userId, empresaId, periodo);
    if (!data) return res.status(404).json({ error: 'Empresa não encontrada.' });

    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `attachment; filename="${data.filename}"`);
    return res.send(data.buffer);
  } catch (err) {
    return handleFiscalSerproError(err, req, res, 'FISCAL_PGDAS_GUIA', 'Erro ao baixar guia DAS.');
  }
}

async function pgdasPreviaPdf(req, res) {
  const userId = req.user?.id;
  if (!userId) return res.status(401).json({ error: 'Não autenticado.' });
  const empresaId = parseInt(req.params.empresaId, 10);
  if (Number.isNaN(empresaId)) {
    return res.status(400).json({ error: 'empresaId inválido.' });
  }
  try {
    const rel = await pgdasPreviaPdfService.gerarPreviaPdf(userId, empresaId, req.body || {});
    if (!rel) return res.status(404).json({ error: 'Empresa não encontrada.' });
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `attachment; filename="${rel.nomeArquivo}"`);
    return res.send(rel.buffer);
  } catch (err) {
    return res.status(err.status || 500).json({ error: err.message || 'Erro ao gerar PDF da prévia PGDAS.' });
  }
}

async function faturamentoPainelAnalitico(req, res) {
  const userId = req.user?.id;
  if (!userId) return res.status(401).json({ error: 'Não autenticado.' });
  const empresaId = parseInt(req.params.empresaId, 10);
  const { ano = 'todos', mes = 'todos' } = req.query;
  try {
    const dados = await faturamentoRelatorioService.montarDados(
      userId,
      empresaId,
      ano,
      mes,
      null,
      { competenciaMaxima: limiteCompetenciaDemo(req), comBranding: false }
    );
    if (!dados) return res.status(404).json({ error: 'Empresa não encontrada.' });
    return res.json(dados);
  } catch (err) {
    return res.status(err.status || 500).json({ error: err.message || 'Erro ao montar painel analítico.' });
  }
}

async function faturamentoRelatorioPdf(req, res) {
  const userId = req.user?.id;
  if (!userId) return res.status(401).json({ error: 'Não autenticado.' });
  const empresaId = parseInt(req.params.empresaId, 10);
  const { ano = 'todos', mes = 'todos' } = req.query;
  try {
    const rel = await faturamentoRelatorioService.gerarRelatorioPdf(userId, empresaId, ano, mes, {
      tenantSlug: req.tenant?.slug,
      competenciaMaxima: limiteCompetenciaDemo(req),
    });
    if (!rel) return res.status(404).json({ error: 'Empresa não encontrada.' });
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `attachment; filename="${rel.nomeArquivo}"`);
    return res.send(rel.buffer);
  } catch (err) {
    return res.status(err.status || 500).json({ error: err.message || 'Erro ao gerar relatório PDF.' });
  }
}

async function apuracaoRelatorioPdf(req, res) {
  const userId = req.user?.id;
  if (!userId) return res.status(401).json({ error: 'Não autenticado.' });
  const empresaId = parseInt(req.params.empresaId, 10);
  const { ano, mes } = req.query;
  if (!ano || !mes || mes === 'todos') {
    return res.status(400).json({ error: 'Informe ano e mês (1–12).' });
  }
  try {
    const rel = await apuracaoLpRelatorioPdfService.gerarRelatorioPdf(
      userId,
      empresaId,
      ano,
      mes,
      req.tenant?.slug,
    );
    if (!rel) return res.status(404).json({ error: 'Empresa não encontrada.' });
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `attachment; filename="${rel.nomeArquivo}"`);
    return res.send(rel.buffer);
  } catch (err) {
    return res.status(err.status || 500).json({ error: err.message || 'Erro ao gerar simulação PDF.' });
  }
}

async function dashboardAgenda(req, res) {
  const userId = req.user?.id;
  if (!userId) return res.status(401).json({ error: 'Não autenticado.' });
  const ano = Number(req.query.ano) || new Date().getFullYear();
  const mes = Number(req.query.mes) || new Date().getMonth() + 1;
  try {
    const data = await dashboardAgendaService.getDashboardAgenda(userId, ano, mes);
    return res.json(data);
  } catch (err) {
    return res.status(err.status || 500).json({ error: err.message || 'Erro ao carregar dashboard.' });
  }
}

async function obrigacoesMesListar(req, res) {
  const userId = req.user?.id;
  if (!userId) return res.status(401).json({ error: 'Não autenticado.' });
  const { ano, mes, filtro, busca, regime } = req.query;
  if (!ano || !mes) {
    return res.status(400).json({ error: 'Informe ano e mês.' });
  }
  try {
    const data = await obrigacoesMesService.listarMes(userId, ano, mes, { filtro, busca, regime });
    return res.json(data);
  } catch (err) {
    return res.status(err.status || 500).json({ error: err.message || 'Erro ao listar obrigações.' });
  }
}

/** Etiquetas/certificado/anexos para cards da carteira (LP ou enriquecimento avulso). */
async function carteiraEnriquecer(req, res) {
  const userId = req.user?.id;
  if (!userId) return res.status(401).json({ error: 'Não autenticado.' });
  const raw = String(req.query.ids || '').trim();
  const ids = raw
    ? raw.split(',').map((x) => parseInt(x.trim(), 10)).filter((n) => !Number.isNaN(n))
    : [];
  if (!ids.length) {
    return res.status(400).json({ error: 'Informe ids das empresas (ex.: ids=22,23).' });
  }
  try {
    const stub = ids.map((empresaId) => ({ empresaId }));
    const linhas = await obrigacoesMesService.enriquecerLinhasCarteira(userId, stub);
    const map = {};
    for (const l of linhas) {
      map[l.empresaId] = {
        certificado: l.certificado,
        etiquetas: l.etiquetas,
        anexos: l.anexos,
      };
    }
    return res.json({ empresas: map });
  } catch (err) {
    return res.status(err.status || 500).json({ error: err.message || 'Erro ao enriquecer carteira.' });
  }
}

/** Carteira anual — bolinhas a partir do banco (SN: PGDAS; LP: MIT + EFD). */
async function carteiraAnoListar(req, res) {
  const userId = req.user?.id;
  if (!userId) return res.status(401).json({ error: 'Não autenticado.' });
  const { ano, regime, refMes, refAno } = req.query;
  if (!ano) {
    return res.status(400).json({ error: 'Informe o ano.' });
  }
  const r = String(regime || 'sn').toLowerCase();
  try {
    const ref =
      refMes && refAno
        ? { mes: Number(refMes), ano: Number(refAno) }
        : null;
    let data;
    if (r === 'lp' || r === 'lucro') {
      data = await obrigacoesMesService.listarCarteiraLpAno(userId, ano, ref);
    } else if (r === 'sn' || r === 'simples') {
      data = await obrigacoesMesService.listarCarteiraSimplesAno(userId, ano, ref);
    } else if (r === 'mei') {
      data = await obrigacoesMesService.listarCarteiraMeiAno(userId, ano, ref);
    } else {
      return res.status(400).json({ error: 'Regime inválido. Use sn, lp ou mei.' });
    }
    return res.json(data);
  } catch (err) {
    return res.status(err.status || 500).json({ error: err.message || 'Erro ao listar carteira anual.' });
  }
}

async function obrigacoesMesAtualizar(req, res) {
  const userId = req.user?.id;
  if (!userId) return res.status(401).json({ error: 'Não autenticado.' });
  const empresaId = parseInt(req.params.empresaId, 10);
  const { competencia, tipo, feito, protocolo, observacao } = req.body || {};
  try {
    const data = await obrigacoesMesService.atualizarEntrega(userId, empresaId, {
      competencia,
      tipo,
      feito,
      protocolo,
      observacao,
    });
    if (!data) return res.status(404).json({ error: 'Empresa não encontrada.' });
    return res.json(data);
  } catch (err) {
    return res.status(err.status || 500).json({ error: err.message || 'Erro ao atualizar obrigação.' });
  }
}

async function apuracaoAuditoriaStatus(req, res) {
  const userId = req.user?.id;
  if (!userId) return res.status(401).json({ error: 'Não autenticado.' });
  const empresaId = parseInt(req.params.empresaId, 10);
  const { ano, mes } = req.query;
  if (!ano || !mes) {
    return res.status(400).json({ error: 'Informe ano e mês.' });
  }
  try {
    const data = await lpEntregaService.statusAuditoria(userId, empresaId, ano, mes);
    if (!data) return res.status(404).json({ error: 'Empresa não encontrada.' });
    return res.json(data);
  } catch (err) {
    return res.status(err.status || 500).json({ error: err.message || 'Erro ao consultar auditoria.' });
  }
}

async function apuracaoDownloadAuditoria(req, res) {
  const userId = req.user?.id;
  if (!userId) return res.status(401).json({ error: 'Não autenticado.' });
  const empresaId = parseInt(req.params.empresaId, 10);
  const { ano, mes, tipo } = req.query;
  if (!ano || !mes || !tipo) {
    return res.status(400).json({ error: 'Informe ano, mês e tipo.' });
  }
  try {
    const data = await lpEntregaService.baixarDocumentoAuditoria(userId, empresaId, ano, mes, tipo);
    if (!data) return res.status(404).json({ error: 'Empresa não encontrada.' });
    res.setHeader('Content-Type', data.contentType);
    res.setHeader('X-Filename', encodeURIComponent(data.filename));
    res.setHeader('Access-Control-Expose-Headers', 'Content-Disposition, X-Filename');
    return res.download(data.fullPath, data.filename, (err) => {
      if (err && !res.headersSent) {
        res.status(500).json({ error: 'Erro ao enviar arquivo.' });
      }
    });
  } catch (err) {
    return res.status(err.status || 500).json({ error: err.message || 'Erro ao baixar comprovante.' });
  }
}

async function apuracaoUploadDoc(req, res) {
  const userId = req.user?.id;
  if (!userId) return res.status(401).json({ error: 'Não autenticado.' });
  const empresaId = parseInt(req.params.empresaId, 10);
  const { ano, mes, tipo, filename, contentBase64 } = req.body || {};
  if (!ano || !mes || !tipo || !contentBase64) {
    return res.status(400).json({ error: 'Informe ano, mês, tipo e arquivo.' });
  }
  try {
    const data = await lpEntregaService.uploadDocumento(userId, empresaId, {
      ano,
      mes,
      tipo,
      filename,
      contentBase64,
    });
    if (!data) return res.status(404).json({ error: 'Empresa não encontrada.' });
    return res.json(data);
  } catch (err) {
    return res.status(err.status || 500).json({
      error: err.message || 'Erro ao enviar documento.',
      validacao: err.validacao || null,
    });
  }
}

async function apuracaoDispensarEsocial(req, res) {
  const userId = req.user?.id;
  if (!userId) return res.status(401).json({ error: 'Não autenticado.' });
  const empresaId = parseInt(req.params.empresaId, 10);
  const ano = req.body?.ano || req.query?.ano;
  const mes = req.body?.mes || req.query?.mes;
  if (!ano || !mes) {
    return res.status(400).json({ error: 'Informe ano e mês.' });
  }
  try {
    const data = await lpEntregaService.dispensarEsocialSemProlabore(userId, empresaId, ano, mes);
    if (!data) return res.status(404).json({ error: 'Empresa não encontrada.' });
    return res.json(data);
  } catch (err) {
    return res.status(err.status || 500).json({ error: err.message || 'Erro ao dispensar e-Social.' });
  }
}

async function apuracaoDispensarParcelamento(req, res) {
  const userId = req.user?.id;
  if (!userId) return res.status(401).json({ error: 'Não autenticado.' });
  const empresaId = parseInt(req.params.empresaId, 10);
  const ano = req.body?.ano || req.query?.ano;
  const mes = req.body?.mes || req.query?.mes;
  if (!ano || !mes) {
    return res.status(400).json({ error: 'Informe ano e mês.' });
  }
  try {
    const data = await lpEntregaService.dispensarSemParcelamento(userId, empresaId, ano, mes);
    if (!data) return res.status(404).json({ error: 'Empresa não encontrada.' });
    return res.json(data);
  } catch (err) {
    return res.status(err.status || 500).json({ error: err.message || 'Erro ao dispensar parcelamento.' });
  }
}

async function pgdasAuditoriaStatus(req, res) {
  const userId = req.user?.id;
  if (!userId) return res.status(401).json({ error: 'Não autenticado.' });
  const empresaId = parseInt(req.params.empresaId, 10);
  const { ano, mes } = req.query;
  if (!ano || !mes) {
    return res.status(400).json({ error: 'Informe ano e mês.' });
  }
  try {
    const data = await snEntregaService.statusAuditoria(userId, empresaId, ano, mes, {
      semEcac: req.query.local === '1',
    });
    if (!data) return res.status(404).json({ error: 'Empresa não encontrada.' });
    return res.json(data);
  } catch (err) {
    return res.status(err.status || 500).json({ error: err.message || 'Erro ao consultar auditoria SN.' });
  }
}

async function pgdasDownloadAuditoria(req, res) {
  const userId = req.user?.id;
  if (!userId) return res.status(401).json({ error: 'Não autenticado.' });
  const empresaId = parseInt(req.params.empresaId, 10);
  const { ano, mes, tipo } = req.query;
  if (!ano || !mes || !tipo) {
    return res.status(400).json({ error: 'Informe ano, mês e tipo.' });
  }
  try {
    const data = await snEntregaService.baixarDocumentoAuditoria(userId, empresaId, ano, mes, tipo);
    if (!data) return res.status(404).json({ error: 'Empresa não encontrada.' });
    res.setHeader('Content-Type', data.contentType);
    res.setHeader('X-Filename', encodeURIComponent(data.filename));
    res.setHeader('Access-Control-Expose-Headers', 'Content-Disposition, X-Filename');
    return res.download(data.fullPath, data.filename, (err) => {
      if (err && !res.headersSent) {
        res.status(500).json({ error: 'Erro ao enviar arquivo.' });
      }
    });
  } catch (err) {
    return res.status(err.status || 500).json({ error: err.message || 'Erro ao baixar comprovante.' });
  }
}

async function pgdasUploadDoc(req, res) {
  const userId = req.user?.id;
  if (!userId) return res.status(401).json({ error: 'Não autenticado.' });
  const empresaId = parseInt(req.params.empresaId, 10);
  const { ano, mes, tipo, filename, contentBase64 } = req.body || {};
  if (!ano || !mes || !tipo || !contentBase64) {
    return res.status(400).json({ error: 'Informe ano, mês, tipo e arquivo.' });
  }
  try {
    const data = await snEntregaService.uploadDocumento(userId, empresaId, {
      ano,
      mes,
      tipo,
      filename,
      contentBase64,
    });
    if (!data) return res.status(404).json({ error: 'Empresa não encontrada.' });
    return res.json(data);
  } catch (err) {
    return res.status(err.status || 500).json({
      error: err.message || 'Erro ao enviar documento.',
      validacao: err.validacao || null,
    });
  }
}

async function pgdasSincronizar(req, res) {
  const userId = req.user?.id;
  if (!userId) return res.status(401).json({ error: 'Não autenticado.' });
  const empresaId = parseInt(req.params.empresaId, 10);
  const ano = req.body?.ano || req.query?.ano;
  const mes = req.body?.mes || req.query?.mes;
  if (!ano || !mes) {
    return res.status(400).json({ error: 'Informe ano e mês.' });
  }
  try {
    const data = await snEntregaService.sincronizarPgdas(userId, empresaId, ano, mes);
    if (!data) return res.status(404).json({ error: 'Empresa não encontrada.' });
    return res.json(data);
  } catch (err) {
    return handleFiscalSerproError(err, req, res, 'PGDAS_AUDIT_SYNC', 'Erro ao sincronizar PGDAS/DAS.');
  }
}

async function pgdasSincronizarTodos(req, res) {
  const userId = req.user?.id;
  if (!userId) return res.status(401).json({ error: 'Não autenticado.' });
  const ano = req.body?.ano || req.query?.ano;
  const empresaId = req.body?.empresaId ?? req.query?.empresaId ?? null;
  if (!ano) {
    return res.status(400).json({ error: 'Informe o ano-calendário.' });
  }
  try {
    const data = await snEntregaService.sincronizarPgdasLote(userId, {
      ano,
      empresaId: empresaId != null && empresaId !== '' ? Number(empresaId) : null,
      historicoCompleto: req.body?.historicoCompleto === true || req.query?.historicoCompleto === '1',
    });
    return res.json(data);
  } catch (err) {
    return handleFiscalSerproError(err, req, res, 'PGDAS_AUDIT_SYNC_LOTE', 'Erro ao sincronizar PGDAS em lote.');
  }
}

async function pgdasDispensarEsocial(req, res) {
  const userId = req.user?.id;
  if (!userId) return res.status(401).json({ error: 'Não autenticado.' });
  const empresaId = parseInt(req.params.empresaId, 10);
  const ano = req.body?.ano || req.query?.ano;
  const mes = req.body?.mes || req.query?.mes;
  if (!ano || !mes) {
    return res.status(400).json({ error: 'Informe ano e mês.' });
  }
  try {
    const data = await snEntregaService.dispensarEsocialSemProlabore(userId, empresaId, ano, mes);
    if (!data) return res.status(404).json({ error: 'Empresa não encontrada.' });
    return res.json(data);
  } catch (err) {
    return res.status(err.status || 500).json({ error: err.message || 'Erro ao dispensar e-Social.' });
  }
}

async function pgdasDispensarDasSemFaturamento(req, res) {
  const userId = req.user?.id;
  if (!userId) return res.status(401).json({ error: 'Não autenticado.' });
  const empresaId = parseInt(req.params.empresaId, 10);
  const ano = req.body?.ano || req.query?.ano;
  const mes = req.body?.mes || req.query?.mes;
  if (!ano || !mes) {
    return res.status(400).json({ error: 'Informe ano e mês.' });
  }
  try {
    const data = await snEntregaService.dispensarDasSemFaturamento(userId, empresaId, ano, mes);
    if (!data) return res.status(404).json({ error: 'Empresa não encontrada.' });
    return res.json(data);
  } catch (err) {
    return res.status(err.status || 500).json({ error: err.message || 'Erro ao dispensar DAS sem faturamento.' });
  }
}

async function pgdasDispensarParcelamento(req, res) {
  const userId = req.user?.id;
  if (!userId) return res.status(401).json({ error: 'Não autenticado.' });
  const empresaId = parseInt(req.params.empresaId, 10);
  const ano = req.body?.ano || req.query?.ano;
  const mes = req.body?.mes || req.query?.mes;
  if (!ano || !mes) {
    return res.status(400).json({ error: 'Informe ano e mês.' });
  }
  try {
    const data = await snEntregaService.dispensarSemParcelamento(userId, empresaId, ano, mes);
    if (!data) return res.status(404).json({ error: 'Empresa não encontrada.' });
    return res.json(data);
  } catch (err) {
    return res.status(err.status || 500).json({ error: err.message || 'Erro ao dispensar parcelamento.' });
  }
}

async function apuracaoFechar(req, res) {
  const userId = req.user?.id;
  if (!userId) return res.status(401).json({ error: 'Não autenticado.' });
  const empresaId = parseInt(req.params.empresaId, 10);
  const ano = req.body?.ano || req.query?.ano;
  const mes = req.body?.mes || req.query?.mes;
  if (!ano || !mes) {
    return res.status(400).json({ error: 'Informe ano e mês.' });
  }
  try {
    const data = await lpEntregaService.fecharApuracao(userId, empresaId, ano, mes);
    if (!data) return res.status(404).json({ error: 'Empresa não encontrada.' });
    return res.json({ ok: true, ...data });
  } catch (err) {
    return res.status(err.status || 500).json({ error: err.message || 'Erro ao fechar apuração.' });
  }
}

async function faturamentoSyncPgdas(req, res) {
  const userId = req.user?.id;
  if (!userId) return res.status(401).json({ error: 'Não autenticado.' });

  const empresaId = parseInt(req.params.empresaId, 10);
  if (Number.isNaN(empresaId)) {
    return res.status(400).json({ error: 'empresaId inválido.' });
  }

  const alcance = String(req.body?.alcance || '12');
  if (!['12', '24', 'todos'].includes(alcance)) {
    return res.status(400).json({ error: 'Alcance inválido. Use 12, 24 ou todos.' });
  }

  try {
    const cfg = getConfig();
    if (!cfg.ready && !cfg.mock) {
      return res.status(503).json({ error: 'Integração Serpro não configurada.' });
    }

    const resultado = await faturamentoPgdasSync.sincronizarFaturamentoPgdas(userId, empresaId, {
      alcance,
    });
    return res.json(resultado);
  } catch (err) {
    return handleFiscalSerproError(
      err,
      req,
      res,
      'FATURAMENTO_SYNC_PGDAS',
      'Erro ao importar faturamento PGDAS-D.'
    );
  }
}

async function meiAuditoriaStatus(req, res) {
  const userId = req.user?.id;
  if (!userId) return res.status(401).json({ error: 'Não autenticado.' });
  const empresaId = parseInt(req.params.empresaId, 10);
  const { ano, mes } = req.query;
  if (!ano || !mes) {
    return res.status(400).json({ error: 'Informe ano e mês.' });
  }
  try {
    const data = await meiEntregaService.statusAuditoria(userId, empresaId, ano, mes);
    if (!data) return res.status(404).json({ error: 'Empresa não encontrada.' });
    return res.json(data);
  } catch (err) {
    return res.status(err.status || 500).json({ error: err.message || 'Erro ao consultar auditoria MEI.' });
  }
}

async function meiGerarGuia(req, res) {
  const userId = req.user?.id;
  if (!userId) return res.status(401).json({ error: 'Não autenticado.' });
  const empresaId = parseInt(req.params.empresaId, 10);
  const ano = req.body?.ano || req.query?.ano;
  const mes = req.body?.mes || req.query?.mes;
  if (!ano || !mes) {
    return res.status(400).json({ error: 'Informe ano e mês.' });
  }
  try {
    const data = await meiEntregaService.gerarGuiaDas(userId, empresaId, ano, mes);
    if (!data) return res.status(404).json({ error: 'Empresa não encontrada.' });
    return res.json(data);
  } catch (err) {
    return res.status(err.status || 500).json({
      error: err.message || 'Erro ao gerar guia DAS MEI.',
      serpro: err.serpro || null,
    });
  }
}

async function meiDownloadAuditoria(req, res) {
  const userId = req.user?.id;
  if (!userId) return res.status(401).json({ error: 'Não autenticado.' });
  const empresaId = parseInt(req.params.empresaId, 10);
  const { ano, mes, tipo } = req.query;
  if (!ano || !mes || !tipo) {
    return res.status(400).json({ error: 'Informe ano, mês e tipo.' });
  }
  try {
    const data = await meiEntregaService.baixarDocumentoAuditoria(userId, empresaId, ano, mes, tipo);
    if (!data) return res.status(404).json({ error: 'Empresa não encontrada.' });
    res.setHeader('Content-Type', data.contentType);
    res.setHeader('X-Filename', encodeURIComponent(data.filename));
    res.setHeader('Access-Control-Expose-Headers', 'Content-Disposition, X-Filename');
    return res.download(data.fullPath, data.filename, (err) => {
      if (err && !res.headersSent) {
        res.status(500).json({ error: 'Erro ao enviar arquivo.' });
      }
    });
  } catch (err) {
    return res.status(err.status || 500).json({ error: err.message || 'Erro ao baixar comprovante.' });
  }
}

async function meiUploadDoc(req, res) {
  const userId = req.user?.id;
  if (!userId) return res.status(401).json({ error: 'Não autenticado.' });
  const empresaId = parseInt(req.params.empresaId, 10);
  const { ano, mes, tipo, filename, contentBase64 } = req.body || {};
  if (!ano || !mes || !tipo || !contentBase64) {
    return res.status(400).json({ error: 'Informe ano, mês, tipo e arquivo.' });
  }
  try {
    const data = await meiEntregaService.uploadDocumento(userId, empresaId, {
      ano,
      mes,
      tipo,
      filename,
      contentBase64,
    });
    if (!data) return res.status(404).json({ error: 'Empresa não encontrada.' });
    return res.json(data);
  } catch (err) {
    return res.status(err.status || 500).json({
      error: err.message || 'Erro ao enviar documento.',
      validacao: err.validacao || null,
    });
  }
}

async function meiEmitirCcmei(req, res) {
  const userId = req.user?.id;
  if (!userId) return res.status(401).json({ error: 'Não autenticado.' });
  const empresaId = parseInt(req.params.empresaId, 10);
  try {
    const data = await meiEntregaService.emitirCcmei(userId, empresaId);
    if (!data) return res.status(404).json({ error: 'Empresa não encontrada.' });
    return res.json(data);
  } catch (err) {
    return res.status(err.status || 500).json({
      error: err.message || 'Erro ao emitir CCMEI.',
      serpro: err.serpro || null,
    });
  }
}

async function meiConsultarDasn(req, res) {
  const userId = req.user?.id;
  if (!userId) return res.status(401).json({ error: 'Não autenticado.' });
  const empresaId = parseInt(req.params.empresaId, 10);
  const { ano } = req.query;
  if (!ano) {
    return res.status(400).json({ error: 'Informe o ano-calendário.' });
  }
  try {
    const data = await meiEntregaService.consultarDasn(userId, empresaId, ano);
    if (!data) return res.status(404).json({ error: 'Empresa não encontrada.' });
    return res.json(data);
  } catch (err) {
    return res.status(err.status || 500).json({ error: err.message || 'Erro ao consultar DASN-SIMEI.' });
  }
}

async function meiTransmitirDasn(req, res) {
  const userId = req.user?.id;
  if (!userId) return res.status(401).json({ error: 'Não autenticado.' });
  const empresaId = parseInt(req.params.empresaId, 10);
  const { ano, payload } = req.body || {};
  if (!ano) {
    return res.status(400).json({ error: 'Informe o ano-calendário.' });
  }
  try {
    const data = await meiEntregaService.transmitirDasn(userId, empresaId, ano, payload || {});
    if (!data) return res.status(404).json({ error: 'Empresa não encontrada.' });
    return res.json(data);
  } catch (err) {
    return res.status(err.status || 500).json({
      error: err.message || 'Erro ao transmitir DASN-SIMEI.',
      serpro: err.serpro || null,
    });
  }
}

async function pgdasReceitasOpcaoObter(req, res) {
  const userId = req.user?.id;
  if (!userId) return res.status(401).json({ error: 'Não autenticado.' });
  const empresaId = parseInt(req.params.empresaId, 10);
  if (Number.isNaN(empresaId)) {
    return res.status(400).json({ error: 'empresaId inválido.' });
  }
  try {
    const data = await pgdasReceitasOpcaoService.obterContexto(userId, empresaId);
    if (!data) return res.status(404).json({ error: 'Empresa não encontrada.' });
    return res.json(data);
  } catch (err) {
    return res.status(err.status || 500).json({ error: err.message || 'Erro ao carregar receitas anteriores.' });
  }
}

async function pgdasReceitasOpcaoSalvar(req, res) {
  const userId = req.user?.id;
  if (!userId) return res.status(401).json({ error: 'Não autenticado.' });
  const empresaId = parseInt(req.params.empresaId, 10);
  if (Number.isNaN(empresaId)) {
    return res.status(400).json({ error: 'empresaId inválido.' });
  }
  try {
    const data = await pgdasReceitasOpcaoService.salvar(
      userId,
      empresaId,
      req.body?.linhas || []
    );
    if (!data) return res.status(404).json({ error: 'Empresa não encontrada.' });
    return res.json(data);
  } catch (err) {
    return res.status(err.status || 500).json({ error: err.message || 'Erro ao salvar receitas anteriores.' });
  }
}

async function pgdasReceitasBrutasDeclaracao(req, res) {
  const userId = req.user?.id;
  if (!userId) return res.status(401).json({ error: 'Não autenticado.' });
  const empresaId = parseInt(req.params.empresaId, 10);
  const periodo = String(req.query.periodo || '').replace(/\D/g, '');
  if (Number.isNaN(empresaId)) {
    return res.status(400).json({ error: 'empresaId inválido.' });
  }
  if (periodo.length !== 6) {
    return res.status(400).json({ error: 'Informe periodo no formato AAAAMM.' });
  }
  try {
    const data = await pgdasReceitasOpcaoService.montarParaDeclaracao(userId, empresaId, periodo);
    if (!data) return res.status(404).json({ error: 'Empresa não encontrada.' });
    return res.json(data);
  } catch (err) {
    return res.status(err.status || 500).json({ error: err.message || 'Erro ao montar RBT12.' });
  }
}

async function pgdasFolhaAnteriorObter(req, res) {
  const userId = req.user?.id;
  if (!userId) return res.status(401).json({ error: 'Não autenticado.' });
  const empresaId = parseInt(req.params.empresaId, 10);
  const periodo = String(req.query.periodo || '').replace(/\D/g, '');
  if (Number.isNaN(empresaId)) {
    return res.status(400).json({ error: 'empresaId inválido.' });
  }
  if (periodo.length !== 6) {
    return res.status(400).json({ error: 'Informe periodo no formato AAAAMM.' });
  }
  try {
    const data = await pgdasFolhaAnteriorService.obterContexto(userId, empresaId, periodo);
    if (!data) return res.status(404).json({ error: 'Empresa não encontrada.' });
    return res.json(data);
  } catch (err) {
    return res.status(err.status || 500).json({ error: err.message || 'Erro ao carregar folha (Fator R).' });
  }
}

async function pgdasFolhaAnteriorSalvar(req, res) {
  const userId = req.user?.id;
  if (!userId) return res.status(401).json({ error: 'Não autenticado.' });
  const empresaId = parseInt(req.params.empresaId, 10);
  const periodo = String(req.body?.periodo || req.query.periodo || '').replace(/\D/g, '');
  if (Number.isNaN(empresaId)) {
    return res.status(400).json({ error: 'empresaId inválido.' });
  }
  try {
    const data = await pgdasFolhaAnteriorService.salvar(
      userId,
      empresaId,
      req.body?.linhas || [],
      periodo
    );
    if (!data) return res.status(404).json({ error: 'Empresa não encontrada.' });
    return res.json(data);
  } catch (err) {
    return res.status(err.status || 500).json({ error: err.message || 'Erro ao salvar folha (Fator R).' });
  }
}

async function pgdasFolhaHistoricoObter(req, res) {
  const userId = req.user?.id;
  if (!userId) return res.status(401).json({ error: 'Não autenticado.' });
  const empresaId = parseInt(req.params.empresaId, 10);
  if (Number.isNaN(empresaId)) {
    return res.status(400).json({ error: 'empresaId inválido.' });
  }
  try {
    const data = await pgdasFolhaAnteriorService.obterHistorico(userId, empresaId, req.query.ano);
    if (!data) return res.status(404).json({ error: 'Empresa não encontrada.' });
    return res.json(data);
  } catch (err) {
    return res.status(err.status || 500).json({ error: err.message || 'Erro ao carregar histórico de folha.' });
  }
}

async function pgdasFolhaHistoricoSalvar(req, res) {
  const userId = req.user?.id;
  if (!userId) return res.status(401).json({ error: 'Não autenticado.' });
  const empresaId = parseInt(req.params.empresaId, 10);
  if (Number.isNaN(empresaId)) {
    return res.status(400).json({ error: 'empresaId inválido.' });
  }
  try {
    const data = await pgdasFolhaAnteriorService.salvarHistorico(
      userId,
      empresaId,
      req.body?.linhas || [],
      req.body?.ano || req.query.ano
    );
    if (!data) return res.status(404).json({ error: 'Empresa não encontrada.' });
    return res.json(data);
  } catch (err) {
    return res.status(err.status || 500).json({ error: err.message || 'Erro ao salvar histórico de folha.' });
  }
}

async function pgdasRegimeApuracaoPainel(req, res) {
  const userId = req.user?.id;
  if (!userId) return res.status(401).json({ error: 'Não autenticado.' });
  const empresaId = parseInt(req.params.empresaId, 10);
  const ano = req.query.ano || null;
  if (Number.isNaN(empresaId)) {
    return res.status(400).json({ error: 'empresaId inválido.' });
  }
  try {
    const data = await pgdasRegimeApuracaoService.obterPainel(userId, empresaId, ano);
    if (!data) return res.status(404).json({ error: 'Empresa não encontrada.' });
    return res.json(data);
  } catch (err) {
    return handleFiscalSerproError(
      err,
      req,
      res,
      'FISCAL_REGIME_APURACAO',
      'Erro ao consultar regime de apuração.'
    );
  }
}

async function pgdasRegimeApuracaoConsulta(req, res) {
  const userId = req.user?.id;
  if (!userId) return res.status(401).json({ error: 'Não autenticado.' });
  const empresaId = parseInt(req.params.empresaId, 10);
  const ano = req.query.ano;
  if (Number.isNaN(empresaId)) {
    return res.status(400).json({ error: 'empresaId inválido.' });
  }
  if (!ano) {
    return res.status(400).json({ error: 'Informe ano (AAAA).' });
  }
  try {
    const data = await pgdasRegimeApuracaoService.consultarAno(userId, empresaId, ano);
    if (!data) return res.status(404).json({ error: 'Empresa não encontrada.' });
    return res.json(data);
  } catch (err) {
    return handleFiscalSerproError(
      err,
      req,
      res,
      'FISCAL_REGIME_APURACAO_ANO',
      'Erro ao consultar opção de regime.'
    );
  }
}

async function pgdasDefisPainel(req, res) {
  const userId = req.user?.id;
  if (!userId) return res.status(401).json({ error: 'Não autenticado.' });
  const empresaId = parseInt(req.params.empresaId, 10);
  const ano = req.query.ano || null;
  if (Number.isNaN(empresaId)) {
    return res.status(400).json({ error: 'empresaId inválido.' });
  }
  try {
    const data = await pgdasDefisService.obterPainel(userId, empresaId, ano);
    if (!data) return res.status(404).json({ error: 'Empresa não encontrada.' });
    return res.json(data);
  } catch (err) {
    return handleFiscalSerproError(err, req, res, 'FISCAL_DEFIS_PAINEL', 'Erro ao consultar DEFIS.');
  }
}

async function pgdasDefisDocumentos(req, res) {
  const userId = req.user?.id;
  if (!userId) return res.status(401).json({ error: 'Não autenticado.' });
  const empresaId = parseInt(req.params.empresaId, 10);
  const ano = req.query.ano;
  const numeroDeclaracao = req.query.numeroDeclaracao;
  if (Number.isNaN(empresaId)) {
    return res.status(400).json({ error: 'empresaId inválido.' });
  }
  if (!ano && !numeroDeclaracao) {
    return res.status(400).json({ error: 'Informe ano ou numeroDeclaracao.' });
  }
  try {
    const data = await pgdasDefisService.consultarDocumentos(userId, empresaId, {
      anoCalendario: ano,
      numeroDeclaracao,
    });
    if (!data) return res.status(404).json({ error: 'Empresa não encontrada.' });
    return res.json(data);
  } catch (err) {
    return handleFiscalSerproError(err, req, res, 'FISCAL_DEFIS_DOCS', 'Erro ao baixar DEFIS/recibo.');
  }
}

async function pgdasDefisPreparar(req, res) {
  const userId = req.user?.id;
  if (!userId) return res.status(401).json({ error: 'Não autenticado.' });
  const empresaId = parseInt(req.params.empresaId, 10);
  const ano = req.query.ano || null;
  if (Number.isNaN(empresaId)) {
    return res.status(400).json({ error: 'empresaId inválido.' });
  }
  try {
    const data = await pgdasDefisService.preparar(userId, empresaId, ano);
    if (!data) return res.status(404).json({ error: 'Empresa não encontrada.' });
    return res.json(data);
  } catch (err) {
    return handleFiscalSerproError(err, req, res, 'FISCAL_DEFIS_PREPARAR', 'Erro ao preparar DEFIS.');
  }
}

async function pgdasDefisTransmitir(req, res) {
  const userId = req.user?.id;
  if (!userId) return res.status(401).json({ error: 'Não autenticado.' });
  const empresaId = parseInt(req.params.empresaId, 10);
  if (Number.isNaN(empresaId)) {
    return res.status(400).json({ error: 'empresaId inválido.' });
  }
  try {
    const data = await pgdasDefisService.transmitir(userId, empresaId, req.body || {});
    if (!data) return res.status(404).json({ error: 'Empresa não encontrada.' });
    return res.json(data);
  } catch (err) {
    return handleFiscalSerproError(err, req, res, 'FISCAL_DEFIS_TRANSMITIR', 'Erro ao transmitir DEFIS.');
  }
}

async function faturamentoExcluir(req, res) {
  const userId = req.user?.id;
  if (!userId) return res.status(401).json({ error: 'Não autenticado.' });
  const empresaId = parseInt(req.params.empresaId, 10);
  const notaId = parseInt(req.params.notaId, 10);
  try {
    const ok = await faturamentoService.excluirNota(userId, empresaId, notaId);
    if (ok === null) return res.status(404).json({ error: 'Empresa não encontrada.' });
    if (!ok) return res.status(404).json({ error: 'Lançamento não encontrado.' });
    return res.json({ removido: true });
  } catch (err) {
    return res.status(500).json({ error: err.message || 'Erro ao excluir.' });
  }
}

async function faturamentoBuscarNota(req, res) {
  const userId = req.user?.id;
  if (!userId) return res.status(401).json({ error: 'Não autenticado.' });
  const empresaId = parseInt(req.params.empresaId, 10);
  const notaId = parseInt(req.params.notaId, 10);
  try {
    const data = await faturamentoService.buscarNota(userId, empresaId, notaId);
    if (!data) return res.status(404).json({ error: 'Empresa não encontrada.' });
    if (!data.nota) return res.status(404).json({ error: 'Nota não encontrada.' });
    return res.json(data.nota);
  } catch (err) {
    return res.status(500).json({ error: err.message || 'Erro ao buscar nota.' });
  }
}

async function faturamentoMarcarTributacao(req, res) {
  const userId = req.user?.id;
  if (!userId) return res.status(401).json({ error: 'Não autenticado.' });
  const empresaId = parseInt(req.params.empresaId, 10);
  const notaId = req.params.notaId ? parseInt(req.params.notaId, 10) : null;
  const { apenasContabil, motivo, competencia } = req.body || {};
  try {
    const r = await faturamentoService.marcarTributacaoNota(userId, empresaId, {
      notaId, competencia, apenasContabil, motivo,
    });
    if (r === null) return res.status(404).json({ error: 'Empresa ou lançamento não encontrado.' });
    return res.json(r);
  } catch (err) {
    return res.status(err.status || 500).json({ error: err.message || 'Erro ao marcar tributação.' });
  }
}

async function caixaPostalResumo(req, res) {
  const userId = req.user?.id;
  if (!userId) return res.status(401).json({ error: 'Não autenticado.' });
  const empresaId = parseInt(req.params.empresaId, 10);
  if (Number.isNaN(empresaId)) {
    return res.status(400).json({ error: 'empresaId inválido.' });
  }
  try {
    const data = req.tenant?.ambiente_tipo === 'demo'
      ? await caixaPostalService.obterResumoDemo(userId, empresaId)
      : await caixaPostalService.obterResumo(userId, empresaId);
    if (!data) return res.status(404).json({ error: 'Empresa não encontrada.' });
    return res.json(data);
  } catch (err) {
    return handleFiscalSerproError(err, req, res, 'FISCAL_CAIXA_RESUMO', 'Erro ao consultar caixa postal.');
  }
}

async function caixaPostalMensagens(req, res) {
  const userId = req.user?.id;
  if (!userId) return res.status(401).json({ error: 'Não autenticado.' });
  const empresaId = parseInt(req.params.empresaId, 10);
  const filtro = String(req.query.filtro || 'nao_lida');
  if (Number.isNaN(empresaId)) {
    return res.status(400).json({ error: 'empresaId inválido.' });
  }
  try {
    const data = req.tenant?.ambiente_tipo === 'demo'
      ? await caixaPostalService.listarMensagensDemo(userId, empresaId, filtro)
      : await caixaPostalService.listarMensagens(userId, empresaId, filtro);
    if (!data) return res.status(404).json({ error: 'Empresa não encontrada.' });
    return res.json(data);
  } catch (err) {
    return handleFiscalSerproError(err, req, res, 'FISCAL_CAIXA_LISTA', 'Erro ao listar mensagens.');
  }
}

async function caixaPostalDetalhe(req, res) {
  const userId = req.user?.id;
  if (!userId) return res.status(401).json({ error: 'Não autenticado.' });
  const empresaId = parseInt(req.params.empresaId, 10);
  const isn = req.params.isn;
  if (Number.isNaN(empresaId)) {
    return res.status(400).json({ error: 'empresaId inválido.' });
  }
  try {
    const data = req.tenant?.ambiente_tipo === 'demo'
      ? await caixaPostalService.obterDetalheDemo(userId, empresaId, isn)
      : await caixaPostalService.obterDetalhe(userId, empresaId, isn);
    if (!data) return res.status(404).json({ error: 'Empresa não encontrada.' });
    return res.json(data);
  } catch (err) {
    return handleFiscalSerproError(err, req, res, 'FISCAL_CAIXA_DETALHE', 'Erro ao obter mensagem.');
  }
}

async function caixaPostalConfirmarLeitura(req, res) {
  const userId = req.user?.id;
  if (!userId) return res.status(401).json({ error: 'Não autenticado.' });
  const empresaId = parseInt(req.params.empresaId, 10);
  const isn = req.params.isn;
  if (Number.isNaN(empresaId)) {
    return res.status(400).json({ error: 'empresaId inválido.' });
  }
  try {
    const data = req.tenant?.ambiente_tipo === 'demo'
      ? await caixaPostalService.confirmarLeituraDemo(userId, empresaId, isn)
      : await caixaPostalService.confirmarLeitura(userId, empresaId, isn);
    if (!data) return res.status(404).json({ error: 'Empresa não encontrada.' });
    return res.json(data);
  } catch (err) {
    return handleFiscalSerproError(err, req, res, 'FISCAL_CAIXA_LEITURA', 'Erro ao confirmar leitura.');
  }
}

/** Consumo Serpro do dia (do usuário logado) — lê só o banco, custo R$ 0. */
async function serproConsumoHoje(req, res) {
  const userId = req.user?.id;
  if (!userId) return res.status(401).json({ error: 'Não autenticado.' });
  try {
    const agora = new Date();
    const inicioHoje = new Date(agora);
    inicioHoje.setHours(0, 0, 0, 0);
    // Ciclo de faturamento Serpro: dia 21 → 20 do mês seguinte (reinício no dia 21).
    const inicioCiclo = new Date(agora);
    inicioCiclo.setHours(0, 0, 0, 0);
    inicioCiclo.setDate(21);
    if (agora.getDate() < 21) inicioCiclo.setMonth(inicioCiclo.getMonth() - 1);

    const [hoje, ciclo] = await Promise.all([
      serproUsage.getResumoConsumo({ userId, desde: inicioHoje }),
      serproUsage.getResumoConsumo({ userId, desde: inicioCiclo }),
    ]);
    const { resolveAmbienteTenant } = require('../nucleo/serpro/resolver-serpro-config');
    const escritorioSvc = require('../modulos/cps/escritorio-responsavel.service');
    const statusEsc = await escritorioSvc.getStatus(userId, { tenant: req.tenant });
    const ambiente = resolveAmbienteTenant(req.tenant);
    // Demo: integração sempre mock (custo R$ 0) — o card aparece como "Simulado".
    const configurado = !!statusEsc?.serpro?.demonstracao
      || !!(statusEsc?.configurado && statusEsc?.serpro?.ready);
    return res.json({
      chamadas: hoje.chamadas,
      custoEstimado: hoje.custoEstimado,
      ciclo: {
        chamadas: ciclo.chamadas,
        custoEstimado: ciclo.custoEstimado,
        inicio: inicioCiclo.toISOString(),
      },
      // Ambiente do escritório (tenant) — badge só mostra Produção/Testes se cadastro completo
      ambiente,
      configurado,
    });
  } catch (err) {
    return res.status(500).json({ error: 'Erro ao consultar consumo do dia.' });
  }
}

async function faturamentoPreviewApi(req, res) {
  const userId = req.user?.id;
  if (!userId) return res.status(401).json({ error: 'Não autenticado.' });
  const empresaId = parseInt(req.params.empresaId, 10);
  if (Number.isNaN(empresaId)) return res.status(400).json({ error: 'empresaId inválido.' });
  try {
    const competencias = Array.isArray(req.body?.competencias) ? req.body.competencias : null;
    const resultado = await nfseImport.previewApi(userId, empresaId, { competencias });
    return res.json(resultado);
  } catch (err) {
    return res.status(err.status || 500).json({ error: err.message || 'Erro ao consultar NFS-e via API.' });
  }
}

async function faturamentoImportarApi(req, res) {
  const userId = req.user?.id;
  if (!userId) return res.status(401).json({ error: 'Não autenticado.' });
  const empresaId = parseInt(req.params.empresaId, 10);
  if (Number.isNaN(empresaId)) return res.status(400).json({ error: 'empresaId inválido.' });
  try {
    const competencias = Array.isArray(req.body?.competencias) ? req.body.competencias : null;
    const resultado = await nfseImport.importarViaApi(userId, empresaId, { competencias });
    return res.json(resultado);
  } catch (err) {
    return res.status(err.status || 500).json({ error: err.message || 'Erro ao importar NFS-e via API.' });
  }
}

/**
 * Agregador do hub: resolve numa resposta o que o front busca hoje em N chamadas por
 * empresa+competência. Reusa os MESMOS services dos endpoints individuais (sem reimplementar
 * regra) e resolve em paralelo com falha isolada por bloco (allSettled) — a falha de um não
 * derruba os outros; o front cai no fetch individual daquele bloco (fallback). No load (GET sem
 * sync) o middleware serproContext mantém permitirSerpro=false → MIT/DCTFWeb saem do cache/DB,
 * sem chamada externa (igual aos endpoints separados).
 */
async function empresaHubBootstrap(req, res) {
  const userId = req.user?.id;
  if (!userId) return res.status(401).json({ error: 'Não autenticado.' });
  const empresaId = parseInt(req.params.empresaId, 10);
  if (!empresaId) return res.status(400).json({ error: 'Empresa inválida.' });
  const { ano, mes } = req.query;
  const temComp = !!(ano && mes);

  const settle = async (fn) => {
    try {
      return { ok: true, data: await fn() };
    } catch (err) {
      return { ok: false, error: err.message || 'erro' };
    }
  };
  const skip = Promise.resolve({ ok: true, data: null });

  const [empresa, certificado, apuracaoSalva, dctfwebStatus, auditoriaLp, mitLista] = await Promise.all([
    settle(() => empresasService.buscarPorId(empresaId, userId)),
    settle(() => certificadoService.getStatus(empresaId, userId)),
    temComp ? settle(() => apuracaoLpService.buscarSalva(userId, empresaId, ano, mes)) : skip,
    temComp ? settle(() => dctfwebService.statusDctfWeb(userId, empresaId, ano, mes)) : skip,
    temComp ? settle(() => lpEntregaService.statusAuditoria(userId, empresaId, ano, mes)) : skip,
    // MIT-lista é por ANO (o front consulta ?ano=YYYY, sem mês) — casa com keyMitLista(id, ano, '').
    ano ? settle(() => apuracaoLpService.listarMitSerpro(userId, empresaId, ano, '')) : skip,
  ]);

  // apuracaoSalva: mesmo shape do endpoint /apuracao/:id/salva ({apurada:false} | {apurada:true,...}).
  const apuracaoBlock = apuracaoSalva.ok
    ? (apuracaoSalva.data ? { apurada: true, ...apuracaoSalva.data } : { apurada: false })
    : null;

  return res.json({
    empresa: empresa.ok ? empresa.data : null,
    certificado: certificado.ok ? certificado.data : null,
    apuracaoSalva: apuracaoBlock,
    dctfwebStatus: dctfwebStatus.ok ? dctfwebStatus.data : null,
    auditoriaLp: auditoriaLp.ok ? auditoriaLp.data : null,
    mitLista: mitLista.ok ? mitLista.data : null,
  });
}

module.exports = {
  gerarSituacaoFiscalDemoPdf,
  gerarPgdasDemoPdf,
  empresaHubBootstrap,
  statusConfig,
  consultarSituacao,
  faturamentoPreviewApi,
  faturamentoImportarApi,
  painelDas,
  pgdasDeclaracaoRecibo,
  pgdasPreparar,
  pgdasDeclarar,
  pgdasReceitasOpcaoObter,
  pgdasReceitasOpcaoSalvar,
  pgdasReceitasBrutasDeclaracao,
  pgdasFolhaAnteriorObter,
  pgdasFolhaAnteriorSalvar,
  pgdasFolhaHistoricoObter,
  pgdasFolhaHistoricoSalvar,
  pgdasRegimeApuracaoPainel,
  pgdasRegimeApuracaoConsulta,
  pgdasDefisPainel,
  pgdasDefisPreparar,
  pgdasDefisTransmitir,
  pgdasDefisDocumentos,
  pgdasGuiaDownload,
  pgdasPreviaPdf,
  extratoDas,
  gerarDas,
  dasCobranca,
  dasProcesso,
  emitirNfse,
  faturamentoListar,
  faturamentoUltimaCompetencia,
  faturamentoCoberturaRbt12,
  faturamentoResumoCarteira,
  faturamentoCurvas,
  faturamentoPreviewXml,
  faturamentoPreviewImport,
  faturamentoConfirmarImport,
  faturamentoImportXml,
  faturamentoManual,
  faturamentoImportacoesListar,
  faturamentoImportacaoDetalhe,
  faturamentoImportacaoArquivoXml,
  faturamentoSyncPgdas,
  faturamentoPainelAnalitico,
  faturamentoRelatorioPdf,
  faturamentoExcluir,
  faturamentoBuscarNota,
  faturamentoMarcarTributacao,
  faturamentoChavesImportadas,
  apuracaoExecutar,
  apuracaoDefinirIssAliquota,
  apuracaoRelatorioPdf,
  apuracaoBuscarSalva,
  apuracaoMitJson,
  apuracaoMitLista,
  apuracaoMitConsulta,
  apuracaoTransmitirMit,
  apuracaoSincronizarMit,
  apuracaoTransmitirDctfweb,
  apuracaoDctfwebStatus,
  apuracaoGerarGuiaDctfweb,
  apuracaoDownloadDctfweb,
  apuracaoAuditoriaStatus,
  apuracaoDownloadAuditoria,
  apuracaoUploadDoc,
  apuracaoDispensarEsocial,
  apuracaoDispensarParcelamento,
  apuracaoFechar,
  pgdasAuditoriaStatus,
  pgdasDownloadAuditoria,
  pgdasUploadDoc,
  pgdasSincronizar,
  pgdasSincronizarTodos,
  pgdasDispensarEsocial,
  pgdasDispensarDasSemFaturamento,
  pgdasDispensarParcelamento,
  meiAuditoriaStatus,
  meiGerarGuia,
  meiDownloadAuditoria,
  meiUploadDoc,
  meiEmitirCcmei,
  meiConsultarDasn,
  meiTransmitirDasn,
  efdContribuicoesGerar,
  obrigacoesMesListar,
  obrigacoesMesAtualizar,
  carteiraAnoListar,
  carteiraEnriquecer,
  dashboardAgenda,
  caixaPostalResumo,
  caixaPostalMensagens,
  caixaPostalDetalhe,
  caixaPostalConfirmarLeitura,
  serproConsumoHoje,
};
