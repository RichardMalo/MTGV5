/**
 * TrueWealth — Formatting, live currency masking, CSV export, and Executive Brief generator.
 */

import { WLTH_CURRENCIES, WLTH_FREQUENCIES } from './presets.js';
import { CurrencyCode, WealthAnalysis } from './types.js';

const wlthMoneyFormatters = new Map<string, Intl.NumberFormat>();
const wlthMonthYearFormatters = new Map<CurrencyCode, Intl.DateTimeFormat>();
const wlthMediumDateFormatters = new Map<CurrencyCode, Intl.DateTimeFormat>();

const wlthGetMoneyFormatter = (currency: CurrencyCode, cents: boolean): Intl.NumberFormat => {
  const key = `${currency}:${cents ? 2 : 0}`;
  let fmt = wlthMoneyFormatters.get(key);
  if (!fmt) {
    const cfg = WLTH_CURRENCIES[currency] || WLTH_CURRENCIES.USD;
    fmt = new Intl.NumberFormat(cfg.locale, {
      style: 'currency',
      currency: cfg.code,
      minimumFractionDigits: cents ? 2 : 0,
      maximumFractionDigits: cents ? 2 : 0
    });
    wlthMoneyFormatters.set(key, fmt);
  }
  return fmt;
};

export const wlthFormatMoney = (amount: number, currency: CurrencyCode = 'USD', cents = false): string => {
  const threshold = cents ? 0.005 : 0.5;
  const clean = !Number.isFinite(amount) || Math.abs(amount) < threshold ? 0 : amount;
  return wlthGetMoneyFormatter(currency, cents).format(clean);
};

/** Formats compact numbers for axes & micro-cards (e.g. $50k, $1.4M, $12.8M, $1.2B). */
export const wlthFormatCompactMoney = (val: number, currency: CurrencyCode = 'USD'): string => {
  const sym = (WLTH_CURRENCIES[currency] || WLTH_CURRENCIES.USD).symbol;
  if (!Number.isFinite(val)) return `${sym}0`;
  const abs = Math.abs(val);
  if (abs < 0.5) return `${sym}0`;
  const sign = val < 0 ? '−' : '';

  const formatMajorScaled = (scaled: number): string => {
    if (scaled >= 99.95) return Math.round(scaled).toFixed(0);
    if (scaled >= 9.995) {
      const r1 = Math.round(scaled * 10) / 10;
      return r1 % 1 === 0 ? r1.toFixed(0) : r1.toFixed(1);
    }
    const r2 = Math.round(scaled * 100) / 100;
    return r2 % 1 === 0 ? r2.toFixed(0) : r2.toFixed(2).replace(/0$/, '');
  };

  if (abs >= 999_500_000_000_000) return `${sign}${sym}${abs.toExponential(1)}`;
  if (abs >= 999_500_000_000) return `${sign}${sym}${formatMajorScaled(abs / 1_000_000_000_000)}T`;
  if (abs >= 999_500_000) return `${sign}${sym}${formatMajorScaled(abs / 1_000_000_000)}B`;
  if (abs >= 999_500) return `${sign}${sym}${formatMajorScaled(abs / 1_000_000)}M`;
  if (abs >= 999.5) {
    const k = abs / 1_000;
    if (k >= 99.95) return `${sign}${sym}${Math.round(k)}k`;
    const r1 = Math.round(k * 10) / 10;
    return `${sign}${sym}${r1 % 1 === 0 ? r1.toFixed(0) : r1.toFixed(1)}k`;
  }
  return `${sign}${sym}${Math.round(abs)}`;
};

export const wlthFormatSignedMoney = (
  delta: number,
  currency: CurrencyCode = 'USD',
  cents = false,
  suffix = ''
): string => {
  const threshold = cents ? 0.005 : 0.5;
  if (!Number.isFinite(delta) || Math.abs(delta) < threshold) {
    return `+${wlthFormatMoney(0, currency, cents)}${suffix}`;
  }
  const abs = Math.abs(delta);
  const sign = delta < 0 ? '−' : '+';
  return `${sign}${wlthFormatMoney(abs, currency, cents)}${suffix}`;
};

