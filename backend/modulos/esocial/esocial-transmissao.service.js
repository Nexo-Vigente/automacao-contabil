/**
 * Transmissão SOAP e-Social — EnviarLoteEventos / ConsultarLoteEventos.
 * Manual MOD v1.15: SOAP 1.1, Content-Type text/xml, header SOAPAction.
 */
const fetch = require('node-fetch');
const { createEsocialAgent } = require('./esocial-https-agent');
const { assinarDocumentoEsocial } = require('./esocial-xml-sign.service');
const { getActiveTenantPool } = require('../../nucleo/tenant/tenant-context');
const { bloquearRedeExternaNoDemo } = require('../../nucleo/tenant/demo-guard');
const { ambienteDoEscritorio, bloquearEnvioRealEmSimulacao } = require('../../nucleo/ambiente/simulacao');

const NS_SERVICO_ENVIO = 'http://www.esocial.gov.br/servicos/empregador/lote/eventos/envio/v1_1_0';
const NS_SERVICO_CONSULTA = 'http://www.esocial.gov.br/servicos/empregador/lote/eventos/envio/consulta/retornoProcessamento/v1_1_0';
/** Produção (2026+) valida lote com schema v1_1_1 — v1_1_0 gera HTTP 500 "não há tag eSocial". */
const NS_LOTE_ENVIO = 'http://www.esocial.gov.br/schema/lote/eventos/envio/v1_1_1';
const NS_LOTE_CONSULTA = 'http://www.esocial.gov.br/schema/lote/eventos/envio/consulta/retornoProcessamento/v1_0_0';

const SOAP_ACTION = {
  enviar: `${NS_SERVICO_ENVIO}/ServicoEnviarLoteEventos/EnviarLoteEventos`,
  consultar: `${NS_SERVICO_CONSULTA}/ServicoConsultarLoteEventos/ConsultarLoteEventos`,
};

const ENDPOINTS = {
  restrita: {
    enviar: 'https://webservices.producaorestrita.esocial.gov.br/servicos/empregador/enviarloteeventos/WsEnviarLoteEventos.svc',
    consultar: 'https://webservices.producaorestrita.esocial.gov.br/servicos/empregador/consultarloteeventos/WsConsultarLoteEventos.svc',
  },
  producao: {
    enviar: 'https://webservices.envio.esocial.gov.br/servicos/empregador/enviarloteeventos/WsEnviarLoteEventos.svc',
    consultar: 'https://webservices.consulta.esocial.gov.br/servicos/empregador/consultarloteeventos/WsConsultarLoteEventos.svc',
  },
};

/**
 * Ambiente do escritório (chave única Simulado/Produção em Configuração do escritório).
 * @returns {'mock'|'trial'|'producao'|null} null fora de requisição (jobs sem contexto)
 */
/**
 * O modo do eSocial segue a chave única do escritório (nucleo/ambiente/simulacao):
 * Simulado → sandbox (nada sai), Produção → produção. Um pedido explícito de teste
 * continua sendo teste, mesmo com o escritório em Produção.
 */
function resolveModoOperacao(modoOperacao) {
  const ambiente = ambienteDoEscritorio();
  if (ambiente === 'mock' || ambiente === 'trial') return 'sandbox';
  // Nunca converter uma solicitação explícita de teste em transmissão real.
  if (ambiente === 'producao' && !modoOperacao) return 'producao';
  if (modoOperacao === 'sandbox') return 'sandbox';
  if (modoOperacao === 'producao') return 'producao';
  const envMock = String(process.env.ESOCIAL_MOCK ?? 'true').toLowerCase() !== 'false';
  return envMock ? 'sandbox' : 'producao';
}

function isSandbox(modoOperacao) {
  return resolveModoOperacao(modoOperacao) === 'sandbox';
}

/** @deprecated use isSandbox(modoOperacao) */
function isMock(modoOperacao) {
  return isSandbox(modoOperacao);
}

