const { aplicarImpedimentos } = require('../auditoria/impedimento');
/**
 * Uploads de auditoria LP — comprovantes MIT, EFD, ISS, e-Social/DCTF Web.
 * Arquivos em storage/lp/{empresaId}/{AAAAMM}/ + empresa_obrigacao_entrega.
 */
const fs = require('fs');
const path = require('path');
const { pool } = require('../../config/database');
const empresasService = require('../../services/empresas.service');
const { isLucroPresumido } = require('../../utils/regimeTributario');
const auditoria = require('../auditoria'); // roteador/validadores por tipo
const empresaParcelamentoService = require('../../services/empresa-parcelamento.service');
const { nomeArquivoUploadLp, nomeArquivoDownloadLp } = require('../../utils/nomeArquivoFiscal');
const { pastaDoAmbiente } = require('../../nucleo/ambiente/compartimento-simulado');
const {
  pathRelativoEntrega,
  resolverArquivoEntrega,
} = require('../../utils/storage-paths');

const TIPOS_DOC = {
  mit: { label: 'MIT', arquivoKey: 'recibo', nomePadrao: 'mit-recibo' },
  dctfweb: { label: 'DCTFWeb', arquivoKey: 'recibo', nomePadrao: 'dctfweb-recibo' },
  efd: { label: 'EFD', arquivoKey: 'recibo', nomePadrao: 'efd-recibo' },
  iss: { label: 'ISS', arquivoKey: 'guia', nomePadrao: 'iss-guia' },
  esocial: { label: 'e-Social', arquivoKey: 'comprovante', nomePadrao: 'esocial-comprovante' },
};

const TIPOS_ORDEM_BASE = ['mit', 'dctfweb', 'efd', 'iss', 'esocial'];
const EXT_PERMITIDAS = new Set(['.pdf', '.png', '.jpg', '.jpeg', '.xml', '.txt']);

function storageRoot() {
  return pastaDoAmbiente(process.env.LP_STORAGE_DIR || path.join(__dirname, '..', '..', 'storage', 'lp'));
}

function competenciaParam(ano, mes) {
  const y = Number(ano);
  const m = Number(mes);
  if (!y || m < 1 || m > 12) return null;
  return `${y}${String(m).padStart(2, '0')}`;
}

function competenciaProlabore(comp) {
  return `${comp.slice(0, 4)}-${comp.slice(4, 6)}`;
}

function empresaDir(empresaId, competencia) {
  return path.join(storageRoot(), String(empresaId), String(competencia));
}

function extensaoSegura(filename) {
  const ext = path.extname(String(filename || '')).toLowerCase();
  return EXT_PERMITIDAS.has(ext) ? ext : '.pdf';
}

/** Resolve path físico do comprovante salvo (absoluto legado ou relativo ao storage LP). */
function resolverArquivoFisico(empresaId, competencia, arquivos) {
  return resolverArquivoEntrega(storageRoot(), empresaId, competencia, arquivos);
}

/** Converte path absoluto/legado para relativo `{empresaId}/{competencia}/{basename}`. */
function pathParaGravar(empresaId, competencia, gravado) {
  if (!gravado) return null;
  return pathRelativoEntrega(empresaId, competencia, path.basename(String(gravado)));
}

function dadosPdfSemMovimento(filePath) {
  if (path.extname(String(filePath || '')).toLowerCase() !== '.json') return null;
  try {
    const raw = JSON.parse(fs.readFileSync(filePath, 'utf8'));
    const sem = raw.semMovimento === true || raw.origem === 'mit_sem_movimento_automatico';
    if (!sem) return null;
    return {
      protocolo: raw.protocoloEncerramento || raw.protocoloMit || null,
      transmitidoEm: raw.transmitidoEm || raw.sincronizadoEm || null,
    };
  } catch {
    return null;
  }
}

async function trocarReciboPorPdf(userId, empresaId, competencia, tipo, pdfPath) {
  const r = await pool.query(
    `SELECT arquivos FROM empresa_obrigacao_entrega
     WHERE empresa_id = $1 AND competencia = $2 AND tipo = $3`,
    [empresaId, competencia, tipo]
  );
  if (!r.rows[0]) return;
  const prev = r.rows[0].arquivos || {};
  const recibo = pathParaGravar(empresaId, competencia, pdfPath);
  const arquivos = {
    ...prev,
    recibo,
    principal: recibo,
    nomeOriginal: path.basename(pdfPath),
  };
  if (prev.recibo && String(prev.recibo).toLowerCase().endsWith('.json')) {
    arquivos.json = prev.recibo;
  }
  await pool.query(
    `UPDATE empresa_obrigacao_entrega
     SET arquivos = $4::jsonb, user_id = $5, atualizado_em = NOW()
     WHERE empresa_id = $1 AND competencia = $2 AND tipo = $3`,
    [empresaId, competencia, tipo, JSON.stringify(arquivos), userId]
  );
}

function contentTypeArquivo(filePath) {
  const ext = path.extname(String(filePath || '')).toLowerCase();
  if (ext === '.pdf') return 'application/pdf';
  if (ext === '.json') return 'application/json';
  if (ext === '.xml') return 'application/xml';
  if (ext === '.txt') return 'text/plain';
  if (ext === '.png') return 'image/png';
  if (ext === '.jpg' || ext === '.jpeg') return 'image/jpeg';
  return 'application/octet-stream';
}

async function esocialAplica(empresaId, competencia) {
  const compPl = competenciaProlabore(competencia);
  const r = await pool.query(
    `SELECT 1 FROM empresa_prolabore_mensal
     WHERE empresa_id = $1 AND competencia = $2 AND COALESCE(valor, 0) > 0
     LIMIT 1`,
    [empresaId, compPl]
  );
  if (r.rows.length) return true;
  const fechamento = await pool.query(
    `SELECT 1 FROM esocial_eventos
     WHERE empresa_id = $1
       AND competencia = $2
       AND tipo_evento = 'S-1299'
       AND status = 'sucesso_201'
       AND NULLIF(nr_recibo, '') IS NOT NULL
     LIMIT 1`,
    [empresaId, compPl]
  );
  if (fechamento.rows.length) return true;
  const s = await pool.query(
    `SELECT 1 FROM empresa_socios
     WHERE empresa_id = $1 AND ativo_esocial = true AND COALESCE(pro_labore_mensal, 0) > 0
     LIMIT 1`,
    [empresaId]
  );
  return s.rows.length > 0;
}

function issAplicaFromApuracao(row) {
  if (!row) return false;
  const receita = Number(row.receita_mes) || 0;
  if (receita <= 0) return false;
  const iss = row.resultado?.impostos?.iss;
  return !!(iss?.devidoNoMes && Number(iss?.valor) > 0);
}

async function issAplica(empresaId, competencia) {
  const r = await pool.query(
    `SELECT receita_mes, resultado FROM empresa_apuracao_lp
     WHERE empresa_id = $1 AND competencia = $2`,
    [empresaId, competencia]
  );
  return issAplicaFromApuracao(r.rows[0]);
}

function dctfwebAplicaFromApuracao(apuracao) {
  if (!apuracao?.transmitido_em) return false;
  return !inferirSemMovimentoApuracao(apuracao);
}

