/**
 * True Mortgage Math — "what if" scenario engine.
 *
 * Pure functions, no DOM. Each helper re-runs `buildSchedule` with a variation of the
 * user's plan so the decision charts can answer "which path should I take?".
 * Every result is measured against `analysis.baseline` (monthly, no prepayments) so the
 * numbers line up with the savings card.
 */

import {
  Analysis,
  ComparisonDelta,
  ExtraMonthlyTiming,
  LumpSumEntry,
  LumpSumTiming,
  MortgageInputs,
  ScheduleResult
} from './types.js';
import {
  mtgAddMonthsClamped,
  annualLumpSumApplies,
  cappedPrepaymentPerYear,
  mtgClamp,
  collectOneTimeLumpSums,
  evaluateScheduledLumpSums,
  isLumpSumPeriod,
  isValidIsoDate,
  mapLumpSumsToPeriods,
  mtgParseDate,
  paymentDate,
  periodicRate,
  regularPayment,
  mtgRound2,
  sameActiveLumpSums,
  mtgSanitizeInputs,
  ScheduleParams,
  ScheduleSummary,
  simulateScheduleSummary
} from './mortgage.js';
import { MTG_FREQUENCIES, MTG_REGIONS } from './regions.js';
import { mtgFormatDuration, mtgFormatMoney, mtgFormatMonthYear, mtgIsoDate } from './format.js';

type BaseParams = Omit<ScheduleParams, 'frequency'>;
type AnySchedule = ScheduleResult | ScheduleSummary;

const activeOffset = (a: Analysis): number => (MTG_REGIONS[a.inputs.country].supportsOffset ? a.inputs.offsetBalance : 0);

const baseParams = (a: Analysis): BaseParams => ({
  principal: a.loanAmount,
  annualRate: a.inputs.annualRate,
  compounding: MTG_REGIONS[a.inputs.country].compounding,
  years: a.inputs.amortizationYears,
  startDate: a.inputs.startDate,
  offsetBalance: activeOffset(a)
});

/** Length of a schedule, in months. */
export const scheduleMonths = (s: AnySchedule): number => (s.numPayments * 12) / s.periodsPerYear;

/** Sum of all prepayments (extra + lump sums + payment increases) in a schedule. */
export const totalPrepaid = (s: AnySchedule): number =>
  'totalExtra' in s ? s.totalExtra : mtgRound2(s.rows.reduce((t, r) => t + r.extra, 0));

const hasLoan = (a: Analysis) => a.loanAmount > 0 && a.plan.numPayments > 0;

/** Rounds a raw step up to a "nice" value: 10, 25, 50, 100, 250, 500, 1000… */
export const niceStep = (raw: number): number => {
  if (!Number.isFinite(raw) || raw <= 0) return 10;
  const mag = Math.pow(10, Math.floor(Math.log10(raw)));
  const n = raw / mag;
  const nice = n <= 1 ? 1 : n <= 2.5 ? 2.5 : n <= 5 ? 5 : 10;
  return Math.max(10, nice * mag);
};

// ---------------------------------------------------------------------------
// 1. Extra-payment sensitivity sweep
// ---------------------------------------------------------------------------

export interface SweepPoint {
  extraMonthly: number;
  interestSaved: number;
  monthsSaved: number;
  totalInterest: number;
  totalPrepaid: number;
  numPayments: number;
  overCap: boolean;
  payoffDate: Date | null;
}

export interface ExtraSweep {
  points: SweepPoint[];
  /** The user's current setting (identical to `analysis.plan`). */
  current: SweepPoint;
  /** Same plan with `nudge` more per month — powers the "add a little more" caption. */
  next: SweepPoint;
  nudge: number;
  step: number;
  maxExtra: number;
  /** Highest extra/month that stays within the region's typical penalty-free cap, if any. */
  capExtraMonthly: number | null;
  /** Interest saved per $1 of extra/month prepaid (current vs $0 extra). */
  perDollar: number | null;
}

const toPoint = (
  a: Analysis,
  extraMonthly: number,
  s: AnySchedule,
  activeLumps: readonly LumpSumEntry[],
  isCurrent: boolean
): SweepPoint => {
  const regionCap = MTG_REGIONS[a.inputs.country].prepaymentCap;
  let overCap = false;
  if (regionCap !== undefined) {
    const annualLumpActive = annualLumpSumApplies(
      a.inputs.annualLumpSum,
      a.inputs.lumpSumTiming,
      s.numPayments,
      a.plan.periodsPerYear
    );
    const peakLump =
      activeLumps.length > 0
        ? evaluateScheduledLumpSums(
            a.inputs.startDate,
            activeLumps,
            a.inputs.frequency,
            a.inputs.amortizationYears,
            s.numPayments,
            isCurrent ? a.plan.rows : undefined,
            isCurrent ? a.plan.basePayment : undefined,
            isCurrent
              ? {
                  extraMonthly: a.inputs.extraMonthly,
                  extraMonthlyTiming: a.inputs.extraMonthlyTiming,
                  annualLumpSum: a.inputs.annualLumpSum,
                  lumpSumTiming: a.inputs.lumpSumTiming,
                  paymentIncrease: a.paymentIncrease
                }
              : undefined
          ).peakYearAmount
        : 0;
    overCap =
      cappedPrepaymentPerYear(
        a.inputs.country,
        extraMonthly,
        annualLumpActive ? a.inputs.annualLumpSum : 0,
        a.paymentIncrease,
        a.plan.periodsPerYear
      ) +
        peakLump >
      a.loanAmount * regionCap + 0.5;
  }
  return {
    extraMonthly,
    interestSaved: mtgRound2(Math.max(0, a.baseline.totalInterest - s.totalInterest)),
    monthsSaved: Math.max(0, Math.round(a.baseline.numPayments - scheduleMonths(s))),
    totalInterest: s.totalInterest,
    totalPrepaid: totalPrepaid(s),
    numPayments: s.numPayments,
    overCap,
    payoffDate: s.payoffDate
  };
};

/**
 * Varies only the extra monthly amount while keeping the rest of the user's strategy
 * (frequency, lump sum, payment increase) fixed.
 */
export const extraPaymentSweep = (a: Analysis, steps = 20, nudge = 100): ExtraSweep | null => {
  if (!hasLoan(a)) return null;
  const safeSteps = Number.isFinite(steps) ? Math.max(1, Math.round(steps)) : 20;
  const safeNudge = Number.isFinite(nudge) && nudge > 0 ? nudge : 100;
  const cur = Math.max(0, a.inputs.extraMonthly);
  const step = niceStep(Math.max(500, cur * 2, a.monthlyEquivalent * 0.5) / safeSteps);
  const maxExtra = step * safeSteps;
  const base = baseParams(a);
  const activeLumps = collectOneTimeLumpSums(a.inputs);
  const current = toPoint(a, cur, a.plan, activeLumps, true);

  const run = (extra: number) =>
    Math.abs(extra - cur) < 1e-9
      ? current
      : toPoint(
          a,
          extra,
          simulateScheduleSummary({
            ...base,
            frequency: a.inputs.frequency,
            extraMonthly: extra,
            extraMonthlyTiming: a.inputs.extraMonthlyTiming,
            annualLumpSum: a.inputs.annualLumpSum,
            lumpSumTiming: a.inputs.lumpSumTiming,
            oneTimeLumpSum: a.inputs.oneTimeLumpSum,
            oneTimeLumpSumDate: a.inputs.oneTimeLumpSumDate,
            additionalLumpSums: a.inputs.additionalLumpSums,
            paymentIncrease: a.paymentIncrease
          }),
          activeLumps,
          false
        );

  const points: SweepPoint[] = [];
  for (let i = 0; i <= safeSteps; i++) points.push(run(i * step));

  const next = run(cur + safeNudge);

  const region = MTG_REGIONS[a.inputs.country];
  const perYear = a.plan.periodsPerYear;
  const zero = points[0]!;
  // Evaluate cap boundary using each sweep point's actual payoff so late lump sums that never apply
  // or drop off at higher extras don't falsely mark below-cap points as over the limit.
  let capExtraMonthly: number | null = null;
  if (region.prepaymentCap !== undefined) {
    const capDollars = a.loanAmount * region.prepaymentCap;
    const refPt = points.find((pt) => pt.overCap) ?? points[points.length - 1] ?? zero;
    const annualLumpActive = annualLumpSumApplies(
      a.inputs.annualLumpSum,
      a.inputs.lumpSumTiming,
      refPt.numPayments,
      perYear
    );
    const recurringOther = cappedPrepaymentPerYear(
      a.inputs.country,
      0,
      annualLumpActive ? a.inputs.annualLumpSum : 0,
      a.paymentIncrease,
      perYear
    );
    if (activeLumps.length === 0) {
      capExtraMonthly = Math.max(0, (capDollars - recurringOther) / 12);
    } else if (points.some((pt) => pt.overCap)) {
      const scheduledLumps = evaluateScheduledLumpSums(
        a.inputs.startDate,
        activeLumps,
        a.inputs.frequency,
        a.inputs.amortizationYears,
        refPt.numPayments,
        Math.abs(refPt.extraMonthly - cur) < 1e-9 ? a.plan.rows : undefined,
        Math.abs(refPt.extraMonthly - cur) < 1e-9 ? a.plan.basePayment : undefined
      );
      capExtraMonthly = Math.max(0, (capDollars - recurringOther - scheduledLumps.peakYearAmount) / 12);
    } else {
      capExtraMonthly = Math.max(0, (capDollars - recurringOther) / 12);
    }
  }
  const extraInterestSaved = mtgRound2(Math.max(0, current.interestSaved - zero.interestSaved));
  let extraMonthlyPaid = 0;
  if (cur > 0) {
    const extraPerPeriod = (cur * 12) / perYear;
    const lump = Math.max(0, a.inputs.annualLumpSum);
    const inc = Math.max(0, a.paymentIncrease);
    const lumpByPeriod = mapLumpSumsToPeriods(
      mtgParseDate(a.inputs.startDate),
      collectOneTimeLumpSums(a.inputs),
      a.inputs.frequency,
      Math.max(1, Math.round(a.inputs.amortizationYears * perYear))
    );
    for (const r of a.plan.rows) {
      if (r.extra <= 0) continue;
      const plannedOther =
        inc +
        (isLumpSumPeriod(r.n, perYear, a.inputs.lumpSumTiming) ? lump : 0) +
        (lumpByPeriod ? (lumpByPeriod.get(r.n) ?? 0) : 0);
      const plannedTotal = extraPerPeriod + plannedOther;
      if (plannedOther <= 0) {
        extraMonthlyPaid += r.extra;
      } else if (a.inputs.extraMonthlyTiming === 'start') {
        extraMonthlyPaid += Math.min(r.extra, mtgRound2(extraPerPeriod));
      } else if (r.extra >= mtgRound2(plannedTotal) - 0.01) {
        extraMonthlyPaid += extraPerPeriod;
      } else if (plannedTotal > 0) {
        extraMonthlyPaid += r.extra * (extraPerPeriod / plannedTotal);
      }
    }
    extraMonthlyPaid = mtgRound2(extraMonthlyPaid);
  }
  const perDollar = cur > 0 && extraMonthlyPaid > 0 ? extraInterestSaved / extraMonthlyPaid : null;

  return { points, current, next, nudge: safeNudge, step, maxExtra, capExtraMonthly, perDollar };
};

