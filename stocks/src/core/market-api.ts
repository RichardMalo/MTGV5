/**
 * True Stock Tracker — Resilient Dual-Tier Market Data Transport
 *
 * Tier 1 (Local Vite dev/preview or custom Cloudflare Worker proxy):
 *   Yahoo Finance via `/api/market/*` (v7 quotes, v8 charts, v10 quoteSummary, v1 search).
 *
 * Tier 2 (Static GitHub Pages / zero-backend direct browser CORS — zero API keys required!):
 *   • TradingView Scanner (`america/scan`, `canada/scan`, & international regional scanners) via CORS simple POST (`text/plain`)
 *     for real-time US, Canadian TSX/TSXV, and global quotes, P/E, fundamentals, Wall Street analyst
 *     ratings & price targets, and live ticker search.
 *   • CNBC Harmony Charts (`ts-api.cnbc.com/harmony/app/charts/*`) with `ACAO: *` for full
 *     US & Canadian OHLCV + Volume historical charts (`1D` through `MAX`).
 *   • TradingView Forex & ExchangeRate API (`open.er-api.com`) with `ACAO: *` for live multi-currency FX rates.
 */

import type {
  AnalystConsensus,
  ChartPoint,
  ChartRange,
  SearchSuggestion,
  StockChartSeries,
  StockDetail,
  StockQuote
} from './types.js';
import { STK_CATALOG_BY_SYMBOL } from '../data/stock-catalog.js';
import { STK_DEFAULT_AAA_BOND_YIELD, clampAaaBondYield } from './graham-valuation.js';
import { inferCountryFromSymbol, inferCurrency, normalizeGicsSector } from './portfolio.js';
import { isSubUnitCurrency, majorCurrencyCode, subUnitDivisor } from './format.js';

const STK_QUOTE_CACHE_KEY = 'truestock:quoteCache:v2';
const STK_LEGACY_QUOTE_CACHE_KEY = 'truestock:quoteCache:v1';
const STK_FX_CACHE_KEY = 'truestock:fxUsdCad:v1';
const STK_MULTI_FX_CACHE_KEY = 'truestock:fxRates:v1';
const STK_AAA_YIELD_CACHE_KEY = 'truestock:aaaYield:v1';
const STK_API_BASE_KEY = 'truestock:apiBase';

export const STK_DEFAULT_USD_CAD_RATE = 1.4;
export const STK_FX_SYMBOL_USDCAD = 'USDCAD=X';

export interface AaaBondYieldResult {
  yield: number;
  date: string | null;
  source: string;
  fetchedAt: number;
}

interface CacheEntry<T> {
  data: T;
  expiresAt: number;
}

const stkChartCache = new Map<string, CacheEntry<StockChartSeries>>();
const stkDetailCache = new Map<string, CacheEntry<StockDetail>>();
let stkLiveFxToUsd: Record<string, number> = {};
let stkLiveFxFetchedAt = 0;

function hydrateCachedMultiFxRates(): void {
  if (Object.keys(stkLiveFxToUsd).length > 5) return;
  try {
    const raw = localStorage.getItem(STK_MULTI_FX_CACHE_KEY);
    if (!raw) return;
    const parsed = JSON.parse(raw) as { rates?: Record<string, number>; fetchedAt?: number };
    if (
      parsed &&
      parsed.rates &&
      typeof parsed.rates === 'object' &&
      typeof parsed.fetchedAt === 'number' &&
      Date.now() - parsed.fetchedAt < 24 * 60 * 60_000
    ) {
      stkLiveFxToUsd = parsed.rates;
      stkLiveFxFetchedAt = parsed.fetchedAt;
    }
  } catch {
    // ignore storage errors
  }
}

export function clearMarketCaches(): void {
  stkChartCache.clear();
  stkDetailCache.clear();
}

export function getCachedFxRatesToUsd(): Readonly<Record<string, number>> {
  hydrateCachedMultiFxRates();
  return stkLiveFxToUsd;
}

/** Fetches live multi-currency rates (1 unit of currency -> USD) from open.er-api.com with 1-hour cache. */
export async function fetchMultiCurrencyFxRates(): Promise<Readonly<Record<string, number>>> {
  hydrateCachedMultiFxRates();
  const now = Date.now();
  if (stkLiveFxFetchedAt > 0 && now - stkLiveFxFetchedAt < 60 * 60_000 && Object.keys(stkLiveFxToUsd).length > 5) {
    return stkLiveFxToUsd;
  }
  try {
    const r = await fetchWithTimeout('https://open.er-api.com/v6/latest/USD', undefined, 6000);
    if (r.ok) {
      const j = (await r.json()) as { rates?: Record<string, number> };
      if (j.rates && typeof j.rates === 'object') {
        const next: Record<string, number> = { USD: 1 };
        for (const [code, perUsd] of Object.entries(j.rates)) {
          if (typeof perUsd === 'number' && Number.isFinite(perUsd) && perUsd > 0) {
            next[code.toUpperCase()] = 1 / perUsd;
          }
        }
        stkLiveFxToUsd = next;
        stkLiveFxFetchedAt = now;
        try {
          localStorage.setItem(STK_MULTI_FX_CACHE_KEY, JSON.stringify({ rates: next, fetchedAt: now }));
        } catch {
          // ignore quota errors
        }
      }
    }
  } catch {
    // Keep existing or fallback table silently
  }
  return stkLiveFxToUsd;
}

/**
 * Safari 14–16.3 / iOS 14–16.3 compatible timeout wrapper around fetch().
 * Falls back cleanly to AbortController + setTimeout whenever AbortSignal.timeout is unavailable.
 */
async function fetchWithTimeout(input: string, init: RequestInit | undefined, timeoutMs: number): Promise<Response> {
  if (typeof AbortSignal !== 'undefined' && typeof AbortSignal.timeout === 'function') {
    return fetch(input, { ...init, signal: AbortSignal.timeout(timeoutMs) });
  }
  const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
  const timer = controller ? setTimeout(() => controller.abort(), timeoutMs) : null;
  try {
    return await fetch(input, controller ? { ...init, signal: controller.signal } : init);
  } finally {
    if (timer !== null) clearTimeout(timer);
  }
}

/**
 * Normalize sub-unit analyst price targets:
 * TradingView returns LSE/JSE/TASE price targets already in major units (GBP/ZAR/ILS), whereas
 * Yahoo quoteSummary can return them in minor units (GBp/ZAc/ILA). Scale by 0.01 only when the
 * target is unmistakably in minor units (~100× major price).
 */
export function normalizeSubUnitPriceTarget(
  rawTarget: number | null,
  isSubUnit: boolean,
  majorPrice: number
): number | null {
  if (rawTarget === null || !Number.isFinite(rawTarget) || rawTarget <= 0) return null;
  if (!isSubUnit || majorPrice <= 0) return rawTarget;
  return rawTarget / majorPrice > 25 ? rawTarget * 0.01 : rawTarget;
}

/**
 * LSE / JSE / TASE quotes trade in minor units (GBp/GBX pence, ZAc/ZAC cents, ILA/ILa agorot),
 * whereas Yahoo Finance fundamentals (EPS, dividendRate) are almost always already in major units
 * (GBP/USD/EUR/ZAR/ILS). Only scale a fundamental by 0.01 when financialCurrency is explicitly minor-unit
 * or when rawVal is ~100× larger than the implied major-unit value (price / trailingPE).
 */
function normalizeSubUnitEps(
  rawVal: number | null,
  isSubUnit: boolean,
  financialCurrency: string | null,
  impliedMajorEps: number | null,
  divisor = 100
): number | null {
  if (rawVal === null) return null;
  if (!isSubUnit) return rawVal;
  const finDiv = subUnitDivisor(financialCurrency);
  if (finDiv > 1) return rawVal / finDiv;
  if (impliedMajorEps !== null && impliedMajorEps > 0 && rawVal > 0) {
    const ratio = rawVal / impliedMajorEps;
    if (ratio > divisor * 0.4 && ratio < divisor * 2.5) return rawVal / divisor;
  }
  return rawVal;
}

function normalizeSubUnitDivRate(
  rawRate: number | null,
  isSubUnit: boolean,
  majorPrice: number,
  trailingYieldDec: number | null,
  divisor = 100
): number | null {
  if (rawRate === null || rawRate <= 0) return rawRate;
  if (!isSubUnit) return rawRate;
  if (trailingYieldDec !== null && trailingYieldDec > 0 && majorPrice > 0) {
    const impliedRate = trailingYieldDec * majorPrice;
    if (impliedRate > 0) {
      const ratio = rawRate / impliedRate;
      if (ratio > divisor * 0.4 && ratio < divisor * 2.5) return rawRate / divisor;
      return rawRate;
    }
  }
  // Without trailing yield reference, only scale if rawRate implies an absurd > 50% annual dividend yield
  if (majorPrice > 0 && rawRate / majorPrice > 0.5) {
    return rawRate / divisor;
  }
  return rawRate;
}

function scaleNullable(v: number | null, factor: number): number | null {
  return v !== null && Number.isFinite(v) ? v * factor : null;
}

export function getApiBase(): string {
  try {
    const override = localStorage.getItem(STK_API_BASE_KEY);
    if (override && override.trim()) {
      return override.trim().replace(/\/+$/, '');
    }
  } catch {
    // ignore storage errors
  }
  const envBase = (import.meta as unknown as { env?: Record<string, string> }).env?.VITE_MARKET_API_BASE;
  return envBase ? envBase.trim().replace(/\/+$/, '') : '';
}

export function setApiBaseOverride(url: string): void {
  try {
    const clean = url.trim().replace(/\/+$/, '');
    if (clean) {
      localStorage.setItem(STK_API_BASE_KEY, clean);
    } else {
      localStorage.removeItem(STK_API_BASE_KEY);
    }
  } catch {
    // ignore
  }
}

/**
 * Only hit `/api/market/*` when an explicit proxy URL is configured or when running
 * on local Vite dev/preview (`localhost` / `127.0.0.1`). Static hosts like GitHub Pages
 * go directly to native browser CORS feeds with zero 404 requests.
 */
export function shouldTryProxyEndpoint(): boolean {
  if (getApiBase()) return true;
  if (typeof window === 'undefined') return false;
  const host = window.location.hostname;
  return host === 'localhost' || host === '127.0.0.1' || host === '[::1]';
}

export function loadCachedUsdCadRate(): number {
  try {
    const raw = localStorage.getItem(STK_FX_CACHE_KEY);
    if (!raw) return STK_DEFAULT_USD_CAD_RATE;
    const val = Number(raw);
    return Number.isFinite(val) && val > 0.8 && val < 2.2 ? val : STK_DEFAULT_USD_CAD_RATE;
  } catch {
    return STK_DEFAULT_USD_CAD_RATE;
  }
}

export function saveCachedUsdCadRate(rate: number): void {
  if (!Number.isFinite(rate) || rate <= 0.8 || rate >= 2.2) return;
  try {
    localStorage.setItem(STK_FX_CACHE_KEY, rate.toFixed(5));
  } catch {
    // ignore
  }
}

export function loadCachedAaaBondYield(): AaaBondYieldResult {
  try {
    const raw = localStorage.getItem(STK_AAA_YIELD_CACHE_KEY);
    if (!raw) {
      return {
        yield: STK_DEFAULT_AAA_BOND_YIELD,
        date: null,
        source: 'default',
        fetchedAt: 0
      };
    }
    const parsed = JSON.parse(raw) as Partial<AaaBondYieldResult>;
    const val = typeof parsed.yield === 'number' ? parsed.yield : NaN;
    if (!Number.isFinite(val) || val < 0.5 || val > 25) {
      return {
        yield: STK_DEFAULT_AAA_BOND_YIELD,
        date: null,
        source: 'default',
        fetchedAt: 0
      };
    }
    return {
      yield: clampAaaBondYield(val),
      date: typeof parsed.date === 'string' ? parsed.date : null,
      source: typeof parsed.source === 'string' ? parsed.source : 'cached',
      fetchedAt: typeof parsed.fetchedAt === 'number' ? parsed.fetchedAt : 0
    };
  } catch {
    return {
      yield: STK_DEFAULT_AAA_BOND_YIELD,
      date: null,
      source: 'default',
      fetchedAt: 0
    };
  }
}

