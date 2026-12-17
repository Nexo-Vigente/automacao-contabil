/**
 * Orquestrador pipeline e-Social — gates, persistência, ações por passo.
 */
const { pool } = require('../../config/database');
const esocialService = require('./esocial.service');
const empresasService = require('../../services/empresas.service');
const empresaCertificado = require('../serpro/empresa-certificado.service');
const {
  STATUS, todosPassos, passoPorId, passoAnterior, CD_RESPOSTA_LOTE,
  PASSOS_CADASTRO_ENVIO, ACOES_DOMINIO,
} = require('./esocial-pipeline-def');
const { gerarXmlPasso, gerarIdeDmDev } = require('./esocial-xml-lp.service');
const { enrichConfigFromEmpresa } = require('./esocial-empregador.service');
const { camposDoEvento } = require('./esocial-cadastro-campos');
const { assinarEventoEsocial } = require('./esocial-xml-sign.service');
const { enviarLote, consultarLote, isSandbox, resolveModoOperacao } = require('./esocial-transmissao.service');
const { consultarHistoricoNacional, consultaFoiDegradada } = require('./esocial-consulta.service');
const esocialAuditoria = require('./esocial-auditoria.service');
const esocialDctfweb = require('./esocial-dctfweb.service');
const {
  aplicarResultadoConsulta,
  calcularPrefillCadastro,
  resumoConsultaParaUi,
  passosDispensadosPorEventos,
  normalizarEventos,
} = require('./esocial-consulta-prefill.service');
const {
  encryptSensitiveFields,
  decryptSensitiveFields,
  decryptEsocialEventoRow,
  decryptEsocialConsultaRow,
} = require('../../utils/encryptFields');

function tpAmbFromAmbiente(ambiente) {
  return ambiente === 'producao' ? 1 : 2;
}

function orientacaoPosConsulta(socio, consulta, competencia) {
  if (!consulta?.cenario) {
    return {
      texto: 'Passo 1 abaixo: Consultar histórico nacional. Isso preenche Início contrato e cadIni.',
      cadIni: '—',
      dataInicioSugerida: '—',
      alertas: [],
      prefillOk: false,
    };
  }
  const d = socio?.dados || {};
  const prefill = calcularPrefillCadastro(
    socio,
    consulta.cenario,
    consulta.eventos_encontrados || consulta.eventosEncontrados || [],
    competencia
  );
  const dataInicio = socio.dataInicioEsocial || prefill.dataInicioEsocial;
  return {
    texto: d.inicio_contrato_fonte || prefill.fonteInicioContrato,
    cadIni: d.cad_ini || prefill.cadIni,
    dataInicioSugerida: dataInicio || '—',
    alertas: consulta.mock ? ['Modo simulação — confirme no portal eSocial antes do envio real.'] : [],
    prefillOk: !!dataInicio,
  };
}

/**
 * Passos da EMPRESA: consulta nacional, tabelas S-1000/S-1005/S-1010/S-1020 e o
 * fechamento S-1299 existem uma vez por empregador — não por sócio. Ficam gravados com
 * socio_id NULL; a leitura também aceita linhas antigas gravadas por sócio (fluxo anterior),
 * para que nada já enviado volte a aparecer como pendente.
 */
const PASSOS_EMPRESA = Object.freeze([
  'consulta_nacional', 's1000', 's1005', 's1010', 's1010_inss', 's1020',
  'l2_transmitir', 'l2_consultar',
]);
const PASSOS_TABELA_EMPRESA = Object.freeze(['s1000', 's1005', 's1010', 's1010_inss', 's1020']);

function ehPassoEmpresa(passoId) {
  return PASSOS_EMPRESA.includes(passoId);
}

/** Linha de simulação (Sandbox) não vale como envio em Produção. */
function linhaValeNoModo(row, modoOperacao) {
  if (!modoOperacao || isSandbox(modoOperacao)) return true;
  return String(row?.modo_operacao || 'producao') !== 'sandbox';
}

/** Ordem de preferência entre linhas do mesmo passo da empresa. */
const ORDEM_LINHA_EMPRESA = `
  ORDER BY (status IN ('sucesso_201', 'dispensado') AND (status = 'dispensado' OR NULLIF(nr_recibo, '') IS NOT NULL)) DESC,
           (socio_id IS NULL) DESC,
           atualizado_em DESC, id DESC`;

async function carregarEventosPasso(empresaId, socioId, competencia, passoId, { modoOperacao } = {}) {
  if (ehPassoEmpresa(passoId)) {
    const res = await pool.query(
      `SELECT * FROM esocial_eventos
       WHERE empresa_id = $1
         AND (($2::text IS NULL AND competencia IS NULL) OR competencia = $2)
         AND passo_id = $3
       ${ORDEM_LINHA_EMPRESA}`,
      [empresaId, competencia || null, passoId]
    );
    const row = res.rows.find((r) => linhaValeNoModo(r, modoOperacao));
    return row ? decryptEsocialEventoRow(row) : null;
  }
  const res = await pool.query(
    `SELECT * FROM esocial_eventos
     WHERE empresa_id = $1 AND socio_id = $2
       AND (($3::text IS NULL AND competencia IS NULL) OR competencia = $3)
       AND passo_id = $4
     ORDER BY atualizado_em DESC LIMIT 1`,
    [empresaId, socioId, competencia || null, passoId]
  );
  const row = res.rows[0];
  return row ? decryptEsocialEventoRow(row) : null;
}

async function carregarEventosEmpresa(empresaId, competencia, { modoOperacao } = {}) {
  const res = await pool.query(
    `SELECT * FROM esocial_eventos
     WHERE empresa_id = $1
       AND passo_id = ANY($2::text[])
       AND (competencia IS NULL OR competencia = $3 OR $3 IS NULL)
     ${ORDEM_LINHA_EMPRESA}`,
    [empresaId, PASSOS_EMPRESA, competencia || null]
  );
  const map = {};
  for (const row of res.rows) {
    if (map[row.passo_id] || !linhaValeNoModo(row, modoOperacao)) continue;
    map[row.passo_id] = decryptEsocialEventoRow(row);
  }
  return map;
}

async function carregarTodosEventos(empresaId, socioId, competencia, { modoOperacao } = {}) {
  const res = await pool.query(
    `SELECT * FROM esocial_eventos
     WHERE empresa_id = $1 AND socio_id = $2
       AND passo_id <> ALL($4::text[])
       AND (competencia IS NULL OR competencia = $3 OR $3 IS NULL)
     ORDER BY passo_id`,
    [empresaId, socioId, competencia || null, PASSOS_EMPRESA]
  );
  const map = {};
  for (const row of res.rows) map[row.passo_id] = decryptEsocialEventoRow(row);
  Object.assign(map, await carregarEventosEmpresa(empresaId, competencia, { modoOperacao }));
  return map;
}

/**
 * S-1299 fecha a competência da EMPRESA. Só pode sair depois que todo sócio marcado
 * "Recebe pró-labore" tiver o S-1200 + S-1210 aceito; senão o período fecha sem ele
 * e o envio seguinte exigiria reabertura (S-1298).
 */
async function sociosPendentesFechamento(empresaId, competencia, { modoOperacao } = {}) {
  // Entram no fechamento os sócios marcados como ativos no eSocial e também quem
  // já teve o pró-labore aceito nesta competência: o envio feito vale por si,
  // mesmo que a marca "ativo" do cadastro esteja desligada.
  const enviados = new Set();
  if (competencia) {
    const ev = await pool.query(
      `SELECT * FROM esocial_eventos
       WHERE empresa_id = $1 AND competencia = $2
         AND socio_id IS NOT NULL
         AND passo_id IN ('l1_transmitir', 'l1_consultar')`,
      [empresaId, competencia]
    );
    for (const row of ev.rows) {
      if (!linhaValeNoModo(row, modoOperacao)) continue;
      const dec = decryptEsocialEventoRow(row);
      if (statusPasso(dec) === STATUS.SUCESSO) enviados.add(row.socio_id);
    }
  }
  const sociosRes = await pool.query(
    `SELECT id, nome, cpf FROM empresa_socios
     WHERE empresa_id = $1 AND (ativo_esocial = true OR id = ANY($2::int[]))
     ORDER BY ordem NULLS LAST, id`,
    [empresaId, [...enviados]]
  );
  const ativos = sociosRes.rows.map((r) => {
    const dec = decryptSensitiveFields('empresa_socios', r);
    return { id: r.id, nome: dec.nome || `Sócio ${r.id}`, enviado: enviados.has(r.id) };
  });
  if (!competencia) return { ativos, pendentes: [] };
  return {
    ativos,
    pendentes: ativos.filter((a) => !a.enviado),
  };
}

async function carregarLogEnvio(socioId, limit = 40) {
  try {
    return await esocialAuditoria.listarResumoUi(socioId, limit);
  } catch {
    return [];
  }
}

/** Passos cujo gate depende de nrRecibo do evento (não só cd 201 do lote). */
const PASSOS_EXIGEM_RECIBO = new Set([
  's1000', 's1005', 's1010', 's1010_inss', 's1020', 's2300',
  'l1_transmitir', 'l1_consultar', 'l2_transmitir', 'l2_consultar',
]);

const ORQ_MAX_POLL = 6;
const ORQ_POLL_MS = 2500;

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/** cdResposta 201 = sucesso; 202 = sucesso com advertência (MOS/MOD e-Social). */
function cdRespostaAceito(cd) {
  const n = Number(cd);
  return n === 201 || n === 202;
}

function eventoAceitoReceita(e) {
  return cdRespostaAceito(e?.cdResposta) && !!e?.nrRecibo;
}

function extrairReciboRow(row) {
  if (row?.nr_recibo) return row.nr_recibo;
  const eventos = parseJsonField(row?.eventos_retorno).filter(eventoContavel);
  const aceito = eventos.find(eventoAceitoReceita);
  return aceito?.nrRecibo || null;
}

function extrairCdEventoRow(row) {
  if (row?.cd_resposta_evento != null) return row.cd_resposta_evento;
  const eventos = parseJsonField(row?.eventos_retorno).filter(eventoContavel);
  return eventos.find((e) => e.cdResposta != null)?.cdResposta ?? null;
}

function extrairDescEventoRow(row) {
  const eventos = parseJsonField(row?.eventos_retorno).filter(eventoContavel);
  return eventos.find((e) => e.descResposta)?.descResposta || null;
}

function reciboCompleto(row) {
  if (!extrairReciboRow(row)) return false;
  const eventos = parseJsonField(row?.eventos_retorno).filter(eventoContavel);
  if (eventos.length > 1) {
    return eventos.every(eventoAceitoReceita);
  }
  if (eventos.length === 1) return eventoAceitoReceita(eventos[0]);
  return !eventosRetornoRejeitados(row);
}

function parseJsonField(val, fallback = []) {
  if (Array.isArray(val)) return val;
  if (typeof val === 'string') {
    try { return JSON.parse(val); } catch { return fallback; }
  }
  return fallback;
}

function eventosRetornoRejeitados(row) {
  // "Já existe" (537/106/170) NÃO é rejeição real — é evento já registrado.
  const cpf = cpfTrabDoXml(row?.xml);
  return parseJsonField(row?.eventos_retorno).some((e) => e.cdResposta >= 401 && !ocorrenciaJaExiste(e, cpf));
}

function eventoJaExisteNaReceita(row) {
  const cpf = cpfTrabDoXml(row?.xml);
  return parseJsonField(row?.eventos_retorno).some((e) => ocorrenciaJaExiste(e, cpf));
}

/** CPF do trabalhador no XML do evento (S-2300, S-1200, S-1210…); null em eventos de tabela. */
function cpfTrabDoXml(xml) {
  const m = String(xml || '').match(/<cpf(?:Trab|Benef)>(\d{11})<\/cpf(?:Trab|Benef)>/);
  return m ? m[1] : null;
}

