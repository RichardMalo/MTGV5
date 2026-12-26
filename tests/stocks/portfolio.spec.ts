import { describe, expect, it } from 'vitest';
import {
  STK_MAX_AVG_COST,
  STK_MAX_SHARES,
  STK_MIN_SHARES,
  computePortfolioSummary,
  createPortfolioTab,
  decodePortfolioHash,
  decodeSharedHash,
  deserializeHoldings,
  deserializeWorkspace,
  encodePortfolioHash,
  encodeWorkspaceHash,
  exportPortfolioCsv,
  formatPortfolioShareText,
  getFxMultiplier,
  mergeHoldingsForSummary,
  mutateHoldings,
  serializeHoldings,
  serializeWorkspace
} from '../../stocks/src/core/portfolio.js';
import {
  addQuickShareQty,
  currencySymbolPrefix,
  formatCompactNumber,
  formatPrice,
  formatWithCurrencyCode,
  isSubUnitCurrency,
  majorCurrencyCode,
  parseNumericInput,
  stkFormatCompactMoney,
  stkFormatMoney
} from '../../stocks/src/core/format.js';
import {
  matchTradingViewRowsByExchange,
  normalizeSubUnitPriceTarget,
  normalizeYahooDividendYield,
  parseV7Quote,
  sanitizeCurrencyCode,
  toCnbcChartSymbol,
  toTradingViewName
} from '../../stocks/src/core/market-api.js';
import { formatAxisDate, formatHoverDate } from '../../stocks/src/charts/stock-chart.js';
import {
  loadUiPrefs,
  normalizeEnteredTicker,
  parseStoredUiPrefs,
  renderExistingHoldingNoteHtml,
  validateCustomApiBaseUrl
} from '../../stocks/src/main.js';
import type { PortfolioHolding, PortfolioWorkspace, StockQuote } from '../../stocks/src/core/types.js';

function makeQuote(
  symbol: string,
  price: number,
  trailingPE: number | null,
  dayChange = 1,
  currency = 'USD'
): StockQuote {
  return {
    symbol,
    name: symbol,
    exchange: currency === 'CAD' ? 'Toronto' : 'NASDAQ',
    currency,
    price,
    previousClose: price - dayChange,
    open: price - dayChange,
    dayChange,
    dayChangePercent: ((dayChange / (price - dayChange)) * 100),
    dayHigh: price + 1,
    dayLow: price - 1,
    fiftyTwoWeekHigh: price * 1.2,
    fiftyTwoWeekLow: price * 0.8,
    volume: 10_000_000,
    averageVolume: 9_000_000,
    marketCap: 100_000_000_000,
    trailingPE,
    forwardPE: trailingPE ? trailingPE * 0.9 : null,
    epsTTM: trailingPE ? price / trailingPE : null,
    dividendYield: 1.5,
    priceToBook: 4,
    bid: price - 0.01,
    bidSize: 100,
    ask: price + 0.01,
    askSize: 100,
    marketTime: Math.floor(Date.now() / 1000),
    fetchedAt: Date.now()
  };
}