// ---------------------------------------------------------------------------
// 2. Strategy leaderboard
// ---------------------------------------------------------------------------

export interface Strategy {
  id: string;
  label: string;
  /** Short badge summary (e.g. for the user's current strategy pill on the chart). */
  badge?: string;
  /** Short description of what the user commits to. */
  detail: string;
  interestSaved: number;
  monthsSaved: number;
  /** Extra cash committed per year versus regular monthly payments. */
  extraPerYear: number;
  /** Scheduled one-time lump sum total when non-recurring lump sums are part of this strategy. */
  oneTimeExtra?: number;
  payoffDate: Date | null;
  /** Interest saved per $1 of extra cash committed over the life of the plan. */
  perDollar: number;
  /** Form changes that adopt this strategy (null when this strategy is already active). */
  patch: Partial<MortgageInputs> | null;
  isCurrent: boolean;
  /** True when the user has clicked/applied this preset strategy while comparing against their entry strategy. */
  isApplied?: boolean;
  /** True when this strategy's annual prepayments exceed the region's typical penalty-free cap. */
  exceedsCap: boolean;
}

/** The repayment strategy fields of MortgageInputs (what the user configured before exploring Strategy Comparison). */
export type StrategyInputs = Pick<
  MortgageInputs,
  'frequency' | 'extraMonthly' | 'annualLumpSum' | 'paymentIncreaseEnabled' | 'customPayment'
> & {
  extraMonthlyTiming?: ExtraMonthlyTiming;
  lumpSumTiming?: LumpSumTiming;
  oneTimeLumpSum?: number;
  oneTimeLumpSumDate?: string;
  additionalLumpSums?: LumpSumEntry[];
};

export const extractStrategyInputs = (inputs: MortgageInputs): StrategyInputs => {
  const additional = (inputs.additionalLumpSums ?? []).map((e) => ({ amount: e.amount, date: e.date }));
  const hasAdditional = additional.some((e) => e.amount > 0);
  return {
    frequency: inputs.frequency,
    extraMonthly: inputs.extraMonthly,
    extraMonthlyTiming: inputs.extraMonthlyTiming,
    annualLumpSum: inputs.annualLumpSum,
    lumpSumTiming: inputs.lumpSumTiming,
    ...(inputs.oneTimeLumpSum > 0
      ? { oneTimeLumpSum: inputs.oneTimeLumpSum, oneTimeLumpSumDate: inputs.oneTimeLumpSumDate }
      : {}),
    ...(hasAdditional ? { additionalLumpSums: additional.filter((e) => e.amount > 0) } : {}),
    paymentIncreaseEnabled: Boolean(inputs.paymentIncreaseEnabled),
    customPayment: inputs.customPayment ?? 0
  };
};

const MTG_RESET_STRATEGY: Partial<MortgageInputs> = {
  frequency: 'monthly',
  extraMonthly: 0,
  annualLumpSum: 0,
  oneTimeLumpSum: 0,
  oneTimeLumpSumDate: '',
  additionalLumpSums: [],
  paymentIncreaseEnabled: false,
  customPayment: 0
};

const describeStrategy = (
  a: Analysis,
  entry: StrategyInputs,
  schedule: AnySchedule,
  basePayment: number,
  paymentIncrease: number
): { badge: string; detail: string } => {
  const money = (x: number) => mtgFormatMoney(x, a.inputs.country);
  const parts: string[] = [];

  if (entry.frequency === 'accelerated-bi-weekly') {
    parts.push(
      entry.extraMonthly > 0 || entry.annualLumpSum > 0 || paymentIncrease > 0
        ? 'Accel. bi-weekly'
        : 'Accelerated bi-weekly'
    );
  } else if (entry.frequency === 'accelerated-weekly') {
    parts.push(
      entry.extraMonthly > 0 || entry.annualLumpSum > 0 || paymentIncrease > 0
        ? 'Accel. weekly'
        : 'Accelerated weekly'
    );
  } else if (entry.frequency !== 'monthly') {
    parts.push(MTG_FREQUENCIES[entry.frequency].label);
  }

  if (paymentIncrease > 0 && basePayment > 0) {
    const pct = Math.round((paymentIncrease / basePayment) * 100);
    if (Math.abs(pct - 100) <= 1) parts.push('Double-up');
    else if (pct > 0) parts.push(`+${pct}% payment`);
    else parts.push(`+${money(paymentIncrease)}/pmt`);
  }

  if (entry.extraMonthly > 0) {
    const startSuffix = entry.extraMonthlyTiming === 'start' ? ' (start)' : '';
    parts.push(
      entry.frequency === 'monthly' && entry.annualLumpSum <= 0 && paymentIncrease <= 0
        ? `+${money(entry.extraMonthly)}/mo extra${startSuffix}`
        : `+${money(entry.extraMonthly)}/mo${startSuffix}`
    );
  }

  const annualLumpActive = annualLumpSumApplies(
    entry.annualLumpSum,
    entry.lumpSumTiming ?? 'end',
    schedule.numPayments,
    schedule.periodsPerYear
  );
  if (annualLumpActive) {
    const startSuffix = entry.lumpSumTiming === 'start' ? ' (start)' : '';
    parts.push(
      entry.frequency === 'monthly' && entry.extraMonthly <= 0 && paymentIncrease <= 0
        ? `+${money(entry.annualLumpSum)}/yr lump sum${startSuffix}`
        : `+${money(entry.annualLumpSum)}/yr${startSuffix}`
    );
  }

  const schedRows = 'rows' in schedule ? schedule.rows : undefined;
  const entryLumps = evaluateScheduledLumpSums(
    a.inputs.startDate,
    collectOneTimeLumpSums(entry),
    entry.frequency,
    a.inputs.amortizationYears,
    schedule.numPayments,
    schedRows,
    schedule.basePayment,
    schedRows
      ? {
          extraMonthly: entry.extraMonthly,
          extraMonthlyTiming: entry.extraMonthlyTiming ?? 'end',
          annualLumpSum: entry.annualLumpSum,
          lumpSumTiming: entry.lumpSumTiming ?? 'end',
          paymentIncrease
        }
      : undefined
  ).applied;
  if (entryLumps.length === 1) {
    parts.push(`+${money(entryLumps[0]!.amount)} one-time`);
  } else if (entryLumps.length > 1) {
    const totalLump = mtgRound2(entryLumps.reduce((s, e) => s + e.amount, 0));
    parts.push(`+${money(totalLump)} lump sums`);
  }

  if (MTG_REGIONS[a.inputs.country].supportsOffset && a.inputs.offsetBalance > 0) {
    parts.push(`${money(a.inputs.offsetBalance)} offset`);
  }

  if (parts.length === 0) {
    return {
      badge: 'Monthly · no extras',
      detail: `${money(schedule.regularPayment)}/mo · baseline (no extra payments)`
    };
  }

  const badge = parts.map((p, i) => (i > 0 ? p.replace(/^\+/, '') : p)).join(' + ');
  const freqNoun = MTG_FREQUENCIES[entry.frequency].noun;
  return {
    badge,
    detail: `${badge} · ${money(schedule.regularPayment)} ${freqNoun}`
  };
};

