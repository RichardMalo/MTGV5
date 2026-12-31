/**
 * True Mortgage Math — UI controller.
 * One form in, one analysis out. All math lives in ./core/mortgage.ts & ./core/scenarios.ts.
 */

import {
  MTG_MAX_ADDITIONAL_LUMP_SUMS,
  mtgAddMonthsClamped,
  analyzeMortgage,
  annualLumpSumApplies,
  canadianMinimumDown,
  mtgClamp,
  collectOneTimeLumpSums,
  computeBasePayment,
  equivalentPreTaxRange,
  getAppliedLumpSums,
  mtgParseDate,
  mtgParseUrlInputs,
  mtgRound2,
  mtgSanitizeInputs,
  mtgSerializeUrlInputs,
  resolveEffectiveTermYears,
  simulateScheduleSummary
} from './core/mortgage.js';
import {
  MTG_CMHC_MAX_PRICE,
  MTG_DEFAULT_INPUTS,
  MTG_FREQUENCIES,
  MTG_REGIONS,
  mtgDefaultStartDate,
  detectCountry
} from './core/regions.js';
import {
  mtgBuildCsvFilename,
  mtgBuildExecutiveSummary,
  mtgBuildScheduleCsv,
  mtgCurrencySymbol,
  mtgFormatCurrencyInput,
  mtgFormatDuration,
  mtgFormatLiveCurrencyInput,
  mtgFormatMoney,
  mtgFormatMonthYear,
  formatShortDate,
  mtgFormatSignedMoney,
  mtgParseCurrencyInput
} from './core/format.js';
import {
  MtgGoalSeekResult,
  MtgMilestoneData,
  RenewalStressResult,
  StrategyInputs,
  mtgBuildMilestones,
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
  MtgNoteAction
} from './core/types.js';
import { MortgageChartsManager, formatCompactMoney, setPrintLightMode } from './charts/mortgage-charts.js';
import { mtgPrefersReducedMotion } from './charts/chart-utils.js';

const MTG_STORAGE_KEY = 'truemortgage:v5.1';
const MTG_PINNED_STORAGE_KEY = 'truemortgage:pinned:v5.1';
const MTG_THEME_KEY = 'atelier:theme';
const MTG_LEGACY_THEME_KEY = 'truemortgage:theme';
const MTG_LAYOUT_KEY = 'atelier:layout';
const MTG_LEGACY_LAYOUT_KEY = 'truemortgage:layout';
const MTG_IDEA_UNDO_KEY = 'truemortgage:idea-undo:v1';
const MTG_TEXT_KEYS = new Set<keyof MortgageInputs>(['country', 'mode', 'frequency', 'startDate', 'oneTimeLumpSumDate']);
const MTG_STRATEGY_KEYS: Array<keyof MortgageInputs> = [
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

const mtgEl = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;

const hasOwn = (obj: object, key: string): boolean => Object.prototype.hasOwnProperty.call(obj, key);

const mtgAddMqlListener = (mql: MediaQueryList | null, cb: (e: MediaQueryListEvent) => void) => {
  if (!mql) return;
  if (typeof mql.addEventListener === 'function') mql.addEventListener('change', cb);
  else if (typeof mql.addListener === 'function') mql.addListener(cb);
};

// ---------- state & url serialization ----------

/** Parses URL search params into Partial<MortgageInputs> if present. */
const mtgLoadFromUrl = (): Partial<MortgageInputs> | null => {
  if (typeof window === 'undefined' || !window.location.search) return null;
  return mtgParseUrlInputs(window.location.search);
};

const mtgClearUrlQueryIfPresent = () => {
  if (typeof window !== 'undefined' && window.location.search) {
    try {
      window.history.replaceState(null, '', `${window.location.pathname}${window.location.hash || ''}`);
    } catch {
      /* ignore restricted history environments (e.g. sandboxed iframes / file://) */
    }
  }
};

const mtgInitialUrlPatch = mtgLoadFromUrl();
let mtgHydratedFromUrl = mtgInitialUrlPatch !== null;
let mtgCountryPresetTitleActive = false;

const cloneState = (s: MortgageInputs): MortgageInputs => ({
  ...s,
  additionalLumpSums: (s.additionalLumpSums ?? []).map((e) => ({ amount: e.amount, date: e.date }))
});

const sameLumpSumEntries = (a: readonly LumpSumEntry[] | undefined, b: readonly LumpSumEntry[] | undefined): boolean => {
  const la = a ?? [];
  const lb = b ?? [];
  return la.length === lb.length && la.every((e, i) => e.amount === lb[i]!.amount && e.date === lb[i]!.date);
};

const mtgLoadState = (): MortgageInputs => {
  if (mtgInitialUrlPatch) {
    // Allow country-aware defaults when URL specifies country without explicit term or amortization
    const baseSeed: Partial<MortgageInputs> = { ...MTG_DEFAULT_INPUTS, startDate: mtgDefaultStartDate(), ...mtgInitialUrlPatch };
    // When a URL supplies `price` without `down`, default to 20% down instead of inheriting a larger default that clamps to 100% down ($0 loan)
    if (
      mtgInitialUrlPatch.homePrice !== undefined &&
      mtgInitialUrlPatch.downPayment === undefined &&
      Number.isFinite(mtgInitialUrlPatch.homePrice) &&
      mtgInitialUrlPatch.homePrice > 0
    ) {
      baseSeed.downPayment = Math.round(mtgInitialUrlPatch.homePrice * 0.2);
    }
    if (mtgInitialUrlPatch.country && mtgInitialUrlPatch.termYears === undefined) {
      delete baseSeed.termYears;
    }
    if (mtgInitialUrlPatch.country && mtgInitialUrlPatch.amortizationYears === undefined) {
      delete baseSeed.amortizationYears;
    }
    return mtgSanitizeInputs(baseSeed);
  }

  try {
    const raw = localStorage.getItem(MTG_STORAGE_KEY);
    if (raw) return mtgSanitizeInputs(JSON.parse(raw));
  } catch {
    /* ignore corrupt storage */
  }
  const detectedCountry = detectCountry();
  return {
    ...MTG_DEFAULT_INPUTS,
    country: detectedCountry,
    amortizationYears: MTG_REGIONS[detectedCountry].defaultAmortizationYears,
    termYears: MTG_REGIONS[detectedCountry].defaultTermYears,
    additionalLumpSums: [],
    startDate: mtgDefaultStartDate()
  };
};

const mtgLoadPinnedState = (): MortgageInputs | null => {
  try {
    const raw = localStorage.getItem(MTG_PINNED_STORAGE_KEY);
    if (raw) return mtgSanitizeInputs(JSON.parse(raw));
  } catch {
    /* ignore corrupt storage */
  }
  return null;
};

const mtgSavePinnedState = () => {
  try {
    if (mtgPinnedState) {
      localStorage.setItem(MTG_PINNED_STORAGE_KEY, JSON.stringify(mtgPinnedState));
    } else {
      localStorage.removeItem(MTG_PINNED_STORAGE_KEY);
    }
  } catch {
    /* storage unavailable */
  }
};

const computeRatioFromState = (s: MortgageInputs): number => {
  if (!s.paymentIncreaseEnabled || !s.customPayment) return 1;
  const a = computeBasePayment(s);
  return a.basePayment > 0 && s.customPayment >= a.basePayment
    ? mtgClamp(s.customPayment / a.basePayment, 1, 2)
    : 1;
};

let mtgState: MortgageInputs = mtgLoadState();
let mtgPinnedState: MortgageInputs | null = mtgLoadPinnedState();
let mtgPinnedAnalysis: Analysis | null = mtgPinnedState ? analyzeMortgage(mtgPinnedState) : null;
let mtgPaymentIncreaseRatio: number = computeRatioFromState(mtgState);
let mtgEntryStrategy: StrategyInputs = extractStrategyInputs(mtgState);
let mtgEntryPaymentIncreaseRatio: number = mtgPaymentIncreaseRatio;
let mtgScheduleView: 'yearly' | 'monthly' = 'yearly';
let mtgLastRenderedTheadView: 'yearly' | 'monthly' | null = null;
let mtgLastVisibilityKey = '';
let mtgLastAnalysis: Analysis | null = null;
let mtgLastMilestones: MtgMilestoneData[] = [];
let mtgLastNoteActions: Array<MtgNoteAction | undefined> = [];
let mtgLastRenewalResult: RenewalStressResult | null = null;
let mtgRenewalShockOffset: number | null = 1; // default +1% stress test
let mtgCustomRenewalRate: number | null = null;
let mtgGoalSeekerOpen = false;
let mtgGoalTargetMonths = Math.max(12, Math.min(180, Math.round(mtgState.amortizationYears * 6)));
let mtgLastGoalResult: MtgGoalSeekResult | null = null;
let mtgScheduleDirty = false;
let mtgIsDraggingExtraSlider = false;
let mtgFrozenExtraSliderMax = 2000;
let mtgChartsManager: MortgageChartsManager | null = null;
let mtgSaveTimer: ReturnType<typeof setTimeout> | undefined;
let mtgSrAnnounceTimer: ReturnType<typeof setTimeout> | undefined;

// Cached static DOM collections (populated on first query after DOMContentLoaded)
let mtgDownPctPills: HTMLButtonElement[] | null = null;
let mtgAmortPills: HTMLButtonElement[] | null = null;
let mtgTermPills: HTMLButtonElement[] | null = null;
let mtgRenewalShockPills: HTMLButtonElement[] | null = null;
let mtgGoalPresetPills: HTMLButtonElement[] | null = null;
let mtgFormKeyControls: Array<HTMLInputElement | HTMLSelectElement> | null = null;
let mtgVisibilityEls: HTMLElement[] | null = null;
let mtgSegButtons: HTMLButtonElement[] | null = null;
let mtgExtraTimingButtons: HTMLButtonElement[] | null = null;
let mtgLumpTimingButtons: HTMLButtonElement[] | null = null;
let mtgCurrencyEls: HTMLElement[] | null = null;
let mtgTaxLabelEls: HTMLElement[] | null = null;
let mtgFeesLabelEls: HTMLElement[] | null = null;
let mtgDownLabelEls: HTMLElement[] | null = null;
let mtgAmortLabelEls: HTMLElement[] | null = null;
let mtgTermLabelEls: HTMLElement[] | null = null;
let mtgInsLabelEls: HTMLElement[] | null = null;
let mtgScheduleSwitchBtns: HTMLButtonElement[] | null = null;
let mtgScheduleDebounceTimer: ReturnType<typeof setTimeout> | undefined;

const getDownPctPills = () =>
  (mtgDownPctPills ??= Array.from(document.querySelectorAll<HTMLButtonElement>('[data-down-pct]')));
const getAmortPills = () =>
  (mtgAmortPills ??= Array.from(document.querySelectorAll<HTMLButtonElement>('[data-amort]')));
const getTermPills = () =>
  (mtgTermPills ??= Array.from(document.querySelectorAll<HTMLButtonElement>('[data-term]')));
const getRenewalShockPills = () =>
  (mtgRenewalShockPills ??= Array.from(document.querySelectorAll<HTMLButtonElement>('[data-shock]')));
const getGoalPresetPills = () =>
  (mtgGoalPresetPills ??= Array.from(document.querySelectorAll<HTMLButtonElement>('[data-goal-years]')));
const getFormKeyControls = () =>
  (mtgFormKeyControls ??= Array.from(document.querySelectorAll<HTMLInputElement | HTMLSelectElement>('[data-key]')));
const getVisibilityEls = () =>
  (mtgVisibilityEls ??= Array.from(document.querySelectorAll<HTMLElement>('[data-show], [data-show-country]')));
const getSegButtons = () =>
  (mtgSegButtons ??= Array.from(document.querySelectorAll<HTMLButtonElement>('.seg-btn[data-mode]')));
const getExtraTimingButtons = () =>
  (mtgExtraTimingButtons ??= Array.from(document.querySelectorAll<HTMLButtonElement>('.seg-btn[data-extra-timing]')));
const getLumpTimingButtons = () =>
  (mtgLumpTimingButtons ??= Array.from(document.querySelectorAll<HTMLButtonElement>('.seg-btn[data-lump-timing]')));
const getCurrencyEls = () =>
  (mtgCurrencyEls ??= Array.from(document.querySelectorAll<HTMLElement>('[data-currency]')));
const getTaxLabelEls = () =>
  (mtgTaxLabelEls ??= Array.from(document.querySelectorAll<HTMLElement>('[data-label="tax"]')));
const getFeesLabelEls = () =>
  (mtgFeesLabelEls ??= Array.from(document.querySelectorAll<HTMLElement>('[data-label="fees"]')));
const getDownLabelEls = () =>
  (mtgDownLabelEls ??= Array.from(document.querySelectorAll<HTMLElement>('[data-label="down"]')));
const getAmortLabelEls = () =>
  (mtgAmortLabelEls ??= Array.from(document.querySelectorAll<HTMLElement>('[data-label="amort"]')));
const getTermLabelEls = () =>
  (mtgTermLabelEls ??= Array.from(document.querySelectorAll<HTMLElement>('[data-label="term"]')));
const getInsLabelEls = () =>
  (mtgInsLabelEls ??= Array.from(document.querySelectorAll<HTMLElement>('[data-label="ins"]')));
const getScheduleSwitchBtns = () =>
  (mtgScheduleSwitchBtns ??= Array.from(document.querySelectorAll<HTMLButtonElement>('.schedule-switch-btn')));

let mtgHasPendingSave = false;

const mtgSaveNow = () => {
  clearTimeout(mtgSaveTimer);
  mtgHasPendingSave = false;
  try {
    localStorage.setItem(MTG_STORAGE_KEY, JSON.stringify(mtgState));
  } catch {
    /* storage unavailable (private mode) */
  }
};

const mtgSave = () => {
  mtgHasPendingSave = true;
  clearTimeout(mtgSaveTimer);
  mtgSaveTimer = setTimeout(mtgSaveNow, 250);
};

const mtgTriggerKineticPulse = () => {
  if (mtgPrefersReducedMotion()) return;
  for (const id of ['out-payment', 'out-payoff']) {
    const el = document.getElementById(id);
    if (!el) continue;
    el.classList.remove('kinetic-pulse');
    void el.offsetWidth;
    el.classList.add('kinetic-pulse');
  }
};

const mtgUpdate = (
  patch: Partial<MortgageInputs>,
  preserveEntryStrategy = false,
  explicitRatio?: number,
  forceInputs = false
) => {
  mtgState = { ...mtgState, ...patch };
  if (explicitRatio !== undefined) {
    mtgPaymentIncreaseRatio = mtgClamp(explicitRatio, 1, 2);
  } else if ('customPayment' in patch) {
    const prelim = computeBasePayment(mtgState);
    if (mtgState.paymentIncreaseEnabled && prelim.basePayment > 0 && mtgState.customPayment) {
      mtgPaymentIncreaseRatio = mtgClamp(mtgState.customPayment / prelim.basePayment, 1, 2);
    } else {
      mtgPaymentIncreaseRatio = 1;
    }
  } else if (mtgState.paymentIncreaseEnabled) {
    const prelim = computeBasePayment(mtgState);
    if (prelim.basePayment > 0) {
      mtgState.customPayment = mtgRound2(
        mtgClamp(prelim.basePayment * mtgPaymentIncreaseRatio, prelim.basePayment, prelim.maxPayment)
      );
    }
  }
  const hasStrategyKey = MTG_STRATEGY_KEYS.some((k) => k in patch);
  if (!hasStrategyKey && mtgEntryStrategy.paymentIncreaseEnabled) {
    const entryPrelim = computeBasePayment({ ...mtgState, ...mtgEntryStrategy });
    if (entryPrelim.basePayment > 0) {
      mtgEntryStrategy.customPayment = mtgRound2(
        mtgClamp(entryPrelim.basePayment * mtgEntryPaymentIncreaseRatio, entryPrelim.basePayment, entryPrelim.maxPayment)
      );
    }
  }
  if (!preserveEntryStrategy && hasStrategyKey) {
    mtgEntryStrategy = extractStrategyInputs(mtgSanitizeInputs(mtgState));
    mtgEntryPaymentIncreaseRatio = mtgPaymentIncreaseRatio;
  }
  mtgClearUrlQueryIfPresent();
  mtgHydratedFromUrl = false;
  mtgSave();
  mtgRender(forceInputs);
};

// ---------- theme management (5-scale luminance spectrum) ----------

type MtgThemeLevel = 1 | 2 | 3 | 4 | 5;

const MTG_THEME_SCALE_META: Record<MtgThemeLevel, { name: string; polarity: 'light' | 'dark'; themeColor: string }> = {
  1: { name: 'Alabaster', polarity: 'light', themeColor: '#f8f9fa' },
  2: { name: 'Pietra', polarity: 'light', themeColor: '#ccced2' },
  3: { name: 'Argilla', polarity: 'light', themeColor: '#9ca0a8' },
  4: { name: 'Graphite', polarity: 'dark', themeColor: '#303542' },
  5: { name: 'Obsidian', polarity: 'dark', themeColor: '#090b10' }
};

const mtgParseStoredThemeLevel = (raw: string | null): MtgThemeLevel | null => {
  if (raw === '1' || raw === '2' || raw === '3' || raw === '4' || raw === '5') {
    return Number(raw) as MtgThemeLevel;
  }
  if (raw === 'light') return 2;
  if (raw === 'dark') return 5;
  return null;
};

const mtgGetSystemDefaultThemeLevel = (): MtgThemeLevel => {
  const prefersDark = Boolean(window.matchMedia?.('(prefers-color-scheme: dark)')?.matches);
  return prefersDark ? 5 : 2;
};

const mtgGetStoredThemeLevel = (): MtgThemeLevel | null => {
  try {
    return (
      mtgParseStoredThemeLevel(localStorage.getItem(MTG_THEME_KEY)) ??
      mtgParseStoredThemeLevel(localStorage.getItem(MTG_LEGACY_THEME_KEY))
    );
  } catch {
    return null;
  }
};

const mtgGetActiveThemeLevel = (): MtgThemeLevel => {
  const levelAttr = document.documentElement.getAttribute('data-theme-level');
  const fromAttr = mtgParseStoredThemeLevel(levelAttr);
  if (fromAttr) return fromAttr;
  const legacy = mtgParseStoredThemeLevel(document.documentElement.getAttribute('data-theme'));
  if (legacy) return legacy;
  return mtgGetSystemDefaultThemeLevel();
};

const MTG_THEME_LEVELS: readonly MtgThemeLevel[] = [1, 2, 3, 4, 5];
let mtgThemePopoverHydrated = false;

const mtgSetThemePopoverLabel = (level: MtgThemeLevel) => {
  const labelEl = mtgEl('theme-popover-label');
  if (labelEl) {
    labelEl.textContent = `${level} · ${MTG_THEME_SCALE_META[level].name}`;
  }
};

const mtgSyncThemePickerUI = () => {
  const active = mtgGetActiveThemeLevel();
  const trigger = mtgEl('btn-theme');
  if (trigger) {
    trigger.title = `Appearance & luminance (${active} · ${MTG_THEME_SCALE_META[active].name})`;
  }
  if (!mtgThemePopoverHydrated) return;
  mtgSetThemePopoverLabel(active);
  document.querySelectorAll<HTMLButtonElement>('.theme-dot[data-theme-opt]').forEach((btn) => {
    const opt = Number(btn.dataset.themeOpt) as MtgThemeLevel;
    const isActive = opt === active;
    btn.classList.toggle('active', isActive);
    btn.setAttribute('aria-checked', String(isActive));
    btn.tabIndex = isActive ? 0 : -1;
  });
};

const mtgEnsureThemePopoverDOM = () => {
  if (mtgThemePopoverHydrated) return;
  const popover = mtgEl('theme-popover');
  if (!popover) return;
  const active = mtgGetActiveThemeLevel();
  const dotsHtml = MTG_THEME_LEVELS.map((lvl) => {
    const name = MTG_THEME_SCALE_META[lvl].name;
    return `<button type="button" class="theme-dot" data-theme-opt="${lvl}" data-tone-name="${name}" role="radio" aria-checked="false" aria-label="Scale ${lvl}: ${name}" title="${lvl} · ${name}">
      <span class="theme-swatch swatch-tone-${lvl}" aria-hidden="true"></span>
      <span class="theme-num">${lvl}</span>
    </button>`;
  }).join('');
  popover.innerHTML = `<div class="theme-popover-head">
      <span class="theme-popover-eye">Luminance</span>
      <span class="theme-popover-active" id="theme-popover-label">${active} · ${MTG_THEME_SCALE_META[active].name}</span>
    </div>
    <div class="theme-scale" id="theme-scale" role="radiogroup" aria-label="Light to dark scale (1 to 5)">
      <span class="theme-scale-rail" aria-hidden="true"></span>
      ${dotsHtml}
    </div>`;
  mtgThemePopoverHydrated = true;

  const scale = mtgEl('theme-scale');
  if (!scale) return;

  const dots = Array.from(scale.querySelectorAll<HTMLButtonElement>('.theme-dot[data-theme-opt]'));
  dots.forEach((dot) => {
    const lvl = Number(dot.dataset.themeOpt) as MtgThemeLevel;
    dot.addEventListener('click', () => {
      mtgApplyThemeLevel(lvl, true);
    });
    dot.addEventListener('mouseenter', () => mtgSetThemePopoverLabel(lvl));
    dot.addEventListener('focus', () => mtgSetThemePopoverLabel(lvl));
  });

  scale.addEventListener('mouseleave', () => mtgSetThemePopoverLabel(mtgGetActiveThemeLevel()));

  scale.addEventListener('keydown', (e) => {
    const cur = mtgGetActiveThemeLevel();
    let next: MtgThemeLevel | null = null;
    if (e.key === 'ArrowRight' || e.key === 'ArrowUp') {
      next = (cur === 5 ? 1 : cur + 1) as MtgThemeLevel;
    } else if (e.key === 'ArrowLeft' || e.key === 'ArrowDown') {
      next = (cur === 1 ? 5 : cur - 1) as MtgThemeLevel;
    } else if (e.key === 'Home') {
      next = 1;
    } else if (e.key === 'End') {
      next = 5;
    } else if (e.key >= '1' && e.key <= '5') {
      next = Number(e.key) as MtgThemeLevel;
    } else if (e.key === 'Escape') {
      e.preventDefault();
      mtgSetThemePopoverOpen(false, { returnFocus: true });
      return;
    }
    if (next !== null) {
      e.preventDefault();
      mtgApplyThemeLevel(next, true);
      scale.querySelector<HTMLButtonElement>(`.theme-dot[data-theme-opt="${next}"]`)?.focus();
    }
  });
};

const mtgSyncThemeColorMeta = () => {
  if (typeof document === 'undefined') return;
  const level = mtgGetActiveThemeLevel();
  const color = MTG_THEME_SCALE_META[level].themeColor;
  const metas = document.querySelectorAll<HTMLMetaElement>('meta[name="theme-color"]');
  if (metas.length === 0) return;
  metas.forEach((meta) => {
    meta.removeAttribute('media');
    meta.setAttribute('content', color);
  });
};

const mtgApplyThemeLevel = (level: MtgThemeLevel, persist = true) => {
  const meta = MTG_THEME_SCALE_META[level];
  document.documentElement.setAttribute('data-theme-level', String(level));
  document.documentElement.setAttribute('data-theme', meta.polarity);
  if (persist) {
    try {
      localStorage.setItem(MTG_THEME_KEY, String(level));
      localStorage.removeItem(MTG_LEGACY_THEME_KEY);
    } catch {
      /* ignore */
    }
  }
  mtgSyncThemeColorMeta();
  mtgSyncThemePickerUI();
  mtgChartsManager?.drawAll();
};

const mtgSetThemePopoverOpen = (open: boolean, options?: { focusActive?: boolean; returnFocus?: boolean }) => {
  const popover = mtgEl('theme-popover');
  const trigger = mtgEl('btn-theme');
  if (!popover || !trigger) return;
  if (open) {
    mtgEnsureThemePopoverDOM();
  }
  popover.hidden = !open;
  popover.setAttribute('aria-hidden', String(!open));
  trigger.setAttribute('aria-expanded', String(open));
  if (open) {
    mtgSetSuitePopoverOpen(false);
    mtgSyncThemePickerUI();
    if (options?.focusActive) {
      const activeDot = popover.querySelector<HTMLButtonElement>('.theme-dot.active');
      activeDot?.focus();
    }
  } else if (options?.returnFocus) {
    trigger.focus();
  }
};

// ---------- Atelier Financial Suite switcher (Home button) ----------

const mtgSetSuitePopoverOpen = (open: boolean, options?: { focusFirst?: boolean; returnFocus?: boolean }) => {
  const switcher = mtgEl('brand-switcher');
  const trigger = mtgEl('btn-suite-menu');
  const popover = mtgEl('suite-popover');
  if (!switcher || !trigger || !popover) return;
  popover.hidden = !open;
  switcher.classList.toggle('is-open', open);
  trigger.setAttribute('aria-expanded', String(open));
  if (open) {
    mtgSetThemePopoverOpen(false);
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

const mtgToggleSuitePopover = () => {
  const popover = mtgEl('suite-popover');
  if (!popover) return;
  mtgSetSuitePopoverOpen(popover.hidden);
};

const mtgBindSuiteSwitcher = () => {
  const switcher = mtgEl('brand-switcher');
  const brandTrigger = mtgEl('brand-trigger');
  const triggerBtn = mtgEl('btn-suite-menu');
  const popover = mtgEl('suite-popover');
  if (!switcher || !brandTrigger || !triggerBtn || !popover) return;

  brandTrigger.addEventListener('click', (e) => {
    e.stopPropagation();
    mtgToggleSuitePopover();
  });

  triggerBtn.addEventListener('keydown', (e) => {
    if (e.key === 'ArrowDown' || e.key === 'Enter' || e.key === ' ') {
      if (popover.hidden) {
        e.preventDefault();
        mtgSetSuitePopoverOpen(true, { focusFirst: true });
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
      mtgSetSuitePopoverOpen(false, { returnFocus: true });
    }
  });

  popover.querySelector<HTMLElement>('[data-suite-current]')?.addEventListener('click', () => {
    mtgSetSuitePopoverOpen(false, { returnFocus: true });
  });

  // Flush state synchronously before same-tab navigation so values are always preserved on return
  popover.querySelectorAll<HTMLAnchorElement>('[data-suite-link]').forEach((link) => {
    link.addEventListener('click', () => {
      if (document.activeElement instanceof HTMLElement && document.activeElement !== link) {
        document.activeElement.blur();
      }
      if (!mtgHydratedFromUrl || mtgHasPendingSave) {
        mtgSaveNow();
      }
      saveIdeaUndoStacks();
      mtgSetSuitePopoverOpen(false);
    });
  });

  switcher.addEventListener('focusout', (e) => {
    const next = e.relatedTarget as Node | null;
    if (!popover.hidden && next && !switcher.contains(next)) {
      mtgSetSuitePopoverOpen(false);
    }
  });

  document.addEventListener('click', (e) => {
    if (!popover.hidden && e.target instanceof Node && !switcher.contains(e.target)) {
      mtgSetSuitePopoverOpen(false);
    }
  });

  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && !popover.hidden) {
      e.preventDefault();
      mtgSetSuitePopoverOpen(false, { returnFocus: true });
    }
  });
};

const mtgToggleThemePopover = () => {
  const popover = mtgEl('theme-popover');
  if (!popover) return;
  mtgSetThemePopoverOpen(popover.hidden);
};

const mtgInitTheme = () => {
  const initialLevel = mtgGetStoredThemeLevel() ?? mtgGetSystemDefaultThemeLevel();
  document.documentElement.setAttribute('data-theme-level', String(initialLevel));
  document.documentElement.setAttribute('data-theme', MTG_THEME_SCALE_META[initialLevel].polarity);
  mtgSyncThemeColorMeta();
  mtgSyncThemePickerUI();
  const darkMql = window.matchMedia?.('(prefers-color-scheme: dark)') ?? null;
  mtgAddMqlListener(darkMql, () => {
    if (mtgGetStoredThemeLevel() !== null) return;
    mtgApplyThemeLevel(mtgGetSystemDefaultThemeLevel(), false);
  });
};

// ---------- desktop wide studio layout toggle ----------

const mtgIsWideLayout = (): boolean => document.documentElement.getAttribute('data-layout') === 'wide';

const mtgSyncWideLayoutButton = () => {
  const btn = mtgEl<HTMLButtonElement>('btn-layout-wide');
  if (!btn) return;
  const wide = mtgIsWideLayout();
  btn.setAttribute('aria-pressed', String(wide));
  const label = wide ? 'Switch to standard layout' : 'Switch to wide studio layout';
  btn.title = label;
  btn.setAttribute('aria-label', label);
};

const mtgApplyWideLayout = (wide: boolean, persist = true) => {
  if (wide) {
    document.documentElement.setAttribute('data-layout', 'wide');
  } else {
    document.documentElement.removeAttribute('data-layout');
  }
  if (persist) {
    try {
      localStorage.setItem(MTG_LAYOUT_KEY, wide ? 'wide' : 'standard');
      localStorage.removeItem(MTG_LEGACY_LAYOUT_KEY);
    } catch {
      /* ignore */
    }
  }
  mtgSyncWideLayoutButton();
  requestAnimationFrame(() => mtgChartsManager?.drawAll());
};

const mtgInitLayout = () => {
  try {
    const saved = localStorage.getItem(MTG_LAYOUT_KEY) || localStorage.getItem(MTG_LEGACY_LAYOUT_KEY);
    if (saved === 'wide') {
      document.documentElement.setAttribute('data-layout', 'wide');
    } else if (saved === 'standard') {
      document.documentElement.removeAttribute('data-layout');
    }
  } catch {
    /* ignore */
  }
  mtgSyncWideLayoutButton();
};

const mtgBindThemePopover = () => {
  const control = mtgEl('theme-control');
  const trigger = mtgEl('btn-theme');
  const popover = mtgEl('theme-popover');
  if (!control || !trigger || !popover) return;

  trigger.addEventListener('click', (e) => {
    e.stopPropagation();
    mtgToggleThemePopover();
  });

  trigger.addEventListener('keydown', (e) => {
    if (e.key === 'ArrowDown' || e.key === 'Enter' || e.key === ' ') {
      if (popover.hidden) {
        e.preventDefault();
        mtgSetThemePopoverOpen(true, { focusActive: true });
      }
    }
  });

  control.addEventListener('focusout', (e) => {
    const next = e.relatedTarget as Node | null;
    if (!popover.hidden && next && !control.contains(next)) {
      mtgSetThemePopoverOpen(false);
    }
  });

  document.addEventListener('click', (e) => {
    if (!popover.hidden && e.target instanceof Node && !control.contains(e.target)) {
      mtgSetThemePopoverOpen(false);
    }
  });

  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && !popover.hidden) {
      e.preventDefault();
      mtgSetThemePopoverOpen(false, { returnFocus: true });
    }
  });
};

