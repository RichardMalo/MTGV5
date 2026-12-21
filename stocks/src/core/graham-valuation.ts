/**
 * True Stock Tracker — Benjamin Graham's Revised Valuation Engine
 *
 * Implements Benjamin Graham's revised intrinsic value formula (The Intelligent Investor):
 *
 *   V = EPS × (8.5 + 2g) × 4.4 ÷ Y
 *
 * Where:
 *   • V   = Intrinsic value per share (stock's native currency)
 *   • EPS = Trailing 12-month earnings per share
 *   • 8.5 = P/E base for a no-growth company
 *   • g   = Reasonably expected 7–10 year annual EPS growth rate (in % points, e.g. 10 for 10%)
 *   • 4.4 = Average yield (%) of AAA corporate bonds in 1962
 *   • Y   = Current yield (%) of AAA corporate bonds (Moody's Seasoned Aaa)
 *
 * Maps Market Price vs Graham's Intrinsic Value onto the same perceptual Couture color scale
 * as Industry-Relative P/E:
 *   • Below Graham Value (Undervalued) → Deep Couture Emerald Green
 *   • Near Graham Value (Fair Value)   → Refined Architectural Gray
 *   • Above Graham Value (Overvalued)  → Deep Couture Crimson Red
 */

import type {
  AssetType,
  GrahamGrowthSource,
  GrahamValuation,
  StockDetail,
  StockQuote
} from './types.js';

/** Benjamin Graham formula constants */
export const STK_GRAHAM_BASE_PE = 8.5;
export const STK_GRAHAM_GROWTH_MULTIPLIER = 2;
export const STK_GRAHAM_BASE_BOND_YIELD = 4.4;

/** Default Moody's Seasoned Aaa Corporate Bond Yield (%) fallback when offline */
export const STK_DEFAULT_AAA_BOND_YIELD = 5.99;

/** Prudent 7–10 year sustainable bounds for auto-estimated growth rate g (%) */
export const STK_GRAHAM_AUTO_GROWTH_MIN = 0;
export const STK_GRAHAM_AUTO_GROWTH_MAX = 20;

/** Allowed user-custom override bounds for g (%) and Y (%) */
export const STK_GRAHAM_CUSTOM_GROWTH_MIN = 0;
export const STK_GRAHAM_CUSTOM_GROWTH_MAX = 50;
export const STK_GRAHAM_YIELD_MIN = 0.5;
export const STK_GRAHAM_YIELD_MAX = 25;

/** Conservative long-term (7–10 yr) expected EPS growth baselines (%) by GICS Sector */
export const STK_SECTOR_GROWTH_BASELINES: Readonly<Record<string, number>> = {
  'Information Technology': 11.0,
  'Communication Services': 9.0,
  'Consumer Discretionary': 9.0,
  'Health Care': 8.0,
  Industrials: 7.5,
  Financials: 7.0,
  'Consumer Staples': 5.5,
  Materials: 5.5,
  'Real Estate': 5.0,
  Energy: 4.5,
  Utilities: 4.5,
  Other: 7.0
};

type RGB = readonly [r: number, g: number, b: number];

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

function lerpRgb(c1: RGB, c2: RGB, t: number): RGB {
  const clamped = Math.max(0, Math.min(1, t));
  return [
    Math.round(lerp(c1[0], c2[0], clamped)),
    Math.round(lerp(c1[1], c2[1], clamped)),
    Math.round(lerp(c1[2], c2[2], clamped))
  ];
}

function rgba(c: RGB, alpha: number): string {
  return `rgba(${c[0]}, ${c[1]}, ${c[2]}, ${alpha.toFixed(3)})`;
}

function rgb(c: RGB): string {
  return `rgb(${c[0]}, ${c[1]}, ${c[2]})`;
}

export function clampAaaBondYield(raw: number | null | undefined): number {
  if (raw === null || raw === undefined || !Number.isFinite(raw)) {
    return STK_DEFAULT_AAA_BOND_YIELD;
  }
  if (raw < STK_GRAHAM_YIELD_MIN || raw > STK_GRAHAM_YIELD_MAX) {
    return STK_DEFAULT_AAA_BOND_YIELD;
  }
  return Math.round(raw * 100) / 100;
}

