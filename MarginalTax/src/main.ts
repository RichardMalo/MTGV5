/**
 * True Marginal Tax — Atelier UI Controller.
 * One reactive form in, one precision TaxAnalysis out.
 * All Canadian tax math lives in ./core/tax-engine.ts & ./core/tax-data.ts.
 */

import {
  TAX_DEFAULT_INPUTS,
  TAX_FEDERAL_CONFIG,
  TAX_PROVINCE_CONFIG,
  taxDetectDefaultProvince
} from './core/tax-data.js';
import {
  TAX_MAX_INCOME,
  analyzeTax,
  calculateProvinceTax,
  computeIncrementalIncomeTypeTax,
  taxParsePinnedJson,
  taxParseUrlInputs,
  taxSanitizeInputs,
  taxSerializeUrlInputs
} from './core/tax-engine.js';
import {
  taxBuildComparisonCsv,
  taxBuildCsvFilename,
  taxBuildExecutiveSummary,
  taxFormatCompactMoney,
  taxFormatCurrencyInput,
  taxFormatLiveCurrencyInput,
  taxFormatMoney,
  taxFormatPayAmount,
  taxFormatPercent,
  taxFormatPlanOptionsTag,
  taxFormatSignedMoney,
  taxFormatSignedPercent,
  taxParseCurrencyInput
} from './core/format.js';
import {
  PayDisplayMode,
  ProvinceCode,
  ProvinceTaxResult,
  TaxAnalysis,
  TaxInputs,
  TaxNoteAction,
  TaxYear
} from './core/types.js';
import { MiniOverviewChart, TaxChartsManager, setPrintLightMode } from './charts/tax-charts.js';
import { TaxThemeLevel, taxPrefersReducedMotion } from './charts/chart-utils.js';

const TAX_STORAGE_KEY = 'truemarginaltax:v1.0';
const TAX_PINNED_STORAGE_KEY = 'truemarginaltax:pinned:v1.0';
const TAX_THEME_KEY = 'atelier:theme';
const TAX_LEGACY_THEME_KEY = 'truemarginaltax:theme';
const TAX_LAYOUT_KEY = 'atelier:layout';
const TAX_LEGACY_LAYOUT_KEY = 'truemarginaltax:layout';

const el = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;

const escapeHtml = (s: string): string =>
  s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');

// ---------- State & URL Hydration ----------

let hydratedFromUrl = false;
let hasUserEditedAfterUrl = false;

const loadFromUrl = (): Partial<TaxInputs> | null => {
  if (typeof window === 'undefined' || !window.location.search) return null;
  return taxParseUrlInputs(window.location.search);
};

const clearUrlQueryIfPresent = () => {
  if (typeof window !== 'undefined' && window.location.search) {
    try {
      window.history.replaceState(null, '', window.location.pathname);
    } catch {
      /* ignore SecurityError on opaque origins */
    }
  }
};

const loadState = (): TaxInputs => {
  const urlState = loadFromUrl();
  if (urlState) {
    hydratedFromUrl = true;
    return taxSanitizeInputs({ ...TAX_DEFAULT_INPUTS, ...urlState });
  }
  try {
    const raw = localStorage.getItem(TAX_STORAGE_KEY);
    if (raw) return taxSanitizeInputs(JSON.parse(raw));
  } catch {
    /* ignore corrupt storage */
  }
  return taxSanitizeInputs({ ...TAX_DEFAULT_INPUTS, province: taxDetectDefaultProvince() });
};

const loadPinnedState = (): TaxInputs | null => {
  try {
    return taxParsePinnedJson(localStorage.getItem(TAX_PINNED_STORAGE_KEY));
  } catch {
    /* ignore */
  }
  return null;
};

let state: TaxInputs = loadState();
let pinnedState: TaxInputs | null = loadPinnedState();
let pinnedAnalysis: TaxAnalysis | null = pinnedState ? analyzeTax(pinnedState) : null;
let lastAnalysis: TaxAnalysis | null = null;
let lastNoteActions: Array<TaxNoteAction | undefined> = [];
let activeTableView: 'provinces' | 'brackets' = 'provinces';
let miniOverviewChart: MiniOverviewChart | null = null;
let chartsManager: TaxChartsManager | null = null;
let saveTimer: ReturnType<typeof setTimeout> | undefined;
let hasPendingSave = false;
let srAnnounceTimer: ReturnType<typeof setTimeout> | undefined;
let toastTimer: ReturnType<typeof setTimeout> | undefined;
let incomeSliderDragging = false;

const saveNow = () => {
  clearTimeout(saveTimer);
  saveTimer = undefined;
  hasPendingSave = false;
  if (hydratedFromUrl && !hasUserEditedAfterUrl) return;
  try {
    localStorage.setItem(TAX_STORAGE_KEY, JSON.stringify(state));
  } catch {
    /* private mode */
  }
};

const save = () => {
  if (hydratedFromUrl && !hasUserEditedAfterUrl) return;
  hasPendingSave = true;
  clearTimeout(saveTimer);
  saveTimer = setTimeout(saveNow, 220);
};

const flushPendingSave = () => {
  if (hasPendingSave) saveNow();
};

const savePinnedState = () => {
  try {
    if (pinnedState) localStorage.setItem(TAX_PINNED_STORAGE_KEY, JSON.stringify(pinnedState));
    else localStorage.removeItem(TAX_PINNED_STORAGE_KEY);
  } catch {
    /* ignore */
  }
};

const triggerKineticPulse = () => {
  if (taxPrefersReducedMotion()) return;
  const target = el('out-after-tax');
  if (!target) return;
  target.classList.remove('kinetic-pulse');
  void target.offsetWidth;
  target.classList.add('kinetic-pulse');
};

const update = (patch: Partial<TaxInputs>, forceInputs = false) => {
  hasUserEditedAfterUrl = true;
  state = taxSanitizeInputs({ ...state, ...patch });
  clearUrlQueryIfPresent();
  save();
  render(forceInputs);
};

// ---------- Toast Notification ----------

let toastPauseBound = false;
let toastAutoDismissMs = 2800;

const scheduleToastHide = () => {
  const toast = el('toast');
  if (!toast) return;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => {
    toast.classList.remove('is-visible');
    toast.hidden = true;
  }, toastAutoDismissMs);
};

const showToast = (message: string, undoAction?: () => void) => {
  const toast = el('toast');
  if (!toast) return;
  clearTimeout(toastTimer);
  toast.innerHTML = '';

  if (!toastPauseBound) {
    toastPauseBound = true;
    const pause = () => clearTimeout(toastTimer);
    const resume = () => {
      if (!toast.hidden) scheduleToastHide();
    };
    toast.addEventListener('mouseenter', pause);
    toast.addEventListener('mouseleave', resume);
    toast.addEventListener('focusin', pause);
    toast.addEventListener('focusout', resume);
  }

  const span = document.createElement('span');
  span.textContent = message;
  toast.appendChild(span);

  if (undoAction) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'toast-action';
    btn.textContent = 'Undo';
    btn.addEventListener('click', () => {
      clearTimeout(toastTimer);
      undoAction();
      toast.classList.remove('is-visible');
      toast.hidden = true;
    });
    toast.appendChild(btn);
  }

  toastAutoDismissMs = undoAction ? 5200 : 2800;
  toast.hidden = false;
  toast.classList.add('is-visible');
  scheduleToastHide();
};

// ---------- 5-Scale Atelier Luminance Theme Manager ----------

const THEME_LEVELS: readonly TaxThemeLevel[] = [1, 2, 3, 4, 5] as const;
const THEME_META: Record<TaxThemeLevel, { name: string; polarity: 'light' | 'dark'; themeColor: string }> = {
  1: { name: 'Alabaster', polarity: 'light', themeColor: '#f8f9fa' },
  2: { name: 'Pietra', polarity: 'light', themeColor: '#ccced2' },
  3: { name: 'Argilla', polarity: 'light', themeColor: '#9ca0a8' },
  4: { name: 'Graphite', polarity: 'dark', themeColor: '#303542' },
  5: { name: 'Obsidian', polarity: 'dark', themeColor: '#090b10' }
};

let themePopoverHydrated = false;

const addMqlListener = (mql: MediaQueryList | null, handler: (e: MediaQueryListEvent) => void) => {
  if (!mql) return;
  if (typeof mql.addEventListener === 'function') mql.addEventListener('change', handler);
  else if (typeof (mql as MediaQueryList & { addListener?: (fn: (e: MediaQueryListEvent) => void) => void }).addListener === 'function') {
    (mql as MediaQueryList & { addListener: (fn: (e: MediaQueryListEvent) => void) => void }).addListener(handler);
  }
};

const parseStoredTheme = (raw: string | null): TaxThemeLevel | null => {
  if (raw === '1' || raw === '2' || raw === '3' || raw === '4' || raw === '5') return Number(raw) as TaxThemeLevel;
  if (raw === 'light') return 2;
  if (raw === 'dark') return 5;
  return null;
};

const getSystemDefaultTheme = (): TaxThemeLevel =>
  window.matchMedia?.('(prefers-color-scheme: dark)')?.matches ? 5 : 2;

