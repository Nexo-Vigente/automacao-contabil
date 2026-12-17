/**
 * DCTFWeb da FOLHA (previdenciária) — pós eventos e-Social (S-1299).
 *
 * Caminho SEPARADO do DCTFWeb fiscal (dctfweb.service.js), de propósito:
 * - a guia previdenciária (INSS/pró-labore) é distinta da fazendária (IRPJ/CSLL/PIS/COFINS);
 * - aqui NÃO há trava de MIT/Lucro Presumido (folha vale para qualquer empregador);
 * - permite (re)transmitir: a DCTFWeb GERAL_MENSAL consolida a folha depois do S-1299.
 *
 * Reaproveita as chamadas Serpro já validadas (CONSXMLDECLARACAO38 → TRANSDECLARACAO310
 * → CONSRECIBO32 → GERARGUIA31), que operam por competência na categoria GERAL_MENSAL.
 *
 * ⚠️ Integração que só confirma no envio real (igual o MIT): testar com o S-1299 transmitido.
 */
const fs = require('fs');
const path = require('path');
const { pastaEsocialDctfweb } = require('../../utils/pastas-cliente');
const { pool } = require('../../config/database');
const empresasService = require('../../services/empresas.service');
const integraContador = require('../serpro/fiscal/integra-contador.service');
const { getConfig } = require('../serpro/fiscal/serpro-config');
const { extractSigningMaterial, signDctfXml } = require('../../utils/dctfXmlSign');
const { pastaDoAmbiente } = require('../../nucleo/ambiente/compartimento-simulado');
const {
  pathRelativoEntrega,
  resolverPathEntrega,
} = require('../../utils/storage-paths');
const {
  DCTF_IDS_SISTEMA_ORIGEM,
  extrairNumeroReciboEntregaDctfXml,
  parseDebitosDctfXml,
  totalDebitosPorOrigem,
} = require('../../utils/dctfXmlParse');

const NOME_GUIA_FOLHA = (competencia) => `dctfweb-folha-inss-darf-${competencia}.pdf`;
const NOME_GUIA_LEGADO = (competencia) => `dctfweb-folha-darf-${competencia}.pdf`;

function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

async function consultarXmlDctfUtf8(cnpj, ano, mes) {
  const xmlResp = await integraContador.consultarXmlDeclaracaoDctf(cnpj, ano, mes);
  const xmlB64 = extrairXmlBase64(xmlResp.dadosParsed);
  if (!xmlB64) return null;
  return Buffer.from(xmlB64, 'base64').toString('utf8');
}

async function obterContextoDeclaracao(empresa, ano, mes, estado) {
  const xmlUtf8 = await consultarXmlDctfUtf8(empresa.cnpj, ano, mes);
  if (!xmlUtf8) return { xmlUtf8: null, numeroRecibo: null, debitos: [], valorFolha: 0 };
  const debitos = parseDebitosDctfXml(xmlUtf8);
  const numeroRecibo = extrairNumeroReciboEntregaDctfXml(xmlUtf8)
    || numeroReciboNumerico(estado?.numero_recibo);
  return {
    xmlUtf8,
    numeroRecibo,
    debitos,
    valorFolha: totalDebitosPorOrigem(debitos, 'esocial'),
  };
}

function caminhoGuiaFolha(dir, competencia) {
  return path.join(dir, NOME_GUIA_FOLHA(competencia));
}

function removerGuiaLegada(dir, competencia) {
  const legado = path.join(dir, NOME_GUIA_LEGADO(competencia));
  if (fs.existsSync(legado)) fs.unlinkSync(legado);
}

async function tentarGerarGuiaSomenteFolha(cnpj, ano, mes, numeroRecibo) {
  const opts = { idsSistemaOrigem: [DCTF_IDS_SISTEMA_ORIGEM.ESOCIAL] };
  const tentativas = [
    () => integraContador.gerarGuiaDctf(cnpj, ano, mes, numeroRecibo, opts),
    () => integraContador.gerarGuiaDctf(cnpj, ano, mes, undefined, opts),
  ];
  let lastErr;
  for (const fn of tentativas) {
    for (let i = 0; i < 2; i += 1) {
      try {
        return await fn();
      } catch (err) {
        lastErr = err;
        if (/erro interno|inesperada/i.test(String(err.message || '')) && i === 0) {
          await sleep(2500);
          continue;
        }
        break;
      }
    }
  }
  const msg = String(lastErr?.message || 'Falha ao gerar guia DCTFWeb.');
  const e = new Error(
    /erro interno|inesperada/i.test(msg)
      ? `${msg} O Serpro pode estar instável ou a guia unificada já foi emitida antes. Aguarde 2–3 minutos e tente de novo. Se persistir, use o portal DCTFWeb → Resumo de Vinculações → marque só INSS → Emitir DARF.`
      : msg,
  );
  e.status = lastErr?.status || 502;
  throw e;
}

