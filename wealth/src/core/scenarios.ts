/**
 * TrueWealth — Scenarios, Milestones, Cost of Waiting, Ways to Grow Leaderboard,
 * Contribution Sweep, Compounding Tipping Point, S&P 500 Historical Windows (1928–2024),
 * Reverse Goal-Seeker, and Plan A vs. Plan B Comparison.
 */

import {
  WLTH_AGE_STEP_PRESETS_BY_FREQ,
  WLTH_FREQUENCIES,
  WLTH_HYSA_BENCHMARK_RATE,
  WLTH_INTERVAL_STEP_PRESETS_BY_FREQ,
  WLTH_SP500_HISTORICAL_RETURNS
} from './presets.js';
import {
  formatAge,
  wlthFormatCompactMoney,
  wlthFormatMoney,
  wlthFormatMonthYear,
  formatMultiplier,
  wlthFormatSignedMoney,
  formatYearsShort
} from './format.js';
import {
  SimulationResult,
  WealthAnalysis,
  WealthInputs,
  YearlyRow
} from './types.js';
import {
  getEffectiveAgeMilestones,
  maxDepositYearStartAge,
  recurringContributionAt,
  resolveOneTimeBoostPlacement,
  wlthAddMonthsClamped,
  wlthClamp,
  wlthRound2,
  runSimulation,
  toIsoDate
} from './wealth.js';

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

/** Returns the active display balance (Today's Dollars if toggled, else Nominal). */
export const activeBalance = (sim: SimulationResult, real: boolean): number =>
  real ? sim.realEndingBalance : sim.endingBalance;

export const yearBalance = (y: YearlyRow, real: boolean): number =>
  real ? y.realEndBalance : y.endBalance;

/** Linearly interpolates balance at elapsed `years` from any simulation (honoring fractional stub spans). */
export const balanceAtYears = (sim: SimulationResult, years: number, real = false): number => {
  if (sim.rows.length === 0) return sim.startingSum;
  if (years <= 0) return sim.startingSum;
  const maxY = sim.horizonYears;
  if (years >= maxY) return real ? sim.realEndingBalance : sim.endingBalance;

  // Binary search bracketing rows by exact elapsedYears so fractional trailing stub periods never jump
  let lo = 0;
  let hi = sim.rows.length - 1;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (sim.rows[mid]!.elapsedYears < years) lo = mid + 1;
    else hi = mid;
  }
  const hiRow = sim.rows[lo]!;
  const prevRow = lo > 0 ? sim.rows[lo - 1]! : null;
  const t0 = prevRow ? prevRow.elapsedYears : 0;
  const t1 = hiRow.elapsedYears;
  const b0 = prevRow ? (real ? prevRow.realBalance : prevRow.balance) : sim.startingSum;
  const b1 = real ? hiRow.realBalance : hiRow.balance;
  const span = t1 - t0;
  if (span <= 1e-9) return b1;
  const frac = wlthClamp((years - t0) / span, 0, 1);
  return b0 + (b1 - b0) * frac;
};

// ---------------------------------------------------------------------------
// 1. Prada-Grade "Wealth Horizons" Executive Milestones
// ---------------------------------------------------------------------------

export type MilestoneKey = 'crossover' | 'hundredk' | 'halfgrowth' | 'million' | 'horizon';