export function saveCachedAaaBondYield(entry: AaaBondYieldResult): void {
  if (!Number.isFinite(entry.yield) || entry.yield < 0.5 || entry.yield > 25) return;
  try {
    localStorage.setItem(STK_AAA_YIELD_CACHE_KEY, JSON.stringify(entry));
  } catch {
    // ignore
  }
}

/**
 * Fetches the current Moody's Seasoned Aaa Corporate Bond Yield (Y in Graham's formula).
 * Tier 1 (Local Vite / Proxy): Official FRED DAAA daily series via `/api/market/bond-yield`.
 * Tier 2 (Static CORS): TradingView US 20Y Treasury (`TVC:US20Y`) + 0.65% historical Aaa spread.
 */
export async function fetchAaaBondYield(): Promise<AaaBondYieldResult> {
  const now = Date.now();

  if (shouldTryProxyEndpoint()) {
    try {
      const base = getApiBase();
      const res = await fetchWithTimeout(
        `${base}/api/market/bond-yield`,
        { headers: { Accept: 'application/json' } },
        7000
      );
      const contentType = res.headers.get('content-type') || '';
      if (res.ok && contentType.includes('application/json')) {
        const data = (await res.json()) as { yield?: unknown; date?: unknown; source?: unknown };
        const val = numOrNull(data.yield);
        const src = typeof data.source === 'string' ? data.source : 'fred-daaa';
        // Never treat a local offline proxy fallback as fresh live data — let Tier 2 or valid cache answer instead
        if (src !== 'fallback' && val !== null && val >= 0.5 && val <= 25) {
          const out: AaaBondYieldResult = {
            yield: clampAaaBondYield(val),
            date: typeof data.date === 'string' ? data.date : null,
            source: src,
            fetchedAt: now
          };
          saveCachedAaaBondYield(out);
          return out;
        }
      }
    } catch {
      // Fall through to direct browser CORS bond yield estimate
    }
  }

  try {
    const res = await fetchWithTimeout(
      'https://scanner.tradingview.com/bonds/scan',
      {
        method: 'POST',
        headers: { 'Content-Type': 'text/plain;charset=UTF-8' },
        body: JSON.stringify({
          symbols: { tickers: ['TVC:US20Y'] },
          columns: ['close']
        })
      },
      6000
    );
    if (res.ok) {
      const j = (await res.json()) as { data?: Array<{ d?: unknown[] }> };
      const us20y = numOrNull(j.data?.[0]?.d?.[0]);
      if (us20y !== null && us20y >= 0.5 && us20y <= 20) {
        // Historical Moody's Seasoned Aaa Corporate spread over 20Y Treasury (~65 bps)
        const estAaa = clampAaaBondYield(us20y + 0.65);
        const out: AaaBondYieldResult = {
          yield: estAaa,
          date: new Date(now).toISOString().slice(0, 10),
          source: 'tv-us20y-spread',
          fetchedAt: now
        };
        saveCachedAaaBondYield(out);
        return out;
      }
    }
  } catch {
    // Fall through to cached or default yield
  }

  return loadCachedAaaBondYield();
}

const STK_MAX_QUOTE_CACHE_AGE_MS = 7 * 24 * 60 * 60_000;
const STK_MAX_CACHED_QUOTES = 200;

export function loadCachedQuotes(): Map<string, StockQuote> {
  const map = new Map<string, StockQuote>();
  try {
    const raw = localStorage.getItem(STK_QUOTE_CACHE_KEY);
    if (!raw) return map;
    const parsed = JSON.parse(raw) as Record<string, StockQuote>;
    const cutoff = Date.now() - STK_MAX_QUOTE_CACHE_AGE_MS;
    for (const [sym, q] of Object.entries(parsed)) {
      if (
        q &&
        typeof q.price === 'number' &&
        Number.isFinite(q.price) &&
        q.price > 0 &&
        (!q.fetchedAt || q.fetchedAt >= cutoff)
      ) {
        map.set(sym.toUpperCase(), q);
      }
    }
  } catch {
    // ignore malformed cache
  }
  return map;
}

export function saveCachedQuotes(quotes: Map<string, StockQuote>): void {
  try {
    const entries = Array.from(quotes.entries())
      .sort((a, b) => (b[1].fetchedAt || 0) - (a[1].fetchedAt || 0))
      .slice(0, STK_MAX_CACHED_QUOTES);
    const obj: Record<string, StockQuote> = {};
    for (const [sym, q] of entries) {
      obj[sym] = q;
    }
    localStorage.setItem(STK_QUOTE_CACHE_KEY, JSON.stringify(obj));
    localStorage.removeItem(STK_LEGACY_QUOTE_CACHE_KEY);
  } catch {
    // ignore quota errors
  }
}

function numOrNull(v: unknown): number | null {
  if (typeof v === 'number' && Number.isFinite(v)) return v;
  if (typeof v === 'string' && v.trim() !== '') {
    const n = Number(v.replace(/,/g, ''));
    if (Number.isFinite(n)) return n;
  }
  if (v && typeof v === 'object' && 'raw' in v) {
    const raw = (v as { raw?: unknown }).raw;
    if (typeof raw === 'number' && Number.isFinite(raw)) return raw;
  }
  return null;
}

/* =========================================================================
   Direct Browser Native-CORS Engine (TradingView + CNBC Charts + Frankfurter)
   ========================================================================= */

const STK_TV_QUOTE_COLUMNS = [
  'name', // 0
  'description', // 1
  'exchange', // 2
  'type', // 3
  'close', // 4
  'change', // 5 (%)
  'change_abs', // 6 ($)
  'open', // 7
  'high', // 8
  'low', // 9
  'volume', // 10
  'average_volume_30d_calc', // 11
  'market_cap_basic', // 12
  'price_earnings_ttm', // 13
  'earnings_per_share_basic_ttm', // 14
  'price_book_fq', // 15
  'price_revenue_ttm', // 16
  'dividends_yield_current', // 17 (%)
  'price_52_week_high', // 18
  'price_52_week_low', // 19
  'beta_1_year', // 20
  'net_margin_ttm', // 21 (%)
  'operating_margin_ttm', // 22 (%)
  'return_on_equity_fq', // 23 (%)
  'total_revenue_yoy_growth_ttm', // 24 (%)
  'total_revenue_ttm', // 25
  'enterprise_value_fq', // 26
  'price_earnings_growth_ttm', // 27
  'recommendation_buy', // 28
  'recommendation_over', // 29
  'recommendation_hold', // 30
  'recommendation_under', // 31
  'recommendation_sell', // 32
  'price_target_average', // 33
  'price_target_high', // 34
  'price_target_low', // 35
  'sector', // 36
  'industry', // 37
  'currency', // 38
  'earnings_per_share_diluted_ttm', // 39
  'earnings_per_share_forecast_next_fy', // 40 (NOTE: current unreported fiscal year 0y, NOT +1y!)
  'earnings_per_share_diluted_5y_growth_fy' // 41 (5-year cumulative diluted EPS growth %)
] as const;

export function toTradingViewName(symbol: string): { market: string; tvName: string; preferredExchanges: string[] } {
  const sym = symbol.trim().toUpperCase();
  // Strict per-exchange matching on Canada so TSX (.TO), TSXV (.V), NEO/Cboe (.NE), and CSE (.CN) never cross-match different issuers
  if (sym.endsWith('.TO')) {
    return {
      market: 'canada',
      tvName: sym.slice(0, -3).replace(/-/g, '.'),
      preferredExchanges: ['TSX']
    };
  }
  if (sym.endsWith('.V')) {
    return {
      market: 'canada',
      tvName: sym.slice(0, -2).replace(/-/g, '.'),
      preferredExchanges: ['TSXV']
    };
  }
  if (sym.endsWith('.NE')) {
    return {
      market: 'canada',
      tvName: sym.slice(0, -3).replace(/-/g, '.'),
      preferredExchanges: ['NEO', 'CBOE']
    };
  }
  if (sym.endsWith('.CN')) {
    return {
      market: 'canada',
      tvName: sym.slice(0, -3).replace(/-/g, '.'),
      preferredExchanges: ['CSE']
    };
  }
  if (sym.endsWith('.L')) {
    return { market: 'uk', tvName: sym.slice(0, -2).replace(/-/g, '.'), preferredExchanges: ['LSE', 'LSIN'] };
  }
  if (sym.endsWith('.DE')) {
    return { market: 'germany', tvName: sym.slice(0, -3), preferredExchanges: ['XETR', 'FWB', 'GETTEX'] };
  }
  if (sym.endsWith('.PA')) {
    return { market: 'france', tvName: sym.slice(0, -3), preferredExchanges: ['EURONEXT'] };
  }
  if (sym.endsWith('.AS')) {
    return { market: 'netherlands', tvName: sym.slice(0, -3), preferredExchanges: ['EURONEXT'] };
  }
  if (sym.endsWith('.SW')) {
    return { market: 'switzerland', tvName: sym.slice(0, -3), preferredExchanges: ['SIX'] };
  }
  if (sym.endsWith('.T')) {
    return { market: 'japan', tvName: sym.slice(0, -2), preferredExchanges: ['TSE'] };
  }
  if (sym.endsWith('.HK')) {
    return { market: 'hongkong', tvName: sym.slice(0, -3).replace(/^0+/, '') || sym.slice(0, -3), preferredExchanges: ['HKEX'] };
  }
  if (sym.endsWith('.AX')) {
    return { market: 'australia', tvName: sym.slice(0, -3), preferredExchanges: ['ASX'] };
  }
  if (sym.endsWith('.NZ')) {
    return { market: 'newzealand', tvName: sym.slice(0, -3), preferredExchanges: ['NZX'] };
  }
  if (sym.endsWith('.CO')) {
    return { market: 'denmark', tvName: sym.slice(0, -3).replace(/-/g, '_'), preferredExchanges: ['OMXCOP'] };
  }
  if (sym.endsWith('.ST')) {
    return { market: 'sweden', tvName: sym.slice(0, -3).replace(/-/g, '_'), preferredExchanges: ['OMXSTO'] };
  }
  if (sym.endsWith('.OL')) {
    return { market: 'norway', tvName: sym.slice(0, -3), preferredExchanges: ['OSL'] };
  }
  if (sym.endsWith('.MI')) {
    return { market: 'italy', tvName: sym.slice(0, -3), preferredExchanges: ['MIL'] };
  }
  if (sym.endsWith('.MC')) {
    return { market: 'spain', tvName: sym.slice(0, -3), preferredExchanges: ['BME'] };
  }
  if (sym.endsWith('.NS')) {
    return { market: 'india', tvName: sym.slice(0, -3), preferredExchanges: ['NSE', 'BSE'] };
  }
  if (sym.endsWith('.BO')) {
    return { market: 'india', tvName: sym.slice(0, -3), preferredExchanges: ['BSE', 'NSE'] };
  }
  if (sym.endsWith('.TW') || sym.endsWith('.TWO')) {
    return { market: 'taiwan', tvName: sym.replace(/\.TWO?$/, ''), preferredExchanges: ['TWSE', 'TPEX'] };
  }
  if (sym.endsWith('.SA')) {
    return { market: 'brazil', tvName: sym.slice(0, -3), preferredExchanges: ['BMFBOVESPA'] };
  }
  if (sym.endsWith('.JO')) {
    return { market: 'rsa', tvName: sym.slice(0, -3), preferredExchanges: ['JSE'] };
  }
  if (sym.endsWith('.TA')) {
    return { market: 'israel', tvName: sym.slice(0, -3), preferredExchanges: ['TASE'] };
  }
  if (sym.endsWith('.KS') || sym.endsWith('.KQ')) {
    return { market: 'korea', tvName: sym.slice(0, -3), preferredExchanges: ['KRX'] };
  }
  if (sym.endsWith('.SI')) {
    return { market: 'singapore', tvName: sym.slice(0, -3), preferredExchanges: ['SGX'] };
  }
  if (sym.endsWith('.MX')) {
    return { market: 'mexico', tvName: sym.slice(0, -3), preferredExchanges: ['BMV', 'BIVA'] };
  }
  if (sym.endsWith('.SS')) {
    return { market: 'china', tvName: sym.slice(0, -3), preferredExchanges: ['SSE'] };
  }
  if (sym.endsWith('.SZ')) {
    return { market: 'china', tvName: sym.slice(0, -3), preferredExchanges: ['SZSE'] };
  }
  if (sym.endsWith('.WA')) {
    return { market: 'poland', tvName: sym.slice(0, -3), preferredExchanges: ['GPW'] };
  }
  if (sym.endsWith('.BR')) {
    return { market: 'belgium', tvName: sym.slice(0, -3), preferredExchanges: ['EURONEXT'] };
  }
  if (sym.endsWith('.HE')) {
    return { market: 'finland', tvName: sym.slice(0, -3).replace(/-/g, '_'), preferredExchanges: ['OMXHEX'] };
  }
  if (sym.endsWith('.VI')) {
    return { market: 'austria', tvName: sym.slice(0, -3), preferredExchanges: ['VIE'] };
  }
  return {
    market: 'america',
    tvName: sym.replace(/-/g, '.'),
    preferredExchanges: ['NASDAQ', 'NYSE', 'AMEX', 'CBOE', 'OTC']
  };
}

