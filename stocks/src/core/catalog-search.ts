/**
 * True Stock Tracker — North American Instant Pre-Fill Autocomplete Search Engine
 * Searches all 810+ built-in US (S&P 500) & Canadian (S&P/TSX 60, TSX Composite, Dual-Listed NYSE/NASDAQ,
 * and US/CA ETFs) listings in <1ms, and seamlessly merges live Yahoo Finance search hits for global coverage.
 */

import type { SearchSuggestion } from './types.js';
import { STK_STOCK_CATALOG } from '../data/stock-catalog.js';

interface ScoredEntry {
  score: number;
  suggestion: SearchSuggestion;
}

/**
 * Instant local search across the 810+ built-in North American (US + Canada) & ADR catalog.
 * Preserves exchange suffixes (e.g. `T.TO`, `RY.TO`, `VFV.TO`) while also normalizing US class-share dots (`BRK.B` -> `BRK-B`).
 */
export function searchLocalCatalog(
  rawQuery: string,
  heldSymbols: ReadonlySet<string>,
  limit = 14
): SearchSuggestion[] {
  const q = rawQuery.trim();
  const qUpper = q.toUpperCase();
  // Only normalize class-share dots (e.g. BRK.B -> BRK-B) when NOT typing a Canadian/international exchange suffix
  const hasExchangeDot =
    /\.(TO|V|NE|CN|L|AX|DE|PA|AS|SW|T|HK|NZ|CO|ST|OL|MI|MC|NS|BO|TW|TWO|SA|JO|TA|KS|KQ|SI|MX|SS|SZ|WA|BR|HE|VI|KW|SR|JK)$/i.test(
      qUpper
    );
  const qNorm = hasExchangeDot ? qUpper : qUpper.replace(/\./g, '-');
  const qLower = q.toLowerCase();

  // When query is empty, show curated North American favorites (US + Canadian leaders)
  if (!q) {
    const popular = [
      'AAPL',
      'MSFT',
      'NVDA',
      'GOOGL',
      'AMZN',
      'RY.TO',
      'TD.TO',
      'SHOP.TO',
      'T.TO',
      'TU',
      'ENB.TO',
      'VFV.TO',
      'XEQT.TO',
      'VOO'
    ];
    const bySym = new Map(STK_STOCK_CATALOG.map((c) => [c.symbol, c]));
    return popular
      .map((sym) => bySym.get(sym))
      .filter((c): c is NonNullable<typeof c> => Boolean(c))
      .slice(0, limit)
      .map((item) => ({
        ...item,
        source: 'catalog' as const,
        inPortfolio: heldSymbols.has(item.symbol)
      }));
  }

  const scored: ScoredEntry[] = [];

  for (const item of STK_STOCK_CATALOG) {
    const sym = item.symbol;
    const symNoSuffix = sym.replace(/\.(TO|V|NE|CN)$/, '');
    const symDot = sym.replace(/-/g, '.');
    const dual = item.dualSymbol || '';
    const nameLower = item.name.toLowerCase();
    const sectorLower = item.sector.toLowerCase();
    const industryLower = item.industry.toLowerCase();
    const exchLower = (item.exchange || '').toLowerCase();

    let score = 0;

    if (sym === qUpper || sym === qNorm || symDot === qUpper) {
      score = 1300;
    } else if (dual && (dual === qUpper || dual === qNorm)) {
      // Typing "TU" also surfaces "T.TO" right beside it, and typing "T.TO" surfaces "TU"!
      score = 1120;
    } else if (symNoSuffix === qUpper && item.isTsx) {
      // Typing "RY" or "ENB" or "VFV" surfaces both RY (NYSE) and RY.TO (TSX) at the top
      score = 1080;
    } else if (sym.startsWith(qUpper) || sym.startsWith(qNorm) || symDot.startsWith(qUpper)) {
      score = 920 - sym.length * 4;
    } else if (nameLower.startsWith(qLower)) {
      score = 740;
    } else if (
      nameLower.includes(` ${qLower}`) ||
      nameLower.includes(`-${qLower}`) ||
      nameLower.includes(`(${qLower}`)
    ) {
      score = 560;
    } else if (sym.includes(qUpper) || sym.includes(qNorm)) {
      score = 420;
    } else if (nameLower.includes(qLower)) {
      score = 320;
    } else if (
      (qLower === 'tsx' || qLower === 'canada' || qLower === 'canadian' || qLower === 'cad') &&
      (item.country === 'CA' || item.isTsx)
    ) {
      score = item.isTsx ? 280 : 240;
    } else if (exchLower && exchLower === qLower) {
      score = 220;
    } else if (industryLower.includes(qLower) || sectorLower.includes(qLower)) {
      score = 160;
    }

    if (score > 0) {
      if (item.isSp500) score += 20;
      if (item.isTsx) score += 16;
      if (heldSymbols.has(sym)) score += 10;
      scored.push({
        score,
        suggestion: {
          ...item,
          source: 'catalog',
          inPortfolio: heldSymbols.has(sym)
        }
      });
    }
  }

  scored.sort((a, b) => b.score - a.score || a.suggestion.symbol.localeCompare(b.suggestion.symbol));
  return scored.slice(0, limit).map((s) => s.suggestion);
}

