/**
 * Persistência de PGDAS-D transmitido — PDFs em disco + metadados no PostgreSQL.
 */
const fs = require('fs');
const path = require('path');
const { pool } = require('../../config/database');
const integraContador = require('./fiscal/integra-contador.service');
const empresasService = require('../../services/empresas.service');
const { nomeGuiaDas } = require('../../utils/nomeArquivoFiscal');
const { parseReceitaFromPgdasText } = require('../../utils/pgdasReceitaParser');
const logger = require('../../utils/logger');
const { pastaDoAmbiente } = require('../../nucleo/ambiente/compartimento-simulado');

let pdfParse;
try {
  pdfParse = require('pdf-parse');
} catch {
  pdfParse = null;
}

function num(v) {
  const n = Number(v);
  return Number.isNaN(n) ? 0 : n;
}

function storageRoot() {
  return pastaDoAmbiente(process.env.PGDAS_STORAGE_DIR || path.join(__dirname, '..', '..', 'storage', 'pgdas'));
}

function empresaDir(empresaId, competencia) {
  return path.join(storageRoot(), String(empresaId), String(competencia));
}

function extractPdfBase64(src) {
  if (!src) return null;
  if (typeof src === 'string') return src;
  if (typeof src === 'object' && src.pdf) return extractPdfBase64(src.pdf);
  return null;
}

function writePdf(dir, filename, base64) {
  const b64 = extractPdfBase64(base64);
  if (!b64) return null;
  fs.mkdirSync(dir, { recursive: true });
  const full = path.join(dir, filename);
  fs.writeFileSync(full, Buffer.from(b64, 'base64'));
  return full;
}

function writeJson(dir, filename, data) {
  fs.mkdirSync(dir, { recursive: true });
  const full = path.join(dir, filename);
  fs.writeFileSync(full, JSON.stringify(data, null, 2), 'utf8');
  return full;
}

function sanitizeForJson(obj) {
  if (!obj || typeof obj !== 'object') return obj;
  const copy = { ...obj };
  if (copy.recibo?.pdf) copy.recibo = { ...copy.recibo, pdf: '[arquivo]' };
  if (copy.declaracao?.pdf) copy.declaracao = { ...copy.declaracao, pdf: '[arquivo]' };
  if (copy.das?.pdf) copy.das = { ...copy.das, pdf: '[arquivo]' };
  if (copy.das?.docArrecadacaoPdfB64) {
    copy.das = { ...copy.das, docArrecadacaoPdfB64: '[arquivo]' };
  }
  return copy;
}

function extrairNumeroDas(dasResp) {
  if (!dasResp) return null;
  const fromDados = integraContador.extrairNumeroDasDados(dasResp.das || dasResp);
  if (fromDados) return fromDados;
  const d = dasResp.das || {};
  return (
    d.numeroDas ||
    d.numeroDocumento ||
    d.numero_das ||
    d.documento?.numeroDas ||
    null
  );
}

function salvarRespostaGuiaDas(dir, dasResp, arquivos) {
  if (!dasResp) return;
  // Preserva PDF base64 para reprocessamento offline (sanitize só na resposta da transmissão).
  writeJson(dir, 'guia-das-resposta.json', dasResp);
  arquivos.guiaResposta = path.join(dir, 'guia-das-resposta.json');
}

/**
 * Salva recibo, declaração, payload e (se houver tributo) tenta gerar guia DAS.
 */
