import { describe, expect, it } from 'vitest';
import {
  analyzeMortgage,
  annuityPayment,
  buildSchedule,
  canadianMinimumDown,
  cmhcPremiumRate,
  computeBasePayment,
  effectiveAnnualRate,
  equivalentPreTaxRange,
  getAppliedLumpSums,
  isLumpSumPeriod,
  mtgParseDate,
  mtgParseUrlInputs,
  mtgRound2,
  paymentDate,
  periodicRate,
  resolveEffectiveTermYears,
  mtgSanitizeInputs,
  mtgSerializeUrlInputs,
  simulateScheduleSummary
} from '../src/core/mortgage';
import { MTG_DEFAULT_INPUTS, MTG_REGIONS, detectCountry, normalizeCountryCode } from '../src/core/regions';
import {
  mtgBuildCsvFilename,
  mtgBuildExecutiveSummary,
  mtgBuildScheduleCsv,
  mtgCsvCell,
  mtgCurrencySymbol,
  mtgFormatCurrencyInput,
  mtgFormatDuration,
  mtgFormatLiveCurrencyInput,
  mtgFormatMoney,
  mtgFormatMonthYear,
  formatShortDate,
  mtgFormatSignedMoney,
  mtgIsoDate,
  mtgParseCurrencyInput
} from '../src/core/format';
import { MortgageInputs } from '../src/core/types';

const base = (patch: Partial<MortgageInputs> = {}): MortgageInputs => ({
  ...MTG_DEFAULT_INPUTS,
  amortizationYears: 25,
  startDate: '2026-01-01',
  ...patch
});

describe('payment formula', () => {
  it('matches the standard US 30-year example ($200k @ 6% → $1,199.10)', () => {
    const s = buildSchedule({
      principal: 200_000,
      annualRate: 6,
      compounding: 'monthly',
      years: 30,
      frequency: 'monthly',
      startDate: '2026-01-01'
    });
    expect(s.regularPayment).toBeCloseTo(1199.1, 2);
    expect(s.numPayments).toBe(360);
  });

  it('uses semi-annual compounding for Canada ($500k @ 5%, 25y → $2,908.02)', () => {
    const r = periodicRate(5, 'semi-annual', 12);
    expect(annuityPayment(500_000, r, 300)).toBeCloseTo(2908.02, 1);
  });

  it('handles a 0% rate', () => {
    const s = buildSchedule({
      principal: 120_000,
      annualRate: 0,
      compounding: 'monthly',
      years: 10,
      frequency: 'monthly',
      startDate: '2026-01-01'
    });
    expect(s.regularPayment).toBe(1000);
    expect(s.totalInterest).toBe(0);
    expect(s.numPayments).toBe(120);
  });

  it('repays exactly the principal (no rounding drift left over)', () => {
    const s = buildSchedule({
      principal: 437_123.45,
      annualRate: 5.37,
      compounding: 'semi-annual',
      years: 25,
      frequency: 'bi-weekly',
      startDate: '2026-01-01'
    });
    const repaid = s.rows.reduce((t, r) => t + r.principal + r.extra, 0);
    expect(repaid).toBeCloseTo(437_123.45, 1);
    expect(s.rows.at(-1)!.balance).toBe(0);
    expect(s.totalPaid).toBeCloseTo(437_123.45 + s.totalInterest, 1);
  });
});

describe('paying it off faster', () => {
  it('extra monthly payments save interest and time', () => {
    const a = analyzeMortgage(base({ extraMonthly: 300 }));
    expect(a.hasStrategy).toBe(true);
    expect(a.interestSaved).toBeGreaterThan(0);
    expect(a.monthsSaved).toBeGreaterThan(0);
    expect(a.plan.totalInterest).toBeLessThan(a.baseline.totalInterest);
  });

  it('accelerated bi-weekly pays off years sooner, measured in real time not payment counts', () => {
    const a = analyzeMortgage(base({ frequency: 'accelerated-bi-weekly' }));
    const planYears = a.plan.numPayments / 26;
    expect(planYears).toBeLessThan(25);
    expect(planYears).toBeGreaterThan(20);
    // Savings should be a few years, not "hundreds of periods".
    expect(a.monthsSaved).toBeGreaterThan(24);
    expect(a.monthsSaved).toBeLessThan(60);
  });

  it('regular (non-accelerated) bi-weekly costs about the same per month as monthly', () => {
    const a = analyzeMortgage(base({ frequency: 'bi-weekly' }));
    const monthly = analyzeMortgage(base());
    expect(Math.abs(a.monthlyEquivalent - monthly.monthlyEquivalent)).toBeLessThan(5);
    expect(a.monthsSaved).toBeLessThanOrEqual(1);
  });

  it('applies the annual lump sum once per loan year (end vs beginning of year)', () => {
    const endSched = buildSchedule({
      principal: 300_000,
      annualRate: 5,
      compounding: 'monthly',
      years: 25,
      frequency: 'monthly',
      startDate: '2026-01-01',
      annualLumpSum: 5000
    });
    const endLumps = endSched.rows.filter((r) => r.extra >= 5000).map((r) => r.n);
    expect(endLumps.slice(0, 3)).toEqual([12, 24, 36]);

    const startSched = buildSchedule({
      principal: 300_000,
      annualRate: 5,
      compounding: 'monthly',
      years: 25,
      frequency: 'monthly',
      startDate: '2026-01-01',
      annualLumpSum: 5000,
      lumpSumTiming: 'start'
    });
    const startLumps = startSched.rows.filter((r) => r.extra >= 5000).map((r) => r.n);
    expect(startLumps.slice(0, 3)).toEqual([1, 13, 25]);

    // Beginning-of-year lump sum reduces balance earlier, saving strictly more interest
    expect(startSched.totalInterest).toBeLessThan(endSched.totalInterest);
    expect(startSched.numPayments).toBeLessThanOrEqual(endSched.numPayments);
    expect(startSched.rows.at(-1)!.balance).toBe(0);
    const repaidStart = startSched.rows.reduce((t, r) => t + r.principal + r.extra, 0);
    expect(repaidStart).toBeCloseTo(300_000, 1);
    expect(startSched.totalPaid).toBeCloseTo(300_000 + startSched.totalInterest, 1);
  });

  it('applies beginning-of-year lump sums accurately across all payment frequencies and matches simulateScheduleSummary', () => {
    const freqs = [
      ['monthly', 12],
      ['semi-monthly', 24],
      ['bi-weekly', 26],
      ['accelerated-bi-weekly', 26],
      ['weekly', 52],
      ['accelerated-weekly', 52]
    ] as const;

    for (const [frequency, perYear] of freqs) {
      expect(isLumpSumPeriod(1, perYear, 'start')).toBe(true);
      expect(isLumpSumPeriod(perYear + 1, perYear, 'start')).toBe(true);
      expect(isLumpSumPeriod(perYear, perYear, 'start')).toBe(false);
      expect(isLumpSumPeriod(perYear, perYear, 'end')).toBe(true);
      expect(isLumpSumPeriod(1, perYear, 'end')).toBe(false);

      const common = {
        principal: 350_000,
        annualRate: 5.25,
        compounding: 'semi-annual' as const,
        years: 25,
        frequency,
        startDate: '2026-01-01',
        annualLumpSum: 6_000
      };
      const startSched = buildSchedule({ ...common, lumpSumTiming: 'start' });
      const endSched = buildSchedule({ ...common, lumpSumTiming: 'end' });
      const startSummary = simulateScheduleSummary({ ...common, lumpSumTiming: 'start' });

      expect(startSched.rows[0]!.extra).toBeCloseTo(6_000, 2);
      expect(startSched.rows[perYear]!.extra).toBeCloseTo(6_000, 2);
      expect(startSched.rows[perYear - 1]!.extra).toBe(0);

      expect(startSched.totalInterest).toBeLessThan(endSched.totalInterest);
      expect(startSched.numPayments).toBeLessThanOrEqual(endSched.numPayments);
      expect(startSched.rows.at(-1)!.balance).toBe(0);

      // Fast summary must match full schedule identically
      expect(startSummary.totalInterest).toBe(startSched.totalInterest);
      expect(startSummary.totalPaid).toBe(startSched.totalPaid);
      expect(startSummary.numPayments).toBe(startSched.numPayments);
      expect(startSummary.payoffDate?.getTime()).toBe(startSched.payoffDate?.getTime());
    }
  });

  it('handles beginning-of-year lump sum edge cases (zero lump, payoff on payment #1, 1-year & 0% loans)', () => {
    // Zero lump sum: timing toggle alone does not create a strategy or alter numbers
    const zeroStart = analyzeMortgage(base({ annualLumpSum: 0, lumpSumTiming: 'start' }));
    const zeroEnd = analyzeMortgage(base({ annualLumpSum: 0, lumpSumTiming: 'end' }));
    expect(zeroStart.hasStrategy).toBe(false);
    expect(zeroStart.interestSaved).toBe(0);
    expect(zeroStart.plan.totalInterest).toBe(zeroEnd.plan.totalInterest);

    // Lump sum >= loan balance pays off cleanly on Payment #1
    const instantPayoff = analyzeMortgage(
      base({ mode: 'existing', currentBalance: 200_000, annualRate: 5, annualLumpSum: 500_000, lumpSumTiming: 'start' })
    );
    expect(instantPayoff.plan.numPayments).toBe(1);
    expect(instantPayoff.plan.rows[0]!.balance).toBe(0);
    expect(instantPayoff.plan.totalPaid).toBeCloseTo(200_000 + instantPayoff.plan.totalInterest, 2);
    expect(instantPayoff.years.length).toBe(1);

    // 1-year 0% loan: beginning-of-year lump sum shortens payoff while end-of-year lands on final payment
    const zeroRateStart = analyzeMortgage(
      base({
        mode: 'existing',
        currentBalance: 12_000,
        annualRate: 0,
        amortizationYears: 1,
        annualLumpSum: 2_000,
        lumpSumTiming: 'start'
      })
    );
    const zeroRateEnd = analyzeMortgage(
      base({
        mode: 'existing',
        currentBalance: 12_000,
        annualRate: 0,
        amortizationYears: 1,
        annualLumpSum: 2_000,
        lumpSumTiming: 'end'
      })
    );
    expect(zeroRateStart.plan.numPayments).toBe(10);
    expect(zeroRateStart.monthsSaved).toBe(2);
    expect(zeroRateStart.plan.totalPaid).toBe(12_000);
    expect(zeroRateEnd.plan.numPayments).toBe(12);

    // US PMI: borrower-requested 80% LTV removal accelerates right after Payment #1 on a beginning-of-year lump sum,
    // while HPA automatic 78% LTV termination follows the original schedule capped at early payoff.
    const pmiStart = analyzeMortgage(
      base({
        country: 'US',
        homePrice: 400_000,
        downPayment: 20_000,
        annualRate: 6,
        amortizationYears: 30,
        pmiRate: 0.5,
        annualLumpSum: 80_000,
        lumpSumTiming: 'start'
      })
    );
    const pmiEnd = analyzeMortgage(
      base({
        country: 'US',
        homePrice: 400_000,
        downPayment: 20_000,
        annualRate: 6,
        amortizationYears: 30,
        pmiRate: 0.5,
        annualLumpSum: 80_000,
        lumpSumTiming: 'end'
      })
    );
    expect(pmiStart.insurance.pmiTotal).toBeLessThan(pmiEnd.insurance.pmiTotal);
    expect(pmiStart.insurance.pmiRequestDate).toEqual(pmiStart.plan.rows[1]!.date);
    expect(pmiStart.insurance.pmiEndDate).toEqual(pmiStart.plan.payoffDate);
  });

  it('applies extra monthly payments at beginning vs end of month with exact accounting and parity with simulateScheduleSummary', () => {
    const freqs = [
      'monthly',
      'semi-monthly',
      'bi-weekly',
      'accelerated-bi-weekly',
      'weekly',
      'accelerated-weekly'
    ] as const;

    for (const frequency of freqs) {
      const common = {
        principal: 616_000,
        annualRate: 5,
        compounding: 'semi-annual' as const,
        years: 30,
        frequency,
        startDate: '2026-01-01',
        extraMonthly: 2_500
      };
      const startSched = buildSchedule({ ...common, extraMonthlyTiming: 'start' });
      const endSched = buildSchedule({ ...common, extraMonthlyTiming: 'end' });
      const startSummary = simulateScheduleSummary({ ...common, extraMonthlyTiming: 'start' });

      // Period 1 interest is strictly lower when extra is applied before interest accrues
      expect(startSched.rows[0]!.interest).toBeLessThan(endSched.rows[0]!.interest);
      expect(startSched.totalInterest).toBeLessThan(endSched.totalInterest);
      expect(startSched.numPayments).toBeLessThanOrEqual(endSched.numPayments);
      expect(startSched.rows.at(-1)!.balance).toBe(0);

      const repaid = startSched.rows.reduce((t, r) => t + r.principal + r.extra, 0);
      expect(repaid).toBeCloseTo(616_000, 1);
      expect(startSched.totalPaid).toBeCloseTo(616_000 + startSched.totalInterest, 1);

      // Fast summary must match full schedule identically
      expect(startSummary.totalInterest).toBe(startSched.totalInterest);
      expect(startSummary.totalPaid).toBe(startSched.totalPaid);
      expect(startSummary.numPayments).toBe(startSched.numPayments);
      expect(startSummary.payoffDate?.getTime()).toBe(startSched.payoffDate?.getTime());
    }
  });

  it('handles beginning-of-month extra payment edge cases (zero extra, instant payoff with $0 interest, 0% rate, AU offset)', () => {
    // Zero extra: timing toggle alone does not trigger a strategy or alter numbers
    const zeroStart = analyzeMortgage(base({ extraMonthly: 0, extraMonthlyTiming: 'start' }));
    const zeroEnd = analyzeMortgage(base({ extraMonthly: 0, extraMonthlyTiming: 'end' }));
    expect(zeroStart.hasStrategy).toBe(false);
    expect(zeroStart.interestSaved).toBe(0);
    expect(zeroStart.plan.totalInterest).toBe(zeroEnd.plan.totalInterest);

    // Extra >= loan balance at start of Month 1 pays off immediately with $0 interest
    const instantPayoff = analyzeMortgage(
      base({
        mode: 'existing',
        currentBalance: 100_000,
        annualRate: 5,
        extraMonthly: 150_000,
        extraMonthlyTiming: 'start'
      })
    );
    expect(instantPayoff.plan.numPayments).toBe(1);
    expect(instantPayoff.plan.totalInterest).toBe(0);
    expect(instantPayoff.plan.rows[0]!.scheduled).toBe(0);
    expect(instantPayoff.plan.rows[0]!.principal).toBe(0);
    expect(instantPayoff.plan.rows[0]!.extra).toBe(100_000);
    expect(instantPayoff.plan.rows[0]!.balance).toBe(0);
    expect(instantPayoff.plan.totalPaid).toBe(100_000);

    // 0% interest loan: timing produces identical totalPaid and payoff length
    const zeroRateStart = analyzeMortgage(
      base({
        mode: 'existing',
        currentBalance: 12_000,
        annualRate: 0,
        amortizationYears: 1,
        extraMonthly: 200,
        extraMonthlyTiming: 'start'
      })
    );
    const zeroRateEnd = analyzeMortgage(
      base({
        mode: 'existing',
        currentBalance: 12_000,
        annualRate: 0,
        amortizationYears: 1,
        extraMonthly: 200,
        extraMonthlyTiming: 'end'
      })
    );
    expect(zeroRateStart.plan.numPayments).toBe(10);
    expect(zeroRateStart.plan.numPayments).toBe(zeroRateEnd.plan.numPayments);
    expect(zeroRateStart.plan.totalInterest).toBe(0);
    expect(zeroRateStart.plan.totalPaid).toBe(12_000);

    // AU offset stacks cleanly with beginning-of-month extra
    const auStart = analyzeMortgage(
      base({
        country: 'AU',
        mode: 'existing',
        currentBalance: 300_000,
        annualRate: 6,
        amortizationYears: 20,
        offsetBalance: 50_000,
        extraMonthly: 1_000,
        extraMonthlyTiming: 'start'
      })
    );
    const auEnd = analyzeMortgage(
      base({
        country: 'AU',
        mode: 'existing',
        currentBalance: 300_000,
        annualRate: 6,
        amortizationYears: 20,
        offsetBalance: 50_000,
        extraMonthly: 1_000,
        extraMonthlyTiming: 'end'
      })
    );
    expect(auStart.plan.totalInterest).toBeLessThan(auEnd.plan.totalInterest);
    expect(auStart.plan.rows.at(-1)!.balance).toBe(0);
  });

  it('no strategy → no savings reported', () => {
    const a = analyzeMortgage(base());
    expect(a.hasStrategy).toBe(false);
    expect(a.interestSaved).toBe(0);
    expect(a.monthsSaved).toBe(0);
  });
});