/**
 * Compares common prepayment strategies (each one on its own) plus the user's current strategy
 * (conceptually what the user went in with before playing around with Strategy Comparison).
 */
export const mtgStrategyLeaderboard = (a: Analysis, entryInputs?: StrategyInputs): Strategy[] => {
  if (!hasLoan(a)) return [];
  const base = baseParams(a);
  const monthlyBase = a.baseline.regularPayment;
  const region = MTG_REGIONS[a.inputs.country];
  const capLimit = region.prepaymentCap ? a.loanAmount * region.prepaymentCap : null;
  const money = (x: number) => mtgFormatMoney(x, a.inputs.country);

  const entry = entryInputs
    ? extractStrategyInputs(
        mtgSanitizeInputs({
          ...a.inputs,
          oneTimeLumpSum: 0,
          oneTimeLumpSumDate: '',
          additionalLumpSums: [],
          ...entryInputs
        })
      )
    : extractStrategyInputs(a.inputs);
  const entryBasePayment = regularPayment({
    ...base,
    frequency: entry.frequency
  });
  const entryMaxPayment = mtgRound2(entryBasePayment * 2);
  let entryPaymentIncrease = 0;
  if (
    entry.paymentIncreaseEnabled &&
    a.loanAmount > 0 &&
    entry.customPayment &&
    entry.customPayment > entryBasePayment
  ) {
    const clampedCustom = mtgRound2(mtgClamp(entry.customPayment, entryBasePayment, entryMaxPayment));
    entryPaymentIncrease = mtgRound2(clampedCustom - entryBasePayment);
  }

  const entryOneTime = entry.oneTimeLumpSum ?? 0;
  const entryOneTimeDate = entry.oneTimeLumpSumDate ?? '';
  const entryAdditionalLumps = entry.additionalLumpSums ?? [];
  const isEntrySameAsActive =
    entry.frequency === a.inputs.frequency &&
    Math.abs(entry.extraMonthly - a.inputs.extraMonthly) < 0.05 &&
    ((entry.extraMonthly <= 0 && a.inputs.extraMonthly <= 0) || entry.extraMonthlyTiming === a.inputs.extraMonthlyTiming) &&
    Math.abs(entry.annualLumpSum - a.inputs.annualLumpSum) < 0.5 &&
    ((entry.annualLumpSum <= 0 && a.inputs.annualLumpSum <= 0) || entry.lumpSumTiming === a.inputs.lumpSumTiming) &&
    sameActiveLumpSums(entry, a.inputs) &&
    Math.abs(entryPaymentIncrease - a.paymentIncrease) < 0.05;

  const matchesActive = (patch: Partial<MortgageInputs> | null): boolean => {
    if (!patch || isEntrySameAsActive) return false;
    const freq = patch.frequency ?? 'monthly';
    const extra = patch.extraMonthly ?? 0;
    const extraTiming = patch.extraMonthlyTiming ?? a.inputs.extraMonthlyTiming;
    const lumpVal = patch.annualLumpSum ?? 0;
    const lumpTiming = patch.lumpSumTiming ?? a.inputs.lumpSumTiming;
    const incVal = patch.paymentIncreaseEnabled && patch.customPayment ? mtgRound2(patch.customPayment - monthlyBase) : 0;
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

  // When an AU offset account is active, isolate incremental prepayment ROI from offset-driven savings.
  const hasOffset = activeOffset(a) > 0;
  const offsetBaselineInterest = hasOffset
    ? simulateScheduleSummary({ ...base, frequency: 'monthly' }).totalInterest
    : a.baseline.totalInterest;

  const build = (
    id: string,
    label: string,
    detail: string,
    s: AnySchedule,
    extraPerYear: number,
    cappedYearly: number,
    patch: Partial<MortgageInputs> | null,
    isCurrent = false,
    badge?: string,
    oneTimeExtra = 0
  ): Strategy => {
    const months = scheduleMonths(s);
    const schedExtraPerYear = Math.max(0, (s.basePayment ?? s.regularPayment) * s.periodsPerYear - monthlyBase * 12);
    const schedThreshold = Math.max(0.5, Math.min(10, monthlyBase * 0.5));
    const schedCommitted = schedExtraPerYear >= schedThreshold ? schedExtraPerYear * (months / 12) : 0;
    const committed = mtgRound2(totalPrepaid(s) + schedCommitted);
    const interestSaved = mtgRound2(Math.max(0, a.baseline.totalInterest - s.totalInterest));
    const incrementalInterestSaved = mtgRound2(Math.max(0, offsetBaselineInterest - s.totalInterest));
    return {
      id,
      label,
      badge,
      detail,
      interestSaved,
      monthsSaved: Math.max(0, Math.round(a.baseline.numPayments - months)),
      extraPerYear: mtgRound2(Math.max(0, extraPerYear)),
      ...(oneTimeExtra > 0 ? { oneTimeExtra: mtgRound2(oneTimeExtra) } : {}),
      payoffDate: s.payoffDate,
      // Undefined (0) when the strategy costs no extra cash, e.g. baseline monthly, regular bi-weekly, or offset-only.
      perDollar: committed >= 1 ? incrementalInterestSaved / committed : 0,
      patch,
      isCurrent,
      isApplied: !isCurrent && matchesActive(patch),
      exceedsCap: capLimit !== null && cappedYearly > capLimit + 0.5
    };
  };

  const list: Strategy[] = [];

  // Accelerated bi-weekly: half the monthly payment every 2 weeks (≈ 13 monthly payments/yr).
  const accel = simulateScheduleSummary({ ...base, frequency: 'accelerated-bi-weekly' });
  list.push(
    build(
      'accel-biweekly',
      'Accelerated bi-weekly',
      `${money(accel.regularPayment)} every 2 weeks`,
      accel,
      accel.regularPayment * 26 - monthlyBase * 12,
      0,
      { ...MTG_RESET_STRATEGY, frequency: 'accelerated-bi-weekly' }
    )
  );

  // Payment increase privilege (+10%, +25%, double-up).
  const increases: Array<[string, string, number]> = [
    ['inc-10', '+10% payment', 0.1],
    ['inc-25', '+25% payment', 0.25],
    ['inc-100', 'Double-up payment', 1]
  ];
  for (const [id, label, pct] of increases) {
    const inc = mtgRound2(monthlyBase * pct);
    const s = simulateScheduleSummary({ ...base, frequency: 'monthly', paymentIncrease: inc });
    const capped = cappedPrepaymentPerYear(a.inputs.country, 0, 0, inc, 12);
    list.push(
      build(id, label, `${money(monthlyBase + inc)}/mo (+${money(inc)})`, s, inc * 12, capped, {
        ...MTG_RESET_STRATEGY,
        paymentIncreaseEnabled: true,
        customPayment: mtgRound2(monthlyBase + inc)
      })
    );
  }

  // Flat extra per month, respecting the user's extra monthly timing preference.
  const extraTiming = a.inputs.extraMonthlyTiming;
  for (const extra of [100, 250]) {
    const s = simulateScheduleSummary({
      ...base,
      frequency: 'monthly',
      extraMonthly: extra,
      extraMonthlyTiming: extraTiming
    });
    const capped = cappedPrepaymentPerYear(a.inputs.country, extra, 0, 0, 12);
    list.push(
      build(
        `extra-${extra}`,
        `+${money(extra)}/mo extra`,
        `${money(extra)} extra each month (${extraTiming === 'start' ? 'beginning of month' : 'end of month'})`,
        s,
        extra * 12,
        capped,
        {
          ...MTG_RESET_STRATEGY,
          extraMonthly: extra,
          extraMonthlyTiming: extraTiming
        }
      )
    );
  }

  // Yearly lump sum (~2% of the loan, rounded to 500, capped at loanAmount for tiny loans).
  const lump = Math.min(a.loanAmount, Math.max(1000, Math.round((a.loanAmount * 0.02) / 500) * 500));
  const lumpTiming = a.inputs.lumpSumTiming;
  const lumpSched = simulateScheduleSummary({
    ...base,
    frequency: 'monthly',
    annualLumpSum: lump,
    lumpSumTiming: lumpTiming
  });
  const lumpApplies = annualLumpSumApplies(lump, lumpTiming, lumpSched.numPayments, 12);
  const effectiveLump = lumpApplies ? lump : 0;
  const lumpCapped = cappedPrepaymentPerYear(a.inputs.country, 0, effectiveLump, 0, 12);
  list.push(
    build(
      'lump',
      `${money(lump)} yearly lump sum`,
      `${money(lump)} once a year (${lumpTiming === 'start' ? 'beginning of year' : 'end of year'})`,
      lumpSched,
      effectiveLump,
      lumpCapped,
      {
        ...MTG_RESET_STRATEGY,
        annualLumpSum: lump,
        lumpSumTiming: lumpTiming
      }
    )
  );

  // Always include the user's current strategy (what they went in with before playing around with Strategy Comparison).
  const entrySchedule = isEntrySameAsActive
    ? a.plan
    : simulateScheduleSummary({
        ...base,
        frequency: entry.frequency,
        extraMonthly: entry.extraMonthly,
        extraMonthlyTiming: entry.extraMonthlyTiming,
        annualLumpSum: entry.annualLumpSum,
        lumpSumTiming: entry.lumpSumTiming,
        oneTimeLumpSum: entryOneTime,
        oneTimeLumpSumDate: entryOneTimeDate,
        additionalLumpSums: entryAdditionalLumps,
        paymentIncrease: entryPaymentIncrease
      });
  const perYear = entrySchedule.periodsPerYear;
  const entryAnnualApplies = annualLumpSumApplies(
    entry.annualLumpSum,
    entry.lumpSumTiming ?? 'end',
    entrySchedule.numPayments,
    perYear
  );
  const effectiveEntryAnnualLump = entryAnnualApplies ? entry.annualLumpSum : 0;
  const extraPerYear =
    entrySchedule.regularPayment * perYear + entry.extraMonthly * 12 + effectiveEntryAnnualLump - monthlyBase * 12;
  const entryLumpEval = evaluateScheduledLumpSums(
    a.inputs.startDate,
    collectOneTimeLumpSums(entry),
    entry.frequency,
    a.inputs.amortizationYears,
    entrySchedule.numPayments,
    isEntrySameAsActive ? a.plan.rows : undefined,
    isEntrySameAsActive ? a.plan.basePayment : undefined,
    isEntrySameAsActive
      ? {
          extraMonthly: entry.extraMonthly,
          extraMonthlyTiming: entry.extraMonthlyTiming ?? 'end',
          annualLumpSum: entry.annualLumpSum,
          lumpSumTiming: entry.lumpSumTiming ?? 'end',
          paymentIncrease: entryPaymentIncrease
        }
      : undefined
  );
  const currentCapped =
    cappedPrepaymentPerYear(
      a.inputs.country,
      entry.extraMonthly,
      effectiveEntryAnnualLump,
      entryPaymentIncrease,
      perYear
    ) + entryLumpEval.peakYearAmount;
  const { badge, detail } = describeStrategy(a, entry, entrySchedule, entryBasePayment, entryPaymentIncrease);
  const includeOneTimeInPatch =
    collectOneTimeLumpSums(entry).length > 0 ||
    collectOneTimeLumpSums(a.inputs).length > 0 ||
    a.inputs.additionalLumpSums.length > 0;
  const currentPatch: Partial<MortgageInputs> | null = isEntrySameAsActive
    ? null
    : {
        frequency: entry.frequency,
        extraMonthly: entry.extraMonthly,
        extraMonthlyTiming: entry.extraMonthlyTiming,
        annualLumpSum: entry.annualLumpSum,
        lumpSumTiming: entry.lumpSumTiming,
        ...(includeOneTimeInPatch
          ? {
              oneTimeLumpSum: entryOneTime,
              oneTimeLumpSumDate: entryOneTimeDate,
              additionalLumpSums: entryAdditionalLumps.map((e) => ({ ...e }))
            }
          : {}),
        paymentIncreaseEnabled: Boolean(entry.paymentIncreaseEnabled),
        customPayment: entry.customPayment ?? 0
      };

  const entryOneTimeTotal = entryLumpEval.applied.reduce((sum, item) => sum + item.amount, 0);
  list.push(
    build(
      'current',
      'Your current strategy',
      detail,
      entrySchedule,
      extraPerYear,
      currentCapped,
      currentPatch,
      true,
      badge,
      entryOneTimeTotal
    )
  );

  return list.sort(
    (x, y) =>
      y.interestSaved - x.interestSaved ||
      y.monthsSaved - x.monthsSaved ||
      (y.isCurrent ? 1 : 0) - (x.isCurrent ? 1 : 0)
  );
};

// ---------------------------------------------------------------------------
// 3. Cumulative interest ("Money Kept")
// ---------------------------------------------------------------------------

export interface CumulativeSeries {
  /** Elapsed years at each point (starts at 0). */
  years: number[];
  /** Cumulative interest paid at each point. */
  interest: number[];
}

const mtgCumulativeInterestCache = new WeakMap<ScheduleResult, CumulativeSeries>();

export const cumulativeInterest = (s: ScheduleResult): CumulativeSeries => {
  const cached = mtgCumulativeInterestCache.get(s);
  if (cached) return cached;
  const years = [0];
  const interest = [0];
  let sum = 0;
  for (const r of s.rows) {
    sum += r.interest;
    years.push(r.n / s.periodsPerYear);
    interest.push(mtgRound2(sum));
  }
  const res = { years, interest };
  mtgCumulativeInterestCache.set(s, res);
  return res;
};

/** Cumulative interest at a given elapsed time (step-wise; flat after payoff). */
export const cumulativeAt = (series: CumulativeSeries, years: number): number => {
  let lo = 0;
  let hi = series.years.length - 1;
  if (years >= series.years[hi]!) return series.interest[hi]!;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (series.years[mid]! <= years) lo = mid;
    else hi = mid - 1;
  }
  return series.interest[lo]!;
};

