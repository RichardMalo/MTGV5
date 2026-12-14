/**
 * TrueWealth — Scenarios, Milestones, Cost of Waiting, Ways to Grow Leaderboard,
 * Contribution Sweep, Compounding Tipping Point, S&P 500 Historical Windows (1928–2024),
 * Reverse Goal-Seeker, and Plan A vs. Plan B Comparison.
 */

import {
  AGE_STEP_PRESETS_BY_FREQ,
  FREQUENCIES,
  HYSA_BENCHMARK_RATE,
  INTERVAL_STEP_PRESETS_BY_FREQ,
  SP500_HISTORICAL_RETURNS
} from './presets.js';
import {
  formatAge,
  formatCompactMoney,
  formatMoney,
  formatMonthYear,
  formatMultiplier,
  formatYearsShort
} from './format.js';
import {
  SimulationResult,
  WealthAnalysis,
  WealthInputs,
  YearlyRow
} from './types.js';
import { clamp, round2, runSimulation } from './wealth.js';

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

/** Returns the active display balance (Today's Dollars if toggled, else Nominal). */
export const activeBalance = (sim: SimulationResult, real: boolean): number =>
  real ? sim.realEndingBalance : sim.endingBalance;

export const yearBalance = (y: YearlyRow, real: boolean): number =>
  real ? y.realEndBalance : y.endBalance;

/** Linearly interpolates balance at elapsed `years` from any simulation. */
export const balanceAtYears = (sim: SimulationResult, years: number, real = false): number => {
  if (sim.rows.length === 0) return sim.startingSum;
  if (years <= 0) return sim.startingSum;
  const maxY = sim.horizonYears;
  if (years >= maxY) return real ? sim.realEndingBalance : sim.endingBalance;

  const idxFloat = years * sim.periodsPerYear;
  const lo = Math.floor(idxFloat);
  const frac = idxFloat - lo;
  const b0 = lo === 0 ? sim.startingSum : real ? sim.rows[lo - 1]!.realBalance : sim.rows[lo - 1]!.balance;
  const hiRow = sim.rows[Math.min(sim.rows.length - 1, lo)]!;
  const b1 = real ? hiRow.realBalance : hiRow.balance;
  return b0 + (b1 - b0) * frac;
};

// ---------------------------------------------------------------------------
// 1. Prada-Grade "Wealth Horizons" Executive Milestones
// ---------------------------------------------------------------------------

export type MilestoneKey = 'crossover' | 'hundredk' | 'halfgrowth' | 'million' | 'horizon';

export interface MilestoneData {
  key: MilestoneKey;
  icon: string;
  title: string;
  shortLabel: string;
  year: number;
  periodIndex: number;
  date: Date;
  age: number;
  elapsedYears: number;
  balance: number;
  mainMetric: string;
  subMetric: string;
  description: string;
  targetTag: string;
  /** Rich plain-English headline for interactive explanation drawer */
  explainHeadline: string;
  /** Exact personalized math walkthrough using the user's live numbers */
  explainNumbers: string;
  /** Contextual comparison or takeaway tip */
  explainContext: string;
}