describe('payment increase prepayment privilege (TD Payment Increase / RBC Double-Up)', () => {
  it('when toggle is off, uses base payment and does not trigger strategy', () => {
    const a = analyzeMortgage(base({ paymentIncreaseEnabled: false, customPayment: 5000 }));
    expect(a.paymentIncrease).toBe(0);
    expect(a.plan.regularPayment).toBe(a.basePayment);
    expect(a.hasStrategy).toBe(false);
  });

  it('allows user to type an increased payment up to 2x (double the payment)', () => {
    const standard = analyzeMortgage(base());
    const basePmt = standard.basePayment;
    const customPmt = Math.round(basePmt * 1.5 * 100) / 100;

    const a = analyzeMortgage(base({ paymentIncreaseEnabled: true, customPayment: customPmt }));
    expect(a.basePayment).toBe(basePmt);
    expect(a.maxPayment).toBeCloseTo(basePmt * 2, 2);
    expect(a.plan.regularPayment).toBeCloseTo(customPmt, 2);
    expect(a.paymentIncrease).toBeCloseTo(customPmt - basePmt, 2);
    expect(a.hasStrategy).toBe(true);
    expect(a.interestSaved).toBeGreaterThan(0);
    expect(a.monthsSaved).toBeGreaterThan(0);
  });

  it('caps user input at double the mortgage payment amount', () => {
    const standard = analyzeMortgage(base());
    const basePmt = standard.basePayment;
    const doublePmt = standard.maxPayment;

    // User types an amount way above double
    const a = analyzeMortgage(base({ paymentIncreaseEnabled: true, customPayment: doublePmt + 2000 }));
    expect(a.plan.regularPayment).toBe(doublePmt);
    expect(a.paymentIncrease).toBeCloseTo(doublePmt - basePmt, 2);
  });

  it('treats custom payment lower than base payment as base payment (minimum payment)', () => {
    const standard = analyzeMortgage(base());
    const a = analyzeMortgage(base({ paymentIncreaseEnabled: true, customPayment: 100 }));
    expect(a.plan.regularPayment).toBe(standard.basePayment);
    expect(a.paymentIncrease).toBe(0);
  });

  it('prepayment privilege goes directly to principal reduction each payment', () => {
    const standard = analyzeMortgage(base());
    const double = analyzeMortgage(base({ paymentIncreaseEnabled: true, customPayment: standard.maxPayment }));

    // Each period in double plan has the extra prepayment applied to principal
    expect(double.plan.rows[0].extra).toBeCloseTo(standard.basePayment, 2);
    expect(double.plan.totalInterest).toBeLessThan(standard.plan.totalInterest);
    expect(double.plan.numPayments).toBeLessThan(standard.plan.numPayments);
  });

  it('is separate from and stacks with Pay it off faster extraMonthly', () => {
    const standard = analyzeMortgage(base());
    const incAmount = 500;
    const fasterAmount = 200;

    const a = analyzeMortgage(
      base({
        paymentIncreaseEnabled: true,
        customPayment: standard.basePayment + incAmount,
        extraMonthly: fasterAmount
      })
    );

    expect(a.paymentIncrease).toBe(incAmount);
    expect(a.inputs.extraMonthly).toBe(fasterAmount);
    // Row 0 has both incAmount and extraMonthly applied
    expect(a.plan.rows[0].extra).toBeCloseTo(incAmount + fasterAmount, 2);
  });

  it('adds an informational note explaining the active payment increase privilege', () => {
    const standard = analyzeMortgage(base());
    const a = analyzeMortgage(base({ paymentIncreaseEnabled: true, customPayment: standard.basePayment + 500 }));
    expect(a.notes.some((n) => n.text.includes('Payment increase active') && n.text.includes('Double-Up'))).toBe(true);
  });

  it('sanitizes payment increase inputs', () => {
    const s = mtgSanitizeInputs({ paymentIncreaseEnabled: true as never, customPayment: -50 });
    expect(s.paymentIncreaseEnabled).toBe(true);
    expect(s.customPayment).toBe(0);
  });
});

describe('Canada', () => {
  it('minimum down payment follows the Dec 2024 rules', () => {
    expect(canadianMinimumDown(400_000)).toBe(20_000);
    expect(canadianMinimumDown(800_000)).toBe(55_000);
    expect(canadianMinimumDown(1_499_999)).toBeCloseTo(124_999.9, 1);
    expect(canadianMinimumDown(2_000_000)).toBe(400_000);
  });

  it('CMHC premium tiers', () => {
    expect(cmhcPremiumRate(0.8, 25)).toBeNull();
    expect(cmhcPremiumRate(0.85, 25)).toBe(0.028);
    expect(cmhcPremiumRate(0.9, 25)).toBe(0.031);
    expect(cmhcPremiumRate(0.95, 25)).toBe(0.04);
    expect(cmhcPremiumRate(0.95, 30)).toBeCloseTo(0.042, 6);
    expect(cmhcPremiumRate(0.96, 25)).toBeNull();
  });

  it('adds the CMHC premium to the loan automatically with < 20% down', () => {
    const a = analyzeMortgage(base({ homePrice: 500_000, downPayment: 50_000 }));
    expect(a.insurance.kind).toBe('cmhc');
    expect(a.insurance.premium).toBeCloseTo(450_000 * 0.031, 2);
    expect(a.loanAmount).toBeCloseTo(450_000 * 1.031, 2);
  });

  it('no CMHC with 20% down', () => {
    const a = analyzeMortgage(base({ homePrice: 500_000, downPayment: 100_000 }));
    expect(a.insurance.kind).toBe('none');
    expect(a.loanAmount).toBe(400_000);
  });

  it('flags an insured mortgage exceeding 30 years', () => {
    const a = analyzeMortgage(base({ homePrice: 500_000, downPayment: 50_000, amortizationYears: 35 }));
    expect(a.notes.some((n) => n.level === 'error' && n.text.includes('limited to a 30-year amortization'))).toBe(true);
  });

  it('flags a down payment below the legal minimum and does not add CMHC insurance', () => {
    const a = analyzeMortgage(base({ homePrice: 800_000, downPayment: 40_000 }));
    expect(a.notes.some((n) => n.level === 'error')).toBe(true);
    expect(a.insurance.kind).toBe('none');
    expect(a.insurance.premium).toBe(0);
    expect(a.loanAmount).toBe(760_000);

    // Default $770k Canadian home with 5% down ($38,500 < $52,000 minimum)
    const belowMin = analyzeMortgage(base({ homePrice: 770_000, downPayment: 38_500, amortizationYears: 30 }));
    expect(belowMin.insurance.kind).toBe('none');
    expect(belowMin.loanAmount).toBe(731_500);
    expect(belowMin.notes.some((n) => n.level === 'error' && n.text.includes('52,000'))).toBe(true);
    expect(computeBasePayment(belowMin.inputs).loanAmount).toBe(731_500);
  });
});

