/**
 * TrueWealth — Atelier UI Controller.
 * One reactive form in, one precision WealthAnalysis out.
 * All financial math lives in ./core/wealth.ts & ./core/scenarios.ts.
 */

import {
  WLTH_AGE_STEP_PRESETS_BY_FREQ,
  WLTH_CURRENCIES,
  WLTH_DEFAULT_AGE_MILESTONES,
  WLTH_DEFAULT_INPUTS,
  WLTH_FREQUENCIES,
  WLTH_INTERVAL_AMOUNT_PILLS_BY_FREQ,
  WLTH_INTERVAL_STEP_PRESETS_BY_FREQ,
  WLTH_MARKET_BENCHMARKS,
  defaultEndDate,
  wlthDefaultStartDate
} from './core/presets.js';
import {
  wlthAddMonthsClamped,
  analyzeWealth,
  wlthClamp,
  diffYearsExact,
  getEffectiveAgeMilestones,
  wlthParseDate,
  wlthParseUrlInputs,
  recurringContributionAt,
  wlthRound2,
  wlthSanitizeInputs,
  wlthSerializeUrlInputs,
  toIsoDate
} from './core/wealth.js';
import {
  wlthBuildCsvFilename,
  wlthBuildExecutiveSummary,
  wlthBuildScheduleCsv,
  formatAge,
  wlthFormatCompactMoney,
  wlthFormatCurrencyInput,
  wlthFormatDuration,
  wlthFormatLiveCurrencyInput,
  wlthFormatMediumDate,
  wlthFormatMoney,
  wlthFormatMonthYear,
  formatMultiplier,
  formatSignedCompactMoney,
  wlthFormatSignedMoney,
  formatYearsShort,
  wlthParseCurrencyInput
} from './core/format.js';
import {
  WlthGoalSeekResult,
  WlthMilestoneData,
  MilestoneKey,
  activeBalance,
  wlthBuildMilestones,
  comparePlans,
  solveContributionForGoal
} from './core/scenarios.js';
import { HorizonMode, WlthNoteAction, TimingMode, WealthAnalysis, WealthInputs } from './core/types.js';
import { WealthChartsManager, setPrintLightMode } from './charts/wealth-charts.js';
import { wlthPrefersReducedMotion } from './charts/chart-utils.js';

const WLTH_STORAGE_KEY = 'truewealth:v1.0';
const WLTH_PINNED_STORAGE_KEY = 'truewealth:pinned:v1.0';
const WLTH_THEME_KEY = 'atelier:theme';
const WLTH_LEGACY_THEME_KEY = 'truewealth:theme';
const WLTH_LAYOUT_KEY = 'atelier:layout';
const WLTH_LEGACY_LAYOUT_KEY = 'truewealth:layout';
const WLTH_EXPLAIN_KEY = 'truewealth:explain';
const WLTH_TEXT_KEYS = new Set<keyof WealthInputs>([
  'currency',
  'mode',
  'frequency',
  'startDate',
  'endDate',
  'oneTimeBoostDate',
  'lumpSumTiming',
  'compounding',
  'contributionTiming'
]);

const wlthEl = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;

const wlthCloneInputs = (src: WealthInputs): WealthInputs => ({
  ...src,
  ageStepMilestones: src.ageStepMilestones.map((m) => ({ ...m }))
});

let wlthScheduleDebounceTimer: ReturnType<typeof setTimeout> | undefined;

/**
 * Computes the nominal-equivalent patch for the "Real 7%" preset while preserving the user's
 * inflation rate, fee drag, and compounding method, and enabling Today's Dollars so nominal
 * benchmarks remain deflated consistently.
 */
export const buildReal7PresetPatch = (
  currentInflationRate: number,
  feeRate = 0,
  compounding: WealthInputs['compounding'] = 'effective'
): { patch: Partial<WealthInputs>; equivNominal: number; inflationRate: number } => {
  const infl = currentInflationRate > 0 ? currentInflationRate : WLTH_DEFAULT_INPUTS.inflationRate;
  const targetNetEar = (1 + 7 / 100) * (1 + infl / 100) - 1;
  let netNominalDec = targetNetEar;
  if (compounding === 'monthly') netNominalDec = 12 * (Math.pow(1 + targetNetEar, 1 / 12) - 1);
  else if (compounding === 'quarterly') netNominalDec = 4 * (Math.pow(1 + targetNetEar, 1 / 4) - 1);
  else if (compounding === 'daily') netNominalDec = 365 * (Math.pow(1 + targetNetEar, 1 / 365) - 1);
  const safeFee = Number.isFinite(feeRate) && feeRate > 0 ? feeRate : 0;
  const equivNominal = Math.round((netNominalDec * 100 + safeFee) * 10) / 10;
  return {
    patch: { annualReturn: equivNominal, inflationRate: infl, showRealDollars: true },
    equivNominal,
    inflationRate: infl
  };
};

const wlthEscapeHtml = (s: string): string =>
  s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');

// ---------- State & URL hydration ----------

const wlthLoadFromUrl = (): Partial<WealthInputs> | null => {
  if (typeof window === 'undefined' || !window.location.search) return null;
  return wlthParseUrlInputs(window.location.search);
};

const wlthClearUrlQueryIfPresent = () => {
  if (typeof window !== 'undefined' && window.location.search) {
    try {
      window.history.replaceState(null, '', window.location.pathname);
    } catch {
      /* ignore SecurityError on opaque origins */
    }
  }
};

let wlthHydratedFromUrl = false;

const wlthLoadState = (): WealthInputs => {
  const urlState = wlthLoadFromUrl();
  if (urlState) {
    wlthHydratedFromUrl = true;
    return wlthSanitizeInputs({
      ...WLTH_DEFAULT_INPUTS,
      startDate: wlthDefaultStartDate(),
      endDate: defaultEndDate(47),
      ...urlState
    });
  }
  try {
    const raw = localStorage.getItem(WLTH_STORAGE_KEY);
    if (raw) return wlthSanitizeInputs(JSON.parse(raw));
  } catch {
    /* ignore corrupt storage */
  }
  return wlthSanitizeInputs({ ...WLTH_DEFAULT_INPUTS, startDate: wlthDefaultStartDate(), endDate: defaultEndDate(47) });
};

const wlthLoadPinnedState = (): WealthInputs | null => {
  try {
    const raw = localStorage.getItem(WLTH_PINNED_STORAGE_KEY);
    if (raw) return wlthSanitizeInputs(JSON.parse(raw));
  } catch {
    /* ignore */
  }
  return null;
};

const loadExplainPref = (): boolean => {
  try {
    const raw = localStorage.getItem(WLTH_EXPLAIN_KEY);
    if (raw === '0' || raw === 'false') return false;
  } catch {
    /* ignore */
  }
  return true;
};

let wlthState: WealthInputs = wlthLoadState();
let wlthPinnedState: WealthInputs | null = wlthLoadPinnedState();
let wlthPinnedAnalysis: WealthAnalysis | null = wlthPinnedState ? analyzeWealth(wlthPinnedState) : null;
let wlthExplainEnabled: boolean = loadExplainPref();
let wlthHoveredMilestoneKey: MilestoneKey | null = null;
let wlthPinnedMilestoneKey: MilestoneKey | null = null;
let wlthScheduleView: 'yearly' | 'period' = 'yearly';
let wlthLastRenderedTheadView: 'yearly' | 'period' | null = null;
let wlthLastAnalysis: WealthAnalysis | null = null;
let wlthLastMilestones: WlthMilestoneData[] = [];
let wlthLastNoteActions: Array<WlthNoteAction | undefined> = [];
let wlthGoalSeekerOpen = false;
const WLTH_MAX_GOAL_TARGET = 1e12;
let wlthGoalTargetAmount = 1_000_000;
let wlthLastGoalResult: WlthGoalSeekResult | null = null;
let wlthChartsManager: WealthChartsManager | null = null;
let wlthSaveTimer: ReturnType<typeof setTimeout> | undefined;
let wlthHasPendingSave = false;
let wlthSrAnnounceTimer: ReturnType<typeof setTimeout> | undefined;
let wlthToastTimer: ReturnType<typeof setTimeout> | undefined;
let wlthLastAgeListKey = '';

const wlthSaveNow = () => {
  clearTimeout(wlthSaveTimer);
  wlthSaveTimer = undefined;
  wlthHasPendingSave = false;
  try {
    localStorage.setItem(WLTH_STORAGE_KEY, JSON.stringify(wlthState));
  } catch {
    /* private mode */
  }
};

const wlthSave = () => {
  wlthHasPendingSave = true;
  clearTimeout(wlthSaveTimer);
  wlthSaveTimer = setTimeout(wlthSaveNow, 220);
};

const wlthFlushPendingSave = () => {
  if (wlthHasPendingSave) wlthSaveNow();
};

const wlthSavePinnedState = () => {
  try {
    if (wlthPinnedState) localStorage.setItem(WLTH_PINNED_STORAGE_KEY, JSON.stringify(wlthPinnedState));
    else localStorage.removeItem(WLTH_PINNED_STORAGE_KEY);
  } catch {
    /* ignore */
  }
};

const wlthTriggerKineticPulse = () => {
  if (wlthPrefersReducedMotion()) return;
  const el = wlthEl('out-ending-wealth');
  if (!el) return;
  el.classList.remove('kinetic-pulse');
  void el.offsetWidth;
  el.classList.add('kinetic-pulse');
};

const wlthUpdate = (patch: Partial<WealthInputs>, forceInputs = false) => {
  wlthState = wlthSanitizeInputs({ ...wlthState, ...patch });
  wlthClearUrlQueryIfPresent();
  wlthSave();
  wlthRender(forceInputs);
};

// ---------- Theme management (5-scale luminance spectrum) ----------

type WlthThemeLevel = 1 | 2 | 3 | 4 | 5;

const WLTH_THEME_SCALE_META: Record<WlthThemeLevel, { name: string; polarity: 'light' | 'dark'; themeColor: string }> = {
  1: { name: 'Alabaster', polarity: 'light', themeColor: '#f8f9fa' },
  2: { name: 'Pietra', polarity: 'light', themeColor: '#ccced2' },
  3: { name: 'Argilla', polarity: 'light', themeColor: '#9ca0a8' },
  4: { name: 'Graphite', polarity: 'dark', themeColor: '#303542' },
  5: { name: 'Obsidian', polarity: 'dark', themeColor: '#090b10' }
};

const wlthAddMqlListener = (mql: MediaQueryList | null, handler: () => void) => {
  if (!mql) return;
  if (typeof mql.addEventListener === 'function') {
    mql.addEventListener('change', handler);
  } else if (typeof (mql as MediaQueryList & { addListener?: (fn: () => void) => void }).addListener === 'function') {
    (mql as MediaQueryList & { addListener: (fn: () => void) => void }).addListener(handler);
  }
};

const wlthParseStoredThemeLevel = (raw: string | null): WlthThemeLevel | null => {
  if (raw === '1' || raw === '2' || raw === '3' || raw === '4' || raw === '5') {
    return Number(raw) as WlthThemeLevel;
  }
  if (raw === 'light') return 2;
  if (raw === 'dark') return 5;
  return null;
};

const wlthGetSystemDefaultThemeLevel = (): WlthThemeLevel => {
  const prefersDark = Boolean(window.matchMedia?.('(prefers-color-scheme: dark)')?.matches);
  return prefersDark ? 5 : 2;
};

const wlthGetStoredThemeLevel = (): WlthThemeLevel | null => {
  try {
    return (
      wlthParseStoredThemeLevel(localStorage.getItem(WLTH_THEME_KEY)) ??
      wlthParseStoredThemeLevel(localStorage.getItem(WLTH_LEGACY_THEME_KEY))
    );
  } catch {
    return null;
  }
};

const wlthGetActiveThemeLevel = (): WlthThemeLevel => {
  const levelAttr = document.documentElement.getAttribute('data-theme-level');
  const fromAttr = wlthParseStoredThemeLevel(levelAttr);
  if (fromAttr) return fromAttr;
  const legacy = wlthParseStoredThemeLevel(document.documentElement.getAttribute('data-theme'));
  if (legacy) return legacy;
  return wlthGetSystemDefaultThemeLevel();
};

const wlthSetThemePopoverLabel = (level: WlthThemeLevel) => {
  const labelEl = wlthEl('theme-popover-label');
  if (labelEl) {
    labelEl.textContent = `${level} · ${WLTH_THEME_SCALE_META[level].name}`;
  }
};

const wlthSyncThemePickerUI = () => {
  const active = wlthGetActiveThemeLevel();
  wlthSetThemePopoverLabel(active);
  document.querySelectorAll<HTMLButtonElement>('.theme-dot[data-theme-opt]').forEach((btn) => {
    const opt = Number(btn.dataset.themeOpt) as WlthThemeLevel;
    const isActive = opt === active;
    btn.classList.toggle('active', isActive);
    btn.setAttribute('aria-checked', String(isActive));
    btn.tabIndex = isActive ? 0 : -1;
  });
};

const wlthSyncThemeColorMeta = () => {
  if (typeof document === 'undefined') return;
  const level = wlthGetActiveThemeLevel();
  const color = WLTH_THEME_SCALE_META[level].themeColor;
  const metas = document.querySelectorAll<HTMLMetaElement>('meta[name="theme-color"]');
  if (metas.length === 0) return;
  metas.forEach((meta) => {
    meta.removeAttribute('media');
    meta.setAttribute('content', color);
  });
};

const wlthApplyThemeLevel = (level: WlthThemeLevel, persist = true) => {
  const meta = WLTH_THEME_SCALE_META[level];
  document.documentElement.setAttribute('data-theme-level', String(level));
  document.documentElement.setAttribute('data-theme', meta.polarity);
  if (persist) {
    try {
      localStorage.setItem(WLTH_THEME_KEY, String(level));
      localStorage.removeItem(WLTH_LEGACY_THEME_KEY);
    } catch {
      /* ignore */
    }
  }
  wlthSyncThemeColorMeta();
  wlthSyncThemePickerUI();
  wlthChartsManager?.drawAll();
};

const wlthSetThemePopoverOpen = (open: boolean, options?: { focusActive?: boolean; returnFocus?: boolean }) => {
  const popover = wlthEl('theme-popover');
  const trigger = wlthEl('btn-theme');
  if (!popover || !trigger) return;
  popover.hidden = !open;
  trigger.setAttribute('aria-expanded', String(open));
  if (open) {
    wlthSetSuitePopoverOpen(false);
    wlthSyncThemePickerUI();
    if (options?.focusActive) {
      const activeDot = popover.querySelector<HTMLButtonElement>('.theme-dot.active');
      activeDot?.focus();
    }
  } else if (options?.returnFocus) {
    trigger.focus();
  }
};

const wlthToggleThemePopover = () => {
  const popover = wlthEl('theme-popover');
  if (!popover) return;
  wlthSetThemePopoverOpen(popover.hidden);
};

const wlthInitTheme = () => {
  const initialLevel = wlthGetStoredThemeLevel() ?? wlthGetSystemDefaultThemeLevel();
  document.documentElement.setAttribute('data-theme-level', String(initialLevel));
  document.documentElement.setAttribute('data-theme', WLTH_THEME_SCALE_META[initialLevel].polarity);
  wlthSyncThemeColorMeta();
  wlthSyncThemePickerUI();
  const darkMql = window.matchMedia?.('(prefers-color-scheme: dark)') ?? null;
  wlthAddMqlListener(darkMql, () => {
    if (wlthGetStoredThemeLevel() !== null) return;
    wlthApplyThemeLevel(wlthGetSystemDefaultThemeLevel(), false);
  });
};

