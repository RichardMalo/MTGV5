/**
 * True Marginal Tax — Shared Retina Canvas Chart Utilities (5-scale Atelier theme, axes, pills, HiDPI).
 */

import { taxFormatCompactMoney } from '../core/format.js';

export const TAX_FONT_STACK = '-apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif';
export const taxFont = (size: number, weight: number | string = 400): string =>
  `${weight} ${size}px ${TAX_FONT_STACK}`;

export const taxPrefersReducedMotion = (): boolean =>
  typeof window !== 'undefined' && Boolean(window.matchMedia?.('(prefers-reduced-motion: reduce)')?.matches);

export type TaxThemeLevel = 1 | 2 | 3 | 4 | 5;

export interface TaxChartThemeColors {
  level: TaxThemeLevel;
  isDark: boolean;
  textColor: string;
  mutedColor: string;
  gridColor: string;
  cardBg: string;
  ghostPillBg: string;
  accentColor: string;
  accentSoft: string;
  keepColor: string;
  keepHover: string;
  keepSoft: string;
  govColor: string;
  govHover: string;
  govSoft: string;
  fedColor: string;
  fedSoft: string;
  warnColor: string;
  warnSoft: string;
  pinnedColor: string;
  cyanColor: string;
}

// Polyfill roundRect for older Safari/WebViews
if (typeof CanvasRenderingContext2D !== 'undefined' && !CanvasRenderingContext2D.prototype.roundRect) {
  CanvasRenderingContext2D.prototype.roundRect = function (
    this: CanvasRenderingContext2D,
    x: number,
    y: number,
    w: number,
    h: number,
    radii?: number | number[]
  ) {
    const absW = Math.abs(w);
    const absH = Math.abs(h);
    const x0 = w >= 0 ? x : x + w;
    const y0 = h >= 0 ? y : y + h;
    const clampR = (r: number | undefined) => Math.max(0, Math.min(Number(r) || 0, absW / 2, absH / 2));
    let rtl = 0,
      rtr = 0,
      rbr = 0,
      rbl = 0;
    if (typeof radii === 'number') {
      rtl = rtr = rbr = rbl = clampR(radii);
    } else if (Array.isArray(radii) && radii.length > 0) {
      rtl = clampR(radii[0]);
      rtr = clampR(radii[1] ?? radii[0]);
      rbr = clampR(radii[2] ?? radii[0]);
      rbl = clampR(radii[3] ?? radii[1] ?? radii[0]);
    }
    this.moveTo(x0 + rtl, y0);
    this.lineTo(x0 + absW - rtr, y0);
    if (rtr > 0) this.arcTo(x0 + absW, y0, x0 + absW, y0 + rtr, rtr);
    this.lineTo(x0 + absW, y0 + absH - rbr);
    if (rbr > 0) this.arcTo(x0 + absW, y0 + absH, x0 + absW - rbr, y0 + absH, rbr);
    this.lineTo(x0 + rbl, y0 + absH);
    if (rbl > 0) this.arcTo(x0, y0 + absH, x0, y0 + absH - rbl, rbl);
    this.lineTo(x0, y0 + rtl);
    if (rtl > 0) this.arcTo(x0, y0, x0 + rtl, y0, rtl);
    this.closePath();
    return this;
  };
}

let taxForcePrintLightMode = false;

export const taxSetPrintLightMode = (active: boolean) => {
  taxForcePrintLightMode = active;
};

