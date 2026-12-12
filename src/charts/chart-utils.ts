/**
 * TrueMortgage — shared canvas chart utilities (theme, ticks, axes, HiDPI setup).
 */

import { Country } from '../core/types.js';
import { formatMoney } from '../core/format.js';
import { REGIONS } from '../core/regions.js';
import type { MilestoneData } from '../core/scenarios.js';

export const FONT_STACK = '-apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif';
export const font = (size: number, weight: number | string = 400) => `${weight} ${size}px ${FONT_STACK}`;

export const prefersReducedMotion = (): boolean =>
  typeof window !== 'undefined' && Boolean(window.matchMedia?.('(prefers-reduced-motion: reduce)')?.matches);

export interface ChartThemeColors {
  isDark: boolean;
  textColor: string;
  mutedColor: string;
  gridColor: string;
  cardBg: string;
  accentColor: string;
  accentSoft: string;
  extraColor: string;
  extraHover: string;
  extraSoft: string;
  principalColor: string;
  principalHover: string;
  interestColor: string;
  interestHover: string;
  interestSoft: string;
  baselineColor: string;
  pinnedColor: string;
  cyanColor: string;
  warnSoft: string;
  warnColor: string;
}

// Ensure CanvasRenderingContext2D.prototype.roundRect is available across all browsers/devices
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

    let rTopLeft = 0;
    let rTopRight = 0;
    let rBottomRight = 0;
    let rBottomLeft = 0;

    if (typeof radii === 'number') {
      rTopLeft = rTopRight = rBottomRight = rBottomLeft = clampR(radii);
    } else if (Array.isArray(radii)) {
      if (radii.length === 1) {
        rTopLeft = rTopRight = rBottomRight = rBottomLeft = clampR(radii[0]);
      } else if (radii.length === 2) {
        rTopLeft = rBottomRight = clampR(radii[0]);
        rTopRight = rBottomLeft = clampR(radii[1]);
      } else if (radii.length === 3) {
        rTopLeft = clampR(radii[0]);
        rTopRight = rBottomLeft = clampR(radii[1]);
        rBottomRight = clampR(radii[2]);
      } else if (radii.length >= 4) {
        rTopLeft = clampR(radii[0]);
        rTopRight = clampR(radii[1]);
        rBottomRight = clampR(radii[2]);
        rBottomLeft = clampR(radii[3]);
      }
    }

    this.moveTo(x0 + rTopLeft, y0);
    this.lineTo(x0 + absW - rTopRight, y0);
    if (rTopRight > 0) this.arcTo(x0 + absW, y0, x0 + absW, y0 + rTopRight, rTopRight);
    this.lineTo(x0 + absW, y0 + absH - rBottomRight);
    if (rBottomRight > 0) this.arcTo(x0 + absW, y0 + absH, x0 + absW - rBottomRight, y0 + absH, rBottomRight);
    this.lineTo(x0 + rBottomLeft, y0 + absH);
    if (rBottomLeft > 0) this.arcTo(x0, y0 + absH, x0, y0 + absH - rBottomLeft, rBottomLeft);
    this.lineTo(x0, y0 + rTopLeft);
    if (rTopLeft > 0) this.arcTo(x0, y0, x0 + rTopLeft, y0, rTopLeft);
    this.closePath();
    return this;
  };
}

let forcePrintLightMode = false;

/** Explicitly forces light-theme colors when preparing canvases for print output. */
export const setPrintLightMode = (active: boolean) => {
  forcePrintLightMode = active;
};

const DARK_THEME_COLORS: ChartThemeColors = {
  isDark: true,
  textColor: '#f1f5f9',
  mutedColor: '#94a3b8',
  gridColor: 'rgba(255, 255, 255, 0.07)',
  cardBg: '#11141c',
  accentColor: '#60a5fa',
  accentSoft: 'rgba(96, 165, 250, 0.2)',
  extraColor: '#34d399',
  extraHover: '#6ee7b7',
  extraSoft: 'rgba(52, 211, 153, 0.22)',
  principalColor: '#60a5fa',
  principalHover: '#93c5fd',
  interestColor: '#fb7185',
  interestHover: '#fda4af',
  interestSoft: 'rgba(251, 113, 133, 0.18)',
  baselineColor: '#94a3b8',
  pinnedColor: '#a78bfa',
  cyanColor: '#22d3ee',
  warnSoft: 'rgba(251, 191, 36, 0.12)',
  warnColor: '#fbbf24'
};

const LIGHT_THEME_COLORS: ChartThemeColors = {
  isDark: false,
  textColor: '#0f172a',
  mutedColor: '#505a68',
  gridColor: 'rgba(15, 23, 42, 0.085)',
  cardBg: '#e9eaec',
  accentColor: '#1d4ed8',
  accentSoft: 'rgba(29, 78, 216, 0.12)',
  extraColor: '#046c4e',
  extraHover: '#059669',
  extraSoft: 'rgba(4, 108, 78, 0.15)',
  principalColor: '#1d4ed8',
  principalHover: '#2563eb',
  interestColor: '#be123c',
  interestHover: '#9f1239',
  interestSoft: 'rgba(190, 18, 60, 0.12)',
  baselineColor: '#5b6574',
  pinnedColor: '#6d28d9',
  cyanColor: '#0e7490',
  warnSoft: 'rgba(168, 73, 8, 0.095)',
  warnColor: '#a84908'
};