/**
 * 106/170 citando OUTRO CPF = a matrícula já é de outro trabalhador no eSocial.
 * Isso é rejeição real (o cadastro deste sócio NÃO existe), nunca "já existe".
 */
function ocorrenciaConflitoOutroTrabalhador(ev, cpfTrab) {
  if (!cpfTrab) return false;
  return (ev?.ocorrencias || []).some((o) => {
    const m = String(o?.descricao || '').match(/CPF\s*:?\s*(\d{3}\.?\d{3}\.?\d{3}-?\d{2})/i);
    if (!m) return false;
    return m[1].replace(/\D/g, '') !== cpfTrab;
  });
}

function retornoConflitoOutroTrabalhador(row) {
  const cpf = cpfTrabDoXml(row?.xml);
  return parseJsonField(row?.eventos_retorno).some((e) => ocorrenciaConflitoOutroTrabalhador(e, cpf));
}

function passoExigeReciboReceita(passoId) {
  return PASSOS_EXIGEM_RECIBO.has(passoId);
}

/**
 * "Já existe" na Receita = evento já registrado em envio anterior → dispensado, não erro.
 * 537/538: chave duplicada (tabelas S-1000/1005/1010/1020).
 * 106: duplicidade de evento (mesma chave). 170: contrato de trabalho já cadastrado (S-2300/2200).
 */
function ocorrenciaJaExiste(ev, cpfTrab = null) {
  if (ocorrenciaConflitoOutroTrabalhador(ev, cpfTrab)) return false;
  return (ev?.ocorrencias || []).some((o) => {
    const c = Number(o.codigo);
    // MS0537 chave já existe · MS0106 duplicidade · MS0170 contrato já cadastrado.
    // MS0538 é "idade incompatível com aprendiz" — rejeição real, não "já existe".
    return c === 537 || c === 106 || c === 170;
  });
}

/** Evento "real" no retorno (descarta eco do status do lote: sem id, sem recibo, sem ocorrência). */
function eventoContavel(e) {
  return !!(e?.id || e?.nrRecibo || (e?.ocorrencias && e.ocorrencias.length));
}

/** Sucesso = todos os eventos aceitos (201/202 + nrRecibo); lote 201 sozinho não basta. */
function avaliarSucessoConsulta(ret, { cpfTrab = null } = {}) {
  const todos = ret?.eventos || [];
  const reais = todos.filter(eventoContavel);
  const eventos = reais.length ? reais : todos;
  if (ret.cdResposta === 101) {
    return { sucesso: false, aguardando: true, jaExiste: false, nrRecibo: null, eventoRejeitado: false, comAdvertencia: false, eventos };
  }
  const rejeicaoReal = eventos.some((e) => e.cdResposta >= 401 && !ocorrenciaJaExiste(e, cpfTrab));
  const jaExiste = !rejeicaoReal && eventos.some((e) => ocorrenciaJaExiste(e, cpfTrab));
  const eventoRejeitado = eventos.some((e) => e.cdResposta >= 401);
  const aceitos = eventos.filter(eventoAceitoReceita);
  const qtd = eventos.length;
  const sucesso = qtd > 0 && aceitos.length === qtd && !eventoRejeitado;
  return {
    sucesso,
    aguardando: false,
    jaExiste,
    comAdvertencia: sucesso && aceitos.some((e) => Number(e.cdResposta) === 202),
    nrRecibo: aceitos[0]?.nrRecibo || null,
    nrRecibos: aceitos.map((e) => ({ tipo: e.tipo, nrRecibo: e.nrRecibo })),
    eventoRejeitado,
    eventos,
  };
}

function statusPasso(row, dispensado = false) {
  if (dispensado) return STATUS.DISPENSADO;
  if (!row) return STATUS.PENDENTE;
  // "Dispensado" gravado por engano (matrícula de outro CPF) volta a ser erro.
  if (row.status === 'dispensado') {
    return retornoConflitoOutroTrabalhador(row) ? STATUS.ERRO : STATUS.DISPENSADO;
  }

  const rejeitado = eventosRetornoRejeitados(row);

  if (passoExigeReciboReceita(row.passo_id)) {
    if (reciboCompleto(row)) return STATUS.SUCESSO;
    if (eventoJaExisteNaReceita(row)) return STATUS.DISPENSADO; // já registrado = feito
    if (rejeitado) return STATUS.ERRO;                          // só erro se a Receita REJEITOU de verdade
    if (row.protocolo_envio) return STATUS.AGUARDANDO_101;      // enviado, aguardando a Receita processar (não é erro)
    return STATUS.PENDENTE;
  }

  if (row.status === 'sucesso_201') return STATUS.SUCESSO;
  if (row.status === 'erro') return STATUS.ERRO;
  if (row.status === 'aguardando_101') return STATUS.AGUARDANDO_101;
  return row.status || STATUS.PENDENTE;
}

function passoLiberado(passoId, competencia, eventosMap) {
  // Cálculo do pró-labore é estimativa local (não transmite evento e-Social):
  // fica sempre liberado para simular o valor antes do cadastro/transmissão.
  if (passoId === 'calcular_prolabore') return true;

  const ant = passoAnterior(passoId, competencia);
  if (!ant) return true;
  const antRow = eventosMap[ant.id];

  if (passoId.endsWith('_consultar')) {
    const transmitirId = passoId.replace('_consultar', '_transmitir');
    const txRow = eventosMap[transmitirId];
    return !!(txRow?.protocolo_envio);
  }

  const antStatus = statusPasso(antRow);
  if (antStatus === STATUS.SUCESSO || antStatus === STATUS.DISPENSADO) return true;

  // "Consultar lote" só busca o resultado do envio. Quando o próprio envio já voltou
  // processado (201 — ex.: Sandbox, que processa na hora), o lote está concluído e a
  // consulta nunca é gravada; sem isto o S-1299 ficava bloqueado para sempre.
  if (ant.id.endsWith('_consultar')) {
    const txAnt = eventosMap[ant.id.replace('_consultar', '_transmitir')];
    return statusPasso(txAnt) === STATUS.SUCESSO;
  }
  return false;
}

function separarErrosAdvertencias(msgs = [], ctx = {}) {
  const advertencias = [];
  const erros = [];
  const vistos = new Set();
  for (const m of msgs) {
    const ehAdv = Number(m.tipo) === 2 || [163, 1727].includes(Number(m.codigo));
    const key = `${m.codigo || ''}:${m.msg || ''}`;
    if (ehAdv) {
      if (!vistos.has(key)) { vistos.add(key); advertencias.push(m); }
    } else {
      erros.push(m);
    }
  }
  const errosFiltrados = erros.filter((e) => {
    if (ctx.nrRecibo && /sem (nr)?[Rr]ecibo/i.test(String(e.msg || ''))) return false;
    const key = `${e.codigo || ''}:${e.msg || ''}`;
    if (vistos.has(key)) return false;
    return true;
  });
  return { erros: errosFiltrados, advertencias };
}

/** Mapeia passo interno → linha do Painel de Pendências (estilo Domínio). */
function montarPendencia(passo) {
  if (!passo) {
    return {
      passoId: null, evento: '—', titulo: '—', situacao: 'pendente',
      protocolo: null, nrRecibo: null, recibos: [], erros: [], advertencias: [],
      descRespostaEvento: null, cdRespostaEvento: null,
    };
  }
  const { erros, advertencias } = separarErrosAdvertencias(passo.erros || [], { nrRecibo: passo.nrRecibo });
  let situacao = 'pendente';
  if (passo.status === STATUS.SUCESSO || passo.status === STATUS.DISPENSADO) {
    situacao = advertencias.length ? 'advertencia' : 'validado';
  } else if (passo.status === STATUS.AGUARDANDO_101) situacao = 'processando';
  else if (passo.status === STATUS.ERRO) situacao = 'erro';
  else if (passo.protocolo && !passo.nrRecibo) situacao = 'processando';

  const eventosRet = Array.isArray(passo.eventosRetorno) ? passo.eventosRetorno : [];
  const recibos = eventosRet
    .filter((e) => e.nrRecibo)
    .map((e) => ({ tipo: e.tipo, nrRecibo: e.nrRecibo }));

  return {
    passoId: passo.id,
    evento: passo.eventos?.join(' + ') || passo.titulo,
    titulo: passo.titulo,
    situacao,
    protocolo: passo.protocolo || null,
    nrRecibo: passo.nrRecibo || null,
    cdRespostaEvento: passo.cdRespostaEvento || null,
    descRespostaEvento: passo.descRespostaEvento || null,
    recibos: recibos.length ? recibos : (passo.nrRecibo ? [{ tipo: passo.eventos?.[0], nrRecibo: passo.nrRecibo }] : []),
    erros,
    advertencias,
    dispensadoMotivo: passo.dispensadoMotivo || null,
  };
}

function faseConcluida(pendencias) {
  return pendencias.every((p) => p.situacao === 'validado' || p.situacao === 'advertencia');
}

function mesclarConsultaNoTransmitir(passos, transmitirId, consultarId) {
  const tx = passos.find((p) => p.id === transmitirId);
  const cons = passos.find((p) => p.id === consultarId);
  if (!tx || !cons) return;
  if (cons.nrRecibo || cons.status === STATUS.SUCESSO || cons.status === STATUS.ERRO) {
    tx.status = cons.status;
    tx.nrRecibo = cons.nrRecibo || tx.nrRecibo;
    tx.cdResposta = cons.cdResposta;
    tx.cdRespostaEvento = cons.cdRespostaEvento;
    tx.descResposta = cons.descResposta;
    tx.descRespostaEvento = cons.descRespostaEvento;
    tx.erros = cons.erros;
    tx.eventosRetorno = cons.eventosRetorno;
    tx.consultadoEm = cons.consultadoEm;
  } else if (cons.protocolo && tx.status === STATUS.AGUARDANDO_101) {
    tx.protocolo = tx.protocolo || cons.protocolo;
  }
}

/**
 * Quebra um passo com vários eventos (ex.: L1 = S-1200 + S-1210) em UMA linha por
 * evento, cada uma com seu próprio recibo (mapeado por ordem de envio). Assim o
 * operador vê cada evento "Validado" separado, igual no cadastro. Mesmo lote/protocolo.
 */
function expandirPendenciaPorEvento(pendencia, eventosDef) {
  if (!pendencia?.passoId) return [];
  const evts = Array.isArray(eventosDef) ? eventosDef : [];
  if (evts.length <= 1) return [pendencia];
  const recibos = pendencia.recibos || [];
  return evts.map((evt, i) => ({
    ...pendencia,
    evento: evt,
    titulo: evt,
    nrRecibo: recibos[i]?.nrRecibo || (recibos.find((r) => r.tipo === evt)?.nrRecibo) || null,
    recibos: recibos[i] ? [recibos[i]] : [],
  }));
}

