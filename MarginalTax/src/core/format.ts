/**
 * True Marginal Tax — Currency & percent formatting, live input masking, CSV & executive brief builders.
 */

import { PayDisplayMode, TaxAnalysis } from './types.js';

const cadWholeFmt = new Intl.NumberFormat('en-CA', {
  style: 'currency',
  currency: 'CAD',
  minimumFractionDigits: 0,
  maximumFractionDigits: 0
});

const cadCentsFmt = new Intl.NumberFormat('en-CA', {
  style: 'currency',
  currency: 'CAD',
  minimumFractionDigits: 2,
  maximumFractionDigits: 2
});

export const taxFormatMoney = (amount: number, cents = false): string => {
  const threshold = cents ? 0.005 : 0.5;
  const clean = !Number.isFinite(amount) || Math.abs(amount) < threshold ? 0 : amount;
  const formatted = (cents ? cadCentsFmt : cadWholeFmt).format(Math.abs(clean));
  return clean < 0 ? `−${formatted}` : formatted;
};

export const taxFormatSignedMoney = (delta: number, cents = false, suffix = ''): string => {
  const threshold = cents ? 0.005 : 0.5;
  if (!Number.isFinite(delta) || Math.abs(delta) < threshold) {
    return `+${taxFormatMoney(0, cents)}${suffix}`;
  }
  const sign = delta < 0 ? '−' : '+';
  return `${sign}${taxFormatMoney(Math.abs(delta), cents)}${suffix}`;
};

export const taxFormatCompactMoney = (val: number, millionDecimals = 1): string => {
  if (!Number.isFinite(val)) return '$0';
  const abs = Math.abs(val);
  if (abs < 0.5) return '$0';
  const sign = val < 0 ? '−' : '';
  if (abs >= 999_950) {
    const scale = Math.pow(10, millionDecimals);
    const m = Math.round((abs / 1_000_000 + 1e-12) * scale) / scale;
    const formatted =
      millionDecimals > 1 ? m.toFixed(millionDecimals) : m % 1 === 0 ? m.toFixed(0) : m.toFixed(1);
    return `${sign}$${formatted}M`;
  }
  if (abs >= 999.5) {
    const k = Math.round((abs / 1_000) * 10) / 10;
    return `${sign}$${k % 1 === 0 ? k.toFixed(0) : k.toFixed(1)}k`;
  }
  return `${sign}$${Math.round(abs)}`;
};

export const taxFormatPercent = (rate: number, decimals = 2): string => {
  if (!Number.isFinite(rate)) return `${(0).toFixed(decimals)}%`;
  const pct = rate * 100;
  const threshold = 0.5 * Math.pow(10, -decimals);
  const clean = Math.abs(pct) < threshold ? 0 : pct;
  const sign = clean < 0 ? '−' : '';
  const factor = Math.pow(10, decimals);
  const rounded = Math.round((Math.abs(clean) + 1e-9) * factor) / factor;
  return `${sign}${rounded.toFixed(decimals)}%`;
};

export const taxFormatSignedPercent = (deltaRate: number, decimals = 2): string => {
  const threshold = 0.5 * Math.pow(10, -decimals);
  if (!Number.isFinite(deltaRate) || Math.abs(deltaRate * 100) < threshold) {
    return `+${(0).toFixed(decimals)}%`;
  }
  const sign = deltaRate < 0 ? '−' : '+';
  const factor = Math.pow(10, decimals);
  const rounded = Math.round((Math.abs(deltaRate * 100) + 1e-9) * factor) / factor;
  return `${sign}${rounded.toFixed(decimals)}%`;
};

export const taxFormatPayAmount = (annualAmount: number, payMode: PayDisplayMode): { amount: number; unit: string } => {
  if (payMode === 'monthly') return { amount: annualAmount / 12, unit: '/ month' };
  if (payMode === 'biweekly') return { amount: annualAmount / 26, unit: '/ bi-weekly' };
  return { amount: annualAmount, unit: '/ year' };
};

/**
 * Normalizes unambiguous French-Canadian / European decimal commas (e.g. "75 000,50 $" or "75.000,50")
 * without corrupting live English comma-grouped input when backspacing (e.g. "75,00" stays 7500).
 */
const normalizeTaxDecimalComma = (raw: string): string => {
  if (!raw.includes(',')) return raw;
  if (/\d\.\d{3}/.test(raw) && /,\d{1,2}\D*$/.test(raw)) {
    const idx = raw.lastIndexOf(',');
    return raw.slice(0, idx).replace(/\./g, ' ') + '.' + raw.slice(idx + 1);
  }
  if (
    !raw.includes('.') &&
    (/\d[\s\u00A0\u202F]\d{3},\d{1,2}\D*$/.test(raw) || /,\d{1,2}\s*\$/.test(raw))
  ) {
    const idx = raw.lastIndexOf(',');
    return raw.slice(0, idx) + '.' + raw.slice(idx + 1);
  }
  return raw;
};

