/**
 * True Stock Tracker — Industry-Relative P/E Valuation & Couture Color Scale
 *
 * Maps any stock's trailing P/E against its GICS Sub-Industry / Sector rough average
 * and computes a smooth continuous perceptual color bubble:
 *   • Low vs Industry      → Rich Emerald Green fading smoothly toward neutral gray
 *   • Average vs Industry  → Refined Architectural Gray
 *   • High vs Industry     → Deep Couture Crimson/Red fading smoothly toward grayish-red
 */

import type { PeBubbleStyle } from './types.js';

/** Rough trailing P/E benchmarks by GICS Sector */
export const STK_SECTOR_PE_BENCHMARKS: Readonly<Record<string, number>> = {
  'Information Technology': 31,
  'Communication Services': 22,
  'Consumer Discretionary': 25,
  'Consumer Staples': 22,
  'Health Care': 23,
  Financials: 15,
  Industrials: 24,
  Energy: 13,
  Materials: 18,
  Utilities: 19,
  'Real Estate': 32,
  ETF: 23,
  Other: 23
};

/** More granular Sub-Industry / Yahoo Industry keyword benchmarks (ordered from most specific to general) */
const STK_INDUSTRY_KEYWORDS: ReadonlyArray<readonly [pattern: RegExp, benchmark: number, label: string]> = [
  // ETFs first so sector words inside ETF labels classify cleanly against their true sector benchmarks
  [/canadian banks.*etf/i, 13, 'Canadian Banks ETF'],
  [/fixed income.*etf|bond.*etf|treasury.*etf|cash.*etf|money market.*etf/i, 20, 'Fixed Income / Cash ETF'],
  [/balanced.*etf|all-in-one.*etf|asset allocation.*etf/i, 21, 'Balanced ETF'],
  [/canadian.*etf/i, 17, 'Canadian Index ETF'],
  [/semiconductor.*etf|tech.*etf|growth.*etf|innovation.*etf|ai.*etf|robotics.*etf/i, 30, 'Growth / Tech ETF'],
  [/dividend.*etf|value.*etf|income.*etf/i, 17, 'Dividend / Value ETF'],
  [/energy.*etf|oil.*etf|gas.*etf/i, 13, 'Energy Sector ETF'],
  [/financial.*etf|bank.*etf|insurance.*etf/i, 15, 'Financials Sector ETF'],
  [/real estate.*etf|reit.*etf/i, 28, 'Real Estate ETF'],
  [/utilit.*etf/i, 19, 'Utilities Sector ETF'],
  [/health\s*care.*etf|biotech.*etf|pharma.*etf/i, 23, 'Health Care Sector ETF'],
  [/industrial.*etf|aerospace.*etf|defense.*etf/i, 24, 'Industrials Sector ETF'],
  [/material.*etf|mining.*etf|gold.*etf|metals.*etf/i, 18, 'Materials Sector ETF'],
  [/consumer staples.*etf/i, 22, 'Consumer Staples ETF'],
  [/consumer discretionary.*etf|retail.*etf/i, 25, 'Consumer Discretionary ETF'],
  [/communication.*etf|telecom.*etf|media.*etf/i, 22, 'Communication Services ETF'],
  [/etf|market index|index fund/i, 23, 'Market Index'],

  // REITs & Real Estate BEFORE telecom / hotel / retail so Telecom Tower REITs & Hotel REITs stay REITs (28x)
  [/reit|real estate/i, 28, 'Real Estate & REITs'],

  // Technology
  [/semiconductor/i, 32, 'Semiconductors'],
  [/software|cloud|saas|cyber/i, 34, 'Software'],
  [/internet content|interactive media|internet services/i, 26, 'Internet & Media'],
  [/technology hardware|consumer electronics|communications equipment|technology distributors/i, 27, 'Tech Hardware'],
  [/it consulting|data processing/i, 25, 'IT Services'],

  // Health Care (qualified "health care distributors" so industrial/tech/food distributors never match)
  [/biotech/i, 26, 'Biotechnology'],
  [/pharma|drug manufacturer/i, 19, 'Pharmaceuticals'],
  [/health care equipment|medical devices|life sciences|diagnostics/i, 30, 'MedTech & Life Sci'],
  [/managed health|health care facilities|health care services|health care distributors/i, 18, 'Health Care Services'],

  // Financials: Capital Markets & Custody/Investment Banks BEFORE generic Banking
  [/capital markets|investment banking|asset management|custody banks|brokerage/i, 18, 'Capital Markets'],
  [/financial exchanges|rating|financial data/i, 29, 'Financial Data & Exch'],
  [/transaction|payment|credit services/i, 26, 'Payments & Fintech'],
  [/consumer finance/i, 12, 'Consumer Finance'],
  [/insurance|reinsurance/i, 14, 'Insurance'],
  [/bank|savings|mortgage finance/i, 13, 'Banking'],

  // Energy (matches both GICS and Yahoo v10 names like "Oil & Gas Integrated" / "Oil & Gas E&P")
  [/oil\s*&\s*gas\s*(integrated|refining|exploration|drilling|e&p)|integrated oil/i, 12.5, 'Oil & Gas'],
  [/oil\s*&\s*gas\s*(storage|midstream|transportation)|midstream|pipeline/i, 16, 'Energy Midstream'],
  [/oil\s*&\s*gas\s*equipment|oil\s*&\s*gas\s*services/i, 17, 'Energy Services'],
  [/uranium|nuclear/i, 32, 'Uranium & Nuclear'],

  // Industrials: Machinery BEFORE agricultural so "Agricultural & Farm Machinery" (DE) stays Industrials (24x)
  [/aerospace|defense/i, 26, 'Aerospace & Defense'],
  [/airline/i, 10, 'Airlines'],
  [/rail|freight|logistics|trucking|cargo|marine/i, 21, 'Transportation'],
  [/machinery|electrical|industrial conglomerate|building products|engineering|environmental|trading companies/i, 24, 'Industrials'],

  // Materials
  [/metals|mining|steel|aluminum|copper|gold|silver/i, 17, 'Metals & Mining'],
  [/chemical|industrial gases|fertilizer/i, 21, 'Chemicals & Ag'],
  [/construction materials|paper|packaging|forest/i, 18, 'Materials & Forest'],

  // Consumer Discretionary & Staples
  [/automobile|auto parts|automotive|tires/i, 15, 'Automotive'],
  [/broadline retail|internet retail|e-commerce/i, 30, 'Broadline Retail'],
  [/consumer staples merchandise|hypermarket|warehouse club|discount store/i, 29, 'Warehouse & Value Retail'],
  [/home improvement|specialty retail|apparel|footwear|luxury/i, 23, 'Specialty Retail'],
  [/restaurant|hotel|resort|cruise|leisure|casino|gaming/i, 24, 'Hospitality & Leisure'],
  [/homebuilding|household durables/i, 13, 'Homebuilding'],
  [/beverage|soft drink|distiller|brewer/i, 23, 'Beverages'],
  [/packaged food|food retail|food distributors|agricultural|tobacco/i, 19, 'Food & Grocery'],
  [/household products|personal care/i, 24, 'Household & Personal'],

  // Utilities & Telecom/Media
  [/electric utilit|multi-utilit|gas utilit|water utilit|regulated electric|regulated gas|regulated water|renewable|power producer/i, 19, 'Utilities'],
  [/telecom|wireless|cable|satellite/i, 14, 'Telecom & Media'],
  [/movies|entertainment|broadcasting|publishing|advertising/i, 22, 'Media & Entertainment']
];