const wlthBindThemePopover = () => {
  const control = wlthEl('theme-control');
  const trigger = wlthEl('btn-theme');
  const popover = wlthEl('theme-popover');
  const scale = wlthEl('theme-scale');
  if (!control || !trigger || !popover || !scale) return;

  trigger.addEventListener('click', (e) => {
    e.stopPropagation();
    wlthToggleThemePopover();
  });

  trigger.addEventListener('keydown', (e) => {
    if (e.key === 'ArrowDown' || e.key === 'Enter' || e.key === ' ') {
      if (popover.hidden) {
        e.preventDefault();
        wlthSetThemePopoverOpen(true, { focusActive: true });
      }
    }
  });

  const dots = Array.from(scale.querySelectorAll<HTMLButtonElement>('.theme-dot[data-theme-opt]'));
  dots.forEach((dot) => {
    const lvl = Number(dot.dataset.themeOpt) as WlthThemeLevel;
    dot.addEventListener('click', () => {
      wlthApplyThemeLevel(lvl, true);
    });
    dot.addEventListener('mouseenter', () => wlthSetThemePopoverLabel(lvl));
    dot.addEventListener('focus', () => wlthSetThemePopoverLabel(lvl));
  });

  scale.addEventListener('mouseleave', () => wlthSetThemePopoverLabel(wlthGetActiveThemeLevel()));

  scale.addEventListener('keydown', (e) => {
    const cur = wlthGetActiveThemeLevel();
    let next: WlthThemeLevel | null = null;
    if (e.key === 'ArrowRight' || e.key === 'ArrowUp') {
      next = (cur === 5 ? 1 : cur + 1) as WlthThemeLevel;
    } else if (e.key === 'ArrowLeft' || e.key === 'ArrowDown') {
      next = (cur === 1 ? 5 : cur - 1) as WlthThemeLevel;
    } else if (e.key === 'Home') {
      next = 1;
    } else if (e.key === 'End') {
      next = 5;
    } else if (e.key >= '1' && e.key <= '5') {
      next = Number(e.key) as WlthThemeLevel;
    } else if (e.key === 'Escape') {
      e.preventDefault();
      wlthSetThemePopoverOpen(false, { returnFocus: true });
      return;
    }
    if (next !== null) {
      e.preventDefault();
      wlthApplyThemeLevel(next, true);
      scale.querySelector<HTMLButtonElement>(`.theme-dot[data-theme-opt="${next}"]`)?.focus();
    }
  });

  control.addEventListener('focusout', (e) => {
    const next = e.relatedTarget as Node | null;
    if (!popover.hidden && next && !control.contains(next)) {
      wlthSetThemePopoverOpen(false);
    }
  });

  document.addEventListener('click', (e) => {
    if (!popover.hidden && e.target instanceof Node && !control.contains(e.target)) {
      wlthSetThemePopoverOpen(false);
    }
  });

  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && !popover.hidden) {
      e.preventDefault();
      wlthSetThemePopoverOpen(false, { returnFocus: true });
    }
  });
};

// ---------- Desktop Wide Studio layout toggle ----------

const wlthIsWideLayout = (): boolean => document.documentElement.getAttribute('data-layout') === 'wide';

const wlthSyncWideLayoutButton = () => {
  const btn = wlthEl<HTMLButtonElement>('btn-layout-wide');
  if (!btn) return;
  const wide = wlthIsWideLayout();
  btn.setAttribute('aria-pressed', String(wide));
  const label = wide ? 'Switch to standard layout' : 'Switch to wide studio layout';
  btn.title = label;
  btn.setAttribute('aria-label', label);
};

const wlthApplyWideLayout = (wide: boolean, persist = true) => {
  if (wide) {
    document.documentElement.setAttribute('data-layout', 'wide');
  } else {
    document.documentElement.removeAttribute('data-layout');
  }
  if (persist) {
    try {
      localStorage.setItem(WLTH_LAYOUT_KEY, wide ? 'wide' : 'standard');
      localStorage.removeItem(WLTH_LEGACY_LAYOUT_KEY);
    } catch {
      /* ignore */
    }
  }
  wlthSyncWideLayoutButton();
  requestAnimationFrame(() => wlthChartsManager?.drawAll());
};

const wlthInitLayout = () => {
  try {
    const saved = localStorage.getItem(WLTH_LAYOUT_KEY) || localStorage.getItem(WLTH_LEGACY_LAYOUT_KEY);
    if (saved === 'wide') {
      document.documentElement.setAttribute('data-layout', 'wide');
    } else if (saved === 'standard') {
      document.documentElement.removeAttribute('data-layout');
    }
  } catch {
    /* ignore */
  }
  wlthSyncWideLayoutButton();
};

// ---------- Atelier Financial Suite switcher (Home button) ----------

const wlthSetSuitePopoverOpen = (open: boolean, options?: { focusFirst?: boolean; returnFocus?: boolean }) => {
  const switcher = wlthEl('brand-switcher');
  const trigger = wlthEl('btn-suite-menu');
  const popover = wlthEl('suite-popover');
  if (!switcher || !trigger || !popover) return;
  popover.hidden = !open;
  switcher.classList.toggle('is-open', open);
  trigger.setAttribute('aria-expanded', String(open));
  if (open) {
    wlthSetThemePopoverOpen(false);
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

const wlthToggleSuitePopover = () => {
  const popover = wlthEl('suite-popover');
  if (!popover) return;
  wlthSetSuitePopoverOpen(popover.hidden);
};

const wlthBindSuiteSwitcher = () => {
  const switcher = wlthEl('brand-switcher');
  const brandTrigger = wlthEl('brand-trigger');
  const triggerBtn = wlthEl('btn-suite-menu');
  const popover = wlthEl('suite-popover');
  if (!switcher || !brandTrigger || !triggerBtn || !popover) return;

  brandTrigger.addEventListener('click', (e) => {
    e.stopPropagation();
    wlthToggleSuitePopover();
  });

  triggerBtn.addEventListener('keydown', (e) => {
    if (e.key === 'ArrowDown' || e.key === 'Enter' || e.key === ' ') {
      if (popover.hidden) {
        e.preventDefault();
        wlthSetSuitePopoverOpen(true, { focusFirst: true });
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
      wlthSetSuitePopoverOpen(false, { returnFocus: true });
    }
  });

  popover.querySelector<HTMLElement>('[data-suite-current]')?.addEventListener('click', () => {
    wlthSetSuitePopoverOpen(false, { returnFocus: true });
  });

  // Flush state synchronously before same-tab navigation so values are always preserved on return
  popover.querySelectorAll<HTMLAnchorElement>('[data-suite-link]').forEach((link) => {
    link.addEventListener('click', () => {
      if (document.activeElement instanceof HTMLElement && document.activeElement !== link) {
        document.activeElement.blur();
      }
      if (!wlthHydratedFromUrl || wlthHasPendingSave) {
        wlthSaveNow();
      }
      wlthSetSuitePopoverOpen(false);
    });
  });

  switcher.addEventListener('focusout', (e) => {
    const next = e.relatedTarget as Node | null;
    if (!popover.hidden && next && !switcher.contains(next)) {
      wlthSetSuitePopoverOpen(false);
    }
  });

  document.addEventListener('click', (e) => {
    if (!popover.hidden && e.target instanceof Node && !switcher.contains(e.target)) {
      wlthSetSuitePopoverOpen(false);
    }
  });

  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && !popover.hidden) {
      e.preventDefault();
      wlthSetSuitePopoverOpen(false, { returnFocus: true });
    }
  });
};

// ---------- Toast ----------

const wlthShowToast = (message: string, options?: { actionLabel?: string; onAction?: () => void }) => {
  const toast = wlthEl('toast');
  if (!toast) return;
  clearTimeout(wlthToastTimer);
  const hasAction = Boolean(options?.actionLabel && options?.onAction);
  toast.innerHTML = `<span class="toast-msg">${wlthEscapeHtml(message)}</span>`;
  toast.classList.toggle('has-action', hasAction);

  if (hasAction && options?.actionLabel && options?.onAction) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'toast-action';
    btn.textContent = options.actionLabel;
    btn.addEventListener('click', () => {
      clearTimeout(wlthToastTimer);
      toast.hidden = true;
      toast.classList.remove('has-action');
      options.onAction?.();
    });
    toast.appendChild(btn);
  }

  toast.hidden = false;
  wlthToastTimer = setTimeout(() => {
    toast.hidden = true;
    toast.classList.remove('has-action');
  }, hasAction ? 5200 : 2800);
};

// ---------- Form & Slider Synchronization ----------

const setSliderFill = (slider: HTMLInputElement) => {
  const min = parseFloat(slider.min) || 0;
  const max = parseFloat(slider.max) || 100;
  const val = parseFloat(slider.value) || 0;
  const pct = max > min ? wlthClamp(((val - min) / (max - min)) * 100, 0, 100) : 0;
  slider.style.setProperty('--wlth-slider-pct', `${pct}%`);
};

const wlthSetField = (el: HTMLInputElement | HTMLSelectElement, value: string, force = false) => {
  if ((force || document.activeElement !== el) && el.value !== value) {
    el.value = value;
  }
};

const syncFormControls = (a: WealthAnalysis, forceInputs = false) => {
  const inp = a.inputs;
  const cur = inp.currency;
  const sym = WLTH_CURRENCIES[cur].symbol;
  const freq = WLTH_FREQUENCIES[inp.frequency];

  // Currency symbols
  document.querySelectorAll<HTMLElement>('[data-currency]').forEach((el) => {
    if (el.textContent !== sym) el.textContent = sym;
  });

  // Mode segmented switcher
  document.querySelectorAll<HTMLButtonElement>('.seg-btn[data-mode]').forEach((btn) => {
    const active = btn.dataset.mode === inp.mode;
    btn.classList.toggle('active', active);
    btn.setAttribute('aria-checked', String(active));
    btn.tabIndex = active ? 0 : -1;
  });

  // Mode panels visibility
  document.querySelectorAll<HTMLElement>('[data-show]').forEach((el) => {
    el.hidden = el.dataset.show !== inp.mode;
  });

  // Lump sum timing switch
  document.querySelectorAll<HTMLButtonElement>('.seg-btn[data-lump-timing]').forEach((btn) => {
    const active = btn.dataset.lumpTiming === inp.lumpSumTiming;
    btn.classList.toggle('active', active);
    btn.setAttribute('aria-checked', String(active));
    btn.tabIndex = active ? 0 : -1;
  });

  // Sync all [data-key] inputs
  document.querySelectorAll<HTMLInputElement | HTMLSelectElement>('[data-key]').forEach((el) => {
    const key = el.dataset.key as keyof WealthInputs;
    const val = inp[key];
    const isZeroPlaceholder = el instanceof HTMLInputElement && el.placeholder === '0';
    if (el.dataset.format === 'currency') {
      const n = Number(val);
      const formatted = n === 0 && isZeroPlaceholder ? '' : wlthFormatCurrencyInput(n);
      wlthSetField(el, formatted, forceInputs);
    } else if (WLTH_TEXT_KEYS.has(key)) {
      wlthSetField(el, String(val ?? ''), forceInputs);
    } else {
      const n = Number(val);
      const formatted = n === 0 && isZeroPlaceholder ? '' : String(wlthRound2(n));
      wlthSetField(el, formatted, forceInputs);
    }
  });

  // Sync #in-end-age step dynamically so fractional switched ages (<1y Date→Age) stay natively valid
  const endAgeInput = wlthEl<HTMLInputElement>('in-end-age');
  if (endAgeInput) {
    endAgeInput.step = Number.isInteger(inp.endAge) ? '1' : '0.1';
  }

  // Sliders sync
  const slStartAge = wlthEl<HTMLInputElement>('slider-start-age');
  slStartAge.value = String(wlthClamp(inp.startAge, 0, 75));
  setSliderFill(slStartAge);

  const slEndAge = wlthEl<HTMLInputElement>('slider-end-age');
  slEndAge.value = String(wlthClamp(inp.endAge, 10, 95));
  setSliderFill(slEndAge);

  const slContrib = wlthEl<HTMLInputElement>('slider-contribution');
  slContrib.max = String(freq.sliderMax);
  slContrib.step = String(freq.sliderStep);
  slContrib.value = String(wlthClamp(inp.contributionAmount, 0, freq.sliderMax));
  setSliderFill(slContrib);

  const slReturn = wlthEl<HTMLInputElement>('slider-return');
  slReturn.value = String(wlthClamp(inp.annualReturn, 0, 16));
  setSliderFill(slReturn);

  const slEsc = wlthEl<HTMLInputElement>('slider-escalation');
  slEsc.value = String(wlthClamp(inp.annualEscalation, 0, 10));
  setSliderFill(slEsc);

  // Horizon badges
  const horizonStr =
    a.plan.horizonYears > 0
      ? `${formatYearsShort(a.plan.horizonYears)} · ${a.plan.startDate.getFullYear()} → ${a.plan.endDate.getFullYear()}`
      : 'Set end > start';
  wlthEl('horizon-badge-age').textContent = horizonStr;
  wlthEl('horizon-badge-date').textContent =
    a.plan.horizonMonths > 0
      ? wlthFormatDuration(a.plan.horizonMonths)
      : a.plan.horizonYears > 0
        ? formatYearsShort(a.plan.horizonYears)
        : 'End must follow start';

  // Contribution annualized equivalent badge (reflects Year-1 age step & active step-ups)
  const yr1ContribAmt = recurringContributionAt(inp, 1, inp.startAge);
  const yr1Annual = yr1ContribAmt * freq.perYear;
  const yr1Daily = yr1Annual / 365.25;
  if (yr1ContribAmt > 0) {
    const steppedSuffix = a.finalRecurringAmount > yr1ContribAmt + 0.5 ? ' · stepped' : '';
    wlthEl('contrib-equiv-badge').textContent = `${wlthFormatCompactMoney(yr1Annual, cur)}/yr · ${wlthFormatMoney(
      yr1Daily,
      cur,
      yr1Daily < 10
    )}/day${steppedSuffix}`;
  } else if (a.hasStepUps && a.finalRecurringAmount > 0) {
    wlthEl('contrib-equiv-badge').textContent = `Starts ${wlthFormatCompactMoney(0, cur)} · stepped to ${wlthFormatCompactMoney(
      a.finalRecurringAmount,
      cur
    )}${freq.shortLabel}`;
  } else {
    wlthEl('contrib-equiv-badge').textContent = 'No recurring deposits';
  }

  // Starting sum subtle tag
  wlthEl('starting-sum-share').textContent =
    inp.startingSum > 0 && a.plan.totalInvested > 0
      ? `${Math.round((inp.startingSum / a.plan.totalInvested) * 100)}% of total cash in`
      : '';

  // Dynamic contribution presets tailored to active frequency
  document.querySelectorAll<HTMLButtonElement>('[data-contrib-preset]').forEach((btn, idx) => {
    const presetVal = freq.presets[idx];
    if (presetVal === undefined) return;
    btn.textContent = wlthFormatCompactMoney(presetVal, cur);
    btn.dataset.presetValue = String(presetVal);
    btn.classList.toggle('active', Math.abs(inp.contributionAmount - presetVal) < 0.01);
  });

  // Target age pills
  document.querySelectorAll<HTMLButtonElement>('[data-target-age]').forEach((btn) => {
    const v = parseFloat(btn.dataset.targetAge || '0');
    btn.classList.toggle('active', inp.mode === 'age' && Math.abs(inp.endAge - v) < 0.01);
  });

  // Date horizon year pills
  document.querySelectorAll<HTMLButtonElement>('[data-horizon-years]').forEach((btn) => {
    const v = parseFloat(btn.dataset.horizonYears || '0');
    btn.classList.toggle('active', inp.mode === 'date' && Math.abs(a.plan.horizonYears - v) < 0.15);
  });

  // Starting sum pills
  document.querySelectorAll<HTMLButtonElement>('[data-starting]').forEach((btn) => {
    const v = parseFloat(btn.dataset.starting || '0');
    btn.textContent = v === 0 ? `${sym}0` : wlthFormatCompactMoney(v, cur);
    btn.classList.toggle('active', Math.abs(inp.startingSum - v) < 0.01);
  });

  // Market return benchmark pills & hint
  const real7EquivNominal = buildReal7PresetPatch(inp.inflationRate, inp.feeRate, inp.compounding).equivNominal;
  const isReal7Active =
    inp.showRealDollars && inp.inflationRate > 0 && Math.abs(inp.annualReturn - real7EquivNominal) < 0.05;
  const matchedBench = isReal7Active
    ? WLTH_MARKET_BENCHMARKS.find((b) => b.id === 'sp500-real')
    : WLTH_MARKET_BENCHMARKS.find(
        (b) =>
          Math.abs(b.annualReturn - inp.annualReturn) < 0.05 &&
          (b.id !== 'sp500-real' || inp.inflationRate === 0)
      );
  document.querySelectorAll<HTMLButtonElement>('[data-return]').forEach((btn) => {
    const v = parseFloat(btn.dataset.return || '0');
    const active =
      Math.abs(v - 7) < 0.05
        ? isReal7Active || (inp.inflationRate === 0 && Math.abs(inp.annualReturn - v) < 0.05)
        : !isReal7Active && Math.abs(inp.annualReturn - v) < 0.05;
    btn.classList.toggle('active', active);
  });
  const realNet = a.plan.realEffectiveAnnualReturn;
  wlthEl('return-hint').textContent = matchedBench
    ? `${matchedBench.description}${
        matchedBench.id === 'sp500-real' && inp.inflationRate === 0
          ? ` Inflation set to 0% to avoid double-deflating · Net return after ${inp.feeRate}% fee: ${realNet.toFixed(1)}%/yr.`
          : ` Net real return after ${inp.inflationRate}% inflation & ${inp.feeRate}% fee: ${realNet.toFixed(1)}%/yr.`
      }`
    : `Custom rate (${inp.annualReturn}% nominal). Net real return after ${inp.inflationRate}% inflation & ${inp.feeRate}% fee: ${realNet.toFixed(1)}%/yr.`;

  // Fee preset pills
  document.querySelectorAll<HTMLButtonElement>('[data-fee]').forEach((btn) => {
    const v = parseFloat(btn.dataset.fee || '0');
    btn.classList.toggle('active', Math.abs(inp.feeRate - v) < 0.005);
  });

  // Hero Today's Dollars switch
  const realToggle = wlthEl<HTMLInputElement>('toggle-real-dollars');
  if (realToggle.checked !== inp.showRealDollars) realToggle.checked = inp.showRealDollars;

  // Period schedule switch label (Monthly / Bi-Weekly / Weekly / Yearly)
  const periodBtn = wlthEl('schedule-btn-period');
  periodBtn.textContent = inp.frequency === 'yearly' ? 'Periods' : freq.label;
  periodBtn.hidden = inp.frequency === 'yearly';
  if (inp.frequency === 'yearly' && wlthScheduleView === 'period') {
    wlthScheduleView = 'yearly';
    syncScheduleSwitch();
  }

  // Dynamic frequency suffixes inside step-up controls
  document.querySelectorAll<HTMLElement>('[data-freq-short]').forEach((el) => {
    if (el.textContent !== freq.shortLabel) el.textContent = freq.shortLabel;
  });

  syncStepUpControls(a, forceInputs);
};

