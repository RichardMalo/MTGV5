/**
 * TrueWealth — Domain types for the wealth & compounding engine.
 */

export type CurrencyCode = 'USD' | 'CAD' | 'GBP' | 'EUR' | 'AUD';

export type HorizonMode = 'age' | 'date';

export type ContributionFrequency = 'weekly' | 'bi-weekly' | 'monthly' | 'yearly';

export type CompoundingMethod = 'effective' | 'monthly' | 'quarterly' | 'daily';

export type TimingMode = 'start' | 'end';

export interface AgeStepMilestone {
  age: number;
  amount: number;
}

export interface AgeStepPreset {
  id: string;
  label: string;
  description: string;
  milestones: AgeStepMilestone[];
}

export interface IntervalStepPreset {
  id: string;
  label: string;
  everyYears: number;
  amount: number;
}

export interface CurrencyConfig {
  code: CurrencyCode;
  name: string;
  locale: string;
  symbol: string;
}

export interface FrequencyConfig {
  id: ContributionFrequency;
  label: string;
  shortLabel: string;
  noun: string;
  perYear: number;
  presets: number[];
  sliderMax: number;
  sliderStep: number;
}

export interface MarketBenchmark {
  id: string;
  label: string;
  shortLabel: string;
  annualReturn: number;
  description: string;
}

export interface WealthInputs {
  currency: CurrencyCode;
  mode: HorizonMode;
  startAge: number;
  endAge: number;
  startDate: string; // YYYY-MM-DD
  endDate: string; // YYYY-MM-DD
  startingSum: number;
  contributionAmount: number;
  frequency: ContributionFrequency;
  annualReturn: number; // nominal annual return % (e.g. 10.2 for S&P 500)
  inflationRate: number; // annual inflation % (e.g. 2.5)
  feeRate: number; // annual expense ratio / advisory fee % (e.g. 0.03)
  annualEscalation: number; // % yearly increase to recurring contribution
  ageStepEnabled: boolean; // toggle: step up recurring deposit to specific amounts by age
  ageStepMilestones: AgeStepMilestone[]; // e.g. [{ age: 25, amount: 500 }, { age: 30, amount: 1000 }]
  intervalStepEnabled: boolean; // toggle: increase recurring deposit every N years by +$X
  intervalStepYears: number; // cadence in years (e.g. 1, 2, 5, or custom)
  intervalStepAmount: number; // dollar step-up added every intervalStepYears (in active frequency)
  annualLumpSum: number; // recurring annual bonus / tax refund contribution
  lumpSumTiming: TimingMode;
  oneTimeBoost: number; // single windfall deposit
  oneTimeBoostDate: string; // YYYY-MM-DD
  compounding: CompoundingMethod;
  contributionTiming: TimingMode;
  safeWithdrawalRate: number; // e.g. 4.0%
  showRealDollars: boolean; // hero/view toggle: Today's Dollars vs Nominal
}

export interface PeriodRow {
  /** 1-based period number */
  n: number;
  /** 1-based investment year */
  year: number;
  /** Exact calendar date of period end */
  date: Date;
  /** Fractional investor age at period end (when mode === 'age', or derived from startAge) */
  age: number;
  /** Elapsed time in years from start */
  elapsedYears: number;
  /** Contribution added this period (regular + lump sum + one-time boost) */
  contribution: number;
  /** Inflation-adjusted contribution added this period (Today's Dollars) */
  realContribution: number;
  /** Regular recurring contribution portion */
  regularContribution: number;
  /** Extra contribution (annual lump sum + one-time boost) */
  extraContribution: number;
  /** Investment return earned this period (net of fees) */
  growth: number;
  /** Inflation-adjusted investment growth earned this period (Today's Dollars) */
  realGrowth: number;
  /** Estimated fee drag during this period vs 0% fee run */
  feeDrag: number;
  /** Ending nominal portfolio balance */
  balance: number;
  /** Ending inflation-adjusted balance (Today's Dollars) */
  realBalance: number;
  /** Cumulative cash deposited (including startingSum) */
  cumulativeContributed: number;
  /** Cumulative net investment growth */
  cumulativeGrowth: number;
  /** Inflation-adjusted cumulative contributions */
  realCumulativeContributed: number;
}