export const formatSignedCompactMoney = (
  delta: number,
  currency: CurrencyCode = 'USD',
  suffix = ''
): string => {
  if (!Number.isFinite(delta) || Math.abs(delta) < 0.5) {
    return `+${wlthFormatCompactMoney(0, currency)}${suffix}`;
  }
  const abs = Math.abs(delta);
  const sign = delta < 0 ? '−' : '+';
  return `${sign}${wlthFormatCompactMoney(abs, currency)}${suffix}`;
};

export const wlthFormatMonthYear = (date: Date | null, currency: CurrencyCode = 'USD'): string => {
  if (!date || Number.isNaN(date.getTime())) return '—';
  let fmt = wlthMonthYearFormatters.get(currency);
  if (!fmt) {
    const cfg = WLTH_CURRENCIES[currency] || WLTH_CURRENCIES.USD;
    fmt = new Intl.DateTimeFormat(cfg.locale, { month: 'short', year: 'numeric' });
    wlthMonthYearFormatters.set(currency, fmt);
  }
  return fmt.format(date);
};

export const wlthFormatMediumDate = (date: Date | null, currency: CurrencyCode = 'USD'): string => {
  if (!date || Number.isNaN(date.getTime())) return '—';
  let fmt = wlthMediumDateFormatters.get(currency);
  if (!fmt) {
    const cfg = WLTH_CURRENCIES[currency] || WLTH_CURRENCIES.USD;
    fmt = new Intl.DateTimeFormat(cfg.locale, { month: 'short', day: 'numeric', year: 'numeric' });
    wlthMediumDateFormatters.set(currency, fmt);
  }
  return fmt.format(date);
};

export const wlthFormatDuration = (totalMonths: number): string => {
  const m = Math.max(0, Math.round(totalMonths));
  const y = Math.floor(m / 12);
  const r = m % 12;
  const parts: string[] = [];
  if (y) parts.push(`${y} yr${y === 1 ? '' : 's'}`);
  if (r || !y) parts.push(`${r} mo${r === 1 ? '' : 's'}`);
  return parts.join(' ');
};

export const formatYearsShort = (years: number): string => {
  if (!Number.isFinite(years) || years <= 0) return '0 yrs';
  if (years < 0.05) {
    const days = Math.max(1, Math.round(years * 365.25));
    return `${days} day${days === 1 ? '' : 's'}`;
  }
  const rounded = Math.round(years * 10) / 10;
  return `${rounded % 1 === 0 ? rounded.toFixed(0) : rounded.toFixed(1)} yr${rounded === 1 ? '' : 's'}`;
};

export const formatAge = (age: number): string => {
  const r = Math.round(age * 10) / 10;
  return `Age ${r % 1 === 0 ? r.toFixed(0) : r.toFixed(1)}`;
};

export const formatMultiplier = (m: number): string => {
  if (!Number.isFinite(m) || m <= 0) return '0×';
  if (m >= 100) return `${Math.round(m)}×`;
  return `${m.toFixed(1)}×`;
};

export const wlthIsoDate = (d: Date): string =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

/**
 * Normalizes unambiguous European / French-Canadian decimal-comma currency strings
 * (e.g. "1.250,50 €", "500 000,50 €", "12,50 €", "500.000,50") to dot decimals without
 * corrupting live English comma-grouped Backspace edits (e.g. "75,00" stays 7500).
 */
const normalizeWlthDecimalComma = (raw: string): string => {
  if (/\d\.\d{3},\d{1,2}(?:\s*[$£€])?\s*$/.test(raw)) {
    const lastComma = raw.lastIndexOf(',');
    return `${raw.slice(0, lastComma).replace(/\./g, '')}.${raw.slice(lastComma + 1)}`;
  }
  if (raw.includes('.')) return raw;
  const hasUnambiguousEuMarker =
    /\d[\s\u00A0\u202F]\d{3},\d{1,2}(?:\s*[$£€])?\s*$/.test(raw) ||
    /,\d{1,2}\s*[$£€]\s*$/.test(raw);
  if (hasUnambiguousEuMarker) {
    const lastComma = raw.lastIndexOf(',');
    return `${raw.slice(0, lastComma)}.${raw.slice(lastComma + 1)}`;
  }
  return raw;
};