export const buildMilestones = (a: WealthAnalysis): MilestoneData[] => {
  if (!a.hasPlan || a.plan.years.length === 0) return [];
  const inp = a.inputs;
  const cur = inp.currency;
  const real = inp.showRealDollars;
  const years = a.plan.years;
  const rows = a.plan.rows;
  const milestones: MilestoneData[] = [];

  const dateOrAgeLabel = (age: number, dt: Date): string =>
    inp.mode === 'age' ? `${formatAge(age)} · ${dt.getFullYear()}` : formatMonthYear(dt, cur);

  // 1. Compounding Crossover: First year annual investment growth exceeds annual contributions
  const crossoverYr = years.find((y) => y.contributed > 0 && y.growth > y.contributed);
  if (crossoverYr) {
    const pRow = rows.find((r) => r.year === crossoverYr.year && r.n === Math.min(rows.length, crossoverYr.year * a.plan.periodsPerYear)) ?? rows[rows.length - 1]!;
    const paceRatio = crossoverYr.contributed > 0 ? (crossoverYr.growth / crossoverYr.contributed).toFixed(2) : '1.00';
    milestones.push({
      key: 'crossover',
      icon: '⚡',
      title: 'Crossover',
      shortLabel: 'Crossover',
      year: crossoverYr.year,
      periodIndex: pRow.n,
      date: crossoverYr.endDate,
      age: crossoverYr.age,
      elapsedYears: crossoverYr.elapsedYears,
      balance: yearBalance(crossoverYr, real),
      mainMetric: `+${formatCompactMoney(crossoverYr.growth, cur)}/yr`,
      subMetric: `vs ${formatCompactMoney(crossoverYr.contributed, cur)} put in`,
      description: 'Annual market gains overtake yearly deposits.',
      targetTag: dateOrAgeLabel(crossoverYr.age, crossoverYr.endDate),
      explainHeadline: 'Yearly pace tipping point: your portfolio earns more in a single year than you deposit.',
      explainNumbers: `In Year ${crossoverYr.year} (${dateOrAgeLabel(crossoverYr.age, crossoverYr.endDate)}), compounding generates +${formatMoney(
        crossoverYr.growth,
        cur
      )} while your deposits that year total ${formatMoney(crossoverYr.contributed, cur)} (${paceRatio}× your contribution pace), bringing your balance to ${formatMoney(
        yearBalance(crossoverYr, real),
        cur
      )}.`,
      explainContext:
        'Difference vs. ½ 50% Gains: Crossover measures single-year speed (annual growth > annual deposits), whereas 50% Gains measures your lifetime cumulative total.'
    });
  }

  // 2. First $100K Momentum Threshold (adapts upward if starting sum already >= $100k)
  const thresholdA =
    inp.startingSum < 100_000
      ? 100_000
      : inp.startingSum < 500_000
        ? 500_000
        : Math.ceil((inp.startingSum * 2) / 500_000) * 500_000;
  const rowA = rows.find((r) => (real ? r.realBalance : r.balance) >= thresholdA);
  if (rowA) {
    const yrA = years.find((y) => y.year === rowA.year) ?? years[years.length - 1]!;
    const labelA = `First ${formatCompactMoney(thresholdA, cur)}`;
    const balA = real ? rowA.realBalance : rowA.balance;
    const annualThrowOff = thresholdA * (Math.max(0, a.plan.effectiveAnnualReturn) / 100);
    milestones.push({
      key: 'hundredk',
      icon: '◈',
      title: labelA,
      shortLabel: formatCompactMoney(thresholdA, cur),
      year: yrA.year,
      periodIndex: rowA.n,
      date: rowA.date,
      age: rowA.age,
      elapsedYears: rowA.elapsedYears,
      balance: balA,
      mainMetric: formatCompactMoney(balA, cur),
      subMetric: `Year ${yrA.year} · ${formatYearsShort(rowA.elapsedYears)}`,
      description:
        thresholdA === 100_000
          ? 'Pivotal $100k mark where snowball speeds up.'
          : `Crosses ${formatCompactMoney(thresholdA, cur)} with rapid snowball momentum.`,
      targetTag: dateOrAgeLabel(rowA.age, rowA.date),
      explainHeadline:
        thresholdA === 100_000
          ? 'The momentum inflection point — your first $100k is the hardest climb; compounding accelerates dramatically after.'
          : `Crossing ${formatCompactMoney(thresholdA, cur)} gives compounding a massive capital base to multiply from.`,
      explainNumbers: `Reached in ${formatYearsShort(rowA.elapsedYears)} (${dateOrAgeLabel(
        rowA.age,
        rowA.date
      )}) with ${formatMoney(rowA.cumulativeContributed, cur)} invested and +${formatMoney(
        rowA.cumulativeGrowth,
        cur
      )} in market gains. At ${a.plan.effectiveAnnualReturn.toFixed(1)}% net return, ${formatCompactMoney(
        thresholdA,
        cur
      )} generates roughly +${formatMoney(annualThrowOff, cur)}/yr on its own.`,
      explainContext:
        'Each subsequent milestone takes noticeably fewer years because returns are now compounding on a much larger balance.'
    });
  }

  // 3. 50% Compounding Landmark: Cumulative market growth overtakes cumulative cash invested
  const halfYr = years.find((y) => y.cumulativeGrowth >= y.cumulativeContributed && y.cumulativeGrowth > 0);
  if (halfYr) {
    const pRow = rows.find((r) => r.year === halfYr.year && r.n === Math.min(rows.length, halfYr.year * a.plan.periodsPerYear)) ?? rows[rows.length - 1]!;
    const gainPct = Math.round(halfYr.growthShare * 100);
    milestones.push({
      key: 'halfgrowth',
      icon: '½',
      title: '50% Gains',
      shortLabel: '50% Growth',
      year: halfYr.year,
      periodIndex: pRow.n,
      date: halfYr.endDate,
      age: halfYr.age,
      elapsedYears: halfYr.elapsedYears,
      balance: yearBalance(halfYr, real),
      mainMetric: formatCompactMoney(yearBalance(halfYr, real), cur),
      subMetric: `${gainPct}% market gains`,
      description: 'Over half your wealth is pure market growth.',
      targetTag: dateOrAgeLabel(halfYr.age, halfYr.endDate),
      explainHeadline: 'Lifetime total tipping point: more than half of your entire balance is pure market profit, not your own deposits.',
      explainNumbers: `By Year ${halfYr.year} (${dateOrAgeLabel(halfYr.age, halfYr.endDate)}), you have deposited ${formatMoney(
        halfYr.cumulativeContributed,
        cur
      )} total out of pocket while your balance reaches ${formatMoney(
        halfYr.endBalance,
        cur
      )} — meaning +${formatMoney(halfYr.cumulativeGrowth, cur)} (${gainPct}%) is pure compounding profit.`,
      explainContext:
        'Your investments have officially out-earned every dollar you ever put in. From here onward, the market does the majority of the wealth building.'
    });
  }

  // 4. Millionaire Landmark ($1M, or adapts to $5M / $10M if starting >= $1M)
  const thresholdM =
    inp.startingSum < 1_000_000
      ? 1_000_000
      : inp.startingSum < 5_000_000
        ? 5_000_000
        : 10_000_000;
  const rowM = rows.find((r) => (real ? r.realBalance : r.balance) >= thresholdM);
  if (rowM && thresholdM !== thresholdA) {
    const yrM = years.find((y) => y.year === rowM.year) ?? years[years.length - 1]!;
    const titleM = thresholdM === 1_000_000 ? 'Millionaire' : `${formatCompactMoney(thresholdM, cur)} Club`;
    const balM = real ? rowM.realBalance : rowM.balance;
    const growthPctM = rowM.balance > 0 ? Math.round((rowM.cumulativeGrowth / rowM.balance) * 100) : 0;
    const swrMoM = (thresholdM * (inp.safeWithdrawalRate / 100)) / 12;
    milestones.push({
      key: 'million',
      icon: '★',
      title: titleM,
      shortLabel: formatCompactMoney(thresholdM, cur),
      year: yrM.year,
      periodIndex: rowM.n,
      date: rowM.date,
      age: rowM.age,
      elapsedYears: rowM.elapsedYears,
      balance: balM,
      mainMetric: formatCompactMoney(balM, cur),
      subMetric: `Year ${yrM.year} · ${formatYearsShort(rowM.elapsedYears)}`,
      description:
        thresholdM === 1_000_000
          ? 'Seven-figure financial independence landmark.'
          : `Surpasses ${formatCompactMoney(thresholdM, cur)} in total portfolio value.`,
      targetTag: dateOrAgeLabel(rowM.age, rowM.date),
      explainHeadline:
        thresholdM === 1_000_000
          ? 'Seven-figure milestone: your portfolio crosses $1,000,000 where annual returns can rival a full-time income.'
          : `Portfolio surpasses ${formatMoney(thresholdM, cur)} in total accumulated wealth.`,
      explainNumbers: `Reached in ${formatYearsShort(rowM.elapsedYears)} (${dateOrAgeLabel(
        rowM.age,
        rowM.date
      )}) from ${formatMoney(rowM.cumulativeContributed, cur)} deposited out of pocket (${Math.max(
        0,
        growthPctM
      )}% pure compounding gains). At your ${inp.safeWithdrawalRate}% safe withdrawal rate, ${formatCompactMoney(
        thresholdM,
        cur
      )} supports ~${formatMoney(swrMoM, cur)}/mo.`,
      explainContext: real
        ? "Shown in today's inflation-adjusted dollars — meaning a true seven-figure equivalent in current purchasing power."
        : `In today's inflation-adjusted dollars (${inp.inflationRate}%/yr), this balance equals ${formatMoney(
            rowM.realBalance,
            cur
          )}.`
    });
  }

  // 5. Final Target Horizon Landmark (always included)
  const lastYr = years[years.length - 1]!;
  const lastRow = rows[rows.length - 1]!;
  const finalBal = activeBalance(a.plan, real);
  const finalSwrMo = real ? a.plan.realMonthlySafeWithdrawal : a.plan.monthlySafeWithdrawal;
  milestones.push({
    key: 'horizon',
    icon: '♛',
    title: inp.mode === 'age' ? `Age ${Math.round(inp.endAge)}` : 'Target',
    shortLabel: inp.mode === 'age' ? `Age ${Math.round(inp.endAge)}` : String(lastYr.calendarYear),
    year: lastYr.year,
    periodIndex: lastRow.n,
    date: lastYr.endDate,
    age: lastYr.age,
    elapsedYears: a.plan.horizonYears,
    balance: finalBal,
    mainMetric: formatCompactMoney(finalBal, cur),
    subMetric: `${formatCompactMoney(finalSwrMo, cur)}/mo @ ${inp.safeWithdrawalRate}%`,
    description: `${formatMultiplier(a.plan.growthMultiplier)} your cash (${Math.round(
      Math.max(0, a.plan.growthSharePct)
    )}% market gains).`,
    targetTag: dateOrAgeLabel(lastYr.age, lastYr.endDate),
    explainHeadline: `Your finish-line portfolio after ${formatYearsShort(a.plan.horizonYears)} of disciplined compounding.`,
    explainNumbers: `Your ${formatMoney(a.plan.totalInvested, cur)} total cash invested multiplies ${formatMultiplier(
      a.plan.growthMultiplier
    )} to ${formatMoney(a.plan.endingBalance, cur)} nominal (${formatMoney(
      a.plan.realEndingBalance,
      cur
    )} in today's purchasing power), with +${formatMoney(a.plan.totalGrowth, cur)} (${Math.round(
      Math.max(0, a.plan.growthSharePct)
    )}%) created purely by market growth.`,
    explainContext: `At your ${inp.safeWithdrawalRate}% Safe Withdrawal Rate, this portfolio supports ${formatMoney(
      a.plan.monthlySafeWithdrawal,
      cur
    )}/mo nominal (${formatMoney(a.plan.realMonthlySafeWithdrawal, cur)}/mo in today's dollars).`
  });

  // Sort chronologically (keeping Target Horizon last)
  const nonFinal = milestones.filter((m) => m.key !== 'horizon').sort((x, y) => x.periodIndex - y.periodIndex);
  const finalCard = milestones.find((m) => m.key === 'horizon')!;
  return [...nonFinal, finalCard];
};

