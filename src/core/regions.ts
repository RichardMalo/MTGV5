/**
 * Country-specific mortgage rules and labels.
 */

import { Compounding, Country, Frequency, MortgageInputs } from './types.js';

export interface Region {
  name: string;
  /** Adjective used in lender cap notes (e.g. "Canadian", "UK", "New Zealand"). */
  lenderAdjective?: string;
  locale: string;
  currency: string;
  /** How lenders in this country compound the quoted rate. */
  compounding: Compounding;
  /** Mortgage insurance model applied in purchase mode. */
  insurance: 'cmhc' | 'pmi' | 'lmi' | 'none';
  /** Natural default amortization length in years for this country. */
  defaultAmortizationYears: number;
  /** Natural default fixed-term length in years (0 = Full amortization). */
  defaultTermYears: number;
  /** Localized purchase down payment / deposit label. */
  downPaymentLabel: string;
  /** Localized lowercase noun ("down" vs "deposit"). */
  downPaymentNoun: string;
  /** Localized loan-to-value acronym ("LTV" vs "LVR"). */
  ltvLabel: 'LTV' | 'LVR';
  /** Localized purchase amortization / loan term label. */
  amortizationLabel: string;
  /** Localized fixed-term / rate-lock selector label. */
  termLabel: string;
  /** Localized noun for renewal stress-test heading (e.g. "Renewal", "Rate-Reset", "Remortgage"). */
  renewalTitleNoun: string;
  propertyTaxLabel: string;
  homeInsuranceLabel: string;
  feesLabel: string;
  /** Localized subtitle on the optional "Other housing costs" accordion. */
  costsSubLabel: string;
  /** Concise compounding & term convention hint shown below the term pills. */
  compoundingNote: string;
  /** One-line prepayment-cap caveat shown in the Pay it off faster drawer. */
  prepaymentCapCaveat: string;
  /** Whether offset mortgage accounts are commonly offered in this region (Australia & New Zealand). */
  supportsOffset?: boolean;
  /** Typical annual prepayment allowance (fraction of original principal) before penalties, if commonly capped. */
  prepaymentCap?: number;
  /**
   * Whether a permanent payment increase counts toward `prepaymentCap`.
   * Canada: no — "increase payment" is a separate privilege from the lump-sum allowance.
   * UK & NZ: yes — extra regular payments count toward fixed-term overpayment allowances.
   */
  prepaymentCapIncludesIncrease?: boolean;
}

