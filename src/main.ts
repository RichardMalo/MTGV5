/**
 * True Mortgage Math — UI controller.
 * One form in, one analysis out. All math lives in ./core/mortgage.ts & ./core/scenarios.ts.
 */

import {
  MAX_ADDITIONAL_LUMP_SUMS,
  addMonthsClamped,
  analyzeMortgage,
  canadianMinimumDown,
  clamp,
  collectOneTimeLumpSums,
  computeBasePayment,
  equivalentPreTaxRange,
  parseDate,
  parseUrlInputs,
  round2,
  sanitizeInputs,
  serializeUrlInputs,
  simulateScheduleSummary
} from './core/mortgage.js';
import { DEFAULT_INPUTS, FREQUENCIES, REGIONS, defaultStartDate, detectCountry } from './core/regions.js';
import {
  buildCsvFilename,
  buildExecutiveSummary,
  buildScheduleCsv,
  formatCurrencyInput,
  formatDuration,
  formatLiveCurrencyInput,
  formatMoney,
  formatMonthYear,
  formatShortDate,
  formatSignedMoney,
  parseCurrencyInput
} from './core/format.js';
import {
  GoalSeekResult,
  MilestoneData,
  RenewalStressResult,
  StrategyInputs,
  buildMilestones,
  compareAnalyses,
  computeRenewalStressTest,
  extractStrategyInputs,
  scheduleMonths,
  solveExtraForTarget
} from './core/scenarios.js';
import {
  Analysis,
  Country,
  ExtraMonthlyTiming,
  Frequency,
  LumpSumEntry,
  LumpSumTiming,
  MortgageInputs,
  NoteAction
} from './core/types.js';
import { MortgageChartsManager, formatCompactMoney, setPrintLightMode } from './charts/mortgage-charts.js';
import { prefersReducedMotion } from './charts/chart-utils.js';

const STORAGE_KEY = 'truemortgage:v5.1';
const PINNED_STORAGE_KEY = 'truemortgage:pinned:v5.1';
const THEME_KEY = 'truemortgage:theme';
const LAYOUT_KEY = 'truemortgage:layout';
const IDEA_UNDO_KEY = 'truemortgage:idea-undo:v1';
const TEXT_KEYS = new Set<keyof MortgageInputs>(['country', 'mode', 'frequency', 'startDate', 'oneTimeLumpSumDate']);
const STRATEGY_KEYS: Array<keyof MortgageInputs> = [
  'frequency',
  'extraMonthly',
  'extraMonthlyTiming',
  'annualLumpSum',
  'lumpSumTiming',
  'oneTimeLumpSum',
  'oneTimeLumpSumDate',
  'additionalLumpSums',
  'offsetBalance',
  'paymentIncreaseEnabled',
  'customPayment'
];

const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;

const hasOwn = (obj: object, key: string): boolean => Object.prototype.hasOwnProperty.call(obj, key);

const addMqlListener = (mql: MediaQueryList | null, cb: (e: MediaQueryListEvent) => void) => {
  if (!mql) return;
  if (typeof mql.addEventListener === 'function') mql.addEventListener('change', cb);
  else if (typeof mql.addListener === 'function') mql.addListener(cb);
};

// ---------- state & url serialization ----------

/** Parses URL search params into Partial<MortgageInputs> if present. */
const loadFromUrl = (): Partial<MortgageInputs> | null => {
  if (typeof window === 'undefined' || !window.location.search) return null;
  return parseUrlInputs(window.location.search);
};

const clearUrlQueryIfPresent = () => {
  if (typeof window !== 'undefined' && window.location.search) {
    try {
      window.history.replaceState(null, '', window.location.pathname);
    } catch {
      /* ignore restricted history environments (e.g. sandboxed iframes / file://) */
    }
  }
};

const initialUrlPatch = loadFromUrl();
const hydratedFromUrl = initialUrlPatch !== null;

const cloneState = (s: MortgageInputs): MortgageInputs => ({
  ...s,
  additionalLumpSums: (s.additionalLumpSums ?? []).map((e) => ({ amount: e.amount, date: e.date }))
});

const sameLumpSumEntries = (a: readonly LumpSumEntry[] | undefined, b: readonly LumpSumEntry[] | undefined): boolean => {
  const la = a ?? [];
  const lb = b ?? [];
  return la.length === lb.length && la.every((e, i) => e.amount === lb[i]!.amount && e.date === lb[i]!.date);
};

const loadState = (): MortgageInputs => {
  if (initialUrlPatch) {
    // Allow country-aware defaults when URL specifies country without explicit term or amortization
    const baseSeed: Partial<MortgageInputs> = { ...DEFAULT_INPUTS, startDate: defaultStartDate(), ...initialUrlPatch };
    if (initialUrlPatch.country && initialUrlPatch.termYears === undefined) {
      delete baseSeed.termYears;
    }
    if (initialUrlPatch.country && initialUrlPatch.amortizationYears === undefined) {
      delete baseSeed.amortizationYears;
    }
    return sanitizeInputs(baseSeed);
  }

  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (raw) return sanitizeInputs(JSON.parse(raw));
  } catch {
    /* ignore corrupt storage */
  }
  const detectedCountry = detectCountry();
  return {
    ...DEFAULT_INPUTS,
    country: detectedCountry,
    amortizationYears: REGIONS[detectedCountry].defaultAmortizationYears,
    termYears: REGIONS[detectedCountry].defaultTermYears,
    additionalLumpSums: [],
    startDate: defaultStartDate()
  };
};

const loadPinnedState = (): MortgageInputs | null => {
  try {
    const raw = localStorage.getItem(PINNED_STORAGE_KEY);
    if (raw) return sanitizeInputs(JSON.parse(raw));
  } catch {
    /* ignore corrupt storage */
  }
  return null;
};

const savePinnedState = () => {
  try {
    if (pinnedState) {
      localStorage.setItem(PINNED_STORAGE_KEY, JSON.stringify(pinnedState));
    } else {
      localStorage.removeItem(PINNED_STORAGE_KEY);
    }
  } catch {
    /* storage unavailable */
  }
};

const computeRatioFromState = (s: MortgageInputs): number => {
  if (!s.paymentIncreaseEnabled || !s.customPayment) return 1;
  const a = computeBasePayment(s);
  return a.basePayment > 0 && s.customPayment >= a.basePayment
    ? clamp(s.customPayment / a.basePayment, 1, 2)
    : 1;
};

let state: MortgageInputs = loadState();
let pinnedState: MortgageInputs | null = loadPinnedState();
let pinnedAnalysis: Analysis | null = pinnedState ? analyzeMortgage(pinnedState) : null;
let paymentIncreaseRatio: number = computeRatioFromState(state);
let entryStrategy: StrategyInputs = extractStrategyInputs(state);
let entryPaymentIncreaseRatio: number = paymentIncreaseRatio;
let scheduleView: 'yearly' | 'monthly' = 'yearly';
let lastRenderedTheadView: 'yearly' | 'monthly' | null = null;
let lastVisibilityKey = '';
let lastAnalysis: Analysis | null = null;
let lastMilestones: MilestoneData[] = [];
let lastNoteActions: Array<NoteAction | undefined> = [];
let lastRenewalResult: RenewalStressResult | null = null;
let renewalShockOffset: number | null = 1; // default +1% stress test
let customRenewalRate: number | null = null;
let goalSeekerOpen = false;
let goalTargetMonths = Math.max(12, Math.min(180, Math.round(state.amortizationYears * 6)));
let lastGoalResult: GoalSeekResult | null = null;
let scheduleDirty = false;
let isDraggingExtraSlider = false;
let frozenExtraSliderMax = 2000;
let chartsManager: MortgageChartsManager | null = null;
let saveTimer: ReturnType<typeof setTimeout> | undefined;
let srAnnounceTimer: ReturnType<typeof setTimeout> | undefined;

// Cached static DOM collections (populated on first query after DOMContentLoaded)
let downPctPills: HTMLButtonElement[] | null = null;
let amortPills: HTMLButtonElement[] | null = null;
let termPills: HTMLButtonElement[] | null = null;
let renewalShockPills: HTMLButtonElement[] | null = null;
let goalPresetPills: HTMLButtonElement[] | null = null;
let formKeyControls: Array<HTMLInputElement | HTMLSelectElement> | null = null;
let visibilityEls: HTMLElement[] | null = null;
let segButtons: HTMLButtonElement[] | null = null;
let extraTimingButtons: HTMLButtonElement[] | null = null;
let lumpTimingButtons: HTMLButtonElement[] | null = null;
let currencyEls: HTMLElement[] | null = null;
let taxLabelEls: HTMLElement[] | null = null;
let feesLabelEls: HTMLElement[] | null = null;
let scheduleSwitchBtns: HTMLButtonElement[] | null = null;

const getDownPctPills = () =>
  (downPctPills ??= Array.from(document.querySelectorAll<HTMLButtonElement>('[data-down-pct]')));
const getAmortPills = () =>
  (amortPills ??= Array.from(document.querySelectorAll<HTMLButtonElement>('[data-amort]')));
const getTermPills = () =>
  (termPills ??= Array.from(document.querySelectorAll<HTMLButtonElement>('[data-term]')));
const getRenewalShockPills = () =>
  (renewalShockPills ??= Array.from(document.querySelectorAll<HTMLButtonElement>('[data-shock]')));
const getGoalPresetPills = () =>
  (goalPresetPills ??= Array.from(document.querySelectorAll<HTMLButtonElement>('[data-goal-years]')));
const getFormKeyControls = () =>
  (formKeyControls ??= Array.from(document.querySelectorAll<HTMLInputElement | HTMLSelectElement>('[data-key]')));
const getVisibilityEls = () =>
  (visibilityEls ??= Array.from(document.querySelectorAll<HTMLElement>('[data-show], [data-show-country]')));
const getSegButtons = () =>
  (segButtons ??= Array.from(document.querySelectorAll<HTMLButtonElement>('.seg-btn[data-mode]')));
const getExtraTimingButtons = () =>
  (extraTimingButtons ??= Array.from(document.querySelectorAll<HTMLButtonElement>('.seg-btn[data-extra-timing]')));
const getLumpTimingButtons = () =>
  (lumpTimingButtons ??= Array.from(document.querySelectorAll<HTMLButtonElement>('.seg-btn[data-lump-timing]')));
const getCurrencyEls = () =>
  (currencyEls ??= Array.from(document.querySelectorAll<HTMLElement>('[data-currency]')));
const getTaxLabelEls = () =>
  (taxLabelEls ??= Array.from(document.querySelectorAll<HTMLElement>('[data-label="tax"]')));
const getFeesLabelEls = () =>
  (feesLabelEls ??= Array.from(document.querySelectorAll<HTMLElement>('[data-label="fees"]')));
const getScheduleSwitchBtns = () =>
  (scheduleSwitchBtns ??= Array.from(document.querySelectorAll<HTMLButtonElement>('.schedule-switch-btn')));

let hasPendingSave = false;

const saveNow = () => {
  clearTimeout(saveTimer);
  hasPendingSave = false;
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
  } catch {
    /* storage unavailable (private mode) */
  }
};

const save = () => {
  hasPendingSave = true;
  clearTimeout(saveTimer);
  saveTimer = setTimeout(saveNow, 250);
};

const triggerKineticPulse = () => {
  if (prefersReducedMotion()) return;
  for (const id of ['out-payment', 'out-payoff']) {
    const el = document.getElementById(id);
    if (!el) continue;
    el.classList.remove('kinetic-pulse');
    void el.offsetWidth;
    el.classList.add('kinetic-pulse');
  }
};

const update = (
  patch: Partial<MortgageInputs>,
  preserveEntryStrategy = false,
  explicitRatio?: number,
  forceInputs = false
) => {
  state = { ...state, ...patch };
  if (explicitRatio !== undefined) {
    paymentIncreaseRatio = clamp(explicitRatio, 1, 2);
  } else if ('customPayment' in patch) {
    const prelim = computeBasePayment(state);
    if (state.paymentIncreaseEnabled && prelim.basePayment > 0 && state.customPayment) {
      paymentIncreaseRatio = clamp(state.customPayment / prelim.basePayment, 1, 2);
    } else {
      paymentIncreaseRatio = 1;
    }
  } else if (state.paymentIncreaseEnabled) {
    const prelim = computeBasePayment(state);
    if (prelim.basePayment > 0) {
      state.customPayment = round2(
        clamp(prelim.basePayment * paymentIncreaseRatio, prelim.basePayment, prelim.maxPayment)
      );
    }
  }
  const hasStrategyKey = STRATEGY_KEYS.some((k) => k in patch);
  if (!hasStrategyKey && entryStrategy.paymentIncreaseEnabled) {
    const entryPrelim = computeBasePayment({ ...state, ...entryStrategy });
    if (entryPrelim.basePayment > 0) {
      entryStrategy.customPayment = round2(
        clamp(entryPrelim.basePayment * entryPaymentIncreaseRatio, entryPrelim.basePayment, entryPrelim.maxPayment)
      );
    }
  }
  if (!preserveEntryStrategy && hasStrategyKey) {
    entryStrategy = extractStrategyInputs(sanitizeInputs(state));
    entryPaymentIncreaseRatio = paymentIncreaseRatio;
  }
  clearUrlQueryIfPresent();
  save();
  render(forceInputs);
};

// ---------- theme management (5-scale luminance spectrum) ----------

type ThemeLevel = 1 | 2 | 3 | 4 | 5;

const THEME_SCALE_META: Record<ThemeLevel, { name: string; polarity: 'light' | 'dark'; themeColor: string }> = {
  1: { name: 'Alabaster', polarity: 'light', themeColor: '#f8f9fa' },
  2: { name: 'Pietra', polarity: 'light', themeColor: '#ccced2' },
  3: { name: 'Argilla', polarity: 'light', themeColor: '#9ca0a8' },
  4: { name: 'Graphite', polarity: 'dark', themeColor: '#303542' },
  5: { name: 'Obsidian', polarity: 'dark', themeColor: '#090b10' }
};

const parseStoredThemeLevel = (raw: string | null): ThemeLevel | null => {
  if (raw === '1' || raw === '2' || raw === '3' || raw === '4' || raw === '5') {
    return Number(raw) as ThemeLevel;
  }
  if (raw === 'light') return 2;
  if (raw === 'dark') return 5;
  return null;
};

const getSystemDefaultThemeLevel = (): ThemeLevel => {
  const prefersDark = Boolean(window.matchMedia?.('(prefers-color-scheme: dark)')?.matches);
  return prefersDark ? 5 : 2;
};

const getStoredThemeLevel = (): ThemeLevel | null => {
  try {
    return parseStoredThemeLevel(localStorage.getItem(THEME_KEY));
  } catch {
    return null;
  }
};

const getActiveThemeLevel = (): ThemeLevel => {
  const levelAttr = document.documentElement.getAttribute('data-theme-level');
  const fromAttr = parseStoredThemeLevel(levelAttr);
  if (fromAttr) return fromAttr;
  const legacy = parseStoredThemeLevel(document.documentElement.getAttribute('data-theme'));
  if (legacy) return legacy;
  return getSystemDefaultThemeLevel();
};

const setThemePopoverLabel = (level: ThemeLevel) => {
  const labelEl = $('theme-popover-label');
  if (labelEl) {
    labelEl.textContent = `${level} · ${THEME_SCALE_META[level].name}`;
  }
};

const syncThemePickerUI = () => {
  const active = getActiveThemeLevel();
  setThemePopoverLabel(active);
  document.querySelectorAll<HTMLButtonElement>('.theme-dot[data-theme-opt]').forEach((btn) => {
    const opt = Number(btn.dataset.themeOpt) as ThemeLevel;
    const isActive = opt === active;
    btn.classList.toggle('active', isActive);
    btn.setAttribute('aria-checked', String(isActive));
    btn.tabIndex = isActive ? 0 : -1;
  });
};

const syncThemeColorMeta = () => {
  if (typeof document === 'undefined') return;
  const level = getActiveThemeLevel();
  const color = THEME_SCALE_META[level].themeColor;
  const metas = document.querySelectorAll<HTMLMetaElement>('meta[name="theme-color"]');
  if (metas.length === 0) return;
  metas.forEach((meta) => {
    meta.removeAttribute('media');
    meta.setAttribute('content', color);
  });
};

const applyThemeLevel = (level: ThemeLevel, persist = true) => {
  const meta = THEME_SCALE_META[level];
  document.documentElement.setAttribute('data-theme-level', String(level));
  document.documentElement.setAttribute('data-theme', meta.polarity);
  if (persist) {
    try {
      localStorage.setItem(THEME_KEY, String(level));
    } catch {
      /* ignore */
    }
  }
  syncThemeColorMeta();
  syncThemePickerUI();
  chartsManager?.drawAll();
};

const setThemePopoverOpen = (open: boolean, options?: { focusActive?: boolean; returnFocus?: boolean }) => {
  const popover = $('theme-popover');
  const trigger = $('btn-theme');
  if (!popover || !trigger) return;
  popover.hidden = !open;
  trigger.setAttribute('aria-expanded', String(open));
  if (open) {
    setSuitePopoverOpen(false);
    syncThemePickerUI();
    if (options?.focusActive) {
      const activeDot = popover.querySelector<HTMLButtonElement>('.theme-dot.active');
      activeDot?.focus();
    }
  } else if (options?.returnFocus) {
    trigger.focus();
  }
};

// ---------- Atelier Financial Suite switcher (Home button) ----------

const setSuitePopoverOpen = (open: boolean, options?: { focusFirst?: boolean; returnFocus?: boolean }) => {
  const switcher = $('brand-switcher');
  const trigger = $('btn-suite-menu');
  const popover = $('suite-popover');
  if (!switcher || !trigger || !popover) return;
  popover.hidden = !open;
  switcher.classList.toggle('is-open', open);
  trigger.setAttribute('aria-expanded', String(open));
  if (open) {
    setThemePopoverOpen(false);
    if (options?.focusFirst) {
      const targetItem =
        popover.querySelector<HTMLElement>('[data-suite-link]') ??
        popover.querySelector<HTMLElement>('.suite-item');
      targetItem?.focus();
    }
  } else if (options?.returnFocus) {
    trigger.focus();
  }
};

const toggleSuitePopover = () => {
  const popover = $('suite-popover');
  if (!popover) return;
  setSuitePopoverOpen(popover.hidden);
};

