/**
 * True Marginal Tax — Precision Canadian Personal Income Tax Engine (2026 & 2027).
 *
 * Pure, deterministic TypeScript module with zero DOM dependencies.
 * Computes Federal + Provincial/Territorial income tax across all 13 Canadian jurisdictions,
 * including Basic Personal Amount (BPA) credits & high-income phase-outs (Federal, Yukon, Manitoba),
 * Ontario two-tier Surtax, optional Ontario Health Premium (Form ON428), Quebec 16.5% federal
 * abatement, RRSP deduction savings, 50% Capital Gains marginal rate, and 38%/15% Canadian
 * Eligible & Non-Eligible Dividend marginal rates.
 */

import {
  TAX_DEFAULT_INPUTS,
  TAX_FEDERAL_CONFIG,
  TAX_PROVINCE_CONFIG,
  TAX_PROVINCE_ORDER
} from './tax-data.js';
import {
  BpaRule,
  BracketSlice,
  CombinedSlice,
  FederalYearConfig,
  IncomeCurvePoint,
  MarginalRates,
  PayDisplayMode,
  ProvinceCode,
  ProvinceTaxResult,
  ProvinceYearConfig,
  TaxAnalysis,
  TaxBracket,
  TaxInputs,
  TaxNote,
  TaxYear
} from './types.js';

export const TAX_MAX_INCOME = 10_000_000;
export const TAX_OVERVIEW_SCALE_STEPS: readonly number[] = [
  50_000,
  75_000,
  100_000,
  150_000,
  200_000,
  250_000,
  300_000,
  400_000,
  500_000,
  750_000,
  1_000_000,
  1_500_000,
  2_000_000,
  2_500_000,
  3_000_000,
  4_000_000,
  5_000_000,
  7_500_000,
  10_000_000
] as const;

/**
 * Chooses a clean, monotonically expanding chart ceiling with ~25%+ visual headroom
 * above the user's entered income (e.g. $65k -> $100k, $100k -> $150k, $200k -> $250k).
 */
export const computeOverviewMaxIncome = (income: number): number => {
  const safe = taxClamp(income, 0, TAX_MAX_INCOME);
  const target = Math.max(TAX_OVERVIEW_SCALE_STEPS[0]!, safe * 1.25);
  for (const step of TAX_OVERVIEW_SCALE_STEPS) {
    if (step >= target) return step;
  }
  return TAX_MAX_INCOME;
};

export const taxClamp = (v: number, min: number, max: number): number =>
  Math.min(max, Math.max(min, Number.isFinite(v) ? v : min));

export const taxRound2 = (v: number): number => Math.round((v + Number.EPSILON) * 100) / 100;

const VALID_PROVINCES = new Set<string>(TAX_PROVINCE_ORDER);
const VALID_PAY_MODES = new Set<string>(['annual', 'monthly', 'biweekly']);

export const taxSanitizeInputs = (raw: Partial<TaxInputs> | null | undefined): TaxInputs => {
  const src = raw ?? {};
  const province: ProvinceCode =
    typeof src.province === 'string' && VALID_PROVINCES.has(src.province.toUpperCase())
      ? (src.province.toUpperCase() as ProvinceCode)
      : TAX_DEFAULT_INPUTS.province;
  const year: TaxYear = Number(src.year) === 2027 ? 2027 : 2026;
  const income = taxClamp(Number(src.income ?? TAX_DEFAULT_INPUTS.income), 0, TAX_MAX_INCOME);
  // Cap at the annual RRSP dollar limit without clamping to transient mid-edit income;
  // calculateProvinceTax() caps the applied deduction at grossIncome during evaluation.
  const maxRrsp = TAX_FEDERAL_CONFIG[year].rrspDollarLimit;
  const rrspContribution = taxClamp(Number(src.rrspContribution ?? 0), 0, maxRrsp);
  const includeOhp = province === 'ON' && Boolean(src.includeOhp);
  const includeEmploymentAmount = Boolean(src.includeEmploymentAmount);
  const payMode: PayDisplayMode =
    typeof src.payMode === 'string' && VALID_PAY_MODES.has(src.payMode)
      ? (src.payMode as PayDisplayMode)
      : 'annual';

  return {
    province,
    year,
    income,
    rrspContribution,
    includeOhp,
    includeEmploymentAmount,
    payMode
  };
};

/**
 * Safely parses a persisted pinned Plan A JSON blob, rejecting corrupted primitives
 * (`"null"`, `"123"`, arrays, or empty `{}`) instead of silently hydrating defaults.
 */
export const taxParsePinnedJson = (raw: string | null | undefined): TaxInputs | null => {
  if (!raw || typeof raw !== 'string') return null;
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return null;
    const obj = parsed as Record<string, unknown>;
    const hasProvince = typeof obj.province === 'string' && VALID_PROVINCES.has(obj.province.toUpperCase());
    const hasIncome = typeof obj.income === 'number' && Number.isFinite(obj.income);
    if (!hasProvince && !hasIncome) return null;
    return taxSanitizeInputs(obj as Partial<TaxInputs>);
  } catch {
    return null;
  }
};

/** Evaluates a progressive bracket table and returns gross tax + per-bracket slices. */
export const evaluateBrackets = (
  taxableIncome: number,
  brackets: TaxBracket[]
): { grossTax: number; slices: BracketSlice[]; activeRate: number } => {
  const inc = Math.max(0, taxableIncome);
  let grossTax = 0;
  let activeRate = brackets[0]?.rate ?? 0;

  const slices: BracketSlice[] = brackets.map((b, index) => {
    const upper = Number.isFinite(b.max) ? b.max : Infinity;
    const taxableInBracket = Math.max(0, Math.min(inc, upper) - b.min);
    const taxInBracket = taxableInBracket * b.rate;
    grossTax += taxInBracket;

    const isCurrent =
      inc === 0
        ? index === 0
        : inc > b.min && (inc <= upper || index === brackets.length - 1);
    if (isCurrent) activeRate = b.rate;

    return {
      index,
      min: b.min,
      max: upper,
      rate: b.rate,
      taxableInBracket,
      taxInBracket,
      isCurrent
    };
  });

  return { grossTax, slices, activeRate };
};