export function getSectorGrowthBaseline(sector?: string): number {
  const sec = (sector || '').trim();
  if (sec && sec in STK_SECTOR_GROWTH_BASELINES) {
    return STK_SECTOR_GROWTH_BASELINES[sec];
  }
  if (sec) {
    if (/tech/i.test(sec)) return 11.0;
    if (/communicat/i.test(sec)) return 9.0;
    if (/consumer cyclical|discretionary/i.test(sec)) return 9.0;
    if (/health/i.test(sec)) return 8.0;
    if (/industr/i.test(sec)) return 7.5;
    if (/financ/i.test(sec)) return 7.0;
    if (/consumer defensive|staples/i.test(sec)) return 5.5;
    if (/material/i.test(sec)) return 5.5;
    if (/real estate/i.test(sec)) return 5.0;
    if (/energy/i.test(sec)) return 4.5;
    if (/utilit/i.test(sec)) return 4.5;
  }
  return 7.0;
}

/**
 * Pure core equation: V = EPS × (8.5 + 2g) × 4.4 ÷ Y
 */
export function computeGrahamIntrinsicValue(
  eps: number,
  growthRatePct: number,
  aaaBondYieldPct: number
): number | null {
  if (
    !Number.isFinite(eps) ||
    eps <= 0 ||
    !Number.isFinite(growthRatePct) ||
    !Number.isFinite(aaaBondYieldPct) ||
    aaaBondYieldPct <= 0
  ) {
    return null;
  }
  const peMultiple = STK_GRAHAM_BASE_PE + STK_GRAHAM_GROWTH_MULTIPLIER * growthRatePct;
  if (peMultiple <= 0) return null;
  const value = (eps * peMultiple * STK_GRAHAM_BASE_BOND_YIELD) / aaaBondYieldPct;
  return Number.isFinite(value) && value > 0 ? value : null;
}

export interface GrahamInput {
  price: number;
  currency?: string;
  assetType?: AssetType;
  sector?: string;
  quote?: StockQuote | null;
  detail?: StockDetail | null;
  /** Optional per-stock user override for expected annual growth rate g (%) */
  customGrowthRate?: number | null;
  /** Current AAA corporate bond yield Y (%) */
  aaaBondYield: number;
  isDark?: boolean;
}

interface ResolvedEps {
  eps: number | null;
  reason: GrahamValuation['reason'];
}

function resolveGrahamEps(input: GrahamInput): ResolvedEps {
  const { assetType, sector, quote, detail, price } = input;
  if (assetType === 'ETF' || assetType === 'Fund' || sector === 'ETF') {
    return { eps: null, reason: 'etf' };
  }

  const explicitEps =
    detail?.epsTTM !== null && detail?.epsTTM !== undefined && Number.isFinite(detail.epsTTM)
      ? detail.epsTTM
      : quote?.epsTTM !== null && quote?.epsTTM !== undefined && Number.isFinite(quote.epsTTM)
      ? quote.epsTTM
      : null;

  const trailingPE =
    detail?.trailingPE !== null && detail?.trailingPE !== undefined && detail.trailingPE > 0
      ? detail.trailingPE
      : quote?.trailingPE !== null && quote?.trailingPE !== undefined && quote.trailingPE > 0
      ? quote.trailingPE
      : null;

  const impliedEps = price > 0 && trailingPE !== null ? price / trailingPE : null;
  const listingCur =
    input.currency === 'GBp' || input.currency === 'GBX'
      ? 'GBP'
      : input.currency === 'ZAc'
        ? 'ZAR'
        : input.currency === 'ILA'
          ? 'ILS'
          : (input.currency || quote?.currency || detail?.currency || '').toUpperCase();
  const rawFinCur = (detail?.financialCurrency || quote?.financialCurrency || '').trim();
  const finCur =
    rawFinCur === 'GBp' || rawFinCur === 'GBX'
      ? 'GBP'
      : rawFinCur === 'ZAc'
        ? 'ZAR'
        : rawFinCur === 'ILA'
          ? 'ILS'
          : rawFinCur.toUpperCase();
  const hasExplicitCurrencyMismatch = Boolean(finCur && listingCur && finCur !== listingCur);

  if (explicitEps !== null) {
    if (explicitEps <= 0) {
      return { eps: explicitEps, reason: 'negative-eps' };
    }
    // Currency-mismatch guard: when ADR/dual-listed financialCurrency differs from listing currency
    // (including EUR/CHF/GBP/CAD within ±8–35% of USD) OR ratio diverges widely, align EPS to price / trailingPE.
    if (impliedEps !== null && impliedEps > 0) {
      const ratio = explicitEps / impliedEps;
      if (hasExplicitCurrencyMismatch || ratio > 1.35 || ratio < 0.74) {
        return { eps: impliedEps, reason: 'ok' };
      }
    }
    return { eps: explicitEps, reason: 'ok' };
  }

  if (impliedEps !== null && impliedEps > 0) {
    return { eps: impliedEps, reason: 'ok' };
  }

  return { eps: null, reason: 'no-eps' };
}

