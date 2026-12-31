/**
 * True Stock Tracker — Portfolio Valuation, Position Math & Persistence
 *
 * Pure, deterministic calculations for:
 *   • Adding / Subtracting / Setting shares with accurate weighted-average cost basis
 *   • Market Value, Book Cost, Unrealized Gain/Loss ($ & %), Today's P&L, Portfolio Weight %
 *   • Earnings-weighted Portfolio P/E (harmonic earnings yield)
 *   • Sector Allocation breakdown
 *   • Private URL hash sharing & CSV export
 */

import type {
  AssetType,
  DisplayCurrency,
  HoldingValuation,
  PortfolioHolding,
  PortfolioSummary,
  PortfolioTab,
  PortfolioWorkspace,
  SectorAllocation,
  SharedPortfolioPayload,
  SharePrivacyMode,
  SortColumn,
  SortDirection,
  StockDetail,
  StockQuote
} from './types.js';
import { STK_CATALOG_BY_SYMBOL } from '../data/stock-catalog.js';
import { evaluatePeBubble } from './pe-valuation.js';
import {
  STK_DEFAULT_AAA_BOND_YIELD,
  clampAaaBondYield,
  evaluateGrahamValuation,
  evaluatePortfolioGrahamBadge
} from './graham-valuation.js';
import {
  csvEscape,
  stkFormatMoney,
  formatPercent,
  formatShares,
  formatSignedPercent,
  formatWithCurrencyCode,
  isSubUnitCurrency,
  majorCurrencyCode,
  subUnitDivisor
} from './format.js';

export const STK_HOLDINGS_STORAGE_KEY = 'truestock:holdings:v2';
export const STK_PORTFOLIOS_STORAGE_KEY = 'truestock:portfolios:v1';

const STK_SECTOR_TO_GICS: Readonly<Record<string, string>> = {
  technology: 'Information Technology',
  'information technology': 'Information Technology',
  'electronic technology': 'Information Technology',
  'technology services': 'Information Technology',
  healthcare: 'Health Care',
  'health care': 'Health Care',
  'health technology': 'Health Care',
  'health services': 'Health Care',
  financials: 'Financials',
  'financial services': 'Financials',
  finance: 'Financials',
  'consumer cyclical': 'Consumer Discretionary',
  'consumer discretionary': 'Consumer Discretionary',
  'consumer durables': 'Consumer Discretionary',
  'consumer services': 'Consumer Discretionary',
  'retail trade': 'Consumer Discretionary',
  'consumer defensive': 'Consumer Staples',
  'consumer staples': 'Consumer Staples',
  'consumer non-durables': 'Consumer Staples',
  'communication services': 'Communication Services',
  communications: 'Communication Services',
  'basic materials': 'Materials',
  materials: 'Materials',
  'non-energy minerals': 'Materials',
  'process industries': 'Materials',
  energy: 'Energy',
  'energy minerals': 'Energy',
  industrials: 'Industrials',
  'producer manufacturing': 'Industrials',
  'industrial services': 'Industrials',
  transportation: 'Industrials',
  'commercial services': 'Industrials',
  'distribution services': 'Industrials',
  utilities: 'Utilities',
  'real estate': 'Real Estate',
  etf: 'ETF',
  'exchange traded fund': 'ETF',
  equity: 'Other',
  other: 'Other'
};

/** Normalizes Yahoo/Morningstar & TradingView sector strings to standard GICS names. */
export function normalizeGicsSector(raw: string | null | undefined, fallback = 'Other'): string {
  const trimmed = (raw || '').trim();
  if (!trimmed) return fallback;
  return STK_SECTOR_TO_GICS[trimmed.toLowerCase()] ?? trimmed;
}

/**
 * Applies or resets a holding's custom Graham growth rate (g) cleanly.
 * When `inSharedPreview` is true, mutates only the in-memory preview holding without persisting to saved tabs.
 */
export function updateHoldingGrahamGrowthRate(
  holdings: readonly PortfolioHolding[],
  symbol: string,
  growthRate: number | undefined,
  inSharedPreview: boolean
): { updated: boolean; shouldPersist: boolean } {
  const sym = symbol.trim().toUpperCase();
  const holding = holdings.find((h) => h.symbol.toUpperCase() === sym);
  if (!holding) return { updated: false, shouldPersist: false };
  holding.grahamGrowthRate = growthRate !== undefined ? Math.round(growthRate * 10) / 10 : undefined;
  holding.updatedAt = Date.now();
  return { updated: true, shouldPersist: !inSharedPreview };
}

/** Reference FX rates (1 unit of currency → USD) for international tickers when live FX is unavailable */
const STK_FALLBACK_TO_USD_FX: Readonly<Record<string, number>> = {
  USD: 1,
  GBP: 1.27,
  EUR: 1.08,
  AUD: 0.65,
  CHF: 1.13,
  JPY: 0.0066,
  HKD: 0.128,
  SEK: 0.095,
  DKK: 0.145,
  NOK: 0.092,
  NZD: 0.59,
  SGD: 0.74,
  KRW: 0.00072,
  BRL: 0.17,
  TWD: 0.031,
  INR: 0.0118,
  MXN: 0.05,
  CNY: 0.138,
  CNH: 0.138,
  ZAR: 0.055,
  ILS: 0.27,
  PLN: 0.25,
  SAR: 0.266,
  IDR: 0.000063,
  MYR: 0.225,
  THB: 0.029,
  PHP: 0.0172,
  TRY: 0.028,
  CZK: 0.043,
  HUF: 0.0026,
  CLP: 0.00105,
  COP: 0.00023,
  PEN: 0.268,
  AED: 0.272,
  QAR: 0.274,
  KWD: 3.25,
  BHD: 2.65,
  OMR: 2.6,
  ARS: 0.00095,
  RON: 0.217,
  BGN: 0.552,
  ISK: 0.0072,
  VND: 0.000039,
  EGP: 0.02,
  PKR: 0.0036,
  NGN: 0.00065,
  MAD: 0.1,
  KZT: 0.002
};

export function inferCurrency(symbol: string, explicit?: string): string {
  if (explicit) {
    const trimmed = explicit.trim();
    if (isSubUnitCurrency(trimmed)) return trimmed;
    if (trimmed.length === 3) return trimmed.toUpperCase();
  }
  const sym = symbol.trim().toUpperCase();
  const cat = STK_CATALOG_BY_SYMBOL.get(sym);
  if (cat?.currency) return cat.currency;
  if (sym.endsWith('.TO') || sym.endsWith('.V') || sym.endsWith('.NE') || sym.endsWith('.CN')) return 'CAD';
  if (sym.endsWith('.L')) return 'GBP';
  if (sym.endsWith('.AX')) return 'AUD';
  if (sym.endsWith('.NZ')) return 'NZD';
  if (sym.endsWith('.T')) return 'JPY';
  if (sym.endsWith('.HK')) return 'HKD';
  if (
    sym.endsWith('.DE') ||
    sym.endsWith('.PA') ||
    sym.endsWith('.AS') ||
    sym.endsWith('.MI') ||
    sym.endsWith('.MC') ||
    sym.endsWith('.BR') ||
    sym.endsWith('.HE') ||
    sym.endsWith('.VI')
  )
    return 'EUR';
  if (sym.endsWith('.SW')) return 'CHF';
  if (sym.endsWith('.ST')) return 'SEK';
  if (sym.endsWith('.CO')) return 'DKK';
  if (sym.endsWith('.OL')) return 'NOK';
  if (sym.endsWith('.WA')) return 'PLN';
  if (sym.endsWith('.NS') || sym.endsWith('.BO')) return 'INR';
  if (sym.endsWith('.MX')) return 'MXN';
  if (sym.endsWith('.SS') || sym.endsWith('.SZ')) return 'CNY';
  if (sym.endsWith('.KS') || sym.endsWith('.KQ')) return 'KRW';
  if (sym.endsWith('.TW') || sym.endsWith('.TWO')) return 'TWD';
  if (sym.endsWith('.SI')) return 'SGD';
  if (sym.endsWith('.SA')) return 'BRL';
  if (sym.endsWith('.JO')) return 'ZAR';
  if (sym.endsWith('.TA')) return 'ILS';
  if (sym.endsWith('.KW')) return 'KWD';
  if (sym.endsWith('.SR')) return 'SAR';
  if (sym.endsWith('.JK')) return 'IDR';
  return 'USD';
}

