/**
 * True Marginal Tax — Interactive Retina Canvas Visualizations.
 *
 * Includes:
 * 1. MiniOverviewChart — Compact dynamic-scale General Overview graph ("What You Keep vs. Government Takes")
 * 2. TaxChartsManager — 5-Slide Personalized Interactive Carousel:
 *    - Slide 0: brackets   Your Income by Tax Bracket (progressive Keep vs. Tax ladder)
 *    - Slide 1: curve      Keep vs. Tax Curve (personalized around your entered income, click to jump)
 *    - Slide 2: rates      Marginal vs. Average Tax Rate Curve (step vs. smooth curve, click to jump)
 *    - Slide 3: types      Income Type Comparison (Next $10,000: Salary vs. Cap Gains vs. Dividends)
 *    - Slide 4: provinces  Canada-Wide Keep Ranking (all 13 provinces & territories, click to switch)
 */

import {
  taxFormatCompactMoney,
  taxFormatMoney,
  taxFormatPercent
} from '../core/format.js';
import {
  TAX_MAX_INCOME,
  buildIncomeCurveSeries,
  calculateProvinceTax,
  collectCombinedBreakpoints,
  computeIncrementalIncomeTypeTax
} from '../core/tax-engine.js';
import { TAX_FEDERAL_CONFIG, TAX_PROVINCE_CONFIG } from '../core/tax-data.js';
import { IncomeCurvePoint, ProvinceCode, ProvinceTaxResult, TaxAnalysis, TaxInputs } from '../core/types.js';
import {
  TaxChartDims,
  TaxChartPadding,
  taxDrawDot,
  taxDrawEmptyState,
  taxDrawGuideLine,
  taxDrawMoneyGrid,
  taxDrawPill,
  taxFont,
  taxGetNiceTicks,
  taxGetThemeColors,
  taxInitHiDpiCanvas,
  taxIsPrintMode,
  taxPillFg
} from './chart-utils.js';

export { taxSetPrintLightMode as setPrintLightMode } from './chart-utils.js';

export interface TaxChartAction {
  patch: Partial<TaxInputs>;
  message: string;
}

export const buildRateCurveApplyAction = (rawIncome: number): TaxChartAction => {
  const roundedIncome = Math.round(rawIncome);
  return {
    patch: { income: roundedIncome },
    message: `Income set to ${taxFormatMoney(roundedIncome)}`
  };
};

export const buildTaxBracketsCaption = (s: ProvinceTaxResult): string => {
  const ohpNote =
    s.ontarioHealthPremium > 0
      ? ` (includes ${bold(taxFormatMoney(s.ontarioHealthPremium))} OHP; bracket bars show income tax only)`
      : '';
  const rrspClause = s.rrspDeduction > 0 ? ` (after ${bold(taxFormatMoney(s.rrspDeduction))} RRSP deduction)` : '';

  const incomeTaxExclOhp = Math.max(0, s.totalTax - s.ontarioHealthPremium);
  if (s.taxableIncome <= 0 || incomeTaxExclOhp <= 0.5) {
    return `At ${bold(taxFormatMoney(s.grossIncome))}${rrspClause}, your taxable income falls within the basic personal amount — you pay ${bold('$0')} in federal and ${s.shortName} income tax (${bold(taxFormatPercent(s.averageRate))} average rate${ohpNote ? `; ${ohpNote.slice(2, -1)}` : ''}).`;
  }

  const topSlice = s.combinedSlices[s.combinedSlices.length - 1];
  const freeSlice = s.combinedSlices.find((sl) => sl.combinedRate < 0.001);
  const freeText = freeSlice
    ? s.rrspDeduction > 0
      ? ` Your first ${bold(taxFormatMoney(freeSlice.incomeInSlice))} of taxable income (plus your ${bold(taxFormatMoney(s.rrspDeduction))} RRSP deduction) is completely tax-free.`
      : ` Your first ${bold(taxFormatMoney(freeSlice.incomeInSlice))} is completely tax-free.`
    : '';

  return topSlice
    ? `Only the ${bold(taxFormatMoney(topSlice.incomeInSlice))} in your top tier is taxed at ${bold(taxFormatPercent(topSlice.combinedRate))} — keeping your true average tax rate at ${bold(taxFormatPercent(s.averageRate))}${ohpNote}.${freeText}`
    : `Your overall average tax rate is ${bold(taxFormatPercent(s.averageRate))}.`;
};

const stripHtml = (html: string): string => html.replace(/<[^>]*>/g, '').replace(/\s+/g, ' ').trim();
const escHtml = (s: string): string =>
  s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const bold = (s: string): string => `<strong>${escHtml(s)}</strong>`;

// =========================================================================
// 1. Mini General Overview Chart (Dynamic Scale Keep vs. Government Takes)
// =========================================================================

const getOverviewAxisTicks = (maxVal: number, compactX = false): number[] => {
  if (!Number.isFinite(maxVal) || maxVal <= 0) return [0, 50_000];
  const mag = Math.pow(10, Math.floor(Math.log10(maxVal)));
  const mantissa = Math.round((maxVal / mag) * 10) / 10;

  let intervals = 4;
  if (mantissa === 1.5 || mantissa === 3 || mantissa === 7.5) {
    intervals = 3;
  } else if (mantissa === 2.5 || mantissa === 5) {
    intervals = compactX ? 2 : 5;
  }

  const ticks: number[] = [];
  for (let i = 0; i <= intervals; i++) {
    ticks.push(Math.round((maxVal * i) / intervals));
  }
  return ticks;
};

export class MiniOverviewChart {
  private container: HTMLElement;
  private card: HTMLElement;
  private canvas: HTMLCanvasElement;
  private tooltipEl: HTMLElement;
  private analysis: TaxAnalysis | null = null;
  private hoverIdx: number | null = null;
  private lastPointerType = 'mouse';
  private touchArmed: { idx: number; x: number } | null = null;
  private resizeObserver: ResizeObserver | null = null;
  private onApply?: (action: TaxChartAction) => void;

  private readonly padding: TaxChartPadding = { top: 18, right: 12, bottom: 26, left: 46 };
  private readonly chartHeight = 176;

  constructor(options?: { onApply?: (action: TaxChartAction) => void }) {
    this.onApply = options?.onApply;
    this.card = document.getElementById('mini-overview-card') as HTMLElement;
    this.container = document.getElementById('chart-mini-overview') as HTMLElement;
    this.container.innerHTML = '';

    this.canvas = document.createElement('canvas');
    this.canvas.className = 'chart-canvas';
    this.canvas.tabIndex = 0;
    this.canvas.setAttribute('role', 'img');
    this.canvas.setAttribute('aria-label', 'General overview chart: what you keep vs what the government takes across your income range. Use Left or Right arrow keys to inspect income levels and Enter to apply.');
    this.canvas.style.display = 'block';
    this.canvas.style.width = '100%';
    this.canvas.style.height = `${this.chartHeight}px`;
    this.container.appendChild(this.canvas);

    this.tooltipEl = document.createElement('div');
    this.tooltipEl.className = 'chart-floating-tooltip mini-tooltip';
    this.tooltipEl.setAttribute('aria-hidden', 'true');
    this.tooltipEl.hidden = true;
    this.card.appendChild(this.tooltipEl);

    this.bindEvents();
  }

  public render(analysis: TaxAnalysis) {
    this.analysis = analysis;
    if (this.hoverIdx !== null && this.hoverIdx >= analysis.overviewSeries.length) {
      this.hoverIdx = null;
      this.tooltipEl.hidden = true;
    }
    this.draw();
  }

  public redraw() {
    this.draw();
  }

  private getDims(): TaxChartDims {
    const width = taxIsPrintMode()
      ? 680
      : Math.max(220, Math.round(this.container.clientWidth || 320));
    const height = this.chartHeight;
    return {
      width,
      height,
      padding: this.padding,
      plotWidth: Math.max(40, width - this.padding.left - this.padding.right),
      plotHeight: Math.max(40, height - this.padding.top - this.padding.bottom)
    };
  }