const getStoredTheme = (): TaxThemeLevel | null => {
  try {
    return parseStoredTheme(localStorage.getItem(TAX_THEME_KEY) || localStorage.getItem(TAX_LEGACY_THEME_KEY));
  } catch {
    return null;
  }
};

const getActiveThemeLevel = (): TaxThemeLevel => {
  const attr = document.documentElement.getAttribute('data-theme-level');
  return parseStoredTheme(attr) ?? getStoredTheme() ?? getSystemDefaultTheme();
};

const syncThemeMetaTag = (level: TaxThemeLevel) => {
  const color = THEME_META[level].themeColor;
  document.querySelectorAll('meta[name="theme-color"]').forEach((m) => m.setAttribute('content', color));
};

const syncThemePickerUI = () => {
  const active = getActiveThemeLevel();
  const labelEl = el('theme-popover-label');
  if (labelEl) labelEl.textContent = `${active} · ${THEME_META[active].name}`;
  document.querySelectorAll<HTMLButtonElement>('#theme-scale [data-theme-opt]').forEach((btn) => {
    const isSel = Number(btn.dataset.themeOpt) === active;
    btn.classList.toggle('active', isSel);
    btn.setAttribute('aria-checked', String(isSel));
    btn.tabIndex = isSel ? 0 : -1;
  });
};

const applyThemeLevel = (level: TaxThemeLevel, persist = false) => {
  const meta = THEME_META[level];
  document.documentElement.setAttribute('data-theme-level', String(level));
  document.documentElement.setAttribute('data-theme', meta.polarity);
  syncThemeMetaTag(level);
  if (persist) {
    try {
      localStorage.setItem(TAX_THEME_KEY, String(level));
    } catch {
      /* ignore */
    }
  }
  syncThemePickerUI();
  miniOverviewChart?.redraw();
  chartsManager?.drawAll();
};

const ensureThemePopoverDOM = () => {
  if (themePopoverHydrated) return;
  const popover = el('theme-popover');
  if (!popover) return;
  const active = getActiveThemeLevel();
  const dotsHtml = THEME_LEVELS.map((lvl) => {
    const name = THEME_META[lvl].name;
    return `<button type="button" class="theme-dot" data-theme-opt="${lvl}" data-tone-name="${name}" role="radio" aria-checked="false" aria-label="Scale ${lvl}: ${name}" title="${lvl} · ${name}">
      <span class="theme-swatch swatch-tone-${lvl}" aria-hidden="true"></span>
      <span class="theme-num">${lvl}</span>
    </button>`;
  }).join('');

  popover.innerHTML = `<div class="theme-popover-head">
      <span class="theme-popover-eye">Luminance</span>
      <span class="theme-popover-active" id="theme-popover-label">${active} · ${THEME_META[active].name}</span>
    </div>
    <div class="theme-scale" id="theme-scale" role="radiogroup" aria-label="Light to dark scale (1 to 5)">
      <span class="theme-scale-rail" aria-hidden="true"></span>
      ${dotsHtml}
    </div>`;

  popover.querySelectorAll<HTMLButtonElement>('[data-theme-opt]').forEach((btn) => {
    const lvl = Number(btn.dataset.themeOpt) as TaxThemeLevel;
    btn.addEventListener('click', () => {
      applyThemeLevel(lvl, true);
    });
    btn.addEventListener('mouseenter', () => {
      const label = el('theme-popover-label');
      if (label) label.textContent = `${lvl} · ${THEME_META[lvl].name}`;
    });
    btn.addEventListener('focus', () => {
      const label = el('theme-popover-label');
      if (label) label.textContent = `${lvl} · ${THEME_META[lvl].name}`;
    });
    btn.addEventListener('mouseleave', () => syncThemePickerUI());
    btn.addEventListener('keydown', (e) => {
      let target: TaxThemeLevel | null = null;
      if (e.key === 'ArrowRight' || e.key === 'ArrowUp') {
        target = (lvl === 5 ? 1 : lvl + 1) as TaxThemeLevel;
      } else if (e.key === 'ArrowLeft' || e.key === 'ArrowDown') {
        target = (lvl === 1 ? 5 : lvl - 1) as TaxThemeLevel;
      } else if (e.key === 'Home') {
        target = 1;
      } else if (e.key === 'End') {
        target = 5;
      } else if (e.key >= '1' && e.key <= '5') {
        target = Number(e.key) as TaxThemeLevel;
      }
      if (target !== null) {
        e.preventDefault();
        applyThemeLevel(target, true);
        popover.querySelector<HTMLButtonElement>(`[data-theme-opt="${target}"]`)?.focus();
      }
    });
  });

  themePopoverHydrated = true;
  syncThemePickerUI();
};

const setThemePopoverOpen = (open: boolean, returnFocus = false) => {
  const popover = el('theme-popover');
  const trigger = el('btn-theme');
  if (!popover || !trigger) return;
  if (open) {
    ensureThemePopoverDOM();
    setSuitePopoverOpen(false);
    popover.style.top =
      window.innerWidth <= 640 ? `${Math.round(trigger.getBoundingClientRect().bottom + 8)}px` : '';
  } else {
    popover.style.top = '';
  }
  popover.hidden = !open;
  popover.setAttribute('aria-hidden', String(!open));
  trigger.setAttribute('aria-expanded', String(open));
  if (!open && returnFocus) trigger.focus();
};

// ---------- Suite Switcher Popover ----------

const setSuitePopoverOpen = (open: boolean, returnFocus = false) => {
  const switcher = el('brand-switcher');
  const trigger = el('btn-suite-menu');
  const popover = el('suite-popover');
  if (!switcher || !trigger || !popover) return;
  popover.hidden = !open;
  switcher.classList.toggle('is-open', open);
  trigger.setAttribute('aria-expanded', String(open));
  if (open) {
    setThemePopoverOpen(false);
    flushPendingSave();
  } else if (returnFocus) {
    trigger.focus();
  }
};

// ---------- Wide Studio Layout Toggle ----------

const isWideLayout = (): boolean => document.documentElement.getAttribute('data-layout') === 'wide';

const syncWideLayoutButton = () => {
  const btn = el<HTMLButtonElement>('btn-layout-wide');
  if (!btn) return;
  const wide = isWideLayout();
  btn.setAttribute('aria-pressed', String(wide));
  const label = wide ? 'Switch to standard layout' : 'Switch to wide studio layout';
  btn.title = label;
  btn.setAttribute('aria-label', label);
};

const applyWideLayout = (wide: boolean, persist = false) => {
  if (wide) document.documentElement.setAttribute('data-layout', 'wide');
  else document.documentElement.removeAttribute('data-layout');
  if (persist) {
    try {
      localStorage.setItem(TAX_LAYOUT_KEY, wide ? 'wide' : 'standard');
      localStorage.setItem(TAX_LEGACY_LAYOUT_KEY, wide ? 'wide' : 'standard');
    } catch {
      /* ignore */
    }
  }
  syncWideLayoutButton();
  setTimeout(() => {
    miniOverviewChart?.redraw();
    chartsManager?.drawAll();
  }, 240);
};

// ---------- DOM Sync & Rendering ----------