function esocialAplicaFromContext(empresaId, competencia, ctx) {
  const compPl = competenciaProlabore(competencia);
  const proMes = ctx?.prolaborePorEmpresa?.get(empresaId);
  if (proMes?.has(compPl)) return true;
  if (ctx?.esocialReciboPorEmpresa?.get(empresaId)?.has(compPl)) return true;
  return !!ctx?.sociosComProlabore?.has(empresaId);
}

/**
 * Recibo do pró-labore aceito no e-Social (código 201).
 * Espelho de sn-entrega.esocialProlaboreRecibo — sem isso a Auditoria LP
 * exige upload manual mesmo com S-1200/S-1299 já transmitido.
 */
async function esocialProlaboreRecibo(empresaId, competencia) {
  const compEsocial = competenciaProlabore(competencia);
  const r = await pool.query(
    `SELECT tipo_evento, nr_recibo, consultado_em, enviado_em
       FROM esocial_eventos
      WHERE empresa_id = $1
        AND competencia = $2
        AND status = 'sucesso_201'
        AND nr_recibo IS NOT NULL AND nr_recibo <> ''
        AND tipo_evento IN ('S-1200', 'S-1200+S-1210', 'S-1299')
      ORDER BY CASE tipo_evento
                 WHEN 'S-1200' THEN 1
                 WHEN 'S-1200+S-1210' THEN 1
                 WHEN 'S-1299' THEN 2
                 ELSE 3
               END,
               id DESC`,
    [empresaId, compEsocial]
  );
  const row = r.rows[0];
  if (!row) return null;
  return {
    recibo: row.nr_recibo,
    tipoEvento: row.tipo_evento,
    em: row.consultado_em || row.enviado_em || null,
    fechamento: r.rows.some((item) => item.tipo_evento === 'S-1299'),
  };
}

/** Recibo e-Social do pró-labore vindo do contexto batch (carteira), sem novo hit no banco. */
function esocialReciboFromContext(empresaId, competencia, ctx) {
  const compPl = competenciaProlabore(competencia);
  const porComp = ctx?.esocialReciboPorEmpresa?.get(empresaId);
  return porComp?.get(compPl) || null;
}

async function issValorEsperadoApuracao(empresaId, competencia) {
  const r = await pool.query(
    `SELECT receita_mes, resultado FROM empresa_apuracao_lp
     WHERE empresa_id = $1 AND competencia = $2`,
    [empresaId, competencia]
  );
  const row = r.rows[0];
  const receita = Number(row?.receita_mes) || Number(row?.resultado?.receita?.mes) || 0;
  const issNotas = Number(row?.resultado?.receita?.issMes) || 0;
  // Guia ISS = valor das NFS-e na prefeitura; se não houver, 2% da receita
  if (issNotas > 0) return Math.round(issNotas * 100) / 100;
  const iss = row?.resultado?.impostos?.iss;
  if (iss?.valor != null) return Number(iss.valor) || 0;
  if (receita <= 0) return 0;
  return Math.round(receita * 0.02 * 100) / 100;
}

async function impostosEsperadosApuracao(empresaId, competencia) {
  const r = await pool.query(
    `SELECT receita_mes, resultado FROM empresa_apuracao_lp
     WHERE empresa_id = $1 AND competencia = $2`,
    [empresaId, competencia]
  );
  const row = r.rows[0];
  if (!row?.resultado?.impostos) return null;
  return row.resultado.impostos;
}

function competenciaLabel(comp) {
  if (!comp || String(comp).length !== 6) return comp;
  return `${comp.slice(4, 6)}/${comp.slice(0, 4)}`;
}

function hintParcelamentoItem(item, competencia) {
  if (item.vigente) {
    return 'Guia do parcelamento (DAS, REFIS, PERT, etc.) — envie no mês impresso como Período de Apuração na guia, não no mês fiscal que está sendo fechado. CNPJ e competência são conferidos no arquivo.';
  }
  const ini = empresaParcelamentoService.formatBrDate(item.data_inicio);
  return `Parcelamento cadastrado — vigência a partir de ${ini}. Guia não exigida em ${competenciaLabel(competencia)}.`;
}

function tiposAplicaveis(esocialOk, issOk, dctfOk, parcItens = []) {
  const tipos = ['mit'];
  if (dctfOk) tipos.push('dctfweb');
  tipos.push('efd');
  if (issOk) tipos.push('iss');
  if (esocialOk) tipos.push('esocial');
  for (const item of parcItens) {
    tipos.push(empresaParcelamentoService.tipoEntregaParcelamento(item.id));
  }
  return tipos;
}

function cfgParcelamentoDoc(parcItem) {
  return {
    label: empresaParcelamentoService.labelParcelamento({
      tipo: parcItem.tipo,
      descricao: parcItem.descricao,
    }),
    arquivoKey: 'comprovante',
    nomePadrao: `parcelamento-guia-${parcItem.id}`,
  };
}

function resolverEntregaParcelamento(entregas, parcItem, idx) {
  const tipo = empresaParcelamentoService.tipoEntregaParcelamento(parcItem.id);
  if (entregas.get(tipo)) return { reg: entregas.get(tipo), tipo };
  if (idx === 0 && entregas.get('parcelamento')) return { reg: entregas.get('parcelamento'), tipo: 'parcelamento' };
  return { reg: null, tipo };
}

/** Arquivos antigos (pré-auditoria estrita) — mesma regra do frontend ApuracaoAuditoriaCard. */
function precisaReenvioAuditoria(tipo, arquivos, reg) {
  if (!reg?.feito || !['mit', 'efd', 'iss'].includes(tipo)) return false;
  const val = arquivos?.validacao || {};
  const metodo = val.metodo || '';
  if (
    metodo === 'transmissao_serpro'
    || metodo === 'sincronizacao_serpro'
    || metodo === 'transmissao_serpro_dctfweb'
    || metodo === 'transmissao_automatica_mit'
  ) {
    return false;
  }
  return val.extraido?.debitosConferidos !== true;
}

function montarDocumentoLp({
  tipo,
  cfg,
  aplica,
  reg,
  arquivos,
  empresa,
  empresaId,
  competencia,
  extras = {},
}) {
  const arquivoFisico = resolverArquivoFisico(empresaId, competencia, arquivos);
  const temArquivo = !!arquivoFisico;
  const validado = auditoria.entregaValidada(arquivos);
  const downloadDisponivel = !!(temArquivo && arquivoFisico && validado);
  const precisaSincronizar = tipo === 'mit' && aplica && !downloadDisponivel;
  const precisaReenvio = precisaReenvioAuditoria(tipo, arquivos, reg);
  const ok = aplica
    && !!reg?.feito
    && temArquivo
    && validado
    && !precisaReenvio
    && !precisaSincronizar;
  return {
    tipo,
    label: cfg.label,
    aplica,
    ok,
    feito: !!reg?.feito,
    validado,
    feitoEm: reg?.feito_em || null,
    arquivo: arquivoFisico || arquivos.recibo || arquivos.guia || arquivos.comprovante || arquivos.principal || null,
    nomeOriginal: arquivos.nomeOriginal || (arquivoFisico ? path.basename(arquivoFisico) : null),
    nomeDownload: arquivoFisico
      ? nomeArquivoDownloadLp(
        tipo.startsWith('parc_') ? 'parcelamento' : tipo,
        empresa,
        competencia,
        path.extname(arquivoFisico).slice(1) || 'pdf'
      )
      : null,
    observacao: reg?.observacao || null,
    validacao: arquivos.validacao || null,
    guiaAcumulada: arquivos.guia ? null : (arquivos.guiaAcumulada || null),
    downloadDisponivel,
    precisaSincronizar,
    ...extras,
  };
}