export function inferCountryFromSymbol(symbol: string): string {
  const sym = symbol.trim().toUpperCase();
  const cat = STK_CATALOG_BY_SYMBOL.get(sym);
  if (cat?.country) return cat.country;
  if (/\.(TO|V|NE|CN)$/.test(sym)) return 'CA';
  if (sym.endsWith('.L')) return 'GB';
  if (sym.endsWith('.AX')) return 'AU';
  if (sym.endsWith('.NZ')) return 'NZ';
  if (sym.endsWith('.DE')) return 'DE';
  if (sym.endsWith('.PA')) return 'FR';
  if (sym.endsWith('.AS')) return 'NL';
  if (sym.endsWith('.SW')) return 'CH';
  if (sym.endsWith('.T')) return 'JP';
  if (sym.endsWith('.HK')) return 'HK';
  if (sym.endsWith('.CO')) return 'DK';
  if (sym.endsWith('.ST')) return 'SE';
  if (sym.endsWith('.OL')) return 'NO';
  if (sym.endsWith('.MI')) return 'IT';
  if (sym.endsWith('.MC')) return 'ES';
  if (sym.endsWith('.NS') || sym.endsWith('.BO')) return 'IN';
  if (sym.endsWith('.TW') || sym.endsWith('.TWO')) return 'TW';
  if (sym.endsWith('.KS') || sym.endsWith('.KQ')) return 'KR';
  if (sym.endsWith('.SI')) return 'SG';
  if (sym.endsWith('.SA')) return 'BR';
  if (sym.endsWith('.JO')) return 'ZA';
  if (sym.endsWith('.TA')) return 'IL';
  if (sym.endsWith('.SS') || sym.endsWith('.SZ')) return 'CN';
  if (sym.endsWith('.MX')) return 'MX';
  if (sym.endsWith('.WA')) return 'PL';
  if (sym.endsWith('.BR')) return 'BE';
  if (sym.endsWith('.HE')) return 'FI';
  if (sym.endsWith('.VI')) return 'AT';
  if (sym.endsWith('.KW')) return 'KW';
  if (sym.endsWith('.SR')) return 'SA';
  if (sym.endsWith('.JK')) return 'ID';
  return 'US';
}

export function getFxMultiplier(
  fromCurrency: string,
  toCurrency: DisplayCurrency,
  usdToCadRate: number,
  liveFxToUsd?: Readonly<Record<string, number>>
): number {
  const rawFrom = (fromCurrency || 'USD').trim();
  const from = majorCurrencyCode(rawFrom);
  const scale = 1 / subUnitDivisor(rawFrom);
  const to = toCurrency.toUpperCase();
  const safeRate = Number.isFinite(usdToCadRate) && usdToCadRate > 0.5 ? usdToCadRate : 1.4;

  if (from === to) return scale;
  if (from === 'USD' && to === 'CAD') return safeRate * scale;
  if (from === 'CAD' && to === 'USD') return (1 / safeRate) * scale;

  const liveToUsd = liveFxToUsd?.[from];
  const toUsd =
    liveToUsd !== undefined && Number.isFinite(liveToUsd) && liveToUsd > 0
      ? liveToUsd
      : STK_FALLBACK_TO_USD_FX[from];
  if (toUsd !== undefined) {
    return (to === 'CAD' ? toUsd * safeRate : toUsd) * scale;
  }
  // Never silently pretend an unknown/unlisted currency is 1:1 with USD/CAD
  return 0;
}

/**
 * Merges duplicate tickers across multiple portfolio tabs for combined share/summary rollups
 * (summing shares and computing weighted-average cost only when every merged lot is costed).
 */
export function mergeHoldingsForSummary(holdings: readonly PortfolioHolding[]): PortfolioHolding[] {
  const bySym = new Map<
    string,
    { holding: PortfolioHolding; costedShares: number; totalBookCost: number; allLotsCosted: boolean }
  >();
  for (const h of holdings) {
    const sym = h.symbol.trim().toUpperCase();
    if (!sym || h.shares <= 0) continue;
    const prev = bySym.get(sym);
    const hasCost = h.avgCost !== null && Number.isFinite(h.avgCost) && h.avgCost > 0;
    if (!prev) {
      bySym.set(sym, {
        holding: { ...h, symbol: sym, avgCost: hasCost ? h.avgCost! : null },
        costedShares: hasCost ? h.shares : 0,
        totalBookCost: hasCost ? h.shares * h.avgCost! : 0,
        allLotsCosted: hasCost
      });
    } else {
      const nextShares = Math.round((prev.holding.shares + h.shares) * 10000) / 10000;
      const nextCostedShares = prev.costedShares + (hasCost ? h.shares : 0);
      const nextBookCost = prev.totalBookCost + (hasCost ? h.shares * h.avgCost! : 0);
      const allLotsCosted = prev.allLotsCosted && hasCost && nextCostedShares > 0;
      prev.holding = {
        ...prev.holding,
        shares: nextShares,
        avgCost: allLotsCosted ? Math.round((nextBookCost / nextCostedShares) * 10000) / 10000 : null,
        manualPrice: prev.holding.manualPrice ?? h.manualPrice,
        grahamGrowthRate: prev.holding.grahamGrowthRate ?? h.grahamGrowthRate
      };
      prev.costedShares = nextCostedShares;
      prev.totalBookCost = nextBookCost;
      prev.allLotsCosted = allLotsCosted;
    }
  }
  return Array.from(bySym.values(), (v) => v.holding);
}

/**
 * Restores a holdings snapshot onto the exact portfolio tab it originated from,
 * preventing Undo callbacks from overwriting a different tab after switching tabs or previews.
 */
export function restoreTabHoldingsSnapshot(
  tabs: readonly PortfolioTab[],
  targetTabId: string,
  snapshot: readonly PortfolioHolding[],
  activeTabId: string,
  inSharedPreview: boolean
): { restored: boolean; nextActiveHoldings: PortfolioHolding[] | null } {
  const targetTab = tabs.find((t) => t.id === targetTabId);
  if (!targetTab) return { restored: false, nextActiveHoldings: null };
  const cloned = snapshot.map((h) => ({ ...h }));
  targetTab.holdings = cloned;
  targetTab.updatedAt = Date.now();
  return {
    restored: true,
    nextActiveHoldings: !inSharedPreview && activeTabId === targetTabId ? cloned : null
  };
}