function competenciaParam(ano, mes) {
  const y = Number(ano);
  const m = Number(mes);
  if (!y || m < 1 || m > 12) return null;
  return `${y}${String(m).padStart(2, '0')}`;
}

/** Aceita AAAAMM ou AAAA-MM (esocial_eventos guarda com hífen). */
function normalizarCompetencia(raw) {
  const s = String(raw || '').trim();
  const m = s.match(/^(\d{4})-?(\d{2})$/);
  if (!m) return null;
  const mes = Number(m[2]);
  if (mes < 1 || mes > 12) return null;
  return `${m[1]}${m[2]}`;
}

function extrairXmlBase64(d) {
  return d ? (d.XMLStringBase64 || d.xmlStringBase64 || d.xml || null) : null;
}
function extrairNumeroRecibo(d) {
  return d ? (d.NumeroRecibo || d.numeroReciboEntrega || d.numeroRecibo || d.numRecibo || d.idDeclaracao || null) : null;
}
function extrairPdfBase64(d) {
  return d ? (d.PDFByteArrayBase64 || d.pdf || d.recibo?.pdf || null) : null;
}

function numeroReciboNumerico(val) {
  if (val == null || val === '') return null;
  const raw = String(val).trim();
  if (raw.startsWith('ECAC-') || ehMarcadorS1299(raw)) return null;
  const s = raw.replace(/\D/g, '');
  // Recibo DCTFWeb real tem 10+ dígitos. Evita confundir com competência (202605).
  return s.length >= 10 ? s : null;
}

/** CONSRECIBO32 costuma devolver só o PDF (sem numeroReciboEntrega) quando a declaração veio do e-Social. */
async function sincronizarReciboEcac(empresa, empresaId, ano, mes, competencia, estado) {
  const ctx = await obterContextoDeclaracao(empresa, ano, mes, estado).catch(() => null);
  const numeroReciboXml = ctx?.numeroRecibo || null;

  if (estado?.recibo_path && resolverPathGravado(empresaId, competencia, estado.recibo_path) && estado?.transmitido_em) {
    if (numeroReciboXml && estado.numero_recibo !== numeroReciboXml) {
      await salvarEstado(empresaId, competencia, { numeroRecibo: numeroReciboXml });
    }
    return {
      declaracaoAtiva: true,
      numeroRecibo: numeroReciboXml || numeroReciboNumerico(estado.numero_recibo),
      reciboPath: estado.recibo_path,
      valorFolha: ctx?.valorFolha || 0,
    };
  }

  let recResp;
  try {
    recResp = await integraContador.consultarReciboDctf(
      empresa.cnpj, ano, mes, numeroReciboXml || undefined,
    );
  } catch (err) {
    if (!numeroReciboXml) {
      const e = new Error(
        'Não foi possível consultar a DCTFWeb no Serpro/e-CAC. Verifique certificado, procuração e se a competência está Ativa no portal.',
      );
      e.status = err.status || 502;
      e.detalhe = err.message;
      throw e;
    }
    recResp = { dadosParsed: null, mock: false, mensagens: [] };
  }

  const pdfB64 = extrairPdfBase64(recResp?.dadosParsed);
  const numeroRecibo = numeroReciboXml
    || numeroReciboNumerico(extrairNumeroRecibo(recResp?.dadosParsed));

  if (!pdfB64 && !numeroRecibo) {
    const e = new Error(
      'DCTFWeb desta competência não encontrada no e-CAC. Se o S-1299 acabou de fechar, aguarde alguns minutos ou use o portal DCTFWeb.',
    );
    e.status = 404;
    throw e;
  }

  const reciboPath = pdfB64
    ? salvarPdf(empresaId, competencia, `dctfweb-folha-recibo-${competencia}.pdf`, pdfB64)
    : estado?.recibo_path || null;
  const transmitidoEm = new Date().toISOString();
  const marcador = numeroRecibo || `ECAC-${competencia}`;

  await salvarEstado(empresaId, competencia, {
    numeroRecibo: marcador,
    transmitidoEm,
    reciboPath,
  });

  return {
    declaracaoAtiva: true,
    numeroRecibo,
    marcador,
    reciboPath,
    valorFolha: ctx?.valorFolha || 0,
    mock: !!recResp?.mock,
  };
}

