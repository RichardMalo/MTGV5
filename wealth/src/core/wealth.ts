/**
 * TrueWealth — Pure financial calculation engine.
 * Zero DOM dependencies, deterministic math, microsecond simulation.
 */

import {
  WLTH_CURRENCIES,
  WLTH_DEFAULT_AGE_MILESTONES,
  WLTH_DEFAULT_INPUTS,
  WLTH_FREQUENCIES,
  WLTH_HYSA_BENCHMARK_RATE,
  defaultEndDate,
  wlthDefaultStartDate
} from './presets.js';
import { formatYearsShort } from './format.js';
import {
  AgeStepMilestone,
  CompoundingMethod,
  ContributionFrequency,
  CurrencyCode,
  HorizonMode,
  WlthNote,
  PeriodRow,
  SimulationResult,
  TimingMode,
  WealthAnalysis,
  WealthInputs,
  YearlyRow
} from './types.js';

export const wlthClamp = (v: number, min: number, max: number): number => Math.min(max, Math.max(min, v));

export const wlthRound2 = (n: number): number => Math.round((n + Number.EPSILON) * 100) / 100;

/** Returns true iff `iso` is a valid calendar YYYY-MM-DD date within the supported 1900–2200 range. */
export const isValidWlthIsoDate = (iso: string | undefined): boolean => {
  if (!iso || !/^\d{4}-\d{2}-\d{2}$/.test(iso)) return false;
  const [y, m, d] = iso.split('-').map(Number);
  if (!y || !m || !d || y < 1900 || y > 2200 || m < 1 || m > 12 || d < 1 || d > 31) return false;
  const dt = new Date(y, m - 1, d);
  return !Number.isNaN(dt.getTime()) && dt.getFullYear() === y && dt.getMonth() === m - 1 && dt.getDate() === d;
};

/** Parses YYYY-MM-DD as a local calendar Date without UTC timezone drift, rejecting invalid calendar dates. */
export const wlthParseDate = (iso: string | undefined, fallback?: Date): Date => {
  if (iso && /^\d{4}-\d{2}-\d{2}$/.test(iso)) {
    const [y, m, d] = iso.split('-').map(Number);
    if (y && m && d && y >= 1900 && y <= 2200 && m >= 1 && m <= 12 && d >= 1 && d <= 31) {
      const dt = new Date(y, m - 1, d);
      if (
        !Number.isNaN(dt.getTime()) &&
        dt.getFullYear() === y &&
        dt.getMonth() === m - 1 &&
        dt.getDate() === d
      ) {
        return dt;
      }
    }
  }
  if (fallback) return new Date(fallback.getFullYear(), fallback.getMonth(), fallback.getDate());
  const now = new Date();
  return new Date(now.getFullYear(), now.getMonth(), 1);
};

/** Adds whole months clamping the day to the target month's end (e.g. Jan 31 + 1m -> Feb 28). */
export const wlthAddMonthsClamped = (date: Date, months: number): Date => {
  const whole = Math.trunc(months);
  const targetYear = date.getFullYear();
  const targetMonth = date.getMonth() + whole;
  const maxDay = new Date(targetYear, targetMonth + 1, 0).getDate();
  return new Date(targetYear, targetMonth, Math.min(date.getDate(), maxDay));
};

/** Adds whole days to a local calendar Date. */
export const addDays = (date: Date, days: number): Date =>
  new Date(date.getFullYear(), date.getMonth(), date.getDate() + Math.round(days));

/** Formats a Date into YYYY-MM-DD local ISO string. */
export const toIsoDate = (d: Date): string =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

/**
 * Computes exact calendar years between two local dates (DST-safe).
 * Exact whole-month spans (e.g. 2025-01-01 → 2025-07-01 = 6 months, or 2026-12-01 → 2073-12-01 = 47 years)
 * return exact fractions/integers (`months / 12`) so monthly/yearly deposits never drop or duplicate stubs.
 */
export const diffYearsExact = (start: Date, end: Date): number => {
  const startUtc = Date.UTC(start.getFullYear(), start.getMonth(), start.getDate());
  const endUtc = Date.UTC(end.getFullYear(), end.getMonth(), end.getDate());
  if (endUtc <= startUtc) return 0;

  // Monotonic calendar-month progression: count whole clamped months + exact fractional remainder
  // within the current clamped month span, guaranteeing strict monotonicity even across month-ends
  // (e.g. Jan 31 -> Feb 28 = 1/12, Jan 31 -> Mar 1 = (1 + 1/31)/12 > 1/12).
  let wholeMonths = (end.getFullYear() - start.getFullYear()) * 12 + (end.getMonth() - start.getMonth());
  let prevMonth = wlthAddMonthsClamped(start, wholeMonths);
  let prevUtc = Date.UTC(prevMonth.getFullYear(), prevMonth.getMonth(), prevMonth.getDate());
  if (prevUtc > endUtc) {
    wholeMonths -= 1;
    prevMonth = wlthAddMonthsClamped(start, wholeMonths);
    prevUtc = Date.UTC(prevMonth.getFullYear(), prevMonth.getMonth(), prevMonth.getDate());
  }
  if (prevUtc === endUtc) {
    return wholeMonths / 12;
  }
  const nextMonth = wlthAddMonthsClamped(start, wholeMonths + 1);
  const nextUtc = Date.UTC(nextMonth.getFullYear(), nextMonth.getMonth(), nextMonth.getDate());
  const spanMs = Math.max(1, nextUtc - prevUtc);
  const remMs = Math.max(0, endUtc - prevUtc);
  return (wholeMonths + remMs / spanMs) / 12;
};

/** Computes the Effective Annual Rate (EAR, decimal) from a nominal rate and compounding method. */
export const computeEffectiveAnnualRate = (nominalAnnualDecimal: number, method: CompoundingMethod): number => {
  const r = Math.max(-0.99, nominalAnnualDecimal);
  switch (method) {
    case 'monthly':
      return Math.pow(1 + r / 12, 12) - 1;
    case 'quarterly':
      return Math.pow(1 + r / 4, 4) - 1;
    case 'daily':
      return Math.pow(1 + r / 365, 365) - 1;
    case 'effective':
    default:
      return r;
  }
};