export function inferAssetType(opts: {
  assetType?: AssetType;
  isEtf?: boolean;
  sector?: string;
  name?: string;
}): AssetType {
  if (opts.assetType) return opts.assetType;
  if (opts.isEtf || opts.sector === 'ETF') return 'ETF';
  if (opts.name && /\bETF\b/i.test(opts.name)) return 'ETF';
  if (opts.name && /\bADR\b/i.test(opts.name)) return 'ADR';
  if (opts.name && /\bFund\b/i.test(opts.name)) return 'Fund';
  return 'Stock';
}

export type PositionActionMode = 'add' | 'subtract' | 'set';

export const STK_MIN_SHARES = 0.0001;
export const STK_MAX_SHARES = 1_000_000_000;
export const STK_MAX_AVG_COST = 10_000_000;
export const STK_VALID_SYMBOL_RE = /^[A-Z0-9.\-^=]{1,16}$/;
export const STK_MAX_HOLDINGS_PER_TAB = 200;
export const STK_MAX_SHARED_TABS = 20;

export interface PositionMutationInput {
  symbol: string;
  name?: string;
  assetType?: AssetType;
  currency?: string;
  shares: number;
  avgCost: number | null;
  /** When true in 'set' mode, explicitly clears existing avgCost to null. */
  clearAvgCost?: boolean;
  mode: PositionActionMode;
  sector?: string;
  industry?: string;
  country?: string;
  exchange?: string;
  manualPrice?: number;
}

export interface PositionMutationResult {
  holdings: PortfolioHolding[];
  action: 'added' | 'increased' | 'decreased' | 'updated' | 'removed' | 'noop';
  symbol: string;
  resultingShares: number;
}

/**
 * Applies an Add, Subtract, or Set position adjustment immutably.
 * - `add`: increases shares & calculates weighted-average cost basis.
 * - `subtract`: decreases shares (keeping cost basis per share intact); removes holding if <= 0.
 * - `set`: sets exact shares & avgCost; removes holding if <= 0.
 */
export function mutateHoldings(
  current: readonly PortfolioHolding[],
  input: PositionMutationInput
): PositionMutationResult {
  const symbol = input.symbol.trim().toUpperCase();
  if (
    !symbol ||
    !STK_VALID_SYMBOL_RE.test(symbol) ||
    !Number.isFinite(input.shares) ||
    input.shares < 0 ||
    input.shares > STK_MAX_SHARES
  ) {
    return { holdings: [...current], action: 'noop', symbol, resultingShares: 0 };
  }

  const catalog = STK_CATALOG_BY_SYMBOL.get(symbol);
  const idx = current.findIndex((h) => h.symbol.toUpperCase() === symbol);
  const existing = idx >= 0 ? current[idx] : null;
  const next = current.map((h) => ({ ...h }));

  const cleanCost =
    input.avgCost !== null &&
    Number.isFinite(input.avgCost) &&
    input.avgCost > 0 &&
    input.avgCost <= STK_MAX_AVG_COST
      ? Math.round(input.avgCost * 10000) / 10000
      : null;

  const cleanShares = Math.round(input.shares * 10000) / 10000;

  if (input.mode === 'subtract') {
    if (!existing || cleanShares < STK_MIN_SHARES) {
      return { holdings: next, action: 'noop', symbol, resultingShares: existing?.shares ?? 0 };
    }
    const remaining = Math.round((existing.shares - cleanShares) * 10000) / 10000;
    if (remaining < STK_MIN_SHARES) {
      next.splice(idx, 1);
      return { holdings: next, action: 'removed', symbol, resultingShares: 0 };
    }
    next[idx] = { ...existing, shares: remaining, updatedAt: Date.now() };
    return { holdings: next, action: 'decreased', symbol, resultingShares: remaining };
  }

  const resolvedName = input.name || existing?.name || catalog?.name || symbol;
  const resolvedSector = normalizeGicsSector(input.sector || existing?.sector || catalog?.sector, 'Other');
  const resolvedCurrency = inferCurrency(symbol, input.currency || existing?.currency);
  const resolvedAssetType = inferAssetType({
    assetType: input.assetType ?? existing?.assetType,
    isEtf: catalog?.isEtf,
    sector: resolvedSector,
    name: resolvedName
  });

  if (input.mode === 'set') {
    // Only remove when caller explicitly sets shares to 0; sub-0.0001 positive dust is a safe no-op
    if (input.shares === 0) {
      if (existing) {
        next.splice(idx, 1);
        return { holdings: next, action: 'removed', symbol, resultingShares: 0 };
      }
      return { holdings: next, action: 'noop', symbol, resultingShares: 0 };
    }
    if (cleanShares < STK_MIN_SHARES || !Number.isFinite(cleanShares)) {
      return { holdings: next, action: 'noop', symbol, resultingShares: existing?.shares ?? 0 };
    }
    if (existing) {
      next[idx] = {
        ...existing,
        shares: cleanShares,
        avgCost: cleanCost !== null ? cleanCost : input.clearAvgCost ? null : existing.avgCost,
        name: resolvedName,
        assetType: resolvedAssetType,
        currency: resolvedCurrency,
        sector: resolvedSector,
        industry: input.industry || existing.industry,
        country: input.country || existing.country,
        exchange: input.exchange || existing.exchange,
        manualPrice: input.manualPrice ?? existing.manualPrice,
        updatedAt: Date.now()
      };
      return { holdings: next, action: 'updated', symbol, resultingShares: cleanShares };
    }
    const now = Date.now();
    next.push({
      symbol,
      name: resolvedName,
      assetType: resolvedAssetType,
      currency: resolvedCurrency,
      shares: cleanShares,
      avgCost: cleanCost,
      sector: resolvedSector,
      industry: input.industry || catalog?.industry || 'General',
      country: input.country || catalog?.country || 'US',
      exchange: input.exchange || catalog?.exchange,
      manualPrice: input.manualPrice,
      addedAt: now,
      updatedAt: now
    });
    return { holdings: next, action: 'added', symbol, resultingShares: cleanShares };
  }

  // mode === 'add'
  if (cleanShares < STK_MIN_SHARES || !Number.isFinite(cleanShares)) {
    return { holdings: next, action: 'noop', symbol, resultingShares: existing?.shares ?? 0 };
  }

  if (existing) {
    if (existing.shares + cleanShares > STK_MAX_SHARES) {
      return { holdings: next, action: 'noop', symbol, resultingShares: existing.shares };
    }
    const newTotalShares = Math.round((existing.shares + cleanShares) * 10000) / 10000;
    let newAvgCost: number | null = null;
    if (existing.avgCost !== null && cleanCost !== null) {
      const totalCost = existing.shares * existing.avgCost + cleanShares * cleanCost;
      const weighted = Math.round((totalCost / newTotalShares) * 10000) / 10000;
      newAvgCost = Number.isFinite(weighted) && weighted <= STK_MAX_AVG_COST ? weighted : null;
    }
    next[idx] = {
      ...existing,
      shares: newTotalShares,
      avgCost: newAvgCost,
      name: resolvedName,
      assetType: resolvedAssetType,
      currency: resolvedCurrency,
      sector: resolvedSector,
      industry: input.industry || existing.industry,
      country: input.country || existing.country,
      exchange: input.exchange || existing.exchange,
      manualPrice: input.manualPrice ?? existing.manualPrice,
      updatedAt: Date.now()
    };
    return { holdings: next, action: 'increased', symbol, resultingShares: newTotalShares };
  }

  const now = Date.now();
  next.push({
    symbol,
    name: resolvedName,
    assetType: resolvedAssetType,
    currency: resolvedCurrency,
    shares: cleanShares,
    avgCost: cleanCost,
    sector: resolvedSector,
    industry: input.industry || catalog?.industry || 'General',
    country: input.country || catalog?.country || 'US',
    exchange: input.exchange || catalog?.exchange,
    manualPrice: input.manualPrice,
    addedAt: now,
    updatedAt: now
  });
  return { holdings: next, action: 'added', symbol, resultingShares: cleanShares };
}

