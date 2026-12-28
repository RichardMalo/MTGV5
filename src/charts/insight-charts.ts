/**
 * True Mortgage Math — Decision & motivation charts.
 *
 * Each chart is a self-contained definition (draw + hit-test + tooltip + caption + optional
 * click-to-apply) that `MortgageChartsManager` plugs into the carousel:
 *
 *  - kept       "Money Kept" race: cumulative interest, plan vs baseline, gap shaded
 *  - tipping    Interest vs principal per month, with the tipping-point date marked
 *  - extra      Extra-payment sensitivity curve (click a point to apply that amount)
 *  - strategies Strategy leaderboard (click a bar to adopt that strategy)
 *  - waiting    Cost of waiting: savings lost by starting 1, 2, 3, 5 years later
 */

import { Analysis, MortgageInputs } from '../core/types.js';
import { mtgFormatDuration, mtgFormatMoney, mtgFormatMonthYear } from '../core/format.js';
import {
  mtgAddMonthsClamped,
  cappedPrepaymentPerYear,
  collectOneTimeLumpSums,
  equivalentPreTaxRange,
  evaluateScheduledLumpSums,
  getAppliedLumpSums,
  mtgParseDate,
  sameActiveLumpSums
} from '../core/mortgage.js';
import { MTG_REGIONS } from '../core/regions.js';
import {
  CumulativeSeries,
  MtgDelayPoint,
  ExtraSweep,
  Strategy,
  StrategyInputs,
  TippingPoint,
  YearSplit,
  mtgCostOfWaiting,
  cumulativeAt,
  cumulativeInterest,
  extraPaymentSweep,
  mtgStrategyLeaderboard,
  tippingPoint
} from '../core/scenarios.js';
import {
  MtgChartDims,
  MtgChartPadding,
  MtgChartThemeColors,
  mtgDrawEmptyState,
  mtgDrawMoneyGrid,
  mtgDrawPill,
  drawYearAxis,
  mtgFont,
  mtgFormatCompactMoney,
  mtgGetNiceTicks
} from './chart-utils.js';

// ---------------------------------------------------------------------------
// Shared data + types
// ---------------------------------------------------------------------------

/** Example used by "cost of waiting" before the user has entered any strategy. */
export const MTG_EXAMPLE_EXTRA = 100;

export interface MtgInsightData {
  sweep: ExtraSweep | null;
  strategies: Strategy[];
  waiting: MtgDelayPoint[];
  /** True when `waiting` uses the +EXAMPLE_EXTRA/mo example instead of the user's plan. */
  waitingIsExample: boolean;
  planCum: CumulativeSeries;
  baseCum: CumulativeSeries;
  planTip: TippingPoint;
  baseTip: TippingPoint;
}

/** Lazily computes scenario series on first access and caches per render. */
export const mtgComputeInsights = (a: Analysis, entryStrategy?: StrategyInputs): MtgInsightData => {
  const hasActivePrepay =
    a.hasStrategy &&
    (a.inputs.frequency.startsWith('accelerated') ||
      a.inputs.extraMonthly > 0 ||
      a.inputs.annualLumpSum > 0 ||
      getAppliedLumpSums(a).length > 0 ||
      (MTG_REGIONS[a.inputs.country].supportsOffset && a.inputs.offsetBalance > 0) ||
      a.paymentIncrease > 0);
  const waitingIsExample = !hasActivePrepay;

  let sweepVal: ExtraSweep | null | undefined;
  let strategiesVal: Strategy[] | undefined;
  let waitingVal: MtgDelayPoint[] | undefined;
  let planCumVal: CumulativeSeries | undefined;
  let baseCumVal: CumulativeSeries | undefined;
  let planTipVal: TippingPoint | undefined;
  let baseTipVal: TippingPoint | undefined;

  return {
    get sweep() {
      if (sweepVal === undefined) sweepVal = extraPaymentSweep(a);
      return sweepVal;
    },
    get strategies() {
      if (strategiesVal === undefined) strategiesVal = mtgStrategyLeaderboard(a, entryStrategy);
      return strategiesVal;
    },
    get waiting() {
      if (waitingVal === undefined) {
        waitingVal = waitingIsExample
          ? mtgCostOfWaiting(a, undefined, {
              frequency: 'monthly',
              extraMonthly: MTG_EXAMPLE_EXTRA,
              extraMonthlyTiming: a.inputs.extraMonthlyTiming,
              annualLumpSum: 0,
              paymentIncrease: 0
            })
          : mtgCostOfWaiting(a);
      }
      return waitingVal;
    },
    waitingIsExample,
    get planCum() {
      if (planCumVal === undefined) planCumVal = cumulativeInterest(a.plan);
      return planCumVal;
    },
    get baseCum() {
      if (baseCumVal === undefined) baseCumVal = cumulativeInterest(a.baseline);
      return baseCumVal;
    },
    get planTip() {
      if (planTipVal === undefined) planTipVal = tippingPoint(a.plan, a.inputs.startDate);
      return planTipVal;
    },
    get baseTip() {
      if (baseTipVal === undefined) baseTipVal = tippingPoint(a.baseline, a.inputs.startDate);
      return baseTipVal;
    }
  };
};

export interface MtgApplyAction {
  patch: Partial<MortgageInputs>;
  message: string;
}

export interface MtgChartContext {
  ctx: CanvasRenderingContext2D;
  dims: MtgChartDims;
  a: Analysis;
  d: MtgInsightData;
  colors: MtgChartThemeColors;
  hover: number | null;
}

export interface MtgInsightChart {
  id: string;
  height: number;
  expandedHeight: number;
  padding: MtgChartPadding;
  draw(c: MtgChartContext): void;
  /** Maps a canvas-local point to a hover index (or null when outside). */
  hit(x: number, y: number, dims: MtgChartDims, a: Analysis, d: MtgInsightData): number | null;
  tooltip(i: number, a: Analysis, d: MtgInsightData): string;
  /** One-sentence takeaway shown under the chart (HTML). */
  caption(a: Analysis, d: MtgInsightData): string;
  /** Accessible plain-text summary for canvas aria-label. */
  ariaLabel?(a: Analysis, d: MtgInsightData): string;
  /** Whether clicking the chart changes the user's plan. */
  isClickable(a: Analysis, d: MtgInsightData): boolean;
  /** Number of discrete hoverable/selectable points for keyboard navigation. */
  itemCount?(a: Analysis, d: MtgInsightData): number;
  apply?(i: number, a: Analysis, d: MtgInsightData): MtgApplyAction | null;
}

const MTG_DEFAULT_PADDING: MtgChartPadding = { top: 20, right: 20, bottom: 38, left: 62 };

const money = (a: Analysis, x: number) => mtgFormatMoney(x, a.inputs.country);
const mtgCompact = (a: Analysis, x: number) => mtgFormatCompactMoney(x, a.inputs.country);
const mtgBold = (s: string) => `<strong>${s}</strong>`;

/** Calendar date at `years` of payments (1-based: first payment is at `startDate`). */
const dateAfter = (a: Analysis, years: number): Date =>
  mtgAddMonthsClamped(mtgParseDate(a.inputs.startDate), Math.max(0, Math.round(years * 12) - 1));
const monthYear = (a: Analysis, dt: Date | null) => mtgFormatMonthYear(dt, a.inputs.country);

const mtgLastOf = <T>(arr: T[]): T => arr[arr.length - 1]!;

const strokePath = (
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
    ctx.arc(x, y, Math.max(3, width * 1.4), 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
    return;
  }
  ctx.strokeStyle = color;
  ctx.lineWidth = width;
  ctx.lineJoin = 'round';
  ctx.setLineDash(dash);
  ctx.beginPath();
  pts.forEach(([x, y], i) => (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y)));
  ctx.stroke();
  ctx.restore();
};

