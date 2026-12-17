/**
 * Fechamento eSocial sem movimento — S-1299 por empresa/competência.
 *
 * O modo segue o Ambiente do escritório. Simulado faz o mesmo caminho e grava o
 * fechamento (modo_operacao 'sandbox', recibo MOCK), sem sair nada. Produção reutiliza
 * a infraestrutura oficial do pró-labore: certificado A1, assinatura XML,
 * EnviarLoteEventos, ConsultarLoteEventos, auditoria append-only e integração
 * automática da DCTFWeb. A transmissão só ocorre no método transmitir(), após
 * confirmação explícita da rota HTTP.
 */
const { pool } = require('../../config/database');
const empresasService = require('../../services/empresas.service');
const { gerarS1299 } = require('./esocial-xml-lp.service');
const { enviarLote, consultarLote, resolveModoOperacao } = require('./esocial-transmissao.service');
const { assinarEventoEsocial } = require('./esocial-xml-sign.service');
const empresaCertificado = require('../serpro/empresa-certificado.service');
const { consultarHistoricoNacional } = require('./esocial-consulta.service');
const esocialAuditoria = require('./esocial-auditoria.service');
const esocialDctfweb = require('./esocial-dctfweb.service');
const { encryptSensitiveFields, decryptEsocialEventoRow } = require('../../utils/encryptFields');

const PASSO_ID = 'sem_movimento_s1299';
const STATUS = Object.freeze({
  PENDENTE: 'pendente',
  ENVIANDO: 'enviando',
  AGUARDANDO: 'aguardando_101',
  SUCESSO: 'sucesso_201',
  ERRO: 'erro',
});

const DECLARACOES_FECHAMENTO = Object.freeze([
  { id: 'evtRemun', label: 'Remuneração de trabalhadores ou provento/pensão de beneficiários', resposta: 'Não' },
  { id: 'evtPgtos', label: 'Pagamento de rendimentos do trabalho', resposta: 'Não' },
  { id: 'evtComProd', label: 'Comercialização de produção', resposta: 'Não' },
  { id: 'evtContratAvNP', label: 'Contratação de trabalhadores avulsos não portuários', resposta: 'Não' },
  { id: 'evtInfoComplPer', label: 'Desoneração da folha ou atividades concomitantes', resposta: 'Não' },
  { id: 'exclusaoAquProd', label: 'Exclusão de apuração das aquisições de produção rural', resposta: 'Não' },
  { id: 'naoValid', label: 'Não validação das regras de fechamento', resposta: 'Não' },
  { id: 'transDCTFWeb', label: 'Transmissão imediata da DCTFWeb', resposta: 'Sim' },
]);

function validarCompetencia(competencia) {
  const valor = String(competencia || '').trim();
  const match = valor.match(/^(\d{4})-(\d{2})$/);
  if (!match || Number(match[2]) < 1 || Number(match[2]) > 12) {
    const err = new Error('Competência inválida. Use o formato AAAA-MM.');
    err.status = 400;
    throw err;
  }
  return valor;
}

function competenciaEncerrada(competencia, agora = new Date()) {
  const comp = validarCompetencia(competencia).replace('-', '');
  const atual = `${agora.getFullYear()}${String(agora.getMonth() + 1).padStart(2, '0')}`;
  return comp < atual;
}

function criarContextoXml(empresa, competencia, tpAmb = 2) {
  return {
    cnpj: empresa.cnpj,
    competencia,
    semMovimento: true,
    transDctfWeb: true,
    tpAmb,
  };
}

function eventoAceito(evento) {
  return [201, 202].includes(Number(evento?.cdResposta)) && !!evento?.nrRecibo;
}

function avaliarRetorno(retorno) {
  const eventos = Array.isArray(retorno?.eventos) ? retorno.eventos : [];
  if (Number(retorno?.cdResposta) === 101) {
    return { sucesso: false, aguardando: true, recibo: null, eventos };
  }
  const aceito = eventos.find(eventoAceito);
  return {
    sucesso: !!aceito && eventos.every((evento) => eventoAceito(evento)),
    aguardando: false,
    recibo: aceito?.nrRecibo || null,
    eventos,
  };
}