describe('United States', () => {
  it('charges PMI under 20% down and stops at 78% LTV', () => {
    const a = analyzeMortgage(
      base({ country: 'US', homePrice: 400_000, downPayment: 20_000, annualRate: 6.5, amortizationYears: 30, pmiRate: 0.5 })
    );
    expect(a.insurance.kind).toBe('pmi');
    expect(a.insurance.pmiMonthly).toBeCloseTo((380_000 * 0.005) / 12, 2);
    expect(a.insurance.pmiEndDate).not.toBeNull();
    expect(a.insurance.pmiTotal).toBeGreaterThan(0);
    // PMI must be included in the monthly housing cost.
    expect(a.monthlyHousingCost).toBeCloseTo(a.monthlyEquivalent + a.insurance.pmiMonthly, 2);
  });

  it('no PMI at 20% down, and no CMHC outside Canada', () => {
    const a = analyzeMortgage(base({ country: 'US', homePrice: 400_000, downPayment: 80_000 }));
    expect(a.insurance.kind).toBe('none');
    const uk = analyzeMortgage(base({ country: 'UK', homePrice: 400_000, downPayment: 20_000 }));
    expect(uk.insurance.kind).toBe('none');
    expect(uk.loanAmount).toBe(380_000);
  });
});

describe('existing mortgage mode', () => {
  it('uses the current balance and skips insurance', () => {
    const a = analyzeMortgage(base({ mode: 'existing', currentBalance: 250_000, amortizationYears: 18 }));
    expect(a.loanAmount).toBe(250_000);
    expect(a.insurance.kind).toBe('none');
    expect(a.plan.numPayments).toBe(216);
  });
});

describe('housing costs', () => {
  it('adds tax, insurance, fees and extraMonthly to the monthly cost but not to the loan', () => {
    const a = analyzeMortgage(
      base({ propertyTaxYearly: 6000, homeInsuranceYearly: 1200, feesMonthly: 300, extraMonthly: 250 })
    );
    const plain = analyzeMortgage(base());
    expect(a.monthlyHousingCost).toBeCloseTo(a.monthlyEquivalent + 250 + 500 + 100 + 300, 2);
    expect(a.loanAmount).toBe(plain.loanAmount);
  });

  it('a zero entered by the user stays zero', () => {
    const a = analyzeMortgage(base({ propertyTaxYearly: 0, pmiRate: 0, country: 'US', downPayment: 20_000 }));
    expect(a.inputs.propertyTaxYearly).toBe(0);
    expect(a.insurance.kind).toBe('none');
  });

  it('formats money and dates consistently using cached Intl formatters', () => {
    const d = new Date(2026, 10, 15);
    expect(mtgFormatMoney(1234.56, 'CA', false)).toContain('1,235');
    expect(mtgFormatMoney(1234.56, 'CA', true)).toContain('1,234.56');
    expect(mtgFormatMonthYear(d, 'US')).toContain('2026');
    expect(mtgFormatMonthYear(null, 'US')).toBe('—');
    expect(formatShortDate(d, 'CA', false)).toContain('Nov');
    expect(formatShortDate(d, 'CA', true)).toContain('15');
  });
});

describe('inputs and dates', () => {
  it('sanitizes bad values and invalid calendar dates', () => {
    const s = mtgSanitizeInputs({
      homePrice: -5,
      downPayment: 1e12,
      annualRate: NaN,
      amortizationYears: 99,
      frequency: 'daily' as never,
      startDate: '2026-13-45'
    });
    expect(s.homePrice).toBe(0);
    expect(s.downPayment).toBe(0);
    expect(s.annualRate).toBe(MTG_DEFAULT_INPUTS.annualRate);
    expect(s.amortizationYears).toBe(40);
    expect(s.frequency).toBe('monthly');
    expect(s.startDate).toBe(MTG_DEFAULT_INPUTS.startDate);
    expect(s.extraMonthlyTiming).toBe('end');
    expect(mtgSanitizeInputs({ extraMonthlyTiming: 'start' }).extraMonthlyTiming).toBe('start');
    expect(mtgSanitizeInputs({ extraMonthlyTiming: 'middle' as never }).extraMonthlyTiming).toBe('end');
    expect(s.lumpSumTiming).toBe('end');
    expect(mtgSanitizeInputs({ lumpSumTiming: 'start' }).lumpSumTiming).toBe('start');
    expect(mtgSanitizeInputs({ lumpSumTiming: 'middle' as never }).lumpSumTiming).toBe('end');

    // Canada defaults to 25-year amortization for both purchase ("Buying a home") and existing ("I have a mortgage")
    expect(MTG_DEFAULT_INPUTS.amortizationYears).toBe(25);
    expect(mtgSanitizeInputs({ country: 'CA', mode: 'purchase' }).amortizationYears).toBe(25);
    expect(mtgSanitizeInputs({ country: 'CA', mode: 'existing' }).amortizationYears).toBe(25);
    expect(mtgSanitizeInputs({ country: 'US' }).amortizationYears).toBe(30);
    expect(mtgSanitizeInputs({ country: 'AU' }).amortizationYears).toBe(30);
  });

  it('mtgParseDate("") falls back to 2026-01-01 instead of 1900-01-01 and mtgIsoDate() zero-pads years < 1000', () => {
    expect(mtgIsoDate(mtgParseDate(''))).toBe('2026-01-01');
    expect(mtgIsoDate(mtgParseDate('   '))).toBe('2026-01-01');
    expect(mtgIsoDate(mtgParseDate('not-a-date'))).toBe('2026-01-01');
    expect(mtgIsoDate(mtgParseDate('2026-02-30'))).toBe('2026-01-01');
    expect(mtgIsoDate(mtgParseDate('2026-13-01'))).toBe('2026-01-01');

    // Valid sub-1000 years preserve exact fullYear (avoiding JS 0..99 -> 1900..1999 shift) and pad to 4 digits
    const y42 = mtgParseDate('0042-05-09');
    expect(y42.getFullYear()).toBe(42);
    expect(mtgIsoDate(y42)).toBe('0042-05-09');

    const y5 = new Date(2000, 0, 2);
    y5.setFullYear(5, 0, 2);
    expect(mtgIsoDate(y5)).toBe('0005-01-02');

    const y500 = new Date(2000, 11, 31);
    y500.setFullYear(500, 11, 31);
    expect(mtgIsoDate(y500)).toBe('0500-12-31');
    expect(mtgIsoDate(mtgParseDate('2026-06-15'))).toBe('2026-06-15');
  });

  it('clamps month-end dates instead of overflowing', () => {
    const start = new Date(2026, 0, 31);
    expect(paymentDate(start, 2, 'monthly').getMonth()).toBe(1); // Feb, not Mar
    expect(paymentDate(start, 2, 'monthly').getDate()).toBe(28);
    expect(paymentDate(start, 3, 'monthly').getDate()).toBe(31);
  });

  it('bi-weekly dates advance 14 days', () => {
    const start = new Date(2026, 0, 1);
    expect(paymentDate(start, 2, 'bi-weekly').getDate()).toBe(15);
  });

  it('semi-monthly dates always produce two payments in February without overflowing into March', () => {
    const start15 = new Date(2026, 0, 15);
    // Payment 3 (1st Feb) & Payment 4 (2nd Feb)
    expect(paymentDate(start15, 3, 'semi-monthly').getMonth()).toBe(1);
    expect(paymentDate(start15, 3, 'semi-monthly').getDate()).toBe(15);
    expect(paymentDate(start15, 4, 'semi-monthly').getMonth()).toBe(1);
    expect(paymentDate(start15, 4, 'semi-monthly').getDate()).toBe(28);
    // Payment 5 (1st Mar)
    expect(paymentDate(start15, 5, 'semi-monthly').getMonth()).toBe(2);
    expect(paymentDate(start15, 5, 'semi-monthly').getDate()).toBe(15);
  });

  it('preserves extra payment on final scheduled period when lump sum clears remaining balance', () => {
    const s = buildSchedule({
      principal: 12_000,
      annualRate: 5,
      compounding: 'monthly',
      years: 1,
      frequency: 'monthly',
      startDate: '2026-01-01',
      annualLumpSum: 500
    });
    const last = s.rows.at(-1)!;
    expect(last.n).toBe(12);
    expect(last.balance).toBe(0);
    // On a 1-year schedule, the regular scheduled payment alone clears the final period,
    // and when extra is applied before scheduled clears it (e.g. when owing > scheduled), extra is preserved.
    const sWithMonthlyExtra = buildSchedule({
      principal: 12_000,
      annualRate: 5,
      compounding: 'monthly',
      years: 1,
      frequency: 'monthly',
      startDate: '2026-01-01',
      extraMonthly: 100
    });
    expect(sWithMonthlyExtra.rows.some((r) => r.extra > 0)).toBe(true);
    expect(sWithMonthlyExtra.rows.at(-1)!.balance).toBe(0);
  });

  it('sets pmiEndDate to payoffDate when a lump sum clears the loan from >78% LTV on the final row', () => {
    const a = analyzeMortgage(
      base({
        country: 'US',
        homePrice: 400_000,
        downPayment: 20_000,
        annualRate: 6,
        amortizationYears: 30,
        pmiRate: 0.5,
        annualLumpSum: 400_000
      })
    );
    expect(a.insurance.kind).toBe('pmi');
    expect(a.insurance.pmiEndDate).not.toBeNull();
    expect(a.insurance.pmiEndDate).toEqual(a.plan.payoffDate);
  });

  it('payoff date reflects the plan', () => {
    const a = analyzeMortgage(base({ amortizationYears: 25 }));
    expect(a.plan.payoffDate!.getFullYear()).toBe(2050);
    expect(a.plan.payoffDate!.getMonth()).toBe(11);
  });

  it('supports decimal amortization years (e.g. 12.5 years)', () => {
    const s = mtgSanitizeInputs({ amortizationYears: 12.5 });
    expect(s.amortizationYears).toBe(12.5);
    const a = analyzeMortgage(base({ amortizationYears: 12.5 }));
    expect(a.plan.numPayments).toBe(150);
  });

  it('rejects Object.prototype keys for country and frequency', () => {
    const s = mtgSanitizeInputs({
      country: 'toString' as never,
      frequency: 'constructor' as never
    });
    expect(s.country).toBe('CA');
    expect(s.frequency).toBe('monthly');
  });

  it('round-trips URL query parameters and clamps customPayment to [basePayment, maxPayment]', () => {
    expect(mtgParseUrlInputs('')).toBeNull();
    expect(mtgParseUrlInputs('?foo=bar')).toBeNull();

    const raw = base({
      country: 'US',
      mode: 'purchase',
      homePrice: 650_000,
      downPayment: 130_000,
      annualRate: 5.75,
      amortizationYears: 30,
      frequency: 'accelerated-bi-weekly',
      extraMonthly: 250,
      extraMonthlyTiming: 'start',
      annualLumpSum: 5000,
      lumpSumTiming: 'start',
      paymentIncreaseEnabled: true,
      customPayment: 999_999, // way above 2x cap
      propertyTaxYearly: 4800,
      homeInsuranceYearly: 1500,
      feesMonthly: 200
    });

    const params = mtgSerializeUrlInputs(raw);
    const parsed = mtgParseUrlInputs(params.toString());
    expect(parsed).not.toBeNull();

    const expectedAnalysis = analyzeMortgage(raw);
    // Serialized cp must be clamped to maxPayment (2x basePayment)
    expect(parsed!.customPayment).toBeCloseTo(expectedAnalysis.maxPayment, 2);

    const roundTrip = analyzeMortgage(parsed!);
    expect(roundTrip.inputs.country).toBe('US');
    expect(roundTrip.inputs.homePrice).toBe(650_000);
    expect(roundTrip.inputs.downPayment).toBe(130_000);
    expect(roundTrip.inputs.annualRate).toBe(5.75);
    expect(roundTrip.inputs.amortizationYears).toBe(30);
    expect(roundTrip.inputs.frequency).toBe('accelerated-bi-weekly');
    expect(roundTrip.inputs.extraMonthly).toBe(250);
    expect(roundTrip.inputs.extraMonthlyTiming).toBe('start');
    expect(roundTrip.inputs.annualLumpSum).toBe(5000);
    expect(roundTrip.inputs.lumpSumTiming).toBe('start');
    expect(roundTrip.inputs.paymentIncreaseEnabled).toBe(true);
    expect(roundTrip.plan.regularPayment).toBeCloseTo(expectedAnalysis.plan.regularPayment, 2);
    expect(roundTrip.plan.totalInterest).toBeCloseTo(expectedAnalysis.plan.totalInterest, 2);
    expect(params.get('extraTiming')).toBe('start');
    expect(params.get('lumpTiming')).toBe('start');

    // End-of-month / end-of-year (defaults) omit timing params and round-trip to 'end'
    const endParams = mtgSerializeUrlInputs(
      base({ extraMonthly: 250, extraMonthlyTiming: 'end', annualLumpSum: 5000, lumpSumTiming: 'end' })
    );
    expect(endParams.has('extraTiming')).toBe(false);
    expect(endParams.has('lumpTiming')).toBe(false);
    expect(mtgSanitizeInputs(mtgParseUrlInputs(endParams.toString())!).extraMonthlyTiming).toBe('end');
    expect(mtgSanitizeInputs(mtgParseUrlInputs(endParams.toString())!).lumpSumTiming).toBe('end');

    // Existing mode URL serialization
    const existingParams = mtgSerializeUrlInputs(
      base({ mode: 'existing', currentBalance: 315_000, annualRate: 4.5, amortizationYears: 15 })
    );
    expect(existingParams.get('mode')).toBe('existing');
    expect(existingParams.get('balance')).toBe('315000');
    expect(existingParams.has('price')).toBe(false);
    const parsedExisting = mtgParseUrlInputs(existingParams.toString());
    expect(parsedExisting?.mode).toBe('existing');
    expect(parsedExisting?.currentBalance).toBe(315_000);
  });

  it('prevents cent-rounding zero-principal balloons on extreme high-rate long schedules', () => {
    const biWeekly = buildSchedule({
      principal: 100_000,
      annualRate: 30,
      compounding: 'monthly',
      years: 40,
      frequency: 'bi-weekly',
      startDate: '2026-01-01'
    });
    expect(biWeekly.rows[0]!.principal).toBeGreaterThan(0);
    expect(biWeekly.rows.at(-1)!.scheduled).toBeLessThanOrEqual(biWeekly.basePayment! * 1.5);
    expect(biWeekly.rows.at(-1)!.balance).toBe(0);

    const weekly = buildSchedule({
      principal: 500_000,
      annualRate: 30,
      compounding: 'monthly',
      years: 40,
      frequency: 'weekly',
      startDate: '2026-01-01'
    });
    expect(weekly.rows[0]!.principal).toBeGreaterThan(0);
    expect(weekly.rows.at(-1)!.scheduled).toBeLessThanOrEqual(weekly.basePayment! * 1.5);
    expect(weekly.rows.at(-1)!.balance).toBe(0);
  });

  it('does not include extraMonthly in monthlyHousingCost when loanAmount is zero', () => {
    const paidInFull = analyzeMortgage(
      base({
        homePrice: 500_000,
        downPayment: 500_000,
        extraMonthly: 500,
        propertyTaxYearly: 3600
      })
    );
    expect(paidInFull.loanAmount).toBe(0);
    expect(paidInFull.monthlyHousingCost).toBeCloseTo(300, 2);
  });

  it('prevents final-period balloons at 0% interest and extreme semi-annual high-rate schedules', () => {
    const zeroWeekly = buildSchedule({
      principal: 1_000,
      annualRate: 0,
      compounding: 'monthly',
      years: 40,
      frequency: 'weekly',
      startDate: '2026-01-01'
    });
    expect(zeroWeekly.rows.at(-1)!.scheduled).toBeLessThanOrEqual(zeroWeekly.basePayment! * 1.5);
    expect(zeroWeekly.rows.at(-1)!.balance).toBe(0);

    const highSemi = buildSchedule({
      principal: 100_000,
      annualRate: 30,
      compounding: 'semi-annual',
      years: 40,
      frequency: 'monthly',
      startDate: '2026-01-01'
    });
    expect(highSemi.rows.at(-1)!.scheduled).toBeLessThanOrEqual(highSemi.basePayment! * 1.5);
    expect(highSemi.rows.at(-1)!.balance).toBe(0);
  });

  it('ignores non-positive or invalid custom URL parameters and rounds purchase loanAmount to cents', () => {
    const parsedZero = mtgParseUrlInputs('?price=500000&down=100000&custom=0');
    expect(parsedZero?.paymentIncreaseEnabled).toBeUndefined();
    const parsedBad = mtgParseUrlInputs('?price=500000&down=100000&custom=abc');
    expect(parsedBad?.paymentIncreaseEnabled).toBeUndefined();

    const frac = analyzeMortgage(base({ homePrice: 500_000.123, downPayment: 100_000.456 }));
    expect(frac.loanAmount).toBe(399_999.67);
    expect(computeBasePayment(frac.inputs).loanAmount).toBe(399_999.67);
  });
});