/**
 * Merges instant local matches with asynchronous remote search hits without duplicates.
 * When `query` is provided, exact ticker matches from remote feeds are promoted ahead of weaker
 * local substring/sector matches so pressing Enter/Tab selects the exact requested ticker.
 */
export function mergeSearchSuggestions(
  local: readonly SearchSuggestion[],
  remote: readonly SearchSuggestion[],
  limit = 16,
  query?: string
): SearchSuggestion[] {
  const seen = new Set<string>();
  const exactRemote: SearchSuggestion[] = [];
  const otherRemote: SearchSuggestion[] = [];
  const normQ = (query || '').trim().toUpperCase();
  const normBaseQ = normQ.replace(
    /\.(TO|V|NE|CN|L|AX|DE|PA|AS|SW|T|HK|KS|KQ|SI|NZ|CO|ST|OL|MI|MC|NS|BO|TW|TWO|SA|JO|TA|MX|SS|SZ|WA|BR|HE|VI|KW|SR|JK)$/i,
    ''
  );

  const localExactSymbols = new Set<string>();
  if (normQ) {
    for (const item of local) {
      const sym = item.symbol.toUpperCase();
      if (sym === normQ || sym.replace(/\.(TO|V|NE|CN)$/i, '') === normBaseQ) {
        localExactSymbols.add(sym);
      }
    }
  }

  for (const item of remote) {
    const sym = item.symbol.toUpperCase();
    const symBase = sym.replace(/\.(TO|V|NE|CN)$/i, '');
    if (normQ && (sym === normQ || (normBaseQ.length >= 1 && symBase === normBaseQ && !localExactSymbols.has(sym)))) {
      exactRemote.push(item);
    } else {
      otherRemote.push(item);
    }
  }

  const merged: SearchSuggestion[] = [];
  const pushUnique = (item: SearchSuggestion) => {
    const sym = item.symbol.toUpperCase();
    if (!seen.has(sym)) {
      seen.add(sym);
      merged.push(item);
    }
  };

  // Preserve exact local ticker matches at the very top, then exact remote ticker matches, then remaining local, then remote
  for (const item of local) {
    if (localExactSymbols.has(item.symbol.toUpperCase())) pushUnique(item);
  }
  for (const item of exactRemote) pushUnique(item);
  for (const item of local) pushUnique(item);
  for (const item of otherRemote) pushUnique(item);

  return merged.slice(0, limit);
}

/**
 * Returns the inline ghost pre-fill hint (e.g. typing "T.T" suggests "T.TO — TELUS Corp. (TSX · CAD)")
 */
export function getInlinePrefillHint(
  query: string,
  topSuggestion: SearchSuggestion | undefined
): string {
  const q = query.trim();
  if (!q || !topSuggestion) return '';
  const tag = topSuggestion.exchange
    ? ` (${topSuggestion.exchange}${topSuggestion.currency ? ` · ${topSuggestion.currency}` : ''})`
    : '';
  return `${topSuggestion.symbol} — ${topSuggestion.name}${tag}`;
}