const TAX_THEME_PALETTES: Record<TaxThemeLevel, TaxChartThemeColors> = {
  1: {
    level: 1,
    isDark: false,
    textColor: '#0f172a',
    mutedColor: '#64748b',
    gridColor: 'rgba(15, 23, 42, 0.06)',
    cardBg: '#ffffff',
    ghostPillBg: '#e2e8f0',
    accentColor: '#2563eb',
    accentSoft: 'rgba(37, 99, 235, 0.11)',
    keepColor: '#059669',
    keepHover: '#10b981',
    keepSoft: 'rgba(5, 150, 105, 0.18)',
    govColor: '#dc2626',
    govHover: '#b91c1c',
    govSoft: 'rgba(220, 38, 38, 0.16)',
    fedColor: '#2563eb',
    fedSoft: 'rgba(37, 99, 235, 0.14)',
    warnColor: '#d97706',
    warnSoft: 'rgba(217, 119, 6, 0.14)',
    pinnedColor: '#7c3aed',
    cyanColor: '#0891b2'
  },
  2: {
    level: 2,
    isDark: false,
    textColor: '#0f172a',
    mutedColor: '#47505e',
    gridColor: 'rgba(15, 23, 42, 0.1)',
    cardBg: '#dfe1e4',
    ghostPillBg: '#c6cad0',
    accentColor: '#1d4ed8',
    accentSoft: 'rgba(29, 78, 216, 0.13)',
    keepColor: '#046c4e',
    keepHover: '#059669',
    keepSoft: 'rgba(4, 108, 78, 0.2)',
    govColor: '#b91c1c',
    govHover: '#991b1b',
    govSoft: 'rgba(185, 28, 28, 0.18)',
    fedColor: '#1d4ed8',
    fedSoft: 'rgba(29, 78, 216, 0.14)',
    warnColor: '#a84908',
    warnSoft: 'rgba(168, 73, 8, 0.14)',
    pinnedColor: '#6d28d9',
    cyanColor: '#0e7490'
  },
  3: {
    level: 3,
    isDark: false,
    textColor: '#080c14',
    mutedColor: '#263040',
    gridColor: 'rgba(8, 12, 20, 0.14)',
    cardBg: '#b4b8c0',
    ghostPillBg: '#9ca1aa',
    accentColor: '#133499',
    accentSoft: 'rgba(19, 52, 153, 0.16)',
    keepColor: '#024c36',
    keepHover: '#046c4e',
    keepSoft: 'rgba(2, 76, 54, 0.24)',
    govColor: '#8c1414',
    govHover: '#b91c1c',
    govSoft: 'rgba(140, 20, 20, 0.22)',
    fedColor: '#133499',
    fedSoft: 'rgba(19, 52, 153, 0.16)',
    warnColor: '#7c3405',
    warnSoft: 'rgba(124, 52, 5, 0.16)',
    pinnedColor: '#4c1d95',
    cyanColor: '#094e61'
  },
  4: {
    level: 4,
    isDark: true,
    textColor: '#f3f5f9',
    mutedColor: '#adb8c9',
    gridColor: 'rgba(255, 255, 255, 0.11)',
    cardBg: '#3c4252',
    ghostPillBg: '#4f576c',
    accentColor: '#7cb5ff',
    accentSoft: 'rgba(124, 181, 255, 0.22)',
    keepColor: '#45dfa8',
    keepHover: '#6ee7b7',
    keepSoft: 'rgba(69, 223, 168, 0.25)',
    govColor: '#ff6259',
    govHover: '#ff7d75',
    govSoft: 'rgba(239, 68, 68, 0.26)',
    fedColor: '#7cb5ff',
    fedSoft: 'rgba(124, 181, 255, 0.2)',
    warnColor: '#fcd34d',
    warnSoft: 'rgba(252, 211, 77, 0.18)',
    pinnedColor: '#c4b5fd',
    cyanColor: '#67e8f9'
  },
  5: {
    level: 5,
    isDark: true,
    textColor: '#f1f5f9',
    mutedColor: '#94a3b8',
    gridColor: 'rgba(255, 255, 255, 0.07)',
    cardBg: '#11141c',
    ghostPillBg: '#334155',
    accentColor: '#60a5fa',
    accentSoft: 'rgba(96, 165, 250, 0.2)',
    keepColor: '#34d399',
    keepHover: '#6ee7b7',
    keepSoft: 'rgba(52, 211, 153, 0.22)',
    govColor: '#ef4444',
    govHover: '#f86660',
    govSoft: 'rgba(225, 42, 38, 0.24)',
    fedColor: '#60a5fa',
    fedSoft: 'rgba(96, 165, 250, 0.18)',
    warnColor: '#fbbf24',
    warnSoft: 'rgba(251, 191, 36, 0.16)',
    pinnedColor: '#a78bfa',
    cyanColor: '#22d3ee'
  }
};