const guideLine = (ctx: CanvasRenderingContext2D, x: number, dims: MtgChartDims, colors: MtgChartThemeColors) => {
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

const dot = (ctx: CanvasRenderingContext2D, x: number, y: number, color: string, ring: string, r = 5) => {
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

const mtgRelX = (x: number, dims: MtgChartDims): number | null => {
  const r = x - dims.padding.left;
  return r < -4 || r > dims.plotWidth + 4 ? null : Math.max(0, Math.min(dims.plotWidth, r));
};

const mtgTipCta = (text: string) => `<div class="tip-divider"></div><div class="tip-cta">${text}</div>`;

// ---------------------------------------------------------------------------
// 1. Money Kept race
// ---------------------------------------------------------------------------

const MTG_KEPT_SAMPLES = 120;

const keptGeom = (dims: MtgChartDims, a: Analysis, d: MtgInsightData) => {
  const maxYears = Math.max(mtgLastOf(d.baseCum.years), mtgLastOf(d.planCum.years), 1);
  const ticks = mtgGetNiceTicks(Math.max(a.baseline.totalInterest, a.plan.totalInterest, 1), 5);
  const maxY = mtgLastOf(ticks);
  return {
    maxYears,
    ticks,
    maxY,
    getX: (t: number) => dims.padding.left + (t / maxYears) * dims.plotWidth,
    getY: (v: number) => dims.padding.top + dims.plotHeight - (v / maxY) * dims.plotHeight,
    sampleT: (i: number) => (i / MTG_KEPT_SAMPLES) * maxYears
  };
};

const accentPillFg = (colors: MtgChartThemeColors): string =>
  colors.isDark ? (colors.level === 4 ? '#181c26' : '#090b10') : '#ffffff';

/** Linearly interpolates a cumulative interest series to match the plotted polyline segments. */
const cumulativeLerp = (s: CumulativeSeries, year: number): number => {
  if (s.years.length === 0) return 0;
  if (year <= s.years[0]!) return s.interest[0]!;
  const lastIdx = s.years.length - 1;
  if (year >= s.years[lastIdx]!) return s.interest[lastIdx]!;
  let lo = 0;
  let hi = lastIdx;
  while (lo + 1 < hi) {
    const mid = (lo + hi) >> 1;
    if (s.years[mid]! <= year) lo = mid;
    else hi = mid;
  }
  const t0 = s.years[lo]!;
  const t1 = s.years[hi]!;
  const span = t1 - t0;
  if (span <= 0) return s.interest[lo]!;
  return s.interest[lo]! + ((year - t0) / span) * (s.interest[hi]! - s.interest[lo]!);
};

export const mtgKeptChart: MtgInsightChart = {
  id: 'kept',
  height: 240,
  expandedHeight: 420,
  padding: MTG_DEFAULT_PADDING,

  draw({ ctx, dims, a, d, colors, hover }) {
    const g = keptGeom(dims, a, d);
    mtgDrawMoneyGrid(ctx, dims, colors, g.ticks, g.maxY, a.inputs.country);
    drawYearAxis(ctx, dims, colors, g.maxYears);

    const seriesPts = (s: CumulativeSeries, extendTo: number): Array<[number, number]> => {
      const pts = s.years.map((t, i) => [g.getX(t), g.getY(s.interest[i]!)] as [number, number]);
      if (mtgLastOf(s.years) < extendTo) pts.push([g.getX(extendTo), g.getY(mtgLastOf(s.interest))]);
      return pts;
    };

    if (a.hasStrategy) {
      // Shaded gap = interest you keep (linearly interpolated to align flush with stroked polylines)
      ctx.beginPath();
      for (let i = 0; i <= MTG_KEPT_SAMPLES; i++) {
        const t = g.sampleT(i);
        const x = g.getX(t);
        const y = g.getY(cumulativeLerp(d.baseCum, t));
        if (i === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      }
      for (let i = MTG_KEPT_SAMPLES; i >= 0; i--) {
        const t = g.sampleT(i);
        const baseVal = cumulativeLerp(d.baseCum, t);
        const planVal = cumulativeLerp(d.planCum, t);
        ctx.lineTo(g.getX(t), g.getY(Math.min(baseVal, planVal)));
      }
      ctx.closePath();
      ctx.fillStyle = colors.extraSoft;
      ctx.fill();

      strokePath(ctx, seriesPts(d.baseCum, g.maxYears), colors.baselineColor, 1.6, [5, 4]);
    }

    strokePath(ctx, seriesPts(d.planCum, g.maxYears), colors.interestColor, 2.6);

    if (a.hasStrategy) {
      const planYears = mtgLastOf(d.planCum.years);
      const baseYears = mtgLastOf(d.baseCum.years);
      const finishesEarly = planYears < baseYears - 1e-6;
      const payoffX = g.getX(planYears);
      if (finishesEarly) {
        // Debt-free marker
        guideLine(ctx, payoffX, dims, colors);
        mtgDrawPill(ctx, 'Debt-free', payoffX, dims.padding.top + 16, colors.accentColor, accentPillFg(colors), dims);
      }

      // Total kept label at the right edge
      if (a.interestSaved >= 1) {
        const yMid = (g.getY(a.baseline.totalInterest) + g.getY(a.plan.totalInterest)) / 2;
        const rightX = dims.padding.left + dims.plotWidth - 50;
        const pillY = finishesEarly && payoffX > rightX - 65 ? Math.max(dims.padding.top + 38, yMid + 9) : yMid + 9;
        mtgDrawPill(
          ctx,
          `+${mtgCompact(a, a.interestSaved)} kept`,
          rightX,
          pillY,
          colors.extraColor,
          accentPillFg(colors),
          dims
        );
      }
    }

    if (hover !== null) {
      const t = g.sampleT(hover);
      const x = g.getX(t);
      guideLine(ctx, x, dims, colors);
      if (a.hasStrategy) dot(ctx, x, g.getY(cumulativeLerp(d.baseCum, t)), colors.baselineColor, colors.cardBg, 4);
      dot(ctx, x, g.getY(cumulativeLerp(d.planCum, t)), colors.interestColor, colors.cardBg);
    }
  },

  hit(x, _y, dims) {
    const r = mtgRelX(x, dims);
    return r === null ? null : Math.round((r / dims.plotWidth) * MTG_KEPT_SAMPLES);
  },

  tooltip(i, a, d) {
    const maxYears = Math.max(mtgLastOf(d.baseCum.years), mtgLastOf(d.planCum.years), 1);
    const t = (i / MTG_KEPT_SAMPLES) * maxYears;
    const plan = cumulativeLerp(d.planCum, t);
    const base = cumulativeLerp(d.baseCum, t);
    const kept = Math.max(0, base - plan);
    return `
      <div class="tip-header">${monthYear(a, dateAfter(a, t))} <span class="tip-sub">· ${t.toFixed(1)} yrs in</span></div>
      <div class="tip-row interest"><span>Interest paid (your plan):</span> <strong>${money(a, plan)}</strong></div>
      ${a.hasStrategy ? `<div class="tip-row muted"><span>Without extras:</span> <strong>${money(a, base)}</strong></div>` : ''}
      ${kept >= 1 ? `<div class="tip-divider"></div><div class="tip-row good"><span>Kept so far:</span> <strong>${money(a, kept)}</strong></div>` : ''}
    `;
  },

  caption(a, d) {
    if (a.inputs.annualRate <= 0) {
      return `At ${mtgBold('0% interest')}, every payment goes straight to principal — there's no interest cost to cut.`;
    }
    if (!a.hasStrategy || a.interestSaved < 1) {
      return `You're on track to pay ${mtgBold(money(a, a.plan.totalInterest))} in interest. Add any extra payment and watch the green "money kept" gap open up.`;
    }
    const planYears = mtgLastOf(d.planCum.years);
    if (planYears <= 5) {
      const keptAtPayoff = Math.max(0, cumulativeAt(d.baseCum, planYears) - cumulativeAt(d.planCum, planYears));
      if (keptAtPayoff < 1) {
        return `By payoff (${mtgBold(monthYear(a, a.plan.payoffDate))}) you'll save ${mtgBold(
          money(a, a.interestSaved)
        )} in total vs. the original schedule.`;
      }
      return `By payoff (${mtgBold(monthYear(a, a.plan.payoffDate))}) you'll already be ${mtgBold(
        money(a, keptAtPayoff)
      )} ahead — saving ${mtgBold(money(a, a.interestSaved))} in total vs. the original schedule.`;
    }
    const keptEarly = Math.max(0, cumulativeAt(d.baseCum, 5) - cumulativeAt(d.planCum, 5));
    if (keptEarly < 1) {
      return `By payoff (${mtgBold(monthYear(a, a.plan.payoffDate))}) your strategy keeps ${mtgBold(
        money(a, a.interestSaved)
      )} in your pocket instead of going to the bank.`;
    }
    return `By ${mtgBold(monthYear(a, dateAfter(a, 5)))} you'll have kept ${mtgBold(money(a, keptEarly))} — and by payoff ${mtgBold(
      money(a, a.interestSaved)
    )} stays in your pocket instead of going to the bank.`;
  },

  isClickable: () => false,
  itemCount: () => MTG_KEPT_SAMPLES + 1
};

// ---------------------------------------------------------------------------
// 2. Interest vs principal tipping point
// ---------------------------------------------------------------------------

const valueAt = (series: YearSplit[], x: number, key: 'interest' | 'principal'): number => {
  if (series.length === 0) return 0;
  if (x <= series[0]!.x) return series[0]![key];
  for (let i = 1; i < series.length; i++) {
    const p = series[i - 1]!;
    const c = series[i]!;
    if (x <= c.x) return p[key] + ((x - p.x) / (c.x - p.x)) * (c[key] - p[key]);
  }
  return mtgLastOf(series)[key];
};

const tippingGeom = (dims: MtgChartDims, a: Analysis, d: MtgInsightData) => {
  const all = [...d.planTip.series, ...(a.hasStrategy ? d.baseTip.series : [])];
  const maxV = Math.max(1, ...all.map((s) => Math.max(s.interest, s.principal)));
  const ticks = mtgGetNiceTicks(maxV, 5);
  const maxY = mtgLastOf(ticks);
  const maxYears = Math.max(d.planTip.series.length, a.hasStrategy ? d.baseTip.series.length : 0, 1);
  return {
    ticks,
    maxY,
    maxYears,
    getX: (x: number) => dims.padding.left + (x / maxYears) * dims.plotWidth,
    getY: (v: number) => dims.padding.top + dims.plotHeight - (v / maxY) * dims.plotHeight
  };
};

export const mtgTippingChart: MtgInsightChart = {
  id: 'tipping',
  height: 240,
  expandedHeight: 420,
  padding: MTG_DEFAULT_PADDING,

  draw({ ctx, dims, a, d, colors, hover }) {
    const g = tippingGeom(dims, a, d);
    mtgDrawMoneyGrid(ctx, dims, colors, g.ticks, g.maxY, a.inputs.country);
    drawYearAxis(ctx, dims, colors, g.maxYears);

    const pts = (s: YearSplit[], key: 'interest' | 'principal'): Array<[number, number]> => {
      if (s.length === 1) {
        const y = g.getY(s[0]![key]);
        return [
          [g.getX(0), y],
          [g.getX(Math.min(1, g.maxYears)), y]
        ];
      }
      return s.map((p) => [g.getX(p.x), g.getY(p[key])] as [number, number]);
    };

    if (a.hasStrategy) {
      ctx.save();
      ctx.globalAlpha = 0.35;
      strokePath(ctx, pts(d.baseTip.series, 'interest'), colors.interestColor, 1.6, [5, 4]);
      strokePath(ctx, pts(d.baseTip.series, 'principal'), colors.principalColor, 1.6, [5, 4]);
      ctx.restore();
    }
    strokePath(ctx, pts(d.planTip.series, 'interest'), colors.interestColor, 2.6);
    strokePath(ctx, pts(d.planTip.series, 'principal'), colors.principalColor, 2.6);

    // Baseline tipping point (ghost)
    const bx =
      d.baseTip.visualCrossYears === 0 && (d.baseTip.crossYears ?? 0) > 0
        ? d.baseTip.crossYears
        : (d.baseTip.visualCrossYears ?? d.baseTip.crossYears);
    const px =
      d.planTip.visualCrossYears === 0 && (d.planTip.crossYears ?? 0) > 0
        ? d.planTip.crossYears
        : (d.planTip.visualCrossYears ?? d.planTip.crossYears);
    if (a.hasStrategy && bx !== null && (px === null || Math.abs(bx - px) > 0.25)) {
      const x = g.getX(bx);
      guideLine(ctx, x, dims, colors);
      mtgDrawPill(
        ctx,
        `Without extras · ${d.baseTip.crossDate?.getFullYear() ?? ''}`,
        x,
        dims.padding.top + 38,
        colors.ghostPillBg,
        colors.textColor,
        dims
      );
    }

    // Plan tipping point
    if (px !== null) {
      const x = g.getX(px);
      guideLine(ctx, x, dims, colors);
      if ((d.planTip.visualCrossYears ?? 0) > 0) {
        const yVal =
          (valueAt(d.planTip.series, px, 'interest') + valueAt(d.planTip.series, px, 'principal')) / 2;
        dot(ctx, x, g.getY(yVal), colors.extraColor, colors.cardBg, 6);
      }
      mtgDrawPill(
        ctx,
        d.planTip.crossYears === 0 ? 'Tipping point · from day 1' : `Tipping point · ${monthYear(a, d.planTip.crossDate)}`,
        x,
        dims.padding.top + 16,
        colors.extraColor,
        accentPillFg(colors),
        dims
      );
    }

    if (hover !== null) {
      const p = d.planTip.series[hover];
      const x = g.getX(p ? p.x : hover + 0.5);
      guideLine(ctx, x, dims, colors);
      if (p) {
        dot(ctx, x, g.getY(p.interest), colors.interestColor, colors.cardBg, 4);
        dot(ctx, x, g.getY(p.principal), colors.principalColor, colors.cardBg, 4);
      }
    }
  },

  hit(x, _y, dims, a, d) {
    const r = mtgRelX(x, dims);
    if (r === null) return null;
    const maxYears = Math.max(d.planTip.series.length, a.hasStrategy ? d.baseTip.series.length : 0, 1);
    return Math.max(0, Math.min(maxYears - 1, Math.floor((r / dims.plotWidth) * maxYears)));
  },

  tooltip(i, a, d) {
    const p = d.planTip.series[i];
    const base = d.baseTip.series[i];
    const share = (s: YearSplit) => Math.round((s.principal / Math.max(1, s.principal + s.interest)) * 100);
    const year =
      a.years[i]?.endDate.getFullYear() ??
      mtgAddMonthsClamped(mtgParseDate(a.inputs.startDate), (i + 1) * 12 - 1).getFullYear();
    if (!p) {
      return `
        <div class="tip-header">Year ${i + 1} <span class="tip-sub">· ${year}</span></div>
        <div class="tip-row good"><span>Your plan:</span> <strong>Paid off 🎉</strong></div>
        ${base ? `<div class="tip-row muted"><span>Without extras, interest/mo:</span> <strong>${money(a, base.interest)}</strong></div>` : ''}
      `;
    }
    return `
      <div class="tip-header">Year ${i + 1} <span class="tip-sub">· ${year} · avg per month</span></div>
      <div class="tip-row principal"><span><i class="swatch chart-principal"></i>To you (principal):</span> <strong>${money(a, p.principal)}</strong></div>
      <div class="tip-row interest"><span><i class="swatch chart-interest"></i>To the bank (interest):</span> <strong>${money(a, p.interest)}</strong></div>
      <div class="tip-divider"></div>
      <div class="tip-row good"><span>Share going to you:</span> <strong>${share(p)}%</strong></div>
      ${a.hasStrategy && base ? `<div class="tip-row muted"><span>Without extras:</span> <strong>${share(base)}%</strong></div>` : ''}
    `;
  },

  caption(a, d) {
    const p = d.planTip;
    const base = d.baseTip;
    if (p.crossYears === 0) {
      const row2 = a.plan.rows[1];
      if (row2 && row2.principal + row2.extra < row2.interest) {
        return `With your Year-1 lump sum, annualized principal paid exceeds bank interest from ${mtgBold('Year 1')} (individual regular payments flip later).`;
      }
      return `From your very first payment, more of your money goes to ${mtgBold('you')} (principal) than to the bank (interest).`;
    }
    if (p.crossYears === null) {
      return `Interest outweighs principal for the life of this loan. Extra payments are the fastest way to flip that.`;
    }
    const hasLump = a.inputs.annualLumpSum > 0 || getAppliedLumpSums(a).length > 0;
    const payPhrase = hasLump
      ? 'more of your annualized payments (including lump sums) go'
      : 'more of every payment goes';
    if (a.hasStrategy && base.crossYears !== null && base.crossYears - p.crossYears > 0.25) {
      return `From ${mtgBold(monthYear(a, p.crossDate))}, ${payPhrase} to ${mtgBold('you')} than the bank — ${mtgBold(
        mtgFormatDuration((base.crossYears - p.crossYears) * 12)
      )} sooner than without extras.`;
    }
    return `Until ${mtgBold(monthYear(a, p.crossDate))}, most of each payment goes to interest. Extra payments pull this tipping point closer.`;
  },

  isClickable: () => false,
  itemCount: (a, d) => Math.max(d.planTip.series.length, a.hasStrategy ? d.baseTip.series.length : 0, 1)
};

// ---------------------------------------------------------------------------
// 3. Extra-payment sensitivity curve (Prada Tri-Axis Coordinate Architecture)
// ---------------------------------------------------------------------------

/** Compact year duration matching the right Y-axis scale (e.g. "8m", "9y", "10.8y"). */
export const formatCompactYears = (monthsSaved: number): string => {
  if (!Number.isFinite(monthsSaved) || monthsSaved <= 0) return '0y';
  if (monthsSaved < 12) return `${Math.round(monthsSaved)}m`;
  const yrs = Math.round((monthsSaved / 12) * 10) / 10;
  return `${yrs % 1 === 0 ? yrs.toFixed(0) : yrs.toFixed(1)}y`;
};

const extraGeom = (dims: MtgChartDims, sweep: ExtraSweep) => {
  const maxSaved = Math.max(1, ...sweep.points.map((p) => p.interestSaved));
  const ticks = mtgGetNiceTicks(maxSaved, 5);
  const maxY = mtgLastOf(ticks);
  const maxYearsSaved = Math.max(1, Math.ceil(Math.max(...sweep.points.map((p) => p.monthsSaved)) / 12));
  const yearStep = maxYearsSaved <= 5 ? 1 : maxYearsSaved <= 10 ? 2 : 5;
  const maxYrs = Math.ceil(maxYearsSaved / yearStep) * yearStep;
  return {
    ticks,
    maxY,
    maxYrs,
    yearStep,
    getX: (e: number) => dims.padding.left + (e / sweep.maxExtra) * dims.plotWidth,
    getY: (v: number) => dims.padding.top + dims.plotHeight - (v / maxY) * dims.plotHeight,
    getYm: (m: number) => dims.padding.top + dims.plotHeight - (m / 12 / maxYrs) * dims.plotHeight
  };
};

export interface ExtraTriAxisGeometry {
  x: number;
  yInterest: number;
  yYears: number;
  topY: number;
  botY: number;
  pairGap: number;
  leftEdge: number;
  rightEdge: number;
  floor: number;
  isAtOrigin: boolean;
  concentric: boolean;
  showPrimaryDot: boolean;
  showSecondaryDot: boolean;
  showLeftProjection: boolean;
  showRightProjection: boolean;
  showBridge: boolean;
  showDownPlumb: boolean;
}

/** Pure coordinate layout for the 3-way axis markers and architectural projection hairlines. */
export const computeExtraTriAxisGeometry = (
  dims: MtgChartDims,
  sweep: ExtraSweep,
  point = sweep.current
): ExtraTriAxisGeometry => {
  const g = extraGeom(dims, sweep);
  const leftEdge = dims.padding.left;
  const rightEdge = dims.padding.left + dims.plotWidth;
  const floor = dims.padding.top + dims.plotHeight;
  const clampedExtra = Math.max(0, Math.min(point.extraMonthly, sweep.maxExtra));
  const x = g.getX(clampedExtra);
  const yInterest = g.getY(point.interestSaved);
  const yYears = g.getYm(point.monthsSaved);
  const pairGap = Math.abs(yInterest - yYears);
  const hasInterest = point.interestSaved > 0;
  const hasYears = point.monthsSaved > 0;
  const isAtOrigin = !hasInterest && !hasYears && x - leftEdge < 2;
  const concentric = !isAtOrigin && hasInterest && hasYears && pairGap < 5;

  // Anchor top/bottom bounds only on active curves so single-axis states (e.g. 0% interest)
  // still project their downward plumb line cleanly to the X-axis baseline.
  const topY =
    hasInterest && hasYears
      ? Math.min(yInterest, yYears)
      : hasInterest
        ? yInterest
        : hasYears
          ? yYears
          : floor;
  const botY =
    hasInterest && hasYears
      ? Math.max(yInterest, yYears)
      : hasInterest
        ? yInterest
        : hasYears
          ? yYears
          : floor;

  return {
    x,
    yInterest,
    yYears,
    topY,
    botY,
    pairGap,
    leftEdge,
    rightEdge,
    floor,
    isAtOrigin,
    concentric,
    showPrimaryDot: !isAtOrigin && !concentric && hasInterest,
    showSecondaryDot: !isAtOrigin && !concentric && hasYears,
    showLeftProjection: hasInterest && x - leftEdge > 14,
    showRightProjection: hasYears && rightEdge - x > 14,
    showBridge: !isAtOrigin && hasInterest && hasYears && pairGap > 13,
    showDownPlumb: !isAtOrigin && floor - botY > 10
  };
};

interface RectBox {
  left: number;
  right: number;
  top: number;
  bottom: number;
}

const rectsOverlap = (a: RectBox, b: RectBox, pad = 3): boolean =>
  !(a.right + pad < b.left || a.left - pad > b.right || a.bottom + pad < b.top || a.top - pad > b.bottom);

const curveYAtX = (pts: Array<[number, number]>, targetX: number): number | null => {
  if (pts.length === 0) return null;
  if (targetX <= pts[0]![0]) return pts[0]![1];
  for (let i = 1; i < pts.length; i++) {
    const [x0, y0] = pts[i - 1]!;
    const [x1, y1] = pts[i]!;
    if (targetX <= x1) {
      const span = x1 - x0;
      return span > 0 ? y0 + ((targetX - x0) / span) * (y1 - y0) : y0;
    }
  }
  return mtgLastOf(pts)[1];
};

const drawPrimaryJewel = (
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  color: string,
  colors: MtgChartThemeColors,
  r = 5.2,
  boost = false
) => {
  ctx.save();
  ctx.fillStyle = color;
  ctx.globalAlpha = (colors.isDark ? 0.18 : 0.14) * (boost ? 1.45 : 1);
  ctx.beginPath();
  ctx.arc(x, y, r + (boost ? 5.5 : 4.2), 0, Math.PI * 2);
  ctx.fill();

  ctx.globalAlpha = 1;
  ctx.fillStyle = color;
  ctx.beginPath();
  ctx.arc(x, y, r, 0, Math.PI * 2);
  ctx.fill();
  ctx.strokeStyle = colors.cardBg;
  ctx.lineWidth = 2;
  ctx.stroke();
  ctx.restore();
};

/** Ringed chronograph jewel for the secondary Years-saved dashed curve. */
const drawSecondaryRingJewel = (
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  color: string,
  colors: MtgChartThemeColors,
  r = 4.5,
  boost = false
) => {
  ctx.save();
  // Luminous aura
  ctx.fillStyle = color;
  ctx.globalAlpha = (colors.isDark ? 0.17 : 0.13) * (boost ? 1.45 : 1);
  ctx.beginPath();
  ctx.arc(x, y, r + (boost ? 5 : 3.8), 0, Math.PI * 2);
  ctx.fill();

  // Clean cardBg moat so the dashed line breaks gracefully around the ring
  ctx.globalAlpha = 1;
  ctx.fillStyle = colors.cardBg;
  ctx.beginPath();
  ctx.arc(x, y, r + 1.4, 0, Math.PI * 2);
  ctx.fill();

  // Precision sapphire ring
  ctx.strokeStyle = color;
  ctx.lineWidth = 1.9;
  ctx.beginPath();
  ctx.arc(x, y, r, 0, Math.PI * 2);
  ctx.stroke();

  // Horological center pinpoint
  ctx.fillStyle = color;
  ctx.beginPath();
  ctx.arc(x, y, 1.5, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();
};

/** Concentric emerald-in-sapphire jewel used when both curves coincide vertically. */
const drawConcentricJewel = (
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  colors: MtgChartThemeColors,
  boost = false
) => {
  ctx.save();
  ctx.fillStyle = colors.accentColor;
  ctx.globalAlpha = (colors.isDark ? 0.18 : 0.14) * (boost ? 1.4 : 1);
  ctx.beginPath();
  ctx.arc(x, y, boost ? 11.5 : 10, 0, Math.PI * 2);
  ctx.fill();

  ctx.globalAlpha = 1;
  ctx.fillStyle = colors.cardBg;
  ctx.beginPath();
  ctx.arc(x, y, 7.2, 0, Math.PI * 2);
  ctx.fill();

  ctx.strokeStyle = colors.accentColor;
  ctx.lineWidth = 1.9;
  ctx.beginPath();
  ctx.arc(x, y, 6.2, 0, Math.PI * 2);
  ctx.stroke();

  ctx.fillStyle = colors.extraColor;
  ctx.beginPath();
  ctx.arc(x, y, 3.4, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();
};

const drawAxisTerminusPip = (
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  color: string,
  colors: MtgChartThemeColors,
  alpha = 1
) => {
  ctx.save();
  ctx.globalAlpha = alpha;
  ctx.fillStyle = color;
  ctx.beginPath();
  ctx.arc(x, y, 2.4, 0, Math.PI * 2);
  ctx.fill();
  ctx.strokeStyle = colors.cardBg;
  ctx.lineWidth = 1.1;
  ctx.stroke();
  ctx.restore();
};

/** Refined monochrome Prada plaque for the user's current position above the twin jewels. */
const drawYouPlaque = (
  ctx: CanvasRenderingContext2D,
  prefix: string,
  value: string,
  cx: number,
  anchorY: number,
  dims: MtgChartDims,
  colors: MtgChartThemeColors
): RectBox => {
  ctx.save();
  ctx.font = mtgFont(10.5, 500);
  const prefixW = ctx.measureText(prefix).width;
  ctx.font = mtgFont(11, 600);
  const valueW = ctx.measureText(value).width;

  const padX = 11;
  const w = Math.ceil(prefixW + valueW + padX * 2);
  const h = 22;
  const left = Math.max(dims.padding.left, Math.min(cx - w / 2, dims.padding.left + dims.plotWidth - w));
  const top = Math.max(2, anchorY - 12 - h);
  const bottom = top + h;

  // Delicate architectural stem connecting plaque cleanly to the upper jewel
  const stemX = Math.round(cx) + 0.5;
  if (cx >= left + 10 && cx <= left + w - 10 && anchorY - 8.5 > bottom + 1) {
    ctx.strokeStyle = colors.isDark ? 'rgba(226, 232, 240, 0.34)' : 'rgba(15, 23, 42, 0.28)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(stemX, bottom);
    ctx.lineTo(stemX, anchorY - 8.5);
    ctx.stroke();
  }

  // Elevated monochrome capsule
  ctx.shadowColor = colors.isDark ? 'rgba(0, 0, 0, 0.45)' : 'rgba(15, 23, 42, 0.14)';
  ctx.shadowBlur = 8;
  ctx.shadowOffsetY = 2;
  ctx.fillStyle = colors.isDark ? (colors.level === 4 ? '#232836' : '#181e2c') : '#111827';
  ctx.beginPath();
  ctx.roundRect(left, top, w, h, h / 2);
  ctx.fill();

  ctx.shadowColor = 'transparent';
  ctx.shadowBlur = 0;
  ctx.shadowOffsetY = 0;
  ctx.strokeStyle = colors.isDark ? 'rgba(241, 245, 249, 0.24)' : 'rgba(15, 23, 42, 0.18)';
  ctx.lineWidth = 1;
  ctx.stroke();

  // Two-tone typography: muted "You · " + crisp luminous amount
  const textY = top + 14.5;
  ctx.textAlign = 'left';
  ctx.font = mtgFont(10.5, 500);
  ctx.fillStyle = '#94a3b8';
  ctx.fillText(prefix, left + padX, textY);

  ctx.font = mtgFont(11, 600);
  ctx.fillStyle = '#f8fafc';
  ctx.fillText(value, left + padX + prefixW, textY);
  ctx.restore();

  return { left, right: left + w, top, bottom };
};

/** Draws an inline micro-readout along a horizontal projection line only if collision-free. */
const drawProjectionMicroLabel = (
  ctx: CanvasRenderingContext2D,
  text: string,
  side: 'left' | 'right',
  lineY: number,
  geo: ExtraTriAxisGeometry,
  dims: MtgChartDims,
  color: string,
  alpha: number,
  curves: Array<Array<[number, number]>>,
  obstacles: RectBox[]
) => {
  ctx.save();
  ctx.font = mtgFont(10, 600);
  const tw = ctx.measureText(text).width;
  const margin = 7;

  // Require generous horizontal space between the axis edge and the central jewel
  if (side === 'left' && geo.x - geo.leftEdge < tw + margin + 18) {
    ctx.restore();
    return;
  }
  if (side === 'right' && geo.rightEdge - geo.x < tw + margin + 18) {
    ctx.restore();
    return;
  }

  const x0 = side === 'left' ? geo.leftEdge + margin : geo.rightEdge - margin - tw;
  const x1 = x0 + tw;
  const sampleXs = [x0, (x0 + x1) / 2, x1];

  const isClear = (box: RectBox): boolean => {
    if (box.top < dims.padding.top + 1 || box.bottom > geo.floor - 1) return false;
    for (const obs of obstacles) {
      if (rectsOverlap(box, obs, 4)) return false;
    }
    for (const curve of curves) {
      for (const sx of sampleXs) {
        const cy = curveYAtX(curve, sx);
        if (cy !== null && cy >= box.top - 4 && cy <= box.bottom + 4) return false;
      }
    }
    return true;
  };

  // Prefer cleanly perched above the projection hairline; fall back cleanly below
  const above: RectBox = { left: x0, right: x1, top: lineY - 15, bottom: lineY - 3 };
  const below: RectBox = { left: x0, right: x1, top: lineY + 3, bottom: lineY + 15 };

  let baselineY: number | null = null;
  if (isClear(above)) baselineY = lineY - 5;
  else if (isClear(below)) baselineY = lineY + 12;

  if (baselineY !== null) {
    ctx.globalAlpha = alpha;
    ctx.fillStyle = color;
    ctx.textAlign = side === 'left' ? 'left' : 'right';
    ctx.fillText(text, side === 'left' ? x0 : x1, baselineY);
  }
  ctx.restore();
};

export const mtgExtraChart: MtgInsightChart = {
  id: 'extra',
  height: 240,
  expandedHeight: 420,
  padding: { top: 34, right: 44, bottom: 38, left: 64 },

  draw({ ctx, dims, a, d, colors, hover }) {
    const sweep = d.sweep;
    if (!sweep) {
      mtgDrawEmptyState(ctx, dims, 'No loan to analyze.', colors);
      return;
    }
    const g = extraGeom(dims, sweep);
    const leftEdge = dims.padding.left;
    const rightEdge = dims.padding.left + dims.plotWidth;
    const floor = dims.padding.top + dims.plotHeight;

    mtgDrawMoneyGrid(ctx, dims, colors, g.ticks, g.maxY, a.inputs.country);

    // Whisper-quiet solid baseline grounding the 3-way coordinate frame
    ctx.save();
    ctx.strokeStyle = colors.isDark ? 'rgba(255, 255, 255, 0.11)' : 'rgba(15, 23, 42, 0.16)';
    ctx.lineWidth = 1;
    const baselineY = Math.round(floor) + 0.5;
    ctx.beginPath();
    ctx.moveTo(leftEdge, baselineY);
    ctx.lineTo(rightEdge, baselineY);
    ctx.stroke();
    ctx.restore();

    // Right axis: years saved
    ctx.save();
    ctx.font = mtgFont(11);
    ctx.textAlign = 'left';
    ctx.fillStyle = colors.accentColor;
    for (let yv = 0; yv <= g.maxYrs; yv += g.yearStep) {
      ctx.fillText(`${yv}y`, rightEdge + 8, g.getYm(yv * 12) + 4);
    }
    ctx.restore();

    // X axis labels
    ctx.save();
    ctx.font = mtgFont(11);
    ctx.textAlign = 'center';
    ctx.fillStyle = colors.mutedColor;
    const labelEvery = dims.plotWidth < 260 ? 5 : 4;
    sweep.points.forEach((p, i) => {
      if (i % labelEvery === 0) {
        ctx.fillText(
          i === 0 ? mtgCompact(a, 0) : `+${mtgCompact(a, p.extraMonthly)}`,
          g.getX(p.extraMonthly),
          floor + 20
        );
      }
    });
    ctx.restore();

    // Penalty-free prepayment limit zone(s): shade only contiguous intervals where sweep points actually exceed the cap
    const obstacles: RectBox[] = [];
    const overCapBands: Array<[number, number]> = [];
    {
      const ptsArr = sweep.points;
      let runStart = -1;
      for (let idx = 0; idx < ptsArr.length; idx++) {
        if (ptsArr[idx]!.overCap) {
          if (runStart < 0) runStart = idx;
        } else if (runStart >= 0) {
          const prevEx = runStart > 0 ? ptsArr[runStart - 1]!.extraMonthly : ptsArr[0]!.extraMonthly;
          const startEx =
            runStart > 0 &&
            sweep.capExtraMonthly !== null &&
            sweep.capExtraMonthly > prevEx &&
            sweep.capExtraMonthly <= ptsArr[runStart]!.extraMonthly
              ? sweep.capExtraMonthly
              : ptsArr[runStart]!.extraMonthly;
          const endEx = (ptsArr[idx - 1]!.extraMonthly + ptsArr[idx]!.extraMonthly) / 2;
          overCapBands.push([startEx, endEx]);
          runStart = -1;
        }
      }
      if (runStart >= 0) {
        const prevEx = runStart > 0 ? ptsArr[runStart - 1]!.extraMonthly : ptsArr[0]!.extraMonthly;
        const startEx =
          runStart > 0 &&
          sweep.capExtraMonthly !== null &&
          sweep.capExtraMonthly > prevEx &&
          sweep.capExtraMonthly <= ptsArr[runStart]!.extraMonthly
            ? sweep.capExtraMonthly
            : ptsArr[runStart]!.extraMonthly;
        overCapBands.push([startEx, sweep.maxExtra]);
      }
    }
    if (overCapBands.length > 0) {
      ctx.save();
      for (const [bStart, bEnd] of overCapBands) {
        const x0 = g.getX(bStart);
        const x1 = g.getX(bEnd);
        ctx.fillStyle = colors.warnSoft;
        ctx.fillRect(x0, dims.padding.top, Math.max(0, x1 - x0), dims.plotHeight);
        ctx.strokeStyle = colors.warnColor;
        ctx.globalAlpha = 0.6;
        ctx.setLineDash([2, 3]);
        const boundaryX = bStart > 0 ? x0 : x1;
        ctx.beginPath();
        ctx.moveTo(boundaryX, dims.padding.top);
        ctx.lineTo(boundaryX, floor);
        ctx.stroke();
        ctx.globalAlpha = 1;
      }
      const primaryBand = overCapBands[overCapBands.length - 1]!;
      const capX = g.getX(primaryBand[0]);
      ctx.fillStyle = colors.warnColor;
      ctx.font = mtgFont(10, 600);
      const label = 'Over typical prepay limit';
      const w = ctx.measureText(label).width;
      const fitsRight = capX + 6 + w < rightEdge;
      const fitsLeft = capX - 6 - w >= leftEdge + 4;
      let obsLeft: number;
      if (fitsRight) {
        ctx.textAlign = 'left';
        obsLeft = capX + 6;
        ctx.fillText(label, obsLeft, floor - 8);
      } else if (fitsLeft) {
        ctx.textAlign = 'right';
        obsLeft = capX - 6 - w;
        ctx.fillText(label, capX - 6, floor - 8);
      } else {
        ctx.textAlign = 'left';
        obsLeft = leftEdge + 4;
        ctx.fillText(label, obsLeft, floor - 8, Math.max(40, dims.plotWidth - 8));
      }
      ctx.restore();
      obstacles.push({
        left: obsLeft,
        right: Math.min(rightEdge, obsLeft + w),
        top: floor - 19,
        bottom: floor - 5
      });
    }

    // Interest saved (silk vertical gradient area + crisp emerald curve)
    const pts = sweep.points.map((p) => [g.getX(p.extraMonthly), g.getY(p.interestSaved)] as [number, number]);
    const yearPts = sweep.points.map((p) => [g.getX(p.extraMonthly), g.getYm(p.monthsSaved)] as [number, number]);
    ctx.save();
    ctx.beginPath();
    ctx.moveTo(pts[0]![0], floor);
    pts.forEach(([x, y]) => ctx.lineTo(x, y));
    ctx.lineTo(mtgLastOf(pts)[0], floor);
    ctx.closePath();
    const areaGrad = ctx.createLinearGradient(0, dims.padding.top, 0, floor);
    if (colors.isDark) {
      areaGrad.addColorStop(0, 'rgba(52, 211, 153, 0.22)');
      areaGrad.addColorStop(0.65, 'rgba(52, 211, 153, 0.06)');
      areaGrad.addColorStop(1, 'rgba(52, 211, 153, 0.01)');
    } else {
      areaGrad.addColorStop(0, 'rgba(4, 108, 78, 0.17)');
      areaGrad.addColorStop(0.65, 'rgba(4, 108, 78, 0.05)');
      areaGrad.addColorStop(1, 'rgba(4, 108, 78, 0.008)');
    }
    ctx.fillStyle = areaGrad;
    ctx.fill();
    ctx.restore();
    strokePath(ctx, pts, colors.extraColor, 2.4);

    // Years saved (secondary dashed sapphire curve)
    strokePath(ctx, yearPts, colors.accentColor, 1.8, [5, 4]);

    // Prada Tri-Axis "You" Coordinate Geometry
    const cur = sweep.current;
    const hoverPt = hover !== null ? sweep.points[hover] ?? null : null;
    const isHoveringOther = hoverPt !== null && Math.abs(hoverPt.extraMonthly - cur.extraMonthly) >= 0.05;
    const isHoveringCurrent = hoverPt !== null && !isHoveringOther;

    const geo = computeExtraTriAxisGeometry(dims, sweep, cur);
    const guideScale = isHoveringOther ? 0.3 : 1;
    const snapX = Math.round(geo.x) + 0.5;
    const snapYInt = Math.round(geo.yInterest) + 0.5;
    const snapYYrs = Math.round(geo.yYears) + 0.5;

    // 1. Left horizontal projection hairline -> toward Interest Saved ($) axis
    if (geo.showLeftProjection) {
      ctx.save();
      ctx.strokeStyle = colors.extraColor;
      ctx.globalAlpha = (colors.isDark ? 0.54 : 0.48) * guideScale;
      ctx.lineWidth = 1;
      ctx.setLineDash([3, 3]);
      ctx.beginPath();
      ctx.moveTo(geo.x - 8, snapYInt);
      ctx.lineTo(leftEdge, snapYInt);
      ctx.stroke();
      ctx.restore();

      drawAxisTerminusPip(ctx, leftEdge, snapYInt, colors.extraColor, colors, 0.92 * guideScale);
    }

    // 2. Right horizontal projection hairline -> toward Years Saved (y) axis
    if (geo.showRightProjection) {
      ctx.save();
      ctx.strokeStyle = colors.accentColor;
      ctx.globalAlpha = (colors.isDark ? 0.56 : 0.50) * guideScale;
      ctx.lineWidth = 1;
      ctx.setLineDash([3, 3]);
      ctx.beginPath();
      ctx.moveTo(geo.x + 7.5, snapYYrs);
      ctx.lineTo(rightEdge, snapYYrs);
      ctx.stroke();
      ctx.restore();

      drawAxisTerminusPip(ctx, rightEdge, snapYYrs, colors.accentColor, colors, 0.92 * guideScale);
    }

    // 3. Vertical architectural bridge linking the twin jewels + downward plumb to X-axis
    if (geo.showBridge) {
      ctx.save();
      ctx.strokeStyle = colors.isDark ? 'rgba(226, 232, 240, 0.44)' : 'rgba(15, 23, 42, 0.30)';
      ctx.globalAlpha = guideScale;
      ctx.lineWidth = 1.1;
      ctx.beginPath();
      ctx.moveTo(snapX, geo.topY + 6.5);
      ctx.lineTo(snapX, geo.botY - 6.5);
      ctx.stroke();
      ctx.restore();
    }

    if (geo.showDownPlumb) {
      ctx.save();
      ctx.strokeStyle = colors.isDark ? 'rgba(226, 232, 240, 0.34)' : 'rgba(15, 23, 42, 0.24)';
      ctx.globalAlpha = guideScale;
      ctx.lineWidth = 1;
      ctx.setLineDash([2.5, 3]);
      ctx.beginPath();
      ctx.moveTo(snapX, geo.botY + 7);
      ctx.lineTo(snapX, floor);
      ctx.stroke();
      ctx.setLineDash([]);

      // Precision vernier tick anchoring the plumb line on the X-axis baseline
      ctx.strokeStyle = colors.isDark ? 'rgba(241, 245, 249, 0.68)' : 'rgba(15, 23, 42, 0.56)';
      ctx.lineWidth = 1.4;
      ctx.beginPath();
      ctx.moveTo(snapX, floor - 2.5);
      ctx.lineTo(snapX, floor + 3.5);
      ctx.stroke();
      ctx.restore();
    }

    // 4. Hover projection hairlines (drawn beneath the elevated "You" plaque so lines never strike through text)
    const hGeo = isHoveringOther && hoverPt ? computeExtraTriAxisGeometry(dims, sweep, hoverPt) : null;
    if (hGeo) {
      const hSnapX = Math.round(hGeo.x) + 0.5;
      const hSnapYInt = Math.round(hGeo.yInterest) + 0.5;
      const hSnapYYrs = Math.round(hGeo.yYears) + 0.5;

      guideLine(ctx, hSnapX, dims, colors);

      if (hGeo.showLeftProjection) {
        ctx.save();
        ctx.strokeStyle = colors.extraColor;
        ctx.globalAlpha = colors.isDark ? 0.48 : 0.44;
        ctx.lineWidth = 1;
        ctx.setLineDash([3, 3]);
        ctx.beginPath();
        ctx.moveTo(hGeo.x - 7, hSnapYInt);
        ctx.lineTo(leftEdge, hSnapYInt);
        ctx.stroke();
        ctx.restore();
        drawAxisTerminusPip(ctx, leftEdge, hSnapYInt, colors.extraColor, colors, 0.85);
      }

      if (hGeo.showRightProjection) {
        ctx.save();
        ctx.strokeStyle = colors.accentColor;
        ctx.globalAlpha = colors.isDark ? 0.5 : 0.46;
        ctx.lineWidth = 1;
        ctx.setLineDash([3, 3]);
        ctx.beginPath();
        ctx.moveTo(hGeo.x + 6.5, hSnapYYrs);
        ctx.lineTo(rightEdge, hSnapYYrs);
        ctx.stroke();
        ctx.restore();
        drawAxisTerminusPip(ctx, rightEdge, hSnapYYrs, colors.accentColor, colors, 0.85);
      }
    }

    // 5. Elevated Prada monochrome "You" plaque (anchored above whichever active curve is highest)
    const plaqueRect = drawYouPlaque(
      ctx,
      'You · ',
      cur.extraMonthly > 0 ? `+${money(a, cur.extraMonthly)}/mo` : 'no extra yet',
      geo.x,
      geo.topY,
      dims,
      colors
    );

    // 6. Collision-free inline axis micro-readouts (omitted when redundant with an exact matching axis tick)
    const allObstacles = [...obstacles, plaqueRect];
    if (!isHoveringOther) {
      if (geo.showLeftProjection) {
        const leftText = mtgCompact(a, cur.interestSaved);
        const matchesLeftTick = g.ticks.some(
          (t) => Math.abs(g.getY(t) - geo.yInterest) < 4 && mtgCompact(a, t) === leftText
        );
        if (!matchesLeftTick) {
          drawProjectionMicroLabel(
            ctx,
            leftText,
            'left',
            snapYInt,
            geo,
            dims,
            colors.extraColor,
            colors.isDark ? 0.9 : 0.92,
            [pts, yearPts],
            allObstacles
          );
        }
      }
      if (geo.showRightProjection) {
        const rightText = formatCompactYears(cur.monthsSaved);
        let matchesRightTick = false;
        for (let yv = 0; yv <= g.maxYrs; yv += g.yearStep) {
          if (Math.abs(g.getYm(yv * 12) - geo.yYears) < 4 && `${yv}y` === rightText) {
            matchesRightTick = true;
            break;
          }
        }
        if (!matchesRightTick) {
          drawProjectionMicroLabel(
            ctx,
            rightText,
            'right',
            snapYYrs,
            geo,
            dims,
            colors.accentColor,
            colors.isDark ? 0.9 : 0.92,
            [pts, yearPts],
            allObstacles
          );
        }
      }
    }

    // 7. Twin Jewel Markers (Primary Emerald on Interest Saved + Secondary Ringed Sapphire on Years Saved)
    if (geo.isAtOrigin) {
      drawPrimaryJewel(ctx, geo.x, floor, colors.accentColor, colors, 4.8, isHoveringCurrent);
    } else if (geo.concentric) {
      drawConcentricJewel(ctx, geo.x, (geo.yInterest + geo.yYears) / 2, colors, isHoveringCurrent);
    } else {
      if (geo.showSecondaryDot) {
        drawSecondaryRingJewel(ctx, geo.x, geo.yYears, colors.accentColor, colors, 4.5, isHoveringCurrent);
      }
      if (geo.showPrimaryDot) {
        drawPrimaryJewel(ctx, geo.x, geo.yInterest, colors.extraColor, colors, 5.2, isHoveringCurrent);
      }
    }

    // 8. Interactive Hover Jewels
    if (hGeo) {
      if (hGeo.concentric) {
        drawConcentricJewel(ctx, hGeo.x, (hGeo.yInterest + hGeo.yYears) / 2, colors, false);
      } else {
        if (hGeo.showSecondaryDot) {
          drawSecondaryRingJewel(ctx, hGeo.x, hGeo.yYears, colors.accentColor, colors, 4.1, false);
        }
        if (hGeo.showPrimaryDot || hGeo.isAtOrigin) {
          drawPrimaryJewel(ctx, hGeo.x, hGeo.yInterest, colors.extraColor, colors, 4.8, false);
        }
      }
    }
  },

  hit(x, _y, dims, _a, d) {
    if (!d.sweep) return null;
    const r = mtgRelX(x, dims);
    if (r === null) return null;
    const steps = d.sweep.points.length - 1;
    return Math.max(0, Math.min(steps, Math.round((r / dims.plotWidth) * steps)));
  },

  tooltip(i, a, d) {
    const p = d.sweep?.points[i];
    if (!p) return '';
    const regionCap = MTG_REGIONS[a.inputs.country].prepaymentCap;
    const isCurrentExtra = Math.abs(p.extraMonthly - a.inputs.extraMonthly) < 0.05;
    const peakScheduledLump =
      regionCap !== undefined
        ? evaluateScheduledLumpSums(
            a.inputs.startDate,
            collectOneTimeLumpSums(a.inputs),
            a.inputs.frequency,
            a.inputs.amortizationYears,
            p.numPayments,
            isCurrentExtra ? a.plan.rows : undefined,
            isCurrentExtra ? a.plan.basePayment : undefined
          ).peakYearAmount
        : 0;
    const overCap =
      regionCap !== undefined &&
      cappedPrepaymentPerYear(
        a.inputs.country,
        p.extraMonthly,
        a.inputs.annualLumpSum,
        a.paymentIncrease,
        a.plan.periodsPerYear
      ) +
        peakScheduledLump >
        a.loanAmount * regionCap + 0.5;
    return `
      <div class="tip-header">${p.extraMonthly > 0 ? `+${money(a, p.extraMonthly)} / month extra` : 'No extra payment'}</div>
      <div class="tip-row good"><span>Interest saved:</span> <strong>${money(a, p.interestSaved)}</strong></div>
      <div class="tip-row plan"><span>Time saved:</span> <strong>${mtgFormatDuration(p.monthsSaved)}</strong></div>
      <div class="tip-row muted"><span>Debt-free:</span> <strong>${monthYear(a, p.payoffDate)}</strong></div>
      ${overCap ? `<div class="tip-row warn"><span>⚠ May exceed your lender's penalty-free limit</span></div>` : ''}
      ${mtgTipCta(isCurrentExtra ? 'Current extra monthly payment' : 'Click to use this amount')}
    `;
  },

  caption(a, d) {
    const s = d.sweep;
    if (!s) return '';
    const gain = Math.max(0, s.next.interestSaved - s.current.interestSaved);
    const gainMonths = Math.max(0, s.next.monthsSaved - s.current.monthsSaved);
    const nudge = money(a, s.nudge);
    if (a.inputs.annualRate <= 0) {
      if (s.current.extraMonthly <= 0) {
        return gainMonths > 0
          ? `At 0% interest there's no interest to save, but adding ${mtgBold(`${nudge}/mo`)} gets you debt-free ${mtgBold(
              mtgFormatDuration(gainMonths)
            )} sooner. Tap the curve to try any amount.`
          : `At 0% interest there's no interest to save. Tap the curve to see how extra payments shorten your payoff.`;
      }
      const extraMonths = Math.max(0, s.current.monthsSaved - (s.points[0]?.monthsSaved ?? 0));
      const morePart = gainMonths > 0 ? ` Another ${mtgBold(`${nudge}/mo`)} would shave off ${mtgBold(mtgFormatDuration(gainMonths))} more.` : '';
      return extraMonths > 0
        ? `At 0% interest, your ${mtgBold(`${money(a, s.current.extraMonthly)}/mo`)} extra cuts ${mtgBold(
            mtgFormatDuration(extraMonths)
          )} off your loan.${morePart}`
        : `At 0% interest there's no interest to save.${morePart}`;
    }
    if (a.plan.totalInterest < 1 && gain < 1) {
      const extraMonths = Math.max(0, s.current.monthsSaved - (s.points[0]?.monthsSaved ?? 0));
      if (s.current.extraMonthly <= 0) {
        return gainMonths > 0
          ? `Your loan already accrues ${mtgBold(money(a, 0))} interest — adding ${mtgBold(`${nudge}/mo`)} cuts ${mtgBold(
              mtgFormatDuration(gainMonths)
            )} off your payoff. Tap the curve to try any amount.`
          : `Your loan already accrues ${mtgBold(money(a, 0))} interest — any extra payment goes 100% toward principal.`;
      }
      const morePart = gainMonths > 0 ? ` Another ${mtgBold(nudge)} would cut ${mtgBold(mtgFormatDuration(gainMonths))} more.` : '';
      return extraMonths > 0
        ? `Your loan already accrues ${mtgBold(money(a, 0))} interest — your ${mtgBold(`${money(a, s.current.extraMonthly)}/mo`)} extra shaves ${mtgBold(
            mtgFormatDuration(extraMonths)
          )} off your payoff.${morePart}`
        : `Your loan already accrues ${mtgBold(money(a, 0))} interest — your ${mtgBold(`${money(a, s.current.extraMonthly)}/mo`)} extra goes straight to principal.${morePart}`;
    }
    const timePart = gainMonths > 0 ? ` and ${mtgBold(mtgFormatDuration(gainMonths))}` : '';
    const preTax = equivalentPreTaxRange(a.effectiveAnnualRate);
    const returnNote =
      a.effectiveAnnualRate > 0
        ? ` Prepaying earns a guaranteed ${mtgBold(`${a.effectiveAnnualRate.toFixed(2)}%`)} tax-free return (~${preTax.low.toFixed(
            1
          )}%–${preTax.high.toFixed(1)}% pre-tax).`
        : '';
    if (s.current.extraMonthly <= 0) {
      return `Adding just ${mtgBold(`${nudge}/mo`)} saves ${mtgBold(money(a, gain))}${timePart}. Tap the curve to try any amount.${returnNote}`;
    }
    const extraSaved = Math.max(0, s.current.interestSaved - (s.points[0]?.interestSaved ?? 0));
    const perDollar = s.perDollar !== null ? ` — every ${money(a, 1)} you prepay saves ${mtgBold(mtgFormatMoney(s.perDollar, a.inputs.country, true))}` : '';
    const morePart =
      gain >= 1 || gainMonths > 0
        ? ` Another ${mtgBold(nudge)} would save ${mtgBold(money(a, gain))} more${timePart}.`
        : '';
    return `Your ${mtgBold(`${money(a, s.current.extraMonthly)}/mo`)} extra saves ${mtgBold(money(a, extraSaved))}${perDollar}.${morePart}${returnNote}`;
  },

  isClickable: (_a, d) => d.sweep !== null,
  itemCount: (_a, d) => (d.sweep ? d.sweep.points.length : 0),

  apply(i, a, d) {
    const p = d.sweep?.points[i];
    if (!p || Math.abs(p.extraMonthly - a.inputs.extraMonthly) < 0.05) return null;
    return {
      patch: { extraMonthly: p.extraMonthly },
      message:
        p.extraMonthly > 0 ? `Extra payment set to ${money(a, p.extraMonthly)}/month` : 'Extra monthly payment removed'
    };
  }
};

// ---------------------------------------------------------------------------
// 4. Strategy leaderboard
// ---------------------------------------------------------------------------

const MTG_STRAT_PADDING: MtgChartPadding = { top: 4, right: 12, bottom: 4, left: 12 };

const mtgStratRowH = (dims: MtgChartDims, n: number) => dims.plotHeight / Math.max(1, n);

const isSameActiveStrategy = (a: Analysis, patch: Partial<MortgageInputs> | null): boolean => {
  if (!patch) return true;
  const freq = patch.frequency ?? 'monthly';
  const extra = patch.extraMonthly ?? 0;
  const extraTiming = patch.extraMonthlyTiming ?? a.inputs.extraMonthlyTiming;
  const lumpVal = patch.annualLumpSum ?? 0;
  const lumpTiming = patch.lumpSumTiming ?? a.inputs.lumpSumTiming;
  const incVal =
    patch.paymentIncreaseEnabled && patch.customPayment
      ? Math.max(0, patch.customPayment - a.baseline.regularPayment)
      : 0;
  return (
    a.inputs.frequency === freq &&
    Math.abs(a.inputs.extraMonthly - extra) < 0.05 &&
    (extra <= 0 || a.inputs.extraMonthlyTiming === extraTiming) &&
    Math.abs(a.inputs.annualLumpSum - lumpVal) < 0.5 &&
    (lumpVal <= 0 || a.inputs.lumpSumTiming === lumpTiming) &&
    sameActiveLumpSums(a.inputs, patch) &&
    Math.abs(a.paymentIncrease - incVal) < 0.05
  );
};

export const mtgStrategiesChart: MtgInsightChart = {
  id: 'strategies',
  height: 240,
  expandedHeight: 420,
  padding: MTG_STRAT_PADDING,

  draw({ ctx, dims, a, d, colors, hover }) {
    const list = d.strategies;
    if (list.length === 0) {
      mtgDrawEmptyState(ctx, dims, 'No loan to compare.', colors);
      return;
    }
    const rowH = mtgStratRowH(dims, list.length);
    const hasInterestSavings = list.some((s) => s.interestSaved >= 1);
    const offsetCoversLoan =
      MTG_REGIONS[a.inputs.country].supportsOffset && a.inputs.offsetBalance >= a.loanAmount - 0.01;
    const maxSaved = Math.max(1, ...list.map((s) => s.interestSaved));
    const maxMonths = Math.max(1, ...list.map((s) => s.monthsSaved));
    const candidates = list.filter((s) => !s.isCurrent && !s.exceedsCap && s.perDollar > 0);
    const fallbackCandidates = list.filter((s) => !s.isCurrent && s.perDollar > 0);
    const pool = candidates.length > 0 ? candidates : fallbackCandidates;
    const bestValue =
      pool.length > 0 ? pool.reduce((best, s) => (s.perDollar > best.perDollar ? s : best), pool[0]!) : null;
    const overallTopPenaltyFree =
      hasInterestSavings && !offsetCoversLoan
        ? (list.find((s) => !s.exceedsCap && s.interestSaved >= 1) ?? null)
        : null;
    const topPenaltyFree =
      overallTopPenaltyFree && !overallTopPenaltyFree.isCurrent ? overallTopPenaltyFree : null;
    const wide = dims.width > 460;

    list.forEach((s, i) => {
      const y0 = dims.padding.top + i * rowH;
      const isHover = hover === i;
      const barH = Math.max(5, Math.min(10, rowH - 21));
      const barY = y0 + rowH - barH - 4;
      const textY = barY - 5;

      if (isHover) {
        ctx.fillStyle = colors.isDark ? 'rgba(255, 255, 255, 0.05)' : 'rgba(29, 78, 216, 0.08)';
        ctx.beginPath();
        ctx.roundRect(dims.padding.left - 6, y0 + 1, dims.plotWidth + 12, rowH - 2, 6);
        ctx.fill();
      }

      // Value (right) — measured first so left pill tags never collide with it
      const valueText =
        s.monthsSaved >= 1
          ? dims.width < 380
            ? `${mtgCompact(a, s.interestSaved)} · −${mtgFormatDuration(s.monthsSaved)}`
            : `${wide ? money(a, s.interestSaved) : mtgCompact(a, s.interestSaved)} · ${mtgFormatDuration(s.monthsSaved)} sooner`
          : s.isCurrent && s.interestSaved < 1
            ? `${wide ? `${money(a, 0)} saved` : mtgCompact(a, 0)} · baseline`
            : wide
              ? money(a, s.interestSaved)
              : mtgCompact(a, s.interestSaved);

      ctx.textAlign = 'right';
      ctx.font = mtgFont(11, 600);
      ctx.fillStyle = s.isCurrent ? colors.accentColor : colors.extraColor;
      const rightEdge = dims.padding.left + dims.plotWidth;
      const valueWidth = ctx.measureText(valueText).width;
      ctx.fillText(valueText, rightEdge, textY);

      // Label (+ tags on wide screens)
      ctx.textAlign = 'left';
      ctx.font = mtgFont(12, s.isCurrent || isHover ? 700 : 500);
      ctx.fillStyle = s.isCurrent ? colors.accentColor : colors.textColor;
      const maxTagRight = rightEdge - valueWidth - 10;
      const maxLabelWidth = Math.max(48, maxTagRight - dims.padding.left);
      ctx.fillText(s.label, dims.padding.left, textY, maxLabelWidth);
      let tagX = dims.padding.left + Math.min(ctx.measureText(s.label).width, maxLabelWidth) + 8;

      const tag = (text: string, color: string) => {
        ctx.font = mtgFont(10, 600);
        const w = ctx.measureText(text).width + 10;
        if (tagX + w > maxTagRight) return;
        ctx.save();
        ctx.globalAlpha = 0.14;
        ctx.fillStyle = color;
        ctx.beginPath();
        ctx.roundRect(tagX, textY - 11, w, 15, 7);
        ctx.fill();
        ctx.restore();
        ctx.fillStyle = color;
        ctx.fillText(text, tagX + 5, textY);
        tagX += w + 6;
      };
      if (s.isCurrent && s.badge) tag(s.badge, colors.accentColor);
      if (!s.isCurrent && s.isApplied) tag('Applied', colors.accentColor);
      if (!s.isCurrent && topPenaltyFree && s === topPenaltyFree) tag('Most savings', colors.extraColor);
      if (!s.isCurrent && bestValue && s === bestValue) tag('Best value', colors.warnColor);
      if (s.exceedsCap) tag('Over cap', colors.warnColor);

      // Track + bar
      ctx.fillStyle = colors.gridColor;
      ctx.beginPath();
      ctx.roundRect(dims.padding.left, barY, dims.plotWidth, barH, barH / 2);
      ctx.fill();

      const ratio = hasInterestSavings ? s.interestSaved / maxSaved : s.monthsSaved / maxMonths;
      const w = Math.max(barH, ratio * dims.plotWidth);
      ctx.fillStyle = s.isCurrent
        ? isHover
          ? colors.principalHover
          : colors.accentColor
        : isHover
          ? colors.extraHover
          : colors.extraColor;
      ctx.beginPath();
      ctx.roundRect(dims.padding.left, barY, w, barH, barH / 2);
      ctx.fill();
    });
  },

  hit(x, y, dims, _a, d) {
    if (d.strategies.length === 0) return null;
    if (x < dims.padding.left - 6 || x > dims.padding.left + dims.plotWidth + 6) return null;
    const rowH = mtgStratRowH(dims, d.strategies.length);
    const i = Math.floor((y - dims.padding.top) / rowH);
    return i >= 0 && i < d.strategies.length ? i : null;
  },

  tooltip(i, a, d) {
    const s = d.strategies[i];
    if (!s) return '';
    const alreadyActive = !s.isCurrent && (s.isApplied || isSameActiveStrategy(a, s.patch));
    const ctaText = s.isCurrent
      ? s.patch
        ? 'Click to return to your current strategy'
        : 'This is your current strategy'
      : alreadyActive
        ? 'Currently applied — click another bar to compare'
        : a.hasStrategy
          ? 'Click to switch strategy (replaces current extras)'
          : 'Click to apply this strategy';
    return `
      <div class="tip-header">${s.label}</div>
      <div class="tip-row muted"><span>${s.detail}</span></div>
      <div class="tip-divider"></div>
      <div class="tip-row good"><span>Interest saved:</span> <strong>${money(a, s.interestSaved)}</strong></div>
      <div class="tip-row plan"><span>Time saved:</span> <strong>${s.monthsSaved > 0 ? mtgFormatDuration(s.monthsSaved) : '0 mos (baseline)'}</strong></div>
      ${
        s.extraPerYear > 0 || !(s.oneTimeExtra && s.oneTimeExtra > 0)
          ? `<div class="tip-row muted"><span>Extra cash per year:</span> <strong>${money(a, s.extraPerYear)}</strong></div>`
          : ''
      }
      ${
        s.oneTimeExtra && s.oneTimeExtra > 0
          ? `<div class="tip-row muted"><span>Scheduled lump sum:</span> <strong>${money(a, s.oneTimeExtra)}</strong></div>`
          : ''
      }
      <div class="tip-row muted"><span>Debt-free:</span> <strong>${monthYear(a, s.payoffDate)}</strong></div>
      ${s.perDollar > 0 ? `<div class="tip-row muted"><span>Saved per ${money(a, 1)} extra:</span> <strong>${mtgFormatMoney(s.perDollar, a.inputs.country, true)}</strong></div>` : ''}
      ${s.exceedsCap ? `<div class="tip-row warn"><span>⚠ May exceed your lender's penalty-free limit</span></div>` : ''}
      ${mtgTipCta(ctaText)}
    `;
  },

  caption(a, d) {
    const list = d.strategies;
    if (list.length === 0) return '';
    const current = list.find((s) => s.isCurrent);
    const rank = current ? list.indexOf(current) + 1 : 0;
    if (!list.some((s) => s.interestSaved >= 1)) {
      const fastest =
        list.find((s) => !s.isCurrent && !s.exceedsCap && s.monthsSaved > 0) ??
        list.find((s) => !s.isCurrent && s.monthsSaved > 0);
      if (!fastest) return 'Tap a bar to compare strategies.';
      const yours =
        current && current.monthsSaved > 0
          ? ` Your strategy ranks ${mtgBold(`#${rank} of ${list.length}`)}.`
          : ' Tap a bar to apply it.';
      const intro =
        a.inputs.annualRate <= 0
          ? `At 0% interest there's no interest to save, but`
          : `Interest savings are minimal on this loan, but`;
      return `${intro} ${mtgBold(fastest.label)} gets you debt-free ${mtgBold(
        mtgFormatDuration(fastest.monthsSaved)
      )} sooner.${yours}`;
    }
    const topOverall = list.find((s) => !s.exceedsCap && s.interestSaved >= 1) ?? list[0]!;
    const activeOffset = MTG_REGIONS[a.inputs.country].supportsOffset ? a.inputs.offsetBalance : 0;
    if (activeOffset >= a.loanAmount && a.loanAmount > 0) {
      return `Your ${mtgBold(money(a, activeOffset))} offset account already cancels 100% of mortgage interest (${mtgBold(
        money(a, a.baseline.totalInterest)
      )} saved) — additional prepayments cannot save further interest.`;
    }
    const candidates = list.filter((s) => !s.isCurrent && !s.exceedsCap && s.perDollar > 0);
    const fallback = list.filter((s) => !s.isCurrent && s.perDollar > 0);
    const pool = candidates.length > 0 ? candidates : fallback;
    const value = pool.length > 0 ? pool.reduce((best, s) => (s.perDollar > best.perDollar ? s : best), pool[0]!) : null;
    const currencyUnit = MTG_REGIONS[a.inputs.country].currency === 'GBP' ? 'pound' : 'dollar';
    const valuePart = value
      ? ` Best value per ${currencyUnit}: ${mtgBold(value.label)} at ${mtgBold(
          mtgFormatMoney(value.perDollar, a.inputs.country, true)
        )} saved per ${money(a, 1)}.`
      : '';
    if (topOverall.isCurrent) {
      return `Your current strategy leads within typical limits (${mtgBold(
        money(a, topOverall.interestSaved)
      )} saved, ${mtgBold(`#${rank} of ${list.length}`)}).${valuePart}`;
    }
    const lead = `${mtgBold(topOverall.label)} saves the most within typical limits (${mtgBold(money(a, topOverall.interestSaved))}).${valuePart}`;
    const yours =
      current && current.interestSaved >= 1
        ? ` Your strategy ranks ${mtgBold(`#${rank} of ${list.length}`)}.`
        : ' Tap a bar to apply it.';
    return lead + yours;
  },

  isClickable: (_a, d) => d.strategies.length > 0,
  itemCount: (_a, d) => d.strategies.length,

  apply(i, a, d) {
    const s = d.strategies[i];
    if (!s || !s.patch || s.isApplied || (!s.isCurrent && isSameActiveStrategy(a, s.patch))) return null;
    const label = s.isCurrent && s.badge ? `${s.label} (${s.badge})` : s.label;
    return { patch: s.patch, message: s.isCurrent ? `Restored: ${label}` : `Applied: ${s.label}` };
  }
};

