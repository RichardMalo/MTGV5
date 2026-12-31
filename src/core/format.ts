/**
 * Display formatting, currency input parsing/masking, CSV export, and Executive Brief helpers.
 */

import { Analysis, Country } from './types.js';
import { MTG_FREQUENCIES, MTG_REGIONS } from './regions.js';

const mtgMoneyFormatters = new Map<string, Intl.NumberFormat>();
const mtgCurrencySymbolCache = new Map<Country, string>();
const mtgMonthYearFormatters = new Map<Country, Intl.DateTimeFormat>();
const mtgShortMonthFormatters = new Map<Country, Intl.DateTimeFormat>();
const mtgShortMonthDayFormatters = new Map<Country, Intl.DateTimeFormat>();

/** Returns the localized narrow currency symbol for a supported country ('£' for UK, '$' for CA/US/AU/NZ). */
export const mtgCurrencySymbol = (country: Country): string => {
  const cached = mtgCurrencySymbolCache.get(country);
  if (cached !== undefined) return cached;
  const r = MTG_REGIONS[country] || MTG_REGIONS.CA;
  let sym = r.currency === 'GBP' ? '£' : '$';
  try {
    const part = new Intl.NumberFormat(r.locale, { style: 'currency', currency: r.currency })
      .formatToParts(0)
      .find((p) => p.type === 'currency');
    const stripped = part?.value.replace(/[A-Z\s]/g, '');
    if (stripped) sym = stripped;
  } catch {
    /* keep deterministic fallback */
  }
  mtgCurrencySymbolCache.set(country, sym);
  return sym;
};

const mtgGetMoneyFormatter = (country: Country, cents: boolean): Intl.NumberFormat => {
  const key = `${country}:${cents ? 2 : 0}`;
  let fmt = mtgMoneyFormatters.get(key);
  if (!fmt) {
    const r = MTG_REGIONS[country];
    fmt = new Intl.NumberFormat(r.locale, {
      style: 'currency',
      currency: r.currency,
      minimumFractionDigits: cents ? 2 : 0,
      maximumFractionDigits: cents ? 2 : 0
    });
    mtgMoneyFormatters.set(key, fmt);
  }
  return fmt;
};

export const mtgFormatMoney = (amount: number, country: Country, cents = false): string => {
  const threshold = cents ? 0.005 : 0.5;
  const clean = !Number.isFinite(amount) || Math.abs(amount) < threshold ? 0 : amount;
  return mtgGetMoneyFormatter(country, cents).format(clean);
};

export const mtgFormatMonthYear = (date: Date | null, country: Country): string => {
  if (!date || Number.isNaN(date.getTime())) return '—';
  let fmt = mtgMonthYearFormatters.get(country);
  if (!fmt) {
    fmt = new Intl.DateTimeFormat(MTG_REGIONS[country].locale, { month: 'short', year: 'numeric' });
    mtgMonthYearFormatters.set(country, fmt);
  }
  return fmt.format(date);
};

export const formatShortDate = (date: Date, country: Country, includeDay = false): string => {
  if (!date || Number.isNaN(date.getTime())) return '—';
  const map = includeDay ? mtgShortMonthDayFormatters : mtgShortMonthFormatters;
  let fmt = map.get(country);
  if (!fmt) {
    fmt = new Intl.DateTimeFormat(
      MTG_REGIONS[country].locale,
      includeDay ? { month: 'short', day: 'numeric' } : { month: 'short' }
    );
    map.set(country, fmt);
  }
  return fmt.format(date);
};

export const mtgFormatDuration = (totalMonths: number): string => {
  if (!Number.isFinite(totalMonths)) return '0 mos';
  const m = Math.max(0, Math.round(totalMonths));
  const y = Math.floor(m / 12);
  const r = m % 12;
  const parts: string[] = [];
  if (y) parts.push(`${y} yr${y === 1 ? '' : 's'}`);
  if (r || !y) parts.push(`${r} mo${r === 1 ? '' : 's'}`);
  return parts.join(' ');
};

