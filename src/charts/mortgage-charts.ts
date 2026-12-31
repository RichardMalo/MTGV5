/**
 * True Mortgage Math — Interactive Multi-Graph Carousel
 *
 * Slides are declared in index.html (`.chart-slide[data-chart]`) and resolved through a
 * small registry, so adding a chart means adding one slide + one definition:
 *
 *  0. balance     Balance over time (plan vs baseline, interactive scrubbing)
 *  1. cashflow    Annual cash flow (stacked bars per loan year)
 *  2. waiting     Cost of waiting                                      → insight-charts.ts
 *  3. kept        Money Kept race (cumulative interest gap)            → insight-charts.ts
 *  4. tipping     Interest vs principal tipping point                  → insight-charts.ts
 *  5. extra       Extra-payment sensitivity curve (click to apply)     → insight-charts.ts
 *  6. strategies  Strategy leaderboard (click to apply)                → insight-charts.ts
 *  7. lifetime    Lifetime breakdown (stacked bar: Interest, Principal, Extra)
 *
 * Supports:
 *  - Effortless side-to-side touch swiping on mobile (in-place scroll snap)
 *  - Elegant tab switching and next/prev toggling on PC/Mac
 *  - Enlarge/Shrink full-view button (+)
 *  - Rich interactive tooltips, hover highlights and a one-line takeaway caption per chart
 */

import { Analysis, ScheduleResult } from '../core/types.js';
import { MTG_REGIONS } from '../core/regions.js';
import { mtgFormatDuration, mtgFormatMoney, mtgFormatMonthYear, mtgFormatSignedMoney } from '../core/format.js';
import {
  MtgChartPadding,
  mtgDrawEmptyState,
  mtgDrawMoneyGrid,
  mtgDrawPill,
  drawYearAxis,
  mtgFormatCompactMoney,
  mtgGetMilestoneColor,
  mtgGetNiceTicks,
  mtgGetThemeColors,
  mtgInitHiDpiCanvas,
  mtgPrefersReducedMotion
} from './chart-utils.js';
import { MtgMilestoneData, StrategyInputs, mtgBuildMilestones } from '../core/scenarios.js';
import { MtgApplyAction, MTG_INSIGHT_CHARTS, MtgInsightChart, MtgInsightData, mtgComputeInsights } from './insight-charts.js';

// Re-exported for backwards compatibility (tests and other modules import them from here).
export {
  mtgFormatCompactMoney as formatCompactMoney,
  mtgGetNiceTicks as getNiceTicks,
  mtgGetThemeColors as getThemeColors,
  mtgInitHiDpiCanvas as initHiDpiCanvas,
  resolveActiveThemeLevel,
  mtgSetPrintLightMode as setPrintLightMode
} from './chart-utils.js';
export type { MtgChartThemeColors as ChartThemeColors, MtgThemeLevel as ThemeLevel } from './chart-utils.js';

const mtgStripHtml = (html: string): string => html.replace(/<[^>]*>/g, '').replace(/\s+/g, ' ').trim();

const mtgAddMqlListener = (mql: MediaQueryList | null, cb: () => void) => {
  if (!mql) return;
  if (typeof mql.addEventListener === 'function') mql.addEventListener('change', cb);
  else if (typeof mql.addListener === 'function') mql.addListener(cb);
};

const removeMqlListener = (mql: MediaQueryList | null, cb: () => void) => {
  if (!mql) return;
  if (typeof mql.removeEventListener === 'function') mql.removeEventListener('change', cb);
  else if (typeof mql.removeListener === 'function') mql.removeListener(cb);
};

type MtgBuiltInChartId = 'balance' | 'lifetime' | 'cashflow';

interface MtgSlideDef {
  id: string;
  title: string;
  el: HTMLElement;
  /** Present for registry-driven insight charts; built-in charts use dedicated methods. */
  insight?: MtgInsightChart;
  canvas: HTMLCanvasElement;
}

export interface BalanceHighlightTarget {
  /** 1-based payment period index (`row.n`). */
  period: number;
  /** Optional milestone landmark key to match its signature jewel color and pill. */
  milestoneKey?: MtgMilestoneData['key'];
  /** Optional custom pill label shown above the highlighted point. */
  label?: string;
}

export interface MtgChartsManagerOptions {
  /** Called when the user clicks a chart point that maps to a plan change. */
  onApply?: (action: MtgApplyAction, chartId: string) => void;
  /** Called when the user clicks a milestone jewel marker on the Balance chart. */
  onMilestoneClick?: (milestone: MtgMilestoneData) => void;
  /** Called to announce keyboard chart inspection updates to the screen-reader live region. */
  onAnnounce?: (text: string) => void;
}

export class MortgageChartsManager {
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

  // Canvases (built-in charts)
  private canvasBalance: HTMLCanvasElement;
  private canvasLifetime: HTMLCanvasElement;
  private canvasCashFlow: HTMLCanvasElement;

  // Slide registry, in DOM order
  private slides: MtgSlideDef[] = [];
  private dirtySlides = new Set<string>();

  // Floating Tooltip
  private tooltipEl: HTMLElement;

  // Legend elements cached once
  private baselineLegend: HTMLElement | null;
  private pinnedLegend: HTMLElement | null;
  private keptLegend: HTMLElement | null;
  private tippingLegend: HTMLElement | null;
  private extraLegendItems: HTMLElement[];

  // State
  private activeIndex = 0;
  private isExpanded = false;
  private currentAnalysis: Analysis | null = null;
  private pinnedAnalysis: Analysis | null = null;
  private milestones: MtgMilestoneData[] = [];
  private balanceMilestoneHits: Array<{ milestone: MtgMilestoneData; x: number; y: number; color: string }> = [];
  private insightData: MtgInsightData | null = null;
  private hasLoan = false;
  private totalExtra = 0;
  private lastViewportWidth = 0;
  private resizeObserver: ResizeObserver | null = null;
  private isProgrammaticScrolling = false;
  private isResizeSnapping = false;
  private programmaticScrollTimer: ReturnType<typeof setTimeout> | undefined;
  private scrollDebounceTimer: ReturnType<typeof setTimeout> | undefined;
  private touchHideTimer: ReturnType<typeof setTimeout> | undefined;
  private expandTimer: ReturnType<typeof setTimeout> | undefined;
  private isTouchScrubbing = false;
  private isVerticalTouchScroll = false;
  private isPrinting = false;
  private lastTouchAt = 0;
  private lastTooltipScrollY = 0;
  private flushRaf: number | null = null;
  private darkSchemeMql: MediaQueryList | null = null;
  private onColorSchemeChange: (() => void) | null = null;
  private dprMql: MediaQueryList | null = null;
  private onDprChange: (() => void) | null = null;
  private onWindowScroll: (() => void) | null = null;
  private onDocumentOutsideTap: ((e: Event) => void) | null = null;
  private domListenerCleanups: Array<() => void> = [];
  private readonly options: MtgChartsManagerOptions;

  // Hover states
  private hoverBalancePeriod: number | null = null;
  private hoverBalanceMilestone: MtgMilestoneData | null = null;
  private balanceHighlight: {
    period: number;
    milestoneKey?: MtgMilestoneData['key'];
    label?: string;
    startedAt: number;
    durationMs: number;
  } | null = null;
  private balanceHighlightRaf: number | null = null;
  private balanceHighlightTimer: ReturnType<typeof setTimeout> | undefined;
  private hoverLifetimeSegment: 'interest' | 'principal' | 'extra' | null = null;
  private hoverCashFlowYearIdx: number | null = null;
  private hoverCashFlowCategory: 'interest' | 'principal' | 'extra' | null = null;
  private insightHover: Record<string, number | null> = {};

  constructor(options: MtgChartsManagerOptions = {}) {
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

    this.baselineLegend = document.getElementById('legend-baseline');
    this.pinnedLegend = document.getElementById('legend-pinned');
    this.keptLegend = document.getElementById('legend-kept-baseline');
    this.tippingLegend = document.getElementById('legend-tipping-baseline');
    this.extraLegendItems = Array.from(
      document.querySelectorAll<HTMLElement>(
        '#chart-legend-cashflow [data-cat="extra"], #chart-legend-lifetime [data-cat="extra"]'
      )
    );

    // Create canvases inside containers
    this.canvasBalance = this.setupCanvas('chart-balance');
    this.canvasLifetime = this.setupCanvas('chart-lifetime');
    this.canvasCashFlow = this.setupCanvas('chart-cashflow');

    // Build the slide registry from the DOM (order = carousel order)
    const builtIn: Record<MtgBuiltInChartId, HTMLCanvasElement> = {
      balance: this.canvasBalance,
      lifetime: this.canvasLifetime,
      cashflow: this.canvasCashFlow
    };
    this.slides = Array.from(this.viewport.querySelectorAll<HTMLElement>('.chart-slide')).map((el, idx) => {
      const id = el.dataset.chart || '';
      const title = el.dataset.title || 'Mortgage chart';
      el.classList.toggle('active', idx === 0);
      el.setAttribute('aria-hidden', idx === 0 ? 'false' : 'true');
      const insight = MTG_INSIGHT_CHARTS[id];
      if (insight) {
        this.insightHover[id] = null;
        return { id, title, el, insight, canvas: this.setupCanvas(`chart-${id}`) };
      }
      const canvas = builtIn[id as MtgBuiltInChartId];
      if (!canvas) throw new Error(`Unknown chart slide "${id}".`);
      return { id, title, el, canvas };
    });
    this.tabs.forEach((tab, idx) => {
      tab.tabIndex = idx === 0 ? 0 : -1;
    });

    // Create floating tooltip element
    this.tooltipEl = document.createElement('div');
    this.tooltipEl.className = 'chart-floating-tooltip';
    this.tooltipEl.setAttribute('aria-hidden', 'true');
    this.tooltipEl.hidden = true;
    this.card.appendChild(this.tooltipEl);

    this.bindEvents();
  }

  private listen(
    target: EventTarget | null | undefined,
    type: string,
    listener: EventListenerOrEventListenerObject,
    options?: boolean | AddEventListenerOptions
  ) {
    if (!target) return;
    target.addEventListener(type, listener, options);
    this.domListenerCleanups.push(() => target.removeEventListener(type, listener, options));
  }

  private get slideCount(): number {
    return Math.max(1, this.slides.length);
  }

  private setupCanvas(containerId: string): HTMLCanvasElement {
    const container = document.getElementById(containerId);
    if (!container) {
      throw new Error(`Container #${containerId} not found in DOM.`);
    }
    container.innerHTML = '';
    const canvas = document.createElement('canvas');
    canvas.className = 'chart-canvas';
    canvas.setAttribute('role', 'img');
    canvas.setAttribute('aria-label', 'Mortgage chart');
    canvas.style.display = 'block';
    canvas.style.width = '100%';
    canvas.style.height = '100%';
    container.appendChild(canvas);
    return canvas;
  }

  public render(
    analysis: Analysis,
    hasLoan: boolean,
    entryStrategy?: StrategyInputs,
    pinnedAnalysis: Analysis | null = null,
    milestones?: MtgMilestoneData[]
  ) {
    this.currentAnalysis = analysis;
    this.pinnedAnalysis = pinnedAnalysis && pinnedAnalysis.loanAmount > 0 ? pinnedAnalysis : null;
    this.milestones = milestones ?? (hasLoan ? mtgBuildMilestones(analysis) : []);
    this.hasLoan = hasLoan;
    this.insightData = hasLoan ? mtgComputeInsights(analysis, entryStrategy) : null;
    const rawTotalExtra = analysis.years.reduce((sum, y) => sum + y.extra, 0);
    // Match "Where your money goes" threshold ($1) so $0.01–$0.99 rounding never displays a "$0" Extra row
    this.totalExtra = rawTotalExtra >= 1 ? rawTotalExtra : 0;
    this.clearBalanceHighlight(false);
    this.hideTooltip(false);

    // Toggle baseline & pinned legend visibility on the balance slide
    if (this.baselineLegend) {
      this.baselineLegend.hidden = !analysis.hasStrategy;
    }
    if (this.pinnedLegend) {
      const sameCurPinned = Boolean(
        this.pinnedAnalysis &&
          MTG_REGIONS[this.pinnedAnalysis.inputs.country].currency === MTG_REGIONS[analysis.inputs.country].currency
      );
      this.pinnedLegend.hidden = !sameCurPinned;
    }
    if (this.keptLegend) this.keptLegend.hidden = !analysis.hasStrategy;
    if (this.tippingLegend) this.tippingLegend.hidden = !analysis.hasStrategy;

    const hasExtra = this.totalExtra > 0;
    for (const el of this.extraLegendItems) {
      el.hidden = !hasExtra;
    }
    if (!hasExtra) {
      if (this.hoverCashFlowCategory === 'extra') this.hoverCashFlowCategory = null;
      if (this.hoverLifetimeSegment === 'extra') this.hoverLifetimeSegment = null;
    }

    // Only rasterize the visible active slide during rapid input updates; mark off-screen slides dirty
    const activeSlide = this.slides[this.activeIndex];
    this.slides.forEach((s) => {
      if (s === activeSlide) {
        this.drawSlide(s);
        this.dirtySlides.delete(s.id);
      } else {
        this.dirtySlides.add(s.id);
      }
    });
    this.updateCaption();
  }

