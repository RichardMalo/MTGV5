/**
 * TrueWealth — Registry-driven decision & insight charts:
 *
 *  - waiting       Cost of Waiting (delaying 2, 5, 10, 15 years)
 *  - strategies    Ways to Grow Leaderboard (click any bar to apply!)
 *  - tipping       Compounding Tipping Point (annual growth overtaking annual deposits)
 *  - contribution  Contribution Power Curve (click any point to set contribution!)
 *  - scenarios     Market Scenarios + Real 1928–2024 S&P 500 Historical Envelope
 */

import { WLTH_FREQUENCIES } from '../core/presets.js';
import { WealthAnalysis, WealthInputs } from '../core/types.js';
import {
  formatAge,
  wlthFormatCompactMoney,
  wlthFormatMoney,
  formatMultiplier,
  formatSignedCompactMoney,
  wlthFormatSignedMoney,
  formatYearsShort
} from '../core/format.js';
import {
  ContributionSweep,
  WlthDelayPoint,
  MarketScenariosData,
  TippingAnalysis,
  WealthStrategy,
  contributionSweep,
  wlthCostOfWaiting,
  marketScenariosAnalysis,
  wlthStrategyLeaderboard,
  tippingPointAnalysis
} from '../core/scenarios.js';
import {
  WlthChartDims,
  WlthChartPadding,
  WlthChartThemeColors,
  drawDot,
  wlthDrawEmptyState,
  drawGuideLine,
  drawHorizonAxis,
  wlthDrawMoneyGrid,
  wlthDrawPill,
  wlthFont,
  wlthGetNiceTicks,
  strokePolyline
} from './chart-utils.js';

export interface WlthInsightData {
  waiting: WlthDelayPoint[];
  strategies: WealthStrategy[];
  tipping: TippingAnalysis;
  sweep: ContributionSweep | null;
  scenarios: MarketScenariosData;
}

/** Lazily computes scenario series on first slide access and caches per render. */
export const wlthComputeInsights = (a: WealthAnalysis): WlthInsightData => {
  let waitingVal: WlthDelayPoint[] | undefined;
  let strategiesVal: WealthStrategy[] | undefined;
  let tippingVal: TippingAnalysis | undefined;
  let sweepVal: ContributionSweep | null | undefined;
  let scenariosVal: MarketScenariosData | undefined;

  return {
    get waiting() {
      if (waitingVal === undefined) waitingVal = wlthCostOfWaiting(a);
      return waitingVal;
    },
    get strategies() {
      if (strategiesVal === undefined) strategiesVal = wlthStrategyLeaderboard(a);
      return strategiesVal;
    },
    get tipping() {
      if (tippingVal === undefined) tippingVal = tippingPointAnalysis(a);
      return tippingVal;
    },
    get sweep() {
      if (sweepVal === undefined) sweepVal = contributionSweep(a);
      return sweepVal;
    },
    get scenarios() {
      if (scenariosVal === undefined) scenariosVal = marketScenariosAnalysis(a);
      return scenariosVal;
    }
  };
};

export interface WlthApplyAction {
  patch: Partial<WealthInputs>;
  message: string;
}

export interface WlthChartContext {
  ctx: CanvasRenderingContext2D;
  dims: WlthChartDims;
  a: WealthAnalysis;
  d: WlthInsightData;
  colors: WlthChartThemeColors;
  hover: number | null;
}

export interface WlthInsightChart {
  id: string;
  height: number;
  expandedHeight: number;
  padding: WlthChartPadding;
  draw(c: WlthChartContext): void;
  hit(x: number, y: number, dims: WlthChartDims, a: WealthAnalysis, d: WlthInsightData): number | null;
  tooltip(i: number, a: WealthAnalysis, d: WlthInsightData): string;
  caption(a: WealthAnalysis, d: WlthInsightData): string;
  ariaLabel?(a: WealthAnalysis, d: WlthInsightData): string;
  isClickable(a: WealthAnalysis, d: WlthInsightData): boolean;
  itemCount?(a: WealthAnalysis, d: WlthInsightData): number;
  apply?(i: number, a: WealthAnalysis, d: WlthInsightData): WlthApplyAction | null;
}

const WLTH_DEFAULT_PADDING: WlthChartPadding = { top: 22, right: 20, bottom: 38, left: 66 };
const WLTH_DUAL_AXIS_PADDING: WlthChartPadding = { top: 24, right: 62, bottom: 38, left: 66 };

const fmtM = (a: WealthAnalysis, x: number) => wlthFormatMoney(x, a.inputs.currency);
const wlthCompact = (a: WealthAnalysis, x: number) => wlthFormatCompactMoney(x, a.inputs.currency);
const wlthBold = (s: string) => `<strong>${s}</strong>`;
const wlthLastOf = <T>(arr: T[]): T => arr[arr.length - 1]!;
const wlthTipCta = (text: string) => `<div class="tip-divider"></div><div class="tip-cta">${text}</div>`;

const wlthRelX = (x: number, dims: WlthChartDims): number | null => {
  const r = x - dims.padding.left;
  return r < -6 || r > dims.plotWidth + 6 ? null : Math.max(0, Math.min(dims.plotWidth, r));
};

// ---------------------------------------------------------------------------
// 1. Cost of Waiting (Slide 2)
// ---------------------------------------------------------------------------

const wlthWaitingGeom = (dims: WlthChartDims, pts: WlthDelayPoint[], real: boolean) => {
  const maxVal = Math.max(1, ...pts.map((p) => (real ? p.realEndingBalance : p.endingBalance)));
  const ticks = wlthGetNiceTicks(maxVal, 5);
  const maxY = wlthLastOf(ticks);
  const slotW = dims.plotWidth / Math.max(1, pts.length);
  return {
    ticks,
    maxY,
    slotW,
    barW: Math.min(68, slotW * 0.56),
    center: (i: number) => dims.padding.left + i * slotW + slotW / 2,
    getY: (v: number) => dims.padding.top + dims.plotHeight - (v / maxY) * dims.plotHeight
  };
};