// ---------- Age & Time-Frame Deposit Step-Up Controls ----------

const milestonesMatch = (
  a: ReadonlyArray<{ age: number; amount: number }>,
  b: ReadonlyArray<{ age: number; amount: number }>
): boolean => {
  if (a.length !== b.length) return false;
  const sa = a.slice().sort((x, y) => x.age - y.age);
  const sb = b.slice().sort((x, y) => x.age - y.age);
  return sa.every((m, idx) => Math.abs(m.age - sb[idx]!.age) < 0.05 && Math.abs(m.amount - sb[idx]!.amount) < 0.5);
};

const syncStepUpControls = (a: WealthAnalysis, forceInputs = false) => {
  const inp = a.inputs;
  const cur = inp.currency;
  const sym = WLTH_CURRENCIES[cur].symbol;
  const freq = WLTH_FREQUENCIES[inp.frequency];
  const real = inp.showRealDollars;
  const boostVal = real ? a.realStepUpAdvantage : a.stepUpAdvantage;

  // --- 1. Step up by Age ---
  const ageCard = wlthEl('age-step-card');
  const ageToggle = wlthEl<HTMLInputElement>('toggle-age-step');
  const agePanel = wlthEl('age-step-panel');
  const ageBoost = wlthEl('age-step-boost');
  ageCard.classList.toggle('is-active', inp.ageStepEnabled);
  if (ageToggle.checked !== inp.ageStepEnabled) ageToggle.checked = inp.ageStepEnabled;
  agePanel.hidden = !inp.ageStepEnabled;

  const year1Start = recurringContributionAt(inp, 1, inp.startAge);
  if (inp.ageStepEnabled && inp.ageStepMilestones.length > 0) {
    const sorted = inp.ageStepMilestones.slice().sort((x, y) => x.age - y.age);
    const effectiveEndAge = inp.startAge + a.plan.horizonYears;
    const activeSteps = getEffectiveAgeMilestones(inp, a.plan.horizonYears, inp.startAge);
    const pastTargetCount = sorted.filter((m) => m.age > effectiveEndAge - 1e-6 || !activeSteps.includes(m) && m.age > inp.startAge + 1e-6).length;
    const dateAgeRef = inp.mode === 'date' ? ` · from age ${inp.startAge}` : '';
    if (activeSteps.length > 0) {
      const firstAge = activeSteps[0]!.age;
      const lastStep = activeSteps[activeSteps.length - 1]!;
      const skippedNote = pastTargetCount > 0 ? ` · ${pastTargetCount} past target` : '';
      wlthEl('age-step-summary').textContent = `${activeSteps.length} active step${activeSteps.length === 1 ? '' : 's'} · Age ${firstAge}→${
        lastStep.age
      } (${wlthFormatCompactMoney(year1Start, cur)} → ${wlthFormatCompactMoney(lastStep.amount, cur)}${freq.shortLabel})${skippedNote}${dateAgeRef}`;
    } else {
      wlthEl('age-step-summary').textContent = `0 active steps (${sorted.length} past target age ${Math.round(effectiveEndAge * 10) / 10})${dateAgeRef}`;
    }
    wlthEl('age-step-trail').textContent = `${wlthFormatCompactMoney(year1Start, cur)} → ${wlthFormatCompactMoney(
      a.finalRecurringAmount,
      cur
    )}${freq.shortLabel}`;
  } else {
    wlthEl('age-step-summary').textContent =
      inp.mode === 'date'
        ? `Jump deposits at key ages (from age ${inp.startAge})`
        : 'Jump deposits to target amounts at key ages';
    wlthEl('age-step-trail').textContent = '';
  }

  const combinedWithEscalation = inp.annualEscalation > 0;
  const combinedWithOtherStepUps = combinedWithEscalation || (inp.intervalStepEnabled && inp.intervalStepAmount > 0);
  if (inp.ageStepEnabled && boostVal >= 100) {
    ageBoost.hidden = false;
    ageBoost.textContent = `+${wlthFormatCompactMoney(boostVal, cur)}${combinedWithOtherStepUps ? ' total' : ''}`;
  } else {
    ageBoost.hidden = true;
  }

  // Highlight matching Age preset pill or Custom
  const agePresets = WLTH_AGE_STEP_PRESETS_BY_FREQ[inp.frequency];
  let matchedAgePresetId: string | null = null;
  for (const p of agePresets) {
    if (milestonesMatch(inp.ageStepMilestones, p.milestones)) {
      matchedAgePresetId = p.id;
      break;
    }
  }
  document.querySelectorAll<HTMLButtonElement>('[data-age-preset]').forEach((btn) => {
    const id = btn.dataset.agePreset || '';
    const active = id === 'custom' ? matchedAgePresetId === null : matchedAgePresetId === id;
    btn.classList.toggle('active', active);
  });

  // Render editable Age Milestone rows without disrupting active typing focus
  const ageListEl = wlthEl('age-step-list');
  const listKey = `${inp.ageStepMilestones.length}|${cur}|${inp.frequency}`;
  const isEditingAgeList = ageListEl.contains(document.activeElement);
  if (forceInputs || listKey !== wlthLastAgeListKey || !isEditingAgeList) {
    if (listKey !== wlthLastAgeListKey) {
      wlthLastAgeListKey = listKey;
      ageListEl.innerHTML = inp.ageStepMilestones
        .map(
          (m, idx) => `
        <div class="age-step-row" role="listitem">
          <div class="input-wrap compact-wrap">
            <span class="prefix">Age</span>
            <input type="number" class="age-step-age" data-step-idx="${idx}" min="0" max="105" step="1" value="${m.age}" aria-label="Age for step ${idx + 1}" />
          </div>
          <span class="age-step-arrow" aria-hidden="true">→</span>
          <div class="input-wrap compact-wrap has-suffix">
            <span class="prefix">${wlthEscapeHtml(sym)}</span>
            <input type="text" class="age-step-amount" data-step-idx="${idx}" data-format="currency" inputmode="decimal" value="${wlthFormatCurrencyInput(
              m.amount,
              0
            )}" aria-label="Deposit amount for step ${idx + 1}" />
            <span class="suffix">${wlthEscapeHtml(freq.shortLabel)}</span>
          </div>
          <button type="button" class="age-step-remove" data-remove-step="${idx}" title="Remove age step" aria-label="Remove age step ${idx + 1}">×</button>
        </div>`
        )
        .join('');
    } else {
      const ageInputs = ageListEl.querySelectorAll<HTMLInputElement>('.age-step-age');
      const amtInputs = ageListEl.querySelectorAll<HTMLInputElement>('.age-step-amount');
      inp.ageStepMilestones.forEach((m, idx) => {
        if (ageInputs[idx]) wlthSetField(ageInputs[idx]!, String(m.age), forceInputs);
        if (amtInputs[idx]) wlthSetField(amtInputs[idx]!, wlthFormatCurrencyInput(m.amount, 0), forceInputs);
      });
    }
  }

  // --- 2. Step up by Time Frame ---
  const intCard = wlthEl('interval-step-card');
  const intToggle = wlthEl<HTMLInputElement>('toggle-interval-step');
  const intPanel = wlthEl('interval-step-panel');
  const intBoost = wlthEl('interval-step-boost');
  intCard.classList.toggle('is-active', inp.intervalStepEnabled);
  if (intToggle.checked !== inp.intervalStepEnabled) intToggle.checked = inp.intervalStepEnabled;
  intPanel.hidden = !inp.intervalStepEnabled;

  if (inp.intervalStepEnabled && inp.intervalStepAmount > 0) {
    wlthEl('interval-step-summary').textContent = `+${wlthFormatMoney(inp.intervalStepAmount, cur)}${freq.shortLabel} every ${
      inp.intervalStepYears
    } yr${inp.intervalStepYears === 1 ? '' : 's'}`;
  } else {
    wlthEl('interval-step-summary').textContent = 'Increase deposits every 1, 2, or 5 years';
  }

  if (inp.intervalStepEnabled && boostVal >= 100 && !inp.ageStepEnabled) {
    intBoost.hidden = false;
    intBoost.textContent = `+${wlthFormatCompactMoney(boostVal, cur)}${combinedWithEscalation ? ' total' : ''}`;
  } else if (inp.intervalStepEnabled && inp.ageStepEnabled && inp.intervalStepAmount > 0) {
    intBoost.hidden = false;
    intBoost.textContent = `+${wlthFormatCompactMoney(inp.intervalStepAmount, cur)}/${inp.intervalStepYears}y`;
  } else {
    intBoost.hidden = true;
  }

  // Combo presets (e.g. +$25 / 1y, +$50 / 2y, +$150 / 5y)
  const intPresets = WLTH_INTERVAL_STEP_PRESETS_BY_FREQ[inp.frequency];
  document.querySelectorAll<HTMLButtonElement>('[data-interval-preset]').forEach((btn) => {
    const id = btn.dataset.intervalPreset || '';
    const preset = intPresets.find((p) => p.id === id);
    if (!preset) return;
    btn.textContent = `+${wlthFormatCompactMoney(preset.amount, cur)} / ${preset.everyYears}y`;
    btn.classList.toggle(
      'active',
      inp.intervalStepYears === preset.everyYears && Math.abs(inp.intervalStepAmount - preset.amount) < 0.01
    );
  });

  // Cadence pills (1 yr, 2 yrs, 3 yrs, 5 yrs, 10 yrs)
  document.querySelectorAll<HTMLButtonElement>('[data-interval-years]').forEach((btn) => {
    const yrs = parseInt(btn.dataset.intervalYears || '2', 10);
    btn.classList.toggle('active', inp.intervalStepYears === yrs);
  });

  // Step amount pills
  const amtPresets = WLTH_INTERVAL_AMOUNT_PILLS_BY_FREQ[inp.frequency];
  document.querySelectorAll<HTMLButtonElement>('[data-interval-amt-idx]').forEach((btn, idx) => {
    const amt = amtPresets[idx];
    if (amt === undefined) return;
    btn.textContent = `+${wlthFormatCompactMoney(amt, cur)}`;
    btn.dataset.intervalAmtVal = String(amt);
    btn.classList.toggle('active', Math.abs(inp.intervalStepAmount - amt) < 0.01);
  });

  // Live preview trajectory line (honors actual deposit years, Age Step-Ups, and % raises)
  const previewEl = wlthEl('interval-step-preview');
  if (inp.intervalStepEnabled && inp.intervalStepAmount > 0 && a.plan.horizonYears > 0) {
    const fullPeriods = Math.floor(a.plan.horizonYears * a.plan.periodsPerYear + 1e-9);
    const activePeriodCount = inp.contributionTiming === 'start' ? a.plan.totalPeriods : fullPeriods;
    const lastActiveYear = activePeriodCount > 0 ? Math.floor((activePeriodCount - 1) / a.plan.periodsPerYear) + 1 : 0;
    let stepCount = 0;
    if (lastActiveYear >= 2) {
      if (inp.ageStepEnabled && inp.ageStepMilestones.length > 0) {
        const sortedMilestones = inp.ageStepMilestones.slice().sort((x, y) => x.age - y.age);
        const stepsAtYear = (yr: number): number => {
          const elapsed = yr - 1;
          const curAge = inp.startAge + elapsed;
          let sinceBase = elapsed;
          for (const m of sortedMilestones) {
            if (m.age <= curAge + 1e-6) sinceBase = Math.min(elapsed, Math.max(0, curAge - m.age));
          }
          return Math.floor((sinceBase + 1e-9) / inp.intervalStepYears);
        };
        for (let yr = 2; yr <= lastActiveYear; yr++) {
          if (stepsAtYear(yr) > stepsAtYear(yr - 1)) stepCount += 1;
        }
      } else {
        stepCount = Math.floor((lastActiveYear - 1) / inp.intervalStepYears);
      }
    }
    const endRate =
      lastActiveYear > 0
        ? recurringContributionAt(inp, lastActiveYear, inp.startAge)
        : inp.contributionAmount;
    const escNote = combinedWithEscalation ? ` incl. +${inp.annualEscalation}%/yr` : '';
    const boostHtml =
      !inp.ageStepEnabled && boostVal >= 100
        ? ` (<strong>+${wlthFormatCompactMoney(boostVal, cur)}</strong>${combinedWithEscalation ? ' incl. % raise' : ' vs. flat'})`
        : '';
    previewEl.innerHTML = `${stepCount} step-up${stepCount === 1 ? '' : 's'} over ${formatYearsShort(
      a.plan.horizonYears
    )}: <strong>${wlthEscapeHtml(wlthFormatMoney(year1Start, cur))} → ${wlthEscapeHtml(
      wlthFormatMoney(endRate, cur)
    )}${wlthEscapeHtml(freq.shortLabel)}</strong>${wlthEscapeHtml(escNote)}${boostHtml}`;
  } else {
    previewEl.textContent = '';
  }
};

// ---------- Hero, Stats, Delta Badges, Advantage, Notes ----------

const wlthSetDeltaBadge = (el: HTMLElement, text: string | null, sentiment: 'better' | 'worse' | 'neutral') => {
  if (!text) {
    el.hidden = true;
    el.textContent = '';
    return;
  }
  el.hidden = false;
  el.textContent = text;
  el.classList.remove('better', 'worse', 'neutral');
  el.classList.add(sentiment);
};

const renderPinnedBar = (a: WealthAnalysis) => {
  const bar = wlthEl('pinned-bar');
  const pinBtn = wlthEl('btn-pin');
  const pinText = wlthEl('btn-pin-text');
  const isPinned = Boolean(wlthPinnedState && wlthPinnedAnalysis);

  pinBtn.classList.toggle('is-pinned', isPinned);
  pinBtn.setAttribute('aria-pressed', String(isPinned));
  pinBtn.title = isPinned ? 'Unpin Plan A comparison' : 'Pin current plan as Plan A to compare against changes';
  pinText.textContent = isPinned ? 'Pinned · Clear' : 'Pin to compare';

  if (!isPinned || !wlthPinnedAnalysis) {
    bar.hidden = true;
    return;
  }

  bar.hidden = false;
  const p = wlthPinnedAnalysis.inputs;
  const freq = WLTH_FREQUENCIES[p.frequency];
  const pinCur = p.currency;
  const horizonLabel =
    p.mode === 'age'
      ? `Age ${p.startAge}→${Math.round((p.startAge + wlthPinnedAnalysis.plan.horizonYears) * 10) / 10}`
      : `${formatYearsShort(wlthPinnedAnalysis.plan.horizonYears)}`;
  wlthEl('pinned-bar-meta').textContent = `· ${horizonLabel} · ${wlthFormatCompactMoney(p.contributionAmount, pinCur)}${
    freq.shortLabel
  } @ ${p.annualReturn}% (${wlthFormatCompactMoney(activeBalance(wlthPinnedAnalysis.plan, a.inputs.showRealDollars), pinCur)})`;
};

