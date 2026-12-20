/**
 * True Mortgage Math — shared canvas chart utilities (theme, ticks, axes, HiDPI setup).
 */

import { Country } from '../core/types.js';
import { mtgCurrencySymbol, mtgFormatMoney } from '../core/format.js';
import type { MtgMilestoneData } from '../core/scenarios.js';

export const MTG_FONT_STACK = '-apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif';
export const mtgFont = (size: number, weight: number | string = 400) => `${weight} ${size}px ${MTG_FONT_STACK}`;

export const mtgPrefersReducedMotion = (): boolean =>
  typeof window !== 'undefined' && Boolean(window.matchMedia?.('(prefers-reduced-motion: reduce)')?.matches);

export type MtgThemeLevel = 1 | 2 | 3 | 4 | 5;

export interface MtgChartThemeColors {
  level: MtgThemeLevel;
  isDark: boolean;
  textColor: string;
  mutedColor: string;
  gridColor: string;
  cardBg: string;
  ghostPillBg: string;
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

let mtgForcePrintLightMode = false;

/** Explicitly forces light-theme colors when preparing canvases for print output. */
export const mtgSetPrintLightMode = (active: boolean) => {
  mtgForcePrintLightMode = active;
};

const MTG_THEME_PALETTES: Record<MtgThemeLevel, MtgChartThemeColors> = {
  // Scale 1 · Alabaster (Original Crisp Porcelain Light)
  1: {
    level: 1,
    isDark: false,
    textColor: '#0f172a',
    mutedColor: '#64748b',
    gridColor: 'rgba(15, 23, 42, 0.06)',
    cardBg: '#ffffff',
    ghostPillBg: '#e2e8f0',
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
  },
  // Scale 2 · Pietra (Prada 2/10 Architectural Mineral Gray)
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
    extraColor: '#046c4e',
    extraHover: '#059669',
    extraSoft: 'rgba(4, 108, 78, 0.16)',
    principalColor: '#1d4ed8',
    principalHover: '#2563eb',
    interestColor: '#be123c',
    interestHover: '#9f1239',
    interestSoft: 'rgba(190, 18, 60, 0.13)',
    baselineColor: '#525b68',
    pinnedColor: '#6d28d9',
    cyanColor: '#0e7490',
    warnSoft: 'rgba(168, 73, 8, 0.1)',
    warnColor: '#a84908'
  },
  // Scale 3 · Argilla (Architectural Smoked Pewter / Mid-Tone Stone)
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
    extraColor: '#024c36',
    extraHover: '#046c4e',
    extraSoft: 'rgba(2, 76, 54, 0.2)',
    principalColor: '#133499',
    principalHover: '#1d4ed8',
    interestColor: '#8e0c2d',
    interestHover: '#be123c',
    interestSoft: 'rgba(142, 12, 45, 0.16)',
    baselineColor: '#2f3949',
    pinnedColor: '#4c1d95',
    cyanColor: '#094e61',
    warnSoft: 'rgba(124, 52, 5, 0.14)',
    warnColor: '#7c3405'
  },
  // Scale 4 · Graphite (Tailored Anthracite Charcoal)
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
    extraColor: '#45dfa8',
    extraHover: '#6ee7b7',
    extraSoft: 'rgba(69, 223, 168, 0.23)',
    principalColor: '#7cb5ff',
    principalHover: '#a5cdff',
    interestColor: '#ff8ea3',
    interestHover: '#ffb3c1',
    interestSoft: 'rgba(255, 142, 163, 0.2)',
    baselineColor: '#adb8c9',
    pinnedColor: '#c4b5fd',
    cyanColor: '#67e8f9',
    warnSoft: 'rgba(252, 211, 77, 0.14)',
    warnColor: '#fcd34d'
  },
  // Scale 5 · Obsidian (Original Midnight Dark)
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
  }
};