function materialEscritorio() {
  const cfg = getConfig();
  const pfx = cfg.certPfxBuffer
    || (cfg.certPath && fs.existsSync(cfg.certPath) ? fs.readFileSync(cfg.certPath) : null);
  if (!pfx || !cfg.certPassword) {
    const err = new Error('Certificado Serpro do escritório não configurado.');
    err.status = 503;
    throw err;
  }
  return extractSigningMaterial(pfx, cfg.certPassword);
}

function storageRoot() {
  return pastaDoAmbiente(pastaEsocialDctfweb());
}

function storageDir(empresaId, competencia) {
  const dir = path.join(storageRoot(), String(empresaId), competencia);
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}

function salvarPdf(empresaId, competencia, nome, pdfB64) {
  if (!pdfB64) return null;
  const dir = storageDir(empresaId, competencia);
  const full = path.join(dir, nome);
  fs.writeFileSync(full, Buffer.from(pdfB64, 'base64'));
  return pathRelativoEntrega(empresaId, competencia, nome);
}

function resolverPathGravado(empresaId, competencia, gravado) {
  return resolverPathEntrega(storageRoot(), empresaId, competencia, gravado);
}

async function assertEmpresa(userId, empresaId) {
  const empresa = await empresasService.buscarPorId(empresaId, userId);
  return empresa || null;
}

async function getEstado(empresaId, competencia) {
  const r = await pool.query(
    `SELECT competencia, numero_recibo, transmitido_em, recibo_path, guia_path
     FROM esocial_dctfweb_folha WHERE empresa_id = $1 AND competencia = $2`,
    [empresaId, competencia],
  );
  return r.rows[0] || null;
}

async function salvarEstado(empresaId, competencia, patch) {
  await pool.query(
    `INSERT INTO esocial_dctfweb_folha (empresa_id, competencia, numero_recibo, transmitido_em, recibo_path, guia_path, atualizado_em)
     VALUES ($1,$2,$3,$4,$5,$6,NOW())
     ON CONFLICT (empresa_id, competencia) DO UPDATE SET
       numero_recibo = COALESCE(EXCLUDED.numero_recibo, esocial_dctfweb_folha.numero_recibo),
       transmitido_em = COALESCE(EXCLUDED.transmitido_em, esocial_dctfweb_folha.transmitido_em),
       recibo_path = COALESCE(EXCLUDED.recibo_path, esocial_dctfweb_folha.recibo_path),
       guia_path = COALESCE(EXCLUDED.guia_path, esocial_dctfweb_folha.guia_path),
       atualizado_em = NOW()`,
    [empresaId, competencia, patch.numeroRecibo || null, patch.transmitidoEm || null, patch.reciboPath || null, patch.guiaPath || null],
  );
}

function ehMarcadorS1299(numeroRecibo) {
  return /^S1299-/i.test(String(numeroRecibo || '').trim());
}

function formatarDataBr(iso) {
  if (!iso) return null;
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return null;
  const dd = String(d.getDate()).padStart(2, '0');
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  return `${dd}/${mm}/${d.getFullYear()}`;
}

/**
 * Após S-1299 com transDCTFWeb, grava a competência localmente
 * SEM chamada Serpro. O recibo numérico do e-CAC vem depois (sync/abrir tela).
 * Idempotente: se já houver transmitido_em, não sobrescreve.
 */
