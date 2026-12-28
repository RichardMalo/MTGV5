/**
 * TrueWealth — Shared Retina/HiDPI Canvas chart utilities (theme tokens, ticks, axes, pills).
 */

import { CurrencyCode, WealthAnalysis } from '../core/types.js';
import { wlthFormatCompactMoney, wlthFormatMoney } from '../core/format.js';
import type { MilestoneKey } from '../core/scenarios.js';

export const WLTH_FONT_STACK = '-apple-system, BlinkMacSystemFont, "SF Pro Text", "Segoe UI", Roboto, sans-serif';
export const wlthFont = (size: number, weight: number | string = 400) => `${weight} ${size}px ${WLTH_FONT_STACK}`;

export const wlthPrefersReducedMotion = (): boolean =>
  typeof window !== 'undefined' && Boolean(window.matchMedia?.('(prefers-reduced-motion: reduce)')?.matches);

export type WlthThemeLevel = 1 | 2 | 3 | 4 | 5;

export interface WlthChartThemeColors {
  level: WlthThemeLevel;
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

// Polyfill roundRect for older browsers (handles negative dimensions, 1-4 radii, and clamps >= 0)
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
    let rTL = 0;
    let rTR = 0;
    let rBR = 0;
    let rBL = 0;
    if (typeof radii === 'number') {
      rTL = rTR = rBR = rBL = clampR(radii);
    } else if (Array.isArray(radii)) {
      if (radii.length === 1) {
        rTL = rTR = rBR = rBL = clampR(radii[0]);
      } else if (radii.length === 2) {
        rTL = rBR = clampR(radii[0]);
        rTR = rBL = clampR(radii[1]);
      } else if (radii.length === 3) {
        rTL = clampR(radii[0]);
        rTR = rBL = clampR(radii[1]);
        rBR = clampR(radii[2]);
      } else if (radii.length >= 4) {
        rTL = clampR(radii[0]);
        rTR = clampR(radii[1]);
        rBR = clampR(radii[2]);
        rBL = clampR(radii[3]);
      }
    }
    this.moveTo(x0 + rTL, y0);
    this.lineTo(x0 + absW - rTR, y0);
    if (rTR > 0) this.arcTo(x0 + absW, y0, x0 + absW, y0 + rTR, rTR);
    this.lineTo(x0 + absW, y0 + absH - rBR);
    if (rBR > 0) this.arcTo(x0 + absW, y0 + absH, x0 + absW - rBR, y0 + absH, rBR);
    this.lineTo(x0 + rBL, y0 + absH);
    if (rBL > 0) this.arcTo(x0, y0 + absH, x0, y0 + absH - rBL, rBL);
    this.lineTo(x0, y0 + rTL);
    if (rTL > 0) this.arcTo(x0, y0, x0 + rTL, y0, rTL);
    this.closePath();
    return this;
  };
}

let wlthForcePrintLightMode = false;

export const wlthSetPrintLightMode = (active: boolean) => {
  wlthForcePrintLightMode = active;
};

export const wlthIsPrintMode = (): boolean =>
  wlthForcePrintLightMode || (typeof window !== 'undefined' && Boolean(window.matchMedia?.('print')?.matches));

