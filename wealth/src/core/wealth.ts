/**
 * TrueWealth — Pure financial calculation engine.
 * Zero DOM dependencies, deterministic math, microsecond simulation.
 */

import {
  CURRENCIES,
  DEFAULT_AGE_MILESTONES,
  DEFAULT_INPUTS,
  FREQUENCIES,
  HYSA_BENCHMARK_RATE,
  defaultEndDate,
  defaultStartDate
} from './presets.js';
import {
  AgeStepMilestone,
  CompoundingMethod,
  ContributionFrequency,
  CurrencyCode,
  HorizonMode,
  Note,
  PeriodRow,
  SimulationResult,
  TimingMode,
  WealthAnalysis,
  WealthInputs,
  YearlyRow
} from './types.js';

export const clamp = (v: number, min: number, max: number): number => Math.min(max, Math.max(min, v));

export const round2 = (n: number): number => Math.round((n + Number.EPSILON) * 100) / 100;

/** Parses YYYY-MM-DD as a local calendar Date without UTC timezone drift. */
export const parseDate = (iso: string | undefined, fallback?: Date): Date => {
  if (iso && /^\d{4}-\d{2}-\d{2}$/.test(iso)) {
    const [y, m, d] = iso.split('-').map(Number);
    if (y && m && d) {
      const dt = new Date(y, m - 1, d);
      if (!Number.isNaN(dt.getTime())) return dt;
    }
  }
  if (fallback) return new Date(fallback.getFullYear(), fallback.getMonth(), fallback.getDate());
  const now = new Date();
  return new Date(now.getFullYear(), now.getMonth(), 1);
};

/** Adds whole months clamping the day to the target month's end (e.g. Jan 31 + 1m -> Feb 28). */
export const addMonthsClamped = (date: Date, months: number): Date => {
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
 * Computes exact calendar years between two local dates.
 * Exact anniversaries (e.g. 2026-12-01 to 2073-12-01) return exact integers (47).
 */
export const diffYearsExact = (start: Date, end: Date): number => {
  if (end.getTime() <= start.getTime()) return 0;
  let wholeYears = end.getFullYear() - start.getFullYear();
  const anniv = addMonthsClamped(start, wholeYears * 12);
  if (anniv.getTime() > end.getTime()) {
    wholeYears -= 1;
  }
  const prevAnniv = addMonthsClamped(start, wholeYears * 12);
  const nextAnniv = addMonthsClamped(start, (wholeYears + 1) * 12);
  const spanMs = Math.max(1, nextAnniv.getTime() - prevAnniv.getTime());
  const remMs = Math.max(0, end.getTime() - prevAnniv.getTime());
  return wholeYears + remMs / spanMs;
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

const VALID_CURRENCIES = new Set<CurrencyCode>(['USD', 'CAD', 'GBP', 'EUR', 'AUD']);
const VALID_MODES = new Set<HorizonMode>(['age', 'date']);
const VALID_FREQS = new Set<ContributionFrequency>(['weekly', 'bi-weekly', 'monthly', 'yearly']);
const VALID_COMPOUNDING = new Set<CompoundingMethod>(['effective', 'monthly', 'quarterly', 'daily']);
const VALID_TIMING = new Set<TimingMode>(['start', 'end']);

const numOr = (v: unknown, fallback: number): number => {
  const n = typeof v === 'number' ? v : typeof v === 'string' ? parseFloat(v) : NaN;
  return Number.isFinite(n) ? n : fallback;
};

/** Sanitizes an array of AgeStepMilestone entries while preserving user row order for smooth typing. */
export const sanitizeAgeMilestones = (raw: unknown): AgeStepMilestone[] => {
  if (!Array.isArray(raw)) {
    return DEFAULT_AGE_MILESTONES.map((m) => ({ ...m }));
  }
  const cleaned: AgeStepMilestone[] = [];
  for (const item of raw.slice(0, 12)) {
    if (!item || typeof item !== 'object') continue;
    const obj = item as Partial<AgeStepMilestone>;
    const age = clamp(Math.round(numOr(obj.age, 25) * 10) / 10, 0, 105);
    const amount = clamp(round2(numOr(obj.amount, 0)), 0, 10_000_000);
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
        yearsSinceBase = Math.max(0, currentAge - m.age);
      }
    }
  }

  if (inp.intervalStepEnabled && inp.intervalStepYears >= 1 && inp.intervalStepAmount > 0) {
    const steps = Math.floor((yearsSinceBase + 1e-9) / inp.intervalStepYears);
    activeBase += steps * inp.intervalStepAmount;
  }

  if (inp.annualEscalation > 0) {
    activeBase *= Math.pow(1 + inp.annualEscalation / 100, elapsedStart);
  }

  return Math.max(0, activeBase);
};