async function registrarTransmissao({
  userId,
  empresaId,
  empresa,
  periodoApuracao,
  body,
  payload,
  resultado,
  memoriaCalculo,
  dasPreGerado,
}) {
  if (!resultado?.transmitido) return null;

  const competencia = String(periodoApuracao || '').replace(/\D/g, '').slice(0, 6);
  if (competencia.length !== 6) {
    throw new Error('Competência inválida para auditoria PGDAS.');
  }

  const dir = empresaDir(empresaId, competencia);
  const receitaPa = num(body?.receitaInterno) + num(body?.receitaExterno);
  const valoresDevidos = Array.isArray(resultado.valoresDevidos) ? resultado.valoresDevidos : [];
  const totalDevido = valoresDevidos.reduce((s, v) => s + num(v.valor), 0);
  const semMovimento = !!body?.semAtividade || (receitaPa <= 0 && totalDevido <= 0);

  let numeroDeclaracao =
    resultado.idDeclaracao ||
    resultado.numeroDeclaracao ||
    resultado.dados?.numeroDeclaracao ||
    resultado.dados?.idDeclaracao ||
    null;

  let numeroDas = null;
  let dasErro = null;
  let dasResp = null;
  let guiaDasPdf = null;

  // Guia DAS — usa resultado já obtido na transmissão (prioridade) ou chama GERARDAS12 aqui.
  if (totalDevido > 0.009 && empresa?.cnpj) {
    if (dasPreGerado?.erro) {
      dasErro = dasPreGerado.erro;
      const m = String(dasErro).match(/n[ºo°]\s*(\d{14,20})/i);
      if (m) numeroDas = m[1];
      logger.warn('PGDAS_ARQ_DAS', `${empresaId}/${competencia}: ${dasErro}`);
    } else if (dasPreGerado?.das != null || dasPreGerado?.periodoApuracao) {
      dasResp = dasPreGerado;
      numeroDas = extrairNumeroDas(dasResp);
      guiaDasPdf = integraContador.extrairPdfBase64Das(dasResp);
      if (!guiaDasPdf && dasPreGerado.pdfExtraido === false) {
        dasErro =
          dasPreGerado.aviso ||
          'Serpro retornou 200, mas o PDF da guia não foi extraído — resposta salva para reprocessamento.';
        logger.warn('PGDAS_ARQ_DAS_PARSE', `${empresaId}/${competencia}: ${dasErro}`);
      }
    } else if (!dasPreGerado) {
      try {
        dasResp = await integraContador.gerarDasSimples(empresa.cnpj, competencia);
        numeroDas = extrairNumeroDas(dasResp);
        guiaDasPdf = integraContador.extrairPdfBase64Das(dasResp);
      } catch (err) {
        dasErro = err.message || 'Falha ao gerar guia DAS após transmissão.';
        const m = String(dasErro).match(/n[ºo°]\s*(\d{14,20})/i);
        if (m) numeroDas = m[1];
        logger.warn('PGDAS_ARQ_DAS', `${empresaId}/${competencia}: ${dasErro}`);
      }
    }
  }

  let reciboB64 = extractPdfBase64(resultado.recibo);
  let declB64 = extractPdfBase64(resultado.declaracao);

  if ((!reciboB64 || !declB64) && empresa?.cnpj) {
    try {
      const docs = await integraContador.consultarUltimaDeclaracaoReciboPgdas(empresa.cnpj, competencia);
      numeroDeclaracao = numeroDeclaracao || docs.numeroDeclaracao;
      reciboB64 = reciboB64 || extractPdfBase64(docs.recibo);
      declB64 = declB64 || extractPdfBase64(docs.declaracao);
    } catch (err) {
      logger.warn('PGDAS_ARQ_REFETCH', `${empresaId}/${competencia}: ${err.message}`);
    }
  }

  const arquivos = {};
  const reciboPath = writePdf(dir, `recibo-${competencia}.pdf`, reciboB64);
  const declPath = writePdf(dir, `declaracao-${competencia}.pdf`, declB64);
  if (reciboPath) arquivos.recibo = reciboPath;
  if (declPath) arquivos.declaracao = declPath;

  if (dasResp) {
    salvarRespostaGuiaDas(dir, dasResp, arquivos);
  }
  if (!guiaDasPdf && arquivos.guiaResposta) {
    const reprocessado = lerPdfGuiaDaRespostaSalva(arquivos);
    if (reprocessado) {
      guiaDasPdf = reprocessado.toString('base64');
      numeroDas = numeroDas || extrairNumeroDas(dasResp);
      dasErro = null;
    }
  }
  if (guiaDasPdf) {
    const dasPath = writePdf(
      dir,
      numeroDas ? `guia-das-${numeroDas}.pdf` : `guia-das-${competencia}.pdf`,
      guiaDasPdf
    );
    if (dasPath) arquivos.guiaDas = dasPath;
  }
  if (dasErro) {
    writeJson(dir, 'guia-das-erro.json', { erro: dasErro, em: new Date().toISOString() });
    arquivos.guiaErro = path.join(dir, 'guia-das-erro.json');
  }

  writeJson(dir, 'payload-enviado.json', payload);
  writeJson(dir, 'memoria-calculo.json', memoriaCalculo || null);
  writeJson(
    dir,
    'resposta-serpro.json',
    sanitizeForJson({
      ...resultado,
      memoriaCalculo: undefined,
    })
  );
  arquivos.payload = path.join(dir, 'payload-enviado.json');
  arquivos.memoria = path.join(dir, 'memoria-calculo.json');
  arquivos.resposta = path.join(dir, 'resposta-serpro.json');
  arquivos.pasta = dir;

  const insert = await pool.query(
    `INSERT INTO empresa_pgdas_transmissao (
       empresa_id, user_id, competencia, numero_declaracao, tipo_declaracao,
       sem_movimento, receita_pa, total_devido, numero_das,
       payload_enviado, resposta_serpro, memoria_calculo, valores_devidos,
       arquivos, das_erro, transmitido_em
     ) VALUES (
       $1, $2, $3, $4, $5,
       $6, $7, $8, $9,
       $10::jsonb, $11::jsonb, $12::jsonb, $13::jsonb,
       $14::jsonb, $15, COALESCE($16::timestamptz, NOW())
     )
     RETURNING id, transmitido_em`,
    [
      empresaId,
      userId,
      competencia,
      numeroDeclaracao ? String(numeroDeclaracao) : null,
      Number(body?.tipoDeclaracao) || 1,
      semMovimento,
      receitaPa,
      totalDevido,
      numeroDas ? String(numeroDas) : null,
      JSON.stringify(payload || {}),
      JSON.stringify(sanitizeForJson(resultado)),
      JSON.stringify(memoriaCalculo || {}),
      JSON.stringify(valoresDevidos),
      JSON.stringify(arquivos),
      dasErro,
      resultado.dataHoraTransmissao || resultado.processadoEm || null,
    ]
  );

  const obs = semMovimento
    ? 'PGDAS sem movimento'
    : numeroDas
      ? 'Declarado + guia DAS salva'
      : dasErro
        ? `Declarado; guia: ${dasErro.slice(0, 200)}`
        : 'Declarado';

  try {
    const obrigacoesMesService = require('./obrigacoes-mes.service');
    await obrigacoesMesService.atualizarEntrega(userId, empresaId, {
      competencia,
      tipo: 'das',
      feito: true,
      protocolo: String(numeroDeclaracao || competencia),
      observacao: obs,
    });
  } catch (err) {
    logger.warn('PGDAS_ARQ_OBRIG', `${empresaId}/${competencia}: ${err.message}`);
  }

  return {
    id: insert.rows[0].id,
    transmitidoEm: insert.rows[0].transmitido_em,
    numeroDeclaracao,
    numeroDas,
    semMovimento,
    totalDevido,
    arquivos,
    dasErro,
    guiaDas: guiaDasPdf
      ? {
          pdf: guiaDasPdf,
          numeroDas: numeroDas ? String(numeroDas) : null,
          nomeArquivo: nomeGuiaDas(empresa, competencia),
        }
      : null,
  };
}

