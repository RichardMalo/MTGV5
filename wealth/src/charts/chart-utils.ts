/**
 * TrueWealth — Shared Retina/HiDPI Canvas chart utilities (theme tokens, ticks, axes, pills).
 */

import { CurrencyCode, WealthAnalysis } from '../core/types.js';
import { formatCompactMoney, formatMoney } from '../core/format.js';
import type { MilestoneKey } from '../core/scenarios.js';

export const FONT_STACK = '-apple-system, BlinkMacSystemFont, "SF Pro Text", "Segoe UI", Roboto, sans-serif';
export const font = (size: number, weight: number | string = 400) => `${weight} ${size}px ${FONT_STACK}`;

export const prefersReducedMotion = (): boolean =>
  typeof window !== 'undefined' && Boolean(window.matchMedia?.('(prefers-reduced-motion: reduce)')?.matches);

export interface ChartThemeColors {
  isDark: boolean;
  textColor: string;
  mutedColor: string;
  gridColor: string;
  cardBg: string;
  /** Primary emerald growth color */
  growthColor: string;
  growthHover: string;
  growthSoft: string;
  growthTop: string;
  growthBottom: string;
  /** Sapphire contribution color */
  contribColor: string;
  contribHover: string;
  contribSoft: string;
  contribTop: string;
  contribBottom: string;
  /** Deep slate/indigo starting principal color */
  principalColor: string;
  principalHover: string;
  principalSoft: string;
  /** Coral warning / cost-of-waiting / fee drag color */
  lossColor: string;
  lossHover: string;
  lossSoft: string;
  /** Accent / baseline / pinned / jewel colors */
  accentColor: string;
  baselineColor: string;
  pinnedColor: string;
  cyanColor: string;
  warnColor: string;
  warnSoft: string;
  histBandFill: string;
  histBandStroke: string;
}

// Polyfill roundRect for older browsers
if (typeof CanvasRenderingContext2D !== 'undefined' && !CanvasRenderingContext2D.prototype.roundRect) {
  CanvasRenderingContext2D.prototype.roundRect = function (
    this: CanvasRenderingContext2D,
    x: number,
    y: number,
    w: number,
    h: number,
    radii?: number | number[]
  ) {
    let rTL = 0;
    let rTR = 0;
    let rBR = 0;
    let rBL = 0;
    if (typeof radii === 'number') {
      rTL = rTR = rBR = rBL = Math.min(radii, w / 2, h / 2);
    } else if (Array.isArray(radii)) {
      if (radii.length === 1) {
        rTL = rTR = rBR = rBL = Math.min(radii[0] || 0, w / 2, h / 2);
      } else if (radii.length === 2) {
        rTL = rBR = Math.min(radii[0] || 0, w / 2, h / 2);
        rTR = rBL = Math.min(radii[1] || 0, w / 2, h / 2);
      } else if (radii.length === 4) {
        rTL = Math.min(radii[0] || 0, w / 2, h / 2);
        rTR = Math.min(radii[1] || 0, w / 2, h / 2);
        rBR = Math.min(radii[2] || 0, w / 2, h / 2);
        rBL = Math.min(radii[3] || 0, w / 2, h / 2);
      }
    }
    this.moveTo(x + rTL, y);
    this.lineTo(x + w - rTR, y);
    if (rTR > 0) this.arcTo(x + w, y, x + w, y + rTR, rTR);
    this.lineTo(x + w, y + h - rBR);
    if (rBR > 0) this.arcTo(x + w, y + h, x + w - rBR, y + h, rBR);
    this.lineTo(x + rBL, y + h);
    if (rBL > 0) this.arcTo(x, y + h, x, y + h - rBL, rBL);
    this.lineTo(x, y + rTL);
    if (rTL > 0) this.arcTo(x, y, x + rTL, y, rTL);
    return this;
  };
}

let forcePrintLightMode = false;

export const setPrintLightMode = (active: boolean) => {
  forcePrintLightMode = active;
};

const DARK_THEME_COLORS: ChartThemeColors = {
  isDark: true,
  textColor: '#f1f5f9',
  mutedColor: '#94a3b8',
  gridColor: 'rgba(255, 255, 255, 0.07)',
  cardBg: '#11141c',
  growthColor: '#34d399',
  growthHover: '#6ee7b7',
  growthSoft: 'rgba(52, 211, 153, 0.22)',
  growthTop: 'rgba(52, 211, 153, 0.34)',
  growthBottom: 'rgba(52, 211, 153, 0.03)',
  contribColor: '#60a5fa',
  contribHover: '#93c5fd',
  contribSoft: 'rgba(96, 165, 250, 0.22)',
  contribTop: 'rgba(96, 165, 250, 0.32)',
  contribBottom: 'rgba(96, 165, 250, 0.04)',
  principalColor: '#818cf8',
  principalHover: '#a5b4fc',
  principalSoft: 'rgba(129, 140, 248, 0.24)',
  lossColor: '#fb7185',
  lossHover: '#fda4af',
  lossSoft: 'rgba(251, 113, 133, 0.18)',
  accentColor: '#38bdf8',
  baselineColor: '#94a3b8',
  pinnedColor: '#a78bfa',
  cyanColor: '#22d3ee',
  warnColor: '#fbbf24',
  warnSoft: 'rgba(251, 191, 36, 0.14)',
  histBandFill: 'rgba(52, 211, 153, 0.11)',
  histBandStroke: 'rgba(52, 211, 153, 0.32)'
};