function montarFasesDominio(passos, { consultaRealizada, preparacaoMensal, fechamentoEmpresa }) {
  const map = Object.fromEntries(passos.map((p) => [p.id, p]));
  const cadastro = PASSOS_CADASTRO_ENVIO.map((id) => montarPendencia(map[id]));
  const l1 = montarPendencia(map.l1_transmitir);
  const l1Linhas = l1.passoId ? expandirPendenciaPorEvento(l1, map.l1_transmitir?.eventos) : [];
  const fechamento = montarPendencia(map.l2_transmitir);

  return {
    consultaNacional: {
      concluida: consultaRealizada,
      titulo: 'Consultar histórico nacional',
    },
    cadastramentoInicial: {
      titulo: 'Cadastro no eSocial',
      descricao: 'Empresa (S-1000 → S-1005 → S-1010 → S-1020, uma vez, no Painel mensal) + este sócio (S-2300).',
      pendencias: cadastro,
      concluida: faseConcluida(cadastro),
      liberado: consultaRealizada,
    },
    eventosPeriodicos: {
      titulo: 'Eventos Periódicos',
      descricao: 'S-1200 (remuneração) + S-1210 (pagamentos) — mesmo lote, igual Domínio; exibidos separados.',
      pendencias: l1Linhas,
      concluida: l1.situacao === 'validado',
      liberado: faseConcluida(cadastro) && preparacaoMensal?.prontoParaL1,
    },
    fechamento: {
      titulo: 'Fechamento da empresa — S-1299',
      descricao: 'Um fechamento por empresa e competência, depois do pró-labore de todos os sócios ativos. Com transDCTFWeb=S alimenta a DCTFWeb.',
      pendencias: fechamento.passoId ? [fechamento] : [],
      concluida: faseConcluida(fechamento.passoId ? [fechamento] : []),
      liberado: (l1.situacao === 'validado' || l1.situacao === 'advertencia')
        && !(fechamentoEmpresa?.pendentes?.length),
      sociosPendentes: (fechamentoEmpresa?.pendentes || []).map((p) => p.nome),
    },
  };
}

async function getUltimaConsulta(empresaId) {
  const res = await pool.query(
    `SELECT * FROM esocial_consulta_nacional WHERE empresa_id = $1 ORDER BY consultado_em DESC LIMIT 1`,
    [empresaId]
  );
  const row = res.rows[0];
  return row ? decryptEsocialConsultaRow(row) : null;
}

async function obterPipeline(socioId, userId, competencia, { modoOperacao } = {}) {
  const sandbox = isSandbox(modoOperacao);
  const modo = resolveModoOperacao(modoOperacao);
  const ambienteReceita = sandbox ? null : 'producao';
  let socio = await esocialService.buscarSocio(socioId, userId);
  if (!socio) return null;

  const consulta = await getUltimaConsulta(socio.empresaId);
  const eventosMap = await carregarTodosEventos(socio.empresaId, socioId, competencia, { modoOperacao });
  const fechamentoEmpresa = competencia
    ? await sociosPendentesFechamento(socio.empresaId, competencia, { modoOperacao })
    : { pendentes: [], ativos: [] };
  const consultaPassoOk = (eventosMap.consulta_nacional?.status === STATUS.SUCESSO
    || eventosMap.consulta_nacional?.status === 'sucesso_201')
    && !consultaFoiDegradada(consulta);

  // Consulta antiga sem início contrato salvo — reaplica prefill com competência atual
  if (consulta?.cenario && consultaPassoOk && competencia && !socio.dataInicioEsocial) {
    const aplicado = await aplicarResultadoConsulta({
      socio,
      socioId,
      userId,
      consulta: {
        cenario: consulta.cenario,
        eventosEncontrados: consulta.eventos_encontrados || [],
        mock: consulta.resultado?.mock,
      },
      competencia,
      ambiente: 'restrita',
      upsertEvento,
    });
    socio = aplicado.socio;
  }
  const certValidacao = await empresaCertificado.validarCertificadoEmpresa(socio.empresaId, userId, {
    ambienteSoap: ambienteReceita || 'restrita',
    skipSoapPreflight: true,
  })
    .catch((err) => ({
      cadastrado: false,
      ok: false,
      mensagem: err.message || 'Erro ao validar certificado.',
      detalhe: err.message,
    }));
  const logEnvio = await carregarLogEnvio(socioId);

  const proCtx = competencia
    ? await esocialService.getProlaboreMes(socioId, userId, competencia).catch(() => null)
    : null;

  // Painel de cálculo no topo grava empresa_prolabore_mensal — espelha nos passos ocultos do pipeline
  if (competencia && proCtx?.prolabore) {
    const pro = proCtx.prolabore;
    const calcOk = pro.inssSocio != null || pro.status === 'calculado';
    if (calcOk && !pro.dataPagamento) {
      const sugerida = esocialService.dataPagamentoPadrao(competencia);
      if (sugerida) {
        await pool.query(
          `UPDATE empresa_prolabore_mensal SET data_pagamento = $1, atualizado_em = NOW() WHERE id = $2`,
          [sugerida, pro.id]
        );
        pro.dataPagamento = sugerida;
      }
    } else if (calcOk) {
      const sugerida = esocialService.dataPagamentoPadrao(competencia);
      if (sugerida && pro.dataPagamento !== sugerida) {
        await pool.query(
          `UPDATE empresa_prolabore_mensal SET data_pagamento = $1, atualizado_em = NOW() WHERE id = $2`,
          [sugerida, pro.id]
        );
        pro.dataPagamento = sugerida;
      }
    }
    if (calcOk && statusPasso(eventosMap.calcular_prolabore) !== STATUS.SUCESSO) {
      await upsertEvento({
        empresaId: socio.empresaId, socioId, competencia, passoId: 'calcular_prolabore',
        fase: 'mensal', ambiente: 'restrita',
        patch: { status: STATUS.SUCESSO },
      });
      eventosMap.calcular_prolabore = { ...eventosMap.calcular_prolabore, status: STATUS.SUCESSO };
    }
    if (pro.dataPagamento && statusPasso(eventosMap.data_pagamento) !== STATUS.SUCESSO) {
      await upsertEvento({
        empresaId: socio.empresaId, socioId, competencia, passoId: 'data_pagamento',
        fase: 'mensal', ambiente: 'restrita',
        patch: { status: STATUS.SUCESSO },
      });
      eventosMap.data_pagamento = { ...eventosMap.data_pagamento, status: STATUS.SUCESSO };
    }
  }

  const passos = todosPassos(competencia).map((def) => {
    const row = eventosMap[def.id];
    // "Dispensado" por matrícula de outro CPF não vale — statusPasso devolve erro.
    let dispensadoNacional = row?.status === STATUS.DISPENSADO && !retornoConflitoOutroTrabalhador(row);
    let st = statusPasso(row, dispensadoNacional);
    const aguardaOutrosSocios = def.id === 'l2_transmitir' && fechamentoEmpresa.pendentes.length > 0;
    const liberado = passoLiberado(def.id, competencia, eventosMap) && !aguardaOutrosSocios;
    const cdInfo = row?.cd_resposta_lote ? CD_RESPOSTA_LOTE[row.cd_resposta_lote] : null;

    return {
      id: def.id,
      ordem: def.ordem,
      fase: def.fase,
      titulo: def.titulo,
      descricao: def.descricao,
      eventos: def.eventos,
      acoes: def.acoes,
      regraFgts: def.regraFgts || null,
      competencia: def.competencia || null,
      status: liberado ? st : STATUS.BLOQUEADO,
      liberado,
      protocolo: row?.protocolo_envio || null,
      nrRecibo: extrairReciboRow(row),
      cdResposta: row?.cd_resposta_lote || null,
      cdRespostaEvento: extrairCdEventoRow(row),
      descResposta: row?.desc_resposta_lote || cdInfo?.label || null,
      descRespostaEvento: extrairDescEventoRow(row),
      erros: parseJsonField(row?.erros),
      enviadoEm: row?.enviado_em || null,
      consultadoEm: row?.consultado_em || null,
      dispensadoMotivo: dispensadoNacional ? (row?.desc_resposta_lote || 'Já existe na Receita') : null,
      eventosRetorno: parseJsonField(row?.eventos_retorno),
      bloqueioMotivo: aguardaOutrosSocios
        ? `Aguardando o pró-labore de: ${fechamentoEmpresa.pendentes.map((p) => p.nome).join(', ')}.`
        : null,
    };
  });

  mesclarConsultaNoTransmitir(passos, 'l1_transmitir', 'l1_consultar');
  mesclarConsultaNoTransmitir(passos, 'l2_transmitir', 'l2_consultar');

  const eventosConsulta = consulta?.eventos_encontrados || [];
  const resumoConsulta = consulta?.cenario
    ? resumoConsultaParaUi(
      consulta.cenario,
      eventosConsulta,
      passosDispensadosPorEventos(normalizarEventos(eventosConsulta))
    )
    : null;

  const pro = proCtx?.prolabore;
  const calcOk = pro?.inssSocio != null || pro?.status === 'calculado';

  return {
    socio,
    competencia,
    cenario: consulta?.cenario || 'pendente_consulta',
    cenarioLabel: consulta?.cenario === 'B' ? 'Migração' : consulta?.cenario === 'A' ? 'Cliente novo' : 'Consulta pendente',
    consultaRealizada: consultaPassoOk,
    prefillInicioContratoOk: !!socio.dataInicioEsocial,
    ultimaConsulta: consulta?.consultado_em || null,
    resumoConsulta,
    orientacaoInicioContrato: orientacaoPosConsulta(socio, consulta ? {
      cenario: consulta.cenario,
      eventos_encontrados: eventosConsulta,
      mock: consulta.resultado?.mock,
    } : null, competencia),
    modoOperacao: modo,
    modoSimulacao: sandbox,
    ambienteReceita,
    certificadoOk: !!certValidacao.ok,
    certificado: certValidacao,
    prontoParaEnvioReal: !!certValidacao.ok && consultaPassoOk,
    logEnvio,
    prolabore: pro || null,
    preparacaoMensal: {
      calculado: !!calcOk,
      dataPagamentoOk: !!pro?.dataPagamento,
      prontoParaL1: !!calcOk && !!pro?.dataPagamento,
    },
    fechamentoEmpresa,
    fasesDominio: montarFasesDominio(passos, { consultaRealizada: consultaPassoOk, fechamentoEmpresa, preparacaoMensal: {
      calculado: !!calcOk,
      dataPagamentoOk: !!pro?.dataPagamento,
      prontoParaL1: !!calcOk && !!pro?.dataPagamento,
    } }),
    passos,
    resumo: {
      total: passos.length,
      sucesso: passos.filter((p) => p.status === STATUS.SUCESSO || p.status === STATUS.DISPENSADO).length,
      erro: passos.filter((p) => p.status === STATUS.ERRO).length,
      pendente: passos.filter((p) => p.status === STATUS.PENDENTE || p.status === STATUS.BLOQUEADO).length,
    },
    regrasProlabore: {
      fgts: 'Categorias 722/723: pró-labore sem FGTS.',
      inssSocio: '11% sobre base (teto 2026: R$ 8.475,55).',
      inssPatronal: '20% sobre mesma base.',
      irrf: 'Lei 15.270/2025 — data pagamento no S-1210.',
    },
  };
}