const WLTH_THEME_PALETTES: Record<WlthThemeLevel, WlthChartThemeColors> = {
  // Scale 1 · Alabaster (Original Crisp Porcelain Light)
  1: {
    level: 1,
    isDark: false,
    textColor: '#0f172a',
    mutedColor: '#525f72',
    gridColor: 'rgba(15, 23, 42, 0.065)',
    cardBg: '#ffffff',
    growthColor: '#046c4e',
    growthHover: '#10b981',
    growthSoft: 'rgba(5, 150, 105, 0.14)',
    growthTop: 'rgba(5, 150, 105, 0.24)',
    growthBottom: 'rgba(5, 150, 105, 0.02)',
    contribColor: '#1d4ed8',
    contribHover: '#2563eb',
    contribSoft: 'rgba(29, 78, 216, 0.13)',
    contribTop: 'rgba(29, 78, 216, 0.22)',
    contribBottom: 'rgba(29, 78, 216, 0.03)',
    principalColor: '#4338ca',
    principalHover: '#4f46e5',
    principalSoft: 'rgba(67, 56, 202, 0.14)',
    lossColor: '#be123c',
    lossHover: '#9f1239',
    lossSoft: 'rgba(190, 18, 60, 0.12)',
    accentColor: '#1d4ed8',
    baselineColor: '#525f72',
    pinnedColor: '#6d28d9',
    cyanColor: '#09586e',
    warnColor: '#9a4306',
    warnSoft: 'rgba(154, 67, 6, 0.1)',
    histBandFill: 'rgba(5, 150, 105, 0.09)',
    histBandStroke: 'rgba(5, 150, 105, 0.28)'
  },
  // Scale 2 · Pietra (Prada 2/10 Architectural Mineral Gray)
  2: {
    level: 2,
    isDark: false,
    textColor: '#0f172a',
    mutedColor: '#3b4452',
    gridColor: 'rgba(15, 23, 42, 0.1)',
    cardBg: '#dfe1e4',
    growthColor: '#03543c',
    growthHover: '#046c4e',
    growthSoft: 'rgba(4, 108, 78, 0.16)',
    growthTop: 'rgba(4, 108, 78, 0.26)',
    growthBottom: 'rgba(4, 108, 78, 0.03)',
    contribColor: '#173da6',
    contribHover: '#1d4ed8',
    contribSoft: 'rgba(23, 61, 166, 0.15)',
    contribTop: 'rgba(23, 61, 166, 0.24)',
    contribBottom: 'rgba(23, 61, 166, 0.03)',
    principalColor: '#3730a3',
    principalHover: '#4338ca',
    principalSoft: 'rgba(55, 48, 163, 0.16)',
    lossColor: '#951032',
    lossHover: '#881337',
    lossSoft: 'rgba(155, 17, 54, 0.13)',
    accentColor: '#173da6',
    baselineColor: '#3b4452',
    pinnedColor: '#5b21b6',
    cyanColor: '#074b5e',
    warnColor: '#7c3404',
    warnSoft: 'rgba(124, 52, 4, 0.11)',
    histBandFill: 'rgba(4, 108, 78, 0.11)',
    histBandStroke: 'rgba(4, 108, 78, 0.32)'
  },
  // Scale 3 · Argilla (Architectural Smoked Pewter / Mid-Tone Stone)
  3: {
    level: 3,
    isDark: false,
    textColor: '#080c14',
    mutedColor: '#222b3a',
    gridColor: 'rgba(8, 12, 20, 0.14)',
    cardBg: '#b4b8c0',
    growthColor: '#013c2b',
    growthHover: '#024c36',
    growthSoft: 'rgba(2, 76, 54, 0.2)',
    growthTop: 'rgba(2, 76, 54, 0.3)',
    growthBottom: 'rgba(2, 76, 54, 0.04)',
    contribColor: '#0c246b',
    contribHover: '#133499',
    contribSoft: 'rgba(12, 36, 107, 0.18)',
    contribTop: 'rgba(12, 36, 107, 0.26)',
    contribBottom: 'rgba(12, 36, 107, 0.04)',
    principalColor: '#23206b',
    principalHover: '#312e81',
    principalSoft: 'rgba(35, 32, 107, 0.2)',
    lossColor: '#760a24',
    lossHover: '#8e0c2d',
    lossSoft: 'rgba(118, 10, 36, 0.16)',
    accentColor: '#0c246b',
    baselineColor: '#222b3a',
    pinnedColor: '#3b1378',
    cyanColor: '#043948',
    warnColor: '#5c2402',
    warnSoft: 'rgba(92, 36, 2, 0.14)',
    histBandFill: 'rgba(2, 76, 54, 0.14)',
    histBandStroke: 'rgba(2, 76, 54, 0.38)'
  },
  // Scale 4 · Graphite (Tailored Anthracite Charcoal)
  4: {
    level: 4,
    isDark: true,
    textColor: '#f3f5f9',
    mutedColor: '#c8d1e0',
    gridColor: 'rgba(255, 255, 255, 0.11)',
    cardBg: '#3c4252',
    growthColor: '#86efac',
    growthHover: '#a7f3d0',
    growthSoft: 'rgba(69, 223, 168, 0.2)',
    growthTop: 'rgba(69, 223, 168, 0.34)',
    growthBottom: 'rgba(69, 223, 168, 0.04)',
    contribColor: '#c4deff',
    contribHover: '#dbeafe',
    contribSoft: 'rgba(124, 181, 255, 0.2)',
    contribTop: 'rgba(124, 181, 255, 0.32)',
    contribBottom: 'rgba(124, 181, 255, 0.04)',
    principalColor: '#dbe2ff',
    principalHover: '#eef2ff',
    principalSoft: 'rgba(165, 180, 252, 0.22)',
    lossColor: '#ffc2ce',
    lossHover: '#ffd9e0',
    lossSoft: 'rgba(255, 142, 163, 0.18)',
    accentColor: '#c4deff',
    baselineColor: '#c8d1e0',
    pinnedColor: '#e2d9ff',
    cyanColor: '#a5f3fc',
    warnColor: '#fde68a',
    warnSoft: 'rgba(252, 211, 77, 0.14)',
    histBandFill: 'rgba(69, 223, 168, 0.13)',
    histBandStroke: 'rgba(69, 223, 168, 0.36)'
  },
  // Scale 5 · Obsidian (Original Midnight Dark)
  5: {
    level: 5,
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
  }
};