export const taxParseCurrencyInput = (raw: string): number => {
  const normalized = normalizeTaxDecimalComma(raw);
  const cleaned = normalized.replace(/[^0-9.-]/g, '');
  if (!cleaned || cleaned === '-' || cleaned === '.' || cleaned === '-.') return NaN;
  const n = parseFloat(cleaned);
  return Number.isFinite(n) ? n : NaN;
};

export const taxFormatCurrencyInput = (value: number, maxDecimals = 0): string => {
  if (!Number.isFinite(value)) return '';
  const factor = Math.pow(10, maxDecimals);
  const rounded = Math.round(value * factor) / factor;
  const isNeg = rounded < 0;
  const abs = Math.abs(rounded);
  const [intPart, decPart] = String(abs).split('.');
  const formattedInt = (intPart || '0').replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  return `${isNeg ? '-' : ''}${formattedInt}${decPart !== undefined ? `.${decPart}` : ''}`;
};

export const taxFormatLiveCurrencyInput = (
  raw: string,
  caretPos: number,
  maxDecimals = 0
): { value: string; caret: number } => {
  const normalizedRaw = normalizeTaxDecimalComma(raw);
  const clampedCaret = Math.max(0, Math.min(normalizedRaw.length, caretPos));
  let sigBeforeCaret = 0;
  let seenDotBefore = false;
  let decBeforeCaret = 0;

  for (let i = 0; i < clampedCaret; i++) {
    const ch = normalizedRaw[i]!;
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
  for (let i = 0; i < normalizedRaw.length; i++) {
    const ch = normalizedRaw[i]!;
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
  if (!intDigits && !emitDot) return { value: '', caret: 0 };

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

export const taxBuildCsvFilename = (a: TaxAnalysis): string => {
  const inc = Math.max(0, Math.round(a.inputs.income));
  const incSlug = inc >= 1_000 ? `${Math.round(inc / 1_000)}k` : String(inc);
  return `truemarginaltax-${a.inputs.province}-${a.inputs.year}-${incSlug}.csv`;
};

export const taxCsvCell = (val: string | number): string => {
  const s = String(val);
  const safe = typeof val === 'string' && (/^\s*[=+\-@]/.test(s) || /^[\t\r\n]/.test(s)) ? `'${s}` : s;
  return /[",\r\n]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
};

const taxHasEffectiveEmpCredit = (a: TaxAnalysis): boolean => {
  if (!a.inputs.includeEmploymentAmount) return false;
  const s = a.selected;
  const appliedBpa = Math.min(s.federalGrossTax, s.federalBpaCredit);
  const appliedEmp = Math.min(Math.max(0, s.federalGrossTax - appliedBpa), s.federalEmploymentCredit);
  return appliedEmp >= 0.5;
};

export const taxFormatPlanOptionsTag = (a: TaxAnalysis): string => {
  const tags: string[] = [];
  if (a.selected.rrspDeduction >= 0.5) tags.push(`RRSP ${taxFormatCompactMoney(a.selected.rrspDeduction)}`);
  if (a.inputs.province === 'ON' && a.inputs.includeOhp && a.selected.ontarioHealthPremium >= 0.5) tags.push('OHP');
  if (taxHasEffectiveEmpCredit(a)) tags.push('CEA');
  return tags.join(' · ');
};

export const taxBuildComparisonCsv = (a: TaxAnalysis): string => {
  const optTags: string[] = [];
  if (a.inputs.province === 'ON' && a.inputs.includeOhp && a.selected.ontarioHealthPremium >= 0.5) {
    optTags.push('Incl. ON Health Premium');
  }
  if (taxHasEffectiveEmpCredit(a)) optTags.push('Incl. Canada Employment Amount');
  const scopeNote = `${optTags.length > 0 ? ` · ${optTags.join(', ')}` : ''} · Income tax only (excl. CPP/QPP & EI)`;
  const titleLine = `Canada ${a.inputs.year} Personal Tax Comparison — Gross Income: ${taxFormatMoney(a.inputs.income)}${a.selected.rrspDeduction > 0 ? ` (RRSP Deduction: ${taxFormatMoney(a.selected.rrspDeduction)})` : ''}${scopeNote}`;
  const lines = [
    taxCsvCell(titleLine),
    'Province,Code,Gross Income,RRSP Deduction,Taxable Income,Federal Tax,Provincial/Territorial Tax,Total Tax Payable,After-Tax Income,Average Tax Rate,Marginal Tax Rate,Marginal Capital Gains,Marginal Eligible Dividends,Marginal Ineligible Dividends'
  ];

  const fmtCsvPct = (rate: number): string => {
    const pct = rate * 100;
    const clean = Math.abs(pct) < 0.005 ? 0 : pct;
    const sign = clean < 0 ? '-' : '';
    const rounded = Math.round((Math.abs(clean) + 1e-9) * 100) / 100;
    return `${sign}${rounded.toFixed(2)}%`;
  };

  for (const r of a.allProvinces) {
    lines.push(
      [
        taxCsvCell(r.provinceName),
        r.province,
        r.grossIncome.toFixed(2),
        r.rrspDeduction.toFixed(2),
        r.taxableIncome.toFixed(2),
        r.federalTax.toFixed(2),
        r.provincialTax.toFixed(2),
        r.totalTax.toFixed(2),
        r.afterTaxIncome.toFixed(2),
        fmtCsvPct(r.averageRate),
        fmtCsvPct(r.marginal.ordinary),
        fmtCsvPct(r.marginal.capitalGains),
        fmtCsvPct(r.marginal.eligibleDividends),
        fmtCsvPct(r.marginal.nonEligibleDividends)
      ].join(',')
    );
  }
  return lines.join('\n');
};

export const taxBuildExecutiveSummary = (a: TaxAnalysis, pinned?: TaxAnalysis | null): string => {
  const s = a.selected;
  const subNatLabel = s.province === 'NT' || s.province === 'YT' || s.province === 'NU' ? 'Territorial' : 'Provincial';
  const spendableCash = Math.max(0, s.afterTaxIncome - s.rrspDeduction);
  const lines = [
    `TRUE MARGINAL TAX — ${s.provinceName.toUpperCase()} (${s.year} TAX YEAR)`,
    `Gross Earned Income: ${taxFormatMoney(s.grossIncome)}${s.rrspDeduction > 0 ? ` · RRSP Deduction: −${taxFormatMoney(s.rrspDeduction)} · Taxable Income: ${taxFormatMoney(s.taxableIncome)}` : ''}`,
    `After-Tax Income (You Keep): ${taxFormatMoney(s.afterTaxIncome)} / yr (${taxFormatMoney(s.afterTaxIncome / 12)} / mo · ${taxFormatMoney(s.afterTaxIncome / 26)} / bi-weekly)${s.rrspDeduction > 0 ? ' [incl. RRSP]' : ''}`,
    ...(s.rrspDeduction > 0
      ? [
          `Spendable Cash (excl. RRSP): ${taxFormatMoney(spendableCash)} / yr (${taxFormatMoney(spendableCash / 12)} / mo) + ${taxFormatMoney(s.rrspDeduction)} saved in RRSP`
        ]
      : []),
    `Total Tax Payable: ${taxFormatMoney(s.totalTax)} (Federal ${taxFormatMoney(s.federalTax)} + ${subNatLabel} ${taxFormatMoney(s.provincialTax)})`,
    `Average Tax Rate: ${taxFormatPercent(s.averageRate)} · Keep Rate: ${taxFormatPercent(s.keepRate)}`,
    `Marginal Tax Rates: Ordinary ${taxFormatPercent(s.marginal.ordinary)} | Capital Gains ${taxFormatPercent(s.marginal.capitalGains)} | Eligible Div ${taxFormatPercent(s.marginal.eligibleDividends)} | Ineligible Div ${taxFormatPercent(s.marginal.nonEligibleDividends)}`,
    s.grossIncome > 0
      ? s.totalTax < 0.5
        ? 'Tax Freedom Day: Jan 1 (Tax-free)'
        : `Tax Freedom Day: ${s.taxFreedomDateLabel}, ${s.year}`
      : 'Tax Freedom Day: N/A (no earned income)'
  ];

  if (a.rrspTaxSavings >= 1) {
    lines.push(
      `RRSP Tax Savings: ${taxFormatMoney(a.rrspTaxSavings)} (${taxFormatPercent(a.rrspEffectiveRefundRate, 1)} effective refund rate)`
    );
  }

  if (pinned) {
    const p = pinned.selected;
    const diffKeep = s.afterTaxIncome - p.afterTaxIncome;
    const pinTag = taxFormatPlanOptionsTag(pinned);
    lines.push(
      `Vs. Pinned Plan A (${p.provinceName} ${p.year} @ ${taxFormatMoney(p.grossIncome)}${pinTag ? `, ${pinTag}` : ''}): ${taxFormatSignedMoney(diffKeep)} after-tax / yr`
    );
  }

  const activeOptions: string[] = [];
  if (a.inputs.province === 'ON' && a.inputs.includeOhp && s.ontarioHealthPremium >= 0.5) {
    activeOptions.push('Ontario Health Premium included');
  }
  if (taxHasEffectiveEmpCredit(a)) activeOptions.push('Canada Employment Amount included');
  if (activeOptions.length > 0) {
    lines.push(`Options: ${activeOptions.join(' · ')}`);
  }
  lines.push('Scope: Income tax only (excludes CPP/QPP & EI payroll deductions). Estimates for illustration purposes only — not tax or accounting advice.');
  return lines.join('\n');
};