// ---------------------------------------------------------------------------
// 4. Interest vs principal tipping point
// ---------------------------------------------------------------------------

export interface YearSplit {
  /** Mid-point of the loan year, in elapsed years (0.5, 1.5, …). */
  x: number;
  /** Average interest per month in this loan year. */
  interest: number;
  /** Average principal (incl. prepayments) per month in this loan year. */
  principal: number;
}

export interface TippingPoint {
  series: YearSplit[];
  /** Elapsed years when principal first matches interest (null = never). */
  crossYears: number | null;
  /** Exact interpolated crossing X on the plotted annual-average polylines (for chart marker alignment). */
  visualCrossYears: number | null;
  crossDate: Date | null;
  /** 1-based loan year when annual principal+extra first matches interest. */
  crossYear: number | null;
  /** 1-based payment row number (n) of the tipping point payment. */
  crossRowIndex: number | null;
}

const mtgTippingPointCache = new WeakMap<ScheduleResult, Map<string, TippingPoint>>();

export const tippingPoint = (s: ScheduleResult, startDate: string): TippingPoint => {
  let byDate = mtgTippingPointCache.get(s);
  if (byDate) {
    const cached = byDate.get(startDate);
    if (cached) return cached;
  } else {
    byDate = new Map<string, TippingPoint>();
    mtgTippingPointCache.set(s, byDate);
  }

  const series: YearSplit[] = [];
  const perYear = s.periodsPerYear;
  let bucket = { interest: 0, principal: 0, count: 0 };
  s.rows.forEach((r, i) => {
    bucket.interest += r.interest;
    bucket.principal += r.principal + r.extra;
    bucket.count++;
    const endOfYear = r.n % perYear === 0 || i === s.rows.length - 1;
    if (endOfYear) {
      const yrFrac = bucket.count / perYear;
      const months = yrFrac * 12;
      const y = Math.ceil(r.n / perYear);
      // Full years plot at y - 0.5; partial final years plot at the midpoint of the actual partial year
      series.push({ x: y - 1 + yrFrac * 0.5, interest: bucket.interest / months, principal: bucket.principal / months });
      bucket = { interest: 0, principal: 0, count: 0 };
    }
  });

  let crossYears: number | null = null;
  let visualCrossYears: number | null = null;
  let crossYear: number | null = null;
  let crossRowIndex: number | null = null;
  let crossDate: Date | null = null;

  // Find the earliest year from which principal+extra >= interest is sustained through payoff
  // (prevents a transient single-year one-time lump sum spike from claiming a permanent crossover).
  let sustainedIdx = -1;
  for (let k = series.length - 1; k >= 0; k--) {
    const pt = series[k]!;
    if (pt.principal - pt.interest >= 0) {
      sustainedIdx = k;
    } else {
      break;
    }
  }

  if (sustainedIdx >= 0) {
    const i = sustainedIdx;
    const firstRowOfCurYear = s.rows[i * perYear];
    const sustainedFromPrevYear =
      i > 0 &&
      Boolean(
        firstRowOfCurYear && firstRowOfCurYear.principal + firstRowOfCurYear.extra >= firstRowOfCurYear.interest
      );
    let startRowOfTipYear = i * perYear + 1;
    if (sustainedFromPrevYear) {
      const prevYearStart = (i - 1) * perYear + 1;
      const prevYearEnd = i * perYear;
      for (let rIdx = prevYearEnd - 1; rIdx >= prevYearStart - 1; rIdx--) {
        const r = s.rows[rIdx];
        if (r && r.principal + r.extra >= r.interest) {
          startRowOfTipYear = r.n;
        } else {
          break;
        }
      }
    }
    const tipRow =
      s.rows.find((r) => r.n >= startRowOfTipYear && r.principal + r.extra >= r.interest) ||
      s.rows.find((r) => r.principal + r.extra >= r.interest) ||
      s.rows[Math.min(s.rows.length - 1, (i + 1) * perYear - 1)];
    crossRowIndex = tipRow ? tipRow.n : Math.min(s.rows.length, (i + 1) * perYear);
    crossYear = Math.ceil(crossRowIndex / perYear);
    crossDate = tipRow
      ? tipRow.date
      : paymentDate(mtgParseDate(startDate), Math.max(1, Math.round((i + 0.5) * 12)), 'monthly');
    crossYears = crossRowIndex <= 1 ? 0 : (crossRowIndex - 1) / perYear;
    if (sustainedIdx === 0) {
      visualCrossYears = 0;
    } else {
      const prevPt = series[sustainedIdx - 1]!;
      const curPt = series[sustainedIdx]!;
      const d0 = prevPt.principal - prevPt.interest;
      const d1 = curPt.principal - curPt.interest;
      const denom = d1 - d0;
      const t = denom > 1e-9 ? Math.max(0, Math.min(1, -d0 / denom)) : 1;
      visualCrossYears = prevPt.x + t * (curPt.x - prevPt.x);
    }
  }

  const res = { series, crossYears, visualCrossYears, crossDate, crossYear, crossRowIndex };
  byDate.set(startDate, res);
  return res;
};