async function buscarTransmissaoPorCompetencia(userId, empresaId, competencia) {
  const pa = String(competencia || '').replace(/\D/g, '').slice(0, 6);
  if (pa.length !== 6) return null;

  const empresa = await empresasService.buscarPorId(empresaId, userId);
  if (!empresa) return null;

  const r = await pool.query(
    `SELECT numero_das, arquivos, das_erro, total_devido, sem_movimento
     FROM empresa_pgdas_transmissao
     WHERE empresa_id = $1 AND competencia = $2
     ORDER BY transmitido_em DESC
     LIMIT 1`,
    [empresaId, pa]
  );
  if (!r.rows.length) return { empresa, row: null };
  return { empresa, row: r.rows[0] };
}

function parseArquivosJson(arquivosJson) {
  if (!arquivosJson) return {};
  return typeof arquivosJson === 'string' ? JSON.parse(arquivosJson) : arquivosJson;
}

function lerGuiaDasDoDisco(arquivosJson) {
  const arquivos = parseArquivosJson(arquivosJson);
  const guiaPath = arquivos.guiaDas;
  if (!guiaPath || !fs.existsSync(guiaPath)) return null;
  return fs.readFileSync(guiaPath);
}

function lerPdfGuiaDaRespostaSalva(arquivosJson) {
  const arquivos = parseArquivosJson(arquivosJson);
  const respPath = arquivos.guiaResposta;
  if (!respPath || !fs.existsSync(respPath)) return null;
  try {
    const data = JSON.parse(fs.readFileSync(respPath, 'utf8'));
    const pdfB64 = integraContador.extrairPdfBase64Das(data);
    if (!pdfB64 || !String(pdfB64).startsWith('JVBER')) return null;
    return Buffer.from(pdfB64, 'base64');
  } catch {
    return null;
  }
}