const LIGHT_THEME_COLORS: ChartThemeColors = {
  isDark: false,
  textColor: '#0f172a',
  mutedColor: '#64748b',
  gridColor: 'rgba(15, 23, 42, 0.065)',
  cardBg: '#ffffff',
  growthColor: '#059669',
  growthHover: '#10b981',
  growthSoft: 'rgba(5, 150, 105, 0.16)',
  growthTop: 'rgba(5, 150, 105, 0.26)',
  growthBottom: 'rgba(5, 150, 105, 0.02)',
  contribColor: '#2563eb',
  contribHover: '#3b82f6',
  contribSoft: 'rgba(37, 99, 235, 0.14)',
  contribTop: 'rgba(37, 99, 235, 0.22)',
  contribBottom: 'rgba(37, 99, 235, 0.03)',
  principalColor: '#4f46e5',
  principalHover: '#6366f1',
  principalSoft: 'rgba(79, 70, 229, 0.16)',
  lossColor: '#e11d48',
  lossHover: '#be123c',
  lossSoft: 'rgba(225, 29, 72, 0.12)',
  accentColor: '#2563eb',
  baselineColor: '#64748b',
  pinnedColor: '#7c3aed',
  cyanColor: '#0891b2',
  warnColor: '#d97706',
  warnSoft: 'rgba(217, 119, 6, 0.1)',
  histBandFill: 'rgba(5, 150, 105, 0.09)',
  histBandStroke: 'rgba(5, 150, 105, 0.28)'
};

export const getMilestoneColor = (key: MilestoneKey, colors: ChartThemeColors): string => {
  switch (key) {
    case 'crossover':
      return colors.cyanColor;
    case 'hundredk':
      return colors.contribColor;
    case 'halfgrowth':
      return colors.principalColor;
    case 'million':
      return colors.warnColor;
    case 'horizon':
      return colors.growthColor;
  }
};

