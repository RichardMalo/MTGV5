/**
 * True Mortgage Math — amortization engine.
 *
 * Pure functions, no DOM. Every number shown in the UI comes from `analyzeMortgage`.
 */

import {
  Analysis,
  Compounding,
  ExtraMonthlyTiming,
  Frequency,
  LumpSumEntry,
  LumpSumTiming,
  MortgageInputs,
  MortgageInsurance,
  MtgNote,
  PaymentRow,
  ScheduleResult,
  StressTestInfo,
  YearRow
} from './types.js';
import {
  MTG_CA_STRESS_TEST_BUFFER,
  MTG_CA_STRESS_TEST_FLOOR,
  MTG_CMHC_LONG_AMORTIZATION_SURCHARGE,
  MTG_CMHC_MAX_AMORTIZATION,
  MTG_CMHC_MAX_PRICE,
  MTG_CMHC_TIERS,
  MTG_DEFAULT_INPUTS,
  MTG_FREQUENCIES,
  MTG_PMI_AUTO_CANCEL_LTV,
  MTG_PMI_REQUEST_CANCEL_LTV,
  MTG_REGIONS,
  mtgDefaultStartDate,
  normalizeCountryCode
} from './regions.js';
import { mtgFormatMoney, mtgFormatMonthYear } from './format.js';

/** Returns effective term years clamped to 0 ("Full") whenever term exceeds amortization. */
export const resolveEffectiveTermYears = (termYears: number, amortizationYears: number): number =>
  termYears > 0 && termYears <= amortizationYears + 1e-6 ? termYears : 0;

export const mtgRound2 = (x: number): number => {
  if (!Number.isFinite(x) || x === 0) return 0;
  const sign = x < 0 ? -1 : 1;
  const v = (sign * Math.round(Math.abs(x) * 100 * (1 + Number.EPSILON))) / 100;
  return v === 0 ? 0 : v;
};

const hasOwn = (obj: object, key: string): boolean => Object.prototype.hasOwnProperty.call(obj, key);

const num = (v: unknown, fallback: number): number => {
  const n = typeof v === 'number' ? v : parseFloat(String(v));
  return Number.isFinite(n) ? n : fallback;
};
export const mtgClamp = (v: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, v));

/** True for a real calendar date in YYYY-MM-DD form (rejects e.g. 2026-02-30 or 2026-13-01). */
export const isValidIsoDate = (s: unknown): s is string => {
  if (typeof s !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(s)) return false;
  const [y, m, d] = s.split('-').map(Number) as [number, number, number];
  const dt = new Date(y, m - 1, d);
  return dt.getFullYear() === y && dt.getMonth() === m - 1 && dt.getDate() === d;
};

/** Maximum number of additional lump sum rows beyond the primary entry (20 total). */
export const MTG_MAX_ADDITIONAL_LUMP_SUMS = 19;

/** Sanitizes an unknown additionalLumpSums list, preserving rows while clamping values and validating dates. */
export const sanitizeAdditionalLumpSums = (raw: unknown): LumpSumEntry[] => {
  if (!Array.isArray(raw)) return [];
  const out: LumpSumEntry[] = [];
  for (let i = 0; i < raw.length && out.length < MTG_MAX_ADDITIONAL_LUMP_SUMS; i++) {
    const item = raw[i];
    if (!item || typeof item !== 'object') continue;
    const rec = item as Partial<LumpSumEntry>;
    out.push({
      amount: mtgClamp(num(rec.amount, 0), 0, 1e9),
      date: isValidIsoDate(rec.date) ? rec.date : ''
    });
  }
  return out;
};

/** Returns all active (amount > 0) one-time / scheduled lump sum entries in order. */
export const collectOneTimeLumpSums = (p: {
  oneTimeLumpSum?: number;
  oneTimeLumpSumDate?: string;
  additionalLumpSums?: readonly LumpSumEntry[];
}): LumpSumEntry[] => {
  const entries: LumpSumEntry[] = [];
  const primary = Math.max(0, num(p.oneTimeLumpSum, 0));
  if (primary > 0) {
    entries.push({
      amount: primary,
      date: isValidIsoDate(p.oneTimeLumpSumDate) ? p.oneTimeLumpSumDate : ''
    });
  }
  if (Array.isArray(p.additionalLumpSums)) {
    for (let i = 0; i < p.additionalLumpSums.length && entries.length <= MTG_MAX_ADDITIONAL_LUMP_SUMS; i++) {
      const item = p.additionalLumpSums[i];
      if (!item) continue;
      const amount = Math.max(0, num(item.amount, 0));
      if (amount > 0) {
        entries.push({
          amount,
          date: isValidIsoDate(item.date) ? item.date : ''
        });
      }
    }
  }
  return entries;
};

/** True when two input/patch objects schedule the exact same active lump sum amounts & dates. */
export const sameActiveLumpSums = (
  a: { oneTimeLumpSum?: number; oneTimeLumpSumDate?: string; additionalLumpSums?: readonly LumpSumEntry[] },
  b: { oneTimeLumpSum?: number; oneTimeLumpSumDate?: string; additionalLumpSums?: readonly LumpSumEntry[] }
): boolean => {
  const la = collectOneTimeLumpSums(a);
  const lb = collectOneTimeLumpSums(b);
  if (la.length !== lb.length) return false;
  if (la.length === 0) return true;
  const sortEntries = (list: LumpSumEntry[]) =>
    [...list].sort((x, y) => x.date.localeCompare(y.date) || x.amount - y.amount);
  const sa = sortEntries(la);
  const sb = sortEntries(lb);
  return sa.every((e, i) => Math.abs(e.amount - sb[i]!.amount) < 0.5 && e.date === sb[i]!.date);
};

/** Coerces any (possibly stale or hand-edited) input object into a valid one. */
export const mtgSanitizeInputs = (raw: Partial<MortgageInputs>): MortgageInputs => {
  const d = MTG_DEFAULT_INPUTS;
  const country = normalizeCountryCode(raw.country) ?? d.country;
  const frequency =
    typeof raw.frequency === 'string' && hasOwn(MTG_FREQUENCIES, raw.frequency)
      ? (raw.frequency as Frequency)
      : d.frequency;
  const homePrice = mtgClamp(num(raw.homePrice, d.homePrice), 0, 1e9);
  const defaultAmort = MTG_REGIONS[country].defaultAmortizationYears;
  const rawAmort = raw.amortizationYears === undefined ? defaultAmort : num(raw.amortizationYears, defaultAmort);
  const amortizationYears = mtgClamp(rawAmort, 0.5, 40);
  const defaultTerm = MTG_REGIONS[country].defaultTermYears;
  const rawTerm = raw.termYears === undefined ? defaultTerm : num(raw.termYears, defaultTerm);
  const roundedTerm = mtgClamp(Math.round(rawTerm), 0, 40);
  // A fixed term longer than the amortization period is impossible; collapse to Full (0)
  const termYears = roundedTerm > amortizationYears + 1e-6 ? 0 : roundedTerm;

  return {
    country,
    mode: raw.mode === 'existing' ? 'existing' : 'purchase',
    homePrice,
    downPayment: mtgClamp(num(raw.downPayment, d.downPayment), 0, homePrice),
    currentBalance: mtgClamp(num(raw.currentBalance, d.currentBalance), 0, 1e9),
    annualRate: mtgClamp(num(raw.annualRate, d.annualRate), 0, 30),
    amortizationYears,
    termYears,
    frequency,
    startDate: isValidIsoDate(raw.startDate) ? raw.startDate : mtgDefaultStartDate(),
    extraMonthly: mtgClamp(num(raw.extraMonthly, 0), 0, 1e9),
    extraMonthlyTiming: raw.extraMonthlyTiming === 'start' ? 'start' : 'end',
    annualLumpSum: mtgClamp(num(raw.annualLumpSum, 0), 0, 1e9),
    lumpSumTiming: raw.lumpSumTiming === 'start' ? 'start' : 'end',
    oneTimeLumpSum: mtgClamp(num(raw.oneTimeLumpSum, 0), 0, 1e9),
    oneTimeLumpSumDate: isValidIsoDate(raw.oneTimeLumpSumDate) ? raw.oneTimeLumpSumDate : '',
    additionalLumpSums: sanitizeAdditionalLumpSums(raw.additionalLumpSums),
    offsetBalance: mtgClamp(num(raw.offsetBalance, 0), 0, 1e9),
    paymentIncreaseEnabled: Boolean(raw.paymentIncreaseEnabled),
    customPayment: mtgClamp(num(raw.customPayment, 0), 0, 1e9),
    propertyTaxYearly: mtgClamp(num(raw.propertyTaxYearly, 0), 0, 1e7),
    homeInsuranceYearly: mtgClamp(num(raw.homeInsuranceYearly, 0), 0, 1e7),
    feesMonthly: mtgClamp(num(raw.feesMonthly, 0), 0, 1e7),
    pmiRate: mtgClamp(num(raw.pmiRate, d.pmiRate), 0, 5),
    lmiRate: mtgClamp(num(raw.lmiRate, d.lmiRate), 0, 10)
  };
};