const PRINT_THEME_COLORS: ChartThemeColors = {
  isDark: false,
  textColor: '#0f172a',
  mutedColor: '#525252',
  gridColor: 'rgba(15, 23, 42, 0.08)',
  cardBg: '#ffffff',
  accentColor: '#1d4ed8',
  accentSoft: 'rgba(29, 78, 216, 0.1)',
  extraColor: '#047857',
  extraHover: '#059669',
  extraSoft: 'rgba(4, 120, 87, 0.16)',
  principalColor: '#1d4ed8',
  principalHover: '#2563eb',
  interestColor: '#be123c',
  interestHover: '#9f1239',
  interestSoft: 'rgba(190, 18, 60, 0.12)',
  baselineColor: '#64748b',
  pinnedColor: '#6d28d9',
  cyanColor: '#0e7490',
  warnSoft: 'rgba(180, 83, 9, 0.09)',
  warnColor: '#b45309'
};

/** Returns the color matching each Prada Milestone Horizons jewel marker. */
export const getMilestoneColor = (key: MilestoneData['key'], colors: ChartThemeColors): string => {
  switch (key) {
    case 'term':
      return colors.accentColor;
    case 'tipping-extra':
      return colors.cyanColor;
    case 'tipping':
      return colors.extraColor;
    case 'half':
      return colors.warnColor;
    case 'free':
      return colors.extraColor;
  }
};

export const getThemeColors = (): ChartThemeColors => {
  // In print mode, always produce pristine high-contrast white-paper output
  if (forcePrintLightMode || (typeof window !== 'undefined' && Boolean(window.matchMedia?.('print')?.matches))) {
    return PRINT_THEME_COLORS;
  }

  let isDark = false;
  if (typeof window !== 'undefined') {
    const attr = document.documentElement.getAttribute('data-theme');
    if (attr === 'dark') {
      isDark = true;
    } else if (attr === 'light') {
      isDark = false;
    } else {
      isDark =
        Boolean(window.matchMedia?.('(prefers-color-scheme: dark)')?.matches) ||
        document.documentElement.classList.contains('dark');
    }
  }

  return isDark ? DARK_THEME_COLORS : LIGHT_THEME_COLORS;
};

/**
 * Calculates human-friendly round tick intervals (e.g. 20k, 50k, 100k, 200k).
 */
export const getNiceTicks = (maxValue: number, maxTicks = 5): number[] => {
  if (!Number.isFinite(maxValue) || maxValue <= 0) return [0];
  const safeMaxTicks = Math.max(2, Math.round(maxTicks));
  const roughStep = maxValue / (safeMaxTicks - 1);
  const magnitude = Math.pow(10, Math.floor(Math.log10(roughStep)));
  const normalized = roughStep / magnitude;

  let rawStep: number;
  if (normalized < 1.5) rawStep = 1 * magnitude;
  else if (normalized < 3) rawStep = 2 * magnitude;
  else if (normalized < 7) rawStep = 5 * magnitude;
  else rawStep = 10 * magnitude;
  const step = Math.max(1, Math.round(rawStep));

  const ticks: number[] = [];
  for (let val = 0; val <= maxValue + step * 0.05; val += step) {
    ticks.push(Math.round(val));
  }
  if (ticks.length > 0 && ticks[ticks.length - 1]! < maxValue) {
    ticks.push(ticks[ticks.length - 1]! + step);
  }
  return ticks;
};

/**
 * Formats compact numbers for axis labels (e.g. $20k, $40k, $600k, $1.2M, -$50k).
 */
export const formatCompactMoney = (val: number, country: Country = 'CA'): string => {
  const r = REGIONS[country] || REGIONS.CA;
  const sym = r.currency === 'GBP' ? '£' : '$';
  if (!Number.isFinite(val)) return `${sym}0`;
  const abs = Math.abs(val);
  if (abs < 0.5) return `${sym}0`;
  const sign = val < 0 ? '−' : '';

  if (abs >= 999_950) {
    const m = Math.round((abs / 1_000_000) * 10) / 10;
    return `${sign}${sym}${m % 1 === 0 ? m.toFixed(0) : m.toFixed(1)}M`;
  }
  if (abs >= 999.5) {
    const k = Math.round((abs / 1_000) * 10) / 10;
    return `${sign}${sym}${k % 1 === 0 ? k.toFixed(0) : k.toFixed(1)}k`;
  }
  return `${sign}${sym}${Math.round(abs)}`;
};

/**
 * Initializes a canvas for HiDPI/Retina screens without reallocating backing stores when size is unchanged.
 */
