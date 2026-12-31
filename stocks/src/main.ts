/**
 * True Stock Tracker — Atelier Portfolio & Market Valuation Application Controller
 */

import type {
  ChartRange,
  ChartStyle,
  DisplayCurrency,
  HoldingValuation,
  PortfolioHolding,
  PortfolioSummary,
  PortfolioTab,
  ScreenMode,
  SearchSuggestion,
  SharedPortfolioPayload,
  SharePrivacyMode,
  SortColumn,
  SortDirection,
  StockChartSeries,
  StockDetail,
  StockQuote,
  StkThemeLevel
} from './core/types.js';
import {
  STK_MAX_AVG_COST,
  STK_MAX_SHARES,
  STK_MIN_SHARES,
  STK_PORTFOLIOS_STORAGE_KEY,
  computePortfolioSummary,
  createPortfolioTab,
  createSamplePortfolio,
  decodeSharedHash,
  encodePortfolioHash,
  encodeWorkspaceHash,
  exportPortfolioCsv,
  formatPortfolioShareText,
  inferAssetType,
  inferCountryFromSymbol,
  inferCurrency,
  loadWorkspaceFromStorage,
  mergeHoldingsForSummary,
  mutateHoldings,
  normalizeGicsSector,
  removeHolding,
  restoreTabHoldingsSnapshot,
  saveWorkspaceToStorage,
  updateHoldingGrahamGrowthRate,
  type PositionActionMode
} from './core/portfolio.js';
import {
  STK_FX_SYMBOL_USDCAD,
  clearMarketCaches,
  fetchAaaBondYield,
  fetchLiveQuotes,
  fetchMultiCurrencyFxRates,
  fetchStockChart,
  fetchStockDetail,
  getApiBase,
  getCachedFxRatesToUsd,
  getLogoCandidates,
  loadCachedAaaBondYield,
  loadCachedQuotes,
  loadCachedUsdCadRate,
  saveCachedQuotes,
  saveCachedUsdCadRate,
  searchRemoteSymbols,
  setApiBaseOverride
} from './core/market-api.js';
import {
  getInlinePrefillHint,
  mergeSearchSuggestions,
  searchLocalCatalog
} from './core/catalog-search.js';
import { evaluatePeBubble, getPeSpectrumPercent } from './core/pe-valuation.js';
import {
  STK_DEFAULT_AAA_BOND_YIELD,
  STK_GRAHAM_CUSTOM_GROWTH_MAX,
  STK_GRAHAM_CUSTOM_GROWTH_MIN,
  STK_GRAHAM_YIELD_MAX,
  STK_GRAHAM_YIELD_MIN,
  clampAaaBondYield,
  evaluateGrahamValuation,
  getGrahamSpectrumPercent
} from './core/graham-valuation.js';
import {
  STK_ISO_CURRENCY_CODE_RE,
  addQuickShareQty,
  countryFlag,
  currencySymbolPrefix,
  stkEscapeHtml,
  formatAvgCost,
  stkFormatCompactMoney,
  formatCompactNumber,
  formatMarketTimestamp,
  stkFormatMoney,
  formatPercent,
  formatPrice,
  normalizeStkDecimalComma,
  formatShares,
  stkFormatSignedMoney,
  formatSignedPercent,
  formatTimeShort,
  formatWithCurrencyCode,
  majorCurrencyCode,
  parseNumericInput
} from './core/format.js';
import { STK_CANADIAN_COUNT, STK_CATALOG_BY_SYMBOL, STK_US_LISTED_COUNT } from './data/stock-catalog.js';
import { StockChartInstance } from './charts/stock-chart.js';

const STK_THEME_KEY = 'atelier:theme';
const STK_LEGACY_THEME_KEY = 'truestock:theme';
const STK_LAYOUT_KEY = 'atelier:layout';
const STK_LEGACY_LAYOUT_KEY = 'truestock:layout';

const STK_THEME_SCALE_META: Record<StkThemeLevel, { label: string; polarity: 'light' | 'dark'; themeColor: string }> = {
  1: { label: '1 · Alabaster', polarity: 'light', themeColor: '#f8f9fa' },
  2: { label: '2 · Pietra', polarity: 'light', themeColor: '#ccced2' },
  3: { label: '3 · Argilla', polarity: 'light', themeColor: '#9ca0a8' },
  4: { label: '4 · Graphite', polarity: 'dark', themeColor: '#303542' },
  5: { label: '5 · Obsidian', polarity: 'dark', themeColor: '#090b10' }
};

const STK_AUTO_REFRESH_SECONDS = 30;
const STK_AUTO_REFRESH_STORAGE_KEY = 'truestock:autoRefresh';
const STK_PREFS_STORAGE_KEY = 'truestock:prefs:v1';

export interface SavedUiPrefs {
  sortBy?: SortColumn;
  sortDir?: SortDirection;
  expandedRange?: ChartRange;
  expandedChartStyle?: ChartStyle;
  costEntryMode?: 'perShare' | 'total';
  displayCurrency?: DisplayCurrency;
  customAaaYield?: number | null;
}

const STK_VALID_SORT_COLUMNS = new Set<SortColumn>([
  'symbol',
  'pe',
  'graham',
  'shares',
  'price',
  'avgCost',
  'marketValue',
  'bookCost',
  'gainLoss',
  'gainLossPct',
  'weight'
]);

const STK_VALID_CHART_RANGES = new Set<ChartRange>([
  '1d',
  '5d',
  '1mo',
  '3mo',
  '6mo',
  'ytd',
  '1y',
  '3y',
  '5y',
  'max'
]);

const STK_VALID_CHART_STYLES = new Set<ChartStyle>(['line', 'area', 'candle']);

export function parseStoredUiPrefs(raw: string | null): SavedUiPrefs {
  if (!raw) return {};
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {};
    const obj = parsed as Record<string, unknown>;
    const out: SavedUiPrefs = {};
    if (typeof obj.sortBy === 'string' && STK_VALID_SORT_COLUMNS.has(obj.sortBy as SortColumn)) {
      out.sortBy = obj.sortBy as SortColumn;
    }
    if (obj.sortDir === 'asc' || obj.sortDir === 'desc') {
      out.sortDir = obj.sortDir;
    }
    if (typeof obj.expandedRange === 'string' && STK_VALID_CHART_RANGES.has(obj.expandedRange as ChartRange)) {
      out.expandedRange = obj.expandedRange as ChartRange;
    }
    if (
      typeof obj.expandedChartStyle === 'string' &&
      STK_VALID_CHART_STYLES.has(obj.expandedChartStyle as ChartStyle)
    ) {
      out.expandedChartStyle = obj.expandedChartStyle as ChartStyle;
    }
    if (obj.costEntryMode === 'perShare' || obj.costEntryMode === 'total') {
      out.costEntryMode = obj.costEntryMode;
    }
    if (obj.displayCurrency === 'USD' || obj.displayCurrency === 'CAD') {
      out.displayCurrency = obj.displayCurrency;
    }
    if (
      typeof obj.customAaaYield === 'number' &&
      Number.isFinite(obj.customAaaYield) &&
      obj.customAaaYield >= STK_GRAHAM_YIELD_MIN &&
      obj.customAaaYield <= STK_GRAHAM_YIELD_MAX
    ) {
      out.customAaaYield = Math.round(obj.customAaaYield * 100) / 100;
    } else if (obj.customAaaYield === null) {
      out.customAaaYield = null;
    }
    return out;
  } catch {
    return {};
  }
}

export function loadUiPrefs(): SavedUiPrefs {
  try {
    return parseStoredUiPrefs(localStorage.getItem(STK_PREFS_STORAGE_KEY));
  } catch {
    return {};
  }
}

function saveUiPrefs(): void {
  try {
    const prefs: SavedUiPrefs = {
      sortBy: stkState.sortBy,
      sortDir: stkState.sortDir,
      expandedRange: stkState.expandedRange,
      expandedChartStyle: stkState.expandedChartStyle,
      costEntryMode: stkState.costEntryMode,
      displayCurrency: stkState.displayCurrency,
      customAaaYield: stkState.customAaaYield
    };
    localStorage.setItem(STK_PREFS_STORAGE_KEY, JSON.stringify(prefs));
  } catch {
    // ignore storage quota errors
  }
}

interface AppState {
  screen: ScreenMode;
  tabs: PortfolioTab[];
  activeTabId: string;
  sharedPreview: {
    payload: SharedPortfolioPayload;
    activePreviewIdx: number;
  } | null;
  tabEditMode: 'none' | 'rename' | 'delete';
  shareModalOpen: boolean;
  shareScope: 'current' | 'all';
  sharePrivacy: SharePrivacyMode;
  holdings: PortfolioHolding[];
  quotes: Map<string, StockQuote>;
  details: Map<string, StockDetail>;
  prevPrices: Map<string, number>;
  displayCurrency: DisplayCurrency;
  usdToCadRate: number;
  liveAaaYield: number;
  liveAaaYieldDate: string | null;
  liveAaaYieldSource: string;
  liveAaaYieldFetchedAt: number;
  customAaaYield: number | null;
  sortBy: SortColumn;
  sortDir: SortDirection;
  filterQuery: string;
  sectorFilter: string | null;
  expandedSymbol: string | null;
  expandedRange: ChartRange;
  expandedChartStyle: ChartStyle;
  expandedInfoTab: 'quote' | 'fundamentals';
  expandedSeries: StockChartSeries | null;
  expandedDetail: StockDetail | null;
  expandedLoadingChart: boolean;
  expandedLoadingDetail: boolean;
  expandedError: string | null;
  autoRefresh: boolean;
  countdown: number;
  isRefreshing: boolean;
  lastUpdatedAt: number | null;
  lastUpdatedIsLive: boolean;
  lastFeedSource: string;
  lastFeedError: string | null;
  // Screen 2 (Composer) state
  selectedSuggestion: SearchSuggestion | null;
  selectedQuote: StockQuote | null;
  selectedQuoteStatus: 'idle' | 'loading' | 'loaded' | 'unavailable';
  composerMode: PositionActionMode;
  costEntryMode: 'perShare' | 'total';
  suggestions: SearchSuggestion[];
  activeSuggestionIdx: number;
  dropdownOpen: boolean;
}

const stkInitialEmptyTab = createPortfolioTab({ id: 'pt-1' });

const stkState: AppState = {
  screen: 'portfolio',
  tabs: [stkInitialEmptyTab],
  activeTabId: stkInitialEmptyTab.id,
  sharedPreview: null,
  tabEditMode: 'none',
  shareModalOpen: false,
  shareScope: 'current',
  sharePrivacy: 'full',
  holdings: [],
  quotes: new Map(),
  details: new Map(),
  prevPrices: new Map(),
  displayCurrency: 'USD',
  usdToCadRate: 1.4,
  liveAaaYield: STK_DEFAULT_AAA_BOND_YIELD,
  liveAaaYieldDate: null,
  liveAaaYieldSource: 'default',
  liveAaaYieldFetchedAt: 0,
  customAaaYield: null,
  sortBy: 'marketValue',
  sortDir: 'desc',
  filterQuery: '',
  sectorFilter: null,
  expandedSymbol: null,
  expandedRange: '1mo',
  expandedChartStyle: 'area',
  expandedInfoTab: 'quote',
  expandedSeries: null,
  expandedDetail: null,
  expandedLoadingChart: false,
  expandedLoadingDetail: false,
  expandedError: null,
  autoRefresh: true,
  countdown: STK_AUTO_REFRESH_SECONDS,
  isRefreshing: false,
  lastUpdatedAt: null,
  lastUpdatedIsLive: false,
  lastFeedSource: '',
  lastFeedError: null,
  selectedSuggestion: null,
  selectedQuote: null,
  selectedQuoteStatus: 'idle',
  composerMode: 'add',
  costEntryMode: 'perShare',
  suggestions: [],
  activeSuggestionIdx: -1,
  dropdownOpen: false
};

let stkActiveChartInstance: StockChartInstance | null = null;
let stkIsPrinting = false;
let stkChartReqSeq = 0;
let stkDetailReqSeq = 0;
let stkCountdownTimer: number | null = null;
let stkToastTimer: number | null = null;
let stkSavePulseTimer: number | null = null;
let stkCopyBtnTimer: number | null = null;
let stkRemoteSearchTimer: number | null = null;
let stkLatestRemoteSearchToken = 0;

/* =========================================================================
   DOM Helper & Logo Builder
   ========================================================================= */

function stkEl<T extends HTMLElement = HTMLElement>(id: string): T {
  return document.getElementById(id) as T;
}

function isDarkTheme(): boolean {
  if (stkIsPrinting) return false;
  return document.documentElement.getAttribute('data-theme') === 'dark';
}

function getEffectiveAaaYield(): number {
  return clampAaaBondYield(stkState.customAaaYield ?? stkState.liveAaaYield);
}

let stkAaaYieldInFlight = false;

async function refreshAaaBondYield(force = false): Promise<void> {
  if (stkAaaYieldInFlight) return;
  const ageMs = Date.now() - stkState.liveAaaYieldFetchedAt;
  if (!force && stkState.liveAaaYieldFetchedAt > 0 && ageMs < 60 * 60_000) {
    return;
  }
  stkAaaYieldInFlight = true;
  try {
    const res = await fetchAaaBondYield();
    const changed =
      Math.abs(res.yield - stkState.liveAaaYield) > 0.001 ||
      res.source !== stkState.liveAaaYieldSource;
    stkState.liveAaaYield = res.yield;
    stkState.liveAaaYieldDate = res.date;
    stkState.liveAaaYieldSource = res.source;
    stkState.liveAaaYieldFetchedAt = res.fetchedAt || Date.now();
    syncAaaYieldUI();
    if (changed && stkState.customAaaYield === null) {
      renderAll();
    }
  } catch {
    // Keep cached or default Moody's AAA yield cleanly
  } finally {
    stkAaaYieldInFlight = false;
  }
}

function syncAaaYieldUI(): void {
  const effectiveY = getEffectiveAaaYield();
  const isCustom = stkState.customAaaYield !== null;

  const pillVal = document.getElementById('out-aaa-yield-pill');
  if (pillVal) pillVal.textContent = `${effectiveY.toFixed(2)}%`;

  const pillBtn = document.getElementById('btn-graham-yield');
  if (pillBtn) pillBtn.classList.toggle('is-custom', isCustom);

  const srcEl = document.getElementById('out-aaa-yield-source');
  if (srcEl) {
    if (isCustom) {
      srcEl.textContent = 'Custom Y';
    } else if (stkState.liveAaaYieldSource === 'fred-daaa') {
      srcEl.textContent = stkState.liveAaaYieldDate
        ? `FRED AAA · ${stkState.liveAaaYieldDate}`
        : 'FRED Moody’s AAA';
    } else if (stkState.liveAaaYieldSource === 'tv-us20y-spread') {
      srcEl.textContent = 'Est. AAA (20Y+65bp)';
    } else if (stkState.liveAaaYieldSource === 'cached') {
      srcEl.textContent = stkState.liveAaaYieldDate
        ? `Cached AAA · ${stkState.liveAaaYieldDate}`
        : 'Cached AAA';
    } else {
      srcEl.textContent = 'Fallback Benchmark';
    }
  }

  const hintEl = document.getElementById('out-aaa-yield-hint');
  if (hintEl) {
    const baseYieldLabel =
      stkState.liveAaaYieldSource === 'fred-daaa'
        ? 'Live FRED AAA'
        : stkState.liveAaaYieldSource === 'tv-us20y-spread'
          ? 'Est. AAA (20Y+65bp)'
          : stkState.liveAaaYieldSource === 'cached'
            ? 'Cached AAA'
            : 'Fallback AAA';
    hintEl.textContent = isCustom
      ? `${baseYieldLabel}: ${stkState.liveAaaYield.toFixed(2)}% · 4.4% = 1962 baseline`
      : '4.4% = 1962 baseline · click any row to tune g%';
  }

  const resetBtn = document.getElementById('btn-aaa-yield-reset');
  if (resetBtn) resetBtn.hidden = !isCustom;
}

function stkShowToast(message: string, undoAction?: () => void): void {
  const el = stkEl('toast');
  el.textContent = '';
  const span = document.createElement('span');
  span.textContent = message;
  el.appendChild(span);
  if (undoAction) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'toast-undo-btn';
    btn.textContent = 'Undo';
    btn.addEventListener('click', () => {
      el.hidden = true;
      if (stkToastTimer !== null) window.clearTimeout(stkToastTimer);
      undoAction();
    });
    el.appendChild(btn);
  }
  el.hidden = false;
  if (stkToastTimer !== null) window.clearTimeout(stkToastTimer);
  stkToastTimer = window.setTimeout(() => {
    el.hidden = true;
  }, undoAction ? 5500 : 2600);
}

/**
 * Generates HTML for a circular micro-logo badge with cascading multi-CDN fallback
 * and an atelier monogram fallback if all CDNs miss.
 */
function renderMicroLogoHtml(symbol: string, size: 'md' | 'sm' = 'md'): string {
  const sym = symbol.trim().toUpperCase();
  const candidates = getLogoCandidates(sym);
  const first = candidates[0];
  const rest = candidates
    .slice(1)
    .map((c) => `${c.fit}:${c.cors ? '1' : '0'}:${c.url}`)
    .join('|');
  const monogram = stkEscapeHtml(sym.replace(/[^A-Z0-9]/g, '').slice(0, 3) || '?');
  const cls = size === 'sm' ? 'micro-logo micro-logo-sm' : 'micro-logo';
  return `<span class="${cls}${first.fit === 'cover' ? ' is-cover' : ''}" data-logo-sym="${stkEscapeHtml(sym)}" data-monogram="${monogram}">
    <img
      src="${stkEscapeHtml(first.url)}"
      alt=""
      loading="lazy"
      decoding="async"
      ${first.cors ? 'crossorigin="anonymous"' : ''}
      data-fallbacks="${stkEscapeHtml(rest)}"
      data-fallback-idx="0"
    />
  </span>`;
}

/**
 * Delegated image handlers:
 * - On error: smoothly cascade nvstly -> parqet -> fmp -> atelier monogram
 * - On load: for transparent contain logos (e.g. FMP), inspect average brightness
 *   so white-on-transparent logos automatically receive an obsidian plate instead of vanishing on white.
 */
function bindLogoErrorFallback(): void {
  document.addEventListener(
    'error',
    (ev) => {
      const target = ev.target;
      if (!(target instanceof HTMLImageElement)) return;
      const parent = target.closest('.micro-logo');
      if (!parent) return;
      const fallbacks = (target.dataset.fallbacks || '').split('|').filter(Boolean);
      const idx = Number(target.dataset.fallbackIdx || '0');
      if (idx < fallbacks.length) {
        const entry = fallbacks[idx];
        const firstSep = entry.indexOf(':');
        const secondSep = entry.indexOf(':', firstSep + 1);
        const fit = entry.slice(0, firstSep);
        const cors = entry.slice(firstSep + 1, secondSep) === '1';
        const nextUrl = entry.slice(secondSep + 1);
        target.dataset.fallbackIdx = String(idx + 1);
        parent.classList.toggle('is-cover', fit === 'cover');
        parent.classList.remove('is-dark-plate');
        if (cors) target.setAttribute('crossorigin', 'anonymous');
        else target.removeAttribute('crossorigin');
        target.src = nextUrl;
      } else {
        target.remove();
        parent.classList.remove('is-cover');
        parent.classList.add('is-monogram');
        parent.textContent = parent.getAttribute('data-monogram') || '•';
      }
    },
    true
  );

  const logoPlateCache = new Map<string, boolean>();
  document.addEventListener(
    'load',
    (ev) => {
      const target = ev.target;
      if (!(target instanceof HTMLImageElement)) return;
      const parent = target.closest('.micro-logo');
      if (!parent || !target.hasAttribute('crossorigin')) return;
      const cacheKey = target.currentSrc || target.src;
      if (cacheKey && logoPlateCache.has(cacheKey)) {
        if (logoPlateCache.get(cacheKey)) parent.classList.add('is-dark-plate');
        return;
      }
      try {
        const canvas = document.createElement('canvas');
        canvas.width = 20;
        canvas.height = 20;
        const ctx = canvas.getContext('2d');
        if (!ctx) return;
        ctx.drawImage(target, 0, 0, 20, 20);
        const data = ctx.getImageData(0, 0, 20, 20).data;
        let opaqueCount = 0;
        let brightPixels = 0;
        let lumSum = 0;
        for (let i = 0; i < data.length; i += 4) {
          if (data[i + 3] > 50) {
            opaqueCount++;
            const lum = 0.299 * data[i] + 0.587 * data[i + 1] + 0.114 * data[i + 2];
            lumSum += lum;
            if (lum > 218) brightPixels++;
          }
        }
        if (opaqueCount > 0) {
          const avgLum = lumSum / opaqueCount;
          const brightRatio = brightPixels / opaqueCount;
          // Auto-apply deep obsidian circular plate whenever artwork has predominantly white/silver glyphs
          // (e.g. white Apple, white AbbVie ring, white Amazon "a" + orange smile)
          const needsDarkPlate = avgLum > 198 || brightRatio > 0.45;
          if (cacheKey) logoPlateCache.set(cacheKey, needsDarkPlate);
          if (needsDarkPlate) {
            parent.classList.add('is-dark-plate');
          }
        }
      } catch {
        // ignore cross-origin tainted canvases
      }
    },
    true
  );
}

function renderPeBubbleHtml(
  pe: number | null,
  sector: string,
  industry: string,
  small = false
): string {
  const b = evaluatePeBubble(pe, sector, industry, isDarkTheme());
  const cls = small ? 'pe-bubble pe-bubble-sm' : 'pe-bubble';
  return `<span class="${cls}" title="${stkEscapeHtml(b.tooltip)}" style="background:${b.bgColor};border-color:${b.borderColor};color:${b.textColor}">${stkEscapeHtml(b.label)}</span>`;
}

function highlightMatch(text: string, query: string): string {
  const safe = stkEscapeHtml(text);
  const q = query.trim();
  if (!q) return safe;
  const idx = text.toLowerCase().indexOf(q.toLowerCase());
  if (idx < 0) return safe;
  return (
    stkEscapeHtml(text.slice(0, idx)) +
    `<mark class="ac-match">${stkEscapeHtml(text.slice(idx, idx + q.length))}</mark>` +
    stkEscapeHtml(text.slice(idx + q.length))
  );
}

/* =========================================================================
   Theme (5-Scale Luminance), Suite Switcher & Wide Layout
   ========================================================================= */

function stkParseStoredThemeLevel(raw: string | null): StkThemeLevel | null {
  if (raw === '1' || raw === '2' || raw === '3' || raw === '4' || raw === '5') {
    return Number(raw) as StkThemeLevel;
  }
  if (raw === 'dark') return 5;
  if (raw === 'light') return 2;
  return null;
}

function stkGetStoredThemeLevel(): StkThemeLevel | null {
  try {
    return (
      stkParseStoredThemeLevel(localStorage.getItem(STK_THEME_KEY)) ??
      stkParseStoredThemeLevel(localStorage.getItem(STK_LEGACY_THEME_KEY))
    );
  } catch {
    return null;
  }
}

function stkGetSystemDefaultThemeLevel(): StkThemeLevel {
  return window.matchMedia?.('(prefers-color-scheme: dark)').matches ? 5 : 2;
}

function getThemeLevel(): StkThemeLevel {
  const raw = document.documentElement.getAttribute('data-theme-level');
  const parsed = stkParseStoredThemeLevel(raw);
  if (parsed !== null) return parsed;
  return isDarkTheme() ? 5 : 2;
}

function stkSyncThemeColorMeta(): void {
  const level = getThemeLevel();
  const color = STK_THEME_SCALE_META[level].themeColor;
  const metas = document.querySelectorAll<HTMLMetaElement>('meta[name="theme-color"]');
  if (metas.length === 0) return;
  metas.forEach((meta) => {
    meta.removeAttribute('media');
    meta.setAttribute('content', color);
  });
}

function stkSetThemePopoverLabel(lvl: StkThemeLevel): void {
  stkEl('theme-popover-label').textContent = STK_THEME_SCALE_META[lvl].label;
}

function stkSyncThemePickerUI(): void {
  const active = getThemeLevel();
  stkSetThemePopoverLabel(active);
  document.querySelectorAll<HTMLButtonElement>('.theme-dot[data-theme-opt]').forEach((btn) => {
    const opt = Number(btn.dataset.themeOpt) as StkThemeLevel;
    const isActive = opt === active;
    btn.classList.toggle('active', isActive);
    btn.setAttribute('aria-checked', String(isActive));
    btn.tabIndex = isActive ? 0 : -1;
  });
}

function stkApplyThemeLevel(lvl: StkThemeLevel, persist = true): void {
  const meta = STK_THEME_SCALE_META[lvl];
  document.documentElement.setAttribute('data-theme-level', String(lvl));
  document.documentElement.setAttribute('data-theme', meta.polarity);

  if (persist) {
    try {
      localStorage.setItem(STK_THEME_KEY, String(lvl));
      localStorage.removeItem(STK_LEGACY_THEME_KEY);
    } catch {
      // ignore
    }
  }

  stkSyncThemeColorMeta();
  stkSyncThemePickerUI();
  renderAll();
  stkActiveChartInstance?.redraw();
}

function stkAddMqlListener(mql: MediaQueryList | null, handler: () => void): void {
  if (!mql) return;
  if (typeof mql.addEventListener === 'function') {
    mql.addEventListener('change', handler);
  } else if (typeof mql.addListener === 'function') {
    mql.addListener(handler);
  }
}