export function removeHolding(current: readonly PortfolioHolding[], symbol: string): PortfolioHolding[] {
  const sym = symbol.trim().toUpperCase();
  return current.filter((h) => h.symbol.toUpperCase() !== sym);
}

const STK_SECTOR_PALETTE: Readonly<Record<string, string>> = {
  'Information Technology': '#2563eb',
  'Communication Services': '#0891b2',
  'Consumer Discretionary': '#7c3aed',
  'Consumer Staples': '#059669',
  'Health Care': '#0d9488',
  Financials: '#4f46e5',
  Industrials: '#d97706',
  Energy: '#ea580c',
  Materials: '#b45309',
  Utilities: '#64748b',
  'Real Estate': '#db2777',
  ETF: '#046c4e',
  Other: '#6b7280'
};

export function getSectorColor(sector: string): string {
  return STK_SECTOR_PALETTE[sector] ?? '#64748b';
}

export function computePortfolioSummary(
  holdings: readonly PortfolioHolding[],
  quotes: ReadonlyMap<string, StockQuote>,
  options: {
    isDark: boolean;
    sortBy: SortColumn;
    sortDir: SortDirection;
    displayCurrency?: DisplayCurrency;
    usdToCadRate?: number;
    liveFxToUsd?: Readonly<Record<string, number>>;
    aaaBondYield?: number;
    details?: ReadonlyMap<string, StockDetail>;
    liveTimestampCutoff?: number;
  }
): PortfolioSummary {
  const {
    isDark,
    sortBy,
    sortDir,
    displayCurrency = 'USD',
    usdToCadRate = 1.4,
    liveFxToUsd,
    aaaBondYield = STK_DEFAULT_AAA_BOND_YIELD,
    details,
    liveTimestampCutoff = Date.now() - 5 * 60_000
  } = options;
  const resolvedAaaYield = clampAaaBondYield(aaaBondYield);

  let totalMarketValue = 0;
  let totalBookCost = 0;
  let hasAnyBookCost = false;
  let totalDayChange = 0;
  let totalPrevCloseValue = 0;
  let peWeightedMarketVal = 0;
  let peWeightedEarnings = 0;
  let divWeightedIncome = 0;
  let divWeightedValue = 0;
  let grahamCoveredCount = 0;
  let grahamUndervaluedCount = 0;
  let grahamCoveredMarketValue = 0;
  let grahamTotalIntrinsicValue = 0;
  const seenCurrencies = new Set<string>();

  const rawRows: HoldingValuation[] = holdings.map((holding) => {
    const sym = holding.symbol.toUpperCase();
    const quote = quotes.get(sym) ?? null;
    const nativeCurrency = inferCurrency(sym, quote?.currency || holding.currency);
    seenCurrencies.add(nativeCurrency);
    const fxRateToDisplay = getFxMultiplier(nativeCurrency, displayCurrency, usdToCadRate, liveFxToUsd);

    let price = 0;
    let priceSource: HoldingValuation['priceSource'] = 'none';
    if (quote && quote.price > 0) {
      price = quote.price;
      priceSource = quote.fetchedAt >= liveTimestampCutoff ? 'live' : 'cached';
    } else if (holding.manualPrice && holding.manualPrice > 0) {
      price = holding.manualPrice;
      priceSource = 'manual';
    } else if (holding.avgCost && holding.avgCost > 0) {
      price = holding.avgCost;
      priceSource = 'manual';
    }

    // Ignore multi-day stale cached dayChange so yesterday/last-week moves never show as "Today's P&L"
    const quoteAgeMs = quote ? Math.max(0, Date.now() - quote.fetchedAt) : Infinity;
    const dayChangeFresh = quote !== null && quoteAgeMs < 24 * 60 * 60_000;
    const dayChange = dayChangeFresh ? (quote.dayChange ?? 0) : 0;
    const dayChangePercent = dayChangeFresh ? (quote.dayChangePercent ?? 0) : 0;
    const dayGainLoss = dayChange * holding.shares;
    const dayGainLossDisplay = dayGainLoss * fxRateToDisplay;
    const marketValue = price * holding.shares;
    const marketValueDisplay = marketValue * fxRateToDisplay;

    const bookCost = holding.avgCost !== null && holding.avgCost > 0 ? holding.avgCost * holding.shares : null;
    const hasValidFx = fxRateToDisplay > 0;
    const bookCostDisplay = bookCost !== null && hasValidFx ? bookCost * fxRateToDisplay : null;
    const unrealizedGainLoss = bookCost !== null && price > 0 ? marketValue - bookCost : null;
    const unrealizedGainLossDisplay =
      unrealizedGainLoss !== null && hasValidFx ? unrealizedGainLoss * fxRateToDisplay : null;
    const unrealizedGainLossPct =
      bookCost !== null && bookCost > 0 && unrealizedGainLoss !== null
        ? (unrealizedGainLoss / bookCost) * 100
        : null;

    const detail = details?.get(sym) ?? null;
    const rawTrailingPE =
      quote?.trailingPE !== null && quote?.trailingPE !== undefined && quote.trailingPE > 0
        ? quote.trailingPE
        : detail?.trailingPE !== null && detail?.trailingPE !== undefined && detail.trailingPE > 0
        ? detail.trailingPE
        : null;
    const trailingPE = rawTrailingPE;
    const peBubble = evaluatePeBubble(trailingPE, holding.sector, holding.industry, isDark);
    const grahamValuation = evaluateGrahamValuation({
      price,
      currency: nativeCurrency,
      assetType: holding.assetType,
      sector: holding.sector,
      quote,
      detail,
      customGrowthRate: holding.grahamGrowthRate,
      aaaBondYield: resolvedAaaYield,
      isDark
    });
    const grahamPositionValueDisplay =
      grahamValuation.intrinsicValue !== null && grahamValuation.intrinsicValue > 0
        ? grahamValuation.intrinsicValue * holding.shares * fxRateToDisplay
        : null;

    totalMarketValue += marketValueDisplay;
    totalDayChange += dayGainLossDisplay;
    const prevPrice =
      dayChangeFresh && quote?.previousClose && quote.previousClose > 0
        ? quote.previousClose
        : price > 0
        ? price - dayChange
        : 0;
    if (prevPrice > 0) {
      totalPrevCloseValue += prevPrice * holding.shares * fxRateToDisplay;
    }

    if (bookCostDisplay !== null) {
      hasAnyBookCost = true;
      totalBookCost += bookCostDisplay;
    }

    // Harmonic earnings yield weighting for accurate portfolio P/E (in common display currency)
    if (trailingPE !== null && trailingPE > 0 && marketValueDisplay > 0) {
      peWeightedMarketVal += marketValueDisplay;
      peWeightedEarnings += marketValueDisplay / trailingPE;
    }

    const effectiveDivYield =
      quote?.dividendYield && quote.dividendYield > 0
        ? quote.dividendYield
        : detail?.dividendYield && detail.dividendYield > 0
          ? detail.dividendYield
          : null;
    if (effectiveDivYield && effectiveDivYield > 0 && marketValueDisplay > 0) {
      divWeightedIncome += marketValueDisplay * (effectiveDivYield / 100);
      divWeightedValue += marketValueDisplay;
    }

    if (grahamPositionValueDisplay !== null && grahamPositionValueDisplay > 0 && marketValueDisplay > 0) {
      grahamCoveredCount += 1;
      grahamCoveredMarketValue += marketValueDisplay;
      grahamTotalIntrinsicValue += grahamPositionValueDisplay;
      if (grahamValuation.tier === 'undervalued' || grahamValuation.tier === 'discount') {
        grahamUndervaluedCount += 1;
      }
    }

    return {
      holding,
      quote,
      nativeCurrency,
      fxRateToDisplay,
      price,
      priceSource,
      dayChangeFresh,
      dayChange,
      dayChangePercent,
      dayGainLoss,
      dayGainLossDisplay,
      marketValue,
      marketValueDisplay,
      bookCost,
      bookCostDisplay,
      unrealizedGainLoss,
      unrealizedGainLossDisplay,
      unrealizedGainLossPct,
      weightPct: 0,
      trailingPE,
      peBubble,
      grahamValuation,
      grahamPositionValueDisplay
    };
  });

  // Assign portfolio weights & sector allocations in common display currency
  const sectorMap = new Map<string, number>();
  for (const row of rawRows) {
    row.weightPct = totalMarketValue > 0 ? (row.marketValueDisplay / totalMarketValue) * 100 : 0;
    const sec = row.holding.sector || 'Other';
    sectorMap.set(sec, (sectorMap.get(sec) ?? 0) + row.marketValueDisplay);
  }

  const sectorAllocations: SectorAllocation[] = Array.from(sectorMap.entries())
    .map(([sector, marketValue]) => ({
      sector,
      marketValue,
      weightPct: totalMarketValue > 0 ? (marketValue / totalMarketValue) * 100 : 0,
      color: getSectorColor(sector)
    }))
    .sort((a, b) => b.marketValue - a.marketValue);

  // Portfolio unrealized gain/loss only across positions that have a cost basis
  let costedMarketVal = 0;
  let costedHoldingCount = 0;
  for (const r of rawRows) {
    if (r.bookCostDisplay !== null) {
      costedMarketVal += r.marketValueDisplay;
      costedHoldingCount += 1;
    }
  }
  const totalUnrealizedGainLoss = hasAnyBookCost ? costedMarketVal - totalBookCost : 0;
  const totalUnrealizedGainLossPct =
    hasAnyBookCost && totalBookCost > 0 ? (totalUnrealizedGainLoss / totalBookCost) * 100 : 0;

  const totalDayChangePct = totalPrevCloseValue > 0 ? (totalDayChange / totalPrevCloseValue) * 100 : 0;

  const weightedPE =
    peWeightedEarnings > 0 && peWeightedMarketVal > 0
      ? peWeightedMarketVal / peWeightedEarnings
      : null;
  const weightedPEBubble = evaluatePeBubble(weightedPE, 'ETF', 'Market Index', isDark);

  const weightedDividendYield =
    divWeightedValue > 0 && totalMarketValue > 0
      ? (divWeightedIncome / totalMarketValue) * 100
      : null;

  // Winners & losers (by unrealized % when available, else day %)
  const rankedByPerf = [...rawRows].filter((r) => r.marketValueDisplay > 0);
  let topWinner: HoldingValuation | null = null;
  let topLoser: HoldingValuation | null = null;
  if (rankedByPerf.length > 0) {
    rankedByPerf.sort((a, b) => {
      const aVal = a.unrealizedGainLossPct ?? a.dayChangePercent;
      const bVal = b.unrealizedGainLossPct ?? b.dayChangePercent;
      return bVal - aVal;
    });
    topWinner = rankedByPerf[0];
    topLoser = rankedByPerf[rankedByPerf.length - 1];
  }

  // Sort rows according to user selection (currency-normalized for value columns; nulls always sink to bottom)
  const dir = sortDir === 'asc' ? 1 : -1;
  const compareNullable = (av: number | null, bv: number | null): number => {
    const aMissing = av === null || !Number.isFinite(av);
    const bMissing = bv === null || !Number.isFinite(bv);
    if (aMissing && bMissing) return 0;
    if (aMissing) return 1;
    if (bMissing) return -1;
    return (av - bv) * dir;
  };
  const rows = [...rawRows].sort((a, b) => {
    switch (sortBy) {
      case 'symbol':
        return a.holding.symbol.localeCompare(b.holding.symbol) * dir;
      case 'pe':
        return compareNullable(a.trailingPE, b.trailingPE);
      case 'graham':
        return compareNullable(a.grahamValuation.upsidePct, b.grahamValuation.upsidePct);
      case 'shares':
        return (a.holding.shares - b.holding.shares) * dir;
      case 'price':
        return compareNullable(
          a.fxRateToDisplay > 0 ? a.price * a.fxRateToDisplay : null,
          b.fxRateToDisplay > 0 ? b.price * b.fxRateToDisplay : null
        );
      case 'avgCost':
        return compareNullable(
          a.holding.avgCost !== null && a.fxRateToDisplay > 0 ? a.holding.avgCost * a.fxRateToDisplay : null,
          b.holding.avgCost !== null && b.fxRateToDisplay > 0 ? b.holding.avgCost * b.fxRateToDisplay : null
        );
      case 'marketValue':
        return compareNullable(
          a.fxRateToDisplay > 0 ? a.marketValueDisplay : null,
          b.fxRateToDisplay > 0 ? b.marketValueDisplay : null
        );
      case 'bookCost':
        return compareNullable(a.bookCostDisplay, b.bookCostDisplay);
      case 'gainLoss':
        return compareNullable(a.unrealizedGainLossDisplay, b.unrealizedGainLossDisplay);
      case 'gainLossPct':
        return compareNullable(a.unrealizedGainLossPct, b.unrealizedGainLossPct);
      case 'weight':
        return (a.weightPct - b.weightPct) * dir;
    }
  });

  const hasMixedCurrencies =
    seenCurrencies.size > 1 || (seenCurrencies.size === 1 && !seenCurrencies.has(displayCurrency));

  const grahamPortfolioGapPct =
    grahamCoveredMarketValue > 0 && grahamTotalIntrinsicValue > 0
      ? ((grahamTotalIntrinsicValue - grahamCoveredMarketValue) / grahamCoveredMarketValue) * 100
      : null;
  const grahamPortfolioMarginOfSafetyPct =
    grahamCoveredMarketValue > 0 && grahamTotalIntrinsicValue > 0
      ? ((grahamTotalIntrinsicValue - grahamCoveredMarketValue) / grahamTotalIntrinsicValue) * 100
      : null;
  const grahamPortfolioBadge = evaluatePortfolioGrahamBadge(
    grahamTotalIntrinsicValue,
    grahamCoveredMarketValue,
    grahamCoveredCount,
    resolvedAaaYield,
    isDark
  );

  return {
    rows,
    displayCurrency,
    usdToCadRate,
    aaaBondYield: resolvedAaaYield,
    hasMixedCurrencies,
    totalMarketValue,
    totalBookCost,
    hasAnyBookCost,
    costedHoldingCount,
    totalUnrealizedGainLoss,
    totalUnrealizedGainLossPct,
    totalDayChange,
    totalDayChangePct,
    weightedPE,
    weightedPEBubble,
    weightedDividendYield,
    grahamCoveredCount,
    grahamUndervaluedCount,
    grahamCoveredMarketValue,
    grahamTotalIntrinsicValue,
    grahamPortfolioGapPct,
    grahamPortfolioMarginOfSafetyPct,
    grahamPortfolioBadge,
    holdingCount: holdings.length,
    sectorAllocations,
    topWinner,
    topLoser
  };
}