function obterXmlReciboOriginal(evento) {
  const xml = String(evento?.resposta_consulta || '');
  const recibo = String(evento?.nr_recibo || '').trim();
  if (!xml.trim() || !recibo || !xml.includes(`<nrRecibo>${recibo}</nrRecibo>`)) return null;
  return xml;
}

/** 'sandbox' no Ambiente Simulado, 'producao' em Produção. */
function modoAtual() {
  return resolveModoOperacao() === 'sandbox' ? 'sandbox' : 'producao';
}

async function buscarEventoOficial(empresaId, competencia, modo = modoAtual()) {
  const result = await pool.query(
    `SELECT *
       FROM esocial_eventos
      WHERE empresa_id = $1
        AND socio_id IS NULL
        AND competencia = $2
        AND passo_id = $3
        AND COALESCE(modo_operacao, 'producao') = $4
      ORDER BY atualizado_em DESC, id DESC
      LIMIT 1`,
    [empresaId, competencia, PASSO_ID, modo],
  );
  return result.rows[0] ? decryptEsocialEventoRow(result.rows[0]) : null;
}

async function garantirEventoOficial(empresaId, competencia, modo = modoAtual()) {
  await pool.query(
    `INSERT INTO esocial_eventos (
       empresa_id, socio_id, competencia, passo_id, tipo_evento, fase, ambiente,
       status, modo_operacao
     ) VALUES ($1, NULL, $2, $3, 'S-1299', 'mensal', $5, $4, $6)
     ON CONFLICT DO NOTHING`,
    [empresaId, competencia, PASSO_ID, STATUS.PENDENTE, modo === 'sandbox' ? 'restrita' : 'producao', modo],
  );
  return buscarEventoOficial(empresaId, competencia, modo);
}

async function atualizarEvento(id, patch = {}) {
  const permitidas = new Set([
    'xml', 'xml_assinado', 'protocolo_envio', 'cd_resposta_lote',
    'desc_resposta_lote', 'cd_resposta_evento', 'nr_recibo', 'status',
    'erros', 'ocorrencias', 'eventos_retorno', 'resposta_envio',
    'resposta_consulta', 'enviado_em', 'consultado_em',
  ]);
  const json = new Set(['erros', 'ocorrencias', 'eventos_retorno']);
  const dados = {};
  for (const [chave, valor] of Object.entries(patch)) {
    if (permitidas.has(chave)) dados[chave] = valor;
  }
  if (dados.xml != null) {
    dados.xml = encryptSensitiveFields('esocial_eventos', { xml: dados.xml }).xml;
  }
  if (dados.xml_assinado != null) {
    dados.xml_assinado = encryptSensitiveFields('esocial_eventos', {
      xml_assinado: dados.xml_assinado,
    }).xml_assinado;
  }
  const campos = [];
  const valores = [id];
  for (const [chave, valor] of Object.entries(dados)) {
    valores.push(json.has(chave) ? JSON.stringify(valor ?? []) : valor);
    campos.push(`${chave} = $${valores.length}${json.has(chave) ? '::jsonb' : ''}`);
  }
  if (!campos.length) return;
  campos.push('atualizado_em = NOW()');
  await pool.query(`UPDATE esocial_eventos SET ${campos.join(', ')} WHERE id = $1`, valores);
}

async function reivindicarEventoParaEnvio(evento, repetir) {
  const statusPermitido = evento.status === STATUS.PENDENTE
    || (repetir && evento.status === STATUS.ERRO);
  if (!statusPermitido) return null;

  const result = await pool.query(
    `UPDATE esocial_eventos
        SET status = $2,
            erros = '[]'::jsonb,
            atualizado_em = NOW()
      WHERE id = $1
        AND status = $3
      RETURNING *`,
    [evento.id, STATUS.ENVIANDO, evento.status],
  );
  return result.rows[0] ? decryptEsocialEventoRow(result.rows[0]) : null;
}