function setupHeaderControls(): void {
  // Suite Switcher
  const switcher = stkEl('brand-switcher');
  const trigger = stkEl('brand-trigger');
  const suiteBtn = stkEl('btn-suite-menu');
  const suitePopover = stkEl('suite-popover');

  // Theme Popover
  const themeControl = stkEl('theme-control');
  const themeBtn = stkEl('btn-theme');
  const themePopover = stkEl('theme-popover');
  const themeScale = stkEl('theme-scale');

  const setThemeOpen = (open: boolean, options?: { focusActive?: boolean; returnFocus?: boolean }) => {
    themePopover.hidden = !open;
    themeBtn.setAttribute('aria-expanded', String(open));
    if (open) {
      switcher.classList.remove('is-open');
      suitePopover.hidden = true;
      suiteBtn.setAttribute('aria-expanded', 'false');
      stkSyncThemePickerUI();
      if (options?.focusActive) {
        themePopover.querySelector<HTMLButtonElement>('.theme-dot.active')?.focus();
      }
    } else if (options?.returnFocus) {
      themeBtn.focus();
    }
  };

  const setSuiteOpen = (open: boolean, options?: { focusFirst?: boolean; returnFocus?: boolean }) => {
    switcher.classList.toggle('is-open', open);
    suitePopover.hidden = !open;
    suiteBtn.setAttribute('aria-expanded', String(open));
    if (open) {
      setThemeOpen(false);
      if (options?.focusFirst) {
        const targetItem =
          suitePopover.querySelector<HTMLElement>('[data-suite-link]') ??
          suitePopover.querySelector<HTMLElement>('.suite-item');
        targetItem?.focus();
      }
    } else if (options?.returnFocus) {
      suiteBtn.focus();
    }
  };

  trigger.addEventListener('click', (e) => {
    e.stopPropagation();
    setSuiteOpen(suitePopover.hidden);
  });

  suiteBtn.addEventListener('keydown', (e) => {
    if (e.key === 'ArrowDown' || e.key === 'Enter' || e.key === ' ') {
      if (suitePopover.hidden) {
        e.preventDefault();
        setSuiteOpen(true, { focusFirst: true });
      }
    }
  });

  const suiteItems = Array.from(suitePopover.querySelectorAll<HTMLElement>('.suite-item'));
  suitePopover.addEventListener('keydown', (e) => {
    const idx = suiteItems.indexOf(document.activeElement as HTMLElement);
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      suiteItems[(idx + 1 + suiteItems.length) % suiteItems.length]?.focus();
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      suiteItems[(idx - 1 + suiteItems.length) % suiteItems.length]?.focus();
    } else if (e.key === 'Home') {
      e.preventDefault();
      suiteItems[0]?.focus();
    } else if (e.key === 'End') {
      e.preventDefault();
      suiteItems[suiteItems.length - 1]?.focus();
    } else if (e.key === 'Escape') {
      e.preventDefault();
      setSuiteOpen(false, { returnFocus: true });
    }
  });

  suitePopover.querySelector<HTMLElement>('[data-suite-current]')?.addEventListener('click', () => {
    setSuiteOpen(false, { returnFocus: true });
  });

  suitePopover.querySelectorAll<HTMLAnchorElement>('[data-suite-link]').forEach((link) => {
    link.addEventListener('click', () => {
      if (document.activeElement instanceof HTMLElement && document.activeElement !== link) {
        document.activeElement.blur();
      }
      if (!stkState.sharedPreview) {
        saveWorkspaceNow(false);
      }
      saveUiPrefs();
      setSuiteOpen(false);
    });
  });

  themeBtn.addEventListener('click', (e) => {
    e.stopPropagation();
    setThemeOpen(themePopover.hidden);
  });

  themeBtn.addEventListener('keydown', (e) => {
    if (e.key === 'ArrowDown' || e.key === 'Enter' || e.key === ' ') {
      if (themePopover.hidden) {
        e.preventDefault();
        setThemeOpen(true, { focusActive: true });
      }
    }
  });

  const dots = Array.from(themeScale.querySelectorAll<HTMLButtonElement>('.theme-dot[data-theme-opt]'));
  dots.forEach((btn) => {
    const lvl = Number(btn.dataset.themeOpt) as StkThemeLevel;
    btn.addEventListener('click', () => {
      stkApplyThemeLevel(lvl, true);
    });
    btn.addEventListener('mouseenter', () => stkSetThemePopoverLabel(lvl));
    btn.addEventListener('focus', () => stkSetThemePopoverLabel(lvl));
  });

  themeScale.addEventListener('mouseleave', () => stkSetThemePopoverLabel(getThemeLevel()));

  themeScale.addEventListener('keydown', (e) => {
    const cur = getThemeLevel();
    let next: StkThemeLevel | null = null;
    if (e.key === 'ArrowRight' || e.key === 'ArrowUp') {
      next = (cur === 5 ? 1 : cur + 1) as StkThemeLevel;
    } else if (e.key === 'ArrowLeft' || e.key === 'ArrowDown') {
      next = (cur === 1 ? 5 : cur - 1) as StkThemeLevel;
    } else if (e.key === 'Home') {
      next = 1;
    } else if (e.key === 'End') {
      next = 5;
    } else if (e.key >= '1' && e.key <= '5') {
      next = Number(e.key) as StkThemeLevel;
    } else if (e.key === 'Escape') {
      e.preventDefault();
      setThemeOpen(false, { returnFocus: true });
      return;
    }
    if (next !== null) {
      e.preventDefault();
      stkApplyThemeLevel(next, true);
      themeScale.querySelector<HTMLButtonElement>(`.theme-dot[data-theme-opt="${next}"]`)?.focus();
    }
  });

  switcher.addEventListener('focusout', (e) => {
    const next = e.relatedTarget as Node | null;
    if (!suitePopover.hidden && next && !switcher.contains(next)) {
      setSuiteOpen(false);
    }
  });

  themeControl.addEventListener('focusout', (e) => {
    const next = e.relatedTarget as Node | null;
    if (!themePopover.hidden && next && !themeControl.contains(next)) {
      setThemeOpen(false);
    }
  });

  document.addEventListener('click', (e) => {
    const target = e.target as Node;
    if (!suitePopover.hidden && !switcher.contains(target)) setSuiteOpen(false);
    if (!themePopover.hidden && !themeControl.contains(target)) setThemeOpen(false);
  });

  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      if (!suitePopover.hidden) setSuiteOpen(false, { returnFocus: true });
      if (!themePopover.hidden) setThemeOpen(false, { returnFocus: true });
    }
  });

  // Wide Studio Layout Toggle
  const wideBtn = stkEl<HTMLButtonElement>('btn-layout-wide');
  const syncWideBtn = () => {
    const wide = document.documentElement.getAttribute('data-layout') === 'wide';
    wideBtn.setAttribute('aria-pressed', String(wide));
    const label = wide ? 'Switch to standard layout' : 'Switch to wide studio layout';
    wideBtn.title = label;
    wideBtn.setAttribute('aria-label', label);
  };
  try {
    const savedLayout = localStorage.getItem(STK_LAYOUT_KEY) || localStorage.getItem(STK_LEGACY_LAYOUT_KEY);
    if (savedLayout === 'wide') {
      document.documentElement.setAttribute('data-layout', 'wide');
    } else if (savedLayout === 'standard') {
      document.documentElement.removeAttribute('data-layout');
    }
  } catch {
    // ignore
  }
  syncWideBtn();

  wideBtn.addEventListener('click', () => {
    const wide = document.documentElement.getAttribute('data-layout') === 'wide';
    const nextWide = !wide;
    if (nextWide) {
      document.documentElement.setAttribute('data-layout', 'wide');
    } else {
      document.documentElement.removeAttribute('data-layout');
    }
    try {
      localStorage.setItem(STK_LAYOUT_KEY, nextWide ? 'wide' : 'standard');
      localStorage.removeItem(STK_LEGACY_LAYOUT_KEY);
    } catch {
      // ignore
    }
    syncWideBtn();
    window.setTimeout(() => stkActiveChartInstance?.redraw(), 260);
  });

  // Print Statement + light-mode canvas/bubble re-render for crisp printing from Dark Mode
  const enterPrintMode = () => {
    if (stkIsPrinting) return;
    stkIsPrinting = true;
    document.documentElement.setAttribute('data-printing', 'true');
    renderPortfolioScreen(false);
    stkActiveChartInstance?.redraw();
  };
  const exitPrintMode = () => {
    if (!stkIsPrinting) return;
    stkIsPrinting = false;
    document.documentElement.removeAttribute('data-printing');
    renderPortfolioScreen(false);
    stkActiveChartInstance?.redraw();
  };
  window.addEventListener('beforeprint', enterPrintMode);
  window.addEventListener('afterprint', exitPrintMode);
  window.addEventListener('focus', () => {
    if (stkIsPrinting && !window.matchMedia?.('print')?.matches) {
      exitPrintMode();
    }
  });
  const printMql = window.matchMedia?.('print') ?? null;
  stkAddMqlListener(printMql, () => {
    if (printMql?.matches) enterPrintMode();
    else exitPrintMode();
  });

  stkEl('btn-print').addEventListener('click', () => {
    enterPrintMode();
    window.print();
  });

  // Share Portfolio Modal
  stkEl('btn-share').addEventListener('click', () => {
    openShareModal();
  });

  // Header Refresh Button
  stkEl('btn-refresh-header').addEventListener('click', () => {
    void refreshPortfolioQuotes(true);
  });

  // Initialize theme + live OS scheme listener when user has not manually chosen a tone
  const initialLevel = stkGetStoredThemeLevel() ?? stkGetSystemDefaultThemeLevel();
  document.documentElement.setAttribute('data-theme-level', String(initialLevel));
  document.documentElement.setAttribute('data-theme', STK_THEME_SCALE_META[initialLevel].polarity);
  stkSyncThemeColorMeta();
  stkSyncThemePickerUI();
  const darkMql = window.matchMedia?.('(prefers-color-scheme: dark)') ?? null;
  stkAddMqlListener(darkMql, () => {
    if (stkGetStoredThemeLevel() !== null) return;
    stkApplyThemeLevel(stkGetSystemDefaultThemeLevel(), false);
  });
}

/* =========================================================================
   Continuously Savable Portfolio Tabs (1, 2, 3, 4, 5…) & Share Modal
   ========================================================================= */

function getActiveTabIndex(): number {
  const idx = stkState.tabs.findIndex((t) => t.id === stkState.activeTabId);
  return idx >= 0 ? idx : 0;
}

function getActiveTab(): PortfolioTab {
  return stkState.tabs[getActiveTabIndex()] ?? stkState.tabs[0];
}

function getTabLabel(tab: PortfolioTab, index: number): string {
  const num = index + 1;
  return tab.name ? `Portfolio ${num} · ${tab.name}` : `Portfolio ${num}`;
}

function clearUrlHash(): void {
  if (!window.location.hash) return;
  try {
    window.history.replaceState(null, '', `${window.location.pathname}${window.location.search}`);
  } catch {
    // ignore history restrictions
  }
}

function syncStateFromActiveView(): void {
  if (stkState.sharedPreview) {
    const previewTab =
      stkState.sharedPreview.payload.tabs[stkState.sharedPreview.activePreviewIdx] ??
      stkState.sharedPreview.payload.tabs[0];
    stkState.holdings = previewTab ? previewTab.holdings : [];
    stkState.displayCurrency = previewTab ? previewTab.displayCurrency : 'USD';
    return;
  }
  const active = getActiveTab();
  stkState.holdings = active.holdings;
  stkState.displayCurrency = active.displayCurrency;
}

function pulseAutoSaveIndicator(saved = true): void {
  const el = document.getElementById('tab-save-indicator');
  const txt = document.getElementById('tab-save-text');
  if (!el || !txt) return;
  if (stkSavePulseTimer !== null) window.clearTimeout(stkSavePulseTimer);
  if (!saved) {
    el.classList.remove('is-saving');
    el.classList.add('is-error');
    txt.textContent = 'Not saved';
    return;
  }
  el.classList.remove('is-error');
  el.classList.add('is-saving');
  txt.textContent = 'Saved';
  stkSavePulseTimer = window.setTimeout(() => {
    el.classList.remove('is-saving');
    txt.textContent = 'Auto-saved';
  }, 1500);
}

function saveWorkspaceNow(pulse = true): boolean {
  const saved = saveWorkspaceToStorage({
    version: 1,
    activeTabId: stkState.activeTabId,
    tabs: stkState.tabs
  });
  if (!saved) {
    pulseAutoSaveIndicator(false);
    if (pulse) stkShowToast('Browser storage is full or restricted — changes could not be saved locally.');
  } else if (pulse) {
    pulseAutoSaveIndicator(true);
  }
  return saved;
}

/**
 * Continuously persists active holdings & currency to localStorage.
 * If editing while viewing a shared link preview, automatically promotes the shared
 * portfolio into a saved tab first so the user's existing tabs remain intact.
 */
function persistActiveTab(pulse = true): void {
  if (stkState.sharedPreview) {
    const preview =
      stkState.sharedPreview.payload.tabs[stkState.sharedPreview.activePreviewIdx] ??
      stkState.sharedPreview.payload.tabs[0];
    const copiedHoldings = stkState.holdings.map((h) => ({ ...h }));
    const reuseEmptyFirst = stkState.tabs.length === 1 && stkState.tabs[0].holdings.length === 0;
    if (reuseEmptyFirst) {
      stkState.tabs[0].holdings = copiedHoldings;
      stkState.tabs[0].displayCurrency = stkState.displayCurrency;
      if (preview?.name) stkState.tabs[0].name = preview.name;
      stkState.tabs[0].updatedAt = Date.now();
      stkState.activeTabId = stkState.tabs[0].id;
    } else {
      const created = createPortfolioTab({
        name: preview?.name || '',
        holdings: copiedHoldings,
        displayCurrency: stkState.displayCurrency
      });
      stkState.tabs.push(created);
      stkState.activeTabId = created.id;
    }
    stkState.sharedPreview = null;
    clearUrlHash();
    syncStateFromActiveView();
    saveWorkspaceNow(pulse);
    return;
  }

  const active = getActiveTab();
  active.holdings = stkState.holdings;
  active.displayCurrency = stkState.displayCurrency;
  active.updatedAt = Date.now();
  saveWorkspaceNow(pulse);
}

function resetTransientViewState(): void {
  stkState.expandedSymbol = null;
  stkState.sectorFilter = null;
  stkState.filterQuery = '';
  stkState.tabEditMode = 'none';
  destroyExpandedChart();
  const filterInput = document.getElementById('in-portfolio-filter') as HTMLInputElement | null;
  if (filterInput) filterInput.value = '';
}

function switchToTab(tabId: string): void {
  const target = stkState.tabs.find((t) => t.id === tabId);
  if (!target) return;
  const wasPreview = stkState.sharedPreview !== null;
  if (!wasPreview && stkState.activeTabId === tabId) return;

  stkState.sharedPreview = null;
  if (wasPreview) clearUrlHash();
  stkState.activeTabId = target.id;
  resetTransientViewState();
  syncStateFromActiveView();
  saveWorkspaceNow(false);
  renderAll();
  if (stkState.holdings.length > 0) {
    void refreshPortfolioQuotes(false);
  }
}

function addNewPortfolioTab(): void {
  if (stkState.sharedPreview) {
    stkState.sharedPreview = null;
    clearUrlHash();
  }
  const created = createPortfolioTab({
    displayCurrency: stkState.displayCurrency
  });
  stkState.tabs.push(created);
  stkState.activeTabId = created.id;
  resetTransientViewState();
  syncStateFromActiveView();
  saveWorkspaceNow(true);
  renderAll();
  stkShowToast(`Created Portfolio ${stkState.tabs.length} (auto-saved).`);
}

function duplicateActivePortfolioTab(): void {
  const sourceName = stkState.sharedPreview
    ? stkState.sharedPreview.payload.tabs[stkState.sharedPreview.activePreviewIdx]?.name || ''
    : getActiveTab().name;
  const copyName = sourceName ? `${sourceName} Copy`.slice(0, 32) : '';
  const created = createPortfolioTab({
    name: copyName,
    holdings: stkState.holdings.map((h) => ({ ...h })),
    displayCurrency: stkState.displayCurrency
  });
  stkState.sharedPreview = null;
  clearUrlHash();
  stkState.tabs.push(created);
  stkState.activeTabId = created.id;
  resetTransientViewState();
  syncStateFromActiveView();
  saveWorkspaceNow(true);
  renderAll();
  stkShowToast(`Saved copy as Portfolio ${stkState.tabs.length}.`);
}

function openTabRenameBar(): void {
  if (stkState.sharedPreview) return;
  const idx = getActiveTabIndex();
  const active = getActiveTab();
  stkState.tabEditMode = stkState.tabEditMode === 'rename' ? 'none' : 'rename';
  renderPortfolioTabsBar();
  if (stkState.tabEditMode === 'rename') {
    stkEl('label-tab-rename').textContent = `Rename Tab ${idx + 1}`;
    const input = stkEl<HTMLInputElement>('in-tab-rename');
    input.value = active.name;
    window.setTimeout(() => {
      input.focus();
      input.select();
    }, 20);
  }
}

function submitTabRename(rawName: string): void {
  if (stkState.sharedPreview) return;
  const active = getActiveTab();
  const idx = getActiveTabIndex();
  active.name = rawName.trim().slice(0, 32);
  active.updatedAt = Date.now();
  stkState.tabEditMode = 'none';
  saveWorkspaceNow(true);
  renderAll();
  stkShowToast(active.name ? `Renamed Tab ${idx + 1} to "${active.name}".` : `Reset Tab ${idx + 1} label.`);
}

function requestDeleteActiveTab(): void {
  if (stkState.sharedPreview || stkState.tabs.length <= 1) return;
  const active = getActiveTab();
  if (active.holdings.length === 0) {
    confirmDeleteActiveTab();
    return;
  }
  stkState.tabEditMode = stkState.tabEditMode === 'delete' ? 'none' : 'delete';
  renderPortfolioTabsBar();
  if (stkState.tabEditMode === 'delete') {
    window.setTimeout(() => {
      document.getElementById('btn-tab-delete-cancel')?.focus();
    }, 20);
  }
}

function confirmDeleteActiveTab(): void {
  if (stkState.sharedPreview || stkState.tabs.length <= 1) return;
  const idx = getActiveTabIndex();
  const removed = stkState.tabs[idx];
  const label = getTabLabel(removed, idx);
  stkState.tabs.splice(idx, 1);
  const nextIdx = Math.max(0, idx - 1);
  stkState.activeTabId = stkState.tabs[nextIdx].id;
  resetTransientViewState();
  syncStateFromActiveView();
  saveWorkspaceNow(true);
  renderAll();
  stkShowToast(`Deleted ${label}.`);
  if (stkState.holdings.length > 0) {
    void refreshPortfolioQuotes(false);
  }
}

function enterSharedPreview(payload: SharedPortfolioPayload, showNotification = true): void {
  stkState.sharedPreview = { payload, activePreviewIdx: 0 };
  resetTransientViewState();
  syncStateFromActiveView();
  stkState.screen = 'portfolio';
  stkEl('screen-portfolio').hidden = false;
  stkEl('screen-manage').hidden = true;
  stkEl('tab-screen-portfolio').classList.add('active');
  stkEl('tab-screen-portfolio').setAttribute('aria-selected', 'true');
  stkEl('tab-screen-portfolio').tabIndex = 0;
  stkEl('tab-screen-manage').classList.remove('active');
  stkEl('tab-screen-manage').setAttribute('aria-selected', 'false');
  stkEl('tab-screen-manage').tabIndex = -1;
  renderAll();

  // Fetch quotes for every symbol across all shared tabs
  const allSyms = new Set<string>();
  for (const t of payload.tabs) {
    for (const h of t.holdings) allSyms.add(h.symbol.toUpperCase());
  }
  if (allSyms.size > 0) {
    void refreshPortfolioQuotes(false, Array.from(allSyms));
  }
  if (showNotification) {
    const label =
      payload.tabs.length > 1
        ? `Previewing ${payload.tabs.length} shared portfolios.`
        : `Previewing shared portfolio (${payload.tabs[0].holdings.length} holdings).`;
    stkShowToast(label);
  }
}

function saveSharedPreviewToTabs(): void {
  if (!stkState.sharedPreview) return;
  const { payload, activePreviewIdx } = stkState.sharedPreview;
  const reuseEmptyFirst = stkState.tabs.length === 1 && stkState.tabs[0].holdings.length === 0;
  let targetTabId = stkState.activeTabId;
  let savedCount = 0;

  payload.tabs.forEach((sharedTab, i) => {
    const holdingsCopy = sharedTab.holdings.map((h) => ({ ...h }));
    if (reuseEmptyFirst && i === 0) {
      stkState.tabs[0].name = sharedTab.name;
      stkState.tabs[0].displayCurrency = sharedTab.displayCurrency;
      stkState.tabs[0].holdings = holdingsCopy;
      stkState.tabs[0].updatedAt = Date.now();
      if (i === activePreviewIdx) targetTabId = stkState.tabs[0].id;
    } else {
      const created = createPortfolioTab({
        name: sharedTab.name,
        holdings: holdingsCopy,
        displayCurrency: sharedTab.displayCurrency
      });
      stkState.tabs.push(created);
      if (i === activePreviewIdx || i === 0) targetTabId = created.id;
    }
    savedCount++;
  });

  stkState.sharedPreview = null;
  stkState.activeTabId = targetTabId;
  clearUrlHash();
  resetTransientViewState();
  syncStateFromActiveView();
  saveWorkspaceNow(true);
  renderAll();
  const activeIdx = getActiveTabIndex();
  stkShowToast(
    savedCount > 1
      ? `Saved ${savedCount} shared portfolios into your tabs.`
      : `Saved shared portfolio to ${getTabLabel(getActiveTab(), activeIdx)}.`
  );
  if (stkState.holdings.length > 0) {
    void refreshPortfolioQuotes(false);
  }
}

function dismissSharedPreview(): void {
  if (!stkState.sharedPreview) return;
  stkState.sharedPreview = null;
  clearUrlHash();
  resetTransientViewState();
  syncStateFromActiveView();
  renderAll();
  stkShowToast(`Returned to ${getTabLabel(getActiveTab(), getActiveTabIndex())}.`);
  if (stkState.holdings.length > 0) {
    void refreshPortfolioQuotes(false);
  }
}

function renderPortfolioTabsBar(): void {
  const list = stkEl('portfolio-tabs-list');
  const inPreview = stkState.sharedPreview !== null;

  const tabsHtml = stkState.tabs
    .map((tab, idx) => {
      const active = !inPreview && tab.id === stkState.activeTabId;
      const isTabbable = active || (inPreview && tab.id === stkState.activeTabId);
      const num = idx + 1;
      const count = tab.holdings.length;
      const titleText = tab.name
        ? `Portfolio ${num}: ${tab.name} (${count} ${count === 1 ? 'holding' : 'holdings'}) — double-click to rename`
        : `Portfolio ${num} (${count} ${count === 1 ? 'holding' : 'holdings'}) — double-click to rename`;
      return `<button
        type="button"
        class="ptab-pill${active ? ' active' : ''}"
        role="tab"
        aria-selected="${active ? 'true' : 'false'}"
        aria-controls="screen-portfolio"
        tabindex="${isTabbable ? '0' : '-1'}"
        data-portfolio-tab="${stkEscapeHtml(tab.id)}"
        title="${stkEscapeHtml(titleText)}"
      >
        <span class="ptab-num">${num}</span>
        ${tab.name ? `<span class="ptab-name">${stkEscapeHtml(tab.name)}</span>` : ''}
        ${count > 0 ? `<span class="ptab-count">${count}</span>` : ''}
      </button>`;
    })
    .join('');

  list.innerHTML = tabsHtml;
  const addTabBtn = document.getElementById('btn-tab-add');
  if (addTabBtn) {
    const addLabel = `Add Portfolio Tab ${stkState.tabs.length + 1}`;
    addTabBtn.title = addLabel;
    addTabBtn.setAttribute('aria-label', addLabel);
  }

  stkEl('btn-tab-rename').hidden = inPreview;
  stkEl('btn-tab-delete').hidden = inPreview || stkState.tabs.length <= 1;

  stkEl('tab-rename-row').hidden = inPreview || stkState.tabEditMode !== 'rename';
  const deleteRow = stkEl('tab-delete-row');
  deleteRow.hidden = inPreview || stkState.tabEditMode !== 'delete';
  if (!deleteRow.hidden) {
    const idx = getActiveTabIndex();
    const active = getActiveTab();
    stkEl('tab-delete-prompt').textContent = `Delete ${getTabLabel(active, idx)} (${active.holdings.length} ${active.holdings.length === 1 ? 'holding' : 'holdings'})?`;
  }

  renderSharedPreviewBanner();
}

function renderSharedPreviewBanner(): void {
  const banner = stkEl('shared-preview-banner');
  if (!stkState.sharedPreview) {
    banner.hidden = true;
    return;
  }

  banner.hidden = false;
  const { payload, activePreviewIdx } = stkState.sharedPreview;
  const activeShared = payload.tabs[activePreviewIdx] ?? payload.tabs[0];
  const isMulti = payload.tabs.length > 1;

  const privacyBadge = stkEl('shared-privacy-badge');
  if (payload.privacyMode === 'noCost') {
    privacyBadge.hidden = false;
    privacyBadge.textContent = 'Cost Basis Hidden';
  } else if (payload.privacyMode === 'tickersOnly') {
    privacyBadge.hidden = false;
    privacyBadge.textContent = 'Watchlist · Tickers Only';
  } else {
    privacyBadge.hidden = true;
  }

  stkEl('shared-banner-title').textContent = isMulti
    ? `Shared Workspace (${payload.tabs.length} Portfolios)${activeShared?.name ? ` · Viewing "${activeShared.name}"` : ''}`
    : activeShared?.name
    ? `Shared Portfolio: ${activeShared.name}`
    : `Shared Portfolio (${activeShared?.holdings.length ?? 0} holdings)`;

  stkEl('shared-banner-sub').textContent =
    stkState.tabs.some((t) => t.holdings.length > 0)
      ? 'Viewing a shared link — your saved portfolio tabs are untouched until you save.'
      : 'Live quotes loaded from a shared link. Save to keep and edit it privately in your browser.';

  const reuseEmptyFirst = stkState.tabs.length === 1 && stkState.tabs[0].holdings.length === 0;
  stkEl('btn-shared-save').textContent = isMulti
    ? `+ Save All ${payload.tabs.length} Tabs`
    : reuseEmptyFirst
    ? 'Save to Tab 1'
    : `+ Save as Tab ${stkState.tabs.length + 1}`;

  const tabsStrip = stkEl('shared-preview-tabs');
  if (isMulti) {
    tabsStrip.hidden = false;
    tabsStrip.innerHTML = payload.tabs
      .map((t, i) => {
        const active = i === activePreviewIdx ? ' active' : '';
        const lbl = t.name ? `${i + 1} · ${stkEscapeHtml(t.name)}` : `Tab ${i + 1}`;
        return `<button type="button" class="shared-tab-chip${active}" data-shared-preview-idx="${i}">
          <span>${lbl}</span>
          <span class="ptab-count">${t.holdings.length}</span>
        </button>`;
      })
      .join('');
  } else {
    tabsStrip.hidden = true;
    tabsStrip.innerHTML = '';
  }
}

/* ================= Share Portfolio Modal Controller ================= */

const STK_SHARE_PRIVACY_DESCRIPTIONS: Record<SharePrivacyMode, string> = {
  full: 'Shares tickers, share quantities, and average cost basis so recipients see live value, weights, and unrealized gains.',
  noCost: 'Shares tickers and share quantities while omitting your average cost basis, book cost, and unrealized returns.',
  tickersOnly: 'Shares only your stock picks (1 share each, no cost basis) — ideal for sharing watchlists and P/E valuations privately.'
};

