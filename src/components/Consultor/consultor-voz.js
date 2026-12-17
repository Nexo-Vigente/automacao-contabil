/**
 * Voz no Consultor - 100% no navegador, sem custo de API.
 *
 * Copiar: Clipboard API
 * Ouvir (TTS): speechSynthesis
 * Falar (STT): SpeechRecognition / webkitSpeechRecognition
 */

import { pareceNarracaoInterna, pareceDumpFerramenta, limparNarracaoInterna } from './transcript-narracao';

export const LIMITE_FALA = 5000;
export const LIMITE_ENTRADA_VOZ = 4000;

let utteranceAtual = null;

export function suportaFala() {
  return typeof window !== 'undefined' && 'speechSynthesis' in window;
}

export function suportaMicrofone() {
  if (typeof window === 'undefined') return false;
  return !!(window.SpeechRecognition || window.webkitSpeechRecognition);
}

export function criarReconhecimento() {
  if (typeof window === 'undefined') return null;
  const Cls = window.SpeechRecognition || window.webkitSpeechRecognition;
  if (!Cls) return null;
  const rec = new Cls();
  rec.lang = 'pt-BR';
  rec.continuous = true;
  rec.interimResults = true;
  return rec;
}

/**
 * Bipe curto de feedback do microfone (Web Audio — sem arquivos).
 * 'inicio' = dois tons subindo (liguei / pode falar); 'fim' = dois tons descendo (parei).
 * Disparar sempre a partir de um clique (o gesto do usuário libera o áudio no navegador).
 */
export function bipMicrofone(tipo = 'inicio') {
  if (typeof window === 'undefined') return;
  try {
    const Ctx = window.AudioContext || window.webkitAudioContext;
    if (!Ctx) return;
    const ctx = new Ctx();
    const notas = tipo === 'fim' ? [660, 440] : [440, 660];
    notas.forEach((freq, i) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.value = freq;
      const t0 = ctx.currentTime + i * 0.09;
      gain.gain.setValueAtTime(0.0001, t0);
      gain.gain.exponentialRampToValueAtTime(0.16, t0 + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.0001, t0 + 0.09);
      osc.connect(gain).connect(ctx.destination);
      osc.start(t0);
      osc.stop(t0 + 0.1);
    });
    setTimeout(() => { try { ctx.close(); } catch { /* ok */ } }, 450);
  } catch { /* silêncio se o navegador bloquear */ }
}

export function markdownParaTexto(md) {
  let t = String(md || '');
  t = t.replace(/```[\s\S]*?```/g, ' ');
  t = t.replace(/`([^`]+)`/g, '$1');
  t = t.replace(/!\[[^\]]*]\([^)]+\)/g, '');
  t = t.replace(/\[([^\]]+)]\([^)]+\)/g, '$1');
  t = t.replace(/\[\[([^\]]+)]]/g, '$1');
  t = t.replace(/^#{1,6}\s+/gm, '');
  t = t.replace(/(\*\*|__)(.*?)\1/g, '$2');
  t = t.replace(/(\*|_)(.*?)\1/g, '$2');
  t = t.replace(/^>\s?/gm, '');
  t = t.replace(/^[-*+]\s+/gm, '');
  t = t.replace(/^\d+\.\s+/gm, '');
  t = t.replace(/\|/g, ' ');
  t = t.replace(/[ \t]+\n/g, '\n');
  t = t.replace(/\n{3,}/g, '\n\n');
  return t.trim();
}

export function textoMensagemAssistente(passos) {
  return (passos || [])
    .filter((p) => (p.tipo === 'texto' || p.tipo === 'resposta') && (p.markdown || '').trim())
    .map((p) => limparNarracaoInterna(p.markdown))
    .filter((p) => p && !pareceNarracaoInterna(p) && !pareceDumpFerramenta(p))
    .map((p) => markdownParaTexto(p))
    .filter(Boolean)
    .join('\n\n')
    .trim();
}

export async function copiarTexto(texto) {
  const limpo = String(texto || '').trim();
  if (!limpo) return false;
  try {
    await navigator.clipboard.writeText(limpo);
    return true;
  } catch {
    try {
      const ta = document.createElement('textarea');
      ta.value = limpo;
      ta.style.position = 'fixed';
      ta.style.left = '-9999px';
      document.body.appendChild(ta);
      ta.select();
      document.execCommand('copy');
      document.body.removeChild(ta);
      return true;
    } catch {
      return false;
    }
  }
}

function pontuarVoz(v) {
  const nome = String(v.name || '').toLowerCase();
  const lang = String(v.lang || '').toLowerCase();
  let pts = 0;
  if (lang === 'pt-br') pts += 100;
  else if (lang.startsWith('pt')) pts += 40;
  if (v.localService) pts += 15;
  if (v.default) pts -= 25;
  if (/google.*portug|portugu.*do.*brasil|portugu\s*\(brasil\)/.test(nome)) pts += 90;
  if (/luciana|joana|maria|francisca|premium|natural|enhanced|neural|online/.test(nome)) pts += 70;
  if (/microsoft.*maria|microsoft.*francisca/.test(nome)) pts += 65;
  if (/compact|low quality|espeak|festival/.test(nome)) pts -= 80;
  return pts;
}

function escolherVozPt() {
  const vozes = window.speechSynthesis.getVoices();
  const pt = vozes.filter((v) => String(v.lang || '').toLowerCase().startsWith('pt'));
  if (!pt.length) return null;
  return [...pt].sort((a, b) => pontuarVoz(b) - pontuarVoz(a))[0];
}

/** Pre-carrega vozes do sistema (Chrome demora a listar na 1a vez). */
export function prepararVozes() {
  if (typeof window === 'undefined' || !window.speechSynthesis) return;
  window.speechSynthesis.getVoices();
  if (!window.__consVozesProntas) {
    window.__consVozesProntas = true;
    window.speechSynthesis.addEventListener('voiceschanged', () => {
      window.speechSynthesis.getVoices();
    }, { once: true });
  }
}

export function pararFala() {
  if (typeof window === 'undefined') return;
  window.speechSynthesis.cancel();
  utteranceAtual = null;
}

export function estaFalando() {
  return typeof window !== 'undefined' && window.speechSynthesis.speaking;
}

export function falarTexto(texto, { onStart, onEnd } = {}) {
  if (!suportaFala()) return false;
  pararFala();
  const limpo = String(texto || '').trim().slice(0, LIMITE_FALA);
  if (!limpo) return false;

  const falar = () => {
    const u = new SpeechSynthesisUtterance(limpo);
    u.lang = 'pt-BR';
    u.rate = 0.98;
    u.pitch = 1;
    u.volume = 1;
    const voz = escolherVozPt();
    if (voz) u.voice = voz;
    u.onstart = () => onStart?.();
    u.onend = () => {
      utteranceAtual = null;
      onEnd?.();
    };
    u.onerror = () => {
      utteranceAtual = null;
      onEnd?.();
    };
    utteranceAtual = u;
    window.speechSynthesis.speak(u);
  };

  const vozes = window.speechSynthesis.getVoices();
  if (vozes.length === 0) {
    window.speechSynthesis.onvoiceschanged = () => {
      window.speechSynthesis.onvoiceschanged = null;
      falar();
    };
  } else {
    falar();
  }
  return true;
}