/** Converts an EAR (decimal) to an equivalent per-period rate for `periodsPerYear` periods. */
export const effectivePeriodRate = (ear: number, periodsPerYear: number): number => {
  if (periodsPerYear <= 0) return 0;
  if (ear <= -0.9999) return -1;
  return Math.pow(1 + ear, 1 / periodsPerYear) - 1;
};

const WLTH_VALID_CURRENCIES = new Set<CurrencyCode>(['USD', 'CAD', 'GBP', 'EUR', 'AUD']);
const WLTH_VALID_MODES = new Set<HorizonMode>(['age', 'date']);
const WLTH_VALID_FREQS = new Set<ContributionFrequency>(['weekly', 'bi-weekly', 'monthly', 'yearly']);
const WLTH_VALID_COMPOUNDING = new Set<CompoundingMethod>(['effective', 'monthly', 'quarterly', 'daily']);
const WLTH_VALID_TIMING = new Set<TimingMode>(['start', 'end']);

const numOr = (v: unknown, fallback: number): number => {
  const n = typeof v === 'number' ? v : typeof v === 'string' ? parseFloat(v) : NaN;
  return Number.isFinite(n) ? n : fallback;
};

/** Sanitizes an array of AgeStepMilestone entries while preserving user row order for smooth typing. */
export const sanitizeAgeMilestones = (raw: unknown): AgeStepMilestone[] => {
  if (!Array.isArray(raw)) {
    return WLTH_DEFAULT_AGE_MILESTONES.map((m) => ({ ...m }));
  }
  const cleaned: AgeStepMilestone[] = [];
  for (const item of raw.slice(0, 12)) {
    if (!item || typeof item !== 'object') continue;
    const obj = item as Partial<AgeStepMilestone>;
    const age = wlthClamp(Math.round(numOr(obj.age, 25) * 10) / 10, 0, 105);
    const amount = wlthClamp(wlthRound2(numOr(obj.amount, 0)), 0, 10_000_000);
    cleaned.push({ age, amount });
  }
  return cleaned;
};

/**
 * Single source of truth for the effective recurring deposit amount in 1-based investment year `yearIdx`.
 * Combines base contribution, optional Age Step-Up milestones, optional Time-Frame interval step-ups,
 * and optional % annual escalation cleanly and deterministically.
 */
export const recurringContributionAt = (
  inp: WealthInputs,
  yearIdx: number,
  baseAge: number = inp.startAge
): number => {
  const elapsedStart = Math.max(0, yearIdx - 1);
  const currentAge = baseAge + elapsedStart;
  let activeBase = inp.contributionAmount;
  let yearsSinceBase = elapsedStart;

  if (inp.ageStepEnabled && inp.ageStepMilestones.length > 0) {
    const sorted = inp.ageStepMilestones.slice().sort((a, b) => a.age - b.age);
    for (const m of sorted) {
      if (m.age <= currentAge + 1e-6) {
        activeBase = m.amount;
        yearsSinceBase = Math.min(elapsedStart, Math.max(0, currentAge - m.age));
      }
    }
  }

  if (inp.intervalStepEnabled && inp.intervalStepYears >= 1 && inp.intervalStepAmount > 0) {
    const steps = Math.floor((yearsSinceBase + 1e-9) / inp.intervalStepYears);
    activeBase += steps * inp.intervalStepAmount;
  }

  if (inp.annualEscalation > 0) {
    activeBase *= Math.pow(1 + inp.annualEscalation / 100, yearsSinceBase);
  }

  return Math.max(0, activeBase);
};

/** Sanitizes and bounds partial/untrusted inputs into a clean WealthInputs object. */
export const wlthSanitizeInputs = (raw: Partial<WealthInputs> = {}): WealthInputs => {
  const currency: CurrencyCode =
    raw.currency && WLTH_VALID_CURRENCIES.has(raw.currency) ? raw.currency : WLTH_DEFAULT_INPUTS.currency;
  const mode: HorizonMode = raw.mode && WLTH_VALID_MODES.has(raw.mode) ? raw.mode : WLTH_DEFAULT_INPUTS.mode;
  const frequency: ContributionFrequency =
    raw.frequency && WLTH_VALID_FREQS.has(raw.frequency) ? raw.frequency : WLTH_DEFAULT_INPUTS.frequency;
  const compounding: CompoundingMethod =
    raw.compounding && WLTH_VALID_COMPOUNDING.has(raw.compounding) ? raw.compounding : WLTH_DEFAULT_INPUTS.compounding;
  const lumpSumTiming: TimingMode =
    raw.lumpSumTiming && WLTH_VALID_TIMING.has(raw.lumpSumTiming) ? raw.lumpSumTiming : WLTH_DEFAULT_INPUTS.lumpSumTiming;
  const contributionTiming: TimingMode =
    raw.contributionTiming && WLTH_VALID_TIMING.has(raw.contributionTiming)
      ? raw.contributionTiming
      : WLTH_DEFAULT_INPUTS.contributionTiming;

  const startAge = wlthClamp(Math.round(numOr(raw.startAge, WLTH_DEFAULT_INPUTS.startAge) * 10) / 10, 0, 95);
  const endAge = wlthClamp(Math.round(numOr(raw.endAge, WLTH_DEFAULT_INPUTS.endAge) * 10) / 10, 1, 110);

  const startDateObj = wlthParseDate(raw.startDate || wlthDefaultStartDate());
  const startDate = toIsoDate(startDateObj);
  const fallbackYears = Math.max(1, Math.min(90, Math.round(endAge - startAge) || 40));
  const fallbackEnd = defaultEndDate(fallbackYears, startDateObj);
  const fallbackEndObj = wlthParseDate(fallbackEnd, new Date(2200, 11, 31));
  const endDateObj = wlthParseDate(raw.endDate || fallbackEnd, fallbackEndObj);
  const endDate = toIsoDate(endDateObj);

  const oneTimeBoostDate = isValidWlthIsoDate(raw.oneTimeBoostDate) ? raw.oneTimeBoostDate! : '';

  return {
    currency,
    mode,
    startAge,
    endAge,
    startDate,
    endDate,
    startingSum: wlthClamp(numOr(raw.startingSum, WLTH_DEFAULT_INPUTS.startingSum), 0, 1_000_000_000),
    contributionAmount: wlthClamp(numOr(raw.contributionAmount, WLTH_DEFAULT_INPUTS.contributionAmount), 0, 10_000_000),
    frequency,
    annualReturn: wlthClamp(numOr(raw.annualReturn, WLTH_DEFAULT_INPUTS.annualReturn), -20, 40),
    inflationRate: wlthClamp(numOr(raw.inflationRate, WLTH_DEFAULT_INPUTS.inflationRate), 0, 15),
    feeRate: wlthClamp(numOr(raw.feeRate, WLTH_DEFAULT_INPUTS.feeRate), 0, 5),
    annualEscalation: wlthClamp(numOr(raw.annualEscalation, WLTH_DEFAULT_INPUTS.annualEscalation), 0, 25),
    ageStepEnabled: Boolean(raw.ageStepEnabled),
    ageStepMilestones: sanitizeAgeMilestones(raw.ageStepMilestones),
    intervalStepEnabled: Boolean(raw.intervalStepEnabled),
    intervalStepYears: wlthClamp(Math.round(numOr(raw.intervalStepYears, WLTH_DEFAULT_INPUTS.intervalStepYears)), 1, 30),
    intervalStepAmount: wlthClamp(numOr(raw.intervalStepAmount, WLTH_DEFAULT_INPUTS.intervalStepAmount), 0, 1_000_000),
    annualLumpSum: wlthClamp(numOr(raw.annualLumpSum, WLTH_DEFAULT_INPUTS.annualLumpSum), 0, 10_000_000),
    lumpSumTiming,
    oneTimeBoost: wlthClamp(numOr(raw.oneTimeBoost, WLTH_DEFAULT_INPUTS.oneTimeBoost), 0, 100_000_000),
    oneTimeBoostDate,
    compounding,
    contributionTiming,
    safeWithdrawalRate: wlthClamp(numOr(raw.safeWithdrawalRate, WLTH_DEFAULT_INPUTS.safeWithdrawalRate), 1, 10),
    showRealDollars: Boolean(raw.showRealDollars)
  };
};