export interface IndustryBenchmark {
  pe: number;
  label: string;
}

export function getIndustryPeBenchmark(sector?: string, industry?: string): IndustryBenchmark {
  const ind = (industry || '').trim();
  const sec = (sector || '').trim();

  if (ind) {
    for (const [pattern, benchmark, label] of STK_INDUSTRY_KEYWORDS) {
      if (pattern.test(ind)) {
        return { pe: benchmark, label };
      }
    }
  }

  if (sec && sec in STK_SECTOR_PE_BENCHMARKS) {
    return { pe: STK_SECTOR_PE_BENCHMARKS[sec], label: sec };
  }

  // Try matching sector name against keywords too (e.g., Yahoo's "Technology" vs GICS "Information Technology")
  if (sec) {
    if (/tech/i.test(sec)) return { pe: 31, label: 'Technology' };
    if (/health/i.test(sec)) return { pe: 23, label: 'Health Care' };
    if (/financ/i.test(sec)) return { pe: 15, label: 'Financials' };
    if (/consumer cyclical|discretionary/i.test(sec)) return { pe: 25, label: 'Consumer Discretionary' };
    if (/consumer defensive|staples/i.test(sec)) return { pe: 22, label: 'Consumer Staples' };
    if (/communicat/i.test(sec)) return { pe: 22, label: 'Communication Services' };
    if (/industr/i.test(sec)) return { pe: 24, label: 'Industrials' };
    if (/energy/i.test(sec)) return { pe: 13, label: 'Energy' };
    if (/basic material|material/i.test(sec)) return { pe: 18, label: 'Materials' };
    if (/utilit/i.test(sec)) return { pe: 19, label: 'Utilities' };
    if (/real estate/i.test(sec)) return { pe: 32, label: 'Real Estate' };
  }

  return { pe: 23, label: 'S&P 500 Avg' };
}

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

/**
 * Computes industry-relative P/E valuation and continuous Couture bubble colors.
 *
 * Color behavior:
 *   - High P/E vs industry -> Rich Crimson Red fading smoothly to muted Grayish-Red near average
 *   - Average P/E vs industry -> Refined Architectural Gray
 *   - Low P/E vs industry -> Deep Couture Emerald Green fading smoothly to muted Grayish-Green near average
 */