// ---------------------------------------------------------------------------
// 5. Cost of waiting
// ---------------------------------------------------------------------------

export interface MtgDelayPoint {
  delayYears: number;
  interestSaved: number;
  monthsSaved: number;
  /** Savings given up compared with starting now. */
  lostSavings: number;
}

/** The prepayment levers a delayed strategy switches on. */
export interface PrepayStrategy {
  frequency: MortgageInputs['frequency'];
  extraMonthly: number;
  extraMonthlyTiming?: ExtraMonthlyTiming;
  annualLumpSum: number;
  lumpSumTiming?: LumpSumTiming;
  oneTimeLumpSum?: number;
  oneTimeLumpSumDate?: string;
  additionalLumpSums?: LumpSumEntry[];
  offsetBalance?: number;
  paymentIncrease: number;
}

export const currentStrategy = (a: Analysis): PrepayStrategy => ({
  frequency: a.inputs.frequency,
  extraMonthly: a.inputs.extraMonthly,
  extraMonthlyTiming: a.inputs.extraMonthlyTiming,
  annualLumpSum: a.inputs.annualLumpSum,
  lumpSumTiming: a.inputs.lumpSumTiming,
  oneTimeLumpSum: a.inputs.oneTimeLumpSum,
  oneTimeLumpSumDate: a.inputs.oneTimeLumpSumDate,
  additionalLumpSums: a.inputs.additionalLumpSums,
  offsetBalance: activeOffset(a),
  paymentIncrease: a.paymentIncrease
});

/**
 * Pays the baseline (monthly, no extras) for `delay` years, then switches to the strategy
 * (the user's plan by default) on the remaining balance and remaining amortization.
 */
export const mtgCostOfWaiting = (
  a: Analysis,
  delays: number[] = [0, 1, 2, 3, 5],
  strategy: PrepayStrategy | null = null
): MtgDelayPoint[] => {
  const useCurrent = strategy === null;
  if (!hasLoan(a) || (useCurrent && !a.hasStrategy)) return [];
  const strat = strategy ?? currentStrategy(a);
  // Explicit custom strategies must not inherit an active AU offset balance unless they specify one.
  const base = useCurrent ? baseParams(a) : { ...baseParams(a), offsetBalance: 0 };
  const start = mtgParseDate(a.inputs.startDate);
  const baseCumInterest = cumulativeInterest(a.baseline).interest;
  const out: MtgDelayPoint[] = [];

  for (const d of delays) {
    if (!Number.isFinite(d)) continue;
    let totalInterest: number;
    let months: number;
    const periods = d > 0 ? Math.round(d * 12) : 0;
    if (periods <= 0) {
      const s = useCurrent ? a.plan : simulateScheduleSummary({ ...base, ...strat });
      totalInterest = s.totalInterest;
      months = scheduleMonths(s);
    } else {
      if (periods >= a.baseline.numPayments || d >= a.inputs.amortizationYears) continue;
      const balance = a.baseline.rows[periods - 1]!.balance;
      const interest1 = baseCumInterest[periods]!;
      const phase2Start = mtgIsoDate(paymentDate(start, periods + 1, 'monthly'));
      const shiftLumpDate = (dateStr: string | undefined): string => {
        if (dateStr && isValidIsoDate(dateStr)) {
          const orig = mtgParseDate(dateStr);
          const anchor = orig.getTime() < start.getTime() ? start : orig;
          return mtgIsoDate(mtgAddMonthsClamped(anchor, periods));
        }
        return phase2Start;
      };
      // Shift all scheduled lump sums forward by the delay rather than pulling future dates earlier.
      const delayedOneTimeDate = strat.oneTimeLumpSum ? shiftLumpDate(strat.oneTimeLumpSumDate) : undefined;
      const delayedAdditionalLumps = strat.additionalLumpSums?.length
        ? strat.additionalLumpSums.map((e) => (e.amount > 0 ? { amount: e.amount, date: shiftLumpDate(e.date) } : e))
        : undefined;
      const phase2 = simulateScheduleSummary({
        ...base,
        ...strat,
        oneTimeLumpSumDate: delayedOneTimeDate,
        additionalLumpSums: delayedAdditionalLumps,
        principal: balance,
        years: a.inputs.amortizationYears - d,
        startDate: phase2Start
      });
      totalInterest = interest1 + phase2.totalInterest;
      months = periods + scheduleMonths(phase2);
    }
    out.push({
      delayYears: d,
      interestSaved: mtgRound2(Math.max(0, a.baseline.totalInterest - totalInterest)),
      monthsSaved: Math.max(0, Math.round(a.baseline.numPayments - months)),
      lostSavings: 0
    });
  }

  const now = (out.find((p) => p.delayYears <= 0) ?? out[0])?.interestSaved ?? 0;
  out.forEach((p) => (p.lostSavings = mtgRound2(Math.max(0, now - p.interestSaved))));
  return out;
};

// ---------------------------------------------------------------------------
// 6. Mortgage Horizons Milestones
// ---------------------------------------------------------------------------

export interface MtgMilestoneData {
  key: 'term' | 'tipping-extra' | 'tipping' | 'half' | 'free';
  title: string;
  pillClass: string;
  icon: string;
  year: number;
  monthIndex: number;
  dateStr: string;
  mainMetric: string;
  subMetric: string;
  descText: string;
  badgeDesktop: string;
  pipMobile: string;
}

/**
 * Computes up to 5 landmark milestones:
 * 1. 5-Yr Term
 * 2. Extra Tipping (Prin + Extra > Int, when extra payments pull the crossover ahead of base principal)
 * 3. Base Tipping / Tipping Point (Scheduled Principal > Interest)
 * 4. 50% Equity
 * 5. Mortgage-Free
 */
