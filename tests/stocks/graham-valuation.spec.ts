import { describe, expect, it } from 'vitest';
import {
  STK_DEFAULT_AAA_BOND_YIELD,
  computeGrahamIntrinsicValue,
  evaluateGrahamValuation,
  evaluatePortfolioGrahamBadge,
  getGrahamSpectrumPercent,
  getSectorGrowthBaseline
} from '../../stocks/src/core/graham-valuation.js';
import type { StockDetail, StockQuote } from '../../stocks/src/core/types.js';

function parseRgbChannels(rgbaStr: string): [number, number, number] {
  const m = rgbaStr.match(/rgba?\((\d+),\s*(\d+),\s*(\d+)/);
  if (!m) throw new Error(`Invalid color string: ${rgbaStr}`);
  return [Number(m[1]), Number(m[2]), Number(m[3])];
}

function makeBaseQuote(overrides: Partial<StockQuote> = {}): StockQuote {
  return {
    symbol: 'TEST',
    name: 'Test Corp',
    exchange: 'NASDAQ',
    currency: 'USD',
    price: 100,
    previousClose: 99,
    open: 99,
    dayChange: 1,
    dayChangePercent: 1.01,
    dayHigh: 101,
    dayLow: 98,
    fiftyTwoWeekHigh: 120,
    fiftyTwoWeekLow: 80,
    volume: 1_000_000,
    averageVolume: 1_000_000,
    marketCap: 10_000_000_000,
    trailingPE: 20,
    forwardPE: null,
    epsTTM: 5,
    dividendYield: 1,
    priceToBook: 3,
    bid: null,
    bidSize: null,
    ask: null,
    askSize: null,
    marketTime: Math.floor(Date.now() / 1000),
    fetchedAt: Date.now(),
    ...overrides
  };
}

describe("Benjamin Graham's Revised Valuation Formula (V = EPS × (8.5 + 2g) × 4.4 ÷ Y)", () => {
  it('computes exact intrinsic value V = EPS × (8.5 + 2g) × 4.4 ÷ Y', () => {
    // Baseline 1962 bond yield Y = 4.4%, zero growth g = 0% -> V = EPS × 8.5
    expect(computeGrahamIntrinsicValue(5, 0, 4.4)).toBeCloseTo(42.5, 6);

    // Classic example: EPS = $5, g = 10%, Y = 4.4% -> 5 × 28.5 × 1 = $142.50
    expect(computeGrahamIntrinsicValue(5, 10, 4.4)).toBeCloseTo(142.5, 6);

    // Current-rate example: EPS = $8.85, g = 12.3%, Y = 5.99%
    // 8.85 × (8.5 + 24.6) × 4.4 / 5.99 = 8.85 × 33.1 × 4.4 / 5.99 = 215.188...
    expect(computeGrahamIntrinsicValue(8.85, 12.3, 5.99)).toBeCloseTo(
      (8.85 * (8.5 + 2 * 12.3) * 4.4) / 5.99,
      6
    );

    // Guards against non-positive EPS or invalid bond yield
    expect(computeGrahamIntrinsicValue(0, 10, 5.5)).toBeNull();
    expect(computeGrahamIntrinsicValue(-2.5, 10, 5.5)).toBeNull();
    expect(computeGrahamIntrinsicValue(5, 10, 0)).toBeNull();
    expect(computeGrahamIntrinsicValue(5, 10, -4.4)).toBeNull();
  });

  it('follows the growth-rate priority hierarchy: custom > 5Y consensus > forward EPS > revenue growth > sector baseline', () => {
    const quoteWithFwd = makeBaseQuote({
      price: 200,
      epsTTM: 10,
      trailingPE: 20,
      epsCurrentYear: 10,
      epsForward: 11.2, // +12.0%
      revenueGrowth: 8.5
    });
    const detailWith5y: StockDetail = {
      symbol: 'TEST',
      longName: 'Test Corp',
      exchange: 'NASDAQ',
      currency: 'USD',
      sector: 'Information Technology',
      industry: 'Software',
      website: null,
      summary: null,
      trailingPE: 20,
      forwardPE: 18,
      pegRatio: 1.5,
      epsTTM: 10,
      epsForward: 11.2,
      epsGrowth5y: 14.5,
      earningsGrowth: 15,
      priceToBook: 4,
      priceToSales: 5,
      marketCap: 10_000_000_000,
      enterpriseValue: 10_000_000_000,
      dividendYield: 0,
      dividendRate: null,
      beta: 1.1,
      profitMargins: 20,
      operatingMargins: 25,
      returnOnEquity: 22,
      revenueGrowth: 8.5,
      totalRevenue: 2_000_000_000,
      fiftyTwoWeekHigh: 220,
      fiftyTwoWeekLow: 150,
      open: 198,
      previousClose: 199,
      dayHigh: 201,
      dayLow: 197,
      volume: 1_000_000,
      averageVolume: 1_000_000,
      bid: null,
      bidSize: null,
      ask: null,
      askSize: null,
      analyst: null,
      fetchedAt: Date.now()
    };

    // 1. Custom override takes precedence (and allows >20% up to 50%)
    const customRes = evaluateGrahamValuation({
      price: 200,
      sector: 'Information Technology',
      quote: quoteWithFwd,
      detail: detailWith5y,
      customGrowthRate: 24,
      aaaBondYield: 5.5
    });
    expect(customRes.growthSource).toBe('custom');
    expect(customRes.growthRate).toBe(24);
    expect(customRes.intrinsicValue).toBeCloseTo((10 * (8.5 + 48) * 4.4) / 5.5, 4);

    // 2. 5Y consensus beats forward EPS
    const consensusRes = evaluateGrahamValuation({
      price: 200,
      sector: 'Information Technology',
      quote: quoteWithFwd,
      detail: detailWith5y,
      aaaBondYield: 5.5
    });
    expect(consensusRes.growthSource).toBe('consensus-5y');
    expect(consensusRes.growthRate).toBe(14.5);

    // 3. Forward EPS (epsForward vs epsCurrentYear) beats revenue growth
    const fwdRes = evaluateGrahamValuation({
      price: 200,
      sector: 'Information Technology',
      quote: quoteWithFwd,
      aaaBondYield: 5.5
    });
    expect(fwdRes.growthSource).toBe('forward-eps');
    expect(fwdRes.growthRate).toBeCloseTo(12.0, 1);

    // 4. Revenue growth when forward EPS & forward P/E unavailable, capped prudently at 20%
    const revRes = evaluateGrahamValuation({
      price: 200,
      sector: 'Information Technology',
      quote: makeBaseQuote({ price: 200, epsTTM: 10, trailingPE: 20, revenueGrowth: 38.4 }),
      aaaBondYield: 5.5
    });
    expect(revRes.growthSource).toBe('revenue-growth');
    expect(revRes.growthRate).toBe(20);
    expect(revRes.growthWasCapped).toBe(true);

    // 5. Sector baseline fallback when no growth feeds exist
    const sectorRes = evaluateGrahamValuation({
      price: 200,
      sector: 'Utilities',
      quote: makeBaseQuote({ price: 200, epsTTM: 10, trailingPE: 20 }),
      aaaBondYield: 5.5
    });
    expect(sectorRes.growthSource).toBe('sector-baseline');
    expect(sectorRes.growthRate).toBe(getSectorGrowthBaseline('Utilities'));
  });

  it('colors undervalued stocks emerald, fair value gray, and overvalued stocks crimson', () => {
    // EPS = 10, g = 10%, Y = 4.4% -> V = $285.00
    const quote = makeBaseQuote({ epsTTM: 10, trailingPE: null });
    const under = evaluateGrahamValuation({
      price: 160,
      quote,
      customGrowthRate: 10,
      aaaBondYield: 4.4,
      isDark: false
    });
    const fair = evaluateGrahamValuation({
      price: 285,
      quote,
      customGrowthRate: 10,
      aaaBondYield: 4.4,
      isDark: false
    });
    const over = evaluateGrahamValuation({
      price: 520,
      quote,
      customGrowthRate: 10,
      aaaBondYield: 4.4,
      isDark: false
    });

    expect(under.intrinsicValue).toBeCloseTo(285, 2);
    expect(under.tier).toBe('undervalued');
    expect(under.upsidePct).toBeGreaterThan(75);
    expect(under.marginOfSafetyPct).toBeCloseTo(((285 - 160) / 285) * 100, 2);

    expect(fair.tier).toBe('fair');
    expect(over.tier).toBe('overvalued');
    expect(over.upsidePct).toBeLessThan(-40);

    const [uR, uG] = parseRgbChannels(under.bgColor);
    const [oR, oG] = parseRgbChannels(over.bgColor);
    expect(uG).toBeGreaterThan(uR);
    expect(oR).toBeGreaterThan(oG);
  });

  it('returns N/A cleanly for ETFs, negative EPS, and missing EPS, and guards foreign-currency EPS mismatches', () => {
    const etf = evaluateGrahamValuation({
      price: 500,
      assetType: 'ETF',
      sector: 'ETF',
      quote: makeBaseQuote({ price: 500, epsTTM: 25, trailingPE: 20 }),
      aaaBondYield: STK_DEFAULT_AAA_BOND_YIELD
    });
    expect(etf.intrinsicValue).toBeNull();
    expect(etf.reason).toBe('etf');
    expect(etf.tier).toBe('na');

    const negEps = evaluateGrahamValuation({
      price: 20,
      assetType: 'Stock',
      quote: makeBaseQuote({ price: 20, epsTTM: -1.31, trailingPE: null }),
      aaaBondYield: STK_DEFAULT_AAA_BOND_YIELD
    });
    expect(negEps.intrinsicValue).toBeNull();
    expect(negEps.reason).toBe('negative-eps');

    // ADR currency mismatch: listing price $100, P/E 20 (implied listing EPS = $5), raw EPS in JPY = 750
    const adr = evaluateGrahamValuation({
      price: 100,
      assetType: 'ADR',
      quote: makeBaseQuote({ price: 100, epsTTM: 750, trailingPE: 20 }),
      customGrowthRate: 10,
      aaaBondYield: 4.4
    });
    expect(adr.eps).toBeCloseTo(5, 4);
    expect(adr.intrinsicValue).toBeCloseTo(142.5, 4);
  });

  it('maps spectrum positions symmetrically around 50% and evaluates portfolio aggregate badges', () => {
    expect(getGrahamSpectrumPercent(200, 200)).toBe(50);
    expect(getGrahamSpectrumPercent(100, 200)).toBeLessThan(15);
    expect(getGrahamSpectrumPercent(400, 200)).toBeGreaterThan(85);
    expect(getGrahamSpectrumPercent(200, null)).toBe(50);

    const badgeUnder = evaluatePortfolioGrahamBadge(125_000, 100_000, 5, 5.99, false);
    expect(badgeUnder.tierText).toBe('Undervalued');
    expect(badgeUnder.label).toContain('+25%');

    const badgeNa = evaluatePortfolioGrahamBadge(0, 0, 0, 5.99, true);
    expect(badgeNa.tierText).toBe('N/A');
  });

  it('floors declining forward EPS estimates (epsForward <= 0) to 0% instead of falling back to sector baseline and uses epsForward vs epsTTM on static feeds', () => {
    const declining = evaluateGrahamValuation({
      price: 100,
      sector: 'Information Technology',
      quote: makeBaseQuote({ price: 100, epsTTM: 5, epsCurrentYear: 5, epsForward: -2, trailingPE: 20, forwardPE: null }),
      aaaBondYield: 4.4
    });
    expect(declining.growthSource).toBe('forward-eps');
    expect(declining.growthRate).toBe(0);
    expect(declining.growthWasCapped).toBe(true);
    expect(declining.tooltip).toContain('floored from');

    // Tier 2 static feed: epsCurrentYear is null, forwardPE is null, but epsForward & epsTTM exist
    const staticFeed = evaluateGrahamValuation({
      price: 100,
      sector: 'Utilities',
      quote: makeBaseQuote({ price: 100, epsTTM: 5, epsCurrentYear: null, epsForward: 5.75, trailingPE: 20, forwardPE: null }),
      aaaBondYield: 4.4
    });
    expect(staticFeed.growthSource).toBe('forward-eps');
    expect(staticFeed.growthRate).toBeCloseTo(15, 1);
  });

  it('uses price/trailingPE listing EPS when financialCurrency differs from listing currency even within 1.08x FX', () => {
    // EUR ADR trading in USD at $108 with trailingPE=20 (implied USD EPS=$5.40), raw EPS reported in EUR=5.00
    const eurAdr = evaluateGrahamValuation({
      price: 108,
      assetType: 'ADR',
      quote: makeBaseQuote({
        currency: 'USD',
        financialCurrency: 'EUR',
        price: 108,
        epsTTM: 5.0,
        trailingPE: 20
      }),
      customGrowthRate: 10,
      aaaBondYield: 4.4
    });
    expect(eurAdr.eps).toBeCloseTo(5.4, 4);
    expect(eurAdr.intrinsicValue).toBeCloseTo(5.4 * 28.5, 2);
  });

  it('uses 5Y EPS CAGR on static TradingView feeds instead of partial-year current-FY stubs, and guards foreign-currency Yahoo epsCurrentYear mismatches', () => {
    // 1. Static Tier 2 (TradingView): has epsCurrentYear (0y) & epsGrowth5yHistorical, no +1y epsForward
    const tvMsft = evaluateGrahamValuation({
      price: 452.15,
      sector: 'Information Technology',
      quote: makeBaseQuote({
        price: 452.15,
        epsTTM: 19.15,
        trailingPE: 23.61,
        forwardPE: null,
        epsForward: null,
        epsCurrentYear: 20.08, // only ~2 quarters ahead of TTM (+4.9%)
        epsGrowth5yHistorical: 17.4, // true 5Y annualized diluted EPS CAGR
        revenueGrowth: 17.9
      }),
      aaaBondYield: 6.06
    });
    expect(tvMsft.growthSource).toBe('historical-5y');
    expect(tvMsft.growthRate).toBe(17.4);
    expect(tvMsft.intrinsicValue).toBeCloseTo((19.15 * (8.5 + 2 * 17.4) * 4.4) / 6.06, 1);

    // 2. Yahoo v7 foreign financialCurrency mismatch (AZN.L: GBP price/epsForward vs USD epsCurrentYear)
    const aznLse = evaluateGrahamValuation({
      price: 136.52,
      currency: 'GBP',
      sector: 'Health Care',
      quote: makeBaseQuote({
        currency: 'GBP',
        financialCurrency: 'USD',
        price: 136.52,
        trailingPE: 25.91,
        forwardPE: 16.14,
        epsTTM: 5.27,
        epsCurrentYear: 10.23, // reported in USD while epsForward is GBP!
        epsForward: 8.46
      }),
      aaaBondYield: 6.06
    });
    // Must reject the mixed GBP/USD epsCurrentYear subtraction (-17.3% -> 0%) and use currency-invariant tPE/fPE (+60.5% -> 20% cap)
    expect(aznLse.growthSource).toBe('forward-eps');
    expect(aznLse.growthRate).toBe(20);
    expect(aznLse.intrinsicValue!).toBeGreaterThan(180);
  });

  it('prefers currency-invariant P/E implied growth under foreign financialCurrency, guards step 2c epsTTM mismatch, and scales ZAC/ILa sub-units', () => {
    // 1. Both epsCurrentYear & epsForward present under foreign financialCurrency, but P/E ratio is currency-invariant
    const foreignMixed = evaluateGrahamValuation({
      price: 100,
      currency: 'GBP',
      sector: 'Health Care',
      quote: makeBaseQuote({
        currency: 'GBP',
        financialCurrency: 'USD',
        price: 100,
        trailingPE: 20, // implied GBP EPS = 5.0
        forwardPE: 17.857, // implied growth = +12.0%
        epsTTM: 5.0,
        epsCurrentYear: 6.5, // USD
        epsForward: 6.6 // distorted YoY (+1.5%) vs true +12%
      }),
      aaaBondYield: 4.4
    });
    expect(foreignMixed.growthSource).toBe('forward-eps');
    expect(foreignMixed.growthRate).toBeCloseTo(12.0, 1);

    // 2. Step 2c guard: when forwardPE & epsCurrentYear are absent, do NOT divide foreign epsForward by listing-normalized epsTTM
    const foreignStep2c = evaluateGrahamValuation({
      price: 100,
      currency: 'USD',
      assetType: 'ADR',
      sector: 'Utilities',
      quote: makeBaseQuote({
        currency: 'USD',
        financialCurrency: 'JPY',
        price: 100,
        trailingPE: 20, // implied USD EPS = 5.0
        forwardPE: null,
        epsTTM: 750, // JPY
        epsCurrentYear: null,
        epsForward: 800 // JPY — must NOT compare 800 vs USD 5.0 (+15,900%!)
      }),
      aaaBondYield: 4.4
    });
    expect(foreignStep2c.growthSource).toBe('sector-baseline');
    expect(foreignStep2c.growthRate).toBe(getSectorGrowthBaseline('Utilities'));

    // 3. ZAC uppercase sub-unit currency normalizes price (10000 ZAC = 100 ZAR) cleanly
    const jseStock = evaluateGrahamValuation({
      price: 10_000,
      currency: 'ZAC',
      sector: 'Materials',
      quote: makeBaseQuote({
        currency: 'ZAC',
        price: 10_000,
        epsTTM: 10, // major ZAR
        trailingPE: 10
      }),
      customGrowthRate: 10,
      aaaBondYield: 4.4
    });
    expect(jseStock.intrinsicValue).toBeCloseTo(28_500, 2);
    expect(jseStock.upsidePct).toBeCloseTo(185, 1);
    expect(jseStock.tooltip).toContain('R285.00 = R10.00');
    expect(jseStock.tier).toBe('undervalued');
  });

  it('rejects foreign-currency EPS when trailingPE is null instead of mixing currencies into intrinsic value', () => {
    const jpyAdrNoPe = evaluateGrahamValuation({
      price: 180,
      currency: 'USD',
      assetType: 'ADR',
      sector: 'Consumer Discretionary',
      quote: makeBaseQuote({
        currency: 'USD',
        financialCurrency: 'JPY',
        price: 180,
        epsTTM: 2500,
        trailingPE: null
      }),
      customGrowthRate: 10,
      aaaBondYield: 5.99
    });
    expect(jpyAdrNoPe.eps).toBeNull();
    expect(jpyAdrNoPe.intrinsicValue).toBeNull();
    expect(jpyAdrNoPe.reason).toBe('no-eps');
    expect(jpyAdrNoPe.tier).toBe('na');
    expect(jpyAdrNoPe.tierText).toBe('N/A');
    expect(jpyAdrNoPe.badgeLabel).toBe('—');

    // Negative foreign-currency EPS still reports negative-eps cleanly
    const jpyAdrNegEps = evaluateGrahamValuation({
      price: 180,
      currency: 'USD',
      assetType: 'ADR',
      quote: makeBaseQuote({
        currency: 'USD',
        financialCurrency: 'JPY',
        price: 180,
        epsTTM: -500,
        trailingPE: null
      }),
      aaaBondYield: 5.99
    });
    expect(jpyAdrNegEps.intrinsicValue).toBeNull();
    expect(jpyAdrNegEps.reason).toBe('negative-eps');
  });

  it('does not mix foreign-currency epsCurrentYear with listing-currency epsForward when forwardPE is absent (P2-22)', () => {
    // EUR issuer trading in USD at ~1.08x FX: ratio 5.4/5.0 = 1.08 falls inside [0.6, 1.4],
    // yet currencies differ and forwardPE is null -> must skip step 2a-ii and fall back to currency-invariant growth
    const eurUsdNoFwdPe = evaluateGrahamValuation({
      price: 108,
      currency: 'USD',
      assetType: 'ADR',
      sector: 'Utilities',
      quote: makeBaseQuote({
        currency: 'USD',
        financialCurrency: 'EUR',
        price: 108,
        trailingPE: 20,
        forwardPE: null,
        epsTTM: 5.0,
        epsCurrentYear: 5.0, // EUR
        epsForward: 5.4 // USD — would falsely imply +8% growth if subtracted across currencies
      }),
      aaaBondYield: 4.4
    });
    expect(eurUsdNoFwdPe.growthSource).toBe('sector-baseline');
    expect(eurUsdNoFwdPe.growthRate).toBe(getSectorGrowthBaseline('Utilities'));
  });

  it('scales major-unit financialCurrency EPS into listing sub-units when trailingPE is null (S5)', () => {
    // GBp listing (2500p = £25) with GBP financialCurrency epsTTM = £2.50 and null trailingPE
    const gbpSubUnit = evaluateGrahamValuation({
      price: 2500,
      currency: 'GBp',
      sector: 'Financials',
      quote: makeBaseQuote({
        currency: 'GBp',
        financialCurrency: 'GBP',
        price: 2500,
        epsTTM: 2.5,
        trailingPE: null
      }),
      customGrowthRate: 10,
      aaaBondYield: 4.4
    });
    // EPS scaled to 250p -> V = 250 * (8.5 + 2*10) * 4.4 / 4.4 = 7125p (£71.25), Undervalued vs 2500p
    expect(gbpSubUnit.eps).toBeCloseTo(250, 2);
    expect(gbpSubUnit.intrinsicValue).toBeCloseTo(7125, 1);
    expect(gbpSubUnit.tier).toBe('undervalued');
  });
});