/** Computes statutory Basic Personal Amount given taxable/net income (with linear phase-out if configured). */
export const computeBpa = (income: number, rule: BpaRule): number => {
  if (rule.min === rule.max || !Number.isFinite(rule.phaseoutStart)) return rule.max;
  if (income <= rule.phaseoutStart) return rule.max;
  if (income >= rule.phaseoutEnd) return rule.min;
  const fraction = (income - rule.phaseoutStart) / (rule.phaseoutEnd - rule.phaseoutStart);
  return rule.max - (rule.max - rule.min) * fraction;
};

/** Additional marginal tax rate caused by linear BPA clawback on the next dollar above `income`. */
export const computeBpaClawbackMarginalRate = (income: number, rule: BpaRule): number => {
  if (rule.min === rule.max || !Number.isFinite(rule.phaseoutStart)) return 0;
  if (income >= rule.phaseoutStart && income < rule.phaseoutEnd) {
    return (rule.creditRate * (rule.max - rule.min)) / (rule.phaseoutEnd - rule.phaseoutStart);
  }
  return 0;
};

/** Computes exact Form ON428 Ontario Health Premium for a given taxable income. */
export const computeOntarioHealthPremium = (taxableIncome: number): number => {
  const inc = Math.max(0, taxableIncome);
  if (inc <= 20_000) return 0;
  if (inc <= 36_000) return Math.min(300, (inc - 20_000) * 0.06);
  if (inc <= 48_000) return Math.min(450, 300 + (inc - 36_000) * 0.06);
  if (inc <= 72_000) return Math.min(600, 450 + (inc - 48_000) * 0.25);
  if (inc <= 200_000) return Math.min(750, 600 + (inc - 72_000) * 0.25);
  return Math.min(900, 750 + (inc - 200_000) * 0.25);
};

/** Solves exact taxable income at which Basic Provincial Tax equals `targetBasicTax` (used for Ontario surtax boundaries). */
export const solveIncomeForBasicProvTax = (
  provCfg: ProvinceYearConfig,
  targetBasicTax: number
): number | null => {
  if (targetBasicTax <= 0) return provCfg.bpa.max;
  const bpaCredit = provCfg.bpa.max * provCfg.bpa.creditRate;
  const targetGrossTax = targetBasicTax + bpaCredit;
  let runningTax = 0;

  for (const b of provCfg.brackets) {
    const span = Number.isFinite(b.max) ? b.max - b.min : Infinity;
    const maxTaxInTier = span * b.rate;
    if (runningTax + maxTaxInTier >= targetGrossTax) {
      return b.min + (targetGrossTax - runningTax) / b.rate;
    }
    runningTax += maxTaxInTier;
  }
  return null;
};

/** Statutory bracket rate applying to the NEXT dollar strictly above `taxableIncome`. */
const nextDollarBracketRate = (taxableIncome: number, brackets: TaxBracket[]): number => {
  const inc = Math.max(0, taxableIncome);
  for (let i = 0; i < brackets.length; i++) {
    const b = brackets[i]!;
    if (inc < b.max || i === brackets.length - 1) {
      return b.rate;
    }
  }
  return brackets[brackets.length - 1]?.rate ?? 0;
};

interface CoreTaxPoint {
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
  potentialOhp: number;
  ontarioHealthPremium: number;
  provincialTax: number;
  totalIncomeTaxExclOhp: number;
  totalTax: number;
  federalBrackets: BracketSlice[];
  provincialBrackets: BracketSlice[];
}

const computeCoreTaxAt = (
  taxableIncome: number,
  fedCfg: FederalYearConfig,
  provCfg: ProvinceYearConfig,
  options: { includeOhp: boolean; includeEmploymentAmount: boolean; grossIncomeForEmp: number }
): CoreTaxPoint => {
  const inc = Math.max(0, taxableIncome);
  const fedEval = evaluateBrackets(inc, fedCfg.brackets);
  const federalBpa = computeBpa(inc, fedCfg.bpa);
  const federalBpaCredit = federalBpa * fedCfg.bpa.creditRate;
  const empBase = options.includeEmploymentAmount
    ? Math.min(Math.max(0, options.grossIncomeForEmp), fedCfg.canadaEmploymentMax)
    : 0;
  const federalEmploymentCredit = empBase * fedCfg.bpa.creditRate;
  const federalBasicTax = Math.max(0, fedEval.grossTax - federalBpaCredit - federalEmploymentCredit);
  const quebecAbatement = federalBasicTax * provCfg.federalAbatementRate;
  const federalTax = Math.max(0, federalBasicTax - quebecAbatement);

  const provEval = evaluateBrackets(inc, provCfg.brackets);
  const provincialBpa = computeBpa(inc, provCfg.bpa);
  const provincialBpaCredit = provincialBpa * provCfg.bpa.creditRate;
  const provincialBasicTax = Math.max(0, provEval.grossTax - provincialBpaCredit);

  let provincialSurtax = 0;
  for (const tier of provCfg.surtax) {
    if (provincialBasicTax > tier.threshold) {
      provincialSurtax += (provincialBasicTax - tier.threshold) * tier.rate;
    }
  }

  const potentialOhp = provCfg.hasOntarioHealthPremium ? computeOntarioHealthPremium(inc) : 0;
  const ontarioHealthPremium = options.includeOhp ? potentialOhp : 0;
  const provincialTax = provincialBasicTax + provincialSurtax + ontarioHealthPremium;
  const totalIncomeTaxExclOhp = federalTax + provincialBasicTax + provincialSurtax;
  const totalTax = federalTax + provincialTax;

  return {
    federalGrossTax: fedEval.grossTax,
    federalBpa,
    federalBpaCredit,
    federalEmploymentCredit,
    federalBasicTax,
    quebecAbatement,
    federalTax,
    provincialGrossTax: provEval.grossTax,
    provincialBpa,
    provincialBpaCredit,
    provincialBasicTax,
    provincialSurtax,
    potentialOhp,
    ontarioHealthPremium,
    provincialTax,
    totalIncomeTaxExclOhp,
    totalTax,
    federalBrackets: fedEval.slices,
    provincialBrackets: provEval.slices
  };
};