export const getThemeColors = (): ChartThemeColors => {
  let isDark = false;
  if (typeof window !== 'undefined') {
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

/** Computes clean round axis ticks (supports $100 to $100M+). */
export const getNiceTicks = (maxValue: number, maxTicks = 5): number[] => {
  if (!Number.isFinite(maxValue) || maxValue <= 0) return [0, 100];
  const roughStep = maxValue / Math.max(1, maxTicks - 1);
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

/** Initializes a HiDPI/Retina canvas without reallocating backing store if unchanged. */
export const initHiDpiCanvas = (
  canvas: HTMLCanvasElement,
  width: number,
  height: number
): CanvasRenderingContext2D | null => {
  const dpr = typeof window !== 'undefined' ? Math.max(2, window.devicePixelRatio || 2) : 2;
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

/** Dashed horizontal grid lines with smart compact or full money labels on the left Y-axis. */
export const drawMoneyGrid = (
  ctx: CanvasRenderingContext2D,
  dims: ChartDims,
  colors: ChartThemeColors,
  ticks: number[],
  maxY: number,
  currency: CurrencyCode
) => {
  ctx.save();
  ctx.strokeStyle = colors.gridColor;
  ctx.lineWidth = 1;
  ctx.setLineDash([4, 4]);
  ctx.font = font(11, 500);
  ctx.textAlign = 'right';
  const useCompact = dims.width < 520 || maxY >= 1_000_000;
  ticks.forEach((v) => {
    const y = dims.padding.top + dims.plotHeight - (v / maxY) * dims.plotHeight;
    ctx.beginPath();
    ctx.moveTo(dims.padding.left, y);
    ctx.lineTo(dims.padding.left + dims.plotWidth, y);
    ctx.stroke();
    ctx.fillStyle = colors.mutedColor;
    const label = useCompact ? formatCompactMoney(v, currency) : formatMoney(v, currency, false);
    ctx.fillText(label, dims.padding.left - 8, y + 4);
  });
  ctx.restore();
};

/** Draws smart non-colliding X-axis ticks (Age 18 · Age 25 ... in age mode, or 2026 · 2036 ... in date mode). */
export const drawHorizonAxis = (
  ctx: CanvasRenderingContext2D,
  dims: ChartDims,
  colors: ChartThemeColors,
  a: WealthAnalysis,
  maxYears: number
) => {
  const getX = (t: number) => dims.padding.left + (t / Math.max(1e-6, maxYears)) * dims.plotWidth;
  const maxLabels = Math.max(3, Math.floor(dims.plotWidth / (dims.width < 460 ? 54 : 68)));
  const rawStep = maxYears / maxLabels;
  const step =
    rawStep <= 1 ? 1 : rawStep <= 2 ? 2 : rawStep <= 5 ? 5 : rawStep <= 10 ? 10 : rawStep <= 15 ? 15 : 20;

  ctx.save();
  ctx.fillStyle = colors.mutedColor;
  ctx.font = font(11, 500);
  ctx.textAlign = 'center';

  const startYear = a.plan.startDate.getFullYear();
  const isAge = a.inputs.mode === 'age';
  const baseAge = a.inputs.startAge;

  const formatTick = (t: number): string => {
    if (isAge) {
      const ageVal = Math.round((baseAge + t) * 10) / 10;
      const ageStr = ageVal % 1 === 0 ? ageVal.toFixed(0) : ageVal.toFixed(1);
      return t === 0 || dims.width >= 480 ? `Age ${ageStr}` : ageStr;
    }
    const calYr = Math.round(startYear + t);
    return dims.width < 420 && t > 0 ? `'${String(calYr).slice(-2)}` : String(calYr);
  };

  let lastDrawnX = -Infinity;
  const minGap = dims.width < 460 ? 44 : 56;
  const endX = getX(maxYears);

  for (let t = 0; t <= maxYears + 1e-9; t += step) {
    const x = getX(t);
    const tooCloseToEnd = t < maxYears - 1e-6 && endX - x < minGap * 0.85;
    if (tooCloseToEnd) continue;
    if (x - lastDrawnX >= minGap || t === 0) {
      ctx.fillText(formatTick(t), x, dims.padding.top + dims.plotHeight + 22);
      lastDrawnX = x;
    }
  }

  // Always draw exact final horizon tick
  if (endX - lastDrawnX >= minGap * 0.65) {
    ctx.fillStyle = colors.textColor;
    ctx.font = font(11, 600);
    ctx.fillText(formatTick(maxYears), endX, dims.padding.top + dims.plotHeight + 22);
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
  ctx.font = font(14, 500);
  ctx.textAlign = 'center';
  ctx.fillText(message, dims.width / 2, dims.height / 2);
};

/** Pill-shaped callout drawn directly on the canvas (e.g. "You", "Crossover", milestone jewels). */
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
  ctx.font = font(10.5, 600);
  const w = ctx.measureText(text).width + 14;
  const h = 19;
  let left = x - w / 2;
  left = Math.max(dims.padding.left, Math.min(left, dims.padding.left + dims.plotWidth - w));
  const top = Math.max(3, y - h);
  ctx.fillStyle = bg;
  ctx.beginPath();
  ctx.roundRect(left, top, w, h, 9.5);
  ctx.fill();
  ctx.fillStyle = fg;
  ctx.textAlign = 'center';
  ctx.fillText(text, left + w / 2, top + 13);
  ctx.restore();
};

export const drawGuideLine = (
  ctx: CanvasRenderingContext2D,
  x: number,
  dims: ChartDims,
  colors: ChartThemeColors
) => {
  ctx.save();
  ctx.strokeStyle = colors.isDark ? 'rgba(255, 255, 255, 0.35)' : 'rgba(15, 23, 42, 0.25)';
  ctx.lineWidth = 1;
  ctx.setLineDash([3, 3]);
  ctx.beginPath();
  ctx.moveTo(x, dims.padding.top);
  ctx.lineTo(x, dims.padding.top + dims.plotHeight);
  ctx.stroke();
  ctx.restore();
};

export const drawDot = (
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  color: string,
  ring: string,
  r = 5
) => {
  ctx.save();
  ctx.fillStyle = color;
  ctx.beginPath();
  ctx.arc(x, y, r, 0, Math.PI * 2);
  ctx.fill();
  ctx.strokeStyle = ring;
  ctx.lineWidth = 2;
  ctx.stroke();
  ctx.restore();
};

export const strokePolyline = (
  ctx: CanvasRenderingContext2D,
  pts: Array<[number, number]>,
  color: string,
  width: number,
  dash: number[] = []
) => {
  if (pts.length === 0) return;
  ctx.save();
  if (pts.length === 1) {
    const [x, y] = pts[0]!;
    ctx.fillStyle = color;
    ctx.beginPath();
    ctx.arc(x, y, Math.max(3, width * 1.3), 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
    return;
  }
  ctx.strokeStyle = color;
  ctx.lineWidth = width;
  ctx.lineJoin = 'round';
  ctx.lineCap = 'round';
  ctx.setLineDash(dash);
  ctx.beginPath();
  pts.forEach(([x, y], i) => (i === 0 ? ctx.moveTo(x, y) : ctx.lineTo(x, y)));
  ctx.stroke();
  ctx.restore();
};