const bindSuiteSwitcher = () => {
  const switcher = $('brand-switcher');
  const brandTrigger = $('brand-trigger');
  const triggerBtn = $('btn-suite-menu');
  const popover = $('suite-popover');
  if (!switcher || !brandTrigger || !triggerBtn || !popover) return;

  brandTrigger.addEventListener('click', (e) => {
    e.stopPropagation();
    toggleSuitePopover();
  });

  triggerBtn.addEventListener('keydown', (e) => {
    if (e.key === 'ArrowDown' || e.key === 'Enter' || e.key === ' ') {
      if (popover.hidden) {
        e.preventDefault();
        setSuitePopoverOpen(true, { focusFirst: true });
      }
    }
  });

  const items = Array.from(popover.querySelectorAll<HTMLElement>('.suite-item'));
  popover.addEventListener('keydown', (e) => {
    const idx = items.indexOf(document.activeElement as HTMLElement);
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
      setSuitePopoverOpen(false, { returnFocus: true });
    }
  });

  popover.querySelector<HTMLElement>('[data-suite-current]')?.addEventListener('click', () => {
    setSuitePopoverOpen(false, { returnFocus: true });
  });

  // Flush state synchronously before same-tab navigation so values are always preserved on return
  popover.querySelectorAll<HTMLAnchorElement>('[data-suite-link]').forEach((link) => {
    link.addEventListener('click', () => {
      if (document.activeElement instanceof HTMLElement && document.activeElement !== link) {
        document.activeElement.blur();
      }
      if (!hydratedFromUrl || hasPendingSave) {
        saveNow();
      }
      saveIdeaUndoStacks();
      setSuitePopoverOpen(false);
    });
  });

  document.addEventListener('click', (e) => {
    if (!popover.hidden && e.target instanceof Node && !switcher.contains(e.target)) {
      setSuitePopoverOpen(false);
    }
  });

  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && !popover.hidden) {
      setSuitePopoverOpen(false, { returnFocus: true });
    }
  });
};

const toggleThemePopover = () => {
  const popover = $('theme-popover');
  if (!popover) return;
  setThemePopoverOpen(popover.hidden);
};

const initTheme = () => {
  const initialLevel = getStoredThemeLevel() ?? getSystemDefaultThemeLevel();
  document.documentElement.setAttribute('data-theme-level', String(initialLevel));
  document.documentElement.setAttribute('data-theme', THEME_SCALE_META[initialLevel].polarity);
  syncThemeColorMeta();
  syncThemePickerUI();
  const darkMql = window.matchMedia?.('(prefers-color-scheme: dark)') ?? null;
  addMqlListener(darkMql, () => {
    if (getStoredThemeLevel() !== null) return;
    applyThemeLevel(getSystemDefaultThemeLevel(), false);
  });
};

// ---------- desktop wide studio layout toggle ----------

const isWideLayout = (): boolean => document.documentElement.getAttribute('data-layout') === 'wide';

const syncWideLayoutButton = () => {
  const btn = $<HTMLButtonElement>('btn-layout-wide');
  if (!btn) return;
  const wide = isWideLayout();
  btn.setAttribute('aria-pressed', String(wide));
  const label = wide ? 'Switch to standard layout' : 'Switch to wide studio layout';
  btn.title = label;
  btn.setAttribute('aria-label', label);
};

const applyWideLayout = (wide: boolean, persist = true) => {
  if (wide) {
    document.documentElement.setAttribute('data-layout', 'wide');
  } else {
    document.documentElement.removeAttribute('data-layout');
  }
  if (persist) {
    try {
      localStorage.setItem(LAYOUT_KEY, wide ? 'wide' : 'standard');
    } catch {
      /* ignore */
    }
  }
  syncWideLayoutButton();
  requestAnimationFrame(() => chartsManager?.drawAll());
};

const initLayout = () => {
  try {
    const saved = localStorage.getItem(LAYOUT_KEY);
    if (saved === 'wide') {
      document.documentElement.setAttribute('data-layout', 'wide');
    } else if (saved === 'standard') {
      document.documentElement.removeAttribute('data-layout');
    }
  } catch {
    /* ignore */
  }
  syncWideLayoutButton();
};

const bindThemePopover = () => {
  const control = $('theme-control');
  const trigger = $('btn-theme');
  const popover = $('theme-popover');
  const scale = $('theme-scale');
  if (!control || !trigger || !popover || !scale) return;

  trigger.addEventListener('click', (e) => {
    e.stopPropagation();
    toggleThemePopover();
  });

  trigger.addEventListener('keydown', (e) => {
    if (e.key === 'ArrowDown' || e.key === 'Enter' || e.key === ' ') {
      if (popover.hidden) {
        e.preventDefault();
        setThemePopoverOpen(true, { focusActive: true });
      }
    }
  });

  const dots = Array.from(scale.querySelectorAll<HTMLButtonElement>('.theme-dot[data-theme-opt]'));
  dots.forEach((dot) => {
    const lvl = Number(dot.dataset.themeOpt) as ThemeLevel;
    dot.addEventListener('click', () => {
      applyThemeLevel(lvl, true);
    });
    dot.addEventListener('mouseenter', () => setThemePopoverLabel(lvl));
    dot.addEventListener('focus', () => setThemePopoverLabel(lvl));
  });

  scale.addEventListener('mouseleave', () => setThemePopoverLabel(getActiveThemeLevel()));

  scale.addEventListener('keydown', (e) => {
    const cur = getActiveThemeLevel();
    let next: ThemeLevel | null = null;
    if (e.key === 'ArrowRight' || e.key === 'ArrowUp') {
      next = (cur === 5 ? 1 : cur + 1) as ThemeLevel;
    } else if (e.key === 'ArrowLeft' || e.key === 'ArrowDown') {
      next = (cur === 1 ? 5 : cur - 1) as ThemeLevel;
    } else if (e.key === 'Home') {
      next = 1;
    } else if (e.key === 'End') {
      next = 5;
    } else if (e.key >= '1' && e.key <= '5') {
      next = Number(e.key) as ThemeLevel;
    } else if (e.key === 'Escape') {
      e.preventDefault();
      setThemePopoverOpen(false, { returnFocus: true });
      return;
    }
    if (next !== null) {
      e.preventDefault();
      applyThemeLevel(next, true);
      scale.querySelector<HTMLButtonElement>(`.theme-dot[data-theme-opt="${next}"]`)?.focus();
    }
  });

  document.addEventListener('click', (e) => {
    if (!popover.hidden && e.target instanceof Node && !control.contains(e.target)) {
      setThemePopoverOpen(false);
    }
  });

  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && !popover.hidden) {
      setThemePopoverOpen(false, { returnFocus: true });
    }
  });
};

// ---------- toast notifications ----------

let toastTimer: ReturnType<typeof setTimeout> | undefined;
const showToast = (
  message: string,
  options?: { actionLabel?: string; onAction?: () => void }
) => {
  const toast = $('toast');
  if (!toast) return;

  clearTimeout(toastTimer);
  const hasAction = Boolean(options?.actionLabel && options?.onAction);
  toast.innerHTML = `<span class="toast-msg">${escapeHtml(message)}</span>`;
  toast.classList.toggle('has-action', hasAction);

  if (hasAction && options?.actionLabel && options?.onAction) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'toast-action';
    btn.textContent = options.actionLabel;
    btn.addEventListener('click', () => {
      clearTimeout(toastTimer);
      toast.hidden = true;
      toast.classList.remove('has-action');
      options.onAction?.();
    });
    toast.appendChild(btn);
  }

  toast.hidden = false;

  toastTimer = setTimeout(() => {
    toast.hidden = true;
    toast.classList.remove('has-action');
  }, hasAction ? 5200 : 2800);
};

// ---------- form & slider sync ----------

const currencySymbolCache = new Map<Country, string>();

const currencySymbol = (country: Country) => {
  const cached = currencySymbolCache.get(country);
  if (cached !== undefined) return cached;
  const r = REGIONS[country];
  const part = new Intl.NumberFormat(r.locale, { style: 'currency', currency: r.currency })
    .formatToParts(0)
    .find((p) => p.type === 'currency');
  const sym = part?.value.replace(/[A-Z]/g, '') || '$';
  currencySymbolCache.set(country, sym);
  return sym;
};

const setField = (el: HTMLInputElement | HTMLSelectElement, value: string, force = false) => {
  if ((force || document.activeElement !== el) && el.value !== value) el.value = value;
};

const fmtNum = (n: number) => (Number.isFinite(n) ? String(Math.round(n * 1e4) / 1e4) : '');

const isCurrencyInput = (el: HTMLElement): boolean => el.dataset.format === 'currency';

const formatForControl = (el: HTMLInputElement | HTMLSelectElement, v: unknown): string => {
  if (typeof v !== 'number') return String(v ?? '');
  if (v === 0 && el.getAttribute('placeholder') === '0') return '';
  return isCurrencyInput(el) ? formatCurrencyInput(v) : fmtNum(v);
};

const syncSlider = (el: HTMLInputElement | null, val: number, min: number, max: number, lockValue = false) => {
  if (!el) return;
  if (Number(el.min) !== min) el.min = String(min);
  if (Number(el.max) !== max) el.max = String(max);
  const clamped = clamp(Number.isFinite(val) ? val : min, min, max);
  if (!lockValue && document.activeElement !== el) {
    el.value = String(clamped);
  }
  const pct = max > min ? ((clamped - min) / (max - min)) * 100 : 0;
  el.style.setProperty('--slider-pct', `${pct.toFixed(1)}%`);
};

const syncDownPct = (force = false) => {
  const pct = state.homePrice > 0 ? (state.downPayment / state.homePrice) * 100 : 0;
  const rounded = Math.round(pct * 100) / 100;
  setField($<HTMLInputElement>('in-down-pct'), fmtNum(rounded), force);
  syncSlider($<HTMLInputElement>('slider-down-pct'), rounded, 5, 50);

  for (const pill of getDownPctPills()) {
    const pVal = parseFloat(pill.dataset.downPct || '0');
    pill.classList.toggle('active', Math.abs(rounded - pVal) < 0.2);
  }
};

const syncAmortPills = () => {
  for (const pill of getAmortPills()) {
    const yVal = parseInt(pill.dataset.amort || '0', 10);
    pill.classList.toggle('active', state.amortizationYears === yVal);
  }
};

const syncTermPills = () => {
  for (const pill of getTermPills()) {
    const tVal = parseInt(pill.dataset.term || '0', 10);
    pill.classList.toggle('active', state.termYears === tVal);
  }
};

const createAdditionalLumpRow = (extraIdx: number, symbol: string): HTMLDivElement => {
  const displayNum = extraIdx + 2;
  const amtId = `in-onetime-lump-${displayNum}`;
  const dateId = `in-onetime-date-${displayNum}`;
  const row = document.createElement('div');
  row.className = 'row-2 lump-entry';
  row.dataset.lumpIndex = String(extraIdx + 1);
  row.innerHTML = `<div class="field grow lump-entry-amount">
    <div class="field-header">
      <label for="${amtId}">Lump sum</label>
    </div>
    <div class="input-wrap">
      <span class="prefix" data-currency>${escapeHtml(symbol)}</span>
      <input id="${amtId}" data-lump-extra-amount="${extraIdx}" data-format="currency" type="text" inputmode="decimal" placeholder="0" />
    </div>
  </div>
  <div class="field grow lump-entry-date">
    <div class="field-header">
      <label for="${dateId}">Date</label>
      <div class="stepper-micro lump-entry-actions">
        <button type="button" class="stepper-btn lump-btn-remove" data-lump-remove="${extraIdx + 1}" title="Remove lump sum" aria-label="Remove lump sum ${displayNum}">−</button>
      </div>
    </div>
    <input id="${dateId}" data-lump-extra-date="${extraIdx}" type="date" aria-label="Lump sum ${displayNum} date" />
  </div>`;
  return row;
};

/** Reconciles additional lump sum rows, adaptive One-time/Lump sum wording, and total summary. */
const syncLumpSumUI = (force = false) => {
  const container = $('lump-sums-container');
  const listEl = $('lump-additional-list');
  if (!container || !listEl) return;

  const extras = state.additionalLumpSums ?? [];
  const isMulti = extras.length > 0;
  const symbol = currencySymbol(state.country);

  container.classList.toggle('is-multi', isMulti);

  const primaryAmtLabel = $('label-onetime-lump');
  if (primaryAmtLabel) {
    const nextLabel = isMulti ? 'Lump sum' : 'One-time lump sum';
    if (primaryAmtLabel.textContent !== nextLabel) primaryAmtLabel.textContent = nextLabel;
  }

  const primaryDateLabel = $('label-onetime-date');
  if (primaryDateLabel) {
    const nextDateLabel = isMulti ? 'Date' : 'Lump sum date';
    if (primaryDateLabel.textContent !== nextDateLabel) primaryDateLabel.textContent = nextDateLabel;
  }

  const primaryDateInput = $<HTMLInputElement>('in-onetime-date');
  if (primaryDateInput) {
    const nextAria = isMulti ? 'Lump sum 1 date' : 'One-time lump sum date';
    if (primaryDateInput.getAttribute('aria-label') !== nextAria) {
      primaryDateInput.setAttribute('aria-label', nextAria);
    }
  }

  const remove0Btn = $<HTMLButtonElement>('btn-lump-remove-0');
  if (remove0Btn) remove0Btn.hidden = !isMulti;

  const addBtn = $<HTMLButtonElement>('btn-lump-add');
  if (addBtn) {
    const atMax = extras.length >= MAX_ADDITIONAL_LUMP_SUMS;
    addBtn.disabled = atMax;
    addBtn.title = atMax
      ? `Maximum of ${MAX_ADDITIONAL_LUMP_SUMS + 1} lump sums reached`
      : 'Add another lump sum';
  }

  while (listEl.children.length < extras.length) {
    listEl.appendChild(createAdditionalLumpRow(listEl.children.length, symbol));
  }
  while (listEl.children.length > extras.length) {
    listEl.lastElementChild?.remove();
  }

  for (let i = 0; i < extras.length; i++) {
    const row = listEl.children[i] as HTMLElement | undefined;
    if (!row) continue;
    const entry = extras[i]!;
    const symEl = row.querySelector<HTMLElement>('[data-currency]');
    if (symEl && symEl.textContent !== symbol) symEl.textContent = symbol;
    const amtEl = row.querySelector<HTMLInputElement>('[data-lump-extra-amount]');
    if (amtEl) setField(amtEl, formatForControl(amtEl, entry.amount), force);
    const dateEl = row.querySelector<HTMLInputElement>('[data-lump-extra-date]');
    if (dateEl) setField(dateEl, entry.date, force);
  }

  const summaryEl = $('lump-sums-summary');
  if (summaryEl) {
    const activeLumps = collectOneTimeLumpSums(state);
    if (isMulti && activeLumps.length >= 2) {
      const total = round2(activeLumps.reduce((s, e) => s + e.amount, 0));
      summaryEl.hidden = false;
      summaryEl.innerHTML = `<span>${activeLumps.length} scheduled lump sums</span><strong>${escapeHtml(
        formatMoney(total, state.country)
      )} total</strong>`;
    } else {
      summaryEl.hidden = true;
      summaryEl.textContent = '';
    }
  }
};

/** Writes state into every form control (skipping the one being typed in unless forced). */
const syncForm = (force = false) => {
  for (const el of getFormKeyControls()) {
    const key = el.dataset.key as keyof MortgageInputs;
    const v = state[key];
    setField(el, formatForControl(el, v), force);
  }
  syncLumpSumUI(force);
  syncDownPct(force);
  syncAmortPills();
  syncTermPills();
  syncSlider($<HTMLInputElement>('slider-rate'), state.annualRate, 1, 12);
};

/** Automatically opens the Optional Housing Costs section when non-zero housing costs are present in state. */
const syncCostsSectionOpen = () => {
  const hasCustomCosts =
    state.propertyTaxYearly > 0 ||
    state.homeInsuranceYearly > 0 ||
    state.feesMonthly > 0 ||
    (state.country === 'US' && state.mode === 'purchase' && state.pmiRate !== DEFAULT_INPUTS.pmiRate);
  if (hasCustomCosts) {
    const costsSection = $<HTMLDetailsElement>('costs-section');
    if (costsSection) costsSection.open = true;
  }
};

/** Shows/hides mode- and country-specific fields and localises labels. */
const syncVisibility = () => {
  const visKey = `${state.country}|${state.mode}|${state.frequency}|${state.extraMonthlyTiming}|${state.lumpSumTiming}`;
  if (visKey === lastVisibilityKey) return;
  lastVisibilityKey = visKey;

  const region = REGIONS[state.country];
  for (const el of getVisibilityEls()) {
    const modeOk = !el.dataset.show || el.dataset.show === state.mode;
    const countryOk = !el.dataset.showCountry || el.dataset.showCountry.split(',').includes(state.country);
    el.hidden = !(modeOk && countryOk);
  }
  for (const b of getSegButtons()) {
    const active = b.dataset.mode === state.mode;
    b.classList.toggle('active', active);
    b.setAttribute('aria-checked', String(active));
  }
  for (const b of getExtraTimingButtons()) {
    const active = b.dataset.extraTiming === state.extraMonthlyTiming;
    b.classList.toggle('active', active);
    b.setAttribute('aria-checked', String(active));
  }
  for (const b of getLumpTimingButtons()) {
    const active = b.dataset.lumpTiming === state.lumpSumTiming;
    b.classList.toggle('active', active);
    b.setAttribute('aria-checked', String(active));
  }
  const lumpHintEl = $('lump-sum-hint');
  if (lumpHintEl) {
    const extraTimingCopy =
      state.extraMonthlyTiming === 'start'
        ? 'Extra monthly payments are applied at the beginning of each month (before interest accrues).'
        : 'Extra monthly payments are applied at the end of each month (with each payment).';
    const lumpTimingCopy =
      state.lumpSumTiming === 'start'
        ? 'The yearly lump sum is applied at the beginning of each loan year (starting on your first payment).'
        : 'The yearly lump sum is applied at the end of each loan year (on each loan anniversary).';
    lumpHintEl.textContent = `Extra payments go straight to principal. ${extraTimingCopy} ${lumpTimingCopy}`;
  }
  const symbol = currencySymbol(state.country);
  for (const el of getCurrencyEls()) el.textContent = symbol;
  for (const el of getTaxLabelEls()) el.textContent = region.propertyTaxLabel;
  for (const el of getFeesLabelEls()) el.textContent = region.feesLabel;

  const hints: string[] = [];
  if (region.compounding === 'semi-annual') {
    hints.push('Canadian fixed rates compound semi-annually — applied automatically.');
  }
  if (state.frequency.startsWith('accelerated')) {
    hints.push(
      'Accelerated = your monthly payment split in ' +
        (state.frequency === 'accelerated-weekly' ? '4' : '2') +
        ', which adds roughly one extra monthly payment per year.'
    );
  }
  $('compounding-hint').textContent = hints.join(' ');
};