async function marcarDasQuitadoSemGuia(empresaId, competencia, row, dir, arquivosUpdate, numeroDas) {
  const payload =
    typeof row?.payload_enviado === 'string'
      ? JSON.parse(row.payload_enviado)
      : { ...(row?.payload_enviado || {}) };
  payload.dasQuitado = true;

  if (arquivosUpdate.guiaErro && fs.existsSync(arquivosUpdate.guiaErro)) {
    try {
      fs.unlinkSync(arquivosUpdate.guiaErro);
    } catch {
      /* ignore */
    }
    delete arquivosUpdate.guiaErro;
  }

  await pool.query(
    `UPDATE empresa_pgdas_transmissao
     SET arquivos = $3::jsonb,
         das_erro = NULL,
         numero_das = COALESCE(numero_das, $4),
         payload_enviado = $5::jsonb
     WHERE empresa_id = $1 AND competencia = $2`,
    [
      empresaId,
      competencia,
      JSON.stringify(arquivosUpdate),
      numeroDas ? String(numeroDas) : null,
      JSON.stringify(payload),
    ]
  );
}

async function tratarRecusaGeracaoGuiaDas({
  empresaId,
  competencia,
  cnpj,
  row,
  dir,
  arquivosUpdate,
  motivo,
  dasResp,
}) {
  const texto = motivo || integraContador.mensagemTextoSerpro(dasResp);
  if (!integraContador.isRecusaSemValorDevidoDas(texto)) return null;

  let numeroDas = row?.numero_das ? String(row.numero_das) : null;
  try {
    const painel = await integraContador.consultarPainelDasSimples(cnpj, competencia.slice(0, 4));
    const comp = (painel.competencias || []).find((c) => c.periodoApuracao === competencia);
    if (comp?.numeroDas) numeroDas = String(comp.numeroDas);
    if (comp?.status === 'pago' || comp?.pago) {
      await marcarDasQuitadoSemGuia(empresaId, competencia, row, dir, arquivosUpdate, numeroDas);
      const err = new Error(
        'DAS quitado — o Serpro não emite nova guia (MSG_E0139). Use o extrato Serpro como comprovante.'
      );
      err.status = 404;
      err.dasQuitado = true;
      throw err;
    }
  } catch (err) {
    if (err.dasQuitado) throw err;
    logger.warn('PGDAS_DAS_QUITADO', `${empresaId}/${competencia}: ${err.message}`);
  }

  await marcarDasQuitadoSemGuia(empresaId, competencia, row, dir, arquivosUpdate, numeroDas);
  const err = new Error(
    texto ||
      'Serpro informou que não há valor devido para gerar nova guia DAS neste período (MSG_E0139).'
  );
  err.status = 404;
  err.dasQuitado = true;
  throw err;
}