export interface WlthMilestoneData {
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

export const wlthBuildMilestones = (a: WealthAnalysis): WlthMilestoneData[] => {
  if (!a.hasPlan || a.plan.years.length === 0) return [];
  const inp = a.inputs;
  const cur = inp.currency;
  const real = inp.showRealDollars;
  const years = a.plan.years;
  const rows = a.plan.rows;
  const milestones: WlthMilestoneData[] = [];

  const dateOrAgeLabel = (age: number, dt: Date): string =>
    inp.mode === 'age' ? `${formatAge(age)} · ${dt.getFullYear()}` : wlthFormatMonthYear(dt, cur);

  // 1. Compounding Crossover: First meaningful year (>= 0.5 yr) where investment growth exceeds contributions
  const yrContrib = (y: YearlyRow) => (real ? y.realContributed : y.contributed);
  const yrGrowth = (y: YearlyRow) => (real ? y.realGrowth : y.growth);
  const yrDuration = (y: YearlyRow) => Math.max(0, y.elapsedYears - (y.year - 1));
  const crossoverYr = years.find((y) => yrDuration(y) >= 0.5 - 1e-6 && yrContrib(y) > 0 && yrGrowth(y) > yrContrib(y));
  if (crossoverYr) {
    const pRow = rows.find((r) => r.year === crossoverYr.year && r.n === Math.min(rows.length, crossoverYr.year * a.plan.periodsPerYear)) ?? rows[rows.length - 1]!;
    const cVal = yrContrib(crossoverYr);
    const gVal = yrGrowth(crossoverYr);
    const dur = yrDuration(crossoverYr);
    const isPartialYear = dur < 0.99;
    const partialMonths = Math.max(1, Math.round(dur * 12));
    const paceRatio = cVal > 0 ? (gVal / cVal).toFixed(2) : '1.00';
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
      mainMetric: isPartialYear
        ? `+${wlthFormatCompactMoney(gVal, cur)} (${partialMonths} mo)`
        : `+${wlthFormatCompactMoney(gVal, cur)}/yr`,
      subMetric: `vs ${wlthFormatCompactMoney(cVal, cur)} put in`,
      description: 'Annual market gains overtake yearly deposits.',
      targetTag: dateOrAgeLabel(crossoverYr.age, crossoverYr.endDate),
      explainHeadline: 'Yearly pace tipping point: your portfolio earns more in a single year than you deposit.',
      explainNumbers: `In Year ${crossoverYr.year} (${dateOrAgeLabel(crossoverYr.age, crossoverYr.endDate)}), compounding generates +${wlthFormatMoney(
        gVal,
        cur
      )} while your deposits ${isPartialYear ? `over those ${partialMonths} months` : 'that year'} total ${wlthFormatMoney(
        cVal,
        cur
      )} (${paceRatio}× your contribution pace), bringing your balance to ${wlthFormatMoney(
        yearBalance(crossoverYr, real),
        cur
      )}${real ? " in today's dollars" : ''}.`,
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
    const labelA = `First ${wlthFormatCompactMoney(thresholdA, cur)}`;
    const balA = real ? rowA.realBalance : rowA.balance;
    const activeRatePct = real ? a.plan.realEffectiveAnnualReturn : a.plan.effectiveAnnualReturn;
    const annualThrowOff = thresholdA * (Math.max(0, activeRatePct) / 100);
    const rowAGrowth = real ? rowA.realBalance - rowA.realCumulativeContributed : rowA.cumulativeGrowth;
    const growthLabelA =
      rowAGrowth <= -0.5 ? (real ? 'in net real loss' : 'in net market loss') : 'in market gains';
    const throwOffSentence =
      activeRatePct > 0
        ? ` At ${activeRatePct.toFixed(1)}% ${real ? 'real' : 'net'} return, ${wlthFormatCompactMoney(
            thresholdA,
            cur
          )} generates roughly +${wlthFormatMoney(annualThrowOff, cur)}/yr on its own.`
        : '';
    milestones.push({
      key: 'hundredk',
      icon: '◈',
      title: labelA,
      shortLabel: wlthFormatCompactMoney(thresholdA, cur),
      year: yrA.year,
      periodIndex: rowA.n,
      date: rowA.date,
      age: rowA.age,
      elapsedYears: rowA.elapsedYears,
      balance: balA,
      mainMetric: wlthFormatCompactMoney(balA, cur),
      subMetric: `Year ${yrA.year} · ${formatYearsShort(rowA.elapsedYears)}`,
      description:
        thresholdA === 100_000
          ? `Pivotal ${wlthFormatCompactMoney(100_000, cur)} mark where snowball speeds up.`
          : `Crosses ${wlthFormatCompactMoney(thresholdA, cur)} with rapid snowball momentum.`,
      targetTag: dateOrAgeLabel(rowA.age, rowA.date),
      explainHeadline:
        thresholdA === 100_000
          ? `The momentum inflection point — your first ${wlthFormatCompactMoney(100_000, cur)} is the hardest climb; compounding accelerates dramatically after.`
          : `Crossing ${wlthFormatCompactMoney(thresholdA, cur)} gives compounding a massive capital base to multiply from.`,
      explainNumbers: `Reached in ${formatYearsShort(rowA.elapsedYears)} (${dateOrAgeLabel(
        rowA.age,
        rowA.date
      )}) with ${wlthFormatMoney(real ? rowA.realCumulativeContributed : rowA.cumulativeContributed, cur)} invested and ${wlthFormatSignedMoney(
        rowAGrowth,
        cur
      )} ${growthLabelA}.${throwOffSentence}`,
      explainContext:
        'Each subsequent milestone takes noticeably fewer years because returns are now compounding on a much larger balance.'
    });
  }

  // 3. 50% Compounding Landmark: Cumulative market growth overtakes cumulative cash invested
  const halfYr = years.find((y) =>
    real
      ? y.realCumulativeGrowth >= y.realCumulativeContributed && y.realCumulativeGrowth > 0
      : y.cumulativeGrowth >= y.cumulativeContributed && y.cumulativeGrowth > 0
  );
  if (halfYr) {
    const pRow = rows.find((r) => r.year === halfYr.year && r.n === Math.min(rows.length, halfYr.year * a.plan.periodsPerYear)) ?? rows[rows.length - 1]!;
    const halfBal = yearBalance(halfYr, real);
    const halfGrowth = real ? halfYr.realCumulativeGrowth : halfYr.cumulativeGrowth;
    const halfInvested = real ? halfYr.realCumulativeContributed : halfYr.cumulativeContributed;
    const gainPct = halfBal > 0 ? Math.round((halfGrowth / halfBal) * 100) : 0;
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
      balance: halfBal,
      mainMetric: wlthFormatCompactMoney(halfBal, cur),
      subMetric: `${gainPct}% market gains`,
      description: 'Over half your wealth is pure market growth.',
      targetTag: dateOrAgeLabel(halfYr.age, halfYr.endDate),
      explainHeadline: 'Lifetime total tipping point: more than half of your entire balance is pure market profit, not your own deposits.',
      explainNumbers: `By Year ${halfYr.year} (${dateOrAgeLabel(halfYr.age, halfYr.endDate)}), you have deposited ${wlthFormatMoney(
        halfInvested,
        cur
      )} total out of pocket while your balance reaches ${wlthFormatMoney(
        halfBal,
        cur
      )} — meaning ${wlthFormatSignedMoney(
        halfGrowth,
        cur
      )} (${gainPct}%) is pure compounding profit.`,
      explainContext:
        'Your investments have officially out-earned every dollar you ever put in. From here onward, the market does the majority of the wealth building.'
    });
  }

  // 4. Millionaire Landmark (1M, or dynamically adapts upward if starting >= 1M)
  const thresholdM =
    inp.startingSum < 1_000_000
      ? 1_000_000
      : inp.startingSum < 5_000_000
        ? 5_000_000
        : inp.startingSum < 10_000_000
          ? 10_000_000
          : Math.ceil((inp.startingSum * 2) / 5_000_000) * 5_000_000;
  const rowM = rows.find((r) => (real ? r.realBalance : r.balance) >= thresholdM);
  if (rowM && thresholdM !== thresholdA) {
    const yrM = years.find((y) => y.year === rowM.year) ?? years[years.length - 1]!;
    const titleM = thresholdM === 1_000_000 ? 'Millionaire' : `${wlthFormatCompactMoney(thresholdM, cur)} Club`;
    const balM = real ? rowM.realBalance : rowM.balance;
    const invM = real ? rowM.realCumulativeContributed : rowM.cumulativeContributed;
    const rowMGrowth = real ? rowM.realBalance - rowM.realCumulativeContributed : rowM.cumulativeGrowth;
    const isLossM = rowMGrowth <= -0.5;
    const growthPctM = isLossM
      ? invM > 0
        ? Math.round((Math.abs(rowMGrowth) / invM) * 100)
        : 0
      : balM > 0
        ? Math.round((rowMGrowth / balM) * 100)
        : 0;
    const swrMoM = (thresholdM * (inp.safeWithdrawalRate / 100)) / 12;
    const gainShareCopyM = isLossM
      ? `${growthPctM}% of invested (${real ? 'net real ' : 'net '}loss)`
      : `${growthPctM}% pure compounding gains`;
    const realEquivLabelM =
      thresholdM === 1_000_000
        ? 'seven-figure equivalent'
        : `${wlthFormatCompactMoney(thresholdM, cur)} equivalent`;
    milestones.push({
      key: 'million',
      icon: '★',
      title: titleM,
      shortLabel: wlthFormatCompactMoney(thresholdM, cur),
      year: yrM.year,
      periodIndex: rowM.n,
      date: rowM.date,
      age: rowM.age,
      elapsedYears: rowM.elapsedYears,
      balance: balM,
      mainMetric: wlthFormatCompactMoney(balM, cur),
      subMetric: `Year ${yrM.year} · ${formatYearsShort(rowM.elapsedYears)}`,
      description:
        thresholdM === 1_000_000
          ? 'Seven-figure financial independence landmark.'
          : `Surpasses ${wlthFormatCompactMoney(thresholdM, cur)} in total portfolio value.`,
      targetTag: dateOrAgeLabel(rowM.age, rowM.date),
      explainHeadline:
        thresholdM === 1_000_000
          ? `Seven-figure milestone: your portfolio crosses ${wlthFormatMoney(1_000_000, cur)} where annual returns can rival a full-time income.`
          : `Portfolio surpasses ${wlthFormatMoney(thresholdM, cur)} in total accumulated wealth.`,
      explainNumbers: `Reached in ${formatYearsShort(rowM.elapsedYears)} (${dateOrAgeLabel(
        rowM.age,
        rowM.date
      )}) from ${wlthFormatMoney(real ? rowM.realCumulativeContributed : rowM.cumulativeContributed, cur)} deposited out of pocket (${gainShareCopyM}). At your ${inp.safeWithdrawalRate}% safe withdrawal rate, ${wlthFormatCompactMoney(
        thresholdM,
        cur
      )} supports ~${wlthFormatMoney(swrMoM, cur)}/mo.`,
      explainContext: real
        ? `Shown in today's inflation-adjusted dollars — meaning a true ${realEquivLabelM} in current purchasing power.`
        : `In today's inflation-adjusted dollars (${inp.inflationRate}%/yr), this balance equals ${wlthFormatMoney(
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
  const finalInvested = real ? lastRow.realCumulativeContributed : a.plan.totalInvested;
  const finalGrowth = real ? a.plan.realTotalGrowth : a.plan.totalGrowth;
  const finalMult = finalInvested > 0 ? finalBal / finalInvested : 0;
  const finalSharePct = finalBal > 0 ? (finalGrowth / finalBal) * 100 : 0;
  const displayEndAgeLabel = formatAge(inp.startAge + a.plan.horizonYears);
  const finalLossPct = finalInvested > 0 ? Math.round(Math.abs((finalGrowth / finalInvested) * 100)) : 0;
  const nomLossPct =
    a.plan.totalInvested > 0 ? Math.round(Math.abs((a.plan.totalGrowth / a.plan.totalInvested) * 100)) : 0;
  milestones.push({
    key: 'horizon',
    icon: '♛',
    title: inp.mode === 'age' ? displayEndAgeLabel : 'Target',
    shortLabel: inp.mode === 'age' ? displayEndAgeLabel : String(lastYr.calendarYear),
    year: lastYr.year,
    periodIndex: lastRow.n,
    date: lastYr.endDate,
    age: lastYr.age,
    elapsedYears: a.plan.horizonYears,
    balance: finalBal,
    mainMetric: wlthFormatCompactMoney(finalBal, cur),
    subMetric: `${wlthFormatCompactMoney(finalSwrMo, cur)}/mo @ ${inp.safeWithdrawalRate}%`,
    description:
      finalGrowth < 0
        ? `${formatMultiplier(finalMult)} your cash (${finalLossPct}% net ${real ? 'real ' : ''}loss).`
        : `${formatMultiplier(finalMult)} your cash (${Math.round(Math.max(0, finalSharePct))}% market gains).`,
    targetTag: dateOrAgeLabel(lastYr.age, lastYr.endDate),
    explainHeadline:
      finalGrowth < 0
        ? `Your finish-line portfolio after ${formatYearsShort(a.plan.horizonYears)} under negative net returns.`
        : `Your finish-line portfolio after ${formatYearsShort(a.plan.horizonYears)} of disciplined compounding.`,
    explainNumbers: real
      ? finalGrowth < 0
        ? `Your ${wlthFormatMoney(finalInvested, cur)} in inflation-adjusted deposits ends at ${wlthFormatMoney(
            finalBal,
            cur
          )} in today's purchasing power (${wlthFormatMoney(
            a.plan.endingBalance,
            cur
          )} nominal), reflecting ${wlthFormatSignedMoney(finalGrowth, cur)} (${finalLossPct}% of invested) in net real loss.`
        : `Your ${wlthFormatMoney(finalInvested, cur)} in inflation-adjusted deposits multiplies ${formatMultiplier(
            finalMult
          )} to ${wlthFormatMoney(finalBal, cur)} in today's purchasing power (${wlthFormatMoney(
            a.plan.endingBalance,
            cur
          )} nominal), with ${wlthFormatSignedMoney(finalGrowth, cur)} (${Math.round(
            Math.max(0, finalSharePct)
          )}%) created purely by real market growth.`
      : a.plan.totalGrowth < 0
        ? `Your ${wlthFormatMoney(a.plan.totalInvested, cur)} total cash invested ends at ${wlthFormatMoney(
            a.plan.endingBalance,
            cur
          )} nominal (${wlthFormatMoney(
            a.plan.realEndingBalance,
            cur
          )} in today's purchasing power), reflecting ${wlthFormatSignedMoney(
            a.plan.totalGrowth,
            cur
          )} (${nomLossPct}% of invested) in net market loss.`
        : `Your ${wlthFormatMoney(a.plan.totalInvested, cur)} total cash invested multiplies ${formatMultiplier(
            a.plan.growthMultiplier
          )} to ${wlthFormatMoney(a.plan.endingBalance, cur)} nominal (${wlthFormatMoney(
            a.plan.realEndingBalance,
            cur
          )} in today's purchasing power), with ${wlthFormatSignedMoney(a.plan.totalGrowth, cur)} (${Math.round(
            Math.max(0, a.plan.growthSharePct)
          )}%) created purely by market growth.`,
    explainContext: `At your ${inp.safeWithdrawalRate}% Safe Withdrawal Rate, this portfolio supports ${wlthFormatMoney(
      a.plan.monthlySafeWithdrawal,
      cur
    )}/mo nominal (${wlthFormatMoney(a.plan.realMonthlySafeWithdrawal, cur)}/mo in today's dollars).`
  });

  // Sort chronologically (keeping Target Horizon last)
  const nonFinal = milestones.filter((m) => m.key !== 'horizon').sort((x, y) => x.periodIndex - y.periodIndex);
  const finalCard = milestones.find((m) => m.key === 'horizon')!;
  return [...nonFinal, finalCard];
};