export function sanitizeCurrencyCode(raw: string | null | undefined, fallback = 'USD'): string {
  const trimmed = (raw || '').trim();
  if (isSubUnitCurrency(trimmed)) return majorCurrencyCode(trimmed);
  if (/^[A-Za-z]{3}$/.test(trimmed)) return trimmed.toUpperCase();
  const fbTrimmed = (fallback || '').trim();
  if (isSubUnitCurrency(fbTrimmed)) return majorCurrencyCode(fbTrimmed);
  if (/^[A-Za-z]{3}$/.test(fbTrimmed)) return fbTrimmed.toUpperCase();
  return 'USD';
}

export function toCnbcChartSymbol(symbol: string): string {
  const sym = symbol.trim().toUpperCase();
  // Preserve international exchange suffixes including CNBC mappings for Warsaw, Brussels, Helsinki, Vienna
  const suffixMap: ReadonlyArray<[string, string]> = [
    ['.TO', '-CA'],
    ['.V', '-CA'],
    ['.NE', '-CA'],
    ['.CN', '-CA'],
    ['.L', '-GB'],
    ['.DE', '-DE'],
    ['.PA', '-FR'],
    ['.AS', '-NL'],
    ['.BR', '-BE'],
    ['.SW', '-CH'],
    ['.MI', '-IT'],
    ['.MC', '-ES'],
    ['.ST', '-SE'],
    ['.CO', '-DK'],
    ['.OL', '-NO'],
    ['.HE', '-FI'],
    ['.VI', '-AT'],
    ['.WA', '-PL'],
    ['.T', '.T-JP'],
    ['.HK', '-HK'],
    ['.AX', '-AU'],
    ['.NZ', '-NZ'],
    ['.SI', '-SG'],
    ['.KS', '-KR'],
    ['.KQ', '-KR'],
    ['.TWO', '-TW'],
    ['.TW', '-TW'],
    ['.NS', '-IN'],
    ['.BO', '-IN'],
    ['.SA', '-BR'],
    ['.MX', '-MX'],
    ['.JO', '-ZA'],
    ['.TA', '-IL']
  ];
  for (const [yahooSuffix, cnbcSuffix] of suffixMap) {
    if (sym.endsWith(yahooSuffix)) {
      let base = sym.slice(0, -yahooSuffix.length).replace(/-/g, '.');
      if (yahooSuffix === '.HK') {
        base = base.replace(/^0+/, '') || base;
      }
      return `${base}${cnbcSuffix}`;
    }
  }
  return sym.replace(/-/g, '.');
}

interface TvScanRow {
  s: string;
  d: unknown[];
}

async function queryTradingViewScanner(
  market: string,
  payload: Record<string, unknown>
): Promise<TvScanRow[]> {
  // CRITICAL: Use `text/plain;charset=UTF-8` so browsers treat this as a CORS Simple Request
  // (no OPTIONS preflight), which TradingView serves with `Access-Control-Allow-Origin: <origin>`.
  const res = await fetchWithTimeout(
    `https://scanner.tradingview.com/${market}/scan`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'text/plain;charset=UTF-8' },
      body: JSON.stringify(payload)
    },
    10000
  );
  if (!res.ok) {
    throw new Error(`TradingView ${market} feed returned HTTP ${res.status}`);
  }
  const data = (await res.json()) as { data?: TvScanRow[] };
  return data.data ?? [];
}

function buildTvAnalystConsensus(d: unknown[]): AnalystConsensus | null {
  const strongBuy = numOrNull(d[28]) ?? 0;
  const buy = numOrNull(d[29]) ?? 0;
  const hold = numOrNull(d[30]) ?? 0;
  const sell = numOrNull(d[31]) ?? 0;
  const strongSell = numOrNull(d[32]) ?? 0;
  const total = strongBuy + buy + hold + sell + strongSell;

  const targetMeanPrice = numOrNull(d[33]);
  const targetHighPrice = numOrNull(d[34]);
  const targetLowPrice = numOrNull(d[35]);

  if (total === 0 && targetMeanPrice === null) return null;

  const weighted = strongBuy * 1.0 + buy * 0.78 + hold * 0.5 + sell * 0.22 + strongSell * 0.0;
  const score = total > 0 ? weighted / total : 0.5;
  let overallLabel = 'Hold';
  if (score >= 0.8) overallLabel = 'Strong Buy';
  else if (score >= 0.62) overallLabel = 'Buy';
  else if (score >= 0.38) overallLabel = 'Hold';
  else if (score >= 0.2) overallLabel = 'Underperform';
  else overallLabel = 'Sell';

  return {
    strongBuy,
    buy,
    hold,
    sell,
    strongSell,
    total,
    overallLabel,
    score,
    targetMeanPrice,
    targetHighPrice,
    targetLowPrice
  };
}

function parseTvRowToQuoteAndDetail(
  requestedSymbol: string,
  row: TvScanRow,
  now: number
): { quote: StockQuote; detail: StockDetail } | null {
  const d = row.d;
  const rawPrice = numOrNull(d[4]);
  if (rawPrice === null || rawPrice <= 0) return null;

  const sym = requestedSymbol.toUpperCase();
  const cat = STK_CATALOG_BY_SYMBOL.get(sym);
  const exchange = String(d[2] || cat?.exchange || (sym.endsWith('.TO') || sym.endsWith('.NE') ? 'TSX' : 'US'));
  const rawCurrency = String(d[38] || cat?.currency || inferCurrency(sym));
  const subDiv = subUnitDivisor(rawCurrency);
  const isSubUnit = subDiv > 1;
  const scale = 1 / subDiv;
  const currency = sanitizeCurrencyCode(rawCurrency, cat?.currency || inferCurrency(sym));
  const price = rawPrice * scale;
  const name = String(cat?.name || d[1] || sym);
  const changePct = numOrNull(d[5]) ?? 0;
  const rawChangeAbs = numOrNull(d[6]) ?? 0;
  const changeAbs = rawChangeAbs * scale;
  const prevClose = price - changeAbs > 0 ? price - changeAbs : null;
  const rawTrailingPE = numOrNull(d[13]);
  const trailingPE = rawTrailingPE !== null && rawTrailingPE > 0 ? rawTrailingPE : null;
  const divYield = numOrNull(d[17]);
  const impliedMajorEps = trailingPE !== null && price > 0 ? price / trailingPE : null;
  const epsTTM = normalizeSubUnitEps(numOrNull(d[39]) ?? numOrNull(d[14]), isSubUnit, null, impliedMajorEps, subDiv);
  // TradingView's `earnings_per_share_forecast_next_fy` is the current unreported fiscal year (0y,
  // matching Yahoo's `epsCurrentYear`), NOT next-FY (+1y). Never label it `epsForward` or derive
  // partial-year `forwardPE` from it (which shrinks annual growth to 1–2 quarters near fiscal year-end).
  const epsCurrentYear = normalizeSubUnitEps(numOrNull(d[40]), isSubUnit, null, impliedMajorEps);
  // Convert TradingView's 5-year cumulative diluted EPS growth (%) into exact annualized 5Y EPS CAGR (%).
  const raw5yCumPct = numOrNull(d[41]);
  const epsGrowth5yHistorical =
    raw5yCumPct !== null
      ? raw5yCumPct > -99
        ? (Math.pow(1 + raw5yCumPct / 100, 1 / 5) - 1) * 100
        : -100
      : null;

  const rawAnalyst = buildTvAnalystConsensus(d);
  const analyst =
    rawAnalyst && isSubUnit
      ? {
          ...rawAnalyst,
          targetMeanPrice: normalizeSubUnitPriceTarget(rawAnalyst.targetMeanPrice, isSubUnit, price),
          targetHighPrice: normalizeSubUnitPriceTarget(rawAnalyst.targetHighPrice, isSubUnit, price),
          targetLowPrice: normalizeSubUnitPriceTarget(rawAnalyst.targetLowPrice, isSubUnit, price)
        }
      : rawAnalyst;

  const quote: StockQuote = {
    symbol: sym,
    name,
    exchange,
    currency,
    price,
    previousClose: prevClose,
    open: scaleNullable(numOrNull(d[7]), scale),
    dayChange: changeAbs,
    dayChangePercent: changePct,
    dayHigh: scaleNullable(numOrNull(d[8]), scale),
    dayLow: scaleNullable(numOrNull(d[9]), scale),
    fiftyTwoWeekHigh: scaleNullable(numOrNull(d[18]), scale),
    fiftyTwoWeekLow: scaleNullable(numOrNull(d[19]), scale),
    volume: numOrNull(d[10]),
    averageVolume: numOrNull(d[11]),
    marketCap: numOrNull(d[12]),
    trailingPE,
    forwardPE: null,
    epsTTM,
    epsForward: null,
    epsCurrentYear,
    epsGrowth5yHistorical,
    revenueGrowth: numOrNull(d[24]),
    pegRatio: numOrNull(d[27]),
    dividendYield: divYield !== null && divYield > 0 ? divYield : null,
    priceToBook: numOrNull(d[15]),
    bid: null,
    bidSize: null,
    ask: null,
    askSize: null,
    marketTime: null,
    fetchedAt: now
  };

  const detail: StockDetail = {
    symbol: sym,
    longName: String(d[1] || cat?.name || sym),
    exchange,
    currency,
    sector: cat?.sector || String(d[36] || 'Other'),
    industry: cat?.industry || String(d[37] || 'General'),
    website: null,
    summary: null,
    trailingPE: quote.trailingPE,
    forwardPE: quote.forwardPE,
    pegRatio: numOrNull(d[27]),
    epsTTM: quote.epsTTM,
    epsForward: quote.epsForward,
    epsGrowth5yHistorical,
    priceToBook: quote.priceToBook,
    priceToSales: numOrNull(d[16]),
    marketCap: quote.marketCap,
    enterpriseValue: numOrNull(d[26]),
    dividendYield: quote.dividendYield,
    dividendRate: null,
    beta: numOrNull(d[20]),
    profitMargins: numOrNull(d[21]),
    operatingMargins: numOrNull(d[22]),
    returnOnEquity: numOrNull(d[23]),
    revenueGrowth: numOrNull(d[24]),
    totalRevenue: numOrNull(d[25]),
    fiftyTwoWeekHigh: quote.fiftyTwoWeekHigh,
    fiftyTwoWeekLow: quote.fiftyTwoWeekLow,
    open: quote.open,
    previousClose: quote.previousClose,
    dayHigh: quote.dayHigh,
    dayLow: quote.dayLow,
    volume: quote.volume,
    averageVolume: quote.averageVolume,
    bid: null,
    bidSize: null,
    ask: null,
    askSize: null,
    analyst,
    fetchedAt: now
  };

  return { quote, detail };
}