async function upsertEvento({
  empresaId, socioId, competencia, passoId, tipoEvento, fase, ambiente, patch,
}) {
  const ALLOWED_PATCH_KEYS = new Set([
    'tipo_evento', 'fase', 'ambiente', 'xml', 'xml_assinado', 'xml_lista',
    'protocolo_envio', 'cd_resposta_lote', 'desc_resposta_lote',
    'cd_resposta_evento', 'nr_recibo', 'status', 'erros', 'ocorrencias',
    'eventos_retorno', 'resposta_envio', 'resposta_consulta',
    'modo_operacao', 'enviado_em', 'consultado_em',
  ]);
  const JSONB_FIELDS = new Set(['erros', 'ocorrencias', 'eventos_retorno', 'xml_lista']);
  const normalizedPatch = {};
  for (const [k, v] of Object.entries(patch)) {
    if (ALLOWED_PATCH_KEYS.has(k)) normalizedPatch[k] = v;
  }
  if (normalizedPatch.xml != null) {
    normalizedPatch.xml = encryptSensitiveFields('esocial_eventos', { xml: normalizedPatch.xml }).xml;
  }
  if (normalizedPatch.xml_assinado != null) {
    normalizedPatch.xml_assinado = encryptSensitiveFields('esocial_eventos', {
      xml_assinado: normalizedPatch.xml_assinado,
    }).xml_assinado;
  }
  for (const k of JSONB_FIELDS) {
    if (Object.prototype.hasOwnProperty.call(normalizedPatch, k)) {
      normalizedPatch[k] = JSON.stringify(normalizedPatch[k] ?? (k === 'erros' ? [] : []));
    }
  }

  const socioPersist = ehPassoEmpresa(passoId) ? null : socioId;
  const exist = await carregarEventosPasso(empresaId, socioPersist, competencia, passoId);
  if (exist) {
    const fields = [];
    const vals = [exist.id];
    let i = 2;
    for (const [k, v] of Object.entries(normalizedPatch)) {
      const cast = JSONB_FIELDS.has(k) ? '::jsonb' : '';
      fields.push(`${k} = $${i}${cast}`);
      vals.push(v);
      i += 1;
    }
    fields.push('atualizado_em = NOW()');
    await pool.query(`UPDATE esocial_eventos SET ${fields.join(', ')} WHERE id = $1`, vals);
    return exist.id;
  }
  const ins = await pool.query(
    `INSERT INTO esocial_eventos (
      empresa_id, socio_id, competencia, passo_id, tipo_evento, fase, ambiente,
      xml, xml_assinado, xml_lista, protocolo_envio, cd_resposta_lote, desc_resposta_lote,
      cd_resposta_evento, nr_recibo, status, erros, ocorrencias, eventos_retorno,
      resposta_envio, resposta_consulta, modo_operacao, enviado_em, consultado_em
    ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10::jsonb,$11,$12,$13,$14,$15,$16,$17::jsonb,$18::jsonb,$19::jsonb,$20,$21,$22,$23,$24)
    RETURNING id`,
    [
      empresaId, socioPersist, competencia || null, passoId,
      tipoEvento || null, fase || 'cadastro', ambiente || 'restrita',
      patch.xml || null, patch.xml_assinado || null,
      JSON.stringify(patch.xml_lista || []),
      patch.protocolo_envio || null, patch.cd_resposta_lote || null,
      patch.desc_resposta_lote || null, patch.cd_resposta_evento || null,
      patch.nr_recibo || null, patch.status || 'pendente',
      JSON.stringify(patch.erros || []),
      JSON.stringify(patch.ocorrencias || []),
      JSON.stringify(patch.eventos_retorno || []),
      patch.resposta_envio || null, patch.resposta_consulta || null,
      patch.modo_operacao || null,
      patch.enviado_em || null, patch.consultado_em || null,
    ]
  );
  return ins.rows[0].id;
}

function primeiroRecibo(ret) {
  if (!ret?.eventos?.length) return null;
  const aceito = ret.eventos.find(eventoAceitoReceita);
  return aceito?.nrRecibo || null;
}

function montarErrosRetorno(ret, sucesso, { cpfTrab = null, matricula = null } = {}) {
  const erros = [];
  const advertencias = [];
  if (!sucesso && (ret?.eventos || []).some((e) => ocorrenciaConflitoOutroTrabalhador(e, cpfTrab))) {
    erros.push({
      nivel: 'lote',
      msg: `A matrícula ${matricula || 'informada'} já pertence a outro trabalhador no eSocial. `
        + 'Altere a matrícula deste sócio para uma que não esteja em uso (ou use a que ele já tem no eSocial) e envie de novo.',
    });
  }

  const pushOcorrencia = (o, evento) => {
    const item = {
      codigo: o.codigo,
      msg: o.descricao,
      localizacao: o.localizacao,
      tipo: o.tipo,
      evento: evento || null,
    };
    if (Number(o.tipo) === 2) advertencias.push(item);
    else erros.push(item);
  };

  if (!sucesso) {
    if (ret.cdResposta && ret.cdResposta !== 201) {
      erros.push({ cdResposta: ret.cdResposta, msg: ret.descResposta, nivel: 'lote' });
    }
    if (ret.cdResposta === 201) {
      const rejeitados = (ret.eventos || []).filter((e) => e.cdResposta >= 401);
      if (rejeitados.length) {
        erros.push({
          msg: 'Lote processado (201), mas o evento foi rejeitado — não há recibo válido.',
          nivel: 'lote',
        });
        for (const ev of rejeitados) {
          if (ev.descResposta) {
            erros.push({ cdResposta: ev.cdResposta, msg: ev.descResposta, evento: ev.tipo, nivel: 'evento' });
          }
        }
      } else if (!(ret.eventos || []).some(eventoAceitoReceita)) {
        erros.push({ msg: 'Lote 201 sem recibo no evento — consulte novamente ou verifique a auditoria.' });
      }
    }
  }

  for (const o of ret.ocorrencias || []) pushOcorrencia(o);
  for (const ev of ret.eventos || []) {
    for (const o of ev.ocorrencias || []) pushOcorrencia(o, ev.tipo);
  }

  return [...erros, ...advertencias];
}

async function buildXmlContext(socio, competencia, ambiente, prolabore, empCfg, opts = {}) {
  const cfg = empCfg || await enrichConfigFromEmpresa(socio.empresaId, socio.regime);
  const ideDmDev = prolabore?.ideDmDev || gerarIdeDmDev(competencia, socio.matricula || '1');
  const dataPgto = esocialService.toIsoDate(prolabore?.dataPagamento)
    || esocialService.dataPagamentoPadrao(competencia);
  const perApurPgto = dataPgto ? String(dataPgto).slice(0, 7) : null;
  const tevePagamentoMes = !dataPgto || perApurPgto === competencia;

  return {
    cnpj: socio.cnpj,
    razaoSocial: socio.razaoSocial,
    cpf: socio.cpf,
    nome: socio.nome,
    matricula: socio.matricula || '1',
    categoriaEsocial: socio.categoriaEsocial,
    codRubr: socio.codRubrica || '100',
    ideTabRubr: socio.ideTabRubr || '0001',
    codLotacao: socio.codLotacao || '1',
    cbo: socio.cbo,
    nmCargo: socio.nmCargo,
    dataInicio: socio.dataInicioEsocial,
    cadIni: socio.dados?.cad_ini || 'N',
    dados: socio.dados || {},
    valor: prolabore?.valor ?? socio.proLaboreMensal,
    liquido: prolabore?.liquido,
    irrf: prolabore?.irrf,
    competencia,
    dataPagamento: dataPgto,
    ideDmDev,
    tevePagamentoMes,
    semMovimento: false,
    transDctfWeb: opts.transDctfWeb !== false,
    tpAmb: tpAmbFromAmbiente(ambiente),
    iniValid: cfg.iniValid || '2026-05',
    classTrib: cfg.classTrib,
    codTercs: cfg.codTercs,
    fpas: cfg.fpas,
    cnaePrep: cfg.cnaePrep || '7111100',
    indOptRegEletron: cfg.indOptRegEletron ?? 0,
    // Campos editáveis na tela de cada evento.
    indCoop: cfg.indCoop,
    indConstr: cfg.indConstr,
    indDesFolha: cfg.indDesFolha,
    indPorte: cfg.indPorte,
    fap: cfg.fap,
  };
}

function passoPrecisaTransmitir(passo) {
  if (!passo) return false;
  return passo.status !== STATUS.SUCESSO
    && passo.status !== STATUS.DISPENSADO
    && passo.status !== STATUS.AGUARDANDO_101;
}

function passoConcluido(passo) {
  return passo?.status === STATUS.SUCESSO || passo?.status === STATUS.DISPENSADO;
}

/** Grava esocial_dctfweb_folha sem Serpro após S-1299 com transDCTFWeb. */
async function registrarDctfFolhaPosS1299(empresaId, competencia, nrRecibo, transDctfWeb) {
  if (transDctfWeb === false) return;
  try {
    await esocialDctfweb.registrarAposS1299(empresaId, competencia, {
      nrReciboS1299: nrRecibo,
    });
  } catch (err) {
    console.warn('[esocial] registrarAposS1299 falhou (não bloqueia fechamento):', err.message);
  }
}

/** Motivo legível para o toast: a ocorrência real, não o genérico do lote. */
function mensagemErroPasso(passo) {
  const generico = /^Lote processado \(201\), mas o evento foi rejeitado/;
  const erros = (passo?.erros || []).filter((e) => e?.msg);
  const util = erros.find((e) => !generico.test(e.msg) && e.msg !== 'Conteudo do evento inválido.');
  const nome = passo?.titulo || passo?.id || 'evento';
  if (util) return `${nome}: ${util.codigo ? `[${util.codigo}] ` : ''}${util.msg}`;
  return `O eSocial recusou ${nome}. Veja os erros da Receita no passo.`;
}

async function executarOrchestracaoPasso(socioId, userId, {
  passoId, consultPassoId, competencia, modoOperacao, transDctfWeb,
}) {
  const consultId = consultPassoId || passoId;
  let pipeline = await obterPipeline(socioId, userId, competencia, { modoOperacao });
  let passo = pipeline.passos.find((p) => p.id === passoId);
  if (!passo) {
    const err = new Error(`Passo ${passoId} não encontrado.`);
    err.status = 400;
    throw err;
  }
  if (passoConcluido(passo)) {
    return { ok: true, skip: true, passoId, pipeline };
  }

  if (passoPrecisaTransmitir(passo)) {
    await executarPasso(socioId, userId, {
      passoId, competencia, modoOperacao, acao: 'transmitir', transDctfWeb, _orquestrando: true,
    });
  }

  for (let i = 0; i < ORQ_MAX_POLL; i += 1) {
    pipeline = await obterPipeline(socioId, userId, competencia, { modoOperacao });
    passo = pipeline.passos.find((p) => p.id === passoId);
    if (passoConcluido(passo)) return { ok: true, passoId, pipeline };
    if (passo?.status === STATUS.ERRO) {
      const msg = mensagemErroPasso(passo);
      return { ok: false, passoId, erro: msg, pipeline };
    }

    const consultPasso = pipeline.passos.find((p) => p.id === consultId);
    if (consultPasso?.protocolo || passo?.protocolo) {
      await executarPasso(socioId, userId, {
        passoId: consultId,
        competencia,
        modoOperacao,
        acao: 'consultar_lote',
        transDctfWeb,
        _orquestrando: true,
      });
    }

    pipeline = await obterPipeline(socioId, userId, competencia, { modoOperacao });
    passo = pipeline.passos.find((p) => p.id === passoId);
    if (passoConcluido(passo)) return { ok: true, passoId, pipeline };
    if (passo?.status === STATUS.ERRO) {
      const msg = mensagemErroPasso(passo);
      return { ok: false, passoId, erro: msg, pipeline };
    }
    if (passo?.status === STATUS.AGUARDANDO_101 && i < ORQ_MAX_POLL - 1) {
      await sleep(ORQ_POLL_MS);
    }
  }

  pipeline = await obterPipeline(socioId, userId, competencia, { modoOperacao });
  passo = pipeline.passos.find((p) => p.id === passoId);
  if (passoConcluido(passo)) return { ok: true, passoId, pipeline };

  return {
    ok: false,
    passoId,
    aguardando: passo?.status === STATUS.AGUARDANDO_101,
    aviso: passo?.status === STATUS.AGUARDANDO_101
      ? `${passo.titulo} ainda em processamento (101). Aguarde e clique «Atualizar status».`
      : `Não foi possível concluir ${passoId}.`,
    pipeline,
  };
}