const renderResults = (a: WealthAnalysis) => {
  const inp = a.inputs;
  const cur = inp.currency;
  const real = inp.showRealDollars;
  const freq = WLTH_FREQUENCIES[inp.frequency];

  // Hero Label
  const displayEndAge = Math.round((inp.startAge + a.plan.horizonYears) * 10) / 10;
  const targetDescriptor =
    inp.mode === 'age'
      ? `AT AGE ${displayEndAge}`
      : `BY ${wlthFormatMonthYear(a.plan.endDate, cur).toUpperCase()}`;
  wlthEl('hero-label').textContent = real
    ? `TODAY'S PURCHASING POWER ${targetDescriptor}`
    : `PROJECTED WEALTH ${targetDescriptor}`;

  if (!a.hasPlan) {
    wlthEl('out-ending-wealth').textContent = '—';
    wlthEl('out-horizon-tag').textContent = '';
    wlthEl('out-hero-sub').textContent = 'Enter a starting sum or recurring deposit to see compounding growth.';
    wlthEl('out-multiplier-pill').textContent = '—';
    wlthEl('out-real-companion').textContent = '';
    wlthEl('out-print-meta').textContent = '';
    wlthEl('out-invested').textContent = '—';
    wlthEl('out-invested-sub').textContent = '';
    wlthEl('out-growth').textContent = '—';
    wlthEl('out-growth-sub').textContent = '';
    wlthEl('out-income').textContent = '—';
    wlthEl('out-income-sub').textContent = '';
    wlthEl('advantage-card').hidden = true;
    wlthEl('hero-delta-row').hidden = true;
    wlthEl('delta-invested').hidden = true;
    wlthEl('delta-growth').hidden = true;
    wlthEl('delta-income-stat').hidden = true;
    wlthEl('bar-start').style.width = '0%';
    wlthEl('bar-contrib').style.width = '0%';
    wlthEl('bar-growth').style.width = '0%';
    wlthEl('legend-bar-start').hidden = true;
    wlthEl('out-bar-start').textContent = '—';
    wlthEl('out-bar-contrib').textContent = '—';
    wlthEl('out-bar-growth').textContent = '—';
    wlthEl('out-wealth-ratio').textContent = '—';
    wlthEl('out-real-rate-tag').textContent = '';
    wlthEl('wealth-ledger-list').innerHTML = '';
    return;
  }

  const endBal = activeBalance(a.plan, real);
  const lastRow = a.plan.rows[a.plan.rows.length - 1];
  const investedDisplay = real && lastRow ? lastRow.realCumulativeContributed : a.plan.totalInvested;
  const growthDisplay = real ? a.plan.realTotalGrowth : a.plan.totalGrowth;
  const growthShareDisplay = endBal > 0 ? Math.max(0, (growthDisplay / endBal) * 100) : 0;
  const multiplierDisplay = investedDisplay > 0 ? endBal / investedDisplay : 0;
  const incomeDisplay = real ? a.plan.realMonthlySafeWithdrawal : a.plan.monthlySafeWithdrawal;
  const annualIncomeDisplay = real ? a.plan.realAnnualSafeWithdrawal : a.plan.annualSafeWithdrawal;

  const endingWealthText = wlthFormatMoney(endBal, cur);
  const outEndingEl = wlthEl('out-ending-wealth');
  outEndingEl.textContent = endingWealthText;
  const heroAmtEl = outEndingEl.closest('.hero-amount');
  if (heroAmtEl) {
    heroAmtEl.classList.toggle('is-long', endingWealthText.length >= 15);
    heroAmtEl.classList.toggle('is-xlong', endingWealthText.length >= 19);
  }
  wlthEl('out-horizon-tag').textContent = `in ${formatYearsShort(a.plan.horizonYears)}`;
  wlthEl('out-hero-sub').textContent =
    growthDisplay <= -0.5
      ? `${wlthFormatMoney(investedDisplay, cur)} invested · ${wlthFormatSignedMoney(growthDisplay, cur)} net loss${
          real ? " · today's $" : ''
        }`
      : `${wlthFormatMoney(investedDisplay, cur)} invested · ${wlthFormatSignedMoney(
          growthDisplay,
          cur
        )} compound growth (${growthShareDisplay.toFixed(1)}%)${real ? " · today's $" : ''}`;

  wlthEl('out-multiplier-pill').textContent = `${formatMultiplier(multiplierDisplay)} your money`;
  wlthEl('out-real-companion').textContent = real
    ? `Nominal future value: ${wlthFormatMoney(a.plan.endingBalance, cur)}`
    : inp.inflationRate > 0
      ? `Today's purchasing power: ${wlthFormatMoney(a.plan.realEndingBalance, cur)}`
      : `Zero inflation assumed`;

  // Print metadata line (includes active Accelerate modifiers)
  const printMods: string[] = [];
  if (inp.ageStepEnabled && inp.ageStepMilestones.length > 0) {
    const stepsText = inp.ageStepMilestones
      .slice()
      .sort((x, y) => x.age - y.age)
      .map((m) => `Age ${m.age}→${wlthFormatCompactMoney(m.amount, cur)}`)
      .join(', ');
    printMods.push(`Age step-ups (${stepsText})`);
  }
  if (inp.intervalStepEnabled && inp.intervalStepAmount > 0) {
    printMods.push(
      `+${wlthFormatMoney(inp.intervalStepAmount, cur)}${freq.shortLabel} every ${inp.intervalStepYears} yr${
        inp.intervalStepYears === 1 ? '' : 's'
      }`
    );
  }
  if (inp.annualEscalation > 0) printMods.push(`+${inp.annualEscalation}%/yr raise`);
  if (inp.annualLumpSum > 0) printMods.push(`+${wlthFormatMoney(inp.annualLumpSum, cur)}/yr bonus`);
  if (inp.oneTimeBoost > 0 && (!inp.oneTimeBoostDate || inp.oneTimeBoostDate <= toIsoDate(a.plan.endDate))) {
    printMods.push(`+${wlthFormatMoney(inp.oneTimeBoost, cur)} windfall`);
  }
  const printModsStr = printMods.length ? ` · ${printMods.join(' · ')}` : '';
  wlthEl('out-print-meta').textContent = `Plan: ${
    inp.mode === 'age'
      ? `Age ${inp.startAge}→${displayEndAge}`
      : `${toIsoDate(a.plan.startDate)}→${toIsoDate(a.plan.endDate)}`
  } (${formatYearsShort(a.plan.horizonYears)}) · ${wlthFormatMoney(inp.startingSum, cur)} start + ${wlthFormatMoney(
    inp.contributionAmount,
    cur
  )}${freq.shortLabel}${printModsStr} · ${inp.annualReturn}% return · ${inp.feeRate}% fee · ${inp.inflationRate}% inflation`;

  // Stat 1: Total Invested (reconciles with Hero + Stat 2 in Today's Dollars mode)
  const year1Start = recurringContributionAt(inp, 1, inp.startAge);
  wlthEl('out-invested').textContent = wlthFormatMoney(investedDisplay, cur);
  wlthEl('out-invested-sub').textContent = real
    ? `Today's $ cost · ${wlthFormatCompactMoney(a.plan.totalInvested, cur)} nominal put in`
    : a.hasStepUps && a.finalRecurringAmount > year1Start + 0.5
      ? `${wlthFormatCompactMoney(year1Start, cur)} → ${wlthFormatCompactMoney(a.finalRecurringAmount, cur)}${freq.shortLabel} stepped`
      : inp.startingSum > 0 && a.plan.totalContributions > 0
        ? `${wlthFormatCompactMoney(inp.startingSum, cur)} start + ${wlthFormatCompactMoney(a.plan.totalContributions, cur)} deposits`
        : inp.startingSum > 0
          ? 'Lump sum starting capital only'
          : `${wlthFormatMoney(year1Start, cur)}${freq.shortLabel} recurring`;

  // Stat 2: Compound Growth (or Net Loss when returns are negative)
  const outGrowthEl = wlthEl('out-growth');
  const isNetLoss = growthDisplay <= -0.5;
  outGrowthEl.textContent = wlthFormatSignedMoney(growthDisplay, cur);
  outGrowthEl.classList.toggle('stat-value-loss', isNetLoss);
  outGrowthEl.classList.toggle('stat-value-good', !isNetLoss);
  wlthEl('out-growth-sub').textContent = real
    ? isNetLoss
      ? `Real loss vs. inflation · ${a.plan.realEffectiveAnnualReturn.toFixed(1)}%/yr`
      : `Real gain above inflation · ${a.plan.realEffectiveAnnualReturn.toFixed(1)}%/yr`
    : isNetLoss
      ? `Net market loss · ${formatMultiplier(a.plan.growthMultiplier)} ending ratio`
      : `${Math.max(0, a.plan.growthSharePct).toFixed(1)}% of final wealth · ${formatMultiplier(a.plan.growthMultiplier)}`;

  // Stat 3: Sustainable Retirement Income (Interactive Goal Trigger)
  wlthEl('out-income-label').textContent = `${inp.safeWithdrawalRate}% Monthly income`;
  wlthEl('out-income').textContent = `${wlthFormatMoney(incomeDisplay, cur)}/mo`;
  wlthEl('out-income-sub').textContent = `${wlthFormatMoney(annualIncomeDisplay, cur)}/yr${real ? " (today's $)" : ''}`;

  // Pinned Plan A Delta Badges
  const heroDeltaRow = wlthEl('hero-delta-row');
  if (wlthPinnedAnalysis && wlthPinnedAnalysis.hasPlan) {
    const cmp = comparePlans(a, wlthPinnedAnalysis);
    heroDeltaRow.hidden = false;
    if (!cmp.sameCurrency) {
      wlthSetDeltaBadge(
        wlthEl('delta-wealth'),
        `Different currency (${wlthPinnedAnalysis.inputs.currency} vs ${cur})`,
        'neutral'
      );
      wlthSetDeltaBadge(wlthEl('delta-income'), null, 'neutral');
      wlthSetDeltaBadge(wlthEl('delta-invested'), null, 'neutral');
      wlthSetDeltaBadge(wlthEl('delta-growth'), null, 'neutral');
      wlthSetDeltaBadge(wlthEl('delta-income-stat'), null, 'neutral');
    } else {
      wlthSetDeltaBadge(
        wlthEl('delta-wealth'),
        Math.abs(cmp.endingDelta) >= 1 ? `${formatSignedCompactMoney(cmp.endingDelta, cur)} vs Plan A` : 'Same as Plan A',
        cmp.endingDelta > 1 ? 'better' : cmp.endingDelta < -1 ? 'worse' : 'neutral'
      );
      wlthSetDeltaBadge(
        wlthEl('delta-income'),
        Math.abs(cmp.monthlyIncomeDelta) >= 1
          ? `${wlthFormatSignedMoney(cmp.monthlyIncomeDelta, cur, false, '/mo')}`
          : null,
        cmp.monthlyIncomeDelta > 1 ? 'better' : cmp.monthlyIncomeDelta < -1 ? 'worse' : 'neutral'
      );
      wlthSetDeltaBadge(
        wlthEl('delta-invested'),
        Math.abs(cmp.investedDelta) >= 1 ? `${formatSignedCompactMoney(cmp.investedDelta, cur)} vs A` : null,
        'neutral'
      );
      wlthSetDeltaBadge(
        wlthEl('delta-growth'),
        Math.abs(cmp.growthDelta) >= 1 ? `${formatSignedCompactMoney(cmp.growthDelta, cur)} vs A` : null,
        cmp.growthDelta > 1 ? 'better' : cmp.growthDelta < -1 ? 'worse' : 'neutral'
      );
      wlthSetDeltaBadge(
        wlthEl('delta-income-stat'),
        Math.abs(cmp.monthlyIncomeDelta) >= 1 ? `${wlthFormatSignedMoney(cmp.monthlyIncomeDelta, cur, false, '/mo')}` : null,
        cmp.monthlyIncomeDelta > 1 ? 'better' : cmp.monthlyIncomeDelta < -1 ? 'worse' : 'neutral'
      );
    }
  } else {
    heroDeltaRow.hidden = true;
    wlthEl('delta-invested').hidden = true;
    wlthEl('delta-growth').hidden = true;
    wlthEl('delta-income-stat').hidden = true;
  }

  // Compounding Advantage Prestige Card
  const advCard = wlthEl('advantage-card');
  const advGrowth = real ? a.plan.realTotalGrowth : a.plan.totalGrowth;
  const advOverHysa = real
    ? a.plan.realEndingBalance - a.hysaBaseline.realEndingBalance
    : a.advantageOverHysa;
  if (advGrowth >= 100) {
    advCard.hidden = false;
    wlthEl('out-advantage-title').textContent = `Compounding creates ${wlthFormatMoney(advGrowth, cur)} in pure market growth${
      real ? " (today's $)" : ''
    }`;
    if (advOverHysa >= 100) {
      wlthEl('out-advantage-sub').textContent = `That's ${wlthFormatMoney(
        advOverHysa,
        cur
      )} more than parking the exact same deposits in a 4.0% savings account.`;
    } else {
      wlthEl('out-advantage-sub').textContent = `Your capital multiplies ${formatMultiplier(
        multiplierDisplay
      )} over ${formatYearsShort(a.plan.horizonYears)}.`;
    }
    const r72El = wlthEl('out-advantage-rule72');
    const activeRatePct = real ? a.plan.realEffectiveAnnualReturn : a.plan.effectiveAnnualReturn;
    const activeDoublingYrs = activeRatePct > 1e-4 ? Math.log(2) / Math.log(1 + activeRatePct / 100) : Infinity;
    if (Number.isFinite(activeDoublingYrs) && activeDoublingYrs < 100) {
      r72El.hidden = false;
      const stepAdv = real ? a.realStepUpAdvantage : a.stepUpAdvantage;
      const stepPart =
        a.hasStepUps && stepAdv >= 100
          ? ` Deposit step-ups add <strong>+${wlthEscapeHtml(
              wlthFormatMoney(stepAdv, cur)
            )}</strong> vs. flat deposits.`
          : '';
      r72El.innerHTML = `At <strong>${activeRatePct.toFixed(2)}%</strong> ${
        real ? 'real' : 'net'
      } annual return, your ${real ? 'purchasing power' : 'money'} doubles every <strong>${activeDoublingYrs.toFixed(
        1
      )} years</strong> (${(a.plan.horizonYears / activeDoublingYrs).toFixed(1)} doublings).${stepPart}`;
    } else {
      r72El.hidden = true;
    }
  } else {
    advCard.hidden = true;
  }

  // Wealth Composition Horizontal Bar & Purchasing Power Ledger (reconciles with active Nominal / Today's $ lens)
  const barStartVal = a.plan.startingSum;
  const lastRealInvested = a.plan.rows[a.plan.rows.length - 1]?.realCumulativeContributed ?? a.plan.totalInvested;
  const barContribVal = real ? Math.max(0, lastRealInvested - barStartVal) : a.plan.totalContributions;
  const barGrowthVal = real ? a.plan.realTotalGrowth : a.plan.totalGrowth;
  const barInvestedTotal = barStartVal + barContribVal;
  const barEndVal = real ? a.plan.realEndingBalance : a.plan.endingBalance;
  const barMult = barInvestedTotal > 0 ? barEndVal / barInvestedTotal : 0;
  const totalPos = Math.max(1, barStartVal + barContribVal + Math.max(0, barGrowthVal));
  const startPct = (barStartVal / totalPos) * 100;
  const contribPct = (barContribVal / totalPos) * 100;
  const growthPct = (Math.max(0, barGrowthVal) / totalPos) * 100;

  wlthEl('bar-start').style.width = `${startPct.toFixed(2)}%`;
  wlthEl('bar-contrib').style.width = `${contribPct.toFixed(2)}%`;
  wlthEl('bar-growth').style.width = `${growthPct.toFixed(2)}%`;
  wlthEl('legend-bar-start').hidden = barStartVal <= 0;

  wlthEl('out-bar-start').textContent = wlthFormatMoney(barStartVal, cur);
  wlthEl('out-bar-contrib').textContent = wlthFormatMoney(barContribVal, cur);
  const barIsLoss = barGrowthVal < -0.5;
  wlthEl('out-bar-growth').textContent = barIsLoss
    ? `−${wlthFormatMoney(Math.abs(barGrowthVal), cur)}`
    : wlthFormatMoney(barGrowthVal, cur);
  const barGrowthLabel = document.getElementById('label-bar-growth');
  if (barGrowthLabel) barGrowthLabel.textContent = barIsLoss ? 'Net loss' : 'Growth';
  const barGrowthSwatch = document.getElementById('swatch-bar-growth');
  if (barGrowthSwatch) {
    barGrowthSwatch.classList.toggle('loss', barIsLoss);
    barGrowthSwatch.classList.toggle('growth', !barIsLoss);
  }
  wlthEl('out-wealth-ratio').textContent = `${formatMultiplier(barMult)} ${real ? 'real ' : ''}wealth multiplier`;
  wlthEl('out-real-rate-tag').textContent = `${a.plan.realEffectiveAnnualReturn.toFixed(1)}% real CAGR`;

  const ledgerRows: Array<{ label: string; value: string; cls?: string }> = [
    { label: 'Projected balance (Nominal)', value: wlthFormatMoney(a.plan.endingBalance, cur) },
    {
      label: `Today's purchasing power (${inp.inflationRate}% inflation)`,
      value: wlthFormatMoney(a.plan.realEndingBalance, cur)
    },
    {
      label: `Annual safe income (${inp.safeWithdrawalRate}% SWR, Nominal)`,
      value: `${wlthFormatMoney(a.plan.annualSafeWithdrawal, cur)}/yr`
    },
    {
      label: `Monthly safe income (Today's dollars)`,
      value: `${wlthFormatMoney(a.plan.realMonthlySafeWithdrawal, cur)}/mo`,
      cls: 'ledger-highlight'
    }
  ];
  if (a.plan.totalFeeDrag >= 1) {
    ledgerRows.push({
      label: `Lifetime fee drag (${inp.feeRate}%/yr, Nominal)`,
      value: `−${wlthFormatMoney(a.plan.totalFeeDrag, cur)}`,
      cls: 'ledger-fee'
    });
  }
  wlthEl('wealth-ledger-list').innerHTML = ledgerRows
    .map(
      (r) =>
        `<div${r.cls ? ` class="${r.cls}"` : ''}><dt>${wlthEscapeHtml(r.label)}</dt><dd>${wlthEscapeHtml(r.value)}</dd></div>`
    )
    .join('');

  // Screen reader summary (calm debounced announcement)
  clearTimeout(wlthSrAnnounceTimer);
  wlthSrAnnounceTimer = setTimeout(() => {
    wlthEl('sr-summary').textContent = `Projected portfolio: ${wlthFormatMoney(endBal, cur)}${
      real ? " in today's dollars" : ''
    }, from ${wlthFormatMoney(investedDisplay, cur)} invested and ${wlthFormatSignedMoney(growthDisplay, cur)} growth.`;
  }, 500);
};