/** Parses URL query string into a partial input patch (or null when no recognized keys exist). */
export const mtgParseUrlInputs = (search: string): Partial<MortgageInputs> | null => {
  if (!search) return null;
  const p = new URLSearchParams(search);
  const patch: Partial<MortgageInputs> = {};
  const setNum = (key: string, assign: (n: number) => void) => {
    if (!p.has(key)) return;
    const raw = (p.get(key) || '').trim();
    if (!raw) return;
    const n = parseFloat(raw);
    if (Number.isFinite(n)) assign(n);
  };

  if (p.has('country')) {
    const normalizedCountry = normalizeCountryCode(p.get('country'));
    if (normalizedCountry) patch.country = normalizedCountry;
  }
  const rawMode = p.get('mode');
  if (rawMode === 'purchase' || rawMode === 'existing') patch.mode = rawMode;
  setNum('price', (n) => {
    patch.homePrice = n;
  });
  setNum('down', (n) => {
    patch.downPayment = n;
  });
  setNum('balance', (n) => {
    patch.currentBalance = n;
  });
  setNum('rate', (n) => {
    patch.annualRate = n;
  });
  setNum('years', (n) => {
    patch.amortizationYears = n;
  });
  setNum('term', (n) => {
    patch.termYears = n;
  });
  const rawFreq = p.get('freq');
  if (rawFreq && Object.prototype.hasOwnProperty.call(MTG_FREQUENCIES, rawFreq)) {
    patch.frequency = rawFreq as MortgageInputs['frequency'];
  }
  const rawStart = p.get('start');
  if (rawStart && isValidIsoDate(rawStart)) patch.startDate = rawStart;
  setNum('extra', (n) => {
    patch.extraMonthly = n;
  });
  const rawExtraTiming = p.get('extraTiming');
  if (rawExtraTiming === 'start' || rawExtraTiming === 'end') patch.extraMonthlyTiming = rawExtraTiming;
  setNum('lump', (n) => {
    patch.annualLumpSum = n;
  });
  const rawLumpTiming = p.get('lumpTiming');
  if (rawLumpTiming === 'start' || rawLumpTiming === 'end') patch.lumpSumTiming = rawLumpTiming;
  setNum('once', (n) => {
    patch.oneTimeLumpSum = n;
  });
  const rawOnceDate = p.get('onceDate');
  if (rawOnceDate && isValidIsoDate(rawOnceDate)) patch.oneTimeLumpSumDate = rawOnceDate;
  if (p.has('lumps')) {
    const rawLumps = (p.get('lumps') || '').trim();
    if (rawLumps) {
      const parsed: LumpSumEntry[] = [];
      const tokens = rawLumps.split(/[~,]/);
      for (const token of tokens) {
        if (parsed.length >= MTG_MAX_ADDITIONAL_LUMP_SUMS) break;
        const clean = token.trim();
        if (!clean) continue;
        const sepIdx = clean.search(/[_@]/);
        const amtStr = sepIdx >= 0 ? clean.slice(0, sepIdx) : clean;
        const dateStr = sepIdx >= 0 ? clean.slice(sepIdx + 1) : '';
        const amount = parseFloat(amtStr);
        if (Number.isFinite(amount) && amount > 0) {
          parsed.push({
            amount: mtgClamp(amount, 0, 1e9),
            date: isValidIsoDate(dateStr) ? dateStr : ''
          });
        }
      }
      if (parsed.length > 0) patch.additionalLumpSums = parsed;
    }
  }
  setNum('offset', (n) => {
    patch.offsetBalance = n;
  });
  if (p.has('custom')) {
    const customVal = parseFloat(p.get('custom') || '');
    if (Number.isFinite(customVal) && customVal > 0) {
      patch.paymentIncreaseEnabled = true;
      patch.customPayment = customVal;
    }
  }
  setNum('tax', (n) => {
    patch.propertyTaxYearly = n;
  });
  setNum('ins', (n) => {
    patch.homeInsuranceYearly = n;
  });
  setNum('fees', (n) => {
    patch.feesMonthly = n;
  });
  setNum('pmi', (n) => {
    patch.pmiRate = n;
  });
  setNum('lmi', (n) => {
    patch.lmiRate = n;
  });

  return Object.keys(patch).length > 0 ? patch : null;
};

/** Serializes sanitized mortgage inputs into URLSearchParams for link sharing. */
export const mtgSerializeUrlInputs = (raw: Partial<MortgageInputs>): URLSearchParams => {
  const { inputs: inp, basePayment, maxPayment } = computeBasePayment(raw);
  const params = new URLSearchParams();
  params.set('country', inp.country);
  params.set('mode', inp.mode);
  if (inp.mode === 'purchase') {
    params.set('price', String(inp.homePrice));
    params.set('down', String(inp.downPayment));
  } else {
    params.set('balance', String(inp.currentBalance));
  }
  params.set('rate', String(inp.annualRate));
  params.set('years', String(inp.amortizationYears));
  if (inp.termYears !== MTG_REGIONS[inp.country].defaultTermYears) {
    params.set('term', String(inp.termYears));
  }
  params.set('freq', inp.frequency);
  params.set('start', inp.startDate);
  if (inp.extraMonthly > 0) {
    params.set('extra', String(inp.extraMonthly));
    if (inp.extraMonthlyTiming === 'start') params.set('extraTiming', 'start');
  }
  if (inp.annualLumpSum > 0) {
    params.set('lump', String(inp.annualLumpSum));
    if (inp.lumpSumTiming === 'start') params.set('lumpTiming', 'start');
  }
  const activeLumps = collectOneTimeLumpSums(inp);
  if (activeLumps.length > 0) {
    const [first, ...rest] = activeLumps;
    params.set('once', String(first!.amount));
    if (first!.date) params.set('onceDate', first!.date);
    if (rest.length > 0) {
      params.set(
        'lumps',
        rest.map((e) => (e.date ? `${e.amount}_${e.date}` : String(e.amount))).join('~')
      );
    }
  }
  if (MTG_REGIONS[inp.country].supportsOffset && inp.offsetBalance > 0) {
    params.set('offset', String(inp.offsetBalance));
  }
  if (inp.paymentIncreaseEnabled && inp.customPayment) {
    const clampedCustom = mtgRound2(mtgClamp(inp.customPayment, basePayment, maxPayment));
    if (clampedCustom > 0) {
      params.set('custom', String(clampedCustom));
    }
  }
  if (inp.propertyTaxYearly > 0) params.set('tax', String(inp.propertyTaxYearly));
  if (inp.homeInsuranceYearly > 0) params.set('ins', String(inp.homeInsuranceYearly));
  if (inp.feesMonthly > 0) params.set('fees', String(inp.feesMonthly));
  if ((inp.country === 'US' && inp.mode === 'purchase') || inp.pmiRate !== MTG_DEFAULT_INPUTS.pmiRate) {
    params.set('pmi', String(inp.pmiRate));
  }
  if ((inp.country === 'AU' && inp.mode === 'purchase') || inp.lmiRate !== MTG_DEFAULT_INPUTS.lmiRate) {
    params.set('lmi', String(inp.lmiRate));
  }
  return params;
};

/** Interest rate per payment period, honouring the country's compounding convention. */
export const periodicRate = (annualPct: number, compounding: Compounding, perYear: number): number => {
  const r = Math.max(0, annualPct) / 100;
  if (r <= 0) return 0;
  if (compounding === 'semi-annual') return Math.pow(1 + r / 2, 2 / perYear) - 1;
  if (perYear === 12) return r / 12;
  return Math.pow(1 + r / 12, 12 / perYear) - 1;
};