  private drawSlide(slide: MtgSlideDef | undefined) {
    if (!slide) return;
    if (slide.id === 'balance') this.drawBalanceChart();
    else if (slide.id === 'lifetime') this.drawLifetimeChart();
    else if (slide.id === 'cashflow') this.drawCashFlowChart();
    else if (slide.insight) this.drawInsight(slide);
  }

  private flushDirtySlides() {
    if (this.dirtySlides.size === 0) return;
    // Draw the active slide and its immediate neighbors synchronously for zero visual flicker during swipe
    for (let idx = Math.max(0, this.activeIndex - 1); idx <= Math.min(this.slides.length - 1, this.activeIndex + 1); idx++) {
      const s = this.slides[idx];
      if (s && this.dirtySlides.has(s.id)) {
        this.drawSlide(s);
        this.dirtySlides.delete(s.id);
      }
    }
    if (this.dirtySlides.size === 0 || this.flushRaf !== null) return;
    this.flushRaf = requestAnimationFrame(() => {
      this.flushRaf = null;
      this.slides.forEach((s) => {
        if (this.dirtySlides.has(s.id)) {
          this.drawSlide(s);
          this.dirtySlides.delete(s.id);
        }
      });
    });
  }

  public drawAll() {
    if (this.flushRaf !== null) {
      cancelAnimationFrame(this.flushRaf);
      this.flushRaf = null;
    }
    this.dirtySlides.clear();
    this.drawBalanceChart();
    this.drawLifetimeChart();
    this.drawCashFlowChart();
    this.slides.forEach((s) => s.insight && this.drawInsight(s));
  }

  /** Renders curated executive report charts (Balance + Tipping Point) with print captions. */
  public preparePrintCharts() {
    this.hideTooltip(false);
    this.clearBalanceHighlight(false);
    this.isPrinting = true;
    try {
      this.drawAll();
    } finally {
      this.isPrinting = false;
    }
    const a = this.currentAnalysis;
    const balanceCapEl = document.getElementById('print-caption-balance');
    const tippingCapEl = document.getElementById('print-caption-tipping');
    if (!a || !this.hasLoan) {
      if (balanceCapEl) balanceCapEl.innerHTML = '';
      if (tippingCapEl) tippingCapEl.innerHTML = '';
      return;
    }

    if (balanceCapEl) {
      balanceCapEl.innerHTML = this.builtInCaption('balance', a, true);
    }
    if (tippingCapEl && this.insightData) {
      tippingCapEl.innerHTML = MTG_INSIGHT_CHARTS.tipping.caption(a, this.insightData);
    }
  }

  private getDimensions(
    canvas: HTMLCanvasElement,
    defaultHeight = 240,
    padding: MtgChartPadding = { top: 20, right: 20, bottom: 38, left: 62 },
    expandedHeight = 420
  ) {
    const isPrint =
      this.isPrinting || (typeof window !== 'undefined' && Boolean(window.matchMedia?.('print')?.matches));
    const rect = canvas.parentElement?.getBoundingClientRect();
    const fallbackWidth = this.viewport.clientWidth || 320;
    const rawWidth = Math.max(260, rect && rect.width > 0 ? rect.width : fallbackWidth);
    const width = isPrint ? Math.max(660, rawWidth) : rawWidth;
    const height = !isPrint && this.isExpanded ? expandedHeight : defaultHeight;
    const plotWidth = Math.max(10, width - padding.left - padding.right);
    const plotHeight = Math.max(10, height - padding.top - padding.bottom);

    return { width, height, padding, plotWidth, plotHeight };
  }

  // =========================================================================
  // Registry-driven insight charts (see insight-charts.ts)
  // =========================================================================
  private insightDims(slide: MtgSlideDef) {
    const chart = slide.insight!;
    return this.getDimensions(slide.canvas, chart.height, chart.padding, chart.expandedHeight);
  }