function getShareableContext(): {
  title: string;
  hash: string;
  url: string;
  holdingCount: number;
  tabCount: number;
  summaryForText: PortfolioSummary;
  extraTabs: number;
} {
  const originPath = `${window.location.origin}${window.location.pathname}`;
  const privacy = stkState.sharePrivacy;

  if (stkState.sharedPreview) {
    const tabs = stkState.sharedPreview.payload.tabs;
    const activeShared = tabs[stkState.sharedPreview.activePreviewIdx] ?? tabs[0];
    const useAll = stkState.shareScope === 'all' && tabs.length > 1;
    const hash = useAll
      ? encodeWorkspaceHash(tabs, privacy)
      : encodePortfolioHash(activeShared.holdings, {
          name: activeShared.name,
          displayCurrency: activeShared.displayCurrency,
          privacyMode: privacy
        });
    const allSharedHoldings = useAll
      ? mergeHoldingsForSummary(tabs.flatMap((t) => t.holdings))
      : activeShared.holdings;
    const totalHoldings = allSharedHoldings.length;
    const summaryForText = useAll
      ? computePortfolioSummary(allSharedHoldings, stkState.quotes, {
          isDark: getThemeLevel() >= 4,
          sortBy: stkState.sortBy,
          sortDir: stkState.sortDir,
          displayCurrency: stkState.displayCurrency,
          usdToCadRate: stkState.usdToCadRate,
          liveFxToUsd: getCachedFxRatesToUsd(),
          aaaBondYield: getEffectiveAaaYield(),
          details: stkState.details
        })
      : getCurrentSummary();
    return {
      title: useAll ? 'Shared Workspace' : activeShared.name || 'Shared Portfolio',
      hash,
      url: `${originPath}${hash}`,
      holdingCount: totalHoldings,
      tabCount: useAll ? tabs.length : 1,
      summaryForText,
      extraTabs: useAll ? tabs.length - 1 : 0
    };
  }

  const nonEmptyTabs = stkState.tabs.filter((t) => t.holdings.length > 0);
  const activeTab = getActiveTab();
  const activeIdx = getActiveTabIndex();
  const activeLabel = getTabLabel(activeTab, activeIdx);
  const useAll = (stkState.shareScope === 'all' || activeTab.holdings.length === 0) && nonEmptyTabs.length > 1;

  if (useAll) {
    const hash = encodeWorkspaceHash(nonEmptyTabs, privacy);
    const allHoldings = mergeHoldingsForSummary(nonEmptyTabs.flatMap((t) => t.holdings));
    const totalHoldings = allHoldings.length;
    const summaryForText = computePortfolioSummary(allHoldings, stkState.quotes, {
      isDark: getThemeLevel() >= 4,
      sortBy: stkState.sortBy,
      sortDir: stkState.sortDir,
      displayCurrency: stkState.displayCurrency,
      usdToCadRate: stkState.usdToCadRate,
      liveFxToUsd: getCachedFxRatesToUsd(),
      aaaBondYield: getEffectiveAaaYield(),
      details: stkState.details
    });
    return {
      title: 'All Portfolio Tabs',
      hash,
      url: `${originPath}${hash}`,
      holdingCount: totalHoldings,
      tabCount: nonEmptyTabs.length,
      summaryForText,
      extraTabs: nonEmptyTabs.length - 1
    };
  }

  const targetTab = activeTab.holdings.length > 0 ? activeTab : nonEmptyTabs[0] ?? activeTab;
  const targetIdx = stkState.tabs.findIndex((t) => t.id === targetTab.id);
  const targetLabel = targetIdx >= 0 ? getTabLabel(targetTab, targetIdx) : activeLabel;
  const hash = encodePortfolioHash(targetTab.holdings, {
    name: targetTab.name,
    displayCurrency: targetTab.displayCurrency,
    privacyMode: privacy
  });
  const summaryForText =
    targetTab.id === activeTab.id
      ? getCurrentSummary()
      : computePortfolioSummary(targetTab.holdings, stkState.quotes, {
          isDark: isDarkTheme(),
          sortBy: stkState.sortBy,
          sortDir: stkState.sortDir,
          displayCurrency: targetTab.displayCurrency,
          usdToCadRate: stkState.usdToCadRate,
          liveFxToUsd: getCachedFxRatesToUsd(),
          aaaBondYield: getEffectiveAaaYield(),
          details: stkState.details
        });

  return {
    title: targetLabel,
    hash,
    url: `${originPath}${hash}`,
    holdingCount: targetTab.holdings.length,
    tabCount: 1,
    summaryForText,
    extraTabs: 0
  };
}

let stkShareModalReturnFocus: HTMLElement | null = null;
const stkShareQuoteFetchAttempted = new Set<string>();
let stkShareQuotesPromise: Promise<void> | null = null;

function ensureAllTabsQuotesForShare(): Promise<void> {
  const sourceTabs = stkState.sharedPreview
    ? stkState.sharedPreview.payload.tabs
    : stkState.tabs.filter((t) => t.holdings.length > 0);
  const allHoldings = sourceTabs.flatMap((t) => t.holdings);
  const missing = Array.from(
    new Set(
      allHoldings
        .map((h) => h.symbol.trim().toUpperCase())
        .filter((s) => s && !stkState.quotes.has(s) && !stkShareQuoteFetchAttempted.has(s))
    )
  );
  if (missing.length === 0) return stkShareQuotesPromise ?? Promise.resolve();

  for (const s of missing) stkShareQuoteFetchAttempted.add(s);
  const needsIntlFx = allHoldings.some((h) => {
    const c = inferCurrency(h.symbol, h.currency).toUpperCase();
    return c !== 'USD' && c !== 'CAD';
  });

  let job: Promise<void> | null = null;
  job = (async () => {
    try {
      const [res] = await Promise.all([
        fetchLiveQuotes(missing),
        needsIntlFx ? fetchMultiCurrencyFxRates().catch(() => {}) : Promise.resolve()
      ]);
      let updated = false;
      for (const q of res.quotes) {
        const key = q.symbol.toUpperCase();
        if (key === STK_FX_SYMBOL_USDCAD) continue;
        stkState.quotes.set(key, q);
        updated = true;
      }
      if (updated) {
        saveCachedQuotes(stkState.quotes);
        if (stkState.shareModalOpen) renderShareModal();
      }
    } catch {
      // Keep cached/manual prices if network fetch fails
    } finally {
      if (stkShareQuotesPromise === job) stkShareQuotesPromise = null;
    }
  })();

  stkShareQuotesPromise = job;
  return job;
}

function handleShareModalKeydown(e: KeyboardEvent): void {
  if (!stkState.shareModalOpen) return;
  if (e.key === 'Escape') {
    e.preventDefault();
    closeShareModal();
    return;
  }
  if (e.key !== 'Tab') return;
  const modal = stkEl('share-modal-backdrop').querySelector<HTMLElement>('.share-modal');
  if (!modal) return;
  const focusables = Array.from(
    modal.querySelectorAll<HTMLElement>(
      'button:not([disabled]):not([hidden]), input:not([disabled]):not([hidden]), a[href], [tabindex]:not([tabindex="-1"])'
    )
  ).filter((node) => node.offsetParent !== null);
  if (focusables.length === 0) return;
  const first = focusables[0]!;
  const last = focusables[focusables.length - 1]!;
  if (e.shiftKey && document.activeElement === first) {
    e.preventDefault();
    last.focus();
  } else if (!e.shiftKey && document.activeElement === last) {
    e.preventDefault();
    first.focus();
  }
}

function openShareModal(): void {
  const hasAny = stkState.sharedPreview
    ? stkState.sharedPreview.payload.tabs.some((t) => t.holdings.length > 0)
    : stkState.tabs.some((t) => t.holdings.length > 0);

  if (!hasAny) {
    stkShowToast('Add at least one stock before sharing.');
    return;
  }

  stkShareModalReturnFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null;
  const nonEmptyCount = stkState.sharedPreview
    ? stkState.sharedPreview.payload.tabs.length
    : stkState.tabs.filter((t) => t.holdings.length > 0).length;

  const activeEmpty = stkState.holdings.length === 0;
  stkState.shareScope = activeEmpty && nonEmptyCount > 1 ? 'all' : 'current';
  stkShareQuoteFetchAttempted.clear();
  stkState.shareModalOpen = true;
  stkEl('share-modal-backdrop').hidden = false;
  document.body.style.overflow = 'hidden';
  document.addEventListener('keydown', handleShareModalKeydown);
  renderShareModal();
  window.setTimeout(() => stkEl('btn-share-copy-link').focus(), 20);
}

function closeShareModal(): void {
  if (!stkState.shareModalOpen) return;
  stkState.shareModalOpen = false;
  stkShareQuoteFetchAttempted.clear();
  stkEl('share-modal-backdrop').hidden = true;
  document.body.style.overflow = '';
  document.removeEventListener('keydown', handleShareModalKeydown);
  if (stkShareModalReturnFocus && document.contains(stkShareModalReturnFocus)) {
    stkShareModalReturnFocus.focus();
  }
  stkShareModalReturnFocus = null;
}

function renderShareModal(): void {
  if (!stkState.shareModalOpen) return;

  const nonEmptyTabs = stkState.sharedPreview
    ? stkState.sharedPreview.payload.tabs
    : stkState.tabs.filter((t) => t.holdings.length > 0);
  const showScope = nonEmptyTabs.length > 1;
  stkEl('share-scope-field').hidden = !showScope;

  if (showScope) {
    const activeHasHoldings = stkState.holdings.length > 0;
    const curBtn = stkEl<HTMLButtonElement>('btn-share-scope-current');
    const allBtn = stkEl<HTMLButtonElement>('btn-share-scope-all');
    const activeNum = stkState.sharedPreview
      ? stkState.sharedPreview.activePreviewIdx + 1
      : getActiveTabIndex() + 1;
    curBtn.textContent = `Tab ${activeNum} (${stkState.holdings.length})`;
    curBtn.disabled = !activeHasHoldings;
    allBtn.textContent = `All Saved Tabs (${nonEmptyTabs.length})`;
  }

  document.querySelectorAll<HTMLButtonElement>('[data-share-scope]').forEach((btn) => {
    const active = btn.dataset.shareScope === stkState.shareScope;
    btn.classList.toggle('active', active);
    btn.setAttribute('aria-checked', active ? 'true' : 'false');
    btn.tabIndex = active ? 0 : -1;
  });

  document.querySelectorAll<HTMLButtonElement>('[data-share-privacy]').forEach((btn) => {
    const active = btn.dataset.sharePrivacy === stkState.sharePrivacy;
    btn.classList.toggle('active', active);
    btn.setAttribute('aria-checked', active ? 'true' : 'false');
    btn.tabIndex = active ? 0 : -1;
  });

  if (showScope && (stkState.shareScope === 'all' || stkState.holdings.length === 0)) {
    void ensureAllTabsQuotesForShare();
  }

  const ctx = getShareableContext();
  stkEl('share-modal-title').textContent = `${ctx.title} · ${ctx.holdingCount} ${ctx.holdingCount === 1 ? 'Holding' : 'Holdings'}`;
  stkEl('share-privacy-desc').textContent = STK_SHARE_PRIVACY_DESCRIPTIONS[stkState.sharePrivacy];
  stkEl<HTMLInputElement>('in-share-url').value = ctx.url;
  stkEl('share-url-meta').textContent =
    `${ctx.holdingCount} ${ctx.holdingCount === 1 ? 'holding' : 'holdings'}${ctx.tabCount > 1 ? ` across ${ctx.tabCount} tabs` : ''} · 100% private client-side link — opens live without overwriting saved tabs.`;

  const nativeBtn = stkEl('btn-share-native');
  nativeBtn.hidden = typeof navigator.share !== 'function';
}

async function copyTextToClipboard(text: string): Promise<boolean> {
  const fallbackCopy = (): boolean => {
    try {
      const ta = document.createElement('textarea');
      ta.value = text;
      ta.setAttribute('readonly', '');
      ta.style.position = 'fixed';
      ta.style.top = '0';
      ta.style.left = '-9999px';
      ta.style.fontSize = '16px';
      ta.style.opacity = '0';
      document.body.appendChild(ta);
      ta.focus({ preventScroll: true });
      ta.select();
      try {
        ta.setSelectionRange(0, text.length);
      } catch {
        // ignore on older inputs
      }
      const ok = document.execCommand('copy');
      ta.remove();
      return ok;
    } catch {
      return false;
    }
  };
  if (window.isSecureContext && navigator.clipboard?.writeText) {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch {
      return fallbackCopy();
    }
  }
  return fallbackCopy();
}

/* =========================================================================
   Screen Switching (Portfolio <-> Add / Subtract Stocks)
   ========================================================================= */

let stkSuppressNextSearchFocusDropdown = false;

function switchScreen(mode: ScreenMode, prefillSymbol?: string, preferredPosMode?: PositionActionMode): void {
  stkState.screen = mode;
  const isPortfolio = mode === 'portfolio';
  stkEl('screen-portfolio').hidden = !isPortfolio;
  stkEl('screen-manage').hidden = isPortfolio;

  const portTab = stkEl('tab-screen-portfolio');
  const manageTab = stkEl('tab-screen-manage');
  portTab.classList.toggle('active', isPortfolio);
  portTab.setAttribute('aria-selected', isPortfolio ? 'true' : 'false');
  portTab.tabIndex = isPortfolio ? 0 : -1;
  manageTab.classList.toggle('active', !isPortfolio);
  manageTab.setAttribute('aria-selected', !isPortfolio ? 'true' : 'false');
  manageTab.tabIndex = isPortfolio ? -1 : 0;

  if (!isPortfolio) {
    destroyExpandedChart();
    renderDeskList();
    if (prefillSymbol) {
      selectStockForComposer(prefillSymbol, preferredPosMode);
    } else if (!window.matchMedia('(max-width: 760px)').matches) {
      window.setTimeout(() => {
        if (stkState.screen !== 'manage') return;
        stkSuppressNextSearchFocusDropdown = true;
        stkEl('in-stock-search').focus();
      }, 40);
    }
  } else {
    renderPortfolioScreen();
  }
}

/* =========================================================================
   Live Quote Refresh & 30-Second Auto-Refresh Loop
   ========================================================================= */

function updateFeedStatusUI(): void {
  const dot = stkEl('feed-dot');
  const txt = stkEl('feed-text');
  const cd = stkEl('auto-refresh-countdown');
  const refreshBtn = stkEl('btn-refresh-header');

  refreshBtn.classList.toggle('is-loading', stkState.isRefreshing);
  dot.classList.remove('is-live', 'is-syncing', 'is-warn');

  if (stkState.isRefreshing) {
    dot.classList.add('is-syncing');
    txt.textContent = 'Refreshing live market quotes…';
  } else if (stkState.lastFeedError) {
    dot.classList.add('is-warn');
    txt.textContent = stkState.lastUpdatedAt
      ? `Cached prices (${formatMarketTimestamp(stkState.lastUpdatedAt)}) · Offline fallback`
      : stkState.lastFeedError;
  } else if (stkState.lastUpdatedAt && stkState.lastUpdatedIsLive) {
    dot.classList.add('is-live');
    const provider = stkState.lastFeedSource.startsWith('yahoo') ? 'Yahoo Finance' : 'Live Market Feed';
    txt.textContent = `Live · ${provider} · ${formatTimeShort(stkState.lastUpdatedAt)}`;
  } else if (stkState.holdings.length === 0) {
    txt.textContent = 'Live Market Feed Ready';
  } else if (stkState.lastUpdatedAt) {
    dot.classList.add('is-warn');
    txt.textContent = `Cached · ${formatMarketTimestamp(stkState.lastUpdatedAt)}`;
  } else {
    txt.textContent = 'Awaiting live quote…';
  }

  cd.textContent = stkState.autoRefresh ? `${stkState.countdown}s` : 'Off';
  cd.style.opacity = stkState.autoRefresh ? '1' : '0.45';
}

let stkPendingRefreshRequest: { manual: boolean; extraSymbols: Set<string> } | null = null;

async function refreshPortfolioQuotes(manual = false, extraSymbols?: readonly string[]): Promise<void> {
  const symbols = new Set(stkState.holdings.map((h) => h.symbol.toUpperCase()));
  if (stkState.selectedSuggestion) symbols.add(stkState.selectedSuggestion.symbol.toUpperCase());
  if (extraSymbols) {
    for (const s of extraSymbols) symbols.add(s.toUpperCase());
  }

  if (symbols.size === 0) {
    stkState.lastFeedError = null;
    updateFeedStatusUI();
    return;
  }

  if (stkState.isRefreshing) {
    if (!stkPendingRefreshRequest) {
      stkPendingRefreshRequest = { manual, extraSymbols: new Set(extraSymbols ?? []) };
    } else {
      stkPendingRefreshRequest.manual = stkPendingRefreshRequest.manual || manual;
      if (extraSymbols) {
        for (const s of extraSymbols) stkPendingRefreshRequest.extraSymbols.add(s.toUpperCase());
      }
    }
    return;
  }
  stkState.isRefreshing = true;
  updateFeedStatusUI();

  if (manual) {
    clearMarketCaches();
  }

  // Snapshot previous prices for subtle tick flash animations
  for (const [sym, q] of stkState.quotes.entries()) {
    stkState.prevPrices.set(sym, q.price);
  }

  // Always fetch live USD/CAD FX rate alongside North American stock quotes
  symbols.add(STK_FX_SYMBOL_USDCAD);
  // Keep live Moody's AAA corporate bond yield fresh for Graham's Valuation
  void refreshAaaBondYield(manual);
  // Fetch live multi-currency FX rates when any holding trades outside USD/CAD
  const hasIntlCurrency = stkState.holdings.some((h) => {
    const c = inferCurrency(h.symbol, h.currency).toUpperCase();
    return c !== 'USD' && c !== 'CAD';
  });
  if (hasIntlCurrency) {
    void fetchMultiCurrencyFxRates().then(() => renderAll(!manual));
  }

  try {
    const res = await fetchLiveQuotes(Array.from(symbols));
    const isDegradedFeed = res.source === 'yahoo-v8';
    for (const q of res.quotes) {
      const symKey = q.symbol.toUpperCase();
      if (symKey === STK_FX_SYMBOL_USDCAD && q.price > 0.8 && q.price < 2.2) {
        stkState.usdToCadRate = q.price;
        saveCachedUsdCadRate(q.price);
        continue;
      }
      // Preserve previously cached fundamental fields ONLY when a degraded fallback (yahoo-v8) omits them;
      // full feeds (yahoo-v7, direct-live) replace stale P/E or suspended dividends cleanly.
      const prev = isDegradedFeed ? stkState.quotes.get(symKey) : undefined;
      const merged: StockQuote = prev
        ? {
            ...q,
            open: q.open ?? prev.open,
            averageVolume: q.averageVolume ?? prev.averageVolume,
            marketCap: q.marketCap ?? prev.marketCap,
            trailingPE: q.trailingPE ?? prev.trailingPE,
            forwardPE: q.forwardPE ?? prev.forwardPE,
            epsTTM: q.epsTTM ?? prev.epsTTM,
            epsForward: q.epsForward ?? prev.epsForward,
            epsCurrentYear: q.epsCurrentYear ?? prev.epsCurrentYear,
            epsGrowth5yHistorical: q.epsGrowth5yHistorical ?? prev.epsGrowth5yHistorical,
            revenueGrowth: q.revenueGrowth ?? prev.revenueGrowth,
            pegRatio: q.pegRatio ?? prev.pegRatio,
            dividendYield: q.dividendYield ?? prev.dividendYield,
            priceToBook: q.priceToBook ?? prev.priceToBook,
            financialCurrency: q.financialCurrency ?? prev.financialCurrency,
            bid: q.bid ?? prev.bid,
            bidSize: q.bidSize ?? prev.bidSize,
            ask: q.ask ?? prev.ask,
            askSize: q.askSize ?? prev.askSize
          }
        : q;
      stkState.quotes.set(symKey, merged);
    }
    saveCachedQuotes(stkState.quotes);

    // Enrich missing metadata (exchange/currency/name) once — never clobber manualPrice or ping-pong storage on price ticks
    let mutated = false;
    let discoveredIntlCurrency = false;
    for (const h of stkState.holdings) {
      const q = stkState.quotes.get(h.symbol.toUpperCase());
      if (q) {
        if (!h.exchange && q.exchange) {
          h.exchange = q.exchange;
          mutated = true;
        }
        if (q.currency && h.currency !== q.currency) {
          h.currency = q.currency;
          mutated = true;
          const up = q.currency.toUpperCase();
          if (up !== 'USD' && up !== 'CAD') discoveredIntlCurrency = true;
        }
        if (h.name === h.symbol && q.name && q.name !== h.symbol) {
          h.name = q.name;
          mutated = true;
        }
      }
    }
    if (mutated && !stkState.sharedPreview) persistActiveTab(false);
    if (discoveredIntlCurrency) {
      void fetchMultiCurrencyFxRates().then(() => renderAll(!manual));
    }

    if (stkState.selectedSuggestion) {
      const selQ = stkState.quotes.get(stkState.selectedSuggestion.symbol.toUpperCase());
      if (selQ) stkState.selectedQuote = selQ;
    }

    const stockQuoteCount = res.quotes.filter((q) => q.symbol.toUpperCase() !== STK_FX_SYMBOL_USDCAD).length;
    if (stockQuoteCount > 0) {
      stkState.lastUpdatedAt = res.timestamp;
      stkState.lastUpdatedIsLive = true;
      stkState.lastFeedSource = res.source;
      stkState.lastFeedError = null;
      stkState.countdown = STK_AUTO_REFRESH_SECONDS;
      if (manual) {
        stkState.details.clear();
        stkState.expandedDetail = null;
        if (stkState.expandedSymbol) {
          void loadExpandedDetail(stkState.expandedSymbol);
          void loadExpandedChart(stkState.expandedSymbol, stkState.expandedRange, true);
        }
        stkShowToast(`Updated ${stockQuoteCount} live stock quotes.`);
      }
    } else {
      stkState.lastFeedError = 'No live stock quotes returned';
      if (manual) stkShowToast('No live quotes returned — displaying cached/manual prices.');
    }
  } catch (err) {
    stkState.lastFeedError = err instanceof Error ? err.message : 'Unable to reach market feed';
    if (manual) stkShowToast('Could not reach live quote feed — displaying cached/manual prices.');
  } finally {
    stkState.isRefreshing = false;
    updateFeedStatusUI();
    renderAll(!manual);
    if (stkPendingRefreshRequest) {
      const next = stkPendingRefreshRequest;
      stkPendingRefreshRequest = null;
      void refreshPortfolioQuotes(next.manual, Array.from(next.extraSymbols));
    }
  }
}

function startAutoRefreshClock(): void {
  if (stkCountdownTimer !== null) window.clearInterval(stkCountdownTimer);
  stkCountdownTimer = window.setInterval(() => {
    if (
      !stkState.autoRefresh ||
      document.hidden ||
      stkState.holdings.length === 0 ||
      (typeof navigator !== 'undefined' && navigator.onLine === false)
    ) {
      return;
    }
    stkState.countdown -= 1;
    if (stkState.countdown <= 0) {
      stkState.countdown = STK_AUTO_REFRESH_SECONDS;
      void refreshPortfolioQuotes(false);
    }
    updateFeedStatusUI();
  }, 1000);
}

/* =========================================================================
   Portfolio Screen Rendering & Expandable Downward Drawer
   ========================================================================= */

const STK_DETAIL_TTL_MS = 8 * 60_000;

function getFreshDetailsMap(): Map<string, StockDetail> {
  const cutoff = Date.now() - STK_DETAIL_TTL_MS;
  for (const [sym, detail] of stkState.details.entries()) {
    if (detail.fetchedAt && detail.fetchedAt < cutoff) {
      stkState.details.delete(sym);
      if (stkState.expandedDetail && stkState.expandedDetail.symbol.toUpperCase() === sym) {
        stkState.expandedDetail = null;
      }
    }
  }
  if (stkState.expandedDetail?.fetchedAt && stkState.expandedDetail.fetchedAt < cutoff) {
    stkState.expandedDetail = null;
  }
  return stkState.details;
}

function getCurrentSummary(): PortfolioSummary {
  return computePortfolioSummary(stkState.holdings, stkState.quotes, {
    isDark: isDarkTheme(),
    sortBy: stkState.sortBy,
    sortDir: stkState.sortDir,
    displayCurrency: stkState.displayCurrency,
    usdToCadRate: stkState.usdToCadRate,
    liveFxToUsd: getCachedFxRatesToUsd(),
    aaaBondYield: getEffectiveAaaYield(),
    details: getFreshDetailsMap()
  });
}