// ---------- toast notifications ----------

let mtgToastTimer: ReturnType<typeof setTimeout> | undefined;
let mtgToastPauseBound = false;
let mtgToastPaused = false;
let mtgToastDelay = 2800;

const mtgScheduleToastHide = (toast: HTMLElement, delay: number) => {
  clearTimeout(mtgToastTimer);
  mtgToastDelay = delay;
  if (mtgToastPaused) return;
  mtgToastTimer = setTimeout(() => {
    toast.hidden = true;
    toast.classList.remove('has-action');
  }, delay);
};

const mtgShowToast = (
  message: string,
  options?: { actionLabel?: string; onAction?: () => void }
) => {
  const toast = mtgEl('toast');
  if (!toast) return;

  if (!mtgToastPauseBound) {
    mtgToastPauseBound = true;
    const pause = () => {
      mtgToastPaused = true;
      clearTimeout(mtgToastTimer);
    };
    const resume = () => {
      if (!mtgToastPaused) return;
      mtgToastPaused = false;
      if (!toast.hidden) {
        mtgScheduleToastHide(toast, Math.min(mtgToastDelay, 2400));
      }
    };
    toast.addEventListener('mouseenter', pause);
    toast.addEventListener('mouseleave', resume);
    toast.addEventListener('focusin', pause);
    toast.addEventListener('focusout', (e) => {
      const next = e.relatedTarget as Node | null;
      if (!next || !toast.contains(next)) resume();
    });
  }

  clearTimeout(mtgToastTimer);
  const hasAction = Boolean(options?.actionLabel && options?.onAction);
  toast.innerHTML = `<span class="toast-msg">${mtgEscapeHtml(message)}</span>`;
  toast.classList.toggle('has-action', hasAction);

  if (hasAction && options?.actionLabel && options?.onAction) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'toast-action';
    btn.textContent = options.actionLabel;
    btn.addEventListener('click', () => {
      clearTimeout(mtgToastTimer);
      mtgToastPaused = false;
      toast.hidden = true;
      toast.classList.remove('has-action');
      options.onAction?.();
    });
    toast.appendChild(btn);
  }

  toast.hidden = false;
  mtgScheduleToastHide(toast, hasAction ? 5200 : 2800);
};

// ---------- form & slider sync ----------

const currencySymbol = (country: Country) => mtgCurrencySymbol(country);

const mtgSetField = (el: HTMLInputElement | HTMLSelectElement, value: string, force = false) => {
  if ((force || document.activeElement !== el) && el.value !== value) el.value = value;
};

const fmtNum = (n: number) => (Number.isFinite(n) ? String(Math.round(n * 1e4) / 1e4) : '');

const isCurrencyInput = (el: HTMLElement): boolean => el.dataset.format === 'currency';

const formatForControl = (el: HTMLInputElement | HTMLSelectElement, v: unknown): string => {
  if (typeof v !== 'number') return String(v ?? '');
  if (v === 0 && el.getAttribute('placeholder') === '0') return '';
  return isCurrencyInput(el) ? mtgFormatCurrencyInput(v) : fmtNum(v);
};

const syncSlider = (el: HTMLInputElement | null, val: number, min: number, max: number, lockValue = false) => {
  if (!el) return;
  if (Number(el.min) !== min) el.min = String(min);
  if (Number(el.max) !== max) el.max = String(max);
  const clamped = mtgClamp(Number.isFinite(val) ? val : min, min, max);
  if (!lockValue && document.activeElement !== el) {
    el.value = String(clamped);
  }
  const pct = max > min ? ((clamped - min) / (max - min)) * 100 : 0;
  el.style.setProperty('--mtg-slider-pct', `${pct.toFixed(1)}%`);
};

const syncDownPct = (force = false) => {
  const pct = mtgState.homePrice > 0 ? (mtgState.downPayment / mtgState.homePrice) * 100 : 0;
  const rounded = mtgClamp(Math.round(pct * 100) / 100, 0, 100);
  mtgSetField(mtgEl<HTMLInputElement>('in-down-pct'), fmtNum(rounded), force);
  syncSlider(mtgEl<HTMLInputElement>('slider-down-pct'), rounded, 5, 50);

  for (const pill of getDownPctPills()) {
    const pVal = parseFloat(pill.dataset.downPct || '0');
    pill.classList.toggle('active', Math.abs(rounded - pVal) < 0.2);
  }
};

const syncAmortPills = () => {
  for (const pill of getAmortPills()) {
    const yVal = parseInt(pill.dataset.amort || '0', 10);
    pill.classList.toggle('active', mtgState.amortizationYears === yVal);
  }
};