export const MTG_REGIONS: Record<Country, Region> = {
  CA: {
    name: 'Canada',
    lenderAdjective: 'Canadian',
    locale: 'en-CA',
    currency: 'CAD',
    compounding: 'semi-annual',
    insurance: 'cmhc',
    defaultAmortizationYears: 25,
    defaultTermYears: 5,
    downPaymentLabel: 'Down payment',
    downPaymentNoun: 'down',
    ltvLabel: 'LTV',
    amortizationLabel: 'Amortization',
    termLabel: 'Term',
    renewalTitleNoun: 'Renewal',
    propertyTaxLabel: 'Property tax',
    homeInsuranceLabel: 'Home insurance',
    feesLabel: 'Condo fees',
    costsSubLabel: 'Tax, insurance, condo & CMHC · optional',
    compoundingNote: 'Canadian fixed rates compound semi-annually — applied automatically.',
    prepaymentCapCaveat: 'Most fixed-rate lenders cap penalty-free prepayments at 10%–20%/yr — check your contract.',
    prepaymentCap: 0.2
  },
  US: {
    name: 'United States',
    locale: 'en-US',
    currency: 'USD',
    compounding: 'monthly',
    insurance: 'pmi',
    defaultAmortizationYears: 30,
    defaultTermYears: 0,
    downPaymentLabel: 'Down payment',
    downPaymentNoun: 'down',
    ltvLabel: 'LTV',
    amortizationLabel: 'Loan term',
    termLabel: 'Rate lock',
    renewalTitleNoun: 'Rate-Reset',
    propertyTaxLabel: 'Property tax',
    homeInsuranceLabel: 'Homeowners insurance',
    feesLabel: 'HOA fees',
    costsSubLabel: 'Tax, insurance, HOA & PMI · optional',
    compoundingNote: 'US rates compound monthly — full-term fixed by default (pick 5y/7y/10y for ARM resets).',
    prepaymentCapCaveat:
      'Most standard US fixed-rate mortgages allow penalty-free prepayments, though some non-conforming loans cap them — check your contract.'
  },
  UK: {
    name: 'United Kingdom',
    lenderAdjective: 'UK',
    locale: 'en-GB',
    currency: 'GBP',
    compounding: 'monthly',
    insurance: 'none',
    defaultAmortizationYears: 25,
    defaultTermYears: 5,
    downPaymentLabel: 'Deposit',
    downPaymentNoun: 'deposit',
    ltvLabel: 'LTV',
    amortizationLabel: 'Mortgage term',
    termLabel: 'Fixed deal',
    renewalTitleNoun: 'Remortgage',
    propertyTaxLabel: 'Council tax',
    homeInsuranceLabel: 'Buildings insurance',
    feesLabel: 'Service charge',
    costsSubLabel: 'Council tax, insurance & fees · optional',
    compoundingNote: 'UK mortgages compound monthly with typical 2–5 year fixed deals.',
    prepaymentCapCaveat:
      'Most UK fixed-rate lenders cap penalty-free overpayments at 10%/yr before Early Repayment Charges apply — check your contract.',
    prepaymentCap: 0.1,
    prepaymentCapIncludesIncrease: true
  },
  AU: {
    name: 'Australia',
    locale: 'en-AU',
    currency: 'AUD',
    compounding: 'monthly',
    insurance: 'lmi',
    defaultAmortizationYears: 30,
    defaultTermYears: 0,
    downPaymentLabel: 'Deposit',
    downPaymentNoun: 'deposit',
    ltvLabel: 'LVR',
    amortizationLabel: 'Loan term',
    termLabel: 'Fixed period',
    renewalTitleNoun: 'Renewal',
    propertyTaxLabel: 'Council rates',
    homeInsuranceLabel: 'Building insurance',
    feesLabel: 'Strata fees',
    costsSubLabel: 'Council rates, strata & LMI · optional',
    compoundingNote: 'Australian mortgages compound monthly and support offset accounts.',
    prepaymentCapCaveat:
      'Most Australian fixed-rate lenders cap penalty-free extra repayments (often $10k–$30k/yr; variable loans are usually uncapped) — check your contract.',
    supportsOffset: true
  },
  NZ: {
    name: 'New Zealand',
    lenderAdjective: 'New Zealand',
    locale: 'en-NZ',
    currency: 'NZD',
    compounding: 'monthly',
    insurance: 'none',
    defaultAmortizationYears: 30,
    defaultTermYears: 2,
    downPaymentLabel: 'Deposit',
    downPaymentNoun: 'deposit',
    ltvLabel: 'LVR',
    amortizationLabel: 'Loan term',
    termLabel: 'Term',
    renewalTitleNoun: 'Renewal',
    propertyTaxLabel: 'Council rates',
    homeInsuranceLabel: 'Home insurance',
    feesLabel: 'Body corporate',
    costsSubLabel: 'Council rates, insurance & fees · optional',
    compoundingNote: 'New Zealand mortgages compound monthly with 1–5 year fixed terms and offset support.',
    prepaymentCapCaveat:
      'Most NZ fixed-rate lenders cap penalty-free extra repayments at 5%–10%/yr — check your contract.',
    supportsOffset: true,
    prepaymentCap: 0.05,
    prepaymentCapIncludesIncrease: true
  }
};

export const MTG_FREQUENCIES: Record<Frequency, { label: string; perYear: number; noun: string }> = {
  monthly: { label: 'Monthly', perYear: 12, noun: 'per month' },
  'semi-monthly': { label: 'Twice a month', perYear: 24, noun: 'twice a month' },
  'bi-weekly': { label: 'Every 2 weeks', perYear: 26, noun: 'every 2 weeks' },
  'accelerated-bi-weekly': { label: 'Every 2 weeks (accelerated)', perYear: 26, noun: 'every 2 weeks' },
  weekly: { label: 'Weekly', perYear: 52, noun: 'per week' },
  'accelerated-weekly': { label: 'Weekly (accelerated)', perYear: 52, noun: 'per week' }
};

/** CMHC premium tiers (loan-to-value → premium rate). */
export const MTG_CMHC_TIERS = [
  { maxLtv: 0.85, rate: 0.028 }, // 15–19.99% down
  { maxLtv: 0.9, rate: 0.031 }, // 10–14.99% down
  { maxLtv: 0.95, rate: 0.04 } // 5–9.99% down
] as const;
export const MTG_CMHC_LONG_AMORTIZATION_SURCHARGE = 0.002; // +0.20% when amortization > 25 years
export const MTG_CMHC_MAX_PRICE = 1_500_000;
/** Longest amortization allowed on an insured (high-ratio) Canadian mortgage. */
export const MTG_CMHC_MAX_AMORTIZATION = 30;