export const mtgBuildMilestones = (a: Analysis): MtgMilestoneData[] => {
  const { plan, inputs: inp } = a;
  const c = inp.country;
  const money = (x: number, cents = false) => mtgFormatMoney(x, c, cents);
  const initialPrincipal = a.loanAmount;

  if (!a.years || a.years.length === 0 || initialPrincipal <= 0) {
    return [];
  }

  const tipInfo = tippingPoint(plan, inp.startDate);
  const tippingYear = tipInfo.crossYear ?? -1;
  const basePmt = plan.basePayment ?? plan.regularPayment;
  const baseTipRow = plan.rows.find(
    (r) => r.principal > 0 && r.principal >= r.interest && mtgRound2(basePmt - r.interest) >= r.interest
  );
  const lumpByPeriod = mapLumpSumsToPeriods(
    mtgParseDate(inp.startDate),
    collectOneTimeLumpSums(inp),
    inp.frequency,
    Math.max(1, Math.round(inp.amortizationYears * plan.periodsPerYear))
  );
  let halfEquityYear = -1;

  for (const yr of a.years) {
    if (halfEquityYear === -1 && yr.endBalance <= initialPrincipal * 0.5) {
      halfEquityYear = yr.year;
      break;
    }
  }

  const milestones: MtgMilestoneData[] = [];

  // 1. Configurable Fixed-Term Renewal Checkpoint (aligned with computeRenewalStressTest eligibility)
  const region = MTG_REGIONS[c];
  const termYears = inp.termYears;
  if (termYears > 0 && a.years.length > termYears && a.baseline.numPayments > termYears * 12) {
    const yTerm = a.years.find((y) => y.year === termYears);
    if (yTerm && yTerm.endBalance > 0.005) {
      const paidDown = Math.max(0, initialPrincipal - yTerm.endBalance);
      const pctPaid = Math.round((paidDown / initialPrincipal) * 100);
      const termLabel = `${termYears}-Yr ${region.termLabel}`;
      milestones.push({
        key: 'term',
        title: termLabel,
        pillClass: 'milestone-pill-term',
        icon: '↺',
        year: termYears,
        monthIndex: Math.min(plan.rows.length, termYears * plan.periodsPerYear),
        dateStr: mtgFormatMonthYear(yTerm.endDate, c),
        mainMetric: money(yTerm.endBalance),
        subMetric: 'Remaining balance',
        descText: `${pctPaid}% of loan paid down · ${region.termLabel} concludes; ${region.renewalTitleNoun.toLowerCase()} or refinance checkpoint.`,
        badgeDesktop: `<span class="milestone-badge milestone-renewal">${termYears}-Yr</span>`,
        pipMobile: `<span class="milestone-pip pip-renewal" title="${termLabel}">↺</span>`
      });
    }
  }

  // 2. Tipping Point(s): differentiate Extra Tipping (Prin + Extra > Int) vs Base Tipping (Principal > Interest)
  if (tippingYear > 0) {
    const yTip = a.years.find((y) => y.year === tippingYear);
    if (yTip) {
      const totalTipMonth =
        tipInfo.crossRowIndex ?? Math.min(plan.rows.length, tippingYear * plan.periodsPerYear);
      const totalTipDate = tipInfo.crossDate ?? yTip.endDate;
      const totalTipRow = plan.rows[totalTipMonth - 1];
      const hasDualTipping = Boolean(totalTipRow && baseTipRow && totalTipRow.n < baseTipRow.n);

      const extraTipSubMetric = (row: (typeof plan.rows)[number], yr: (typeof a.years)[number]): string => {
        const isAnnualLumpRow =
          inp.annualLumpSum > 0 &&
          isLumpSumPeriod(row.n, plan.periodsPerYear, inp.lumpSumTiming) &&
          mtgRound2(row.principal + row.extra - inp.annualLumpSum) < row.interest;
        const rowOneTimeLump = lumpByPeriod ? (lumpByPeriod.get(row.n) ?? 0) : 0;
        const isOneTimeLumpRow =
          rowOneTimeLump > 0 &&
          row.extra >= rowOneTimeLump - 0.01 &&
          mtgRound2(row.principal + row.extra - rowOneTimeLump) < row.interest;
        const useYearTotals = (isAnnualLumpRow || isOneTimeLumpRow) && mtgRound2(yr.principal + yr.extra) >= yr.interest;
        const subTotalPrincipal = useYearTotals
          ? mtgRound2(yr.principal + yr.extra)
          : mtgRound2(row.principal + row.extra);
        const subTotalInterest = useYearTotals ? yr.interest : row.interest;
        return `${money(subTotalPrincipal)} vs ${money(subTotalInterest)}${useYearTotals ? '/yr' : ''}`;
      };

      if (hasDualTipping && totalTipRow && baseTipRow) {
        milestones.push({
          key: 'tipping-extra',
          title: 'Extra Tipping',
          pillClass: 'milestone-pill-tipping-extra',
          icon: '⚡',
          year: tippingYear,
          monthIndex: totalTipMonth,
          dateStr: mtgFormatMonthYear(totalTipDate, c),
          mainMetric: 'Prin + Extra > Int',
          subMetric: extraTipSubMetric(totalTipRow, yTip),
          descText:
            totalTipMonth <= 1
              ? 'From Day 1, principal + extra payments exceed bank interest.'
              : 'With extra payments, total equity built exceeds bank interest.',
          badgeDesktop: '<span class="milestone-badge milestone-tipping-extra">Extra Tip ⚡</span>',
          pipMobile: '<span class="milestone-pip pip-tipping-extra" title="Extra Tipping (Prin + Extra > Int)">⚡</span>'
        });

        const baseTipYear = Math.ceil(baseTipRow.n / plan.periodsPerYear);
        milestones.push({
          key: 'tipping',
          title: 'Base Tipping',
          pillClass: 'milestone-pill-tipping',
          icon: '⚖',
          year: baseTipYear,
          monthIndex: baseTipRow.n,
          dateStr: mtgFormatMonthYear(baseTipRow.date, c),
          mainMetric: 'Principal > Interest',
          subMetric: `${money(baseTipRow.principal)} vs ${money(baseTipRow.interest)}`,
          descText: 'Core crossover: base principal alone now exceeds bank interest.',
          badgeDesktop: '<span class="milestone-badge milestone-tipping">Base Tip ⚖</span>',
          pipMobile: '<span class="milestone-pip pip-tipping" title="Base Tipping (Principal > Interest)">⚖</span>'
        });
      } else if (baseTipRow) {
        const baseTipYear = Math.ceil(baseTipRow.n / plan.periodsPerYear);
        milestones.push({
          key: 'tipping',
          title: 'Tipping Point',
          pillClass: 'milestone-pill-tipping',
          icon: '⚖',
          year: baseTipYear,
          monthIndex: baseTipRow.n,
          dateStr: mtgFormatMonthYear(baseTipRow.date, c),
          mainMetric: 'Principal > Interest',
          subMetric: `${money(baseTipRow.principal)} vs ${money(baseTipRow.interest)}`,
          descText:
            baseTipRow.n <= 1
              ? 'From Day 1, your payments build more equity than bank interest.'
              : 'Equity inflection point: payments build equity faster than bank interest.',
          badgeDesktop: '<span class="milestone-badge milestone-tipping">Tipping ⚖</span>',
          pipMobile: '<span class="milestone-pip pip-tipping" title="Tipping Point">⚖</span>'
        });
      } else if (totalTipRow) {
        milestones.push({
          key: 'tipping-extra',
          title: 'Extra Tipping',
          pillClass: 'milestone-pill-tipping-extra',
          icon: '⚡',
          year: tippingYear,
          monthIndex: totalTipMonth,
          dateStr: mtgFormatMonthYear(totalTipDate, c),
          mainMetric: 'Prin + Extra > Int',
          subMetric: extraTipSubMetric(totalTipRow, yTip),
          descText:
            totalTipMonth <= 1
              ? 'From Day 1, principal + extra payments exceed bank interest.'
              : 'With extra payments, total equity built exceeds bank interest.',
          badgeDesktop: '<span class="milestone-badge milestone-tipping-extra">Extra Tip ⚡</span>',
          pipMobile: '<span class="milestone-pip pip-tipping-extra" title="Extra Tipping (Prin + Extra > Int)">⚡</span>'
        });
      }
    }
  }

  // 3. 50% Paid Off (displays exact payment date when loan balance crosses 50%; omitted on single-payment payoffs)
  if (halfEquityYear > 0 && plan.rows.length > 1) {
    const yHalf = a.years.find((y) => y.year === halfEquityYear) || a.years[a.years.length - 1];
    if (yHalf) {
      const halfMonthRow = plan.rows.find((r) => r.balance <= initialPrincipal * 0.5);
      const halfMonth = halfMonthRow ? halfMonthRow.n : Math.min(plan.rows.length, halfEquityYear * plan.periodsPerYear);
      const halfDate = halfMonthRow ? halfMonthRow.date : yHalf.endDate;
      const halfBalance = halfMonthRow ? halfMonthRow.balance : yHalf.endBalance;
      if (halfMonth < plan.rows.length || halfBalance > 0.005) {
        milestones.push({
          key: 'half',
          title: '50% Paid Off',
          pillClass: 'milestone-pill-half',
          icon: '½',
          year: halfEquityYear,
          monthIndex: halfMonth,
          dateStr: mtgFormatMonthYear(halfDate, c),
          mainMetric: money(halfBalance),
          subMetric: '50% loan cleared',
          descText: `Halfway mark · Balance halved to ${money(halfBalance)} as payoff accelerates.`,
          badgeDesktop: '<span class="milestone-badge milestone-half">50%</span>',
          pipMobile: '<span class="milestone-pip pip-half" title="50% Paid Off">½</span>'
        });
      }
    }
  }

  // 4. Mortgage-Free
  const yLast = a.years[a.years.length - 1];
  if (yLast) {
    const savedInfo = a.hasStrategy && a.interestSaved > 0 ? ` (saved ${money(a.interestSaved)})` : '';
    const zeroMoney = money(0);
    milestones.push({
      key: 'free',
      title: 'Mortgage-Free',
      pillClass: 'milestone-pill-free',
      icon: '★',
      year: yLast.year,
      monthIndex: plan.rows.length,
      dateStr: mtgFormatMonthYear(plan.payoffDate, c),
      mainMetric: `${zeroMoney} Balance`,
      subMetric: '100% Home equity',
      descText: `Loan retired in ${mtgFormatDuration((plan.numPayments * 12) / plan.periodsPerYear)}${savedInfo}. Full debt freedom.`,
      badgeDesktop: '<span class="milestone-badge milestone-free">★ Free</span>',
      pipMobile: '<span class="milestone-pip pip-free" title="Mortgage-Free">★</span>'
    });
  }

  const milestoneOrder: Record<MtgMilestoneData['key'], number> = {
    term: 0,
    'tipping-extra': 1,
    tipping: 2,
    half: 3,
    free: 4
  };
  milestones.sort((x, y) => x.monthIndex - y.monthIndex || milestoneOrder[x.key] - milestoneOrder[y.key]);

  return milestones;
};