/** Parses a possibly comma- or currency-formatted numeric string into a finite number (or NaN). */
export const wlthParseCurrencyInput = (raw: string): number => {
  const normalized = normalizeWlthDecimalComma(raw);
  const cleaned = normalized.replace(/[^0-9.-]/g, '');
  if (!cleaned || cleaned === '-' || cleaned === '.' || cleaned === '-.') return NaN;
  const n = parseFloat(cleaned);
  return Number.isFinite(n) ? n : NaN;
};

/** Formats a finite number with thousand separators for display inside currency text inputs. */
export const wlthFormatCurrencyInput = (value: number, maxDecimals = 2): string => {
  if (!Number.isFinite(value)) return '';
  const rounded = Math.round(value * Math.pow(10, maxDecimals)) / Math.pow(10, maxDecimals);
  const isNeg = rounded < 0;
  const abs = Math.abs(rounded);
  const [intPart, decPart] = String(abs).split('.');
  const formattedInt = (intPart || '0').replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  return `${isNeg ? '-' : ''}${formattedInt}${decPart !== undefined ? `.${decPart}` : ''}`;
};

/**
 * Formats a live-typed currency string with thousand separators while preserving the user's
 * caret position and allowing in-progress decimal typing.
 */
export const wlthFormatLiveCurrencyInput = (
  raw: string,
  caretPos: number,
  maxDecimals = 2
): { value: string; caret: number } => {
  const source = normalizeWlthDecimalComma(raw);
  const clampedCaret = Math.max(0, Math.min(source.length, caretPos));
  let sigBeforeCaret = 0;
  let seenDotBefore = false;
  let decBeforeCaret = 0;
  for (let i = 0; i < clampedCaret; i++) {
    const ch = source[i]!;
    if (ch >= '0' && ch <= '9') {
      if (!seenDotBefore) {
        sigBeforeCaret++;
      } else if (decBeforeCaret < maxDecimals) {
        sigBeforeCaret++;
        decBeforeCaret++;
      }
    } else if (ch === '.' && !seenDotBefore) {
      seenDotBefore = true;
      if (maxDecimals > 0) sigBeforeCaret++;
    }
  }

  let intDigits = '';
  let decDigits = '';
  let hasDot = false;
  for (let i = 0; i < source.length; i++) {
    const ch = source[i]!;
    if (ch >= '0' && ch <= '9') {
      if (hasDot) {
        if (decDigits.length < maxDecimals) decDigits += ch;
      } else {
        intDigits += ch;
      }
    } else if (ch === '.' && !hasDot) {
      hasDot = true;
    }
  }

  const emitDot = hasDot && maxDecimals > 0;
  if (!intDigits && !emitDot) {
    return { value: '', caret: 0 };
  }

  const strippedLeadingZeros = intDigits.replace(/^0+(?=\d)/, '');
  const zerosRemoved = intDigits.length - strippedLeadingZeros.length;
  const prependedZero = !strippedLeadingZeros && emitDot ? 1 : 0;
  const normalizedInt = strippedLeadingZeros || (emitDot ? '0' : '');
  const adjustedSigBefore = Math.max(
    0,
    sigBeforeCaret - Math.min(zerosRemoved, sigBeforeCaret) + (seenDotBefore ? prependedZero : 0)
  );

  const formattedInt = normalizedInt.replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  const formatted = emitDot ? `${formattedInt}.${decDigits}` : formattedInt;

  let nextCaret = formatted.length;
  if (adjustedSigBefore === 0) {
    nextCaret = 0;
  } else {
    let seen = 0;
    for (let i = 0; i < formatted.length; i++) {
      const ch = formatted[i]!;
      if ((ch >= '0' && ch <= '9') || ch === '.') {
        seen++;
        if (seen === adjustedSigBefore) {
          nextCaret = i + 1;
          break;
        }
      }
    }
  }

  return { value: formatted, caret: nextCaret };
};