async function fetchDirectFxUsdCad(now: number): Promise<StockQuote | null> {
  let rate: number | null = null;

  // Primary: real-time FX_IDC:USDCAD via TradingView forex scanner (CORS simple POST, zero redirects)
  try {
    const r = await fetchWithTimeout(
      'https://scanner.tradingview.com/forex/scan',
      {
        method: 'POST',
        headers: { 'Content-Type': 'text/plain;charset=UTF-8' },
        body: JSON.stringify({
          symbols: { tickers: ['FX_IDC:USDCAD'] },
          columns: ['close']
        })
      },
      6000
    );
    if (r.ok) {
      const j = (await r.json()) as { data?: Array<{ d?: unknown[] }> };
      rate = numOrNull(j.data?.[0]?.d?.[0]);
    }
  } catch {
    // Fall through to secondary FX provider
  }

  // Secondary fallback: open.er-api.com (direct 200, ACAO: *)
  if (!rate || rate <= 0.8 || rate >= 2.2) {
    try {
      const r = await fetchWithTimeout('https://open.er-api.com/v6/latest/USD', undefined, 6000);
      if (r.ok) {
        const j = (await r.json()) as { rates?: { CAD?: number } };
        rate = numOrNull(j.rates?.CAD);
      }
    } catch {
      rate = null;
    }
  }

  if (!rate || !Number.isFinite(rate) || rate <= 0.8 || rate >= 2.2) return null;
  return {
    symbol: STK_FX_SYMBOL_USDCAD,
    name: 'USD/CAD',
    exchange: 'FX',
    currency: 'CAD',
    price: rate,
    previousClose: rate,
    open: rate,
    dayChange: 0,
    dayChangePercent: 0,
    dayHigh: null,
    dayLow: null,
    fiftyTwoWeekHigh: null,
    fiftyTwoWeekLow: null,
    volume: null,
    averageVolume: null,
    marketCap: null,
    trailingPE: null,
    forwardPE: null,
    epsTTM: null,
    dividendYield: null,
    priceToBook: null,
    bid: null,
    bidSize: null,
    ask: null,
    askSize: null,
    marketTime: Math.floor(now / 1000),
    fetchedAt: now
  };
}

/**
 * Matches TradingView scanner rows strictly against each target symbol's allowed exchanges.
 * Rows on unrelated exchanges are rejected instead of falling back across distinct issuers (e.g. T.V vs TSX:T).
 */
export function matchTradingViewRowsByExchange(
  rows: readonly TvScanRow[],
  targetMap: ReadonlyMap<string, ReadonlyArray<{ sym: string; prefs: readonly string[] }>>
): Map<string, TvScanRow> {
  const bestRow = new Map<string, { rank: number; row: TvScanRow }>();
  for (const row of rows) {
    const name = String(row.d[0] || '').toUpperCase();
    const exch = String(row.d[2] || '').toUpperCase();
    const targets = targetMap.get(name);
    if (!targets) continue;
    for (const target of targets) {
      const rank = target.prefs.indexOf(exch);
      if (rank < 0) continue;
      const prev = bestRow.get(target.sym);
      if (!prev || rank < prev.rank) {
        bestRow.set(target.sym, { rank, row });
      }
    }
  }
  const matched = new Map<string, TvScanRow>();
  for (const [sym, { row }] of bestRow.entries()) matched.set(sym, row);
  return matched;
}

/**
 * Normalizes Yahoo dividendYield fields without 100× scaling errors:
 * - Yahoo v7 `/v7/finance/quote` `dividendYield` is already a percentage (e.g. 0.029 = 0.029%, 3.45 = 3.45%).
 * - Yahoo v10 `summaryDetail.dividendYield.raw` is always a decimal fraction (e.g. 0.0044 = 0.44%, 0.22 = 22%).
 */
export function normalizeYahooDividendYield(
  rawVal: number | null,
  source: 'v7' | 'v10-summary'
): number | null {
  if (rawVal === null || !Number.isFinite(rawVal) || rawVal <= 0) return null;
  if (source === 'v10-summary') {
    const pct = rawVal < 1.0 ? rawVal * 100 : rawVal;
    return pct <= 100 ? pct : null;
  }
  return rawVal <= 100 ? rawVal : null;
}

async function fetchDirectQuotes(symbols: string[]): Promise<QuotesFetchResult> {
  const now = Date.now();
  const wantFx = symbols.includes(STK_FX_SYMBOL_USDCAD);
  const stockSyms = symbols.filter((s) => s !== STK_FX_SYMBOL_USDCAD);

  const marketMaps = new Map<string, Map<string, Array<{ sym: string; prefs: string[] }>>>();

  for (const sym of stockSyms) {
    const mapped = toTradingViewName(sym);
    let target = marketMaps.get(mapped.market);
    if (!target) {
      target = new Map();
      marketMaps.set(mapped.market, target);
    }
    const list = target.get(mapped.tvName) ?? [];
    list.push({ sym, prefs: mapped.preferredExchanges });
    target.set(mapped.tvName, list);
  }

  const tasks: Array<Promise<StockQuote[]>> = [];

  if (wantFx) {
    tasks.push(fetchDirectFxUsdCad(now).then((q) => (q ? [q] : [])).catch(() => []));
  }

  const runMarketBatch = async (
    market: string,
    targetMap: Map<string, Array<{ sym: string; prefs: string[] }>>
  ): Promise<StockQuote[]> => {
    const tvNames = Array.from(targetMap.keys());
    if (tvNames.length === 0) return [];
    const rows = await queryTradingViewScanner(market, {
      filter: [{ left: 'name', operation: 'in_range', right: tvNames }],
      columns: [...STK_TV_QUOTE_COLUMNS],
      range: [0, Math.max(50, tvNames.length * 4)]
    });

    // Pick the highest-priority allowed exchange per requested symbol without cross-exchange issuer collisions
    const bestRow = matchTradingViewRowsByExchange(rows, targetMap);

    const out: StockQuote[] = [];
    for (const [origSym, row] of bestRow.entries()) {
      const parsed = parseTvRowToQuoteAndDetail(origSym, row, now);
      if (parsed) {
        out.push(parsed.quote);
        // Pre-populate fundamental + analyst detail cache so row expansion is instant!
        stkDetailCache.set(origSym.toUpperCase(), {
          data: parsed.detail,
          expiresAt: now + 5 * 60_000
        });
      }
    }
    return out;
  };

  for (const [market, targetMap] of marketMaps.entries()) {
    if (targetMap.size > 0) tasks.push(runMarketBatch(market, targetMap).catch(() => []));
  }

  const results = await Promise.all(tasks);
  const quotes = results.flat();
  return {
    quotes,
    source: 'direct-live',
    timestamp: now
  };
}

function mapRangeToCnbcPeriod(range: ChartRange): { period: string; cutoffDays: number | null; ytd?: boolean } {
  // Note: CNBC `1D`, `5D`, `1M` (250 daily bars), `1Y` (499 daily bars), `5Y` (522 weekly bars), and `ALL`
  // all return `Access-Control-Allow-Origin: *`. We fetch the cleanest CORS-enabled series and trim exact dates.
  switch (range) {
    case '1d':
      return { period: '1D', cutoffDays: null };
    case '5d':
      return { period: '5D', cutoffDays: 7 };
    case '1mo':
      return { period: '1M', cutoffDays: 32 };
    case '3mo':
      return { period: '1Y', cutoffDays: 94 };
    case '6mo':
      return { period: '1Y', cutoffDays: 186 };
    case 'ytd':
      return { period: '1Y', cutoffDays: null, ytd: true };
    case '1y':
      return { period: '1Y', cutoffDays: 368 };
    case '3y':
      return { period: '5Y', cutoffDays: 365.25 * 3 };
    case '5y':
      return { period: '5Y', cutoffDays: 365.25 * 5 };
    case 'max':
      return { period: 'ALL', cutoffDays: null };
    default:
      return { period: '1M', cutoffDays: 32 };
  }
}

export interface TaggedDirectBar {
  point: ChartPoint;
  /** Exchange-local YYYYMMDD parsed from CNBC `tradeTime` (or null when unavailable). */
  dateKey: string | null;
  /** Exchange-local HHmmss parsed from CNBC `tradeTime` (or null when unavailable). */
  timeKey: string | null;
}

/**
 * Trims CNBC Harmony intraday payloads (`1D.json` returns 2–3 trading days incl. overnight bars;
 * `5D.json` returns 8–9 trading days) to the exact latest trading session (`1d`) or last 5 distinct
 * trading sessions (`5d`), while capturing the prior session's official close for accurate 1D baselines.
 */
export function trimDirectIntradayBars(
  tagged: readonly TaggedDirectBar[],
  range: '1d' | '5d',
  exchangeOpenTime?: string | null,
  exchangeCloseTime?: string | null
): { points: ChartPoint[]; priorSessionClose: number | null } {
  if (tagged.length === 0) return { points: [], priorSessionClose: null };
  const parseHHmmss = (raw?: string | null): string | null => {
    const m = (raw || '').trim().match(/^(\d{2}):(\d{2}):(\d{2})$/);
    return m ? `${m[1]}${m[2]}${m[3]}` : null;
  };
  const openKey = parseHHmmss(exchangeOpenTime);
  const closeKey = parseHHmmss(exchangeCloseTime);
  const hasSessionBounds = Boolean(openKey && closeKey && openKey < closeKey);
  const isRegular = (b: TaggedDirectBar): boolean =>
    Boolean(hasSessionBounds && b.timeKey && b.timeKey >= openKey! && b.timeKey <= closeKey!);

  const distinctDates: string[] = [];
  for (const b of tagged) {
    if (b.dateKey && distinctDates[distinctDates.length - 1] !== b.dateKey && !distinctDates.includes(b.dateKey)) {
      distinctDates.push(b.dateKey);
    }
  }
  if (distinctDates.length === 0) {
    return { points: tagged.map((b) => b.point), priorSessionClose: null };
  }

  if (range === '1d') {
    let targetDate = distinctDates[distinctDates.length - 1]!;
    if (hasSessionBounds) {
      for (let i = distinctDates.length - 1; i >= 0; i--) {
        const dt = distinctDates[i]!;
        const regCount = tagged.filter((b) => b.dateKey === dt && isRegular(b)).length;
        if (regCount >= 2) {
          targetDate = dt;
          break;
        }
      }
    }
    const targetIdx = distinctDates.indexOf(targetDate);
    let priorSessionClose: number | null = null;
    if (targetIdx > 0) {
      const priorDate = distinctDates[targetIdx - 1]!;
      const priorBars = tagged.filter((b) => b.dateKey === priorDate);
      const priorRegular = hasSessionBounds ? priorBars.filter(isRegular) : [];
      const refBar = priorRegular.length > 0 ? priorRegular[priorRegular.length - 1] : priorBars[priorBars.length - 1];
      if (refBar && refBar.point.close > 0) priorSessionClose = refBar.point.close;
    }
    const dayBars = tagged.filter((b) => b.dateKey === targetDate);
    const regularBars = hasSessionBounds ? dayBars.filter(isRegular) : [];
    const chosen = regularBars.length >= 2 ? regularBars : dayBars;
    return { points: chosen.map((b) => b.point), priorSessionClose };
  }

  // 5D: keep the last 5 distinct exchange-local trading sessions (prefer regular hours when populated)
  const keepDates = new Set(distinctDates.slice(-5));
  const fiveDayBars = tagged.filter((b) => b.dateKey !== null && keepDates.has(b.dateKey));
  const fiveDayRegular = hasSessionBounds ? fiveDayBars.filter(isRegular) : [];
  const chosen5d = fiveDayRegular.length >= 10 ? fiveDayRegular : fiveDayBars;
  return {
    points: (chosen5d.length >= 2 ? chosen5d : tagged).map((b) => b.point),
    priorSessionClose: null
  };
}

