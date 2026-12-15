/**
 * True Stock Tracker — Core Domain Types
 */

export type StkThemeLevel = 1 | 2 | 3 | 4 | 5;

export type ScreenMode = 'portfolio' | 'manage';

export type SortColumn =
  | 'symbol'
  | 'pe'
  | 'shares'
  | 'price'
  | 'avgCost'
  | 'marketValue'
  | 'bookCost'
  | 'gainLoss'
  | 'gainLossPct'
  | 'weight';

export type SortDirection = 'asc' | 'desc';

export type ChartRange = '1d' | '5d' | '1mo' | '3mo' | '6mo' | 'ytd' | '1y' | '3y' | '5y' | 'max';

export type ChartStyle = 'line' | 'area' | 'candle';

export type DisplayCurrency = 'USD' | 'CAD';

export type SharePrivacyMode = 'full' | 'noCost' | 'tickersOnly';

/** A single continuously-saved portfolio tab (e.g. Tab 1, 2, 3, 4, 5...) */
export interface PortfolioTab {
  id: string;
  /** Optional custom title (empty string renders clean ordinal number: 1, 2, 3...) */
  name: string;
  holdings: PortfolioHolding[];
  displayCurrency: DisplayCurrency;
  createdAt: number;
  updatedAt: number;
}

/** Multi-tab portfolio workspace persisted privately in localStorage */
export interface PortfolioWorkspace {
  version: 1;
  activeTabId: string;
  tabs: PortfolioTab[];
}

/** Decoded shared portfolio or multi-tab workspace loaded from a share link */
export interface SharedPortfolioPayload {
  kind: 'single' | 'workspace';
  privacyMode: SharePrivacyMode;
  tabs: Array<{
    name: string;
    displayCurrency: DisplayCurrency;
    holdings: PortfolioHolding[];
  }>;
}

export interface StockCatalogEntry {
  symbol: string;
  name: string;
  sector: string;
  industry: string;
  country: string;
  exchange?: string;
  currency: 'USD' | 'CAD';
  isSp500: boolean;
  isTsx?: boolean;
  isEtf?: boolean;
  /** Paired US/CA ticker for dual-listed North American companies (e.g. T.TO <-> TU) */
  dualSymbol?: string;
}

export type AssetType = 'Stock' | 'ETF' | 'ADR' | 'Fund';

/** A single stock holding persisted privately in localStorage */
export interface PortfolioHolding {
  symbol: string;
  name: string;
  assetType: AssetType;
  currency: string;
  shares: number;
  /** Optional average cost per share (in the stock's native trading currency); null if user tracks value without cost basis */
  avgCost: number | null;
  sector: string;
  industry: string;
  country: string;
  exchange?: string;
  /** Optional user-entered or last-known fallback price if offline */
  manualPrice?: number;
  addedAt: number;
  updatedAt?: number;
}

/** Live or cached market quote returned by Yahoo Finance */
export interface StockQuote {
  symbol: string;
  name: string;
  exchange: string;
  currency: string;
  price: number;
  previousClose: number | null;
  open: number | null;
  dayChange: number;
  dayChangePercent: number;
  dayHigh: number | null;
  dayLow: number | null;
  fiftyTwoWeekHigh: number | null;
  fiftyTwoWeekLow: number | null;
  volume: number | null;
  averageVolume: number | null;
  marketCap: number | null;
  trailingPE: number | null;
  forwardPE: number | null;
  epsTTM: number | null;
  dividendYield: number | null;
  priceToBook: number | null;
  bid: number | null;
  bidSize: number | null;
  ask: number | null;
  askSize: number | null;
  marketTime: number | null;
  fetchedAt: number;
}

/** Analyst ratings breakdown from Yahoo Finance recommendationTrend */
export interface AnalystConsensus {
  strongBuy: number;
  buy: number;
  hold: number;
  sell: number;
  strongSell: number;
  total: number;
  overallLabel: string;
  /** 0 = strong sell .. 1 = strong buy */
  score: number;
  targetMeanPrice: number | null;
  targetHighPrice: number | null;
  targetLowPrice: number | null;
}

