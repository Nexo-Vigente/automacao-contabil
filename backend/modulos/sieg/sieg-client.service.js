/**
 * Cliente da API SIEG: contar, baixar e descompactar.
 *
 * ⚠️ O que a doc oficial da SIEG diz e a API NÃO faz (medido 04/08/2026,
 *    docs/modulos/sieg.md §2):
 *    - paginação NÃO é `Toma`/`Pular` e sim `Take`/`Skip`. Campo ignorado não
 *      limita nada: com `Toma` a API devolveu o intervalo INTEIRO (2.250 XMLs,
 *      11 MB, 119 s numa requisição só).
 *    - o retorno NÃO é base64: é ZIP BINÁRIO (`PK…`) com xml_1.xml … xml_N.xml.
 *    - `/baixar-xmls` aceita no máximo 2 MESES entre as datas (o suporte da SIEG
 *      afirmou que aceitava qualquer período — não aceita).
 *    - `404 "Nenhum arquivo XML localizado"` é VAZIO, não erro.
 *    - `contar-xmls` ignora o TipoXml e devolve a contagem de todos os tipos.
 */
const { postSieg, mensagemErro } = require('./sieg-http');
const auth = require('./sieg-auth.service');

const TAKE_MAX = 50;
/** Limite do /baixar-xmls. O /contar-xmls aceita 3 — usamos 2 nos dois, por segurança. */
const JANELA_MESES = 2;

const TIPOS = { 1: 'NFe', 2: 'CTe', 3: 'NFSe', 4: 'NFCe', 5: 'CFe' };

const iso = (d) => d.toISOString().slice(0, 10);

/**
 * Fatia [inicio, fim] em janelas de no máximo 2 meses.
 * Devolve [{ inicio, fim }] com datas ISO (AAAA-MM-DD).
 */
function fatiarJanelas(inicio, fim, meses = JANELA_MESES) {
  const ini = new Date(`${inicio}T00:00:00Z`);
  const end = new Date(`${fim}T00:00:00Z`);
  if (Number.isNaN(ini.getTime()) || Number.isNaN(end.getTime()) || ini > end) {
    const e = new Error('Período inválido.'); e.status = 400; throw e;
  }
  const janelas = [];
  let cursor = ini;
  while (cursor <= end) {
    // ⚠️ `setUTCMonth` TRANSBORDA quando o dia não existe no mês de destino:
    // 31/12 + 2 meses vira 03/03 (não 28/02), e a janela passava de 2 meses —
    // a SIEG recusa com 400 e a janela inteira se perdia. Quando o dia muda,
    // recua para o último dia do mês pretendido.
    const proximo = new Date(cursor);
    const diaOriginal = proximo.getUTCDate();
    proximo.setUTCMonth(proximo.getUTCMonth() + meses);
    if (proximo.getUTCDate() !== diaOriginal) proximo.setUTCDate(0);
    proximo.setUTCDate(proximo.getUTCDate() - 1); // fim inclusivo, < 2 meses cheios
    const fimJanela = proximo > end ? end : proximo;
    janelas.push({ inicio: iso(cursor), fim: iso(fimJanela) });
    cursor = new Date(fimJanela);
    cursor.setUTCDate(cursor.getUTCDate() + 1);
  }
  return janelas;
}

/** Filtro de CNPJ. NUNCA varrer o Cofre sem isto (ver sieg.md §5.0). */
function filtroCnpj(cnpj, sentido) {
  const doc = String(cnpj || '').replace(/\D/g, '');
  if (!doc) { const e = new Error('CNPJ da empresa é obrigatório.'); e.status = 400; throw e; }
  return sentido === 'entrada' ? { CnpjDest: doc } : { CnpjEmit: doc };
}

/**
 * Contagem por tipo no Cofre. Uma chamada devolve TODOS os tipos.
 * @returns {{NFe,NFCe,CTe,CFe,NFSe}} ou null quando vazio
 */
async function contar({ cnpj, sentido = 'saida', inicio, fim, apiKey, limiteKey }) {
  const jwt = await auth.getToken();
  const body = {
    ...filtroCnpj(cnpj, sentido),
    DataEmissaoInicio: inicio,
    DataEmissaoFim: fim,
  };
  const { status, buffer } = await postSieg('contar-xmls', body, { jwt, apiKey, limiteKey });
  if (status === 404) return { NFe: 0, NFCe: 0, CTe: 0, CFe: 0, NFSe: 0 };
  if (status !== 200) {
    const e = new Error(mensagemErro(buffer, status)); e.status = status; throw e;
  }
  const j = JSON.parse(buffer.toString('utf8'));
  return j?.Data || { NFe: 0, NFCe: 0, CTe: 0, CFe: 0, NFSe: 0 };
}