/**
 * Computes exact statutory marginal rates on the NEXT dollar earned above `taxableIncome`.
 * Excludes Ontario Health Premium $600 cliff spikes so statutory income-tax rates match CRA/TaxTips tables.
 */
export const computeMarginalRatesAt = (
  taxableIncome: number,
  fedCfg: FederalYearConfig,
  provCfg: ProvinceYearConfig,
  includeEmploymentAmount = false
): MarginalRates => {
  const inc = Math.max(0, taxableIncome);
  const empThreshold = includeEmploymentAmount ? fedCfg.canadaEmploymentMax : 0;
  const fedZeroThreshold = fedCfg.bpa.max + empThreshold;
  const provZeroThreshold = provCfg.bpa.max;

  const fedActive = inc >= fedZeroThreshold;
  const provActive = inc >= provZeroThreshold;

  const fedRawRate = fedActive
    ? nextDollarBracketRate(inc, fedCfg.brackets) + computeBpaClawbackMarginalRate(inc, fedCfg.bpa)
    : 0;
  const federal = fedRawRate * (1 - provCfg.federalAbatementRate);

  const provEval = evaluateBrackets(inc, provCfg.brackets);
  const provBpa = computeBpa(inc, provCfg.bpa);
  const provBasicTax = Math.max(0, provEval.grossTax - provBpa * provCfg.bpa.creditRate);
  let surtaxMult = 1;
  for (const tier of provCfg.surtax) {
    if (provBasicTax >= tier.threshold) {
      surtaxMult += tier.rate;
    }
  }

  const provBaseMarginal = provActive
    ? nextDollarBracketRate(inc, provCfg.brackets) + computeBpaClawbackMarginalRate(inc, provCfg.bpa)
    : 0;
  const provincial = provBaseMarginal * surtaxMult;

  const ordinary = federal + provincial;
  const capitalGains = ordinary * fedCfg.capitalGainsInclusion;

  // Dividend marginal rates: exact T1 + Form 428 rules.
  // Non-refundable DTC offsets tax owed when tax payable > 0 (and cannot reduce tax below $0).
  // In Ontario (Form ON428), surtax multiplies provincial bracket tax before subtracting ON DTC.
  // Positive net dividend tax starts at exact BPA (>=), while negative non-refundable credit offsets require existing tax (>).
  const fedEligRaw =
    fedCfg.eligibleDivGrossUp * (fedRawRate - fedCfg.eligibleDivCredit) * (1 - provCfg.federalAbatementRate);
  const provEligRaw = fedCfg.eligibleDivGrossUp * (provincial - provCfg.eligibleDivCredit);
  const fedEligDiv = (fedEligRaw >= 0 ? inc >= fedZeroThreshold : inc > fedZeroThreshold) ? fedEligRaw : 0;
  const provEligDiv = (provEligRaw >= 0 ? inc >= provZeroThreshold : inc > provZeroThreshold) ? provEligRaw : 0;
  const eligibleDividends = fedEligDiv + provEligDiv;

  const fedNonEligRaw =
    fedCfg.nonEligibleDivGrossUp * (fedRawRate - fedCfg.nonEligibleDivCredit) * (1 - provCfg.federalAbatementRate);
  const provNonEligRaw = fedCfg.nonEligibleDivGrossUp * (provincial - provCfg.nonEligibleDivCredit);
  const fedNonEligDiv = (fedNonEligRaw >= 0 ? inc >= fedZeroThreshold : inc > fedZeroThreshold) ? fedNonEligRaw : 0;
  const provNonEligDiv = (provNonEligRaw >= 0 ? inc >= provZeroThreshold : inc > provZeroThreshold) ? provNonEligRaw : 0;
  const nonEligibleDividends = fedNonEligDiv + provNonEligDiv;

  return {
    ordinary,
    federal,
    provincial,
    capitalGains,
    eligibleDividends,
    nonEligibleDividends
  };
};

/** Collects all ordered breakpoints where the combined Federal + Provincial marginal rate changes. */
export const collectCombinedBreakpoints = (
  fedCfg: FederalYearConfig,
  provCfg: ProvinceYearConfig,
  includeEmploymentAmount = false
): number[] => {
  const pts = new Set<number>([0]);
  const fedZero = fedCfg.bpa.max + (includeEmploymentAmount ? fedCfg.canadaEmploymentMax : 0);
  pts.add(fedZero);
  pts.add(provCfg.bpa.max);

  for (const b of fedCfg.brackets) {
    if (Number.isFinite(b.max)) pts.add(b.max);
  }
  if (Number.isFinite(fedCfg.bpa.phaseoutStart)) pts.add(fedCfg.bpa.phaseoutStart);
  if (Number.isFinite(fedCfg.bpa.phaseoutEnd)) pts.add(fedCfg.bpa.phaseoutEnd);

  for (const b of provCfg.brackets) {
    if (Number.isFinite(b.max)) pts.add(b.max);
  }
  if (Number.isFinite(provCfg.bpa.phaseoutStart)) pts.add(provCfg.bpa.phaseoutStart);
  if (Number.isFinite(provCfg.bpa.phaseoutEnd)) pts.add(provCfg.bpa.phaseoutEnd);

  for (const tier of provCfg.surtax) {
    const solved = solveIncomeForBasicProvTax(provCfg, tier.threshold);
    if (solved !== null && Number.isFinite(solved) && solved > 0) {
      pts.add(solved);
    }
  }

  const sorted = Array.from(pts).sort((a, b) => a - b);
  // Merge near-identical breakpoints within $0.01 (preserving exact fractional surtax boundaries)
  const deduped: number[] = [];
  for (const p of sorted) {
    if (deduped.length === 0 || p - deduped[deduped.length - 1]! >= 0.01) {
      deduped.push(p);
    }
  }
  return deduped;
};

