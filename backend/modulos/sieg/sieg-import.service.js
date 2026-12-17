/**
 * Orquestra a importação do Cofre SIEG.
 *
 * Fluxo: o conector nativo do V2 baixa documentos e eventos no mesmo pacote.
 * A gravação acontece uma vez, depois que o pacote fecha. Este módulo é transporte.
 *
 * Custo: o /baixar-xmls aceita 2 req/min → teto de 100 notas/minuto. Por isso
 * o preview usa `contar-xmls` (uma chamada devolve todos os tipos) antes de
 * gastar requisição de download.
 */
const { pool } = require('../../config/database');
const crypto = require('crypto');
const client = require('./sieg-client.service');
const config = require('./sieg-config.service');
const auth = require('./sieg-auth.service');
const siegAudit = require('./sieg-audit.service');
const revisaoXml = require('../importador-fiscal-v2/integracao/revisao-xml');
const faturamento = require('../financeiro/faturamento.service');
const empresasService = require('../../services/empresas.service');
const xmlFiscal = require('../../utils/xmlFiscalClassificar');
const { parseNfseXml } = require('../../utils/nfseXmlParse');

// NF-e, NFS-e, NFC-e, CF-e (SAT) — CT-e (2) fica fora do faturamento.
// Para CF-e, o `contar-xmls` já devolvia `CFe` e o preview somava esse
// número, mas o motor nunca baixava o tipo 5 — empresa com SAT não recebia nada.
// Custa zero quando não há CF-e: a contagem pula o tipo zerado.
const TIPOS_PADRAO = [1, 3, 4, 5];
const SENTIDOS_PADRAO = ['saida', 'entrada'];

/** TipoXml 3 = NFS-e na API SIEG. */
const TIPO_NFSE = 3;

/** Retries em 504/502/503/timeout — SIEG falha pontual. */
const RETRY_MAX = 3;
const RETRY_ESPERA_MS = 2500;

function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

function ehErroRetriavel(err) {
  const st = Number(err?.status) || 0;
  if (st === 502 || st === 503 || st === 504 || st === 408) return true;
  const msg = String(err?.message || err || '');
  return /HTTP\s*504|HTTP\s*502|HTTP\s*503|timeout|ETIMEDOUT|ECONNRESET|socket hang up|gateway/i.test(msg);
}

/**
 * Executa `fn(tentativa)` até `max` vezes se o erro for retriável.
 * `esperaMs: 0` nos testes — em produção usa backoff 2,5s × tentativa.
 */
async function executarComRetry(fn, {
  max = RETRY_MAX,
  esperaMs = RETRY_ESPERA_MS,
  onRetry = null,
} = {}) {
  let ultimo = null;
  for (let tentativa = 1; tentativa <= max; tentativa += 1) {
    try {
      return await fn(tentativa);
    } catch (err) {
      ultimo = err;
      if (ehErroRetriavel(err) && tentativa < max) {
        if (onRetry) await onRetry(err, tentativa);
        if (esperaMs > 0) await sleep(esperaMs * tentativa);
        continue;
      }
      throw err;
    }
  }
  throw ultimo;
}

function tipoIdDoRotulo(rotulo) {
  const alvo = String(rotulo || '').replace(/-/g, '').toUpperCase();
  for (const [id, nome] of Object.entries(client.TIPOS || {})) {
    if (String(nome).replace(/-/g, '').toUpperCase() === alvo) return Number(id);
  }
  if (/^[1-5]$/.test(String(rotulo))) return Number(rotulo);
  return null;
}

function parseJanelaStr(janela) {
  const m = String(janela || '').match(/^(\d{4}-\d{2}-\d{2})\.\.(\d{4}-\d{2}-\d{2})$/);
  if (!m) return null;
  return { inicio: m[1], fim: m[2] };
}

/**
 * Evento (cancelamento, CC-e, manifestação) — vem junto quando BaixarEventos:true
 * e NÃO conta como nota para a paginação. Medido: Take:5 devolveu 10 arquivos
 * (5 nfeProc + 5 procEventoNFe). Ver docs/modulos/sieg.md §9.
 */
function ehEvento(xml) {
  return /<(?:\w+:)?(?:procEventoNFe|procEventoCTe|evento)\b/i.test(String(xml).slice(0, 800));
}

/**
 * 🔴 UNIDADE DA PAGINAÇÃO — origem de uma falha histórica corrigida.
 *
 * A doc oficial da SIEG é explícita: `Take` é "quantidade de **arquivos** por
 * requisição (máximo 50 XMLs)" e `Skip` é "quantidade de **XMLs** que a
 * requisição irá pular". Quem manda no `Skip` é o ARQUIVO devolvido, não a nota
 * que o nosso importador aceita.
 *
 * O motor antigo avançava o `Skip` — e decidia parar — pelo número de notas
 * IMPORTÁVEIS da página. Bastava um arquivo ser filtrado (NFS-e municipal, XML
 * ilegível) para a página vir com 50 arquivos e menos de 50 notas, e o laço
 * concluía "acabou" no meio do Cofre.
 *
 * Medido (SEC · empresa 0185 · jul–ago/2026 · NFS-e): 242 arquivos / 142 notas.
 *   skip=0   → 50 arquivos · 50 aceitos
 *   skip=50  → 50 arquivos · 48 aceitos  ← motor antigo PARAVA AQUI
 *   skip=100 → 50 arquivos ·  0 aceitos
 *   skip=150 → 50 arquivos ·  2 aceitos
 *   skip=200 → 42 arquivos · 42 aceitos
 * Resultado: 44 notas do Cofre nunca chegaram ao banco.
 *
 * Única exceção medida: com `BaixarEventos: true` os eventos vêm ALÉM do
 * `Take` (Take:5 → 10 arquivos = 5 notas + 5 eventos). Nesse caso — e só nele —
 * a unidade é "arquivo que não é evento".
 */
function documentosDaPagina(arquivos, pediuEventos) {
  if (!pediuEventos) return arquivos.length;
  return arquivos.filter((a) => !(a.xml && ehEvento(a.xml))).length;
}

/**
 * NFS-e importável no ZIP.
 *
 * 🔴 CORREÇÃO — a versão anterior exigia `infNFSe` (layout NACIONAL) e
 * descartava o resto como "capa/DPS". O diagnóstico estava errado: medido em
 * 05/08/2026 (SEC · empresa 0105 e 0185), o que era descartado eram **NFS-e
 * MUNICIPAIS de verdade** — layout do provedor (ex.: `meumunicipio.online`),
 * raiz &lt;NFe&gt; com `InscricaoPrestador` / `ChaveNFe` / `ValorServicos`.
 * O Cofre guarda a MESMA nota nos dois layouts (mesma `ChaveAcesso`), então
 * nada se perdia por ali — mas o descarte quebrava a PAGINAÇÃO (ver
 * `documentosDaPagina`), e num município fora do padrão nacional a nota
 * municipal seria a única existente e sumiria em silêncio.
 *
 * `isNfseServicoXml` já reconhece nacional, ABRASF e municipal, e já exclui
 * NF-e mercadoria, CF-e SAT, evento e DPS pura — é o mesmo critério do upload
 * de pasta. Usar dois critérios diferentes para a mesma nota foi a raiz do bug.
 */
function ehNfseDocumento(xml) {
  return xmlFiscal.isNfseServicoXml(String(xml || ''));
}

/**
 * Chave de acesso de uma NFS-e, nos dois layouts — para não mandar a mesma nota
 * duas vezes ao importador quando o Cofre tem nacional + municipal.
 *   nacional:  <infNFSe Id="NFS{50 dígitos}">
 *   municipal: <ChaveAcesso>{50 dígitos}</ChaveAcesso>
 * Sem chave (ABRASF antigo) devolve null → não deduplica, o importador decide.
 */
