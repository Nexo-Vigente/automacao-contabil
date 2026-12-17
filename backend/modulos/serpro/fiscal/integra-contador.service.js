/**
 * Wrapper Integra Contador — consultas read-only (Fase 1: SITFIS).
 */
const https = require('https');
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const fetch = require('node-fetch');
const { getConfig, onlyDigits } = require('./serpro-config');
const serproAuth = require('./serpro-auth.service');
const { parseDasTotalFromExtratoText } = require('../../../utils/pgdasReceitaParser');
const { buildMitEncerramentoPayload } = require('../../../utils/mitLpJson');
const {
  parseDctfXmlIndicadores,
  parseDebitosDctfXml,
  totalDebitosPorOrigem,
  mapTipoDeclaracao,
  montarOrigemDctf,
} = require('../../../utils/dctfXmlParse');
const { getStore } = require('../../../utils/serproRequestContext');
const { bloquearRedeExternaNoDemo } = require('../../../nucleo/tenant/demo-guard');
const { bloquearEnvioRealEmSimulacao } = require('../../../nucleo/ambiente/simulacao');
const serproUsage = require('../serpro-usage.service');
const serproCache = require('../serpro-cache.service');
const { dadosConsultaPagamentosDas, normalizarDocumentosPagamentos, detalharPainel } = require('./pagtoweb-contrato');

const FIXTURES_DIR = path.join(__dirname, '../../../data/serpro-fixtures');

let pdfParseDas;
try {
  pdfParseDas = require('pdf-parse');
} catch {
  pdfParseDas = null;
}

const TIPO_CNPJ = 2;


/**
 * PDF válido de 1 página para as respostas do ambiente Simulado (abre em qualquer leitor).
 * Deixa claro que é fictício: nada foi enviado à Receita.
 * @param {string} titulo ex.: 'Guia DAS'
 * @returns {string} base64
 */
function pdfSimulado(titulo) {
  const limpar = (t) => String(t).normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[()\\]/g, ' ');
  const linhas = [
    ['F1', 20, 760, 'DOCUMENTO SIMULADO'],
    ['F1', 14, 730, limpar(titulo)],
    ['F2', 11, 700, 'Ambiente Simulado da plataforma: nada foi enviado a Receita Federal.'],
    ['F2', 11, 684, 'Este documento e ficticio e nao tem validade fiscal.'],
    ['F2', 9, 650, `Gerado em ${new Date().toISOString()}`],
  ];
  const conteudo = linhas.map(([f, tam, y, txt]) => `BT /${f} ${tam} Tf 56 ${y} Td (${txt}) Tj ET`).join('\n');
  const objs = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 4 0 R /F2 5 0 R >> >> /Contents 6 0 R >>',
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold >>',
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
    `<< /Length ${Buffer.byteLength(conteudo, 'latin1')} >>\nstream\n${conteudo}\nendstream`,
  ];
  let pdf = '%PDF-1.4\n';
  const offsets = [];
  objs.forEach((o, i) => {
    offsets.push(Buffer.byteLength(pdf, 'latin1'));
    pdf += `${i + 1} 0 obj\n${o}\nendobj\n`;
  });
  const xref = Buffer.byteLength(pdf, 'latin1');
  pdf += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n`;
  pdf += offsets.map((n) => `${String(n).padStart(10, '0')} 00000 n \n`).join('');
  pdf += `trailer\n<< /Size ${objs.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return Buffer.from(pdf, 'latin1').toString('base64');
}

function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

function parseDadosField(dados) {
  if (dados == null || dados === '') return null;
  if (typeof dados === 'object') return dados;
  try {
    return JSON.parse(String(dados));
  } catch {
    return { raw: String(dados) };
  }
}

function buildParticipante(numero, tipo = TIPO_CNPJ) {
  return { numero: onlyDigits(numero).slice(0, 14), tipo };
}

function buildPedidoBody({ contratanteCnpj, contribuinteCnpj, pedidoDados }) {
  const contratante = buildParticipante(contratanteCnpj, TIPO_CNPJ);
  return {
    contratante,
    autorPedidoDados: { ...contratante },
    contribuinte: buildParticipante(contribuinteCnpj, TIPO_CNPJ),
    pedidoDados,
  };
}

function createHttpsAgent() {
  const cfg = getConfig();
  return serproAuth.createHttpsAgent(cfg);
}