interface ResolvedGrowth {
  growthRate: number;
  rawGrowthRate: number | null;
  growthWasCapped: boolean;
  growthSource: GrahamGrowthSource;
  growthSourceLabel: string;
}

function clampAutoGrowth(
  raw: number,
  source: GrahamGrowthSource,
  label: string
): ResolvedGrowth {
  const clamped = Math.max(STK_GRAHAM_AUTO_GROWTH_MIN, Math.min(STK_GRAHAM_AUTO_GROWTH_MAX, raw));
  const rounded = Math.round(clamped * 10) / 10;
  const rawRounded = Math.round(raw * 10) / 10;
  return {
    growthRate: rounded,
    rawGrowthRate: rawRounded,
    growthWasCapped: raw > STK_GRAHAM_AUTO_GROWTH_MAX + 0.05 || raw < STK_GRAHAM_AUTO_GROWTH_MIN - 0.05,
    growthSource: source,
    growthSourceLabel: label
  };
}

export function resolveGrahamGrowthRate(input: GrahamInput): ResolvedGrowth {
  const { customGrowthRate, quote, detail, sector } = input;

  // 0. User custom per-stock growth rate override
  if (
    customGrowthRate !== null &&
    customGrowthRate !== undefined &&
    Number.isFinite(customGrowthRate) &&
    customGrowthRate >= STK_GRAHAM_CUSTOM_GROWTH_MIN
  ) {
    const capped = Math.min(STK_GRAHAM_CUSTOM_GROWTH_MAX, customGrowthRate);
    return {
      growthRate: Math.round(capped * 10) / 10,
      rawGrowthRate: Math.round(customGrowthRate * 10) / 10,
      growthWasCapped: customGrowthRate > STK_GRAHAM_CUSTOM_GROWTH_MAX,
      growthSource: 'custom',
      growthSourceLabel: 'Custom'
    };
  }

  // 1. Live 5-year Wall Street consensus EPS growth (Yahoo v10 earningsTrend +5y)
  if (
    detail?.epsGrowth5y !== null &&
    detail?.epsGrowth5y !== undefined &&
    Number.isFinite(detail.epsGrowth5y)
  ) {
    return clampAutoGrowth(detail.epsGrowth5y, 'consensus-5y', '5Y Consensus');
  }

  // 2a-i. Live Yahoo v10 earningsTrend +1y analyst growth (currency-free consensus-to-consensus)
  if (
    detail?.epsGrowthNextYear !== null &&
    detail?.epsGrowthNextYear !== undefined &&
    Number.isFinite(detail.epsGrowthNextYear)
  ) {
    return clampAutoGrowth(detail.epsGrowthNextYear, 'forward-eps', 'Forward EPS Est.');
  }

  // Detect foreign reporting currency mismatch where Yahoo v7 returns `epsCurrentYear` in financialCurrency
  // (e.g. DKK for NVO, USD for SHEL.L/AZN.L) while `epsForward` / `trailingPE` / `forwardPE` are in listing currency.
  const normCur = (raw: string | null | undefined): string => {
    const s = (raw || '').trim();
    if (s === 'GBp' || s === 'GBX') return 'GBP';
    if (s === 'ZAc') return 'ZAR';
    if (s === 'ILA') return 'ILS';
    return s.toUpperCase();
  };
  const listingCur = normCur(input.currency || quote?.currency || detail?.currency);
  const finCur = normCur(detail?.financialCurrency || quote?.financialCurrency);
  const hasForeignFinCur = Boolean(finCur && listingCur && finCur !== listingCur);

  const tPe = detail?.trailingPE ?? quote?.trailingPE ?? null;
  const fPe = detail?.forwardPE ?? quote?.forwardPE ?? null;
  const peImpliedPct = tPe !== null && fPe !== null && tPe > 0 && fPe > 0 ? (tPe / fPe - 1) * 100 : null;
  const epsTtm = detail?.epsTTM ?? quote?.epsTTM ?? null;

  // 2a-ii. Analyst Next-FY Forward EPS Growth (keep both EPS inputs from Yahoo v7 quote source, guarded for foreign FX)
  const quoteEpsFwd = quote?.epsForward ?? null;
  const epsCurYr = quote?.epsCurrentYear ?? null;
  const epsFwd = detail?.epsForward ?? quote?.epsForward ?? null;
  const pairedEpsFwd = quoteEpsFwd ?? epsFwd;

  const isEpsCurYrForeignDistorted = (): boolean => {
    if (!hasForeignFinCur || epsCurYr === null || pairedEpsFwd === null) return false;
    const curImpliedPct = ((pairedEpsFwd - epsCurYr) / epsCurYr) * 100;
    if (epsTtm !== null && epsTtm > 0 && (epsCurYr / epsTtm > 1.4 || epsCurYr / epsTtm < 0.6)) {
      return true;
    }
    if (peImpliedPct !== null && peImpliedPct >= 0 && curImpliedPct < -5) {
      return true;
    }
    return false;
  };

  if (
    pairedEpsFwd !== null &&
    epsCurYr !== null &&
    Number.isFinite(pairedEpsFwd) &&
    Number.isFinite(epsCurYr) &&
    epsCurYr > 0 &&
    !isEpsCurYrForeignDistorted()
  ) {
    const fwdPct = ((pairedEpsFwd - epsCurYr) / epsCurYr) * 100;
    return clampAutoGrowth(fwdPct, 'forward-eps', 'Forward EPS Est.');
  }

  // 2b. Forward vs Trailing P/E implied EPS growth: (trailingPE / forwardPE - 1) × 100 (currency-invariant)
  if (peImpliedPct !== null) {
    return clampAutoGrowth(peImpliedPct, 'forward-eps', 'Forward P/E Est.');
  }

  // 2c. Direct Forward EPS vs TTM EPS (only when a true next-FY epsForward is explicitly provided)
  if (epsFwd !== null && epsTtm !== null && Number.isFinite(epsFwd) && Number.isFinite(epsTtm) && epsTtm > 0) {
    const ttmFwdPct = ((epsFwd - epsTtm) / epsTtm) * 100;
    return clampAutoGrowth(ttmFwdPct, 'forward-eps', 'Forward EPS Est.');
  }

  // 3. Historical 5-year annualized diluted EPS CAGR (TradingView Tier 2 static feed — aligns with Graham's multi-year g)
  const hist5y = quote?.epsGrowth5yHistorical ?? detail?.epsGrowth5yHistorical ?? null;
  if (hist5y !== null && Number.isFinite(hist5y)) {
    return clampAutoGrowth(hist5y, 'historical-5y', '5Y EPS CAGR');
  }

  // 4. Trailing Revenue Growth (smooth top-line growth from Yahoo v10 / TradingView CORS feed)
  const revGrowth = detail?.revenueGrowth ?? quote?.revenueGrowth ?? null;
  if (revGrowth !== null && Number.isFinite(revGrowth)) {
    return clampAutoGrowth(revGrowth, 'revenue-growth', 'Revenue Growth');
  }

  // 5. Conservative GICS Sector long-term growth baseline
  const base = getSectorGrowthBaseline(sector);
  return {
    growthRate: base,
    rawGrowthRate: base,
    growthWasCapped: false,
    growthSource: 'sector-baseline',
    growthSourceLabel: 'Sector Baseline'
  };
}

