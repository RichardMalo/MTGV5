/**
 * True Stock Tracker — Formatting Utilities
 * High-horology tabular numerical formatting, compact market caps/volumes, dates, and CSV helpers.
 */

const stkMoney2Cache = new Map<string, Intl.NumberFormat>();
const stkMoney4Cache = new Map<string, Intl.NumberFormat>();
const stkMoney0Cache = new Map<string, Intl.NumberFormat>();

/** ISO 4217 currencies quoted to 3 minor decimal places (fils / baisa). */
const THREE_DECIMAL_CURRENCIES = new Set(['KWD', 'BHD', 'OMR']);

/** Returns the minor-unit divisor for sub-unit quote currencies (1000 for KWF, 100 for GBp/ZAc/ILA, else 1). */
export function subUnitDivisor(currency: string | null | undefined): number {
  const c = (currency || '').trim();
  if (c === 'KWF' || c === 'KWf') return 1000;
  if (c === 'GBp' || c === 'GBX' || c === 'ZAc' || c === 'ZAC' || c === 'ILA' || c === 'ILa') return 100;
  return 1;
}

export function isSubUnitCurrency(currency: string | null | undefined): boolean {
  return subUnitDivisor(currency) > 1;
}

export function majorCurrencyCode(currency: string | null | undefined): string {
  const c = (currency || '').trim();
  if (c === 'GBp' || c === 'GBX') return 'GBP';
  if (c === 'ZAc' || c === 'ZAC') return 'ZAR';
  if (c === 'ILA' || c === 'ILa') return 'ILS';
  if (c === 'KWF' || c === 'KWf') return 'KWD';
  return c && c.length === 3 ? c.toUpperCase() : 'USD';
}

export function currencySymbolPrefix(currency: string | null | undefined): string {
  const code = majorCurrencyCode(currency);
  switch (code) {
    case 'USD':
      return '$';
    case 'GBP':
      return '£';
    case 'EUR':
      return '€';
    case 'JPY':
    case 'CNY':
    case 'CNH':
      return '¥';
    case 'CAD':
      return 'CA$';
    case 'AUD':
      return 'A$';
    case 'NZD':
      return 'NZ$';
    case 'HKD':
      return 'HK$';
    case 'SGD':
      return 'S$';
    case 'TWD':
      return 'NT$';
    case 'MXN':
      return 'MX$';
    case 'BRL':
      return 'R$';
    case 'CHF':
      return 'CHF ';
    case 'INR':
      return '₹';
    case 'ILS':
      return '₪';
    case 'KRW':
      return '₩';
    case 'ZAR':
      return 'R';
    case 'SEK':
    case 'NOK':
    case 'DKK':
      return 'kr ';
    case 'PLN':
      return 'zł';
    default:
      return `${code} `;
  }
}

function normalizeDisplayCurrency(value: number, currency: string): { value: number; code: string } {
  const div = subUnitDivisor(currency);
  if (div > 1) {
    return { value: value / div, code: majorCurrencyCode(currency) };
  }
  return { value, code: majorCurrencyCode(currency) };
}

function stkGetMoneyFormatter(currency: string, decimals: 0 | 2 | 4): Intl.NumberFormat {
  const code = majorCurrencyCode(currency);
  const isThreeDec = THREE_DECIMAL_CURRENCIES.has(code);
  const minFrac = decimals === 0 ? 0 : isThreeDec ? 3 : 2;
  const maxFrac = decimals === 0 ? 0 : decimals === 2 && isThreeDec ? 3 : decimals;
  const cache = decimals === 0 ? stkMoney0Cache : decimals === 2 ? stkMoney2Cache : stkMoney4Cache;
  let fmt = cache.get(code);
  if (!fmt) {
    try {
      fmt = new Intl.NumberFormat('en-US', {
        style: 'currency',
        currency: code,
        minimumFractionDigits: minFrac,
        maximumFractionDigits: maxFrac
      });
    } catch {
      fmt = new Intl.NumberFormat('en-US', {
        style: 'currency',
        currency: 'USD',
        minimumFractionDigits: decimals === 4 ? 2 : decimals,
        maximumFractionDigits: decimals
      });
    }
    cache.set(code, fmt);
  }
  return fmt;
}

