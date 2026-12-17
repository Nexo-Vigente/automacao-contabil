'use client';

/**
 * Bufferiza eventos SSE e libera na UI com ritmo calmo (typewriter + pausas entre passos).
 */

import { criarPassoErro } from './consultor-erro';

export const DELAY_INICIAL_MS = 650;
export const PAUSA_ENTRE_PASSOS_MS = 320;
export const MIN_FERRAMENTA_MS = 580;
export const TICK_MS = 45;
const CHARS_NARRACAO = 2;
const CHARS_RESPOSTA = 2;
const APLICAR_MIN_MS = 55;

function clonarPassos(arr) {
  return (arr || []).map((p) => {
    const c = { ...p };
    if (p.input) c.input = { ...p.input };
    return c;
  });
}

function ultimoTexto(arr) {
  const p = arr[arr.length - 1];
  return p && p.tipo === 'texto' ? p : null;
}

function ultimoIndiceTexto(arr) {
  for (let i = arr.length - 1; i >= 0; i -= 1) {
    if (arr[i].tipo === 'texto') return i;
  }
  return -1;
}

/**
 * @param {{ aplicar: (passos: object[]) => void, finalizar: (payload: object) => void }} opts
 */
export function criarStreamPlayback({ aplicar, finalizar }) {
  const buf = [];
  let ui = [];
  let tickId = null;
  let destruido = false;

  let primeiroEvento = 0;
  let playbackAtivo = false;
  let streamEncerrado = false;
  let metaFim = null;
  let finalizado = false;

  let passoIdx = 0;
  let fase = 'aguardar';
  let textoChars = 0;
  let ferrDesde = 0;
  let pausaAte = 0;
  let ultimoAplicar = 0;

  function sincronizar(forcar = false) {
    if (destruido) return;
    const agora = Date.now();
    if (!forcar && agora - ultimoAplicar < APLICAR_MIN_MS) return;
    ultimoAplicar = agora;
    aplicar(clonarPassos(ui));
  }

  function iniciarTick() {
    if (tickId != null || destruido) return;
    tickId = setInterval(tick, TICK_MS);
  }

  function pararTick() {
    if (tickId != null) {
      clearInterval(tickId);
      tickId = null;
    }
  }

  function garantirUi(idx) {
    while (ui.length <= idx && ui.length < buf.length) {
      const b = buf[ui.length];
      if (b.tipo === 'texto') {
        ui.push({ tipo: 'texto', markdown: '', leis: b.leis || [] });
      } else if (b.tipo === 'ferramenta') {
        ui.push({
          tipo: 'ferramenta',
          nome: b.nome,
          input: b.input ? { ...b.input } : {},
          rotulo: b.rotulo,
          comando: b.comando,
          saida: null,
        });
      } else {
        ui.push({ ...b });
      }
    }
  }

  function syncStatus() {
    const stBuf = [...buf].reverse().find((p) => p.tipo === 'status');
    if (!stBuf) return;
    const idx = ui.findIndex((p) => p.tipo === 'status');
    const copia = { ...stBuf };
    if (idx >= 0) ui[idx] = copia;
    else ui.push(copia);
  }

  function aplicarStatusImediato() {
    syncStatus();
    sincronizar(true);
  }

  function espelharFerramentaNoUi(bufIdx) {
    garantirUi(bufIdx);
    const b = buf[bufIdx];
    if (!b || b.tipo !== 'ferramenta') return;
    ui[bufIdx] = {
      ...ui[bufIdx],
      tipo: 'ferramenta',
      nome: b.nome,
      input: b.input ? { ...b.input } : {},
      rotulo: b.rotulo,
      comando: b.comando,
      saida: b.saida,
    };
  }

  function indiceFerramentaAberta() {
    for (let i = buf.length - 1; i >= 0; i -= 1) {
      if (buf[i].tipo === 'ferramenta' && buf[i].saida == null) return i;
    }
    return -1;
  }

  function velocidadeTexto(alvoLen, visivel) {
    const atraso = alvoLen - visivel;
    if (atraso > 400) return 6;
    if (atraso > 150) return 4;
    const ultimo = passoIdx === ultimoIndiceTexto(buf);
    return ultimo && streamEncerrado ? CHARS_RESPOSTA : CHARS_NARRACAO;
  }

  function tick() {
    if (destruido || finalizado) return;
    const agora = Date.now();

    if (!playbackAtivo) {
      if (primeiroEvento && agora - primeiroEvento >= DELAY_INICIAL_MS) {
        playbackAtivo = true;
        fase = 'passo';
      } else {
        return;
      }
    }

    syncStatus();

    if (fase === 'pausa') {
      if (agora < pausaAte) return;
      passoIdx += 1;
      fase = 'passo';
    }

    if (fase === 'passo') {
      if (passoIdx >= buf.length) {
        if (streamEncerrado) encerrarPlayback();
        return;
      }

      const p = buf[passoIdx];
      if (p.tipo === 'status') {
        syncStatus();
        sincronizar(true);
        if (passoIdx + 1 < buf.length) {
          passoIdx += 1;
        }
        return;
      }

      if (p.tipo === 'texto') {
        garantirUi(passoIdx);
        textoChars = ui[passoIdx]?.markdown?.length || 0;
        fase = 'texto';
        return;
      }

      if (p.tipo === 'ferramenta') {
        garantirUi(passoIdx);
        if (ui[passoIdx]?.saida != null && passoIdx < buf.length - 1) {
          passoIdx += 1;
          fase = 'passo';
          return;
        }
        ui[passoIdx] = {
          ...ui[passoIdx],
          rotulo: p.rotulo,
          comando: p.comando,
          saida: ui[passoIdx]?.saida ?? null,
        };
        if (!ferrDesde) ferrDesde = agora;
        fase = 'ferramenta';
        sincronizar(true);
        return;
      }

      garantirUi(passoIdx);
      ui[passoIdx] = { ...p };
      sincronizar(true);
      pausaAte = agora + PAUSA_ENTRE_PASSOS_MS;
      fase = 'pausa';
      return;
    }

    if (fase === 'texto') {
      const p = buf[passoIdx];
      if (!p || p.tipo !== 'texto') {
        fase = 'passo';
        return;
      }
      garantirUi(passoIdx);
      const alvo = p.markdown || '';
      const step = velocidadeTexto(alvo.length, textoChars);
      textoChars = Math.min(alvo.length, textoChars + step);
      ui[passoIdx] = { ...ui[passoIdx], markdown: alvo.slice(0, textoChars) };
      sincronizar();

      if (textoChars < alvo.length) return;

      const ehUltimo = passoIdx === buf.length - 1;
      if (ehUltimo && !streamEncerrado) return;

      pausaAte = agora + PAUSA_ENTRE_PASSOS_MS;
      fase = 'pausa';
      return;
    }

    if (fase === 'ferramenta') {
      const p = buf[passoIdx];
      if (!p || p.tipo !== 'ferramenta') {
        fase = 'passo';
        return;
      }
      const temSaida = p.saida != null;
      const minOk = agora - ferrDesde >= MIN_FERRAMENTA_MS;
      if (!temSaida || !minOk) return;

      ui[passoIdx] = { ...ui[passoIdx], saida: p.saida };
      sincronizar(true);
      pausaAte = agora + PAUSA_ENTRE_PASSOS_MS;
      fase = 'pausa';
    }
  }

  function encerrarPlayback() {
    if (finalizado || destruido) return;
    finalizado = true;
    pararTick();

    const copia = clonarPassos(buf).filter((p) => p.tipo !== 'status');
    for (let i = copia.length - 1; i >= 0; i -= 1) {
      if (copia[i].tipo === 'texto') {
        copia[i] = { ...copia[i], tipo: 'resposta' };
        break;
      }
    }
    finalizar({
      passos: copia,
      meta: metaFim,
    });
  }

  function marcarPrimeiro() {
    if (!primeiroEvento) {
      primeiroEvento = Date.now();
      iniciarTick();
    }
  }

  function processar(ev) {
    if (destruido || finalizado) return;

    if (ev.evento === 'ferramenta') {
      marcarPrimeiro();
      if (ev.dado.fase === 'inicio') {
        buf.push({
          tipo: 'ferramenta',
          nome: ev.dado.nome,
          input: ev.dado.input || {},
          rotulo: ev.dado.rotulo,
          comando: ev.dado.comando,
          saida: null,
        });
        const idx = buf.length - 1;
        espelharFerramentaNoUi(idx);
        ferrDesde = Date.now();
        sincronizar(true);
      } else {
        const idxAberta = indiceFerramentaAberta();
        if (idxAberta >= 0) {
          buf[idxAberta].saida = ev.dado.saida || '';
          espelharFerramentaNoUi(idxAberta);
          sincronizar(true);
        }
      }
      return;
    }

    if (ev.evento === 'texto') {
      marcarPrimeiro();
      const t = ultimoTexto(buf);
      if (t) t.markdown += ev.dado.delta || '';
      else buf.push({ tipo: 'texto', markdown: ev.dado.delta || '', leis: [] });
      return;
    }

    if (ev.evento === 'documento') {
      marcarPrimeiro();
      buf.push({
        tipo: 'documento',
        id: ev.dado.id,
        titulo: ev.dado.titulo,
        filename: ev.dado.filename,
        mime: ev.dado.mime,
        tamanhoBytes: ev.dado.tamanhoBytes,
        url: ev.dado.url,
      });
      return;
    }

    if (ev.evento === 'documento_erro') {
      marcarPrimeiro();
      const idxSt = buf.findIndex((p) => p.tipo === 'status');
      if (idxSt >= 0) buf.splice(idxSt, 1);
      buf.push(criarPassoErro(
        ev.dado.mensagem || 'Nao foi possivel gerar o documento.',
        { codigo: 'documento', ferramenta: ev.dado.ferramenta },
      ));
      aplicarStatusImediato();
      return;
    }

    if (ev.evento === 'confirmacao') {
      marcarPrimeiro();
      buf.push({
        tipo: 'confirmacao',
        id: ev.dado.id,
        ferramenta: ev.dado.ferramenta,
        titulo: ev.dado.titulo,
        preview: ev.dado.preview,
        input: ev.dado.input || {},
      });
      return;
    }

    if (ev.evento === 'status') {
      const texto = String(ev.dado.texto || '').trim();
      if (!texto && ev.dado.pct == null) return;
      marcarPrimeiro();
      const idx = buf.findIndex((p) => p.tipo === 'status');
      const anterior = idx >= 0 ? buf[idx] : null;
      const pctNovo = ev.dado.pct != null
        ? Math.max(ev.dado.pct, anterior?.pct || 0)
        : (anterior?.pct ?? null);
      const st = {
        tipo: 'status',
        texto: ev.dado.texto || 'processando\u2026',
        etapa: ev.dado.etapa || anterior?.etapa || null,
        pct: pctNovo,
      };
      if (idx >= 0) buf[idx] = st;
      else buf.push(st);
      aplicarStatusImediato();
      return;
    }

    if (ev.evento === 'fim') {
      streamEncerrado = true;
      metaFim = {
        segundos: ev.dado.segundos,
        tokens: ev.dado.tokens || 0,
        tokensEntrada: ev.dado.tokensEntrada || 0,
        tokensSaida: ev.dado.tokensSaida || 0,
        cortou: ev.dado.cortou || null,
      };
      if (!primeiroEvento) encerrarPlayback();
      return;
    }

    if (ev.evento === 'erro') {
      streamEncerrado = true;
      pararTick();
      finalizado = true;
      buf.push(criarPassoErro(ev.dado.mensagem || 'Erro ao processar a resposta.'));
      aplicar(clonarPassos(buf));
      finalizar({ passos: clonarPassos(buf), meta: null, erro: true });
    }
  }

  function encerrarSemFim(segundos) {
    if (finalizado || destruido) return;
    streamEncerrado = true;
    metaFim = metaFim || { segundos, tokens: 0, tokensEntrada: 0, tokensSaida: 0 };
    if (buf.length === 0) {
      buf.push(criarPassoErro(
        'A conexao foi interrompida antes da resposta terminar.',
        { codigo: 'conexao' },
      ));
    }
    if (!primeiroEvento || passoIdx >= buf.length) {
      encerrarPlayback();
    }
  }

  function destruir() {
    destruido = true;
    pararTick();
  }

  return { processar, encerrarSemFim, destruir };
}