/** Sanitizes and bounds partial/untrusted inputs into a clean WealthInputs object. */
export const sanitizeInputs = (raw: Partial<WealthInputs> = {}): WealthInputs => {
  const currency: CurrencyCode =
    raw.currency && VALID_CURRENCIES.has(raw.currency) ? raw.currency : DEFAULT_INPUTS.currency;
  const mode: HorizonMode = raw.mode && VALID_MODES.has(raw.mode) ? raw.mode : DEFAULT_INPUTS.mode;
  const frequency: ContributionFrequency =
    raw.frequency && VALID_FREQS.has(raw.frequency) ? raw.frequency : DEFAULT_INPUTS.frequency;
  const compounding: CompoundingMethod =
    raw.compounding && VALID_COMPOUNDING.has(raw.compounding) ? raw.compounding : DEFAULT_INPUTS.compounding;
  const lumpSumTiming: TimingMode =
    raw.lumpSumTiming && VALID_TIMING.has(raw.lumpSumTiming) ? raw.lumpSumTiming : DEFAULT_INPUTS.lumpSumTiming;
  const contributionTiming: TimingMode =
    raw.contributionTiming && VALID_TIMING.has(raw.contributionTiming)
      ? raw.contributionTiming
      : DEFAULT_INPUTS.contributionTiming;

  const startAge = clamp(Math.round(numOr(raw.startAge, DEFAULT_INPUTS.startAge) * 10) / 10, 0, 95);
  const endAge = clamp(Math.round(numOr(raw.endAge, DEFAULT_INPUTS.endAge) * 10) / 10, 1, 110);

  const startDateObj = parseDate(raw.startDate || defaultStartDate());
  const startDate = toIsoDate(startDateObj);
  const fallbackEnd = defaultEndDate(Math.max(1, Math.round(endAge - startAge) || 40), startDateObj);
  const endDateObj = parseDate(raw.endDate || fallbackEnd);
  const endDate = toIsoDate(endDateObj);

  const oneTimeBoostDate =
    raw.oneTimeBoostDate && /^\d{4}-\d{2}-\d{2}$/.test(raw.oneTimeBoostDate) ? raw.oneTimeBoostDate : '';

  return {
    currency,
    mode,
    startAge,
    endAge,
    startDate,
    endDate,
    startingSum: clamp(numOr(raw.startingSum, DEFAULT_INPUTS.startingSum), 0, 1_000_000_000),
    contributionAmount: clamp(numOr(raw.contributionAmount, DEFAULT_INPUTS.contributionAmount), 0, 10_000_000),
    frequency,
    annualReturn: clamp(numOr(raw.annualReturn, DEFAULT_INPUTS.annualReturn), -20, 40),
    inflationRate: clamp(numOr(raw.inflationRate, DEFAULT_INPUTS.inflationRate), 0, 15),
    feeRate: clamp(numOr(raw.feeRate, DEFAULT_INPUTS.feeRate), 0, 5),
    annualEscalation: clamp(numOr(raw.annualEscalation, DEFAULT_INPUTS.annualEscalation), 0, 25),
    ageStepEnabled: Boolean(raw.ageStepEnabled),
    ageStepMilestones: sanitizeAgeMilestones(raw.ageStepMilestones),
    intervalStepEnabled: Boolean(raw.intervalStepEnabled),
    intervalStepYears: clamp(Math.round(numOr(raw.intervalStepYears, DEFAULT_INPUTS.intervalStepYears)), 1, 30),
    intervalStepAmount: clamp(numOr(raw.intervalStepAmount, DEFAULT_INPUTS.intervalStepAmount), 0, 1_000_000),
    annualLumpSum: clamp(numOr(raw.annualLumpSum, DEFAULT_INPUTS.annualLumpSum), 0, 10_000_000),
    lumpSumTiming,
    oneTimeBoost: clamp(numOr(raw.oneTimeBoost, DEFAULT_INPUTS.oneTimeBoost), 0, 100_000_000),
    oneTimeBoostDate,
    compounding,
    contributionTiming,
    safeWithdrawalRate: clamp(numOr(raw.safeWithdrawalRate, DEFAULT_INPUTS.safeWithdrawalRate), 1, 10),
    showRealDollars: Boolean(raw.showRealDollars)
  };
};

