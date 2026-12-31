/**
 * True Stock Tracker — Shared Retina/HiDPI Canvas Chart Utilities
 * Harmonized 1:1 with the MTG5 / TrueWealth 5-Scale Atelier Luminance Palette.
 */

import type { StkThemeLevel } from '../core/types.js';

export const STK_FONT_STACK = '-apple-system, BlinkMacSystemFont, "SF Pro Text", "Segoe UI", Roboto, sans-serif';
export const stkFont = (size: number, weight: number | string = 400) => `${weight} ${size}px ${STK_FONT_STACK}`;

export interface StkChartThemeColors {
  level: StkThemeLevel;
  isDark: boolean;
  textColor: string;
  mutedColor: string;
  gridColor: string;
  cardBg: string;
  crosshairColor: string;
  pillBg: string;
  pillText: string;
  upColor: string;
  upTop: string;
  upBottom: string;
  upVol: string;
  downColor: string;
  downTop: string;
  downBottom: string;
  downVol: string;
  avgCostColor: string;
  grahamColor: string;
  grahamPillText: string;
  prevCloseColor: string;
}

const STK_THEME_PALETTES: Record<StkThemeLevel, StkChartThemeColors> = {
  1: {
    level: 1,
    isDark: false,
    textColor: '#0f172a',
    mutedColor: '#64748b',
    gridColor: 'rgba(15, 23, 42, 0.065)',
    cardBg: '#ffffff',
    crosshairColor: 'rgba(15, 23, 42, 0.28)',
    pillBg: '#0f172a',
    pillText: '#ffffff',
    upColor: '#059669',
    upTop: 'rgba(5, 150, 105, 0.22)',
    upBottom: 'rgba(5, 150, 105, 0.01)',
    upVol: 'rgba(5, 150, 105, 0.55)',
    downColor: '#e11d48',
    downTop: 'rgba(225, 29, 72, 0.2)',
    downBottom: 'rgba(225, 29, 72, 0.01)',
    downVol: 'rgba(225, 29, 72, 0.5)',
    avgCostColor: '#2563eb',
    grahamColor: '#7c3aed',
    grahamPillText: '#ffffff',
    prevCloseColor: 'rgba(100, 116, 139, 0.5)'
  },
  2: {
    level: 2,
    isDark: false,
    textColor: '#0f172a',
    mutedColor: '#47505e',
    gridColor: 'rgba(15, 23, 42, 0.095)',
    cardBg: '#dfe1e4',
    crosshairColor: 'rgba(15, 23, 42, 0.34)',
    pillBg: '#181d27',
    pillText: '#f3f4f6',
    upColor: '#046c4e',
    upTop: 'rgba(4, 108, 78, 0.24)',
    upBottom: 'rgba(4, 108, 78, 0.02)',
    upVol: 'rgba(4, 108, 78, 0.58)',
    downColor: '#be123c',
    downTop: 'rgba(190, 18, 60, 0.22)',
    downBottom: 'rgba(190, 18, 60, 0.02)',
    downVol: 'rgba(190, 18, 60, 0.54)',
    avgCostColor: '#1d4ed8',
    grahamColor: '#6d28d9',
    grahamPillText: '#ffffff',
    prevCloseColor: 'rgba(71, 80, 94, 0.52)'
  },
  3: {
    level: 3,
    isDark: false,
    textColor: '#080c14',
    mutedColor: '#263040',
    gridColor: 'rgba(8, 12, 20, 0.14)',
    cardBg: '#b4b8c0',
    crosshairColor: 'rgba(8, 12, 20, 0.4)',
    pillBg: '#0f141e',
    pillText: '#eef0f4',
    upColor: '#024c36',
    upTop: 'rgba(2, 76, 54, 0.28)',
    upBottom: 'rgba(2, 76, 54, 0.03)',
    upVol: 'rgba(2, 76, 54, 0.62)',
    downColor: '#8e0c2d',
    downTop: 'rgba(142, 12, 45, 0.25)',
    downBottom: 'rgba(142, 12, 45, 0.03)',
    downVol: 'rgba(142, 12, 45, 0.58)',
    avgCostColor: '#133499',
    grahamColor: '#4c1d95',
    grahamPillText: '#ffffff',
    prevCloseColor: 'rgba(38, 48, 64, 0.55)'
  },
  4: {
    level: 4,
    isDark: true,
    textColor: '#f3f5f9',
    mutedColor: '#adb8c9',
    gridColor: 'rgba(255, 255, 255, 0.1)',
    cardBg: '#3c4252',
    crosshairColor: 'rgba(243, 245, 249, 0.34)',
    pillBg: '#181c26',
    pillText: '#f3f5f9',
    upColor: '#45dfa8',
    upTop: 'rgba(69, 223, 168, 0.28)',
    upBottom: 'rgba(69, 223, 168, 0.02)',
    upVol: 'rgba(69, 223, 168, 0.55)',
    downColor: '#ff8ea3',
    downTop: 'rgba(255, 142, 163, 0.26)',
    downBottom: 'rgba(255, 142, 163, 0.02)',
    downVol: 'rgba(255, 142, 163, 0.52)',
    avgCostColor: '#7cb5ff',
    grahamColor: '#c4b5fd',
    grahamPillText: '#141722',
    prevCloseColor: 'rgba(173, 184, 201, 0.5)'
  },
  5: {
    level: 5,
    isDark: true,
    textColor: '#f1f5f9',
    mutedColor: '#94a3b8',
    gridColor: 'rgba(255, 255, 255, 0.075)',
    cardBg: '#11141c',
    crosshairColor: 'rgba(241, 245, 249, 0.3)',
    pillBg: '#23293a',
    pillText: '#f8fafc',
    upColor: '#34d399',
    upTop: 'rgba(52, 211, 153, 0.26)',
    upBottom: 'rgba(52, 211, 153, 0.01)',
    upVol: 'rgba(52, 211, 153, 0.52)',
    downColor: '#fb7185',
    downTop: 'rgba(251, 113, 133, 0.24)',
    downBottom: 'rgba(251, 113, 133, 0.01)',
    downVol: 'rgba(251, 113, 133, 0.48)',
    avgCostColor: '#60a5fa',
    grahamColor: '#a78bfa',
    grahamPillText: '#0b1019',
    prevCloseColor: 'rgba(148, 163, 184, 0.45)'
  }
};