const escapeHtml = (s: string) =>
  s.replace(/[&<>"']/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[ch]!);

let milestoneHighlightTimer: ReturnType<typeof setTimeout> | undefined;
let highlightedRow: HTMLElement | null = null;

const setScheduleRovingRow = (targetRow: HTMLElement) => {
  const tbody = $('schedule-body');
  if (!tbody) return;
  const prev = tbody.querySelector<HTMLElement>('tr[tabindex="0"]');
  if (prev && prev !== targetRow) prev.setAttribute('tabindex', '-1');
  targetRow.setAttribute('tabindex', '0');
};

const jumpToBalanceChart = (
  period: number,
  options: {
    milestoneKey?: MilestoneData['key'];
    label?: string;
    announcement?: string;
  } = {}
) => {
  if (!chartsManager || !lastAnalysis || !lastAnalysis.plan.rows.length || !Number.isFinite(period) || period < 1) {
    return;
  }
  const ok = chartsManager.highlightBalancePoint({
    period,
    milestoneKey: options.milestoneKey,
    label: options.label
  });
  if (ok && options.announcement) {
    const sr = document.getElementById('sr-summary');
    if (sr) sr.textContent = options.announcement;
  }
};

const activateScheduleRow = (row: HTMLTableRowElement, explicitChip: HTMLElement | null) => {
  if (!lastAnalysis || !lastAnalysis.plan.rows.length) return;
  const c = lastAnalysis.inputs.country;

  if (explicitChip) {
    const chipPeriod = parseInt(explicitChip.dataset.period || '0', 10);
    const chipKey = explicitChip.dataset.milestone as MilestoneData['key'] | undefined;
    if (chipPeriod > 0) {
      const ms = chipKey ? lastMilestones.find((m) => m.key === chipKey) : undefined;
      jumpToBalanceChart(chipPeriod, {
        milestoneKey: chipKey,
        announcement: ms
          ? `Highlighted ${ms.title} (${ms.dateStr}) on Balance over time chart.`
          : undefined
      });
      return;
    }
  }

  const period = parseInt(row.dataset.period || '0', 10);
  if (period < 1) return;

  const milestoneKey = row.dataset.milestone as MilestoneData['key'] | undefined;
  if (milestoneKey) {
    const ms = lastMilestones.find((m) => m.key === milestoneKey);
    jumpToBalanceChart(period, {
      milestoneKey,
      announcement: ms
        ? `Highlighted ${ms.title} (${ms.dateStr}) on Balance over time chart.`
        : undefined
    });
    return;
  }

  const yearNum = parseInt(row.dataset.year || '0', 10);
  if (yearNum > 0) {
    const yrObj = lastAnalysis.years.find((y) => y.year === yearNum);
    if (yrObj) {
      jumpToBalanceChart(period, {
        label: `Yr ${yrObj.year} (${yrObj.endDate.getFullYear()}) · ${formatCompactMoney(yrObj.endBalance, c)}`,
        announcement: `Highlighted Year ${yrObj.year} (${yrObj.endDate.getFullYear()}, balance ${formatMoney(
          yrObj.endBalance,
          c
        )}) on Balance over time chart.`
      });
      return;
    }
  }

  const planRow = lastAnalysis.plan.rows[Math.min(lastAnalysis.plan.rows.length - 1, period - 1)];
  if (planRow) {
    const dateStr = formatMonthYear(planRow.date, c);
    jumpToBalanceChart(period, {
      label: `${dateStr} (#${planRow.n}) · ${formatCompactMoney(planRow.balance, c)}`,
      announcement: `Highlighted payment #${planRow.n} (${dateStr}, balance ${formatMoney(
        planRow.balance,
        c
      )}) on Balance over time chart.`
    });
  }
};

const scrollToMilestone = (targetYear: number, targetMonth: number) => {
  const details = document.querySelector<HTMLDetailsElement>('details.schedule');
  if (details && !details.open) {
    details.open = true;
  }
  if (scheduleDirty && lastAnalysis) {
    renderScheduleRows(lastAnalysis, lastMilestones);
    scheduleDirty = false;
  }

  const isMonthly = scheduleView === 'monthly';
  const targetRow = isMonthly
    ? document.getElementById(`schedule-row-month-${targetMonth}`)
    : document.getElementById(`schedule-row-year-${targetYear}`);

  if (targetRow) {
    setScheduleRovingRow(targetRow);
    clearTimeout(milestoneHighlightTimer);
    if (highlightedRow && highlightedRow !== targetRow) {
      highlightedRow.classList.remove('milestone-row-highlight');
    }
    targetRow.scrollIntoView({
      behavior: prefersReducedMotion() ? 'auto' : 'smooth',
      block: 'center'
    });
    targetRow.classList.remove('milestone-row-highlight');
    void targetRow.offsetWidth; // Force DOM reflow to re-trigger CSS pulse
    targetRow.classList.add('milestone-row-highlight');
    highlightedRow = targetRow;
    milestoneHighlightTimer = setTimeout(() => {
      targetRow.classList.remove('milestone-row-highlight');
      if (highlightedRow === targetRow) highlightedRow = null;
    }, 2400);
  }
};

const renderMilestonesShowcase = (milestones: MilestoneData[]) => {
  const container = $('milestones-showcase');
  const wrap = $('milestones-showcase-wrap');
  const countEl = $('milestones-count');
  if (!container || !wrap) return;

  if (milestones.length === 0) {
    wrap.hidden = true;
    return;
  }
  wrap.hidden = false;
  if (countEl) {
    countEl.textContent = `${milestones.length} Landmark${milestones.length === 1 ? '' : 's'}`;
  }
  container.style.setProperty('--milestone-cols', String(Math.max(1, milestones.length)));
  container.dataset.cols = String(milestones.length);
  const isMonthly = scheduleView === 'monthly';

  container.innerHTML = milestones
    .map(
      (m) => `
    <div class="milestone-card milestone-card-${m.key}" data-milestone="${m.key}" data-year="${m.year}" data-month="${m.monthIndex}">
      <div class="milestone-card-top">
        <span class="milestone-tag ${m.pillClass}">
          <span class="milestone-tag-glyph" aria-hidden="true">${m.icon}</span>
          <span class="milestone-tag-label">${escapeHtml(m.title)}</span>
        </span>
        <span class="milestone-card-target">${isMonthly ? `#${m.monthIndex}` : `Yr ${m.year}`}</span>
      </div>
      <div class="milestone-card-date">${escapeHtml(m.dateStr)}</div>
      <div class="milestone-card-metric">
        <span class="metric-main">${escapeHtml(m.mainMetric)}</span>
        <span class="metric-sub">${escapeHtml(m.subMetric)}</span>
      </div>
      <div class="milestone-card-desc" title="${escapeHtml(m.descText)}">${escapeHtml(m.descText)}</div>
      <div class="milestone-card-foot">
        <button type="button" class="milestone-foot-btn milestone-foot-schedule" data-milestone-action="schedule" aria-label="View ${escapeHtml(m.title)} (Year ${m.year}) in schedule">
          <span>Schedule</span>
          <span class="milestone-card-arrow" aria-hidden="true">↓</span>
        </button>
        <button type="button" class="milestone-foot-btn milestone-foot-chart" data-milestone-action="chart" aria-label="Highlight ${escapeHtml(m.title)} (${escapeHtml(m.dateStr)}) on Balance over time chart">
          <span>Chart</span>
          <span class="milestone-card-arrow milestone-card-arrow-up" aria-hidden="true">↑</span>
        </button>
      </div>
    </div>`
    )
    .join('');
};

const syncHeroChips = (currentVal: number, baseVal: number, maxVal: number) => {
  const chips: Array<[string, number]> = [
    ['chip-base', baseVal],
    ['chip-plus-10', Math.min(maxVal, round2(baseVal * 1.1))],
    ['chip-plus-25', Math.min(maxVal, round2(baseVal * 1.25))],
    ['chip-double', maxVal]
  ];
  for (const [id, target] of chips) {
    const el = $<HTMLButtonElement>(id);
    if (el) {
      const active = baseVal > 0 && Math.abs(currentVal - target) < 0.05;
      el.classList.toggle('active', active);
      el.setAttribute('aria-pressed', String(active));
    }
  }
};

// ---------- Pin & Compare rendering ----------

const setDeltaBadge = (
  el: HTMLElement | null,
  text: string | null,
  tone: 'better' | 'worse' | 'neutral'
) => {
  if (!el) return;
  if (!text) {
    el.hidden = true;
    el.textContent = '';
    el.classList.remove('better', 'worse', 'neutral');
    return;
  }
  el.hidden = false;
  el.textContent = text;
  el.classList.remove('better', 'worse', 'neutral');
  el.classList.add(tone);
};

const renderPinnedComparison = (a: Analysis, hasLoan: boolean) => {
  const pinBtn = $('btn-pin');
  const pinText = $('btn-pin-text');
  const pinnedBar = $('pinned-bar');
  const heroDeltaRow = $('hero-delta-row');
  const isPinned = Boolean(pinnedAnalysis && pinnedAnalysis.loanAmount > 0);

  if (pinBtn) {
    pinBtn.classList.toggle('is-pinned', isPinned);
    pinBtn.setAttribute('aria-pressed', String(isPinned));
    pinBtn.title = isPinned ? 'Unpin Plan A comparison' : 'Pin current plan as Plan A to compare against changes';
  }
  if (pinText) {
    pinText.textContent = isPinned ? 'Pinned · Clear' : 'Pin to compare';
  }

  if (!isPinned || !pinnedAnalysis || !hasLoan) {
    if (pinnedBar) pinnedBar.hidden = true;
    if (heroDeltaRow) heroDeltaRow.hidden = true;
    setDeltaBadge($('delta-payment'), null, 'neutral');
    setDeltaBadge($('delta-housing'), null, 'neutral');
    setDeltaBadge($('delta-loan'), null, 'neutral');
    setDeltaBadge($('delta-interest'), null, 'neutral');
    setDeltaBadge($('delta-payoff'), null, 'neutral');
    return;
  }

  const p = pinnedAnalysis;
  const c = a.inputs.country;
  const delta = compareAnalyses(a, p);

  if (pinnedBar) {
    pinnedBar.hidden = false;
    const metaEl = $('pinned-bar-meta');
    if (metaEl) {
      const countryPrefix = p.inputs.country !== c ? `${p.inputs.country} · ` : '';
      metaEl.textContent = `(${countryPrefix}${formatCompactMoney(p.loanAmount, p.inputs.country)} · ${p.inputs.annualRate}% · ${p.inputs.amortizationYears}y)`;
    }
  }

  const samePlan =
    Math.abs(delta.monthlyPaymentDelta) < 0.5 &&
    Math.abs(delta.monthlyHousingDelta) < 0.5 &&
    Math.abs(delta.loanDelta) < 1 &&
    Math.abs(delta.interestDelta) < 1 &&
    delta.monthsDelta === 0;

  if (heroDeltaRow) heroDeltaRow.hidden = false;
  if (samePlan) {
    setDeltaBadge($('delta-payment'), 'Matches Plan A — adjust any input to compare', 'neutral');
    setDeltaBadge($('delta-housing'), null, 'neutral');
    setDeltaBadge($('delta-loan'), null, 'neutral');
    setDeltaBadge($('delta-interest'), null, 'neutral');
    setDeltaBadge($('delta-payoff'), null, 'neutral');
    return;
  }

  if (Math.abs(delta.monthlyPaymentDelta) >= 0.5) {
    setDeltaBadge(
      $('delta-payment'),
      formatSignedMoney(delta.monthlyPaymentDelta, c, false, '/mo'),
      delta.monthlyPaymentDelta < 0 ? 'better' : 'worse'
    );
  } else {
    setDeltaBadge($('delta-payment'), 'Same payment/mo', 'neutral');
  }

  if (delta.hasHousingCostDiff && Math.abs(delta.monthlyHousingDelta) >= 1) {
    setDeltaBadge(
      $('delta-housing'),
      `${formatSignedMoney(delta.monthlyHousingDelta, c, false, '/mo')} all-in`,
      delta.monthlyHousingDelta < 0 ? 'better' : 'worse'
    );
  } else {
    setDeltaBadge($('delta-housing'), null, 'neutral');
  }

  if (Math.abs(delta.loanDelta) >= 1) {
    setDeltaBadge(
      $('delta-loan'),
      `${formatSignedMoney(delta.loanDelta, c)} vs. Plan A`,
      delta.loanDelta < 0 ? 'better' : 'worse'
    );
  } else {
    setDeltaBadge($('delta-loan'), null, 'neutral');
  }

  if (Math.abs(delta.interestDelta) >= 1) {
    setDeltaBadge(
      $('delta-interest'),
      `${formatSignedMoney(delta.interestDelta, c)} interest`,
      delta.interestDelta < 0 ? 'better' : 'worse'
    );
  } else {
    setDeltaBadge($('delta-interest'), null, 'neutral');
  }

  if (delta.monthsDelta !== 0) {
    setDeltaBadge(
      $('delta-payoff'),
      `${formatDuration(Math.abs(delta.monthsDelta))} ${delta.monthsDelta < 0 ? 'sooner' : 'later'}`,
      delta.monthsDelta < 0 ? 'better' : 'worse'
    );
  } else {
    setDeltaBadge($('delta-payoff'), null, 'neutral');
  }
};

// ---------- Renewal Rate Stress-Test rendering ----------

const activeRenewalRate = (a: Analysis): number => {
  if (renewalShockOffset !== null) {
    return clamp(round2(a.inputs.annualRate + renewalShockOffset), 0, 30);
  }
  return clamp(customRenewalRate ?? a.inputs.annualRate + 1, 0, 30);
};

const renderRenewalCard = (a: Analysis, hasLoan: boolean) => {
  const card = $('renewal-card');
  if (!card) return;

  const rate = activeRenewalRate(a);
  const res = hasLoan ? computeRenewalStressTest(a, rate, 250) : null;
  lastRenewalResult = res;

  if (!res) {
    card.hidden = true;
    return;
  }

  card.hidden = false;
  const c = a.inputs.country;
  const money = (x: number, cents = false) => formatMoney(x, c, cents);
  const freqNoun = FREQUENCIES[a.inputs.frequency].noun;

  $('renewal-title').textContent = `Year-${res.termYears} Renewal Stress-Test`;
  $('renewal-meta').textContent = res.paidOffBeforeRenewal
    ? `Retired before Year ${res.termYears}`
    : `${formatMonthYear(res.renewalDate, c)} · ${res.remainingAmortYears} yrs remaining`;

  for (const pill of getRenewalShockPills()) {
    const shockVal = parseFloat(pill.dataset.shock || '0');
    pill.classList.toggle('active', renewalShockOffset !== null && Math.abs(renewalShockOffset - shockVal) < 1e-6);
  }

  const rateInput = $<HTMLInputElement>('in-renewal-rate');
  if (rateInput) {
    setField(rateInput, fmtNum(res.renewalRate), false);
  }

  $('out-renewal-balance').textContent = money(res.planBalanceAtTerm);
  $('out-renewal-rate-label').textContent = `At ${res.renewalRate.toFixed(2)}%`;

  const deltaEl = $('out-renewal-delta');
  deltaEl.classList.remove('delta-up', 'delta-down');

  if (res.paidOffBeforeRenewal) {
    $('out-renewal-payment').textContent = money(0);
    deltaEl.textContent = 'Paid off!';
    deltaEl.classList.add('delta-down');
  } else {
    $('out-renewal-payment').textContent =
      a.inputs.frequency === 'monthly'
        ? `${money(res.renewalPayment)}/mo`
        : `${money(res.renewalPayment)} ${freqNoun}`;
    if (Math.abs(res.monthlyDelta) < 1) {
      deltaEl.textContent = 'No change';
    } else {
      deltaEl.textContent = formatSignedMoney(res.monthlyDelta, c, false, '/mo');
      deltaEl.classList.add(res.monthlyDelta > 0 ? 'delta-up' : 'delta-down');
    }
  }

  const cushionEl = $('out-renewal-cushion');
  if (cushionEl) {
    if (res.paidOffBeforeRenewal) {
      cushionEl.hidden = false;
      cushionEl.innerHTML = `<strong>Prepayment Renewal Cushion:</strong> Your current plan clears the entire loan before Year ${res.termYears}, eliminating renewal rate risk altogether.`;
    } else if (res.balanceReduction >= 1 && res.monthlyCushion >= 1) {
      cushionEl.hidden = false;
      cushionEl.innerHTML = `<strong>Prepayment Renewal Cushion:</strong> Your strategy shrinks your Year-${res.termYears} renewal balance by <strong>${money(
        res.balanceReduction
      )}</strong>, cutting a ${res.renewalRate.toFixed(2)}% renewal payment by <strong>${money(
        res.monthlyCushion
      )}/mo</strong>.`;
    } else if (res.previewBalanceReduction >= 1 && res.previewMonthlyCushion >= 1) {
      cushionEl.hidden = false;
      cushionEl.innerHTML = `<strong>Renewal Cushion Preview:</strong> Prepaying <strong>${money(
        res.previewExtraMonthly
      )}/mo</strong> now shrinks your Year-${res.termYears} renewal balance by <strong>${money(
        res.previewBalanceReduction
      )}</strong>, cutting a ${res.renewalRate.toFixed(2)}% renewal payment by <strong>${money(
        res.previewMonthlyCushion
      )}/mo</strong>.`;
    } else {
      cushionEl.hidden = true;
    }
  }
};

// ---------- Reverse Goal-Seeker rendering ----------

const syncGoalInputs = (a: Analysis) => {
  const start = parseDate(a.inputs.startDate);
  const targetDate = addMonthsClamped(start, Math.max(0, goalTargetMonths - 1));
  const yearsVal = Math.round((goalTargetMonths / 12) * 10) / 10;

  setField($<HTMLInputElement>('in-goal-years'), fmtNum(yearsVal), false);
  const monthSel = $<HTMLSelectElement>('in-goal-month');
  const yearIn = $<HTMLInputElement>('in-goal-year');
  if (monthSel && document.activeElement !== monthSel) {
    monthSel.value = String(targetDate.getMonth());
  }
  if (yearIn) {
    setField(yearIn, String(targetDate.getFullYear()), false);
  }

  for (const pill of getGoalPresetPills()) {
    const py = parseInt(pill.dataset.goalYears || '0', 10);
    pill.classList.toggle('active', Math.abs(goalTargetMonths - py * 12) <= 1);
  }
};

const renderGoalSeeker = (a: Analysis, hasLoan: boolean) => {
  const card = $('goal-seeker-card');
  const statCard = $('stat-payoff-card');
  if (!card) return;

  const visible = goalSeekerOpen && hasLoan;
  card.hidden = !visible;
  if (statCard) {
    statCard.classList.toggle('is-open', visible);
    statCard.setAttribute('aria-expanded', String(visible));
  }
  if (!visible) {
    lastGoalResult = null;
    return;
  }

  syncGoalInputs(a);
  const res = solveExtraForTarget(a, goalTargetMonths);
  lastGoalResult = res;

  const textEl = $('goal-result-text');
  const applyBtn = $<HTMLButtonElement>('btn-goal-apply');
  if (!res || !textEl || !applyBtn) return;

  const c = a.inputs.country;
  const money = (x: number) => formatMoney(x, c);
  const targetStr = formatMonthYear(res.projectedPayoffDate, c);
  const capWarn = res.exceedsCap
    ? `<span class="goal-warn">⚠ Exceeds typical regional penalty-free annual prepayment limit — verify with your lender.</span>`
    : '';

  if (res.alreadyOnTrack && Math.abs(res.requiredExtraMonthly - a.inputs.extraMonthly) < 1) {
    textEl.innerHTML = `You're already on track to be mortgage-free by <strong>${formatMonthYear(
      a.plan.payoffDate,
      c
    )}</strong> (${formatDuration(scheduleMonths(a.plan))}).`;
    applyBtn.disabled = true;
    applyBtn.textContent = 'Target met';
  } else if (res.alreadyMetWithoutExtra) {
    textEl.innerHTML = `Your loan already pays off by <strong>${targetStr}</strong> with <strong>${money(
      0
    )}/mo</strong> extra.`;
    applyBtn.disabled = a.inputs.extraMonthly <= 0;
    applyBtn.textContent = `Set extra to ${money(0)}/mo`;
  } else if (res.alreadyOnTrack) {
    textEl.innerHTML = `Your current plan finishes earlier (${formatMonthYear(
      a.plan.payoffDate,
      c
    )}). To hit <strong>${targetStr}</strong>, you'd need <strong>${money(res.requiredExtraMonthly)}/mo</strong> extra.${capWarn}`;
    applyBtn.disabled = false;
    applyBtn.textContent = `Set ${money(res.requiredExtraMonthly)}/mo`;
  } else {
    const deltaPart =
      a.inputs.extraMonthly > 0
        ? ` (${formatSignedMoney(res.deltaExtraMonthly, c)}/mo vs. current)`
        : '';
    const savedPart =
      res.interestSavedVsCurrent >= 1
        ? ` and saves <strong>${money(res.interestSavedVsCurrent)}</strong> more in interest`
        : '';
    textEl.innerHTML = `Requires <strong>+${money(
      res.requiredExtraMonthly
    )}/mo</strong> extra${deltaPart} to retire debt by <strong>${targetStr}</strong>${savedPart}.${capWarn}`;
    applyBtn.disabled = false;
    applyBtn.textContent = `Apply +${money(res.requiredExtraMonthly)}/mo`;
  }
};