/** Baixa guia DAS salva na transmissão ou tenta emitir 1ª via no Serpro. */
async function baixarGuiaDas(userId, empresaId, periodoApuracao) {
  const competencia = String(periodoApuracao || '').replace(/\D/g, '').slice(0, 6);
  if (competencia.length !== 6) {
    const err = new Error('Período inválido (use AAAAMM).');
    err.status = 400;
    throw err;
  }

  const found = await buscarTransmissaoPorCompetencia(userId, empresaId, competencia);
  if (!found?.empresa) return null;

  const { empresa, row } = found;
  const nomeArquivo = nomeGuiaDas(empresa, competencia);

  if (row) {
    const buffer = lerGuiaDasDoDisco(row.arquivos) || lerPdfGuiaDaRespostaSalva(row.arquivos);
    if (buffer) {
      return {
        buffer,
        filename: nomeArquivo,
        origem: 'storage',
        numeroDas: row.numero_das ? String(row.numero_das) : null,
      };
    }
  }

  if (row && (Number(row.total_devido) <= 0.009 || row.sem_movimento)) {
    const err = new Error('Este período não possui tributo a pagar — não há guia DAS.');
    err.status = 404;
    throw err;
  }

  const dir = empresaDir(empresaId, competencia);
  const arquivosUpdate =
    typeof row?.arquivos === 'string' ? JSON.parse(row.arquivos) : { ...(row?.arquivos || {}) };

  let dasResp;
  try {
    dasResp = await integraContador.gerarDasSimples(empresa.cnpj, competencia, null, {
      semRetry: true,
    });
  } catch (err) {
    if (integraContador.isRecusaSemValorDevidoDas(err.message)) {
      await tratarRecusaGeracaoGuiaDas({
        empresaId,
        competencia,
        cnpj: empresa.cnpj,
        row,
        dir,
        arquivosUpdate,
        motivo: err.message,
        dasResp: null,
      });
    }
    throw err;
  }

  const pdfB64 = integraContador.extrairPdfBase64Das(dasResp);
  const numeroDas = extrairNumeroDas(dasResp);

  salvarRespostaGuiaDas(dir, dasResp, arquivosUpdate);

  if (!pdfB64) {
    const msgNegocio = integraContador.mensagemTextoSerpro(dasResp);
    if (integraContador.isRecusaSemValorDevidoDas(msgNegocio) || integraContador.isRecusaSemValorDevidoDas(dasResp?.aviso)) {
      await tratarRecusaGeracaoGuiaDas({
        empresaId,
        competencia,
        cnpj: empresa.cnpj,
        row,
        dir,
        arquivosUpdate,
        motivo: msgNegocio || dasResp?.aviso,
        dasResp,
      });
    }

    const err = new Error(
      dasResp?.aviso ||
        msgNegocio ||
        'Serpro aceitou a emissão, mas o PDF da guia não foi extraído. Resposta salva em guia-das-resposta.json.'
    );
    err.status = 502;
    if (row) {
      writeJson(dir, 'guia-das-erro.json', { erro: err.message, em: new Date().toISOString() });
      arquivosUpdate.guiaErro = path.join(dir, 'guia-das-erro.json');
      await pool.query(
        `UPDATE empresa_pgdas_transmissao
         SET arquivos = $3::jsonb, das_erro = $4
         WHERE empresa_id = $1 AND competencia = $2`,
        [empresaId, competencia, JSON.stringify(arquivosUpdate), err.message]
      );
    }
    throw err;
  }

  const dasPath = writePdf(
    dir,
    numeroDas ? `guia-das-${numeroDas}.pdf` : `guia-das-${competencia}.pdf`,
    pdfB64
  );
  if (dasPath) arquivosUpdate.guiaDas = dasPath;

  if (row) {
    await pool.query(
      `UPDATE empresa_pgdas_transmissao
       SET arquivos = $3::jsonb,
           numero_das = COALESCE(numero_das, $4),
           das_erro = NULL
       WHERE empresa_id = $1 AND competencia = $2`,
      [empresaId, competencia, JSON.stringify(arquivosUpdate), numeroDas ? String(numeroDas) : null]
    );
  }

  return {
    buffer: Buffer.from(pdfB64, 'base64'),
    filename: nomeArquivo,
    origem: row?.numero_das ? 'serpro-recuperacao' : 'serpro',
    numeroDas: numeroDas ? String(numeroDas) : null,
    aviso: row?.numero_das
      ? 'Foi gerada uma nova guia DAS no Serpro para obter o PDF (mesmo débito — pague apenas uma).'
      : null,
  };
}

function metadadosFromDocsSerpro(docs) {
  const receitaInterno = num(docs?.receitaPaCompetenciaInterno);
  const receitaExterno = num(docs?.receitaPaCompetenciaExterno);
  let receitaPa = receitaInterno + receitaExterno;
  if (receitaPa <= 0.009 && docs?.receitaBruta != null) {
    receitaPa = num(docs.receitaBruta);
  }
  const semMovimento = receitaPa <= 0.009;
  return { receitaInterno, receitaExterno, receitaPa, semMovimento };
}

async function buscarReceitaFaturamentoPgdas(empresaId, competencia) {
  const r = await pool.query(
    `SELECT COALESCE(SUM(valor_servico), 0)::float AS total
     FROM empresa_faturamento_notas
     WHERE empresa_id = $1 AND competencia = $2 AND origem = 'pgdas'`,
    [empresaId, competencia]
  );
  return num(r.rows[0]?.total);
}

/** Soma faturamento operacional (XML + manual + PGDAS) — fallback quando Serpro não traz receita. */
async function buscarReceitaFaturamentoOperacional(empresaId, competencia) {
  const r = await pool.query(
    `SELECT COALESCE(SUM(COALESCE(valor_receita, valor_servico)), 0)::float AS total
     FROM empresa_faturamento_notas
     WHERE empresa_id = $1 AND competencia = $2
       AND origem IN ('xml', 'manual', 'pgdas', 'adn', 'nfe', 'nfce', 'sat')
       AND COALESCE(situacao, 'ativa') = 'ativa'
       AND COALESCE(apenas_contabil, false) = false
       AND COALESCE(impacta_faturamento, COALESCE(sentido, 'emitida') = 'emitida') = true`,
    [empresaId, competencia]
  );
  return num(r.rows[0]?.total);
}