export type IncrementalIncomeType = 'ordinary' | 'capitalGains' | 'eligible' | 'nonEligible';

export interface IncrementalIncomeTaxResult {
  cashAmount: number;
  taxableDelta: number;
  federalTaxDelta: number;
  provincialTaxDelta: number;
  incrementalTax: number;
  keepAmount: number;
  effectiveRate: number;
}

/**
 * Computes exact incremental income tax on an additional `deltaCash` of a specific income type
 * stacked on top of `baseTaxableIncome`, accounting for bracket crossings, BPA phase-outs,
 * Ontario surtax (before ON DTC per Form ON428), Quebec 16.5% federal abatement, and separate
 * federal & provincial non-refundable dividend tax credit floors (>= $0 each).
 * Excludes Ontario Health Premium cliffs to match statutory income-tax comparisons.
 */
export const computeIncrementalIncomeTypeTax = (
  province: ProvinceCode,
  year: TaxYear,
  baseTaxableIncome: number,
  deltaCash: number,
  type: IncrementalIncomeType,
  options?: { includeEmploymentAmount?: boolean; grossIncomeForEmp?: number; includeOhp?: boolean }
): IncrementalIncomeTaxResult => {
  const safeCash = Math.max(0, Number.isFinite(deltaCash) ? deltaCash : 0);
  const safeBase = Math.max(0, Number.isFinite(baseTaxableIncome) ? baseTaxableIncome : 0);
  if (safeCash <= 0) {
    return {
      cashAmount: 0,
      taxableDelta: 0,
      federalTaxDelta: 0,
      provincialTaxDelta: 0,
      incrementalTax: 0,
      keepAmount: 0,
      effectiveRate: 0
    };
  }

  const fedCfg = TAX_FEDERAL_CONFIG[year];
  const provCfg = TAX_PROVINCE_CONFIG[year][province];
  const baseGrossForEmp = Math.max(safeBase, options?.grossIncomeForEmp ?? safeBase);
  const includeOhp = Boolean(options?.includeOhp && provCfg.hasOntarioHealthPremium);
  const baseCoreOpts = {
    includeOhp: false,
    includeEmploymentAmount: Boolean(options?.includeEmploymentAmount),
    grossIncomeForEmp: baseGrossForEmp
  };
  // Additional ordinary employment income can earn the federal Canada Employment Amount;
  // capital gains and dividend income do not qualify for the employment credit.
  const newCoreOpts = {
    includeOhp: false,
    includeEmploymentAmount: Boolean(options?.includeEmploymentAmount),
    grossIncomeForEmp: type === 'ordinary' ? baseGrossForEmp + safeCash : baseGrossForEmp
  };

  let taxableDelta = safeCash;
  let fedDtc = 0;
  let provDtc = 0;

  if (type === 'capitalGains') {
    taxableDelta = safeCash * fedCfg.capitalGainsInclusion;
  } else if (type === 'eligible') {
    taxableDelta = safeCash * fedCfg.eligibleDivGrossUp;
    fedDtc = taxableDelta * fedCfg.eligibleDivCredit;
    provDtc = taxableDelta * provCfg.eligibleDivCredit;
  } else if (type === 'nonEligible') {
    taxableDelta = safeCash * fedCfg.nonEligibleDivGrossUp;
    fedDtc = taxableDelta * fedCfg.nonEligibleDivCredit;
    provDtc = taxableDelta * provCfg.nonEligibleDivCredit;
  }

  const baseCore = computeCoreTaxAt(safeBase, fedCfg, provCfg, baseCoreOpts);
  const newCore = computeCoreTaxAt(safeBase + taxableDelta, fedCfg, provCfg, newCoreOpts);

  // Separate non-refundable floors per CRA T1 (Line 42900 -> QC abatement) and Form ON428 (surtax -> ON DTC)
  const newFedBasicAfterDtc = Math.max(0, newCore.federalBasicTax - fedDtc);
  const newFedTax = newFedBasicAfterDtc * (1 - provCfg.federalAbatementRate);
  const federalTaxDelta = newFedTax - baseCore.federalTax;

  const baseProvExclOhp = baseCore.provincialBasicTax + baseCore.provincialSurtax;
  const newProvExclOhp = Math.max(0, newCore.provincialBasicTax + newCore.provincialSurtax - provDtc);
  const ohpDelta = includeOhp
    ? computeOntarioHealthPremium(safeBase + taxableDelta) - computeOntarioHealthPremium(safeBase)
    : 0;
  const provincialTaxDelta = newProvExclOhp - baseProvExclOhp + ohpDelta;

  const incrementalTax = federalTaxDelta + provincialTaxDelta;
  const keepAmount = safeCash - incrementalTax;
  const effectiveRate = incrementalTax / safeCash;

  return {
    cashAmount: safeCash,
    taxableDelta,
    federalTaxDelta,
    provincialTaxDelta,
    incrementalTax,
    keepAmount,
    effectiveRate
  };
};

/** Builds Tax Freedom Day (1..365) and short calendar label ("Mar 6") for a tax year. */
export const computeTaxFreedomDay = (
  averageRate: number,
  year: TaxYear
): { dayOfYear: number; label: string } => {
  const safeRate = taxClamp(averageRate, 0, 1);
  if (safeRate <= 0.0001) {
    return { dayOfYear: 1, label: 'Jan 1' };
  }
  const daysInYear = 365; // Neither 2026 nor 2027 is a leap year
  // First calendar day working for yourself after floor(rate * 365) days spent working for taxes
  const dayOfYear = taxClamp(Math.floor(safeRate * daysInYear) + 1, 1, daysInYear);
  const date = new Date(Date.UTC(year, 0, dayOfYear));
  const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  return {
    dayOfYear,
    label: `${months[date.getUTCMonth()]} ${date.getUTCDate()}`
  };
};

