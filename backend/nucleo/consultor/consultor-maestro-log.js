/**
 * Log didático do Consultor — blocos bem separados (estilo Palavra com IA).
 *
 * Cada fase do turno fica entre linhas ═══ para leitura rápida:
 *   USUÁRIO → DECISÃO → ENVIADO À IA → VIAGEM/TOOL → RESPOSTA → FIM
 *
 * Ativo por padrão. Desligar: CONSULTOR_MAESTRO=off
 * System completo: CONSULTOR_MAESTRO_PROMPT=full
 */

const ATIVO = String(process.env.CONSULTOR_MAESTRO || 'on').toLowerCase() !== 'off';
const PROMPT_FULL = String(process.env.CONSULTOR_MAESTRO_PROMPT || '').toLowerCase() === 'full';

const W = 70;
const BARRA = '═'.repeat(W);
const TRACE = '─'.repeat(W);
const PREVIEW_SYSTEM = 420;
const PREVIEW_MSG = 160;
const PREVIEW_MSG_ULTIMA = 800;
const PREVIEW_TOOL = 500;
const PREVIEW_RESPOSTA = 3500;

function idCurto() {
  return Math.random().toString(36).slice(2, 8);
}

function truncar(texto, max) {
  const s = String(texto ?? '').replace(/\s+/g, ' ').trim();
  if (s.length <= max) return s;
  return `${s.slice(0, max)}…`;
}

function truncarMultilinha(texto, max) {
  const s = String(texto ?? '');
  if (s.length <= max) return s;
  return `${s.slice(0, max)}\n  … (+${s.length - max} chars)`;
}

function indentar(texto, prefixo = '  ') {
  return String(texto ?? '')
    .split('\n')
    .map((l) => `${prefixo}${l}`)
    .join('\n');
}

function jsonCurto(obj, max = 400) {
  try {
    const s = JSON.stringify(obj ?? {});
    return s.length <= max ? s : `${s.slice(0, max)}…`;
  } catch {
    return '{}';
  }
}

function nomesTools(tools) {
  return (tools || []).map((t) => t.name || t.type || '?').filter(Boolean);
}

function textoMsg(m) {
  if (typeof m?.content === 'string') return m.content;
  if (Array.isArray(m?.content)) {
    return m.content.map((b) => b?.text || b?.type || '').filter(Boolean).join(' ');
  }
  return String(m?.content ?? '');
}

/**
 * @param {object} opts
 * @param {string} [opts.tenant]
 * @param {string} [opts.modelo]
 * @param {string} [opts.usuario]
 */
