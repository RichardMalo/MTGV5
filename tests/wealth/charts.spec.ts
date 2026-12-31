import { describe, expect, it } from 'vitest';
import { WLTH_DEFAULT_INPUTS } from '../../wealth/src/core/presets.js';
import { analyzeWealth } from '../../wealth/src/core/wealth.js';
import { drawHorizonAxis, wlthGetNiceTicks, wlthGetThemeColors } from '../../wealth/src/charts/chart-utils.js';
import { WLTH_INSIGHT_CHARTS, wlthComputeInsights, wlthComputeSignedAxisScale } from '../../wealth/src/charts/insight-charts.js';

describe('TrueWealth Chart Utilities & Insight Definitions', () => {
  const analysis = analyzeWealth(WLTH_DEFAULT_INPUTS);
  const insights = wlthComputeInsights(analysis);

  it('generates clean monotonic nice ticks covering max value', () => {
    for (const maxVal of [100, 12_500, 480_000, 3_062_000, 28_500_000]) {
      const ticks = wlthGetNiceTicks(maxVal, 5);
      expect(ticks[0]).toBe(0);
      expect(ticks[ticks.length - 1]!).toBeGreaterThanOrEqual(maxVal);
      for (let i = 1; i < ticks.length; i++) {
        expect(ticks[i]!).toBeGreaterThan(ticks[i - 1]!);
      }
    }
  });

  it('provides complete light theme colors in non-DOM test runtime', () => {
    const colors = wlthGetThemeColors();
    expect(colors.isDark).toBe(false);
    expect(colors.growthColor).toMatch(/^#/);
    expect(colors.contribColor).toMatch(/^#/);
  });

  it('produces valid captions, tooltips, hit-testing, and apply actions for all 5 insight charts', () => {
    const dims = {
      width: 640,
      height: 264,
      padding: { top: 22, right: 20, bottom: 38, left: 66 },
      plotWidth: 554,
      plotHeight: 204
    };

    for (const [id, chart] of Object.entries(WLTH_INSIGHT_CHARTS)) {
      const caption = chart.caption(analysis, insights);
      expect(caption.length, `${id} caption`).toBeGreaterThan(15);

      const hitIdx = chart.hit(dims.padding.left + dims.plotWidth * 0.5, dims.padding.top + 60, dims, analysis, insights);
      expect(hitIdx, `${id} mid-canvas hit`).not.toBeNull();

      const tip = chart.tooltip(hitIdx!, analysis, insights);
      expect(tip, `${id} tooltip`).toContain('tip-header');
    }

    // Strategies click-to-apply returns a patch for non-current items
    const nonCurrentIdx = insights.strategies.findIndex((s) => !s.isCurrent && !s.isApplied);
    expect(nonCurrentIdx).toBeGreaterThanOrEqual(0);
    const stratAction = WLTH_INSIGHT_CHARTS.strategies.apply!(nonCurrentIdx, analysis, insights);
    expect(stratAction).not.toBeNull();
    expect(stratAction!.patch).toBeTruthy();

    // Contribution curve click-to-apply returns contribution patch for non-current index
    const otherContribIdx = insights.sweep!.points.findIndex((p) => !p.isCurrent);
    const contribAction = WLTH_INSIGHT_CHARTS.contribution.apply!(otherContribIdx, analysis, insights);
    expect(contribAction).not.toBeNull();
    expect(contribAction!.patch.contributionAmount).toBe(insights.sweep!.points[otherContribIdx]!.amount);
  });

  it('generates distinct negative Y-axis ticks without $0/$1 overlap on negative-return $0-contribution portfolios and discloses flat Deposits sweep under active Age Step-Ups', () => {
    const bearZeroContrib = analyzeWealth({
      ...WLTH_DEFAULT_INPUTS,
      startingSum: 100_000,
      contributionAmount: 0,
      annualReturn: -10,
      feeRate: 0,
      inflationRate: 0
    });
    const years = bearZeroContrib.plan.years;
    const rawPos = Math.max(0, ...years.map((y) => Math.max(0, y.contributed) + Math.max(0, y.growth)));
    const minNeg = Math.min(0, ...years.map((y) => Math.min(0, y.growth)));
    expect(rawPos).toBe(0);
    expect(minNeg).toBeLessThan(-1000);

    const scale = wlthComputeSignedAxisScale(rawPos, minNeg);
    expect(scale.hasNeg).toBe(true);
    expect(scale.maxY).toBe(0);
    expect(scale.minY).toBeLessThanOrEqual(minNeg);
    expect(scale.ticks).not.toContain(1);
    expect(scale.ticks[scale.ticks.length - 1]).toBe(0);
    expect(scale.ticks.length).toBeGreaterThanOrEqual(3);
    // Strictly increasing with zero duplicate ticks
    for (let i = 1; i < scale.ticks.length; i++) {
      expect(scale.ticks[i]!).toBeGreaterThan(scale.ticks[i - 1]!);
    }

    // Also verify P1-14 caption & toast disclose flat deposits when Age Step-Ups override startAge
    const steppedAtStart = analyzeWealth({
      ...WLTH_DEFAULT_INPUTS,
      startAge: 30,
      endAge: 65,
      contributionAmount: 250,
      ageStepEnabled: true,
      ageStepMilestones: [{ age: 25, amount: 600 }, { age: 40, amount: 1500 }]
    });
    const steppedInsights = wlthComputeInsights(steppedAtStart);
    const caption = WLTH_INSIGHT_CHARTS.contribution.caption(steppedAtStart, steppedInsights);
    expect(caption).toContain('without age step-ups');
    const clickIdx = steppedInsights.sweep!.points.findIndex((p) => !p.isCurrent);
    const action = WLTH_INSIGHT_CHARTS.contribution.apply!(clickIdx, steppedAtStart, steppedInsights)!;
    expect(action.patch.ageStepEnabled).toBe(false);
    expect(action.message).toContain('age step-ups turned off');
  });

  it('scales Date-mode Growth X-axis labels cleanly across maxYears when Pinned Plan A has a longer horizon (P1-6)', () => {
    const planB = analyzeWealth({
      ...WLTH_DEFAULT_INPUTS,
      mode: 'date',
      startDate: '2026-01-01',
      endDate: '2036-01-01' // 10-year Plan B compared against a 30-year pinned Plan A (2056)
    });
    const dims = {
      width: 640,
      height: 264,
      padding: { top: 22, right: 20, bottom: 38, left: 66 },
      plotWidth: 554,
      plotHeight: 204
    };
    const colors = wlthGetThemeColors();

    const recordTicks = (maxYears: number) => {
      const labels: Array<{ text: string; x: number }> = [];
      const mockCtx = {
        save() {},
        restore() {},
        fillStyle: '',
        font: '',
        textAlign: 'center',
        fillText(text: string, x: number) {
          labels.push({ text, x });
        }
      } as unknown as CanvasRenderingContext2D;
      drawHorizonAxis(mockCtx, dims, colors, planB, maxYears);
      return labels;
    };

    const pinnedTicks = recordTicks(30);
    const texts30 = pinnedTicks.map((l) => l.text);
    expect(texts30[0]).toBe('2026');
    expect(texts30[texts30.length - 1]).toBe('2056');
    expect(texts30).toContain('2036');
    expect(texts30).not.toContain('2029');

    // Without a longer pinned plan (maxYears === planB.plan.horizonYears), axis still ends cleanly at 2036
    const unpinnedTicks = recordTicks(planB.plan.horizonYears);
    expect(unpinnedTicks[0]!.text).toBe('2026');
    expect(unpinnedTicks[unpinnedTicks.length - 1]!.text).toBe('2036');
  });

  it('discloses flat-inflation deflation on S&P 500 scenarios, guards partial final years, and fixes negative-return captions (W3, W8, W9)', () => {
    // W3a & W3c: Real-dollar S&P 500 caption discloses user inflation assumption & fractional span
    const realFrac = analyzeWealth({
      ...WLTH_DEFAULT_INPUTS,
      mode: 'date',
      startDate: '2026-01-01',
      endDate: '2036-10-01', // 10.75 years
      inflationRate: 3.0,
      showRealDollars: true
    });
    const realInsights = wlthComputeInsights(realFrac);
    const scCaption = WLTH_INSIGHT_CHARTS.scenarios.caption(realFrac, realInsights);
    expect(scCaption).toContain('deflated at your 3%/yr inflation assumption');
    expect(scCaption).toContain('10.8-year');
    expect(scCaption).not.toContain('11-year');

    // W8: 20.5-year plan Tipping Point caption quotes full Year 20 instead of 6-month Year 21 as "/yr"
    const halfYrEnd = analyzeWealth({
      ...WLTH_DEFAULT_INPUTS,
      mode: 'date',
      startDate: '2026-01-01',
      endDate: '2046-07-01',
      startingSum: 10_000,
      contributionAmount: 250,
      annualReturn: 10.2
    });
    const halfInsights = wlthComputeInsights(halfYrEnd);
    const tipCap = WLTH_INSIGHT_CHARTS.tipping.caption(halfYrEnd, halfInsights);
    expect(tipCap).toContain('By Year 20');

    // W9: Negative-return Cost of Waiting & Tipping Point captions do not claim compounding growth
    const bear = analyzeWealth({
      ...WLTH_DEFAULT_INPUTS,
      startingSum: 10_000,
      contributionAmount: 250,
      annualReturn: -5,
      feeRate: 0,
      inflationRate: 0
    });
    const bearInsights = wlthComputeInsights(bear);
    expect(WLTH_INSIGHT_CHARTS.waiting.caption(bear, bearInsights)).toContain('negative returns');
    expect(WLTH_INSIGHT_CHARTS.tipping.caption(bear, bearInsights)).toContain('requires a positive');
  });

  it('uses unified step on signed Y-axis, fixes real-negative Cost of Waiting & partial-final-year Tipping captions, and formats sub-month sweep horizons', () => {
    // 1. P1-4: Unified nice step anchored at 0 keeps all positive and negative ticks evenly spaced (zero collisions)
    const mixedScale = wlthComputeSignedAxisScale(10_000, -500);
    expect(mixedScale.hasNeg).toBe(true);
    expect(mixedScale.ticks).toContain(0);
    const step = mixedScale.ticks[1]! - mixedScale.ticks[0]!;
    expect(step).toBeGreaterThan(0);
    for (let i = 1; i < mixedScale.ticks.length; i++) {
      expect(mixedScale.ticks[i]! - mixedScale.ticks[i - 1]!).toBeCloseTo(step, 4);
    }

    // 2. P1-3: Positive nominal (+2%) with higher inflation (3%) & $0 deposits does NOT blame "fewer deposits — negative returns erode"
    const inflationDrag = analyzeWealth({
      ...WLTH_DEFAULT_INPUTS,
      startAge: 25,
      endAge: 55,
      startingSum: 50_000,
      contributionAmount: 0,
      annualReturn: 2,
      feeRate: 0,
      inflationRate: 3,
      showRealDollars: true
    });
    const infInsights = wlthComputeInsights(inflationDrag);
    const waitCap = WLTH_INSIGHT_CHARTS.waiting.caption(inflationDrag, infInsights);
    expect(waitCap).not.toContain('only because fewer deposits are made');
    expect(waitCap).not.toContain('negative returns erode');

    // 3. P2-7: Tipping Point crossover in partial final year never travels backwards in time or quotes < 1.0x
    const partialCross = analyzeWealth({
      ...WLTH_DEFAULT_INPUTS,
      mode: 'date',
      startDate: '2026-01-01',
      endDate: '2035-09-01', // ~9.67 yrs, crossover occurs in partial Year 10
      startingSum: 0,
      contributionAmount: 500,
      annualReturn: 10,
      feeRate: 0,
      inflationRate: 0
    });
    const partialCrossInsights = wlthComputeInsights(partialCross);
    if (partialCrossInsights.tipping.crossoverYear) {
      const tipCap = WLTH_INSIGHT_CHARTS.tipping.caption(partialCross, partialCrossInsights);
      const ratioMatch = tipCap.match(/generates <strong>([\d.]+)×<\/strong>/);
      if (ratioMatch) {
        expect(Number(ratioMatch[1])).toBeGreaterThanOrEqual(1.0);
      }
    }

    // 4. P3-15: Sub-month Contribution Power Curve caption uses formatYearsShort (never "0.0 years")
    const subMonthSweep = analyzeWealth({
      ...WLTH_DEFAULT_INPUTS,
      mode: 'date',
      startDate: '2026-01-01',
      endDate: '2026-01-16',
      startingSum: 1_000,
      contributionAmount: 250
    });
    const sweepCap = WLTH_INSIGHT_CHARTS.contribution.caption(subMonthSweep, wlthComputeInsights(subMonthSweep));
    expect(sweepCap).not.toContain('0.0 years');
    expect(sweepCap).toContain('days');
  });
});