export const wlthWaitingChart: WlthInsightChart = {
  id: 'waiting',
  height: 264,
  expandedHeight: 430,
  padding: { top: 26, right: 20, bottom: 38, left: 66 },

  draw({ ctx, dims, a, d, colors, hover }) {
    const pts = d.waiting;
    if (pts.length === 0) {
      wlthDrawEmptyState(ctx, dims, 'Need at least a 2-year horizon to compare waiting.', colors);
      return;
    }
    const real = a.inputs.showRealDollars;
    const g = wlthWaitingGeom(dims, pts, real);
    wlthDrawMoneyGrid(ctx, dims, colors, g.ticks, g.maxY, a.inputs.currency);

    const nowVal = real ? pts[0]!.realEndingBalance : pts[0]!.endingBalance;
    const floor = dims.padding.top + dims.plotHeight;
    const yNow = g.getY(nowVal);

    pts.forEach((p, i) => {
      const cx = g.center(i);
      const x = cx - g.barW / 2;
      const isHover = hover === i;
      const bal = real ? p.realEndingBalance : p.endingBalance;
      const lost = real ? p.realLostWealth : p.lostWealth;
      const yBal = g.getY(bal);

      if (isHover) {
        ctx.fillStyle = colors.isDark ? 'rgba(255, 255, 255, 0.05)' : 'rgba(37, 99, 235, 0.05)';
        ctx.fillRect(cx - g.slotW / 2, dims.padding.top, g.slotW, dims.plotHeight);
      }

      // Dashed coral ghost cap = wealth forfeited by waiting
      if (lost > 0) {
        ctx.fillStyle = colors.lossSoft;
        ctx.beginPath();
        ctx.roundRect(x, yNow, g.barW, Math.max(0, yBal - yNow), [5, 5, 0, 0]);
        ctx.fill();
        ctx.save();
        ctx.strokeStyle = colors.lossColor;
        ctx.globalAlpha = 0.55;
        ctx.lineWidth = 1.2;
        ctx.setLineDash([3, 3]);
        ctx.stroke();
        ctx.restore();
      }

      // Emerald wealth achieved bar
      const grad = ctx.createLinearGradient(0, yBal, 0, floor);
      grad.addColorStop(0, isHover ? colors.growthHover : colors.growthColor);
      grad.addColorStop(1, colors.isDark ? 'rgba(16, 185, 129, 0.72)' : 'rgba(5, 150, 105, 0.82)');
      ctx.fillStyle = grad;
      ctx.beginPath();
      ctx.roundRect(x, yBal, g.barW, Math.max(2, floor - yBal), lost > 0 ? 0 : [5, 5, 0, 0]);
      ctx.fill();

      // Top callout label (scaled & width-clamped so narrow 320px–375px viewports never collide)
      ctx.textAlign = 'center';
      ctx.font = wlthFont(dims.width < 400 ? 9.5 : 11, 600);
      const maxCalloutW = Math.max(24, g.slotW - 4);
      if (i === 0) {
        ctx.fillStyle = colors.growthColor;
        ctx.fillText(wlthCompact(a, bal), cx, yNow - 7, maxCalloutW);
      } else if (lost > 0) {
        ctx.fillStyle = colors.lossColor;
        ctx.fillText(`−${wlthCompact(a, lost)}`, cx, yNow - 7, maxCalloutW);
      }

      // X-axis label
      ctx.font = i === 0 ? wlthFont(11, 700) : wlthFont(11, 500);
      ctx.fillStyle = i === 0 ? colors.textColor : colors.mutedColor;
      let lbl: string;
      if (p.delayYears === 0) {
        lbl = a.inputs.mode === 'age' ? `Age ${Math.round(p.startAge)}` : 'Start now';
      } else if (a.inputs.mode === 'age') {
        lbl = dims.width < 430 ? `Age ${Math.round(p.startAge)}` : `Wait ${p.delayYears}y (${Math.round(p.startAge)})`;
      } else {
        lbl = dims.width < 430 ? `+${p.delayYears}y` : `Wait ${p.delayYears} yr${p.delayYears === 1 ? '' : 's'}`;
      }
      ctx.fillText(lbl, cx, floor + 22);
    });
  },

  hit(x, _y, dims, _a, d) {
    if (d.waiting.length === 0) return null;
    const r = wlthRelX(x, dims);
    if (r === null) return null;
    const slotW = dims.plotWidth / d.waiting.length;
    return Math.max(0, Math.min(d.waiting.length - 1, Math.floor(r / slotW)));
  },

  tooltip(i, a, d) {
    const p = d.waiting[i];
    if (!p) return '';
    const real = a.inputs.showRealDollars;
    const bal = real ? p.realEndingBalance : p.endingBalance;
    const lost = real ? p.realLostWealth : p.lostWealth;
    const header =
      p.delayYears === 0
        ? a.inputs.mode === 'age'
          ? `Start today · ${formatAge(p.startAge)}`
          : 'Start today'
        : a.inputs.mode === 'age'
          ? `Wait ${p.delayYears} yrs · Start at ${formatAge(p.startAge)}`
          : `Wait ${p.delayYears} year${p.delayYears === 1 ? '' : 's'}`;
    const dailyCost = p.delayYears > 0 ? lost / (p.delayYears * 365.25) : 0;

    return `
      <div class="tip-header">${header}</div>
      <div class="tip-row good"><span>Ending portfolio${real ? " (today's $)" : ''}:</span> <strong>${fmtM(a, bal)}</strong></div>
      <div class="tip-row muted"><span>Total deposited${real ? " (today's $)" : ''}:</span> <strong>${fmtM(a, real ? p.realTotalInvested : p.totalInvested)}</strong></div>
      ${
        lost > 0
          ? `<div class="tip-divider"></div>
             <div class="tip-row interest"><span>Cost of waiting:</span> <strong>−${fmtM(a, lost)}</strong></div>
             <div class="tip-row muted"><span>Daily cost of delay:</span> <strong>${fmtM(a, dailyCost)}/day</strong></div>`
          : ''
      }
    `;
  },

  caption(a, d) {
    const pts = d.waiting;
    if (pts.length < 2) return '';
    const real = a.inputs.showRealDollars;
    const pMid = pts.find((p) => p.delayYears === 5) ?? pts[1]!;
    const pLate = pts.find((p) => p.delayYears === 10) ?? wlthLastOf(pts);
    const lostMid = real ? pMid.realLostWealth : pMid.lostWealth;
    const lostLate = real ? pLate.realLostWealth : pLate.lostWealth;
    const ageHint =
      a.inputs.mode === 'age'
        ? ` (age ${Math.round(a.inputs.startAge)} → ${Math.round(pMid.startAge)})`
        : '';
    const activeRate = real ? a.plan.realEffectiveAnnualReturn : a.plan.effectiveAnnualReturn;
    const nominalRate = a.plan.effectiveAnnualReturn;
    if (nominalRate < -0.05) {
      if (lostMid >= 1) {
        return `At ${wlthBold(`${activeRate.toFixed(1)}%/yr`)} net ${
          real ? 'real ' : ''
        }return, waiting ${wlthBold(`${pMid.delayYears} years`)}${ageHint} ends ${wlthBold(
          fmtM(a, lostMid)
        )} lower only because fewer deposits are made — negative returns erode rather than compound your balance.`;
      }
      return `At ${wlthBold(`${activeRate.toFixed(1)}%/yr`)} net ${
        real ? 'real ' : ''
      }return, starting earlier exposes deposits to negative returns longer — delaying does not forfeit compounding gains under these assumptions.`;
    }
    if (real && activeRate < -0.05) {
      if (lostMid >= 1) {
        return `At ${wlthBold(`${activeRate.toFixed(1)}%/yr`)} real return (inflation exceeds ${wlthBold(
          `${nominalRate.toFixed(1)}%`
        )} nominal growth), waiting ${wlthBold(`${pMid.delayYears} years`)}${ageHint} still leaves you ${wlthBold(
          fmtM(a, lostMid)
        )} behind in today's dollars because invested capital still outpaces uninvested cash.`;
      }
      return `At ${wlthBold(`${activeRate.toFixed(1)}%/yr`)} real return, inflation outpaces nominal growth — real purchasing power declines over time, though nominal returns still cushion erosion vs. cash.`;
    }
    if (lostMid < 1) {
      if (Math.abs(activeRate) <= 0.05) {
        return `At ${wlthBold(`${activeRate.toFixed(1)}%/yr`)} net ${
          real ? 'real ' : ''
        }return, compounding adds no net growth — ending wealth depends on total dollars deposited.`;
      }
      return `At ${wlthBold(`${a.inputs.annualReturn}%`)}, time in the market drives your ending wealth — starting earlier gives every deposit more years to compound.`;
    }
    const extraPart =
      pLate !== pMid && lostLate > lostMid
        ? `; waiting ${wlthBold(`${pLate.delayYears} years`)} forfeits ${wlthBold(fmtM(a, lostLate))}`
        : '';
    return `Waiting just ${wlthBold(`${pMid.delayYears} years`)}${ageHint} costs you ${wlthBold(
      fmtM(a, lostMid)
    )} in final wealth${extraPart}. Time is your single greatest compounding multiplier.`;
  },

  isClickable: () => false,
  itemCount: (_a, d) => d.waiting.length
};

