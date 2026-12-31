import { describe, expect, it } from 'vitest';
import {
  analyzeWealth,
  diffYearsExact,
  getEffectiveAgeMilestones,
  wlthParseDate,
  wlthParseUrlInputs,
  recurringContributionAt,
  runSimulation,
  wlthSanitizeInputs,
  wlthSerializeUrlInputs
} from '../../wealth/src/core/wealth.js';
import {
  formatYearsShort,
  wlthBuildCsvFilename,
  wlthBuildExecutiveSummary,
  wlthBuildScheduleCsv,
  wlthFormatCompactMoney,
  wlthFormatLiveCurrencyInput,
  wlthParseCurrencyInput
} from '../../wealth/src/core/format.js';
import { WLTH_DEFAULT_INPUTS } from '../../wealth/src/core/presets.js';

describe('TrueWealth Core Financial Engine', () => {
  it('compounds a pure lump sum identically across weekly, bi-weekly, monthly, and yearly under CAGR (effective) compounding', () => {
    const base = {
      ...WLTH_DEFAULT_INPUTS,
      mode: 'age' as const,
      startAge: 20,
      endAge: 30,
      startingSum: 10_000,
      contributionAmount: 0,
      annualReturn: 10,
      feeRate: 0,
      inflationRate: 0,
      compounding: 'effective' as const
    };
    const expected = 10_000 * Math.pow(1.1, 10); // $25,937.424601

    for (const frequency of ['weekly', 'bi-weekly', 'monthly', 'yearly'] as const) {
      const sim = runSimulation({ ...base, frequency });
      expect(sim.endingBalance).toBeCloseTo(expected, 4);
      expect(sim.totalInvested).toBeCloseTo(10_000, 6);
      expect(sim.totalGrowth).toBeCloseTo(expected - 10_000, 4);
    }
  });

  it('matches exact textbook ordinary annuity formula for monthly recurring contributions', () => {
    const sim = runSimulation({
      ...WLTH_DEFAULT_INPUTS,
      mode: 'age',
      startAge: 18,
      endAge: 65, // 47 years = 564 months
      startingSum: 0,
      contributionAmount: 250,
      frequency: 'monthly',
      annualReturn: 12,
      feeRate: 0,
      inflationRate: 0,
      compounding: 'monthly',
      contributionTiming: 'end'
    });
    const r = 0.01;
    const n = 47 * 12;
    const expected = 250 * ((Math.pow(1 + r, n) - 1) / r);
    expect(sim.endingBalance).toBeCloseTo(expected, 2);
    expect(sim.totalPeriods).toBe(n);
    expect(sim.years.length).toBe(47);
  });

  it('applies beginning-of-period contribution timing (annuity due = ordinary * (1 + r))', () => {
    const base = {
      ...WLTH_DEFAULT_INPUTS,
      startAge: 25,
      endAge: 45,
      startingSum: 0,
      contributionAmount: 500,
      frequency: 'monthly' as const,
      annualReturn: 9,
      feeRate: 0,
      compounding: 'monthly' as const
    };
    const endSim = runSimulation({ ...base, contributionTiming: 'end' });
    const startSim = runSimulation({ ...base, contributionTiming: 'start' });
    expect(startSim.endingBalance).toBeCloseTo(endSim.endingBalance * (1 + 0.09 / 12), 2);
  });

  it('accurately models an 18-year-old investing to age 65 in S&P 500 (10.2%)', () => {
    const a = analyzeWealth({
      ...WLTH_DEFAULT_INPUTS,
      startAge: 18,
      endAge: 65,
      startingSum: 1000,
      contributionAmount: 250,
      frequency: 'monthly',
      annualReturn: 10.2,
      feeRate: 0.03,
      inflationRate: 2.5
    });

    expect(a.hasPlan).toBe(true);
    expect(a.plan.horizonYears).toBe(47);
    expect(a.plan.totalInvested).toBe(1000 + 250 * 12 * 47); // $142,000
    expect(a.plan.endingBalance).toBeGreaterThan(2_500_000);
    expect(a.plan.growthSharePct).toBeGreaterThan(93);
    expect(a.plan.realEndingBalance).toBeCloseTo(a.plan.endingBalance / Math.pow(1.025, 47), 2);
    expect(a.advantageOverHysa).toBeGreaterThan(2_000_000);
  });

  it('supports exact calendar date horizons including fractional dates', () => {
    expect(diffYearsExact(wlthParseDate('2026-01-01'), wlthParseDate('2066-01-01'))).toBeCloseTo(40, 6);
    const a = analyzeWealth({
      ...WLTH_DEFAULT_INPUTS,
      mode: 'date',
      startDate: '2026-01-01',
      endDate: '2056-07-01', // 30.5 years
      startingSum: 10_000,
      contributionAmount: 100,
      frequency: 'weekly',
      annualReturn: 10.2
    });
    expect(a.plan.horizonYears).toBeGreaterThan(30.45);
    expect(a.plan.horizonYears).toBeLessThan(30.55);
    expect(a.plan.years.length).toBe(31);
  });

  it('tracks exact fee drag against a zero-fee twin run and warns on high fees', () => {
    const aHighFee = analyzeWealth({
      ...WLTH_DEFAULT_INPUTS,
      startAge: 25,
      endAge: 65,
      startingSum: 10_000,
      contributionAmount: 500,
      annualReturn: 10,
      feeRate: 1.0
    });
    const aZeroFee = analyzeWealth({
      ...WLTH_DEFAULT_INPUTS,
      startAge: 25,
      endAge: 65,
      startingSum: 10_000,
      contributionAmount: 500,
      annualReturn: 10,
      feeRate: 0
    });
    expect(aHighFee.plan.totalFeeDrag).toBeCloseTo(aZeroFee.plan.endingBalance - aHighFee.plan.endingBalance, 2);
    expect(aHighFee.plan.totalFeeDrag).toBeGreaterThan(500_000);
    expect(aHighFee.notes.some((n) => n.level === 'warn' && n.action?.patch.feeRate === 0.03)).toBe(true);
  });

  it('correctly applies annual contribution escalation, yearly lump sums, and one-time windfalls', () => {
    const base = analyzeWealth({
      ...WLTH_DEFAULT_INPUTS,
      startAge: 25,
      endAge: 45,
      startingSum: 5000,
      contributionAmount: 500,
      annualEscalation: 0,
      annualLumpSum: 0,
      oneTimeBoost: 0
    });
    const accelerated = analyzeWealth({
      ...WLTH_DEFAULT_INPUTS,
      startAge: 25,
      endAge: 45,
      startingSum: 5000,
      contributionAmount: 500,
      annualEscalation: 5,
      annualLumpSum: 2000,
      lumpSumTiming: 'start',
      oneTimeBoost: 10_000,
      oneTimeBoostDate: WLTH_DEFAULT_INPUTS.startDate
    });
    expect(accelerated.plan.totalInvested).toBeGreaterThan(base.plan.totalInvested + 50_000);
    expect(accelerated.plan.endingBalance).toBeGreaterThan(base.plan.endingBalance);
  });

  it('round-trips inputs cleanly through URL query parameters', () => {
    const custom = wlthSanitizeInputs({
      currency: 'CAD',
      mode: 'age',
      startAge: 22,
      endAge: 58,
      startingSum: 15_000,
      contributionAmount: 125,
      frequency: 'bi-weekly',
      annualReturn: 8.5,
      inflationRate: 2.2,
      feeRate: 0.2,
      annualEscalation: 3,
      annualLumpSum: 2500,
      lumpSumTiming: 'start',
      oneTimeBoost: 5000,
      oneTimeBoostDate: '2028-06-01',
      compounding: 'monthly',
      contributionTiming: 'start',
      safeWithdrawalRate: 3.5,
      showRealDollars: true
    });
    const qs = wlthSerializeUrlInputs(custom);
    const parsed = wlthParseUrlInputs(qs);
    expect(parsed).not.toBeNull();
    const hydrated = wlthSanitizeInputs(parsed!);
    expect(hydrated.currency).toBe('CAD');
    expect(hydrated.startAge).toBe(22);
    expect(hydrated.endAge).toBe(58);
    expect(hydrated.frequency).toBe('bi-weekly');
    expect(hydrated.contributionAmount).toBe(125);
    expect(hydrated.annualReturn).toBe(8.5);
    expect(hydrated.annualEscalation).toBe(3);
    expect(hydrated.showRealDollars).toBe(true);
  });

  it('formats compact money, live currency inputs, CSV exports, and executive summaries', () => {
    expect(wlthFormatCompactMoney(950, 'USD')).toBe('$950');
    expect(wlthFormatCompactMoney(125_000, 'USD')).toBe('$125k');
    expect(wlthFormatCompactMoney(2_450_000, 'USD')).toBe('$2.45M');
    expect(wlthFormatCompactMoney(1_200_000_000, 'GBP')).toBe('£1.2B');

    const masked = wlthFormatLiveCurrencyInput('1250000', 7);
    expect(masked.value).toBe('1,250,000');
    expect(masked.caret).toBe(9);
    expect(wlthParseCurrencyInput('$1,250,000.50')).toBe(1_250_000.5);

    const a = analyzeWealth(WLTH_DEFAULT_INPUTS);
    expect(wlthBuildCsvFilename(a, 'yearly')).toMatch(/^truewealth-USD-age18-65-10\.2pct-yearly\.csv$/);
    const csv = wlthBuildScheduleCsv(a, 'yearly');
    expect(csv.split('\n').length).toBe(48); // header + 47 years
    const brief = wlthBuildExecutiveSummary(a);
    expect(brief).toContain('TrueWealth — Executive Wealth Projection');
    expect(brief).toContain('Age 18 → Age 65');
  });

  it('steps up deposits to exact amounts by Age milestones and computes exact stepUpAdvantage', () => {
    const flat = analyzeWealth({
      ...WLTH_DEFAULT_INPUTS,
      startAge: 18,
      endAge: 65,
      contributionAmount: 250,
      ageStepEnabled: false,
      intervalStepEnabled: false
    });
    const stepped = analyzeWealth({
      ...WLTH_DEFAULT_INPUTS,
      startAge: 18,
      endAge: 65,
      contributionAmount: 250,
      ageStepEnabled: true,
      ageStepMilestones: [
        { age: 25, amount: 500 },
        { age: 30, amount: 1000 },
        { age: 40, amount: 1500 },
        { age: 50, amount: 2500 }
      ]
    });

    // Verify exact per-year schedule transitions (Age 18 = Year 1 -> Age 25 = Year 8)
    expect(recurringContributionAt(stepped.inputs, 1, 18)).toBe(250);
    expect(recurringContributionAt(stepped.inputs, 7, 18)).toBe(250); // Age 24
    expect(recurringContributionAt(stepped.inputs, 8, 18)).toBe(500); // Age 25
    expect(recurringContributionAt(stepped.inputs, 13, 18)).toBe(1000); // Age 30
    expect(recurringContributionAt(stepped.inputs, 23, 18)).toBe(1500); // Age 40
    expect(recurringContributionAt(stepped.inputs, 33, 18)).toBe(2500); // Age 50

    expect(stepped.plan.years[0]!.contributed).toBeCloseTo(250 * 12, 2);
    expect(stepped.plan.years[7]!.contributed).toBeCloseTo(500 * 12, 2);
    expect(stepped.plan.years[12]!.contributed).toBeCloseTo(1000 * 12, 2);
    expect(stepped.hasStepUps).toBe(true);
    expect(stepped.finalRecurringAmount).toBe(2500);
    expect(stepped.stepUpAdvantage).toBeCloseTo(stepped.plan.endingBalance - flat.plan.endingBalance, 2);
    expect(stepped.stepUpAdvantage).toBeGreaterThan(2_000_000);
  });

  it('steps up deposits every 1, 2, or 5 years by Time Frame and composes cleanly with Age milestones', () => {
    const every2 = wlthSanitizeInputs({
      ...WLTH_DEFAULT_INPUTS,
      startAge: 18,
      endAge: 65,
      contributionAmount: 250,
      intervalStepEnabled: true,
      intervalStepYears: 2,
      intervalStepAmount: 50
    });
    expect(recurringContributionAt(every2, 1, 18)).toBe(250);
    expect(recurringContributionAt(every2, 2, 18)).toBe(250);
    expect(recurringContributionAt(every2, 3, 18)).toBe(300); // after 2 years
    expect(recurringContributionAt(every2, 5, 18)).toBe(350); // after 4 years
    expect(recurringContributionAt(every2, 11, 18)).toBe(500); // after 10 years

    const every5 = wlthSanitizeInputs({
      ...WLTH_DEFAULT_INPUTS,
      contributionAmount: 250,
      intervalStepEnabled: true,
      intervalStepYears: 5,
      intervalStepAmount: 150
    });
    expect(recurringContributionAt(every5, 5, 18)).toBe(250);
    expect(recurringContributionAt(every5, 6, 18)).toBe(400);
    expect(recurringContributionAt(every5, 11, 18)).toBe(550);

    // Combined Age + Time-Frame step-up resets interval steps cleanly at each age milestone
    const combined = wlthSanitizeInputs({
      ...WLTH_DEFAULT_INPUTS,
      startAge: 18,
      endAge: 40,
      contributionAmount: 250,
      ageStepEnabled: true,
      ageStepMilestones: [{ age: 25, amount: 600 }],
      intervalStepEnabled: true,
      intervalStepYears: 2,
      intervalStepAmount: 50
    });
    expect(recurringContributionAt(combined, 7, 18)).toBe(400); // Age 24: 250 + 3*50
    expect(recurringContributionAt(combined, 8, 18)).toBe(600); // Age 25: jumps cleanly to $600
    expect(recurringContributionAt(combined, 10, 18)).toBe(650); // Age 27: $600 + $50

    // Round-trip URL serialization with both Age & Time-Frame step-ups
    const qs = wlthSerializeUrlInputs(combined);
    const parsed = wlthParseUrlInputs(qs);
    expect(parsed).not.toBeNull();
    const hydrated = wlthSanitizeInputs(parsed!);
    expect(hydrated.ageStepEnabled).toBe(true);
    expect(hydrated.ageStepMilestones).toEqual([{ age: 25, amount: 600 }]);
    expect(hydrated.intervalStepEnabled).toBe(true);
    expect(hydrated.intervalStepYears).toBe(2);
    expect(hydrated.intervalStepAmount).toBe(50);

    const brief = wlthBuildExecutiveSummary(analyzeWealth(combined));
    expect(brief).toContain('Age step-ups');
    expect(brief).toContain('every 2 yrs');
  });

  it('activates a valid plan even when startingSum and initial contribution are $0 if Age Step-Ups start later', () => {
    const delayedStart = analyzeWealth({
      ...WLTH_DEFAULT_INPUTS,
      startAge: 18,
      endAge: 65,
      startingSum: 0,
      contributionAmount: 0,
      ageStepEnabled: true,
      ageStepMilestones: [{ age: 25, amount: 500 }]
    });
    expect(delayedStart.hasPlan).toBe(true);
    expect(delayedStart.plan.totalInvested).toBeCloseTo(500 * 12 * 40, 2);
    expect(delayedStart.plan.endingBalance).toBeGreaterThan(2_000_000);
  });

  it('honors lumpSumTiming independently of contributionTiming, eliminates phantom real growth, and handles exact calendar month spans', () => {
    // 1. contributionTiming: start must still honor lumpSumTiming: end on yearly frequency
    const yearlyStartLump = runSimulation({
      ...WLTH_DEFAULT_INPUTS,
      startAge: 30,
      endAge: 31,
      startingSum: 0,
      contributionAmount: 0,
      frequency: 'yearly',
      annualReturn: 10,
      feeRate: 0,
      inflationRate: 0,
      contributionTiming: 'start',
      annualLumpSum: 10_000,
      lumpSumTiming: 'start'
    });
    const yearlyEndLump = runSimulation({
      ...WLTH_DEFAULT_INPUTS,
      startAge: 30,
      endAge: 31,
      startingSum: 0,
      contributionAmount: 0,
      frequency: 'yearly',
      annualReturn: 10,
      feeRate: 0,
      inflationRate: 0,
      contributionTiming: 'start',
      annualLumpSum: 10_000,
      lumpSumTiming: 'end'
    });
    expect(yearlyStartLump.endingBalance).toBeCloseTo(11_000, 2);
    expect(yearlyEndLump.endingBalance).toBeCloseTo(10_000, 2);

    // 2. Zero real return (annualReturn === inflationRate) yields zero phantom realTotalGrowth for oneTimeBoost
    const flatReal = runSimulation({
      ...WLTH_DEFAULT_INPUTS,
      startAge: 30,
      endAge: 31,
      startingSum: 0,
      contributionAmount: 0,
      frequency: 'yearly',
      annualReturn: 2.5,
      inflationRate: 2.5,
      feeRate: 0,
      contributionTiming: 'end',
      oneTimeBoost: 10_000,
      oneTimeBoostDate: ''
    });
    expect(flatReal.realEndingBalance).toBeCloseTo(10_000, 2);
    expect(flatReal.realTotalGrowth).toBeCloseTo(0, 2);

    // 3. Exact 6-month calendar spans in date mode produce exact 6 monthly deposits (no dropped deposit or duplicate stub)
    const janToJul = runSimulation({
      ...WLTH_DEFAULT_INPUTS,
      mode: 'date',
      startDate: '2025-01-01',
      endDate: '2025-07-01',
      startingSum: 0,
      contributionAmount: 100,
      frequency: 'monthly',
      annualReturn: 0,
      feeRate: 0,
      inflationRate: 0
    });
    expect(janToJul.totalPeriods).toBe(6);
    expect(janToJul.totalInvested).toBeCloseTo(600, 2);

    const marToSep = runSimulation({
      ...WLTH_DEFAULT_INPUTS,
      mode: 'date',
      startDate: '2025-03-01',
      endDate: '2025-09-01',
      startingSum: 0,
      contributionAmount: 100,
      frequency: 'monthly',
      annualReturn: 0,
      feeRate: 0,
      inflationRate: 0
    });
    expect(marToSep.totalPeriods).toBe(6);
    expect(marToSep.totalInvested).toBeCloseTo(600, 2);

    // 4. Compact money threshold avoids "$1000k" / "$1000M"
    expect(wlthFormatCompactMoney(999_600, 'USD')).toBe('$1M');
    expect(wlthFormatCompactMoney(999_600_000, 'USD')).toBe('$1B');
  });

  it('conserves per-period and per-year real dollars, keeps feeDrag non-negative under market losses, and rejects impossible calendar dates', () => {
    // 1. Atomic real-dollar conservation across both period and yearly rows
    const realSim = runSimulation({
      ...WLTH_DEFAULT_INPUTS,
      startAge: 25,
      endAge: 45,
      startingSum: 15_000,
      contributionAmount: 400,
      annualReturn: 8,
      inflationRate: 3,
      feeRate: 0.25,
      showRealDollars: true
    });
    const sumRealRowContrib = realSim.rows.reduce((s, r) => s + r.realContribution, 0);
    const sumRealRowGrowth = realSim.rows.reduce((s, r) => s + r.realGrowth, 0);
    expect(15_000 + sumRealRowContrib + sumRealRowGrowth).toBeCloseTo(realSim.realEndingBalance, 2);

    const sumRealYearContrib = realSim.years.reduce((s, y) => s + y.realContributed, 0);
    const sumRealYearGrowth = realSim.years.reduce((s, y) => s + y.realGrowth, 0);
    expect(15_000 + sumRealYearContrib + sumRealYearGrowth).toBeCloseTo(realSim.realEndingBalance, 2);

    // 2. Negative returns never emit negative feeDrag
    const bearSim = runSimulation({
      ...WLTH_DEFAULT_INPUTS,
      startAge: 30,
      endAge: 35,
      startingSum: 50_000,
      contributionAmount: 200,
      annualReturn: -5,
      feeRate: 0.5,
      inflationRate: 2
    });
    expect(bearSim.totalFeeDrag).toBeGreaterThanOrEqual(0);
    for (const r of bearSim.rows) {
      expect(r.feeDrag).toBeGreaterThanOrEqual(0);
    }

    // 3. Calendar date rollover rejection (Feb 31 must not silently become Mar 3)
    const fallback = new Date(2026, 0, 1);
    const invalidFeb = wlthParseDate('2026-02-31', fallback);
    expect(invalidFeb.getTime()).toBe(fallback.getTime());
    const validLeap = wlthParseDate('2028-02-29', fallback);
    expect(validLeap.getMonth()).toBe(1);
    expect(validLeap.getDate()).toBe(29);

    // 4. Period CSV includes Fee Drag column and executive summary handles negative growth accurately
    const periodCsv = wlthBuildScheduleCsv(analyzeWealth({ ...WLTH_DEFAULT_INPUTS, startAge: 30, endAge: 32, feeRate: 0.5 }), 'period');
    expect(periodCsv.split('\n')[0]).toContain('Fee Drag');
    const bearBrief = wlthBuildExecutiveSummary(
      analyzeWealth({ ...WLTH_DEFAULT_INPUTS, startAge: 30, endAge: 35, startingSum: 50_000, contributionAmount: 0, annualReturn: -5, feeRate: 0 })
    );
    expect(bearBrief).toContain('net market loss');
    expect(bearBrief).not.toContain('compound growth');
  });

  it('keeps effective 90-year horizon cap consistent across CSV filename, CSV rows, and Executive Summary', () => {
    const capped = analyzeWealth({
      ...WLTH_DEFAULT_INPUTS,
      mode: 'age',
      startAge: 0,
      endAge: 100
    });
    expect(capped.plan.horizonYears).toBe(90);

    const filename = wlthBuildCsvFilename(capped, 'yearly');
    expect(filename).toContain('age0-90');
    expect(filename).not.toContain('age0-100');

    const summary = wlthBuildExecutiveSummary(capped);
    expect(summary).toContain('Horizon: Age 0 → Age 90 (90 yrs');
    expect(summary).not.toContain('Age 100');

    const csvLines = wlthBuildScheduleCsv(capped, 'yearly').split('\n');
    const lastRowCols = csvLines[csvLines.length - 1]!.split(',');
    expect(Number(lastRowCols[2])).toBeCloseTo(90, 1);
  });

  it('rounds compact money boundaries cleanly without emitting $1000k/$1000M/$1000B or $10.0M/$100.0M (P2-12)', () => {
    expect(wlthFormatCompactMoney(999_499, 'USD')).toBe('$999k');
    expect(wlthFormatCompactMoney(999_500, 'USD')).toBe('$1M');
    expect(wlthFormatCompactMoney(999_499_999, 'USD')).toBe('$999M');
    expect(wlthFormatCompactMoney(999_500_000, 'USD')).toBe('$1B');
    expect(wlthFormatCompactMoney(999_499_999_999, 'USD')).toBe('$999B');
    expect(wlthFormatCompactMoney(999_500_000_000, 'USD')).toBe('$1T');
    expect(wlthFormatCompactMoney(999_499_999_999_999, 'USD')).toBe('$999T');
    expect(wlthFormatCompactMoney(10_040_000, 'USD')).toBe('$10M');
    expect(wlthFormatCompactMoney(99_960_000, 'USD')).toBe('$100M');
    expect(wlthFormatCompactMoney(9_996_000, 'USD')).toBe('$10M');
    expect(wlthFormatCompactMoney(99_950, 'USD')).toBe('$100k');
    expect(wlthFormatCompactMoney(-999_499, 'USD')).toBe('−$999k');
    expect(wlthFormatCompactMoney(-999_500, 'USD')).toBe('−$1M');
  });

  it('falls back cleanly on invalid endDate and validates oneTimeBoostDate consistently across simulation and exports (P2-15 & P2-10)', () => {
    // Invalid calendar endDate (Feb 30) and year > 2200 fall back to fallbackEnd instead of collapsing horizon to 0
    const badFebEnd = analyzeWealth({
      ...WLTH_DEFAULT_INPUTS,
      mode: 'date',
      startDate: '2026-01-01',
      endDate: '2030-02-30'
    });
    expect(badFebEnd.plan.horizonYears).toBe(47);
    expect(badFebEnd.inputs.endDate).toBe('2073-01-01');

    const overYearEnd = analyzeWealth({
      ...WLTH_DEFAULT_INPUTS,
      mode: 'date',
      startDate: '2026-01-01',
      endDate: '2300-01-01'
    });
    expect(overYearEnd.plan.horizonYears).toBe(47);
    expect(overYearEnd.inputs.endDate).toBe('2073-01-01');

    // Out-of-range boostDate (year > 2200 or impossible calendar date) is stripped to '' so simulation & summary match
    const badBoost = analyzeWealth({
      ...WLTH_DEFAULT_INPUTS,
      startingSum: 0,
      contributionAmount: 0,
      oneTimeBoost: 10_000,
      oneTimeBoostDate: '2300-01-01'
    });
    expect(badBoost.inputs.oneTimeBoostDate).toBe('');
    expect(badBoost.plan.totalInvested).toBeCloseTo(10_000, 2);
    expect(wlthBuildExecutiveSummary(badBoost)).toContain('+$10,000 boost');

    expect(
      wlthSanitizeInputs({ ...WLTH_DEFAULT_INPUTS, oneTimeBoost: 10_000, oneTimeBoostDate: '2030-02-30' }).oneTimeBoostDate
    ).toBe('');

    // Valid post-horizon boostDate (within 1900–2200) is preserved, excluded from total, warned, and omitted from summary
    const postHorizonBoost = analyzeWealth({
      ...WLTH_DEFAULT_INPUTS,
      mode: 'date',
      startDate: '2026-01-01',
      endDate: '2050-01-01',
      startingSum: 1_000,
      contributionAmount: 0,
      oneTimeBoost: 10_000,
      oneTimeBoostDate: '2060-01-01'
    });
    expect(postHorizonBoost.inputs.oneTimeBoostDate).toBe('2060-01-01');
    expect(postHorizonBoost.plan.totalInvested).toBeCloseTo(1_000, 2);
    expect(postHorizonBoost.notes.some((n) => n.text.includes('falls after your target horizon'))).toBe(true);
    expect(wlthBuildExecutiveSummary(postHorizonBoost)).not.toContain('+$10,000 boost');

    // Today's Dollars lens parity in Smart Notes & CSV headers (P2-10)
    const realFee = analyzeWealth({
      ...WLTH_DEFAULT_INPUTS,
      feeRate: 1.0,
      inflationRate: 2.5,
      showRealDollars: true
    });
    const feeNote = realFee.notes.find((n) => n.action?.patch.feeRate === 0.03);
    expect(feeNote?.text).toContain("in today's dollars");
    expect(feeNote?.text).toContain('nominal');
    expect(wlthBuildScheduleCsv(realFee, 'yearly').split('\n')[0]).toContain('Contributed (Nominal)');
    expect(wlthBuildScheduleCsv(realFee, 'period').split('\n')[0]).toContain('Contribution (Nominal)');
  });

  it('clamps yearsSinceBase on pre-plan Age Step-Up milestones so Year 1 never applies retroactive raises or interval steps (P0-5)', () => {
    const prePlan = wlthSanitizeInputs({
      ...WLTH_DEFAULT_INPUTS,
      mode: 'age',
      startAge: 35,
      endAge: 45,
      startingSum: 0,
      contributionAmount: 250,
      frequency: 'monthly',
      ageStepEnabled: true,
      ageStepMilestones: [{ age: 25, amount: 1000 }],
      intervalStepEnabled: true,
      intervalStepYears: 2,
      intervalStepAmount: 100,
      annualEscalation: 5
    });

    // Year 1 (Age 35): starts cleanly at $1,000 (not 10 years of retroactive 5% raises + 5 interval steps)
    expect(recurringContributionAt(prePlan, 1, 35)).toBeCloseTo(1000, 4);
    // Year 2 (Age 36): 1 year of 5% escalation, 0 interval steps
    expect(recurringContributionAt(prePlan, 2, 35)).toBeCloseTo(1000 * 1.05, 4);
    // Year 3 (Age 37): 1 interval step (+$100) and 2 years of 5% escalation
    expect(recurringContributionAt(prePlan, 3, 35)).toBeCloseTo(1100 * Math.pow(1.05, 2), 4);

    const analysis = analyzeWealth(prePlan);
    expect(analysis.plan.years[0]!.contributed).toBeCloseTo(1000 * 12, 2);
  });

  it('applies start-of-year annualLumpSum on fractional yearly horizons and derives finalRecurringAmount from active deposit years (P2-7, P2-8)', () => {
    // P2-7: 10.5yr horizon, $0 regular, $10k start-of-year lump sum, 0% return -> both monthly and yearly invest $110k (11 bonuses)
    const monthlyBonus = runSimulation({
      ...WLTH_DEFAULT_INPUTS,
      mode: 'date',
      startDate: '2026-01-01',
      endDate: '2036-07-01',
      startingSum: 0,
      contributionAmount: 0,
      frequency: 'monthly',
      annualReturn: 0,
      feeRate: 0,
      inflationRate: 0,
      annualLumpSum: 10_000,
      lumpSumTiming: 'start'
    });
    const yearlyBonus = runSimulation({
      ...WLTH_DEFAULT_INPUTS,
      mode: 'date',
      startDate: '2026-01-01',
      endDate: '2036-07-01',
      startingSum: 0,
      contributionAmount: 0,
      frequency: 'yearly',
      annualReturn: 0,
      feeRate: 0,
      inflationRate: 0,
      annualLumpSum: 10_000,
      lumpSumTiming: 'start'
    });
    expect(monthlyBonus.totalInvested).toBeCloseTo(110_000, 2);
    expect(yearlyBonus.totalInvested).toBeCloseTo(110_000, 2);

    // End-of-year bonus still excludes incomplete stub year cleanly
    const yearlyEndBonus = runSimulation({
      ...WLTH_DEFAULT_INPUTS,
      mode: 'date',
      startDate: '2026-01-01',
      endDate: '2036-07-01',
      startingSum: 0,
      contributionAmount: 0,
      frequency: 'yearly',
      annualReturn: 0,
      feeRate: 0,
      inflationRate: 0,
      annualLumpSum: 10_000,
      lumpSumTiming: 'end'
    });
    expect(yearlyEndBonus.totalInvested).toBeCloseTo(100_000, 2);

    // P2-8: 10.25yr yearly plan with +$500 every 5 yrs -> Year 11 has 0 deposits, so finalRecurringAmount is Year 10 ($1,500, not $2,000)
    const stubInterval = analyzeWealth({
      ...WLTH_DEFAULT_INPUTS,
      mode: 'date',
      startDate: '2026-01-01',
      endDate: '2036-04-01',
      startingSum: 0,
      contributionAmount: 1_000,
      frequency: 'yearly',
      intervalStepEnabled: true,
      intervalStepYears: 5,
      intervalStepAmount: 500
    });
    expect(stubInterval.finalRecurringAmount).toBe(1_500);
  });

  it('keeps diffYearsExact strictly monotonic across month-ends, honors start-of-stub contributions & boost midpoints, and guards sub-month/90-yr/zero-invested edge cases (W1, W2, W7)', () => {
    // W1: Strict monotonicity around Jan 31 -> Feb 27 / Feb 28 / Mar 1
    const start = wlthParseDate('2026-01-31');
    const yFeb27 = diffYearsExact(start, wlthParseDate('2026-02-27'));
    const yFeb28 = diffYearsExact(start, wlthParseDate('2026-02-28'));
    const yMar01 = diffYearsExact(start, wlthParseDate('2026-03-01'));
    expect(yFeb27).toBeLessThan(yFeb28);
    expect(yFeb28).toBeCloseTo(1 / 12, 8);
    expect(yMar01).toBeGreaterThan(yFeb28);

    // Extending 2027-02-28 by 1 day to 2027-03-01 never drops the 13th monthly deposit
    const toFeb28 = runSimulation({
      ...WLTH_DEFAULT_INPUTS,
      mode: 'date',
      startDate: '2026-01-31',
      endDate: '2027-02-28',
      startingSum: 0,
      contributionAmount: 1_000,
      frequency: 'monthly',
      annualReturn: 0,
      feeRate: 0,
      inflationRate: 0
    });
    const toMar01 = runSimulation({
      ...WLTH_DEFAULT_INPUTS,
      mode: 'date',
      startDate: '2026-01-31',
      endDate: '2027-03-01',
      startingSum: 0,
      contributionAmount: 1_000,
      frequency: 'monthly',
      annualReturn: 0,
      feeRate: 0,
      inflationRate: 0
    });
    expect(toFeb28.totalInvested).toBeCloseTo(13_000, 2);
    expect(toMar01.totalInvested).toBeCloseTo(13_000, 2);

    // W2: contributionTiming = 'start' on a 6-month yearly stub matches lumpSumTiming = 'start'
    const stubStartContrib = runSimulation({
      ...WLTH_DEFAULT_INPUTS,
      mode: 'date',
      startDate: '2026-01-01',
      endDate: '2026-07-01',
      startingSum: 0,
      contributionAmount: 10_000,
      frequency: 'yearly',
      annualReturn: 10,
      feeRate: 0,
      inflationRate: 0,
      contributionTiming: 'start'
    });
    const stubStartLump = runSimulation({
      ...WLTH_DEFAULT_INPUTS,
      mode: 'date',
      startDate: '2026-01-01',
      endDate: '2026-07-01',
      startingSum: 0,
      contributionAmount: 0,
      frequency: 'yearly',
      annualReturn: 10,
      feeRate: 0,
      inflationRate: 0,
      annualLumpSum: 10_000,
      lumpSumTiming: 'start'
    });
    expect(stubStartContrib.totalInvested).toBeCloseTo(10_000, 2);
    expect(stubStartContrib.endingBalance).toBeCloseTo(stubStartLump.endingBalance, 2);

    // Zero-invested stub plan sets hasPlan = false
    const zeroStubEnd = analyzeWealth({
      ...WLTH_DEFAULT_INPUTS,
      mode: 'date',
      startDate: '2026-01-01',
      endDate: '2026-07-01',
      startingSum: 0,
      contributionAmount: 10_000,
      frequency: 'yearly',
      contributionTiming: 'end'
    });
    expect(zeroStubEnd.plan.totalInvested).toBe(0);
    expect(zeroStubEnd.hasPlan).toBe(false);

    // W7: oneTimeBoostDate 1 day before stub end snaps to end-of-stub ($0 growth, not 4 months of compounding)
    const lateStubBoost = runSimulation({
      ...WLTH_DEFAULT_INPUTS,
      mode: 'date',
      startDate: '2026-01-01',
      endDate: '2026-05-01',
      startingSum: 0,
      contributionAmount: 0,
      frequency: 'yearly',
      annualReturn: 12,
      feeRate: 0,
      inflationRate: 0,
      oneTimeBoost: 100_000,
      oneTimeBoostDate: '2026-04-30'
    });
    expect(lateStubBoost.endingBalance).toBeCloseTo(100_000, 2);

    // Low: sub-month horizon formats in days (never "0 yrs") and 90-year cap emits an info note
    expect(formatYearsShort(10 / 365.25)).toBe('10 days');
    const capped90 = analyzeWealth({ ...WLTH_DEFAULT_INPUTS, mode: 'age', startAge: 0, endAge: 100 });
    expect(capped90.notes.some((n) => n.text.includes('capped at 90 years'))).toBe(true);
  });

  it('parses European/fr-CA decimal commas safely, interpolates fractional Age endDates, filters superseded/unreached age steps, and formats sub-month fee notes', () => {
    // 1. European / French-Canadian decimal-comma parsing without breaking English comma Backspace
    expect(wlthParseCurrencyInput('1.250,50 €')).toBe(1250.5);
    expect(wlthParseCurrencyInput('500 000,50 €')).toBe(500000.5);
    expect(wlthParseCurrencyInput('12,50 €')).toBe(12.5);
    expect(wlthParseCurrencyInput('75,00')).toBe(7500);
    expect(wlthFormatLiveCurrencyInput('1.250,50 €', 10).value).toBe('1,250.50');
    expect(wlthFormatLiveCurrencyInput('75,00', 5).value).toBe('7,500');

    // 2. Fractional Age mode (18 -> 18.2, horizon 0.2 yrs = 2.4 mos) gives monotonic distinct dates for Period 2 vs Period 3 stub
    const fracAge = runSimulation({
      ...WLTH_DEFAULT_INPUTS,
      mode: 'age',
      startAge: 18,
      endAge: 18.2,
      startDate: '2026-01-01',
      frequency: 'monthly',
      startingSum: 10_000,
      contributionAmount: 100
    });
    expect(fracAge.rows.length).toBe(3);
    expect(fracAge.rows[2]!.date.getTime()).toBeGreaterThan(fracAge.rows[1]!.date.getTime());

    // 3. getEffectiveAgeMilestones drops superseded pre-startAge steps AND unreached fractional end-age steps (64.5 on 18->65)
    const stepsInp = {
      ...WLTH_DEFAULT_INPUTS,
      startAge: 35,
      endAge: 65,
      ageStepEnabled: true,
      ageStepMilestones: [
        { age: 25, amount: 500 },
        { age: 30, amount: 1000 },
        { age: 40, amount: 1500 },
        { age: 64.5, amount: 2500 }
      ]
    };
    const effSteps = getEffectiveAgeMilestones(stepsInp, 30, 35);
    expect(effSteps.map((m) => m.age)).toEqual([30, 40]);

    // 4. Sub-month horizon high-fee note uses formatYearsShort (never "over 0.0 years")
    const subMonthFee = analyzeWealth({
      ...WLTH_DEFAULT_INPUTS,
      mode: 'date',
      startDate: '2026-01-01',
      endDate: '2026-01-16', // 15 days (< 0.05 yr)
      startingSum: 100_000_000,
      contributionAmount: 0,
      annualReturn: 10,
      feeRate: 2.0
    });
    const feeNote = subMonthFee.notes.find((n) => n.text.includes('annual fee reduces'));
    expect(feeNote).toBeDefined();
    expect(feeNote!.text).not.toContain('0.0 years');
    expect(feeNote!.text).toContain('days');
  });
});
