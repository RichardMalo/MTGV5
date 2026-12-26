import { fileURLToPath } from 'node:url';
import type { IncomingMessage, ServerResponse } from 'node:http';
import type { Plugin, ViteDevServer, PreviewServer } from 'vite';
import { defineConfig } from 'vitest/config';

const UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/128.0.0.0 Safari/537.36';

interface YahooSession {
  cookie: string;
  crumb: string;
  fetchedAt: number;
}

interface BondYieldCache {
  yield: number;
  date: string | null;
  source: string;
  fetchedAt: number;
}

const DEFAULT_AAA_YIELD = 5.99;

let yahooSession: YahooSession | null = null;
let sessionPromise: Promise<YahooSession> | null = null;
let forcedSessionPromise: Promise<YahooSession> | null = null;
let aaaYieldCache: BondYieldCache | null = null;

async function getYahooSession(forceRefresh = false): Promise<YahooSession> {
  const now = Date.now();
  if (!forceRefresh && yahooSession && now - yahooSession.fetchedAt < 25 * 60 * 1000) {
    return yahooSession;
  }
  if (forceRefresh && forcedSessionPromise) {
    return forcedSessionPromise;
  }
  if (!forceRefresh && sessionPromise) {
    return sessionPromise;
  }
  const currentPromise = (async () => {
    const r1 = await fetch('https://fc.yahoo.com', {
      headers: { 'User-Agent': UA, Accept: 'text/html' },
      redirect: 'manual',
      signal: AbortSignal.timeout(8000)
    });
    const setCookies = typeof r1.headers.getSetCookie === 'function' ? r1.headers.getSetCookie() : [];
    const cookie = setCookies.map((c) => c.split(';')[0]).filter(Boolean).join('; ');
    const r2 = await fetch('https://query2.finance.yahoo.com/v1/test/getcrumb', {
      headers: { 'User-Agent': UA, Cookie: cookie },
      signal: AbortSignal.timeout(8000)
    });
    if (!r2.ok) {
      throw new Error(`Yahoo crumb fetch failed (${r2.status})`);
    }
    const crumb = (await r2.text()).trim();
    if (!crumb || crumb.startsWith('<')) {
      throw new Error('Invalid Yahoo crumb response');
    }
    yahooSession = { cookie, crumb, fetchedAt: Date.now() };
    return yahooSession;
  })();
  sessionPromise = currentPromise;
  if (forceRefresh) forcedSessionPromise = currentPromise;

  try {
    return await currentPromise;
  } finally {
    if (sessionPromise === currentPromise) {
      sessionPromise = null;
    }
    if (forcedSessionPromise === currentPromise) {
      forcedSessionPromise = null;
    }
  }
}

async function yahooAuthFetch(urlTemplate: (crumb: string) => string): Promise<Response> {
  let session = await getYahooSession(false);
  let res = await fetch(urlTemplate(session.crumb), {
    headers: { 'User-Agent': UA, Cookie: session.cookie, Accept: 'application/json' },
    signal: AbortSignal.timeout(10000)
  });
  if (res.status === 401 || res.status === 403) {
    session = await getYahooSession(true);
    res = await fetch(urlTemplate(session.crumb), {
      headers: { 'User-Agent': UA, Cookie: session.cookie, Accept: 'application/json' },
      signal: AbortSignal.timeout(10000)
    });
  }
  return res;
}

function sendJson(res: ServerResponse, status: number, body: unknown) {
  const payload = JSON.stringify(body);
  res.statusCode = status;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.end(payload);
}

function sanitizeSymbol(raw: string): string {
  return raw.trim().toUpperCase().replace(/[^A-Z0-9.\-^=]/g, '').slice(0, 16);
}

const VALID_RANGES = new Set(['1d', '5d', '1mo', '3mo', '6mo', 'ytd', '1y', '2y', '3y', '5y', '10y', 'max']);
const VALID_INTERVALS = new Set(['1m', '2m', '5m', '15m', '30m', '60m', '90m', '1h', '1d', '5d', '1wk', '1mo', '3mo']);