const MTG_PRINT_THEME_COLORS: MtgChartThemeColors = {
  level: 1,
  isDark: false,
  textColor: '#0f172a',
  mutedColor: '#525252',
  gridColor: 'rgba(15, 23, 42, 0.08)',
  cardBg: '#ffffff',
  ghostPillBg: '#e2e8f0',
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
export const mtgGetMilestoneColor = (key: MtgMilestoneData['key'], colors: MtgChartThemeColors): string => {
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

/** Resolves the active 1–5 luminance scale from DOM attributes or OS preference. */
export const resolveActiveThemeLevel = (): MtgThemeLevel => {
  if (typeof window !== 'undefined') {
    const levelAttr = document.documentElement.getAttribute('data-theme-level');
    if (levelAttr === '1' || levelAttr === '2' || levelAttr === '3' || levelAttr === '4' || levelAttr === '5') {
      return Number(levelAttr) as MtgThemeLevel;
    }
    const attr = document.documentElement.getAttribute('data-theme');
    if (attr === 'dark') return 5;
    if (attr === 'light') return 2;
    const prefersDark =
      Boolean(window.matchMedia?.('(prefers-color-scheme: dark)')?.matches) ||
      document.documentElement.classList.contains('dark');
    return prefersDark ? 5 : 2;
  }
  return 2;
};

export const mtgGetThemeColors = (level?: MtgThemeLevel): MtgChartThemeColors => {
  // In print mode, always produce pristine high-contrast white-paper output
  if (mtgForcePrintLightMode || (typeof window !== 'undefined' && Boolean(window.matchMedia?.('print')?.matches))) {
    return MTG_PRINT_THEME_COLORS;
  }

  return MTG_THEME_PALETTES[level ?? resolveActiveThemeLevel()];
};

/**
 * Calculates human-friendly round tick intervals (e.g. 20k, 50k, 100k, 200k).
 */
export const mtgGetNiceTicks = (maxValue: number, maxTicks = 5): number[] => {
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
export const mtgFormatCompactMoney = (val: number, country: Country = 'CA'): string => {
  const sym = mtgCurrencySymbol(country);
  if (!Number.isFinite(val)) return `${sym}0`;
  const abs = Math.abs(val);
  if (abs < 0.5) return `${sym}0`;
  const sign = val < 0 ? '−' : '';

  if (abs >= 999_500_000) {
    const b = Math.round((abs / 1_000_000_000) * 10) / 10;
    return `${sign}${sym}${b % 1 === 0 ? b.toFixed(0) : b.toFixed(1)}B`;
  }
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
export const mtgInitHiDpiCanvas = (
  canvas: HTMLCanvasElement,
  width: number,
  height: number
): CanvasRenderingContext2D | null => {
  const isPrint =
    mtgForcePrintLightMode || (typeof window !== 'undefined' && Boolean(window.matchMedia?.('print')?.matches));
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

export interface MtgChartPadding {
  top: number;
  right: number;
  bottom: number;
  left: number;
}

export interface MtgChartDims {
  width: number;
  height: number;
  padding: MtgChartPadding;
  plotWidth: number;
  plotHeight: number;
}

/** Dashed horizontal grid lines with money labels on the left axis. */
export const mtgDrawMoneyGrid = (
  ctx: CanvasRenderingContext2D,
  dims: MtgChartDims,
  colors: MtgChartThemeColors,
  ticks: number[],
  maxY: number,
  country: Country
) => {
  ctx.save();
  ctx.strokeStyle = colors.gridColor;
  ctx.lineWidth = 1;
  ctx.setLineDash([4, 4]);
  ctx.font = mtgFont(11);
  ctx.textAlign = 'right';
  const maxLabelWidth = Math.max(24, dims.padding.left - 12);
  const useFullLabels =
    dims.width > 480 &&
    ticks.every((v) => ctx.measureText(mtgFormatMoney(v, country, false)).width <= maxLabelWidth);
  ticks.forEach((v) => {
    const y = dims.padding.top + dims.plotHeight - (v / maxY) * dims.plotHeight;
    ctx.beginPath();
    ctx.moveTo(dims.padding.left, y);
    ctx.lineTo(dims.padding.left + dims.plotWidth, y);
    ctx.stroke();
    ctx.fillStyle = colors.mutedColor;
    const label = useFullLabels ? mtgFormatMoney(v, country, false) : mtgFormatCompactMoney(v, country);
    ctx.fillText(label, dims.padding.left - 8, y + 4, maxLabelWidth);
  });
  ctx.restore();
};

/** "Now · 5y · 10y…" labels along the bottom axis. */
export const drawYearAxis = (
  ctx: CanvasRenderingContext2D,
  dims: MtgChartDims,
  colors: MtgChartThemeColors,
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
  ctx.font = mtgFont(11);
  ctx.textAlign = 'center';
  for (let t = 0; t <= maxYears + 1e-9; t += step) {
    const label = t === 0 ? 'Now' : `${Number(t.toFixed(1))}y`;
    ctx.fillText(label, getX(t), dims.padding.top + dims.plotHeight + 20);
  }
  ctx.restore();
};

export const mtgDrawEmptyState = (
  ctx: CanvasRenderingContext2D,
  dims: { width: number; height: number },
  message: string,
  colors: MtgChartThemeColors = mtgGetThemeColors()
) => {
  ctx.fillStyle = colors.mutedColor;
  ctx.font = mtgFont(14);
  ctx.textAlign = 'center';
  ctx.fillText(message, dims.width / 2, dims.height / 2);
};

/** Pill-shaped label drawn on the canvas (used for markers like "You" and "Tipping point"). */
export const mtgDrawPill = (
  ctx: CanvasRenderingContext2D,
  text: string,
  x: number,
  y: number,
  bg: string,
  fg: string,
  dims: MtgChartDims
) => {
  ctx.save();
  ctx.font = mtgFont(11, 600);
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