/** O que fazer nos erros conhecidos do S-1299. */
const O_QUE_FAZER_S1299 = {
  620: 'Este mês já foi fechado no eSocial antes (por outro sistema ou pelo portal). Não precisa fechar de novo: se a DCTFWeb do mês aparece como omissa, ela ficou "em andamento" — transmita-a no e-CAC (DCTFWeb).',
};

/**
 * Motivo real da recusa: ocorrências de erro (tipo 1) do evento, não o texto do lote
 * ("Lote processado com sucesso" vinha como erro e escondia o motivo).
 */
function errosDoEvento(evento) {
  if (evento.status !== STATUS.ERRO) return Array.isArray(evento.erros) ? evento.erros : [];
  const ocorr = [
    ...(Array.isArray(evento.ocorrencias) ? evento.ocorrencias : []),
    ...(Array.isArray(evento.eventos_retorno) ? evento.eventos_retorno.flatMap((e) => e?.ocorrencias || []) : []),
  ];
  const vistos = new Set();
  const erros = ocorr
    .filter((o) => Number(o?.tipo) === 1 && o?.descricao)
    .filter((o) => { const k = `${o.codigo}|${o.descricao}`; if (vistos.has(k)) return false; vistos.add(k); return true; })
    .map((o) => ({
      codigo: o.codigo ?? null,
      msg: `Recusado (${o.codigo}): ${String(o.descricao).split(/\s*A[çc][ãa]o sugerida:/i)[0].trim()}`,
      oQueFazer: O_QUE_FAZER_S1299[o.codigo] || null,
    }));
  if (erros.length) return erros;
  return Array.isArray(evento.erros) ? evento.erros : [];
}

function estadoEvento(evento) {
  if (!evento) return { status: 'pendente', concluido: false, aguardando: false };
  const concluido = evento.status === STATUS.SUCESSO && !!evento.nr_recibo;
  const aguardando = evento.status === STATUS.AGUARDANDO ||
    (!!evento.protocolo_envio && !evento.nr_recibo && evento.status !== STATUS.ERRO);
  return {
    status: concluido ? 'sucesso' : aguardando ? 'processando' : evento.status || 'pendente',
    concluido,
    aguardando,
    protocolo: evento.protocolo_envio || null,
    recibo: evento.nr_recibo || null,
    mock: evento.modo_operacao === 'sandbox',
    erros: errosDoEvento(evento),
  };
}

async function buscarSinaisMovimento(empresaId, competencia) {
  const eventos = await pool.query(
    `SELECT tipo_evento, passo_id, nr_recibo, status
       FROM esocial_eventos
      WHERE empresa_id = $1
        AND competencia = $2
        AND tipo_evento IN ('S-1200', 'S-1200+S-1210', 'S-1210')
        AND status IN ('sucesso_201', 'aguardando_101', 'enviado')
        AND COALESCE(modo_operacao, 'producao') <> 'sandbox'`,
    [empresaId, competencia],
  );

  const bloqueios = [];
  if (eventos.rows.length) {
    bloqueios.push('Existem eventos periódicos reais desta competência no histórico local. Revise antes de fechar sem movimento.');
  }
  return { bloqueios, eventos: eventos.rows };
}

async function possuiS1000OficialLocal(empresaId, consultar = (...args) => pool.query(...args)) {
  const result = await consultar(
    `SELECT 1
       FROM esocial_eventos
      WHERE empresa_id = $1
        AND tipo_evento = 'S-1000'
        AND status = 'sucesso_201'
        AND nr_recibo IS NOT NULL
        AND ambiente = 'producao'
        AND COALESCE(modo_operacao, 'producao') <> 'sandbox'
      LIMIT 1`,
    [empresaId],
  );
  return result.rowCount > 0;
}

