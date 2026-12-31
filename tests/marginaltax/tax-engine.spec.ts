import { describe, expect, it } from 'vitest';
import {
  TAX_FEDERAL_CONFIG,
  TAX_PROVINCE_CONFIG,
  TAX_PROVINCE_ORDER
} from '../../MarginalTax/src/core/tax-data.js';
import {
  analyzeTax,
  calculateProvinceTax,
  computeBpa,
  computeIncrementalIncomeTypeTax,
  computeOntarioHealthPremium,
  computeOverviewMaxIncome,
  computeTaxFreedomDay,
  taxParsePinnedJson,
  taxParseUrlInputs,
  taxSanitizeInputs,
  taxSerializeUrlInputs
} from '../../MarginalTax/src/core/tax-engine.js';
import {
  taxBuildComparisonCsv,
  taxBuildCsvFilename,
  taxBuildExecutiveSummary,
  taxCsvCell,
  taxFormatCompactMoney,
  taxFormatLiveCurrencyInput,
  taxFormatMoney,
  taxFormatPercent,
  taxParseCurrencyInput
} from '../../MarginalTax/src/core/format.js';
import { computeHeroScopeCue, computeNext1kTaxImpact, computeNextDollarCents } from '../../MarginalTax/src/main.js';
import { TaxChartsManager, buildRateCurveApplyAction, buildTaxBracketsCaption } from '../../MarginalTax/src/charts/tax-charts.js';
import type { ProvinceCode } from '../../MarginalTax/src/core/types.js';