/** Returns the highest deposit-year start age that actually executes recurring deposits in a horizon. */
export const maxDepositYearStartAge = (
  inp: Pick<WealthInputs, 'frequency' | 'contributionTiming' | 'startAge'>,
  horizonYears: number,
  baseAge: number = inp.startAge
): number => {
  if (horizonYears <= 0) return -Infinity;
  const p = WLTH_FREQUENCIES[inp.frequency].perYear;
  const exactTotalPeriods = horizonYears * p;
  const fullPeriods = Math.floor(exactTotalPeriods + 1e-9);
  const hasStub = exactTotalPeriods - fullPeriods > 1e-4;
  const totalPeriods = fullPeriods + (hasStub ? 1 : 0);
  const lastDepositPeriod = hasStub && inp.contributionTiming !== 'start' ? fullPeriods : totalPeriods;
  if (lastDepositPeriod < 1) return -Infinity;
  const lastYearIdx = Math.floor((lastDepositPeriod - 1) / p) + 1;
  return baseAge + (lastYearIdx - 1);
};

/**
 * Returns only the Age Step-Up milestones that actually take effect during the horizon:
 * at most one latest milestone at or before `baseAge` (earlier ones are superseded),
 * plus any milestones strictly after `baseAge` up through `maxDepositYearStartAge`.
 */
export const getEffectiveAgeMilestones = (
  inp: Pick<WealthInputs, 'ageStepEnabled' | 'ageStepMilestones' | 'frequency' | 'contributionTiming' | 'startAge'>,
  horizonYears: number,
  baseAge: number = inp.startAge
): AgeStepMilestone[] => {
  if (!inp.ageStepEnabled || inp.ageStepMilestones.length === 0 || horizonYears <= 0) return [];
  const maxAge = maxDepositYearStartAge(inp, horizonYears, baseAge);
  if (!Number.isFinite(maxAge)) return [];
  const reachable = inp.ageStepMilestones
    .slice()
    .sort((a, b) => a.age - b.age)
    .filter((m) => m.age <= maxAge + 1e-6);
  const atOrBeforeStart = reachable.filter((m) => m.age <= baseAge + 1e-6);
  const afterStart = reachable.filter((m) => m.age > baseAge + 1e-6);
  return [...(atOrBeforeStart.length > 0 ? [atOrBeforeStart[atOrBeforeStart.length - 1]!] : []), ...afterStart];
};

/** Resolves effective start date, end date, horizon years, and starting age from inputs. */
export const resolveHorizon = (inp: WealthInputs): {
  startDate: Date;
  endDate: Date;
  horizonYears: number;
  horizonMonths: number;
  baseAge: number;
} => {
  const startDate = wlthParseDate(inp.startDate || wlthDefaultStartDate());
  if (inp.mode === 'age') {
    const horizonYears = Math.max(0, wlthClamp(inp.endAge - inp.startAge, 0, 90));
    const exactMonths = horizonYears * 12;
    const horizonMonths = Math.round(exactMonths);
    const wholeMonths = Math.floor(exactMonths + 1e-9);
    const fracMonth = exactMonths - wholeMonths;
    let endDate = wlthAddMonthsClamped(startDate, wholeMonths);
    if (fracMonth > 1e-4) {
      const nextMonth = wlthAddMonthsClamped(startDate, wholeMonths + 1);
      const spanDays = Math.round(
        (Date.UTC(nextMonth.getFullYear(), nextMonth.getMonth(), nextMonth.getDate()) -
          Date.UTC(endDate.getFullYear(), endDate.getMonth(), endDate.getDate())) /
          86_400_000
      );
      endDate = addDays(endDate, Math.max(1, Math.round(fracMonth * spanDays)));
    }
    return {
      startDate,
      endDate,
      horizonYears,
      horizonMonths,
      baseAge: inp.startAge
    };
  }

  const fallbackEndObj = wlthParseDate(defaultEndDate(30, startDate), new Date(2200, 11, 31));
  const endDate = wlthParseDate(inp.endDate || toIsoDate(fallbackEndObj), fallbackEndObj);
  const rawYears = diffYearsExact(startDate, endDate);
  const horizonYears = wlthClamp(rawYears, 0, 90);
  const horizonMonths = Math.round(horizonYears * 12);
  return {
    startDate,
    endDate: horizonYears < rawYears ? wlthAddMonthsClamped(startDate, horizonMonths) : endDate,
    horizonYears,
    horizonMonths,
    baseAge: inp.startAge
  };
};