export const mtgIsoDate = (d: Date): string =>
  `${String(d.getFullYear()).padStart(4, '0')}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

/**
 * Normalizes unambiguous French-Canadian / European decimal-comma currency strings
 * (e.g. "500 000,50 $", "500 000,50", "12,50 €", "500.000,50") to dot decimals.
 * Critically, plain English comma-grouped strings being backspaced (e.g. "770,00" from "770,000"
 * or "1,000,00" from "1,000,000") are NOT converted to decimals so deleting digits never collapses by 1000×.
 */
const normalizeDecimalComma = (raw: string, liveTyping = false): string => {
  // Dot-grouped European format (e.g. "500.000,50" or "1.234,56 €")
  if (/\d\.\d{3},\d{1,2}(?:\s*[$£€])?\s*$/.test(raw)) {
    const lastComma = raw.lastIndexOf(',');
    return `${raw.slice(0, lastComma).replace(/\./g, '')}.${raw.slice(lastComma + 1)}`;
  }
  if (raw.includes('.')) return raw;
  // Space-grouped French-Canadian/European ("500 000,50") or explicit trailing currency symbol ("12,50 $", "12,50 €")
  const hasUnambiguousEuMarker =
    /\d[\s\u00A0\u202F]\d{3},\d{1,2}(?:\s*[$£€])?\s*$/.test(raw) ||
    /,\d{1,2}\s*[$£€]\s*$/.test(raw);
  if (hasUnambiguousEuMarker) {
    const lastComma = raw.lastIndexOf(',');
    return `${raw.slice(0, lastComma)}.${raw.slice(lastComma + 1)}`;
  }
  // In non-live parsing (e.g. paste/parse helper), also allow simple single-comma decimal like "12,50"
  // only when it cannot be a truncated thousands string (no leading comma groups and <= 2 digits before comma or trailing symbol)
  if (!liveTyping && /^\s*[$£€]?\s*-?\d{1,2},\d{1,2}\s*$/.test(raw)) {
    const lastComma = raw.lastIndexOf(',');
    return `${raw.slice(0, lastComma)}.${raw.slice(lastComma + 1)}`;
  }
  return raw;
};

/** Parses a possibly comma- or currency-formatted numeric string into a finite number (or NaN). */
export const mtgParseCurrencyInput = (raw: string): number => {
  const normalized = normalizeDecimalComma(raw, false);
  const cleaned = normalized.replace(/[^0-9.-]/g, '');
  if (!cleaned || cleaned === '-' || cleaned === '.' || cleaned === '-.') return NaN;
  const n = parseFloat(cleaned);
  return Number.isFinite(n) ? n : NaN;
};

/** Formats a finite number with thousand separators for display inside currency text inputs. */
export const mtgFormatCurrencyInput = (value: number, maxDecimals = 2): string => {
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
 * caret position and allowing in-progress decimal typing (e.g. "3,287." or "3,287.50").
 */
export const mtgFormatLiveCurrencyInput = (
  raw: string,
  caretPos: number,
  maxDecimals = 2
): { value: string; caret: number } => {
  const source = normalizeDecimalComma(raw, true);
  const clampedCaret = Math.max(0, Math.min(source.length, caretPos));
  // Count significant characters (digits and first decimal point) before the caret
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

  // Strip everything except digits and the first decimal point; discard fractional digits when maxDecimals === 0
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

  // Normalize leading zeros on integer part (keep a single '0' if all zeros or before decimal)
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

  // Map significant-char index back into formatted string index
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

/** Formats a signed money delta with typographic minus sign (e.g. "−$184/mo", "+$120/mo"). */
export const mtgFormatSignedMoney = (
  delta: number,
  country: Country,
  cents = false,
  suffix = ''
): string => {
  const threshold = cents ? 0.005 : 0.5;
  if (!Number.isFinite(delta) || Math.abs(delta) < threshold) {
    return `+${mtgFormatMoney(0, country, cents)}${suffix}`;
  }
  const abs = Math.abs(delta);
  const sign = delta < 0 ? '−' : '+';
  return `${sign}${mtgFormatMoney(abs, country, cents)}${suffix}`;
};

/** Generates a descriptive CSV filename (e.g. "truemortgagemath-CA-616k-5pct.csv"). */
export const mtgBuildCsvFilename = (a: Analysis): string => {
  const c = a.inputs.country;
  const loan = Math.max(0, a.loanAmount);
  let loanSlug: string;
  if (loan >= 999_500) {
    const m = Math.round((loan / 1_000_000) * 10) / 10;
    loanSlug = `${m % 1 === 0 ? m.toFixed(0) : m.toFixed(1)}M`;
  } else if (loan >= 1_000) {
    loanSlug = `${Math.round(loan / 1_000)}k`;
  } else {
    loanSlug = String(Math.round(loan));
  }
  const rateNum = Math.round(a.inputs.annualRate * 100) / 100;
  const rateSlug = `${rateNum}pct`;
  return `truemortgagemath-${c}-${loanSlug}-${rateSlug}.csv`;
};

export const mtgCsvCell = (val: string | number): string => {
  const s = String(val);
  // Neutralize spreadsheet formula triggers on text cells (Excel / Google Sheets / LibreOffice),
  // including formulas preceded by leading spaces or control whitespace.
  const safe = typeof val === 'string' && (/^\s*[=+\-@]/.test(s) || /^[\t\r\n]/.test(s)) ? `'${s}` : s;
  return /[",\r\n]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
};
const csvCell = mtgCsvCell;

