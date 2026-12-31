import { describe, expect, it } from 'vitest';
import {
  baselineBalanceAtYears,
  buildBalanceHighlightLabel,
  computeHighlightEnvelope,
  formatCompactMoney,
  getNiceTicks,
  getThemeColors,
  scheduleBalanceAtYears,
  setPrintLightMode
} from '../src/charts/mortgage-charts.js';
import {
  computeExtraTriAxisGeometry,
  mtgComputeInsights,
  formatCompactYears,
  MTG_INSIGHT_CHARTS
} from '../src/charts/insight-charts.js';
import { analyzeMortgage } from '../src/core/mortgage.js';
import { mtgBuildMilestones } from '../src/core/scenarios.js';

describe('Chart Utilities', () => {
  describe('getNiceTicks', () => {
    it('generates friendly round ticks for $800,000', () => {
      const ticks = getNiceTicks(800_000, 5);
      expect(ticks.length).toBeGreaterThanOrEqual(4);
      expect(ticks[0]).toBe(0);
      expect(ticks[ticks.length - 1]).toBeGreaterThanOrEqual(800_000);
      // Ticks should be evenly spaced
      const diff = ticks[1]! - ticks[0]!;
      for (let i = 1; i < ticks.length; i++) {
        expect(ticks[i]! - ticks[i - 1]!).toBe(diff);
      }
    });

    it('generates friendly round ticks for $60,000 cash flow', () => {
      const ticks = getNiceTicks(60_000, 5);
      expect(ticks[0]).toBe(0);
      expect(ticks[ticks.length - 1]).toBeGreaterThanOrEqual(60_000);
    });

    it('handles zero or negative max value', () => {
      const ticks = getNiceTicks(0);
      expect(ticks).toEqual([0]);
    });

    it('produces strictly increasing unique ticks even for very small max values (< 4)', () => {
      const ticks = getNiceTicks(2, 5);
      expect(ticks.length).toBeGreaterThanOrEqual(2);
      for (let i = 1; i < ticks.length; i++) {
        expect(ticks[i]!).toBeGreaterThan(ticks[i - 1]!);
      }
    });
  });

  describe('formatCompactMoney', () => {
    it('formats values in k and M', () => {
      expect(formatCompactMoney(0, 'CA')).toBe('$0');
      expect(formatCompactMoney(20_000, 'CA')).toBe('$20k');
      expect(formatCompactMoney(10_010, 'CA')).toBe('$10k');
      expect(formatCompactMoney(999_950, 'CA')).toBe('$1M');
      expect(formatCompactMoney(200_000, 'US')).toBe('$200k');
      expect(formatCompactMoney(1_000_000, 'CA')).toBe('$1M');
      expect(formatCompactMoney(1_500_000, 'UK')).toBe('£1.5M');
      expect(formatCompactMoney(-20_000, 'CA')).toBe('−$20k');
      expect(formatCompactMoney(-1_500_000, 'UK')).toBe('−£1.5M');
      expect(formatCompactMoney(-0.1, 'CA')).toBe('$0');
      expect(formatCompactMoney(999.6, 'CA')).toBe('$1k');
    });
  });

  describe('getThemeColors & setPrintLightMode', () => {
    it('returns a complete theme palette structure', () => {
      const colors = getThemeColors();
      expect(colors).toHaveProperty('textColor');
      expect(colors).toHaveProperty('mutedColor');
      expect(colors).toHaveProperty('gridColor');
      expect(colors).toHaveProperty('cardBg');
      expect(colors).toHaveProperty('accentColor');
      expect(colors).toHaveProperty('extraColor');
      expect(colors).toHaveProperty('principalColor');
      expect(colors).toHaveProperty('interestColor');
      expect(colors).toHaveProperty('baselineColor');
    });

    it('provides distinct palettes across all 5 luminance scales and pure white in print mode', () => {
      const s1 = getThemeColors(1);
      const s2 = getThemeColors(2);
      const s3 = getThemeColors(3);
      const s4 = getThemeColors(4);
      const s5 = getThemeColors(5);

      expect(s1.isDark).toBe(false);
      expect(s1.cardBg).toBe('#ffffff');
      expect(s2.isDark).toBe(false);
      expect(s2.cardBg).toBe('#dfe1e4');
      expect(s3.isDark).toBe(false);
      expect(s3.cardBg).toBe('#b4b8c0');
      expect(s4.isDark).toBe(true);
      expect(s4.cardBg).toBe('#3c4252');
      expect(s5.isDark).toBe(true);
      expect(s5.cardBg).toBe('#11141c');

      // Default screen light resolves to Scale 2 (Pietra)
      const defaultScreen = getThemeColors();
      expect(defaultScreen.level).toBe(2);
      expect(defaultScreen.cardBg).toBe('#dfe1e4');

      // Print mode always returns pristine white paper output regardless of active scale
      setPrintLightMode(true);
      try {
        const colors = getThemeColors(5);
        expect(colors.isDark).toBe(false);
        expect(colors.cardBg).toBe('#ffffff');
        expect(colors.textColor).toBe('#0f172a');
      } finally {
        setPrintLightMode(false);
      }
    });
  });

  describe('INSIGHT_CHARTS itemCount & tooltips', () => {
    it('provides keyboard itemCount for all 5 insight charts and warns on cap-exceeding strategies', () => {
      const ukAnalysis = analyzeMortgage({
        country: 'UK',
        homePrice: 500_000,
        downPayment: 100_000,
        annualRate: 8,
        amortizationYears: 20,
        frequency: 'monthly'
      });
      const data = mtgComputeInsights(ukAnalysis);

      Object.values(MTG_INSIGHT_CHARTS).forEach((chart) => {
        expect(chart.itemCount).toBeDefined();
        const count = chart.itemCount!(ukAnalysis, data);
        expect(count).toBeGreaterThan(0);
      });

      const overCapIdx = data.strategies.findIndex((s) => s.exceedsCap);
      expect(overCapIdx).toBeGreaterThanOrEqual(0);
      const tipHtml = MTG_INSIGHT_CHARTS.strategies.tooltip(overCapIdx, ukAnalysis, data);
      expect(tipHtml).toContain('penalty-free limit');
    });

    it('uses example strategy for Cost of Waiting on non-accelerated frequencies with no extra payments', () => {
      const semiMonthly = analyzeMortgage({
        country: 'CA',
        homePrice: 500_000,
        downPayment: 100_000,
        annualRate: 5,
        amortizationYears: 25,
        frequency: 'semi-monthly'
      });
      const semiData = mtgComputeInsights(semiMonthly);
      expect(semiData.waitingIsExample).toBe(true);
      expect(semiData.waiting[0]!.interestSaved).toBeGreaterThan(1000);

      const biWeekly = analyzeMortgage({
        country: 'CA',
        homePrice: 500_000,
        downPayment: 100_000,
        annualRate: 5,
        amortizationYears: 25,
        frequency: 'bi-weekly'
      });
      const biData = mtgComputeInsights(biWeekly);
      expect(biData.waitingIsExample).toBe(true);
      expect(biData.waiting[0]!.interestSaved).toBeGreaterThan(1000);

      const accelBiWeekly = analyzeMortgage({
        country: 'CA',
        homePrice: 500_000,
        downPayment: 100_000,
        annualRate: 5,
        amortizationYears: 25,
        frequency: 'accelerated-bi-weekly'
      });
      const accelData = mtgComputeInsights(accelBiWeekly);
      expect(accelData.waitingIsExample).toBe(false);
    });

    it('prevents redundant no-op apply actions on extra and strategies charts when clicking already-active points', () => {
      const base = analyzeMortgage({
        country: 'CA',
        homePrice: 500_000,
        downPayment: 100_000,
        annualRate: 5,
        amortizationYears: 25,
        frequency: 'monthly',
        extraMonthly: 0
      });
      const baseData = mtgComputeInsights(base);

      // Clicking $0 extra when extraMonthly is already 0 should be a no-op (null)
      expect(MTG_INSIGHT_CHARTS.extra.apply?.(0, base, baseData)).toBeNull();
      // Clicking a non-zero point should return a valid patch
      expect(MTG_INSIGHT_CHARTS.extra.apply?.(1, base, baseData)).not.toBeNull();

      // When accelerated bi-weekly is already active, clicking its preset bar in Strategy Comparison should be a no-op
      const accel = analyzeMortgage({
        country: 'CA',
        homePrice: 500_000,
        downPayment: 100_000,
        annualRate: 5,
        amortizationYears: 25,
        frequency: 'accelerated-bi-weekly'
      });
      const accelData = mtgComputeInsights(accel, base.inputs);
      const accelIdx = accelData.strategies.findIndex((s) => s.id === 'accel-biweekly');
      expect(accelIdx).toBeGreaterThanOrEqual(0);
      expect(MTG_INSIGHT_CHARTS.strategies.apply?.(accelIdx, accel, accelData)).toBeNull();
    });

    it('reports incremental extraMonthly savings in Extra Impact caption when combined with other strategies', () => {
      const combo = analyzeMortgage({
        country: 'CA',
        homePrice: 770_000,
        downPayment: 154_000,
        annualRate: 5,
        amortizationYears: 25,
        frequency: 'accelerated-bi-weekly',
        extraMonthly: 100,
        annualLumpSum: 5_000,
        startDate: '2026-01-01'
      });
      const data = mtgComputeInsights(combo);
      const caption = MTG_INSIGHT_CHARTS.extra.caption(combo, data);
      // $100/mo alone saves ~$12,971 (not the combined ~$152,168 of all strategies)
      expect(caption).toContain('$12,971');
      expect(caption).not.toContain('$152,168');
    });

    it('does not overwrite active extraMonthly to $100/mo on Cost of Waiting at 0% interest', () => {
      const zeroRate = analyzeMortgage({
        country: 'CA',
        homePrice: 500_000,
        downPayment: 100_000,
        annualRate: 0,
        amortizationYears: 25,
        extraMonthly: 500
      });
      const data = mtgComputeInsights(zeroRate);
      expect(data.waitingIsExample).toBe(false);
      expect(MTG_INSIGHT_CHARTS.waiting.isClickable(zeroRate, data)).toBe(false);
      expect(MTG_INSIGHT_CHARTS.waiting.apply?.(0, zeroRate, data)).toBeNull();
    });

    it('shows accurate calendar years on Tipping Point paid-off tooltips and Money Kept payoff tooltip', () => {
      const midYear = analyzeMortgage({
        country: 'CA',
        homePrice: 770_000,
        downPayment: 154_000,
        annualRate: 5,
        amortizationYears: 25,
        frequency: 'monthly',
        extraMonthly: 500,
        startDate: '2026-06-01'
      });
      const data = mtgComputeInsights(midYear);
      const lastActiveIdx = midYear.years.length - 1;
      const lastActiveTip = MTG_INSIGHT_CHARTS.tipping.tooltip(lastActiveIdx, midYear, data);
      const paidOffTip = MTG_INSIGHT_CHARTS.tipping.tooltip(lastActiveIdx + 1, midYear, data);
      expect(lastActiveTip).toContain('2046');
      expect(paidOffTip).toContain('2047');

      const jan25 = analyzeMortgage({
        country: 'CA',
        homePrice: 500_000,
        downPayment: 100_000,
        annualRate: 5,
        amortizationYears: 25,
        frequency: 'monthly',
        startDate: '2026-01-01'
      });
      const keptData = mtgComputeInsights(jan25);
      const endTip = MTG_INSIGHT_CHARTS.kept.tooltip(120, jan25, keptData);
      expect(endTip).toContain('Dec 2050');
    });

    it('renders accurate 0% interest captions for Money Kept, Strategy Comparison, Extra Impact, and Cost of Waiting', () => {
      const zeroRate = analyzeMortgage({
        country: 'CA',
        homePrice: 500_000,
        downPayment: 100_000,
        annualRate: 0,
        amortizationYears: 25,
        frequency: 'monthly'
      });
      const data = mtgComputeInsights(zeroRate);
      const keptCaption = MTG_INSIGHT_CHARTS.kept.caption(zeroRate, data);
      expect(keptCaption).toContain('0% interest');
      expect(keptCaption).not.toContain('money kept');

      const stratCaption = MTG_INSIGHT_CHARTS.strategies.caption(zeroRate, data);
      expect(stratCaption).toContain('0% interest');
      expect(stratCaption).toContain('sooner');
      expect(stratCaption).not.toContain('saves the most');

      const waitingCaption = MTG_INSIGHT_CHARTS.waiting.caption(zeroRate, data);
      expect(waitingCaption).toContain('0% interest');
      expect(waitingCaption).not.toContain('costs $0');

      const extraCaption = MTG_INSIGHT_CHARTS.extra.caption(zeroRate, data);
      expect(extraCaption).toContain('0% interest');
      expect(extraCaption).not.toContain('saves $0');
    });

    it('warns at $0/mo on Extra Impact when lump sums already exceed the prepayment cap', () => {
      const overCapLump = analyzeMortgage({
        country: 'UK',
        mode: 'existing',
        currentBalance: 250_000,
        annualRate: 7,
        amortizationYears: 20,
        frequency: 'monthly',
        annualLumpSum: 35_000,
        startDate: '2026-01-01'
      });
      const data = mtgComputeInsights(overCapLump);
      const tip0 = MTG_INSIGHT_CHARTS.extra.tooltip(0, overCapLump, data);
      expect(tip0).toContain('penalty-free limit');
    });

    it('avoids contradictory Money Kept caption when payoff occurs within 5 years', () => {
      const fastPayoff = analyzeMortgage({
        country: 'CA',
        mode: 'existing',
        currentBalance: 400_000,
        annualRate: 5,
        amortizationYears: 25,
        extraMonthly: 8_000,
        startDate: '2026-01-01'
      });
      expect(fastPayoff.plan.numPayments).toBeLessThan(60);
      const data = mtgComputeInsights(fastPayoff);
      const caption = MTG_INSIGHT_CHARTS.kept.caption(fastPayoff, data);
      expect(caption).toContain('By payoff');
      expect(caption).toContain('in total');
      expect(caption).not.toContain('— and by payoff');
    });

    it('interpolates baseline balance accurately for non-monthly plans at early periods', () => {
      const weeklyAccel = analyzeMortgage({
        country: 'CA',
        homePrice: 770_000,
        downPayment: 154_000,
        annualRate: 5,
        amortizationYears: 25,
        frequency: 'accelerated-weekly',
        startDate: '2026-01-01'
      });
      const week1Row = weeklyAccel.plan.rows[0]!;
      const baseAtWeek1 = baselineBalanceAtYears(weeklyAccel, week1Row.n / weeklyAccel.plan.periodsPerYear);
      // Baseline balance at week 1 must be strictly higher than accelerated-weekly week 1 balance
      // (previously snapping to month 1 made baseline appear lower than the accelerated plan).
      expect(baseAtWeek1).toBeGreaterThan(week1Row.balance);
      expect(baseAtWeek1).toBeLessThan(weeklyAccel.loanAmount);
    });

    it('handles beginning-of-year lump sums cleanly in Money Kept caption and Cost of Waiting example mode', () => {
      // Zero lump sum with start timing still uses example mode for Cost of Waiting
      const zeroStart = analyzeMortgage({
        country: 'CA',
        homePrice: 500_000,
        downPayment: 100_000,
        annualRate: 5,
        amortizationYears: 25,
        annualLumpSum: 0,
        lumpSumTiming: 'start',
        startDate: '2026-01-01'
      });
      expect(mtgComputeInsights(zeroStart).waitingIsExample).toBe(true);

      // Instant payoff on Payment #1 via beginning-of-year lump sum produces a clean Money Kept caption without "$0 ahead"
      const day1Payoff = analyzeMortgage({
        country: 'CA',
        mode: 'existing',
        currentBalance: 100_000,
        annualRate: 5,
        amortizationYears: 25,
        annualLumpSum: 150_000,
        lumpSumTiming: 'start',
        startDate: '2026-01-01'
      });
      const data = mtgComputeInsights(day1Payoff);
      const caption = MTG_INSIGHT_CHARTS.kept.caption(day1Payoff, data);
      expect(caption).toContain('By payoff');
      expect(caption).not.toContain('$0 ahead');

      // Zero extra monthly with beginning-of-month timing still uses example mode for Cost of Waiting
      const zeroExtraStart = analyzeMortgage({
        country: 'CA',
        homePrice: 500_000,
        downPayment: 100_000,
        annualRate: 5,
        amortizationYears: 25,
        extraMonthly: 0,
        extraMonthlyTiming: 'start',
        startDate: '2026-01-01'
      });
      expect(mtgComputeInsights(zeroExtraStart).waitingIsExample).toBe(true);

      // Instant payoff on Payment #1 via beginning-of-month extra monthly produces clean Money Kept caption
      const day1ExtraPayoff = analyzeMortgage({
        country: 'CA',
        mode: 'existing',
        currentBalance: 100_000,
        annualRate: 5,
        amortizationYears: 25,
        extraMonthly: 150_000,
        extraMonthlyTiming: 'start',
        startDate: '2026-01-01'
      });
      const extraData = mtgComputeInsights(day1ExtraPayoff);
      const extraCaption = MTG_INSIGHT_CHARTS.kept.caption(day1ExtraPayoff, extraData);
      expect(extraCaption).toContain('By payoff');
      expect(extraCaption).not.toContain('$0 ahead');
    });
  });
});