// ---------------------------------------------------------------------------
// 2. Cost of Waiting (Delay starting by 2, 5, 10, 15 years)
// ---------------------------------------------------------------------------

export interface DelayPoint {
  delayYears: number;
  startAge: number;
  endingBalance: number;
  realEndingBalance: number;
  lostWealth: number;
  realLostWealth: number;
  costPerDayWaiting: number;
  totalInvested: number;
}

export const costOfWaiting = (a: WealthAnalysis): DelayPoint[] => {
  if (!a.hasPlan || a.plan.horizonYears < 2) return [];
  const h = a.plan.horizonYears;
  const candidates =
    h >= 30 ? [0, 2, 5, 10, 15] : h >= 18 ? [0, 1, 3, 5, 10] : h >= 8 ? [0, 1, 2, 3, 5] : [0, 1, 2, 3];
  const delays = candidates.filter((d) => d === 0 || h - d >= 1);

  const nowNom = a.plan.endingBalance;
  const nowReal = a.plan.realEndingBalance;

  return delays.map((delayYears) => {
    if (delayYears === 0) {
      return {
        delayYears: 0,
        startAge: a.inputs.startAge,
        endingBalance: nowNom,
        realEndingBalance: nowReal,
        lostWealth: 0,
        realLostWealth: 0,
        costPerDayWaiting: 0,
        totalInvested: a.plan.totalInvested
      };
    }

    const delayedInputs: WealthInputs = { ...a.inputs };
    if (delayedInputs.mode === 'age') {
      delayedInputs.startAge = a.inputs.startAge + delayYears;
    } else {
      const shiftedStart = new Date(
        a.plan.startDate.getFullYear() + delayYears,
        a.plan.startDate.getMonth(),
        a.plan.startDate.getDate()
      );
      delayedInputs.startDate = `${shiftedStart.getFullYear()}-${String(shiftedStart.getMonth() + 1).padStart(2, '0')}-${String(shiftedStart.getDate()).padStart(2, '0')}`;
    }

    const sim = runSimulation(delayedInputs, { skipFeeTwin: true });
    const lostWealth = Math.max(0, nowNom - sim.endingBalance);
    const realLostWealth = Math.max(0, nowReal - sim.realEndingBalance);

    return {
      delayYears,
      startAge: a.inputs.startAge + delayYears,
      endingBalance: sim.endingBalance,
      realEndingBalance: sim.realEndingBalance,
      lostWealth,
      realLostWealth,
      costPerDayWaiting: lostWealth / (delayYears * 365.25),
      totalInvested: sim.totalInvested
    };
  });
};