/** Effective annual interest rate in percent (guaranteed tax-free return of prepaying mortgage principal). */
export const effectiveAnnualRate = (annualPct: number, compounding: Compounding): number => {
  const r = Math.max(0, annualPct) / 100;
  if (r <= 0) return 0;
  const ear = compounding === 'semi-annual' ? Math.pow(1 + r / 2, 2) - 1 : Math.pow(1 + r / 12, 12) - 1;
  return ear * 100;
};

/** Pre-tax investment return range equivalent to a guaranteed tax-free return (default 35%–47% marginal tax brackets). */
export const equivalentPreTaxRange = (
  earPct: number,
  lowMarginalTax = 0.35,
  highMarginalTax = 0.47
): { low: number; high: number } => {
  const clean = Math.max(0, earPct);
  return {
    low: clean / (1 - lowMarginalTax),
    high: clean / (1 - highMarginalTax)
  };
};

/** Level payment that fully repays `principal` over `n` periods at rate `r` per period. */
export const annuityPayment = (principal: number, r: number, n: number): number => {
  if (principal <= 0 || n <= 0) return 0;
  if (r <= 0) return principal / n;
  return (principal * r) / (1 - Math.pow(1 + r, -n));
};

/** Parses YYYY-MM-DD as a local date (avoids the UTC off-by-one of `new Date('YYYY-MM-DD')`). */
export const mtgParseDate = (s: string): Date => {
  const mMatch = /^\s*(\d{1,4})-(\d{1,2})-(\d{1,2})\s*$/.exec(s);
  if (!mMatch) return new Date(2026, 0, 1);
  const y = Number(mMatch[1]);
  const m = Number(mMatch[2]);
  const d = Number(mMatch[3]);
  if (!Number.isFinite(y) || y < 1 || !Number.isFinite(m) || m < 1 || m > 12 || !Number.isFinite(d) || d < 1 || d > 31) {
    return new Date(2026, 0, 1);
  }
  const dt = new Date(2000, m - 1, d);
  dt.setFullYear(y, m - 1, d);
  if (dt.getFullYear() !== y || dt.getMonth() !== m - 1 || dt.getDate() !== d) {
    return new Date(2026, 0, 1);
  }
  return dt;
};

export const mtgAddMonthsClamped = (start: Date, months: number): Date => {
  const day = start.getDate();
  if (day <= 28) {
    return new Date(start.getFullYear(), start.getMonth() + months, day);
  }
  const target = new Date(start.getFullYear(), start.getMonth() + months, 1);
  const lastDay = new Date(target.getFullYear(), target.getMonth() + 1, 0).getDate();
  target.setDate(Math.min(day, lastDay));
  return target;
};

/** Date of payment number `n` (1-based). */
export const paymentDate = (start: Date, n: number, frequency: Frequency): Date => {
  const i = n - 1;
  switch (MTG_FREQUENCIES[frequency].perYear) {
    case 12:
      return mtgAddMonthsClamped(start, i);
    case 24: {
      if (start.getDate() <= 15) {
        const d = mtgAddMonthsClamped(start, Math.floor(i / 2));
        if (i % 2 === 1) {
          const lastDay = new Date(d.getFullYear(), d.getMonth() + 1, 0).getDate();
          d.setDate(Math.min(start.getDate() + 15, lastDay));
        }
        return d;
      }
      if (i % 2 === 0) {
        return mtgAddMonthsClamped(start, i / 2);
      }
      return new Date(start.getFullYear(), start.getMonth() + Math.floor(i / 2) + 1, start.getDate() - 15);
    }
    case 26:
      return new Date(start.getFullYear(), start.getMonth(), start.getDate() + 14 * i);
    default:
      return new Date(start.getFullYear(), start.getMonth(), start.getDate() + 7 * i);
  }
};

/**
 * Finds the first 1-based payment number whose date is on or after `targetDateStr`.
 * If `targetDateStr` is empty/unset, applies on payment #1. Returns null if after the schedule ends.
 */
export const findPeriodForDate = (
  start: Date,
  targetDateStr: string | undefined,
  frequency: Frequency,
  maxPeriods: number
): number | null => {
  if (maxPeriods < 1) return null;
  if (!targetDateStr || !isValidIsoDate(targetDateStr)) return 1;
  const targetMs = mtgParseDate(targetDateStr).getTime();
  if (targetMs <= paymentDate(start, 1, frequency).getTime()) return 1;
  if (targetMs > paymentDate(start, maxPeriods, frequency).getTime()) return null;

  let lo = 1;
  let hi = maxPeriods;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (paymentDate(start, mid, frequency).getTime() >= targetMs) {
      hi = mid;
    } else {
      lo = mid + 1;
    }
  }
  return lo;
};

/**
 * Maps 1-based payment period numbers to the summed scheduled lump sum amount landing on that period.
 * Returns null when no lump sums land within `1..maxPeriods`.
 */
export const mapLumpSumsToPeriods = (
  start: Date,
  entries: readonly LumpSumEntry[],
  frequency: Frequency,
  maxPeriods: number
): Map<number, number> | null => {
  if (entries.length === 0 || maxPeriods < 1) return null;
  let byPeriod: Map<number, number> | null = null;
  for (const e of entries) {
    if (e.amount <= 0) continue;
    const period = findPeriodForDate(start, e.date, frequency, maxPeriods);
    if (period !== null) {
      if (!byPeriod) byPeriod = new Map<number, number>();
      byPeriod.set(period, mtgRound2((byPeriod.get(period) ?? 0) + e.amount));
    }
  }
  return byPeriod;
};

/** Returns true iff a scheduled annual lump sum actually lands on at least one payment of the schedule. */
export const annualLumpSumApplies = (
  annualLumpSum: number,
  lumpSumTiming: LumpSumTiming,
  numPayments: number,
  periodsPerYear: number
): boolean =>
  annualLumpSum > 0 &&
  (lumpSumTiming === 'start' ? numPayments >= 1 : numPayments >= periodsPerYear);

export interface RecurringPrepayContext {
  extraMonthly: number;
  extraMonthlyTiming: ExtraMonthlyTiming;
  annualLumpSum: number;
  lumpSumTiming: LumpSumTiming;
  paymentIncrease: number;
}

/**
 * Evaluates all scheduled lump sums against the actual payoff schedule, returning the peak loan-year
 * applied total (for accurate annual prepayment-cap checks) and any dated lump sums falling after payoff
 * or absorbing $0 on a truncated final payment.
 */
