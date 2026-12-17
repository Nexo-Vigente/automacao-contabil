'use strict';

/**
 * S-1000 "novo período": inclusão do Empregador com início escolhido (ex.: mudança de
 * regime Simples → Lucro Presumido a partir de 01/2025) quando o eSocial já tem um S-1000 antigo.
 *
 * Por quê: o portal só oferece "Alterar", e encurtar a validade do período antigo é recusado
 * (erro 750) quando há fechamentos ligados a ele. A inclusão de um período posterior é o
 * caminho pelo webservice. Se o eSocial recusar, nada muda no cadastro.
 *
 * Só Produção, só com confirmação explícita. Grava em esocial_eventos (passo s1000_periodo,
 * competencia = início do novo período) com auditoria, como os demais envios.
 */
const { pool } = require('../../config/database');
const empresasService = require('../../services/empresas.service');
const { gerarS1000 } = require('./esocial-xml-lp.service');
const { enviarLote, consultarLote } = require('./esocial-transmissao.service');
const { assinarEventoEsocial } = require('./esocial-xml-sign.service');
const empresaCertificado = require('../serpro/empresa-certificado.service');
const esocialAuditoria = require('./esocial-auditoria.service');
const { enrichConfigFromEmpresa, OPCOES_S1000 } = require('./esocial-empregador.service');
const { encryptSensitiveFields } = require('../../utils/encryptFields');

const PASSO_ID = 's1000_periodo';

function erro(status, msg) {
  const e = new Error(msg);
  e.status = status;
  return e;
}

function validarEntrada({ iniValid, classTrib }) {
  const ini = String(iniValid || '').trim();
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(ini)) throw erro(400, 'Início do novo período inválido. Use AAAA-MM.');
  const ct = String(classTrib || '').trim();
  if (!OPCOES_S1000.classTrib.includes(ct)) throw erro(400, 'Classificação tributária inválida.');
  return { ini, ct };
}

/** Puro (testável): XML de inclusão com o início e a classificação do novo período. */
function montarXmlNovoPeriodo(cnpj, cfg, { ini, ct }) {
  return gerarS1000({
    cnpj,
    tpAmb: 1,
    iniValid: ini,
    classTrib: ct,
    indCoop: cfg.indCoop,
    indConstr: cfg.indConstr,
    indDesFolha: cfg.indDesFolha,
    indPorte: cfg.indPorte,
    indOptRegEletron: cfg.indOptRegEletron,
  });
}

async function atualizar(id, patch) {
  const json = new Set(['erros', 'ocorrencias', 'eventos_retorno']);
  const dados = { ...patch };
  if (dados.xml != null) dados.xml = encryptSensitiveFields('esocial_eventos', { xml: dados.xml }).xml;
  if (dados.xml_assinado != null) {
    dados.xml_assinado = encryptSensitiveFields('esocial_eventos', { xml_assinado: dados.xml_assinado }).xml_assinado;
  }
  const campos = [];
  const valores = [id];
  for (const [k, v] of Object.entries(dados)) {
    valores.push(json.has(k) ? JSON.stringify(v ?? []) : v);
    campos.push(`${k} = $${valores.length}${json.has(k) ? '::jsonb' : ''}`);
  }
  campos.push('atualizado_em = NOW()');
  await pool.query(`UPDATE esocial_eventos SET ${campos.join(', ')} WHERE id = $1`, valores);
}

function ocorrenciasDe(retorno) {
  return [
    ...(retorno?.ocorrencias || []),
    ...((retorno?.eventos || []).flatMap((e) => e?.ocorrencias || [])),
  ];
}

async function esperar(ms) { return new Promise((r) => setTimeout(r, ms)); }