// ---------- Schedule Table ----------

const renderScheduleRows = (a: Analysis, milestones: MilestoneData[]) => {
  const inp = a.inputs;
  const c = inp.country;
  const money = (x: number, cents = false) => formatMoney(x, c, cents);
  const { plan } = a;
  const isMonthly = scheduleView === 'monthly';
  const includeDay = plan.periodsPerYear > 12;

  // Pre-index milestones in O(M) so row lookups are O(1) instead of O(N * M)
  const milestoneMap = new Map<number, MilestoneData[]>();
  for (const ms of milestones) {
    const idx = isMonthly ? ms.monthIndex : ms.year;
    let bucket = milestoneMap.get(idx);
    if (!bucket) {
      bucket = [];
      milestoneMap.set(idx, bucket);
    }
    bucket.push(ms);
  }

  const renderBadges = (matching: MilestoneData[] | undefined) =>
    matching
      ? matching
          .map(
            (ms) =>
              `<span class="milestone-chip-link" data-milestone="${ms.key}" data-period="${ms.monthIndex}" title="Highlight ${escapeHtml(
                ms.title
              )} on Balance chart">${ms.badgeDesktop}</span>`
          )
          .join('')
      : '';
  const renderPips = (matching: MilestoneData[] | undefined) =>
    matching
      ? matching
          .map(
            (ms) =>
              `<span class="milestone-chip-link" data-milestone="${ms.key}" data-period="${ms.monthIndex}" title="Highlight ${escapeHtml(
                ms.title
              )} on Balance chart">${ms.pipMobile}</span>`
          )
          .join('')
      : '';

  $('schedule-body').innerHTML = isMonthly
    ? plan.rows
        .map((r, idx) => {
          const m = formatShortDate(r.date, c, includeDay);
          const y = r.date.getFullYear();
          const y2 = String(y).slice(-2);
          const matching = milestoneMap.get(r.n);
          const primaryMilestone = matching?.[0];
          const rowClass = primaryMilestone
            ? `milestone-row row-milestone-${primaryMilestone.key} schedule-row-interactive`
            : 'schedule-row-interactive';
          const badges = renderBadges(matching);
          const pips = renderPips(matching);
          const rowTitle = primaryMilestone
            ? `Highlight ${primaryMilestone.title} on Balance chart`
            : `Highlight payment #${r.n} (${m} ${y}) on Balance chart`;
          const milestoneAttr = primaryMilestone ? ` data-milestone="${primaryMilestone.key}"` : '';
          return `<tr class="${rowClass}" id="schedule-row-month-${r.n}" data-period="${r.n}"${milestoneAttr} tabindex="${idx === 0 ? '0' : '-1'}" title="${escapeHtml(rowTitle)}" aria-label="${escapeHtml(`${rowTitle}, balance ${money(r.balance, false)}`)}">
            <td class="col-num">${r.n}</td>
            <td class="col-date">${m} <span class="date-yr-full">${y}</span><span class="date-yr-short">'${y2}</span>${badges ? `<span class="milestone-badge-desktop">${badges}</span>` : ''}${pips ? `<span class="milestone-pip-mobile">${pips}</span>` : ''}</td>
            <td class="col-payment">${money(r.scheduled + r.extra, false)}</td>
            <td class="col-interest">${money(r.interest, false)}</td>
            <td class="col-principal">${money(r.principal, false)}</td>
            <td class="col-extra">${r.extra > 0 ? money(r.extra, false) : '—'}</td>
            <td class="col-balance">${money(r.balance, false)}</td>
          </tr>`;
        })
        .join('')
    : a.years
        .map((y, idx) => {
          const matching = milestoneMap.get(y.year);
          const badges = renderBadges(matching);
          const pips = renderPips(matching);
          const primaryMilestone = matching?.[0];
          const rowClass = primaryMilestone
            ? `milestone-row row-milestone-${primaryMilestone.key} schedule-row-interactive`
            : 'schedule-row-interactive';
          const y2 = String(y.endDate.getFullYear()).slice(-2);
          const endPeriod = Math.min(plan.rows.length, y.year * plan.periodsPerYear);
          const targetPeriod = primaryMilestone ? primaryMilestone.monthIndex : endPeriod;
          const rowTitle = primaryMilestone
            ? `Highlight ${primaryMilestone.title} (Year ${y.year}) on Balance chart`
            : `Highlight Year ${y.year} (${y.endDate.getFullYear()}) on Balance chart`;
          const milestoneAttr = primaryMilestone ? ` data-milestone="${primaryMilestone.key}"` : '';

          return `<tr class="${rowClass}" id="schedule-row-year-${y.year}" data-period="${targetPeriod}" data-year="${y.year}"${milestoneAttr} tabindex="${idx === 0 ? '0' : '-1'}" title="${escapeHtml(rowTitle)}" aria-label="${escapeHtml(`${rowTitle}, balance ${money(y.endBalance)}`)}">
            <td class="col-year">
              <span class="year-num">${y.year}</span>
              <span class="year-date muted"><span class="date-yr-full">${y.endDate.getFullYear()}</span><span class="date-yr-short">'${y2}</span></span>
              ${badges ? `<span class="milestone-badge-desktop">${badges}</span>` : ''}
              ${pips ? `<span class="milestone-pip-mobile">${pips}</span>` : ''}
            </td>
            <td class="col-interest">${money(y.interest)}</td>
            <td class="col-principal">${money(y.principal)}</td>
            <td class="col-extra">${y.extra > 0 ? money(y.extra) : '—'}</td>
            <td class="col-balance">${money(y.endBalance)}</td>
          </tr>`;
        })
        .join('');
};

// ---------- Beginner-Friendly Interactive Guide ("Ideas to Play With") ----------

const IDEA_EXTRA_STEP = 150;
const IDEA_LUMP_AMOUNT = 10_000;
const IDEA_RATE_CUT = 0.5;

type StarterIdeaId = 'extra' | 'biweekly' | 'lump' | 'rate';

type ExtraUndoEntry = { delta: number; resultExtra: number };
type BiweeklyUndoEntry = { prevFrequency: Frequency };
type LumpUndoEntry =
  | { kind: 'primary'; prevAmount: number; prevDate: string; appliedAmount: number; appliedDate: string }
  | { kind: 'additional'; amount: number; date: string; expectedAdditionalLen: number };
type RateUndoEntry = { cut: number; resultRate: number };

const ideaUndo: {
  extra: ExtraUndoEntry[];
  biweekly: BiweeklyUndoEntry[];
  lump: LumpUndoEntry[];
  rate: RateUndoEntry[];
} = {
  extra: [],
  biweekly: [],
  lump: [],
  rate: []
};

const saveIdeaUndoStacks = () => {
  if (hydratedFromUrl) return;
  try {
    const hasAny =
      ideaUndo.extra.length > 0 ||
      ideaUndo.biweekly.length > 0 ||
      ideaUndo.lump.length > 0 ||
      ideaUndo.rate.length > 0;
    if (hasAny) {
      localStorage.setItem(IDEA_UNDO_KEY, JSON.stringify(ideaUndo));
    } else {
      localStorage.removeItem(IDEA_UNDO_KEY);
    }
  } catch {
    /* storage unavailable */
  }
};

const loadIdeaUndoStacks = () => {
  if (hydratedFromUrl) return;
  try {
    const raw = localStorage.getItem(IDEA_UNDO_KEY);
    if (!raw) return;
    const parsed = JSON.parse(raw) as Partial<typeof ideaUndo> | null;
    if (!parsed || typeof parsed !== 'object') return;
    if (Array.isArray(parsed.extra)) {
      ideaUndo.extra = parsed.extra.filter(
        (e): e is ExtraUndoEntry =>
          Boolean(e) && typeof e.delta === 'number' && typeof e.resultExtra === 'number'
      );
    }
    if (Array.isArray(parsed.biweekly)) {
      ideaUndo.biweekly = parsed.biweekly.filter(
        (e): e is BiweeklyUndoEntry => Boolean(e) && typeof e.prevFrequency === 'string' && e.prevFrequency in FREQUENCIES
      );
    }
    if (Array.isArray(parsed.lump)) {
      ideaUndo.lump = parsed.lump.filter((e): e is LumpUndoEntry => {
        if (!e || typeof e !== 'object') return false;
        if (e.kind === 'primary') {
          return (
            typeof e.prevAmount === 'number' &&
            typeof e.prevDate === 'string' &&
            typeof e.appliedAmount === 'number' &&
            typeof e.appliedDate === 'string'
          );
        }
        if (e.kind === 'additional') {
          return (
            typeof e.amount === 'number' &&
            typeof e.date === 'string' &&
            typeof e.expectedAdditionalLen === 'number'
          );
        }
        return false;
      });
    }
    if (Array.isArray(parsed.rate)) {
      ideaUndo.rate = parsed.rate.filter(
        (e): e is RateUndoEntry => Boolean(e) && typeof e.cut === 'number' && typeof e.resultRate === 'number'
      );
    }
  } catch {
    /* ignore corrupt storage */
  }
};

const clearIdeaUndoStacks = () => {
  ideaUndo.extra.length = 0;
  ideaUndo.biweekly.length = 0;
  ideaUndo.lump.length = 0;
  ideaUndo.rate.length = 0;
  saveIdeaUndoStacks();
};

const pruneIdeaUndoStacks = (inp: MortgageInputs) => {
  let changed = false;
  const extraTop = ideaUndo.extra[ideaUndo.extra.length - 1];
  if (extraTop && (inp.extraMonthly <= 0 || Math.abs(inp.extraMonthly - extraTop.resultExtra) > 0.01)) {
    ideaUndo.extra.length = 0;
    changed = true;
  }

  if (ideaUndo.biweekly.length > 0 && inp.frequency !== 'accelerated-bi-weekly') {
    ideaUndo.biweekly.length = 0;
    changed = true;
  }

  while (ideaUndo.lump.length > 0) {
    const top = ideaUndo.lump[ideaUndo.lump.length - 1]!;
    if (top.kind === 'additional') {
      const hasMatch =
        inp.additionalLumpSums.length === top.expectedAdditionalLen &&
        inp.additionalLumpSums.some(
          (entry) => Math.abs(entry.amount - top.amount) < 0.01 && entry.date === top.date
        );
      if (hasMatch) break;
      ideaUndo.lump.pop();
      changed = true;
    } else {
      const primaryMatches =
        Math.abs(inp.oneTimeLumpSum - top.appliedAmount) < 0.01 && inp.oneTimeLumpSumDate === top.appliedDate;
      if (primaryMatches) break;
      ideaUndo.lump.pop();
      changed = true;
    }
  }

  const rateTop = ideaUndo.rate[ideaUndo.rate.length - 1];
  if (rateTop && Math.abs(inp.annualRate - rateTop.resultRate) > 0.001) {
    ideaUndo.rate.length = 0;
    changed = true;
  }

  if (changed) saveIdeaUndoStacks();
};

const syncStarterCardUndoState = (guide: HTMLElement, id: StarterIdeaId, count: number, isComplete: boolean) => {
  const card = guide.querySelector<HTMLElement>(`.starter-card[data-idea="${id}"]`);
  const undoBtn = $<HTMLButtonElement>(`btn-idea-undo-${id}`);
  if (card) {
    card.classList.toggle('is-activated', count > 0);
    card.classList.toggle('is-complete', isComplete);
  }
  if (undoBtn) {
    undoBtn.hidden = count === 0;
    undoBtn.textContent = count > 1 ? `↺ Undo (${count})` : '↺ Undo';
    const labelMap: Record<StarterIdeaId, string> = {
      extra: 'extra monthly experiment',
      biweekly: 'accelerated bi-weekly experiment',
      lump: 'lump sum experiment',
      rate: 'rate reduction experiment'
    };
    const stepSuffix = count > 1 ? ` (${count} steps applied)` : '';
    undoBtn.setAttribute('aria-label', `Undo ${labelMap[id]}${stepSuffix}`);
    undoBtn.title = count > 1 ? `Undo last step (${count} applied)` : 'Undo this suggestion';
  }
};

const renderStarterGuide = (a: Analysis, hasLoan: boolean) => {
  pruneIdeaUndoStacks(a.inputs);
  const guide = $<HTMLDetailsElement>('starter-guide');
  if (!guide || !guide.open) return;

  const inp = a.inputs;
  const c = inp.country;
  const sym = currencySymbol(c);
  const money = (x: number) => formatMoney(x, c);

  const extraCardTitle = guide.querySelector<HTMLElement>('[data-idea="extra"] .starter-card-title');
  if (extraCardTitle) extraCardTitle.textContent = `The ${sym}5-a-day effect`;

  const btnExtra = $<HTMLButtonElement>('btn-idea-extra');
  const btnBiweekly = $<HTMLButtonElement>('btn-idea-biweekly');
  const btnLump = $<HTMLButtonElement>('btn-idea-lump');
  const btnRate = $<HTMLButtonElement>('btn-idea-rate');
  const impExtra = $('idea-impact-extra');
  const impBiweekly = $('idea-impact-biweekly');
  const impLump = $('idea-impact-lump');
  const impRate = $('idea-impact-rate');
  const btnPinIdea = $<HTMLButtonElement>('btn-idea-pin');
  if (btnPinIdea) {
    btnPinIdea.textContent = pinnedState ? 'Clear pinned Plan A' : 'Pin Plan A to compare side-by-side';
  }

  if (!hasLoan) {
    for (const el of [impExtra, impBiweekly, impLump, impRate]) {
      if (el) el.textContent = '';
    }
    for (const btn of [btnExtra, btnBiweekly, btnLump, btnRate]) {
      if (btn) {
        btn.disabled = true;
        btn.classList.remove('is-active');
      }
    }
    for (const id of ['extra', 'biweekly', 'lump', 'rate'] as StarterIdeaId[]) {
      syncStarterCardUndoState(guide, id, 0, true);
    }
    return;
  }

  const baseSim = {
    principal: a.loanAmount,
    annualRate: inp.annualRate,
    compounding: REGIONS[c].compounding,
    years: inp.amortizationYears,
    frequency: inp.frequency,
    startDate: inp.startDate,
    extraMonthly: inp.extraMonthly,
    extraMonthlyTiming: inp.extraMonthlyTiming,
    annualLumpSum: inp.annualLumpSum,
    lumpSumTiming: inp.lumpSumTiming,
    oneTimeLumpSum: inp.oneTimeLumpSum,
    oneTimeLumpSumDate: inp.oneTimeLumpSumDate,
    additionalLumpSums: inp.additionalLumpSums,
    offsetBalance: REGIONS[c].supportsOffset ? inp.offsetBalance : 0,
    paymentIncrease: a.paymentIncrease
  };

  const curMonths = scheduleMonths(a.plan);
  const formatImpact = (sim: ReturnType<typeof simulateScheduleSummary>): string => {
    const savedInt = round2(Math.max(0, a.plan.totalInterest - sim.totalInterest));
    const savedMos = Math.max(0, Math.round(curMonths - scheduleMonths(sim)));
    if (savedInt >= 1 && savedMos > 0) return `Saves ${money(savedInt)} · ${formatDuration(savedMos)}`;
    if (savedInt >= 1) return `Saves ${money(savedInt)}`;
    if (savedMos > 0) return `${formatDuration(savedMos)} sooner`;
    return '';
  };

  // 1. +$150/mo extra
  if (btnExtra && impExtra) {
    const sim = simulateScheduleSummary({ ...baseSim, extraMonthly: inp.extraMonthly + IDEA_EXTRA_STEP });
    impExtra.textContent = formatImpact(sim);
    btnExtra.textContent = `Try +${money(IDEA_EXTRA_STEP)}/mo`;
    btnExtra.disabled = false;
    btnExtra.classList.remove('is-active');
    syncStarterCardUndoState(guide, 'extra', ideaUndo.extra.length, false);
  }

  // 2. Accelerated bi-weekly
  if (btnBiweekly && impBiweekly) {
    if (inp.frequency === 'accelerated-bi-weekly') {
      impBiweekly.textContent = 'Active on your plan';
      btnBiweekly.textContent = '✓ Active';
      btnBiweekly.disabled = true;
      btnBiweekly.classList.add('is-active');
      syncStarterCardUndoState(guide, 'biweekly', Math.max(1, ideaUndo.biweekly.length), true);
    } else {
      const sim = simulateScheduleSummary({ ...baseSim, frequency: 'accelerated-bi-weekly' });
      impBiweekly.textContent = formatImpact(sim);
      btnBiweekly.textContent = 'Try accel. bi-weekly';
      btnBiweekly.disabled = false;
      btnBiweekly.classList.remove('is-active');
      syncStarterCardUndoState(guide, 'biweekly', ideaUndo.biweekly.length, false);
    }
  }

  // 3. $10,000 lump sum (primary if empty, else appended via additionalLumpSums)
  if (btnLump && impLump) {
    const canAddExtraLump = inp.oneTimeLumpSum <= 0 || inp.additionalLumpSums.length < MAX_ADDITIONAL_LUMP_SUMS;
    if (!canAddExtraLump) {
      impLump.textContent = '';
      btnLump.textContent = 'Lump sum list full';
      btnLump.disabled = true;
      btnLump.classList.remove('is-active');
      syncStarterCardUndoState(guide, 'lump', ideaUndo.lump.length, true);
    } else {
      const sim =
        inp.oneTimeLumpSum <= 0
          ? simulateScheduleSummary({ ...baseSim, oneTimeLumpSum: IDEA_LUMP_AMOUNT, oneTimeLumpSumDate: inp.startDate })
          : simulateScheduleSummary({
              ...baseSim,
              additionalLumpSums: [...inp.additionalLumpSums, { amount: IDEA_LUMP_AMOUNT, date: inp.startDate }]
            });
      impLump.textContent = formatImpact(sim);
      btnLump.textContent =
        inp.oneTimeLumpSum <= 0
          ? `Try ${money(IDEA_LUMP_AMOUNT)} lump sum`
          : ideaUndo.lump.length > 0
            ? `+${money(IDEA_LUMP_AMOUNT)} more`
            : `Add ${money(IDEA_LUMP_AMOUNT)} lump sum`;
      btnLump.disabled = false;
      btnLump.classList.remove('is-active');
      syncStarterCardUndoState(guide, 'lump', ideaUndo.lump.length, false);
    }
  }

  // 4. -0.50% rate
  if (btnRate && impRate) {
    if (inp.annualRate <= 0.05) {
      impRate.textContent = 'Already at 0%';
      btnRate.textContent = 'Rate at minimum';
      btnRate.disabled = true;
      btnRate.classList.remove('is-active');
      syncStarterCardUndoState(guide, 'rate', ideaUndo.rate.length, true);
    } else {
      const cut = Math.min(IDEA_RATE_CUT, round2(inp.annualRate));
      const nextRate = round2(Math.max(0, inp.annualRate - cut));
      const sim = simulateScheduleSummary({ ...baseSim, annualRate: nextRate });
      impRate.textContent = formatImpact(sim);
      btnRate.textContent = `Try −${cut.toFixed(2)}% rate`;
      btnRate.disabled = false;
      btnRate.classList.remove('is-active');
      syncStarterCardUndoState(guide, 'rate', ideaUndo.rate.length, false);
    }
  }
};