async function buscarEntregas(empresaId, competencia) {
  const r = await pool.query(
    `SELECT tipo, feito, feito_em, protocolo, observacao, arquivos
     FROM empresa_obrigacao_entrega
     WHERE empresa_id = $1 AND competencia = $2`,
    [empresaId, competencia]
  );
  const map = new Map();
  for (const row of r.rows) map.set(row.tipo, row);
  return map;
}

async function buscarApuracao(empresaId, competencia) {
  const r = await pool.query(
    `SELECT transmitido_em, protocolo_mit, fechado_em, manifesto_entrega,
            dctf_transmitido_em, dctf_numero_recibo, mit_json, receita_mes
     FROM empresa_apuracao_lp
     WHERE empresa_id = $1 AND competencia = $2`,
    [empresaId, competencia]
  );
  return r.rows[0] || null;
}

function mitTemDebitos(mit) {
  if (!mit || !mit.Debitos) return false;
  try {
    const debitos = mit.Debitos;
    for (const chave in debitos) {
      if (debitos[chave]?.ListaDebitos) {
        for (const debito of debitos[chave].ListaDebitos) {
          if (Number(debito.ValorDebito) > 0) return true;
        }
      }
    }
  } catch (e) {
    // Se erro ao vasculhar, assume como false
  }
  return false;
}

function inferirSemMovimentoApuracao(apuracao) {
  if (!apuracao) return true;
  const mit = apuracao.mit_json || {};
  if (mit.SemMovimento === true || mit.dadosIniciais?.semMovimento === true) return true;
  if (mit.SemMovimento === false) return false;
  // Confere débitos no MIT (trimestral pode ter receita_mes=0 mas débito trimestral).
  return !mitTemDebitos(mit) && Number(apuracao.receita_mes) <= 0;
}

async function dctfwebAplica(empresaId, competencia, apuracao) {
  const row = apuracao || (await buscarApuracao(empresaId, competencia));
  if (!row?.transmitido_em) return false;
  return !inferirSemMovimentoApuracao(row);
}

async function dctfwebAplica(empresaId, competencia, apuracao) {
  const row = apuracao || (await buscarApuracao(empresaId, competencia));
  return dctfwebAplicaFromApuracao(row);
}

/** Monta status da auditoria LP (mesma regra da aba Auditoria) sem I/O extra. */
function montarStatusAuditoriaLp({
  empresaId,
  competencia,
  empresa,
  entregas,
  apuracao,
  esocialOk,
  esocialTransmitido = null,
  issOk,
  dctfOk,
  parcEstado,
}) {
  const entMap = entregas instanceof Map ? entregas : new Map();
  const aplicaveis = tiposAplicaveis(esocialOk, issOk, dctfOk, parcEstado.itensVigentes);

  const documentosBase = TIPOS_ORDEM_BASE.map((tipo) => {
    const cfg = TIPOS_DOC[tipo];
    const aplica = aplicaveis.includes(tipo);
    const reg = entMap.get(tipo);
    const arquivos = reg?.arquivos || {};
    const issIsento = tipo === 'iss' && !issOk && arquivos.isento;
    const esocialSemProlabore = tipo === 'esocial' && !!arquivos.isento;
    // O recibo oficial sempre prevalece sobre a antiga baixa manual "sem pró-labore".
    const esocialAuto = tipo === 'esocial'
      && aplica
      && !!esocialTransmitido?.recibo;
    const doc = montarDocumentoLp({
      tipo,
      cfg,
      aplica,
      reg,
      arquivos,
      empresa,
      empresaId,
      competencia,
    });
    if (esocialAuto) {
      const descricaoEsocial = esocialTransmitido.tipoEvento === 'S-1299'
        ? 'Fechamento sem movimento transmitido no e-Social'
        : 'Pró-labore transmitido no e-Social';
      return {
        ...doc,
        ok: true,
        feito: true,
        validado: true,
        feitoEm: reg?.feito_em || esocialTransmitido?.em || null,
        observacao: `${descricaoEsocial} · recibo ${esocialTransmitido.recibo}`,
        validacao: {
          valido: true,
          metodo: 'recibo_esocial',
          extraido: {
            tipoEvento: esocialTransmitido.tipoEvento || null,
            recibo: esocialTransmitido.recibo,
          },
        },
        dispensado: false,
        esocialAuto: true,
        esocialRecibo: esocialTransmitido.recibo,
        esocialTipoEvento: esocialTransmitido.tipoEvento || null,
      };
    }
    if (issIsento || esocialSemProlabore) {
      return { ...doc, ok: true, feito: true, validado: true, dispensado: !!esocialSemProlabore };
    }
    return doc;
  });

  const documentosParc = parcEstado.itens.map((item, idx) => {
    const cfg = cfgParcelamentoDoc(item);
    const tipoEntrega = empresaParcelamentoService.tipoEntregaParcelamento(item.id);
    const { reg } = resolverEntregaParcelamento(entMap, item, idx);
    const arquivos = reg?.arquivos || {};
    const doc = montarDocumentoLp({
      tipo: tipoEntrega,
      cfg,
      aplica: !!item.vigente,
      reg,
      arquivos,
      empresa,
      empresaId,
      competencia,
      extras: {
        parcelamentoId: item.id,
        parcelamentoTipo: item.tipo,
        vigente: !!item.vigente,
        foraVigencia: !item.vigente,
        dataInicio: item.data_inicio,
        hint: hintParcelamentoItem(item, competencia),
        valorEsperado: item.valor_parcela,
      },
    });
    if (!item.vigente) {
      return { ...doc, ok: true, aplica: false, validado: true };
    }
    return doc;
  });

  const documentosInfo = !parcEstado.temCadastro
    ? [{
      tipo: 'parcelamento_info',
      label: 'Parcelamento',
      aplica: false,
      semCadastro: true,
      ok: true,
      feito: false,
      validado: false,
      hint: 'Não existe parcelamento cadastrado nesta empresa. Use “Cadastrar parcelamento” logo abaixo se houver débito parcelado.',
    }]
    : [];

  const issDoc = documentosBase.find((d) => d.tipo === 'iss');
  if (issDoc) issDoc.valorEsperado = apuracao?.resultado?.receita?.issMes > 0
    ? Number(apuracao.resultado.receita.issMes) : (apuracao?.resultado?.impostos?.iss?.valor ?? null);
  const documentos = aplicarImpedimentos([...documentosBase, ...documentosParc, ...documentosInfo], entMap, 'lp');
  const docEsocial = documentos.find((d) => d.tipo === 'esocial');
  if (docEsocial && esocialTransmitido?.fechamento) docEsocial.esocialFechamento = true;
  const pendentes = documentos.filter((d) => d.aplica && !d.ok).map((d) => d.label);
  const podeFechar = pendentes.length === 0 && aplicaveis.length > 0;

  return {
    empresaId,
    competencia,
    empresa: { razaoSocial: empresa?.razao_social, cnpj: empresa?.cnpj, regime: empresa?.regime_tributario },
    mitTransmitido: !!apuracao?.transmitido_em,
    mitTransmitidoEm: apuracao?.transmitido_em || null,
    dctfTransmitido: !!apuracao?.dctf_transmitido_em,
    dctfTransmitidoEm: apuracao?.dctf_transmitido_em || null,
    dctfNumeroRecibo: apuracao?.dctf_numero_recibo || null,
    dctfPendente: !!apuracao?.transmitido_em && dctfOk && !apuracao?.dctf_transmitido_em,
    fechado: !!apuracao?.fechado_em,
    fechadoEm: apuracao?.fechado_em || null,
    esocialAplica: esocialOk,
    issAplica: issOk,
    parcelamentoAplica: parcEstado.aplica,
    parcelamentoCadastrado: parcEstado.temCadastro,
    parcelamentosAtivos: parcEstado.itens,
    documentos,
    pendentes,
    podeFechar,
    manifesto: apuracao?.manifesto_entrega || null,
  };
}