function renderPortfolioScreen(flashPriceTicks = false): void {
  const summary = getCurrentSummary();
  const dispCur = summary.displayCurrency;
  stkEl('tab-count-badge').textContent = String(summary.holdingCount);

  // Sync USD / CAD Display Currency Switcher
  document.querySelectorAll<HTMLButtonElement>('[data-display-cur]').forEach((btn) => {
    const active = btn.dataset.displayCur === dispCur;
    btn.classList.toggle('active', active);
    btn.setAttribute('aria-checked', active ? 'true' : 'false');
    btn.tabIndex = active ? 0 : -1;
  });

  // Hero Card
  stkEl('out-market-value').textContent = stkFormatMoney(summary.totalMarketValue, dispCur, 2);
  stkEl('out-currency-tag').textContent = dispCur;
  stkEl('out-holdings-pill').textContent = `${summary.holdingCount} ${summary.holdingCount === 1 ? 'Holding' : 'Holdings'}`;

  const fxPill = stkEl('out-fx-pill');
  const unconvertibleCurs = Array.from(
    new Set(summary.rows.filter((r) => r.fxRateToDisplay <= 0).map((r) => r.nativeCurrency))
  );
  const hasCadHolding = summary.rows.some((r) => r.nativeCurrency === 'CAD');
  const nonNorthAmCurs = Array.from(
    new Set(summary.rows.map((r) => r.nativeCurrency).filter((c) => c !== 'USD' && c !== 'CAD'))
  ).slice(0, 3);
  if (unconvertibleCurs.length > 0) {
    fxPill.hidden = false;
    fxPill.textContent = `FX unavailable · ${unconvertibleCurs.slice(0, 3).join('/')} → ${dispCur}`;
  } else if (dispCur === 'CAD' || hasCadHolding) {
    fxPill.hidden = false;
    const basePair = `FX 1 USD = ${summary.usdToCadRate.toFixed(3)} CAD`;
    if (nonNorthAmCurs.length > 0) {
      const liveFx = getCachedFxRatesToUsd();
      const hasLiveIntl = nonNorthAmCurs.every((c) => Number.isFinite(liveFx[c]) && liveFx[c] > 0);
      fxPill.textContent = `${basePair} · ${nonNorthAmCurs.join('/')} ${hasLiveIntl ? 'Live' : 'Est.'}`;
    } else {
      fxPill.textContent = basePair;
    }
  } else if (summary.hasMixedCurrencies) {
    fxPill.hidden = false;
    const fxCurs = Array.from(new Set(summary.rows.map((r) => r.nativeCurrency).filter((c) => c !== dispCur))).slice(0, 3);
    const liveFx = getCachedFxRatesToUsd();
    const hasLiveFx = fxCurs.every((c) => Number.isFinite(liveFx[c]) && liveFx[c] > 0);
    fxPill.textContent = `${hasLiveFx ? 'FX Live' : 'FX Est.'} · ${fxCurs.join('/')} → ${dispCur}`;
  } else {
    fxPill.hidden = true;
  }

  const dayPill = stkEl('out-day-pill');
  dayPill.textContent = `Today ${stkFormatSignedMoney(summary.totalDayChange, dispCur)} (${formatSignedPercent(summary.totalDayChangePct)})`;
  dayPill.classList.toggle('is-negative', summary.totalDayChange < -0.005);

  if (summary.holdingCount === 0) {
    stkEl('out-hero-sub').textContent = 'Add stocks from the S&P 500, Canadian TSX (.TO), or any North American exchange to track live value.';
  } else if (summary.topWinner && summary.topLoser && summary.holdingCount > 1) {
    const winPct = summary.topWinner.unrealizedGainLossPct ?? summary.topWinner.dayChangePercent;
    stkEl('out-hero-sub').textContent = `Top performer: ${summary.topWinner.holding.symbol} (${formatSignedPercent(winPct)}) · Click any row to open interactive chart & fundamentals.`;
  } else {
    stkEl('out-hero-sub').textContent = 'Click any stock row to expand its live chart, volume, fundamentals, and analyst consensus.';
  }

  const activeLabel = stkState.sharedPreview
    ? stkState.sharedPreview.payload.tabs[stkState.sharedPreview.activePreviewIdx]?.name || 'Shared Portfolio'
    : getTabLabel(getActiveTab(), getActiveTabIndex());
  const feedLabel = stkState.lastFeedSource.startsWith('yahoo') ? 'Yahoo Finance' : 'Live Market Feed';
  stkEl('out-print-meta').textContent = `${activeLabel} · Generated ${formatMarketTimestamp(Date.now())} · ${summary.holdingCount} holdings (${dispCur}) · Source: ${feedLabel}`;
  const srEl = document.getElementById('sr-summary');
  // Avoid spamming screen readers on passive 30s background price-tick refreshes
  if (srEl && !flashPriceTicks) {
    srEl.textContent =
      summary.holdingCount === 0
        ? 'Empty portfolio. Add stocks to begin tracking.'
        : `${activeLabel}: ${formatWithCurrencyCode(stkFormatMoney(summary.totalMarketValue, dispCur), dispCur)} across ${summary.holdingCount} holdings, today ${stkFormatSignedMoney(summary.totalDayChange, dispCur)} (${formatSignedPercent(summary.totalDayChangePct)}).`;
  }

  // 3 Executive Metric Cards
  const totalShares = stkState.holdings.reduce((acc, h) => acc + h.shares, 0);
  stkEl('out-book-cost').textContent = summary.hasAnyBookCost ? stkFormatMoney(summary.totalBookCost, dispCur) : '—';
  const partialCostBasis = summary.hasAnyBookCost && summary.costedHoldingCount < summary.holdingCount;
  stkEl('out-book-cost-sub').textContent = !summary.hasAnyBookCost
    ? 'Enter Avg Cost to track cost basis'
    : partialCostBasis
      ? `Cost basis on ${summary.costedHoldingCount} of ${summary.holdingCount} holdings · ${formatShares(totalShares)} shares`
      : `${formatShares(totalShares)} total shares across ${summary.holdingCount} tickers`;

  const glEl = stkEl('out-unrealized-gl');
  const glPctEl = stkEl('out-unrealized-pct');
  glEl.classList.remove('is-gain', 'is-loss');
  if (summary.hasAnyBookCost) {
    glEl.textContent = stkFormatSignedMoney(summary.totalUnrealizedGainLoss, dispCur);
    if (summary.totalUnrealizedGainLoss > 0.005) glEl.classList.add('is-gain');
    else if (summary.totalUnrealizedGainLoss < -0.005) glEl.classList.add('is-loss');
    glPctEl.textContent = partialCostBasis
      ? `${formatSignedPercent(summary.totalUnrealizedGainLossPct)} across ${summary.costedHoldingCount} costed`
      : `${formatSignedPercent(summary.totalUnrealizedGainLossPct)} unrealized return`;
  } else {
    glEl.textContent = '—';
    glPctEl.textContent = 'Add average cost to see gain/loss';
  }

  // Portfolio P/E & Dividend Yield Card (hero displays weighted P/E; switches label cleanly for dividend-only ETF portfolios)
  const peSlot = stkEl('out-portfolio-pe-bubble');
  const b = summary.weightedPEBubble;
  const marketTierText =
    b.tierText === 'Industry Average' ? 'Near Market Avg' : b.tierText.replace(/Industry/g, 'Market Avg');
  const marketTooltip = b.tooltip.replace(/industry avg/g, 'S&P 500 avg');
  peSlot.innerHTML = `<span class="pe-bubble pe-bubble-sm" title="${stkEscapeHtml(marketTooltip)}" style="background:${b.bgColor};border-color:${b.borderColor};color:${b.textColor}">${stkEscapeHtml(b.label)}</span>`;
  const peLabelEl = document.getElementById('out-portfolio-pe-label');
  if (peLabelEl) {
    peLabelEl.textContent =
      summary.weightedPE === null && summary.weightedDividendYield !== null ? 'Dividend Yield' : 'Portfolio P/E';
  }
  stkEl('out-div-yield').textContent =
    summary.weightedPE !== null
      ? `${summary.weightedPE.toFixed(1)}×`
      : summary.weightedDividendYield !== null
        ? `${summary.weightedDividendYield.toFixed(2)}%`
        : '—';
  const divPart = summary.weightedDividendYield !== null ? ` · Div ${summary.weightedDividendYield.toFixed(2)}%` : '';
  stkEl('out-portfolio-pe-sub').textContent =
    summary.weightedPE !== null
      ? `${marketTierText} (S&P ~${b.benchmarkPE.toFixed(0)}×)${divPart}`
      : summary.weightedDividendYield !== null
        ? 'Weighted portfolio dividend yield'
        : 'Earnings-weighted vs S&P 500';

  // Portfolio Graham's Valuation Card
  const grahamSlot = stkEl('out-portfolio-graham-bubble');
  const gb = summary.grahamPortfolioBadge;
  grahamSlot.innerHTML = `<span class="pe-bubble pe-bubble-sm" title="${stkEscapeHtml(gb.tooltip)}" style="background:${gb.bgColor};border-color:${gb.borderColor};color:${gb.textColor}">${stkEscapeHtml(gb.label)}</span>`;
  const grahamValEl = stkEl('out-graham-value');
  const grahamSubEl = stkEl('out-portfolio-graham-sub');
  if (summary.grahamCoveredCount > 0 && summary.grahamTotalIntrinsicValue > 0) {
    grahamValEl.textContent = stkFormatMoney(summary.grahamTotalIntrinsicValue, dispCur, 2);
    grahamSubEl.textContent = `${summary.grahamUndervaluedCount} of ${summary.grahamCoveredCount} undervalued · vs ${stkFormatCompactMoney(summary.grahamCoveredMarketValue, dispCur)} mkt · Y ${summary.aaaBondYield.toFixed(2)}%`;
  } else {
    grahamValEl.textContent = '—';
    grahamSubEl.textContent = `V = EPS × (8.5 + 2g) × 4.4 ÷ Y (${summary.aaaBondYield.toFixed(2)}%)`;
  }
  syncAaaYieldUI();

  // Sector Allocation Ribbon
  renderAllocationRibbon(summary);

  // Holdings Table or Empty State
  const isEmpty = summary.holdingCount === 0;
  stkEl('holdings-table-wrap').hidden = isEmpty;
  stkEl('empty-state').hidden = !isEmpty;
  if (isEmpty) {
    destroyExpandedChart();
    return;
  }

  updateSortHeaders();
  renderHoldingsTable(summary, flashPriceTicks);
}

function renderAllocationRibbon(summary: PortfolioSummary): void {
  const card = stkEl('allocation-card');
  if (summary.sectorAllocations.length === 0 || summary.totalMarketValue <= 0) {
    card.hidden = true;
    return;
  }
  card.hidden = false;
  stkEl('btn-clear-sector').hidden = !stkState.sectorFilter;
  stkEl('allocation-sub').textContent = stkState.sectorFilter
    ? `Filtering by ${stkState.sectorFilter}`
    : `${summary.sectorAllocations.length} ${summary.sectorAllocations.length === 1 ? 'sector' : 'sectors'} · click any pill to filter`;

  const bar = stkEl('allocation-bar');
  bar.innerHTML = summary.sectorAllocations
    .map((sec) => {
      const dimmed = stkState.sectorFilter && stkState.sectorFilter !== sec.sector ? ' is-dimmed' : '';
      return `<div class="alloc-seg${dimmed}" data-sector-filter="${stkEscapeHtml(sec.sector)}" style="width:${sec.weightPct.toFixed(2)}%;background:${sec.color}" title="${stkEscapeHtml(sec.sector)}: ${sec.weightPct.toFixed(1)}% (${stkFormatMoney(sec.marketValue, summary.displayCurrency, 0)})"></div>`;
    })
    .join('');

  const legend = stkEl('allocation-legend');
  legend.innerHTML = summary.sectorAllocations
    .map((sec) => {
      const isActive = stkState.sectorFilter === sec.sector;
      const active = isActive ? ' is-active' : '';
      return `<button type="button" class="alloc-chip${active}" data-sector-filter="${stkEscapeHtml(sec.sector)}" aria-pressed="${isActive}">
        <span class="alloc-chip-dot" style="background:${sec.color}"></span>
        <span>${stkEscapeHtml(sec.sector)}</span>
        <strong>${sec.weightPct.toFixed(1)}%</strong>
      </button>`;
    })
    .join('');
}

const STK_MOBILE_SORT_LABELS: Record<SortColumn, string> = {
  marketValue: 'Mkt Value',
  gainLoss: 'Gain / Loss',
  gainLossPct: 'Return %',
  price: 'Price',
  pe: 'P/E Ratio',
  graham: "Graham's Val",
  weight: '% Portfolio',
  shares: 'Quantity',
  avgCost: 'Avg Cost',
  bookCost: 'Book Cost',
  symbol: 'Name (A–Z)'
};

function updateSortHeaders(): void {
  document.querySelectorAll<HTMLButtonElement>('.sort-btn').forEach((btn) => {
    const col = btn.dataset.sort as SortColumn;
    const isSorted = col === stkState.sortBy;
    btn.classList.toggle('is-sorted', isSorted);
    const th = btn.closest('th');
    if (th) {
      th.setAttribute('aria-sort', isSorted ? (stkState.sortDir === 'asc' ? 'ascending' : 'descending') : 'none');
    }
    const arrow = btn.querySelector('.sort-arrow');
    if (arrow) {
      arrow.textContent = isSorted ? (stkState.sortDir === 'asc' ? '▲' : '▼') : '⇅';
    }
  });

  const currentLbl = document.getElementById('mobile-sort-current');
  if (currentLbl) {
    currentLbl.textContent = STK_MOBILE_SORT_LABELS[stkState.sortBy] ?? 'Mkt Value';
  }
  document.querySelectorAll<HTMLButtonElement>('[data-mobile-sort]').forEach((opt) => {
    const active = opt.dataset.mobileSort === stkState.sortBy;
    opt.classList.toggle('active', active);
    opt.setAttribute('aria-checked', active ? 'true' : 'false');
  });
  const dirIcon = document.getElementById('mobile-sort-dir-icon');
  if (dirIcon) {
    dirIcon.textContent = stkState.sortDir === 'asc' ? '▲' : '▼';
  }
  const dirBtn = document.getElementById('btn-mobile-sort-dir');
  if (dirBtn) {
    const label = stkState.sortDir === 'asc' ? 'Ascending (low to high)' : 'Descending (high to low)';
    dirBtn.title = label;
    dirBtn.setAttribute('aria-label', `Sort direction: ${label}. Click to toggle.`);
  }
}

function renderHoldingsTable(summary: PortfolioSummary, flashPriceTicks: boolean): void {
  const tbody = stkEl('holdings-tbody');
  const q = stkState.filterQuery.trim().toLowerCase();

  const filtered = summary.rows.filter((r) => {
    if (stkState.sectorFilter && r.holding.sector !== stkState.sectorFilter) return false;
    if (!q) return true;
    return (
      r.holding.symbol.toLowerCase().includes(q) ||
      r.holding.name.toLowerCase().includes(q) ||
      r.holding.sector.toLowerCase().includes(q) ||
      r.holding.industry.toLowerCase().includes(q)
    );
  });

  const countEl = document.getElementById('mobile-sort-count');
  if (countEl) {
    const total = summary.rows.length;
    countEl.textContent =
      filtered.length === total
        ? `${total} ${total === 1 ? 'Holding' : 'Holdings'}`
        : `${filtered.length} of ${total} Holdings`;
  }

  if (filtered.length === 0) {
    destroyExpandedChart();
    tbody.innerHTML = `<tr class="empty-filter-row"><td colspan="10" style="text-align:center;padding:28px;color:var(--stk-muted);font-size:0.84rem;">No tracked holdings match your current filter.</td></tr>`;
    return;
  }

  // Avoid interrupting the user while actively scrubbing the chart or editing inputs inside an expanded drawer during passive 30s ticks
  if (
    flashPriceTicks &&
    (stkActiveChartInstance?.isScrubbing() ||
      (document.activeElement instanceof HTMLInputElement && tbody.contains(document.activeElement)))
  ) {
    return;
  }

  // Remember focused row/control inside tbody across both passive ticks and user-driven re-renders
  let restoreFocusSelector: string | null = null;
  if (document.activeElement instanceof HTMLElement && tbody.contains(document.activeElement)) {
    const active = document.activeElement;
    if (active.matches('tr.holding-row[data-symbol]')) {
      restoreFocusSelector = `tr.holding-row[data-symbol="${CSS.escape(active.dataset.symbol || '')}"]`;
    } else if (active.dataset.chartRange) {
      restoreFocusSelector = `[data-chart-range="${CSS.escape(active.dataset.chartRange)}"]`;
    } else if (active.dataset.chartStyle) {
      restoreFocusSelector = `[data-chart-style="${CSS.escape(active.dataset.chartStyle)}"]`;
    } else if (active.dataset.infoTab) {
      restoreFocusSelector = `[data-info-tab="${CSS.escape(active.dataset.infoTab)}"]`;
    }
  }

  // If the expanded symbol is still visible, preserve chart canvas cleanly by updating rows or re-mounting chart after innerHTML
  destroyExpandedChart();

  const htmlParts: string[] = [];

  for (const row of filtered) {
    const sym = row.holding.symbol;
    const isExpanded = stkState.expandedSymbol === sym;
    const prevPrice = stkState.prevPrices.get(sym);
    let flashCls = '';
    if (flashPriceTicks && prevPrice && row.price > 0 && Math.abs(row.price - prevPrice) > 0.0001) {
      flashCls = row.price > prevPrice ? ' flash-up' : ' flash-down';
    }

    const dayCls = row.dayChangePercent > 0.001 ? 'is-up' : row.dayChangePercent < -0.001 ? 'is-down' : 'val-muted';
    const glCls =
      row.unrealizedGainLoss === null
        ? 'val-muted'
        : row.unrealizedGainLoss > 0.005
        ? 'is-up'
        : row.unrealizedGainLoss < -0.005
        ? 'is-down'
        : 'val-muted';

    const pe = row.peBubble;
    const g = row.grahamValuation;
    const currency = row.nativeCurrency;
    const showCurBadge = summary.hasMixedCurrencies || currency !== summary.displayCurrency;
    const curBadgeHtml = showCurBadge
      ? `<span class="cur-pill${currency === 'CAD' ? ' is-cad' : ''}" title="Trades in ${stkEscapeHtml(currency)}">${stkEscapeHtml(currency)}</span>`
      : '';
    const convertedHint =
      currency !== summary.displayCurrency
        ? row.fxRateToDisplay > 0
          ? `title="≈ ${stkFormatMoney(row.marketValueDisplay, summary.displayCurrency)} ${summary.displayCurrency}"`
          : `title="FX rate unavailable for ${stkEscapeHtml(currency)}"`
        : '';

    const grahamCellHtml =
      g.intrinsicValue !== null
        ? `<div class="graham-stack" title="${stkEscapeHtml(g.tooltip)}">
             <span class="graham-main">${formatPrice(g.intrinsicValue, currency)}</span>
             <span class="graham-sub-pill" style="background:${g.bgColor};border-color:${g.borderColor};color:${g.textColor}">${stkEscapeHtml(g.badgeLabel)}</span>
           </div>`
        : `<span class="val-muted" title="${stkEscapeHtml(g.tooltip)}">—</span>`;

    const glHtml =
      row.unrealizedGainLoss !== null
        ? `<div class="gl-stack">
             <span class="gl-amt ${glCls}">${stkFormatSignedMoney(row.unrealizedGainLoss, currency)}</span>
             <span class="gl-pct ${glCls}">${formatSignedPercent(row.unrealizedGainLossPct)}</span>
           </div>`
        : `<span class="val-muted">—</span>`;

    htmlParts.push(`
      <tr class="holding-row${isExpanded ? ' is-expanded' : ''}${flashCls}" data-symbol="${stkEscapeHtml(sym)}" tabindex="0" aria-expanded="${isExpanded ? 'true' : 'false'}" title="${isExpanded ? 'Click to collapse chart & fundamentals' : 'Click to expand chart & fundamentals'}">
        <td class="col-name">
          <div class="cell-identity">
            <span class="expand-caret" aria-hidden="true">
              <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round">
                <polyline points="9 6 15 12 9 18" />
              </svg>
            </span>
            <span class="sr-only">${isExpanded ? 'Expanded' : 'Collapsed'}</span>
            ${renderMicroLogoHtml(sym, 'md')}
            <div class="identity-text">
              <span class="ticker-line">
                <span class="country-flag" aria-hidden="true">${countryFlag(row.holding.country)}</span>
                <span class="ticker-sym">${stkEscapeHtml(sym)}</span>
                ${curBadgeHtml}
                ${row.holding.assetType !== 'Stock' ? `<span class="asset-type-pill">${stkEscapeHtml(row.holding.assetType)}</span>` : ''}
              </span>
              <span class="company-sub" title="${stkEscapeHtml(row.holding.name)}">${stkEscapeHtml(row.holding.name)}</span>
            </div>
          </div>
        </td>
        <td class="col-pe" data-label="Valuation">
          <span class="pe-bubble" title="${stkEscapeHtml(pe.tooltip)}" style="background:${pe.bgColor};border-color:${pe.borderColor};color:${pe.textColor}">${stkEscapeHtml(pe.label)}</span>
        </td>
        <td class="col-graham num" data-label="Graham's Valuation">${grahamCellHtml}</td>
        <td class="col-qty num" data-label="Qty">${formatShares(row.holding.shares)}</td>
        <td class="col-price num" data-label="Price">
          <div class="price-stack">
            <span class="price-main">${formatPrice(row.price, currency)}</span>
            <span class="price-sub ${row.dayChangeFresh === false ? 'val-muted' : dayCls}">${
              row.quote
                ? row.dayChangeFresh === false
                  ? 'Cached'
                  : formatSignedPercent(row.dayChangePercent)
                : row.priceSource === 'manual'
                  ? 'Manual'
                  : '—'
            }</span>
          </div>
        </td>
        <td class="col-avg num hide-sm" data-label="Avg Cost">${formatAvgCost(row.holding.avgCost, currency)}</td>
        <td class="col-mkt num val-strong" data-label="Mkt Value" ${convertedHint}>${stkFormatMoney(row.marketValue, currency)}</td>
        <td class="col-book num hide-md" data-label="Book Cost">${row.bookCost !== null ? stkFormatMoney(row.bookCost, currency) : '<span class="val-muted">—</span>'}</td>
        <td class="col-gl num" data-label="Gain / Loss">${glHtml}</td>
        <td class="col-weight num hide-sm" data-label="Weight">
          <div class="weight-cell">
            <span>${formatPercent(row.weightPct, 2)}</span>
            <span class="weight-bar-track" aria-hidden="true">
              <span class="weight-bar-fill" style="width:${Math.min(100, row.weightPct).toFixed(1)}%"></span>
            </span>
          </div>
        </td>
      </tr>
    `);

    if (isExpanded) {
      htmlParts.push(renderExpandedDrawerRowHtml(row, !flashPriceTicks));
    }
  }

  tbody.innerHTML = htmlParts.join('');

  if (restoreFocusSelector) {
    tbody.querySelector<HTMLElement>(restoreFocusSelector)?.focus({ preventScroll: true });
  }

  if (stkState.expandedSymbol) {
    const expandedRow = filtered.find((r) => r.holding.symbol === stkState.expandedSymbol);
    if (expandedRow) {
      mountExpandedChartIfReady(expandedRow);
    }
  }
}

function renderRangeMeterHtml(
  label: string,
  low: number | null,
  high: number | null,
  current: number,
  currency: string
): string {
  if (low === null || high === null || high <= low) {
    return `<div class="info-ledger-row">
      <span class="info-ledger-key">${label}</span>
      <span class="info-ledger-val">—</span>
    </div>`;
  }
  const pct = Math.max(2, Math.min(98, ((current - low) / (high - low)) * 100));
  return `<div class="range-meter-block">
    <div class="range-meter-top">
      <span class="info-ledger-key">${label}</span>
      <span class="info-ledger-val">${formatPrice(low, currency)} – ${formatPrice(high, currency)}</span>
    </div>
    <div class="range-meter-track" aria-hidden="true">
      <div class="range-meter-fill" style="width:${pct.toFixed(1)}%"></div>
      <div class="range-meter-dot" style="left:${pct.toFixed(1)}%"></div>
    </div>
  </div>`;
}