// ---------------------------------------------------------------------------
// 2. Ways to Grow — Interactive Strategy Leaderboard (Slide 3)
// ---------------------------------------------------------------------------

const WLTH_STRAT_PADDING: WlthChartPadding = { top: 6, right: 12, bottom: 6, left: 12 };
const wlthStratRowH = (dims: WlthChartDims, n: number) => dims.plotHeight / Math.max(1, n);

export const wlthStrategiesChart: WlthInsightChart = {
  id: 'strategies',
  height: 264,
  expandedHeight: 430,
  padding: WLTH_STRAT_PADDING,

  draw({ ctx, dims, a, d, colors, hover }) {
    const list = d.strategies;
    if (list.length === 0) {
      wlthDrawEmptyState(ctx, dims, 'Enter deposits to compare wealth strategies.', colors);
      return;
    }
    const real = a.inputs.showRealDollars;
    const rowH = wlthStratRowH(dims, list.length);
    const valOf = (s: WealthStrategy) => (real ? s.realEndingBalance : s.endingBalance);
    const maxVal = Math.max(1, ...list.map(valOf));
    const topStrategy = list[0]!;
    const wide = dims.width > 470;

    list.forEach((s, i) => {
      const y0 = dims.padding.top + i * rowH;
      const isHover = hover === i;
      const barH = Math.max(5, Math.min(9.5, rowH - 22));
      const barY = y0 + rowH - barH - 4;
      const textY = barY - 6;

      if (isHover) {
        ctx.fillStyle = colors.isDark ? 'rgba(255, 255, 255, 0.055)' : 'rgba(37, 99, 235, 0.055)';
        ctx.beginPath();
        ctx.roundRect(dims.padding.left - 6, y0 + 1, dims.plotWidth + 12, rowH - 2, 7);
        ctx.fill();
      }

      const v = valOf(s);
      const mult = real ? s.realMultiplier : s.multiplier;
      const valueText = wide
        ? `${wlthCompact(a, v)} · ${formatMultiplier(mult)}`
        : wlthCompact(a, v);

      ctx.textAlign = 'right';
      ctx.font = wlthFont(11.5, 600);
      ctx.fillStyle = s.isCurrent ? colors.contribColor : s.id === 'hysa' ? colors.mutedColor : colors.growthColor;
      const rightEdge = dims.padding.left + dims.plotWidth;
      const valueW = ctx.measureText(valueText).width;
      ctx.fillText(valueText, rightEdge, textY);

      ctx.textAlign = 'left';
      ctx.font = wlthFont(12, s.isCurrent || isHover ? 700 : 500);
      ctx.fillStyle = s.isCurrent ? colors.contribColor : colors.textColor;
      const maxTagRight = rightEdge - valueW - 10;
      const maxLabelW = Math.max(60, maxTagRight - dims.padding.left);
      ctx.fillText(s.label, dims.padding.left, textY, maxLabelW);
      let tagX = dims.padding.left + Math.min(ctx.measureText(s.label).width, maxLabelW) + 8;

      const drawBadge = (text: string, color: string) => {
        ctx.font = wlthFont(9.5, 700);
        const w = ctx.measureText(text).width + 10;
        if (tagX + w > maxTagRight) return;
        ctx.save();
        ctx.globalAlpha = 0.14;
        ctx.fillStyle = color;
        ctx.beginPath();
        ctx.roundRect(tagX, textY - 10.5, w, 14, 7);
        ctx.fill();
        ctx.restore();
        ctx.fillStyle = color;
        ctx.fillText(text, tagX + 5, textY - 0.5);
        tagX += w + 5;
      };

      if (s.isCurrent) drawBadge('Your plan', colors.contribColor);
      else if (s.isApplied) drawBadge('Active', colors.contribColor);
      if (s === topStrategy && !s.isCurrent) drawBadge('Top path', colors.growthColor);

      // Track
      ctx.fillStyle = colors.gridColor;
      ctx.beginPath();
      ctx.roundRect(dims.padding.left, barY, dims.plotWidth, barH, barH / 2);
      ctx.fill();

      // Filled bar
      const ratio = Math.max(0, Math.min(1, v / maxVal));
      const w = Math.max(barH, ratio * dims.plotWidth);
      ctx.fillStyle = s.isCurrent
        ? isHover
          ? colors.contribHover
          : colors.contribColor
        : s.id === 'hysa'
          ? colors.baselineColor
          : isHover
            ? colors.growthHover
            : colors.growthColor;
      ctx.beginPath();
      ctx.roundRect(dims.padding.left, barY, w, barH, barH / 2);
      ctx.fill();
    });
  },

  hit(x, y, dims, _a, d) {
    if (d.strategies.length === 0) return null;
    if (x < dims.padding.left - 6 || x > dims.padding.left + dims.plotWidth + 6) return null;
    const rowH = wlthStratRowH(dims, d.strategies.length);
    const i = Math.floor((y - dims.padding.top) / rowH);
    return i >= 0 && i < d.strategies.length ? i : null;
  },

  tooltip(i, a, d) {
    const s = d.strategies[i];
    if (!s) return '';
    const real = a.inputs.showRealDollars;
    const val = real ? s.realEndingBalance : s.endingBalance;
    const deltaHtml =
      !s.isCurrent && Math.abs(s.deltaVsCurrent) >= 10
        ? `<div class="tip-row ${s.deltaVsCurrent > 0 ? 'good' : 'interest'}"><span>vs. Your Plan:</span> <strong>${formatSignedCompactMoney(
            s.deltaVsCurrent,
            a.inputs.currency
          )}</strong></div>`
        : '';
    const cta = s.isCurrent
      ? 'This is your current plan'
      : s.isApplied
        ? 'Currently active — click another path to test'
        : 'Click bar to apply this strategy';

    return `
      <div class="tip-header">${s.label}</div>
      <div class="tip-row muted"><span>${s.detail}</span></div>
      <div class="tip-divider"></div>
      <div class="tip-row good"><span>Projected wealth${real ? " (today's $)" : ''}:</span> <strong>${fmtM(a, val)}</strong></div>
      <div class="tip-row plan"><span>Total invested${real ? " (today's $)" : ''}:</span> <strong>${fmtM(a, real ? s.realTotalInvested : s.totalInvested)}</strong></div>
      <div class="tip-row muted"><span>Wealth multiplier:</span> <strong>${formatMultiplier(real ? s.realMultiplier : s.multiplier)}</strong></div>
      ${deltaHtml}
      ${wlthTipCta(cta)}
    `;
  },

  caption(a, d) {
    const list = d.strategies;
    if (list.length === 0) return '';
    const real = a.inputs.showRealDollars;
    const top = list[0]!;
    const hysa = list.find((s) => s.id === 'hysa');
    const cur = list.find((s) => s.isCurrent);
    const rank = cur ? list.indexOf(cur) + 1 : 0;
    const topVal = real ? top.realEndingBalance : top.endingBalance;
    const hysaVal = hysa ? (real ? hysa.realEndingBalance : hysa.endingBalance) : 0;
    const gap = topVal - hysaVal;
    return `${wlthBold(top.label)} leads at ${wlthBold(fmtM(a, topVal))}${
      gap > 1000 ? ` — ${wlthBold(wlthCompact(a, gap))} ahead of a 4% savings account` : ''
    }. Your plan ranks ${wlthBold(`#${rank} of ${list.length}`)}. Click any bar to try it.`;
  },

  isClickable: (_a, d) => d.strategies.length > 0,
  itemCount: (_a, d) => d.strategies.length,

  apply(i, _a, d) {
    const s = d.strategies[i];
    if (!s || !s.patch || s.isCurrent || s.isApplied) return null;
    return {
      patch: s.patch,
      message: `Applied strategy: ${s.label}`
    };
  }
};