// ---------------------------------------------------------------------------
// 3. Ways to Grow — Interactive Strategy Leaderboard
// ---------------------------------------------------------------------------

export interface WealthStrategy {
  id: string;
  label: string;
  detail: string;
  endingBalance: number;
  realEndingBalance: number;
  totalInvested: number;
  totalGrowth: number;
  multiplier: number;
  deltaVsCurrent: number;
  isCurrent: boolean;
  isApplied: boolean;
  badge?: string;
  patch: Partial<WealthInputs> | null;
}

export const strategyLeaderboard = (a: WealthAnalysis): WealthStrategy[] => {
  if (!a.hasPlan) return [];
  const inp = a.inputs;
  const freq = FREQUENCIES[inp.frequency];
  const cur = inp.currency;
  const curVal = activeBalance(a.plan, inp.showRealDollars);

  // Boost amount proportional to frequency (~$100/mo extra)
  const boostByFreq: Record<typeof inp.frequency, number> = {
    weekly: 25,
    'bi-weekly': 50,
    monthly: 100,
    yearly: 1200
  };
  const boostAmt = boostByFreq[inp.frequency];
  const doubledContrib = inp.contributionAmount > 0 ? round2(inp.contributionAmount * 2) : boostAmt * 2.5;
  const careerPreset = AGE_STEP_PRESETS_BY_FREQ[inp.frequency][0]!;
  const intervalPreset = INTERVAL_STEP_PRESETS_BY_FREQ[inp.frequency][1]!;

  interface CandidateDef {
    id: string;
    label: string;
    detail: string;
    patch: Partial<WealthInputs> | null;
    isCurrent?: boolean;
    badge?: string;
  }

  const currentMods: string[] = [];
  if (inp.ageStepEnabled && inp.ageStepMilestones.length > 0) currentMods.push('age steps');
  if (inp.intervalStepEnabled && inp.intervalStepAmount > 0) {
    currentMods.push(`+${formatCompactMoney(inp.intervalStepAmount, cur)}/${inp.intervalStepYears}y`);
  }
  if (inp.annualEscalation > 0) currentMods.push(`+${inp.annualEscalation}%/yr`);

  const defs: CandidateDef[] = [
    {
      id: 'current',
      label: 'Your Current Plan',
      detail: `${formatMoney(inp.contributionAmount, cur)}${freq.shortLabel} @ ${inp.annualReturn}%${
        currentMods.length ? ` · ${currentMods.join(' · ')}` : ''
      }`,
      patch: null,
      isCurrent: true,
      badge: 'Your plan'
    },
    {
      id: 'hysa',
      label: 'High-Yield Savings (4.0%)',
      detail: `Same deposits parked in a 4.0% cash savings account`,
      patch: { annualReturn: HYSA_BENCHMARK_RATE, feeRate: 0, annualEscalation: 0 }
    },
    {
      id: 'balanced',
      label: 'Balanced 60/40 (8.0%)',
      detail: `60% Equities / 40% Bonds with 0.05% ETF fee`,
      patch: { annualReturn: 8.0, feeRate: 0.05 }
    },
    {
      id: 'sp500',
      label: 'S&P 500 Historical (10.2%)',
      detail: `Broad S&P 500 index ETF (0.03% fee), steady deposits`,
      patch: { annualReturn: 10.2, feeRate: 0.03, ageStepEnabled: false, intervalStepEnabled: false, annualEscalation: 0 }
    },
    {
      id: 'sp500-interval',
      label: `S&P 500 · +${formatCompactMoney(intervalPreset.amount, cur)} / ${intervalPreset.everyYears}y Step-Up`,
      detail: `Increase deposits by +${formatMoney(intervalPreset.amount, cur)}${freq.shortLabel} every ${intervalPreset.everyYears} years`,
      patch: {
        annualReturn: 10.2,
        feeRate: 0.03,
        intervalStepEnabled: true,
        intervalStepYears: intervalPreset.everyYears,
        intervalStepAmount: intervalPreset.amount
      }
    },
    {
      id: 'sp500-career',
      label: 'S&P 500 · Career Ladder (By Age)',
      detail: `Step deposits up at ages 25, 30, 40 & 50 as income grows`,
      patch: {
        annualReturn: 10.2,
        feeRate: 0.03,
        ageStepEnabled: true,
        ageStepMilestones: careerPreset.milestones.map((m) => ({ ...m }))
      }
    },
    {
      id: 'sp500-double',
      label:
        inp.contributionAmount > 0
          ? `S&P 500 · Double Deposits (2×)`
          : `S&P 500 + ${formatMoney(doubledContrib, cur)}${freq.shortLabel}`,
      detail: `${formatMoney(doubledContrib, cur)} ${freq.noun} in S&P 500 (10.2%)`,
      patch: {
        annualReturn: 10.2,
        feeRate: 0.03,
        contributionAmount: doubledContrib
      }
    }
  ];

  const results: WealthStrategy[] = defs.map((def) => {
    if (def.isCurrent || !def.patch) {
      return {
        id: def.id,
        label: def.label,
        detail: def.detail,
        endingBalance: a.plan.endingBalance,
        realEndingBalance: a.plan.realEndingBalance,
        totalInvested: a.plan.totalInvested,
        totalGrowth: a.plan.totalGrowth,
        multiplier: a.plan.growthMultiplier,
        deltaVsCurrent: 0,
        isCurrent: true,
        isApplied: true,
        badge: def.badge,
        patch: null
      };
    }

    const sim = runSimulation({ ...inp, ...def.patch }, { skipFeeTwin: true });
    const simVal = activeBalance(sim, inp.showRealDollars);

    const sameRet = def.patch.annualReturn === undefined || Math.abs(inp.annualReturn - def.patch.annualReturn) < 0.05;
    const sameFee = def.patch.feeRate === undefined || Math.abs(inp.feeRate - def.patch.feeRate) < 0.01;
    const sameEsc =
      def.patch.annualEscalation === undefined || Math.abs(inp.annualEscalation - def.patch.annualEscalation) < 0.05;
    const sameContrib =
      def.patch.contributionAmount === undefined ||
      Math.abs(inp.contributionAmount - def.patch.contributionAmount) < 0.5;
    const sameAgeStep =
      def.patch.ageStepEnabled === undefined || inp.ageStepEnabled === def.patch.ageStepEnabled;
    const sameIntervalStep =
      def.patch.intervalStepEnabled === undefined ||
      (inp.intervalStepEnabled === def.patch.intervalStepEnabled &&
        (def.patch.intervalStepYears === undefined || inp.intervalStepYears === def.patch.intervalStepYears) &&
        (def.patch.intervalStepAmount === undefined ||
          Math.abs(inp.intervalStepAmount - def.patch.intervalStepAmount) < 0.5));
    const isApplied = sameRet && sameFee && sameEsc && sameContrib && sameAgeStep && sameIntervalStep;

    return {
      id: def.id,
      label: def.label,
      detail: def.detail,
      endingBalance: sim.endingBalance,
      realEndingBalance: sim.realEndingBalance,
      totalInvested: sim.totalInvested,
      totalGrowth: sim.totalGrowth,
      multiplier: sim.growthMultiplier,
      deltaVsCurrent: simVal - curVal,
      isCurrent: false,
      isApplied,
      patch: def.patch
    };
  });

  // Sort by active display balance descending (keeping current visibly ranked!)
  const real = inp.showRealDollars;
  return results.sort((x, y) => {
    const vx = real ? x.realEndingBalance : x.endingBalance;
    const vy = real ? y.realEndingBalance : y.endingBalance;
    return vy - vx;
  });
};