/** Resolves effective start date, end date, horizon years, and starting age from inputs. */
export const resolveHorizon = (inp: WealthInputs): {
  startDate: Date;
  endDate: Date;
  horizonYears: number;
  horizonMonths: number;
  baseAge: number;
} => {
  const startDate = parseDate(inp.startDate || defaultStartDate());
  if (inp.mode === 'age') {
    const horizonYears = Math.max(0, clamp(inp.endAge - inp.startAge, 0, 90));
    const horizonMonths = Math.round(horizonYears * 12);
    const endDate = addMonthsClamped(startDate, horizonMonths);
    return {
      startDate,
      endDate,
      horizonYears,
      horizonMonths,
      baseAge: inp.startAge
    };
  }

  const endDate = parseDate(inp.endDate || defaultEndDate(30, startDate));
  const rawYears = diffYearsExact(startDate, endDate);
  const horizonYears = clamp(rawYears, 0, 90);
  const horizonMonths = Math.round(horizonYears * 12);
  return {
    startDate,
    endDate: horizonYears < rawYears ? addMonthsClamped(startDate, horizonMonths) : endDate,
    horizonYears,
    horizonMonths,
    baseAge: inp.startAge
  };
};

const dateForPeriod = (startDate: Date, frequency: ContributionFrequency, periodIndex: number, elapsedYears: number): Date => {
  if (frequency === 'monthly') return addMonthsClamped(startDate, periodIndex);
  if (frequency === 'yearly') return addMonthsClamped(startDate, periodIndex * 12);
  if (frequency === 'bi-weekly') return addDays(startDate, periodIndex * 14);
  if (frequency === 'weekly') return addDays(startDate, periodIndex * 7);
  return addDays(startDate, Math.round(elapsedYears * 365.2425));
};

/**
 * Runs a single deterministic period-by-period compounding simulation.
 * Optionally overrides return rate and fee rate (used for HYSA, cash, and zero-fee twin runs).
 */