describe('one-time lump sums, AU offset, PMI 80%/78%, LTV cliff, OSFI stress-test, and dossier helpers', () => {
  it('applies a one-time lump sum on the specified date and matches simulateScheduleSummary', () => {
    const plain = analyzeMortgage(base({ startDate: '2026-01-01', amortizationYears: 25 }));
    const withOnce = analyzeMortgage(
      base({
        startDate: '2026-01-01',
        amortizationYears: 25,
        oneTimeLumpSum: 15_000,
        oneTimeLumpSumDate: '2026-04-01'
      })
    );
    expect(withOnce.hasStrategy).toBe(true);
    expect(withOnce.interestSaved).toBeGreaterThan(15_000);
    // Payment #4 is April 1, 2026
    expect(withOnce.plan.rows[3]!.extra).toBeCloseTo(15_000, 2);
    expect(withOnce.plan.rows[0]!.extra).toBe(0);
    expect(withOnce.plan.rows[4]!.extra).toBe(0);
    expect(withOnce.plan.totalInterest).toBeLessThan(plain.plan.totalInterest);

    const summary = simulateScheduleSummary({
      principal: withOnce.loanAmount,
      annualRate: 5,
      compounding: 'semi-annual',
      years: 25,
      frequency: 'monthly',
      startDate: '2026-01-01',
      oneTimeLumpSum: 15_000,
      oneTimeLumpSumDate: '2026-04-01'
    });
    expect(summary.totalInterest).toBe(withOnce.plan.totalInterest);
    expect(summary.numPayments).toBe(withOnce.plan.numPayments);
  });

  it('models Australian offset accounts without altering contractual base payment', () => {
    const noOffset = analyzeMortgage(
      base({ country: 'AU', homePrice: 800_000, downPayment: 160_000, annualRate: 6, amortizationYears: 30 })
    );
    const withOffset = analyzeMortgage(
      base({
        country: 'AU',
        homePrice: 800_000,
        downPayment: 160_000,
        annualRate: 6,
        amortizationYears: 30,
        offsetBalance: 80_000
      })
    );
    expect(withOffset.basePayment).toBe(noOffset.basePayment);
    expect(withOffset.hasStrategy).toBe(true);
    expect(withOffset.plan.totalInterest).toBeLessThan(noOffset.plan.totalInterest);
    expect(withOffset.monthsSaved).toBeGreaterThan(24);
    expect(withOffset.notes.some((n) => n.text.includes('Offset account active'))).toBe(true);

    // Offset >= balance produces zero interest
    const fullOffset = analyzeMortgage(
      base({
        country: 'AU',
        mode: 'existing',
        currentBalance: 100_000,
        annualRate: 6,
        amortizationYears: 10,
        offsetBalance: 150_000
      })
    );
    expect(fullOffset.plan.totalInterest).toBe(0);
    expect(fullOffset.plan.rows.at(-1)!.balance).toBe(0);

    // Non-AU country ignores offsetBalance
    const caWithOffset = analyzeMortgage(base({ country: 'CA', offsetBalance: 100_000 }));
    const caPlain = analyzeMortgage(base({ country: 'CA' }));
    expect(caWithOffset.plan.totalInterest).toBe(caPlain.plan.totalInterest);
  });

  it('reports both 80% LTV request date and 78% LTV automatic cancellation date for US PMI', () => {
    const a = analyzeMortgage(
      base({
        country: 'US',
        homePrice: 500_000,
        downPayment: 50_000,
        annualRate: 6.25,
        amortizationYears: 30,
        pmiRate: 0.5
      })
    );
    expect(a.insurance.kind).toBe('pmi');
    expect(a.insurance.pmiRequestDate).not.toBeNull();
    expect(a.insurance.pmiEndDate).not.toBeNull();
    expect(a.insurance.pmiRequestDate!.getTime()).toBeLessThan(a.insurance.pmiEndDate!.getTime());
    expect(a.notes.some((n) => n.text.includes('80% LTV') && n.text.includes('78% LTV'))).toBe(true);
  });

  it('surfaces actionable LTV cliff nudges between 16% and 19.9% down in CA and US', () => {
    const caCliff = analyzeMortgage(base({ country: 'CA', homePrice: 770_000, downPayment: 138_600 })); // 18% down
    const caNote = caCliff.notes.find((n) => n.text.includes('LTV cliff') && n.text.includes('CMHC'));
    expect(caNote).toBeDefined();
    expect(caNote?.action?.patch.downPayment).toBe(154_000);

    const usCliff = analyzeMortgage(
      base({ country: 'US', homePrice: 500_000, downPayment: 90_000, pmiRate: 0.6 }) // 18% down
    );
    const usNote = usCliff.notes.find((n) => n.text.includes('LTV cliff') && n.text.includes('PMI'));
    expect(usNote).toBeDefined();
    expect(usNote?.action?.patch.downPayment).toBe(100_000);

    // No cliff nudge at 20% down
    const conventional = analyzeMortgage(base({ country: 'CA', homePrice: 770_000, downPayment: 154_000 }));
    expect(conventional.notes.some((n) => n.text.includes('LTV cliff'))).toBe(false);
  });

  it('computes Canada OSFI stress-test reference in purchase mode only', () => {
    const caLow = analyzeMortgage(base({ country: 'CA', annualRate: 2.5 }));
    expect(caLow.stressTest?.qualifyingRate).toBe(5.25);

    const caNormal = analyzeMortgage(base({ country: 'CA', annualRate: 5 }));
    expect(caNormal.stressTest?.qualifyingRate).toBe(7);
    expect(caNormal.stressTest!.qualifyingMonthlyPayment).toBeGreaterThan(caNormal.monthlyEquivalent);
    expect(caNormal.notes.some((n) => n.text.includes('OSFI stress-test'))).toBe(true);

    const caExisting = analyzeMortgage(base({ country: 'CA', mode: 'existing', currentBalance: 500_000 }));
    expect(caExisting.stressTest).toBeUndefined();

    const usPurchase = analyzeMortgage(base({ country: 'US', annualRate: 6 }));
    expect(usPurchase.stressTest).toBeUndefined();
  });

  it('computes guaranteed effective annual return and pre-tax equivalent range', () => {
    const earCA = effectiveAnnualRate(5, 'semi-annual');
    expect(earCA).toBeCloseTo(5.0625, 4);
    const preTax = equivalentPreTaxRange(earCA);
    expect(preTax.low).toBeCloseTo(7.79, 1);
    expect(preTax.high).toBeCloseTo(9.55, 1);

    const earUS = effectiveAnnualRate(5, 'monthly');
    expect(earUS).toBeCloseTo(5.1162, 3);
    expect(effectiveAnnualRate(0, 'semi-annual')).toBe(0);
  });

  it('formats and parses comma-formatted currency inputs with caret preservation', () => {
    expect(mtgParseCurrencyInput('770,000')).toBe(770_000);
    expect(mtgParseCurrencyInput('$1,250,500.75')).toBe(1_250_500.75);
    expect(mtgFormatCurrencyInput(770_000)).toBe('770,000');
    expect(mtgFormatCurrencyInput(3287.45, 2)).toBe('3,287.45');

    const live1 = mtgFormatLiveCurrencyInput('770000', 6);
    expect(live1.value).toBe('770,000');
    expect(live1.caret).toBe(7);

    // Caret in middle of number stays aligned after comma insertion
    const live2 = mtgFormatLiveCurrencyInput('154000', 3);
    expect(live2.value).toBe('154,000');
    expect(live2.caret).toBe(3);

    // Preserves trailing decimal while typing
    const live3 = mtgFormatLiveCurrencyInput('3287.', 5);
    expect(live3.value).toBe('3,287.');
    expect(live3.caret).toBe(6);
  });

  it('exports self-documenting CSV with 6 scenario header rows, cumulative columns, descriptive filename, and executive summary brief', () => {
    const a = analyzeMortgage(base({ country: 'CA', homePrice: 770_000, downPayment: 154_000, annualRate: 5 }));
    expect(mtgBuildCsvFilename(a)).toBe('truemortgagemath-CA-616k-5pct.csv');

    const csv = mtgBuildScheduleCsv(a);
    const lines = csv.split('\n');
    expect(lines[0]).toContain('Country,Canada (CAD · $)');
    expect(lines[1]).toContain('Home Price,"$770,000');
    expect(lines[2]).toContain('Loan Amount,"$616,000');
    expect(lines[3]).toContain('Rate & Compounding,5% (semi-annual compounding · 5.06% effective annual)');
    expect(lines[4]).toContain('Payment Frequency,"Monthly ($3,582.69 per month · Start: 2026-01-01)"');
    expect(lines[5]).toBe('Extra Payments,None');
    expect(lines[6]).toBe('');
    expect(lines[7]).toBe(
      'Payment #,Date,Payment ($),Interest ($),Principal ($),Extra ($),Balance ($),Cumulative Interest ($),Cumulative Principal Paid ($)'
    );
    const lastCols = lines.at(-1)!.split(',');
    expect(parseFloat(lastCols[7]!)).toBeCloseTo(a.plan.totalInterest, 1);
    expect(parseFloat(lastCols[8]!)).toBeCloseTo(a.loanAmount, 1);

    const brief = mtgBuildExecutiveSummary(a);
    expect(brief).toContain('True Mortgage Math — Executive Summary (Canada)');
    expect(brief).toContain('$616,000');
    expect(brief).toContain('repaid per');
  });

  it('uses £ everywhere in UK CSV, Executive Summary, and currency helpers, and defines regional prepayment-cap caveats for all 5 markets', () => {
    expect(mtgCurrencySymbol('UK')).toBe('£');
    for (const c of ['CA', 'US', 'AU', 'NZ'] as const) {
      expect(mtgCurrencySymbol(c)).toBe('$');
    }
    for (const c of ['CA', 'US', 'UK', 'AU', 'NZ'] as const) {
      expect(MTG_REGIONS[c].prepaymentCapCaveat.length).toBeGreaterThan(25);
    }

    const uk = analyzeMortgage(
      base({
        country: 'UK',
        homePrice: 500_000,
        downPayment: 100_000,
        annualRate: 4.75,
        amortizationYears: 25,
        termYears: 5,
        extraMonthly: 200,
        annualLumpSum: 5_000,
        oneTimeLumpSum: 10_000,
        oneTimeLumpSumDate: '2027-01-01'
      })
    );

    const ukCsv = mtgBuildScheduleCsv(uk);
    expect(ukCsv).not.toContain('$');
    const ukLines = ukCsv.split('\n');
    expect(ukLines[0]).toContain('Country,United Kingdom (GBP · £)');
    expect(ukLines[1]).toContain('£500,000');
    expect(ukLines[1]).toContain('Deposit: £100,000');
    expect(ukLines[2]).toContain('£400,000');
    expect(ukLines[3]).toContain('4.75% (monthly compounding');
    expect(ukLines[4]).toContain('£');
    expect(ukLines[5]).toContain('+£200/mo');
    expect(ukLines[5]).toContain('£5,000/yr');
    expect(ukLines[5]).toContain('£10,000 one-time');
    expect(ukLines[7]).toBe(
      'Payment #,Date,Payment (£),Interest (£),Principal (£),Extra (£),Balance (£),Cumulative Interest (£),Cumulative Principal Paid (£)'
    );

    const ukBrief = mtgBuildExecutiveSummary(uk);
    expect(ukBrief).not.toContain('$');
    expect(ukBrief).toContain('United Kingdom');
    expect(ukBrief).toContain('£400,000');
    expect(ukBrief).toContain('repaid per £1 borrowed');
    expect(ukBrief).toContain('Extra Monthly: £200/mo');
    expect(ukBrief).toContain('Yearly Lump Sum: £5,000/yr');
    expect(ukBrief).toContain('One-Time Lump Sum: £10,000');
  });

  it('round-trips term, one-time lump sum, and AU offset via URL parameters', () => {
    const raw = base({
      country: 'AU',
      termYears: 3,
      oneTimeLumpSum: 25_000,
      oneTimeLumpSumDate: '2026-06-01',
      offsetBalance: 45_000
    });
    const params = mtgSerializeUrlInputs(raw);
    expect(params.get('term')).toBe('3');
    expect(params.get('once')).toBe('25000');
    expect(params.get('onceDate')).toBe('2026-06-01');
    expect(params.get('offset')).toBe('45000');

    const parsed = mtgParseUrlInputs(params.toString());
    const sanitized = mtgSanitizeInputs(parsed!);
    expect(sanitized.termYears).toBe(3);
    expect(sanitized.oneTimeLumpSum).toBe(25_000);
    expect(sanitized.oneTimeLumpSumDate).toBe('2026-06-01');
    expect(sanitized.offsetBalance).toBe(45_000);
  });

  it('prevents final-period balloons across extreme high-rate weekly and bi-weekly schedules', () => {
    const extremes = [
      { principal: 43_106, annualRate: 25, compounding: 'monthly' as const, years: 40, frequency: 'weekly' as const },
      { principal: 95_054, annualRate: 29, compounding: 'semi-annual' as const, years: 40, frequency: 'weekly' as const },
      { principal: 7_475, annualRate: 20, compounding: 'monthly' as const, years: 40, frequency: 'weekly' as const },
      { principal: 1_452_643.76, annualRate: 27.15, compounding: 'monthly' as const, years: 40, frequency: 'bi-weekly' as const }
    ];
    for (const c of extremes) {
      const s = buildSchedule({ ...c, startDate: '2026-01-01' });
      const last = s.rows.at(-1)!;
      expect(last.balance).toBe(0);
      expect(last.scheduled).toBeLessThanOrEqual(s.basePayment! * 1.5 + 0.01);
      const repaid = s.rows.reduce((t, r) => t + r.principal + r.extra, 0);
      expect(repaid).toBeCloseTo(c.principal, 1);
    }
  });

  it('maintains monthly compounding EAR equivalence across payment frequencies', () => {
    const earMonthly = Math.pow(1 + periodicRate(6, 'monthly', 12), 12) - 1;
    const earBiWeekly = Math.pow(1 + periodicRate(6, 'monthly', 26), 26) - 1;
    const earWeekly = Math.pow(1 + periodicRate(6, 'monthly', 52), 52) - 1;
    expect(earBiWeekly).toBeCloseTo(earMonthly, 10);
    expect(earWeekly).toBeCloseTo(earMonthly, 10);
  });

  it('applies CMHC insurance consistently at the $0.50 minimum-down rounding boundary and uses accurate LTV cliff wording', () => {
    const edge = analyzeMortgage(base({ country: 'CA', homePrice: 499_990, downPayment: 24_999, annualRate: 5, amortizationYears: 25 }));
    expect(edge.insurance.kind).toBe('cmhc');
    expect(edge.insurance.premiumRate).toBe(0.04);
    expect(edge.insurance.premium).toBeGreaterThan(18_000);
    expect(edge.notes.some((n) => n.level === 'error')).toBe(false);

    const cliff = analyzeMortgage(base({ country: 'CA', homePrice: 770_000, downPayment: 138_600 }));
    const cliffNote = cliff.notes.find((n) => n.text.includes('LTV cliff'));
    expect(cliffNote?.text).toContain('20% down (80% LTV)');
  });

  it('does not flag prepayment caps or active strategy when oneTimeLumpSumDate falls after payoff', () => {
    const postPayoff = analyzeMortgage(
      base({
        country: 'CA',
        mode: 'existing',
        currentBalance: 300_000,
        annualRate: 5,
        amortizationYears: 5,
        startDate: '2026-01-01',
        oneTimeLumpSum: 100_000,
        oneTimeLumpSumDate: '2035-01-01'
      })
    );
    expect(postPayoff.hasStrategy).toBe(false);
    expect(postPayoff.notes.some((n) => n.level === 'warn')).toBe(false);
    expect(postPayoff.notes.some((n) => n.text.includes('falls after the loan is paid off'))).toBe(true);
  });

  it('eliminates negative zero, guards invalid dates/durations, and keeps leading-decimal & zero-decimal caret formatting exact', () => {
    expect(mtgFormatMoney(-0, 'CA')).toBe('$0');
    expect(mtgFormatMoney(-0.4, 'US', false)).toBe('$0');
    expect(mtgFormatMoney(-0.004, 'US', true)).toBe('$0.00');
    expect(mtgFormatMoney(-0.4, 'UK', false)).toBe('£0');
    expect(mtgFormatSignedMoney(-0.4, 'CA', false, '/mo')).toBe('+$0/mo');
    expect(mtgFormatSignedMoney(-Infinity, 'US')).toBe('+$0');
    expect(mtgFormatDuration(NaN)).toBe('0 mos');
    expect(mtgFormatDuration(Infinity)).toBe('0 mos');
    expect(mtgFormatMonthYear(new Date('invalid'), 'CA')).toBe('—');
    expect(formatShortDate(new Date('invalid'), 'CA')).toBe('—');

    expect(mtgFormatLiveCurrencyInput('.', 1, 2)).toEqual({ value: '0.', caret: 2 });
    expect(mtgFormatLiveCurrencyInput('.5', 2, 2)).toEqual({ value: '0.5', caret: 3 });
    expect(mtgFormatLiveCurrencyInput('.5', 1, 2)).toEqual({ value: '0.5', caret: 2 });
    expect(mtgFormatLiveCurrencyInput('1234.5', 6, 0)).toEqual({ value: '1,234', caret: 5 });
  });

  it('applies multiple scheduled lump sums across dates, sums same-period entries, and matches simulateScheduleSummary', () => {
    const single = analyzeMortgage(
      base({
        homePrice: 770_000,
        downPayment: 154_000,
        annualRate: 5,
        amortizationYears: 25,
        startDate: '2026-01-01',
        oneTimeLumpSum: 50_000,
        oneTimeLumpSumDate: '2027-07-01'
      })
    );
    const multi = analyzeMortgage(
      base({
        homePrice: 770_000,
        downPayment: 154_000,
        annualRate: 5,
        amortizationYears: 25,
        startDate: '2026-01-01',
        oneTimeLumpSum: 50_000,
        oneTimeLumpSumDate: '2027-07-01',
        additionalLumpSums: [
          { amount: 25_000, date: '2028-07-01' },
          { amount: 15_000, date: '2029-07-01' }
        ]
      })
    );

    expect(multi.hasStrategy).toBe(true);
    expect(multi.plan.totalInterest).toBeLessThan(single.plan.totalInterest);
    expect(multi.plan.numPayments).toBeLessThan(single.plan.numPayments);
    // Period 19 = 2027-07-01, Period 31 = 2028-07-01, Period 43 = 2029-07-01
    expect(multi.plan.rows[18]!.extra).toBe(50_000);
    expect(multi.plan.rows[30]!.extra).toBe(25_000);
    expect(multi.plan.rows[42]!.extra).toBe(15_000);

    const summary = simulateScheduleSummary({
      principal: multi.loanAmount,
      annualRate: 5,
      compounding: 'semi-annual',
      years: 25,
      frequency: 'monthly',
      startDate: '2026-01-01',
      oneTimeLumpSum: 50_000,
      oneTimeLumpSumDate: '2027-07-01',
      additionalLumpSums: [
        { amount: 25_000, date: '2028-07-01' },
        { amount: 15_000, date: '2029-07-01' }
      ]
    });
    expect(summary.totalInterest).toBe(multi.plan.totalInterest);
    expect(summary.numPayments).toBe(multi.plan.numPayments);
    expect(summary.totalExtra).toBe(90_000);

    // Same-date lump sums sum cleanly into one period
    const sameDate = analyzeMortgage(
      base({
        homePrice: 770_000,
        downPayment: 154_000,
        annualRate: 5,
        amortizationYears: 25,
        startDate: '2026-01-01',
        oneTimeLumpSum: 20_000,
        oneTimeLumpSumDate: '2027-07-01',
        additionalLumpSums: [{ amount: 30_000, date: '2027-07-01' }]
      })
    );
    expect(sameDate.plan.rows[18]!.extra).toBe(50_000);
    expect(sameDate.plan.totalInterest).toBe(single.plan.totalInterest);
  });

  it('evaluates annual prepayment caps per loan year and round-trips multiple lump sums via URL & brief', () => {
    // CA 20% cap on $616k loan = $123,200/yr: $80k in Yr 2 + $80k in Yr 4 stays under cap per year
    const diffYears = analyzeMortgage(
      base({
        country: 'CA',
        homePrice: 770_000,
        downPayment: 154_000,
        annualRate: 5,
        amortizationYears: 25,
        startDate: '2026-01-01',
        oneTimeLumpSum: 80_000,
        oneTimeLumpSumDate: '2027-07-01',
        additionalLumpSums: [{ amount: 80_000, date: '2029-07-01' }]
      })
    );
    expect(diffYears.notes.some((n) => n.level === 'warn')).toBe(false);

    // $70k + $70k in the SAME loan year ($140k > $123,200) triggers the annual cap warning
    const sameYear = analyzeMortgage(
      base({
        country: 'CA',
        homePrice: 770_000,
        downPayment: 154_000,
        annualRate: 5,
        amortizationYears: 25,
        startDate: '2026-01-01',
        oneTimeLumpSum: 70_000,
        oneTimeLumpSumDate: '2027-02-01',
        additionalLumpSums: [{ amount: 70_000, date: '2027-10-01' }]
      })
    );
    expect(sameYear.notes.some((n) => n.level === 'warn' && n.text.includes('Year-2 lump sums'))).toBe(true);

    // URL round-trip with multiple scheduled lump sums
    const params = mtgSerializeUrlInputs(diffYears.inputs);
    expect(params.get('once')).toBe('80000');
    expect(params.get('onceDate')).toBe('2027-07-01');
    expect(params.get('lumps')).toBe('80000_2029-07-01');

    const hydrated = mtgSanitizeInputs(mtgParseUrlInputs(params.toString())!);
    expect(hydrated.oneTimeLumpSum).toBe(80_000);
    expect(hydrated.oneTimeLumpSumDate).toBe('2027-07-01');
    expect(hydrated.additionalLumpSums).toEqual([{ amount: 80_000, date: '2029-07-01' }]);

    // Executive summary reflects plural "Lump Sums"
    const brief = mtgBuildExecutiveSummary(diffYears);
    expect(brief).toContain('Lump Sums: $80,000 (2027-07-01), $80,000 (2029-07-01)');
  });

  it('detects user country accurately from IANA timezone with BCP-47 locale fallback', () => {
    // Timezone wins even when browser language defaults to en-US
    expect(detectCountry({ timeZone: 'America/Toronto', locales: ['en-US'] })).toBe('CA');
    expect(detectCountry({ timeZone: 'America/Vancouver', locales: ['en-US'] })).toBe('CA');
    expect(detectCountry({ timeZone: 'America/St_Johns', locales: ['en-US'] })).toBe('CA');
    expect(detectCountry({ timeZone: 'America/New_York', locales: ['en-US'] })).toBe('US');
    expect(detectCountry({ timeZone: 'America/Indiana/Indianapolis', locales: ['en-US'] })).toBe('US');
    expect(detectCountry({ timeZone: 'Pacific/Honolulu', locales: ['en-US'] })).toBe('US');
    expect(detectCountry({ timeZone: 'Europe/London', locales: ['en-US'] })).toBe('UK');
    expect(detectCountry({ timeZone: 'Australia/Sydney', locales: ['en-US'] })).toBe('AU');
    expect(detectCountry({ timeZone: 'Australia/Perth', locales: ['en-US'] })).toBe('AU');
    expect(detectCountry({ timeZone: 'Pacific/Auckland', locales: ['en-US'] })).toBe('NZ');
    expect(detectCountry({ timeZone: 'Pacific/Chatham', locales: ['en-US'] })).toBe('NZ');

    // Locale fallback when timezone is UTC or outside supported regions
    expect(detectCountry({ timeZone: 'UTC', locales: ['en-GB'] })).toBe('UK');
    expect(detectCountry({ timeZone: 'UTC', locales: ['fr-CA', 'en-US'] })).toBe('CA');
    expect(detectCountry({ timeZone: 'UTC', locales: ['en-NZ'] })).toBe('NZ');
    expect(detectCountry({ timeZone: 'Europe/Paris', locales: ['zh-Hans-AU'] })).toBe('AU');
    expect(detectCountry({ timeZone: 'Asia/Tokyo', locales: ['es-US'] })).toBe('US');

    // Safe fallback to CA when neither timezone nor locale maps to CA/US/UK/AU/NZ
    expect(detectCountry({ timeZone: 'Europe/Berlin', locales: ['de-DE'] })).toBe('CA');
    expect(detectCountry({ timeZone: '', locales: [] })).toBe('CA');
  });

  it('supports New Zealand defaults, offset accounts, >80% LVR Low Equity Margin & cliff nudge, 5% cap, and URL round-trip', () => {
    const defaults = mtgSanitizeInputs({ country: 'NZ' });
    expect(defaults.country).toBe('NZ');
    expect(defaults.amortizationYears).toBe(30);
    expect(defaults.termYears).toBe(2);

    // Offset account saves interest & time, emits offset note, appears in executive brief, and round-trips via URL
    const nzBase = analyzeMortgage(
      base({ country: 'NZ', homePrice: 800_000, downPayment: 160_000, annualRate: 6, amortizationYears: 30, termYears: 2 })
    );
    const nzOffset = analyzeMortgage({ ...nzBase.inputs, offsetBalance: 60_000 });
    expect(nzOffset.hasStrategy).toBe(true);
    expect(nzOffset.interestSaved).toBeGreaterThan(50_000);
    expect(nzOffset.plan.numPayments).toBeLessThan(nzBase.plan.numPayments);
    expect(nzOffset.notes.some((n) => n.text.includes('Offset account active'))).toBe(true);
    expect(mtgBuildExecutiveSummary(nzOffset)).toContain('Offset Account: $60,000');

    const params = mtgSerializeUrlInputs(nzOffset.inputs);
    expect(params.get('country')).toBe('NZ');
    expect(params.get('offset')).toBe('60000');
    const hydrated = mtgSanitizeInputs(mtgParseUrlInputs(params.toString())!);
    expect(hydrated.country).toBe('NZ');
    expect(hydrated.offsetBalance).toBe(60_000);
    expect(hydrated.termYears).toBe(2);

    // >80% LVR triggers Low Equity Margin note + actionable 20% deposit cliff nudge at 18% deposit
    const nzLowEquity = analyzeMortgage(
      base({ country: 'NZ', homePrice: 800_000, downPayment: 144_000, annualRate: 6, amortizationYears: 30, termYears: 2 })
    );
    expect(nzLowEquity.notes.some((n) => n.text.includes('Low Equity Margin'))).toBe(true);
    const cliff = nzLowEquity.notes.find((n) => n.text.includes('LVR cliff'));
    expect(cliff?.action?.label).toBe('Apply 20% deposit');
    expect(cliff?.action?.patch.downPayment).toBe(160_000);

    // 5% annual fixed-term prepayment cap warning uses New Zealand wording
    const nzOverCap = analyzeMortgage({ ...nzBase.inputs, annualLumpSum: 40_000 }); // 5% of $640k = $32k
    expect(nzOverCap.notes.some((n) => n.level === 'warn' && n.text.includes('New Zealand lenders'))).toBe(true);
  });

  it('models Australian Lenders Mortgage Insurance (LMI) >80% LVR, supports 0% waiver, LVR cliff nudge, URL round-trip, and localized labels', () => {
    // At 20% deposit (80% LVR), no LMI is charged
    const au80 = analyzeMortgage(
      base({ country: 'AU', homePrice: 800_000, downPayment: 160_000, annualRate: 6, amortizationYears: 30, lmiRate: 2 })
    );
    expect(au80.insurance.kind).toBe('none');
    expect(au80.insurance.premium).toBe(0);
    expect(au80.loanAmount).toBe(640_000);

    // At 18% deposit (82% LVR), 2% LMI is capitalized into the loan and triggers LVR cliff nudge
    const au82 = analyzeMortgage(
      base({ country: 'AU', homePrice: 800_000, downPayment: 144_000, annualRate: 6, amortizationYears: 30, lmiRate: 2 })
    );
    expect(au82.insurance.kind).toBe('lmi');
    expect(au82.insurance.premiumRate).toBeCloseTo(0.02, 6);
    expect(au82.insurance.premium).toBeCloseTo(656_000 * 0.02, 2);
    expect(au82.loanAmount).toBeCloseTo(656_000 * 1.02, 2);
    expect(computeBasePayment(au82.inputs).loanAmount).toBe(au82.loanAmount);
    expect(au82.notes.some((n) => n.text.includes('Lenders Mortgage Insurance (LMI)'))).toBe(true);

    const cliff = au82.notes.find((n) => n.text.includes('LVR cliff') && n.text.includes('LMI'));
    expect(cliff?.action?.label).toBe('Apply 20% deposit');
    expect(cliff?.action?.patch.downPayment).toBe(160_000);

    // Executive brief uses Australian Deposit, LVR, and LMI terminology
    const brief = mtgBuildExecutiveSummary(au82);
    expect(brief).toContain('Deposit:');
    expect(brief).toContain('82.0% LVR');
    expect(brief).toContain('LMI:');

    // Setting lmiRate to 0% models an LMI waiver cleanly
    const auWaived = analyzeMortgage({ ...au82.inputs, lmiRate: 0 });
    expect(auWaived.insurance.kind).toBe('none');
    expect(auWaived.loanAmount).toBe(656_000);

    // URL round-trip & sanitization clamping for lmiRate
    const params = mtgSerializeUrlInputs({ ...au82.inputs, lmiRate: 2.4 });
    expect(params.get('lmi')).toBe('2.4');
    const hydrated = mtgSanitizeInputs(mtgParseUrlInputs(params.toString())!);
    expect(hydrated.lmiRate).toBe(2.4);
    expect(mtgSanitizeInputs({ lmiRate: 99 }).lmiRate).toBe(10);
    expect(mtgSanitizeInputs({ lmiRate: -3 }).lmiRate).toBe(0);

    // Non-CA payment increase note avoids Canada-specific bank brand names
    const usStd = analyzeMortgage(base({ country: 'US', amortizationYears: 30 }));
    const usInc = analyzeMortgage({
      ...usStd.inputs,
      paymentIncreaseEnabled: true,
      customPayment: usStd.basePayment + 300
    });
    expect(usInc.notes.some((n) => n.text.includes('regular payment increase privilege'))).toBe(true);
    expect(usInc.notes.some((n) => n.text.includes('TD Payment Increase'))).toBe(false);
  });

  it('normalizes case-insensitive country-preset URLs and aliases', () => {
    expect(normalizeCountryCode('ca')).toBe('CA');
    expect(normalizeCountryCode('au')).toBe('AU');
    expect(normalizeCountryCode('us')).toBe('US');
    expect(normalizeCountryCode('uk')).toBe('UK');
    expect(normalizeCountryCode('gb')).toBe('UK');
    expect(normalizeCountryCode('nz')).toBe('NZ');
    expect(normalizeCountryCode('  Australia ')).toBe('AU');
    expect(normalizeCountryCode('new-zealand')).toBe('NZ');
    expect(normalizeCountryCode('xx')).toBeNull();

    expect(mtgParseUrlInputs('?country=au')).toEqual({ country: 'AU' });
    expect(mtgParseUrlInputs('?country=ca')).toEqual({ country: 'CA' });
    expect(mtgParseUrlInputs('?country=gb')).toEqual({ country: 'UK' });
    expect(mtgParseUrlInputs('?country=nz')).toEqual({ country: 'NZ' });
    expect(mtgParseUrlInputs('?country=invalid')).toBeNull();

    const auPreset = mtgSanitizeInputs({ country: 'au' as unknown as MortgageInputs['country'] });
    expect(auPreset.country).toBe('AU');
    expect(auPreset.amortizationYears).toBe(30);
    expect(auPreset.termYears).toBe(0);

    const nzPreset = mtgSanitizeInputs({ country: 'nz' as unknown as MortgageInputs['country'] });
    expect(nzPreset.country).toBe('NZ');
    expect(nzPreset.amortizationYears).toBe(30);
    expect(nzPreset.termYears).toBe(2);
  });

  it('rounds half-up symmetrically, parses fr-CA decimal commas, enforces US HPA PMI midpoint & monthly escrow parity, and validates URL enums', () => {
    // 1. Symmetric magnitude-scaled rounding
    expect(mtgRound2(35.855)).toBe(35.86);
    expect(mtgRound2(-35.855)).toBe(-35.86);
    expect(mtgRound2(-1.005)).toBe(-1.01);

    // 2. Quebec fr-CA & European decimal-comma currency parsing
    expect(mtgParseCurrencyInput('500 000,00 $')).toBe(500_000);
    expect(mtgParseCurrencyInput('500 000,50 $')).toBe(500_000.5);
    expect(mtgFormatLiveCurrencyInput('500 000,50', 10, 2).value).toBe('500,000.50');

    // 3. US HPA PMI midpoint cap (12 U.S.C. § 4902(c)) on high-rate 30y loan
    const highRateUs = analyzeMortgage(
      base({ country: 'US', homePrice: 400_000, downPayment: 20_000, annualRate: 12, amortizationYears: 30, pmiRate: 0.5 })
    );
    // Midpoint of 360 months is month 180 -> auto-terminates at or before month 181 (not month 201)
    expect(highRateUs.insurance.pmiTotal).toBeLessThanOrEqual(181 * highRateUs.insurance.pmiMonthly + 0.01);

    // 4. Monthly vs Bi-Weekly US PMI escrow parity (bi-weekly should not overbill monthly PMI)
    const usMonthly = analyzeMortgage(
      base({ country: 'US', homePrice: 500_000, downPayment: 50_000, annualRate: 6, amortizationYears: 30, frequency: 'monthly', pmiRate: 0.5 })
    );
    const usBiweekly = analyzeMortgage(
      base({ country: 'US', homePrice: 500_000, downPayment: 50_000, annualRate: 6, amortizationYears: 30, frequency: 'bi-weekly', pmiRate: 0.5 })
    );
    expect(usBiweekly.insurance.pmiTotal).toBe(usMonthly.insurance.pmiTotal);

    // 5. Invalid URL enum/numeric params do not trigger bogus hydration
    expect(mtgParseUrlInputs('?mode=bogus&freq=daily&price=abc')).toBeNull();

    // 6. Executive summary includes US PMI and payment increase privilege
    const usInc = analyzeMortgage(
      base({ country: 'US', homePrice: 500_000, downPayment: 50_000, annualRate: 6, amortizationYears: 30, pmiRate: 0.5, paymentIncreaseEnabled: true, customPayment: 3200 })
    );
    const brief = mtgBuildExecutiveSummary(usInc);
    expect(brief).toContain('PMI:');
    expect(brief).toContain('Payment Increase Privilege:');

    // 7. CMHC below minimum down error note includes 1-click minimum down fix action
    const belowMin = analyzeMortgage(base({ homePrice: 770_000, downPayment: 38_500 }));
    const minNote = belowMin.notes.find((n) => n.level === 'error' && n.text.includes('52,000'));
    expect(minNote?.action?.patch.downPayment).toBe(52_000);
  });

  it('preserves English comma-grouped currency on Backspace, avoids US PMI early-payoff overbilling, neutralizes CSV formulas, and blocks prototype keys', () => {
    // 1. Backspace on comma-formatted currency must NOT collapse 1000x into decimals
    expect(mtgFormatLiveCurrencyInput('770,00', 6, 2).value).toBe('77,000');
    expect(mtgFormatLiveCurrencyInput('1,000,00', 8, 2).value).toBe('100,000');
    expect(mtgFormatLiveCurrencyInput('3,58', 4, 2).value).toBe('358');
    expect(mtgParseCurrencyInput('770,00')).toBe(77_000);
    // Unambiguous European dot+comma grouping still parses cleanly
    expect(mtgParseCurrencyInput('1.250,75')).toBe(1250.75);

    // 2. US PMI bi-weekly early payoff counts monthly escrow cycles accurately (no double-billing)
    const usFastMonthly = analyzeMortgage(
      base({
        country: 'US',
        homePrice: 400_000,
        downPayment: 40_000,
        annualRate: 6,
        amortizationYears: 30,
        frequency: 'monthly',
        pmiRate: 0.6,
        extraMonthly: 20_000
      })
    );
    const usFastBiweekly = analyzeMortgage(
      base({
        country: 'US',
        homePrice: 400_000,
        downPayment: 40_000,
        annualRate: 6,
        amortizationYears: 30,
        frequency: 'bi-weekly',
        pmiRate: 0.6,
        extraMonthly: 20_000
      })
    );
    expect(Math.abs(usFastBiweekly.insurance.pmiTotal - usFastMonthly.insurance.pmiTotal)).toBeLessThanOrEqual(
      usFastMonthly.insurance.pmiMonthly + 0.01
    );
    const pmiNote = usFastBiweekly.notes.find((n) => n.text.includes('private mortgage insurance (PMI)'));
    expect(pmiNote?.text).toContain('paid off');

    // 3. CSV schedule neutralizes leading formula prefixes on extra-payment summary row
    const extraAnalysis = analyzeMortgage(base({ extraMonthly: 250 }));
    const csvLines = mtgBuildScheduleCsv(extraAnalysis).split('\n');
    expect(csvLines[5]!.startsWith('"+')).toBe(false);
    expect(csvLines[5]!).toContain('+$250/mo');

    // 4. Prototype-chain property names in URL query params are ignored
    expect(mtgParseUrlInputs('?freq=toString&country=CA')).toEqual({ country: 'CA' });
    expect(mtgParseUrlInputs('?freq=constructor')).toBeNull();
  });

  it('excludes post-payoff lump sums from applied helpers, CSV headers, and executive summary (P2-1)', () => {
    const purePostPayoff = analyzeMortgage(
      base({
        country: 'CA',
        mode: 'existing',
        currentBalance: 300_000,
        annualRate: 5,
        amortizationYears: 5,
        frequency: 'bi-weekly',
        startDate: '2026-01-01',
        oneTimeLumpSum: 50_000,
        oneTimeLumpSumDate: '2099-01-01'
      })
    );
    expect(getAppliedLumpSums(purePostPayoff)).toEqual([]);
    const pureCsvLines = mtgBuildScheduleCsv(purePostPayoff).split('\n');
    expect(pureCsvLines[5]).toBe('Extra Payments,None');
    expect(pureCsvLines[5]).not.toContain('50,000');
    const pureBrief = mtgBuildExecutiveSummary(purePostPayoff);
    expect(pureBrief).not.toContain('One-Time Lump Sum');
    expect(pureBrief).not.toContain('50,000');

    const mixed = analyzeMortgage(
      base({
        country: 'CA',
        mode: 'existing',
        currentBalance: 300_000,
        annualRate: 5,
        amortizationYears: 5,
        frequency: 'monthly',
        startDate: '2026-01-01',
        oneTimeLumpSum: 50_000,
        oneTimeLumpSumDate: '2099-01-01',
        additionalLumpSums: [{ amount: 10_000, date: '2027-06-01' }]
      })
    );
    expect(getAppliedLumpSums(mixed)).toEqual([{ amount: 10_000, date: '2027-06-01' }]);
    const mixedCsvLines = mtgBuildScheduleCsv(mixed).split('\n');
    expect(mixedCsvLines[5]).toContain('$10,000 one-time');
    expect(mixedCsvLines[5]).not.toContain('50,000');
    const mixedBrief = mtgBuildExecutiveSummary(mixed);
    expect(mixedBrief).toContain('$10,000');
    expect(mixedBrief).not.toContain('50,000');
  });

  it('aligns extraMonthly and customPayment clamp ceilings to 1e9 for high-value loans (P2-2)', () => {
    const sanitized = mtgSanitizeInputs({
      mode: 'existing',
      currentBalance: 500_000_000,
      annualRate: 12,
      amortizationYears: 25,
      extraMonthly: 25_000_000,
      paymentIncreaseEnabled: true,
      customPayment: 10_532_241.42
    });
    expect(sanitized.extraMonthly).toBe(25_000_000);
    expect(sanitized.customPayment).toBe(10_532_241.42);

    const highVal = analyzeMortgage(
      base({
        country: 'CA',
        mode: 'existing',
        currentBalance: 500_000_000,
        annualRate: 12,
        amortizationYears: 25,
        paymentIncreaseEnabled: true,
        customPayment: 10_532_241.42
      })
    );
    expect(highVal.maxPayment).toBeGreaterThan(1e7);
    expect(highVal.plan.regularPayment).toBeCloseTo(highVal.maxPayment, 1);
    expect(highVal.paymentIncrease).toBeGreaterThan(5_000_000);

    const urlParams = mtgSerializeUrlInputs(highVal.inputs);
    const parsed = mtgParseUrlInputs(urlParams.toString());
    expect(parsed?.customPayment).toBeCloseTo(highVal.maxPayment, 1);
  });

  it('collapses termYears exceeding amortizationYears to Full amortization in sanitizer and exports (P2-3)', () => {
    expect(mtgSanitizeInputs({ amortizationYears: 3, termYears: 5 }).termYears).toBe(0);
    expect(mtgSanitizeInputs({ amortizationYears: 5, termYears: 5 }).termYears).toBe(5);
    expect(mtgSanitizeInputs({ amortizationYears: 5.04, termYears: 5 }).termYears).toBe(5);

    const shortAmort = analyzeMortgage(
      base({
        country: 'CA',
        mode: 'existing',
        currentBalance: 200_000,
        annualRate: 5,
        amortizationYears: 3,
        termYears: 5
      })
    );
    expect(shortAmort.inputs.termYears).toBe(0);
    const csv = mtgBuildScheduleCsv(shortAmort);
    expect(csv).toContain('Full amortization');
    expect(csv).not.toContain('5-Yr Term');
    const brief = mtgBuildExecutiveSummary(shortAmort);
    expect(brief).toContain('| 3 yrs |');
    expect(brief).not.toContain('5-Yr Term');
  });

  it('does not treat a final-payment lump sum with $0 applied extra as an active strategy or export entry (P0-9)', () => {
    const baseline = analyzeMortgage(
      base({
        country: 'CA',
        homePrice: 770_000,
        downPayment: 154_000,
        annualRate: 5,
        amortizationYears: 25,
        startDate: '2026-01-01'
      })
    );
    const lastPayoffIso = mtgIsoDate(baseline.plan.payoffDate!);

    // Lump sum dated on final payment (and 10 days before final payment) where scheduled >= owing -> $0 extra applied
    for (const lumpDate of [lastPayoffIso, '2050-12-20']) {
      const finalLump = analyzeMortgage(
        base({
          country: 'CA',
          homePrice: 770_000,
          downPayment: 154_000,
          annualRate: 5,
          amortizationYears: 25,
          startDate: '2026-01-01',
          oneTimeLumpSum: 200_000,
          oneTimeLumpSumDate: lumpDate
        })
      );
      expect(finalLump.plan.rows.at(-1)!.extra).toBe(0);
      expect(finalLump.hasStrategy).toBe(false);
      expect(finalLump.interestSaved).toBe(0);
      expect(getAppliedLumpSums(finalLump)).toEqual([]);
      expect(finalLump.notes.some((n) => n.level === 'warn')).toBe(false);
      expect(finalLump.notes.some((n) => n.text.includes("isn't applied"))).toBe(true);

      const csvLines = mtgBuildScheduleCsv(finalLump).split('\n');
      expect(csvLines[5]).toBe('Extra Payments,None');
      const brief = mtgBuildExecutiveSummary(finalLump);
      expect(brief).not.toContain('One-Time Lump Sum');
      expect(brief).not.toContain('200,000');
    }

    // Conversely, a final-payment lump sum that genuinely pays off remaining principal (extra > 0) stays applied
    const realFinalPayoff = analyzeMortgage(
      base({
        country: 'CA',
        mode: 'existing',
        currentBalance: 200_000,
        annualRate: 5,
        amortizationYears: 25,
        startDate: '2026-01-01',
        oneTimeLumpSum: 500_000,
        oneTimeLumpSumDate: '2026-02-01'
      })
    );
    expect(realFinalPayoff.plan.numPayments).toBe(2);
    expect(realFinalPayoff.plan.rows.at(-1)!.extra).toBeGreaterThan(100_000);
    expect(realFinalPayoff.hasStrategy).toBe(true);
    expect(getAppliedLumpSums(realFinalPayoff)).toHaveLength(1);
    expect(mtgBuildScheduleCsv(realFinalPayoff).split('\n')[5]).toContain('$500,000 one-time');
    expect(mtgBuildExecutiveSummary(realFinalPayoff)).toContain('$500,000');
  });

  it('clamps effective term pills to Full (0) whenever term exceeds amortization or after switching countries (P2-1)', () => {
    expect(resolveEffectiveTermYears(5, 3)).toBe(0);
    expect(resolveEffectiveTermYears(5, 5)).toBe(5);
    expect(resolveEffectiveTermYears(2, 3)).toBe(2);
    expect(resolveEffectiveTermYears(0, 25)).toBe(0);
    expect(resolveEffectiveTermYears(MTG_REGIONS.UK.defaultTermYears, 1)).toBe(0);
    expect(resolveEffectiveTermYears(MTG_REGIONS.CA.defaultTermYears, 3)).toBe(0);
  });

  it('applies +$0.50 prepayment-cap tolerance, formats sub-$1 payment increases with cents, omits $0 US PMI, and hardens CSV cells (P3-1, P3-2, P3-3, P3-7, P3-9)', () => {
    // P3-1: extraMonthly = 10,266.67 * 12 = 123,200.04 vs $123,200 cap (within $0.50) -> no contradictory cap warning
    const atCap = analyzeMortgage(
      base({
        country: 'CA',
        mode: 'existing',
        currentBalance: 616_000,
        annualRate: 5,
        amortizationYears: 25,
        extraMonthly: 10_266.67
      })
    );
    expect(atCap.notes.some((n) => n.level === 'warn' && n.text.includes('limit penalty-free prepayments'))).toBe(false);

    const overCap = analyzeMortgage(
      base({
        country: 'CA',
        mode: 'existing',
        currentBalance: 616_000,
        annualRate: 5,
        amortizationYears: 25,
        extraMonthly: 10_267.5
      })
    );
    expect(overCap.notes.some((n) => n.level === 'warn' && n.text.includes('limit penalty-free prepayments'))).toBe(true);

    // P3-2: Sub-$0.50 payment increase displays exact cents instead of "$0"
    const basePmt = computeBasePayment(base({ country: 'CA', mode: 'existing', currentBalance: 400_000, annualRate: 5, amortizationYears: 25 })).basePayment;
    const tinyInc = analyzeMortgage(
      base({
        country: 'CA',
        mode: 'existing',
        currentBalance: 400_000,
        annualRate: 5,
        amortizationYears: 25,
        paymentIncreaseEnabled: true,
        customPayment: mtgRound2(basePmt + 0.25)
      })
    );
    const incNote = tinyInc.notes.find((n) => n.text.includes('Payment increase active'));
    expect(incNote?.text).toContain('$0.25');
    expect(incNote?.text).toContain('$3.00/year');

    // P3-3: US PMI rounding to $0.00 on a tiny loan does not set insurance.kind = 'pmi'
    const tinyUs = analyzeMortgage(
      base({
        country: 'US',
        mode: 'purchase',
        homePrice: 50,
        downPayment: 5,
        annualRate: 5,
        amortizationYears: 30,
        pmiRate: 0.1
      })
    );
    expect(tinyUs.insurance.kind).toBe('none');
    expect(tinyUs.insurance.pmiMonthly).toBe(0);

    // P3-7: Extreme tiny accelerated loan avoids >1.5x balloon
    const tinyAccel = buildSchedule({
      principal: 10,
      annualRate: 25,
      compounding: 'monthly',
      years: 30,
      frequency: 'accelerated-weekly',
      startDate: '2026-01-01'
    });
    expect(tinyAccel.rows.at(-1)!.balance).toBe(0);
    expect(tinyAccel.rows.at(-1)!.scheduled).toBeLessThanOrEqual(tinyAccel.basePayment! * 1.5 + 0.01);

    // P3-9: CSV formula injection neutralizes leading whitespace & newlines before = + - @
    expect(mtgCsvCell(' =HYPERLINK("http://evil")')).toBe('"\' =HYPERLINK(""http://evil"")"');
    expect(mtgCsvCell('\n=1+1')).toBe('"\'\n=1+1"');
    expect(mtgCsvCell('Normal text')).toBe('Normal text');
  });

  it('excludes $0-absorbed final-payment lump sums and unapplied <1yr annual lump sums, and labels non-monthly extra timing per period (M2, M3, M8)', () => {
    // M2: Payment #38 only needs ~$28 of extra principal (already covered by $1,000/mo extra), so $50k lump sum absorbs $0
    const finalLumpZero = analyzeMortgage(
      base({
        country: 'CA',
        mode: 'existing',
        currentBalance: 101_300,
        annualRate: 5,
        amortizationYears: 5,
        startDate: '2026-05-01',
        extraMonthly: 1_000,
        extraMonthlyTiming: 'end',
        oneTimeLumpSum: 50_000,
        oneTimeLumpSumDate: '2029-06-01'
      })
    );
    expect(getAppliedLumpSums(finalLumpZero)).toEqual([]);
    expect(finalLumpZero.notes.some((n) => n.level === 'warn' && n.text.includes('penalty-free cap'))).toBe(false);
    expect(mtgBuildScheduleCsv(finalLumpZero)).not.toContain('$50,000 one-time');
    expect(mtgBuildExecutiveSummary(finalLumpZero)).not.toContain('$50,000');

    // M3: <1yr loan with end-of-year annual lump sum never applies it (hasStrategy=false, no cap warning, omitted from exports)
    const subYearEndLump = analyzeMortgage(
      base({
        country: 'CA',
        mode: 'existing',
        currentBalance: 100_000,
        annualRate: 5,
        amortizationYears: 0.5,
        frequency: 'monthly',
        annualLumpSum: 25_000,
        lumpSumTiming: 'end',
        startDate: '2026-01-01'
      })
    );
    expect(subYearEndLump.hasStrategy).toBe(false);
    expect(subYearEndLump.notes.some((n) => n.level === 'warn' && n.text.includes('penalty-free'))).toBe(false);
    expect(mtgBuildScheduleCsv(subYearEndLump)).not.toContain('$25,000/yr');
    expect(mtgBuildExecutiveSummary(subYearEndLump)).not.toContain('$25,000/yr');

    // M8: Non-monthly schedule labels extraMonthlyTiming per period instead of per month
    const biweeklyExtra = analyzeMortgage(
      base({
        country: 'CA',
        frequency: 'bi-weekly',
        extraMonthly: 200,
        extraMonthlyTiming: 'end'
      })
    );
    expect(mtgBuildScheduleCsv(biweeklyExtra)).toContain('end of period');
    expect(mtgBuildExecutiveSummary(biweeklyExtra)).toContain('end of period');
  });

  it('tracks per-year actual capped prepayments accurately across all years, CA Double-Up truncation, sub-year payoffs, and executive summary gates', () => {
    // 1. Earlier full over-cap year ($115k > $110k) is NOT masked by a slightly larger lump sum in a partial final year ($71k)
    const maskedYear2 = analyzeMortgage(
      base({
        country: 'CA',
        mode: 'existing',
        currentBalance: 550_000,
        annualRate: 5,
        amortizationYears: 25,
        frequency: 'monthly',
        startDate: '2026-05-01',
        extraMonthly: 5_000,
        oneTimeLumpSum: 55_000,
        oneTimeLumpSumDate: '2027-06-01',
        additionalLumpSums: [{ amount: 56_000, date: '2031-05-01' }]
      })
    );
    const capWarn1 = maskedYear2.notes.find((n) => n.level === 'warn' && n.text.includes('penalty-free cap'));
    expect(capWarn1).toBeDefined();
    expect(capWarn1!.text).toContain('$115,000');

    // 2. CA Double-Up truncated final payoff year does NOT over-subtract paymentIncrease on $0-extra final row
    const doubleUpTrunc = analyzeMortgage(
      base({
        country: 'CA',
        mode: 'existing',
        currentBalance: 500_000,
        annualRate: 5,
        amortizationYears: 25,
        frequency: 'monthly',
        startDate: '2026-05-01',
        paymentIncreaseEnabled: true,
        customPayment: 5_816,
        oneTimeLumpSum: 101_000,
        oneTimeLumpSumDate: '2033-05-01'
      })
    );
    const capWarn2 = doubleUpTrunc.notes.find((n) => n.level === 'warn' && n.text.includes('penalty-free cap'));
    expect(capWarn2).toBeDefined();
    expect(capWarn2!.text).toContain('$101,000');

    // 3. Sub-year loan (6 mos) with $50k actual extra vs $100k cap does NOT emit a false "$120,000/year" warning
    const subYearOk = analyzeMortgage(
      base({
        country: 'CA',
        mode: 'existing',
        currentBalance: 500_000,
        annualRate: 5,
        amortizationYears: 0.5,
        frequency: 'monthly',
        extraMonthly: 10_000
      })
    );
    expect(subYearOk.notes.some((n) => n.level === 'warn' && n.text.includes('penalty-free'))).toBe(false);

    // 4. 100% AU offset ($0 interest remaining) omits guaranteed tax-free return in Executive Summary (matching Savings Card)
    const auFullOffset = analyzeMortgage(
      base({
        country: 'AU',
        mode: 'existing',
        currentBalance: 500_000,
        annualRate: 6,
        amortizationYears: 30,
        offsetBalance: 500_000
      })
    );
    expect(auFullOffset.plan.totalInterest).toBe(0);
    expect(mtgBuildExecutiveSummary(auFullOffset)).not.toContain('guaranteed tax-free return');

    // 5. Pinned Plan A Executive Summary emits ±$1/mo delta at >= $0.50 (matching renderPinnedComparison)
    const pinA = analyzeMortgage(base({ country: 'CA', mode: 'existing', currentBalance: 500_000, annualRate: 5, amortizationYears: 25 }));
    const pinB = analyzeMortgage(base({ country: 'CA', mode: 'existing', currentBalance: 500_120, annualRate: 5, amortizationYears: 25 }));
    expect(Math.abs(pinB.monthlyEquivalent - pinA.monthlyEquivalent)).toBeGreaterThanOrEqual(0.5);
    expect(Math.abs(pinB.monthlyEquivalent - pinA.monthlyEquivalent)).toBeLessThan(1);
    expect(mtgBuildExecutiveSummary(pinB, pinA)).toContain('+$1/mo');
  });
});