const syncInputsToDOM = (force = false) => {
  const provEl = el<HTMLSelectElement>('in-province');
  if (provEl && provEl.value !== state.province) provEl.value = state.province;

  // Year toggle buttons (2026 | 2027)
  document.querySelectorAll<HTMLButtonElement>('#year-toggle [data-year]').forEach((btn) => {
    const active = Number(btn.dataset.year) === state.year;
    btn.classList.toggle('active', active);
    btn.setAttribute('aria-checked', String(active));
    btn.tabIndex = active ? 0 : -1;
  });

  // Income input + hairline slider
  const incomeInput = el<HTMLInputElement>('in-income');
  if (incomeInput && (force || document.activeElement !== incomeInput)) {
    incomeInput.value = state.income > 0 ? taxFormatCurrencyInput(state.income) : '';
  }

  const incomeSlider = el<HTMLInputElement>('slider-income');
  if (incomeSlider) {
    if (!incomeSliderDragging) {
      const targetMax = state.income > 500_000 ? Math.min(TAX_MAX_INCOME, Math.ceil(state.income / 100_000) * 100_000) : 500_000;
      incomeSlider.max = String(targetMax);
    }
    incomeSlider.value = String(Math.min(Number(incomeSlider.max), Math.round(state.income)));
  }

  document.querySelectorAll<HTMLButtonElement>('#income-quick-pills [data-income]').forEach((btn) => {
    const active = Math.abs(Number(btn.dataset.income) - state.income) < 1;
    btn.classList.toggle('active', active);
    btn.setAttribute('aria-pressed', String(active));
  });

  // RRSP input + slider + limit badge
  const fedCfg = TAX_FEDERAL_CONFIG[state.year];
  const rrspLimit = fedCfg.rrspDollarLimit;
  const max18 = Math.min(Math.round(state.income * 0.18), rrspLimit);
  el('rrsp-limit-badge').textContent = `${state.year} max ${taxFormatMoney(rrspLimit)}`;

  const rrspInput = el<HTMLInputElement>('in-rrsp');
  if (rrspInput && (force || document.activeElement !== rrspInput)) {
    rrspInput.value = state.rrspContribution > 0 ? taxFormatCurrencyInput(state.rrspContribution) : '';
  }

  const rrspSlider = el<HTMLInputElement>('slider-rrsp');
  if (rrspSlider) {
    const maxSliderRrsp = Math.max(0, Math.min(state.income, rrspLimit));
    rrspSlider.disabled = state.income <= 0;
    rrspSlider.max = String(maxSliderRrsp);
    rrspSlider.value = String(Math.min(maxSliderRrsp, Math.round(state.rrspContribution)));
  }

  document.querySelectorAll<HTMLButtonElement>('[data-rrsp]').forEach((btn) => {
    const raw = btn.dataset.rrsp;
    const val = raw === 'max18' ? max18 : Number(raw);
    const active = raw === 'max18' ? state.rrspContribution > 0 && Math.abs(state.rrspContribution - max18) < 2 : Math.abs(state.rrspContribution - val) < 1;
    btn.classList.toggle('active', active);
    btn.setAttribute('aria-pressed', String(active));
  });

  // Optional toggles
  const ohpRow = el('row-toggle-ohp');
  const ohpInput = el<HTMLInputElement>('toggle-ohp');
  if (ohpRow) ohpRow.hidden = state.province !== 'ON';
  if (ohpInput) ohpInput.checked = state.includeOhp;

  const empInput = el<HTMLInputElement>('toggle-emp-amount');
  if (empInput) empInput.checked = state.includeEmploymentAmount;
  const provCfg = TAX_PROVINCE_CONFIG[state.year][state.province];
  const empCreditVal = Math.round(fedCfg.canadaEmploymentMax * fedCfg.bpa.creditRate * (1 - provCfg.federalAbatementRate));
  const fedCreditRateLabel = taxFormatPercent(fedCfg.bpa.creditRate, 0);
  if (provCfg.federalAbatementRate > 0) {
    const abatedPct = `${((1 - provCfg.federalAbatementRate) * 100).toFixed(1)}%`;
    el('emp-toggle-sub').textContent = `T4 federal credit (${taxFormatMoney(fedCfg.canadaEmploymentMax)} × ${fedCreditRateLabel} × ${abatedPct} = ${taxFormatMoney(empCreditVal)} after 16.5% QC abatement)`;
  } else if (state.province === 'YT') {
    el('emp-toggle-sub').textContent = `T4 federal credit only (${taxFormatMoney(fedCfg.canadaEmploymentMax)} × ${fedCreditRateLabel} = ${taxFormatMoney(empCreditVal)}; excl. Yukon territorial credit)`;
  } else {
    el('emp-toggle-sub').textContent = `T4 federal credit (${taxFormatMoney(fedCfg.canadaEmploymentMax)} × ${fedCreditRateLabel} = ${taxFormatMoney(empCreditVal)})`;
  }

  // Active pill on collapsible options drawer
  const hasOptionsActive =
    state.rrspContribution > 0 ||
    (state.province === 'ON' && state.includeOhp) ||
    state.includeEmploymentAmount;
  el('options-status-pill').hidden = !hasOptionsActive;

  // Pay-mode switcher in Hero
  document.querySelectorAll<HTMLButtonElement>('#pay-mode-switch [data-pay-mode]').forEach((btn) => {
    const active = btn.dataset.payMode === state.payMode;
    btn.classList.toggle('active', active);
    btn.setAttribute('aria-checked', String(active));
    btn.tabIndex = active ? 0 : -1;
  });

  // Footer province preset aria-current
  document.querySelectorAll<HTMLAnchorElement>('[data-prov-preset]').forEach((a) => {
    if (a.dataset.provPreset === state.province) a.setAttribute('aria-current', 'page');
    else a.removeAttribute('aria-current');
  });
};

const renderMiniOverview = (a: TaxAnalysis) => {
  const s = a.selected;
  const scaleLabel =
    a.overviewMaxIncome >= 1_000_000
      ? taxFormatCompactMoney(a.overviewMaxIncome)
      : taxFormatMoney(a.overviewMaxIncome);
  el('mini-overview-eye').textContent = `General Overview · ${scaleLabel} Scale`;
  el('mini-overview-badge').textContent =
    a.inputs.rrspContribution > 0
      ? `${s.shortName} · ${s.year} · ${taxFormatCompactMoney(a.inputs.rrspContribution)} RRSP`
      : `${s.shortName} · ${s.year}`;
  el('out-overview-income').textContent = taxFormatMoney(s.grossIncome);

  if (s.grossIncome > 0) {
    const taxPct10 = Math.round(s.averageRate * 1000);
    const keepPct10 = 1000 - taxPct10;
    const keepPctText = `${(keepPct10 / 10).toFixed(1)}%`;
    const taxPctText = `${(taxPct10 / 10).toFixed(1)}%`;

    el('out-500k-top-rate').innerHTML =
      `Ratio <span class="ratio-keep">${keepPctText}</span> : <span class="ratio-gov">${taxPctText}</span>`;
    el('out-500k-keep').textContent = taxFormatMoney(s.afterTaxIncome);
    el('out-500k-keep-pct').textContent = `${keepPctText} kept`;
    el('out-500k-gov').textContent = taxFormatMoney(s.totalTax);
    el('out-500k-gov-pct').textContent = `${taxPctText} taxed`;

    const keepBarPct = Math.max(0, Math.min(100, s.keepRate * 100));
    el('mini-bar-keep').style.width = `${keepBarPct.toFixed(2)}%`;
    el('mini-bar-gov').style.width = `${(100 - keepBarPct).toFixed(2)}%`;
  } else {
    el('out-500k-top-rate').textContent = 'Enter income';
    el('out-500k-keep').textContent = taxFormatMoney(0);
    el('out-500k-keep-pct').textContent = '0.0% kept';
    el('out-500k-gov').textContent = taxFormatMoney(0);
    el('out-500k-gov-pct').textContent = '0.0% taxed';
    el('mini-bar-keep').style.width = '0%';
    el('mini-bar-gov').style.width = '0%';
  }

  miniOverviewChart?.render(a);
};

const renderPinnedComparison = (a: TaxAnalysis) => {
  const pinBtn = el('btn-pin');
  const pinText = el('btn-pin-text');
  const pinnedBar = el('pinned-bar');
  const heroDeltaRow = el('hero-delta-row');
  const deltaKeep = el('delta-keep');
  const deltaTax = el('delta-tax');
  const dStatTax = el('delta-stat-tax');
  const dStatAvg = el('delta-stat-avg');
  const dStatMarg = el('delta-stat-marg');

  const isPinned = Boolean(pinnedAnalysis);
  pinBtn.classList.toggle('is-pinned', isPinned);
  pinBtn.setAttribute('aria-pressed', String(isPinned));
  pinText.textContent = isPinned ? 'Plan A pinned' : 'Pin to compare';
  pinnedBar.hidden = !isPinned;

  if (!pinnedAnalysis) {
    heroDeltaRow.hidden = true;
    dStatTax.hidden = true;
    dStatAvg.hidden = true;
    dStatMarg.hidden = true;
    return;
  }

  const p = pinnedAnalysis.selected;
  const s = a.selected;
  const pinTag = taxFormatPlanOptionsTag(pinnedAnalysis);
  el('pinned-bar-meta').textContent = `${p.shortName} ${p.year} · ${taxFormatMoney(p.grossIncome)}${pinTag ? ` (${pinTag})` : ''} → Keep ${taxFormatMoney(p.afterTaxIncome)}`;

  const diffKeep = s.afterTaxIncome - p.afterTaxIncome;
  const diffTax = s.totalTax - p.totalTax;
  const diffAvg = s.averageRate - p.averageRate;
  const diffMarg = s.marginal.ordinary - p.marginal.ordinary;

  const pi = pinnedAnalysis.inputs;
  const ai = a.inputs;
  const sameInputs =
    pi.province === ai.province &&
    pi.year === ai.year &&
    Math.abs(pi.income - ai.income) < 0.5 &&
    Math.abs(pi.rrspContribution - ai.rrspContribution) < 0.5 &&
    (pi.province === 'ON' && pi.includeOhp) === (ai.province === 'ON' && ai.includeOhp) &&
    pi.includeEmploymentAmount === ai.includeEmploymentAmount;
  const sameOutcome = Math.abs(diffKeep) < 0.5 && Math.abs(diffTax) < 0.5 && Math.abs(diffMarg) < 0.0001;
  if (sameInputs || sameOutcome) {
    heroDeltaRow.hidden = false;
    deltaKeep.className = 'delta-badge delta-hero neutral';
    deltaKeep.textContent = sameInputs
      ? 'Identical to Plan A — change province, year, or income to compare'
      : 'Same after-tax outcome as Plan A (+$0)';
    deltaTax.hidden = true;
    dStatTax.hidden = true;
    dStatAvg.hidden = true;
    dStatMarg.hidden = true;
    return;
  }

  heroDeltaRow.hidden = false;
  const payDelta = taxFormatPayAmount(diffKeep, state.payMode);
  deltaKeep.className = `delta-badge delta-hero ${diffKeep >= 0 ? 'good' : 'bad'}`;
  deltaKeep.textContent = `${taxFormatSignedMoney(payDelta.amount, false, ` ${payDelta.unit}`)} vs. Plan A`;

  deltaTax.hidden = false;
  deltaTax.className = `delta-badge delta-hero ${diffTax <= 0 ? 'good' : 'bad'}`;
  deltaTax.textContent = `${taxFormatSignedMoney(diffTax)} tax${state.payMode === 'annual' ? '' : ' / yr'}`;

  dStatTax.hidden = false;
  dStatTax.className = `delta-badge ${diffTax <= 0 ? 'good' : 'bad'}`;
  dStatTax.textContent = `${taxFormatSignedMoney(diffTax)} vs. A`;

  dStatAvg.hidden = false;
  dStatAvg.className = `delta-badge ${diffAvg <= 0 ? 'good' : 'bad'}`;
  dStatAvg.textContent = `${taxFormatSignedPercent(diffAvg)} vs. A`;

  dStatMarg.hidden = false;
  dStatMarg.className = `delta-badge ${diffMarg <= 0 ? 'good' : 'bad'}`;
  dStatMarg.textContent = `${taxFormatSignedPercent(diffMarg)} vs. A`;
};