/** Contexto batch p/ carteira LP (prolabore, sócios, parcelamentos). */
async function carregarContextoCarteiraLp(empresaIds, ano) {
  if (!empresaIds?.length) {
    return {
      prolaborePorEmpresa: new Map(),
      sociosComProlabore: new Set(),
      parcelamentosPorEmpresa: new Map(),
      esocialReciboPorEmpresa: new Map(),
    };
  }
  const compPlPrefix = `${Number(ano)}-`;
  const [prolaboreRes, sociosRes, parcRes, esocialRes] = await Promise.all([
    pool.query(
      `SELECT empresa_id, competencia FROM empresa_prolabore_mensal
       WHERE empresa_id = ANY($1::int[]) AND competencia LIKE $2 AND COALESCE(valor, 0) > 0`,
      [empresaIds, `${compPlPrefix}%`]
    ),
    pool.query(
      `SELECT DISTINCT empresa_id FROM empresa_socios
       WHERE empresa_id = ANY($1::int[]) AND ativo_esocial = true AND COALESCE(pro_labore_mensal, 0) > 0`,
      [empresaIds]
    ),
    pool.query(
      `SELECT * FROM empresa_parcelamento
       WHERE empresa_id = ANY($1::int[]) AND ativo = true
       ORDER BY empresa_id, ordem ASC, id ASC`,
      [empresaIds]
    ),
    // Recibo do pró-labore aceito no e-Social — espelha esocialProlaboreRecibo em lote.
    // Sem isso o item "e-Social" da carteira nunca fica ok e a bolinha do mês não fecha,
    // mesmo com o painel de Auditoria mostrando FEITO (que consulta o banco direto).
    pool.query(
      `SELECT DISTINCT ON (empresa_id, competencia)
              empresa_id, competencia, tipo_evento, nr_recibo, consultado_em, enviado_em
         FROM esocial_eventos
        WHERE empresa_id = ANY($1::int[])
          AND competencia LIKE $2
          AND status = 'sucesso_201'
          AND nr_recibo IS NOT NULL AND nr_recibo <> ''
          AND tipo_evento IN ('S-1200', 'S-1200+S-1210', 'S-1299')
        ORDER BY empresa_id, competencia,
                 CASE tipo_evento
                   WHEN 'S-1200' THEN 1
                   WHEN 'S-1200+S-1210' THEN 1
                   WHEN 'S-1299' THEN 2
                   ELSE 3
                 END,
                 id DESC`,
      [empresaIds, `${compPlPrefix}%`]
    ),
  ]);

  const prolaborePorEmpresa = new Map();
  for (const row of prolaboreRes.rows) {
    if (!prolaborePorEmpresa.has(row.empresa_id)) {
      prolaborePorEmpresa.set(row.empresa_id, new Set());
    }
    prolaborePorEmpresa.get(row.empresa_id).add(row.competencia);
  }

  const sociosComProlabore = new Set(sociosRes.rows.map((r) => r.empresa_id));

  const parcelamentosPorEmpresa = new Map();
  for (const row of parcRes.rows) {
    if (!parcelamentosPorEmpresa.has(row.empresa_id)) {
      parcelamentosPorEmpresa.set(row.empresa_id, []);
    }
    parcelamentosPorEmpresa.get(row.empresa_id).push(row);
  }

  const esocialReciboPorEmpresa = new Map();
  for (const row of esocialRes.rows) {
    if (!esocialReciboPorEmpresa.has(row.empresa_id)) {
      esocialReciboPorEmpresa.set(row.empresa_id, new Map());
    }
    // competencia é CHAR(n) no banco — pode vir com padding; a chave do mapa é 'AAAA-MM'.
    esocialReciboPorEmpresa.get(row.empresa_id).set(String(row.competencia).trim(), {
      recibo: row.nr_recibo,
      tipoEvento: row.tipo_evento,
      em: row.consultado_em || row.enviado_em || null,
      fechamento: row.tipo_evento === 'S-1299',
    });
  }

  return {
    prolaborePorEmpresa,
    sociosComProlabore,
    parcelamentosPorEmpresa,
    esocialReciboPorEmpresa,
  };
}

function parcEstadoFromRows(parcRows, competencia) {
  const rows = parcRows || [];
  const temCadastro = rows.some((r) => r.ativo);
  const itens = rows.map((row) => ({
    id: row.id,
    tipo: row.tipo,
    descricao: row.descricao,
    valor_parcela: row.valor_parcela,
    data_inicio: row.data_inicio,
    data_fim: row.data_fim,
    ativo: row.ativo,
    ordem: row.ordem,
    vigente: empresaParcelamentoService.vigenteNaCompetencia(row, competencia),
  }));
  const itensVigentes = itens.filter((i) => i.vigente);
  return {
    temCadastro,
    aplica: itensVigentes.length > 0,
    itens,
    itensVigentes,
  };
}

function statusAuditoriaLpFromCache({
  empresaId,
  competencia,
  empresa,
  entregas,
  apuracao,
  ctx,
}) {
  const esocialOk = esocialAplicaFromContext(empresaId, competencia, ctx);
  const esocialTransmitido = esocialReciboFromContext(empresaId, competencia, ctx);
  const issOk = issAplicaFromApuracao(apuracao);
  const dctfOk = dctfwebAplicaFromApuracao(apuracao);
  const parcRows = ctx?.parcelamentosPorEmpresa?.get(empresaId) || [];
  const parcEstado = parcEstadoFromRows(parcRows, competencia);
  return montarStatusAuditoriaLp({
    empresaId,
    competencia,
    empresa,
    entregas,
    apuracao,
    esocialOk,
    esocialTransmitido,
    issOk,
    dctfOk,
    parcEstado,
  });
}

async function statusAuditoria(userId, empresaId, ano, mes) {
  const empresa = await empresasService.buscarPorId(empresaId, userId);
  if (!empresa) return null;

  const competencia = competenciaParam(ano, mes);
  if (!competencia) {
    const err = new Error('Competência inválida.');
    err.status = 400;
    throw err;
  }

  const [entregas, apuracao, esocialOk, esocialTransmitido, issOk, dctfOk, parcEstado] = await Promise.all([
    buscarEntregas(empresaId, competencia),
    buscarApuracao(empresaId, competencia),
    esocialAplica(empresaId, competencia),
    esocialProlaboreRecibo(empresaId, competencia),
    issAplica(empresaId, competencia),
    dctfwebAplica(empresaId, competencia),
    empresaParcelamentoService.estadoParcelamento(empresaId, competencia),
  ]);

  return montarStatusAuditoriaLp({
    empresaId,
    competencia,
    empresa,
    entregas,
    apuracao,
    esocialOk,
    esocialTransmitido,
    issOk,
    dctfOk,
    parcEstado,
  });
}