async function executarOrchestracao(socioId, userId, {
  titulo, passoIds, consultPassoMap, competencia, modoOperacao, transDctfWeb,
}) {
  const socio = await esocialService.buscarSocio(socioId, userId);
  if (!socio) return null;

  const auditCtx = esocialAuditoria.criarContexto({
    empresaId: socio.empresaId,
    socioId,
    competencia,
    passoId: titulo,
    fase: 'orquestracao',
    ambiente: isSandbox(modoOperacao) ? 'restrita' : 'producao',
    modoOperacao: resolveModoOperacao(modoOperacao),
    userId,
  });
  await esocialAuditoria.registrar(auditCtx, 'orquestracao_iniciada', {
    payload: { titulo, passoIds, modoOperacao },
  });

  for (const passoId of passoIds) {
    const r = await executarOrchestracaoPasso(socioId, userId, {
      passoId,
      consultPassoId: consultPassoMap?.[passoId] || (passoId.endsWith('_transmitir') ? passoId.replace('_transmitir', '_consultar') : passoId),
      competencia,
      modoOperacao,
      transDctfWeb,
    });
    if (!r.ok) {
      await esocialAuditoria.registrar(auditCtx, 'orquestracao_interrompida', {
        erros: [{ msg: r.erro || r.aviso, passoId: r.passoId }],
        payload: { passoId: r.passoId },
      });
      return {
        ok: false,
        passoId: r.passoId,
        erro: r.erro,
        aviso: r.aviso,
        aguardando: r.aguardando,
        pipeline: r.pipeline || await obterPipeline(socioId, userId, competencia, { modoOperacao }),
      };
    }
  }

  await esocialAuditoria.registrar(auditCtx, 'orquestracao_concluida', { payload: { titulo, passoIds } });
  return {
    ok: true,
    pipeline: await obterPipeline(socioId, userId, competencia, { modoOperacao }),
  };
}