// ---------- Screen-reader summary announcer ----------

const scheduleSrAnnouncement = (a: Analysis, hasLoan: boolean) => {
  clearTimeout(srAnnounceTimer);
  srAnnounceTimer = setTimeout(() => {
    const el = document.getElementById('sr-summary');
    if (!el) return;
    const c = a.inputs.country;
    if (!hasLoan) {
      el.textContent = 'Enter a loan amount to calculate your mortgage.';
      return;
    }
    const freqNoun = FREQUENCIES[a.inputs.frequency].noun;
    el.textContent = `Mortgage payment ${formatMoney(a.plan.regularPayment, c, true)} ${freqNoun}. Total interest ${formatMoney(
      a.plan.totalInterest,
      c
    )}. Mortgage-free ${formatMonthYear(a.plan.payoffDate, c)}.`;
  }, 400);
};

// ---------- rendering ----------

const render = (forceInputs = false) => {
  syncVisibility();
  syncLumpSumUI(forceInputs);
  const a = analyzeMortgage(state);
  lastAnalysis = a;
  const inp = a.inputs;
  const c = inp.country;
  const money = (x: number, cents = false) => formatMoney(x, c, cents);
  const { plan } = a;

  const hasLoan = a.loanAmount > 0 && plan.numPayments > 0;

  // Sync dynamic hairline sliders (freeze max during active drag to prevent runaway Safari/Chrome feedback loop)
  const computedExtraMax = Math.max(
    2000,
    Math.ceil(Math.max(a.monthlyEquivalent * 1.25, inp.extraMonthly * 1.5) / 500) * 500
  );
  const extraSliderMax = isDraggingExtraSlider ? frozenExtraSliderMax : computedExtraMax;
  syncSlider($<HTMLInputElement>('slider-extra'), inp.extraMonthly, 0, extraSliderMax, isDraggingExtraSlider);
  syncSlider($<HTMLInputElement>('slider-rate'), inp.annualRate, 1, 12);
  syncTermPills();

  // LTV / LVR Badge
  const ltvBadge = $('ltv-badge');
  if (ltvBadge) {
    if (inp.mode === 'purchase' && inp.homePrice > 0) {
      const ltv = ((inp.homePrice - inp.downPayment) / inp.homePrice) * 100;
      const ratioLabel = c === 'AU' || c === 'NZ' ? 'LVR' : 'LTV';
      let status = c === 'AU' || c === 'NZ' ? 'Standard' : 'Conventional';
      if (ltv > 80 + 1e-7) {
        if (c === 'CA' && inp.downPayment + 0.5 < canadianMinimumDown(inp.homePrice)) status = 'Below Min Down';
        else if (a.insurance.kind === 'cmhc') status = 'Insured (CMHC)';
        else if (a.insurance.kind === 'pmi') status = 'PMI Required';
        else if (c === 'NZ') status = 'Low Equity (LEM)';
        else status = c === 'AU' ? 'High LVR' : 'High LTV';
      }
      ltvBadge.textContent = `${ltv.toFixed(1)}% ${ratioLabel} · ${status}`;
    } else {
      ltvBadge.textContent = '';
    }
  }

  // Hero
  const enabled = Boolean(inp.paymentIncreaseEnabled);
  const toggleEl = $<HTMLInputElement>('toggle-payment-increase');
  if (toggleEl) {
    if (toggleEl.checked !== enabled) toggleEl.checked = enabled;
    toggleEl.disabled = !hasLoan;
    toggleEl.setAttribute('aria-checked', String(enabled));
  }

  const staticDisplay = $('hero-display-static');
  const inputWrap = $('hero-input-wrap');
  const increaseBar = $('hero-increase-bar');
  const outFreq = $('out-frequency');
  const outFreqEditable = $('out-frequency-editable');

  const freqNoun = FREQUENCIES[inp.frequency].noun;
  if (outFreq) outFreq.textContent = freqNoun;
  if (outFreqEditable) outFreqEditable.textContent = freqNoun;

  const showEditable = enabled && hasLoan;
  if (staticDisplay) staticDisplay.hidden = showEditable;
  if (inputWrap) inputWrap.hidden = !showEditable;
  if (increaseBar) increaseBar.hidden = !showEditable;

  if (hasLoan) {
    $('out-payment').textContent = money(plan.regularPayment, true);
    if (showEditable) {
      const customInput = $<HTMLInputElement>('in-payment-increase');
      const currentVal =
        inp.customPayment && inp.customPayment >= a.basePayment
          ? round2(clamp(inp.customPayment, a.basePayment, a.maxPayment))
          : a.basePayment;
      if (customInput) {
        setField(customInput, formatCurrencyInput(currentVal, 2), forceInputs);
      }
      $('hero-min-payment').textContent = money(a.basePayment, true);
      $('hero-max-payment').textContent = money(a.maxPayment, true);
      syncHeroChips(currentVal, a.basePayment, a.maxPayment);
    }
  } else {
    $('out-payment').textContent = money(0);
  }

  const sub: string[] = [];
  if (hasLoan && inp.frequency !== 'monthly') sub.push(`≈ ${money(a.monthlyEquivalent)} per month`);
  if (hasLoan && a.paymentIncrease > 0) {
    sub.push(`Base: ${money(a.basePayment, true)} · ${money(a.paymentIncrease, true)} extra to principal`);
  }
  if (hasLoan && inp.extraMonthly > 0) {
    sub.push(
      `plus ${money(inp.extraMonthly)}/month extra (${inp.extraMonthlyTiming === 'start' ? 'start' : 'end'} of month)`
    );
  }
  if (hasLoan && inp.annualLumpSum > 0) {
    sub.push(
      `plus ${money(inp.annualLumpSum)}/yr lump sum (${inp.lumpSumTiming === 'start' ? 'start' : 'end'} of year)`
    );
  }
  const activeLumps = collectOneTimeLumpSums(inp);
  if (hasLoan && activeLumps.length === 1) {
    const lumpSuffix = inp.additionalLumpSums.length > 0 ? 'lump sum' : 'one-time';
    sub.push(`plus ${money(activeLumps[0]!.amount)} ${lumpSuffix}`);
  } else if (hasLoan && activeLumps.length > 1) {
    const totalLump = round2(activeLumps.reduce((s, e) => s + e.amount, 0));
    sub.push(`plus ${money(totalLump)} in ${activeLumps.length} lump sums`);
  }
  if (hasLoan && REGIONS[c].supportsOffset && inp.offsetBalance > 0) {
    sub.push(`${money(inp.offsetBalance)} offset`);
  }
  if (!hasLoan) sub.push('Enter a loan amount to see your payment.');
  const heroSubEl = $('out-hero-sub');
  heroSubEl.textContent = sub.join(' · ');

  // Print statement parameters summary (visible in @media print)
  let printMetaEl = document.getElementById('out-print-meta');
  if (!printMetaEl && heroSubEl.parentElement) {
    printMetaEl = document.createElement('div');
    printMetaEl.id = 'out-print-meta';
    printMetaEl.className = 'hero-print-meta';
    heroSubEl.parentElement.appendChild(printMetaEl);
  }
  if (printMetaEl) {
    const metaParts: string[] = [];
    if (inp.mode === 'purchase') {
      const downPct = inp.homePrice > 0 ? ((inp.downPayment / inp.homePrice) * 100).toFixed(1) : '0';
      metaParts.push(`Home price: ${money(inp.homePrice)}`, `Down payment: ${money(inp.downPayment)} (${downPct}%)`);
    } else {
      metaParts.push(`Balance: ${money(inp.currentBalance)}`);
    }
    metaParts.push(
      `Rate: ${inp.annualRate}% (${REGIONS[c].compounding})`,
      `Amortization: ${inp.amortizationYears} yrs`,
      ...(inp.termYears > 0 ? [`Term: ${inp.termYears} yrs`] : []),
      `Frequency: ${FREQUENCIES[inp.frequency].label}`,
      `Start: ${inp.startDate}`
    );
    if (inp.extraMonthly > 0) {
      metaParts.push(
        `Extra monthly: ${money(inp.extraMonthly)}/mo (${inp.extraMonthlyTiming === 'start' ? 'beginning' : 'end'} of month)`
      );
    }
    if (inp.annualLumpSum > 0) {
      metaParts.push(
        `Annual lump sum: ${money(inp.annualLumpSum)}/yr (${inp.lumpSumTiming === 'start' ? 'beginning' : 'end'} of year)`
      );
    }
    if (activeLumps.length === 1) {
      const e = activeLumps[0]!;
      const lumpLabel = inp.additionalLumpSums.length > 0 ? 'Lump sum' : 'One-time lump sum';
      metaParts.push(`${lumpLabel}: ${money(e.amount)}${e.date ? ` (${e.date})` : ''}`);
    } else if (activeLumps.length > 1) {
      metaParts.push(
        `Lump sums: ${activeLumps.map((e) => `${money(e.amount)}${e.date ? ` (${e.date})` : ''}`).join(', ')}`
      );
    }
    if (REGIONS[c].supportsOffset && inp.offsetBalance > 0) {
      metaParts.push(`Offset balance: ${money(inp.offsetBalance)}`);
    }
    printMetaEl.textContent = metaParts.join(' · ');
  }

  // Stats
  $('out-loan').textContent = money(a.loanAmount);
  const loanSub = $('out-loan-sub');
  if (loanSub) {
    if (inp.mode === 'purchase') {
      const baseLtv = inp.homePrice > 0 ? (((inp.homePrice - inp.downPayment) / inp.homePrice) * 100).toFixed(0) : '0';
      const ratioTerm = c === 'AU' || c === 'NZ' ? 'LVR' : 'LTV';
      const downNoun = c === 'NZ' ? 'deposit' : 'down';
      const cmhcSuffix = a.insurance.kind === 'cmhc' ? ` + ${money(a.insurance.premium)} CMHC` : '';
      loanSub.textContent = `${baseLtv}% ${ratioTerm} · ${money(inp.downPayment)} ${downNoun}${cmhcSuffix}`;
    } else {
      loanSub.textContent = 'Existing balance';
    }
  }

  $('out-interest').textContent = money(plan.totalInterest);
  const intSub = $('out-interest-sub');
  if (intSub) {
    const intPct = a.loanAmount > 0 ? Math.round((plan.totalInterest / a.loanAmount) * 100) : 0;
    intSub.textContent = `${intPct}% of loan balance`;
  }

  $('out-payoff').textContent = formatMonthYear(plan.payoffDate, c);
  $('out-payoff-time').textContent = hasLoan ? `in ${formatDuration((plan.numPayments * 12) / plan.periodsPerYear)}` : '';

  // Pin & Compare inline deltas
  renderPinnedComparison(a, hasLoan);

  // Reverse Goal-Seeker
  renderGoalSeeker(a, hasLoan);

  // Beginner-Friendly Interactive Guide ("Ideas to Play With")
  renderStarterGuide(a, hasLoan);

  // Savings + Guaranteed Equivalent Return
  const savingsCard = $('savings-card');
  const showSavings = hasLoan && a.hasStrategy && (a.interestSaved >= 1 || a.monthsSaved > 0);
  savingsCard.hidden = !showSavings;
  if (showSavings) {
    $('out-savings-title').textContent =
      a.interestSaved >= 1
        ? `You'll save ${money(a.interestSaved)} in interest` +
          (a.monthsSaved > 0 ? ` and be mortgage-free ${formatDuration(a.monthsSaved)} sooner.` : '.')
        : `You'll be mortgage-free ${formatDuration(a.monthsSaved)} sooner.`;

    const returnEl = $('out-savings-return');
    if (returnEl) {
      if (a.effectiveAnnualRate > 0) {
        const preTax = equivalentPreTaxRange(a.effectiveAnnualRate);
        returnEl.hidden = false;
        returnEl.innerHTML = `Prepaying earns a guaranteed <strong>${a.effectiveAnnualRate.toFixed(
          2
        )}%</strong> tax-free return — equivalent to ~${preTax.low.toFixed(1)}%–${preTax.high.toFixed(
          1
        )}% pre-tax depending on your tax bracket.`;
      } else {
        returnEl.hidden = true;
      }
    }
  }

  // Notes (including actionable LTV cliff nudges)
  lastNoteActions = a.notes.map((n) => n.action);
  $('notes').innerHTML = a.notes
    .map(
      (n, idx) =>
        `<li class="note ${n.level}"><span class="note-text">${escapeHtml(n.text)}</span>${
          n.action
            ? `<button type="button" class="note-action-btn" data-note-action="${idx}">${escapeHtml(
                n.action.label
              )}</button>`
            : ''
        }</li>`
    )
    .join('');

  // Renewal Rate Stress-Test Card
  renderRenewalCard(a, hasLoan);

  // Calculate milestones before charts so Balance chart gets jewel markers!
  const milestones = buildMilestones(a);
  lastMilestones = milestones;

  // Multi-graph carousel
  if (!chartsManager) {
    chartsManager = new MortgageChartsManager({
      onApply: (action, chartId) => {
        const previousState = cloneState(state);
        const previousEntry = { ...entryStrategy };
        const previousEntryRatio = entryPaymentIncreaseRatio;
        const previousRatio = paymentIncreaseRatio;
        const fromStrategies = chartId === 'strategies';
        clearIdeaUndoStacks();
        update(action.patch, fromStrategies, undefined, true);
        syncForm(true);
        triggerKineticPulse();
        showToast(action.message, {
          actionLabel: 'Undo',
          onAction: () => {
            entryStrategy = previousEntry;
            entryPaymentIncreaseRatio = previousEntryRatio;
            update(previousState, true, previousRatio, true);
            syncForm(true);
            triggerKineticPulse();
            showToast('Reverted strategy change');
          }
        });
      },
      onMilestoneClick: (milestone) => {
        scrollToMilestone(milestone.year, milestone.monthIndex);
      }
    });
  }
  chartsManager.render(a, hasLoan, entryStrategy, pinnedAnalysis, milestones);

  // Elevated "Where Your Money Goes" Breakdown Card
  const totalExtra = a.years.reduce((sum, y) => sum + y.extra, 0);
  const regularPrincipal = Math.max(0, a.loanAmount - totalExtra);
  const totalCost = regularPrincipal + totalExtra + plan.totalInterest;
  const pPct = totalCost > 0 ? (regularPrincipal / totalCost) * 100 : 100;
  const ePct = totalCost > 0 ? (totalExtra / totalCost) * 100 : 0;
  const iPct = totalCost > 0 ? Math.max(0, 100 - pPct - ePct) : 0;

  $('bar-principal').style.width = `${pPct}%`;
  const barExtra = $('bar-extra');
  if (barExtra) barExtra.style.width = `${ePct}%`;
  $('bar-interest').style.width = `${iPct}%`;

  $('out-total-principal').textContent = money(totalExtra > 0 ? regularPrincipal : a.loanAmount);
  const legendExtra = $('legend-bar-extra');
  if (legendExtra) {
    legendExtra.hidden = totalExtra < 1;
    $('out-total-extra').textContent = money(totalExtra);
  }
  $('out-total-interest').textContent = money(plan.totalInterest);

  const ratioEl = $('out-repay-ratio');
  if (ratioEl) {
    if (hasLoan && a.loanAmount > 0) {
      const perDollar = (a.loanAmount + plan.totalInterest) / a.loanAmount;
      ratioEl.textContent = `${money(perDollar, true)} repaid per ${money(1)} borrowed`;
    } else {
      ratioEl.textContent = '';
    }
  }

  // Monthly housing cost + Proportional Monthly Cash Flow Stacked Bar
  const costRows: Array<[string, number]> = [
    ['Mortgage payment', a.monthlyEquivalent],
    ['Extra monthly payment', inp.extraMonthly],
    [REGIONS[c].propertyTaxLabel, inp.propertyTaxYearly / 12],
    ['Home insurance', inp.homeInsuranceYearly / 12],
    [REGIONS[c].feesLabel, inp.feesMonthly],
    ['PMI (until it cancels)', a.insurance.pmiMonthly]
  ];
  const hasCosts = hasLoan && costRows.slice(2).some(([, v]) => v > 0);
  $('monthly-cost').hidden = !hasCosts;
  if (hasCosts) {
    // Year-1 monthly averages for equity vs interest vs non-recoverable carrying costs
    const firstYear = a.years[0];
    const yr1Periods = Math.min(plan.rows.length, plan.periodsPerYear);
    const yr1Months = Math.max(1, (yr1Periods * 12) / plan.periodsPerYear);
    const monthlyInterest = firstYear ? firstYear.interest / yr1Months : 0;
    const monthlyEquity = Math.max(0, a.monthlyEquivalent + inp.extraMonthly - monthlyInterest);
    const monthlyCarrying =
      inp.propertyTaxYearly / 12 + inp.homeInsuranceYearly / 12 + inp.feesMonthly + a.insurance.pmiMonthly;
    const flowTotal = Math.max(1, monthlyEquity + monthlyInterest + monthlyCarrying);

    const eqPct = (monthlyEquity / flowTotal) * 100;
    const inPct = (monthlyInterest / flowTotal) * 100;
    const caPct = Math.max(0, 100 - eqPct - inPct);

    $('flow-seg-equity').style.width = `${eqPct}%`;
    $('flow-seg-interest').style.width = `${inPct}%`;
    $('flow-seg-carrying').style.width = `${caPct}%`;
    $('out-flow-equity').textContent = `${Math.round(eqPct)}%`;
    $('out-flow-interest').textContent = `${Math.round(inPct)}%`;
    $('out-flow-carrying').textContent = `${Math.round(caPct)}%`;
    $('out-monthly-equity-share').textContent = `Yr-1 split: ${Math.round(eqPct)}% builds equity`;

    $('monthly-cost-list').innerHTML =
      costRows
        .filter(([, v], i) => i === 0 || v > 0)
        .map(([k, v]) => `<div><dt>${escapeHtml(k)}</dt><dd>${money(v)}</dd></div>`)
        .join('') + `<div class="total"><dt>Total</dt><dd>${money(a.monthlyHousingCost)}</dd></div>`;
  }

  // Schedule table (Yearly vs Period/Monthly)
  const isMonthly = scheduleView === 'monthly';

  const periodBtn = $('schedule-btn-period');
  if (periodBtn) {
    const periodLabel =
      inp.frequency === 'monthly'
        ? 'Monthly'
        : inp.frequency === 'semi-monthly'
          ? 'Semi-mo'
          : inp.frequency.includes('weekly') && !inp.frequency.includes('bi')
            ? 'Weekly'
            : 'Bi-weekly';
    periodBtn.textContent = periodLabel;
  }

  if (lastRenderedTheadView !== scheduleView) {
    lastRenderedTheadView = scheduleView;
    const table = $('schedule-table');
    if (table) {
      table.setAttribute('data-view', scheduleView);
    }
    const theadRow = $('schedule-thead-row');
    if (theadRow) {
      theadRow.innerHTML = isMonthly
        ? `<th class="col-num">#</th>
           <th class="col-date">Date</th>
           <th class="col-payment"><span class="th-full">Payment</span><span class="th-short">Pmt</span></th>
           <th class="col-interest"><span class="th-full">Interest</span><span class="th-short">Int</span></th>
           <th class="col-principal"><span class="th-full">Principal</span><span class="th-short">Prin</span></th>
           <th class="col-extra">Extra</th>
           <th class="col-balance"><span class="th-full">Balance</span><span class="th-short">Bal</span></th>`
        : `<th class="col-year"><span class="th-full">Year</span><span class="th-short">Yr</span></th>
           <th class="col-interest"><span class="th-full">Interest</span><span class="th-short">Int</span></th>
           <th class="col-principal"><span class="th-full">Principal</span><span class="th-short">Prin</span></th>
           <th class="col-extra">Extra</th>
           <th class="col-balance"><span class="th-full">Balance</span><span class="th-short">Bal</span></th>`;
    }
    for (const btn of getScheduleSwitchBtns()) {
      const active = btn.dataset.scheduleView === scheduleView;
      btn.classList.toggle('active', active);
      btn.setAttribute('aria-checked', String(active));
    }
  }

  const scheduleTitle = $('schedule-title');
  if (scheduleTitle) {
    scheduleTitle.textContent = isMonthly
      ? inp.frequency === 'monthly'
        ? 'Monthly schedule'
        : 'Payment schedule'
      : 'Yearly schedule';
  }

  renderMilestonesShowcase(milestones);

  const scheduleHint = $('schedule-table-hint');
  if (scheduleHint) scheduleHint.hidden = !hasLoan;

  const scheduleDetails = $<HTMLDetailsElement>('schedule-details');
  if (!scheduleDetails || scheduleDetails.open) {
    renderScheduleRows(a, milestones);
    scheduleDirty = false;
  } else {
    scheduleDirty = true;
  }

  scheduleSrAnnouncement(a, hasLoan);
};