/**
 * Builds a self-documenting payment-by-payment CSV:
 * - 6 scenario assumption header rows (Country, Home Price/Balance, Loan Amount, Rate + Compounding, Frequency, Extra Payments)
 * - Blank separator row
 * - Currency-labeled table header + pure numeric payment rows (spreadsheet formula friendly)
 */
const isValidIsoDateForExport = (s: string): boolean => {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s);
  if (!m) return false;
  const y = Number(m[1]);
  const mo = Number(m[2]);
  const d = Number(m[3]);
  const dt = new Date(y, mo - 1, d);
  return dt.getFullYear() === y && dt.getMonth() === mo - 1 && dt.getDate() === d;
};

const appliedLumpSumsForExport = (a: Analysis): Array<{ amount: number; date: string }> => {
  const inp = a.inputs;
  const rows = a.plan.rows;
  if (a.plan.numPayments <= 0 || rows.length === 0) return [];
  const all = [
    ...(inp.oneTimeLumpSum > 0 ? [{ amount: inp.oneTimeLumpSum, date: inp.oneTimeLumpSumDate }] : []),
    ...(inp.additionalLumpSums ?? []).filter((e) => e.amount > 0)
  ];
  const basePmt = a.plan.basePayment ?? a.basePayment;
  const perYear = a.plan.periodsPerYear;
  const finalRow = rows[a.plan.numPayments - 1];
  let finalRemCap = 0;
  if (finalRow && (finalRow.scheduled >= basePmt - 0.005 || finalRow.extra > 0.005)) {
    const extraPerPeriod = (Math.max(0, inp.extraMonthly) * 12) / perYear;
    const isFinalAnnualLump =
      inp.annualLumpSum > 0 &&
      (inp.lumpSumTiming === 'start'
        ? (a.plan.numPayments - 1) % perYear === 0
        : a.plan.numPayments % perYear === 0);
    const plannedRecurring =
      extraPerPeriod + Math.max(0, a.paymentIncrease) + (isFinalAnnualLump ? inp.annualLumpSum : 0);
    finalRemCap = Math.max(0, Math.round((finalRow.extra - plannedRecurring) * 100) / 100);
  }
  const applied: Array<{ amount: number; date: string }> = [];
  for (const e of all) {
    const hit = isValidIsoDateForExport(e.date) ? rows.find((r) => mtgIsoDate(r.date) >= e.date) : rows[0];
    if (!hit) continue;
    if (hit.n < a.plan.numPayments) {
      applied.push(e);
    } else if (finalRemCap > 0.005) {
      const used = Math.min(e.amount, finalRemCap);
      finalRemCap = Math.max(0, Math.round((finalRemCap - used) * 100) / 100);
      if (used > 0.005) applied.push(e);
    }
  }
  return applied;
};

const annualLumpAppliesForExport = (a: Analysis): boolean =>
  a.inputs.annualLumpSum > 0 &&
  (a.inputs.lumpSumTiming === 'start'
    ? a.plan.numPayments >= 1
    : a.plan.numPayments >= a.plan.periodsPerYear);