const TAX_PRINT_THEME_COLORS: TaxChartThemeColors = {
  level: 1,
  isDark: false,
  textColor: '#0f172a',
  mutedColor: '#525252',
  gridColor: 'rgba(15, 23, 42, 0.08)',
  cardBg: '#ffffff',
  ghostPillBg: '#e2e8f0',
  accentColor: '#1d4ed8',
  accentSoft: 'rgba(29, 78, 216, 0.1)',
  keepColor: '#047857',
  keepHover: '#059669',
  keepSoft: 'rgba(4, 120, 87, 0.16)',
  govColor: '#b91c1c',
  govHover: '#991b1b',
  govSoft: 'rgba(185, 28, 28, 0.14)',
  fedColor: '#1d4ed8',
  fedSoft: 'rgba(29, 78, 216, 0.12)',
  warnColor: '#b45309',
  warnSoft: 'rgba(180, 83, 9, 0.12)',
  pinnedColor: '#6d28d9',
  cyanColor: '#0e7490'
};

export const taxResolveActiveThemeLevel = (): TaxThemeLevel => {
  if (typeof window !== 'undefined') {
    const attr = document.documentElement.getAttribute('data-theme-level');
    if (attr === '1' || attr === '2' || attr === '3' || attr === '4' || attr === '5') {
      return Number(attr) as TaxThemeLevel;
    }
    const polarity = document.documentElement.getAttribute('data-theme');
    if (polarity === 'dark') return 5;
    if (polarity === 'light') return 2;
    return window.matchMedia?.('(prefers-color-scheme: dark)')?.matches ? 5 : 2;
  }
  return 2;
};

export const taxIsPrintMode = (): boolean =>
  taxForcePrintLightMode || (typeof window !== 'undefined' && Boolean(window.matchMedia?.('print')?.matches));

export const taxGetThemeColors = (level?: TaxThemeLevel): TaxChartThemeColors => {
  if (taxIsPrintMode()) {
    return TAX_PRINT_THEME_COLORS;
  }
  return TAX_THEME_PALETTES[level ?? taxResolveActiveThemeLevel()];
};

export const taxGetNiceTicks = (maxValue: number, maxTicks = 5): number[] => {
  if (!Number.isFinite(maxValue) || maxValue <= 0) return [0, 100];
  const safeMaxTicks = Math.max(2, Math.round(maxTicks));
  const roughStep = maxValue / (safeMaxTicks - 1);
  const magnitude = Math.pow(10, Math.floor(Math.log10(roughStep)));
  const normalized = roughStep / magnitude;
  let step: number;
  if (normalized < 1.5) step = 1 * magnitude;
  else if (normalized < 3) step = 2 * magnitude;
  else if (normalized < 7) step = 5 * magnitude;
  else step = 10 * magnitude;

  const ticks: number[] = [];
  for (let val = 0; val <= maxValue + step * 0.05; val += step) {
    ticks.push(Math.round(val * 1000) / 1000);
  }
  if (ticks.length > 0 && ticks[ticks.length - 1]! < maxValue) {
    ticks.push(Math.round((ticks[ticks.length - 1]! + step) * 1000) / 1000);
  }
  return ticks;
};

export const taxInitHiDpiCanvas = (
  canvas: HTMLCanvasElement,
  width: number,
  height: number
): CanvasRenderingContext2D | null => {
  const isPrint =
    taxForcePrintLightMode || (typeof window !== 'undefined' && Boolean(window.matchMedia?.('print')?.matches));
  const baseDpr = typeof window !== 'undefined' ? window.devicePixelRatio || 2 : 2;
  const dpr = isPrint ? Math.max(baseDpr, 2) : Math.min(baseDpr, 2);
  const targetW = Math.max(1, Math.round(width * dpr));
  const targetH = Math.max(1, Math.round(height * dpr));
  const cssH = `${height}px`;
  if (canvas.width !== targetW || canvas.height !== targetH) {
    canvas.width = targetW;
    canvas.height = targetH;
  }
  if (canvas.style.width !== '100%') canvas.style.width = '100%';
  if (canvas.style.height !== cssH) canvas.style.height = cssH;

  const ctx = canvas.getContext('2d');
  if (ctx) {
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.globalAlpha = 1;
    ctx.setLineDash([]);
  }
  return ctx;
};

