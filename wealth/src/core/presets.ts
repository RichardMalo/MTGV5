/**
 * TrueWealth — Currencies, contribution frequencies, market benchmarks,
 * default inputs, and authentic S&P 500 historical total return series (1928–2024).
 */

import {
  AgeStepMilestone,
  AgeStepPreset,
  ContributionFrequency,
  CurrencyCode,
  CurrencyConfig,
  FrequencyConfig,
  IntervalStepPreset,
  MarketBenchmark,
  WealthInputs
} from './types.js';

export const WLTH_CURRENCIES: Record<CurrencyCode, CurrencyConfig> = {
  USD: { code: 'USD', name: 'US Dollar ($)', locale: 'en-US', symbol: '$' },
  CAD: { code: 'CAD', name: 'Canadian Dollar ($)', locale: 'en-CA', symbol: '$' },
  GBP: { code: 'GBP', name: 'British Pound (£)', locale: 'en-GB', symbol: '£' },
  EUR: { code: 'EUR', name: 'Euro (€)', locale: 'de-DE', symbol: '€' },
  AUD: { code: 'AUD', name: 'Australian Dollar ($)', locale: 'en-AU', symbol: '$' }
};

export const WLTH_FREQUENCIES: Record<ContributionFrequency, FrequencyConfig> = {
  weekly: {
    id: 'weekly',
    label: 'Weekly',
    shortLabel: '/wk',
    noun: 'every week',
    perYear: 52,
    presets: [25, 50, 100, 250],
    sliderMax: 500,
    sliderStep: 5
  },
  'bi-weekly': {
    id: 'bi-weekly',
    label: 'Bi-Weekly',
    shortLabel: '/2wk',
    noun: 'every 2 weeks',
    perYear: 26,
    presets: [50, 100, 250, 500],
    sliderMax: 1000,
    sliderStep: 10
  },
  monthly: {
    id: 'monthly',
    label: 'Monthly',
    shortLabel: '/mo',
    noun: 'per month',
    perYear: 12,
    presets: [100, 250, 500, 1000],
    sliderMax: 2500,
    sliderStep: 25
  },
  yearly: {
    id: 'yearly',
    label: 'Yearly',
    shortLabel: '/yr',
    noun: 'per year',
    perYear: 1,
    presets: [1000, 3000, 7000, 12000],
    sliderMax: 30000,
    sliderStep: 250
  }
};

export const WLTH_MARKET_BENCHMARKS: MarketBenchmark[] = [
  {
    id: 'sp500',
    label: 'S&P 500 Historical',
    shortLabel: 'S&P 500 · 10.2%',
    annualReturn: 10.2,
    description: 'Long-term S&P 500 nominal total return with dividends reinvested (~10.2% CAGR).'
  },
  {
    id: 'sp500-real',
    label: 'S&P 500 Real',
    shortLabel: 'Real · 7.0%',
    annualReturn: 7.0,
    description: 'Historical S&P 500 return already adjusted for long-term US inflation (~7.0% real).'
  },
  {
    id: 'balanced',
    label: 'Balanced 60/40',
    shortLabel: '60/40 · 8.0%',
    annualReturn: 8.0,
    description: 'Classic 60% broad equities / 40% investment-grade bonds portfolio (~8.0% nominal).'
  },
  {
    id: 'conservative',
    label: 'Conservative',
    shortLabel: '5.0%',
    annualReturn: 5.0,
    description: 'Income-focused portfolio tilted toward Treasuries, bonds, and high-yield cash (~5.0%).'
  },
  {
    id: 'hysa',
    label: 'High-Yield Savings',
    shortLabel: 'HYSA · 4.0%',
    annualReturn: 4.0,
    description: 'Liquid high-yield savings / money market benchmark (~4.0% nominal).'
  }
];

/**
 * Historical S&P 500 annual total returns (%) including reinvested dividends, 1928–2024.
 * Source: NYU Stern / Aswath Damodaran & S&P Dow Jones Indices historical series (97 calendar years).
 */