/** Evaluates complete tax result for a single Canadian province/territory, tax year, and income. */
export const calculateProvinceTax = (
  province: ProvinceCode,
  year: TaxYear,
  grossIncome: number,
  options?: {
    rrspContribution?: number;
    includeOhp?: boolean;
    includeEmploymentAmount?: boolean;
  }
): ProvinceTaxResult => {
  const fedCfg = TAX_FEDERAL_CONFIG[year];
  const provCfg = TAX_PROVINCE_CONFIG[year][province];
  const safeGross = taxClamp(grossIncome, 0, TAX_MAX_INCOME);
  const maxRrsp = Math.min(safeGross, fedCfg.rrspDollarLimit);
  const rrspDeduction = taxClamp(options?.rrspContribution ?? 0, 0, Math.max(0, maxRrsp));
  const taxableIncome = Math.max(0, safeGross - rrspDeduction);
  const includeOhp = Boolean(options?.includeOhp);
  const includeEmploymentAmount = Boolean(options?.includeEmploymentAmount);

  const core = computeCoreTaxAt(taxableIncome, fedCfg, provCfg, {
    includeOhp,
    includeEmploymentAmount,
    grossIncomeForEmp: safeGross
  });

  const marginal = computeMarginalRatesAt(taxableIncome, fedCfg, provCfg, includeEmploymentAmount);
  const afterTaxIncome = Math.max(0, safeGross - core.totalTax);
  // Note: when RRSP is deducted, averageRate vs taxableIncome reflects tax on taxable income,
  // while vs grossIncome reflects share of gross income taken by tax. When rrsp===0 they are identical.
  const rateDenom = safeGross > 0 ? safeGross : 1;
  const averageRate = safeGross > 0 ? core.totalTax / rateDenom : 0;
  const keepRate = safeGross > 0 ? afterTaxIncome / rateDenom : 0;

  // Build exact combined bracket slices up to taxableIncome
  const breakpoints = collectCombinedBreakpoints(fedCfg, provCfg, includeEmploymentAmount);
  const combinedSlices: CombinedSlice[] = [];

  if (taxableIncome > 0) {
    const activePts = breakpoints.filter((p) => p < taxableIncome);
    activePts.push(taxableIncome);
    let prevTax = 0;

    for (let i = 0; i < activePts.length - 1; i++) {
      const lo = activePts[i]!;
      const hi = activePts[i + 1]!;
      const span = hi - lo;
      if (span < 0.01) continue;

      const mid = (lo + hi) / 2;
      const sliceMarg = computeMarginalRatesAt(mid, fedCfg, provCfg, includeEmploymentAmount);
      const endCore = computeCoreTaxAt(hi, fedCfg, provCfg, {
        includeOhp: false,
        includeEmploymentAmount,
        grossIncomeForEmp: safeGross
      });
      const taxInSlice = Math.max(0, endCore.totalIncomeTaxExclOhp - prevTax);
      prevTax = endCore.totalIncomeTaxExclOhp;
      const keptInSlice = Math.max(0, span - taxInSlice);

      // Merge adjacent slices with virtually identical combined rate (e.g. <0.02% diff) or internal degenerate <$2 slivers (e.g. NU $181,439–$181,440).
      // Preserve the final active slice even when span < $2 so breakpoint + $1 stays faithful to the user's top marginal bracket.
      const prevSlice = combinedSlices[combinedSlices.length - 1];
      const isInternalSliver = i < activePts.length - 2 && span < 2;
      if (prevSlice && (Math.abs(prevSlice.combinedRate - sliceMarg.ordinary) < 0.0002 || isInternalSliver)) {
        prevSlice.max = hi;
        prevSlice.incomeInSlice += span;
        prevSlice.taxInSlice += taxInSlice;
        prevSlice.keptInSlice += keptInSlice;
      } else {
        combinedSlices.push({
          min: lo,
          max: hi,
          incomeInSlice: span,
          combinedRate: sliceMarg.ordinary,
          federalRate: sliceMarg.federal,
          provincialRate: sliceMarg.provincial,
          taxInSlice,
          keptInSlice,
          isCurrent: false
        });
      }
    }
    if (combinedSlices.length > 0) {
      combinedSlices[combinedSlices.length - 1]!.isCurrent = true;
    }
  }

  // Find next combined marginal rate threshold strictly above taxableIncome
  let nextBracketThreshold: number | null = null;
  let nextBracketRate: number | null = null;
  for (let i = 0; i < breakpoints.length; i++) {
    const pt = breakpoints[i]!;
    if (pt > taxableIncome + 1e-6) {
      const nextPt = breakpoints[i + 1];
      // Skip degenerate <$2 slivers (e.g. NU $181,439–$181,440 / 2027 $186,156–$186,157)
      // so the next-bracket readout matches the merged combinedSlices table.
      if (nextPt !== undefined && nextPt - pt < 2) continue;
      const sampleIncome = nextPt !== undefined ? pt + Math.min(0.5, (nextPt - pt) / 2) : pt + 0.01;
      const rateAbove = computeMarginalRatesAt(sampleIncome, fedCfg, provCfg, includeEmploymentAmount).ordinary;
      if (Math.abs(rateAbove - marginal.ordinary) >= 0.0002) {
        nextBracketThreshold = pt;
        nextBracketRate = rateAbove;
        break;
      }
    }
  }
  const roomToNextBracket =
    nextBracketThreshold !== null ? Math.max(0, nextBracketThreshold - taxableIncome) : null;

  const freedom = computeTaxFreedomDay(averageRate, year);

  return {
    province,
    provinceName: provCfg.name,
    shortName: provCfg.shortName,
    year,
    grossIncome: safeGross,
    rrspDeduction,
    taxableIncome,

    federalGrossTax: core.federalGrossTax,
    federalBpa: core.federalBpa,
    federalBpaCredit: core.federalBpaCredit,
    federalEmploymentCredit: core.federalEmploymentCredit,
    federalBasicTax: core.federalBasicTax,
    quebecAbatement: core.quebecAbatement,
    federalTax: core.federalTax,

    provincialGrossTax: core.provincialGrossTax,
    provincialBpa: core.provincialBpa,
    provincialBpaCredit: core.provincialBpaCredit,
    provincialBasicTax: core.provincialBasicTax,
    provincialSurtax: core.provincialSurtax,
    ontarioHealthPremium: core.ontarioHealthPremium,
    potentialOhp: core.potentialOhp,
    provincialTax: core.provincialTax,

    totalTax: core.totalTax,
    afterTaxIncome,
    averageRate,
    keepRate,
    marginal,

    federalBrackets: core.federalBrackets,
    provincialBrackets: core.provincialBrackets,
    combinedSlices,

    nextBracketThreshold,
    nextBracketRate,
    roomToNextBracket,

    taxFreedomDayOfYear: freedom.dayOfYear,
    taxFreedomDateLabel: freedom.label
  };
};

