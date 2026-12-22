import { describe, expect, it } from 'vitest';
import { WLTH_DEFAULT_INPUTS } from '../../wealth/src/core/presets.js';
import { analyzeWealth, runSimulation } from '../../wealth/src/core/wealth.js';
import {
  balanceAtYears,
  wlthBuildMilestones,
  comparePlans,
  contributionSweep,
  wlthCostOfWaiting,
  marketScenariosAnalysis,
  solveContributionForGoal,
  wlthStrategyLeaderboard,
  tippingPointAnalysis
} from '../../wealth/src/core/scenarios.js';

describe('TrueWealth Scenarios, Milestones & Analytical Solvers', () => {
  const defaultAnalysis = analyzeWealth(WLTH_DEFAULT_INPUTS);

  it('generates chronological Wealth Horizons milestones ending at the target horizon', () => {
    const ms = wlthBuildMilestones(defaultAnalysis);
    expect(ms.length).toBe(5); // Crossover, $100k, 50% Growth, $1M, Age 65 Destiny
    expect(ms[ms.length - 1]!.key).toBe('horizon');
    for (let i = 1; i < ms.length; i++) {
      expect(ms[i]!.periodIndex).toBeGreaterThanOrEqual(ms[i - 1]!.periodIndex);
    }
    expect(ms.some((m) => m.key === 'crossover')).toBe(true);
    expect(ms.some((m) => m.key === 'million')).toBe(true);
    for (const m of ms) {
      expect(m.explainHeadline.length).toBeGreaterThan(20);
      expect(m.explainNumbers.length).toBeGreaterThan(20);
      expect(m.explainContext.length).toBeGreaterThan(15);
    }
    const half = ms.find((m) => m.key === 'halfgrowth')!;
    expect(half.explainHeadline).toContain('more than half');
    expect(half.explainNumbers).toContain('pure compounding profit');
  });

  it('shows strictly increasing wealth lost as start delay grows in Cost of Waiting', () => {
    const pts = wlthCostOfWaiting(defaultAnalysis);
    expect(pts.length).toBeGreaterThanOrEqual(4);
    expect(pts[0]!.delayYears).toBe(0);
    expect(pts[0]!.lostWealth).toBe(0);
    for (let i = 1; i < pts.length; i++) {
      expect(pts[i]!.lostWealth).toBeGreaterThan(pts[i - 1]!.lostWealth);
      expect(pts[i]!.endingBalance).toBeLessThan(pts[i - 1]!.endingBalance);
    }
  });

  it('ranks Ways to Grow strategies descending and includes current plan + HYSA benchmark', () => {
    const list = wlthStrategyLeaderboard(defaultAnalysis);
    expect(list.length).toBe(7);
    expect(list.some((s) => s.isCurrent)).toBe(true);
    expect(list.some((s) => s.id === 'hysa')).toBe(true);
    for (let i = 1; i < list.length; i++) {
      expect(list[i - 1]!.endingBalance).toBeGreaterThanOrEqual(list[i]!.endingBalance);
    }
    // HYSA 4% should trail S&P 500 10.2%, and Age Career Ladder + Time-Frame Step-Up strategies exist
    const sp = list.find((s) => s.id === 'sp500')!;
    const hysa = list.find((s) => s.id === 'hysa')!;
    const career = list.find((s) => s.id === 'sp500-career')!;
    const interval = list.find((s) => s.id === 'sp500-interval')!;
    expect(sp.endingBalance).toBeGreaterThan(hysa.endingBalance * 4);
    expect(career.patch?.ageStepEnabled).toBe(true);
    expect(career.endingBalance).toBeGreaterThan(sp.endingBalance);
    expect(interval.patch?.intervalStepEnabled).toBe(true);
    expect(interval.endingBalance).toBeGreaterThan(sp.endingBalance);
  });

  it('includes current contribution in contributionSweep with monotonically increasing outcomes', () => {
    const sweep = contributionSweep(defaultAnalysis);
    expect(sweep).not.toBeNull();
    expect(sweep!.points[sweep!.currentIndex]!.isCurrent).toBe(true);
    for (let i = 1; i < sweep!.points.length; i++) {
      expect(sweep!.points[i]!.endingBalance).toBeGreaterThan(sweep!.points[i - 1]!.endingBalance);
    }
  });

  it('identifies the exact Compounding Tipping Point where annual growth overtakes deposits', () => {
    const tip = tippingPointAnalysis(defaultAnalysis);
    expect(tip.crossoverYear).not.toBeNull();
    expect(tip.crossoverYear!.growth).toBeGreaterThan(tip.crossoverYear!.contributed);
    expect(tip.halfGrowthYear).not.toBeNull();
    expect(tip.halfGrowthYear!.cumulativeGrowth).toBeGreaterThanOrEqual(tip.halfGrowthYear!.cumulativeContributed);
  });

  it('computes multi-rate market scenarios and authentic 1928–2024 S&P 500 historical envelope', () => {
    const sc = marketScenariosAnalysis(defaultAnalysis);
    expect(sc.curves.length).toBeGreaterThanOrEqual(5);
    expect(sc.historical).not.toBeNull();
    const h = sc.historical!;
    expect(h.windowCount).toBe(97 - 47 + 1); // 51 authentic 47-year S&P 500 rolling periods!
    const lastIdx = h.p50.length - 1;
    expect(h.worstEnding).toBeLessThanOrEqual(h.p10[lastIdx]!);
    expect(h.p10[lastIdx]!).toBeLessThanOrEqual(h.p50[lastIdx]!);
    expect(h.p50[lastIdx]!).toBeLessThanOrEqual(h.p90[lastIdx]!);
    expect(h.p90[lastIdx]!).toBeLessThanOrEqual(h.bestEnding);
  });

  it('analytically solves Reverse Goal-Seeker contribution to exact target wealth across frequencies', () => {
    for (const frequency of ['weekly', 'bi-weekly', 'monthly', 'yearly'] as const) {
      const a = analyzeWealth({
        ...WLTH_DEFAULT_INPUTS,
        startAge: 25,
        endAge: 60,
        startingSum: 5000,
        contributionAmount: 100,
        frequency,
        annualReturn: 10.2
      });
      const goal = solveContributionForGoal(a, 2_000_000);
      expect(goal.feasible).toBe(true);
      expect(goal.requiredContribution).toBeGreaterThan(0);

      // Verify plugging requiredContribution back in reaches >= $2M and 1 dollar less falls below $2M
      const verifyAt = runSimulation({ ...a.inputs, contributionAmount: goal.requiredContribution });
      const verifyBelow = runSimulation({ ...a.inputs, contributionAmount: Math.max(0, goal.requiredContribution - 1) });
      expect(verifyAt.endingBalance).toBeGreaterThanOrEqual(2_000_000);
      expect(verifyBelow.endingBalance).toBeLessThan(2_000_000);
    }
  });

  it('compares Plan A vs Plan B deltas cleanly', () => {
    const planA = analyzeWealth({ ...WLTH_DEFAULT_INPUTS, contributionAmount: 250 });
    const planB = analyzeWealth({ ...WLTH_DEFAULT_INPUTS, contributionAmount: 500 });
    const cmp = comparePlans(planB, planA);
    expect(cmp.endingDelta).toBeGreaterThan(2_000_000);
    expect(cmp.investedDelta).toBe(250 * 12 * 47);
    expect(cmp.monthlyIncomeDelta).toBeGreaterThan(8000);
    expect(cmp.sameCurrency).toBe(true);

    // Cross-currency comparison suppresses raw monetary subtraction
    const gbpPlan = analyzeWealth({ ...WLTH_DEFAULT_INPUTS, currency: 'GBP', contributionAmount: 500 });
    const crossCmp = comparePlans(gbpPlan, planA);
    expect(crossCmp.sameCurrency).toBe(false);
    expect(crossCmp.endingDelta).toBe(0);
    expect(crossCmp.growthDelta).toBe(0);
  });

  it('deflates costOfWaiting to today dollars over full horizon, solves goals with active ageStepEnabled, and keeps HYSA fee-free', () => {
    // 1. Cost of Waiting realEndingBalance must deflate by full horizonYears (not horizonYears - delayYears)
    const pts = wlthCostOfWaiting(defaultAnalysis);
    const delay15 = pts.find((p) => p.delayYears === 15)!;
    expect(delay15.realEndingBalance).toBeCloseTo(
      delay15.endingBalance / Math.pow(1 + WLTH_DEFAULT_INPUTS.inflationRate / 100, defaultAnalysis.plan.horizonYears),
      2
    );

    // 2. Goal-Seeker stays feasible when ageStepEnabled overrides contributionAmount from startAge
    const stepped = analyzeWealth({
      ...WLTH_DEFAULT_INPUTS,
      startAge: 25,
      endAge: 65,
      ageStepEnabled: true,
      ageStepMilestones: [
        { age: 25, amount: 500 },
        { age: 40, amount: 1000 }
      ]
    });
    const goal = solveContributionForGoal(stepped, 5_000_000);
    expect(goal.feasible).toBe(true);
    expect(goal.overridesAgeSteps).toBe(true);
    expect(goal.requiredContribution).toBeGreaterThan(0);

    // 3. Market scenarios HYSA curve is fee-free and matches hysaBaseline
    const highFee = analyzeWealth({ ...WLTH_DEFAULT_INPUTS, feeRate: 1.5 });
    const sc = marketScenariosAnalysis(highFee);
    const hysaCurve = sc.curves.find((c) => c.id === 'hysa')!;
    expect(hysaCurve.endingBalance).toBeCloseTo(highFee.hysaBaseline.endingBalance, 2);

    // 4. Starting sum >= $10M adapts Millionaire threshold above startingSum instead of misfiring at period 1
    const whale = analyzeWealth({ ...WLTH_DEFAULT_INPUTS, startingSum: 15_000_000, contributionAmount: 0 });
    const whaleMs = wlthBuildMilestones(whale);
    const mCard = whaleMs.find((m) => m.key === 'million');
    if (mCard) {
      expect(mCard.periodIndex).toBeGreaterThan(1);
    }

    // 5. Strategy Leaderboard isolates step-up modes cleanly (Double Deposits resets Career Ladder)
    const strategies = wlthStrategyLeaderboard(stepped);
    const doubleStrat = strategies.find((s) => s.id === 'sp500-double')!;
    expect(doubleStrat.patch?.ageStepEnabled).toBe(false);
    expect(doubleStrat.patch?.intervalStepEnabled).toBe(false);
    // Career Ladder omitted for startAge >= 50
    const lateStart = analyzeWealth({ ...WLTH_DEFAULT_INPUTS, startAge: 55, endAge: 70 });
    expect(wlthStrategyLeaderboard(lateStart).some((s) => s.id === 'sp500-career')).toBe(false);

    // 6. comparePlans reconciles endingDelta == investedDelta + growthDelta in Today's Dollars mode
    const realA = analyzeWealth({ ...WLTH_DEFAULT_INPUTS, contributionAmount: 250, showRealDollars: true });
    const realB = analyzeWealth({ ...WLTH_DEFAULT_INPUTS, contributionAmount: 500, showRealDollars: true });
    const cmpReal = comparePlans(realB, realA);
    expect(cmpReal.endingDelta).toBeCloseTo(cmpReal.investedDelta + cmpReal.growthDelta, 2);

    // 7. Pure-rate leaderboard benchmarks strip step-ups consistently (4% HYSA never beats 10.2% S&P 500)
    const hysaStrat = strategies.find((s) => s.id === 'hysa')!;
    const spStrat = strategies.find((s) => s.id === 'sp500')!;
    expect(spStrat.endingBalance).toBeGreaterThan(hysaStrat.endingBalance);
    expect(spStrat.realEndingBalance).toBeGreaterThan(hysaStrat.realEndingBalance);

    // 8. Milestones respect showRealDollars atomically (horizon value uses realEndingBalance)
    const realMs = wlthBuildMilestones(realA);
    const horizonMs = realMs.find((m) => m.key === 'horizon')!;
    expect(horizonMs.balance).toBeCloseTo(realA.plan.realEndingBalance, 2);
  });

  it('interpolates fractional stub horizons, guards Date-mode Cost of Waiting, populates realTotalInvested, keeps fee-free HYSA separate, and avoids goal-seeker +$1 float overshoot', () => {
    // 1. balanceAtYears interpolates smoothly across a fractional trailing stub period
    const stubSim = runSimulation({
      ...WLTH_DEFAULT_INPUTS,
      mode: 'date',
      startDate: '2026-01-01',
      endDate: '2026-07-16', // ~6.5 months -> 6 full months + ~0.5 month stub
      startingSum: 10_000,
      contributionAmount: 0,
      frequency: 'monthly',
      annualReturn: 12,
      feeRate: 0,
      inflationRate: 0
    });
    const lastFull = stubSim.rows[stubSim.rows.length - 2]!;
    const stubEnd = stubSim.rows[stubSim.rows.length - 1]!;
    const midStubY = (lastFull.elapsedYears + stubEnd.elapsedYears) / 2;
    expect(balanceAtYears(stubSim, midStubY)).toBeCloseTo((lastFull.balance + stubEnd.balance) / 2, 2);

    // 2. Date-mode wlthCostOfWaiting is not collapsed by stale startAge/endAge values
    const dateModeWithTightAges = analyzeWealth({
      ...WLTH_DEFAULT_INPUTS,
      mode: 'date',
      startDate: '2026-01-01',
      endDate: '2056-01-01',
      startAge: 64,
      endAge: 65
    });
    const dateDelayPts = wlthCostOfWaiting(dateModeWithTightAges);
    expect(dateDelayPts.length).toBeGreaterThanOrEqual(4);
    expect(dateDelayPts[dateDelayPts.length - 1]!.lostWealth).toBeGreaterThan(0);

    // 3. contributionSweep populates realTotalInvested accurately
    const sweep = contributionSweep(defaultAnalysis)!;
    for (const pt of sweep.points) {
      expect(pt.realTotalInvested).toBeGreaterThan(0);
      expect(pt.realTotalInvested).toBeLessThanOrEqual(pt.totalInvested);
    }

    // 4. Fee-free 4% HYSA benchmark stays separate when user sets 4% return + 1% fee
    const fourPctWithFee = analyzeWealth({
      ...WLTH_DEFAULT_INPUTS,
      annualReturn: 4,
      feeRate: 1
    });
    const sc = marketScenariosAnalysis(fourPctWithFee);
    const hysaCurve = sc.curves.find((c) => c.id === 'hysa');
    const customCurve = sc.curves.find((c) => c.id === 'custom' && c.isCurrent);
    expect(hysaCurve).toBeDefined();
    expect(customCurve).toBeDefined();
    expect(hysaCurve!.endingBalance).toBeGreaterThan(customCurve!.endingBalance);

    // 5. <0.5yr trailing stub does not add an extra full year to S&P 500 historical envelope
    const stubHorizon = analyzeWealth({
      ...WLTH_DEFAULT_INPUTS,
      mode: 'date',
      startDate: '2026-01-01',
      endDate: '2036-02-15' // 10.12 years -> 10 full historical years, not 11
    });
    const histSc = marketScenariosAnalysis(stubHorizon);
    expect(histSc.historical?.horizonYears).toBe(10);

    // 6. Goal-Seeker exact integer epsilon guard: $0 start, 0% return, 10y yearly, $10k target -> exact $1,000 (not $1,001)
    const exactPlan = analyzeWealth({
      ...WLTH_DEFAULT_INPUTS,
      startAge: 30,
      endAge: 40,
      startingSum: 0,
      contributionAmount: 100,
      frequency: 'yearly',
      annualReturn: 0,
      feeRate: 0,
      inflationRate: 0
    });
    const exactGoal = solveContributionForGoal(exactPlan, 10_000);
    expect(exactGoal.requiredContribution).toBe(1_000);
  });
});
