/**
 * True Mortgage Math — data model.
 * Mortgage-only: one loan, one schedule, optional prepayments and housing costs.
 */

export type Country = 'CA' | 'US' | 'UK' | 'AU' | 'NZ';

/** 'purchase' = buying a home (price + down payment); 'existing' = current balance on a mortgage you already have. */
export type Mode = 'purchase' | 'existing';

export type Frequency =
  | 'monthly'
  | 'semi-monthly'
  | 'bi-weekly'
  | 'accelerated-bi-weekly'
  | 'weekly'
  | 'accelerated-weekly';

export type Compounding = 'semi-annual' | 'monthly';

/** When the monthly extra prepayment is applied in each period: 'start' (beginning of month, before interest accrues) or 'end' (end of month, with payment). */
export type ExtraMonthlyTiming = 'start' | 'end';

/** When the yearly lump sum prepayment is applied in each loan year: 'start' (first payment) or 'end' (last payment / anniversary). */
export type LumpSumTiming = 'start' | 'end';

/** A scheduled lump sum prepayment (amount + optional calendar date). */
export interface LumpSumEntry {
  amount: number;
  /** Date when the lump sum is applied (YYYY-MM-DD, or empty for next/first payment). */
  date: string;
}

export interface MortgageInputs {
  country: Country;
  mode: Mode;

  /** Purchase mode */
  homePrice: number;
  downPayment: number;

  /** Existing mode */
  currentBalance: number;

  /** Nominal annual interest rate, in percent (e.g. 4.89). */
  annualRate: number;
  /** Amortization (purchase) or remaining amortization (existing), in years. */
  amortizationYears: number;
  /** Fixed term length in years for renewal checkpoint (0 = Full amortization, no term renewal). */
  termYears: number;
  frequency: Frequency;
  /** Date of the first payment, YYYY-MM-DD. */
  startDate: string;

  /** Pay it off faster */
  extraMonthly: number;
  /** Whether the extra monthly payment is applied at the beginning ('start') or end ('end') of each month/period. */
  extraMonthlyTiming: ExtraMonthlyTiming;
  annualLumpSum: number;
  /** Whether the yearly lump sum is applied at the beginning ('start') or end ('end') of each loan year. */
  lumpSumTiming: LumpSumTiming;
  /** Optional single one-time lump sum injection (e.g. bonus, tax refund, inheritance). */
  oneTimeLumpSum: number;
  /** Date when the one-time lump sum is applied (YYYY-MM-DD, or empty for next payment). */
  oneTimeLumpSumDate: string;
  /** Additional scheduled lump sum injections added via "+" (amount + calendar date). */
  additionalLumpSums: LumpSumEntry[];
  /** Offset account balance (Australia & New Zealand: reduces interest-bearing balance while remaining accessible). */
  offsetBalance: number;

  /** Payment increase prepayment privilege (TD Payment Increase / RBC Double-Up) */
  paymentIncreaseEnabled?: boolean;
  customPayment?: number;

  /** Other housing costs (optional, informational — they do not reduce the loan) */
  propertyTaxYearly: number;
  homeInsuranceYearly: number;
  feesMonthly: number;
  /** US private mortgage insurance, % of the loan per year. */
  pmiRate: number;
  /** Australia lenders mortgage insurance (LMI), one-time % of the loan added when LVR > 80%. */
  lmiRate: number;
}

export interface PaymentRow {
  n: number;
  date: Date;
  /** Required payment actually applied this period (principal + interest). */
  scheduled: number;
  interest: number;
  /** Principal from the required payment. */
  principal: number;
  /** Prepayment applied this period (extra + lump sum). */
  extra: number;
  /** Balance after this payment. */
  balance: number;
}

export interface ScheduleResult {
  rows: PaymentRow[];
  regularPayment: number;
  basePayment?: number;
  periodsPerYear: number;
  totalInterest: number;
  totalPaid: number;
  numPayments: number;
  payoffDate: Date | null;
}

export interface YearRow {
  year: number;
  endDate: Date;
  interest: number;
  principal: number;
  extra: number;
  endBalance: number;
}

export type NoteLevel = 'info' | 'warn' | 'error';

export interface MtgNoteAction {
  label: string;
  patch: Partial<MortgageInputs>;
  toastMessage?: string;
}

export interface MtgNote {
  level: NoteLevel;
  text: string;
  action?: MtgNoteAction;
}

export interface MortgageInsurance {
  kind: 'none' | 'cmhc' | 'pmi' | 'lmi';
  /** CMHC / LMI: one-time premium added to the loan. */
  premium: number;
  /** CMHC / LMI premium rate (fraction). */
  premiumRate: number;
  /** PMI: cost per month while active. */
  pmiMonthly: number;
  /** PMI: total paid until it auto-cancels. */
  pmiTotal: number;
  /** PMI: date when balance reaches 80% of original home value (borrower can request cancellation). */
  pmiRequestDate: Date | null;
  /** PMI: date of the first payment without PMI (auto-cancels at 78% LTV). */
  pmiEndDate: Date | null;
}

export interface StressTestInfo {
  /** Qualifying interest rate in percent (e.g. max(rate + 2%, 5.25%) in Canada). */
  qualifyingRate: number;
  /** Monthly payment calculated at the qualifying rate. */
  qualifyingMonthlyPayment: number;
}

export interface Analysis {
  inputs: MortgageInputs;
  /** Amount borrowed, including any CMHC premium. */
  loanAmount: number;
  insurance: MortgageInsurance;
  plan: ScheduleResult;
  /** Same loan paid monthly with no prepayments or offset — used to measure savings. */
  baseline: ScheduleResult;
  hasStrategy: boolean;
  interestSaved: number;
  monthsSaved: number;
  /** Effective annual interest rate in percent (tax-free guaranteed return of prepaying). */
  effectiveAnnualRate: number;
  /** Canada OSFI stress-test reference in purchase mode, if applicable. */
  stressTest?: StressTestInfo;
  /** Required payment expressed per month (for budgeting). */
  monthlyEquivalent: number;
  /** Monthly housing cost: effective payment + extraMonthly + tax + insurance + fees + PMI (excludes lump sums). */
  monthlyHousingCost: number;
  years: YearRow[];
  notes: MtgNote[];
  /** Base contractual payment before any prepayment increase */
  basePayment: number;
  /** Maximum payment allowed under the privilege (2× basePayment) */
  maxPayment: number;
  /** Extra payment per period from payment increase privilege */
  paymentIncrease: number;
}

export interface ComparisonDelta {
  /** True when both plans share the same currency code (false suppresses raw monetary subtraction). */
  sameCurrency: boolean;
  /** Difference in monthly-equivalent mortgage payment (current − pinned). */
  monthlyPaymentDelta: number;
  /** Difference in total monthly housing cost (current − pinned). */
  monthlyHousingDelta: number;
  /** True when either plan includes non-mortgage carrying costs or extra monthly that differ from payment delta. */
  hasHousingCostDiff: boolean;
  /** Difference in loan amount (current − pinned). */
  loanDelta: number;
  /** Difference in total lifetime interest (current − pinned). */
  interestDelta: number;
  /** Difference in months to payoff (current − pinned; negative = sooner). */
  monthsDelta: number;
}