function buildPerceptualColors(
  signedIntensity: number,
  isDark: boolean
): { bgColor: string; borderColor: string; textColor: string } {
  const grayBase: RGB = isDark ? [148, 163, 184] : [92, 101, 115];
  const grayText: RGB = isDark ? [203, 213, 225] : [64, 73, 86];
  const underFill: RGB = isDark ? [52, 211, 153] : [4, 120, 87];
  const underText: RGB = isDark ? [110, 231, 183] : [3, 84, 63];
  const overFill: RGB = isDark ? [251, 113, 133] : [190, 18, 60];
  const overText: RGB = isDark ? [253, 164, 175] : [159, 18, 57];

  const t = Math.abs(signedIntensity);
  const fillRgb =
    signedIntensity < 0
      ? lerpRgb(grayBase, underFill, t)
      : signedIntensity > 0
      ? lerpRgb(grayBase, overFill, t)
      : grayBase;

  const textRgb =
    signedIntensity < 0
      ? lerpRgb(grayText, underText, Math.min(1, t * 1.12))
      : signedIntensity > 0
      ? lerpRgb(grayText, overText, Math.min(1, t * 1.12))
      : grayText;

  const bgAlpha = isDark ? lerp(0.14, 0.22, t) : lerp(0.11, 0.17, t);
  const borderAlpha = isDark ? lerp(0.28, 0.46, t) : lerp(0.24, 0.38, t);

  return {
    bgColor: rgba(fillRgb, bgAlpha),
    borderColor: rgba(fillRgb, borderAlpha),
    textColor: rgb(textRgb)
  };
}