const dateForPeriod = (startDate: Date, frequency: ContributionFrequency, periodIndex: number, elapsedYears: number): Date => {
  if (frequency === 'monthly') return wlthAddMonthsClamped(startDate, periodIndex);
  if (frequency === 'yearly') return wlthAddMonthsClamped(startDate, periodIndex * 12);
  // Align weekly (52/yr) and bi-weekly (26/yr) dates to exact calendar years so long horizons never drift 2+ months early
  if (Math.abs(elapsedYears - Math.round(elapsedYears)) < 1e-6) {
    return wlthAddMonthsClamped(startDate, Math.round(elapsedYears) * 12);
  }
  const wholeYears = Math.floor(elapsedYears);
  const yearStart = wlthAddMonthsClamped(startDate, wholeYears * 12);
  const nextYearStart = wlthAddMonthsClamped(startDate, (wholeYears + 1) * 12);
  const spanDays = Math.round(
    (Date.UTC(nextYearStart.getFullYear(), nextYearStart.getMonth(), nextYearStart.getDate()) -
      Date.UTC(yearStart.getFullYear(), yearStart.getMonth(), yearStart.getDate())) /
      86_400_000
  );
  const frac = elapsedYears - wholeYears;
  return addDays(yearStart, Math.round(frac * spanDays));
};

/** Resolves the 1-based target period and start/end timing for a one-time boost deposit. */
export const resolveOneTimeBoostPlacement = (
  inp: WealthInputs,
  startDate: Date,
  endDate: Date,
  p: number,
  fullPeriods: number,
  stubFraction: number,
  hasStub: boolean,
  totalPeriods: number
): { period: number; atStart: boolean } => {
  if (inp.oneTimeBoost <= 0 || totalPeriods <= 0) {
    return { period: -1, atStart: true };
  }
  if (!inp.oneTimeBoostDate) {
    return { period: 1, atStart: true };
  }
  const boostDt = wlthParseDate(inp.oneTimeBoostDate, startDate);
  if (boostDt.getTime() <= startDate.getTime()) {
    return { period: 1, atStart: true };
  }
  if (boostDt.getTime() === endDate.getTime()) {
    return { period: totalPeriods, atStart: false };
  }
  if (boostDt.getTime() < endDate.getTime()) {
    const boostYears = diffYearsExact(startDate, boostDt);
    const pos = boostYears * p;
    const idx = Math.floor(pos + 1e-9);
    const frac = pos - idx;
    const isInStub = hasStub && idx >= fullPeriods;
    const halfThreshold = isInStub ? stubFraction * 0.5 : 0.5;
    if (frac < halfThreshold && idx < totalPeriods) {
      return { period: wlthClamp(idx + 1, 1, totalPeriods), atStart: true };
    }
    return { period: wlthClamp(idx + 1, 1, totalPeriods), atStart: false };
  }
  return { period: -1, atStart: true };
};

/**
 * Runs a single deterministic period-by-period compounding simulation.
 * Optionally overrides return rate, fee rate, or baseAge (used for HYSA, cash, zero-fee twin, and >95 delayed runs).
 */