async function registrarAposS1299(empresaId, competencia, { nrReciboS1299, transmitidoEm } = {}) {
  const comp = normalizarCompetencia(competencia);
  if (!empresaId || !comp) {
    return { ok: false, motivo: 'param' };
  }
  const estado = await getEstado(empresaId, comp);
  if (estado?.transmitido_em) {
    return { ok: true, jaExistia: true, estado };
  }
  const reciboLimpo = String(nrReciboS1299 || '').trim();
  const marcador = reciboLimpo
    ? `S1299-${reciboLimpo}`
    : `S1299-${comp}`;
  const em = transmitidoEm || new Date().toISOString();
  await salvarEstado(empresaId, comp, {
    numeroRecibo: marcador,
    transmitidoEm: em,
  });
  return { ok: true, jaExistia: false, marcador, transmitidoEm: em, competencia: comp };
}

/**
 * Backfill: S-1299 sucesso sem linha em esocial_dctfweb_folha → registra.
 * Idempotente (ON CONFLICT / jaExistia). Sem Serpro.
 */
async function backfillDctfFolhaAposS1299({ dryRun = false } = {}) {
  const r = await pool.query(
    `SELECT e.empresa_id,
            TRIM(e.competencia) AS competencia_raw,
            e.nr_recibo,
            e.consultado_em,
            e.enviado_em,
            e.id
       FROM esocial_eventos e
      WHERE e.passo_id IN ('l2_transmitir', 'l2_consultar')
        AND e.status IN ('sucesso_201', 'com_advertencia')
        AND e.competencia IS NOT NULL
        AND e.nr_recibo IS NOT NULL
        AND TRIM(e.nr_recibo) <> ''
      ORDER BY e.empresa_id, e.competencia, e.consultado_em DESC NULLS LAST, e.id DESC`,
  );
  const vistos = new Set();
  let candidatos = 0;
  let inseridos = 0;
  const linhas = [];
  for (const row of r.rows) {
    const comp = normalizarCompetencia(row.competencia_raw);
    if (!comp) continue;
    const key = `${row.empresa_id}:${comp}`;
    if (vistos.has(key)) continue;
    vistos.add(key);

    const existe = await pool.query(
      `SELECT 1 FROM esocial_dctfweb_folha WHERE empresa_id = $1 AND competencia = $2`,
      [row.empresa_id, comp],
    );
    if (existe.rowCount) continue;

    candidatos += 1;
    const item = {
      empresaId: row.empresa_id,
      competencia: comp,
      nrRecibo: row.nr_recibo,
    };
    if (dryRun) {
      linhas.push({ ...item, dryRun: true });
      continue;
    }
    const res = await registrarAposS1299(row.empresa_id, comp, {
      nrReciboS1299: row.nr_recibo,
      transmitidoEm: row.consultado_em || row.enviado_em || undefined,
    });
    if (res.ok && !res.jaExistia) inseridos += 1;
    linhas.push({ ...item, jaExistia: !!res.jaExistia });
  }
  return { candidatos, inseridos, linhas };
}

/** Busca declaração ativa no e-CAC e sincroniza recibo local. */
async function resolverNumeroReciboDctf(empresa, empresaId, ano, mes, competencia, estado) {
  const sync = await sincronizarReciboEcac(empresa, empresaId, ano, mes, competencia, estado);
  return sync.numeroRecibo || sync.marcador || null;
}