const renderProvincesTable = (a: TaxAnalysis) => {
  const tbody = el('provinces-tbody');
  if (!tbody) return;
  const incomeSummary =
    a.selected.rrspDeduction > 0
      ? `${taxFormatMoney(a.selected.grossIncome)} gross (${taxFormatMoney(a.selected.taxableIncome)} taxable after ${taxFormatMoney(a.selected.rrspDeduction)} RRSP)`
      : `${taxFormatMoney(a.selected.taxableIncome)} taxable income`;
  const ohpTableNote =
    a.inputs.province === 'ON' && a.inputs.includeOhp && a.selected.ontarioHealthPremium >= 0.5
      ? ' (ON incl. OHP)'
      : pinnedAnalysis &&
          pinnedAnalysis.inputs.province === 'ON' &&
          pinnedAnalysis.inputs.includeOhp &&
          pinnedAnalysis.selected.ontarioHealthPremium >= 0.5 &&
          a.inputs.province !== 'ON'
        ? ` (ON row excludes OHP while viewing ${a.selected.shortName}; Plan A includes OHP)`
        : '';
  el('provinces-table-caption').innerHTML =
    `Showing ${a.inputs.year} Canadian personal income tax at ${escapeHtml(incomeSummary)}${escapeHtml(ohpTableNote)}` +
    `<span class="print-hide-inline"> — click any row to select</span>.`;

  const minTax = Math.min(...a.allProvinces.map((r) => r.totalTax));
  const maxTax = Math.max(...a.allProvinces.map((r) => r.totalTax));

  tbody.innerHTML = a.allProvinces
    .map((r) => {
      const isSelected = r.province === a.inputs.province;
      const hasTaxSpread = maxTax - minTax >= 0.5;
      const isLowest = a.selected.taxableIncome > 0 && hasTaxSpread && Math.abs(r.totalTax - minTax) < 0.5;
      const isHighest = a.selected.taxableIncome > 0 && hasTaxSpread && Math.abs(r.totalTax - maxTax) < 0.5;
      const badge = isSelected
        ? '<span class="prov-pill prov-pill-selected">Selected</span>'
        : isLowest
          ? '<span class="prov-pill prov-pill-low">Lowest</span>'
          : isHighest
            ? '<span class="prov-pill prov-pill-high">Highest</span>'
            : '';

      const statusSuffix = isSelected
        ? ', selected'
        : isLowest
          ? ', lowest tax'
          : isHighest
            ? ', highest tax'
            : '';

      return `<tr class="prov-row${isSelected ? ' is-selected' : ''}" id="prov-row-${r.province}" data-prov-code="${r.province}">
        <td class="col-prov">
          <button type="button" class="prov-select-btn" id="prov-btn-${r.province}" data-prov-code="${r.province}" aria-pressed="${isSelected}" aria-label="${escapeHtml(r.provinceName)} (${escapeHtml(r.shortName)})${statusSuffix}">
            <span class="prov-name-cell">
              <span class="prov-short">${escapeHtml(r.shortName)}</span>
              <span class="prov-full">${escapeHtml(r.provinceName)}</span>
              ${badge}
            </span>
          </button>
        </td>
        <td class="col-num col-tax">${taxFormatMoney(r.totalTax)}</td>
        <td class="col-num col-keep">${taxFormatMoney(r.afterTaxIncome)}</td>
        <td class="col-num">${taxFormatPercent(r.averageRate)}</td>
        <td class="col-num col-marg">${taxFormatPercent(r.marginal.ordinary)}</td>
        <td class="col-num">${taxFormatPercent(r.marginal.capitalGains)}</td>
        <td class="col-num">${taxFormatPercent(r.marginal.eligibleDividends)}</td>
        <td class="col-num">${taxFormatPercent(r.marginal.nonEligibleDividends)}</td>
      </tr>`;
    })
    .join('');
};

const renderBracketsTables = (a: TaxAnalysis) => {
  const s = a.selected;
  el('fed-brackets-title').textContent = `Federal Brackets (${s.year})`;
  el('fed-brackets-total').textContent = taxFormatMoney(s.federalTax);

  const fedRows = s.federalBrackets
    .map((b) => {
      const range = Number.isFinite(b.max)
        ? `${taxFormatMoney(b.min)} – ${taxFormatMoney(b.max)}`
        : `Over ${taxFormatMoney(b.min)}`;
      return `<tr class="${b.isCurrent && s.taxableIncome > 0 ? 'is-active-tier' : b.taxableInBracket <= 0 ? 'is-empty-tier' : ''}">
        <td>${range}</td>
        <td class="col-num">${taxFormatPercent(b.rate)}</td>
        <td class="col-num">${taxFormatMoney(b.taxableInBracket)}</td>
        <td class="col-num">${taxFormatMoney(b.taxInBracket)}</td>
      </tr>`;
    })
    .join('');

  const fedCfg = TAX_FEDERAL_CONFIG[s.year];
  const appliedBpaCredit = Math.min(s.federalGrossTax, s.federalBpaCredit);
  const appliedEmpCredit = Math.min(Math.max(0, s.federalGrossTax - appliedBpaCredit), s.federalEmploymentCredit);
  const fedBpaCapped = s.taxableIncome > 0 && appliedBpaCredit < s.federalBpaCredit - 0.5;

  const fedCreditRows = `
    <tr class="tier-credit-row">
      <td colspan="2">Less Federal Basic Personal Amount (${taxFormatMoney(s.federalBpa)} × ${taxFormatPercent(fedCfg.bpa.creditRate, 0)})${fedBpaCapped ? ' (capped at tax owed)' : ''}</td>
      <td class="col-num">—</td>
      <td class="col-num good">−${taxFormatMoney(appliedBpaCredit)}</td>
    </tr>
    ${
      appliedEmpCredit >= 0.5
        ? `<tr class="tier-credit-row">
      <td colspan="2">Less Canada Employment Amount credit${appliedEmpCredit < s.federalEmploymentCredit - 0.5 ? ' (capped at tax owed)' : ''}</td>
      <td class="col-num">—</td>
      <td class="col-num good">−${taxFormatMoney(appliedEmpCredit)}</td>
    </tr>`
        : ''
    }
    ${
      s.quebecAbatement >= 0.5
        ? `<tr class="tier-credit-row">
      <td colspan="2">Less Quebec 16.5% Federal Tax Abatement</td>
      <td class="col-num">—</td>
      <td class="col-num good">−${taxFormatMoney(s.quebecAbatement)}</td>
    </tr>`
        : ''
    }
    <tr class="tier-total-row">
      <td colspan="3"><strong>Net Federal Tax Payable</strong></td>
      <td class="col-num"><strong>${taxFormatMoney(s.federalTax)}</strong></td>
    </tr>
  `;
  el('fed-brackets-tbody').innerHTML = fedRows + fedCreditRows;

  // Provincial table
  el('prov-brackets-title').textContent = `${s.provinceName} Brackets (${s.year})`;
  el('prov-brackets-total').textContent = taxFormatMoney(s.provincialTax);

  const provCfg = TAX_PROVINCE_CONFIG[s.year][s.province];
  const provRows = s.provincialBrackets
    .map((b) => {
      const range = Number.isFinite(b.max)
        ? `${taxFormatMoney(b.min)} – ${taxFormatMoney(b.max)}`
        : `Over ${taxFormatMoney(b.min)}`;
      return `<tr class="${b.isCurrent && s.taxableIncome > 0 ? 'is-active-tier' : b.taxableInBracket <= 0 ? 'is-empty-tier' : ''}">
        <td>${range}</td>
        <td class="col-num">${taxFormatPercent(b.rate)}</td>
        <td class="col-num">${taxFormatMoney(b.taxableInBracket)}</td>
        <td class="col-num">${taxFormatMoney(b.taxInBracket)}</td>
      </tr>`;
    })
    .join('');

  const appliedProvBpaCredit = Math.min(s.provincialGrossTax, s.provincialBpaCredit);
  const provBpaCapped = s.taxableIncome > 0 && appliedProvBpaCredit < s.provincialBpaCredit - 0.5;
  const provCreditRows = `
    <tr class="tier-credit-row">
      <td colspan="2">Less ${escapeHtml(s.shortName)} Basic Personal Amount (${taxFormatMoney(s.provincialBpa)} × ${taxFormatPercent(provCfg.bpa.creditRate)})${provBpaCapped ? ' (capped at tax owed)' : ''}</td>
      <td class="col-num">—</td>
      <td class="col-num good">−${taxFormatMoney(appliedProvBpaCredit)}</td>
    </tr>
    ${
      s.provincialSurtax >= 0.5
        ? `<tr class="tier-surtax-row">
      <td colspan="2">Plus Ontario Surtax (${s.provincialBasicTax > (provCfg.surtax[1]?.threshold ?? Infinity) ? '20% + 36% tiers / 56% combined' : '20% Tier 1'})</td>
      <td class="col-num">—</td>
      <td class="col-num gov">+${taxFormatMoney(s.provincialSurtax)}</td>
    </tr>`
        : ''
    }
    ${
      s.ontarioHealthPremium >= 0.5
        ? `<tr class="tier-surtax-row">
      <td colspan="2">Plus Ontario Health Premium (Form ON428)</td>
      <td class="col-num">—</td>
      <td class="col-num gov">+${taxFormatMoney(s.ontarioHealthPremium)}</td>
    </tr>`
        : ''
    }
    <tr class="tier-total-row">
      <td colspan="3"><strong>Net ${escapeHtml(s.shortName)} Tax Payable</strong></td>
      <td class="col-num"><strong>${taxFormatMoney(s.provincialTax)}</strong></td>
    </tr>
  `;
  el('prov-brackets-tbody').innerHTML = provRows + provCreditRows;
};