/** Generates a smooth sampled income series from $0 to `maxIncome` for charting. */
export const buildIncomeCurveSeries = (
  province: ProvinceCode,
  year: TaxYear,
  maxIncome: number,
  steps = 50,
  options?: { rrspContribution?: number; includeOhp?: boolean; includeEmploymentAmount?: boolean }
): IncomeCurvePoint[] => {
  const safeMax = Math.max(10_000, Math.min(TAX_MAX_INCOME, maxIncome));
  const safeSteps = Math.max(10, Math.round(steps));
  const points: IncomeCurvePoint[] = [];

  for (let i = 0; i <= safeSteps; i++) {
    const inc = Math.round((safeMax * i) / safeSteps);
    const r = calculateProvinceTax(province, year, inc, {
      rrspContribution: options?.rrspContribution ?? 0,
      includeOhp: options?.includeOhp,
      includeEmploymentAmount: options?.includeEmploymentAmount
    });
    points.push({
      income: inc,
      totalTax: r.totalTax,
      federalTax: r.federalTax,
      provincialTax: r.provincialTax,
      afterTax: r.afterTaxIncome,
      averageRate: r.averageRate,
      marginalRate: r.marginal.ordinary,
      keepPct: r.keepRate,
      taxPct: r.averageRate
    });
  }
  return points;
};