export async function fetchDirectChart(
  symbol: string,
  range: ChartRange,
  knownPreviousClose?: number | null,
  scaleReferencePrice?: number | null
): Promise<StockChartSeries> {
  const sym = symbol.trim().toUpperCase();
  const cnbcSym = toCnbcChartSymbol(sym);
  const { period, cutoffDays, ytd } = mapRangeToCnbcPeriod(range);
  const url = `https://ts-api.cnbc.com/harmony/app/charts/${period}.json?symbol=${encodeURIComponent(cnbcSym)}`;
  const res = await fetchWithTimeout(url, undefined, 10000);
  if (!res.ok) {
    throw new Error(`Chart feed returned HTTP ${res.status}`);
  }
  const body = (await res.json()) as {
    barData?: {
      exchange?: {
        exchangeOpenTime?: string;
        exchangeCloseTime?: string;
      };
      priceBars?: Array<{
        open?: string | number;
        high?: string | number;
        low?: string | number;
        close?: string | number;
        volume?: string | number;
        tradeTime?: string;
        tradeTimeinMills?: string | number;
      }>;
    };
  };

  const bars = body.barData?.priceBars ?? [];
  const taggedBars: TaggedDirectBar[] = [];
  for (const b of bars) {
    const close = numOrNull(b.close);
    const tsMs = numOrNull(b.tradeTimeinMills);
    if (close === null || close <= 0 || tsMs === null) continue;
    const rawOpen = numOrNull(b.open);
    const rawHigh = numOrNull(b.high);
    const rawLow = numOrNull(b.low);
    const open = rawOpen !== null && rawOpen > 0 ? rawOpen : close;
    const high = Math.max(open, close, rawHigh !== null && rawHigh > 0 ? rawHigh : close);
    const low = Math.min(open, close, rawLow !== null && rawLow > 0 ? rawLow : close);
    const volume = Math.max(0, numOrNull(b.volume) ?? 0);
    const tt = typeof b.tradeTime === 'string' && /^\d{14}$/.test(b.tradeTime) ? b.tradeTime : null;
    taggedBars.push({
      point: {
        time: Math.floor(tsMs / 1000),
        open,
        high,
        low,
        close,
        volume
      },
      dateKey: tt ? tt.slice(0, 8) : null,
      timeKey: tt ? tt.slice(8, 14) : null
    });
  }
  let points: ChartPoint[] = taggedBars.map((b) => b.point);

  if (points.length === 0) {
    if (range === '1d') {
      // On weekends/market holidays CNBC 1D.json returns 0 bars; fall back to 5D and isolate the last trading session.
      const fiveDay = await fetchDirectChart(sym, '5d', knownPreviousClose, scaleReferencePrice);
      if (fiveDay.points.length > 0) {
        let sessionStartIdx = fiveDay.points.length - 1;
        while (
          sessionStartIdx > 0 &&
          fiveDay.points[sessionStartIdx]!.time - fiveDay.points[sessionStartIdx - 1]!.time <= 7 * 3600
        ) {
          sessionStartIdx -= 1;
        }
        const lastSession = fiveDay.points.slice(sessionStartIdx);
        const sessionPoints = lastSession.length >= 2 ? lastSession : fiveDay.points;
        const priorSessionClose = sessionStartIdx > 0 ? fiveDay.points[sessionStartIdx - 1]!.close : null;
        const fallbackPrevClose =
          knownPreviousClose && Number.isFinite(knownPreviousClose) && knownPreviousClose > 0
            ? knownPreviousClose
            : priorSessionClose ?? sessionPoints[0]?.open ?? null;
        return {
          ...fiveDay,
          range: '1d',
          previousClose: fallbackPrevClose,
          points: sessionPoints
        };
      }
    }
    throw new Error(`No historical bars returned for ${sym}`);
  }
  taggedBars.sort((a, b) => a.point.time - b.point.time);
  points = taggedBars.map((b) => b.point);

  // Trim exact requested window relative to exchange trading sessions (1D/5D) or UTC year/day boundaries
  const latestSec = points[points.length - 1].time;
  let ytdPriorClose: number | null = null;
  let priorSessionClose: number | null = null;
  const hasTradeTime = taggedBars.some((b) => b.dateKey !== null);
  if ((range === '1d' || range === '5d') && hasTradeTime) {
    const trimmed = trimDirectIntradayBars(
      taggedBars,
      range,
      body.barData?.exchange?.exchangeOpenTime,
      body.barData?.exchange?.exchangeCloseTime
    );
    if (trimmed.points.length >= 2) {
      points = trimmed.points;
      priorSessionClose = trimmed.priorSessionClose;
    }
  } else if (ytd) {
    const latestYearUtc = new Date(latestSec * 1000).getUTCFullYear();
    const yearStartSec = Math.floor(Date.UTC(latestYearUtc, 0, 1) / 1000);
    const firstInYearIdx = points.findIndex((p) => p.time >= yearStartSec);
    if (firstInYearIdx > 0) {
      ytdPriorClose = points[firstInYearIdx - 1]!.close;
    }
    const trimmed = firstInYearIdx >= 0 ? points.slice(firstInYearIdx) : [];
    if (trimmed.length >= 2) {
      points = trimmed;
    } else if (trimmed.length === 1 && firstInYearIdx > 0) {
      // First trading day of January: include the prior year's final close + Jan bar so YTD is accurate
      points = [points[firstInYearIdx - 1]!, trimmed[0]!];
    }
  } else if (cutoffDays !== null) {
    const cutoffSec = latestSec - cutoffDays * 86400;
    const trimmed = points.filter((p) => p.time >= cutoffSec);
    if (trimmed.length >= 2) points = trimmed;
  }

  const currency = majorCurrencyCode(inferCurrency(sym));

  // CNBC Harmony returns raw sub-unit prices (pence/cents/agorot) for LSE (.L), JSE (.JO), and TASE (.TA)
  // with an empty currency field. Detect ~100× scale against a major-unit price hint without polluting 1D prevClose.
  if (sym.endsWith('.L') || sym.endsWith('.JO') || sym.endsWith('.TA')) {
    const latestClose = points[points.length - 1]?.close ?? 0;
    const rawScaleRef = scaleReferencePrice ?? knownPreviousClose;
    let refMajorPrice =
      rawScaleRef !== null && rawScaleRef !== undefined && Number.isFinite(rawScaleRef) && rawScaleRef > 0
        ? rawScaleRef
        : null;
    if (refMajorPrice === null) {
      const cachedDetail = stkDetailCache.get(sym)?.data;
      if (cachedDetail?.previousClose && cachedDetail.previousClose > 0) {
        refMajorPrice = cachedDetail.previousClose;
      } else if (cachedDetail?.open && cachedDetail.open > 0) {
        refMajorPrice = cachedDetail.open;
      }
    }
    if (refMajorPrice !== null && latestClose > 0) {
      const ratio = latestClose / refMajorPrice;
      if (ratio > 40 && ratio < 250) {
        points = points.map((p) => ({
          ...p,
          open: p.open * 0.01,
          high: p.high * 0.01,
          low: p.low * 0.01,
          close: p.close * 0.01
        }));
        if (ytdPriorClose !== null) {
          ytdPriorClose *= 0.01;
        }
        if (priorSessionClose !== null) {
          priorSessionClose *= 0.01;
        }
      }
    }
  }

  const prevClose =
    range === '1d' && knownPreviousClose && Number.isFinite(knownPreviousClose) && knownPreviousClose > 0
      ? knownPreviousClose
      : range === '1d' && priorSessionClose !== null && priorSessionClose > 0
        ? priorSessionClose
        : range === 'ytd' && ytdPriorClose !== null && ytdPriorClose > 0
          ? ytdPriorClose
          : points[0]?.open ?? null;

  return {
    symbol: sym,
    range,
    interval: period,
    currency,
    previousClose: prevClose,
    points,
    fetchedAt: Date.now()
  };
}

async function fetchDirectDetail(symbol: string): Promise<StockDetail> {
  const sym = symbol.trim().toUpperCase();
  const cached = stkDetailCache.get(sym);
  if (cached && cached.expiresAt > Date.now()) {
    return cached.data;
  }

  const res = await fetchDirectQuotes([sym]);
  const updated = stkDetailCache.get(sym);
  if (updated) return updated.data;
  if (res.quotes.length === 0) {
    throw new Error(`No fundamental profile found for ${sym}`);
  }
  const q = res.quotes[0];
  const cat = STK_CATALOG_BY_SYMBOL.get(sym);
  return {
    symbol: sym,
    longName: q.name,
    exchange: q.exchange,
    currency: q.currency,
    sector: cat?.sector || 'Other',
    industry: cat?.industry || 'General',
    website: null,
    summary: null,
    trailingPE: q.trailingPE,
    forwardPE: q.forwardPE,
    pegRatio: q.pegRatio ?? null,
    epsTTM: q.epsTTM,
    epsForward: q.epsForward ?? null,
    epsGrowth5yHistorical: q.epsGrowth5yHistorical ?? null,
    priceToBook: q.priceToBook,
    priceToSales: null,
    marketCap: q.marketCap,
    enterpriseValue: null,
    dividendYield: q.dividendYield,
    dividendRate: null,
    beta: null,
    profitMargins: null,
    operatingMargins: null,
    returnOnEquity: null,
    revenueGrowth: q.revenueGrowth ?? null,
    totalRevenue: null,
    fiftyTwoWeekHigh: q.fiftyTwoWeekHigh,
    fiftyTwoWeekLow: q.fiftyTwoWeekLow,
    open: q.open,
    previousClose: q.previousClose,
    dayHigh: q.dayHigh,
    dayLow: q.dayLow,
    volume: q.volume,
    averageVolume: q.averageVolume,
    bid: null,
    bidSize: null,
    ask: null,
    askSize: null,
    analyst: null,
    fetchedAt: Date.now()
  };
}