const syncTermPills = () => {
  const effectiveTerm = resolveEffectiveTermYears(mtgState.termYears, mtgState.amortizationYears);
  for (const pill of getTermPills()) {
    const tVal = parseInt(pill.dataset.term || '0', 10);
    const exceedsAmort = tVal > 0 && tVal > mtgState.amortizationYears + 1e-6;
    pill.disabled = exceedsAmort;
    pill.setAttribute('aria-disabled', String(exceedsAmort));
    const active = !exceedsAmort && effectiveTerm === tVal;
    pill.classList.toggle('active', active);
    pill.setAttribute('aria-pressed', String(active));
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
      <label for="${amtId}">Lump sum ${displayNum}</label>
    </div>
    <div class="input-wrap">
      <span class="prefix" data-currency>${mtgEscapeHtml(symbol)}</span>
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
    <input id="${dateId}" data-lump-extra-date="${extraIdx}" type="date" placeholder="YYYY-MM-DD" aria-label="Lump sum ${displayNum} date" />
  </div>`;
  return row;
};

/** Reconciles additional lump sum rows, adaptive One-time/Lump sum wording, and total summary. */
const syncLumpSumUI = (force = false) => {
  const container = mtgEl('lump-sums-container');
  const listEl = mtgEl('lump-additional-list');
  if (!container || !listEl) return;

  const extras = mtgState.additionalLumpSums ?? [];
  const isMulti = extras.length > 0;
  const symbol = currencySymbol(mtgState.country);

  container.classList.toggle('is-multi', isMulti);

  const primaryAmtLabel = mtgEl('label-onetime-lump');
  if (primaryAmtLabel) {
    const nextLabel = isMulti ? 'Lump sum 1' : 'One-time lump sum';
    if (primaryAmtLabel.textContent !== nextLabel) primaryAmtLabel.textContent = nextLabel;
  }

  const primaryDateLabel = mtgEl('label-onetime-date');
  if (primaryDateLabel) {
    const nextDateLabel = isMulti ? 'Date' : 'Lump sum date';
    if (primaryDateLabel.textContent !== nextDateLabel) primaryDateLabel.textContent = nextDateLabel;
  }

  const primaryDateInput = mtgEl<HTMLInputElement>('in-onetime-date');
  if (primaryDateInput) {
    const nextAria = isMulti ? 'Lump sum 1 date' : 'One-time lump sum date';
    if (primaryDateInput.getAttribute('aria-label') !== nextAria) {
      primaryDateInput.setAttribute('aria-label', nextAria);
    }
  }

  const remove0Btn = mtgEl<HTMLButtonElement>('btn-lump-remove-0');
  if (remove0Btn) remove0Btn.hidden = !isMulti;

  const addBtn = mtgEl<HTMLButtonElement>('btn-lump-add');
  if (addBtn) {
    const atMax = extras.length >= MTG_MAX_ADDITIONAL_LUMP_SUMS;
    addBtn.disabled = atMax;
    addBtn.title = atMax
      ? `Maximum of ${MTG_MAX_ADDITIONAL_LUMP_SUMS + 1} lump sums reached`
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
    const amtLabel = row.querySelector<HTMLLabelElement>('.lump-entry-amount label');
    const expectedLabel = `Lump sum ${i + 2}`;
    if (amtLabel && amtLabel.textContent !== expectedLabel) amtLabel.textContent = expectedLabel;
    const symEl = row.querySelector<HTMLElement>('[data-currency]');
    if (symEl && symEl.textContent !== symbol) symEl.textContent = symbol;
    const amtEl = row.querySelector<HTMLInputElement>('[data-lump-extra-amount]');
    if (amtEl) mtgSetField(amtEl, formatForControl(amtEl, entry.amount), force);
    const dateEl = row.querySelector<HTMLInputElement>('[data-lump-extra-date]');
    if (dateEl) mtgSetField(dateEl, entry.date, force);
  }

  const summaryEl = mtgEl('lump-sums-summary');
  if (summaryEl) {
    const activeLumps = collectOneTimeLumpSums(mtgState);
    if (isMulti && activeLumps.length >= 2) {
      const total = mtgRound2(activeLumps.reduce((s, e) => s + e.amount, 0));
      summaryEl.hidden = false;
      summaryEl.innerHTML = `<span>${activeLumps.length} scheduled lump sums</span><strong>${mtgEscapeHtml(
        mtgFormatMoney(total, mtgState.country)
      )} total</strong>`;
    } else {
      summaryEl.hidden = true;
      summaryEl.textContent = '';
    }
  }
};

/** Keeps Beginning/End timing controls and helper text strictly synchronized with state. */
const syncPrepaymentTimingUI = () => {
  const extraTiming: ExtraMonthlyTiming = mtgState.extraMonthlyTiming === 'start' ? 'start' : 'end';
  const lumpTiming: LumpSumTiming = mtgState.lumpSumTiming === 'start' ? 'start' : 'end';
  const isMonthlyFreq = mtgState.frequency === 'monthly';
  for (const b of getExtraTimingButtons()) {
    const active = b.dataset.extraTiming === extraTiming;
    b.classList.toggle('active', active);
    b.setAttribute('aria-checked', String(active));
    b.tabIndex = active ? 0 : -1;
    b.textContent =
      b.dataset.extraTiming === 'start'
        ? isMonthlyFreq
          ? 'Beginning of month'
          : 'Beginning of period'
        : isMonthlyFreq
          ? 'End of month'
          : 'End of period';
  }
  for (const b of getLumpTimingButtons()) {
    const active = b.dataset.lumpTiming === lumpTiming;
    b.classList.toggle('active', active);
    b.setAttribute('aria-checked', String(active));
    b.tabIndex = active ? 0 : -1;
  }
  const lumpHintEl = mtgEl('lump-sum-hint');
  if (lumpHintEl) {
    const extraTimingCopy = isMonthlyFreq
      ? extraTiming === 'start'
        ? 'Extra monthly payments are applied at the beginning of each month (before interest accrues).'
        : 'Extra monthly payments are applied at the end of each month (with each payment).'
      : extraTiming === 'start'
        ? 'Extra monthly payments are spread across each payment period and applied at the beginning of each period (before interest accrues).'
        : 'Extra monthly payments are spread across each payment period and applied at the end of each period (with each payment).';
    const lumpTimingCopy =
      lumpTiming === 'start'
        ? 'The yearly lump sum is applied at the beginning of each loan year (starting on your first payment).'
        : 'The yearly lump sum is applied at the end of each loan year (on each loan anniversary).';
    lumpHintEl.textContent = `Extra payments go straight to principal. ${extraTimingCopy} ${lumpTimingCopy}`;
  }
};

/** Writes state into every form control (skipping the one being typed in unless forced). */
const syncForm = (force = false) => {
  for (const el of getFormKeyControls()) {
    const key = el.dataset.key as keyof MortgageInputs;
    const v = mtgState[key];
    mtgSetField(el, formatForControl(el, v), force);
  }
  syncLumpSumUI(force);
  syncPrepaymentTimingUI();
  syncDownPct(force);
  syncAmortPills();
  syncTermPills();
  syncSlider(mtgEl<HTMLInputElement>('slider-rate'), mtgState.annualRate, 1, 12);
};

/** Automatically opens the Optional Housing Costs section when non-zero housing costs are present in state. */
const syncCostsSectionOpen = () => {
  const hasCustomCosts =
    mtgState.propertyTaxYearly > 0 ||
    mtgState.homeInsuranceYearly > 0 ||
    mtgState.feesMonthly > 0 ||
    (mtgState.country === 'US' && mtgState.mode === 'purchase' && mtgState.pmiRate !== MTG_DEFAULT_INPUTS.pmiRate) ||
    (mtgState.country === 'AU' && mtgState.mode === 'purchase' && mtgState.lmiRate !== MTG_DEFAULT_INPUTS.lmiRate);
  if (hasCustomCosts) {
    const costsSection = mtgEl<HTMLDetailsElement>('costs-section');
    if (costsSection) costsSection.open = true;
  }
};

/** Shows/hides mode- and country-specific fields and localises labels. */
const syncVisibility = () => {
  const visKey = `${mtgState.country}|${mtgState.mode}|${mtgState.frequency}|${mtgState.extraMonthlyTiming}|${mtgState.lumpSumTiming}`;
  if (visKey === mtgLastVisibilityKey) return;
  mtgLastVisibilityKey = visKey;

  const region = MTG_REGIONS[mtgState.country];
  for (const el of getVisibilityEls()) {
    const modeOk = !el.dataset.show || el.dataset.show === mtgState.mode;
    const countryOk = !el.dataset.showCountry || el.dataset.showCountry.split(',').includes(mtgState.country);
    el.hidden = !(modeOk && countryOk);
  }
  for (const b of getSegButtons()) {
    const active = b.dataset.mode === mtgState.mode;
    b.classList.toggle('active', active);
    b.setAttribute('aria-checked', String(active));
    b.tabIndex = active ? 0 : -1;
  }
  syncPrepaymentTimingUI();
  for (const link of document.querySelectorAll<HTMLAnchorElement>('[data-country-preset]')) {
    if (link.dataset.countryPreset === mtgState.country) {
      link.setAttribute('aria-current', 'page');
    } else {
      link.removeAttribute('aria-current');
    }
  }
  const symbol = currencySymbol(mtgState.country);
  for (const el of getCurrencyEls()) el.textContent = symbol;
  for (const el of getTaxLabelEls()) el.textContent = region.propertyTaxLabel;
  for (const el of getFeesLabelEls()) el.textContent = region.feesLabel;
  for (const el of getDownLabelEls()) el.textContent = region.downPaymentLabel;
  for (const el of getAmortLabelEls()) el.textContent = region.amortizationLabel;
  for (const el of getTermLabelEls()) el.textContent = region.termLabel;
  for (const el of getInsLabelEls()) el.textContent = region.homeInsuranceLabel;

  const costsSub = mtgEl('costs-section-sub');
  if (costsSub) costsSub.textContent = region.costsSubLabel;

  const costsHint = mtgEl('costs-hint');
  if (costsHint) {
    if (mtgState.mode === 'purchase' && mtgState.country === 'CA') {
      costsHint.textContent =
        'Used to estimate monthly housing cost. CMHC default insurance is added to your loan automatically under 20% down.';
    } else if (mtgState.mode === 'purchase' && mtgState.country === 'US') {
      costsHint.textContent =
        'Used to estimate monthly housing cost. PMI applies under 20% down and cancels automatically at 78% LTV.';
    } else if (mtgState.mode === 'purchase' && mtgState.country === 'AU') {
      costsHint.textContent =
        'Used to estimate monthly housing cost. LMI is added to your loan under 20% deposit (set to 0% if waived).';
    } else {
      costsHint.textContent = 'Used only to estimate your total monthly housing cost.';
    }
  }

  const isCA = mtgState.country === 'CA';
  const heroToggleLabel = mtgEl('hero-toggle-label');
  if (heroToggleLabel) {
    heroToggleLabel.title = isCA
      ? 'TD Payment Increase / RBC Double-Up privilege'
      : 'Increase your regular payment up to 2× base';
  }
  const doubleBadge = mtgEl('hero-double-badge');
  if (doubleBadge) doubleBadge.textContent = isCA ? '2× Double-Up' : '2× Max';
  const chipDouble = mtgEl('chip-double');
  if (chipDouble) chipDouble.textContent = isCA ? 'Double-Up (2×)' : 'Double (2×)';

  const prepayCapHint = mtgEl('prepay-cap-hint');
  if (prepayCapHint) prepayCapHint.textContent = region.prepaymentCapCaveat;

  // Keep Ideas-to-Play-With currency labels synced immediately (even while collapsed)
  const currencyUnit = region.currency === 'GBP' ? 'pound' : 'dollar';
  const extraIdeaTitle = document.querySelector<HTMLElement>('.starter-card[data-idea="extra"] .starter-card-title');
  if (extraIdeaTitle) extraIdeaTitle.textContent = `The ${symbol}5-a-day effect`;
  const extraIdeaCopy = mtgEl('idea-copy-extra');
  if (extraIdeaCopy) {
    extraIdeaCopy.textContent = `Every extra ${currencyUnit} goes 100% straight to principal — shrinking every future month's interest like a snowball.`;
  }
  const starterGuide = mtgEl<HTMLDetailsElement>('starter-guide');
  if (starterGuide && !starterGuide.open) {
    const btnExtra = mtgEl<HTMLButtonElement>('btn-idea-extra');
    if (btnExtra) btnExtra.textContent = `Try +${mtgFormatMoney(MTG_IDEA_EXTRA_STEP, mtgState.country)}/mo`;
    const btnLump = mtgEl<HTMLButtonElement>('btn-idea-lump');
    if (btnLump) btnLump.textContent = `Try ${mtgFormatMoney(MTG_IDEA_LUMP_AMOUNT, mtgState.country)} lump sum`;
  }

  const hints: string[] = [];
  if (region.compoundingNote) {
    hints.push(region.compoundingNote);
  }
  if (mtgState.frequency.startsWith('accelerated')) {
    hints.push(
      'Accelerated = your monthly payment split in ' +
        (mtgState.frequency === 'accelerated-weekly' ? '4' : '2') +
        ', which adds roughly one extra monthly payment per year.'
    );
  }
  mtgEl('compounding-hint').textContent = hints.join(' ');
};