async function executarPasso(socioId, userId, {
  passoId, competencia, modoOperacao, acao, dataPagamento, valor, transDctfWeb, _orquestrando, passosEmpresa,
}) {
  if (!_orquestrando && passoId === ACOES_DOMINIO.CADASTRO_EMPRESA) {
    const pl0 = await obterPipeline(socioId, userId, competencia, { modoOperacao });
    if (!pl0) return null;
    if (!pl0.consultaRealizada && !isSandbox(modoOperacao)) {
      const err = new Error('Verifique a empresa no eSocial antes de enviar o cadastro.');
      err.status = 409;
      throw err;
    }
    // `passosEmpresa` envia só os eventos escolhidos (um botão por evento).
    const escolhidos = Array.isArray(passosEmpresa) && passosEmpresa.length
      ? PASSOS_TABELA_EMPRESA.filter((id) => passosEmpresa.includes(id))
      : [...PASSOS_TABELA_EMPRESA];
    return executarOrchestracao(socioId, userId, {
      titulo: escolhidos.length === 1 ? `Cadastro da empresa — ${escolhidos[0]}` : 'Cadastro da empresa',
      passoIds: escolhidos,
      competencia,
      modoOperacao,
    });
  }
  if (!_orquestrando && passoId === ACOES_DOMINIO.CADASTRO_INICIAL) {
    const pl0 = await obterPipeline(socioId, userId, competencia, { modoOperacao });
    if (!pl0) return null;
    const tabelasPendentes = PASSOS_TABELA_EMPRESA
      .filter((id) => !passoConcluido(pl0.passos.find((p) => p.id === id)));
    if (tabelasPendentes.length) {
      const err = new Error('Envie primeiro o cadastro da empresa no eSocial (Painel mensal → Empresa no eSocial).');
      err.status = 409;
      throw err;
    }
    return executarOrchestracao(socioId, userId, {
      titulo: 'Cadastro do sócio (S-2300)',
      passoIds: PASSOS_CADASTRO_ENVIO.filter((id) => !PASSOS_TABELA_EMPRESA.includes(id)),
      competencia,
      modoOperacao,
    });
  }
  if (!_orquestrando && passoId === ACOES_DOMINIO.EVENTOS_PERIODICOS) {
    return executarOrchestracao(socioId, userId, {
      titulo: 'Eventos Periódicos L1',
      passoIds: ['l1_transmitir'],
      consultPassoMap: { l1_transmitir: 'l1_consultar' },
      competencia,
      modoOperacao,
    });
  }
  if (!_orquestrando && passoId === ACOES_DOMINIO.FECHAMENTO) {
    const pl0 = await obterPipeline(socioId, userId, competencia, { modoOperacao });
    if (!pl0) return null;
    if (pl0.fechamentoEmpresa?.pendentes?.length) {
      const nomes = pl0.fechamentoEmpresa.pendentes.map((p) => p.nome).join(', ');
      const err = new Error(`Fechamento bloqueado: falta enviar o pró-labore de ${nomes}. O S-1299 fecha a empresa inteira.`);
      err.status = 409;
      throw err;
    }
    return executarOrchestracao(socioId, userId, {
      titulo: 'Fechamento S-1299',
      passoIds: ['l2_transmitir'],
      consultPassoMap: { l2_transmitir: 'l2_consultar' },
      competencia,
      modoOperacao,
      transDctfWeb,
    });
  }

  const sandbox = isSandbox(modoOperacao);
  const ambiente = sandbox ? 'restrita' : 'producao';

  const socio = await esocialService.buscarSocio(socioId, userId);
  if (!socio) return null;

  const def = passoPorId(passoId, competencia);
  if (!def) {
    const err = new Error('Passo inválido.');
    err.status = 400;
    throw err;
  }

  const auditCtx = esocialAuditoria.criarContexto({
    empresaId: socio.empresaId,
    socioId,
    competencia: def.competencia ? competencia : null,
    passoId,
    fase: def.fase,
    ambiente,
    modoOperacao: resolveModoOperacao(modoOperacao),
    userId,
  });
  await esocialAuditoria.registrar(auditCtx, 'passo_iniciado', {
    payload: { acao, competencia, modoOperacao, transDctfWeb },
  });

  const pipeline = await obterPipeline(socioId, userId, competencia, { modoOperacao });
  const passoAtual = pipeline.passos.find((p) => p.id === passoId);
  if (!passoAtual?.liberado) {
    const err = new Error(passoAtual?.bloqueioMotivo || 'Passo bloqueado — conclua o passo anterior com sucesso (recibo 201).');
    err.status = 409;
    throw err;
  }

  const passosCadastro = [
    's1000', 's1005', 's1010', 's1010_inss', 's1020', 's2300',
    'l1_transmitir', 'l2_transmitir',
  ];
  if (passosCadastro.includes(passoId) && acao === 'transmitir' && !pipeline.consultaRealizada && !sandbox) {
    const err = new Error('Consulte o histórico nacional primeiro — o sistema precisa saber o que já existe na Receita.');
    err.status = 409;
    throw err;
  }

  if (passoAtual.status === STATUS.DISPENSADO) {
    const err = new Error('Este passo está dispensado — evento já existe na Receita. Não reenvie.');
    err.status = 409;
    throw err;
  }

  const ehTransmitirReceita = passosCadastro.includes(passoId) && acao === 'transmitir';
  if (ehTransmitirReceita && !sandbox) {
    const cert = pipeline.certificado
      || await empresaCertificado.validarCertificadoEmpresa(socio.empresaId, userId, { ambienteSoap: ambiente });
    if (!cert.ok) {
      const msg = cert.mensagem || 'Certificado não apto para envio à Receita.';
      await esocialAuditoria.registrar(auditCtx, 'certificado_pre_voo_falhou', {
        erros: [{ msg, detalhe: cert.detalhe || null }],
        payload: cert,
      });
      await upsertEvento({
        empresaId: socio.empresaId,
        socioId,
        competencia: def.competencia ? competencia : null,
        passoId,
        fase: def.fase,
        ambiente,
        patch: {
          status: STATUS.ERRO,
          erros: [{ msg, detalhe: cert.detalhe || null, fase: 'pre_voo' }],
          enviado_em: new Date(),
          modo_operacao: resolveModoOperacao(modoOperacao),
        },
      });
      const err = new Error(msg);
      err.status = 412;
      throw err;
    }
  }

  if (passoId === 'consulta_nacional') {
    const r = await consultarHistoricoNacional(socio.empresaId, socioId, { ambiente: 'producao', userId, modoOperacao });
    const aplicado = await aplicarResultadoConsulta({
      socio,
      socioId,
      userId,
      consulta: r,
      competencia,
      ambiente,
      upsertEvento,
    });
    await esocialAuditoria.registrar(auditCtx, 'consulta_nacional', {
      payload: { cenario: r.cenario, mock: r.mock, eventos: r.eventosEncontrados?.length },
    });
    await upsertEvento({
      empresaId: socio.empresaId, socioId, competencia: null, passoId,
      fase: 'prep', ambiente,
      patch: {
        status: STATUS.SUCESSO,
        consultado_em: new Date(),
        modo_operacao: resolveModoOperacao(modoOperacao),
      },
    });
    return {
      ok: true,
      consulta: r,
      prefill: aplicado.prefill,
      resumoConsulta: aplicado.resumo,
      socio: aplicado.socio,
      aviso: r.mock ? 'Modo simulação — confirme no portal eSocial antes do envio real.' : undefined,
      pipeline: await obterPipeline(socioId, userId, competencia, { modoOperacao }),
    };
  }

  if (passoId === 'calcular_prolabore') {
    const calcCtx = await esocialService.calcularProlaboreMes(socioId, userId, competencia, valor);
    const dmDev = gerarIdeDmDev(competencia, calcCtx?.socio?.matricula || '1');
    await pool.query(
      `UPDATE empresa_prolabore_mensal SET ide_dm_dev = $1, atualizado_em = NOW() WHERE socio_id = $2 AND competencia = $3`,
      [dmDev, socioId, competencia]
    );
    const calcPro = calcCtx?.prolabore;
    await esocialAuditoria.registrar(auditCtx, 'calcular_prolabore', {
      payload: {
        valor: calcPro?.valor,
        inssSocio: calcPro?.inssSocio,
        inssPatronal: calcPro?.inssPatronal,
        irrf: calcPro?.irrf,
        liquido: calcPro?.liquido,
        dataPagamento: calcPro?.dataPagamento,
      },
    });
    await upsertEvento({
      empresaId: socio.empresaId, socioId, competencia, passoId,
      fase: 'mensal', ambiente,
      patch: {
        status: STATUS.SUCESSO,
        modo_operacao: resolveModoOperacao(modoOperacao),
        erros: [],
      },
    });
    await upsertEvento({
      empresaId: socio.empresaId, socioId, competencia, passoId: 'data_pagamento',
      fase: 'mensal', ambiente,
      patch: { status: STATUS.SUCESSO, modo_operacao: resolveModoOperacao(modoOperacao) },
    });
    return { ok: true, pipeline: await obterPipeline(socioId, userId, competencia, { modoOperacao }) };
  }

  if (passoId === 'data_pagamento') {
    if (!dataPagamento) {
      const err = new Error('Informe a data de pagamento.');
      err.status = 400;
      throw err;
    }
    const ctx = await esocialService.getProlaboreMes(socioId, userId, competencia);
    await pool.query(
      `UPDATE empresa_prolabore_mensal SET data_pagamento = $1, atualizado_em = NOW() WHERE id = $2`,
      [dataPagamento, ctx.prolabore.id]
    );
    await esocialAuditoria.registrar(auditCtx, 'data_pagamento', { payload: { dataPagamento } });
    await upsertEvento({
      empresaId: socio.empresaId, socioId, competencia, passoId,
      fase: 'mensal', ambiente,
      patch: { status: STATUS.SUCESSO, modo_operacao: resolveModoOperacao(modoOperacao) },
    });
    return { ok: true, pipeline: await obterPipeline(socioId, userId, competencia, { modoOperacao }) };
  }

  const proCtx = await esocialService.getProlaboreMes(socioId, userId, competencia).catch(() => null);
  const pro = proCtx?.prolabore || {};

  const empCfg = await enrichConfigFromEmpresa(socio.empresaId, socio.regime);
  const xmlCtx = await buildXmlContext(socio, competencia, ambiente, {
    ...pro,
    dataPagamento: dataPagamento || pro.dataPagamento,
  }, empCfg, { transDctfWeb });

  if (acao === 'consultar_lote' || passoId.endsWith('_consultar')) {
    const transmitirId = passoId.endsWith('_consultar')
      ? passoId.replace('_consultar', '_transmitir')
      : passoId;
    const compConsulta = passoId.endsWith('_consultar') || def.fase === 'mensal' ? competencia : null;
    const row = await carregarEventosPasso(socio.empresaId, socioId, compConsulta, transmitirId, { modoOperacao });
    if (!row?.protocolo_envio) {
      const err = new Error('Nenhum protocolo para consultar — transmita o lote primeiro.');
      err.status = 400;
      throw err;
    }
    const cred = await empresaCertificado.obterCredenciaisAtivas(socio.empresaId, userId).catch(() => null);
    const tentativa = (row.consultado_em ? 2 : 1);
    await esocialAuditoria.registrar(auditCtx, 'consultar_lote_requisicao', {
      protocolo: row.protocolo_envio,
      payload: { tentativa, protocolo: row.protocolo_envio },
    });
    let ret;
    try {
      ret = await consultarLote({
        protocolo: row.protocolo_envio,
        ambiente,
        credenciais: cred,
        tentativa,
        modoOperacao,
      });
    } catch (e) {
      await esocialAuditoria.registrar(auditCtx, 'consultar_lote_erro', {
        mock: sandbox,
        erros: [{ msg: e.message, detalhe: e.detalhe || null }],
        audit: e.audit,
      });
      throw e;
    }

    const avaliacao = avaliarSucessoConsulta(ret, { cpfTrab: cpfTrabDoXml(row.xml) });
    const sucesso = avaliacao.sucesso;
    const nrRecibo = avaliacao.nrRecibo;
    const passoPersist = passoId.endsWith('_consultar') ? passoId : transmitirId;
    const compPersist = def.competencia ? competencia : null;
    const errosConsulta = montarErrosRetorno(ret, sucesso, {
      cpfTrab: cpfTrabDoXml(row.xml),
      matricula: (String(row.xml || '').match(/<matricula>([^<]+)<\/matricula>/) || [])[1] || null,
    });

    await esocialAuditoria.registrar(auditCtx, 'consultar_lote_resposta', {
      mock: ret.mock,
      cdResposta: ret.cdResposta,
      descResposta: ret.descResposta,
      protocolo: row.protocolo_envio,
      nrRecibo,
      ocorrencias: ret.ocorrencias,
      erros: errosConsulta,
      audit: ret.audit,
      payload: { eventos: ret.eventos, tentativa },
    });

    const eventoId = await upsertEvento({
      empresaId: socio.empresaId, socioId, competencia: compPersist, passoId: passoPersist,
      tipoEvento: def.eventos?.[0], fase: def.fase, ambiente,
      patch: {
        protocolo_envio: row.protocolo_envio,
        cd_resposta_lote: ret.cdResposta,
        desc_resposta_lote: ret.descResposta,
        cd_resposta_evento: ret.eventos?.find((e) => e.cdResposta)?.cdResposta ?? null,
        nr_recibo: nrRecibo,
        eventos_retorno: ret.eventos || [],
        ocorrencias: ret.ocorrencias || [],
        resposta_consulta: ret.raw || null,
        status: sucesso
          ? STATUS.SUCESSO
          : avaliacao.jaExiste
            ? STATUS.DISPENSADO
            : (avaliacao.aguardando || ret.cdResposta === 101 ? STATUS.AGUARDANDO_101 : STATUS.ERRO),
        consultado_em: new Date(),
        erros: avaliacao.jaExiste ? [] : errosConsulta,
        modo_operacao: resolveModoOperacao(modoOperacao),
      },
    });
    auditCtx.eventoId = eventoId;

    if ((sucesso || avaliacao.comAdvertencia) && nrRecibo
        && (passoId === 'l2_consultar' || transmitirId === 'l2_transmitir')) {
      await pool.query(
        `UPDATE empresa_prolabore_mensal SET status = 'fechado_receita', recibo = $1, atualizado_em = NOW()
         WHERE empresa_id = $2 AND competencia = $3`,
        [nrRecibo, socio.empresaId, competencia]
      );
      await registrarDctfFolhaPosS1299(socio.empresaId, competencia, nrRecibo, transDctfWeb);
    }

    return {
      ok: sucesso,
      retornoReceita: ret,
      mock: ret.mock,
      pipeline: await obterPipeline(socioId, userId, competencia, { modoOperacao }),
    };
  }

  // gerar_xml + transmitir
  let xmls;
  try {
    xmls = gerarXmlPasso(passoId, xmlCtx);
    const xmlListPreview = Array.isArray(xmls) ? xmls : [xmls];
    await esocialAuditoria.registrar(auditCtx, 'gerar_xml', {
      payload: { qtd: xmlListPreview.length, eventos: def.eventos, tamanhos: xmlListPreview.map((x) => String(x||'').length) },
    });
  } catch (e) {
    await esocialAuditoria.registrar(auditCtx, 'gerar_xml_erro', {
      erros: [{ msg: e.message, stack: e.stack?.slice(0, 400) }],
    });
    if (e.status === 501) {
      await upsertEvento({
        empresaId: socio.empresaId, socioId, competencia, passoId,
        fase: def.fase, ambiente,
        patch: { status: STATUS.ERRO, erros: [{ msg: e.message }], modo_operacao: resolveModoOperacao(modoOperacao) },
      });
      throw e;
    }
    throw e;
  }

  const xmlList = Array.isArray(xmls) ? xmls : [xmls];
  const compPersist = def.competencia ? competencia : null;
  const transmitirPassoId = passoId.endsWith('_transmitir') ? passoId : passoId;

  try {
    const cred = await empresaCertificado.obterCredenciaisAtivas(socio.empresaId, userId);
    if (!cred && !sandbox) {
      throw new Error('Certificado A1 da empresa não configurado.');
    }
    const assinados = cred
      ? xmlList.map((x) => (x.startsWith('<!--') ? x : assinarEventoEsocial(x, cred.pfxBuffer, cred.senha)))
      : xmlList;

    await esocialAuditoria.registrar(auditCtx, 'enviar_lote_requisicao', {
      payload: { grupo: def.grupoLote || 1, qtdEventos: assinados.length, cnpj: socio.cnpj },
    });
    let envio;
    try {
      envio = await enviarLote({
        cnpj: socio.cnpj,
        grupo: def.grupoLote || 1,
        eventosXmlAssinados: assinados,
        ambiente,
        credenciais: cred,
        modoOperacao,
      });
    } catch (e) {
      await esocialAuditoria.registrar(auditCtx, 'enviar_lote_erro', {
        erros: [{ msg: e.message, detalhe: e.detalhe || null }],
        audit: e.audit,
      });
      throw e;
    }

    const envioOk = envio.cdResposta != null && envio.cdResposta < 401;
    const envioErro = envio.cdResposta != null && envio.cdResposta >= 401;

    await esocialAuditoria.registrar(auditCtx, 'assinar_xml', {
      payload: { qtd: assinados.length, comCertificado: !!cred },
    });
    await esocialAuditoria.registrar(auditCtx, 'enviar_lote_resposta', {
      mock: envio.mock,
      cdResposta: envio.cdResposta,
      descResposta: envio.descResposta,
      protocolo: envio.protocoloEnvio,
      ocorrencias: envio.ocorrencias,
      erros: envioErro ? [{ cdResposta: envio.cdResposta, msg: envio.descResposta }] : [],
      audit: envio.audit,
      payload: { grupo: def.grupoLote },
    });

    const eventoIdEnvio = await upsertEvento({
      empresaId: socio.empresaId, socioId, competencia: compPersist,
      passoId: transmitirPassoId,
      tipoEvento: def.eventos?.join('+'), fase: def.fase, ambiente,
      patch: {
        xml: xmlList[0],
        xml_assinado: assinados[0],
        xml_lista: xmlList.map((x, i) => ({ idx: i, xml: x, assinado: assinados[i] })),
        protocolo_envio: envio.protocoloEnvio,
        cd_resposta_lote: envio.cdResposta,
        desc_resposta_lote: envio.descResposta,
        resposta_envio: envio.raw || null,
        ocorrencias: envio.ocorrencias || [],
        // Reenvio zera o retorno do envio anterior — senão o erro velho julga o lote novo.
        eventos_retorno: [],
        cd_resposta_evento: null,
        nr_recibo: null,
        resposta_consulta: null,
        consultado_em: null,
        status: envioErro ? STATUS.ERRO : STATUS.AGUARDANDO_101,
        enviado_em: new Date(),
        erros: envioErro ? [{ cdResposta: envio.cdResposta, msg: envio.descResposta || `cdResposta ${envio.cdResposta}` }] : [],
        modo_operacao: resolveModoOperacao(modoOperacao),
      },
    });
    auditCtx.eventoId = eventoIdEnvio;

    // A linha "_consultar" guarda a resposta do lote anterior — zera junto, senão
    // o erro velho reaparece (e trava a orquestração) antes de consultar o protocolo novo.
    if (transmitirPassoId.endsWith('_transmitir')) {
      const consultarPassoId = transmitirPassoId.replace('_transmitir', '_consultar');
      const antigaConsulta = await carregarEventosPasso(socio.empresaId, socioId, compPersist, consultarPassoId, { modoOperacao });
      if (antigaConsulta) {
        await upsertEvento({
          empresaId: socio.empresaId, socioId, competencia: compPersist, passoId: consultarPassoId,
          tipoEvento: antigaConsulta.tipo_evento, fase: def.fase, ambiente,
          patch: {
            protocolo_envio: envio.protocoloEnvio || null,
            eventos_retorno: [], ocorrencias: [], erros: [],
            cd_resposta_lote: null, desc_resposta_lote: null, cd_resposta_evento: null,
            nr_recibo: null, resposta_consulta: null, consultado_em: null,
            status: envioErro ? STATUS.ERRO : STATUS.AGUARDANDO_101,
            modo_operacao: resolveModoOperacao(modoOperacao),
          },
        });
      }
    }

    if (envioErro) {
      const err = new Error(envio.descResposta || `Lote rejeitado pela Receita (cdResposta ${envio.cdResposta}).`);
      err.status = 422;
      err.cdResposta = envio.cdResposta;
      throw err;
    }

    if (!envioOk && !envio.protocoloEnvio) {
      const err = new Error(envio.descResposta || 'Resposta inesperada do webservice e-Social.');
      err.status = 502;
      throw err;
    }

    if (sandbox && envio.protocoloEnvio) {
      const credMock = await empresaCertificado.obterCredenciaisAtivas(socio.empresaId, userId).catch(() => null);
      const ret = await consultarLote({
        protocolo: envio.protocoloEnvio,
        ambiente,
        credenciais: credMock,
        tentativa: 1,
        modoOperacao,
      });
      const avaliacaoMock = avaliarSucessoConsulta(ret);
      const sucesso = avaliacaoMock.sucesso;
      const nrReciboMock = avaliacaoMock.nrRecibo;
      await esocialAuditoria.registrar(auditCtx, 'consultar_lote_resposta', {
        mock: true,
        cdResposta: ret.cdResposta,
        descResposta: ret.descResposta,
        protocolo: envio.protocoloEnvio,
        nrRecibo: nrReciboMock,
        audit: ret.audit,
        payload: { eventos: ret.eventos, autoPosEnvio: true },
      });
      await upsertEvento({
        empresaId: socio.empresaId, socioId,
        competencia: compPersist,
        passoId: transmitirPassoId,
        tipoEvento: def.eventos?.join('+'), fase: def.fase, ambiente,
        patch: {
          protocolo_envio: envio.protocoloEnvio,
          cd_resposta_lote: ret.cdResposta,
          desc_resposta_lote: ret.descResposta,
          nr_recibo: nrReciboMock,
          eventos_retorno: ret.eventos || [],
          resposta_consulta: ret.raw || null,
          status: sucesso ? STATUS.SUCESSO : STATUS.AGUARDANDO_101,
          consultado_em: new Date(),
          erros: montarErrosRetorno(ret, sucesso),
          modo_operacao: resolveModoOperacao(modoOperacao),
        },
      });
      if (sucesso && transmitirPassoId === 'l2_transmitir') {
        await pool.query(
          `UPDATE empresa_prolabore_mensal SET status = 'fechado_receita', recibo = $1, atualizado_em = NOW()
           WHERE empresa_id = $2 AND competencia = $3`,
          [ret.eventos?.[0]?.nrRecibo || 'ok', socio.empresaId, competencia]
        );
        await registrarDctfFolhaPosS1299(
          socio.empresaId,
          competencia,
          nrReciboMock || ret.eventos?.[0]?.nrRecibo,
          transDctfWeb,
        );
      }
      return {
        ok: sucesso,
        protocolo: envio.protocoloEnvio,
        mock: true,
        aviso: 'SIMULAÇÃO — transmitido e processado (201) automaticamente.',
        retornoReceita: ret,
        pipeline: await obterPipeline(socioId, userId, competencia, { modoOperacao }),
      };
    }

    return {
      ok: true,
      protocolo: envio.protocoloEnvio,
      mock: envio.mock,
      aviso: envio.mock ? 'SIMULAÇÃO — lote não enviado à Receita.' : 'Lote enviado — consulte o retorno da Receita.',
      proximoPasso: passoId.endsWith('_transmitir') ? passoId.replace('_transmitir', '_consultar') : 'consultar_lote',
      pipeline: await obterPipeline(socioId, userId, competencia, { modoOperacao }),
    };
  } catch (e) {
    await esocialAuditoria.registrar(auditCtx, 'erro_interno', {
      erros: [{ msg: e.message, detalhe: e.detalhe || null, cdResposta: e.cdResposta || null }],
      audit: e.audit,
      payload: { acao, passoId },
    });
    if (ehTransmitirReceita || acao === 'transmitir') {
      await upsertEvento({
        empresaId: socio.empresaId,
        socioId,
        competencia: compPersist,
        passoId: transmitirPassoId,
        tipoEvento: def.eventos?.join('+'),
        fase: def.fase,
        ambiente,
        patch: {
          status: STATUS.ERRO,
          erros: [{ msg: e.message, detalhe: e.detalhe || null }],
          enviado_em: new Date(),
          resposta_envio: e.detalhe || null,
          modo_operacao: resolveModoOperacao(modoOperacao),
        },
      }).catch(() => {});
    }
    throw e;
  }
}