/** Serpro SITFIS devolve HTTP 304 com protocolo no header ETag (corpo vazio). */
function parseSitfisEtag(etagRaw) {
  if (!etagRaw) return null;
  const etag = String(etagRaw).replace(/^W\//, '').replace(/^"|"$/g, '');
  const match = etag.match(/^protocoloRelatorio:(.+)$/);
  if (!match) return null;
  return { protocoloRelatorio: match[1], tempoEspera: 4000 };
}

function buildInvocarResult(res, payload) {
  const dadosParsed = parseDadosField(payload.dados);
  const etagParsed = parseSitfisEtag(res.headers.get('etag'));
  const mergedDados =
    dadosParsed ||
    (etagParsed
      ? etagParsed
      : null);

  const httpStatus = res.status;
  const businessOk =
    httpStatus >= 200 &&
    httpStatus < 300 &&
    (httpStatus !== 204);

  return {
    httpStatus,
    ok: businessOk || httpStatus === 304,
    payload,
    dadosParsed: mergedDados,
    mensagens: payload.mensagens || [],
    status: payload.status || (httpStatus === 304 ? 200 : httpStatus),
    fromCache: httpStatus === 304,
  };
}

/** Reconstrói o resultado de uma leitura a partir do cache (mesmo formato de buildInvocarResult). */
function buildInvocarResultFromCache(httpStatus, payload) {
  const dadosParsed = parseDadosField(payload && payload.dados);
  const status = Number(httpStatus) || 200;
  const businessOk = status >= 200 && status < 300 && status !== 204;
  return {
    httpStatus: status,
    ok: businessOk || status === 304,
    payload: payload || {},
    dadosParsed: dadosParsed || null,
    mensagens: (payload && payload.mensagens) || [],
    status: (payload && payload.status) || (status === 304 ? 200 : status),
    fromCache: true,
  };
}

/** Mesma data (ano/mês/dia) do timestamp vs hoje — usado p/ reaproveitar guia DAS só no dia em que foi gerada. */
function isMesmoDia(ts) {
  if (!ts) return false;
  const d = new Date(ts);
  if (Number.isNaN(d.getTime())) return false;
  const hoje = new Date();
  return (
    d.getFullYear() === hoje.getFullYear() &&
    d.getMonth() === hoje.getMonth() &&
    d.getDate() === hoje.getDate()
  );
}

/** Leitura sem cache e SEM sync explícito: NÃO chama o Serpro (custo R$ 0). Tela mostra vazio até sincronizar. */
function buildInvocarResultNaoSincronizado() {
  return {
    httpStatus: 200,
    ok: true,
    payload: {},
    dadosParsed: null,
    mensagens: [],
    status: 200,
    fromCache: false,
    naoSincronizado: true,
  };
}

// DCTFWeb pode responder HTTP 200 + Sucesso-DCTFWEB e, no mesmo envelope,
// informar falha de negócio. Esse retorno não é documento nem cache de sucesso.
function erroNegocioDctf(payload) {
  return (payload?.mensagens || []).some((m) =>
    /DCTFWEB-(?:MSGIC01|MG08|MG02)|Erro-DCTFWEB/i.test(String(m.codigo || ''))
  );
}

/**
 * @param {'Consultar'|'Apoiar'|'Emitir'} metodo
 */
async function invocar(metodo, body) {
  const cfg = getConfig();

  if (cfg.mock) {
    const store = getStore();
    serproUsage.recordSerproUsage({
      userId: store?.userId || null,
      cnpj: body?.contribuinte?.numero || null,
      metodo,
      servico: body?.pedidoDados?.idServico || undefined,
      httpStatus: null,
      sincronizacao: false,
      origem: store?.origem || 'mock',
      sucesso: true,
      erro: null,
      requestPedido: body?.pedidoDados || null,
      resposta: null,
      ambiente: 'mock',
    }).catch(() => {});
    const resposta = mockResponse(metodo, body);
    // Relatório de Situação Fiscal: guarda a última emissão como a Produção faz,
    // para a tela reabrir com ele. Em Simulado o cache fica no compartimento simulado.
    const cnpjMock = body?.contribuinte?.numero || null;
    if (cnpjMock && body?.pedidoDados?.idServico === 'RELATORIOSITFIS92' && resposta?.ok) {
      const chave = crypto.createHash('sha1').update(JSON.stringify(body.pedidoDados)).digest('hex').slice(0, 40);
      await serproCache
        .setCache(cnpjMock, `raw:${metodo}:RELATORIOSITFIS92`, chave, { http: 200, sp: resposta.payload })
        .catch(() => {});
    }
    return resposta;
  }

  const store = getStore();
  const podeChamar = store?.permitirSerpro === true;   // pode bater no Serpro (ação / sync / ?cache=true)
  const forcar = store?.forcarRefresh === true;        // botão Sincronizar/Atualizar: ignora o banco
  const cnpjContribuinte = body?.contribuinte?.numero || null;
  const idServico = body?.pedidoDados?.idServico || '';

  // 💾 GRAVA o resultado de QUALQUER método (Consultar, Emitir, Declarar...) → tudo fica no banco.
  //    LÊ do banco para Consultar (sempre) e Emitir (só no MESMO dia — a guia DAS vence e o valor
  //    muda depois com juros/multa). Declarar/Transmitir nunca lê (é ação), mas grava o resultado.
  const podeLerCache = metodo === 'Consultar' || metodo === 'Emitir';
  let cacheNs = null;
  let cacheKey = null;
  if (cnpjContribuinte) {
    cacheNs = `raw:${metodo}:${idServico}`.slice(0, 96);
    try {
      cacheKey = crypto
        .createHash('sha1')
        .update(JSON.stringify(body?.pedidoDados || {}))
        .digest('hex')
        .slice(0, 40);
    } catch {
      cacheKey = null;
    }
  }

  if (podeLerCache && cacheKey) {
    // 1. Tenta o BANCO primeiro (salvo refresh forçado pelo botão Sincronizar/Atualizar).
    if (!forcar) {
      try {
        const hit = await serproCache.getCache(cnpjContribuinte, cacheNs, cacheKey);
        if (hit && hit.payload && hit.payload.sp !== undefined) {
          // Emitir (DAS/guia): só reaproveita no MESMO dia (vence; valor muda com juros depois).
          const reutilizavel = metodo !== 'Emitir' || isMesmoDia(hit.sincronizadoEm);
          if (reutilizavel && !(body?.pedidoDados?.idSistema === 'DCTFWEB' && erroNegocioDctf(hit.payload.sp))) {
            return buildInvocarResultFromCache(hit.payload.http, hit.payload.sp);
          }
        }
      } catch {
        /* cache indisponível → segue */
      }
    }
  }

  // 2. Sem cache (ou método que não lê cache, ex. Apoiar): só chama o Serpro se permitido.
  //    Gate vale para TODOS os métodos — GET sem ?sync NÃO bate no gateway (R$ 0).
  //    Antes o gate ficava só dentro de podeLerCache (Consultar/Emitir) e Apoiar/SITFIS furava.
  if (!podeChamar) {
    return buildInvocarResultNaoSincronizado();
  }

  // 🔬 Neste ponto uma chamada REAL (paga) ao Serpro está prestes a acontecer.
  //    Trace/dry-run pra AUDITAR de onde veio (origem) e, em dry-run, NÃO gastar.
  const origem = store?.origem || (store ? 'sem-origem' : 'fora-de-request');
  const dryRun = process.env.SERPRO_DRY_RUN === 'true';
  if (dryRun || process.env.SERPRO_TRACE === 'true') {
    // eslint-disable-next-line no-console
    console.log(
      `[SERPRO-CALL${dryRun ? '/DRYRUN(R$0)' : ''}] ${metodo}/${idServico} cnpj=${cnpjContribuinte} ` +
      `permitirSerpro=${podeChamar} forcar=${forcar} origem="${origem}"`
    );
  }
  if (dryRun) {
    serproUsage.recordSerproUsage({
      userId: store?.userId || null,
      cnpj: cnpjContribuinte,
      metodo,
      servico: idServico || undefined,
      httpStatus: null,
      sincronizacao: forcar,
      origem,
      sucesso: true,
      erro: null,
      requestPedido: body?.pedidoDados || null,
      resposta: null,
      ambiente: 'dryrun',
    }).catch(() => {});
    return buildInvocarResultNaoSincronizado();
  }

  let accessToken, jwtToken;
  try {
    ({ accessToken, jwtToken } = await serproAuth.getTokens());
  } catch (errAuth) {
    serproUsage.recordSerproUsage({
      userId: store?.userId || null,
      cnpj: cnpjContribuinte,
      metodo: 'Autenticar',
      servico: idServico || undefined,
      httpStatus: null,
      sincronizacao: forcar,
      origem,
      sucesso: false,
      erro: errAuth.message,
      requestPedido: null,
      resposta: null,
      ambiente: cfg.ambiente || 'producao',
    }).catch(() => {});
    throw errAuth;
  }
  const url = `${cfg.gatewayUrl}/${metodo}`;

  // 📒 Auditoria: registra TODA chamada (sucesso OU erro) com request + resposta + status. Nunca quebra a chamada.
  const auditar = ({ httpStatus, sucesso, erro, resposta }) => {
    try {
      serproUsage
        .recordSerproUsage({
          userId: store?.userId || null,
          cnpj: cnpjContribuinte,
          metodo,
          servico: idServico || undefined,
          httpStatus,
          sincronizacao: forcar,
          origem: store?.origem || null,
          sucesso,
          erro,
          requestPedido: body?.pedidoDados || null,
          resposta,
          ambiente: cfg.ambiente || 'producao',
        })
        .catch(() => {});
    } catch {
      /* silencioso */
    }
  };

  let res;
  let payload = {};
  try {
    const headers = {
      Authorization: `Bearer ${accessToken}`,
      Accept: 'application/json',
      'Content-Type': 'application/json',
      'Cache-Control': 'no-cache',
      Pragma: 'no-cache',
    };
    if (jwtToken) headers.jwt_token = jwtToken;
    bloquearRedeExternaNoDemo('Serpro Integra Contador');
    bloquearEnvioRealEmSimulacao('Serpro Integra Contador');
    res = await fetch(url, {
      method: 'POST',
      headers,
      body: JSON.stringify(body),
      agent: createHttpsAgent(),
    });
    const text = await res.text();
    if (text && text.trim()) {
      try {
        payload = JSON.parse(text);
      } catch {
        payload = { raw: text };
      }
    }
  } catch (errRede) {
    // Falha de rede / fetch não completou → AUDITA o erro e relança.
    auditar({ httpStatus: 0, sucesso: false, erro: `rede: ${errRede.message}`, resposta: null });
    throw errRede;
  }

  const ok2xx = res.status >= 200 && res.status < 300;
  const falhaNegocioDctf = body?.pedidoDados?.idSistema === 'DCTFWEB' && erroNegocioDctf(payload);

  // 💾 Cache de SERVIR: só respostas de SUCESSO (erro não pode ser servido de volta).
  if (cacheKey && ok2xx && !falhaNegocioDctf) {
    serproCache
      .setCache(cnpjContribuinte, cacheNs, cacheKey, { http: res.status, sp: payload })
      .catch(() => {});
  }

  // 📒 AUDITORIA de TODA chamada (sucesso E erro) — fica no banco pra sempre.
  auditar({
    httpStatus: res.status,
    sucesso: ok2xx && !falhaNegocioDctf,
    erro: falhaNegocioDctf ? 'DCTFWeb retornou erro de negócio' : (ok2xx ? null : `HTTP ${res.status}`),
    resposta: payload,
  });

  // Falha de infraestrutura do gateway. Tratar aqui evita que cada módulo
  // transforme o mesmo incidente em mensagens diferentes (ou em falso 403 de
  // procuração). O payload completo já ficou preservado na auditoria cifrada.
  const erroInfraTexto = [payload?.message, payload?.description, payload?.type]
    .filter(Boolean)
    .join(' ');
  if (
    res.status >= 500 &&
    /\bSUSPENDED\b|endpoint.*suspend|temporariamente indispon[ií]vel/i.test(erroInfraTexto)
  ) {
    const err = new Error(
      'Os serviços do Serpro estão temporariamente indisponíveis. Nenhuma atualização foi concluída; tente novamente mais tarde.'
    );
    err.code = 'SERPRO_INDISPONIVEL';
    err.httpStatus = res.status;
    err.retryable = true;
    throw err;
  }

  if (res.status === 401) {
    serproAuth.clearTokenCache();
    throw new Error(
      'Token Serpro expirado ou inválido. Tente novamente em alguns segundos.'
    );
  }

  return buildInvocarResult(res, payload);
}

/** Formato oficial GERARDAS12 (apicenter F2): array na raiz. */
function mockDasEmitidoDetalhe(periodo, tipo = 'normal', numeroProcesso = null) {
  const pdf = pdfSimulado('Guia DAS');
  const multa = tipo === 'cobranca' || tipo === 'processo' ? '120.00' : '0.00';
  const juros = tipo === 'cobranca' || tipo === 'processo' ? '30.00' : '0.00';
  const total = tipo === 'cobranca' || tipo === 'processo' ? '2600.00' : '1728.00';
  const sufixo = tipo === 'cobranca' ? 'C' : tipo === 'processo' ? 'P' : '';
  const numeroDocumento = `0720261626593654${sufixo || '5'}`;

  if (tipo === 'cobranca' || tipo === 'processo') {
    return {
      pdf,
      observacao: `DAS cobrança/processo simulado (${tipo}) — formato objeto (GERARDASCOBRANCA17).`,
      numeroProcesso: numeroProcesso || undefined,
    };
  }

  return [
    {
      pdf,
      cnpjCompleto: '11222333000181',
      detalhamentoDas: {
        periodoApuracao: periodo,
        numeroDocumento,
        dataVencimento: '20260622',
        valores: {
          principalMoeda: '1500.00',
          multaMoeda: multa,
          jurosMoeda: juros,
          totalMoeda: total,
        },
        composicao: [],
      },
    },
  ];
}

/** Modo mock: tenta responder com fixture gravada do trial (offline). */
function tryFixtureReplay(body) {
  const servico = body?.pedidoDados?.idServico || '';
  if (!servico) return null;
  const arquivo = path.join(FIXTURES_DIR, `${servico}.json`);
  if (!fs.existsSync(arquivo)) return null;
  try {
    const fixture = JSON.parse(fs.readFileSync(arquivo, 'utf8'));
    if (fixture.httpStatus < 200 || fixture.httpStatus >= 300) return null;
    const payload = fixture.response || {};
    const fakeRes = { status: fixture.httpStatus, headers: { get: () => null } };
    const out = buildInvocarResult(fakeRes, payload);
    out.mock = true;
    out.fromFixture = true;
    return out;
  } catch {
    return null;
  }
}

function mockResponse(metodo, body) {
  const replay = tryFixtureReplay(body);
  if (replay) return replay;
  const servico = body?.pedidoDados?.idServico || '';
  const cnpj = body?.contribuinte?.numero || '00000000000000';
  if (servico === 'SOLICITARPROTOCOLO91') {
    return {
      httpStatus: 200,
      ok: true,
      mock: true,
      payload: {
        status: 200,
        dados: JSON.stringify({
          protocoloRelatorio: 'MOCK-PROTOCOLO-SITFIS',
          tempoEspera: 500,
        }),
        mensagens: [{ codigo: 'MOCK', texto: 'Modo demonstração (SERPRO_MOCK).' }],
      },
      dadosParsed: {
        protocoloRelatorio: 'MOCK-PROTOCOLO-SITFIS',
        tempoEspera: 500,
      },
      mensagens: [{ codigo: 'MOCK', texto: 'Modo demonstração (SERPRO_MOCK).' }],
      status: 200,
    };
  }
  if (servico === 'RELATORIOSITFIS92') {
    // Igual à Receita: o relatório vem como PDF. No Simulado, um PDF fictício.
    const pdf = pdfSimulado(`Relatorio de Situacao Fiscal - CNPJ ${cnpj}`);
    const dados = {
      situacao: 'REGULAR',
      cnpj,
      observacao: 'Relatório simulado.',
      pdf,
    };
    return {
      httpStatus: 200,
      ok: true,
      mock: true,
      payload: {
        status: 200,
        dados: JSON.stringify(dados),
        mensagens: [],
      },
      dadosParsed: dados,
      mensagens: [],
      status: 200,
    };
  }
  if (servico === 'CONSDECLARACAO13') {
    let ano = String(new Date().getFullYear());
    try {
      const d = JSON.parse(body?.pedidoDados?.dados || '{}');
      ano = String(d.anoCalendario || d.periodoApuracao?.slice(0, 4) || ano);
    } catch {}
    const periodos = ['01', '02', '03', '04', '05', '06', '07', '08', '09', '10', '11', '12'].map((mm) => {
      const p = `${ano}${mm}`;
      const pago = mm === '01';
      const numDec = `00000000${ano}${mm}001`.slice(-17);
      const numDas = pago
        ? '07123456789012345678901234567'
        : '07999998888877777666665555551';
      const receitaMock = Number(mm) * 15000 + 5000;
      return {
        periodoApuracao: Number(p),
        receitaPaCompetenciaInterno: receitaMock,
        receitaPaCompetenciaExterno: 0,
        operacoes: [
          {
            tipoOperacao: 'Declaração Original',
            indiceDeclaracao: {
              numeroDeclaracao: numDec,
              dataHoraTransmissao: Number(`${ano}${mm}15120000`),
            },
          },
          {
            tipoOperacao: 'Geração de DAS',
            indiceDas: {
              numeroDas: numDas,
              dasPago: pago,
              dataHoraEmissaoDas: Number(`${ano}${mm}20100000`),
            },
          },
        ],
      };
    });
    const det = { anoCalendario: Number(ano), periodos };
    return {
      httpStatus: 200,
      ok: true,
      mock: true,
      payload: { status: 200, dados: JSON.stringify(det), mensagens: [] },
      dadosParsed: det,
      mensagens: [],
      status: 200,
    };
  }
  if (servico === 'CONSULTIMADECREC14') {
    let periodo = '202601';
    try {
      periodo = JSON.parse(body?.pedidoDados?.dados || '{}').periodoApuracao || periodo;
    } catch {}
    const numDec = `00000000${periodo}001`.slice(-17);
    const mm = String(periodo).slice(4, 6);
    const receitaMock = Number(mm) * 15000 + 5000;
    const det = {
      numeroDeclaracao: numDec,
      receitaPaCompetenciaInterno: receitaMock,
      receitaPaCompetenciaExterno: 0,
      receitaBruta: receitaMock,
      recibo: {
        nomeArquivo: `recibo-pgdasd-${numDec}.pdf`,
        pdf: pdfSimulado('Recibo PGDAS-D'),
      },
      declaracao: {
        nomeArquivo: `dec-pgdasd-${numDec}.pdf`,
        pdf: pdfSimulado('Declaracao PGDAS-D'),
      },
    };
    return {
      httpStatus: 200,
      ok: true,
      mock: true,
      payload: { status: 200, dados: JSON.stringify(det), mensagens: [] },
      dadosParsed: det,
      mensagens: [],
      status: 200,
    };
  }
  if (servico === 'CONSDECREC15') {
    let numero = '00000000202601001';
    try {
      numero = JSON.parse(body?.pedidoDados?.dados || '{}').numeroDeclaracao || numero;
    } catch {}
    const det = {
      numeroDeclaracao: numero,
      observacao: 'Declaração/recibo simulado.',
    };
    return {
      httpStatus: 200,
      ok: true,
      mock: true,
      payload: { status: 200, dados: JSON.stringify(det), mensagens: [] },
      dadosParsed: det,
      mensagens: [],
      status: 200,
    };
  }
  if (servico === 'CONSEXTRATO16') {
    const det = {
      situacao: 'EM_ABERTO',
      valorTotal: 1728,
      observacao: 'Extrato DAS simulado.',
      extrato: {
        nomeArquivo: 'extrato-das-mock.pdf',
        pdf: pdfSimulado('Extrato do DAS'),
      },
    };
    return {
      httpStatus: 200,
      ok: true,
      mock: true,
      payload: { status: 200, dados: JSON.stringify(det), mensagens: [] },
      dadosParsed: det,
      mensagens: [],
      status: 200,
    };
  }
  if (servico === 'PAGAMENTOS71') {
    const det = {
      documentos: [
        {
          numeroDocumento: '07.12345.67890.12345.67890.123456-7',
          codigoTipoDocumento: 2,
          descricaoTipoDocumento: 'DAS',
          periodoApuracao: '2025-01-01',
          dataArrecadacao: '2025-02-10',
          valorTotal: 1500,
        },
      ],
      totalDocumentos: 1,
    };
    return {
      httpStatus: 200,
      ok: true,
      mock: true,
      payload: { status: 200, dados: JSON.stringify(det), mensagens: [] },
      dadosParsed: det,
      mensagens: [],
      status: 200,
    };
  }
  if (servico === 'ENCAPURACAO314') {
    let periodo = '202503';
    try {
      const dados = JSON.parse(body?.pedidoDados?.dados || '{}');
      const pa = dados?.PeriodoApuracao || dados?.periodoApuracao || {};
      const ano = pa.AnoApuracao ?? pa.anoApuracao ?? 2025;
      const mes = pa.MesApuracao ?? pa.mesApuracao ?? 3;
      periodo = `${ano}${String(mes).padStart(2, '0')}`;
    } catch {}
    const det = {
      protocoloEncerramento: `MIT-MOCK-${periodo}-${Date.now()}`,
      protocolo: `MIT-MOCK-${periodo}-${Date.now()}`,
      situacao: 'ENCERRADA',
      periodoApuracao: periodo,
      observacao: 'Encerramento MIT simulado — defina SERPRO_MOCK=false para transmitir na RFB.',
    };
    const msgs = [{ codigo: 'MOCK', texto: 'MIT simulado (SERPRO_MOCK).' }];
    return {
      httpStatus: 200,
      ok: true,
      mock: true,
      payload: { status: 200, dados: JSON.stringify(det), mensagens: msgs },
      dadosParsed: det,
      mensagens: msgs,
      status: 200,
    };
  }
  if (servico === 'LISTAAPURACOES317') {
    let ano = new Date().getFullYear();
    let mesFiltro = null;
    try {
      const d = JSON.parse(body?.pedidoDados?.dados || '{}');
      ano = Number(d.anoApuracao ?? d.AnoApuracao ?? ano);
      const m = d.mesApuracao ?? d.MesApuracao;
      if (m) mesFiltro = Number(m);
    } catch {}
    const meses = mesFiltro ? [mesFiltro] : [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12];
    const apuracoes = meses.map((m) => {
      const periodo = `${ano}${String(m).padStart(2, '0')}`;
      const encerrada = m <= Math.min(12, new Date().getMonth() + 1);
      return {
        periodoApuracao: periodo,
        idApuracao: Number(periodo),
        situacao: encerrada ? 3 : 2,
        dataEncerramento: encerrada ? `${periodo}15` : null,
        eventoEspecial: false,
        valorTotalApurado: encerrada ? 1291.56 : 0,
      };
    });
    const det = { Apuracoes: apuracoes };
    const msgs = [{ codigo: 'MOCK', texto: 'Lista MIT simulada (SERPRO_MOCK).' }];
    return {
      httpStatus: 200,
      ok: true,
      mock: true,
      payload: { status: 200, dados: JSON.stringify(det), mensagens: msgs },
      dadosParsed: det,
      mensagens: msgs,
      status: 200,
    };
  }
  if (servico === 'CONSAPURACAO316') {
    let idApuracao = 202605;
    try {
      const d = JSON.parse(body?.pedidoDados?.dados || '{}');
      idApuracao = Number(d.idApuracao ?? d.IdApuracao ?? idApuracao);
    } catch {}
    const periodo = String(idApuracao).replace(/\D/g, '').slice(0, 6) || '202605';
    const det = {
      periodoApuracao: periodo,
      idApuracao,
      situacao: 3,
      dataEncerramento: `${periodo}15`,
      eventoEspecial: false,
      valorTotalApurado: Number(periodo) >= 202605 ? 1291.56 : 0,
      protocoloEncerramento: `MIT-SYNC-${periodo}`,
      debitos: [],
    };
    const msgs = [{ codigo: 'MOCK', texto: 'Consulta MIT simulada (SERPRO_MOCK).' }];
    return {
      httpStatus: 200,
      ok: true,
      mock: true,
      payload: { status: 200, dados: JSON.stringify(det), mensagens: msgs },
      dadosParsed: det,
      mensagens: msgs,
      status: 200,
    };
  }
  if (servico === 'CONSXMLDECLARACAO38') {
    let ano = '2026';
    let mes = '05';
    try {
      const d = JSON.parse(body?.pedidoDados?.dados || '{}');
      ano = String(d.anoPA ?? d.AnoPA ?? ano);
      mes = String(d.mesPA ?? d.MesPA ?? mes).padStart(2, '0');
    } catch {}
    const xml =
      '<?xml version="1.0" encoding="utf-8"?>'
      + '<ProcDctf xmlns="http://www.serpro.gov.br/dctf/v1">'
      + `<ConteudoDeclaracao id="id_mock_dctf"><perApuracao>${ano}${mes}</perApuracao></ConteudoDeclaracao>`
      + '</ProcDctf>';
    const det = { XMLStringBase64: Buffer.from(xml, 'utf8').toString('base64') };
    const msgs = [{ codigo: 'MOCK', texto: 'XML DCTFWeb simulado (SERPRO_MOCK).' }];
    return {
      httpStatus: 200,
      ok: true,
      mock: true,
      payload: { status: 200, dados: JSON.stringify(det), mensagens: msgs },
      dadosParsed: det,
      mensagens: msgs,
      status: 200,
    };
  }
  if (servico === 'TRANSDECLARACAO310') {
    const det = {
      NumeroRecibo: Number(`50000${String(Date.now()).slice(-8)}`),
      situacao: 'ATIVA',
      observacao: 'DCTFWeb transmitida (simulada).',
    };
    const msgs = [{ codigo: 'MOCK', texto: 'DCTFWeb transmitida (SERPRO_MOCK).' }];
    return {
      httpStatus: 200,
      ok: true,
      mock: true,
      payload: { status: 200, dados: JSON.stringify(det), mensagens: msgs },
      dadosParsed: det,
      mensagens: msgs,
      status: 200,
    };
  }
  if (servico === 'CONSRECIBO32') {
    const pdf = pdfSimulado('Recibo DCTFWeb');
    const det = {
      PDFByteArrayBase64: pdf,
      numeroReciboEntrega: Number(`2026${String(Date.now()).slice(-6)}`),
    };
    const msgs = [{ codigo: 'MOCK', texto: 'Recibo DCTFWeb simulado (SERPRO_MOCK).' }];
    return {
      httpStatus: 200,
      ok: true,
      mock: true,
      payload: { status: 200, dados: JSON.stringify(det), mensagens: msgs },
      dadosParsed: det,
      mensagens: msgs,
      status: 200,
    };
  }
  if (servico === 'GERARGUIA31') {
    const pdf = pdfSimulado('DARF DCTFWeb');
    const det = { PDFByteArrayBase64: pdf };
    const msgs = [{ codigo: 'MOCK', texto: 'Guia DCTFWeb simulada (SERPRO_MOCK).' }];
    return {
      httpStatus: 200,
      ok: true,
      mock: true,
      payload: { status: 200, dados: JSON.stringify(det), mensagens: msgs },
      dadosParsed: det,
      mensagens: msgs,
      status: 200,
    };
  }
  if (servico === 'GERARDAS12') {
    let periodo = '202605';
    try { periodo = JSON.parse(body?.pedidoDados?.dados || '{}').periodoApuracao || periodo; } catch {}
    const det = mockDasEmitidoDetalhe(periodo, 'normal');
    const msgs = [{ codigo: 'MOCK', texto: 'DAS simulado (SERPRO_MOCK).' }];
    return {
      httpStatus: 200,
      ok: true,
      mock: true,
      payload: { status: 200, dados: JSON.stringify(det), mensagens: msgs },
      dadosParsed: det,
      mensagens: msgs,
      status: 200,
    };
  }
  if (servico === 'GERARDASPDF21') {
    let periodo = '202605';
    try { periodo = JSON.parse(body?.pedidoDados?.dados || '{}').periodoApuracao || periodo; } catch {}
    const det = mockDasEmitidoDetalhe(periodo, 'normal');
    const msgs = [{ codigo: 'MOCK', texto: 'DAS MEI simulado (SERPRO_MOCK).' }];
    return {
      httpStatus: 200,
      ok: true,
      mock: true,
      payload: { status: 200, dados: JSON.stringify(det), mensagens: msgs },
      dadosParsed: det,
      mensagens: msgs,
      status: 200,
    };
  }
  if (servico === 'EMITIRCCMEI121') {
    const pdf = pdfSimulado('CCMEI');
    const det = { pdf, nomeArquivo: 'ccmei-mock.pdf' };
    const msgs = [{ codigo: 'MOCK', texto: 'CCMEI simulado (SERPRO_MOCK).' }];
    return {
      httpStatus: 200,
      ok: true,
      mock: true,
      payload: { status: 200, dados: JSON.stringify(det), mensagens: msgs },
      dadosParsed: det,
      mensagens: msgs,
      status: 200,
    };
  }
  if (servico === 'CONSULTIMADECREC152') {
    let ano = String(new Date().getFullYear() - 1);
    try { ano = String(JSON.parse(body?.pedidoDados?.dados || '{}').anoCalendario || ano); } catch {}
    const det = {
      anoCalendario: Number(ano),
      numeroDeclaracao: `DASN${ano}MOCK001`,
      situacao: 'ATIVA',
      receitaBruta: 48000,
    };
    const msgs = [{ codigo: 'MOCK', texto: 'Consulta DASN-SIMEI simulada (SERPRO_MOCK).' }];
    return {
      httpStatus: 200,
      ok: true,
      mock: true,
      payload: { status: 200, dados: JSON.stringify(det), mensagens: msgs },
      dadosParsed: det,
      mensagens: msgs,
      status: 200,
    };
  }
  if (servico === 'TRANSDECLARACAO151') {
    let ano = String(new Date().getFullYear() - 1);
    try { ano = String(JSON.parse(body?.pedidoDados?.dados || '{}').anoCalendario || ano); } catch {}
    const numDec = `DASN${ano}MOCK${String(Date.now()).slice(-4)}`;
    const det = {
      anoCalendario: Number(ano),
      numeroDeclaracao: numDec,
      recibo: {
        nomeArquivo: `recibo-dasn-${ano}.pdf`,
        pdf: pdfSimulado('Recibo DASN-SIMEI'),
      },
    };
    const msgs = [{ codigo: 'MOCK', texto: 'DASN-SIMEI transmitida (SERPRO_MOCK).' }];
    return {
      httpStatus: 200,
      ok: true,
      mock: true,
      payload: { status: 200, dados: JSON.stringify(det), mensagens: msgs },
      dadosParsed: det,
      mensagens: msgs,
      status: 200,
    };
  }
  if (servico === 'GERARDASCOBRANCA17') {
    let periodo = '202601';
    try { periodo = JSON.parse(body?.pedidoDados?.dados || '{}').periodoApuracao || periodo; } catch {}
    const det = mockDasEmitidoDetalhe(periodo, 'cobranca');
    const msgs = [{ codigo: 'MOCK', texto: 'DAS cobrança simulado (SERPRO_MOCK).' }];
    return {
      httpStatus: 200,
      ok: true,
      mock: true,
      payload: { status: 200, dados: JSON.stringify(det), mensagens: msgs },
      dadosParsed: det,
      mensagens: msgs,
      status: 200,
    };
  }
  if (servico === 'GERARDASPROCESSO18') {
    let numeroProcesso = '12345678901234567890';
    try {
      numeroProcesso = JSON.parse(body?.pedidoDados?.dados || '{}').numeroProcesso || numeroProcesso;
    } catch {}
    const det = mockDasEmitidoDetalhe('202601', 'processo', numeroProcesso);
    const msgs = [{ codigo: 'MOCK', texto: 'DAS processo simulado (SERPRO_MOCK).' }];
    return {
      httpStatus: 200,
      ok: true,
      mock: true,
      payload: { status: 200, dados: JSON.stringify(det), mensagens: msgs },
      dadosParsed: det,
      mensagens: msgs,
      status: 200,
    };
  }
  if (servico === 'TRANSDECLARACAO11') {
    let entrada = {};
    try { entrada = JSON.parse(body?.pedidoDados?.dados || '{}'); } catch {}
    const transmitir = !!entrada.indicadorTransmissao;
    const pa = String(entrada.pa || '202601');
    const dec = entrada.declaracao || {};
    const receita =
      Number(dec.receitaPaCompetenciaInterno || 0) + Number(dec.receitaPaCompetenciaExterno || 0);
    const est0 = Array.isArray(dec.estabelecimentos) ? dec.estabelecimentos[0] : null;
    const temAtividades = Array.isArray(est0?.atividades) && est0.atividades.length > 0;
    const semMovimento = receita <= 0 && !temAtividades;
    const base = semMovimento ? 0 : Math.max(receita, 1000);
    const imposto = semMovimento ? 0 : Number((base * 0.06).toFixed(2));
    const valoresDevidos = semMovimento
      ? []
      : [
          { codigoTributo: 1001, valor: imposto },
          { codigoTributo: 1002, valor: 0 },
          { codigoTributo: 1004, valor: Number((base * 0.015).toFixed(2)) },
        ];
    const numDec = `00000000${pa}001`.slice(-17);
    const pdfB64 = pdfSimulado('Declaracao PGDAS-D transmitida');
    const det = {
      periodoApuracao: pa,
      idDeclaracao: transmitir ? numDec : null,
      numeroDeclaracao: transmitir ? numDec : null,
      dataHoraTransmissao: transmitir ? Number(`${pa.slice(0, 4)}${pa.slice(4, 6)}15120000`) : null,
      valoresDevidos,
      declaracao: transmitir
        ? { nomeArquivo: `dec-pgdasd-${numDec}.pdf`, pdf: pdfB64 }
        : null,
      recibo: transmitir
        ? { nomeArquivo: `recibo-pgdasd-${numDec}.pdf`, pdf: pdfB64 }
        : null,
      observacao: transmitir
        ? 'Declaração transmitida (simulada).'
        : 'Prévia de declaração — valores estimados (simulado).',
    };
    const msgs = [
      {
        codigo: 'MOCK',
        texto: transmitir ? 'PGDAS transmitido (SERPRO_MOCK).' : 'Prévia PGDAS (SERPRO_MOCK).',
      },
    ];
    return {
      httpStatus: 200,
      ok: true,
      mock: true,
      payload: { status: 200, dados: JSON.stringify(det), mensagens: msgs },
      dadosParsed: det,
      mensagens: msgs,
      status: 200,
    };
  }
  if (servico === 'CONSULTARANOSCALENDARIOS102') {
    const anoAtual = new Date().getFullYear();
    const anosCalendarios = [0, 1, 2].map((i) => ({
      anoCalendario: anoAtual - i,
      regimeApurado: 'COMPETENCIA',
    }));
    const det = { anosCalendarios };
    const msgs = [{ codigo: 'MOCK', texto: 'Anos-calendário regime simulados (SERPRO_MOCK).' }];
    return {
      httpStatus: 200,
      ok: true,
      mock: true,
      payload: { status: 200, dados: JSON.stringify(det), mensagens: msgs },
      dadosParsed: det,
      mensagens: msgs,
      status: 200,
    };
  }
  if (servico === 'CONSULTAROPCAOREGIME103') {
    let ano = String(new Date().getFullYear());
    try {
      const d = JSON.parse(body?.pedidoDados?.dados || '{}');
      ano = String(d.anoCalendario ?? d.AnoCalendario ?? ano);
    } catch {}
    const pdfB64 = pdfSimulado('Demonstrativo do regime de apuracao');
    const det = {
      anoCalendario: Number(ano),
      regimeEscolhido: 'COMPETENCIA',
      dataHoraOpcao: `${ano}-01-15T10:30:00`,
      demonstrativoPdf: {
        nomeArquivo: `demonstrativo-regime-${ano}.pdf`,
        pdf: pdfB64,
      },
    };
    const msgs = [{ codigo: 'MOCK', texto: 'Opção regime simulada (SERPRO_MOCK).' }];
    return {
      httpStatus: 200,
      ok: true,
      mock: true,
      payload: { status: 200, dados: JSON.stringify(det), mensagens: msgs },
      dadosParsed: det,
      mensagens: msgs,
      status: 200,
    };
  }
  if (servico === 'CONSDECLARACAO142') {
    const base = new Date().getFullYear();
    const declaracoes = [base - 1, base - 2, base - 3].map((y) => ({
      anoCalendario: y,
      idDefis: String(y).padStart(15, '0').slice(-15),
      tipo: '1',
      dataHora: Number(`${y + 1}0315142200`),
    }));
    const det = { Declaracoes: declaracoes };
    const msgs = [{ codigo: 'MOCK', texto: 'Lista DEFIS simulada (SERPRO_MOCK).' }];
    return {
      httpStatus: 200,
      ok: true,
      mock: true,
      payload: { status: 200, dados: JSON.stringify(det), mensagens: msgs },
      dadosParsed: det,
      mensagens: msgs,
      status: 200,
    };
  }
  if (servico === 'CONSULTIMADECREC143') {
    let ano = String(new Date().getFullYear() - 1);
    try {
      const d = JSON.parse(body?.pedidoDados?.dados || '{}');
      ano = String(d.anoCalendario ?? d.AnoCalendario ?? ano);
    } catch {}
    const idDefis = String(ano).padStart(15, '0').slice(-15);
    const pdfB64 = pdfSimulado('Recibo DEFIS');
    const det = {
      anoCalendario: Number(ano),
      idDefis,
      recibo: pdfB64,
      declaracao: pdfB64,
    };
    const msgs = [{ codigo: 'MOCK', texto: 'Última DEFIS simulada (SERPRO_MOCK).' }];
    return {
      httpStatus: 200,
      ok: true,
      mock: true,
      payload: { status: 200, dados: JSON.stringify(det), mensagens: msgs },
      dadosParsed: det,
      mensagens: msgs,
      status: 200,
    };
  }
  if (servico === 'CONSDECREC144') {
    let idDefis = `${new Date().getFullYear() - 1}`.padStart(15, '0').slice(-15);
    try {
      const d = JSON.parse(body?.pedidoDados?.dados || '{}');
      idDefis = String(d.idDefis ?? d.IdDefis ?? d.numeroDeclaracao ?? idDefis)
        .replace(/\D/g, '')
        .slice(0, 15);
    } catch {}
    const pdfB64 = pdfSimulado('DEFIS');
    const det = {
      idDefis,
      recibo: pdfB64,
      declaracao: pdfB64,
    };
    const msgs = [{ codigo: 'MOCK', texto: 'DEFIS específica simulada (SERPRO_MOCK).' }];
    return {
      httpStatus: 200,
      ok: true,
      mock: true,
      payload: { status: 200, dados: JSON.stringify(det), mensagens: msgs },
      dadosParsed: det,
      mensagens: msgs,
      status: 200,
    };
  }
  if (servico === 'MSGCONTRIBUINTE61') {
    let filtros = {};
    try {
      filtros = JSON.parse(body?.pedidoDados?.dados || '{}');
    } catch {}
    const statusLeitura = String(filtros.statusLeitura ?? '0');
    const todas = [
      {
        isn: '1000000001',
        assuntoModelo: '[SIMULADO] [RFB] Intimação — prestar esclarecimentos',
        valorParametroAssunto: '',
        dataEnvio: 20260610,
        horaEnvio: 93000,
        indicadorLeitura: 0,
        indicadorFavorito: 0,
        relevancia: 2,
        numeroControle: '2026/000000000000001',
        descricaoOrigem: 'Receita Federal',
        tipoOrigem: 1,
      },
      {
        isn: '1000000002',
        assuntoModelo: '[SIMULADO] [Simples Nacional] Comunicado sobre PGDAS-D',
        valorParametroAssunto: '',
        dataEnvio: 20260608,
        horaEnvio: 141500,
        indicadorLeitura: 0,
        indicadorFavorito: 0,
        relevancia: 2,
        numeroControle: '2026/000000000000002',
        descricaoOrigem: 'Receita Federal',
        tipoOrigem: 1,
      },
      {
        isn: '1000000003',
        assuntoModelo: '[SIMULADO] [DCTFWeb] Declaração processada',
        valorParametroAssunto: '',
        dataEnvio: 20260520,
        horaEnvio: 110000,
        indicadorLeitura: 1,
        indicadorFavorito: 0,
        relevancia: 1,
        numeroControle: '2026/000000000000003',
        descricaoOrigem: 'Receita Federal',
        tipoOrigem: 1,
      },
    ];
    let lista = todas;
    if (statusLeitura === '1') lista = todas.filter((m) => m.indicadorLeitura === 1);
    if (statusLeitura === '2') lista = todas.filter((m) => m.indicadorLeitura === 0);
    const det = {
      codigo: 0,
      indicadorUltimaPagina: 'S',
      quantidadeMensagens: lista.length,
      ponteiroPaginaRetornada: '0',
      ponteiroProximaPagina: '0',
      cnpjMatriz: onlyDigits(cnpj).slice(0, 14),
      listaMensagens: lista,
    };
    const msgs = [{ codigo: 'MOCK', texto: 'Caixa postal simulada (SERPRO_MOCK).' }];
    return {
      httpStatus: 200,
      ok: true,
      mock: true,
      payload: { status: 200, dados: JSON.stringify(det), mensagens: msgs },
      dadosParsed: det,
      mensagens: msgs,
      status: 200,
    };
  }
  if (servico === 'MSGDETALHAMENTO62') {
    let isn = '1000000001';
    try {
      const d = JSON.parse(body?.pedidoDados?.dados || '{}');
      isn = String(d.isn || isn);
    } catch {}
    const det = {
      codigo: 0,
      conteudo: [
        {
          isn,
          assuntoModelo: 'Detalhe da mensagem mock Caixa Postal RFB',
          textoMensagem:
            'Conteúdo simulado da mensagem. Em produção, este texto vem do Serpro Integra Contador (MSGDETALHAMENTO62). '
            + 'Leia até o fim e confirme a leitura para liberar o acesso aos demais módulos da empresa.',
          dataEnvio: 20260610,
          horaEnvio: 93000,
          indicadorLeitura: 0,
          descricaoOrigem: 'Receita Federal',
        },
      ],
    };
    const msgs = [{ codigo: 'MOCK', texto: 'Detalhe caixa postal simulado (SERPRO_MOCK).' }];
    return {
      httpStatus: 200,
      ok: true,
      mock: true,
      payload: { status: 200, dados: JSON.stringify(det), mensagens: msgs },
      dadosParsed: det,
      mensagens: msgs,
      status: 200,
    };
  }
  if (servico === 'TRANSDECLARACAO141') {
    let ano = String(new Date().getFullYear() - 1);
    try {
      const d = JSON.parse(body?.pedidoDados?.dados || '{}');
      ano = String(d.ano ?? d.anoCalendario ?? ano);
    } catch {}
    const numDec = `${ano}000000000000001`.slice(0, 17);
    const pdfB64 = pdfSimulado('DEFIS transmitida');
    const det = {
      idDefis: numDec,
      numeroDeclaracao: numDec,
      declaracaoPdf: pdfB64,
      reciboPdf: pdfB64,
      declaracao: { nomeArquivo: `defis-${ano}.pdf`, pdf: pdfB64 },
      recibo: { nomeArquivo: `recibo-defis-${ano}.pdf`, pdf: pdfB64 },
    };
    const msgs = [{ codigo: 'MOCK', texto: 'DEFIS transmitida (SERPRO_MOCK).' }];
    return {
      httpStatus: 200,
      ok: true,
      mock: true,
      payload: { status: 200, dados: JSON.stringify(det), mensagens: msgs },
      dadosParsed: det,
      mensagens: msgs,
      status: 200,
    };
  }
  return {
    httpStatus: 200,
    ok: true,
    mock: true,
    payload: { status: 200, dados: '{}', mensagens: [] },
    dadosParsed: {},
    mensagens: [],
    status: 200,
  };
}

async function solicitarProtocoloSitfis(contratanteCnpj, contribuinteCnpj) {
  const body = buildPedidoBody({
    contratanteCnpj,
    contribuinteCnpj,
    pedidoDados: {
      idSistema: 'SITFIS',
      idServico: 'SOLICITARPROTOCOLO91',
      versaoSistema: '2.0',
      dados: '',
    },
  });
  return invocar('Apoiar', body);
}

async function emitirRelatorioSitfis(
  contratanteCnpj,
  contribuinteCnpj,
  protocoloRelatorio
) {
  const body = buildPedidoBody({
    contratanteCnpj,
    contribuinteCnpj,
    pedidoDados: {
      idSistema: 'SITFIS',
      idServico: 'RELATORIOSITFIS92',
      versaoSistema: '2.0',
      dados: JSON.stringify({ protocoloRelatorio }),
    },
  });
  return invocar('Emitir', body);
}

/**
 * Fluxo completo: protocolo → espera → relatório SITFIS.
 */
async function consultarSituacaoFiscal(contribuinteCnpj) {
  const cfg = getConfig();
  const contratante = cfg.cnpjContratante;
  const cnpj = onlyDigits(contribuinteCnpj).slice(0, 14);

  if (cnpj.length !== 14) {
    throw new Error('CNPJ do contribuinte inválido (14 dígitos).');
  }

  const passo1 = await solicitarProtocoloSitfis(contratante, cnpj);
  // GET sem sync → invocar(Apoiar) devolve naoSincronizado (0 chamada). Não tenta Emitir.
  if (passo1.naoSincronizado) {
    return {
      mock: !!cfg.mock,
      cnpjContratante: contratante,
      cnpjContribuinte: cnpj,
      naoSincronizado: true,
      solicitacao: { status: 200, mensagens: [] },
      relatorio: { status: 200, mensagens: [], dados: null },
    };
  }
  const protocolo =
    passo1.dadosParsed?.protocoloRelatorio ||
    passo1.dadosParsed?.protocolo;
  const tempoEspera = Number(passo1.dadosParsed?.tempoEspera) || 2000;

  if (!protocolo) {
    const msgs = (passo1.mensagens || [])
      .map((m) => m.texto || m.codigo)
      .filter(Boolean)
      .join('; ');
    const hintProcuracao =
      contratante !== cnpj
        ? ' Verifique se há procuração e-CAC para este CNPJ.'
        : '';
    throw new Error(
      (msgs ||
        `Serpro não retornou protocolo do relatório de situação fiscal (HTTP ${passo1.httpStatus}).`) +
        hintProcuracao
    );
  }

  const maxTentativas = 12;
  let ultimoErro = null;
  let relatorio = null;

  // Serpro pede tempoEspera após o protocolo — emitir na hora quase sempre volta 202
  // e o estimador (e possivelmente a fatura) cobra Emitir de novo. Esperar antes da 1ª tentativa.
  await sleep(tempoEspera);

  for (let i = 0; i < maxTentativas; i++) {
    if (i > 0) await sleep(tempoEspera);
    const passo2 = await emitirRelatorioSitfis(contratante, cnpj, protocolo);

    const dadosRel = passo2.dadosParsed;
    const temRelatorio =
      dadosRel &&
      (dadosRel.pdf ||
        dadosRel.relatorioPdf ||
        dadosRel.situacao ||
        dadosRel.indicadorRegularidade ||
        (typeof dadosRel === 'object' &&
          Object.keys(dadosRel).length > 0 &&
          !dadosRel.tempoEspera));

    if (passo2.ok && temRelatorio) {
      relatorio = passo2;
      break;
    }

    ultimoErro = (passo2.mensagens || [])
      .map((m) => m.texto || m.codigo)
      .join('; ');

    const aguardar =
      passo2.httpStatus === 202 ||
      passo2.httpStatus === 503 ||
      passo2.httpStatus === 304 ||
      /aguarde|processamento|SC02|AV01/i.test(ultimoErro || '') ||
      (dadosRel && dadosRel.tempoEspera);
    if (!aguardar) {
      throw new Error(
        ultimoErro || 'Falha ao emitir relatório de situação fiscal.'
      );
    }
    if (dadosRel?.tempoEspera) {
      await sleep(Number(dadosRel.tempoEspera) || tempoEspera);
    }
  }

  if (!relatorio) {
    throw new Error(
      ultimoErro ||
        'Relatório de situação fiscal ainda não disponível. Tente novamente.'
    );
  }

  return {
    mock: !!cfg.mock || !!passo1.mock,
    cnpjContratante: contratante,
    cnpjContribuinte: cnpj,
    protocoloRelatorio: protocolo,
    solicitacao: {
      status: passo1.status,
      mensagens: passo1.mensagens,
    },
    relatorio: {
      status: relatorio.status,
      mensagens: relatorio.mensagens,
      dados: relatorio.dadosParsed,
      payload: relatorio.payload,
    },
    consultadoEm: new Date().toISOString(),
  };
}

/**
 * Gera o DAS do Simples Nacional (PGDASD · GERARDAS12, método Emitir).
 * Requer que a declaração do período (PGDAS-D) já tenha sido transmitida.
 * @param {string} contribuinteCnpj
 * @param {string} periodoApuracao   AAAAMM (ex.: "202605")
 * @param {string} [dataConsolidacao] AAAAMMDD (opcional — recalcula multa/juros até a data)
 */
async function gerarDasSimples(contribuinteCnpj, periodoApuracao, dataConsolidacao, opcoes = {}) {
  const cfg = getConfig();
  const contratante = cfg.cnpjContratante;
  const cnpj = onlyDigits(contribuinteCnpj).slice(0, 14);
  const periodo = onlyDigits(periodoApuracao).slice(0, 6);
  const semRetry = !!opcoes.semRetry;

  if (cnpj.length !== 14) throw new Error('CNPJ do contribuinte inválido (14 dígitos).');
  if (periodo.length !== 6) throw new Error('Período de apuração inválido (use AAAAMM).');

  const dados12 = { periodoApuracao: periodo };
  if (dataConsolidacao) dados12.dataConsolidacao = onlyDigits(dataConsolidacao).slice(0, 8);

  let tentativa = await invocarEmitirDas(cnpj, 'GERARDAS12', dados12);

  if (!tentativa.ok) {
    if (tentativa.resp.httpStatus >= 400) {
      const msg = (tentativa.resp.mensagens || [])
        .map((m) => m.texto || m.codigo)
        .filter(Boolean)
        .join('; ');
      throw new Error(
        msg ||
          'Falha ao gerar o DAS no Serpro (confira se a declaração do período foi transmitida e a procuração e-CAC).'
      );
    }

    const msgSerpro =
      tentativa.erros.map((m) => m.texto || m.codigo).filter(Boolean).join('; ') ||
      (tentativa.resp.mensagens || []).map((m) => m.texto || m.codigo).filter(Boolean).join('; ') ||
      '';

    // HTTP 200 sem PDF — só trata como falha de parsing se não houver recusa de negócio (ex.: MSG_E0139).
    if (tentativa.resp.httpStatus === 200 && !tentativa.pdf && tentativa.erros.length === 0) {
      return {
        ...shapeDasEmitidoResposta(cfg, contratante, cnpj, periodo, tentativa.resp),
        pdfExtraido: false,
        aviso:
          'Serpro retornou HTTP 200, mas o PDF da guia não foi extraído da resposta. ' +
          'A resposta foi salva para reprocessamento — não interprete como recusa do Serpro.',
      };
    }

    if (!semRetry) {
      const painel = await consultarPainelDasSimples(cnpj, periodo.slice(0, 4));
      const comp = (painel.competencias || []).find((c) => c.periodoApuracao === periodo);
      if (comp?.status === 'vencido') {
        tentativa = await invocarEmitirDas(cnpj, 'GERARDASCOBRANCA17', { periodoApuracao: periodo });
      }
    }

    if (!tentativa.ok) {
      throw new Error(
        msgSerpro ||
          'Não foi possível gerar o DAS — verifique se há valor devido na declaração transmitida.'
      );
    }
  }

  const resp = tentativa.resp;
  return {
    ...shapeDasEmitidoResposta(cfg, contratante, cnpj, periodo, resp),
    pdfExtraido: !!tentativa.pdf,
  };
}

function shapeDasEmitidoResposta(cfg, contratante, cnpj, periodo, resp) {
  return {
    mock: !!cfg.mock || !!resp.mock,
    cnpjContratante: contratante,
    cnpjContribuinte: cnpj,
    periodoApuracao: periodo,
    das: resp.dadosParsed,
    status: resp.status,
    mensagens: resp.mensagens,
    geradoEm: new Date().toISOString(),
  };
}

async function emitirPgdasd(contribuinteCnpj, idServico, dadosObj) {
  const cfg = getConfig();
  const contratante = cfg.cnpjContratante;
  const cnpj = onlyDigits(contribuinteCnpj).slice(0, 14);
  if (cnpj.length !== 14) throw new Error('CNPJ do contribuinte inválido (14 dígitos).');

  const body = buildPedidoBody({
    contratanteCnpj: contratante,
    contribuinteCnpj: cnpj,
    pedidoDados: {
      idSistema: 'PGDASD',
      idServico,
      versaoSistema: '1.0',
      dados: JSON.stringify(dadosObj),
    },
  });

  const resp = await invocar('Emitir', body);
  if (!resp.ok || resp.httpStatus >= 400) {
    const msg = (resp.mensagens || []).map((m) => m.texto || m.codigo).filter(Boolean).join('; ');
    throw new Error(msg || `Falha ao emitir ${idServico} no Serpro.`);
  }

  const periodo =
    dadosObj.periodoApuracao != null
      ? onlyDigits(String(dadosObj.periodoApuracao)).slice(0, 6)
      : null;

  return shapeDasEmitidoResposta(cfg, contratante, cnpj, periodo, resp);
}

async function gerarDasCobranca(contribuinteCnpj, periodoApuracao) {
  const periodo = onlyDigits(periodoApuracao).slice(0, 6);
  if (periodo.length !== 6) throw new Error('Período inválido (use AAAAMM).');
  return emitirPgdasd(contribuinteCnpj, 'GERARDASCOBRANCA17', { periodoApuracao: periodo });
}

async function gerarDasProcesso(contribuinteCnpj, numeroProcesso) {
  const processo = String(numeroProcesso || '').replace(/\D/g, '');
  if (!processo) throw new Error('Informe o número do processo.');
  return emitirPgdasd(contribuinteCnpj, 'GERARDASPROCESSO18', { numeroProcesso: processo });
}

const {
  buildDeclaracaoPgdasPayload,
  normalizarValoresDevidos,
} = require('../../../utils/pgdasDeclaracaoPayload');

async function transmitirDeclaracaoPgdas(contribuinteCnpj, formPayload) {
  const cfg = getConfig();
  const contratante = cfg.cnpjContratante;
  const cnpj = onlyDigits(contribuinteCnpj).slice(0, 14);
  if (cnpj.length !== 14) throw new Error('CNPJ do contribuinte inválido (14 dígitos).');

  const dadosObj =
    formPayload && formPayload.cnpjCompleto
      ? formPayload
      : buildDeclaracaoPgdasPayload({ ...formPayload, cnpj });

  const body = buildPedidoBody({
    contratanteCnpj: contratante,
    contribuinteCnpj: cnpj,
    pedidoDados: {
      idSistema: 'PGDASD',
      idServico: 'TRANSDECLARACAO11',
      versaoSistema: '1.0',
      dados: JSON.stringify(dadosObj),
    },
  });

  const resp = await invocar('Declarar', body);
  if (!resp.ok || resp.httpStatus >= 400) {
    const msg = (resp.mensagens || []).map((m) => m.texto || m.codigo).filter(Boolean).join('; ');
    throw new Error(msg || 'Falha ao entregar declaração PGDAS-D no Serpro.');
  }

  const parsed = resp.dadosParsed || {};
  const valoresDevidos = normalizarValoresDevidos(parsed);
  const transmitido = !!dadosObj.indicadorTransmissao;

  return {
    mock: !!cfg.mock || !!resp.mock,
    cnpjContratante: contratante,
    cnpjContribuinte: cnpj,
    periodoApuracao: String(dadosObj.pa),
    transmitido,
    preview: !transmitido,
    valoresDevidos,
    idDeclaracao: parsed.idDeclaracao || parsed.numeroDeclaracao || null,
    dataHoraTransmissao: formatSerproDateTimeNum(parsed.dataHoraTransmissao),
    declaracao: parsed.declaracao
      ? {
          pdf: parsed.declaracao.pdf || parsed.declaracao,
          nomeArquivo: parsed.declaracao.nomeArquivo || `declaracao-${dadosObj.pa}.pdf`,
        }
      : null,
    recibo: parsed.recibo
      ? {
          pdf: parsed.recibo.pdf || parsed.recibo,
          nomeArquivo: parsed.recibo.nomeArquivo || `recibo-${dadosObj.pa}.pdf`,
        }
      : null,
    dados: parsed,
    status: resp.status,
    mensagens: resp.mensagens,
    processadoEm: new Date().toISOString(),
  };
}

function periodoFromIso(s) {
  const m = String(s || '').match(/(\d{4})-(\d{2})/);
  return m ? `${m[1]}${m[2]}` : null;
}

function normalizarPeriodoApuracao(v) {
  const p = onlyDigits(String(v ?? '')).slice(0, 6);
  return p.length === 6 ? p : null;
}

function normalizarPeriodosPgdas(dadosParsed) {
  if (!dadosParsed || typeof dadosParsed !== 'object') return [];
  if (Array.isArray(dadosParsed.periodos)) return dadosParsed.periodos;
  if (dadosParsed.periodo && typeof dadosParsed.periodo === 'object') {
    return [dadosParsed.periodo];
  }
  if (Array.isArray(dadosParsed)) return dadosParsed;
  return [];
}

function formatSerproDateTimeNum(n) {
  if (n == null || n === '') return null;
  const s = String(n).replace(/\D/g, '');
  if (s.length < 8) return null;
  const y = s.slice(0, 4);
  const m = s.slice(4, 6);
  const d = s.slice(6, 8);
  if (s.length >= 14) {
    const hh = s.slice(8, 10);
    const mm = s.slice(10, 12);
    const ss = s.slice(12, 14);
    return `${y}-${m}-${d}T${hh}:${mm}:${ss}`;
  }
  return `${y}-${m}-${d}`;
}

function readSerproDateTime(obj, ...keys) {
  for (const key of keys) {
    if (obj?.[key] != null && obj[key] !== '') {
      return formatSerproDateTimeNum(obj[key]);
    }
  }
  return null;
}

function pickIndiceDas(ops, preferirPago = false) {
  const lista = [];
  for (const op of ops) {
    const ind = op?.indiceDas;
    if (!ind?.numeroDas) continue;
    lista.push({
      numeroDas: String(ind.numeroDas),
      dasPago: typeof ind.dasPago === 'boolean' ? ind.dasPago : null,
      dataHoraEmissaoDas: readSerproDateTime(ind, 'dataHoraEmissaoDas', 'datahoraEmissaoDas'),
    });
  }
  if (!lista.length) return null;
  // Guia paga é o documento que vale (caso real 04/2026: duas guias geradas
  // no mesmo minuto, cliente pagou a 1ª, a 2ª fica "em aberto" órfã para sempre).
  if (preferirPago) {
    const pago = lista.find((d) => d.dasPago === true);
    if (pago) return pago;
  }
  const emAberto = lista.find((d) => d.dasPago === false);
  if (emAberto) return emAberto;
  return lista[lista.length - 1];
}

/** Índice PGDAS-D (CONSDECLARACAO13) — layout oficial Serpro. */
function parseIndicePeriodoPgdas(periodo) {
  const ops = Array.isArray(periodo?.operacoes) ? periodo.operacoes : [];
  let numeroDeclaracao = null;
  let valorLegado = null;
  let dataHoraTransmissao = null;
  let operacaoDeclaracao = null;
  const tiposOperacao = [];

  for (const op of ops) {
    const tipo = op?.tipoOperacao || op?.tipo || '';
    if (tipo) tiposOperacao.push(tipo);

    const indDec = op?.indiceDeclaracao;
    if (indDec?.numeroDeclaracao) {
      numeroDeclaracao = String(indDec.numeroDeclaracao);
      if (!operacaoDeclaracao && tipo) operacaoDeclaracao = tipo;
      const dt = readSerproDateTime(
        indDec,
        'dataHoraTransmissao',
        'datahoraTransmissao'
      );
      if (dt) dataHoraTransmissao = dt;
    }

    if (valorLegado == null) {
      const v =
        op?.valorDevido ??
        op?.valorTotal ??
        op?.valor ??
        op?.impostoDevido ??
        op?.valores?.totalMoeda ??
        op?.valores?.principalMoeda ??
        op?.valores?.total;
      if (v != null && v !== '') valorLegado = v;
    }
  }

  // O PA está quitado se QUALQUER DAS dele consta pago (o original pode ficar
  // "em aberto" no índice quando o pagamento foi feito por 2ª via ou guia duplicada).
  const dasPagoAlgum = ops.some((op) => op?.indiceDas?.dasPago === true);
  // Exceção: retificadora pode gerar débito complementar real — aí não dá para
  // afirmar quitação só porque uma guia antiga consta paga.
  const temRetificadora = tiposOperacao.some((t) => /retific/i.test(String(t)));
  const dasSel = pickIndiceDas(ops, dasPagoAlgum && !temRetificadora);

  return {
    numeroDeclaracao,
    numeroDas: dasSel?.numeroDas ?? null,
    dasPago: dasSel?.dasPago ?? null,
    dasPagoAlgum,
    temRetificadora,
    valorLegado,
    operacaoDeclaracao: operacaoDeclaracao || tiposOperacao[0] || null,
    dataHoraTransmissao,
    dataHoraEmissaoDas: dasSel?.dataHoraEmissaoDas ?? null,
    tiposOperacao,
    temOperacoes: ops.length > 0,
  };
}

function periodoTemDeclaracao(periodo) {
  const indice = parseIndicePeriodoPgdas(periodo);
  return indice.temOperacoes && !!(indice.numeroDeclaracao || indice.numeroDas || indice.tiposOperacao.length);
}

async function enriquecerValorExtratoDas(cnpj, numeroDas) {
  if (!numeroDas) return { valor: null, erro: null };
  try {
    const ext = await consultarExtratoDas(cnpj, numeroDas);
    const d = ext.dados || {};
    const jsonValor =
      d.valorTotal ??
      d.valores?.total ??
      d.valores?.principal ??
      d.valorPrincipal ??
      null;
    if (jsonValor != null && Number(jsonValor) > 0) return { valor: Number(jsonValor), erro: null };

    const pdfB64 = d.extrato?.pdf || d.pdf;
    if (pdfB64 && pdfParseDas) {
      const parsed = await pdfParseDas(Buffer.from(String(pdfB64), 'base64'));
      const v = parseDasTotalFromExtratoText(parsed.text || '');
      if (v > 0) return { valor: v, erro: null };
    }
    return { valor: null, erro: 'Extrato retornado sem valor total identificável.' };
  } catch (err) {
    return { valor: null, erro: String(err?.message || 'Falha ao consultar o extrato do DAS.').slice(0, 300) };
  }
}

function extrairPdfDas(dadosParsed) {
  if (!dadosParsed) return null;

  if (Array.isArray(dadosParsed)) {
    for (const item of dadosParsed) {
      const p = extrairPdfDas(item);
      if (p) return p;
    }
    return null;
  }

  const direto =
    dadosParsed.pdf ||
    dadosParsed.docArrecadacaoPdfB64 ||
    dadosParsed.documentoArrecadacaoPdfB64 ||
    dadosParsed.PDFByteArrayBase64;
  if (direto) return direto;

  const det = dadosParsed.detalhamentoDas || dadosParsed.detalhamento;
  if (Array.isArray(det)) {
    for (const item of det) {
      const p = extrairPdfDas(item);
      if (p) return p;
    }
  } else if (det && typeof det === 'object') {
    return extrairPdfDas(det);
  }
  return null;
}

/** Número do DAS a partir de `dados` parseado (array GERARDAS12 ou objeto COBRANCA17). */
function extrairNumeroDasDados(dadosParsed) {
  if (!dadosParsed) return null;

  if (Array.isArray(dadosParsed)) {
    for (const item of dadosParsed) {
      const n = extrairNumeroDasDados(item);
      if (n) return n;
    }
    return null;
  }

  const det = dadosParsed.detalhamentoDas || dadosParsed.detalhamento;
  if (Array.isArray(det) && det[0]) {
    const n = onlyDigits(det[0].numeroDocumento || det[0].numeroDas);
    if (n) return n;
  }
  if (det && typeof det === 'object' && !Array.isArray(det)) {
    const n = onlyDigits(det.numeroDocumento || det.numeroDas);
    if (n) return n;
  }

  return (
    onlyDigits(dadosParsed.numeroDas) ||
    onlyDigits(dadosParsed.numeroDocumento) ||
    null
  );
}

/** Extrai base64 do PDF da guia DAS (objeto das ou resposta shapeDasEmitidoResposta). */
function extrairPdfBase64Das(src) {
  if (!src) return null;
  if (typeof src === 'string') return src;
  if (src.das) return extrairPdfBase64Das(src.das);
  return extrairPdfDas(src);
}

function mensagensSerproNegativas(msgs) {
  return (msgs || []).filter((m) => {
    const t = `${m.codigo || ''} ${m.texto || ''}`;
    return /MSG_E|ERRO|não foi gerado|nao foi gerado|inválido|invalido/i.test(t);
  });
}

/** Débito quitado ou PA sem valor devido — Serpro não emite nova guia (MSG_E0139). */
function isRecusaSemValorDevidoDas(texto) {
  return /MSG_E0139|n[aã]o haver valor devido|n[aã]o h[aá] valor devido/i.test(String(texto || ''));
}

function mensagemTextoSerpro(src) {
  if (!src) return '';
  if (typeof src === 'string') return src;
  const msgs = src.mensagens || [];
  const partes = msgs.map((m) => m.texto || m.codigo).filter(Boolean);
  if (src.aviso) partes.push(src.aviso);
  return partes.join('; ');
}

function proximaDataConsolidacao() {
  const d = new Date();
  d.setDate(d.getDate() + 1);
  while (d.getDay() === 0 || d.getDay() === 6) d.setDate(d.getDate() + 1);
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}${m}${day}`;
}

async function invocarEmitirDas(cnpj, idServico, dadosObj) {
  const cfg = getConfig();
  const body = buildPedidoBody({
    contratanteCnpj: cfg.cnpjContratante,
    contribuinteCnpj: cnpj,
    pedidoDados: {
      idSistema: 'PGDASD',
      idServico,
      versaoSistema: '1.0',
      dados: JSON.stringify(dadosObj),
    },
  });
  const resp = await invocar('Emitir', body);
  const pdf = extrairPdfDas(resp.dadosParsed);
  const erros = mensagensSerproNegativas(resp.mensagens);
  const ok = !!pdf && erros.length === 0;
  return { resp, pdf, erros, ok };
}

async function consultarPgdasd(contratante, cnpj, idServico, dadosObj) {
  const body = buildPedidoBody({
    contratanteCnpj: contratante,
    contribuinteCnpj: cnpj,
    pedidoDados: {
      idSistema: 'PGDASD',
      idServico,
      versaoSistema: '1.0',
      dados: JSON.stringify(dadosObj),
    },
  });
  return invocar('Consultar', body);
}

async function consultarPagamentosWeb(contratante, cnpj, dataInicial, dataFinal) {
  const body = buildPedidoBody({
    contratanteCnpj: contratante,
    contribuinteCnpj: cnpj,
    pedidoDados: {
      idSistema: 'PAGTOWEB',
      idServico: 'PAGAMENTOS71',
      versaoSistema: '1.0',
      dados: JSON.stringify(dadosConsultaPagamentosDas(dataInicial, dataFinal)),
    },
  });
  return invocar('Consultar', body);
}

/**
 * Declarações PGDAS-D transmitidas no ano-calendário.
 */
async function consultarDeclaracoesPgdas(contribuinteCnpj, anoCalendario) {
  const cfg = getConfig();
  const contratante = cfg.cnpjContratante;
  const cnpj = onlyDigits(contribuinteCnpj).slice(0, 14);
  const ano = onlyDigits(String(anoCalendario)).slice(0, 4);
  if (cnpj.length !== 14) throw new Error('CNPJ do contribuinte inválido (14 dígitos).');
  if (ano.length !== 4) throw new Error('Ano-calendário inválido (use AAAA).');

  const resp = await consultarPgdasd(contratante, cnpj, 'CONSDECLARACAO13', {
    anoCalendario: ano,
  });

  if (!resp.ok || resp.httpStatus >= 400) {
    const msg = (resp.mensagens || []).map((m) => m.texto || m.codigo).filter(Boolean).join('; ');
    throw new Error(msg || 'Falha ao consultar declarações PGDAS-D no Serpro.');
  }

  return {
    mock: !!cfg.mock || !!resp.mock,
    cnpjContribuinte: cnpj,
    anoCalendario: ano,
    dados: resp.dadosParsed,
    mensagens: resp.mensagens,
  };
}

/**
 * Declaração/recibo por número da declaração (CONSDECREC15).
 */
async function consultarDeclaracaoReciboPorNumero(contribuinteCnpj, numeroDeclaracao) {
  const cfg = getConfig();
  const contratante = cfg.cnpjContratante;
  const cnpj = onlyDigits(contribuinteCnpj).slice(0, 14);
  const numero = String(numeroDeclaracao || '').replace(/\D/g, '').slice(0, 17);
  if (cnpj.length !== 14) throw new Error('CNPJ do contribuinte inválido (14 dígitos).');
  if (!numero) throw new Error('Número da declaração inválido.');

  const resp = await consultarPgdasd(contratante, cnpj, 'CONSDECREC15', {
    numeroDeclaracao: numero,
  });

  if (!resp.ok || resp.httpStatus >= 400) {
    const msg = (resp.mensagens || []).map((m) => m.texto || m.codigo).filter(Boolean).join('; ');
    throw new Error(msg || 'Falha ao consultar declaração/recibo PGDAS-D.');
  }

  return {
    mock: !!cfg.mock || !!resp.mock,
    cnpjContribuinte: cnpj,
    numeroDeclaracao: numero,
    dados: resp.dadosParsed,
    mensagens: resp.mensagens,
  };
}

/**
 * Última declaração/recibo do período (CONSULTIMADECREC14) — PDF declaração + recibo.
 */
async function consultarUltimaDeclaracaoReciboPgdas(contribuinteCnpj, periodoApuracao) {
  const cfg = getConfig();
  const contratante = cfg.cnpjContratante;
  const cnpj = onlyDigits(contribuinteCnpj).slice(0, 14);
  const periodo = normalizarPeriodoApuracao(periodoApuracao);
  if (cnpj.length !== 14) throw new Error('CNPJ do contribuinte inválido (14 dígitos).');
  if (!periodo) throw new Error('Período de apuração inválido (use AAAAMM).');

  const resp = await consultarPgdasd(contratante, cnpj, 'CONSULTIMADECREC14', {
    periodoApuracao: periodo,
  });

  if (!resp.ok || resp.httpStatus >= 400) {
    const msg = (resp.mensagens || []).map((m) => m.texto || m.codigo).filter(Boolean).join('; ');
    throw new Error(msg || 'Falha ao consultar declaração/recibo PGDAS-D do período.');
  }

  const d = resp.dadosParsed || {};
  const receitaInterno = Number(d.receitaPaCompetenciaInterno ?? d.receitaInterno ?? 0);
  const receitaExterno = Number(d.receitaPaCompetenciaExterno ?? d.receitaExterno ?? 0);
  const receitaBruta =
    Number(d.receitaBruta ?? d.receitaBrutaTotal ?? 0) ||
    (receitaInterno + receitaExterno > 0 ? receitaInterno + receitaExterno : null);
  return {
    mock: !!cfg.mock || !!resp.mock,
    cnpjContribuinte: cnpj,
    periodoApuracao: periodo,
    numeroDeclaracao: d.numeroDeclaracao || null,
    receitaPaCompetenciaInterno: receitaInterno || null,
    receitaPaCompetenciaExterno: receitaExterno || null,
    receitaBruta,
    recibo: d.recibo || null,
    declaracao: d.declaracao || null,
    maed: d.maed || null,
    mensagens: resp.mensagens,
  };
}

/**
 * Extrato / situação de um DAS pelo número do documento.
 */
async function consultarExtratoDas(contribuinteCnpj, numeroDas) {
  const cfg = getConfig();
  const contratante = cfg.cnpjContratante;
  const cnpj = onlyDigits(contribuinteCnpj).slice(0, 14);
  const numero = String(numeroDas || '').replace(/\D/g, '');
  if (cnpj.length !== 14) throw new Error('CNPJ do contribuinte inválido (14 dígitos).');
  if (!numero) throw new Error('Número do DAS inválido.');

  const resp = await consultarPgdasd(contratante, cnpj, 'CONSEXTRATO16', {
    numeroDas: numero,
  });

  if (!resp.ok || resp.httpStatus >= 400) {
    const msg = (resp.mensagens || []).map((m) => m.texto || m.codigo).filter(Boolean).join('; ');
    throw new Error(msg || 'Falha ao consultar extrato do DAS.');
  }

  return {
    mock: !!cfg.mock || !!resp.mock,
    cnpjContribuinte: cnpj,
    numeroDas: numero,
    dados: resp.dadosParsed,
    mensagens: resp.mensagens,
  };
}

/**
 * Pagamentos DAS (PAGTOWEB) no intervalo do ano-calendário.
 */
async function consultarPagamentosDasAno(contribuinteCnpj, anoCalendario) {
  const cfg = getConfig();
  const contratante = cfg.cnpjContratante;
  const cnpj = onlyDigits(contribuinteCnpj).slice(0, 14);
  const ano = onlyDigits(String(anoCalendario)).slice(0, 4);
  if (cnpj.length !== 14) throw new Error('CNPJ do contribuinte inválido (14 dígitos).');
  if (ano.length !== 4) throw new Error('Ano-calendário inválido (use AAAA).');

  const resp = await consultarPagamentosWeb(
    contratante,
    cnpj,
    `${ano}-01-01`,
    // Pagamento atrasado cai em ano posterior (ex.: DAS 12/AAAA vence 20/01 do ano
    // seguinte) — a janela vai até hoje, senão o painel marca "não pago" guia quitada.
    maxIsoDate(`${ano}-12-31`, new Date().toISOString().slice(0, 10))
  );

  if (!resp.ok || resp.httpStatus >= 400) {
    const msg = (resp.mensagens || []).map((m) => m.texto || m.codigo).filter(Boolean).join('; ');
    throw new Error(msg || 'Falha ao consultar pagamentos DAS no Serpro.');
  }

  const docs = normalizarDocumentosPagamentos(resp.dadosParsed);
  return {
    mock: !!cfg.mock || !!resp.mock,
    cnpjContribuinte: cnpj,
    anoCalendario: ano,
    documentos: Array.isArray(docs) ? docs : [],
    mensagens: resp.mensagens,
  };
}

function maxIsoDate(a, b) {
  return a >= b ? a : b;
}

/** Vencimento aproximado do DAS: dia 20 do mês seguinte ao PA (sem ajuste de dia útil). */
function vencimentoDoPa(periodoApuracao) {
  const pa = String(periodoApuracao || '');
  if (pa.length !== 6) return null;
  let y = Number(pa.slice(0, 4));
  let m = Number(pa.slice(4, 6)) + 1;
  if (m > 12) {
    m = 1;
    y += 1;
  }
  return `${y}-${String(m).padStart(2, '0')}-20`;
}

function indexarPagamentosPorPeriodo(documentos) {
  const map = new Map();
  for (const doc of documentos || []) {
    const periodo =
      normalizarPeriodoApuracao(doc.periodoApuracao) ||
      periodoFromIso(doc.periodoApuracao) ||
      normalizarPeriodoApuracao(doc.competencia);
    if (!periodo) continue;
    if (!map.has(periodo)) map.set(periodo, []);
    map.get(periodo).push(doc);
  }
  return map;
}

function resolverStatusCompetencia(indice, pagamentosPeriodo, periodoApuracao) {
  if (pagamentosPeriodo?.length) {
    const p = pagamentosPeriodo[0];
    return {
      status: 'pago',
      statusLabel: 'Pago',
      pagamento: {
        dataArrecadacao: p.dataArrecadacao || p.dataPagamento || null,
        valorTotal: p.valorTotal ?? p.valor ?? null,
        numeroDocumento: p.numeroDocumento || null,
      },
    };
  }

  if (indice.dasPago === true || (indice.dasPagoAlgum === true && !indice.temRetificadora)) {
    return { status: 'pago', statusLabel: 'Pago', pagamento: null };
  }

  if (indice.dasPagoAlgum === true && indice.temRetificadora) {
    // Há guia paga E retificação posterior — pode existir complemento devido.
    return { status: 'conferir', statusLabel: 'Conferir pagamento', pagamento: null };
  }

  if (indice.numeroDas) {
    const dataVencimento = vencimentoDoPa(periodoApuracao);
    const hoje = new Date().toISOString().slice(0, 10);
    if (dataVencimento && dataVencimento < hoje) {
      return { status: 'vencido', statusLabel: 'Vencido', pagamento: null, dataVencimento };
    }
    return { status: 'em_aberto', statusLabel: 'DAS emitido', pagamento: null, dataVencimento };
  }

  if (indice.numeroDeclaracao) {
    return { status: 'declarado', statusLabel: 'Declarado', pagamento: null };
  }

  return { status: 'declarado', statusLabel: 'Declarado', pagamento: null };
}

/**
 * Painel anual: competências declaradas + pagamentos + status.
 */
async function consultarPainelDasSimples(contribuinteCnpj, anoCalendario, opts = {}) {
  const cfg = getConfig();
  const cnpj = onlyDigits(contribuinteCnpj).slice(0, 14);
  const ano = onlyDigits(String(anoCalendario)).slice(0, 4);
  if (cnpj.length !== 14) throw new Error('CNPJ do contribuinte inválido (14 dígitos).');
  if (ano.length !== 4) throw new Error('Ano-calendário inválido (use AAAA).');

  // Sync incremental: valores já conhecidos (do cache) evitam reconsultar o extrato de meses passados.
  const valoresConhecidos = opts.valoresConhecidos || null;

  // A declaração é a fonte principal do painel. Faça-a primeiro: se o Serpro
  // estiver indisponível, não dispare também a consulta paga de pagamentos.
  const declaracoes = await consultarDeclaracoesPgdas(cnpj, ano);
  const pagamentos = await consultarPagamentosDasAno(cnpj, ano).catch((err) => ({
      mock: !!cfg.mock,
      cnpjContribuinte: cnpj,
      anoCalendario: ano,
      documentos: [],
      mensagens: [],
      aviso: err.message,
    }));

  const periodosRaw = normalizarPeriodosPgdas(declaracoes.dados).filter(periodoTemDeclaracao);
  const pagPorPeriodo = indexarPagamentosPorPeriodo(pagamentos.documentos);

  const competenciasBase = periodosRaw
    .map((periodo) => {
      const periodoApuracao = normalizarPeriodoApuracao(
        periodo.periodoApuracao ?? periodo.competencia ?? periodo.periodo
      );
      if (!periodoApuracao) return null;

      const indice = parseIndicePeriodoPgdas(periodo);
      const pagamentosPeriodo = pagPorPeriodo.get(periodoApuracao) || [];
      const { status, statusLabel, pagamento, dataVencimento } = resolverStatusCompetencia(
        indice,
        pagamentosPeriodo,
        periodoApuracao
      );
      const mm = periodoApuracao.slice(4, 6);
      const aaaa = periodoApuracao.slice(0, 4);

      return {
        periodoApuracao,
        competenciaLabel: `${mm}/${aaaa}`,
        valorDeclarado:
          indice.valorLegado ??
          pagamento?.valorTotal ??
          (valoresConhecidos ? valoresConhecidos[periodoApuracao] : undefined) ??
          null,
        numeroDas: indice.numeroDas,
        numeroDeclaracao: indice.numeroDeclaracao,
        operacao: indice.operacaoDeclaracao,
        dataTransmissao: indice.dataHoraTransmissao,
        dataEmissaoDas: indice.dataHoraEmissaoDas,
        dasPago: indice.dasPago,
        pago: status === 'pago',
        vencido: status === 'vencido',
        dataVencimento: dataVencimento || null,
        status,
        statusLabel,
        pagamento,
        tiposOperacao: indice.tiposOperacao,
      };
    })
    .filter(Boolean)
    .sort((a, b) => b.periodoApuracao.localeCompare(a.periodoApuracao));

  let extratoConsultados = 0;
  const competencias = [];
  // Sequencial de propósito: o painel anual já faz duas consultas-base e uma
  // rajada paralela de extratos pode acionar indisponibilidade/throttle. Valores
  // ausentes nunca significam imposto zero; preservamos o motivo para a tela.
  for (const c of competenciasBase) {
    if (c.valorDeclarado != null && c.valorDeclarado !== '') {
      competencias.push(c);
      continue;
    }
    if (!c.numeroDas) {
      competencias.push(c);
      continue;
    }
    extratoConsultados += 1;
    const enriquecido = await enriquecerValorExtratoDas(cnpj, c.numeroDas);
    if (enriquecido.valor != null) {
      competencias.push({ ...c, valorDeclarado: enriquecido.valor, valorFonte: 'extrato' });
    } else {
      competencias.push({ ...c, valorPendente: true, valorErro: enriquecido.erro });
    }
  }

  const extratoFalhas = competencias
    .filter((c) => c.valorPendente)
    .map((c) => ({ periodoApuracao: c.periodoApuracao, erro: c.valorErro }));

  return {
    mock: !!declaracoes.mock || !!pagamentos.mock,
    cnpjContratante: cfg.cnpjContratante,
    cnpjContribuinte: cnpj,
    anoCalendario: ano,
    competencias: detalharPainel({ competencias }, pagamentos.documentos).competencias,
    totalDeclaradas: competencias.length,
    extratoConsultados,
    extratoFalhas,
    extratoViaCache: Math.max(0, competencias.length - extratoConsultados),
    incremental: !!valoresConhecidos,
    avisoPagamentos: pagamentos.aviso || null,
    consultadoEm: new Date().toISOString(),
  };
}

const SITUACAO_MIT_LABEL = {
  1: 'Em edição (pendências)',
  2: 'Em edição',
  3: 'Encerrada',
  4: 'Encerramento em curso',
};

function normalizarApuracaoMitItem(item) {
  if (!item || typeof item !== 'object') return null;
  const situacao = item.situacao ?? item.Situacao ?? null;
  return {
    periodoApuracao: item.periodoApuracao || item.PeriodoApuracao || '',
    idApuracao: item.idApuracao ?? item.IdApuracao ?? null,
    situacao,
    situacaoLabel: SITUACAO_MIT_LABEL[situacao] || (situacao != null ? String(situacao) : '—'),
    dataEncerramento: item.dataEncerramento ?? item.DataEncerramento ?? null,
    eventoEspecial: !!(item.eventoEspecial ?? item.EventoEspecial),
    valorTotalApurado: Number(item.valorTotalApurado ?? item.ValorTotalApurado ?? 0),
  };
}

/**
 * Lista apurações MIT no e-CAC (LISTAAPURACOES317).
 */
async function consultarListaApuracoesMit(contribuinteCnpj, { ano, mes, situacao } = {}) {
  const cfg = getConfig();
  const contratante = cfg.cnpjContratante;
  const cnpj = onlyDigits(contribuinteCnpj).slice(0, 14);
  const anoNum = Number(onlyDigits(String(ano)).slice(0, 4));
  if (cnpj.length !== 14) throw new Error('CNPJ do contribuinte inválido (14 dígitos).');
  if (!anoNum || anoNum < 2000) throw new Error('Ano de apuração inválido.');

  const dadosIn = { anoApuracao: anoNum };
  const mesNum = Number(mes);
  if (mesNum >= 1 && mesNum <= 12) dadosIn.mesApuracao = mesNum;
  const sitNum = Number(situacao);
  if (sitNum >= 1 && sitNum <= 4) dadosIn.situacaoApuracao = sitNum;

  const body = buildPedidoBody({
    contratanteCnpj: contratante,
    contribuinteCnpj: cnpj,
    pedidoDados: {
      idSistema: 'MIT',
      idServico: 'LISTAAPURACOES317',
      versaoSistema: '1.0',
      dados: JSON.stringify(dadosIn),
    },
  });

  const resp = await invocar('Consultar', body);
  if (!resp.ok || resp.httpStatus >= 400) {
    const msg = (resp.mensagens || []).map((m) => m.texto || m.codigo).filter(Boolean).join('; ');
    throw new Error(msg || 'Falha ao listar apurações MIT no Serpro.');
  }

  const raw = resp.dadosParsed?.Apuracoes ?? resp.dadosParsed?.apuracoes ?? [];
  const apuracoes = (Array.isArray(raw) ? raw : [])
    .map(normalizarApuracaoMitItem)
    .filter(Boolean)
    .sort((a, b) => String(b.periodoApuracao).localeCompare(String(a.periodoApuracao)));

  return {
    mock: !!cfg.mock || !!resp.mock,
    cnpjContribuinte: cnpj,
    ano: anoNum,
    mes: mesNum >= 1 && mesNum <= 12 ? mesNum : null,
    apuracoes,
    mensagens: resp.mensagens,
    consultadoEm: new Date().toISOString(),
  };
}

/**
 * Consulta apuração MIT por id (CONSAPURACAO316).
 */
async function consultarApuracaoMit(contribuinteCnpj, idApuracao) {
  const cfg = getConfig();
  const contratante = cfg.cnpjContratante;
  const cnpj = onlyDigits(contribuinteCnpj).slice(0, 14);
  const id = Number(onlyDigits(String(idApuracao)));
  if (cnpj.length !== 14) throw new Error('CNPJ do contribuinte inválido (14 dígitos).');
  if (!id) throw new Error('Identificador da apuração MIT inválido.');

  const body = buildPedidoBody({
    contratanteCnpj: contratante,
    contribuinteCnpj: cnpj,
    pedidoDados: {
      idSistema: 'MIT',
      idServico: 'CONSAPURACAO316',
      versaoSistema: '1.0',
      dados: JSON.stringify({ idApuracao: id }),
    },
  });

  const resp = await invocar('Consultar', body);
  if (!resp.ok || resp.httpStatus >= 400) {
    const msg = (resp.mensagens || []).map((m) => m.texto || m.codigo).filter(Boolean).join('; ');
    throw new Error(msg || 'Falha ao consultar apuração MIT no Serpro.');
  }

  const parsed = resp.dadosParsed || {};
  const apuracao = normalizarApuracaoMitItem(parsed) || {
    idApuracao: id,
    raw: parsed,
  };

  return {
    mock: !!cfg.mock || !!resp.mock,
    cnpjContribuinte: cnpj,
    apuracao,
    dados: parsed,
    mensagens: resp.mensagens,
    consultadoEm: new Date().toISOString(),
  };
}

const DCTF_CATEGORIA_LP = 'GERAL_MENSAL';
const DCTF_CATEGORIA_MIT = 40;

/** Índice mock da DCTFWeb em 2026, usado quando a consulta real está desligada. */
function mockDeclaracoesDctfEcac(_cnpj, ano) {
  const y = Number(ano);
  if (y !== 2026) return [];

  const base2026 = [
    {
      mes: 1,
      origem: 'eSocial, MIT',
      tipoDeclaracao: 'Retificadora sem movimento',
      debitoApurado: 0,
      debitoEsocial: 0,
      situacaoDctf: 'ativa',
      dataTransmissao: '2026-01-20T11:30:00',
      temEsocial: true,
      temMit: true,
    },
    {
      mes: 2,
      origem: 'MIT',
      tipoDeclaracao: 'Original sem movimento',
      debitoApurado: 0,
      debitoEsocial: 0,
      situacaoDctf: 'ativa',
      dataTransmissao: null,
      temEsocial: false,
      temMit: true,
    },
    {
      mes: 3,
      origem: 'eSocial, MIT',
      tipoDeclaracao: 'Retificadora',
      debitoApurado: 502.51,
      debitoEsocial: 502.51,
      situacaoDctf: 'ativa',
      dataTransmissao: '2026-06-02T16:05:31',
      temEsocial: true,
      temMit: true,
    },
    {
      mes: 4,
      origem: 'MIT',
      tipoDeclaracao: 'Original sem movimento',
      debitoApurado: 0,
      debitoEsocial: 0,
      situacaoDctf: 'ativa',
      dataTransmissao: null,
      temEsocial: false,
      temMit: true,
    },
    {
      mes: 5,
      origem: 'MIT',
      tipoDeclaracao: 'Original',
      debitoApurado: 7227,
      debitoEsocial: 0,
      situacaoDctf: 'ativa',
      dataTransmissao: '2026-06-10T09:15:00',
      temEsocial: false,
      temMit: true,
    },
  ];

  return base2026.filter((d) => d.temEsocial);
}

function isDctfRelatAusenteError(err) {
  const msg = String(err?.message || err || '').toLowerCase();
  return /relat00|não foi encontrada declaração|nao foi encontrada declaracao|declaração ativa|declaracao ativa|sem declara|não possui declara|nao possui declara/i.test(
    msg
  );
}

/** MG08/MG02 ou declaração ausente com GERAL_MENSAL — retry único com categoria MIT (40). */
function deveTentarCategoriaMitDctf(err, opts = {}) {
  const cat = opts.categoria;
  if (cat === DCTF_CATEGORIA_MIT || Number(cat) === DCTF_CATEGORIA_MIT) return false;
  const msg = String(err?.message || err || '');
  if (isDctfRelatAusenteError(err)) return true;
  return /MG08|MG02/i.test(msg);
}

function extrairXmlBase64Dctf(dados) {
  if (!dados) return null;
  return dados.XMLStringBase64 || dados.xmlStringBase64 || dados.xml || null;
}

function competenciaFromPeriodoApuracao(periodo) {
  const d = String(periodo || '').replace(/\D/g, '');
  if (d.length < 6) return null;
  return `${d.slice(0, 4)}-${d.slice(4, 6)}`;
}

function formatDataTransmissaoDctf(val) {
  if (val == null || val === '') return null;
  const s = String(val).replace(/\D/g, '');
  if (s.length >= 14) {
    return `${s.slice(0, 4)}-${s.slice(4, 6)}-${s.slice(6, 8)}T${s.slice(8, 10)}:${s.slice(10, 12)}:${s.slice(12, 14)}`;
  }
  if (s.length >= 8) return `${s.slice(0, 4)}-${s.slice(4, 6)}-${s.slice(6, 8)}`;
  const d = new Date(val);
  if (!Number.isNaN(d.getTime())) return d.toISOString();
  return null;
}

function mapItemIndiceDctfEcac(ano, mes, payload) {
  const periodo = `${ano}${String(mes).padStart(2, '0')}`;
  const origem = payload.origem || montarOrigemDctf(payload);
  return {
    periodoApuracao: periodo,
    competencia: `${ano}-${String(mes).padStart(2, '0')}`,
    periodoLabel: `${String(mes).padStart(2, '0')}/${ano}`,
    situacaoDctf: 'ativa',
    situacaoLabel: 'Ativa',
    origem,
    tipoDeclaracao: payload.tipoDeclaracao || null,
    debitoApurado: payload.debitoApurado != null ? Number(payload.debitoApurado) : null,
    debitoEsocial: payload.debitoEsocial != null ? Number(payload.debitoEsocial) : null,
    dataTransmissao: payload.dataTransmissao || null,
    temEsocial: !!payload.temEsocial,
    temMit: !!payload.temMit,
    numeroRecibo: payload.numeroRecibo ?? null,
  };
}

/**
 * Um mês entra na lista somente se o Serpro confirmar declaração ATIVA (CONSRECIBO32),
 * igual à Relação de Declarações do portal e-CAC. Sem recibo = não consta.
 *
 * Sempre começa em GERAL_MENSAL (default). Se MIT encerrado forçasse categoria 40 primeiro,
 * meses com DCTFWeb Ativa só em Geral (ex.: eSocial+MIT da folha) sumiam da lista
 * (RelatAusente → null sem retry).
 */
async function consultarIndiceDctfMesEcac(contribuinteCnpj, ano, mes, mitPorPeriodo) {
  const y = Number(ano);
  const m = Number(mes);
  if (!y || m < 1 || m > 12) return null;

  const periodo = `${y}${String(m).padStart(2, '0')}`;
  const mit = mitPorPeriodo?.get?.(periodo);
  let recResp = null;

  try {
    // GERAL primeiro; consultarReciboDctf já retenta categoria MIT se RelatAusente/MG08.
    recResp = await consultarReciboDctf(contribuinteCnpj, y, m, undefined, {});
  } catch (err) {
    if (isDctfRelatAusenteError(err)) return null;
    throw err;
  }

  const numeroRecibo =
    recResp?.dadosParsed?.numeroReciboEntrega
    ?? recResp?.dadosParsed?.NumeroRecibo
    ?? recResp?.dadosParsed?.numeroRecibo
    ?? null;

  let xmlUtf8 = null;
  try {
    const xmlResp = await consultarXmlDeclaracaoDctf(contribuinteCnpj, y, m, {});
    const b64 = extrairXmlBase64Dctf(xmlResp?.dadosParsed);
    if (b64) xmlUtf8 = Buffer.from(b64, 'base64').toString('utf8');
  } catch (err) {
    if (!isDctfRelatAusenteError(err)) throw err;
  }

  const parsed = parseDctfXmlIndicadores(xmlUtf8 || '');
  let temMit = parsed.temMit || !!(mit && mit.situacao === 3);
  let temEsocial = parsed.temEsocial;
  if (!temEsocial && temMit && (parsed.indRetificacao === '2' || parsed.indRetificacao === '3')) {
    temEsocial = true;
  }

  const origem = montarOrigemDctf({ temEsocial, temMit });
  if (!temMit && !temEsocial) return null;

  // Total da DCTFWeb (MIT + folha) × só pró-labore/INSS — a aba e-Social usa o da folha.
  const debitoTotal = xmlUtf8 ? Number(parsed.debitoApurado) || 0 : 0;
  const debitos = xmlUtf8 ? parseDebitosDctfXml(xmlUtf8) : [];
  const debitoEsocial = Math.round(totalDebitosPorOrigem(debitos, 'esocial') * 100) / 100;
  const dataTransmissao = extrairDataTransmissaoRecibo(recResp?.dadosParsed) ?? null;

  return mapItemIndiceDctfEcac(y, m, {
    origem,
    tipoDeclaracao: mapTipoDeclaracao(parsed.indRetificacao, parsed.indZerada, debitoTotal),
    debitoApurado: debitoTotal,
    debitoEsocial,
    dataTransmissao,
    temEsocial,
    temMit,
    numeroRecibo,
  });
}

function extrairDataTransmissaoRecibo(dados) {
  if (!dados || typeof dados !== 'object') return null;
  const raw =
    dados.dataHoraTransmissao
    ?? dados.DataHoraTransmissao
    ?? dados.dataTransmissao
    ?? dados.DataTransmissao
    ?? dados.dataHoraEntrega
    ?? dados.DataHoraEntrega
    ?? null;
  return raw ? formatDataTransmissaoDctf(raw) : null;
}

/**
 * Índice anual DCTFWeb no e-CAC — consulta mês a mês (CONSRECIBO32 / CONSXMLDECLARACAO38).
 * Não existe LISTA no Serpro; espelha a “Relação de Declarações” do portal.
 */
async function listarIndiceDctfEcacAno(contribuinteCnpj, ano) {
  const cfg = getConfig();
  const cnpj = onlyDigits(contribuinteCnpj).slice(0, 14);
  const y = Number(onlyDigits(String(ano)).slice(0, 4));
  if (cnpj.length !== 14) throw new Error('CNPJ do contribuinte inválido (14 dígitos).');
  if (!y || y < 2000) throw new Error('Ano de apuração inválido.');

  const agora = new Date();
  const mesLimite = y < agora.getFullYear() ? 12 : y === agora.getFullYear() ? agora.getMonth() + 1 : 0;

  if (cfg.mock) {
    const declaracoes = mockDeclaracoesDctfEcac(cnpj, y)
      .filter((d) => d.mes <= mesLimite)
      .map((d) => mapItemIndiceDctfEcac(y, d.mes, d));
    return {
      mock: true,
      cnpjContribuinte: cnpj,
      ano: y,
      declaracoes,
      consultadoEm: new Date().toISOString(),
    };
  }

  const mitRes = await consultarListaApuracoesMit(cnpj, { ano: y }).catch(() => ({
    apuracoes: [],
    mock: false,
  }));
  const mitPorPeriodo = new Map(
    (mitRes.apuracoes || []).map((a) => [
      String(a.periodoApuracao || '').replace(/\D/g, '').slice(0, 6),
      a,
    ])
  );

  const consultas = await Promise.all(
    Array.from({ length: mesLimite }, (_, i) => {
      const mes = i + 1;
      return consultarIndiceDctfMesEcac(cnpj, y, mes, mitPorPeriodo).catch((err) => {
        if (isDctfRelatAusenteError(err)) return null;
        throw err;
      });
    })
  );
  const declaracoes = consultas.filter(Boolean);

  declaracoes.sort((a, b) => b.periodoApuracao.localeCompare(a.periodoApuracao));

  return {
    mock: !!mitRes.mock,
    cnpjContribuinte: cnpj,
    ano: y,
    declaracoes,
    consultadoEm: new Date().toISOString(),
  };
}

function buildDctfPeriodoDados(ano, mes, extra = {}) {
  const { categoria: catExtra, ...rest } = extra;
  return {
    categoria: catExtra != null ? catExtra : DCTF_CATEGORIA_LP,
    anoPA: String(ano),
    mesPA: String(Number(mes)).padStart(2, '0'),
    ...rest,
  };
}

async function invocarDctfweb(contribuinteCnpj, { idServico, dadosObj, metodo }) {
  const cfg = getConfig();
  const contratante = cfg.cnpjContratante;
  const cnpj = onlyDigits(contribuinteCnpj).slice(0, 14);
  if (cnpj.length !== 14) throw new Error('CNPJ do contribuinte inválido (14 dígitos).');

  const body = buildPedidoBody({
    contratanteCnpj: contratante,
    contribuinteCnpj: cnpj,
    pedidoDados: {
      idSistema: 'DCTFWEB',
      idServico,
      versaoSistema: '1.0',
      dados: JSON.stringify(dadosObj),
    },
  });

  const resp = await invocar(metodo, body);
  if (resp.naoSincronizado) {
    const err = new Error('DCTFWeb ainda não consultada: não há cache válido e a consulta Serpro não foi autorizada neste contexto.');
    err.code = 'DCTF_NAO_SINCRONIZADO';
    err.status = 409;
    throw err;
  }
  if (!resp.ok || resp.httpStatus >= 400 || erroNegocioDctf(resp.payload)) {
    const msg = (resp.mensagens || []).map((m) => m.texto || m.codigo).filter(Boolean).join('; ');
    throw new Error(msg || `Falha ao acionar ${idServico} no Serpro.`);
  }

  return {
    mock: !!cfg.mock || !!resp.mock,
    cnpjContratante: contratante,
    cnpjContribuinte: cnpj,
    dadosParsed: resp.dadosParsed,
    mensagens: resp.mensagens,
    status: resp.status,
  };
}

/** CONSXMLDECLARACAO38 — XML da declaração em andamento (base64). */
async function consultarXmlDeclaracaoDctf(contribuinteCnpj, ano, mes, opts = {}) {
  const payload = (o) => ({
    idServico: 'CONSXMLDECLARACAO38',
    metodo: 'Consultar',
    dadosObj: buildDctfPeriodoDados(ano, mes, o),
  });
  try {
    return await invocarDctfweb(contribuinteCnpj, payload(opts));
  } catch (err) {
    if (!deveTentarCategoriaMitDctf(err, opts)) throw err;
    return invocarDctfweb(contribuinteCnpj, payload({ ...opts, categoria: DCTF_CATEGORIA_MIT }));
  }
}

/** TRANSDECLARACAO310 — transmite XML assinado (base64). */
async function transmitirDeclaracaoDctf(contribuinteCnpj, ano, mes, xmlAssinadoB64) {
  return invocarDctfweb(contribuinteCnpj, {
    idServico: 'TRANSDECLARACAO310',
    metodo: 'Declarar',
    dadosObj: {
      ...buildDctfPeriodoDados(ano, mes),
      XMLAssinadoBase64: xmlAssinadoB64,
    },
  });
}

/** CONSRECIBO32 — recibo PDF (base64). */
async function consultarReciboDctf(contribuinteCnpj, ano, mes, numeroReciboEntrega, opts = {}) {
  const montar = (o) => {
    const extra = { ...o };
    if (numeroReciboEntrega) extra.numeroReciboEntrega = Number(numeroReciboEntrega);
    return {
      idServico: 'CONSRECIBO32',
      metodo: 'Consultar',
      dadosObj: buildDctfPeriodoDados(ano, mes, extra),
    };
  };
  try {
    return await invocarDctfweb(contribuinteCnpj, montar(opts));
  } catch (err) {
    if (!deveTentarCategoriaMitDctf(err, opts)) throw err;
    return invocarDctfweb(contribuinteCnpj, montar({ ...opts, categoria: DCTF_CATEGORIA_MIT }));
  }
}

/**
 * GERARGUIA31 — DARF PDF (base64).
 * @param {number[]|undefined} opts.idsSistemaOrigem — filtra débitos por origem (Serpro):
 *   1=eSocial (folha/INSS), 8=MIT (PIS/COFINS/IRPJ…). Omitido = guia unificada.
 */
async function gerarGuiaDctf(contribuinteCnpj, ano, mes, numeroReciboEntrega, opts = {}) {
  const extra = {};
  if (numeroReciboEntrega) extra.numeroReciboEntrega = Number(numeroReciboEntrega);
  if (Array.isArray(opts.idsSistemaOrigem) && opts.idsSistemaOrigem.length) {
    extra.idsSistemaOrigem = opts.idsSistemaOrigem.map(Number);
    // Documentação Serpro: com idsSistemaOrigem usar categoria numérica 40 (GERAL_MENSAL).
    extra.categoria = 40;
  }
  return invocarDctfweb(contribuinteCnpj, {
    idServico: 'GERARGUIA31',
    metodo: 'Emitir',
    dadosObj: buildDctfPeriodoDados(ano, mes, extra),
  });
}

/**
 * Encerra apuração MIT (ENCAPURACAO314, método Declarar).
 * @param {string} contribuinteCnpj
 * @param {object} mitJson  layout importação MIT
 */
async function encerrarApuracaoMit(contribuinteCnpj, mitJson, opts = {}) {
  const cfg = getConfig();
  const contratante = cfg.cnpjContratante;
  const cnpj = onlyDigits(contribuinteCnpj).slice(0, 14);

  if (cnpj.length !== 14) throw new Error('CNPJ do contribuinte inválido (14 dígitos).');
  if (!mitJson || typeof mitJson !== 'object') {
    throw new Error('JSON MIT inválido.');
  }

  const payload = buildMitEncerramentoPayload(mitJson, opts);

  const body = buildPedidoBody({
    contratanteCnpj: contratante,
    contribuinteCnpj: cnpj,
    pedidoDados: {
      idSistema: 'MIT',
      idServico: 'ENCAPURACAO314',
      versaoSistema: '1.0',
      dados: JSON.stringify(payload),
    },
  });

  const resp = await invocar('Declarar', body);

  if (!resp.ok || resp.httpStatus >= 400) {
    const msg = (resp.mensagens || []).map((m) => m.texto || m.codigo).filter(Boolean).join('; ');
    throw new Error(
      msg || 'Falha ao encerrar apuração MIT no Serpro (confira procuração e-CAC e layout do JSON).'
    );
  }

  return {
    mock: !!cfg.mock || !!resp.mock,
    cnpjContratante: contratante,
    cnpjContribuinte: cnpj,
    mit: resp.dadosParsed,
    dadosParsed: resp.dadosParsed,
    status: resp.status,
    mensagens: resp.mensagens,
    transmitidoEm: new Date().toISOString(),
    payloadEnviado: payload,
  };
}

function rotuloRegimeApuracaoSerpro(codigo) {
  const c = String(codigo || '')
    .trim()
    .toUpperCase()
    .normalize('NFD')
    .replace(/\p{M}/gu, '');
  if (c === 'COMPETENCIA') return 'Competência';
  if (c === 'CAIXA') return 'Caixa';
  return codigo ? String(codigo) : null;
}

function normalizarAnosRegimeApuracao(dados) {
  const raw =
    dados?.anosCalendarios ||
    dados?.listaAnosCalendario ||
    dados?.anos ||
    dados?.AnosCalendarios ||
    [];
  const lista = Array.isArray(raw) ? raw : [];
  return lista
    .map((item) => {
      if (typeof item === 'number' || typeof item === 'string') {
        const ano = onlyDigits(String(item)).slice(0, 4);
        return { anoCalendario: Number(ano), regimeApurado: null, regimeCodigo: null };
      }
      const ano = onlyDigits(
        String(item.anoCalendario ?? item.ano ?? item.AnoCalendario ?? '')
      ).slice(0, 4);
      const regime = item.regimeApurado ?? item.regimeEscolhido ?? item.regime ?? null;
      return {
        anoCalendario: Number(ano),
        regimeApurado: rotuloRegimeApuracaoSerpro(regime),
        regimeCodigo: regime ? String(regime).toUpperCase() : null,
      };
    })
    .filter((a) => a.anoCalendario >= 2000)
    .sort((a, b) => b.anoCalendario - a.anoCalendario);
}

function normalizarOpcaoRegimeApuracao(dados, anoCalendario) {
  const regimeRaw = dados?.regimeEscolhido ?? dados?.regimeApurado ?? dados?.regime ?? null;
  const pdf = dados?.demonstrativoPdf || dados?.demonstrativo || null;
  const ano = onlyDigits(String(dados?.anoCalendario ?? anoCalendario)).slice(0, 4);
  return {
    anoCalendario: Number(ano),
    regimeCodigo: regimeRaw ? String(regimeRaw).toUpperCase() : null,
    regimeApuracao: rotuloRegimeApuracaoSerpro(regimeRaw),
    dataHoraOpcao: dados?.dataHoraOpcao ?? dados?.dataOpcao ?? null,
    demonstrativoPdf: pdf?.pdf
      ? {
          nomeArquivo: pdf.nomeArquivo || `demonstrativo-regime-${ano}.pdf`,
          pdf: pdf.pdf,
        }
      : null,
  };
}

/**
 * REGIMEAPURACAO — somente consulta (CONSULTARANOSCALENDARIOS102 / CONSULTAROPCAOREGIME103).
 * Não expõe EFETUAROPCAOREGIME101 (alteração de opção).
 */
async function invocarRegimeApuracao(contribuinteCnpj, idServico, dadosObj) {
  const cfg = getConfig();
  const contratante = cfg.cnpjContratante;
  const cnpj = onlyDigits(contribuinteCnpj).slice(0, 14);
  if (cnpj.length !== 14) throw new Error('CNPJ do contribuinte inválido (14 dígitos).');

  const dadosField =
    dadosObj === '' || dadosObj == null
      ? ''
      : typeof dadosObj === 'string'
        ? dadosObj
        : JSON.stringify(dadosObj);

  const body = buildPedidoBody({
    contratanteCnpj: contratante,
    contribuinteCnpj: cnpj,
    pedidoDados: {
      idSistema: 'REGIMEAPURACAO',
      idServico,
      versaoSistema: '1.0',
      dados: dadosField,
    },
  });

  const resp = await invocar('Consultar', body);
  if (!resp.ok || resp.httpStatus >= 400) {
    const msg = (resp.mensagens || []).map((m) => m.texto || m.codigo).filter(Boolean).join('; ');
    throw new Error(msg || `Falha ao consultar ${idServico} no Serpro.`);
  }

  return {
    mock: !!cfg.mock || !!resp.mock,
    cnpjContratante: contratante,
    cnpjContribuinte: cnpj,
    dadosParsed: resp.dadosParsed,
    mensagens: resp.mensagens,
    status: resp.status,
  };
}

async function consultarAnosCalendariosRegimeApuracao(contribuinteCnpj) {
  const resp = await invocarRegimeApuracao(contribuinteCnpj, 'CONSULTARANOSCALENDARIOS102', '');
  return {
    ...resp,
    anos: normalizarAnosRegimeApuracao(resp.dadosParsed),
  };
}

async function consultarOpcaoRegimeApuracao(contribuinteCnpj, anoCalendario) {
  const ano = onlyDigits(String(anoCalendario)).slice(0, 4);
  if (ano.length !== 4) throw new Error('Ano-calendário inválido (use AAAA).');
  const resp = await invocarRegimeApuracao(contribuinteCnpj, 'CONSULTAROPCAOREGIME103', {
    anoCalendario: Number(ano),
  });
  return {
    ...resp,
    opcao: normalizarOpcaoRegimeApuracao(resp.dadosParsed, ano),
  };
}

async function invocarDefis(contribuinteCnpj, idServico, dadosObj, metodo = 'Consultar') {
  const cfg = getConfig();
  const contratante = cfg.cnpjContratante;
  const cnpj = onlyDigits(contribuinteCnpj).slice(0, 14);
  if (cnpj.length !== 14) throw new Error('CNPJ do contribuinte inválido (14 dígitos).');

  const dadosField =
    dadosObj === '' || dadosObj == null
      ? ''
      : typeof dadosObj === 'string'
        ? dadosObj
        : JSON.stringify(dadosObj);

  const body = buildPedidoBody({
    contratanteCnpj: contratante,
    contribuinteCnpj: cnpj,
    pedidoDados: {
      idSistema: 'DEFIS',
      idServico,
      versaoSistema: '1.0',
      dados: dadosField,
    },
  });

  const resp = await invocar(metodo, body);
  if (!resp.ok || resp.httpStatus >= 400) {
    const msg = (resp.mensagens || []).map((m) => m.texto || m.codigo).filter(Boolean).join('; ');
    throw new Error(msg || `Falha ao acionar ${idServico} no Serpro.`);
  }

  return {
    mock: !!cfg.mock || !!resp.mock,
    cnpjContratante: contratante,
    cnpjContribuinte: cnpj,
    dadosParsed: resp.dadosParsed,
    mensagens: resp.mensagens,
    status: resp.status,
  };
}

function mapearTipoDefis(tipo) {
  const t = String(tipo ?? '').trim();
  const map = {
    '1': 'Original',
    '2': 'Retificadora',
    '3': 'Original Situação Especial',
    '4': 'Retificadora Situação Especial',
  };
  return map[t] || tipo || null;
}

function formatDataHoraDefis(dataHora) {
  if (dataHora == null || dataHora === '') return null;
  const s = String(dataHora).replace(/\D/g, '');
  if (s.length < 8) return null;
  const pad = s.padStart(14, '0');
  return `${pad.slice(0, 4)}-${pad.slice(4, 6)}-${pad.slice(6, 8)}T${pad.slice(8, 10)}:${pad.slice(10, 12)}:${pad.slice(12, 14)}`;
}

function extrairArrayDeclaracoesDefis(dados) {
  if (!dados) return [];
  if (Array.isArray(dados)) return dados;
  const keys = [
    'declaracoes',
    'Declaracoes',
    'listaDeclaracoes',
    'ListaDeclaracoes',
    'numerosDeclaracao',
    'NumerosDeclaracao',
  ];
  for (const k of keys) {
    if (Array.isArray(dados[k])) return dados[k];
  }
  if (dados.idDefis || dados.IdDefis || dados.anoCalendario || dados.AnoCalendario) {
    return [dados];
  }
  return [];
}

function inferirAnoCalendarioDefis(numeroDeclaracao) {
  const n = String(numeroDeclaracao || '').replace(/\D/g, '');
  if (n.length >= 4) {
    const ano = Number(n.slice(0, 4));
    if (ano >= 2000 && ano <= 2100) return ano;
  }
  const match = n.match(/(20\d{2})/);
  if (match) return Number(match[1]);
  return null;
}

function mapItemDefis(item) {
  if (typeof item === 'string' || typeof item === 'number') {
    const id = String(item).replace(/\D/g, '').slice(0, 17);
    return {
      idDefis: id,
      numeroDeclaracao: id,
      tipoDeclaracao: null,
      dataHoraTransmissao: null,
      anoCalendario: inferirAnoCalendarioDefis(id),
    };
  }

  const idDefis = String(
    item.idDefis ??
      item.IdDefis ??
      item.numeroDeclaracao ??
      item.NumeroDeclaracao ??
      item.numero ??
      ''
  )
    .replace(/\D/g, '')
    .slice(0, 17);

  const anoCalendario =
    item.anoCalendario ??
    item.AnoCalendario ??
    inferirAnoCalendarioDefis(idDefis);

  return {
    idDefis,
    numeroDeclaracao: idDefis,
    tipoDeclaracao: mapearTipoDefis(item.tipo ?? item.Tipo ?? item.tipoDeclaracao),
    dataHoraTransmissao: formatDataHoraDefis(
      item.dataHora ?? item.DataHora ?? item.dataHoraTransmissao ?? item.dataTransmissao
    ),
    anoCalendario: anoCalendario != null ? Number(anoCalendario) : null,
  };
}

function isDefisAusenteError(err) {
  const msg = String(err?.message || err || '').toLowerCase();
  return /não encontr|nao encontr|não existe|nao existe|sem declara|nenhuma declara|não possui declara|nao possui declara/i.test(
    msg
  );
}

function normalizarListaDefis(dados) {
  return extrairArrayDeclaracoesDefis(dados)
    .map(mapItemDefis)
    .filter((d) => d.numeroDeclaracao);
}

function pdfDefisCampo(valor, nomeArquivo) {
  if (!valor) return null;
  if (typeof valor === 'string' && valor.length > 20) {
    return { nomeArquivo: nomeArquivo || 'defis.pdf', pdf: valor };
  }
  if (valor?.pdf) {
    return {
      nomeArquivo: valor.nomeArquivo || nomeArquivo || 'defis.pdf',
      pdf: valor.pdf,
    };
  }
  return null;
}

function shapeDocsDefis(dados) {
  const d = dados || {};
  const idDefis = d.idDefis ?? d.IdDefis ?? d.numeroDeclaracao ?? null;
  return {
    numeroDeclaracao: idDefis ? String(idDefis) : null,
    idDefis: idDefis ? String(idDefis) : null,
    anoCalendario: d.anoCalendario ?? d.AnoCalendario ?? null,
    recibo: pdfDefisCampo(d.recibo ?? d.Recibo, 'recibo-defis.pdf'),
    declaracao: pdfDefisCampo(d.declaracao ?? d.Declaracao, 'defis.pdf'),
  };
}

/** Lista DEFIS transmitidas — CONSDECLARACAO142 não aceita parâmetros; filtra por ano localmente. */
async function listarDeclaracoesDefis(contribuinteCnpj, anoCalendario) {
  const ano = onlyDigits(String(anoCalendario)).slice(0, 4);
  const resp = await invocarDefis(contribuinteCnpj, 'CONSDECLARACAO142', '');
  const todas = normalizarListaDefis(resp.dadosParsed);
  const anosDisponiveis = [...new Set(todas.map((d) => d.anoCalendario).filter(Boolean))].sort(
    (a, b) => b - a
  );
  const declaracoes =
    ano.length === 4 ? todas.filter((d) => Number(d.anoCalendario) === Number(ano)) : todas;
  return {
    ...resp,
    anoCalendario: ano.length === 4 ? Number(ano) : null,
    declaracoes,
    declaracoesTodas: todas,
    anosDisponiveis,
    totalTransmitidas: todas.length,
  };
}

/** Última DEFIS + recibo do ano (CONSULTIMADECREC143). */
async function consultarUltimaDefisRecibo(contribuinteCnpj, anoCalendario) {
  const ano = onlyDigits(String(anoCalendario)).slice(0, 4);
  if (ano.length !== 4) throw new Error('Ano-calendário inválido (use AAAA).');
  try {
    const resp = await invocarDefis(contribuinteCnpj, 'CONSULTIMADECREC143', {
      anoCalendario: Number(ano),
    });
    return {
      ...resp,
      ...shapeDocsDefis(resp.dadosParsed),
    };
  } catch (err) {
    if (isDefisAusenteError(err)) {
      return {
        mock: false,
        numeroDeclaracao: null,
        anoCalendario: Number(ano),
        recibo: null,
        declaracao: null,
        ausente: true,
      };
    }
    throw err;
  }
}

/** DEFIS específica + recibo (CONSDECREC144) — entrada idDefis. */
async function consultarDefisReciboPorNumero(contribuinteCnpj, numeroDeclaracao) {
  const idDefis = String(numeroDeclaracao || '')
    .replace(/\D/g, '')
    .slice(0, 17);
  if (!idDefis) throw new Error('ID da declaração inválido.');
  const resp = await invocarDefis(contribuinteCnpj, 'CONSDECREC144', { idDefis });
  return {
    ...resp,
    ...shapeDocsDefis(resp.dadosParsed),
  };
}

function shapeDefisTransmitido(dados) {
  const d = dados || {};
  const recibo =
    d.recibo?.pdf
      ? d.recibo
      : d.reciboPdf
        ? { nomeArquivo: 'recibo-defis.pdf', pdf: d.reciboPdf }
        : null;
  const declaracao =
    d.declaracao?.pdf
      ? d.declaracao
      : d.declaracaoPdf
        ? { nomeArquivo: 'defis.pdf', pdf: d.declaracaoPdf }
        : null;
  return {
    numeroDeclaracao: d.numeroDeclaracao || d.idDefis || null,
    recibo,
    declaracao,
  };
}

function ponteiroPaginaCaixaPostal(val) {
  const digits = onlyDigits(String(val ?? ''));
  if (!digits) return '00000000000000';
  return digits.padStart(14, '0').slice(-14);
}

function buildDadosListagemCaixaPostal({
  statusLeitura = '0',
  indicadorPagina = '0',
  ponteiroPagina = '0',
  indicadorFavorito = '0',
}) {
  return {
    statusLeitura: String(statusLeitura),
    indicadorPagina: String(indicadorPagina),
    ponteiroPagina: ponteiroPaginaCaixaPostal(ponteiroPagina),
    indicadorFavorito: String(indicadorFavorito),
  };
}

async function invocarCaixaPostal(contribuinteCnpj, idServico, dadosObj, metodo = 'Consultar') {
  const cfg = getConfig();
  const contratante = cfg.cnpjContratante;
  const cnpj = onlyDigits(contribuinteCnpj).slice(0, 14);
  if (cnpj.length !== 14) throw new Error('CNPJ do contribuinte inválido (14 dígitos).');

  const dadosField =
    dadosObj === '' || dadosObj == null
      ? ''
      : typeof dadosObj === 'string'
        ? dadosObj
        : JSON.stringify(dadosObj);

  const body = buildPedidoBody({
    contratanteCnpj: contratante,
    contribuinteCnpj: cnpj,
    pedidoDados: {
      idSistema: 'CAIXAPOSTAL',
      idServico,
      versaoSistema: '1.0',
      dados: dadosField,
    },
  });

  const resp = await invocar(metodo, body);
  if (!resp.ok || resp.httpStatus >= 400) {
    const msg = mensagemTextoSerpro(resp);
    throw new Error(msg || `Falha ao acionar ${idServico} no Serpro.`);
  }

  const msgNegocio = mensagemTextoSerpro(resp);
  if (/erro de validação|validação/i.test(msgNegocio)) {
    throw new Error(msgNegocio);
  }

  return {
    mock: !!cfg.mock || !!resp.mock,
    cnpjContratante: contratante,
    cnpjContribuinte: cnpj,
    dadosParsed: resp.dadosParsed,
    mensagens: resp.mensagens,
    status: resp.status,
    // Load sem sync (permitirSerpro=false) e sem cache → invocar devolve "não sincronizado"
    // (não chamou o Serpro). Propaga pra caixa-postal mostrar o estado real, sem bloquear.
    naoSincronizado: !!resp.naoSincronizado,
  };
}

function normalizarVariaveisCaixaPostal(variaveis) {
  if (!variaveis) return [];
  if (Array.isArray(variaveis)) return variaveis.map((v) => (v == null ? '' : String(v)));
  return [String(variaveis)];
}

/** Substitui ++1++, ++2++… (1-based) e ++VARIAVEL++ no texto da Caixa Postal. */
function substituirPlaceholdersCaixaPostal(texto, variaveis, valorParametroAssunto) {
  let out = String(texto ?? '');
  if (!out) return out;

  const vars = normalizarVariaveisCaixaPostal(variaveis);
  out = out.replace(/\+\+(\d+)\+\+/g, (_, num) => {
    const idx = parseInt(num, 10) - 1;
    if (idx < 0 || idx >= vars.length) return `++${num}++`;
    const val = vars[idx].trim();
    return val || '—';
  });

  const param = valorParametroAssunto != null ? String(valorParametroAssunto).trim() : '';
  if (param) {
    out = out.replace(/\+\+VARIAVEL\+\+/gi, param);
  }

  return out;
}

function formatAssuntoCaixaPostal(msg) {
  if (!msg) return 'Sem assunto';
  let assunto = String(msg.assuntoModelo || msg.assunto || '').trim();
  assunto = substituirPlaceholdersCaixaPostal(
    assunto,
    msg.variaveis,
    msg.valorParametroAssunto
  );
  return assunto || 'Sem assunto';
}

function formatDataHoraCaixaPostal(dataEnvio, horaEnvio) {
  const d = String(dataEnvio ?? '').replace(/\D/g, '');
  const h = String(horaEnvio ?? '').replace(/\D/g, '').padStart(6, '0');
  if (d.length !== 8) return null;
  return `${d.slice(6, 8)}/${d.slice(4, 6)}/${d.slice(0, 4)} ${h.slice(0, 2)}:${h.slice(2, 4)}`;
}

function normalizarMensagemCaixaPostal(raw) {
  const m = raw || {};
  const indicadorLeitura = m.indicadorLeitura;
  const lida = indicadorLeitura === 1 || indicadorLeitura === '1';
  return {
    isn: String(m.isn ?? '').trim(),
    assunto: formatAssuntoCaixaPostal(m),
    dataEnvio: formatDataHoraCaixaPostal(m.dataEnvio, m.horaEnvio),
    dataEnvioRaw: m.dataEnvio ?? null,
    horaEnvioRaw: m.horaEnvio ?? null,
    indicadorLeitura: lida ? 1 : 0,
    lida,
    relevancia: Number(m.relevancia) || 1,
    numeroControle: m.numeroControle || null,
    descricaoOrigem: m.descricaoOrigem || null,
    tipoOrigem: m.tipoOrigem ?? null,
    indicadorFavorito: m.indicadorFavorito ?? 0,
  };
}

function extrairBlocoPaginaCaixaPostal(dadosParsed) {
  const d = dadosParsed || {};
  if (d.listaMensagens) return d;
  const conteudo = d.conteudo;
  if (Array.isArray(conteudo) && conteudo.length) {
    return conteudo.find((b) => Array.isArray(b?.listaMensagens)) || conteudo[0] || d;
  }
  return d;
}

function extrairListaMensagensCaixaPostal(dadosParsed) {
  const bloco = extrairBlocoPaginaCaixaPostal(dadosParsed);
  const lista = bloco?.listaMensagens || [];
  return (Array.isArray(lista) ? lista : []).map(normalizarMensagemCaixaPostal).filter((m) => m.isn);
}

function extrairMetadadosPaginaCaixaPostal(dadosParsed) {
  const bloco = extrairBlocoPaginaCaixaPostal(dadosParsed);
  return {
    indicadorUltimaPagina: bloco?.indicadorUltimaPagina ?? dadosParsed?.indicadorUltimaPagina ?? 'S',
    ponteiroProximaPagina: bloco?.ponteiroProximaPagina ?? dadosParsed?.ponteiroProximaPagina ?? '0',
  };
}

function caixaPostalListaVazia(dadosParsed, mensagens) {
  const codigo = String(dadosParsed?.codigo ?? '').replace(/\D/g, '');
  if (codigo === '02') return true;
  const msg = (mensagens || []).map((m) => m.texto || '').join(' ');
  return /não possui mensagem/i.test(msg);
}

/** Lista mensagens — pagina até o fim. statusLeitura: 0=todas, 1=lidas, 2=não lidas. */
async function listarMensagensCaixaPostal(contribuinteCnpj, statusLeitura = '0') {
  const filtro = String(statusLeitura);
  const acumulado = [];
  let indicadorPagina = '0';
  let ponteiroPagina = '00000000000000';
  let ultimaPagina = 'N';
  let paginas = 0;
  let naoSincronizado = false;

  do {
    const resp = await invocarCaixaPostal(contribuinteCnpj, 'MSGCONTRIBUINTE61', buildDadosListagemCaixaPostal({
      statusLeitura: filtro,
      indicadorPagina,
      ponteiroPagina,
      indicadorFavorito: '0',
    }));
    // Load sem sync/cache: não chamou o Serpro → sem dados; encerra sinalizando não-sincronizado.
    if (resp.naoSincronizado) {
      naoSincronizado = true;
      break;
    }
    const d = resp.dadosParsed || {};
    if (caixaPostalListaVazia(d, resp.mensagens)) {
      break;
    }
    acumulado.push(...extrairListaMensagensCaixaPostal(d));
    const pag = extrairMetadadosPaginaCaixaPostal(d);
    ultimaPagina = String(pag.indicadorUltimaPagina || 'S').toUpperCase();
    const proximo = ponteiroPaginaCaixaPostal(pag.ponteiroProximaPagina || '0');
    if (ultimaPagina === 'S' || proximo === '00000000000000' || proximo === ponteiroPagina) {
      break;
    }
    ponteiroPagina = proximo;
    indicadorPagina = '1';
    paginas += 1;
  } while (paginas < 20);

  return {
    mensagens: acumulado,
    total: acumulado.length,
    naoSincronizado,
  };
}

/** Detalhe de uma mensagem (MSGDETALHAMENTO62). */
async function consultarDetalheMensagemCaixaPostal(contribuinteCnpj, isn) {
  const id = String(isn || '').replace(/\D/g, '').padStart(10, '0').slice(-10);
  if (!id) throw new Error('ISN da mensagem inválido.');
  const resp = await invocarCaixaPostal(contribuinteCnpj, 'MSGDETALHAMENTO62', { isn: id });
  const d = resp.dadosParsed || {};
  const conteudo = d.conteudo;
  const raw = Array.isArray(conteudo) && conteudo.length
    ? conteudo[0]
    : (d.listaMensagens?.[0] || d);
  const base = normalizarMensagemCaixaPostal(raw);
  const textoBruto =
    raw?.textoMensagem
    || raw?.conteudoMensagem
    || raw?.corpoModelo
    || raw?.texto
    || raw?.corpo
    || '';
  const texto = substituirPlaceholdersCaixaPostal(
    textoBruto,
    raw?.variaveis,
    raw?.valorParametroAssunto
  );
  return {
    ...resp,
    mensagem: {
      ...base,
      assunto: formatAssuntoCaixaPostal(raw),
      texto: String(texto || '').trim() || null,
      anexos: raw?.anexos || raw?.listaAnexos || [],
    },
  };
}

/** Transmite DEFIS (TRANSDECLARACAO141). */
async function transmitirDefis(contribuinteCnpj, payloadObj) {
  const resp = await invocarDefis(contribuinteCnpj, 'TRANSDECLARACAO141', payloadObj, 'Declarar');
  const docs = shapeDefisTransmitido(resp.dadosParsed);
  return {
    ...resp,
    ...docs,
    transmitido: true,
    transmitidoEm: new Date().toISOString(),
  };
}

async function invocarPgmei(contribuinteCnpj, idServico, dadosObj, metodo = 'Emitir') {
  const cfg = getConfig();
  const cnpj = String(contribuinteCnpj || '').replace(/\D/g, '');
  const body = buildPedidoBody({
    contratanteCnpj: cfg.cnpjContratante,
    contribuinteCnpj: cnpj,
    pedidoDados: {
      idSistema: 'PGMEI',
      idServico,
      versaoSistema: '1.0',
      dados: typeof dadosObj === 'string' ? dadosObj : JSON.stringify(dadosObj || {}),
    },
  });
  return invocar(metodo, body);
}

async function invocarDasnsimei(contribuinteCnpj, idServico, dadosObj, metodo = 'Consultar') {
  const cfg = getConfig();
  const cnpj = String(contribuinteCnpj || '').replace(/\D/g, '');
  const body = buildPedidoBody({
    contratanteCnpj: cfg.cnpjContratante,
    contribuinteCnpj: cnpj,
    pedidoDados: {
      idSistema: 'DASNSIMEI',
      idServico,
      versaoSistema: '1.0',
      dados: typeof dadosObj === 'string' ? dadosObj : JSON.stringify(dadosObj || {}),
    },
  });
  return invocar(metodo, body);
}

/** Gera guia DAS MEI (PGMEI · GERARDASPDF21). */
async function gerarDasMeiPdf(contribuinteCnpj, periodoApuracao) {
  const pa = String(periodoApuracao || '').replace(/\D/g, '').slice(0, 6);
  const cnpj = String(contribuinteCnpj || '').replace(/\D/g, '');
  const resp = await invocarPgmei(cnpj, 'GERARDASPDF21', { periodoApuracao: pa }, 'Emitir');
  const pdf = extrairPdfDas(resp.dadosParsed);
  const erros = mensagensSerproNegativas(resp.mensagens);
  const numeroDas = extrairNumeroDasDados(resp.dadosParsed);
  return {
    ...resp,
    pdf,
    numeroDas,
    periodoApuracao: pa,
    erros,
    ok: !!pdf && erros.length === 0,
  };
}

/** Emite certificado CCMEI (EMITIRCCMEI121). */
async function emitirCcmeiPdf(contribuinteCnpj) {
  const cnpj = String(contribuinteCnpj || '').replace(/\D/g, '');
  const resp = await invocarPgmei(cnpj, 'EMITIRCCMEI121', {}, 'Emitir');
  const pdf = extrairPdfDas(resp.dadosParsed);
  const erros = mensagensSerproNegativas(resp.mensagens);
  return { ...resp, pdf, erros, ok: !!pdf && erros.length === 0 };
}

/** Consulta última DASN-SIMEI (CONSULTIMADECREC152). */
async function consultarUltimaDasnMei(contribuinteCnpj, anoCalendario) {
  const cnpj = String(contribuinteCnpj || '').replace(/\D/g, '');
  const ano = Number(anoCalendario);
  return invocarDasnsimei(cnpj, 'CONSULTIMADECREC152', { anoCalendario: ano }, 'Consultar');
}

function shapeDasnTransmitido(dadosParsed) {
  const raw = dadosParsed || {};
  const recibo = raw.recibo || raw.Recibo || null;
  const reciboPdf = recibo?.pdf || recibo?.PDFByteArrayBase64 || raw.pdf || null;
  return {
    numeroDeclaracao: raw.numeroDeclaracao || raw.NumeroDeclaracao || null,
    reciboPdf,
  };
}

/** Transmite DASN-SIMEI (TRANSDECLARACAO151). */
async function transmitirDasnMei(contribuinteCnpj, payloadObj) {
  const cnpj = String(contribuinteCnpj || '').replace(/\D/g, '');
  const resp = await invocarDasnsimei(cnpj, 'TRANSDECLARACAO151', payloadObj, 'Declarar');
  const shaped = shapeDasnTransmitido(resp.dadosParsed);
  return {
    ...resp,
    ...shaped,
    transmitido: true,
    transmitidoEm: new Date().toISOString(),
  };
}

module.exports = {
  consultarSituacaoFiscal,
  consultarListaApuracoesMit,
  consultarApuracaoMit,
  consultarXmlDeclaracaoDctf,
  transmitirDeclaracaoDctf,
  consultarReciboDctf,
  gerarGuiaDctf,
  listarIndiceDctfEcacAno,
  isDctfRelatAusenteError,
  encerrarApuracaoMit,
  gerarDasSimples,
  extrairPdfDas,
  extrairPdfBase64Das,
  extrairNumeroDasDados,
  isRecusaSemValorDevidoDas,
  mensagemTextoSerpro,
  gerarDasCobranca,
  gerarDasProcesso,  transmitirDeclaracaoPgdas,
  consultarDeclaracoesPgdas,
  consultarDeclaracaoReciboPorNumero,
  consultarUltimaDeclaracaoReciboPgdas,
  consultarExtratoDas,
  consultarPagamentosDasAno,
  consultarPainelDasSimples,
  consultarAnosCalendariosRegimeApuracao,
  consultarOpcaoRegimeApuracao,
  listarDeclaracoesDefis,
  consultarUltimaDefisRecibo,
  consultarDefisReciboPorNumero,
  transmitirDefis,
  gerarDasMeiPdf,
  emitirCcmeiPdf,
  consultarUltimaDasnMei,
  transmitirDasnMei,
  listarMensagensCaixaPostal,
  consultarDetalheMensagemCaixaPostal,
  formatAssuntoCaixaPostal,
  parseIndicePeriodoPgdas,
  invocar,
  buildPedidoBody,
  parseDadosField,
};