async function obterPrevia(empresaId, userId, competencia) {
  const comp = validarCompetencia(competencia);
  const empresa = await empresasService.buscarPorId(empresaId, userId);
  if (!empresa) return null;
  const [sinais, evento, certificado] = await Promise.all([
    buscarSinaisMovimento(empresaId, comp),
    buscarEventoOficial(empresaId, comp),
    empresaCertificado.getStatus(empresaId, userId).catch(() => ({ configurado: false })),
  ]);
  if (!competenciaEncerrada(comp)) {
    sinais.bloqueios.unshift('A competência ainda não terminou. O fechamento sem movimento só é liberado a partir do mês seguinte.');
  }
  const estado = estadoEvento(evento);

  return {
    empresa: {
      id: empresa.id,
      razaoSocial: empresa.razao_social,
      nomeFantasia: empresa.nome_fantasia,
      cnpj: empresa.cnpj,
      regime: empresa.regime_tributario,
    },
    competencia: comp,
    somenteSimulacao: false,
    pronto: sinais.bloqueios.length === 0 && !estado.concluido,
    bloqueios: sinais.bloqueios,
    certificado: {
      configurado: !!certificado?.configurado,
      expirado: !!certificado?.expirado,
      cnpjOk: certificado?.cnpjOk !== false,
      validoAte: certificado?.validoAte || null,
    },
    ...estado,
    declaracoes: DECLARACOES_FECHAMENTO,
    passos: [
      { id: 'conferencia', evento: null, titulo: 'Conferência da competência', status: sinais.bloqueios.length ? 'bloqueado' : 'pronto' },
      { id: 'cadastro', evento: 'S-1000', titulo: 'Cadastro do empregador', status: 'revisar' },
      { id: 'periodicos', evento: 'S-1200 / S-1210', titulo: 'Eventos de remuneração e pagamento', status: 'dispensado' },
      { id: 'fechamento', evento: 'S-1299', titulo: 'Fechamento sem movimento', status: 'pendente' },
      { id: 'dctfweb', evento: 'DCTFWeb', titulo: 'Atualização automática pela folha', status: 'aguardando' },
    ],
    aviso: estado.concluido
      ? (estado.mock
        ? 'Fechamento simulado registrado nesta competência. Nada foi enviado ao eSocial.'
        : 'Fechamento oficial já aceito pelo eSocial nesta competência.')
      : 'No Ambiente Simulado o fechamento é simulado; em Produção, ele é transmitido após revisar a competência.',
  };
}

async function obterReciboOriginal(empresaId, userId, competencia) {
  const comp = validarCompetencia(competencia);
  const empresa = await empresasService.buscarPorId(empresaId, userId);
  if (!empresa) return null;
  const evento = await buscarEventoOficial(empresaId, comp);
  const xml = obterXmlReciboOriginal(evento);
  if (evento?.status !== STATUS.SUCESSO || !evento.nr_recibo || !evento.protocolo_envio || !xml) {
    const err = new Error('O recibo oficial ainda não está disponível para esta competência.');
    err.status = 404;
    throw err;
  }
  return { xml, recibo: evento.nr_recibo };
}

async function obterDadosComprovante(empresaId, userId, competencia) {
  const comp = validarCompetencia(competencia);
  const empresa = await empresasService.buscarPorId(empresaId, userId);
  if (!empresa) return null;
  const evento = await buscarEventoOficial(empresaId, comp);
  const xml = obterXmlReciboOriginal(evento);
  if (evento?.status !== STATUS.SUCESSO || !evento.nr_recibo || !evento.protocolo_envio || !xml) {
    const err = new Error('O comprovante ainda não está disponível para esta competência.');
    err.status = 404;
    throw err;
  }
  return {
    competencia: comp,
    empresa: {
      id: empresa.id,
      razaoSocial: empresa.razao_social,
      nomeFantasia: empresa.nome_fantasia,
      cnpj: empresa.cnpj,
    },
    evento,
    xml,
  };
}