async function searchDirectSymbols(
  query: string,
  heldSymbols: ReadonlySet<string>
): Promise<SearchSuggestion[]> {
  const q = query.trim();
  if (q.length < 2) return [];

  const intlSuffixMatch = q.match(
    /\.(TO|V|NE|CN|L|DE|PA|AS|SW|T|HK|AX|NZ|CO|ST|OL|MI|MC|NS|BO|TW|TWO|SA|JO|TA|KS|KQ|SI|MX|SS|SZ|WA|BR|HE|VI)$/i
  );
  const cleanQ = intlSuffixMatch ? q.slice(0, -intlSuffixMatch[0].length) : q;
  const intlTarget = intlSuffixMatch && !/\.(TO|V|NE|CN)$/i.test(q) ? toTradingViewName(q) : null;
  const matchFilter = {
    operator: 'and',
    operands: [
      {
        operation: {
          operator: 'or',
          operands: [
            { expression: { left: 'name', operation: 'match', right: cleanQ } },
            { expression: { left: 'description', operation: 'match', right: cleanQ } }
          ]
        }
      }
    ]
  };
  const exactFilter = {
    operator: 'and',
    operands: [{ expression: { left: 'name', operation: 'equal', right: cleanQ.toUpperCase().replace(/-/g, '.') } }]
  };
  const searchCols = ['name', 'description', 'exchange', 'type', 'sector', 'industry', 'currency', 'market_cap_basic', 'country'];
  const payload = {
    filter2: matchFilter,
    columns: searchCols,
    sort: { sortBy: 'market_cap_basic', sortOrder: 'desc' },
    range: [0, 8]
  };
  // Exact-name lookup (without market_cap_basic sort) ensures ETFs with null market cap (e.g. TSX:CASH, VFV, XEQT) are found
  const exactPayload = {
    filter2: exactFilter,
    columns: searchCols,
    sort: { sortBy: 'volume', sortOrder: 'desc' },
    range: [0, 6]
  };
  const intlExactPayload = intlTarget
    ? {
        filter2: {
          operator: 'and',
          operands: [{ expression: { left: 'name', operation: 'equal', right: intlTarget.tvName } }]
        },
        columns: searchCols,
        sort: { sortBy: 'volume', sortOrder: 'desc' },
        range: [0, 6]
      }
    : null;

  const [usExact, caExact, usRows, caRows, intlRows] = await Promise.all([
    queryTradingViewScanner('america', exactPayload).catch(() => []),
    queryTradingViewScanner('canada', exactPayload).catch(() => []),
    queryTradingViewScanner('america', payload).catch(() => []),
    queryTradingViewScanner('canada', payload).catch(() => []),
    intlTarget && intlExactPayload
      ? queryTradingViewScanner(intlTarget.market, intlExactPayload).catch(() => [])
      : queryTradingViewScanner('global', payload).catch(() => [])
  ]);

  const out: SearchSuggestion[] = [];
  const seen = new Set<string>();

  const tvExchangeToSuffix: Readonly<Record<string, { suffix: string; country: string }>> = {
    TSX: { suffix: '.TO', country: 'CA' },
    TSXV: { suffix: '.V', country: 'CA' },
    NEO: { suffix: '.NE', country: 'CA' },
    CBOE: { suffix: '.NE', country: 'CA' },
    CSE: { suffix: '.CN', country: 'CA' },
    LSE: { suffix: '.L', country: 'GB' },
    LSIN: { suffix: '.L', country: 'GB' },
    XETR: { suffix: '.DE', country: 'DE' },
    FWB: { suffix: '.DE', country: 'DE' },
    TSE: { suffix: '.T', country: 'JP' },
    HKEX: { suffix: '.HK', country: 'HK' },
    ASX: { suffix: '.AX', country: 'AU' },
    NZX: { suffix: '.NZ', country: 'NZ' },
    SIX: { suffix: '.SW', country: 'CH' },
    MIL: { suffix: '.MI', country: 'IT' },
    BME: { suffix: '.MC', country: 'ES' },
    OMXSTO: { suffix: '.ST', country: 'SE' },
    OMXCOP: { suffix: '.CO', country: 'DK' },
    OSL: { suffix: '.OL', country: 'NO' },
    NSE: { suffix: '.NS', country: 'IN' },
    BSE: { suffix: '.BO', country: 'IN' },
    TWSE: { suffix: '.TW', country: 'TW' },
    BMFBOVESPA: { suffix: '.SA', country: 'BR' },
    JSE: { suffix: '.JO', country: 'ZA' },
    TASE: { suffix: '.TA', country: 'IL' },
    KRX: { suffix: '.KS', country: 'KR' },
    SGX: { suffix: '.SI', country: 'SG' },
    BMV: { suffix: '.MX', country: 'MX' },
    SSE: { suffix: '.SS', country: 'CN' },
    SZSE: { suffix: '.SZ', country: 'CN' },
    GPW: { suffix: '.WA', country: 'PL' },
    OMXHEX: { suffix: '.HE', country: 'FI' },
    VIE: { suffix: '.VI', country: 'AT' }
  };

  const pushRows = (rows: TvScanRow[], mode: 'us' | 'ca' | 'global', forcedSuffix?: string) => {
    for (const row of rows) {
      const rawName = String(row.d[0] || '').toUpperCase();
      const desc = String(row.d[1] || rawName);
      const exch = String(row.d[2] || '').toUpperCase();
      const type = String(row.d[3] || '').toLowerCase();
      if (!rawName) continue;
      if (mode !== 'ca' && exch === 'OTC') continue;

      let symbol = rawName.replace(/\.+$/, '').replace(/[._]/g, '-');
      let country = mode === 'ca' ? 'CA' : 'US';
      if (mode === 'ca') {
        if (exch === 'TSXV') symbol = `${symbol}.V`;
        else if (exch === 'NEO' || exch === 'CBOE') symbol = `${symbol}.NE`;
        else if (exch === 'CSE') symbol = `${symbol}.CN`;
        else symbol = `${symbol}.TO`;
      } else if (mode === 'global') {
        const rowCur = sanitizeCurrencyCode(String(row.d[6] || ''), 'USD');
        if (forcedSuffix) {
          symbol = `${symbol}${forcedSuffix.toUpperCase()}`;
          country = tvExchangeToSuffix[exch]?.country || 'INTL';
        } else if (['NASDAQ', 'NYSE', 'AMEX'].includes(exch) || (exch === 'CBOE' && rowCur !== 'CAD')) {
          country = 'US';
        } else if (exch === 'EURONEXT') {
          const rowCountry = String(row.d[8] || '').toLowerCase();
          if (rowCountry.includes('netherland')) {
            symbol = `${symbol}.AS`;
            country = 'NL';
          } else if (rowCountry.includes('belgium')) {
            symbol = `${symbol}.BR`;
            country = 'BE';
          } else {
            symbol = `${symbol}.PA`;
            country = 'FR';
          }
        } else {
          const mapped = tvExchangeToSuffix[exch];
          if (!mapped) continue;
          symbol = `${symbol}${mapped.suffix}`;
          country = mapped.country;
        }
      }
      if (seen.has(symbol)) continue;
      seen.add(symbol);

      const cat = STK_CATALOG_BY_SYMBOL.get(symbol);
      const isCanada = /\.(TO|V|NE|CN)$/.test(symbol);
      out.push({
        symbol,
        name: cat?.name || desc,
        sector: cat?.sector || (type === 'fund' ? 'ETF' : normalizeGicsSector(String(row.d[4] || ''), 'Other')),
        industry: cat?.industry || String(row.d[5] || (type === 'fund' ? 'ETF' : 'General')),
        country: cat?.country || country,
        exchange: exch || (isCanada ? 'TSX' : 'US'),
        currency: sanitizeCurrencyCode(String(row.d[6] || ''), inferCurrency(symbol)),
        isSp500: Boolean(cat?.isSp500),
        isTsx: isCanada,
        isEtf: type === 'fund' || Boolean(cat?.isEtf),
        dualSymbol: cat?.dualSymbol,
        source: 'yahoo',
        inPortfolio: heldSymbols.has(symbol)
      });
    }
  };

  if (intlTarget && intlSuffixMatch) {
    pushRows(intlRows, 'global', intlSuffixMatch[0]);
    pushRows(usExact, 'us');
    pushRows(caExact, 'ca');
  } else if (/\.(TO|V|NE|CN)$/i.test(q)) {
    pushRows(caExact, 'ca');
    pushRows(caRows, 'ca');
    pushRows(usExact, 'us');
    pushRows(usRows, 'us');
  } else {
    pushRows(usExact, 'us');
    pushRows(caExact, 'ca');
    // Interleave US, Canadian, and Global matches so TSX and international tickers are never starved
    const maxLen = Math.max(usRows.length, caRows.length, intlRows.length);
    for (let i = 0; i < maxLen && out.length < 10; i++) {
      if (i < usRows.length) pushRows([usRows[i]], 'us');
      if (i < caRows.length && out.length < 10) pushRows([caRows[i]], 'ca');
      if (i < intlRows.length && out.length < 10) pushRows([intlRows[i]], 'global');
    }
  }
  return out.slice(0, 10);
}

/* =========================================================================
   Tier 1: Yahoo Finance Proxy Parsers (Local Vite / Cloudflare Worker)
   ========================================================================= */

export function parseV7Quote(raw: Record<string, unknown>, now: number): StockQuote | null {
  const symbol = String(raw.symbol || '').toUpperCase();
  const rawPrice = numOrNull(raw.regularMarketPrice);
  if (!symbol || rawPrice === null || rawPrice <= 0) return null;

  const catalog = STK_CATALOG_BY_SYMBOL.get(symbol);
  const rawCurrency = String(raw.currency || catalog?.currency || 'USD');
  const rawFinCurrency = typeof raw.financialCurrency === 'string' && raw.financialCurrency.trim() ? raw.financialCurrency.trim() : null;
  // Normalize sub-unit quotes (GBp/GBX pence, ZAc cents, ILA agorot, KWF fils) to major currency units
  const subDiv = subUnitDivisor(rawCurrency);
  const isSubUnit = subDiv > 1;
  const scale = 1 / subDiv;
  const currency = sanitizeCurrencyCode(rawCurrency, catalog?.currency || 'USD');
  const price = rawPrice * scale;

  const prevClose = scaleNullable(numOrNull(raw.regularMarketPreviousClose), scale);
  const rawChange = numOrNull(raw.regularMarketChange);
  const change =
    rawChange !== null ? rawChange * scale : prevClose !== null ? price - prevClose : 0;
  const changePct =
    numOrNull(raw.regularMarketChangePercent) ??
    (prevClose && prevClose > 0 ? ((price - prevClose) / prevClose) * 100 : 0);

  // Yahoo's `trailingAnnualDividendYield` divides unadjusted `trailingAnnualDividendRate` (in financialCurrency
  // per ordinary share) by raw `regularMarketPrice` (minor units / listing currency / per-ADR), producing 2×–100×
  // errors on .L/.JO/.TA stocks, foreign-reporting ADRs (NVO/TSM/BABA/TU), and multi-share ratio ADRs (BP/SHEL/BHP).
  // Prefer Yahoo's normalized `dividendYield` whenever sub-unit, foreign-currency, or >1.8× ratio divergence occurs.
  let divYieldPct: number | null = null;
  const trailingDivDec = numOrNull(raw.trailingAnnualDividendYield);
  const rawDivRate = numOrNull(raw.trailingAnnualDividendRate) ?? numOrNull(raw.dividendRate);
  const trailingDivRate = normalizeSubUnitDivRate(rawDivRate, isSubUnit, price, trailingDivDec);
  const divYieldField = numOrNull(raw.dividendYield);
  const etfYieldField = numOrNull(raw.yield);
  const sameFinCurrency = !rawFinCurrency || majorCurrencyCode(rawFinCurrency) === currency;
  const normalizedDivYield = divYieldField !== null && divYieldField > 0 ? normalizeYahooDividendYield(divYieldField, 'v7') : null;
  const trailingPct =
    !isSubUnit && sameFinCurrency && trailingDivDec !== null && trailingDivDec > 0 && trailingDivDec < 0.35
      ? trailingDivDec * 100
      : null;
  const trailingMatchesNormalized =
    trailingPct !== null &&
    (normalizedDivYield === null ||
      (trailingPct / normalizedDivYield >= 0.55 && trailingPct / normalizedDivYield <= 1.8));
  if (trailingMatchesNormalized && trailingPct !== null) {
    divYieldPct = trailingPct;
  } else if (normalizedDivYield !== null) {
    divYieldPct = normalizedDivYield;
  } else if (!isSubUnit && sameFinCurrency && trailingDivRate !== null && trailingDivRate > 0 && price > 0) {
    divYieldPct = (trailingDivRate / price) * 100;
  } else if (etfYieldField !== null && etfYieldField > 0 && etfYieldField < 1.0) {
    divYieldPct = etfYieldField * 100;
  }

  const rawTrailingPE = numOrNull(raw.trailingPE);
  const rawForwardPE = numOrNull(raw.forwardPE);
  const validTrailingPE = rawTrailingPE !== null && rawTrailingPE > 0 ? rawTrailingPE : null;
  const impliedMajorEps = validTrailingPE !== null && price > 0 ? price / validTrailingPE : null;

  return {
    symbol,
    name: String(raw.longName || raw.shortName || catalog?.name || symbol),
    exchange: String(raw.fullExchangeName || raw.exchange || catalog?.exchange || 'US'),
    currency,
    financialCurrency: rawFinCurrency,
    price,
    previousClose: prevClose,
    open: scaleNullable(numOrNull(raw.regularMarketOpen), scale),
    dayChange: change,
    dayChangePercent: changePct,
    dayHigh: scaleNullable(numOrNull(raw.regularMarketDayHigh), scale),
    dayLow: scaleNullable(numOrNull(raw.regularMarketDayLow), scale),
    fiftyTwoWeekHigh: scaleNullable(numOrNull(raw.fiftyTwoWeekHigh), scale),
    fiftyTwoWeekLow: scaleNullable(numOrNull(raw.fiftyTwoWeekLow), scale),
    volume: numOrNull(raw.regularMarketVolume),
    averageVolume: numOrNull(raw.averageDailyVolume3Month) ?? numOrNull(raw.averageDailyVolume10Day),
    marketCap: numOrNull(raw.marketCap),
    trailingPE: validTrailingPE,
    forwardPE: rawForwardPE !== null && rawForwardPE > 0 ? rawForwardPE : null,
    epsTTM: normalizeSubUnitEps(numOrNull(raw.epsTrailingTwelveMonths), isSubUnit, rawFinCurrency, impliedMajorEps),
    epsForward: normalizeSubUnitEps(numOrNull(raw.epsForward), isSubUnit, rawFinCurrency, impliedMajorEps),
    epsCurrentYear: normalizeSubUnitEps(numOrNull(raw.epsCurrentYear), isSubUnit, rawFinCurrency, impliedMajorEps),
    dividendYield: divYieldPct,
    priceToBook: numOrNull(raw.priceToBook),
    bid: scaleNullable(numOrNull(raw.bid), scale),
    bidSize: numOrNull(raw.bidSize),
    ask: scaleNullable(numOrNull(raw.ask), scale),
    askSize: numOrNull(raw.askSize),
    marketTime: numOrNull(raw.regularMarketTime),
    fetchedAt: now
  };
}

export interface QuotesFetchResult {
  quotes: StockQuote[];
  source: string;
  timestamp: number;
}