/** ZIP binário → [{ nome, xml }]. */
function extrairZip(buffer) {
  // Leitor de ZIP (deflate/stored) sem dependência nova — os arquivos são pequenos.
  const zlib = require('zlib');
  const arquivos = [];
  if (!buffer || buffer.length < 22) {
    const e = new Error('A SIEG devolveu um ZIP ilegível.'); e.status = 502; throw e;
  }
  // End of Central Directory
  let eocd = -1;
  for (let i = buffer.length - 22; i >= 0 && i > buffer.length - 66000; i -= 1) {
    if (buffer.readUInt32LE(i) === 0x06054b50) { eocd = i; break; }
  }
  if (eocd < 0) { const e = new Error('A SIEG devolveu um ZIP ilegível.'); e.status = 502; throw e; }

  const total = buffer.readUInt16LE(eocd + 10);
  let ptr = buffer.readUInt32LE(eocd + 16);

  for (let n = 0; n < total; n += 1) {
    if (buffer.readUInt32LE(ptr) !== 0x02014b50) break;
    const metodo = buffer.readUInt16LE(ptr + 10);
    const tamComp = buffer.readUInt32LE(ptr + 20);
    const nomeLen = buffer.readUInt16LE(ptr + 28);
    const extraLen = buffer.readUInt16LE(ptr + 30);
    const comentLen = buffer.readUInt16LE(ptr + 32);
    const offsetLocal = buffer.readUInt32LE(ptr + 42);
    const nome = buffer.toString('utf8', ptr + 46, ptr + 46 + nomeLen);
    ptr += 46 + nomeLen + extraLen + comentLen;

    // Cabeçalho local: os tamanhos de nome/extra podem diferir do central.
    const lNomeLen = buffer.readUInt16LE(offsetLocal + 26);
    const lExtraLen = buffer.readUInt16LE(offsetLocal + 28);
    const inicioDados = offsetLocal + 30 + lNomeLen + lExtraLen;
    const dados = buffer.subarray(inicioDados, inicioDados + tamComp);

    try {
      const conteudo = metodo === 0 ? dados : zlib.inflateRawSync(dados);
      arquivos.push({ nome, xml: conteudo.toString('utf8') });
    } catch (err) {
      arquivos.push({ nome, xml: null, erro: `Arquivo corrompido no ZIP: ${err.message}` });
    }
  }
  return arquivos;
}

/**
 * Uma página de XMLs. Devolve { arquivos, vazio }.
 * ⚠️ `Take`/`Skip` — nunca `Toma`/`Pular`.
 */
function montarBodyBaixar({ tipo, cnpj, sentido = 'saida', inicio, fim, take = TAKE_MAX, skip = 0, eventos = false }) {
  const body = {
    TipoXml: Number(tipo),
    Take: Math.min(Number(take) || TAKE_MAX, TAKE_MAX),
    Skip: Number(skip) || 0,
    ...filtroCnpj(cnpj, sentido),
    DataEmissaoInicio: inicio,
    DataEmissaoFim: fim,
  };
  // Orientação do suporte SIEG em 29/09/2026: no download normal, o campo
  // deve ser completamente omitido. Enviar `false` não equivale à ausência.
  if (eventos) body.BaixarEventos = true;
  return body;
}

async function baixarPagina({
  tipo, cnpj, sentido = 'saida', inicio, fim, take = TAKE_MAX, skip = 0,
  eventos = false, apiKey, limiteKey,
}) {
  const jwt = await auth.getToken();
  const body = montarBodyBaixar({ tipo, cnpj, sentido, inicio, fim, take, skip, eventos });

  let { status, buffer } = await postSieg('baixar-xmls', body, { jwt, apiKey, limiteKey });

  if (status === 401) {
    // Token pode ter virado no meio de uma varredura longa: uma nova tentativa.
    // ⚠️ Refazer AQUI, antes do tratamento de 404/ZIP — senão o retry pulava o
    // fallback "404 com eventos" abaixo e devolvia "vazio" com notas no Cofre.
    auth.invalidar();
    const jwt2 = await auth.getToken({ forcar: true });
    const r2 = await postSieg('baixar-xmls', body, { jwt: jwt2, apiKey, limiteKey });
    status = r2.status;
    buffer = r2.buffer;
  }

  // 404 = não há documento nesse filtro. É ausência, não falha.
  //
  // ⚠️ ARMADILHA MEDIDA (04/08/2026): com `BaixarEventos: true` a API devolve
  // 404 para tipos sem evento vinculado — mesmo havendo NOTAS no período.
  // Provado com NFC-e: eventos=false → 50 arquivos · eventos=true → 404.
  // Confiar no 404 aqui zeraria justamente o tipo de maior volume. Por isso,
  // antes de aceitar "vazio", refazemos a chamada sem eventos.
  //
  // 🔴 ARMADILHA 2 (05/08/2026 — NFS-e): com eventos=true a API NÃO dá 404 —
  // devolve um subconjunto (só notas que têm evento, ex. a cancelada) e omite
  // as demais. O retry por 404 NÃO cobre. O importador NUNCA pede eventos em
  // TipoXml 3 (ver devePedirEventos em sieg-import.service.js).
  if (status === 404) {
    if (!eventos) return { arquivos: [], vazio: true };
    const bodySemEventos = { ...body };
    delete bodySemEventos.BaixarEventos;
    const semEventos = await postSieg('baixar-xmls', bodySemEventos, { jwt, apiKey, limiteKey });
    if (semEventos.status === 404) return { arquivos: [], vazio: true };
    if (semEventos.status !== 200 || semEventos.buffer.subarray(0, 2).toString() !== 'PK') {
      const e = new Error(mensagemErro(semEventos.buffer, semEventos.status));
      e.status = semEventos.status;
      throw e;
    }
    return { arquivos: extrairZip(semEventos.buffer), vazio: false, semEventos: true };
  }

  if (status !== 200) {
    const e = new Error(mensagemErro(buffer, status)); e.status = status; throw e;
  }
  if (buffer.subarray(0, 2).toString() !== 'PK') {
    const e = new Error(mensagemErro(buffer, status)); e.status = 502; throw e;
  }
  return { arquivos: extrairZip(buffer), vazio: false };
}

