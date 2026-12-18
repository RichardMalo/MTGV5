/**
 * True Marginal Tax — TypeScript domain types for 2026 & 2027 Canadian personal income tax.
 */

export type TaxYear = 2026 | 2027;

export type ProvinceCode =
  | 'BC'
  | 'AB'
  | 'SK'
  | 'MB'
  | 'ON'
  | 'QC'
  | 'NB'
  | 'NS'
  | 'PE'
  | 'NL'
  | 'NT'
  | 'YT'
  | 'NU';

export type PayDisplayMode = 'annual' | 'monthly' | 'biweekly';

export interface TaxBracket {
  /** Lower bound (inclusive for first bracket, exclusive otherwise). */
  min: number;
  /** Upper bound (Infinity for top bracket). */
  max: number;
  /** Statutory decimal tax rate (e.g. 0.14 for 14%). */
  rate: number;
}

export interface BpaRule {
  /** Maximum Basic Personal Amount. */
  max: number;
  /** Minimum Basic Personal Amount (equal to max if no clawback). */
  min: number;
  /** Income where clawback starts (Infinity if flat). */
  phaseoutStart: number;
  /** Income where clawback finishes (Infinity if flat). */
  phaseoutEnd: number;
  /** Non-refundable credit multiplier (lowest statutory bracket rate). */
  creditRate: number;
}

export interface SurtaxTier {
  /** Basic provincial tax threshold above which surtax applies. */
  threshold: number;
  /** Additional surtax rate (e.g. 0.20, 0.36). */
  rate: number;
}

export interface FederalYearConfig {
  year: TaxYear;
  indexationPct: number;
  brackets: TaxBracket[];
  bpa: BpaRule;
  canadaEmploymentMax: number;
  rrspDollarLimit: number;
  capitalGainsInclusion: number;
  eligibleDivGrossUp: number;
  eligibleDivCredit: number;
  nonEligibleDivGrossUp: number;
  nonEligibleDivCredit: number;
}

export interface ProvinceYearConfig {
  code: ProvinceCode;
  name: string;
  shortName: string;
  year: TaxYear;
  indexationNote: string;
  brackets: TaxBracket[];
  bpa: BpaRule;
  surtax: SurtaxTier[];
  /** Quebec federal tax abatement (0.165 for QC, 0 elsewhere). */
  federalAbatementRate: number;
  /** Provincial eligible dividend tax credit as a decimal fraction of grossed-up taxable dividend. */
  eligibleDivCredit: number;
  /** Provincial non-eligible dividend tax credit as a decimal fraction of grossed-up taxable dividend. */
  nonEligibleDivCredit: number;
  /** Whether Ontario Health Premium applies. */
  hasOntarioHealthPremium?: boolean;
}

export interface TaxInputs {
  province: ProvinceCode;
  year: TaxYear;
  income: number;
  rrspContribution: number;
  includeOhp: boolean;
  includeEmploymentAmount: boolean;
  payMode: PayDisplayMode;
}

export interface BracketSlice {
  index: number;
  min: number;
  max: number;
  rate: number;
  taxableInBracket: number;
  taxInBracket: number;
  isCurrent: boolean;
}

export interface CombinedSlice {
  min: number;
  max: number;
  incomeInSlice: number;
  combinedRate: number;
  federalRate: number;
  provincialRate: number;
  taxInSlice: number;
  keptInSlice: number;
  isCurrent: boolean;
}

export interface MarginalRates {
  /** Combined marginal rate on ordinary/employment/interest income (decimal, e.g. 0.2965). */
  ordinary: number;
  /** Federal component of marginal ordinary rate (after QC abatement, including BPA clawback if applicable). */
  federal: number;
  /** Provincial/territorial component of marginal ordinary rate (including surtax & provincial BPA clawback). */
  provincial: number;
  /** Effective marginal rate on actual capital gains (50% inclusion). */
  capitalGains: number;
  /** Effective marginal rate on actual Canadian eligible dividends (38% gross-up + fed/prov DTC). */
  eligibleDividends: number;
  /** Effective marginal rate on actual Canadian non-eligible dividends (15% gross-up + fed/prov DTC). */
  nonEligibleDividends: number;
}

export interface ProvinceTaxResult {
  province: ProvinceCode;
  provinceName: string;
  shortName: string;
  year: TaxYear;
  grossIncome: number;
  rrspDeduction: number;
  taxableIncome: number;

  federalGrossTax: number;
  federalBpa: number;
  federalBpaCredit: number;
  federalEmploymentCredit: number;
  federalBasicTax: number;
  quebecAbatement: number;
  federalTax: number;

  provincialGrossTax: number;
  provincialBpa: number;
  provincialBpaCredit: number;
  provincialBasicTax: number;
  provincialSurtax: number;
  ontarioHealthPremium: number;
  /** Statutory OHP amount at this taxable income regardless of whether includeOhp is toggled on. */
  potentialOhp: number;
  provincialTax: number;

  totalTax: number;
  afterTaxIncome: number;
  averageRate: number;
  keepRate: number;
  marginal: MarginalRates;

  federalBrackets: BracketSlice[];
  provincialBrackets: BracketSlice[];
  combinedSlices: CombinedSlice[];

  /** Next income threshold where the combined marginal rate changes, or null if in top tier. */
  nextBracketThreshold: number | null;
  /** Combined marginal rate immediately above nextBracketThreshold, or null if in top tier. */
  nextBracketRate: number | null;
  /** Dollar headroom remaining before crossing nextBracketThreshold, or null if in top tier. */
  roomToNextBracket: number | null;

  /** Calendar day-of-year (1..365) when cumulative earnings cover annual income tax. */
  taxFreedomDayOfYear: number;
  /** Formatted Tax Freedom Date string (e.g. "Mar 6"). */
  taxFreedomDateLabel: string;
}

export interface TaxNoteAction {
  label: string;
  patch: Partial<TaxInputs>;
  toast: string;
}

export interface TaxNote {
  tone: 'info' | 'good' | 'warn';
  text: string;
  action?: TaxNoteAction;
}

export interface IncomeCurvePoint {
  income: number;
  totalTax: number;
  federalTax: number;
  provincialTax: number;
  afterTax: number;
  averageRate: number;
  marginalRate: number;
  keepPct: number;
  taxPct: number;
}

export interface TaxAnalysis {
  inputs: TaxInputs;
  selected: ProvinceTaxResult;
  /** Same province without RRSP deduction, for exact RRSP tax savings delta. */
  withoutRrsp: ProvinceTaxResult;
  rrspTaxSavings: number;
  rrspEffectiveRefundRate: number;
  /** Same income & province in the alternate tax year (2026 vs 2027) for instant comparison. */
  alternateYear: ProvinceTaxResult;
  /** All 13 provinces and territories evaluated at the user's taxable income & year. */
  allProvinces: ProvinceTaxResult[];
  /** Dynamic income ceiling for the Mini General Overview chart (scales with entered income). */
  overviewMaxIncome: number;
  /** Sampled $0..overviewMaxIncome curve for the Mini General Overview graph. */
  overviewSeries: IncomeCurvePoint[];
  /** Actionable contextual notes for the selected scenario. */
  notes: TaxNote[];
}