/** Builds contextual, actionable tax insights for the user's current scenario. */
const buildTaxNotes = (
  inputs: TaxInputs,
  selected: ProvinceTaxResult,
  alternateYear: ProvinceTaxResult
): TaxNote[] => {
  const notes: TaxNote[] = [];
  const fmtMoney = (n: number, cents = false) =>
    cents
      ? `$${n.toLocaleString('en-CA', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
      : `$${Math.round(n).toLocaleString('en-CA')}`;
  const fmtPct = (r: number) => {
    const pct = r * 100;
    const clean = Math.abs(pct) < 0.005 ? 0 : pct;
    const sign = clean < 0 ? '−' : '';
    const rounded = Math.round((Math.abs(clean) + 1e-9) * 100) / 100;
    return `${sign}${rounded.toFixed(2)}%`;
  };

  const fedCfg = TAX_FEDERAL_CONFIG[inputs.year];
  const effectiveOhp = inputs.province === 'ON' && inputs.includeOhp;

  // 1. Next bracket headroom
  if (selected.taxableIncome > 0 && selected.nextBracketThreshold !== null && selected.nextBracketRate !== null) {
    const dir = selected.nextBracketRate > selected.marginal.ordinary ? 'steps up' : 'adjusts';
    const thresholdScope = selected.rrspDeduction > 0 ? ' taxable income' : '';
    const room = selected.roomToNextBracket ?? 0;
    const showCents = room > 0 && room < 1;
    notes.push({
      tone: 'info',
      text: `Next bracket headroom: ${fmtMoney(room, showCents)} remaining before ${fmtMoney(selected.nextBracketThreshold, showCents)}${thresholdScope}, where your combined marginal rate ${dir} from ${fmtPct(selected.marginal.ordinary)} to ${fmtPct(selected.nextBracketRate)}.`
    });
  } else if (selected.taxableIncome > 0) {
    const remainingRrspCap = Math.max(0, Math.min(selected.grossIncome, fedCfg.rrspDollarLimit) - selected.rrspDeduction);
    if (remainingRrspCap >= 1) {
      const sampleDed = Math.min(1_000, remainingRrspCap);
      const withExtraRrsp = calculateProvinceTax(inputs.province, inputs.year, inputs.income, {
        rrspContribution: selected.rrspDeduction + sampleDed,
        includeOhp: effectiveOhp,
        includeEmploymentAmount: inputs.includeEmploymentAmount
      });
      const exactSaving = Math.max(0, selected.totalTax - withExtraRrsp.totalTax);
      const dedPhrase =
        sampleDed >= 999.5
          ? `Your next $1,000 RRSP deduction saves ${fmtMoney(exactSaving)}`
          : `Your remaining ${fmtMoney(sampleDed)} of ${inputs.year} RRSP room saves ${fmtMoney(exactSaving)}`;
      notes.push({
        tone: 'warn',
        text: `You are in ${selected.provinceName}'s top combined marginal bracket (${fmtPct(selected.marginal.ordinary)}). ${dedPhrase} in immediate income tax.`
      });
    } else {
      notes.push({
        tone: 'warn',
        text: `You are in ${selected.provinceName}'s top combined marginal bracket (${fmtPct(selected.marginal.ordinary)}). Your ${inputs.year} RRSP deduction is at the ${fmtMoney(fedCfg.rrspDollarLimit)} annual limit.`
      });
    }
  }
  if (inputs.rrspContribution > selected.grossIncome + 0.5 && selected.grossIncome > 0) {
    notes.push({
      tone: 'info',
      text: `RRSP deduction applied is capped at your ${fmtMoney(selected.grossIncome)} earned income (excess undeducted contributions carry forward on Schedule 7, subject to available CRA room).`
    });
  } else if (
    selected.grossIncome > 0 &&
    selected.rrspDeduction > Math.round(selected.grossIncome * 0.18) + 1
  ) {
    notes.push({
      tone: 'info',
      text: `Your ${fmtMoney(selected.rrspDeduction)} RRSP deduction exceeds 18% of current earned income (${fmtMoney(Math.round(selected.grossIncome * 0.18))}) — deducting above 18% requires unused prior-year RRSP carry-forward room on your CRA Notice of Assessment.`
    });
  }

  // 2. 2026 vs 2027 tax year comparison nudge
  const yearDiff = selected.totalTax - alternateYear.totalTax;
  if (selected.taxableIncome > 0 && Math.abs(yearDiff) >= 10) {
    const altYr = alternateYear.year;
    const rrspCapDelta = selected.rrspDeduction - alternateYear.rrspDeduction;
    const rrspCapNote =
      rrspCapDelta > 0.5
        ? ` (includes ${fmtMoney(rrspCapDelta)} higher ${selected.year} RRSP annual limit: ${fmtMoney(selected.rrspDeduction)} vs. ${fmtMoney(alternateYear.rrspDeduction)} in ${altYr})`
        : '';
    if (yearDiff > 0) {
      notes.push({
        tone: 'good',
        text: `${altYr} tax year saves ${fmtMoney(yearDiff)} in ${selected.provinceName} at this income due to inflation bracket & credit indexation.`,
        action: {
          label: `Switch to ${altYr}`,
          patch: { year: altYr },
          toast: `Switched to ${altYr} taxation year`
        }
      });
    } else {
      notes.push({
        tone: 'info',
        text: `Comparing tax years: ${selected.year} saves ${fmtMoney(Math.abs(yearDiff))} vs. ${altYr} at this income in ${selected.provinceName}${rrspCapNote}.`,
        action: {
          label: `Compare ${altYr}`,
          patch: { year: altYr },
          toast: `Switched to ${altYr} taxation year`
        }
      });
    }
  }

  // 3. Ontario Surtax & Ontario Health Premium contextual guidance
  if (inputs.province === 'ON') {
    if (selected.provincialSurtax >= 1) {
      const onSurtaxCfg = TAX_PROVINCE_CONFIG[inputs.year].ON.surtax;
      const tier2Threshold = onSurtaxCfg[1]?.threshold ?? Infinity;
      const surtaxTierDesc =
        selected.provincialBasicTax > tier2Threshold
          ? '20% + 36% tiers / 56% combined on basic Ontario tax'
          : '20% Tier 1 on basic Ontario tax';
      notes.push({
        tone: 'warn',
        text: `Ontario Surtax active: adds ${fmtMoney(selected.provincialSurtax)} (${surtaxTierDesc}), raising your effective provincial marginal rate to ${fmtPct(selected.marginal.provincial)}.`
      });
    }
    if (!inputs.includeOhp && selected.potentialOhp > 0) {
      notes.push({
        tone: 'info',
        text: `Ontario Health Premium (Form ON428): adds ${fmtMoney(selected.potentialOhp)} at ${fmtMoney(selected.taxableIncome)} taxable income. Excluded by default to match standard income-tax tables.`,
        action: {
          label: `Include OHP (+${fmtMoney(selected.potentialOhp)})`,
          patch: { includeOhp: true },
          toast: `Included Ontario Health Premium (+${fmtMoney(selected.potentialOhp)})`
        }
      });
    } else if (inputs.includeOhp) {
      const ohpRamps: ReadonlyArray<[number, number, number, number]> = [
        [20_000, 25_000, 0.06, 300],
        [36_000, 38_500, 0.06, 450],
        [48_000, 48_600, 0.25, 600],
        [72_000, 72_600, 0.25, 750],
        [200_000, 200_600, 0.25, 900]
      ];
      const ramp = ohpRamps.find(([lo, hi]) => selected.taxableIncome >= lo && selected.taxableIncome < hi);
      if (ramp) {
        notes.push({
          tone: 'info',
          text: `Ontario Health Premium ramp zone (${fmtMoney(ramp[0])}–${fmtMoney(ramp[1])}): OHP phases in at ${Math.round(ramp[2] * 100)}% up to ${fmtMoney(ramp[3])}, temporarily adding ${Math.round(ramp[2] * 100)}% above your statutory marginal income-tax rate.`
        });
      }
    }
  }

  // 4. Quebec 16.5% federal abatement
  if (inputs.province === 'QC' && selected.quebecAbatement >= 1) {
    notes.push({
      tone: 'good',
      text: `Quebec 16.5% Federal Tax Abatement applied automatically — reducing your federal tax by ${fmtMoney(selected.quebecAbatement)} to reflect Quebec's separate tax administration.`
    });
  }

  // 5. Federal / Yukon / Manitoba BPA clawback band note
  const fedBpaRule = TAX_FEDERAL_CONFIG[inputs.year].bpa;
  const provCfg = TAX_PROVINCE_CONFIG[inputs.year][inputs.province];
  if (selected.taxableIncome >= fedBpaRule.phaseoutStart && selected.taxableIncome < fedBpaRule.phaseoutEnd) {
    const fedClawback = computeBpaClawbackMarginalRate(selected.taxableIncome, fedBpaRule) * (1 - provCfg.federalAbatementRate);
    notes.push({
      tone: 'info',
      text: `Federal enhanced BPA phase-out zone (${fmtMoney(fedBpaRule.phaseoutStart)}–${fmtMoney(fedBpaRule.phaseoutEnd)}): gradual BPA clawback adds ~${fmtPct(fedClawback)} to your effective federal marginal rate (${fmtPct(selected.marginal.federal)}).`
    });
  }
  if (inputs.province === 'YT' && selected.taxableIncome >= provCfg.bpa.phaseoutStart && selected.taxableIncome < provCfg.bpa.phaseoutEnd) {
    const ytClawback = computeBpaClawbackMarginalRate(selected.taxableIncome, provCfg.bpa);
    notes.push({
      tone: 'info',
      text: `Yukon enhanced BPA phase-out zone (${fmtMoney(provCfg.bpa.phaseoutStart)}–${fmtMoney(provCfg.bpa.phaseoutEnd)}): reducing the territorial BPA adds ~${fmtPct(ytClawback)} to Yukon's effective marginal rate (${fmtPct(selected.marginal.provincial)}).`
    });
  }
  if (inputs.province === 'MB' && selected.taxableIncome >= 200_000 && selected.taxableIncome < 400_000) {
    notes.push({
      tone: 'info',
      text: `Manitoba BPA phase-out zone ($200,000–$400,000): reducing the $15,780 provincial BPA adds ~0.85% to Manitoba's effective marginal rate (18.25%).`
    });
  }

  return notes;
};

