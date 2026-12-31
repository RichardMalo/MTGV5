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
import { buildReal7PresetPatch } from '../../wealth/src/main.js';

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

  it('Real 7% preset preserves inflation rate, enables Today Dollars, and keeps Ways to Grow benchmark parity', () => {
    const atDefault = buildReal7PresetPatch(2.5);
    expect(atDefault.inflationRate).toBe(2.5);
    expect(atDefault.equivNominal).toBeCloseTo(9.7, 1);
    expect(atDefault.patch).toEqual({
      annualReturn: 9.7,
      inflationRate: 2.5,
      showRealDollars: true
    });

    const atCustom = buildReal7PresetPatch(3.0);
    expect(atCustom.inflationRate).toBe(3.0);
    expect(atCustom.equivNominal).toBeCloseTo(10.2, 1);
    expect(atCustom.patch.showRealDollars).toBe(true);

    const atZero = buildReal7PresetPatch(0);
    expect(atZero.inflationRate).toBe(WLTH_DEFAULT_INPUTS.inflationRate);
    expect(atZero.patch.showRealDollars).toBe(true);

    // End-to-end parity: previewed S&P 500 (10.2%) in Ways to Grow matches applied real balance exactly
    const real7Inputs = { ...WLTH_DEFAULT_INPUTS, ...atDefault.patch };
    const real7Analysis = analyzeWealth(real7Inputs);
    expect(real7Analysis.plan.realEffectiveAnnualReturn).toBeCloseTo(7.0, 1);

    const leaderboard = wlthStrategyLeaderboard(real7Analysis);
    const sp500Strat = leaderboard.find((s) => s.id === 'sp500')!;
    const appliedSp500 = analyzeWealth({ ...real7Inputs, ...sp500Strat.patch });
    expect(appliedSp500.inputs.inflationRate).toBe(2.5);
    expect(appliedSp500.plan.realEndingBalance).toBeCloseTo(sp500Strat.realEndingBalance, 2);
    expect(appliedSp500.plan.realEndingBalance).toBeGreaterThan(real7Analysis.plan.realEndingBalance);
  });

  it('computes strictly increasing positive Cost of Waiting for horizons starting at or crossing past age 95', () => {
    const startAt95 = analyzeWealth({
      ...WLTH_DEFAULT_INPUTS,
      mode: 'age',
      startAge: 95,
      endAge: 105,
      startingSum: 10_000,
      contributionAmount: 500,
      annualReturn: 8
    });
    const pts95 = wlthCostOfWaiting(startAt95);
    expect(pts95.length).toBeGreaterThanOrEqual(4);
    expect(pts95[0]!.delayYears).toBe(0);
    expect(pts95[0]!.lostWealth).toBe(0);
    for (let i = 1; i < pts95.length; i++) {
      expect(pts95[i]!.startAge).toBeGreaterThan(95);
      expect(pts95[i]!.lostWealth).toBeGreaterThan(pts95[i - 1]!.lostWealth);
      expect(pts95[i]!.endingBalance).toBeLessThan(pts95[i - 1]!.endingBalance);
    }

    // Also verify startAge = 91 -> 100 where a 5-year delay crosses past 95 to 96
    const cross95 = analyzeWealth({
      ...WLTH_DEFAULT_INPUTS,
      mode: 'age',
      startAge: 91,
      endAge: 100,
      startingSum: 10_000,
      contributionAmount: 500,
      annualReturn: 8
    });
    const ptsCross = wlthCostOfWaiting(cross95);
    const d3 = ptsCross.find((p) => p.delayYears === 3)!;
    const d5 = ptsCross.find((p) => p.delayYears === 5)!;
    expect(d5.startAge).toBe(96);
    expect(d5.lostWealth).toBeGreaterThan(d3.lostWealth);
    expect(d5.endingBalance).toBeLessThan(d3.endingBalance);
  });

  it('excludes <0.5yr trailing stub years from Crossover and labels >=0.5yr partial years accurately (P2-8)', () => {
    // 1-month trailing stub (9 yrs 1 mo): Year 9 is below crossover, Year 10 stub must NOT trigger Crossover
    const oneMonthStub = analyzeWealth({
      ...WLTH_DEFAULT_INPUTS,
      mode: 'date',
      startDate: '2026-01-01',
      endDate: '2035-02-01',
      startingSum: 1_000,
      contributionAmount: 250,
      frequency: 'monthly',
      annualReturn: 8,
      feeRate: 0,
      inflationRate: 0
    });
    expect(oneMonthStub.plan.years.length).toBe(10);
    expect(wlthBuildMilestones(oneMonthStub).find((m) => m.key === 'crossover')).toBeUndefined();
    expect(tippingPointAnalysis(oneMonthStub).crossoverYear).toBeNull();

    // 7-month partial final year (9 yrs 7 mos): if Crossover occurs in the partial year, label "(7 mo)" instead of "/yr"
    const sevenMonthStub = analyzeWealth({
      ...WLTH_DEFAULT_INPUTS,
      mode: 'date',
      startDate: '2026-01-01',
      endDate: '2035-08-01',
      startingSum: 1_000,
      contributionAmount: 250,
      frequency: 'monthly',
      annualReturn: 8,
      feeRate: 0,
      inflationRate: 0
    });
    const crossover = wlthBuildMilestones(sevenMonthStub).find((m) => m.key === 'crossover');
    expect(crossover).toBeDefined();
    expect(crossover!.year).toBe(10);
    expect(crossover!.mainMetric).toContain('(7 mo)');
    expect(crossover!.mainMetric).not.toContain('/yr');
    expect(crossover!.explainNumbers).toContain('over those 7 months');
  });

  it('caps delayed Date-mode Cost of Waiting to the 90-year effective end date instead of reporting $0 lost wealth (P0-6)', () => {
    const cappedDate = analyzeWealth({
      ...WLTH_DEFAULT_INPUTS,
      mode: 'date',
      startDate: '2026-01-01',
      endDate: '2136-01-01', // 110 years raw -> capped to 90 years (2116-01-01)
      startingSum: 10_000,
      contributionAmount: 250,
      annualReturn: 8
    });
    expect(cappedDate.plan.horizonYears).toBe(90);

    const pts = wlthCostOfWaiting(cappedDate);
    expect(pts.length).toBeGreaterThanOrEqual(4);
    expect(pts[0]!.lostWealth).toBe(0);
    for (let i = 1; i < pts.length; i++) {
      expect(pts[i]!.lostWealth).toBeGreaterThan(pts[i - 1]!.lostWealth);
      expect(pts[i]!.endingBalance).toBeLessThan(pts[i - 1]!.endingBalance);
    }
  });

  it('uses Year-1 active contribution as Reverse Goal-Seeker baseline under Age Step-Ups and labels negative-return horizons as net loss (P2-11, P2-13)', () => {
    // P2-11: startAge = 30 with pre-plan Age Step-Up { age: 25, amount: 1000 } overrides base $250/mo -> Year 1 is $1,000/mo
    const stepped = analyzeWealth({
      ...WLTH_DEFAULT_INPUTS,
      startAge: 30,
      endAge: 50,
      startingSum: 0,
      contributionAmount: 250,
      frequency: 'monthly',
      annualReturn: 8,
      ageStepEnabled: true,
      ageStepMilestones: [{ age: 25, amount: 1_000 }]
    });
    const goal = solveContributionForGoal(stepped, 1_000_000);
    expect(goal.feasible).toBe(true);
    expect(goal.overridesAgeSteps).toBe(true);
    expect(goal.deltaContribution).toBe(goal.requiredContribution - 1_000);

    // P2-13: Negative net returns label milestone copy as net loss instead of "0% market gains" / "created purely by market growth"
    const bear = analyzeWealth({
      ...WLTH_DEFAULT_INPUTS,
      startAge: 30,
      endAge: 40,
      startingSum: 50_000,
      contributionAmount: 1_000,
      annualReturn: -5,
      feeRate: 0,
      inflationRate: 0
    });
    const bearMs = wlthBuildMilestones(bear);
    const horizon = bearMs.find((m) => m.key === 'horizon')!;
    expect(horizon.description).toContain('net loss');
    expect(horizon.description).not.toContain('market gains');
    expect(horizon.explainNumbers).toContain('net market loss');
    expect(horizon.explainNumbers).not.toContain('created purely by market growth');
  });

  it('preserves fractional endAge (e.g., Age 18.5) in Horizon milestone title and shortLabel (P3-14)', () => {
    const frac = analyzeWealth({
      ...WLTH_DEFAULT_INPUTS,
      mode: 'age',
      startAge: 18,
      endAge: 18.5
    });
    const horizon = wlthBuildMilestones(frac).find((m) => m.key === 'horizon')!;
    expect(horizon.title).toBe('Age 18.5');
    expect(horizon.shortLabel).toBe('Age 18.5');
  });

  it('models exact intra-year S&P 500 historical cash-flow timing, preserves >95 age steps in Cost of Waiting, evaluates flat Deposits/Goal-Seeker under future age steps, and inverts Real 7% fees/compounding (W3, W5, W6, W9, W10)', () => {
    // W3b: Day-1 oneTimeBoost matches startingSum identically in S&P 500 historical envelope
    const startSum100k = analyzeWealth({
      ...WLTH_DEFAULT_INPUTS,
      startAge: 30,
      endAge: 40,
      startingSum: 100_000,
      contributionAmount: 0,
      feeRate: 0,
      inflationRate: 0
    });
    const day1Boost100k = analyzeWealth({
      ...WLTH_DEFAULT_INPUTS,
      startAge: 30,
      endAge: 40,
      startingSum: 0,
      contributionAmount: 0,
      oneTimeBoost: 100_000,
      oneTimeBoostDate: '',
      feeRate: 0,
      inflationRate: 0
    });
    const scStart = marketScenariosAnalysis(startSum100k).historical!;
    const scBoost = marketScenariosAnalysis(day1Boost100k).historical!;
    expect(scBoost.bestEnding).toBeCloseTo(scStart.bestEnding, 2);
    expect(scBoost.p50[10]).toBeCloseTo(scStart.p50[10]!, 2);

    // W3b: Yearly start-of-year deposits earn strictly higher S&P 500 historical median than end-of-year deposits
    const yrStart = analyzeWealth({
      ...WLTH_DEFAULT_INPUTS,
      startAge: 30,
      endAge: 60,
      startingSum: 0,
      contributionAmount: 10_000,
      frequency: 'yearly',
      contributionTiming: 'start'
    });
    const yrEnd = analyzeWealth({ ...yrStart.inputs, contributionTiming: 'end' });
    const hStart = marketScenariosAnalysis(yrStart).historical!;
    const hEnd = marketScenariosAnalysis(yrEnd).historical!;
    expect(hStart.p50[30]!).toBeGreaterThan(hEnd.p50[30]! * 1.05);

    // W5: Delayed start past age 95 preserves baseAge > 95 for Age Step-Ups
    const seniorStepped = analyzeWealth({
      ...WLTH_DEFAULT_INPUTS,
      mode: 'age',
      startAge: 95,
      endAge: 105,
      startingSum: 0,
      contributionAmount: 250,
      frequency: 'monthly',
      annualReturn: 0,
      feeRate: 0,
      inflationRate: 0,
      ageStepEnabled: true,
      ageStepMilestones: [{ age: 98, amount: 2_000 }]
    });
    const waitPts = wlthCostOfWaiting(seniorStepped);
    const delay5 = waitPts.find((p) => p.delayYears === 5)!;
    // Ages 100..104 (5 yrs @ $2,000/mo) = $120,000 invested -> lostWealth = $177k - $120k = $57,000
    expect(delay5.startAge).toBe(100);
    expect(delay5.totalInvested).toBeCloseTo(120_000, 2);
    expect(delay5.lostWealth).toBeCloseTo(57_000, 2);

    // W6: Future Age Step-Ups (after startAge) evaluate flat deposits in both contributionSweep & Goal-Seeker
    const futureLadder = analyzeWealth({
      ...WLTH_DEFAULT_INPUTS,
      startAge: 24,
      endAge: 65,
      startingSum: 0,
      contributionAmount: 250,
      frequency: 'monthly',
      annualReturn: 10.2,
      feeRate: 0,
      inflationRate: 0,
      ageStepEnabled: true,
      ageStepMilestones: [
        { age: 25, amount: 500 },
        { age: 30, amount: 1_000 },
        { age: 40, amount: 1_500 },
        { age: 50, amount: 2_500 }
      ]
    });
    const sweep = contributionSweep(futureLadder)!;
    expect(sweep.overridesAgeSteps).toBe(true);
    expect(sweep.points[0]!.amount).toBe(0);
    expect(sweep.points[0]!.totalInvested).toBe(0);

    const goal10m = solveContributionForGoal(futureLadder, 10_000_000);
    expect(goal10m.overridesAgeSteps).toBe(true);
    expect(goal10m.requiredContribution).toBeLessThan(2_000); // ~1,550/mo flat, NOT $7,006/mo for Age 24 only

    // W9: $10M Club in Today's Dollars never calls itself "seven-figure"
    const club10m = analyzeWealth({
      ...WLTH_DEFAULT_INPUTS,
      startingSum: 6_000_000,
      contributionAmount: 0,
      annualReturn: 10,
      inflationRate: 2.5,
      showRealDollars: true
    });
    const mCard = wlthBuildMilestones(club10m).find((m) => m.key === 'million')!;
    expect(mCard.title).toBe('$10M Club');
    expect(mCard.explainContext).not.toContain('seven-figure');
    expect(mCard.explainContext).toContain('$10M equivalent');

    // W10: buildReal7PresetPatch accounts for feeRate and monthly compounding so net real EAR hits ~7.0%
    const feeMonthly = buildReal7PresetPatch(2.5, 1.0, 'monthly');
    const checkSim = runSimulation({
      ...WLTH_DEFAULT_INPUTS,
      ...feeMonthly.patch,
      feeRate: 1.0,
      compounding: 'monthly'
    });
    expect(checkSim.realEffectiveAnnualReturn).toBeCloseTo(7.0, 1);
  });

  it('fixes Goal-Seeker alreadyReached under ageOverridesHorizon, Millionaire negative loss %, First $100K real-loss wording, and Strategy Leaderboard edge cases', () => {
    // 1. P1-1: solveContributionForGoal never reports alreadyReached=true when currentEnding < target under ageOverridesHorizon
    const steppedBelowTarget = analyzeWealth({
      ...WLTH_DEFAULT_INPUTS,
      mode: 'age',
      startAge: 25,
      endAge: 65,
      startingSum: 0,
      contributionAmount: 200,
      annualReturn: 8,
      feeRate: 0,
      inflationRate: 0,
      ageStepEnabled: true,
      ageStepMilestones: [
        { age: 30, amount: 300 },
        { age: 40, amount: 400 }
      ],
      intervalStepEnabled: true,
      intervalStepYears: 5,
      intervalStepAmount: 500
    });
    expect(steppedBelowTarget.plan.endingBalance).toBeLessThan(2_000_000);
    const goal = solveContributionForGoal(steppedBelowTarget, 2_000_000);
    expect(goal.alreadyReached).toBe(false);
    expect(goal.requiredContribution).toBe(0);
    expect(goal.overridesAgeSteps).toBe(true);

    // 2. P1-2: Millionaire milestone under deep negative return divides loss by invested capital (<=100%), never >100% of ending balance
    const deepLossMillion = analyzeWealth({
      ...WLTH_DEFAULT_INPUTS,
      startAge: 25,
      endAge: 55,
      startingSum: 0,
      contributionAmount: 10_000,
      frequency: 'monthly',
      annualReturn: -8,
      feeRate: 0,
      inflationRate: 0
    });
    const mLoss = wlthBuildMilestones(deepLossMillion).find((m) => m.key === 'million')!;
    expect(mLoss).toBeDefined();
    expect(mLoss.explainNumbers).toContain('of invested');
    const pctMatch = mLoss.explainNumbers.match(/(\d+)% of invested/);
    expect(pctMatch).not.toBeNull();
    expect(Number(pctMatch![1])).toBeLessThanOrEqual(100);

    // 3. P3-16: First $100K under positive nominal (+2%) & higher inflation (5%) labels "in net real loss"
    const realLoss100k = analyzeWealth({
      ...WLTH_DEFAULT_INPUTS,
      startAge: 25,
      endAge: 45,
      startingSum: 0,
      contributionAmount: 1_000,
      annualReturn: 2,
      feeRate: 0,
      inflationRate: 5,
      showRealDollars: true
    });
    const card100k = wlthBuildMilestones(realLoss100k).find((m) => m.key === 'hundredk')!;
    expect(card100k.explainNumbers).toContain('in net real loss');

    // 4. P3-16: Career Ladder is omitted when endAge <= 25 (no active steps), and weekly $0 deposit sp500-double uses whole $63
    const youngHorizon = analyzeWealth({
      ...WLTH_DEFAULT_INPUTS,
      mode: 'age',
      startAge: 18,
      endAge: 25,
      frequency: 'weekly',
      contributionAmount: 0,
      startingSum: 5_000
    });
    const board = wlthStrategyLeaderboard(youngHorizon);
    expect(board.some((s) => s.id === 'sp500-career')).toBe(false);
    const dbl = board.find((s) => s.id === 'sp500-double')!;
    expect(dbl.patch!.contributionAmount).toBe(63);
    expect(dbl.label).toContain('$63/wk');
  });
});