async function uploadDocumento(userId, empresaId, { ano, mes, tipo, filename, contentBase64 }) {
  const empresa = await empresasService.buscarPorId(empresaId, userId);
  if (!empresa) return null;

  const tipoNorm = String(tipo || '').toLowerCase().trim();
  const parcId = empresaParcelamentoService.parseTipoParcelamento(tipoNorm);
  const cfg = TIPOS_DOC[tipoNorm] || (parcId ? { arquivoKey: 'comprovante', nomePadrao: 'parcelamento-guia' } : null);
  if (!cfg) {
    const err = new Error('Tipo de documento inválido.');
    err.status = 400;
    throw err;
  }

  const competencia = competenciaParam(ano, mes);
  if (!competencia) {
    const err = new Error('Competência inválida.');
    err.status = 400;
    throw err;
  }

  const [esocialOk, issOk, dctfOk, parcEstado] = await Promise.all([
    esocialAplica(empresaId, competencia),
    issAplica(empresaId, competencia),
    dctfwebAplica(empresaId, competencia),
    empresaParcelamentoService.estadoParcelamento(empresaId, competencia),
  ]);

  if (tipoNorm === 'iss' && !issOk) {
    const err = new Error('ISS não se aplica nesta competência — sem faturamento no mês.');
    err.status = 400;
    throw err;
  }

  if (tipoNorm === 'parcelamento') {
    const err = new Error('Cadastre o parcelamento aqui na Auditoria (item Parcelamento) e envie a guia no item correspondente.');
    err.status = 400;
    throw err;
  }

  const aplicaveis = tiposAplicaveis(esocialOk, issOk, dctfOk, parcEstado.itensVigentes);
  if (!aplicaveis.includes(tipoNorm)) {
    const err = new Error('Este documento não se aplica a esta competência.');
    err.status = 400;
    throw err;
  }

  const b64 = String(contentBase64 || '').replace(/^data:[^;]+;base64,/, '');
  if (!b64) {
    const err = new Error('Arquivo vazio.');
    err.status = 400;
    throw err;
  }

  const buf = Buffer.from(b64, 'base64');
  if (buf.length > 15 * 1024 * 1024) {
    const err = new Error('Arquivo muito grande (máx. 15 MB).');
    err.status = 400;
    throw err;
  }

  let parcItem = null;
  if (parcId) {
    parcItem = parcEstado.itensVigentes.find((p) => p.id === parcId)
      || parcEstado.itens.find((p) => p.id === parcId)
      || await empresaParcelamentoService.buscarPorId(empresaId, parcId);
    if (parcItem && parcItem.vigente == null) {
      parcItem = {
        ...parcItem,
        vigente: empresaParcelamentoService.vigenteNaCompetencia(parcItem, competencia),
      };
    }
    if (!parcItem?.ativo || !parcItem?.vigente) {
      const err = new Error(
        parcItem && !parcItem.vigente
          ? 'Parcelamento não vigente nesta competência — confira a data de início em “Editar parcelamentos” ou troque o mês.'
          : 'Parcelamento não cadastrado ou inativo nesta competência.'
      );
      err.status = 400;
      throw err;
    }
  }

  const impostosEsperados = ['mit', 'efd', 'iss'].includes(tipoNorm)
    ? await impostosEsperadosApuracao(empresaId, competencia)
    : null;

  if (['mit', 'efd'].includes(tipoNorm) && !impostosEsperados) {
    const err = new Error('Apuração do mês não encontrada — execute Apurar antes de enviar o comprovante.');
    err.status = 400;
    throw err;
  }

  // upload manual LP passa pelo roteador/validador por tipo (delega à lógica provada).
  const validacao = await auditoria.validar({
    buf,
    filename,
    tipoEsperado: parcId ? 'parcelamento' : tipoNorm,
    empresa: { cnpj: empresa.cnpj },
    competencia,
    esperado: {
      valorIss: tipoNorm === 'iss'
        ? await issValorEsperadoApuracao(empresaId, competencia)
        : null,
      impostos: impostosEsperados,
      valorParcela: parcItem?.valor_parcela ?? null,
    },
  });

  if (!validacao.valido) {
    const err = new Error(validacao.erros.join(' '));
    err.status = 400;
    err.validacao = validacao;
    throw err;
  }

  const ext = extensaoSegura(filename);
  const tipoSalvar = parcId ? empresaParcelamentoService.tipoEntregaParcelamento(parcId) : tipoNorm;
  const nomeSalvo = parcId
    ? `parcelamento-guia-${parcId}-${competencia}${ext}`
    : nomeArquivoUploadLp(tipoNorm, empresa, competencia, ext.replace(/^\./, ''));
  const dir = empresaDir(empresaId, competencia);
  fs.mkdirSync(dir, { recursive: true });
  const fullPath = path.join(dir, nomeSalvo);
  fs.writeFileSync(fullPath, buf);
  const pathGravado = pathRelativoEntrega(empresaId, competencia, nomeSalvo);

  const obsPartes = parcId
    ? [`Guia ${empresaParcelamentoService.labelParcelamento({ tipo: parcItem.tipo, descricao: parcItem.descricao })} validada`]
    : [`Comprovante ${TIPOS_DOC[tipoNorm]?.label || tipoNorm} validado`];
  if (validacao.extraido?.protocolo) {
    obsPartes.push(`protocolo ${validacao.extraido.protocolo}`);
  }
  if (validacao.avisos?.length) {
    obsPartes.push(validacao.avisos.join('; '));
  }

  const arquivos = {
    [cfg.arquivoKey]: pathGravado,
    principal: pathGravado,
    nomeOriginal: path.basename(filename || nomeSalvo),
    enviadoEm: new Date().toISOString(),
    mimeType: ext === '.pdf' ? 'application/pdf' : `image/${ext.slice(1)}`,
    tamanhoBytes: buf.length,
    conteudoBase64: b64,
    textoExtraido: validacao.textoExtraido || '',
    validacao,
    ...(parcId ? { parcelamentoId: parcId, parcelamentoTipo: parcItem.tipo } : {}),
  };

  await pool.query(
    `INSERT INTO empresa_obrigacao_entrega
       (empresa_id, user_id, competencia, tipo, feito, feito_em, arquivos, observacao, atualizado_em)
     VALUES ($1, $2, $3, $4, true, NOW(), $5::jsonb, $6, NOW())
     ON CONFLICT (empresa_id, competencia, tipo)
     DO UPDATE SET
       feito = true,
       feito_em = NOW(),
       arquivos = EXCLUDED.arquivos,
       observacao = EXCLUDED.observacao,
       user_id = EXCLUDED.user_id,
       atualizado_em = NOW()`,
    [
      empresaId,
      userId,
      competencia,
      tipoSalvar,
      JSON.stringify(arquivos),
      obsPartes.join(' — '),
    ]
  );

  if (isLucroPresumido(empresa.regime_tributario)) {
    await pool.query(
      `INSERT INTO empresa_apuracao_lp
         (empresa_id, user_id, competencia, receita_mes, receita_trimestre, resultado, atualizado_em)
       VALUES ($1, $2, $3, 0, 0, '{}'::jsonb, NOW())
       ON CONFLICT (empresa_id, competencia) DO NOTHING`,
      [empresaId, userId, competencia]
    );
  }

  await pool.query(
    `UPDATE empresa_apuracao_lp
     SET fechado_em = NULL, manifesto_entrega = NULL, atualizado_em = NOW()
     WHERE empresa_id = $1 AND competencia = $2 AND fechado_em IS NOT NULL`,
    [empresaId, competencia]
  );

  return statusAuditoria(userId, empresaId, ano, mes);
}