export const runSimulation = (
  rawInputs: WealthInputs,
  overrides?: {
    annualReturn?: number;
    feeRate?: number;
    skipFeeTwin?: boolean;
  }
): SimulationResult => {
  const inp = sanitizeInputs(rawInputs);
  const { startDate, endDate, horizonYears, horizonMonths, baseAge } = resolveHorizon(inp);
  const freq = FREQUENCIES[inp.frequency];
  const p = freq.perYear;

  const nominalPct = overrides?.annualReturn ?? inp.annualReturn;
  const feePct = overrides?.feeRate ?? inp.feeRate;
  const netNominalDec = Math.max(-0.99, (nominalPct - feePct) / 100);
  const ear = computeEffectiveAnnualRate(netNominalDec, inp.compounding);
  const inflationDec = inp.inflationRate / 100;
  const realEar = (1 + ear) / (1 + inflationDec) - 1;
  const periodRate = effectivePeriodRate(ear, p);

  const doublingYears = ear > 1e-6 ? Math.log(2) / Math.log(1 + ear) : Infinity;

  const hasScheduledDeposits =
    inp.startingSum > 0 ||
    inp.contributionAmount > 0 ||
    inp.annualLumpSum > 0 ||
    inp.oneTimeBoost > 0 ||
    (inp.ageStepEnabled && inp.ageStepMilestones.some((m) => m.amount > 0)) ||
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

  // Resolve one-time boost target period (1-based), if active and within horizon
  let oneTimePeriod = -1;
  if (inp.oneTimeBoost > 0) {
    if (!inp.oneTimeBoostDate) {
      oneTimePeriod = 1;
    } else {
      const boostDt = parseDate(inp.oneTimeBoostDate, startDate);
      if (boostDt.getTime() <= startDate.getTime()) {
        oneTimePeriod = 1;
      } else if (boostDt.getTime() <= endDate.getTime()) {
        const boostYears = diffYearsExact(startDate, boostDt);
        oneTimePeriod = clamp(Math.ceil(boostYears * p), 1, totalPeriods);
      }
    }
  }

  // Optional zero-fee twin simulation for exact fee drag attribution
  const trackFees = !overrides?.skipFeeTwin && feePct > 1e-6;
  const grossNominalDec = Math.max(-0.99, nominalPct / 100);
  const grossEar = computeEffectiveAnnualRate(grossNominalDec, inp.compounding);
  const grossPeriodRate = effectivePeriodRate(grossEar, p);

  let balance = inp.startingSum;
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
  let yrRegular = 0;
  let yrExtra = 0;
  let yrGrowth = 0;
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
      yrRegular = 0;
      yrExtra = 0;
      yrGrowth = 0;
      yrFeeDrag = 0;
    }

    const regularContrib = isStub ? 0 : recurringContributionAt(inp, yearIdx, baseAge);

    let lumpContrib = 0;
    if (inp.annualLumpSum > 0 && !isStub) {
      if (inp.lumpSumTiming === 'start' && periodInYear === 1) {
        lumpContrib += inp.annualLumpSum;
      } else if (inp.lumpSumTiming === 'end' && periodInYear === p) {
        lumpContrib += inp.annualLumpSum;
      }
    }

    const boostContrib = n === oneTimePeriod ? inp.oneTimeBoost : 0;
    const extraContrib = lumpContrib + boostContrib;
    const totalContrib = regularContrib + extraContrib;

    const rStep = isStub ? Math.pow(1 + ear, periodFrac / p) - 1 : periodRate;
    const rGrossStep = isStub ? Math.pow(1 + grossEar, periodFrac / p) - 1 : grossPeriodRate;

    let growth: number;
    if (inp.contributionTiming === 'start') {
      // Contributions deposited at beginning of period earn return immediately
      const preGrowthBal = balance + totalContrib;
      growth = preGrowthBal * rStep;
      balance = preGrowthBal + growth;
      if (trackFees) {
        const preGross = grossBalance + totalContrib;
        grossBalance = preGross * (1 + rGrossStep);
      }
    } else {
      // Contributions deposited at end of period (ordinary annuity); lumpSumTiming==='start' earns immediately
      const startDeposits = (inp.lumpSumTiming === 'start' ? lumpContrib : 0) + boostContrib;
      const endDeposits = totalContrib - startDeposits;
      const preGrowthBal = balance + startDeposits;
      growth = preGrowthBal * rStep;
      balance = preGrowthBal + growth + endDeposits;
      if (trackFees) {
        const preGross = grossBalance + startDeposits;
        grossBalance = preGross * (1 + rGrossStep) + endDeposits;
      }
    }

    const feeGap = trackFees ? Math.max(0, grossBalance - balance) : 0;
    const periodFeeDrag = Math.max(0, feeGap - prevFeeGap);
    prevFeeGap = feeGap;

    cumulativeContributed += totalContrib;
    cumulativeGrowth += growth;

    const deflator = Math.pow(1 + inflationDec, elapsedYears);
    const realBalance = balance / deflator;
    const contribDeflator =
      inp.contributionTiming === 'start'
        ? Math.pow(1 + inflationDec, Math.max(0, elapsedYears - periodFrac / p))
        : deflator;
    realCumulativeContributed += totalContrib / contribDeflator;

    const dt = isStub ? endDate : dateForPeriod(startDate, inp.frequency, n, elapsedYears);
    const age = baseAge + elapsedYears;

    rows.push({
      n,
      year: yearIdx,
      date: dt,
      age,
      elapsedYears,
      contribution: totalContrib,
      regularContribution: regularContrib,
      extraContribution: extraContrib,
      growth,
      feeDrag: periodFeeDrag,
      balance,
      realBalance,
      cumulativeContributed,
      cumulativeGrowth,
      realCumulativeContributed
    });

    yrContributed += totalContrib;
    yrRegular += regularContrib;
    yrExtra += extraContrib;
    yrGrowth += growth;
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
        regularContributed: yrRegular,
        extraContributed: yrExtra,
        growth: yrGrowth,
        feeDrag: yrFeeDrag,
        endBalance: balance,
        realEndBalance: realBalance,
        cumulativeContributed,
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
  const inputs = sanitizeInputs(rawInputs);
  const plan = runSimulation(inputs);
  const hysaBaseline = runSimulation(inputs, { annualReturn: HYSA_BENCHMARK_RATE, feeRate: 0, skipFeeTwin: true });
  const cashBaseline = runSimulation(inputs, { annualReturn: 0, feeRate: 0, skipFeeTwin: true });

  const freq = FREQUENCIES[inputs.frequency];
  const annualContribution = inputs.contributionAmount * freq.perYear;
  const monthlyEquivalent = annualContribution / 12;
  const dailyEquivalent = annualContribution / 365.25;

  const hasStepUps =
    inputs.annualEscalation > 0 ||
    (inputs.ageStepEnabled && inputs.ageStepMilestones.length > 0) ||
    (inputs.intervalStepEnabled && inputs.intervalStepAmount > 0);

  const hasPlan =
    plan.horizonYears > 0 &&
    (inputs.startingSum > 0 ||
      inputs.contributionAmount > 0 ||
      inputs.annualLumpSum > 0 ||
      inputs.oneTimeBoost > 0 ||
      (inputs.ageStepEnabled && inputs.ageStepMilestones.some((m) => m.amount > 0)) ||
      (inputs.intervalStepEnabled && inputs.intervalStepAmount > 0 && plan.horizonYears > inputs.intervalStepYears));

  const flatBaseline = hasStepUps && hasPlan
    ? runSimulation(
        { ...inputs, annualEscalation: 0, ageStepEnabled: false, intervalStepEnabled: false },
        { skipFeeTwin: true }
      )
    : null;
  const stepUpAdvantage = flatBaseline ? plan.endingBalance - flatBaseline.endingBalance : 0;
  const realStepUpAdvantage = flatBaseline ? plan.realEndingBalance - flatBaseline.realEndingBalance : 0;
  const lastYearIdx = Math.max(1, plan.years.length || Math.ceil(plan.horizonYears));
  const finalRecurringAmount = hasPlan
    ? recurringContributionAt(inputs, lastYearIdx, resolveHorizon(inputs).baseAge)
    : inputs.contributionAmount;

  const notes: Note[] = [];

  if (plan.horizonYears <= 0) {
    notes.push({
      level: 'error',
      text:
        inputs.mode === 'age'
          ? 'Target age must be greater than your starting age to project compounding growth.'
          : 'End date must be after your start date to project compounding growth.'
    });
  } else if (!hasPlan) {
    notes.push({
      level: 'info',
      text: 'Enter a starting sum or recurring contribution to visualize your compounding trajectory.'
    });
  } else {
    // High-fee warning with 1-click low-cost ETF optimization
    if (inputs.feeRate >= 0.4 && plan.totalFeeDrag >= 1000) {
      const sym = CURRENCIES[inputs.currency].symbol;
      const dragFormatted = `${sym}${Math.round(plan.totalFeeDrag).toLocaleString('en-US')}`;
      notes.push({
        level: 'warn',
        text: `A ${inputs.feeRate.toFixed(2)}% annual fee reduces your ending portfolio by ${dragFormatted} over ${plan.horizonYears.toFixed(
          plan.horizonYears % 1 === 0 ? 0 : 1
        )} years.`,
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
      const boostDt = parseDate(inputs.oneTimeBoostDate, plan.startDate);
      if (boostDt.getTime() > plan.endDate.getTime()) {
        notes.push({
          level: 'warn',
          text: 'Your one-time boost date falls after your target horizon, so it is not included in the projected total.'
        });
      }
    }

    // First $100K vs $1M acceleration insight when applicable
    const first100k = plan.rows.find((r) => r.balance >= 100_000);
    const first1m = plan.rows.find((r) => r.balance >= 1_000_000);
    const first2m = plan.rows.find((r) => r.balance >= 2_000_000);
    if (first100k && first1m && first2m && inputs.startingSum < 50_000) {
      const t100k = first100k.elapsedYears;
      const t1mTo2m = Math.max(0.1, first2m.elapsedYears - first1m.elapsedYears);
      notes.push({
        level: 'info',
        text: `Compounding snowball: your first $100k takes ${t100k.toFixed(1)} yrs, while growing from $1M to $2M takes just ${t1mTo2m.toFixed(1)} yrs.`
      });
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

export const serializeUrlInputs = (inp: WealthInputs): string => {
  const p = new URLSearchParams();
  p.set('cur', inp.currency);
  p.set('mode', inp.mode);
  if (inp.mode === 'age') {
    p.set('age', String(inp.startAge));
    p.set('to', String(inp.endAge));
  } else {
    p.set('start', inp.startDate);
    p.set('end', inp.endDate);
  }
  p.set('init', String(round2(inp.startingSum)));
  p.set('contrib', String(round2(inp.contributionAmount)));
  p.set('freq', inp.frequency);
  p.set('ret', String(round2(inp.annualReturn)));
  if (Math.abs(inp.inflationRate - DEFAULT_INPUTS.inflationRate) > 1e-4) p.set('inf', String(round2(inp.inflationRate)));
  if (Math.abs(inp.feeRate - DEFAULT_INPUTS.feeRate) > 1e-4) p.set('fee', String(round2(inp.feeRate)));
  if (inp.annualEscalation > 0) p.set('esc', String(round2(inp.annualEscalation)));
  if (inp.ageStepEnabled && inp.ageStepMilestones.length > 0) {
    const encoded = inp.ageStepMilestones
      .slice()
      .sort((a, b) => a.age - b.age)
      .map((m) => `${round2(m.age)}:${round2(m.amount)}`)
      .join(',');
    p.set('ageSteps', encoded);
  }
  if (inp.intervalStepEnabled && inp.intervalStepAmount > 0) {
    p.set('stepYrs', String(inp.intervalStepYears));
    p.set('stepAmt', String(round2(inp.intervalStepAmount)));
  }
  if (inp.annualLumpSum > 0) {
    p.set('lump', String(round2(inp.annualLumpSum)));
    if (inp.lumpSumTiming !== 'end') p.set('lumpAt', inp.lumpSumTiming);
  }
  if (inp.oneTimeBoost > 0) {
    p.set('boost', String(round2(inp.oneTimeBoost)));
    if (inp.oneTimeBoostDate) p.set('boostDate', inp.oneTimeBoostDate);
  }
  if (inp.compounding !== 'effective') p.set('comp', inp.compounding);
  if (inp.contributionTiming !== 'end') p.set('timing', inp.contributionTiming);
  if (Math.abs(inp.safeWithdrawalRate - DEFAULT_INPUTS.safeWithdrawalRate) > 1e-4) {
    p.set('swr', String(round2(inp.safeWithdrawalRate)));
  }
  if (inp.showRealDollars) p.set('real', '1');
  return `?${p.toString()}`;
};

export const parseUrlInputs = (search: string): Partial<WealthInputs> | null => {
  if (!search || search === '?') return null;
  const p = new URLSearchParams(search);
  const keys = ['cur', 'mode', 'age', 'to', 'start', 'end', 'init', 'contrib', 'freq', 'ret'];
  if (!keys.some((k) => p.has(k))) return null;

  const out: Partial<WealthInputs> = {};
  const cur = p.get('cur');
  if (cur && VALID_CURRENCIES.has(cur as CurrencyCode)) out.currency = cur as CurrencyCode;
  const mode = p.get('mode');
  if (mode && VALID_MODES.has(mode as HorizonMode)) out.mode = mode as HorizonMode;
  if (p.has('age')) out.startAge = parseFloat(p.get('age')!);
  if (p.has('to')) out.endAge = parseFloat(p.get('to')!);
  if (p.has('start')) out.startDate = p.get('start')!;
  if (p.has('end')) out.endDate = p.get('end')!;
  if (p.has('init')) out.startingSum = parseFloat(p.get('init')!);
  if (p.has('contrib')) out.contributionAmount = parseFloat(p.get('contrib')!);
  const freq = p.get('freq');
  if (freq && VALID_FREQS.has(freq as ContributionFrequency)) out.frequency = freq as ContributionFrequency;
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
  if (lumpAt && VALID_TIMING.has(lumpAt as TimingMode)) out.lumpSumTiming = lumpAt as TimingMode;
  if (p.has('boost')) out.oneTimeBoost = parseFloat(p.get('boost')!);
  if (p.has('boostDate')) out.oneTimeBoostDate = p.get('boostDate')!;
  const comp = p.get('comp');
  if (comp && VALID_COMPOUNDING.has(comp as CompoundingMethod)) out.compounding = comp as CompoundingMethod;
  const timing = p.get('timing');
  if (timing && VALID_TIMING.has(timing as TimingMode)) out.contributionTiming = timing as TimingMode;
  if (p.has('swr')) out.safeWithdrawalRate = parseFloat(p.get('swr')!);
  if (p.get('real') === '1' || p.get('real') === 'true') out.showRealDollars = true;

  return out;
};