// ---------------------------------------------------------------------------
// 3. Compounding Tipping Point (Slide 4 — Print-Featured)
// ---------------------------------------------------------------------------

export const wlthTippingChart: WlthInsightChart = {
  id: 'tipping',
  height: 264,
  expandedHeight: 430,
  padding: WLTH_DEFAULT_PADDING,

  draw({ ctx, dims, a, d, colors, hover }) {
    const years = d.tipping.years;
    if (years.length === 0) {
      wlthDrawEmptyState(ctx, dims, 'No growth data to plot.', colors);
      return;
    }

    const real = a.inputs.showRealDollars;
    const gOf = (y: (typeof years)[number]) => (real ? y.realGrowth : y.growth);
    const cOf = (y: (typeof years)[number]) => (real ? y.realContributed : y.contributed);
    const maxYears = Math.max(a.plan.horizonYears, 1 / 365);
    const rawPos = Math.max(0, ...years.map((y) => Math.max(gOf(y), cOf(y), 0)));
    const minNeg = Math.min(0, ...years.map((y) => Math.min(gOf(y), 0)));
    const { hasNeg, ticks: axisTicks, maxY, minY, totalSpan } = wlthComputeSignedAxisScale(rawPos, minNeg);

    const getX = (elapsed: number) => dims.padding.left + (elapsed / maxYears) * dims.plotWidth;
    const getY = (v: number) =>
      dims.padding.top + ((maxY - Math.max(minY, Math.min(maxY, v))) / totalSpan) * dims.plotHeight;

    if (!hasNeg) {
      wlthDrawMoneyGrid(ctx, dims, colors, axisTicks, maxY, a.inputs.currency);
    } else {
      ctx.save();
      ctx.font = wlthFont(10.5, 500);
      ctx.textAlign = 'right';
      ctx.textBaseline = 'middle';
      for (const tick of axisTicks) {
        const y = getY(tick);
        ctx.strokeStyle = tick === 0 ? colors.mutedColor : colors.gridColor;
        ctx.lineWidth = tick === 0 ? 1.2 : 1;
        ctx.beginPath();
        ctx.moveTo(dims.padding.left, y);
        ctx.lineTo(dims.padding.left + dims.plotWidth, y);
        ctx.stroke();
        ctx.fillStyle = colors.mutedColor;
        const lbl =
          tick < 0
            ? `−${wlthFormatCompactMoney(Math.abs(tick), a.inputs.currency)}`
            : wlthFormatCompactMoney(tick, a.inputs.currency);
        ctx.fillText(lbl, dims.padding.left - 8, y);
      }
      ctx.restore();
    }
    drawHorizonAxis(ctx, dims, colors, a, maxYears);

    const hasTinyStub =
      years.length >= 2 && years[years.length - 1]!.elapsedYears - years[years.length - 2]!.elapsedYears < 0.5;
    const solidYears = hasTinyStub ? years.slice(0, -1) : years;
    const growthPts: Array<[number, number]> = solidYears.map((y) => [getX(y.elapsedYears), getY(gOf(y))]);
    const contribPts: Array<[number, number]> = solidYears.map((y) => [getX(y.elapsedYears), getY(cOf(y))]);

    // Shaded surplus where annual growth exceeds annual contributions (full-year pace)
    ctx.save();
    ctx.beginPath();
    let started = false;
    const startIdx = solidYears.findIndex((y) => gOf(y) >= cOf(y) && gOf(y) > 0);
    if (startIdx >= 0) {
      for (let i = startIdx; i < solidYears.length; i++) {
        const y = solidYears[i]!;
        const x = getX(y.elapsedYears);
        const yg = getY(Math.max(gOf(y), cOf(y)));
        if (!started) {
          ctx.moveTo(x, yg);
          started = true;
        } else {
          ctx.lineTo(x, yg);
        }
      }
      for (let i = solidYears.length - 1; i >= startIdx; i--) {
        const y = solidYears[i]!;
        ctx.lineTo(getX(y.elapsedYears), getY(cOf(y)));
      }
      ctx.closePath();
      const grad = ctx.createLinearGradient(0, dims.padding.top, 0, dims.padding.top + dims.plotHeight);
      grad.addColorStop(0, colors.growthTop);
      grad.addColorStop(1, colors.growthBottom);
      ctx.fillStyle = grad;
      ctx.fill();
    }
    ctx.restore();

    // Curves (dashed trailing segment for <0.5yr partial stub so full-year pace never appears to crash)
    const growthLineColor = hasNeg && gOf(wlthLastOf(solidYears)) < 0 ? colors.lossColor : colors.growthColor;
    strokePolyline(ctx, contribPts, colors.contribColor, 2.2);
    strokePolyline(ctx, growthPts, growthLineColor, 2.8);
    if (hasTinyStub) {
      const prevY = years[years.length - 2]!;
      const stubY = years[years.length - 1]!;
      ctx.save();
      ctx.globalAlpha = 0.55;
      strokePolyline(
        ctx,
        [
          [getX(prevY.elapsedYears), getY(cOf(prevY))],
          [getX(stubY.elapsedYears), getY(cOf(stubY))]
        ],
        colors.contribColor,
        1.8,
        [4, 4]
      );
      strokePolyline(
        ctx,
        [
          [getX(prevY.elapsedYears), getY(gOf(prevY))],
          [getX(stubY.elapsedYears), getY(gOf(stubY))]
        ],
        gOf(stubY) < 0 ? colors.lossColor : colors.growthColor,
        2.0,
        [4, 4]
      );
      ctx.restore();
    }

    // Crossover jewel & pill
    const cross = d.tipping.crossoverYear;
    if (cross) {
      const cx = getX(cross.elapsedYears);
      const cy = getY(gOf(cross));
      drawGuideLine(ctx, cx, dims, colors);
      ctx.save();
      ctx.fillStyle = colors.cyanColor;
      ctx.globalAlpha = 0.22;
      ctx.beginPath();
      ctx.arc(cx, cy, 9, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
      drawDot(ctx, cx, cy, colors.cyanColor, colors.cardBg, 4.8);
      const lbl =
        a.inputs.mode === 'age'
          ? `⚡ Crossover · Age ${Math.round(cross.age)}`
          : `⚡ Crossover · Yr ${cross.year}`;
      wlthDrawPill(ctx, lbl, cx, dims.padding.top + 18, colors.cyanColor, colors.isDark ? '#090b10' : '#ffffff', dims);
    }

    // Hover crosshair
    if (hover !== null && years[hover]) {
      const yr = years[hover]!;
      const hx = getX(yr.elapsedYears);
      drawGuideLine(ctx, hx, dims, colors);
      drawDot(ctx, hx, getY(cOf(yr)), colors.contribColor, colors.cardBg, 4.2);
      drawDot(ctx, hx, getY(gOf(yr)), gOf(yr) < 0 ? colors.lossColor : colors.growthColor, colors.cardBg, 5.2);
    }
  },

  hit(x, _y, dims, a, d) {
    const years = d.tipping.years;
    if (years.length === 0) return null;
    const r = wlthRelX(x, dims);
    if (r === null) return null;
    const ratio = r / dims.plotWidth;
    const targetElapsed = ratio * Math.max(a.plan.horizonYears, 1 / 365);
    let best = 0;
    let bestDist = Infinity;
    for (let i = 0; i < years.length; i++) {
      const dist = Math.abs(years[i]!.elapsedYears - targetElapsed);
      if (dist < bestDist) {
        bestDist = dist;
        best = i;
      }
    }
    return best;
  },

  tooltip(i, a, d) {
    const yr = d.tipping.years[i];
    if (!yr) return '';
    const prevYr = i > 0 ? d.tipping.years[i - 1]! : null;
    const yrDur = prevYr ? yr.elapsedYears - prevYr.elapsedYears : yr.elapsedYears;
    const isPartialYr = yrDur < 0.96;
    const partialMos = Math.max(1, Math.round(yrDur * 12));
    const partialSuffix = isPartialYr ? ` <span class="tip-sub">(${partialMos} mo partial yr)</span>` : '';
    const periodNoun = isPartialYr ? `(${partialMos} mo)` : 'that year';
    const real = a.inputs.showRealDollars;
    const gVal = real ? yr.realGrowth : yr.growth;
    const cVal = real ? yr.realContributed : yr.contributed;
    const bVal = real ? yr.realEndBalance : yr.endBalance;
    const header =
      a.inputs.mode === 'age'
        ? `${formatAge(yr.age)} · ${yr.calendarYear} <span class="tip-sub">Yr ${yr.year}</span>${partialSuffix}`
        : `${yr.calendarYear} · Year ${yr.year}${partialSuffix}`;
    const ratio = cVal > 0 ? gVal / cVal : 0;
    return `
      <div class="tip-header">${header}</div>
      <div class="tip-row ${gVal <= -0.5 ? 'interest' : 'good'}"><span>Market ${gVal <= -0.5 ? 'loss' : 'growth'} ${periodNoun}${real ? " (today's $)" : ''}:</span> <strong>${wlthFormatSignedMoney(gVal, a.inputs.currency)}</strong></div>
      <div class="tip-row plan"><span>Your deposits ${periodNoun}:</span> <strong>${fmtM(a, cVal)}</strong></div>
      ${
        cVal > 0
          ? `<div class="tip-divider"></div><div class="tip-row ${ratio >= 1 ? 'good' : 'muted'}"><span>Growth ÷ Deposits:</span> <strong>${ratio.toFixed(
              2
            )}×</strong></div>`
          : ''
      }
      <div class="tip-row muted"><span>${isPartialYr ? 'Period-end' : 'Year-end'} balance${real ? " (today's $)" : ''}:</span> <strong>${fmtM(a, bVal)}</strong></div>
    `;
  },

  caption(a, d) {
    const cross = d.tipping.crossoverYear;
    const years = d.tipping.years;
    if (years.length === 0) return '';
    // Avoid quoting any partial final year (< 0.96 yr) as a full single year when prior full years exist
    const rawLast = years[years.length - 1]!;
    const prevYr = years.length >= 2 ? years[years.length - 2]! : null;
    const rawLastDur = prevYr !== null ? rawLast.elapsedYears - prevYr.elapsedYears : rawLast.elapsedYears;
    const isPartialFinal = prevYr !== null && rawLastDur < 0.96;
    const lastYr = isPartialFinal ? prevYr : rawLast;
    const lastDur = lastYr === rawLast ? rawLastDur : 1;
    const lastSpanSuffix =
      lastDur < 0.05
        ? ` over ${Math.max(1, Math.round(lastDur * 365.25))} days`
        : lastDur < 0.96
          ? ` over ${Math.max(1, Math.round(lastDur * 12))} mos`
          : '/yr';
    const cur = a.inputs.currency;
    const real = a.inputs.showRealDollars;
    const lastG = real ? lastYr.realGrowth : lastYr.growth;
    const lastC = real ? lastYr.realContributed : lastYr.contributed;
    const activeRate = real ? a.plan.realEffectiveAnnualReturn : a.plan.effectiveAnnualReturn;
    if (cross) {
      const when =
        a.inputs.mode === 'age'
          ? `${formatAge(cross.age)} (${cross.calendarYear})`
          : `${cross.calendarYear} (Year ${cross.year})`;
      const quoteYr = lastYr.year >= cross.year ? lastYr : rawLast;
      const quoteDur = quoteYr === rawLast ? rawLastDur : 1;
      const quoteSpanSuffix =
        quoteDur < 0.05
          ? ` over ${Math.max(1, Math.round(quoteDur * 365.25))} days`
          : quoteDur < 0.96
            ? ` over ${Math.max(1, Math.round(quoteDur * 12))} mos`
            : '/yr';
      const quoteG = real ? quoteYr.realGrowth : quoteYr.growth;
      const quoteC = real ? quoteYr.realContributed : quoteYr.contributed;
      const finalLabel =
        quoteYr === rawLast && isPartialFinal
          ? `the final ${Math.max(1, Math.round(rawLastDur * 12))} mos`
          : isPartialFinal
            ? `Year ${quoteYr.year}`
            : 'the final year';
      const finalRatio =
        quoteC > 0 && quoteYr.year >= cross.year
          ? ` By ${finalLabel}, your money generates ${wlthBold(`${(quoteG / quoteC).toFixed(1)}×`)} your ${
              quoteDur < 0.96 ? 'period' : 'yearly'
            } deposits (${wlthBold(`${wlthFormatSignedMoney(quoteG, cur)}${quoteSpanSuffix}`)}).`
          : '';
      return `At ${wlthBold(when)}, your portfolio's annual investment gains overtake your annual contributions.${finalRatio}`;
    }
    const hasOngoingDeposits = a.plan.totalContributions > 0;
    if (!hasOngoingDeposits) {
      const changePhrase =
        lastG <= -0.5 ? 'comes from market erosion on your starting sum' : 'comes purely from compounding your starting sum';
      return `With zero ongoing deposits, 100% of each period's change ${changePhrase} (${wlthBold(
        `${wlthFormatSignedMoney(lastG, cur)}${lastSpanSuffix}`
      )} in Year ${lastYr.year}).`;
    }
    if (lastG <= -0.5 || activeRate <= 0.05) {
      return `In Year ${lastYr.year}, your portfolio records ${wlthBold(
        wlthFormatSignedMoney(lastG, cur)
      )} alongside ${wlthBold(fmtM(a, lastC))} in deposits — a compounding crossover requires a positive net ${
        real ? 'real ' : ''
      }return.`;
    }
    return `In Year ${lastYr.year}, your investments earn ${wlthBold(
      wlthFormatSignedMoney(lastG, cur)
    )} alongside ${wlthBold(fmtM(a, lastC))} in deposits. Extending your horizon unlocks the compounding crossover.`;
  },

  isClickable: () => false,
  itemCount: (_a, d) => d.tipping.years.length
};

// ---------------------------------------------------------------------------
// 4. Contribution Power Sensitivity Curve (Slide 5 — Click to Apply!)
// ---------------------------------------------------------------------------

export const wlthContributionChart: WlthInsightChart = {
  id: 'contribution',
  height: 264,
  expandedHeight: 430,
  padding: WLTH_DUAL_AXIS_PADDING,

  draw({ ctx, dims, a, d, colors, hover }) {
    const sweep = d.sweep;
    if (!sweep || sweep.points.length === 0) {
      wlthDrawEmptyState(ctx, dims, 'Set a horizon to explore contribution impact.', colors);
      return;
    }

    const real = a.inputs.showRealDollars;
    const pts = sweep.points;
    const maxAmt = Math.max(1, sweep.maxAmount);
    const balOf = (p: (typeof pts)[number]) => (real ? p.realEndingBalance : p.endingBalance);
    const incOf = (p: (typeof pts)[number]) => (real ? p.realMonthlySWR : p.monthlySWR);

    const maxBal = Math.max(1, ...pts.map(balOf));
    const leftTicks = wlthGetNiceTicks(maxBal, 5);
    const maxLeft = wlthLastOf(leftTicks);

    const maxInc = Math.max(1, ...pts.map(incOf));
    const rightTicks = wlthGetNiceTicks(maxInc, 5);
    const maxRight = wlthLastOf(rightTicks);

    const getX = (amt: number) => dims.padding.left + (amt / maxAmt) * dims.plotWidth;
    const getYLeft = (v: number) => dims.padding.top + dims.plotHeight - (v / maxLeft) * dims.plotHeight;
    const getYRight = (v: number) => dims.padding.top + dims.plotHeight - (v / maxRight) * dims.plotHeight;

    wlthDrawMoneyGrid(ctx, dims, colors, leftTicks, maxLeft, a.inputs.currency);

    // Right Y-axis labels (Monthly SWR income)
    ctx.save();
    ctx.font = wlthFont(10.5, 500);
    ctx.textAlign = 'left';
    ctx.fillStyle = colors.contribColor;
    rightTicks.forEach((v) => {
      const y = getYRight(v);
      ctx.fillText(`${wlthCompact(a, v)}/m`, dims.padding.left + dims.plotWidth + 7, y + 4);
    });
    ctx.restore();

    // Bottom X-axis labels
    const freq = WLTH_FREQUENCIES[a.inputs.frequency];
    ctx.save();
    ctx.font = wlthFont(dims.plotWidth < 220 ? 9.5 : 10.5, 500);
    ctx.fillStyle = colors.mutedColor;
    ctx.textAlign = 'center';
    const xTicks = wlthGetNiceTicks(maxAmt, dims.plotWidth < 220 ? 3 : dims.width < 460 ? 4 : 6);
    const maxTickW = Math.max(32, dims.plotWidth / Math.max(2, xTicks.length));
    xTicks.forEach((v) => {
      if (v > maxAmt * 1.001) return;
      ctx.fillText(`${wlthCompact(a, v)}${freq.shortLabel}`, getX(v), dims.padding.top + dims.plotHeight + 22, maxTickW);
    });
    ctx.restore();

    // Soft area fill under ending wealth curve
    ctx.beginPath();
    pts.forEach((p, idx) => {
      const x = getX(p.amount);
      const y = getYLeft(balOf(p));
      if (idx === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    });
    ctx.lineTo(getX(wlthLastOf(pts).amount), dims.padding.top + dims.plotHeight);
    ctx.lineTo(getX(pts[0]!.amount), dims.padding.top + dims.plotHeight);
    ctx.closePath();
    const grad = ctx.createLinearGradient(0, dims.padding.top, 0, dims.padding.top + dims.plotHeight);
    grad.addColorStop(0, colors.growthTop);
    grad.addColorStop(1, colors.growthBottom);
    ctx.fillStyle = grad;
    ctx.fill();

    // Secondary dashed curve: Monthly SWR income
    strokePolyline(
      ctx,
      pts.map((p) => [getX(p.amount), getYRight(incOf(p))]),
      colors.contribColor,
      1.8,
      [5, 4]
    );

    // Primary solid curve: Ending wealth
    strokePolyline(
      ctx,
      pts.map((p) => [getX(p.amount), getYLeft(balOf(p))]),
      colors.growthColor,
      2.8
    );

    // Subtle node markers
    pts.forEach((p, idx) => {
      if (idx === hover || p.isCurrent) return;
      drawDot(ctx, getX(p.amount), getYLeft(balOf(p)), colors.growthColor, colors.cardBg, 3.2);
    });

    // "You" current position marker
    const cur = pts[sweep.currentIndex];
    if (cur) {
      const cx = getX(cur.amount);
      const cy = getYLeft(balOf(cur));
      drawGuideLine(ctx, cx, dims, colors);
      drawDot(ctx, cx, cy, colors.contribColor, colors.cardBg, 5.5);
      wlthDrawPill(
        ctx,
        `You (${wlthCompact(a, cur.amount)}${freq.shortLabel})`,
        cx,
        Math.max(dims.padding.top + 18, cy - 12),
        colors.contribColor,
        colors.isDark ? '#090b10' : '#ffffff',
        dims
      );
    }

    // Hover highlight
    if (hover !== null && pts[hover]) {
      const hp = pts[hover]!;
      const hx = getX(hp.amount);
      drawGuideLine(ctx, hx, dims, colors);
      drawDot(ctx, hx, getYRight(incOf(hp)), colors.contribColor, colors.cardBg, 4.2);
      drawDot(ctx, hx, getYLeft(balOf(hp)), colors.growthColor, colors.cardBg, 6);
    }
  },

  hit(x, _y, dims, _a, d) {
    const sweep = d.sweep;
    if (!sweep || sweep.points.length === 0) return null;
    const r = wlthRelX(x, dims);
    if (r === null) return null;
    const targetAmt = (r / dims.plotWidth) * sweep.maxAmount;
    let best = 0;
    let bestDist = Infinity;
    sweep.points.forEach((p, idx) => {
      const dist = Math.abs(p.amount - targetAmt);
      if (dist < bestDist) {
        bestDist = dist;
        best = idx;
      }
    });
    return best;
  },

  tooltip(i, a, d) {
    const p = d.sweep?.points[i];
    if (!p) return '';
    const real = a.inputs.showRealDollars;
    const freq = WLTH_FREQUENCIES[a.inputs.frequency];
    const bal = real ? p.realEndingBalance : p.endingBalance;
    const inc = real ? p.realMonthlySWR : p.monthlySWR;
    const curPt = d.sweep?.points[d.sweep.currentIndex];
    const curBal = curPt
      ? real
        ? curPt.realEndingBalance
        : curPt.endingBalance
      : real
        ? a.plan.realEndingBalance
        : a.plan.endingBalance;
    const diff = bal - curBal;
    const flatBadge = d.sweep?.overridesAgeSteps ? ' · flat' : '';
    return `
      <div class="tip-header">${fmtM(a, p.amount)} ${freq.noun} <span class="tip-sub">(${fmtM(a, p.annualAmount)}/yr${flatBadge})</span></div>
      <div class="tip-row good"><span>Ending portfolio${real ? " (today's $)" : ''}:</span> <strong>${fmtM(a, bal)}</strong></div>
      <div class="tip-row plan"><span>${a.inputs.safeWithdrawalRate}% monthly income:</span> <strong>${fmtM(a, inc)}/mo</strong></div>
      <div class="tip-row muted"><span>Total deposited${real ? " (today's $)" : ''}:</span> <strong>${fmtM(a, real ? p.realTotalInvested : p.totalInvested)}</strong></div>
      ${
        !p.isCurrent && Math.abs(diff) >= 10
          ? `<div class="tip-divider"></div><div class="tip-row ${diff > 0 ? 'good' : 'interest'}"><span>vs. Current ${d.sweep?.overridesAgeSteps ? 'base' : 'plan'}:</span> <strong>${formatSignedCompactMoney(
              diff,
              a.inputs.currency
            )}</strong></div>`
          : ''
      }
      ${wlthTipCta(
        p.isCurrent
          ? d.sweep?.overridesAgeSteps
            ? 'Your current base deposit (shown flat without age step-ups)'
            : 'Your current contribution level'
          : `Click point to set ${d.sweep?.overridesAgeSteps ? 'flat ' : ''}contribution to ${fmtM(a, p.amount)}${freq.shortLabel}`
      )}
    `;
  },

  caption(a, d) {
    const sweep = d.sweep;
    if (!sweep || sweep.points.length < 2) return '';
    const real = a.inputs.showRealDollars;
    const freq = WLTH_FREQUENCIES[a.inputs.frequency];
    const p0 = sweep.points[0]!;
    const pLast = wlthLastOf(sweep.points);
    const bal0 = real ? p0.realEndingBalance : p0.endingBalance;
    const balLast = real ? pLast.realEndingBalance : pLast.endingBalance;
    const perUnit = pLast.amount > 0 ? (balLast - bal0) / pLast.amount : 0;
    const stepAmt = freq.id === 'yearly' ? 1000 : freq.id === 'monthly' ? 100 : freq.id === 'bi-weekly' ? 50 : 25;
    const extraWealth = perUnit * stepAmt;
    const lensSuffix = real ? " in today's dollars" : '';
    const flatNote = sweep.overridesAgeSteps
      ? ' (shown for flat deposits without age step-ups; clicking a point switches off age step-ups)'
      : '';
    return `Every extra ${wlthBold(`${fmtM(a, stepAmt)}${freq.shortLabel}`)} adds ${wlthBold(
      fmtM(a, extraWealth)
    )}${lensSuffix} to your ending fortune over ${formatYearsShort(a.plan.horizonYears)}${flatNote}. Click any point on the curve to apply it.`;
  },

  isClickable: (_a, d) => d.sweep !== null && d.sweep.points.length > 0,
  itemCount: (_a, d) => (d.sweep ? d.sweep.points.length : 0),

  apply(i, a, d) {
    const p = d.sweep?.points[i];
    if (!p || p.isCurrent) return null;
    const freq = WLTH_FREQUENCIES[a.inputs.frequency];
    const overridesAge = Boolean(d.sweep?.overridesAgeSteps);
    return {
      patch: overridesAge ? { contributionAmount: p.amount, ageStepEnabled: false } : { contributionAmount: p.amount },
      message: overridesAge
        ? `Flat contribution set to ${fmtM(a, p.amount)} ${freq.noun} (age step-ups turned off)`
        : `Contribution set to ${fmtM(a, p.amount)} ${freq.noun}`
    };
  }
};

export const wlthComputeSignedAxisScale = (
  rawPos: number,
  minNeg: number
): { hasNeg: boolean; ticks: number[]; maxY: number; minY: number; totalSpan: number } => {
  const safePos = Math.max(0, rawPos);
  const safeNeg = Math.min(0, minNeg);
  const hasNeg = safeNeg < -0.5;
  if (!hasNeg) {
    const posTicks = wlthGetNiceTicks(Math.max(1, safePos), 5);
    const maxY = posTicks[posTicks.length - 1]!;
    return { hasNeg: false, ticks: posTicks, maxY, minY: 0, totalSpan: Math.max(1, maxY) };
  }
  const absNeg = Math.abs(safeNeg);
  const combined = Math.max(1, safePos + absNeg);
  // Single unified nice step anchored at 0 prevents positive & negative tick labels from colliding
  const probe = wlthGetNiceTicks(combined, 5);
  const step = probe.length >= 2 ? probe[1]! - probe[0]! : Math.max(1, combined / 4);
  const posCount = safePos > 0.5 ? Math.ceil(safePos / step) : 0;
  const negCount = Math.max(1, Math.ceil(absNeg / step));
  const maxY = posCount * step;
  const minY = -negCount * step;
  const ticks: number[] = [];
  for (let k = -negCount; k <= posCount; k++) {
    ticks.push(Math.round(k * step * 1e6) / 1e6);
  }
  const totalSpan = Math.max(1, maxY - minY);
  return { hasNeg: true, ticks, maxY, minY, totalSpan };
};

// ---------------------------------------------------------------------------
// 5. Market Scenarios & Authentic S&P 500 (1928–2024) Historical Envelope (Slide 6)
// ---------------------------------------------------------------------------

export const wlthScenariosChart: WlthInsightChart = {
  id: 'scenarios',
  height: 264,
  expandedHeight: 430,
  padding: WLTH_DEFAULT_PADDING,

  draw({ ctx, dims, a, d, colors, hover }) {
    const { curves, historical } = d.scenarios;
    if (curves.length === 0) {
      wlthDrawEmptyState(ctx, dims, 'Enter a wealth plan to compare market scenarios.', colors);
      return;
    }

    const totalYears = Math.max(1, a.plan.years.length);
    const maxHorizon = Math.max(1e-6, a.plan.horizonYears);
    const elapsedAt = (idx: number) => (idx === 0 ? 0 : a.plan.years[Math.min(idx - 1, a.plan.years.length - 1)]!.elapsedYears);
    let maxVal = 1;
    curves.forEach((c) => {
      for (const v of c.balances) {
        if (v > maxVal) maxVal = v;
      }
    });
    if (historical) {
      const histPeak = Math.max(...historical.p90);
      // Cap historical p90 so extreme outliers never squash user's main curves excessively
      maxVal = Math.max(maxVal, Math.min(histPeak, maxVal * 1.45));
    }

    const ticks = wlthGetNiceTicks(maxVal, 5);
    const maxY = wlthLastOf(ticks);
    const getX = (yrIdx: number) => dims.padding.left + (elapsedAt(yrIdx) / maxHorizon) * dims.plotWidth;
    // Do not flatten P90 outliers onto a false plateau; clip the envelope to the plot rectangle instead
    const getY = (v: number) => dims.padding.top + dims.plotHeight - (Math.max(0, v) / maxY) * dims.plotHeight;

    wlthDrawMoneyGrid(ctx, dims, colors, ticks, maxY, a.inputs.currency);
    drawHorizonAxis(ctx, dims, colors, a, a.plan.horizonYears);

    // 1. Authentic S&P 500 10th–90th Percentile Historical Envelope (1928–2024)
    if (historical && historical.p10.length > 1) {
      const n = historical.p10.length - 1;
      ctx.save();
      ctx.beginPath();
      ctx.rect(dims.padding.left, dims.padding.top, dims.plotWidth, dims.plotHeight);
      ctx.clip();
      ctx.beginPath();
      for (let i = 0; i <= n; i++) {
        const x = getX(i);
        const y = getY(historical.p90[i]!);
        if (i === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      }
      for (let i = n; i >= 0; i--) {
        ctx.lineTo(getX(i), getY(historical.p10[i]!));
      }
      ctx.closePath();
      ctx.fillStyle = colors.histBandFill;
      ctx.fill();

      // Subtle dashed boundary strokes for P10 and P90
      strokePolyline(
        ctx,
        historical.p90.map((v, i) => [getX(i), getY(v)]),
        colors.histBandStroke,
        1,
        [3, 4]
      );
      strokePolyline(
        ctx,
        historical.p10.map((v, i) => [getX(i), getY(v)]),
        colors.histBandStroke,
        1,
        [3, 4]
      );
      ctx.restore();
    }

    // 2. Multi-rate scenario curves
    const colorForCurve = (id: string, isCurrent: boolean): string => {
      if (isCurrent) return colors.growthColor;
      if (id === 'hysa') return colors.baselineColor;
      if (id === 'conservative') return colors.warnColor;
      if (id === 'balanced') return colors.cyanColor;
      if (id === 'sp500') return colors.contribColor;
      if (id === 'optimistic') return colors.pinnedColor;
      return colors.contribColor;
    };

    curves.forEach((c) => {
      const pts: Array<[number, number]> = c.balances.map((v, idx) => [getX(idx), getY(v)]);
      const col = colorForCurve(c.id, c.isCurrent);
      strokePolyline(ctx, pts, col, c.isCurrent ? 3 : 1.7, c.id === 'hysa' && !c.isCurrent ? [4, 4] : []);
    });

    // Right-edge compact rate labels for the top & current curves (non-colliding)
    if (dims.width >= 440) {
      const usedYs: number[] = [];
      const sortedCurves = curves.slice().sort((x, z) => wlthLastOf(z.balances) - wlthLastOf(x.balances));
      sortedCurves.forEach((c) => {
        const yEnd = getY(wlthLastOf(c.balances));
        if (usedYs.some((uy) => Math.abs(uy - yEnd) < 15)) return;
        usedYs.push(yEnd);
        ctx.save();
        ctx.font = wlthFont(10, c.isCurrent ? 700 : 600);
        ctx.fillStyle = colorForCurve(c.id, c.isCurrent);
        ctx.textAlign = 'right';
        const label = `${c.rate}%`;
        ctx.fillText(label, dims.padding.left + dims.plotWidth - 4, Math.max(dims.padding.top + 11, yEnd - 4));
        ctx.restore();
      });
    }

    // Hover crosshair + dots
    if (hover !== null) {
      const idx = Math.max(0, Math.min(totalYears, hover));
      const hx = getX(idx);
      drawGuideLine(ctx, hx, dims, colors);
      curves.forEach((c) => {
        const val = c.balances[Math.min(idx, c.balances.length - 1)]!;
        drawDot(ctx, hx, getY(val), colorForCurve(c.id, c.isCurrent), colors.cardBg, c.isCurrent ? 5.2 : 3.6);
      });
    }
  },

  hit(x, _y, dims, a, d) {
    if (d.scenarios.curves.length === 0) return null;
    const r = wlthRelX(x, dims);
    if (r === null) return null;
    const maxHorizon = Math.max(1e-6, a.plan.horizonYears);
    const targetElapsed = (r / dims.plotWidth) * maxHorizon;
    let bestIdx = 0;
    let bestDist = Math.abs(targetElapsed);
    for (let i = 0; i < a.plan.years.length; i++) {
      const dist = Math.abs(a.plan.years[i]!.elapsedYears - targetElapsed);
      if (dist <= bestDist) {
        bestDist = dist;
        bestIdx = i + 1;
      }
    }
    return bestIdx;
  },

  tooltip(i, a, d) {
    const { curves, historical } = d.scenarios;
    if (curves.length === 0) return '';
    const totalYears = a.plan.years.length;
    const idx = Math.max(0, Math.min(totalYears, i));
    const yr = idx === 0 ? null : a.plan.years[idx - 1];
    const header =
      idx === 0
        ? a.inputs.mode === 'age'
          ? `Start · ${formatAge(a.inputs.startAge)}`
          : `Start · ${a.plan.startDate.getFullYear()}`
        : a.inputs.mode === 'age'
          ? `${formatAge(yr!.age)} · ${yr!.calendarYear} <span class="tip-sub">Yr ${yr!.year}</span>`
          : `${yr!.calendarYear} · Year ${yr!.year}`;

    const rowsHtml = curves
      .slice()
      .reverse()
      .map((c) => {
        const val = c.balances[Math.min(idx, c.balances.length - 1)]!;
        const cls = c.isCurrent ? 'good highlight' : c.id === 'hysa' ? 'muted' : '';
        return `<div class="tip-row ${cls}"><span>${c.label}:</span> <strong>${fmtM(a, val)}</strong></div>`;
      })
      .join('');

    let histHtml = '';
    const realInfNote =
      a.inputs.showRealDollars && a.inputs.inflationRate > 0 ? ` (${a.inputs.inflationRate}% inf.)` : '';
    if (historical && idx > 0 && idx < historical.p50.length) {
      histHtml = `
        <div class="tip-divider"></div>
        <div class="tip-row muted"><span>S&P 1928–2024 median${realInfNote}:</span> <strong>${fmtM(a, historical.p50[idx]!)}</strong></div>
        <div class="tip-row muted"><span>10th–90th pct band:</span> <strong>${wlthCompact(a, historical.p10[idx]!)} – ${wlthCompact(a, historical.p90[idx]!)}</strong></div>
      `;
    } else if (historical && idx >= historical.p50.length) {
      histHtml = `
        <div class="tip-divider"></div>
        <div class="tip-row muted"><span>S&P 1928–2024 band:</span> <strong>Shown through Yr ${historical.horizonYears}</strong></div>
      `;
    }

    return `<div class="tip-header">${header}</div>${rowsHtml}${histHtml}`;
  },

  caption(a, d) {
    const { curves, historical } = d.scenarios;
    if (curves.length === 0) return '';
    const c6 = curves.find((c) => c.id === 'conservative');
    const cSp = curves.find((c) => c.id === 'sp500');
    const real = a.inputs.showRealDollars;
    const v6 = c6 ? (real ? c6.realEndingBalance : c6.endingBalance) : 0;
    const vSp = cSp ? (real ? cSp.realEndingBalance : cSp.endingBalance) : 0;
    let histPart = '';
    if (historical) {
      const coveredRounded = Math.round(historical.coveredYears * 10) / 10;
      const spanLabel =
        Math.abs(historical.coveredYears - historical.horizonYears) > 0.05
          ? `${coveredRounded % 1 === 0 ? coveredRounded.toFixed(0) : coveredRounded.toFixed(1)}-year`
          : `${historical.horizonYears}-year`;
      const partialNote =
        historical.coveredYears < a.plan.horizonYears - 0.05
          ? ` (first ${historical.horizonYears} full years)`
          : '';
      const deflNote =
        real && a.inputs.inflationRate > 0
          ? ` — nominal returns deflated at your ${a.inputs.inflationRate}%/yr inflation assumption`
          : '';
      histPart = ` Across ${wlthBold(`${historical.windowCount}`)} ${spanLabel} S&P 500 historical periods (1928–2024${partialNote}${deflNote}), median wealth reached ${wlthBold(
        fmtM(a, wlthLastOf(historical.p50))
      )}.`;
    }
    const lensSuffix = real ? " (in today's dollars)" : '';
    return `Small return shifts compound massively${lensSuffix}: ${wlthBold('6%')} yields ${wlthBold(wlthCompact(a, v6))} vs. ${wlthBold(
      '10.2% S&P 500'
    )} at ${wlthBold(wlthCompact(a, vSp))}.${histPart}`;
  },

  isClickable: () => false,
  itemCount: (a) => a.plan.years.length + 1
};

export const WLTH_INSIGHT_CHARTS: Record<string, WlthInsightChart> = {
  waiting: wlthWaitingChart,
  strategies: wlthStrategiesChart,
  tipping: wlthTippingChart,
  contribution: wlthContributionChart,
  scenarios: wlthScenariosChart
};
