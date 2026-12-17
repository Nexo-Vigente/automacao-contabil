const { aplicarImpedimentos } = require('../auditoria/impedimento');
/**
 * Auditoria Simples Nacional — PGDAS/DAS (Serpro) + e-Social + parcelamento.
 * Arquivos PGDAS em storage/pgdas; uploads manuais em storage/sn.
 * Upload manual PGDAS/DAS (paridade Cérebro) — guia DAS sempre na lista.
 */
const fs = require('fs');
const path = require('path');
const { pool } = require('../../config/database');
const empresasService = require('../../services/empresas.service');
const pgdasTransmissaoService = require('./pgdas-transmissao.service');
const integraContador = require('./fiscal/integra-contador.service');
const logger = require('../../utils/logger');
const auditoria = require('../auditoria'); // roteador/validadores por tipo (recibo, declaração, DAS SN)
const empresaParcelamentoService = require('../../services/empresa-parcelamento.service');
const { validarPdfAuditoria } = require('../../utils/auditoria-pdf-seguro');
const { pastaDoAmbiente } = require('../../nucleo/ambiente/compartimento-simulado');
const {
  nomeArquivoCompetencia,
  nomeGuiaDas,
  TIPOS,
} = require('../../utils/nomeArquivoFiscal');
const {
  pathRelativoEntrega,
  resolverArquivoEntrega: resolverArquivoEntregaHelper,
} = require('../../utils/storage-paths');

const TIPOS_DOC = {
  pgdas_recibo: {
    label: 'PGDAS — Recibo',
    pgdasKey: 'recibo',
    entregaTipo: 'pgdas_recibo',
    arquivoKey: 'recibo',
    nomePadrao: 'pgdas-recibo',
  },
  pgdas_declaracao: {
    label: 'PGDAS — Declaração',
    pgdasKey: 'declaracao',
    entregaTipo: 'pgdas_declaracao',
    arquivoKey: 'declaracao',
    nomePadrao: 'pgdas-declaracao',
  },
  das_guia: {
    label: 'DAS (guia)',
    pgdasKey: 'guiaDas',
    entregaTipo: 'das_guia',
    arquivoKey: 'guia',
    nomePadrao: 'das-guia',
  },
  esocial: { label: 'e-Social', entregaTipo: 'esocial', arquivoKey: 'comprovante', nomePadrao: 'esocial-comprovante' },
  parcelamento: { label: 'Parcelamento', entregaTipo: 'parcelamento', arquivoKey: 'comprovante', nomePadrao: 'parcelamento-guia' },
};

const TIPOS_ORDEM_BASE = ['pgdas_recibo', 'pgdas_declaracao', 'das_guia', 'esocial'];
const EXT_PERMITIDAS = new Set(['.pdf', '.png', '.jpg', '.jpeg']);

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

function storageRoot() {
  // modulos/serpro → backend/storage/sn (paridade 3D; NÃO modulos/storage)
  return pastaDoAmbiente(process.env.SN_STORAGE_DIR || path.join(__dirname, '..', '..', 'storage', 'sn'));
}