export function stkFormatMoney(value: number, currency = 'USD', decimals: 0 | 2 | 4 = 2): string {
  if (!Number.isFinite(value)) return '—';
  const norm = normalizeDisplayCurrency(value, currency);
  const effectiveDec = decimals === 2 && THREE_DECIMAL_CURRENCIES.has(norm.code) ? 3 : decimals;
  const threshold = Math.pow(10, -effectiveDec) / 2;
  const clean = Math.abs(norm.value) < threshold ? 0 : norm.value;
  return stkGetMoneyFormatter(norm.code, decimals).format(clean);
}

export function stkFormatSignedMoney(value: number, currency = 'USD'): string {
  if (!Number.isFinite(value)) return '—';
  const norm = normalizeDisplayCurrency(value, currency);
  const threshold = THREE_DECIMAL_CURRENCIES.has(norm.code) ? 0.0005 : 0.005;
  const clean = Math.abs(norm.value) < threshold ? 0 : norm.value;
  const sign = clean > 0 ? '+' : clean < 0 ? '−' : '';
  return `${sign}${stkFormatMoney(Math.abs(clean), norm.code, 2)}`;
}

export function formatPrice(value: number | null | undefined, currency = 'USD'): string {
  if (value === null || value === undefined || !Number.isFinite(value) || value <= 0) return '—';
  const norm = normalizeDisplayCurrency(value, currency);
  if (norm.value < 1) {
    return stkGetMoneyFormatter(norm.code, 4).format(norm.value);
  }
  return stkGetMoneyFormatter(norm.code, 2).format(norm.value);
}

export function formatAvgCost(value: number | null | undefined, currency = 'USD'): string {
  if (value === null || value === undefined || !Number.isFinite(value) || value <= 0) return '—';
  const norm = normalizeDisplayCurrency(value, currency);
  // Show up to 4 decimals when fractional cents exist (like brokerage avg cost), else 2 decimals
  const rounded2 = Math.round(norm.value * 100) / 100;
  const hasExtraPrecision = Math.abs(norm.value - rounded2) > 0.0005;
  return stkGetMoneyFormatter(norm.code, hasExtraPrecision ? 4 : 2).format(norm.value);
}

export function formatSignedPercent(value: number | null | undefined, digits = 2): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return '—';
  const threshold = Math.pow(10, -digits) / 2;
  const clean = Math.abs(value) < threshold ? 0 : value;
  const sign = clean > 0 ? '+' : clean < 0 ? '−' : '';
  return `${sign}${Math.abs(clean).toFixed(digits)}%`;
}

export function formatPercent(value: number | null | undefined, digits = 2): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return '—';
  const threshold = Math.pow(10, -digits) / 2;
  const clean = Math.abs(value) < threshold ? 0 : value;
  return `${clean.toFixed(digits)}%`;
}

export function formatShares(shares: number): string {
  if (!Number.isFinite(shares)) return '0';
  if (Math.abs(shares - Math.round(shares)) < 1e-6) {
    return Math.round(shares).toLocaleString('en-US');
  }
  return shares.toLocaleString('en-US', {
    minimumFractionDigits: 0,
    maximumFractionDigits: 4
  });
}

export function formatWithCurrencyCode(formatted: string, currency = 'USD'): string {
  const code = majorCurrencyCode(currency);
  // Only bare "$" (USD) is ambiguous across regions; CA$, A$, NZ$, HK$, £, €, ¥, CHF, etc. already identify the currency.
  return code === 'USD' ? `${formatted} USD` : formatted;
}

export function addQuickShareQty(current: number, delta: number): number {
  const base = Number.isFinite(current) && current > 0 ? current : 0;
  const inc = Number.isFinite(delta) ? delta : 0;
  return Math.round((base + inc) * 1e6) / 1e6;
}

export function formatCompactNumber(value: number | null | undefined): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return '—';
  const abs = Math.abs(value);
  const sign = value < 0 ? '−' : '';
  if (abs >= 999.995e9) return `${sign}${(abs / 1e12).toFixed(2)}T`;
  if (abs >= 999.995e6) return `${sign}${(abs / 1e9).toFixed(2)}B`;
  if (abs >= 999.95e3) return `${sign}${(abs / 1e6).toFixed(2)}M`;
  if (abs >= 1e3) return `${sign}${(abs / 1e3).toFixed(1)}K`;
  return `${sign}${abs.toLocaleString('en-US', { maximumFractionDigits: 0 })}`;
}