export const runSimulation = (
  rawInputs: WealthInputs,
  overrides?: {
    annualReturn?: number;
    feeRate?: number;
    skipFeeTwin?: boolean;
    baseAgeOverride?: number;
  }
): SimulationResult => {
  const inp = wlthSanitizeInputs(rawInputs);
  const { startDate, endDate, horizonYears, horizonMonths, baseAge: resolvedBaseAge } = resolveHorizon(inp);
  const baseAge = overrides?.baseAgeOverride ?? resolvedBaseAge;
  const freq = WLTH_FREQUENCIES[inp.frequency];
  const p = freq.perYear;

  const nominalPct = overrides?.annualReturn ?? inp.annualReturn;
  const feePct = overrides?.feeRate ?? inp.feeRate;
  const netNominalDec = Math.max(-0.99, (nominalPct - feePct) / 100);
  const ear = computeEffectiveAnnualRate(netNominalDec, inp.compounding);
  const inflationDec = inp.inflationRate / 100;
  const realEar = (1 + ear) / (1 + inflationDec) - 1;
  const periodRate = effectivePeriodRate(ear, p);

  const doublingYears = ear > 1e-6 ? Math.log(2) / Math.log(1 + ear) : Infinity;

  const effectiveAgeSteps = getEffectiveAgeMilestones(inp, horizonYears, baseAge);
  const hasActiveAgeStep = effectiveAgeSteps.some((m) => m.amount > 0);

  const hasScheduledDeposits =
    inp.startingSum > 0 ||
    inp.contributionAmount > 0 ||
    inp.annualLumpSum > 0 ||
    inp.oneTimeBoost > 0 ||
    hasActiveAgeStep ||
    (inp.intervalStepEnabled && inp.intervalStepAmount > 0 && horizonYears > inp.intervalStepYears);

  if (horizonYears <= 0 || !hasScheduledDeposits) {
    const startBal = inp.startingSum;
    return {
      rows: [],
      years: [],
      periodsPerYear: p,
      totalPeriods: 0,
      horizonYears,
      horizonMonths,
      startDate,
      endDate,
      startingSum: startBal,
      totalContributions: 0,
      totalInvested: startBal,
      totalGrowth: 0,
      endingBalance: startBal,
      realEndingBalance: startBal,
      realTotalGrowth: 0,
      totalFeeDrag: 0,
      growthMultiplier: startBal > 0 ? 1 : 0,
      growthSharePct: 0,
      effectiveAnnualReturn: ear * 100,
      realEffectiveAnnualReturn: realEar * 100,
      doublingYears,
      annualSafeWithdrawal: startBal * (inp.safeWithdrawalRate / 100),
      monthlySafeWithdrawal: (startBal * (inp.safeWithdrawalRate / 100)) / 12,
      realAnnualSafeWithdrawal: startBal * (inp.safeWithdrawalRate / 100),
      realMonthlySafeWithdrawal: (startBal * (inp.safeWithdrawalRate / 100)) / 12
    };
  }

  // Exact period count + optional fractional trailing stub
  const exactTotalPeriods = horizonYears * p;
  const fullPeriods = Math.floor(exactTotalPeriods + 1e-9);
  const stubFraction = exactTotalPeriods - fullPeriods;
  const hasStub = stubFraction > 1e-4;
  const totalPeriods = fullPeriods + (hasStub ? 1 : 0);

  // Resolve one-time boost target period (1-based) and whether it lands at start vs end of that period
  const boostPlacement = resolveOneTimeBoostPlacement(
    inp,
    startDate,
    endDate,
    p,
    fullPeriods,
    stubFraction,
    hasStub,
    totalPeriods
  );
  const oneTimePeriod = boostPlacement.period;
  const oneTimeBoostAtStart = boostPlacement.atStart;

  // Optional zero-fee twin simulation for exact fee drag attribution
  const trackFees = !overrides?.skipFeeTwin && feePct > 1e-6;
  const grossNominalDec = Math.max(-0.99, nominalPct / 100);
  const grossEar = computeEffectiveAnnualRate(grossNominalDec, inp.compounding);
  const grossPeriodRate = effectivePeriodRate(grossEar, p);

  let balance = inp.startingSum;
  let prevRealBalance = inp.startingSum;
  let grossBalance = inp.startingSum;
  let cumulativeContributed = inp.startingSum;
  let cumulativeGrowth = 0;
  let realCumulativeContributed = inp.startingSum;
  let prevFeeGap = 0;

  const rows: PeriodRow[] = [];
  const years: YearlyRow[] = [];

  // Yearly accumulator
  let curYear = 1;
  let yrStartBalance = inp.startingSum;
  let yrContributed = 0;
  let yrRealContributed = 0;
  let yrRegular = 0;
  let yrExtra = 0;
  let yrGrowth = 0;
  let yrRealGrowth = 0;
  let yrFeeDrag = 0;

  for (let n = 1; n <= totalPeriods; n++) {
    const isStub = hasStub && n === totalPeriods;
    const periodFrac = isStub ? stubFraction : 1;
    const yearIdx = Math.floor((n - 1) / p) + 1;
    const periodInYear = ((n - 1) % p) + 1;
    const elapsedYears = isStub ? horizonYears : n / p;

    // Reset yearly accumulator when advancing into a new year
    if (yearIdx !== curYear) {
      curYear = yearIdx;
      yrStartBalance = balance;
      yrContributed = 0;
      yrRealContributed = 0;
      yrRegular = 0;
      yrExtra = 0;
      yrGrowth = 0;
      yrRealGrowth = 0;
      yrFeeDrag = 0;
    }

    const regularContrib =
      isStub && inp.contributionTiming !== 'start' ? 0 : recurringContributionAt(inp, yearIdx, baseAge);

    let lumpContrib = 0;
    if (inp.annualLumpSum > 0) {
      if (inp.lumpSumTiming === 'start' && periodInYear === 1) {
        lumpContrib += inp.annualLumpSum;
      } else if (inp.lumpSumTiming === 'end' && !isStub && periodInYear === p) {
        lumpContrib += inp.annualLumpSum;
      }
    }

    const boostContrib = n === oneTimePeriod ? inp.oneTimeBoost : 0;
    const extraContrib = lumpContrib + boostContrib;
    const totalContrib = regularContrib + extraContrib;

    const rStep = isStub ? Math.pow(1 + ear, periodFrac / p) - 1 : periodRate;
    const rGrossStep = isStub ? Math.pow(1 + grossEar, periodFrac / p) - 1 : grossPeriodRate;

    // Respect each deposit stream's own timing independently (regular vs yearly bonus vs dated boost)
    const startDeposits =
      (inp.contributionTiming === 'start' ? regularContrib : 0) +
      (inp.lumpSumTiming === 'start' ? lumpContrib : 0) +
      (oneTimeBoostAtStart ? boostContrib : 0);
    const endDeposits = totalContrib - startDeposits;

    const preGrowthBal = balance + startDeposits;
    const growth = preGrowthBal * rStep;
    balance = preGrowthBal + growth + endDeposits;
    if (trackFees) {
      const preGross = grossBalance + startDeposits;
      grossBalance = preGross * (1 + rGrossStep) + endDeposits;
    }

    const feeGap = trackFees ? Math.max(0, grossBalance - balance) : 0;
    const periodFeeDrag = trackFees ? Math.max(0, feeGap - prevFeeGap) : 0;
    prevFeeGap = feeGap;

    cumulativeContributed += totalContrib;
    cumulativeGrowth += growth;

    const deflator = Math.pow(1 + inflationDec, elapsedYears);
    const startDeflator = Math.pow(1 + inflationDec, Math.max(0, elapsedYears - periodFrac / p));
    const realBalance = balance / deflator;
    const realContribution = startDeposits / startDeflator + endDeposits / deflator;
    const realGrowth = realBalance - prevRealBalance - realContribution;
    prevRealBalance = realBalance;
    realCumulativeContributed += realContribution;

    const dt = isStub ? endDate : dateForPeriod(startDate, inp.frequency, n, elapsedYears);
    const age = baseAge + elapsedYears;

    rows.push({
      n,
      year: yearIdx,
      date: dt,
      age,
      elapsedYears,
      contribution: totalContrib,
      realContribution,
      regularContribution: regularContrib,
      extraContribution: extraContrib,
      growth,
      realGrowth,
      feeDrag: periodFeeDrag,
      balance,
      realBalance,
      cumulativeContributed,
      cumulativeGrowth,
      realCumulativeContributed
    });

    yrContributed += totalContrib;
    yrRealContributed += realContribution;
    yrRegular += regularContrib;
    yrExtra += extraContrib;
    yrGrowth += growth;
    yrRealGrowth += realGrowth;
    yrFeeDrag += periodFeeDrag;

    const isYearEnd = periodInYear === p || n === totalPeriods;
    if (isYearEnd) {
      const growthShare = balance > 0 ? Math.max(0, cumulativeGrowth / balance) : 0;
      years.push({
        year: yearIdx,
        calendarYear: dt.getFullYear(),
        age: Math.round(age * 10) / 10,
        endDate: dt,
        elapsedYears,
        startBalance: yrStartBalance,
        contributed: yrContributed,
        realContributed: yrRealContributed,
        regularContributed: yrRegular,
        extraContributed: yrExtra,
        growth: yrGrowth,
        realGrowth: yrRealGrowth,
        feeDrag: yrFeeDrag,
        endBalance: balance,
        realEndBalance: realBalance,
        cumulativeContributed,
        realCumulativeContributed,
        cumulativeGrowth,
        realCumulativeGrowth: realBalance - realCumulativeContributed,
        growthExceedsContribution: yrGrowth > yrContributed && yrGrowth > 0,
        growthShare
      });
    }
  }

  const totalContributions = Math.max(0, cumulativeContributed - inp.startingSum);
  const totalInvested = cumulativeContributed;
  const endingBalance = balance;
  const totalGrowth = endingBalance - totalInvested;
  const finalDeflator = Math.pow(1 + inflationDec, horizonYears);
  const realEndingBalance = endingBalance / finalDeflator;
  const realTotalGrowth = realEndingBalance - realCumulativeContributed;
  const totalFeeDrag = trackFees ? Math.max(0, grossBalance - endingBalance) : 0;
  // Under negative returns, a shrinking cumulative fee gap causes clamped per-period positive deltas to
  // exceed totalFeeDrag; scale rows & years proportionally so every period remains >= 0 and sums exactly to totalFeeDrag.
  if (trackFees && rows.length > 0) {
    const rawFeeSum = rows.reduce((s, r) => s + r.feeDrag, 0);
    if (rawFeeSum > totalFeeDrag + 1e-6) {
      const feeScale = rawFeeSum > 0 ? totalFeeDrag / rawFeeSum : 0;
      for (const r of rows) r.feeDrag *= feeScale;
      for (const y of years) y.feeDrag *= feeScale;
    }
  }
  const growthMultiplier = totalInvested > 0 ? endingBalance / totalInvested : 0;
  const growthSharePct = endingBalance > 0 ? (totalGrowth / endingBalance) * 100 : 0;

  const swrDec = inp.safeWithdrawalRate / 100;
  const annualSafeWithdrawal = endingBalance * swrDec;
  const monthlySafeWithdrawal = annualSafeWithdrawal / 12;
  const realAnnualSafeWithdrawal = realEndingBalance * swrDec;
  const realMonthlySafeWithdrawal = realAnnualSafeWithdrawal / 12;

  return {
    rows,
    years,
    periodsPerYear: p,
    totalPeriods,
    horizonYears,
    horizonMonths,
    startDate,
    endDate,
    startingSum: inp.startingSum,
    totalContributions,
    totalInvested,
    totalGrowth,
    endingBalance,
    realEndingBalance,
    realTotalGrowth,
    totalFeeDrag,
    growthMultiplier,
    growthSharePct,
    effectiveAnnualReturn: ear * 100,
    realEffectiveAnnualReturn: realEar * 100,
    doublingYears,
    annualSafeWithdrawal,
    monthlySafeWithdrawal,
    realAnnualSafeWithdrawal,
    realMonthlySafeWithdrawal
  };
};