async function simular(empresaId, userId, { competencia, modoOperacao } = {}) {
  if ((modoOperacao || 'sandbox') !== 'sandbox') {
    const err = new Error('Com o Ambiente em Produção, use Transmitir. A simulação só existe no Ambiente Simulado.');
    err.status = 423;
    throw err;
  }

  const previa = await obterPrevia(empresaId, userId, competencia);
  if (!previa) return null;
  if (previa.concluido) return previa;
  if (!previa.pronto) {
    const err = new Error(previa.bloqueios[0] || 'A competência não está apta ao fechamento sem movimento.');
    err.status = 409;
    err.bloqueios = previa.bloqueios;
    throw err;
  }

  // Mesmo caminho da produção, gravado como simulado (modo_operacao 'sandbox'):
  // ao voltar à tela, a competência aparece fechada, com recibo e comprovante fictícios.
  const evento = await garantirEventoOficial(empresaId, previa.competencia, 'sandbox');
  const xml = gerarS1299(criarContextoXml(previa.empresa, previa.competencia));
  const envio = await enviarLote({
    cnpj: previa.empresa.cnpj,
    grupo: 3,
    eventosXmlAssinados: xml,
    ambiente: 'restrita',
    modoOperacao: 'sandbox',
  });
  const retorno = await consultarLote({
    protocolo: envio.protocoloEnvio,
    ambiente: 'restrita',
    modoOperacao: 'sandbox',
  });
  const recibo = retorno.eventos?.[0]?.nrRecibo || `MOCK-REC-${Date.now()}`;
  const respostaSimulada = '<?xml version="1.0" encoding="UTF-8"?>'
    + '<retornoProcessamentoLoteEventos simulado="true">'
    + `<status><cdResposta>201</cdResposta><descResposta>SIMULADO - nada foi enviado ao eSocial</descResposta></status>`
    + `<protocoloEnvio>${envio.protocoloEnvio}</protocoloEnvio>`
    + `<retornoEvento><cdResposta>201</cdResposta><nrRecibo>${recibo}</nrRecibo></retornoEvento>`
    + '</retornoProcessamentoLoteEventos>';
  await atualizarEvento(evento.id, {
    xml,
    protocolo_envio: envio.protocoloEnvio,
    cd_resposta_lote: 201,
    desc_resposta_lote: 'Simulado',
    cd_resposta_evento: 201,
    nr_recibo: recibo,
    resposta_consulta: respostaSimulada,
    status: STATUS.SUCESSO,
    erros: [],
    enviado_em: new Date(),
    consultado_em: new Date(),
  });
  await esocialDctfweb.registrarAposS1299(previa.empresa.id, previa.competencia, {
    nrReciboS1299: recibo,
  });

  const final = await obterPrevia(empresaId, userId, previa.competencia);
  return {
    ...final,
    mock: true,
    protocolo: envio.protocoloEnvio,
    recibo,
    aviso: 'Fechamento simulado registrado. Recibo fictício: nada foi enviado ao eSocial.',
  };
}

async function consultarProcessamento(previa, evento, userId, credenciais) {
  const auditCtx = esocialAuditoria.criarContexto({
    empresaId: previa.empresa.id,
    socioId: null,
    competencia: previa.competencia,
    passoId: PASSO_ID,
    fase: 'mensal',
    ambiente: 'producao',
    modoOperacao: 'producao',
    userId,
    eventoId: evento.id,
  });
  const retorno = await consultarLote({
    protocolo: evento.protocolo_envio,
    ambiente: 'producao',
    credenciais,
    tentativa: evento.consultado_em ? 2 : 1,
    modoOperacao: 'producao',
  });
  const avaliacao = avaliarRetorno(retorno);
  const status = avaliacao.sucesso
    ? STATUS.SUCESSO
    : avaliacao.aguardando ? STATUS.AGUARDANDO : STATUS.ERRO;
  const erros = status === STATUS.ERRO
    ? [{ msg: retorno.descResposta || 'O eSocial rejeitou o fechamento sem movimento.' }]
    : [];
  await atualizarEvento(evento.id, {
    cd_resposta_lote: retorno.cdResposta,
    desc_resposta_lote: retorno.descResposta,
    cd_resposta_evento: retorno.eventos?.[0]?.cdResposta ?? null,
    nr_recibo: avaliacao.recibo,
    eventos_retorno: retorno.eventos || [],
    ocorrencias: retorno.ocorrencias || [],
    resposta_consulta: retorno.raw || null,
    status,
    erros,
    consultado_em: new Date(),
  });
  await esocialAuditoria.registrar(auditCtx, 'consultar_lote_resposta', {
    mock: false,
    cdResposta: retorno.cdResposta,
    descResposta: retorno.descResposta,
    protocolo: evento.protocolo_envio,
    nrRecibo: avaliacao.recibo,
    ocorrencias: retorno.ocorrencias || [],
    erros,
    audit: retorno.audit,
    payload: { eventos: retorno.eventos || [] },
  });
  if (avaliacao.sucesso && avaliacao.recibo) {
    await esocialDctfweb.registrarAposS1299(previa.empresa.id, previa.competencia, {
      nrReciboS1299: avaliacao.recibo,
    });
  }
  return obterPrevia(previa.empresa.id, userId, previa.competencia);
}