export const evaluateScheduledLumpSums = (
  startDate: string,
  entries: readonly LumpSumEntry[],
  frequency: Frequency,
  amortizationYears: number,
  numPayments: number,
  rows?: readonly PaymentRow[],
  basePayment?: number,
  recurringCtx?: RecurringPrepayContext
): {
  anyApplied: boolean;
  peakYearAmount: number;
  peakYear: number | null;
  peakYearCount: number;
  byLoanYear: Map<number, { amount: number; count: number }>;
  applied: LumpSumEntry[];
  unapplied: LumpSumEntry[];
} => {
  if (entries.length === 0) {
    return {
      anyApplied: false,
      peakYearAmount: 0,
      peakYear: null,
      peakYearCount: 0,
      byLoanYear: new Map(),
      applied: [],
      unapplied: []
    };
  }
  const perYear = MTG_FREQUENCIES[frequency].perYear;
  const maxPeriods = Math.max(1, Math.round(amortizationYears * perYear));
  const start = mtgParseDate(startDate);
  const byLoanYear = new Map<number, { amount: number; count: number }>();
  const applied: LumpSumEntry[] = [];
  const unapplied: LumpSumEntry[] = [];
  let anyApplied = false;

  // On the final payoff period, determine how much of `row.extra` remains after recurring prepayments
  // so one-time lump sums that contribute $0 (or only partially apply) aren't overstated.
  let finalPeriodRemainingLumpCap: number | null = null;
  if (rows && numPayments > 0) {
    const finalRow = rows[numPayments - 1];
    if (finalRow) {
      if (basePayment !== undefined && finalRow.scheduled < basePayment - 0.005 && finalRow.extra <= 0.005) {
        finalPeriodRemainingLumpCap = 0;
      } else if (recurringCtx) {
        const extraPerPeriod = (Math.max(0, recurringCtx.extraMonthly) * 12) / perYear;
        const annualLumpOnFinal =
          recurringCtx.annualLumpSum > 0 && isLumpSumPeriod(numPayments, perYear, recurringCtx.lumpSumTiming)
            ? recurringCtx.annualLumpSum
            : 0;
        const plannedRecurring = mtgRound2(extraPerPeriod + Math.max(0, recurringCtx.paymentIncrease) + annualLumpOnFinal);
        finalPeriodRemainingLumpCap = Math.max(0, mtgRound2(finalRow.extra - plannedRecurring));
      }
    }
  }

  for (const e of entries) {
    if (e.amount <= 0) continue;
    const period = numPayments > 0 ? findPeriodForDate(start, e.date, frequency, maxPeriods) : null;
    const row = rows && period !== null ? rows[period - 1] : undefined;
    let appliedAmount = e.amount;
    let appliedOnPeriod = true;

    if (period === null || period > numPayments) {
      appliedOnPeriod = false;
    } else if (row && period === numPayments) {
      if (finalPeriodRemainingLumpCap !== null) {
        appliedAmount = mtgRound2(Math.min(e.amount, finalPeriodRemainingLumpCap));
        finalPeriodRemainingLumpCap = Math.max(0, mtgRound2(finalPeriodRemainingLumpCap - appliedAmount));
        appliedOnPeriod = appliedAmount > 0.005;
      } else {
        appliedOnPeriod =
          row.extra > 0.005 && (basePayment === undefined || row.scheduled >= basePayment - 0.005);
      }
    }

    if (appliedOnPeriod && period !== null) {
      anyApplied = true;
      applied.push(e);
      const loanYear = Math.ceil(period / perYear);
      const prev = byLoanYear.get(loanYear);
      byLoanYear.set(loanYear, {
        amount: mtgRound2((prev?.amount ?? 0) + appliedAmount),
        count: (prev?.count ?? 0) + 1
      });
    } else if (e.date || (period !== null && period === numPayments)) {
      unapplied.push(e);
    }
  }

  let peakYearAmount = 0;
  let peakYear: number | null = null;
  let peakYearCount = 0;
  for (const [yr, info] of byLoanYear) {
    if (info.amount > peakYearAmount) {
      peakYearAmount = info.amount;
      peakYear = yr;
      peakYearCount = info.count;
    }
  }

  return { anyApplied, peakYearAmount, peakYear, peakYearCount, byLoanYear, applied, unapplied };
};

/** Returns only scheduled one-time lump sums that actually land on or before the loan's payoff date and contribute > $0. */
export const getAppliedLumpSums = (a: Analysis): LumpSumEntry[] =>
  evaluateScheduledLumpSums(
    a.inputs.startDate,
    collectOneTimeLumpSums(a.inputs),
    a.inputs.frequency,
    a.inputs.amortizationYears,
    a.plan.numPayments,
    a.plan.rows,
    a.plan.basePayment,
    {
      extraMonthly: a.inputs.extraMonthly,
      extraMonthlyTiming: a.inputs.extraMonthlyTiming,
      annualLumpSum: a.inputs.annualLumpSum,
      lumpSumTiming: a.inputs.lumpSumTiming,
      paymentIncrease: a.paymentIncrease
    }
  ).applied;

export interface ScheduleParams {
  principal: number;
  annualRate: number;
  compounding: Compounding;
  years: number;
  frequency: Frequency;
  startDate: string;
  extraMonthly?: number;
  extraMonthlyTiming?: ExtraMonthlyTiming;
  annualLumpSum?: number;
  lumpSumTiming?: LumpSumTiming;
  oneTimeLumpSum?: number;
  oneTimeLumpSumDate?: string;
  additionalLumpSums?: LumpSumEntry[];
  offsetBalance?: number;
  paymentIncrease?: number;
}

/** True when 1-based payment `n` is the period where the yearly lump sum applies. */
export const isLumpSumPeriod = (n: number, periodsPerYear: number, timing: LumpSumTiming = 'end'): boolean =>
  timing === 'start' ? (n - 1) % periodsPerYear === 0 : n % periodsPerYear === 0;

/** Required payment per period. Accelerated payments are the monthly payment ÷ 2 (bi-weekly) or ÷ 4 (weekly). */
export const regularPayment = (p: Omit<ScheduleParams, 'startDate'>): number => {
  if (p.principal <= 0.005) return 0;
  const f = MTG_FREQUENCIES[p.frequency];
  const r = periodicRate(p.annualRate, p.compounding, f.perYear);
  const bal0 = mtgRound2(p.principal);
  const period1Interest = mtgRound2(bal0 * r);
  const minAmortizing = mtgRound2(period1Interest + 0.01);

  const applyBalloonGuard = (cand: number, exactVal: number, maxPeriods: number): number => {
    let pmt = cand;
    if (pmt < minAmortizing) {
      return minAmortizing;
    }
    if (maxPeriods > 1) {
      // Only check for compounded cent-rounding balloons when worst-case per-period rounding drift could exceed half a payment.
      const fvFactor = r > 0 ? (Math.pow(1 + r, maxPeriods) - 1) / r : maxPeriods;
      const maxPotentialDrift = Math.max(0, exactVal - pmt) + (r > 0 ? 0.005 : 0);
      if (maxPotentialDrift * fvFactor > pmt * 0.5) {
        if (r <= 0) {
          pmt = mtgRound2(pmt + 0.01);
        } else {
          const finalPaymentRatio = (testPmt: number): number => {
            let bal = bal0;
            for (let k = 1; k < maxPeriods && bal > 0; k++) {
              const intr = mtgRound2(bal * r);
              const prin = mtgRound2(testPmt - intr);
              bal = mtgRound2(bal - prin);
              if (bal < 0.005) return 0;
            }
            if (bal <= 0) return 0;
            return mtgRound2(bal + mtgRound2(bal * r)) / testPmt;
          };
          let bumps = 0;
          while (bumps < 5 && finalPaymentRatio(pmt) > 1.5) {
            pmt = mtgRound2(pmt + 0.01);
            bumps++;
          }
        }
      }
    }
    return pmt;
  };

  if (p.frequency === 'accelerated-bi-weekly' || p.frequency === 'accelerated-weekly') {
    const monthly = annuityPayment(
      p.principal,
      periodicRate(p.annualRate, p.compounding, 12),
      Math.max(1, Math.round(p.years * 12))
    );
    const exactAccel = monthly / (f.perYear === 26 ? 2 : 4);
    const maxN = Math.max(1, Math.round(p.years * f.perYear));
    return applyBalloonGuard(mtgRound2(exactAccel), exactAccel, maxN);
  }

  const n = Math.max(1, Math.round(p.years * f.perYear));
  const exact = annuityPayment(p.principal, r, n);
  return applyBalloonGuard(mtgRound2(exact), exact, n);
};

