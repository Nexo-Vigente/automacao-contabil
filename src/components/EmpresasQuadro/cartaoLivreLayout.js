/** Utilitários de posição/tamanho — cartões livres flutuantes */

export const CLM_MIN_W = 300;
export const CLM_MIN_H = 260;
export const CLM_PAD = 12;
export const CLM_CHIP_W = 168;
export const CLM_CHIP_H = 44;

export function clmLayoutKey(cartaoId) {
  return `clm-layout-${cartaoId}`;
}

export function clmChipKey(cartaoId) {
  return `clm-chip-${cartaoId}`;
}

export function clmLayoutPadrao() {
  if (typeof window === 'undefined') return { x: 80, y: 56, w: 400, h: 480 };
  const w = Math.min(400, window.innerWidth - CLM_PAD * 2);
  const h = Math.min(520, window.innerHeight - 80);
  return {
    x: Math.max(CLM_PAD, (window.innerWidth - w) / 2),
    y: 56,
    w,
    h,
  };
}

export function clmChipPadrao(index = 0) {
  if (typeof window === 'undefined') return { x: 24, y: 120 };
  return {
    x: window.innerWidth - CLM_CHIP_W - 24,
    y: 100 + index * (CLM_CHIP_H + 10),
  };
}

export function lerLayoutSalvo(cartaoId) {
  try {
    const raw = localStorage.getItem(clmLayoutKey(cartaoId));
    if (!raw) return null;
    const p = JSON.parse(raw);
    if (typeof p?.w !== 'number' || typeof p?.h !== 'number') return null;
    return p;
  } catch {
    return null;
  }
}

export function lerChipSalvo(cartaoId) {
  try {
    const raw = localStorage.getItem(clmChipKey(cartaoId));
    if (!raw) return null;
    const p = JSON.parse(raw);
    if (typeof p?.x !== 'number' || typeof p?.y !== 'number') return null;
    return p;
  } catch {
    return null;
  }
}

export function limitarLayout(layout) {
  if (typeof window === 'undefined') return layout;
  const maxW = window.innerWidth - CLM_PAD * 2;
  const maxH = window.innerHeight - CLM_PAD * 2;
  const w = Math.max(CLM_MIN_W, Math.min(maxW, layout.w));
  const h = Math.max(CLM_MIN_H, Math.min(maxH, layout.h));
  const x = Math.max(CLM_PAD, Math.min(window.innerWidth - w - CLM_PAD, layout.x));
  const y = Math.max(CLM_PAD, Math.min(window.innerHeight - h - CLM_PAD, layout.y));
  return { x, y, w, h };
}

export function limitarChip(pos) {
  if (typeof window === 'undefined') return pos;
  const x = Math.max(CLM_PAD, Math.min(window.innerWidth - CLM_CHIP_W - CLM_PAD, pos.x));
  const y = Math.max(CLM_PAD, Math.min(window.innerHeight - CLM_CHIP_H - CLM_PAD, pos.y));
  return { x, y };
}

export function salvarLayout(cartaoId, layout) {
  try {
    localStorage.setItem(clmLayoutKey(cartaoId), JSON.stringify(layout));
  } catch { /* quota */ }
}

export function salvarChipPos(cartaoId, pos) {
  try {
    localStorage.setItem(clmChipKey(cartaoId), JSON.stringify(pos));
  } catch { /* quota */ }
}