export function stkFormatCompactMoney(value: number | null | undefined, currency = 'USD'): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return '—';
  const norm = normalizeDisplayCurrency(value, currency);
  const sym = currencySymbolPrefix(norm.code);
  const abs = Math.abs(norm.value);
  if (abs < 0.5) return `${sym}0`;
  const sign = norm.value < 0 ? '−' : '';
  if (abs >= 999.995e9) return `${sign}${sym}${(abs / 1e12).toFixed(2)}T`;
  if (abs >= 999.995e6) return `${sign}${sym}${(abs / 1e9).toFixed(2)}B`;
  if (abs >= 999.95e3) return `${sign}${sym}${(abs / 1e6).toFixed(2)}M`;
  if (abs >= 999.5) return `${sign}${sym}${(abs / 1e3).toFixed(1)}K`;
  return `${sign}${sym}${abs.toFixed(0)}`;
}

export function formatMarketTimestamp(epochSecondsOrMs: number | null | undefined): string {
  if (!epochSecondsOrMs || !Number.isFinite(epochSecondsOrMs)) return '';
  const ms = epochSecondsOrMs < 1e12 ? epochSecondsOrMs * 1000 : epochSecondsOrMs;
  const d = new Date(ms);
  return d.toLocaleString('en-US', {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
    second: '2-digit'
  });
}

export function formatTimeShort(epochMs: number): string {
  const d = new Date(epochMs);
  return d.toLocaleTimeString('en-US', {
    hour: 'numeric',
    minute: '2-digit',
    second: '2-digit'
  });
}

/** Supported ISO 4217 currency codes recognized by input parsers (matches STK_FALLBACK_TO_USD_FX + CAD). */
export const STK_ISO_CURRENCY_CODE_RE =
  /(?:CAD|USD|GBP|EUR|AUD|NZD|CHF|HKD|JPY|INR|MXN|CNY|CNH|ZAR|ILS|NOK|SEK|DKK|PLN|KRW|BRL|TWD|SGD|SAR|IDR|MYR|THB|PHP|TRY|CZK|HUF|CLP|COP|PEN|AED|QAR|KWD|BHD|OMR|ARS|RON|BGN|ISK|VND|EGP|PKR|NGN|MAD|KZT)/gi;

/**
 * Normalizes unambiguous European / French-Canadian decimal-comma numeric strings
 * (e.g. "1.250,50 €", "500 000,50 €", "12,50 €", "12,50", "1,234 KWD" -> dot decimal where unambiguous)
 * without corrupting standard English thousands separators (e.g. "1,250" or "75,000").
 */
export function normalizeStkDecimalComma(raw: string): string {
  const s = raw.trim();
  // Dot-grouped European format (e.g. "1.250,50 €" or "500.000,50")
  if (/\d\.\d{3},\d{1,4}(?:\s*[^0-9.,]*)?$/.test(s)) {
    const lastComma = s.lastIndexOf(',');
    return `${s.slice(0, lastComma).replace(/\./g, '')}.${s.slice(lastComma + 1)}`;
  }
  if (s.includes('.')) return s;
  // Space-grouped French-Canadian/European ("500 000,50 €") or explicit trailing currency symbol ("12,50 €")
  if (
    /\d[\s\u00A0\u202F]\d{3},\d{1,4}(?:\s*[^0-9.,]*)?$/.test(s) ||
    /,\d{1,2}\s*[$£€¥₹₪₩]\s*$/.test(s)
  ) {
    const lastComma = s.lastIndexOf(',');
    return `${s.slice(0, lastComma)}.${s.slice(lastComma + 1)}`;
  }
  return s;
}

export function parseNumericInput(raw: string): number {
  const normalized = normalizeStkDecimalComma(raw);
  const cleaned = normalized
    .trim()
    .replace(/−/g, '-')
    .replace(STK_ISO_CURRENCY_CODE_RE, '')
    .replace(/(?:CA|US|AU|NZ|HK|MX|CN|SG|BR|NT|A|C|S|R)?[$£€¥₹₪₩]/gi, '')
    .replace(/^(?:R|kr\.?|zł|Rs\.?)\s*(?=[-+]?\d|\.)/i, '')
    .replace(/[%,\s]/g, '');
  if (!cleaned) return NaN;
  const num = Number(cleaned);
  return Number.isFinite(num) ? num : NaN;
}

