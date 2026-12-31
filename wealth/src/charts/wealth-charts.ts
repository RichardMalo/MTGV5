/**
 * TrueWealth — Interactive 8-Slide Retina Canvas Chart Suite.
 *
 *  0. growth        Wealth Growth Over Time (stacked areas, real/nominal lens, pinned ghost, milestone jewels)
 *  1. annual        Annual Wealth Engine (stacked Contributions + Growth bars per year)
 *  2. waiting       Cost of Waiting                                       → insight-charts.ts
 *  3. strategies    Ways to Grow Leaderboard (click to apply)             → insight-charts.ts
 *  4. tipping       Compounding Tipping Point (growth overtakes deposits) → insight-charts.ts
 *  5. contribution  Contribution Power Curve (click to apply)             → insight-charts.ts
 *  6. scenarios     Market Scenarios + S&P 500 1928–2024 Historical Band  → insight-charts.ts
 *  7. breakdown     Final Wealth Breakdown (Nominal vs. Today's Dollars + Fee Drag)
 */

import { WealthAnalysis } from '../core/types.js';
import {
  formatAge,
  wlthFormatCompactMoney,
  wlthFormatMoney,
  wlthFormatMonthYear,
  formatMultiplier,
  wlthFormatSignedMoney,
  formatYearsShort
} from '../core/format.js';
import {
  WlthMilestoneData,
  activeBalance,
  balanceAtYears,
  wlthBuildMilestones
} from '../core/scenarios.js';
import {
  WlthChartPadding,
  drawDot,
  wlthDrawEmptyState,
  drawGuideLine,
  drawHorizonAxis,
  wlthDrawMoneyGrid,
  wlthDrawPill,
  wlthFont,
  wlthGetMilestoneColor,
  wlthGetNiceTicks,
  wlthGetThemeColors,
  wlthInitHiDpiCanvas,
  wlthIsPrintMode,
  wlthPrefersReducedMotion,
  strokePolyline
} from './chart-utils.js';
import {
  WlthApplyAction,
  WLTH_INSIGHT_CHARTS,
  WlthInsightChart,
  WlthInsightData,
  wlthComputeInsights,
  wlthComputeSignedAxisScale
} from './insight-charts.js';

export { wlthGetNiceTicks as getNiceTicks, wlthGetThemeColors as getThemeColors, wlthInitHiDpiCanvas as initHiDpiCanvas, wlthSetPrintLightMode as setPrintLightMode } from './chart-utils.js';
export type { WlthChartThemeColors as ChartThemeColors } from './chart-utils.js';

const wlthStripHtml = (html: string): string => html.replace(/<[^>]*>/g, '').replace(/\s+/g, ' ').trim();

type WlthBuiltInChartId = 'growth' | 'annual' | 'breakdown';

interface WlthSlideDef {
  id: string;
  title: string;
  el: HTMLElement;
  insight?: WlthInsightChart;
  canvas: HTMLCanvasElement;
}

export interface WlthChartsManagerOptions {
  onApply?: (action: WlthApplyAction, chartId: string) => void;
  onMilestoneClick?: (milestone: WlthMilestoneData) => void;
}

export class WealthChartsManager {
  private card: HTMLElement;
  private viewport: HTMLElement;
  private titleEl: HTMLElement;
  private captionEl: HTMLElement | null;
  private expandBtn: HTMLButtonElement;
  private tabsEl: HTMLElement | null;
  private tabs: HTMLButtonElement[] = [];
  private dots: HTMLButtonElement[] = [];
  private prevBtn: HTMLButtonElement | null = null;
  private nextBtn: HTMLButtonElement | null = null;

  private canvasGrowth: HTMLCanvasElement;
  private canvasAnnual: HTMLCanvasElement;
  private canvasBreakdown: HTMLCanvasElement;

  private slides: WlthSlideDef[] = [];
  private dirtySlides = new Set<string>();
  private tooltipEl: HTMLElement;

  // Legend toggles
  private pinnedLegend: HTMLElement | null;
  private secondaryLensLegend: HTMLElement | null;
  private feeDragLegend: HTMLElement | null;

  // State
  private activeIndex = 0;
  private isExpanded = false;
  private currentAnalysis: WealthAnalysis | null = null;
  private pinnedAnalysis: WealthAnalysis | null = null;
  private milestones: WlthMilestoneData[] = [];
  private growthMilestoneHits: Array<{ milestone: WlthMilestoneData; x: number; y: number; color: string }> = [];
  private insightData: WlthInsightData | null = null;
  private hasPlan = false;
  private lastViewportWidth = 0;
  private resizeObserver: ResizeObserver | null = null;
  private isProgrammaticScrolling = false;
  private isResizeSnapping = false;
  private programmaticScrollTimer: ReturnType<typeof setTimeout> | undefined;
  private scrollDebounceTimer: ReturnType<typeof setTimeout> | undefined;
  private touchHideTimer: ReturnType<typeof setTimeout> | undefined;
  private expandTimer: ReturnType<typeof setTimeout> | undefined;
  private neighborPaintRaf: number | null = null;
  private isTouchScrubbing = false;
  private darkSchemeMql: MediaQueryList | null = null;
  private onColorSchemeChange: (() => void) | null = null;
  private onWindowScroll: (() => void) | null = null;
  private onOutsidePointerDown: ((e: PointerEvent) => void) | null = null;
  private onDocumentKeyDown: ((e: KeyboardEvent) => void) | null = null;
  private readonly options: WlthChartsManagerOptions;

  // Hover states
  private hoverGrowthYearIdx: number | null = null;
  private hoverGrowthMilestone: WlthMilestoneData | null = null;
  private hoverAnnualYearIdx: number | null = null;
  private hoverAnnualCategory: 'contrib' | 'growth' | null = null;
  private hoverBreakdownCol: 'nominal' | 'real' | null = null;
  private hoverBreakdownSeg: 'start' | 'contrib' | 'growth' | 'fee' | null = null;
  private insightHover: Record<string, number | null> = {};
  private insightTouchTap: Record<string, number | null> = {};

  private clearInsightTouchTap() {
    for (const key of Object.keys(this.insightTouchTap)) {
      this.insightTouchTap[key] = null;
    }
  }