const renderNotes = (a: WealthAnalysis) => {
  const list = wlthEl('notes');
  wlthLastNoteActions = [];
  if (a.notes.length === 0) {
    list.innerHTML = '';
    return;
  }
  list.innerHTML = a.notes
    .map((n, idx) => {
      wlthLastNoteActions[idx] = n.action;
      const btnHtml = n.action
        ? `<button type="button" class="note-action-btn" data-note-action="${idx}">${wlthEscapeHtml(n.action.label)}</button>`
        : '';
      return `<li class="note ${n.level}"><span class="note-text">${wlthEscapeHtml(n.text)}</span>${btnHtml}</li>`;
    })
    .join('');
};

// ---------- Reverse Goal-Seeker ----------

const wlthRenderGoalSeeker = (a: WealthAnalysis) => {
  const card = wlthEl('goal-seeker-card');
  const statCard = wlthEl('stat-goal-card');
  card.hidden = !wlthGoalSeekerOpen;
  statCard.classList.toggle('is-open', wlthGoalSeekerOpen);
  statCard.setAttribute('aria-expanded', String(wlthGoalSeekerOpen));
  if (!wlthGoalSeekerOpen) return;

  const cur = a.inputs.currency;
  const freq = WLTH_FREQUENCIES[a.inputs.frequency];
  const sym = WLTH_CURRENCIES[cur].symbol;

  document.querySelectorAll<HTMLButtonElement>('[data-goal-target]').forEach((btn) => {
    const val = parseFloat(btn.dataset.goalTarget || '0');
    btn.textContent = wlthFormatCompactMoney(val, cur);
    btn.classList.toggle('active', Math.abs(wlthGoalTargetAmount - val) < 1);
  });

  const targetInput = wlthEl<HTMLInputElement>('in-goal-target');
  if (document.activeElement !== targetInput) {
    targetInput.value = wlthFormatCurrencyInput(wlthGoalTargetAmount, 0);
  }

  const res = solveContributionForGoal(a, wlthGoalTargetAmount);
  wlthLastGoalResult = res;
  const textEl = wlthEl('goal-result-text');
  const applyBtn = wlthEl<HTMLButtonElement>('btn-goal-apply');
  const lensNote = res.inRealDollars ? " in today's dollars" : '';

  if (!res.feasible) {
    if (res.reason === 'exceeds-max') {
      textEl.innerHTML = `Reaching <strong>${wlthEscapeHtml(wlthFormatMoney(res.targetWealth, cur))}</strong>${lensNote} in this timeframe exceeds the maximum contribution limit.`;
    } else if (res.reason === 'no-periods') {
      textEl.innerHTML = `Extend your horizon to at least one deposit period to solve for a <strong>${wlthEscapeHtml(
        wlthFormatMoney(res.targetWealth, cur)
      )}</strong> goal.`;
    } else {
      textEl.innerHTML = `Set a positive investment horizon to solve for a <strong>${wlthEscapeHtml(
        wlthFormatMoney(res.targetWealth, cur)
      )}</strong> goal.`;
    }
    applyBtn.disabled = true;
    return;
  }

  const ageOverrideNote = res.overridesAgeSteps ? ' (as a flat deposit, disabling Age Step-Ups)' : '';

  if (res.alreadyReached) {
    const earlyNote =
      res.yearsAheadOfTarget && res.yearsAheadOfTarget >= 0.5
        ? a.inputs.mode === 'age' && res.ageAtTargetOnCurrentPlan !== null
          ? ` — hitting it early at <strong>${formatAge(res.ageAtTargetOnCurrentPlan)}</strong> (${formatYearsShort(
              res.yearsAheadOfTarget
            )} ahead of target)!`
          : ` — hitting it <strong>${formatYearsShort(res.yearsAheadOfTarget)}</strong> early!`
        : '!';
    const currentYear1 = recurringContributionAt(a.inputs, 1, a.inputs.startAge);
    const minNeededNote =
      res.requiredContribution < currentYear1
        ? ` You could reach ${wlthEscapeHtml(wlthFormatCompactMoney(res.targetWealth, cur))} with as little as <strong>${wlthEscapeHtml(
            wlthFormatMoney(res.requiredContribution, cur)
          )}${freq.shortLabel}</strong>${ageOverrideNote}.`
        : res.overridesAgeSteps
          ? ` Switching to a flat <strong>${wlthEscapeHtml(
              wlthFormatMoney(res.requiredContribution, cur)
            )}${freq.shortLabel}</strong>${ageOverrideNote} would match this target without step-ups.`
          : '';
    textEl.innerHTML = `You're already on track to exceed <strong>${wlthEscapeHtml(
      wlthFormatMoney(res.targetWealth, cur)
    )}</strong>${lensNote}${earlyNote}${minNeededNote}`;
    applyBtn.disabled = !res.overridesAgeSteps && res.requiredContribution >= currentYear1;
    applyBtn.textContent = `Set to ${sym}${wlthFormatCurrencyInput(res.requiredContribution, 0)}${freq.shortLabel}`;
  } else {
    const extraNeeded = Math.max(0, res.deltaContribution);
    const morePart =
      !res.overridesAgeSteps && extraNeeded >= 0.5
        ? ` (${wlthEscapeHtml(wlthFormatMoney(extraNeeded, cur))}${freq.shortLabel} more than today)`
        : '';
    textEl.innerHTML = `Requires <strong>${wlthEscapeHtml(wlthFormatMoney(res.requiredContribution, cur))}${
      freq.shortLabel
    }</strong>${morePart} to reach <strong>${wlthEscapeHtml(wlthFormatMoney(res.targetWealth, cur))}</strong>${lensNote}${ageOverrideNote}.`;
    applyBtn.disabled = false;
    applyBtn.textContent = `Apply ${wlthFormatCompactMoney(res.requiredContribution, cur)}${freq.shortLabel}`;
  }
};

// ---------- Wealth Horizons Milestones & Schedule Table ----------

const syncScheduleSwitch = () => {
  document.querySelectorAll<HTMLButtonElement>('.schedule-switch-btn').forEach((btn) => {
    const active = btn.dataset.scheduleView === wlthScheduleView;
    btn.classList.toggle('active', active);
    btn.setAttribute('aria-checked', String(active));
    btn.tabIndex = active ? 0 : -1;
  });
};

const renderMilestones = (a: WealthAnalysis, milestones: WlthMilestoneData[]) => {
  const wrap = wlthEl('milestones-showcase-wrap');
  const container = wlthEl('milestones-showcase');
  const countEl = wlthEl('milestones-count');

  if (!a.hasPlan || milestones.length === 0) {
    wrap.hidden = true;
    container.innerHTML = '';
    return;
  }

  wrap.hidden = false;
  const cols = Math.min(5, Math.max(2, milestones.length));
  container.style.setProperty('--wlth-milestone-cols', String(cols));
  container.dataset.cols = String(cols);
  countEl.textContent = `${milestones.length} Landmark${milestones.length === 1 ? '' : 's'}`;

  const explainToggle = wlthEl<HTMLInputElement>('toggle-milestone-explain');
  if (explainToggle && explainToggle.checked !== wlthExplainEnabled) {
    explainToggle.checked = wlthExplainEnabled;
  }

  container.innerHTML = milestones
    .map(
      (m) => `
      <button type="button" class="milestone-card milestone-card-${m.key}" data-milestone-key="${m.key}" data-milestone-year="${m.year}" data-milestone-period="${m.periodIndex}" title="${wlthExplainEnabled ? `Hover or click to explain ${wlthEscapeHtml(m.title)}` : `Jump to ${wlthEscapeHtml(m.title)} in schedule`}">
        <span class="milestone-card-top">
          <span class="milestone-tag milestone-pill-${m.key}">
            <span class="milestone-tag-glyph" aria-hidden="true">${m.icon}</span>
            <span class="milestone-tag-label">${wlthEscapeHtml(m.title)}</span>
          </span>
          <span class="milestone-card-target">Yr ${m.year}</span>
        </span>
        <span class="milestone-card-date">${wlthEscapeHtml(m.targetTag)}</span>
        <span class="milestone-card-metric">
          <span class="metric-main">${wlthEscapeHtml(m.mainMetric)}</span>
          <span class="metric-sub">${wlthEscapeHtml(m.subMetric)}</span>
        </span>
        <span class="milestone-card-desc">${wlthEscapeHtml(m.description)}</span>
        <span class="milestone-card-foot" data-locate-direct="true">
          <span>${wlthExplainEnabled ? 'Explain · Locate' : 'Locate row'}</span>
          <span aria-hidden="true">↓</span>
        </span>
      </button>
    `
    )
    .join('');

  renderMilestoneExplainPanel();
};

const renderMilestoneExplainPanel = () => {
  const panel = wlthEl('milestone-explain-panel');
  const cards = document.querySelectorAll<HTMLElement>('#milestones-showcase .milestone-card');
  const activeKey: MilestoneKey | null = wlthExplainEnabled ? (wlthHoveredMilestoneKey ?? wlthPinnedMilestoneKey) : null;
  const activeMs = activeKey ? wlthLastMilestones.find((m) => m.key === activeKey) ?? null : null;

  cards.forEach((card) => {
    const key = card.dataset.milestoneKey as MilestoneKey | undefined;
    card.classList.toggle('is-explained', Boolean(activeMs && key === activeMs.key));
    card.classList.toggle('is-pinned-explain', Boolean(wlthExplainEnabled && wlthPinnedMilestoneKey && key === wlthPinnedMilestoneKey));
  });

  if (!wlthExplainEnabled || !activeMs) {
    panel.hidden = true;
    panel.innerHTML = '';
    return;
  }

  const isPinned = wlthPinnedMilestoneKey === activeMs.key;
  panel.className = `milestone-explain-panel explain-${activeMs.key}`;
  panel.innerHTML = `
    <div class="explain-top">
      <div class="explain-top-left">
        <span class="milestone-tag milestone-pill-${activeMs.key}">
          <span class="milestone-tag-glyph" aria-hidden="true">${activeMs.icon}</span>
          <span>${wlthEscapeHtml(activeMs.title)}</span>
        </span>
        <span class="explain-when">${wlthEscapeHtml(activeMs.targetTag)} · Year ${activeMs.year}</span>
      </div>
      <div class="explain-top-right">
        <span class="explain-state-hint">${isPinned ? 'Pinned open' : 'Click box to pin'}</span>
        ${isPinned ? '<button type="button" class="explain-close-btn" id="btn-explain-close" aria-label="Close explanation" title="Close">×</button>' : ''}
      </div>
    </div>
    <div class="explain-headline">${wlthEscapeHtml(activeMs.explainHeadline)}</div>
    <div class="explain-numbers">${wlthEscapeHtml(activeMs.explainNumbers)}</div>
    <div class="explain-context">${wlthEscapeHtml(activeMs.explainContext)}</div>
    <div class="explain-actions">
      <button type="button" class="explain-locate-btn" data-explain-locate-year="${activeMs.year}" data-explain-locate-period="${activeMs.periodIndex}">
        Jump to Year ${activeMs.year} in schedule ↓
      </button>
    </div>
  `;
  panel.hidden = false;
};

let wlthScheduleDirty = false;

