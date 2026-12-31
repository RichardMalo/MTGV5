import { describe, expect, it } from 'vitest';
import {
  STK_MAX_AVG_COST,
  STK_MAX_HOLDINGS_PER_TAB,
  STK_MAX_SHARES,
  STK_MAX_SHARED_TABS,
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
  inferCountryFromSymbol,
  mergeHoldingsForSummary,
  mutateHoldings,
  normalizeGicsSector,
  restoreTabHoldingsSnapshot,
  serializeHoldings,
  serializeWorkspace,
  updateHoldingGrahamGrowthRate
} from '../../stocks/src/core/portfolio.js';
import {
  addQuickShareQty,
  csvEscape,
  currencySymbolPrefix,
  formatCompactNumber,
  formatPercent,
  formatPrice,
  formatWithCurrencyCode,
  isSubUnitCurrency,
  majorCurrencyCode,
  parseNumericInput,
  stkFormatCompactMoney,
  stkFormatMoney,
  subUnitDivisor
} from '../../stocks/src/core/format.js';
import {
  clearMarketCaches,
  fetchDirectChart,
  fetchLiveQuotes,
  fetchStockChart,
  matchTradingViewRowsByExchange,
  normalizeSubUnitPriceTarget,
  normalizeYahooDividendYield,
  parseV7Quote,
  sanitizeCurrencyCode,
  toCnbcChartSymbol,
  toTradingViewName,
  trimDirectIntradayBars
} from '../../stocks/src/core/market-api.js';
import { formatAxisDate, formatHoverDate } from '../../stocks/src/charts/stock-chart.js';
import {
  loadUiPrefs,
  normalizeEnteredTicker,
  parseStoredUiPrefs,
  renderExistingHoldingNoteHtml,
  validateComposerCostInput,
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

  it('maps international Yahoo ticker suffixes to CNBC chart symbols including .V, .NE, .L, .DE, .T, and .HK', () => {
    expect(toCnbcChartSymbol('AAPL')).toBe('AAPL');
    expect(toCnbcChartSymbol('BRK-B')).toBe('BRK.B');
    expect(toCnbcChartSymbol('RY.TO')).toBe('RY-CA');
    expect(toCnbcChartSymbol('TECK-B.TO')).toBe('TECK.B-CA');
    expect(toCnbcChartSymbol('TOI.V')).toBe('TOI-CA');
    expect(toCnbcChartSymbol('ABC.V')).toBe('ABC-CA');
    expect(toCnbcChartSymbol('AAPL.NE')).toBe('AAPL-CA');
    expect(toCnbcChartSymbol('NVDA.NE')).toBe('NVDA-CA');
    expect(toCnbcChartSymbol('XYZ.CN')).toBe('XYZ-CA');
    expect(toCnbcChartSymbol('SHEL.L')).toBe('SHEL-GB');
    expect(toCnbcChartSymbol('SAP.DE')).toBe('SAP-DE');
    expect(toCnbcChartSymbol('MC.PA')).toBe('MC-FR');
    expect(toCnbcChartSymbol('7203.T')).toBe('7203.T-JP');
    expect(toCnbcChartSymbol('0700.HK')).toBe('700-HK');
    expect(toCnbcChartSymbol('0005.HK')).toBe('5-HK');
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

  it('isolates Undo restoration to the originating tab after tab switches, shared previews, or tab deletion (P0-1)', () => {
    const tab1Initial = mutateHoldings([], { symbol: 'AAPL', shares: 10, avgCost: 200, mode: 'add' }).holdings;
    const tab2Initial = mutateHoldings([], { symbol: 'MSFT', shares: 25, avgCost: 400, mode: 'add' }).holdings;
    const tabs = [
      createPortfolioTab({ id: 'pt-1', name: 'Core', holdings: [] }),
      createPortfolioTab({ id: 'pt-2', name: 'TFSA', holdings: tab2Initial })
    ];

    // User cleared Tab 1, switched to Tab 2, then clicked Undo: Tab 1 restores, Tab 2 stays untouched
    const crossTab = restoreTabHoldingsSnapshot(tabs, 'pt-1', tab1Initial, 'pt-2', false);
    expect(crossTab.restored).toBe(true);
    expect(crossTab.nextActiveHoldings).toBeNull();
    expect(tabs[0].holdings.map((h) => h.symbol)).toEqual(['AAPL']);
    expect(tabs[1].holdings.map((h) => h.symbol)).toEqual(['MSFT']);

    // Same-tab Undo restores both tab storage and active view holdings
    tabs[0].holdings = [];
    const sameTab = restoreTabHoldingsSnapshot(tabs, 'pt-1', tab1Initial, 'pt-1', false);
    expect(sameTab.restored).toBe(true);
    expect(sameTab.nextActiveHoldings?.map((h) => h.symbol)).toEqual(['AAPL']);

    // Undo while inspecting a shared link preview restores underlying tab without replacing preview state
    tabs[0].holdings = [];
    const duringPreview = restoreTabHoldingsSnapshot(tabs, 'pt-1', tab1Initial, 'pt-1', true);
    expect(duringPreview.restored).toBe(true);
    expect(duringPreview.nextActiveHoldings).toBeNull();
    expect(tabs[0].holdings.map((h) => h.symbol)).toEqual(['AAPL']);

    // Undo after original tab was deleted is a safe no-op
    const missingTab = restoreTabHoldingsSnapshot([tabs[1]], 'pt-1', tab1Initial, 'pt-2', false);
    expect(missingTab).toEqual({ restored: false, nextActiveHoldings: null });
    expect(tabs[1].holdings.map((h) => h.symbol)).toEqual(['MSFT']);
  });

  it('clamps Infinity/NaN URL hash & storage holdings, caps counts, and sanitizes entered tickers (P0-2)', () => {
    const hashDecoded = decodeSharedHash(
      '#p=AAPL:1e308:1e308,MSFT:10:1e308,NVDA:0.00001:100,BAD%20SYM:10:50,<XSS>:5:10,GOOGL:5:180'
    );
    expect(hashDecoded).not.toBeNull();
    expect(hashDecoded!.tabs[0].holdings.map((h) => h.symbol)).toEqual(['MSFT', 'GOOGL']);
    expect(hashDecoded!.tabs[0].holdings[0].avgCost).toBeNull();
    expect(hashDecoded!.tabs[0].holdings[1]).toMatchObject({ symbol: 'GOOGL', shares: 5, avgCost: 180 });

    // Pure overflow hash returns null instead of poisoning portfolio summary with NaN/Infinity
    expect(decodeSharedHash('#p=AAPL:1e308:1e308')).toBeNull();

    // Multi-tab workspace hash caps tabs at STK_MAX_SHARED_TABS
    const manyTabs = Array.from({ length: STK_MAX_SHARED_TABS + 5 }, (_, i) => `T${i}~USD~AAPL:1:200`).join('|');
    const cappedWs = decodeSharedHash(`#ws=1&t=${manyTabs}`);
    expect(cappedWs?.tabs).toHaveLength(STK_MAX_SHARED_TABS);

    // localStorage deserialization applies identical bounds & per-tab holding cap
    const rawItems = [
      { symbol: 'AAPL', shares: 1e308, avgCost: 1e308 },
      { symbol: 'BAD<SCRIPT>', shares: 10, avgCost: 100 },
      { symbol: 'MSFT', shares: 10, avgCost: STK_MAX_AVG_COST + 1, manualPrice: 1e308 },
      ...Array.from({ length: STK_MAX_HOLDINGS_PER_TAB + 10 }, (_, i) => ({
        symbol: `S${i}`,
        shares: 1,
        avgCost: 10
      }))
    ];
    const restored = deserializeHoldings(JSON.stringify(rawItems))!;
    expect(restored).toHaveLength(STK_MAX_HOLDINGS_PER_TAB);
    expect(restored[0]).toMatchObject({ symbol: 'MSFT', shares: 10, avgCost: null, manualPrice: undefined });

    // Ticker input sanitization strips unsafe characters and limits length
    expect(normalizeEnteredTicker('  brk.b ')).toBe('BRK-B');
    expect(normalizeEnteredTicker('TECK.B.TO')).toBe('TECK-B.TO');
    expect(normalizeEnteredTicker('!!!@@@###')).toBe('');
    expect(normalizeEnteredTicker('<script>alert(1)</script>').length).toBeLessThanOrEqual(16);
    expect(mutateHoldings([], { symbol: 'BAD SYM!', shares: 10, avgCost: 50, mode: 'add' }).action).toBe('noop');
  });

  it('never fabricates book cost when merging or adding mixed costed and uncosted lots (P0-3)', () => {
    const costed = mutateHoldings([], { symbol: 'AAPL', shares: 10, avgCost: 200, mode: 'add' }).holdings;
    const uncosted = mutateHoldings([], { symbol: 'AAPL', shares: 10, avgCost: null, mode: 'add' }).holdings;

    // Cross-tab merge (either order): mixed costed + uncosted -> null avgCost
    const mergedA = mergeHoldingsForSummary([...costed, ...uncosted]);
    expect(mergedA).toHaveLength(1);
    expect(mergedA[0].shares).toBe(20);
    expect(mergedA[0].avgCost).toBeNull();

    const mergedB = mergeHoldingsForSummary([...uncosted, ...costed]);
    expect(mergedB).toHaveLength(1);
    expect(mergedB[0].shares).toBe(20);
    expect(mergedB[0].avgCost).toBeNull();

    // mutateHoldings('add'): adding uncosted shares onto a costed position clears avgCost to null
    const addUncostedToCosted = mutateHoldings(costed, { symbol: 'AAPL', shares: 10, avgCost: null, mode: 'add' });
    expect(addUncostedToCosted.holdings[0].shares).toBe(20);
    expect(addUncostedToCosted.holdings[0].avgCost).toBeNull();

    // mutateHoldings('add'): adding costed shares onto an uncosted position keeps avgCost null
    const addCostedToUncosted = mutateHoldings(uncosted, { symbol: 'AAPL', shares: 10, avgCost: 250, mode: 'add' });
    expect(addCostedToUncosted.holdings[0].shares).toBe(20);
    expect(addCostedToUncosted.holdings[0].avgCost).toBeNull();

    // Both costed still computes exact weighted average
    const addBothCosted = mutateHoldings(costed, { symbol: 'AAPL', shares: 10, avgCost: 250, mode: 'add' });
    expect(addBothCosted.holdings[0].shares).toBe(20);
    expect(addBothCosted.holdings[0].avgCost).toBeCloseTo(225, 4);
  });

  it('falls back from empty weekend/holiday CNBC 1D bars to the final trading session in 5D (P0-4)', async () => {
    const origFetch = globalThis.fetch;
    const requestedUrls: string[] = [];
    // Thursday close at 20:00 UTC, Friday session 13:30–20:00 UTC (17.5h overnight gap)
    const thu1 = Date.UTC(2026, 4, 14, 19, 45, 0);
    const thu2 = Date.UTC(2026, 4, 14, 20, 0, 0);
    const fri1 = Date.UTC(2026, 4, 15, 13, 30, 0);
    const fri2 = Date.UTC(2026, 4, 15, 16, 45, 0);
    const fri3 = Date.UTC(2026, 4, 15, 20, 0, 0);

    // Sydney session crossing UTC midnight (23:00 UTC Thu -> 05:00 UTC Fri)
    const sydPrev = Date.UTC(2026, 4, 14, 5, 0, 0);
    const syd1 = Date.UTC(2026, 4, 14, 23, 0, 0);
    const syd2 = Date.UTC(2026, 4, 15, 1, 0, 0);
    const syd3 = Date.UTC(2026, 4, 15, 5, 0, 0);

    globalThis.fetch = (async (input: string | URL | Request) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
      requestedUrls.push(url);
      if (url.includes('/1D.json')) {
        return new Response(JSON.stringify({ barData: { priceBars: [] } }), { status: 200 });
      }
      if (url.includes('symbol=BHP-AU')) {
        return new Response(
          JSON.stringify({
            barData: {
              priceBars: [
                { open: 40, high: 41, low: 39.5, close: 40.5, volume: 100, tradeTimeinMills: sydPrev },
                { open: 40.6, high: 41.2, low: 40.4, close: 41.0, volume: 120, tradeTimeinMills: syd1 },
                { open: 41.0, high: 41.5, low: 40.9, close: 41.3, volume: 130, tradeTimeinMills: syd2 },
                { open: 41.3, high: 41.8, low: 41.1, close: 41.6, volume: 140, tradeTimeinMills: syd3 }
              ]
            }
          }),
          { status: 200 }
        );
      }
      return new Response(
        JSON.stringify({
          barData: {
            priceBars: [
              { open: 198, high: 199, low: 197, close: 198.5, volume: 1000, tradeTimeinMills: thu1 },
              { open: 198.5, high: 200, low: 198, close: 200.0, volume: 1200, tradeTimeinMills: thu2 },
              { open: 201, high: 202, low: 200.5, close: 201.5, volume: 1500, tradeTimeinMills: fri1 },
              { open: 201.5, high: 203, low: 201, close: 202.5, volume: 1600, tradeTimeinMills: fri2 },
              { open: 202.5, high: 204, low: 202, close: 203.5, volume: 1800, tradeTimeinMills: fri3 }
            ]
          }
        }),
        { status: 200 }
      );
    }) as typeof fetch;

    try {
      const series = await fetchDirectChart('AAPL', '1d');
      expect(requestedUrls.some((u) => u.includes('/1D.json?symbol=AAPL'))).toBe(true);
      expect(requestedUrls.some((u) => u.includes('/5D.json?symbol=AAPL'))).toBe(true);
      expect(series.range).toBe('1d');
      expect(series.points).toHaveLength(3);
      expect(series.points[0].time).toBe(fri1 / 1000);
      expect(series.points[2].close).toBe(203.5);
      expect(series.previousClose).toBe(200.0);

      // Session crossing UTC midnight stays intact rather than splitting at 00:00 UTC
      const sydSeries = await fetchDirectChart('BHP.AX', '1d');
      expect(sydSeries.points).toHaveLength(3);
      expect(sydSeries.points[0].time).toBe(syd1 / 1000);
      expect(sydSeries.previousClose).toBe(40.5);
    } finally {
      globalThis.fetch = origFetch;
    }
  });

  it('scales LSE/JSE/TASE sub-unit charts without poisoning cache, preserves YTD prior-year close, isolates Shared Preview Graham g, validates cost inputs, and maps global tickers/sectors (P2-16..22)', async () => {
    const origFetch = globalThis.fetch;
    clearMarketCaches();
    let fetchCount = 0;

    const dec31 = Date.UTC(2025, 11, 31, 16, 0, 0);
    const jan02 = Date.UTC(2026, 0, 2, 16, 0, 0);
    const jan05 = Date.UTC(2026, 0, 5, 16, 0, 0);

    globalThis.fetch = (async (input: string | URL | Request) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
      fetchCount += 1;
      if (url.includes('symbol=SHEL-GB')) {
        return new Response(
          JSON.stringify({
            barData: {
              priceBars: [
                { open: 3800, high: 3850, low: 3780, close: 3810, volume: 1000, tradeTimeinMills: dec31 },
                { open: 3820, high: 3860, low: 3810, close: 3840, volume: 1200, tradeTimeinMills: jan02 },
                { open: 3840, high: 3900, low: 3830, close: 3880, volume: 1300, tradeTimeinMills: jan05 }
              ]
            }
          }),
          { status: 200 }
        );
      }
      return new Response(
        JSON.stringify({
          barData: {
            priceBars: [
              { open: 100, high: 101, low: 99, close: 100, volume: 1000, tradeTimeinMills: dec31 },
              { open: 102, high: 105, low: 101, close: 105, volume: 1200, tradeTimeinMills: jan02 },
              { open: 105, high: 112, low: 104, close: 110, volume: 1300, tradeTimeinMills: jan05 }
            ]
          }
        }),
        { status: 200 }
      );
    }) as typeof fetch;

    try {
      // P2-16: Fetching SHEL.L without knownPreviousClose must NOT cache raw unscaled pence (3880)
      const unscaled = await fetchStockChart('SHEL.L', 'ytd', undefined, null);
      expect(unscaled.points[unscaled.points.length - 1]!.close).toBe(3880);
      const countAfterFirst = fetchCount;

      // Once a major-unit reference price (£38.36) is supplied, fetchStockChart re-fetches and scales both points and YTD previousClose by 0.01
      const scaled = await fetchStockChart('SHEL.L', 'ytd', undefined, 38.36);
      expect(fetchCount).toBeGreaterThan(countAfterFirst);
      expect(scaled.points[scaled.points.length - 1]!.close).toBeCloseTo(38.8, 2);
      expect(scaled.previousClose).toBeCloseTo(38.1, 2);

      // P2-17: YTD chart preserves Dec 31 prior-year close (100) as previousClose while displaying Jan bars
      const aaplYtd = await fetchDirectChart('AAPL', 'ytd');
      expect(aaplYtd.points).toHaveLength(2);
      expect(aaplYtd.points[0]!.close).toBe(105);
      expect(aaplYtd.previousClose).toBe(100);
    } finally {
      globalThis.fetch = origFetch;
      clearMarketCaches();
    }

    // P2-18: Composer cost validation rejects negative, malformed, and zero (in Add mode) while allowing explicit 0 clear in Set mode
    expect(validateComposerCostInput('-150', 10, 'add', 'perShare').ok).toBe(false);
    expect(validateComposerCostInput('200..50', 10, 'add', 'perShare').ok).toBe(false);
    expect(validateComposerCostInput('abc', 10, 'add', 'perShare').ok).toBe(false);
    expect(validateComposerCostInput('0', 10, 'add', 'perShare').ok).toBe(false);
    expect(validateComposerCostInput('0', 10, 'set', 'perShare')).toMatchObject({ ok: true, avgCost: null, clearAvgCost: true });
    expect(validateComposerCostInput('$215.50', 10, 'add', 'perShare')).toMatchObject({ ok: true, avgCost: 215.5, clearAvgCost: false });

    // P2-19: Extended international TradingView market mappings
    expect(toTradingViewName('AMXB.MX')).toEqual({ market: 'mexico', tvName: 'AMXB', preferredExchanges: ['BMV', 'BIVA'] });
    expect(toTradingViewName('600519.SS').market).toBe('china');
    expect(toTradingViewName('000858.SZ').preferredExchanges).toEqual(['SZSE']);
    expect(toTradingViewName('PKO.WA').market).toBe('poland');
    expect(toTradingViewName('ABI.BR').market).toBe('belgium');
    expect(toTradingViewName('NOKIA.HE').market).toBe('finland');
    expect(toTradingViewName('EBS.VI').market).toBe('austria');

    // P2-20: Tuning Graham growth rate g in Shared Preview mutates in-memory holding without requesting tab persistence
    const previewHoldings = mutateHoldings([], { symbol: 'AAPL', shares: 10, avgCost: 200, mode: 'add' }).holdings;
    const inPreview = updateHoldingGrahamGrowthRate(previewHoldings, 'AAPL', 14.25, true);
    expect(inPreview).toEqual({ updated: true, shouldPersist: false });
    expect(previewHoldings[0]!.grahamGrowthRate).toBe(14.3);

    const savedHoldings = mutateHoldings([], { symbol: 'AAPL', shares: 10, avgCost: 200, mode: 'add' }).holdings;
    const inSaved = updateHoldingGrahamGrowthRate(savedHoldings, 'AAPL', 11.4, false);
    expect(inSaved).toEqual({ updated: true, shouldPersist: true });
    expect(savedHoldings[0]!.grahamGrowthRate).toBe(11.4);

    // P2-22: Morningstar/Yahoo sector names normalize to standard GICS labels
    expect(normalizeGicsSector('Technology')).toBe('Information Technology');
    expect(normalizeGicsSector('Healthcare')).toBe('Health Care');
    expect(normalizeGicsSector('Financial Services')).toBe('Financials');
    expect(normalizeGicsSector('Consumer Cyclical')).toBe('Consumer Discretionary');
    expect(normalizeGicsSector('Consumer Defensive')).toBe('Consumer Staples');
    expect(normalizeGicsSector('Basic Materials')).toBe('Materials');
    expect(normalizeGicsSector('Equity')).toBe('Other');
  });

  it('eliminates negative-zero formatting, hardens CSV injection with leading whitespace/newlines, and marks unlisted FX book cost unconvertible (P3-18, P3-19)', () => {
    // P3-19: Negative-zero clamping
    expect(stkFormatMoney(-0.001, 'USD', 2)).toBe('$0.00');
    expect(stkFormatMoney(-0.4, 'USD', 0)).toBe('$0');
    expect(formatPercent(-0.001, 2)).toBe('0.00%');
    expect(formatPercent(-0.04, 1)).toBe('0.0%');
    expect(stkFormatCompactMoney(-0.1, 'USD')).toBe('$0');

    // P3-19: CSV formula neutralization with leading spaces / tabs / newlines
    expect(csvEscape(' =HYPERLINK("http://evil")')).toBe('"\' =HYPERLINK(""http://evil"")"');
    expect(csvEscape('\n=1+1')).toBe('"\'\n=1+1"');
    expect(csvEscape('  +SUM(A1:A2)')).toBe("'  +SUM(A1:A2)");
    expect(csvEscape('\t@cmd')).toBe("'\t@cmd");
    expect(csvEscape('-12.34')).toBe('-12.34'); // numeric strings stay unprefixed

    // P3-18: Unlisted currency (fxRateToDisplay === 0) does not report $0.00 book cost
    const exotic = mutateHoldings([], {
      symbol: 'EXOTIC',
      name: 'Exotic Corp',
      currency: 'ZZZ',
      shares: 10,
      avgCost: 50,
      manualPrice: 60,
      mode: 'add'
    }).holdings;
    const summary = computePortfolioSummary(exotic, new Map(), {
      isDark: false,
      sortBy: 'marketValue',
      sortDir: 'desc',
      displayCurrency: 'USD',
      usdToCadRate: 1.4
    });
    expect(summary.rows[0]!.fxRateToDisplay).toBe(0);
    expect(summary.rows[0]!.bookCostDisplay).toBeNull();
    expect(summary.rows[0]!.unrealizedGainLossDisplay).toBeNull();
    expect(summary.hasAnyBookCost).toBe(false);
    expect(summary.costedHoldingCount).toBe(0);
  });

  it('guards Yahoo trailingAnnualDividendYield on sub-units/ADRs, preserves fractional lot avgCost, sinks unconvertible FX in sort/CSV, and maps expanded European CNBC symbols (S1, S7, S8, S9)', () => {
    const now = Date.now();
    // S1a: Sub-unit London stock (BARC.L in GBp) uses normalized dividendYield (2.81%), NOT 100×-too-low trailingAnnualDividendYield (0.03%)
    const barc = parseV7Quote(
      {
        symbol: 'BARC.L',
        currency: 'GBp',
        financialCurrency: 'GBP',
        regularMarketPrice: 409.75,
        trailingAnnualDividendYield: 0.0002818,
        dividendYield: 2.81
      },
      now
    )!;
    expect(barc.dividendYield).toBeCloseTo(2.81, 2);

    // S1b: Foreign-reporting ADR (NVO USD/DKK) rejects 29.79% raw trailing yield and keeps normalized 4.54%
    const nvo = parseV7Quote(
      {
        symbol: 'NVO',
        currency: 'USD',
        financialCurrency: 'DKK',
        regularMarketPrice: 60,
        trailingAnnualDividendYield: 0.2979,
        dividendYield: 4.54
      },
      now
    )!;
    expect(nvo.dividendYield).toBeCloseTo(4.54, 2);

    // S1c: Multi-share ratio ADR (BP 6:1 USD/USD) rejects 0.79% (ratio 0.165x vs 4.78%) and uses normalized 4.78%
    const bp = parseV7Quote(
      {
        symbol: 'BP',
        currency: 'USD',
        financialCurrency: 'USD',
        regularMarketPrice: 35,
        trailingAnnualDividendYield: 0.0079,
        dividendYield: 4.78
      },
      now
    )!;
    expect(bp.dividendYield).toBeCloseTo(4.78, 2);

    // S7: Merging 100%-costed fractional lots preserves avgCost despite 4-decimal share rounding
    const lot1: PortfolioHolding = {
      symbol: 'AAPL',
      name: 'Apple Inc.',
      assetType: 'Stock',
      country: 'US',
      shares: 1.33334,
      avgCost: 200,
      currency: 'USD',
      sector: 'Information Technology',
      industry: 'Consumer Electronics',
      addedAt: 1,
      updatedAt: 1
    };
    const lot2: PortfolioHolding = { ...lot1, shares: 1.33334, avgCost: 220 };
    const merged = mergeHoldingsForSummary([lot1, lot2]);
    expect(merged.length).toBe(1);
    expect(merged[0]!.avgCost).toBeCloseTo(210, 2);

    // S8: Unconvertible FX holding sorts last (both asc & desc) and exports blank display value & weight in CSV
    const mixedFx: PortfolioHolding[] = [
      ...mutateHoldings([], { symbol: 'EXOTIC', name: 'Exotic Corp', currency: 'ZZZ', shares: 10, avgCost: 50, manualPrice: 60, mode: 'add' }).holdings,
      ...mutateHoldings([], { symbol: 'AAPL', name: 'Apple Inc.', currency: 'USD', shares: 2, avgCost: 200, manualPrice: 250, mode: 'add' }).holdings
    ];
    const ascSummary = computePortfolioSummary(mixedFx, new Map(), {
      isDark: false,
      sortBy: 'marketValue',
      sortDir: 'asc',
      displayCurrency: 'USD',
      usdToCadRate: 1.4
    });
    expect(ascSummary.rows[0]!.holding.symbol).toBe('AAPL');
    expect(ascSummary.rows[1]!.holding.symbol).toBe('EXOTIC');
    const csvLines = exportPortfolioCsv(ascSummary).split('\n');
    const headers = csvLines[0]!.split(',');
    const exoticCols = csvLines[2]!.split(',');
    expect(exoticCols[headers.indexOf('Market Value (USD)')]).toBe('');
    expect(exoticCols[headers.indexOf('Portfolio Weight %')]).toBe('');

    // S9: Expanded European exchanges map cleanly for CNBC symbols
    expect(toCnbcChartSymbol('PKO.WA')).toBe('PKO-PL');
    expect(toCnbcChartSymbol('ABI.BR')).toBe('ABI-BE');
    expect(toCnbcChartSymbol('NOKIA.HE')).toBe('NOKIA-FI');
    expect(toCnbcChartSymbol('EBS.VI')).toBe('EBS-AT');
  });

  it('trims multi-day CNBC 1D/5D sessions, normalizes UK/Nordic TradingView names, handles KWF/3-decimal currencies, European decimals, and country inference', () => {
    // 1. P0-1: trimDirectIntradayBars isolates ONLY the latest regular session on 1D and last 5 trading sessions on 5D
    const multiDayBars = [
      // Day 1 (Dec 29) regular + after-hours
      { point: { time: 1000, open: 340, high: 341, low: 339, close: 340.5, volume: 100 }, dateKey: '20261229', timeKey: '155900' },
      { point: { time: 1060, open: 340.5, high: 341, low: 340, close: 340.9, volume: 50 }, dateKey: '20261229', timeKey: '160500' },
      // Day 2 (Dec 30) regular + after-hours
      { point: { time: 2000, open: 339, high: 340, low: 338, close: 339.98, volume: 100 }, dateKey: '20261230', timeKey: '160000' },
      { point: { time: 2060, open: 340, high: 340.5, low: 339.8, close: 340.2, volume: 40 }, dateKey: '20261230', timeKey: '170000' },
      // Day 3 (Dec 31) pre-market + regular + after-hours
      { point: { time: 3000, open: 339, high: 339.5, low: 338.5, close: 339.1, volume: 30 }, dateKey: '20261231', timeKey: '080000' },
      { point: { time: 3100, open: 339.5, high: 340, low: 339, close: 339.6, volume: 200 }, dateKey: '20261231', timeKey: '093000' },
      { point: { time: 3200, open: 339.6, high: 339.8, low: 337, close: 337.1, volume: 300 }, dateKey: '20261231', timeKey: '160000' },
      { point: { time: 3260, open: 337.1, high: 337.2, low: 337, close: 337.09, volume: 20 }, dateKey: '20261231', timeKey: '160600' }
    ];
    const trimmed1d = trimDirectIntradayBars(multiDayBars, '1d', '09:30:00', '16:00:00');
    expect(trimmed1d.points).toHaveLength(2);
    expect(trimmed1d.points[0]!.time).toBe(3100);
    expect(trimmed1d.points[1]!.time).toBe(3200);
    expect(trimmed1d.priorSessionClose).toBe(339.98);

    // 5D trims 8 distinct trading days down to the last 5 distinct trading days
    const eightDays = Array.from({ length: 8 }, (_, d) => [
      { point: { time: (d + 1) * 10000, open: 100 + d, high: 101 + d, low: 99 + d, close: 100.5 + d, volume: 100 }, dateKey: `202612${String(20 + d).padStart(2, '0')}`, timeKey: '100000' },
      { point: { time: (d + 1) * 10000 + 60, open: 100.5 + d, high: 102 + d, low: 100 + d, close: 101 + d, volume: 100 }, dateKey: `202612${String(20 + d).padStart(2, '0')}`, timeKey: '150000' }
    ]).flat();
    const trimmed5d = trimDirectIntradayBars(eightDays, '5d', '09:30:00', '16:00:00');
    expect(trimmed5d.points).toHaveLength(10); // 5 days × 2 bars/day
    expect(trimmed5d.points[0]!.time).toBe(40000);

    // 2. P0-2: UK .L hyphens -> dots & Nordic .CO/.ST/.HE hyphens -> underscores in toTradingViewName
    expect(toTradingViewName('BT-A.L')).toMatchObject({ market: 'uk', tvName: 'BT.A' });
    expect(toTradingViewName('NOVO-B.CO')).toMatchObject({ market: 'denmark', tvName: 'NOVO_B' });
    expect(toTradingViewName('VOLV-B.ST')).toMatchObject({ market: 'sweden', tvName: 'VOLV_B' });
    expect(toTradingViewName('UPM-B.HE')).toMatchObject({ market: 'finland', tvName: 'UPM_B' });

    // 3. P1-3: currencySymbolPrefix never defaults unlisted currencies to bare "$"; KWF (1/1000 KWD) & 3-decimal ISO formatting
    expect(currencySymbolPrefix('USD')).toBe('$');
    expect(currencySymbolPrefix('MXN')).toBe('MX$');
    expect(currencySymbolPrefix('SAR')).toBe('SAR ');
    expect(currencySymbolPrefix('IDR')).toBe('IDR ');
    expect(currencySymbolPrefix('KWD')).toBe('KWD ');
    expect(stkFormatCompactMoney(6.4e12, 'SAR')).toBe('SAR 6.40T');
    expect(stkFormatCompactMoney(1.5e12, 'MXN')).toBe('MX$1.50T');

    expect(subUnitDivisor('KWF')).toBe(1000);
    expect(isSubUnitCurrency('KWF')).toBe(true);
    expect(majorCurrencyCode('KWF')).toBe('KWD');
    expect(formatPrice(879, 'KWF')).toContain('0.879');
    expect(stkFormatMoney(1.234, 'KWD', 2)).toContain('1.234');
    expect(getFxMultiplier('KWF', 'USD', 1.4)).toBeCloseTo(0.00325, 6);
    const kuwaitQuote = parseV7Quote({ symbol: 'NBK.KW', currency: 'KWF', regularMarketPrice: 879 }, Date.now())!;
    expect(kuwaitQuote.currency).toBe('KWD');
    expect(kuwaitQuote.price).toBeCloseTo(0.879, 4);

    // 4. European decimal-comma & expanded ISO currency input parsing
    expect(parseNumericInput('1.250,50 €')).toBe(1250.5);
    expect(parseNumericInput('500 000,50 €')).toBe(500000.5);
    expect(parseNumericInput('12,50 €')).toBe(12.5);
    expect(parseNumericInput('KWD 1.234')).toBe(1.234);
    expect(parseNumericInput('SAR 26.44')).toBe(26.44);
    expect(validateComposerCostInput('1.250,50 €', 10, 'add', 'perShare')).toMatchObject({ ok: true, avgCost: 1250.5 });
    expect(validateComposerCostInput('SAR 26.44', 10, 'add', 'perShare')).toMatchObject({ ok: true, avgCost: 26.44 });
    expect(validateComposerCostInput('KWD 1.234', 10, 'add', 'perShare')).toMatchObject({ ok: true, avgCost: 1.234 });

    // 5. P2-11: inferCountryFromSymbol & shared link decoding preserve international/Canadian countries
    expect(inferCountryFromSymbol('SHEL.L')).toBe('GB');
    expect(inferCountryFromSymbol('SAP.DE')).toBe('DE');
    expect(inferCountryFromSymbol('7203.T')).toBe('JP');
    expect(inferCountryFromSymbol('UNKNOWN.TO')).toBe('CA');
    const sharedIntl = decodeSharedHash('#p=UNKNOWN.TO:10:25,SHEL.L:5:35');
    expect(sharedIntl!.tabs[0]!.holdings[0]!.country).toBe('CA');
    expect(sharedIntl!.tabs[0]!.holdings[1]!.country).toBe('GB');
  });

  it('falls back to Tier 2 for failed proxy batches when a portfolio exceeds 75 holdings (P2-12)', async () => {
    const origFetch = globalThis.fetch;
    const origStorage = globalThis.localStorage;
    const symbols = Array.from({ length: 80 }, (_, i) => `SYM${i + 1}`);
    let tvFallbackCalled = false;

    const mem = new Map<string, string>([['truestock:apiBase', 'https://proxy.example.test']]);
    Object.defineProperty(globalThis, 'localStorage', {
      configurable: true,
      value: {
        getItem: (k: string) => mem.get(k) ?? null,
        setItem: (k: string, v: string) => mem.set(k, v),
        removeItem: (k: string) => mem.delete(k)
      }
    });
    globalThis.fetch = (async (input: string | URL | Request) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
      if (url.includes('/api/market/quotes')) {
        // Batch 1 (75 symbols) succeeds; Batch 2 (5 symbols: SYM76..SYM80) fails HTTP 502
        if (url.includes('SYM76')) {
          return new Response('Bad Gateway', { status: 502 });
        }
        return new Response(
          JSON.stringify({
            source: 'yahoo',
            timestamp: Date.now(),
            quotes: symbols.slice(0, 75).map((s) => ({ symbol: s, currency: 'USD', regularMarketPrice: 100 }))
          }),
          { status: 200, headers: { 'content-type': 'application/json' } }
        );
      }
      if (url.includes('scanner.tradingview.com/america/scan')) {
        tvFallbackCalled = true;
        return new Response(
          JSON.stringify({
            data: symbols.slice(75).map((s) => ({
              s: `NASDAQ:${s}`,
              d: [s, `${s} Corp`, 'NASDAQ', 'stock', 50, 1.0, 0.5, 51, 49, 50, 1000, 1e9, 1000, 15, 3.3, 12, 1.2, 1.5, 60, 40, 2, 3, 10, 5, 10, 15, 0.2, 1e8, 'Technology', 'Software', 55, 60, 45, 5, 3, 1, 0, 0, 'USD', 3.3, 3.5, 50, 0, 1e9]
            }))
          }),
          { status: 200, headers: { 'content-type': 'application/json' } }
        );
      }
      return new Response(JSON.stringify({ data: [] }), { status: 200, headers: { 'content-type': 'application/json' } });
    }) as typeof fetch;

    try {
      const res = await fetchLiveQuotes(symbols);
      expect(tvFallbackCalled).toBe(true);
      expect(res.quotes).toHaveLength(80);
      expect(res.quotes.some((q) => q.symbol === 'SYM76')).toBe(true);
      expect(res.quotes.some((q) => q.symbol === 'SYM80')).toBe(true);
    } finally {
      globalThis.fetch = origFetch;
      Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: origStorage });
    }
  });
});
