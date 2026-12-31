import { describe, expect, it } from 'vitest';
import { analyzeMortgage } from '../src/core/mortgage.js';
import {
  mtgBuildMilestones,
  compareAnalyses,
  computeRenewalStressTest,
  mtgCostOfWaiting,
  cumulativeAt,
  cumulativeInterest,
  extractStrategyInputs,
  extraPaymentSweep,
  niceStep,
  scheduleMonths,
  solveExtraForTarget,
  mtgStrategyLeaderboard,
  tippingPoint
} from '../src/core/scenarios.js';
import { mtgComputeInsights } from '../src/charts/insight-charts.js';

describe('Scenario & Decision Math Engine', () => {
  const defaultAnalysis = analyzeMortgage({
    country: 'CA',
    homePrice: 770_000,
    downPayment: 154_000,
    annualRate: 5,
    amortizationYears: 25,
    frequency: 'monthly'
  });

  const strategyAnalysis = analyzeMortgage({
    country: 'CA',
    homePrice: 770_000,
    downPayment: 154_000,
    annualRate: 5,
    amortizationYears: 25,
    frequency: 'accelerated-bi-weekly',
    extraMonthly: 200,
    annualLumpSum: 2000
  });

  describe('niceStep', () => {
    it('picks clean human-friendly steps', () => {
      expect(niceStep(0)).toBe(10);
      expect(niceStep(32)).toBe(50);
      expect(niceStep(85)).toBe(100);
      expect(niceStep(210)).toBe(250);
      expect(niceStep(750)).toBe(1000);
    });
  });

  describe('extraPaymentSweep', () => {
    it('returns null if there is no loan', () => {
      const empty = analyzeMortgage({ homePrice: 0, downPayment: 0 });
      expect(extraPaymentSweep(empty)).toBeNull();
    });

    it('generates a monotonic interest savings curve with diminishing returns', () => {
      const sweep = extraPaymentSweep(defaultAnalysis, 20);
      expect(sweep).not.toBeNull();
      if (!sweep) return;

      expect(sweep.points.length).toBe(21);
      expect(sweep.points[0]?.extraMonthly).toBe(0);
      expect(sweep.points[0]?.interestSaved).toBe(0);

      // Interest saved should strictly increase with higher extra payments
      for (let i = 1; i < sweep.points.length; i++) {
        expect(sweep.points[i]!.interestSaved).toBeGreaterThan(sweep.points[i - 1]!.interestSaved);
        expect(sweep.points[i]!.monthsSaved).toBeGreaterThanOrEqual(sweep.points[i - 1]!.monthsSaved);
      }

      // Check current point matches baseline
      expect(sweep.current.extraMonthly).toBe(0);
      expect(sweep.current.interestSaved).toBe(0);
      expect(sweep.next.extraMonthly).toBe(100);
      expect(sweep.next.interestSaved).toBeGreaterThan(0);
    });

    it('identifies prepayment cap boundary for countries with caps', () => {
      const sweep = extraPaymentSweep(defaultAnalysis);
      expect(sweep).not.toBeNull();
      if (!sweep) return;
      // Canada has 20% prepaymentCap
      expect(sweep.capExtraMonthly).toBeGreaterThan(0);
    });

    it('computes perDollar efficiency when an extra payment is active', () => {
      const sweep = extraPaymentSweep(strategyAnalysis);
      expect(sweep).not.toBeNull();
      if (!sweep) return;
      expect(sweep.current.extraMonthly).toBe(200);
      expect(sweep.perDollar).toBeGreaterThan(0);
    });

    it('keeps perDollar accurate when extraMonthly is combined with large annual lump sums (end and beginning of year/month)', () => {
      for (const extraMonthlyTiming of ['end', 'start'] as const) {
        for (const lumpSumTiming of ['end', 'start'] as const) {
          for (const extraMonthly of [200, 240]) {
            const combo = analyzeMortgage({
              country: 'CA',
              homePrice: 770_000,
              downPayment: 154_000,
              annualRate: 5,
              amortizationYears: 25,
              frequency: 'monthly',
              extraMonthly,
              extraMonthlyTiming,
              annualLumpSum: 30_000,
              lumpSumTiming,
              startDate: '2026-01-01'
            });
            const sweep = extraPaymentSweep(combo);
            expect(sweep).not.toBeNull();
            expect(sweep!.current.interestSaved).toBe(combo.interestSaved);
            expect(sweep!.perDollar).not.toBeNull();
            expect(sweep!.perDollar!).toBeGreaterThan(0.1);
            expect(sweep!.perDollar!).toBeLessThan(1.0);
          }
        }
      }
    });
  });

  describe('strategyLeaderboard', () => {
    it('returns empty array if no loan', () => {
      const empty = analyzeMortgage({ homePrice: 0, downPayment: 0 });
      expect(mtgStrategyLeaderboard(empty)).toEqual([]);
    });

    it('generates comparison strategies sorted descending by interest saved and always includes current strategy', () => {
      const list = mtgStrategyLeaderboard(defaultAnalysis);
      expect(list.length).toBe(8);

      // Must be sorted descending by interestSaved
      for (let i = 1; i < list.length; i++) {
        expect(list[i - 1]!.interestSaved).toBeGreaterThanOrEqual(list[i]!.interestSaved);
      }

      // Must contain accelerated bi-weekly, payment increase options, and the user's current strategy
      const ids = list.map((s) => s.id);
      expect(ids).toContain('accel-biweekly');
      expect(ids).toContain('inc-10');
      expect(ids).toContain('inc-25');
      expect(ids).toContain('inc-100');
      expect(ids).toContain('extra-100');
      expect(ids).toContain('extra-250');
      expect(ids).toContain('lump');
      expect(ids).toContain('current');

      // Each preset strategy should have a valid patch and positive perDollar savings
      list
        .filter((s) => !s.isCurrent)
        .forEach((s) => {
          expect(s.patch).not.toBeNull();
          expect(s.perDollar).toBeGreaterThan(0);
        });

      // Baseline current strategy is at the bottom with $0 saved
      const current = list.find((s) => s.isCurrent);
      expect(current).toBeDefined();
      expect(current?.interestSaved).toBe(0);
      expect(current?.badge).toBe('Monthly · no extras');
      expect(current?.patch).toBeNull();
    });

    it('includes user current plan tagged as isCurrent', () => {
      const list = mtgStrategyLeaderboard(strategyAnalysis);
      const current = list.find((s) => s.isCurrent);
      expect(current).toBeDefined();
      expect(current?.id).toBe('current');
      expect(current?.patch).toBeNull();
      expect(current?.interestSaved).toBe(strategyAnalysis.interestSaved);
    });

    it('preserves the entry strategy line when playing around with other strategies in Strategy Comparison', () => {
      const entry = extractStrategyInputs(strategyAnalysis.inputs);
      // Simulate user clicking "Accelerated bi-weekly" inside Strategy Comparison
      const afterClickAnalysis = analyzeMortgage({
        ...strategyAnalysis.inputs,
        frequency: 'accelerated-bi-weekly',
        extraMonthly: 0,
        annualLumpSum: 0,
        paymentIncreaseEnabled: false
      });

      const list = mtgStrategyLeaderboard(afterClickAnalysis, entry);
      const current = list.find((s) => s.isCurrent);
      expect(current).toBeDefined();
      // The current strategy bar still reflects what the user went in with before clicking around
      expect(current?.interestSaved).toBe(strategyAnalysis.interestSaved);
      expect(current?.badge).toBe('Accel. bi-weekly + $200/mo + $2,000/yr');
      // And clicking it provides a patch to restore the user's entry strategy
      expect(current?.patch).toEqual({
        frequency: 'accelerated-bi-weekly',
        extraMonthly: 200,
        extraMonthlyTiming: 'end',
        annualLumpSum: 2000,
        lumpSumTiming: 'end',
        paymentIncreaseEnabled: false,
        customPayment: 0
      });

      // Meanwhile, the preset bar they clicked is marked as isApplied
      const accelPreset = list.find((s) => s.id === 'accel-biweekly');
      expect(accelPreset?.isApplied).toBe(true);

      // Non-increase strategy presets explicitly reset customPayment to 0
      const extraPreset = list.find((s) => s.id === 'extra-100');
      expect(extraPreset?.patch?.customPayment).toBe(0);
    });

    it('flags strategies that exceed regional penalty-free prepayment caps (e.g., UK 10% cap)', () => {
      const ukAnalysis = analyzeMortgage({
        country: 'UK',
        homePrice: 500_000,
        downPayment: 100_000,
        annualRate: 8,
        amortizationYears: 20,
        frequency: 'monthly'
      });
      const ukList = mtgStrategyLeaderboard(ukAnalysis);
      const doubleUp = ukList.find((s) => s.id === 'inc-100');
      expect(doubleUp).toBeDefined();
      // In UK at 8% over 20 years, doubling the monthly payment adds >10% of loan balance per year
      expect(doubleUp?.exceedsCap).toBe(true);

      // In US (no prepayment cap), no strategy should be flagged as exceeding cap
      const usAnalysis = analyzeMortgage({
        country: 'US',
        homePrice: 500_000,
        downPayment: 100_000,
        annualRate: 8,
        amortizationYears: 20,
        frequency: 'monthly'
      });
      const usList = mtgStrategyLeaderboard(usAnalysis);
      expect(usList.every((s) => !s.exceedsCap)).toBe(true);
    });

    it('always produces integer monthsSaved values across sweep, strategies, and waiting', () => {
      const sweep = extraPaymentSweep(strategyAnalysis, 10);
      sweep?.points.forEach((p) => {
        expect(Number.isInteger(p.monthsSaved)).toBe(true);
      });
      mtgStrategyLeaderboard(strategyAnalysis).forEach((s) => {
        expect(Number.isInteger(s.monthsSaved)).toBe(true);
      });
      mtgCostOfWaiting(strategyAnalysis).forEach((w) => {
        expect(Number.isInteger(w.monthsSaved)).toBe(true);
      });
    });

    it('ranks strategies by monthsSaved at 0% interest instead of putting a 0-month baseline first', () => {
      const zeroRate = analyzeMortgage({
        country: 'CA',
        homePrice: 500_000,
        downPayment: 100_000,
        annualRate: 0,
        amortizationYears: 25,
        frequency: 'monthly'
      });
      const list = mtgStrategyLeaderboard(zeroRate);
      expect(list[0]?.id).toBe('inc-100');
      expect(list[0]?.monthsSaved).toBeGreaterThan(0);
      expect(list[list.length - 1]?.isCurrent).toBe(true);
      expect(list[list.length - 1]?.monthsSaved).toBe(0);
      for (let i = 1; i < list.length; i++) {
        expect(list[i - 1]!.monthsSaved).toBeGreaterThanOrEqual(list[i]!.monthsSaved);
      }
    });

    it('sanitizes out-of-range entryInputs so current strategy stays aligned with sanitized analysis inputs', () => {
      const list = mtgStrategyLeaderboard(defaultAnalysis, {
        frequency: 'monthly',
        extraMonthly: -500,
        annualLumpSum: -1000,
        paymentIncreaseEnabled: false,
        customPayment: 0
      });
      const current = list.find((s) => s.isCurrent);
      expect(current).toBeDefined();
      expect(current?.patch).toBeNull();
      expect(current?.extraPerYear).toBe(0);
    });

    it('honors lumpSumTiming in both the yearly lump sum preset and restored entry strategy', () => {
      const startLumpAnalysis = analyzeMortgage({
        country: 'CA',
        homePrice: 770_000,
        downPayment: 154_000,
        annualRate: 5,
        amortizationYears: 25,
        frequency: 'monthly',
        annualLumpSum: 5_000,
        lumpSumTiming: 'start',
        startDate: '2026-01-01'
      });
      const endLumpAnalysis = analyzeMortgage({
        ...startLumpAnalysis.inputs,
        lumpSumTiming: 'end'
      });

      const startList = mtgStrategyLeaderboard(startLumpAnalysis);
      const endList = mtgStrategyLeaderboard(endLumpAnalysis);

      const startPreset = startList.find((s) => s.id === 'lump')!;
      const endPreset = endList.find((s) => s.id === 'lump')!;
      expect(startPreset.interestSaved).toBeGreaterThan(endPreset.interestSaved);
      expect(startPreset.detail).toContain('beginning of year');
      expect(endPreset.detail).toContain('end of year');
      expect(startPreset.patch?.lumpSumTiming).toBe('start');

      const startCurrent = startList.find((s) => s.isCurrent)!;
      expect(startCurrent.badge).toContain('(start)');
      expect(startCurrent.interestSaved).toBe(startLumpAnalysis.interestSaved);

      // Exploring another preset and restoring keeps lumpSumTiming: 'start'
      const entry = extractStrategyInputs(startLumpAnalysis.inputs);
      const explored = analyzeMortgage({
        ...startLumpAnalysis.inputs,
        frequency: 'accelerated-bi-weekly',
        annualLumpSum: 0
      });
      const afterExplore = mtgStrategyLeaderboard(explored, entry);
      const restoreCurrent = afterExplore.find((s) => s.isCurrent)!;
      expect(restoreCurrent.patch?.lumpSumTiming).toBe('start');
      expect(restoreCurrent.patch?.annualLumpSum).toBe(5_000);
      expect(restoreCurrent.interestSaved).toBe(startLumpAnalysis.interestSaved);
    });

    it('honors extraMonthlyTiming in both flat extra presets and restored entry strategy', () => {
      const startExtraAnalysis = analyzeMortgage({
        country: 'CA',
        homePrice: 770_000,
        downPayment: 154_000,
        annualRate: 5,
        amortizationYears: 25,
        frequency: 'monthly',
        extraMonthly: 1_000,
        extraMonthlyTiming: 'start',
        startDate: '2026-01-01'
      });
      const endExtraAnalysis = analyzeMortgage({
        ...startExtraAnalysis.inputs,
        extraMonthlyTiming: 'end'
      });

      const startList = mtgStrategyLeaderboard(startExtraAnalysis);
      const endList = mtgStrategyLeaderboard(endExtraAnalysis);

      const startPreset = startList.find((s) => s.id === 'extra-250')!;
      const endPreset = endList.find((s) => s.id === 'extra-250')!;
      expect(startPreset.interestSaved).toBeGreaterThan(endPreset.interestSaved);
      expect(startPreset.detail).toContain('beginning of month');
      expect(endPreset.detail).toContain('end of month');
      expect(startPreset.patch?.extraMonthlyTiming).toBe('start');

      const startCurrent = startList.find((s) => s.isCurrent)!;
      expect(startCurrent.badge).toContain('(start)');
      expect(startCurrent.interestSaved).toBe(startExtraAnalysis.interestSaved);

      // Exploring another preset and restoring keeps extraMonthlyTiming: 'start'
      const entry = extractStrategyInputs(startExtraAnalysis.inputs);
      const explored = analyzeMortgage({
        ...startExtraAnalysis.inputs,
        frequency: 'accelerated-bi-weekly',
        extraMonthly: 0
      });
      const afterExplore = mtgStrategyLeaderboard(explored, entry);
      const restoreCurrent = afterExplore.find((s) => s.isCurrent)!;
      expect(restoreCurrent.patch?.extraMonthlyTiming).toBe('start');
      expect(restoreCurrent.patch?.extraMonthly).toBe(1_000);
      expect(restoreCurrent.interestSaved).toBe(startExtraAnalysis.interestSaved);
    });
  });

  describe('cumulativeInterest & cumulativeAt', () => {
    it('computes running cumulative interest', () => {
      const cum = cumulativeInterest(defaultAnalysis.plan);
      expect(cum.years[0]).toBe(0);
      expect(cum.interest[0]).toBe(0);
      expect(cum.interest[cum.interest.length - 1]).toBe(defaultAnalysis.plan.totalInterest);

      // Cumulative interest must be monotonically non-decreasing
      for (let i = 1; i < cum.interest.length; i++) {
        expect(cum.interest[i]!).toBeGreaterThanOrEqual(cum.interest[i - 1]!);
      }
    });

    it('interpolates cumulative interest at any year mark accurately', () => {
      const cum = cumulativeInterest(defaultAnalysis.plan);
      const at0 = cumulativeAt(cum, 0);
      expect(at0).toBe(0);

      const at5 = cumulativeAt(cum, 5);
      expect(at5).toBeGreaterThan(0);
      expect(at5).toBeLessThan(defaultAnalysis.plan.totalInterest);

      // Past loan duration should plateau at total interest
      const pastEnd = cumulativeAt(cum, 50);
      expect(pastEnd).toBe(defaultAnalysis.plan.totalInterest);
    });
  });

  describe('tippingPoint', () => {
    it('detects when monthly principal exceeds interest and aligns crossYear, crossRowIndex, and crossDate', () => {
      const tip = tippingPoint(defaultAnalysis.plan, defaultAnalysis.inputs.startDate);
      expect(tip.series.length).toBeGreaterThan(0);
      expect(tip.crossYears).not.toBeNull();
      expect(tip.crossYear).not.toBeNull();
      expect(tip.crossRowIndex).not.toBeNull();
      expect(tip.crossDate).not.toBeNull();

      // For standard 25y mortgage at 5%, crossover usually happens around year 8-12
      expect(tip.crossYears!).toBeGreaterThan(1);
      expect(tip.crossYears!).toBeLessThan(25);
      expect(tip.crossYear).toBe(Math.ceil(tip.crossRowIndex! / defaultAnalysis.plan.periodsPerYear));

      // crossDate should match the exact payment row date at crossRowIndex
      const row = defaultAnalysis.plan.rows[tip.crossRowIndex! - 1];
      expect(row).toBeDefined();
      expect(tip.crossDate?.getTime()).toBe(row?.date.getTime());

      // crossRowIndex should be the exact first sustained crossover payment
      const firstSustainedRow = defaultAnalysis.plan.rows.find((r) => r.principal + r.extra >= r.interest);
      expect(tip.crossRowIndex).toBe(firstSustainedRow?.n);

      // Even when the crossover occurs in the second half of a year (so that year's full-year average still has principal < interest),
      // tippingPoint should identify the exact payment row and year rather than skipping to the next year
      const lateInYear = analyzeMortgage({
        country: 'CA',
        homePrice: 770_000,
        downPayment: 154_000,
        annualRate: 4.8,
        amortizationYears: 25,
        frequency: 'monthly'
      });
      const lateFirstRow = lateInYear.plan.rows.find((r) => r.principal + r.extra >= r.interest)!;
      const lateTip = tippingPoint(lateInYear.plan, lateInYear.inputs.startDate);
      expect(lateTip.crossRowIndex).toBe(lateFirstRow.n);
      expect(lateTip.crossYear).toBe(Math.ceil(lateFirstRow.n / lateInYear.plan.periodsPerYear));

      const lateMilestones = mtgBuildMilestones(lateInYear);
      const lateTipMilestone = lateMilestones.find((m) => m.key === 'tipping');
      const lateNums = (lateTipMilestone?.subMetric.match(/[\d,]+(\.\d+)?/g) ?? []).map((s) =>
        Number(s.replace(/,/g, ''))
      );
      expect(lateNums.length).toBe(2);
      expect(lateNums[0]!).toBeGreaterThanOrEqual(lateNums[1]!);
    });

    it('pulls tipping point earlier with aggressive prepayment', () => {
      const baseTip = tippingPoint(defaultAnalysis.plan, defaultAnalysis.inputs.startDate);
      const stratTip = tippingPoint(strategyAnalysis.plan, strategyAnalysis.inputs.startDate);

      expect(stratTip.crossYears!).toBeLessThan(baseTip.crossYears!);
    });

    it('distinguishes true Day-1 crossover (payment #1) from mid-Year-1 crossover', () => {
      // Mid-Year-1 crossover: payment #1 has principal < interest, but Year 1 average crosses due to payment progression / lump sum
      const midYear1 = analyzeMortgage({
        country: 'CA',
        mode: 'existing',
        currentBalance: 400_000,
        annualRate: 7,
        amortizationYears: 20,
        frequency: 'monthly',
        annualLumpSum: 25_000
      });
      const firstRow = midYear1.plan.rows[0]!;
      expect(firstRow.principal + firstRow.extra).toBeLessThan(firstRow.interest);

      const midTip = tippingPoint(midYear1.plan, midYear1.inputs.startDate);
      expect(midTip.crossYear).toBe(1);
      expect(midTip.crossRowIndex).toBeGreaterThan(1);
      expect(midTip.crossYears).toBeGreaterThan(0);

      const midMilestones = mtgBuildMilestones(midYear1);
      const midExtraTip = midMilestones.find((m) => m.key === 'tipping-extra');
      expect(midExtraTip).toBeDefined();
      expect(midExtraTip?.mainMetric).toBe('Prin + Extra > Int');
      expect(midExtraTip?.descText).toBe(
        'With extra payments, total equity built exceeds bank interest.'
      );
      const midBaseTip = midMilestones.find((m) => m.key === 'tipping');
      expect(midBaseTip).toBeDefined();
      expect(midBaseTip?.mainMetric).toBe('Principal > Interest');
      expect(midBaseTip?.monthIndex).toBeGreaterThan(midExtraTip!.monthIndex);

      // True Day-1 crossover: payment #1 already has principal >= interest
      const day1 = analyzeMortgage({
        country: 'CA',
        mode: 'existing',
        currentBalance: 100_000,
        annualRate: 3,
        amortizationYears: 5,
        frequency: 'monthly'
      });
      const day1Tip = tippingPoint(day1.plan, day1.inputs.startDate);
      expect(day1Tip.crossRowIndex).toBe(1);
      expect(day1Tip.crossYears).toBe(0);

      const day1Milestones = mtgBuildMilestones(day1);
      const day1TipMilestone = day1Milestones.find((m) => m.key === 'tipping');
      expect(day1TipMilestone?.descText).toContain('From Day 1');
    });
  });

  describe('costOfWaiting', () => {
    it('returns empty array if no loan', () => {
      const empty = analyzeMortgage({ homePrice: 0, downPayment: 0 });
      expect(mtgCostOfWaiting(empty)).toEqual([]);
    });

    it('calculates increasing lost savings as delay increases', () => {
      const waiting = mtgCostOfWaiting(strategyAnalysis);
      expect(waiting.length).toBe(5); // 0, 1, 2, 3, 5 years

      expect(waiting[0]?.delayYears).toBe(0);
      expect(waiting[0]?.lostSavings).toBe(0);
      expect(waiting[0]?.interestSaved).toBe(strategyAnalysis.interestSaved);

      for (let i = 1; i < waiting.length; i++) {
        expect(waiting[i]!.lostSavings).toBeGreaterThan(waiting[i - 1]!.lostSavings);
        expect(waiting[i]!.interestSaved).toBeLessThan(waiting[i - 1]!.interestSaved);
      }
    });

    it('supports custom strategy override for example visualization', () => {
      const exampleWaiting = mtgCostOfWaiting(defaultAnalysis, [0, 1, 3], {
        frequency: 'monthly',
        extraMonthly: 150,
        annualLumpSum: 0,
        paymentIncrease: 0
      });
      expect(exampleWaiting.length).toBe(3);
      expect(exampleWaiting[0]!.interestSaved).toBeGreaterThan(0);
      expect(exampleWaiting[1]!.lostSavings).toBeGreaterThan(0);
    });

    it('does not drop valid delays when an unsorted delay exceeds amortization', () => {
      const shortLoan = analyzeMortgage({
        country: 'CA',
        mode: 'existing',
        currentBalance: 200_000,
        annualRate: 5,
        amortizationYears: 3,
        extraMonthly: 500,
        startDate: '2026-01-01'
      });
      const pts = mtgCostOfWaiting(shortLoan, [0, 5, 1]);
      expect(pts.map((p) => p.delayYears)).toEqual([0, 1]);
      expect(pts[1]!.lostSavings).toBeGreaterThan(0);
    });

    it('preserves lumpSumTiming: start across delayed phases in costOfWaiting', () => {
      const startLump = analyzeMortgage({
        country: 'CA',
        homePrice: 770_000,
        downPayment: 154_000,
        annualRate: 5,
        amortizationYears: 25,
        frequency: 'monthly',
        annualLumpSum: 10_000,
        lumpSumTiming: 'start',
        startDate: '2026-01-01'
      });
      const endLump = analyzeMortgage({
        ...startLump.inputs,
        lumpSumTiming: 'end'
      });

      const waitingStart = mtgCostOfWaiting(startLump, [0, 1, 2, 3, 5]);
      const waitingEnd = mtgCostOfWaiting(endLump, [0, 1, 2, 3, 5]);

      expect(waitingStart[0]!.interestSaved).toBe(startLump.interestSaved);
      for (let i = 1; i < waitingStart.length; i++) {
        expect(waitingStart[i]!.lostSavings).toBeGreaterThan(waitingStart[i - 1]!.lostSavings);
        expect(waitingStart[i]!.interestSaved).toBeLessThan(waitingStart[i - 1]!.interestSaved);
        // Delaying a beginning-of-year lump sum still saves more than delaying an end-of-year lump sum by the same years
        expect(waitingStart[i]!.interestSaved).toBeGreaterThan(waitingEnd[i]!.interestSaved);
      }
    });

    it('preserves extraMonthlyTiming: start across delayed phases in costOfWaiting', () => {
      const startExtra = analyzeMortgage({
        country: 'CA',
        homePrice: 770_000,
        downPayment: 154_000,
        annualRate: 5,
        amortizationYears: 25,
        frequency: 'monthly',
        extraMonthly: 2_500,
        extraMonthlyTiming: 'start',
        startDate: '2026-01-01'
      });
      const endExtra = analyzeMortgage({
        ...startExtra.inputs,
        extraMonthlyTiming: 'end'
      });

      const waitingStart = mtgCostOfWaiting(startExtra, [0, 1, 2, 3, 5]);
      const waitingEnd = mtgCostOfWaiting(endExtra, [0, 1, 2, 3, 5]);

      expect(waitingStart[0]!.interestSaved).toBe(startExtra.interestSaved);
      for (let i = 1; i < waitingStart.length; i++) {
        expect(waitingStart[i]!.lostSavings).toBeGreaterThan(waitingStart[i - 1]!.lostSavings);
        expect(waitingStart[i]!.interestSaved).toBeGreaterThan(waitingEnd[i]!.interestSaved);
      }
    });
  });

  describe('buildMilestones', () => {
    it('returns empty array when loanAmount is 0', () => {
      const empty = analyzeMortgage({ homePrice: 0, downPayment: 0 });
      expect(mtgBuildMilestones(empty)).toEqual([]);
    });

    it('builds all 4 milestone landmarks for a 25-year mortgage', () => {
      const milestones = mtgBuildMilestones(defaultAnalysis);
      expect(milestones.map((m) => m.key)).toEqual(['term', 'tipping', 'half', 'free']);
      for (const m of milestones) {
        expect(m.year).toBeGreaterThan(0);
        expect(m.monthIndex).toBeGreaterThan(0);
        expect(m.dateStr.length).toBeGreaterThan(0);
        expect(m.badgeDesktop.length).toBeGreaterThan(0);
        expect(m.pipMobile.length).toBeGreaterThan(0);
      }
      const tipMilestone = milestones.find((m) => m.key === 'tipping');
      expect(tipMilestone).toBeDefined();
      const nums = (tipMilestone?.subMetric.match(/[\d,]+(\.\d+)?/g) ?? []).map((s) =>
        Number(s.replace(/,/g, ''))
      );
      expect(nums.length).toBe(2);
      expect(nums[0]!).toBeGreaterThanOrEqual(nums[1]!);
    });

    it('omits the 5-Yr Term Renewal milestone when amortization is 5 years or less, and supports 1-year payoff', () => {
      const shortAnalysis = analyzeMortgage({
        country: 'CA',
        homePrice: 300_000,
        downPayment: 60_000,
        annualRate: 5,
        amortizationYears: 5,
        frequency: 'monthly'
      });
      const milestones = mtgBuildMilestones(shortAnalysis);
      expect(milestones.some((m) => m.key === 'term')).toBe(false);
      expect(milestones.some((m) => m.key === 'free')).toBe(true);

      const oneYearAnalysis = analyzeMortgage({
        country: 'CA',
        mode: 'existing',
        currentBalance: 50_000,
        annualRate: 5,
        amortizationYears: 1,
        frequency: 'monthly'
      });
      const oneYearMilestones = mtgBuildMilestones(oneYearAnalysis);
      expect(oneYearMilestones.map((m) => m.key)).toEqual(['tipping', 'half', 'free']);
    });

    it('differentiates Extra Tipping (Prin + Extra > Int) and Base Tipping (Principal > Interest) into 5 landmarks when extra payments pull crossover ahead', () => {
      const dualTipAnalysis = analyzeMortgage({
        country: 'CA',
        homePrice: 770_000,
        downPayment: 35_000,
        annualRate: 5,
        amortizationYears: 25,
        frequency: 'monthly',
        paymentIncreaseEnabled: true,
        customPayment: 7500
      });
      const milestones = mtgBuildMilestones(dualTipAnalysis);
      // Chronologically ordered by monthIndex: Extra Tipping (Month 1) -> Base Tipping -> 5-Yr Term -> 50% -> Free
      expect(milestones.map((m) => m.key)).toEqual([
        'tipping-extra',
        'tipping',
        'term',
        'half',
        'free'
      ]);
      for (let i = 1; i < milestones.length; i++) {
        expect(milestones[i]!.monthIndex).toBeGreaterThanOrEqual(milestones[i - 1]!.monthIndex);
      }

      const extraTip = milestones.find((m) => m.key === 'tipping-extra')!;
      const baseTip = milestones.find((m) => m.key === 'tipping')!;
      expect(extraTip.title).toBe('Extra Tipping');
      expect(extraTip.mainMetric).toBe('Prin + Extra > Int');
      expect(extraTip.monthIndex).toBe(1);
      expect(extraTip.descText).toContain('From Day 1');

      expect(baseTip.title).toBe('Base Tipping');
      expect(baseTip.mainMetric).toBe('Principal > Interest');
      expect(baseTip.monthIndex).toBeGreaterThan(extraTip.monthIndex);

      // Verify baseTip row genuinely has base scheduled principal >= interest
      const baseRow = dualTipAnalysis.plan.rows[baseTip.monthIndex - 1]!;
      expect(baseRow.principal).toBeGreaterThanOrEqual(baseRow.interest);
    });

    it('keeps Extra Tipping sub-metric >= interest and crossYears aligned with crossRowIndex on lump-sum schedules', () => {
      // Walk-back lump-sum crossover where prior full year still had annual principal+extra < interest
      const walkBack = analyzeMortgage({
        country: 'CA',
        homePrice: 770_000,
        downPayment: 154_000,
        annualRate: 5.5,
        amortizationYears: 30,
        frequency: 'monthly',
        annualLumpSum: 1_000,
        startDate: '2026-01-01'
      });
      const walkBackTip = mtgBuildMilestones(walkBack).find((m) => m.key === 'tipping-extra');
      expect(walkBackTip).toBeDefined();
      const nums = (walkBackTip!.subMetric.match(/[\d,]+(\.\d+)?/g) ?? []).map((s) => Number(s.replace(/,/g, '')));
      expect(nums.length).toBe(2);
      expect(nums[0]!).toBeGreaterThanOrEqual(nums[1]!);

      // Year 2 lump-sum crossover: crossYears must align with crossRowIndex (~1.92y, not < 1y)
      const yr2Lump = analyzeMortgage({
        country: 'CA',
        mode: 'existing',
        currentBalance: 400_000,
        annualRate: 7,
        amortizationYears: 40,
        frequency: 'monthly',
        annualLumpSum: 25_000,
        startDate: '2026-01-01'
      });
      const yr2Tip = tippingPoint(yr2Lump.plan, yr2Lump.inputs.startDate);
      expect(yr2Tip.crossYear).toBe(2);
      expect(yr2Tip.crossYears).toBeCloseTo((yr2Tip.crossRowIndex! - 1) / yr2Lump.plan.periodsPerYear, 6);

      // Single-milestone Extra Tipping (loan paid off by lump sum before baseTipRow is reached) uses annual totals
      const singleExtraTipLoan = analyzeMortgage({
        country: 'CA',
        mode: 'existing',
        currentBalance: 100_000,
        annualRate: 7,
        amortizationYears: 30,
        frequency: 'monthly',
        annualLumpSum: 100_000,
        startDate: '2026-01-01'
      });
      const singleMilestones = mtgBuildMilestones(singleExtraTipLoan);
      const singleEt = singleMilestones.find((m) => m.key === 'tipping-extra');
      expect(singleEt).toBeDefined();
      expect(singleEt!.subMetric).toContain('/yr');

      // Beginning-of-year lump sum ($25k on $400k @ 7%/20y): tips in Year 1 on Payment #1 with annual totals,
      // while Base Tipping remains separate later in the schedule.
      const startYear1Lump = analyzeMortgage({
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
      const startTip = tippingPoint(startYear1Lump.plan, startYear1Lump.inputs.startDate);
      expect(startTip.crossYear).toBe(1);
      expect(startTip.crossRowIndex).toBe(1);
      expect(startTip.crossYears).toBe(0);

      const startMilestones = mtgBuildMilestones(startYear1Lump);
      const startExtraTip = startMilestones.find((m) => m.key === 'tipping-extra');
      const startBaseTip = startMilestones.find((m) => m.key === 'tipping');
      expect(startExtraTip).toBeDefined();
      expect(startBaseTip).toBeDefined();
      expect(startExtraTip!.subMetric).toContain('/yr');
      const startNums = (startExtraTip!.subMetric.match(/[\d,]+(\.\d+)?/g) ?? []).map((s) =>
        Number(s.replace(/,/g, ''))
      );
      expect(startNums.length).toBe(2);
      expect(startNums[0]!).toBeGreaterThanOrEqual(startNums[1]!);
      expect(startBaseTip!.monthIndex).toBeGreaterThan(startExtraTip!.monthIndex);

      // Small beginning-of-year lump sum that spikes Payment #1 without tipping Year 1 totals should NOT tip in Year 1
      const smallStartLump = analyzeMortgage({
        country: 'CA',
        mode: 'existing',
        currentBalance: 400_000,
        annualRate: 7,
        amortizationYears: 20,
        frequency: 'monthly',
        annualLumpSum: 2_000,
        lumpSumTiming: 'start',
        startDate: '2026-01-01'
      });
      const smallStartTip = tippingPoint(smallStartLump.plan, smallStartLump.inputs.startDate);
      expect(smallStartTip.crossYear).toBeGreaterThan(1);
    });
  });
});


describe('Configurable Terms, Renewal Stress-Test, Reverse Goal-Seeker & Pin Comparison', () => {
  it('supports configurable term lengths (2y, 3y, 5y, Full) and country defaults', () => {
    const term3 = analyzeMortgage({
      country: 'CA',
      homePrice: 770_000,
      downPayment: 154_000,
      annualRate: 5,
      amortizationYears: 25,
      termYears: 3
    });
    const ms3 = mtgBuildMilestones(term3);
    const t3 = ms3.find((m) => m.key === 'term');
    expect(t3?.title).toBe('3-Yr Term');
    expect(t3?.year).toBe(3);

    // US defaults to Full (0) — no term renewal milestone
    const usDefault = analyzeMortgage({
      country: 'US',
      homePrice: 500_000,
      downPayment: 100_000,
      annualRate: 6,
      amortizationYears: 30
    });
    expect(usDefault.inputs.termYears).toBe(0);
    expect(mtgBuildMilestones(usDefault).some((m) => m.key === 'term')).toBe(false);
  });

  it('computes Renewal Rate Stress-Test and Prepayment Renewal Cushion accurately', () => {
    const basePlan = analyzeMortgage({
      country: 'CA',
      homePrice: 770_000,
      downPayment: 154_000,
      annualRate: 5,
      amortizationYears: 30,
      termYears: 5,
      startDate: '2026-01-01'
    });
    const stressBase = computeRenewalStressTest(basePlan, 6, 250);
    expect(stressBase).not.toBeNull();
    expect(stressBase!.termYears).toBe(5);
    expect(stressBase!.remainingAmortYears).toBe(25);
    expect(stressBase!.monthlyDelta).toBeGreaterThan(250);
    expect(stressBase!.balanceReduction).toBe(0);
    expect(stressBase!.previewBalanceReduction).toBeGreaterThan(15_000);
    expect(stressBase!.previewMonthlyCushion).toBeGreaterThan(90);

    const prepayPlan = analyzeMortgage({
      ...basePlan.inputs,
      extraMonthly: 250
    });
    const stressPrepay = computeRenewalStressTest(prepayPlan, 6);
    expect(stressPrepay).not.toBeNull();
    expect(stressPrepay!.balanceReduction).toBeGreaterThan(15_000);
    expect(stressPrepay!.monthlyCushion).toBeGreaterThan(90);
    expect(stressPrepay!.renewalMonthly).toBeLessThan(stressBase!.renewalMonthly);

    // Beginning-of-month extra reduces Year-5 renewal balance further than end-of-month (both active and preview)
    const prepayStartPlan = analyzeMortgage({
      ...basePlan.inputs,
      extraMonthly: 250,
      extraMonthlyTiming: 'start'
    });
    const stressPrepayStart = computeRenewalStressTest(prepayStartPlan, 6);
    expect(stressPrepayStart!.balanceReduction).toBeGreaterThan(stressPrepay!.balanceReduction);

    const baseStartTiming = analyzeMortgage({ ...basePlan.inputs, extraMonthlyTiming: 'start' });
    const stressPreviewStart = computeRenewalStressTest(baseStartTiming, 6, 250);
    expect(stressPreviewStart!.previewBalanceReduction).toBeCloseTo(stressPrepayStart!.balanceReduction, 1);
    expect(stressPreviewStart!.previewBalanceReduction).toBeGreaterThan(stressBase!.previewBalanceReduction);

    // Full term (0) returns null
    const fullTerm = analyzeMortgage({ ...basePlan.inputs, termYears: 0 });
    expect(computeRenewalStressTest(fullTerm, 6)).toBeNull();

    // Paid off before renewal
    const fastClear = analyzeMortgage({ ...basePlan.inputs, extraMonthly: 12_000 });
    const stressFast = computeRenewalStressTest(fastClear, 7);
    expect(stressFast?.paidOffBeforeRenewal).toBe(true);
    expect(stressFast?.planBalanceAtTerm).toBe(0);
    expect(stressFast?.renewalMonthly).toBe(0);
  });

  it('solves exact extraMonthly via binary search in Reverse Goal-Seeker', () => {
    const basePlan = analyzeMortgage({
      country: 'CA',
      homePrice: 770_000,
      downPayment: 154_000,
      annualRate: 5,
      amortizationYears: 30,
      startDate: '2026-01-01'
    });

    const goal15 = solveExtraForTarget(basePlan, 180); // 15 years
    expect(goal15).not.toBeNull();
    expect(goal15!.alreadyOnTrack).toBe(false);
    expect(goal15!.requiredExtraMonthly).toBeGreaterThan(1000);
    expect(goal15!.interestSavedVsCurrent).toBeGreaterThan(200_000);

    // Verify applying requiredExtraMonthly actually retires the mortgage within 180 months
    const applied = analyzeMortgage({
      ...basePlan.inputs,
      extraMonthly: goal15!.requiredExtraMonthly
    });
    expect(scheduleMonths(applied.plan)).toBeLessThanOrEqual(180.25);

    // Already on track when target >= current duration
    const easyGoal = solveExtraForTarget(basePlan, 360);
    expect(easyGoal?.alreadyOnTrack).toBe(true);
    expect(easyGoal?.requiredExtraMonthly).toBe(0);
  });

  it('computes accurate Plan A vs. Plan B deltas including condo/HOA fee differences', () => {
    const condo = analyzeMortgage({
      country: 'CA',
      homePrice: 700_000,
      downPayment: 140_000,
      annualRate: 4.89,
      amortizationYears: 30,
      feesMonthly: 650
    });
    const townhome = analyzeMortgage({
      country: 'CA',
      homePrice: 700_000,
      downPayment: 140_000,
      annualRate: 4.69,
      amortizationYears: 25,
      feesMonthly: 0
    });

    const delta = compareAnalyses(townhome, condo);
    expect(delta.hasHousingCostDiff).toBe(true);
    expect(delta.interestDelta).toBeLessThan(0); // Townhome saves massive interest
    expect(delta.monthsDelta).toBe(-60); // 5 years sooner
    expect(delta.monthlyHousingDelta).toBeLessThan(delta.monthlyPaymentDelta); // $650/mo lower fees
  });

  it('isolates AU offset ROI, tracks oneTimeLumpSum cleanly, and uses actual prepaid totals in strategyLeaderboard', () => {
    const auOffset = analyzeMortgage({
      country: 'AU',
      homePrice: 800_000,
      downPayment: 160_000,
      annualRate: 6,
      amortizationYears: 30,
      offsetBalance: 200_000
    });
    const extra100 = mtgStrategyLeaderboard(auOffset).find((s) => s.id === 'extra-100')!;
    expect(extra100.perDollar).toBeGreaterThan(0.1);
    expect(extra100.perDollar).toBeLessThan(2);

    const auFull = analyzeMortgage({ ...auOffset.inputs, offsetBalance: 640_000 });
    expect(mtgStrategyLeaderboard(auFull).find((s) => s.id === 'extra-100')!.perDollar).toBe(0);

    // One-time lump sum included in perDollar, exceedsCap, and does not leak from active into entryInputs
    const bigOnce = analyzeMortgage({
      country: 'CA',
      homePrice: 770_000,
      downPayment: 154_000,
      annualRate: 5,
      amortizationYears: 25,
      startDate: '2026-01-01',
      oneTimeLumpSum: 200_000,
      oneTimeLumpSumDate: '2026-01-01'
    });
    const curBigOnce = mtgStrategyLeaderboard(bigOnce).find((s) => s.isCurrent)!;
    expect(curBigOnce.exceedsCap).toBe(true);
    expect(curBigOnce.perDollar).toBeGreaterThan(1);
    expect(curBigOnce.perDollar).toBeLessThan(3);

    const entry500 = extractStrategyInputs(
      analyzeMortgage({ ...bigOnce.inputs, oneTimeLumpSum: 0, extraMonthly: 500 }).inputs
    );
    const activeCombo = analyzeMortgage({ ...bigOnce.inputs, extraMonthly: 100, oneTimeLumpSum: 50_000 });
    const comboBoard = mtgStrategyLeaderboard(activeCombo, entry500);
    expect(comboBoard.find((s) => s.isCurrent)!.badge).not.toContain('one-time');
    expect(comboBoard.find((s) => s.id === 'extra-100')!.isApplied).toBe(false);

    // Short 2-year loan end-of-year lump sum uses actual prepaid ($2,000, not $4,000)
    const shortLoan = analyzeMortgage({
      country: 'CA',
      mode: 'existing',
      currentBalance: 100_000,
      annualRate: 5,
      amortizationYears: 2,
      lumpSumTiming: 'end',
      startDate: '2026-01-01'
    });
    const lumpStrat = mtgStrategyLeaderboard(shortLoan).find((s) => s.id === 'lump')!;
    expect(lumpStrat.perDollar).toBeCloseTo(lumpStrat.interestSaved / 2000, 3);
  });

  it('keeps costOfWaiting monotonic for future one-time lump sums, isolates AU offset on custom strategies, and guards tiny delays', () => {
    const futureOnce = analyzeMortgage({
      country: 'CA',
      homePrice: 770_000,
      downPayment: 154_000,
      annualRate: 5,
      amortizationYears: 25,
      startDate: '2026-01-01',
      oneTimeLumpSum: 50_000,
      oneTimeLumpSumDate: '2030-01-01'
    });
    const waitPts = mtgCostOfWaiting(futureOnce, [0, 1, 2, 3, 5]);
    for (let i = 1; i < waitPts.length; i++) {
      expect(waitPts[i]!.interestSaved).toBeLessThan(waitPts[i - 1]!.interestSaved);
      expect(waitPts[i]!.lostSavings).toBeGreaterThan(waitPts[i - 1]!.lostSavings);
    }

    // Small fractional delay rounds safely without crashing
    expect(() => mtgCostOfWaiting(futureOnce, [0, 0.01, 1])).not.toThrow();
    expect(mtgCostOfWaiting(futureOnce, [0, 0.01, 1]).length).toBe(3);

    // Explicit custom strategy does not inherit AU offset balance
    const auOffset = analyzeMortgage({
      country: 'AU',
      homePrice: 800_000,
      downPayment: 160_000,
      annualRate: 6,
      amortizationYears: 30,
      offsetBalance: 100_000
    });
    const auNoOffset = analyzeMortgage({ ...auOffset.inputs, offsetBalance: 0 });
    const customStrat = { frequency: 'monthly' as const, extraMonthly: 150, annualLumpSum: 0, paymentIncrease: 0 };
    expect(mtgCostOfWaiting(auOffset, [0, 1], customStrat)[0]!.interestSaved).toBeCloseTo(
      mtgCostOfWaiting(auNoOffset, [0, 1], customStrat)[0]!.interestSaved,
      2
    );
  });

  it('guards buildMilestones, computeRenewalStressTest, solveExtraForTarget, and extraPaymentSweep edge cases', () => {
    // Instant start-of-month payoff does not emit bogus "$0 vs $0" Base Tipping
    const instant = analyzeMortgage({
      country: 'CA',
      mode: 'existing',
      currentBalance: 100_000,
      annualRate: 7,
      amortizationYears: 30,
      extraMonthly: 150_000,
      extraMonthlyTiming: 'start'
    });
    const instantMs = mtgBuildMilestones(instant);
    expect(instantMs.some((m) => m.subMetric.includes('$0 vs $0'))).toBe(false);
    expect(instantMs.some((m) => m.key === 'half')).toBe(false);

    // Recurring extraMonthly >= oneTimeLumpSum does not trigger annual totals on unrelated tipping row
    const smallOnce = analyzeMortgage({
      country: 'US',
      mode: 'existing',
      currentBalance: 500_000,
      annualRate: 6,
      amortizationYears: 30,
      startDate: '2026-01-01',
      extraMonthly: 500,
      oneTimeLumpSum: 400,
      oneTimeLumpSumDate: '2026-01-01'
    });
    const tipMs = mtgBuildMilestones(smallOnce).find((m) => m.key === 'tipping-extra');
    expect(tipMs?.subMetric).not.toContain('/yr');

    // Short remaining amortization (< 0.5y) is not clamped up to 0.5y in renewal stress test
    const shortRem = analyzeMortgage({
      country: 'CA',
      mode: 'existing',
      currentBalance: 300_000,
      annualRate: 5,
      amortizationYears: 5.2,
      termYears: 5
    });
    const renewal = computeRenewalStressTest(shortRem, 5)!;
    expect(renewal.remainingAmortYears).toBeCloseTo(0.2, 2);
    expect(Math.abs(renewal.monthlyDelta)).toBeLessThan(20);

    // Goal-seeker: 1-month target on bi-weekly converges, NaN returns null, exceedsCap accounts for one-time lump
    const usBw = analyzeMortgage({
      country: 'US',
      homePrice: 625_000,
      downPayment: 125_000,
      annualRate: 6,
      amortizationYears: 30,
      frequency: 'bi-weekly'
    });
    expect(solveExtraForTarget(usBw, NaN)).toBeNull();
    const oneMo = solveExtraForTarget(usBw, 1)!;
    expect(oneMo.projectedMonths).toBeLessThanOrEqual(1);

    const nearCap = analyzeMortgage({
      country: 'CA',
      homePrice: 770_000,
      downPayment: 154_000,
      annualRate: 5,
      amortizationYears: 25,
      startDate: '2026-01-01',
      oneTimeLumpSum: 120_000,
      oneTimeLumpSumDate: '2026-01-01'
    });
    expect(solveExtraForTarget(nearCap, 180)!.exceedsCap).toBe(true);

    // extraPaymentSweep guards steps <= 0 cleanly
    const clampedSweep = extraPaymentSweep(usBw, 0)!;
    expect(Number.isFinite(clampedSweep.maxExtra)).toBe(true);
    expect(clampedSweep.points.length).toBe(2);
  });

  it('propagates additionalLumpSums across sweep, leaderboard, costOfWaiting, renewal stress test, and goal-seeker', () => {
    const single = analyzeMortgage({
      country: 'CA',
      homePrice: 770_000,
      downPayment: 154_000,
      annualRate: 5,
      amortizationYears: 25,
      termYears: 5,
      startDate: '2026-01-01',
      oneTimeLumpSum: 50_000,
      oneTimeLumpSumDate: '2027-07-01'
    });
    const multi = analyzeMortgage({
      ...single.inputs,
      additionalLumpSums: [
        { amount: 25_000, date: '2028-07-01' },
        { amount: 20_000, date: '2029-07-01' }
      ]
    });

    // 1. Extra sweep includes all scheduled lump sums at $0/mo extra
    const singleSweep = extraPaymentSweep(single)!;
    const multiSweep = extraPaymentSweep(multi)!;
    expect(multiSweep.points[0]!.interestSaved).toBeGreaterThan(singleSweep.points[0]!.interestSaved);
    expect(multiSweep.current.totalInterest).toBe(multi.plan.totalInterest);

    // 2. Strategy leaderboard describes multiple lump sums and restores them cleanly
    const board = mtgStrategyLeaderboard(multi);
    const cur = board.find((s) => s.isCurrent)!;
    expect(cur.badge).toContain('lump sums');
    expect(cur.badge).not.toContain('one-time');
    expect(cur.interestSaved).toBe(multi.interestSaved);

    // Applying a preset clears additionalLumpSums; current entry restores them
    const preset = board.find((s) => s.id === 'extra-250')!;
    expect(preset.patch?.additionalLumpSums).toEqual([]);
    const afterPreset = analyzeMortgage({ ...multi.inputs, ...preset.patch });
    const restoredBoard = mtgStrategyLeaderboard(afterPreset, extractStrategyInputs(multi.inputs));
    const restoreCur = restoredBoard.find((s) => s.isCurrent)!;
    expect(restoreCur.patch?.oneTimeLumpSum).toBe(50_000);
    expect(restoreCur.patch?.additionalLumpSums).toEqual([
      { amount: 25_000, date: '2028-07-01' },
      { amount: 20_000, date: '2029-07-01' }
    ]);

    // 3. Cost of waiting shifts all future lump sums monotonically
    const waitPts = mtgCostOfWaiting(multi, [0, 1, 2, 3, 5]);
    expect(waitPts.length).toBe(5);
    for (let i = 1; i < waitPts.length; i++) {
      expect(waitPts[i]!.interestSaved).toBeLessThan(waitPts[i - 1]!.interestSaved);
      expect(waitPts[i]!.lostSavings).toBeGreaterThan(waitPts[i - 1]!.lostSavings);
    }

    // 4. Renewal stress test reflects all lump sums occurring before Year 5 renewal
    const singleRenewal = computeRenewalStressTest(single, 6)!;
    const multiRenewal = computeRenewalStressTest(multi, 6)!;
    expect(multiRenewal.planBalanceAtTerm).toBeLessThan(singleRenewal.planBalanceAtTerm - 40_000);
    expect(multiRenewal.monthlyCushion).toBeGreaterThan(singleRenewal.monthlyCushion);

    // 5. Reverse goal-seeker requires strictly less extraMonthly with additional future lump sums
    const singleGoal = solveExtraForTarget(single, 180)!;
    const multiGoal = solveExtraForTarget(multi, 180)!;
    expect(multiGoal.requiredExtraMonthly).toBeLessThan(singleGoal.requiredExtraMonthly);
  });

  it('integrates New Zealand offset accounts, Year-2 renewal stress test, and 5% prepayment cap across scenarios', () => {
    const nz = analyzeMortgage({
      country: 'NZ',
      homePrice: 800_000,
      downPayment: 160_000,
      annualRate: 6,
      amortizationYears: 30,
      termYears: 2,
      startDate: '2026-01-01',
      offsetBalance: 80_000
    });

    // Strategy leaderboard isolates NZ offset ROI and labels offset cleanly
    const board = mtgStrategyLeaderboard(nz);
    const cur = board.find((s) => s.isCurrent)!;
    expect(cur.badge).toContain('$80,000 offset');
    expect(cur.perDollar).toBe(0);

    // Year-2 renewal stress-test reflects NZ offset balance reduction & monthly cushion
    const renewal = computeRenewalStressTest(nz, 7)!;
    expect(renewal.termYears).toBe(2);
    expect(renewal.balanceReduction).toBeGreaterThan(9_000);
    expect(renewal.monthlyCushion).toBeGreaterThan(50);

    // Reverse goal-seeker accounts for NZ offset and flags NZ 5% prepayment cap when exceeded
    const goal = solveExtraForTarget(nz, 120)!;
    expect(goal.exceedsCap).toBe(true);
  });

  it('requires sustained crossover in tippingPoint, guards cross-currency compareAnalyses, and rounds renewal remainingAmortYears', () => {
    // Transient Year-2 one-time lump sum must not claim permanent crossover in Year 2
    const transient = analyzeMortgage({
      country: 'CA',
      homePrice: 770_000,
      downPayment: 154_000,
      annualRate: 5,
      amortizationYears: 25,
      startDate: '2026-01-01',
      oneTimeLumpSum: 35_000,
      oneTimeLumpSumDate: '2027-01-01'
    });
    const tip = tippingPoint(transient.plan, transient.inputs.startDate);
    expect(tip.crossYear).toBeGreaterThanOrEqual(9);

    // Cross-currency compareAnalyses suppresses raw monetary deltas while keeping monthsDelta
    const usPlan = analyzeMortgage({ country: 'US', homePrice: 500_000, downPayment: 100_000, annualRate: 5, amortizationYears: 25 });
    const ukPlan = analyzeMortgage({ country: 'UK', homePrice: 500_000, downPayment: 100_000, annualRate: 5, amortizationYears: 25 });
    const crossDelta = compareAnalyses(ukPlan, usPlan);
    expect(crossDelta.sameCurrency).toBe(false);
    expect(crossDelta.monthlyPaymentDelta).toBe(0);
    expect(crossDelta.loanDelta).toBe(0);
    expect(crossDelta.interestDelta).toBe(0);

    // Renewal remainingAmortYears cleanly rounded (no 0.08333333333333333 leak)
    const tinyRem = analyzeMortgage({
      country: 'CA',
      mode: 'existing',
      currentBalance: 300_000,
      annualRate: 5,
      amortizationYears: 5.05,
      termYears: 5
    });
    const ren = computeRenewalStressTest(tinyRem, 5)!;
    expect(ren.remainingAmortYears).toBe(0.08);

    // Year-1 annual-average crossover already starts crossed on series[0], so visualCrossYears is 0 (no floating mid-air dot)
    // while exact crossYears remains aligned to the mid-year crossover payment row.
    const midYr1 = analyzeMortgage({
      country: 'CA',
      mode: 'existing',
      currentBalance: 400_000,
      annualRate: 7,
      amortizationYears: 20,
      frequency: 'monthly',
      annualLumpSum: 25_000,
      startDate: '2026-01-01'
    });
    const midYr1Tip = tippingPoint(midYr1.plan, midYr1.inputs.startDate);
    expect(midYr1Tip.crossYear).toBe(1);
    expect(midYr1Tip.crossRowIndex).toBeGreaterThan(1);
    expect(midYr1Tip.crossYears!).toBeGreaterThan(0);
    expect(midYr1Tip.visualCrossYears).toBe(0);

    // Fractional amortization rounding to <= termYears * 12 (5.04y -> 60 months with 5y term) suppresses renewal stress test
    const roundsToTerm = analyzeMortgage({
      country: 'CA',
      mode: 'existing',
      currentBalance: 300_000,
      annualRate: 5,
      amortizationYears: 5.04,
      termYears: 5
    });
    expect(computeRenewalStressTest(roundsToTerm, 6)).toBeNull();
  });

  it('ignores post-payoff lump sums in strategy leaderboard and Cost of Waiting example mode (P2-1)', () => {
    const postPayoff = analyzeMortgage({
      country: 'CA',
      mode: 'existing',
      currentBalance: 300_000,
      annualRate: 5,
      amortizationYears: 5,
      frequency: 'bi-weekly',
      startDate: '2026-01-01',
      oneTimeLumpSum: 50_000,
      oneTimeLumpSumDate: '2099-01-01'
    });
    const leaderboard = mtgStrategyLeaderboard(postPayoff, extractStrategyInputs(postPayoff.inputs));
    expect(
      leaderboard.some(
        (bar) =>
          bar.label.includes('50,000') ||
          (bar.badge ?? '').includes('50,000') ||
          bar.detail.includes('50,000') ||
          (bar.oneTimeExtra ?? 0) > 0
      )
    ).toBe(false);

    const insights = mtgComputeInsights(postPayoff);
    expect(insights.waitingIsExample).toBe(true);
  });

  it('solves high-balance Goal-Seeker targets past 1e7 and flags unreachable targets cleanly (P2-2)', () => {
    const hundredM = analyzeMortgage({
      country: 'CA',
      mode: 'existing',
      currentBalance: 100_000_000,
      annualRate: 5,
      amortizationYears: 25,
      frequency: 'monthly',
      startDate: '2026-01-01'
    });
    const sixMonthGoal = solveExtraForTarget(hundredM, 6);
    expect(sixMonthGoal).not.toBeNull();
    expect(sixMonthGoal!.targetReachable).toBe(true);
    expect(sixMonthGoal!.requiredExtraMonthly).toBeGreaterThan(1e7);
    expect(sixMonthGoal!.projectedMonths).toBeLessThanOrEqual(6);

    // $1B bi-weekly loan targeting 1 month requires > $1B/mo extra (3 bi-weekly periods > 1.25 mos)
    const billionLoan = analyzeMortgage({
      country: 'CA',
      mode: 'existing',
      currentBalance: 1_000_000_000,
      annualRate: 12,
      amortizationYears: 25,
      frequency: 'bi-weekly',
      startDate: '2026-01-01'
    });
    const impossibleGoal = solveExtraForTarget(billionLoan, 1);
    expect(impossibleGoal).not.toBeNull();
    expect(impossibleGoal!.targetReachable).toBe(false);
  });

  it('reconciles accelerated bi-weekly and accelerated weekly renewal cushion identically with monthlyDelta at 0% shock (P0-10)', () => {
    for (const frequency of ['accelerated-bi-weekly', 'accelerated-weekly'] as const) {
      const accel = analyzeMortgage({
        country: 'CA',
        homePrice: 770_000,
        downPayment: 154_000,
        annualRate: 5,
        amortizationYears: 25,
        termYears: 5,
        frequency,
        startDate: '2026-01-01'
      });

      // At 0% rate shock (renewalRate === 5%), monthlyDelta is negative and monthlyCushion matches Math.abs(monthlyDelta) exactly
      const zeroShock = computeRenewalStressTest(accel, 5)!;
      expect(zeroShock.monthlyDelta).toBeLessThan(0);
      expect(zeroShock.monthlyCushion).toBeCloseTo(Math.abs(zeroShock.monthlyDelta), 2);

      // At +1% shock, cushion scales on the same accelerated cadence (13/12 vs monthly)
      const upShock = computeRenewalStressTest(accel, 6)!;
      expect(upShock.monthlyCushion).toBeGreaterThan(zeroShock.monthlyCushion);
    }

    // Preview cushion on regular bi-weekly uses the active cadence consistently
    const regBiweekly = analyzeMortgage({
      country: 'CA',
      homePrice: 770_000,
      downPayment: 154_000,
      annualRate: 5,
      amortizationYears: 25,
      termYears: 5,
      frequency: 'bi-weekly',
      startDate: '2026-01-01'
    });
    const preview = computeRenewalStressTest(regBiweekly, 6, 250)!;
    const withExtra = analyzeMortgage({ ...regBiweekly.inputs, extraMonthly: 250 });
    const withExtraStress = computeRenewalStressTest(withExtra, 6)!;
    expect(preview.previewMonthlyCushion).toBeCloseTo(preview.renewalMonthly - withExtraStress.renewalMonthly, 2);
  });

  it('evaluates scheduled lump sums against each sweep point payoff for accurate cap detection (P2-3)', () => {
    // CA $500k loan (20% cap = $100k/yr) + $120k Year-10 lump sum + $5,000/mo extra (pays off ~Year 7, before Year 10)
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
    expect(fastPayoff.plan.numPayments).toBeLessThan(100); // Paid off before Year 10

    const sweep = extraPaymentSweep(fastPayoff, 20)!;
    // Current $5,000/mo point pays off before Year 10 ($60k/yr <= $100k/yr cap -> not over cap)
    expect(sweep.current.overCap).toBe(false);
    // $0/mo sweep point lasts past Year 10, so the $120k lump sum applies and exceeds the $100k cap!
    expect(sweep.points[0]!.numPayments).toBeGreaterThan(120);
    expect(sweep.points[0]!.overCap).toBe(true);

    // Tooltip at $0/mo warns about exceeding the prepayment limit while $5,000/mo does not
    const insights = mtgComputeInsights(fastPayoff);
    expect(insights.sweep?.points[0]?.overCap).toBe(true);
  });

  it('prevents Goal-Seeker calendar month overshoot on weekly/semi-monthly schedules, aligns Term Renewal milestone on fractional amortizations, and plots Tipping Point partial final years within payoff (M1, M5, M6)', () => {
    // M1a: Weekly schedule starting 2026-05-15 targeting 5 yrs (60 mos -> Apr 2031) must pay off on or before Apr 2031
    const weeklyPlan = analyzeMortgage({
      country: 'CA',
      homePrice: 770_000,
      downPayment: 154_000,
      annualRate: 5,
      amortizationYears: 25,
      frequency: 'weekly',
      startDate: '2026-05-15'
    });
    const wkGoal = solveExtraForTarget(weeklyPlan, 60)!;
    expect(wkGoal.targetReachable).toBe(true);
    expect(wkGoal.projectedMonths).toBeLessThanOrEqual(60 + 1e-6);
    expect(wkGoal.projectedPayoffDate!.getFullYear() * 12 + wkGoal.projectedPayoffDate!.getMonth()).toBeLessThanOrEqual(
      2031 * 12 + 3 // Apr 2031
    );

    // M1b: Semi-monthly schedule starting 2026-05-20 targeting 15 yrs (180 mos -> Apr 2041) must pay off on or before Apr 2041
    const semiPlan = analyzeMortgage({
      country: 'CA',
      homePrice: 770_000,
      downPayment: 154_000,
      annualRate: 5,
      amortizationYears: 25,
      frequency: 'semi-monthly',
      startDate: '2026-05-20'
    });
    const smGoal = solveExtraForTarget(semiPlan, 180)!;
    expect(smGoal.targetReachable).toBe(true);
    expect(smGoal.projectedPayoffDate!.getFullYear() * 12 + smGoal.projectedPayoffDate!.getMonth()).toBeLessThanOrEqual(
      2041 * 12 + 3 // Apr 2041
    );

    // M6: Fractional 5.04y bi-weekly amortization matches computeRenewalStressTest (no orphaned Term milestone)
    const fracBiweekly = analyzeMortgage({
      country: 'CA',
      mode: 'existing',
      currentBalance: 300_000,
      annualRate: 5,
      amortizationYears: 5.04,
      termYears: 5,
      frequency: 'bi-weekly'
    });
    expect(computeRenewalStressTest(fracBiweekly, 6)).toBeNull();
    expect(mtgBuildMilestones(fracBiweekly).some((m) => m.key === 'term')).toBe(false);

    // M5: Partial final year in tippingPoint plots inside actual payoff window (not past payoff)
    const partialEnd = analyzeMortgage({
      country: 'CA',
      mode: 'existing',
      currentBalance: 300_000,
      annualRate: 5,
      amortizationYears: 25,
      extraMonthly: 200,
      startDate: '2026-01-01'
    });
    const tip = tippingPoint(partialEnd.plan, partialEnd.inputs.startDate);
    const lastPt = tip.series[tip.series.length - 1]!;
    const payoffYrs = partialEnd.plan.numPayments / partialEnd.plan.periodsPerYear;
    expect(lastPt.x).toBeLessThanOrEqual(payoffYrs);

    // Sub-year NZ loan with end-of-year lump preset: annualLumpSum doesn't trigger -> extraPerYear = 0 and exceedsCap = false
    const nzShort = analyzeMortgage({
      country: 'NZ',
      mode: 'existing',
      currentBalance: 15_000,
      annualRate: 5,
      amortizationYears: 0.5,
      frequency: 'monthly',
      lumpSumTiming: 'end'
    });
    const nzLumpStrat = mtgStrategyLeaderboard(nzShort).find((s) => s.id === 'lump')!;
    expect(nzLumpStrat.extraPerYear).toBe(0);
    expect(nzLumpStrat.exceedsCap).toBe(false);
  });
});
