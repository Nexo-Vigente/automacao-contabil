const { aplicarImpedimentos } = require('../auditoria/impedimento');
/**
 * Módulo MEI — guia PGMEI mensal, DASN anual, CCMEI e parcelamento na auditoria.
 * Separado do Simples Nacional (PGDAS-D).
 */
const fs = require('fs');
const path = require('path');
const { pool } = require('../../config/database');
const empresasService = require('../../services/empresas.service');
const integraContador = require('./fiscal/integra-contador.service');
const empresaParcelamentoService = require('../../services/empresa-parcelamento.service');
const auditoria = require('../auditoria'); // roteador/validadores por tipo
const { validarPdfAuditoria } = require('../../utils/auditoria-pdf-seguro');
const { isMei } = require('../../utils/regimeTributario');
const { nomeArquivoPadrao } = require('../../utils/nomeArquivoFiscal');
const { pastaDoAmbiente } = require('../../nucleo/ambiente/compartimento-simulado');
const {
  pathRelativoEntrega,
  resolverArquivoEntrega,
} = require('../../utils/storage-paths');

const TIPOS_DOC = {
  das_guia: { label: 'DAS (guia)', arquivoKey: 'guia', tipoEntrega: 'das' },
  dasn: { label: 'DASN-SIMEI', arquivoKey: 'recibo', tipoEntrega: 'dasn' },
};

const EXT_PERMITIDAS = new Set(['.pdf', '.png', '.jpg', '.jpeg']);

function storageRoot() {
  return pastaDoAmbiente(process.env.MEI_STORAGE_DIR || path.join(__dirname, '..', '..', 'storage', 'mei'));
}

function competenciaParam(ano, mes) {
  const y = Number(ano);
  const m = Number(mes);
  if (!y || m < 1 || m > 12) return null;
  return `${y}${String(m).padStart(2, '0')}`;
}

function competenciaAnual(ano) {
  const y = Number(ano);
  if (!y || y < 2000) return null;
  return `${y}13`;
}

function competenciaLabel(comp) {
  if (!comp || String(comp).length !== 6) return comp;
  return `${comp.slice(4, 6)}/${comp.slice(0, 4)}`;
}

function empresaDir(empresaId, competencia) {
  return path.join(storageRoot(), String(empresaId), String(competencia));
}

function extensaoSegura(filename) {
  const ext = path.extname(String(filename || '')).toLowerCase();
  return EXT_PERMITIDAS.has(ext) ? ext : '.pdf';
}

function resolverArquivoFisico(empresaId, competencia, arquivos) {
  return resolverArquivoEntrega(storageRoot(), empresaId, competencia, arquivos);
}

function contentTypeArquivo(filePath) {
  const ext = path.extname(String(filePath || '')).toLowerCase();
  if (ext === '.pdf') return 'application/pdf';
  if (ext === '.png') return 'image/png';
  if (ext === '.jpg' || ext === '.jpeg') return 'image/jpeg';
  return 'application/octet-stream';
}

function hintParcelamentoItem(item, competencia) {
  if (item.vigente) {
    return 'Guia do parcelamento — envie no mês impresso como Período de Apuração na guia, não no mês fiscal que está sendo fechado. CNPJ, competência e valor da parcela são conferidos no arquivo.';
  }
  const ini = empresaParcelamentoService.formatBrDate(item.data_inicio);
  return `Parcelamento cadastrado — vigência a partir de ${ini}. Guia não exigida em ${competenciaLabel(competencia)}.`;
}