describe('Guaranteed return caption & Pinned balance interpolation', () => {
  it('surfaces guaranteed tax-free and pre-tax equivalent return in Extra Impact caption when rate > 0', () => {
    const ca5 = analyzeMortgage({
      country: 'CA',
      homePrice: 770_000,
      downPayment: 154_000,
      annualRate: 5,
      amortizationYears: 25
    });
    const data = mtgComputeInsights(ca5);
    const caption = MTG_INSIGHT_CHARTS.extra.caption(ca5, data);
    expect(caption).toContain('5.06%');
    expect(caption).toContain('tax-free return');
    expect(caption).toContain('pre-tax');
  });

  it('interpolates arbitrary schedules for Pinned Plan A curves and exposes pinnedColor', () => {
    const colors = getThemeColors();
    expect(colors.pinnedColor).toBeTruthy();
    expect(colors.cyanColor).toBeTruthy();

    const planA = analyzeMortgage({
      country: 'CA',
      homePrice: 770_000,
      downPayment: 154_000,
      annualRate: 5,
      amortizationYears: 25
    });
    expect(scheduleBalanceAtYears(planA.plan, planA.loanAmount, 0)).toBe(planA.loanAmount);
    expect(scheduleBalanceAtYears(planA.plan, planA.loanAmount, 25)).toBe(0);
    const mid = scheduleBalanceAtYears(planA.plan, planA.loanAmount, 12.5);
    expect(mid).toBeGreaterThan(0);
    expect(mid).toBeLessThan(planA.loanAmount);
  });
});