/** Full payment-by-payment schedule. */
export const buildSchedule = (p: ScheduleParams): ScheduleResult => {
  const perYear = MTG_FREQUENCIES[p.frequency].perYear;
  const basePayment = regularPayment(p);
  const paymentIncrease = Math.max(0, p.paymentIncrease || 0);
  const effectivePayment = mtgRound2(basePayment + paymentIncrease);

  const empty: ScheduleResult = {
    rows: [],
    regularPayment: 0,
    basePayment: 0,
    periodsPerYear: perYear,
    totalInterest: 0,
    totalPaid: 0,
    numPayments: 0,
    payoffDate: null
  };
  if (p.principal <= 0.005) return empty;

  const r = periodicRate(p.annualRate, p.compounding, perYear);
  const lastScheduled = Math.max(1, Math.round(p.years * perYear));
  const extraPerPeriod = (Math.max(0, p.extraMonthly || 0) * 12) / perYear;
  const extraTiming: ExtraMonthlyTiming = p.extraMonthlyTiming === 'start' ? 'start' : 'end';
  const lump = Math.max(0, p.annualLumpSum || 0);
  const lumpTiming: LumpSumTiming = p.lumpSumTiming === 'start' ? 'start' : 'end';
  const scheduledLumps = collectOneTimeLumpSums(p);
  const offset = Math.max(0, p.offsetBalance || 0);
  const start = mtgParseDate(p.startDate);
  const lumpByPeriod = mapLumpSumsToPeriods(start, scheduledLumps, p.frequency, lastScheduled);

  const rows: PaymentRow[] = [];
  let balance = mtgRound2(p.principal);
  let totalInterest = 0;
  let totalPaid = 0;

  for (let n = 1; n <= lastScheduled && balance > 0; n++) {
    const extraStart = extraTiming === 'start' && extraPerPeriod > 0 ? Math.min(balance, mtgRound2(extraPerPeriod)) : 0;
    const balanceAfterStart = extraStart > 0 ? mtgRound2(balance - extraStart) : balance;
    const interestBearing = Math.max(0, balanceAfterStart - offset);
    const interest = mtgRound2(interestBearing * r);
    const owing = mtgRound2(balanceAfterStart + interest);
    let scheduled = basePayment;
    // Extra monthly payment applies either at the beginning of each period (before interest accrues) or at the end with the payment.
    // Lump sum lands at the beginning (first payment) or end (last payment / anniversary) of each loan year.
    // Payment increase prepayment privilege (TD Payment Increase / RBC Double-Up) adds directly to principal.
    let extraEnd = mtgRound2(
      (extraTiming === 'end' ? extraPerPeriod : 0) +
        paymentIncrease +
        (isLumpSumPeriod(n, perYear, lumpTiming) ? lump : 0) +
        (lumpByPeriod ? (lumpByPeriod.get(n) ?? 0) : 0)
    );

    if (scheduled >= owing) {
      // Scheduled payment alone clears whatever is left after any start-of-period extra.
      scheduled = owing;
      extraEnd = 0;
    } else if (scheduled + extraEnd >= owing) {
      extraEnd = mtgRound2(owing - scheduled);
    } else if (n === lastScheduled) {
      // Final scheduled payment absorbs any cent-rounding drift while preserving extra.
      scheduled = mtgRound2(owing - extraEnd);
    }

    const principal = mtgRound2(scheduled - interest);
    const extra = mtgRound2(extraStart + extraEnd);
    balance = mtgRound2(balanceAfterStart - principal - extraEnd);
    if (balance < 0.005) balance = 0;

    totalInterest += interest;
    totalPaid += scheduled + extra;
    rows.push({ n, date: paymentDate(start, n, p.frequency), scheduled, interest, principal, extra, balance });
  }

  return {
    rows,
    regularPayment: effectivePayment,
    basePayment,
    periodsPerYear: perYear,
    totalInterest: mtgRound2(totalInterest),
    totalPaid: mtgRound2(totalPaid),
    numPayments: rows.length,
    payoffDate: rows.length ? rows[rows.length - 1]!.date : null
  };
};

export interface ScheduleSummary {
  regularPayment: number;
  basePayment: number;
  periodsPerYear: number;
  totalInterest: number;
  totalPaid: number;
  totalExtra: number;
  numPayments: number;
  payoffDate: Date | null;
}

/**
 * Fast summary-only schedule simulation for "what-if" sweeps, goal-seeking, and comparisons.
 * Identical math to `buildSchedule`, but avoids allocating intermediate `PaymentRow` and `Date` objects per period.
 */
export const simulateScheduleSummary = (p: ScheduleParams): ScheduleSummary => {
  const perYear = MTG_FREQUENCIES[p.frequency].perYear;
  const basePayment = regularPayment(p);
  const paymentIncrease = Math.max(0, p.paymentIncrease || 0);
  const effectivePayment = mtgRound2(basePayment + paymentIncrease);

  if (p.principal <= 0.005) {
    return {
      regularPayment: 0,
      basePayment: 0,
      periodsPerYear: perYear,
      totalInterest: 0,
      totalPaid: 0,
      totalExtra: 0,
      numPayments: 0,
      payoffDate: null
    };
  }

  const r = periodicRate(p.annualRate, p.compounding, perYear);
  const lastScheduled = Math.max(1, Math.round(p.years * perYear));
  const extraPerPeriod = (Math.max(0, p.extraMonthly || 0) * 12) / perYear;
  const extraTiming: ExtraMonthlyTiming = p.extraMonthlyTiming === 'start' ? 'start' : 'end';
  const lump = Math.max(0, p.annualLumpSum || 0);
  const lumpTiming: LumpSumTiming = p.lumpSumTiming === 'start' ? 'start' : 'end';
  const scheduledLumps = collectOneTimeLumpSums(p);
  const offset = Math.max(0, p.offsetBalance || 0);
  const start = scheduledLumps.length > 0 ? mtgParseDate(p.startDate) : null;
  const lumpByPeriod =
    scheduledLumps.length > 0 && start ? mapLumpSumsToPeriods(start, scheduledLumps, p.frequency, lastScheduled) : null;

  let balance = mtgRound2(p.principal);
  let totalInterest = 0;
  let totalPaid = 0;
  let totalExtra = 0;
  let numPayments = 0;

  for (let n = 1; n <= lastScheduled && balance > 0; n++) {
    const extraStart = extraTiming === 'start' && extraPerPeriod > 0 ? Math.min(balance, mtgRound2(extraPerPeriod)) : 0;
    const balanceAfterStart = extraStart > 0 ? mtgRound2(balance - extraStart) : balance;
    const interestBearing = Math.max(0, balanceAfterStart - offset);
    const interest = mtgRound2(interestBearing * r);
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
    const extra = mtgRound2(extraStart + extraEnd);
    balance = mtgRound2(balanceAfterStart - principal - extraEnd);
    if (balance < 0.005) balance = 0;

    totalInterest += interest;
    totalPaid += scheduled + extra;
    totalExtra += extra;
    numPayments = n;
  }

  return {
    regularPayment: effectivePayment,
    basePayment,
    periodsPerYear: perYear,
    totalInterest: mtgRound2(totalInterest),
    totalPaid: mtgRound2(totalPaid),
    totalExtra: mtgRound2(totalExtra),
    numPayments,
    payoffDate: numPayments > 0 ? paymentDate(start ?? mtgParseDate(p.startDate), numPayments, p.frequency) : null
  };
};

/**
 * Fast O(1) calculation of sanitized inputs, loanAmount, basePayment, and maxPayment
 * without generating full amortization schedules.
 */
export const computeBasePayment = (
  raw: Partial<MortgageInputs>
): { inputs: MortgageInputs; loanAmount: number; basePayment: number; maxPayment: number } => {
  const inputs = mtgSanitizeInputs(raw);
  const region = MTG_REGIONS[inputs.country];
  let loanAmount: number;
  if (inputs.mode === 'purchase') {
    const { homePrice, downPayment } = inputs;
    const base = homePrice - downPayment;
    const ltv = homePrice > 0 ? base / homePrice : 0;
    loanAmount = mtgRound2(base);
    if (region.insurance === 'cmhc' && homePrice > 0 && base > 0) {
      const minDown = canadianMinimumDown(homePrice);
      const minDownTol = Math.min(0.5, minDown * 0.01);
      const meetsMinDown = downPayment + minDownTol >= minDown;
      const rate =
        homePrice < MTG_CMHC_MAX_PRICE && meetsMinDown
          ? cmhcPremiumRate(Math.min(ltv, 0.95), inputs.amortizationYears)
          : null;
      if (rate !== null) {
        loanAmount = mtgRound2(base + mtgRound2(base * rate));
      }
    } else if (region.insurance === 'lmi' && homePrice > 0 && base > 0 && ltv > 0.8 + 1e-9 && inputs.lmiRate > 0) {
      loanAmount = mtgRound2(base + mtgRound2(base * (inputs.lmiRate / 100)));
    }
  } else {
    loanAmount = mtgRound2(inputs.currentBalance);
  }
  const basePayment = regularPayment({
    principal: loanAmount,
    annualRate: inputs.annualRate,
    compounding: region.compounding,
    years: inputs.amortizationYears,
    frequency: inputs.frequency
  });
  return {
    inputs,
    loanAmount,
    basePayment,
    maxPayment: mtgRound2(basePayment * 2)
  };
};

/**
 * Canadian minimum down payment (rules effective Dec 15, 2024):
 * 5% of the first $500k, 10% of the portion up to $1.5M, 20% of the full price at $1.5M or more.
 */
export const canadianMinimumDown = (price: number): number => {
  if (price <= 0) return 0;
  if (price >= MTG_CMHC_MAX_PRICE) return mtgRound2(price * 0.2);
  if (price <= 500_000) return mtgRound2(price * 0.05);
  return mtgRound2(25_000 + (price - 500_000) * 0.1);
};

/** CMHC premium rate for a given loan-to-value, or null when insurance is not needed / not available. */
export const cmhcPremiumRate = (ltv: number, amortizationYears: number): number | null => {
  const eps = 1e-9;
  if (ltv <= 0.8 + eps || ltv > 0.95 + eps) return null;
  const tier = MTG_CMHC_TIERS.find((t) => ltv <= t.maxLtv + eps)!;
  return tier.rate + (amortizationYears > 25 ? MTG_CMHC_LONG_AMORTIZATION_SURCHARGE : 0);
};