/**
 * Curated Starter Portfolio — showcases diverse sectors, micro logos, and the full
 * low (emerald) → average (gray) → high (crimson) industry P/E bubble spectrum.
 */
export function createSamplePortfolio(): PortfolioHolding[] {
  const seeds: Array<[symbol: string, shares: number, avgCost: number, fallbackPrice: number]> = [
    ['AAPL', 50, 218.65, 242.5],
    ['GOOGL', 80, 178.5, 191.2],
    ['AMZN', 60, 198.4, 214.8],
    ['COST', 15, 885.4, 962.0],
    ['RY.TO', 75, 152.0, 172.4],
    ['T.TO', 400, 22.1, 20.5],
    ['ENB.TO', 200, 51.4, 58.2],
    ['SHOP.TO', 40, 118.0, 148.5],
    ['VFV.TO', 60, 132.5, 148.0],
    ['ABBV', 25, 185.25, 192.4]
  ];

  const now = Date.now();
  return seeds.map(([symbol, shares, avgCost, fallbackPrice], i) => {
    const cat = STK_CATALOG_BY_SYMBOL.get(symbol);
    const name = cat?.name ?? symbol;
    const sector = cat?.sector ?? 'Other';
    return {
      symbol,
      name,
      assetType: inferAssetType({ isEtf: cat?.isEtf, sector, name }),
      currency: inferCurrency(symbol, cat?.currency),
      shares,
      avgCost,
      sector,
      industry: cat?.industry ?? 'General',
      country: cat?.country ?? inferCountryFromSymbol(symbol),
      exchange: cat?.exchange,
      manualPrice: fallbackPrice,
      addedAt: now - (seeds.length - i) * 1000,
      updatedAt: now
    };
  });
}