/** Full wealth analysis: user plan, 4% HYSA baseline, 0% Cash baseline, and contextual notes. */
export const analyzeWealth = (rawInputs: Partial<WealthInputs>): WealthAnalysis => {
  const inputs = wlthSanitizeInputs(rawInputs);
  const plan = runSimulation(inputs);
  const hysaBaseline = runSimulation(inputs, { annualReturn: WLTH_HYSA_BENCHMARK_RATE, feeRate: 0, skipFeeTwin: true });
  const cashBaseline = runSimulation(inputs, { annualReturn: 0, feeRate: 0, skipFeeTwin: true });

  const freq = WLTH_FREQUENCIES[inputs.frequency];
  const annualContribution = inputs.contributionAmount * freq.perYear;
  const monthlyEquivalent = annualContribution / 12;
  const dailyEquivalent = annualContribution / 365.25;

  const hasStepUps =
    inputs.annualEscalation > 0 ||
    (inputs.ageStepEnabled && inputs.ageStepMilestones.length > 0) ||
    (inputs.intervalStepEnabled && inputs.intervalStepAmount > 0);

  const baseAgeResolved = resolveHorizon(inputs).baseAge;
  const hasPlan = plan.horizonYears > 0 && plan.totalInvested > 0;

  const flatBaseline = hasStepUps && hasPlan
    ? runSimulation(
        { ...inputs, annualEscalation: 0, ageStepEnabled: false, intervalStepEnabled: false },
        { skipFeeTwin: true }
      )
    : null;
  const stepUpAdvantage = flatBaseline ? plan.endingBalance - flatBaseline.endingBalance : 0;
  const realStepUpAdvantage = flatBaseline ? plan.realEndingBalance - flatBaseline.realEndingBalance : 0;
  const fullPeriods = Math.floor(plan.horizonYears * plan.periodsPerYear + 1e-9);
  const activePeriodCount = inputs.contributionTiming === 'start' ? plan.totalPeriods : fullPeriods;
  const lastActiveYearIdx = activePeriodCount > 0 ? Math.floor((activePeriodCount - 1) / plan.periodsPerYear) + 1 : 1;
  const finalRecurringAmount = hasPlan
    ? recurringContributionAt(inputs, lastActiveYearIdx, baseAgeResolved)
    : inputs.contributionAmount;

  const notes: WlthNote[] = [];

  if (plan.horizonYears <= 0) {
    notes.push({
      level: 'error',
      text:
        inputs.mode === 'age'
          ? 'Target age must be greater than your starting age to project compounding growth.'
          : 'End date must be after your start date to project compounding growth.'
    });
  } else if (!hasPlan) {
    if (inputs.oneTimeBoost > 0 && inputs.oneTimeBoostDate) {
      const boostDt = wlthParseDate(inputs.oneTimeBoostDate, plan.startDate);
      if (boostDt.getTime() > plan.endDate.getTime()) {
        notes.push({
          level: 'warn',
          text: 'Your one-time boost date falls after your target horizon, so it is not included in the projected total.'
        });
      }
    }
    notes.push({
      level: 'info',
      text: 'Enter a starting sum or recurring contribution to visualize your compounding trajectory.'
    });
  } else {
    // 90-year horizon cap notice when requested span exceeds 90 years
    const rawRequestedYears =
      inputs.mode === 'age'
        ? Math.max(0, inputs.endAge - inputs.startAge)
        : diffYearsExact(plan.startDate, wlthParseDate(inputs.endDate, plan.endDate));
    if (rawRequestedYears > 90 + 1e-4) {
      const cappedEndAge = Math.round((inputs.startAge + plan.horizonYears) * 10) / 10;
      notes.push({
        level: 'info',
        text:
          inputs.mode === 'age'
            ? `Projections are capped at 90 years (showing Age ${inputs.startAge} → Age ${cappedEndAge}).`
            : `Projections are capped at 90 years (showing through ${plan.endDate.getFullYear()}).`
      });
    }
    // High-fee warning with 1-click low-cost ETF optimization
    if (inputs.feeRate >= 0.4 && plan.totalFeeDrag >= 1000) {
      const cfg = WLTH_CURRENCIES[inputs.currency];
      const dragFormatted = `${cfg.symbol}${Math.round(plan.totalFeeDrag).toLocaleString(cfg.locale)}`;
      const realFeeDrag =
        inputs.showRealDollars && inputs.inflationRate > 0
          ? plan.totalFeeDrag / Math.pow(1 + inputs.inflationRate / 100, plan.horizonYears)
          : plan.totalFeeDrag;
      const realDragFormatted = `${cfg.symbol}${Math.round(realFeeDrag).toLocaleString(cfg.locale)}`;
      const dragCopy =
        inputs.showRealDollars && inputs.inflationRate > 0
          ? `${realDragFormatted} in today's dollars (${dragFormatted} nominal)`
          : dragFormatted;
      notes.push({
        level: 'warn',
        text: `A ${inputs.feeRate.toFixed(2)}% annual fee reduces your ending portfolio by ${dragCopy} over ${formatYearsShort(
          plan.horizonYears
        )}.`,
        action: {
          label: 'Switch to 0.03% ETF',
          patch: { feeRate: 0.03 },
          toast: 'Expense ratio set to 0.03% (broad S&P 500 index ETF)'
        }
      });
    }

    // Optimistic return realism nudge
    if (inputs.annualReturn > 14) {
      notes.push({
        level: 'warn',
        text: `A ${inputs.annualReturn.toFixed(
          1
        )}% annual return is significantly above the S&P 500 historical average (~10.2% nominal). Consider stress-testing in the Market Scenarios tab.`,
        action: {
          label: 'Use S&P 500 (10.2%)',
          patch: { annualReturn: 10.2 },
          toast: 'Return rate set to S&P 500 historical average (10.2%)'
        }
      });
    }

    // Out-of-range one-time boost date notice
    if (inputs.oneTimeBoost > 0 && inputs.oneTimeBoostDate) {
      const boostDt = wlthParseDate(inputs.oneTimeBoostDate, plan.startDate);
      if (boostDt.getTime() > plan.endDate.getTime()) {
        notes.push({
          level: 'warn',
          text: 'Your one-time boost date falls after your target horizon, so it is not included in the projected total.'
        });
      }
    }

    // First 100K vs 1M acceleration insight when applicable (respects active Nominal / Today's Dollars lens)
    const sym = WLTH_CURRENCIES[inputs.currency].symbol;
    const balOf = (r: PeriodRow) => (inputs.showRealDollars ? r.realBalance : r.balance);
    const first100k = plan.rows.find((r) => balOf(r) >= 100_000);
    const first1m = plan.rows.find((r) => balOf(r) >= 1_000_000);
    const first2m = plan.rows.find((r) => balOf(r) >= 2_000_000);
    if (first100k && first1m && first2m && inputs.startingSum < 50_000) {
      const t100k = first100k.elapsedYears;
      const t1mTo2m = Math.max(0.1, first2m.elapsedYears - first1m.elapsedYears);
      if (t1mTo2m < t100k) {
        notes.push({
          level: 'info',
          text: `Compounding snowball: your first ${sym}100k takes ${t100k.toFixed(1)} yrs, while growing from ${sym}1M to ${sym}2M takes just ${t1mTo2m.toFixed(1)} yrs${
            inputs.showRealDollars ? " (in today's dollars)" : ''
          }.`
        });
      }
    }
  }

  return {
    inputs,
    plan,
    hysaBaseline,
    cashBaseline,
    advantageOverHysa: plan.endingBalance - hysaBaseline.endingBalance,
    advantageOverCash: plan.endingBalance - cashBaseline.endingBalance,
    stepUpAdvantage,
    realStepUpAdvantage,
    finalRecurringAmount,
    hasStepUps,
    annualContribution,
    monthlyEquivalent,
    dailyEquivalent,
    hasPlan,
    notes
  };
};