/**
 * Prepayments per year that count toward the region's penalty-free cap
 * (extra monthly + lump sum, plus any payment increase where the region counts it).
 */
export const cappedPrepaymentPerYear = (
  country: MortgageInputs['country'],
  extraMonthly: number,
  annualLumpSum: number,
  paymentIncrease: number,
  periodsPerYear: number
): number =>
  extraMonthly * 12 +
  annualLumpSum +
  (MTG_REGIONS[country].prepaymentCapIncludesIncrease ? paymentIncrease * periodsPerYear : 0);

/** Groups the schedule by loan year. */
export const summarizeByYear = (s: ScheduleResult): YearRow[] => {
  const years: YearRow[] = [];
  for (const row of s.rows) {
    const y = Math.ceil(row.n / s.periodsPerYear);
    let yr = years[y - 1];
    if (!yr) {
      yr = { year: y, endDate: row.date, interest: 0, principal: 0, extra: 0, endBalance: 0 };
      years.push(yr);
    }
    yr.interest = mtgRound2(yr.interest + row.interest);
    yr.principal = mtgRound2(yr.principal + row.principal);
    yr.extra = mtgRound2(yr.extra + row.extra);
    yr.endBalance = row.balance;
    yr.endDate = row.date;
  }
  return years;
};

/** Runs the whole calculation for the UI. */
export const analyzeMortgage = (raw: Partial<MortgageInputs>): Analysis => {
  const inputs = mtgSanitizeInputs(raw);
  const region = MTG_REGIONS[inputs.country];
  const notes: MtgNote[] = [];
  const money = (x: number, cents = false) => mtgFormatMoney(x, inputs.country, cents);

  const insurance: MortgageInsurance = {
    kind: 'none',
    premium: 0,
    premiumRate: 0,
    pmiMonthly: 0,
    pmiTotal: 0,
    pmiRequestDate: null,
    pmiEndDate: null
  };

  let loanAmount: number;
  let purchaseLtv = 0;
  if (inputs.mode === 'purchase') {
    const { homePrice, downPayment } = inputs;
    const base = homePrice - downPayment;
    purchaseLtv = homePrice > 0 ? base / homePrice : 0;
    loanAmount = mtgRound2(base);

    if (raw.downPayment !== undefined && num(raw.downPayment, 0) > homePrice) {
      notes.push({ level: 'error', text: 'Your down payment is larger than the home price.' });
    }

    if (region.insurance === 'cmhc' && homePrice > 0 && base > 0) {
      const minDown = canadianMinimumDown(homePrice);
      const minDownTol = Math.min(0.5, minDown * 0.01);
      const meetsMinDown = downPayment + minDownTol >= minDown;
      if (!meetsMinDown) {
        notes.push({
          level: 'error',
          text: `In Canada the minimum down payment for a ${money(homePrice)} home is ${money(minDown)}.`,
          action: {
            label: `Set to ${money(minDown)}`,
            patch: { downPayment: minDown },
            toastMessage: `Down payment set to Canadian minimum (${money(minDown)})`
          }
        });
      }
      const rate =
        homePrice < MTG_CMHC_MAX_PRICE && meetsMinDown
          ? cmhcPremiumRate(Math.min(purchaseLtv, 0.95), inputs.amortizationYears)
          : null;
      if (rate !== null) {
        insurance.kind = 'cmhc';
        insurance.premiumRate = rate;
        insurance.premium = mtgRound2(base * rate);
        loanAmount = mtgRound2(base + insurance.premium);
        notes.push({
          level: 'info',
          text: `With less than 20% down, mortgage default insurance is required. A premium of ${money(
            insurance.premium
          )} (${(rate * 100).toFixed(2)}%) has been added to your loan. In ON, QC and SK, sales tax on the premium is paid at closing.`
        });
        if (inputs.amortizationYears > MTG_CMHC_MAX_AMORTIZATION) {
          notes.push({
            level: 'error',
            text: `Insured mortgages in Canada (less than 20% down) are limited to a ${MTG_CMHC_MAX_AMORTIZATION}-year amortization.`,
            action: {
              label: `Cap at ${MTG_CMHC_MAX_AMORTIZATION} yrs`,
              patch: { amortizationYears: MTG_CMHC_MAX_AMORTIZATION },
              toastMessage: `Amortization capped at ${MTG_CMHC_MAX_AMORTIZATION} years for insured mortgage`
            }
          });
        } else if (inputs.amortizationYears > 25) {
          notes.push({
            level: 'warn',
            text: 'Insured mortgages over 25 years are only available to first-time buyers or buyers of newly built homes.'
          });
        }
      }
    }

    if (region.insurance === 'pmi' && purchaseLtv > 0.8 + 1e-9 && inputs.pmiRate > 0) {
      const pmiMonthly = mtgRound2((loanAmount * inputs.pmiRate) / 100 / 12);
      if (pmiMonthly > 0) {
        insurance.kind = 'pmi';
        insurance.pmiMonthly = pmiMonthly;
      }
    }

    if (region.insurance === 'lmi' && homePrice > 0 && base > 0 && purchaseLtv > 0.8 + 1e-9 && inputs.lmiRate > 0) {
      const lmiFraction = inputs.lmiRate / 100;
      insurance.kind = 'lmi';
      insurance.premiumRate = lmiFraction;
      insurance.premium = mtgRound2(base * lmiFraction);
      loanAmount = mtgRound2(base + insurance.premium);
      notes.push({
        level: 'info',
        text: `With less than 20% deposit (${(purchaseLtv * 100).toFixed(
          1
        )}% LVR), Australian lenders typically charge Lenders Mortgage Insurance (LMI). An estimated ${money(
          insurance.premium
        )} (${inputs.lmiRate.toFixed(2)}%) has been added to your loan — adjust the LMI rate in Other housing costs or set to 0% if waived.`
      });
    }
  } else {
    loanAmount = mtgRound2(inputs.currentBalance);
  }

  if (raw.annualRate !== undefined && num(raw.annualRate, 0) > 30) {
    notes.push({ level: 'warn', text: 'Interest rate above 30% is capped at 30% for calculation.' });
  }

  const activeOffset = region.supportsOffset ? inputs.offsetBalance : 0;

  const common = {
    principal: loanAmount,
    annualRate: inputs.annualRate,
    compounding: region.compounding,
    years: inputs.amortizationYears,
    startDate: inputs.startDate
  };

  const basePayment = regularPayment({
    ...common,
    frequency: inputs.frequency
  });
  const maxPayment = mtgRound2(basePayment * 2);

  let paymentIncrease = 0;
  if (inputs.paymentIncreaseEnabled && loanAmount > 0 && inputs.customPayment && inputs.customPayment > basePayment) {
    const clampedCustom = mtgRound2(mtgClamp(inputs.customPayment, basePayment, maxPayment));
    paymentIncrease = mtgRound2(clampedCustom - basePayment);
  }

  const plan = buildSchedule({
    ...common,
    frequency: inputs.frequency,
    extraMonthly: inputs.extraMonthly,
    extraMonthlyTiming: inputs.extraMonthlyTiming,
    annualLumpSum: inputs.annualLumpSum,
    lumpSumTiming: inputs.lumpSumTiming,
    oneTimeLumpSum: inputs.oneTimeLumpSum,
    oneTimeLumpSumDate: inputs.oneTimeLumpSumDate,
    additionalLumpSums: inputs.additionalLumpSums,
    offsetBalance: activeOffset,
    paymentIncrease
  });
  const baseline = buildSchedule({ ...common, frequency: 'monthly' });

  // US PMI (Homeowners Protection Act, 12 U.S.C. § 4902):
  // - Borrower-requested cancellation at 80% LTV (§ 4902(a)) can be accelerated by prepayments (`plan.rows`).
  // - Automatic lender termination at the earlier of 78% LTV on the initial schedule (§ 4902(b))
  //   OR the midpoint of the amortization period (§ 4902(c)), capped by early loan payoff (`plan.payoffDate`).
  // - US PMI is escrowed monthly (12×/yr), so total PMI counts monthly escrow cycles up to `pmiEndDate`
  //   rather than overbilling bi-weekly/weekly schedules due to 364/365.25 day drift.
  if (insurance.kind === 'pmi') {
    const reqThreshold = mtgRound2(inputs.homePrice * MTG_PMI_REQUEST_CANCEL_LTV);
    const autoThreshold = mtgRound2(inputs.homePrice * MTG_PMI_AUTO_CANCEL_LTV);

    let planOpening = loanAmount;
    for (const row of plan.rows) {
      if (!insurance.pmiRequestDate && planOpening <= reqThreshold + 1e-6) {
        insurance.pmiRequestDate = row.date;
        break;
      }
      planOpening = row.balance;
    }

    let baseOpening = loanAmount;
    let baselineAutoDate: Date | null = null;
    for (const row of baseline.rows) {
      if (baseOpening <= autoThreshold + 1e-6) {
        baselineAutoDate = row.date;
        break;
      }
      baseOpening = row.balance;
    }

    // Federal HPA midpoint rule (12 U.S.C. § 4902(c)): first payment after the amortization midpoint
    let baselineReason: 'ltv78' | 'midpoint' = 'ltv78';
    const midpointIdx = Math.ceil(baseline.rows.length / 2);
    const midpointRow = baseline.rows[midpointIdx];
    if (midpointRow && (!baselineAutoDate || midpointRow.date.getTime() < baselineAutoDate.getTime())) {
      baselineAutoDate = midpointRow.date;
      baselineReason = 'midpoint';
    }

    if (!insurance.pmiRequestDate && plan.payoffDate) {
      insurance.pmiRequestDate = plan.payoffDate;
    }

    let terminationReason: 'ltv78' | 'midpoint' | 'payoff' = baselineReason;
    if (baselineAutoDate && plan.payoffDate) {
      if (plan.payoffDate.getTime() < baselineAutoDate.getTime()) {
        insurance.pmiEndDate = plan.payoffDate;
        terminationReason = 'payoff';
      } else {
        insurance.pmiEndDate = baselineAutoDate;
      }
    } else if (baselineAutoDate) {
      insurance.pmiEndDate = baselineAutoDate;
    } else {
      insurance.pmiEndDate = plan.payoffDate;
      terminationReason = 'payoff';
    }

    let pmiMonths = 0;
    if (insurance.pmiEndDate) {
      const endMs = insurance.pmiEndDate.getTime();
      if (terminationReason === 'payoff') {
        // Count monthly escrow cycles up to and including the payoff date (<= handles both
        // monthly dates that align with baseline.rows and bi-weekly/weekly dates falling between them)
        for (const row of baseline.rows) {
          if (row.date.getTime() > endMs) break;
          pmiMonths++;
        }
        pmiMonths = Math.max(1, Math.min(baseline.rows.length, pmiMonths));
      } else {
        for (const row of baseline.rows) {
          if (row.date.getTime() >= endMs) break;
          pmiMonths++;
        }
      }
    }
    insurance.pmiTotal = mtgRound2(pmiMonths * insurance.pmiMonthly);

    const reqDateStr = insurance.pmiRequestDate ? mtgFormatMonthYear(insurance.pmiRequestDate, inputs.country) : '';
    const autoDateStr = insurance.pmiEndDate ? mtgFormatMonthYear(insurance.pmiEndDate, inputs.country) : '';
    const reqEarlierThanAuto = Boolean(
      insurance.pmiRequestDate &&
        insurance.pmiEndDate &&
        insurance.pmiRequestDate.getTime() < insurance.pmiEndDate.getTime() &&
        reqDateStr !== autoDateStr
    );
    const autoReasonText =
      terminationReason === 'payoff'
        ? `ends when the loan is paid off${autoDateStr ? ` (around ${autoDateStr})` : ''}`
        : terminationReason === 'midpoint'
          ? `cancels automatically at the amortization midpoint under federal HPA rules${autoDateStr ? ` (around ${autoDateStr})` : ''}`
          : `cancels automatically at 78% LTV on the original schedule${autoDateStr ? ` (around ${autoDateStr})` : ''}`;
    const dateDetails = reqEarlierThanAuto
      ? ` You can request removal at 80% LTV (around ${reqDateStr}); otherwise it ${autoReasonText}.`
      : ` It ${autoReasonText}.`;

    notes.push({
      level: 'info',
      text: `With less than 20% down, lenders usually charge private mortgage insurance (PMI): about ${money(
        insurance.pmiMonthly
      )}/month, ${money(insurance.pmiTotal)} in total.${dateDetails}`
    });
  }

  // New Zealand >80% LVR Low Equity Margin (LEM) notice (purchase mode)
  if (inputs.country === 'NZ' && inputs.mode === 'purchase' && inputs.homePrice > 0 && purchaseLtv > 0.8 + 1e-9) {
    notes.push({
      level: 'info',
      text: `With less than 20% deposit (${(purchaseLtv * 100).toFixed(
        1
      )}% LVR), New Zealand lenders typically apply a Low Equity Margin (often +0.25%–1.50% on your rate) until equity reaches 20%, subject to RBNZ LVR limits.`
    });
  }

  // LTV / LVR Cliff Nudge (15.5%–19.99% down/deposit in CA, US, and NZ purchase mode)
  if (inputs.mode === 'purchase' && inputs.homePrice > 0 && purchaseLtv > 0.8 + 1e-9 && purchaseLtv <= 0.845 + 1e-9) {
    const targetDown = mtgRound2(inputs.homePrice * 0.2);
    const needed = mtgRound2(targetDown - inputs.downPayment);
    if (needed >= 1) {
      if (insurance.kind === 'cmhc' && insurance.premium > 0) {
        notes.push({
          level: 'info',
          text: `LTV cliff: adding ${money(needed)} more down reaches 20% down (80% LTV) and eliminates ${money(
            insurance.premium
          )} in CMHC insurance.`,
          action: {
            label: 'Apply 20% down',
            patch: { downPayment: targetDown },
            toastMessage: `Down payment set to 20% (${money(targetDown)}) — CMHC eliminated`
          }
        });
      } else if (insurance.kind === 'pmi' && insurance.pmiTotal > 0) {
        notes.push({
          level: 'info',
          text: `LTV cliff: adding ${money(needed)} more down reaches 20% down (80% LTV) and eliminates ${money(
            insurance.pmiTotal
          )} in PMI.`,
          action: {
            label: 'Apply 20% down',
            patch: { downPayment: targetDown },
            toastMessage: `Down payment set to 20% (${money(targetDown)}) — PMI eliminated`
          }
        });
      } else if (insurance.kind === 'lmi' && insurance.premium > 0) {
        notes.push({
          level: 'info',
          text: `LVR cliff: adding ${money(needed)} more deposit reaches 20% deposit (80% LVR) and eliminates ${money(
            insurance.premium
          )} in LMI.`,
          action: {
            label: 'Apply 20% deposit',
            patch: { downPayment: targetDown },
            toastMessage: `Deposit set to 20% (${money(targetDown)}) — LMI eliminated`
          }
        });
      } else if (inputs.country === 'NZ') {
        notes.push({
          level: 'info',
          text: `LVR cliff: adding ${money(needed)} more deposit reaches 20% deposit (80% LVR), typically avoiding Low Equity Margin surcharges.`,
          action: {
            label: 'Apply 20% deposit',
            patch: { downPayment: targetDown },
            toastMessage: `Deposit set to 20% (${money(targetDown)}) — 80% LVR reached`
          }
        });
      }
    }
  }

  // Canada OSFI B-20 Stress-Test Reference (purchase mode)
  let stressTest: StressTestInfo | undefined;
  if (inputs.country === 'CA' && inputs.mode === 'purchase' && loanAmount > 0) {
    const qualifyingRate = mtgRound2(Math.max(inputs.annualRate + MTG_CA_STRESS_TEST_BUFFER, MTG_CA_STRESS_TEST_FLOOR));
    const qualifyingMonthlyPayment = regularPayment({
      principal: loanAmount,
      annualRate: qualifyingRate,
      compounding: region.compounding,
      years: inputs.amortizationYears,
      frequency: 'monthly'
    });
    stressTest = { qualifyingRate, qualifyingMonthlyPayment };
    notes.push({
      level: 'info',
      text: `Canada OSFI stress-test reference: lenders qualify borrowers at ${qualifyingRate.toFixed(
        2
      )}% (max of rate + 2% or 5.25%), equating to ${money(qualifyingMonthlyPayment)}/mo.`
    });
  }

  // Offset Account note (Australia & New Zealand)
  if (region.supportsOffset && activeOffset > 0 && loanAmount > 0) {
    notes.push({
      level: 'info',
      text: `Offset account active: ${money(
        activeOffset
      )} offsets mortgage interest while staying accessible, accelerating principal reduction.`
    });
  }

  if (inputs.paymentIncreaseEnabled && paymentIncrease > 0) {
    const privilegeLabel =
      inputs.country === 'CA' ? 'TD Payment Increase / RBC Double-Up privilege' : 'regular payment increase privilege';
    notes.push({
      level: 'info',
      text: `Payment increase active: paying an extra ${money(paymentIncrease, true)} each payment (${money(
        paymentIncrease * plan.periodsPerYear,
        true
      )}/year) directly toward principal (${privilegeLabel}).`
    });
  }

  if (inputs.amortizationYears > 30 && insurance.kind !== 'cmhc') {
    notes.push({ level: 'info', text: 'Amortizations longer than 30 years are uncommon and greatly increase total interest.' });
  }

  const activeLumps = collectOneTimeLumpSums(inputs);
  const isMultiLump = inputs.additionalLumpSums.length > 0 || activeLumps.length > 1;
  const recurringCtx: RecurringPrepayContext = {
    extraMonthly: inputs.extraMonthly,
    extraMonthlyTiming: inputs.extraMonthlyTiming,
    annualLumpSum: inputs.annualLumpSum,
    lumpSumTiming: inputs.lumpSumTiming,
    paymentIncrease
  };
  const lumpEval =
    loanAmount > 0
      ? evaluateScheduledLumpSums(
          inputs.startDate,
          activeLumps,
          inputs.frequency,
          inputs.amortizationYears,
          plan.numPayments,
          plan.rows,
          plan.basePayment,
          recurringCtx
        )
      : {
          anyApplied: false,
          peakYearAmount: 0,
          peakYear: null,
          peakYearCount: 0,
          byLoanYear: new Map<number, { amount: number; count: number }>(),
          applied: [] as LumpSumEntry[],
          unapplied: [] as LumpSumEntry[]
        };

  if (loanAmount > 0 && lumpEval.unapplied.length > 0) {
    const noun = isMultiLump ? 'lump sum' : 'one-time lump sum';
    for (const u of lumpEval.unapplied) {
      const dateSuffix = u.date ? ` (${mtgFormatMonthYear(mtgParseDate(u.date), inputs.country)})` : '';
      notes.push({
        level: 'info',
        text: `Your ${money(u.amount)} ${noun}${dateSuffix} falls after the loan is paid off and isn't applied.`
      });
    }
  }

  const annualLumpApplies = annualLumpSumApplies(
    inputs.annualLumpSum,
    inputs.lumpSumTiming,
    plan.numPayments,
    plan.periodsPerYear
  );
  if (loanAmount > 0 && plan.numPayments > 0 && inputs.annualLumpSum > 0 && !annualLumpApplies) {
    notes.push({
      level: 'info',
      text: `Your ${money(inputs.annualLumpSum)}/yr end-of-year lump sum isn't applied because the loan pays off in under 1 year.`
    });
  }

  const effectiveAnnualLump = annualLumpApplies ? inputs.annualLumpSum : 0;
  const yearlyPrepay = cappedPrepaymentPerYear(
    inputs.country,
    inputs.extraMonthly,
    effectiveAnnualLump,
    paymentIncrease,
    plan.periodsPerYear
  );
  const yearsSummary = summarizeByYear(plan);
  if (region.prepaymentCap && loanAmount > 0) {
    const capDollars = loanAmount * region.prepaymentCap;
    const basis = inputs.mode === 'existing' ? 'the original loan (estimated here from your current balance)' : 'the original loan';
    const countryAdj = region.lenderAdjective ?? region.name;
    // Compute actual capped prepayments for EVERY loan year directly from executed schedule rows
    // so (1) a partial final lump-sum year never masks an earlier over-cap year, (2) truncated final
    // payments never over-subtract uncapped paymentIncrease, and (3) sub-year loans don't false-warn.
    const perYear = plan.periodsPerYear;
    const extraPerPeriod = (Math.max(0, inputs.extraMonthly) * 12) / perYear;
    const excludeIncrease = !region.prepaymentCapIncludesIncrease && paymentIncrease > 0;
    const cappedByYear = new Map<number, number>();
    let maxActualYearCapped = 0;
    let maxActualYear: number | null = null;
    for (let idx = 0; idx < plan.rows.length; idx++) {
      const row = plan.rows[idx]!;
      let rowCapped = row.extra;
      if (excludeIncrease && rowCapped > 0) {
        const prevBalance = idx === 0 ? mtgRound2(loanAmount) : plan.rows[idx - 1]!.balance;
        const appliedStart =
          inputs.extraMonthlyTiming === 'start' && extraPerPeriod > 0
            ? Math.min(prevBalance, mtgRound2(extraPerPeriod))
            : 0;
        const extraEndApplied = Math.max(0, mtgRound2(row.extra - appliedStart));
        const uncappedIncreaseApplied = Math.min(paymentIncrease, extraEndApplied);
        rowCapped = Math.max(0, mtgRound2(row.extra - uncappedIncreaseApplied));
      }
      const yr = Math.floor(idx / perYear) + 1;
      const nextTotal = mtgRound2((cappedByYear.get(yr) ?? 0) + rowCapped);
      cappedByYear.set(yr, nextTotal);
      if (nextTotal > maxActualYearCapped) {
        maxActualYearCapped = nextTotal;
        maxActualYear = yr;
      }
    }

    const recurringExceedsCap =
      yearlyPrepay > capDollars + 0.5 && (plan.numPayments >= perYear || maxActualYearCapped > capDollars + 0.5);
    if (recurringExceedsCap) {
      notes.push({
        level: 'warn',
        text: `You're prepaying ${money(yearlyPrepay)}/year. Many ${countryAdj} lenders limit penalty-free prepayments to about ${
          region.prepaymentCap * 100
        }% of ${basis} per year (${money(capDollars)}). Check your mortgage terms.`
      });
    } else if (maxActualYearCapped > capDollars + 0.5 && maxActualYear !== null) {
      const yearLumpInfo = lumpEval.byLoanYear.get(maxActualYear);
      const peakLead = yearLumpInfo
        ? !isMultiLump && yearLumpInfo.count === 1
          ? `Your ${money(yearLumpInfo.amount)} one-time lump sum brings`
          : yearLumpInfo.count > 1
            ? `Your Year-${maxActualYear} lump sums (${money(yearLumpInfo.amount)}) bring`
            : `Your ${money(yearLumpInfo.amount)} lump sum brings`
        : `Your Year-${maxActualYear} prepayments reach`;
      const tailVerb = yearLumpInfo ? ` that year's prepayments to ${money(maxActualYearCapped)}` : ` ${money(maxActualYearCapped)}`;
      notes.push({
        level: 'warn',
        text: `${peakLead}${tailVerb}, which may exceed a typical ${region.prepaymentCap * 100}% annual penalty-free cap (${money(capDollars)}).`
      });
    }
  }

  const hasStrategy =
    inputs.frequency !== 'monthly' ||
    inputs.extraMonthly > 0 ||
    annualLumpApplies ||
    lumpEval.anyApplied ||
    activeOffset > 0 ||
    paymentIncrease > 0;
  const baselineMonths = baseline.numPayments;
  const planMonths = (plan.numPayments * 12) / plan.periodsPerYear;
  const hasLoan = loanAmount > 0 && plan.numPayments > 0;
  const monthlyEquivalent = mtgRound2((plan.regularPayment * plan.periodsPerYear) / 12);
  const monthlyHousingCost = mtgRound2(
    monthlyEquivalent +
      (hasLoan ? inputs.extraMonthly : 0) +
      inputs.propertyTaxYearly / 12 +
      inputs.homeInsuranceYearly / 12 +
      inputs.feesMonthly +
      insurance.pmiMonthly
  );

  return {
    inputs,
    loanAmount,
    insurance,
    plan,
    baseline,
    hasStrategy,
    interestSaved: mtgRound2(Math.max(0, baseline.totalInterest - plan.totalInterest)),
    monthsSaved: Math.max(0, Math.round(baselineMonths - planMonths)),
    effectiveAnnualRate: effectiveAnnualRate(inputs.annualRate, region.compounding),
    stressTest,
    monthlyEquivalent,
    monthlyHousingCost,
    years: yearsSummary,
    notes,
    basePayment,
    maxPayment,
    paymentIncrease
  };
};