const renderSchedule = (a: WealthAnalysis, milestones: WlthMilestoneData[], forceRender = false) => {
  const details = document.getElementById('schedule-details') as HTMLDetailsElement | null;
  const freq = WLTH_FREQUENCIES[a.inputs.frequency];
  wlthEl('schedule-title').textContent =
    wlthScheduleView === 'yearly' ? 'Yearly compounding schedule' : `${freq.label} compounding schedule`;

  if (!forceRender && details && !details.open) {
    wlthScheduleDirty = true;
    return;
  }
  wlthScheduleDirty = false;

  const table = wlthEl('schedule-table');
  const theadRow = wlthEl('schedule-thead-row');
  const tbody = wlthEl('schedule-body');
  const cur = a.inputs.currency;
  const real = a.inputs.showRealDollars;

  table.dataset.view = wlthScheduleView;

  if (wlthLastRenderedTheadView !== wlthScheduleView) {
    wlthLastRenderedTheadView = wlthScheduleView;
    if (wlthScheduleView === 'yearly') {
      theadRow.innerHTML = `
        <th class="col-year"><span class="th-full">${a.inputs.mode === 'age' ? 'Age · Year' : 'Year'}</span><span class="th-short" aria-hidden="true">Yr</span></th>
        <th class="col-contrib"><span class="th-full">Contributed</span><span class="th-short" aria-hidden="true">Dep</span></th>
        <th class="col-growth"><span class="th-full">Growth</span><span class="th-short" aria-hidden="true">Gain</span></th>
        <th class="col-invested"><span class="th-full">Total In</span><span class="th-short" aria-hidden="true">In</span></th>
        <th class="col-balance"><span class="th-full">${real ? "Today's $" : 'Balance'}</span><span class="th-short" aria-hidden="true">Bal</span></th>
      `;
    } else {
      theadRow.innerHTML = `
        <th class="col-num">#</th>
        <th class="col-date">Date</th>
        <th class="col-contrib"><span class="th-full">Deposit</span><span class="th-short" aria-hidden="true">Dep</span></th>
        <th class="col-growth"><span class="th-full">Growth</span><span class="th-short" aria-hidden="true">Gain</span></th>
        <th class="col-invested"><span class="th-full">Total In</span><span class="th-short" aria-hidden="true">In</span></th>
        <th class="col-balance"><span class="th-full">${real ? "Today's $" : 'Balance'}</span><span class="th-short" aria-hidden="true">Bal</span></th>
      `;
    }
  } else if (wlthScheduleView === 'yearly') {
    const firstTh = theadRow.querySelector('.col-year .th-full');
    if (firstTh) firstTh.textContent = a.inputs.mode === 'age' ? 'Age · Year' : 'Year';
    const balTh = theadRow.querySelector('.col-balance .th-full');
    if (balTh) balTh.textContent = real ? "Today's $" : 'Balance';
  } else {
    const balTh = theadRow.querySelector('.col-balance .th-full');
    if (balTh) balTh.textContent = real ? "Today's $" : 'Balance';
  }

  if (!a.hasPlan || a.plan.years.length === 0) {
    tbody.innerHTML = `<tr><td colspan="${wlthScheduleView === 'yearly' ? 5 : 6}" style="text-align:center;padding:18px;color:var(--wlth-muted);">No schedule rows to display.</td></tr>`;
    return;
  }

  const msByYear = new Map<number, WlthMilestoneData[]>();
  const msByPeriod = new Map<number, WlthMilestoneData[]>();
  for (const m of milestones) {
    const yl = msByYear.get(m.year) ?? [];
    yl.push(m);
    msByYear.set(m.year, yl);
    const pl = msByPeriod.get(m.periodIndex) ?? [];
    pl.push(m);
    msByPeriod.set(m.periodIndex, pl);
  }

  const fmtCell = (val: number) => (Math.abs(val) >= 10_000_000 ? wlthFormatCompactMoney(val, cur) : wlthFormatMoney(val, cur));
  const fmtSignedCell = (val: number) =>
    Math.abs(val) >= 10_000_000 ? formatSignedCompactMoney(val, cur) : wlthFormatSignedMoney(val, cur);

  const activeSlider =
    document.activeElement instanceof HTMLInputElement && document.activeElement.type === 'range';
  if (wlthScheduleView === 'period' && a.plan.rows.length > 120 && activeSlider && !forceRender) {
    wlthScheduleDirty = true;
    clearTimeout(wlthScheduleDebounceTimer);
    wlthScheduleDebounceTimer = setTimeout(() => {
      if (wlthLastAnalysis) renderSchedule(wlthLastAnalysis, wlthLastMilestones, true);
    }, 90);
    return;
  }
  clearTimeout(wlthScheduleDebounceTimer);

  if (wlthScheduleView === 'yearly') {
    tbody.innerHTML = a.plan.years
      .map((y) => {
        const msList = msByYear.get(y.year);
        const primary = msList?.[0];
        const rowCls = primary ? ` class="milestone-row row-milestone-${primary.key}"` : '';
        const badges = msList
          ? `<span class="milestone-badge-desktop">${msList
              .map(
                (m) =>
                  `<span class="milestone-badge milestone-badge-${m.key}">${m.icon} ${wlthEscapeHtml(m.shortLabel)}</span>`
              )
              .join('')}</span><span class="milestone-pip-mobile">${msList
              .map((m) => `<span class="milestone-pip milestone-pill-${m.key}">${m.icon}</span>`)
              .join('')}</span>`
          : '';
        const ageRounded = Math.round(y.age * 10) / 10;
        const ageDisplay = ageRounded % 1 === 0 ? ageRounded.toFixed(0) : ageRounded.toFixed(1);
        const yrLabel =
          a.inputs.mode === 'age'
            ? `${ageDisplay} · ${y.calendarYear}`
            : `Yr ${y.year} (${y.calendarYear})`;
        const contribVal = real ? y.realContributed : y.contributed;
        const growthVal = real ? y.realGrowth : y.growth;
        const investedVal = real ? y.realCumulativeContributed : y.cumulativeContributed;
        const balVal = real ? y.realEndBalance : y.endBalance;
        return `<tr data-row-year="${y.year}"${rowCls}>
          <td class="col-year">${wlthEscapeHtml(yrLabel)}${badges}</td>
          <td class="col-contrib">${fmtCell(contribVal)}</td>
          <td class="col-growth${growthVal <= -0.5 ? ' col-growth-neg' : ''}">${fmtSignedCell(growthVal)}</td>
          <td class="col-invested">${fmtCell(investedVal)}</td>
          <td class="col-balance">${fmtCell(balVal)}</td>
        </tr>`;
      })
      .join('');
  } else {
    tbody.innerHTML = a.plan.rows
      .map((r) => {
        const msList = msByPeriod.get(r.n);
        const primary = msList?.[0];
        const rowCls = primary ? ` class="milestone-row row-milestone-${primary.key}"` : '';
        const badges = msList
          ? `<span class="milestone-badge-desktop">${msList
              .map((m) => `<span class="milestone-badge milestone-badge-${m.key}">${m.icon}</span>`)
              .join('')}</span><span class="milestone-pip-mobile">${msList
              .map((m) => `<span class="milestone-pip milestone-pill-${m.key}">${m.icon}</span>`)
              .join('')}</span>`
          : '';
        const contribVal = real ? r.realContribution : r.contribution;
        const growthVal = real ? r.realGrowth : r.growth;
        const investedVal = real ? r.realCumulativeContributed : r.cumulativeContributed;
        const balVal = real ? r.realBalance : r.balance;
        const periodDateStr =
          WLTH_FREQUENCIES[a.inputs.frequency].perYear > 12
            ? wlthFormatMediumDate(r.date, cur)
            : wlthFormatMonthYear(r.date, cur);
        return `<tr data-row-period="${r.n}"${rowCls}>
          <td class="col-num">${r.n}</td>
          <td class="col-date">${wlthEscapeHtml(periodDateStr)}${badges}</td>
          <td class="col-contrib">${fmtCell(contribVal)}</td>
          <td class="col-growth${growthVal <= -0.5 ? ' col-growth-neg' : ''}">${fmtSignedCell(growthVal)}</td>
          <td class="col-invested">${fmtCell(investedVal)}</td>
          <td class="col-balance">${fmtCell(balVal)}</td>
        </tr>`;
      })
      .join('');
  }
};

const locateMilestoneRow = (year: number, periodIndex: number) => {
  const details = wlthEl<HTMLDetailsElement>('schedule-details');
  if (!details.open) details.open = true;
  if (wlthScheduleDirty && wlthLastAnalysis) {
    renderSchedule(wlthLastAnalysis, wlthLastMilestones, true);
  }

  const selector =
    wlthScheduleView === 'yearly' ? `tr[data-row-year="${year}"]` : `tr[data-row-period="${periodIndex}"]`;
  const row = document.querySelector<HTMLElement>(selector);
  if (!row) return;

  row.scrollIntoView({ behavior: wlthPrefersReducedMotion() ? 'auto' : 'smooth', block: 'center' });
  row.classList.remove('milestone-row-highlight');
  void row.offsetWidth;
  row.classList.add('milestone-row-highlight');
};

// ---------- Master Render ----------

const wlthRender = (forceInputs = false) => {
  const analysis = analyzeWealth(wlthState);
  wlthLastAnalysis = analysis;
  const milestones = wlthBuildMilestones(analysis);
  wlthLastMilestones = milestones;

  syncFormControls(analysis, forceInputs);
  renderPinnedBar(analysis);
  renderResults(analysis);
  renderNotes(analysis);
  wlthRenderGoalSeeker(analysis);
  renderMilestones(analysis, milestones);
  renderSchedule(analysis, milestones);
  wlthChartsManager?.render(analysis, wlthPinnedAnalysis, milestones);

  // Sync live Active / Custom status pills on collapsible sidebar bubbles
  const accelPill = document.getElementById('accelerate-status-pill');
  if (accelPill) {
    const inp = analysis.inputs;
    const hasAccel =
      (inp.ageStepEnabled && inp.ageStepMilestones.length > 0) ||
      (inp.intervalStepEnabled && inp.intervalStepAmount > 0) ||
      inp.annualEscalation > 0 ||
      inp.annualLumpSum > 0 ||
      inp.oneTimeBoost > 0;
    accelPill.hidden = !hasAccel;
  }

  const assumePill = document.getElementById('assumptions-status-pill');
  if (assumePill) {
    const inp = analysis.inputs;
    const isCustom =
      Math.abs(inp.feeRate - WLTH_DEFAULT_INPUTS.feeRate) > 0.001 ||
      Math.abs(inp.inflationRate - WLTH_DEFAULT_INPUTS.inflationRate) > 0.01 ||
      inp.currency !== WLTH_DEFAULT_INPUTS.currency ||
      Math.abs(inp.safeWithdrawalRate - WLTH_DEFAULT_INPUTS.safeWithdrawalRate) > 0.01 ||
      inp.compounding !== WLTH_DEFAULT_INPUTS.compounding ||
      inp.contributionTiming !== WLTH_DEFAULT_INPUTS.contributionTiming;
    assumePill.hidden = !isCustom;
  }
};

// ---------- Event Wiring ----------