describe('Balance chart spotlight highlight helpers', () => {
  it('computes a smooth fade-in, hold, and fade-out envelope and honors reduced motion', () => {
    expect(computeHighlightEnvelope(-10, 2800)).toBe(0);
    expect(computeHighlightEnvelope(2800, 2800)).toBe(0);
    expect(computeHighlightEnvelope(0, 2800)).toBe(0);

    const fadeInMid = computeHighlightEnvelope(90, 2800);
    expect(fadeInMid).toBeGreaterThan(0);
    expect(fadeInMid).toBeLessThan(1);

    expect(computeHighlightEnvelope(1200, 2800)).toBe(1);

    const fadeOutMid = computeHighlightEnvelope(2525, 2800);
    expect(fadeOutMid).toBeGreaterThan(0);
    expect(fadeOutMid).toBeLessThan(1);

    // Reduced motion keeps a steady full-contrast spotlight without ramping
    expect(computeHighlightEnvelope(0, 2400, true)).toBe(1);
    expect(computeHighlightEnvelope(2399, 2400, true)).toBe(1);
    expect(computeHighlightEnvelope(2400, 2400, true)).toBe(0);
  });

  it('formats crisp spotlight pill labels for milestones, payoff, regular periods, and custom overrides', () => {
    const analysis = analyzeMortgage({
      country: 'CA',
      homePrice: 770_000,
      downPayment: 154_000,
      annualRate: 5,
      amortizationYears: 25,
      startDate: '2026-01-01'
    });
    const milestones = mtgBuildMilestones(analysis);
    const term = milestones.find((m) => m.key === 'term')!;
    const free = milestones.find((m) => m.key === 'free')!;

    const termLabel = buildBalanceHighlightLabel(analysis, term.monthIndex, term);
    expect(termLabel).toContain('5-Yr Term');
    expect(termLabel).toContain('$');

    const freeLabel = buildBalanceHighlightLabel(analysis, free.monthIndex, free);
    expect(freeLabel).toContain('Mortgage-Free');
    expect(freeLabel).toContain('2050');

    const regularLabel = buildBalanceHighlightLabel(analysis, 120, null);
    expect(regularLabel).toContain('2035');
    expect(regularLabel).toContain('$');

    expect(buildBalanceHighlightLabel(analysis, 120, null, 'Yr 10 (2035) · $442k')).toBe('Yr 10 (2035) · $442k');
  });
});

