/**
 * TrueWealth — Atelier UI Controller.
 * One reactive form in, one precision WealthAnalysis out.
 * All financial math lives in ./core/wealth.ts & ./core/scenarios.ts.
 */

import {
  AGE_STEP_PRESETS_BY_FREQ,
  CURRENCIES,
  DEFAULT_AGE_MILESTONES,
  DEFAULT_INPUTS,
  FREQUENCIES,
  INTERVAL_AMOUNT_PILLS_BY_FREQ,
  INTERVAL_STEP_PRESETS_BY_FREQ,
  MARKET_BENCHMARKS,
  defaultEndDate,
  defaultStartDate
} from './core/presets.js';
import {
  addMonthsClamped,
  analyzeWealth,
  clamp,
  parseDate,
  parseUrlInputs,
  recurringContributionAt,
  round2,
  sanitizeInputs,
  serializeUrlInputs,
  toIsoDate
} from './core/wealth.js';
import {
  buildCsvFilename,
  buildExecutiveSummary,
  buildScheduleCsv,
  formatAge,
  formatCompactMoney,
  formatCurrencyInput,
  formatDuration,
  formatLiveCurrencyInput,
  formatMoney,
  formatMonthYear,
  formatMultiplier,
  formatSignedCompactMoney,
  formatSignedMoney,
  formatYearsShort,
  parseCurrencyInput
} from './core/format.js';
import {
  GoalSeekResult,
  MilestoneData,
  MilestoneKey,
  activeBalance,
  buildMilestones,
  comparePlans,
  solveContributionForGoal
} from './core/scenarios.js';
import { HorizonMode, NoteAction, TimingMode, WealthAnalysis, WealthInputs } from './core/types.js';
import { WealthChartsManager, setPrintLightMode } from './charts/wealth-charts.js';
import { prefersReducedMotion } from './charts/chart-utils.js';

const STORAGE_KEY = 'truewealth:v1.0';
const PINNED_STORAGE_KEY = 'truewealth:pinned:v1.0';
const THEME_KEY = 'truemortgage:theme';
const LEGACY_THEME_KEY = 'truewealth:theme';
const LAYOUT_KEY = 'truemortgage:layout';
const EXPLAIN_KEY = 'truewealth:explain';
const TEXT_KEYS = new Set<keyof WealthInputs>([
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

const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;

const escapeHtml = (s: string): string =>
  s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');

// ---------- State & URL hydration ----------

const loadFromUrl = (): Partial<WealthInputs> | null => {
  if (typeof window === 'undefined' || !window.location.search) return null;
  return parseUrlInputs(window.location.search);
};

const clearUrlQueryIfPresent = () => {
  if (typeof window !== 'undefined' && window.location.search) {
    window.history.replaceState(null, '', window.location.pathname);
  }
};

let hydratedFromUrl = false;

const loadState = (): WealthInputs => {
  const urlState = loadFromUrl();
  if (urlState) {
    hydratedFromUrl = true;
    return sanitizeInputs({
      ...DEFAULT_INPUTS,
      startDate: defaultStartDate(),
      endDate: defaultEndDate(47),
      ...urlState
    });
  }
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (raw) return sanitizeInputs(JSON.parse(raw));
  } catch {
    /* ignore corrupt storage */
  }
  return sanitizeInputs({ ...DEFAULT_INPUTS, startDate: defaultStartDate(), endDate: defaultEndDate(47) });
};

const loadPinnedState = (): WealthInputs | null => {
  try {
    const raw = localStorage.getItem(PINNED_STORAGE_KEY);
    if (raw) return sanitizeInputs(JSON.parse(raw));
  } catch {
    /* ignore */
  }
  return null;
};

const loadExplainPref = (): boolean => {
  try {
    const raw = localStorage.getItem(EXPLAIN_KEY);
    if (raw === '0' || raw === 'false') return false;
  } catch {
    /* ignore */
  }
  return true;
};

let state: WealthInputs = loadState();
let pinnedState: WealthInputs | null = loadPinnedState();
let pinnedAnalysis: WealthAnalysis | null = pinnedState ? analyzeWealth(pinnedState) : null;
let explainEnabled: boolean = loadExplainPref();
let hoveredMilestoneKey: MilestoneKey | null = null;
let pinnedMilestoneKey: MilestoneKey | null = null;
let scheduleView: 'yearly' | 'period' = 'yearly';
let lastRenderedTheadView: 'yearly' | 'period' | null = null;
let lastAnalysis: WealthAnalysis | null = null;
let lastMilestones: MilestoneData[] = [];
let lastNoteActions: Array<NoteAction | undefined> = [];
let goalSeekerOpen = false;
let goalTargetAmount = 1_000_000;
let lastGoalResult: GoalSeekResult | null = null;
let chartsManager: WealthChartsManager | null = null;
let saveTimer: ReturnType<typeof setTimeout> | undefined;
let hasPendingSave = false;
let srAnnounceTimer: ReturnType<typeof setTimeout> | undefined;
let toastTimer: ReturnType<typeof setTimeout> | undefined;
let lastAgeListKey = '';

const saveNow = () => {
  clearTimeout(saveTimer);
  saveTimer = undefined;
  hasPendingSave = false;
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
  } catch {
    /* private mode */
  }
};

const save = () => {
  hasPendingSave = true;
  clearTimeout(saveTimer);
  saveTimer = setTimeout(saveNow, 220);
};

const flushPendingSave = () => {
  if (hasPendingSave) saveNow();
};

const savePinnedState = () => {
  try {
    if (pinnedState) localStorage.setItem(PINNED_STORAGE_KEY, JSON.stringify(pinnedState));
    else localStorage.removeItem(PINNED_STORAGE_KEY);
  } catch {
    /* ignore */
  }
};

const triggerKineticPulse = () => {
  if (prefersReducedMotion()) return;
  const el = $('out-ending-wealth');
  if (!el) return;
  el.classList.remove('kinetic-pulse');
  void el.offsetWidth;
  el.classList.add('kinetic-pulse');
};

const update = (patch: Partial<WealthInputs>, forceInputs = false) => {
  state = sanitizeInputs({ ...state, ...patch });
  clearUrlQueryIfPresent();
  save();
  render(forceInputs);
};

// ---------- Theme management (5-scale luminance spectrum) ----------

type ThemeLevel = 1 | 2 | 3 | 4 | 5;

const THEME_SCALE_META: Record<ThemeLevel, { name: string; polarity: 'light' | 'dark'; themeColor: string }> = {
  1: { name: 'Alabaster', polarity: 'light', themeColor: '#f8f9fa' },
  2: { name: 'Pietra', polarity: 'light', themeColor: '#ccced2' },
  3: { name: 'Argilla', polarity: 'light', themeColor: '#9ca0a8' },
  4: { name: 'Graphite', polarity: 'dark', themeColor: '#303542' },
  5: { name: 'Obsidian', polarity: 'dark', themeColor: '#090b10' }
};