async function parseReceitaDeclaracaoPdf(docs) {
  const b64 = extractPdfBase64(docs?.declaracao);
  if (!b64 || !pdfParse) return null;
  try {
    const parsed = await pdfParse(Buffer.from(b64, 'base64'));
    return parseReceitaFromPgdasText(parsed.text || '');
  } catch (err) {
    logger.warn('PGDAS_DECL_PDF_PARSE', err.message);
    return null;
  }
}

async function enriquecerDevidoPainel(cnpj, competencia, meta) {
  if (!cnpj) return meta;
  try {
    const ano = competencia.slice(0, 4);
    const painel = await integraContador.consultarPainelDasSimples(cnpj, ano);
    const comp = (painel.competencias || []).find((c) => c.periodoApuracao === competencia);
    if (!comp) return meta;

    const devido = num(comp.valorDeclarado);
    const out = { ...meta };
    if (devido > 0.009) {
      out.totalDevido = devido;
      out.semMovimento = false;
    }
    if (comp.numeroDas) out.numeroDas = String(comp.numeroDas);
    return out;
  } catch (err) {
    logger.warn('PGDAS_PAINEL_DEVIDO', `${competencia}: ${err.message}`);
    return meta;
  }
}

/** Receita/sem_movimento — Serpro JSON → PDF declaração → faturamento operacional → painel DAS. */
async function resolverMetadadosPgdas(empresaId, competencia, docs, { cnpj } = {}) {
  let meta = metadadosFromDocsSerpro(docs);

  if (meta.receitaPa <= 0.009) {
    const parsed = await parseReceitaDeclaracaoPdf(docs);
    if (parsed?.receitaTotal > 0.009) {
      meta = {
        receitaInterno: parsed.receitaInterno,
        receitaExterno: parsed.receitaExterno,
        receitaPa: parsed.receitaTotal,
        semMovimento: false,
        fonteReceita: parsed.fonte || 'pdf_texto',
      };
    }
  }

  if (meta.receitaPa <= 0.009) {
    const fat = await buscarReceitaFaturamentoOperacional(empresaId, competencia);
    if (fat > 0.009) {
      meta = {
        receitaInterno: fat,
        receitaExterno: 0,
        receitaPa: fat,
        semMovimento: false,
        fonteReceita: 'faturamento_operacional',
      };
    }
  }

  if (meta.receitaPa <= 0.009) {
    const fatPgdas = await buscarReceitaFaturamentoPgdas(empresaId, competencia);
    if (fatPgdas > 0.009) {
      meta = {
        receitaInterno: fatPgdas,
        receitaExterno: 0,
        receitaPa: fatPgdas,
        semMovimento: false,
        fonteReceita: 'faturamento_pgdas',
      };
    }
  }

  meta = await enriquecerDevidoPainel(cnpj, competencia, meta);
  if (meta.totalDevido > 0.009) {
    meta.semMovimento = false;
  }

  return meta;
}

async function atualizarMetadadosPgdasSerpro(empresaId, competencia, docs, cnpj) {
  const existente = await pool.query(
    `SELECT receita_pa, total_devido, sem_movimento, payload_enviado
     FROM empresa_pgdas_transmissao
     WHERE empresa_id = $1 AND competencia = $2
     LIMIT 1`,
    [empresaId, competencia]
  );
  const row = existente.rows[0];
  const isRetroativo = row?.payload_enviado?.retroativo === true;

  if (row && !isRetroativo) {
    const receita = num(row.receita_pa);
    const devido = num(row.total_devido);
    return {
      receitaInterno: receita,
      receitaExterno: 0,
      receitaPa: receita,
      semMovimento: receita <= 0.009 && devido <= 0.009,
      preservado: true,
    };
  }

  let meta = await resolverMetadadosPgdas(empresaId, competencia, docs, { cnpj });
  const devidoExistente = num(row?.total_devido);
  const receitaExistente = num(row?.receita_pa);

  if (devidoExistente > 0.009) {
    meta.semMovimento = false;
    meta.totalDevido = devidoExistente;
    if (meta.receitaPa <= 0.009 && receitaExistente > 0.009) {
      meta.receitaPa = receitaExistente;
      meta.receitaInterno = receitaExistente;
    }
  }

  await pool.query(
    `UPDATE empresa_pgdas_transmissao
     SET receita_pa = $3,
         sem_movimento = $4,
         total_devido = CASE WHEN $6::numeric > 0.009 THEN $6 ELSE total_devido END,
         numero_das = COALESCE($7, numero_das),
         numero_declaracao = COALESCE($5, numero_declaracao)
     WHERE empresa_id = $1 AND competencia = $2`,
    [
      empresaId,
      competencia,
      meta.receitaPa,
      meta.semMovimento,
      docs?.numeroDeclaracao ? String(docs.numeroDeclaracao) : null,
      meta.totalDevido != null ? meta.totalDevido : 0,
      meta.numeroDas || null,
    ]
  );
  return meta;
}