const render = (forceInputs = false) => {
  syncInputsToDOM(forceInputs);
  const a = analyzeTax(state);
  lastAnalysis = a;
  const s = a.selected;
  const provCfg = TAX_PROVINCE_CONFIG[s.year][s.province];

  // Dynamic page title
  document.title = `True Marginal Tax — ${s.provinceName} ${s.year} (${taxFormatCompactMoney(s.grossIncome)})`;

  // Input card hints & badges
  el('bracket-tier-badge').textContent =
    s.taxableIncome > 0
      ? `${taxFormatPercent(s.marginal.ordinary)} marginal`
      : s.grossIncome > 0
        ? '0.00% marginal ($0 taxable)'
        : 'Enter income';
  el('province-index-hint').textContent = provCfg.indexationNote;
  if (s.province === 'ON') {
    el('ohp-toggle-sub').textContent = `Form ON428 (+${taxFormatMoney(s.potentialOhp)} at this income)`;
  }

  // Hero card
  const payDisplay = taxFormatPayAmount(s.afterTaxIncome, state.payMode);
  el('out-after-tax').textContent = taxFormatMoney(payDisplay.amount);
  el('out-pay-unit').textContent = payDisplay.unit;
  triggerKineticPulse();

  const ohpRampActive =
    s.province === 'ON' &&
    state.includeOhp &&
    [
      [20_000, 25_000],
      [36_000, 38_500],
      [48_000, 48_600],
      [72_000, 72_600],
      [200_000, 200_600]
    ].some(([lo, hi]) => s.taxableIncome >= lo && s.taxableIncome < hi);

  if (s.grossIncome <= 0) {
    el('out-hero-sub').innerHTML = `Enter your annual earned income in <strong>${escapeHtml(s.provinceName)} (${s.year})</strong> to see what you keep vs. pay in tax.`;
  } else {
    const { keepCents, taxCents } = computeNextDollarCents(s.marginal.ordinary);
    const spendableCash = Math.max(0, s.afterTaxIncome - s.rrspDeduction);
    const rrspPart =
      s.rrspDeduction > 0
        ? ` — <strong>${taxFormatMoney(spendableCash)}</strong> spendable cash (<strong>${taxFormatMoney(spendableCash / 12)}/mo</strong>) plus <strong>${taxFormatMoney(s.rrspDeduction)}</strong> to RRSP (taxable income <strong>${taxFormatMoney(s.taxableIncome)}</strong>)`
        : ` (<strong>${taxFormatMoney(s.afterTaxIncome / 12)}/mo</strong> · <strong>${taxFormatMoney(s.afterTaxIncome / 26)}/bi-wk</strong>)`;
    const ohpNote = ohpRampActive ? ' (+ OHP phase-in ramp)' : '';
    el('out-hero-sub').innerHTML =
      `In <strong>${escapeHtml(s.provinceName)} (${s.year})</strong>, you keep <strong>${taxFormatPercent(s.keepRate, 1)}</strong> of ${taxFormatMoney(s.grossIncome)}${rrspPart}. ` +
      `On your next dollar, you keep <strong>${keepCents}¢</strong> and pay <strong>${taxCents}¢</strong>${ohpNote}.`;
  }

  const scopeCueEl = el('out-hero-scope-cue');
  if (scopeCueEl) {
    scopeCueEl.textContent = computeHeroScopeCue(s, {
      includeOhp: state.includeOhp,
      includeEmploymentAmount: state.includeEmploymentAmount
    });
  }

  // 3 Stat cards
  el('out-total-tax').textContent = taxFormatMoney(s.totalTax);
  const provExtras: string[] = [];
  if (s.provincialSurtax >= 0.5) provExtras.push(`${taxFormatMoney(s.provincialSurtax)} surtax`);
  if (s.ontarioHealthPremium >= 0.5) provExtras.push(`${taxFormatMoney(s.ontarioHealthPremium)} OHP`);
  const provExtra = provExtras.length > 0 ? ` incl. ${provExtras.join(' + ')}` : '';
  el('out-tax-split').textContent = `Fed ${taxFormatMoney(s.federalTax)} · ${s.shortName} ${taxFormatMoney(s.provincialTax)}${provExtra}`;

  const overallCents = computeNextDollarCents(s.averageRate);
  el('out-avg-rate').textContent = taxFormatPercent(s.averageRate);
  el('out-avg-sub').textContent = `${overallCents.taxCents}¢ per $1 earned overall`;

  el('out-marginal-rate').textContent = taxFormatPercent(s.marginal.ordinary);
  el('out-marginal-split').textContent = `Fed ${taxFormatPercent(s.marginal.federal)} + ${s.shortName} ${taxFormatPercent(s.marginal.provincial)}${ohpRampActive ? ' · excl. OHP ramp' : ''}`;

  // RRSP Savings Callout
  const rrspCard = el('rrsp-savings-card');
  if (a.rrspTaxSavings >= 1 && s.rrspDeduction > 0) {
    rrspCard.hidden = false;
    el('out-rrsp-savings-title').textContent = `RRSP deduction saves ${taxFormatMoney(a.rrspTaxSavings)} in ${s.year} tax`;
    el('out-rrsp-savings-sub').textContent = `Your ${taxFormatMoney(s.rrspDeduction)} contribution lowers taxable income to ${taxFormatMoney(s.taxableIncome)} — an effective ${taxFormatPercent(a.rrspEffectiveRefundRate, 1)} tax refund rate.`;
  } else {
    rrspCard.hidden = true;
  }

  // Contextual Notes
  const notesEl = el('notes');
  lastNoteActions = a.notes.map((n) => n.action);
  notesEl.innerHTML = a.notes
    .map((n, idx) => {
      const cls = n.tone === 'good' ? 'note note-good' : n.tone === 'warn' ? 'note note-warn' : 'note';
      const btnHtml = n.action
        ? `<button type="button" class="note-action-btn" data-note-action="${idx}">${escapeHtml(n.action.label)}</button>`
        : '';
      return `<li class="${cls}"><span class="note-text">${escapeHtml(n.text)}</span>${btnHtml}</li>`;
    })
    .join('');

  // Where Your Income Goes bar & 4 Tax Insights tiles
  const gross = Math.max(s.grossIncome, 1);
  const keepPct = s.grossIncome > 0 ? (s.afterTaxIncome / gross) * 100 : 0;
  const fedPct = s.grossIncome > 0 ? (s.federalTax / gross) * 100 : 0;
  const provPct = s.grossIncome > 0 ? (s.provincialTax / gross) * 100 : 0;

  el('out-keep-ratio').textContent =
    s.grossIncome > 0 ? `Keep ${overallCents.keepCents}¢ per $1 earned` : 'Enter income';
  el('bar-keep').style.width = `${keepPct.toFixed(2)}%`;
  el('bar-fed').style.width = `${fedPct.toFixed(2)}%`;
  el('bar-prov').style.width = `${provPct.toFixed(2)}%`;
  el('out-bar-keep').textContent =
    s.rrspDeduction > 0
      ? `${taxFormatMoney(s.afterTaxIncome)} (incl. ${taxFormatCompactMoney(s.rrspDeduction)} RRSP)`
      : taxFormatMoney(s.afterTaxIncome);
  el('out-bar-fed').textContent = taxFormatMoney(s.federalTax);
  el('label-bar-prov').textContent = `${s.shortName} tax`;
  el('out-bar-prov').textContent = taxFormatMoney(s.provincialTax);

  // 4 Annual Taxation Visualization Tiles
  if (s.grossIncome <= 0) {
    el('out-freedom-day').textContent = '—';
    el('out-freedom-sub').textContent = 'Zero income tax payable';
  } else if (s.totalTax < 0.5) {
    el('out-freedom-day').textContent = 'Jan 1 (Tax-free)';
    el('out-freedom-sub').textContent = 'Zero income tax payable';
  } else {
    const taxDaysWorked = Math.max(0, s.taxFreedomDayOfYear - 1);
    el('out-freedom-day').textContent = `${s.taxFreedomDateLabel}, ${s.year}`;
    el('out-freedom-sub').textContent = `Day ${s.taxFreedomDayOfYear} of 365 (${taxDaysWorked} day${taxDaysWorked === 1 ? '' : 's'} for taxes)`;
  }

  const { tax1k, effRate1k } = computeNext1kTaxImpact(s, {
    rrspContribution: state.rrspContribution,
    includeOhp: s.province === 'ON' && state.includeOhp,
    includeEmploymentAmount: state.includeEmploymentAmount
  });
  const tax1kDisplay = Math.round(tax1k);
  const keep1kDisplay = 1_000 - tax1kDisplay;
  el('out-next-1k-keep').textContent = `Keep ${taxFormatMoney(keep1kDisplay)}`;
  el('out-next-1k-tax').textContent = `Gov takes ${taxFormatMoney(tax1kDisplay)} (${taxFormatPercent(effRate1k)})`;

  el('out-capgains-marg').textContent = `${taxFormatPercent(s.marginal.capitalGains)} Cap Gains`;
  el('out-div-marg').textContent = `Elig. ${taxFormatPercent(s.marginal.eligibleDividends)} · Inelig. ${taxFormatPercent(s.marginal.nonEligibleDividends)}`;

  if (s.nextBracketThreshold !== null && s.nextBracketRate !== null) {
    const room = s.roomToNextBracket ?? 0;
    const showRoomCents = room > 0 && room < 1;
    el('out-next-bracket').textContent =
      s.rrspDeduction > 0
        ? `${taxFormatMoney(s.nextBracketThreshold, showRoomCents)} taxable`
        : taxFormatMoney(s.nextBracketThreshold, showRoomCents);
    el('out-next-bracket-sub').textContent = `${taxFormatMoney(room, showRoomCents)} room before ${taxFormatPercent(s.nextBracketRate)}`;
  } else {
    el('out-next-bracket').textContent = 'Top bracket';
    el('out-next-bracket-sub').textContent = `${taxFormatPercent(s.marginal.ordinary)} top combined rate`;
  }

  // Render Dynamic Mini Overview, Pinned Comparison, Charts, and Tables
  renderMiniOverview(a);
  renderPinnedComparison(a);
  chartsManager?.render(a, pinnedAnalysis);
  renderProvincesTable(a);
  renderBracketsTables(a);
  if (activeTableView === 'brackets') {
    el('table-card-title').textContent = `${s.provinceName} tax brackets (${s.year})`;
  }

  // Polite screen-reader summary (debounced)
  clearTimeout(srAnnounceTimer);
  srAnnounceTimer = setTimeout(() => {
    const sr = el('sr-summary');
    if (sr) {
      sr.textContent = `${s.provinceName} ${s.year} at ${taxFormatMoney(s.grossIncome)}: after-tax income ${taxFormatMoney(s.afterTaxIncome)}, tax payable ${taxFormatMoney(s.totalTax)}, average rate ${taxFormatPercent(s.averageRate)}, marginal rate ${taxFormatPercent(s.marginal.ordinary)}.`;
    }
  }, 450);
};