// ─────────────────────────────────────────────────────────────────────────────
// Empresa no eSocial — cadastro do empregador e fechamento por empresa.
// As transmissões reutilizam executarPasso (mesma assinatura, lote, consulta e
// auditoria); um sócio da empresa só "conduz" a chamada — o evento é gravado
// no nível da empresa (socio_id NULL) por ehPassoEmpresa().
// ─────────────────────────────────────────────────────────────────────────────

async function sociosDaEmpresa(empresaId) {
  const res = await pool.query(
    `SELECT id, ativo_esocial FROM empresa_socios WHERE empresa_id = $1 ORDER BY ordem NULLS LAST, id`,
    [empresaId]
  );
  return res.rows;
}

async function socioCondutor(empresaId) {
  const socios = await sociosDaEmpresa(empresaId);
  const escolhido = socios.find((s) => s.ativo_esocial) || socios[0];
  if (!escolhido) {
    const err = new Error('Cadastre ao menos um sócio da empresa antes de usar o eSocial.');
    err.status = 409;
    throw err;
  }
  return escolhido.id;
}

function resumoPassoEmpresa(id, row, competencia) {
  const def = passoPorId(id, competencia) || { id, titulo: id, eventos: [] };
  const status = statusPasso(row);
  return {
    id,
    titulo: def.titulo,
    eventos: def.eventos,
    status,
    concluido: status === STATUS.SUCESSO || status === STATUS.DISPENSADO,
    nrRecibo: extrairReciboRow(row),
    simulacao: row?.modo_operacao === 'sandbox',
    dispensadoMotivo: status === STATUS.DISPENSADO ? (row?.desc_resposta_lote || 'Já existe no eSocial') : null,
    erros: parseJsonField(row?.erros),
    enviadoEm: row?.enviado_em || null,
  };
}

async function obterCadastroEmpresa(empresaId, userId, competencia, { modoOperacao } = {}) {
  const empresa = await empresasService.buscarPorId(empresaId, userId);
  if (!empresa) return null;
  const sandbox = isSandbox(modoOperacao);
  const cfg = await enrichConfigFromEmpresa(empresaId, empresa.regime_tributario);
  const eventos = await carregarEventosEmpresa(empresaId, competencia, { modoOperacao });
  const tabelas = PASSOS_TABELA_EMPRESA.map((id) => resumoPassoEmpresa(id, eventos[id], competencia));
  const consulta = await getUltimaConsulta(empresaId);
  // Verificação gravada pela antiga degradação (eSocial fora do ar) não conta.
  const consultaOk = statusPasso(eventos.consulta_nacional) === STATUS.SUCESSO && !consultaFoiDegradada(consulta);
  const certificado = await empresaCertificado.validarCertificadoEmpresa(empresaId, userId, {
    ambienteSoap: sandbox ? 'restrita' : 'producao',
    skipSoapPreflight: true,
  }).catch((err) => ({ ok: false, mensagem: err.message || 'Erro ao validar certificado.' }));

  const l2 = resumoPassoEmpresa('l2_transmitir', eventos.l2_consultar?.nr_recibo ? eventos.l2_consultar : eventos.l2_transmitir, competencia);
  const fechamentoEmpresa = await sociosPendentesFechamento(empresaId, competencia, { modoOperacao });
  const cadastroConcluido = tabelas.every((t) => t.concluido);

  return {
    empresaId,
    competencia,
    modoOperacao: resolveModoOperacao(modoOperacao),
    configuracao: {
      classTrib: cfg.classTrib,
      // Sem início informado não há default seguro (o antigo 2026-05 viraria iniValid errado no S-1000).
      iniValid: cfg.iniValidInformado ? cfg.iniValid : null,
      cnaePrep: cfg.cnaePrep,
      fpas: cfg.fpas,
      codTercs: cfg.codTercs,
      confirmada: !!cfg.fpasTercsConfirmado && !!cfg.iniValidInformado,
    },
    consulta: {
      realizada: consultaOk,
      cenario: consultaOk ? (consulta?.cenario || null) : null,
      semVerificacao: consultaOk && String(consulta?.resultado?.aviso || '').startsWith(PREFIXO_SEM_VERIFICACAO),
      cenarioLabel: !consultaOk ? null : String(consulta?.resultado?.aviso || '').startsWith(PREFIXO_SEM_VERIFICACAO)
        ? 'Enviado sem verificação (decisão do usuário)'
        : consulta?.cenario === 'B'
          ? 'Empresa já cadastrada no eSocial'
          : 'Empresa ainda não cadastrada no eSocial',
      consultadoEm: consultaOk ? (consulta?.consultado_em || null) : null,
      aviso: consultaOk ? (consulta?.resultado?.aviso || null) : null,
    },
    certificadoOk: !!certificado.ok,
    certificadoMensagem: certificado.ok ? null : (certificado.mensagem || null),
    tabelas,
    cadastroConcluido,
    podeEnviarCadastro: !cadastroConcluido && !!cfg.fpasTercsConfirmado && !!cfg.iniValidInformado
      && (sandbox || !!certificado.ok),
    // Sem verificação o envio exige confirmação explícita (semVerificacao: true).
    exigeConfirmacaoSemVerificacao: !sandbox && !consultaOk,
    fechamento: {
      ...l2,
      socios: fechamentoEmpresa.ativos,
      pendentes: fechamentoEmpresa.pendentes.map((p) => p.nome),
      podeFechar: !l2.concluido && cadastroConcluido
        && fechamentoEmpresa.ativos.length > 0 && fechamentoEmpresa.pendentes.length === 0
        && (sandbox || !!certificado.ok),
    },
  };
}

async function verificarEmpresaNoEsocial(empresaId, userId, { competencia, modoOperacao } = {}) {
  const empresa = await empresasService.buscarPorId(empresaId, userId);
  if (!empresa) return null;
  const sandbox = isSandbox(modoOperacao);
  const ambiente = sandbox ? 'restrita' : 'producao';
  const modo = resolveModoOperacao(modoOperacao);
  const auditCtx = esocialAuditoria.criarContexto({
    empresaId, socioId: null, competencia: null, passoId: 'consulta_nacional',
    fase: 'prep', ambiente, modoOperacao: modo, userId,
  });

  const r = await consultarHistoricoNacional(empresaId, null, { ambiente: 'producao', userId, modoOperacao });
  const dispensados = passosDispensadosPorEventos(normalizarEventos(r?.eventosEncontrados || []));
  for (const [passoId, ev] of dispensados.entries()) {
    if (!PASSOS_TABELA_EMPRESA.includes(passoId)) continue;
    await upsertEvento({
      empresaId, socioId: null, competencia: null, passoId, fase: 'cadastro', ambiente,
      patch: {
        status: STATUS.DISPENSADO,
        nr_recibo: ev.nrRecibo,
        desc_resposta_lote: 'Já existe no eSocial — não reenviar',
        consultado_em: new Date(),
        modo_operacao: modo,
      },
    });
  }
  await upsertEvento({
    empresaId, socioId: null, competencia: null, passoId: 'consulta_nacional', fase: 'prep', ambiente,
    patch: { status: STATUS.SUCESSO, consultado_em: new Date(), modo_operacao: modo },
  });
  await esocialAuditoria.registrar(auditCtx, 'consulta_nacional', {
    payload: { cenario: r?.cenario, mock: r?.mock, eventos: r?.eventosEncontrados?.length || 0, origem: 'empresa' },
  });

  return {
    ok: true,
    aviso: r?.aviso || null,
    cadastro: await obterCadastroEmpresa(empresaId, userId, competencia, { modoOperacao }),
  };
}

const PREFIXO_SEM_VERIFICACAO = 'Sem verificação';

/**
 * Envio sem a consulta prévia, por decisão explícita do usuário (ex.: dias 1 a 7,
 * quando o eSocial proíbe a consulta). Não é fallback silencioso: exige semVerificacao:true
 * vindo de um modal, fica gravado (esocial_consulta_nacional + auditoria) e a tela mostra.
 * É seguro porque o próprio eSocial recusa o S-1000 duplicado (MS0537), e essa recusa
 * vira "Já existe" (dispensado) em vez de erro.
 */