const mtgEscapeHtml = (s: string) =>
  s.replace(/[&<>"']/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[ch]!);

let mtgMilestoneHighlightTimer: ReturnType<typeof setTimeout> | undefined;
let mtgHighlightedRow: HTMLElement | null = null;

const setScheduleRovingRow = (targetRow: HTMLElement) => {
  const tbody = mtgEl('schedule-body');
  if (!tbody) return;
  const prev = tbody.querySelector<HTMLElement>('tr[tabindex="0"]');
  if (prev && prev !== targetRow) prev.setAttribute('tabindex', '-1');
  targetRow.setAttribute('tabindex', '0');
};

const mtgAnnounceSrNow = (text: string) => {
  clearTimeout(mtgSrAnnounceTimer);
  const sr = document.getElementById('sr-summary');
  if (sr) sr.textContent = text;
};

const jumpToBalanceChart = (
  period: number,
  options: {
    milestoneKey?: MtgMilestoneData['key'];
    label?: string;
    announcement?: string;
  } = {}
) => {
  if (!mtgChartsManager || !mtgLastAnalysis || !mtgLastAnalysis.plan.rows.length || !Number.isFinite(period) || period < 1) {
    return;
  }
  const ok = mtgChartsManager.highlightBalancePoint({
    period,
    milestoneKey: options.milestoneKey,
    label: options.label
  });
  if (ok && options.announcement) {
    mtgAnnounceSrNow(options.announcement);
  }
};

const activateScheduleRow = (row: HTMLTableRowElement, explicitChip: HTMLElement | null) => {
  if (!mtgLastAnalysis || !mtgLastAnalysis.plan.rows.length) return;
  const c = mtgLastAnalysis.inputs.country;

  if (explicitChip) {
    const chipPeriod = parseInt(explicitChip.dataset.period || '0', 10);
    const chipKey = explicitChip.dataset.milestone as MtgMilestoneData['key'] | undefined;
    if (chipPeriod > 0) {
      const ms = chipKey ? mtgLastMilestones.find((m) => m.key === chipKey) : undefined;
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

  const milestoneKey = row.dataset.milestone as MtgMilestoneData['key'] | undefined;
  if (milestoneKey) {
    const ms = mtgLastMilestones.find((m) => m.key === milestoneKey);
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
    const yrObj = mtgLastAnalysis.years.find((y) => y.year === yearNum);
    if (yrObj) {
      jumpToBalanceChart(period, {
        label: `Yr ${yrObj.year} (${yrObj.endDate.getFullYear()}) · ${formatCompactMoney(yrObj.endBalance, c)}`,
        announcement: `Highlighted Year ${yrObj.year} (${yrObj.endDate.getFullYear()}, balance ${mtgFormatMoney(
          yrObj.endBalance,
          c
        )}) on Balance over time chart.`
      });
      return;
    }
  }

  const planRow = mtgLastAnalysis.plan.rows[Math.min(mtgLastAnalysis.plan.rows.length - 1, period - 1)];
  if (planRow) {
    const dateStr = mtgFormatMonthYear(planRow.date, c);
    jumpToBalanceChart(period, {
      label: `${dateStr} (#${planRow.n}) · ${formatCompactMoney(planRow.balance, c)}`,
      announcement: `Highlighted payment #${planRow.n} (${dateStr}, balance ${mtgFormatMoney(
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
  if (mtgScheduleDirty && mtgLastAnalysis) {
    renderScheduleRows(mtgLastAnalysis, mtgLastMilestones);
    mtgScheduleDirty = false;
  }

  const isMonthly = mtgScheduleView === 'monthly';
  const targetRow = isMonthly
    ? document.getElementById(`schedule-row-month-${targetMonth}`)
    : document.getElementById(`schedule-row-year-${targetYear}`);

  if (targetRow) {
    setScheduleRovingRow(targetRow);
    clearTimeout(mtgMilestoneHighlightTimer);
    if (mtgHighlightedRow && mtgHighlightedRow !== targetRow) {
      mtgHighlightedRow.classList.remove('milestone-row-highlight');
    }
    targetRow.scrollIntoView({
      behavior: mtgPrefersReducedMotion() ? 'auto' : 'smooth',
      block: 'center'
    });
    targetRow.classList.remove('milestone-row-highlight');
    void targetRow.offsetWidth; // Force DOM reflow to re-trigger CSS pulse
    targetRow.classList.add('milestone-row-highlight');
    mtgHighlightedRow = targetRow;
    mtgMilestoneHighlightTimer = setTimeout(() => {
      targetRow.classList.remove('milestone-row-highlight');
      if (mtgHighlightedRow === targetRow) mtgHighlightedRow = null;
    }, 2400);
  }
};

const renderMilestonesShowcase = (milestones: MtgMilestoneData[]) => {
  const container = mtgEl('milestones-showcase');
  const wrap = mtgEl('milestones-showcase-wrap');
  const countEl = mtgEl('milestones-count');
  if (!container || !wrap) return;

  if (milestones.length === 0) {
    wrap.hidden = true;
    return;
  }
  wrap.hidden = false;
  if (countEl) {
    countEl.textContent = `${milestones.length} Landmark${milestones.length === 1 ? '' : 's'}`;
  }
  container.style.setProperty('--mtg-milestone-cols', String(Math.max(1, milestones.length)));
  container.dataset.cols = String(milestones.length);
  const isMonthly = mtgScheduleView === 'monthly';

  container.innerHTML = milestones
    .map(
      (m) => `
    <div class="milestone-card milestone-card-${m.key}" data-milestone="${m.key}" data-year="${m.year}" data-month="${m.monthIndex}">
      <div class="milestone-card-top">
        <span class="milestone-tag ${m.pillClass}">
          <span class="milestone-tag-glyph" aria-hidden="true">${m.icon}</span>
          <span class="milestone-tag-label">${mtgEscapeHtml(m.title)}</span>
        </span>
        <span class="milestone-card-target">${isMonthly ? `#${m.monthIndex}` : `Yr ${m.year}`}</span>
      </div>
      <div class="milestone-card-date">${mtgEscapeHtml(m.dateStr)}</div>
      <div class="milestone-card-metric">
        <span class="metric-main">${mtgEscapeHtml(m.mainMetric)}</span>
        <span class="metric-sub">${mtgEscapeHtml(m.subMetric)}</span>
      </div>
      <div class="milestone-card-desc" title="${mtgEscapeHtml(m.descText)}">${mtgEscapeHtml(m.descText)}</div>
      <div class="milestone-card-foot">
        <button type="button" class="milestone-foot-btn milestone-foot-schedule" data-milestone-action="schedule" aria-label="View ${mtgEscapeHtml(m.title)} (Year ${m.year}) in schedule">
          <span>Schedule</span>
          <span class="milestone-card-arrow" aria-hidden="true">↓</span>
        </button>
        <button type="button" class="milestone-foot-btn milestone-foot-chart" data-milestone-action="chart" aria-label="Highlight ${mtgEscapeHtml(m.title)} (${mtgEscapeHtml(m.dateStr)}) on Balance over time chart">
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
    ['chip-plus-10', Math.min(maxVal, mtgRound2(baseVal * 1.1))],
    ['chip-plus-25', Math.min(maxVal, mtgRound2(baseVal * 1.25))],
    ['chip-double', maxVal]
  ];
  for (const [id, target] of chips) {
    const el = mtgEl<HTMLButtonElement>(id);
    if (el) {
      const active = baseVal > 0 && Math.abs(currentVal - target) < 0.05;
      el.classList.toggle('active', active);
      el.setAttribute('aria-pressed', String(active));
    }
  }
};

// ---------- Pin & Compare rendering ----------

const mtgSetDeltaBadge = (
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
  const pinBtn = mtgEl('btn-pin');
  const pinText = mtgEl('btn-pin-text');
  const pinnedBar = mtgEl('pinned-bar');
  const heroDeltaRow = mtgEl('hero-delta-row');
  const isPinned = Boolean(mtgPinnedAnalysis && mtgPinnedAnalysis.loanAmount > 0);

  if (pinBtn) {
    pinBtn.classList.toggle('is-pinned', isPinned);
    pinBtn.setAttribute('aria-pressed', String(isPinned));
    pinBtn.title = isPinned ? 'Unpin Plan A comparison' : 'Pin current plan as Plan A to compare against changes';
  }
  if (pinText) {
    pinText.textContent = isPinned ? 'Pinned · Clear' : 'Pin to compare';
  }

  if (!isPinned || !mtgPinnedAnalysis || !hasLoan) {
    if (pinnedBar) pinnedBar.hidden = true;
    if (heroDeltaRow) heroDeltaRow.hidden = true;
    mtgSetDeltaBadge(mtgEl('delta-payment'), null, 'neutral');
    mtgSetDeltaBadge(mtgEl('delta-housing'), null, 'neutral');
    mtgSetDeltaBadge(mtgEl('delta-loan'), null, 'neutral');
    mtgSetDeltaBadge(mtgEl('delta-interest'), null, 'neutral');
    mtgSetDeltaBadge(mtgEl('delta-payoff'), null, 'neutral');
    return;
  }

  const p = mtgPinnedAnalysis;
  const c = a.inputs.country;
  const delta = compareAnalyses(a, p);

  if (pinnedBar) {
    pinnedBar.hidden = false;
    const metaEl = mtgEl('pinned-bar-meta');
    if (metaEl) {
      const countryPrefix = p.inputs.country !== c ? `${p.inputs.country} · ` : '';
      metaEl.textContent = `(${countryPrefix}${formatCompactMoney(p.loanAmount, p.inputs.country)} · ${p.inputs.annualRate}% · ${p.inputs.amortizationYears}y)`;
    }
  }

  const samePlan =
    delta.sameCurrency &&
    Math.abs(delta.monthlyPaymentDelta) < 0.5 &&
    Math.abs(delta.monthlyHousingDelta) < 0.5 &&
    Math.abs(delta.loanDelta) < 1 &&
    Math.abs(delta.interestDelta) < 1 &&
    delta.monthsDelta === 0;

  if (heroDeltaRow) heroDeltaRow.hidden = false;
  if (!delta.sameCurrency) {
    mtgSetDeltaBadge(
      mtgEl('delta-payment'),
      `Different currency (${MTG_REGIONS[p.inputs.country].currency} vs ${MTG_REGIONS[c].currency})`,
      'neutral'
    );
    mtgSetDeltaBadge(mtgEl('delta-housing'), null, 'neutral');
    mtgSetDeltaBadge(mtgEl('delta-loan'), null, 'neutral');
    mtgSetDeltaBadge(mtgEl('delta-interest'), null, 'neutral');
    if (delta.monthsDelta !== 0) {
      mtgSetDeltaBadge(
        mtgEl('delta-payoff'),
        `${mtgFormatDuration(Math.abs(delta.monthsDelta))} ${delta.monthsDelta < 0 ? 'sooner' : 'later'}`,
        delta.monthsDelta < 0 ? 'better' : 'worse'
      );
    } else {
      mtgSetDeltaBadge(mtgEl('delta-payoff'), null, 'neutral');
    }
    return;
  }
  if (samePlan) {
    mtgSetDeltaBadge(mtgEl('delta-payment'), 'Matches Plan A — adjust any input to compare', 'neutral');
    mtgSetDeltaBadge(mtgEl('delta-housing'), null, 'neutral');
    mtgSetDeltaBadge(mtgEl('delta-loan'), null, 'neutral');
    mtgSetDeltaBadge(mtgEl('delta-interest'), null, 'neutral');
    mtgSetDeltaBadge(mtgEl('delta-payoff'), null, 'neutral');
    return;
  }

  if (Math.abs(delta.monthlyPaymentDelta) >= 0.5) {
    mtgSetDeltaBadge(
      mtgEl('delta-payment'),
      mtgFormatSignedMoney(delta.monthlyPaymentDelta, c, false, '/mo'),
      delta.monthlyPaymentDelta < 0 ? 'better' : 'worse'
    );
  } else {
    mtgSetDeltaBadge(mtgEl('delta-payment'), 'Same payment/mo', 'neutral');
  }

  if (delta.hasHousingCostDiff && Math.abs(delta.monthlyHousingDelta) >= 1) {
    mtgSetDeltaBadge(
      mtgEl('delta-housing'),
      `${mtgFormatSignedMoney(delta.monthlyHousingDelta, c, false, '/mo')} all-in`,
      delta.monthlyHousingDelta < 0 ? 'better' : 'worse'
    );
  } else {
    mtgSetDeltaBadge(mtgEl('delta-housing'), null, 'neutral');
  }

  if (Math.abs(delta.loanDelta) >= 1) {
    mtgSetDeltaBadge(
      mtgEl('delta-loan'),
      `${mtgFormatSignedMoney(delta.loanDelta, c)} vs. Plan A`,
      delta.loanDelta < 0 ? 'better' : 'worse'
    );
  } else {
    mtgSetDeltaBadge(mtgEl('delta-loan'), null, 'neutral');
  }

  if (Math.abs(delta.interestDelta) >= 1) {
    mtgSetDeltaBadge(
      mtgEl('delta-interest'),
      `${mtgFormatSignedMoney(delta.interestDelta, c)} interest`,
      delta.interestDelta < 0 ? 'better' : 'worse'
    );
  } else {
    mtgSetDeltaBadge(mtgEl('delta-interest'), null, 'neutral');
  }

  if (delta.monthsDelta !== 0) {
    mtgSetDeltaBadge(
      mtgEl('delta-payoff'),
      `${mtgFormatDuration(Math.abs(delta.monthsDelta))} ${delta.monthsDelta < 0 ? 'sooner' : 'later'}`,
      delta.monthsDelta < 0 ? 'better' : 'worse'
    );
  } else {
    mtgSetDeltaBadge(mtgEl('delta-payoff'), null, 'neutral');
  }
};

// ---------- Renewal Rate Stress-Test rendering ----------

const activeRenewalRate = (a: Analysis): number => {
  if (mtgRenewalShockOffset !== null) {
    return mtgClamp(mtgRound2(a.inputs.annualRate + mtgRenewalShockOffset), 0, 30);
  }
  return mtgClamp(mtgCustomRenewalRate ?? a.inputs.annualRate + 1, 0, 30);
};

const renderRenewalCard = (a: Analysis, hasLoan: boolean) => {
  const card = mtgEl('renewal-card');
  if (!card) return;

  const rate = activeRenewalRate(a);
  const res = hasLoan ? computeRenewalStressTest(a, rate, 250) : null;
  mtgLastRenewalResult = res;

  if (!res) {
    card.hidden = true;
    card.setAttribute('aria-hidden', 'true');
    card.setAttribute('inert', '');
    card.inert = true;
    const cushionEl = mtgEl('out-renewal-cushion');
    if (cushionEl) {
      cushionEl.hidden = true;
      cushionEl.textContent = '';
    }
    mtgEl('renewal-meta').textContent = '';
    mtgEl('out-renewal-balance').textContent = '—';
    mtgEl('out-renewal-payment').textContent = '—';
    mtgEl('out-renewal-delta').textContent = '—';
    return;
  }

  card.hidden = false;
  card.removeAttribute('aria-hidden');
  card.removeAttribute('inert');
  card.inert = false;
  const c = a.inputs.country;
  const money = (x: number, cents = false) => mtgFormatMoney(x, c, cents);
  const freqNoun = MTG_FREQUENCIES[a.inputs.frequency].noun;

  const paidOffAtTerm =
    res.paidOffBeforeRenewal && a.plan.numPayments === res.termYears * a.plan.periodsPerYear;
  const remUnit = res.remainingAmortYears === 1 ? 'yr' : 'yrs';
  mtgEl('renewal-title').textContent = `Year-${res.termYears} ${MTG_REGIONS[c].renewalTitleNoun} Stress-Test`;
  mtgEl('renewal-meta').textContent = res.paidOffBeforeRenewal
    ? paidOffAtTerm
      ? `Paid off at Year ${res.termYears}`
      : `Retired before Year ${res.termYears}`
    : `${mtgFormatMonthYear(res.renewalDate, c)} · ${res.remainingAmortYears} ${remUnit} remaining`;

  for (const pill of getRenewalShockPills()) {
    const shockVal = parseFloat(pill.dataset.shock || '0');
    pill.classList.toggle('active', mtgRenewalShockOffset !== null && Math.abs(mtgRenewalShockOffset - shockVal) < 1e-6);
  }

  const rateInput = mtgEl<HTMLInputElement>('in-renewal-rate');
  if (rateInput) {
    mtgSetField(rateInput, fmtNum(res.renewalRate), false);
  }

  mtgEl('out-renewal-balance').textContent = money(res.planBalanceAtTerm);
  mtgEl('out-renewal-rate-label').textContent = `At ${res.renewalRate.toFixed(2)}%`;

  const deltaEl = mtgEl('out-renewal-delta');
  deltaEl.classList.remove('delta-up', 'delta-down');

  if (res.paidOffBeforeRenewal) {
    mtgEl('out-renewal-payment').textContent = money(0);
    deltaEl.textContent = 'Paid off!';
    deltaEl.classList.add('delta-down');
  } else {
    mtgEl('out-renewal-payment').textContent =
      a.inputs.frequency === 'monthly'
        ? `${money(res.renewalPayment)}/mo`
        : `${money(res.renewalPayment)} ${freqNoun}`;
    if (Math.abs(res.monthlyDelta) < 1) {
      deltaEl.textContent = 'No change';
    } else {
      deltaEl.textContent = mtgFormatSignedMoney(res.monthlyDelta, c, false, '/mo');
      deltaEl.classList.add(res.monthlyDelta > 0 ? 'delta-up' : 'delta-down');
    }
  }

  const cushionEl = mtgEl('out-renewal-cushion');
  if (cushionEl) {
    if (res.paidOffBeforeRenewal) {
      cushionEl.hidden = false;
      const clearWhen = paidOffAtTerm ? `by the end of Year ${res.termYears}` : `before Year ${res.termYears}`;
      cushionEl.innerHTML = `<strong>Prepayment Renewal Cushion:</strong> Your current plan clears the entire loan ${clearWhen}, eliminating renewal rate risk altogether.`;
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
  const start = mtgParseDate(a.inputs.startDate);
  const targetDate = mtgAddMonthsClamped(start, Math.max(0, mtgGoalTargetMonths - 1));
  const yearsVal = Math.round((mtgGoalTargetMonths / 12) * 10) / 10;

  mtgSetField(mtgEl<HTMLInputElement>('in-goal-years'), fmtNum(yearsVal), false);
  const monthSel = mtgEl<HTMLSelectElement>('in-goal-month');
  const yearIn = mtgEl<HTMLInputElement>('in-goal-year');
  if (monthSel && document.activeElement !== monthSel) {
    monthSel.value = String(targetDate.getMonth());
  }
  if (yearIn) {
    mtgSetField(yearIn, String(targetDate.getFullYear()), false);
  }

  for (const pill of getGoalPresetPills()) {
    const py = parseInt(pill.dataset.goalYears || '0', 10);
    pill.classList.toggle('active', Math.abs(mtgGoalTargetMonths - py * 12) <= 1);
  }
};

const mtgRenderGoalSeeker = (a: Analysis, hasLoan: boolean) => {
  const card = mtgEl('goal-seeker-card');
  const statCard = mtgEl('stat-payoff-card');
  if (!card) return;

  const visible = mtgGoalSeekerOpen && hasLoan;
  card.hidden = !visible;
  if (statCard) {
    statCard.classList.toggle('is-open', visible);
    statCard.setAttribute('aria-expanded', String(visible));
  }
  if (!visible) {
    mtgLastGoalResult = null;
    return;
  }

  syncGoalInputs(a);
  const res = solveExtraForTarget(a, mtgGoalTargetMonths);
  mtgLastGoalResult = res;

  const textEl = mtgEl('goal-result-text');
  const applyBtn = mtgEl<HTMLButtonElement>('btn-goal-apply');
  if (!res || !textEl || !applyBtn) return;

  const c = a.inputs.country;
  const money = (x: number) => mtgFormatMoney(x, c);
  const targetStr = mtgFormatMonthYear(res.projectedPayoffDate, c);
  const capWarn = res.exceedsCap
    ? `<span class="goal-warn">⚠ Exceeds typical regional penalty-free annual prepayment limit — verify with your lender.</span>`
    : '';

  if (!res.targetReachable) {
    textEl.innerHTML = `Target exceeds the maximum monthly extra limit — even <strong>+${money(
      res.requiredExtraMonthly
    )}/mo</strong> finishes in <strong>${targetStr}</strong>.${capWarn}`;
    applyBtn.disabled = true;
    applyBtn.textContent = 'Target unreachable';
  } else if (res.alreadyOnTrack && Math.abs(res.requiredExtraMonthly - a.inputs.extraMonthly) < 1) {
    textEl.innerHTML = `You're already on track to be mortgage-free by <strong>${mtgFormatMonthYear(
      a.plan.payoffDate,
      c
    )}</strong> (${mtgFormatDuration(scheduleMonths(a.plan))}).`;
    applyBtn.disabled = true;
    applyBtn.textContent = 'Target met';
  } else if (res.alreadyMetWithoutExtra) {
    textEl.innerHTML = `Your loan already pays off by <strong>${targetStr}</strong> with <strong>${money(
      0
    )}/mo</strong> extra.`;
    applyBtn.disabled = a.inputs.extraMonthly <= 0;
    applyBtn.textContent = `Set extra to ${money(0)}/mo`;
  } else if (res.alreadyOnTrack) {
    const currentPayoffStr = mtgFormatMonthYear(a.plan.payoffDate, c);
    if (currentPayoffStr === targetStr) {
      textEl.innerHTML = `Your current plan already pays off in <strong>${targetStr}</strong> (as little as <strong>${money(
        res.requiredExtraMonthly
      )}/mo</strong> extra hits the same month).${capWarn}`;
    } else {
      textEl.innerHTML = `Your current plan finishes earlier (${currentPayoffStr}). To hit <strong>${targetStr}</strong>, you'd need <strong>${money(
        res.requiredExtraMonthly
      )}/mo</strong> extra.${capWarn}`;
    }
    applyBtn.disabled = false;
    applyBtn.textContent = `Set ${money(res.requiredExtraMonthly)}/mo`;
  } else {
    const deltaPart =
      a.inputs.extraMonthly > 0
        ? ` (${mtgFormatSignedMoney(res.deltaExtraMonthly, c)}/mo vs. current)`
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

const renderScheduleRows = (a: Analysis, milestones: MtgMilestoneData[]) => {
  const inp = a.inputs;
  const c = inp.country;
  const money = (x: number, cents = false) => mtgFormatMoney(x, c, cents);
  const { plan } = a;
  const isMonthly = mtgScheduleView === 'monthly';
  const includeDay = plan.periodsPerYear > 12;

  // Pre-index milestones in O(M) so row lookups are O(1) instead of O(N * M)
  const milestoneMap = new Map<number, MtgMilestoneData[]>();
  for (const ms of milestones) {
    const idx = isMonthly ? ms.monthIndex : ms.year;
    let bucket = milestoneMap.get(idx);
    if (!bucket) {
      bucket = [];
      milestoneMap.set(idx, bucket);
    }
    bucket.push(ms);
  }

  const renderBadges = (matching: MtgMilestoneData[] | undefined) =>
    matching
      ? matching
          .map(
            (ms) =>
              `<button type="button" class="milestone-chip-link" data-milestone="${ms.key}" data-period="${ms.monthIndex}" title="Highlight ${mtgEscapeHtml(
                ms.title
              )} on Balance chart" aria-label="Highlight ${mtgEscapeHtml(ms.title)} on Balance chart">${ms.badgeDesktop}</button>`
          )
          .join('')
      : '';
  const renderPips = (matching: MtgMilestoneData[] | undefined) =>
    matching
      ? matching
          .map(
            (ms) =>
              `<button type="button" class="milestone-chip-link" data-milestone="${ms.key}" data-period="${ms.monthIndex}" title="Highlight ${mtgEscapeHtml(
                ms.title
              )} on Balance chart" aria-label="Highlight ${mtgEscapeHtml(ms.title)} on Balance chart">${ms.pipMobile}</button>`
          )
          .join('')
      : '';

  mtgEl('schedule-body').innerHTML = isMonthly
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
          return `<tr class="${rowClass}" id="schedule-row-month-${r.n}" data-period="${r.n}"${milestoneAttr} tabindex="${idx === 0 ? '0' : '-1'}" title="${mtgEscapeHtml(rowTitle)}" aria-label="${mtgEscapeHtml(`${rowTitle}, balance ${money(r.balance, false)}`)}">
            <td class="col-num">${r.n}</td>
            <td class="col-date">${m} <span class="date-yr-full">${y}</span><span class="date-yr-short" aria-hidden="true">'${y2}</span>${badges ? `<span class="milestone-badge-desktop">${badges}</span>` : ''}${pips ? `<span class="milestone-pip-mobile">${pips}</span>` : ''}</td>
            <td class="col-payment">${money(r.scheduled + r.extra, false)}</td>
            <td class="col-interest">${money(r.interest, false)}</td>
            <td class="col-principal">${money(r.principal, false)}</td>
            <td class="col-extra">${r.extra >= 0.5 ? money(r.extra, false) : r.extra >= 0.005 ? money(r.extra, true) : '—'}</td>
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

          return `<tr class="${rowClass}" id="schedule-row-year-${y.year}" data-period="${targetPeriod}" data-year="${y.year}"${milestoneAttr} tabindex="${idx === 0 ? '0' : '-1'}" title="${mtgEscapeHtml(rowTitle)}" aria-label="${mtgEscapeHtml(`${rowTitle}, balance ${money(y.endBalance)}`)}">
            <td class="col-year">
              <span class="year-num">${y.year}</span>
              <span class="year-date muted"><span class="date-yr-full">${y.endDate.getFullYear()}</span><span class="date-yr-short" aria-hidden="true">'${y2}</span></span>
              ${badges ? `<span class="milestone-badge-desktop">${badges}</span>` : ''}
              ${pips ? `<span class="milestone-pip-mobile">${pips}</span>` : ''}
            </td>
            <td class="col-interest">${money(y.interest)}</td>
            <td class="col-principal">${money(y.principal)}</td>
            <td class="col-extra">${y.extra >= 0.5 ? money(y.extra) : y.extra >= 0.005 ? money(y.extra, true) : '—'}</td>
            <td class="col-balance">${money(y.endBalance)}</td>
          </tr>`;
        })
        .join('');
};

// ---------- Beginner-Friendly Interactive Guide ("Ideas to Play With") ----------

const MTG_IDEA_EXTRA_STEP = 150;
const MTG_IDEA_LUMP_AMOUNT = 10_000;
const MTG_IDEA_RATE_CUT = 0.5;

type StarterIdeaId = 'extra' | 'biweekly' | 'lump' | 'rate';

type ExtraUndoEntry = { delta: number; resultExtra: number };
type BiweeklyUndoEntry = { prevFrequency: Frequency };
type LumpUndoEntry =
  | { kind: 'primary'; prevAmount: number; prevDate: string; appliedAmount: number; appliedDate: string }
  | { kind: 'additional'; amount: number; date: string; expectedAdditionalLen: number };
type RateUndoEntry = { cut: number; resultRate: number };

const mtgIdeaUndo: {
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
  if (mtgHydratedFromUrl) return;
  try {
    const hasAny =
      mtgIdeaUndo.extra.length > 0 ||
      mtgIdeaUndo.biweekly.length > 0 ||
      mtgIdeaUndo.lump.length > 0 ||
      mtgIdeaUndo.rate.length > 0;
    if (hasAny) {
      localStorage.setItem(MTG_IDEA_UNDO_KEY, JSON.stringify(mtgIdeaUndo));
    } else {
      localStorage.removeItem(MTG_IDEA_UNDO_KEY);
    }
  } catch {
    /* storage unavailable */
  }
};

const loadIdeaUndoStacks = () => {
  if (mtgHydratedFromUrl) return;
  try {
    const raw = localStorage.getItem(MTG_IDEA_UNDO_KEY);
    if (!raw) return;
    const parsed = JSON.parse(raw) as Partial<typeof mtgIdeaUndo> | null;
    if (!parsed || typeof parsed !== 'object') return;
    if (Array.isArray(parsed.extra)) {
      mtgIdeaUndo.extra = parsed.extra.filter(
        (e): e is ExtraUndoEntry =>
          Boolean(e) && typeof e.delta === 'number' && typeof e.resultExtra === 'number'
      );
    }
    if (Array.isArray(parsed.biweekly)) {
      mtgIdeaUndo.biweekly = parsed.biweekly.filter(
        (e): e is BiweeklyUndoEntry =>
          Boolean(e) &&
          typeof e.prevFrequency === 'string' &&
          Object.prototype.hasOwnProperty.call(MTG_FREQUENCIES, e.prevFrequency)
      );
    }
    if (Array.isArray(parsed.lump)) {
      mtgIdeaUndo.lump = parsed.lump.filter((e): e is LumpUndoEntry => {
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
      mtgIdeaUndo.rate = parsed.rate.filter(
        (e): e is RateUndoEntry => Boolean(e) && typeof e.cut === 'number' && typeof e.resultRate === 'number'
      );
    }
  } catch {
    /* ignore corrupt storage */
  }
};

const clearIdeaUndoStacks = () => {
  mtgIdeaUndo.extra.length = 0;
  mtgIdeaUndo.biweekly.length = 0;
  mtgIdeaUndo.lump.length = 0;
  mtgIdeaUndo.rate.length = 0;
  saveIdeaUndoStacks();
};

const pruneIdeaUndoStacks = (inp: MortgageInputs) => {
  let changed = false;
  const extraTop = mtgIdeaUndo.extra[mtgIdeaUndo.extra.length - 1];
  if (extraTop && (inp.extraMonthly <= 0 || Math.abs(inp.extraMonthly - extraTop.resultExtra) > 0.01)) {
    mtgIdeaUndo.extra.length = 0;
    changed = true;
  }

  if (mtgIdeaUndo.biweekly.length > 0 && inp.frequency !== 'accelerated-bi-weekly') {
    mtgIdeaUndo.biweekly.length = 0;
    changed = true;
  }

  while (mtgIdeaUndo.lump.length > 0) {
    const top = mtgIdeaUndo.lump[mtgIdeaUndo.lump.length - 1]!;
    if (top.kind === 'additional') {
      const hasMatch =
        inp.additionalLumpSums.length === top.expectedAdditionalLen &&
        inp.additionalLumpSums.some(
          (entry) => Math.abs(entry.amount - top.amount) < 0.01 && entry.date === top.date
        );
      if (hasMatch) break;
      mtgIdeaUndo.lump.pop();
      changed = true;
    } else {
      const primaryMatches =
        Math.abs(inp.oneTimeLumpSum - top.appliedAmount) < 0.01 && inp.oneTimeLumpSumDate === top.appliedDate;
      if (primaryMatches) break;
      mtgIdeaUndo.lump.pop();
      changed = true;
    }
  }

  const rateTop = mtgIdeaUndo.rate[mtgIdeaUndo.rate.length - 1];
  if (rateTop && Math.abs(inp.annualRate - rateTop.resultRate) > 0.001) {
    mtgIdeaUndo.rate.length = 0;
    changed = true;
  }

  if (changed) saveIdeaUndoStacks();
};

const syncStarterCardUndoState = (guide: HTMLElement, id: StarterIdeaId, count: number, isComplete: boolean) => {
  const card = guide.querySelector<HTMLElement>(`.starter-card[data-idea="${id}"]`);
  const undoBtn = mtgEl<HTMLButtonElement>(`btn-idea-undo-${id}`);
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
  const guide = mtgEl<HTMLDetailsElement>('starter-guide');
  if (!guide || !guide.open) return;

  const inp = a.inputs;
  const c = inp.country;
  const sym = currencySymbol(c);
  const money = (x: number) => mtgFormatMoney(x, c);

  const extraCardTitle = guide.querySelector<HTMLElement>('[data-idea="extra"] .starter-card-title');
  if (extraCardTitle) extraCardTitle.textContent = `The ${sym}5-a-day effect`;
  const extraCardCopy = mtgEl('idea-copy-extra');
  if (extraCardCopy) {
    const unit = MTG_REGIONS[c].currency === 'GBP' ? 'pound' : 'dollar';
    extraCardCopy.textContent = `Every extra ${unit} goes 100% straight to principal — shrinking every future month's interest like a snowball.`;
  }

  const btnExtra = mtgEl<HTMLButtonElement>('btn-idea-extra');
  const btnBiweekly = mtgEl<HTMLButtonElement>('btn-idea-biweekly');
  const btnLump = mtgEl<HTMLButtonElement>('btn-idea-lump');
  const btnRate = mtgEl<HTMLButtonElement>('btn-idea-rate');
  const impExtra = mtgEl('idea-impact-extra');
  const impBiweekly = mtgEl('idea-impact-biweekly');
  const impLump = mtgEl('idea-impact-lump');
  const impRate = mtgEl('idea-impact-rate');
  const btnPinIdea = mtgEl<HTMLButtonElement>('btn-idea-pin');
  if (btnPinIdea) {
    btnPinIdea.textContent = mtgPinnedState ? 'Clear pinned Plan A' : 'Pin Plan A to compare side-by-side';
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
    compounding: MTG_REGIONS[c].compounding,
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
    offsetBalance: MTG_REGIONS[c].supportsOffset ? inp.offsetBalance : 0,
    paymentIncrease: a.paymentIncrease
  };

  const curMonths = scheduleMonths(a.plan);
  const formatImpact = (sim: ReturnType<typeof simulateScheduleSummary>): string => {
    const savedInt = mtgRound2(Math.max(0, a.plan.totalInterest - sim.totalInterest));
    const savedMos = Math.max(0, Math.round(curMonths - scheduleMonths(sim)));
    if (savedInt >= 1 && savedMos > 0) return `Saves ${money(savedInt)} · ${mtgFormatDuration(savedMos)}`;
    if (savedInt >= 1) return `Saves ${money(savedInt)}`;
    if (savedMos > 0) return `${mtgFormatDuration(savedMos)} sooner`;
    return '';
  };

  // 1. +$150/mo extra
  if (btnExtra && impExtra) {
    const sim = simulateScheduleSummary({ ...baseSim, extraMonthly: inp.extraMonthly + MTG_IDEA_EXTRA_STEP });
    impExtra.textContent = formatImpact(sim);
    btnExtra.textContent = `Try +${money(MTG_IDEA_EXTRA_STEP)}/mo`;
    btnExtra.disabled = false;
    btnExtra.classList.remove('is-active');
    syncStarterCardUndoState(guide, 'extra', mtgIdeaUndo.extra.length, false);
  }

  const scaledPaymentIncreaseFor = (patch: Partial<MortgageInputs>): number => {
    if (!inp.paymentIncreaseEnabled || a.paymentIncrease <= 0) return 0;
    const prelim = computeBasePayment({ ...inp, ...patch });
    if (prelim.basePayment <= 0) return 0;
    const scaledCustom = mtgRound2(
      mtgClamp(prelim.basePayment * mtgPaymentIncreaseRatio, prelim.basePayment, prelim.maxPayment)
    );
    return mtgRound2(Math.max(0, scaledCustom - prelim.basePayment));
  };

  // 2. Accelerated bi-weekly
  if (btnBiweekly && impBiweekly) {
    if (inp.frequency === 'accelerated-bi-weekly') {
      impBiweekly.textContent = 'Active on your plan';
      btnBiweekly.textContent = '✓ Active';
      btnBiweekly.disabled = true;
      btnBiweekly.classList.add('is-active');
      syncStarterCardUndoState(guide, 'biweekly', mtgIdeaUndo.biweekly.length, true);
    } else if (inp.frequency === 'accelerated-weekly') {
      impBiweekly.textContent = 'Faster schedule active (accel. weekly)';
      btnBiweekly.textContent = '✓ Faster active';
      btnBiweekly.disabled = true;
      btnBiweekly.classList.add('is-active');
      syncStarterCardUndoState(guide, 'biweekly', mtgIdeaUndo.biweekly.length, true);
    } else {
      const sim = simulateScheduleSummary({
        ...baseSim,
        frequency: 'accelerated-bi-weekly',
        paymentIncrease: scaledPaymentIncreaseFor({ frequency: 'accelerated-bi-weekly' })
      });
      impBiweekly.textContent = formatImpact(sim);
      btnBiweekly.textContent = 'Try accel. bi-weekly';
      btnBiweekly.disabled = false;
      btnBiweekly.classList.remove('is-active');
      syncStarterCardUndoState(guide, 'biweekly', mtgIdeaUndo.biweekly.length, false);
    }
  }

  // 3. $10,000 lump sum (primary if empty, else appended via additionalLumpSums)
  if (btnLump && impLump) {
    const canAddExtraLump = inp.oneTimeLumpSum <= 0 || inp.additionalLumpSums.length < MTG_MAX_ADDITIONAL_LUMP_SUMS;
    if (!canAddExtraLump) {
      impLump.textContent = '';
      btnLump.textContent = 'Lump sum list full';
      btnLump.disabled = true;
      btnLump.classList.remove('is-active');
      syncStarterCardUndoState(guide, 'lump', mtgIdeaUndo.lump.length, true);
    } else {
      const sim =
        inp.oneTimeLumpSum <= 0
          ? simulateScheduleSummary({ ...baseSim, oneTimeLumpSum: MTG_IDEA_LUMP_AMOUNT, oneTimeLumpSumDate: inp.startDate })
          : simulateScheduleSummary({
              ...baseSim,
              additionalLumpSums: [...inp.additionalLumpSums, { amount: MTG_IDEA_LUMP_AMOUNT, date: inp.startDate }]
            });
      impLump.textContent = formatImpact(sim);
      btnLump.textContent =
        inp.oneTimeLumpSum <= 0
          ? `Try ${money(MTG_IDEA_LUMP_AMOUNT)} lump sum`
          : mtgIdeaUndo.lump.length > 0
            ? `+${money(MTG_IDEA_LUMP_AMOUNT)} more`
            : `Add ${money(MTG_IDEA_LUMP_AMOUNT)} lump sum`;
      btnLump.disabled = false;
      btnLump.classList.remove('is-active');
      syncStarterCardUndoState(guide, 'lump', mtgIdeaUndo.lump.length, false);
    }
  }

  // 4. -0.50% rate
  if (btnRate && impRate) {
    if (inp.annualRate <= 0.0001) {
      impRate.textContent = 'Already at 0%';
      btnRate.textContent = 'Rate at minimum';
      btnRate.disabled = true;
      btnRate.classList.remove('is-active');
      syncStarterCardUndoState(guide, 'rate', mtgIdeaUndo.rate.length, true);
    } else {
      const cut = Math.min(MTG_IDEA_RATE_CUT, mtgRound2(inp.annualRate));
      const nextRate = mtgRound2(Math.max(0, inp.annualRate - cut));
      const sim = simulateScheduleSummary({
        ...baseSim,
        annualRate: nextRate,
        paymentIncrease: scaledPaymentIncreaseFor({ annualRate: nextRate })
      });
      impRate.textContent = formatImpact(sim);
      btnRate.textContent = `Try −${cut.toFixed(2)}% rate`;
      btnRate.disabled = false;
      btnRate.classList.remove('is-active');
      syncStarterCardUndoState(guide, 'rate', mtgIdeaUndo.rate.length, false);
    }
  }
};

// ---------- Screen-reader summary announcer ----------

const scheduleSrAnnouncement = (a: Analysis, hasLoan: boolean) => {
  clearTimeout(mtgSrAnnounceTimer);
  mtgSrAnnounceTimer = setTimeout(() => {
    const el = document.getElementById('sr-summary');
    if (!el) return;
    const c = a.inputs.country;
    if (!hasLoan) {
      el.textContent = 'Enter a loan amount to calculate your mortgage.';
      return;
    }
    const freqNoun = MTG_FREQUENCIES[a.inputs.frequency].noun;
    el.textContent = `Mortgage payment ${mtgFormatMoney(a.plan.regularPayment, c, true)} ${freqNoun}. Total interest ${mtgFormatMoney(
      a.plan.totalInterest,
      c
    )}. Mortgage-free ${mtgFormatMonthYear(a.plan.payoffDate, c)}.`;
  }, 400);
};

// ---------- rendering ----------

const mtgRender = (forceInputs = false) => {
  syncVisibility();
  syncLumpSumUI(forceInputs);
  const a = analyzeMortgage(mtgState);
  mtgLastAnalysis = a;
  const inp = a.inputs;
  const c = inp.country;
  const money = (x: number, cents = false) => mtgFormatMoney(x, c, cents);
  const { plan } = a;

  const hasLoan = a.loanAmount > 0 && plan.numPayments > 0;

  // Sync dynamic hairline sliders (freeze max during active drag to prevent runaway Safari/Chrome feedback loop)
  const computedExtraMax = Math.max(
    2000,
    Math.ceil(Math.max(a.monthlyEquivalent * 1.25, inp.extraMonthly * 1.5) / 500) * 500
  );
  const extraSliderMax = mtgIsDraggingExtraSlider ? mtgFrozenExtraSliderMax : computedExtraMax;
  syncSlider(mtgEl<HTMLInputElement>('slider-extra'), inp.extraMonthly, 0, extraSliderMax, mtgIsDraggingExtraSlider);
  syncSlider(mtgEl<HTMLInputElement>('slider-rate'), inp.annualRate, 1, 12);
  syncTermPills();

  // LTV / LVR Badge
  const region = MTG_REGIONS[c];
  const ltvBadge = mtgEl('ltv-badge');
  if (ltvBadge) {
    if (inp.mode === 'purchase' && inp.homePrice > 0) {
      const ltv = ((inp.homePrice - inp.downPayment) / inp.homePrice) * 100;
      const ratioLabel = region.ltvLabel;
      let status = c === 'AU' || c === 'NZ' ? 'Standard' : 'Conventional';
      const minDownCA = c === 'CA' ? canadianMinimumDown(inp.homePrice) : 0;
      const minDownTolCA = Math.min(0.5, minDownCA * 0.01);
      if (ltv > 80 + 1e-7) {
        if (c === 'CA' && inp.downPayment + minDownTolCA < minDownCA) status = 'Below Min Down';
        else if (a.insurance.kind === 'cmhc') status = 'Insured (CMHC)';
        else if (a.insurance.kind === 'pmi') status = 'PMI Required';
        else if (a.insurance.kind === 'lmi') status = 'LMI Required';
        else if (c === 'NZ') status = 'Low Equity (LEM)';
        else status = c === 'AU' ? 'High LVR' : 'High LTV';
      }
      ltvBadge.textContent = `${ltv.toFixed(1)}% ${ratioLabel} · ${status}`;
    } else {
      ltvBadge.textContent = '';
    }
  }

  // Live CMHC readout field in Other Housing Costs (Canada purchase mode)
  const cmhcField = mtgEl<HTMLInputElement>('out-cmhc-field');
  if (cmhcField && c === 'CA' && inp.mode === 'purchase') {
    const minDownCA = canadianMinimumDown(inp.homePrice);
    const minDownTolCA = Math.min(0.5, minDownCA * 0.01);
    if (a.insurance.kind === 'cmhc' && a.insurance.premium > 0) {
      cmhcField.value = `${(a.insurance.premiumRate * 100).toFixed(2)}% · +${money(a.insurance.premium)}`;
    } else if (inp.homePrice >= MTG_CMHC_MAX_PRICE && inp.downPayment + minDownTolCA < inp.homePrice * 0.2) {
      cmhcField.value = 'Min. 20% down ($1.5M+)';
    } else if (inp.homePrice > 0 && inp.downPayment + minDownTolCA < minDownCA) {
      cmhcField.value = 'Below min. down';
    } else {
      cmhcField.value = '0% · Not required';
    }
  }

  // Hero
  const enabled = Boolean(inp.paymentIncreaseEnabled);
  const toggleEl = mtgEl<HTMLInputElement>('toggle-payment-increase');
  if (toggleEl) {
    if (toggleEl.checked !== enabled) toggleEl.checked = enabled;
    toggleEl.disabled = !hasLoan;
    toggleEl.setAttribute('aria-checked', String(enabled));
  }

  const staticDisplay = mtgEl('hero-display-static');
  const inputWrap = mtgEl('hero-input-wrap');
  const increaseBar = mtgEl('hero-increase-bar');
  const outFreq = mtgEl('out-frequency');
  const outFreqEditable = mtgEl('out-frequency-editable');

  const freqNoun = MTG_FREQUENCIES[inp.frequency].noun;
  if (outFreq) outFreq.textContent = freqNoun;
  if (outFreqEditable) outFreqEditable.textContent = freqNoun;

  const showEditable = enabled && hasLoan;
  if (staticDisplay) staticDisplay.hidden = showEditable;
  if (inputWrap) inputWrap.hidden = !showEditable;
  if (increaseBar) increaseBar.hidden = !showEditable;

  if (hasLoan) {
    mtgEl('out-payment').textContent = money(plan.regularPayment, true);
    if (showEditable) {
      const customInput = mtgEl<HTMLInputElement>('in-payment-increase');
      const currentVal =
        inp.customPayment && inp.customPayment >= a.basePayment
          ? mtgRound2(mtgClamp(inp.customPayment, a.basePayment, a.maxPayment))
          : a.basePayment;
      if (customInput) {
        mtgSetField(customInput, mtgFormatCurrencyInput(currentVal, 2), forceInputs);
      }
      mtgEl('hero-min-payment').textContent = money(a.basePayment, true);
      mtgEl('hero-max-payment').textContent = money(a.maxPayment, true);
      syncHeroChips(currentVal, a.basePayment, a.maxPayment);
    }
  } else {
    mtgEl('out-payment').textContent = money(0);
  }

  const sub: string[] = [];
  if (hasLoan && inp.frequency !== 'monthly') sub.push(`≈ ${money(a.monthlyEquivalent)} per month`);
  if (hasLoan && a.paymentIncrease > 0) {
    sub.push(`Base: ${money(a.basePayment, true)} · ${money(a.paymentIncrease, true)} extra to principal`);
  }
  const extraPeriodUnit = inp.frequency === 'monthly' ? 'month' : 'period';
  const annualLumpActive = annualLumpSumApplies(
    inp.annualLumpSum,
    inp.lumpSumTiming,
    plan.numPayments,
    plan.periodsPerYear
  );
  if (hasLoan && inp.extraMonthly > 0) {
    sub.push(
      `plus ${money(inp.extraMonthly)}/month extra (${inp.extraMonthlyTiming === 'start' ? 'start' : 'end'} of ${extraPeriodUnit})`
    );
  }
  if (hasLoan && annualLumpActive) {
    sub.push(
      `plus ${money(inp.annualLumpSum)}/yr lump sum (${inp.lumpSumTiming === 'start' ? 'start' : 'end'} of year)`
    );
  }
  const activeLumps = getAppliedLumpSums(a);
  if (hasLoan && activeLumps.length === 1) {
    const lumpSuffix = inp.additionalLumpSums.length > 0 ? 'lump sum' : 'one-time';
    sub.push(`plus ${money(activeLumps[0]!.amount)} ${lumpSuffix}`);
  } else if (hasLoan && activeLumps.length > 1) {
    const totalLump = mtgRound2(activeLumps.reduce((s, e) => s + e.amount, 0));
    sub.push(`plus ${money(totalLump)} in ${activeLumps.length} lump sums`);
  }
  if (hasLoan && MTG_REGIONS[c].supportsOffset && inp.offsetBalance > 0) {
    sub.push(`${money(inp.offsetBalance)} offset`);
  }
  if (!hasLoan) sub.push('Enter a loan amount to see your payment.');
  const heroSubEl = mtgEl('out-hero-sub');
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
      metaParts.push(
        `Home price: ${money(inp.homePrice)}`,
        `${region.downPaymentLabel}: ${money(inp.downPayment)} (${downPct}%)`
      );
    } else {
      metaParts.push(`Balance: ${money(inp.currentBalance)}`);
    }
    metaParts.push(
      `Rate: ${inp.annualRate}% (${region.compounding})`,
      `${region.amortizationLabel}: ${inp.amortizationYears} ${inp.amortizationYears === 1 ? 'yr' : 'yrs'}`,
      ...(inp.termYears > 0 && inp.termYears <= inp.amortizationYears
        ? [`${region.termLabel}: ${inp.termYears} ${inp.termYears === 1 ? 'yr' : 'yrs'}`]
        : []),
      `Frequency: ${MTG_FREQUENCIES[inp.frequency].label}`,
      `Start: ${inp.startDate}`
    );
    if (inp.extraMonthly > 0) {
      metaParts.push(
        `Extra monthly: ${money(inp.extraMonthly)}/mo (${inp.extraMonthlyTiming === 'start' ? 'beginning' : 'end'} of ${extraPeriodUnit})`
      );
    }
    if (annualLumpActive) {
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
    if (MTG_REGIONS[c].supportsOffset && inp.offsetBalance > 0) {
      metaParts.push(`Offset balance: ${money(inp.offsetBalance)}`);
    }
    printMetaEl.textContent = metaParts.join(' · ');
  }

  // Stats
  mtgEl('out-loan').textContent = money(a.loanAmount);
  const loanSub = mtgEl('out-loan-sub');
  if (loanSub) {
    if (inp.mode === 'purchase') {
      const baseLtv = inp.homePrice > 0 ? (((inp.homePrice - inp.downPayment) / inp.homePrice) * 100).toFixed(0) : '0';
      const insuranceSuffix =
        a.insurance.kind === 'cmhc'
          ? ` + ${money(a.insurance.premium)} CMHC`
          : a.insurance.kind === 'lmi'
            ? ` + ${money(a.insurance.premium)} LMI`
            : '';
      loanSub.textContent = `${baseLtv}% ${region.ltvLabel} · ${money(inp.downPayment)} ${region.downPaymentNoun}${insuranceSuffix}`;
    } else {
      loanSub.textContent = 'Existing balance';
    }
  }

  mtgEl('out-interest').textContent = money(plan.totalInterest);
  const intSub = mtgEl('out-interest-sub');
  if (intSub) {
    const intPct = a.loanAmount > 0 ? Math.round((plan.totalInterest / a.loanAmount) * 100) : 0;
    intSub.textContent = `${intPct}% of loan balance`;
  }

  mtgEl('out-payoff').textContent = mtgFormatMonthYear(plan.payoffDate, c);
  mtgEl('out-payoff-time').textContent = hasLoan ? `in ${mtgFormatDuration((plan.numPayments * 12) / plan.periodsPerYear)}` : '';

  // Pin & Compare inline deltas
  renderPinnedComparison(a, hasLoan);

  // Reverse Goal-Seeker
  mtgRenderGoalSeeker(a, hasLoan);

  // Beginner-Friendly Interactive Guide ("Ideas to Play With")
  renderStarterGuide(a, hasLoan);

  // Guaranteed Tax-Free Return Badges (always visible when rate > 0 & interest accrues — even before entering extras)
  const showGuaranteedReturn = hasLoan && a.effectiveAnnualRate > 0 && a.plan.totalInterest >= 1;
  const preTaxRange = showGuaranteedReturn ? equivalentPreTaxRange(a.effectiveAnnualRate) : null;
  const earStr = a.effectiveAnnualRate.toFixed(2);

  const payoffReturnBadge = mtgEl('payoff-return-badge');
  if (payoffReturnBadge) {
    payoffReturnBadge.hidden = !showGuaranteedReturn;
    if (showGuaranteedReturn && preTaxRange) {
      payoffReturnBadge.innerHTML = `<span class="return-badge-glyph" aria-hidden="true">✦</span><span class="return-badge-text"><strong>${earStr}% tax-free</strong> guaranteed return · ~${preTaxRange.low.toFixed(
        1
      )}%–${preTaxRange.high.toFixed(1)}% pre-tax (35%–47% bracket)</span>`;
    } else {
      payoffReturnBadge.textContent = '';
    }
  }

  const extraImpactReturnBadge = mtgEl('extra-impact-return-badge');
  if (extraImpactReturnBadge) {
    extraImpactReturnBadge.hidden = !showGuaranteedReturn;
    if (showGuaranteedReturn && preTaxRange) {
      extraImpactReturnBadge.innerHTML = `<span class="return-badge-glyph" aria-hidden="true">✦</span><span class="return-badge-text">Guaranteed return: <strong>${earStr}% tax-free</strong> · equivalent to <strong>~${preTaxRange.low.toFixed(
        1
      )}%–${preTaxRange.high.toFixed(1)}% pre-tax</strong> (35%–47% marginal brackets)</span>`;
    } else {
      extraImpactReturnBadge.textContent = '';
    }
  }

  // Savings + Guaranteed Equivalent Return
  const savingsCard = mtgEl('savings-card');
  const showSavings = hasLoan && a.hasStrategy && (a.interestSaved >= 1 || a.monthsSaved > 0);
  savingsCard.hidden = !showSavings;
  if (showSavings) {
    mtgEl('out-savings-title').textContent =
      a.interestSaved >= 1
        ? `You'll save ${money(a.interestSaved)} in interest` +
          (a.monthsSaved > 0 ? ` and be mortgage-free ${mtgFormatDuration(a.monthsSaved)} sooner.` : '.')
        : `You'll be mortgage-free ${mtgFormatDuration(a.monthsSaved)} sooner.`;

    const returnEl = mtgEl('out-savings-return');
    if (returnEl) {
      if (showGuaranteedReturn && preTaxRange) {
        returnEl.hidden = false;
        returnEl.innerHTML = `Prepaying earns a guaranteed <strong>${earStr}%</strong> tax-free return — equivalent to <strong>~${preTaxRange.low.toFixed(
          1
        )}%–${preTaxRange.high.toFixed(1)}% pre-tax</strong> (35%–47% marginal brackets).`;
      } else {
        returnEl.hidden = true;
      }
    }
  }

  // Notes (including actionable LTV cliff nudges)
  mtgLastNoteActions = a.notes.map((n) => n.action);
  mtgEl('notes').innerHTML = a.notes
    .map(
      (n, idx) =>
        `<li class="note ${n.level}"><span class="note-text">${mtgEscapeHtml(n.text)}</span>${
          n.action
            ? `<button type="button" class="note-action-btn" data-note-action="${idx}">${mtgEscapeHtml(
                n.action.label
              )}</button>`
            : ''
        }</li>`
    )
    .join('');

  // Renewal Rate Stress-Test Card
  renderRenewalCard(a, hasLoan);

  // Calculate milestones before charts so Balance chart gets jewel markers!
  const milestones = mtgBuildMilestones(a);
  mtgLastMilestones = milestones;

  // Multi-graph carousel
  if (!mtgChartsManager) {
    mtgChartsManager = new MortgageChartsManager({
      onApply: (action, chartId) => {
        const previousState = cloneState(mtgState);
        const previousEntry = { ...mtgEntryStrategy };
        const previousEntryRatio = mtgEntryPaymentIncreaseRatio;
        const previousRatio = mtgPaymentIncreaseRatio;
        const fromStrategies = chartId === 'strategies';
        clearIdeaUndoStacks();
        mtgUpdate(action.patch, fromStrategies, undefined, true);
        syncForm(true);
        mtgTriggerKineticPulse();
        mtgShowToast(action.message, {
          actionLabel: 'Undo',
          onAction: () => {
            mtgEntryStrategy = previousEntry;
            mtgEntryPaymentIncreaseRatio = previousEntryRatio;
            mtgUpdate(previousState, true, previousRatio, true);
            syncForm(true);
            mtgTriggerKineticPulse();
            mtgShowToast('Reverted strategy change');
          }
        });
      },
      onMilestoneClick: (milestone) => {
        scrollToMilestone(milestone.year, milestone.monthIndex);
      },
      onAnnounce: (text) => {
        mtgAnnounceSrNow(text);
      }
    });
  }
  mtgChartsManager.render(a, hasLoan, mtgEntryStrategy, mtgPinnedAnalysis, milestones);

  // Disable no-op actions cleanly when loan amount is $0 (100% down payment)
  const csvBtn = mtgEl<HTMLButtonElement>('btn-csv');
  if (csvBtn) csvBtn.disabled = !hasLoan;
  const copySummaryBtn = mtgEl<HTMLButtonElement>('btn-copy-summary');
  if (copySummaryBtn) copySummaryBtn.disabled = !hasLoan;
  const openGoalBtn = mtgEl<HTMLButtonElement>('btn-open-goal-form');
  if (openGoalBtn) openGoalBtn.disabled = !hasLoan;
  const payoffCard = mtgEl('stat-payoff-card');
  if (payoffCard) {
    payoffCard.setAttribute('aria-disabled', String(!hasLoan));
    const hint = payoffCard.querySelector<HTMLElement>('.stat-target-hint');
    if (hint) hint.hidden = !hasLoan;
  }

  // Elevated "Where Your Money Goes" Breakdown Card
  const totalExtra = a.years.reduce((sum, y) => sum + y.extra, 0);
  const hasVisibleExtra = totalExtra >= 1;
  const displayedExtra = hasVisibleExtra ? totalExtra : 0;
  const displayedPrincipal = hasVisibleExtra ? Math.max(0, a.loanAmount - totalExtra) : a.loanAmount;
  const totalCost = displayedPrincipal + displayedExtra + plan.totalInterest;
  const pPct = totalCost > 0 ? (displayedPrincipal / totalCost) * 100 : 0;
  const ePct = totalCost > 0 ? (displayedExtra / totalCost) * 100 : 0;
  const iPct = totalCost > 0 ? Math.max(0, 100 - pPct - ePct) : 0;

  mtgEl('bar-principal').style.width = `${pPct}%`;
  const barExtra = mtgEl('bar-extra');
  if (barExtra) barExtra.style.width = `${ePct}%`;
  mtgEl('bar-interest').style.width = `${iPct}%`;

  mtgEl('out-total-principal').textContent = money(displayedPrincipal);
  const legendExtra = mtgEl('legend-bar-extra');
  if (legendExtra) {
    legendExtra.hidden = !hasVisibleExtra;
    mtgEl('out-total-extra').textContent = money(displayedExtra);
  }
  mtgEl('out-total-interest').textContent = money(plan.totalInterest);

  const ratioEl = mtgEl('out-repay-ratio');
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
    [region.propertyTaxLabel, inp.propertyTaxYearly / 12],
    [region.homeInsuranceLabel, inp.homeInsuranceYearly / 12],
    [region.feesLabel, inp.feesMonthly],
    ['PMI (until it cancels)', a.insurance.pmiMonthly]
  ];
  const hasCosts = hasLoan && costRows.slice(2).some(([, v]) => v > 0);
  mtgEl('monthly-cost').hidden = !hasCosts;
  if (hasCosts) {
    // Year-1 monthly averages for equity vs interest vs non-recoverable carrying costs
    const firstYear = a.years[0];
    const yr1Periods = Math.min(plan.rows.length, plan.periodsPerYear);
    const yr1Months = Math.max(1e-6, (yr1Periods * 12) / plan.periodsPerYear);
    const monthlyInterest = firstYear ? firstYear.interest / yr1Months : 0;
    const monthlyEquity = Math.max(0, a.monthlyEquivalent + inp.extraMonthly - monthlyInterest);
    const monthlyCarrying =
      inp.propertyTaxYearly / 12 + inp.homeInsuranceYearly / 12 + inp.feesMonthly + a.insurance.pmiMonthly;
    const flowTotal = Math.max(1, monthlyEquity + monthlyInterest + monthlyCarrying);

    const eqPct = (monthlyEquity / flowTotal) * 100;
    const inPct = (monthlyInterest / flowTotal) * 100;
    const caPct = Math.max(0, 100 - eqPct - inPct);

    // Largest-remainder integer rounding so displayed breakdown percentages always sum to 100%
    const rawPcts = [eqPct, inPct, caPct];
    const floored = rawPcts.map((p) => Math.floor(p));
    const remainder = 100 - floored.reduce((s, n) => s + n, 0);
    const order = rawPcts
      .map((p, idx) => ({ idx, frac: p - floored[idx]! }))
      .sort((x, y) => y.frac - x.frac);
    for (let i = 0; i < remainder && i < order.length; i++) {
      floored[order[i]!.idx]!++;
    }
    const [eqRound, inRound, caRound] = floored as [number, number, number];

    mtgEl('flow-seg-equity').style.width = `${eqPct}%`;
    mtgEl('flow-seg-interest').style.width = `${inPct}%`;
    mtgEl('flow-seg-carrying').style.width = `${caPct}%`;
    mtgEl('out-flow-equity').textContent = `${eqRound}%`;
    mtgEl('out-flow-interest').textContent = `${inRound}%`;
    mtgEl('out-flow-carrying').textContent = `${caRound}%`;
    mtgEl('out-monthly-equity-share').textContent = `Yr-1 split: ${eqRound}% builds equity`;

    mtgEl('monthly-cost-list').innerHTML =
      costRows
        .filter(([, v], i) => i === 0 || v > 0)
        .map(([k, v]) => `<div><dt>${mtgEscapeHtml(k)}</dt><dd>${money(v)}</dd></div>`)
        .join('') + `<div class="total"><dt>Total</dt><dd>${money(a.monthlyHousingCost)}</dd></div>`;
  }

  // Schedule table (Yearly vs Period/Monthly)
  const isMonthly = mtgScheduleView === 'monthly';

  const periodLabel =
    inp.frequency === 'monthly'
      ? 'Monthly'
      : inp.frequency === 'semi-monthly'
        ? 'Semi-mo'
        : inp.frequency.includes('weekly') && !inp.frequency.includes('bi')
          ? 'Weekly'
          : 'Bi-weekly';
  for (const btn of getScheduleSwitchBtns()) {
    if (btn.dataset.scheduleView === 'monthly') {
      btn.textContent = periodLabel;
    }
  }

  if (mtgLastRenderedTheadView !== mtgScheduleView) {
    mtgLastRenderedTheadView = mtgScheduleView;
    const table = mtgEl('schedule-table');
    if (table) {
      table.setAttribute('data-view', mtgScheduleView);
    }
    const theadRow = mtgEl('schedule-thead-row');
    if (theadRow) {
      theadRow.innerHTML = isMonthly
        ? `<th class="col-num">#</th>
           <th class="col-date">Date</th>
           <th class="col-payment"><span class="th-full">Payment</span><span class="th-short" aria-hidden="true">Pmt</span></th>
           <th class="col-interest"><span class="th-full">Interest</span><span class="th-short" aria-hidden="true">Int</span></th>
           <th class="col-principal"><span class="th-full">Principal</span><span class="th-short" aria-hidden="true">Prin</span></th>
           <th class="col-extra">Extra</th>
           <th class="col-balance"><span class="th-full">Balance</span><span class="th-short" aria-hidden="true">Bal</span></th>`
        : `<th class="col-year"><span class="th-full">Year</span><span class="th-short" aria-hidden="true">Yr</span></th>
           <th class="col-interest"><span class="th-full">Interest</span><span class="th-short" aria-hidden="true">Int</span></th>
           <th class="col-principal"><span class="th-full">Principal</span><span class="th-short" aria-hidden="true">Prin</span></th>
           <th class="col-extra">Extra</th>
           <th class="col-balance"><span class="th-full">Balance</span><span class="th-short" aria-hidden="true">Bal</span></th>`;
    }
    for (const btn of getScheduleSwitchBtns()) {
      const active = btn.dataset.scheduleView === mtgScheduleView;
      btn.classList.toggle('active', active);
      btn.setAttribute('aria-checked', String(active));
      btn.tabIndex = active ? 0 : -1;
    }
  }

  const scheduleTitle = mtgEl('schedule-title');
  if (scheduleTitle) {
    scheduleTitle.textContent = isMonthly
      ? inp.frequency === 'monthly'
        ? 'Monthly schedule'
        : 'Payment schedule'
      : 'Yearly schedule';
  }

  renderMilestonesShowcase(milestones);

  const scheduleToolbarWrap = mtgEl('schedule-table-toolbar-wrap');
  if (scheduleToolbarWrap) scheduleToolbarWrap.hidden = !hasLoan;

  const scheduleHint = mtgEl('schedule-table-hint');
  if (scheduleHint) scheduleHint.hidden = !hasLoan;

  const scheduleDetails = mtgEl<HTMLDetailsElement>('schedule-details');
  if (!scheduleDetails || scheduleDetails.open) {
    const activeSlider =
      document.activeElement instanceof HTMLInputElement && document.activeElement.type === 'range';
    if (isMonthly && plan.rows.length > 120 && activeSlider) {
      mtgScheduleDirty = true;
      clearTimeout(mtgScheduleDebounceTimer);
      mtgScheduleDebounceTimer = setTimeout(() => {
        if ((!scheduleDetails || scheduleDetails.open) && mtgLastAnalysis) {
          renderScheduleRows(mtgLastAnalysis, mtgLastMilestones);
          mtgScheduleDirty = false;
        }
      }, 90);
    } else {
      clearTimeout(mtgScheduleDebounceTimer);
      renderScheduleRows(a, milestones);
      mtgScheduleDirty = false;
    }
  } else {
    clearTimeout(mtgScheduleDebounceTimer);
    mtgScheduleDirty = true;
  }

  // Sync live Active status pills on collapsible sidebar menu bubbles
  const payoffPill = mtgEl('payoff-status-pill');
  if (payoffPill) {
    const annualLumpActiveForPill = annualLumpSumApplies(
      inp.annualLumpSum,
      inp.lumpSumTiming,
      a.plan.numPayments,
      a.plan.periodsPerYear
    );
    const hasPayoffExtras =
      inp.extraMonthly > 0 ||
      annualLumpActiveForPill ||
      getAppliedLumpSums(a).length > 0 ||
      ((inp.country === 'AU' || inp.country === 'NZ') && inp.offsetBalance > 0);
    payoffPill.hidden = !hasPayoffExtras;
  }

  const costsPill = mtgEl('costs-status-pill');
  if (costsPill) {
    const hasHousingCosts =
      inp.propertyTaxYearly > 0 ||
      inp.homeInsuranceYearly > 0 ||
      inp.feesMonthly > 0 ||
      (a.insurance.kind === 'pmi' && a.insurance.pmiMonthly > 0) ||
      ((a.insurance.kind === 'cmhc' || a.insurance.kind === 'lmi') && a.insurance.premium > 0);
    costsPill.hidden = !hasHousingCosts;
  }

  scheduleSrAnnouncement(a, hasLoan);
};

// ---------- CSV, Copy Summary & Native Share ----------

const legacyCopyText = (text: string): boolean => {
  const prevFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null;
  let ta: HTMLTextAreaElement | null = null;
  try {
    ta = document.createElement('textarea');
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
      /* ignore */
    }
    return document.execCommand('copy');
  } catch {
    return false;
  } finally {
    ta?.remove();
    if (prevFocus && document.contains(prevFocus)) {
      try {
        prevFocus.focus({ preventScroll: true });
      } catch {
        /* ignore */
      }
    }
  }
};

const copyTextWithFallback = (text: string, onSuccess: () => void, onFailure: () => void) => {
  if (window.isSecureContext && navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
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
  const a = mtgLastAnalysis;
  if (!a || !a.plan.rows.length) return;
  const csv = mtgBuildScheduleCsv(a);
  const filename = mtgBuildCsvFilename(a);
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
  mtgShowToast(`Downloaded ${filename}`);
};

const copyExecutiveSummary = () => {
  const a = mtgLastAnalysis;
  if (!a || a.loanAmount <= 0) return;
  const renewalBrief =
    mtgLastRenewalResult && !mtgLastRenewalResult.paidOffBeforeRenewal
      ? {
          termYears: mtgLastRenewalResult.termYears,
          balanceAtTerm: mtgLastRenewalResult.planBalanceAtTerm,
          shockRate: mtgLastRenewalResult.renewalRate,
          renewalMonthly: mtgLastRenewalResult.renewalMonthly
        }
      : null;
  const text = mtgBuildExecutiveSummary(a, mtgPinnedAnalysis, renewalBrief);
  copyTextWithFallback(
    text,
    () => mtgShowToast('Executive summary copied to clipboard'),
    () => mtgShowToast('Could not copy summary to clipboard')
  );
};

const sharePlan = () => {
  const url = new URL(window.location.href);
  url.hash = '';
  url.search = mtgSerializeUrlInputs(mtgState).toString();
  const shareUrl = url.toString();

  const isCoarsePointer = typeof window !== 'undefined' && window.matchMedia?.('(pointer: coarse)')?.matches;
  if (isCoarsePointer && typeof navigator.share === 'function') {
    const a = mtgLastAnalysis;
    const summaryLine =
      a && a.loanAmount > 0
        ? `${mtgFormatMoney(a.loanAmount, a.inputs.country)} @ ${a.inputs.annualRate}% — ${mtgFormatMoney(
            a.plan.regularPayment,
            a.inputs.country,
            true
          )} ${MTG_FREQUENCIES[a.inputs.frequency].noun}`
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
    () => mtgShowToast('Link copied — scenario encoded in link, nothing saved on a server'),
    () => {
      try {
        window.history.replaceState(null, '', shareUrl);
        mtgShowToast('Scenario encoded in address bar — nothing saved on a server');
      } catch {
        mtgShowToast('Could not copy link to clipboard');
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
  const sanitized = mtgSanitizeInputs(mtgState);
  if (sanitized.paymentIncreaseEnabled) {
    const prelim = computeBasePayment(sanitized);
    if (prelim.basePayment > 0) {
      sanitized.customPayment = mtgRound2(
        mtgClamp(prelim.basePayment * mtgPaymentIncreaseRatio, prelim.basePayment, prelim.maxPayment)
      );
    }
  }
  if (mtgEntryStrategy.paymentIncreaseEnabled) {
    const entryPrelim = computeBasePayment({ ...sanitized, ...mtgEntryStrategy });
    if (entryPrelim.basePayment > 0) {
      mtgEntryStrategy.customPayment = mtgRound2(
        mtgClamp(entryPrelim.basePayment * mtgEntryPaymentIncreaseRatio, entryPrelim.basePayment, entryPrelim.maxPayment)
      );
    }
  }
  const clampedDown =
    mtgState.mode === 'purchase' &&
    mtgState.downPayment > sanitized.homePrice &&
    sanitized.downPayment === sanitized.homePrice;
  const clampedRate = mtgState.annualRate > 30 && sanitized.annualRate === 30;
  const changed = (Object.keys(sanitized) as Array<keyof MortgageInputs>).some((k) =>
    k === 'additionalLumpSums'
      ? !sameLumpSumEntries(sanitized.additionalLumpSums, mtgState.additionalLumpSums)
      : sanitized[k] !== mtgState[k]
  );
  mtgState = sanitized;
  syncForm(true);
  if (changed) {
    mtgSave();
    mtgRender();
  }
  if (clampedDown) {
    mtgShowToast(`Down payment capped at home price (${mtgFormatMoney(sanitized.homePrice, sanitized.country)})`);
  } else if (clampedRate) {
    mtgShowToast('Interest rate capped at 30%');
  }
  resetMobileViewportOffset();
};

const bind = () => {
  // Input fields (with live comma formatting & caret preservation for currency fields)
  for (const el of getFormKeyControls()) {
    const key = el.dataset.key as keyof MortgageInputs;
    const isCurrency = isCurrencyInput(el);
    const handler = () => {
      if (MTG_TEXT_KEYS.has(key)) {
        if (key === 'startDate' && !el.value) return; // ignore half-typed dates
        if (key === 'country') {
          const nextCountry = el.value as Country;
          const patch: Partial<MortgageInputs> = { country: nextCountry };
          if (hasOwn(MTG_REGIONS, nextCountry)) {
            if (mtgState.amortizationYears === MTG_REGIONS[mtgState.country].defaultAmortizationYears) {
              patch.amortizationYears = MTG_REGIONS[nextCountry].defaultAmortizationYears;
            }
            const nextAmort = patch.amortizationYears ?? mtgState.amortizationYears;
            patch.termYears = resolveEffectiveTermYears(MTG_REGIONS[nextCountry].defaultTermYears, nextAmort);
          }
          mtgUpdate(patch);
          if (hasOwn(MTG_REGIONS, nextCountry) && mtgCountryPresetTitleActive) {
            document.title = `True Mortgage Math — ${MTG_REGIONS[nextCountry].name} Mortgage & Prepayment Calculator`;
          }
          syncForm(true);
          mtgTriggerKineticPulse();
          return;
        }
        mtgUpdate({ [key]: el.value } as Partial<MortgageInputs>);
      } else if (isCurrency && el instanceof HTMLInputElement) {
        const caret = el.selectionStart ?? el.value.length;
        const formatted = mtgFormatLiveCurrencyInput(el.value, caret, 2);
        if (el.value !== formatted.value) {
          el.value = formatted.value;
          try {
            el.setSelectionRange(formatted.caret, formatted.caret);
          } catch {
            /* ignore unsupported selectionRange */
          }
        }
        const n = mtgParseCurrencyInput(formatted.value);
        mtgUpdate({ [key]: Number.isFinite(n) ? n : 0 } as Partial<MortgageInputs>);
      } else {
        const n = parseFloat(el.value);
        mtgUpdate({ [key]: Number.isFinite(n) ? n : 0 } as Partial<MortgageInputs>);
      }
      if (key === 'homePrice' || key === 'downPayment') syncDownPct();
      if (key === 'amortizationYears') {
        syncAmortPills();
        syncTermPills();
      }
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
  const downPctInput = mtgEl<HTMLInputElement>('in-down-pct');
  downPctInput.addEventListener('input', (e) => {
    const rawPct = parseFloat((e.target as HTMLInputElement).value);
    const pct = Number.isFinite(rawPct) ? mtgClamp(rawPct, 0, 100) : 0;
    const down = Math.round((mtgState.homePrice * pct) / 100);
    mtgUpdate({ downPayment: down });
    mtgSetField(mtgEl<HTMLInputElement>('in-down'), mtgFormatCurrencyInput(down));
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
  const sliderDownPct = mtgEl<HTMLInputElement>('slider-down-pct');
  sliderDownPct?.addEventListener('input', () => {
    const pct = mtgClamp(parseFloat(sliderDownPct.value) || 0, 0, 100);
    const down = Math.round((mtgState.homePrice * pct) / 100);
    syncSlider(sliderDownPct, pct, Number(sliderDownPct.min), Number(sliderDownPct.max));
    mtgUpdate({ downPayment: down });
    mtgSetField(mtgEl<HTMLInputElement>('in-down'), mtgFormatCurrencyInput(down), true);
    mtgSetField(mtgEl<HTMLInputElement>('in-down-pct'), fmtNum(pct), true);
    syncDownPct();
  });

  const sliderRate = mtgEl<HTMLInputElement>('slider-rate');
  sliderRate?.addEventListener('input', () => {
    const rate = mtgClamp(parseFloat(sliderRate.value) || 0, 0, 30);
    syncSlider(sliderRate, rate, Number(sliderRate.min), Number(sliderRate.max));
    mtgUpdate({ annualRate: rate });
    mtgSetField(mtgEl<HTMLInputElement>('in-rate'), fmtNum(rate), true);
  });

  const sliderExtra = mtgEl<HTMLInputElement>('slider-extra');
  if (sliderExtra) {
    const startExtraDrag = () => {
      mtgIsDraggingExtraSlider = true;
      mtgFrozenExtraSliderMax = Math.max(2000, Number(sliderExtra.max) || 2000);
    };
    const endExtraDrag = () => {
      if (!mtgIsDraggingExtraSlider) return;
      mtgIsDraggingExtraSlider = false;
      if (mtgLastAnalysis) {
        const nextMax = Math.max(
          2000,
          Math.ceil(Math.max(mtgLastAnalysis.monthlyEquivalent * 1.25, mtgState.extraMonthly * 1.5) / 500) * 500
        );
        syncSlider(sliderExtra, mtgState.extraMonthly, 0, nextMax);
      }
    };
    sliderExtra.addEventListener('pointerdown', startExtraDrag);
    sliderExtra.addEventListener('mousedown', startExtraDrag);
    sliderExtra.addEventListener('touchstart', startExtraDrag, { passive: true });
    sliderExtra.addEventListener('focus', startExtraDrag);
    sliderExtra.addEventListener('keydown', startExtraDrag);
    sliderExtra.addEventListener('pointerup', endExtraDrag);
    sliderExtra.addEventListener('mouseup', endExtraDrag);
    sliderExtra.addEventListener('touchend', endExtraDrag);
    sliderExtra.addEventListener('touchcancel', endExtraDrag);
    sliderExtra.addEventListener('change', endExtraDrag);
    sliderExtra.addEventListener('blur', endExtraDrag);
    window.addEventListener('pointerup', endExtraDrag);
    sliderExtra.addEventListener('input', () => {
      const extra = Math.max(0, Math.round(parseFloat(sliderExtra.value) || 0));
      syncSlider(sliderExtra, extra, Number(sliderExtra.min), Number(sliderExtra.max), mtgIsDraggingExtraSlider);
      mtgUpdate({ extraMonthly: extra });
      mtgSetField(mtgEl<HTMLInputElement>('in-extra'), extra > 0 ? mtgFormatCurrencyInput(extra) : '', true);
    });
  }

  // Down payment preset micro-pills
  getDownPctPills().forEach((pill) => {
    pill.addEventListener('click', () => {
      const pct = parseFloat(pill.dataset.downPct || '0');
      if (Number.isFinite(pct) && mtgState.homePrice > 0) {
        const down = Math.round((mtgState.homePrice * pct) / 100);
        mtgUpdate({ downPayment: down });
        mtgSetField(mtgEl<HTMLInputElement>('in-down'), mtgFormatCurrencyInput(down), true);
        syncDownPct(true);
        mtgTriggerKineticPulse();
      }
    });
  });

  // Amortization preset micro-pills
  getAmortPills().forEach((pill) => {
    pill.addEventListener('click', () => {
      const years = parseInt(pill.dataset.amort || '0', 10);
      if (years >= 1 && years <= 40) {
        mtgUpdate({ amortizationYears: years });
        mtgSetField(mtgEl<HTMLInputElement>('in-amort'), String(years), true);
        syncAmortPills();
        mtgTriggerKineticPulse();
      }
    });
  });

  // Term length micro-pills (2y / 3y / 5y / Full)
  getTermPills().forEach((pill) => {
    pill.addEventListener('click', () => {
      const term = parseInt(pill.dataset.term || '0', 10);
      if (term >= 0 && term <= 40) {
        mtgUpdate({ termYears: term });
        syncTermPills();
        mtgTriggerKineticPulse();
      }
    });
  });

  // Rate micro-steppers
  mtgEl('btn-rate-minus')?.addEventListener('click', () => {
    const nextRate = mtgClamp(Math.round((mtgClamp(mtgState.annualRate, 0, 30) - 0.25) * 1e4) / 1e4, 0, 30);
    mtgUpdate({ annualRate: nextRate });
    mtgSetField(mtgEl<HTMLInputElement>('in-rate'), fmtNum(nextRate), true);
    mtgTriggerKineticPulse();
  });

  mtgEl('btn-rate-plus')?.addEventListener('click', () => {
    const nextRate = mtgClamp(Math.round((mtgClamp(mtgState.annualRate, 0, 30) + 0.25) * 1e4) / 1e4, 0, 30);
    mtgUpdate({ annualRate: nextRate });
    mtgSetField(mtgEl<HTMLInputElement>('in-rate'), fmtNum(nextRate), true);
    mtgTriggerKineticPulse();
  });

  // Mode switcher (click + WAI-ARIA radiogroup keyboard navigation)
  const modeButtons = getSegButtons();
  modeButtons.forEach((b, idx) => {
    b.addEventListener('click', () => {
      mtgUpdate({ mode: b.dataset.mode as MortgageInputs['mode'] });
      mtgTriggerKineticPulse();
    });
    b.addEventListener('keydown', (e) => {
      if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') {
        e.preventDefault();
        const nextBtn = modeButtons[(idx + 1) % modeButtons.length];
        if (nextBtn) {
          nextBtn.focus();
          mtgUpdate({ mode: nextBtn.dataset.mode as MortgageInputs['mode'] });
          mtgTriggerKineticPulse();
        }
      }
    });
  });

  // Extra monthly timing switcher (click + WAI-ARIA radiogroup keyboard navigation)
  const extraTimingBtns = getExtraTimingButtons();
  extraTimingBtns.forEach((b, idx) => {
    const selectTiming = (timing: ExtraMonthlyTiming | undefined) => {
      if (timing && timing !== mtgState.extraMonthlyTiming) {
        mtgUpdate({ extraMonthlyTiming: timing });
      }
    };
    b.addEventListener('click', () => selectTiming(b.dataset.extraTiming as ExtraMonthlyTiming | undefined));
    b.addEventListener('keydown', (e) => {
      if (e.key === 'ArrowRight' || e.key === 'ArrowLeft' || e.key === 'ArrowUp' || e.key === 'ArrowDown') {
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
      if (timing && timing !== mtgState.lumpSumTiming) {
        mtgUpdate({ lumpSumTiming: timing });
      }
    };
    b.addEventListener('click', () => selectTiming(b.dataset.lumpTiming as LumpSumTiming | undefined));
    b.addEventListener('keydown', (e) => {
      if (e.key === 'ArrowRight' || e.key === 'ArrowLeft' || e.key === 'ArrowUp' || e.key === 'ArrowDown') {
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
  const lumpContainer = mtgEl('lump-sums-container');
  const lumpAdditionalList = mtgEl('lump-additional-list');
  if (lumpContainer) {
    lumpContainer.addEventListener('click', (e) => {
      const target = e.target as HTMLElement;
      const addBtn = target.closest<HTMLButtonElement>('[data-lump-add]');
      if (addBtn) {
        const curExtras = mtgState.additionalLumpSums ?? [];
        if (curExtras.length >= MTG_MAX_ADDITIONAL_LUMP_SUMS) return;
        const nextExtras = [...curExtras.map((entry) => ({ ...entry })), { amount: 0, date: '' }];
        mtgUpdate({ additionalLumpSums: nextExtras });
        const newAmtInput = mtgEl<HTMLInputElement>(`in-onetime-lump-${nextExtras.length + 1}`);
        newAmtInput?.focus();
        return;
      }

      const removeBtn = target.closest<HTMLButtonElement>('[data-lump-remove]');
      if (!removeBtn) return;
      const idx = parseInt(removeBtn.dataset.lumpRemove || '-1', 10);
      const curExtras = mtgState.additionalLumpSums ?? [];
      if (idx < 0 || curExtras.length === 0) return;

      const previousState = cloneState(mtgState);
      const previousEntry = { ...mtgEntryStrategy };
      const previousEntryRatio = mtgEntryPaymentIncreaseRatio;
      const previousRatio = mtgPaymentIncreaseRatio;
      let removedAmount = 0;

      if (idx === 0) {
        removedAmount = mtgState.oneTimeLumpSum;
        const [promoted, ...rest] = curExtras.map((entry) => ({ ...entry }));
        mtgUpdate(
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
          mtgEl<HTMLButtonElement>('btn-lump-add')?.focus();
        } else {
          mtgEl<HTMLButtonElement>('btn-lump-remove-0')?.focus();
        }
      } else {
        const extraIdx = idx - 1;
        if (extraIdx < 0 || extraIdx >= curExtras.length) return;
        removedAmount = curExtras[extraIdx]!.amount;
        const nextExtras = curExtras.filter((_, i) => i !== extraIdx).map((entry) => ({ ...entry }));
        mtgUpdate({ additionalLumpSums: nextExtras }, false, undefined, true);
        syncForm(true);
        if (nextExtras.length === 0) {
          mtgEl<HTMLButtonElement>('btn-lump-add')?.focus();
        } else {
          const fallbackIdx = Math.min(idx, nextExtras.length);
          const nextRemove = lumpContainer.querySelector<HTMLButtonElement>(`[data-lump-remove="${fallbackIdx}"]`);
          (nextRemove ?? mtgEl<HTMLButtonElement>('btn-lump-add'))?.focus();
        }
      }

      if (removedAmount > 0) {
        mtgTriggerKineticPulse();
        mtgShowToast(`Removed ${mtgFormatMoney(removedAmount, mtgState.country)} lump sum`, {
          actionLabel: 'Undo',
          onAction: () => {
            mtgEntryStrategy = previousEntry;
            mtgEntryPaymentIncreaseRatio = previousEntryRatio;
            mtgUpdate(previousState, true, previousRatio, true);
            syncForm(true);
            mtgTriggerKineticPulse();
            mtgShowToast('Restored lump sum');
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
      const curExtras = mtgState.additionalLumpSums ?? [];
      if (!Number.isFinite(extraIdx) || extraIdx < 0 || extraIdx >= curExtras.length) return;

      const caret = el.selectionStart ?? el.value.length;
      const formatted = mtgFormatLiveCurrencyInput(el.value, caret, 2);
      if (el.value !== formatted.value) {
        el.value = formatted.value;
        try {
          el.setSelectionRange(formatted.caret, formatted.caret);
        } catch {
          /* ignore unsupported selectionRange */
        }
      }
      const n = mtgParseCurrencyInput(formatted.value);
      const nextExtras = curExtras.map((entry, i) =>
        i === extraIdx ? { ...entry, amount: Number.isFinite(n) ? n : 0 } : { ...entry }
      );
      mtgUpdate({ additionalLumpSums: nextExtras });
    });

    lumpAdditionalList.addEventListener('change', (e) => {
      const el = e.target;
      if (!(el instanceof HTMLInputElement) || el.dataset.lumpExtraDate === undefined) return;
      const extraIdx = parseInt(el.dataset.lumpExtraDate, 10);
      const curExtras = mtgState.additionalLumpSums ?? [];
      if (!Number.isFinite(extraIdx) || extraIdx < 0 || extraIdx >= curExtras.length) return;

      const nextExtras = curExtras.map((entry, i) =>
        i === extraIdx ? { ...entry, date: el.value } : { ...entry }
      );
      mtgUpdate({ additionalLumpSums: nextExtras });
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
  mtgEl('btn-pin')?.addEventListener('click', () => {
    if (mtgPinnedState) {
      mtgPinnedState = null;
      mtgPinnedAnalysis = null;
      mtgSavePinnedState();
      mtgRender();
      mtgShowToast('Pinned comparison cleared');
    } else {
      const candidate = mtgSanitizeInputs(mtgState);
      const candidateAnalysis = analyzeMortgage(candidate);
      if (candidateAnalysis.loanAmount <= 0 || candidateAnalysis.plan.numPayments <= 0) {
        mtgShowToast('Enter a loan amount to pin a plan');
        return;
      }
      mtgPinnedState = candidate;
      mtgPinnedAnalysis = candidateAnalysis;
      mtgSavePinnedState();
      mtgRender();
      mtgShowToast('Plan A pinned — adjust any input to compare');
    }
  });

  mtgEl('btn-pin-clear')?.addEventListener('click', () => {
    mtgPinnedState = null;
    mtgPinnedAnalysis = null;
    mtgSavePinnedState();
    mtgRender();
    mtgShowToast('Pinned comparison cleared');
  });

  mtgEl('btn-pin-swap')?.addEventListener('click', () => {
    if (!mtgPinnedState) return;
    const prevCurrent = mtgSanitizeInputs(mtgState);
    const nextCurrent = cloneState(mtgPinnedState);
    mtgPinnedState = prevCurrent;
    mtgPinnedAnalysis = analyzeMortgage(mtgPinnedState);
    mtgSavePinnedState();
    mtgPaymentIncreaseRatio = computeRatioFromState(nextCurrent);
    mtgEntryStrategy = extractStrategyInputs(nextCurrent);
    mtgEntryPaymentIncreaseRatio = mtgPaymentIncreaseRatio;
    clearIdeaUndoStacks();
    mtgUpdate(nextCurrent, true, mtgPaymentIncreaseRatio, true);
    syncForm(true);
    syncCostsSectionOpen();
    mtgTriggerKineticPulse();
    mtgShowToast('Swapped Plan A and current Plan B');
  });

  mtgEl('btn-pin-restore')?.addEventListener('click', () => {
    if (!mtgPinnedState) return;
    const prevState = cloneState(mtgState);
    const prevEntry = { ...mtgEntryStrategy };
    const prevEntryRatio = mtgEntryPaymentIncreaseRatio;
    const prevRatio = mtgPaymentIncreaseRatio;
    const nextCurrent = cloneState(mtgPinnedState);
    mtgPaymentIncreaseRatio = computeRatioFromState(nextCurrent);
    mtgEntryStrategy = extractStrategyInputs(nextCurrent);
    mtgEntryPaymentIncreaseRatio = mtgPaymentIncreaseRatio;
    clearIdeaUndoStacks();
    mtgUpdate(nextCurrent, true, mtgPaymentIncreaseRatio, true);
    syncForm(true);
    syncCostsSectionOpen();
    mtgTriggerKineticPulse();
    mtgShowToast('Restored pinned Plan A', {
      actionLabel: 'Undo',
      onAction: () => {
        mtgEntryStrategy = prevEntry;
        mtgEntryPaymentIncreaseRatio = prevEntryRatio;
        mtgUpdate(prevState, true, prevRatio, true);
        syncForm(true);
        syncCostsSectionOpen();
        mtgTriggerKineticPulse();
      }
    });
  });

  // Renewal Rate Stress-Test controls
  getRenewalShockPills().forEach((pill) => {
    pill.addEventListener('click', () => {
      const shock = parseFloat(pill.dataset.shock || '0');
      if (Number.isFinite(shock)) {
        mtgRenewalShockOffset = shock;
        mtgCustomRenewalRate = null;
        if (mtgLastAnalysis) {
          mtgSetField(mtgEl<HTMLInputElement>('in-renewal-rate'), fmtNum(activeRenewalRate(mtgLastAnalysis)), true);
          renderRenewalCard(mtgLastAnalysis, mtgLastAnalysis.loanAmount > 0 && mtgLastAnalysis.plan.numPayments > 0);
        }
      }
    });
  });

  const renewalRateInput = mtgEl<HTMLInputElement>('in-renewal-rate');
  renewalRateInput?.addEventListener('input', () => {
    const val = parseFloat(renewalRateInput.value);
    if (Number.isFinite(val)) {
      mtgRenewalShockOffset = null;
      mtgCustomRenewalRate = mtgClamp(val, 0, 30);
      if (mtgLastAnalysis) {
        renderRenewalCard(mtgLastAnalysis, mtgLastAnalysis.loanAmount > 0 && mtgLastAnalysis.plan.numPayments > 0);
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
    if (mtgLastAnalysis) {
      const val = parseFloat(renewalRateInput.value);
      if (Number.isFinite(val)) {
        mtgCustomRenewalRate = mtgClamp(val, 0, 30);
      }
      mtgSetField(renewalRateInput, fmtNum(activeRenewalRate(mtgLastAnalysis)), true);
      renderRenewalCard(mtgLastAnalysis, mtgLastAnalysis.loanAmount > 0 && mtgLastAnalysis.plan.numPayments > 0);
    }
    resetMobileViewportOffset();
  });

  // Reverse Goal-Seeker controls
  const toggleGoalSeeker = (forceOpen?: boolean, scrollToCard = false, returnFocus = false) => {
    const hasLoan = Boolean(mtgLastAnalysis && mtgLastAnalysis.loanAmount > 0 && mtgLastAnalysis.plan.numPayments > 0);
    const nextOpen = forceOpen !== undefined ? forceOpen : !mtgGoalSeekerOpen;
    if (nextOpen && !hasLoan) {
      mtgGoalSeekerOpen = false;
      return;
    }
    if (nextOpen && !mtgGoalSeekerOpen && mtgLastAnalysis) {
      // Pick a sensible default target shorter than current payoff
      const curMonths = Math.round(scheduleMonths(mtgLastAnalysis.plan));
      const suggested = curMonths > 180 ? 180 : Math.max(12, Math.round(curMonths * 0.75));
      mtgGoalTargetMonths = suggested;
    }
    mtgGoalSeekerOpen = nextOpen;
    if (mtgLastAnalysis) {
      mtgRenderGoalSeeker(mtgLastAnalysis, mtgLastAnalysis.loanAmount > 0 && mtgLastAnalysis.plan.numPayments > 0);
    }
    if (nextOpen && scrollToCard) {
      const card = mtgEl('goal-seeker-card');
      card?.scrollIntoView({ behavior: mtgPrefersReducedMotion() ? 'auto' : 'smooth', block: 'nearest' });
      mtgEl<HTMLInputElement>('in-goal-years')?.focus();
    } else if (!nextOpen && returnFocus) {
      mtgEl('stat-payoff-card')?.focus();
    }
  };

  const statPayoffCard = mtgEl('stat-payoff-card');
  statPayoffCard?.addEventListener('click', () => toggleGoalSeeker());
  statPayoffCard?.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      toggleGoalSeeker();
    }
  });
  mtgEl('btn-open-goal-form')?.addEventListener('click', () => toggleGoalSeeker(true, true));
  mtgEl('btn-goal-close')?.addEventListener('click', () => toggleGoalSeeker(false, false, true));
  mtgEl('goal-seeker-card')?.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && mtgGoalSeekerOpen) {
      e.preventDefault();
      toggleGoalSeeker(false, false, true);
    }
  });

  // Beginner-Friendly Interactive Guide ("Ideas to Play With")
  const starterGuideEl = mtgEl<HTMLDetailsElement>('starter-guide');
  starterGuideEl?.addEventListener('toggle', () => {
    if (starterGuideEl.open && mtgLastAnalysis) {
      renderStarterGuide(mtgLastAnalysis, mtgLastAnalysis.loanAmount > 0 && mtgLastAnalysis.plan.numPayments > 0);
    }
  });

  const undoStarterIdea = (idea: StarterIdeaId, restoreFocus = false) => {
    if (!mtgLastAnalysis) return;
    const c = mtgLastAnalysis.inputs.country;
    const money = (x: number) => mtgFormatMoney(x, c);
    let patch: Partial<MortgageInputs> | null = null;
    let toastMsg = 'Reverted experiment';

    if (idea === 'extra') {
      const entry = mtgIdeaUndo.extra.pop();
      if (!entry) return;
      const nextExtra = mtgRound2(Math.max(0, mtgState.extraMonthly - entry.delta));
      patch = { extraMonthly: nextExtra };
      toastMsg =
        nextExtra > 0
          ? `Removed +${money(entry.delta)}/mo extra (${money(nextExtra)}/mo left)`
          : 'Reverted extra monthly experiment';
    } else if (idea === 'biweekly') {
      const entry = mtgIdeaUndo.biweekly.pop();
      if (!entry) return;
      const prevFreq: Frequency = entry.prevFrequency;
      patch = { frequency: prevFreq };
      toastMsg = `Restored ${MTG_FREQUENCIES[prevFreq].label.toLowerCase()} payments`;
    } else if (idea === 'lump') {
      const entry = mtgIdeaUndo.lump.pop();
      if (!entry) return;
      if (entry.kind === 'additional') {
        const curExtras = mtgState.additionalLumpSums ?? [];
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
      const entry = mtgIdeaUndo.rate.pop();
      if (!entry) return;
      const nextRate = mtgRound2(mtgClamp(mtgState.annualRate + entry.cut, 0, 30));
      patch = { annualRate: nextRate };
      toastMsg = `Restored rate to ${nextRate.toFixed(2)}%`;
    }

    if (!patch) return;
    mtgUpdate(patch, false, undefined, true);
    saveIdeaUndoStacks();
    syncForm(true);
    mtgTriggerKineticPulse();
    if (restoreFocus && mtgIdeaUndo[idea].length === 0) {
      const applyBtn = mtgEl<HTMLButtonElement>(`btn-idea-${idea}`);
      if (applyBtn && !applyBtn.disabled) applyBtn.focus();
    }
    mtgShowToast(toastMsg);
  };

  const applyStarterIdea = (idea: StarterIdeaId) => {
    if (!mtgLastAnalysis) return;
    const applyBtn = mtgEl<HTMLButtonElement>(`btn-idea-${idea}`);
    if (applyBtn?.disabled) return;
    const c = mtgLastAnalysis.inputs.country;
    const money = (x: number) => mtgFormatMoney(x, c);

    let patch: Partial<MortgageInputs> | null = null;
    let toastMsg = '';

    if (idea === 'extra') {
      const nextExtra = mtgRound2(mtgState.extraMonthly + MTG_IDEA_EXTRA_STEP);
      mtgIdeaUndo.extra.push({ delta: MTG_IDEA_EXTRA_STEP, resultExtra: nextExtra });
      patch = { extraMonthly: nextExtra };
      toastMsg = `Added +${money(MTG_IDEA_EXTRA_STEP)}/mo extra (${money(nextExtra)}/mo total)`;
    } else if (idea === 'biweekly') {
      if (mtgState.frequency === 'accelerated-bi-weekly') return;
      mtgIdeaUndo.biweekly.push({ prevFrequency: mtgState.frequency });
      patch = { frequency: 'accelerated-bi-weekly' };
      toastMsg = 'Switched to accelerated bi-weekly payments';
    } else if (idea === 'lump') {
      if (mtgState.oneTimeLumpSum <= 0) {
        mtgIdeaUndo.lump.push({
          kind: 'primary',
          prevAmount: mtgState.oneTimeLumpSum,
          prevDate: mtgState.oneTimeLumpSumDate,
          appliedAmount: MTG_IDEA_LUMP_AMOUNT,
          appliedDate: mtgState.startDate
        });
        patch = { oneTimeLumpSum: MTG_IDEA_LUMP_AMOUNT, oneTimeLumpSumDate: mtgState.startDate };
      } else if (mtgState.additionalLumpSums.length < MTG_MAX_ADDITIONAL_LUMP_SUMS) {
        const nextExtras = [
          ...mtgState.additionalLumpSums.map((entry) => ({ ...entry })),
          { amount: MTG_IDEA_LUMP_AMOUNT, date: mtgState.startDate }
        ];
        mtgIdeaUndo.lump.push({
          kind: 'additional',
          amount: MTG_IDEA_LUMP_AMOUNT,
          date: mtgState.startDate,
          expectedAdditionalLen: nextExtras.length
        });
        patch = { additionalLumpSums: nextExtras };
      } else {
        return;
      }
      toastMsg = `Applied ${money(MTG_IDEA_LUMP_AMOUNT)} lump sum`;
    } else if (idea === 'rate') {
      if (mtgState.annualRate <= 0.0001) return;
      const cut = Math.min(MTG_IDEA_RATE_CUT, mtgRound2(mtgState.annualRate));
      const nextRate = mtgRound2(Math.max(0, mtgState.annualRate - cut));
      mtgIdeaUndo.rate.push({ cut, resultRate: nextRate });
      patch = { annualRate: nextRate };
      toastMsg = `Lowered rate to ${nextRate.toFixed(2)}% (−${cut.toFixed(2)}%)`;
    }

    if (!patch) return;
    mtgUpdate(patch, false, undefined, true);
    saveIdeaUndoStacks();
    syncForm(true);
    mtgTriggerKineticPulse();
    mtgShowToast(toastMsg, {
      actionLabel: 'Undo',
      onAction: () => undoStarterIdea(idea)
    });
  };

  mtgEl('starter-grid')?.addEventListener('click', (e) => {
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
  mtgEl('btn-idea-goal')?.addEventListener('click', () => toggleGoalSeeker(true, true));
  mtgEl('btn-idea-pin')?.addEventListener('click', () => mtgEl('btn-pin')?.click());

  getGoalPresetPills().forEach((pill) => {
    pill.addEventListener('click', () => {
      const yrs = parseInt(pill.dataset.goalYears || '15', 10);
      if (yrs >= 1 && yrs <= 40) {
        mtgGoalTargetMonths = yrs * 12;
        if (mtgLastAnalysis) {
          mtgRenderGoalSeeker(mtgLastAnalysis, true);
        }
      }
    });
  });

  const goalYearsInput = mtgEl<HTMLInputElement>('in-goal-years');
  let goalYearsDirty = false;
  goalYearsInput?.addEventListener('focus', () => {
    goalYearsDirty = false;
  });
  goalYearsInput?.addEventListener('input', () => {
    goalYearsDirty = true;
    const yrs = parseFloat(goalYearsInput.value);
    if (Number.isFinite(yrs) && yrs >= 0.1 && yrs <= 40) {
      mtgGoalTargetMonths = mtgClamp(Math.round(yrs * 12), 1, 480);
      if (mtgLastAnalysis) mtgRenderGoalSeeker(mtgLastAnalysis, true);
    }
  });
  goalYearsInput?.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      goalYearsInput.blur();
    }
  });
  goalYearsInput?.addEventListener('blur', () => {
    if (mtgLastAnalysis && goalYearsDirty) {
      const yrs = parseFloat(goalYearsInput.value);
      if (Number.isFinite(yrs)) {
        mtgGoalTargetMonths = mtgClamp(Math.round(mtgClamp(yrs, 0.1, 40) * 12), 1, 480);
      }
      mtgRenderGoalSeeker(mtgLastAnalysis, mtgLastAnalysis.loanAmount > 0 && mtgLastAnalysis.plan.numPayments > 0);
      mtgSetField(goalYearsInput, String(Math.round((mtgGoalTargetMonths / 12) * 10) / 10), true);
    }
    goalYearsDirty = false;
    resetMobileViewportOffset();
  });

  const syncGoalFromDate = () => {
    if (!mtgLastAnalysis) return;
    const start = mtgParseDate(mtgLastAnalysis.inputs.startDate);
    const monthSel = mtgEl<HTMLSelectElement>('in-goal-month');
    const yearIn = mtgEl<HTMLInputElement>('in-goal-year');
    const m = parseInt(monthSel.value || '0', 10);
    const y = parseInt(yearIn.value || String(start.getFullYear()), 10);
    if (Number.isFinite(m) && Number.isFinite(y) && y >= 1990 && y <= 2150) {
      const months = (y - start.getFullYear()) * 12 + (m - start.getMonth()) + 1;
      mtgGoalTargetMonths = mtgClamp(months, 1, 480);
      mtgRenderGoalSeeker(mtgLastAnalysis, true);
      // Immediately snap select back if the user chose a pre-start month that got clamped
      if (months < 1 || months > 480) {
        const clampedDate = mtgAddMonthsClamped(start, Math.max(0, mtgGoalTargetMonths - 1));
        monthSel.value = String(clampedDate.getMonth());
      }
    }
  };
  const goalMonthSel = mtgEl<HTMLSelectElement>('in-goal-month');
  goalMonthSel?.addEventListener('change', syncGoalFromDate);
  goalMonthSel?.addEventListener('blur', () => {
    if (mtgLastAnalysis) {
      const start = mtgParseDate(mtgLastAnalysis.inputs.startDate);
      const targetDate = mtgAddMonthsClamped(start, Math.max(0, mtgGoalTargetMonths - 1));
      goalMonthSel.value = String(targetDate.getMonth());
    }
  });
  const goalYearInput = mtgEl<HTMLInputElement>('in-goal-year');
  goalYearInput?.addEventListener('input', syncGoalFromDate);
  goalYearInput?.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      goalYearInput.blur();
    }
  });
  goalYearInput?.addEventListener('blur', () => {
    if (mtgLastAnalysis) {
      const start = mtgParseDate(mtgLastAnalysis.inputs.startDate);
      const targetDate = mtgAddMonthsClamped(start, Math.max(0, mtgGoalTargetMonths - 1));
      mtgSetField(goalYearInput, String(targetDate.getFullYear()), true);
    }
    resetMobileViewportOffset();
  });

  mtgEl('btn-goal-apply')?.addEventListener('click', () => {
    if (!mtgLastGoalResult || !mtgLastAnalysis) return;
    const previousState = cloneState(mtgState);
    const previousEntry = { ...mtgEntryStrategy };
    const previousEntryRatio = mtgEntryPaymentIncreaseRatio;
    const previousRatio = mtgPaymentIncreaseRatio;
    const req = mtgLastGoalResult.requiredExtraMonthly;
    const c = mtgLastAnalysis.inputs.country;
    const targetStr = mtgFormatMonthYear(mtgLastGoalResult.projectedPayoffDate, c);

    mtgUpdate({ extraMonthly: req }, false, undefined, true);
    syncForm(true);
    mtgTriggerKineticPulse();
    mtgShowToast(`Extra set to ${mtgFormatMoney(req, c)}/mo (target: ${targetStr})`, {
      actionLabel: 'Undo',
      onAction: () => {
        mtgEntryStrategy = previousEntry;
        mtgEntryPaymentIncreaseRatio = previousEntryRatio;
        mtgUpdate(previousState, true, previousRatio, true);
        syncForm(true);
        mtgTriggerKineticPulse();
        mtgShowToast('Reverted target payoff change');
      }
    });
  });

  // Actionable Notes delegation (e.g. LTV Cliff 20% Nudge)
  mtgEl('notes')?.addEventListener('click', (e) => {
    const btn = (e.target as HTMLElement).closest<HTMLButtonElement>('[data-note-action]');
    if (!btn) return;
    const idx = parseInt(btn.dataset.noteAction || '-1', 10);
    const action = mtgLastNoteActions[idx];
    if (!action) return;

    const previousState = cloneState(mtgState);
    const previousEntry = { ...mtgEntryStrategy };
    const previousEntryRatio = mtgEntryPaymentIncreaseRatio;
    const previousRatio = mtgPaymentIncreaseRatio;
    mtgUpdate(action.patch, false, undefined, true);
    syncForm(true);
    mtgTriggerKineticPulse();
    mtgShowToast(action.toastMessage || 'Applied recommendation', {
      actionLabel: 'Undo',
      onAction: () => {
        mtgEntryStrategy = previousEntry;
        mtgEntryPaymentIncreaseRatio = previousEntryRatio;
        mtgUpdate(previousState, true, previousRatio, true);
        syncForm(true);
        mtgTriggerKineticPulse();
        mtgShowToast('Reverted change');
      }
    });
  });

  // Schedule view switches (header + inline table toolbar) & lazy-open rendering
  const scheduleDetailsEl = mtgEl<HTMLDetailsElement>('schedule-details');
  const selectScheduleView = (view: 'yearly' | 'monthly') => {
    if (scheduleDetailsEl && !scheduleDetailsEl.open) {
      scheduleDetailsEl.open = true;
    }
    if (view !== mtgScheduleView) {
      mtgScheduleView = view;
      mtgRender();
    }
  };
  document.querySelectorAll<HTMLElement>('.schedule-switch').forEach((switchGroup) => {
    switchGroup.addEventListener('click', (e) => {
      e.stopPropagation();
    });
    const groupButtons = Array.from(switchGroup.querySelectorAll<HTMLButtonElement>('.schedule-switch-btn'));
    groupButtons.forEach((btn, idx) => {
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
          const step = e.key === 'ArrowRight' ? 1 : -1;
          const nextBtn = groupButtons[(idx + step + groupButtons.length) % groupButtons.length];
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
  });
  if (scheduleDetailsEl) {
    scheduleDetailsEl.addEventListener('toggle', () => {
      if (scheduleDetailsEl.open && mtgScheduleDirty && mtgLastAnalysis) {
        renderScheduleRows(mtgLastAnalysis, mtgLastMilestones);
        mtgScheduleDirty = false;
      }
    });
  }

  // Payment Increase Privilege (comma-formatted Hero input)
  const toggleEl = mtgEl<HTMLInputElement>('toggle-payment-increase');
  if (toggleEl) {
    toggleEl.addEventListener('change', () => {
      const enabled = toggleEl.checked;
      if (!enabled) {
        mtgUpdate({ paymentIncreaseEnabled: false, customPayment: 0 }, false, 1);
        return;
      }
      const patch: Partial<MortgageInputs> = { paymentIncreaseEnabled: true };
      if (mtgLastAnalysis) {
        const baseVal = mtgLastAnalysis.basePayment;
        const maxVal = mtgLastAnalysis.maxPayment;
        if (!mtgState.customPayment || mtgState.customPayment < baseVal || mtgState.customPayment > maxVal) {
          patch.customPayment = mtgRound2(mtgClamp(baseVal * mtgPaymentIncreaseRatio, baseVal, maxVal));
        }
      }
      mtgUpdate(patch, false, undefined, true);
      const input = mtgEl<HTMLInputElement>('in-payment-increase');
      if (input) {
        input.focus();
        input.select();
      }
    });
  }

  const customInput = mtgEl<HTMLInputElement>('in-payment-increase');
  if (customInput) {
    customInput.addEventListener('input', () => {
      const caret = customInput.selectionStart ?? customInput.value.length;
      const formatted = mtgFormatLiveCurrencyInput(customInput.value, caret, 2);
      if (customInput.value !== formatted.value) {
        customInput.value = formatted.value;
        try {
          customInput.setSelectionRange(formatted.caret, formatted.caret);
        } catch {
          /* ignore */
        }
      }
      if (formatted.value.trim() === '') {
        if (mtgLastAnalysis) {
          mtgUpdate({ customPayment: mtgLastAnalysis.basePayment }, false, 1);
        }
        return;
      }
      const val = mtgParseCurrencyInput(formatted.value);
      if (Number.isFinite(val)) {
        // Let analyzeMortgage() clamp live without overwriting the input mid-keystroke; blur normalizes the display
        mtgUpdate({ customPayment: val });
      }
    });

    customInput.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        customInput.blur();
      }
    });

    customInput.addEventListener('blur', () => {
      if (mtgLastAnalysis) {
        const val = mtgParseCurrencyInput(customInput.value);
        const clamped = mtgRound2(
          mtgClamp(
            Number.isFinite(val) ? val : mtgLastAnalysis.basePayment,
            mtgLastAnalysis.basePayment,
            mtgLastAnalysis.maxPayment
          )
        );
        customInput.value = mtgFormatCurrencyInput(clamped, 2);
        if (clamped !== mtgState.customPayment) {
          mtgUpdate({ customPayment: clamped });
        }
      }
      resetMobileViewportOffset();
    });
  }

  const applyChip = (ratio: number, calc: (base: number, max: number) => number) => {
    if (mtgLastAnalysis) {
      const val = calc(mtgLastAnalysis.basePayment, mtgLastAnalysis.maxPayment);
      const input = mtgEl<HTMLInputElement>('in-payment-increase');
      if (input) mtgSetField(input, mtgFormatCurrencyInput(val, 2), true);
      mtgUpdate({ customPayment: val }, false, ratio, true);
      mtgTriggerKineticPulse();
    }
  };

  mtgEl('chip-base')?.addEventListener('click', () => applyChip(1, (base) => base));
  mtgEl('chip-plus-10')?.addEventListener('click', () =>
    applyChip(1.1, (base, max) => Math.min(max, mtgRound2(base * 1.1)))
  );
  mtgEl('chip-plus-25')?.addEventListener('click', () =>
    applyChip(1.25, (base, max) => Math.min(max, mtgRound2(base * 1.25)))
  );
  mtgEl('chip-double')?.addEventListener('click', () => applyChip(2, (_, max) => max));

  // Reset
  mtgEl('btn-reset').addEventListener('click', () => {
    const previousState = cloneState(mtgState);
    const previousEntry = { ...mtgEntryStrategy };
    const previousEntryRatio = mtgEntryPaymentIncreaseRatio;
    const previousRatio = mtgPaymentIncreaseRatio;
    const previousShock = mtgRenewalShockOffset;
    const previousCustomRenewal = mtgCustomRenewalRate;
    mtgState = {
      ...MTG_DEFAULT_INPUTS,
      additionalLumpSums: [],
      country: mtgState.country,
      amortizationYears: MTG_REGIONS[mtgState.country].defaultAmortizationYears,
      termYears: MTG_REGIONS[mtgState.country].defaultTermYears,
      startDate: mtgDefaultStartDate()
    };
    mtgPaymentIncreaseRatio = 1;
    mtgEntryPaymentIncreaseRatio = 1;
    mtgEntryStrategy = extractStrategyInputs(mtgState);
    mtgRenewalShockOffset = 1;
    mtgCustomRenewalRate = null;
    clearIdeaUndoStacks();
    mtgClearUrlQueryIfPresent();
    mtgSaveNow();
    syncForm(true);
    mtgRender(true);
    mtgTriggerKineticPulse();
    mtgShowToast('Parameters reset to default', {
      actionLabel: 'Undo',
      onAction: () => {
        mtgEntryStrategy = previousEntry;
        mtgEntryPaymentIncreaseRatio = previousEntryRatio;
        mtgRenewalShockOffset = previousShock;
        mtgCustomRenewalRate = previousCustomRenewal;
        mtgUpdate(previousState, true, previousRatio, true);
        syncForm(true);
        syncCostsSectionOpen();
        mtgTriggerKineticPulse();
        mtgShowToast('Restored previous parameters');
      }
    });
  });

  // Header & table print helper
  const triggerPrint = () => {
    prepareForPrint();
    window.print();
  };

  // Header & schedule actions
  mtgBindSuiteSwitcher();
  const shareControl = mtgEl('share-control');
  const shareBtn = mtgEl('btn-share');
  shareBtn?.addEventListener('click', sharePlan);
  shareBtn?.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') shareControl?.classList.add('tooltip-dismissed');
  });
  shareBtn?.addEventListener('blur', () => shareControl?.classList.remove('tooltip-dismissed'));
  shareControl?.addEventListener('mouseleave', () => shareControl.classList.remove('tooltip-dismissed'));
  mtgBindThemePopover();
  mtgEl('btn-layout-wide')?.addEventListener('click', () => {
    const nextWide = !mtgIsWideLayout();
    mtgApplyWideLayout(nextWide, true);
    mtgShowToast(nextWide ? 'Wide studio layout enabled' : 'Standard layout restored');
  });
  mtgEl('btn-print')?.addEventListener('click', triggerPrint);
  mtgEl('btn-print-table')?.addEventListener('click', triggerPrint);
  mtgEl('btn-csv')?.addEventListener('click', downloadCsv);
  mtgEl('btn-copy-summary')?.addEventListener('click', copyExecutiveSummary);

  // Milestone Showcase navigation (Schedule ↓ and Balance Chart ↑)
  const showcase = mtgEl('milestones-showcase');
  if (showcase) {
    showcase.addEventListener('click', (e) => {
      const target = e.target as HTMLElement;
      const card = target.closest<HTMLElement>('.milestone-card');
      if (!card) return;
      const actionBtn = target.closest<HTMLButtonElement>('[data-milestone-action]');
      const yr = parseInt(card.dataset.year || '0', 10);
      const mo = parseInt(card.dataset.month || '0', 10);
      const key = card.dataset.milestone as MtgMilestoneData['key'] | undefined;
      if (actionBtn?.dataset.milestoneAction === 'chart') {
        const ms = key ? mtgLastMilestones.find((m) => m.key === key) : undefined;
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
  const scheduleBody = mtgEl('schedule-body');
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
        activateScheduleRow(row, (e.target as HTMLElement).closest<HTMLElement>('.milestone-chip-link'));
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

  mtgEl('mortgage-form').addEventListener('submit', (e) => {
    e.preventDefault();
    if (document.activeElement instanceof HTMLElement) {
      document.activeElement.blur();
    }
    resetMobileViewportOffset();
  });
};

let mtgPrintPrepared = false;
let mtgPrintPreparedWidth = 0;
let mtgScheduleWasClosedBeforePrint = false;

const prepareForPrint = () => {
  const curW = window.innerWidth || 0;
  if (mtgPrintPrepared && Math.abs(curW - mtgPrintPreparedWidth) < 24) return;
  const details = document.querySelector<HTMLDetailsElement>('details.schedule');
  if (!mtgPrintPrepared && details && !details.open) {
    mtgScheduleWasClosedBeforePrint = true;
    details.open = true;
  }
  if (mtgScheduleDirty && mtgLastAnalysis) {
    renderScheduleRows(mtgLastAnalysis, mtgLastMilestones);
    mtgScheduleDirty = false;
  }
  mtgPrintPrepared = true;
  mtgPrintPreparedWidth = curW;
  setPrintLightMode(true);
  mtgChartsManager?.preparePrintCharts();
};

const restoreAfterPrint = () => {
  if (mtgScheduleWasClosedBeforePrint) {
    const details = document.querySelector<HTMLDetailsElement>('details.schedule');
    if (details) details.open = false;
    mtgScheduleWasClosedBeforePrint = false;
  }
  if (mtgPrintPrepared) {
    mtgPrintPrepared = false;
    setPrintLightMode(false);
    mtgChartsManager?.drawAll();
  }
};

window.addEventListener('focus', () => {
  if (mtgPrintPrepared && !window.matchMedia?.('print')?.matches) {
    restoreAfterPrint();
  }
});

window.addEventListener('DOMContentLoaded', () => {
  mtgInitTheme();
  mtgInitLayout();
  loadIdeaUndoStacks();
  // Do not clobber the user's locally saved mortgage when opening a shared plan URL
  if (!mtgHydratedFromUrl) {
    mtgSaveNow();
  } else if (mtgInitialUrlPatch?.country && Object.keys(mtgInitialUrlPatch).length === 1) {
    const region = MTG_REGIONS[mtgState.country];
    document.title = `True Mortgage Math — ${region.name} Mortgage & Prepayment Calculator`;
    mtgCountryPresetTitleActive = true;
  }
  syncForm();
  syncCostsSectionOpen();
  bind();
  mtgRender();
});

// Flush any debounced state edits before mobile/desktop tab suspension or reload
const mtgFlushPendingSave = () => {
  if (mtgHasPendingSave) mtgSaveNow();
};
window.addEventListener('pagehide', mtgFlushPendingSave);
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'hidden') mtgFlushPendingSave();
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
const mtgPrintMql = typeof window !== 'undefined' ? window.matchMedia?.('print') ?? null : null;
mtgAddMqlListener(mtgPrintMql, (e) => {
  if (e.matches) prepareForPrint();
  else restoreAfterPrint();
});