function inferirSemMovimentoPgdasRow(row) {
  if (!row) return true;
  const receita = num(row.receita_pa);
  const devido = num(row.total_devido);
  if (receita > 0.009 || devido > 0.009) return false;
  return !!row.sem_movimento;
}

/** Reconstrói auditoria de PA já transmitido no Serpro. */
async function registrarRetroativo({ userId, empresaId, empresa, periodoApuracao }) {
  const competencia = String(periodoApuracao || '').replace(/\D/g, '').slice(0, 6);
  const existente = await pool.query(
    `SELECT id FROM empresa_pgdas_transmissao WHERE empresa_id = $1 AND competencia = $2 LIMIT 1`,
    [empresaId, competencia]
  );

  const docs = await integraContador.consultarUltimaDeclaracaoReciboPgdas(empresa.cnpj, competencia);

  if (existente.rows.length) {
    await atualizarMetadadosPgdasSerpro(empresaId, competencia, docs, empresa.cnpj);
    return { jaExistia: true, id: existente.rows[0].id };
  }

  const meta = await resolverMetadadosPgdas(empresaId, competencia, docs, { cnpj: empresa.cnpj });
  const valoresDevidos =
    meta.totalDevido > 0.009 ? [{ valor: meta.totalDevido, codigo: 'TOTAL' }] : [];
  const resultado = {
    transmitido: true,
    idDeclaracao: docs.numeroDeclaracao,
    numeroDeclaracao: docs.numeroDeclaracao,
    numeroDas: meta.numeroDas || null,
    recibo: docs.recibo,
    declaracao: docs.declaracao,
    valoresDevidos,
    processadoEm: new Date().toISOString(),
  };

  return registrarTransmissao({
    userId,
    empresaId,
    empresa,
    periodoApuracao: competencia,
    body: {
      tipoDeclaracao: 1,
      semAtividade: meta.semMovimento,
      receitaInterno: meta.receitaInterno,
      receitaExterno: meta.receitaExterno,
    },
    payload: { retroativo: true, periodoApuracao: competencia },
    resultado,
    memoriaCalculo: null,
  });
}

async function buscarUltimaPorCompetencia(empresaIds, competencia) {
  if (!empresaIds?.length) return new Map();
  const r = await pool.query(
    `SELECT DISTINCT ON (empresa_id)
       empresa_id, numero_declaracao, sem_movimento, total_devido, numero_das,
       transmitido_em, arquivos, das_erro
     FROM empresa_pgdas_transmissao
     WHERE competencia = $1 AND empresa_id = ANY($2::int[])
     ORDER BY empresa_id, transmitido_em DESC`,
    [competencia, empresaIds]
  );
  const map = new Map();
  r.rows.forEach((row) => map.set(row.empresa_id, row));
  return map;
}

/** Mapa empresa_id → Set(competencia AAAAMM) para um ano-calendário. */
async function buscarMapaAnoPorEmpresa(empresaIds, ano) {
  const map = new Map();
  if (!empresaIds?.length) return map;
  const y = String(ano || '').replace(/\D/g, '').slice(0, 4);
  if (y.length !== 4) return map;

  const r = await pool.query(
    `SELECT empresa_id, competencia
     FROM empresa_pgdas_transmissao
     WHERE empresa_id = ANY($1::int[]) AND competencia LIKE $2
     ORDER BY competencia`,
    [empresaIds, `${y}%`]
  );
  for (const row of r.rows) {
    if (!map.has(row.empresa_id)) map.set(row.empresa_id, new Set());
    map.get(row.empresa_id).add(String(row.competencia));
  }
  return map;
}

/**
 * Declarações confirmadas pela própria plataforma para compor o painel anual.
 *
 * O cache `das-painel` representa somente a última fotografia recebida do
 * Serpro. Uma transmissão confirmada não pode desaparecer da interface apenas
 * porque essa fotografia é anterior ou porque o endpoint externo está fora.
 */
