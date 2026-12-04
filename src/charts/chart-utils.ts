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
    let rTopLeft = 0;
    let rTopRight = 0;
    let rBottomRight = 0;
    let rBottomLeft = 0;

    if (typeof radii === 'number') {
      rTopLeft = rTopRight = rBottomRight = rBottomLeft = Math.min(radii, w / 2, h / 2);
    } else if (Array.isArray(radii)) {
      if (radii.length === 1) {
        rTopLeft = rTopRight = rBottomRight = rBottomLeft = Math.min(radii[0] || 0, w / 2, h / 2);
      } else if (radii.length === 2) {
        rTopLeft = rBottomRight = Math.min(radii[0] || 0, w / 2, h / 2);
        rTopRight = rBottomLeft = Math.min(radii[1] || 0, w / 2, h / 2);
      } else if (radii.length === 4) {
        rTopLeft = Math.min(radii[0] || 0, w / 2, h / 2);
        rTopRight = Math.min(radii[1] || 0, w / 2, h / 2);
        rBottomRight = Math.min(radii[2] || 0, w / 2, h / 2);
        rBottomLeft = Math.min(radii[3] || 0, w / 2, h / 2);
      }
    }

    this.moveTo(x + rTopLeft, y);
    this.lineTo(x + w - rTopRight, y);
    if (rTopRight > 0) this.arcTo(x + w, y, x + w, y + rTopRight, rTopRight);
    this.lineTo(x + w, y + h - rBottomRight);
    if (rBottomRight > 0) this.arcTo(x + w, y + h, x + w - rBottomRight, y + h, rBottomRight);
    this.lineTo(x + rBottomLeft, y + h);
    if (rBottomLeft > 0) this.arcTo(x, y + h, x, y + h - rBottomLeft, rBottomLeft);
    this.lineTo(x, y + rTopLeft);
    if (rTopLeft > 0) this.arcTo(x, y, x + rTopLeft, y, rTopLeft);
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
  mutedColor: '#64748b',
  gridColor: 'rgba(15, 23, 42, 0.06)',
  cardBg: '#ffffff',
  accentColor: '#2563eb',
  accentSoft: 'rgba(37, 99, 235, 0.1)',
  extraColor: '#059669',
  extraHover: '#10b981',
  extraSoft: 'rgba(5, 150, 105, 0.16)',
  principalColor: '#2563eb',
  principalHover: '#3b82f6',
  interestColor: '#e11d48',
  interestHover: '#be123c',
  interestSoft: 'rgba(225, 29, 72, 0.12)',
  baselineColor: '#64748b',
  pinnedColor: '#7c3aed',
  cyanColor: '#0891b2',
  warnSoft: 'rgba(217, 119, 6, 0.09)',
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
      return colors.isDark ? '#34d399' : '#10b981';
  }
};

export const getThemeColors = (): ChartThemeColors => {
  let isDark = false;
  if (typeof window !== 'undefined') {
    // In print mode, always produce pristine high-contrast light mode output
    if (forcePrintLightMode || window.matchMedia?.('print')?.matches) {
      isDark = false;
    } else {
      const attr = document.documentElement.getAttribute('data-theme');
      if (attr === 'dark') {
        isDark = true;
      } else if (attr === 'light') {
        isDark = false;
      } else {
        isDark =
          window.matchMedia('(prefers-color-scheme: dark)').matches ||
          document.documentElement.classList.contains('dark');
      }
    }
  }

  return isDark ? DARK_THEME_COLORS : LIGHT_THEME_COLORS;
};

/**
 * Calculates human-friendly round tick intervals (e.g. 20k, 50k, 100k, 200k).
 */
export const getNiceTicks = (maxValue: number, maxTicks = 5): number[] => {
  if (maxValue <= 0) return [0];
  const roughStep = maxValue / (maxTicks - 1);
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
  const dpr = typeof window !== 'undefined' ? window.devicePixelRatio || 2 : 2;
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
  ticks.forEach((v) => {
    const y = dims.padding.top + dims.plotHeight - (v / maxY) * dims.plotHeight;
    ctx.beginPath();
    ctx.moveTo(dims.padding.left, y);
    ctx.lineTo(dims.padding.left + dims.plotWidth, y);
    ctx.stroke();
    ctx.fillStyle = colors.mutedColor;
    const label = dims.width > 480 ? formatMoney(v, country, false) : formatCompactMoney(v, country);
    ctx.fillText(label, dims.padding.left - 8, y + 4);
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
  const step = maxYears < 2 ? 0.5 : maxYears <= 10 ? 1 : maxYears <= 20 ? 2 : 5;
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