// ---------- Table View Switcher ----------

const setTableView = (view: 'provinces' | 'brackets') => {
  activeTableView = view;
  const isProv = view === 'provinces';
  el('view-provinces-panel').hidden = !isProv;
  el('view-brackets-panel').hidden = isProv;
  el('table-card-title').textContent = isProv
    ? 'All provinces & territories'
    : `${lastAnalysis?.selected.provinceName ?? 'Your'} tax brackets (${state.year})`;

  document.querySelectorAll<HTMLButtonElement>('#table-view-switch [data-table-view]').forEach((btn) => {
    const active = btn.dataset.tableView === view;
    btn.classList.toggle('active', active);
    btn.setAttribute('aria-checked', String(active));
    btn.tabIndex = active ? 0 : -1;
  });
};

// ---------- Export & Print ----------

const downloadCsv = () => {
  if (!lastAnalysis) return;
  const csv = taxBuildComparisonCsv(lastAnalysis);
  const blob = new Blob(['\uFEFF', csv], { type: 'text/csv;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = taxBuildCsvFilename(lastAnalysis);
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 4000);
  showToast('Downloaded CSV comparison');
};

const legacyCopyText = (text: string): boolean => {
  const prevFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null;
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
  let ok = false;
  try {
    ok = document.execCommand('copy');
  } catch {
    ok = false;
  }
  ta.remove();
  prevFocus?.focus({ preventScroll: true });
  return ok;
};

const copyTextWithFallback = async (text: string): Promise<boolean> => {
  if (window.isSecureContext && navigator.clipboard?.writeText) {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch {
      return legacyCopyText(text);
    }
  }
  return legacyCopyText(text);
};

const copyExecutiveSummary = async () => {
  if (!lastAnalysis) return;
  const text = taxBuildExecutiveSummary(lastAnalysis, pinnedAnalysis);
  const ok = await copyTextWithFallback(text);
  showToast(ok ? 'Executive tax summary copied' : 'Unable to copy — try printing or CSV export');
};

const shareScenario = async () => {
  const query = taxSerializeUrlInputs(state);
  const fullUrl = `${window.location.origin}${window.location.pathname}${query}`;
  const ok = await copyTextWithFallback(fullUrl);
  if (ok) {
    showToast('Private scenario link copied');
  } else {
    try {
      window.history.replaceState(null, '', fullUrl);
      showToast('Scenario link updated in address bar');
    } catch {
      showToast('Could not copy link to clipboard');
    }
  }
};

let printPrepared = false;
let tableWasClosedBeforePrint = false;

const prepareForPrint = () => {
  if (printPrepared) return;
  printPrepared = true;
  const details = el<HTMLDetailsElement>('table-details');
  if (details && !details.open) {
    tableWasClosedBeforePrint = true;
    details.open = true;
  }
  setPrintLightMode(true);
  miniOverviewChart?.redraw();
  chartsManager?.drawAll();
};

const restoreAfterPrint = () => {
  if (tableWasClosedBeforePrint) {
    const details = el<HTMLDetailsElement>('table-details');
    if (details) details.open = false;
    tableWasClosedBeforePrint = false;
  }
  if (printPrepared) {
    printPrepared = false;
    setPrintLightMode(false);
    miniOverviewChart?.redraw();
    chartsManager?.drawAll();
  }
};

const triggerPrint = () => {
  prepareForPrint();
  setTimeout(() => window.print(), 40);
};

// ---------- Event Binding ----------

const bindCurrencyInput = (
  inputEl: HTMLInputElement,
  onValue: (num: number) => void,
  getSanitized: () => number,
  fieldLabel: string | (() => string)
) => {
  inputEl.addEventListener('input', () => {
    const rawTrimmed = inputEl.value.trim();
    if (rawTrimmed.startsWith('-') || rawTrimmed.startsWith('−')) {
      inputEl.value = '';
      onValue(0);
      return;
    }
    const caret = inputEl.selectionStart ?? inputEl.value.length;
    const formatted = taxFormatLiveCurrencyInput(inputEl.value, caret, 0);
    if (inputEl.value !== formatted.value) {
      inputEl.value = formatted.value;
      try {
        inputEl.setSelectionRange(formatted.caret, formatted.caret);
      } catch {
        /* ignore */
      }
    }
    const parsed = taxParseCurrencyInput(formatted.value);
    onValue(Number.isFinite(parsed) ? Math.max(0, parsed) : 0);
  });

  inputEl.addEventListener('blur', () => {
    const parsed = taxParseCurrencyInput(inputEl.value);
    const sanitized = getSanitized();
    if (Number.isFinite(parsed) && parsed > sanitized + 0.5) {
      const label = typeof fieldLabel === 'function' ? fieldLabel() : fieldLabel;
      showToast(`${label} capped at ${taxFormatMoney(sanitized)}`);
    }
    syncInputsToDOM(true);
  });
};

const bindEvents = () => {
  // Prevent accidental Enter-key page reload from #tax-form
  el<HTMLFormElement>('tax-form')?.addEventListener('submit', (e) => e.preventDefault());

  // Province select
  el<HTMLSelectElement>('in-province').addEventListener('change', (e) => {
    const prov = (e.target as HTMLSelectElement).value as ProvinceCode;
    update({ province: prov });
  });

  // Year toggle (2026 | 2027)
  document.querySelectorAll<HTMLButtonElement>('#year-toggle [data-year]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const year = Number(btn.dataset.year) as TaxYear;
      if (year !== state.year) update({ year });
    });
    btn.addEventListener('keydown', (e) => {
      if (e.key === 'ArrowLeft' || e.key === 'ArrowRight' || e.key === 'ArrowUp' || e.key === 'ArrowDown') {
        e.preventDefault();
        const nextYear: TaxYear = state.year === 2026 ? 2027 : 2026;
        update({ year: nextYear });
        el(`btn-year-${nextYear}`)?.focus();
      }
    });
  });

  // Income text input + hairline slider + quick pills
  bindCurrencyInput(
    el<HTMLInputElement>('in-income'),
    (num) => {
      update({ income: num });
    },
    () => state.income,
    'Income'
  );

  const incomeSlider = el<HTMLInputElement>('slider-income');
  incomeSlider.addEventListener('pointerdown', () => {
    incomeSliderDragging = true;
  });
  const endIncomeDrag = () => {
    if (!incomeSliderDragging) return;
    incomeSliderDragging = false;
    syncInputsToDOM(false);
  };
  window.addEventListener('pointerup', endIncomeDrag);
  window.addEventListener('pointercancel', endIncomeDrag);
  incomeSlider.addEventListener('input', () => {
    update({ income: Number(incomeSlider.value) }, true);
  });

  document.querySelectorAll<HTMLButtonElement>('#income-quick-pills [data-income]').forEach((btn) => {
    btn.addEventListener('click', () => {
      update({ income: Number(btn.dataset.income) }, true);
    });
  });

  // RRSP input + slider + presets
  bindCurrencyInput(
    el<HTMLInputElement>('in-rrsp'),
    (num) => {
      update({ rrspContribution: num });
    },
    () => state.rrspContribution,
    () => `${state.year} RRSP limit`
  );
  const rrspSlider = el<HTMLInputElement>('slider-rrsp');
  rrspSlider.addEventListener('input', () => {
    update({ rrspContribution: Number(rrspSlider.value) }, true);
  });
  document.querySelectorAll<HTMLButtonElement>('[data-rrsp]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const raw = btn.dataset.rrsp;
      const fedLimit = TAX_FEDERAL_CONFIG[state.year].rrspDollarLimit;
      const val = raw === 'max18' ? Math.min(Math.round(state.income * 0.18), fedLimit) : Number(raw);
      update({ rrspContribution: val }, true);
    });
  });

  // Optional toggles (OHP & Canada Employment Amount)
  el<HTMLInputElement>('toggle-ohp').addEventListener('change', (e) => {
    update({ includeOhp: (e.target as HTMLInputElement).checked });
  });
  el<HTMLInputElement>('toggle-emp-amount').addEventListener('change', (e) => {
    update({ includeEmploymentAmount: (e.target as HTMLInputElement).checked });
  });

  // Pay-mode switcher in Hero (with Arrow-key radiogroup parity)
  const payModeBtns = Array.from(document.querySelectorAll<HTMLButtonElement>('#pay-mode-switch [data-pay-mode]'));
  payModeBtns.forEach((btn, idx) => {
    btn.addEventListener('click', () => {
      update({ payMode: btn.dataset.payMode as PayDisplayMode });
    });
    btn.addEventListener('keydown', (e) => {
      if (e.key === 'ArrowRight' || e.key === 'ArrowLeft' || e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        e.preventDefault();
        const delta = e.key === 'ArrowRight' || e.key === 'ArrowDown' ? 1 : -1;
        const nextIdx = (idx + delta + payModeBtns.length) % payModeBtns.length;
        const nextBtn = payModeBtns[nextIdx]!;
        update({ payMode: nextBtn.dataset.payMode as PayDisplayMode });
        nextBtn.focus();
      }
    });
  });

  // Contextual note action buttons (delegated)
  el('notes').addEventListener('click', (e) => {
    const btn = (e.target as HTMLElement).closest<HTMLButtonElement>('[data-note-action]');
    if (!btn) return;
    const idx = Number(btn.dataset.noteAction);
    const action = lastNoteActions[idx];
    if (!action) return;
    const prev = { ...state };
    update(action.patch, true);
    showToast(action.toast, () => update(prev, true));
  });

  // All-Provinces table row click + semantic button keyboard navigation
  el('provinces-tbody').addEventListener('click', (e) => {
    const target = (e.target as HTMLElement).closest<HTMLElement>('[data-prov-code]');
    if (!target) return;
    const prov = target.dataset.provCode as ProvinceCode;
    const shouldRefocus =
      e.detail === 0 ||
      (document.activeElement instanceof HTMLElement && el('provinces-tbody').contains(document.activeElement));
    if (prov && prov !== state.province) {
      const prev = { ...state };
      update({ province: prov }, true);
      showToast(`Switched to ${TAX_PROVINCE_CONFIG[state.year][prov].name}`, () => update(prev, true));
      if (shouldRefocus) {
        document.getElementById(`prov-btn-${prov}`)?.focus({ preventScroll: true });
      }
    }
  });

  el('provinces-tbody').addEventListener('keydown', (e) => {
    const row = (e.target as HTMLElement).closest<HTMLTableRowElement>('tr[data-prov-code]');
    if (!row) return;
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      (row.nextElementSibling?.querySelector<HTMLButtonElement>('.prov-select-btn'))?.focus();
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      (row.previousElementSibling?.querySelector<HTMLButtonElement>('.prov-select-btn'))?.focus();
    } else if (e.key === 'Home') {
      e.preventDefault();
      el('provinces-tbody').querySelector<HTMLButtonElement>('.prov-select-btn')?.focus();
    } else if (e.key === 'End') {
      e.preventDefault();
      const allBtns = el('provinces-tbody').querySelectorAll<HTMLButtonElement>('.prov-select-btn');
      allBtns[allBtns.length - 1]?.focus();
    }
  });

  // Table view switcher (All Provinces vs. Your Brackets) — auto-opens table if collapsed + Arrow keys
  const tableViewBtns = Array.from(document.querySelectorAll<HTMLButtonElement>('#table-view-switch [data-table-view]'));
  tableViewBtns.forEach((btn, idx) => {
    btn.addEventListener('click', (e) => {
      e.preventDefault();
      e.stopPropagation();
      const details = el<HTMLDetailsElement>('table-details');
      if (details && !details.open) details.open = true;
      setTableView(btn.dataset.tableView as 'provinces' | 'brackets');
    });
    btn.addEventListener('keydown', (e) => {
      if (e.key === 'ArrowRight' || e.key === 'ArrowLeft' || e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        e.preventDefault();
        e.stopPropagation();
        const delta = e.key === 'ArrowRight' || e.key === 'ArrowDown' ? 1 : -1;
        const nextIdx = (idx + delta + tableViewBtns.length) % tableViewBtns.length;
        const nextBtn = tableViewBtns[nextIdx]!;
        const details = el<HTMLDetailsElement>('table-details');
        if (details && !details.open) details.open = true;
        setTableView(nextBtn.dataset.tableView as 'provinces' | 'brackets');
        nextBtn.focus();
      } else if (e.key === ' ' || e.key === 'Enter') {
        // Prevent Firefox <summary> toggle when activating embedded radio button via Space/Enter
        e.preventDefault();
        e.stopPropagation();
        const details = el<HTMLDetailsElement>('table-details');
        if (details && !details.open) details.open = true;
        setTableView(btn.dataset.tableView as 'provinces' | 'brackets');
      }
    });
    btn.addEventListener('keyup', (e) => {
      if (e.key === ' ') {
        e.preventDefault();
        e.stopPropagation();
      }
    });
  });

  // Pin to compare flow
  el('btn-pin').addEventListener('click', () => {
    if (pinnedState) {
      pinnedState = null;
      pinnedAnalysis = null;
      savePinnedState();
      render();
      showToast('Cleared pinned Plan A');
    } else {
      pinnedState = { ...state };
      pinnedAnalysis = analyzeTax(pinnedState);
      savePinnedState();
      render();
      showToast(`Pinned ${pinnedAnalysis.selected.shortName} ${state.year} as Plan A`);
    }
  });

  el('btn-pin-swap').addEventListener('click', () => {
    if (!pinnedState) return;
    const prevCurrent = { ...state };
    const nextCurrent = { ...pinnedState };
    pinnedState = prevCurrent;
    pinnedAnalysis = analyzeTax(pinnedState);
    savePinnedState();
    update(nextCurrent, true);
    showToast('Swapped Plan A and current scenario');
  });

  el('btn-pin-restore').addEventListener('click', () => {
    if (!pinnedState) return;
    update({ ...pinnedState }, true);
    showToast('Restored Plan A');
  });

  el('btn-pin-clear').addEventListener('click', () => {
    pinnedState = null;
    pinnedAnalysis = null;
    savePinnedState();
    render();
    showToast('Cleared pinned comparison');
  });

  // Header utilities: Share, Theme, Wide Layout, Print, Reset
  el('btn-share').addEventListener('click', shareScenario);
  el('btn-theme').addEventListener('click', (e) => {
    e.stopPropagation();
    const popover = el('theme-popover');
    setThemePopoverOpen(popover.hidden);
  });

  el('btn-layout-wide').addEventListener('click', () => {
    const nextWide = !isWideLayout();
    applyWideLayout(nextWide, true);
    showToast(nextWide ? 'Wide studio layout enabled' : 'Standard layout restored');
  });

  el('btn-print').addEventListener('click', triggerPrint);
  el('btn-print-table').addEventListener('click', triggerPrint);
  el('btn-csv').addEventListener('click', downloadCsv);
  el('btn-copy-summary').addEventListener('click', copyExecutiveSummary);

  el('btn-reset').addEventListener('click', () => {
    const prev = { ...state };
    update({ ...TAX_DEFAULT_INPUTS }, true);
    showToast('Reset to Ontario 2026 ($75,000)', () => update(prev, true));
  });

  // Brand Suite Switcher (full click & keyboard parity with sister Atelier apps)
  const brandTrigger = el('brand-trigger');
  const suitePopover = el('suite-popover');
  const getSuiteItems = () =>
    Array.from(suitePopover.querySelectorAll<HTMLElement>('[role="menuitem"]'));

  brandTrigger.addEventListener('click', (e) => {
    e.stopPropagation();
    setSuitePopoverOpen(suitePopover.hidden);
  });

  el('btn-suite-menu').addEventListener('keydown', (e) => {
    if (e.key === 'ArrowDown' || e.key === 'Enter' || e.key === ' ') {
      if (suitePopover.hidden) {
        e.preventDefault();
        setSuitePopoverOpen(true);
        getSuiteItems()[0]?.focus();
      } else if (e.key === 'ArrowDown') {
        e.preventDefault();
        getSuiteItems()[0]?.focus();
      }
    }
  });

  suitePopover.addEventListener('keydown', (e) => {
    const items = getSuiteItems();
    const curIdx = items.indexOf(document.activeElement as HTMLElement);
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      items[(curIdx + 1 + items.length) % items.length]?.focus();
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      items[(curIdx - 1 + items.length) % items.length]?.focus();
    } else if (e.key === 'Home') {
      e.preventDefault();
      items[0]?.focus();
    } else if (e.key === 'End') {
      e.preventDefault();
      items[items.length - 1]?.focus();
    }
  });

  suitePopover.querySelectorAll<HTMLButtonElement>('[data-suite-current]').forEach((btn) => {
    btn.addEventListener('click', () => setSuitePopoverOpen(false, true));
  });

  document.querySelectorAll<HTMLAnchorElement>('[data-suite-link]').forEach((link) => {
    link.addEventListener('click', () => flushPendingSave());
  });

  el('btn-theme').addEventListener('keydown', (e) => {
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setThemePopoverOpen(true);
      const activeLvl = getActiveThemeLevel();
      el('theme-popover')?.querySelector<HTMLButtonElement>(`[data-theme-opt="${activeLvl}"]`)?.focus();
    }
  });

  // Footer province quick presets (SPA update without reload; preserve modifier/middle-click new-tab behavior)
  document.querySelectorAll<HTMLAnchorElement>('[data-prov-preset]').forEach((link) => {
    link.addEventListener('click', (e) => {
      if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0) return;
      e.preventDefault();
      const prov = link.dataset.provPreset as ProvinceCode;
      update({ province: prov }, true);
      window.scrollTo({ top: 0, behavior: taxPrefersReducedMotion() ? 'auto' : 'smooth' });
    });
  });

  // Outside click, focusout & Escape close popovers cleanly
  document.addEventListener('click', (e) => {
    const target = e.target as Node;
    if (!el('theme-control')?.contains(target) && !el('theme-popover').hidden) {
      setThemePopoverOpen(false);
    }
    if (!el('brand-switcher')?.contains(target) && !el('suite-popover').hidden) {
      setSuitePopoverOpen(false);
    }
  });

  el('theme-control')?.addEventListener('focusout', (e) => {
    const next = e.relatedTarget as Node | null;
    if (!el('theme-popover').hidden && next && !el('theme-control').contains(next)) {
      setThemePopoverOpen(false);
    }
  });

  el('brand-switcher')?.addEventListener('focusout', (e) => {
    const next = e.relatedTarget as Node | null;
    if (!el('suite-popover').hidden && next && !el('brand-switcher').contains(next)) {
      setSuitePopoverOpen(false);
    }
  });

  window.addEventListener('focus', () => {
    if (printPrepared && !window.matchMedia?.('print')?.matches) {
      restoreAfterPrint();
    }
  });

  const shareCtrl = el('share-control');
  shareCtrl.addEventListener('mouseleave', () => {
    shareCtrl.classList.remove('is-tooltip-dismissed');
  });
  shareCtrl.addEventListener('focusout', (e) => {
    const next = e.relatedTarget as Node | null;
    if (!next || !shareCtrl.contains(next)) {
      shareCtrl.classList.remove('is-tooltip-dismissed');
    }
  });

  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      if (!el('theme-popover').hidden) {
        e.preventDefault();
        setThemePopoverOpen(false, true);
      }
      if (!el('suite-popover').hidden) {
        e.preventDefault();
        setSuitePopoverOpen(false, true);
      }
      if (shareCtrl.matches(':hover') || shareCtrl.contains(document.activeElement)) {
        e.preventDefault();
        shareCtrl.classList.add('is-tooltip-dismissed');
      }
    }
  });

  // Live OS color-scheme tracking if user hasn't manually pinned a luminance scale
  const darkMql = window.matchMedia?.('(prefers-color-scheme: dark)') ?? null;
  addMqlListener(darkMql, () => {
    if (!getStoredTheme()) {
      applyThemeLevel(getSystemDefaultTheme(), false);
    }
  });

  // Print listeners
  window.addEventListener('beforeprint', prepareForPrint);
  window.addEventListener('afterprint', restoreAfterPrint);
  const printMql = window.matchMedia?.('print') ?? null;
  addMqlListener(printMql, (e) => {
    if (e.matches) prepareForPrint();
    else restoreAfterPrint();
  });

  window.addEventListener('pagehide', flushPendingSave);
};