/** Transmite a DCTFWeb (GERAL_MENSAL) — ou sincroniza recibo se já transmitida (ex.: S-1299 transDCTFWeb). */
async function transmitirDctfFolha(userId, empresaId, ano, mes) {
  const empresa = await assertEmpresa(userId, empresaId);
  if (!empresa) { const e = new Error('Empresa não encontrada.'); e.status = 404; throw e; }
  const competencia = competenciaParam(ano, mes);
  if (!competencia) { const e = new Error('Competência inválida.'); e.status = 400; throw e; }

  const estado = await getEstado(empresaId, competencia);
  try {
    const sync = await sincronizarReciboEcac(empresa, empresaId, ano, mes, competencia, estado);
    const atualizado = await getEstado(empresaId, competencia);
    return {
      empresaId,
      competencia,
      transmitidoEm: atualizado?.transmitido_em || new Date().toISOString(),
      numeroRecibo: sync.marcador || sync.numeroRecibo,
      jaTransmitidaEcac: true,
      mock: !!sync.mock,
      reciboDisponivel: !!(atualizado?.recibo_path && resolverPathGravado(empresaId, competencia, atualizado.recibo_path)),
      mensagens: [{ codigo: 'INFO', texto: 'DCTFWeb já consta no e-CAC (ex.: transmitida pelo S-1299). Recibo sincronizado.' }],
    };
  } catch (err) {
    // O botão de sincronizar não pode retransmitir um fechamento já registrado.
    if (estado?.transmitido_em && ehMarcadorS1299(estado.numero_recibo)) throw err;
    if (err.status !== 404) throw err;
  }

  const { privateKeyPem, certPem } = materialEscritorio();

  const xmlResp = await integraContador.consultarXmlDeclaracaoDctf(empresa.cnpj, ano, mes);
  const xmlB64 = extrairXmlBase64(xmlResp.dadosParsed);
  if (!xmlB64) throw new Error('Serpro não retornou XML da DCTFWeb (CONSXMLDECLARACAO38). A folha já foi recepcionada (S-1299)?');

  const xmlUtf8 = Buffer.from(xmlB64, 'base64').toString('utf8');
  const xmlAssinado = signDctfXml(xmlUtf8, { privateKeyPem, certPem });
  const xmlAssinadoB64 = Buffer.from(xmlAssinado, 'utf8').toString('base64');

  let transResp;
  try {
    transResp = await integraContador.transmitirDeclaracaoDctf(empresa.cnpj, ano, mes, xmlAssinadoB64);
  } catch (err) {
    if (/ja_transmitida|TRANS11/i.test(String(err.message || ''))) {
      const sync = await sincronizarReciboEcac(empresa, empresaId, ano, mes, competencia, estado);
      const atualizado = await getEstado(empresaId, competencia);
      return {
        empresaId,
        competencia,
        transmitidoEm: atualizado?.transmitido_em || new Date().toISOString(),
        numeroRecibo: sync.marcador || sync.numeroRecibo,
        jaTransmitidaEcac: true,
        mock: false,
        reciboDisponivel: !!(atualizado?.recibo_path && resolverPathGravado(empresaId, competencia, atualizado.recibo_path)),
        mensagens: [{ codigo: 'INFO', texto: 'DCTFWeb já estava transmitida no e-CAC. Recibo sincronizado.' }],
      };
    }
    throw err;
  }

  const numeroRecibo = numeroReciboNumerico(extrairNumeroRecibo(transResp.dadosParsed));
  const reciboResp = await integraContador.consultarReciboDctf(
    empresa.cnpj, ano, mes, numeroRecibo || undefined,
  );
  const reciboPath = salvarPdf(empresaId, competencia, `dctfweb-folha-recibo-${competencia}.pdf`, extrairPdfBase64(reciboResp.dadosParsed));
  const transmitidoEm = new Date().toISOString();
  const marcador = numeroRecibo || `ECAC-${competencia}`;

  await salvarEstado(empresaId, competencia, { numeroRecibo: marcador, transmitidoEm, reciboPath });

  return {
    empresaId, competencia, transmitidoEm,
    numeroRecibo: marcador,
    mock: !!(xmlResp.mock || transResp.mock),
    reciboDisponivel: !!reciboPath,
    mensagens: [...(transResp.mensagens || []), ...(reciboResp.mensagens || [])],
  };
}

/** Gera a guia DARF previdenciária (GERARGUIA31) — somente débitos eSocial (INSS/pró-labore). */
async function gerarGuiaDctfFolha(userId, empresaId, ano, mes) {
  const empresa = await assertEmpresa(userId, empresaId);
  if (!empresa) { const e = new Error('Empresa não encontrada.'); e.status = 404; throw e; }
  const competencia = competenciaParam(ano, mes);
  const estado = await getEstado(empresaId, competencia);
  const sync = await sincronizarReciboEcac(empresa, empresaId, ano, mes, competencia, estado);
  const ctx = await obterContextoDeclaracao(empresa, ano, mes, estado);
  const numeroRecibo = sync.numeroRecibo || ctx.numeroRecibo || null;

  const guiaResp = await tentarGerarGuiaSomenteFolha(empresa.cnpj, ano, mes, numeroRecibo);
  const guiaPdfB64 = extrairPdfBase64(guiaResp.dadosParsed);
  if (!guiaPdfB64) throw new Error('Serpro não retornou o PDF da guia DARF previdenciária (GERARGUIA31).');

  const dir = storageDir(empresaId, competencia);
  const guiaPath = salvarPdf(empresaId, competencia, NOME_GUIA_FOLHA(competencia), guiaPdfB64);
  if (!guiaPath) throw new Error('Não foi possível salvar o PDF da guia DARF previdenciária.');
  removerGuiaLegada(dir, competencia);
  if (numeroRecibo) {
    await salvarEstado(empresaId, competencia, { numeroRecibo, guiaPath });
  } else {
    await salvarEstado(empresaId, competencia, { guiaPath });
  }

  return {
    empresaId,
    competencia,
    guiaDisponivel: true,
    guiaSomenteFolha: true,
    valorFolha: ctx.valorFolha || sync.valorFolha || 0,
    numeroRecibo,
    mock: !!guiaResp.mock,
    mensagens: guiaResp.mensagens || [],
  };
}