// ---------------------------------------------------------------------------
// 7. Renewal Rate Stress-Test & Prepayment Renewal Cushion
// ---------------------------------------------------------------------------

export interface RenewalStressResult {
  termYears: number;
  remainingAmortYears: number;
  renewalDate: Date | null;
  /** True when active prepayments retire the loan on or before the renewal checkpoint. */
  paidOffBeforeRenewal: boolean;
  /** Remaining loan balance at Year `termYears` under the user's current plan. */
  planBalanceAtTerm: number;
  /** Remaining loan balance at Year `termYears` under baseline (monthly, no extras/offset). */
  baselineBalanceAtTerm: number;
  /** Shocked annual renewal interest rate (%). */
  renewalRate: number;
  /** Projected renewal payment in the user's selected frequency. */
  renewalPayment: number;
  /** Projected renewal payment expressed per month (in user's frequency equivalent). */
  renewalMonthly: number;
  /** Monthly equivalent of the current contractual base payment (pre-renewal). */
  currentBaseMonthly: number;
  /** Change in monthly payment at renewal vs current base payment. */
  monthlyDelta: number;
  /** Renewal balance reduction achieved by the user's active prepayments/offset vs baseline. */
  balanceReduction: number;
  /** Monthly renewal payment cut achieved by the user's active prepayments/offset vs baseline at `renewalRate`. */
  monthlyCushion: number;
  /** Hypothetical extra monthly amount used when user has no active prepayments yet. */
  previewExtraMonthly: number;
  /** Hypothetical renewal balance reduction if the user started `previewExtraMonthly` today. */
  previewBalanceReduction: number;
  /** Hypothetical monthly renewal payment cut if the user started `previewExtraMonthly` today. */
  previewMonthlyCushion: number;
}

/** Fast helper: simulates only up to `termYears` to find the balance at the end of Year `termYears`. */
const simulateBalanceAtYear = (p: ScheduleParams, termYears: number): number => {
  if (p.principal <= 0.005 || termYears <= 0) return 0;
  const perYear = MTG_FREQUENCIES[p.frequency].perYear;
  const basePayment = regularPayment(p);
  const paymentIncrease = Math.max(0, p.paymentIncrease || 0);
  const r = periodicRate(p.annualRate, p.compounding, perYear);
  const lastScheduled = Math.max(1, Math.round(p.years * perYear));
  const targetPeriods = Math.min(lastScheduled, Math.round(termYears * perYear));
  const extraPerPeriod = (Math.max(0, p.extraMonthly || 0) * 12) / perYear;
  const extraTiming: ExtraMonthlyTiming = p.extraMonthlyTiming === 'start' ? 'start' : 'end';
  const lump = Math.max(0, p.annualLumpSum || 0);
  const lumpTiming: LumpSumTiming = p.lumpSumTiming === 'start' ? 'start' : 'end';
  const scheduledLumps = collectOneTimeLumpSums(p);
  const offset = Math.max(0, p.offsetBalance || 0);
  const lumpByPeriod =
    scheduledLumps.length > 0
      ? mapLumpSumsToPeriods(mtgParseDate(p.startDate), scheduledLumps, p.frequency, lastScheduled)
      : null;

  let balance = mtgRound2(p.principal);
  for (let n = 1; n <= targetPeriods && balance > 0; n++) {
    const extraStart = extraTiming === 'start' && extraPerPeriod > 0 ? Math.min(balance, mtgRound2(extraPerPeriod)) : 0;
    const balanceAfterStart = extraStart > 0 ? mtgRound2(balance - extraStart) : balance;
    const interest = mtgRound2(Math.max(0, balanceAfterStart - offset) * r);
    const owing = mtgRound2(balanceAfterStart + interest);
    let scheduled = basePayment;
    let extraEnd = mtgRound2(
      (extraTiming === 'end' ? extraPerPeriod : 0) +
        paymentIncrease +
        (isLumpSumPeriod(n, perYear, lumpTiming) ? lump : 0) +
        (lumpByPeriod ? (lumpByPeriod.get(n) ?? 0) : 0)
    );
    if (scheduled >= owing) {
      scheduled = owing;
      extraEnd = 0;
    } else if (scheduled + extraEnd >= owing) {
      extraEnd = mtgRound2(owing - scheduled);
    } else if (n === lastScheduled) {
      scheduled = mtgRound2(owing - extraEnd);
    }
    const principal = mtgRound2(scheduled - interest);
    balance = mtgRound2(balanceAfterStart - principal - extraEnd);
    if (balance < 0.005) balance = 0;
  }
  return balance;
};

/**
 * Projects the borrower's payment at term renewal under `renewalRatePct` and computes
 * the "Prepayment Renewal Cushion" (how much prepaying shrinks the renewal balance & payment).
 */
export const computeRenewalStressTest = (
  a: Analysis,
  renewalRatePct: number,
  previewExtraMonthly = 250
): RenewalStressResult | null => {
  const termYears = a.inputs.termYears;
  if (!hasLoan(a) || termYears <= 0 || a.inputs.amortizationYears <= termYears) return null;

  const region = MTG_REGIONS[a.inputs.country];
  const remainingAmortYears = mtgRound2(Math.max(1 / 12, a.inputs.amortizationYears - termYears));
  const renewalRate = mtgClamp(Number.isFinite(renewalRatePct) ? renewalRatePct : a.inputs.annualRate, 0, 30);

  const baseTermIdx = Math.min(a.baseline.rows.length - 1, termYears * 12 - 1);
  const baselineRow = baseTermIdx >= 0 ? a.baseline.rows[baseTermIdx] : undefined;
  const baselineBalanceAtTerm = baselineRow ? baselineRow.balance : 0;
  // Fractional amortizations (e.g., 5.04y with 5y term) round baseline to <= termYears * 12 — no renewal occurs
  if (a.baseline.numPayments <= termYears * 12 || baselineBalanceAtTerm <= 0.005) return null;

  const planTermYear = a.years.find((y) => y.year === termYears);
  const paidOffBeforeRenewal = a.years.length <= termYears || !planTermYear || planTermYear.endBalance <= 0.005;
  const planBalanceAtTerm = paidOffBeforeRenewal ? 0 : planTermYear.endBalance;
  const renewalDate = paidOffBeforeRenewal ? a.plan.payoffDate : planTermYear.endDate;

  const renewalPayment = paidOffBeforeRenewal
    ? 0
    : regularPayment({
        principal: planBalanceAtTerm,
        annualRate: renewalRate,
        compounding: region.compounding,
        years: remainingAmortYears,
        frequency: a.inputs.frequency
      });

  const renewalMonthly = paidOffBeforeRenewal
    ? 0
    : mtgRound2((renewalPayment * a.plan.periodsPerYear) / 12);
  const currentBaseMonthly = mtgRound2((a.basePayment * a.plan.periodsPerYear) / 12);
  const monthlyDelta = mtgRound2(renewalMonthly - currentBaseMonthly);

  // Compare on the user's active schedule cadence so monthlyCushion reconciles identically with monthlyDelta & renewalMonthly.
  const baselineRenewalPayment = regularPayment({
    principal: baselineBalanceAtTerm,
    annualRate: renewalRate,
    compounding: region.compounding,
    years: remainingAmortYears,
    frequency: a.inputs.frequency
  });
  const baselineRenewalMonthly = mtgRound2((baselineRenewalPayment * a.plan.periodsPerYear) / 12);

  const balanceReduction = mtgRound2(Math.max(0, baselineBalanceAtTerm - planBalanceAtTerm));
  const monthlyCushion = mtgRound2(Math.max(0, baselineRenewalMonthly - renewalMonthly));

  // Hypothetical preview cushion (whenever no active $1+/mo cushion is displayed, incl. regular weekly schedules)
  let previewBalanceReduction = 0;
  let previewMonthlyCushion = 0;
  if (!paidOffBeforeRenewal && (balanceReduction < 1 || monthlyCushion < 1) && previewExtraMonthly > 0) {
    const previewBal = simulateBalanceAtYear(
      {
        ...baseParams(a),
        frequency: a.inputs.frequency,
        extraMonthly: a.inputs.extraMonthly + previewExtraMonthly,
        extraMonthlyTiming: a.inputs.extraMonthlyTiming,
        annualLumpSum: a.inputs.annualLumpSum,
        lumpSumTiming: a.inputs.lumpSumTiming,
        oneTimeLumpSum: a.inputs.oneTimeLumpSum,
        oneTimeLumpSumDate: a.inputs.oneTimeLumpSumDate,
        additionalLumpSums: a.inputs.additionalLumpSums,
        paymentIncrease: a.paymentIncrease
      },
      termYears
    );
    previewBalanceReduction = mtgRound2(Math.max(0, planBalanceAtTerm - previewBal));
    const previewRenewalPayment = regularPayment({
      principal: previewBal,
      annualRate: renewalRate,
      compounding: region.compounding,
      years: remainingAmortYears,
      frequency: a.inputs.frequency
    });
    const previewRenewalMonthly = mtgRound2((previewRenewalPayment * a.plan.periodsPerYear) / 12);
    previewMonthlyCushion = mtgRound2(Math.max(0, renewalMonthly - previewRenewalMonthly));
  }

  return {
    termYears,
    remainingAmortYears,
    renewalDate,
    paidOffBeforeRenewal,
    planBalanceAtTerm,
    baselineBalanceAtTerm,
    renewalRate,
    renewalPayment,
    renewalMonthly,
    currentBaseMonthly,
    monthlyDelta,
    balanceReduction,
    monthlyCushion,
    previewExtraMonthly,
    previewBalanceReduction,
    previewMonthlyCushion
  };
};