function classifyPriceVsIntrinsic(
  price: number,
  intrinsicValue: number,
  isDark: boolean
): {
  normalizedDelta: number;
  tier: GrahamValuation['tier'];
  tierText: string;
  bgColor: string;
  borderColor: string;
  textColor: string;
} {
  // Symmetric log2 ratio: Price = 0.5× Graham -> -1 (emerald), 1.0× -> 0 (gray), 2.0× -> +1 (crimson)
  const logRatio = Math.log2(price / intrinsicValue);
  // Soft dead-zone within ±10% so fair value sits cleanly in architectural gray
  const deadZone = 0.14;
  let signedIntensity = 0;
  if (Math.abs(logRatio) > deadZone) {
    const sign = Math.sign(logRatio);
    const excess = (Math.abs(logRatio) - deadZone) / 0.86;
    signedIntensity = sign * Math.min(1, Math.pow(excess, 0.88));
  }

  let tier: GrahamValuation['tier'];
  let tierText: string;
  if (signedIntensity <= -0.22) {
    tier = 'undervalued';
    tierText = 'Undervalued';
  } else if (signedIntensity < -0.05) {
    tier = 'discount';
    tierText = 'Modest Discount';
  } else if (signedIntensity <= 0.05) {
    tier = 'fair';
    tierText = 'Fair Value';
  } else if (signedIntensity < 0.22) {
    tier = 'premium';
    tierText = 'Modest Premium';
  } else {
    tier = 'overvalued';
    tierText = 'Overvalued';
  }

  return {
    normalizedDelta: signedIntensity,
    tier,
    tierText,
    ...buildPerceptualColors(signedIntensity, isDark)
  };
}

function formatCompactSignedPct(pct: number): string {
  const rounded = Math.round(pct);
  if (rounded === 0) return '0%';
  const sign = rounded > 0 ? '+' : '−';
  const abs = Math.abs(rounded);
  return `${sign}${abs > 999 ? '999+' : abs}%`;
}

/**
 * Evaluates Benjamin Graham's Revised Valuation for a single stock holding.
 */
