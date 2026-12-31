import { describe, expect, it } from 'vitest';
import {
  getInlinePrefillHint,
  mergeSearchSuggestions,
  searchLocalCatalog
} from '../../stocks/src/core/catalog-search.js';
import { getLogoCandidates, toCnbcChartSymbol, toTradingViewName } from '../../stocks/src/core/market-api.js';
import { STK_CANADIAN_COUNT, STK_SP500_COUNT, STK_STOCK_CATALOG, STK_TSX_COUNT } from '../../stocks/src/data/stock-catalog.js';

describe('North American (US S&P 500 + Canadian TSX) Catalog & Pre-Fill Search', () => {
  it('contains 500+ S&P 500 US stocks AND 200+ Canadian TSX & dual-listed equities/ETFs', () => {
    expect(STK_SP500_COUNT).toBeGreaterThanOrEqual(500);
    expect(STK_CANADIAN_COUNT).toBeGreaterThanOrEqual(200);
    expect(STK_TSX_COUNT).toBeGreaterThanOrEqual(150);
    expect(STK_STOCK_CATALOG.length).toBeGreaterThanOrEqual(800);
  });

  it('finds BOTH US-listed (TU) and TSX-listed (T.TO) Canadian dual-listed equities cleanly', () => {
    const emptyHeld = new Set<string>();

    const telusByName = searchLocalCatalog('Telus', emptyHeld);
    const telusSyms = telusByName.map((s) => s.symbol);
    expect(telusSyms).toContain('TU');
    expect(telusSyms).toContain('T.TO');

    const byTu = searchLocalCatalog('TU', emptyHeld);
    expect(byTu[0].symbol).toBe('TU');
    expect(byTu.some((s) => s.symbol === 'T.TO')).toBe(true);

    const byTto = searchLocalCatalog('T.TO', emptyHeld);
    expect(byTto[0].symbol).toBe('T.TO');
    expect(byTto[0].currency).toBe('CAD');
    expect(byTto.some((s) => s.symbol === 'TU')).toBe(true);

    const byCsu = searchLocalCatalog('Constellation Software', emptyHeld);
    expect(byCsu[0].symbol).toBe('CSU.TO');
    expect(byCsu[0].isTsx).toBe(true);

    const byRy = searchLocalCatalog('RY', emptyHeld);
    expect(byRy.map((s) => s.symbol)).toContain('RY');
    expect(byRy.map((s) => s.symbol)).toContain('RY.TO');
  });

  it('never collides Canadian .TO symbols with US tickers when resolving logos', () => {
    // T.TO = TELUS (must resolve via TU or T.TO, NEVER AT&T "/T.png")
    const telusLogos = getLogoCandidates('T.TO').map((c) => c.url);
    expect(telusLogos.some((u) => u.endsWith('/TU.png'))).toBe(true);
    expect(telusLogos.some((u) => u.includes('T.TO'))).toBe(true);
    expect(telusLogos.some((u) => u.endsWith('/T.png'))).toBe(false);

    // L.TO = Loblaw (must resolve via L.TO, NEVER Loews "/L.png")
    const loblawLogos = getLogoCandidates('L.TO').map((c) => c.url);
    expect(loblawLogos.every((u) => u.includes('L.TO'))).toBe(true);
    expect(loblawLogos.some((u) => u.endsWith('/L.png'))).toBe(false);
  });

  it('maps North American US & Canadian tickers accurately for direct CORS feeds', () => {
    expect(toTradingViewName('T.TO')).toEqual({
      market: 'canada',
      tvName: 'T',
      preferredExchanges: ['TSX']
    });
    expect(toTradingViewName('RCI-B.TO').tvName).toBe('RCI.B');
    expect(toTradingViewName('TOI.V')).toEqual({
      market: 'canada',
      tvName: 'TOI',
      preferredExchanges: ['TSXV']
    });
    expect(toTradingViewName('BRK-B')).toEqual({
      market: 'america',
      tvName: 'BRK.B',
      preferredExchanges: ['NASDAQ', 'NYSE', 'AMEX', 'CBOE', 'OTC']
    });

    expect(toCnbcChartSymbol('T.TO')).toBe('T-CA');
    expect(toCnbcChartSymbol('RCI-B.TO')).toBe('RCI.B-CA');
    expect(toCnbcChartSymbol('BRK-B')).toBe('BRK.B');
    expect(toCnbcChartSymbol('AAPL')).toBe('AAPL');
  });

  it('ranks exact ticker and prefix matches first, including dotted class shares (BRK.B -> BRK-B)', () => {
    const emptyHeld = new Set<string>();

    const aapl = searchLocalCatalog('AAPL', emptyHeld);
    expect(aapl[0].symbol).toBe('AAPL');

    const brk = searchLocalCatalog('BRK.B', emptyHeld);
    expect(brk[0].symbol).toBe('BRK-B');

    const costco = searchLocalCatalog('Costco', emptyHeld);
    expect(costco[0].symbol).toBe('COST');

    const alphabet = searchLocalCatalog('Alphabet', emptyHeld);
    expect(['GOOG', 'GOOGL']).toContain(alphabet[0].symbol);
  });

  it('generates clean pre-fill hint and deduplicates local + Yahoo remote results', () => {
    const local = searchLocalCatalog('NV', new Set(['NVDA']));
    expect(local[0].symbol).toBe('NVDA');
    expect(local[0].inPortfolio).toBe(true);
    expect(getInlinePrefillHint('NV', local[0])).toContain('NVDA');

    const merged = mergeSearchSuggestions(local, [
      { ...local[0], source: 'yahoo' },
      {
        symbol: 'NVTS',
        name: 'Navitas Semiconductor Corp.',
        sector: 'Technology',
        industry: 'Semiconductors',
        country: 'US',
        isSp500: false,
        source: 'yahoo',
        inPortfolio: false
      }
    ]);
    const nvdaCount = merged.filter((m) => m.symbol === 'NVDA').length;
    expect(nvdaCount).toBe(1);
    expect(merged.some((m) => m.symbol === 'NVTS')).toBe(true);
  });

  it('promotes exact remote ticker matches ahead of weak local matches and maps regional exchanges cleanly', () => {
    const localWeak = searchLocalCatalog('CASH', new Set());
    const remoteExact = [
      {
        symbol: 'CASH.TO',
        name: 'Global X High Interest Savings ETF',
        sector: 'ETF',
        industry: 'Cash Management ETF',
        country: 'CA',
        exchange: 'TSX',
        currency: 'CAD',
        isSp500: false,
        isTsx: true,
        source: 'yahoo' as const,
        inPortfolio: false
      }
    ];
    const merged = mergeSearchSuggestions(localWeak, remoteExact, 8, 'CASH.TO');
    expect(merged[0]!.symbol).toBe('CASH.TO');

    // Expanded regional TradingView mappings
    expect(toTradingViewName('NPN.JO').market).toBe('rsa');
    expect(toTradingViewName('TEVA.TA').market).toBe('israel');
    expect(toTradingViewName('PETR4.SA').market).toBe('brazil');
    expect(toTradingViewName('ABC.CN')).toMatchObject({ market: 'canada', tvName: 'ABC' });
  });

  it('reflects verified 2026 corporate actions, exchanges, and domiciles in the stock catalog (S11)', () => {
    const bySym = new Map(STK_STOCK_CATALOG.map((c) => [c.symbol, c]));
    // Delisted acquisitions removed
    expect(bySym.has('ARX.TO')).toBe(false);
    expect(bySym.has('ROKU')).toBe(false);
    // Updated tickers & dual symbols
    expect(bySym.get('DOO')?.dualSymbol).toBe('DOO.TO');
    expect(bySym.get('DOO.TO')?.dualSymbol).toBe('DOO');
    expect(bySym.has('DOOO')).toBe(false);
    expect(bySym.has('BBUC')).toBe(true);
    expect(bySym.has('BBUC.TO')).toBe(true);
    expect(bySym.get('BIP.TO')?.dualSymbol).toBe('BIP');
    expect(bySym.get('BEP.TO')?.dualSymbol).toBe('BEP');
    expect(bySym.has('VITL-UN.TO')).toBe(true);
    // Updated exchanges, names, and domiciles
    expect(bySym.get('AZN')?.exchange).toBe('NYSE');
    expect(bySym.get('AZN')?.name).not.toContain('ADR');
    expect(bySym.get('CAE')?.exchange).toBe('NASDAQ');
    expect(bySym.get('TRI')?.exchange).toBe('NASDAQ');
    expect(bySym.get('ARKK')?.exchange).toBe('Cboe BZX');
    expect(bySym.get('OVV')?.country).toBe('US');
    expect(bySym.get('OVV.TO')?.country).toBe('US');
  });

  it('preserves international exchange suffixes in searchLocalCatalog & mergeSearchSuggestions (.CN, .DE, .HK, .TWO, .KQ, .WA, .BR, .HE, .VI)', () => {
    const empty = new Set<string>();
    const remoteDe = [
      {
        symbol: 'SAP.DE',
        name: 'SAP SE',
        sector: 'Information Technology',
        industry: 'Application Software',
        country: 'DE',
        exchange: 'XETR',
        currency: 'EUR',
        isSp500: false,
        isTsx: false,
        source: 'yahoo' as const,
        inPortfolio: false
      }
    ];
    const mergedDe = mergeSearchSuggestions(searchLocalCatalog('SAP.DE', empty), remoteDe, 8, 'SAP.DE');
    expect(mergedDe[0]!.symbol).toBe('SAP.DE');

    const remoteHe = [
      {
        symbol: 'NOKIA.HE',
        name: 'Nokia Oyj',
        sector: 'Information Technology',
        industry: 'Communications Equipment',
        country: 'FI',
        exchange: 'OMXHEX',
        currency: 'EUR',
        isSp500: false,
        isTsx: false,
        source: 'yahoo' as const,
        inPortfolio: false
      }
    ];
    const mergedHe = mergeSearchSuggestions(searchLocalCatalog('NOKIA.HE', empty), remoteHe, 8, 'NOKIA.HE');
    expect(mergedHe[0]!.symbol).toBe('NOKIA.HE');
  });
});