export async function fetchLiveQuotes(symbols: string[]): Promise<QuotesFetchResult> {
  const clean = Array.from(new Set(symbols.map((s) => s.trim().toUpperCase()).filter(Boolean)));
  if (clean.length === 0) {
    return { quotes: [], source: 'empty', timestamp: Date.now() };
  }

  if (shouldTryProxyEndpoint()) {
    try {
      const base = getApiBase();
      // Chunk proxy requests into batches of 75 so large portfolios never lose trailing symbols or USDCAD=X
      const chunks: string[][] = [];
      for (let i = 0; i < clean.length; i += 75) {
        chunks.push(clean.slice(i, i + 75));
      }
      const allQuotes: StockQuote[] = [];
      let source = 'yahoo';
      let timestamp = Date.now();
      const failedBatchSymbols: string[] = [];
      const batchResults = await Promise.all(
        chunks.map(async (batch) => {
          const url = `${base}/api/market/quotes?symbols=${encodeURIComponent(batch.join(','))}`;
          const res = await fetchWithTimeout(url, { headers: { Accept: 'application/json' } }, 10000);
          const contentType = res.headers.get('content-type') || '';
          if (res.ok && contentType.includes('application/json')) {
            return {
              batch,
              data: (await res.json()) as {
                quotes?: Array<Record<string, unknown>>;
                source?: string;
                timestamp?: number;
              }
            };
          }
          return { batch, data: null };
        })
      );
      for (const { batch, data } of batchResults) {
        if (!data) {
          failedBatchSymbols.push(...batch);
          continue;
        }
        const now = data.timestamp ?? Date.now();
        timestamp = now;
        if (data.source) source = data.source;
        for (const q of data.quotes ?? []) {
          const parsed = parseV7Quote(q, now);
          if (parsed) allQuotes.push(parsed);
        }
      }
      // Require at least one requested non-FX stock quote (unless only FX was requested) so a lone USDCAD=X
      // never blocks Tier 2 direct fallback when Yahoo fails for equities.
      const requestedNonFx = clean.filter((s) => s !== STK_FX_SYMBOL_USDCAD);
      const returnedNonFx = allQuotes.filter((q) => q.symbol !== STK_FX_SYMBOL_USDCAD);
      if (returnedNonFx.length > 0 || (requestedNonFx.length === 0 && allQuotes.length > 0)) {
        if (failedBatchSymbols.length > 0) {
          const have = new Set(allQuotes.map((q) => q.symbol.toUpperCase()));
          const missing = failedBatchSymbols.filter((s) => !have.has(s.toUpperCase()));
          if (missing.length > 0) {
            try {
              const directFill = await fetchDirectQuotes(missing);
              for (const fq of directFill.quotes) {
                if (!have.has(fq.symbol.toUpperCase())) {
                  have.add(fq.symbol.toUpperCase());
                  allQuotes.push(fq);
                }
              }
            } catch {
              // Keep successful proxy batch quotes
            }
          }
        }
        return {
          quotes: allQuotes,
          source,
          timestamp
        };
      }
    } catch {
      // Automatically fall through to native browser CORS feeds
    }
  }

  return fetchDirectQuotes(clean);
}

export function getDefaultIntervalForRange(range: ChartRange): string {
  switch (range) {
    case '1d':
      return '5m';
    case '5d':
      return '15m';
    case '1mo':
    case '3mo':
    case '6mo':
    case 'ytd':
    case '1y':
      return '1d';
    case '3y':
    case '5y':
      return '1wk';
    case 'max':
      return '1mo';
  }
}

export async function fetchStockChart(
  symbol: string,
  range: ChartRange,
  intervalOverride?: string,
  knownPreviousClose?: number | null,
  scaleReferencePrice?: number | null
): Promise<StockChartSeries> {
  const sym = symbol.trim().toUpperCase();
  const interval = intervalOverride || getDefaultIntervalForRange(range);
  const cacheKey = `${sym}|${range}|${interval}`;
  const cached = stkChartCache.get(cacheKey);
  if (cached && cached.expiresAt > Date.now()) {
    return cached.data;
  }

  if (shouldTryProxyEndpoint()) {
    try {
      const base = getApiBase();
      const url = `${base}/api/market/chart?symbol=${encodeURIComponent(sym)}&range=${encodeURIComponent(range)}&interval=${encodeURIComponent(interval)}`;
      const res = await fetchWithTimeout(url, { headers: { Accept: 'application/json' } }, 10000);
      const contentType = res.headers.get('content-type') || '';
      if (res.ok && contentType.includes('application/json')) {
        const body = (await res.json()) as {
          chart?: {
            chart?: {
              result?: Array<{
                meta?: Record<string, unknown>;
                timestamp?: number[];
                indicators?: {
                  quote?: Array<{
                    open?: Array<number | null>;
                    high?: Array<number | null>;
                    low?: Array<number | null>;
                    close?: Array<number | null>;
                    volume?: Array<number | null>;
                  }>;
                };
              }>;
            };
          };
        };

        const result = body.chart?.chart?.result?.[0];
        if (result && result.timestamp && result.indicators?.quote?.[0]) {
          const timestamps = result.timestamp;
          const q = result.indicators.quote[0];
          const opens = q.open ?? [];
          const highs = q.high ?? [];
          const lows = q.low ?? [];
          const closes = q.close ?? [];
          const volumes = q.volume ?? [];

          const meta = result.meta ?? {};
          const rawMetaCurrency = String(meta.currency || 'USD');
          const chartScale = 1 / subUnitDivisor(rawMetaCurrency);

          let points: ChartPoint[] = [];
          for (let i = 0; i < timestamps.length; i++) {
            const rawClose = closes[i];
            if (rawClose === null || rawClose === undefined || !Number.isFinite(rawClose) || rawClose <= 0) continue;
            const close = rawClose * chartScale;
            const rawOpen = opens[i];
            const rawHigh = highs[i];
            const rawLow = lows[i];
            const open = rawOpen !== null && rawOpen !== undefined && Number.isFinite(rawOpen) && rawOpen > 0 ? rawOpen * chartScale : close;
            const high = Math.max(open, close, rawHigh !== null && rawHigh !== undefined && Number.isFinite(rawHigh) && rawHigh > 0 ? rawHigh * chartScale : close);
            const low = Math.min(open, close, rawLow !== null && rawLow !== undefined && Number.isFinite(rawLow) && rawLow > 0 ? rawLow * chartScale : close);
            const vol = volumes[i] !== null && volumes[i] !== undefined && Number.isFinite(volumes[i]!) ? Math.max(0, volumes[i]!) : 0;
            points.push({ time: timestamps[i], open, high, low, close, volume: vol });
          }

          if (range === '3y' && points.length > 10) {
            const cutoff = Math.floor(Date.now() / 1000) - 3 * 365.25 * 86400;
            const trimmed = points.filter((p) => p.time >= cutoff);
            if (trimmed.length >= 10) points = trimmed;
          }

          if (points.length >= 2) {
            const series: StockChartSeries = {
              symbol: sym,
              range,
              interval,
              currency: sanitizeCurrencyCode(rawMetaCurrency, 'USD'),
              previousClose: scaleNullable(numOrNull(meta.chartPreviousClose) ?? numOrNull(meta.previousClose), chartScale),
              points,
              fetchedAt: Date.now()
            };
            const ttlMs = range === '1d' ? 45_000 : 4 * 60_000;
            stkChartCache.set(cacheKey, { data: series, expiresAt: Date.now() + ttlMs });
            return series;
          }
        }
      }
    } catch {
      // Automatically fall through to CNBC Harmony CORS chart feed
    }
  }

  const directSeries = await fetchDirectChart(sym, range, knownPreviousClose, scaleReferencePrice);
  // Never cache LSE/JSE/TASE series fetched without a major-unit price reference (prevents 4-min 100× pence cache poisoning)
  const isSubUnitExchange = sym.endsWith('.L') || sym.endsWith('.JO') || sym.endsWith('.TA');
  const effectiveScaleRef = scaleReferencePrice ?? knownPreviousClose;
  const hasRefMajor =
    (effectiveScaleRef !== null && effectiveScaleRef !== undefined && Number.isFinite(effectiveScaleRef) && effectiveScaleRef > 0) ||
    Boolean(stkDetailCache.get(sym)?.data?.previousClose && stkDetailCache.get(sym)!.data.previousClose! > 0);
  if (!isSubUnitExchange || hasRefMajor) {
    const ttlMs = range === '1d' ? 45_000 : 4 * 60_000;
    stkChartCache.set(cacheKey, { data: directSeries, expiresAt: Date.now() + ttlMs });
  }
  return directSeries;
}

function buildAnalystConsensus(
  recTrendRaw: Record<string, unknown> | undefined,
  finDataRaw: Record<string, unknown> | undefined
): AnalystConsensus | null {
  const trends = (recTrendRaw?.trend as Array<Record<string, unknown>> | undefined) ?? [];
  const current = trends[0];
  const strongBuy = Number(current?.strongBuy ?? 0) || 0;
  const buy = Number(current?.buy ?? 0) || 0;
  const hold = Number(current?.hold ?? 0) || 0;
  const sell = Number(current?.sell ?? 0) || 0;
  const strongSell = Number(current?.strongSell ?? 0) || 0;
  const total = strongBuy + buy + hold + sell + strongSell;

  const targetMeanPrice = numOrNull(finDataRaw?.targetMeanPrice);
  const targetHighPrice = numOrNull(finDataRaw?.targetHighPrice);
  const targetLowPrice = numOrNull(finDataRaw?.targetLowPrice);

  if (total === 0 && targetMeanPrice === null) return null;

  const weightedSum = strongBuy * 1.0 + buy * 0.78 + hold * 0.5 + sell * 0.22 + strongSell * 0.0;
  const score = total > 0 ? weightedSum / total : 0.5;

  const rawKey = String(finDataRaw?.recommendationKey || '').toLowerCase();
  const labelMap: Record<string, string> = {
    strong_buy: 'Strong Buy',
    buy: 'Buy',
    outperform: 'Outperform',
    hold: 'Hold',
    underperform: 'Underperform',
    sell: 'Sell',
    strong_sell: 'Strong Sell'
  };
  let overallLabel = labelMap[rawKey];
  if (!overallLabel) {
    if (score >= 0.8) overallLabel = 'Strong Buy';
    else if (score >= 0.62) overallLabel = 'Buy';
    else if (score >= 0.38) overallLabel = 'Hold';
    else if (score >= 0.2) overallLabel = 'Underperform';
    else overallLabel = 'Sell';
  }

  return {
    strongBuy,
    buy,
    hold,
    sell,
    strongSell,
    total,
    overallLabel,
    score,
    targetMeanPrice,
    targetHighPrice,
    targetLowPrice
  };
}