// ---------------------------------------------------------------------------
// 4. Contribution Sensitivity Sweep (Click any point to apply!)
// ---------------------------------------------------------------------------

export interface ContributionPoint {
  amount: number;
  annualAmount: number;
  endingBalance: number;
  realEndingBalance: number;
  totalInvested: number;
  totalGrowth: number;
  monthlySWR: number;
  realMonthlySWR: number;
  isCurrent: boolean;
}

export interface ContributionSweep {
  points: ContributionPoint[];
  currentIndex: number;
  maxAmount: number;
}

const niceRoundStep = (maxVal: number, steps: number): number => {
  const rough = maxVal / steps;
  const mag = Math.pow(10, Math.floor(Math.log10(Math.max(1, rough))));
  const norm = rough / mag;
  if (norm < 1.5) return 1 * mag;
  if (norm < 3) return 2 * mag;
  if (norm < 7) return 5 * mag;
  return 10 * mag;
};

export const contributionSweep = (a: WealthAnalysis): ContributionSweep | null => {
  if (!a.hasPlan && a.plan.horizonYears <= 0) return null;
  if (a.plan.horizonYears <= 0) return null;

  const inp = a.inputs;
  const freq = FREQUENCIES[inp.frequency];
  const curAmt = inp.contributionAmount;
  const baseCeiling = Math.max(freq.presets[freq.presets.length - 1]! * 1.5, curAmt * 2.2, freq.sliderStep * 10);
  const step = niceRoundStep(baseCeiling, 8);

  const amounts = new Set<number>([0]);
  for (let i = 1; i <= 9; i++) {
    amounts.add(round2(i * step));
  }
  amounts.add(round2(curAmt));

  const sorted = Array.from(amounts).sort((x, y) => x - y);
  const points: ContributionPoint[] = sorted.map((amt) => {
    const isCurrent = Math.abs(amt - curAmt) < 0.01;
    const sim = isCurrent ? a.plan : runSimulation({ ...inp, contributionAmount: amt }, { skipFeeTwin: true });
    return {
      amount: amt,
      annualAmount: amt * freq.perYear,
      endingBalance: sim.endingBalance,
      realEndingBalance: sim.realEndingBalance,
      totalInvested: sim.totalInvested,
      totalGrowth: sim.totalGrowth,
      monthlySWR: sim.monthlySafeWithdrawal,
      realMonthlySWR: sim.realMonthlySafeWithdrawal,
      isCurrent
    };
  });

  const currentIndex = Math.max(0, points.findIndex((p) => p.isCurrent));
  return {
    points,
    currentIndex,
    maxAmount: sorted[sorted.length - 1] || 1
  };
};