export const computeHeroScopeCue = (
  s: ProvinceTaxResult,
  options: { includeOhp: boolean; includeEmploymentAmount: boolean }
): string => {
  const provCfg = TAX_PROVINCE_CONFIG[s.year][s.province];
  const scopeParts = ['Income tax only — excludes CPP/QPP & EI payroll deductions'];
  if (s.province === 'ON' && options.includeOhp && s.ontarioHealthPremium > 0) {
    scopeParts.push('includes Ontario Health Premium');
  }
  const appliedFedBpa = Math.min(s.federalGrossTax, s.federalBpaCredit);
  const appliedFedEmp = Math.min(Math.max(0, s.federalGrossTax - appliedFedBpa), s.federalEmploymentCredit);
  const netEmpSaving = appliedFedEmp * (1 - provCfg.federalAbatementRate);
  if (options.includeEmploymentAmount && netEmpSaving >= 0.5) {
    scopeParts.push(`includes Canada Employment Amount (${taxFormatMoney(netEmpSaving)} fed credit)`);
  }
  return scopeParts.join(' · ');
};

export const computeNextDollarCents = (marginalRate: number): { keepCents: string; taxCents: string } => {
  const taxCents10 = Math.round(marginalRate * 1000);
  const keepCents10 = 1000 - taxCents10;
  return {
    keepCents: (keepCents10 / 10).toFixed(1),
    taxCents: (taxCents10 / 10).toFixed(1)
  };
};