export async function fetchStockDetail(symbol: string): Promise<StockDetail> {
  const sym = symbol.trim().toUpperCase();
  const cached = stkDetailCache.get(sym);
  if (cached && cached.expiresAt > Date.now()) {
    return cached.data;
  }

  if (shouldTryProxyEndpoint()) {
    try {
      const base = getApiBase();
      const url = `${base}/api/market/detail?symbol=${encodeURIComponent(sym)}`;
      const res = await fetchWithTimeout(url, { headers: { Accept: 'application/json' } }, 10000);
      const contentType = res.headers.get('content-type') || '';
      if (res.ok && contentType.includes('application/json')) {
        const body = (await res.json()) as {
          detail?: {
            quoteSummary?: {
              result?: Array<Record<string, Record<string, unknown>>>;
            };
          };
        };

        const r = body.detail?.quoteSummary?.result?.[0];
        if (r) {
          const priceObj = r.price ?? {};
          const sd = r.summaryDetail ?? {};
          const ks = r.defaultKeyStatistics ?? {};
          const fd = r.financialData ?? {};
          const ap = r.assetProfile ?? {};
          const rt = r.recommendationTrend;
          const et = r.earningsTrend as { trend?: Array<Record<string, unknown>> } | undefined;
          const catalog = STK_CATALOG_BY_SYMBOL.get(sym);

          const rawDetailCurrency = String(priceObj.currency || catalog?.currency || 'USD');
          const rawFinCur = typeof fd.financialCurrency === 'string' && fd.financialCurrency.trim() ? fd.financialCurrency.trim() : null;
          const detailSubDiv = subUnitDivisor(rawDetailCurrency);
          const detailIsSubUnit = detailSubDiv > 1;
          const detailScale = 1 / detailSubDiv;
          const rawDetailPrice = numOrNull(priceObj.regularMarketPrice);
          const detailMajorPrice = rawDetailPrice !== null ? rawDetailPrice * detailScale : 0;

          const rawDetailTrailingPE = numOrNull(sd.trailingPE);
          const detailTrailingPE = rawDetailTrailingPE !== null && rawDetailTrailingPE > 0 ? rawDetailTrailingPE : null;
          const rawDetailForwardPE = numOrNull(sd.forwardPE) ?? numOrNull(ks.forwardPE);
          const detailForwardPE = rawDetailForwardPE !== null && rawDetailForwardPE > 0 ? rawDetailForwardPE : null;
          const detailImpliedEps = detailTrailingPE !== null && detailMajorPrice > 0 ? detailMajorPrice / detailTrailingPE : null;

          // Guard against raw Yahoo trailingAnnualDividendYield currency/sub-unit/ADR-ratio distortions
          const detailTrailingDivDec = numOrNull(sd.trailingAnnualDividendYield);
          const detailDivRate = normalizeSubUnitDivRate(numOrNull(sd.dividendRate), detailIsSubUnit, detailMajorPrice, detailTrailingDivDec);
          const rawSdDivYield = numOrNull(sd.dividendYield);
          const rawSdEtfYield = numOrNull(sd.yield);
          const detailCurrencyMajor = sanitizeCurrencyCode(rawDetailCurrency, catalog?.currency || 'USD');
          const detailSameFinCur = !rawFinCur || majorCurrencyCode(rawFinCur) === detailCurrencyMajor;
          const detailNormDivYield = rawSdDivYield !== null && rawSdDivYield > 0 ? normalizeYahooDividendYield(rawSdDivYield, 'v10-summary') : null;
          const detailTrailingPct =
            !detailIsSubUnit && detailSameFinCur && detailTrailingDivDec !== null && detailTrailingDivDec > 0 && detailTrailingDivDec < 0.35
              ? detailTrailingDivDec * 100
              : null;
          const detailTrailingMatchesNorm =
            detailTrailingPct !== null &&
            (detailNormDivYield === null ||
              (detailTrailingPct / detailNormDivYield >= 0.55 && detailTrailingPct / detailNormDivYield <= 1.8));
          let divYieldPct: number | null = null;
          if (detailTrailingMatchesNorm && detailTrailingPct !== null) {
            divYieldPct = detailTrailingPct;
          } else if (detailNormDivYield !== null) {
            divYieldPct = detailNormDivYield;
          } else if (!detailIsSubUnit && detailSameFinCur && detailDivRate !== null && detailDivRate > 0 && detailMajorPrice > 0) {
            divYieldPct = (detailDivRate / detailMajorPrice) * 100;
          } else if (rawSdEtfYield !== null && rawSdEtfYield > 0 && rawSdEtfYield < 1.0) {
            divYieldPct = rawSdEtfYield * 100;
          }

          // Extract consensus 5-year (+5y) and next-FY (+1y) EPS growth (%) from Yahoo earningsTrend if present
          let epsGrowth5y: number | null = null;
          let epsGrowthNextYear: number | null = null;
          for (const t of et?.trend ?? []) {
            const period = String(t?.period || '');
            if (period === '+5y') {
              const raw5y = numOrNull(t?.growth);
              if (raw5y !== null) epsGrowth5y = raw5y * 100;
            } else if (period === '+1y') {
              const raw1y = numOrNull(t?.growth);
              if (raw1y !== null) epsGrowthNextYear = raw1y * 100;
            }
          }

          const rawAnalyst = buildAnalystConsensus(rt, fd);
          const analyst =
            rawAnalyst && detailIsSubUnit
              ? {
                  ...rawAnalyst,
                  targetMeanPrice: normalizeSubUnitPriceTarget(rawAnalyst.targetMeanPrice, detailIsSubUnit, detailMajorPrice),
                  targetHighPrice: normalizeSubUnitPriceTarget(rawAnalyst.targetHighPrice, detailIsSubUnit, detailMajorPrice),
                  targetLowPrice: normalizeSubUnitPriceTarget(rawAnalyst.targetLowPrice, detailIsSubUnit, detailMajorPrice)
                }
              : rawAnalyst;

          const detail: StockDetail = {
            symbol: sym,
            longName: String(priceObj.longName || priceObj.shortName || catalog?.name || sym),
            exchange: String(priceObj.exchangeName || catalog?.exchange || 'US'),
            currency: detailCurrencyMajor,
            financialCurrency: rawFinCur,
            sector: catalog?.sector || normalizeGicsSector(typeof ap.sector === 'string' ? ap.sector : null, 'Other'),
            industry: catalog?.industry || (typeof ap.industry === 'string' && ap.industry.trim() ? ap.industry.trim() : 'General'),
            website: typeof ap.website === 'string' ? ap.website : null,
            summary: typeof ap.longBusinessSummary === 'string' ? ap.longBusinessSummary : null,
            trailingPE: detailTrailingPE,
            forwardPE: detailForwardPE,
            pegRatio: numOrNull(ks.pegRatio),
            epsTTM: normalizeSubUnitEps(numOrNull(ks.trailingEps), detailIsSubUnit, rawFinCur, detailImpliedEps),
            epsForward: normalizeSubUnitEps(numOrNull(ks.forwardEps), detailIsSubUnit, rawFinCur, detailImpliedEps),
            epsGrowth5y,
            epsGrowthNextYear,
            earningsGrowth: numOrNull(fd.earningsGrowth) !== null ? numOrNull(fd.earningsGrowth)! * 100 : null,
            priceToBook: numOrNull(ks.priceToBook),
            priceToSales: numOrNull(sd.priceToSalesTrailing12Months),
            marketCap: numOrNull(sd.marketCap) ?? numOrNull(priceObj.marketCap),
            enterpriseValue: numOrNull(ks.enterpriseValue),
            dividendYield: divYieldPct,
            dividendRate: detailDivRate,
            beta: numOrNull(sd.beta) ?? numOrNull(ks.beta),
            profitMargins: numOrNull(fd.profitMargins) !== null ? numOrNull(fd.profitMargins)! * 100 : null,
            operatingMargins: numOrNull(fd.operatingMargins) !== null ? numOrNull(fd.operatingMargins)! * 100 : null,
            returnOnEquity: numOrNull(fd.returnOnEquity) !== null ? numOrNull(fd.returnOnEquity)! * 100 : null,
            revenueGrowth: numOrNull(fd.revenueGrowth) !== null ? numOrNull(fd.revenueGrowth)! * 100 : null,
            totalRevenue: numOrNull(fd.totalRevenue),
            fiftyTwoWeekHigh: scaleNullable(numOrNull(sd.fiftyTwoWeekHigh), detailScale),
            fiftyTwoWeekLow: scaleNullable(numOrNull(sd.fiftyTwoWeekLow), detailScale),
            open: scaleNullable(numOrNull(sd.open) ?? numOrNull(priceObj.regularMarketOpen), detailScale),
            previousClose: scaleNullable(numOrNull(sd.previousClose) ?? numOrNull(priceObj.regularMarketPreviousClose), detailScale),
            dayHigh: scaleNullable(numOrNull(sd.dayHigh) ?? numOrNull(priceObj.regularMarketDayHigh), detailScale),
            dayLow: scaleNullable(numOrNull(sd.dayLow) ?? numOrNull(priceObj.regularMarketDayLow), detailScale),
            volume: numOrNull(sd.volume) ?? numOrNull(priceObj.regularMarketVolume),
            averageVolume: numOrNull(sd.averageVolume) ?? numOrNull(sd.averageDailyVolume10Day),
            bid: scaleNullable(numOrNull(sd.bid), detailScale),
            bidSize: numOrNull(sd.bidSize),
            ask: scaleNullable(numOrNull(sd.ask), detailScale),
            askSize: numOrNull(sd.askSize),
            analyst,
            fetchedAt: Date.now()
          };

          stkDetailCache.set(sym, { data: detail, expiresAt: Date.now() + 8 * 60_000 });
          return detail;
        }
      }
    } catch {
      // Automatically fall through to TradingView native CORS detail
    }
  }

  return fetchDirectDetail(sym);
}

export async function searchRemoteSymbols(
  query: string,
  heldSymbols: ReadonlySet<string>
): Promise<SearchSuggestion[]> {
  const q = query.trim();
  if (q.length < 1) return [];

  if (shouldTryProxyEndpoint()) {
    try {
      const base = getApiBase();
      const res = await fetchWithTimeout(
        `${base}/api/market/search?q=${encodeURIComponent(q)}`,
        { headers: { Accept: 'application/json' } },
        5000
      );
      const contentType = res.headers.get('content-type') || '';
      if (res.ok && contentType.includes('application/json')) {
        const data = (await res.json()) as { quotes?: Array<Record<string, unknown>> };
        const out: SearchSuggestion[] = [];
        for (const item of data.quotes ?? []) {
          const symbol = String(item.symbol || '').toUpperCase();
          const qType = String(item.quoteType || '').toUpperCase();
          if (!symbol || !['EQUITY', 'ETF', 'MUTUALFUND', 'ADR'].includes(qType)) continue;
          const cat = STK_CATALOG_BY_SYMBOL.get(symbol);
          const exchange = String(item.exchDisp || item.exchange || cat?.exchange || '');
          const country = cat?.country ?? inferCountryFromSymbol(symbol);
          const isTsx = /\.(TO|V|NE|CN)$/.test(symbol);
          const currency = cat?.currency ?? inferCurrency(symbol);
          out.push({
            symbol,
            name: String(item.longname || item.shortname || cat?.name || symbol),
            sector: normalizeGicsSector(String(item.sectorDisp || item.sector || cat?.sector || (qType === 'ETF' ? 'ETF' : '')), 'Other'),
            industry: String(item.industryDisp || item.industry || cat?.industry || qType),
            country,
            exchange,
            currency,
            isSp500: Boolean(cat?.isSp500),
            isTsx: Boolean(cat?.isTsx) || isTsx,
            isEtf: qType === 'ETF' || Boolean(cat?.isEtf),
            dualSymbol: cat?.dualSymbol,
            source: 'yahoo',
            inPortfolio: heldSymbols.has(symbol)
          });
        }
        return out;
      }
    } catch {
      // Fall through to TradingView CORS search
    }
  }

  return searchDirectSymbols(q, heldSymbols);
}

export interface LogoCandidate {
  url: string;
  fit: 'cover' | 'contain';
  cors?: boolean;
}

/**
 * Returns ordered high-coverage micro-logo CDN candidates for a stock ticker.
 * Canadian TSX tickers (.TO, .V, .NE) never strip their suffix into colliding US tickers
 * (e.g. T.TO resolves via TU / T.TO, never AT&T "T").
 */
export function getLogoCandidates(symbol: string): LogoCandidate[] {
  const sym = symbol.trim().toUpperCase();
  const cat = STK_CATALOG_BY_SYMBOL.get(sym);
  const hasExchangeSuffix = /\.(TO|V|NE|CN|L|AX|NZ|PA|DE|AS|BR|SW|HK|T|CO|ST|OL|HE|VI|WA|MI|MC|NS|BO|TW|TWO|KS|KQ|SI|SA|JO|TA|SS|SZ|MX)$/.test(sym);

  if (hasExchangeSuffix) {
    const out: LogoCandidate[] = [];
    if (cat?.dualSymbol && !cat.dualSymbol.includes('.')) {
      const dualDot = cat.dualSymbol.replace(/-/g, '.');
      out.push({
        url: `https://raw.githubusercontent.com/nvstly/icons/main/ticker_icons/${encodeURIComponent(dualDot)}.png`,
        fit: 'contain',
        cors: true
      });
    }
    out.push({
      url: `https://assets.parqet.com/logos/symbol/${encodeURIComponent(sym)}?format=png`,
      fit: 'contain',
      cors: false
    });
    out.push({
      url: `https://financialmodelingprep.com/image-stock/${encodeURIComponent(sym)}.png`,
      fit: 'contain',
      cors: true
    });
    return out;
  }

  const dotSym = sym.replace(/-/g, '.');
  return [
    {
      url: `https://raw.githubusercontent.com/nvstly/icons/main/ticker_icons/${encodeURIComponent(dotSym)}.png`,
      fit: 'contain',
      cors: true
    },
    {
      url: `https://assets.parqet.com/logos/symbol/${encodeURIComponent(sym)}?format=png`,
      fit: 'contain',
      cors: false
    },
    {
      url: `https://financialmodelingprep.com/image-stock/${encodeURIComponent(dotSym)}.png`,
      fit: 'contain',
      cors: true
    }
  ];
}