// ---------------------------------------------------------------------------
// 5. Compounding Tipping Point Analysis (Annual Growth vs. Annual Deposits)
// ---------------------------------------------------------------------------

export interface TippingAnalysis {
  years: YearlyRow[];
  crossoverYear: YearlyRow | null;
  halfGrowthYear: YearlyRow | null;
  peakAnnualGrowth: number;
}

export const tippingPointAnalysis = (a: WealthAnalysis): TippingAnalysis => {
  const years = a.plan.years;
  const crossoverYear = years.find((y) => y.contributed > 0 && y.growth > y.contributed) ?? null;
  const halfGrowthYear = years.find((y) => y.cumulativeGrowth >= y.cumulativeContributed && y.cumulativeGrowth > 0) ?? null;
  const peakAnnualGrowth = years.reduce((mx, y) => Math.max(mx, y.growth), 0);
  return { years, crossoverYear, halfGrowthYear, peakAnnualGrowth };
};

// ---------------------------------------------------------------------------
// 6. Multi-Rate Market Scenarios + Real S&P 500 (1928–2024) Historical Envelope
// ---------------------------------------------------------------------------

export interface RateScenarioCurve {
  id: string;
  label: string;
  rate: number;
  isCurrent: boolean;
  /** Yearly ending balance values aligned to year 0..N */
  balances: number[];
  endingBalance: number;
  realEndingBalance: number;
}

export interface HistoricalEnvelope {
  windowCount: number;
  horizonYears: number;
  p10: number[]; // year 0..N
  p50: number[]; // year 0..N (historical median)
  p90: number[]; // year 0..N
  worstStartYear: number;
  worstEnding: number;
  bestStartYear: number;
  bestEnding: number;
}

export interface MarketScenariosData {
  curves: RateScenarioCurve[];
  historical: HistoricalEnvelope | null;
}