const WLTH_PRINT_THEME_COLORS: WlthChartThemeColors = {
  level: 1,
  isDark: false,
  textColor: '#0f172a',
  mutedColor: '#525252',
  gridColor: 'rgba(15, 23, 42, 0.08)',
  cardBg: '#ffffff',
  growthColor: '#047857',
  growthHover: '#059669',
  growthSoft: 'rgba(4, 120, 87, 0.16)',
  growthTop: 'rgba(4, 120, 87, 0.24)',
  growthBottom: 'rgba(4, 120, 87, 0.02)',
  contribColor: '#1d4ed8',
  contribHover: '#2563eb',
  contribSoft: 'rgba(29, 78, 216, 0.14)',
  contribTop: 'rgba(29, 78, 216, 0.22)',
  contribBottom: 'rgba(29, 78, 216, 0.03)',
  principalColor: '#4338ca',
  principalHover: '#4f46e5',
  principalSoft: 'rgba(67, 56, 202, 0.16)',
  lossColor: '#be123c',
  lossHover: '#9f1239',
  lossSoft: 'rgba(190, 18, 60, 0.12)',
  accentColor: '#1d4ed8',
  baselineColor: '#64748b',
  pinnedColor: '#6d28d9',
  cyanColor: '#0e7490',
  warnColor: '#b45309',
  warnSoft: 'rgba(180, 83, 9, 0.09)',
  histBandFill: 'rgba(4, 120, 87, 0.09)',
  histBandStroke: 'rgba(4, 120, 87, 0.28)'
};