describe('Portfolio Position Math & Valuation', () => {
  it('adds shares with accurate weighted-average cost basis', () => {
    let holdings: PortfolioHolding[] = [];
    const r1 = mutateHoldings(holdings, {
      symbol: 'AAPL',
      shares: 10,
      avgCost: 200,
      mode: 'add'
    });
    expect(r1.action).toBe('added');
    holdings = r1.holdings;

    const r2 = mutateHoldings(holdings, {
      symbol: 'AAPL',
      shares: 30,
      avgCost: 240,
      mode: 'add'
    });
    expect(r2.action).toBe('increased');
    expect(r2.resultingShares).toBe(40);
    // (10*200 + 30*240) / 40 = 9200 / 40 = 230
    expect(r2.holdings[0].avgCost).toBeCloseTo(230, 4);
  });

  it('subtracts shares while preserving average cost, and removes at zero', () => {
    const initial: PortfolioHolding[] = [
      {
        symbol: 'GOOGL',
        name: 'Alphabet Inc.',
        assetType: 'Stock',
        currency: 'USD',
        shares: 50,
        avgCost: 180,
        sector: 'Communication Services',
        industry: 'Interactive Media & Services',
        country: 'US',
        addedAt: Date.now()
      }
    ];

    const sub1 = mutateHoldings(initial, {
      symbol: 'GOOGL',
      shares: 20,
      avgCost: null,
      mode: 'subtract'
    });
    expect(sub1.action).toBe('decreased');
    expect(sub1.holdings[0].shares).toBe(30);
    expect(sub1.holdings[0].avgCost).toBe(180);

    const sub2 = mutateHoldings(sub1.holdings, {
      symbol: 'GOOGL',
      shares: 30,
      avgCost: null,
      mode: 'subtract'
    });
    expect(sub2.action).toBe('removed');
    expect(sub2.holdings).toHaveLength(0);
  });

  it('computes accurate market value, unrealized P&L, weights, and harmonic portfolio P/E', () => {
    const holdings: PortfolioHolding[] = [
      {
        symbol: 'AAPL',
        name: 'Apple Inc.',
        assetType: 'Stock',
        currency: 'USD',
        shares: 10,
        avgCost: 200,
        sector: 'Information Technology',
        industry: 'Technology Hardware, Storage & Peripherals',
        country: 'US',
        addedAt: 1
      },
      {
        symbol: 'OXY',
        name: 'Occidental Petroleum',
        assetType: 'Stock',
        currency: 'USD',
        shares: 40,
        avgCost: 60,
        sector: 'Energy',
        industry: 'Oil & Gas Exploration & Production',
        country: 'US',
        addedAt: 2
      }
    ];
    const quotes = new Map<string, StockQuote>([
      ['AAPL', makeQuote('AAPL', 250, 25)], // Mkt = 2500, E = 100
      ['OXY', makeQuote('OXY', 50, 10)] // Mkt = 2000, E = 200
    ]);

    const summary = computePortfolioSummary(holdings, quotes, {
      isDark: false,
      sortBy: 'marketValue',
      sortDir: 'desc'
    });

    expect(summary.totalMarketValue).toBeCloseTo(4500, 2);
    expect(summary.totalBookCost).toBeCloseTo(4400, 2);
    expect(summary.totalUnrealizedGainLoss).toBeCloseTo(100, 2);
    expect(summary.totalUnrealizedGainLossPct).toBeCloseTo((100 / 4400) * 100, 2);
    // Harmonic P/E = 4500 / (2500/25 + 2000/10) = 4500 / 300 = 15.0
    expect(summary.weightedPE).toBeCloseTo(15.0, 2);
    expect(summary.rows[0].holding.symbol).toBe('AAPL');
    expect(summary.rows[0].weightPct).toBeCloseTo((2500 / 4500) * 100, 2);

    const csv = exportPortfolioCsv(summary);
    expect(csv).toContain('AAPL');
    expect(csv).toContain('OXY');
    expect(csv).toContain('Trailing P/E');
  });

  it('round-trips portfolio cleanly via private URL hash', () => {
    const holdings = mutateHoldings([], { symbol: 'COST', shares: 12.5, avgCost: 901.25, mode: 'add' }).holdings;
    const hash = encodePortfolioHash(holdings);
    const decoded = decodePortfolioHash(hash);
    expect(decoded).not.toBeNull();
    expect(decoded![0].symbol).toBe('COST');
    expect(decoded![0].shares).toBe(12.5);
    expect(decoded![0].avgCost).toBe(901.25);
  });

  it('persists stock symbol, name, asset type, quantity, and cost basis cleanly client-side', () => {
    let holdings: PortfolioHolding[] = [];
    holdings = mutateHoldings(holdings, {
      symbol: 'VOO',
      name: 'Vanguard S&P 500 ETF',
      assetType: 'ETF',
      shares: 14.25,
      avgCost: 512.4,
      mode: 'add',
      sector: 'ETF',
      industry: 'Broad Market Index ETF',
      country: 'US',
      exchange: 'NYSE Arca'
    }).holdings;
    holdings = mutateHoldings(holdings, {
      symbol: 'AZN',
      name: 'AstraZeneca PLC ADR',
      shares: 40,
      avgCost: 74.1,
      mode: 'add'
    }).holdings;

    const raw = serializeHoldings(holdings);
    const restored = deserializeHoldings(raw);
    expect(restored).not.toBeNull();
    expect(restored).toHaveLength(2);
    expect(restored![0]).toMatchObject({
      symbol: 'VOO',
      name: 'Vanguard S&P 500 ETF',
      assetType: 'ETF',
      shares: 14.25,
      avgCost: 512.4,
      exchange: 'NYSE Arca'
    });
    expect(restored![1]).toMatchObject({
      symbol: 'AZN',
      name: 'AstraZeneca PLC ADR',
      assetType: 'ADR',
      shares: 40,
      avgCost: 74.1
    });
    expect(deserializeHoldings(null)).toBeNull();
  });

  it('converts mixed USD (US) and CAD (TSX) holdings cleanly into either USD or CAD totals', () => {
    let holdings: PortfolioHolding[] = [];
    holdings = mutateHoldings(holdings, { symbol: 'TU', shares: 100, avgCost: 10, mode: 'add' }).holdings; // USD
    holdings = mutateHoldings(holdings, { symbol: 'T.TO', shares: 100, avgCost: 14, mode: 'add' }).holdings; // CAD

    expect(holdings.find((h) => h.symbol === 'TU')?.currency).toBe('USD');
    expect(holdings.find((h) => h.symbol === 'T.TO')?.currency).toBe('CAD');

    const quotes = new Map<string, StockQuote>([
      ['TU', makeQuote('TU', 10, 20, 0, 'USD')], // $1,000 USD
      ['T.TO', makeQuote('T.TO', 14, 20, 0, 'CAD')] // $1,400 CAD = $1,000 USD @ 1.40
    ]);

    const inUsd = computePortfolioSummary(holdings, quotes, {
      isDark: false,
      sortBy: 'symbol',
      sortDir: 'asc',
      displayCurrency: 'USD',
      usdToCadRate: 1.4
    });
    expect(inUsd.hasMixedCurrencies).toBe(true);
    expect(inUsd.totalMarketValue).toBeCloseTo(2000, 2);
    expect(inUsd.rows[0].weightPct).toBeCloseTo(50, 1);

    const inCad = computePortfolioSummary(holdings, quotes, {
      isDark: false,
      sortBy: 'symbol',
      sortDir: 'asc',
      displayCurrency: 'CAD',
      usdToCadRate: 1.4
    });
    expect(inCad.totalMarketValue).toBeCloseTo(2800, 2);
  });

  it('serializes and restores continuously saved multi-tab workspaces (1, 2, 3, 4, 5...)', () => {
    const t1 = createPortfolioTab({
      id: 'pt-1',
      name: '',
      displayCurrency: 'USD',
      holdings: mutateHoldings([], { symbol: 'AAPL', shares: 10, avgCost: 210, mode: 'add' }).holdings
    });
    const t2 = createPortfolioTab({
      id: 'pt-2',
      name: 'TFSA',
      displayCurrency: 'CAD',
      holdings: mutateHoldings([], { symbol: 'RY.TO', shares: 25, avgCost: 150, mode: 'add' }).holdings
    });
    const t3 = createPortfolioTab({ id: 'pt-3', name: '', displayCurrency: 'USD', holdings: [] });

    const ws: PortfolioWorkspace = {
      version: 1,
      activeTabId: 'pt-2',
      tabs: [t1, t2, t3]
    };

    const raw = serializeWorkspace(ws);
    const restored = deserializeWorkspace(raw);
    expect(restored).not.toBeNull();
    expect(restored!.activeTabId).toBe('pt-2');
    expect(restored!.tabs).toHaveLength(3);
    expect(restored!.tabs[0].holdings[0].symbol).toBe('AAPL');
    expect(restored!.tabs[1].name).toBe('TFSA');
    expect(restored!.tabs[1].displayCurrency).toBe('CAD');
    expect(restored!.tabs[1].holdings[0].symbol).toBe('RY.TO');
    expect(restored!.tabs[2].holdings).toHaveLength(0);
  });

  it('encodes and decodes single-tab share links across Full, Hide Cost, and Tickers Only modes', () => {
    const holdings = mutateHoldings([], { symbol: 'RY.TO', shares: 40, avgCost: 145.5, mode: 'add' }).holdings;

    const fullHash = encodePortfolioHash(holdings, {
      name: 'Canada Core',
      displayCurrency: 'CAD',
      privacyMode: 'full'
    });
    const fullDecoded = decodeSharedHash(fullHash);
    expect(fullDecoded).not.toBeNull();
    expect(fullDecoded!.kind).toBe('single');
    expect(fullDecoded!.privacyMode).toBe('full');
    expect(fullDecoded!.tabs[0].name).toBe('Canada Core');
    expect(fullDecoded!.tabs[0].displayCurrency).toBe('CAD');
    expect(fullDecoded!.tabs[0].holdings[0]).toMatchObject({ symbol: 'RY.TO', shares: 40, avgCost: 145.5 });

    const noCostHash = encodePortfolioHash(holdings, { privacyMode: 'noCost' });
    const noCostDecoded = decodeSharedHash(noCostHash);
    expect(noCostDecoded!.privacyMode).toBe('noCost');
    expect(noCostDecoded!.tabs[0].holdings[0].shares).toBe(40);
    expect(noCostDecoded!.tabs[0].holdings[0].avgCost).toBeNull();

    const tickersHash = encodePortfolioHash(holdings, { privacyMode: 'tickersOnly' });
    const tickersDecoded = decodeSharedHash(tickersHash);
    expect(tickersDecoded!.privacyMode).toBe('tickersOnly');
    expect(tickersDecoded!.tabs[0].holdings[0].shares).toBe(1);
    expect(tickersDecoded!.tabs[0].holdings[0].avgCost).toBeNull();
  });

  it('encodes and decodes multi-tab workspace share links safely with special characters', () => {
    const tabs = [
      createPortfolioTab({
        name: 'US Tech | Growth ~1',
        displayCurrency: 'USD',
        holdings: mutateHoldings([], { symbol: 'NVDA', shares: 30, avgCost: 115, mode: 'add' }).holdings
      }),
      createPortfolioTab({
        name: 'TFSA & Divs',
        displayCurrency: 'CAD',
        holdings: mutateHoldings([], { symbol: 'ENB.TO', shares: 100, avgCost: 50, mode: 'add' }).holdings
      }),
      createPortfolioTab({ name: 'Empty', displayCurrency: 'USD', holdings: [] })
    ];

    const hash = encodeWorkspaceHash(tabs, 'full');
    expect(hash.startsWith('#ws=1&t=')).toBe(true);
    const decoded = decodeSharedHash(hash);
    expect(decoded).not.toBeNull();
    expect(decoded!.kind).toBe('workspace');
    expect(decoded!.tabs).toHaveLength(2);
    expect(decoded!.tabs[0].name).toBe('US Tech | Growth ~1');
    expect(decoded!.tabs[0].holdings[0].symbol).toBe('NVDA');
    expect(decoded!.tabs[1].name).toBe('TFSA & Divs');
    expect(decoded!.tabs[1].displayCurrency).toBe('CAD');
    expect(decoded!.tabs[1].holdings[0].symbol).toBe('ENB.TO');
  });

  it('formats shareable summary text while respecting privacy modes', () => {
    const holdings = mutateHoldings([], { symbol: 'AAPL', shares: 10, avgCost: 200, mode: 'add' }).holdings;
    const quotes = new Map<string, StockQuote>([['AAPL', makeQuote('AAPL', 250, 28)]]);
    const summary = computePortfolioSummary(holdings, quotes, {
      isDark: false,
      sortBy: 'marketValue',
      sortDir: 'desc'
    });

    const fullText = formatPortfolioShareText(summary, {
      portfolioLabel: 'Portfolio 1',
      shareUrl: 'https://example.com/#p=AAPL:10:200',
      privacyMode: 'full'
    });
    expect(fullText).toContain('$2,500.00');
    expect(fullText).toContain('Return +25.00%');

    const noCostText = formatPortfolioShareText(summary, {
      portfolioLabel: 'Portfolio 1',
      shareUrl: 'https://example.com/#p=AAPL:10&m=n',
      privacyMode: 'noCost'
    });
    expect(noCostText).toContain('$2,500.00');
    expect(noCostText).not.toContain('Return');

    const tickersText = formatPortfolioShareText(summary, {
      portfolioLabel: 'Watchlist',
      shareUrl: 'https://example.com/#p=AAPL:1&m=t',
      privacyMode: 'tickersOnly'
    });
    expect(tickersText).toContain('AAPL');
    expect(tickersText).not.toContain('$2,500.00');
    expect(tickersText).not.toContain('10 sh');
  });

  it('converts non-USD/CAD currencies & GBp pence, keeps null sort rows at bottom, and ignores stale cached dayChange', () => {
    // 1. FX conversion for JPY, GBP, and GBp (pence = 1/100 GBP)
    expect(getFxMultiplier('JPY', 'USD', 1.4)).toBeLessThan(0.02);
    expect(getFxMultiplier('GBp', 'USD', 1.4)).toBeCloseTo(getFxMultiplier('GBP', 'USD', 1.4) / 100, 6);

    // 2. Null P/E and uncosted gainLoss always sort to bottom in both asc and desc without NaN
    let h: PortfolioHolding[] = [];
    h = mutateHoldings(h, { symbol: 'AAPL', shares: 10, avgCost: 200, mode: 'add' }).holdings;
    h = mutateHoldings(h, { symbol: 'MSFT', shares: 10, avgCost: null, mode: 'add' }).holdings;
    h = mutateHoldings(h, { symbol: 'NVDA', shares: 10, avgCost: 300, mode: 'add' }).holdings;
    const quotes = new Map<string, StockQuote>([
      ['AAPL', makeQuote('AAPL', 250, 30)],
      ['MSFT', makeQuote('MSFT', 400, null)],
      ['NVDA', makeQuote('NVDA', 200, null)]
    ]);
    const peAsc = computePortfolioSummary(h, quotes, { isDark: false, sortBy: 'pe', sortDir: 'asc' });
    expect(peAsc.rows[0].holding.symbol).toBe('AAPL');
    const glDesc = computePortfolioSummary(h, quotes, { isDark: false, sortBy: 'gainLoss', sortDir: 'desc' });
    // AAPL (+500), NVDA (-1000), MSFT (null -> bottom, NOT treated as $0 above losing NVDA!)
    expect(glDesc.rows.map((r) => r.holding.symbol)).toEqual(['AAPL', 'NVDA', 'MSFT']);

    // 3. Stale cached quote (>24h old) retains price for valuation but zeroes dayChange
    const staleQuote: StockQuote = { ...makeQuote('AAPL', 250, 30, 12), fetchedAt: Date.now() - 48 * 3600_000 };
    const staleSummary = computePortfolioSummary([h[0]], new Map([['AAPL', staleQuote]]), {
      isDark: false,
      sortBy: 'marketValue',
      sortDir: 'desc'
    });
    expect(staleSummary.totalMarketValue).toBeCloseTo(2500, 2);
    expect(staleSummary.totalDayChange).toBe(0);
  });

  it("integrates Graham's Valuation into multi-currency portfolio rollups, sorting, persistence, and CSV export", () => {
    let holdings: PortfolioHolding[] = [];
    holdings = mutateHoldings(holdings, { symbol: 'AAPL', shares: 10, avgCost: 200, mode: 'add' }).holdings;
    holdings = mutateHoldings(holdings, { symbol: 'RY.TO', shares: 20, avgCost: 140, mode: 'add' }).holdings;
    holdings = mutateHoldings(holdings, { symbol: 'VOO', shares: 5, avgCost: 500, mode: 'add' }).holdings;
    // Set custom expected growth rate on AAPL and verify serialization round-trip
    holdings[0].grahamGrowthRate = 12.5;
    const restored = deserializeHoldings(serializeHoldings(holdings))!;
    expect(restored[0].grahamGrowthRate).toBe(12.5);

    const quotes = new Map<string, StockQuote>([
      // AAPL: EPS = 10, g = 12.5%, Y = 4.4% -> V = 10 * 33.5 = $335 USD (vs $250 -> +34% undervalued)
      ['AAPL', { ...makeQuote('AAPL', 250, 25, 1, 'USD'), epsTTM: 10 }],
      // RY.TO: EPS = 10 CAD, forwardPE = 18 vs trailingPE = 20 -> g = 11.1%, Y = 4.4% -> V = 10 * 30.7 = $307 CAD (vs $200 -> +53.5%)
      ['RY.TO', { ...makeQuote('RY.TO', 200, 20, 1, 'CAD'), epsTTM: 10, forwardPE: 18 }],
      // VOO: ETF -> excluded from Graham coverage
      ['VOO', makeQuote('VOO', 520, 22, 1, 'USD')]
    ]);

    const summary = computePortfolioSummary(restored, quotes, {
      isDark: false,
      sortBy: 'graham',
      sortDir: 'desc',
      displayCurrency: 'USD',
      usdToCadRate: 1.4,
      aaaBondYield: 4.4
    });

    // ETF sinks to bottom; RY.TO (+53.5%) ranks above AAPL (+34.0%)
    expect(summary.rows.map((r) => r.holding.symbol)).toEqual(['RY.TO', 'AAPL', 'VOO']);
    expect(summary.grahamCoveredCount).toBe(2);
    expect(summary.grahamUndervaluedCount).toBe(2);
    // AAPL intrinsic = 10 * 335 = $3,350 USD; RY.TO intrinsic = 20 * 307 / 1.4 = $4,385.71 USD
    expect(summary.grahamTotalIntrinsicValue).toBeCloseTo(3350 + (20 * 307) / 1.4, 1);
    expect(summary.grahamCoveredMarketValue).toBeCloseTo(2500 + (20 * 200) / 1.4, 1);
    expect(summary.grahamPortfolioGapPct).toBeGreaterThan(40);

    const csv = exportPortfolioCsv(summary);
    expect(csv).toContain("Graham's Valuation (Native)");
    expect(csv).toContain('AAA Bond Yield Y (%)');
    expect(csv).toContain('335.00');
  });

  it('normalizes GBp/GBX pence display formatting, parses % numeric inputs, and guards stale previousClose in dayChangePct', () => {
    expect(formatPrice(485, 'GBp')).toBe('£4.85');
    expect(formatPrice(485, 'GBX')).toBe('£4.85');
    expect(stkFormatMoney(2500, 'GBp')).toBe('£25.00');
    expect(parseNumericInput('5.99%')).toBe(5.99);
    expect(parseNumericInput('CA$145.50')).toBe(145.5);

    const h = mutateHoldings([], { symbol: 'AAPL', shares: 10, avgCost: 200, mode: 'add' }).holdings;
    const staleQuote: StockQuote = {
      ...makeQuote('AAPL', 250, 25, 10, 'USD'),
      previousClose: 100, // stale wild prevClose
      fetchedAt: Date.now() - 48 * 60 * 60_000
    };
    const summary = computePortfolioSummary(h, new Map([['AAPL', staleQuote]]), {
      isDark: false,
      sortBy: 'marketValue',
      sortDir: 'desc',
      displayCurrency: 'USD',
      usdToCadRate: 1.4
    });
    expect(summary.totalDayChange).toBe(0);
    expect(summary.totalDayChangePct).toBe(0);
    expect(summary.rows[0].dayChangeFresh).toBe(false);
    // Stale day change exports blank rather than misleading 0.00
    const staleCsv = exportPortfolioCsv(summary);
    expect(staleCsv.split('\n')[1]).toContain('250.00,,');
  });

  it('normalizes ZAc/ILA sub-units, parses multi-country currency prefixes, applies live FX overrides, and neutralizes CSV formula triggers', () => {
    expect(formatPrice(12500, 'ZAc')).toContain('125.00');
    expect(formatPrice(5400, 'ILA')).toContain('54.00');
    expect(parseNumericInput('A$120.50')).toBe(120.5);
    expect(parseNumericInput('MX$45.25')).toBe(45.25);

    // Fallback & live FX override for expanded international currencies
    expect(getFxMultiplier('INR', 'USD', 1.4)).toBeLessThan(0.02);
    expect(getFxMultiplier('ZAR', 'USD', 1.4, { ZAR: 0.06 })).toBeCloseTo(0.06, 6);
    expect(getFxMultiplier('ZAc', 'USD', 1.4, { ZAR: 0.06 })).toBeCloseTo(0.0006, 6);

    // Formula trigger neutralization in CSV export
    const risky = mutateHoldings([], { symbol: 'TEST', name: '=HYPERLINK("http://x")', shares: 5, avgCost: 10, mode: 'add' }).holdings;
    const summary = computePortfolioSummary(risky, new Map([['TEST', makeQuote('TEST', 12, 15, 0.5, 'USD')]]), {
      isDark: false,
      sortBy: 'symbol',
      sortDir: 'asc'
    });
    const csv = exportPortfolioCsv(summary);
    expect(csv).toContain(`"'=HYPERLINK`);
  });

  it('handles ZAC/ILa sub-unit currencies, expanded currency prefixes, TradingView major-unit price targets, and partial costedHoldingCount', () => {
    // Sub-unit normalization & symbol prefixes
    expect(isSubUnitCurrency('ZAC')).toBe(true);
    expect(isSubUnitCurrency('ILa')).toBe(true);
    expect(majorCurrencyCode('ZAC')).toBe('ZAR');
    expect(majorCurrencyCode('ILa')).toBe('ILS');
    expect(currencySymbolPrefix('CAD')).toBe('CA$');
    expect(currencySymbolPrefix('ZAR')).toBe('R');
    expect(currencySymbolPrefix('ILS')).toBe('₪');
    expect(stkFormatMoney(12500, 'ZAC')).toContain('125.00');
    expect(stkFormatCompactMoney(250_000, 'ZAC')).toBe('R2.5K');
    expect(parseNumericInput('R125.50')).toBe(125.5);
    expect(parseNumericInput('kr 450.25')).toBe(450.25);
    expect(parseNumericInput('zł99.50')).toBe(99.5);
    expect(getFxMultiplier('ZAC', 'USD', 1.4, { ZAR: 0.06 })).toBeCloseTo(0.0006, 6);
    expect(getFxMultiplier('ILa', 'USD', 1.4, { ILS: 0.27 })).toBeCloseTo(0.0027, 6);

    // TradingView returns LSE/JSE/TASE targets in major units (keep unscaled); Yahoo minor-unit targets scale by 0.01
    expect(normalizeSubUnitPriceTarget(45.52, true, 37.225)).toBeCloseTo(45.52, 4);
    expect(normalizeSubUnitPriceTarget(4552, true, 37.225)).toBeCloseTo(45.52, 4);
    expect(normalizeSubUnitPriceTarget(150, false, 100)).toBe(150);

    // Partial cost-basis disclosure counter
    let mixed: PortfolioHolding[] = [];
    mixed = mutateHoldings(mixed, { symbol: 'AAPL', shares: 10, avgCost: 200, mode: 'add' }).holdings;
    mixed = mutateHoldings(mixed, { symbol: 'MSFT', shares: 5, avgCost: null, mode: 'add' }).holdings;
    const summary = computePortfolioSummary(
      mixed,
      new Map([
        ['AAPL', makeQuote('AAPL', 250, 25)],
        ['MSFT', makeQuote('MSFT', 400, 30)]
      ]),
      { isDark: false, sortBy: 'marketValue', sortDir: 'desc' }
    );
    expect(summary.costedHoldingCount).toBe(1);
    expect(summary.totalBookCost).toBeCloseTo(2000, 2);
  });

  it('safely handles null, malformed, and malicious truestock:prefs:v1 localStorage values', () => {
    expect(parseStoredUiPrefs(null)).toEqual({});
    expect(parseStoredUiPrefs('null')).toEqual({});
    expect(parseStoredUiPrefs('[]')).toEqual({});
    expect(parseStoredUiPrefs('"hello"')).toEqual({});
    expect(parseStoredUiPrefs('{bad json')).toEqual({});

    const malicious = JSON.stringify({
      sortBy: '<script>alert(1)</script>',
      sortDir: 'sideways',
      expandedRange: '<img src=x onerror=alert(1)>',
      expandedChartStyle: '<svg onload=alert(1)>',
      costEntryMode: 'malicious',
      displayCurrency: 'EUR',
      customAaaYield: 999
    });
    expect(parseStoredUiPrefs(malicious)).toEqual({});

    const valid = JSON.stringify({
      sortBy: 'graham',
      sortDir: 'asc',
      expandedRange: '3y',
      expandedChartStyle: 'candle',
      costEntryMode: 'total',
      displayCurrency: 'CAD',
      customAaaYield: 5.5
    });
    expect(parseStoredUiPrefs(valid)).toEqual({
      sortBy: 'graham',
      sortDir: 'asc',
      expandedRange: '3y',
      expandedChartStyle: 'candle',
      costEntryMode: 'total',
      displayCurrency: 'CAD',
      customAaaYield: 5.5
    });

    // Verify loadUiPrefs() against globalThis.localStorage with literal "null" and XSS payload
    const origStorage = globalThis.localStorage;
    const store = new Map<string, string>();
    Object.defineProperty(globalThis, 'localStorage', {
      configurable: true,
      value: {
        getItem: (k: string) => store.get(k) ?? null,
        setItem: (k: string, v: string) => {
          store.set(k, v);
        },
        removeItem: (k: string) => {
          store.delete(k);
        }
      }
    });
    try {
      store.set('truestock:prefs:v1', 'null');
      expect(loadUiPrefs()).toEqual({});
      store.set('truestock:prefs:v1', malicious);
      expect(loadUiPrefs()).toEqual({});
      store.set('truestock:prefs:v1', valid);
      expect(loadUiPrefs().expandedRange).toBe('3y');
    } finally {
      Object.defineProperty(globalThis, 'localStorage', {
        configurable: true,
        value: origStorage
      });
    }
  });

  it('normalizes untrusted API currency strings and HTML-escapes existing holding note output', () => {
    expect(sanitizeCurrencyCode('GBp')).toBe('GBP');
    expect(sanitizeCurrencyCode('ZAc')).toBe('ZAR');
    expect(sanitizeCurrencyCode('ILa')).toBe('ILS');
    expect(sanitizeCurrencyCode('cad')).toBe('CAD');
    expect(sanitizeCurrencyCode('<img src=x onerror=alert(1)>')).toBe('USD');
    expect(sanitizeCurrencyCode('<b>')).toBe('USD');
    expect(sanitizeCurrencyCode('<img src=x onerror=alert(1)>', 'CAD')).toBe('CAD');

    const parsedXss = parseV7Quote(
      {
        symbol: 'AAPL',
        regularMarketPrice: 200,
        currency: '<img src=x onerror=alert(1)>'
      },
      Date.now()
    );
    expect(parsedXss?.currency).toBe('USD');

    const parsedTag3 = parseV7Quote(
      {
        symbol: 'RY.TO',
        regularMarketPrice: 150,
        currency: '<b>'
      },
      Date.now()
    );
    expect(parsedTag3?.currency).toBe('CAD');

    const html = renderExistingHoldingNoteHtml(10, 200, 2000, '<img src=x onerror=alert(1)>');
    expect(html).not.toContain('<img');
    expect(html).toContain('&lt;img src=x onerror=alert(1)&gt;');
  });

  it('maps international Yahoo ticker suffixes to CNBC chart symbols including .NE, .L, .DE, .T, and .HK', () => {
    expect(toCnbcChartSymbol('AAPL')).toBe('AAPL');
    expect(toCnbcChartSymbol('BRK-B')).toBe('BRK.B');
    expect(toCnbcChartSymbol('RY.TO')).toBe('RY-CA');
    expect(toCnbcChartSymbol('TECK-B.TO')).toBe('TECK.B-CA');
    expect(toCnbcChartSymbol('ABC.V')).toBe('ABC-VN');
    expect(toCnbcChartSymbol('NVDA.NE')).toBe('NVDA-NE');
    expect(toCnbcChartSymbol('XYZ.CN')).toBe('XYZ-CN');
    expect(toCnbcChartSymbol('SHEL.L')).toBe('SHEL-GB');
    expect(toCnbcChartSymbol('SAP.DE')).toBe('SAP-DE');
    expect(toCnbcChartSymbol('MC.PA')).toBe('MC-FR');
    expect(toCnbcChartSymbol('7203.T')).toBe('7203-JP');
    expect(toCnbcChartSymbol('0700.HK')).toBe('0700-HK');
    expect(toCnbcChartSymbol('BHP.AX')).toBe('BHP-AU');
    expect(toCnbcChartSymbol('NPN.JO')).toBe('NPN-ZA');
    expect(toCnbcChartSymbol('TEVA.TA')).toBe('TEVA-IL');
  });

  it('guards sub-0.0001 fractional shares, prevents Infinity overflow, and preserves avgCost in Set Exact mode (P2-21)', () => {
    const held: PortfolioHolding[] = [
      {
        symbol: 'AAPL',
        name: 'Apple Inc.',
        assetType: 'Stock',
        currency: 'USD',
        shares: 10,
        avgCost: 200,
        sector: 'Information Technology',
        industry: 'Technology Hardware',
        country: 'US',
        addedAt: 1
      }
    ];

    // Sub-0.0001 dust in Add mode is a safe no-op
    const addDust = mutateHoldings(held, { symbol: 'AAPL', shares: 0.00004, avgCost: 210, mode: 'add' });
    expect(addDust.action).toBe('noop');
    expect(addDust.holdings[0].shares).toBe(10);

    // Sub-0.0001 dust in Set Exact mode must NOT accidentally delete an existing position
    const setDust = mutateHoldings(held, { symbol: 'AAPL', shares: 0.00004, avgCost: null, mode: 'set' });
    expect(setDust.action).toBe('noop');
    expect(setDust.holdings).toHaveLength(1);
    expect(setDust.holdings[0].shares).toBe(10);

    // Explicit 0 in Set Exact mode removes cleanly
    const setZero = mutateHoldings(held, { symbol: 'AAPL', shares: 0, avgCost: null, mode: 'set' });
    expect(setZero.action).toBe('removed');
    expect(setZero.holdings).toHaveLength(0);

    // Huge 1e305 values must not overflow to Infinity
    const overflowAdd = mutateHoldings([], { symbol: 'AAPL', shares: 1e305, avgCost: 200, mode: 'add' });
    expect(overflowAdd.action).toBe('noop');
    expect(overflowAdd.holdings).toHaveLength(0);

    const overflowCost = mutateHoldings([], {
      symbol: 'AAPL',
      shares: STK_MIN_SHARES,
      avgCost: STK_MAX_AVG_COST * 10,
      mode: 'add'
    });
    expect(overflowCost.action).toBe('added');
    expect(overflowCost.holdings[0].avgCost).toBeNull();

    const overflowSum = mutateHoldings(held, { symbol: 'AAPL', shares: STK_MAX_SHARES, avgCost: 200, mode: 'add' });
    expect(overflowSum.action).toBe('noop');
    expect(overflowSum.holdings[0].shares).toBe(10);

    // Set Exact with blank avgCost (null) preserves existing $200 avgCost; clearAvgCost: true clears it explicitly
    const setPreserve = mutateHoldings(held, { symbol: 'AAPL', shares: 75, avgCost: null, mode: 'set' });
    expect(setPreserve.action).toBe('updated');
    expect(setPreserve.holdings[0].shares).toBe(75);
    expect(setPreserve.holdings[0].avgCost).toBe(200);

    const setExplicitClear = mutateHoldings(held, {
      symbol: 'AAPL',
      shares: 75,
      avgCost: null,
      clearAvgCost: true,
      mode: 'set'
    });
    expect(setExplicitClear.action).toBe('updated');
    expect(setExplicitClear.holdings[0].avgCost).toBeNull();
  });

  it('fixes dividendYield scaling, blocks TradingView cross-exchange mismatches, and renders daily chart dates in UTC (P2-22)', () => {
    // 1. Yahoo v7 dividendYield is already a percentage (0.029 -> 0.029%, NOT 2.90%), while v10 summaryDetail is decimal (0.22 -> 22%)
    const nvdaQuote = parseV7Quote(
      { symbol: 'NVDA', regularMarketPrice: 130, dividendYield: 0.029 },
      Date.now()
    );
    expect(nvdaQuote?.dividendYield).toBeCloseTo(0.029, 6);
    expect(normalizeYahooDividendYield(0.05, 'v7')).toBeCloseTo(0.05, 6);
    expect(normalizeYahooDividendYield(0.22, 'v10-summary')).toBeCloseTo(22, 6);
    expect(normalizeYahooDividendYield(0.0044, 'v10-summary')).toBeCloseTo(0.44, 6);

    // 2. TradingView cross-exchange guard: T.V (TSXV) must never fall back to TSX:T (TELUS)
    expect(toTradingViewName('T.V').preferredExchanges).toEqual(['TSXV']);
    expect(toTradingViewName('RY.TO').preferredExchanges).toEqual(['TSX']);
    expect(toTradingViewName('NVDA.NE').preferredExchanges).toEqual(['NEO', 'CBOE']);
    expect(toTradingViewName('ABC.CN').preferredExchanges).toEqual(['CSE']);

    const tvMap = new Map([['T', [{ sym: 'T.V', prefs: toTradingViewName('T.V').preferredExchanges }]]]);
    const tsxOnlyRows = [{ s: 'TSX:T', d: ['T', 'TELUS Corp', 'TSX'] }];
    expect(matchTradingViewRowsByExchange(tsxOnlyRows, tvMap).size).toBe(0);

    const withTsxvRows = [
      { s: 'TSX:T', d: ['T', 'TELUS Corp', 'TSX'] },
      { s: 'TSXV:T', d: ['T', 'TSXV Issuer', 'TSXV'] }
    ];
    const matched = matchTradingViewRowsByExchange(withTsxvRows, tvMap);
    expect(matched.get('T.V')?.s).toBe('TSXV:T');

    // 3. Midnight-UTC daily/weekly/monthly chart dates format in UTC (never shifted -1 day in Americas UTC- timezones)
    const jan15Utc = Date.UTC(2026, 0, 15, 0, 0, 0) / 1000;
    expect(formatAxisDate(jan15Utc, '1mo')).toBe('Jan 15');
    expect(formatAxisDate(jan15Utc, '3mo')).toBe('Jan 15');
    expect(formatAxisDate(jan15Utc, '1y')).toBe('Jan 26');
    expect(formatAxisDate(jan15Utc, '5y')).toBe('Jan 2026');
    expect(formatHoverDate(jan15Utc, '1mo')).toBe('Jan 15, 2026');
    expect(formatHoverDate(jan15Utc, '1y')).toBe('Jan 15, 2026');
  });

  it('fixes compact number boundary rounding, sub-unit compact money scaling, quick-qty float precision, FX fallback, and ticker/proxy helpers (P3-11/12/13)', () => {
    // 1. formatCompactNumber promotes 999_999 -> "1.00M" (never "1000.0K") and handles B/T boundaries cleanly
    expect(formatCompactNumber(999_999)).toBe('1.00M');
    expect(formatCompactNumber(999_949)).toBe('999.9K');
    expect(formatCompactNumber(999_999_999)).toBe('1.00B');
    expect(formatCompactNumber(999_999_999_999)).toBe('1.00T');
    expect(formatCompactNumber(-999_999)).toBe('−1.00M');

    // 2. stkFormatCompactMoney scales sub-unit currencies (GBp, ZAc, ILA) by /100 and promotes boundary values
    expect(stkFormatCompactMoney(150_000, 'GBp')).toBe('£1.5K');
    expect(stkFormatCompactMoney(50_000, 'ZAc')).toBe('R500');
    expect(stkFormatCompactMoney(250_000_000, 'ILA')).toBe('₪2.50M');
    expect(stkFormatCompactMoney(999_999, 'USD')).toBe('$1.00M');

    // 3. +1 quick-qty arithmetic eliminates IEEE-754 float drift ("1.1400000000000001")
    expect(String(addQuickShareQty(0.14, 1))).toBe('1.14');
    expect(String(addQuickShareQty(0.1, 0.2))).toBe('0.3');
    expect(String(addQuickShareQty(2.3456, 1))).toBe('3.3456');

    // 4. Unlisted FX never defaults 1:1, currency code suffix avoids redundant "CA$... CAD"
    expect(getFxMultiplier('XYZ', 'USD', 1.4)).toBe(0);
    expect(getFxMultiplier('XYZ', 'CAD', 1.4)).toBe(0);
    expect(formatWithCurrencyCode(stkFormatMoney(1250, 'CAD'), 'CAD')).toBe('CA$1,250.00');
    expect(formatWithCurrencyCode(stkFormatMoney(1250, 'USD'), 'USD')).toBe('$1,250.00 USD');

    // 5. Dot-class Canadian tickers normalize on Enter, custom proxy validates URLs, and multi-tab share merges duplicates
    expect(normalizeEnteredTicker('TECK.B.TO')).toBe('TECK-B.TO');
    expect(normalizeEnteredTicker('BRK.B')).toBe('BRK-B');
    expect(validateCustomApiBaseUrl('javascript:alert(1)').ok).toBe(false);
    expect(validateCustomApiBaseUrl('https://proxy.example.workers.dev/').normalized).toBe(
      'https://proxy.example.workers.dev'
    );
    expect(validateCustomApiBaseUrl('').ok).toBe(true);

    const t1 = mutateHoldings([], { symbol: 'AAPL', shares: 10, avgCost: 200, mode: 'add' }).holdings;
    const t2 = mutateHoldings([], { symbol: 'AAPL', shares: 5, avgCost: 230, mode: 'add' }).holdings;
    const merged = mergeHoldingsForSummary([...t1, ...t2]);
    expect(merged).toHaveLength(1);
    expect(merged[0].shares).toBe(15);
    expect(merged[0].avgCost).toBeCloseTo(210, 4);
  });
});