export function stkGetActiveThemeLevel(): StkThemeLevel {
  if (typeof document === 'undefined') return 2;
  const raw = document.documentElement.getAttribute('data-theme-level');
  if (raw === '1' || raw === '2' || raw === '3' || raw === '4' || raw === '5') {
    return Number(raw) as StkThemeLevel;
  }
  const attr = document.documentElement.getAttribute('data-theme');
  return attr === 'dark' ? 5 : 2;
}

export function getChartColors(): StkChartThemeColors {
  if (
    (typeof document !== 'undefined' && document.documentElement.hasAttribute('data-printing')) ||
    (typeof window !== 'undefined' && Boolean(window.matchMedia?.('print')?.matches))
  ) {
    return STK_THEME_PALETTES[1];
  }
  return STK_THEME_PALETTES[stkGetActiveThemeLevel()];
}

export function niceTicks(minVal: number, maxVal: number, targetCount = 5): number[] {
  if (!Number.isFinite(minVal) || !Number.isFinite(maxVal)) return [0];
  let lo = minVal;
  let hi = maxVal;
  if (hi <= lo) {
    const pad = Math.max(Math.abs(lo) * 0.05, 1);
    lo -= pad;
    hi += pad;
  }
  const span = hi - lo;
  const roughStep = span / Math.max(2, targetCount - 1);
  const mag = Math.pow(10, Math.floor(Math.log10(roughStep)));
  const norm = roughStep / mag;
  let step: number;
  if (norm <= 1.2) step = 1 * mag;
  else if (norm <= 2.4) step = 2 * mag;
  else if (norm <= 5.5) step = 5 * mag;
  else step = 10 * mag;

  const start = Math.floor(lo / step) * step;
  const ticks: number[] = [];
  for (let v = start; v <= hi + step * 0.5; v += step) {
    if (v >= lo - step * 0.15 && v <= hi + step * 0.15) {
      ticks.push(Number(v.toFixed(6)));
    }
  }
  return ticks.length >= 2 ? ticks : [lo, (lo + hi) / 2, hi];
}

export function drawRoundedRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number
): void {
  const radius = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + radius, y);
  ctx.lineTo(x + w - radius, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + radius);
  ctx.lineTo(x + w, y + h - radius);
  ctx.quadraticCurveTo(x + w, y + h, x + w - radius, y + h);
  ctx.lineTo(x + radius, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - radius);
  ctx.lineTo(x, y + radius);
  ctx.quadraticCurveTo(x, y, x + radius, y);
  ctx.closePath();
}