export const wlthGetMilestoneColor = (key: MilestoneKey, colors: WlthChartThemeColors): string => {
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

export const wlthGetThemeColors = (): WlthChartThemeColors => {
  if (typeof window === 'undefined' || typeof document === 'undefined') {
    return WLTH_THEME_PALETTES[2];
  }
  if (wlthForcePrintLightMode || window.matchMedia?.('print')?.matches) {
    return WLTH_PRINT_THEME_COLORS;
  }
  const levelAttr = document.documentElement.getAttribute('data-theme-level');
  if (levelAttr === '1' || levelAttr === '2' || levelAttr === '3' || levelAttr === '4' || levelAttr === '5') {
    return WLTH_THEME_PALETTES[Number(levelAttr) as WlthThemeLevel];
  }
  const attr = document.documentElement.getAttribute('data-theme');
  if (attr === 'dark') return WLTH_THEME_PALETTES[5];
  if (attr === 'light') return WLTH_THEME_PALETTES[2];
  const isDark =
    Boolean(window.matchMedia?.('(prefers-color-scheme: dark)')?.matches) ||
    document.documentElement.classList.contains('dark');
  return isDark ? WLTH_THEME_PALETTES[5] : WLTH_THEME_PALETTES[2];
};

/** Computes clean round axis ticks (supports $100 to $100M+). */
export const wlthGetNiceTicks = (maxValue: number, maxTicks = 5): number[] => {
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
export const wlthInitHiDpiCanvas = (
  canvas: HTMLCanvasElement,
  width: number,
  height: number
): CanvasRenderingContext2D | null => {
  const rawDpr = typeof window !== 'undefined' ? window.devicePixelRatio || 2 : 2;
  const dpr = Math.min(3, Math.max(2, rawDpr));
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

export interface WlthChartPadding {
  top: number;
  right: number;
  bottom: number;
  left: number;
}

export interface WlthChartDims {
  width: number;
  height: number;
  padding: WlthChartPadding;
  plotWidth: number;
  plotHeight: number;
}

/** Dashed horizontal grid lines with smart compact or full money labels on the left Y-axis. */
export const wlthDrawMoneyGrid = (
  ctx: CanvasRenderingContext2D,
  dims: WlthChartDims,
  colors: WlthChartThemeColors,
  ticks: number[],
  maxY: number,
  currency: CurrencyCode
) => {
  ctx.save();
  ctx.strokeStyle = colors.gridColor;
  ctx.lineWidth = 1;
  ctx.setLineDash([4, 4]);
  ctx.font = wlthFont(11, 500);
  ctx.textAlign = 'right';
  const maxLabelWidth = Math.max(24, dims.padding.left - 12);
  const useCompact =
    dims.width < 520 ||
    maxY >= 1_000_000 ||
    ticks.some((v) => ctx.measureText(wlthFormatMoney(v, currency, false)).width > maxLabelWidth);
  ticks.forEach((v) => {
    const y = dims.padding.top + dims.plotHeight - (v / maxY) * dims.plotHeight;
    ctx.beginPath();
    ctx.moveTo(dims.padding.left, y);
    ctx.lineTo(dims.padding.left + dims.plotWidth, y);
    ctx.stroke();
    ctx.fillStyle = colors.mutedColor;
    const label = useCompact ? wlthFormatCompactMoney(v, currency) : wlthFormatMoney(v, currency, false);
    ctx.fillText(label, dims.padding.left - 8, y + 4, maxLabelWidth);
  });
  ctx.restore();
};

/** Draws smart non-colliding X-axis ticks (Age 18 · Age 25 ... in age mode, or 2026 · 2036 ... in date mode). */
export const drawHorizonAxis = (
  ctx: CanvasRenderingContext2D,
  dims: WlthChartDims,
  colors: WlthChartThemeColors,
  a: WealthAnalysis,
  maxYears: number,
  axisStartAge?: number
) => {
  const getX = (t: number) => dims.padding.left + (t / Math.max(1e-6, maxYears)) * dims.plotWidth;
  const maxLabels = Math.max(3, Math.floor(dims.plotWidth / (dims.width < 460 ? 54 : 68)));
  const rawStep = maxYears / maxLabels;
  const step =
    maxYears < 2
      ? maxYears / Math.min(4, Math.max(2, maxLabels))
      : rawStep <= 1
        ? 1
        : rawStep <= 2
          ? 2
          : rawStep <= 5
            ? 5
            : rawStep <= 10
              ? 10
              : rawStep <= 15
                ? 15
                : 20;

  ctx.save();
  ctx.fillStyle = colors.mutedColor;
  ctx.font = wlthFont(11, 500);
  ctx.textAlign = 'center';

  const startDate = a.plan.startDate;
  const matchesPlan = Math.abs(maxYears - a.plan.horizonYears) < 1e-4;
  const startUtc = Date.UTC(startDate.getFullYear(), startDate.getMonth(), startDate.getDate());
  const axisEndUtc = matchesPlan
    ? Date.UTC(a.plan.endDate.getFullYear(), a.plan.endDate.getMonth(), a.plan.endDate.getDate())
    : Math.round(startUtc + maxYears * 365.2425 * 86_400_000);
  const isAge = a.inputs.mode === 'age';
  const baseAge = axisStartAge ?? a.inputs.startAge;
  const shortMonths = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

  const dateAt = (t: number): Date => {
    if (matchesPlan && Math.abs(t - maxYears) < 1e-6) return a.plan.endDate;
    if (t <= 1e-6 || maxYears <= 0) return startDate;
    const frac = Math.max(0, Math.min(1, t / maxYears));
    const utc = new Date(Math.round(startUtc + frac * (axisEndUtc - startUtc)));
    return new Date(utc.getUTCFullYear(), utc.getUTCMonth(), utc.getUTCDate());
  };

  const formatTick = (t: number): string => {
    if (isAge) {
      const ageVal = Math.round((baseAge + t) * 10) / 10;
      const ageStr = ageVal % 1 === 0 ? ageVal.toFixed(0) : ageVal.toFixed(1);
      return t === 0 || dims.width >= 480 ? `Age ${ageStr}` : ageStr;
    }
    const d = dateAt(t);
    if (maxYears < 0.33) {
      return `${shortMonths[d.getMonth()]} ${d.getDate()}`;
    }
    if (maxYears < 2) {
      return `${shortMonths[d.getMonth()]} '${String(d.getFullYear()).slice(-2)}`;
    }
    const calYr = d.getFullYear();
    return dims.width < 420 && t > 0 ? `'${String(calYr).slice(-2)}` : String(calYr);
  };

  let lastDrawnX = -Infinity;
  let lastDrawnLabel = '';
  const minGap = dims.width < 460 ? 44 : 56;
  const endX = getX(maxYears);
  const endLabel = formatTick(maxYears);

  for (let t = 0; t <= maxYears + 1e-9; t += step) {
    const x = getX(t);
    const isFinal = Math.abs(t - maxYears) < 1e-6;
    const tooCloseToEnd = !isFinal && endX - x < minGap * 0.85;
    if (tooCloseToEnd) continue;
    const label = formatTick(t);
    if (label === lastDrawnLabel) continue;
    if (!isFinal && label === endLabel) continue;
    if (x - lastDrawnX >= minGap || t === 0) {
      ctx.fillText(label, x, dims.padding.top + dims.plotHeight + 22);
      lastDrawnX = x;
      lastDrawnLabel = label;
    }
  }

  // Always draw exact final horizon tick (unless already drawn with the same label)
  if (endX - lastDrawnX >= minGap * 0.65 && endLabel !== lastDrawnLabel) {
    ctx.fillStyle = colors.textColor;
    ctx.font = wlthFont(11, 600);
    ctx.fillText(endLabel, endX, dims.padding.top + dims.plotHeight + 22);
  }

  ctx.restore();
};

export const wlthDrawEmptyState = (
  ctx: CanvasRenderingContext2D,
  dims: { width: number; height: number },
  message: string,
  colors: WlthChartThemeColors = wlthGetThemeColors()
) => {
  ctx.fillStyle = colors.mutedColor;
  ctx.font = wlthFont(14, 500);
  ctx.textAlign = 'center';
  ctx.fillText(message, dims.width / 2, dims.height / 2);
};

/** Pill-shaped callout drawn directly on the canvas (e.g. "You", "Crossover", milestone jewels). */
export const wlthDrawPill = (
  ctx: CanvasRenderingContext2D,
  text: string,
  x: number,
  y: number,
  bg: string,
  fg: string,
  dims: WlthChartDims
) => {
  ctx.save();
  ctx.font = wlthFont(10.5, 600);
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
  dims: WlthChartDims,
  colors: WlthChartThemeColors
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