// ---------------------------------------------------------------------------
// 5. Cost of waiting
// ---------------------------------------------------------------------------

const mtgWaitingGeom = (dims: MtgChartDims, pts: MtgDelayPoint[]) => {
  const maxSaved = Math.max(1, ...pts.map((p) => p.interestSaved));
  const ticks = mtgGetNiceTicks(maxSaved, 5);
  const maxY = mtgLastOf(ticks);
  const slotW = dims.plotWidth / Math.max(1, pts.length);
  return {
    ticks,
    maxY,
    slotW,
    barW: Math.min(64, slotW * 0.56),
    center: (i: number) => dims.padding.left + i * slotW + slotW / 2,
    getY: (v: number) => dims.padding.top + dims.plotHeight - (v / maxY) * dims.plotHeight
  };
};

const delayLabel = (years: number, compact = false) =>
  years === 0 ? (compact ? 'Now' : 'Start now') : compact ? `+${years}y` : `Wait ${years} yr${years === 1 ? '' : 's'}`;

export const mtgWaitingChart: MtgInsightChart = {
  id: 'waiting',
  height: 240,
  expandedHeight: 420,
  padding: { top: 24, right: 20, bottom: 38, left: 62 },

  draw({ ctx, dims, a, d, colors, hover }) {
    const pts = d.waiting;
    if (pts.length === 0) {
      mtgDrawEmptyState(ctx, dims, 'No loan to analyze.', colors);
      return;
    }
    const g = mtgWaitingGeom(dims, pts);
    mtgDrawMoneyGrid(ctx, dims, colors, g.ticks, g.maxY, a.inputs.country);
    const nowSaved = pts[0]!.interestSaved;
    const floor = dims.padding.top + dims.plotHeight;

    pts.forEach((p, i) => {
      const cx = g.center(i);
      const x = cx - g.barW / 2;
      const isHover = hover === i;
      const yNow = g.getY(nowSaved);
      const ySaved = g.getY(p.interestSaved);

      if (isHover) {
        ctx.fillStyle = colors.isDark ? 'rgba(255, 255, 255, 0.05)' : 'rgba(29, 78, 216, 0.08)';
        ctx.fillRect(cx - g.slotW / 2, dims.padding.top, g.slotW, dims.plotHeight);
      }

      // Lost portion (ghost of "start now")
      if (p.lostSavings > 0 && ySaved > yNow) {
        ctx.fillStyle = colors.interestSoft;
        ctx.beginPath();
        ctx.roundRect(x, yNow, g.barW, ySaved - yNow, [4, 4, 0, 0]);
        ctx.fill();
        ctx.save();
        ctx.strokeStyle = colors.interestColor;
        ctx.globalAlpha = 0.5;
        ctx.setLineDash([3, 3]);
        ctx.stroke();
        ctx.restore();
      }

      // Kept portion
      ctx.fillStyle = isHover ? colors.extraHover : colors.extraColor;
      ctx.beginPath();
      ctx.roundRect(x, ySaved, g.barW, floor - ySaved, p.lostSavings > 0 && ySaved > yNow ? 0 : [4, 4, 0, 0]);
      ctx.fill();

      // Labels (scaled & width-capped so narrow 320px–375px viewports never collide)
      ctx.textAlign = 'center';
      ctx.font = mtgFont(dims.width < 400 ? 9.5 : 11, 600);
      const maxLabelW = Math.max(24, g.slotW - 4);
      if (i === 0) {
        ctx.fillStyle = colors.extraColor;
        ctx.fillText(mtgCompact(a, p.interestSaved), cx, yNow - 6, maxLabelW);
      } else if (p.lostSavings > 0) {
        ctx.fillStyle = colors.interestColor;
        ctx.fillText(`−${mtgCompact(a, p.lostSavings)}`, cx, yNow - 6, maxLabelW);
      }
      ctx.font = i === 0 ? mtgFont(11, 700) : mtgFont(11);
      ctx.fillStyle = i === 0 ? colors.textColor : colors.mutedColor;
      ctx.fillText(delayLabel(p.delayYears, dims.width < 400), cx, floor + 20);
    });
  },

  hit(x, _y, dims, _a, d) {
    if (d.waiting.length === 0) return null;
    const r = mtgRelX(x, dims);
    if (r === null) return null;
    const slotW = dims.plotWidth / d.waiting.length;
    return Math.max(0, Math.min(d.waiting.length - 1, Math.floor(r / slotW)));
  },

  tooltip(i, a, d) {
    const p = d.waiting[i];
    if (!p) return '';
    const header = p.delayYears === 0 ? 'Start with your next payment' : `Start in ${p.delayYears} year${p.delayYears === 1 ? '' : 's'}`;
    return `
      <div class="tip-header">${header}</div>
      ${d.waitingIsExample ? `<div class="tip-row muted"><span>Example: +${money(a, MTG_EXAMPLE_EXTRA)}/mo extra</span></div>` : ''}
      <div class="tip-row good"><span>Interest saved:</span> <strong>${money(a, p.interestSaved)}</strong></div>
      <div class="tip-row plan"><span>Time saved:</span> <strong>${mtgFormatDuration(p.monthsSaved)}</strong></div>
      ${p.lostSavings > 0 ? `<div class="tip-divider"></div><div class="tip-row interest"><span>Cost of waiting:</span> <strong>${money(a, p.lostSavings)}</strong></div>` : ''}
      ${d.waitingIsExample && i === 0 && a.inputs.extraMonthly < MTG_EXAMPLE_EXTRA ? mtgTipCta(`Click to start +${money(a, MTG_EXAMPLE_EXTRA)}/mo now`) : ''}
    `;
  },

  caption(a, d) {
    const pts = d.waiting;
    if (pts.length < 2) return '';
    if (a.inputs.annualRate <= 0) {
      return `At ${mtgBold('0% interest')}, waiting to start extra payments adds no interest cost — though starting earlier still gets you mortgage-free sooner.`;
    }
    const w1 = pts.find((p) => p.delayYears === 1);
    const w3 = pts.find((p) => p.delayYears === 3) ?? mtgLastOf(pts);
    const prefix = d.waitingIsExample ? `Example with ${mtgBold(`+${money(a, MTG_EXAMPLE_EXTRA)}/mo`)}: ` : '';
    const parts: string[] = [];
    if (w1) parts.push(`waiting ${mtgBold('1 year')} to start costs ${mtgBold(money(a, w1.lostSavings))}`);
    if (w3 && w3 !== w1) parts.push(`waiting ${mtgBold(`${w3.delayYears} years`)} costs ${mtgBold(money(a, w3.lostSavings))}`);
    const body = parts.join('; ');
    return `${prefix}${body.charAt(0).toUpperCase()}${body.slice(1)}. Your next payment is the cheapest time to start.`;
  },

  isClickable: (a, d) => d.waitingIsExample && d.waiting.length > 0 && a.inputs.extraMonthly < MTG_EXAMPLE_EXTRA,
  itemCount: (_a, d) => d.waiting.length,

  apply(i, a, d) {
    if (!d.waitingIsExample || i !== 0 || a.inputs.extraMonthly >= MTG_EXAMPLE_EXTRA) return null;
    return {
      patch: { extraMonthly: MTG_EXAMPLE_EXTRA },
      message: `Started +${money(a, MTG_EXAMPLE_EXTRA)}/month extra — nice!`
    };
  }
};

export const MTG_INSIGHT_CHARTS: Record<string, MtgInsightChart> = {
  kept: mtgKeptChart,
  tipping: mtgTippingChart,
  extra: mtgExtraChart,
  strategies: mtgStrategiesChart,
  waiting: mtgWaitingChart
};