const STK_VALID_ASSET_TYPES = new Set<AssetType>(['Stock', 'ETF', 'ADR', 'Fund']);

export function serializeHoldings(holdings: readonly PortfolioHolding[]): string {
  return JSON.stringify(holdings);
}

export function deserializeHoldings(raw: string | null): PortfolioHolding[] | null {
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return null;
    const seen = new Set<string>();
    const out: PortfolioHolding[] = [];
    for (const item of parsed) {
      if (out.length >= STK_MAX_HOLDINGS_PER_TAB) break;
      if (
        !item ||
        typeof item.symbol !== 'string' ||
        typeof item.shares !== 'number' ||
        !Number.isFinite(item.shares) ||
        item.shares < STK_MIN_SHARES ||
        item.shares > STK_MAX_SHARES
      ) {
        continue;
      }
      const sym = String(item.symbol).trim().toUpperCase();
      if (!sym || !STK_VALID_SYMBOL_RE.test(sym) || seen.has(sym)) continue;
      seen.add(sym);
      const cat = STK_CATALOG_BY_SYMBOL.get(sym);
      const name = String(item.name || cat?.name || sym);
      const sector = String(item.sector || cat?.sector || 'Other');
      const rawType = typeof item.assetType === 'string' ? (item.assetType as AssetType) : undefined;
      const assetType = rawType && STK_VALID_ASSET_TYPES.has(rawType)
        ? rawType
        : inferAssetType({ isEtf: cat?.isEtf, sector, name });
      out.push({
        symbol: sym,
        name,
        assetType,
        currency: inferCurrency(sym, typeof item.currency === 'string' ? item.currency : undefined),
        shares: Number(item.shares),
        avgCost:
          typeof item.avgCost === 'number' &&
          Number.isFinite(item.avgCost) &&
          item.avgCost > 0 &&
          item.avgCost <= STK_MAX_AVG_COST
            ? item.avgCost
            : null,
        sector,
        industry: String(item.industry || cat?.industry || 'General'),
        country: String(item.country || cat?.country || 'US'),
        exchange: item.exchange ? String(item.exchange) : cat?.exchange,
        manualPrice:
          typeof item.manualPrice === 'number' &&
          Number.isFinite(item.manualPrice) &&
          item.manualPrice > 0 &&
          item.manualPrice <= STK_MAX_AVG_COST
            ? item.manualPrice
            : undefined,
        grahamGrowthRate:
          typeof item.grahamGrowthRate === 'number' &&
          Number.isFinite(item.grahamGrowthRate) &&
          item.grahamGrowthRate >= 0 &&
          item.grahamGrowthRate <= 50
            ? Math.round(item.grahamGrowthRate * 10) / 10
            : undefined,
        addedAt: typeof item.addedAt === 'number' && Number.isFinite(item.addedAt) ? item.addedAt : Date.now(),
        updatedAt: typeof item.updatedAt === 'number' && Number.isFinite(item.updatedAt) ? item.updatedAt : undefined
      });
    }
    return out;
  } catch {
    return null;
  }
}

export function loadHoldingsFromStorage(): PortfolioHolding[] | null {
  try {
    return deserializeHoldings(localStorage.getItem(STK_HOLDINGS_STORAGE_KEY));
  } catch {
    return null;
  }
}

export function saveHoldingsToStorage(holdings: readonly PortfolioHolding[]): void {
  try {
    localStorage.setItem(STK_HOLDINGS_STORAGE_KEY, serializeHoldings(holdings));
  } catch {
    // ignore quota errors
  }
}

