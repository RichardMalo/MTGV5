/**
 * TrueWealth — Formatting, live currency masking, CSV export, and Executive Brief generator.
 */

import { CURRENCIES, FREQUENCIES } from './presets.js';
import { CurrencyCode, WealthAnalysis } from './types.js';

const moneyFormatters = new Map<string, Intl.NumberFormat>();
const monthYearFormatters = new Map<CurrencyCode, Intl.DateTimeFormat>();

const getMoneyFormatter = (currency: CurrencyCode, cents: boolean): Intl.NumberFormat => {
  const key = `${currency}:${cents ? 2 : 0}`;
  let fmt = moneyFormatters.get(key);
  if (!fmt) {
    const cfg = CURRENCIES[currency] || CURRENCIES.USD;
    fmt = new Intl.NumberFormat(cfg.locale, {
      style: 'currency',
      currency: cfg.code,
      minimumFractionDigits: cents ? 2 : 0,
      maximumFractionDigits: cents ? 2 : 0
    });
    moneyFormatters.set(key, fmt);
  }
  return fmt;
};

export const formatMoney = (amount: number, currency: CurrencyCode = 'USD', cents = false): string =>
  getMoneyFormatter(currency, cents).format(Number.isFinite(amount) ? amount : 0);

/** Formats compact numbers for axes & micro-cards (e.g. $50k, $1.4M, $12.8M, $1.2B). */
export const formatCompactMoney = (val: number, currency: CurrencyCode = 'USD'): string => {
  const sym = (CURRENCIES[currency] || CURRENCIES.USD).symbol;
  if (!Number.isFinite(val)) return `${sym}0`;
  const abs = Math.abs(val);
  if (abs < 0.5) return `${sym}0`;
  const sign = val < 0 ? '−' : '';

  if (abs >= 999_950_000) {
    const b = Math.round((abs / 1_000_000_000) * 100) / 100;
    const str =
      b >= 100
        ? b.toFixed(0)
        : b >= 10
          ? b % 1 === 0
            ? b.toFixed(0)
            : b.toFixed(1)
          : b % 1 === 0
            ? b.toFixed(0)
            : b.toFixed(2).replace(/0$/, '');
    return `${sign}${sym}${str}B`;
  }
  if (abs >= 999_950) {
    const m = Math.round((abs / 1_000_000) * 100) / 100;
    const str = m >= 100 ? m.toFixed(0) : m >= 10 ? (m % 1 === 0 ? m.toFixed(0) : m.toFixed(1)) : m % 1 === 0 ? m.toFixed(0) : m.toFixed(2).replace(/0$/, '');
    return `${sign}${sym}${str}M`;
  }
  if (abs >= 999.5) {
    const k = Math.round((abs / 1_000) * 10) / 10;
    return `${sign}${sym}${k >= 100 || k % 1 === 0 ? Math.round(k) : k.toFixed(1)}k`;
  }
  return `${sign}${sym}${Math.round(abs)}`;
};

export const formatSignedMoney = (
  delta: number,
  currency: CurrencyCode = 'USD',
  cents = false,
  suffix = ''
): string => {
  const abs = Math.abs(delta);
  const sign = delta < 0 ? '−' : '+';
  return `${sign}${formatMoney(abs, currency, cents)}${suffix}`;
};

export const formatSignedCompactMoney = (
  delta: number,
  currency: CurrencyCode = 'USD',
  suffix = ''
): string => {
  const abs = Math.abs(delta);
  const sign = delta < 0 ? '−' : '+';
  return `${sign}${formatCompactMoney(abs, currency)}${suffix}`;
};

export const formatMonthYear = (date: Date | null, currency: CurrencyCode = 'USD'): string => {
  if (!date) return '—';
  let fmt = monthYearFormatters.get(currency);
  if (!fmt) {
    const cfg = CURRENCIES[currency] || CURRENCIES.USD;
    fmt = new Intl.DateTimeFormat(cfg.locale, { month: 'short', year: 'numeric' });
    monthYearFormatters.set(currency, fmt);
  }
  return fmt.format(date);
};