describe('Extra Impact tri-axis geometry & formatting', () => {
  const sampleDims = {
    width: 640,
    height: 240,
    padding: MTG_INSIGHT_CHARTS.extra.padding,
    plotWidth: 640 - MTG_INSIGHT_CHARTS.extra.padding.left - MTG_INSIGHT_CHARTS.extra.padding.right,
    plotHeight: 240 - MTG_INSIGHT_CHARTS.extra.padding.top - MTG_INSIGHT_CHARTS.extra.padding.bottom
  };

  it('formats compact year durations cleanly for the right-axis projection readout', () => {
    expect(formatCompactYears(0)).toBe('0y');
    expect(formatCompactYears(-3)).toBe('0y');
    expect(formatCompactYears(5)).toBe('5m');
    expect(formatCompactYears(12)).toBe('1y');
    expect(formatCompactYears(105)).toBe('8.8y');
    expect(formatCompactYears(120)).toBe('10y');
    expect(formatCompactYears(143.6)).toBe('12y');
  });

  it('activates twin jewels, bridge, and all three projection hairlines when curves are separated, and concentric jewel when coincident', () => {
    // Separated curves (20y amort): distinct emerald primary and ringed sapphire secondary circles + vertical bridge
    const separated = analyzeMortgage({
      country: 'CA',
      homePrice: 770_000,
      downPayment: 154_000,
      annualRate: 5,
      amortizationYears: 20,
      frequency: 'monthly',
      extraMonthly: 2500
    });
    const sepGeo = computeExtraTriAxisGeometry(sampleDims, mtgComputeInsights(separated).sweep!);

    expect(sepGeo.isAtOrigin).toBe(false);
    expect(sepGeo.concentric).toBe(false);
    expect(sepGeo.showPrimaryDot).toBe(true);
    expect(sepGeo.showSecondaryDot).toBe(true);
    expect(sepGeo.showBridge).toBe(true);
    expect(sepGeo.showLeftProjection).toBe(true);
    expect(sepGeo.showRightProjection).toBe(true);
    expect(sepGeo.showDownPlumb).toBe(true);
    expect(sepGeo.topY).toBe(Math.min(sepGeo.yInterest, sepGeo.yYears));
    expect(sepGeo.botY).toBe(Math.max(sepGeo.yInterest, sepGeo.yYears));
    expect(sepGeo.x).toBeGreaterThan(sepGeo.leftEdge + 14);
    expect(sepGeo.x).toBeLessThan(sepGeo.rightEdge - 14);

    // Coincident curves (25y amort): collapses cleanly into concentric emerald-in-sapphire jewel while preserving all 3 hairlines
    const coincident = analyzeMortgage({
      country: 'CA',
      homePrice: 770_000,
      downPayment: 154_000,
      annualRate: 5,
      amortizationYears: 25,
      frequency: 'monthly',
      extraMonthly: 2500
    });
    const concGeo = computeExtraTriAxisGeometry(sampleDims, mtgComputeInsights(coincident).sweep!);
    expect(concGeo.isAtOrigin).toBe(false);
    expect(concGeo.concentric).toBe(true);
    expect(concGeo.showLeftProjection).toBe(true);
    expect(concGeo.showRightProjection).toBe(true);
    expect(concGeo.showDownPlumb).toBe(true);
  });

  it('collapses cleanly at origin when extraMonthly is 0 with no active strategy', () => {
    const base = analyzeMortgage({
      country: 'CA',
      homePrice: 770_000,
      downPayment: 154_000,
      annualRate: 5,
      amortizationYears: 25,
      frequency: 'monthly',
      extraMonthly: 0
    });
    const sweep = mtgComputeInsights(base).sweep!;
    const geo = computeExtraTriAxisGeometry(sampleDims, sweep);

    expect(geo.isAtOrigin).toBe(true);
    expect(geo.showLeftProjection).toBe(false);
    expect(geo.showRightProjection).toBe(false);
    expect(geo.showBridge).toBe(false);
    expect(geo.showDownPlumb).toBe(false);
  });

  it('handles $0 extra combined with accelerated bi-weekly and 0% interest curves accurately', () => {
    const accelOnly = analyzeMortgage({
      country: 'CA',
      homePrice: 770_000,
      downPayment: 154_000,
      annualRate: 5,
      amortizationYears: 25,
      frequency: 'accelerated-bi-weekly',
      extraMonthly: 0
    });
    const accelGeo = computeExtraTriAxisGeometry(sampleDims, mtgComputeInsights(accelOnly).sweep!);
    expect(accelGeo.isAtOrigin).toBe(false);
    expect(accelGeo.showLeftProjection).toBe(false);
    expect(accelGeo.showRightProjection).toBe(true);
    expect(accelGeo.showDownPlumb).toBe(true);

    const zeroRate = analyzeMortgage({
      country: 'CA',
      homePrice: 500_000,
      downPayment: 100_000,
      annualRate: 0,
      amortizationYears: 25,
      frequency: 'monthly',
      extraMonthly: 1000
    });
    const zeroGeo = computeExtraTriAxisGeometry(sampleDims, mtgComputeInsights(zeroRate).sweep!);
    expect(zeroGeo.isAtOrigin).toBe(false);
    expect(zeroGeo.showPrimaryDot).toBe(false);
    expect(zeroGeo.showSecondaryDot).toBe(true);
    expect(zeroGeo.showLeftProjection).toBe(false);
    expect(zeroGeo.showRightProjection).toBe(true);
    expect(zeroGeo.showDownPlumb).toBe(true);
    expect(zeroGeo.topY).toBe(zeroGeo.yYears);
    expect(zeroGeo.botY).toBe(zeroGeo.yYears);
  });

  it('handles chart edge-case captions and strategy comparison consistency cleanly', () => {
    // 1. User's #1 penalty-free strategy caption does not contradict itself
    const leader = analyzeMortgage({
      country: 'CA',
      homePrice: 770_000,
      downPayment: 154_000,
      annualRate: 5,
      amortizationYears: 25,
      extraMonthly: 5000
    });
    const leaderCap = MTG_INSIGHT_CHARTS.strategies.caption(leader, mtgComputeInsights(leader));
    expect(leaderCap).toContain('Your current strategy leads');
    expect(leaderCap).toContain('#1 of 8');

    // 2. Active one-time lump sum does not block clicking matching extraMonthly preset
    const onceAnd100 = analyzeMortgage({
      country: 'CA',
      homePrice: 770_000,
      downPayment: 154_000,
      annualRate: 5,
      amortizationYears: 25,
      extraMonthly: 100,
      oneTimeLumpSum: 25_000,
      oneTimeLumpSumDate: '2026-06-01'
    });
    const onceInsights = mtgComputeInsights(onceAnd100);
    const extra100Idx = onceInsights.strategies.findIndex((s) => s.id === 'extra-100');
    expect(MTG_INSIGHT_CHARTS.strategies.apply!(extra100Idx, onceAnd100, onceInsights)).not.toBeNull();

    // 3. Future one-time lump sum after year 5 does not say "you'll have kept $0"
    const year7Lump = analyzeMortgage({
      country: 'CA',
      homePrice: 770_000,
      downPayment: 154_000,
      annualRate: 5,
      amortizationYears: 25,
      startDate: '2026-01-01',
      oneTimeLumpSum: 50_000,
      oneTimeLumpSumDate: '2033-01-01'
    });
    const keptCap = MTG_INSIGHT_CHARTS.kept.caption(year7Lump, mtgComputeInsights(year7Lump));
    expect(keptCap).not.toContain('kept <strong>$0</strong>');

    // 4. AU 100% offset does not claim tax-free interest savings on $0 interest loan
    const auFullOffset = analyzeMortgage({
      country: 'AU',
      homePrice: 800_000,
      downPayment: 160_000,
      annualRate: 6,
      amortizationYears: 30,
      offsetBalance: 640_000,
      extraMonthly: 200
    });
    const extraCap = MTG_INSIGHT_CHARTS.extra.caption(auFullOffset, mtgComputeInsights(auFullOffset));
    expect(extraCap).not.toContain('tax-free return');
    expect(extraCap).not.toContain('saves <strong>$0</strong>');

    // 5. Unapplied post-payoff lump sum falls back to example Cost of Waiting instead of empty chart
    const postPayoffLump = analyzeMortgage({
      country: 'CA',
      homePrice: 770_000,
      downPayment: 154_000,
      annualRate: 5,
      amortizationYears: 25,
      startDate: '2026-01-01',
      oneTimeLumpSum: 10_000,
      oneTimeLumpSumDate: '2099-01-01'
    });
    const postInsights = mtgComputeInsights(postPayoffLump);
    expect(postInsights.waitingIsExample).toBe(true);
    expect(postInsights.waiting.length).toBeGreaterThan(0);
  });

  it('uses £ and pound wording across all UK chart tooltips, captions, compact axis labels, and spotlight pills', () => {
    const uk = analyzeMortgage({
      country: 'UK',
      homePrice: 500_000,
      downPayment: 100_000,
      annualRate: 5,
      amortizationYears: 25,
      termYears: 5,
      extraMonthly: 200,
      startDate: '2026-01-01'
    });
    const insights = mtgComputeInsights(uk);
    const milestones = mtgBuildMilestones(uk);

    expect(formatCompactMoney(400_000, 'UK')).toBe('£400k');
    expect(buildBalanceHighlightLabel(uk, 60, milestones.find((m) => m.key === 'term')!)).toContain('£');
    expect(buildBalanceHighlightLabel(uk, 60, null)).not.toContain('$');

    for (const [id, chart] of Object.entries(MTG_INSIGHT_CHARTS)) {
      const cap = chart.caption(uk, insights);
      expect(cap, `UK ${id} caption must not contain $`).not.toContain('$');
      expect(cap.toLowerCase(), `UK ${id} caption must not say dollar`).not.toContain('dollar');
      const tip = chart.tooltip(1, uk, insights);
      expect(tip, `UK ${id} tooltip must not contain $`).not.toContain('$');
      expect(tip, `UK ${id} tooltip should use £`).toContain('£');
    }

    expect(MTG_INSIGHT_CHARTS.strategies.caption(uk, insights)).toContain('Best value per pound:');
    expect(MTG_INSIGHT_CHARTS.extra.caption(uk, insights)).toContain('£');
  });

  it('suppresses floating mid-air Tipping Point dot on Year-1 lump-sum crossover and qualifies annualized lump-sum caption (P1-7)', () => {
    const annualLump = analyzeMortgage({
      country: 'CA',
      homePrice: 770_000,
      downPayment: 154_000,
      annualRate: 5,
      amortizationYears: 25,
      frequency: 'monthly',
      annualLumpSum: 20_000,
      lumpSumTiming: 'end',
      startDate: '2026-06-01'
    });
    const lumpInsights = mtgComputeInsights(annualLump);
    expect(lumpInsights.planTip.crossYear).toBe(1);
    expect(lumpInsights.planTip.crossYears!).toBeGreaterThan(0);
    expect(lumpInsights.planTip.visualCrossYears).toBe(0);

    const lumpCaption = MTG_INSIGHT_CHARTS.tipping.caption(annualLump, lumpInsights);
    expect(lumpCaption).toContain('more of your annualized payments (including lump sums) go');
    expect(lumpCaption).not.toContain('more of every payment goes');

    // Pure recurring extraMonthly (without lump sums) preserves per-payment wording
    const recurringOnly = analyzeMortgage({
      country: 'CA',
      homePrice: 770_000,
      downPayment: 154_000,
      annualRate: 5,
      amortizationYears: 25,
      frequency: 'monthly',
      extraMonthly: 500,
      startDate: '2026-06-01'
    });
    const recCaption = MTG_INSIGHT_CHARTS.tipping.caption(recurringOnly, mtgComputeInsights(recurringOnly));
    expect(recCaption).toContain('more of every payment goes');
  });

  it('evaluates Extra Impact tooltip prepayment-cap warning per hovered sweep point payoff (P2-3)', () => {
    const fastPayoff = analyzeMortgage({
      country: 'CA',
      mode: 'existing',
      currentBalance: 500_000,
      annualRate: 5,
      amortizationYears: 25,
      startDate: '2026-01-01',
      extraMonthly: 5_000,
      oneTimeLumpSum: 120_000,
      oneTimeLumpSumDate: '2035-06-01'
    });
    const insights = mtgComputeInsights(fastPayoff);
    const tipAtZero = MTG_INSIGHT_CHARTS.extra.tooltip(0, fastPayoff, insights);
    expect(tipAtZero).toContain('May exceed');

    const curIdx = insights.sweep!.points.findIndex((pt) => Math.abs(pt.extraMonthly - 5_000) < 1);
    expect(curIdx).toBeGreaterThan(0);
    const tipAtCur = MTG_INSIGHT_CHARTS.extra.tooltip(curIdx, fastPayoff, insights);
    expect(tipAtCur).not.toContain('May exceed');
  });

  it('shows both recurring extra and scheduled lump sums in Strategy tooltip and qualifies Day-1 lump-sum Tipping caption (M5, M7)', () => {
    // M7: Combined extraMonthly + oneTimeLumpSum displays BOTH rows in Strategy Comparison tooltip
    const combo = analyzeMortgage({
      country: 'CA',
      homePrice: 770_000,
      downPayment: 154_000,
      annualRate: 5,
      amortizationYears: 25,
      extraMonthly: 100,
      oneTimeLumpSum: 50_000,
      oneTimeLumpSumDate: '2026-06-01',
      startDate: '2026-01-01'
    });
    const comboInsights = mtgComputeInsights(combo);
    const curIdx = comboInsights.strategies.findIndex((s) => s.isCurrent);
    const stratTip = MTG_INSIGHT_CHARTS.strategies.tooltip(curIdx, combo, comboInsights);
    expect(stratTip).toContain('Extra cash per year');
    expect(stratTip).toContain('Scheduled lump sum');
    expect(stratTip).toContain('$50,000');

    // M5: Day-1 start-of-year lump sum where Payment #2 still has principal < interest qualifies annualized caption
    const day1Lump = analyzeMortgage({
      country: 'CA',
      mode: 'existing',
      currentBalance: 400_000,
      annualRate: 7,
      amortizationYears: 20,
      frequency: 'monthly',
      annualLumpSum: 25_000,
      lumpSumTiming: 'start',
      startDate: '2026-01-01'
    });
    const day1Insights = mtgComputeInsights(day1Lump);
    const day1Cap = MTG_INSIGHT_CHARTS.tipping.caption(day1Lump, day1Insights);
    expect(day1Cap).toContain('Year-1 lump sum');
    expect(day1Cap).not.toContain('From your very first payment');

    // Extra Payment Impact tooltip matches p.overCap exactly (never warns when end-of-year annualLumpSum doesn't trigger)
    const shortOverCapCheck = analyzeMortgage({
      country: 'CA',
      mode: 'existing',
      currentBalance: 500_000,
      annualRate: 5,
      amortizationYears: 1,
      frequency: 'monthly',
      annualLumpSum: 20_000,
      lumpSumTiming: 'end',
      extraMonthly: 8_000
    });
    const shortInsights = mtgComputeInsights(shortOverCapCheck);
    shortInsights.sweep!.points.forEach((pt, idx) => {
      const tipHtml = MTG_INSIGHT_CHARTS.extra.tooltip(idx, shortOverCapCheck, shortInsights);
      expect(tipHtml.includes('May exceed')).toBe(pt.overCap);
    });

    // Unapplied sub-year end-of-year annualLumpSum does not flip waitingIsExample to false
    const unappliedAnnual = analyzeMortgage({
      country: 'CA',
      mode: 'existing',
      currentBalance: 100_000,
      annualRate: 5,
      amortizationYears: 0.5,
      frequency: 'bi-weekly',
      annualLumpSum: 10_000,
      lumpSumTiming: 'end'
    });
    expect(mtgComputeInsights(unappliedAnnual).waitingIsExample).toBe(true);

    // Tiny loan ($10) Tipping Point tooltip computes exact 33% principal share (not 2% from Math.max(1, denom))
    const tinyLoan = analyzeMortgage({
      country: 'CA',
      mode: 'existing',
      currentBalance: 10,
      annualRate: 5,
      amortizationYears: 25,
      frequency: 'monthly'
    });
    const tinyTip = MTG_INSIGHT_CHARTS.tipping.tooltip(0, tinyLoan, mtgComputeInsights(tinyLoan));
    expect(tinyTip).toContain('33%');
    expect(tinyTip).not.toContain('Share going to you:</span> <strong>2%');
  });
});