function renderExpandedDrawerRowHtml(row: HoldingValuation, animateDrawer = true): string {
  const sym = row.holding.symbol;
  const q = row.quote;
  const d =
    stkState.expandedDetail && stkState.expandedDetail.symbol === sym
      ? stkState.expandedDetail
      : stkState.details.get(sym) ?? null;
  const currency = d?.currency || q?.currency || row.nativeCurrency;
  const exchange = d?.exchange || q?.exchange || row.holding.exchange || 'US';
  const sector = (d?.sector && d.sector !== 'Other' ? d.sector : null) || row.holding.sector;
  const industry = (d?.industry && d.industry !== 'General' ? d.industry : null) || row.holding.industry;
  const fullName = d?.longName || row.holding.name;

  const ranges: Array<[ChartRange, string]> = [
    ['1d', '1D'],
    ['5d', '5D'],
    ['1mo', '1M'],
    ['3mo', '3M'],
    ['6mo', '6M'],
    ['ytd', 'YTD'],
    ['1y', '1Y'],
    ['3y', '3Y'],
    ['5y', '5Y'],
    ['max', 'MAX']
  ];

  const styles: Array<[ChartStyle, string]> = [
    ['line', 'Line'],
    ['area', 'Area'],
    ['candle', 'Candle']
  ];

  // Period return readout (require matching range so a failed range switch never mislabels stale series)
  let periodReadoutHtml = `<span class="chart-readout-period">Interactive price &amp; volume</span>`;
  const hasMatchingSeries =
    stkState.expandedSeries &&
    stkState.expandedSeries.symbol === sym &&
    stkState.expandedSeries.range === stkState.expandedRange &&
    stkState.expandedSeries.points.length >= 2;
  if (stkState.expandedError) {
    periodReadoutHtml = `<span class="is-down">${stkEscapeHtml(stkState.expandedError)}</span>`;
  } else if (hasMatchingSeries && stkState.expandedSeries) {
    const pts = stkState.expandedSeries.points;
    const base =
      (stkState.expandedSeries.range === '1d' || stkState.expandedSeries.range === 'ytd') &&
      stkState.expandedSeries.previousClose &&
      stkState.expandedSeries.previousClose > 0
        ? stkState.expandedSeries.previousClose
        : pts[0].close;
    const last = pts[pts.length - 1].close;
    const diff = last - base;
    const pct = base > 0 ? (diff / base) * 100 : 0;
    const cls = diff >= 0 ? 'is-up' : 'is-down';
    const seriesCur = stkState.expandedSeries.currency || currency;
    periodReadoutHtml = `<span class="chart-readout-period ${cls}">${stkEscapeHtml(stkState.expandedRange.toUpperCase())} Change: ${stkFormatSignedMoney(diff, seriesCur)} (${formatSignedPercent(pct)})</span>`;
  }

  // Right Panel Content (Quote vs Fundamentals) — prefer live quote over potentially stale detail snapshot
  const price = row.price;
  const dayChg = row.dayChange;
  const dayPct = row.dayChangePercent;
  const chgCls = dayChg > 0.0001 ? 'is-up' : dayChg < -0.0001 ? 'is-down' : 'val-muted';

  const openVal = q?.open ?? d?.open ?? null;
  const prevClose = q?.previousClose ?? d?.previousClose ?? null;
  const vol = q?.volume ?? d?.volume ?? null;
  const avgVol = q?.averageVolume ?? d?.averageVolume ?? null;
  const dayLow = q?.dayLow ?? d?.dayLow ?? null;
  const dayHigh = q?.dayHigh ?? d?.dayHigh ?? null;
  const w52Low = q?.fiftyTwoWeekLow ?? d?.fiftyTwoWeekLow ?? null;
  const w52High = q?.fiftyTwoWeekHigh ?? d?.fiftyTwoWeekHigh ?? null;
  const mktCap = q?.marketCap ?? d?.marketCap ?? null;
  const bid = q?.bid ?? d?.bid ?? null;
  const bidSize = q?.bidSize ?? d?.bidSize ?? null;
  const ask = q?.ask ?? d?.ask ?? null;
  const askSize = q?.askSize ?? d?.askSize ?? null;
  const trailingPE = q?.trailingPE ?? d?.trailingPE ?? null;
  const forwardPE = q?.forwardPE ?? d?.forwardPE ?? null;
  const divYield = q?.dividendYield ?? d?.dividendYield ?? null;
  const graham = evaluateGrahamValuation({
    price,
    currency,
    assetType: row.holding.assetType,
    sector,
    quote: q,
    detail: d,
    customGrowthRate: row.holding.grahamGrowthRate,
    aaaBondYield: getEffectiveAaaYield(),
    isDark: isDarkTheme()
  });

  let volQualHtml = '';
  if (vol !== null && avgVol !== null && avgVol > 0) {
    const above = vol >= avgVol;
    volQualHtml = `<span class="vol-badge ${above ? 'is-up' : 'val-muted'}">(${above ? 'Above Avg' : 'Below Avg'})</span>`;
  }

  // Analyst Consensus Block (also renders Mean Price Target when rating counts are absent)
  let analystHtml = '';
  if (d?.analyst && (d.analyst.total > 0 || d.analyst.targetMeanPrice !== null)) {
    const a = d.analyst;
    const hasRatings = a.total > 0;
    const sellCount = a.sell + a.strongSell;
    const buyCount = a.buy + a.strongBuy;
    const pointerPct = Math.max(5, Math.min(95, a.score * 100));
    const upside =
      a.targetMeanPrice && price > 0 ? ((a.targetMeanPrice - price) / price) * 100 : null;
    analystHtml = `
      <div class="analyst-card">
        <div class="analyst-head">
          <span class="analyst-eye">${hasRatings ? 'Analyst Consensus' : 'Analyst Price Target'}</span>
          ${hasRatings ? `<span class="analyst-overall">${stkEscapeHtml(a.overallLabel)}</span>` : ''}
        </div>
        ${
          hasRatings
            ? `<div class="analyst-bar-wrap">
                 <span class="analyst-pointer" style="left:${pointerPct.toFixed(1)}%" aria-hidden="true"></span>
                 <div class="analyst-bar" aria-hidden="true">
                   <span class="analyst-seg-sell"></span>
                   <span class="analyst-seg-hold"></span>
                   <span class="analyst-seg-buy"></span>
                 </div>
               </div>
               <div class="analyst-counts">
                 <span>Sell ${sellCount}</span>
                 <span>Hold ${a.hold}</span>
                 <span>Buy ${buyCount}</span>
                 <span><strong>${a.total}</strong> analysts</span>
               </div>`
            : ''
        }
        ${
          a.targetMeanPrice
            ? `<div class="analyst-target">
                 <span>Mean Price Target</span>
                 <strong>${formatPrice(a.targetMeanPrice, currency)} ${upside !== null ? `<span class="${upside >= 0 ? 'is-up' : 'is-down'}">(${formatSignedPercent(upside, 1)})</span>` : ''}</strong>
               </div>`
            : ''
        }
      </div>
    `;
  } else if (stkState.expandedLoadingDetail) {
    analystHtml = `<div class="analyst-card"><span style="font-size:0.74rem;color:var(--stk-muted);">Loading fundamentals &amp; analyst consensus…</span></div>`;
  }

  // Quote Tab HTML
  const quoteTabHtml = `
    <div class="quote-hero-row">
      <span class="quote-hero-price">${formatPrice(price, currency)}</span>
      <span class="quote-hero-change ${row.dayChangeFresh === false ? 'val-muted' : chgCls}">${
        row.dayChangeFresh === false
          ? 'Cached quote (>24h)'
          : `${stkFormatSignedMoney(dayChg, currency)} (${formatSignedPercent(dayPct)})`
      }</span>
    </div>
    <div class="info-ledger">
      ${
        bid !== null
          ? `<div class="info-ledger-row">
               <span class="info-ledger-key">Bid / Size</span>
               <span class="info-ledger-val">${formatPrice(bid, currency)}${bidSize ? ` × ${bidSize}` : ''}</span>
             </div>`
          : ''
      }
      ${
        ask !== null
          ? `<div class="info-ledger-row">
               <span class="info-ledger-key">Ask / Size</span>
               <span class="info-ledger-val">${formatPrice(ask, currency)}${askSize ? ` × ${askSize}` : ''}</span>
             </div>`
          : ''
      }
      <div class="info-ledger-row">
        <span class="info-ledger-key">Open / Prev Close</span>
        <span class="info-ledger-val">${formatPrice(openVal, currency)} / ${formatPrice(prevClose, currency)}</span>
      </div>
      <div class="info-ledger-row">
        <span class="info-ledger-key">Volume</span>
        <span class="info-ledger-val">${formatCompactNumber(vol)}${volQualHtml}</span>
      </div>
      <div class="info-ledger-row">
        <span class="info-ledger-key">Market Cap</span>
        <span class="info-ledger-val">${stkFormatCompactMoney(mktCap, majorCurrencyCode(currency))}</span>
      </div>
      <div class="info-ledger-row">
        <span class="info-ledger-key">Graham's Valuation</span>
        <span class="info-ledger-val">
          ${
            graham.intrinsicValue !== null
              ? `${formatPrice(graham.intrinsicValue, currency)} <span class="graham-inline-pill" style="background:${graham.bgColor};border-color:${graham.borderColor};color:${graham.textColor}">${stkEscapeHtml(graham.badgeLabel)}</span>`
              : `<span class="val-muted" title="${stkEscapeHtml(graham.tooltip)}">—</span>`
          }
        </span>
      </div>
      ${renderRangeMeterHtml('Day Range', dayLow, dayHigh, price, currency)}
      ${renderRangeMeterHtml('52-Week Range', w52Low, w52High, price, currency)}
    </div>
    ${analystHtml}
    <div class="quote-timestamp">
      ${(() => {
        const feedName = stkState.lastFeedSource.startsWith('yahoo')
          ? 'Yahoo Finance'
          : stkState.lastFeedSource === 'direct-live' || stkState.lastFeedSource.includes('tradingview')
            ? 'TradingView'
            : 'Market Feed';
        if (q?.marketTime) {
          return `As of ${formatMarketTimestamp(q.marketTime)} · ${feedName}`;
        }
        if (row.priceSource === 'live' && q?.fetchedAt) {
          return `Updated ${formatMarketTimestamp(q.fetchedAt)} · ${feedName}`;
        }
        if (row.priceSource === 'cached' && q?.fetchedAt) {
          return `Cached ${formatMarketTimestamp(q.fetchedAt)} · ${feedName}`;
        }
        if (row.priceSource === 'manual') {
          return 'Manual / cost-basis price';
        }
        return 'Quote unavailable';
      })()}
    </div>
  `;

  // Fundamentals Tab HTML
  const peEval = evaluatePeBubble(trailingPE, sector, industry, isDarkTheme());
  const pinPct = getPeSpectrumPercent(trailingPE, peEval.benchmarkPE);
  const grahamPinPct = getGrahamSpectrumPercent(price, graham.intrinsicValue);
  const grahamCanTune = graham.reason === 'ok';
  const grahamMosLabel =
    graham.marginOfSafetyPct !== null
      ? graham.marginOfSafetyPct >= 0
        ? `${graham.marginOfSafetyPct.toFixed(1)}% margin of safety`
        : `${Math.abs(graham.upsidePct ?? 0).toFixed(1)}% below market price`
      : '';
  const grahamCardHtml = `
    <div class="graham-card">
      <div class="pe-spectrum-head">
        <span class="pe-spectrum-title">Graham's Valuation</span>
        <span class="pe-bubble pe-bubble-sm" title="${stkEscapeHtml(graham.tooltip)}" style="background:${graham.bgColor};border-color:${graham.borderColor};color:${graham.textColor}">${stkEscapeHtml(graham.tierText)}</span>
      </div>
      ${
        graham.intrinsicValue !== null && graham.eps !== null
          ? `
            <div class="graham-hero-row">
              <div class="graham-hero-left">
                <strong class="graham-hero-val">${formatPrice(graham.intrinsicValue, currency)}</strong>
                <span class="graham-hero-sub">vs ${formatPrice(price, currency)} market</span>
              </div>
              <div class="graham-hero-right">
                <strong class="graham-hero-pct ${graham.upsidePct !== null && graham.upsidePct >= 0 ? 'is-up' : 'is-down'}">${formatSignedPercent(graham.upsidePct, 1)}</strong>
                <span class="graham-hero-sub">${stkEscapeHtml(grahamMosLabel)}</span>
              </div>
            </div>
            <div class="pe-spectrum-track" aria-hidden="true">
              <span class="pe-spectrum-mid" title="Fair Value (Price = Graham's Valuation)"></span>
              <span class="pe-spectrum-pin" style="left:${grahamPinPct}%"></span>
            </div>
            <div class="pe-spectrum-scale">
              <span>Undervalued</span>
              <span>Fair ${formatPrice(graham.intrinsicValue, currency)}</span>
              <span>Overvalued</span>
            </div>
            <div class="graham-equation-box" title="Benjamin Graham's revised intrinsic value formula">
              <span class="graham-eq-sym">V = EPS × (8.5 + 2g) × 4.4 ÷ Y</span>
              <span class="graham-eq-nums">${formatPrice(graham.eps, currency)} × (8.5 + 2×${graham.growthRate.toFixed(1)}) × 4.4 ÷ ${graham.bondYield.toFixed(2)} = <strong>${formatPrice(graham.intrinsicValue, currency)}</strong></span>
            </div>
          `
          : `
            <div class="graham-na-note">${stkEscapeHtml(graham.tooltip)}</div>
          `
      }
      ${
        grahamCanTune
          ? `
            <form class="graham-tune-row" data-graham-growth-form="${stkEscapeHtml(sym)}" novalidate>
              <div class="graham-tune-meta">
                <label class="graham-tune-label" for="in-graham-g-${stkEscapeHtml(sym)}">Growth (g)</label>
                <span class="graham-source-tag">${stkEscapeHtml(graham.growthSourceLabel)}${
                  graham.growthWasCapped
                    ? graham.rawGrowthRate !== null && graham.rawGrowthRate < graham.growthRate
                      ? ' · floored'
                      : ' · capped'
                    : ''
                }</span>
              </div>
              <div class="graham-tune-controls">
                <div class="graham-mini-input">
                  <input
                    id="in-graham-g-${stkEscapeHtml(sym)}"
                    type="text"
                    inputmode="decimal"
                    value="${graham.growthRate.toFixed(1)}"
                    data-graham-growth-input="${stkEscapeHtml(sym)}"
                    aria-label="Expected 7 to 10 year annual EPS growth rate percent for ${stkEscapeHtml(sym)}"
                  />
                  <span>%</span>
                </div>
                <button type="submit" class="graham-mini-btn">Set</button>
                ${
                  graham.growthSource === 'custom'
                    ? `<button type="button" class="graham-mini-btn is-ghost" data-graham-growth-reset="${stkEscapeHtml(sym)}" title="Reset to automatic growth estimate">Auto</button>`
                    : ''
                }
                <button type="button" class="graham-mini-btn is-ghost" data-open-aaa-yield="1" title="Edit AAA Corporate Bond Yield (Y)">Y ${graham.bondYield.toFixed(2)}%</button>
              </div>
            </form>
          `
          : ''
      }
    </div>
  `;
  const fundamentalsTabHtml = `
    <div class="pe-spectrum-card">
      <div class="pe-spectrum-head">
        <span class="pe-spectrum-title">P/E vs ${stkEscapeHtml(peEval.benchmarkLabel)}</span>
        <span class="pe-bubble pe-bubble-sm" style="background:${peEval.bgColor};border-color:${peEval.borderColor};color:${peEval.textColor}">${stkEscapeHtml(peEval.label)}</span>
      </div>
      <div class="pe-spectrum-track" aria-hidden="true">
        <span class="pe-spectrum-mid" title="Industry Avg ~${peEval.benchmarkPE.toFixed(1)}"></span>
        ${trailingPE !== null && trailingPE > 0 ? `<span class="pe-spectrum-pin" style="left:${pinPct}%"></span>` : ''}
      </div>
      <div class="pe-spectrum-scale">
        <span>Low (&lt;${(peEval.benchmarkPE * 0.65).toFixed(0)}×)</span>
        <span>Avg ~${peEval.benchmarkPE.toFixed(0)}×</span>
        <span>High (&gt;${(peEval.benchmarkPE * 1.45).toFixed(0)}×)</span>
      </div>
    </div>
    ${grahamCardHtml}
    <div class="info-ledger">
      <div class="info-ledger-row">
        <span class="info-ledger-key">Trailing / Forward P/E</span>
        <span class="info-ledger-val">${trailingPE ? trailingPE.toFixed(2) : '—'} / ${forwardPE ? forwardPE.toFixed(2) : '—'}</span>
      </div>
      <div class="info-ledger-row">
        <span class="info-ledger-key">EPS (TTM) / PEG</span>
        <span class="info-ledger-val">${
          graham.reason === 'ok' && graham.eps !== null && Number.isFinite(graham.eps)
            ? stkFormatMoney(graham.eps, currency, 2)
            : d?.epsTTM !== null && d?.epsTTM !== undefined
              ? stkFormatMoney(d.epsTTM, currency, 2)
              : q?.epsTTM !== null && q?.epsTTM !== undefined
                ? stkFormatMoney(q.epsTTM, currency, 2)
                : '—'
        } / ${(d?.pegRatio ?? q?.pegRatio) !== null && (d?.pegRatio ?? q?.pegRatio) !== undefined ? (d?.pegRatio ?? q?.pegRatio)!.toFixed(2) : '—'}</span>
      </div>
      <div class="info-ledger-row">
        <span class="info-ledger-key">Price / Book · Price / Sales</span>
        <span class="info-ledger-val">${(d?.priceToBook ?? q?.priceToBook) !== null && (d?.priceToBook ?? q?.priceToBook) !== undefined ? (d?.priceToBook ?? q?.priceToBook)!.toFixed(2) : '—'} · ${d?.priceToSales !== null && d?.priceToSales !== undefined ? d.priceToSales.toFixed(2) : '—'}</span>
      </div>
      <div class="info-ledger-row">
        <span class="info-ledger-key">Dividend Yield · Beta</span>
        <span class="info-ledger-val">${divYield ? `${divYield.toFixed(2)}%` : '—'} · ${d?.beta !== null && d?.beta !== undefined ? d.beta.toFixed(2) : '—'}</span>
      </div>
      <div class="info-ledger-row">
        <span class="info-ledger-key">Profit / Operating Margin</span>
        <span class="info-ledger-val">${d?.profitMargins !== null && d?.profitMargins !== undefined ? `${d.profitMargins.toFixed(1)}%` : '—'} / ${d?.operatingMargins !== null && d?.operatingMargins !== undefined ? `${d.operatingMargins.toFixed(1)}%` : '—'}</span>
      </div>
      <div class="info-ledger-row">
        <span class="info-ledger-key">ROE · Revenue Growth</span>
        <span class="info-ledger-val">${d?.returnOnEquity !== null && d?.returnOnEquity !== undefined ? `${d.returnOnEquity.toFixed(1)}%` : '—'} · ${(d?.revenueGrowth ?? q?.revenueGrowth) !== null && (d?.revenueGrowth ?? q?.revenueGrowth) !== undefined ? formatSignedPercent((d?.revenueGrowth ?? q?.revenueGrowth)!, 1) : '—'}</span>
      </div>
      <div class="info-ledger-row">
        <span class="info-ledger-key">Enterprise Value</span>
        <span class="info-ledger-val">${stkFormatCompactMoney(d?.enterpriseValue, majorCurrencyCode(d?.financialCurrency || currency))}</span>
      </div>
    </div>
    ${d?.summary ? `<p class="company-overview-box" title="${stkEscapeHtml(d.summary)}">${stkEscapeHtml(d.summary)}</p>` : ''}
  `;

  return `
    <tr class="detail-row" data-detail-for="${stkEscapeHtml(sym)}">
      <td colspan="10">
        <div class="detail-drawer${animateDrawer ? '' : ' no-animate'}">
          <div class="detail-header">
            <div class="detail-title-group">
              <span class="detail-title">${stkEscapeHtml(fullName)}</span>
              <span class="detail-exchange">${stkEscapeHtml(exchange)} : ${stkEscapeHtml(sym)}</span>
              <span class="detail-sector-tag">${stkEscapeHtml(sector)}${industry && industry !== sector ? ` · ${stkEscapeHtml(industry)}` : ''}</span>
            </div>
            <div class="detail-header-actions">
              <button type="button" class="btn-subtle" data-drawer-adjust="${stkEscapeHtml(sym)}">Adjust Shares (+/−)</button>
              <button type="button" class="btn-subtle btn-drawer-collapse" data-drawer-close="1" aria-label="Collapse stock details">
                <span>Collapse</span>
                <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                  <polyline points="18 15 12 9 6 15" />
                </svg>
              </button>
            </div>
          </div>

          <div class="detail-grid">
            <div class="detail-chart-pane">
              <div class="chart-controls-bar">
                <div class="range-pills" role="group" aria-label="Chart time period">
                  ${ranges
                    .map(
                      ([rVal, rLbl]) =>
                        `<button type="button" class="range-btn${stkState.expandedRange === rVal ? ' active' : ''}" data-chart-range="${rVal}">${rLbl}</button>`
                    )
                    .join('')}
                </div>
                <div class="chart-style-group" role="group" aria-label="Chart display type">
                  ${styles
                    .map(
                      ([sVal, sLbl]) =>
                        `<button type="button" class="style-btn${stkState.expandedChartStyle === sVal ? ' active' : ''}" data-chart-style="${sVal}">${sLbl}</button>`
                    )
                    .join('')}
                </div>
              </div>

              <div class="chart-readout-strip">
                ${periodReadoutHtml}
                <div class="chart-readout-ohlcv" id="chart-hover-ohlcv">Hover or drag across chart to inspect OHLCV</div>
              </div>

              <div class="chart-canvas-stage">
                <div id="expanded-chart-mount" style="width:100%;height:100%;"></div>
                ${
                  stkState.expandedLoadingChart
                    ? `<div class="chart-loading-overlay"><span class="mini-spinner"></span><span>Loading ${stkEscapeHtml(stkState.expandedRange.toUpperCase())} chart…</span></div>`
                    : stkState.expandedError
                      ? `<div class="chart-error-overlay"><span>${stkEscapeHtml(stkState.expandedError)}</span><button type="button" class="graham-mini-btn" data-retry-chart="${stkEscapeHtml(sym)}">Retry chart</button></div>`
                      : ''
                }
              </div>

              <div class="detail-position-foot">
                <span>Your Position: <strong>${formatShares(row.holding.shares)} shares</strong></span>
                <span>Avg Cost: <strong>${formatAvgCost(row.holding.avgCost, currency)}</strong></span>
                <span>Book Cost: <strong>${row.bookCost !== null ? stkFormatMoney(row.bookCost, currency) : '—'}</strong></span>
                <span>Portfolio Weight: <strong>${formatPercent(row.weightPct, 2)}</strong></span>
              </div>
            </div>

            <div class="detail-info-pane">
              <div class="info-tabs" role="tablist" aria-label="Stock details">
                <button type="button" id="info-tab-quote" class="info-tab-btn${stkState.expandedInfoTab === 'quote' ? ' active' : ''}" data-info-tab="quote" role="tab" aria-selected="${stkState.expandedInfoTab === 'quote'}" aria-controls="info-panel-active" tabindex="${stkState.expandedInfoTab === 'quote' ? '0' : '-1'}">Quote</button>
                <button type="button" id="info-tab-fundamentals" class="info-tab-btn${stkState.expandedInfoTab === 'fundamentals' ? ' active' : ''}" data-info-tab="fundamentals" role="tab" aria-selected="${stkState.expandedInfoTab === 'fundamentals'}" aria-controls="info-panel-active" tabindex="${stkState.expandedInfoTab === 'fundamentals' ? '0' : '-1'}">Fundamentals</button>
              </div>
              <div class="info-tab-panel" id="info-panel-active" role="tabpanel" aria-labelledby="info-tab-${stkState.expandedInfoTab}">
                ${stkState.expandedInfoTab === 'quote' ? quoteTabHtml : fundamentalsTabHtml}
              </div>
            </div>
          </div>
        </div>
      </td>
    </tr>
  `;
}

function destroyExpandedChart(): void {
  if (stkActiveChartInstance) {
    stkActiveChartInstance.destroy();
    stkActiveChartInstance = null;
  }
}

function mountExpandedChartIfReady(row: HoldingValuation): void {
  const mount = document.getElementById('expanded-chart-mount');
  if (!mount) return;
  if (
    !stkState.expandedSeries ||
    stkState.expandedSeries.symbol !== row.holding.symbol ||
    stkState.expandedSeries.range !== stkState.expandedRange ||
    stkState.expandedError
  ) {
    return;
  }

  const hoverEl = document.getElementById('chart-hover-ohlcv');
  const currency = stkState.expandedSeries.currency || row.quote?.currency || row.nativeCurrency;

  stkActiveChartInstance = new StockChartInstance(mount, {
    series: stkState.expandedSeries,
    style: stkState.expandedChartStyle,
    avgCost: row.holding.avgCost,
    grahamValue: row.grahamValuation.intrinsicValue,
    onHover: (info) => {
      if (!hoverEl) return;
      if (!info) {
        hoverEl.textContent = 'Hover or drag across chart to inspect OHLCV';
        return;
      }
      const p = info.point;
      hoverEl.innerHTML = `
        <span><strong>${stkEscapeHtml(info.dateLabel)}</strong></span>
        <span>O ${formatPrice(p.open, currency)}</span>
        <span>H ${formatPrice(p.high, currency)}</span>
        <span>L ${formatPrice(p.low, currency)}</span>
        <span>C <strong>${formatPrice(p.close, currency)}</strong></span>
        <span>Vol ${formatCompactNumber(p.volume)}</span>
      `;
    }
  });
}

async function toggleExpandSymbol(symbol: string): Promise<void> {
  const sym = symbol.toUpperCase();
  if (stkState.expandedSymbol === sym) {
    stkState.expandedSymbol = null;
    destroyExpandedChart();
    renderPortfolioScreen();
    return;
  }

  stkState.expandedSymbol = sym;
  stkState.expandedSeries = null;
  stkState.expandedDetail = getFreshDetailsMap().get(sym) ?? null;
  stkState.expandedError = null;
  stkState.expandedLoadingChart = true;
  stkState.expandedLoadingDetail = true;
  renderPortfolioScreen();

  // Fetch chart and fundamentals in parallel on opening (skip redundant initial render inside loadExpandedChart)
  void loadExpandedChart(sym, stkState.expandedRange, true);
  void loadExpandedDetail(sym);
}

async function loadExpandedChart(symbol: string, range: ChartRange, skipInitialRender = false): Promise<void> {
  const reqId = ++stkChartReqSeq;
  stkState.expandedRange = range;
  stkState.expandedSeries = null;
  stkState.expandedLoadingChart = true;
  stkState.expandedError = null;
  if (!skipInitialRender) renderPortfolioScreen();

  try {
    const quote = stkState.quotes.get(symbol.toUpperCase());
    const holding = stkState.holdings.find((h) => h.symbol.toUpperCase() === symbol.toUpperCase());
    const quoteFresh = quote !== undefined && Math.max(0, Date.now() - quote.fetchedAt) < 24 * 60 * 60_000;
    const freshPrevClose = quoteFresh && quote.previousClose && quote.previousClose > 0 ? quote.previousClose : null;
    const scaleRefPrice = freshPrevClose ?? quote?.price ?? holding?.manualPrice ?? holding?.avgCost ?? null;
    const series = await fetchStockChart(symbol, range, undefined, freshPrevClose, scaleRefPrice);
    if (reqId !== stkChartReqSeq || stkState.expandedSymbol !== symbol || stkState.expandedRange !== range) return;
    stkState.expandedSeries = series;
  } catch (err) {
    if (reqId !== stkChartReqSeq || stkState.expandedSymbol !== symbol || stkState.expandedRange !== range) return;
    stkState.expandedError = err instanceof Error ? err.message : 'Chart data unavailable';
  } finally {
    if (reqId === stkChartReqSeq && stkState.expandedSymbol === symbol && stkState.expandedRange === range) {
      stkState.expandedLoadingChart = false;
      renderPortfolioScreen();
    }
  }
}

async function loadExpandedDetail(symbol: string): Promise<void> {
  const reqId = ++stkDetailReqSeq;
  stkState.expandedLoadingDetail = true;
  try {
    const detail = await fetchStockDetail(symbol);
    stkState.details.set(symbol.toUpperCase(), detail);
    if (reqId !== stkDetailReqSeq || stkState.expandedSymbol !== symbol) return;
    stkState.expandedDetail = detail;

    // Enrich holding's sector & industry if improved by live Yahoo/TradingView profile (normalizing to GICS)
    const h = stkState.holdings.find((item) => item.symbol === symbol);
    const normalizedSector = normalizeGicsSector(detail.sector, 'Other');
    if (h && normalizedSector !== 'Other' && (h.sector === 'Other' || h.sector === 'Equity')) {
      h.sector = normalizedSector;
      h.industry = detail.industry;
      if (!stkState.sharedPreview) persistActiveTab(false);
    }
  } catch {
    // Graceful fallback: Quote tab already displays all v7 quote fields
  } finally {
    if (reqId === stkDetailReqSeq && stkState.expandedSymbol === symbol) {
      stkState.expandedLoadingDetail = false;
      renderPortfolioScreen();
    }
  }
}

/* =========================================================================
   SCREEN 2: Add / Subtract Stocks Composer & Instant Autocomplete
   ========================================================================= */

function getHeldSymbolsSet(): Set<string> {
  return new Set(stkState.holdings.map((h) => h.symbol.toUpperCase()));
}

function updateAutocomplete(query: string, openDropdown = true): void {
  const held = getHeldSymbolsSet();
  const local = searchLocalCatalog(query, held, 12);
  stkState.suggestions = local;
  stkState.activeSuggestionIdx = local.length > 0 ? 0 : -1;
  stkState.dropdownOpen = openDropdown;
  renderAutocompleteDropdown(query);

  // Trigger debounced Yahoo Finance global search when user types >= 2 chars
  if (stkRemoteSearchTimer !== null) window.clearTimeout(stkRemoteSearchTimer);
  const trimmed = query.trim();
  if (trimmed.length >= 2) {
    const token = ++stkLatestRemoteSearchToken;
    stkRemoteSearchTimer = window.setTimeout(async () => {
      const remote = await searchRemoteSymbols(trimmed, getHeldSymbolsSet());
      if (token !== stkLatestRemoteSearchToken) return;
      if (!stkState.dropdownOpen) return;
      const prevActiveSym =
        stkState.activeSuggestionIdx >= 0
          ? stkState.suggestions[stkState.activeSuggestionIdx]?.symbol
          : undefined;
      stkState.suggestions = mergeSearchSuggestions(searchLocalCatalog(trimmed, getHeldSymbolsSet(), 10), remote, 14, trimmed);
      if (prevActiveSym) {
        const preservedIdx = stkState.suggestions.findIndex((s) => s.symbol === prevActiveSym);
        stkState.activeSuggestionIdx = preservedIdx >= 0 ? preservedIdx : stkState.suggestions.length > 0 ? 0 : -1;
      } else if (stkState.activeSuggestionIdx >= stkState.suggestions.length) {
        stkState.activeSuggestionIdx = stkState.suggestions.length > 0 ? 0 : -1;
      }
      renderAutocompleteDropdown(trimmed);
    }, 200);
  }
}