function generateTabId(): string {
  return `pt-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
}

export function createPortfolioTab(opts?: {
  id?: string;
  name?: string;
  holdings?: PortfolioHolding[];
  displayCurrency?: DisplayCurrency;
}): PortfolioTab {
  const now = Date.now();
  return {
    id: opts?.id || generateTabId(),
    name: (opts?.name ?? '').trim().slice(0, 32),
    holdings: opts?.holdings ? opts.holdings.map((h) => ({ ...h })) : [],
    displayCurrency: opts?.displayCurrency === 'CAD' ? 'CAD' : 'USD',
    createdAt: now,
    updatedAt: now
  };
}

export function serializeWorkspace(workspace: PortfolioWorkspace): string {
  return JSON.stringify(workspace);
}

export function deserializeWorkspace(raw: string | null): PortfolioWorkspace | null {
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object' || !Array.isArray(parsed.tabs)) return null;

    const tabs: PortfolioTab[] = [];
    const seenIds = new Set<string>();
    for (const item of parsed.tabs) {
      if (!item || typeof item !== 'object') continue;
      const id =
        typeof item.id === 'string' && item.id.trim() && !seenIds.has(item.id.trim())
          ? item.id.trim()
          : generateTabId();
      seenIds.add(id);
      const rawHoldings = Array.isArray(item.holdings)
        ? deserializeHoldings(JSON.stringify(item.holdings)) ?? []
        : [];
      tabs.push({
        id,
        name: typeof item.name === 'string' ? item.name.trim().slice(0, 32) : '',
        holdings: rawHoldings,
        displayCurrency: item.displayCurrency === 'CAD' ? 'CAD' : 'USD',
        createdAt: typeof item.createdAt === 'number' ? item.createdAt : Date.now(),
        updatedAt: typeof item.updatedAt === 'number' ? item.updatedAt : Date.now()
      });
    }

    if (tabs.length === 0) return null;
    const activeId =
      typeof parsed.activeTabId === 'string' && tabs.some((t) => t.id === parsed.activeTabId)
        ? parsed.activeTabId
        : tabs[0].id;

    return {
      version: 1,
      activeTabId: activeId,
      tabs
    };
  } catch {
    return null;
  }
}

/**
 * Loads the multi-tab portfolio workspace from localStorage.
 * Seamlessly migrates legacy single-portfolio storage (`truestock:holdings:v2`) into Tab 1.
 */
export function loadWorkspaceFromStorage(defaultDisplayCurrency: DisplayCurrency = 'USD'): PortfolioWorkspace {
  try {
    const existing = deserializeWorkspace(localStorage.getItem(STK_PORTFOLIOS_STORAGE_KEY));
    if (existing && existing.tabs.length > 0) {
      return existing;
    }
  } catch {
    // ignore storage read errors
  }

  const legacyHoldings = loadHoldingsFromStorage();
  const initialTab = createPortfolioTab({
    id: 'pt-1',
    name: '',
    holdings: legacyHoldings ?? [],
    displayCurrency: defaultDisplayCurrency
  });
  return {
    version: 1,
    activeTabId: initialTab.id,
    tabs: [initialTab]
  };
}

export function saveWorkspaceToStorage(workspace: PortfolioWorkspace): boolean {
  const serializedWs = serializeWorkspace(workspace);
  const active = workspace.tabs.find((t) => t.id === workspace.activeTabId) ?? workspace.tabs[0];
  const serializedHoldings = active ? serializeHoldings(active.holdings) : null;
  const writeOnce = () => {
    localStorage.setItem(STK_PORTFOLIOS_STORAGE_KEY, serializedWs);
    if (serializedHoldings !== null) {
      localStorage.setItem(STK_HOLDINGS_STORAGE_KEY, serializedHoldings);
    }
  };
  try {
    writeOnce();
    return true;
  } catch {
    // Quota recovery: evict disposable quote cache and retry once so user holdings aren't lost
    try {
      localStorage.removeItem('truestock:quoteCache:v2');
      localStorage.removeItem('truestock:quoteCache:v1');
      writeOnce();
      return true;
    } catch {
      return false;
    }
  }
}

function encodeHoldingsCompact(
  holdings: readonly PortfolioHolding[],
  privacyMode: SharePrivacyMode = 'full'
): string {
  return holdings
    .map((h) => {
      const sym = encodeURIComponent(h.symbol.trim().toUpperCase());
      if (privacyMode === 'tickersOnly') {
        return `${sym}:1`;
      }
      if (privacyMode === 'noCost' || h.avgCost === null) {
        return `${sym}:${h.shares}`;
      }
      return `${sym}:${h.shares}:${h.avgCost}`;
    })
    .join(',');
}

function decodeHoldingsCompact(encoded: string): PortfolioHolding[] {
  const entries = encoded.split(',').filter(Boolean);
  if (entries.length === 0) return [];

  const now = Date.now();
  const out: PortfolioHolding[] = [];
  const seen = new Set<string>();
  for (const entry of entries) {
    if (out.length >= STK_MAX_HOLDINGS_PER_TAB) break;
    const [rawSym, rawShares, rawCost] = entry.split(':');
    let symbol = '';
    try {
      symbol = decodeURIComponent(rawSym || '').trim().toUpperCase();
    } catch {
      symbol = (rawSym || '').trim().toUpperCase();
    }
    const shares = rawShares !== undefined && rawShares !== '' ? Number(rawShares) : 1;
    const avgCost = rawCost !== undefined && rawCost !== '' ? Number(rawCost) : null;
    if (
      !symbol ||
      !STK_VALID_SYMBOL_RE.test(symbol) ||
      !Number.isFinite(shares) ||
      shares < STK_MIN_SHARES ||
      shares > STK_MAX_SHARES ||
      seen.has(symbol)
    ) {
      continue;
    }
    seen.add(symbol);
    const cat = STK_CATALOG_BY_SYMBOL.get(symbol);
    const name = cat?.name ?? symbol;
    const sector = cat?.sector ?? 'Other';
    out.push({
      symbol,
      name,
      assetType: inferAssetType({ isEtf: cat?.isEtf, sector, name }),
      currency: inferCurrency(symbol, cat?.currency),
      shares,
      avgCost:
        avgCost !== null && Number.isFinite(avgCost) && avgCost > 0 && avgCost <= STK_MAX_AVG_COST
          ? avgCost
          : null,
      sector,
      industry: cat?.industry ?? 'General',
      country: cat?.country ?? inferCountryFromSymbol(symbol),
      exchange: cat?.exchange,
      addedAt: now,
      updatedAt: now
    });
  }
  return out;
}

function encodeSafeSegment(raw: string): string {
  return encodeURIComponent(raw.trim()).replace(/~/g, '%7E').replace(/\|/g, '%7C');
}

function decodeSafeSegment(raw: string): string {
  try {
    return decodeURIComponent(raw).trim();
  } catch {
    return raw.trim();
  }
}

export interface EncodeShareOptions {
  name?: string;
  displayCurrency?: DisplayCurrency;
  privacyMode?: SharePrivacyMode;
}

/**
 * Compact private URL hash codec for a single portfolio:
 * #p=AAPL:70:218.65,GOOGL:110:178.5[&n=Name][&c=CAD][&m=n|t]
 */
export function encodePortfolioHash(
  holdings: readonly PortfolioHolding[],
  options?: EncodeShareOptions
): string {
  const privacyMode = options?.privacyMode ?? 'full';
  const parts = [`p=${encodeHoldingsCompact(holdings, privacyMode)}`];
  const cleanName = (options?.name ?? '').trim().slice(0, 32);
  if (cleanName) {
    parts.push(`n=${encodeURIComponent(cleanName)}`);
  }
  if (options?.displayCurrency === 'CAD') {
    parts.push('c=CAD');
  }
  if (privacyMode === 'noCost') {
    parts.push('m=n');
  } else if (privacyMode === 'tickersOnly') {
    parts.push('m=t');
  }
  return `#${parts.join('&')}`;
}

/**
 * Compact private URL hash codec for sharing multiple portfolio tabs at once:
 * #ws=1&t=<name>~<USD|CAD>~<holdings>|<name2>~<USD|CAD>~<holdings2>[&m=n|t]
 */
export function encodeWorkspaceHash(
  tabs: ReadonlyArray<Pick<PortfolioTab, 'name' | 'displayCurrency' | 'holdings'>>,
  privacyMode: SharePrivacyMode = 'full'
): string {
  const nonEmpty = tabs.filter((t) => t.holdings.length > 0);
  if (nonEmpty.length === 0) return '';
  if (nonEmpty.length === 1) {
    return encodePortfolioHash(nonEmpty[0].holdings, {
      name: nonEmpty[0].name,
      displayCurrency: nonEmpty[0].displayCurrency,
      privacyMode
    });
  }
  const encodedTabs = nonEmpty
    .map((t) => {
      const segName = encodeSafeSegment(t.name.slice(0, 32));
      const cur = t.displayCurrency === 'CAD' ? 'CAD' : 'USD';
      const h = encodeHoldingsCompact(t.holdings, privacyMode);
      return `${segName}~${cur}~${h}`;
    })
    .join('|');
  const parts = ['ws=1', `t=${encodedTabs}`];
  if (privacyMode === 'noCost') parts.push('m=n');
  else if (privacyMode === 'tickersOnly') parts.push('m=t');
  return `#${parts.join('&')}`;
}

/**
 * Decodes either a single shared portfolio (#p=...) or a multi-tab workspace (#ws=1&t=...).
 */