export const WLTH_SP500_HISTORICAL_RETURNS: ReadonlyArray<{ year: number; totalReturnPct: number }> = [
  { year: 1928, totalReturnPct: 43.81 },
  { year: 1929, totalReturnPct: -8.30 },
  { year: 1930, totalReturnPct: -25.12 },
  { year: 1931, totalReturnPct: -43.84 },
  { year: 1932, totalReturnPct: -8.64 },
  { year: 1933, totalReturnPct: 49.98 },
  { year: 1934, totalReturnPct: -1.19 },
  { year: 1935, totalReturnPct: 46.74 },
  { year: 1936, totalReturnPct: 31.94 },
  { year: 1937, totalReturnPct: -35.34 },
  { year: 1938, totalReturnPct: 29.28 },
  { year: 1939, totalReturnPct: -1.10 },
  { year: 1940, totalReturnPct: -10.67 },
  { year: 1941, totalReturnPct: -12.77 },
  { year: 1942, totalReturnPct: 19.17 },
  { year: 1943, totalReturnPct: 25.06 },
  { year: 1944, totalReturnPct: 19.03 },
  { year: 1945, totalReturnPct: 35.82 },
  { year: 1946, totalReturnPct: -8.43 },
  { year: 1947, totalReturnPct: 5.20 },
  { year: 1948, totalReturnPct: 5.70 },
  { year: 1949, totalReturnPct: 18.30 },
  { year: 1950, totalReturnPct: 30.81 },
  { year: 1951, totalReturnPct: 23.68 },
  { year: 1952, totalReturnPct: 18.15 },
  { year: 1953, totalReturnPct: -1.21 },
  { year: 1954, totalReturnPct: 52.56 },
  { year: 1955, totalReturnPct: 32.60 },
  { year: 1956, totalReturnPct: 7.44 },
  { year: 1957, totalReturnPct: -10.46 },
  { year: 1958, totalReturnPct: 43.72 },
  { year: 1959, totalReturnPct: 12.06 },
  { year: 1960, totalReturnPct: 0.34 },
  { year: 1961, totalReturnPct: 26.64 },
  { year: 1962, totalReturnPct: -8.81 },
  { year: 1963, totalReturnPct: 22.61 },
  { year: 1964, totalReturnPct: 16.42 },
  { year: 1965, totalReturnPct: 12.40 },
  { year: 1966, totalReturnPct: -9.97 },
  { year: 1967, totalReturnPct: 23.80 },
  { year: 1968, totalReturnPct: 10.81 },
  { year: 1969, totalReturnPct: -8.24 },
  { year: 1970, totalReturnPct: 3.56 },
  { year: 1971, totalReturnPct: 14.22 },
  { year: 1972, totalReturnPct: 18.76 },
  { year: 1973, totalReturnPct: -14.31 },
  { year: 1974, totalReturnPct: -25.90 },
  { year: 1975, totalReturnPct: 37.00 },
  { year: 1976, totalReturnPct: 23.83 },
  { year: 1977, totalReturnPct: -6.98 },
  { year: 1978, totalReturnPct: 6.51 },
  { year: 1979, totalReturnPct: 18.52 },
  { year: 1980, totalReturnPct: 31.74 },
  { year: 1981, totalReturnPct: -4.70 },
  { year: 1982, totalReturnPct: 20.42 },
  { year: 1983, totalReturnPct: 22.34 },
  { year: 1984, totalReturnPct: 6.15 },
  { year: 1985, totalReturnPct: 31.24 },
  { year: 1986, totalReturnPct: 18.49 },
  { year: 1987, totalReturnPct: 5.81 },
  { year: 1988, totalReturnPct: 16.54 },
  { year: 1989, totalReturnPct: 31.48 },
  { year: 1990, totalReturnPct: -3.06 },
  { year: 1991, totalReturnPct: 30.23 },
  { year: 1992, totalReturnPct: 7.49 },
  { year: 1993, totalReturnPct: 9.97 },
  { year: 1994, totalReturnPct: 1.33 },
  { year: 1995, totalReturnPct: 37.20 },
  { year: 1996, totalReturnPct: 22.68 },
  { year: 1997, totalReturnPct: 33.10 },
  { year: 1998, totalReturnPct: 28.34 },
  { year: 1999, totalReturnPct: 20.89 },
  { year: 2000, totalReturnPct: -9.03 },
  { year: 2001, totalReturnPct: -11.85 },
  { year: 2002, totalReturnPct: -21.97 },
  { year: 2003, totalReturnPct: 28.36 },
  { year: 2004, totalReturnPct: 10.74 },
  { year: 2005, totalReturnPct: 4.83 },
  { year: 2006, totalReturnPct: 15.61 },
  { year: 2007, totalReturnPct: 5.48 },
  { year: 2008, totalReturnPct: -36.55 },
  { year: 2009, totalReturnPct: 25.94 },
  { year: 2010, totalReturnPct: 14.82 },
  { year: 2011, totalReturnPct: 2.10 },
  { year: 2012, totalReturnPct: 15.89 },
  { year: 2013, totalReturnPct: 32.15 },
  { year: 2014, totalReturnPct: 13.52 },
  { year: 2015, totalReturnPct: 1.38 },
  { year: 2016, totalReturnPct: 11.77 },
  { year: 2017, totalReturnPct: 21.61 },
  { year: 2018, totalReturnPct: -4.23 },
  { year: 2019, totalReturnPct: 31.21 },
  { year: 2020, totalReturnPct: 18.02 },
  { year: 2021, totalReturnPct: 28.47 },
  { year: 2022, totalReturnPct: -18.04 },
  { year: 2023, totalReturnPct: 26.06 },
  { year: 2024, totalReturnPct: 24.88 }
];