// ---------------------------------------------------------------------------
// 2. Cost of Waiting (Delay starting by 2, 5, 10, 15 years)
// ---------------------------------------------------------------------------

export interface WlthDelayPoint {
  delayYears: number;
  startAge: number;
  endingBalance: number;
  realEndingBalance: number;
  lostWealth: number;
  realLostWealth: number;
  costPerDayWaiting: number;
  realCostPerDayWaiting: number;
  totalInvested: number;
  realTotalInvested: number;
}

export const wlthCostOfWaiting = (a: WealthAnalysis): WlthDelayPoint[] => {
  if (!a.hasPlan || a.plan.horizonYears < 2) return [];
  const h = a.plan.horizonYears;
  const candidates =
    h >= 30 ? [0, 2, 5, 10, 15] : h >= 18 ? [0, 1, 3, 5, 10] : h >= 8 ? [0, 1, 2, 3, 5] : [0, 1, 2, 3];
  const delays = candidates.filter((d) => d === 0 || h - d >= 1);

  const nowNom = a.plan.endingBalance;
  const nowReal = a.plan.realEndingBalance;
  const nowRealInvested = a.plan.rows[a.plan.rows.length - 1]?.realCumulativeContributed ?? a.plan.totalInvested;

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
        realCostPerDayWaiting: 0,
        totalInvested: a.plan.totalInvested,
        realTotalInvested: nowRealInvested
      };
    }

    const delayedInputs: WealthInputs = { ...a.inputs };
    const shiftedStart = wlthAddMonthsClamped(a.plan.startDate, delayYears * 12);
    delayedInputs.startDate = toIsoDate(shiftedStart);
    if (a.inputs.mode === 'age') {
      const effectiveEndAge = Math.min(a.inputs.endAge, a.inputs.startAge + a.plan.horizonYears);
      const maxStartAge = Math.max(0, effectiveEndAge - 1);
      const nextStartAge = Math.min(maxStartAge, a.inputs.startAge + delayYears);
      delayedInputs.endAge = effectiveEndAge;
      delayedInputs.startAge = nextStartAge;
      if (nextStartAge > 95) {
        // Use date mode for delayed starts past startAge=95 so wlthSanitizeInputs cannot re-clamp to 95
        const remainingMonths = Math.max(12, Math.round((effectiveEndAge - nextStartAge) * 12));
        delayedInputs.mode = 'date';
        delayedInputs.endDate = toIsoDate(wlthAddMonthsClamped(shiftedStart, remainingMonths));
      }
    } else {
      delayedInputs.endDate = toIsoDate(a.plan.endDate);
      delayedInputs.startAge = a.inputs.startAge + delayYears;
    }

    const sim = runSimulation(delayedInputs, {
      skipFeeTwin: true,
      baseAgeOverride: delayedInputs.startAge
    });
    // Deflate to TODAY'S dollars using the full target horizon (not horizonYears - delayYears)
    const todayDeflator = Math.pow(1 + a.inputs.inflationRate / 100, a.plan.horizonYears);
    const delayDeflator = Math.pow(1 + a.inputs.inflationRate / 100, delayYears);
    const realEndInTodaysDollars = sim.endingBalance / todayDeflator;
    const simRealInvested =
      (sim.rows[sim.rows.length - 1]?.realCumulativeContributed ?? sim.totalInvested) / delayDeflator;
    const lostWealth = Math.max(0, nowNom - sim.endingBalance);
    const realLostWealth = Math.max(0, nowReal - realEndInTodaysDollars);

    return {
      delayYears,
      startAge: delayedInputs.startAge,
      endingBalance: sim.endingBalance,
      realEndingBalance: realEndInTodaysDollars,
      lostWealth,
      realLostWealth,
      costPerDayWaiting: lostWealth / (delayYears * 365.25),
      realCostPerDayWaiting: realLostWealth / (delayYears * 365.25),
      totalInvested: sim.totalInvested,
      realTotalInvested: simRealInvested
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
  realTotalInvested: number;
  totalGrowth: number;
  multiplier: number;
  realMultiplier: number;
  deltaVsCurrent: number;
  isCurrent: boolean;
  isApplied: boolean;
  badge?: string;
  patch: Partial<WealthInputs> | null;
}