/** Sem pró-labore na competência → e-Social não exige comprovante. */
async function dispensarEsocialSemProlabore(userId, empresaId, ano, mes) {
  const empresa = await empresasService.buscarPorId(empresaId, userId);
  if (!empresa) return null;

  const competencia = competenciaParam(ano, mes);
  if (!competencia) {
    const err = new Error('Competência inválida.');
    err.status = 400;
    throw err;
  }

  const arquivos = {
    isento: true,
    semProlabore: true,
    validacao: {
      valido: true,
      erros: [],
      avisos: ['Sem pró-labore nesta competência — e-Social não exigido.'],
      metodo: 'sem_prolabore',
      validadoEm: new Date().toISOString(),
    },
  };

  await pool.query(
    `INSERT INTO empresa_obrigacao_entrega
       (empresa_id, user_id, competencia, tipo, feito, feito_em, observacao, arquivos, atualizado_em)
     VALUES ($1, $2, $3, 'esocial', true, NOW(), 'Sem pró-labore — e-Social dispensado', $4::jsonb, NOW())
     ON CONFLICT (empresa_id, competencia, tipo)
     DO UPDATE SET
       feito = true,
       feito_em = NOW(),
       observacao = 'Sem pró-labore — e-Social dispensado',
       arquivos = EXCLUDED.arquivos,
       user_id = EXCLUDED.user_id,
       atualizado_em = NOW()`,
    [empresaId, userId, competencia, JSON.stringify(arquivos)]
  );

  await pool.query(
    `UPDATE empresa_apuracao_lp
     SET fechado_em = NULL, manifesto_entrega = NULL, atualizado_em = NOW()
     WHERE empresa_id = $1 AND competencia = $2 AND fechado_em IS NOT NULL`,
    [empresaId, competencia]
  );

  return statusAuditoria(userId, empresaId, ano, mes);
}

/** Sem parcelamento ativo na competência. */
async function dispensarSemParcelamento(userId, empresaId, ano, mes) {
  const err = new Error('Parcelamento exige guia validada — cadastre no item Parcelamento da auditoria e envie o PDF.');
  err.status = 400;
  throw err;
}

async function fecharApuracao(userId, empresaId, ano, mes) {
  const st = await statusAuditoria(userId, empresaId, ano, mes);
  if (!st) return null;

  if (!st.podeFechar) {
    const err = new Error(`Pendências: ${st.pendentes.join(', ')}`);
    err.status = 400;
    throw err;
  }

  const competencia = st.competencia;
  const empresa = await empresasService.buscarPorId(empresaId, userId);

  const manifesto = {
    competencia,
    empresaId,
    cnpj: empresa.cnpj,
    razaoSocial: empresa.razao_social,
    nomeFantasia: empresa.nome_fantasia,
    fechadoEm: new Date().toISOString(),
    destinoEmailFuturo: true,
    justificativas: st.documentos.filter((d) => d.justificado).map((d) => ({
      tipo: d.tipo, label: d.label, impedimento: d.impedimento,
    })),
    anexos: st.documentos
      .filter((d) => d.aplica && d.ok && !d.justificado)
      .map((d) => ({
        tipo: d.tipo,
        label: d.label,
        path: d.arquivo,
        nome: d.nomeOriginal,
      })),
  };

  await pool.query(
    `INSERT INTO empresa_apuracao_lp
       (empresa_id, user_id, competencia, receita_mes, receita_trimestre, resultado, fechado_em, manifesto_entrega, atualizado_em)
     VALUES ($1, $2, $3, 0, 0, '{}'::jsonb, NOW(), $4::jsonb, NOW())
     ON CONFLICT (empresa_id, competencia)
     DO UPDATE SET
       fechado_em = NOW(),
       manifesto_entrega = EXCLUDED.manifesto_entrega,
       atualizado_em = NOW()`,
    [empresaId, userId, competencia, JSON.stringify(manifesto)]
  );

  return statusAuditoria(userId, empresaId, ano, mes);
}

/** Registra comprovante MIT após transmissão direta Serpro (ENCAPURACAO314). */
async function registrarMitTransmissaoSerpro(
  userId,
  empresaId,
  competencia,
  { cnpj, protocolo, semMovimento, serproResp, mitJson }
) {
  const empresa = await empresasService.buscarPorId(empresaId, userId);
  const dir = empresaDir(empresaId, competencia);
  fs.mkdirSync(dir, { recursive: true });

  const transmitidoEm = new Date().toISOString();
  const comprovante = {
    transmitidoEm,
    protocoloEncerramento: protocolo || null,
    semMovimento: !!semMovimento,
    origem: 'serpro_encapuracao314',
    competencia,
    cnpj,
    periodo: mitJson?.PeriodoApuracao || null,
    serpro: {
      mock: !!serproResp?.mock,
      status: serproResp?.status || null,
      mensagens: serproResp?.mensagens || [],
      dados: serproResp?.dadosParsed || serproResp?.mit || null,
    },
  };

  const comprovanteNome = 'mit-comprovante-serpro.json';
  const comprovantePath = path.join(dir, comprovanteNome);
  fs.writeFileSync(comprovantePath, JSON.stringify(comprovante, null, 2), 'utf8');
  const pathGravado = pathRelativoEntrega(empresaId, competencia, comprovanteNome);

  const validacao = {
    valido: true,
    erros: [],
    avisos: [
      'Comprovante da transmissão Serpro. O recibo PDF da DCTFWeb pode ser anexado depois para arquivo.',
    ],
    metodo: 'transmissao_serpro',
    validadoEm: transmitidoEm,
    extraido: {
      cnpj: String(cnpj || '').replace(/\D/g, '').slice(0, 14) || null,
      competencia,
      protocolo: protocolo || null,
      tipoDetectado: 'mit',
    },
  };

  const nomeDownload = nomeArquivoDownloadLp('mit', empresa, competencia, 'json');
  const arquivos = {
    recibo: pathGravado,
    principal: pathGravado,
    nomeOriginal: nomeDownload,
    enviadoEm: transmitidoEm,
    validacao,
    origemTransmissao: 'serpro',
  };

  const obs = protocolo
    ? `MIT transmitido via Serpro — protocolo ${protocolo}`
    : 'MIT transmitido via Serpro';

  await pool.query(
    `INSERT INTO empresa_obrigacao_entrega
       (empresa_id, user_id, competencia, tipo, feito, feito_em, protocolo, arquivos, observacao, atualizado_em)
     VALUES ($1, $2, $3, 'mit', true, NOW(), $4, $5::jsonb, $6, NOW())
     ON CONFLICT (empresa_id, competencia, tipo)
     DO UPDATE SET
       feito = true,
       feito_em = NOW(),
       protocolo = COALESCE(EXCLUDED.protocolo, empresa_obrigacao_entrega.protocolo),
       arquivos = EXCLUDED.arquivos,
       observacao = EXCLUDED.observacao,
       user_id = EXCLUDED.user_id,
       atualizado_em = NOW()`,
    [empresaId, userId, competencia, protocolo, JSON.stringify(arquivos), obs]
  );

  return { comprovantePath, validacao, protocolo };
}