export const WLTH_HYSA_BENCHMARK_RATE = 4.0;

/** Default Age Step-Up milestones & intuitive presets scaled cleanly per contribution frequency. */
export const WLTH_AGE_STEP_PRESETS_BY_FREQ: Record<ContributionFrequency, AgeStepPreset[]> = {
  monthly: [
    {
      id: 'career',
      label: 'Career Ladder',
      description: 'Step up at ages 25, 30, 40, and 50 as career earnings grow.',
      milestones: [
        { age: 25, amount: 500 },
        { age: 30, amount: 1000 },
        { age: 40, amount: 1500 },
        { age: 50, amount: 2500 }
      ]
    },
    {
      id: 'gradual',
      label: 'Gradual Climb',
      description: 'Comfortable decade-by-decade increases from age 25 to 55.',
      milestones: [
        { age: 25, amount: 350 },
        { age: 35, amount: 650 },
        { age: 45, amount: 1000 },
        { age: 55, amount: 1500 }
      ]
    },
    {
      id: 'peak',
      label: 'Peak Earner',
      description: 'Accelerated deposits during prime earning years (30s–50s).',
      milestones: [
        { age: 30, amount: 1000 },
        { age: 40, amount: 2000 },
        { age: 50, amount: 3500 }
      ]
    }
  ],
  weekly: [
    {
      id: 'career',
      label: 'Career Ladder',
      description: 'Step up weekly deposits at ages 25, 30, 40, and 50.',
      milestones: [
        { age: 25, amount: 125 },
        { age: 30, amount: 250 },
        { age: 40, amount: 375 },
        { age: 50, amount: 600 }
      ]
    },
    {
      id: 'gradual',
      label: 'Gradual Climb',
      description: 'Steady weekly increases each decade from age 25 to 55.',
      milestones: [
        { age: 25, amount: 75 },
        { age: 35, amount: 150 },
        { age: 45, amount: 250 },
        { age: 55, amount: 350 }
      ]
    },
    {
      id: 'peak',
      label: 'Peak Earner',
      description: 'High-velocity weekly investing during ages 30–50+.',
      milestones: [
        { age: 30, amount: 250 },
        { age: 40, amount: 500 },
        { age: 50, amount: 800 }
      ]
    }
  ],
  'bi-weekly': [
    {
      id: 'career',
      label: 'Career Ladder',
      description: 'Paycheck-aligned bi-weekly step-ups at ages 25, 30, 40, and 50.',
      milestones: [
        { age: 25, amount: 250 },
        { age: 30, amount: 500 },
        { age: 40, amount: 750 },
        { age: 50, amount: 1200 }
      ]
    },
    {
      id: 'gradual',
      label: 'Gradual Climb',
      description: 'Steady paycheck increases each decade from age 25 to 55.',
      milestones: [
        { age: 25, amount: 150 },
        { age: 35, amount: 300 },
        { age: 45, amount: 500 },
        { age: 55, amount: 700 }
      ]
    },
    {
      id: 'peak',
      label: 'Peak Earner',
      description: 'Accelerated bi-weekly investing during prime career decades.',
      milestones: [
        { age: 30, amount: 500 },
        { age: 40, amount: 1000 },
        { age: 50, amount: 1600 }
      ]
    }
  ],
  yearly: [
    {
      id: 'career',
      label: 'Career Ladder',
      description: 'Annual contribution milestones at ages 25, 30, 40, and 50.',
      milestones: [
        { age: 25, amount: 6000 },
        { age: 30, amount: 12000 },
        { age: 40, amount: 18000 },
        { age: 50, amount: 30000 }
      ]
    },
    {
      id: 'gradual',
      label: 'Gradual Climb',
      description: 'Comfortable decade-by-decade annual increases.',
      milestones: [
        { age: 25, amount: 4000 },
        { age: 35, amount: 8000 },
        { age: 45, amount: 12000 },
        { age: 55, amount: 18000 }
      ]
    },
    {
      id: 'peak',
      label: 'Peak Earner',
      description: 'High-capacity annual contributions across ages 30–50+.',
      milestones: [
        { age: 30, amount: 12000 },
        { age: 40, amount: 24000 },
        { age: 50, amount: 40000 }
      ]
    }
  ]
};