export const computeNext1kTaxImpact = (
  s: ProvinceTaxResult,
  options: { rrspContribution: number; includeOhp: boolean; includeEmploymentAmount: boolean }
): { tax1k: number; keep1k: number; effRate1k: number } => {
  let tax1k: number;
  if (s.grossIncome + 1_000 <= TAX_MAX_INCOME) {
    const next1kResult = calculateProvinceTax(s.province, s.year, s.grossIncome + 1_000, {
      rrspContribution: options.rrspContribution,
      includeOhp: s.province === 'ON' && options.includeOhp,
      includeEmploymentAmount: options.includeEmploymentAmount
    });
    tax1k = Math.max(0, next1kResult.totalTax - s.totalTax);
  } else {
    const inc1k = computeIncrementalIncomeTypeTax(s.province, s.year, s.taxableIncome, 1_000, 'ordinary', {
      includeEmploymentAmount: options.includeEmploymentAmount,
      grossIncomeForEmp: s.grossIncome + 1_000
    });
    tax1k = Math.max(0, inc1k.incrementalTax);
  }
  const keep1k = Math.max(0, 1_000 - tax1k);
  const effRate1k = tax1k / 1_000;
  return { tax1k, keep1k, effRate1k };
};

// ---------- Boot ----------

const boot = () => {
  applyThemeLevel(getActiveThemeLevel(), false);
  syncWideLayoutButton();

  miniOverviewChart = new MiniOverviewChart({
    onApply: (action) => {
      const prev = { ...state };
      update(action.patch, true);
      showToast(action.message, () => update(prev, true));
    }
  });

  chartsManager = new TaxChartsManager({
    onApply: (action) => {
      const prev = { ...state };
      update(action.patch, true);
      showToast(action.message, () => update(prev, true));
    }
  });

  bindEvents();
  render(true);

  if (import.meta.env.PROD && 'serviceWorker' in navigator && /^https?:$/.test(window.location.protocol)) {
    window.addEventListener('load', () => {
      navigator.serviceWorker.register('/sw.js').catch(() => {});
    });
  }
};

if (typeof window !== 'undefined' && typeof document !== 'undefined' && document.getElementById('in-province')) {
  boot();
}