/** Registra comprovante MIT obtido via consulta e-CAC (LISTAAPURACOES317 + CONSAPURACAO316). */
async function registrarMitSincronizacaoSerpro(
  userId,
  empresaId,
  competencia,
  {
    cnpj,
    idApuracao,
    protocolo,
    semMovimento,
    valorTotalApurado,
    consultaResp,
    listaResp,
  }
) {
  const empresa = await empresasService.buscarPorId(empresaId, userId);
  const dir = empresaDir(empresaId, competencia);
  fs.mkdirSync(dir, { recursive: true });

  const sincronizadoEm = new Date().toISOString();
  const comprovante = {
    sincronizadoEm,
    idApuracao: idApuracao || null,
    protocoloEncerramento: protocolo || null,
    semMovimento: !!semMovimento,
    valorTotalApurado: valorTotalApurado != null ? Number(valorTotalApurado) : null,
    origem: 'serpro_consulta_mit',
    competencia,
    cnpj,
    serpro: {
      mock: !!(consultaResp?.mock || listaResp?.mock),
      lista: listaResp ? { consultadoEm: listaResp.consultadoEm, apuracoes: listaResp.apuracoes } : null,
      consulta: consultaResp
        ? {
            consultadoEm: consultaResp.consultadoEm,
            apuracao: consultaResp.apuracao,
            dados: consultaResp.dados,
            mensagens: consultaResp.mensagens,
          }
        : null,
    },
  };

  const comprovanteNome = `mit-comprovante-serpro-${competencia}.json`;
  const comprovantePath = path.join(dir, comprovanteNome);
  fs.writeFileSync(comprovantePath, JSON.stringify(comprovante, null, 2), 'utf8');
  const pathGravado = pathRelativoEntrega(empresaId, competencia, comprovanteNome);

  const validacao = {
    valido: true,
    erros: [],
    avisos: [
      'Comprovante sincronizado do e-CAC (apuração MIT encerrada).',
    ],
    metodo: 'sincronizacao_serpro',
    validadoEm: sincronizadoEm,
    extraido: {
      cnpj: String(cnpj || '').replace(/\D/g, '').slice(0, 14) || null,
      competencia,
      protocolo: protocolo ? String(protocolo) : null,
      tipoDetectado: 'mit',
      idApuracao: idApuracao || null,
      semMovimento: !!semMovimento,
    },
  };

  const nomeDownload = nomeArquivoDownloadLp('mit', empresa, competencia, 'json');
  const arquivos = {
    recibo: pathGravado,
    principal: pathGravado,
    nomeOriginal: nomeDownload,
    enviadoEm: sincronizadoEm,
    validacao,
    origemTransmissao: 'serpro_consulta',
  };

  const obs = protocolo
    ? `MIT sincronizado do e-CAC — protocolo ${protocolo}`
    : `MIT sincronizado do e-CAC — apuração ${idApuracao || competencia}`;

  await pool.query(
    `INSERT INTO empresa_obrigacao_entrega
       (empresa_id, user_id, competencia, tipo, feito, feito_em, protocolo, arquivos, observacao, atualizado_em)
     VALUES ($1, $2, $3, 'mit', true, NOW(), $4, $5::jsonb, $6, NOW())
     ON CONFLICT (empresa_id, competencia, tipo)
     DO UPDATE SET
       feito = true,
       feito_em = NOW(),
       protocolo = COALESCE(EXCLUDED.protocolo, empresa_obrigacao_entrega.protocolo),
       arquivos = EXCLUDED.arquivos,
       observacao = EXCLUDED.observacao,
       user_id = EXCLUDED.user_id,
       atualizado_em = NOW()`,
    [empresaId, userId, competencia, protocolo ? String(protocolo) : null, JSON.stringify(arquivos), obs]
  );

  await pool.query(
    `UPDATE empresa_apuracao_lp
     SET fechado_em = NULL, manifesto_entrega = NULL, atualizado_em = NOW()
     WHERE empresa_id = $1 AND competencia = $2 AND fechado_em IS NOT NULL`,
    [empresaId, competencia]
  );

  return { comprovantePath, validacao, protocolo };
}

/** Download de comprovante da auditoria LP (MIT, EFD, ISS, e-Social, DCTFWeb). */
async function baixarDocumentoAuditoria(userId, empresaId, ano, mes, tipo) {
  const empresa = await empresasService.buscarPorId(empresaId, userId);
  if (!empresa) return null;

  const tipoNorm = String(tipo || '').toLowerCase().trim();
  const parcId = empresaParcelamentoService.parseTipoParcelamento(tipoNorm);
  const cfg = TIPOS_DOC[tipoNorm] || (parcId ? { arquivoKey: 'comprovante' } : null);
  if (!cfg) {
    const err = new Error('Tipo de documento inválido.');
    err.status = 400;
    throw err;
  }

  const competencia = competenciaParam(ano, mes);
  if (!competencia) {
    const err = new Error('Competência inválida.');
    err.status = 400;
    throw err;
  }

  const entregas = await buscarEntregas(empresaId, competencia);
  const reg = entregas.get(tipoNorm) || (parcId ? entregas.get('parcelamento') : null);
  const arquivos = reg?.arquivos || {};
  const fullPath = resolverArquivoFisico(empresaId, competencia, arquivos);

  if (!fullPath || !fs.existsSync(fullPath)) {
    const err = new Error('Arquivo não encontrado — sincronize ou envie o comprovante primeiro.');
    err.status = 404;
    throw err;
  }

  const semFaturamento = (tipoNorm === 'mit' || tipoNorm === 'dctfweb')
    ? dadosPdfSemMovimento(fullPath)
    : null;
  if (semFaturamento) {
    const dctfwebService = require('./dctfweb.service');
    const pdfPath = await dctfwebService.garantirPdfTransmissaoSemMovimento(
      empresa,
      empresaId,
      competencia,
      semFaturamento,
    );
    await trocarReciboPorPdf(userId, empresaId, competencia, tipoNorm, pdfPath);
    return {
      fullPath: pdfPath,
      filename: nomeArquivoDownloadLp(tipoNorm, empresa, competencia, 'pdf'),
      contentType: 'application/pdf',
    };
  }

  const ext = path.extname(fullPath).slice(1) || 'pdf';
  const filename = nomeArquivoDownloadLp(parcId ? 'parcelamento' : tipoNorm, empresa, competencia, ext);

  return {
    fullPath,
    filename,
    contentType: contentTypeArquivo(fullPath),
  };
}

/** Lista arquivos disponíveis para download na competência. */
async function listarDownloadsAuditoria(userId, empresaId, ano, mes) {
  const st = await statusAuditoria(userId, empresaId, ano, mes);
  if (!st) return null;
  return (st.documentos || [])
    .filter((d) => d.downloadDisponivel)
    .map((d) => ({ tipo: d.tipo, label: d.label, nome: d.nomeDownload || d.nomeOriginal }));
}