export const mtgBuildScheduleCsv = (a: Analysis): string => {
  const inp = a.inputs;
  const c = inp.country;
  const region = MTG_REGIONS[c];
  const sym = mtgCurrencySymbol(c);
  const money = (x: number, cents = false) => mtgFormatMoney(x, c, cents);

  const propertyRow =
    inp.mode === 'purchase'
      ? (() => {
          const downPct = inp.homePrice > 0 ? ((inp.downPayment / inp.homePrice) * 100).toFixed(1) : '0.0';
          const ltv = inp.homePrice > 0 ? (((inp.homePrice - inp.downPayment) / inp.homePrice) * 100).toFixed(1) : '0.0';
          const insTag =
            a.insurance.kind === 'cmhc'
              ? ` · CMHC: ${money(a.insurance.premium)}`
              : a.insurance.kind === 'lmi'
                ? ` · LMI: ${money(a.insurance.premium)}`
                : a.insurance.kind === 'pmi'
                  ? ` · PMI: ${money(a.insurance.pmiMonthly)}/mo`
                  : '';
          return `Home Price,${csvCell(`${money(inp.homePrice)} (${region.downPaymentLabel}: ${money(inp.downPayment)} · ${downPct}% · ${ltv}% ${region.ltvLabel}${insTag})`)}`;
        })()
      : `Current Balance,${csvCell(`${money(inp.currentBalance)} (Existing mortgage)`)}`;

  const effectiveTermYears = inp.termYears > 0 && inp.termYears <= inp.amortizationYears ? inp.termYears : 0;
  const termDesc = effectiveTermYears > 0 ? `${effectiveTermYears}-yr ${region.termLabel.toLowerCase()}` : 'Full amortization';
  const freqInfo = MTG_FREQUENCIES[inp.frequency];

  const extraParts: string[] = [];
  if (a.paymentIncrease > 0) {
    extraParts.push(`Payment increase: +${money(a.paymentIncrease, true)}/pmt`);
  }
  const extraPeriodUnit = inp.frequency === 'monthly' ? 'month' : 'period';
  if (inp.extraMonthly > 0) {
    extraParts.push(
      `Extra: +${money(inp.extraMonthly)}/mo (${inp.extraMonthlyTiming === 'start' ? 'beginning' : 'end'} of ${extraPeriodUnit})`
    );
  }
  if (annualLumpAppliesForExport(a)) {
    extraParts.push(
      `${money(inp.annualLumpSum)}/yr lump sum (${inp.lumpSumTiming === 'start' ? 'beginning' : 'end'} of year)`
    );
  }
  const activeLumps = appliedLumpSumsForExport(a);
  if (activeLumps.length === 1) {
    const e = activeLumps[0]!;
    extraParts.push(`${money(e.amount)} one-time (${e.date || inp.startDate})`);
  } else if (activeLumps.length > 1) {
    extraParts.push(
      `Lump sums: ${activeLumps.map((e) => `${money(e.amount)} (${e.date || inp.startDate})`).join('; ')}`
    );
  }
  if (region.supportsOffset && inp.offsetBalance > 0) {
    extraParts.push(`${money(inp.offsetBalance)} offset account`);
  }

  const amortUnit = inp.amortizationYears === 1 ? 'yr' : 'yrs';
  const lines = [
    `Country,${csvCell(`${region.name} (${region.currency} · ${sym})`)}`,
    propertyRow,
    `Loan Amount,${csvCell(`${money(a.loanAmount)} (${inp.amortizationYears} ${amortUnit} · ${termDesc})`)}`,
    `Rate & Compounding,${csvCell(`${inp.annualRate}% (${region.compounding} compounding · ${a.effectiveAnnualRate.toFixed(2)}% effective annual)`)}`,
    `Payment Frequency,${csvCell(`${freqInfo.label} (${money(a.plan.regularPayment, true)} ${freqInfo.noun} · Start: ${inp.startDate})`)}`,
    `Extra Payments,${csvCell(extraParts.length > 0 ? extraParts.join(' | ') : 'None')}`,
    '',
    `Payment #,Date,Payment (${sym}),Interest (${sym}),Principal (${sym}),Extra (${sym}),Balance (${sym}),Cumulative Interest (${sym}),Cumulative Principal Paid (${sym})`
  ];
  let cumInterest = 0;
  let cumPrincipal = 0;
  for (const r of a.plan.rows) {
    cumInterest += r.interest;
    cumPrincipal += r.principal + r.extra;
    lines.push(
      [
        r.n,
        mtgIsoDate(r.date),
        (r.scheduled + r.extra).toFixed(2),
        r.interest.toFixed(2),
        r.principal.toFixed(2),
        r.extra.toFixed(2),
        r.balance.toFixed(2),
        cumInterest.toFixed(2),
        cumPrincipal.toFixed(2)
      ].join(',')
    );
  }
  return lines.join('\n');
};