const addMqlListener = (mql: MediaQueryList | null, handler: () => void) => {
  if (!mql) return;
  if (typeof mql.addEventListener === 'function') {
    mql.addEventListener('change', handler);
  } else if (typeof (mql as MediaQueryList & { addListener?: (fn: () => void) => void }).addListener === 'function') {
    (mql as MediaQueryList & { addListener: (fn: () => void) => void }).addListener(handler);
  }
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
    return (
      parseStoredThemeLevel(localStorage.getItem(THEME_KEY)) ??
      parseStoredThemeLevel(localStorage.getItem(LEGACY_THEME_KEY))
    );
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

// ---------- Desktop Wide Studio layout toggle ----------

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

// ---------- Toast ----------

const showToast = (message: string, options?: { actionLabel?: string; onAction?: () => void }) => {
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

// ---------- Form & Slider Synchronization ----------

const setSliderFill = (slider: HTMLInputElement) => {
  const min = parseFloat(slider.min) || 0;
  const max = parseFloat(slider.max) || 100;
  const val = parseFloat(slider.value) || 0;
  const pct = max > min ? clamp(((val - min) / (max - min)) * 100, 0, 100) : 0;
  slider.style.setProperty('--slider-pct', `${pct}%`);
};

const setField = (el: HTMLInputElement | HTMLSelectElement, value: string, force = false) => {
  if ((force || document.activeElement !== el) && el.value !== value) {
    el.value = value;
  }
};

const syncFormControls = (a: WealthAnalysis, forceInputs = false) => {
  const inp = a.inputs;
  const cur = inp.currency;
  const sym = CURRENCIES[cur].symbol;
  const freq = FREQUENCIES[inp.frequency];

  // Currency symbols
  document.querySelectorAll<HTMLElement>('[data-currency]').forEach((el) => {
    if (el.textContent !== sym) el.textContent = sym;
  });

  // Mode segmented switcher
  document.querySelectorAll<HTMLButtonElement>('.seg-btn[data-mode]').forEach((btn) => {
    const active = btn.dataset.mode === inp.mode;
    btn.classList.toggle('active', active);
    btn.setAttribute('aria-checked', String(active));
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
  });

  // Sync all [data-key] inputs
  document.querySelectorAll<HTMLInputElement | HTMLSelectElement>('[data-key]').forEach((el) => {
    const key = el.dataset.key as keyof WealthInputs;
    const val = inp[key];
    const isZeroPlaceholder = el instanceof HTMLInputElement && el.placeholder === '0';
    if (el.dataset.format === 'currency') {
      const n = Number(val);
      const formatted = n === 0 && isZeroPlaceholder ? '' : formatCurrencyInput(n);
      setField(el, formatted, forceInputs);
    } else if (TEXT_KEYS.has(key)) {
      setField(el, String(val ?? ''), forceInputs);
    } else {
      const n = Number(val);
      const formatted = n === 0 && isZeroPlaceholder ? '' : String(round2(n));
      setField(el, formatted, forceInputs);
    }
  });

  // Sliders sync
  const slStartAge = $<HTMLInputElement>('slider-start-age');
  slStartAge.value = String(clamp(inp.startAge, 0, 75));
  setSliderFill(slStartAge);

  const slEndAge = $<HTMLInputElement>('slider-end-age');
  slEndAge.value = String(clamp(inp.endAge, 10, 95));
  setSliderFill(slEndAge);

  const slContrib = $<HTMLInputElement>('slider-contribution');
  slContrib.max = String(freq.sliderMax);
  slContrib.step = String(freq.sliderStep);
  slContrib.value = String(clamp(inp.contributionAmount, 0, freq.sliderMax));
  setSliderFill(slContrib);

  const slReturn = $<HTMLInputElement>('slider-return');
  slReturn.value = String(clamp(inp.annualReturn, 0, 16));
  setSliderFill(slReturn);

  const slEsc = $<HTMLInputElement>('slider-escalation');
  slEsc.value = String(clamp(inp.annualEscalation, 0, 10));
  setSliderFill(slEsc);

  // Horizon badges
  const horizonStr =
    a.plan.horizonYears > 0
      ? `${formatYearsShort(a.plan.horizonYears)} · ${a.plan.startDate.getFullYear()} → ${a.plan.endDate.getFullYear()}`
      : 'Set end > start';
  $('horizon-badge-age').textContent = horizonStr;
  $('horizon-badge-date').textContent =
    a.plan.horizonMonths > 0 ? formatDuration(a.plan.horizonMonths) : 'End must follow start';

  // Contribution annualized equivalent badge
  if (inp.contributionAmount > 0) {
    $('contrib-equiv-badge').textContent = `${formatCompactMoney(a.annualContribution, cur)}/yr · ${formatMoney(
      a.dailyEquivalent,
      cur,
      a.dailyEquivalent < 10
    )}/day`;
  } else {
    $('contrib-equiv-badge').textContent = 'No recurring deposits';
  }

  // Starting sum subtle tag
  $('starting-sum-share').textContent =
    inp.startingSum > 0 && a.plan.totalInvested > 0
      ? `${Math.round((inp.startingSum / a.plan.totalInvested) * 100)}% of total cash in`
      : '';

  // Dynamic contribution presets tailored to active frequency
  document.querySelectorAll<HTMLButtonElement>('[data-contrib-preset]').forEach((btn, idx) => {
    const presetVal = freq.presets[idx];
    if (presetVal === undefined) return;
    btn.textContent = formatCompactMoney(presetVal, cur);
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
    btn.textContent = v === 0 ? `${sym}0` : formatCompactMoney(v, cur);
    btn.classList.toggle('active', Math.abs(inp.startingSum - v) < 0.01);
  });

  // Market return benchmark pills & hint
  let matchedBench = MARKET_BENCHMARKS.find((b) => Math.abs(b.annualReturn - inp.annualReturn) < 0.05);
  document.querySelectorAll<HTMLButtonElement>('[data-return]').forEach((btn) => {
    const v = parseFloat(btn.dataset.return || '0');
    btn.classList.toggle('active', Math.abs(inp.annualReturn - v) < 0.05);
  });
  const realNet = a.plan.realEffectiveAnnualReturn;
  $('return-hint').textContent = matchedBench
    ? `${matchedBench.description} Net real return after ${inp.inflationRate}% inflation & ${inp.feeRate}% fee: ${realNet.toFixed(1)}%/yr.`
    : `Custom rate (${inp.annualReturn}% nominal). Net real return after ${inp.inflationRate}% inflation & ${inp.feeRate}% fee: ${realNet.toFixed(1)}%/yr.`;

  // Fee preset pills
  document.querySelectorAll<HTMLButtonElement>('[data-fee]').forEach((btn) => {
    const v = parseFloat(btn.dataset.fee || '0');
    btn.classList.toggle('active', Math.abs(inp.feeRate - v) < 0.005);
  });

  // Hero Today's Dollars switch
  const realToggle = $<HTMLInputElement>('toggle-real-dollars');
  if (realToggle.checked !== inp.showRealDollars) realToggle.checked = inp.showRealDollars;

  // Period schedule switch label (Monthly / Bi-Weekly / Weekly / Yearly)
  const periodBtn = $('schedule-btn-period');
  periodBtn.textContent = inp.frequency === 'yearly' ? 'Periods' : freq.label;
  periodBtn.hidden = inp.frequency === 'yearly';
  if (inp.frequency === 'yearly' && scheduleView === 'period') {
    scheduleView = 'yearly';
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
  const sym = CURRENCIES[cur].symbol;
  const freq = FREQUENCIES[inp.frequency];
  const real = inp.showRealDollars;
  const boostVal = real ? a.realStepUpAdvantage : a.stepUpAdvantage;

  // --- 1. Step up by Age ---
  const ageCard = $('age-step-card');
  const ageToggle = $<HTMLInputElement>('toggle-age-step');
  const agePanel = $('age-step-panel');
  const ageBoost = $('age-step-boost');
  ageCard.classList.toggle('is-active', inp.ageStepEnabled);
  if (ageToggle.checked !== inp.ageStepEnabled) ageToggle.checked = inp.ageStepEnabled;
  agePanel.hidden = !inp.ageStepEnabled;

  if (inp.ageStepEnabled && inp.ageStepMilestones.length > 0) {
    const sorted = inp.ageStepMilestones.slice().sort((x, y) => x.age - y.age);
    const firstAge = sorted[0]!.age;
    const lastStep = sorted[sorted.length - 1]!;
    $('age-step-summary').textContent = `${sorted.length} step${sorted.length === 1 ? '' : 's'} · Age ${firstAge}→${
      lastStep.age
    } (${formatCompactMoney(inp.contributionAmount, cur)} → ${formatCompactMoney(lastStep.amount, cur)}${freq.shortLabel})`;
    $('age-step-trail').textContent = `${formatCompactMoney(inp.contributionAmount, cur)} → ${formatCompactMoney(
      a.finalRecurringAmount,
      cur
    )}${freq.shortLabel}`;
  } else {
    $('age-step-summary').textContent = 'Jump deposits to target amounts at key ages';
    $('age-step-trail').textContent = '';
  }

  if (inp.ageStepEnabled && boostVal >= 100) {
    ageBoost.hidden = false;
    ageBoost.textContent = `+${formatCompactMoney(boostVal, cur)}`;
  } else {
    ageBoost.hidden = true;
  }

  // Highlight matching Age preset pill or Custom
  const agePresets = AGE_STEP_PRESETS_BY_FREQ[inp.frequency];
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
  const ageListEl = $('age-step-list');
  const listKey = `${inp.ageStepMilestones.length}|${cur}|${inp.frequency}`;
  const isEditingAgeList = ageListEl.contains(document.activeElement);
  if (forceInputs || listKey !== lastAgeListKey || !isEditingAgeList) {
    if (listKey !== lastAgeListKey || forceInputs) {
      lastAgeListKey = listKey;
      ageListEl.innerHTML = inp.ageStepMilestones
        .map(
          (m, idx) => `
        <div class="age-step-row" role="listitem">
          <div class="input-wrap compact-wrap">
            <span class="prefix">Age</span>
            <input type="number" class="age-step-age" data-step-idx="${idx}" min="0" max="105" step="1" value="${m.age}" aria-label="Age for step ${idx + 1}" />
          </div>
          <span class="age-step-arrow" aria-hidden="true">→</span>
          <div class="input-wrap compact-wrap">
            <span class="prefix">${escapeHtml(sym)}</span>
            <input type="text" class="age-step-amount" data-step-idx="${idx}" data-format="currency" inputmode="decimal" value="${formatCurrencyInput(
              m.amount,
              0
            )}" aria-label="Deposit amount for step ${idx + 1}" />
            <span class="suffix">${escapeHtml(freq.shortLabel)}</span>
          </div>
          <button type="button" class="age-step-remove" data-remove-step="${idx}" title="Remove age step" aria-label="Remove age step ${idx + 1}">×</button>
        </div>`
        )
        .join('');
    } else {
      const ageInputs = ageListEl.querySelectorAll<HTMLInputElement>('.age-step-age');
      const amtInputs = ageListEl.querySelectorAll<HTMLInputElement>('.age-step-amount');
      inp.ageStepMilestones.forEach((m, idx) => {
        if (ageInputs[idx]) setField(ageInputs[idx]!, String(m.age), false);
        if (amtInputs[idx]) setField(amtInputs[idx]!, formatCurrencyInput(m.amount, 0), false);
      });
    }
  }

  // --- 2. Step up by Time Frame ---
  const intCard = $('interval-step-card');
  const intToggle = $<HTMLInputElement>('toggle-interval-step');
  const intPanel = $('interval-step-panel');
  const intBoost = $('interval-step-boost');
  intCard.classList.toggle('is-active', inp.intervalStepEnabled);
  if (intToggle.checked !== inp.intervalStepEnabled) intToggle.checked = inp.intervalStepEnabled;
  intPanel.hidden = !inp.intervalStepEnabled;

  if (inp.intervalStepEnabled && inp.intervalStepAmount > 0) {
    $('interval-step-summary').textContent = `+${formatMoney(inp.intervalStepAmount, cur)}${freq.shortLabel} every ${
      inp.intervalStepYears
    } yr${inp.intervalStepYears === 1 ? '' : 's'}`;
  } else {
    $('interval-step-summary').textContent = 'Increase deposits every 1, 2, or 5 years';
  }

  if (inp.intervalStepEnabled && boostVal >= 100 && !inp.ageStepEnabled) {
    intBoost.hidden = false;
    intBoost.textContent = `+${formatCompactMoney(boostVal, cur)}`;
  } else if (inp.intervalStepEnabled && inp.ageStepEnabled && inp.intervalStepAmount > 0) {
    intBoost.hidden = false;
    intBoost.textContent = `+${formatCompactMoney(inp.intervalStepAmount, cur)}/${inp.intervalStepYears}y`;
  } else {
    intBoost.hidden = true;
  }

  // Combo presets (e.g. +$25 / 1y, +$50 / 2y, +$150 / 5y)
  const intPresets = INTERVAL_STEP_PRESETS_BY_FREQ[inp.frequency];
  document.querySelectorAll<HTMLButtonElement>('[data-interval-preset]').forEach((btn) => {
    const id = btn.dataset.intervalPreset || '';
    const preset = intPresets.find((p) => p.id === id);
    if (!preset) return;
    btn.textContent = `+${formatCompactMoney(preset.amount, cur)} / ${preset.everyYears}y`;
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
  const amtPresets = INTERVAL_AMOUNT_PILLS_BY_FREQ[inp.frequency];
  document.querySelectorAll<HTMLButtonElement>('[data-interval-amt-idx]').forEach((btn, idx) => {
    const amt = amtPresets[idx];
    if (amt === undefined) return;
    btn.textContent = `+${formatCompactMoney(amt, cur)}`;
    btn.dataset.intervalAmtVal = String(amt);
    btn.classList.toggle('active', Math.abs(inp.intervalStepAmount - amt) < 0.01);
  });

  // Live preview trajectory line
  const previewEl = $('interval-step-preview');
  if (inp.intervalStepEnabled && inp.intervalStepAmount > 0 && a.plan.horizonYears > 0) {
    const totalYears = Math.max(1, Math.ceil(a.plan.horizonYears));
    const stepCount = Math.floor(Math.max(0, totalYears - 1) / inp.intervalStepYears);
    const endRate = recurringContributionAt(
      { ...inp, ageStepEnabled: false, annualEscalation: 0 },
      totalYears,
      inp.startAge
    );
    const boostHtml =
      !inp.ageStepEnabled && boostVal >= 100
        ? ` (<strong>+${formatCompactMoney(boostVal, cur)}</strong> vs. flat)`
        : '';
    previewEl.innerHTML = `${stepCount} step-up${stepCount === 1 ? '' : 's'} over ${formatYearsShort(
      a.plan.horizonYears
    )}: <strong>${escapeHtml(formatMoney(inp.contributionAmount, cur))} → ${escapeHtml(
      formatMoney(endRate, cur)
    )}${escapeHtml(freq.shortLabel)}</strong>${boostHtml}`;
  } else {
    previewEl.textContent = '';
  }
};

// ---------- Hero, Stats, Delta Badges, Advantage, Notes ----------

const setDeltaBadge = (el: HTMLElement, text: string | null, sentiment: 'better' | 'worse' | 'neutral') => {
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
  const bar = $('pinned-bar');
  const pinBtn = $('btn-pin');
  const pinText = $('btn-pin-text');
  const isPinned = Boolean(pinnedState && pinnedAnalysis);

  pinBtn.classList.toggle('is-pinned', isPinned);
  pinBtn.setAttribute('aria-pressed', String(isPinned));
  pinBtn.title = isPinned ? 'Unpin Plan A comparison' : 'Pin current plan as Plan A to compare against changes';
  pinText.textContent = isPinned ? 'Pinned · Clear' : 'Pin to compare';

  if (!isPinned || !pinnedAnalysis) {
    bar.hidden = true;
    return;
  }

  bar.hidden = false;
  const p = pinnedAnalysis.inputs;
  const freq = FREQUENCIES[p.frequency];
  const cur = a.inputs.currency;
  const horizonLabel =
    p.mode === 'age' ? `Age ${p.startAge}→${p.endAge}` : `${formatYearsShort(pinnedAnalysis.plan.horizonYears)}`;
  $('pinned-bar-meta').textContent = `· ${horizonLabel} · ${formatCompactMoney(p.contributionAmount, cur)}${
    freq.shortLabel
  } @ ${p.annualReturn}% (${formatCompactMoney(activeBalance(pinnedAnalysis.plan, a.inputs.showRealDollars), cur)})`;
};

const renderResults = (a: WealthAnalysis) => {
  const inp = a.inputs;
  const cur = inp.currency;
  const real = inp.showRealDollars;
  const freq = FREQUENCIES[inp.frequency];

  // Hero Label
  const targetDescriptor =
    inp.mode === 'age'
      ? `AT AGE ${Math.round(inp.endAge)}`
      : `BY ${formatMonthYear(a.plan.endDate, cur).toUpperCase()}`;
  $('hero-label').textContent = real
    ? `TODAY'S PURCHASING POWER ${targetDescriptor}`
    : `PROJECTED WEALTH ${targetDescriptor}`;

  if (!a.hasPlan) {
    $('out-ending-wealth').textContent = '—';
    $('out-horizon-tag').textContent = '';
    $('out-hero-sub').textContent = 'Enter a starting sum or recurring deposit to see compounding growth.';
    $('out-multiplier-pill').textContent = '—';
    $('out-real-companion').textContent = '';
    $('out-invested').textContent = '—';
    $('out-invested-sub').textContent = '';
    $('out-growth').textContent = '—';
    $('out-growth-sub').textContent = '';
    $('out-income').textContent = '—';
    $('out-income-sub').textContent = '';
    $('advantage-card').hidden = true;
    $('hero-delta-row').hidden = true;
    return;
  }

  const endBal = activeBalance(a.plan, real);
  const growthDisplay = real ? a.plan.realTotalGrowth : a.plan.totalGrowth;
  const incomeDisplay = real ? a.plan.realMonthlySafeWithdrawal : a.plan.monthlySafeWithdrawal;
  const annualIncomeDisplay = real ? a.plan.realAnnualSafeWithdrawal : a.plan.annualSafeWithdrawal;

  $('out-ending-wealth').textContent = formatMoney(endBal, cur);
  $('out-horizon-tag').textContent = `in ${formatYearsShort(a.plan.horizonYears)}`;
  $('out-hero-sub').textContent = `${formatMoney(a.plan.totalInvested, cur)} invested · ${formatMoney(
    a.plan.totalGrowth,
    cur
  )} compound growth (${Math.max(0, a.plan.growthSharePct).toFixed(1)}%)`;

  $('out-multiplier-pill').textContent = `${formatMultiplier(a.plan.growthMultiplier)} your money`;
  $('out-real-companion').textContent = real
    ? `Nominal future value: ${formatMoney(a.plan.endingBalance, cur)}`
    : inp.inflationRate > 0
      ? `Today's purchasing power: ${formatMoney(a.plan.realEndingBalance, cur)}`
      : `Zero inflation assumed`;

  // Print metadata line
  $('out-print-meta').textContent = `Plan: ${
    inp.mode === 'age' ? `Age ${inp.startAge}→${inp.endAge}` : `${inp.startDate}→${inp.endDate}`
  } (${formatYearsShort(a.plan.horizonYears)}) · ${formatMoney(inp.startingSum, cur)} start + ${formatMoney(
    inp.contributionAmount,
    cur
  )}${freq.shortLabel} · ${inp.annualReturn}% return · ${inp.feeRate}% fee · ${inp.inflationRate}% inflation`;

  // Stat 1: Total Invested
  $('out-invested').textContent = formatMoney(a.plan.totalInvested, cur);
  $('out-invested-sub').textContent =
    a.hasStepUps && a.finalRecurringAmount > inp.contributionAmount + 0.5
      ? `${formatCompactMoney(inp.contributionAmount, cur)} → ${formatCompactMoney(a.finalRecurringAmount, cur)}${freq.shortLabel} stepped`
      : inp.startingSum > 0 && a.plan.totalContributions > 0
        ? `${formatCompactMoney(inp.startingSum, cur)} start + ${formatCompactMoney(a.plan.totalContributions, cur)} deposits`
        : inp.startingSum > 0
          ? 'Lump sum starting capital only'
          : `${formatMoney(inp.contributionAmount, cur)}${freq.shortLabel} recurring`;

  // Stat 2: Compound Growth
  $('out-growth').textContent = `${growthDisplay >= 0 ? '+' : ''}${formatMoney(growthDisplay, cur)}`;
  $('out-growth-sub').textContent = real
    ? `Real gain above inflation · ${a.plan.realEffectiveAnnualReturn.toFixed(1)}%/yr`
    : `${Math.max(0, a.plan.growthSharePct).toFixed(1)}% of final wealth · ${formatMultiplier(a.plan.growthMultiplier)}`;

  // Stat 3: Sustainable Retirement Income (Interactive Goal Trigger)
  $('out-income-label').textContent = `${inp.safeWithdrawalRate}% Monthly income`;
  $('out-income').textContent = `${formatMoney(incomeDisplay, cur)}/mo`;
  $('out-income-sub').textContent = `${formatMoney(annualIncomeDisplay, cur)}/yr${real ? " (today's $)" : ''}`;

  // Pinned Plan A Delta Badges
  const heroDeltaRow = $('hero-delta-row');
  if (pinnedAnalysis && pinnedAnalysis.hasPlan) {
    const cmp = comparePlans(a, pinnedAnalysis);
    heroDeltaRow.hidden = false;
    setDeltaBadge(
      $('delta-wealth'),
      Math.abs(cmp.endingDelta) >= 1 ? `${formatSignedCompactMoney(cmp.endingDelta, cur)} vs Plan A` : 'Same as Plan A',
      cmp.endingDelta > 1 ? 'better' : cmp.endingDelta < -1 ? 'worse' : 'neutral'
    );
    setDeltaBadge(
      $('delta-income'),
      Math.abs(cmp.monthlyIncomeDelta) >= 1
        ? `${formatSignedMoney(cmp.monthlyIncomeDelta, cur, false, '/mo')}`
        : null,
      cmp.monthlyIncomeDelta > 1 ? 'better' : cmp.monthlyIncomeDelta < -1 ? 'worse' : 'neutral'
    );
    setDeltaBadge(
      $('delta-invested'),
      Math.abs(cmp.investedDelta) >= 1 ? `${formatSignedCompactMoney(cmp.investedDelta, cur)} vs A` : null,
      'neutral'
    );
    setDeltaBadge(
      $('delta-growth'),
      Math.abs(cmp.growthDelta) >= 1 ? `${formatSignedCompactMoney(cmp.growthDelta, cur)} vs A` : null,
      cmp.growthDelta > 1 ? 'better' : cmp.growthDelta < -1 ? 'worse' : 'neutral'
    );
    setDeltaBadge(
      $('delta-income-stat'),
      Math.abs(cmp.monthlyIncomeDelta) >= 1 ? `${formatSignedMoney(cmp.monthlyIncomeDelta, cur, false, '/mo')}` : null,
      cmp.monthlyIncomeDelta > 1 ? 'better' : cmp.monthlyIncomeDelta < -1 ? 'worse' : 'neutral'
    );
  } else {
    heroDeltaRow.hidden = true;
    $('delta-invested').hidden = true;
    $('delta-growth').hidden = true;
    $('delta-income-stat').hidden = true;
  }

  // Compounding Advantage Prestige Card
  const advCard = $('advantage-card');
  if (a.plan.totalGrowth >= 100) {
    advCard.hidden = false;
    $('out-advantage-title').textContent = `Compounding creates ${formatMoney(a.plan.totalGrowth, cur)} in pure market growth`;
    if (a.advantageOverHysa >= 100) {
      $('out-advantage-sub').textContent = `That's ${formatMoney(
        a.advantageOverHysa,
        cur
      )} more than parking the exact same deposits in a 4.0% savings account.`;
    } else {
      $('out-advantage-sub').textContent = `Your capital multiplies ${formatMultiplier(
        a.plan.growthMultiplier
      )} over ${formatYearsShort(a.plan.horizonYears)}.`;
    }
    const r72El = $('out-advantage-rule72');
    if (Number.isFinite(a.plan.doublingYears) && a.plan.doublingYears < 100) {
      r72El.hidden = false;
      const stepPart =
        a.hasStepUps && (real ? a.realStepUpAdvantage : a.stepUpAdvantage) >= 100
          ? ` Deposit step-ups add <strong>+${escapeHtml(
              formatMoney(real ? a.realStepUpAdvantage : a.stepUpAdvantage, cur)
            )}</strong> vs. flat deposits.`
          : '';
      r72El.innerHTML = `At <strong>${a.plan.effectiveAnnualReturn.toFixed(
        2
      )}%</strong> net annual return, your money doubles every <strong>${a.plan.doublingYears.toFixed(
        1
      )} years</strong> (${(a.plan.horizonYears / a.plan.doublingYears).toFixed(1)} doublings).${stepPart}`;
    } else {
      r72El.hidden = true;
    }
  } else {
    advCard.hidden = true;
  }

  // Wealth Composition Horizontal Bar & Purchasing Power Ledger
  const totalPos = Math.max(1, a.plan.startingSum + a.plan.totalContributions + Math.max(0, a.plan.totalGrowth));
  const startPct = (a.plan.startingSum / totalPos) * 100;
  const contribPct = (a.plan.totalContributions / totalPos) * 100;
  const growthPct = (Math.max(0, a.plan.totalGrowth) / totalPos) * 100;

  $('bar-start').style.width = `${startPct.toFixed(2)}%`;
  $('bar-contrib').style.width = `${contribPct.toFixed(2)}%`;
  $('bar-growth').style.width = `${growthPct.toFixed(2)}%`;
  $('legend-bar-start').hidden = a.plan.startingSum <= 0;

  $('out-bar-start').textContent = formatMoney(a.plan.startingSum, cur);
  $('out-bar-contrib').textContent = formatMoney(a.plan.totalContributions, cur);
  $('out-bar-growth').textContent = formatMoney(a.plan.totalGrowth, cur);
  $('out-wealth-ratio').textContent = `${formatMultiplier(a.plan.growthMultiplier)} wealth multiplier`;
  $('out-real-rate-tag').textContent = `${a.plan.realEffectiveAnnualReturn.toFixed(1)}% real CAGR`;

  const ledgerRows: Array<{ label: string; value: string; cls?: string }> = [
    { label: 'Projected balance (Nominal)', value: formatMoney(a.plan.endingBalance, cur) },
    {
      label: `Today's purchasing power (${inp.inflationRate}% inflation)`,
      value: formatMoney(a.plan.realEndingBalance, cur)
    },
    {
      label: `Annual safe income (${inp.safeWithdrawalRate}% SWR)`,
      value: `${formatMoney(a.plan.annualSafeWithdrawal, cur)}/yr`
    },
    {
      label: `Monthly safe income (Today's dollars)`,
      value: `${formatMoney(a.plan.realMonthlySafeWithdrawal, cur)}/mo`,
      cls: 'ledger-highlight'
    }
  ];
  if (a.plan.totalFeeDrag >= 1) {
    ledgerRows.push({
      label: `Lifetime fee drag (${inp.feeRate}%/yr)`,
      value: `−${formatMoney(a.plan.totalFeeDrag, cur)}`,
      cls: 'ledger-fee'
    });
  }
  $('wealth-ledger-list').innerHTML = ledgerRows
    .map(
      (r) =>
        `<div${r.cls ? ` class="${r.cls}"` : ''}><dt>${escapeHtml(r.label)}</dt><dd>${escapeHtml(r.value)}</dd></div>`
    )
    .join('');

  // Screen reader summary (calm debounced announcement)
  clearTimeout(srAnnounceTimer);
  srAnnounceTimer = setTimeout(() => {
    $('sr-summary').textContent = `Projected portfolio: ${formatMoney(endBal, cur)}${
      real ? " in today's dollars" : ''
    }, from ${formatMoney(a.plan.totalInvested, cur)} invested and ${formatMoney(a.plan.totalGrowth, cur)} growth.`;
  }, 500);
};

const renderNotes = (a: WealthAnalysis) => {
  const list = $('notes');
  lastNoteActions = [];
  if (a.notes.length === 0) {
    list.innerHTML = '';
    return;
  }
  list.innerHTML = a.notes
    .map((n, idx) => {
      lastNoteActions[idx] = n.action;
      const btnHtml = n.action
        ? `<button type="button" class="note-action-btn" data-note-action="${idx}">${escapeHtml(n.action.label)}</button>`
        : '';
      return `<li class="note ${n.level}"><span class="note-text">${escapeHtml(n.text)}</span>${btnHtml}</li>`;
    })
    .join('');
};

// ---------- Reverse Goal-Seeker ----------

const renderGoalSeeker = (a: WealthAnalysis) => {
  const card = $('goal-seeker-card');
  const statCard = $('stat-goal-card');
  card.hidden = !goalSeekerOpen;
  statCard.classList.toggle('is-open', goalSeekerOpen);
  statCard.setAttribute('aria-expanded', String(goalSeekerOpen));
  if (!goalSeekerOpen) return;

  const cur = a.inputs.currency;
  const freq = FREQUENCIES[a.inputs.frequency];
  const sym = CURRENCIES[cur].symbol;

  document.querySelectorAll<HTMLButtonElement>('[data-goal-target]').forEach((btn) => {
    const val = parseFloat(btn.dataset.goalTarget || '0');
    btn.textContent = formatCompactMoney(val, cur);
    btn.classList.toggle('active', Math.abs(goalTargetAmount - val) < 1);
  });

  const targetInput = $<HTMLInputElement>('in-goal-target');
  if (document.activeElement !== targetInput) {
    targetInput.value = formatCurrencyInput(goalTargetAmount, 0);
  }

  const res = solveContributionForGoal(a, goalTargetAmount);
  lastGoalResult = res;
  const textEl = $('goal-result-text');
  const applyBtn = $<HTMLButtonElement>('btn-goal-apply');
  const lensNote = res.inRealDollars ? " in today's dollars" : '';

  if (!res.feasible) {
    textEl.innerHTML = `Set a positive investment horizon to solve for a <strong>${escapeHtml(
      formatMoney(res.targetWealth, cur)
    )}</strong> goal.`;
    applyBtn.disabled = true;
    return;
  }

  if (res.alreadyReached) {
    const earlyNote =
      res.yearsAheadOfTarget && res.yearsAheadOfTarget >= 0.5
        ? a.inputs.mode === 'age' && res.ageAtTargetOnCurrentPlan !== null
          ? ` — hitting it early at <strong>${formatAge(res.ageAtTargetOnCurrentPlan)}</strong> (${formatYearsShort(
              res.yearsAheadOfTarget
            )} ahead of target)!`
          : ` — hitting it <strong>${formatYearsShort(res.yearsAheadOfTarget)}</strong> early!`
        : '!';
    const minNeededNote =
      res.requiredContribution < a.inputs.contributionAmount
        ? ` You could reach ${escapeHtml(formatCompactMoney(res.targetWealth, cur))} with as little as <strong>${escapeHtml(
            formatMoney(res.requiredContribution, cur)
          )}${freq.shortLabel}</strong>.`
        : '';
    textEl.innerHTML = `You're already on track to exceed <strong>${escapeHtml(
      formatMoney(res.targetWealth, cur)
    )}</strong>${lensNote}${earlyNote}${minNeededNote}`;
    applyBtn.disabled = res.requiredContribution >= a.inputs.contributionAmount;
    applyBtn.textContent = `Set to ${sym}${formatCurrencyInput(res.requiredContribution, 0)}${freq.shortLabel}`;
  } else {
    const extraNeeded = Math.max(0, res.deltaContribution);
    textEl.innerHTML = `Requires <strong>${escapeHtml(formatMoney(res.requiredContribution, cur))}${
      freq.shortLabel
    }</strong> (${escapeHtml(formatMoney(extraNeeded, cur))}${
      freq.shortLabel
    } more than today) to reach <strong>${escapeHtml(formatMoney(res.targetWealth, cur))}</strong>${lensNote}.`;
    applyBtn.disabled = false;
    applyBtn.textContent = `Apply ${formatCompactMoney(res.requiredContribution, cur)}${freq.shortLabel}`;
  }
};

// ---------- Wealth Horizons Milestones & Schedule Table ----------

const syncScheduleSwitch = () => {
  document.querySelectorAll<HTMLButtonElement>('.schedule-switch-btn').forEach((btn) => {
    const active = btn.dataset.scheduleView === scheduleView;
    btn.classList.toggle('active', active);
    btn.setAttribute('aria-checked', String(active));
  });
};

const renderMilestones = (a: WealthAnalysis, milestones: MilestoneData[]) => {
  const wrap = $('milestones-showcase-wrap');
  const container = $('milestones-showcase');
  const countEl = $('milestones-count');

  if (!a.hasPlan || milestones.length === 0) {
    wrap.hidden = true;
    container.innerHTML = '';
    return;
  }

  wrap.hidden = false;
  const cols = Math.min(5, Math.max(2, milestones.length));
  container.style.setProperty('--milestone-cols', String(cols));
  container.dataset.cols = String(cols);
  countEl.textContent = `${milestones.length} Landmark${milestones.length === 1 ? '' : 's'}`;

  const explainToggle = $<HTMLInputElement>('toggle-milestone-explain');
  if (explainToggle && explainToggle.checked !== explainEnabled) {
    explainToggle.checked = explainEnabled;
  }

  container.innerHTML = milestones
    .map(
      (m) => `
      <button type="button" class="milestone-card milestone-card-${m.key}" data-milestone-key="${m.key}" data-milestone-year="${m.year}" data-milestone-period="${m.periodIndex}" title="${explainEnabled ? `Hover or click to explain ${escapeHtml(m.title)}` : `Jump to ${escapeHtml(m.title)} in schedule`}">
        <div class="milestone-card-top">
          <span class="milestone-tag milestone-pill-${m.key}">
            <span class="milestone-tag-glyph" aria-hidden="true">${m.icon}</span>
            <span class="milestone-tag-label">${escapeHtml(m.title)}</span>
          </span>
          <span class="milestone-card-target">Yr ${m.year}</span>
        </div>
        <div class="milestone-card-date">${escapeHtml(m.targetTag)}</div>
        <div class="milestone-card-metric">
          <span class="metric-main">${escapeHtml(m.mainMetric)}</span>
          <span class="metric-sub">${escapeHtml(m.subMetric)}</span>
        </div>
        <div class="milestone-card-desc">${escapeHtml(m.description)}</div>
        <div class="milestone-card-foot" data-locate-direct="true">
          <span>${explainEnabled ? 'Explain · Locate' : 'Locate row'}</span>
          <span aria-hidden="true">↓</span>
        </div>
      </button>
    `
    )
    .join('');

  renderMilestoneExplainPanel();
};

const renderMilestoneExplainPanel = () => {
  const panel = $('milestone-explain-panel');
  const cards = document.querySelectorAll<HTMLElement>('#milestones-showcase .milestone-card');
  const activeKey: MilestoneKey | null = explainEnabled ? (hoveredMilestoneKey ?? pinnedMilestoneKey) : null;
  const activeMs = activeKey ? lastMilestones.find((m) => m.key === activeKey) ?? null : null;

  cards.forEach((card) => {
    const key = card.dataset.milestoneKey as MilestoneKey | undefined;
    card.classList.toggle('is-explained', Boolean(activeMs && key === activeMs.key));
    card.classList.toggle('is-pinned-explain', Boolean(explainEnabled && pinnedMilestoneKey && key === pinnedMilestoneKey));
  });

  if (!explainEnabled || !activeMs) {
    panel.hidden = true;
    panel.innerHTML = '';
    return;
  }

  const isPinned = pinnedMilestoneKey === activeMs.key;
  panel.className = `milestone-explain-panel explain-${activeMs.key}`;
  panel.innerHTML = `
    <div class="explain-top">
      <div class="explain-top-left">
        <span class="milestone-tag milestone-pill-${activeMs.key}">
          <span class="milestone-tag-glyph" aria-hidden="true">${activeMs.icon}</span>
          <span>${escapeHtml(activeMs.title)}</span>
        </span>
        <span class="explain-when">${escapeHtml(activeMs.targetTag)} · Year ${activeMs.year}</span>
      </div>
      <div class="explain-top-right">
        <span class="explain-state-hint">${isPinned ? 'Pinned open' : 'Click box to pin'}</span>
        ${isPinned ? '<button type="button" class="explain-close-btn" id="btn-explain-close" aria-label="Close explanation" title="Close">×</button>' : ''}
      </div>
    </div>
    <div class="explain-headline">${escapeHtml(activeMs.explainHeadline)}</div>
    <div class="explain-numbers">${escapeHtml(activeMs.explainNumbers)}</div>
    <div class="explain-context">${escapeHtml(activeMs.explainContext)}</div>
    <div class="explain-actions">
      <button type="button" class="explain-locate-btn" data-explain-locate-year="${activeMs.year}" data-explain-locate-period="${activeMs.periodIndex}">
        Jump to Year ${activeMs.year} in schedule ↓
      </button>
    </div>
  `;
  panel.hidden = false;
};

const renderSchedule = (a: WealthAnalysis, milestones: MilestoneData[]) => {
  const table = $('schedule-table');
  const theadRow = $('schedule-thead-row');
  const tbody = $('schedule-body');
  const cur = a.inputs.currency;
  const real = a.inputs.showRealDollars;
  const freq = FREQUENCIES[a.inputs.frequency];

  table.dataset.view = scheduleView;
  $('schedule-title').textContent =
    scheduleView === 'yearly' ? 'Yearly compounding schedule' : `${freq.label} compounding schedule`;

  if (lastRenderedTheadView !== scheduleView) {
    lastRenderedTheadView = scheduleView;
    if (scheduleView === 'yearly') {
      theadRow.innerHTML = `
        <th class="col-year"><span class="th-full">${a.inputs.mode === 'age' ? 'Age · Year' : 'Year'}</span><span class="th-short">Yr</span></th>
        <th class="col-contrib"><span class="th-full">Contributed</span><span class="th-short">Dep</span></th>
        <th class="col-growth"><span class="th-full">Growth</span><span class="th-short">Gain</span></th>
        <th class="col-invested"><span class="th-full">Total In</span><span class="th-short">In</span></th>
        <th class="col-balance"><span class="th-full">${real ? "Today's $" : 'Balance'}</span><span class="th-short">Bal</span></th>
      `;
    } else {
      theadRow.innerHTML = `
        <th class="col-num">#</th>
        <th class="col-date">Date</th>
        <th class="col-contrib"><span class="th-full">Deposit</span><span class="th-short">Dep</span></th>
        <th class="col-growth"><span class="th-full">Growth</span><span class="th-short">Gain</span></th>
        <th class="col-invested"><span class="th-full">Total In</span><span class="th-short">In</span></th>
        <th class="col-balance"><span class="th-full">${real ? "Today's $" : 'Balance'}</span><span class="th-short">Bal</span></th>
      `;
    }
  } else if (scheduleView === 'yearly') {
    const firstTh = theadRow.querySelector('.col-year .th-full');
    if (firstTh) firstTh.textContent = a.inputs.mode === 'age' ? 'Age · Year' : 'Year';
    const balTh = theadRow.querySelector('.col-balance .th-full');
    if (balTh) balTh.textContent = real ? "Today's $" : 'Balance';
  } else {
    const balTh = theadRow.querySelector('.col-balance .th-full');
    if (balTh) balTh.textContent = real ? "Today's $" : 'Balance';
  }

  if (!a.hasPlan || a.plan.years.length === 0) {
    tbody.innerHTML = `<tr><td colspan="${scheduleView === 'yearly' ? 5 : 6}" style="text-align:center;padding:18px;color:var(--muted);">No schedule rows to display.</td></tr>`;
    return;
  }

  const msByYear = new Map<number, MilestoneData[]>();
  const msByPeriod = new Map<number, MilestoneData[]>();
  for (const m of milestones) {
    const yl = msByYear.get(m.year) ?? [];
    yl.push(m);
    msByYear.set(m.year, yl);
    const pl = msByPeriod.get(m.periodIndex) ?? [];
    pl.push(m);
    msByPeriod.set(m.periodIndex, pl);
  }

  const fmtCell = (val: number) => (Math.abs(val) >= 10_000_000 ? formatCompactMoney(val, cur) : formatMoney(val, cur));

  if (scheduleView === 'yearly') {
    tbody.innerHTML = a.plan.years
      .map((y) => {
        const msList = msByYear.get(y.year);
        const primary = msList?.[0];
        const rowCls = primary ? ` class="milestone-row row-milestone-${primary.key}"` : '';
        const badges = msList
          ? `<span class="milestone-badge-desktop">${msList
              .map(
                (m) =>
                  `<span class="milestone-badge milestone-badge-${m.key}">${m.icon} ${escapeHtml(m.shortLabel)}</span>`
              )
              .join('')}</span><span class="milestone-pip-mobile">${msList
              .map((m) => `<span class="milestone-pip milestone-pill-${m.key}">${m.icon}</span>`)
              .join('')}</span>`
          : '';
        const yrLabel =
          a.inputs.mode === 'age'
            ? `${Math.round(y.age)} · ${y.calendarYear}`
            : `Yr ${y.year} (${y.calendarYear})`;
        const balVal = real ? y.realEndBalance : y.endBalance;
        return `<tr data-row-year="${y.year}"${rowCls}>
          <td class="col-year">${escapeHtml(yrLabel)}${badges}</td>
          <td class="col-contrib">${fmtCell(y.contributed)}</td>
          <td class="col-growth">${y.growth >= 0 ? '+' : ''}${fmtCell(y.growth)}</td>
          <td class="col-invested">${fmtCell(y.cumulativeContributed)}</td>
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
              .join('')}</span>`
          : '';
        const balVal = real ? r.realBalance : r.balance;
        return `<tr data-row-period="${r.n}"${rowCls}>
          <td class="col-num">${r.n}</td>
          <td class="col-date">${escapeHtml(formatMonthYear(r.date, cur))}${badges}</td>
          <td class="col-contrib">${fmtCell(r.contribution)}</td>
          <td class="col-growth">${r.growth >= 0 ? '+' : ''}${fmtCell(r.growth)}</td>
          <td class="col-invested">${fmtCell(r.cumulativeContributed)}</td>
          <td class="col-balance">${fmtCell(balVal)}</td>
        </tr>`;
      })
      .join('');
  }
};

const locateMilestoneRow = (year: number, periodIndex: number) => {
  const details = $<HTMLDetailsElement>('schedule-details');
  if (!details.open) details.open = true;

  const selector =
    scheduleView === 'yearly' ? `tr[data-row-year="${year}"]` : `tr[data-row-period="${periodIndex}"]`;
  const row = document.querySelector<HTMLElement>(selector);
  if (!row) return;

  row.scrollIntoView({ behavior: prefersReducedMotion() ? 'auto' : 'smooth', block: 'center' });
  row.classList.remove('milestone-row-highlight');
  void row.offsetWidth;
  row.classList.add('milestone-row-highlight');
};

// ---------- Master Render ----------

const render = (forceInputs = false) => {
  const analysis = analyzeWealth(state);
  lastAnalysis = analysis;
  const milestones = buildMilestones(analysis);
  lastMilestones = milestones;

  syncFormControls(analysis, forceInputs);
  renderPinnedBar(analysis);
  renderResults(analysis);
  renderNotes(analysis);
  renderGoalSeeker(analysis);
  renderMilestones(analysis, milestones);
  renderSchedule(analysis, milestones);
  chartsManager?.render(analysis, pinnedAnalysis, milestones);
};

// ---------- Event Wiring ----------

const bindEvents = () => {
  const form = $('wealth-form');

  // Form text, number, currency, select & date inputs
  form.addEventListener('input', (e) => {
    const target = e.target as HTMLInputElement | HTMLSelectElement;
    if (!target) return;

    // Hairline sliders
    if (target.id === 'slider-start-age') {
      const age = parseFloat(target.value);
      const patch: Partial<WealthInputs> = { startAge: age };
      if (state.endAge <= age) patch.endAge = Math.min(100, age + 5);
      setSliderFill(target as HTMLInputElement);
      update(patch, true);
      return;
    }
    if (target.id === 'slider-end-age') {
      const endAge = parseFloat(target.value);
      const patch: Partial<WealthInputs> = { endAge };
      if (endAge <= state.startAge) patch.startAge = Math.max(0, endAge - 5);
      setSliderFill(target as HTMLInputElement);
      update(patch, true);
      return;
    }
    if (target.id === 'slider-contribution') {
      setSliderFill(target as HTMLInputElement);
      update({ contributionAmount: parseFloat(target.value) }, true);
      return;
    }
    if (target.id === 'slider-return') {
      setSliderFill(target as HTMLInputElement);
      update({ annualReturn: parseFloat(target.value) }, true);
      return;
    }
    if (target.id === 'slider-escalation') {
      setSliderFill(target as HTMLInputElement);
      update({ annualEscalation: parseFloat(target.value) }, true);
      return;
    }

    const key = target.dataset.key as keyof WealthInputs | undefined;
    if (!key) return;

    if (target.dataset.format === 'currency' && target instanceof HTMLInputElement) {
      const caret = target.selectionStart ?? target.value.length;
      const masked = formatLiveCurrencyInput(target.value, caret, 2);
      target.value = masked.value;
      try {
        target.setSelectionRange(masked.caret, masked.caret);
      } catch {
        /* ignore non-selectable */
      }
      const parsed = parseCurrencyInput(masked.value);
      update({ [key]: Number.isFinite(parsed) ? Math.max(0, parsed) : 0 });
      return;
    }

    if (TEXT_KEYS.has(key)) {
      update({ [key]: target.value } as Partial<WealthInputs>, key === 'frequency' || key === 'currency');
      return;
    }

    const num = parseFloat(target.value);
    update({ [key]: Number.isFinite(num) ? num : 0 } as Partial<WealthInputs>);
  });

  // Format currency cleanly on blur
  form.addEventListener(
    'blur',
    (e) => {
      const target = e.target as HTMLInputElement;
      if (target?.dataset.format === 'currency' && target.dataset.key) {
        const key = target.dataset.key as keyof WealthInputs;
        const val = Number(state[key]);
        target.value = val === 0 && target.placeholder === '0' ? '' : formatCurrencyInput(val);
      }
    },
    true
  );

  // Mode Segmented Switcher (Age vs Date)
  document.querySelectorAll<HTMLButtonElement>('.seg-btn[data-mode]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const nextMode = btn.dataset.mode as HorizonMode;
      if (nextMode === state.mode) return;
      if (nextMode === 'date') {
        const start = parseDate(state.startDate);
        const yrs = Math.max(1, Math.round(state.endAge - state.startAge));
        const syncedEnd = toIsoDate(addMonthsClamped(start, yrs * 12));
        update({ mode: 'date', endDate: syncedEnd }, true);
      } else {
        update({ mode: 'age' }, true);
      }
    });
  });

  // Lump Sum Timing Switcher
  document.querySelectorAll<HTMLButtonElement>('.seg-btn[data-lump-timing]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const timing = btn.dataset.lumpTiming as TimingMode;
      if (timing !== state.lumpSumTiming) update({ lumpSumTiming: timing });
    });
  });

  // Quick preset pills
  document.querySelectorAll<HTMLButtonElement>('[data-target-age]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const endAge = parseFloat(btn.dataset.targetAge || '65');
      const patch: Partial<WealthInputs> = { mode: 'age', endAge };
      if (state.startAge >= endAge) patch.startAge = Math.max(0, endAge - 10);
      triggerKineticPulse();
      update(patch, true);
    });
  });

  document.querySelectorAll<HTMLButtonElement>('[data-horizon-years]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const yrs = parseFloat(btn.dataset.horizonYears || '30');
      const start = parseDate(state.startDate);
      const endDate = toIsoDate(addMonthsClamped(start, Math.round(yrs * 12)));
      triggerKineticPulse();
      update({ mode: 'date', endDate }, true);
    });
  });

  document.querySelectorAll<HTMLButtonElement>('[data-starting]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const v = parseFloat(btn.dataset.starting || '0');
      triggerKineticPulse();
      update({ startingSum: v }, true);
    });
  });

  document.querySelectorAll<HTMLButtonElement>('[data-contrib-preset]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const v = parseFloat(btn.dataset.presetValue || '0');
      triggerKineticPulse();
      update({ contributionAmount: v }, true);
    });
  });

  document.querySelectorAll<HTMLButtonElement>('[data-return]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const r = parseFloat(btn.dataset.return || '10.2');
      triggerKineticPulse();
      update({ annualReturn: r }, true);
    });
  });

  document.querySelectorAll<HTMLButtonElement>('[data-fee]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const f = parseFloat(btn.dataset.fee || '0.03');
      triggerKineticPulse();
      update({ feeRate: f }, true);
    });
  });

  // Return Rate micro-steppers
  $('btn-return-minus').addEventListener('click', () => {
    triggerKineticPulse();
    update({ annualReturn: round2(clamp(state.annualReturn - 0.5, -20, 40)) }, true);
  });
  $('btn-return-plus').addEventListener('click', () => {
    triggerKineticPulse();
    update({ annualReturn: round2(clamp(state.annualReturn + 0.5, -20, 40)) }, true);
  });

  // Hero Today's Dollars toggle
  $<HTMLInputElement>('toggle-real-dollars').addEventListener('change', (e) => {
    const checked = (e.target as HTMLInputElement).checked;
    triggerKineticPulse();
    update({ showRealDollars: checked });
  });

  // --- Step-Up by Age Toggle, Presets & Custom Row Editor ---
  $<HTMLInputElement>('toggle-age-step').addEventListener('change', (e) => {
    const checked = (e.target as HTMLInputElement).checked;
    const patch: Partial<WealthInputs> = { ageStepEnabled: checked };
    if (
      checked &&
      (state.ageStepMilestones.length === 0 ||
        (state.frequency !== 'monthly' && milestonesMatch(state.ageStepMilestones, DEFAULT_AGE_MILESTONES)))
    ) {
      patch.ageStepMilestones = AGE_STEP_PRESETS_BY_FREQ[state.frequency][0]!.milestones.map((m) => ({ ...m }));
    }
    triggerKineticPulse();
    update(patch, true);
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
      const preset = AGE_STEP_PRESETS_BY_FREQ[state.frequency].find((p) => p.id === id);
      if (!preset) return;
      triggerKineticPulse();
      update(
        {
          ageStepEnabled: true,
          ageStepMilestones: preset.milestones.map((m) => ({ ...m }))
        },
        true
      );
    });
  });

  $('age-step-list').addEventListener('input', (e) => {
    const target = e.target as HTMLInputElement;
    if (!target || target.dataset.stepIdx === undefined) return;
    const idx = parseInt(target.dataset.stepIdx, 10);
    if (!Number.isInteger(idx) || idx < 0 || idx >= state.ageStepMilestones.length) return;
    const nextList = state.ageStepMilestones.map((m) => ({ ...m }));

    if (target.classList.contains('age-step-age')) {
      const val = parseFloat(target.value);
      if (Number.isFinite(val)) {
        nextList[idx]!.age = clamp(val, 0, 105);
        update({ ageStepMilestones: nextList }, false);
      }
    } else if (target.classList.contains('age-step-amount')) {
      const caret = target.selectionStart ?? target.value.length;
      const masked = formatLiveCurrencyInput(target.value, caret, 0);
      target.value = masked.value;
      try {
        target.setSelectionRange(masked.caret, masked.caret);
      } catch {
        /* ignore */
      }
      const parsed = parseCurrencyInput(masked.value);
      nextList[idx]!.amount = Number.isFinite(parsed) ? Math.max(0, parsed) : 0;
      update({ ageStepMilestones: nextList }, false);
    }
  });

  $('age-step-list').addEventListener(
    'blur',
    (e) => {
      const target = e.target as HTMLInputElement;
      if (!target || target.dataset.stepIdx === undefined) return;
      if (target.classList.contains('age-step-age')) {
        const sorted = state.ageStepMilestones.slice().sort((a, b) => a.age - b.age);
        const orderChanged = sorted.some((m, i) => m.age !== state.ageStepMilestones[i]?.age);
        if (orderChanged) {
          update({ ageStepMilestones: sorted }, true);
        }
      }
    },
    true
  );

  $('age-step-list').addEventListener('click', (e) => {
    const btn = (e.target as HTMLElement).closest<HTMLButtonElement>('[data-remove-step]');
    if (!btn) return;
    const idx = parseInt(btn.dataset.removeStep || '-1', 10);
    if (idx < 0 || idx >= state.ageStepMilestones.length) return;
    const nextList = state.ageStepMilestones.filter((_, i) => i !== idx);
    triggerKineticPulse();
    update({ ageStepMilestones: nextList }, true);
  });

  $('btn-add-age-step').addEventListener('click', () => {
    if (state.ageStepMilestones.length >= 12) {
      showToast('Maximum of 12 age milestones reached');
      return;
    }
    const sorted = state.ageStepMilestones.slice().sort((a, b) => a.age - b.age);
    const last = sorted[sorted.length - 1];
    const nextAge = last
      ? clamp(last.age + 5, Math.round(state.startAge + 1), Math.max(65, Math.round(state.endAge - 1)))
      : clamp(Math.round(state.startAge + 5), 1, 95);
    const baseAmt = last ? last.amount : Math.max(state.contributionAmount, FREQUENCIES[state.frequency].presets[0]!);
    const stepUnit = FREQUENCIES[state.frequency].sliderStep * 2;
    const nextAmt = Math.max(stepUnit, Math.round((baseAmt * 1.4) / stepUnit) * stepUnit);
    const nextList = [...state.ageStepMilestones, { age: nextAge, amount: nextAmt }];
    triggerKineticPulse();
    update({ ageStepEnabled: true, ageStepMilestones: nextList }, true);
    const addedAgeInput = document.querySelector<HTMLInputElement>(
      `#age-step-list .age-step-age[data-step-idx="${nextList.length - 1}"]`
    );
    addedAgeInput?.focus();
    addedAgeInput?.select();
  });

  // --- Step-Up by Time Frame Toggle, Presets & Custom Inputs ---
  $<HTMLInputElement>('toggle-interval-step').addEventListener('change', (e) => {
    const checked = (e.target as HTMLInputElement).checked;
    const patch: Partial<WealthInputs> = { intervalStepEnabled: checked };
    if (checked && state.intervalStepAmount <= 0) {
      const defPreset = INTERVAL_STEP_PRESETS_BY_FREQ[state.frequency][1]!;
      patch.intervalStepYears = defPreset.everyYears;
      patch.intervalStepAmount = defPreset.amount;
    }
    triggerKineticPulse();
    update(patch, true);
  });

  document.querySelectorAll<HTMLButtonElement>('[data-interval-preset]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const id = btn.dataset.intervalPreset || '';
      const preset = INTERVAL_STEP_PRESETS_BY_FREQ[state.frequency].find((p) => p.id === id);
      if (!preset) return;
      triggerKineticPulse();
      update(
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
      triggerKineticPulse();
      update({ intervalStepEnabled: true, intervalStepYears: yrs }, true);
    });
  });

  document.querySelectorAll<HTMLButtonElement>('[data-interval-amt-idx]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const amt = parseFloat(btn.dataset.intervalAmtVal || '50');
      triggerKineticPulse();
      update({ intervalStepEnabled: true, intervalStepAmount: amt }, true);
    });
  });

  // Goal-Seeker interactions
  const toggleGoalSeeker = (forceOpen?: boolean) => {
    goalSeekerOpen = forceOpen !== undefined ? forceOpen : !goalSeekerOpen;
    if (lastAnalysis) renderGoalSeeker(lastAnalysis);
    if (goalSeekerOpen) {
      $('goal-seeker-card').scrollIntoView({ behavior: prefersReducedMotion() ? 'auto' : 'smooth', block: 'nearest' });
    }
  };

  $('stat-goal-card').addEventListener('click', () => toggleGoalSeeker());
  $('stat-goal-card').addEventListener('keydown', (e) => {
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      toggleGoalSeeker();
    }
  });
  $('btn-open-goal-form').addEventListener('click', () => toggleGoalSeeker(true));
  $('btn-goal-close').addEventListener('click', () => toggleGoalSeeker(false));

  document.querySelectorAll<HTMLButtonElement>('[data-goal-target]').forEach((btn) => {
    btn.addEventListener('click', () => {
      goalTargetAmount = parseFloat(btn.dataset.goalTarget || '1000000');
      if (lastAnalysis) renderGoalSeeker(lastAnalysis);
    });
  });

  $<HTMLInputElement>('in-goal-target').addEventListener('input', (e) => {
    const input = e.target as HTMLInputElement;
    const caret = input.selectionStart ?? input.value.length;
    const masked = formatLiveCurrencyInput(input.value, caret, 0);
    input.value = masked.value;
    try {
      input.setSelectionRange(masked.caret, masked.caret);
    } catch {
      /* ignore */
    }
    const parsed = parseCurrencyInput(masked.value);
    if (Number.isFinite(parsed) && parsed > 0) {
      goalTargetAmount = parsed;
      if (lastAnalysis) renderGoalSeeker(lastAnalysis);
    }
  });

  $('btn-goal-apply').addEventListener('click', () => {
    if (!lastGoalResult || !lastGoalResult.feasible) return;
    const prevContrib = state.contributionAmount;
    const nextContrib = lastGoalResult.requiredContribution;
    const freq = FREQUENCIES[state.frequency];
    triggerKineticPulse();
    update({ contributionAmount: nextContrib }, true);
    showToast(`Contribution set to ${formatMoney(nextContrib, state.currency)}${freq.shortLabel}`, {
      actionLabel: 'Undo',
      onAction: () => update({ contributionAmount: prevContrib }, true)
    });
  });

  // Contextual note action buttons
  $('notes').addEventListener('click', (e) => {
    const btn = (e.target as HTMLElement).closest<HTMLButtonElement>('[data-note-action]');
    if (!btn) return;
    const idx = parseInt(btn.dataset.noteAction || '-1', 10);
    const action = lastNoteActions[idx];
    if (!action) return;
    const prev = { ...state };
    triggerKineticPulse();
    update(action.patch, true);
    showToast(action.toast, {
      actionLabel: 'Undo',
      onAction: () => update(prev, true)
    });
  });

  // Wealth Horizons: Explain On/Off toggle + hover/focus/click explanations + direct row jump
  $<HTMLInputElement>('toggle-milestone-explain').addEventListener('change', (e) => {
    explainEnabled = (e.target as HTMLInputElement).checked;
    try {
      localStorage.setItem(EXPLAIN_KEY, explainEnabled ? '1' : '0');
    } catch {
      /* ignore */
    }
    if (!explainEnabled) {
      hoveredMilestoneKey = null;
      pinnedMilestoneKey = null;
    }
    if (lastAnalysis) renderMilestones(lastAnalysis, lastMilestones);
  });

  const showcaseEl = $('milestones-showcase');
  const showcaseWrap = $('milestones-showcase-wrap');

  showcaseEl.addEventListener('mouseover', (e) => {
    if (!explainEnabled) return;
    const card = (e.target as HTMLElement).closest<HTMLElement>('.milestone-card');
    const key = (card?.dataset.milestoneKey as MilestoneKey | undefined) ?? null;
    if (key && key !== hoveredMilestoneKey) {
      hoveredMilestoneKey = key;
      renderMilestoneExplainPanel();
    }
  });

  showcaseEl.addEventListener('focusin', (e) => {
    if (!explainEnabled) return;
    const card = (e.target as HTMLElement).closest<HTMLElement>('.milestone-card');
    const key = (card?.dataset.milestoneKey as MilestoneKey | undefined) ?? null;
    if (key && key !== hoveredMilestoneKey) {
      hoveredMilestoneKey = key;
      renderMilestoneExplainPanel();
    }
  });

  showcaseWrap.addEventListener('mouseleave', () => {
    if (hoveredMilestoneKey !== null) {
      hoveredMilestoneKey = null;
      renderMilestoneExplainPanel();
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

    if (!explainEnabled || clickedFoot) {
      locateMilestoneRow(yr, period);
      return;
    }

    if (key) {
      pinnedMilestoneKey = pinnedMilestoneKey === key ? null : key;
      hoveredMilestoneKey = pinnedMilestoneKey;
      renderMilestoneExplainPanel();
    }
  });

  $('milestone-explain-panel').addEventListener('click', (e) => {
    const target = e.target as HTMLElement;
    if (target.closest('#btn-explain-close')) {
      pinnedMilestoneKey = null;
      hoveredMilestoneKey = null;
      renderMilestoneExplainPanel();
      return;
    }
    const locateBtn = target.closest<HTMLElement>('[data-explain-locate-year]');
    if (locateBtn) {
      const yr = parseInt(locateBtn.dataset.explainLocateYear || '0', 10);
      const period = parseInt(locateBtn.dataset.explainLocatePeriod || '0', 10);
      locateMilestoneRow(yr, period);
    }
  });

  // Schedule View Switch (Yearly / Period)
  document.querySelectorAll<HTMLButtonElement>('.schedule-switch-btn').forEach((btn) => {
    btn.addEventListener('click', (e) => {
      e.preventDefault();
      e.stopPropagation();
      const next = btn.dataset.scheduleView as 'yearly' | 'period';
      if (next === scheduleView) return;
      scheduleView = next;
      syncScheduleSwitch();
      if (lastAnalysis) renderSchedule(lastAnalysis, lastMilestones);
    });
  });

  // Header Actions: Pin to compare
  $('btn-pin').addEventListener('click', () => {
    if (pinnedState) {
      pinnedState = null;
      pinnedAnalysis = null;
      savePinnedState();
      render();
      showToast('Pinned Plan A cleared');
    } else {
      pinnedState = { ...state };
      pinnedAnalysis = analyzeWealth(pinnedState);
      savePinnedState();
      render();
      showToast('Pinned current plan as Plan A — tweak inputs to compare');
    }
  });

  $('btn-pin-swap').addEventListener('click', () => {
    if (!pinnedState) return;
    const prevCurrent = { ...state };
    const nextCurrent = { ...pinnedState };
    pinnedState = prevCurrent;
    pinnedAnalysis = analyzeWealth(pinnedState);
    savePinnedState();
    triggerKineticPulse();
    update(nextCurrent, true);
    showToast('Swapped Plan A and current Plan B');
  });

  $('btn-pin-restore').addEventListener('click', () => {
    if (!pinnedState) return;
    const restored = { ...pinnedState };
    triggerKineticPulse();
    update(restored, true);
    showToast('Restored Plan A inputs');
  });

  $('btn-pin-clear').addEventListener('click', () => {
    pinnedState = null;
    pinnedAnalysis = null;
    savePinnedState();
    render();
    showToast('Comparison cleared');
  });

  // Header Action: Share Link
  $('btn-share').addEventListener('click', async () => {
    const query = serializeUrlInputs(state);
    const url = `${window.location.origin}${window.location.pathname}${query}`;
    try {
      await navigator.clipboard.writeText(url);
      showToast('Shareable wealth plan link copied');
    } catch {
      window.history.replaceState(null, '', `${window.location.pathname}${query}`);
      showToast('URL updated — copy from your address bar to share');
    }
  });

  // Header Action: Atelier Suite Home switcher, 5-Scale Luminance Theme & Wide Studio Layout
  bindSuiteSwitcher();
  bindThemePopover();
  $('btn-layout-wide')?.addEventListener('click', () => {
    const nextWide = !isWideLayout();
    applyWideLayout(nextWide, true);
    showToast(nextWide ? 'Wide studio layout enabled' : 'Standard layout restored');
  });

  // Print Statement (ensures pristine light-mode canvases)
  const triggerPrint = () => {
    setPrintLightMode(true);
    chartsManager?.preparePrintCharts();
    window.print();
  };
  window.addEventListener('beforeprint', () => {
    setPrintLightMode(true);
    chartsManager?.preparePrintCharts();
  });
  window.addEventListener('afterprint', () => {
    setPrintLightMode(false);
    chartsManager?.drawAll();
  });
  $('btn-print').addEventListener('click', triggerPrint);
  $('btn-print-table').addEventListener('click', triggerPrint);

  // Reset with Undo
  $('btn-reset').addEventListener('click', () => {
    const prev = { ...state, ageStepMilestones: state.ageStepMilestones.map((m) => ({ ...m })) };
    triggerKineticPulse();
    update(
      {
        ...DEFAULT_INPUTS,
        ageStepMilestones: DEFAULT_AGE_MILESTONES.map((m) => ({ ...m })),
        startDate: defaultStartDate(),
        endDate: defaultEndDate(47)
      },
      true
    );
    showToast('Reset to Age 18 → 65 S&P 500 baseline', {
      actionLabel: 'Undo',
      onAction: () => update(prev, true)
    });
  });

  // Download CSV
  $('btn-csv').addEventListener('click', () => {
    if (!lastAnalysis || !lastAnalysis.hasPlan) return;
    const csv = buildScheduleCsv(lastAnalysis, scheduleView);
    const filename = buildCsvFilename(lastAnalysis, scheduleView);
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = filename;
    document.body.appendChild(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    showToast(`Exported ${filename}`);
  });

  // Copy Executive Summary
  $('btn-copy-summary').addEventListener('click', async () => {
    if (!lastAnalysis || !lastAnalysis.hasPlan) return;
    const text = buildExecutiveSummary(lastAnalysis, pinnedAnalysis);
    try {
      await navigator.clipboard.writeText(text);
      showToast('Executive wealth summary copied to clipboard');
    } catch {
      showToast('Unable to access clipboard in this context');
    }
  });
};

// ---------- Boot ----------

const boot = () => {
  initTheme();
  initLayout();
  if (!hydratedFromUrl) saveNow();
  chartsManager = new WealthChartsManager({
    onApply: (action) => {
      const prev = { ...state };
      triggerKineticPulse();
      update(action.patch, true);
      showToast(action.message, {
        actionLabel: 'Undo',
        onAction: () => update(prev, true)
      });
    },
    onMilestoneClick: (m) => locateMilestoneRow(m.year, m.periodIndex)
  });
  bindEvents();
  render(true);
};

window.addEventListener('pagehide', flushPendingSave);
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'hidden') flushPendingSave();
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