// ---------- CSV, Copy Summary & Native Share ----------

const legacyCopyText = (text: string): boolean => {
  try {
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.setAttribute('readonly', '');
    ta.style.position = 'fixed';
    ta.style.top = '-9999px';
    ta.style.left = '-9999px';
    ta.style.opacity = '0';
    document.body.appendChild(ta);
    ta.focus();
    ta.select();
    const ok = document.execCommand('copy');
    ta.remove();
    return ok;
  } catch {
    return false;
  }
};

const copyTextWithFallback = (text: string, onSuccess: () => void, onFailure: () => void) => {
  if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
    navigator.clipboard.writeText(text).then(onSuccess, () => {
      if (legacyCopyText(text)) onSuccess();
      else onFailure();
    });
  } else if (legacyCopyText(text)) {
    onSuccess();
  } else {
    onFailure();
  }
};

const downloadCsv = () => {
  const a = lastAnalysis;
  if (!a || !a.plan.rows.length) return;
  const csv = buildScheduleCsv(a);
  const filename = buildCsvFilename(a);
  // Prepend UTF-8 BOM so Excel on Windows and macOS parses Unicode currency/punctuation cleanly
  const blob = new Blob(['\uFEFF' + csv], { type: 'text/csv;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  link.style.display = 'none';
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
  showToast(`Downloaded ${filename}`);
};

const copyExecutiveSummary = () => {
  const a = lastAnalysis;
  if (!a || a.loanAmount <= 0) return;
  const renewalBrief =
    lastRenewalResult && !lastRenewalResult.paidOffBeforeRenewal
      ? {
          termYears: lastRenewalResult.termYears,
          balanceAtTerm: lastRenewalResult.planBalanceAtTerm,
          shockRate: lastRenewalResult.renewalRate,
          renewalMonthly: lastRenewalResult.renewalMonthly
        }
      : null;
  const text = buildExecutiveSummary(a, pinnedAnalysis, renewalBrief);
  copyTextWithFallback(
    text,
    () => showToast('Executive summary copied to clipboard'),
    () => showToast('Could not copy summary to clipboard')
  );
};

const sharePlan = () => {
  const url = new URL(window.location.href);
  url.hash = '';
  url.search = serializeUrlInputs(state).toString();
  const shareUrl = url.toString();

  const isCoarsePointer = typeof window !== 'undefined' && window.matchMedia?.('(pointer: coarse)')?.matches;
  if (isCoarsePointer && typeof navigator.share === 'function') {
    const a = lastAnalysis;
    const summaryLine =
      a && a.loanAmount > 0
        ? `${formatMoney(a.loanAmount, a.inputs.country)} @ ${a.inputs.annualRate}% — ${formatMoney(
            a.plan.regularPayment,
            a.inputs.country,
            true
          )} ${FREQUENCIES[a.inputs.frequency].noun}`
        : 'True Mortgage Math plan';
    navigator
      .share({
        title: 'True Mortgage Math Plan',
        text: summaryLine,
        url: shareUrl
      })
      .catch((err: unknown) => {
        if (err && typeof err === 'object' && 'name' in err && (err as { name: string }).name === 'AbortError') {
          return;
        }
        copyUrlFallback(shareUrl);
      });
    return;
  }

  copyUrlFallback(shareUrl);
};

const copyUrlFallback = (shareUrl: string) => {
  copyTextWithFallback(
    shareUrl,
    () => showToast('Mortgage plan link copied to clipboard'),
    () => {
      try {
        window.history.replaceState(null, '', shareUrl);
        showToast('Plan link updated in address bar');
      } catch {
        showToast('Could not copy link to clipboard');
      }
    }
  );
};

// ---------- events ----------

/** Ensures mobile screens remain dead-center with zero horizontal drift after keyboard dismissal. */
const resetMobileViewportOffset = () => {
  if (typeof window === 'undefined') return;
  const recenter = () => {
    if (window.scrollX !== 0) {
      window.scrollTo(0, window.scrollY);
    }
  };
  recenter();
  requestAnimationFrame(recenter);
  setTimeout(recenter, 120);
};

const applySanitizedOnBlur = () => {
  const sanitized = sanitizeInputs(state);
  if (sanitized.paymentIncreaseEnabled) {
    const prelim = computeBasePayment(sanitized);
    if (prelim.basePayment > 0) {
      sanitized.customPayment = round2(
        clamp(prelim.basePayment * paymentIncreaseRatio, prelim.basePayment, prelim.maxPayment)
      );
    }
  }
  if (entryStrategy.paymentIncreaseEnabled) {
    const entryPrelim = computeBasePayment({ ...sanitized, ...entryStrategy });
    if (entryPrelim.basePayment > 0) {
      entryStrategy.customPayment = round2(
        clamp(entryPrelim.basePayment * entryPaymentIncreaseRatio, entryPrelim.basePayment, entryPrelim.maxPayment)
      );
    }
  }
  const changed = (Object.keys(sanitized) as Array<keyof MortgageInputs>).some((k) =>
    k === 'additionalLumpSums'
      ? !sameLumpSumEntries(sanitized.additionalLumpSums, state.additionalLumpSums)
      : sanitized[k] !== state[k]
  );
  state = sanitized;
  syncForm(true);
  if (changed) {
    save();
    render();
  }
  resetMobileViewportOffset();
};

const bind = () => {
  // Input fields (with live comma formatting & caret preservation for currency fields)
  for (const el of getFormKeyControls()) {
    const key = el.dataset.key as keyof MortgageInputs;
    const isCurrency = isCurrencyInput(el);
    const handler = () => {
      if (TEXT_KEYS.has(key)) {
        if (key === 'startDate' && !el.value) return; // ignore half-typed dates
        if (key === 'country') {
          const nextCountry = el.value as Country;
          const patch: Partial<MortgageInputs> = { country: nextCountry };
          if (hasOwn(REGIONS, nextCountry)) {
            patch.termYears = REGIONS[nextCountry].defaultTermYears;
            if (state.amortizationYears === REGIONS[state.country].defaultAmortizationYears) {
              patch.amortizationYears = REGIONS[nextCountry].defaultAmortizationYears;
            }
          }
          update(patch);
          syncForm(true);
          triggerKineticPulse();
          return;
        }
        update({ [key]: el.value } as Partial<MortgageInputs>);
      } else if (isCurrency && el instanceof HTMLInputElement) {
        const caret = el.selectionStart ?? el.value.length;
        const formatted = formatLiveCurrencyInput(el.value, caret, 2);
        if (el.value !== formatted.value) {
          el.value = formatted.value;
          try {
            el.setSelectionRange(formatted.caret, formatted.caret);
          } catch {
            /* ignore unsupported selectionRange */
          }
        }
        const n = parseCurrencyInput(formatted.value);
        update({ [key]: Number.isFinite(n) ? n : 0 } as Partial<MortgageInputs>);
      } else {
        const n = parseFloat(el.value);
        update({ [key]: Number.isFinite(n) ? n : 0 } as Partial<MortgageInputs>);
      }
      if (key === 'homePrice' || key === 'downPayment') syncDownPct();
      if (key === 'amortizationYears') syncAmortPills();
    };
    el.addEventListener(el.tagName === 'SELECT' || el.getAttribute('type') === 'date' ? 'change' : 'input', handler);
    el.addEventListener('keydown', (e) => {
      if ((e as KeyboardEvent).key === 'Enter' && el.tagName === 'INPUT') {
        e.preventDefault();
        el.blur();
      }
    });
    el.addEventListener('blur', applySanitizedOnBlur);
  }

  // Down payment percentage input
  const downPctInput = $<HTMLInputElement>('in-down-pct');
  downPctInput.addEventListener('input', (e) => {
    const rawPct = parseFloat((e.target as HTMLInputElement).value);
    const pct = Number.isFinite(rawPct) ? clamp(rawPct, 0, 100) : 0;
    const down = Math.round((state.homePrice * pct) / 100);
    update({ downPayment: down });
    setField($<HTMLInputElement>('in-down'), formatCurrencyInput(down));
    syncDownPct();
  });
  downPctInput.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      downPctInput.blur();
    }
  });
  downPctInput.addEventListener('blur', applySanitizedOnBlur);

  // Tactile Hairline Sliders (60fps live curve scrubbing)
  const sliderDownPct = $<HTMLInputElement>('slider-down-pct');
  sliderDownPct?.addEventListener('input', () => {
    const pct = clamp(parseFloat(sliderDownPct.value) || 0, 0, 100);
    const down = Math.round((state.homePrice * pct) / 100);
    syncSlider(sliderDownPct, pct, Number(sliderDownPct.min), Number(sliderDownPct.max));
    update({ downPayment: down });
    setField($<HTMLInputElement>('in-down'), formatCurrencyInput(down), true);
    setField($<HTMLInputElement>('in-down-pct'), fmtNum(pct), true);
    syncDownPct();
  });

  const sliderRate = $<HTMLInputElement>('slider-rate');
  sliderRate?.addEventListener('input', () => {
    const rate = clamp(parseFloat(sliderRate.value) || 0, 0, 30);
    syncSlider(sliderRate, rate, Number(sliderRate.min), Number(sliderRate.max));
    update({ annualRate: rate });
    setField($<HTMLInputElement>('in-rate'), fmtNum(rate), true);
  });

  const sliderExtra = $<HTMLInputElement>('slider-extra');
  if (sliderExtra) {
    const startExtraDrag = () => {
      isDraggingExtraSlider = true;
      frozenExtraSliderMax = Math.max(2000, Number(sliderExtra.max) || 2000);
    };
    const endExtraDrag = () => {
      if (!isDraggingExtraSlider) return;
      isDraggingExtraSlider = false;
      if (lastAnalysis) {
        const nextMax = Math.max(
          2000,
          Math.ceil(Math.max(lastAnalysis.monthlyEquivalent * 1.25, state.extraMonthly * 1.5) / 500) * 500
        );
        syncSlider(sliderExtra, state.extraMonthly, 0, nextMax);
      }
    };
    sliderExtra.addEventListener('pointerdown', startExtraDrag);
    sliderExtra.addEventListener('mousedown', startExtraDrag);
    sliderExtra.addEventListener('touchstart', startExtraDrag, { passive: true });
    sliderExtra.addEventListener('pointerup', endExtraDrag);
    sliderExtra.addEventListener('mouseup', endExtraDrag);
    sliderExtra.addEventListener('touchend', endExtraDrag);
    sliderExtra.addEventListener('touchcancel', endExtraDrag);
    sliderExtra.addEventListener('change', endExtraDrag);
    sliderExtra.addEventListener('blur', endExtraDrag);
    window.addEventListener('pointerup', endExtraDrag);
    sliderExtra.addEventListener('input', () => {
      const extra = Math.max(0, Math.round(parseFloat(sliderExtra.value) || 0));
      syncSlider(sliderExtra, extra, Number(sliderExtra.min), Number(sliderExtra.max), isDraggingExtraSlider);
      update({ extraMonthly: extra });
      setField($<HTMLInputElement>('in-extra'), extra > 0 ? formatCurrencyInput(extra) : '', true);
    });
  }

  // Down payment preset micro-pills
  getDownPctPills().forEach((pill) => {
    pill.addEventListener('click', () => {
      const pct = parseFloat(pill.dataset.downPct || '0');
      if (Number.isFinite(pct) && state.homePrice > 0) {
        const down = Math.round((state.homePrice * pct) / 100);
        update({ downPayment: down });
        setField($<HTMLInputElement>('in-down'), formatCurrencyInput(down), true);
        syncDownPct(true);
        triggerKineticPulse();
      }
    });
  });

  // Amortization preset micro-pills
  getAmortPills().forEach((pill) => {
    pill.addEventListener('click', () => {
      const years = parseInt(pill.dataset.amort || '0', 10);
      if (years >= 1 && years <= 40) {
        update({ amortizationYears: years });
        setField($<HTMLInputElement>('in-amort'), String(years), true);
        syncAmortPills();
        triggerKineticPulse();
      }
    });
  });

  // Term length micro-pills (2y / 3y / 5y / Full)
  getTermPills().forEach((pill) => {
    pill.addEventListener('click', () => {
      const term = parseInt(pill.dataset.term || '0', 10);
      if (term >= 0 && term <= 40) {
        update({ termYears: term });
        syncTermPills();
        triggerKineticPulse();
      }
    });
  });

  // Rate micro-steppers
  $('btn-rate-minus')?.addEventListener('click', () => {
    const nextRate = clamp(Math.round((clamp(state.annualRate, 0, 30) - 0.25) * 1e4) / 1e4, 0, 30);
    update({ annualRate: nextRate });
    setField($<HTMLInputElement>('in-rate'), fmtNum(nextRate), true);
    triggerKineticPulse();
  });

  $('btn-rate-plus')?.addEventListener('click', () => {
    const nextRate = clamp(Math.round((clamp(state.annualRate, 0, 30) + 0.25) * 1e4) / 1e4, 0, 30);
    update({ annualRate: nextRate });
    setField($<HTMLInputElement>('in-rate'), fmtNum(nextRate), true);
    triggerKineticPulse();
  });

  // Mode switcher (click + WAI-ARIA radiogroup keyboard navigation)
  const modeButtons = getSegButtons();
  modeButtons.forEach((b, idx) => {
    b.addEventListener('click', () => {
      update({ mode: b.dataset.mode as MortgageInputs['mode'] });
      triggerKineticPulse();
    });
    b.addEventListener('keydown', (e) => {
      if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') {
        e.preventDefault();
        const nextBtn = modeButtons[(idx + 1) % modeButtons.length];
        if (nextBtn) {
          nextBtn.focus();
          update({ mode: nextBtn.dataset.mode as MortgageInputs['mode'] });
          triggerKineticPulse();
        }
      }
    });
  });

  // Extra monthly timing switcher (click + WAI-ARIA radiogroup keyboard navigation)
  const extraTimingBtns = getExtraTimingButtons();
  extraTimingBtns.forEach((b, idx) => {
    const selectTiming = (timing: ExtraMonthlyTiming | undefined) => {
      if (timing && timing !== state.extraMonthlyTiming) {
        update({ extraMonthlyTiming: timing });
      }
    };
    b.addEventListener('click', () => selectTiming(b.dataset.extraTiming as ExtraMonthlyTiming | undefined));
    b.addEventListener('keydown', (e) => {
      if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') {
        e.preventDefault();
        const nextBtn = extraTimingBtns[(idx + 1) % extraTimingBtns.length];
        if (nextBtn) {
          nextBtn.focus();
          selectTiming(nextBtn.dataset.extraTiming as ExtraMonthlyTiming | undefined);
        }
      }
    });
  });

  // Lump sum timing switcher (click + WAI-ARIA radiogroup keyboard navigation)
  const lumpButtons = getLumpTimingButtons();
  lumpButtons.forEach((b, idx) => {
    const selectTiming = (timing: LumpSumTiming | undefined) => {
      if (timing && timing !== state.lumpSumTiming) {
        update({ lumpSumTiming: timing });
      }
    };
    b.addEventListener('click', () => selectTiming(b.dataset.lumpTiming as LumpSumTiming | undefined));
    b.addEventListener('keydown', (e) => {
      if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') {
        e.preventDefault();
        const nextBtn = lumpButtons[(idx + 1) % lumpButtons.length];
        if (nextBtn) {
          nextBtn.focus();
          selectTiming(nextBtn.dataset.lumpTiming as LumpSumTiming | undefined);
        }
      }
    });
  });

  // Additional scheduled lump sums (+ / − controls & dynamic row delegation)
  const lumpContainer = $('lump-sums-container');
  const lumpAdditionalList = $('lump-additional-list');
  if (lumpContainer) {
    lumpContainer.addEventListener('click', (e) => {
      const target = e.target as HTMLElement;
      const addBtn = target.closest<HTMLButtonElement>('[data-lump-add]');
      if (addBtn) {
        const curExtras = state.additionalLumpSums ?? [];
        if (curExtras.length >= MAX_ADDITIONAL_LUMP_SUMS) return;
        const nextExtras = [...curExtras.map((entry) => ({ ...entry })), { amount: 0, date: '' }];
        update({ additionalLumpSums: nextExtras });
        const newAmtInput = $<HTMLInputElement>(`in-onetime-lump-${nextExtras.length + 1}`);
        newAmtInput?.focus();
        return;
      }

      const removeBtn = target.closest<HTMLButtonElement>('[data-lump-remove]');
      if (!removeBtn) return;
      const idx = parseInt(removeBtn.dataset.lumpRemove || '-1', 10);
      const curExtras = state.additionalLumpSums ?? [];
      if (idx < 0 || curExtras.length === 0) return;

      const previousState = cloneState(state);
      const previousEntry = { ...entryStrategy };
      const previousEntryRatio = entryPaymentIncreaseRatio;
      const previousRatio = paymentIncreaseRatio;
      let removedAmount = 0;

      if (idx === 0) {
        removedAmount = state.oneTimeLumpSum;
        const [promoted, ...rest] = curExtras.map((entry) => ({ ...entry }));
        update(
          {
            oneTimeLumpSum: promoted!.amount,
            oneTimeLumpSumDate: promoted!.date,
            additionalLumpSums: rest
          },
          false,
          undefined,
          true
        );
        syncForm(true);
        if (rest.length === 0) {
          $<HTMLButtonElement>('btn-lump-add')?.focus();
        } else {
          $<HTMLButtonElement>('btn-lump-remove-0')?.focus();
        }
      } else {
        const extraIdx = idx - 1;
        if (extraIdx < 0 || extraIdx >= curExtras.length) return;
        removedAmount = curExtras[extraIdx]!.amount;
        const nextExtras = curExtras.filter((_, i) => i !== extraIdx).map((entry) => ({ ...entry }));
        update({ additionalLumpSums: nextExtras }, false, undefined, true);
        syncForm(true);
        if (nextExtras.length === 0) {
          $<HTMLButtonElement>('btn-lump-add')?.focus();
        } else {
          const fallbackIdx = Math.min(idx, nextExtras.length);
          const nextRemove = lumpContainer.querySelector<HTMLButtonElement>(`[data-lump-remove="${fallbackIdx}"]`);
          (nextRemove ?? $<HTMLButtonElement>('btn-lump-add'))?.focus();
        }
      }

      if (removedAmount > 0) {
        triggerKineticPulse();
        showToast(`Removed ${formatMoney(removedAmount, state.country)} lump sum`, {
          actionLabel: 'Undo',
          onAction: () => {
            entryStrategy = previousEntry;
            entryPaymentIncreaseRatio = previousEntryRatio;
            update(previousState, true, previousRatio, true);
            syncForm(true);
            triggerKineticPulse();
            showToast('Restored lump sum');
          }
        });
      }
    });
  }

  if (lumpAdditionalList) {
    lumpAdditionalList.addEventListener('input', (e) => {
      const el = e.target;
      if (!(el instanceof HTMLInputElement) || el.dataset.lumpExtraAmount === undefined) return;
      const extraIdx = parseInt(el.dataset.lumpExtraAmount, 10);
      const curExtras = state.additionalLumpSums ?? [];
      if (!Number.isFinite(extraIdx) || extraIdx < 0 || extraIdx >= curExtras.length) return;

      const caret = el.selectionStart ?? el.value.length;
      const formatted = formatLiveCurrencyInput(el.value, caret, 2);
      if (el.value !== formatted.value) {
        el.value = formatted.value;
        try {
          el.setSelectionRange(formatted.caret, formatted.caret);
        } catch {
          /* ignore unsupported selectionRange */
        }
      }
      const n = parseCurrencyInput(formatted.value);
      const nextExtras = curExtras.map((entry, i) =>
        i === extraIdx ? { ...entry, amount: Number.isFinite(n) ? n : 0 } : { ...entry }
      );
      update({ additionalLumpSums: nextExtras });
    });

    lumpAdditionalList.addEventListener('change', (e) => {
      const el = e.target;
      if (!(el instanceof HTMLInputElement) || el.dataset.lumpExtraDate === undefined) return;
      const extraIdx = parseInt(el.dataset.lumpExtraDate, 10);
      const curExtras = state.additionalLumpSums ?? [];
      if (!Number.isFinite(extraIdx) || extraIdx < 0 || extraIdx >= curExtras.length) return;

      const nextExtras = curExtras.map((entry, i) =>
        i === extraIdx ? { ...entry, date: el.value } : { ...entry }
      );
      update({ additionalLumpSums: nextExtras });
    });

    lumpAdditionalList.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' && e.target instanceof HTMLInputElement) {
        e.preventDefault();
        e.target.blur();
      }
    });

    lumpAdditionalList.addEventListener('focusout', (e) => {
      if (e.target instanceof HTMLInputElement) {
        applySanitizedOnBlur();
      }
    });
  }

  // Pin & Compare actions
  $('btn-pin')?.addEventListener('click', () => {
    if (pinnedState) {
      pinnedState = null;
      pinnedAnalysis = null;
      savePinnedState();
      render();
      showToast('Pinned comparison cleared');
    } else {
      const candidate = sanitizeInputs(state);
      const candidateAnalysis = analyzeMortgage(candidate);
      if (candidateAnalysis.loanAmount <= 0 || candidateAnalysis.plan.numPayments <= 0) {
        showToast('Enter a loan amount to pin a plan');
        return;
      }
      pinnedState = candidate;
      pinnedAnalysis = candidateAnalysis;
      savePinnedState();
      render();
      showToast('Plan A pinned — adjust any input to compare');
    }
  });

  $('btn-pin-clear')?.addEventListener('click', () => {
    pinnedState = null;
    pinnedAnalysis = null;
    savePinnedState();
    render();
    showToast('Pinned comparison cleared');
  });

  $('btn-pin-swap')?.addEventListener('click', () => {
    if (!pinnedState) return;
    const prevCurrent = sanitizeInputs(state);
    const nextCurrent = cloneState(pinnedState);
    pinnedState = prevCurrent;
    pinnedAnalysis = analyzeMortgage(pinnedState);
    savePinnedState();
    paymentIncreaseRatio = computeRatioFromState(nextCurrent);
    entryStrategy = extractStrategyInputs(nextCurrent);
    entryPaymentIncreaseRatio = paymentIncreaseRatio;
    clearIdeaUndoStacks();
    update(nextCurrent, true, paymentIncreaseRatio, true);
    syncForm(true);
    syncCostsSectionOpen();
    triggerKineticPulse();
    showToast('Swapped Plan A and current Plan B');
  });

  $('btn-pin-restore')?.addEventListener('click', () => {
    if (!pinnedState) return;
    const prevState = cloneState(state);
    const prevEntry = { ...entryStrategy };
    const prevEntryRatio = entryPaymentIncreaseRatio;
    const prevRatio = paymentIncreaseRatio;
    const nextCurrent = cloneState(pinnedState);
    paymentIncreaseRatio = computeRatioFromState(nextCurrent);
    entryStrategy = extractStrategyInputs(nextCurrent);
    entryPaymentIncreaseRatio = paymentIncreaseRatio;
    clearIdeaUndoStacks();
    update(nextCurrent, true, paymentIncreaseRatio, true);
    syncForm(true);
    syncCostsSectionOpen();
    triggerKineticPulse();
    showToast('Restored pinned Plan A', {
      actionLabel: 'Undo',
      onAction: () => {
        entryStrategy = prevEntry;
        entryPaymentIncreaseRatio = prevEntryRatio;
        update(prevState, true, prevRatio, true);
        syncForm(true);
        syncCostsSectionOpen();
        triggerKineticPulse();
      }
    });
  });

  // Renewal Rate Stress-Test controls
  getRenewalShockPills().forEach((pill) => {
    pill.addEventListener('click', () => {
      const shock = parseFloat(pill.dataset.shock || '0');
      if (Number.isFinite(shock)) {
        renewalShockOffset = shock;
        customRenewalRate = null;
        if (lastAnalysis) {
          setField($<HTMLInputElement>('in-renewal-rate'), fmtNum(activeRenewalRate(lastAnalysis)), true);
          renderRenewalCard(lastAnalysis, lastAnalysis.loanAmount > 0 && lastAnalysis.plan.numPayments > 0);
        }
      }
    });
  });

  const renewalRateInput = $<HTMLInputElement>('in-renewal-rate');
  renewalRateInput?.addEventListener('input', () => {
    const val = parseFloat(renewalRateInput.value);
    if (Number.isFinite(val)) {
      renewalShockOffset = null;
      customRenewalRate = clamp(val, 0, 30);
      if (lastAnalysis) {
        renderRenewalCard(lastAnalysis, lastAnalysis.loanAmount > 0 && lastAnalysis.plan.numPayments > 0);
      }
    }
  });
  renewalRateInput?.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      renewalRateInput.blur();
    }
  });
  renewalRateInput?.addEventListener('blur', () => {
    if (lastAnalysis) {
      const val = parseFloat(renewalRateInput.value);
      if (Number.isFinite(val)) {
        customRenewalRate = clamp(val, 0, 30);
      }
      setField(renewalRateInput, fmtNum(activeRenewalRate(lastAnalysis)), true);
      renderRenewalCard(lastAnalysis, lastAnalysis.loanAmount > 0 && lastAnalysis.plan.numPayments > 0);
    }
    resetMobileViewportOffset();
  });

  // Reverse Goal-Seeker controls
  const toggleGoalSeeker = (forceOpen?: boolean, scrollToCard = false) => {
    const nextOpen = forceOpen !== undefined ? forceOpen : !goalSeekerOpen;
    if (nextOpen && !goalSeekerOpen && lastAnalysis) {
      // Pick a sensible default target shorter than current payoff
      const curMonths = Math.round(scheduleMonths(lastAnalysis.plan));
      const suggested = curMonths > 180 ? 180 : Math.max(12, Math.round(curMonths * 0.75));
      goalTargetMonths = suggested;
    }
    goalSeekerOpen = nextOpen;
    if (lastAnalysis) {
      renderGoalSeeker(lastAnalysis, lastAnalysis.loanAmount > 0 && lastAnalysis.plan.numPayments > 0);
    }
    if (nextOpen && scrollToCard) {
      const card = $('goal-seeker-card');
      card?.scrollIntoView({ behavior: prefersReducedMotion() ? 'auto' : 'smooth', block: 'nearest' });
      $<HTMLInputElement>('in-goal-years')?.focus();
    }
  };

  const statPayoffCard = $('stat-payoff-card');
  statPayoffCard?.addEventListener('click', () => toggleGoalSeeker());
  statPayoffCard?.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      toggleGoalSeeker();
    }
  });
  $('btn-open-goal-form')?.addEventListener('click', () => toggleGoalSeeker(true, true));
  $('btn-goal-close')?.addEventListener('click', () => toggleGoalSeeker(false));

  // Beginner-Friendly Interactive Guide ("Ideas to Play With")
  const starterGuideEl = $<HTMLDetailsElement>('starter-guide');
  starterGuideEl?.addEventListener('toggle', () => {
    if (starterGuideEl.open && lastAnalysis) {
      renderStarterGuide(lastAnalysis, lastAnalysis.loanAmount > 0 && lastAnalysis.plan.numPayments > 0);
    }
  });

  const undoStarterIdea = (idea: StarterIdeaId, restoreFocus = false) => {
    if (!lastAnalysis) return;
    const c = lastAnalysis.inputs.country;
    const money = (x: number) => formatMoney(x, c);
    let patch: Partial<MortgageInputs> | null = null;
    let toastMsg = 'Reverted experiment';

    if (idea === 'extra') {
      const entry = ideaUndo.extra.pop();
      if (!entry) return;
      const nextExtra = round2(Math.max(0, state.extraMonthly - entry.delta));
      patch = { extraMonthly: nextExtra };
      toastMsg =
        nextExtra > 0
          ? `Removed +${money(entry.delta)}/mo extra (${money(nextExtra)}/mo left)`
          : 'Reverted extra monthly experiment';
    } else if (idea === 'biweekly') {
      const entry = ideaUndo.biweekly.pop();
      const prevFreq: Frequency = entry?.prevFrequency ?? 'monthly';
      if (!entry && state.frequency !== 'accelerated-bi-weekly') return;
      patch = { frequency: prevFreq };
      toastMsg = `Restored ${FREQUENCIES[prevFreq].label.toLowerCase()} payments`;
    } else if (idea === 'lump') {
      const entry = ideaUndo.lump.pop();
      if (!entry) return;
      if (entry.kind === 'additional') {
        const curExtras = state.additionalLumpSums ?? [];
        let matchIdx = -1;
        for (let i = curExtras.length - 1; i >= 0; i--) {
          if (Math.abs(curExtras[i]!.amount - entry.amount) < 0.01 && curExtras[i]!.date === entry.date) {
            matchIdx = i;
            break;
          }
        }
        const nextExtras =
          matchIdx >= 0
            ? curExtras.filter((_, i) => i !== matchIdx).map((item) => ({ ...item }))
            : curExtras.slice(0, -1).map((item) => ({ ...item }));
        patch = { additionalLumpSums: nextExtras };
        toastMsg = `Removed ${money(entry.amount)} lump sum`;
      } else {
        patch = { oneTimeLumpSum: entry.prevAmount, oneTimeLumpSumDate: entry.prevDate };
        toastMsg = 'Reverted lump sum experiment';
      }
    } else if (idea === 'rate') {
      const entry = ideaUndo.rate.pop();
      if (!entry) return;
      const nextRate = round2(clamp(state.annualRate + entry.cut, 0, 30));
      patch = { annualRate: nextRate };
      toastMsg = `Restored rate to ${nextRate.toFixed(2)}%`;
    }

    if (!patch) return;
    saveIdeaUndoStacks();
    update(patch, false, undefined, true);
    syncForm(true);
    triggerKineticPulse();
    if (restoreFocus && ideaUndo[idea].length === 0) {
      const applyBtn = $<HTMLButtonElement>(`btn-idea-${idea}`);
      if (applyBtn && !applyBtn.disabled) applyBtn.focus();
    }
    showToast(toastMsg);
  };

  const applyStarterIdea = (idea: StarterIdeaId) => {
    if (!lastAnalysis) return;
    const applyBtn = $<HTMLButtonElement>(`btn-idea-${idea}`);
    if (applyBtn?.disabled) return;
    const c = lastAnalysis.inputs.country;
    const money = (x: number) => formatMoney(x, c);

    let patch: Partial<MortgageInputs> | null = null;
    let toastMsg = '';

    if (idea === 'extra') {
      const nextExtra = round2(state.extraMonthly + IDEA_EXTRA_STEP);
      ideaUndo.extra.push({ delta: IDEA_EXTRA_STEP, resultExtra: nextExtra });
      patch = { extraMonthly: nextExtra };
      toastMsg = `Added +${money(IDEA_EXTRA_STEP)}/mo extra (${money(nextExtra)}/mo total)`;
    } else if (idea === 'biweekly') {
      if (state.frequency === 'accelerated-bi-weekly') return;
      ideaUndo.biweekly.push({ prevFrequency: state.frequency });
      patch = { frequency: 'accelerated-bi-weekly' };
      toastMsg = 'Switched to accelerated bi-weekly payments';
    } else if (idea === 'lump') {
      if (state.oneTimeLumpSum <= 0) {
        ideaUndo.lump.push({
          kind: 'primary',
          prevAmount: state.oneTimeLumpSum,
          prevDate: state.oneTimeLumpSumDate,
          appliedAmount: IDEA_LUMP_AMOUNT,
          appliedDate: state.startDate
        });
        patch = { oneTimeLumpSum: IDEA_LUMP_AMOUNT, oneTimeLumpSumDate: state.startDate };
      } else if (state.additionalLumpSums.length < MAX_ADDITIONAL_LUMP_SUMS) {
        const nextExtras = [
          ...state.additionalLumpSums.map((entry) => ({ ...entry })),
          { amount: IDEA_LUMP_AMOUNT, date: state.startDate }
        ];
        ideaUndo.lump.push({
          kind: 'additional',
          amount: IDEA_LUMP_AMOUNT,
          date: state.startDate,
          expectedAdditionalLen: nextExtras.length
        });
        patch = { additionalLumpSums: nextExtras };
      } else {
        return;
      }
      toastMsg = `Applied ${money(IDEA_LUMP_AMOUNT)} lump sum`;
    } else if (idea === 'rate') {
      if (state.annualRate <= 0.05) return;
      const cut = Math.min(IDEA_RATE_CUT, round2(state.annualRate));
      const nextRate = round2(Math.max(0, state.annualRate - cut));
      ideaUndo.rate.push({ cut, resultRate: nextRate });
      patch = { annualRate: nextRate };
      toastMsg = `Lowered rate to ${nextRate.toFixed(2)}% (−${cut.toFixed(2)}%)`;
    }

    if (!patch) return;
    saveIdeaUndoStacks();
    update(patch, false, undefined, true);
    syncForm(true);
    triggerKineticPulse();
    showToast(toastMsg, {
      actionLabel: 'Undo',
      onAction: () => undoStarterIdea(idea)
    });
  };

  $('starter-grid')?.addEventListener('click', (e) => {
    const target = e.target as HTMLElement;
    const undoBtn = target.closest<HTMLButtonElement>('[data-idea-undo]');
    if (undoBtn) {
      const undoIdea = undoBtn.dataset.ideaUndo as StarterIdeaId | undefined;
      if (undoIdea) undoStarterIdea(undoIdea, e.detail === 0);
      return;
    }

    const applyBtn = target.closest<HTMLButtonElement>('[data-idea-apply]');
    if (applyBtn) {
      const applyIdea = applyBtn.dataset.ideaApply as StarterIdeaId | undefined;
      if (applyIdea && !applyBtn.disabled) applyStarterIdea(applyIdea);
      return;
    }

    const sel = window.getSelection();
    if (sel && sel.toString().trim().length > 0) return;

    const card = target.closest<HTMLElement>('.starter-card[data-idea]');
    const cardIdea = card?.dataset.idea as StarterIdeaId | undefined;
    if (cardIdea) applyStarterIdea(cardIdea);
  });
  $('btn-idea-goal')?.addEventListener('click', () => toggleGoalSeeker(true, true));
  $('btn-idea-pin')?.addEventListener('click', () => $('btn-pin')?.click());

  getGoalPresetPills().forEach((pill) => {
    pill.addEventListener('click', () => {
      const yrs = parseInt(pill.dataset.goalYears || '15', 10);
      if (yrs >= 1 && yrs <= 40) {
        goalTargetMonths = yrs * 12;
        if (lastAnalysis) {
          renderGoalSeeker(lastAnalysis, true);
        }
      }
    });
  });

  const goalYearsInput = $<HTMLInputElement>('in-goal-years');
  goalYearsInput?.addEventListener('input', () => {
    const yrs = parseFloat(goalYearsInput.value);
    if (Number.isFinite(yrs) && yrs >= 0.5 && yrs <= 40) {
      goalTargetMonths = Math.max(1, Math.round(yrs * 12));
      if (lastAnalysis) renderGoalSeeker(lastAnalysis, true);
    }
  });
  goalYearsInput?.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      goalYearsInput.blur();
    }
  });
  goalYearsInput?.addEventListener('blur', () => {
    if (lastAnalysis) {
      const yrs = parseFloat(goalYearsInput.value);
      if (Number.isFinite(yrs)) {
        goalTargetMonths = clamp(Math.round(clamp(yrs, 0.5, 40) * 12), 1, 480);
      }
      renderGoalSeeker(lastAnalysis, lastAnalysis.loanAmount > 0 && lastAnalysis.plan.numPayments > 0);
      setField(goalYearsInput, String(Math.round((goalTargetMonths / 12) * 10) / 10), true);
    }
    resetMobileViewportOffset();
  });

  const syncGoalFromDate = () => {
    if (!lastAnalysis) return;
    const start = parseDate(lastAnalysis.inputs.startDate);
    const m = parseInt($<HTMLSelectElement>('in-goal-month').value || '0', 10);
    const y = parseInt($<HTMLInputElement>('in-goal-year').value || String(start.getFullYear()), 10);
    if (Number.isFinite(m) && Number.isFinite(y) && y >= 1990 && y <= 2150) {
      const months = (y - start.getFullYear()) * 12 + (m - start.getMonth()) + 1;
      goalTargetMonths = clamp(months, 1, 480);
      renderGoalSeeker(lastAnalysis, true);
    }
  };
  $('in-goal-month')?.addEventListener('change', syncGoalFromDate);
  const goalYearInput = $<HTMLInputElement>('in-goal-year');
  goalYearInput?.addEventListener('input', syncGoalFromDate);
  goalYearInput?.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      goalYearInput.blur();
    }
  });
  goalYearInput?.addEventListener('blur', () => {
    if (lastAnalysis) {
      const start = parseDate(lastAnalysis.inputs.startDate);
      const targetDate = addMonthsClamped(start, Math.max(0, goalTargetMonths - 1));
      setField(goalYearInput, String(targetDate.getFullYear()), true);
    }
    resetMobileViewportOffset();
  });

  $('btn-goal-apply')?.addEventListener('click', () => {
    if (!lastGoalResult || !lastAnalysis) return;
    const previousState = cloneState(state);
    const previousEntry = { ...entryStrategy };
    const previousEntryRatio = entryPaymentIncreaseRatio;
    const previousRatio = paymentIncreaseRatio;
    const req = lastGoalResult.requiredExtraMonthly;
    const c = lastAnalysis.inputs.country;
    const targetStr = formatMonthYear(lastGoalResult.projectedPayoffDate, c);

    update({ extraMonthly: req }, false, undefined, true);
    syncForm(true);
    triggerKineticPulse();
    showToast(`Extra set to ${formatMoney(req, c)}/mo (target: ${targetStr})`, {
      actionLabel: 'Undo',
      onAction: () => {
        entryStrategy = previousEntry;
        entryPaymentIncreaseRatio = previousEntryRatio;
        update(previousState, true, previousRatio, true);
        syncForm(true);
        triggerKineticPulse();
        showToast('Reverted target payoff change');
      }
    });
  });

  // Actionable Notes delegation (e.g. LTV Cliff 20% Nudge)
  $('notes')?.addEventListener('click', (e) => {
    const btn = (e.target as HTMLElement).closest<HTMLButtonElement>('[data-note-action]');
    if (!btn) return;
    const idx = parseInt(btn.dataset.noteAction || '-1', 10);
    const action = lastNoteActions[idx];
    if (!action) return;

    const previousState = cloneState(state);
    const previousEntry = { ...entryStrategy };
    const previousEntryRatio = entryPaymentIncreaseRatio;
    const previousRatio = paymentIncreaseRatio;
    update(action.patch, false, undefined, true);
    syncForm(true);
    triggerKineticPulse();
    showToast(action.toastMessage || 'Applied recommendation', {
      actionLabel: 'Undo',
      onAction: () => {
        entryStrategy = previousEntry;
        entryPaymentIncreaseRatio = previousEntryRatio;
        update(previousState, true, previousRatio, true);
        syncForm(true);
        triggerKineticPulse();
        showToast('Reverted change');
      }
    });
  });

  // Schedule view switch & lazy-open rendering
  const scheduleDetailsEl = $<HTMLDetailsElement>('schedule-details');
  document.querySelector<HTMLElement>('.schedule-switch')?.addEventListener('click', (e) => {
    e.stopPropagation();
  });
  const schedButtons = Array.from(document.querySelectorAll<HTMLButtonElement>('.schedule-switch-btn'));
  schedButtons.forEach((btn, idx) => {
    const selectScheduleView = (view: 'yearly' | 'monthly') => {
      if (scheduleDetailsEl && !scheduleDetailsEl.open) {
        scheduleDetailsEl.open = true;
      }
      if (view !== scheduleView) {
        scheduleView = view;
        render();
      }
    };
    btn.addEventListener('click', (e) => {
      e.preventDefault();
      e.stopPropagation();
      const view = btn.dataset.scheduleView as 'yearly' | 'monthly';
      if (view) selectScheduleView(view);
    });
    btn.addEventListener('keydown', (e) => {
      if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') {
        e.preventDefault();
        e.stopPropagation();
        const nextBtn = schedButtons[(idx + 1) % schedButtons.length];
        const view = nextBtn?.dataset.scheduleView as 'yearly' | 'monthly' | undefined;
        if (nextBtn && view) {
          nextBtn.focus();
          selectScheduleView(view);
        }
      } else if (e.key === ' ') {
        e.preventDefault();
        e.stopPropagation();
        const view = btn.dataset.scheduleView as 'yearly' | 'monthly' | undefined;
        if (view) selectScheduleView(view);
      }
    });
    btn.addEventListener('keyup', (e) => {
      if (e.key === ' ') {
        e.preventDefault();
        e.stopPropagation();
      }
    });
  });
  if (scheduleDetailsEl) {
    scheduleDetailsEl.addEventListener('toggle', () => {
      if (scheduleDetailsEl.open && scheduleDirty && lastAnalysis) {
        renderScheduleRows(lastAnalysis, lastMilestones);
        scheduleDirty = false;
      }
    });
  }

  // Payment Increase Privilege (comma-formatted Hero input)
  const toggleEl = $<HTMLInputElement>('toggle-payment-increase');
  if (toggleEl) {
    toggleEl.addEventListener('change', () => {
      const enabled = toggleEl.checked;
      if (!enabled) {
        update({ paymentIncreaseEnabled: false, customPayment: 0 }, false, 1);
        return;
      }
      const patch: Partial<MortgageInputs> = { paymentIncreaseEnabled: true };
      if (lastAnalysis) {
        const baseVal = lastAnalysis.basePayment;
        const maxVal = lastAnalysis.maxPayment;
        if (!state.customPayment || state.customPayment < baseVal || state.customPayment > maxVal) {
          patch.customPayment = round2(clamp(baseVal * paymentIncreaseRatio, baseVal, maxVal));
        }
      }
      update(patch, false, undefined, true);
      const input = $<HTMLInputElement>('in-payment-increase');
      if (input) {
        input.focus();
        input.select();
      }
    });
  }

  const customInput = $<HTMLInputElement>('in-payment-increase');
  if (customInput) {
    customInput.addEventListener('input', () => {
      const caret = customInput.selectionStart ?? customInput.value.length;
      const formatted = formatLiveCurrencyInput(customInput.value, caret, 2);
      if (customInput.value !== formatted.value) {
        customInput.value = formatted.value;
        try {
          customInput.setSelectionRange(formatted.caret, formatted.caret);
        } catch {
          /* ignore */
        }
      }
      if (formatted.value.trim() === '') {
        if (lastAnalysis) {
          update({ customPayment: lastAnalysis.basePayment }, false, 1);
        }
        return;
      }
      const val = parseCurrencyInput(formatted.value);
      if (Number.isFinite(val)) {
        if (lastAnalysis && val > lastAnalysis.maxPayment) {
          customInput.value = formatCurrencyInput(lastAnalysis.maxPayment, 2);
          update({ customPayment: lastAnalysis.maxPayment }, false, 2);
        } else {
          update({ customPayment: val });
        }
      }
    });

    customInput.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        customInput.blur();
      }
    });

    customInput.addEventListener('blur', () => {
      if (lastAnalysis) {
        const val = parseCurrencyInput(customInput.value);
        const clamped = round2(
          clamp(
            Number.isFinite(val) ? val : lastAnalysis.basePayment,
            lastAnalysis.basePayment,
            lastAnalysis.maxPayment
          )
        );
        customInput.value = formatCurrencyInput(clamped, 2);
        if (clamped !== state.customPayment) {
          update({ customPayment: clamped });
        }
      }
      resetMobileViewportOffset();
    });
  }

  const applyChip = (ratio: number, calc: (base: number, max: number) => number) => {
    if (lastAnalysis) {
      const val = calc(lastAnalysis.basePayment, lastAnalysis.maxPayment);
      const input = $<HTMLInputElement>('in-payment-increase');
      if (input) setField(input, formatCurrencyInput(val, 2), true);
      update({ customPayment: val }, false, ratio, true);
      triggerKineticPulse();
    }
  };

  $('chip-base')?.addEventListener('click', () => applyChip(1, (base) => base));
  $('chip-plus-10')?.addEventListener('click', () =>
    applyChip(1.1, (base, max) => Math.min(max, round2(base * 1.1)))
  );
  $('chip-plus-25')?.addEventListener('click', () =>
    applyChip(1.25, (base, max) => Math.min(max, round2(base * 1.25)))
  );
  $('chip-double')?.addEventListener('click', () => applyChip(2, (_, max) => max));

  // Reset
  $('btn-reset').addEventListener('click', () => {
    const previousState = cloneState(state);
    const previousEntry = { ...entryStrategy };
    const previousEntryRatio = entryPaymentIncreaseRatio;
    const previousRatio = paymentIncreaseRatio;
    const previousShock = renewalShockOffset;
    const previousCustomRenewal = customRenewalRate;
    state = {
      ...DEFAULT_INPUTS,
      additionalLumpSums: [],
      country: state.country,
      amortizationYears: REGIONS[state.country].defaultAmortizationYears,
      termYears: REGIONS[state.country].defaultTermYears,
      startDate: defaultStartDate()
    };
    paymentIncreaseRatio = 1;
    entryPaymentIncreaseRatio = 1;
    entryStrategy = extractStrategyInputs(state);
    renewalShockOffset = 1;
    customRenewalRate = null;
    clearIdeaUndoStacks();
    clearUrlQueryIfPresent();
    saveNow();
    syncForm(true);
    render(true);
    triggerKineticPulse();
    showToast('Parameters reset to default', {
      actionLabel: 'Undo',
      onAction: () => {
        entryStrategy = previousEntry;
        entryPaymentIncreaseRatio = previousEntryRatio;
        renewalShockOffset = previousShock;
        customRenewalRate = previousCustomRenewal;
        update(previousState, true, previousRatio, true);
        syncForm(true);
        syncCostsSectionOpen();
        triggerKineticPulse();
        showToast('Restored previous parameters');
      }
    });
  });

  // Header & table print helper
  const triggerPrint = () => {
    prepareForPrint();
    window.print();
  };

  // Header & schedule actions
  bindSuiteSwitcher();
  $('btn-share')?.addEventListener('click', sharePlan);
  bindThemePopover();
  $('btn-layout-wide')?.addEventListener('click', () => {
    const nextWide = !isWideLayout();
    applyWideLayout(nextWide, true);
    showToast(nextWide ? 'Wide studio layout enabled' : 'Standard layout restored');
  });
  $('btn-print')?.addEventListener('click', triggerPrint);
  $('btn-print-table')?.addEventListener('click', triggerPrint);
  $('btn-csv')?.addEventListener('click', downloadCsv);
  $('btn-copy-summary')?.addEventListener('click', copyExecutiveSummary);

  // Milestone Showcase navigation (Schedule ↓ and Balance Chart ↑)
  const showcase = $('milestones-showcase');
  if (showcase) {
    showcase.addEventListener('click', (e) => {
      const target = e.target as HTMLElement;
      const card = target.closest<HTMLElement>('.milestone-card');
      if (!card) return;
      const actionBtn = target.closest<HTMLButtonElement>('[data-milestone-action]');
      const yr = parseInt(card.dataset.year || '0', 10);
      const mo = parseInt(card.dataset.month || '0', 10);
      const key = card.dataset.milestone as MilestoneData['key'] | undefined;
      if (actionBtn?.dataset.milestoneAction === 'chart') {
        const ms = key ? lastMilestones.find((m) => m.key === key) : undefined;
        jumpToBalanceChart(mo, {
          milestoneKey: key,
          announcement: ms
            ? `Highlighted ${ms.title} (${ms.dateStr}) on Balance over time chart.`
            : undefined
        });
        return;
      }
      scrollToMilestone(yr, mo);
    });
  }

  // Amortization schedule row -> Balance over time chart spotlight
  const scheduleBody = $('schedule-body');
  if (scheduleBody) {
    scheduleBody.addEventListener('click', (e) => {
      const sel = window.getSelection();
      if (sel && sel.toString().trim().length > 0) return;
      const target = e.target as HTMLElement;
      const chip = target.closest<HTMLElement>('.milestone-chip-link');
      const row = target.closest<HTMLTableRowElement>('tr[data-period]');
      if (!row) return;
      setScheduleRovingRow(row);
      activateScheduleRow(row, chip);
    });
    scheduleBody.addEventListener('keydown', (e) => {
      const row = (e.target as HTMLElement).closest<HTMLTableRowElement>('tr[data-period]');
      if (!row) return;
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        activateScheduleRow(row, null);
      } else if (e.key === 'ArrowDown' || e.key === 'ArrowUp' || e.key === 'Home' || e.key === 'End') {
        e.preventDefault();
        let next: HTMLTableRowElement | null = null;
        if (e.key === 'ArrowDown') next = row.nextElementSibling as HTMLTableRowElement | null;
        else if (e.key === 'ArrowUp') next = row.previousElementSibling as HTMLTableRowElement | null;
        else if (e.key === 'Home') next = scheduleBody.firstElementChild as HTMLTableRowElement | null;
        else if (e.key === 'End') next = scheduleBody.lastElementChild as HTMLTableRowElement | null;
        if (next && next.hasAttribute('data-period')) {
          setScheduleRovingRow(next);
          next.focus();
        }
      }
    });
  }

  $('mortgage-form').addEventListener('submit', (e) => {
    e.preventDefault();
    if (document.activeElement instanceof HTMLElement) {
      document.activeElement.blur();
    }
    resetMobileViewportOffset();
  });
};