/** Canada OSFI B-20 stress test qualifying rate floor & buffer. */
export const MTG_CA_STRESS_TEST_FLOOR = 5.25;
export const MTG_CA_STRESS_TEST_BUFFER = 2;

/** US: borrower can request PMI removal at 80% LTV; it cancels automatically at 78% LTV (Homeowners Protection Act). */
export const MTG_PMI_REQUEST_CANCEL_LTV = 0.8;
export const MTG_PMI_AUTO_CANCEL_LTV = 0.78;

/** First payment defaults to the 1st of next month. */
export const mtgDefaultStartDate = (today = new Date()): string => {
  const d = new Date(today.getFullYear(), today.getMonth() + 1, 1);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-01`;
};

const MTG_CA_TIMEZONES = new Set([
  'America/Atikokan',
  'America/Blanc-Sablon',
  'America/Cambridge_Bay',
  'America/Coral_Harbour',
  'America/Creston',
  'America/Dawson',
  'America/Dawson_Creek',
  'America/Edmonton',
  'America/Fort_Nelson',
  'America/Glace_Bay',
  'America/Goose_Bay',
  'America/Halifax',
  'America/Inuvik',
  'America/Iqaluit',
  'America/Moncton',
  'America/Montreal',
  'America/Nipigon',
  'America/Pangnirtung',
  'America/Rainy_River',
  'America/Rankin_Inlet',
  'America/Regina',
  'America/Resolute',
  'America/St_Johns',
  'America/Swift_Current',
  'America/Thunder_Bay',
  'America/Toronto',
  'America/Vancouver',
  'America/Whitehorse',
  'America/Winnipeg',
  'America/Yellowknife'
]);

const MTG_US_TIMEZONES = new Set([
  'America/Adak',
  'America/Anchorage',
  'America/Boise',
  'America/Chicago',
  'America/Denver',
  'America/Detroit',
  'America/Fort_Wayne',
  'America/Indianapolis',
  'America/Juneau',
  'America/Knox_IN',
  'America/Los_Angeles',
  'America/Louisville',
  'America/Menominee',
  'America/Metlakatla',
  'America/New_York',
  'America/Nome',
  'America/Phoenix',
  'America/Puerto_Rico',
  'America/Shiprock',
  'America/Sitka',
  'America/Virgin',
  'America/Yakutat',
  'CST6CDT',
  'EST5EDT',
  'HST',
  'MST7MDT',
  'Navajo',
  'PST8PDT',
  'Pacific/Guam',
  'Pacific/Honolulu',
  'Pacific/Johnston',
  'Pacific/Pago_Pago',
  'Pacific/Saipan'
]);

const MTG_UK_TIMEZONES = new Set([
  'Europe/Belfast',
  'Europe/Gibraltar',
  'Europe/Guernsey',
  'Europe/Isle_of_Man',
  'Europe/Jersey',
  'Europe/London',
  'GB',
  'GB-Eire'
]);

const MTG_AU_EXTRA_TIMEZONES = new Set([
  'Antarctica/Macquarie',
  'Indian/Christmas',
  'Indian/Cocos',
  'Pacific/Norfolk'
]);

const MTG_NZ_TIMEZONES = new Set([
  'Antarctica/McMurdo',
  'Antarctica/South_Pole',
  'NZ',
  'NZ-CHAT',
  'Pacific/Auckland',
  'Pacific/Chatham'
]);

const countryFromTimeZone = (tz?: string): Country | null => {
  if (!tz) return null;
  const clean = tz.trim();
  if (!clean) return null;
  if (clean.startsWith('Australia/') || MTG_AU_EXTRA_TIMEZONES.has(clean)) return 'AU';
  if (MTG_NZ_TIMEZONES.has(clean)) return 'NZ';
  if (MTG_UK_TIMEZONES.has(clean)) return 'UK';
  if (clean.startsWith('Canada/') || MTG_CA_TIMEZONES.has(clean)) return 'CA';
  if (
    clean.startsWith('US/') ||
    clean.startsWith('America/Indiana/') ||
    clean.startsWith('America/Kentucky/') ||
    clean.startsWith('America/North_Dakota/') ||
    MTG_US_TIMEZONES.has(clean)
  ) {
    return 'US';
  }
  return null;
};

const extractRegionSubtag = (locale: string): string | null => {
  const clean = locale.trim();
  if (!clean) return null;
  try {
    if (typeof Intl !== 'undefined' && typeof Intl.Locale === 'function') {
      const region = new Intl.Locale(clean).region;
      if (region) return region.toUpperCase();
    }
  } catch {
    /* fall through to subtag parser */
  }
  const parts = clean.split(/[-_]/);
  for (let i = 1; i < parts.length; i++) {
    const seg = parts[i]!;
    if (seg.length === 1) break; // stop at extension singletons (e.g. -u-, -x-)
    if (/^[A-Za-z]{2}$/.test(seg)) return seg.toUpperCase();
  }
  return null;
};

const countryFromLocale = (locale: string): Country | null => {
  const region = extractRegionSubtag(locale);
  if (region === 'CA') return 'CA';
  if (region === 'US') return 'US';
  if (region === 'GB' || region === 'UK') return 'UK';
  if (region === 'AU') return 'AU';
  if (region === 'NZ') return 'NZ';
  return null;
};

export interface LocaleEnvironment {
  timeZone?: string;
  locales?: readonly string[];
}

/**
 * Privacy-first client-side country detection for first use (zero network requests or prompts).
 * Prefers the device's IANA timezone (accurate even when browser UI language is default en-US),
 * falls back to BCP-47 locale region tags, and defaults to Canada (`CA`).
 */
export const detectCountry = (env?: LocaleEnvironment): Country => {
  let timeZone = env?.timeZone;
  let locales = env?.locales;

  if (!env) {
    let intlLocale: string | undefined;
    try {
      const resolved = Intl.DateTimeFormat().resolvedOptions();
      timeZone = resolved.timeZone;
      intlLocale = resolved.locale;
    } catch {
      /* ignore restricted Intl environments */
    }
    const list: string[] = [];
    if (typeof navigator !== 'undefined') {
      if (Array.isArray(navigator.languages)) list.push(...navigator.languages);
      if (navigator.language) list.push(navigator.language);
    }
    if (intlLocale) list.push(intlLocale);
    locales = list;
  }

  const fromTz = countryFromTimeZone(timeZone);
  if (fromTz) return fromTz;

  if (locales) {
    for (const loc of locales) {
      const fromLoc = countryFromLocale(loc);
      if (fromLoc) return fromLoc;
    }
  }

  return 'CA';
};

const COUNTRY_ALIASES: Record<string, Country> = {
  CA: 'CA',
  CAN: 'CA',
  CANADA: 'CA',
  US: 'US',
  USA: 'US',
  'UNITED STATES': 'US',
  UK: 'UK',
  GB: 'UK',
  GBR: 'UK',
  'UNITED KINGDOM': 'UK',
  AU: 'AU',
  AUS: 'AU',
  AUSTRALIA: 'AU',
  NZ: 'NZ',
  NZL: 'NZ',
  'NEW ZEALAND': 'NZ'
};

/** Normalizes case-insensitive country codes or names (e.g. `ca`, `AU`, `gb`, `australia`) into a supported `Country`. */
export const normalizeCountryCode = (raw: unknown): Country | null => {
  if (typeof raw !== 'string') return null;
  const key = raw.trim().toUpperCase().replace(/[-_]+/g, ' ').replace(/\s+/g, ' ');
  return Object.prototype.hasOwnProperty.call(COUNTRY_ALIASES, key) ? COUNTRY_ALIASES[key]! : null;
};

export const MTG_DEFAULT_INPUTS: MortgageInputs = {
  country: 'CA',
  mode: 'purchase',
  homePrice: 770_000,
  downPayment: 154_000,
  currentBalance: 770_000,
  annualRate: 5,
  amortizationYears: 25,
  termYears: 5,
  frequency: 'monthly',
  startDate: mtgDefaultStartDate(),
  extraMonthly: 0,
  extraMonthlyTiming: 'end',
  annualLumpSum: 0,
  lumpSumTiming: 'end',
  oneTimeLumpSum: 0,
  oneTimeLumpSumDate: '',
  additionalLumpSums: [],
  offsetBalance: 0,
  paymentIncreaseEnabled: false,
  customPayment: 0,
  propertyTaxYearly: 0,
  homeInsuranceYearly: 0,
  feesMonthly: 0,
  pmiRate: 0.5,
  lmiRate: 2
};