export const formatDuration = (totalMonths: number): string => {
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

export const isoDate = (d: Date): string =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

/** Parses a possibly comma- or currency-formatted numeric string into a finite number (or NaN). */
export const parseCurrencyInput = (raw: string): number => {
  const cleaned = raw.replace(/[^0-9.-]/g, '');
  if (!cleaned || cleaned === '-' || cleaned === '.' || cleaned === '-.') return NaN;
  const n = parseFloat(cleaned);
  return Number.isFinite(n) ? n : NaN;
};

/** Formats a finite number with thousand separators for display inside currency text inputs. */
export const formatCurrencyInput = (value: number, maxDecimals = 2): string => {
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
export const formatLiveCurrencyInput = (
  raw: string,
  caretPos: number,
  maxDecimals = 2
): { value: string; caret: number } => {
  const clampedCaret = Math.max(0, Math.min(raw.length, caretPos));
  let sigBeforeCaret = 0;
  let seenDotBefore = false;
  for (let i = 0; i < clampedCaret; i++) {
    const ch = raw[i]!;
    if (ch >= '0' && ch <= '9') {
      sigBeforeCaret++;
    } else if (ch === '.' && !seenDotBefore && maxDecimals > 0) {
      sigBeforeCaret++;
      seenDotBefore = true;
    }
  }

  let intDigits = '';
  let decDigits = '';
  let hasDot = false;
  for (let i = 0; i < raw.length; i++) {
    const ch = raw[i]!;
    if (ch >= '0' && ch <= '9') {
      if (hasDot) {
        if (decDigits.length < maxDecimals) decDigits += ch;
      } else {
        intDigits += ch;
      }
    } else if (ch === '.' && !hasDot && maxDecimals > 0) {
      hasDot = true;
    }
  }

  if (!intDigits && !hasDot) {
    return { value: '', caret: 0 };
  }

  const strippedLeadingZeros = intDigits.replace(/^0+(?=\d)/, '');
  const zerosRemoved = intDigits.length - strippedLeadingZeros.length;
  const normalizedInt = strippedLeadingZeros || (hasDot ? '0' : '');
  const adjustedSigBefore = Math.max(0, sigBeforeCaret - Math.min(zerosRemoved, sigBeforeCaret));

  const formattedInt = normalizedInt.replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  const formatted = hasDot ? `${formattedInt}.${decDigits}` : formattedInt;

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

export const buildCsvFilename = (a: WealthAnalysis, view: 'yearly' | 'period' = 'yearly'): string => {
  const inp = a.inputs;
  const horizonSlug =
    inp.mode === 'age'
      ? `age${Math.round(inp.startAge)}-${Math.round(inp.endAge)}`
      : `${Math.round(a.plan.horizonYears)}yrs`;
  const rateSlug = `${Math.round(inp.annualReturn * 100) / 100}pct`;
  return `truewealth-${inp.currency}-${horizonSlug}-${rateSlug}-${view}.csv`;
};

export const buildScheduleCsv = (a: WealthAnalysis, view: 'yearly' | 'period' = 'yearly'): string => {
  if (view === 'period') {
    const lines = [
      'Period #,Year,Date,Age,Contribution,Growth,Balance (Nominal),Balance (Todays Dollars),Cumulative Invested,Cumulative Growth'
    ];
    for (const r of a.plan.rows) {
      lines.push(
        [
          r.n,
          r.year,
          isoDate(r.date),
          r.age.toFixed(1),
          r.contribution.toFixed(2),
          r.growth.toFixed(2),
          r.balance.toFixed(2),
          r.realBalance.toFixed(2),
          r.cumulativeContributed.toFixed(2),
          r.cumulativeGrowth.toFixed(2)
        ].join(',')
      );
    }
    return lines.join('\n');
  }

  const lines = [
    'Year,Calendar Year,Age,Contributed,Growth,Fee Drag,Ending Balance (Nominal),Ending Balance (Todays Dollars),Cumulative Invested,Cumulative Growth'
  ];
  for (const y of a.plan.years) {
    lines.push(
      [
        y.year,
        y.calendarYear,
        y.age.toFixed(1),
        y.contributed.toFixed(2),
        y.growth.toFixed(2),
        y.feeDrag.toFixed(2),
        y.endBalance.toFixed(2),
        y.realEndBalance.toFixed(2),
        y.cumulativeContributed.toFixed(2),
        y.cumulativeGrowth.toFixed(2)
      ].join(',')
    );
  }
  return lines.join('\n');
};

export const buildExecutiveSummary = (a: WealthAnalysis, pinned?: WealthAnalysis | null): string => {
  const inp = a.inputs;
  const cur = inp.currency;
  const money = (x: number, cents = false) => formatMoney(x, cur, cents);
  const freq = FREQUENCIES[inp.frequency];
  const lines: string[] = [];

  lines.push(`TrueWealth — Executive Wealth Projection (${cur})`);
  if (inp.mode === 'age') {
    lines.push(
      `Horizon: Age ${inp.startAge} → Age ${inp.endAge} (${formatYearsShort(a.plan.horizonYears)} · ${a.plan.startDate.getFullYear()}–${a.plan.endDate.getFullYear()})`
    );
  } else {
    lines.push(
      `Horizon: ${formatMonthYear(a.plan.startDate, cur)} → ${formatMonthYear(a.plan.endDate, cur)} (${formatDuration(a.plan.horizonMonths)})`
    );
  }

  const extras: string[] = [];
  if (inp.ageStepEnabled && inp.ageStepMilestones.length > 0) {
    const stepsText = inp.ageStepMilestones
      .slice()
      .sort((x, y) => x.age - y.age)
      .map((m) => `Age ${m.age}→${formatCompactMoney(m.amount, cur)}`)
      .join(', ');
    extras.push(`Age step-ups (${stepsText})`);
  }
  if (inp.intervalStepEnabled && inp.intervalStepAmount > 0) {
    extras.push(`+${money(inp.intervalStepAmount)}${freq.shortLabel} every ${inp.intervalStepYears} yr${inp.intervalStepYears === 1 ? '' : 's'}`);
  }
  if (inp.annualEscalation > 0) extras.push(`+${inp.annualEscalation}%/yr raise`);
  if (inp.annualLumpSum > 0) extras.push(`+${money(inp.annualLumpSum)}/yr lump sum`);
  if (inp.oneTimeBoost > 0) extras.push(`+${money(inp.oneTimeBoost)} boost`);
  const extraStr = extras.length ? ` | ${extras.join(', ')}` : '';

  lines.push(
    `Deposits: ${money(inp.startingSum)} start + ${money(inp.contributionAmount)} ${freq.noun} (${money(a.annualContribution)}/yr)${extraStr}`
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
    `Composition: ${money(a.plan.totalInvested)} invested + ${money(a.plan.totalGrowth)} compound growth (${a.plan.growthSharePct.toFixed(1)}%)`
  );
  lines.push(
    `Sustainable Income (${inp.safeWithdrawalRate}% SWR): ${money(a.plan.monthlySafeWithdrawal)}/mo nominal (${money(a.plan.realMonthlySafeWithdrawal)}/mo in today's dollars)`
  );

  if (a.advantageOverHysa >= 100) {
    lines.push(`Compounding Advantage vs. 4% HYSA: +${money(a.advantageOverHysa)}`);
  }

  if (pinned && pinned.hasPlan) {
    const diffNom = a.plan.endingBalance - pinned.plan.endingBalance;
    const diffReal = a.plan.realEndingBalance - pinned.plan.realEndingBalance;
    lines.push(
      `vs. Pinned Plan A: ${formatSignedMoney(diffNom, cur)} nominal (${formatSignedMoney(diffReal, cur)} today's dollars)`
    );
  }

  return lines.join('\n');
};