export const wlthBuildCsvFilename = (a: WealthAnalysis, view: 'yearly' | 'period' = 'yearly'): string => {
  const inp = a.inputs;
  const fmtAgeSlug = (v: number) => {
    const r = Math.round(v * 10) / 10;
    return r % 1 === 0 ? r.toFixed(0) : r.toFixed(1);
  };
  const horizonSlug =
    inp.mode === 'age'
      ? `age${fmtAgeSlug(inp.startAge)}-${fmtAgeSlug(inp.startAge + a.plan.horizonYears)}`
      : a.plan.horizonYears < 1
        ? a.plan.horizonMonths < 1 && a.plan.horizonYears > 0
          ? `${Math.max(1, Math.round(a.plan.horizonYears * 365.25))}days`
          : `${Math.max(1, Math.round(a.plan.horizonMonths))}mos`
        : `${Math.round(a.plan.horizonYears)}yrs`;
  const rateSlug = `${Math.round(inp.annualReturn * 100) / 100}pct`;
  return `truewealth-${inp.currency}-${horizonSlug}-${rateSlug}-${view}.csv`;
};

export const wlthBuildScheduleCsv = (a: WealthAnalysis, view: 'yearly' | 'period' = 'yearly'): string => {
  const includeAge = a.inputs.mode === 'age';
  if (view === 'period') {
    const lines = [
      includeAge
        ? 'Period #,Year,Date,Age,Contribution (Nominal),Growth (Nominal),Fee Drag (Nominal),Balance (Nominal),Balance (Todays Dollars),Cumulative Invested (Nominal),Cumulative Growth (Nominal)'
        : 'Period #,Year,Date,Contribution (Nominal),Growth (Nominal),Fee Drag (Nominal),Balance (Nominal),Balance (Todays Dollars),Cumulative Invested (Nominal),Cumulative Growth (Nominal)'
    ];
    for (const r of a.plan.rows) {
      const cols = [
        r.n,
        r.year,
        wlthIsoDate(r.date),
        ...(includeAge ? [r.age.toFixed(1)] : []),
        r.contribution.toFixed(2),
        r.growth.toFixed(2),
        r.feeDrag.toFixed(2),
        r.balance.toFixed(2),
        r.realBalance.toFixed(2),
        r.cumulativeContributed.toFixed(2),
        r.cumulativeGrowth.toFixed(2)
      ];
      lines.push(cols.join(','));
    }
    return lines.join('\n');
  }

  const lines = [
    includeAge
      ? 'Year,Calendar Year,Age,Contributed (Nominal),Growth (Nominal),Fee Drag (Nominal),Ending Balance (Nominal),Ending Balance (Todays Dollars),Cumulative Invested (Nominal),Cumulative Growth (Nominal)'
      : 'Year,Calendar Year,Contributed (Nominal),Growth (Nominal),Fee Drag (Nominal),Ending Balance (Nominal),Ending Balance (Todays Dollars),Cumulative Invested (Nominal),Cumulative Growth (Nominal)'
  ];
  for (const y of a.plan.years) {
    const cols = [
      y.year,
      y.calendarYear,
      ...(includeAge ? [y.age.toFixed(1)] : []),
      y.contributed.toFixed(2),
      y.growth.toFixed(2),
      y.feeDrag.toFixed(2),
      y.endBalance.toFixed(2),
      y.realEndBalance.toFixed(2),
      y.cumulativeContributed.toFixed(2),
      y.cumulativeGrowth.toFixed(2)
    ];
    lines.push(cols.join(','));
  }
  return lines.join('\n');
};