let printPrepared = false;
let scheduleWasClosedBeforePrint = false;

const prepareForPrint = () => {
  if (printPrepared) return;
  const details = document.querySelector<HTMLDetailsElement>('details.schedule');
  if (details && !details.open) {
    scheduleWasClosedBeforePrint = true;
    details.open = true;
  }
  if (scheduleDirty && lastAnalysis) {
    renderScheduleRows(lastAnalysis, lastMilestones);
    scheduleDirty = false;
  }
  printPrepared = true;
  setPrintLightMode(true);
  chartsManager?.preparePrintCharts();
};

const restoreAfterPrint = () => {
  if (scheduleWasClosedBeforePrint) {
    const details = document.querySelector<HTMLDetailsElement>('details.schedule');
    if (details) details.open = false;
    scheduleWasClosedBeforePrint = false;
  }
  if (printPrepared) {
    printPrepared = false;
    setPrintLightMode(false);
    chartsManager?.drawAll();
  }
};

window.addEventListener('DOMContentLoaded', () => {
  initTheme();
  initLayout();
  loadIdeaUndoStacks();
  // Do not clobber the user's locally saved mortgage when opening a shared plan URL
  if (!hydratedFromUrl) saveNow();
  syncForm();
  syncCostsSectionOpen();
  bind();
  render();
});

// Flush any debounced state edits before mobile/desktop tab suspension or reload
const flushPendingSave = () => {
  if (hasPendingSave) saveNow();
};
window.addEventListener('pagehide', flushPendingSave);
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'hidden') flushPendingSave();
});

// Register lightweight offline Service Worker in production builds
if (import.meta.env.PROD && 'serviceWorker' in navigator && /^https?:$/.test(window.location.protocol)) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('/sw.js').catch(() => {
      /* ignore registration failure in restricted environments */
    });
  });
}

// Crisp vector print redraw in high-contrast light mode (with matchMedia fallback for Safari/iOS)
window.addEventListener('beforeprint', prepareForPrint);
window.addEventListener('afterprint', restoreAfterPrint);
const printMql = typeof window !== 'undefined' ? window.matchMedia?.('print') ?? null : null;
addMqlListener(printMql, (e) => {
  if (e.matches) prepareForPrint();
  else restoreAfterPrint();
});