export function stkEscapeHtml(str: string): string {
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function csvEscape(value: string | number | null | undefined): string {
  if (value === null || value === undefined) return '';
  const str = String(value);
  // Neutralize spreadsheet formula triggers on non-numeric text cells (Excel / Sheets / LibreOffice),
  // including formulas preceded by leading spaces or control whitespace.
  const isNumericString = /^-?\d+(?:\.\d+)?$/.test(str);
  const safe =
    typeof value === 'string' && !isNumericString && (/^\s*[=+\-@]/.test(str) || /^[\t\r\n]/.test(str))
      ? `'${str}`
      : str;
  if (/[",\n\r]/.test(safe)) {
    return `"${safe.replace(/"/g, '""')}"`;
  }
  return safe;
}

const STK_FLAG_SVGS: Record<string, string> = {
  US: `<svg class="flag-svg" viewBox="0 0 21 15" aria-hidden="true"><rect width="21" height="15" fill="#fff"/><g fill="#b22234"><rect y="0" width="21" height="1.15"/><rect y="2.31" width="21" height="1.15"/><rect y="4.62" width="21" height="1.15"/><rect y="6.92" width="21" height="1.15"/><rect y="9.23" width="21" height="1.15"/><rect y="11.54" width="21" height="1.15"/><rect y="13.85" width="21" height="1.15"/></g><rect width="9" height="8.08" fill="#3c3b6e"/><g fill="#fff"><circle cx="2" cy="1.7" r=".55"/><circle cx="4.5" cy="1.7" r=".55"/><circle cx="7" cy="1.7" r=".55"/><circle cx="3.25" cy="3.2" r=".55"/><circle cx="5.75" cy="3.2" r=".55"/><circle cx="2" cy="4.7" r=".55"/><circle cx="4.5" cy="4.7" r=".55"/><circle cx="7" cy="4.7" r=".55"/><circle cx="3.25" cy="6.2" r=".55"/><circle cx="5.75" cy="6.2" r=".55"/></g></svg>`,
  CA: `<svg class="flag-svg" viewBox="0 0 21 15" aria-hidden="true"><rect width="21" height="15" fill="#fff"/><rect width="5.2" height="15" fill="#d80621"/><rect x="15.8" width="5.2" height="15" fill="#d80621"/><path d="M10.5 3.1l.9 2.3 1.7-.7-.6 2.1 1.7.4-.9 1.3.4 1-2-.2.2 2.4h-2.8l.2-2.4-2 .2.4-1-.9-1.3 1.7-.4-.6-2.1 1.7.7z" fill="#d80621"/></svg>`,
  GB: `<svg class="flag-svg" viewBox="0 0 21 15" aria-hidden="true"><rect width="21" height="15" fill="#012169"/><path d="M0 0l21 15M21 0L0 15" stroke="#fff" stroke-width="3"/><path d="M0 0l21 15M21 0L0 15" stroke="#c8102e" stroke-width="1.4"/><path d="M10.5 0v15M0 7.5h21" stroke="#fff" stroke-width="4.4"/><path d="M10.5 0v15M0 7.5h21" stroke="#c8102e" stroke-width="2.4"/></svg>`,
  AU: `<svg class="flag-svg" viewBox="0 0 21 15" aria-hidden="true"><rect width="21" height="15" fill="#012169"/><path d="M0 0l10 7.5M10 0L0 7.5" stroke="#fff" stroke-width="1.5"/><path d="M5 0v7.5M0 3.75h10" stroke="#fff" stroke-width="2.2"/><path d="M5 0v7.5M0 3.75h10" stroke="#c8102e" stroke-width="1.2"/><g fill="#fff"><circle cx="5" cy="11.2" r="1.2"/><circle cx="15.5" cy="4" r=".8"/><circle cx="17.8" cy="7.2" r=".8"/><circle cx="15.2" cy="11.5" r=".9"/><circle cx="13.2" cy="7.8" r=".7"/></g></svg>`,
  CH: `<svg class="flag-svg" viewBox="0 0 21 15" aria-hidden="true"><rect width="21" height="15" fill="#d52b1e"/><rect x="9" y="3" width="3" height="9" fill="#fff"/><rect x="6" y="6" width="9" height="3" fill="#fff"/></svg>`,
  DE: `<svg class="flag-svg" viewBox="0 0 21 15" aria-hidden="true"><rect width="21" height="5" fill="#111"/><rect y="5" width="21" height="5" fill="#dd0000"/><rect y="10" width="21" height="5" fill="#ffce00"/></svg>`,
  FR: `<svg class="flag-svg" viewBox="0 0 21 15" aria-hidden="true"><rect width="7" height="15" fill="#002395"/><rect x="7" width="7" height="15" fill="#fff"/><rect x="14" width="7" height="15" fill="#ed2939"/></svg>`,
  JP: `<svg class="flag-svg" viewBox="0 0 21 15" aria-hidden="true"><rect width="21" height="15" fill="#fff"/><circle cx="10.5" cy="7.5" r="4.2" fill="#bc002d"/></svg>`,
  NL: `<svg class="flag-svg" viewBox="0 0 21 15" aria-hidden="true"><rect width="21" height="5" fill="#ae1c28"/><rect y="5" width="21" height="5" fill="#fff"/><rect y="10" width="21" height="5" fill="#21468b"/></svg>`,
  TW: `<svg class="flag-svg" viewBox="0 0 21 15" aria-hidden="true"><rect width="21" height="15" fill="#fe0000"/><rect width="10.5" height="7.5" fill="#000095"/><circle cx="5.25" cy="3.75" r="2.1" fill="#fff"/></svg>`,
  DK: `<svg class="flag-svg" viewBox="0 0 21 15" aria-hidden="true"><rect width="21" height="15" fill="#c60c30"/><rect x="6.5" width="2.4" height="15" fill="#fff"/><rect y="6.3" width="21" height="2.4" fill="#fff"/></svg>`,
  SE: `<svg class="flag-svg" viewBox="0 0 21 15" aria-hidden="true"><rect width="21" height="15" fill="#006aa7"/><rect x="6.2" width="2.5" height="15" fill="#fecc00"/><rect y="6.2" width="21" height="2.5" fill="#fecc00"/></svg>`,
  CN: `<svg class="flag-svg" viewBox="0 0 21 15" aria-hidden="true"><rect width="21" height="15" fill="#de2910"/><circle cx="4.5" cy="4.2" r="1.7" fill="#ffde00"/><circle cx="8" cy="2.2" r=".55" fill="#ffde00"/><circle cx="9.2" cy="4" r=".55" fill="#ffde00"/><circle cx="8.6" cy="6" r=".55" fill="#ffde00"/></svg>`,
  BR: `<svg class="flag-svg" viewBox="0 0 21 15" aria-hidden="true"><rect width="21" height="15" fill="#009c3b"/><polygon points="10.5,2 19,7.5 10.5,13 2,7.5" fill="#ffdf00"/><circle cx="10.5" cy="7.5" r="3" fill="#002776"/></svg>`,
  SG: `<svg class="flag-svg" viewBox="0 0 21 15" aria-hidden="true"><rect width="21" height="7.5" fill="#ef3340"/><rect y="7.5" width="21" height="7.5" fill="#fff"/><circle cx="5" cy="3.8" r="2.2" fill="#fff"/><circle cx="5.8" cy="3.8" r="1.8" fill="#ef3340"/></svg>`,
  IE: `<svg class="flag-svg" viewBox="0 0 21 15" aria-hidden="true"><rect width="7" height="15" fill="#169b62"/><rect x="7" width="7" height="15" fill="#fff"/><rect x="14" width="7" height="15" fill="#ff883e"/></svg>`,
  KR: `<svg class="flag-svg" viewBox="0 0 21 15" aria-hidden="true"><rect width="21" height="15" fill="#fff"/><path d="M10.5 4.2a3.3 3.3 0 0 1 0 6.6z" fill="#cd2e3a"/><path d="M10.5 10.8a3.3 3.3 0 0 1 0-6.6z" fill="#0047a0"/></svg>`,
  UY: `<svg class="flag-svg" viewBox="0 0 21 15" aria-hidden="true"><rect width="21" height="15" fill="#fff"/><g fill="#0038a8"><rect y="2" width="21" height="1.6"/><rect y="5.5" width="21" height="1.6"/><rect y="9" width="21" height="1.6"/><rect y="12.4" width="21" height="1.6"/></g><rect width="8" height="7.5" fill="#fff"/><circle cx="4" cy="3.8" r="2" fill="#fcd116"/></svg>`
};

export function countryFlag(countryCode: string | undefined): string {
  const code = (countryCode || 'US').toUpperCase();
  return STK_FLAG_SVGS[code] ?? `<span class="flag-code">${stkEscapeHtml(code)}</span>`;
}