export const wlthBuildExecutiveSummary = (a: WealthAnalysis, pinned?: WealthAnalysis | null): string => {
  const inp = a.inputs;
  const cur = inp.currency;
  const money = (x: number, cents = false) => wlthFormatMoney(x, cur, cents);
  const depositMoney = (x: number) => money(x, Math.abs(x - Math.round(x)) >= 0.005);
  const freq = WLTH_FREQUENCIES[inp.frequency];
  const lines: string[] = [];

  lines.push(`TrueWealth — Executive Wealth Projection (${cur})`);
  if (inp.mode === 'age') {
    const effectiveEndAge = Math.round((inp.startAge + a.plan.horizonYears) * 10) / 10;
    lines.push(
      `Horizon: Age ${inp.startAge} → Age ${effectiveEndAge} (${formatYearsShort(a.plan.horizonYears)} · ${a.plan.startDate.getFullYear()}–${a.plan.endDate.getFullYear()})`
    );
  } else {
    const dateDurStr =
      a.plan.horizonMonths === 0 && a.plan.horizonYears > 0
        ? formatYearsShort(a.plan.horizonYears)
        : wlthFormatDuration(a.plan.horizonMonths);
    lines.push(
      `Horizon: ${wlthFormatMonthYear(a.plan.startDate, cur)} → ${wlthFormatMonthYear(a.plan.endDate, cur)} (${dateDurStr})`
    );
  }

  const extras: string[] = [];
  if (inp.ageStepEnabled && inp.ageStepMilestones.length > 0) {
    const stepsText = inp.ageStepMilestones
      .slice()
      .sort((x, y) => x.age - y.age)
      .map((m) => `Age ${m.age}→${wlthFormatCompactMoney(m.amount, cur)}`)
      .join(', ');
    extras.push(`Age step-ups (${stepsText})`);
  }
  if (inp.intervalStepEnabled && inp.intervalStepAmount > 0) {
    extras.push(`+${depositMoney(inp.intervalStepAmount)}${freq.shortLabel} every ${inp.intervalStepYears} yr${inp.intervalStepYears === 1 ? '' : 's'}`);
  }
  if (inp.annualEscalation > 0) extras.push(`+${inp.annualEscalation}%/yr raise`);
  if (inp.annualLumpSum > 0) extras.push(`+${depositMoney(inp.annualLumpSum)}/yr lump sum`);
  const boostDateValid =
    !!inp.oneTimeBoostDate &&
    /^\d{4}-\d{2}-\d{2}$/.test(inp.oneTimeBoostDate) &&
    (() => {
      const [y, m, d] = inp.oneTimeBoostDate.split('-').map(Number);
      if (!y || !m || !d || y < 1900 || y > 2200 || m < 1 || m > 12 || d < 1 || d > 31) return false;
      const dt = new Date(y, m - 1, d);
      return dt.getFullYear() === y && dt.getMonth() === m - 1 && dt.getDate() === d;
    })();
  if (inp.oneTimeBoost > 0 && (!boostDateValid || inp.oneTimeBoostDate <= wlthIsoDate(a.plan.endDate))) {
    extras.push(`+${depositMoney(inp.oneTimeBoost)} boost`);
  }
  const extraStr = extras.length ? ` | ${extras.join(', ')}` : '';

  lines.push(
    `Deposits: ${depositMoney(inp.startingSum)} start + ${depositMoney(inp.contributionAmount)} ${freq.noun} (${depositMoney(a.annualContribution)}/yr)${extraStr}`
  );
  lines.push(
    `Assumptions: ${inp.annualReturn}% annual return | ${inp.feeRate}% fee | ${inp.inflationRate}% inflation | ${inp.safeWithdrawalRate}% SWR`
  );
  lines.push(
    `Projected Portfolio (Nominal): ${money(a.plan.endingBalance)} (${formatMultiplier(a.plan.growthMultiplier)} your money)`
  );
  lines.push(
    `Today's Purchasing Power: ${money(a.plan.realEndingBalance)} (after ${inp.inflationRate}%/yr inflation)`
  );
  lines.push(
    a.plan.totalGrowth <= -0.5
      ? `Composition: ${money(a.plan.totalInvested)} invested ${wlthFormatSignedMoney(a.plan.totalGrowth, cur)} net market loss`
      : `Composition: ${money(a.plan.totalInvested)} invested ${wlthFormatSignedMoney(a.plan.totalGrowth, cur)} compound growth (${Math.max(0, a.plan.growthSharePct).toFixed(1)}%)`
  );
  lines.push(
    `Sustainable Income (${inp.safeWithdrawalRate}% SWR): ${money(a.plan.monthlySafeWithdrawal)}/mo nominal (${money(a.plan.realMonthlySafeWithdrawal)}/mo in today's dollars)`
  );

  if (a.advantageOverHysa >= 100) {
    lines.push(`Compounding Advantage vs. 4% HYSA: +${money(a.advantageOverHysa)}`);
  }

  if (pinned && pinned.hasPlan && pinned.inputs.currency === cur) {
    const diffNom = a.plan.endingBalance - pinned.plan.endingBalance;
    const diffReal = a.plan.realEndingBalance - pinned.plan.realEndingBalance;
    lines.push(
      `vs. Pinned Plan A: ${wlthFormatSignedMoney(diffNom, cur)} nominal (${wlthFormatSignedMoney(diffReal, cur)} today's dollars)`
    );
  }

  return lines.join('\n');
};