function criarMaestro(opts = {}) {
  const t0 = Date.now();
  const turnoId = idCurto();
  const linhas = [];

  let viagemN = 0;
  let tInicioViagem = null;
  let tAposDevolverTools = null;
  let textoAcumulado = '';
  let primeiroTextoLogado = false;
  let promptsEnviados = 0;
  let respostaJaImpressa = false;
  let toolsDisponiveis = 0;

  const ms = () => Date.now() - t0;

  function raw(linha = '') {
    if (!ATIVO) return;
    console.log(linha);
    linhas.push(linha);
  }

  function sep(titulo) {
    raw('');
    raw(BARRA);
    if (titulo) raw(` ${titulo}`);
    raw(BARRA);
  }

  function secao(titulo) {
    raw('');
    raw(TRACE);
    raw(` ${titulo}`);
    raw(TRACE);
  }

  function corpo(texto) {
    raw(indentar(texto));
  }

  // ── API pública ──────────────────────────────────────────────

  function usuario(pergunta, meta = {}) {
    sep(`CONSULTOR  ·  ${turnoId}  ·  ${opts.tenant || '?'}  ·  ${opts.modelo || '?'}`);
    if (opts.usuario || meta.email) corpo(`login: ${opts.usuario || meta.email}`);
    raw('');
    raw(' USUÁRIO');
    corpo(`"${String(pergunta || '').trim()}"`);
    if (meta.historico != null) corpo(`histórico: ${meta.historico} msg(s)`);
  }

  function decisao(texto) {
    raw('');
    raw(' DECISÃO');
    corpo(texto);
  }

  function promptEnviado(payload = {}) {
    if (!ATIVO) return;
    promptsEnviados += 1;
    textoAcumulado = '';
    primeiroTextoLogado = false;
    respostaJaImpressa = false;

    const system = String(payload.system || '');
    const msgs = payload.mensagens || [];
    const tools = nomesTools(payload.tools);
    toolsDisponiveis = tools.length;
    const modelo = payload.modelo || opts.modelo || '?';
    const provedor = payload.provedor || '?';
    const n = promptsEnviados === 1 ? '' : ` (${promptsEnviados}ª chamada)`;

    sep(`ENVIADO À IA${n}`);
    corpo(`modelo: ${modelo}  ·  provedor: ${provedor}`);
    if (payload.toolChoice) {
      const tc = typeof payload.toolChoice === 'string'
        ? payload.toolChoice
        : (payload.toolChoice.name || JSON.stringify(payload.toolChoice));
      corpo(`tool_choice: ${tc}`);
    }
    if (tools.length) {
      const lista = tools.length <= 8
        ? tools.join(', ')
        : `${tools.slice(0, 8).join(', ')} … (+${tools.length - 8})`;
      corpo(`tools (${tools.length}): ${lista}`);
    } else {
      corpo('tools: (nenhuma)');
    }

    raw('');
    raw(' SYSTEM');
    if (!system) {
      corpo('(vazio)');
    } else if (PROMPT_FULL) {
      corpo(system);
      corpo(`(${system.length} chars · full)`);
    } else {
      corpo(truncarMultilinha(system, PREVIEW_SYSTEM));
      if (system.length > PREVIEW_SYSTEM) {
        corpo(`(${system.length} chars — CONSULTOR_MAESTRO_PROMPT=full p/ ver tudo)`);
      }
    }

    raw('');
    raw(` MENSAGENS (${msgs.length})`);
    if (!msgs.length) {
      corpo('(nenhuma)');
      return;
    }
    msgs.forEach((m, i) => {
      const role = (m.role || '?').toUpperCase();
      const ultima = i === msgs.length - 1;
      const lim = ultima ? PREVIEW_MSG_ULTIMA : PREVIEW_MSG;
      const txt = ultima
        ? truncarMultilinha(textoMsg(m), lim)
        : truncar(textoMsg(m), lim);
      if (ultima && String(textoMsg(m)).includes('\n')) {
        raw(`  [${i + 1}] ${role}`);
        corpo(txt);
      } else {
        corpo(`[${i + 1}] ${role}: ${txt}`);
      }
    });
  }

  function viagemOpenAIInicio(numPasso, modo) {
    viagemN += 1;
    tInicioViagem = Date.now();
    tAposDevolverTools = null;
    primeiroTextoLogado = false;

    const oQue = viagemN === 1
      ? 'IA decide: texto ou tool?'
      : 'IA lê retorno das tools e responde';
    secao(`VIAGEM ${viagemN}  ·  passo ${numPasso}  ·  ${modo}`);
    corpo(oQue);
  }

  function toolChamada(nome, input) {
    raw('');
    raw(` → CHAMOU TOOL: ${nome}`);
    corpo(jsonCurto(input, 500));
  }

  function toolRetorno(nome, saida, meta = {}) {
    const s = String(saida || '');
    const ok = meta.ok !== false && !/^(Erro|Nao consegui|BLOQUEADO)/i.test(s.trim());
    raw('');
    raw(` ← RETORNO: ${nome}  ·  ${ok ? 'OK' : 'ERRO'}  ·  ${s.length} chars`);
    corpo(truncarMultilinha(s, PREVIEW_TOOL));
  }

  function devolverToolsParaIA(nomes, totalChars) {
    const duracaoViagem = tInicioViagem ? Date.now() - tInicioViagem : 0;
    corpo(`(viagem ${viagemN}: ${duracaoViagem}ms · ${totalChars} chars → volta pra IA)`);
    tAposDevolverTools = Date.now();
  }

  function sseTexto(delta) {
    if (!ATIVO) return;
    const d = String(delta || '');
    if (!d) return;
    textoAcumulado += d;
    if (!primeiroTextoLogado) {
      primeiroTextoLogado = true;
      const espera = tAposDevolverTools
        ? Date.now() - tAposDevolverTools
        : (tInicioViagem ? Date.now() - tInicioViagem : 0);
      corpo(`escrevendo… (esperou ${espera}ms)`);
    }
  }

  function sseTextoResumo() {}

  function iaRespostaFinal(texto) {
    const t = String(texto || textoAcumulado || '').trim();
    respostaJaImpressa = true;
    sep('RESPOSTA');
    if (!t) {
      corpo('(vazia)');
      return;
    }
    corpo(truncarMultilinha(t, PREVIEW_RESPOSTA));
  }

  function encerrar(resumo) {
    if (!ATIVO) return;
    if (!respostaJaImpressa && textoAcumulado.trim()) {
      iaRespostaFinal(textoAcumulado);
    }
    const meta = typeof resumo === 'object' && resumo ? resumo : { detalhe: resumo };
    const tools = [].concat(meta.ferramentas || []).filter(Boolean);
    const tokIn = meta.tokensEntrada || 0;
    const tokOut = meta.tokensSaida || 0;
    const seg = (ms() / 1000).toFixed(1);
    sep(`FIM  ·  ${seg}s  ·  tools=[${tools.join(', ') || '—'}]  ·  tokens=${tokIn}+${tokOut}`);
    raw('');
  }

  // Compat — silenciados de propósito (não poluem o log)
  function etapa() {}
  function ramo() {}
  function sse() {}
  function agente() {}
  function doc() {}

  return {
    turnoId,
    t0,
    ms,
    ativo: ATIVO,
    linhas,
    usuario,
    decisao,
    promptEnviado,
    toolChamada,
    toolRetorno,
    iaRespostaFinal,
    etapa,
    ramo,
    sse,
    sseTexto,
    sseTextoResumo,
    agente,
    viagemOpenAIInicio,
    devolverToolsParaIA,
    doc,
    encerrar,
  };
}

module.exports = { criarMaestro, ATIVO };