describe('Canadian Marginal Tax Engine (2026 & 2027 Accuracy Verification)', () => {
  it('matches 2026 $75,000 taxable income benchmarks across all 13 provinces & territories within $1 and 0.01%', () => {
    // Verified against 2026 CRA + provincial statutory schedules & example reference table at $75,000
    const expected2026At75k: Record<
      ProvinceCode,
      { tax: number; marginalPct: number; capGainsPct: number; nonEligDivPct: number }
    > = {
      BC: { tax: 13_245, marginalPct: 28.2, capGainsPct: 14.1, nonEligDivPct: 19.79 },
      AB: { tax: 13_722, marginalPct: 30.5, capGainsPct: 15.25, nonEligDivPct: 22.18 },
      SK: { tax: 15_412, marginalPct: 33.0, capGainsPct: 16.5, nonEligDivPct: 24.67 },
      MB: { tax: 16_209, marginalPct: 33.25, capGainsPct: 16.63, nonEligDivPct: 26.95 },
      ON: { tax: 13_265, marginalPct: 29.65, capGainsPct: 14.83, nonEligDivPct: 20.28 },
      QC: { tax: 16_618, marginalPct: 36.12, capGainsPct: 18.06, nonEligDivPct: 28.93 },
      NB: { tax: 16_076, marginalPct: 34.5, capGainsPct: 17.25, nonEligDivPct: 26.13 },
      NS: { tax: 17_746, marginalPct: 37.17, capGainsPct: 18.58, nonEligDivPct: 30.64 },
      PE: { tax: 16_886, marginalPct: 37.1, capGainsPct: 18.55, nonEligDivPct: 30.79 },
      NL: { tax: 16_412, marginalPct: 35.0, capGainsPct: 17.5, nonEligDivPct: 26.19 },
      NT: { tax: 13_213, marginalPct: 29.1, capGainsPct: 14.55, nonEligDivPct: 16.18 },
      YT: { tax: 13_443, marginalPct: 29.5, capGainsPct: 14.75, nonEligDivPct: 22.77 },
      NU: { tax: 12_057, marginalPct: 27.5, capGainsPct: 13.75, nonEligDivPct: 18.24 }
    };

    for (const code of TAX_PROVINCE_ORDER) {
      const res = calculateProvinceTax(code, 2026, 75_000);
      const exp = expected2026At75k[code];
      expect(Math.abs(Math.round(res.totalTax) - exp.tax), `${code} 2026 tax at $75k`).toBeLessThanOrEqual(1);
      expect(res.afterTaxIncome + res.totalTax).toBeCloseTo(75_000, 6);
      expect(res.marginal.ordinary * 100, `${code} 2026 marginal`).toBeCloseTo(exp.marginalPct, 2);
      expect(Math.abs(res.marginal.capitalGains * 100 - exp.capGainsPct), `${code} 2026 cap gains`).toBeLessThanOrEqual(0.01);
      expect(res.marginal.nonEligibleDividends * 100, `${code} 2026 non-elig div`).toBeCloseTo(exp.nonEligDivPct, 1);
    }
  });

  it('matches published 2026 top combined marginal tax rates across Canada (ordinary, capital gains, eligible & non-eligible dividends)', () => {
    // Evaluate well above top bracket ($1,500,000 covers NL's $1.14M+ top bracket too)
    const expectedTop2026: Record<
      ProvinceCode,
      { ord: number; cg: number; elig: number; nonElig: number }
    > = {
      BC: { ord: 53.5, cg: 26.75, elig: 36.54, nonElig: 48.89 },
      AB: { ord: 48.0, cg: 24.0, elig: 34.31, nonElig: 42.31 },
      SK: { ord: 47.5, cg: 23.75, elig: 29.64, nonElig: 41.34 },
      MB: { ord: 50.4, cg: 25.2, elig: 37.78, nonElig: 46.67 },
      ON: { ord: 53.53, cg: 26.76, elig: 39.34, nonElig: 47.74 },
      QC: { ord: 53.31, cg: 26.65, elig: 40.11, nonElig: 48.7 },
      NB: { ord: 52.5, cg: 26.25, elig: 32.4, nonElig: 46.83 },
      NS: { ord: 54.0, cg: 27.0, elig: 41.58, nonElig: 50.0 },
      PE: { ord: 53.0, cg: 26.5, elig: 37.92, nonElig: 49.07 },
      NL: { ord: 54.8, cg: 27.4, elig: 46.2, nonElig: 48.96 },
      NT: { ord: 47.05, cg: 23.53, elig: 28.33, nonElig: 36.82 },
      YT: { ord: 48.0, cg: 24.0, elig: 28.92, nonElig: 44.04 },
      NU: { ord: 44.5, cg: 22.25, elig: 33.08, nonElig: 37.79 }
    };

    for (const code of TAX_PROVINCE_ORDER) {
      const res = calculateProvinceTax(code, 2026, 1_500_000);
      const exp = expectedTop2026[code];
      expect(res.marginal.ordinary * 100, `${code} top ordinary`).toBeCloseTo(exp.ord, 1);
      expect(res.marginal.capitalGains * 100, `${code} top cap gains`).toBeCloseTo(exp.cg, 1);
      expect(res.marginal.eligibleDividends * 100, `${code} top eligible div`).toBeCloseTo(exp.elig, 1);
      expect(res.marginal.nonEligibleDividends * 100, `${code} top non-eligible div`).toBeCloseTo(exp.nonElig, 1);
    }
  });

  it('accurately models 2027 indexation and legislated dividend credit updates (ON Bill 97 & QC)', () => {
    // 2027 federal & provincial indexation lowers tax at the same nominal income
    for (const code of TAX_PROVINCE_ORDER) {
      const r2026 = calculateProvinceTax(code, 2026, 120_000);
      const r2027 = calculateProvinceTax(code, 2027, 120_000);
      expect(r2027.totalTax, `${code} 2027 tax <= 2026 tax at $120k`).toBeLessThan(r2026.totalTax);
    }

    // Ontario 2027 non-eligible DTC dropped from 2.9863% to 1.9863% (+1.15% top rate on actual dividends)
    const on2026Top = calculateProvinceTax('ON', 2026, 500_000);
    const on2027Top = calculateProvinceTax('ON', 2027, 500_000);
    expect(on2026Top.marginal.nonEligibleDividends * 100).toBeCloseTo(47.74, 2);
    expect(on2027Top.marginal.nonEligibleDividends * 100).toBeCloseTo(48.89, 2);

    // Quebec 2027 non-eligible DTC dropped from 3.42% to 2.69%
    const qc2026Top = calculateProvinceTax('QC', 2026, 500_000);
    const qc2027Top = calculateProvinceTax('QC', 2027, 500_000);
    expect(qc2026Top.marginal.nonEligibleDividends * 100).toBeCloseTo(48.7, 2);
    expect(qc2027Top.marginal.nonEligibleDividends * 100).toBeCloseTo(49.54, 2);
  });

  it('models Federal, Yukon, and Manitoba BPA clawbacks accurately', () => {
    const fed2026 = TAX_FEDERAL_CONFIG[2026];
    expect(computeBpa(100_000, fed2026.bpa)).toBe(16_452);
    expect(computeBpa(300_000, fed2026.bpa)).toBe(14_829);
    const midFed = (181_440 + 258_482) / 2;
    expect(computeBpa(midFed, fed2026.bpa)).toBeCloseTo((16_452 + 14_829) / 2, 2);

    // Effective federal marginal rate in 4th bracket includes 0.295% BPA clawback -> 29.29%
    const abMid = calculateProvinceTax('AB', 2026, 200_000);
    expect(abMid.marginal.federal * 100).toBeCloseTo(29.29, 2);

    // Yukon 4th bracket includes Yukon BPA clawback -> 12.93% territorial
    const ytMid = calculateProvinceTax('YT', 2026, 200_000);
    expect(ytMid.marginal.provincial * 100).toBeCloseTo(12.93, 2);

    // Manitoba $200k–$400k phases out $15,780 BPA -> 17.40% + 0.85% = 18.25% provincial
    const mbMid = calculateProvinceTax('MB', 2026, 300_000);
    expect(mbMid.provincialBpa).toBeCloseTo(7_890, 2);
    expect(mbMid.marginal.provincial * 100).toBeCloseTo(18.25, 2);
    const mbHigh = calculateProvinceTax('MB', 2026, 450_000);
    expect(mbHigh.provincialBpa).toBe(0);
    expect(mbHigh.marginal.provincial * 100).toBeCloseTo(17.4, 2);
  });

  it('models Ontario Surtax and Form ON428 Ontario Health Premium accurately', () => {
    expect(computeOntarioHealthPremium(20_000)).toBe(0);
    expect(computeOntarioHealthPremium(22_500)).toBe(150);
    expect(computeOntarioHealthPremium(30_000)).toBe(300);
    expect(computeOntarioHealthPremium(42_000)).toBe(450);
    expect(computeOntarioHealthPremium(60_000)).toBe(600);
    expect(computeOntarioHealthPremium(75_000)).toBe(750);
    expect(computeOntarioHealthPremium(200_300)).toBe(825);
    expect(computeOntarioHealthPremium(500_000)).toBe(900);

    // Below surtax threshold ($75k): surtax is $0
    const on75 = calculateProvinceTax('ON', 2026, 75_000, { includeOhp: false });
    expect(on75.provincialSurtax).toBe(0);
    expect(on75.potentialOhp).toBe(750);
    expect(on75.ontarioHealthPremium).toBe(0);

    const on75Ohp = calculateProvinceTax('ON', 2026, 75_000, { includeOhp: true });
    expect(on75Ohp.totalTax - on75.totalTax).toBeCloseTo(750, 6);

    // Above both surtax thresholds ($500k): 56% surtax applies (13.16% * 1.56 = 20.53% ON marginal)
    const on500 = calculateProvinceTax('ON', 2026, 500_000);
    expect(on500.provincialSurtax).toBeGreaterThan(20_000);
    expect(on500.marginal.provincial * 100).toBeCloseTo(20.53, 2);
  });

  it('conserves exact dollar totals across combinedSlices for every province and handles $0 & RRSP cleanly', () => {
    for (const code of TAX_PROVINCE_ORDER) {
      const r = calculateProvinceTax(code, 2026, 275_000);
      const sliceIncomeSum = r.combinedSlices.reduce((acc, s) => acc + s.incomeInSlice, 0);
      const sliceTaxSum = r.combinedSlices.reduce((acc, s) => acc + s.taxInSlice, 0);
      expect(sliceIncomeSum, `${code} slice income conservation`).toBeCloseTo(275_000, 2);
      expect(sliceTaxSum, `${code} slice tax conservation`).toBeCloseTo(r.totalTax, 2);
    }

    // Zero income edge case
    const zero = calculateProvinceTax('ON', 2026, 0);
    expect(zero.totalTax).toBe(0);
    expect(zero.afterTaxIncome).toBe(0);
    expect(zero.averageRate).toBe(0);
    expect(zero.marginal.ordinary).toBe(0);

    // RRSP deduction saves tax at marginal rate
    const analysis = analyzeTax({ province: 'ON', year: 2026, income: 100_000, rrspContribution: 10_000 });
    expect(analysis.selected.taxableIncome).toBe(90_000);
    expect(analysis.rrspTaxSavings).toBeGreaterThan(2_900);
    expect(analysis.rrspTaxSavings).toBeLessThan(3_200);
    expect(analysis.overviewMaxIncome).toBe(150_000);
    expect(analysis.overviewSeries.length).toBe(51);
    expect(analysis.overviewSeries[0]!.income).toBe(0);
    expect(analysis.overviewSeries[analysis.overviewSeries.length - 1]!.income).toBe(150_000);
    expect(analysis.allProvinces.length).toBe(13);
  });

  it('expands dynamic overview scale monotonically with comfortable headroom across income levels', () => {
    expect(computeOverviewMaxIncome(0)).toBe(50_000);
    expect(computeOverviewMaxIncome(35_000)).toBe(50_000);
    expect(computeOverviewMaxIncome(50_000)).toBe(75_000);
    expect(computeOverviewMaxIncome(65_000)).toBe(100_000);
    expect(computeOverviewMaxIncome(75_000)).toBe(100_000);
    expect(computeOverviewMaxIncome(100_000)).toBe(150_000);
    expect(computeOverviewMaxIncome(150_000)).toBe(200_000);
    expect(computeOverviewMaxIncome(200_000)).toBe(250_000);
    expect(computeOverviewMaxIncome(257_000)).toBe(400_000);
    expect(computeOverviewMaxIncome(400_000)).toBe(500_000);
    expect(computeOverviewMaxIncome(500_000)).toBe(750_000);
    expect(computeOverviewMaxIncome(1_000_000)).toBe(1_500_000);
    expect(computeOverviewMaxIncome(10_000_000)).toBe(10_000_000);

    // Strictly non-decreasing across full domain
    let prev = 0;
    for (const inc of [0, 10_000, 40_000, 65_000, 80_000, 100_000, 125_000, 200_000, 300_000, 500_000, 750_000, 2_000_000, 10_000_000]) {
      const ceiling = computeOverviewMaxIncome(inc);
      expect(ceiling).toBeGreaterThanOrEqual(prev);
      expect(ceiling).toBeGreaterThanOrEqual(inc);
      prev = ceiling;
    }
  });

  it('round-trips URL parameters and formats currency/CSV outputs cleanly', () => {
    const query = taxSerializeUrlInputs({
      province: 'BC',
      year: 2027,
      income: 185_000,
      rrspContribution: 15_000,
      includeOhp: false,
      includeEmploymentAmount: true,
      payMode: 'monthly'
    });
    const parsed = taxParseUrlInputs(query);
    expect(parsed).toEqual({
      province: 'BC',
      year: 2027,
      income: 185_000,
      rrspContribution: 15_000,
      includeEmploymentAmount: true,
      payMode: 'monthly'
    });

    const a = analyzeTax({ province: 'AB', year: 2027, income: 125_000 });
    expect(taxBuildCsvFilename(a)).toBe('truemarginaltax-AB-2027-125k.csv');
    const csv = taxBuildComparisonCsv(a);
    expect(csv.split('\n').length).toBe(15); // title + header + 13 provinces
    expect(taxFormatMoney(61_736)).toBe('$61,736');
    expect(taxFormatCompactMoney(500_000)).toBe('$500k');
    expect(taxFormatPercent(0.2965)).toBe('29.65%');
    expect(taxFormatLiveCurrencyInput('125000', 6)).toEqual({ value: '125,000', caret: 7 });
    // Verify all 13 configs exist for both 2026 & 2027
    expect(Object.keys(TAX_PROVINCE_CONFIG[2026]).length).toBe(13);
    expect(Object.keys(TAX_PROVINCE_CONFIG[2027]).length).toBe(13);
    // Title row is properly CSV-quoted so commas inside "$125,000" do not split columns
    expect(csv.split('\n')[0]!.startsWith('"Canada 2027')).toBe(true);
    expect(csv.split('\n')[0]!.endsWith('"')).toBe(true);
  });

  it('enforces CRA 2027 Ontario surtax Tier 2 ($7,603), exact BPA boundary non-eligible dividends, Quebec abated BPA note, and empty URL param guards', () => {
    expect(TAX_PROVINCE_CONFIG[2027].ON.surtax[1]!.threshold).toBe(7_603);
    // Exact BPA in Alberta ($16,452 in 2026): positive net non-eligible dividend rate begins immediately
    const abAtBpa = calculateProvinceTax('AB', 2026, 16_452);
    expect(abAtBpa.marginal.nonEligibleDividends * 100).toBeCloseTo(5.72, 1);
    // Quebec federal BPA phase-out note reflects 16.5% federal abatement (~24.46%, not 29.29%)
    const qcClawback = analyzeTax({ province: 'QC', year: 2026, income: 210_000 });
    const bpaNote = qcClawback.notes.find((n) => n.text.includes('BPA phase-out'));
    expect(bpaNote?.text).toContain('24.46%');
    expect(bpaNote?.text).not.toContain('29.29%');
    // Empty query param ?income= should not parse as income: 0
    expect(taxParseUrlInputs('?income=&rrsp=')).toBeNull();
  });

  it('computes exact incremental +$10k tax across brackets & separate DTC floors, catches exact ON surtax boundary, merges NU $1 sliver, and gates &ohp=1', () => {
    // 1. ON 2026 @ $50k + $10k eligible dividends crosses Fed $58,523 & ON $53,891 (exact ~$74.56 credit vs naive -$824 linear)
    const on50Elig = computeIncrementalIncomeTypeTax('ON', 2026, 50_000, 10_000, 'eligible');
    expect(on50Elig.incrementalTax).toBeCloseTo(-74.56, 0);
    expect(on50Elig.federalTaxDelta).toBeGreaterThan(190);
    expect(on50Elig.provincialTaxDelta).toBeLessThan(-260);

    // 2. ON 2026 @ $25k + $10k eligible dividends enforces separate Fed & Prov >= $0 non-refundable floors
    const on25Elig = computeIncrementalIncomeTypeTax('ON', 2026, 25_000, 10_000, 'eligible');
    const on25Base = calculateProvinceTax('ON', 2026, 25_000);
    expect(on25Elig.provincialTaxDelta).toBeCloseTo(-on25Base.provincialBasicTax, 2);
    expect(on25Elig.incrementalTax).toBeCloseTo(-747.29, 0);

    // 3. ON 2026 @ $94,901 catches Tier 1 surtax threshold (~$94,901.37 -> 31.48%) rather than skipping to $107,785
    const on94901 = calculateProvinceTax('ON', 2026, 94_901);
    expect(on94901.nextBracketThreshold).not.toBeNull();
    expect(on94901.nextBracketThreshold!).toBeCloseTo(94_901.37, 1);
    expect(on94901.nextBracketRate! * 100).toBeCloseTo(31.48, 2);

    // 4. Nunavut has no degenerate <$2 combined slice while conserving exact tax
    const nu = calculateProvinceTax('NU', 2026, 275_000);
    for (const sl of nu.combinedSlices) {
      expect(sl.incomeInSlice).toBeGreaterThanOrEqual(2);
    }
    expect(nu.combinedSlices.reduce((s, sl) => s + sl.taxInSlice, 0)).toBeCloseTo(nu.totalTax, 2);

    // 5. &ohp=1 is Ontario-scoped: omitted in serialized URLs for non-Ontario provinces, included for Ontario (P0-8)
    const bcUrl = taxSerializeUrlInputs({
      province: 'BC',
      year: 2026,
      income: 75_000,
      rrspContribution: 0,
      includeOhp: true,
      includeEmploymentAmount: false,
      payMode: 'annual'
    });
    expect(bcUrl).not.toContain('ohp=');
    const onUrl = taxSerializeUrlInputs({
      province: 'ON',
      year: 2026,
      income: 75_000,
      rrspContribution: 0,
      includeOhp: true,
      includeEmploymentAmount: false,
      payMode: 'annual'
    });
    expect(onUrl).toContain('ohp=1');

    // 6. fr-CA decimal comma parses without breaking English Backspace
    expect(taxParseCurrencyInput('75 000,50 $')).toBe(75_000.5);
    expect(taxParseCurrencyInput('75,00')).toBe(7_500);
  });

  it('preserves RRSP input on transient $0 income, scopes OHP to Ontario across allProvinces/CSV, branches ON surtax tiers, and adds RRSP columns to CSV', () => {
    // 1. taxSanitizeInputs preserves rrspContribution when income is transiently 0, while engine caps deduction at grossIncome
    const sanitized = taxSanitizeInputs({ province: 'ON', year: 2026, income: 0, rrspContribution: 12_000 });
    expect(sanitized.rrspContribution).toBe(12_000);
    const excessAnalysis = analyzeTax({ province: 'ON', year: 2026, income: 8_000, rrspContribution: 12_000 });
    expect(excessAnalysis.selected.rrspDeduction).toBe(8_000);
    expect(excessAnalysis.selected.taxableIncome).toBe(0);
    expect(excessAnalysis.notes.some((n) => n.text.includes('capped at your $8,000 earned income'))).toBe(true);

    // 2. Ontario-scoped OHP: viewing BC omits OHP across selected, allProvinces ON row, and CSV even if includeOhp is stale true (P0-8)
    const bcWithOhp = analyzeTax({ province: 'BC', year: 2026, income: 75_000, includeOhp: true, rrspContribution: 5_000 });
    const onRowInBc = bcWithOhp.allProvinces.find((p) => p.province === 'ON')!;
    expect(onRowInBc.ontarioHealthPremium).toBe(0);
    expect(bcWithOhp.selected.ontarioHealthPremium).toBe(0);
    const onWithOhp = analyzeTax({ province: 'ON', year: 2026, income: 75_000, includeOhp: true, rrspContribution: 5_000 });
    expect(onWithOhp.selected.ontarioHealthPremium).toBe(600);
    expect(onWithOhp.allProvinces.find((p) => p.province === 'ON')!.ontarioHealthPremium).toBe(600);
    const csv = taxBuildComparisonCsv(bcWithOhp);
    expect(csv.split('\n')[0]).not.toContain('Incl. ON Health Premium');
    expect(csv.split('\n')[1]).toContain('Gross Income,RRSP Deduction,Taxable Income');
    // Next bracket note qualifies "taxable income" when RRSP deduction is active
    expect(bcWithOhp.notes.some((n) => n.text.includes('taxable income'))).toBe(true);

    // 3. Ontario Surtax note accurately distinguishes Tier 1 (20%) vs Tier 2 (20% + 36% / 56% combined)
    const onTier1 = analyzeTax({ province: 'ON', year: 2026, income: 100_000 });
    const tier1Note = onTier1.notes.find((n) => n.text.includes('Ontario Surtax active'))!;
    expect(tier1Note.text).toContain('20% Tier 1');
    expect(tier1Note.text).not.toContain('36%');

    const onTier2 = analyzeTax({ province: 'ON', year: 2026, income: 200_000 });
    const tier2Note = onTier2.notes.find((n) => n.text.includes('Ontario Surtax active'))!;
    expect(tier2Note.text).toContain('20% + 36% tiers / 56% combined');
  });

  it('computes accurate next-$1,000 tax at $9,999,500 and $10,000,000 without TAX_MAX_INCOME clamping', () => {
    const opts = { rrspContribution: 0, includeOhp: false, includeEmploymentAmount: false };

    const at9999500 = calculateProvinceTax('ON', 2026, 9_999_500, opts);
    const nextAt9999500 = computeNext1kTaxImpact(at9999500, opts);
    expect(nextAt9999500.effRate1k * 100).toBeCloseTo(53.53, 2);
    expect(nextAt9999500.tax1k).toBeCloseTo(535.3, 1);
    expect(nextAt9999500.keep1k).toBeCloseTo(464.7, 1);

    const at10m = calculateProvinceTax('ON', 2026, 10_000_000, opts);
    const nextAt10m = computeNext1kTaxImpact(at10m, opts);
    expect(nextAt10m.effRate1k * 100).toBeCloseTo(53.53, 2);
    expect(nextAt10m.tax1k).toBeCloseTo(535.3, 1);
    expect(nextAt10m.keep1k).toBeCloseTo(464.7, 1);

    // Below TAX_MAX_INCOME still captures Ontario Health Premium ramp faithfully
    const onOhpOpts = { rrspContribution: 0, includeOhp: true, includeEmploymentAmount: false };
    const at200k = calculateProvinceTax('ON', 2026, 200_000, onOhpOpts);
    const nextAt200k = computeNext1kTaxImpact(at200k, onOhpOpts);
    expect(nextAt200k.tax1k).toBeGreaterThan(600); // includes +$150 OHP jump from $750 -> $900
  });

  it('rounds hero keep/tax next-dollar cents complementarily to always sum to 100.0¢ across edge brackets', () => {
    const edgeRates = [0.2965, 0.1905, 0.2675, 0.2895, 0.3325];
    for (const rate of edgeRates) {
      const { keepCents, taxCents } = computeNextDollarCents(rate);
      expect(Number(keepCents) + Number(taxCents), `rate ${(rate * 100).toFixed(2)}%`).toBeCloseTo(100.0, 5);
    }

    // Verify exact live default Ontario 2026 @ $75,000 (29.65%) and ON $40,000 (19.05%)
    const on75 = calculateProvinceTax('ON', 2026, 75_000);
    expect(computeNextDollarCents(on75.marginal.ordinary)).toEqual({ keepCents: '70.3', taxCents: '29.7' });
    const on40 = calculateProvinceTax('ON', 2026, 40_000);
    expect(computeNextDollarCents(on40.marginal.ordinary)).toEqual({ keepCents: '80.9', taxCents: '19.1' });
  });

  it('rounds fractional Rate Curve click incomes to exact integers in both helper and TaxChartsManager.applyAt', () => {
    expect(buildRateCurveApplyAction(94901.39158469946)).toEqual({
      patch: { income: 94_901 },
      message: 'Income set to $94,901'
    });
    expect(buildRateCurveApplyAction(53890.5)).toEqual({
      patch: { income: 53_891 },
      message: 'Income set to $53,891'
    });

    // Verify TaxChartsManager.prototype.applyAt routes Rate Curve clicks through rounded integers
    const applied: Array<{ patch: { income?: number }; message: string }> = [];
    const fakeManager = {
      onApply: (action: { patch: { income?: number }; message: string }) => applied.push(action),
      cachedRatePts: [{ income: 94901.39158469946 }, { income: 53890.5 }]
    };
    const applyAt = (
      TaxChartsManager.prototype as unknown as {
        applyAt: (this: typeof fakeManager, slide: { id: 'rates' }, idx: number) => void;
      }
    ).applyAt;
    applyAt.call(fakeManager, { id: 'rates' }, 0);
    applyAt.call(fakeManager, { id: 'rates' }, 1);
    expect(applied).toEqual([
      { patch: { income: 94_901 }, message: 'Income set to $94,901' },
      { patch: { income: 53_891 }, message: 'Income set to $53,891' }
    ]);
  });

  it('scopes Ontario Health Premium strictly to Ontario across allProvinces, CSV, and serialized URLs (P0-8)', () => {
    const onWithoutOhp = analyzeTax({ province: 'ON', year: 2026, income: 75_000, includeOhp: false });
    const onWithOhp = analyzeTax({ province: 'ON', year: 2026, income: 75_000, includeOhp: true });
    const abActive = analyzeTax({ province: 'AB', year: 2026, income: 75_000, includeOhp: true });

    const onRowWhileAbActive = abActive.allProvinces.find((p) => p.province === 'ON')!;
    expect(onRowWhileAbActive.ontarioHealthPremium).toBe(0);
    expect(onRowWhileAbActive.totalTax).toBeCloseTo(onWithoutOhp.selected.totalTax, 6);
    expect(onRowWhileAbActive.afterTaxIncome).toBeCloseTo(onWithoutOhp.selected.afterTaxIncome, 6);
    expect(abActive.selected.ontarioHealthPremium).toBe(0);

    const abShareUrl = taxSerializeUrlInputs(abActive.inputs);
    expect(abShareUrl).toContain('prov=AB');
    expect(abShareUrl).not.toContain('ohp=');
    expect(taxParseUrlInputs(abShareUrl)?.includeOhp).toBeUndefined();

    // Viewing Ontario with OHP enabled keeps OHP across selected, allProvinces, CSV, and URL
    expect(onWithOhp.selected.ontarioHealthPremium).toBe(750);
    expect(onWithOhp.allProvinces.find((p) => p.province === 'ON')!.ontarioHealthPremium).toBe(750);
    expect(taxBuildComparisonCsv(onWithOhp).split('\n')[0]).toContain('Incl. ON Health Premium');
    const onShareUrl = taxSerializeUrlInputs(onWithOhp.inputs);
    expect(onShareUrl).toContain('prov=ON');
    expect(onShareUrl).toContain('ohp=1');
    expect(taxParseUrlInputs(onShareUrl)?.includeOhp).toBe(true);
  });

  it('preserves <$2 active top-bracket slices in combinedSlices while still merging internal Nunavut slivers (P0-7)', () => {
    // ON 2026 @ $258,483 = federal top bracket ($258,482) + $1
    const onTop = calculateProvinceTax('ON', 2026, 258_483);
    const lastTopSlice = onTop.combinedSlices[onTop.combinedSlices.length - 1]!;
    expect(lastTopSlice.min).toBe(258_482);
    expect(lastTopSlice.max).toBe(258_483);
    expect(lastTopSlice.incomeInSlice).toBe(1);
    expect(lastTopSlice.combinedRate * 100).toBeCloseTo(53.53, 2);
    expect(lastTopSlice.combinedRate).toBeCloseTo(onTop.marginal.ordinary, 4);
    expect(lastTopSlice.isCurrent).toBe(true);
    expect(onTop.combinedSlices.reduce((s, sl) => s + sl.taxInSlice, 0)).toBeCloseTo(onTop.totalTax, 2);

    // ON 2026 @ $58,524 = federal 20.5% bracket ($58,523) + $1
    const onMid = calculateProvinceTax('ON', 2026, 58_524);
    const lastMidSlice = onMid.combinedSlices[onMid.combinedSlices.length - 1]!;
    expect(lastMidSlice.min).toBe(58_523);
    expect(lastMidSlice.max).toBe(58_524);
    expect(lastMidSlice.combinedRate * 100).toBeCloseTo(29.65, 2);
    expect(lastMidSlice.isCurrent).toBe(true);

    // Internal NU $1 sliver ($181,439–$181,440) remains merged when income is above it
    const nu = calculateProvinceTax('NU', 2026, 275_000);
    for (const sl of nu.combinedSlices) {
      expect(sl.incomeInSlice).toBeGreaterThanOrEqual(2);
    }
  });

  it('skips degenerate <$2 Nunavut bracket slivers in nextBracketThreshold (2026 & 2027) while keeping valid ON surtax boundaries', () => {
    const nu2026 = calculateProvinceTax('NU', 2026, 150_000);
    expect(nu2026.nextBracketThreshold).toBe(181_440);
    expect(nu2026.roomToNextBracket).toBe(31_440);
    expect(nu2026.nextBracketRate! * 100).toBeCloseTo(40.79, 1);

    const nu2027 = calculateProvinceTax('NU', 2027, 150_000);
    expect(nu2027.nextBracketThreshold).toBe(186_157);
    expect(nu2027.roomToNextBracket).toBe(36_157);
    expect(nu2027.nextBracketRate! * 100).toBeCloseTo(40.79, 1);

    // Still catches real non-sliver surtax boundaries within $1 of taxableIncome
    const on94901 = calculateProvinceTax('ON', 2026, 94_901);
    expect(on94901.nextBracketThreshold!).toBeCloseTo(94_901.37, 1);
    expect(on94901.nextBracketRate! * 100).toBeCloseTo(31.48, 2);
  });

  it('reports net abated and non-refundable-capped Canada Employment Amount credit in Hero Scope Cue (P1-8)', () => {
    const opts = { includeOhp: false, includeEmploymentAmount: true };

    // Quebec 2026 @ $75,000: 16.5% federal abatement lowers $210.14 credit to $175 net federal tax saved
    const qc75 = calculateProvinceTax('QC', 2026, 75_000, { includeEmploymentAmount: true });
    const qcCue = computeHeroScopeCue(qc75, opts);
    expect(qcCue).toContain('includes Canada Employment Amount ($175 fed credit)');
    expect(qcCue).not.toContain('$210');

    // Ontario 2026 @ $75,000: full $210 credit applies
    const on75 = calculateProvinceTax('ON', 2026, 75_000, { includeEmploymentAmount: true });
    expect(computeHeroScopeCue(on75, opts)).toContain('includes Canada Employment Amount ($210 fed credit)');

    // Ontario 2026 @ $16,000 (below $16,452 federal BPA): $0 net federal tax saved -> omitted from cue
    const onLow = calculateProvinceTax('ON', 2026, 16_000, { includeEmploymentAmount: true });
    expect(computeHeroScopeCue(onLow, opts)).not.toContain('Canada Employment Amount');

    // Ontario 2026 @ $17,000: partial non-refundable credit capped at remaining federal tax (~$77)
    const onPartial = calculateProvinceTax('ON', 2026, 17_000, { includeEmploymentAmount: true });
    const partialCue = computeHeroScopeCue(onPartial, opts);
    expect(partialCue).toContain('includes Canada Employment Amount ($77 fed credit)');
    expect(partialCue).not.toContain('$210');
  });

  it('produces accurate Slide 0 brackets captions at <= BPA income and when RRSP deductions apply (P2-26)', () => {
    // ON 2026 @ $10,000 (<= BPA): must not say "Only the $10,000 in your top tier is taxed at 0.00%"
    const onLow = calculateProvinceTax('ON', 2026, 10_000);
    const lowCap = buildTaxBracketsCaption(onLow);
    expect(lowCap).toContain('basic personal amount');
    expect(lowCap).toContain('$0');
    expect(lowCap).not.toContain('top tier is taxed at');

    // ON 2026 @ $100,000 + $20,000 RRSP: tax-free note must explicitly acknowledge the $20,000 RRSP deduction
    const onRrsp = calculateProvinceTax('ON', 2026, 100_000, { rrspContribution: 20_000 });
    const rrspCap = buildTaxBracketsCaption(onRrsp);
    expect(rrspCap).toContain('of taxable income');
    expect(rrspCap).toContain('$20,000');
    expect(rrspCap).toContain('RRSP deduction');
  });

  it('omits bogus Jan 1 Tax Freedom Day at $0 income, rejects corrupted pinned JSON, and hardens CSV cells (P3-22)', () => {
    const zeroAnalysis = analyzeTax({ province: 'ON', year: 2026, income: 0 });
    const summary = taxBuildExecutiveSummary(zeroAnalysis);
    expect(summary).toContain('Tax Freedom Day: N/A (no earned income)');
    expect(summary).not.toContain('Jan 1, 2026');

    const positiveAnalysis = analyzeTax({ province: 'ON', year: 2026, income: 100_000 });
    expect(taxBuildExecutiveSummary(positiveAnalysis)).toContain('Tax Freedom Day:');
    expect(taxBuildExecutiveSummary(positiveAnalysis)).not.toContain('N/A (no earned income)');

    // Corrupted / primitive / empty pinned storage blobs return null instead of hydrating default Plan A
    expect(taxParsePinnedJson(null)).toBeNull();
    expect(taxParsePinnedJson('')).toBeNull();
    expect(taxParsePinnedJson('null')).toBeNull();
    expect(taxParsePinnedJson('123')).toBeNull();
    expect(taxParsePinnedJson('[]')).toBeNull();
    expect(taxParsePinnedJson('{}')).toBeNull();
    expect(taxParsePinnedJson('{invalid')).toBeNull();
    expect(taxParsePinnedJson(JSON.stringify({ province: 'BC', year: 2027, income: 120_000 }))).toMatchObject({
      province: 'BC',
      year: 2027,
      income: 120_000
    });

    // CSV formula-injection hardening with leading spaces / newlines
    expect(taxCsvCell(' =CMD()')).toBe("' =CMD()");
    expect(taxCsvCell('\n+1+1')).toBe('"\'\n+1+1"');
  });

  it('fixes negative-zero percent formatting, OHP incremental parity, CEA ordinary increment, top-bracket RRSP delta, spendable cash/territorial summary, and Tax Freedom Day boundary (T1, T2, T4, T6, T7, T8, T9)', () => {
    // T8: taxFormatPercent never prints "−0.00%"
    expect(taxFormatPercent(-0.000036, 2)).toBe('0.00%');
    expect(taxFormatPercent(-0.000049, 2)).toBe('0.00%');
    expect(taxFormatPercent(-0.000051, 2)).toBe('−0.01%');

    // T2: computeIncrementalIncomeTypeTax supports includeOhp for ON Slide 3 parity
    const noOhp = computeIncrementalIncomeTypeTax('ON', 2026, 20_000, 10_000, 'ordinary', { includeOhp: false });
    const withOhp = computeIncrementalIncomeTypeTax('ON', 2026, 20_000, 10_000, 'ordinary', { includeOhp: true });
    expect(withOhp.incrementalTax - noOhp.incrementalTax).toBeCloseTo(300, 2);

    // T6: Ordinary increment at $0 base earns federal CEA credit while capital gains does not
    const ordWithEmp = computeIncrementalIncomeTypeTax('ON', 2026, 0, 20_000, 'ordinary', {
      includeEmploymentAmount: true,
      grossIncomeForEmp: 0
    });
    const ordNoEmp = computeIncrementalIncomeTypeTax('ON', 2026, 0, 20_000, 'ordinary', {
      includeEmploymentAmount: false,
      grossIncomeForEmp: 0
    });
    expect(ordNoEmp.federalTaxDelta - ordWithEmp.federalTaxDelta).toBeCloseTo(1_501 * 0.14, 1);

    // T7: Top-bracket note computes exact $1,000 RRSP delta across boundary (ON $258,500 -> ~$499, NOT $535)
    const nearTop = analyzeTax({ province: 'ON', year: 2026, income: 258_500 });
    const topNote = nearTop.notes.find((n) => n.text.includes('top combined marginal bracket'))!;
    expect(topNote.text).toContain('$499');
    expect(topNote.text).not.toContain('$535');

    // T7: At max annual RRSP limit, note acknowledges annual cap instead of claiming extra $1,000 savings
    const maxedRrsp = analyzeTax({ province: 'ON', year: 2026, income: 300_000, rrspContribution: 33_810 });
    const maxedNote = maxedRrsp.notes.find((n) => n.text.includes('top combined marginal bracket'))!;
    expect(maxedNote.text).toContain('annual limit');

    // T7: >18% RRSP deduction emits carry-forward room note; excess over income cites Schedule 7
    const over18 = analyzeTax({ province: 'ON', year: 2026, income: 75_000, rrspContribution: 25_000 });
    expect(over18.notes.some((n) => n.text.includes('carry-forward room'))).toBe(true);
    const overGross = analyzeTax({ province: 'ON', year: 2026, income: 8_000, rrspContribution: 12_000 });
    expect(overGross.notes.some((n) => n.text.includes('Schedule 7'))).toBe(true);

    // T4, T9 & Low: Executive Summary includes spendable cash ex-RRSP, pinned options tag, Territorial label, and gates $0 OHP
    const pinnedOnOhp = analyzeTax({ province: 'ON', year: 2026, income: 100_000, rrspContribution: 18_000, includeOhp: true });
    const ytPlan = analyzeTax({ province: 'YT', year: 2026, income: 100_000, rrspContribution: 10_000 });
    const ytSummary = taxBuildExecutiveSummary(ytPlan, pinnedOnOhp);
    expect(ytSummary).toContain('Spendable Cash (excl. RRSP):');
    expect(ytSummary).toContain('Territorial');
    expect(ytSummary).not.toContain('+ Provincial');
    expect(ytSummary).toContain('RRSP $18k');
    expect(ytSummary).toContain('OHP');

    // Low: $15k ON with includeOhp=true ($0 actual OHP) omits bogus OHP option tag in CSV & summary
    const onLowOhp = analyzeTax({ province: 'ON', year: 2026, income: 15_000, includeOhp: true });
    expect(taxBuildComparisonCsv(onLowOhp).split('\n')[0]).not.toContain('Incl. ON Health Premium');
    expect(taxBuildExecutiveSummary(onLowOhp)).not.toContain('Ontario Health Premium included');

    // Low: Tax Freedom Day lands on first tax-free day at exact integer day multiples (100/365 -> Day 101)
    expect(computeTaxFreedomDay(100 / 365, 2026).dayOfYear).toBe(101);

    // T1: Rate curve pre-jump points never round up to integer breakpoint dollar with pre-jump rate
    const onAnalysis = analyzeTax({ province: 'ON', year: 2026, income: 75_000 });
    const buildSeries = (
      TaxChartsManager.prototype as unknown as {
        buildExactRateSeries: (a: typeof onAnalysis, maxInc: number) => Array<{ income: number; marginalRate: number }>;
      }
    ).buildExactRateSeries;
    const pts = buildSeries.call({}, onAnalysis, 300_000);
    for (const pt of pts) {
      const displayedDollar = Math.round(pt.income);
      const actualAtDisplayed = calculateProvinceTax('ON', 2026, displayedDollar).marginal.ordinary;
      expect(
        Math.abs(pt.marginalRate - actualAtDisplayed),
        `Rate curve mismatch at displayed $${displayedDollar}`
      ).toBeLessThan(0.001);
    }
  });

  it('rounds .XX5% rates half-away-from-zero, scopes stale includeOhp, formats sub-$1 surtax headroom, and discloses 2027 RRSP cap deltas', () => {
    // 1. IEEE-754 half-away-from-zero fixes QC top rate (53.31%) & default ON $75k Cap Gains (14.83%) across UI, notes & CSV
    const qcTop = analyzeTax({ province: 'QC', year: 2026, income: 500_000 });
    expect(taxFormatPercent(qcTop.selected.marginal.ordinary)).toBe('53.31%');
    expect(qcTop.notes.find((n) => n.text.includes('top combined marginal bracket'))?.text).toContain('53.31%');
    expect(taxBuildComparisonCsv(qcTop)).toContain('53.31%');

    const on75 = analyzeTax({ province: 'ON', year: 2026, income: 75_000 });
    expect(taxFormatPercent(on75.selected.marginal.capitalGains)).toBe('14.83%');
    expect(taxBuildComparisonCsv(on75)).toContain(',14.83%,');

    // Additional .XX5% brackets: BC $116k Cap Gains (16.40%), NS $40k Cap Gains (14.48%), PE $40k Cap Gains (13.74%)
    expect(taxFormatPercent(calculateProvinceTax('BC', 2026, 116_000).marginal.capitalGains)).toBe('16.40%');
    expect(taxFormatPercent(calculateProvinceTax('NS', 2026, 40_000).marginal.capitalGains)).toBe('14.48%');
    expect(taxFormatPercent(calculateProvinceTax('PE', 2026, 40_000).marginal.capitalGains)).toBe('13.74%');

    // 2. Stale includeOhp is cleared by taxSanitizeInputs when province !== 'ON'
    expect(taxSanitizeInputs({ province: 'AB', includeOhp: true }).includeOhp).toBe(false);
    expect(taxSanitizeInputs({ province: 'ON', includeOhp: true }).includeOhp).toBe(true);

    // 3. Fractional Ontario surtax headroom (<$1) displays cents instead of "$0 remaining before $94,901"
    const onSurtaxEdge = analyzeTax({ province: 'ON', year: 2026, income: 94_901 });
    const headroomNote = onSurtaxEdge.notes.find((n) => n.text.includes('Next bracket headroom'))!;
    expect(headroomNote.text).toContain('$0.37 remaining before $94,901.37');
    expect(headroomNote.text).not.toContain('$0 remaining');

    // 4. Top-bracket RRSP note with $999 remaining does not claim "Your next $1,000 RRSP deduction"
    const rrsp999Left = analyzeTax({ province: 'ON', year: 2026, income: 300_000, rrspContribution: 32_811 });
    const rrspTopNote = rrsp999Left.notes.find((n) => n.text.includes('top combined marginal bracket'))!;
    expect(rrspTopNote.text).toContain('Your remaining $999');
    expect(rrspTopNote.text).not.toContain('next $1,000');

    // 5. 2027 vs 2026 note with maxed 2027 RRSP ($35,390) explicitly discloses the $1,580 higher 2027 cap
    const yr2027MaxRrsp = analyzeTax({ province: 'ON', year: 2027, income: 250_000, rrspContribution: 35_390 });
    const yrCmpNote = yr2027MaxRrsp.notes.find((n) => n.text.includes('Comparing tax years'))!;
    expect(yrCmpNote.text).toContain('higher 2027 RRSP annual limit');
    expect(yrCmpNote.text).toContain('$35,390');
    expect(yrCmpNote.text).toContain('$33,810');

    // 6. Compact money with 2-decimal precision separates $1M–$9.99M Province Rank labels cleanly
    expect(taxFormatCompactMoney(1_148_000, 2)).toBe('$1.15M');
    expect(taxFormatCompactMoney(1_100_000, 2)).toBe('$1.10M');
    expect(taxFormatCompactMoney(1_089_000, 2)).toBe('$1.09M');

    // 7. Analytical ordinary marginal rate matches $0.01 finite difference across all 13 provinces × 2 years
    for (const year of [2026, 2027] as const) {
      for (const code of TAX_PROVINCE_ORDER) {
        for (const inc of [45_000, 95_000, 195_000, 320_000]) {
          const baseRes = calculateProvinceTax(code, year, inc);
          const plusRes = calculateProvinceTax(code, year, inc + 0.01);
          const fd = (plusRes.totalTax - baseRes.totalTax) / 0.01;
          expect(
            Math.abs(baseRes.marginal.ordinary - fd),
            `${code} ${year} @ $${inc} analytical vs finite diff`
          ).toBeLessThan(0.0005);
        }
      }
    }
  });
});