export interface YearlyRow {
  /** 1-based investment year */
  year: number;
  /** Calendar year at end of this investment year */
  calendarYear: number;
  /** Investor age at end of this year (rounded to 1 decimal or int) */
  age: number;
  /** Exact date at end of this year */
  endDate: Date;
  /** Elapsed years at end of this year */
  elapsedYears: number;
  /** Starting balance for this year */
  startBalance: number;
  /** Total contributions added during this year (excluding initial startingSum) */
  contributed: number;
  /** Inflation-adjusted contributions added during this year (Today's Dollars) */
  realContributed: number;
  /** Total regular recurring contributions during this year */
  regularContributed: number;
  /** Total lump sums & windfalls added during this year */
  extraContributed: number;
  /** Total net investment growth earned during this year */
  growth: number;
  /** Inflation-adjusted net investment growth earned during this year (Today's Dollars) */
  realGrowth: number;
  /** Total estimated fee drag during this year */
  feeDrag: number;
  /** Ending nominal balance */
  endBalance: number;
  /** Ending real (inflation-adjusted) balance */
  realEndBalance: number;
  /** Cumulative total cash put in (startingSum + all contributions so far) */
  cumulativeContributed: number;
  /** Cumulative inflation-adjusted cash put in (startingSum + deflated contributions so far) */
  realCumulativeContributed: number;
  /** Cumulative net investment growth so far */
  cumulativeGrowth: number;
  /** Cumulative inflation-adjusted growth */
  realCumulativeGrowth: number;
  /** Annual investment growth > annual contributions? */
  growthExceedsContribution: boolean;
  /** Growth share of total ending balance (0..1) */
  growthShare: number;
}

export interface SimulationResult {
  rows: PeriodRow[];
  years: YearlyRow[];
  periodsPerYear: number;
  totalPeriods: number;
  horizonYears: number;
  horizonMonths: number;
  startDate: Date;
  endDate: Date;
  startingSum: number;
  totalContributions: number; // recurring + annual lump + one-time (excluding startingSum)
  totalInvested: number; // startingSum + totalContributions
  totalGrowth: number; // nominal endingBalance - totalInvested
  endingBalance: number; // nominal
  realEndingBalance: number; // today's dollars
  realTotalGrowth: number;
  totalFeeDrag: number; // exact wealth lost to feeRate vs 0% fee
  growthMultiplier: number; // endingBalance / totalInvested
  growthSharePct: number; // totalGrowth / endingBalance * 100
  effectiveAnnualReturn: number; // net effective annual return %
  realEffectiveAnnualReturn: number; // inflation-adjusted effective annual return %
  doublingYears: number; // exact ln(2)/ln(1+r) years to double
  annualSafeWithdrawal: number; // nominal endingBalance * SWR
  monthlySafeWithdrawal: number; // nominal / 12
  realAnnualSafeWithdrawal: number; // today's dollars * SWR
  realMonthlySafeWithdrawal: number; // today's dollars / 12
}

export interface WlthNoteAction {
  label: string;
  patch: Partial<WealthInputs>;
  toast: string;
}

export interface WlthNote {
  level: 'info' | 'warn' | 'error';
  text: string;
  action?: WlthNoteAction;
}

export interface WealthAnalysis {
  inputs: WealthInputs;
  plan: SimulationResult;
  /** Comparison against a 4.0% High-Yield Savings baseline with identical deposits */
  hysaBaseline: SimulationResult;
  /** Comparison against 0% cash (mattress / checking) with identical deposits */
  cashBaseline: SimulationResult;
  /** Extra wealth created by market investing vs 4% HYSA */
  advantageOverHysa: number;
  /** Extra wealth created by market investing vs 0% cash */
  advantageOverCash: number;
  /** Extra wealth created specifically by active Age/Time-Frame/Escalation step-ups vs flat deposits */
  stepUpAdvantage: number;
  /** Real (today's dollars) extra wealth created by active step-ups vs flat deposits */
  realStepUpAdvantage: number;
  /** Final recurring deposit rate reached in the last investment year */
  finalRecurringAmount: number;
  /** Whether any deposit step-up (Age, Time-Frame, or % Escalation) is active */
  hasStepUps: boolean;
  /** Annualized equivalent of initial recurring contribution */
  annualContribution: number;
  /** Monthly equivalent of initial recurring contribution */
  monthlyEquivalent: number;
  /** Daily equivalent of initial recurring contribution */
  dailyEquivalent: number;
  /** Whether the user has meaningful capital / horizon to chart */
  hasPlan: boolean;
  notes: WlthNote[];
}