/** Monta estado de parcelamento a partir de rows brutas (carteira anual). */
function parcEstadoFromRows(parcRows, competencia) {
  const rows = parcRows || [];
  const temCadastro = rows.some((r) => r.ativo);
  const itens = rows.map((row) => ({
    id: row.id,
    tipo: row.tipo,
    descricao: row.descricao,
    valor_parcela: row.valor_parcela != null ? Number(row.valor_parcela) : null,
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

async function assertMeiEmpresa(userId, empresaId) {
  const empresa = await empresasService.buscarPorId(empresaId, userId);
  if (!empresa) return null;
  if (!isMei(empresa.regime_tributario)) {
    const err = new Error('Esta rotina é exclusiva para empresas MEI.');
    err.status = 400;
    throw err;
  }
  return empresa;
}

function mapEntregasPorTipo(rowsMap) {
  const out = new Map();
  if (!rowsMap) return out;
  if (rowsMap instanceof Map) {
    for (const [tipo, row] of rowsMap) out.set(tipo, row);
    return out;
  }
  return out;
}

function guiaOk(empresaId, competencia, entregasMap) {
  const entrega = entregasMap.get('das');
  if (!entrega?.feito) return false;
  const arquivo = resolverArquivoFisico(empresaId, competencia, entrega.arquivos);
  if (!arquivo) return false;
  const metodo = entrega.arquivos?.validacao?.metodo || '';
  // Guia gerada pela Receita/simulado — já confiável
  if (metodo === 'pgmei_serpro' || metodo === 'pgmei_mock') return true;
  // Guia DAS MEI ENVIADA: o validador do tipo (das_mei) já decidiu no upload — confia no
  // veredito salvo. (Historicamente o veredito genérico antigo derrubava a guia DAS para
  // "pendente" pelo ramo ISS que exigia valorIss; a auditoria eliminou esse ramo.)
  const val = entrega.arquivos?.validacao;
  const ex = val?.extraido || {};
  return val?.valido === true && !!(ex.cnpj && ex.competencia);
}

/**
 * Monta status da auditoria MEI (guia DAS + parcelamentos cadastrados).
 * @param {{ empresaId: number, competencia: string, entregas: Map, parcEstado: object, empresa?: object }} opts
 */
function statusAuditoriaMeiFromCache({
  empresaId,
  competencia,
  entregas,
  parcEstado,
  parcRows,
  empresa,
}) {
  const entregasMap = mapEntregasPorTipo(entregas);
  const okGuia = guiaOk(empresaId, competencia, entregasMap);
  const entregaDas = entregasMap.get('das');
  const arquivoGuia = resolverArquivoFisico(empresaId, competencia, entregaDas?.arquivos);

  const itemGuia = {
    tipo: 'das_guia',
    label: TIPOS_DOC.das_guia.label,
    obrigatorio: true,
    aplica: true,
    ok: okGuia,
    feito: okGuia,
    feitoEm: entregaDas?.feito_em || null,
    observacao: entregaDas?.observacao || (okGuia ? 'Guia DAS MEI arquivada' : 'Guia DAS MEI pendente'),
    origem: entregaDas?.arquivos?.validacao?.metodo || (okGuia ? 'pgmei' : null),
    validacao: entregaDas?.arquivos?.validacao || null,
    downloadDisponivel: !!(okGuia && arquivoGuia),
    nomeOriginal: entregaDas?.arquivos?.nomeOriginal || null,
    hint: 'Guia PGMEI do mês — gerar via Receita ou anexar PDF (CNPJ e competência conferidos).',
  };

  const parc = parcEstado
    || parcEstadoFromRows(parcRows, competencia)
    || { temCadastro: false, aplica: false, itens: [], itensVigentes: [] };

  const documentosParc = (parc.itens || []).map((item, idx) => {
    const tipoEntrega = empresaParcelamentoService.tipoEntregaParcelamento(item.id);
    const reg = entregasMap.get(tipoEntrega)
      || (idx === 0 ? entregasMap.get('parcelamento') : null);
    const arquivos = reg?.arquivos || {};
    const arquivoFisico = resolverArquivoFisico(empresaId, competencia, arquivos);
    const validado = auditoria.entregaValidada(arquivos);
    const vigente = !!item.vigente;
    const ok = vigente && !!reg?.feito && !!arquivoFisico && validado;
    return {
      tipo: tipoEntrega,
      label: empresaParcelamentoService.labelParcelamento(item),
      aplica: vigente,
      ok: vigente ? ok : true,
      feito: !!reg?.feito,
      feitoEm: reg?.feito_em || null,
      observacao: reg?.observacao || null,
      validacao: arquivos.validacao || null,
      downloadDisponivel: !!(ok && arquivoFisico),
      nomeOriginal: arquivos.nomeOriginal || (arquivoFisico ? path.basename(arquivoFisico) : null),
      parcelamentoId: item.id,
      parcelamentoTipo: item.tipo,
      vigente,
      foraVigencia: !vigente,
      dataInicio: item.data_inicio,
      hint: hintParcelamentoItem(item, competencia),
      valorEsperado: item.valor_parcela,
    };
  });

  const documentosInfo = !parc.temCadastro
    ? [{
      tipo: 'parcelamento_info',
      label: 'Parcelamento',
      aplica: false,
      semCadastro: true,
      ok: true,
      feito: false,
      hint: 'Não existe parcelamento cadastrado nesta empresa. Use “Cadastrar parcelamento” logo abaixo se houver débito parcelado (MEI também pode parcelar).',
    }]
    : [];

  const documentos = aplicarImpedimentos([itemGuia, ...documentosParc, ...documentosInfo], entregasMap, 'mei');
  const pendentes = documentos.filter((d) => d.aplica && !d.ok).map((d) => d.tipo);
  const pendentesLabels = documentos.filter((d) => d.aplica && !d.ok).map((d) => d.label);

  return {
    competencia,
    empresaId,
    podeFechar: pendentes.length === 0,
    pendentes,
    pendentesLabels,
    itens: { das_guia: documentos[0] },
    documentos,
    parcelamentoAplica: parc.aplica,
    parcelamentoCadastrado: parc.temCadastro,
    parcelamentosAtivos: parc.itens,
    empresa: empresa
      ? {
          id: empresa.id,
          razaoSocial: empresa.razao_social,
          nomeFantasia: empresa.nome_fantasia,
          cnpj: empresa.cnpj,
          regime: empresa.regime_tributario,
        }
      : undefined,
  };
}

async function carregarEntregasCompetencia(empresaId, competencia) {
  const r = await pool.query(
    `SELECT tipo, feito, feito_em, arquivos, protocolo, observacao
     FROM empresa_obrigacao_entrega
     WHERE empresa_id = $1 AND competencia = $2`,
    [empresaId, competencia]
  );
  const map = new Map();
  for (const row of r.rows) {
    map.set(row.tipo, {
      ...row,
      arquivos: typeof row.arquivos === 'string' ? JSON.parse(row.arquivos) : row.arquivos,
    });
  }
  return map;
}

async function statusAuditoria(userId, empresaId, ano, mes) {
  const empresa = await assertMeiEmpresa(userId, empresaId);
  if (!empresa) return null;
  const competencia = competenciaParam(ano, mes);
  if (!competencia) {
    const err = new Error('Competência inválida.');
    err.status = 400;
    throw err;
  }
  const [entregas, parcEstado] = await Promise.all([
    carregarEntregasCompetencia(empresaId, competencia),
    empresaParcelamentoService.estadoParcelamento(empresaId, competencia),
  ]);
  const st = statusAuditoriaMeiFromCache({
    empresaId,
    competencia,
    entregas,
    parcEstado,
    empresa,
  });
  return {
    ...st,
    ano: Number(ano),
    mes: Number(mes),
  };
}

async function salvarGuiaPdf(userId, empresa, competencia, pdfBase64, meta = {}) {
  const empresaId = empresa.id;
  const dir = empresaDir(empresaId, competencia);
  fs.mkdirSync(dir, { recursive: true });
  const ano = competencia.slice(0, 4);
  const mes = competencia.slice(4, 6);
  const nomeSalvo = nomeArquivoPadrao(empresa, 'mei-guia', ano, mes, 'pdf', 'guia');
  const fullPath = path.join(dir, nomeSalvo);
  const buf = Buffer.from(String(pdfBase64 || ''), 'base64');
  fs.writeFileSync(fullPath, buf);
  const pathGravado = pathRelativoEntrega(empresaId, competencia, nomeSalvo);

  const arquivos = {
    guia: pathGravado,
    principal: pathGravado,
    nomeOriginal: nomeSalvo,
    enviadoEm: new Date().toISOString(),
    validacao: {
      valido: true,
      erros: [],
      avisos: [],
      metodo: meta.metodo || 'pgmei_serpro',
      validadoEm: new Date().toISOString(),
      extraido: {
        cnpj: String(empresa.cnpj || '').replace(/\D/g, '').slice(0, 14) || null,
        competencia,
      },
    },
    ...(meta.numeroDas ? { numeroDas: meta.numeroDas } : {}),
  };

  await pool.query(
    `INSERT INTO empresa_obrigacao_entrega
       (empresa_id, user_id, competencia, tipo, feito, feito_em, arquivos, protocolo, observacao, atualizado_em)
     VALUES ($1, $2, $3, 'das', true, NOW(), $4::jsonb, $5, $6, NOW())
     ON CONFLICT (empresa_id, competencia, tipo)
     DO UPDATE SET
       feito = true,
       feito_em = NOW(),
       arquivos = EXCLUDED.arquivos,
       protocolo = COALESCE(EXCLUDED.protocolo, empresa_obrigacao_entrega.protocolo),
       observacao = EXCLUDED.observacao,
       user_id = EXCLUDED.user_id,
       atualizado_em = NOW()`,
    [
      empresaId,
      userId,
      competencia,
      JSON.stringify(arquivos),
      meta.numeroDas || null,
      meta.observacao || 'Guia DAS MEI gerada via PGMEI',
    ]
  );

  return { fullPath, filename: nomeSalvo, arquivos };
}

async function gerarGuiaDas(userId, empresaId, ano, mes) {
  const empresa = await assertMeiEmpresa(userId, empresaId);
  if (!empresa) return null;
  const competencia = competenciaParam(ano, mes);
  if (!competencia) {
    const err = new Error('Competência inválida.');
    err.status = 400;
    throw err;
  }

  const serpro = await integraContador.gerarDasMeiPdf(empresa.cnpj, competencia);
  if (!serpro.ok || !serpro.pdf) {
    const err = new Error(serpro.erros?.join(' ') || 'Não foi possível gerar a guia DAS MEI.');
    err.status = 422;
    err.serpro = serpro;
    throw err;
  }

  const salvo = await salvarGuiaPdf(userId, empresa, competencia, serpro.pdf, {
    numeroDas: serpro.numeroDas || null,
    metodo: serpro.mock ? 'pgmei_mock' : 'pgmei_serpro',
    observacao: serpro.mock ? 'Guia DAS MEI simulada (SERPRO_MOCK)' : 'Guia DAS MEI gerada via PGMEI',
  });

  const auditoria = await statusAuditoria(userId, empresaId, ano, mes);
  return {
    ok: true,
    competencia,
    filename: salvo.filename,
    mock: !!serpro.mock,
    auditoria,
  };
}

async function uploadDocumento(userId, empresaId, { ano, mes, tipo, filename, contentBase64 }) {
  const empresa = await assertMeiEmpresa(userId, empresaId);
  if (!empresa) return null;

  const tipoNorm = String(tipo || '').toLowerCase().trim();
  const parcId = empresaParcelamentoService.parseTipoParcelamento(tipoNorm);
  const cfg = TIPOS_DOC[tipoNorm] || (parcId
    ? { label: 'Parcelamento', arquivoKey: 'comprovante', tipoEntrega: tipoNorm }
    : null);

  if (!cfg && !parcId) {
    const err = new Error('Tipo de documento inválido.');
    err.status = 400;
    throw err;
  }
  if (tipoNorm === 'parcelamento') {
    const err = new Error('Cadastre o parcelamento aqui na Auditoria (item Parcelamento) e envie a guia no item correspondente.');
    err.status = 400;
    throw err;
  }

  const competencia = competenciaParam(ano, mes);
  if (!competencia) {
    const err = new Error('Competência inválida.');
    err.status = 400;
    throw err;
  }

  const base64 = String(contentBase64 || '').replace(/^data:[^;]+;base64,/, '');
  if (!base64) {
    const err = new Error('Arquivo vazio.');
    err.status = 400;
    throw err;
  }

  const buf = Buffer.from(base64, 'base64');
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
    const parcEstado = await empresaParcelamentoService.estadoParcelamento(empresaId, competencia);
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
    // guia DAS MEI pelo roteador/validador novo.
    validacao = await auditoria.validar({
      buf,
      filename,
      tipoEsperado: 'das_mei',
      empresa: { cnpj: empresa.cnpj },
      competencia,
    });
  } else {
    validacao = {
      valido: true,
      erros: [],
      avisos: ['Comprovante anexado manualmente na auditoria MEI.'],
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

  const tipoSalvar = parcId
    ? empresaParcelamentoService.tipoEntregaParcelamento(parcId)
    : cfg.tipoEntrega;
  const arquivoKey = parcId ? 'comprovante' : cfg.arquivoKey;
  const ext = extensaoSegura(filename);
  const dir = empresaDir(empresaId, competencia);
  fs.mkdirSync(dir, { recursive: true });
  const nomeSalvo = parcId
    ? `parcelamento-guia-${parcId}-${competencia}${ext}`
    : `${arquivoKey}-${competencia}${ext}`;
  const fullPath = path.join(dir, nomeSalvo);
  fs.writeFileSync(fullPath, buf);
  const pathGravado = pathRelativoEntrega(empresaId, competencia, nomeSalvo);

  const arquivos = {
    [arquivoKey]: pathGravado,
    principal: pathGravado,
    nomeOriginal: filename || nomeSalvo,
    enviadoEm: new Date().toISOString(),
    validacao,
    ...(parcId ? { parcelamentoId: parcId, parcelamentoTipo: parcItem?.tipo } : {}),
  };

  const labelObs = parcId
    ? empresaParcelamentoService.labelParcelamento(parcItem)
    : (cfg.label || tipoNorm);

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
      `${labelObs} anexado e validado na auditoria MEI`,
    ]
  );

  return statusAuditoria(userId, empresaId, ano, mes);
}

async function baixarDocumentoAuditoria(userId, empresaId, ano, mes, tipo) {
  const empresa = await assertMeiEmpresa(userId, empresaId);
  if (!empresa) return null;

  const tipoNorm = String(tipo || '').toLowerCase().trim();
  const parcId = empresaParcelamentoService.parseTipoParcelamento(tipoNorm);
  const cfg = TIPOS_DOC[tipoNorm];
  if (!cfg && !parcId) {
    const err = new Error('Tipo de documento inválido.');
    err.status = 400;
    throw err;
  }

  const competencia = competenciaParam(ano, mes);
  const entregas = await carregarEntregasCompetencia(empresaId, competencia);
  const tipoEntrega = parcId
    ? empresaParcelamentoService.tipoEntregaParcelamento(parcId)
    : cfg.tipoEntrega;
  const entrega = entregas.get(tipoEntrega)
    || (parcId ? entregas.get('parcelamento') : null);
  const fullPath = resolverArquivoFisico(empresaId, competencia, entrega?.arquivos);
  if (!fullPath) {
    const err = new Error('Arquivo não encontrado.');
    err.status = 404;
    throw err;
  }

  return {
    fullPath,
    filename: path.basename(fullPath),
    contentType: contentTypeArquivo(fullPath),
  };
}

async function emitirCcmei(userId, empresaId) {
  const empresa = await assertMeiEmpresa(userId, empresaId);
  if (!empresa) return null;
  const serpro = await integraContador.emitirCcmeiPdf(empresa.cnpj);
  if (!serpro.ok || !serpro.pdf) {
    const err = new Error(serpro.erros?.join(' ') || 'Não foi possível emitir o CCMEI.');
    err.status = 422;
    err.serpro = serpro;
    throw err;
  }
  const nome = nomeArquivoPadrao(empresa, 'mei-ccmei', new Date().getFullYear(), null, 'pdf', 'ccmei');
  return {
    ok: true,
    filename: nome,
    pdfBase64: serpro.pdf,
    mock: !!serpro.mock,
  };
}

async function consultarDasn(userId, empresaId, ano) {
  const empresa = await assertMeiEmpresa(userId, empresaId);
  if (!empresa) return null;
  const anoNum = Number(ano);
  if (!anoNum) {
    const err = new Error('Ano inválido.');
    err.status = 400;
    throw err;
  }
  const serpro = await integraContador.consultarUltimaDasnMei(empresa.cnpj, anoNum);
  const comp = competenciaAnual(anoNum);
  const entregas = await carregarEntregasCompetencia(empresaId, comp);
  const entrega = entregas.get('dasn');
  return {
    ano: anoNum,
    competencia: comp,
    serpro: serpro.dadosParsed || null,
    mock: !!serpro.mock,
    arquivado: !!entrega?.feito,
    arquivos: entrega?.arquivos || null,
  };
}

async function transmitirDasn(userId, empresaId, ano, payload = {}) {
  const empresa = await assertMeiEmpresa(userId, empresaId);
  if (!empresa) return null;
  const anoNum = Number(ano);
  if (!anoNum) {
    const err = new Error('Ano inválido.');
    err.status = 400;
    throw err;
  }

  const body = {
    anoCalendario: anoNum,
    ...payload,
  };
  const serpro = await integraContador.transmitirDasnMei(empresa.cnpj, body);
  const comp = competenciaAnual(anoNum);
  const dir = empresaDir(empresaId, comp);
  fs.mkdirSync(dir, { recursive: true });

  const arquivos = { validacao: { metodo: serpro.mock ? 'dasn_mock' : 'dasn_serpro', valido: true } };
  if (serpro.reciboPdf) {
    const nomeRecibo = nomeArquivoPadrao(empresa, 'mei-dasn', anoNum, null, 'pdf', 'recibo');
    const fullPath = path.join(dir, nomeRecibo);
    fs.writeFileSync(fullPath, Buffer.from(serpro.reciboPdf, 'base64'));
    const pathGravado = pathRelativoEntrega(empresaId, comp, nomeRecibo);
    arquivos.recibo = pathGravado;
    arquivos.principal = pathGravado;
  }

  await pool.query(
    `INSERT INTO empresa_obrigacao_entrega
       (empresa_id, user_id, competencia, tipo, feito, feito_em, arquivos, protocolo, observacao, atualizado_em)
     VALUES ($1, $2, $3, 'dasn', true, NOW(), $4::jsonb, $5, $6, NOW())
     ON CONFLICT (empresa_id, competencia, tipo)
     DO UPDATE SET
       feito = true,
       feito_em = NOW(),
       arquivos = EXCLUDED.arquivos,
       protocolo = COALESCE(EXCLUDED.protocolo, empresa_obrigacao_entrega.protocolo),
       observacao = EXCLUDED.observacao,
       user_id = EXCLUDED.user_id,
       atualizado_em = NOW()`,
    [
      empresaId,
      userId,
      comp,
      JSON.stringify(arquivos),
      serpro.numeroDeclaracao || null,
      serpro.mock ? 'DASN-SIMEI simulada (SERPRO_MOCK)' : 'DASN-SIMEI transmitida',
    ]
  );

  return {
    ok: true,
    ano: anoNum,
    mock: !!serpro.mock,
    numeroDeclaracao: serpro.numeroDeclaracao || null,
    consulta: await consultarDasn(userId, empresaId, anoNum),
  };
}

module.exports = {
  TIPOS_DOC,
  statusAuditoria,
  statusAuditoriaMeiFromCache,
  parcEstadoFromRows,
  gerarGuiaDas,
  uploadDocumento,
  baixarDocumentoAuditoria,
  emitirCcmei,
  consultarDasn,
  transmitirDasn,
  competenciaParam,
  competenciaAnual,
};