// ---------------------------------------------------------------------------
// 8. Reverse Goal-Seeker ("Mortgage-Free by…")
// ---------------------------------------------------------------------------

export interface MtgGoalSeekResult {
  targetMonths: number;
  /** Exact whole-dollar monthly extra needed to pay off in <= targetMonths. */
  requiredExtraMonthly: number;
  /** Additional monthly extra compared to the user's current `extraMonthly` (may be <= 0 if already ahead). */
  deltaExtraMonthly: number;
  /** True when the user's current plan already pays off on or before the target. */
  alreadyOnTrack: boolean;
  /** True when the target is already met even with $0 extraMonthly (e.g. via amortization/lump sums/offset). */
  alreadyMetWithoutExtra: boolean;
  /** Interest saved compared to the user's current plan (0 if already on track). */
  interestSavedVsCurrent: number;
  /** Total interest saved compared to baseline (monthly, no extras). */
  interestSavedVsBaseline: number;
  projectedPayoffDate: Date | null;
  projectedMonths: number;
  exceedsCap: boolean;
  /** False when even the maximum allowable monthly extra cannot hit `targetMonths`. */
  targetReachable: boolean;
}

/**
 * Binary-searches over `simulateScheduleSummary()` to find the exact `extraMonthly`
 * required to retire the mortgage within `targetMonths`.
 */
export const solveExtraForTarget = (a: Analysis, targetMonthsRaw: number): MtgGoalSeekResult | null => {
  if (!hasLoan(a) || !Number.isFinite(targetMonthsRaw) || targetMonthsRaw <= 0) return null;
  const targetMonths = Math.max(1, Math.round(targetMonthsRaw));
  const base = baseParams(a);
  const startDt = mtgParseDate(a.inputs.startDate);
  const targetDate = mtgAddMonthsClamped(startDt, Math.max(0, targetMonths - 1));
  const targetYm = targetDate.getFullYear() * 12 + targetDate.getMonth();

  const meetsTarget = (sim: AnySchedule): boolean => {
    if (scheduleMonths(sim) > targetMonths + 1e-6) return false;
    if (sim.payoffDate) {
      const payoffYm = sim.payoffDate.getFullYear() * 12 + sim.payoffDate.getMonth();
      if (payoffYm > targetYm) return false;
    }
    return true;
  };

  const alreadyOnTrack = meetsTarget(a.plan);

  const evalExtra = (extraMonthly: number) =>
    simulateScheduleSummary({
      ...base,
      frequency: a.inputs.frequency,
      extraMonthly,
      extraMonthlyTiming: a.inputs.extraMonthlyTiming,
      annualLumpSum: a.inputs.annualLumpSum,
      lumpSumTiming: a.inputs.lumpSumTiming,
      oneTimeLumpSum: a.inputs.oneTimeLumpSum,
      oneTimeLumpSumDate: a.inputs.oneTimeLumpSumDate,
      additionalLumpSums: a.inputs.additionalLumpSums,
      paymentIncrease: a.paymentIncrease
    });

  const zeroSim = evalExtra(0);
  const alreadyMetWithoutExtra = meetsTarget(zeroSim);

  let requiredExtraMonthly = 0;
  let finalSim: ScheduleSummary = zeroSim;

  if (!alreadyMetWithoutExtra) {
    let lo = 0;
    const freqScale = Math.max(1, a.plan.periodsPerYear / 12);
    const maxCap = Math.min(1e9, Math.max(250, Math.ceil(a.loanAmount * freqScale * 1.25)));
    let hi = Math.min(maxCap, Math.max(250, Math.round(a.monthlyEquivalent)));
    while (hi < maxCap && !meetsTarget(evalExtra(hi))) {
      hi = Math.min(maxCap, hi * 2);
    }

    // Binary search down to $1 precision
    for (let iter = 0; iter < 36 && hi - lo > 0.5; iter++) {
      const mid = (lo + hi) / 2;
      if (meetsTarget(evalExtra(mid))) {
        hi = mid;
      } else {
        lo = mid;
      }
    }

    requiredExtraMonthly = Math.min(1e9, Math.ceil(hi));
    // Verify we don't over-round by $1 if Math.floor already meets target
    if (requiredExtraMonthly > 1 && meetsTarget(evalExtra(requiredExtraMonthly - 1))) {
      requiredExtraMonthly -= 1;
    }
    finalSim = evalExtra(requiredExtraMonthly);
  }
  const targetReachable = alreadyMetWithoutExtra || meetsTarget(finalSim);

  const region = MTG_REGIONS[a.inputs.country];
  const goalAnnualApplies = annualLumpSumApplies(
    a.inputs.annualLumpSum,
    a.inputs.lumpSumTiming,
    finalSim.numPayments,
    a.plan.periodsPerYear
  );
  const goalLumpEval = evaluateScheduledLumpSums(
    a.inputs.startDate,
    collectOneTimeLumpSums(a.inputs),
    a.inputs.frequency,
    a.inputs.amortizationYears,
    finalSim.numPayments
  );
  const capped =
    cappedPrepaymentPerYear(
      a.inputs.country,
      requiredExtraMonthly,
      goalAnnualApplies ? a.inputs.annualLumpSum : 0,
      a.paymentIncrease,
      a.plan.periodsPerYear
    ) + goalLumpEval.peakYearAmount;
  const exceedsCap = Boolean(region.prepaymentCap && capped > a.loanAmount * region.prepaymentCap + 0.5);

  return {
    targetMonths,
    requiredExtraMonthly,
    deltaExtraMonthly: mtgRound2(requiredExtraMonthly - a.inputs.extraMonthly),
    alreadyOnTrack,
    alreadyMetWithoutExtra,
    interestSavedVsCurrent: mtgRound2(Math.max(0, a.plan.totalInterest - finalSim.totalInterest)),
    interestSavedVsBaseline: mtgRound2(Math.max(0, a.baseline.totalInterest - finalSim.totalInterest)),
    projectedPayoffDate: finalSim.payoffDate,
    projectedMonths: Math.round(scheduleMonths(finalSim)),
    exceedsCap,
    targetReachable
  };
};

// ---------------------------------------------------------------------------
// 9. Pin & Compare (Plan A vs. Plan B)
// ---------------------------------------------------------------------------

/** Computes crisp deltas (current Plan B minus pinned Plan A). */
export const compareAnalyses = (current: Analysis, pinned: Analysis): ComparisonDelta => {
  const sameCurrency = MTG_REGIONS[current.inputs.country].currency === MTG_REGIONS[pinned.inputs.country].currency;
  const monthlyPaymentDelta = sameCurrency ? mtgRound2(current.monthlyEquivalent - pinned.monthlyEquivalent) : 0;
  const monthlyHousingDelta = sameCurrency ? mtgRound2(current.monthlyHousingCost - pinned.monthlyHousingCost) : 0;
  const hasHousingCostDiff = sameCurrency && Math.abs(monthlyHousingDelta - monthlyPaymentDelta) >= 1;
  const loanDelta = sameCurrency ? mtgRound2(current.loanAmount - pinned.loanAmount) : 0;
  const interestDelta = sameCurrency ? mtgRound2(current.plan.totalInterest - pinned.plan.totalInterest) : 0;
  const monthsDelta = Math.round(scheduleMonths(current.plan) - scheduleMonths(pinned.plan));

  return {
    sameCurrency,
    monthlyPaymentDelta,
    monthlyHousingDelta,
    hasHousingCostDiff,
    loanDelta,
    interestDelta,
    monthsDelta
  };
};