const percentile = (sorted: number[], p: number): number => {
  if (sorted.length === 0) return 0;
  if (sorted.length === 1) return sorted[0]!;
  const idx = clamp(p, 0, 1) * (sorted.length - 1);
  const lo = Math.floor(idx);
  const hi = Math.ceil(idx);
  const frac = idx - lo;
  return sorted[lo]! + (sorted[hi]! - sorted[lo]!) * frac;
};

export const marketScenariosAnalysis = (a: WealthAnalysis): MarketScenariosData => {
  if (!a.hasPlan || a.plan.years.length === 0) return { curves: [], historical: null };
  const inp = a.inputs;
  const real = inp.showRealDollars;

  const baseRates: Array<{ id: string; label: string; rate: number }> = [
    { id: 'hysa', label: 'HYSA (4%)', rate: 4.0 },
    { id: 'conservative', label: 'Conservative (6%)', rate: 6.0 },
    { id: 'balanced', label: '60/40 (8%)', rate: 8.0 },
    { id: 'sp500', label: 'S&P 500 (10.2%)', rate: 10.2 },
    { id: 'optimistic', label: 'Optimistic (12%)', rate: 12.0 }
  ];

  // Insert user's custom rate if not within 0.15% of any preset curve
  const hasMatch = baseRates.some((r) => Math.abs(r.rate - inp.annualReturn) < 0.15);
  const defs = hasMatch
    ? baseRates
    : [...baseRates, { id: 'custom', label: `Your Plan (${inp.annualReturn}%)`, rate: inp.annualReturn }].sort(
        (x, y) => x.rate - y.rate
      );

  const curves: RateScenarioCurve[] = defs.map((d) => {
    const isCurrent = Math.abs(d.rate - inp.annualReturn) < 0.15;
    const sim = isCurrent ? a.plan : runSimulation({ ...inp, annualReturn: d.rate }, { skipFeeTwin: true });
    const balances = [inp.startingSum, ...sim.years.map((y) => yearBalance(y, real))];
    return {
      id: d.id,
      label: isCurrent && d.id !== 'custom' ? `${d.label} · You` : d.label,
      rate: d.rate,
      isCurrent,
      balances,
      endingBalance: sim.endingBalance,
      realEndingBalance: sim.realEndingBalance
    };
  });

  // Compute authentic S&P 500 rolling historical windows (1928–2024)
  const histYears = Math.min(a.plan.years.length, SP500_HISTORICAL_RETURNS.length);
  let historical: HistoricalEnvelope | null = null;

  if (histYears >= 2 && histYears <= SP500_HISTORICAL_RETURNS.length) {
    const windowCount = SP500_HISTORICAL_RETURNS.length - histYears + 1;
    const feeDec = inp.feeRate / 100;
    const infDec = inp.inflationRate / 100;
    const yearlyDeposits = a.plan.years.slice(0, histYears).map((y) => y.contributed);

    // Store balances[yearIdx][windowIdx]
    const byYear: number[][] = Array.from({ length: histYears + 1 }, () => []);
    let worstStartYear = SP500_HISTORICAL_RETURNS[0]!.year;
    let worstEnding = Infinity;
    let bestStartYear = SP500_HISTORICAL_RETURNS[0]!.year;
    let bestEnding = -Infinity;

    for (let w = 0; w < windowCount; w++) {
      let bal = inp.startingSum;
      byYear[0]!.push(bal);
      for (let y = 0; y < histYears; y++) {
        const retDec = SP500_HISTORICAL_RETURNS[w + y]!.totalReturnPct / 100 - feeDec;
        const dep = yearlyDeposits[y] || 0;
        // Mid-year cash flow approximation for monthly/bi-weekly/weekly deposits during each historical calendar year
        bal = Math.max(0, bal * (1 + retDec) + dep * (1 + retDec * 0.5));
        const val = real ? bal / Math.pow(1 + infDec, y + 1) : bal;
        byYear[y + 1]!.push(val);
      }
      const endVal = byYear[histYears]![w]!;
      const startYr = SP500_HISTORICAL_RETURNS[w]!.year;
      if (endVal < worstEnding) {
        worstEnding = endVal;
        worstStartYear = startYr;
      }
      if (endVal > bestEnding) {
        bestEnding = endVal;
        bestStartYear = startYr;
      }
    }

    const p10: number[] = [];
    const p50: number[] = [];
    const p90: number[] = [];
    for (let y = 0; y <= histYears; y++) {
      const sorted = byYear[y]!.slice().sort((x, z) => x - z);
      p10.push(percentile(sorted, 0.1));
      p50.push(percentile(sorted, 0.5));
      p90.push(percentile(sorted, 0.9));
    }

    historical = {
      windowCount,
      horizonYears: histYears,
      p10,
      p50,
      p90,
      worstStartYear,
      worstEnding,
      bestStartYear,
      bestEnding
    };
  }

  return { curves, historical };
};

// ---------------------------------------------------------------------------
// 7. Reverse Goal-Seeker (Exact O(1) Analytical Solver via 2-Point Linearity)
// ---------------------------------------------------------------------------