export const WLTH_INTERVAL_STEP_PRESETS_BY_FREQ: Record<ContributionFrequency, IntervalStepPreset[]> = {
  monthly: [
    { id: 'yr1', label: '+$25 / 1y', everyYears: 1, amount: 25 },
    { id: 'yr2', label: '+$50 / 2y', everyYears: 2, amount: 50 },
    { id: 'yr5', label: '+$150 / 5y', everyYears: 5, amount: 150 }
  ],
  weekly: [
    { id: 'yr1', label: '+$10 / 1y', everyYears: 1, amount: 10 },
    { id: 'yr2', label: '+$15 / 2y', everyYears: 2, amount: 15 },
    { id: 'yr5', label: '+$35 / 5y', everyYears: 5, amount: 35 }
  ],
  'bi-weekly': [
    { id: 'yr1', label: '+$15 / 1y', everyYears: 1, amount: 15 },
    { id: 'yr2', label: '+$25 / 2y', everyYears: 2, amount: 25 },
    { id: 'yr5', label: '+$75 / 5y', everyYears: 5, amount: 75 }
  ],
  yearly: [
    { id: 'yr1', label: '+$500 / 1y', everyYears: 1, amount: 500 },
    { id: 'yr2', label: '+$1k / 2y', everyYears: 2, amount: 1000 },
    { id: 'yr5', label: '+$2.5k / 5y', everyYears: 5, amount: 2500 }
  ]
};

export const WLTH_INTERVAL_AMOUNT_PILLS_BY_FREQ: Record<ContributionFrequency, number[]> = {
  monthly: [25, 50, 100, 250],
  weekly: [10, 25, 50, 100],
  'bi-weekly': [20, 50, 100, 200],
  yearly: [500, 1000, 2500, 5000]
};

export const WLTH_DEFAULT_AGE_MILESTONES: AgeStepMilestone[] = WLTH_AGE_STEP_PRESETS_BY_FREQ.monthly[0]!.milestones.map((m) => ({
  ...m
}));

export const wlthDefaultStartDate = (now = new Date()): string => {
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  return `${y}-${m}-01`;
};

export const defaultEndDate = (yearsAhead = 47, now = new Date()): string => {
  const y = now.getFullYear() + yearsAhead;
  const m = String(now.getMonth() + 1).padStart(2, '0');
  return `${y}-${m}-01`;
};

export const WLTH_DEFAULT_INPUTS: WealthInputs = {
  currency: 'USD',
  mode: 'age',
  startAge: 18,
  endAge: 65,
  startDate: wlthDefaultStartDate(),
  endDate: defaultEndDate(47),
  startingSum: 1000,
  contributionAmount: 250,
  frequency: 'monthly',
  annualReturn: 10.2,
  inflationRate: 2.5,
  feeRate: 0.03,
  annualEscalation: 0,
  ageStepEnabled: false,
  ageStepMilestones: WLTH_DEFAULT_AGE_MILESTONES.map((m) => ({ ...m })),
  intervalStepEnabled: false,
  intervalStepYears: 2,
  intervalStepAmount: 50,
  annualLumpSum: 0,
  lumpSumTiming: 'end',
  oneTimeBoost: 0,
  oneTimeBoostDate: '',
  compounding: 'effective',
  contributionTiming: 'end',
  safeWithdrawalRate: 4.0,
  showRealDollars: false
};