export function evaluateGrahamValuation(input: GrahamInput): GrahamValuation {
  const isDark = Boolean(input.isDark);
  const bondYield = clampAaaBondYield(input.aaaBondYield);
  const growth = resolveGrahamGrowthRate(input);
  const { eps, reason } = resolveGrahamEps(input);
  const neutralColors = buildPerceptualColors(0, isDark);

  if (reason !== 'ok' || eps === null || eps <= 0) {
    const tooltip =
      reason === 'etf'
        ? "Graham's Valuation applies to individual stocks with positive EPS (not ETFs / Funds)"
        : reason === 'negative-eps'
        ? `Negative TTM EPS (${eps !== null ? eps.toFixed(2) : '—'}) — Graham's formula requires positive earnings`
        : "TTM EPS unavailable — Graham's Valuation requires positive earnings";

    return {
      intrinsicValue: null,
      eps,
      growthRate: growth.growthRate,
      rawGrowthRate: growth.rawGrowthRate,
      growthWasCapped: growth.growthWasCapped,
      growthSource: growth.growthSource,
      growthSourceLabel: growth.growthSourceLabel,
      bondYield,
      price: input.price,
      upsidePct: null,
      marginOfSafetyPct: null,
      priceToGraham: null,
      normalizedDelta: 0,
      tier: 'na',
      tierText: 'N/A',
      badgeLabel: '—',
      reason,
      tooltip,
      ...neutralColors
    };
  }

  const intrinsicValue = computeGrahamIntrinsicValue(eps, growth.growthRate, bondYield);
  if (intrinsicValue === null) {
    return {
      intrinsicValue: null,
      eps,
      growthRate: growth.growthRate,
      rawGrowthRate: growth.rawGrowthRate,
      growthWasCapped: growth.growthWasCapped,
      growthSource: growth.growthSource,
      growthSourceLabel: growth.growthSourceLabel,
      bondYield,
      price: input.price,
      upsidePct: null,
      marginOfSafetyPct: null,
      priceToGraham: null,
      normalizedDelta: 0,
      tier: 'na',
      tierText: 'N/A',
      badgeLabel: '—',
      reason: 'invalid-yield',
      tooltip: "Unable to compute Graham's Valuation with current inputs",
      ...neutralColors
    };
  }

  const hasPrice = Number.isFinite(input.price) && input.price > 0;
  const upsidePct = hasPrice ? ((intrinsicValue - input.price) / input.price) * 100 : null;
  const marginOfSafetyPct = hasPrice ? ((intrinsicValue - input.price) / intrinsicValue) * 100 : null;
  const priceToGraham = hasPrice ? input.price / intrinsicValue : null;

  const visual = hasPrice
    ? classifyPriceVsIntrinsic(input.price, intrinsicValue, isDark)
    : {
        normalizedDelta: 0,
        tier: 'fair' as const,
        tierText: 'Intrinsic Value',
        ...neutralColors
      };

  const isSubUnitCur =
    input.currency === 'GBp' || input.currency === 'GBX' || input.currency === 'ZAc' || input.currency === 'ILA';
  const subUnitScale = isSubUnitCur ? 0.01 : 1;
  const displayIntrinsic = intrinsicValue * subUnitScale;
  const displayEps = eps * subUnitScale;
  const badgeLabel = upsidePct !== null ? formatCompactSignedPct(upsidePct) : '—';
  const curCode =
    input.currency === 'GBp' || input.currency === 'GBX'
      ? 'GBP'
      : input.currency === 'ZAc'
        ? 'ZAR'
        : input.currency === 'ILA'
          ? 'ILS'
          : (input.currency || 'USD').toUpperCase();
  const curPrefix =
    curCode === 'GBP'
      ? '£'
      : curCode === 'EUR'
      ? '€'
      : curCode === 'JPY' || curCode === 'CNY'
      ? '¥'
      : curCode === 'CHF'
      ? 'CHF '
      : curCode === 'HKD'
      ? 'HK$'
      : curCode === 'CAD'
      ? 'CA$'
      : curCode === 'AUD'
      ? 'A$'
      : curCode === 'ZAR'
      ? 'R'
      : curCode === 'ILS'
      ? '₪'
      : '$';
  const cappedNote =
    growth.growthWasCapped && growth.rawGrowthRate !== null
      ? ` (${growth.rawGrowthRate < growth.growthRate ? 'floored' : 'capped'} from ${growth.rawGrowthRate < 0 ? '−' : ''}${Math.abs(growth.rawGrowthRate).toFixed(1)}%)`
      : growth.growthWasCapped
      ? ' (capped)'
      : '';
  const tooltip = `Graham's Valuation: ${curPrefix}${displayIntrinsic.toFixed(2)} = ${curPrefix}${displayEps.toFixed(2)} × (8.5 + 2 × ${growth.growthRate.toFixed(1)}%) × 4.4 ÷ ${bondYield.toFixed(2)}% · g: ${growth.growthSourceLabel}${cappedNote} · ${visual.tierText}`;

  return {
    intrinsicValue,
    eps,
    growthRate: growth.growthRate,
    rawGrowthRate: growth.rawGrowthRate,
    growthWasCapped: growth.growthWasCapped,
    growthSource: growth.growthSource,
    growthSourceLabel: growth.growthSourceLabel,
    bondYield,
    price: input.price,
    upsidePct,
    marginOfSafetyPct,
    priceToGraham,
    normalizedDelta: visual.normalizedDelta,
    tier: visual.tier,
    tierText: visual.tierText,
    badgeLabel,
    reason: 'ok',
    tooltip,
    bgColor: visual.bgColor,
    borderColor: visual.borderColor,
    textColor: visual.textColor
  };
}