export interface GoalSeekResult {
  targetWealth: number;
  inRealDollars: boolean;
  currentEnding: number;
  alreadyReached: boolean;
  requiredContribution: number; // exact contribution per chosen frequency
  deltaContribution: number; // required - current
  yearsToTargetOnCurrentPlan: number | null;
  ageAtTargetOnCurrentPlan: number | null;
  yearsAheadOfTarget: number | null;
  feasible: boolean;
}

export const solveContributionForGoal = (a: WealthAnalysis, targetWealth: number): GoalSeekResult => {
  const inp = a.inputs;
  const real = inp.showRealDollars;
  const target = Math.max(1000, targetWealth);
  const currentEnding = activeBalance(a.plan, real);

  if (a.plan.horizonYears <= 0) {
    return {
      targetWealth: target,
      inRealDollars: real,
      currentEnding,
      alreadyReached: false,
      requiredContribution: 0,
      deltaContribution: 0,
      yearsToTargetOnCurrentPlan: null,
      ageAtTargetOnCurrentPlan: null,
      yearsAheadOfTarget: null,
      feasible: false
    };
  }

  // Find when current plan hits target (if it does)
  let yearsToTarget: number | null = null;
  if (inp.startingSum >= target) {
    yearsToTarget = 0;
  } else {
    const hitRow = a.plan.rows.find((r) => (real ? r.realBalance : r.balance) >= target);
    if (hitRow) {
      yearsToTarget = hitRow.elapsedYears;
    }
  }

  // Exact linearity in contributionAmount: B(C) = B(0) + C * slope
  const sim0 = runSimulation({ ...inp, contributionAmount: 0 }, { skipFeeTwin: true });
  const sim100 = runSimulation({ ...inp, contributionAmount: 100 }, { skipFeeTwin: true });
  const b0 = activeBalance(sim0, real);
  const b100 = activeBalance(sim100, real);
  const slope = (b100 - b0) / 100;

  const alreadyReached = currentEnding >= target - 0.5;

  if (b0 >= target) {
    return {
      targetWealth: target,
      inRealDollars: real,
      currentEnding,
      alreadyReached: true,
      requiredContribution: 0,
      deltaContribution: -inp.contributionAmount,
      yearsToTargetOnCurrentPlan: yearsToTarget,
      ageAtTargetOnCurrentPlan: yearsToTarget !== null ? inp.startAge + yearsToTarget : null,
      yearsAheadOfTarget: yearsToTarget !== null ? Math.max(0, a.plan.horizonYears - yearsToTarget) : null,
      feasible: true
    };
  }

  if (slope <= 1e-6) {
    return {
      targetWealth: target,
      inRealDollars: real,
      currentEnding,
      alreadyReached,
      requiredContribution: 0,
      deltaContribution: 0,
      yearsToTargetOnCurrentPlan: yearsToTarget,
      ageAtTargetOnCurrentPlan: yearsToTarget !== null ? inp.startAge + yearsToTarget : null,
      yearsAheadOfTarget: yearsToTarget !== null ? Math.max(0, a.plan.horizonYears - yearsToTarget) : null,
      feasible: false
    };
  }

  const rawReq = Math.max(0, (target - b0) / slope);
  const requiredContribution = Math.ceil(rawReq);
  const deltaContribution = requiredContribution - inp.contributionAmount;

  return {
    targetWealth: target,
    inRealDollars: real,
    currentEnding,
    alreadyReached,
    requiredContribution,
    deltaContribution,
    yearsToTargetOnCurrentPlan: yearsToTarget,
    ageAtTargetOnCurrentPlan: yearsToTarget !== null ? inp.startAge + yearsToTarget : null,
    yearsAheadOfTarget: yearsToTarget !== null ? Math.max(0, a.plan.horizonYears - yearsToTarget) : null,
    feasible: requiredContribution <= 10_000_000
  };
};

// ---------------------------------------------------------------------------
// 8. Pin & Compare Plan A vs. Plan B
// ---------------------------------------------------------------------------

export interface PlanComparison {
  endingDelta: number;
  realEndingDelta: number;
  investedDelta: number;
  growthDelta: number;
  monthlyIncomeDelta: number;
  multiplierDelta: number;
}

export const comparePlans = (current: WealthAnalysis, pinned: WealthAnalysis): PlanComparison => {
  const real = current.inputs.showRealDollars;
  const curEnd = activeBalance(current.plan, real);
  const pinEnd = activeBalance(pinned.plan, real);
  const curInc = real ? current.plan.realMonthlySafeWithdrawal : current.plan.monthlySafeWithdrawal;
  const pinInc = real ? pinned.plan.realMonthlySafeWithdrawal : pinned.plan.monthlySafeWithdrawal;

  return {
    endingDelta: curEnd - pinEnd,
    realEndingDelta: current.plan.realEndingBalance - pinned.plan.realEndingBalance,
    investedDelta: current.plan.totalInvested - pinned.plan.totalInvested,
    growthDelta: current.plan.totalGrowth - pinned.plan.totalGrowth,
    monthlyIncomeDelta: curInc - pinInc,
    multiplierDelta: current.plan.growthMultiplier - pinned.plan.growthMultiplier
  };
};