const wlthBindEvents = () => {
  const form = wlthEl('wealth-form');

  // Form text, number, currency, select & date inputs
  form.addEventListener('input', (e) => {
    const target = e.target as HTMLInputElement | HTMLSelectElement;
    if (!target) return;

    // Hairline sliders
    if (target.id === 'slider-start-age') {
      const age = parseFloat(target.value);
      const patch: Partial<WealthInputs> = { startAge: age };
      if (wlthState.endAge <= age) patch.endAge = Math.min(100, age + 5);
      setSliderFill(target as HTMLInputElement);
      wlthUpdate(patch, true);
      return;
    }
    if (target.id === 'slider-end-age') {
      const endAge = parseFloat(target.value);
      const patch: Partial<WealthInputs> = { endAge };
      if (endAge <= wlthState.startAge) patch.startAge = Math.max(0, endAge - 5);
      setSliderFill(target as HTMLInputElement);
      wlthUpdate(patch, true);
      return;
    }
    if (target.id === 'slider-contribution') {
      setSliderFill(target as HTMLInputElement);
      wlthUpdate({ contributionAmount: parseFloat(target.value) }, true);
      return;
    }
    if (target.id === 'slider-return') {
      setSliderFill(target as HTMLInputElement);
      wlthUpdate({ annualReturn: parseFloat(target.value) }, true);
      return;
    }
    if (target.id === 'slider-escalation') {
      setSliderFill(target as HTMLInputElement);
      wlthUpdate({ annualEscalation: parseFloat(target.value) }, true);
      return;
    }

    const key = target.dataset.key as keyof WealthInputs | undefined;
    if (!key) return;

    if (target.dataset.format === 'currency' && target instanceof HTMLInputElement) {
      const caret = target.selectionStart ?? target.value.length;
      const masked = wlthFormatLiveCurrencyInput(target.value, caret, 2);
      target.value = masked.value;
      try {
        target.setSelectionRange(masked.caret, masked.caret);
      } catch {
        /* ignore non-selectable */
      }
      const parsed = wlthParseCurrencyInput(masked.value);
      wlthUpdate({ [key]: Number.isFinite(parsed) ? Math.max(0, parsed) : 0 });
      return;
    }

    if (WLTH_TEXT_KEYS.has(key)) {
      if (key === 'frequency') {
        const prevFreq = wlthState.frequency;
        const nextFreq = target.value as WealthInputs['frequency'];
        const patch: Partial<WealthInputs> = { frequency: nextFreq };
        if (nextFreq !== prevFreq && nextFreq in WLTH_FREQUENCIES) {
          const ratio = WLTH_FREQUENCIES[prevFreq].perYear / WLTH_FREQUENCIES[nextFreq].perYear;
          let scaled = false;
          if (wlthState.ageStepMilestones.length > 0) {
            const oldPresets = WLTH_AGE_STEP_PRESETS_BY_FREQ[prevFreq];
            const matchedPresetIdx = oldPresets.findIndex(
              (p) =>
                p.milestones.length === wlthState.ageStepMilestones.length &&
                p.milestones.every(
                  (m, i) =>
                    Math.abs(m.age - wlthState.ageStepMilestones[i]!.age) < 0.05 &&
                    Math.abs(m.amount - wlthState.ageStepMilestones[i]!.amount) < 0.5
                )
            );
            patch.ageStepMilestones =
              matchedPresetIdx >= 0
                ? WLTH_AGE_STEP_PRESETS_BY_FREQ[nextFreq][matchedPresetIdx]!.milestones.map((m) => ({ ...m }))
                : wlthState.ageStepMilestones.map((m) => ({
                    age: m.age,
                    amount: m.amount === 0 ? 0 : Math.max(1, Math.round(m.amount * ratio))
                  }));
            if (wlthState.ageStepEnabled) scaled = true;
          }
          if (wlthState.intervalStepAmount > 0) {
            patch.intervalStepAmount = Math.max(1, Math.round(wlthState.intervalStepAmount * ratio));
            if (wlthState.intervalStepEnabled) scaled = true;
          }
          wlthUpdate(patch, true);
          if (scaled) {
            wlthShowToast(`Rescaled active step-up amounts for ${WLTH_FREQUENCIES[nextFreq].label.toLowerCase()} deposits`);
          }
          return;
        }
      }
      wlthUpdate({ [key]: target.value } as Partial<WealthInputs>, key === 'frequency' || key === 'currency');
      return;
    }

    if (target.type === 'number' && target.value.trim() === '' && target.placeholder !== '0') {
      // Allow clearing non-zero numeric inputs (e.g., start/end age, return, SWR) without flashing error state mid-typing
      return;
    }
    const num = parseFloat(target.value);
    const val = Number.isFinite(num) ? num : 0;
    wlthUpdate({ [key]: val } as Partial<WealthInputs>);
  });

  // Format currency & numeric inputs cleanly on blur so clamped state matches visible input
  form.addEventListener(
    'blur',
    (e) => {
      const target = e.target as HTMLInputElement;
      if (!target?.dataset.key) return;
      const key = target.dataset.key as keyof WealthInputs;
      if (target.dataset.format === 'currency') {
        const val = Number(wlthState[key]);
        target.value = val === 0 && target.placeholder === '0' ? '' : wlthFormatCurrencyInput(val);
      } else if (target.type === 'number') {
        const val = Number(wlthState[key]);
        target.value = val === 0 && target.placeholder === '0' ? '' : String(val);
      } else if (target.type === 'date' && (key === 'startDate' || key === 'endDate' || key === 'oneTimeBoostDate')) {
        target.value = String(wlthState[key] ?? '');
      }
    },
    true
  );

  // Mode Segmented Switcher (Age vs Date) with full ARIA radiogroup arrow-key support
  const modeBtns = Array.from(document.querySelectorAll<HTMLButtonElement>('.seg-btn[data-mode]'));
  const activateMode = (nextMode: HorizonMode) => {
    if (nextMode === wlthState.mode) return;
    if (nextMode === 'date') {
      const start = wlthParseDate(wlthState.startDate);
      const rawMonths = Math.round(Math.max(0, wlthState.endAge - wlthState.startAge) * 12);
      const months = Math.max(1, Math.min(90 * 12, rawMonths || 12));
      const syncedEnd = toIsoDate(wlthAddMonthsClamped(start, months));
      wlthUpdate({ mode: 'date', endDate: syncedEnd }, true);
    } else {
      const rawSpan = diffYearsExact(wlthParseDate(wlthState.startDate), wlthParseDate(wlthState.endDate));
      const spanYrs = Math.min(90, Math.max(0, rawSpan));
      let syncedEndAge = wlthState.endAge;
      if (spanYrs > 0) {
        if (spanYrs >= 1) {
          const minAge = Math.min(110, Math.round(wlthState.startAge) + 1);
          syncedEndAge = wlthClamp(Math.round(wlthState.startAge + spanYrs), minAge, 110);
        } else {
          const minFrac = Math.min(110, Math.round((wlthState.startAge + 0.1) * 10) / 10);
          syncedEndAge = wlthClamp(Math.round((wlthState.startAge + spanYrs) * 10) / 10, minFrac, 110);
        }
      }
      const patch: Partial<WealthInputs> = { mode: 'age', endAge: syncedEndAge };
      if (wlthState.oneTimeBoost <= 0 || !wlthState.oneTimeBoostDate) {
        patch.startDate = wlthDefaultStartDate();
      }
      wlthUpdate(patch, true);
    }
  };
  modeBtns.forEach((btn, idx) => {
    btn.addEventListener('click', () => activateMode(btn.dataset.mode as HorizonMode));
    btn.addEventListener('keydown', (e) => {
      if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
        e.preventDefault();
        const nextBtn = modeBtns[(idx + (e.key === 'ArrowRight' ? 1 : -1) + modeBtns.length) % modeBtns.length];
        if (nextBtn) {
          nextBtn.focus();
          activateMode(nextBtn.dataset.mode as HorizonMode);
        }
      }
    });
  });

  // Lump Sum Timing Switcher with ARIA radiogroup arrow-key support
  const lumpTimingBtns = Array.from(document.querySelectorAll<HTMLButtonElement>('.seg-btn[data-lump-timing]'));
  lumpTimingBtns.forEach((btn, idx) => {
    btn.addEventListener('click', () => {
      const timing = btn.dataset.lumpTiming as TimingMode;
      if (timing !== wlthState.lumpSumTiming) wlthUpdate({ lumpSumTiming: timing });
    });
    btn.addEventListener('keydown', (e) => {
      if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
        e.preventDefault();
        const nextBtn =
          lumpTimingBtns[(idx + (e.key === 'ArrowRight' ? 1 : -1) + lumpTimingBtns.length) % lumpTimingBtns.length];
        if (nextBtn) {
          nextBtn.focus();
          const timing = nextBtn.dataset.lumpTiming as TimingMode;
          if (timing !== wlthState.lumpSumTiming) wlthUpdate({ lumpSumTiming: timing });
        }
      }
    });
  });

  // Quick preset pills
  document.querySelectorAll<HTMLButtonElement>('[data-target-age]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const endAge = parseFloat(btn.dataset.targetAge || '65');
      const patch: Partial<WealthInputs> = { mode: 'age', endAge };
      if (wlthState.startAge >= endAge) patch.startAge = Math.max(0, endAge - 10);
      wlthTriggerKineticPulse();
      wlthUpdate(patch, true);
    });
  });

  document.querySelectorAll<HTMLButtonElement>('[data-horizon-years]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const yrs = parseFloat(btn.dataset.horizonYears || '30');
      const start = wlthParseDate(wlthState.startDate);
      const endDate = toIsoDate(wlthAddMonthsClamped(start, Math.round(yrs * 12)));
      wlthTriggerKineticPulse();
      wlthUpdate({ mode: 'date', endDate }, true);
    });
  });

  document.querySelectorAll<HTMLButtonElement>('[data-starting]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const v = parseFloat(btn.dataset.starting || '0');
      wlthTriggerKineticPulse();
      wlthUpdate({ startingSum: v }, true);
    });
  });

  document.querySelectorAll<HTMLButtonElement>('[data-contrib-preset]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const v = parseFloat(btn.dataset.presetValue || '0');
      wlthTriggerKineticPulse();
      wlthUpdate({ contributionAmount: v }, true);
    });
  });

  document.querySelectorAll<HTMLButtonElement>('[data-return]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const r = parseFloat(btn.dataset.return || '10.2');
      wlthTriggerKineticPulse();
      // "Real 7%": preserve user inflation rate & toggle Today's Dollars lens so nominal benchmarks
      // (Ways to Grow, HYSA, 1928–2024 S&P 500) stay deflated on the exact same purchasing-power basis.
      if (Math.abs(r - 7) < 0.05) {
        const { patch, equivNominal, inflationRate } = buildReal7PresetPatch(
          wlthState.inflationRate,
          wlthState.feeRate,
          wlthState.compounding
        );
        wlthUpdate(patch, true);
        wlthShowToast(`Set 7.0% real return (${equivNominal.toFixed(1)}% nominal with ${inflationRate}% inflation)`);
      } else {
        wlthUpdate({ annualReturn: r }, true);
      }
    });
  });

  document.querySelectorAll<HTMLButtonElement>('[data-fee]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const f = parseFloat(btn.dataset.fee || '0.03');
      wlthTriggerKineticPulse();
      wlthUpdate({ feeRate: f }, true);
    });
  });

  // Return Rate micro-steppers
  wlthEl('btn-return-minus').addEventListener('click', () => {
    wlthTriggerKineticPulse();
    wlthUpdate({ annualReturn: wlthRound2(wlthClamp(wlthState.annualReturn - 0.5, -20, 40)) }, true);
  });
  wlthEl('btn-return-plus').addEventListener('click', () => {
    wlthTriggerKineticPulse();
    wlthUpdate({ annualReturn: wlthRound2(wlthClamp(wlthState.annualReturn + 0.5, -20, 40)) }, true);
  });

  // Hero Today's Dollars toggle
  wlthEl<HTMLInputElement>('toggle-real-dollars').addEventListener('change', (e) => {
    const checked = (e.target as HTMLInputElement).checked;
    wlthTriggerKineticPulse();
    wlthUpdate({ showRealDollars: checked });
  });

  // --- Step-Up by Age Toggle, Presets & Custom Row Editor ---
  wlthEl<HTMLInputElement>('toggle-age-step').addEventListener('change', (e) => {
    const checked = (e.target as HTMLInputElement).checked;
    const patch: Partial<WealthInputs> = { ageStepEnabled: checked };
    if (
      checked &&
      (wlthState.ageStepMilestones.length === 0 ||
        (wlthState.frequency !== 'monthly' && milestonesMatch(wlthState.ageStepMilestones, WLTH_DEFAULT_AGE_MILESTONES)))
    ) {
      patch.ageStepMilestones = WLTH_AGE_STEP_PRESETS_BY_FREQ[wlthState.frequency][0]!.milestones.map((m) => ({ ...m }));
    }
    wlthTriggerKineticPulse();
    wlthUpdate(patch, true);
  });

  document.querySelectorAll<HTMLButtonElement>('[data-age-preset]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const id = btn.dataset.agePreset || '';
      if (id === 'custom') {
        const firstInput = document.querySelector<HTMLInputElement>('#age-step-list .age-step-amount');
        firstInput?.focus();
        firstInput?.select();
        return;
      }
      const preset = WLTH_AGE_STEP_PRESETS_BY_FREQ[wlthState.frequency].find((p) => p.id === id);
      if (!preset) return;
      wlthTriggerKineticPulse();
      wlthUpdate(
        {
          ageStepEnabled: true,
          ageStepMilestones: preset.milestones.map((m) => ({ ...m }))
        },
        true
      );
    });
  });

  wlthEl('age-step-list').addEventListener('input', (e) => {
    const target = e.target as HTMLInputElement;
    if (!target || target.dataset.stepIdx === undefined) return;
    const idx = parseInt(target.dataset.stepIdx, 10);
    if (!Number.isInteger(idx) || idx < 0 || idx >= wlthState.ageStepMilestones.length) return;
    const nextList = wlthState.ageStepMilestones.map((m) => ({ ...m }));

    if (target.classList.contains('age-step-age')) {
      const val = parseFloat(target.value);
      if (Number.isFinite(val)) {
        nextList[idx]!.age = wlthClamp(val, 0, 105);
        wlthUpdate({ ageStepMilestones: nextList }, false);
      }
    } else if (target.classList.contains('age-step-amount')) {
      const caret = target.selectionStart ?? target.value.length;
      const masked = wlthFormatLiveCurrencyInput(target.value, caret, 0);
      target.value = masked.value;
      try {
        target.setSelectionRange(masked.caret, masked.caret);
      } catch {
        /* ignore */
      }
      const parsed = wlthParseCurrencyInput(masked.value);
      nextList[idx]!.amount = Number.isFinite(parsed) ? Math.max(0, parsed) : 0;
      wlthUpdate({ ageStepMilestones: nextList }, false);
    }
  });

  wlthEl('age-step-list').addEventListener(
    'blur',
    (e) => {
      const target = e.target as HTMLInputElement;
      if (!target || target.dataset.stepIdx === undefined) return;
      const idx = parseInt(target.dataset.stepIdx, 10);
      if (target.classList.contains('age-step-age')) {
        const indexed = wlthState.ageStepMilestones.map((m, i) => ({ m, i }));
        indexed.sort((a, b) => a.m.age - b.m.age || a.i - b.i);
        const orderChanged = indexed.some((item, newIdx) => item.i !== newIdx);
        if (orderChanged) {
          const listEl = wlthEl('age-step-list');
          const related = e.relatedTarget instanceof HTMLElement ? e.relatedTarget : null;
          let restoreIdx = -1;
          let restoreSelector = '';
          if (related && listEl.contains(related)) {
            const oldRelIdx = parseInt(
              related.dataset.stepIdx ?? related.dataset.removeStep ?? '-1',
              10
            );
            if (oldRelIdx >= 0) {
              restoreIdx = indexed.findIndex((item) => item.i === oldRelIdx);
              if (related.classList.contains('age-step-age')) restoreSelector = '.age-step-age';
              else if (related.classList.contains('age-step-amount')) restoreSelector = '.age-step-amount';
              else if (related.classList.contains('age-step-remove')) restoreSelector = '.age-step-remove';
            }
          }
          wlthUpdate(
            { ageStepMilestones: indexed.map((item) => item.m) },
            true
          );
          if (restoreIdx >= 0 && restoreSelector) {
            const nextFocus = listEl.querySelector<HTMLElement>(
              `${restoreSelector}[data-step-idx="${restoreIdx}"], ${restoreSelector}[data-remove-step="${restoreIdx}"]`
            );
            if (nextFocus && document.activeElement !== nextFocus) {
              nextFocus.focus();
            }
          }
        } else if (wlthState.ageStepMilestones[idx]) {
          target.value = String(wlthState.ageStepMilestones[idx]!.age);
        }
      } else if (target.classList.contains('age-step-amount') && wlthState.ageStepMilestones[idx]) {
        target.value = wlthFormatCurrencyInput(wlthState.ageStepMilestones[idx]!.amount, 0);
      }
    },
    true
  );

  wlthEl('age-step-list').addEventListener('click', (e) => {
    const btn = (e.target as HTMLElement).closest<HTMLButtonElement>('[data-remove-step]');
    if (!btn) return;
    const idx = parseInt(btn.dataset.removeStep || '-1', 10);
    if (idx < 0 || idx >= wlthState.ageStepMilestones.length) return;
    const nextList = wlthState.ageStepMilestones.filter((_, i) => i !== idx);
    wlthTriggerKineticPulse();
    wlthUpdate({ ageStepMilestones: nextList }, true);
  });

  wlthEl('btn-add-age-step').addEventListener('click', () => {
    if (wlthState.ageStepMilestones.length >= 12) {
      wlthShowToast('Maximum of 12 age milestones reached');
      return;
    }
    const sorted = wlthState.ageStepMilestones.slice().sort((a, b) => a.age - b.age);
    const last = sorted[sorted.length - 1];
    const minAge = wlthClamp(Math.round(wlthState.startAge + 1), 1, 105);
    const maxAge = wlthClamp(Math.max(minAge, Math.round(wlthState.endAge - 1), 65), minAge, 105);
    const usedAges = new Set(wlthState.ageStepMilestones.map((m) => Math.round(m.age)));
    let candidate = last
      ? wlthClamp(Math.round(last.age) + 5, minAge, maxAge)
      : wlthClamp(Math.round(wlthState.startAge) + 5, minAge, Math.min(95, maxAge));
    if (usedAges.has(candidate)) {
      let found: number | null = null;
      for (let ageTry = candidate + 1; ageTry <= 105; ageTry++) {
        if (!usedAges.has(ageTry)) {
          found = ageTry;
          break;
        }
      }
      if (found === null) {
        for (let ageTry = candidate - 1; ageTry >= minAge; ageTry--) {
          if (!usedAges.has(ageTry)) {
            found = ageTry;
            break;
          }
        }
      }
      if (found !== null) candidate = found;
    }
    const nextAge = candidate;
    const baseAmt = last ? last.amount : Math.max(wlthState.contributionAmount, WLTH_FREQUENCIES[wlthState.frequency].presets[0]!);
    const stepUnit = WLTH_FREQUENCIES[wlthState.frequency].sliderStep * 2;
    const nextAmt = Math.max(stepUnit, Math.round((baseAmt * 1.4) / stepUnit) * stepUnit);
    const nextList = [...wlthState.ageStepMilestones, { age: nextAge, amount: nextAmt }];
    wlthTriggerKineticPulse();
    wlthUpdate({ ageStepEnabled: true, ageStepMilestones: nextList }, true);
    const addedAgeInput = document.querySelector<HTMLInputElement>(
      `#age-step-list .age-step-age[data-step-idx="${nextList.length - 1}"]`
    );
    addedAgeInput?.focus();
    addedAgeInput?.select();
  });

  // --- Step-Up by Time Frame Toggle, Presets & Custom Inputs ---
  wlthEl<HTMLInputElement>('toggle-interval-step').addEventListener('change', (e) => {
    const checked = (e.target as HTMLInputElement).checked;
    const patch: Partial<WealthInputs> = { intervalStepEnabled: checked };
    const isUntouchedMonthlyDefault =
      wlthState.frequency !== 'monthly' &&
      wlthState.intervalStepAmount === WLTH_DEFAULT_INPUTS.intervalStepAmount &&
      wlthState.intervalStepYears === WLTH_DEFAULT_INPUTS.intervalStepYears;
    if (checked && (wlthState.intervalStepAmount <= 0 || isUntouchedMonthlyDefault)) {
      const defPreset = WLTH_INTERVAL_STEP_PRESETS_BY_FREQ[wlthState.frequency][1]!;
      patch.intervalStepYears = defPreset.everyYears;
      patch.intervalStepAmount = defPreset.amount;
    }
    wlthTriggerKineticPulse();
    wlthUpdate(patch, true);
  });

  document.querySelectorAll<HTMLButtonElement>('[data-interval-preset]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const id = btn.dataset.intervalPreset || '';
      const preset = WLTH_INTERVAL_STEP_PRESETS_BY_FREQ[wlthState.frequency].find((p) => p.id === id);
      if (!preset) return;
      wlthTriggerKineticPulse();
      wlthUpdate(
        {
          intervalStepEnabled: true,
          intervalStepYears: preset.everyYears,
          intervalStepAmount: preset.amount
        },
        true
      );
    });
  });

  document.querySelectorAll<HTMLButtonElement>('[data-interval-years]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const yrs = parseInt(btn.dataset.intervalYears || '2', 10);
      wlthTriggerKineticPulse();
      wlthUpdate({ intervalStepEnabled: true, intervalStepYears: yrs }, true);
    });
  });

  document.querySelectorAll<HTMLButtonElement>('[data-interval-amt-idx]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const amt = parseFloat(btn.dataset.intervalAmtVal || '50');
      wlthTriggerKineticPulse();
      wlthUpdate({ intervalStepEnabled: true, intervalStepAmount: amt }, true);
    });
  });

  // Goal-Seeker interactions
  const toggleGoalSeeker = (forceOpen?: boolean, returnFocus = false) => {
    wlthGoalSeekerOpen = forceOpen !== undefined ? forceOpen : !wlthGoalSeekerOpen;
    if (wlthLastAnalysis) wlthRenderGoalSeeker(wlthLastAnalysis);
    if (wlthGoalSeekerOpen) {
      wlthEl('goal-seeker-card').scrollIntoView({ behavior: wlthPrefersReducedMotion() ? 'auto' : 'smooth', block: 'nearest' });
      wlthEl<HTMLInputElement>('in-goal-target')?.focus();
    } else if (returnFocus) {
      wlthEl('stat-goal-card')?.focus();
    }
  };

  wlthEl('stat-goal-card').addEventListener('click', () => toggleGoalSeeker());
  wlthEl('stat-goal-card').addEventListener('keydown', (e) => {
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      toggleGoalSeeker();
    }
  });
  wlthEl('btn-open-goal-form').addEventListener('click', () => toggleGoalSeeker(true));
  wlthEl('btn-goal-close').addEventListener('click', () => toggleGoalSeeker(false, true));
  wlthEl('goal-seeker-card').addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && wlthGoalSeekerOpen) {
      e.preventDefault();
      toggleGoalSeeker(false, true);
    }
  });

  document.querySelectorAll<HTMLButtonElement>('[data-goal-target]').forEach((btn) => {
    btn.addEventListener('click', () => {
      wlthGoalTargetAmount = parseFloat(btn.dataset.goalTarget || '1000000');
      if (wlthLastAnalysis) wlthRenderGoalSeeker(wlthLastAnalysis);
    });
  });

  wlthEl<HTMLInputElement>('in-goal-target').addEventListener('input', (e) => {
    const input = e.target as HTMLInputElement;
    const caret = input.selectionStart ?? input.value.length;
    const masked = wlthFormatLiveCurrencyInput(input.value, caret, 0);
    input.value = masked.value;
    try {
      input.setSelectionRange(masked.caret, masked.caret);
    } catch {
      /* ignore */
    }
    const parsed = wlthParseCurrencyInput(masked.value);
    if (Number.isFinite(parsed) && parsed > 0) {
      wlthGoalTargetAmount = Math.min(WLTH_MAX_GOAL_TARGET, parsed);
      if (parsed > WLTH_MAX_GOAL_TARGET) {
        input.value = wlthFormatCurrencyInput(wlthGoalTargetAmount, 0);
      }
      if (wlthLastAnalysis) wlthRenderGoalSeeker(wlthLastAnalysis);
    }
  });

  wlthEl<HTMLInputElement>('in-goal-target').addEventListener('blur', (e) => {
    const input = e.target as HTMLInputElement;
    wlthGoalTargetAmount = Math.min(WLTH_MAX_GOAL_TARGET, Math.max(1000, wlthGoalTargetAmount));
    input.value = wlthFormatCurrencyInput(wlthGoalTargetAmount, 0);
    if (wlthLastAnalysis) wlthRenderGoalSeeker(wlthLastAnalysis);
  });

  wlthEl('btn-goal-apply').addEventListener('click', () => {
    if (!wlthLastGoalResult || !wlthLastGoalResult.feasible) return;
    const prevContrib = wlthState.contributionAmount;
    const prevAgeStep = wlthState.ageStepEnabled;
    const nextContrib = wlthLastGoalResult.requiredContribution;
    const disableAgeSteps = Boolean(wlthLastGoalResult.overridesAgeSteps);
    const freq = WLTH_FREQUENCIES[wlthState.frequency];
    wlthTriggerKineticPulse();
    wlthUpdate(
      disableAgeSteps
        ? { contributionAmount: nextContrib, ageStepEnabled: false }
        : { contributionAmount: nextContrib },
      true
    );
    wlthShowToast(`Contribution set to ${wlthFormatMoney(nextContrib, wlthState.currency)}${freq.shortLabel}`, {
      actionLabel: 'Undo',
      onAction: () => wlthUpdate({ contributionAmount: prevContrib, ageStepEnabled: prevAgeStep }, true)
    });
  });

  // Contextual note action buttons
  wlthEl('notes').addEventListener('click', (e) => {
    const btn = (e.target as HTMLElement).closest<HTMLButtonElement>('[data-note-action]');
    if (!btn) return;
    const idx = parseInt(btn.dataset.noteAction || '-1', 10);
    const action = wlthLastNoteActions[idx];
    if (!action) return;
    const prev = { ...wlthState };
    wlthTriggerKineticPulse();
    wlthUpdate(action.patch, true);
    wlthShowToast(action.toast, {
      actionLabel: 'Undo',
      onAction: () => wlthUpdate(prev, true)
    });
  });

  // Wealth Horizons: Explain On/Off toggle + hover/focus/click explanations + direct row jump
  wlthEl<HTMLInputElement>('toggle-milestone-explain').addEventListener('change', (e) => {
    wlthExplainEnabled = (e.target as HTMLInputElement).checked;
    try {
      localStorage.setItem(WLTH_EXPLAIN_KEY, wlthExplainEnabled ? '1' : '0');
    } catch {
      /* ignore */
    }
    if (!wlthExplainEnabled) {
      wlthHoveredMilestoneKey = null;
      wlthPinnedMilestoneKey = null;
    }
    if (wlthLastAnalysis) renderMilestones(wlthLastAnalysis, wlthLastMilestones);
  });

  const showcaseEl = wlthEl('milestones-showcase');
  const showcaseWrap = wlthEl('milestones-showcase-wrap');

  showcaseEl.addEventListener('mouseover', (e) => {
    if (!wlthExplainEnabled) return;
    const card = (e.target as HTMLElement).closest<HTMLElement>('.milestone-card');
    const key = (card?.dataset.milestoneKey as MilestoneKey | undefined) ?? null;
    if (key && key !== wlthHoveredMilestoneKey) {
      wlthHoveredMilestoneKey = key;
      renderMilestoneExplainPanel();
    }
  });

  showcaseEl.addEventListener('focusin', (e) => {
    if (!wlthExplainEnabled) return;
    const card = (e.target as HTMLElement).closest<HTMLElement>('.milestone-card');
    const key = (card?.dataset.milestoneKey as MilestoneKey | undefined) ?? null;
    if (key && key !== wlthHoveredMilestoneKey) {
      wlthHoveredMilestoneKey = key;
      renderMilestoneExplainPanel();
    }
  });

  showcaseWrap.addEventListener('mouseleave', () => {
    if (wlthHoveredMilestoneKey !== null) {
      wlthHoveredMilestoneKey = null;
      renderMilestoneExplainPanel();
    }
  });

  showcaseWrap.addEventListener('focusout', (e) => {
    const nextTarget = e.relatedTarget as Node | null;
    if (!nextTarget || !showcaseWrap.contains(nextTarget)) {
      if (wlthHoveredMilestoneKey !== null) {
        wlthHoveredMilestoneKey = null;
        renderMilestoneExplainPanel();
      }
    }
  });

  showcaseEl.addEventListener('click', (e) => {
    const target = e.target as HTMLElement;
    const card = target.closest<HTMLElement>('.milestone-card');
    if (!card) return;
    const yr = parseInt(card.dataset.milestoneYear || '0', 10);
    const period = parseInt(card.dataset.milestonePeriod || '0', 10);
    const key = card.dataset.milestoneKey as MilestoneKey | undefined;
    const clickedFoot = Boolean(target.closest('[data-locate-direct]'));

    if (!wlthExplainEnabled || clickedFoot) {
      locateMilestoneRow(yr, period);
      return;
    }

    if (key) {
      wlthPinnedMilestoneKey = wlthPinnedMilestoneKey === key ? null : key;
      wlthHoveredMilestoneKey = wlthPinnedMilestoneKey;
      renderMilestoneExplainPanel();
    }
  });

  wlthEl('milestone-explain-panel').addEventListener('click', (e) => {
    const target = e.target as HTMLElement;
    if (target.closest('#btn-explain-close')) {
      const prevKey = wlthPinnedMilestoneKey ?? wlthHoveredMilestoneKey;
      wlthPinnedMilestoneKey = null;
      wlthHoveredMilestoneKey = null;
      renderMilestoneExplainPanel();
      if (prevKey) {
        showcaseEl.querySelector<HTMLElement>(`.milestone-card[data-milestone-key="${prevKey}"]`)?.focus();
      }
      return;
    }
    const locateBtn = target.closest<HTMLElement>('[data-explain-locate-year]');
    if (locateBtn) {
      const yr = parseInt(locateBtn.dataset.explainLocateYear || '0', 10);
      const period = parseInt(locateBtn.dataset.explainLocatePeriod || '0', 10);
      locateMilestoneRow(yr, period);
    }
  });

  // Schedule View Switch (Yearly / Period) + Firefox Space-key guard inside <summary>
  const scheduleSwitchBtns = Array.from(document.querySelectorAll<HTMLButtonElement>('.schedule-switch-btn'));
  scheduleSwitchBtns.forEach((btn) => {
    const activate = (next: 'yearly' | 'period') => {
      if (next === wlthScheduleView) return;
      wlthScheduleView = next;
      syncScheduleSwitch();
      if (wlthLastAnalysis) renderSchedule(wlthLastAnalysis, wlthLastMilestones, true);
    };
    btn.addEventListener('click', (e) => {
      e.preventDefault();
      e.stopPropagation();
      activate(btn.dataset.scheduleView as 'yearly' | 'period');
    });
    btn.addEventListener('keydown', (e) => {
      if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') {
        e.preventDefault();
        e.stopPropagation();
        const visibleBtns = scheduleSwitchBtns.filter((b) => !b.hidden);
        if (visibleBtns.length <= 1) return;
        const visIdx = visibleBtns.indexOf(btn);
        const nextBtn = visibleBtns[(visIdx + (e.key === 'ArrowRight' ? 1 : -1) + visibleBtns.length) % visibleBtns.length];
        if (nextBtn) {
          nextBtn.focus();
          activate(nextBtn.dataset.scheduleView as 'yearly' | 'period');
        }
      } else if (e.key === ' ') {
        e.preventDefault();
        e.stopPropagation();
        activate(btn.dataset.scheduleView as 'yearly' | 'period');
      }
    });
    btn.addEventListener('keyup', (e) => {
      if (e.key === ' ') {
        e.preventDefault();
        e.stopPropagation();
      }
    });
  });

  // Header Actions: Pin to compare
  wlthEl('btn-pin').addEventListener('click', () => {
    if (wlthPinnedState) {
      wlthPinnedState = null;
      wlthPinnedAnalysis = null;
      wlthSavePinnedState();
      wlthRender();
      wlthShowToast('Pinned Plan A cleared');
    } else {
      if (!wlthLastAnalysis?.hasPlan) {
        wlthShowToast('Enter a valid plan before pinning');
        return;
      }
      wlthPinnedState = wlthCloneInputs(wlthState);
      wlthPinnedAnalysis = analyzeWealth(wlthPinnedState);
      wlthSavePinnedState();
      wlthRender();
      wlthShowToast('Pinned current plan as Plan A — tweak inputs to compare');
    }
  });

  wlthEl('btn-pin-swap').addEventListener('click', () => {
    if (!wlthPinnedState) return;
    if (!wlthLastAnalysis?.hasPlan) {
      wlthShowToast('Enter a valid plan before swapping with Plan A');
      return;
    }
    const prevCurrent = wlthCloneInputs(wlthState);
    const nextCurrent = wlthCloneInputs(wlthPinnedState);
    wlthPinnedState = prevCurrent;
    wlthPinnedAnalysis = analyzeWealth(wlthPinnedState);
    wlthSavePinnedState();
    wlthTriggerKineticPulse();
    wlthUpdate(nextCurrent, true);
    wlthShowToast('Swapped Plan A and current Plan B');
  });

  wlthEl('btn-pin-restore').addEventListener('click', () => {
    if (!wlthPinnedState) return;
    const restored = wlthCloneInputs(wlthPinnedState);
    wlthTriggerKineticPulse();
    wlthUpdate(restored, true);
    wlthShowToast('Restored Plan A inputs');
  });

  wlthEl('btn-pin-clear').addEventListener('click', () => {
    wlthPinnedState = null;
    wlthPinnedAnalysis = null;
    wlthSavePinnedState();
    wlthRender();
    wlthShowToast('Comparison cleared');
  });

  // Lazy-render growth schedule when user expands <details id="schedule-details">
  const scheduleDetailsEl = document.getElementById('schedule-details') as HTMLDetailsElement | null;
  scheduleDetailsEl?.addEventListener('toggle', () => {
    if (scheduleDetailsEl.open && wlthScheduleDirty && wlthLastAnalysis) {
      renderSchedule(wlthLastAnalysis, wlthLastMilestones, true);
    }
  });

  // Portable clipboard helper (with iOS Safari / non-HTTPS textarea fallback)
  const wlthCopyText = async (text: string): Promise<boolean> => {
    const legacyCopy = (): boolean => {
      try {
        const ta = document.createElement('textarea');
        ta.value = text;
        ta.setAttribute('readonly', '');
        ta.style.position = 'fixed';
        ta.style.top = '0';
        ta.style.left = '-9999px';
        ta.style.fontSize = '16px';
        document.body.appendChild(ta);
        ta.focus({ preventScroll: true });
        ta.select();
        try {
          ta.setSelectionRange(0, text.length);
        } catch {
          /* ignore */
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
        return legacyCopy();
      }
    }
    return legacyCopy();
  };

  // Header Action: Share Link
  wlthEl('btn-share').addEventListener('click', async () => {
    const query = wlthSerializeUrlInputs(wlthState);
    const url = `${window.location.origin}${window.location.pathname}${query}`;
    const ok = await wlthCopyText(url);
    if (ok) {
      wlthShowToast('Shareable wealth plan link copied');
    } else {
      try {
        window.history.replaceState(null, '', `${window.location.pathname}${query}`);
        wlthShowToast('URL updated — copy from your address bar to share');
      } catch {
        wlthShowToast('Could not copy link to clipboard');
      }
    }
  });

  // Header Action: Atelier Suite Home switcher, 5-Scale Luminance Theme & Wide Studio Layout
  wlthBindSuiteSwitcher();
  wlthBindThemePopover();
  wlthEl('btn-layout-wide')?.addEventListener('click', () => {
    const nextWide = !wlthIsWideLayout();
    wlthApplyWideLayout(nextWide, true);
    wlthShowToast(nextWide ? 'Wide studio layout enabled' : 'Standard layout restored');
  });

  // Print Statement (ensures pristine light-mode canvases and expanded schedule table)
  let scheduleWasClosedBeforePrint = false;
  let wlthPrintPrepared = false;
  const enterPrintMode = () => {
    if (wlthPrintPrepared) return;
    wlthPrintPrepared = true;
    const details = wlthEl<HTMLDetailsElement>('schedule-details');
    if (details && !details.open) {
      scheduleWasClosedBeforePrint = true;
      details.open = true;
    }
    if (wlthScheduleDirty && wlthLastAnalysis) {
      renderSchedule(wlthLastAnalysis, wlthLastMilestones, true);
    }
    setPrintLightMode(true);
    wlthChartsManager?.preparePrintCharts();
  };
  const exitPrintMode = () => {
    if (!wlthPrintPrepared) return;
    wlthPrintPrepared = false;
    if (scheduleWasClosedBeforePrint) {
      const details = wlthEl<HTMLDetailsElement>('schedule-details');
      if (details) details.open = false;
      scheduleWasClosedBeforePrint = false;
    }
    setPrintLightMode(false);
    wlthChartsManager?.drawAll();
  };
  const triggerPrint = () => {
    enterPrintMode();
    window.print();
  };
  window.addEventListener('beforeprint', enterPrintMode);
  window.addEventListener('afterprint', exitPrintMode);
  window.addEventListener('focus', () => {
    if (wlthPrintPrepared && !window.matchMedia?.('print')?.matches) {
      exitPrintMode();
    }
  });
  const printMql = window.matchMedia?.('print') ?? null;
  wlthAddMqlListener(printMql, () => {
    if (printMql?.matches) enterPrintMode();
    else exitPrintMode();
  });
  wlthEl('btn-print').addEventListener('click', triggerPrint);
  wlthEl('btn-print-table').addEventListener('click', triggerPrint);

  // Reset with Undo
  wlthEl('btn-reset').addEventListener('click', () => {
    const prev = { ...wlthState, ageStepMilestones: wlthState.ageStepMilestones.map((m) => ({ ...m })) };
    wlthTriggerKineticPulse();
    wlthUpdate(
      {
        ...WLTH_DEFAULT_INPUTS,
        ageStepMilestones: WLTH_DEFAULT_AGE_MILESTONES.map((m) => ({ ...m })),
        startDate: wlthDefaultStartDate(),
        endDate: defaultEndDate(47)
      },
      true
    );
    wlthShowToast('Reset to Age 18 → 65 S&P 500 baseline', {
      actionLabel: 'Undo',
      onAction: () => wlthUpdate(prev, true)
    });
  });

  // Download CSV (UTF-8 BOM for Windows/macOS Excel + delayed revoke for Safari)
  wlthEl('btn-csv').addEventListener('click', () => {
    if (!wlthLastAnalysis || !wlthLastAnalysis.hasPlan) return;
    const csv = wlthBuildScheduleCsv(wlthLastAnalysis, wlthScheduleView);
    const filename = wlthBuildCsvFilename(wlthLastAnalysis, wlthScheduleView);
    const blob = new Blob(['\uFEFF', csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = filename;
    document.body.appendChild(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 4000);
    wlthShowToast(`Exported ${filename}`);
  });

  // Copy Executive Summary
  wlthEl('btn-copy-summary').addEventListener('click', async () => {
    if (!wlthLastAnalysis || !wlthLastAnalysis.hasPlan) return;
    const text = wlthBuildExecutiveSummary(wlthLastAnalysis, wlthPinnedAnalysis);
    const ok = await wlthCopyText(text);
    wlthShowToast(ok ? 'Executive wealth summary copied to clipboard' : 'Unable to access clipboard in this context');
  });
};

// ---------- Boot ----------

const boot = () => {
  wlthInitTheme();
  wlthInitLayout();
  if (!wlthHydratedFromUrl) wlthSaveNow();
  wlthBindEvents();
  wlthChartsManager = new WealthChartsManager({
    onApply: (action) => {
      const prev = { ...wlthState };
      wlthTriggerKineticPulse();
      wlthUpdate(action.patch, true);
      wlthShowToast(action.message, {
        actionLabel: 'Undo',
        onAction: () => wlthUpdate(prev, true)
      });
    },
    onMilestoneClick: (m) => locateMilestoneRow(m.year, m.periodIndex)
  });
  wlthRender(true);
};

if (typeof window !== 'undefined' && typeof document !== 'undefined' && document.getElementById('wealth-form')) {
  window.addEventListener('pagehide', wlthFlushPendingSave);
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') wlthFlushPendingSave();
  });

  if (import.meta.env.PROD && 'serviceWorker' in navigator && /^https?:$/.test(window.location.protocol)) {
    window.addEventListener('load', () => {
      navigator.serviceWorker.register('/sw.js').catch(() => {
        /* ignore registration failure in restricted environments */
      });
    });
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', boot);
  } else {
    boot();
  }
}