function createMarketMiddleware() {
  return async (req: IncomingMessage, res: ServerResponse, next: () => void) => {
    if (!req.url || !req.url.startsWith('/api/market/')) {
      next();
      return;
    }

    try {
      const parsed = new URL(req.url, 'http://localhost');
      const pathname = parsed.pathname;

      if (pathname === '/api/market/quotes') {
        const rawSymbols = parsed.searchParams.get('symbols') || '';
        const symbols = Array.from(
          new Set(
            rawSymbols
              .split(',')
              .map(sanitizeSymbol)
              .filter(Boolean)
          )
        ).slice(0, 80);

        if (symbols.length === 0) {
          sendJson(res, 200, { quotes: [], timestamp: Date.now() });
          return;
        }

        try {
          const yRes = await yahooAuthFetch(
            (crumb) =>
              `https://query2.finance.yahoo.com/v7/finance/quote?symbols=${encodeURIComponent(symbols.join(','))}&crumb=${encodeURIComponent(crumb)}`
          );
          if (yRes.ok) {
            const data = (await yRes.json()) as { quoteResponse?: { result?: unknown[] } };
            const quotes = data.quoteResponse?.result ?? [];
            if (quotes.length > 0) {
              sendJson(res, 200, { quotes, source: 'yahoo-v7', timestamp: Date.now() });
              return;
            }
          }
        } catch {
          // Fall through to v8 chart meta fallback
        }

        const settled: Array<Record<string, unknown> | null> = [];
        const V8_CONCURRENCY = 8;
        for (let i = 0; i < symbols.length; i += V8_CONCURRENCY) {
          const chunk = symbols.slice(i, i + V8_CONCURRENCY);
          const batchResults = await Promise.all(
            chunk.map(async (sym) => {
              try {
                const r = await fetch(
                  `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(sym)}?range=5d&interval=1d`,
                  { headers: { 'User-Agent': UA }, signal: AbortSignal.timeout(8000) }
                );
                if (!r.ok) return null;
                const j = (await r.json()) as {
                  chart?: {
                    result?: Array<{
                      meta?: Record<string, unknown>;
                      indicators?: { quote?: Array<{ close?: Array<number | null> }> };
                    }>;
                  };
                };
                const res0 = j.chart?.result?.[0];
                const m = res0?.meta;
                if (!m) return null;
                const price = typeof m.regularMarketPrice === 'number' ? m.regularMarketPrice : null;
                const validCloses = (res0?.indicators?.quote?.[0]?.close ?? []).filter(
                  (v): v is number => typeof v === 'number' && Number.isFinite(v) && v > 0
                );
                const penultimateClose = validCloses.length >= 2 ? validCloses[validCloses.length - 2] : null;
                // Avoid using m.chartPreviousClose from a 5d chart (which is ~5 trading days old)
                const prevClose =
                  (typeof m.regularMarketPreviousClose === 'number' && m.regularMarketPreviousClose > 0
                    ? m.regularMarketPreviousClose
                    : null) ??
                  (typeof m.previousClose === 'number' && m.previousClose > 0 ? m.previousClose : null) ??
                  penultimateClose;
                const dayChange = price !== null && prevClose !== null ? price - prevClose : undefined;
                const dayChangePct =
                  dayChange !== undefined && prevClose && prevClose > 0 ? (dayChange / prevClose) * 100 : undefined;
                return {
                  symbol: m.symbol ?? sym,
                  shortName: m.shortName ?? m.longName ?? sym,
                  longName: m.longName ?? m.shortName ?? sym,
                  fullExchangeName: m.fullExchangeName ?? m.exchangeName,
                  currency: m.currency ?? 'USD',
                  regularMarketPrice: price,
                  regularMarketPreviousClose: prevClose,
                  regularMarketChange: dayChange,
                  regularMarketChangePercent: dayChangePct,
                  regularMarketDayHigh: m.regularMarketDayHigh,
                  regularMarketDayLow: m.regularMarketDayLow,
                  regularMarketVolume: m.regularMarketVolume,
                  fiftyTwoWeekHigh: m.fiftyTwoWeekHigh,
                  fiftyTwoWeekLow: m.fiftyTwoWeekLow,
                  regularMarketTime: m.regularMarketTime
                };
              } catch {
                return null;
              }
            })
          );
          settled.push(...batchResults);
        }
        sendJson(res, 200, {
          quotes: settled.filter(Boolean),
          source: 'yahoo-v8',
          timestamp: Date.now()
        });
        return;
      }

      if (pathname === '/api/market/chart') {
        const symbol = sanitizeSymbol(parsed.searchParams.get('symbol') || '');
        const rawRange = parsed.searchParams.get('range') || '1mo';
        const rawInterval = parsed.searchParams.get('interval') || '1d';
        const range = VALID_RANGES.has(rawRange) ? rawRange : '1mo';
        const interval = VALID_INTERVALS.has(rawInterval) ? rawInterval : '1d';

        if (!symbol) {
          sendJson(res, 400, { error: 'Missing symbol' });
          return;
        }

        const yahooRange = range === '3y' ? '5y' : range;
        const url = `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(symbol)}?range=${encodeURIComponent(yahooRange)}&interval=${encodeURIComponent(interval)}&includePrePost=false&events=div,splits`;
        const yRes = await fetch(url, {
          headers: { 'User-Agent': UA, Accept: 'application/json' },
          signal: AbortSignal.timeout(10000)
        });
        if (!yRes.ok) {
          sendJson(res, yRes.status, { error: `Yahoo chart failed (${yRes.status})` });
          return;
        }
        const data = await yRes.json();
        sendJson(res, 200, { chart: data, requestedRange: range, timestamp: Date.now() });
        return;
      }

      if (pathname === '/api/market/detail') {
        const symbol = sanitizeSymbol(parsed.searchParams.get('symbol') || '');
        if (!symbol) {
          sendJson(res, 400, { error: 'Missing symbol' });
          return;
        }
        const modules =
          'price,summaryDetail,defaultKeyStatistics,financialData,assetProfile,recommendationTrend,earningsTrend';
        const yRes = await yahooAuthFetch(
          (crumb) =>
            `https://query2.finance.yahoo.com/v10/finance/quoteSummary/${encodeURIComponent(symbol)}?modules=${modules}&crumb=${encodeURIComponent(crumb)}`
        );
        if (!yRes.ok) {
          sendJson(res, yRes.status, { error: `Yahoo detail failed (${yRes.status})` });
          return;
        }
        const data = await yRes.json();
        sendJson(res, 200, { detail: data, timestamp: Date.now() });
        return;
      }

      if (pathname === '/api/market/bond-yield') {
        const now = Date.now();
        if (aaaYieldCache && now - aaaYieldCache.fetchedAt < 60 * 60 * 1000) {
          sendJson(res, 200, {
            yield: aaaYieldCache.yield,
            date: aaaYieldCache.date,
            source: aaaYieldCache.source,
            timestamp: aaaYieldCache.fetchedAt
          });
          return;
        }
        try {
          const sinceDate = new Date(now - 45 * 86_400_000).toISOString().slice(0, 10);
          const fredRes = await fetch(`https://fred.stlouisfed.org/graph/fredgraph.csv?id=DAAA&cosd=${sinceDate}`, {
            headers: { 'User-Agent': UA, Accept: 'text/csv,text/plain' },
            signal: AbortSignal.timeout(8000)
          });
          if (fredRes.ok) {
            const text = await fredRes.text();
            const lines = text.trim().split(/\r?\n/);
            for (let i = lines.length - 1; i >= 1; i--) {
              const parts = lines[i].split(',');
              if (parts.length < 2) continue;
              const val = Number(parts[1].trim());
              if (Number.isFinite(val) && val >= 0.5 && val <= 25) {
                aaaYieldCache = {
                  yield: Math.round(val * 100) / 100,
                  date: parts[0].trim() || null,
                  source: 'fred-daaa',
                  fetchedAt: now
                };
                sendJson(res, 200, {
                  yield: aaaYieldCache.yield,
                  date: aaaYieldCache.date,
                  source: aaaYieldCache.source,
                  timestamp: now
                });
                return;
              }
            }
          }
        } catch {
          // Fall back cleanly with HTTP 200 so offline environments never log proxy errors
        }
        sendJson(res, 200, {
          yield: aaaYieldCache?.yield ?? DEFAULT_AAA_YIELD,
          date: aaaYieldCache?.date ?? null,
          source: aaaYieldCache ? aaaYieldCache.source : 'fallback',
          timestamp: now
        });
        return;
      }

      if (pathname === '/api/market/search') {
        const q = (parsed.searchParams.get('q') || '').trim().slice(0, 64);
        if (!q) {
          sendJson(res, 200, { quotes: [] });
          return;
        }
        const url = `https://query1.finance.yahoo.com/v1/finance/search?q=${encodeURIComponent(q)}&quotesCount=10&newsCount=0&enableFuzzyQuery=true`;
        const yRes = await fetch(url, {
          headers: { 'User-Agent': UA, Accept: 'application/json' },
          signal: AbortSignal.timeout(7000)
        });
        if (!yRes.ok) {
          sendJson(res, yRes.status, { error: `Yahoo search failed (${yRes.status})`, quotes: [] });
          return;
        }
        const data = (await yRes.json()) as { quotes?: unknown[] };
        sendJson(res, 200, { quotes: data.quotes ?? [] });
        return;
      }

      sendJson(res, 404, { error: 'Unknown market endpoint' });
    } catch (err) {
      sendJson(res, 502, {
        error: err instanceof Error ? err.message : 'Market proxy error'
      });
    }
  };
}