export interface TaxChartPadding {
  top: number;
  right: number;
  bottom: number;
  left: number;
}

export interface TaxChartDims {
  width: number;
  height: number;
  padding: TaxChartPadding;
  plotWidth: number;
  plotHeight: number;
}

export const taxDrawMoneyGrid = (
  ctx: CanvasRenderingContext2D,
  dims: TaxChartDims,
  colors: TaxChartThemeColors,
  ticks: number[],
  maxY: number,
  formatLabel: (v: number) => string = taxFormatCompactMoney
) => {
  ctx.save();
  ctx.font = taxFont(11, 500);
  ctx.fillStyle = colors.mutedColor;
  ctx.textAlign = 'right';
  ctx.textBaseline = 'middle';

  for (const val of ticks) {
    const y = dims.padding.top + dims.plotHeight - (val / Math.max(maxY, 1e-6)) * dims.plotHeight;
    ctx.beginPath();
    ctx.strokeStyle = colors.gridColor;
    ctx.lineWidth = 1;
    ctx.setLineDash(val === 0 ? [] : [3, 4]);
    ctx.moveTo(dims.padding.left, y);
    ctx.lineTo(dims.padding.left + dims.plotWidth, y);
    ctx.stroke();

    ctx.fillText(formatLabel(val), dims.padding.left - 8, y);
  }
  ctx.restore();
};

export const taxDrawPill = (
  ctx: CanvasRenderingContext2D,
  text: string,
  cx: number,
  cy: number,
  bg: string,
  fg: string,
  dims: TaxChartDims
) => {
  ctx.save();
  ctx.font = taxFont(10.5, 600);
  const w = ctx.measureText(text).width + 14;
  const h = 20;
  const x = Math.max(dims.padding.left + 2, Math.min(dims.padding.left + dims.plotWidth - w - 2, cx - w / 2));
  const y = Math.max(4, Math.min(dims.height - h - 4, cy - h / 2));
  ctx.fillStyle = bg;
  ctx.beginPath();
  ctx.roundRect(x, y, w, h, 999);
  ctx.fill();
  ctx.fillStyle = fg;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(text, x + w / 2, y + h / 2 + 0.5);
  ctx.restore();
};

export const taxDrawGuideLine = (
  ctx: CanvasRenderingContext2D,
  x: number,
  dims: TaxChartDims,
  colors: TaxChartThemeColors,
  dashed = true
) => {
  ctx.save();
  ctx.strokeStyle = colors.isDark ? 'rgba(255, 255, 255, 0.38)' : 'rgba(15, 23, 42, 0.28)';
  ctx.lineWidth = 1.25;
  ctx.setLineDash(dashed ? [3, 3] : []);
  ctx.beginPath();
  ctx.moveTo(x, dims.padding.top);
  ctx.lineTo(x, dims.padding.top + dims.plotHeight);
  ctx.stroke();
  ctx.restore();
};

export const taxDrawDot = (
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  fill: string,
  ring: string,
  r = 5
) => {
  ctx.save();
  ctx.fillStyle = fill;
  ctx.beginPath();
  ctx.arc(x, y, r, 0, Math.PI * 2);
  ctx.fill();
  ctx.strokeStyle = ring;
  ctx.lineWidth = 2;
  ctx.stroke();
  ctx.restore();
};

export const taxDrawEmptyState = (
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  colors: TaxChartThemeColors,
  message: string
) => {
  ctx.save();
  ctx.clearRect(0, 0, width, height);
  ctx.font = taxFont(13, 500);
  ctx.fillStyle = colors.mutedColor;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(message, width / 2, height / 2);
  ctx.restore();
};

export const taxPillFg = (colors: TaxChartThemeColors): string =>
  colors.isDark ? (colors.level === 4 ? '#181c26' : '#090b10') : '#ffffff';