function pgdasStorageRoot() {
  return pastaDoAmbiente(process.env.PGDAS_STORAGE_DIR || path.join(__dirname, '..', '..', 'storage', 'pgdas'));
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

function contentTypeArquivo(filePath) {
  const ext = path.extname(String(filePath || '')).toLowerCase();
  if (ext === '.pdf') return 'application/pdf';
  if (ext === '.png') return 'image/png';
  if (ext === '.jpg' || ext === '.jpeg') return 'image/jpeg';
  return 'application/octet-stream';
}

function parseArquivosJson(raw) {
  if (!raw) return {};
  return typeof raw === 'string' ? JSON.parse(raw) : raw;
}

function resolverPathPgdas(empresaId, competencia, relPath) {
  if (!relPath) return null;
  if (fs.existsSync(relPath)) return relPath;
  const base = path.basename(String(relPath));
  const candidatos = [
    path.join(pgdasStorageRoot(), String(empresaId), String(competencia), base),
    path.join(pgdasStorageRoot(), String(empresaId), String(competencia), relPath),
  ];
  for (const p of candidatos) {
    if (fs.existsSync(p)) return p;
  }
  return null;
}

function resolverArquivoEntrega(empresaId, competencia, arquivos) {
  return resolverArquivoEntregaHelper(storageRoot(), empresaId, competencia, arquivos);
}

function nomeDownloadSn(tipo, empresa, competencia, ext = 'pdf') {
  const map = {
    pgdas_recibo: TIPOS.PGDAS_RECIBO,
    pgdas_declaracao: TIPOS.PGDAS_DECLARACAO,
    das_guia: TIPOS.PGDAS_GUIA,
    esocial: 'esocial-comprovante',
    parcelamento: 'parcelamento-guia',
  };
  const oque = map[tipo] || tipo;
  return nomeArquivoCompetencia(oque, empresa, competencia, ext);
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

function esocialAplicaFromContext(empresaId, competencia, ctx) {
  const compPl = competenciaProlabore(competencia);
  const proMes = ctx?.prolaborePorEmpresa?.get(empresaId);
  if (proMes?.has(compPl)) return true;
  if (ctx?.esocialReciboPorEmpresa?.get(empresaId)?.has(compPl)) return true;
  return !!ctx?.sociosComProlabore?.has(empresaId);
}

/**
 * Recibo do pró-labore já transmitido e aceito (código 201) no e-Social.
 * Serve para marcar o item "e-Social" da auditoria automaticamente, sem exigir upload manual
 * (o comprovante já existe no sistema porque a folha/pró-labore foi transmitida por aqui).
 * @param {number} empresaId id da empresa
 * @param {string} competencia competência no formato AAAAMM (ex.: '202606')
 * @returns {Promise<{recibo:string,tipoEvento:string,em:(Date|null)}|null>} recibo ou null
 */
async function esocialProlaboreRecibo(empresaId, competencia) {
  const compEsocial = competenciaProlabore(competencia); // 'AAAA-MM'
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

async function buscarPgdas(empresaId, competencia) {
  const r = await pool.query(
    `SELECT id, competencia, numero_declaracao, sem_movimento, receita_pa, total_devido, numero_das,
            transmitido_em, arquivos, das_erro, payload_enviado
     FROM empresa_pgdas_transmissao
     WHERE empresa_id = $1 AND competencia = $2
     ORDER BY transmitido_em DESC
     LIMIT 1`,
    [empresaId, competencia]
  );
  return r.rows[0] || null;
}

function origemPgdasRegistro(pgdasRow) {
  if (!pgdasRow) return null;
  const payload = parseArquivosJson(pgdasRow.payload_enviado);
  if (payload?.retroativo) return 'sync';
  return 'transmissao';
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

function dasGuiaAplica(pgdasRow) {
  if (!pgdasRow) return false;
  return !pgdasTransmissaoService.inferirSemMovimentoPgdasRow(pgdasRow);
}

function lerGuiaRespostaSalva(empresaId, competencia, pgdasRow) {
  const arquivos = parseArquivosJson(pgdasRow?.arquivos);
  const respPath = resolverPathPgdas(empresaId, competencia, arquivos.guiaResposta);
  if (!respPath) return null;
  try {
    return JSON.parse(fs.readFileSync(respPath, 'utf8'));
  } catch {
    return null;
  }
}

/** PA com DAS quitado — Serpro recusa nova guia (MSG_E0139); auditoria não exige PDF local. */
function guiaDasDispensada(empresaId, competencia, pgdasRow) {
  if (!pgdasRow) return null;
  if (pgdasTransmissaoService.inferirSemMovimentoPgdasRow(pgdasRow)) {
    return 'PGDAS sem movimento — sem DAS a pagar neste PA.';
  }
  const payload = parseArquivosJson(pgdasRow.payload_enviado);
  if (payload?.dasQuitado) {
    return 'DAS quitado — comprovante no extrato Serpro (não há nova guia a emitir).';
  }
  if (pgdasRow.das_erro && integraContador.isRecusaSemValorDevidoDas(pgdasRow.das_erro)) {
    return 'DAS quitado — Serpro não emite nova guia (MSG_E0139).';
  }
  const data = lerGuiaRespostaSalva(empresaId, competencia, pgdasRow);
  const msg = integraContador.mensagemTextoSerpro(data);
  if (integraContador.isRecusaSemValorDevidoDas(msg)) {
    return 'DAS quitado — Serpro não emite nova guia (MSG_E0139).';
  }
  return null;
}

function pgdasArquivoOk(empresaId, competencia, pgdasRow, key) {
  const arquivos = parseArquivosJson(pgdasRow?.arquivos);
  const rel = arquivos[key];
  if (!rel) return { ok: false, path: null, arquivos };
  const full = resolverPathPgdas(empresaId, competencia, rel);
  return { ok: !!full, path: full, arquivos };
}

function tiposAplicaveis(esocialOk, pgdasRow, parcItens = []) {
  // Guia DAS sempre na lista (paridade com o upload manual de PGDAS/DAS).
  // Sem sync Serpro o item aparece para upload; com Serpro sem movimento o status marca semMovimento.
  const tipos = ['pgdas_recibo', 'pgdas_declaracao', 'das_guia'];
  if (esocialOk) tipos.push('esocial');
  for (const item of parcItens) {
    tipos.push(empresaParcelamentoService.tipoEntregaParcelamento(item.id));
  }
  return tipos;
}

function montarStatusAuditoriaSn({
  empresaId,
  competencia,
  empresa,
  pgdasRow,
  entregas,
  esocialOk,
  esocialTransmitido = null,
  parcEstado,
  painelComp = null,
}) {
  const entMap = entregas instanceof Map ? entregas : new Map();
  const aplicaveis = tiposAplicaveis(esocialOk, pgdasRow, parcEstado.itensVigentes);

  const documentosBase = TIPOS_ORDEM_BASE.map((tipo) => {
    const cfg = TIPOS_DOC[tipo];
    const aplica = aplicaveis.includes(tipo);

    if (cfg.pgdasKey) {
      const st = pgdasArquivoOk(empresaId, competencia, pgdasRow, cfg.pgdasKey);
 // Upload manual — empresa_obrigacao_entrega, mesmo sem sync Serpro.
      const regManual = entMap.get(cfg.entregaTipo || tipo);
      const arquivosManual = parseArquivosJson(regManual?.arquivos);
      const arquivoManual = resolverArquivoEntrega(empresaId, competencia, arquivosManual);
      // Dispensa manual: botão "Sem faturamento" (sem PDF da guia).
      const guiaManualDispensada = tipo === 'das_guia'
        && !!regManual?.feito
        && (!!arquivosManual.isento || !!arquivosManual.semMovimento)
        && auditoria.entregaValidada(arquivosManual);
      const guiaDispensadaSerpro =
        tipo === 'das_guia' ? guiaDasDispensada(empresaId, competencia, pgdasRow) : null;
      const guiaDispensada = guiaDispensadaSerpro
        || (guiaManualDispensada
          ? (regManual?.observacao || 'Sem faturamento — sem DAS a pagar neste PA.')
          : null);
      const manualComArquivo = !!regManual?.feito
        && !!arquivoManual
        && auditoria.entregaValidada(arquivosManual);
      const manualOk = manualComArquivo || guiaManualDispensada;
      const serproOk = !!pgdasRow && (st.ok || !!guiaDispensadaSerpro);
      const ok = aplica && (serproOk || manualOk);
      const precisaSincronizar = tipo === 'pgdas_recibo'
        && aplica
        && !manualOk
        && (!pgdasRow || !st.ok);
      const pathArquivo = st.path || arquivoManual || null;
      const semMovimento = pgdasTransmissaoService.inferirSemMovimentoPgdasRow(pgdasRow)
        || guiaManualDispensada;
      return {
        tipo,
        label: cfg.label,
        aplica,
        ok,
        feito: ok,
        validado: ok,
        feitoEm: regManual?.feito_em || pgdasRow?.transmitido_em || null,
        arquivo: pathArquivo,
        nomeOriginal: arquivosManual.nomeOriginal
          || (pathArquivo ? path.basename(pathArquivo) : null),
        nomeDownload: pathArquivo
          ? nomeDownloadSn(tipo, empresa, competencia, path.extname(pathArquivo).slice(1) || 'pdf')
          : null,
        observacao: guiaDispensada
          || regManual?.observacao
          || (pgdasRow?.das_erro && tipo === 'das_guia' ? pgdasRow.das_erro : null)
          || (!pgdasRow && !manualOk
            ? (tipo === 'das_guia'
              ? 'Guia de pagamento do Simples Nacional — envie o PDF ou marque Sem faturamento.'
              : tipo === 'pgdas_recibo'
                ? 'Recibo de transmissão do PGDAS-D — envie o PDF ou sincronize.'
                : 'PDF da declaração PGDAS-D — envie o arquivo ou sincronize.')
            : null),
        downloadDisponivel: !!(st.ok || arquivoManual),
        dispensado: !!guiaDispensada,
        precisaSincronizar,
        pgdasTransmitido: !!pgdasRow,
        uploadManual: manualOk && !serproOk,
        numeroDeclaracao: pgdasRow?.numero_declaracao || null,
        numeroDas: pgdasRow?.numero_das || null,
        receitaPa: pgdasRow?.receita_pa != null ? Number(pgdasRow.receita_pa) : null,
        semMovimento,
        totalDevido: pgdasRow?.total_devido != null ? Number(pgdasRow.total_devido) : null,
        dasPago:
          tipo === 'das_guia'
            ? painelComp?.pago ?? (guiaDispensada ? true : null)
            : null,
        dasStatus: tipo === 'das_guia' ? painelComp?.status ?? null : null,
        dasStatusLabel:
          tipo === 'das_guia'
            ? painelComp?.statusLabel ?? (guiaDispensada ? 'Pago' : null)
            : null,
      };
    }

    const reg = entMap.get(cfg.entregaTipo || tipo);
    const arquivos = reg?.arquivos || {};
    const arquivoFisico = resolverArquivoEntrega(empresaId, competencia, arquivos);
    const esocialDispensado = tipo === 'esocial' && !!arquivos.isento;
    // O recibo oficial sempre prevalece sobre a antiga baixa manual "sem pró-labore".
    const esocialAuto = tipo === 'esocial'
      && aplica
      && !!esocialTransmitido?.recibo;
    const esocialDispensadoEfetivo = esocialDispensado && !esocialAuto;
    const validado = auditoria.entregaValidada(arquivos);
    const ok = esocialAuto
      ? true
      : esocialDispensadoEfetivo
        ? true
        : aplica && !!reg?.feito && !!arquivoFisico && validado;

    const descricaoEsocial = esocialTransmitido?.tipoEvento === 'S-1299'
      ? 'Fechamento sem movimento transmitido no e-Social'
      : 'Pró-labore transmitido no e-Social';
    return {
      tipo,
      label: cfg.label,
      aplica,
      ok,
      feito: !!reg?.feito || esocialDispensadoEfetivo || esocialAuto,
      validado: ok,
      feitoEm: reg?.feito_em || (esocialAuto ? esocialTransmitido?.em || null : null),
      arquivo: arquivoFisico,
      nomeOriginal: arquivos.nomeOriginal || (arquivoFisico ? path.basename(arquivoFisico) : null),
      nomeDownload: arquivoFisico
        ? nomeDownloadSn(tipo, empresa, competencia, path.extname(arquivoFisico).slice(1) || 'pdf')
        : null,
      observacao: esocialAuto
        ? `${descricaoEsocial} · recibo ${esocialTransmitido.recibo}`
        : reg?.observacao || null,
      validacao: esocialAuto
        ? {
            valido: true,
            metodo: 'recibo_esocial',
            extraido: {
              tipoEvento: esocialTransmitido.tipoEvento || null,
              recibo: esocialTransmitido.recibo,
            },
          }
        : arquivos.validacao || null,
      downloadDisponivel: !!(ok && arquivoFisico && !arquivos.isento),
      precisaSincronizar: false,
      dispensado: esocialDispensadoEfetivo,
      esocialAuto,
      esocialRecibo: esocialAuto ? esocialTransmitido.recibo : null,
      esocialTipoEvento: esocialAuto ? esocialTransmitido.tipoEvento : null,
    };
  });

  const documentosParc = parcEstado.itens.map((item, idx) => {
    const tipoEntrega = empresaParcelamentoService.tipoEntregaParcelamento(item.id);
    const reg = entMap.get(tipoEntrega)
      || (idx === 0 ? entMap.get('parcelamento') : null);
    const arquivos = reg?.arquivos || {};
    const arquivoFisico = resolverArquivoEntrega(empresaId, competencia, arquivos);
    const validado = auditoria.entregaValidada(arquivos);
    const vigente = !!item.vigente;
    const ok = vigente && !!reg?.feito && !!arquivoFisico && validado;
    return {
      tipo: tipoEntrega,
      label: empresaParcelamentoService.labelParcelamento(item),
      aplica: vigente,
      ok: vigente ? ok : true,
      feito: !!reg?.feito,
      validado: vigente ? ok : true,
      feitoEm: reg?.feito_em || null,
      arquivo: arquivoFisico,
      nomeOriginal: arquivos.nomeOriginal || (arquivoFisico ? path.basename(arquivoFisico) : null),
      nomeDownload: arquivoFisico
        ? nomeDownloadSn('parcelamento', empresa, competencia, path.extname(arquivoFisico).slice(1) || 'pdf')
        : null,
      observacao: reg?.observacao || null,
      validacao: arquivos.validacao || null,
      downloadDisponivel: !!(ok && arquivoFisico),
      precisaSincronizar: false,
      dispensado: false,
      parcelamentoId: item.id,
      parcelamentoTipo: item.tipo,
      vigente,
      foraVigencia: !vigente,
      dataInicio: item.data_inicio,
      hint: hintParcelamentoItem(item, competencia),
      valorEsperado: item.valor_parcela,
    };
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

  const documentos = aplicarImpedimentos([...documentosBase, ...documentosParc, ...documentosInfo], entMap, 'sn');
  const docEsocial = documentos.find((d) => d.tipo === 'esocial');
  if (docEsocial && esocialTransmitido?.fechamento) docEsocial.esocialFechamento = true;
  const pendentes = documentos.filter((d) => d.aplica && !d.ok).map((d) => d.label);
  const precisaSyncPgdas = documentos.some((d) => d.precisaSincronizar);
  // Mês fecha quando todos os itens aplicáveis estão ok — Serpro OU upload manual.
  // Antes: `&& !!pgdasRow` barrava tenant 100% manual (PDFs FEITO, bolinha nunca verde).
  const podeFechar = pendentes.length === 0;

  return {
    empresaId,
    competencia,
    empresa: { razaoSocial: empresa?.razao_social, cnpj: empresa?.cnpj, regime: empresa?.regime_tributario },
    pgdasTransmitido: !!pgdasRow,
    pgdasTransmitidoEm: pgdasRow?.transmitido_em || null,
    origemPgdas: origemPgdasRegistro(pgdasRow),
    esocialAplica: esocialOk,
    parcelamentoAplica: parcEstado.aplica,
    parcelamentoCadastrado: parcEstado.temCadastro,
    parcelamentosAtivos: parcEstado.itens,
    dasGuiaAplica: dasGuiaAplica(pgdasRow),
    painelCompetencia: painelComp
      ? {
          status: painelComp.status,
          statusLabel: painelComp.statusLabel,
          pago: painelComp.pago,
          valorDeclarado: painelComp.valorDeclarado,
          numeroDas: painelComp.numeroDas,
        }
      : null,
    precisaSyncPgdas,
    documentos,
    pendentes,
    podeFechar,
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

function statusAuditoriaSnFromCache({
  empresaId,
  competencia,
  empresa,
  pgdasRow,
  entregas,
  ctx,
}) {
  const esocialOk = esocialAplicaFromContext(empresaId, competencia, ctx);
  const esocialTransmitido = esocialReciboFromContext(empresaId, competencia, ctx);
  const parcRows = ctx?.parcelamentosPorEmpresa?.get(empresaId) || [];
  const parcEstado = parcEstadoFromRows(parcRows, competencia);
  return montarStatusAuditoriaSn({
    empresaId,
    competencia,
    empresa: empresa || {},
    pgdasRow,
    entregas,
    esocialOk,
    esocialTransmitido,
    parcEstado,
    painelComp: null,
  });
}

async function statusAuditoria(userId, empresaId, ano, mes, { semEcac = false } = {}) {
  const empresa = await empresasService.buscarPorId(empresaId, userId);
  if (!empresa) return null;

  const competencia = competenciaParam(ano, mes);
  if (!competencia) {
    const err = new Error('Competência inválida.');
    err.status = 400;
    throw err;
  }

  const [pgdasRow, entregas, esocialOk, esocialTransmitido, parcEstado] = await Promise.all([
    buscarPgdas(empresaId, competencia),
    buscarEntregas(empresaId, competencia),
    esocialAplica(empresaId, competencia),
    esocialProlaboreRecibo(empresaId, competencia),
    empresaParcelamentoService.estadoParcelamento(empresaId, competencia),
  ]);

  let painelComp = null;
  if (!semEcac && empresa?.cnpj) {
    try {
      const painel = await integraContador.consultarPainelDasSimples(
        empresa.cnpj,
        competencia.slice(0, 4)
      );
      painelComp =
        (painel.competencias || []).find((c) => c.periodoApuracao === competencia) || null;
    } catch (err) {
      logger.warn('SN_AUDIT_PAINEL', `${empresaId}/${competencia}: ${err.message}`);
    }
  }

  return montarStatusAuditoriaSn({
    empresaId,
    competencia,
    empresa,
    pgdasRow,
    entregas,
    esocialOk,
    esocialTransmitido,
    parcEstado,
    painelComp,
  });
}

async function refreshArquivosPgdas(userId, empresaId, empresa, competencia, row) {
  const dir = path.join(pgdasStorageRoot(), String(empresaId), String(competencia));
  fs.mkdirSync(dir, { recursive: true });

  const docs = await integraContador.consultarUltimaDeclaracaoReciboPgdas(empresa.cnpj, competencia);
  const arquivos = parseArquivosJson(row?.arquivos);

  const extractPdf = (src) => {
    if (!src) return null;
    if (typeof src === 'string') return src;
    if (typeof src === 'object' && src.pdf) return extractPdf(src.pdf);
    return null;
  };

  const writePdf = (filename, b64) => {
    const data = extractPdf(b64);
    if (!data) return null;
    const full = path.join(dir, filename);
    fs.writeFileSync(full, Buffer.from(data, 'base64'));
    return pathRelativoEntrega(empresaId, competencia, filename);
  };

  const reciboPath = writePdf(`recibo-${competencia}.pdf`, docs.recibo);
  const declPath = writePdf(`declaracao-${competencia}.pdf`, docs.declaracao);
  if (reciboPath) arquivos.recibo = reciboPath;
  if (declPath) arquivos.declaracao = declPath;

  await pool.query(
    `UPDATE empresa_pgdas_transmissao
     SET arquivos = $3::jsonb,
         numero_declaracao = COALESCE(numero_declaracao, $4)
     WHERE empresa_id = $1 AND competencia = $2`,
    [empresaId, competencia, JSON.stringify(arquivos), docs.numeroDeclaracao ? String(docs.numeroDeclaracao) : null]
  );

  await pgdasTransmissaoService.atualizarMetadadosPgdasSerpro(
    empresaId,
    competencia,
    docs,
    empresa.cnpj
  );

  return arquivos;
}

async function sincronizarPgdas(userId, empresaId, ano, mes) {
  const empresa = await empresasService.buscarPorId(empresaId, userId);
  if (!empresa) return null;

  const competencia = competenciaParam(ano, mes);
  if (!competencia) {
    const err = new Error('Competência inválida.');
    err.status = 400;
    throw err;
  }

  const row = await buscarPgdas(empresaId, competencia);

  if (!row) {
    await pgdasTransmissaoService.registrarRetroativo({
      userId,
      empresaId,
      empresa,
      periodoApuracao: competencia,
    });
  } else {
    await refreshArquivosPgdas(userId, empresaId, empresa, competencia, row);
  }

  const pgdasAtual = await buscarPgdas(empresaId, competencia);
  if (pgdasAtual && dasGuiaAplica(pgdasAtual)) {
    try {
      await pgdasTransmissaoService.baixarGuiaDas(userId, empresaId, competencia);
    } catch (err) {
      if (err.status !== 404) throw err;
    }
  }

  const auditoria = await statusAuditoria(userId, empresaId, ano, mes);
  return { ok: true, auditoria };
}

function isSimplesOuMei(regime) {
  const r = String(regime || '').toLowerCase();
  return r.includes('simples') && !r.includes('microempreendedor') && r !== 'mei';
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function listarEmpresasSnUsuario(userId, empresaId = null) {
  const todas = await empresasService.listarFiscais(userId);
  const sn = todas.filter((e) => isSimplesOuMei(e.regime_tributario));
  if (empresaId != null && empresaId !== '') {
    const id = Number(empresaId);
    return sn.filter((e) => e.id === id);
  }
  return sn;
}

async function coletarCompetenciasDeclaradas(cnpj, ano) {
  const y = String(ano || '').replace(/\D/g, '').slice(0, 4);
  if (y.length !== 4) return [];
  const painel = await integraContador.consultarPainelDasSimples(cnpj, y);
  return (painel.competencias || [])
    .filter((c) => c.periodoApuracao?.startsWith(y) && c.numeroDeclaracao)
    .sort((a, b) => a.periodoApuracao.localeCompare(b.periodoApuracao));
}

const PGDAS_ANO_MINIMO = 2018;

/**
 * Sincroniza PGDAS/DAS de todas as competências declaradas no Serpro.
 * @param {number|null} empresaId — se informado, só essa empresa; senão todas SN do usuário.
 * @param {boolean} historicoCompleto — se true, sincroniza de PGDAS_ANO_MINIMO até `ano`.
 */
async function sincronizarPgdasLote(
  userId,
  { ano, empresaId = null, historicoCompleto = false, delayMs = 450 } = {}
) {
  const anoFim = Number(ano || new Date().getFullYear());
  const anoInicio = historicoCompleto ? PGDAS_ANO_MINIMO : anoFim;
  if (!anoFim || anoFim < PGDAS_ANO_MINIMO) {
    const err = new Error(`Ano inválido — PGDAS-D no Serpro a partir de ${PGDAS_ANO_MINIMO}.`);
    err.status = 400;
    throw err;
  }

  const empresas = await listarEmpresasSnUsuario(userId, empresaId);
  if (!empresas.length) {
    const err = new Error('Nenhuma empresa Simples Nacional encontrada.');
    err.status = 404;
    throw err;
  }

  const resultado = {
    ok: true,
    ano: anoFim,
    anoInicio,
    anoFim,
    historicoCompleto: !!historicoCompleto,
    empresas: [],
    resumo: { empresas: empresas.length, competencias: 0, sincronizadas: 0, erros: 0 },
  };

  for (const emp of empresas) {
    const bloco = {
      empresaId: emp.id,
      nome: emp.nome_fantasia || emp.razao_social,
      competencias: [],
    };

    for (let y = anoFim; y >= anoInicio; y -= 1) {
      let competencias = [];
      try {
        competencias = await coletarCompetenciasDeclaradas(emp.cnpj, y);
        await sleep(200);
      } catch (err) {
        if (y === anoFim && !bloco.competencias.length) {
          bloco.erro = err.message;
          resultado.resumo.erros += 1;
        }
        continue;
      }

      if (!competencias.length) continue;

      for (const comp of competencias) {
        const pa = comp.periodoApuracao;
        const mes = parseInt(pa.slice(4, 6), 10);
        resultado.resumo.competencias += 1;

        const item = {
          competencia: pa,
          competenciaLabel: comp.competenciaLabel || pa,
          numeroDeclaracao: comp.numeroDeclaracao,
          dasStatus: comp.status,
          dasStatusLabel: comp.statusLabel,
          dasPago: comp.pago,
        };

        try {
          const sync = await sincronizarPgdas(userId, emp.id, y, mes);
          item.ok = true;
          item.podeFechar = sync.auditoria?.podeFechar;
          item.pendentes = sync.auditoria?.pendentes || [];
          resultado.resumo.sincronizadas += 1;
        } catch (err) {
          item.ok = false;
          item.erro = err.message;
          resultado.resumo.erros += 1;
        }

        bloco.competencias.push(item);
        await sleep(delayMs);
      }
    }

    if (!bloco.competencias.length && !bloco.erro) {
      bloco.aviso = historicoCompleto
        ? `Nenhuma declaração PGDAS no Serpro entre ${anoInicio} e ${anoFim}.`
        : `Nenhuma declaração PGDAS no Serpro para ${anoFim}.`;
    }

    resultado.empresas.push(bloco);
  }

  return resultado;
}

async function uploadDocumento(userId, empresaId, { ano, mes, tipo, filename, contentBase64 }) {
  const empresa = await empresasService.buscarPorId(empresaId, userId);
  if (!empresa) return null;

  const tipoNorm = String(tipo || '').toLowerCase().trim();
  const parcId = empresaParcelamentoService.parseTipoParcelamento(tipoNorm);
  const cfg = TIPOS_DOC[tipoNorm] || (parcId ? { entregaTipo: tipoNorm, arquivoKey: 'comprovante' } : null);
  if (!cfg && !parcId) {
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

  const [pgdasRow, esocialOk, parcEstado] = await Promise.all([
    buscarPgdas(empresaId, competencia),
    esocialAplica(empresaId, competencia),
    empresaParcelamentoService.estadoParcelamento(empresaId, competencia),
  ]);
  const aplicaveis = tiposAplicaveis(esocialOk, pgdasRow, parcEstado.itensVigentes);

  if (tipoNorm === 'parcelamento') {
    const err = new Error('Cadastre o parcelamento aqui na Auditoria (item Parcelamento) e envie a guia no item correspondente.');
    err.status = 400;
    throw err;
  }

  const tipoSalvar = parcId
    ? empresaParcelamentoService.tipoEntregaParcelamento(parcId)
    : (cfg.entregaTipo || tipoNorm);

  if (!parcId && !aplicaveis.includes(tipoNorm)) {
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

  try {
    validarPdfAuditoria(buf);
  } catch (e) {
    const err = new Error(e.message || 'O arquivo não é um PDF válido.');
    err.status = e.status || 415;
    throw err;
  }

  let parcItem = null;
  let validacao = null;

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
    // parcelamento pelo roteador/validador novo.
    validacao = await auditoria.validar({
      buf,
      filename,
      tipoEsperado: 'parcelamento',
      empresa: { cnpj: empresa.cnpj },
      competencia,
      esperado: { valorParcela: parcItem?.valor_parcela ?? null },
    });
  } else if (tipoNorm === 'das_guia') {
    // guia DAS SN pelo roteador/validador novo.
    validacao = await auditoria.validar({
      buf, filename, tipoEsperado: 'das_sn', empresa: { cnpj: empresa.cnpj }, competencia,
    });
  } else if (tipoNorm === 'pgdas_recibo') {
    // recibo pelo roteador/validador novo.
    validacao = await auditoria.validar({
      buf, filename, tipoEsperado: 'pgdas_recibo', empresa: { cnpj: empresa.cnpj }, competencia,
    });
  } else if (tipoNorm === 'pgdas_declaracao') {
    // declaração/extrato pelo roteador/validador novo.
    validacao = await auditoria.validar({
      buf, filename, tipoEsperado: 'pgdas_declaracao', empresa: { cnpj: empresa.cnpj }, competencia,
    });
  } else if (tipoNorm === 'esocial') {
    validacao = {
      valido: true,
      erros: [],
      avisos: ['Comprovante e-Social anexado manualmente — confira pró-labore e competência no e-CAC.'],
      metodo: 'upload_manual',
      validadoEm: new Date().toISOString(),
      extraido: {
        cnpj: String(empresa.cnpj || '').replace(/\D/g, '').slice(0, 14) || null,
        competencia,
      },
    };
  } else {
    validacao = {
      valido: true,
      erros: [],
      avisos: ['Comprovante anexado manualmente na auditoria SN.'],
      metodo: 'upload_manual',
      validadoEm: new Date().toISOString(),
    };
  }

  if (!validacao.valido) {
    const err = new Error(validacao.erros.join(' '));
    err.status = 400;
    err.validacao = validacao;
    throw err;
  }

  const dir = empresaDir(empresaId, competencia);
  fs.mkdirSync(dir, { recursive: true });
  const ext = extensaoSegura(filename);
  const nomeSalvo = parcId
    ? `parcelamento-guia-${parcId}-${competencia}${ext}`
    : `${cfg.nomePadrao || tipoNorm}-${competencia}${ext}`;
  const fullPath = path.join(dir, nomeSalvo);
  fs.writeFileSync(fullPath, buf);
  const pathGravado = pathRelativoEntrega(empresaId, competencia, nomeSalvo);

  const arquivos = {
    [cfg.arquivoKey || 'comprovante']: pathGravado,
    principal: pathGravado,
    nomeOriginal: filename || nomeSalvo,
    enviadoEm: new Date().toISOString(),
    validacao,
    ...(parcId ? { parcelamentoId: parcId, parcelamentoTipo: parcItem.tipo } : {}),
  };

  const obs = parcId
    ? `Guia ${empresaParcelamentoService.labelParcelamento(parcItem)} validada`
    : `Comprovante ${cfg.label || tipoSalvar} validado.`;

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
    [empresaId, userId, competencia, tipoSalvar, JSON.stringify(arquivos), obs]
  );

  return statusAuditoria(userId, empresaId, ano, mes);
}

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

  return statusAuditoria(userId, empresaId, ano, mes);
}

/** Mês sem receita: não há guia DAS a pagar — dispensa o item na auditoria (fluxo manual). */
async function dispensarDasSemFaturamento(userId, empresaId, ano, mes) {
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
    semMovimento: true,
    validacao: {
      valido: true,
      erros: [],
      avisos: ['Sem faturamento nesta competência — DAS (guia) não exigido.'],
      metodo: 'sem_faturamento',
      validadoEm: new Date().toISOString(),
    },
  };

  await pool.query(
    `INSERT INTO empresa_obrigacao_entrega
       (empresa_id, user_id, competencia, tipo, feito, feito_em, observacao, arquivos, atualizado_em)
     VALUES ($1, $2, $3, 'das_guia', true, NOW(), 'Sem faturamento — sem DAS a pagar neste PA.', $4::jsonb, NOW())
     ON CONFLICT (empresa_id, competencia, tipo)
     DO UPDATE SET
       feito = true,
       feito_em = NOW(),
       observacao = 'Sem faturamento — sem DAS a pagar neste PA.',
       arquivos = EXCLUDED.arquivos,
       user_id = EXCLUDED.user_id,
       atualizado_em = NOW()`,
    [empresaId, userId, competencia, JSON.stringify(arquivos)]
  );

  return statusAuditoria(userId, empresaId, ano, mes);
}

async function dispensarSemParcelamento(userId, empresaId, ano, mes) {
  const err = new Error('Parcelamento exige guia validada — cadastre no item Parcelamento da auditoria e envie o PDF.');
  err.status = 400;
  throw err;
}

async function baixarDocumentoAuditoria(userId, empresaId, ano, mes, tipo) {
  const empresa = await empresasService.buscarPorId(empresaId, userId);
  if (!empresa) return null;

  const tipoNorm = String(tipo || '').toLowerCase().trim();
  const cfg = TIPOS_DOC[tipoNorm];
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

  if (cfg.pgdasKey) {
    const pgdasRow = await buscarPgdas(empresaId, competencia);
    const st = pgdasArquivoOk(empresaId, competencia, pgdasRow, cfg.pgdasKey);
    if (st.path && fs.existsSync(st.path)) {
      const ext = path.extname(st.path).slice(1) || 'pdf';
      return {
        fullPath: st.path,
        filename: nomeDownloadSn(tipoNorm, empresa, competencia, ext),
        contentType: contentTypeArquivo(st.path),
      };
    }
 // Fallback: upload manual em storage/sn
    const entregas = await buscarEntregas(empresaId, competencia);
    const reg = entregas.get(cfg.entregaTipo || tipoNorm);
    const fullPathManual = resolverArquivoEntrega(empresaId, competencia, reg?.arquivos || {});
    if (fullPathManual && fs.existsSync(fullPathManual)) {
      const ext = path.extname(fullPathManual).slice(1) || 'pdf';
      return {
        fullPath: fullPathManual,
        filename: nomeDownloadSn(tipoNorm, empresa, competencia, ext),
        contentType: contentTypeArquivo(fullPathManual),
      };
    }
    const err = new Error('Arquivo não encontrado — envie o PDF ou sincronize PGDAS/DAS.');
    err.status = 404;
    throw err;
  }

  const entregas = await buscarEntregas(empresaId, competencia);
  const reg = entregas.get(cfg.entregaTipo);
  const fullPath = resolverArquivoEntrega(empresaId, competencia, reg?.arquivos || {});

  if (!fullPath || !fs.existsSync(fullPath)) {
    const err = new Error('Arquivo não encontrado — envie o comprovante primeiro.');
    err.status = 404;
    throw err;
  }

  const ext = path.extname(fullPath).slice(1) || 'pdf';
  return {
    fullPath,
    filename: nomeDownloadSn(tipoNorm, empresa, competencia, ext),
    contentType: contentTypeArquivo(fullPath),
  };
}

module.exports = {
  TIPOS_DOC,
  TIPOS_ORDEM: TIPOS_ORDEM_BASE,
  TIPOS_ORDEM_BASE,
  statusAuditoria,
  montarStatusAuditoriaSn,
  statusAuditoriaSnFromCache,
  sincronizarPgdas,
  sincronizarPgdasLote,
  listarEmpresasSnUsuario,
  uploadDocumento,
  dispensarEsocialSemProlabore,
  dispensarDasSemFaturamento,
  dispensarSemParcelamento,
  baixarDocumentoAuditoria,
};