/**
 * Eventos do Cofre (cancelamento NFS-e etc.) — endpoint separado `baixar-eventos`.
 * Doc SIEG: retorno em Base64 (não ZIP como baixar-xmls). Códigos NFS-e:
 * 101101 · 105102 · 105104.
 *
 * @returns {{ arquivos: { nome, xml }[], vazio: boolean }}
 */
async function baixarEventos({
  tipo = 3, tipoEvento, cnpj, sentido = 'saida', inicio, fim,
  take = TAKE_MAX, skip = 0, apiKey, limiteKey,
}) {
  const jwt = await auth.getToken();
  const body = {
    TipoXml: Number(tipo),
    Take: Math.min(Number(take) || TAKE_MAX, TAKE_MAX),
    Skip: Number(skip) || 0,
    ...filtroCnpj(cnpj, sentido),
    // Datas do evento (Swagger). Espelha o período pedido.
    DataInicioEvento: inicio,
    DataFimEvento: fim,
    DataEmissaoInicio: inicio,
    DataEmissaoFim: fim,
  };
  if (tipoEvento != null && tipoEvento !== '' && tipoEvento !== 0) {
    body.TipoEvento = Number(tipoEvento) || tipoEvento;
  }

  const { status, buffer } = await postSieg('baixar-eventos', body, { jwt, apiKey, limiteKey });
  if (status === 404) return { arquivos: [], vazio: true };
  if (status !== 200) {
    const e = new Error(mensagemErro(buffer, status));
    e.status = status;
    throw e;
  }

  // ZIP binário (mesmo padrão do baixar-xmls)?
  if (buffer.length >= 2 && buffer.subarray(0, 2).toString() === 'PK') {
    return { arquivos: extrairZip(buffer), vazio: false };
  }

  const texto = buffer.toString('utf8').trim();
  const arquivos = [];
  const pushB64 = (b64, i) => {
    try {
      const xml = Buffer.from(String(b64).replace(/\s/g, ''), 'base64').toString('utf8');
      if (xml && xml.includes('<')) arquivos.push({ nome: `evento_${i + 1}.xml`, xml });
    } catch { /* ignore */ }
  };

  try {
    const j = JSON.parse(texto);
    const data = j?.Data ?? j?.data ?? j;
    if (typeof data === 'string' && data.length > 20) {
      // Um blob base64 ou vários separados por vírgula (doc antiga)
      const partes = data.includes(',') && !data.startsWith('PD') // PD = <?xml em b64 costuma começar assim
        ? data.split(',').map((s) => s.trim()).filter(Boolean)
        : [data];
      // Heurística: se parece XML base64 único
      if (partes.length === 1) pushB64(partes[0], 0);
      else partes.forEach((p, i) => pushB64(p, i));
    } else if (Array.isArray(data)) {
      data.forEach((item, i) => {
        if (typeof item === 'string') {
          if (item.trim().startsWith('<')) arquivos.push({ nome: `evento_${i + 1}.xml`, xml: item });
          else pushB64(item, i);
        } else if (item && typeof item === 'object') {
          const raw = item.Xml || item.xml || item.Base64 || item.base64 || item.Conteudo;
          if (typeof raw === 'string') {
            if (raw.trim().startsWith('<')) arquivos.push({ nome: `evento_${i + 1}.xml`, xml: raw });
            else pushB64(raw, i);
          }
        }
      });
    } else if (data && typeof data === 'object') {
      const raw = data.Xml || data.xml || data.Base64 || data.Eventos;
      if (typeof raw === 'string') pushB64(raw, 0);
      else if (Array.isArray(raw)) raw.forEach((p, i) => pushB64(p, i));
    }
  } catch {
    if (texto.startsWith('<')) arquivos.push({ nome: 'evento_1.xml', xml: texto });
  }

  return { arquivos, vazio: arquivos.length === 0 };
}

module.exports = {
  contar, baixarPagina, baixarEventos, fatiarJanelas, extrairZip, montarBodyBaixar,
  TAKE_MAX, JANELA_MESES, TIPOS,
};