function renderAutocompleteDropdown(query: string): void {
  const dropdown = stkEl('autocomplete-list');
  const input = stkEl<HTMLInputElement>('in-stock-search');
  const prefillEl = stkEl('prefill-hint');
  const prefillTxt = stkEl('prefill-hint-text');

  stkEl('btn-search-clear').hidden = !query.trim();

  const activeSug = stkState.suggestions[Math.max(0, stkState.activeSuggestionIdx)];
  const hint = getInlinePrefillHint(query, activeSug);
  if (hint && query.trim() && (!stkState.selectedSuggestion || stkState.selectedSuggestion.symbol !== activeSug?.symbol)) {
    prefillTxt.textContent = hint;
    prefillEl.hidden = false;
  } else {
    prefillEl.hidden = true;
  }

  if (!stkState.dropdownOpen) {
    dropdown.hidden = true;
    input.setAttribute('aria-expanded', 'false');
    input.removeAttribute('aria-activedescendant');
    return;
  }

  dropdown.hidden = false;
  input.setAttribute('aria-expanded', 'true');

  if (stkState.suggestions.length === 0) {
    input.removeAttribute('aria-activedescendant');
    dropdown.innerHTML = `<div class="ac-empty">No matches yet for "${stkEscapeHtml(query)}". Press Enter to look up exact ticker directly.</div>`;
    return;
  }

  const activeIdx =
    stkState.activeSuggestionIdx >= 0 && stkState.activeSuggestionIdx < stkState.suggestions.length
      ? stkState.activeSuggestionIdx
      : -1;
  if (activeIdx >= 0) {
    input.setAttribute('aria-activedescendant', `ac-opt-${activeIdx}`);
  } else {
    input.removeAttribute('aria-activedescendant');
  }

  dropdown.innerHTML = stkState.suggestions
    .map((item, idx) => {
      const active = idx === stkState.activeSuggestionIdx ? ' is-active' : '';
      const exchBadge = item.isTsx
        ? `<span class="ac-tsx-badge">${stkEscapeHtml(item.exchange || 'TSX')} · CAD</span>`
        : item.isSp500
        ? `<span class="ac-sp-badge">S&amp;P 500</span>`
        : item.exchange
        ? `<span class="ac-sp-badge">${stkEscapeHtml(item.exchange)}${item.currency ? ` · ${stkEscapeHtml(item.currency)}` : ''}</span>`
        : '';
      return `
        <button type="button" class="ac-item${active}" role="option" tabindex="-1" id="ac-opt-${idx}" aria-selected="${idx === stkState.activeSuggestionIdx}" data-ac-idx="${idx}">
          ${renderMicroLogoHtml(item.symbol, 'sm')}
          <span class="ac-body">
            <span class="ac-top">
              <span class="country-flag" aria-hidden="true">${countryFlag(item.country)}</span>
              <span class="ac-sym">${highlightMatch(item.symbol, query)}</span>
              ${exchBadge}
              ${item.isEtf ? `<span class="ac-sp-badge">ETF</span>` : ''}
              ${item.inPortfolio ? `<span class="ac-held-badge">Held</span>` : ''}
            </span>
            <span class="ac-name">${highlightMatch(item.name, query)}</span>
          </span>
          <span class="ac-sector">${stkEscapeHtml(item.sector)}</span>
        </button>
      `;
    })
    .join('');

  if (activeIdx >= 0) {
    const activeOpt = document.getElementById(`ac-opt-${activeIdx}`);
    activeOpt?.scrollIntoView({ block: 'nearest' });
  }
}

export function normalizeEnteredTicker(raw: string): string {
  const rawSym = raw.trim().toUpperCase().replace(/[^A-Z0-9.\-^=]/g, '').slice(0, 16);
  if (!rawSym) return '';
  // Preserve international exchange suffixes while normalizing class-share dots (TECK.B.TO -> TECK-B.TO, BRK.B -> BRK-B)
  const exchMatch = rawSym.match(
    /^(.+)\.(TO|V|NE|CN|L|AX|PA|DE|T|HK|SW|AS|BR|SS|SZ|KS|KQ|SI|NZ|CO|ST|OL|HE|VI|WA|MI|MC|NS|BO|TW|TWO|SA|JO|TA|MX)$/
  );
  return exchMatch
    ? `${exchMatch[1].replace(/\./g, '-')}.${exchMatch[2]}`
    : rawSym.replace(/\./g, '-');
}

export function validateCustomApiBaseUrl(raw: string): { ok: boolean; normalized: string } {
  const trimmed = raw.trim().replace(/\/+$/, '');
  if (!trimmed) return { ok: true, normalized: '' };
  try {
    const parsed = new URL(trimmed);
    const isLocalHttp =
      parsed.protocol === 'http:' &&
      (parsed.hostname === 'localhost' || parsed.hostname === '127.0.0.1' || parsed.hostname === '[::1]');
    if (parsed.protocol === 'https:' || isLocalHttp) {
      return { ok: true, normalized: trimmed };
    }
    return { ok: false, normalized: '' };
  } catch {
    return { ok: false, normalized: '' };
  }
}

async function selectStockForComposer(
  symbolOrSuggestion: string | SearchSuggestion,
  preferredMode?: PositionActionMode
): Promise<void> {
  const held = getHeldSymbolsSet();
  let suggestion: SearchSuggestion;
  if (typeof symbolOrSuggestion === 'string') {
    const sym = normalizeEnteredTicker(symbolOrSuggestion);
    if (!sym) {
      stkShowToast('Enter a valid ticker symbol.');
      return;
    }
    const existing = stkState.holdings.find((h) => h.symbol === sym);
    const cat = STK_CATALOG_BY_SYMBOL.get(sym);
    const isTsx = Boolean(cat?.isTsx) || /\.(TO|V|NE|CN)$/.test(sym);
    suggestion = {
      symbol: sym,
      name: existing?.name || cat?.name || sym,
      sector: existing?.sector || cat?.sector || 'Other',
      industry: existing?.industry || cat?.industry || 'General',
      country: existing?.country || cat?.country || inferCountryFromSymbol(sym),
      exchange: existing?.exchange || cat?.exchange || (isTsx ? 'TSX' : undefined),
      currency: existing?.currency || cat?.currency || inferCurrency(sym),
      isSp500: Boolean(cat?.isSp500),
      isTsx,
      isEtf: Boolean(cat?.isEtf),
      dualSymbol: cat?.dualSymbol,
      source: 'catalog',
      inPortfolio: held.has(sym)
    };
  } else {
    suggestion = symbolOrSuggestion;
  }

  stkState.selectedSuggestion = suggestion;
  stkState.selectedQuote = stkState.quotes.get(suggestion.symbol) ?? null;
  stkState.dropdownOpen = false;

  const searchInput = stkEl<HTMLInputElement>('in-stock-search');
  searchInput.value = `${suggestion.symbol} — ${suggestion.name}`;
  stkEl('autocomplete-list').hidden = true;
  searchInput.setAttribute('aria-expanded', 'false');
  searchInput.removeAttribute('aria-activedescendant');
  stkEl('prefill-hint').hidden = true;
  stkEl('btn-search-clear').hidden = false;

  const existing = stkState.holdings.find((h) => h.symbol === suggestion.symbol);
  if (preferredMode) {
    setComposerMode(preferredMode);
  } else {
    setComposerMode('add');
  }

  // Pre-fill existing cost in Set Exact mode matching active costEntryMode (perShare vs total invested)
  if (stkState.composerMode === 'set' && existing) {
    stkEl<HTMLInputElement>('in-shares').value = String(existing.shares);
    if (existing.avgCost !== null) {
      const prefillCost =
        stkState.costEntryMode === 'total'
          ? Math.round(existing.avgCost * existing.shares * 100) / 100
          : existing.avgCost;
      stkEl<HTMLInputElement>('in-cost').value = String(prefillCost);
    } else {
      stkEl<HTMLInputElement>('in-cost').value = '';
    }
  } else {
    stkEl<HTMLInputElement>('in-shares').value = '';
    stkEl<HTMLInputElement>('in-cost').value = '';
  }
  syncCostPlaceholder();

  stkState.selectedQuoteStatus = stkState.selectedQuote ? 'loaded' : 'loading';
  renderSelectedStockBanner();
  renderComposerPreview();
  // Focus synchronously inside the user gesture so iOS Safari opens the numeric keyboard cleanly
  stkEl<HTMLInputElement>('in-shares').focus();

  // Fetch fresh live quote for the selected ticker immediately (exact symbol match only — never fall back to wrong quote)
  try {
    const res = await fetchLiveQuotes([suggestion.symbol]);
    const q = res.quotes.find((item) => item.symbol.toUpperCase() === suggestion.symbol.toUpperCase());
    if (stkState.selectedSuggestion?.symbol === suggestion.symbol) {
      if (q) {
        stkState.quotes.set(q.symbol.toUpperCase(), q);
        saveCachedQuotes(stkState.quotes);
        stkState.selectedQuote = q;
        stkState.selectedQuoteStatus = 'loaded';
        if (suggestion.name === suggestion.symbol && q.name) {
          stkState.selectedSuggestion = { ...suggestion, name: q.name, exchange: q.exchange };
        }
      } else if (!stkState.selectedQuote) {
        stkState.selectedQuoteStatus = 'unavailable';
      }
      syncCostPlaceholder();
      renderSelectedStockBanner();
      renderComposerPreview();
    }
  } catch {
    if (stkState.selectedSuggestion?.symbol === suggestion.symbol && !stkState.selectedQuote) {
      stkState.selectedQuoteStatus = 'unavailable';
      renderSelectedStockBanner();
    }
  }
}

function setComposerMode(mode: PositionActionMode): void {
  stkState.composerMode = mode;
  document.querySelectorAll<HTMLButtonElement>('[data-pos-mode]').forEach((btn) => {
    const active = btn.dataset.posMode === mode;
    btn.classList.toggle('active', active);
    btn.setAttribute('aria-checked', active ? 'true' : 'false');
    btn.tabIndex = active ? 0 : -1;
  });

  const sharesLabel = stkEl('label-shares');
  const costGroup = stkEl('cost-field-group');
  const pillsContainer = stkEl('shares-quick-pills');

  if (mode === 'add') {
    sharesLabel.textContent = 'Shares to add';
    costGroup.hidden = false;
    pillsContainer.innerHTML = [1, 5, 10, 25, 50, 100]
      .map((n) => `<button type="button" class="micro-pill" data-quick-qty="${n}">+${n}</button>`)
      .join('');
  } else if (mode === 'subtract') {
    sharesLabel.textContent = 'Shares to subtract';
    costGroup.hidden = true;
    pillsContainer.innerHTML = [
      ['1', '−1'],
      ['5', '−5'],
      ['10', '−10'],
      ['25%', '−25%'],
      ['50%', '−50%'],
      ['100%', 'All']
    ]
      .map(([v, lbl]) => `<button type="button" class="micro-pill" data-quick-sub="${v}">${lbl}</button>`)
      .join('');
  } else {
    sharesLabel.textContent = 'Exact shares held';
    costGroup.hidden = false;
    pillsContainer.innerHTML = [10, 25, 50, 100, 250]
      .map((n) => `<button type="button" class="micro-pill" data-quick-qty="${n}">${n}</button>`)
      .join('');
    const existing = stkState.selectedSuggestion
      ? stkState.holdings.find((h) => h.symbol === stkState.selectedSuggestion!.symbol)
      : null;
    if (existing) {
      const sharesInputEl = stkEl<HTMLInputElement>('in-shares');
      const costInputEl = stkEl<HTMLInputElement>('in-cost');
      if (!sharesInputEl.value.trim()) {
        sharesInputEl.value = String(existing.shares);
      }
      if (existing.avgCost !== null && !costInputEl.value.trim()) {
        const typedShares = parseNumericInput(sharesInputEl.value);
        const refShares = Number.isFinite(typedShares) && typedShares > 0 ? typedShares : existing.shares;
        const prefillCost =
          stkState.costEntryMode === 'total'
            ? Math.round(existing.avgCost * refShares * 100) / 100
            : existing.avgCost;
        costInputEl.value = String(prefillCost);
      }
    }
  }

  renderComposerPreview();
}

function renderSelectedStockBanner(): void {
  const banner = stkEl('selected-stock-banner');
  const note = stkEl('existing-holding-note');
  const sel = stkState.selectedSuggestion;

  if (!sel) {
    banner.hidden = true;
    note.hidden = true;
    return;
  }

  banner.hidden = false;
  stkEl('selected-logo-slot').innerHTML = renderMicroLogoHtml(sel.symbol, 'md');
  stkEl('selected-flag').innerHTML = countryFlag(sel.country);
  stkEl('selected-symbol').textContent = sel.symbol;
  stkEl('selected-name').textContent = sel.name;
  const q = stkState.selectedQuote ?? stkState.quotes.get(sel.symbol) ?? null;
  const selCur = q?.currency || sel.currency || inferCurrency(sel.symbol);
  const costPrefixEl = document.getElementById('cost-currency-prefix');
  if (costPrefixEl) {
    costPrefixEl.textContent = currencySymbolPrefix(selCur);
  }
  const exchTag = sel.exchange ? `${sel.exchange} · ${selCur}` : selCur;
  stkEl('selected-sector').textContent = `${exchTag} · ${sel.sector}${sel.industry && sel.industry !== sel.sector ? ` · ${sel.industry}` : ''}`;
  stkEl('selected-pe-slot').innerHTML = renderPeBubbleHtml(q?.trailingPE ?? null, sel.sector, sel.industry, true);
  const selExisting = stkState.holdings.find((h) => h.symbol === sel.symbol);
  const selGrahamSlot = stkEl('selected-graham-slot');
  if (q && q.price > 0) {
    const selGraham = evaluateGrahamValuation({
      price: q.price,
      currency: selCur,
      assetType: inferAssetType({ isEtf: sel.isEtf, sector: sel.sector, name: sel.name }),
      sector: sel.sector,
      quote: q,
      detail: stkState.details.get(sel.symbol.toUpperCase()) ?? null,
      customGrowthRate: selExisting?.grahamGrowthRate,
      aaaBondYield: getEffectiveAaaYield(),
      isDark: isDarkTheme()
    });
    selGrahamSlot.innerHTML =
      selGraham.intrinsicValue !== null
        ? `<span class="pe-bubble pe-bubble-sm" title="${stkEscapeHtml(selGraham.tooltip)}" style="background:${selGraham.bgColor};border-color:${selGraham.borderColor};color:${selGraham.textColor}">Graham ${stkEscapeHtml(formatPrice(selGraham.intrinsicValue, selCur))} (${stkEscapeHtml(selGraham.badgeLabel)})</span>`
        : '';
  } else {
    selGrahamSlot.innerHTML = '';
  }

  if (q && q.price > 0) {
    stkEl('selected-price').textContent = formatWithCurrencyCode(formatPrice(q.price, selCur), selCur);
    const chgEl = stkEl('selected-change');
    const isFresh = !q.fetchedAt || Date.now() - q.fetchedAt < 24 * 60 * 60_000;
    if (isFresh) {
      chgEl.textContent = `${stkFormatSignedMoney(q.dayChange, selCur)} (${formatSignedPercent(q.dayChangePercent)}) today`;
      chgEl.className = `selected-change ${q.dayChange >= 0 ? 'is-up' : 'is-down'}`;
    } else {
      chgEl.textContent = `Cached quote (${formatTimeShort(q.fetchedAt)})`;
      chgEl.className = 'selected-change';
    }
  } else {
    stkEl('selected-price').textContent = '—';
    stkEl('selected-change').textContent =
      stkState.selectedQuoteStatus === 'unavailable'
        ? `Trades in ${selCur} · Live quote unavailable (you can still add manually)`
        : `Trades in ${selCur} · Live quote pending`;
    stkEl('selected-change').className = 'selected-change';
  }

  const existing = stkState.holdings.find((h) => h.symbol === sel.symbol);
  if (existing) {
    const val = (q?.price ?? existing.manualPrice ?? existing.avgCost ?? 0) * existing.shares;
    note.hidden = false;
    note.innerHTML = renderExistingHoldingNoteHtml(existing.shares, existing.avgCost, val, selCur);
  } else {
    note.hidden = true;
  }
}

export function renderExistingHoldingNoteHtml(
  shares: number,
  avgCost: number | null,
  val: number,
  currency: string
): string {
  const safeCur = stkEscapeHtml(currency);
  return `Currently in portfolio: <strong>${stkEscapeHtml(formatShares(shares))} shares</strong>${avgCost !== null ? ` · Avg cost <strong>${stkEscapeHtml(formatAvgCost(avgCost, currency))}</strong>` : ''}${val > 0 ? ` · Value <strong>${stkEscapeHtml(stkFormatMoney(val, currency))} ${safeCur}</strong>` : ''}`;
}

export function validateComposerCostInput(
  rawCostStr: string,
  shares: number,
  composerMode: PositionActionMode,
  costEntryMode: 'perShare' | 'total'
): { ok: boolean; avgCost: number | null; clearAvgCost: boolean; error?: string } {
  const trimmed = rawCostStr.trim();
  if (composerMode === 'subtract' || trimmed === '') {
    return { ok: true, avgCost: null, clearAvgCost: false };
  }
  // Normalize unambiguous European decimal commas and strip currency prefixes/suffixes, spaces, and commas
  const normalized = normalizeStkDecimalComma(trimmed);
  const stripped = normalized
    .replace(STK_ISO_CURRENCY_CODE_RE, '')
    .trim()
    .replace(/^(?:CA\$|US\$|A\$|NZ\$|HK\$|S\$|R\$|NT\$|MX\$|C\$|kr\.?|zł|Rs\.?|R|\$|£|€|¥|₹|₩|₪)\s*/i, '')
    .replace(/\s*(?:CA\$|US\$|A\$|NZ\$|HK\$|S\$|R\$|NT\$|MX\$|C\$|kr\.?|zł|Rs\.?|\$|£|€|¥|₹|₩|₪)$/i, '')
    .replace(/[\s,]/g, '')
    .replace(/%$/, '');
  if (!/^(?:\d+(?:\.\d+)?|\.\d+)$/.test(stripped)) {
    return { ok: false, avgCost: null, clearAvgCost: false, error: 'Enter a valid positive cost basis' };
  }
  const parsed = Number(stripped);
  if (!Number.isFinite(parsed) || parsed < 0) {
    return { ok: false, avgCost: null, clearAvgCost: false, error: 'Enter a valid positive cost basis' };
  }
  if (parsed === 0) {
    if (composerMode === 'set') {
      return { ok: true, avgCost: null, clearAvgCost: true };
    }
    return { ok: false, avgCost: null, clearAvgCost: false, error: 'Cost basis must be greater than 0' };
  }
  const avgCost = costEntryMode === 'total' ? (shares > 0 ? parsed / shares : null) : parsed;
  if (avgCost !== null && avgCost > STK_MAX_AVG_COST) {
    return { ok: false, avgCost: null, clearAvgCost: false, error: 'Average cost exceeds maximum limit' };
  }
  return { ok: true, avgCost, clearAvgCost: false };
}

function renderComposerPreview(): void {
  const preview = stkEl('composer-preview');
  const submitBtn = stkEl<HTMLButtonElement>('btn-submit-position');
  const sel = stkState.selectedSuggestion;

  submitBtn.classList.toggle('is-subtract', stkState.composerMode === 'subtract');

  if (!sel) {
    preview.hidden = true;
    submitBtn.disabled = true;
    submitBtn.textContent = 'Select a Stock Above';
    return;
  }

  const existing = stkState.holdings.find((h) => h.symbol === sel.symbol);
  const rawSharesStr = stkEl<HTMLInputElement>('in-shares').value.trim();
  const sharesInput = parseNumericInput(rawSharesStr);
  const belowMinPositive = Number.isFinite(sharesInput) && sharesInput > 0 && sharesInput < STK_MIN_SHARES;
  const aboveMaxShares = Number.isFinite(sharesInput) && sharesInput > STK_MAX_SHARES;
  const validShares = Number.isFinite(sharesInput) && sharesInput >= STK_MIN_SHARES && sharesInput <= STK_MAX_SHARES;
  const validZeroSet =
    stkState.composerMode === 'set' && existing && rawSharesStr !== '' && Number.isFinite(sharesInput) && sharesInput === 0;
  const livePrice = stkState.selectedQuote?.price ?? stkState.quotes.get(sel.symbol)?.price ?? existing?.manualPrice ?? 0;

  if (stkState.composerMode === 'subtract' && !existing) {
    preview.hidden = true;
    submitBtn.disabled = true;
    submitBtn.textContent = `${sel.symbol} is not in your portfolio`;
    return;
  }

  if (belowMinPositive) {
    preview.hidden = true;
    submitBtn.disabled = true;
    submitBtn.textContent = `Minimum share increment is ${STK_MIN_SHARES}`;
    return;
  }

  if (aboveMaxShares) {
    preview.hidden = true;
    submitBtn.disabled = true;
    submitBtn.textContent = 'Maximum share count exceeded';
    return;
  }

  if (!validShares && !validZeroSet) {
    preview.hidden = true;
    submitBtn.disabled = true;
    submitBtn.textContent =
      stkState.composerMode === 'add'
        ? `Enter Shares to Add (${sel.symbol})`
        : stkState.composerMode === 'subtract'
          ? `Enter Shares to Subtract (${sel.symbol})`
          : `Enter Share Count (${sel.symbol})`;
    return;
  }

  const sharesVal = validShares ? sharesInput : 0;
  const rawCostStr = stkEl<HTMLInputElement>('in-cost').value.trim();
  const costCheck = validateComposerCostInput(rawCostStr, sharesVal, stkState.composerMode, stkState.costEntryMode);
  if (!costCheck.ok) {
    preview.hidden = true;
    submitBtn.disabled = true;
    submitBtn.textContent = costCheck.error || 'Enter a valid positive cost basis';
    return;
  }
  const clearAvgCost = costCheck.clearAvgCost;
  const avgCostVal = costCheck.avgCost;
  const simulated = mutateHoldings(stkState.holdings, {
    symbol: sel.symbol,
    name: sel.name,
    shares: sharesVal,
    avgCost: avgCostVal,
    clearAvgCost,
    mode: stkState.composerMode,
    sector: sel.sector,
    industry: sel.industry,
    country: sel.country,
    exchange: sel.exchange
  });

  if (simulated.action === 'noop') {
    preview.hidden = true;
    submitBtn.disabled = true;
    submitBtn.textContent = `Enter a valid ticker symbol (${sel.symbol})`;
    return;
  }

  const nextHolding = simulated.holdings.find((h) => h.symbol === sel.symbol);
  const resultingShares = nextHolding?.shares ?? 0;
  const resultingAvg = nextHolding?.avgCost ?? null;
  const selCur = stkState.selectedQuote?.currency || sel.currency || inferCurrency(sel.symbol);
  const estVal = resultingShares * (livePrice || resultingAvg || 0);

  preview.hidden = false;
  stkEl('prev-qty').textContent = resultingShares > 0 ? `${formatShares(resultingShares)} sh` : 'Removed (0)';
  stkEl('prev-avg').textContent = formatAvgCost(resultingAvg, selCur);
  stkEl('prev-val').textContent = resultingShares > 0 ? `${stkFormatMoney(estVal, selCur)} ${selCur}` : '$0.00';

  submitBtn.disabled = false;
  if (stkState.composerMode === 'add') {
    submitBtn.textContent = existing
      ? `Add +${formatShares(sharesVal)} Shares to ${sel.symbol}`
      : `Add ${formatShares(sharesVal)} Shares of ${sel.symbol}`;
  } else if (stkState.composerMode === 'subtract') {
    submitBtn.textContent =
      resultingShares <= 0
        ? `Remove All ${sel.symbol} Shares`
        : `Subtract −${formatShares(sharesVal)} Shares of ${sel.symbol}`;
  } else {
    submitBtn.textContent =
      resultingShares <= 0
        ? `Remove ${sel.symbol} Position`
        : `Set ${sel.symbol} to ${formatShares(sharesVal)} Shares`;
  }
}

function renderDeskList(): void {
  const summary = getCurrentSummary();
  stkEl('desk-count').textContent = String(summary.holdingCount);
  stkEl('desk-total-pill').textContent = `${stkFormatMoney(summary.totalMarketValue, summary.displayCurrency)} ${summary.displayCurrency}`;

  const list = stkEl('desk-list');
  if (summary.rows.length === 0) {
    list.innerHTML = `<div class="desk-empty">No stocks tracked yet. Use the search box on the left to add any US (S&amp;P 500) or Canadian (TSX .TO / dual-listed) stock or ETF.</div>`;
    return;
  }

  list.innerHTML = summary.rows
    .map((r) => {
      const sym = r.holding.symbol;
      const cur = r.nativeCurrency;
      const pe = r.peBubble;
      return `
        <div class="desk-row" data-desk-sym="${stkEscapeHtml(sym)}">
          <div class="desk-row-left">
            ${renderMicroLogoHtml(sym, 'sm')}
            <div class="desk-row-info">
              <div class="desk-row-sym-line">
                <span class="country-flag" aria-hidden="true">${countryFlag(r.holding.country)}</span>
                <span class="desk-row-sym">${stkEscapeHtml(sym)}</span>
                <span class="cur-pill${cur === 'CAD' ? ' is-cad' : ''}">${stkEscapeHtml(cur)}</span>
                <span class="pe-bubble pe-bubble-sm" style="background:${pe.bgColor};border-color:${pe.borderColor};color:${pe.textColor}">${stkEscapeHtml(pe.label)}</span>
              </div>
              <div class="desk-row-sub">
                ${stkFormatMoney(r.marketValue, cur)} · ${formatPrice(r.price, cur)}${r.holding.avgCost !== null ? ` · Avg ${formatAvgCost(r.holding.avgCost, cur)}` : ''}
              </div>
            </div>
          </div>
          <div class="desk-row-controls">
            <div class="desk-qty-stepper" aria-label="Quick adjust ${stkEscapeHtml(sym)} shares">
              <button type="button" class="step-btn" data-desk-step="-1" data-sym="${stkEscapeHtml(sym)}" title="Subtract 1 share of ${stkEscapeHtml(sym)}" aria-label="Subtract 1 share of ${stkEscapeHtml(sym)}">−</button>
              <span class="step-qty">${formatShares(r.holding.shares)}</span>
              <button type="button" class="step-btn" data-desk-step="1" data-sym="${stkEscapeHtml(sym)}" title="Add 1 share of ${stkEscapeHtml(sym)}" aria-label="Add 1 share of ${stkEscapeHtml(sym)}">+</button>
            </div>
            <button type="button" class="desk-icon-btn" data-desk-edit="${stkEscapeHtml(sym)}" title="Edit or subtract ${stkEscapeHtml(sym)} in composer" aria-label="Edit ${stkEscapeHtml(sym)}">✎</button>
            <button type="button" class="desk-icon-btn is-remove" data-desk-remove="${stkEscapeHtml(sym)}" title="Remove ${stkEscapeHtml(sym)} from portfolio" aria-label="Remove ${stkEscapeHtml(sym)}">×</button>
          </div>
        </div>
      `;
    })
    .join('');
}