/** Registra comprovante DCTFWeb após transmissão Serpro (manual ou automática). */
async function registrarDctfTransmissaoSerpro(
  userId,
  empresaId,
  competencia,
  {
    cnpj,
    numeroRecibo,
    transmitidoEm,
    reciboPath,
    guiaPath,
    xmlPath,
    automatica,
    serpro,
  }
) {
  const validacao = {
    valido: true,
    erros: [],
    avisos: automatica
      ? ['DCTFWeb automática (MIT sem movimento).']
      : [],
    metodo: automatica ? 'transmissao_automatica_mit' : 'transmissao_serpro_dctfweb',
    validadoEm: transmitidoEm || new Date().toISOString(),
    extraido: {
      cnpj: String(cnpj || '').replace(/\D/g, '').slice(0, 14) || null,
      competencia,
      protocolo: numeroRecibo ? String(numeroRecibo) : null,
      tipoDetectado: 'dctfweb',
    },
  };

  const reciboRel = pathParaGravar(empresaId, competencia, reciboPath);
  const guiaRel = pathParaGravar(empresaId, competencia, guiaPath);
  const xmlRel = pathParaGravar(empresaId, competencia, xmlPath);

  const arquivos = {
    recibo: reciboRel,
    guia: guiaRel,
    principal: reciboRel || guiaRel || null,
    nomeOriginal: reciboPath ? path.basename(reciboPath) : `DCTFWeb-${competencia}`,
    enviadoEm: transmitidoEm || new Date().toISOString(),
    validacao,
    origemTransmissao: automatica ? 'mit_sem_movimento' : 'serpro',
  };
  if (xmlRel) arquivos.xml = xmlRel;

  const obs = automatica
    ? 'DCTFWeb automática (MIT sem movimento)'
    : `DCTFWeb transmitida via Serpro — recibo ${numeroRecibo}`;

  await pool.query(
    `INSERT INTO empresa_obrigacao_entrega
       (empresa_id, user_id, competencia, tipo, feito, feito_em, protocolo, arquivos, observacao, atualizado_em)
     VALUES ($1, $2, $3, 'dctfweb', true, NOW(), $4, $5::jsonb, $6, NOW())
     ON CONFLICT (empresa_id, competencia, tipo)
     DO UPDATE SET
       feito = true,
       feito_em = NOW(),
       protocolo = COALESCE(EXCLUDED.protocolo, empresa_obrigacao_entrega.protocolo),
       arquivos = EXCLUDED.arquivos,
       observacao = EXCLUDED.observacao,
       user_id = EXCLUDED.user_id,
       atualizado_em = NOW()`,
    [empresaId, userId, competencia, numeroRecibo ? String(numeroRecibo) : null, JSON.stringify(arquivos), obs]
  );

  if (serpro && !automatica) {
    const dir = empresaDir(empresaId, competencia);
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(
      path.join(dir, 'dctfweb-comprovante-serpro.json'),
      JSON.stringify({ competencia, cnpj, numeroRecibo, transmitidoEm, serpro }, null, 2),
      'utf8'
    );
  }

  return { validacao, numeroRecibo };
}

function observacaoSemSaldoAcumulado(observacao) {
  return String(observacao || '')
    .replace(/\s*—\s*Saldo acumulado abaixo de R\$ 10,00\b[\s\S]*$/, '')
    .trim();
}

/** Atualiza caminho da guia DARF após GERARGUIA31. */
async function atualizarGuiaDctfweb(userId, empresaId, competencia, guiaPath) {
  if (!guiaPath) return;

  const r = await pool.query(
    `SELECT arquivos, observacao FROM empresa_obrigacao_entrega
     WHERE empresa_id = $1 AND competencia = $2 AND tipo = 'dctfweb'`,
    [empresaId, competencia]
  );
  const prev = r.rows[0]?.arquivos || {};
  const guiaRel = pathParaGravar(empresaId, competencia, guiaPath);
  const arquivos = {
    ...prev,
    guia: guiaRel,
    principal: prev.recibo || guiaRel,
    enviadoEm: prev.enviadoEm || new Date().toISOString(),
  };
  delete arquivos.guiaAcumulada;

  const prevObs = String(r.rows[0]?.observacao || '');
  const semAcumulado = observacaoSemSaldoAcumulado(prevObs);
  const observacao = semAcumulado !== prevObs.trim()
    ? (semAcumulado ? `${semAcumulado} — Guia DARF gerada` : 'Guia DARF gerada')
    : (prevObs ? `${prevObs} — Guia DARF gerada` : 'Guia DARF gerada');

  await pool.query(
    `UPDATE empresa_obrigacao_entrega
     SET arquivos = $4::jsonb,
         observacao = $5,
         atualizado_em = NOW(),
         user_id = $3
     WHERE empresa_id = $1 AND competencia = $2 AND tipo = 'dctfweb'`,
    [empresaId, competencia, userId, JSON.stringify(arquivos), observacao]
  );
}

/** Guarda o saldo abaixo de R$ 10 na entrega da DCTFWeb. Não apaga o recibo. */
async function registrarGuiaAcumuladaDctfweb(userId, empresaId, competencia, { valor, numeroRecibo, texto }) {
  const r = await pool.query(
    `SELECT arquivos, observacao FROM empresa_obrigacao_entrega
     WHERE empresa_id = $1 AND competencia = $2 AND tipo = 'dctfweb'`,
    [empresaId, competencia]
  );
  if (!r.rows[0]) {
    const err = new Error('A DCTFWeb desta competência não está na auditoria.');
    err.status = 409;
    throw err;
  }
  const prev = r.rows[0].arquivos || {};
  const guiaAcumulada = {
    valor: valor == null ? null : Number(valor),
    em: new Date().toISOString(),
    numeroRecibo: numeroRecibo ? String(numeroRecibo) : null,
    origem: 'xml_dctf',
    texto: String(texto || ''),
  };
  const arquivos = { ...prev, guiaAcumulada };
  const base = observacaoSemSaldoAcumulado(r.rows[0].observacao);
  const observacao = `${base} — ${guiaAcumulada.texto}`.trim();

  await pool.query(
    `UPDATE empresa_obrigacao_entrega
     SET arquivos = $4::jsonb,
         observacao = $5,
         atualizado_em = NOW(),
         user_id = $3
     WHERE empresa_id = $1 AND competencia = $2 AND tipo = 'dctfweb'`,
    [empresaId, competencia, userId, JSON.stringify(arquivos), observacao]
  );
  return guiaAcumulada;
}

async function listarGuiasAcumuladasDctfweb(empresaId) {
  const r = await pool.query(
    `SELECT competencia, arquivos
     FROM empresa_obrigacao_entrega
     WHERE empresa_id = $1 AND tipo = 'dctfweb'
     ORDER BY competencia`,
    [empresaId]
  );
  return r.rows.map((row) => ({
    competencia: String(row.competencia || '').trim(),
    guia: row.arquivos?.guia || null,
    guiaAcumulada: row.arquivos?.guiaAcumulada || null,
  }));
}

module.exports = {
  TIPOS_DOC,
  TIPOS_ORDEM: TIPOS_ORDEM_BASE,
  TIPOS_ORDEM_BASE,
  statusAuditoria,
  montarStatusAuditoriaLp,
  statusAuditoriaLpFromCache,
  carregarContextoCarteiraLp,
  parcEstadoFromRows,
  uploadDocumento,
  dispensarEsocialSemProlabore,
  dispensarSemParcelamento,
  fecharApuracao,
  registrarMitTransmissaoSerpro,
  registrarMitSincronizacaoSerpro,
  registrarDctfTransmissaoSerpro,
  trocarReciboPorPdf,
  atualizarGuiaDctfweb,
  registrarGuiaAcumuladaDctfweb,
  listarGuiasAcumuladasDctfweb,
  baixarDocumentoAuditoria,
  listarDownloadsAuditoria,
  storageRoot,
};