function chaveNfseDoXml(xml) {
  const s = String(xml || '');
  return (s.match(/\bId\s*=\s*["']NFS(\d{40,60})["']/i) || [])[1]
    || (s.match(/<(?:\w+:)?ChaveAcesso[^>]*>\s*(\d{40,60})\s*</i) || [])[1]
    || null;
}

/**
 * O Cofre pode devolver a mesma NFS-e nos layouts nacional e municipal. Em
 * alguns municípios o nacional vem com valor zero e o municipal contém o
 * valor fiscal. Dentro de cada página, mantém a versão com valor positivo em
 * vez de depender da ordem instável do ZIP. Se as duas têm valor (ou ambas
 * zero), conserva a primeira e não arbitra divergência material.
 */
function selecionarRepresentacoesNfse(arquivos = []) {
  const saida = [];
  const indicePorChave = new Map();
  let descartadas = 0;
  for (const arquivo of arquivos) {
    const chave = arquivo?.xml ? chaveNfseDoXml(arquivo.xml) : null;
    if (!chave) {
      saida.push(arquivo);
      continue;
    }
    let valor = 0;
    try { valor = Math.abs(Number(parseNfseXml(arquivo.xml).valor_servico) || 0); } catch { /* detalhado no importador */ }
    if (!indicePorChave.has(chave)) {
      indicePorChave.set(chave, { indice: saida.length, valor });
      saida.push(arquivo);
      continue;
    }
    descartadas += 1;
    const atual = indicePorChave.get(chave);
    if (atual.valor <= 0 && valor > 0) {
      saida[atual.indice] = arquivo;
      indicePorChave.set(chave, { indice: atual.indice, valor });
    }
  }
  return { arquivos: saida, descartadas };
}

/**
 * Identidade estável do ARQUIVO fiscal devolvido pela SIEG.
 *
 * O `contar-xmls` conta arquivos, então NFS-e nacional e municipal da mesma
 * nota precisam continuar distintas. Já uma mesma NFC-e/NF-e repetida em duas
 * páginas precisa ter a mesma identidade para o gate perceber a sobreposição.
 * O hash é fallback para layouts sem chave formal.
 */
function identidadeArquivoSieg(tipo, xml) {
  const s = String(xml || '');
  if (!s) return null;

  if (Number(tipo) === TIPO_NFSE) {
    const chave = chaveNfseDoXml(s);
    if (chave) {
      const layout = /<(?:\w+:)?infNFSe\b/i.test(s) ? 'nacional' : 'municipal';
      return `nfse:${layout}:${chave}`;
    }
  } else if (Number(tipo) === 5) {
    const chave = (s.match(/<(?:\w+:)?chCFe[^>]*>\s*(\d{44})\s*</i) || [])[1]
      || (s.match(/\bId\s*=\s*["']CFe(\d{44})["']/i) || [])[1];
    if (chave) return `cfe:${chave}`;
  } else {
    const chave = (s.match(/<(?:\w+:)?chNFe[^>]*>\s*(\d{44})\s*</i) || [])[1]
      || (s.match(/\bId\s*=\s*["']NFe(\d{44})["']/i) || [])[1];
    if (chave) return `nfe:${chave}`;
  }

  return `sha256:${crypto.createHash('sha256').update(s).digest('hex')}`;
}

function coberturaArquivosSieg(esperados, baixados, identidades, semIdentidade = 0) {
  const unicos = (identidades?.size || 0) + Math.max(0, Number(semIdentidade) || 0);
  const repetidos = Math.max(0, (Number(baixados) || 0) - unicos);
  return {
    esperados: Math.max(0, Number(esperados) || 0),
    baixados: Math.max(0, Number(baixados) || 0),
    unicos,
    repetidos,
    ok: Number(esperados) <= 0 || unicos === Number(esperados),
  };
}

/**
 * 🔴 NUNCA pedir `BaixarEventos` no `baixar-xmls` — em NENHUM tipo.
 *
 * `BaixarEventos: true` **não** é "traz as notas E os eventos". Ele FILTRA o
 * resultado para as notas que **têm** evento vinculado, e devolve nota+evento
 * só desse subconjunto. As notas sem evento simplesmente somem.
 *
 * Medido em cenários controlados, sempre no mesmo CNPJ/período/`Take`, só mudando a flag:
 *
 * | Tipo | `false` | `true` |
 * |---|---|---|
 * | NFS-e · cenário com cancelamento | 5 notas | **1 nota** (a cancelada) + 1 evento |
 * | NFC-e · cenário sem eventos | 50 arquivos | **404** "Nenhum arquivo XML localizado" |
 * | **NF-e · cenário misto** | **26 notas** | **13 notas** + 15 eventos |
 *
 * São o mesmo fenômeno: o `404` da NFC-e é só o caso degenerado em que
 * NENHUMA nota tem evento, e o subconjunto fica vazio. A correção inicial tratou isso para
 * a NFS-e e concluiu que "NF-e e NFC-e mantêm" — **estava errado**: a NF-e
 * perdia metade das notas em toda importação com "trazer cancelamentos"
 * ligado, que é o padrão da tela.
 *
 * O cancelamento vem na **fase 2**, por tipo, em `baixarEAplicarCancelamentos`.
 * A flag `eventos` da tela passou a significar "rodar a fase 2", não
 * "mandar BaixarEventos".
 */
function devePedirEventos() {
  return false;
}

/** Códigos de cancelamento por TipoXml — usados só na fase 2. */
const TIPOS_EVENTO_CANCEL = {
  1: [110111, 110112],          // NF-e
  3: [101101, 105102, 105104],  // NFS-e (ADN nacional) — não é 110111
  4: [110111, 110112],          // NFC-e
};

/**
 * O importador só sabe aplicar evento de CANCELAMENTO (110111/110112). Os demais
 * — Ciência da Operação (210210), Confirmação (210200), Carta de Correção
 * (110110) etc. — ele recusa com "não é nota fiscal", e isso apareceria como
 * FALHA para o usuário. São ruído do `BaixarEventos: true`, não erro: filtramos
 * antes e contamos à parte.
 */
function eventoAproveitavel(xml) {
  try {
    const info = xmlFiscal.detectarProcEventoNfe(xml);
    return !!info && xmlFiscal.isEventoCancelamento(info);
  } catch {
    return false;
  }
}

/** Metadados do evento ignorado (pra aviso na tela). */
function detalheEventoIgnorado(xml, arquivo, { rotuloTipo, sentido } = {}) {
  let info = null;
  try { info = xmlFiscal.detectarProcEventoNfe(xml); } catch { /* ignore */ }
  return {
    arquivo: arquivo || null,
    tpEvento: info?.tpEvento || null,
    nome: xmlFiscal.nomeEventoNfe(info) || 'evento SEFAZ',
    chave: info?.chNFe || info?.chNFSe || info?.chave || null,
    tipoXml: rotuloTipo || null,
    sentido: sentido || null,
  };
}

/** Chave de throttle: o limite é por API Key, ou seja, por escritório/tenant. */
function limiteKey() {
  return process.env.DB_NAME || 'tenant';
}

/**
 * ⚠️ Não consultar `users` daqui: no multi-tenant os usuários moram no banco
 * CENTRAL, não no do escritório — um `EXISTS (SELECT 1 FROM users …)` neste pool
 * nunca casa e derruba tudo com "Empresa não encontrada". Usar o mesmo caminho
 * do resto do sistema, que já resolve permissão e descriptografia.
 */
async function assertEmpresa(userId, empresaId) {
  const empresa = await empresasService.buscarPorId(empresaId, userId);
  if (!empresa) { const e = new Error('Empresa não encontrada.'); e.status = 404; throw e; }
  if (!String(empresa.cnpj || '').replace(/\D/g, '')) {
    const e = new Error('Esta empresa está sem CNPJ no cadastro — o Cofre SIEG é consultado por CNPJ.');
    e.status = 412;
    throw e;
  }
  return empresa;
}

async function apiKeyOuErro() {
  const key = await config.getApiKey();
  if (!key) {
    const e = new Error('Cadastre a chave da API SIEG em Configurações › Integração SIEG.');
    e.status = 412;
    throw e;
  }
  return key;
}

/** Testa credenciais da plataforma + chave do escritório numa chamada barata. */
async function testarConexao() {
  if (!auth.configurado()) {
    const e = new Error('A plataforma não tem as credenciais SIEG configuradas (SIEG_CLIENT_ID / SIEG_SECRET_KEY).');
    e.status = 503;
    throw e;
  }
  const apiKey = await apiKeyOuErro();
  try {
    const hoje = new Date();
    const fim = hoje.toISOString().slice(0, 10);
    const ini = new Date(hoje.getTime() - 7 * 86400000).toISOString().slice(0, 10);
    // CNPJ de teste: usa a 1ª empresa do tenant só para o filtro obrigatório.
    const r = await pool.query('SELECT cnpj FROM empresas WHERE cnpj IS NOT NULL ORDER BY id LIMIT 1');
    const cnpj = r.rows[0]?.cnpj;
    if (!cnpj) { const e = new Error('Cadastre ao menos uma empresa antes de testar a conexão.'); e.status = 412; throw e; }

    await client.contar({ cnpj, sentido: 'saida', inicio: ini, fim, apiKey, limiteKey: limiteKey() });
    await config.registrarValidacao({ ok: true });
    return { ok: true, ...(await config.getStatus()) };
  } catch (err) {
    await config.registrarValidacao({ ok: false, erro: err.message });
    throw err;
  }
}

/**
 * Preview: quantos existem no Cofre × quantos já temos.
 * Uma chamada de `contar-xmls` por janela (devolve todos os tipos de uma vez).
 */
async function preview(userId, empresaId, { inicio, fim, sentidos = SENTIDOS_PADRAO }) {
  const empresa = await assertEmpresa(userId, empresaId);
  const apiKey = await apiKeyOuErro();
  const janelas = client.fatiarJanelas(inicio, fim);
  // Preview ("Só ver quantos") também entra na auditoria — jobId próprio.
  const jobId = `preview-${empresaId}-${Date.now()}`;
  const audit = siegAudit.criarSessao({
    empresaId, jobId, correlationId: jobId, userId,
  });
  await audit.passo('inicio', {
    pedido: { modo: 'preview', inicio, fim, sentidos, janelas: janelas.length },
    mensagem: empresa.razao_social || String(empresaId),
  });

  const totalCofre = { NFe: 0, NFCe: 0, CTe: 0, CFe: 0, NFSe: 0 };
  for (const j of janelas) {
    for (const sentido of sentidos) {
      const pedidoContar = {
        endpoint: 'contar-xmls',
        cnpj: empresa.cnpj,
        sentido,
        inicio: j.inicio,
        fim: j.fim,
      };
      try {
        const c = await client.contar({
          cnpj: empresa.cnpj, sentido, inicio: j.inicio, fim: j.fim, apiKey, limiteKey: limiteKey(),
        });
        Object.keys(totalCofre).forEach((k) => { totalCofre[k] += Number(c?.[k] || 0); });
        await audit.passo('contar', {
          sentido,
          pedido: pedidoContar,
          resposta: { ...c },
          ok: true,
        });
      } catch (err) {
        await audit.passo('contar', {
          sentido,
          pedido: pedidoContar,
          resposta: { erro: err.message },
          ok: false,
          mensagem: err.message,
        });
        throw err;
      }
    }
  }

  const jaTemos = await pool.query(
    `SELECT COUNT(*)::int AS n FROM empresa_faturamento_notas
      WHERE empresa_id = $1 AND data_emissao BETWEEN $2 AND $3`,
    [empresaId, inicio, fim],
  );

  const noCofre = totalCofre.NFe + totalCofre.NFCe + totalCofre.NFSe + totalCofre.CFe;
  const temos = jaTemos.rows[0]?.n || 0;
  const novas = Math.max(noCofre - temos, 0);
  const nSentidos = Math.max(1, (sentidos || []).length);
  const nTipos = TIPOS_PADRAO.length;
  const combos = Math.max(1, janelas.length) * nSentidos * nTipos;
  const chamadasContar = Math.max(1, janelas.length) * nSentidos;
  // Tipos com volume no total do período (aprox. — não por janela).
  const tiposComAlgo = TIPOS_PADRAO.filter((id) => qtdDoTipo(totalCofre, id) > 0).length;
  const tiposVaziosApprox = Math.max(0, nTipos - tiposComAlgo) * Math.max(1, janelas.length) * nSentidos;
  const extras = Math.max(0, Math.ceil(noCofre / 50) - Math.max(1, tiposComAlgo * nSentidos));
  const chamadasBaixarApprox = Math.max(0, combos - tiposVaziosApprox) + extras;
  const comparacao = compararCustoSieg({
    chamadasContar,
    chamadasBaixar: chamadasBaixarApprox,
    tiposPulados: tiposVaziosApprox,
  });

  const resultado = {
    jobId,
    periodo: { inicio, fim },
    janelas: janelas.length,
    porTipo: totalCofre,
    // ⚠️ `contar-xmls` conta ARQUIVOS, não notas. Onde o município já está no
    // padrão nacional, o Cofre guarda a MESMA NFS-e em dois layouts (nacional
    // + municipal) e ela conta 2 aqui. Medido: 242 documentos = 142 notas
    // (SEC · 0185 · jul–ago/2026). Por isso o número é apresentado como
    // "documentos" e o aviso abaixo aparece sempre que houver NFS-e.
    noCofre,
    nfseLayoutDuplo: Number(totalCofre.NFSe || 0) > 0,
    jaImportadas: temos,
    estimadasNovas: novas,
    estimadoChamadas: chamadasContar + chamadasBaixarApprox,
    estimadoSegundos: comparacao.novo.segundos,
    minutosEstimados: comparacao.novo.minutos,
    comparacao,
  };
  await audit.passo('preview', {
    pedido: { inicio, fim },
    resposta: {
      noCofre,
      porTipo: totalCofre,
      jaImportadas: temos,
      estimadasNovas: novas,
      estimadoChamadas: resultado.estimadoChamadas,
    },
    ok: true,
  });
  await audit.passo('fim', { resposta: { modo: 'preview' }, ok: true });
  return resultado;
}

/**
 * Importa de fato. Percorre janela × tipo × sentido, paginando por Skip.
 * `onProgresso` recebe {janela, tipo, sentido, pagina, baixados, salvos}.
 */
/** Badge de família fiscal no log (NFC-e/CF-e = comércio; NFS-e = serviço). */
function familiaDoTipo(tipoId, rotuloTipo) {
  const id = Number(tipoId);
  if (id === 4 || id === 5) return { k: 'comercio', label: 'Comércio' };
  if (id === 3) return { k: 'servico', label: 'Serviço' };
  if (id === 2) return { k: 'doc', label: 'CT-e' };
  if (id === 1) return { k: 'doc', label: 'NF-e' };
  const r = String(rotuloTipo || '');
  if (/nfc|cf-e|cfe/i.test(r)) return { k: 'comercio', label: 'Comércio' };
  if (/nfs/i.test(r)) return { k: 'servico', label: 'Serviço' };
  return null;
}

function badgesLog(sentido, tipoId, rotuloTipo) {
  const badges = [];
  if (sentido === 'entrada') badges.push({ k: 'tomada', label: 'Tomada' });
  else if (sentido === 'saida') badges.push({ k: 'emitida', label: 'Emitida' });
  const fam = familiaDoTipo(tipoId, rotuloTipo);
  if (fam) badges.push(fam);
  return badges;
}

/** Chave estável de uma combinação janela×sentido×tipo — 1 linha de log que atualiza. */
function chavePasso(sentido, tipoId, inicio, fim) {
  return `${sentido}|${tipoId}|${inicio}|${fim}`;
}

function rotuloTipoSieg(tipoId) {
  const id = Number(tipoId);
  if (id === 1) return 'NF-e';
  if (id === 2) return 'CT-e';
  if (id === 3) return 'NFS-e';
  if (id === 4) return 'NFC-e';
  if (id === 5) return 'CF-e';
  return 'Documento';
}

/** Intervalos oficiais (ms) — espelha sieg-http.js. */
const SEG_BAIXAR = 31;
const SEG_CONTAR = 13;

/**
 * Compara custo antigo (baixar tudo, inclusive vazio) × novo (contar + baixar só quem tem).
 * Usado no resumo da importação e no script de projeção.
 */
function compararCustoSieg({
  chamadasContar = 0,
  chamadasBaixar = 0,
  tiposPulados = 0,
}) {
  const baixarAntigo = chamadasBaixar + tiposPulados;
  const segAntigo = baixarAntigo * SEG_BAIXAR;
  const segNovo = chamadasContar * SEG_CONTAR + chamadasBaixar * SEG_BAIXAR;
  const economiaSeg = segAntigo - segNovo;
  return {
    antigo: {
      chamadasBaixar: baixarAntigo,
      segundos: segAntigo,
      minutos: segAntigo > 0 ? Math.max(1, Math.ceil(segAntigo / 60)) : 0,
    },
    novo: {
      chamadasContar,
      chamadasBaixar,
      tiposPulados,
      segundos: segNovo,
      minutos: segNovo > 0 ? Math.max(1, Math.ceil(segNovo / 60)) : 0,
    },
    economiaSegundos: economiaSeg,
    economiaMinutos: economiaSeg > 0 ? Math.floor(economiaSeg / 60) : Math.ceil(economiaSeg / 60),
    economiaPct: segAntigo > 0 ? Math.round((economiaSeg / segAntigo) * 100) : 0,
  };
}

/** Qtd no retorno de contar-xmls para um TipoXml numérico. */
function qtdDoTipo(contagem, tipoId) {
  const rotulo = client.TIPOS[tipoId];
  if (!rotulo || !contagem) return 0;
  return Number(contagem[rotulo] || 0);
}

function custoVazio() {
  return {
    chamadasContar: 0,
    chamadasBaixar: 0,
    tiposPulados: 0,
  };
}

function bucketValor() {
  return { qtd: 0, total: 0 };
}

function resumoValoresVazio() {
  return {
    receita: bucketValor(),
    comercio: bucketValor(),
    servico: bucketValor(),
    tomadas: bucketValor(),
    canceladas: bucketValor(),
    entrada: bucketValor(),
    foraFat: bucketValor(),
  };
}

function resumirTentativasSieg(tentativas) {
  return (tentativas || []).map((item) => {
    const corpo = item?.corpo || {};
    return {
      endpoint: item?.endpoint || null,
      numero: Number(item?.numero) || 1,
      status: item?.status ?? null,
      erro: item?.erro || null,
      tipoXml: corpo.TipoXml ?? null,
      tipoEvento: corpo.TipoEvento ?? null,
      sentido: corpo.CnpjEmit ? 'saida' : corpo.CnpjDest ? 'entrada' : null,
      skip: corpo.Skip ?? null,
    };
  });
}

/** Acumula totais das notas que ESTE bloco salvou (mesmo critério dos KPIs do Faturamento). */
function acumularValoresImport(acc, notas) {
  for (const n of notas || []) {
    const v = Math.round((Number(n.valorServico) || 0) * 100) / 100;
    const vRec = Math.round((Number(n.valorReceita != null ? n.valorReceita : n.valorServico) || 0) * 100) / 100;

    if (n.situacao === 'cancelada') {
      acc.canceladas.qtd += 1;
      acc.canceladas.total = Math.round((acc.canceladas.total + v) * 100) / 100;
      continue;
    }
    if (n.sentido === 'tomada') {
      acc.tomadas.qtd += 1;
      acc.tomadas.total = Math.round((acc.tomadas.total + v) * 100) / 100;
      continue;
    }
    if (n.apenasContabil) {
      if (n.tipoForaFat === 'entrada') {
        acc.entrada.qtd += 1;
        acc.entrada.total = Math.round((acc.entrada.total + v) * 100) / 100;
      } else {
        acc.foraFat.qtd += 1;
        acc.foraFat.total = Math.round((acc.foraFat.total + v) * 100) / 100;
      }
      continue;
    }
    const chave = n.familia === 'comercio' ? 'comercio' : 'servico';
    acc[chave].qtd += 1;
    acc[chave].total = Math.round((acc[chave].total + vRec) * 100) / 100;
    acc.receita.qtd += 1;
    acc.receita.total = Math.round((acc.receita.total + vRec) * 100) / 100;
  }
  return acc;
}

function consultasDeEventos(tipos, sentidos, eventos) {
  if (eventos === false) return [];
  const consultas = [];
  for (const tipo of tipos) {
    const codigos = TIPOS_EVENTO_CANCEL[Number(tipo)] || [];
    for (const sentido of sentidos) {
      for (const tipoEvento of codigos) consultas.push({ tipo: Number(tipo), tipoEvento, sentido });
    }
  }
  return consultas;
}

function mensagemErroV2(erro) {
  const codigo = String(erro?.code || erro?.message || 'ERRO_SIEG_V2');
  const mensagens = {
    IMPORTADOR_V2_RECEBIMENTO_INCOMPLETO: 'A coleta na SIEG não fechou; nenhuma nota foi gravada.',
    IMPORTADOR_V2_EXECUCAO_INCOMPLETA: 'O pacote foi bloqueado em um gate do V2; nenhuma nota foi gravada.',
    IMPORTADOR_V2_STAGING_BLOQUEADO: 'O staging V2 recusou o pacote; nenhuma nota foi gravada.',
    IMPORTADOR_V2_IMPORTACAO_ABORTADA: 'Importação interrompida pelo usuário.',
  };
  return mensagens[codigo] || codigo;
}

function endpointDaOcorrenciaSieg(ocorrencia) {
  if (ocorrencia?.etapa === 'contagem') return 'contar-xmls';
  if (ocorrencia?.codigo === 'SIEG_FALHA_REQUISICAO_EVENTOS'
      || String(ocorrencia?.codigo || '').includes('EVENTOS')) return 'baixar-eventos';
  return 'baixar-xmls';
}

function sentidoDaTentativaSieg(tentativa) {
  const corpo = tentativa?.corpo || {};
  return corpo.CnpjEmit ? 'saida' : corpo.CnpjDest ? 'entrada' : null;
}

function tentativasDaOcorrenciaSieg(ocorrencia, tentativas) {
  const endpoint = endpointDaOcorrenciaSieg(ocorrencia);
  return (tentativas || []).filter((tentativa) => {
    const corpo = tentativa?.corpo || {};
    if (tentativa?.endpoint !== endpoint) return false;
    if (ocorrencia?.sentido && sentidoDaTentativaSieg(tentativa) !== ocorrencia.sentido) return false;
    if (ocorrencia?.tipo != null && Number(corpo.TipoXml) !== Number(ocorrencia.tipo)) return false;
    if (ocorrencia?.tipoEvento != null && Number(corpo.TipoEvento) !== Number(ocorrencia.tipoEvento)) return false;
    if (ocorrencia?.skip != null && Number(corpo.Skip) !== Number(ocorrencia.skip)) return false;
    return true;
  });
}

function descreverOcorrenciasRecebimentoSieg(recebimento) {
  return (recebimento?.ocorrencias || []).map((ocorrencia) => {
    const tentativas = tentativasDaOcorrenciaSieg(ocorrencia, recebimento?.tentativas);
    const tecnico = String(ocorrencia?.erro || ocorrencia?.codigo || 'ERRO_SIEG');
    const status = Number((tecnico.match(/HTTP_(\d{3})/) || [])[1]) || null;
    const tipo = ocorrencia?.tipo != null ? rotuloTipoSieg(ocorrencia.tipo) : null;
    const sentido = ocorrencia?.sentido === 'entrada' ? 'recebida'
      : ocorrencia?.sentido === 'saida' ? 'emitida' : null;
    const etapa = ocorrencia?.etapa === 'contagem' ? 'contagem'
      : endpointDaOcorrenciaSieg(ocorrencia) === 'baixar-eventos' ? 'eventos' : 'download';
    const contexto = [etapa, tipo && sentido ? `${tipo} ${sentido}` : tipo || sentido,
      ocorrencia?.tipoEvento ? `evento ${ocorrencia.tipoEvento}` : null,
      ocorrencia?.skip != null ? `página a partir de ${ocorrencia.skip}` : null].filter(Boolean).join(' · ');
    const quantidade = tentativas.length || 1;
    const sufixoTentativas = `Após ${quantidade} tentativa${quantidade === 1 ? '' : 's'}.`;
    let causa;
    let acao = 'Tente novamente esta empresa. Se o erro se repetir, aguarde alguns minutos e reporte o código técnico.';
    if (status === 500) causa = 'O servidor da SIEG teve um erro interno (HTTP 500).';
    else if (status === 502) causa = 'A SIEG devolveu uma resposta inválida entre servidores (HTTP 502).';
    else if (status === 503) causa = 'O serviço da SIEG estava indisponível (HTTP 503).';
    else if (status === 504) causa = 'A SIEG demorou além do limite para responder (HTTP 504).';
    else if (status === 429) causa = 'A SIEG limitou temporariamente a quantidade de chamadas (HTTP 429).';
    else if (status === 408 || /timeout|ETIMEDOUT/i.test(tecnico)) causa = 'A comunicação com a SIEG excedeu o tempo de resposta.';
    else if (/ECONNRESET|socket hang up/i.test(tecnico)) causa = 'A conexão com a SIEG foi interrompida antes da resposta.';
    else if (ocorrencia?.codigo === 'SIEG_CONTAGEM_SUBJANELAS_DIVERGENTE') {
      causa = `A contagem da janela inteira (${Number(ocorrencia.esperadoOriginal) || 0}) não bateu com a soma das subjanelas (${Number(ocorrencia.esperadoSubjanelas) || 0}).`;
      acao = 'Não foi gravado nada. A fonte mudou durante a coleta; refaça esta empresa quando o Cofre estiver estável.';
    } else if (ocorrencia?.codigo === 'SIEG_CONTAGEM_DIVERGENTE') {
      causa = `A contagem do Cofre não fechou: ${Number(ocorrencia.esperado) || 0} esperado(s) e ${Number(ocorrencia.unicos) || 0} arquivo(s) único(s) recebido(s).`;
      acao = 'Não foi gravado nada. Refaça esta empresa; se persistir, use o código técnico para investigar a paginação.';
    } else if (String(ocorrencia?.codigo || '').includes('PAGINA_REPETIDA')) {
      causa = 'A SIEG repetiu uma página antes de entregar todo o conjunto de arquivos.';
      acao = 'Não foi gravado nada. Refaça esta empresa; se persistir, reporte a paginação à SIEG.';
    } else {
      causa = 'A comunicação com a SIEG não foi concluída.';
    }
    return {
      codigo: ocorrencia?.codigo || tecnico,
      erroTecnico: tecnico,
      erro: `${causa} ${sufixoTentativas} Etapa: ${contexto}. ${acao}`,
      status, tentativas: quantidade, etapa, tipo, sentido,
      tipoEvento: ocorrencia?.tipoEvento ?? null, skip: ocorrencia?.skip ?? null,
    };
  });
}

async function importar(userId, empresaId, {
  inicio, fim, tipos = TIPOS_PADRAO, sentidos = SENTIDOS_PADRAO, eventos = true,
  onProgresso = null, onEtapa = null, deveAbortar = null,
  jobId = null, transporte = null, onAuditoria = null,
} = {}) {
  const aviso = (txt, tipo, meta) => { try { onEtapa?.(txt, tipo, meta); } catch { /* observação */ } };
  const abortado = () => { try { return !!deveAbortar?.(); } catch { return false; } };
  const empresa = await assertEmpresa(userId, empresaId);
  const apiKey = await apiKeyOuErro();
  if (!auth.configurado()) {
    const falha = new Error('IMPORTADOR_V2_SIEG_CREDENCIAIS_AUSENTES');
    falha.status = 503;
    throw falha;
  }
  if (abortado()) {
    const falha = new Error('IMPORTADOR_V2_IMPORTACAO_ABORTADA');
    falha.status = 422;
    throw falha;
  }

  const { receberSieg, criarTransporteSieg, prepararDeRecebimento } = require('../importador-fiscal-v2');
  const { getTenantContext } = require('../../nucleo/tenant/tenant-context');
  const contexto = getTenantContext();
  const tenantId = String(contexto?.tenant?.slug || contexto?.tenant?.id || process.env.DEV_TENANT || 'tenant-local');
  const { clientId, secretKey } = auth.credenciais();
  const transporteEfetivo = transporte || criarTransporteSieg({ apiKey, clientId, secretKey });
  let baixadosAcumulados = 0;
  const observar = (ev) => {
    const sentidoTxt = ev.sentido === 'entrada' ? 'recebidas' : 'emitidas';
    const rotuloTipo = rotuloTipoSieg(ev.tipo);
    if (ev.nestaPagina) baixadosAcumulados += Number(ev.nestaPagina) || 0;
    const procurando = ev.estado !== 'ok';
    const base = {
      periodo: ev.inicio && ev.fim ? { inicio: ev.inicio, fim: ev.fim } : undefined,
      estado: procurando ? 'procurando' : 'ok',
      baixadosAcumulados,
    };
    if (ev.fase === 'contagem') {
      aviso(procurando ? 'Contando no Cofre.' : `${ev.totalContagem || 0} no Cofre.`, procurando ? 'info' : 'ok', {
        ...base,
        chave: `contagem|${ev.sentido}|${ev.inicio}|${ev.fim}`,
        badges: badgesLog(ev.sentido, null, null),
        rotulo: `Contagem (${sentidoTxt})`,
        resultado: procurando ? undefined : `${ev.totalContagem || 0} no Cofre`,
      });
      return;
    }
    if (ev.fase === 'eventos') {
      aviso(
        procurando
          ? `Evento ${ev.tipoEvento} · página ${ev.pagina || 1}`
          : `${ev.recebidos || 0} evento(s)`,
        procurando ? 'info' : 'ok',
        {
          ...base,
          chave: `${chavePasso(ev.sentido, ev.tipo, ev.inicio, ev.fim)}|${ev.tipoEvento}`,
          badges: badgesLog(ev.sentido, ev.tipo, rotuloTipo),
          rotulo: `Evento ${ev.tipoEvento} (${sentidoTxt})`,
          pagina: ev.pagina,
          nota: procurando ? `página ${ev.pagina || 1} · ${ev.recebidos || 0} evento(s)` : undefined,
          resultado: procurando ? undefined : `${ev.recebidos || 0} evento(s)`,
        },
      );
      return;
    }
    if (ev.fase === 'correcao_cobertura') {
      aviso(
        `Corrigindo cobertura ${rotuloTipo}: ${ev.recebidos || 0} de ${ev.esperado || 0} arquivo(s) único(s).`,
        'aviso',
        {
          ...base,
          chave: chavePasso(ev.sentido, ev.tipo, ev.inicio, ev.fim),
          badges: badgesLog(ev.sentido, ev.tipo, rotuloTipo),
          rotulo: `${rotuloTipo} (${sentidoTxt})`,
          nota: `varredura ${ev.pagina || 2} de cobertura`,
          resultado: `${ev.recebidos || 0}/${ev.esperado || 0} únicos · corrigindo`,
        },
      );
      return;
    }
    const recebidos = Number(ev.recebidos) || 0;
    aviso(
      procurando ? `${rotuloTipo} · página ${ev.pagina || 1}` : `${recebidos} arquivo(s)`,
      procurando ? 'info' : 'ok',
      {
        ...base,
        chave: chavePasso(ev.sentido, ev.tipo, ev.inicio, ev.fim),
        badges: badgesLog(ev.sentido, ev.tipo, rotuloTipo),
        rotulo: `${rotuloTipo} (${sentidoTxt})`,
        pagina: ev.pagina,
        nota: procurando
          ? `página ${ev.pagina || 1} · ${recebidos} arquivo(s)${ev.esperado ? ` de ${ev.esperado}` : ''}`
          : undefined,
        contagens: !procurando && recebidos > 0 ? {
          notas: recebidos, salvos: 0, duplicadas: 0, falhas: 0, ignorados: 0,
        } : undefined,
        resultado: !procurando && recebidos === 0 ? 'nada no Cofre' : undefined,
      },
    );
  };

  const recebimento = await receberSieg({
    tenantId, empresaId: String(empresa.id), cnpj: empresa.cnpj,
    inicio, fim, tipos, sentidos,
    consultasEventos: consultasDeEventos(tipos, sentidos, eventos),
    transporte: transporteEfetivo,
    observar, deveAbortar: abortado,
  });
  if (onAuditoria) await onAuditoria('recebimento', {
    resposta: {
      estado: recebimento.estado,
      totais: recebimento.totais,
      coberturas: recebimento.coberturas,
      ocorrencias: recebimento.ocorrencias,
      tentativas: resumirTentativasSieg(recebimento.tentativas),
    },
    ok: recebimento.estado === 'completo',
    mensagem: recebimento.estado === 'completo'
      ? 'Recebimento SIEG completo.'
      : 'Recebimento SIEG incompleto; nada foi gravado.',
  });
  const resumoBase = {
    periodo: { inicio, fim },
    baixados: (recebimento.coberturas || []).reduce((total, item) => total + (Number(item.unicos) || 0), 0),
    arquivosBrutos: recebimento.totais?.arquivosDocumentos ?? recebimento.totais?.arquivosBrutos ?? 0,
    salvos: 0, duplicadas: 0,
    falhas: recebimento.ocorrencias?.length || 0,
    eventos: recebimento.totais?.arquivosEventos || 0,
    eventosIgnorados: 0, eventosIgnoradosDetalhe: [],
    divergencias: recebimento.ocorrencias || [],
    porTipo: (recebimento.coberturas || []).reduce((acc, item) => {
      const rotulo = rotuloTipoSieg(item.tipo);
      acc[rotulo] = (acc[rotulo] || 0) + (Number(item.unicos) || 0);
      return acc;
    }, {}),
    valores: resumoValoresVazio(),
    erros: descreverOcorrenciasRecebimentoSieg(recebimento),
    custo: custoVazio(),
  };
  if (abortado() || recebimento.estado !== 'completo') {
    const falha = new Error(abortado() ? 'IMPORTADOR_V2_IMPORTACAO_ABORTADA' : 'IMPORTADOR_V2_RECEBIMENTO_INCOMPLETO');
    falha.code = falha.message;
    falha.etapaV2 = 'recebimento';
    falha.status = 422;
    falha.resumo = resumoBase;
    throw falha;
  }

  aviso('Conferindo o pacote antes de gravar.', 'info', { soEtapa: true });
  const nomesEtapa = {
    identificacao: 'Identificando os XMLs.',
    normalizacao: 'Normalizando os documentos.',
    identidades: 'Consolidando documentos repetidos e equivalentes.',
    estados: 'Aplicando eventos e estados fiscais.',
    projecao: 'Projetando o faturamento.',
    preparacao: 'Conferindo o pacote para gravação.',
  };
  const preparada = await prepararDeRecebimento({
    recebimento, empresa, origem: 'sieg',
    observar: async (evento) => {
      const mensagem = nomesEtapa[evento.etapa] || `Etapa V2: ${evento.etapa}.`;
      aviso(mensagem, evento.estado === 'bloqueada' ? 'erro' : 'info', {
        soEtapa: true, etapaV2: evento.etapa, estadoEtapaV2: evento.estado,
      });
      if (onAuditoria && evento.estado !== 'iniciada') {
        await onAuditoria(evento.etapa, {
          resposta: { estado: evento.estado, totais: evento.totais, bloqueios: evento.bloqueios },
          ok: evento.estado !== 'bloqueada', mensagem,
        });
      }
    },
  });
  if ((preparada.estado !== 'pronto' || preparada.completa === false)
      && revisaoXml.aceitaPendenciaPorDocumento(preparada)) {
    return gravarComPendenciasPorDocumento({
      userId, empresa, preparada, recebimento, resumoBase, inicio, fim, jobId, aviso, onAuditoria,
    });
  }
  if (preparada.estado !== 'pronto' || preparada.completa === false) {
    const falha = new Error('IMPORTADOR_V2_EXECUCAO_INCOMPLETA');
    falha.code = 'IMPORTADOR_V2_EXECUCAO_INCOMPLETA';
    falha.status = 422;
    falha.etapaV2 = 'preparacao';
    falha.bloqueios = preparada.detalhesBloqueios?.length
      ? preparada.detalhesBloqueios
      : (preparada.bloqueios || []);
    falha.resumo = {
      ...resumoBase,
      falhas: falha.bloqueios.length,
      erros: falha.bloqueios.map((bloqueio) => {
        if (typeof bloqueio === 'string') return { erro: bloqueio };
        const partes = [bloqueio?.codigo || String(bloqueio)];
        if (bloqueio?.detalhe) partes.push(bloqueio.detalhe);
        return { erro: partes.join(' · '), arquivo: bloqueio?.arquivo || undefined };
      }),
    };
    throw falha;
  }
  const totalPlanos = Array.isArray(preparada.planos) ? preparada.planos.length : 0;
  const totalDocumentosCanonicos = Number(preparada.identidades?.totais?.documentos) || totalPlanos;
  const representacoesConsolidadas = Math.max(0, totalDocumentosCanonicos - totalPlanos);
  aviso('Salvando as notas.', 'info', {
    soEtapa: true,
    salvamento: { total: totalPlanos, feitos: 0, salvos: 0, duplicadas: 0 },
  });
  const gravacao = await faturamento.promoverPreparacaoV2(userId, empresaId, empresa, {
    logOrigem: 'sieg',
    logRotulo: `SIEG · ${inicio} a ${fim}`,
    logSessaoId: jobId,
    itens: [],
    onPlano: (andamento) => aviso('Salvando as notas.', 'info', { soEtapa: true, salvamento: andamento }),
    onEtapa: async (evento) => {
      aviso(evento.mensagem, evento.ok === false ? 'erro' : 'info', {
        soEtapa: true, etapaV2: evento.etapa, estadoEtapaV2: evento.estado,
      });
      if (onAuditoria) await onAuditoria(evento.etapa, {
        resposta: evento.resposta || { estado: evento.estado },
        ok: evento.ok !== false,
        mensagem: evento.mensagem,
      });
    },
  }, preparada);
  const avisosFinais = [...(gravacao.avisos || []), ...await registrarSyncCoberturas(empresaId, recebimento)];
  const resumo = {
    ...resumoBase,
    salvos: gravacao.salvos || 0,
    duplicadas: gravacao.duplicadas || 0,
    falhas: gravacao.falhas || 0,
    erros: gravacao.erros || [],
    avisos: avisosFinais,
    representacoesConsolidadas,
    // Compatibilidade de leitura com sessões anteriores da tela SIEG.
    duplicadasLayout: representacoesConsolidadas,
    consolidacaoV2: {
      documentos: totalDocumentosCanonicos,
      identidades: totalPlanos,
      equivalentes: Number(preparada.identidades?.totais?.representacoesEquivalentes) || 0,
      complementares: Number(preparada.identidades?.totais?.representacoesComplementares) || 0,
      repeticoesBinarias: Number(preparada.identidades?.totais?.repeticoesBinarias) || 0,
    },
    divergencias: [],
    valores: acumularValoresImport(resumoValoresVazio(), gravacao.notasSalvas || []),
  };
  return resumo;
}

async function registrarSyncCoberturas(empresaId, recebimento) {
  const avisos = [];
  for (const cobertura of recebimento.coberturas || []) {
    if (!cobertura.janela) continue;
    const syncOk = await registrarSync(
      empresaId, cobertura.tipo, cobertura.sentido, cobertura.janela,
      cobertura.recebidosBrutos || 0, cobertura.unicos || 0,
    );
    if (!syncOk) avisos.push({
      codigo: 'SIEG_SYNC_NAO_REGISTRADO',
      detalhe: { tipo: cobertura.tipo, sentido: cobertura.sentido, janela: cobertura.janela },
    });
  }
  return avisos;
}

const MOTIVOS_PENDENCIA_SIEG = {
  REFERENCIA_SEM_DOCUMENTO_ALVO: 'aponta para uma nota que não está no pacote nem no faturamento da empresa (devolução ou substituição)',
  EVENTO_CANCELAMENTO_SEM_PROVA: 'tem um cancelamento sem homologação comprovada',
  CFOP_SEM_CLASSIFICACAO_SEGURA: 'tem CFOP sem classificação segura de receita',
  EVENTO_SEM_DOCUMENTO_ALVO: 'evento de cancelamento de uma nota que não está no pacote nem no faturamento da empresa',
};

function textoPendenciaSieg(codigo) {
  return MOTIVOS_PENDENCIA_SIEG[codigo] || codigo;
}

/**
 * Pacote SIEG completo, mas com pendência que tem dono (uma nota ou um
 * arquivo de evento). Em vez de travar tudo: a Revisão XML guarda o pacote,
 * as notas limpas gravam numa transação, as pendentes ficam abertas na revisão
 * e a competência delas fica parcial (PGDAS travado até resolver).
 */
async function gravarComPendenciasPorDocumento({
  userId, empresa, preparada, recebimento, resumoBase, inicio, fim, jobId, aviso, onAuditoria,
}) {
  const escopo = { empresaId: empresa.id, userId };
  const revisaoId = crypto.randomUUID();
  aviso('Separando as notas pendentes; as demais serão gravadas.', 'aviso', { soEtapa: true });
  await revisaoXml.criarRevisao(pool, escopo, revisaoId, preparada);
  const promotor = faturamento.criarPromotorRevisaoV2(userId, empresa, {
    logOrigem: 'sieg', logRotulo: `SIEG · ${inicio} a ${fim}`, logSessaoId: jobId,
  });
  aviso('Salvando as notas sem pendência.', 'info', { soEtapa: true });
  const { revisao } = await revisaoXml.gravarProntasDaRevisao(pool, escopo, revisaoId, promotor.promover);
  const avisoLog = await promotor.registrarLog({ origem: 'sieg', rotulo: `SIEG · ${inicio} a ${fim}`, correlationId: jobId });
  const gravacao = promotor.gravacao() || { salvos: 0, duplicadas: 0, notasSalvas: [] };
  const avisosFinais = await registrarSyncCoberturas(empresa.id, recebimento);
  if (avisoLog) avisosFinais.push({ codigo: 'SIEG_LOG_INCOMPLETO', detalhe: { motivo: avisoLog } });

  const notasPendentes = (revisao.notas || [])
    .filter((n) => !n.gravada && !n.descartada && (n.motivos || []).length)
    .map((n) => ({
      numero: n.numero || null, chave: n.chave || null, competencia: n.competencia || null,
      sentido: n.sentido || null, valorCentavos: n.valor || 0,
      motivos: n.motivos.map((m) => ({
        codigo: m.codigo, texto: textoPendenciaSieg(m.codigo), referencia: m.referencia || null,
      })),
    }));
  const errosPendentes = (revisao.ocorrencias?.erros || [])
    .filter((e) => !e.tiradoEm)
    .map((e) => ({
      codigo: e.codigo, texto: textoPendenciaSieg(e.codigo), chave: e.chave || null,
      arquivo: e.arquivo || null, noFaturamento: e.noFaturamento || null,
    }));
  const pendencia = {
    revisaoId,
    notas: notasPendentes,
    erros: errosPendentes,
    competenciasParciais: revisao.competenciasParciais || [],
    foraDaGravacao: (revisao.notas || []).filter((n) => !n.gravada && !n.descartada).length,
  };
  if (onAuditoria) await onAuditoria('pendencias', {
    resposta: {
      estado: 'gravado_com_pendencias', revisaoId,
      salvos: gravacao.salvos || 0, duplicadas: gravacao.duplicadas || 0,
      notasPendentes: notasPendentes.map((n) => ({ chave: n.chave, numero: n.numero, competencia: n.competencia, motivos: n.motivos.map((m) => m.codigo) })),
      erros: errosPendentes.map((e) => ({ codigo: e.codigo, chave: e.chave })),
      competenciasParciais: pendencia.competenciasParciais,
    },
    ok: true,
    mensagem: `${gravacao.salvos || 0} nota(s) gravada(s); ${notasPendentes.length} nota(s) e ${errosPendentes.length} evento(s) ficaram pendentes na revisão.`,
  });
  const totalPlanos = Array.isArray(preparada.planos) ? preparada.planos.length : 0;
  const totalDocumentosCanonicos = Number(preparada.identidades?.totais?.documentos) || totalPlanos;
  const representacoesConsolidadas = Math.max(0, totalDocumentosCanonicos - totalPlanos);
  return {
    ...resumoBase,
    salvos: gravacao.salvos || 0,
    duplicadas: gravacao.duplicadas || 0,
    falhas: 0,
    erros: gravacao.erros || [],
    avisos: avisosFinais,
    representacoesConsolidadas,
    duplicadasLayout: representacoesConsolidadas,
    divergencias: [],
    valores: acumularValoresImport(resumoValoresVazio(), gravacao.notasSalvas || []),
    pendencia,
  };
}

async function registrarSync(empresaId, tipo, sentido, janela, skip, total) {
  try {
    await pool.query(
      `INSERT INTO sieg_sync (empresa_id, xml_type, sentido, data_inicio, data_fim, ultimo_skip, total_baixado, ultima_sync, atualizado_em)
       VALUES ($1,$2,$3,$4,$5,$6,$7,NOW(),NOW())
       ON CONFLICT (empresa_id, xml_type, sentido, data_inicio, data_fim) DO UPDATE SET
         ultimo_skip = EXCLUDED.ultimo_skip,
         total_baixado = EXCLUDED.total_baixado,
         ultima_sync = NOW(), atualizado_em = NOW()`,
      [empresaId, tipo, sentido, janela.inicio, janela.fim, skip, total],
    );
    return true;
  } catch (err) {
    console.warn('[sieg] registro de sync falhou (ignorado):', err.message);
    return false;
  }
}

/* ─────────────────── Jobs: importação acompanhável ───────────────────────
 * A importação leva minutos (2 req/min). Um POST único deixaria o usuário no
 * escuro até o fim e sem como parar. Aqui a rota dispara um JOB e devolve o id
 * na hora; o front pergunta o progresso a cada 2 s e pode abortar.
 *
 * O registro é em memória: se o backend reiniciar durante o download, o job
 * some e nenhuma página isolada é promovida. A gravação só começa depois que
 * o corpus integral passa pelos gates da SIEG e do V2.
 */
const jobs = new Map();
const JOB_TTL_MS = 30 * 60 * 1000;

function limparJobsVelhos() {
  const agora = Date.now();
  for (const [id, j] of jobs) {
    if (j.concluidoEm && agora - j.concluidoEm > JOB_TTL_MS) jobs.delete(id);
  }
}

function iniciarImportacao(userId, empresaId, opts) {
  limparJobsVelhos();
  const jobId = `sieg-${empresaId}-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
  const inicio = opts?.inicio;
  const fim = opts?.fim;
  const tipos = Array.isArray(opts?.tipos) && opts.tipos.length ? opts.tipos : TIPOS_PADRAO;
  const sentidos = Array.isArray(opts?.sentidos) && opts.sentidos.length ? opts.sentidos : SENTIDOS_PADRAO;
  const janelas = client.fatiarJanelas(inicio, fim).length || 1;
  const combos = janelas * sentidos.length * tipos.length;
  // Estimativa inicial: contar (janela×sentido) + pior caso baixar todos os tipos.
  const estimadoContar = janelas * sentidos.length;
  const estimadoChamadas = estimadoContar + combos;
  const estimadoSegundos = estimadoContar * SEG_CONTAR + combos * SEG_BAIXAR;
  const job = {
    jobId,
    empresaId,
    userId,
    estado: 'rodando',
    etapa: 'Conectando na SIEG…',
    baixados: 0,
    salvos: 0,
    duplicadas: 0,
    falhas: 0,
    porTipo: {},
    eventos: 0,
    linhas: [],   // histórico legível para a tela
    erros: [],
    valores: resumoValoresVazio(),
    salvamento: null,
    estimadoChamadas,
    estimadoSegundos,
    estimadoModoAntigoSegundos: combos * SEG_BAIXAR,
    abortar: false,
    iniciadoEm: Date.now(),
    concluidoEm: null,
    resumo: null,
  };
  jobs.set(jobId, job);
  const audit = siegAudit.criarSessao({
    empresaId,
    jobId,
    correlationId: jobId,
    userId,
  });
  const auditarSeguro = async (passo, campos) => {
    try { await audit.passo(passo, campos); } catch { /* auditoria não derruba a importação */ }
  };
  void auditarSeguro('inicio', {
    pedido: {
      modo: 'importar-v2', inicio, fim, tipos, sentidos,
      eventos: opts?.eventos !== false,
    },
    mensagem: `Importação SIEG V2 · empresa ${empresaId}`,
  });

  /** Uma linha por combinação: se vier `meta.chave`, atualiza no lugar (não duplica). */
  const registrar = (texto, tipo = 'info', meta = null) => {
    const linha = { t: Date.now(), texto, tipo };
    if (meta?.badges?.length) linha.badges = meta.badges;
    if (meta?.chave) {
      linha.chave = meta.chave;
      linha.estado = meta.estado || 'info';
      if (meta.periodo) linha.periodo = meta.periodo;
      if (meta.rotulo) linha.rotulo = meta.rotulo;
      if (meta.resultado != null) linha.resultado = meta.resultado;
      if (meta.nota) linha.nota = meta.nota;
      if (meta.contagens) linha.contagens = meta.contagens;
      if (meta.pagina != null) linha.pagina = meta.pagina;
      const idx = job.linhas.findIndex((l) => l.chave === meta.chave);
      if (idx >= 0) {
        const ant = job.linhas[idx];
        // Acumula contagens entre blocos da mesma combinação.
        if (meta.contagens && ant.contagens && meta.estado === 'ok') {
          linha.contagens = {
            notas: (ant.contagens.notas || 0) + (meta.contagens.notas || 0),
            salvos: (ant.contagens.salvos || 0) + (meta.contagens.salvos || 0),
            duplicadas: (ant.contagens.duplicadas || 0) + (meta.contagens.duplicadas || 0),
            falhas: (ant.contagens.falhas || 0) + (meta.contagens.falhas || 0),
            ignorados: (ant.contagens.ignorados || 0) + (meta.contagens.ignorados || 0),
          };
        }
        if (linha.contagens && meta.estado === 'ok') {
          const c = linha.contagens;
          const partes = [`${c.notas} nota(s)`, `${c.salvos} salva(s)`];
          if (c.duplicadas) partes.push(`${c.duplicadas} já existia(m)`);
          if (c.falhas) partes.push(`${c.falhas} falha(s)`);
          if (c.ignorados) partes.push(`${c.ignorados} evento(s) ignorados`);
          linha.resultado = partes.join(', ');
        }
        job.linhas[idx] = {
          ...ant,
          ...linha,
          t: ant.t,
          nota: meta.nota || ant.nota,
        };
        return;
      }
    }
    job.linhas.push(linha);
    if (job.linhas.length > 300) job.linhas.splice(0, job.linhas.length - 300);
  };

  importar(userId, empresaId, {
    ...opts,
    jobId,
    deveAbortar: () => job.abortar,
    onEtapa: (texto, tipo, meta) => {
      if (texto) job.etapa = texto;
      if (meta?.etapaV2) job.etapaV2 = meta.etapaV2;
      if (meta?.estadoEtapaV2) job.estadoEtapaV2 = meta.estadoEtapaV2;
      if (meta?.baixadosAcumulados != null) job.baixados = meta.baixadosAcumulados;
      if (meta?.salvamento) {
        job.salvamento = meta.salvamento;
        job.salvos = meta.salvamento.salvos || 0;
        job.duplicadas = meta.salvamento.duplicadas || 0;
      }
      if (meta?.soEtapa) return;
      registrar(texto, tipo, meta);
    },
    onAuditoria: auditarSeguro,
    onProgresso: (p) => {
      job.baixados = p.baixados;
      job.salvos = p.salvos;
      job.duplicadas = p.duplicadas || 0;
      job.falhas = p.falhas || 0;
      if (p.valores) job.valores = p.valores;
      if (p.custo) {
        job.custo = p.custo;
        job.comparacao = p.custo.comparacao || compararCustoSieg(p.custo);
      }
      job.etapa = `${p.tipo} · ${p.janela} · bloco ${p.pagina}`;
      const [ini, fimJ] = String(p.janela || '').split('..');
      const badges = p.badges?.length
        ? p.badges
        : badgesLog(p.sentido, p.tipoId, p.tipo);
      const sentidoTxt = p.sentido === 'entrada' ? 'recebidas' : 'emitidas';
      const partes = [`${p.baixadosBloco} nota(s)`, `${p.salvosBloco} salva(s)`];
      if (p.duplicadasBloco) partes.push(`${p.duplicadasBloco} já existia(m)`);
      if (p.falhasBloco) partes.push(`${p.falhasBloco} falha(s)`);
      if (p.ignoradosBloco) partes.push(`${p.ignoradosBloco} evento(s) ignorados`);
      // Mesma NFS-e nos dois layouts do Cofre — não é duplicata do sistema.
      if (p.dupLayoutBloco) partes.push(`${p.dupLayoutBloco} em 2º layout`);
      registrar(
        `${p.tipo} ${p.janela} — bloco ${p.pagina}: ${partes.join(', ')}`,
        p.falhasBloco ? 'aviso' : 'ok',
        {
          chave: chavePasso(p.sentido, p.tipoId, ini, fimJ),
          badges,
          periodo: ini && fimJ ? { inicio: ini, fim: fimJ } : undefined,
          rotulo: `${p.tipo} (${sentidoTxt})`,
          estado: 'ok',
          pagina: p.pagina,
          contagens: {
            notas: p.baixadosBloco || 0,
            salvos: p.salvosBloco || 0,
            duplicadas: p.duplicadasBloco || 0,
            falhas: p.falhasBloco || 0,
            ignorados: p.ignoradosBloco || 0,
          },
          resultado: partes.join(', '),
        },
      );
    },
  })
    .then(async (resumo) => {
      job.resumo = resumo;
      job.baixados = resumo.baixados;
      job.salvos = resumo.salvos;
      job.duplicadas = resumo.duplicadas;
      job.falhas = resumo.falhas;
      job.porTipo = resumo.porTipo;
      job.valores = resumo.valores || resumoValoresVazio();
      job.eventos = resumo.eventos;
      job.eventosIgnorados = resumo.eventosIgnorados;
      job.eventosIgnoradosDetalhe = resumo.eventosIgnoradosDetalhe || [];
      job.duplicadasLayout = resumo.duplicadasLayout || 0;
      job.divergencias = resumo.divergencias || [];
      job.erros = resumo.erros;
      job.custo = resumo.custo;
      job.comparacao = resumo.comparacao;
      if (resumo.comparacao?.novo) {
        job.estimadoSegundos = resumo.comparacao.novo.segundos;
        job.estimadoChamadas = (resumo.comparacao.novo.chamadasContar || 0)
          + (resumo.comparacao.novo.chamadasBaixar || 0);
      }
      job.estado = 'concluido';
      job.pendencia = resumo.pendencia || null;
      const qtdPendente = (job.pendencia?.notas?.length || 0) + (job.pendencia?.erros?.length || 0);
      job.etapa = qtdPendente
        ? `Importação concluída com ${qtdPendente} pendência${qtdPendente === 1 ? '' : 's'} na revisão.`
        : 'Importação concluída.';
      job.salvamento = job.salvamento
        ? { ...job.salvamento, feitos: job.salvamento.total, salvos: resumo.salvos, duplicadas: resumo.duplicadas }
        : null;
      registrar(job.etapa, qtdPendente ? 'aviso' : 'ok');
      await auditarSeguro('fim', {
        resposta: {
          motor: 'v2', baixados: resumo.baixados || 0,
          salvos: resumo.salvos || 0, duplicadas: resumo.duplicadas || 0,
          falhas: resumo.falhas || 0, eventos: resumo.eventos || 0,
          eventosIgnorados: resumo.eventosIgnorados || 0,
          representacoesConsolidadas: resumo.representacoesConsolidadas || 0,
          avisos: resumo.avisos || [],
        },
        ok: true,
        mensagem: job.etapa,
      });
    })
    .catch(async (err) => {
      const abortou = job.abortar || err?.message === 'IMPORTADOR_V2_IMPORTACAO_ABORTADA';
      if (abortou) {
        job.estado = 'abortado';
        job.etapa = 'Importação interrompida.';
        job.salvamento = null;
        registrar(job.etapa, 'aviso');
        await auditarSeguro('erro', {
          resposta: { motor: 'v2', codigo: 'IMPORTADOR_V2_IMPORTACAO_ABORTADA' },
          ok: false,
          mensagem: job.etapa,
        });
        return;
      }
      job.estado = 'erro';
      job.etapaV2 = err.etapaV2 || job.etapaV2 || 'orquestracao';
      job.estadoEtapaV2 = 'falhou';
      job.codigoErro = err.code || err.message || 'ERRO_SIEG_V2';
      job.etapa = mensagemErroV2(err);
      job.salvamento = null;
      if (err.resumo) {
        job.resumo = err.resumo;
        job.divergencias = err.resumo.divergencias || [];
        job.baixados = err.resumo.baixados || 0;
        job.salvos = 0;
        job.falhas = err.resumo.falhas || 0;
      }
      const errosResumo = Array.isArray(err.resumo?.erros) ? err.resumo.erros : [];
      job.erros = errosResumo.map((item) => ({
        ...item,
        erro: item?.erro || item?.codigo || String(item),
      }));
      job.erros.push({ erro: job.etapa, codigo: job.codigoErro, etapaV2: job.etapaV2 });
      job.bloqueios = Array.isArray(err.bloqueios) ? err.bloqueios : [];
      for (const bloqueio of job.bloqueios) {
        job.erros.push({ erro: typeof bloqueio === 'string' ? bloqueio : bloqueio?.codigo || String(bloqueio) });
      }
      const primeiroDetalhe = job.erros.find((item) => item?.codigo || item?.arquivo || item?.erro !== job.etapa);
      const textoDetalhe = primeiroDetalhe?.erro || primeiroDetalhe?.codigo || null;
      registrar(
        primeiroDetalhe
          ? `${job.etapa} ${textoDetalhe}${primeiroDetalhe.arquivo ? ` · ${primeiroDetalhe.arquivo}` : ''}`
          : job.etapa,
        'erro',
        {
          chave: '__erro_v2', estado: 'erro', rotulo: `Falha em ${job.etapaV2}`,
          resultado: textoDetalhe || job.etapa, nota: `código: ${primeiroDetalhe?.codigo || job.codigoErro}`,
        },
      );
      await auditarSeguro('erro', {
        resposta: {
          motor: 'v2',
          codigo: err.code || err.message || 'ERRO_SIEG_V2',
          etapaV2: job.etapaV2,
          baixados: job.baixados || 0,
          falhas: job.falhas || job.bloqueios.length || 1,
          erros: job.erros.slice(0, 20),
          bloqueios: job.bloqueios.map((bloqueio) => (typeof bloqueio === 'string'
            ? { codigo: bloqueio }
            : {
              codigo: bloqueio?.codigo || 'BLOQUEIO_V2',
              arquivo: bloqueio?.arquivo || null,
              detalhe: bloqueio?.detalhe || null,
            })),
        },
        ok: false,
        mensagem: job.etapa,
      });
      if (job.resumo && typeof job.resumo === 'object') {
        job.resumo = {
          ...job.resumo,
          motorImportacao: 'v2',
          etapaV2: job.etapaV2,
          codigoErro: job.codigoErro,
          mensagemErro: job.etapa,
          erros: job.erros,
        };
      }
    })
    .finally(() => { job.concluidoEm = Date.now(); });

  return { jobId };
}

function obterProgresso(jobId, { empresaId = null, userId = null } = {}) {
  const job = jobs.get(jobId);
  if (!job) { const e = new Error('Importação não encontrada (o servidor pode ter reiniciado).'); e.status = 404; throw e; }
  if ((empresaId != null && String(job.empresaId) !== String(empresaId))
      || (userId != null && String(job.userId) !== String(userId))) {
    const e = new Error('Importação não encontrada para esta empresa.'); e.status = 404; throw e;
  }
  const { abortar, userId: _userId, ...publico } = job;
  return publico;
}

function abortarJob(jobId, { empresaId = null, userId = null } = {}) {
  const job = jobs.get(jobId);
  if (!job) { const e = new Error('Importação não encontrada.'); e.status = 404; throw e; }
  if ((empresaId != null && String(job.empresaId) !== String(empresaId))
      || (userId != null && String(job.userId) !== String(userId))) {
    const e = new Error('Importação não encontrada para esta empresa.'); e.status = 404; throw e;
  }
  if (job.estado !== 'rodando') return { ok: true, estado: job.estado };
  if (!job.abortar) {
    // A parada aparece no log na hora, antes de o bloco atual terminar.
    job.linhas.push({ t: Date.now(), texto: 'Parada solicitada. Terminando a página atual para interromper.', tipo: 'aviso' });
  }
  job.abortar = true;
  job.etapa = 'Interrompendo após o bloco atual…';
  return { ok: true, estado: 'parando' };
}

module.exports = {
  testarConexao, preview, importar, TIPOS_PADRAO,
  iniciarImportacao, obterProgresso, abortarJob,
  compararCustoSieg, SEG_BAIXAR, SEG_CONTAR,
  devePedirEventos, ehNfseDocumento, chaveNfseDoXml, documentosDaPagina,
  identidadeArquivoSieg, coberturaArquivosSieg, selecionarRepresentacoesNfse,
  TIPO_NFSE, TIPOS_EVENTO_CANCEL,
  ehErroRetriavel, executarComRetry, RETRY_MAX,
  mensagemErroV2, descreverOcorrenciasRecebimentoSieg,
  listarAuditoria: siegAudit.listar,
};