function mockProtocolo() {
  return `MOCK-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
}

function cnpjRaiz(cnpj) {
  return String(cnpj).replace(/\D/g, '').slice(0, 8);
}

function montarEnvelopeSoap11(bodyInner) {
  return `<?xml version="1.0" encoding="utf-8"?>
<soap:Envelope xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance" xmlns:xsd="http://www.w3.org/2001/XMLSchema" xmlns:soap="http://schemas.xmlsoap.org/soap/envelope/">
  <soap:Header/>
  <soap:Body>${bodyInner}</soap:Body>
</soap:Envelope>`;
}

function cnpjCompleto(cnpj) {
  return String(cnpj).replace(/\D/g, '').slice(0, 14);
}

function montarLoteEventosInner({ cnpj, grupo, eventosXmlAssinados }) {
  const raiz = cnpjRaiz(cnpj);
  const nrTransmissor = cnpjCompleto(cnpj);
  const lista = Array.isArray(eventosXmlAssinados) ? eventosXmlAssinados : [eventosXmlAssinados];
  const eventos = lista.map((xml) => {
    const clean = String(xml || '').replace(/<\?xml[^?]*\?>/i, '').trim();
    const idMatch = clean.match(/\bId="([^"]+)"/);
    const idAttr = idMatch ? ` Id="${idMatch[1]}"` : '';
    return `<evento${idAttr}>${clean}</evento>`;
  }).join('');

  return `<eSocial xmlns="${NS_LOTE_ENVIO}"><envioLoteEventos grupo="${grupo}"><ideEmpregador><tpInsc>1</tpInsc><nrInsc>${raiz}</nrInsc></ideEmpregador><ideTransmissor><tpInsc>1</tpInsc><nrInsc>${nrTransmissor}</nrInsc></ideTransmissor><eventos>${eventos}</eventos></envioLoteEventos></eSocial>`;
}

function montarSoapEnviar({ cnpj, grupo, eventosXmlAssinados }) {
  const lote = montarLoteEventosInner({ cnpj, grupo, eventosXmlAssinados });
  const body = `<EnviarLoteEventos xmlns="${NS_SERVICO_ENVIO}"><loteEventos>${lote}</loteEventos></EnviarLoteEventos>`;
  return montarEnvelopeSoap11(body);
}

function montarSoapConsultar(protocolo) {
  const consulta = `<eSocial xmlns="${NS_LOTE_CONSULTA}"><consultaLoteEventos><protocoloEnvio>${protocolo}</protocoloEnvio></consultaLoteEventos></eSocial>`;
  const body = `<ConsultarLoteEventos xmlns="${NS_SERVICO_CONSULTA}"><consulta>${consulta}</consulta></ConsultarLoteEventos>`;
  return montarEnvelopeSoap11(body);
}

async function soapPost(url, body, agent, soapAction) {
  bloquearRedeExternaNoDemo('eSocial');
  bloquearEnvioRealEmSimulacao('eSocial');
  const t0 = Date.now();
  let status = 0;
  let text = '';
  try {
    const res = await fetch(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'text/xml; charset=utf-8',
        SOAPAction: `"${soapAction}"`,
      },
      body,
      agent,
    });
    status = res.status;
    text = await res.text();
    return { status, body: text };
  } finally {
    const duracaoMs = Date.now() - t0;
    const acao = String(soapAction || '').split('/').pop() || soapAction;
    const reqBytes = Buffer.byteLength(body || '');
    const respBytes = Buffer.byteLength(text || '');
    try {
      console.log(
        `[e-Social SOAP] ${acao} → HTTP ${status} (${duracaoMs}ms) req=${reqBytes}b resp=${respBytes}b`
      );
    } catch { /* silencioso */ }
    try {
      const tenantPool = getActiveTenantPool();
      if (tenantPool) {
        tenantPool.query(
          `INSERT INTO esocial_transmissao_log (acao, url, http_status, duracao_ms, req_bytes, resp_bytes)
           VALUES ($1, $2, $3, $4, $5, $6)`,
          [acao, url, status || null, duracaoMs, reqBytes, respBytes],
        ).catch(() => {});
      }
    } catch { /* best-effort — nunca quebra a chamada */ }
  }
}

function parseOcorrencias(block) {
  const ocorrencias = [];
  const re = /<ocorrencia[^>]*>([\s\S]*?)<\/ocorrencia>/gi;
  let m;
  while ((m = re.exec(block)) !== null) {
    const chunk = m[1];
    const codigo = chunk.match(/<codigo>(\d+)<\/codigo>/);
    const descricao = chunk.match(/<descricao>([^<]*)<\/descricao>/);
    const tipo = chunk.match(/<tipo>(\d+)<\/tipo>/);
    const localizacao = chunk.match(/<localizacao>([^<]*)<\/localizacao>/);
    ocorrencias.push({
      codigo: codigo ? Number(codigo[1]) : null,
      descricao: descricao ? descricao[1] : null,
      tipo: tipo ? Number(tipo[1]) : null,
      localizacao: localizacao ? localizacao[1] : null,
    });
  }
  return ocorrencias;
}

/** Extrai retornoEvento(s), recibos e ocorrências da resposta ConsultarLoteEventos. */
function parseRetornoConsulta(body) {
  const cdLote = (body.match(/<cdResposta>(\d+)<\/cdResposta>/) || [])[1];
  const descLote = (body.match(/<descResposta>([^<]*)<\/descResposta>/) || [])[1];
  const eventos = [];
  const allOcorrencias = [];

  const blocks = String(body || '').split(/<retornoEvento[\s>]/i).slice(1);
  for (const raw of blocks) {
    const block = `<retornoEvento ${raw}`;
    const idMatch = block.match(/\bId="([^"]+)"/);
    const nrRecibo = block.match(/<nrRecibo>([^<]+)<\/nrRecibo>/);
    const procBlock = block.match(/<processamento>([\s\S]*?)<\/processamento>/);
    const proc = procBlock ? procBlock[1] : block;
    const cdEvento = proc.match(/<cdResposta>(\d+)<\/cdResposta>/);
    const descEvento = proc.match(/<descResposta>([^<]*)<\/descResposta>/);
    const tipoEvt = block.match(/<evt\w+>(S-\d+)/i)
      || block.match(/(S-\d{4})/);
    const ocorrencias = parseOcorrencias(block);
    allOcorrencias.push(...ocorrencias);
    eventos.push({
      id: idMatch ? idMatch[1] : null,
      tipo: tipoEvt ? (tipoEvt[1] || tipoEvt[0]) : null,
      nrRecibo: nrRecibo ? nrRecibo[1].trim() : null,
      cdResposta: cdEvento ? Number(cdEvento[1]) : (cdLote ? Number(cdLote) : null),
      descResposta: descEvento ? descEvento[1] : null,
      ocorrencias,
    });
  }

  if (!eventos.length) {
    const recibos = [...String(body || '').matchAll(/<nrRecibo>([^<]+)<\/nrRecibo>/g)];
    for (const r of recibos) {
      eventos.push({
        id: null,
        tipo: null,
        nrRecibo: r[1].trim(),
        cdResposta: cdLote ? Number(cdLote) : null,
        descResposta: descLote || null,
        ocorrencias: [],
      });
    }
  }

  // Remove "eventos fantasma" (eco do status do lote: sem Id, sem recibo, sem ocorrência)
  // que derrubavam um evento de fato aceito na avaliação de sucesso.
  const eventosReais = eventos.filter(
    (e) => e.id || e.nrRecibo || (e.ocorrencias && e.ocorrencias.length)
  );

  return {
    cdResposta: cdLote ? Number(cdLote) : null,
    descResposta: descLote || '',
    eventos: eventosReais.length ? eventosReais : eventos,
    ocorrencias: allOcorrencias,
  };
}

function parseRespostaEnvio(body) {
  const protoMatch = body.match(/<protocoloEnvio>([^<]+)<\/protocoloEnvio>/);
  const cdMatch = body.match(/<cdResposta>(\d+)<\/cdResposta>/);
  const descMatch = body.match(/<descResposta>([^<]*)<\/descResposta>/);
  return {
    protocoloEnvio: protoMatch ? protoMatch[1] : null,
    cdResposta: cdMatch ? Number(cdMatch[1]) : null,
    descResposta: descMatch ? descMatch[1] : '',
    ocorrencias: parseOcorrencias(body),
  };
}

function buildAuditBundle({ url, soapRequest, soapResponse, httpStatus, duracaoMs }) {
  return { url, soapRequest, soapResponse, httpStatus, duracaoMs };
}

function parseRespostaSoap(body) {
  const cdMatch = body.match(/<cdResposta>(\d+)<\/cdResposta>/);
  const descMatch = body.match(/<descResposta>([^<]*)<\/descResposta>/);
  const faultMatch = body.match(/<faultstring[^>]*>([^<]+)/);
  return {
  };
}

/**
 * Pré-voo: mTLS + SOAP EnviarLote com lote vazio (não grava evento na Receita).
 * HTTP 415 = formato SOAP errado. HTTP 500 com fault eSocial = canal OK, lote inválido (esperado).
 */
async function testarConexaoSoap({ pfxBuffer, senha, cnpj, ambiente = 'restrita' }) {
  const out = {
    ok: false,
    ambiente,
    passou415: false,
    httpStatus: null,
    mensagem: null,
    detalhe: null,
  };

  try {
    const agent = createEsocialAgent(pfxBuffer, senha);
    const url = ENDPOINTS[ambiente]?.enviar || ENDPOINTS.restrita.enviar;
    const soap = montarSoapEnviar({ cnpj, grupo: 1, eventosXmlAssinados: [] });
    const { status, body } = await soapPost(url, soap, agent, SOAP_ACTION.enviar);
    out.httpStatus = status;
    out.passou415 = status !== 415;
    const parsed = parseRespostaSoap(body);

    if (status === 415) {
      out.mensagem = 'Receita recusou o formato SOAP (HTTP 415).';
      out.detalhe = body?.slice(0, 400);
      return out;
    }

    if (/UNABLE_TO_GET_ISSUER|certificate/i.test(String(body))) {
      out.mensagem = 'Falha SSL com servidores de produção — instale certificados Sectigo (ver CERTIFICADO_SECTIGO_2026.txt).';
      return out;
    }

    if (parsed.ehSoap && (status === 200 || parsed.cdResposta != null || parsed.descResposta)) {
      out.ok = true;
      out.mensagem = parsed.cdResposta != null
        ? `Canal SOAP OK — Receita respondeu cdResposta ${parsed.cdResposta}.`
        : 'Canal SOAP OK — Receita aceitou a mensagem (lote de teste inválido, esperado).';
      out.detalhe = parsed.descResposta?.slice(0, 280) || null;
      return out;
    }

    if (parsed.ehSoap && status >= 400) {
      out.ok = true;
      out.mensagem = 'Canal SOAP OK — Receita respondeu em XML (lote de teste rejeitado, esperado).';
      out.detalhe = parsed.descResposta?.slice(0, 280) || body?.slice(0, 280);
      return out;
    }

    /* HTTP 200 após mTLS = canal OK — produção pode responder sem envelope SOAP parseável no lote vazio */
    if (status === 200) {
      out.ok = true;
      out.mensagem = parsed.cdResposta != null
        ? `Canal SOAP OK — cdResposta ${parsed.cdResposta}.`
        : 'Canal SOAP OK — HTTP 200.';
      out.detalhe = (parsed.descResposta || body)?.slice(0, 280) || null;
      return out;
    }

    out.mensagem = `Resposta inesperada do webservice (HTTP ${status}).`;
    out.detalhe = body?.slice(0, 400);
  } catch (err) {
    if (/UNABLE_TO_GET_ISSUER|certificate/i.test(String(err.message))) {
      out.mensagem = 'Falha SSL com servidores de produção — certificados Sectigo não instalados neste servidor.';
      out.detalhe = err.message;
    } else if (/ENOTFOUND|ETIMEDOUT|ECONNREFUSED/i.test(String(err.message))) {
      out.mensagem = `Não foi possível alcançar o host do e-Social (${ambiente}).`;
      out.detalhe = err.message;
    } else {
      out.mensagem = err.message;
      out.detalhe = err.message;
    }
  }

  return out;
}

function erroSoap(operacao, status, body) {
  const faultMatch = String(body || '').match(/<faultstring[^>]*>([^<]+)/);
  const trecho = faultMatch
    ? faultMatch[1].replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&')
    : String(body || '').replace(/\s+/g, ' ').trim().slice(0, 280);
  const err = new Error(trecho ? `SOAP ${operacao} HTTP ${status}: ${trecho}` : `SOAP ${operacao} HTTP ${status}`);
  err.status = 502;
  err.detalhe = body?.slice(0, 800);
  return err;
}

async function enviarLote({ cnpj, grupo, eventosXmlAssinados, ambiente = 'restrita', credenciais, modoOperacao }) {
  const t0 = Date.now();
  const url = ENDPOINTS[ambiente]?.enviar || ENDPOINTS.restrita.enviar;
  const soap = montarSoapEnviar({ cnpj, grupo, eventosXmlAssinados });

  if (isSandbox(modoOperacao)) {
    const protocolo = mockProtocolo();
    return {
      mock: true,
      protocoloEnvio: protocolo,
      cdResposta: 201,
      descResposta: 'Lote recebido com sucesso (SIMULAÇÃO — não enviado à Receita)',
      aguardandoConsulta: true,
      ocorrencias: [],
      audit: buildAuditBundle({
        url,
        soapRequest: soap,
        soapResponse: null,
        httpStatus: null,
        duracaoMs: Date.now() - t0,
      }),
    };
  }

  const agent = createEsocialAgent(credenciais.pfxBuffer, credenciais.senha);
  const { status, body } = await soapPost(url, soap, agent, SOAP_ACTION.enviar);
  const audit = buildAuditBundle({
    url,
    soapRequest: soap,
    soapResponse: body,
    httpStatus: status,
    duracaoMs: Date.now() - t0,
  });
  if (status >= 400) {
    const err = erroSoap('EnviarLote', status, body);
    err.audit = audit;
    throw err;
  }
  const parsed = parseRespostaEnvio(body);
  return {
    mock: false,
    protocoloEnvio: parsed.protocoloEnvio,
    cdResposta: parsed.cdResposta,
    descResposta: parsed.descResposta,
    ocorrencias: parsed.ocorrencias,
    raw: body,
    audit,
  };
}

async function consultarLote({ protocolo, ambiente = 'restrita', credenciais, tentativa = 1, modoOperacao }) {
  const t0 = Date.now();
  const url = ENDPOINTS[ambiente]?.consultar || ENDPOINTS.restrita.consultar;
  const soap = montarSoapConsultar(protocolo);

  if (isSandbox(modoOperacao)) {
    const mockRecibo = `MOCK-REC-${Date.now()}`;
    return {
      mock: true,
      cdResposta: 201,
      descResposta: 'Lote processado com sucesso (SIMULAÇÃO)',
      eventos: [{ tipo: 'S-1000', nrRecibo: mockRecibo, cdResposta: 201, ocorrencias: [] }],
      ocorrencias: [],
      raw: null,
      audit: buildAuditBundle({
        url,
        soapRequest: soap,
        soapResponse: null,
        httpStatus: null,
        duracaoMs: Date.now() - t0,
      }),
    };
  }

  const agent = createEsocialAgent(credenciais.pfxBuffer, credenciais.senha);
  const { status, body } = await soapPost(url, soap, agent, SOAP_ACTION.consultar);
  const audit = buildAuditBundle({
    url,
    soapRequest: soap,
    soapResponse: body,
    httpStatus: status,
    duracaoMs: Date.now() - t0,
  });
  if (status >= 400) {
    const err = erroSoap('ConsultarLote', status, body);
    err.audit = audit;
    throw err;
  }
  const parsed = parseRetornoConsulta(body);
  return {
    mock: false,
    cdResposta: parsed.cdResposta,
    descResposta: parsed.descResposta,
    eventos: parsed.eventos,
    ocorrencias: parsed.ocorrencias,
    raw: body,
    audit,
  };
}

// ─────────────────────────────────────────────────────────────────────────────
// Consulta de Identificadores de Eventos (MOD §7.7) — somente leitura.
// Não grava evento; serve para detectar se o CNPJ já tem eventos no nacional
// (ex.: S-1000 enviado por outro contador ou pelo próprio 3D) → cliente novo × migração.
// ─────────────────────────────────────────────────────────────────────────────
const NS_CONSULTA_ID_SVC = 'http://www.esocial.gov.br/servicos/empregador/consulta/identificadores-eventos/v1_0_0';
const NS_CONSULTA_ID_MSG = {
  empregador: 'http://www.esocial.gov.br/schema/consulta/identificadores-eventos/empregador/v1_0_0',
  tabela: 'http://www.esocial.gov.br/schema/consulta/identificadores-eventos/tabela/v1_0_0',
  trabalhador: 'http://www.esocial.gov.br/schema/consulta/identificadores-eventos/trabalhador/v1_0_0',
};
const CONSULTA_ID_WRAPPER = {
  empregador: { op: 'ConsultarIdentificadoresEventosEmpregador', child: 'consultaEventosEmpregador' },
  tabela: { op: 'ConsultarIdentificadoresEventosTabela', child: 'consultaEventosTabela' },
  trabalhador: { op: 'ConsultarIdentificadoresEventosTrabalhador', child: 'consultaEventosTrabalhador' },
};
const ENDPOINTS_CONSULTA_ID = {
  // MOD v1.15, item 7.7: apesar do nome do serviço, a rota oficial é
  // `dwlcirurgico`. A antiga rota `consultaridentificadoreseventos` não existe
  // e responde HTTP 404 antes mesmo de processar o SOAP.
  restrita: 'https://webservices.producaorestrita.esocial.gov.br/servicos/empregador/dwlcirurgico/WsConsultarIdentificadoresEventos.svc',
  producao: 'https://webservices.download.esocial.gov.br/servicos/empregador/dwlcirurgico/WsConsultarIdentificadoresEventos.svc',
};

/**
 * MOD v1.15 §7.7.13/§7.7.14: a consulta "Empregador" é para eventos que NÃO são de tabela
 * nem do trabalhador (ex.: S-1299). Eventos de tabela (S-1000…S-1080) usam a consulta
 * "Tabela" (tpEvt + chEvt/dtIni/dtFim facultativos). Antes dessa correção o S-1000 ia pela
 * "Empregador" e o eSocial respondia HTTP 500.
 */
function montarConsultaIdDoc({ grupo, cnpj, tpEvt, perApur, chEvt, cpfTrab, dtIni, dtFim }) {
  const ns = NS_CONSULTA_ID_MSG[grupo] || NS_CONSULTA_ID_MSG.empregador;
  const ideEmp = `<ideEmpregador><tpInsc>1</tpInsc><nrInsc>${cnpjRaiz(cnpj)}</nrInsc></ideEmpregador>`;
  let consultaInner;
  if (grupo === 'tabela') {
    consultaInner = `<consultaEvtsTabela><tpEvt>${tpEvt}</tpEvt>${chEvt ? `<chEvt>${chEvt}</chEvt>` : ''}</consultaEvtsTabela>`;
  } else if (grupo === 'trabalhador') {
    // MOD §7.7.16: cpfTrab + dtIni/dtFim (data/hora de RECEPÇÃO; janela ≤ 31 dias; fim ≤ agora − 1h).
    consultaInner = `<consultaEvtsTrabalhador><cpfTrab>${String(cpfTrab || '').replace(/\D/g, '')}</cpfTrab><dtIni>${dtIni}</dtIni><dtFim>${dtFim}</dtFim></consultaEvtsTrabalhador>`;
  } else {
    consultaInner = `<consultaEvtsEmpregador><tpEvt>${tpEvt}</tpEvt><perApur>${perApur}</perApur></consultaEvtsEmpregador>`;
  }
  return `<?xml version="1.0" encoding="UTF-8"?><eSocial xmlns="${ns}"><consultaIdentificadoresEvts>${ideEmp}${consultaInner}</consultaIdentificadoresEvts></eSocial>`;
}

function montarSoapConsultaId(grupo, docAssinado) {
  const { op, child } = CONSULTA_ID_WRAPPER[grupo] || CONSULTA_ID_WRAPPER.empregador;
  const clean = String(docAssinado || '').replace(/<\?xml[^?]*\?>/i, '').trim();
  const body = `<${op} xmlns="${NS_CONSULTA_ID_SVC}"><${child}>${clean}</${child}></${op}>`;
  return montarEnvelopeSoap11(body);
}

function parseRetornoIdentificadores(body) {
  const cd = (body.match(/<cdResposta>(\d+)<\/cdResposta>/) || [])[1];
  const desc = (body.match(/<descResposta>([^<]*)<\/descResposta>/) || [])[1];
  const qtdeTot = (body.match(/<qtdeTotEvtsConsulta>(\d+)<\/qtdeTotEvtsConsulta>/) || [])[1];
  const dhUltimo = (body.match(/<dhUltimoEvtRetornado>([^<]+)<\/dhUltimoEvtRetornado>/) || [])[1];
  const eventos = [];
  const re = /<identificadorEvt[\s>]([\s\S]*?)<\/identificadorEvt>/gi;
  let m;
  while ((m = re.exec(body)) !== null) {
    const chunk = m[1];
    const id = (chunk.match(/<id>([^<]+)<\/id>/) || [])[1] || null;
    const nrRec = (chunk.match(/<nrRec>([^<]+)<\/nrRec>/) || [])[1] || null;
    eventos.push({ id, nrRecibo: nrRec });
  }
  return {
    cdResposta: cd ? Number(cd) : null,
    descResposta: desc || '',
    qtdeTotEvtsConsulta: qtdeTot != null ? Number(qtdeTot) : eventos.length,
    dhUltimoEvtRetornado: dhUltimo || null,
    eventos,
  };
}

/** Códigos de resposta do download cirúrgico (MOD §7.7.17 / §7.8.14) que encerram o dia. */
function erroRespostaDownload(cd, desc) {
  if (cd === 405) {
    const err = new Error('Limite diário do eSocial atingido para esta empresa (10 acessos por dia). Continue amanhã.');
    err.codigo = 'ESOCIAL_LIMITE_DIARIO';
    err.status = 429;
    return err;
  }
  if (cd === 403) {
    const err = new Error('O eSocial não permite esta consulta do dia 1 ao dia 7 de cada mês.');
    err.codigo = 'ESOCIAL_CONSULTA_DIAS_1_A_7';
    err.status = 409;
    return err;
  }
  if (cd === 404) {
    const err = new Error('Já existe uma consulta em andamento para esta empresa no eSocial. Aguarde e tente de novo.');
    err.codigo = 'ESOCIAL_CONSULTA_EM_ANDAMENTO';
    err.status = 409;
    return err;
  }
  const err = new Error(`eSocial respondeu ${cd}: ${desc || 'erro na consulta'}`);
  err.codigo = 'ESOCIAL_RESPOSTA';
  err.status = 502;
  err.cdResposta = cd;
  return err;
}

/**
 * Consulta os eventos de um trabalhador (CPF) recebidos pelo eSocial numa janela de recepção.
 * Gasta 1 acesso do limite diário. 406 = nada encontrado (não é erro).
 */
async function consultarIdentificadoresTrabalhador({ cnpj, cpfTrab, dtIni, dtFim, credenciais, ambiente = 'producao' }) {
  const liberaEm = bloqueioConsultaIdentificadores();
  if (liberaEm) throw erroRespostaDownload(403);
  const doc = montarConsultaIdDoc({ grupo: 'trabalhador', cnpj, cpfTrab, dtIni, dtFim });
  const assinado = assinarDocumentoEsocial(doc, credenciais.pfxBuffer, credenciais.senha);
  const soap = montarSoapConsultaId('trabalhador', assinado);
  const url = ENDPOINTS_CONSULTA_ID[ambiente] || ENDPOINTS_CONSULTA_ID.producao;
  const agent = createEsocialAgent(credenciais.pfxBuffer, credenciais.senha);
  const { status, body } = await soapPost(
    url, soap, agent,
    `${NS_CONSULTA_ID_SVC}/ServicoConsultarIdentificadoresEventos/${CONSULTA_ID_WRAPPER.trabalhador.op}`
  );
  if (status >= 400) throw erroSoap('ConsultarIdentificadoresTrabalhador', status, body);
  const parsed = parseRetornoIdentificadores(body);
  if (parsed.cdResposta === 406) return { ...parsed, eventos: [], qtdeTotEvtsConsulta: 0 };
  if (parsed.cdResposta !== 201 && parsed.cdResposta !== 203) throw erroRespostaDownload(parsed.cdResposta, parsed.descResposta);
  return parsed;
}

// ─────────────────────────────────────────────────────────────────────────────
// Download de eventos por Id (MOD §7.8) — somente leitura, até 50 Ids por acesso.
// Nomes conferidos no WSDL oficial (WsSolicitarDownloadEventos.svc?singleWsdl, 03/12/2026).
// ─────────────────────────────────────────────────────────────────────────────
const NS_DOWNLOAD_SVC = 'http://www.esocial.gov.br/servicos/empregador/download/solicitacao/v1_0_0';
const NS_DOWNLOAD_ID_MSG = 'http://www.esocial.gov.br/schema/download/solicitacao/id/v1_0_0';
const ENDPOINTS_DOWNLOAD = {
  restrita: 'https://webservices.producaorestrita.esocial.gov.br/servicos/empregador/dwlcirurgico/WsSolicitarDownloadEventos.svc',
  producao: 'https://webservices.download.esocial.gov.br/servicos/empregador/dwlcirurgico/WsSolicitarDownloadEventos.svc',
};

function montarDownloadPorIdDoc({ cnpj, ids }) {
  const lista = (ids || []).slice(0, 50).map((id) => `<id>${id}</id>`).join('');
  return `<?xml version="1.0" encoding="UTF-8"?><eSocial xmlns="${NS_DOWNLOAD_ID_MSG}"><download><ideEmpregador><tpInsc>1</tpInsc><nrInsc>${cnpjRaiz(cnpj)}</nrInsc></ideEmpregador><solicDownloadEvtsPorId>${lista}</solicDownloadEvtsPorId></download></eSocial>`;
}

function montarSoapDownloadPorId(docAssinado) {
  const clean = String(docAssinado || '').replace(/<\?xml[^?]*\?>/i, '').trim();
  return montarEnvelopeSoap11(`<SolicitarDownloadEventosPorId xmlns="${NS_DOWNLOAD_SVC}"><solicitacao>${clean}</solicitacao></SolicitarDownloadEventosPorId>`);
}

function desescaparXml(s) {
  return String(s || '').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, '&');
}

/** Retorno do download (MOD §7.8.14): arquivo → status + evt (XML do evento) + rec (recibo). */
function parseRetornoDownload(body) {
  // O SOAP pode trazer o retorno escapado dentro de *Result.
  const raw = /&lt;eSocial/.test(body) ? desescaparXml(body) : String(body || '');
  const cdGeral = (raw.match(/<download>[\s\S]*?<status>\s*<cdResposta>(\d+)<\/cdResposta>/) || raw.match(/<cdResposta>(\d+)<\/cdResposta>/) || [])[1];
  const descGeral = (raw.match(/<descResposta>([^<]*)<\/descResposta>/) || [])[1] || '';
  const arquivos = [];
  const re = /<arquivo>([\s\S]*?)<\/arquivo>/gi;
  let m;
  while ((m = re.exec(raw)) !== null) {
    const chunk = m[1];
    const cd = Number((chunk.match(/<cdResposta>(\d+)<\/cdResposta>/) || [])[1] || 0);
    const evtM = chunk.match(/<evt\b[^>]*\bId="([^"]+)"[^>]*>([\s\S]*?)<\/evt>/i);
    const recM = chunk.match(/<rec\b[^>]*\bnrRec="([^"]+)"/i);
    arquivos.push({
      cdResposta: cd,
      id: evtM ? evtM[1] : null,
      xml: evtM ? evtM[2].trim() : null,
      nrRecibo: recM ? recM[1] : null,
    });
  }
  return { cdResposta: cdGeral ? Number(cdGeral) : null, descResposta: descGeral, arquivos };
}

async function solicitarDownloadEventosPorId({ cnpj, ids, credenciais, ambiente = 'producao' }) {
  if (!ids?.length) return { cdResposta: 201, arquivos: [] };
  const liberaEm = bloqueioConsultaIdentificadores();
  if (liberaEm) throw erroRespostaDownload(403);
  const doc = montarDownloadPorIdDoc({ cnpj, ids });
  const assinado = assinarDocumentoEsocial(doc, credenciais.pfxBuffer, credenciais.senha);
  const soap = montarSoapDownloadPorId(assinado);
  const url = ENDPOINTS_DOWNLOAD[ambiente] || ENDPOINTS_DOWNLOAD.producao;
  const agent = createEsocialAgent(credenciais.pfxBuffer, credenciais.senha);
  const { status, body } = await soapPost(url, soap, agent, `${NS_DOWNLOAD_SVC}/ServicoSolicitarDownloadEventos/SolicitarDownloadEventosPorId`);
  if (status >= 400) throw erroSoap('SolicitarDownloadEventosPorId', status, body);
  const parsed = parseRetornoDownload(body);
  if (parsed.cdResposta && parsed.cdResposta !== 201) throw erroRespostaDownload(parsed.cdResposta, parsed.descResposta);
  return parsed;
}

/**
 * Consulta se existe um tipo de evento (ex.: S-1000) para o CNPJ no nacional.
 * @returns {{cdResposta, eventos:[{id,nrRecibo}], encontrou:boolean, raw}}
 */
/** Eventos de tabela do MOD §7.7.15 — vão pela consulta "Tabela". */
const EVENTOS_TABELA = new Set(['S-1000', 'S-1005', 'S-1010', 'S-1020', 'S-1030', 'S-1035', 'S-1040', 'S-1050', 'S-1060', 'S-1065', 'S-1070', 'S-1080']);

/**
 * MOD §7.7.7: consulta proibida do dia 1 ao 7 de cada mês (horário de Brasília).
 * Retorna a data em que volta a ser permitida, ou null se hoje pode.
 */
function bloqueioConsultaIdentificadores(agora = new Date()) {
  const br = new Date(agora.toLocaleString('en-US', { timeZone: 'America/Sao_Paulo' }));
  if (br.getDate() > 7) return null;
  return `08/${String(br.getMonth() + 1).padStart(2, '0')}/${br.getFullYear()}`;
}

async function consultarIdentificadoresEmpregador({ cnpj, tpEvt = 'S-1000', perApur, chEvt, credenciais, ambiente = 'restrita' }) {
  const liberaEm = bloqueioConsultaIdentificadores();
  if (liberaEm) {
    const err = new Error(`O eSocial não permite esta consulta do dia 1 ao dia 7 de cada mês. Tente a partir de ${liberaEm}. Nada foi consultado nem enviado.`);
    err.status = 409;
    err.codigo = 'ESOCIAL_CONSULTA_DIAS_1_A_7';
    throw err;
  }
  const grupo = EVENTOS_TABELA.has(tpEvt) ? 'tabela' : 'empregador';
  // MOD §7.7.13: perApur aceita AAAA-MM ou AAAA; S-5011 vai por mês.
  const per = /^\d{4}-\d{2}$/.test(String(perApur || '')) ? String(perApur) : String(perApur || new Date().getFullYear()).slice(0, 4);
  const doc = montarConsultaIdDoc({ grupo, cnpj, tpEvt, perApur: per, chEvt });
  const assinado = assinarDocumentoEsocial(doc, credenciais.pfxBuffer, credenciais.senha);
  const soap = montarSoapConsultaId(grupo, assinado);
  const url = ENDPOINTS_CONSULTA_ID[ambiente] || ENDPOINTS_CONSULTA_ID.restrita;
  const agent = createEsocialAgent(credenciais.pfxBuffer, credenciais.senha);
  const { status, body } = await soapPost(
    url, soap, agent,
    `${NS_CONSULTA_ID_SVC}/ServicoConsultarIdentificadoresEventos/${CONSULTA_ID_WRAPPER[grupo].op}`
  );
  if (status >= 400) throw erroSoap('ConsultarIdentificadores', status, body);
  const parsed = parseRetornoIdentificadores(body);
  return { ...parsed, encontrou: parsed.eventos.length > 0, raw: body };
}

module.exports = {
  isMock,
  isSandbox,
  resolveModoOperacao,
  enviarLote,
  consultarLote,
  testarConexaoSoap,
  parseRetornoConsulta,
  parseRespostaEnvio,
  parseOcorrencias,
  consultarIdentificadoresEmpregador,
  parseRetornoIdentificadores,
  montarConsultaIdDoc,
  montarSoapConsultaId,
  bloqueioConsultaIdentificadores,
  consultarIdentificadoresTrabalhador,
  solicitarDownloadEventosPorId,
  parseRetornoDownload,
  montarDownloadPorIdDoc,
  montarSoapDownloadPorId,
  erroRespostaDownload,
  ENDPOINTS,
  ENDPOINTS_CONSULTA_ID,
  montarSoapEnviar,
  montarSoapConsultar,
};