/**
 * Generates a crisp, human-readable executive brief suitable for pasting into email, SMS,
 * or messaging a partner, realtor, or mortgage broker.
 */
export const mtgBuildExecutiveSummary = (
  a: Analysis,
  pinned?: Analysis | null,
  renewalSummary?: { termYears: number; balanceAtTerm: number; shockRate: number; renewalMonthly: number } | null
): string => {
  const inp = a.inputs;
  const c = inp.country;
  const region = MTG_REGIONS[c];
  const money = (x: number, cents = false) => mtgFormatMoney(x, c, cents);
  const lines: string[] = [];

  lines.push(`True Mortgage Math — Executive Summary (${region.name})`);
  if (inp.mode === 'purchase') {
    const downPct = inp.homePrice > 0 ? ((inp.downPayment / inp.homePrice) * 100).toFixed(1) : '0.0';
    const ltv = inp.homePrice > 0 ? (((inp.homePrice - inp.downPayment) / inp.homePrice) * 100).toFixed(1) : '0.0';
    const downHeading = region.downPaymentLabel === 'Deposit' ? 'Deposit' : 'Down Payment';
    const insuranceTag =
      a.insurance.kind === 'cmhc'
        ? ` | CMHC: ${money(a.insurance.premium)}`
        : a.insurance.kind === 'lmi'
          ? ` | LMI: ${money(a.insurance.premium)}`
          : a.insurance.kind === 'pmi' && a.insurance.pmiMonthly > 0
            ? ` | PMI: ${money(a.insurance.pmiMonthly)}/mo`
            : '';
    lines.push(
      `Home Price: ${money(inp.homePrice)} | ${downHeading}: ${money(inp.downPayment)} (${downPct}%, ${ltv}% ${region.ltvLabel})${insuranceTag}`
    );
  } else {
    lines.push(`Current Balance: ${money(inp.currentBalance)}`);
  }

  const effectiveTermYears = inp.termYears > 0 && inp.termYears <= inp.amortizationYears ? inp.termYears : 0;
  const termLabel = effectiveTermYears > 0 ? ` | ${effectiveTermYears}-Yr ${region.termLabel}` : '';
  const amortUnit = inp.amortizationYears === 1 ? 'yr' : 'yrs';
  lines.push(
    `Loan: ${money(a.loanAmount)} | Rate: ${inp.annualRate}% (${region.compounding}) | ${inp.amortizationYears} ${amortUnit}${termLabel} | ${MTG_FREQUENCIES[inp.frequency].label}`
  );

  const freqNoun = MTG_FREQUENCIES[inp.frequency].noun;
  const eqNote = inp.frequency !== 'monthly' ? ` (≈ ${money(a.monthlyEquivalent)}/mo)` : '';
  lines.push(`Payment: ${money(a.plan.regularPayment, true)} ${freqNoun}${eqNote}`);

  const perDollar = a.loanAmount > 0 ? (a.loanAmount + a.plan.totalInterest) / a.loanAmount : 0;
  lines.push(
    `Total Interest: ${money(a.plan.totalInterest)} (${money(perDollar, true)} repaid per ${money(1)} borrowed)`
  );
  lines.push(
    `Mortgage-Free: ${mtgFormatMonthYear(a.plan.payoffDate, c)} (${mtgFormatDuration((a.plan.numPayments * 12) / a.plan.periodsPerYear)})`
  );

  if (a.hasStrategy && (a.interestSaved >= 1 || a.monthsSaved > 0)) {
    const parts: string[] = [];
    if (a.interestSaved >= 1) parts.push(`${money(a.interestSaved)} interest saved`);
    if (a.monthsSaved > 0) parts.push(`${mtgFormatDuration(a.monthsSaved)} sooner`);
    const earStr =
      a.effectiveAnnualRate > 0 && a.plan.totalInterest >= 1
        ? ` · ${a.effectiveAnnualRate.toFixed(2)}% guaranteed tax-free return`
        : '';
    lines.push(`Prepayment Impact: ${parts.join(', ')}${earStr}`);
  }

  if (a.paymentIncrease > 0) {
    lines.push(
      `Payment Increase Privilege: +${money(a.paymentIncrease, true)}/pmt (Base: ${money(a.basePayment, true)})`
    );
  }

  const extraPeriodUnit = inp.frequency === 'monthly' ? 'month' : 'period';
  if (inp.extraMonthly > 0) {
    lines.push(
      `Extra Monthly: ${money(inp.extraMonthly)}/mo (${inp.extraMonthlyTiming === 'start' ? 'beginning' : 'end'} of ${extraPeriodUnit})`
    );
  }

  if (annualLumpAppliesForExport(a)) {
    lines.push(
      `Yearly Lump Sum: ${money(inp.annualLumpSum)}/yr (${inp.lumpSumTiming === 'start' ? 'beginning' : 'end'} of year)`
    );
  }

  if (region.supportsOffset && inp.offsetBalance > 0) {
    lines.push(`Offset Account: ${money(inp.offsetBalance)}`);
  }

  const activeLumps = appliedLumpSumsForExport(a);
  if (activeLumps.length === 1) {
    const entry = activeLumps[0]!;
    const dt = entry.date || inp.startDate;
    const label = (inp.additionalLumpSums?.length ?? 0) > 0 ? 'Lump Sum' : 'One-Time Lump Sum';
    lines.push(`${label}: ${money(entry.amount)} (${dt})`);
  } else if (activeLumps.length > 1) {
    const items = activeLumps.map((e) => `${money(e.amount)} (${e.date || inp.startDate})`).join(', ');
    lines.push(`Lump Sums: ${items}`);
  }

  if (renewalSummary) {
    lines.push(
      `Year-${renewalSummary.termYears} ${region.renewalTitleNoun}: ${money(renewalSummary.balanceAtTerm)} remaining (at ${renewalSummary.shockRate.toFixed(2)}%: ${money(renewalSummary.renewalMonthly)}/mo)`
    );
  }

  if (Math.abs(a.monthlyHousingCost - a.monthlyEquivalent) >= 1) {
    lines.push(`Est. Monthly Housing Cost: ${money(a.monthlyHousingCost)}/mo`);
  }

  if (pinned && pinned.loanAmount > 0) {
    const sameCurrency = MTG_REGIONS[c].currency === MTG_REGIONS[pinned.inputs.country].currency;
    const pmtDiff = a.monthlyEquivalent - pinned.monthlyEquivalent;
    const intDiff = a.plan.totalInterest - pinned.plan.totalInterest;
    const curMonths = (a.plan.numPayments * 12) / a.plan.periodsPerYear;
    const pinMonths = (pinned.plan.numPayments * 12) / pinned.plan.periodsPerYear;
    const moDiff = Math.round(curMonths - pinMonths);
    const cmp: string[] = [];
    if (sameCurrency) {
      if (Math.abs(pmtDiff) >= 0.5) cmp.push(mtgFormatSignedMoney(pmtDiff, c, false, '/mo'));
      if (Math.abs(intDiff) >= 1) cmp.push(`${mtgFormatSignedMoney(intDiff, c, false)} interest`);
    } else {
      cmp.push(`different currency (${MTG_REGIONS[pinned.inputs.country].currency} vs ${MTG_REGIONS[c].currency})`);
    }
    if (moDiff !== 0) cmp.push(`${mtgFormatDuration(Math.abs(moDiff))} ${moDiff < 0 ? 'sooner' : 'later'}`);
    if (cmp.length > 0) {
      lines.push(`vs. Pinned Plan A: ${cmp.join(', ')}`);
    }
  }

  return lines.join('\n');
};