/**
 * Evaluates aggregate portfolio-level Graham's Valuation badge styling.
 */
export function evaluatePortfolioGrahamBadge(
  totalIntrinsicValue: number,
  coveredMarketValue: number,
  coveredCount: number,
  aaaBondYield: number,
  isDark = false
): {
  label: string;
  tierText: string;
  tooltip: string;
  bgColor: string;
  borderColor: string;
  textColor: string;
} {
  if (coveredCount <= 0 || coveredMarketValue <= 0 || totalIntrinsicValue <= 0) {
    const neutral = buildPerceptualColors(0, isDark);
    return {
      label: 'Graham —',
      tierText: 'N/A',
      tooltip: `V = EPS × (8.5 + 2g) × 4.4 ÷ Y (AAA yield ${aaaBondYield.toFixed(2)}%)`,
      ...neutral
    };
  }

  const gapPct = ((totalIntrinsicValue - coveredMarketValue) / coveredMarketValue) * 100;
  const visual = classifyPriceVsIntrinsic(coveredMarketValue, totalIntrinsicValue, isDark);
  const label = `${formatCompactSignedPct(gapPct)} ${visual.tier === 'fair' ? 'Fair' : gapPct >= 0 ? 'Under' : 'Over'}`;

  return {
    label,
    tierText: visual.tierText,
    tooltip: `Aggregate Graham's Valuation across ${coveredCount} covered ${coveredCount === 1 ? 'stock' : 'stocks'} (${formatCompactSignedPct(gapPct)} vs market price · AAA yield ${aaaBondYield.toFixed(2)}%)`,
    bgColor: visual.bgColor,
    borderColor: visual.borderColor,
    textColor: visual.textColor
  };
}

/**
 * Position (4..96%) on the visual Undervalued ← Fair Value → Overvalued spectrum bar
 * (Left = cheap/undervalued, Center = Price == Graham, Right = expensive/overvalued).
 */
export function getGrahamSpectrumPercent(price: number, intrinsicValue: number | null): number {
  if (
    intrinsicValue === null ||
    !Number.isFinite(intrinsicValue) ||
    intrinsicValue <= 0 ||
    !Number.isFinite(price) ||
    price <= 0
  ) {
    return 50;
  }
  const logRatio = Math.log2(price / intrinsicValue);
  const norm = Math.max(-1, Math.min(1, logRatio / 1.0));
  return Math.round((50 + norm * 46) * 10) / 10;
}