export function decodeSharedHash(hash: string): SharedPortfolioPayload | null {
  if (!hash) return null;
  const trimmed = hash.replace(/^#/, '');
  if (!trimmed) return null;

  const params = new Map<string, string>();
  for (const segment of trimmed.split('&')) {
    const eq = segment.indexOf('=');
    if (eq > 0) {
      params.set(segment.slice(0, eq), segment.slice(eq + 1));
    }
  }

  const mRaw = params.get('m');
  const privacyMode: SharePrivacyMode =
    mRaw === 't' ? 'tickersOnly' : mRaw === 'n' ? 'noCost' : 'full';

  // Multi-tab workspace share (#ws=1&t=...)
  if (params.get('ws') === '1' && params.has('t')) {
    const rawTabs = (params.get('t') || '').split('|').filter(Boolean);
    const tabs: SharedPortfolioPayload['tabs'] = [];
    for (const chunk of rawTabs) {
      if (tabs.length >= STK_MAX_SHARED_TABS) break;
      const segs = chunk.split('~');
      if (segs.length < 3) continue;
      const name = decodeSafeSegment(segs[0]).slice(0, 32);
      const displayCurrency: DisplayCurrency = segs[1] === 'CAD' ? 'CAD' : 'USD';
      const holdings = decodeHoldingsCompact(segs.slice(2).join('~'));
      if (holdings.length > 0) {
        tabs.push({ name, displayCurrency, holdings });
      }
    }
    if (tabs.length === 0) return null;
    return {
      kind: tabs.length > 1 ? 'workspace' : 'single',
      privacyMode,
      tabs
    };
  }

  // Single portfolio share (#p=...)
  const rawP = params.get('p');
  if (!rawP) return null;
  const holdings = decodeHoldingsCompact(rawP);
  if (holdings.length === 0) return null;

  const name = params.has('n') ? decodeSafeSegment(params.get('n') || '').slice(0, 32) : '';
  const displayCurrency: DisplayCurrency = params.get('c') === 'CAD' ? 'CAD' : 'USD';

  return {
    kind: 'single',
    privacyMode,
    tabs: [{ name, displayCurrency, holdings }]
  };
}

export function decodePortfolioHash(hash: string): PortfolioHolding[] | null {
  const decoded = decodeSharedHash(hash);
  if (!decoded || decoded.tabs.length === 0) return null;
  return decoded.tabs[0].holdings;
}

/**
 * Generates a concise, human-readable text snapshot ready for Messages, WhatsApp, Email, or Slack,
 * strictly respecting the selected privacy mode.
 */
export function formatPortfolioShareText(
  summary: PortfolioSummary,
  options: {
    portfolioLabel: string;
    shareUrl: string;
    privacyMode: SharePrivacyMode;
    extraTabCount?: number;
  }
): string {
  const { portfolioLabel, shareUrl, privacyMode, extraTabCount = 0 } = options;
  const cur = summary.displayCurrency;
  const lines: string[] = [];

  if (extraTabCount > 0) {
    lines.push(
      `True Stock Tracker — ${portfolioLabel} (${summary.holdingCount} ${summary.holdingCount === 1 ? 'holding' : 'holdings'} across ${extraTabCount + 1} tabs)`
    );
  } else {
    lines.push(`True Stock Tracker — ${portfolioLabel} (${summary.holdingCount} ${summary.holdingCount === 1 ? 'holding' : 'holdings'})`);
  }

  if (privacyMode === 'tickersOnly') {
    const picks = summary.rows.map((r) => {
      const peStr = r.trailingPE !== null ? ` (${r.peBubble.label})` : '';
      return `• ${r.holding.symbol} — ${r.holding.name}${peStr}`;
    });
    lines.push(...picks.slice(0, 12));
    if (summary.rows.length > 12) {
      lines.push(`…and ${summary.rows.length - 12} more tickers`);
    }
  } else {
    const valLine = `Market Value: ${formatWithCurrencyCode(stkFormatMoney(summary.totalMarketValue, cur), cur)} · Today ${formatSignedPercent(summary.totalDayChangePct)}`;
    if (privacyMode === 'full' && summary.hasAnyBookCost) {
      lines.push(`${valLine} · Return ${formatSignedPercent(summary.totalUnrealizedGainLossPct)}`);
    } else {
      lines.push(valLine);
    }
    const topRows = summary.rows
      .slice()
      .sort((a, b) => b.marketValueDisplay - a.marketValueDisplay)
      .slice(0, 10);
    for (const r of topRows) {
      const pctPart =
        privacyMode === 'full' && r.unrealizedGainLossPct !== null
          ? ` (${formatSignedPercent(r.unrealizedGainLossPct)})`
          : '';
      lines.push(
        `• ${r.holding.symbol}: ${formatShares(r.holding.shares)} sh · ${formatPercent(r.weightPct, 1)} weight${pctPart}`
      );
    }
    if (summary.rows.length > 10) {
      lines.push(`…and ${summary.rows.length - 10} more positions`);
    }
  }

  lines.push('');
  lines.push(`Open interactive live view: ${shareUrl}`);
  return lines.join('\n');
}

export function exportPortfolioCsv(summary: PortfolioSummary): string {
  const header = [
    'Symbol',
    'Company',
    'Type',
    'Currency',
    'Sector',
    'Industry',
    'Shares',
    'Price',
    'Day Change %',
    'Avg Cost',
    'Market Value (Native)',
    `Market Value (${summary.displayCurrency})`,
    'Book Cost (Native)',
    'Unrealized Gain/Loss (Native)',
    'Unrealized Return %',
    'Portfolio Weight %',
    'Trailing P/E',
    'Industry Benchmark P/E',
    'P/E Relative Valuation',
    'EPS (TTM)',
    'Graham Growth g (%)',
    'AAA Bond Yield Y (%)',
    "Graham's Valuation (Native)",
    'Graham vs Price (%)',
    'Graham Status'
  ];

  const lines = [header.map(csvEscape).join(',')];
  for (const r of summary.rows) {
    const g = r.grahamValuation;
    lines.push(
      [
        r.holding.symbol,
        r.holding.name,
        r.holding.assetType,
        r.nativeCurrency,
        r.holding.sector,
        r.holding.industry,
        r.holding.shares,
        r.price > 0 ? r.price.toFixed(r.price < 1 ? 4 : 2) : '',
        r.quote && r.dayChangeFresh !== false ? r.dayChangePercent.toFixed(2) : '',
        r.holding.avgCost !== null ? r.holding.avgCost.toFixed(4) : '',
        r.marketValue.toFixed(2),
        r.fxRateToDisplay > 0 ? r.marketValueDisplay.toFixed(2) : '',
        r.bookCost !== null ? r.bookCost.toFixed(2) : '',
        r.unrealizedGainLoss !== null ? r.unrealizedGainLoss.toFixed(2) : '',
        r.unrealizedGainLossPct !== null ? r.unrealizedGainLossPct.toFixed(2) : '',
        r.fxRateToDisplay > 0 ? r.weightPct.toFixed(2) : '',
        r.trailingPE !== null ? r.trailingPE.toFixed(2) : '',
        r.peBubble.benchmarkPE.toFixed(1),
        r.peBubble.tierText,
        g.eps !== null ? g.eps.toFixed(2) : '',
        g.intrinsicValue !== null ? g.growthRate.toFixed(1) : '',
        g.intrinsicValue !== null ? g.bondYield.toFixed(2) : '',
        g.intrinsicValue !== null ? g.intrinsicValue.toFixed(2) : '',
        g.upsidePct !== null ? g.upsidePct.toFixed(2) : '',
        g.tierText
      ]
        .map(csvEscape)
        .join(',')
    );
  }
  return lines.join('\r\n');
}