// ---------------------------------------------------------------------------
// URL query serialization (100% client-side shareable links)
// ---------------------------------------------------------------------------

export const wlthSerializeUrlInputs = (inp: WealthInputs): string => {
  const p = new URLSearchParams();
  p.set('cur', inp.currency);
  p.set('mode', inp.mode);
  if (inp.mode === 'age') {
    p.set('age', String(inp.startAge));
    p.set('to', String(inp.endAge));
    if (inp.oneTimeBoost > 0 && inp.oneTimeBoostDate) p.set('start', inp.startDate);
  } else {
    p.set('start', inp.startDate);
    p.set('end', inp.endDate);
    if (inp.ageStepEnabled) p.set('age', String(inp.startAge));
  }
  p.set('init', String(wlthRound2(inp.startingSum)));
  p.set('contrib', String(wlthRound2(inp.contributionAmount)));
  p.set('freq', inp.frequency);
  p.set('ret', String(wlthRound2(inp.annualReturn)));
  if (Math.abs(inp.inflationRate - WLTH_DEFAULT_INPUTS.inflationRate) > 1e-4) p.set('inf', String(wlthRound2(inp.inflationRate)));
  if (Math.abs(inp.feeRate - WLTH_DEFAULT_INPUTS.feeRate) > 1e-4) p.set('fee', String(wlthRound2(inp.feeRate)));
  if (inp.annualEscalation > 0) p.set('esc', String(wlthRound2(inp.annualEscalation)));
  if (inp.ageStepEnabled && inp.ageStepMilestones.length > 0) {
    const encoded = inp.ageStepMilestones
      .slice()
      .sort((a, b) => a.age - b.age)
      .map((m) => `${wlthRound2(m.age)}:${wlthRound2(m.amount)}`)
      .join(',');
    p.set('ageSteps', encoded);
  }
  if (inp.intervalStepEnabled && inp.intervalStepAmount > 0) {
    p.set('stepYrs', String(inp.intervalStepYears));
    p.set('stepAmt', String(wlthRound2(inp.intervalStepAmount)));
  }
  if (inp.annualLumpSum > 0) {
    p.set('lump', String(wlthRound2(inp.annualLumpSum)));
    if (inp.lumpSumTiming !== 'end') p.set('lumpAt', inp.lumpSumTiming);
  }
  if (inp.oneTimeBoost > 0) {
    p.set('boost', String(wlthRound2(inp.oneTimeBoost)));
    if (inp.oneTimeBoostDate) p.set('boostDate', inp.oneTimeBoostDate);
  }
  if (inp.compounding !== 'effective') p.set('comp', inp.compounding);
  if (inp.contributionTiming !== 'end') p.set('timing', inp.contributionTiming);
  if (Math.abs(inp.safeWithdrawalRate - WLTH_DEFAULT_INPUTS.safeWithdrawalRate) > 1e-4) {
    p.set('swr', String(wlthRound2(inp.safeWithdrawalRate)));
  }
  if (inp.showRealDollars) p.set('real', '1');
  return `?${p.toString()}`;
};