async function statusDctfFolha(userId, empresaId, ano, mes) {
  const empresa = await assertEmpresa(userId, empresaId);
  if (!empresa) return null;
  const competencia = competenciaParam(ano, mes);
  let estado = await getEstado(empresaId, competencia);
  let valorFolha = 0;
  let debitosFolha = [];

  try {
    const ctx = await obterContextoDeclaracao(empresa, ano, mes, estado);
    valorFolha = ctx.valorFolha || 0;
    debitosFolha = (ctx.debitos || []).filter((d) => d.origem === 'esocial');
    if (ctx.numeroRecibo && estado?.numero_recibo !== ctx.numeroRecibo) {
      await salvarEstado(empresaId, competencia, { numeroRecibo: ctx.numeroRecibo });
      estado = await getEstado(empresaId, competencia);
    }
  } catch {
    /* XML indisponível */
  }

  if (!estado?.transmitido_em) {
    try {
      await sincronizarReciboEcac(empresa, empresaId, ano, mes, competencia, estado);
      estado = await getEstado(empresaId, competencia);
    } catch {
      /* sem declaração no e-CAC ainda */
    }
  }

  const dir = storageDir(empresaId, competencia);
  const guiaFolhaPath = caminhoGuiaFolha(dir, competencia);
  const guiaLegadaPath = path.join(dir, NOME_GUIA_LEGADO(competencia));
  const guiaSomenteFolha = fs.existsSync(guiaFolhaPath);
  const guiaLegada = fs.existsSync(guiaLegadaPath);

  const viaS1299 = ehMarcadorS1299(estado?.numero_recibo);
  const dataBr = formatarDataBr(estado?.transmitido_em);
  const mensagem = viaS1299
    ? (dataBr
      ? `DCTFWeb transmitida em ${dataBr} pela Receita (S-1299)`
      : 'DCTFWeb transmitida pela Receita (S-1299)')
    : null;

  return {
    empresaId, competencia,
    transmitido: !!(estado?.transmitido_em || estado?.recibo_path),
    transmitidoEm: estado?.transmitido_em || null,
    numeroRecibo: estado?.numero_recibo || null,
    viaS1299,
    mensagem,
    reciboDisponivel: !!(estado?.recibo_path && resolverPathGravado(empresaId, competencia, estado.recibo_path)),
    guiaDisponivel: guiaSomenteFolha,
    guiaSomenteFolha,
    guiaLegadaDisponivel: guiaLegada && !guiaSomenteFolha,
    valorFolha,
    debitosFolha,
  };
}

/** Caminho do PDF (recibo|guia) para download. */
async function caminhoPdf(userId, empresaId, ano, mes, tipo) {
  const empresa = await assertEmpresa(userId, empresaId);
  if (!empresa) return null;
  const competencia = competenciaParam(ano, mes);
  const estado = await getEstado(empresaId, competencia);
  if (tipo === 'guia') {
    const dir = storageDir(empresaId, competencia);
    const folha = caminhoGuiaFolha(dir, competencia);
    if (fs.existsSync(folha)) return folha;
    return null;
  }
  const p = estado?.recibo_path;
  return resolverPathGravado(empresaId, competencia, p);
}

module.exports = {
  transmitirDctfFolha,
  gerarGuiaDctfFolha,
  statusDctfFolha,
  caminhoPdf,
  registrarAposS1299,
  backfillDctfFolhaAposS1299,
  ehMarcadorS1299,
};