async function enviarNovoPeriodo(empresaId, userId, { iniValid, classTrib, confirmar } = {}) {
  if (confirmar !== true) throw erro(400, 'Confirmação obrigatória (confirmar: true).');
  const entrada = validarEntrada({ iniValid, classTrib });
  const empresa = await empresasService.buscarPorId(empresaId, userId);
  if (!empresa) return null;

  // Já aceito para este início? Não reenvia.
  const ja = (await pool.query(
    `SELECT id, status, nr_recibo FROM esocial_eventos
      WHERE empresa_id = $1 AND passo_id = $2 AND competencia = $3 AND socio_id IS NULL
        AND status = 'sucesso_201' AND NULLIF(nr_recibo, '') IS NOT NULL
      LIMIT 1`,
    [empresaId, PASSO_ID, entrada.ini],
  )).rows[0];
  if (ja) return { ok: true, aviso: 'Este novo período já foi aceito pelo eSocial.', recibo: ja.nr_recibo };

  const validacao = await empresaCertificado.validarCertificadoEmpresa(empresaId, userId, {
    hostname: 'webservices.envio.esocial.gov.br', ambienteSoap: 'producao', skipSoapPreflight: true,
  });
  if (!validacao.ok) throw erro(409, validacao.mensagem || 'Certificado A1 inválido para transmissão.');
  const credenciais = await empresaCertificado.obterCredenciaisAtivas(empresaId, userId);

  const cfg = await enrichConfigFromEmpresa(empresaId);
  const xml = montarXmlNovoPeriodo(empresa.cnpj, cfg, entrada);
  const { rows: [ev] } = await pool.query(
    `INSERT INTO esocial_eventos (empresa_id, socio_id, competencia, passo_id, tipo_evento, fase, ambiente, status, modo_operacao)
     VALUES ($1, NULL, $2, $3, 'S-1000', 'cadastro', 'producao', 'enviando', 'producao') RETURNING id`,
    [empresaId, entrada.ini, PASSO_ID],
  );
  const audit = esocialAuditoria.criarContexto({
    empresaId, socioId: null, competencia: entrada.ini, passoId: PASSO_ID, fase: 'cadastro',
    ambiente: 'producao', modoOperacao: 'producao', userId, eventoId: ev.id,
  });
  await esocialAuditoria.registrar(audit, 'passo_iniciado', {
    payload: { evento: 'S-1000', novoPeriodo: entrada.ini, classTrib: entrada.ct },
  });

  try {
    const xmlAssinado = assinarEventoEsocial(xml, credenciais.pfxBuffer, credenciais.senha);
    await atualizar(ev.id, { xml, xml_assinado: xmlAssinado });
    const envio = await enviarLote({
      cnpj: empresa.cnpj, grupo: 1, eventosXmlAssinados: xmlAssinado,
      ambiente: 'producao', credenciais, modoOperacao: 'producao',
    });
    const rejeitado = Number(envio.cdResposta) >= 401 || !envio.protocoloEnvio;
    await atualizar(ev.id, {
      protocolo_envio: envio.protocoloEnvio || null,
      cd_resposta_lote: envio.cdResposta,
      desc_resposta_lote: envio.descResposta,
      resposta_envio: envio.raw || null,
      ocorrencias: envio.ocorrencias || [],
      status: rejeitado ? 'erro' : 'aguardando_101',
      enviado_em: new Date(),
    });
    await esocialAuditoria.registrar(audit, 'enviar_lote_resposta', {
      mock: false, cdResposta: envio.cdResposta, descResposta: envio.descResposta,
      protocolo: envio.protocoloEnvio, ocorrencias: envio.ocorrencias || [], audit: envio.audit,
    });
    if (rejeitado) {
      return { ok: false, status: 'erro', erro: envio.descResposta || 'Lote recusado.', ocorrencias: envio.ocorrencias || [] };
    }

    let retorno = null;
    for (let tentativa = 1; tentativa <= 4; tentativa += 1) {
      await esperar(tentativa === 1 ? 3000 : 5000);
      retorno = await consultarLote({
        protocolo: envio.protocoloEnvio, ambiente: 'producao', credenciais, tentativa, modoOperacao: 'producao',
      });
      if (Number(retorno?.cdResposta) !== 101) break;
    }
    const evento = (retorno?.eventos || [])[0] || null;
    const aceito = [201, 202].includes(Number(evento?.cdResposta)) && !!evento?.nrRecibo;
    const aguardando = Number(retorno?.cdResposta) === 101;
    const ocorrencias = ocorrenciasDe(retorno);
    await atualizar(ev.id, {
      cd_resposta_lote: retorno?.cdResposta ?? null,
      desc_resposta_lote: retorno?.descResposta ?? null,
      cd_resposta_evento: evento?.cdResposta ?? null,
      nr_recibo: aceito ? evento.nrRecibo : null,
      eventos_retorno: retorno?.eventos || [],
      ocorrencias,
      resposta_consulta: retorno?.raw || null,
      status: aceito ? 'sucesso_201' : aguardando ? 'aguardando_101' : 'erro',
      consultado_em: new Date(),
    });
    await esocialAuditoria.registrar(audit, 'consultar_lote_resposta', {
      mock: false, cdResposta: retorno?.cdResposta, descResposta: retorno?.descResposta,
      protocolo: envio.protocoloEnvio, nrRecibo: aceito ? evento.nrRecibo : null, ocorrencias,
    });
    return {
      ok: aceito,
      status: aceito ? 'sucesso' : aguardando ? 'processando' : 'erro',
      protocolo: envio.protocoloEnvio,
      recibo: aceito ? evento.nrRecibo : null,
      ocorrencias,
    };
  } catch (err) {
    await atualizar(ev.id, { status: 'erro', erros: [{ msg: err.message }] }).catch(() => {});
    await esocialAuditoria.registrar(audit, 'erro_interno', { mock: false, erros: [{ msg: err.message }] });
    throw err;
  }
}

module.exports = { PASSO_ID, enviarNovoPeriodo, montarXmlNovoPeriodo, validarEntrada };