  private draw() {
    const a = this.analysis;
    const dims = this.getDims();
    const ctx = taxInitHiDpiCanvas(this.canvas, dims.width, dims.height);
    if (!ctx) return;

    const colors = taxGetThemeColors();
    ctx.clearRect(0, 0, dims.width, dims.height);

    if (!a || a.overviewSeries.length < 2) {
      taxDrawEmptyState(ctx, dims.width, dims.height, colors, 'Select a province to preview income overview');
      return;
    }

    const pts = a.overviewSeries;
    const maxVal = a.overviewMaxIncome;
    const endPt = pts[pts.length - 1]!;
    const getX = (inc: number) => dims.padding.left + (Math.min(inc, maxVal) / maxVal) * dims.plotWidth;
    const getY = (val: number) => dims.padding.top + dims.plotHeight - (val / maxVal) * dims.plotHeight;

    // Dynamic horizontal money grid scaled cleanly to overviewMaxIncome
    const yTicks = getOverviewAxisTicks(maxVal, false);
    taxDrawMoneyGrid(ctx, dims, colors, yTicks, maxVal);

    // Dynamic X-axis ticks (compact on very narrow viewports to avoid overlap)
    ctx.save();
    ctx.font = taxFont(10.5, 500);
    ctx.fillStyle = colors.mutedColor;
    ctx.textBaseline = 'top';
    const xTicks = getOverviewAxisTicks(maxVal, dims.plotWidth < 255);
    for (const val of xTicks) {
      const x = getX(val);
      ctx.textAlign = val === 0 ? 'left' : val === maxVal ? 'right' : 'center';
      ctx.fillText(val === 0 ? '$0' : taxFormatCompactMoney(val), x, dims.padding.top + dims.plotHeight + 7);
    }
    ctx.restore();

    // 1. Top band (between gross diagonal and Keep curve) = Government Takes
    ctx.save();
    ctx.beginPath();
    pts.forEach((p, idx) => {
      const x = getX(p.income);
      const y = getY(p.income);
      if (idx === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    });
    for (let i = pts.length - 1; i >= 0; i--) {
      const p = pts[i]!;
      ctx.lineTo(getX(p.income), getY(p.afterTax));
    }
    ctx.closePath();
    ctx.fillStyle = colors.govSoft;
    ctx.fill();
    ctx.restore();

    // 2. Bottom band (between 0 and Keep curve) = You Keep
    ctx.save();
    ctx.beginPath();
    ctx.moveTo(getX(0), getY(0));
    pts.forEach((p) => ctx.lineTo(getX(p.income), getY(p.afterTax)));
    ctx.lineTo(getX(maxVal), getY(0));
    ctx.closePath();
    ctx.fillStyle = colors.keepSoft;
    ctx.fill();
    ctx.restore();

    // Gross diagonal reference hairline
    ctx.save();
    ctx.strokeStyle = colors.govColor;
    ctx.lineWidth = 1.6;
    ctx.setLineDash([4, 3]);
    ctx.beginPath();
    ctx.moveTo(getX(0), getY(0));
    ctx.lineTo(getX(maxVal), getY(maxVal));
    ctx.stroke();
    ctx.restore();

    // Keep curve stroke
    ctx.save();
    ctx.strokeStyle = colors.keepColor;
    ctx.lineWidth = 2.4;
    ctx.lineJoin = 'round';
    ctx.beginPath();
    pts.forEach((p, idx) => {
      const x = getX(p.income);
      const y = getY(p.afterTax);
      if (idx === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    });
    ctx.stroke();
    ctx.restore();

    const userInc = a.inputs.income;
    const hasMarkerInPlot = userInc > 0 && userInc <= maxVal;
    const ux = hasMarkerInPlot ? getX(userInc) : -1;

    // Subtle inline labels placed dynamically inside the red TAX wedge and green YOU KEEP region
    ctx.save();
    ctx.font = taxFont(10, 700);
    ctx.textAlign = 'right';
    ctx.textBaseline = 'middle';
    const rightX = dims.padding.left + dims.plotWidth - 6;

    // Position TAX centered inside the red wedge near the right edge
    const taxSampleIdx = Math.max(1, Math.min(pts.length - 1, Math.round(0.94 * (pts.length - 1))));
    const taxSample = pts[taxSampleIdx]!;
    const wedgeTop = getY(taxSample.income);
    const wedgeBot = getY(taxSample.afterTax);
    if (wedgeBot - wedgeTop >= 11) {
      const taxY = Math.max(dims.padding.top + 8, Math.min(wedgeBot - 6, (wedgeTop + wedgeBot) / 2));
      ctx.fillStyle = colors.govColor;
      ctx.fillText('TAX', rightX, taxY);
    }

    // Position YOU KEEP cleanly inside the green area without colliding with the user guide line
    const keepLabelW = ctx.measureText('YOU KEEP').width;
    const collidesWithGuide = hasMarkerInPlot && ux >= rightX - keepLabelW - 8 && ux <= rightX + 4;
    const keepLabelX = collidesWithGuide && ux - 10 - keepLabelW > dims.padding.left + 6 ? ux - 10 : rightX;
    const keepRefVal = collidesWithGuide ? a.selected.afterTaxIncome : endPt.afterTax;
    const keepY = Math.min(dims.padding.top + dims.plotHeight - 10, getY(keepRefVal * 0.42));
    ctx.fillStyle = colors.keepColor;
    ctx.fillText('YOU KEEP', keepLabelX, keepY);
    ctx.restore();

    // User's entered income marker on the dynamic landscape
    if (hasMarkerInPlot) {
      taxDrawGuideLine(ctx, ux, dims, colors, true);
      taxDrawDot(ctx, ux, getY(userInc), colors.govColor, colors.cardBg, 3.8);
      taxDrawDot(ctx, ux, getY(a.selected.afterTaxIncome), colors.keepColor, colors.cardBg, 4.5);
      if (this.hoverIdx === null) {
        taxDrawPill(ctx, `You (${taxFormatCompactMoney(userInc)})`, ux, dims.padding.top + 8, colors.accentColor, taxPillFg(colors), dims);
      }
    } else if (userInc > maxVal && this.hoverIdx === null) {
      taxDrawPill(ctx, `You: ${taxFormatCompactMoney(userInc)} →`, dims.padding.left + dims.plotWidth - 46, dims.padding.top + 8, colors.accentColor, taxPillFg(colors), dims);
    }

    // Hover marker
    if (this.hoverIdx !== null && pts[this.hoverIdx]) {
      const hp = pts[this.hoverIdx]!;
      const hx = getX(hp.income);
      taxDrawGuideLine(ctx, hx, dims, colors, false);
      taxDrawDot(ctx, hx, getY(hp.income), colors.govColor, colors.cardBg, 4.5);
      taxDrawDot(ctx, hx, getY(hp.afterTax), colors.keepColor, colors.cardBg, 5.5);
    }

    // Accessible aria-label reflecting actual scale & selected income
    const s = a.selected;
    this.canvas.setAttribute(
      'aria-label',
      `Income overview scaled from $0 to ${taxFormatMoney(maxVal)} in ${s.provinceName} (${s.year}). At ${taxFormatMoney(s.grossIncome)} earned income, you keep ${taxFormatMoney(s.afterTaxIncome)} (${taxFormatPercent(s.keepRate, 1)}) and government takes ${taxFormatMoney(s.totalTax)} (${taxFormatPercent(s.averageRate, 1)}). Use Left or Right arrow keys to inspect income levels and Enter to apply.`
    );
  }

  private showTooltip(idx: number, clientX: number, clientY: number) {
    const a = this.analysis;
    if (!a || !a.overviewSeries[idx]) return;
    const pt = a.overviewSeries[idx]!;
    const ctaText =
      this.lastPointerType === 'keyboard'
        ? `Press Enter to explore ${taxFormatCompactMoney(pt.income)}`
        : this.lastPointerType === 'touch'
          ? `Tap again to explore ${taxFormatCompactMoney(pt.income)}`
          : `Click to explore ${taxFormatCompactMoney(pt.income)}`;
    const appliedRrspAtPt = Math.min(pt.income, a.inputs.rrspContribution);
    const rrspTipRow =
      a.inputs.rrspContribution > 0
        ? `<div class="tip-row muted"><span>RRSP deducted:</span> <strong>${taxFormatMoney(appliedRrspAtPt)}</strong></div>`
        : '';
    this.tooltipEl.innerHTML = `
      <div class="tip-header">${taxFormatMoney(pt.income)} <span class="tip-sub">· ${a.selected.shortName} ${a.inputs.year}</span></div>
      <div class="tip-row good"><span>You keep:</span> <strong>${taxFormatMoney(pt.afterTax)} (${taxFormatPercent(pt.keepPct, 1)})</strong></div>
      <div class="tip-row interest"><span>Gov takes:</span> <strong>${taxFormatMoney(pt.totalTax)} (${taxFormatPercent(pt.taxPct, 1)})</strong></div>
      ${rrspTipRow}
      <div class="tip-row muted"><span>Marginal rate:</span> <strong>${taxFormatPercent(pt.marginalRate)}</strong></div>
      <div class="tip-divider"></div>
      <div class="tip-cta">${ctaText}</div>
    `;
    this.tooltipEl.style.left = '0px';
    this.tooltipEl.hidden = false;

    const cardRect = this.card.getBoundingClientRect();
    const tw = this.tooltipEl.offsetWidth || 190;
    const th = this.tooltipEl.offsetHeight || 96;
    let left = clientX - cardRect.left + 12;
    if (left + tw > cardRect.width - 8) left = clientX - cardRect.left - tw - 12;
    left = Math.max(8, Math.min(cardRect.width - tw - 8, left));
    let top = clientY - cardRect.top - th - 10;
    if (top < 8) top = clientY - cardRect.top + 14;
    top = Math.max(8, Math.min(cardRect.height - th - 8, top));
    this.tooltipEl.style.left = `${Math.round(left)}px`;
    this.tooltipEl.style.top = `${Math.round(top)}px`;
  }

  private hideTooltip() {
    this.hoverIdx = null;
    this.touchArmed = null;
    this.tooltipEl.hidden = true;
    this.draw();
  }

  private hitIndex(canvasX: number): number | null {
    const a = this.analysis;
    if (!a || a.overviewSeries.length < 2) return null;
    const dims = this.getDims();
    const rel = canvasX - dims.padding.left;
    if (rel < -6 || rel > dims.plotWidth + 6) return null;
    const frac = Math.max(0, Math.min(1, rel / dims.plotWidth));
    return Math.round(frac * (a.overviewSeries.length - 1));
  }

  private bindEvents() {
    this.canvas.addEventListener('pointerdown', (e) => {
      this.lastPointerType = e.pointerType || 'mouse';
    });

    this.canvas.addEventListener('pointermove', (e) => {
      this.lastPointerType = e.pointerType || 'mouse';
      if (e.pointerType === 'touch') return;
      const rect = this.canvas.getBoundingClientRect();
      const idx = this.hitIndex(e.clientX - rect.left);
      if (idx === null) {
        if (this.hoverIdx !== null) this.hideTooltip();
        return;
      }
      this.hoverIdx = idx;
      this.draw();
      this.showTooltip(idx, e.clientX, e.clientY);
    });

    this.canvas.addEventListener('pointerleave', (e) => {
      if (e.pointerType !== 'touch') this.hideTooltip();
    });
    this.canvas.addEventListener('pointercancel', () => this.hideTooltip());

    this.canvas.addEventListener('click', (e) => {
      const a = this.analysis;
      if (!a || !this.onApply) return;
      const rect = this.canvas.getBoundingClientRect();
      const idx = this.hitIndex(e.clientX - rect.left);
      if (idx === null) {
        if (this.hoverIdx !== null || !this.tooltipEl.hidden) this.hideTooltip();
        return;
      }
      const pt = a.overviewSeries[idx];
      if (!pt) return;
      // On touch devices, first tap previews tooltip; second tap within 22px applies income
      if (this.lastPointerType === 'touch' && (this.touchArmed === null || Math.abs(this.touchArmed.x - e.clientX) > 22)) {
        this.touchArmed = { idx, x: e.clientX };
        this.hoverIdx = idx;
        this.draw();
        this.showTooltip(idx, e.clientX, e.clientY);
        return;
      }
      this.hoverIdx = null;
      this.touchArmed = null;
      this.tooltipEl.hidden = true;
      const roundedIncome = Math.round(pt.income);
      this.onApply({
        patch: { income: roundedIncome },
        message: `Income set to ${taxFormatMoney(roundedIncome)}`
      });
    });

    this.canvas.addEventListener('keydown', (e) => {
      const a = this.analysis;
      if (!a || a.overviewSeries.length < 2) return;
      const pts = a.overviewSeries;
      if (e.key === 'ArrowRight' || e.key === 'ArrowDown' || e.key === 'ArrowLeft' || e.key === 'ArrowUp' || e.key === 'Home' || e.key === 'End') {
        e.preventDefault();
        this.lastPointerType = 'keyboard';
        let next: number;
        if (e.key === 'Home') {
          next = 0;
        } else if (e.key === 'End') {
          next = pts.length - 1;
        } else {
          const delta = e.key === 'ArrowRight' || e.key === 'ArrowDown' ? 1 : -1;
          let baseIdx = this.hoverIdx;
          if (baseIdx === null) {
            baseIdx = pts.reduce((best, p, i) =>
              Math.abs(p.income - a.inputs.income) < Math.abs(pts[best]!.income - a.inputs.income) ? i : best,
              0
            );
          }
          next = Math.max(0, Math.min(pts.length - 1, baseIdx + delta));
        }
        this.hoverIdx = next;
        this.draw();
        const pt = pts[next]!;
        const rect = this.canvas.getBoundingClientRect();
        const dims = this.getDims();
        const frac = a.overviewMaxIncome > 0 ? Math.min(pt.income, a.overviewMaxIncome) / a.overviewMaxIncome : 0;
        const anchorX = rect.left + dims.padding.left + frac * dims.plotWidth;
        const anchorY = rect.top + dims.padding.top + dims.plotHeight * 0.45;
        this.showTooltip(next, anchorX, anchorY);
        const sr = document.getElementById('sr-summary');
        if (sr) {
          sr.textContent = `${taxFormatMoney(pt.income)} in ${a.selected.shortName} (${a.inputs.year}): you keep ${taxFormatMoney(pt.afterTax)} (${taxFormatPercent(pt.keepPct, 1)}), government takes ${taxFormatMoney(pt.totalTax)} (${taxFormatPercent(pt.taxPct, 1)}), marginal rate ${taxFormatPercent(pt.marginalRate)}. Press Enter to explore this income.`;
        }
      } else if (e.key === 'Enter' || e.key === ' ') {
        if (this.hoverIdx !== null && this.onApply) {
          const pt = pts[this.hoverIdx];
          if (pt) {
            e.preventDefault();
            this.hideTooltip();
            const roundedIncome = Math.round(pt.income);
            this.onApply({
              patch: { income: roundedIncome },
              message: `Income set to ${taxFormatMoney(roundedIncome)}`
            });
          }
        }
      } else if (e.key === 'Escape') {
        if (this.hoverIdx !== null) {
          e.preventDefault();
          this.hideTooltip();
        }
      }
    });

    this.canvas.addEventListener('blur', () => {
      if (this.hoverIdx !== null) this.hideTooltip();
    });

    document.addEventListener('pointerdown', (e) => {
      if (!this.tooltipEl.hidden && !this.card.contains(e.target as Node)) {
        this.hideTooltip();
      }
    });

    if (typeof ResizeObserver !== 'undefined') {
      this.resizeObserver = new ResizeObserver(() => this.draw());
      this.resizeObserver.observe(this.container);
    }
  }
}

// =========================================================================
// 2. Personal Interactive Chart Carousel (5 Slides)
// =========================================================================

type TaxSlideId = 'brackets' | 'curve' | 'rates' | 'types' | 'provinces';

interface TaxSlideDef {
  id: TaxSlideId;
  title: string;
  el: HTMLElement;
  canvas: HTMLCanvasElement;
}

interface IncomeTypeBar {
  key: 'ordinary' | 'nonEligible' | 'capitalGains' | 'eligible';
  label: string;
  sublabel: string;
  rate: number;
  marginalRate: number;
  taxOn10k: number;
  keepOn10k: number;
}

export class TaxChartsManager {
  private card: HTMLElement;
  private viewport: HTMLElement;
  private titleEl: HTMLElement;
  private captionEl: HTMLElement | null;
  private expandBtn: HTMLButtonElement;
  private tabs: HTMLButtonElement[] = [];
  private dots: HTMLButtonElement[] = [];
  private prevBtn: HTMLButtonElement | null;
  private nextBtn: HTMLButtonElement | null;
  private tooltipEl: HTMLElement;

  private slides: TaxSlideDef[] = [];
  private activeIndex = 0;
  private isExpanded = false;
  private analysis: TaxAnalysis | null = null;
  private pinned: TaxAnalysis | null = null;
  private hoverMap: Record<TaxSlideId, number | null> = {
    brackets: null,
    curve: null,
    rates: null,
    types: null,
    provinces: null
  };
  private lastPointerType = 'mouse';
  private touchArmed: { slideId: TaxSlideId; idx: number; x: number } | null = null;
  private resizeObserver: ResizeObserver | null = null;
  private onApply?: (action: TaxChartAction) => void;

  // Cached per-render geometry helpers for hit-testing
  private cachedCurveMax = 200_000;
  private cachedCurvePts: IncomeCurvePoint[] = [];
  private cachedRateMax = 300_000;
  private cachedRatePts: IncomeCurvePoint[] = [];
  private cachedTypeBars: IncomeTypeBar[] = [];
  private cachedRankedProvinces: ProvinceTaxResult[] = [];
  private cachedBarRects: Record<string, Array<{ y: number; h: number }>> = {};

  constructor(options?: { onApply?: (action: TaxChartAction) => void }) {
    this.onApply = options?.onApply;
    this.card = document.getElementById('chart-card') as HTMLElement;
    this.viewport = document.getElementById('chart-carousel-viewport') as HTMLElement;
    this.titleEl = document.getElementById('chart-active-title') as HTMLElement;
    this.captionEl = document.getElementById('chart-caption');
    this.expandBtn = document.getElementById('chart-expand-btn') as HTMLButtonElement;
    this.prevBtn = document.getElementById('chart-prev-btn') as HTMLButtonElement | null;
    this.nextBtn = document.getElementById('chart-next-btn') as HTMLButtonElement | null;

    this.tabs = Array.from(document.querySelectorAll<HTMLButtonElement>('.chart-tab-btn'));
    this.dots = Array.from(document.querySelectorAll<HTMLButtonElement>('.chart-dot'));

    this.slides = Array.from(this.viewport.querySelectorAll<HTMLElement>('.chart-slide')).map((el, idx) => {
      const id = (el.dataset.chart || 'brackets') as TaxSlideId;
      const title = el.dataset.title || 'Tax chart';
      el.classList.toggle('active', idx === 0);
      el.setAttribute('aria-hidden', String(idx !== 0));
      return { id, title, el, canvas: this.setupCanvas(`chart-${id}`) };
    });

    this.tabs.forEach((tab, idx) => {
      tab.tabIndex = idx === 0 ? 0 : -1;
    });

    this.tooltipEl = document.createElement('div');
    this.tooltipEl.className = 'chart-floating-tooltip';
    this.tooltipEl.setAttribute('aria-hidden', 'true');
    this.tooltipEl.hidden = true;
    this.card.appendChild(this.tooltipEl);

    this.bindEvents();
  }

  private setupCanvas(containerId: string): HTMLCanvasElement {
    const container = document.getElementById(containerId);
    if (!container) throw new Error(`Container #${containerId} not found`);
    container.innerHTML = '';
    const canvas = document.createElement('canvas');
    canvas.className = 'chart-canvas';
    canvas.setAttribute('role', 'img');
    canvas.setAttribute('aria-label', 'Personal taxation chart');
    canvas.style.display = 'block';
    canvas.style.width = '100%';
    canvas.style.height = '100%';
    container.appendChild(canvas);
    return canvas;
  }

  public render(analysis: TaxAnalysis, pinned: TaxAnalysis | null = null) {
    this.analysis = analysis;
    this.pinned = pinned;
    this.hideTooltip(false);

    // Precompute personalized series ceilings cleanly around user's income (capped at TAX_MAX_INCOME)
    const inc = analysis.inputs.income;
    this.cachedCurveMax = Math.min(TAX_MAX_INCOME, this.niceCeiling(Math.max(150_000, inc * 1.45)));
    this.cachedCurvePts = buildIncomeCurveSeries(analysis.inputs.province, analysis.inputs.year, this.cachedCurveMax, 60, {
      rrspContribution: analysis.inputs.rrspContribution,
      includeOhp: analysis.inputs.includeOhp,
      includeEmploymentAmount: analysis.inputs.includeEmploymentAmount
    });

    this.cachedRateMax = Math.min(TAX_MAX_INCOME, this.niceCeiling(Math.max(300_000, inc * 1.35)));
    this.cachedRatePts = this.buildExactRateSeries(analysis, this.cachedRateMax);

    const m = analysis.selected.marginal;
    const baseTaxable = analysis.selected.taxableIncome;
    const incOpts = {
      includeEmploymentAmount: analysis.inputs.includeEmploymentAmount,
      grossIncomeForEmp: analysis.inputs.income,
      includeOhp: analysis.inputs.province === 'ON' && analysis.inputs.includeOhp
    };
    const ord10k = computeIncrementalIncomeTypeTax(analysis.inputs.province, analysis.inputs.year, baseTaxable, 10_000, 'ordinary', incOpts);
    const nonElig10k = computeIncrementalIncomeTypeTax(analysis.inputs.province, analysis.inputs.year, baseTaxable, 10_000, 'nonEligible', incOpts);
    const capGains10k = computeIncrementalIncomeTypeTax(analysis.inputs.province, analysis.inputs.year, baseTaxable, 10_000, 'capitalGains', incOpts);
    const elig10k = computeIncrementalIncomeTypeTax(analysis.inputs.province, analysis.inputs.year, baseTaxable, 10_000, 'eligible', incOpts);

    this.cachedTypeBars = [
      {
        key: 'ordinary',
        label: 'Salary / Interest',
        sublabel: '100% taxable',
        rate: ord10k.effectiveRate,
        marginalRate: m.ordinary,
        taxOn10k: ord10k.incrementalTax,
        keepOn10k: ord10k.keepAmount
      },
      {
        key: 'nonEligible',
        label: 'Ineligible Div.',
        sublabel: '15% gross-up',
        rate: nonElig10k.effectiveRate,
        marginalRate: m.nonEligibleDividends,
        taxOn10k: nonElig10k.incrementalTax,
        keepOn10k: nonElig10k.keepAmount
      },
      {
        key: 'capitalGains',
        label: 'Capital Gains',
        sublabel: '50% inclusion',
        rate: capGains10k.effectiveRate,
        marginalRate: m.capitalGains,
        taxOn10k: capGains10k.incrementalTax,
        keepOn10k: capGains10k.keepAmount
      },
      {
        key: 'eligible',
        label: 'Eligible Div.',
        sublabel: '38% gross-up',
        rate: elig10k.effectiveRate,
        marginalRate: m.eligibleDividends,
        taxOn10k: elig10k.incrementalTax,
        keepOn10k: elig10k.keepAmount
      }
    ];

    this.cachedRankedProvinces = [...analysis.allProvinces].sort(
      (x, y) => y.afterTaxIncome - x.afterTaxIncome
    );

    // Update pinned legend visibility on Curve slide (only when ghost curve or dot is actually plotted) & Provinces slide
    const pinnedLegend = document.getElementById('legend-curve-pinned');
    if (pinnedLegend) {
      let showPinnedCurve = false;
      if (this.pinned) {
        const pi = this.pinned.inputs;
        const curveDiffers =
          pi.province !== analysis.inputs.province ||
          pi.year !== analysis.inputs.year ||
          Math.abs(pi.rrspContribution - analysis.inputs.rrspContribution) >= 1 ||
          (pi.province === 'ON' && pi.includeOhp) !== (analysis.inputs.province === 'ON' && analysis.inputs.includeOhp) ||
          pi.includeEmploymentAmount !== analysis.inputs.includeEmploymentAmount;
        showPinnedCurve = curveDiffers || (pi.income > 0 && pi.income <= this.cachedCurveMax);
      }
      pinnedLegend.hidden = !showPinnedCurve;
    }
    const pinnedProvLegend = document.getElementById('legend-provinces-pinned');
    if (pinnedProvLegend) {
      pinnedProvLegend.hidden = !(this.pinned && this.pinned.inputs.province !== analysis.inputs.province);
    }

    // Lazily draw active slide on screen updates (print & theme hooks call drawAll())
    const active = this.slides[this.activeIndex];
    if (active) this.drawSlide(active);
    this.updateCaption();
  }

  /**
   * Builds the Slide 2 rate curve by sampling evenly AND injecting exact statutory bracket/surtax/BPA
   * breakpoints (just below & at each jump) plus the user's entered income so marginal steps land on exact dollars.
   */
  private buildExactRateSeries(analysis: TaxAnalysis, maxInc: number): IncomeCurvePoint[] {
    const { province, year, rrspContribution, includeOhp, includeEmploymentAmount, income } = analysis.inputs;
    const fedCfg = TAX_FEDERAL_CONFIG[year];
    const provCfg = TAX_PROVINCE_CONFIG[year][province];
    const sampleSet = new Set<number>([0, maxInc]);
    const steps = 64;
    for (let i = 1; i < steps; i++) {
      sampleSet.add(Math.round((maxInc * i) / steps));
    }
    if (income > 0 && income < maxInc) sampleSet.add(income);

    const breakpoints = collectCombinedBreakpoints(fedCfg, provCfg, includeEmploymentAmount);
    for (const bp of breakpoints) {
      // Translate taxable breakpoint back to gross income when RRSP is active
      const grossBp = bp + rrspContribution;
      if (grossBp > 1 && grossBp < maxInc) {
        // Keep pre-jump sample strictly below grossBp after integer rounding so displayed "$X"
        // always matches the marginal rate actually paid at $X (never pairing $bp with pre-jump rate).
        const preJump = Math.max(0, Number.isInteger(grossBp) ? grossBp - 1 : Math.floor(grossBp));
        if (preJump < grossBp - 0.005) sampleSet.add(preJump);
        const postJump = Math.min(maxInc, Number.isInteger(grossBp) ? grossBp + 0.02 : Math.ceil(grossBp));
        sampleSet.add(postJump);
      }
    }

    // Inject Ontario Health Premium ramp boundaries when OHP is enabled so the average-rate curve is exact
    if (province === 'ON' && includeOhp) {
      for (const ohpBp of [20_000, 25_000, 36_000, 38_500, 48_000, 48_600, 72_000, 72_600, 200_000, 200_600]) {
        const grossOhp = ohpBp + rrspContribution;
        if (grossOhp > 0 && grossOhp < maxInc) {
          sampleSet.add(grossOhp);
        }
      }
    }

    const sortedIncs = Array.from(sampleSet).sort((a, b) => a - b);
    const deduped: number[] = [];
    for (const x of sortedIncs) {
      if (deduped.length === 0 || x - deduped[deduped.length - 1]! >= 0.01) {
        deduped.push(x);
      }
    }

    return deduped.map((incVal) => {
      const r = calculateProvinceTax(province, year, incVal, {
        rrspContribution,
        includeOhp,
        includeEmploymentAmount
      });
      return {
        income: incVal,
        totalTax: r.totalTax,
        federalTax: r.federalTax,
        provincialTax: r.provincialTax,
        afterTax: r.afterTaxIncome,
        averageRate: r.averageRate,
        marginalRate: r.marginal.ordinary,
        keepPct: r.keepRate,
        taxPct: r.averageRate
      };
    });
  }

  private niceCeiling(val: number): number {
    if (val <= 150_000) return 150_000;
    if (val <= 200_000) return 200_000;
    if (val <= 250_000) return 250_000;
    if (val <= 300_000) return 300_000;
    if (val <= 400_000) return 400_000;
    if (val <= 500_000) return 500_000;
    const step = val > 2_000_000 ? 500_000 : 100_000;
    return Math.ceil(val / step) * step;
  }

  public drawAll() {
    for (const slide of this.slides) {
      this.drawSlide(slide);
    }
  }

  public goToSlide(index: number, focusTab = false) {
    const count = this.slides.length;
    const next = ((index % count) + count) % count;
    this.activeIndex = next;
    this.hideTooltip(false);

    this.slides.forEach((s, idx) => {
      s.el.classList.toggle('active', idx === next);
      s.el.setAttribute('aria-hidden', String(idx !== next));
    });
    this.tabs.forEach((tab, idx) => {
      const active = idx === next;
      tab.classList.toggle('active', active);
      tab.setAttribute('aria-selected', String(active));
      tab.tabIndex = active ? 0 : -1;
      if (active && focusTab) tab.focus();
    });
    this.dots.forEach((dot, idx) => {
      const active = idx === next;
      dot.classList.toggle('active', active);
      dot.setAttribute('aria-current', String(active));
    });

    const activeSlide = this.slides[next];
    if (activeSlide) {
      this.titleEl.textContent = activeSlide.title;
      this.drawSlide(activeSlide);
    }
    this.updateCaption();
  }

  public setExpanded(expanded: boolean) {
    this.isExpanded = expanded;
    this.card.classList.toggle('expanded', expanded);
    this.card.closest('.results')?.classList.toggle('has-expanded-chart', expanded);
    this.expandBtn.setAttribute('aria-expanded', String(expanded));
    const lbl = this.expandBtn.querySelector('.chart-expand-label');
    if (lbl) lbl.textContent = expanded ? 'Shrink' : 'Expand';
    this.expandBtn.title = expanded ? 'Return chart to normal size' : 'Enlarge chart';
    this.expandBtn.setAttribute('aria-label', expanded ? 'Shrink chart' : 'Enlarge chart');
    requestAnimationFrame(() => {
      const active = this.slides[this.activeIndex];
      if (active) this.drawSlide(active);
    });
  }

  private getSlideDims(slide: TaxSlideDef, pad: TaxChartPadding, baseH: number, expH: number): TaxChartDims {
    const parent = slide.canvas.parentElement;
    const width = taxIsPrintMode()
      ? 680
      : Math.max(240, Math.round(parent?.clientWidth || this.viewport.clientWidth || 560));
    const height = this.isExpanded && !taxIsPrintMode() ? expH : baseH;
    return {
      width,
      height,
      padding: pad,
      plotWidth: Math.max(60, width - pad.left - pad.right),
      plotHeight: Math.max(60, height - pad.top - pad.bottom)
    };
  }

  private drawSlide(slide: TaxSlideDef) {
    if (slide.id === 'brackets') this.drawBracketsSlide(slide);
    else if (slide.id === 'curve') this.drawCurveSlide(slide);
    else if (slide.id === 'rates') this.drawRatesSlide(slide);
    else if (slide.id === 'types') this.drawTypesSlide(slide);
    else if (slide.id === 'provinces') this.drawProvincesSlide(slide);
  }

  // ---------- Slide 0: Progressive Bracket Ladder ----------

  private drawBracketsSlide(slide: TaxSlideDef) {
    const a = this.analysis;
    const slices = a?.selected.combinedSlices ?? [];
    const rowCount = Math.max(1, slices.length);
    const dynamicH = Math.max(230, Math.min(410, 48 + rowCount * 36));
    const rawW = taxIsPrintMode() ? 680 : slide.canvas.parentElement?.clientWidth || this.viewport.clientWidth || 560;
    const compact = rawW < 380;
    const labelFontSize = compact ? 10 : 11;
    const measureCtx = slide.canvas.getContext('2d');
    let maxLeftW = compact ? 72 : 94;
    let maxRightW = compact ? 44 : 54;
    if (measureCtx && slices.length > 0) {
      measureCtx.save();
      measureCtx.font = taxFont(labelFontSize, 700);
      for (const sl of slices) {
        const rangeLbl = `${taxFormatCompactMoney(sl.min)}–${taxFormatCompactMoney(sl.max)}`;
        const rateLbl = sl.combinedRate < 0.001 ? (compact ? '0% Free' : '0.0% Free') : taxFormatPercent(sl.combinedRate, 1);
        maxLeftW = Math.max(maxLeftW, Math.ceil(measureCtx.measureText(rangeLbl).width));
        maxRightW = Math.max(maxRightW, Math.ceil(measureCtx.measureText(rateLbl).width));
      }
      measureCtx.restore();
    }
    const pad: TaxChartPadding = {
      top: 18,
      right: Math.min(compact ? 64 : 74, maxRightW + 14),
      bottom: 26,
      left: Math.min(compact ? 106 : 124, maxLeftW + 14)
    };
    const dims = this.getSlideDims(slide, pad, dynamicH, Math.max(360, dynamicH + 60));
    const ctx = taxInitHiDpiCanvas(slide.canvas, dims.width, dims.height);
    if (!ctx) return;

    const colors = taxGetThemeColors();
    ctx.clearRect(0, 0, dims.width, dims.height);

    if (!a || a.selected.taxableIncome <= 0 || slices.length === 0) {
      const msg =
        a && a.selected.grossIncome > 0
          ? '$0 taxable income after RRSP deduction — no federal or provincial tax payable'
          : 'Enter earned income above $0 to see your tax bracket ladder';
      taxDrawEmptyState(ctx, dims.width, dims.height, colors, msg);
      this.cachedBarRects.brackets = [];
      return;
    }

    const maxSliceIncome = Math.max(...slices.map((s) => s.incomeInSlice), 1);
    const rowGap = 9;
    const barH = Math.max(16, Math.min(28, (dims.plotHeight - rowGap * (slices.length - 1)) / slices.length));
    const totalUsedH = slices.length * barH + (slices.length - 1) * rowGap;
    const startY = dims.padding.top + Math.max(0, (dims.plotHeight - totalUsedH) / 2);

    const rects: Array<{ y: number; h: number }> = [];
    const hover = this.hoverMap.brackets;

    slices.forEach((sl, idx) => {
      const y = startY + idx * (barH + rowGap);
      rects.push({ y, h: barH });
      const isHovered = hover === idx;

      const totalW = Math.max(8, (sl.incomeInSlice / maxSliceIncome) * dims.plotWidth);
      const keepFrac = sl.incomeInSlice > 0 ? sl.keptInSlice / sl.incomeInSlice : 1;
      const keepW = totalW * keepFrac;
      const taxW = Math.max(0, totalW - keepW);

      // Highlight subtle hover row backdrop
      if (isHovered || sl.isCurrent) {
        ctx.save();
        ctx.fillStyle = isHovered ? colors.accentSoft : colors.gridColor;
        ctx.beginPath();
        ctx.roundRect(4, y - 3, dims.width - 8, barH + 6, 6);
        ctx.fill();
        ctx.restore();
      }

      // Left axis label: dollar range
      ctx.save();
      ctx.font = taxFont(labelFontSize, sl.isCurrent ? 700 : 500);
      ctx.fillStyle = sl.isCurrent ? colors.textColor : colors.mutedColor;
      ctx.textAlign = 'right';
      ctx.textBaseline = 'middle';
      const rangeLbl = `${taxFormatCompactMoney(sl.min)}–${taxFormatCompactMoney(sl.max)}`;
      ctx.fillText(rangeLbl, dims.padding.left - 8, y + barH / 2, dims.padding.left - 12);
      ctx.restore();

      // Track background
      ctx.save();
      ctx.fillStyle = colors.gridColor;
      ctx.beginPath();
      ctx.roundRect(dims.padding.left, y, dims.plotWidth, barH, 5);
      ctx.fill();

      // Kept segment (Emerald)
      if (keepW > 0.5) {
        ctx.fillStyle = isHovered ? colors.keepHover : colors.keepColor;
        ctx.beginPath();
        ctx.roundRect(dims.padding.left, y, keepW, barH, taxW > 1 ? [5, 0, 0, 5] : 5);
        ctx.fill();
      }

      // Tax segment (Rose)
      if (taxW > 0.5) {
        ctx.fillStyle = isHovered ? colors.govHover : colors.govColor;
        ctx.beginPath();
        ctx.roundRect(dims.padding.left + keepW, y, taxW, barH, keepW > 1 ? [0, 5, 5, 0] : 5);
        ctx.fill();
      }

      // Inside bar amount label if measured text fits cleanly inside the green segment
      ctx.font = taxFont(10.5, 600);
      const keepLabel = `Keep ${taxFormatCompactMoney(sl.keptInSlice)}`;
      if (keepW >= ctx.measureText(keepLabel).width + 14) {
        ctx.fillStyle = taxPillFg(colors);
        ctx.textAlign = 'left';
        ctx.textBaseline = 'middle';
        ctx.fillText(keepLabel, dims.padding.left + 7, y + barH / 2 + 0.5);
      }
      ctx.restore();

      // Right-hand combined rate badge
      ctx.save();
      ctx.font = taxFont(labelFontSize, 700);
      ctx.fillStyle = sl.combinedRate < 0.001 ? colors.keepColor : sl.isCurrent ? colors.govColor : colors.textColor;
      ctx.textAlign = 'right';
      ctx.textBaseline = 'middle';
      const rateLbl = sl.combinedRate < 0.001 ? (compact ? '0% Free' : '0.0% Free') : taxFormatPercent(sl.combinedRate, 1);
      ctx.fillText(rateLbl, dims.width - 6, y + barH / 2, dims.padding.right - 10);
      ctx.restore();
    });

    this.cachedBarRects.brackets = rects;
    slide.canvas.setAttribute(
      'aria-label',
      `Your ${taxFormatMoney(a.selected.taxableIncome)} taxable income split across ${slices.length} progressive tax brackets in ${a.selected.provinceName} (${a.inputs.year}). Top active rate ${taxFormatPercent(a.selected.marginal.ordinary)}; overall average rate ${taxFormatPercent(a.selected.averageRate)}.`
    );
  }

  // ---------- Slide 1: Keep vs. Tax Personalized Curve ----------

  private drawCurveSlide(slide: TaxSlideDef) {
    const a = this.analysis;
    const pad: TaxChartPadding = { top: 22, right: 20, bottom: 34, left: 56 };
    const dims = this.getSlideDims(slide, pad, 250, 410);
    const ctx = taxInitHiDpiCanvas(slide.canvas, dims.width, dims.height);
    if (!ctx) return;

    const colors = taxGetThemeColors();
    ctx.clearRect(0, 0, dims.width, dims.height);

    if (!a || this.cachedCurvePts.length < 2) {
      taxDrawEmptyState(ctx, dims.width, dims.height, colors, 'Enter income to see your Keep vs. Tax curve');
      return;
    }

    const pts = this.cachedCurvePts;
    const maxVal = this.cachedCurveMax;
    const yTicks = taxGetNiceTicks(maxVal, 5);
    const maxY = yTicks[yTicks.length - 1] || maxVal;
    const getX = (inc: number) => dims.padding.left + (Math.min(inc, maxVal) / maxVal) * dims.plotWidth;
    const getY = (val: number) => dims.padding.top + dims.plotHeight - (val / maxY) * dims.plotHeight;

    taxDrawMoneyGrid(ctx, dims, colors, yTicks, maxY);

    // X-axis ticks (reduce count on narrow 320px viewports)
    ctx.save();
    ctx.font = taxFont(11, 500);
    ctx.fillStyle = colors.mutedColor;
    ctx.textBaseline = 'top';
    const xTicks = getOverviewAxisTicks(maxVal, dims.plotWidth < 260);
    for (const v of xTicks) {
      if (v > maxVal + 1) continue;
      const x = getX(v);
      ctx.textAlign = v === 0 ? 'left' : Math.abs(v - maxVal) < 1 ? 'right' : 'center';
      ctx.fillText(v === 0 ? '$0' : taxFormatCompactMoney(v), x, dims.padding.top + dims.plotHeight + 9);
    }
    ctx.restore();

    // Tax wedge fill
    ctx.save();
    ctx.beginPath();
    pts.forEach((p, idx) => {
      const x = getX(p.income);
      const y = getY(p.income);
      if (idx === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    });
    for (let i = pts.length - 1; i >= 0; i--) {
      const p = pts[i]!;
      ctx.lineTo(getX(p.income), getY(p.afterTax));
    }
    ctx.closePath();
    ctx.fillStyle = colors.govSoft;
    ctx.fill();
    ctx.restore();

    // Keep area fill
    ctx.save();
    ctx.beginPath();
    ctx.moveTo(getX(0), getY(0));
    pts.forEach((p) => ctx.lineTo(getX(p.income), getY(p.afterTax)));
    ctx.lineTo(getX(maxVal), getY(0));
    ctx.closePath();
    ctx.fillStyle = colors.keepSoft;
    ctx.fill();
    ctx.restore();

    // Pinned Plan A ghost keep curve (whenever any curve-affecting input differs) + reference dot
    if (this.pinned) {
      const pi = this.pinned.inputs;
      const curveDiffers =
        pi.province !== a.inputs.province ||
        pi.year !== a.inputs.year ||
        Math.abs(pi.rrspContribution - a.inputs.rrspContribution) >= 1 ||
        (pi.province === 'ON' && pi.includeOhp) !== (a.inputs.province === 'ON' && a.inputs.includeOhp) ||
        pi.includeEmploymentAmount !== a.inputs.includeEmploymentAmount;
      if (curveDiffers) {
        const pinnedPts = buildIncomeCurveSeries(pi.province, pi.year, maxVal, 40, {
          rrspContribution: pi.rrspContribution,
          includeOhp: pi.includeOhp,
          includeEmploymentAmount: pi.includeEmploymentAmount
        });
        ctx.save();
        ctx.strokeStyle = colors.pinnedColor;
        ctx.lineWidth = 1.9;
        ctx.setLineDash([5, 4]);
        ctx.beginPath();
        pinnedPts.forEach((p, idx) => {
          const x = getX(p.income);
          const y = getY(p.afterTax);
          if (idx === 0) ctx.moveTo(x, y);
          else ctx.lineTo(x, y);
        });
        ctx.stroke();
        ctx.restore();
      }
      if (pi.income > 0 && pi.income <= maxVal) {
        const px = getX(pi.income);
        const py = getY(this.pinned.selected.afterTaxIncome);
        taxDrawDot(ctx, px, py, colors.pinnedColor, colors.cardBg, 5);
      }
    }

    // Gross diagonal dashed line
    ctx.save();
    ctx.strokeStyle = colors.govColor;
    ctx.lineWidth = 1.7;
    ctx.setLineDash([4, 4]);
    ctx.beginPath();
    ctx.moveTo(getX(0), getY(0));
    ctx.lineTo(getX(maxVal), getY(maxVal));
    ctx.stroke();
    ctx.restore();

    // Keep curve line
    ctx.save();
    ctx.strokeStyle = colors.keepColor;
    ctx.lineWidth = 2.6;
    ctx.lineJoin = 'round';
    ctx.beginPath();
    pts.forEach((p, idx) => {
      const x = getX(p.income);
      const y = getY(p.afterTax);
      if (idx === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    });
    ctx.stroke();
    ctx.restore();

    // User's entered income callout (omit stacked origin dots when income is $0)
    if (a.inputs.income > 0) {
      const ux = getX(a.inputs.income);
      taxDrawGuideLine(ctx, ux, dims, colors, true);
      taxDrawDot(ctx, ux, getY(a.selected.afterTaxIncome), colors.keepColor, colors.cardBg, 5.5);
      taxDrawDot(ctx, ux, getY(a.inputs.income), colors.govColor, colors.cardBg, 4.5);
      if (this.hoverMap.curve === null) {
        taxDrawPill(
          ctx,
          `Keep ${taxFormatCompactMoney(a.selected.afterTaxIncome)}`,
          ux,
          Math.max(dims.padding.top + 10, getY(a.inputs.income) - 16),
          colors.keepColor,
          taxPillFg(colors),
          dims
        );
      }
    }

    // Hover marker
    const hi = this.hoverMap.curve;
    if (hi !== null && pts[hi]) {
      const hp = pts[hi]!;
      const hx = getX(hp.income);
      taxDrawGuideLine(ctx, hx, dims, colors, false);
      taxDrawDot(ctx, hx, getY(hp.afterTax), colors.keepColor, colors.cardBg, 6);
      taxDrawDot(ctx, hx, getY(hp.income), colors.govColor, colors.cardBg, 5);
    }

    slide.canvas.setAttribute(
      'aria-label',
      `Keep vs Tax income curve from $0 to ${taxFormatMoney(maxVal)} in ${a.selected.provinceName} (${a.inputs.year}). At your income of ${taxFormatMoney(a.inputs.income)}, you keep ${taxFormatMoney(a.selected.afterTaxIncome)} and pay ${taxFormatMoney(a.selected.totalTax)}.`
    );
  }

  // ---------- Slide 2: Marginal vs. Average Tax Rate Curve ----------

  private drawRatesSlide(slide: TaxSlideDef) {
    const a = this.analysis;
    const pad: TaxChartPadding = { top: 22, right: 20, bottom: 34, left: 48 };
    const dims = this.getSlideDims(slide, pad, 250, 410);
    const ctx = taxInitHiDpiCanvas(slide.canvas, dims.width, dims.height);
    if (!ctx) return;

    const colors = taxGetThemeColors();
    ctx.clearRect(0, 0, dims.width, dims.height);

    if (!a || this.cachedRatePts.length < 2) {
      taxDrawEmptyState(ctx, dims.width, dims.height, colors, 'Enter income to see Marginal vs. Average tax rates');
      return;
    }

    const pts = this.cachedRatePts;
    const maxInc = this.cachedRateMax;
    const maxRate = 0.6;
    const getX = (inc: number) => dims.padding.left + (Math.min(inc, maxInc) / maxInc) * dims.plotWidth;
    const getY = (rate: number) => dims.padding.top + dims.plotHeight - (Math.min(rate, maxRate) / maxRate) * dims.plotHeight;

    // Y grid (0%, 15%, 30%, 45%, 60%)
    taxDrawMoneyGrid(ctx, dims, colors, [0, 0.15, 0.3, 0.45, 0.6], maxRate, (v) => `${Math.round(v * 100)}%`);

    // X ticks (compact on narrow viewports)
    ctx.save();
    ctx.font = taxFont(11, 500);
    ctx.fillStyle = colors.mutedColor;
    ctx.textBaseline = 'top';
    for (const v of getOverviewAxisTicks(maxInc, dims.plotWidth < 260)) {
      if (v > maxInc + 1) continue;
      const x = getX(v);
      ctx.textAlign = v === 0 ? 'left' : Math.abs(v - maxInc) < 1 ? 'right' : 'center';
      ctx.fillText(v === 0 ? '$0' : taxFormatCompactMoney(v), x, dims.padding.top + dims.plotHeight + 9);
    }
    ctx.restore();

    // Shaded gap between stepped marginal rate & smooth average rate (exact step contour)
    ctx.save();
    ctx.beginPath();
    pts.forEach((p, idx) => {
      const x = getX(p.income);
      const y = getY(p.marginalRate);
      if (idx === 0) {
        ctx.moveTo(x, y);
      } else {
        ctx.lineTo(x, getY(pts[idx - 1]!.marginalRate));
        ctx.lineTo(x, y);
      }
    });
    for (let i = pts.length - 1; i >= 0; i--) {
      const p = pts[i]!;
      ctx.lineTo(getX(p.income), getY(p.averageRate));
    }
    ctx.closePath();
    ctx.fillStyle = colors.warnSoft;
    ctx.fill();
    ctx.restore();

    // Marginal Rate step line (Rose / Amber)
    ctx.save();
    ctx.strokeStyle = colors.govColor;
    ctx.lineWidth = 2.4;
    ctx.lineJoin = 'round';
    ctx.beginPath();
    pts.forEach((p, idx) => {
      const x = getX(p.income);
      const y = getY(p.marginalRate);
      if (idx === 0) {
        ctx.moveTo(x, y);
      } else {
        // Horizontal step then vertical jump for crisp bracket appearance
        ctx.lineTo(x, getY(pts[idx - 1]!.marginalRate));
        ctx.lineTo(x, y);
      }
    });
    ctx.stroke();
    ctx.restore();

    // Average Rate smooth curve (Sapphire Blue)
    ctx.save();
    ctx.strokeStyle = colors.fedColor;
    ctx.lineWidth = 2.5;
    ctx.lineJoin = 'round';
    ctx.beginPath();
    pts.forEach((p, idx) => {
      const x = getX(p.income);
      const y = getY(p.averageRate);
      if (idx === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    });
    ctx.stroke();
    ctx.restore();

    // User's entered income callout (omit stacked origin dots when income is $0)
    if (a.inputs.income > 0) {
      const ux = getX(a.inputs.income);
      taxDrawGuideLine(ctx, ux, dims, colors, true);
      taxDrawDot(ctx, ux, getY(a.selected.marginal.ordinary), colors.govColor, colors.cardBg, 5.5);
      taxDrawDot(ctx, ux, getY(a.selected.averageRate), colors.fedColor, colors.cardBg, 5.5);
      if (this.hoverMap.rates === null) {
        taxDrawPill(
          ctx,
          `Marg ${taxFormatPercent(a.selected.marginal.ordinary, 1)} · Avg ${taxFormatPercent(a.selected.averageRate, 1)}`,
          ux,
          dims.padding.top + 10,
          colors.accentColor,
          taxPillFg(colors),
          dims
        );
      }
    }

    // Hover highlight
    const hi = this.hoverMap.rates;
    if (hi !== null && pts[hi]) {
      const hp = pts[hi]!;
      const hx = getX(hp.income);
      taxDrawGuideLine(ctx, hx, dims, colors, false);
      taxDrawDot(ctx, hx, getY(hp.marginalRate), colors.govColor, colors.cardBg, 6);
      taxDrawDot(ctx, hx, getY(hp.averageRate), colors.fedColor, colors.cardBg, 6);
    }

    slide.canvas.setAttribute(
      'aria-label',
      `Marginal vs Average tax rate curve in ${a.selected.provinceName} (${a.inputs.year}). At ${taxFormatMoney(a.inputs.income)}, your marginal rate is ${taxFormatPercent(a.selected.marginal.ordinary)} while your average tax rate is only ${taxFormatPercent(a.selected.averageRate)}.`
    );
  }

  // ---------- Slide 3: Income Type Comparison (Next $10,000) ----------

  private drawTypesSlide(slide: TaxSlideDef) {
    const a = this.analysis;
    const rawW = taxIsPrintMode() ? 680 : slide.canvas.parentElement?.clientWidth || this.viewport.clientWidth || 560;
    const compact = rawW < 380;
    const items = this.cachedTypeBars;
    const titleFontSize = compact ? 10.5 : 11.5;
    const subFontSize = compact ? 9.5 : 10;
    const rateFontSize = compact ? 10.5 : 11.5;
    const measureCtx = slide.canvas.getContext('2d');
    let maxLeftW = compact ? 76 : 98;
    let maxRightW = compact ? 46 : 56;
    if (measureCtx && items.length > 0) {
      measureCtx.save();
      for (const item of items) {
        const displayLabel = compact && item.label === 'Salary / Interest' ? 'Salary' : item.label;
        measureCtx.font = taxFont(titleFontSize, 600);
        maxLeftW = Math.max(maxLeftW, Math.ceil(measureCtx.measureText(displayLabel).width));
        measureCtx.font = taxFont(subFontSize, 500);
        maxLeftW = Math.max(maxLeftW, Math.ceil(measureCtx.measureText(item.sublabel).width));
        measureCtx.font = taxFont(rateFontSize, 700);
        maxRightW = Math.max(maxRightW, Math.ceil(measureCtx.measureText(taxFormatPercent(item.rate)).width));
      }
      measureCtx.restore();
    }
    const pad: TaxChartPadding = {
      top: 20,
      right: Math.min(compact ? 64 : 74, maxRightW + 14),
      bottom: 26,
      left: Math.min(compact ? 102 : 122, maxLeftW + 14)
    };
    const dims = this.getSlideDims(slide, pad, 240, 360);
    const ctx = taxInitHiDpiCanvas(slide.canvas, dims.width, dims.height);
    if (!ctx) return;

    const colors = taxGetThemeColors();
    ctx.clearRect(0, 0, dims.width, dims.height);

    if (!a || a.selected.grossIncome <= 0) {
      taxDrawEmptyState(ctx, dims.width, dims.height, colors, 'Enter income above $0 to compare tax by income type');
      this.cachedBarRects.types = [];
      return;
    }

    const rowGap = 14;
    const barH = Math.max(24, Math.min(36, (dims.plotHeight - rowGap * (items.length - 1)) / items.length));
    const totalUsedH = items.length * barH + (items.length - 1) * rowGap;
    const startY = dims.padding.top + Math.max(0, (dims.plotHeight - totalUsedH) / 2);
    const hover = this.hoverMap.types;
    const rects: Array<{ y: number; h: number }> = [];

    items.forEach((item, idx) => {
      const y = startY + idx * (barH + rowGap);
      rects.push({ y, h: barH });
      const isHovered = hover === idx;

      if (isHovered) {
        ctx.save();
        ctx.fillStyle = colors.accentSoft;
        ctx.beginPath();
        ctx.roundRect(4, y - 4, dims.width - 8, barH + 8, 7);
        ctx.fill();
        ctx.restore();
      }

      // Left label + sublabel
      const displayLabel = compact && item.label === 'Salary / Interest' ? 'Salary' : item.label;
      ctx.save();
      ctx.textAlign = 'right';
      ctx.textBaseline = 'middle';
      ctx.font = taxFont(titleFontSize, 600);
      ctx.fillStyle = colors.textColor;
      ctx.fillText(displayLabel, dims.padding.left - 8, y + barH * 0.36, dims.padding.left - 12);
      ctx.font = taxFont(subFontSize, 500);
      ctx.fillStyle = colors.mutedColor;
      ctx.fillText(item.sublabel, dims.padding.left - 8, y + barH * 0.74, dims.padding.left - 12);
      ctx.restore();

      // Bar representing $10,000 split into Keep vs Tax (clamped 0..100% visually, exact rate shown)
      const clampedTaxRatio = Math.max(0, Math.min(1, item.rate));
      const keepRatio = 1 - clampedTaxRatio;
      const keepW = dims.plotWidth * keepRatio;
      const taxW = dims.plotWidth * clampedTaxRatio;

      ctx.save();
      if (keepW > 0.5) {
        ctx.fillStyle = isHovered ? colors.keepHover : colors.keepColor;
        ctx.beginPath();
        ctx.roundRect(dims.padding.left, y, keepW, barH, taxW > 1 ? [6, 0, 0, 6] : 6);
        ctx.fill();
      }
      if (taxW > 0.5) {
        ctx.fillStyle = isHovered ? colors.govHover : colors.govColor;
        ctx.beginPath();
        ctx.roundRect(dims.padding.left + keepW, y, taxW, barH, keepW > 1 ? [0, 6, 6, 0] : 6);
        ctx.fill();
      }

      // Text inside bar (measured to prevent segment bleed across narrow viewports)
      const tax10kDisplay = Math.abs(item.taxOn10k) < 0.5 ? 0 : Math.sign(item.taxOn10k) * Math.round(Math.abs(item.taxOn10k));
      const keep10kDisplay = 10_000 - tax10kDisplay;
      ctx.font = taxFont(10.5, 600);
      ctx.textBaseline = 'middle';
      const keepBarLbl = `Keep ${taxFormatMoney(keep10kDisplay)}`;
      if (keepW >= ctx.measureText(keepBarLbl).width + 16) {
        ctx.fillStyle = taxPillFg(colors);
        ctx.textAlign = 'left';
        ctx.fillText(keepBarLbl, dims.padding.left + 8, y + barH / 2 + 0.5);
      }
      const taxBarLbl = `−${taxFormatMoney(tax10kDisplay)}`;
      if (taxW >= ctx.measureText(taxBarLbl).width + 16) {
        ctx.fillStyle = taxPillFg(colors);
        ctx.textAlign = 'right';
        ctx.fillText(taxBarLbl, dims.padding.left + dims.plotWidth - 8, y + barH / 2 + 0.5);
      }
      ctx.restore();

      // Right marginal rate label
      ctx.save();
      ctx.font = taxFont(rateFontSize, 700);
      ctx.fillStyle = item.rate <= 0 ? colors.keepColor : colors.textColor;
      ctx.textAlign = 'right';
      ctx.textBaseline = 'middle';
      ctx.fillText(taxFormatPercent(item.rate), dims.width - 6, y + barH / 2, dims.padding.right - 10);
      ctx.restore();
    });

    this.cachedBarRects.types = rects;
    const typeSummary = items
      .map((b) => {
        const tDisp = Math.abs(b.taxOn10k) < 0.5 ? 0 : Math.sign(b.taxOn10k) * Math.round(Math.abs(b.taxOn10k));
        return `${b.label} ${taxFormatPercent(b.rate)} (keep ${taxFormatMoney(10_000 - tDisp)})`;
      })
      .join(', ');
    slide.canvas.setAttribute(
      'aria-label',
      `Next $10,000 incremental tax rate comparison by income type in ${a.selected.provinceName} (${a.inputs.year}) above ${taxFormatMoney(a.selected.taxableIncome)}: ${typeSummary}.`
    );
  }

  // ---------- Slide 4: All 13 Provinces & Territories Keep Leaderboard ----------

  private drawProvincesSlide(slide: TaxSlideDef) {
    const a = this.analysis;
    const pad: TaxChartPadding = { top: 14, right: 68, bottom: 18, left: 68 };
    const dims = this.getSlideDims(slide, pad, 340, 440);
    const ctx = taxInitHiDpiCanvas(slide.canvas, dims.width, dims.height);
    if (!ctx) return;

    const colors = taxGetThemeColors();
    ctx.clearRect(0, 0, dims.width, dims.height);

    if (!a || a.inputs.income <= 0 || this.cachedRankedProvinces.length === 0) {
      taxDrawEmptyState(ctx, dims.width, dims.height, colors, 'Enter income above $0 to rank all 13 provinces & territories');
      this.cachedBarRects.provinces = [];
      return;
    }

    const list = this.cachedRankedProvinces;
    const maxGross = a.inputs.income;
    const rowGap = 5;
    const barH = Math.max(14, (dims.plotHeight - rowGap * (list.length - 1)) / list.length);
    const totalUsedH = list.length * barH + (list.length - 1) * rowGap;
    const startY = dims.padding.top + Math.max(0, (dims.plotHeight - totalUsedH) / 2);
    const hover = this.hoverMap.provinces;
    const rects: Array<{ y: number; h: number }> = [];

    list.forEach((p, idx) => {
      const y = startY + idx * (barH + rowGap);
      rects.push({ y, h: barH });
      const isSelected = p.province === a.inputs.province;
      const isPinnedProv = Boolean(this.pinned && p.province === this.pinned.inputs.province && !isSelected);
      const isHovered = hover === idx;

      if (isHovered || isSelected) {
        ctx.save();
        ctx.fillStyle = isSelected ? colors.accentSoft : colors.gridColor;
        ctx.beginPath();
        ctx.roundRect(4, y - 2, dims.width - 8, barH + 4, 5);
        ctx.fill();
        ctx.restore();
      }

      // Province label
      ctx.save();
      ctx.font = taxFont(11, isSelected ? 700 : 500);
      ctx.fillStyle = isSelected ? colors.accentColor : colors.textColor;
      ctx.textAlign = 'right';
      ctx.textBaseline = 'middle';
      ctx.fillText(p.shortName, dims.padding.left - 8, y + barH / 2);
      ctx.restore();

      // Track (full gross income) + Keep bar + subtle Tax tail
      const keepW = Math.max(4, (p.afterTaxIncome / maxGross) * dims.plotWidth);
      const taxW = Math.max(0, dims.plotWidth - keepW);

      ctx.save();
      ctx.fillStyle = isSelected
        ? colors.accentColor
        : isPinnedProv
          ? colors.pinnedColor
          : isHovered
            ? colors.keepHover
            : colors.keepColor;
      ctx.globalAlpha = isSelected || isHovered || isPinnedProv ? 1 : 0.78;
      ctx.beginPath();
      ctx.roundRect(dims.padding.left, y, keepW, barH, taxW > 0.5 ? [4, 0, 0, 4] : [4, 4, 4, 4]);
      ctx.fill();

      if (taxW > 0.5) {
        ctx.fillStyle = colors.govSoft;
        ctx.globalAlpha = 1;
        ctx.beginPath();
        ctx.roundRect(dims.padding.left + keepW, y, taxW, barH, [0, 4, 4, 0]);
        ctx.fill();
      }
      ctx.restore();

      // Right label: Keep amount (compact above $999,999 so $10M values never clip into bars)
      ctx.save();
      ctx.font = taxFont(10.5, isSelected ? 700 : 500);
      ctx.fillStyle = isSelected ? colors.accentColor : colors.mutedColor;
      ctx.textAlign = 'right';
      ctx.textBaseline = 'middle';
      const rightLabel =
        p.afterTaxIncome >= 1_000_000
          ? taxFormatCompactMoney(p.afterTaxIncome, p.afterTaxIncome < 10_000_000 ? 2 : 1)
          : taxFormatMoney(p.afterTaxIncome);
      ctx.fillText(rightLabel, dims.width - 6, y + barH / 2);
      ctx.restore();
    });

    this.cachedBarRects.provinces = rects;
    const best = list[0]!;
    const worst = list[list.length - 1]!;
    slide.canvas.setAttribute(
      'aria-label',
      `Canada-wide after-tax income ranking at ${taxFormatMoney(a.inputs.income)} (${a.inputs.year}). Highest take-home: ${best.provinceName} (${taxFormatMoney(best.afterTaxIncome)}). Lowest take-home: ${worst.provinceName} (${taxFormatMoney(worst.afterTaxIncome)}).`
    );
  }

  // ---------- Dynamic Actionable Caption ----------

  private updateCaption() {
    if (!this.captionEl) return;
    const a = this.analysis;
    const slide = this.slides[this.activeIndex];
    if (!a || !slide) {
      this.captionEl.innerHTML = '';
      return;
    }

    const s = a.selected;
    if (a.inputs.income <= 0) {
      this.captionEl.innerHTML = `Enter your annual earned income to visualize your personalized ${bold(s.provinceName)} (${s.year}) tax breakdown.`;
      return;
    }

    if (slide.id === 'brackets') {
      this.captionEl.innerHTML = buildTaxBracketsCaption(s);
    } else if (slide.id === 'curve') {
      const rrspCurveNote =
        a.inputs.rrspContribution > 0
          ? ` Curve assumes a fixed ${bold(taxFormatMoney(a.inputs.rrspContribution))} RRSP deduction (capped at income).`
          : '';
      this.captionEl.innerHTML = `At ${bold(taxFormatMoney(s.grossIncome))} in ${escHtml(s.provinceName)}, you keep ${bold(taxFormatMoney(s.afterTaxIncome))} (${bold(taxFormatPercent(s.keepRate, 1))}) and pay ${bold(taxFormatMoney(s.totalTax))}.${rrspCurveNote} Click anywhere on the curve to jump to that income.`;
    } else if (slide.id === 'rates') {
      const gap = Math.max(0, s.marginal.ordinary - s.averageRate);
      const rateNotes: string[] = [];
      if (a.inputs.rrspContribution > 0) {
        rateNotes.push(`Bracket steps reflect a fixed ${taxFormatMoney(a.inputs.rrspContribution)} RRSP deduction`);
      }
      if (s.province === 'ON' && a.inputs.includeOhp) {
        rateNotes.push('statutory marginal rate excludes OHP phase-in ramps while average rate includes OHP');
      }
      const extraNote = rateNotes.length > 0 ? ` (${rateNotes.join('; ')}).` : '.';
      this.captionEl.innerHTML = `Progressive brackets keep your average tax rate (${bold(taxFormatPercent(s.averageRate))}) ${bold(taxFormatPercent(gap, 1))} below your marginal rate (${bold(taxFormatPercent(s.marginal.ordinary))})${extraNote} Click any point to explore.`;
    } else if (slide.id === 'types') {
      const ordBar = this.cachedTypeBars.find((b) => b.key === 'ordinary');
      const cgBar = this.cachedTypeBars.find((b) => b.key === 'capitalGains');
      const elBar = this.cachedTypeBars.find((b) => b.key === 'eligible');
      const cgSave = Math.max(0, (ordBar?.taxOn10k ?? 0) - (cgBar?.taxOn10k ?? 0));
      const elSave = Math.max(0, (ordBar?.taxOn10k ?? 0) - (elBar?.taxOn10k ?? 0));
      const ohpTypesNote = s.province === 'ON' && a.inputs.includeOhp ? ' (incl. Ontario Health Premium)' : '';
      this.captionEl.innerHTML = `On your next ${bold('$10,000')} stacked above ${bold(taxFormatMoney(s.taxableIncome))} taxable income${ohpTypesNote}, capital gains save ${bold(taxFormatMoney(cgSave))} vs. salary, and eligible Canadian dividends save ${bold(taxFormatMoney(elSave))} in ${escHtml(s.provinceName)} (${s.year}).`;
    } else if (slide.id === 'provinces') {
      const list = this.cachedRankedProvinces;
      const best = list[0];
      const rankIdx = list.findIndex((p) => p.province === s.province);
      if (best && rankIdx >= 0) {
        const { ranks, tiedCounts } = this.computeProvinceRanks();
        const myRank = ranks[rankIdx]!;
        const myTieCount = tiedCounts[rankIdx]!;
        const ohpCaveat =
          s.province === 'ON' && a.inputs.includeOhp && s.ontarioHealthPremium >= 0.5
            ? ' (ON includes OHP)'
            : this.pinned &&
                this.pinned.inputs.province === 'ON' &&
                this.pinned.inputs.includeOhp &&
                this.pinned.selected.ontarioHealthPremium >= 0.5 &&
                s.province !== 'ON'
              ? ` (ON bar excludes OHP while viewing ${s.shortName}; Plan A includes OHP)`
              : '';
        if (tiedCounts[0] === list.length) {
          this.captionEl.innerHTML = `${bold('All 13 jurisdictions tie')} at ${bold(taxFormatMoney(s.afterTaxIncome))} after-tax (${taxFormatMoney(s.totalTax)} tax) at ${bold(taxFormatMoney(s.grossIncome))}${ohpCaveat}. Click any province bar to switch.`;
        } else if (myRank === 1) {
          this.captionEl.innerHTML =
            myTieCount > 1
              ? `${bold(s.provinceName)} ties for ${bold('#1')} in Canada with ${myTieCount - 1} other jurisdiction${myTieCount === 2 ? '' : 's'} at ${bold(taxFormatMoney(s.afterTaxIncome))} after-tax${ohpCaveat}. Click any bar to switch.`
              : `${bold(s.provinceName)} keeps the most after-tax income in Canada at ${bold(taxFormatMoney(s.grossIncome))} (${bold(taxFormatMoney(s.afterTaxIncome))})${ohpCaveat}. Click any bar to switch.`;
        } else {
          const diff = best.afterTaxIncome - s.afterTaxIncome;
          const rankText = myTieCount > 1 ? `Tied #${myRank}` : `#${myRank}`;
          this.captionEl.innerHTML = `${bold(s.provinceName)} ranks ${bold(`${rankText} of 13`)} in take-home pay (${bold(taxFormatMoney(diff))} less than ${bold(best.provinceName)} at ${taxFormatMoney(best.afterTaxIncome)})${ohpCaveat}. Click any province bar to switch.`;
        }
      }
    }
  }

  /** Computes competition rankings (1, 1, 3...) across cachedRankedProvinces with $0.50 tie tolerance. */
  private computeProvinceRanks(): { ranks: number[]; tiedCounts: number[] } {
    const list = this.cachedRankedProvinces;
    const ranks: number[] = [];
    for (let i = 0; i < list.length; i++) {
      if (i > 0 && Math.abs(list[i]!.afterTaxIncome - list[i - 1]!.afterTaxIncome) < 0.5) {
        ranks.push(ranks[i - 1]!);
      } else {
        ranks.push(i + 1);
      }
    }
    const counts = new Map<number, number>();
    for (const r of ranks) counts.set(r, (counts.get(r) ?? 0) + 1);
    const tiedCounts = ranks.map((r) => counts.get(r) ?? 1);
    return { ranks, tiedCounts };
  }

  // ---------- Pointer / Keyboard Interaction & Tooltips ----------

  private hitTest(slide: TaxSlideDef, x: number, y: number): number | null {
    const a = this.analysis;
    if (!a) return null;

    if (slide.id === 'brackets' || slide.id === 'types' || slide.id === 'provinces') {
      const rects = this.cachedBarRects[slide.id] || [];
      for (let i = 0; i < rects.length; i++) {
        const r = rects[i]!;
        if (y >= r.y - 3 && y <= r.y + r.h + 3) return i;
      }
      return null;
    }

    if (slide.id === 'curve') {
      const dims = this.getSlideDims(slide, { top: 22, right: 20, bottom: 34, left: 56 }, 250, 410);
      const rel = x - dims.padding.left;
      if (rel < -6 || rel > dims.plotWidth + 6 || this.cachedCurvePts.length < 2) return null;
      return Math.round(Math.max(0, Math.min(1, rel / dims.plotWidth)) * (this.cachedCurvePts.length - 1));
    }

    if (slide.id === 'rates') {
      const dims = this.getSlideDims(slide, { top: 22, right: 20, bottom: 34, left: 48 }, 250, 410);
      const rel = x - dims.padding.left;
      if (rel < -6 || rel > dims.plotWidth + 6 || this.cachedRatePts.length < 2) return null;
      const targetInc = Math.max(0, Math.min(1, rel / dims.plotWidth)) * this.cachedRateMax;
      // Nearest income search because cachedRatePts has non-uniformly spaced statutory breakpoints
      let bestIdx = 0;
      let bestDist = Infinity;
      for (let i = 0; i < this.cachedRatePts.length; i++) {
        const d = Math.abs(this.cachedRatePts[i]!.income - targetInc);
        if (d < bestDist) {
          bestDist = d;
          bestIdx = i;
        }
      }
      return bestIdx;
    }
    return null;
  }

  private buildTooltipHtml(slide: TaxSlideDef, idx: number): string | null {
    const a = this.analysis;
    if (!a) return null;

    if (slide.id === 'brackets') {
      const sl = a.selected.combinedSlices[idx];
      if (!sl) return null;
      return `
        <div class="tip-header">${taxFormatMoney(sl.min)} – ${taxFormatMoney(sl.max)}</div>
        <div class="tip-row muted"><span>Income in slice:</span> <strong>${taxFormatMoney(sl.incomeInSlice)}</strong></div>
        <div class="tip-row"><span>Combined rate:</span> <strong>${taxFormatPercent(sl.combinedRate)}</strong></div>
        <div class="tip-row muted"><span>Fed ${taxFormatPercent(sl.federalRate)} · ${escHtml(a.selected.shortName)} ${taxFormatPercent(sl.provincialRate)}</span></div>
        <div class="tip-divider"></div>
        <div class="tip-row good"><span>You keep:</span> <strong>${taxFormatMoney(sl.keptInSlice)}</strong></div>
        <div class="tip-row interest"><span>Tax paid:</span> <strong>${taxFormatMoney(sl.taxInSlice)}</strong></div>
      `;
    }

    if (slide.id === 'curve') {
      const pt = this.cachedCurvePts[idx];
      if (!pt) return null;
      const cta =
        this.lastPointerType === 'keyboard'
          ? `Press Enter to set income to ${taxFormatMoney(pt.income)}`
          : this.lastPointerType === 'touch'
            ? `Tap again to set income to ${taxFormatMoney(pt.income)}`
            : `Click to set income to ${taxFormatMoney(pt.income)}`;
      const appliedRrsp = Math.min(pt.income, a.inputs.rrspContribution);
      const rrspRow =
        a.inputs.rrspContribution > 0
          ? `<div class="tip-row muted"><span>RRSP deducted:</span> <strong>${taxFormatMoney(appliedRrsp)}</strong></div>`
          : '';
      return `
        <div class="tip-header">${taxFormatMoney(pt.income)} <span class="tip-sub">· ${a.selected.shortName} ${a.inputs.year}</span></div>
        <div class="tip-row good"><span>You keep:</span> <strong>${taxFormatMoney(pt.afterTax)} (${taxFormatPercent(pt.keepPct, 1)})</strong></div>
        <div class="tip-row interest"><span>Total tax:</span> <strong>${taxFormatMoney(pt.totalTax)} (${taxFormatPercent(pt.taxPct, 1)})</strong></div>
        ${rrspRow}
        <div class="tip-row muted"><span>Marginal rate:</span> <strong>${taxFormatPercent(pt.marginalRate)}</strong></div>
        <div class="tip-divider"></div>
        <div class="tip-cta">${cta}</div>
      `;
    }

    if (slide.id === 'rates') {
      const pt = this.cachedRatePts[idx];
      if (!pt) return null;
      const cta =
        this.lastPointerType === 'keyboard'
          ? `Press Enter to set income to ${taxFormatMoney(pt.income)}`
          : this.lastPointerType === 'touch'
            ? `Tap again to set income to ${taxFormatMoney(pt.income)}`
            : `Click to set income to ${taxFormatMoney(pt.income)}`;
      const appliedRrsp = Math.min(pt.income, a.inputs.rrspContribution);
      const rrspRow =
        a.inputs.rrspContribution > 0
          ? `<div class="tip-row muted"><span>Taxable (after RRSP):</span> <strong>${taxFormatMoney(Math.max(0, pt.income - appliedRrsp))}</strong></div>`
          : '';
      const ohpRow =
        a.inputs.province === 'ON' && a.inputs.includeOhp
          ? `<div class="tip-row muted"><span>Avg rate includes OHP; marginal excl. OHP ramps</span></div>`
          : '';
      return `
        <div class="tip-header">${taxFormatMoney(pt.income)} <span class="tip-sub">· ${a.selected.shortName} ${a.inputs.year}</span></div>
        <div class="tip-row interest"><span>Marginal rate:</span> <strong>${taxFormatPercent(pt.marginalRate)}</strong></div>
        <div class="tip-row"><span>Average rate:</span> <strong>${taxFormatPercent(pt.averageRate)}</strong></div>
        <div class="tip-row good"><span>You keep:</span> <strong>${taxFormatMoney(pt.afterTax)}</strong></div>
        ${rrspRow}
        ${ohpRow}
        <div class="tip-divider"></div>
        <div class="tip-cta">${cta}</div>
      `;
    }

    if (slide.id === 'types') {
      const item = this.cachedTypeBars[idx];
      if (!item) return null;
      const crossed = Math.abs(item.rate - item.marginalRate) >= 0.0005;
      const tax10kDisplay = Math.abs(item.taxOn10k) < 0.5 ? 0 : Math.sign(item.taxOn10k) * Math.round(Math.abs(item.taxOn10k));
      const keep10kDisplay = 10_000 - tax10kDisplay;
      const negNote =
        item.taxOn10k < -0.5
          ? `<div class="tip-divider"></div><div class="tip-row muted"><span>Non-refundable DTC offsets existing income tax (floored at $0 per jurisdiction)</span></div>`
          : '';
      return `
        <div class="tip-header">${item.label} <span class="tip-sub">· ${item.sublabel}</span></div>
        <div class="tip-row"><span>Next $10k eff. rate:</span> <strong>${taxFormatPercent(item.rate)}</strong></div>
        ${crossed ? `<div class="tip-row muted"><span>Next-dollar marginal:</span> <strong>${taxFormatPercent(item.marginalRate)}</strong></div>` : ''}
        <div class="tip-row good"><span>Keep per $10k:</span> <strong>${taxFormatMoney(keep10kDisplay)}</strong></div>
        <div class="tip-row interest"><span>Tax per $10k:</span> <strong>${taxFormatMoney(tax10kDisplay)}</strong></div>
        ${negNote}
      `;
    }

    if (slide.id === 'provinces') {
      const p = this.cachedRankedProvinces[idx];
      if (!p) return null;
      const { ranks, tiedCounts } = this.computeProvinceRanks();
      const myRank = ranks[idx]!;
      const rankBadge = tiedCounts[idx]! > 1 ? `Tied #${myRank}` : `#${myRank}`;
      const diff = p.afterTaxIncome - a.selected.afterTaxIncome;
      const diffStr =
        p.province === a.inputs.province
          ? 'Current selection'
          : Math.abs(diff) < 0.5
            ? `Tied with ${a.selected.shortName}`
            : `${diff >= 0 ? '+' : '−'}${taxFormatMoney(Math.abs(diff))} vs. ${a.selected.shortName}`;
      const actionCue =
        this.lastPointerType === 'keyboard'
          ? 'Press Enter to switch'
          : this.lastPointerType === 'touch'
            ? 'Tap again to switch'
            : 'Click to switch';
      return `
        <div class="tip-header">${escHtml(p.provinceName)} <span class="tip-sub">· ${rankBadge}</span></div>
        <div class="tip-row good"><span>After-tax income:</span> <strong>${taxFormatMoney(p.afterTaxIncome)}</strong></div>
        <div class="tip-row interest"><span>Tax payable:</span> <strong>${taxFormatMoney(p.totalTax)} (${taxFormatPercent(p.averageRate)})</strong></div>
        <div class="tip-row muted"><span>Marginal rate:</span> <strong>${taxFormatPercent(p.marginal.ordinary)}</strong></div>
        <div class="tip-divider"></div>
        <div class="tip-cta">${p.province === a.inputs.province ? escHtml(diffStr) : `${escHtml(diffStr)} · ${actionCue}`}</div>
      `;
    }

    return null;
  }

  private positionTooltip(html: string, clientX: number, clientY: number) {
    this.tooltipEl.innerHTML = html;
    this.tooltipEl.style.left = '0px';
    this.tooltipEl.hidden = false;
    const cardRect = this.card.getBoundingClientRect();
    const tw = this.tooltipEl.offsetWidth || 210;
    const th = this.tooltipEl.offsetHeight || 110;
    let left = clientX - cardRect.left + 14;
    if (left + tw > cardRect.width - 10) left = clientX - cardRect.left - tw - 14;
    left = Math.max(10, Math.min(cardRect.width - tw - 10, left));
    let top = clientY - cardRect.top - th - 12;
    if (top < 10) top = clientY - cardRect.top + 16;
    top = Math.max(8, Math.min(cardRect.height - th - 8, top));
    this.tooltipEl.style.left = `${Math.round(left)}px`;
    this.tooltipEl.style.top = `${Math.round(top)}px`;
  }

  private hideTooltip(redraw = true) {
    const slide = this.slides[this.activeIndex];
    let hadHover = false;
    (Object.keys(this.hoverMap) as TaxSlideId[]).forEach((k) => {
      if (this.hoverMap[k] !== null) {
        this.hoverMap[k] = null;
        hadHover = true;
      }
    });
    this.touchArmed = null;
    this.tooltipEl.hidden = true;
    if (redraw && hadHover && slide) this.drawSlide(slide);
  }

  private applyAt(slide: TaxSlideDef, idx: number) {
    if (!this.onApply) return;
    if (slide.id === 'curve') {
      const pt = this.cachedCurvePts[idx];
      if (pt) {
        this.onApply({
          patch: { income: pt.income },
          message: `Income set to ${taxFormatMoney(pt.income)}`
        });
      }
    } else if (slide.id === 'rates') {
      const pt = this.cachedRatePts[idx];
      if (pt) {
        this.onApply(buildRateCurveApplyAction(pt.income));
      }
    } else if (slide.id === 'provinces') {
      const p = this.cachedRankedProvinces[idx];
      if (p && this.analysis) {
        if (p.province !== this.analysis.inputs.province) {
          this.onApply({
            patch: { province: p.province as ProvinceCode },
            message: `Switched to ${p.provinceName}`
          });
        } else {
          this.hideTooltip(true);
        }
      }
    }
  }

  private itemCount(slide: TaxSlideDef): number {
    if (slide.id === 'brackets') return this.analysis?.selected.combinedSlices.length ?? 0;
    if (slide.id === 'curve') return this.cachedCurvePts.length;
    if (slide.id === 'rates') return this.cachedRatePts.length;
    if (slide.id === 'types') return (this.analysis?.inputs.income ?? 0) > 0 ? this.cachedTypeBars.length : 0;
    if (slide.id === 'provinces') return (this.analysis?.inputs.income ?? 0) > 0 ? this.cachedRankedProvinces.length : 0;
    return 0;
  }

  private bindEvents() {
    this.tabs.forEach((tab, idx) => {
      tab.addEventListener('click', () => this.goToSlide(idx));
      tab.addEventListener('keydown', (e) => {
        if (e.key === 'ArrowRight') {
          e.preventDefault();
          this.goToSlide(idx + 1, true);
        } else if (e.key === 'ArrowLeft') {
          e.preventDefault();
          this.goToSlide(idx - 1, true);
        } else if (e.key === 'Home') {
          e.preventDefault();
          this.goToSlide(0, true);
        } else if (e.key === 'End') {
          e.preventDefault();
          this.goToSlide(this.slides.length - 1, true);
        }
      });
    });

    this.dots.forEach((dot, idx) => dot.addEventListener('click', () => this.goToSlide(idx)));
    this.prevBtn?.addEventListener('click', () => this.goToSlide(this.activeIndex - 1));
    this.nextBtn?.addEventListener('click', () => this.goToSlide(this.activeIndex + 1));
    this.expandBtn.addEventListener('click', () => this.setExpanded(!this.isExpanded));

    document.addEventListener('keydown', (e) => {
      if (e.key !== 'Escape' || e.defaultPrevented || !this.isExpanded) return;
      if (!this.tooltipEl.hidden) {
        this.hideTooltip(true);
        return;
      }
      e.preventDefault();
      const focusInsideCard = document.activeElement instanceof Node && this.card.contains(document.activeElement);
      this.setExpanded(false);
      if (focusInsideCard) this.expandBtn.focus();
    });

    // Viewport keyboard navigation (Left/Right switch charts, Up/Down inspect points, Enter applies)
    this.viewport.addEventListener('keydown', (e) => {
      const slide = this.slides[this.activeIndex];
      if (!slide) return;
      if (e.key === 'ArrowRight') {
        e.preventDefault();
        this.goToSlide(this.activeIndex + 1);
      } else if (e.key === 'ArrowLeft') {
        e.preventDefault();
        this.goToSlide(this.activeIndex - 1);
      } else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        e.preventDefault();
        const count = this.itemCount(slide);
        if (count <= 0) return;
        this.lastPointerType = 'keyboard';
        const cur = this.hoverMap[slide.id];
        const next =
          cur === null
            ? 0
            : e.key === 'ArrowDown'
              ? (cur + 1) % count
              : (cur - 1 + count) % count;
        this.hoverMap[slide.id] = next;
        this.drawSlide(slide);
        const html = this.buildTooltipHtml(slide, next);
        if (html) {
          const rect = slide.canvas.getBoundingClientRect();
          this.positionTooltip(html, rect.left + rect.width * 0.5, rect.top + rect.height * 0.45);
          const sr = document.getElementById('sr-summary');
          if (sr) sr.textContent = stripHtml(html);
        }
      } else if (e.key === 'Enter') {
        const cur = this.hoverMap[slide.id];
        if (cur !== null) {
          e.preventDefault();
          this.applyAt(slide, cur);
        }
      } else if (e.key === 'Escape') {
        if (!this.tooltipEl.hidden) {
          e.preventDefault();
          this.hideTooltip(true);
        }
      }
    });

    this.viewport.addEventListener('blur', () => {
      this.hideTooltip(true);
    });

    // Per-canvas pointer hover & click (with two-tap preview-then-apply on touch)
    for (const slide of this.slides) {
      slide.canvas.addEventListener('pointerdown', (e) => {
        this.lastPointerType = e.pointerType || 'mouse';
      });

      slide.canvas.addEventListener('pointermove', (e) => {
        this.lastPointerType = e.pointerType || 'mouse';
        if (e.pointerType === 'touch') return;
        const rect = slide.canvas.getBoundingClientRect();
        const idx = this.hitTest(slide, e.clientX - rect.left, e.clientY - rect.top);
        if (idx === null) {
          if (this.hoverMap[slide.id] !== null) this.hideTooltip(true);
          return;
        }
        this.hoverMap[slide.id] = idx;
        this.drawSlide(slide);
        const html = this.buildTooltipHtml(slide, idx);
        if (html) this.positionTooltip(html, e.clientX, e.clientY);
      });

      slide.canvas.addEventListener('pointerleave', (e) => {
        if (e.pointerType !== 'touch') this.hideTooltip(true);
      });
      slide.canvas.addEventListener('pointercancel', () => this.hideTooltip(true));

      slide.canvas.addEventListener('click', (e) => {
        const rect = slide.canvas.getBoundingClientRect();
        const idx = this.hitTest(slide, e.clientX - rect.left, e.clientY - rect.top);
        if (idx === null) {
          if (this.hoverMap[slide.id] !== null || !this.tooltipEl.hidden) this.hideTooltip(true);
          return;
        }
        const isClickableSlide = slide.id === 'curve' || slide.id === 'rates' || slide.id === 'provinces';
        if (this.lastPointerType === 'touch') {
          const alreadyArmed =
            isClickableSlide &&
            this.touchArmed !== null &&
            this.touchArmed.slideId === slide.id &&
            (slide.id === 'provinces'
              ? this.touchArmed.idx === idx
              : Math.abs(this.touchArmed.x - e.clientX) <= 22);
          if (!alreadyArmed) {
            this.touchArmed = isClickableSlide ? { slideId: slide.id, idx, x: e.clientX } : null;
            this.hoverMap[slide.id] = idx;
            this.drawSlide(slide);
            const html = this.buildTooltipHtml(slide, idx);
            if (html) this.positionTooltip(html, e.clientX, e.clientY);
            return;
          }
          this.touchArmed = null;
        }
        if (isClickableSlide) this.applyAt(slide, idx);
      });
    }

    // Dismiss touch-pinned tooltips when tapping outside the chart card
    document.addEventListener('pointerdown', (e) => {
      if (!this.tooltipEl.hidden && !this.card.contains(e.target as Node)) {
        this.hideTooltip(true);
      }
    });

    if (typeof ResizeObserver !== 'undefined') {
      this.resizeObserver = new ResizeObserver(() => {
        const active = this.slides[this.activeIndex];
        if (active) this.drawSlide(active);
      });
      this.resizeObserver.observe(this.viewport);
    }
  }
}