async function listarTransmissoesAno(empresaId, ano) {
  const y = String(ano || '').replace(/\D/g, '').slice(0, 4);
  if (!empresaId || y.length !== 4) return [];

  const r = await pool.query(
    `SELECT DISTINCT ON (competencia)
       competencia, numero_declaracao, tipo_declaracao, sem_movimento,
       receita_pa, total_devido, numero_das, transmitido_em
     FROM empresa_pgdas_transmissao
     WHERE empresa_id = $1 AND competencia LIKE $2
     ORDER BY competencia, transmitido_em DESC, id DESC`,
    [empresaId, `${y}%`]
  );
  return r.rows;
}

function timestamp(v) {
  if (!v) return 0;
  const n = new Date(v).getTime();
  return Number.isFinite(n) ? n : 0;
}

/** Une a fotografia do Serpro às transmissões locais, sem alterar o cache. */
function mesclarPainelComTransmissoes(painel = {}, transmissoes = []) {
  const externas = Array.isArray(painel?.competencias) ? painel.competencias : [];
  const porCompetencia = new Map(
    externas
      .filter((item) => item?.periodoApuracao)
      .map((item) => [String(item.periodoApuracao), { ...item, origemDados: 'serpro' }])
  );

  for (const row of transmissoes || []) {
    const periodoApuracao = String(row?.competencia || '').replace(/\D/g, '').slice(0, 6);
    if (periodoApuracao.length !== 6) continue;

    const atual = porCompetencia.get(periodoApuracao);
    const local = {
      periodoApuracao,
      competenciaLabel: `${periodoApuracao.slice(4, 6)}/${periodoApuracao.slice(0, 4)}`,
      valorDeclarado: row.total_devido == null ? null : Number(row.total_devido),
      numeroDas: row.numero_das ? String(row.numero_das) : null,
      numeroDeclaracao: row.numero_declaracao ? String(row.numero_declaracao) : null,
      operacao: Number(row.tipo_declaracao) === 2 ? 'Retificadora' : 'Original',
      dataTransmissao: row.transmitido_em || null,
      status: 'declarado',
      statusLabel: row.sem_movimento ? 'Sem DAS' : 'Declarado',
      transmitidaPelaPlataforma: true,
      origemDados: atual ? 'ambos' : 'plataforma',
    };

    if (!atual) {
      porCompetencia.set(periodoApuracao, local);
      continue;
    }

    // A fotografia externa mantém pagamento/situação do DAS. Se a plataforma
    // transmitiu depois dela (ex.: retificadora), seus dados identificadores
    // prevalecem; campos externos de pagamento continuam preservados.
    const localMaisRecente = timestamp(local.dataTransmissao) > timestamp(atual.dataTransmissao);
    const identidade = localMaisRecente
      ? {
          numeroDeclaracao: local.numeroDeclaracao || atual.numeroDeclaracao,
          operacao: local.operacao || atual.operacao,
          dataTransmissao: local.dataTransmissao || atual.dataTransmissao,
          valorDeclarado: local.valorDeclarado ?? atual.valorDeclarado,
          numeroDas: local.numeroDas || atual.numeroDas,
        }
      : {};

    porCompetencia.set(periodoApuracao, {
      ...local,
      ...atual,
      ...identidade,
      transmitidaPelaPlataforma: true,
      origemDados: 'ambos',
    });
  }

  const competencias = [...porCompetencia.values()].sort((a, b) =>
    String(b.periodoApuracao).localeCompare(String(a.periodoApuracao))
  );

  return {
    ...painel,
    competencias,
    totalDeclaradas: competencias.length,
  };
}

async function comporPainelComTransmissoesLocais(empresaId, ano, painel = {}) {
  const transmissoes = await listarTransmissoesAno(empresaId, ano);
  return mesclarPainelComTransmissoes(painel, transmissoes);
}

module.exports = {
  registrarTransmissao,
  registrarRetroativo,
  buscarUltimaPorCompetencia,
  buscarMapaAnoPorEmpresa,
  listarTransmissoesAno,
  mesclarPainelComTransmissoes,
  comporPainelComTransmissoesLocais,
  baixarGuiaDas,
  storageRoot,
  metadadosFromDocsSerpro,
  resolverMetadadosPgdas,
  atualizarMetadadosPgdasSerpro,
  inferirSemMovimentoPgdasRow,
};