export const initHiDpiCanvas = (
  canvas: HTMLCanvasElement,
  width: number,
  height: number
): CanvasRenderingContext2D | null => {
  const isPrint =
    forcePrintLightMode || (typeof window !== 'undefined' && Boolean(window.matchMedia?.('print')?.matches));
  const baseDpr = typeof window !== 'undefined' ? window.devicePixelRatio || 2 : 2;
  const dpr = isPrint ? Math.max(baseDpr, 2) : baseDpr;
  const targetW = Math.max(1, Math.round(width * dpr));
  const targetH = Math.max(1, Math.round(height * dpr));
  const cssW = `${width}px`;
  const cssH = `${height}px`;
  if (canvas.width !== targetW || canvas.height !== targetH) {
    canvas.width = targetW;
    canvas.height = targetH;
  }
  if (canvas.style.width !== cssW) canvas.style.width = cssW;
  if (canvas.style.height !== cssH) canvas.style.height = cssH;

  const ctx = canvas.getContext('2d');
  if (ctx) {
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.globalAlpha = 1;
    ctx.setLineDash([]);
  }
  return ctx;
};

export interface ChartPadding {
  top: number;
  right: number;
  bottom: number;
  left: number;
}

export interface ChartDims {
  width: number;
  height: number;
  padding: ChartPadding;
  plotWidth: number;
  plotHeight: number;
}

/** Dashed horizontal grid lines with money labels on the left axis. */
export const drawMoneyGrid = (
  ctx: CanvasRenderingContext2D,
  dims: ChartDims,
  colors: ChartThemeColors,
  ticks: number[],
  maxY: number,
  country: Country
) => {
  ctx.save();
  ctx.strokeStyle = colors.gridColor;
  ctx.lineWidth = 1;
  ctx.setLineDash([4, 4]);
  ctx.font = font(11);
  ctx.textAlign = 'right';
  const maxLabelWidth = Math.max(24, dims.padding.left - 12);
  const useFullLabels =
    dims.width > 480 &&
    ticks.every((v) => ctx.measureText(formatMoney(v, country, false)).width <= maxLabelWidth);
  ticks.forEach((v) => {
    const y = dims.padding.top + dims.plotHeight - (v / maxY) * dims.plotHeight;
    ctx.beginPath();
    ctx.moveTo(dims.padding.left, y);
    ctx.lineTo(dims.padding.left + dims.plotWidth, y);
    ctx.stroke();
    ctx.fillStyle = colors.mutedColor;
    const label = useFullLabels ? formatMoney(v, country, false) : formatCompactMoney(v, country);
    ctx.fillText(label, dims.padding.left - 8, y + 4, maxLabelWidth);
  });
  ctx.restore();
};

/** "Now · 5y · 10y…" labels along the bottom axis. */
export const drawYearAxis = (
  ctx: CanvasRenderingContext2D,
  dims: ChartDims,
  colors: ChartThemeColors,
  maxYears: number
) => {
  const getX = (t: number) => dims.padding.left + (t / maxYears) * dims.plotWidth;
  let step = maxYears < 2 ? 0.5 : maxYears <= 10 ? 1 : maxYears <= 20 ? 2 : 5;
  const minTickPx = 30;
  while (maxYears > 0 && (step / maxYears) * dims.plotWidth < minTickPx && step < maxYears) {
    step = step < 1 ? 1 : step < 2 ? 2 : step < 5 ? 5 : step + 5;
  }
  ctx.save();
  ctx.fillStyle = colors.mutedColor;
  ctx.font = font(11);
  ctx.textAlign = 'center';
  for (let t = 0; t <= maxYears + 1e-9; t += step) {
    const label = t === 0 ? 'Now' : `${Number(t.toFixed(1))}y`;
    ctx.fillText(label, getX(t), dims.padding.top + dims.plotHeight + 20);
  }
  ctx.restore();
};

export const drawEmptyState = (
  ctx: CanvasRenderingContext2D,
  dims: { width: number; height: number },
  message: string,
  colors: ChartThemeColors = getThemeColors()
) => {
  ctx.fillStyle = colors.mutedColor;
  ctx.font = font(14);
  ctx.textAlign = 'center';
  ctx.fillText(message, dims.width / 2, dims.height / 2);
};

/** Pill-shaped label drawn on the canvas (used for markers like "You" and "Tipping point"). */
export const drawPill = (
  ctx: CanvasRenderingContext2D,
  text: string,
  x: number,
  y: number,
  bg: string,
  fg: string,
  dims: ChartDims
) => {
  ctx.save();
  ctx.font = font(11, 600);
  const w = ctx.measureText(text).width + 12;
  const h = 18;
  let left = x - w / 2;
  left = Math.max(dims.padding.left, Math.min(left, dims.padding.left + dims.plotWidth - w));
  const top = Math.max(2, y - h);
  ctx.fillStyle = bg;
  ctx.beginPath();
  ctx.roundRect(left, top, w, h, 9);
  ctx.fill();
  ctx.fillStyle = fg;
  ctx.textAlign = 'center';
  ctx.fillText(text, left + w / 2, top + 13);
  ctx.restore();
};