function renderAll(flashPriceTicks = false): void {
  renderPortfolioTabsBar();
  renderPortfolioScreen(flashPriceTicks);
  if (stkState.screen === 'manage') {
    renderSelectedStockBanner();
    renderComposerPreview();
    renderDeskList();
  }
  if (stkState.shareModalOpen) {
    renderShareModal();
  }
}

function syncCostPlaceholder(): void {
  const costInput = stkEl<HTMLInputElement>('in-cost');
  const isTotal = stkState.costEntryMode === 'total';
  const selSym = stkState.selectedSuggestion?.symbol.toUpperCase();
  const existing = selSym ? stkState.holdings.find((h) => h.symbol.toUpperCase() === selSym) : undefined;
  const hasExistingCost = existing?.avgCost !== null && existing?.avgCost !== undefined;
  if (stkState.composerMode === 'set' && hasExistingCost) {
    costInput.placeholder = isTotal
      ? 'Blank keeps avg cost · 0 clears'
      : 'Blank keeps avg cost · 0 clears';
  } else if (stkState.composerMode === 'add' && stkState.selectedQuote && stkState.selectedQuote.price > 0) {
    const p = stkState.selectedQuote.price;
    const pFmt = p < 1 ? p.toFixed(4) : p.toFixed(2);
    costInput.placeholder = hasExistingCost
      ? isTotal
        ? 'Total cost (blank clears avg cost)'
        : `Live: ${pFmt} (blank clears avg cost)`
      : isTotal
        ? 'Total cost invested (optional)'
        : `Live: ${pFmt} (optional)`;
  } else if (stkState.composerMode === 'add' && hasExistingCost) {
    costInput.placeholder = isTotal ? 'Total cost (blank clears avg cost)' : 'e.g. 220.50 (blank clears avg cost)';
  } else {
    costInput.placeholder = isTotal ? 'e.g. 5,000.00' : 'e.g. 220.50 (or leave blank)';
  }
}

function syncCostModeLabels(): void {
  const isTotal = stkState.costEntryMode === 'total';
  stkEl('label-cost').innerHTML = isTotal
    ? 'Total amount invested <span class="opt-tag">(optional)</span>'
    : 'Average cost per share <span class="opt-tag">(optional)</span>';
  stkEl('btn-cost-mode-toggle').textContent = isTotal ? 'Enter per-share' : 'Enter total $';
  syncCostPlaceholder();
}

/* =========================================================================
   Event Binding
   ========================================================================= */

function stkBindEvents(): void {
  // Display Currency Switch (USD <-> CAD)
  document.querySelectorAll<HTMLButtonElement>('[data-display-cur]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const cur = btn.dataset.displayCur as DisplayCurrency;
      if (cur !== 'USD' && cur !== 'CAD') return;
      stkState.displayCurrency = cur;
      if (stkState.sharedPreview) {
        const curPreview = stkState.sharedPreview.payload.tabs[stkState.sharedPreview.activePreviewIdx];
        if (curPreview) curPreview.displayCurrency = cur;
      } else {
        persistActiveTab(true);
      }
      saveUiPrefs();
      renderAll();
      stkShowToast(`Portfolio totals switched to ${cur}.`);
    });
  });

  // Continuously Savable Portfolio Tabs Bar (roving arrow-key navigation + external Add Tab button)
  const bindArrowKeyGroup = (
    container: HTMLElement | null,
    selector: string,
    activate: (btn: HTMLButtonElement) => void
  ) => {
    container?.addEventListener('keydown', (e) => {
      if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight' && e.key !== 'Home' && e.key !== 'End') return;
      const items = Array.from(container.querySelectorAll<HTMLButtonElement>(selector)).filter((b) => !b.disabled);
      if (items.length < 2) return;
      const curIdx = items.indexOf(document.activeElement as HTMLButtonElement);
      if (curIdx < 0) return;
      e.preventDefault();
      let nextIdx = curIdx;
      if (e.key === 'ArrowRight') nextIdx = (curIdx + 1) % items.length;
      else if (e.key === 'ArrowLeft') nextIdx = (curIdx - 1 + items.length) % items.length;
      else if (e.key === 'Home') nextIdx = 0;
      else if (e.key === 'End') nextIdx = items.length - 1;
      const nextBtn = items[nextIdx];
      if (nextBtn) {
        nextBtn.focus();
        activate(nextBtn);
      }
    });
  };

  bindArrowKeyGroup(document.querySelector<HTMLElement>('.hero-currency-switch'), '[data-display-cur]', (btn) => {
    btn.click();
  });
  bindArrowKeyGroup(document.querySelector<HTMLElement>('.screen-tabs'), '[data-screen]', (btn) => {
    btn.click();
  });
  bindArrowKeyGroup(stkEl('portfolio-tabs-list'), '[data-portfolio-tab]', (btn) => {
    if (btn.dataset.portfolioTab) switchToTab(btn.dataset.portfolioTab);
  });
  bindArrowKeyGroup(document.querySelector<HTMLElement>('[aria-labelledby="label-pos-mode"]'), '[data-pos-mode]', (btn) => {
    if (btn.dataset.posMode) setComposerMode(btn.dataset.posMode as PositionActionMode);
  });
  bindArrowKeyGroup(document.querySelector<HTMLElement>('[aria-labelledby="label-share-scope"]'), '[data-share-scope]', (btn) => {
    btn.click();
  });
  bindArrowKeyGroup(document.querySelector<HTMLElement>('[aria-labelledby="label-share-privacy"]'), '[data-share-privacy]', (btn) => {
    btn.click();
  });

  stkEl('portfolio-tabs-list').addEventListener('click', (e) => {
    const target = e.target as HTMLElement;
    const tabBtn = target.closest<HTMLButtonElement>('[data-portfolio-tab]');
    if (tabBtn && tabBtn.dataset.portfolioTab) {
      switchToTab(tabBtn.dataset.portfolioTab);
    }
  });

  document.getElementById('btn-tab-add')?.addEventListener('click', () => addNewPortfolioTab());

  stkEl('portfolio-tabs-list').addEventListener('dblclick', (e) => {
    const tabBtn = (e.target as HTMLElement).closest<HTMLButtonElement>('[data-portfolio-tab]');
    if (tabBtn && tabBtn.dataset.portfolioTab) {
      if (tabBtn.dataset.portfolioTab !== stkState.activeTabId || stkState.sharedPreview) {
        switchToTab(tabBtn.dataset.portfolioTab);
      }
      openTabRenameBar();
    }
  });

  stkEl('btn-tab-rename').addEventListener('click', () => openTabRenameBar());
  stkEl('btn-tab-duplicate').addEventListener('click', () => duplicateActivePortfolioTab());
  stkEl('btn-tab-delete').addEventListener('click', () => requestDeleteActiveTab());
  stkEl('btn-tab-share').addEventListener('click', () => openShareModal());

  stkEl('tab-rename-row').addEventListener('submit', (e) => {
    e.preventDefault();
    submitTabRename(stkEl<HTMLInputElement>('in-tab-rename').value);
  });

  stkEl('btn-tab-rename-cancel').addEventListener('click', () => {
    stkState.tabEditMode = 'none';
    renderPortfolioTabsBar();
    document.getElementById('btn-tab-rename')?.focus();
  });

  stkEl('btn-tab-delete-confirm').addEventListener('click', () => confirmDeleteActiveTab());
  stkEl('btn-tab-delete-cancel').addEventListener('click', () => {
    stkState.tabEditMode = 'none';
    renderPortfolioTabsBar();
    document.getElementById('btn-tab-delete')?.focus();
  });

  // Shared Portfolio Preview Banner
  stkEl('btn-shared-save').addEventListener('click', () => saveSharedPreviewToTabs());
  stkEl('btn-shared-dismiss').addEventListener('click', () => dismissSharedPreview());
  stkEl('shared-preview-tabs').addEventListener('click', (e) => {
    const btn = (e.target as HTMLElement).closest<HTMLButtonElement>('[data-shared-preview-idx]');
    if (!btn || !stkState.sharedPreview) return;
    const idx = Number(btn.dataset.sharedPreviewIdx);
    if (!Number.isFinite(idx) || idx < 0 || idx >= stkState.sharedPreview.payload.tabs.length) return;
    stkState.sharedPreview.activePreviewIdx = idx;
    resetTransientViewState();
    syncStateFromActiveView();
    renderAll();
  });

  // Atelier Share Modal
  stkEl('btn-share-close').addEventListener('click', () => closeShareModal());
  stkEl('share-modal-backdrop').addEventListener('click', (e) => {
    if (e.target === stkEl('share-modal-backdrop')) closeShareModal();
  });

  document.querySelectorAll<HTMLButtonElement>('[data-share-scope]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const scope = btn.dataset.shareScope as 'current' | 'all';
      if (scope !== 'current' && scope !== 'all') return;
      stkState.shareScope = scope;
      renderShareModal();
    });
  });

  document.querySelectorAll<HTMLButtonElement>('[data-share-privacy]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const mode = btn.dataset.sharePrivacy as SharePrivacyMode;
      if (mode !== 'full' && mode !== 'noCost' && mode !== 'tickersOnly') return;
      stkState.sharePrivacy = mode;
      renderShareModal();
    });
  });

  stkEl<HTMLInputElement>('in-share-url').addEventListener('click', (e) => {
    (e.target as HTMLInputElement).select();
  });

  stkEl('btn-share-copy-link').addEventListener('click', async () => {
    const ctx = getShareableContext();
    const ok = await copyTextToClipboard(ctx.url);
    const btn = stkEl('btn-share-copy-link');
    if (ok) {
      btn.textContent = '✓ Copied';
      btn.classList.add('is-copied');
      if (stkCopyBtnTimer !== null) window.clearTimeout(stkCopyBtnTimer);
      stkCopyBtnTimer = window.setTimeout(() => {
        btn.textContent = 'Copy Link';
        btn.classList.remove('is-copied');
      }, 1800);
      stkShowToast('Shareable portfolio link copied.');
    } else {
      stkEl<HTMLInputElement>('in-share-url').select();
      stkShowToast('Select and copy the link above.');
    }
  });

  stkEl('btn-share-copy-text').addEventListener('click', async () => {
    if (stkState.shareScope === 'all' || stkState.holdings.length === 0) {
      await ensureAllTabsQuotesForShare();
    } else if (stkShareQuotesPromise) {
      await stkShareQuotesPromise;
    }
    const ctx = getShareableContext();
    const summaryText = formatPortfolioShareText(ctx.summaryForText, {
      portfolioLabel: ctx.title,
      shareUrl: ctx.url,
      privacyMode: stkState.sharePrivacy,
      extraTabCount: ctx.extraTabs
    });
    const ok = await copyTextToClipboard(summaryText);
    stkShowToast(ok ? 'Portfolio summary & link copied.' : 'Unable to copy summary text.');
  });

  stkEl('btn-share-native').addEventListener('click', async () => {
    if (typeof navigator.share !== 'function') return;
    const ctx = getShareableContext();
    const summaryText = formatPortfolioShareText(ctx.summaryForText, {
      portfolioLabel: ctx.title,
      shareUrl: ctx.url,
      privacyMode: stkState.sharePrivacy,
      extraTabCount: ctx.extraTabs
    });
    try {
      // Avoid duplicating URL inside text when also passing `url` to Web Share API
      const textWithoutUrl = summaryText.replace(/\n\nOpen interactive live view:.*$/s, '');
      await navigator.share({
        title: `True Stock Tracker — ${ctx.title}`,
        text: textWithoutUrl,
        url: ctx.url
      });
    } catch {
      // user cancelled native share sheet
    }
  });

  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      if (stkState.shareModalOpen) closeShareModal();
      if (stkState.tabEditMode !== 'none') {
        const prevMode = stkState.tabEditMode;
        stkState.tabEditMode = 'none';
        renderPortfolioTabsBar();
        const triggerId = prevMode === 'delete' ? 'btn-tab-delete' : 'btn-tab-rename';
        document.getElementById(triggerId)?.focus();
      }
    }
  });

  // Screen Switcher
  document.querySelectorAll<HTMLButtonElement>('[data-screen]').forEach((btn) => {
    btn.addEventListener('click', () => switchScreen(btn.dataset.screen as ScreenMode));
  });

  stkEl('btn-hero-manage').addEventListener('click', () => switchScreen('manage'));
  stkEl('btn-table-add').addEventListener('click', () => switchScreen('manage'));
  stkEl('btn-empty-add').addEventListener('click', () => switchScreen('manage'));
  stkEl('btn-back-portfolio').addEventListener('click', () => switchScreen('portfolio'));

  // Auto-Refresh 30s Switch
  const autoToggle = stkEl<HTMLInputElement>('toggle-auto-refresh');
  autoToggle.checked = stkState.autoRefresh;
  autoToggle.addEventListener('change', () => {
    stkState.autoRefresh = autoToggle.checked;
    stkState.countdown = STK_AUTO_REFRESH_SECONDS;
    try {
      localStorage.setItem(STK_AUTO_REFRESH_STORAGE_KEY, stkState.autoRefresh ? '1' : '0');
    } catch {
      // ignore
    }
    updateFeedStatusUI();
    stkShowToast(stkState.autoRefresh ? 'Auto-refresh enabled (every 30s).' : 'Auto-refresh paused.');
  });

  document.addEventListener('visibilitychange', () => {
    if (!document.hidden && stkState.autoRefresh && stkState.holdings.length > 0) {
      if (!stkState.lastUpdatedAt || Date.now() - stkState.lastUpdatedAt > 28_000) {
        void refreshPortfolioQuotes(false);
      }
    }
  });

  // Portfolio Filter & Sector Allocation Filter
  stkEl<HTMLInputElement>('in-portfolio-filter').addEventListener('input', (e) => {
    stkState.filterQuery = (e.target as HTMLInputElement).value;
    renderPortfolioScreen();
  });

  stkEl('allocation-card').addEventListener('click', (e) => {
    const target = (e.target as HTMLElement).closest<HTMLElement>('[data-sector-filter]');
    if (!target) return;
    const sec = target.dataset.sectorFilter || null;
    stkState.sectorFilter = stkState.sectorFilter === sec ? null : sec;
    renderPortfolioScreen();
  });

  stkEl('btn-clear-sector').addEventListener('click', () => {
    stkState.sectorFilter = null;
    renderPortfolioScreen();
  });

  // Sortable Table Headers (Desktop) & Mobile Sort Bar
  document.querySelectorAll<HTMLButtonElement>('.sort-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      const col = btn.dataset.sort as SortColumn;
      if (stkState.sortBy === col) {
        stkState.sortDir = stkState.sortDir === 'asc' ? 'desc' : 'asc';
      } else {
        stkState.sortBy = col;
        stkState.sortDir = col === 'symbol' ? 'asc' : 'desc';
      }
      saveUiPrefs();
      renderPortfolioScreen();
    });
  });

  const mobileSortWrap = stkEl('mobile-sort-menu-wrap');
  const mobileSortBtn = stkEl('btn-mobile-sort');
  const mobileSortPopover = stkEl('mobile-sort-popover');

  const setMobileSortOpen = (open: boolean, options?: { focusMenu?: boolean; returnFocus?: boolean }) => {
    mobileSortWrap.classList.toggle('is-open', open);
    mobileSortPopover.hidden = !open;
    mobileSortBtn.setAttribute('aria-expanded', open ? 'true' : 'false');
    if (open && options?.focusMenu) {
      const target =
        mobileSortPopover.querySelector<HTMLButtonElement>('[data-mobile-sort].active') ??
        mobileSortPopover.querySelector<HTMLButtonElement>('[data-mobile-sort]');
      target?.focus();
    } else if (!open && options?.returnFocus) {
      mobileSortBtn.focus();
    }
  };

  mobileSortBtn.addEventListener('click', (e) => {
    e.stopPropagation();
    setMobileSortOpen(mobileSortPopover.hidden);
  });

  mobileSortBtn.addEventListener('keydown', (e) => {
    if (e.key === 'ArrowDown' || e.key === 'Enter' || e.key === ' ') {
      if (mobileSortPopover.hidden) {
        e.preventDefault();
        setMobileSortOpen(true, { focusMenu: true });
      }
    }
  });

  mobileSortPopover.addEventListener('keydown', (e) => {
    const items = Array.from(mobileSortPopover.querySelectorAll<HTMLButtonElement>('[data-mobile-sort]'));
    if (items.length === 0) return;
    const idx = items.indexOf(document.activeElement as HTMLButtonElement);
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      items[(idx + 1 + items.length) % items.length]?.focus();
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      items[(idx - 1 + items.length) % items.length]?.focus();
    } else if (e.key === 'Home') {
      e.preventDefault();
      items[0]?.focus();
    } else if (e.key === 'End') {
      e.preventDefault();
      items[items.length - 1]?.focus();
    } else if (e.key === 'Escape') {
      e.preventDefault();
      setMobileSortOpen(false, { returnFocus: true });
    }
  });

  mobileSortPopover.addEventListener('click', (e) => {
    const opt = (e.target as HTMLElement).closest<HTMLButtonElement>('[data-mobile-sort]');
    if (!opt || !opt.dataset.mobileSort) return;
    const col = opt.dataset.mobileSort as SortColumn;
    if (stkState.sortBy === col) {
      stkState.sortDir = stkState.sortDir === 'asc' ? 'desc' : 'asc';
    } else {
      stkState.sortBy = col;
      stkState.sortDir = col === 'symbol' ? 'asc' : 'desc';
    }
    setMobileSortOpen(false);
    saveUiPrefs();
    renderPortfolioScreen();
  });

  // Graham's Valuation AAA Corporate Bond Yield (Y) Popover
  const grahamYieldControl = stkEl('graham-yield-control');
  const grahamYieldBtn = stkEl('btn-graham-yield');
  const grahamYieldPopover = stkEl('graham-yield-popover');
  const grahamYieldInput = stkEl<HTMLInputElement>('in-aaa-yield');

  const setGrahamYieldOpen = (open: boolean) => {
    grahamYieldControl.classList.toggle('is-open', open);
    grahamYieldPopover.hidden = !open;
    grahamYieldBtn.setAttribute('aria-expanded', open ? 'true' : 'false');
    if (open) {
      syncAaaYieldUI();
      grahamYieldInput.value = getEffectiveAaaYield().toFixed(2);
      void refreshAaaBondYield(false);
      window.setTimeout(() => {
        grahamYieldInput.focus();
        grahamYieldInput.select();
      }, 20);
    }
  };

  grahamYieldBtn.addEventListener('click', (e) => {
    e.stopPropagation();
    setGrahamYieldOpen(grahamYieldPopover.hidden);
  });

  stkEl('graham-yield-form').addEventListener('submit', (e) => {
    e.preventDefault();
    const val = parseNumericInput(grahamYieldInput.value);
    if (!Number.isFinite(val) || val < STK_GRAHAM_YIELD_MIN || val > STK_GRAHAM_YIELD_MAX) {
      stkShowToast(`Enter a valid AAA bond yield between ${STK_GRAHAM_YIELD_MIN}% and ${STK_GRAHAM_YIELD_MAX}%.`);
      return;
    }
    stkState.customAaaYield = Math.round(val * 100) / 100;
    saveUiPrefs();
    setGrahamYieldOpen(false);
    renderAll();
    stkShowToast(`Graham's AAA bond yield (Y) set to ${stkState.customAaaYield.toFixed(2)}%.`);
  });

  stkEl('btn-aaa-yield-reset').addEventListener('click', () => {
    stkState.customAaaYield = null;
    saveUiPrefs();
    setGrahamYieldOpen(false);
    renderAll();
    const srcLabel =
      stkState.liveAaaYieldSource === 'fred-daaa'
        ? 'live FRED'
        : stkState.liveAaaYieldSource === 'tv-us20y-spread'
          ? 'estimated (20Y+65bp)'
          : stkState.liveAaaYieldSource === 'cached'
            ? 'cached'
            : 'fallback benchmark';
    stkShowToast(`Reset AAA bond yield (Y) to ${srcLabel} ${stkState.liveAaaYield.toFixed(2)}%.`);
  });

  mobileSortWrap.addEventListener('focusout', (e) => {
    const next = e.relatedTarget as Node | null;
    if (next && !mobileSortWrap.contains(next)) {
      setMobileSortOpen(false);
    }
  });

  grahamYieldControl.addEventListener('focusout', (e) => {
    const next = e.relatedTarget as Node | null;
    if (next && !grahamYieldControl.contains(next)) {
      setGrahamYieldOpen(false);
    }
  });

  document.addEventListener('click', (e) => {
    const target = e.target as Node;
    if (!mobileSortWrap.contains(target)) {
      setMobileSortOpen(false);
    }
    if (!grahamYieldPopover.hidden && !grahamYieldControl.contains(target)) {
      setGrahamYieldOpen(false);
    }
  });

  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      if (!mobileSortPopover.hidden) {
        setMobileSortOpen(false, { returnFocus: true });
      }
      if (!grahamYieldPopover.hidden) {
        setGrahamYieldOpen(false);
        grahamYieldBtn.focus();
      }
    }
  });

  stkEl('btn-mobile-sort-dir').addEventListener('click', () => {
    stkState.sortDir = stkState.sortDir === 'asc' ? 'desc' : 'asc';
    saveUiPrefs();
    renderPortfolioScreen();
  });

  // Holdings Table Row Click (Expand/Collapse) & Expanded Drawer Controls
  stkEl('holdings-tbody').addEventListener('submit', (e) => {
    const form = (e.target as HTMLElement).closest<HTMLFormElement>('[data-graham-growth-form]');
    if (!form) return;
    e.preventDefault();
    const sym = (form.dataset.grahamGrowthForm || '').toUpperCase();
    const input = form.querySelector<HTMLInputElement>('[data-graham-growth-input]');
    if (!sym || !input) return;
    const raw = input.value.trim();
    const holding = stkState.holdings.find((h) => h.symbol.toUpperCase() === sym);
    if (!holding) return;
    if (!raw) {
      const res = updateHoldingGrahamGrowthRate(stkState.holdings, sym, undefined, stkState.sharedPreview !== null);
      if (res.shouldPersist) persistActiveTab(true);
      renderAll();
      stkShowToast(`Reset ${sym} growth rate (g) to automatic estimate.`);
      return;
    }
    const parsed = parseNumericInput(raw);
    if (
      !Number.isFinite(parsed) ||
      parsed < STK_GRAHAM_CUSTOM_GROWTH_MIN ||
      parsed > STK_GRAHAM_CUSTOM_GROWTH_MAX
    ) {
      stkShowToast(
        `Enter an expected growth rate (g) between ${STK_GRAHAM_CUSTOM_GROWTH_MIN}% and ${STK_GRAHAM_CUSTOM_GROWTH_MAX}%.`
      );
      return;
    }
    const res = updateHoldingGrahamGrowthRate(stkState.holdings, sym, parsed, stkState.sharedPreview !== null);
    if (res.shouldPersist) persistActiveTab(true);
    renderAll();
    stkShowToast(`Updated ${sym} Graham growth rate (g) to ${(Math.round(parsed * 10) / 10).toFixed(1)}%.`);
  });

  stkEl('holdings-tbody').addEventListener('click', (e) => {
    const target = e.target as HTMLElement;

    const grahamResetBtn = target.closest<HTMLButtonElement>('[data-graham-growth-reset]');
    if (grahamResetBtn) {
      const sym = (grahamResetBtn.dataset.grahamGrowthReset || '').toUpperCase();
      const res = updateHoldingGrahamGrowthRate(stkState.holdings, sym, undefined, stkState.sharedPreview !== null);
      if (res.updated) {
        if (res.shouldPersist) persistActiveTab(true);
        renderAll();
        stkShowToast(`Reset ${sym} growth rate (g) to automatic estimate.`);
      }
      return;
    }

    if (target.closest('[data-open-aaa-yield]')) {
      e.stopPropagation();
      setGrahamYieldOpen(true);
      grahamYieldBtn.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
      return;
    }

    const retryChartBtn = target.closest<HTMLButtonElement>('[data-retry-chart]');
    if (retryChartBtn && stkState.expandedSymbol) {
      void loadExpandedChart(stkState.expandedSymbol, stkState.expandedRange);
      return;
    }

    const rangeBtn = target.closest<HTMLButtonElement>('[data-chart-range]');
    if (rangeBtn && stkState.expandedSymbol) {
      stkState.expandedRange = rangeBtn.dataset.chartRange as ChartRange;
      saveUiPrefs();
      void loadExpandedChart(stkState.expandedSymbol, stkState.expandedRange);
      return;
    }

    const styleBtn = target.closest<HTMLButtonElement>('[data-chart-style]');
    if (styleBtn && stkState.expandedSymbol) {
      stkState.expandedChartStyle = styleBtn.dataset.chartStyle as ChartStyle;
      saveUiPrefs();
      renderPortfolioScreen();
      return;
    }

    const tabBtn = target.closest<HTMLButtonElement>('[data-info-tab]');
    if (tabBtn) {
      stkState.expandedInfoTab = tabBtn.dataset.infoTab as 'quote' | 'fundamentals';
      renderPortfolioScreen();
      return;
    }

    const adjustBtn = target.closest<HTMLButtonElement>('[data-drawer-adjust]');
    if (adjustBtn) {
      switchScreen('manage', adjustBtn.dataset.drawerAdjust, 'set');
      return;
    }

    if (target.closest('[data-drawer-close]')) {
      stkState.expandedSymbol = null;
      destroyExpandedChart();
      renderPortfolioScreen();
      return;
    }

    const rowEl = target.closest<HTMLTableRowElement>('tr.holding-row');
    if (rowEl && rowEl.dataset.symbol) {
      void toggleExpandSymbol(rowEl.dataset.symbol);
    }
  });

  stkEl('holdings-tbody').addEventListener('keydown', (e) => {
    const targetEl = e.target as HTMLElement;
    const infoTabBtn = targetEl.closest<HTMLButtonElement>('[data-info-tab]');
    if (infoTabBtn && (e.key === 'ArrowLeft' || e.key === 'ArrowRight' || e.key === 'Home' || e.key === 'End')) {
      const tabs = Array.from(infoTabBtn.parentElement?.querySelectorAll<HTMLButtonElement>('[data-info-tab]') ?? []);
      if (tabs.length >= 2) {
        const curIdx = tabs.indexOf(infoTabBtn);
        e.preventDefault();
        const nextIdx =
          e.key === 'Home'
            ? 0
            : e.key === 'End'
              ? tabs.length - 1
              : (curIdx + (e.key === 'ArrowRight' ? 1 : -1) + tabs.length) % tabs.length;
        const nextTab = tabs[nextIdx];
        if (nextTab && nextTab.dataset.infoTab) {
          stkState.expandedInfoTab = nextTab.dataset.infoTab as 'quote' | 'fundamentals';
          renderPortfolioScreen();
          stkEl('holdings-tbody').querySelector<HTMLButtonElement>(`[data-info-tab="${stkState.expandedInfoTab}"]`)?.focus();
        }
      }
      return;
    }
    if (e.key !== 'Enter' && e.key !== ' ') return;
    const rowEl = targetEl.closest<HTMLTableRowElement>('tr.holding-row');
    if (rowEl && rowEl.dataset.symbol) {
      e.preventDefault();
      void toggleExpandSymbol(rowEl.dataset.symbol);
    }
  });

  // CSV Export
  stkEl('btn-csv').addEventListener('click', () => {
    const summary = getCurrentSummary();
    if (summary.holdingCount === 0) {
      stkShowToast('No holdings to export.');
      return;
    }
    const csv = exportPortfolioCsv(summary);
    const blob = new Blob(['\uFEFF', csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    const slug = stkState.sharedPreview
      ? 'shared'
      : `tab-${getActiveTabIndex() + 1}`;
    a.download = `true-stock-tracker-${slug}-${new Date().toISOString().slice(0, 10)}.csv`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 4000);
    stkShowToast('Exported portfolio CSV.');
  });

  // Sample Portfolio Buttons (with instant Undo targeting the exact originating tab)
  const loadSample = () => {
    const prevHoldings = stkState.holdings.map((h) => ({ ...h }));
    stkState.holdings = createSamplePortfolio();
    persistActiveTab(true);
    const targetTabId = stkState.activeTabId;
    stkState.expandedSymbol = null;
    stkState.sectorFilter = null;
    renderAll();
    void refreshPortfolioQuotes(false);
    const tabLabel = getTabLabel(getActiveTab(), getActiveTabIndex());
    stkShowToast(
      `Loaded sample portfolio into ${tabLabel}.`,
      prevHoldings.length > 0
        ? () => {
            const restored = restoreTabHoldingsSnapshot(
              stkState.tabs,
              targetTabId,
              prevHoldings,
              stkState.activeTabId,
              stkState.sharedPreview !== null
            );
            if (!restored.restored) {
              stkShowToast('Original tab was deleted — cannot undo.');
              return;
            }
            if (restored.nextActiveHoldings) stkState.holdings = restored.nextActiveHoldings;
            saveWorkspaceNow(true);
            renderAll();
            stkShowToast(`Restored previous holdings in ${tabLabel}.`);
          }
        : undefined
    );
  };
  stkEl('btn-empty-sample').addEventListener('click', loadSample);
  stkEl('btn-load-sample').addEventListener('click', loadSample);

  stkEl('btn-clear-all').addEventListener('click', () => {
    if (stkState.holdings.length === 0) return;
    if (stkState.sharedPreview) {
      dismissSharedPreview();
      return;
    }
    const targetTabId = stkState.activeTabId;
    const prevHoldings = stkState.holdings.map((h) => ({ ...h }));
    const tabLabel = getTabLabel(getActiveTab(), getActiveTabIndex());
    stkState.holdings = [];
    persistActiveTab(true);
    stkState.expandedSymbol = null;
    stkState.sectorFilter = null;
    renderAll();
    stkShowToast(`Cleared all tracked positions in ${tabLabel}.`, () => {
      const restored = restoreTabHoldingsSnapshot(
        stkState.tabs,
        targetTabId,
        prevHoldings,
        stkState.activeTabId,
        stkState.sharedPreview !== null
      );
      if (!restored.restored) {
        stkShowToast('Original tab was deleted — cannot undo.');
        return;
      }
      if (restored.nextActiveHoldings) stkState.holdings = restored.nextActiveHoldings;
      saveWorkspaceNow(true);
      renderAll();
      stkShowToast(`Restored ${prevHoldings.length} holdings in ${tabLabel}.`);
    });
  });

  // ================= SCREEN 2: AUTOCOMPLETE & COMPOSER =================

  const searchInput = stkEl<HTMLInputElement>('in-stock-search');

  searchInput.addEventListener('focus', () => {
    if (stkSuppressNextSearchFocusDropdown) {
      stkSuppressNextSearchFocusDropdown = false;
      return;
    }
    const val = searchInput.value;
    // If input currently holds "AAPL — Apple Inc.", show clean suggestions on focus without erasing until typed
    const queryForList = stkState.selectedSuggestion && val.startsWith(`${stkState.selectedSuggestion.symbol} —`) ? '' : val;
    updateAutocomplete(queryForList, true);
  });

  const onSearchChange = () => {
    const q = searchInput.value;
    const upperQ = q.trim().toUpperCase();
    const selSym = stkState.selectedSuggestion?.symbol;
    if (selSym && upperQ !== selSym && !upperQ.startsWith(`${selSym} —`) && !upperQ.startsWith(`${selSym} `)) {
      stkState.selectedSuggestion = null;
      stkState.selectedQuote = null;
      renderSelectedStockBanner();
      renderComposerPreview();
    }
    if (document.activeElement === searchInput) {
      updateAutocomplete(q, true);
    }
  };
  searchInput.addEventListener('input', onSearchChange);

  searchInput.addEventListener('keydown', (e) => {
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      if (!stkState.dropdownOpen) updateAutocomplete(searchInput.value, true);
      if (stkState.suggestions.length > 0) {
        stkState.activeSuggestionIdx = (stkState.activeSuggestionIdx + 1) % stkState.suggestions.length;
        renderAutocompleteDropdown(searchInput.value);
      }
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      if (!stkState.dropdownOpen) updateAutocomplete(searchInput.value, true);
      if (stkState.suggestions.length > 0) {
        stkState.activeSuggestionIdx =
          (stkState.activeSuggestionIdx - 1 + stkState.suggestions.length) % stkState.suggestions.length;
        renderAutocompleteDropdown(searchInput.value);
      }
    } else if (e.key === 'Tab' && stkState.dropdownOpen) {
      // Only auto-complete on forward Tab when the user actively typed a search query; never trap Shift+Tab or empty Tab
      const typed = searchInput.value.trim();
      const isSelectedFormatted =
        stkState.selectedSuggestion && typed.startsWith(`${stkState.selectedSuggestion.symbol} —`);
      if (!e.shiftKey && typed.length > 0 && !isSelectedFormatted && stkState.suggestions.length > 0) {
        e.preventDefault();
        const pick = stkState.suggestions[Math.max(0, stkState.activeSuggestionIdx)];
        if (pick) void selectStockForComposer(pick);
      } else {
        stkState.dropdownOpen = false;
        stkEl('autocomplete-list').hidden = true;
        searchInput.setAttribute('aria-expanded', 'false');
        searchInput.removeAttribute('aria-activedescendant');
      }
    } else if (e.key === 'Enter') {
      if (stkState.dropdownOpen) {
        e.preventDefault();
        const pick = stkState.suggestions[Math.max(0, stkState.activeSuggestionIdx)];
        if (pick) {
          void selectStockForComposer(pick);
        } else if (searchInput.value.trim()) {
          void selectStockForComposer(searchInput.value.trim().split(/\s+/)[0]);
        }
      } else if (searchInput.value.trim()) {
        e.preventDefault();
        void selectStockForComposer(searchInput.value.trim().split(/\s+/)[0]);
      }
    } else if (e.key === 'Escape') {
      stkState.dropdownOpen = false;
      stkEl('autocomplete-list').hidden = true;
      searchInput.setAttribute('aria-expanded', 'false');
      searchInput.removeAttribute('aria-activedescendant');
    }
  });

  stkEl('autocomplete-list').addEventListener('mousedown', (e) => {
    // Prevent input blur before click completes on desktop without triggering premature selection or mobile click-through
    const btn = (e.target as HTMLElement).closest<HTMLButtonElement>('[data-ac-idx]');
    if (btn) e.preventDefault();
  });
  stkEl('autocomplete-list').addEventListener('click', (e) => {
    const btn = (e.target as HTMLElement).closest<HTMLButtonElement>('[data-ac-idx]');
    if (!btn) return;
    const item = stkState.suggestions[Number(btn.dataset.acIdx)];
    if (item) void selectStockForComposer(item);
  });

  stkEl('prefill-hint').addEventListener('click', () => {
    const pick = stkState.suggestions[Math.max(0, stkState.activeSuggestionIdx)];
    if (pick) void selectStockForComposer(pick);
  });

  document.addEventListener('click', (e) => {
    if (!stkEl('autocomplete-shell').contains(e.target as Node)) {
      stkState.dropdownOpen = false;
      stkEl('autocomplete-list').hidden = true;
      searchInput.setAttribute('aria-expanded', 'false');
      searchInput.removeAttribute('aria-activedescendant');
    }
  });

  stkEl('btn-search-clear').addEventListener('click', () => {
    searchInput.value = '';
    stkState.selectedSuggestion = null;
    stkState.selectedQuote = null;
    syncCostPlaceholder();
    renderSelectedStockBanner();
    renderComposerPreview();
    updateAutocomplete('', true);
    searchInput.focus();
  });

  // Quick S&P 500 Pick Pills
  document.querySelectorAll<HTMLButtonElement>('[data-quick-sym]').forEach((btn) => {
    btn.addEventListener('click', () => {
      if (btn.dataset.quickSym) void selectStockForComposer(btn.dataset.quickSym);
    });
  });

  // Composer Mode Switcher (Add / Subtract / Set)
  document.querySelectorAll<HTMLButtonElement>('[data-pos-mode]').forEach((btn) => {
    btn.addEventListener('click', () => {
      setComposerMode(btn.dataset.posMode as PositionActionMode);
    });
  });

  // Quick Share Quantity Pills
  stkEl('shares-quick-pills').addEventListener('click', (e) => {
    const target = e.target as HTMLElement;
    const qtyBtn = target.closest<HTMLButtonElement>('[data-quick-qty]');
    if (qtyBtn) {
      const n = Number(qtyBtn.dataset.quickQty);
      const cur = parseNumericInput(stkEl<HTMLInputElement>('in-shares').value);
      const nextVal = stkState.composerMode === 'add' && Number.isFinite(cur) && cur > 0 ? addQuickShareQty(cur, n) : n;
      stkEl<HTMLInputElement>('in-shares').value = String(nextVal);
      renderComposerPreview();
      return;
    }
    const subBtn = target.closest<HTMLButtonElement>('[data-quick-sub]');
    if (subBtn && stkState.selectedSuggestion) {
      const existing = stkState.holdings.find((h) => h.symbol === stkState.selectedSuggestion!.symbol);
      const raw = subBtn.dataset.quickSub || '';
      if (raw.endsWith('%')) {
        if (!existing) return;
        const pct = Number(raw.replace('%', '')) / 100;
        const amt = Math.round(existing.shares * pct * 10000) / 10000;
        stkEl<HTMLInputElement>('in-shares').value = String(amt);
      } else {
        const n = Number(raw);
        const cur = parseNumericInput(stkEl<HTMLInputElement>('in-shares').value);
        const nextVal = Number.isFinite(cur) && cur > 0 ? addQuickShareQty(cur, n) : n;
        stkEl<HTMLInputElement>('in-shares').value = String(existing ? Math.min(existing.shares, nextVal) : nextVal);
      }
      renderComposerPreview();
    }
  });

  // Cost Basis Mode Toggle (Per Share vs Total Book Cost) & Use Live Price
  stkEl('btn-cost-mode-toggle').addEventListener('click', () => {
    const prevMode = stkState.costEntryMode;
    const nextMode = prevMode === 'perShare' ? 'total' : 'perShare';
    const costInput = stkEl<HTMLInputElement>('in-cost');
    const curCost = parseNumericInput(costInput.value);
    const shares = parseNumericInput(stkEl<HTMLInputElement>('in-shares').value);
    if (Number.isFinite(curCost) && curCost > 0 && Number.isFinite(shares) && shares > 0) {
      const converted = nextMode === 'total' ? curCost * shares : curCost / shares;
      costInput.value = (Math.round(converted * 10000) / 10000).toFixed(nextMode === 'total' ? 2 : 4).replace(/\.?0+$/, '');
    }
    stkState.costEntryMode = nextMode;
    syncCostModeLabels();
    saveUiPrefs();
    renderComposerPreview();
  });

  stkEl('btn-fill-live-price').addEventListener('click', () => {
    const sel = stkState.selectedSuggestion;
    const q = sel ? stkState.selectedQuote ?? stkState.quotes.get(sel.symbol) : null;
    if (!q || q.price <= 0) {
      stkShowToast('No live price available yet for this ticker.');
      return;
    }
    const shares = parseNumericInput(stkEl<HTMLInputElement>('in-shares').value);
    if (stkState.costEntryMode === 'total' && Number.isFinite(shares) && shares > 0) {
      stkEl<HTMLInputElement>('in-cost').value = (q.price * shares).toFixed(2);
    } else {
      stkState.costEntryMode = 'perShare';
      syncCostModeLabels();
      saveUiPrefs();
      stkEl<HTMLInputElement>('in-cost').value = q.price.toFixed(q.price < 1 ? 4 : 2);
    }
    renderComposerPreview();
  });

  stkEl<HTMLInputElement>('in-shares').addEventListener('input', renderComposerPreview);
  stkEl<HTMLInputElement>('in-cost').addEventListener('input', renderComposerPreview);

  // Composer Form Submit
  stkEl('position-form').addEventListener('submit', (e) => {
    e.preventDefault();
    const sel = stkState.selectedSuggestion;
    if (!sel) return;

    const rawSharesStr = stkEl<HTMLInputElement>('in-shares').value.trim();
    const sharesVal = parseNumericInput(rawSharesStr);
    const cleanShares = Number.isFinite(sharesVal) ? sharesVal : 0;
    if (cleanShares > STK_MAX_SHARES || (cleanShares > 0 && cleanShares < STK_MIN_SHARES)) {
      stkShowToast(
        cleanShares > STK_MAX_SHARES
          ? 'Share count exceeds maximum allowed limit.'
          : `Minimum share increment is ${STK_MIN_SHARES}.`
      );
      return;
    }
    const rawCostStr = stkEl<HTMLInputElement>('in-cost').value.trim();
    const costCheck = validateComposerCostInput(rawCostStr, cleanShares, stkState.composerMode, stkState.costEntryMode);
    if (!costCheck.ok) {
      stkShowToast(costCheck.error || 'Enter a valid positive cost basis.');
      return;
    }
    const clearAvgCost = costCheck.clearAvgCost;
    const avgCostVal = costCheck.avgCost;

    const res = mutateHoldings(stkState.holdings, {
      symbol: sel.symbol,
      name: sel.name,
      assetType: inferAssetType({ isEtf: sel.isEtf, sector: sel.sector, name: sel.name }),
      currency: stkState.selectedQuote?.currency || sel.currency || inferCurrency(sel.symbol),
      shares: cleanShares,
      avgCost: avgCostVal,
      clearAvgCost,
      mode: stkState.composerMode,
      sector: sel.sector,
      industry: sel.industry,
      country: sel.country,
      exchange: sel.exchange,
      manualPrice: stkState.selectedQuote?.price
    });

    if (res.action === 'noop') return;

    stkState.holdings = res.holdings;
    persistActiveTab(true);

    if (res.action === 'removed' && stkState.expandedSymbol === sel.symbol) {
      stkState.expandedSymbol = null;
    }

    const verb =
      res.action === 'added'
        ? `Added ${formatShares(res.resultingShares)} shares of ${sel.symbol}.`
        : res.action === 'increased'
        ? `Increased ${sel.symbol} to ${formatShares(res.resultingShares)} shares.`
        : res.action === 'decreased'
        ? `Reduced ${sel.symbol} to ${formatShares(res.resultingShares)} shares.`
        : res.action === 'updated'
        ? `Updated ${sel.symbol} to ${formatShares(res.resultingShares)} shares.`
        : `Removed ${sel.symbol} from portfolio.`;

    stkShowToast(verb);
    stkEl<HTMLInputElement>('in-shares').value = '';
    stkEl<HTMLInputElement>('in-cost').value = '';
    renderAll();
    void refreshPortfolioQuotes(false);
  });

  // Active Holdings Desk Steppers, Edit & Remove
  stkEl('desk-list').addEventListener('click', (e) => {
    const target = e.target as HTMLElement;

    const stepBtn = target.closest<HTMLButtonElement>('[data-desk-step]');
    if (stepBtn && stepBtn.dataset.sym) {
      const sym = stepBtn.dataset.sym;
      const delta = Number(stepBtn.dataset.deskStep);
      const existing = stkState.holdings.find((h) => h.symbol === sym);
      if (!existing) return;
      const prevHoldings = stkState.holdings.map((h) => ({ ...h }));
      const res = mutateHoldings(stkState.holdings, {
        symbol: sym,
        shares: Math.abs(delta),
        avgCost: existing.avgCost,
        mode: delta > 0 ? 'add' : 'subtract'
      });
      stkState.holdings = res.holdings;
      persistActiveTab(true);
      const targetTabId = stkState.activeTabId;
      const wasRemoved = res.action === 'removed';
      if (wasRemoved && stkState.expandedSymbol === sym) stkState.expandedSymbol = null;
      renderAll();
      if (wasRemoved) {
        stkShowToast(`Removed ${sym} from portfolio.`, () => {
          const restored = restoreTabHoldingsSnapshot(
            stkState.tabs,
            targetTabId,
            prevHoldings,
            stkState.activeTabId,
            stkState.sharedPreview !== null
          );
          if (!restored.restored) {
            stkShowToast('Original tab was deleted — cannot undo.');
            return;
          }
          if (restored.nextActiveHoldings) stkState.holdings = restored.nextActiveHoldings;
          saveWorkspaceNow(true);
          renderAll();
          stkShowToast(`Restored ${sym}.`);
        });
      }
      return;
    }

    const editBtn = target.closest<HTMLButtonElement>('[data-desk-edit]');
    if (editBtn && editBtn.dataset.deskEdit) {
      void selectStockForComposer(editBtn.dataset.deskEdit, 'set');
      return;
    }

    const remBtn = target.closest<HTMLButtonElement>('[data-desk-remove]');
    if (remBtn && remBtn.dataset.deskRemove) {
      const sym = remBtn.dataset.deskRemove;
      const prevHoldings = stkState.holdings.map((h) => ({ ...h }));
      stkState.holdings = removeHolding(stkState.holdings, sym);
      persistActiveTab(true);
      const targetTabId = stkState.activeTabId;
      if (stkState.expandedSymbol === sym) stkState.expandedSymbol = null;
      renderAll();
      stkShowToast(`Removed ${sym} from portfolio.`, () => {
        const restored = restoreTabHoldingsSnapshot(
          stkState.tabs,
          targetTabId,
          prevHoldings,
          stkState.activeTabId,
          stkState.sharedPreview !== null
        );
        if (!restored.restored) {
          stkShowToast('Original tab was deleted — cannot undo.');
          return;
        }
        if (restored.nextActiveHoldings) stkState.holdings = restored.nextActiveHoldings;
        saveWorkspaceNow(true);
        renderAll();
        stkShowToast(`Restored ${sym}.`);
      });
    }
  });

  // Optional Data Source Config Drawer
  const setDataSourceOpen = (open: boolean) => {
    const drawer = stkEl('datasource-drawer');
    const toggleBtn = stkEl('btn-open-settings');
    drawer.hidden = !open;
    toggleBtn.setAttribute('aria-expanded', String(open));
    toggleBtn.classList.toggle('is-open', open);
    if (open) {
      stkEl<HTMLInputElement>('in-api-base').value = getApiBase();
    }
  };

  stkEl('btn-open-settings').addEventListener('click', () => {
    const drawer = stkEl('datasource-drawer');
    setDataSourceOpen(drawer.hidden);
  });

  stkEl('btn-close-settings').addEventListener('click', () => {
    setDataSourceOpen(false);
  });

  const saveApiBase = () => {
    const input = stkEl<HTMLInputElement>('in-api-base');
    const check = validateCustomApiBaseUrl(input.value);
    if (!check.ok) {
      stkShowToast('Enter a valid https:// proxy URL (or leave blank for default).');
      input.focus();
      return;
    }
    setApiBaseOverride(check.normalized);
    clearMarketCaches();
    stkState.details.clear();
    setDataSourceOpen(false);
    stkShowToast(check.normalized ? 'Saved custom market proxy URL.' : 'Reset to automatic market feed.');
    void refreshPortfolioQuotes(true);
  };

  stkEl('datasource-form').addEventListener('submit', (e) => {
    e.preventDefault();
    saveApiBase();
  });
}