function suiteSubfolderRedirectMiddleware() {
  return (req: IncomingMessage, res: ServerResponse, next: () => void) => {
    if (!req.url) {
      next();
      return;
    }
    const parsed = new URL(req.url, 'http://localhost');
    if (parsed.pathname === '/wealth' || parsed.pathname === '/stocks' || parsed.pathname === '/MarginalTax') {
      res.statusCode = 302;
      res.setHeader('Location', `${parsed.pathname}/${parsed.search}`);
      res.end();
      return;
    }
    if (parsed.pathname.toLowerCase() === '/marginaltax' || parsed.pathname.toLowerCase() === '/marginaltax/') {
      if (parsed.pathname !== '/MarginalTax/') {
        res.statusCode = 302;
        res.setHeader('Location', `/MarginalTax/${parsed.search}`);
        res.end();
        return;
      }
    }
    next();
  };
}

function yahooMarketProxyPlugin(): Plugin {
  const subfolderRedirect = suiteSubfolderRedirectMiddleware();
  const middleware = createMarketMiddleware();
  return {
    name: 'true-stock-yahoo-proxy',
    configureServer(server: ViteDevServer) {
      server.middlewares.use(subfolderRedirect);
      server.middlewares.use(middleware);
    },
    configurePreviewServer(server: PreviewServer) {
      server.middlewares.use(subfolderRedirect);
      server.middlewares.use(middleware);
    }
  };
}

export default defineConfig({
  base: '/',
  publicDir: 'public',
  plugins: [yahooMarketProxyPlugin()],
  server: {
    port: 5173
  },
  build: {
    outDir: 'dist',
    target: ['es2020', 'safari14.1'],
    rollupOptions: {
      input: {
        main: fileURLToPath(new URL('./index.html', import.meta.url)),
        wealth: fileURLToPath(new URL('./wealth/index.html', import.meta.url)),
        stocks: fileURLToPath(new URL('./stocks/index.html', import.meta.url)),
        marginalTax: fileURLToPath(new URL('./MarginalTax/index.html', import.meta.url))
      }
    }
  },
  test: {
    environment: 'node',
    include: ['tests/**/*.spec.ts']
  }
});