export const wlthParseUrlInputs = (search: string): Partial<WealthInputs> | null => {
  if (!search || search === '?') return null;
  const p = new URLSearchParams(search);
  const keys = ['cur', 'mode', 'age', 'to', 'start', 'end', 'init', 'contrib', 'freq', 'ret'];
  if (!keys.some((k) => p.has(k))) return null;

  const out: Partial<WealthInputs> = {};
  const cur = p.get('cur');
  if (cur && WLTH_VALID_CURRENCIES.has(cur as CurrencyCode)) out.currency = cur as CurrencyCode;
  const mode = p.get('mode');
  if (mode && WLTH_VALID_MODES.has(mode as HorizonMode)) out.mode = mode as HorizonMode;
  if (p.has('age')) out.startAge = parseFloat(p.get('age')!);
  if (p.has('to')) out.endAge = parseFloat(p.get('to')!);
  if (p.has('start')) out.startDate = p.get('start')!;
  if (p.has('end')) out.endDate = p.get('end')!;
  if (p.has('init')) out.startingSum = parseFloat(p.get('init')!);
  if (p.has('contrib')) out.contributionAmount = parseFloat(p.get('contrib')!);
  const freq = p.get('freq');
  if (freq && WLTH_VALID_FREQS.has(freq as ContributionFrequency)) out.frequency = freq as ContributionFrequency;
  if (p.has('ret')) out.annualReturn = parseFloat(p.get('ret')!);
  if (p.has('inf')) out.inflationRate = parseFloat(p.get('inf')!);
  if (p.has('fee')) out.feeRate = parseFloat(p.get('fee')!);
  if (p.has('esc')) out.annualEscalation = parseFloat(p.get('esc')!);
  if (p.has('ageSteps')) {
    const rawSteps = p.get('ageSteps')!;
    const parsedSteps: AgeStepMilestone[] = [];
    for (const pair of rawSteps.split(',')) {
      const [ageStr, amtStr] = pair.split(':');
      const age = parseFloat(ageStr || '');
      const amount = parseFloat(amtStr || '');
      if (Number.isFinite(age) && Number.isFinite(amount)) {
        parsedSteps.push({ age, amount });
      }
    }
    if (parsedSteps.length > 0) {
      out.ageStepEnabled = true;
      out.ageStepMilestones = parsedSteps;
    }
  }
  if (p.has('stepAmt') || p.has('stepYrs')) {
    const amt = parseFloat(p.get('stepAmt') || '0');
    const yrs = parseFloat(p.get('stepYrs') || '2');
    if (Number.isFinite(amt) && amt > 0) {
      out.intervalStepEnabled = true;
      out.intervalStepAmount = amt;
      if (Number.isFinite(yrs) && yrs >= 1) out.intervalStepYears = yrs;
    }
  }
  if (p.has('lump')) out.annualLumpSum = parseFloat(p.get('lump')!);
  const lumpAt = p.get('lumpAt');
  if (lumpAt && WLTH_VALID_TIMING.has(lumpAt as TimingMode)) out.lumpSumTiming = lumpAt as TimingMode;
  if (p.has('boost')) out.oneTimeBoost = parseFloat(p.get('boost')!);
  if (p.has('boostDate')) out.oneTimeBoostDate = p.get('boostDate')!;
  const comp = p.get('comp');
  if (comp && WLTH_VALID_COMPOUNDING.has(comp as CompoundingMethod)) out.compounding = comp as CompoundingMethod;
  const timing = p.get('timing');
  if (timing && WLTH_VALID_TIMING.has(timing as TimingMode)) out.contributionTiming = timing as TimingMode;
  if (p.has('swr')) out.safeWithdrawalRate = parseFloat(p.get('swr')!);
  if (p.get('real') === '1' || p.get('real') === 'true') out.showRealDollars = true;

  return out;
};