export function evaluatePeBubble(
  pe: number | null | undefined,
  sector?: string,
  industry?: string,
  isDark = false
): PeBubbleStyle {
  const bench = getIndustryPeBenchmark(sector, industry);

  // Neutral architectural gray endpoints
  const grayBase: RGB = isDark ? [148, 163, 184] : [92, 101, 115];
  const grayText: RGB = isDark ? [203, 213, 225] : [64, 73, 86];

  if (pe === null || pe === undefined || !Number.isFinite(pe) || pe <= 0) {
    return {
      pe: null,
      label: 'P/E —',
      benchmarkPE: bench.pe,
      benchmarkLabel: bench.label,
      normalizedDelta: 0,
      tier: 'na',
      tierText: 'N/A',
      tooltip:
        sector === 'ETF'
          ? `ETF / Fund · Benchmark P/E ~${bench.pe.toFixed(0)}`
          : `No positive trailing P/E · ${bench.label} avg ~${bench.pe.toFixed(0)}`,
      bgColor: rgba(grayBase, isDark ? 0.14 : 0.11),
      borderColor: rgba(grayBase, isDark ? 0.28 : 0.24),
      textColor: rgb(grayText)
    };
  }

  // Symmetric log2 ratio: 0.5x benchmark -> -1, 1.0x -> 0, 2.0x -> +1
  const logRatio = Math.log2(pe / bench.pe);
  // Soft dead-zone within ±8% so true average sits firmly in architectural gray
  const deadZone = 0.11;
  let signedIntensity = 0;
  if (Math.abs(logRatio) > deadZone) {
    const sign = Math.sign(logRatio);
    const excess = (Math.abs(logRatio) - deadZone) / 0.78;
    signedIntensity = sign * Math.min(1, Math.pow(excess, 0.88));
  }

  const pctDiff = ((pe - bench.pe) / bench.pe) * 100;
  const pctStr =
    Math.abs(pctDiff) < 8
      ? 'near industry avg'
      : pctDiff < 0
      ? `${Math.round(Math.abs(pctDiff))}% below industry avg`
      : `${Math.round(pctDiff)}% above industry avg`;

  let tier: PeBubbleStyle['tier'];
  let tierText: string;
  if (signedIntensity <= -0.45) {
    tier = 'low';
    tierText = 'Low vs Industry';
  } else if (signedIntensity < -0.1) {
    tier = 'below';
    tierText = 'Slightly Below Avg';
  } else if (signedIntensity <= 0.1) {
    tier = 'average';
    tierText = 'Industry Average';
  } else if (signedIntensity < 0.45) {
    tier = 'above';
    tierText = 'Slightly Above Avg';
  } else {
    tier = 'high';
    tierText = 'High vs Industry';
  }

  // Couture emerald (low P/E = attractive value) & Couture crimson (high P/E = rich valuation)
  const lowFill: RGB = isDark ? [52, 211, 153] : [4, 120, 87];
  const lowText: RGB = isDark ? [110, 231, 183] : [3, 84, 63];
  const highFill: RGB = isDark ? [251, 113, 133] : [190, 18, 60];
  const highText: RGB = isDark ? [253, 164, 175] : [159, 18, 57];

  const t = Math.abs(signedIntensity);
  const fillRgb =
    signedIntensity < 0
      ? lerpRgb(grayBase, lowFill, t)
      : signedIntensity > 0
      ? lerpRgb(grayBase, highFill, t)
      : grayBase;

  const textRgb =
    signedIntensity < 0
      ? lerpRgb(grayText, lowText, Math.min(1, t * 1.12))
      : signedIntensity > 0
      ? lerpRgb(grayText, highText, Math.min(1, t * 1.12))
      : grayText;

  const bgAlpha = isDark ? lerp(0.14, 0.22, t) : lerp(0.11, 0.17, t);
  const borderAlpha = isDark ? lerp(0.28, 0.46, t) : lerp(0.24, 0.38, t);

  const formattedPe = pe >= 100 ? pe.toFixed(0) : pe.toFixed(1);

  return {
    pe,
    label: `P/E ${formattedPe}`,
    benchmarkPE: bench.pe,
    benchmarkLabel: bench.label,
    normalizedDelta: signedIntensity,
    tier,
    tierText,
    tooltip: `P/E ${pe.toFixed(2)} vs ${bench.label} avg ~${bench.pe.toFixed(1)} (${pctStr})`,
    bgColor: rgba(fillRgb, bgAlpha),
    borderColor: rgba(fillRgb, borderAlpha),
    textColor: rgb(textRgb)
  };
}

/** Position (4..96%) on the visual low→avg→high P/E spectrum bar */
export function getPeSpectrumPercent(pe: number | null, benchmarkPE: number): number {
  if (pe === null || !Number.isFinite(pe) || pe <= 0 || benchmarkPE <= 0) return 50;
  const logRatio = Math.log2(pe / benchmarkPE);
  const norm = Math.max(-1, Math.min(1, logRatio / 0.95));
  return Math.round((50 + norm * 46) * 10) / 10;
}