  private drawInsight(slide: MtgSlideDef) {
    const chart = slide.insight!;
    const dims = this.insightDims(slide);
    const ctx = mtgInitHiDpiCanvas(slide.canvas, dims.width, dims.height);
    if (!ctx) return;
    ctx.clearRect(0, 0, dims.width, dims.height);

    const container = slide.canvas.parentElement;
    if (!this.hasLoan || !this.currentAnalysis || !this.insightData) {
      container?.classList.remove('clickable');
      slide.canvas.setAttribute('aria-label', `${slide.title}: Enter a loan to see this chart.`);
      mtgDrawEmptyState(ctx, dims, 'Enter a loan to see this chart.');
      return;
    }
    const hoverIdx = this.insightHover[chart.id] ?? null;
    const isActionable =
      chart.isClickable(this.currentAnalysis, this.insightData) &&
      (!chart.apply || hoverIdx === null || chart.apply(hoverIdx, this.currentAnalysis, this.insightData) !== null);
    container?.classList.toggle('clickable', isActionable);
    const captionPlain = mtgStripHtml(chart.caption(this.currentAnalysis, this.insightData));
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
      colors: mtgGetThemeColors(),
      hover: hoverIdx
    });
  }

  private bindInsightInteractivity(slide: MtgSlideDef) {
    const chart = slide.insight!;
    const canvas = slide.canvas;
    const locate = (clientX: number, clientY: number) => {
      if (!this.hasLoan || !this.currentAnalysis || !this.insightData) return null;
      const rect = canvas.getBoundingClientRect();
      return chart.hit(clientX - rect.left, clientY - rect.top, this.insightDims(slide), this.currentAnalysis, this.insightData);
    };

    const handleMove = (clientX: number, clientY: number) => {
      if (this.slides[this.activeIndex] !== slide) return;
      clearTimeout(this.touchHideTimer);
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

    this.listen(canvas, 'mousemove', (e) => {
      const me = e as MouseEvent;
      handleMove(me.clientX, me.clientY);
    });
    this.listen(canvas, 'mouseleave', clear);
    this.listen(
      canvas,
      'touchmove',
      (e) => {
        const te = e as TouchEvent;
        if (this.isVerticalTouchScroll) return;
        clearTimeout(this.touchHideTimer);
        this.isTouchScrubbing = true;
        if (te.touches[0]) handleMove(te.touches[0].clientX, te.touches[0].clientY);
      },
      { passive: true }
    );
    this.listen(canvas, 'touchend', () => {
      clearTimeout(this.touchHideTimer);
      if (this.isTouchScrubbing) {
        this.touchHideTimer = setTimeout(clear, 1500);
      }
    });
    this.listen(canvas, 'touchcancel', clear, { passive: true });

    this.listen(canvas, 'click', (e) => {
      const me = e as MouseEvent;
      if (!this.currentAnalysis || !this.insightData) return;
      if (!chart.apply || !chart.isClickable(this.currentAnalysis, this.insightData)) {
        // Support tap-to-inspect on non-apply insight charts (e.g., Cost of Waiting, Money Kept, Tipping Point)
        if (Date.now() - this.lastTouchAt < 700) {
          handleMove(me.clientX, me.clientY);
        }
        return;
      }
      const idx = locate(me.clientX, me.clientY);
      if (idx === null) return;
      const action = chart.apply(idx, this.currentAnalysis, this.insightData);
      if (action) {
        this.hideTooltip();
        this.options.onApply?.(action, chart.id);
      }
    });
  }

  // =========================================================================
  // Captions — one takeaway sentence under the active chart
  // =========================================================================
  private updateCaption() {
    if (!this.captionEl) return;
    const slide = this.slides[this.activeIndex];
    const a = this.currentAnalysis;
    if (!slide || !a || !this.hasLoan) {
      this.captionEl.innerHTML = '';
      this.captionEl.hidden = true;
      return;
    }
    let html = '';
    if (slide.insight && this.insightData) {
      html = slide.insight.caption(a, this.insightData);
    } else {
      html = this.builtInCaption(slide.id as MtgBuiltInChartId, a);
    }
    this.captionEl.innerHTML = html;
    this.captionEl.hidden = !html;
  }

  private builtInCaption(id: MtgBuiltInChartId, a: Analysis, forPrint = false): string {
    const c = a.inputs.country;
    const strong = (s: string) => `<strong>${s}</strong>`;
    if (id === 'balance') {
      const when = mtgFormatMonthYear(a.plan.payoffDate, c);
      if (a.hasStrategy && a.monthsSaved > 0) {
        return `You'll be mortgage-free in ${strong(when)} — ${strong(
          mtgFormatDuration(a.monthsSaved)
        )} sooner than paying monthly with no extras.`;
      }
      if (forPrint) {
        return `On this plan you'll be mortgage-free in ${strong(when)} (${mtgFormatDuration(
          (a.plan.numPayments * 12) / a.plan.periodsPerYear
        )}, ${strong(mtgFormatMoney(a.plan.totalInterest, c))} total interest).`;
      }
      return `On this plan you'll be mortgage-free in ${strong(when)}. Explore the ${strong('Extra Impact')} and ${strong('Strategies')} tabs above to find a faster path.`;
    }
    if (id === 'lifetime') {
      const perDollar = a.loanAmount > 0 ? (a.loanAmount + a.plan.totalInterest) / a.loanAmount : 0;
      return `For every ${mtgFormatMoney(1, c)} you borrow, you'll repay ${strong(mtgFormatMoney(perDollar, c, true))} in total.${
        a.interestSaved >= 1 ? ` Your extras already cut ${strong(mtgFormatMoney(a.interestSaved, c))} of interest.` : ''
      }`;
    }
    const first = a.years[0];
    if (!first) return '';
    const share = (y: { interest: number; principal: number; extra: number }) => {
      const tot = y.interest + y.principal + y.extra;
      return tot > 0 ? Math.round((y.interest / tot) * 100) : 0;
    };
    const later = a.years[Math.min(a.years.length - 1, 9)];
    return later && later !== first
      ? `In year 1, ${strong(`${share(first)}%`)} of what you pay goes to interest; by year ${later.year} it's ${strong(
          `${share(later)}%`
        )}.`
      : `In year 1, ${strong(`${share(first)}%`)} of what you pay goes to interest.`;
  }

  // =========================================================================
  // 1. Balance Over Time Chart (with Pinned Ghost Curve & Milestone Jewels)
  // =========================================================================
  private getBalanceMaxYears(a: Analysis): number {
    const pinned = this.pinnedAnalysis;
    const sameCurPinned =
      pinned && MTG_REGIONS[pinned.inputs.country].currency === MTG_REGIONS[a.inputs.country].currency;
    return Math.max(
      a.baseline.numPayments / 12,
      a.plan.numPayments / a.plan.periodsPerYear,
      sameCurPinned ? pinned.plan.numPayments / pinned.plan.periodsPerYear : 0,
      1
    );
  }

  /**
   * Switches to the Balance over time chart, scrolls it into view, and briefly spotlights
   * a specific payment period (or milestone landmark) with a calm luminous pulse.
   */
  public highlightBalancePoint(
    target: BalanceHighlightTarget,
    options: { scrollIntoView?: boolean } = {}
  ): boolean {
    if (!this.hasLoan || !this.currentAnalysis || this.currentAnalysis.plan.rows.length === 0) {
      return false;
    }

    const totalRows = this.currentAnalysis.plan.rows.length;
    const period = Math.max(1, Math.min(totalRows, Math.round(target.period)));
    const matchedMilestone = target.milestoneKey
      ? this.milestones.find((m) => m.key === target.milestoneKey)
      : this.milestones.find((m) => m.monthIndex === period);

    if (this.activeIndex !== 0) {
      if (options.scrollIntoView !== false) {
        // Snap carousel horizontally without competing against Safari's smooth vertical scrollIntoView
        this.setActiveIndex(0, false);
        this.snapViewportInstant(0);
      } else {
        this.setActiveIndex(0, true);
      }
    }

    this.hideTooltip(false);
    this.clearBalanceHighlight(false);

    const reduced = mtgPrefersReducedMotion();
    const durationMs = reduced ? 2400 : 2800;
    const startedAt = typeof performance !== 'undefined' ? performance.now() : Date.now();
    this.balanceHighlight = {
      period,
      milestoneKey: matchedMilestone?.key ?? target.milestoneKey,
      label: target.label,
      startedAt,
      durationMs
    };

    this.canvasBalance.dataset.highlightPeriod = String(period);
    if (this.balanceHighlight.milestoneKey) {
      this.canvasBalance.dataset.highlightMilestone = this.balanceHighlight.milestoneKey;
    } else {
      delete this.canvasBalance.dataset.highlightMilestone;
    }

    this.dirtySlides.delete('balance');

    if (options.scrollIntoView !== false && typeof this.card.scrollIntoView === 'function') {
      const cardHeight = this.card.getBoundingClientRect().height;
      const tallCard = typeof window !== 'undefined' && cardHeight > window.innerHeight * 0.85;
      this.card.scrollIntoView({
        behavior: reduced ? 'auto' : 'smooth',
        block: tallCard ? 'start' : 'center'
      });
    }

    this.drawBalanceChart();

    if (reduced) {
      this.balanceHighlightTimer = setTimeout(() => {
        this.clearBalanceHighlight(true);
      }, durationMs);
    } else {
      const step = (now: number) => {
        if (!this.balanceHighlight || this.activeIndex !== 0) {
          this.balanceHighlightRaf = null;
          return;
        }
        if (now - this.balanceHighlight.startedAt >= this.balanceHighlight.durationMs) {
          this.clearBalanceHighlight(true);
          return;
        }
        this.drawBalanceChart();
        this.balanceHighlightRaf = requestAnimationFrame(step);
      };
      this.balanceHighlightRaf = requestAnimationFrame(step);
    }

    return true;
  }

  public clearBalanceHighlight(redraw = false) {
    const hadHighlight = this.balanceHighlight !== null;
    if (this.balanceHighlightRaf !== null) {
      cancelAnimationFrame(this.balanceHighlightRaf);
      this.balanceHighlightRaf = null;
    }
    clearTimeout(this.balanceHighlightTimer);
    this.balanceHighlightTimer = undefined;
    this.balanceHighlight = null;
    if (this.canvasBalance) {
      delete this.canvasBalance.dataset.highlightPeriod;
      delete this.canvasBalance.dataset.highlightMilestone;
    }
    if (redraw && hadHighlight && this.activeIndex === 0) {
      this.drawBalanceChart();
    }
  }

  private drawBalanceChart() {
    const dims = this.getDimensions(this.canvasBalance, 240);
    const ctx = mtgInitHiDpiCanvas(this.canvasBalance, dims.width, dims.height);
    if (!ctx) return;

    ctx.clearRect(0, 0, dims.width, dims.height);
    this.balanceMilestoneHits = [];

    if (!this.hasLoan || !this.currentAnalysis) {
      this.canvasBalance.setAttribute('aria-label', 'Balance over time chart: no loan entered.');
      mtgDrawEmptyState(ctx, dims, 'No balance to chart.');
      return;
    }

    const a = this.currentAnalysis;
    const pinned = this.pinnedAnalysis;
    const sameCurPinned = Boolean(
      pinned && MTG_REGIONS[pinned.inputs.country].currency === MTG_REGIONS[a.inputs.country].currency
    );
    const colors = mtgGetThemeColors();
    const maxYears = this.getBalanceMaxYears(a);
    const peakLoan = Math.max(a.loanAmount, sameCurPinned && pinned ? pinned.loanAmount : 0, 1);
    const yTicks = mtgGetNiceTicks(peakLoan, 5);
    const maxY = yTicks[yTicks.length - 1]!;

    const getX = (years: number) =>
      dims.padding.left + (years / maxYears) * dims.plotWidth;
    const getY = (bal: number) =>
      dims.padding.top + dims.plotHeight - (bal / maxY) * dims.plotHeight;

    // Accessible description
    const c = a.inputs.country;
    const pinC = pinned ? pinned.inputs.country : c;
    const pinnedDesc =
      sameCurPinned && pinned
        ? ` Comparing against pinned Plan A (${mtgFormatMoney(pinned.loanAmount, pinC)}, mortgage-free ${mtgFormatMonthYear(
            pinned.plan.payoffDate,
            pinC
          )}).`
        : '';
    this.canvasBalance.setAttribute(
      'aria-label',
      `Balance over time chart: ${mtgFormatMoney(a.loanAmount, c)} loan paid off in ${mtgFormatMonthYear(
        a.plan.payoffDate,
        c
      )} with ${this.milestones.length} milestone markers.${pinnedDesc}`
    );

    // Grid lines & axes
    mtgDrawMoneyGrid(ctx, dims, colors, yTicks, maxY, c);
    drawYearAxis(ctx, dims, colors, maxYears);

    // Baseline polyline (if strategy active)
    if (a.hasStrategy && a.baseline.rows.length > 0) {
      ctx.strokeStyle = colors.baselineColor;
      ctx.lineWidth = 1.6;
      ctx.setLineDash([5, 4]);
      ctx.beginPath();
      ctx.moveTo(getX(0), getY(a.loanAmount));
      a.baseline.rows.forEach((r) => {
        const yr = r.n / a.baseline.periodsPerYear;
        ctx.lineTo(getX(yr), getY(r.balance));
      });
      ctx.stroke();
      ctx.setLineDash([]);
    }

    // Pinned Plan A Ghost Curve (only when both plans share the same currency)
    if (sameCurPinned && pinned && pinned.plan.rows.length > 0) {
      ctx.save();
      ctx.strokeStyle = colors.pinnedColor;
      ctx.lineWidth = 2;
      ctx.setLineDash([6, 4]);
      ctx.beginPath();
      ctx.moveTo(getX(0), getY(pinned.loanAmount));
      pinned.plan.rows.forEach((r) => {
        const yr = r.n / pinned.plan.periodsPerYear;
        ctx.lineTo(getX(yr), getY(r.balance));
      });
      ctx.stroke();
      ctx.restore();
    }

    // Plan Area Fill
    if (a.plan.rows.length > 0) {
      ctx.beginPath();
      ctx.moveTo(getX(0), getY(a.loanAmount));
      a.plan.rows.forEach((r) => {
        const yr = r.n / a.plan.periodsPerYear;
        ctx.lineTo(getX(yr), getY(r.balance));
      });
      const lastRow = a.plan.rows[a.plan.rows.length - 1]!;
      const lastYr = lastRow.n / a.plan.periodsPerYear;
      ctx.lineTo(getX(lastYr), dims.padding.top + dims.plotHeight);
      ctx.lineTo(getX(0), dims.padding.top + dims.plotHeight);
      ctx.closePath();

      const gradient = ctx.createLinearGradient(
        0,
        dims.padding.top,
        0,
        dims.padding.top + dims.plotHeight
      );
      gradient.addColorStop(0, colors.accentSoft);
      gradient.addColorStop(1, 'rgba(37, 99, 235, 0.01)');
      ctx.fillStyle = gradient;
      ctx.fill();

      // Plan Solid Stroke
      ctx.beginPath();
      ctx.strokeStyle = colors.accentColor;
      ctx.lineWidth = 2.6;
      ctx.lineJoin = 'round';
      ctx.moveTo(getX(0), getY(a.loanAmount));
      a.plan.rows.forEach((r) => {
        const yr = r.n / a.plan.periodsPerYear;
        ctx.lineTo(getX(yr), getY(r.balance));
      });
      ctx.stroke();

      // Milestone Jewel Markers along the Balance curve
      for (const m of this.milestones) {
        const idx = Math.max(0, Math.min(a.plan.rows.length - 1, m.monthIndex - 1));
        const row = a.plan.rows[idx];
        if (!row) continue;
        const yr = row.n / a.plan.periodsPerYear;
        const mx = getX(yr);
        const my = getY(row.balance);
        const color = mtgGetMilestoneColor(m.key, colors);
        this.balanceMilestoneHits.push({ milestone: m, x: mx, y: my, color });

        const isHoveredJewel = this.hoverBalanceMilestone?.key === m.key;

        // Luminous halo
        ctx.save();
        ctx.fillStyle = color;
        ctx.globalAlpha = isHoveredJewel ? 0.3 : 0.16;
        ctx.beginPath();
        ctx.arc(mx, my, isHoveredJewel ? 11 : 7.5, 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();

        // Jewel core
        ctx.save();
        ctx.fillStyle = color;
        ctx.beginPath();
        ctx.arc(mx, my, isHoveredJewel ? 6 : 4.2, 0, Math.PI * 2);
        ctx.fill();
        ctx.strokeStyle = colors.cardBg;
        ctx.lineWidth = 1.8;
        ctx.stroke();
        ctx.restore();
      }
    }

    // Brief Spotlight Highlight (when returning from the amortization schedule)
    if (this.balanceHighlight && this.hoverBalancePeriod === null && a.plan.rows.length > 0) {
      const hl = this.balanceHighlight;
      const now = typeof performance !== 'undefined' ? performance.now() : Date.now();
      const elapsed = Math.max(0, now - hl.startedAt);
      const reduced = mtgPrefersReducedMotion();
      const env = computeHighlightEnvelope(elapsed, hl.durationMs, reduced);

      if (env > 0.005) {
        const targetIdx = Math.max(0, Math.min(a.plan.rows.length - 1, hl.period - 1));
        const planRow = a.plan.rows[targetIdx]!;
        const planYr = planRow.n / a.plan.periodsPerYear;
        const hX = getX(planYr);
        const hY = getY(planRow.balance);

        const matchedHit = hl.milestoneKey
          ? this.balanceMilestoneHits.find((h) => h.milestone.key === hl.milestoneKey)
          : this.balanceMilestoneHits.find((h) => h.milestone.monthIndex === planRow.n);
        const spotColor = matchedHit ? matchedHit.color : colors.accentColor;

        ctx.save();

        // Soft vertical hairline guide anchoring point to timeline
        ctx.strokeStyle = spotColor;
        ctx.globalAlpha = 0.42 * env;
        ctx.lineWidth = 1.25;
        ctx.setLineDash([3, 3]);
        ctx.beginPath();
        ctx.moveTo(hX, dims.padding.top);
        ctx.lineTo(hX, dims.padding.top + dims.plotHeight);
        ctx.stroke();
        ctx.setLineDash([]);

        // Baseline & Pinned Plan A reference points on the vertical hairline
        if (a.hasStrategy && a.baseline.rows.length > 0) {
          const baseBal = baselineBalanceAtYears(a, planYr);
          ctx.globalAlpha = 0.85 * env;
          ctx.fillStyle = colors.baselineColor;
          ctx.beginPath();
          ctx.arc(hX, getY(baseBal), 3.8, 0, Math.PI * 2);
          ctx.fill();
        }
        if (sameCurPinned && pinned && pinned.plan.rows.length > 0) {
          const pinBal = scheduleBalanceAtYears(pinned.plan, pinned.loanAmount, planYr);
          ctx.globalAlpha = 0.9 * env;
          ctx.fillStyle = colors.pinnedColor;
          ctx.beginPath();
          ctx.arc(hX, getY(pinBal), 4, 0, Math.PI * 2);
          ctx.fill();
          ctx.strokeStyle = colors.cardBg;
          ctx.lineWidth = 1.4;
          ctx.stroke();
        }

        // Expanding luminous pulse ripples (skipped under prefers-reduced-motion)
        if (!reduced) {
          const cycleMs = 1050;
          for (const delayMs of [0, cycleMs * 0.5]) {
            const waveElapsed = elapsed - delayMs;
            if (waveElapsed < 0 || waveElapsed >= cycleMs * 2) continue;
            const waveT = (waveElapsed % cycleMs) / cycleMs;
            const eased = 1 - Math.pow(1 - waveT, 2.2);
            const ringR = 6.5 + eased * 18;
            ctx.strokeStyle = spotColor;
            ctx.globalAlpha = (1 - waveT) * 0.55 * env;
            ctx.lineWidth = Math.max(0.8, 2 - waveT * 0.9);
            ctx.beginPath();
            ctx.arc(hX, hY, ringR, 0, Math.PI * 2);
            ctx.stroke();
          }
        }

        // Soft glowing aura halo
        const haloR = reduced ? 12.5 : 12 + Math.sin(elapsed / 220) * 1.4;
        ctx.fillStyle = spotColor;
        ctx.globalAlpha = 0.28 * env;
        ctx.beginPath();
        ctx.arc(hX, hY, haloR, 0, Math.PI * 2);
        ctx.fill();

        // Crisp elevated jewel / point core
        ctx.globalAlpha = Math.min(1, env * 1.15);
        ctx.fillStyle = spotColor;
        ctx.beginPath();
        ctx.arc(hX, hY, 6.2, 0, Math.PI * 2);
        ctx.fill();
        ctx.strokeStyle = colors.cardBg;
        ctx.lineWidth = 2.2;
        ctx.stroke();

        // Concise floating pill label positioned cleanly above (or below if near top edge)
        const pillText = buildBalanceHighlightLabel(a, planRow.n, matchedHit?.milestone ?? null, hl.label);
        if (pillText) {
          const pillY = hY - dims.padding.top < 32 ? hY + 34 : hY - 18;
          const pillFg = colors.isDark ? '#090b10' : '#ffffff';
          ctx.globalAlpha = env;
          mtgDrawPill(ctx, pillText, hX, pillY, spotColor, pillFg, dims);
        }

        ctx.restore();
      }
    }

    // Interactive Hover indicator
    if (this.hoverBalancePeriod !== null && a.plan.rows.length > 0) {
      const targetIdx = Math.max(
        0,
        Math.min(a.plan.rows.length - 1, this.hoverBalancePeriod - 1)
      );
      const planRow = a.plan.rows[targetIdx]!;
      const planYr = planRow.n / a.plan.periodsPerYear;
      const hX = getX(planYr);
      const hYPlan = getY(planRow.balance);

      // Vertical guide line
      ctx.strokeStyle = colors.isDark ? 'rgba(255, 255, 255, 0.35)' : 'rgba(15, 23, 42, 0.25)';
      ctx.lineWidth = 1;
      ctx.setLineDash([3, 3]);
      ctx.beginPath();
      ctx.moveTo(hX, dims.padding.top);
      ctx.lineTo(hX, dims.padding.top + dims.plotHeight);
      ctx.stroke();
      ctx.setLineDash([]);

      // Baseline dot if strategy
      if (a.hasStrategy && a.baseline.rows.length > 0) {
        const baseBal = baselineBalanceAtYears(a, planYr);
        const hYBase = getY(baseBal);
        ctx.fillStyle = colors.baselineColor;
        ctx.beginPath();
        ctx.arc(hX, hYBase, 4, 0, Math.PI * 2);
        ctx.fill();
      }

      // Pinned Plan A dot if pinned
      if (sameCurPinned && pinned && pinned.plan.rows.length > 0) {
        const pinBal = scheduleBalanceAtYears(pinned.plan, pinned.loanAmount, planYr);
        const hYPin = getY(pinBal);
        ctx.fillStyle = colors.pinnedColor;
        ctx.beginPath();
        ctx.arc(hX, hYPin, 4.2, 0, Math.PI * 2);
        ctx.fill();
        ctx.strokeStyle = colors.cardBg;
        ctx.lineWidth = 1.5;
        ctx.stroke();
      }

      // Highlight dot on plan (or milestone jewel pill if hovered)
      if (this.hoverBalanceMilestone) {
        const hit = this.balanceMilestoneHits.find((h) => h.milestone.key === this.hoverBalanceMilestone!.key);
        if (hit) {
          const pillY = hit.y - dims.padding.top < 28 ? hit.y + 30 : Math.max(dims.padding.top + 18, hit.y - 12);
          mtgDrawPill(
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
        ctx.fillStyle = colors.accentColor;
        ctx.beginPath();
        ctx.arc(hX, hYPlan, 5, 0, Math.PI * 2);
        ctx.fill();
        ctx.strokeStyle = colors.cardBg;
        ctx.lineWidth = 2;
        ctx.stroke();
      }
    }
  }

  // =========================================================================
  // 2. Lifetime Breakdown Chart (Matches screenshot)
  // =========================================================================
  private drawLifetimeChart() {
    const dims = this.getDimensions(this.canvasLifetime, 240);
    const ctx = mtgInitHiDpiCanvas(this.canvasLifetime, dims.width, dims.height);
    if (!ctx) return;

    ctx.clearRect(0, 0, dims.width, dims.height);

    if (!this.hasLoan || !this.currentAnalysis) {
      this.canvasLifetime.setAttribute('aria-label', 'Lifetime breakdown chart: no loan entered.');
      mtgDrawEmptyState(ctx, dims, 'No loan data to breakdown.');
      return;
    }

    const a = this.currentAnalysis;
    const colors = mtgGetThemeColors();

    const totalInterest = Math.max(0, a.plan.totalInterest);
    const totalExtra = this.totalExtra;
    const regularPrincipal = Math.max(0, a.loanAmount - totalExtra);
    const totalCost = regularPrincipal + totalExtra + totalInterest;
    this.canvasLifetime.setAttribute(
      'aria-label',
      `Lifetime cost breakdown: ${mtgFormatMoney(regularPrincipal, a.inputs.country)} scheduled principal${
        totalExtra > 0 ? `, ${mtgFormatMoney(totalExtra, a.inputs.country)} extra principal` : ''
      }, ${mtgFormatMoney(totalInterest, a.inputs.country)} interest, totaling ${mtgFormatMoney(
        totalCost,
        a.inputs.country
      )}.`
    );

    const niceTicks = mtgGetNiceTicks(Math.max(totalCost, 1), 5);
    const maxY = niceTicks[niceTicks.length - 1]!;

    // Grid lines & Y ticks
    mtgDrawMoneyGrid(ctx, dims, colors, niceTicks, maxY, a.inputs.country);

    // X-Axis Label "Total Cost" (matching user screenshot)
    const centerX = dims.padding.left + dims.plotWidth / 2;
    ctx.fillStyle = colors.textColor;
    ctx.font = '500 12px -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText('Total Cost', centerX, dims.padding.top + dims.plotHeight + 24);

    // Bar dimensions
    const barWidth = Math.min(180, Math.max(80, dims.plotWidth * 0.42));
    const barX = centerX - barWidth / 2;

    // Stacked segments:
    // Bottom: Interest (coral red)
    // Middle: Principal (blue)
    // Top: Extra (emerald green)
    let currentStackY = dims.padding.top + dims.plotHeight;

    const drawSegment = (
      amount: number,
      baseColor: string,
      hoverColor: string,
      segKey: 'interest' | 'principal' | 'extra',
      isTop: boolean
    ) => {
      if (amount <= 0) return;
      const segH = (amount / maxY) * dims.plotHeight;
      currentStackY -= segH;

      const isHovered = this.hoverLifetimeSegment === segKey;
      ctx.fillStyle = isHovered ? hoverColor : baseColor;

      ctx.beginPath();
      if (isTop) {
        ctx.roundRect(barX, currentStackY, barWidth, segH, [4, 4, 0, 0]);
      } else {
        ctx.rect(barX, currentStackY, barWidth, segH);
      }
      ctx.fill();

      if (isHovered) {
        ctx.strokeStyle = colors.isDark ? '#ffffff' : '#0f172a';
        ctx.lineWidth = 1.5;
        ctx.stroke();
      }
    };

    // 1. Bottom: Interest
    drawSegment(
      totalInterest,
      colors.interestColor,
      colors.interestHover,
      'interest',
      regularPrincipal <= 0 && totalExtra <= 0
    );

    // 2. Middle: Principal
    drawSegment(
      regularPrincipal,
      colors.principalColor,
      colors.principalHover,
      'principal',
      totalExtra <= 0
    );

    // 3. Top: Extra
    if (totalExtra > 0) {
      drawSegment(totalExtra, colors.extraColor, colors.extraHover, 'extra', true);
    }
  }

  // =========================================================================
  // 3. Annual Cash Flow Chart (Matches screenshot)
  // =========================================================================
  private drawCashFlowChart() {
    const dims = this.getDimensions(this.canvasCashFlow, 240);
    const ctx = mtgInitHiDpiCanvas(this.canvasCashFlow, dims.width, dims.height);
    if (!ctx) return;

    ctx.clearRect(0, 0, dims.width, dims.height);

    if (!this.hasLoan || !this.currentAnalysis || aHasNoYears(this.currentAnalysis)) {
      this.canvasCashFlow.setAttribute('aria-label', 'Annual cash flow chart: no loan entered.');
      mtgDrawEmptyState(ctx, dims, 'No cash flow to chart.');
      return;
    }

    const a = this.currentAnalysis;
    const colors = mtgGetThemeColors();
    const years = a.years;
    this.canvasCashFlow.setAttribute(
      'aria-label',
      `Annual cash flow stacked bar chart across ${years.length} years. ${mtgStripHtml(
        this.builtInCaption('cashflow', a)
      )}`
    );

    const maxYearTotal = Math.max(
      ...years.map((y) => (y.interest || 0) + (y.principal || 0) + (y.extra || 0)),
      1
    );

    const niceTicks = mtgGetNiceTicks(maxYearTotal, 5);
    const maxY = niceTicks[niceTicks.length - 1]!;

    // Grid lines & Y ticks
    mtgDrawMoneyGrid(ctx, dims, colors, niceTicks, maxY, a.inputs.country);

    // X-Axis Title "Year" (matching screenshot)
    ctx.fillStyle = colors.textColor;
    ctx.font = '500 12px -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText(
      'Year',
      dims.padding.left + dims.plotWidth / 2,
      dims.padding.top + dims.plotHeight + 32
    );

    // Bars
    const slotWidth = dims.plotWidth / years.length;
    const barWidth = Math.max(4, Math.min(26, slotWidth * 0.72));

    years.forEach((yr, idx) => {
      const centerX = dims.padding.left + idx * slotWidth + slotWidth / 2;
      const barX = centerX - barWidth / 2;
      const isHovered = idx === this.hoverCashFlowYearIdx;

      // Highlight column background for hovered year
      if (isHovered) {
        ctx.fillStyle = colors.isDark ? 'rgba(255, 255, 255, 0.05)' : 'rgba(29, 78, 216, 0.08)';
        ctx.fillRect(
          centerX - slotWidth / 2,
          dims.padding.top,
          slotWidth,
          dims.plotHeight
        );
      }

      let currentStackY = dims.padding.top + dims.plotHeight;

      const drawSegment = (
        amount: number,
        baseColor: string,
        hoverColor: string,
        segKey: 'interest' | 'principal' | 'extra',
        isTop: boolean
      ) => {
        if (amount <= 0) return;
        const segH = (amount / maxY) * dims.plotHeight;
        currentStackY -= segH;

        const catHover = this.hoverCashFlowCategory;
        const activeCat = catHover === segKey;
        const dimmedCat = catHover !== null && catHover !== segKey;

        ctx.save();
        if (dimmedCat) ctx.globalAlpha = 0.35;
        ctx.fillStyle = isHovered || activeCat ? hoverColor : baseColor;
        ctx.beginPath();
        if (isTop) {
          ctx.roundRect(barX, currentStackY, barWidth, segH, [2, 2, 0, 0]);
        } else {
          ctx.rect(barX, currentStackY, barWidth, segH);
        }
        ctx.fill();
        ctx.restore();
      };

      // 1. Bottom: Interest (red)
      drawSegment(
        yr.interest,
        colors.interestColor,
        colors.interestHover,
        'interest',
        yr.principal <= 0 && yr.extra <= 0
      );

      // 2. Middle: Principal (blue)
      drawSegment(
        yr.principal,
        colors.principalColor,
        colors.principalHover,
        'principal',
        yr.extra <= 0
      );

      // 3. Top: Extra (green)
      if (yr.extra > 0) {
        drawSegment(yr.extra, colors.extraColor, colors.extraHover, 'extra', true);
      }

      // X-Axis Year Labels
      const calYear = yr.endDate.getFullYear();
      const yrText = dims.width < 480 ? `'${String(calYear).slice(-2)}` : String(calYear);
      const step = years.length > 20 ? 5 : years.length > 10 ? 2 : 1;
      const minEndGap = dims.width < 480 ? 22 : 34;
      const nearEnd = idx < years.length - 1 && (years.length - 1 - idx) * slotWidth < minEndGap;
      const minHoverGap = dims.width < 480 ? 22 : 30;
      const collidesWithHover =
        !isHovered &&
        this.hoverCashFlowYearIdx !== null &&
        Math.abs(idx - this.hoverCashFlowYearIdx) * slotWidth < minHoverGap;
      if (!collidesWithHover && ((idx % step === 0 && !nearEnd) || idx === years.length - 1 || isHovered)) {
        ctx.fillStyle = isHovered ? colors.textColor : colors.mutedColor;
        ctx.font = isHovered
          ? 'bold 10px -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif'
          : '10px -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif';
        ctx.textAlign = 'center';
        ctx.fillText(yrText, centerX, dims.padding.top + dims.plotHeight + 16);
      }
    });
  }

  // =========================================================================
  // Carousel Navigation & Touch Swipe Handling
  // =========================================================================
  public setActiveIndex(index: number, scrollViewport = true) {
    const bounded = Math.max(0, Math.min(this.slideCount - 1, index));
    const targetLeft = this.viewport ? bounded * this.viewport.clientWidth : 0;
    const alreadyAligned = !this.viewport || Math.abs(this.viewport.scrollLeft - targetLeft) < 2;
    if (this.activeIndex === bounded && (!scrollViewport || alreadyAligned)) return;
    this.activeIndex = bounded;

    const currentSlide = this.slides[this.activeIndex];
    this.slides.forEach((s, idx) => {
      const isActive = idx === this.activeIndex;
      s.el.classList.toggle('active', isActive);
      s.el.setAttribute('aria-hidden', isActive ? 'false' : 'true');
    });

    // Update Title
    if (this.titleEl && currentSlide) {
      this.titleEl.textContent = currentSlide.title || 'Mortgage Chart';
    }

    // Update Tabs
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
          behavior: mtgPrefersReducedMotion() ? 'auto' : 'smooth'
        });
      }
    });

    // Update Dots
    this.dots.forEach((dot) => {
      const idx = parseInt(dot.dataset.dot || '0', 10);
      const active = idx === this.activeIndex;
      dot.classList.toggle('active', active);
      dot.setAttribute('aria-current', active ? 'true' : 'false');
    });

    // Hide tooltip when changing slide; clear Balance spotlight when navigating away from slide 0
    if (bounded !== 0) {
      this.clearBalanceHighlight(false);
    }
    this.hideTooltip();
    this.updateCaption();

    // Scroll viewport smoothly if requested
    if (scrollViewport && this.viewport && !alreadyAligned) {
      this.isProgrammaticScrolling = true;
      this.isResizeSnapping = false;
      clearTimeout(this.scrollDebounceTimer);
      clearTimeout(this.programmaticScrollTimer);
      this.viewport.scrollTo({
        left: targetLeft,
        behavior: mtgPrefersReducedMotion() ? 'auto' : 'smooth'
      });
      this.programmaticScrollTimer = setTimeout(
        () => {
          this.isProgrammaticScrolling = false;
          this.isResizeSnapping = false;
        },
        mtgPrefersReducedMotion() ? 60 : 450
      );
    }

    // Redraw active slide for pixel perfection
    requestAnimationFrame(() => {
      if (currentSlide) {
        this.drawSlide(currentSlide);
        this.dirtySlides.delete(currentSlide.id);
      }
    });
  }

  private snapViewportInstant(targetLeft: number) {
    if (!this.viewport) return;
    this.isProgrammaticScrolling = true;
    this.isResizeSnapping = true;
    clearTimeout(this.scrollDebounceTimer);
    clearTimeout(this.programmaticScrollTimer);
    this.viewport.scrollLeft = targetLeft;
    this.programmaticScrollTimer = setTimeout(() => {
      this.isProgrammaticScrolling = false;
      this.isResizeSnapping = false;
    }, 60);
  }

  public toggleExpand() {
    this.isExpanded = !this.isExpanded;
    this.card.classList.toggle('expanded', this.isExpanded);
    this.card.closest('.results')?.classList.toggle('has-expanded-chart', this.isExpanded);

    if (this.expandBtn) {
      this.expandBtn.classList.toggle('is-expanded', this.isExpanded);
      const labelEl = this.expandBtn.querySelector<HTMLElement>('.chart-expand-label');
      if (labelEl) {
        labelEl.textContent = this.isExpanded ? 'Shrink' : 'Expand';
      } else {
        this.expandBtn.innerHTML = this.isExpanded ? '&minus;' : '+';
      }
      this.expandBtn.title = this.isExpanded ? 'Shrink chart' : 'Enlarge chart';
      this.expandBtn.setAttribute('aria-expanded', String(this.isExpanded));
      this.expandBtn.setAttribute(
        'aria-label',
        this.isExpanded ? 'Shrink chart' : 'Enlarge chart'
      );
    }

    this.hideTooltip();
    clearTimeout(this.expandTimer);
    this.expandTimer = setTimeout(() => {
      this.drawAll();
      // Keep viewport aligned with current slide
      const targetLeft = this.activeIndex * this.viewport.clientWidth;
      this.snapViewportInstant(targetLeft);
    }, 150);
  }

  // =========================================================================
  // Tooltips & Interactivity
  // =========================================================================
  private showTooltip(clientX: number, clientY: number, htmlContent: string) {
    const cardRect = this.card.getBoundingClientRect();
    let x = clientX - cardRect.left;
    let y = clientY - cardRect.top - 12;

    // Measure from left: 0px with transform: none so mobile shrink-to-fit never collapses to half card width
    this.tooltipEl.style.left = '0px';
    this.tooltipEl.style.top = '0px';
    this.tooltipEl.style.transform = 'none';
    this.tooltipEl.innerHTML = htmlContent;
    this.tooltipEl.hidden = false;
    this.lastTooltipScrollY = window.scrollY;

    const tipW = this.tooltipEl.offsetWidth || 180;
    const tipH = this.tooltipEl.offsetHeight || 80;
    const padX = 8;
    const padY = 8;

    // Horizontal boundary clamping
    if (tipW >= cardRect.width - padX * 2) {
      x = cardRect.width / 2;
    } else if (x + tipW / 2 > cardRect.width - padX) {
      x = cardRect.width - tipW / 2 - padX;
    } else if (x - tipW / 2 < padX) {
      x = tipW / 2 + padX;
    }

    // Vertical positioning + bottom-edge clamp inside card overflow bounds
    if (y - tipH < padY) {
      y = clientY - cardRect.top + 20; // show below cursor if too high
    } else {
      y = y - tipH;
    }
    const maxTop = Math.max(padY, cardRect.height - tipH - padY);
    y = Math.max(padY, Math.min(y, maxTop));

    this.tooltipEl.style.transform = '';
    this.tooltipEl.style.left = `${Math.round(x)}px`;
    this.tooltipEl.style.top = `${Math.round(y)}px`;
  }

  private hideTooltip(redraw = false) {
    clearTimeout(this.touchHideTimer);
    const hadHover =
      this.hoverBalancePeriod !== null ||
      this.hoverBalanceMilestone !== null ||
      this.hoverLifetimeSegment !== null ||
      this.hoverCashFlowYearIdx !== null ||
      this.hoverCashFlowCategory !== null ||
      Object.values(this.insightHover).some((v) => v !== null);
    this.tooltipEl.hidden = true;
    this.hoverBalancePeriod = null;
    this.hoverBalanceMilestone = null;
    this.canvasBalance?.parentElement?.classList.remove('clickable');
    this.hoverLifetimeSegment = null;
    this.hoverCashFlowYearIdx = null;
    this.hoverCashFlowCategory = null;
    Object.keys(this.insightHover).forEach((k) => (this.insightHover[k] = null));
    if (redraw && hadHover) {
      const slide = this.slides[this.activeIndex];
      if (slide) this.drawSlide(slide);
    }
  }

  // =========================================================================
  // Keyboard Inspection & Selection Helper (WCAG 2.1.1)
  // =========================================================================
  private announceKeyboardPoint(html: string) {
    if (!html) return;
    const text = mtgStripHtml(html);
    if (!text) return;
    if (this.options.onAnnounce) {
      this.options.onAnnounce(text);
      return;
    }
    const srEl = document.getElementById('sr-summary');
    if (srEl) {
      srEl.textContent = text;
    }
  }

  private stepKeyboardPoint(delta: number) {
    if (!this.hasLoan || !this.currentAnalysis) return;
    const slide = this.slides[this.activeIndex];
    if (!slide) return;
    const a = this.currentAnalysis;
    const rect = slide.canvas.getBoundingClientRect();
    const centerClientX = rect.left + rect.width / 2;
    const topClientY = rect.top + 36;

    if (slide.insight && this.insightData) {
      const chart = slide.insight;
      const count = chart.itemCount ? chart.itemCount(a, this.insightData) : 0;
      if (count <= 0) return;
      const cur = this.insightHover[chart.id];
      const next = cur === null || cur === undefined ? (delta > 0 ? 0 : count - 1) : (cur + delta + count) % count;
      this.insightHover[chart.id] = next;
      this.drawInsight(slide);
      const html = chart.tooltip(next, a, this.insightData);
      this.showTooltip(centerClientX, topClientY, html);
      this.announceKeyboardPoint(html);
      return;
    }

    if (slide.id === 'balance') {
      this.clearBalanceHighlight(false);
      const total = a.plan.rows.length;
      if (total === 0) return;
      const step = Math.max(1, a.plan.periodsPerYear);
      const next =
        this.hoverBalancePeriod === null
          ? delta > 0
            ? 1
            : total
          : Math.max(1, Math.min(total, this.hoverBalancePeriod + delta * step));
      this.hoverBalancePeriod = next;
      this.drawBalanceChart();
      const html = this.buildBalanceTooltipHtml(a, next);
      if (html) {
        this.showTooltip(centerClientX, topClientY, html);
        this.announceKeyboardPoint(html);
      }
      return;
    }

    if (slide.id === 'lifetime') {
      const totalExtra = this.totalExtra;
      const segments: Array<'interest' | 'principal' | 'extra'> =
        totalExtra > 0 ? ['interest', 'principal', 'extra'] : ['interest', 'principal'];
      const curIdx = this.hoverLifetimeSegment ? segments.indexOf(this.hoverLifetimeSegment) : -1;
      const nextIdx =
        curIdx < 0 ? (delta > 0 ? 0 : segments.length - 1) : (curIdx + delta + segments.length) % segments.length;
      this.hoverLifetimeSegment = segments[nextIdx]!;
      this.drawLifetimeChart();
      const html = this.buildLifetimeTooltipHtml(a);
      this.showTooltip(centerClientX, topClientY, html);
      this.announceKeyboardPoint(html);
      return;
    }

    if (slide.id === 'cashflow' && a.years.length > 0) {
      const count = a.years.length;
      const cur = this.hoverCashFlowYearIdx;
      const next = cur === null ? (delta > 0 ? 0 : count - 1) : (cur + delta + count) % count;
      this.hoverCashFlowYearIdx = next;
      this.drawCashFlowChart();
      const html = this.buildCashFlowTooltipHtml(a, next);
      if (html) {
        this.showTooltip(centerClientX, topClientY, html);
        this.announceKeyboardPoint(html);
      }
    }
  }

  // =========================================================================
  // Event Binding
  // =========================================================================
  private bindEvents() {
    // 1. Tab buttons + WAI-ARIA tablist keyboard navigation
    this.tabs.forEach((tab) => {
      this.listen(tab, 'click', () => {
        const idx = parseInt(tab.dataset.tab || '0', 10);
        this.setActiveIndex(idx, true);
      });
    });

    this.listen(this.tabsEl, 'keydown', (e) => {
      const ke = e as KeyboardEvent;
      let nextIdx: number | null = null;
      if (ke.key === 'ArrowRight') nextIdx = (this.activeIndex + 1) % this.slideCount;
      else if (ke.key === 'ArrowLeft') nextIdx = (this.activeIndex - 1 + this.slideCount) % this.slideCount;
      else if (ke.key === 'Home') nextIdx = 0;
      else if (ke.key === 'End') nextIdx = this.slideCount - 1;
      if (nextIdx !== null) {
        ke.preventDefault();
        this.setActiveIndex(nextIdx, true);
        this.tabs[nextIdx]?.focus();
      }
    });

    // 2. Pagination dots
    this.dots.forEach((dot) => {
      this.listen(dot, 'click', () => {
        const idx = parseInt(dot.dataset.dot || '0', 10);
        this.setActiveIndex(idx, true);
      });
    });

    // 3. Prev / Next buttons
    this.listen(this.prevBtn, 'click', () => {
      const prev = this.activeIndex === 0 ? this.slideCount - 1 : this.activeIndex - 1;
      this.setActiveIndex(prev, true);
    });

    this.listen(this.nextBtn, 'click', () => {
      const next = this.activeIndex === this.slideCount - 1 ? 0 : this.activeIndex + 1;
      this.setActiveIndex(next, true);
    });

    // 4. Expand / Shrink (+) button & Escape dismissal when enlarged
    this.listen(this.expandBtn, 'click', (e) => {
      e.preventDefault();
      e.stopPropagation();
      this.toggleExpand();
    });

    this.listen(document, 'keydown', (e) => {
      const ke = e as KeyboardEvent;
      if (ke.key !== 'Escape' || ke.defaultPrevented || !this.isExpanded) return;
      // Let open popovers/modals close first; if a chart tooltip is open, dismiss it before shrinking
      if (!this.tooltipEl.hidden) {
        this.clearBalanceHighlight(true);
        this.hideTooltip(true);
        return;
      }
      ke.preventDefault();
      const focusInsideCard = document.activeElement instanceof Node && this.card.contains(document.activeElement);
      this.toggleExpand();
      if (focusInsideCard) this.expandBtn?.focus();
    });

    // 5. Native Scroll / Snap Listener on Viewport
    this.listen(
      this.viewport,
      'scroll',
      () => {
        if (this.viewport.scrollTop !== 0) {
          this.viewport.scrollTop = 0;
        }
        if (!this.isResizeSnapping) {
          this.flushDirtySlides();
        }
        if (this.isProgrammaticScrolling) {
          clearTimeout(this.programmaticScrollTimer);
          const targetLeft = this.activeIndex * this.viewport.clientWidth;
          const settled = Math.abs(this.viewport.scrollLeft - targetLeft) < 2;
          this.programmaticScrollTimer = setTimeout(
            () => {
              this.isProgrammaticScrolling = false;
              this.isResizeSnapping = false;
            },
            settled ? 30 : 140
          );
          return;
        }
        clearTimeout(this.scrollDebounceTimer);
        this.scrollDebounceTimer = setTimeout(() => {
          const width = this.viewport.clientWidth;
          if (width > 0) {
            const idx = Math.round(this.viewport.scrollLeft / width);
            this.setActiveIndex(idx, false);
          }
        }, 60);
      },
      { passive: true }
    );

    // 6. Touch Swipe Detection (distinguishes quick horizontal flicks from chart scrubbing)
    let touchStartX = 0;
    let touchStartY = 0;
    let touchStartTime = 0;
    let touchFirstMoveTime = 0;
    let touchLastX = 0;
    let touchDir = 0;
    let touchReversed = false;

    this.listen(
      this.viewport,
      'touchstart',
      (e) => {
        const te = e as TouchEvent;
        this.lastTouchAt = Date.now();
        this.flushDirtySlides();
        this.isTouchScrubbing = false;
        this.isVerticalTouchScroll = false;
        touchFirstMoveTime = 0;
        touchDir = 0;
        touchReversed = false;
        if (te.touches[0]) {
          touchStartX = te.touches[0].clientX;
          touchStartY = te.touches[0].clientY;
          touchLastX = touchStartX;
          touchStartTime = Date.now();
        }
      },
      { passive: true, capture: true }
    );

    // Capture phase ensures vertical page-scroll classification runs BEFORE child canvas bubbling touchmove handlers
    this.listen(
      this.viewport,
      'touchmove',
      (e) => {
        const te = e as TouchEvent;
        const t = te.touches[0];
        if (!t) return;
        const dx = t.clientX - touchStartX;
        const dy = t.clientY - touchStartY;
        if (touchFirstMoveTime === 0 && (Math.abs(dx) > 6 || Math.abs(dy) > 6)) {
          touchFirstMoveTime = Date.now();
          if (Math.abs(dy) > Math.abs(dx) * 1.2) {
            this.isVerticalTouchScroll = true;
          }
        }
        const stepDx = t.clientX - touchLastX;
        if (Math.abs(stepDx) > 8) {
          const dir = Math.sign(stepDx);
          if (touchDir !== 0 && dir !== touchDir) touchReversed = true;
          touchDir = dir;
          touchLastX = t.clientX;
        }
      },
      { passive: true, capture: true }
    );

    this.listen(
      this.viewport,
      'touchend',
      (e) => {
        const te = e as TouchEvent;
        const wasScrubbing = this.isTouchScrubbing;
        this.isTouchScrubbing = false;
        this.isVerticalTouchScroll = false;
        if (!te.changedTouches[0]) return;
        const deltaX = te.changedTouches[0].clientX - touchStartX;
        const deltaY = te.changedTouches[0].clientY - touchStartY;
        const elapsed = Date.now() - touchStartTime;
        const firstMoveDelay = touchFirstMoveTime > 0 ? touchFirstMoveTime - touchStartTime : 0;

        // Avoid double-jumping a slide when native scroll-snap has already scrolled toward the neighbor
        const vw = this.viewport.clientWidth;
        const nativeScrolledIdx = vw > 0 ? Math.round(this.viewport.scrollLeft / vw) : this.activeIndex;
        const nativeAlreadyAdvanced = nativeScrolledIdx !== this.activeIndex;

        // Quick, unidirectional horizontal flick switches slides even when started on a canvas;
        // slower drags, pauses before dragging, or back-and-forth scrubbing stay on the current chart.
        const isQuickCanvasFlick =
          !touchReversed &&
          firstMoveDelay < 160 &&
          elapsed < 320 &&
          Math.abs(deltaX) > 50 &&
          Math.abs(deltaX) > Math.abs(deltaY) * 1.6;
        const isLegendSwipe =
          !wasScrubbing &&
          !nativeAlreadyAdvanced &&
          Math.abs(deltaX) > 45 &&
          Math.abs(deltaX) > Math.abs(deltaY) * 1.5 &&
          elapsed < 400;

        if (isLegendSwipe || (isQuickCanvasFlick && !nativeAlreadyAdvanced)) {
          if (deltaX < 0 && this.activeIndex < this.slideCount - 1) {
            this.setActiveIndex(this.activeIndex + 1, true);
          } else if (deltaX > 0 && this.activeIndex > 0) {
            this.setActiveIndex(this.activeIndex - 1, true);
          }
        }
      },
      { passive: true }
    );

    this.listen(
      this.viewport,
      'touchcancel',
      () => {
        this.isTouchScrubbing = false;
        this.isVerticalTouchScroll = false;
        touchReversed = false;
      },
      { passive: true }
    );

    // 7. Keyboard Navigation (Left / Right Arrow for slides; Up / Down / Enter / Escape for chart points)
    this.listen(this.viewport, 'keydown', (e) => {
      const ke = e as KeyboardEvent;
      if (ke.key === 'ArrowLeft' && this.activeIndex > 0) {
        ke.preventDefault();
        this.setActiveIndex(this.activeIndex - 1, true);
      } else if (ke.key === 'ArrowRight' && this.activeIndex < this.slideCount - 1) {
        ke.preventDefault();
        this.setActiveIndex(this.activeIndex + 1, true);
      } else if (ke.key === 'ArrowDown' || ke.key === 'ArrowUp') {
        ke.preventDefault();
        this.stepKeyboardPoint(ke.key === 'ArrowDown' ? 1 : -1);
      } else if (ke.key === 'Enter' || ke.key === ' ') {
        const slide = this.slides[this.activeIndex];
        const chart = slide?.insight;
        if (chart?.apply && this.currentAnalysis && this.insightData) {
          const idx = this.insightHover[chart.id];
          if (idx !== null && idx !== undefined && chart.isClickable(this.currentAnalysis, this.insightData)) {
            ke.preventDefault();
            const action = chart.apply(idx, this.currentAnalysis, this.insightData);
            if (action) {
              this.hideTooltip();
              this.options.onApply?.(action, chart.id);
            }
          }
        }
      } else if (ke.key === 'Escape') {
        if (!this.tooltipEl.hidden || this.balanceHighlight) {
          ke.preventDefault();
          this.clearBalanceHighlight(true);
          this.hideTooltip(true);
        }
      }
    });

    // 8. Interactive Canvas Hover / Touch Handlers
    this.bindBalanceInteractivity();
    this.bindLifetimeInteractivity();
    this.bindCashFlowInteractivity();
    this.slides.forEach((s) => s.insight && this.bindInsightInteractivity(s));

    // 9. ResizeObserver
    this.lastViewportWidth = this.viewport.clientWidth;
    if (typeof ResizeObserver !== 'undefined') {
      this.resizeObserver = new ResizeObserver(() => {
        const width = this.viewport.clientWidth;
        if (width === this.lastViewportWidth) return;
        this.lastViewportWidth = width;
        this.hideTooltip();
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
        if (!isPrint) {
          this.snapViewportInstant(this.activeIndex * width);
        }
      });
      this.resizeObserver.observe(this.viewport);
    }

    // System theme change listener
    this.darkSchemeMql = window.matchMedia?.('(prefers-color-scheme: dark)') ?? null;
    this.onColorSchemeChange = () => {
      if (
        !document.documentElement.getAttribute('data-theme') &&
        !document.documentElement.getAttribute('data-theme-level')
      ) {
        const activeSlide = this.slides[this.activeIndex];
        this.slides.forEach((s) => {
          if (s === activeSlide) {
            this.drawSlide(s);
            this.dirtySlides.delete(s.id);
          } else {
            this.dirtySlides.add(s.id);
          }
        });
      }
    };
    mtgAddMqlListener(this.darkSchemeMql, this.onColorSchemeChange);

    // Display scale / DPR change listener (moving window between Retina and 1x external displays)
    const supportsDppx = typeof window !== 'undefined' && window.matchMedia?.('(resolution: 1dppx)')?.media !== 'not all';
    const watchDpr = () => {
      if (this.dprMql && this.onDprChange) {
        removeMqlListener(this.dprMql, this.onDprChange);
      }
      const dpr = typeof window !== 'undefined' ? window.devicePixelRatio || 1 : 1;
      const query = supportsDppx ? `(resolution: ${dpr}dppx)` : `(-webkit-device-pixel-ratio: ${dpr})`;
      this.dprMql = window.matchMedia?.(query) ?? null;
      if (this.dprMql && this.dprMql.media === 'not all') {
        this.dprMql = null;
        return;
      }
      this.onDprChange = () => {
        const activeSlide = this.slides[this.activeIndex];
        this.slides.forEach((s) => {
          if (s === activeSlide) {
            this.drawSlide(s);
            this.dirtySlides.delete(s.id);
          } else {
            this.dirtySlides.add(s.id);
          }
        });
        watchDpr();
      };
      mtgAddMqlListener(this.dprMql, this.onDprChange);
    };
    watchDpr();

    // Hide tooltip on tap/click outside chart card or real vertical window scroll (ignore tiny/same-frame scroll jitter)
    this.onWindowScroll = () => {
      if (this.tooltipEl.hidden) return;
      if (Math.abs(window.scrollY - this.lastTooltipScrollY) < 12) return;
      this.hideTooltip(true);
    };
    window.addEventListener('scroll', this.onWindowScroll, { passive: true });
    this.onDocumentOutsideTap = (e: Event) => {
      if (!this.tooltipEl.hidden && e.target instanceof Node && !this.card.contains(e.target)) {
        this.hideTooltip(true);
      }
    };
    document.addEventListener('click', this.onDocumentOutsideTap);
    document.addEventListener('touchstart', this.onDocumentOutsideTap, { passive: true });
  }

  // =========================================================================
  // Canvas: Balance Over Time Interactivity (Scrubbing + Milestone Jewels)
  // =========================================================================
  public buildBalanceTooltipHtml(a: Analysis, period: number, milestone?: MtgMilestoneData | null): string {
    const row = a.plan.rows[period - 1];
    if (!row) return '';
    const c = a.inputs.country;
    const dateStr = mtgFormatMonthYear(row.date, c);
    const yr = Math.ceil(row.n / a.plan.periodsPerYear);
    const elapsedYears = row.n / a.plan.periodsPerYear;

    const ms = milestone ?? this.milestones.find((m) => m.monthIndex === row.n) ?? null;
    const milestoneHtml = ms
      ? `<div class="tip-milestone"><span>${ms.icon} ${ms.title}</span><strong>${ms.mainMetric}</strong></div>`
      : '';

    let baselineHtml = '';
    if (a.hasStrategy && a.baseline.rows.length > 0) {
      const baseBal = baselineBalanceAtYears(a, elapsedYears);
      const diff = baseBal - row.balance;
      baselineHtml = `
        <div class="tip-row muted">
          <span>Baseline:</span> <strong>${mtgFormatMoney(baseBal, c)}</strong>
        </div>
        ${diff > 50 ? `<div class="tip-row good"><span>Ahead:</span> <strong>${mtgFormatMoney(diff, c)}</strong></div>` : ''}
      `;
    }

    let pinnedHtml = '';
    if (this.pinnedAnalysis && this.pinnedAnalysis.plan.rows.length > 0) {
      const pinC = this.pinnedAnalysis.inputs.country;
      const sameCurrency = MTG_REGIONS[pinC].currency === MTG_REGIONS[c].currency;
      if (sameCurrency) {
        const pinBal = scheduleBalanceAtYears(this.pinnedAnalysis.plan, this.pinnedAnalysis.loanAmount, elapsedYears);
        const delta = row.balance - pinBal;
        pinnedHtml = `
          <div class="tip-row pinned">
            <span>Pinned Plan A:</span> <strong>${mtgFormatMoney(pinBal, pinC)}</strong>
          </div>
          ${
            Math.abs(delta) >= 50
              ? `<div class="tip-row ${delta < 0 ? 'good' : 'interest'}"><span>vs. Plan A:</span> <strong>${mtgFormatSignedMoney(
                  delta,
                  c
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
      <div class="tip-header">${dateStr} · Year ${yr} <span class="tip-sub">#${row.n}</span></div>
      ${milestoneHtml}
      <div class="tip-row plan">
        <span>Balance:</span> <strong>${mtgFormatMoney(row.balance, c)}</strong>
      </div>
      ${baselineHtml}
      ${pinnedHtml}
      <div class="tip-divider"></div>
      <div class="tip-row muted"><span>Principal paid:</span> <strong>${mtgFormatMoney(row.principal + row.extra, c)}</strong></div>
      <div class="tip-row muted"><span>Interest paid:</span> <strong>${mtgFormatMoney(row.interest, c)}</strong></div>
      ${ctaHtml}
    `;
  }

  private findClosestMilestoneJewel(localX: number, localY: number, radius = 14) {
    let best: (typeof this.balanceMilestoneHits)[number] | null = null;
    let bestDist = radius;
    for (const hit of this.balanceMilestoneHits) {
      const dist = Math.hypot(localX - hit.x, localY - hit.y);
      if (dist <= bestDist) {
        bestDist = dist;
        best = hit;
      }
    }
    return best;
  }

  private bindBalanceInteractivity() {
    const handleMove = (clientX: number, clientY: number) => {
      if (!this.hasLoan || !this.currentAnalysis || this.slides[this.activeIndex]?.id !== 'balance') return;
      const a = this.currentAnalysis;
      const rect = this.canvasBalance.getBoundingClientRect();
      const x = clientX - rect.left;
      const y = clientY - rect.top;
      const dims = this.getDimensions(this.canvasBalance, 240);

      const relX = x - dims.padding.left;
      clearTimeout(this.touchHideTimer);
      if (relX < -8 || relX > dims.plotWidth + 8 || a.plan.rows.length === 0) {
        if (this.hoverBalancePeriod !== null || this.hoverBalanceMilestone !== null) {
          this.hoverBalancePeriod = null;
          this.hoverBalanceMilestone = null;
          this.canvasBalance.parentElement?.classList.remove('clickable');
          this.hideTooltip();
          this.drawBalanceChart();
        }
        return;
      }

      // Check milestone jewel proximity first
      const jewelHit = this.findClosestMilestoneJewel(x, y, 15);
      this.canvasBalance.parentElement?.classList.toggle('clickable', Boolean(jewelHit));

      let nextPeriod: number;
      let nextMilestone: MtgMilestoneData | null = null;
      let tipClientX = clientX;

      if (jewelHit) {
        nextMilestone = jewelHit.milestone;
        nextPeriod = Math.max(1, Math.min(a.plan.rows.length, jewelHit.milestone.monthIndex));
        tipClientX = rect.left + jewelHit.x;
      } else {
        const maxYears = this.getBalanceMaxYears(a);
        const ratio = Math.max(0, Math.min(1, relX / dims.plotWidth));
        const targetYear = ratio * maxYears;
        const targetPeriod = Math.max(1, Math.round(targetYear * a.plan.periodsPerYear));
        nextPeriod = Math.min(a.plan.rows.length, targetPeriod);
        const clampedRow = a.plan.rows[nextPeriod - 1];
        if (targetPeriod > a.plan.rows.length && clampedRow) {
          tipClientX =
            rect.left + dims.padding.left + (clampedRow.n / a.plan.periodsPerYear / maxYears) * dims.plotWidth;
        }
      }

      const sameState =
        nextPeriod === this.hoverBalancePeriod &&
        (nextMilestone?.key ?? null) === (this.hoverBalanceMilestone?.key ?? null);

      if (sameState && !this.tooltipEl.hidden) {
        this.showTooltip(tipClientX, clientY, this.tooltipEl.innerHTML);
        return;
      }

      this.clearBalanceHighlight(false);
      this.hoverBalancePeriod = nextPeriod;
      this.hoverBalanceMilestone = nextMilestone;
      this.drawBalanceChart();

      const html = this.buildBalanceTooltipHtml(a, this.hoverBalancePeriod, nextMilestone);
      if (html) {
        this.showTooltip(tipClientX, clientY, html);
      }
    };

    const clearBalanceHover = () => {
      if (this.hoverBalancePeriod !== null || this.hoverBalanceMilestone !== null) {
        this.hoverBalancePeriod = null;
        this.hoverBalanceMilestone = null;
        this.canvasBalance.parentElement?.classList.remove('clickable');
        this.hideTooltip();
        this.drawBalanceChart();
      }
    };

    this.listen(this.canvasBalance, 'mousemove', (e) => {
      const me = e as MouseEvent;
      handleMove(me.clientX, me.clientY);
    });
    this.listen(this.canvasBalance, 'mouseleave', clearBalanceHover);

    this.listen(this.canvasBalance, 'click', (e) => {
      const me = e as MouseEvent;
      if (!this.hasLoan || !this.currentAnalysis) return;
      const rect = this.canvasBalance.getBoundingClientRect();
      const jewelHit = this.findClosestMilestoneJewel(me.clientX - rect.left, me.clientY - rect.top, 18);
      if (jewelHit) {
        this.clearBalanceHighlight(false);
        this.hideTooltip(true);
        this.options.onMilestoneClick?.(jewelHit.milestone);
      } else if (Date.now() - this.lastTouchAt < 700) {
        handleMove(me.clientX, me.clientY);
      }
    });

    this.listen(
      this.canvasBalance,
      'touchmove',
      (e) => {
        const te = e as TouchEvent;
        if (this.isVerticalTouchScroll) return;
        clearTimeout(this.touchHideTimer);
        this.isTouchScrubbing = true;
        if (te.touches[0]) handleMove(te.touches[0].clientX, te.touches[0].clientY);
      },
      { passive: true }
    );
    this.listen(this.canvasBalance, 'touchend', () => {
      clearTimeout(this.touchHideTimer);
      if (this.isTouchScrubbing) {
        this.touchHideTimer = setTimeout(clearBalanceHover, 1500);
      }
    });
    this.listen(this.canvasBalance, 'touchcancel', clearBalanceHover, { passive: true });
  }

  // =========================================================================
  // Canvas 1: Lifetime Breakdown Interactivity
  // =========================================================================
  private buildLifetimeTooltipHtml(a: Analysis): string {
    const totalInterest = Math.max(0, a.plan.totalInterest);
    const totalExtra = this.totalExtra;
    const regularPrincipal = Math.max(0, a.loanAmount - totalExtra);
    const totalCost = regularPrincipal + totalExtra + totalInterest;
    const c = a.inputs.country;
    const pct = (amt: number) => (totalCost > 0 ? ((amt / totalCost) * 100).toFixed(1) + '%' : '0%');
    const prinLabel = totalExtra > 0 ? 'Scheduled principal:' : 'Principal:';

    return `
      <div class="tip-header">Lifetime Breakdown</div>
      ${
        totalExtra > 0
          ? `<div class="tip-row extra ${this.hoverLifetimeSegment === 'extra' ? 'highlight' : ''}">
        <span><i class="swatch extra"></i>Extra:</span>
        <strong>${mtgFormatMoney(totalExtra, c)} <span class="tip-pct">(${pct(totalExtra)})</span></strong>
      </div>`
          : ''
      }
      <div class="tip-row principal ${this.hoverLifetimeSegment === 'principal' ? 'highlight' : ''}">
        <span><i class="swatch chart-principal"></i>${prinLabel}</span>
        <strong>${mtgFormatMoney(regularPrincipal, c)} <span class="tip-pct">(${pct(regularPrincipal)})</span></strong>
      </div>
      <div class="tip-row interest ${this.hoverLifetimeSegment === 'interest' ? 'highlight' : ''}">
        <span><i class="swatch chart-interest"></i>Interest:</span>
        <strong>${mtgFormatMoney(totalInterest, c)} <span class="tip-pct">(${pct(totalInterest)})</span></strong>
      </div>
      <div class="tip-divider"></div>
      <div class="tip-row total">
        <span>Total Cost:</span>
        <strong>${mtgFormatMoney(totalCost, c)}</strong>
      </div>
    `;
  }

  private bindLifetimeInteractivity() {
    const handleMove = (clientX: number, clientY: number) => {
      if (!this.hasLoan || !this.currentAnalysis || this.slides[this.activeIndex]?.id !== 'lifetime') return;
      clearTimeout(this.touchHideTimer);
      const a = this.currentAnalysis;
      const rect = this.canvasLifetime.getBoundingClientRect();
      const x = clientX - rect.left;
      const y = clientY - rect.top;
      const dims = this.getDimensions(this.canvasLifetime, 240);

      const totalInterest = Math.max(0, a.plan.totalInterest);
      const totalExtra = this.totalExtra;
      const regularPrincipal = Math.max(0, a.loanAmount - totalExtra);
      const totalCost = regularPrincipal + totalExtra + totalInterest;

      const niceTicks = mtgGetNiceTicks(Math.max(totalCost, 1), 5);
      const maxY = niceTicks[niceTicks.length - 1]!;

      const barWidth = Math.min(180, Math.max(80, dims.plotWidth * 0.42));
      const centerX = dims.padding.left + dims.plotWidth / 2;
      const barX = centerX - barWidth / 2;

      // Check if mouse is horizontally within bar bounds (with generous touch margin)
      const inBarX = x >= barX - 10 && x <= barX + barWidth + 10;
      if (!inBarX) {
        if (this.hoverLifetimeSegment !== null) {
          this.hoverLifetimeSegment = null;
          this.hideTooltip();
          this.drawLifetimeChart();
        }
        return;
      }

      // Heights from bottom
      const intH = (totalInterest / maxY) * dims.plotHeight;
      const prinH = (regularPrincipal / maxY) * dims.plotHeight;
      const extraH = (totalExtra / maxY) * dims.plotHeight;

      const baseY = dims.padding.top + dims.plotHeight;
      const intTopY = baseY - intH;
      const prinTopY = intTopY - prinH;
      const extraTopY = prinTopY - extraH;

      let nextSeg: 'interest' | 'principal' | 'extra' | null = null;
      if (totalInterest > 0 && y >= intTopY && y <= baseY) {
        nextSeg = 'interest';
      } else if (regularPrincipal > 0 && y >= prinTopY && y <= intTopY) {
        nextSeg = 'principal';
      } else if (totalExtra > 0 && y >= extraTopY && y < prinTopY) {
        nextSeg = 'extra';
      } else if (y >= extraTopY - 15 && y <= baseY + 15) {
        // Near bar: default to whichever visible segment is closest
        if (y < prinTopY && totalExtra > 0) nextSeg = 'extra';
        else if (y < intTopY && regularPrincipal > 0) nextSeg = 'principal';
        else if (totalInterest > 0) nextSeg = 'interest';
        else if (regularPrincipal > 0) nextSeg = 'principal';
        else nextSeg = 'extra';
      } else {
        if (this.hoverLifetimeSegment !== null) {
          this.hoverLifetimeSegment = null;
          this.hideTooltip();
          this.drawLifetimeChart();
        }
        return;
      }

      if (nextSeg === this.hoverLifetimeSegment && !this.tooltipEl.hidden) {
        this.showTooltip(clientX, clientY, this.tooltipEl.innerHTML);
        return;
      }

      this.hoverLifetimeSegment = nextSeg;
      this.drawLifetimeChart();
      this.showTooltip(clientX, clientY, this.buildLifetimeTooltipHtml(a));
    };

    const clearLifetimeHover = () => {
      if (this.hoverLifetimeSegment !== null) {
        this.hoverLifetimeSegment = null;
        this.hideTooltip();
        this.drawLifetimeChart();
      }
    };

    this.listen(this.canvasLifetime, 'mousemove', (e) => {
      const me = e as MouseEvent;
      handleMove(me.clientX, me.clientY);
    });
    this.listen(this.canvasLifetime, 'click', (e) => {
      const me = e as MouseEvent;
      handleMove(me.clientX, me.clientY);
    });
    this.listen(this.canvasLifetime, 'mouseleave', clearLifetimeHover);

    this.listen(
      this.canvasLifetime,
      'touchmove',
      (e) => {
        const te = e as TouchEvent;
        if (this.isVerticalTouchScroll) return;
        clearTimeout(this.touchHideTimer);
        this.isTouchScrubbing = true;
        if (te.touches[0]) handleMove(te.touches[0].clientX, te.touches[0].clientY);
      },
      { passive: true }
    );
    this.listen(this.canvasLifetime, 'touchend', () => {
      clearTimeout(this.touchHideTimer);
      if (this.isTouchScrubbing) {
        this.touchHideTimer = setTimeout(clearLifetimeHover, 1500);
      }
    });
    this.listen(this.canvasLifetime, 'touchcancel', clearLifetimeHover, { passive: true });

    // Legend hover triggers
    const legendEl = document.getElementById('chart-legend-lifetime');
    legendEl?.querySelectorAll<HTMLElement>('.legend-item').forEach((item) => {
      this.listen(item, 'mouseenter', () => {
        const cat = item.dataset.cat as 'extra' | 'principal' | 'interest';
        if (cat && this.hoverLifetimeSegment !== cat) {
          this.hoverLifetimeSegment = cat;
          this.drawLifetimeChart();
        }
      });
      this.listen(item, 'mouseleave', () => {
        if (this.hoverLifetimeSegment !== null) {
          this.hoverLifetimeSegment = null;
          this.drawLifetimeChart();
        }
      });
    });
  }

  // =========================================================================
  // Canvas 2: Annual Cash Flow Interactivity
  // =========================================================================
  public buildCashFlowTooltipHtml(a: Analysis, idx: number): string {
    const yr = a.years[idx];
    if (!yr) return '';
    const c = a.inputs.country;
    const totalPaid = yr.interest + yr.principal + yr.extra;

    return `
      <div class="tip-header">${yr.endDate.getFullYear()} · Year ${yr.year}</div>
      ${yr.extra >= 0.005 ? `<div class="tip-row extra"><span><i class="swatch extra"></i>Extra:</span> <strong>${mtgFormatMoney(yr.extra, c, yr.extra < 0.5)}</strong></div>` : ''}
      <div class="tip-row principal"><span><i class="swatch chart-principal"></i>Principal:</span> <strong>${mtgFormatMoney(yr.principal, c)}</strong></div>
      <div class="tip-row interest"><span><i class="swatch chart-interest"></i>Interest:</span> <strong>${mtgFormatMoney(yr.interest, c)}</strong></div>
      <div class="tip-divider"></div>
      <div class="tip-row total"><span>Total Paid:</span> <strong>${mtgFormatMoney(totalPaid, c)}</strong></div>
      <div class="tip-row muted"><span>Balance left:</span> <strong>${mtgFormatMoney(yr.endBalance, c)}</strong></div>
    `;
  }

  private bindCashFlowInteractivity() {
    const handleMove = (clientX: number, clientY: number) => {
      if (
        !this.hasLoan ||
        !this.currentAnalysis ||
        aHasNoYears(this.currentAnalysis) ||
        this.slides[this.activeIndex]?.id !== 'cashflow'
      )
        return;
      const a = this.currentAnalysis;
      const years = a.years;
      const rect = this.canvasCashFlow.getBoundingClientRect();
      const x = clientX - rect.left;
      const dims = this.getDimensions(this.canvasCashFlow, 240);

      const relX = x - dims.padding.left;
      clearTimeout(this.touchHideTimer);
      if (relX < 0 || relX > dims.plotWidth || years.length === 0) {
        if (this.hoverCashFlowYearIdx !== null) {
          this.hoverCashFlowYearIdx = null;
          this.hideTooltip();
          this.drawCashFlowChart();
        }
        return;
      }

      const slotWidth = dims.plotWidth / years.length;
      const idx = Math.max(0, Math.min(years.length - 1, Math.floor(relX / slotWidth)));

      if (idx === this.hoverCashFlowYearIdx && !this.tooltipEl.hidden) {
        this.showTooltip(clientX, clientY, this.tooltipEl.innerHTML);
        return;
      }

      this.hoverCashFlowYearIdx = idx;
      this.drawCashFlowChart();

      const html = this.buildCashFlowTooltipHtml(a, idx);
      if (html) {
        this.showTooltip(clientX, clientY, html);
      }
    };

    const clearCashFlowHover = () => {
      if (this.hoverCashFlowYearIdx !== null) {
        this.hoverCashFlowYearIdx = null;
        this.hideTooltip();
        this.drawCashFlowChart();
      }
    };

    this.listen(this.canvasCashFlow, 'mousemove', (e) => {
      const me = e as MouseEvent;
      handleMove(me.clientX, me.clientY);
    });
    this.listen(this.canvasCashFlow, 'click', (e) => {
      const me = e as MouseEvent;
      handleMove(me.clientX, me.clientY);
    });
    this.listen(this.canvasCashFlow, 'mouseleave', clearCashFlowHover);

    this.listen(
      this.canvasCashFlow,
      'touchmove',
      (e) => {
        const te = e as TouchEvent;
        if (this.isVerticalTouchScroll) return;
        clearTimeout(this.touchHideTimer);
        this.isTouchScrubbing = true;
        if (te.touches[0]) handleMove(te.touches[0].clientX, te.touches[0].clientY);
      },
      { passive: true }
    );
    this.listen(this.canvasCashFlow, 'touchend', () => {
      clearTimeout(this.touchHideTimer);
      if (this.isTouchScrubbing) {
        this.touchHideTimer = setTimeout(clearCashFlowHover, 1500);
      }
    });
    this.listen(this.canvasCashFlow, 'touchcancel', clearCashFlowHover, { passive: true });

    // Cash Flow Legend hover triggers
    const legendEl = document.getElementById('chart-legend-cashflow');
    legendEl?.querySelectorAll<HTMLElement>('.legend-item').forEach((item) => {
      this.listen(item, 'mouseenter', () => {
        const cat = item.dataset.cat as 'extra' | 'principal' | 'interest';
        if (cat) {
          this.hoverCashFlowCategory = cat;
          this.drawCashFlowChart();
        }
      });
      this.listen(item, 'mouseleave', () => {
        this.hoverCashFlowCategory = null;
        this.drawCashFlowChart();
      });
    });
  }

  public destroy() {
    this.clearBalanceHighlight(false);
    if (this.flushRaf !== null) {
      cancelAnimationFrame(this.flushRaf);
      this.flushRaf = null;
    }
    this.resizeObserver?.disconnect();
    this.resizeObserver = null;
    for (const cleanup of this.domListenerCleanups) {
      cleanup();
    }
    this.domListenerCleanups.length = 0;
    if (this.onWindowScroll) {
      window.removeEventListener('scroll', this.onWindowScroll);
      this.onWindowScroll = null;
    }
    if (this.onDocumentOutsideTap) {
      document.removeEventListener('click', this.onDocumentOutsideTap);
      document.removeEventListener('touchstart', this.onDocumentOutsideTap);
      this.onDocumentOutsideTap = null;
    }
    if (this.darkSchemeMql && this.onColorSchemeChange) {
      removeMqlListener(this.darkSchemeMql, this.onColorSchemeChange);
      this.onColorSchemeChange = null;
      this.darkSchemeMql = null;
    }
    if (this.dprMql && this.onDprChange) {
      removeMqlListener(this.dprMql, this.onDprChange);
      this.onDprChange = null;
      this.dprMql = null;
    }
    this.tooltipEl.remove();
    clearTimeout(this.programmaticScrollTimer);
    clearTimeout(this.scrollDebounceTimer);
    clearTimeout(this.touchHideTimer);
    clearTimeout(this.expandTimer);
  }
}

const aHasNoYears = (a: Analysis) => !a.years || a.years.length === 0;

/** Linearly interpolates any schedule's balance curve at `years` elapsed. */
export const scheduleBalanceAtYears = (s: ScheduleResult, initialPrincipal: number, years: number): number => {
  const rows = s.rows;
  if (rows.length === 0) return 0;
  const periods = years * s.periodsPerYear;
  if (periods <= 0) return initialPrincipal;
  if (periods >= rows.length) return rows[rows.length - 1]!.balance;
  const lo = Math.floor(periods);
  const frac = periods - lo;
  const b0 = lo === 0 ? initialPrincipal : rows[lo - 1]!.balance;
  const b1 = rows[lo]!.balance;
  return b0 + (b1 - b0) * frac;
};

/** Linearly interpolates the plotted baseline balance curve at `years` elapsed. */
export const baselineBalanceAtYears = (a: Analysis, years: number): number =>
  scheduleBalanceAtYears(a.baseline, a.loanAmount, years);

/** Computes a smooth [0, 1] visibility envelope for the brief Balance chart spotlight highlight. */
export const computeHighlightEnvelope = (
  elapsedMs: number,
  durationMs: number,
  reducedMotion = false
): number => {
  if (durationMs <= 0 || elapsedMs < 0 || elapsedMs >= durationMs) return 0;
  if (reducedMotion) return 1;
  const fadeInMs = Math.min(180, durationMs * 0.15);
  const fadeOutMs = Math.min(550, durationMs * 0.25);
  if (elapsedMs < fadeInMs) {
    const t = elapsedMs / fadeInMs;
    return 1 - (1 - t) * (1 - t);
  }
  if (elapsedMs > durationMs - fadeOutMs) {
    const t = (elapsedMs - (durationMs - fadeOutMs)) / fadeOutMs;
    return Math.max(0, 1 - t * t);
  }
  return 1;
};

/** Formats the concise pill label displayed on the Balance chart during a spotlight highlight. */
export const buildBalanceHighlightLabel = (
  a: Analysis,
  period: number,
  milestone?: MtgMilestoneData | null,
  customLabel?: string
): string => {
  if (customLabel) return customLabel;
  if (!a.plan.rows.length) return '';
  const idx = Math.max(0, Math.min(a.plan.rows.length - 1, Math.round(period) - 1));
  const row = a.plan.rows[idx];
  if (!row) return '';
  const c = a.inputs.country;
  if (milestone) {
    const detail =
      milestone.key === 'free' || row.balance <= 0.005
        ? mtgFormatMonthYear(row.date, c)
        : mtgFormatCompactMoney(row.balance, c);
    return `${milestone.icon} ${milestone.title} · ${detail}`;
  }
  return `${mtgFormatMonthYear(row.date, c)} · ${mtgFormatCompactMoney(row.balance, c)}`;
};