/* =========================================================================
   Bootstrap
   ========================================================================= */

function init(): void {
  stkEl('catalog-count-pill').textContent = `${STK_US_LISTED_COUNT} US · ${STK_CANADIAN_COUNT} CA · Global`;
  bindLogoErrorFallback();

  // Restore user preferences (auto-refresh, sort order, chart style/range, cost entry mode, display currency)
  try {
    const savedAuto = localStorage.getItem(STK_AUTO_REFRESH_STORAGE_KEY);
    if (savedAuto === '0') stkState.autoRefresh = false;
  } catch {
    // ignore
  }
  const prefs = loadUiPrefs();
  if (prefs.sortBy && STK_VALID_SORT_COLUMNS.has(prefs.sortBy)) stkState.sortBy = prefs.sortBy;
  if (prefs.sortDir === 'asc' || prefs.sortDir === 'desc') stkState.sortDir = prefs.sortDir;
  if (prefs.expandedRange && STK_VALID_CHART_RANGES.has(prefs.expandedRange)) {
    stkState.expandedRange = prefs.expandedRange;
  }
  if (prefs.expandedChartStyle && STK_VALID_CHART_STYLES.has(prefs.expandedChartStyle)) {
    stkState.expandedChartStyle = prefs.expandedChartStyle;
  }
  if (prefs.costEntryMode === 'perShare' || prefs.costEntryMode === 'total') {
    stkState.costEntryMode = prefs.costEntryMode;
  }
  if (
    typeof prefs.customAaaYield === 'number' &&
    Number.isFinite(prefs.customAaaYield) &&
    prefs.customAaaYield >= STK_GRAHAM_YIELD_MIN &&
    prefs.customAaaYield <= STK_GRAHAM_YIELD_MAX
  ) {
    stkState.customAaaYield = Math.round(prefs.customAaaYield * 100) / 100;
  }
  const prefCurrency: DisplayCurrency = prefs.displayCurrency === 'CAD' ? 'CAD' : 'USD';

  // Load cached quotes, USD/CAD FX rate, and Moody's AAA bond yield immediately for zero-latency first paint
  stkState.quotes = loadCachedQuotes();
  let latestCachedAt = 0;
  for (const q of stkState.quotes.values()) {
    if (q.fetchedAt && q.fetchedAt > latestCachedAt) latestCachedAt = q.fetchedAt;
  }
  if (latestCachedAt > 0) {
    stkState.lastUpdatedAt = latestCachedAt;
  }
  stkState.usdToCadRate = loadCachedUsdCadRate();
  const cachedAaa = loadCachedAaaBondYield();
  stkState.liveAaaYield = cachedAaa.yield;
  stkState.liveAaaYieldDate = cachedAaa.date;
  stkState.liveAaaYieldSource = cachedAaa.source;
  stkState.liveAaaYieldFetchedAt = cachedAaa.fetchedAt;

  // Load continuously saved multi-tab workspace (auto-migrating legacy holdings into Tab 1)
  const workspace = loadWorkspaceFromStorage(prefCurrency);
  stkState.tabs = workspace.tabs;
  stkState.activeTabId = workspace.activeTabId;
  syncStateFromActiveView();
  saveWorkspaceNow(false);

  // If opened via a shared portfolio link (#p=... or #ws=1&t=...), enter non-destructive preview mode
  const sharedFromHash = decodeSharedHash(window.location.hash);
  if (sharedFromHash && sharedFromHash.tabs.length > 0) {
    stkState.sharedPreview = { payload: sharedFromHash, activePreviewIdx: 0 };
    syncStateFromActiveView();
  }

  setupHeaderControls();

  // Handle pasting or navigating to/from a shared portfolio hash live in the same browser tab
  window.addEventListener('hashchange', () => {
    const nextShared = decodeSharedHash(window.location.hash);
    if (nextShared && nextShared.tabs.length > 0) {
      enterSharedPreview(nextShared, true);
    } else if (stkState.sharedPreview) {
      stkState.sharedPreview = null;
      resetTransientViewState();
      syncStateFromActiveView();
      renderAll();
      if (stkState.holdings.length > 0) {
        void refreshPortfolioQuotes(false);
      }
    }
  });

  // Keep open browser windows synchronized when any portfolio tab changes
  window.addEventListener('storage', (ev) => {
    if (ev.key === STK_PORTFOLIOS_STORAGE_KEY) {
      const updated = loadWorkspaceFromStorage(prefCurrency);
      stkState.tabs = updated.tabs;
      if (!stkState.tabs.some((t) => t.id === stkState.activeTabId)) {
        stkState.activeTabId = updated.activeTabId;
      }
      if (!stkState.sharedPreview) {
        syncStateFromActiveView();
      }
      renderAll();
      if (stkState.holdings.length > 0) {
        void refreshPortfolioQuotes(false);
      }
    }
  });

  window.addEventListener('offline', () => {
    stkState.lastFeedError = 'Offline';
    updateFeedStatusUI();
  });
  window.addEventListener('online', () => {
    stkState.lastFeedError = null;
    updateFeedStatusUI();
    if (stkState.holdings.length > 0) {
      void refreshPortfolioQuotes(false);
    }
  });

  setComposerMode('add');
  syncCostModeLabels();
  stkBindEvents();
  updateFeedStatusUI();
  renderAll();
  startAutoRefreshClock();

  if (stkState.sharedPreview) {
    const allSyms = new Set<string>();
    for (const t of stkState.sharedPreview.payload.tabs) {
      for (const h of t.holdings) allSyms.add(h.symbol.toUpperCase());
    }
    void refreshPortfolioQuotes(false, Array.from(allSyms));
    const count = stkState.sharedPreview.payload.tabs.length;
    stkShowToast(
      count > 1
        ? `Previewing ${count} shared portfolios — your saved tabs are untouched.`
        : `Previewing shared portfolio (${stkState.holdings.length} holdings).`
    );
  } else if (stkState.holdings.length > 0) {
    void refreshPortfolioQuotes(false);
  }
}

if (typeof window !== 'undefined' && typeof document !== 'undefined' && document.getElementById('catalog-count-pill')) {
  init();
}

// Register lightweight offline-first Service Worker in production builds
if (import.meta.env.PROD && 'serviceWorker' in navigator && /^https?:$/.test(window.location.protocol)) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('/sw.js').catch(() => {
      /* ignore registration failures in restricted environments */
    });
  });
}