/** Master reactive calculation entry point for True Marginal Tax. */
export const analyzeTax = (rawInputs: Partial<TaxInputs>): TaxAnalysis => {
  const inputs = taxSanitizeInputs(rawInputs);
  const altYear: TaxYear = inputs.year === 2026 ? 2027 : 2026;
  // Ontario Health Premium toggle is Ontario-scoped (hidden & omitted from URLs when viewing other provinces)
  const effectiveOhp = inputs.province === 'ON' && inputs.includeOhp;

  const selected = calculateProvinceTax(inputs.province, inputs.year, inputs.income, {
    rrspContribution: inputs.rrspContribution,
    includeOhp: effectiveOhp,
    includeEmploymentAmount: inputs.includeEmploymentAmount
  });

  const withoutRrsp =
    inputs.rrspContribution > 0
      ? calculateProvinceTax(inputs.province, inputs.year, inputs.income, {
          rrspContribution: 0,
          includeOhp: effectiveOhp,
          includeEmploymentAmount: inputs.includeEmploymentAmount
        })
      : selected;

  const rrspTaxSavings = Math.max(0, withoutRrsp.totalTax - selected.totalTax);
  const rrspEffectiveRefundRate =
    selected.rrspDeduction > 0 ? rrspTaxSavings / selected.rrspDeduction : 0;

  const alternateYear = calculateProvinceTax(inputs.province, altYear, inputs.income, {
    rrspContribution: inputs.rrspContribution,
    includeOhp: effectiveOhp,
    includeEmploymentAmount: inputs.includeEmploymentAmount
  });

  const allProvinces = TAX_PROVINCE_ORDER.map((code) =>
    code === inputs.province
      ? selected
      : calculateProvinceTax(code, inputs.year, inputs.income, {
          rrspContribution: inputs.rrspContribution,
          includeOhp: code === 'ON' && effectiveOhp,
          includeEmploymentAmount: inputs.includeEmploymentAmount
        })
  );

  // Mini General Overview series: dynamically scaled around the user's earned income
  const overviewMaxIncome = computeOverviewMaxIncome(inputs.income);
  const overviewSeries = buildIncomeCurveSeries(
    inputs.province,
    inputs.year,
    overviewMaxIncome,
    50,
    {
      rrspContribution: inputs.rrspContribution,
      includeOhp: effectiveOhp,
      includeEmploymentAmount: inputs.includeEmploymentAmount
    }
  );

  const notes = buildTaxNotes(inputs, selected, alternateYear);

  return {
    inputs,
    selected,
    withoutRrsp,
    rrspTaxSavings,
    rrspEffectiveRefundRate,
    alternateYear,
    allProvinces,
    overviewMaxIncome,
    overviewSeries,
    notes
  };
};

// ---------- Share URL Serialization ----------

export const taxSerializeUrlInputs = (inputs: TaxInputs): string => {
  const params = new URLSearchParams();
  params.set('prov', inputs.province);
  params.set('year', String(inputs.year));
  params.set('income', String(Math.round(inputs.income)));
  if (inputs.rrspContribution > 0) params.set('rrsp', String(Math.round(inputs.rrspContribution)));
  if (inputs.province === 'ON' && inputs.includeOhp) params.set('ohp', '1');
  if (inputs.includeEmploymentAmount) params.set('emp', '1');
  if (inputs.payMode !== 'annual') params.set('pay', inputs.payMode);
  return `?${params.toString()}`;
};

export const taxParseUrlInputs = (search: string): Partial<TaxInputs> | null => {
  const params = new URLSearchParams(search);
  const prov = params.get('prov') || params.get('province');
  const year = params.get('year');
  const income = params.get('income');
  const rrsp = params.get('rrsp');
  const ohp = params.get('ohp');
  const emp = params.get('emp');
  const pay = params.get('pay');

  if (!prov && !year && !income && !rrsp && !ohp && !emp && !pay) return null;

  const out: Partial<TaxInputs> = {};
  if (prov && VALID_PROVINCES.has(prov.toUpperCase())) {
    out.province = prov.toUpperCase() as ProvinceCode;
  }
  if (year === '2026' || year === '2027') {
    out.year = Number(year) as TaxYear;
  }
  if (income !== null && income.trim() !== '' && Number.isFinite(Number(income))) {
    out.income = Number(income);
  }
  if (rrsp !== null && rrsp.trim() !== '' && Number.isFinite(Number(rrsp))) {
    out.rrspContribution = Number(rrsp);
  }
  if (ohp === '1' || ohp === 'true') out.includeOhp = true;
  if (emp === '1' || emp === 'true') out.includeEmploymentAmount = true;
  if (pay && VALID_PAY_MODES.has(pay)) out.payMode = pay as PayDisplayMode;

  return Object.keys(out).length > 0 ? out : null;
};