async function transmitir(empresaId, userId, { competencia, modoOperacao, repetir = false } = {}) {
  if (modoOperacao !== 'producao') {
    const err = new Error('O Ambiente do escritório está em Simulado. Para transmitir de verdade, mude para Produção em Configuração do escritório.');
    err.status = 400;
    throw err;
  }
  const previa = await obterPrevia(empresaId, userId, competencia);
  if (!previa) return null;
  if (previa.bloqueios.length) {
    const err = new Error(previa.bloqueios[0]);
    err.status = 409;
    err.bloqueios = previa.bloqueios;
    throw err;
  }

  let evento = await garantirEventoOficial(empresaId, previa.competencia);
  if (evento?.status === STATUS.SUCESSO && evento.nr_recibo) return obterPrevia(empresaId, userId, previa.competencia);
  if (evento?.status === STATUS.ENVIANDO) {
    const err = new Error('O envio já foi iniciado. Para evitar duplicidade, confira o portal eSocial antes de qualquer nova tentativa.');
    err.status = 409;
    throw err;
  }

  const validacao = await empresaCertificado.validarCertificadoEmpresa(empresaId, userId, {
    hostname: 'webservices.envio.esocial.gov.br',
    ambienteSoap: 'producao',
    skipSoapPreflight: true,
  });
  if (!validacao.ok) {
    const err = new Error(validacao.mensagem || 'Certificado A1 inválido para transmissão.');
    err.status = 409;
    throw err;
  }
  const credenciais = await empresaCertificado.obterCredenciaisAtivas(empresaId, userId);

  // Um protocolo oficial significa que o lote já saiu do sistema. Mesmo que a
  // última consulta tenha falhado, repetir deve consultar o lote, nunca reenviar.
  if (evento?.protocolo_envio) {
    return consultarProcessamento(previa, evento, userId, credenciais);
  }

  if (evento?.status === STATUS.ERRO && !repetir) {
    const err = new Error('A tentativa anterior foi rejeitada. Revise o erro antes de tentar novamente.');
    err.status = 409;
    throw err;
  }

  // Um recibo oficial já persistido é prova suficiente de que o cadastro foi
  // aceito pelo eSocial e evita consumir a consulta nacional (limitada pelo
  // próprio eSocial). Só consulta o ambiente nacional quando não há essa prova.
  let possuiS1000 = await possuiS1000OficialLocal(empresaId);
  if (!possuiS1000) {
    const historico = await consultarHistoricoNacional(empresaId, null, {
      ambiente: 'producao',
      userId,
      modoOperacao: 'producao',
    });
    possuiS1000 = historico?.eventosEncontrados?.some((item) => item.tipo === 'S-1000');
  }
  if (!possuiS1000) {
    const err = new Error('S-1000 não confirmado no ambiente nacional. Confira o cadastro do empregador antes do S-1299.');
    err.status = 409;
    throw err;
  }

  const eventoReivindicado = await reivindicarEventoParaEnvio(evento, repetir);
  if (!eventoReivindicado) {
    const err = new Error('Outro envio assumiu esta competência. Atualize a tela antes de continuar.');
    err.status = 409;
    throw err;
  }
  evento = eventoReivindicado;

  const auditCtx = esocialAuditoria.criarContexto({
    empresaId,
    socioId: null,
    competencia: previa.competencia,
    passoId: PASSO_ID,
    fase: 'mensal',
    ambiente: 'producao',
    modoOperacao: 'producao',
    userId,
    eventoId: evento.id,
  });
  await esocialAuditoria.registrar(auditCtx, 'passo_iniciado', {
    payload: { evento: 'S-1299', semMovimento: true, transDCTFWeb: true },
  });

  try {
    const xml = evento.xml || gerarS1299(criarContextoXml(previa.empresa, previa.competencia, 1));
    const xmlAssinado = evento.xml_assinado || assinarEventoEsocial(xml, credenciais.pfxBuffer, credenciais.senha);
    await atualizarEvento(evento.id, { xml, xml_assinado: xmlAssinado });
    await esocialAuditoria.registrar(auditCtx, 'gerar_xml', {
      payload: { evento: 'S-1299', tamanho: xml.length, semMovimento: true },
    });
    await esocialAuditoria.registrar(auditCtx, 'assinar_xml', {
      payload: { evento: 'S-1299', comCertificado: true },
    });

    const envio = await enviarLote({
      cnpj: previa.empresa.cnpj,
      grupo: 3,
      eventosXmlAssinados: xmlAssinado,
      ambiente: 'producao',
      credenciais,
      modoOperacao: 'producao',
    });
    const rejeitado = Number(envio.cdResposta) >= 401;
    await atualizarEvento(evento.id, {
      protocolo_envio: envio.protocoloEnvio || null,
      cd_resposta_lote: envio.cdResposta,
      desc_resposta_lote: envio.descResposta,
      resposta_envio: envio.raw || null,
      ocorrencias: envio.ocorrencias || [],
      status: rejeitado ? STATUS.ERRO : STATUS.AGUARDANDO,
      erros: rejeitado ? [{ msg: envio.descResposta || 'Lote rejeitado pelo eSocial.' }] : [],
      enviado_em: new Date(),
    });
    await esocialAuditoria.registrar(auditCtx, 'enviar_lote_resposta', {
      mock: false,
      cdResposta: envio.cdResposta,
      descResposta: envio.descResposta,
      protocolo: envio.protocoloEnvio,
      ocorrencias: envio.ocorrencias || [],
      erros: rejeitado ? [{ msg: envio.descResposta || 'Lote rejeitado pelo eSocial.' }] : [],
      audit: envio.audit,
      payload: { grupo: 3, evento: 'S-1299' },
    });
    if (rejeitado || !envio.protocoloEnvio) {
      const err = new Error(envio.descResposta || 'O eSocial não devolveu protocolo para o fechamento.');
      err.status = 422;
      throw err;
    }
    evento = await buscarEventoOficial(empresaId, previa.competencia);
    return consultarProcessamento(previa, evento, userId, credenciais);
  } catch (err) {
    await atualizarEvento(evento.id, {
      status: STATUS.ERRO,
      erros: [{ msg: err.message }],
    }).catch(() => {});
    await esocialAuditoria.registrar(auditCtx, 'erro_interno', {
      mock: false,
      erros: [{ msg: err.message, detalhe: err.detalhe || null }],
      audit: err.audit,
    });
    throw err;
  }
}

module.exports = {
  errosDoEvento,
  PASSO_ID,
  STATUS,
  DECLARACOES_FECHAMENTO,
  validarCompetencia,
  competenciaEncerrada,
  criarContextoXml,
  avaliarRetorno,
  possuiS1000OficialLocal,
  obterXmlReciboOriginal,
  obterReciboOriginal,
  obterDadosComprovante,
  obterPrevia,
  simular,
  transmitir,
};