  constructor(options: WlthChartsManagerOptions = {}) {
    this.options = options;
    this.card = document.getElementById('chart-card') as HTMLElement;
    this.viewport = document.getElementById('chart-carousel-viewport') as HTMLElement;
    this.titleEl = document.getElementById('chart-active-title') as HTMLElement;
    this.captionEl = document.getElementById('chart-caption');
    this.expandBtn = document.getElementById('chart-expand-btn') as HTMLButtonElement;
    this.prevBtn = document.getElementById('chart-prev-btn') as HTMLButtonElement | null;
    this.nextBtn = document.getElementById('chart-next-btn') as HTMLButtonElement | null;
    this.tabsEl = this.card.querySelector<HTMLElement>('.chart-tabs');

    this.tabs = Array.from(document.querySelectorAll<HTMLButtonElement>('.chart-tab-btn'));
    this.dots = Array.from(document.querySelectorAll<HTMLButtonElement>('.chart-dot'));

    this.pinnedLegend = document.getElementById('legend-pinned');
    this.secondaryLensLegend = document.getElementById('legend-secondary-lens');
    this.feeDragLegend = document.getElementById('legend-breakdown-fee');

    this.canvasGrowth = this.setupCanvas('chart-growth');
    this.canvasAnnual = this.setupCanvas('chart-annual');
    this.canvasBreakdown = this.setupCanvas('chart-breakdown');

    const builtIn: Record<WlthBuiltInChartId, HTMLCanvasElement> = {
      growth: this.canvasGrowth,
      annual: this.canvasAnnual,
      breakdown: this.canvasBreakdown
    };

    this.slides = Array.from(this.viewport.querySelectorAll<HTMLElement>('.chart-slide')).map((el, idx) => {
      const id = el.dataset.chart || '';
      const title = el.dataset.title || 'Wealth chart';
      el.classList.toggle('active', idx === 0);
      el.setAttribute('aria-hidden', idx === 0 ? 'false' : 'true');
      const insight = WLTH_INSIGHT_CHARTS[id];
      if (insight) {
        this.insightHover[id] = null;
        return { id, title, el, insight, canvas: this.setupCanvas(`chart-${id}`) };
      }
      const canvas = builtIn[id as WlthBuiltInChartId];
      if (!canvas) throw new Error(`Unknown chart slide "${id}".`);
      return { id, title, el, canvas };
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

  private get slideCount(): number {
    return Math.max(1, this.slides.length);
  }

  private setupCanvas(containerId: string): HTMLCanvasElement {
    const container = document.getElementById(containerId);
    if (!container) throw new Error(`Container #${containerId} not found in DOM.`);
    container.innerHTML = '';
    const canvas = document.createElement('canvas');
    canvas.className = 'chart-canvas';
    canvas.setAttribute('role', 'img');
    canvas.setAttribute('aria-label', 'Wealth growth chart');
    canvas.style.display = 'block';
    canvas.style.width = '100%';
    canvas.style.height = '100%';
    container.appendChild(canvas);
    return canvas;
  }

  public render(
    analysis: WealthAnalysis,
    pinnedAnalysis: WealthAnalysis | null = null,
    milestones?: WlthMilestoneData[]
  ) {
    this.currentAnalysis = analysis;
    this.pinnedAnalysis = pinnedAnalysis && pinnedAnalysis.hasPlan ? pinnedAnalysis : null;
    this.hasPlan = analysis.hasPlan;
    this.milestones = milestones ?? (analysis.hasPlan ? wlthBuildMilestones(analysis) : []);
    this.insightData = analysis.hasPlan ? wlthComputeInsights(analysis) : null;
    this.hideTooltip(false);

    if (this.pinnedLegend) {
      const sameCurPinned = Boolean(this.pinnedAnalysis && this.pinnedAnalysis.inputs.currency === analysis.inputs.currency);
      this.pinnedLegend.hidden = !sameCurPinned;
    }
    if (this.secondaryLensLegend) {
      this.secondaryLensLegend.hidden = analysis.inputs.inflationRate <= 0;
      const textNode = this.secondaryLensLegend.querySelector('.legend-lens-text');
      if (textNode) {
        textNode.textContent = analysis.inputs.showRealDollars ? 'Nominal future $' : "Today's dollars";
      }
    }
    if (this.feeDragLegend) {
      const isNetLoss = analysis.plan.totalGrowth <= -1;
      const showCap = isNetLoss || analysis.plan.totalFeeDrag >= 1;
      this.feeDragLegend.hidden = !showCap;
      const labelText = this.feeDragLegend.lastChild;
      if (labelText && labelText.nodeType === Node.TEXT_NODE) {
        labelText.textContent = isNetLoss ? 'Market loss' : 'Fee drag';
      }
    }

    const activeSlide = this.slides[this.activeIndex];
    this.slides.forEach((s) => {
      if (s === activeSlide) {
        this.drawSlide(s);
        this.dirtySlides.delete(s.id);
      } else {
        this.dirtySlides.add(s.id);
      }
    });
    this.scheduleNeighborPrepaint();
    this.updateCaption();
  }

  /** Pre-renders immediate adjacent slides on the next animation frame so touch swipes never flash blank/stale canvases. */
  private scheduleNeighborPrepaint() {
    if (this.neighborPaintRaf !== null) {
      cancelAnimationFrame(this.neighborPaintRaf);
      this.neighborPaintRaf = null;
    }
    this.neighborPaintRaf = requestAnimationFrame(() => {
      this.neighborPaintRaf = null;
      for (const offset of [-1, 1]) {
        const neighbor = this.slides[this.activeIndex + offset];
        if (neighbor && this.dirtySlides.has(neighbor.id)) {
          this.drawSlide(neighbor);
          this.dirtySlides.delete(neighbor.id);
        }
      }
    });
  }

  private drawSlide(slide: WlthSlideDef | undefined) {
    if (!slide) return;
    if (slide.id === 'growth') this.drawGrowthChart();
    else if (slide.id === 'annual') this.drawAnnualChart();
    else if (slide.id === 'breakdown') this.drawBreakdownChart();
    else if (slide.insight) this.drawInsight(slide);
  }

  public drawAll() {
    this.dirtySlides.clear();
    this.drawGrowthChart();
    this.drawAnnualChart();
    this.drawBreakdownChart();
    this.slides.forEach((s) => s.insight && this.drawInsight(s));
  }

  public preparePrintCharts() {
    this.drawAll();
    const a = this.currentAnalysis;
    const growthCapEl = document.getElementById('print-caption-growth');
    const tippingCapEl = document.getElementById('print-caption-tipping');
    if (!a || !this.hasPlan) {
      if (growthCapEl) growthCapEl.innerHTML = '';
      if (tippingCapEl) tippingCapEl.innerHTML = '';
      return;
    }
    if (growthCapEl) growthCapEl.innerHTML = this.builtInCaption('growth', a);
    if (tippingCapEl && this.insightData) {
      tippingCapEl.innerHTML = WLTH_INSIGHT_CHARTS.tipping.caption(a, this.insightData);
    }
  }

  private getDimensions(
    canvas: HTMLCanvasElement,
    defaultHeight = 264,
    padding: WlthChartPadding = { top: 22, right: 20, bottom: 38, left: 66 },
    expandedHeight = 430
  ) {
    const rect = canvas.parentElement?.getBoundingClientRect();
    const fallbackWidth = this.viewport.clientWidth || 320;
    const rawWidth = Math.max(260, rect && rect.width > 0 ? rect.width : fallbackWidth);
    const width = wlthIsPrintMode() ? Math.max(660, rawWidth) : rawWidth;
    const height = this.isExpanded && !wlthIsPrintMode() ? expandedHeight : defaultHeight;
    const plotWidth = Math.max(10, width - padding.left - padding.right);
    const plotHeight = Math.max(10, height - padding.top - padding.bottom);
    return { width, height, padding, plotWidth, plotHeight };
  }

  // =========================================================================
  // Built-in Captions
  // =========================================================================
  private builtInCaption(id: WlthBuiltInChartId, a: WealthAnalysis): string {
    const cur = a.inputs.currency;
    const real = a.inputs.showRealDollars;
    const b = (s: string) => `<strong>${s}</strong>`;
    if (id === 'growth') {
      const endBal = activeBalance(a.plan, real);
      const lastRow = a.plan.rows[a.plan.rows.length - 1];
      const investedDisplay = real && lastRow ? lastRow.realCumulativeContributed : a.plan.totalInvested;
      const growthDisplay = real ? a.plan.realTotalGrowth : a.plan.totalGrowth;
      const growthShareDisplay = endBal > 0 ? Math.max(0, Math.round((growthDisplay / endBal) * 100)) : 0;
      const multDisplay = investedDisplay > 0 ? endBal / investedDisplay : 0;
      const lens = real ? " in today's dollars" : '';
      const targetStr =
        a.inputs.mode === 'age'
          ? formatAge(a.inputs.startAge + a.plan.horizonYears).toLowerCase()
          : wlthFormatMonthYear(a.plan.endDate, cur);
      if (growthDisplay <= -0.5) {
        return `Your ${b(wlthFormatMoney(investedDisplay, cur))} invested finishes at ${b(
          wlthFormatMoney(endBal, cur)
        )}${lens} by ${b(targetStr)} (${b(wlthFormatSignedMoney(growthDisplay, cur))} net loss, ${b(
          formatMultiplier(multDisplay)
        )}).`;
      }
      return `Your ${b(wlthFormatMoney(investedDisplay, cur))} invested grows to ${b(
        wlthFormatMoney(endBal, cur)
      )}${lens} by ${b(targetStr)} — ${b(`${growthShareDisplay}%`)} pure compounding (${b(
        formatMultiplier(multDisplay)
      )}).`;
    }
    if (id === 'annual') {
      const years = a.plan.years;
      if (years.length === 0) return '';
      const gOf = (y: (typeof years)[number]) => (real ? y.realGrowth : y.growth);
      const lens = real ? " (today's $)" : '';
      const first = years[0]!;
      const firstG = gOf(first);
      const firstVerb = firstG <= -0.5 ? 'loses' : 'earns';
      if (years.length === 1) {
        const dur = first.elapsedYears;
        const spanLabel =
          dur < 0.05
            ? `over ${Math.max(1, Math.round(dur * 365.25))} days`
            : dur < 0.96
              ? `over ${Math.max(1, Math.round(dur * 12))} mos`
              : `in Year 1 (${first.calendarYear})`;
        return `${spanLabel.charAt(0).toUpperCase()}${spanLabel.slice(1)}, your portfolio ${firstVerb} ${b(
          wlthFormatSignedMoney(firstG, cur)
        )}${lens}.`;
      }
      // Avoid misreporting any partial final year (< 0.96 yr) as a full single year
      const rawLast = years[years.length - 1]!;
      const prevYr = years[years.length - 2]!;
      const isPartialFinal = rawLast.elapsedYears - prevYr.elapsedYears < 0.96;
      const last = isPartialFinal ? prevYr : rawLast;
      const lastG = gOf(last);
      const lastVerb = lastG <= -0.5 ? 'erodes' : 'generates';
      return `In Year 1 your portfolio ${firstVerb} ${b(
        wlthFormatSignedMoney(firstG, cur)
      )}${lens}; by Year ${last.year} (${last.calendarYear}) annual compounding ${lastVerb} ${b(
        wlthFormatSignedMoney(lastG, cur)
      )}${lens} in a single year.`;
    }
    const nom = wlthFormatMoney(a.plan.endingBalance, cur);
    const realStr = wlthFormatMoney(a.plan.realEndingBalance, cur);
    const feeNote =
      a.plan.totalFeeDrag >= 100
        ? ` Annual ${a.inputs.feeRate}% fees cost ${b(wlthFormatMoney(a.plan.totalFeeDrag, cur))} over the horizon.`
        : '';
    return `Your ending balance reaches ${b(nom)} nominal (${b(realStr)} in today's purchasing power after ${
      a.inputs.inflationRate
    }%/yr inflation).${feeNote}`;
  }

  private updateCaption() {
    if (!this.captionEl) return;
    if (!this.hasPlan || !this.currentAnalysis) {
      this.captionEl.innerHTML = '';
      this.captionEl.hidden = true;
      return;
    }
    const slide = this.slides[this.activeIndex];
    if (!slide) return;
    let html = '';
    if (slide.insight && this.insightData) {
      html = slide.insight.caption(this.currentAnalysis, this.insightData);
    } else if (slide.id === 'growth' || slide.id === 'annual' || slide.id === 'breakdown') {
      html = this.builtInCaption(slide.id, this.currentAnalysis);
    }
    this.captionEl.innerHTML = html;
    this.captionEl.hidden = !html;
  }

  // =========================================================================
  // Slide 0: Wealth Growth Over Time (Stacked Area + Jewels + Pinned Ghost)
  // =========================================================================
  private getGrowthAxisLayout(a: WealthAnalysis): {
    maxYears: number;
    curOffset: number;
    pinOffset: number;
    axisStartAge: number;
    ageAlignedPin: boolean;
  } {
    const pinned = this.pinnedAnalysis;
    const pinSameCur = Boolean(pinned && pinned.inputs.currency === a.inputs.currency && pinned.plan.years.length > 0);
    if (pinSameCur && pinned && a.inputs.mode === 'age' && pinned.inputs.mode === 'age') {
      const axisStartAge = Math.min(a.inputs.startAge, pinned.inputs.startAge);
      const axisEndAge = Math.max(
        a.inputs.startAge + a.plan.horizonYears,
        pinned.inputs.startAge + pinned.plan.horizonYears
      );
      return {
        maxYears: Math.max(axisEndAge - axisStartAge, 1 / 365),
        curOffset: a.inputs.startAge - axisStartAge,
        pinOffset: pinned.inputs.startAge - axisStartAge,
        axisStartAge,
        ageAlignedPin: true
      };
    }
    const pinnedYears = pinSameCur && pinned ? pinned.plan.horizonYears : 0;
    return {
      maxYears: Math.max(a.plan.horizonYears, pinnedYears, 1 / 365),
      curOffset: 0,
      pinOffset: 0,
      axisStartAge: a.inputs.startAge,
      ageAlignedPin: false
    };
  }

  private drawGrowthChart() {
    const dims = this.getDimensions(this.canvasGrowth, 264);
    const ctx = wlthInitHiDpiCanvas(this.canvasGrowth, dims.width, dims.height);
    if (!ctx) return;

    ctx.clearRect(0, 0, dims.width, dims.height);
    this.growthMilestoneHits = [];

    if (!this.hasPlan || !this.currentAnalysis || this.currentAnalysis.plan.years.length === 0) {
      this.canvasGrowth.setAttribute('aria-label', 'Wealth growth chart: enter a plan to view growth.');
      wlthDrawEmptyState(ctx, dims, 'Enter a starting sum or recurring contribution to chart growth.');
      return;
    }

    const a = this.currentAnalysis;
    const pinned = this.pinnedAnalysis;
    const real = a.inputs.showRealDollars;
    const colors = wlthGetThemeColors();
    const cur = a.inputs.currency;

    const layout = this.getGrowthAxisLayout(a);
    const { maxYears, curOffset, pinOffset, axisStartAge, ageAlignedPin } = layout;
    const years = a.plan.years;
    const showSecondary = a.inputs.inflationRate > 0;

    // Build point series (year 0 + each yearly snapshot for crisp smooth rendering)
    const series = [
      {
        elapsed: 0,
        total: a.plan.startingSum,
        invested: a.plan.startingSum,
        starting: a.plan.startingSum,
        secondary: a.plan.startingSum
      },
      ...years.map((y) => {
        const realInvested = Math.max(0, y.realEndBalance - y.realCumulativeGrowth);
        return {
          elapsed: y.elapsedYears,
          total: real ? y.realEndBalance : y.endBalance,
          invested: real ? realInvested : y.cumulativeContributed,
          starting: a.plan.startingSum,
          secondary: real ? y.endBalance : y.realEndBalance
        };
      })
    ];

    const pinSameCur = pinned && pinned.inputs.currency === cur && pinned.plan.years.length > 0;
    let peakVal = Math.max(
      1,
      ...series.map((s) => Math.max(s.total, s.invested, showSecondary ? s.secondary : 0))
    );
    if (pinSameCur) {
      const pinPeak = Math.max(
        pinned.plan.startingSum,
        activeBalance(pinned.plan, real),
        ...pinned.plan.years.map((y) => (real ? y.realEndBalance : y.endBalance))
      );
      peakVal = Math.max(peakVal, pinPeak);
    }

    const yTicks = wlthGetNiceTicks(peakVal, 5);
    const maxY = yTicks[yTicks.length - 1]!;

    const getAxisX = (axisPos: number) => dims.padding.left + (axisPos / maxYears) * dims.plotWidth;
    const getX = (elapsed: number) => getAxisX(curOffset + elapsed);
    const getPinX = (elapsed: number) => getAxisX(pinOffset + elapsed);
    const getY = (val: number) =>
      dims.padding.top + dims.plotHeight - (Math.max(0, val) / maxY) * dims.plotHeight;
    const floor = dims.padding.top + dims.plotHeight;

    const lastRow = a.plan.rows[a.plan.rows.length - 1];
    const ariaInvested = real ? (lastRow?.realCumulativeContributed ?? a.plan.totalInvested) : a.plan.totalInvested;
    this.canvasGrowth.setAttribute(
      'aria-label',
      `Wealth growth chart: ${wlthFormatMoney(ariaInvested, cur)} invested growing to ${wlthFormatMoney(
        activeBalance(a.plan, real),
        cur
      )} over ${formatYearsShort(a.plan.horizonYears)} with ${this.milestones.length} milestones.`
    );

    wlthDrawMoneyGrid(ctx, dims, colors, yTicks, maxY, cur);
    drawHorizonAxis(ctx, dims, colors, a, maxYears, axisStartAge);

    // 1. Compound Growth (or Loss) Layer between invested curve and total curve
    const hasNetLoss = series.some((pt) => pt.total < pt.invested - 0.5);
    const hasNetGain = series.some((pt) => pt.total > pt.invested + 0.5);
    if (hasNetGain) {
      ctx.save();
      ctx.beginPath();
      series.forEach((pt, idx) => {
        const x = getX(pt.elapsed);
        const y = getY(Math.max(pt.total, pt.invested));
        if (idx === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      });
      for (let i = series.length - 1; i >= 0; i--) {
        const pt = series[i]!;
        ctx.lineTo(getX(pt.elapsed), getY(pt.invested));
      }
      ctx.closePath();
      const growthGrad = ctx.createLinearGradient(0, dims.padding.top, 0, floor);
      growthGrad.addColorStop(0, colors.growthTop);
      growthGrad.addColorStop(1, colors.growthBottom);
      ctx.fillStyle = growthGrad;
      ctx.fill();
      ctx.restore();
    }
    if (hasNetLoss) {
      ctx.save();
      ctx.beginPath();
      series.forEach((pt, idx) => {
        const x = getX(pt.elapsed);
        const y = getY(pt.invested);
        if (idx === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      });
      for (let i = series.length - 1; i >= 0; i--) {
        const pt = series[i]!;
        ctx.lineTo(getX(pt.elapsed), getY(Math.min(pt.total, pt.invested)));
      }
      ctx.closePath();
      ctx.fillStyle = colors.lossSoft;
      ctx.fill();
      ctx.restore();
    }

    // 2. Contributions Layer (between startingSum and cumulativeContributed — sapphire gradient)
    ctx.save();
    ctx.beginPath();
    series.forEach((pt, idx) => {
      const x = getX(pt.elapsed);
      const y = getY(Math.min(pt.total, pt.invested));
      if (idx === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    });
    for (let i = series.length - 1; i >= 0; i--) {
      const pt = series[i]!;
      ctx.lineTo(getX(pt.elapsed), getY(Math.min(pt.starting, pt.total)));
    }
    ctx.closePath();
    const contribGrad = ctx.createLinearGradient(0, dims.padding.top, 0, floor);
    contribGrad.addColorStop(0, colors.contribTop);
    contribGrad.addColorStop(1, colors.contribBottom);
    ctx.fillStyle = contribGrad;
    ctx.fill();
    ctx.restore();

    // 3. Starting Sum Base Layer (indigo translucent strip)
    if (a.plan.startingSum > 0) {
      ctx.save();
      ctx.beginPath();
      series.forEach((pt, idx) => {
        const x = getX(pt.elapsed);
        const y = getY(Math.min(pt.starting, pt.total));
        if (idx === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      });
      ctx.lineTo(getX(series[series.length - 1]!.elapsed), floor);
      ctx.lineTo(getX(0), floor);
      ctx.closePath();
      ctx.fillStyle = colors.principalSoft;
      ctx.fill();
      ctx.restore();
    }

    // 4. Secondary Lens Curve (Today's Dollars when viewing Nominal, or Nominal when viewing Real)
    if (showSecondary) {
      strokePolyline(
        ctx,
        series.map((pt) => [getX(pt.elapsed), getY(pt.secondary)]),
        colors.baselineColor,
        1.5,
        [5, 4]
      );
    }

    // 5. Pinned Plan A Ghost Curve (aligned by Age in Age mode, or elapsedYears in Date mode)
    if (pinSameCur) {
      const pinPts: Array<[number, number]> = [
        [getPinX(0), getY(pinned.plan.startingSum)],
        ...pinned.plan.years.map(
          (y) => [getPinX(y.elapsedYears), getY(real ? y.realEndBalance : y.endBalance)] as [number, number]
        )
      ];
      strokePolyline(ctx, pinPts, colors.pinnedColor, 2.1, [6, 4]);
    }

    // 6. Total Invested Boundary Stroke (sapphire — true invested principal even during net market losses)
    strokePolyline(
      ctx,
      series.map((pt) => [getX(pt.elapsed), getY(pt.invested)]),
      colors.contribColor,
      1.6
    );

    // 7. Primary Total Wealth Stroke (emerald)
    strokePolyline(
      ctx,
      series.map((pt) => [getX(pt.elapsed), getY(pt.total)]),
      colors.growthColor,
      2.8
    );

    // 8. Milestone Jewel Markers along the Total Wealth Curve
    for (const m of this.milestones) {
      const mx = getX(m.elapsedYears);
      const my = getY(m.balance);
      const color = wlthGetMilestoneColor(m.key, colors);
      this.growthMilestoneHits.push({ milestone: m, x: mx, y: my, color });

      const isHoveredJewel = this.hoverGrowthMilestone?.key === m.key;

      ctx.save();
      ctx.fillStyle = color;
      ctx.globalAlpha = isHoveredJewel ? 0.34 : 0.18;
      ctx.beginPath();
      ctx.arc(mx, my, isHoveredJewel ? 11.5 : 7.5, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();

      drawDot(ctx, mx, my, color, colors.cardBg, isHoveredJewel ? 6 : 4.2);
    }

    // 9. Interactive Hover Crosshair + Dots
    if (this.hoverGrowthYearIdx !== null) {
      const ms = this.hoverGrowthMilestone;
      const msRow =
        ms && a.plan.rows.length > 0
          ? a.plan.rows[Math.max(0, Math.min(a.plan.rows.length - 1, ms.periodIndex - 1))]
          : null;
      const idx = Math.max(0, Math.min(series.length - 1, this.hoverGrowthYearIdx));
      const pt = series[idx]!;
      const elapsedAtHover = ms ? ms.elapsedYears : pt.elapsed;
      const hx = getX(elapsedAtHover);
      const totalAtHover = ms ? ms.balance : pt.total;
      const secondaryAtHover = msRow
        ? real
          ? msRow.balance
          : msRow.realBalance
        : pt.secondary;
      const investedAtHover = msRow
        ? real
          ? msRow.realCumulativeContributed
          : msRow.cumulativeContributed
        : pt.invested;

      drawGuideLine(ctx, hx, dims, colors);

      if (showSecondary) {
        drawDot(ctx, hx, getY(secondaryAtHover), colors.baselineColor, colors.cardBg, 3.8);
      }

      if (pinSameCur && pinned.plan.rows.length > 0) {
        const pinElapsed = ageAlignedPin
          ? elapsedAtHover + (a.inputs.startAge - pinned.inputs.startAge)
          : elapsedAtHover;
        if (pinElapsed >= -1e-6 && pinElapsed <= pinned.plan.horizonYears + 1e-6) {
          const pinVal = balanceAtYears(pinned.plan, Math.max(0, pinElapsed), real);
          drawDot(ctx, hx, getY(pinVal), colors.pinnedColor, colors.cardBg, 4.3);
        }
      }

      drawDot(ctx, hx, getY(investedAtHover), colors.contribColor, colors.cardBg, 4);

      if (ms) {
        const hit = this.growthMilestoneHits.find((h) => h.milestone.key === ms.key);
        if (hit) {
          const pillY = hit.y - 13 < dims.padding.top + 20 ? hit.y + 30 : hit.y - 13;
          wlthDrawPill(
            ctx,
            `${hit.milestone.icon} ${hit.milestone.title}`,
            hit.x,
            pillY,
            hit.color,
            colors.isDark ? '#090b10' : '#ffffff',
            dims
          );
        }
      } else {
        drawDot(ctx, hx, getY(totalAtHover), colors.growthColor, colors.cardBg, 5.4);
      }
    }
  }

  // =========================================================================
  // Slide 1: Annual Wealth Engine (Stacked Contributions + Growth Bars)
  // =========================================================================
  private drawAnnualChart() {
    const dims = this.getDimensions(this.canvasAnnual, 264);
    const ctx = wlthInitHiDpiCanvas(this.canvasAnnual, dims.width, dims.height);
    if (!ctx) return;

    ctx.clearRect(0, 0, dims.width, dims.height);

    if (!this.hasPlan || !this.currentAnalysis || this.currentAnalysis.plan.years.length === 0) {
      this.canvasAnnual.setAttribute('aria-label', 'Annual wealth engine chart: no data.');
      wlthDrawEmptyState(ctx, dims, 'No annual wealth data to chart.');
      return;
    }

    const a = this.currentAnalysis;
    const years = a.plan.years;
    const colors = wlthGetThemeColors();
    const cur = a.inputs.currency;
    const real = a.inputs.showRealDollars;
    const contribOf = (y: (typeof years)[number]) => (real ? y.realContributed : y.contributed);
    const growthOf = (y: (typeof years)[number]) => (real ? y.realGrowth : y.growth);

    this.canvasAnnual.setAttribute(
      'aria-label',
      `Annual wealth engine stacked bar chart across ${years.length} years. ${wlthStripHtml(
        this.builtInCaption('annual', a)
      )}`
    );

    const rawPosAnnual = Math.max(0, ...years.map((y) => Math.max(0, contribOf(y)) + Math.max(0, growthOf(y))));
    const minNegAnnual = Math.min(0, ...years.map((y) => Math.min(0, growthOf(y))));
    const { hasNeg, ticks: axisTicks, maxY, totalSpan } = wlthComputeSignedAxisScale(rawPosAnnual, minNegAnnual);
    const zeroY = dims.padding.top + (maxY / totalSpan) * dims.plotHeight;

    if (!hasNeg) {
      wlthDrawMoneyGrid(ctx, dims, colors, axisTicks, maxY, cur);
    } else {
      // Custom grid supporting a $0 baseline with negative market loss bars extending downward
      ctx.save();
      ctx.font = wlthFont(10.5, 500);
      ctx.textAlign = 'right';
      ctx.textBaseline = 'middle';
      for (const tick of axisTicks) {
        const y = dims.padding.top + ((maxY - tick) / totalSpan) * dims.plotHeight;
        ctx.strokeStyle = tick === 0 ? colors.mutedColor : colors.gridColor;
        ctx.lineWidth = tick === 0 ? 1.2 : 1;
        ctx.beginPath();
        ctx.moveTo(dims.padding.left, y);
        ctx.lineTo(dims.padding.left + dims.plotWidth, y);
        ctx.stroke();
        ctx.fillStyle = colors.mutedColor;
        const lbl =
          tick < 0 ? `−${wlthFormatCompactMoney(Math.abs(tick), cur)}` : wlthFormatCompactMoney(tick, cur);
        ctx.fillText(lbl, dims.padding.left - 8, y);
      }
      ctx.restore();
    }

    const floor = dims.padding.top + dims.plotHeight;
    const slotW = dims.plotWidth / years.length;
    const barW = Math.max(3, Math.min(24, slotW * 0.72));

    const maxLabels = Math.max(4, Math.floor(dims.plotWidth / (dims.width < 460 ? 44 : 56)));
    const step = Math.max(1, Math.ceil(years.length / maxLabels));

    years.forEach((yr, idx) => {
      const cx = dims.padding.left + idx * slotW + slotW / 2;
      const bx = cx - barW / 2;
      const isHovered = idx === this.hoverAnnualYearIdx;

      if (isHovered) {
        ctx.fillStyle = colors.isDark ? 'rgba(255, 255, 255, 0.055)' : 'rgba(37, 99, 235, 0.06)';
        ctx.fillRect(cx - slotW / 2, dims.padding.top, slotW, dims.plotHeight);
      }

      let curY = zeroY;

      const drawSeg = (amt: number, baseCol: string, hovCol: string, key: 'contrib' | 'growth', isTop: boolean) => {
        if (amt <= 0) return;
        const h = Math.max(1, (amt / totalSpan) * dims.plotHeight);
        curY -= h;
        const cat = this.hoverAnnualCategory;
        const dimmed = cat !== null && cat !== key;
        ctx.save();
        if (dimmed) ctx.globalAlpha = 0.28;
        ctx.fillStyle = isHovered || cat === key ? hovCol : baseCol;
        ctx.beginPath();
        if (isTop) ctx.roundRect(bx, curY, barW, h, [2.5, 2.5, 0, 0]);
        else ctx.rect(bx, curY, barW, h);
        ctx.fill();
        ctx.restore();
      };

      const yrContrib = contribOf(yr);
      const yrGrowth = growthOf(yr);
      const gPos = Math.max(0, yrGrowth);
      drawSeg(yrContrib, colors.contribColor, colors.contribHover, 'contrib', gPos <= 0);
      if (gPos > 0) {
        drawSeg(gPos, colors.growthColor, colors.growthHover, 'growth', true);
      } else if (yrGrowth < -0.5) {
        const negH = Math.max(1.5, (Math.abs(yrGrowth) / totalSpan) * dims.plotHeight);
        const cat = this.hoverAnnualCategory;
        const dimmed = cat !== null && cat !== 'growth';
        ctx.save();
        if (dimmed) ctx.globalAlpha = 0.28;
        ctx.fillStyle = colors.lossColor;
        ctx.beginPath();
        ctx.roundRect(bx, zeroY, barW, Math.min(negH, floor - zeroY), [0, 0, 2.5, 2.5]);
        ctx.fill();
        ctx.restore();
      }

      const labelText =
        a.inputs.mode === 'age'
          ? dims.width < 480
            ? String(Math.round(yr.age))
            : `Age ${Math.round(yr.age)}`
          : dims.width < 480
            ? `'${String(yr.calendarYear).slice(-2)}`
            : String(yr.calendarYear);

      const nearEnd = idx < years.length - 1 && years.length - 1 - idx < Math.ceil(step * 0.6);
      const collidesHover =
        !isHovered &&
        this.hoverAnnualYearIdx !== null &&
        Math.abs(idx - this.hoverAnnualYearIdx) * slotW < (dims.width < 480 ? 24 : 36);

      if (!collidesHover && ((idx % step === 0 && !nearEnd) || idx === years.length - 1 || isHovered)) {
        ctx.fillStyle = isHovered ? colors.textColor : colors.mutedColor;
        ctx.font = wlthFont(10.5, isHovered ? 700 : 500);
        ctx.textAlign = 'center';
        ctx.fillText(labelText, cx, floor + 20);
      }
    });
  }

  // =========================================================================
  // Slide 7: Final Wealth Breakdown (Nominal vs. Today's Dollars + Fee Drag)
  // =========================================================================
  private drawBreakdownChart() {
    const dims = this.getDimensions(this.canvasBreakdown, 264, { top: 26, right: 20, bottom: 40, left: 66 });
    const ctx = wlthInitHiDpiCanvas(this.canvasBreakdown, dims.width, dims.height);
    if (!ctx) return;

    ctx.clearRect(0, 0, dims.width, dims.height);

    if (!this.hasPlan || !this.currentAnalysis) {
      this.canvasBreakdown.setAttribute('aria-label', 'Final wealth breakdown chart: no data.');
      wlthDrawEmptyState(ctx, dims, 'No wealth breakdown to display.');
      return;
    }

    const a = this.currentAnalysis;
    const colors = wlthGetThemeColors();
    const cur = a.inputs.currency;

    const startAmt = Math.max(0, a.plan.startingSum);
    const contribAmt = Math.max(0, a.plan.totalContributions);
    const totalInvestedAmt = startAmt + contribAmt;
    const isNetLoss = a.plan.totalGrowth <= -1;
    const lossAmt = isNetLoss ? Math.min(totalInvestedAmt, Math.abs(a.plan.totalGrowth)) : 0;
    const endBalSafe = Math.max(0, a.plan.endingBalance);
    // When negative returns erode capital, scale solid Start + Contrib slices proportionally to endingBalance
    const solidScale = isNetLoss && totalInvestedAmt > 0 ? endBalSafe / totalInvestedAmt : 1;
    const startDrawAmt = startAmt * solidScale;
    const contribDrawAmt = contribAmt * solidScale;
    const growthAmt = Math.max(0, a.plan.totalGrowth);
    const feeAmt = Math.max(0, a.plan.totalFeeDrag);
    const grossPotential = Math.max(endBalSafe, totalInvestedAmt) + feeAmt;
    const realEnd = Math.max(0, a.plan.realEndingBalance);

    const maxVal = Math.max(1, grossPotential, realEnd);
    const ticks = wlthGetNiceTicks(maxVal, 5);
    const maxY = ticks[ticks.length - 1]!;

    this.canvasBreakdown.setAttribute(
      'aria-label',
      `Final wealth breakdown: ${wlthFormatMoney(a.plan.totalInvested, cur)} invested and ${wlthFormatSignedMoney(
        a.plan.totalGrowth,
        cur
      )} growth totaling ${wlthFormatMoney(a.plan.endingBalance, cur)} nominal (${wlthFormatMoney(
        a.plan.realEndingBalance,
        cur
      )} in today's dollars).`
    );

    wlthDrawMoneyGrid(ctx, dims, colors, ticks, maxY, cur);

    const floor = dims.padding.top + dims.plotHeight;
    const showRealBar = a.inputs.inflationRate > 0;
    const barW = Math.min(132, Math.max(64, dims.plotWidth * (showRealBar ? 0.28 : 0.38)));
    const nomCenterX = showRealBar
      ? dims.padding.left + dims.plotWidth * 0.32
      : dims.padding.left + dims.plotWidth * 0.5;
    const realCenterX = dims.padding.left + dims.plotWidth * 0.72;

    // --- Left Column: Nominal Stacked Breakdown ---
    const nomX = nomCenterX - barW / 2;
    let curY = floor;

    const drawNomSeg = (
      amt: number,
      baseCol: string,
      hovCol: string,
      key: 'start' | 'contrib' | 'growth',
      isTop: boolean
    ) => {
      if (amt <= 0) return;
      const h = Math.max(2, (amt / maxY) * dims.plotHeight);
      curY -= h;
      const isHov = this.hoverBreakdownSeg === key || (this.hoverBreakdownCol === 'nominal' && this.hoverBreakdownSeg === null);
      const dimmed = this.hoverBreakdownSeg !== null && this.hoverBreakdownSeg !== key;
      ctx.save();
      if (dimmed) ctx.globalAlpha = 0.32;
      ctx.fillStyle = isHov ? hovCol : baseCol;
      ctx.beginPath();
      if (isTop) ctx.roundRect(nomX, curY, barW, h, [5, 5, 0, 0]);
      else ctx.rect(nomX, curY, barW, h);
      ctx.fill();
      ctx.restore();
    };

    drawNomSeg(startDrawAmt, colors.principalColor, colors.principalHover, 'start', contribDrawAmt <= 0 && growthAmt <= 0);
    drawNomSeg(contribDrawAmt, colors.contribColor, colors.contribHover, 'contrib', growthAmt <= 0);
    drawNomSeg(growthAmt, colors.growthColor, colors.growthHover, 'growth', true);

    const solidNomTopY = curY;

    // Dashed Market Loss cap when negative returns erode invested capital, or Fee Drag Ghost Cap
    const ghostCapAmt = isNetLoss ? lossAmt : feeAmt >= 1 ? feeAmt : 0;
    let ghostCapH = 0;
    if (ghostCapAmt >= 1) {
      ghostCapH = Math.max(3, (ghostCapAmt / maxY) * dims.plotHeight);
      const capTop = curY - ghostCapH;
      const isHovFee = this.hoverBreakdownSeg === 'fee';
      ctx.save();
      ctx.fillStyle = colors.lossSoft;
      ctx.beginPath();
      ctx.roundRect(nomX, capTop, barW, ghostCapH, [5, 5, 0, 0]);
      ctx.fill();
      ctx.strokeStyle = colors.lossColor;
      ctx.lineWidth = isHovFee ? 1.8 : 1.2;
      ctx.setLineDash([3, 3]);
      ctx.stroke();
      ctx.restore();
      curY = capTop;
    }

    // Nominal top total label & X-axis title (keep endingBalance anchored to solid bar top when ghost cap is tall)
    ctx.save();
    ctx.textAlign = 'center';
    if (ghostCapAmt >= 1 && ghostCapH >= 22) {
      ctx.font = wlthFont(10.5, 600);
      ctx.fillStyle = colors.lossColor;
      const capLabel = isNetLoss
        ? `−${wlthFormatCompactMoney(lossAmt, cur)} loss`
        : `−${wlthFormatCompactMoney(feeAmt, cur)} fees`;
      ctx.fillText(capLabel, nomCenterX, Math.max(dims.padding.top + 10, curY - 7));
      ctx.font = wlthFont(12, 700);
      ctx.fillStyle = colors.textColor;
      ctx.fillText(wlthFormatCompactMoney(a.plan.endingBalance, cur), nomCenterX, solidNomTopY - 6);
    } else {
      ctx.font = wlthFont(12, 700);
      ctx.fillStyle = colors.textColor;
      const labelY = Math.max(dims.padding.top + 10, (ghostCapAmt >= 1 ? curY : solidNomTopY) - 7);
      ctx.fillText(wlthFormatCompactMoney(a.plan.endingBalance, cur), nomCenterX, labelY);
    }
    ctx.font = wlthFont(11.5, 600);
    ctx.fillStyle = colors.textColor;
    ctx.fillText('Nominal Wealth', nomCenterX, floor + 22);
    ctx.restore();

    // --- Right Column: Today's Dollars (Real Purchasing Power) ---
    if (showRealBar) {
      const realX = realCenterX - barW / 2;
      const realH = Math.max(2, (realEnd / maxY) * dims.plotHeight);
      const realTop = floor - realH;
      const nomTop = floor - (a.plan.endingBalance / maxY) * dims.plotHeight;

      // Dashed inflation erosion cap
      if (a.plan.endingBalance > realEnd + 1) {
        ctx.save();
        ctx.fillStyle = colors.isDark ? 'rgba(148, 163, 184, 0.08)' : 'rgba(100, 116, 139, 0.08)';
        ctx.beginPath();
        ctx.roundRect(realX, nomTop, barW, realTop - nomTop, [5, 5, 0, 0]);
        ctx.fill();
        ctx.strokeStyle = colors.baselineColor;
        ctx.globalAlpha = 0.45;
        ctx.lineWidth = 1.1;
        ctx.setLineDash([3, 3]);
        ctx.stroke();
        ctx.restore();
      }

      // Real purchasing power column
      const realGrad = ctx.createLinearGradient(0, realTop, 0, floor);
      realGrad.addColorStop(0, this.hoverBreakdownCol === 'real' ? colors.contribHover : colors.contribColor);
      realGrad.addColorStop(1, colors.isDark ? 'rgba(96, 165, 250, 0.55)' : 'rgba(37, 99, 235, 0.72)');
      ctx.fillStyle = realGrad;
      ctx.beginPath();
      ctx.roundRect(realX, realTop, barW, realH, a.plan.endingBalance > realEnd + 1 ? 0 : [5, 5, 0, 0]);
      ctx.fill();

      ctx.save();
      ctx.textAlign = 'center';
      ctx.font = wlthFont(12, 700);
      ctx.fillStyle = colors.contribColor;
      ctx.fillText(wlthFormatCompactMoney(realEnd, cur), realCenterX, Math.max(dims.padding.top + 10, realTop - 7));
      ctx.font = wlthFont(11.5, 600);
      ctx.fillStyle = colors.textColor;
      ctx.fillText("Today's Dollars", realCenterX, floor + 22);
      ctx.restore();
    }
  }

  // =========================================================================
  // Registry-Driven Insight Charts
  // =========================================================================
  private insightDims(slide: WlthSlideDef) {
    const chart = slide.insight!;
    return this.getDimensions(slide.canvas, chart.height, chart.padding, chart.expandedHeight);
  }

  private drawInsight(slide: WlthSlideDef) {
    const chart = slide.insight!;
    const dims = this.insightDims(slide);
    const ctx = wlthInitHiDpiCanvas(slide.canvas, dims.width, dims.height);
    if (!ctx) return;
    ctx.clearRect(0, 0, dims.width, dims.height);

    const container = slide.canvas.parentElement;
    if (!this.hasPlan || !this.currentAnalysis || !this.insightData) {
      container?.classList.remove('clickable');
      slide.canvas.setAttribute('aria-label', `${slide.title}: Enter a wealth plan to view this chart.`);
      wlthDrawEmptyState(ctx, dims, 'Enter a wealth plan to see this chart.');
      return;
    }

    const hoverIdx = this.insightHover[chart.id] ?? null;
    const isActionable =
      chart.isClickable(this.currentAnalysis, this.insightData) &&
      (!chart.apply || hoverIdx === null || chart.apply(hoverIdx, this.currentAnalysis, this.insightData) !== null);
    container?.classList.toggle('clickable', isActionable);

    const captionPlain = wlthStripHtml(chart.caption(this.currentAnalysis, this.insightData));
    slide.canvas.setAttribute(
      'aria-label',
      chart.ariaLabel
        ? chart.ariaLabel(this.currentAnalysis, this.insightData)
        : captionPlain
          ? `${slide.title} chart. ${captionPlain}`
          : `${slide.title} chart`
    );

    chart.draw({
      ctx,
      dims,
      a: this.currentAnalysis,
      d: this.insightData,
      colors: wlthGetThemeColors(),
      hover: hoverIdx
    });
  }

  // =========================================================================
  // Carousel Navigation & Expand
  // =========================================================================
  public setActiveIndex(index: number, scrollViewport = true) {
    const bounded = Math.max(0, Math.min(this.slideCount - 1, index));
    const targetLeft = this.viewport ? bounded * this.viewport.clientWidth : 0;
    const alreadyAligned = !this.viewport || Math.abs(this.viewport.scrollLeft - targetLeft) < 2;
    if (this.activeIndex === bounded && (!scrollViewport || alreadyAligned)) return;
    this.activeIndex = bounded;
    this.clearInsightTouchTap();

    const currentSlide = this.slides[this.activeIndex];
    this.slides.forEach((s, idx) => {
      const isActive = idx === this.activeIndex;
      s.el.classList.toggle('active', isActive);
      s.el.setAttribute('aria-hidden', isActive ? 'false' : 'true');
    });

    if (this.titleEl && currentSlide) {
      this.titleEl.textContent = currentSlide.title;
    }

    this.tabs.forEach((tab) => {
      const idx = parseInt(tab.dataset.tab || '0', 10);
      const active = idx === this.activeIndex;
      tab.classList.toggle('active', active);
      tab.setAttribute('aria-selected', String(active));
      tab.tabIndex = active ? 0 : -1;
      if (active && this.tabsEl && this.tabsEl.scrollWidth > this.tabsEl.clientWidth) {
        const targetScroll = tab.offsetLeft - this.tabsEl.clientWidth / 2 + tab.offsetWidth / 2;
        this.tabsEl.scrollTo({
          left: Math.max(0, targetScroll),
          behavior: wlthPrefersReducedMotion() ? 'auto' : 'smooth'
        });
      }
    });

    this.dots.forEach((dot) => {
      const idx = parseInt(dot.dataset.dot || '0', 10);
      const active = idx === this.activeIndex;
      dot.classList.toggle('active', active);
      dot.setAttribute('aria-current', active ? 'true' : 'false');
    });

    this.hideTooltip();
    this.updateCaption();

    if (scrollViewport && this.viewport && !alreadyAligned) {
      this.isProgrammaticScrolling = true;
      this.isResizeSnapping = false;
      clearTimeout(this.scrollDebounceTimer);
      clearTimeout(this.programmaticScrollTimer);
      this.viewport.scrollTo({
        left: targetLeft,
        behavior: wlthPrefersReducedMotion() ? 'auto' : 'smooth'
      });
      this.programmaticScrollTimer = setTimeout(
        () => {
          this.isProgrammaticScrolling = false;
          this.isResizeSnapping = false;
        },
        wlthPrefersReducedMotion() ? 60 : 450
      );
    }

    requestAnimationFrame(() => {
      if (currentSlide) {
        this.drawSlide(currentSlide);
        this.dirtySlides.delete(currentSlide.id);
      }
      this.scheduleNeighborPrepaint();
    });
  }

  private snapViewportInstant(targetLeft: number) {
    if (!this.viewport) return;
    this.isProgrammaticScrolling = true;
    this.isResizeSnapping = true;
    clearTimeout(this.scrollDebounceTimer);
    clearTimeout(this.programmaticScrollTimer);
    // Avoid scrollTo({ behavior: 'instant' }) which throws TypeError in Safari 14–15.3 / Chrome < 111
    const prevBehavior = this.viewport.style.scrollBehavior;
    this.viewport.style.scrollBehavior = 'auto';
    this.viewport.scrollLeft = targetLeft;
    requestAnimationFrame(() => {
      if (this.viewport) this.viewport.style.scrollBehavior = prevBehavior;
    });
    this.programmaticScrollTimer = setTimeout(() => {
      this.isProgrammaticScrolling = false;
      this.isResizeSnapping = false;
    }, 60);
  }

  public toggleExpand() {
    this.isExpanded = !this.isExpanded;
    this.card.classList.toggle('expanded', this.isExpanded);
    this.card.closest('.results')?.classList.toggle('has-expanded-chart', this.isExpanded);
    this.expandBtn.classList.toggle('is-expanded', this.isExpanded);
    const labelEl = this.expandBtn.querySelector<HTMLElement>('.chart-expand-label');
    if (labelEl) {
      labelEl.textContent = this.isExpanded ? 'Shrink' : 'Expand';
    } else {
      this.expandBtn.textContent = this.isExpanded ? '−' : '+';
    }
    this.expandBtn.title = this.isExpanded ? 'Shrink chart' : 'Enlarge chart';
    this.expandBtn.setAttribute('aria-label', this.isExpanded ? 'Shrink chart' : 'Enlarge chart');
    this.expandBtn.setAttribute('aria-expanded', String(this.isExpanded));
    this.hideTooltip();

    clearTimeout(this.expandTimer);
    this.expandTimer = setTimeout(() => {
      this.drawAll();
      this.snapViewportInstant(this.activeIndex * this.viewport.clientWidth);
    }, 260);
    this.drawSlide(this.slides[this.activeIndex]);
  }

  private showTooltip(clientX: number, clientY: number, html: string) {
    const cardRect = this.card.getBoundingClientRect();
    // Measure from left: 0px with transform: none so mobile shrink-to-fit never collapses to half card width
    this.tooltipEl.style.left = '0px';
    this.tooltipEl.style.top = '0px';
    this.tooltipEl.style.transform = 'none';
    this.tooltipEl.innerHTML = html;
    this.tooltipEl.hidden = false;

    const tipW = this.tooltipEl.offsetWidth || 210;
    const tipH = this.tooltipEl.offsetHeight || 96;
    const relX = clientX - cardRect.left;
    const relY = clientY - cardRect.top;

    const minLeft = tipW / 2 + 12;
    const maxLeft = Math.max(minLeft, cardRect.width - tipW / 2 - 12);
    const left = Math.max(minLeft, Math.min(maxLeft, relX));

    // Keep tooltip strictly below the chart header & tabs strip
    const minTop = Math.max(8, this.viewport.offsetTop + 4);
    const maxTop = Math.max(minTop, cardRect.height - tipH - 10);
    const offset = this.isTouchScrubbing ? 28 : 16;
    let top = relY - tipH - offset;
    if (top < minTop) {
      const below = relY + 18;
      top = below + tipH <= cardRect.height - 8 ? below : minTop;
    }
    top = Math.max(minTop, Math.min(maxTop, top));

    this.tooltipEl.style.transform = '';
    this.tooltipEl.style.left = `${left}px`;
    this.tooltipEl.style.top = `${top}px`;
  }

  private hideTooltip(redraw = false) {
    this.tooltipEl.hidden = true;
    this.isTouchScrubbing = false;
    this.clearInsightTouchTap();
    if (!redraw) return;
    let changed = false;
    if (this.hoverGrowthYearIdx !== null || this.hoverGrowthMilestone !== null) {
      this.hoverGrowthYearIdx = null;
      this.hoverGrowthMilestone = null;
      changed = true;
    }
    if (this.hoverAnnualYearIdx !== null) {
      this.hoverAnnualYearIdx = null;
      changed = true;
    }
    if (this.hoverBreakdownCol !== null || this.hoverBreakdownSeg !== null) {
      this.hoverBreakdownCol = null;
      this.hoverBreakdownSeg = null;
      changed = true;
    }
    for (const key of Object.keys(this.insightHover)) {
      if (this.insightHover[key] !== null) {
        this.insightHover[key] = null;
        changed = true;
      }
    }
    if (changed) this.drawSlide(this.slides[this.activeIndex]);
  }

  // =========================================================================
  // Event Binding
  // =========================================================================
  private bindEvents() {
    this.tabs.forEach((tab) => {
      tab.addEventListener('click', () => {
        const idx = parseInt(tab.dataset.tab || '0', 10);
        this.setActiveIndex(idx, true);
      });
      tab.addEventListener('keydown', (e) => {
        let nextIdx: number | null = null;
        if (e.key === 'ArrowRight') nextIdx = (this.activeIndex + 1) % this.slideCount;
        else if (e.key === 'ArrowLeft') nextIdx = (this.activeIndex - 1 + this.slideCount) % this.slideCount;
        else if (e.key === 'Home') nextIdx = 0;
        else if (e.key === 'End') nextIdx = this.slideCount - 1;
        if (nextIdx !== null) {
          e.preventDefault();
          this.setActiveIndex(nextIdx, true);
          this.tabs[nextIdx]?.focus();
        }
      });
    });

    this.dots.forEach((dot) => {
      dot.addEventListener('click', () => {
        const idx = parseInt(dot.dataset.dot || '0', 10);
        this.setActiveIndex(idx, true);
      });
    });

    this.prevBtn?.addEventListener('click', () => {
      this.setActiveIndex((this.activeIndex - 1 + this.slideCount) % this.slideCount, true);
    });
    this.nextBtn?.addEventListener('click', () => {
      this.setActiveIndex((this.activeIndex + 1) % this.slideCount, true);
    });

    this.expandBtn.addEventListener('click', () => this.toggleExpand());

    this.onDocumentKeyDown = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || e.defaultPrevented || !this.isExpanded) return;
      if (document.querySelector('.suite-popover:not([hidden]), .theme-popover:not([hidden])')) return;
      if (!this.tooltipEl.hidden) {
        this.hideTooltip(true);
        return;
      }
      e.preventDefault();
      const focusInsideCard = document.activeElement instanceof Node && this.card.contains(document.activeElement);
      this.toggleExpand();
      if (focusInsideCard) this.expandBtn.focus();
    };
    document.addEventListener('keydown', this.onDocumentKeyDown);

    // Swipe scroll detection (immediately paint any dirty visible slide during drag; debounce active index sync)
    this.viewport.addEventListener(
      'scroll',
      () => {
        if (this.isProgrammaticScrolling || this.isResizeSnapping) return;
        const w = this.viewport.clientWidth;
        if (w > 0 && this.dirtySlides.size > 0) {
          const leftIdx = Math.max(0, Math.min(this.slideCount - 1, Math.floor(this.viewport.scrollLeft / w)));
          const rightIdx = Math.max(0, Math.min(this.slideCount - 1, Math.ceil(this.viewport.scrollLeft / w)));
          for (const visIdx of leftIdx === rightIdx ? [leftIdx] : [leftIdx, rightIdx]) {
            const slide = this.slides[visIdx];
            if (slide && this.dirtySlides.has(slide.id)) {
              this.drawSlide(slide);
              this.dirtySlides.delete(slide.id);
            }
          }
        }
        clearTimeout(this.scrollDebounceTimer);
        this.scrollDebounceTimer = setTimeout(() => {
          const curW = this.viewport.clientWidth;
          if (curW <= 0) return;
          const idx = Math.round(this.viewport.scrollLeft / curW);
          if (idx !== this.activeIndex) {
            this.setActiveIndex(idx, false);
          }
        }, 70);
      },
      { passive: true }
    );

    // Keyboard navigation
    this.viewport.addEventListener('keydown', (e) => {
      if (e.key === 'ArrowRight') {
        e.preventDefault();
        this.setActiveIndex((this.activeIndex + 1) % this.slideCount, true);
      } else if (e.key === 'ArrowLeft') {
        e.preventDefault();
        this.setActiveIndex((this.activeIndex - 1 + this.slideCount) % this.slideCount, true);
      } else if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
        const slide = this.slides[this.activeIndex];
        if (!slide || !this.hasPlan || !this.currentAnalysis) return;
        const a = this.currentAnalysis;
        const rect = slide.canvas.getBoundingClientRect();
        const cx = rect.left + rect.width / 2;
        const cy = rect.top + rect.height * 0.45;
        const announce = (html: string) => {
          const sr = document.getElementById('sr-summary');
          if (sr && html) sr.textContent = wlthStripHtml(html);
        };

        if (slide.insight && this.insightData) {
          const count = slide.insight.itemCount?.(a, this.insightData) ?? 0;
          if (count <= 0) return;
          e.preventDefault();
          const cur = this.insightHover[slide.id] ?? (e.key === 'ArrowDown' ? -1 : count);
          const next = Math.max(0, Math.min(count - 1, cur + (e.key === 'ArrowDown' ? 1 : -1)));
          this.insightHover[slide.id] = next;
          this.drawInsight(slide);
          const html = slide.insight.tooltip(next, a, this.insightData);
          this.showTooltip(cx, cy, html);
          announce(html);
        } else if (slide.id === 'growth') {
          const count = a.plan.years.length + 1;
          e.preventDefault();
          const cur = this.hoverGrowthYearIdx ?? (e.key === 'ArrowDown' ? -1 : count);
          const next = Math.max(0, Math.min(count - 1, cur + (e.key === 'ArrowDown' ? 1 : -1)));
          this.hoverGrowthYearIdx = next;
          this.hoverGrowthMilestone = null;
          this.drawGrowthChart();
          const html = this.buildGrowthTooltipHtml(a, next, null);
          this.showTooltip(cx, cy, html);
          announce(html);
        } else if (slide.id === 'annual' && a.plan.years.length > 0) {
          const count = a.plan.years.length;
          e.preventDefault();
          const cur = this.hoverAnnualYearIdx ?? (e.key === 'ArrowDown' ? -1 : count);
          const next = Math.max(0, Math.min(count - 1, cur + (e.key === 'ArrowDown' ? 1 : -1)));
          this.hoverAnnualYearIdx = next;
          this.drawAnnualChart();
          const yr = a.plan.years[next]!;
          const prevYr = next > 0 ? a.plan.years[next - 1]! : null;
          const yrDur = prevYr ? yr.elapsedYears - prevYr.elapsedYears : yr.elapsedYears;
          const isPartialYr = yrDur < 0.96;
          const partialMos = Math.max(1, Math.round(yrDur * 12));
          const partialSuffix = isPartialYr ? ` <span class="tip-sub">(${partialMos} mo partial yr)</span>` : '';
          const curCode = a.inputs.currency;
          const real = a.inputs.showRealDollars;
          const contribVal = real ? yr.realContributed : yr.contributed;
          const growthVal = real ? yr.realGrowth : yr.growth;
          const balVal = real ? yr.realEndBalance : yr.endBalance;
          const totalAdded = contribVal + growthVal;
          const header =
            a.inputs.mode === 'age'
              ? `${formatAge(yr.age)} · ${yr.calendarYear} <span class="tip-sub">Yr ${yr.year}</span>${partialSuffix}`
              : `${yr.calendarYear} · Year ${yr.year}${partialSuffix}`;
          const html = `
            <div class="tip-header">${header}</div>
            <div class="tip-row ${growthVal <= -0.5 ? 'interest' : 'good'}"><span><i class="swatch growth"></i>Investment ${growthVal <= -0.5 ? 'loss' : 'growth'}${real ? " (today's $)" : ''}:</span> <strong>${wlthFormatSignedMoney(growthVal, curCode)}</strong></div>
            <div class="tip-row plan"><span><i class="swatch contrib"></i>Your contributions:</span> <strong>${wlthFormatMoney(contribVal, curCode)}</strong></div>
            <div class="tip-divider"></div>
            <div class="tip-row total"><span>Total wealth ${totalAdded <= -0.5 ? 'change' : 'added'}:</span> <strong>${wlthFormatSignedMoney(totalAdded, curCode)}</strong></div>
            <div class="tip-row muted"><span>${isPartialYr ? 'Period-end' : 'Year-end'} balance${real ? " (today's $)" : ''}:</span> <strong>${wlthFormatMoney(balVal, curCode)}</strong></div>
          `;
          this.showTooltip(cx, cy, html);
          announce(html);
        } else if (slide.id === 'breakdown') {
          e.preventDefault();
          const showReal = a.inputs.inflationRate > 0;
          const nextCol: 'nominal' | 'real' =
            showReal && this.hoverBreakdownCol === 'nominal' ? 'real' : 'nominal';
          this.hoverBreakdownCol = nextCol;
          this.drawBreakdownChart();
          const curCode = a.inputs.currency;
          const isNetLoss = a.plan.totalGrowth <= -0.5;
          const denom = Math.max(1, isNetLoss ? a.plan.totalInvested : a.plan.endingBalance);
          const pct = (v: number) => `${((v / denom) * 100).toFixed(1)}%${isNetLoss ? ' of invested' : ''}`;
          const html =
            nextCol === 'real'
              ? `<div class="tip-header">Today's Purchasing Power</div>
                 <div class="tip-row plan"><span>Real portfolio value:</span> <strong>${wlthFormatMoney(a.plan.realEndingBalance, curCode)}</strong></div>
                 <div class="tip-row muted"><span>Nominal value:</span> <strong>${wlthFormatMoney(a.plan.endingBalance, curCode)}</strong></div>`
              : `<div class="tip-header">Nominal Wealth Composition</div>
                 <div class="tip-row ${isNetLoss ? 'interest' : 'good'}"><span>Compound ${isNetLoss ? 'loss' : 'growth'}:</span> <strong>${wlthFormatSignedMoney(a.plan.totalGrowth, curCode)} (${pct(a.plan.totalGrowth)})</strong></div>
                 <div class="tip-row total"><span>Ending Balance:</span> <strong>${wlthFormatMoney(a.plan.endingBalance, curCode)}</strong></div>`;
          this.showTooltip(cx, cy, html);
          announce(html);
        }
      } else if (e.key === 'Enter') {
        const slide = this.slides[this.activeIndex];
        if (!slide?.insight?.apply || !this.currentAnalysis || !this.insightData) return;
        const idx = this.insightHover[slide.id];
        if (idx === null || idx === undefined) return;
        const action = slide.insight.apply(idx, this.currentAnalysis, this.insightData);
        if (action) {
          e.preventDefault();
          this.options.onApply?.(action, slide.id);
        }
      } else if (e.key === 'Escape') {
        if (!this.tooltipEl.hidden) {
          e.preventDefault();
          this.hideTooltip(true);
        }
      }
    });

    this.bindGrowthInteractivity();
    this.bindAnnualInteractivity();
    this.bindBreakdownInteractivity();
    this.slides.forEach((s) => s.insight && this.bindInsightInteractivity(s));

    this.lastViewportWidth = this.viewport.clientWidth;
    if (typeof ResizeObserver !== 'undefined') {
      this.resizeObserver = new ResizeObserver(() => {
        const width = this.viewport.clientWidth;
        if (width === this.lastViewportWidth) return;
        this.lastViewportWidth = width;
        const isPrint = Boolean(window.matchMedia?.('print')?.matches);
        const activeSlide = this.slides[this.activeIndex];
        this.slides.forEach((s) => {
          if (s === activeSlide || (isPrint && s.el.classList.contains('print-featured'))) {
            this.drawSlide(s);
            this.dirtySlides.delete(s.id);
          } else {
            this.dirtySlides.add(s.id);
          }
        });
        if (!isPrint) this.snapViewportInstant(this.activeIndex * width);
      });
      this.resizeObserver.observe(this.viewport);
    }

    this.darkSchemeMql = window.matchMedia?.('(prefers-color-scheme: dark)') ?? null;
    this.onColorSchemeChange = () => {
      if (!document.documentElement.getAttribute('data-theme')) {
        this.drawSlide(this.slides[this.activeIndex]);
      }
    };
    if (this.darkSchemeMql) {
      if (typeof this.darkSchemeMql.addEventListener === 'function') {
        this.darkSchemeMql.addEventListener('change', this.onColorSchemeChange);
      } else if (typeof (this.darkSchemeMql as MediaQueryList & { addListener?: (fn: () => void) => void }).addListener === 'function') {
        (this.darkSchemeMql as MediaQueryList & { addListener: (fn: () => void) => void }).addListener(this.onColorSchemeChange);
      }
    }

    let lastScrollY = window.scrollY;
    this.onWindowScroll = () => {
      const dy = Math.abs(window.scrollY - lastScrollY);
      lastScrollY = window.scrollY;
      // Ignore tiny 1-10px touch scroll jitter while actively scrubbing a chart
      if (this.isTouchScrubbing && dy < 12) return;
      this.hideTooltip(true);
    };
    window.addEventListener('scroll', this.onWindowScroll, { passive: true });

    this.onOutsidePointerDown = (e: PointerEvent) => {
      if (!this.tooltipEl.hidden && e.target instanceof Node && !this.card.contains(e.target)) {
        this.hideTooltip(true);
      }
    };
    document.addEventListener('pointerdown', this.onOutsidePointerDown);
  }

  // =========================================================================
  // Insight Slide Interactivity
  // =========================================================================
  private bindInsightInteractivity(slide: WlthSlideDef) {
    const chart = slide.insight!;
    const canvas = slide.canvas;

    const locate = (clientX: number, clientY: number) => {
      if (!this.hasPlan || !this.currentAnalysis || !this.insightData) return null;
      const rect = canvas.getBoundingClientRect();
      return chart.hit(clientX - rect.left, clientY - rect.top, this.insightDims(slide), this.currentAnalysis, this.insightData);
    };

    const handleMove = (clientX: number, clientY: number) => {
      if (this.slides[this.activeIndex] !== slide) return;
      const idx = locate(clientX, clientY);
      if (idx === this.insightHover[chart.id] && idx !== null && !this.tooltipEl.hidden) {
        this.showTooltip(clientX, clientY, this.tooltipEl.innerHTML);
        return;
      }
      this.insightHover[chart.id] = idx;
      this.drawInsight(slide);
      if (idx === null) {
        this.tooltipEl.hidden = true;
        return;
      }
      this.showTooltip(clientX, clientY, chart.tooltip(idx, this.currentAnalysis!, this.insightData!));
    };

    const clear = () => {
      this.insightHover[chart.id] = null;
      this.tooltipEl.hidden = true;
      this.drawInsight(slide);
    };

    canvas.addEventListener('mousemove', (e) => handleMove(e.clientX, e.clientY));
    canvas.addEventListener('mouseleave', clear);
    let touchMoved = false;
    let lastTouchTime = 0;
    this.insightTouchTap[chart.id] = null;
    canvas.addEventListener('click', (e) => {
      if (!chart.apply || !this.currentAnalysis || !this.insightData) return;
      const idx = locate(e.clientX, e.clientY);
      if (idx === null) return;
      // On touch interactions (including iPads with trackpads & Windows touchscreens),
      // first tap previews the bar/point tooltip; tapping the same item again applies it
      if (touchMoved) {
        touchMoved = false;
        return;
      }
      const isTouchClick =
        Date.now() - lastTouchTime < 750 || Boolean(window.matchMedia?.('(pointer: coarse)')?.matches);
      if (isTouchClick && this.insightTouchTap[chart.id] !== idx) {
        this.insightTouchTap[chart.id] = idx;
        handleMove(e.clientX, e.clientY);
        return;
      }
      this.insightTouchTap[chart.id] = null;
      const action = chart.apply(idx, this.currentAnalysis, this.insightData);
      if (action) {
        this.hideTooltip(true);
        this.options.onApply?.(action, chart.id);
      }
    });

    canvas.addEventListener(
      'touchstart',
      (e) => {
        touchMoved = false;
        lastTouchTime = Date.now();
        clearTimeout(this.touchHideTimer);
        if (!chart.apply && e.touches[0]) {
          this.isTouchScrubbing = true;
          handleMove(e.touches[0].clientX, e.touches[0].clientY);
        }
      },
      { passive: true }
    );
    canvas.addEventListener(
      'touchmove',
      (e) => {
        touchMoved = true;
        lastTouchTime = Date.now();
        this.insightTouchTap[chart.id] = null;
        clearTimeout(this.touchHideTimer);
        this.isTouchScrubbing = true;
        if (e.touches[0]) handleMove(e.touches[0].clientX, e.touches[0].clientY);
      },
      { passive: true }
    );
    canvas.addEventListener('touchend', () => {
      clearTimeout(this.touchHideTimer);
      if (this.isTouchScrubbing || (!chart.apply && !this.tooltipEl.hidden)) {
        this.isTouchScrubbing = false;
        this.touchHideTimer = setTimeout(clear, 1600);
      }
    });
    canvas.addEventListener(
      'touchcancel',
      () => {
        this.isTouchScrubbing = false;
        this.insightTouchTap[chart.id] = null;
        clear();
      },
      { passive: true }
    );
  }

  // =========================================================================
  // Slide 0: Growth Chart Interactivity (Scrubbing + Clickable Milestone Jewels)
  // =========================================================================
  private findClosestMilestoneJewel(localX: number, localY: number, radius = 15) {
    let best: (typeof this.growthMilestoneHits)[number] | null = null;
    let bestDist = radius;
    for (const hit of this.growthMilestoneHits) {
      const dist = Math.hypot(localX - hit.x, localY - hit.y);
      if (dist <= bestDist) {
        bestDist = dist;
        best = hit;
      }
    }
    return best;
  }

  public buildGrowthTooltipHtml(a: WealthAnalysis, yearIdx: number, milestone?: WlthMilestoneData | null): string {
    const cur = a.inputs.currency;
    const real = a.inputs.showRealDollars;
    const yr = yearIdx === 0 ? null : a.plan.years[Math.min(a.plan.years.length - 1, yearIdx - 1)];
    const msRow =
      milestone && a.plan.rows.length > 0
        ? a.plan.rows[Math.max(0, Math.min(a.plan.rows.length - 1, milestone.periodIndex - 1))]
        : null;

    const header = msRow && milestone
      ? a.inputs.mode === 'age'
        ? `${formatAge(milestone.age)} · ${milestone.date.getFullYear()} <span class="tip-sub">Yr ${milestone.year}</span>`
        : `${wlthFormatMonthYear(milestone.date, cur)} <span class="tip-sub">Yr ${milestone.year}</span>`
      : yearIdx === 0
        ? a.inputs.mode === 'age'
          ? `Start · ${formatAge(a.inputs.startAge)} (${a.plan.startDate.getFullYear()})`
          : `Start · ${wlthFormatMonthYear(a.plan.startDate, cur)}`
        : a.inputs.mode === 'age'
          ? `${formatAge(yr!.age)} · ${yr!.calendarYear} <span class="tip-sub">Yr ${yr!.year}</span>`
          : `${wlthFormatMonthYear(yr!.endDate, cur)} <span class="tip-sub">Yr ${yr!.year}</span>`;

    const totalNom = msRow ? msRow.balance : yr ? yr.endBalance : a.plan.startingSum;
    const totalReal = msRow ? msRow.realBalance : yr ? yr.realEndBalance : a.plan.startingSum;
    const investedNom = msRow ? msRow.cumulativeContributed : yr ? yr.cumulativeContributed : a.plan.startingSum;
    const investedDisplay = msRow
      ? real
        ? msRow.realCumulativeContributed
        : msRow.cumulativeContributed
      : real && yr
        ? Math.max(0, yr.realEndBalance - yr.realCumulativeGrowth)
        : investedNom;
    const growthDisplay = msRow
      ? real
        ? msRow.realBalance - msRow.realCumulativeContributed
        : msRow.cumulativeGrowth
      : real && yr
        ? yr.realCumulativeGrowth
        : yr
          ? yr.cumulativeGrowth
          : 0;
    const totalDisplay = real ? totalReal : totalNom;
    const growthPct = totalDisplay > 0 ? Math.max(0, (growthDisplay / totalDisplay) * 100) : 0;
    const elapsed = msRow && milestone ? milestone.elapsedYears : yr ? yr.elapsedYears : 0;

    const ms = milestone ?? (yr ? this.milestones.find((m) => m.year === yr.year) ?? null : null);
    const milestoneHtml = ms
      ? `<div class="tip-milestone"><span>${ms.icon} ${ms.title}</span><strong>${ms.mainMetric}</strong></div>`
      : '';

    let pinnedHtml = '';
    if (this.pinnedAnalysis && this.pinnedAnalysis.hasPlan && this.pinnedAnalysis.inputs.currency === cur) {
      const ageAligned = a.inputs.mode === 'age' && this.pinnedAnalysis.inputs.mode === 'age';
      const pinElapsed = ageAligned
        ? elapsed + (a.inputs.startAge - this.pinnedAnalysis.inputs.startAge)
        : elapsed;
      if (pinElapsed < -1e-6) {
        pinnedHtml = `<div class="tip-row pinned"><span>Pinned Plan A:</span> <strong>Starts at ${formatAge(this.pinnedAnalysis.inputs.startAge)}</strong></div>`;
      } else {
        const pinVal = balanceAtYears(this.pinnedAnalysis.plan, Math.max(0, pinElapsed), real);
        const curPrimary = real ? totalReal : totalNom;
        const diff = curPrimary - pinVal;
        const pinEndedLabel = ageAligned
          ? formatAge(this.pinnedAnalysis.inputs.startAge + this.pinnedAnalysis.plan.horizonYears)
          : wlthFormatMonthYear(this.pinnedAnalysis.plan.endDate, cur);
        const pinEndedNote =
          pinElapsed > this.pinnedAnalysis.plan.horizonYears + 0.05
            ? ` <span class="tip-sub">(ended ${pinEndedLabel})</span>`
            : '';
        pinnedHtml = `
          <div class="tip-row pinned"><span>Pinned Plan A${pinEndedNote}:</span> <strong>${wlthFormatMoney(pinVal, cur)}</strong></div>
          ${
            Math.abs(diff) >= 10
              ? `<div class="tip-row ${diff >= 0 ? 'good' : 'interest'}"><span>vs. Plan A:</span> <strong>${wlthFormatSignedMoney(
                  diff,
                  cur
                )}</strong></div>`
              : ''
          }
        `;
      }
    }

    const ctaHtml = milestone
      ? `<div class="tip-divider"></div><div class="tip-cta">Click jewel to jump to schedule row</div>`
      : '';

    return `
      <div class="tip-header">${header}</div>
      ${milestoneHtml}
      <div class="tip-row good"><span>Portfolio${real ? " (today's $)" : ''}:</span> <strong>${wlthFormatMoney(
        totalDisplay,
        cur
      )}</strong></div>
      ${
        a.inputs.inflationRate > 0
          ? `<div class="tip-row muted"><span>${real ? 'Nominal future $:' : "Today's dollars:"}</span> <strong>${wlthFormatMoney(
              real ? totalNom : totalReal,
              cur
            )}</strong></div>`
          : ''
      }
      ${pinnedHtml}
      <div class="tip-divider"></div>
      <div class="tip-row plan"><span>Total invested${real ? " (today's $)" : ''}:</span> <strong>${wlthFormatMoney(investedDisplay, cur)}</strong></div>
      <div class="tip-row ${growthDisplay <= -0.5 ? 'interest' : 'good'}"><span>${growthDisplay <= -0.5 ? 'Net market loss' : 'Compound growth'}${real ? ' (real)' : ''}:</span> <strong>${wlthFormatSignedMoney(
        growthDisplay,
        cur
      )} <span class="tip-pct">${
        growthDisplay <= -0.5
          ? `(${(investedDisplay > 0 ? Math.abs((growthDisplay / investedDisplay) * 100) : 0).toFixed(0)}% of invested)`
          : `(${growthPct.toFixed(0)}%)`
      }</span></strong></div>
      ${ctaHtml}
    `;
  }

  private bindGrowthInteractivity() {
    const handleMove = (clientX: number, clientY: number) => {
      if (!this.hasPlan || !this.currentAnalysis || this.slides[this.activeIndex]?.id !== 'growth') return;
      const a = this.currentAnalysis;
      const rect = this.canvasGrowth.getBoundingClientRect();
      const x = clientX - rect.left;
      const y = clientY - rect.top;
      const dims = this.getDimensions(this.canvasGrowth, 264);

      const relX = x - dims.padding.left;
      if (relX < -8 || relX > dims.plotWidth + 8 || a.plan.years.length === 0) {
        if (this.hoverGrowthYearIdx !== null || this.hoverGrowthMilestone !== null) {
          this.hoverGrowthYearIdx = null;
          this.hoverGrowthMilestone = null;
          this.canvasGrowth.parentElement?.classList.remove('clickable');
          this.hideTooltip();
          this.drawGrowthChart();
        }
        return;
      }

      const jewelHit = this.findClosestMilestoneJewel(x, y, 16);
      this.canvasGrowth.parentElement?.classList.toggle('clickable', Boolean(jewelHit));

      let nextIdx: number;
      let nextMs: WlthMilestoneData | null = null;
      let tipX = clientX;

      if (jewelHit) {
        nextMs = jewelHit.milestone;
        nextIdx = Math.max(0, Math.min(a.plan.years.length, jewelHit.milestone.year));
        tipX = rect.left + jewelHit.x;
      } else {
        const { maxYears, curOffset } = this.getGrowthAxisLayout(a);
        const targetAxis = Math.max(0, Math.min(1, relX / dims.plotWidth)) * maxYears;
        const targetElapsed = Math.max(0, targetAxis - curOffset);
        // Nearest elapsedYears lookup so fractional trailing stub years (< 0.5 yr) remain reachable
        let bestIdx = 0;
        let bestDist = Math.abs(targetElapsed);
        for (let i = 0; i < a.plan.years.length; i++) {
          const dist = Math.abs(a.plan.years[i]!.elapsedYears - targetElapsed);
          if (dist <= bestDist) {
            bestDist = dist;
            bestIdx = i + 1;
          }
        }
        nextIdx = bestIdx;
      }

      const same =
        nextIdx === this.hoverGrowthYearIdx &&
        (nextMs?.key ?? null) === (this.hoverGrowthMilestone?.key ?? null);
      if (same && !this.tooltipEl.hidden) {
        this.showTooltip(tipX, clientY, this.tooltipEl.innerHTML);
        return;
      }

      this.hoverGrowthYearIdx = nextIdx;
      this.hoverGrowthMilestone = nextMs;
      this.drawGrowthChart();
      this.showTooltip(tipX, clientY, this.buildGrowthTooltipHtml(a, nextIdx, nextMs));
    };

    this.canvasGrowth.addEventListener('mousemove', (e) => handleMove(e.clientX, e.clientY));
    this.canvasGrowth.addEventListener('mouseleave', () => {
      if (this.hoverGrowthYearIdx !== null || this.hoverGrowthMilestone !== null) {
        this.hoverGrowthYearIdx = null;
        this.hoverGrowthMilestone = null;
        this.canvasGrowth.parentElement?.classList.remove('clickable');
        this.hideTooltip();
        this.drawGrowthChart();
      }
    });

    this.canvasGrowth.addEventListener('click', (e) => {
      if (!this.hasPlan || !this.currentAnalysis) return;
      const rect = this.canvasGrowth.getBoundingClientRect();
      const jewelHit = this.findClosestMilestoneJewel(e.clientX - rect.left, e.clientY - rect.top, 18);
      if (jewelHit) {
        this.hideTooltip(true);
        this.options.onMilestoneClick?.(jewelHit.milestone);
      }
    });

    this.canvasGrowth.addEventListener(
      'touchstart',
      (e) => {
        clearTimeout(this.touchHideTimer);
        this.isTouchScrubbing = true;
        if (e.touches[0]) handleMove(e.touches[0].clientX, e.touches[0].clientY);
      },
      { passive: true }
    );
    this.canvasGrowth.addEventListener(
      'touchmove',
      (e) => {
        clearTimeout(this.touchHideTimer);
        this.isTouchScrubbing = true;
        if (e.touches[0]) handleMove(e.touches[0].clientX, e.touches[0].clientY);
      },
      { passive: true }
    );
    this.canvasGrowth.addEventListener('touchend', () => {
      clearTimeout(this.touchHideTimer);
      this.isTouchScrubbing = false;
      this.touchHideTimer = setTimeout(() => {
        this.hoverGrowthYearIdx = null;
        this.hoverGrowthMilestone = null;
        this.hideTooltip();
        this.drawGrowthChart();
      }, 1500);
    });
    this.canvasGrowth.addEventListener(
      'touchcancel',
      () => {
        this.isTouchScrubbing = false;
        this.hoverGrowthYearIdx = null;
        this.hoverGrowthMilestone = null;
        this.hideTooltip();
        this.drawGrowthChart();
      },
      { passive: true }
    );
  }

  // =========================================================================
  // Slide 1: Annual Wealth Engine Interactivity
  // =========================================================================
  private bindAnnualInteractivity() {
    const handleMove = (clientX: number, clientY: number) => {
      if (!this.hasPlan || !this.currentAnalysis || this.slides[this.activeIndex]?.id !== 'annual') return;
      const a = this.currentAnalysis;
      const years = a.plan.years;
      const rect = this.canvasAnnual.getBoundingClientRect();
      const dims = this.getDimensions(this.canvasAnnual, 264);
      const relX = clientX - rect.left - dims.padding.left;
      if (relX < 0 || relX > dims.plotWidth || years.length === 0) {
        if (this.hoverAnnualYearIdx !== null) {
          this.hoverAnnualYearIdx = null;
          this.hideTooltip();
          this.drawAnnualChart();
        }
        return;
      }

      const idx = Math.max(0, Math.min(years.length - 1, Math.floor(relX / (dims.plotWidth / years.length))));
      if (idx === this.hoverAnnualYearIdx && !this.tooltipEl.hidden) {
        this.showTooltip(clientX, clientY, this.tooltipEl.innerHTML);
        return;
      }

      this.hoverAnnualYearIdx = idx;
      this.drawAnnualChart();
      const yr = years[idx]!;
      const prevYr = idx > 0 ? years[idx - 1]! : null;
      const yrDur = prevYr ? yr.elapsedYears - prevYr.elapsedYears : yr.elapsedYears;
      const isPartialYr = yrDur < 0.96;
      const partialMos = Math.max(1, Math.round(yrDur * 12));
      const partialSuffix = isPartialYr ? ` <span class="tip-sub">(${partialMos} mo partial yr)</span>` : '';
      const cur = a.inputs.currency;
      const real = a.inputs.showRealDollars;
      const contribVal = real ? yr.realContributed : yr.contributed;
      const growthVal = real ? yr.realGrowth : yr.growth;
      const balVal = real ? yr.realEndBalance : yr.endBalance;
      const totalAdded = contribVal + growthVal;
      const header =
        a.inputs.mode === 'age'
          ? `${formatAge(yr.age)} · ${yr.calendarYear} <span class="tip-sub">Yr ${yr.year}</span>${partialSuffix}`
          : `${yr.calendarYear} · Year ${yr.year}${partialSuffix}`;
      this.showTooltip(
        clientX,
        clientY,
        `
          <div class="tip-header">${header}</div>
          <div class="tip-row ${growthVal <= -0.5 ? 'interest' : 'good'}"><span><i class="swatch growth"></i>Investment ${growthVal <= -0.5 ? 'loss' : 'growth'}${real ? " (today's $)" : ''}:</span> <strong>${wlthFormatSignedMoney(growthVal, cur)}</strong></div>
          <div class="tip-row plan"><span><i class="swatch contrib"></i>Your contributions:</span> <strong>${wlthFormatMoney(contribVal, cur)}</strong></div>
          <div class="tip-divider"></div>
          <div class="tip-row total"><span>Total wealth ${totalAdded <= -0.5 ? 'change' : 'added'}:</span> <strong>${wlthFormatSignedMoney(totalAdded, cur)}</strong></div>
          <div class="tip-row muted"><span>${isPartialYr ? 'Period-end' : 'Year-end'} balance${real ? " (today's $)" : ''}:</span> <strong>${wlthFormatMoney(balVal, cur)}</strong></div>
        `
      );
    };

    this.canvasAnnual.addEventListener('mousemove', (e) => handleMove(e.clientX, e.clientY));
    this.canvasAnnual.addEventListener('mouseleave', () => {
      if (this.hoverAnnualYearIdx !== null) {
        this.hoverAnnualYearIdx = null;
        this.hideTooltip();
        this.drawAnnualChart();
      }
    });

    this.canvasAnnual.addEventListener(
      'touchstart',
      (e) => {
        clearTimeout(this.touchHideTimer);
        this.isTouchScrubbing = true;
        if (e.touches[0]) handleMove(e.touches[0].clientX, e.touches[0].clientY);
      },
      { passive: true }
    );
    this.canvasAnnual.addEventListener(
      'touchmove',
      (e) => {
        clearTimeout(this.touchHideTimer);
        this.isTouchScrubbing = true;
        if (e.touches[0]) handleMove(e.touches[0].clientX, e.touches[0].clientY);
      },
      { passive: true }
    );
    this.canvasAnnual.addEventListener('touchend', () => {
      clearTimeout(this.touchHideTimer);
      this.isTouchScrubbing = false;
      this.touchHideTimer = setTimeout(() => {
        this.hoverAnnualYearIdx = null;
        this.hideTooltip();
        this.drawAnnualChart();
      }, 1500);
    });
    this.canvasAnnual.addEventListener(
      'touchcancel',
      () => {
        this.isTouchScrubbing = false;
        this.hoverAnnualYearIdx = null;
        this.hideTooltip();
        this.drawAnnualChart();
      },
      { passive: true }
    );

    const legend = document.getElementById('chart-legend-annual');
    legend?.querySelectorAll<HTMLElement>('.legend-item').forEach((item) => {
      item.addEventListener('mouseenter', () => {
        const cat = item.dataset.cat as 'contrib' | 'growth';
        if (cat) {
          this.hoverAnnualCategory = cat;
          this.drawAnnualChart();
        }
      });
      item.addEventListener('mouseleave', () => {
        this.hoverAnnualCategory = null;
        this.drawAnnualChart();
      });
    });
  }

  // =========================================================================
  // Slide 7: Breakdown Interactivity
  // =========================================================================
  private bindBreakdownInteractivity() {
    const handleMove = (clientX: number, clientY: number) => {
      if (!this.hasPlan || !this.currentAnalysis || this.slides[this.activeIndex]?.id !== 'breakdown') return;
      const a = this.currentAnalysis;
      const rect = this.canvasBreakdown.getBoundingClientRect();
      const x = clientX - rect.left;
      const dims = this.getDimensions(this.canvasBreakdown, 264, { top: 26, right: 20, bottom: 40, left: 66 });
      const showReal = a.inputs.inflationRate > 0;
      const midX = dims.padding.left + dims.plotWidth * 0.52;

      if (x < dims.padding.left || x > dims.padding.left + dims.plotWidth) {
        if (this.hoverBreakdownCol !== null) {
          this.hoverBreakdownCol = null;
          this.hideTooltip();
          this.drawBreakdownChart();
        }
        return;
      }

      const nextCol: 'nominal' | 'real' = showReal && x > midX ? 'real' : 'nominal';
      if (nextCol === this.hoverBreakdownCol && !this.tooltipEl.hidden) {
        this.showTooltip(clientX, clientY, this.tooltipEl.innerHTML);
        return;
      }

      this.hoverBreakdownCol = nextCol;
      this.drawBreakdownChart();

      const cur = a.inputs.currency;
      const isNetLoss = a.plan.totalGrowth <= -0.5;
      const denom = Math.max(1, isNetLoss ? a.plan.totalInvested : a.plan.endingBalance);
      const pct = (v: number) => `${((v / denom) * 100).toFixed(1)}%${isNetLoss ? ' of invested' : ''}`;

      if (nextCol === 'real') {
        const lostToInf = Math.max(0, a.plan.endingBalance - a.plan.realEndingBalance);
        this.showTooltip(
          clientX,
          clientY,
          `
            <div class="tip-header">Today's Purchasing Power</div>
            <div class="tip-row plan"><span>Real portfolio value:</span> <strong>${wlthFormatMoney(a.plan.realEndingBalance, cur)}</strong></div>
            <div class="tip-row muted"><span>Nominal value:</span> <strong>${wlthFormatMoney(a.plan.endingBalance, cur)}</strong></div>
            <div class="tip-row interest"><span>Inflation adjustment (${a.inputs.inflationRate}%/yr):</span> <strong>−${wlthFormatMoney(lostToInf, cur)}</strong></div>
            <div class="tip-divider"></div>
            <div class="tip-row good"><span>Real ${a.inputs.safeWithdrawalRate}% income:</span> <strong>${wlthFormatMoney(a.plan.realMonthlySafeWithdrawal, cur)}/mo</strong></div>
          `
        );
      } else {
        this.showTooltip(
          clientX,
          clientY,
          `
            <div class="tip-header">Nominal Wealth Composition</div>
            <div class="tip-row ${isNetLoss ? 'interest' : 'good'}"><span><i class="swatch growth"></i>Compound ${isNetLoss ? 'loss' : 'growth'}:</span> <strong>${wlthFormatSignedMoney(a.plan.totalGrowth, cur)} <span class="tip-pct">(${pct(a.plan.totalGrowth)})</span></strong></div>
            <div class="tip-row plan"><span><i class="swatch contrib"></i>Contributions:</span> <strong>${wlthFormatMoney(a.plan.totalContributions, cur)} <span class="tip-pct">(${pct(a.plan.totalContributions)})</span></strong></div>
            <div class="tip-row muted"><span><i class="swatch start"></i>Starting sum:</span> <strong>${wlthFormatMoney(a.plan.startingSum, cur)} <span class="tip-pct">(${pct(a.plan.startingSum)})</span></strong></div>
            ${
              a.plan.totalFeeDrag >= 1
                ? `<div class="tip-row interest"><span>Fee drag (${a.inputs.feeRate}%/yr):</span> <strong>−${wlthFormatMoney(a.plan.totalFeeDrag, cur)}</strong></div>`
                : ''
            }
            <div class="tip-divider"></div>
            <div class="tip-row total"><span>Ending Balance:</span> <strong>${wlthFormatMoney(a.plan.endingBalance, cur)}</strong></div>
          `
        );
      }
    };

    this.canvasBreakdown.addEventListener('mousemove', (e) => handleMove(e.clientX, e.clientY));
    this.canvasBreakdown.addEventListener('mouseleave', () => {
      if (this.hoverBreakdownCol !== null) {
        this.hoverBreakdownCol = null;
        this.hideTooltip();
        this.drawBreakdownChart();
      }
    });
    this.canvasBreakdown.addEventListener(
      'touchstart',
      (e) => {
        clearTimeout(this.touchHideTimer);
        this.isTouchScrubbing = true;
        if (e.touches[0]) handleMove(e.touches[0].clientX, e.touches[0].clientY);
      },
      { passive: true }
    );
    this.canvasBreakdown.addEventListener(
      'touchmove',
      (e) => {
        clearTimeout(this.touchHideTimer);
        this.isTouchScrubbing = true;
        if (e.touches[0]) handleMove(e.touches[0].clientX, e.touches[0].clientY);
      },
      { passive: true }
    );
    this.canvasBreakdown.addEventListener('touchend', () => {
      clearTimeout(this.touchHideTimer);
      this.isTouchScrubbing = false;
      this.touchHideTimer = setTimeout(() => {
        this.hoverBreakdownCol = null;
        this.hideTooltip();
        this.drawBreakdownChart();
      }, 1500);
    });
    this.canvasBreakdown.addEventListener(
      'touchcancel',
      () => {
        this.isTouchScrubbing = false;
        this.hoverBreakdownCol = null;
        this.hideTooltip();
        this.drawBreakdownChart();
      },
      { passive: true }
    );

    const legend = document.getElementById('chart-legend-breakdown');
    legend?.querySelectorAll<HTMLElement>('.legend-item').forEach((item) => {
      item.addEventListener('mouseenter', () => {
        const cat = item.dataset.cat as 'start' | 'contrib' | 'growth' | 'fee';
        if (cat) {
          this.hoverBreakdownSeg = cat;
          this.drawBreakdownChart();
        }
      });
      item.addEventListener('mouseleave', () => {
        this.hoverBreakdownSeg = null;
        this.drawBreakdownChart();
      });
    });
  }

  public destroy() {
    this.resizeObserver?.disconnect();
    this.resizeObserver = null;
    if (this.onWindowScroll) {
      window.removeEventListener('scroll', this.onWindowScroll);
      this.onWindowScroll = null;
    }
    if (this.onOutsidePointerDown) {
      document.removeEventListener('pointerdown', this.onOutsidePointerDown);
      this.onOutsidePointerDown = null;
    }
    if (this.onDocumentKeyDown) {
      document.removeEventListener('keydown', this.onDocumentKeyDown);
      this.onDocumentKeyDown = null;
    }
    if (this.darkSchemeMql && this.onColorSchemeChange) {
      if (typeof this.darkSchemeMql.removeEventListener === 'function') {
        this.darkSchemeMql.removeEventListener('change', this.onColorSchemeChange);
      } else if (typeof (this.darkSchemeMql as MediaQueryList & { removeListener?: (fn: () => void) => void }).removeListener === 'function') {
        (this.darkSchemeMql as MediaQueryList & { removeListener: (fn: () => void) => void }).removeListener(this.onColorSchemeChange);
      }
      this.onColorSchemeChange = null;
      this.darkSchemeMql = null;
    }
    if (this.neighborPaintRaf !== null) {
      cancelAnimationFrame(this.neighborPaintRaf);
      this.neighborPaintRaf = null;
    }
    this.tooltipEl.remove();
    clearTimeout(this.programmaticScrollTimer);
    clearTimeout(this.scrollDebounceTimer);
    clearTimeout(this.touchHideTimer);
    clearTimeout(this.expandTimer);
  }
}