export const wlthStrategyLeaderboard = (a: WealthAnalysis): WealthStrategy[] => {
  if (!a.hasPlan) return [];
  const inp = a.inputs;
  const freq = WLTH_FREQUENCIES[inp.frequency];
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
  const doubledContrib = Math.min(
    10_000_000,
    inp.contributionAmount > 0 ? wlthRound2(inp.contributionAmount * 2) : Math.round(boostAmt * 2.5)
  );
  const careerPreset = WLTH_AGE_STEP_PRESETS_BY_FREQ[inp.frequency][0]!;
  const intervalPreset = WLTH_INTERVAL_STEP_PRESETS_BY_FREQ[inp.frequency][1]!;
  const maxCareerAge = maxDepositYearStartAge(inp, a.plan.horizonYears, inp.startAge);
  const careerHasActiveSteps =
    inp.mode === 'age' &&
    careerPreset.milestones.some((m) => m.age > inp.startAge + 1e-6 && m.age <= maxCareerAge + 1e-6);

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
    currentMods.push(`+${wlthFormatCompactMoney(inp.intervalStepAmount, cur)}/${inp.intervalStepYears}y`);
  }
  if (inp.annualEscalation > 0) currentMods.push(`+${inp.annualEscalation}%/yr`);

  const defs: CandidateDef[] = [
    {
      id: 'current',
      label: 'Your Current Plan',
      detail: `${wlthFormatMoney(inp.contributionAmount, cur)}${freq.shortLabel} @ ${inp.annualReturn}%${
        currentMods.length ? ` · ${currentMods.join(' · ')}` : ''
      }`,
      patch: null,
      isCurrent: true,
      badge: 'Your plan'
    },
    {
      id: 'hysa',
      label: 'High-Yield Savings (4.0%)',
      detail: `Steady deposits parked in a 4.0% cash savings account`,
      patch: { annualReturn: WLTH_HYSA_BENCHMARK_RATE, feeRate: 0, ageStepEnabled: false, intervalStepEnabled: false, annualEscalation: 0 }
    },
    {
      id: 'balanced',
      label: 'Balanced 60/40 (8.0%)',
      detail: `60% Equities / 40% Bonds with 0.05% ETF fee, steady deposits`,
      patch: { annualReturn: 8.0, feeRate: 0.05, ageStepEnabled: false, intervalStepEnabled: false, annualEscalation: 0 }
    },
    {
      id: 'sp500',
      label: 'S&P 500 Historical (10.2%)',
      detail: `Broad S&P 500 index ETF (0.03% fee), steady deposits`,
      patch: { annualReturn: 10.2, feeRate: 0.03, ageStepEnabled: false, intervalStepEnabled: false, annualEscalation: 0 }
    },
    {
      id: 'sp500-interval',
      label: `S&P 500 · +${wlthFormatCompactMoney(intervalPreset.amount, cur)} / ${intervalPreset.everyYears}y Step-Up`,
      detail: `Increase deposits by +${wlthFormatMoney(intervalPreset.amount, cur)}${freq.shortLabel} every ${intervalPreset.everyYears} years`,
      patch: {
        annualReturn: 10.2,
        feeRate: 0.03,
        ageStepEnabled: false,
        annualEscalation: 0,
        intervalStepEnabled: true,
        intervalStepYears: intervalPreset.everyYears,
        intervalStepAmount: intervalPreset.amount
      }
    },
    ...(careerHasActiveSteps
      ? [
          {
            id: 'sp500-career',
            label: 'S&P 500 · Career Ladder (By Age)',
            detail: `Step deposits up at ages 25, 30, 40 & 50 as income grows`,
            patch: {
              annualReturn: 10.2,
              feeRate: 0.03,
              intervalStepEnabled: false,
              annualEscalation: 0,
              ageStepEnabled: true,
              ageStepMilestones: careerPreset.milestones.map((m) => ({ ...m }))
            }
          }
        ]
      : []),
    {
      id: 'sp500-double',
      label:
        inp.contributionAmount > 0
          ? `S&P 500 · Double Deposits (2×)`
          : `S&P 500 + ${wlthFormatMoney(doubledContrib, cur)}${freq.shortLabel}`,
      detail: `${wlthFormatMoney(doubledContrib, cur)} ${freq.noun} in S&P 500 (10.2%)`,
      patch: {
        annualReturn: 10.2,
        feeRate: 0.03,
        ageStepEnabled: false,
        intervalStepEnabled: false,
        annualEscalation: 0,
        contributionAmount: doubledContrib
      }
    }
  ];

  const curRealInvested = a.plan.rows[a.plan.rows.length - 1]?.realCumulativeContributed ?? a.plan.totalInvested;
  const curRealMult = curRealInvested > 0 ? a.plan.realEndingBalance / curRealInvested : 0;

  const results: WealthStrategy[] = defs.map((def) => {
    if (def.isCurrent || !def.patch) {
      return {
        id: def.id,
        label: def.label,
        detail: def.detail,
        endingBalance: a.plan.endingBalance,
        realEndingBalance: a.plan.realEndingBalance,
        totalInvested: a.plan.totalInvested,
        realTotalInvested: curRealInvested,
        totalGrowth: a.plan.totalGrowth,
        multiplier: a.plan.growthMultiplier,
        realMultiplier: curRealMult,
        deltaVsCurrent: 0,
        isCurrent: true,
        isApplied: true,
        badge: def.badge,
        patch: null
      };
    }

    const sim = runSimulation({ ...inp, ...def.patch }, { skipFeeTwin: true });
    const simVal = activeBalance(sim, inp.showRealDollars);
    const simRealInvested = sim.rows[sim.rows.length - 1]?.realCumulativeContributed ?? sim.totalInvested;
    const simRealMult = simRealInvested > 0 ? sim.realEndingBalance / simRealInvested : 0;

    const sameRet = def.patch.annualReturn === undefined || Math.abs(inp.annualReturn - def.patch.annualReturn) < 0.05;
    const sameFee = def.patch.feeRate === undefined || Math.abs(inp.feeRate - def.patch.feeRate) < 0.01;
    const sameEsc =
      def.patch.annualEscalation === undefined || Math.abs(inp.annualEscalation - def.patch.annualEscalation) < 0.05;
    const sameContrib =
      def.patch.contributionAmount === undefined ||
      Math.abs(inp.contributionAmount - def.patch.contributionAmount) < 0.5;
    const sortedUserMs = inp.ageStepMilestones.slice().sort((x, y) => x.age - y.age);
    const sortedDefMs = def.patch.ageStepMilestones?.slice().sort((x, y) => x.age - y.age);
    const sameAgeMilestones =
      sortedDefMs === undefined ||
      (sortedUserMs.length === sortedDefMs.length &&
        sortedUserMs.every(
          (m, i) =>
            Math.abs(m.age - sortedDefMs[i]!.age) < 0.05 &&
            Math.abs(m.amount - sortedDefMs[i]!.amount) < 0.5
        ));
    const sameAgeStep =
      def.patch.ageStepEnabled === undefined ||
      (inp.ageStepEnabled === def.patch.ageStepEnabled && sameAgeMilestones);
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
      realTotalInvested: simRealInvested,
      totalGrowth: sim.totalGrowth,
      multiplier: sim.growthMultiplier,
      realMultiplier: simRealMult,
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
  realTotalInvested: number;
  totalGrowth: number;
  monthlySWR: number;
  realMonthlySWR: number;
  isCurrent: boolean;
}

export interface ContributionSweep {
  points: ContributionPoint[];
  currentIndex: number;
  maxAmount: number;
  /** True when active Age Step-Ups override deposits within the horizon, so the sweep models flat contributions. */
  overridesAgeSteps: boolean;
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
  const freq = WLTH_FREQUENCIES[inp.frequency];
  const curAmt = inp.contributionAmount;
  const MAX_CONTRIB_CAP = 10_000_000;
  const baseCeiling = Math.min(
    MAX_CONTRIB_CAP,
    Math.max(freq.presets[freq.presets.length - 1]! * 1.5, curAmt * 2.2, freq.sliderStep * 10)
  );
  const step = niceRoundStep(baseCeiling, 8);

  const amounts = new Set<number>([0]);
  for (let i = 1; i <= 9; i++) {
    const candidate = wlthRound2(i * step);
    if (candidate <= MAX_CONTRIB_CAP) amounts.add(candidate);
  }
  amounts.add(wlthRound2(Math.min(MAX_CONTRIB_CAP, curAmt)));

  const sorted = Array.from(amounts).sort((x, y) => x - y);
  // If any active Age Step-Up overrides deposits within the horizon, sweep flat contributions across the full horizon
  // so sensitivity figures ("Every extra $100/mo adds $X over N years") and the $0/mo anchor remain exact.
  const ageOverridesHorizon = getEffectiveAgeMilestones(inp, a.plan.horizonYears, inp.startAge).length > 0;
  const sweepBaseInp: WealthInputs = ageOverridesHorizon ? { ...inp, ageStepEnabled: false } : inp;
  const points: ContributionPoint[] = sorted.map((amt) => {
    const isCurrent = Math.abs(amt - curAmt) < 0.01;
    const sim =
      isCurrent && !ageOverridesHorizon
        ? a.plan
        : runSimulation({ ...sweepBaseInp, contributionAmount: amt }, { skipFeeTwin: true });
    return {
      amount: amt,
      annualAmount: amt * freq.perYear,
      endingBalance: sim.endingBalance,
      realEndingBalance: sim.realEndingBalance,
      totalInvested: sim.totalInvested,
      realTotalInvested: sim.rows[sim.rows.length - 1]?.realCumulativeContributed ?? sim.totalInvested,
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
    maxAmount: sorted[sorted.length - 1] || 1,
    overridesAgeSteps: ageOverridesHorizon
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
  const real = a.inputs.showRealDollars;
  const crossoverYear =
    years.find((y) => {
      if (Math.max(0, y.elapsedYears - (y.year - 1)) < 0.5 - 1e-6) return false;
      return real ? y.realContributed > 0 && y.realGrowth > y.realContributed : y.contributed > 0 && y.growth > y.contributed;
    }) ?? null;
  const halfGrowthYear =
    years.find((y) =>
      real
        ? y.realCumulativeGrowth >= y.realCumulativeContributed && y.realCumulativeGrowth > 0
        : y.cumulativeGrowth >= y.cumulativeContributed && y.cumulativeGrowth > 0
    ) ?? null;
  const peakAnnualGrowth = years.reduce((mx, y) => Math.max(mx, real ? y.realGrowth : y.growth), 0);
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
  /** Exact elapsed years covered by the historical envelope (matches horizonYears on integer horizons). */
  coveredYears: number;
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
  const idx = wlthClamp(p, 0, 1) * (sorted.length - 1);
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

  // Insert user's custom rate unless it matches a preset curve exactly (keep fee-free 4% HYSA separate when user has feeRate > 0)
  const matchesPreset = (r: { id: string; rate: number }) =>
    Math.abs(r.rate - inp.annualReturn) < 0.005 && (r.id !== 'hysa' || inp.feeRate < 0.005);
  const hasMatch = baseRates.some(matchesPreset);
  const defs = hasMatch
    ? baseRates
    : [...baseRates, { id: 'custom', label: `Your Plan (${inp.annualReturn}%)`, rate: inp.annualReturn }].sort(
        (x, y) => x.rate - y.rate
      );

  const curves: RateScenarioCurve[] = defs.map((d) => {
    const isCurrent = d.id === 'custom' || matchesPreset(d);
    const sim = isCurrent
      ? a.plan
      : runSimulation(
          { ...inp, annualReturn: d.rate, ...(d.id === 'hysa' ? { feeRate: 0 } : {}) },
          { skipFeeTwin: true }
        );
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
  // Avoid counting a tiny trailing fractional stub (< 0.5 yr) as an extra full historical year
  const fullOrNearFullYears =
    a.plan.years.length >= 2 && a.plan.horizonYears - Math.floor(a.plan.horizonYears) > 0 && a.plan.horizonYears - Math.floor(a.plan.horizonYears) < 0.5
      ? Math.floor(a.plan.horizonYears)
      : a.plan.years.length;
  const histYears = Math.min(fullOrNearFullYears, WLTH_SP500_HISTORICAL_RETURNS.length);
  let historical: HistoricalEnvelope | null = null;

  if (histYears >= 2 && histYears <= WLTH_SP500_HISTORICAL_RETURNS.length) {
    const windowCount = WLTH_SP500_HISTORICAL_RETURNS.length - histYears + 1;
    const feeDec = inp.feeRate / 100;
    const infDec = inp.inflationRate / 100;
    const slicedYears = a.plan.years.slice(0, histYears);
    const yearlyElapsed = slicedYears.map((y) => y.elapsedYears);
    const coveredYears = yearlyElapsed[histYears - 1] ?? histYears;
    const p = a.plan.periodsPerYear;
    const exactTotalPeriods = a.plan.horizonYears * p;
    const fullPeriods = Math.floor(exactTotalPeriods + 1e-9);
    const stubFraction = exactTotalPeriods - fullPeriods;
    const hasStub = stubFraction > 1e-4;
    const boostPlacement = resolveOneTimeBoostPlacement(
      inp,
      a.plan.startDate,
      a.plan.endDate,
      p,
      fullPeriods,
      stubFraction,
      hasStub,
      a.plan.totalPeriods
    );

    // Precompute exact intra-year cash-flow timing (start vs end vs periodic DCA & dated one-time boost)
    // so Day-1 boosts match startingSum and yearly start/end deposits reflect true compounding exposure.
    interface YearCashFlowTiming {
      fullRegAmt: number;
      fullRegCount: number;
      stubRegAmt: number;
      stubFrac: number;
      startExtras: number;
      endExtras: number;
      midBoost: { amt: number; remYears: number } | null;
    }

    const yearFlows: YearCashFlowTiming[] = slicedYears.map((_yr, idx) => {
      const yrNum = idx + 1;
      const yrStart = idx === 0 ? 0 : yearlyElapsed[idx - 1]!;
      const yrEnd = yearlyElapsed[idx]!;
      const firstPeriod = idx * p + 1;
      const lastPeriod = Math.min(a.plan.totalPeriods, (idx + 1) * p);
      const isStubInYear = hasStub && lastPeriod === a.plan.totalPeriods;
      const fullCountInYear = Math.max(0, lastPeriod - firstPeriod + 1 - (isStubInYear ? 1 : 0));
      const regAmt = recurringContributionAt(inp, yrNum, inp.startAge);
      const stubRegAmt = isStubInYear && inp.contributionTiming === 'start' ? regAmt : 0;

      let startExtras = 0;
      let endExtras = 0;
      if (inp.annualLumpSum > 0) {
        if (inp.lumpSumTiming === 'start' && firstPeriod <= lastPeriod) {
          startExtras += inp.annualLumpSum;
        } else if (inp.lumpSumTiming === 'end' && !isStubInYear && fullCountInYear === p) {
          endExtras += inp.annualLumpSum;
        }
      }

      let midBoost: { amt: number; remYears: number } | null = null;
      if (
        inp.oneTimeBoost > 0 &&
        boostPlacement.period >= firstPeriod &&
        boostPlacement.period <= lastPeriod
      ) {
        const bp = boostPlacement.period;
        const bpIsStub = hasStub && bp === a.plan.totalPeriods;
        const periodStartElapsed = bp === 1 ? 0 : (bp - 1) / p;
        const periodEndElapsed = bpIsStub ? a.plan.horizonYears : bp / p;
        const boostElapsed = boostPlacement.atStart ? periodStartElapsed : periodEndElapsed;
        if (Math.abs(boostElapsed - yrStart) < 1e-6) {
          startExtras += inp.oneTimeBoost;
        } else if (Math.abs(boostElapsed - yrEnd) < 1e-6) {
          endExtras += inp.oneTimeBoost;
        } else {
          midBoost = { amt: inp.oneTimeBoost, remYears: Math.max(0, yrEnd - boostElapsed) };
        }
      }

      return {
        fullRegAmt: regAmt,
        fullRegCount: fullCountInYear,
        stubRegAmt,
        stubFrac: isStubInYear ? stubFraction : 0,
        startExtras,
        endExtras,
        midBoost
      };
    });

    // Store balances[yearIdx][windowIdx]
    const byYear: number[][] = Array.from({ length: histYears + 1 }, () => []);
    let worstStartYear = WLTH_SP500_HISTORICAL_RETURNS[0]!.year;
    let worstEnding = Infinity;
    let bestStartYear = WLTH_SP500_HISTORICAL_RETURNS[0]!.year;
    let bestEnding = -Infinity;

    for (let w = 0; w < windowCount; w++) {
      let bal = inp.startingSum;
      byYear[0]!.push(bal);
      for (let y = 0; y < histYears; y++) {
        const prevElapsed = y === 0 ? 0 : yearlyElapsed[y - 1]!;
        const curElapsed = yearlyElapsed[y]!;
        const yrFrac = wlthClamp(curElapsed - prevElapsed, 0.001, 1);
        const fullRetDec = Math.max(-0.99, WLTH_SP500_HISTORICAL_RETURNS[w + y]!.totalReturnPct / 100 - feeDec);
        const retDec = yrFrac < 0.999 ? Math.pow(1 + fullRetDec, yrFrac) - 1 : fullRetDec;
        const cf = yearFlows[y]!;

        let nextBal = bal * (1 + retDec);
        const q = Math.pow(1 + fullRetDec, 1 / p);
        if (cf.fullRegCount > 0 && cf.fullRegAmt > 0) {
          const seriesFactor =
            Math.abs(q - 1) < 1e-9 ? cf.fullRegCount : (Math.pow(q, cf.fullRegCount) - 1) / (q - 1);
          const timingFactor = inp.contributionTiming === 'start' ? q : 1;
          const stubCarry = cf.stubFrac > 0 ? Math.pow(q, cf.stubFrac) : 1;
          nextBal += cf.fullRegAmt * seriesFactor * timingFactor * stubCarry;
        }
        if (cf.stubRegAmt > 0) {
          nextBal += cf.stubRegAmt * Math.pow(q, cf.stubFrac);
        }
        if (cf.startExtras > 0) {
          nextBal += cf.startExtras * (1 + retDec);
        }
        if (cf.endExtras > 0) {
          nextBal += cf.endExtras;
        }
        if (cf.midBoost) {
          nextBal += cf.midBoost.amt * Math.pow(1 + fullRetDec, cf.midBoost.remYears);
        }

        bal = Math.max(0, nextBal);
        const val = real ? bal / Math.pow(1 + infDec, curElapsed) : bal;
        byYear[y + 1]!.push(val);
      }
      const endVal = byYear[histYears]![w]!;
      const startYr = WLTH_SP500_HISTORICAL_RETURNS[w]!.year;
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
      coveredYears,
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

export interface WlthGoalSeekResult {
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
  /** True when active Age Step-Ups overrode base contributionAmount, so the solver evaluated flat contributions. */
  overridesAgeSteps?: boolean;
  /** Explains infeasibility when `feasible === false`. */
  reason?: 'no-horizon' | 'exceeds-max' | 'no-periods';
}

export const solveContributionForGoal = (a: WealthAnalysis, targetWealth: number): WlthGoalSeekResult => {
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
      feasible: false,
      reason: 'no-horizon'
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

  // Exact linearity in contributionAmount: B(C) = B(0) + C * slope.
  // When any active Age Step-Up overrides deposits during the horizon, solve as a flat base
  // contribution across the full horizon so pre-milestone years are never hyper-inflated.
  const ageOverridesHorizon = getEffectiveAgeMilestones(inp, a.plan.horizonYears, inp.startAge).length > 0;
  let solveBase = ageOverridesHorizon ? { ...inp, ageStepEnabled: false } : inp;
  let overridesAgeSteps = ageOverridesHorizon;
  let sim0 = runSimulation({ ...solveBase, contributionAmount: 0 }, { skipFeeTwin: true });
  let sim100 = runSimulation({ ...solveBase, contributionAmount: 100 }, { skipFeeTwin: true });
  let b0 = activeBalance(sim0, real);
  let b100 = activeBalance(sim100, real);
  let slope = (b100 - b0) / 100;

  if (slope <= 1e-6 && inp.ageStepEnabled && !overridesAgeSteps) {
    overridesAgeSteps = true;
    solveBase = { ...inp, ageStepEnabled: false };
    sim0 = runSimulation({ ...solveBase, contributionAmount: 0 }, { skipFeeTwin: true });
    sim100 = runSimulation({ ...solveBase, contributionAmount: 100 }, { skipFeeTwin: true });
    b0 = activeBalance(sim0, real);
    b100 = activeBalance(sim100, real);
    slope = (b100 - b0) / 100;
  }

  const alreadyReached = currentEnding >= target - 0.5;
  const currentYear1Contrib = recurringContributionAt(inp, 1, inp.startAge);

  if (b0 >= target) {
    return {
      targetWealth: target,
      inRealDollars: real,
      currentEnding,
      alreadyReached,
      requiredContribution: 0,
      deltaContribution: -currentYear1Contrib,
      yearsToTargetOnCurrentPlan: yearsToTarget,
      ageAtTargetOnCurrentPlan: yearsToTarget !== null ? inp.startAge + yearsToTarget : null,
      yearsAheadOfTarget: yearsToTarget !== null ? Math.max(0, a.plan.horizonYears - yearsToTarget) : null,
      feasible: true,
      overridesAgeSteps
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
      feasible: false,
      overridesAgeSteps,
      reason: 'no-periods'
    };
  }

  const rawReq = Math.max(0, (target - b0) / slope);
  const requiredContribution = Math.ceil(Math.max(0, rawReq - 1e-9));
  const deltaContribution = requiredContribution - currentYear1Contrib;
  const feasible = requiredContribution <= 10_000_000;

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
    feasible,
    overridesAgeSteps,
    ...(feasible ? {} : { reason: 'exceeds-max' as const })
  };
};

// ---------------------------------------------------------------------------
// 8. Pin & Compare Plan A vs. Plan B
// ---------------------------------------------------------------------------

export interface PlanComparison {
  sameCurrency: boolean;
  endingDelta: number;
  realEndingDelta: number;
  investedDelta: number;
  growthDelta: number;
  monthlyIncomeDelta: number;
  multiplierDelta: number;
}

export const comparePlans = (current: WealthAnalysis, pinned: WealthAnalysis): PlanComparison => {
  const sameCurrency = current.inputs.currency === pinned.inputs.currency;
  const real = current.inputs.showRealDollars;
  const curEnd = activeBalance(current.plan, real);
  const pinEnd = activeBalance(pinned.plan, real);
  const curGrowth = real ? current.plan.realTotalGrowth : current.plan.totalGrowth;
  const pinGrowth = real ? pinned.plan.realTotalGrowth : pinned.plan.totalGrowth;
  const curInc = real ? current.plan.realMonthlySafeWithdrawal : current.plan.monthlySafeWithdrawal;
  const pinInc = real ? pinned.plan.realMonthlySafeWithdrawal : pinned.plan.monthlySafeWithdrawal;

  const curLast = current.plan.rows[current.plan.rows.length - 1];
  const pinLast = pinned.plan.rows[pinned.plan.rows.length - 1];
  const curInvested = real && curLast ? curLast.realCumulativeContributed : current.plan.totalInvested;
  const pinInvested = real && pinLast ? pinLast.realCumulativeContributed : pinned.plan.totalInvested;
  const curMult = curInvested > 0 ? curEnd / curInvested : 0;
  const pinMult = pinInvested > 0 ? pinEnd / pinInvested : 0;

  return {
    sameCurrency,
    endingDelta: sameCurrency ? curEnd - pinEnd : 0,
    realEndingDelta: sameCurrency ? current.plan.realEndingBalance - pinned.plan.realEndingBalance : 0,
    investedDelta: sameCurrency ? curInvested - pinInvested : 0,
    growthDelta: sameCurrency ? curGrowth - pinGrowth : 0,
    monthlyIncomeDelta: sameCurrency ? curInc - pinInc : 0,
    multiplierDelta: curMult - pinMult
  };
};