async function registrarEnvioSemVerificacao(empresaId, userId, { modoOperacao } = {}) {
  const modo = resolveModoOperacao(modoOperacao);
  const resultado = {
    cenario: 'A',
    cenarioLabel: 'Enviado sem verificação',
    eventosEncontrados: [],
    mock: false,
    aviso: `${PREFIXO_SEM_VERIFICACAO}: o usuário confirmou o envio do cadastro sem consultar o eSocial antes. Se algum evento já existir lá, o eSocial recusa (MS0537) e a plataforma marca como "Já existe".`,
  };
  const enc = encryptSensitiveFields('esocial_consulta_nacional', {
    resultado: JSON.stringify(resultado),
    eventos_encontrados: JSON.stringify([]),
  });
  await pool.query(
    `INSERT INTO esocial_consulta_nacional (empresa_id, socio_id, tipo_consulta, ambiente, resultado, eventos_encontrados, cenario)
     VALUES ($1, NULL, 'sem_verificacao', 'producao', $2::jsonb, $3::jsonb, 'A')`,
    [empresaId, enc.resultado, enc.eventos_encontrados]
  );
  await upsertEvento({
    empresaId, socioId: null, competencia: null, passoId: 'consulta_nacional', fase: 'prep', ambiente: 'producao',
    patch: { status: STATUS.SUCESSO, consultado_em: new Date(), modo_operacao: modo },
  });
  const auditCtx = esocialAuditoria.criarContexto({
    empresaId, socioId: null, competencia: null, passoId: 'consulta_nacional',
    fase: 'prep', ambiente: 'producao', modoOperacao: modo, userId,
  });
  await esocialAuditoria.registrar(auditCtx, 'consulta_nacional', {
    payload: { semVerificacao: true, origem: 'empresa', decididoPor: userId },
  });
}

async function enviarCadastroEmpresa(empresaId, userId, { competencia, modoOperacao, semVerificacao, passoId } = {}) {
  const atual = await obterCadastroEmpresa(empresaId, userId, competencia, { modoOperacao });
  if (!atual) return null;
  if (passoId != null && !PASSOS_TABELA_EMPRESA.includes(passoId)) {
    const err = new Error('Evento de cadastro inválido.');
    err.status = 400;
    throw err;
  }
  if (passoId) {
    const tabela = atual.tabelas.find((t) => t.id === passoId);
    if (tabela?.concluido) {
      return { ok: true, aviso: `${tabela.titulo || passoId} já foi aceito pelo eSocial.`, cadastro: atual };
    }
    // O eSocial recusa qualquer tabela sem o S-1000 aceito antes.
    const s1000 = atual.tabelas.find((t) => t.id === 's1000');
    if (passoId !== 's1000' && !s1000?.concluido) {
      const err = new Error('Envie primeiro o S-1000 (Empregador): o eSocial recusa as outras tabelas sem ele.');
      err.status = 409;
      throw err;
    }
  }
  if (atual.cadastroConcluido) {
    return { ok: true, aviso: 'O cadastro da empresa já está concluído no eSocial.', cadastro: atual };
  }
  if (!atual.configuracao.confirmada) {
    const err = new Error('Confirme os dados da empresa (Editar dados) antes de enviar o cadastro.');
    err.status = 409;
    throw err;
  }
  if (!isSandbox(modoOperacao) && !atual.certificadoOk) {
    const err = new Error(atual.certificadoMensagem || 'Certificado A1 da empresa não está apto para o envio.');
    err.status = 412;
    throw err;
  }
  if (!atual.consulta.realizada) {
    if (!isSandbox(modoOperacao)) {
      if (semVerificacao !== true) {
        const err = new Error('A empresa não foi verificada no eSocial. Confirme o envio sem verificação ou clique em “Verificar no eSocial”.');
        err.status = 409;
        throw err;
      }
      await registrarEnvioSemVerificacao(empresaId, userId, { modoOperacao });
    } else {
      // Sandbox: a verificação é simulada (lê só o cache local, sem rede).
      await verificarEmpresaNoEsocial(empresaId, userId, { competencia, modoOperacao });
    }
  }
  const condutor = await socioCondutor(empresaId);
  const res = await executarPasso(condutor, userId, {
    passoId: ACOES_DOMINIO.CADASTRO_EMPRESA, competencia, modoOperacao, passosEmpresa: passoId ? [passoId] : null,
  });
  return {
    ok: !!res?.ok,
    erro: res?.erro || null,
    aviso: res?.aviso || null,
    aguardando: !!res?.aguardando,
    cadastro: await obterCadastroEmpresa(empresaId, userId, competencia, { modoOperacao }),
  };
}

/**
 * Um evento de cadastro aberto na tela: campos com a regra do leiaute, valores atuais,
 * situação/erros do último envio, o XML que será enviado agora (sem assinatura) e o último
 * XML enviado. Só leitura: não transmite nada.
 */
async function previaEventoEmpresa(empresaId, userId, passoId, { competencia, modoOperacao } = {}) {
  if (!PASSOS_TABELA_EMPRESA.includes(passoId)) {
    const err = new Error('Evento de cadastro inválido.');
    err.status = 400;
    throw err;
  }
  const empresa = await empresasService.buscarPorId(empresaId, userId);
  if (!empresa) return null;
  const sandbox = isSandbox(modoOperacao);
  // Mesmo caminho do envio (executarPasso): o XML da tela é o XML que vai.
  const condutorId = await socioCondutor(empresaId);
  const socio = await esocialService.buscarSocio(condutorId, userId);
  const cfg = await enrichConfigFromEmpresa(empresaId, socio?.regime);
  const ctx = await buildXmlContext(socio, competencia, sandbox ? 'restrita' : 'producao', null, cfg);
  const eventos = await carregarEventosEmpresa(empresaId, competencia, { modoOperacao });
  const row = eventos[passoId] || null;

  let xml = null;
  let xmlErro = null;
  try {
    const gerado = gerarXmlPasso(passoId, ctx);
    xml = Array.isArray(gerado) ? gerado.join('\n\n') : gerado;
  } catch (e) {
    xmlErro = e.message;
  }
  let xmlEnviado = row?.xml || null;
  if (!xmlEnviado && row?.xml_lista) {
    const lista = parseJsonField(row.xml_lista);
    xmlEnviado = Array.isArray(lista) && lista[0]?.xml ? lista[0].xml : null;
  }
  // CNAEs do cadastro da empresa para o select do CNAE preponderante (S-1005).
  const cnaesEmpresa = [];
  const pushCnae = (codigo, descricao, principal) => {
    const d = String(codigo || '').replace(/\D/g, '');
    if (d.length === 7 && !cnaesEmpresa.some((c) => c.codigo === d)) cnaesEmpresa.push({ codigo: d, descricao: descricao || '', principal });
  };
  pushCnae(empresa.cnae_fiscal, empresa.cnae_fiscal_descricao, true);
  for (const c of Array.isArray(empresa.cnaes_secundarios) ? empresa.cnaes_secundarios : []) {
    pushCnae(c?.codigo, c?.descricao, false);
  }
  return {
    ...camposDoEvento(passoId, cfg, { ...ctx, cnaesEmpresa }),
    situacao: resumoPassoEmpresa(passoId, row, competencia),
    xml,
    xmlErro,
    xmlEnviado: xmlEnviado && !String(xmlEnviado).startsWith('v2:') ? xmlEnviado : null,
    protocolo: row?.protocolo_envio || null,
    dependeDoS1000: passoId !== 's1000',
  };
}

async function fecharCompetenciaEmpresa(empresaId, userId, { competencia, modoOperacao, transDctfWeb } = {}) {
  const atual = await obterCadastroEmpresa(empresaId, userId, competencia, { modoOperacao });
  if (!atual) return null;
  if (atual.fechamento.concluido) {
    return { ok: true, aviso: 'Esta competência já está fechada no eSocial.', cadastro: atual };
  }
  if (atual.fechamento.pendentes.length) {
    const err = new Error(`Falta enviar o pró-labore de ${atual.fechamento.pendentes.join(', ')} antes de fechar.`);
    err.status = 409;
    throw err;
  }
  const condutor = atual.fechamento.socios.find((s) => s.enviado)?.id;
  if (!condutor) {
    const err = new Error('Nenhum pró-labore enviado nesta competência. Use “Fechar sem movimento”.');
    err.status = 409;
    throw err;
  }
  const res = await executarPasso(condutor, userId, {
    passoId: ACOES_DOMINIO.FECHAMENTO, competencia, modoOperacao, transDctfWeb,
  });
  return {
    ok: !!res?.ok,
    erro: res?.erro || null,
    aviso: res?.aviso || null,
    aguardando: !!res?.aguardando,
    cadastro: await obterCadastroEmpresa(empresaId, userId, competencia, { modoOperacao }),
  };
}

/** Limpa passos mock para reenvio real (mock não foi à Receita). */
async function resetCompetenciaEnvio(socioId, userId, competencia, { incluirCadastro = false, modoOperacao } = {}) {
  const socio = await esocialService.buscarSocio(socioId, userId);
  if (!socio) return null;

  const passosMensaisReset = [
    'calcular_prolabore', 'data_pagamento',
    'l1_transmitir', 'l1_consultar',
    'l2_transmitir', 'l2_consultar',
  ];
  const passosCadastroReset = incluirCadastro
    ? ['s1000', 's1005', 's1010', 's1010_inss', 's1020', 's2300']
    : [];

  const todosReset = [...passosMensaisReset, ...passosCadastroReset];

  await pool.query(
    `DELETE FROM esocial_eventos
     WHERE socio_id = $1 AND competencia = $2 AND passo_id = ANY($3::text[])`,
    [socioId, competencia, todosReset]
  );

  if (incluirCadastro) {
    await pool.query(
      `DELETE FROM esocial_eventos
       WHERE socio_id = $1 AND competencia IS NULL AND passo_id = ANY($2::text[])`,
      [socioId, passosCadastroReset]
    );
  }

  // Fechamento (S-1299) e tabelas são da empresa: o reset limpa também a linha da empresa,
  // mas só a de SIMULAÇÃO — envio real de Produção nunca é apagado por aqui.
  await pool.query(
    `DELETE FROM esocial_eventos
     WHERE empresa_id = $1 AND socio_id IS NULL AND competencia = $2
       AND passo_id IN ('l2_transmitir', 'l2_consultar')
       AND modo_operacao = 'sandbox'`,
    [socio.empresaId, competencia]
  );
  if (incluirCadastro) {
    await pool.query(
      `DELETE FROM esocial_eventos
       WHERE empresa_id = $1 AND socio_id IS NULL AND competencia IS NULL
         AND passo_id = ANY($2::text[])
         AND modo_operacao = 'sandbox'`,
      [socio.empresaId, [...PASSOS_TABELA_EMPRESA, 'consulta_nacional']]
    );
  }

  await pool.query(
    `UPDATE empresa_prolabore_mensal
     SET status = 'calculado', recibo = NULL, protocolo = NULL, observacao = NULL, atualizado_em = NOW()
     WHERE socio_id = $1 AND competencia = $2`,
    [socioId, competencia]
  );

  await esocialAuditoria.registrar(
    esocialAuditoria.criarContexto({
      empresaId: socio.empresaId,
      socioId,
      competencia,
      passoId: 'reset',
      userId,
      modoOperacao: modoOperacao || 'sandbox',
    }),
    'reset_pipeline',
    { payload: { incluirCadastro, passos: todosReset } },
  );

  return {
    ok: true,
    aviso: incluirCadastro
      ? 'Pipeline resetado (cadastro + mensal). Pronto para envio real.'
      : 'Passos mensais resetados. Cadastro mantido — reenvie S-1200, S-1210 e S-1299.',
    pipeline: await obterPipeline(socioId, userId, competencia, { modoOperacao: modoOperacao || 'sandbox' }),
  };
}

module.exports = {
  obterPipeline,
  obterCadastroEmpresa,
  verificarEmpresaNoEsocial,
  enviarCadastroEmpresa,
  previaEventoEmpresa,
  fecharCompetenciaEmpresa,
  sociosPendentesFechamento,
  executarPasso,
  resetCompetenciaEnvio,
  isSandbox,
  passoLiberado, // exportado para teste de regressão da liberação
  avaliarSucessoConsulta, // teste: matrícula de outro CPF não é "já existe"
  statusPasso,
  listarAuditoria: (socioId, opts) => esocialAuditoria.listarPorSocio(socioId, opts),
  buscarAuditoriaDetalhe: (logId, socioId, userId) => esocialAuditoria.buscarDetalhe(logId, socioId, userId),
};