/** Expanded stock fundamentals & profile loaded lazily on row expansion */
export interface StockDetail {
  symbol: string;
  longName: string;
  exchange: string;
  currency: string;
  sector: string;
  industry: string;
  website: string | null;
  summary: string | null;
  trailingPE: number | null;
  forwardPE: number | null;
  pegRatio: number | null;
  epsTTM: number | null;
  priceToBook: number | null;
  priceToSales: number | null;
  marketCap: number | null;
  enterpriseValue: number | null;
  dividendYield: number | null;
  dividendRate: number | null;
  beta: number | null;
  profitMargins: number | null;
  operatingMargins: number | null;
  returnOnEquity: number | null;
  revenueGrowth: number | null;
  totalRevenue: number | null;
  fiftyTwoWeekHigh: number | null;
  fiftyTwoWeekLow: number | null;
  open: number | null;
  previousClose: number | null;
  dayHigh: number | null;
  dayLow: number | null;
  volume: number | null;
  averageVolume: number | null;
  bid: number | null;
  bidSize: number | null;
  ask: number | null;
  askSize: number | null;
  analyst: AnalystConsensus | null;
  fetchedAt: number;
}

export interface ChartPoint {
  time: number; // unix seconds
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
}

export interface StockChartSeries {
  symbol: string;
  range: ChartRange;
  interval: string;
  currency: string;
  previousClose: number | null;
  points: ChartPoint[];
  fetchedAt: number;
}

/** Industry-relative P/E valuation classification & dynamic bubble colors */
export interface PeBubbleStyle {
  pe: number | null;
  label: string;
  benchmarkPE: number;
  benchmarkLabel: string;
  /** -1 = very low vs industry, 0 = average, +1 = very high vs industry */
  normalizedDelta: number;
  tier: 'low' | 'below' | 'average' | 'above' | 'high' | 'na';
  tierText: string;
  tooltip: string;
  bgColor: string;
  borderColor: string;
  textColor: string;
}

/** Computed row ready for portfolio table rendering */
export interface HoldingValuation {
  holding: PortfolioHolding;
  quote: StockQuote | null;
  nativeCurrency: string;
  /** FX multiplier from nativeCurrency -> displayCurrency */
  fxRateToDisplay: number;
  price: number;
  priceSource: 'live' | 'cached' | 'manual' | 'none';
  dayChange: number;
  dayChangePercent: number;
  dayGainLoss: number;
  dayGainLossDisplay: number;
  marketValue: number;
  marketValueDisplay: number;
  bookCost: number | null;
  bookCostDisplay: number | null;
  unrealizedGainLoss: number | null;
  unrealizedGainLossDisplay: number | null;
  unrealizedGainLossPct: number | null;
  weightPct: number;
  trailingPE: number | null;
  peBubble: PeBubbleStyle;
}

export interface SectorAllocation {
  sector: string;
  marketValue: number;
  weightPct: number;
  color: string;
}

export interface PortfolioSummary {
  rows: HoldingValuation[];
  displayCurrency: DisplayCurrency;
  usdToCadRate: number;
  hasMixedCurrencies: boolean;
  totalMarketValue: number;
  totalBookCost: number;
  hasAnyBookCost: boolean;
  totalUnrealizedGainLoss: number;
  totalUnrealizedGainLossPct: number;
  totalDayChange: number;
  totalDayChangePct: number;
  weightedPE: number | null;
  weightedPEBubble: PeBubbleStyle;
  weightedDividendYield: number | null;
  holdingCount: number;
  sectorAllocations: SectorAllocation[];
  topWinner: HoldingValuation | null;
  topLoser: HoldingValuation | null;
}

export interface SearchSuggestion {
  symbol: string;
  name: string;
  sector: string;
  industry: string;
  country: string;
  exchange?: string;
  currency?: string;
  isSp500: boolean;
  isTsx?: boolean;
  isEtf?: boolean;
  dualSymbol?: string;
  source: 'catalog' | 'yahoo';
  inPortfolio: boolean;
}
