import { describe, expect, it } from 'vitest';
import {
  evaluatePeBubble,
  getIndustryPeBenchmark,
  getPeSpectrumPercent
} from '../../stocks/src/core/pe-valuation.js';

function parseRgbChannels(rgbaStr: string): [number, number, number] {
  const m = rgbaStr.match(/rgba?\((\d+),\s*(\d+),\s*(\d+)/);
  if (!m) throw new Error(`Invalid color string: ${rgbaStr}`);
  return [Number(m[1]), Number(m[2]), Number(m[3])];
}

describe('Industry-Relative P/E Valuation & Bubble Colors', () => {
  it('resolves specific sub-industry benchmarks before falling back to sector', () => {
    expect(getIndustryPeBenchmark('Information Technology', 'Semiconductors').pe).toBe(32);
    expect(getIndustryPeBenchmark('Energy', 'Integrated Oil & Gas').pe).toBe(12.5);
    expect(getIndustryPeBenchmark('Financials', 'Diversified Banks').pe).toBe(13);
    expect(getIndustryPeBenchmark('Health Care', 'Pharmaceuticals').pe).toBe(19);
    expect(getIndustryPeBenchmark('Utilities', 'Electric Utilities').pe).toBe(19);
  });

  it('colors low P/E emerald green, average P/E neutral gray, and high P/E crimson red', () => {
    // Semiconductors benchmark = 32
    const low = evaluatePeBubble(14, 'Information Technology', 'Semiconductors', false);
    const below = evaluatePeBubble(24, 'Information Technology', 'Semiconductors', false);
    const avg = evaluatePeBubble(32, 'Information Technology', 'Semiconductors', false);
    const above = evaluatePeBubble(42, 'Information Technology', 'Semiconductors', false);
    const high = evaluatePeBubble(70, 'Information Technology', 'Semiconductors', false);

    expect(low.tier).toBe('low');
    expect(below.tier).toBe('below');
    expect(avg.tier).toBe('average');
    expect(above.tier).toBe('above');
    expect(high.tier).toBe('high');

    // Verify smooth monotonic channel progression in light theme
    const [lowR, lowG] = parseRgbChannels(low.bgColor);
    const [belowR, belowG] = parseRgbChannels(below.bgColor);
    const [avgR, avgG] = parseRgbChannels(avg.bgColor);
    const [aboveR, aboveG] = parseRgbChannels(above.bgColor);
    const [highR, highG] = parseRgbChannels(high.bgColor);

    // Green dominates at low P/E and fades smoothly toward gray at average
    expect(lowG).toBeGreaterThan(lowR);
    expect(belowG - belowR).toBeGreaterThan(avgG - avgR);
    expect(lowG - lowR).toBeGreaterThan(belowG - belowR);

    // Red dominates at high P/E and fades smoothly toward gray at average
    expect(highR).toBeGreaterThan(highG);
    expect(aboveR - aboveG).toBeGreaterThan(avgR - avgG);
    expect(highR - highG).toBeGreaterThan(aboveR - aboveG);
  });

  it('formats P/E bubble label cleanly (e.g. P/E 2.7) and handles N/A gracefully', () => {
    const cheap = evaluatePeBubble(2.7, 'Energy', 'Integrated Oil & Gas', false);
    expect(cheap.label).toBe('P/E 2.7');
    expect(cheap.tier).toBe('low');

    const na = evaluatePeBubble(null, 'Information Technology', 'Software', true);
    expect(na.label).toBe('P/E —');
    expect(na.tier).toBe('na');

    const neg = evaluatePeBubble(-12.4, 'Health Care', 'Biotechnology', false);
    expect(neg.tier).toBe('na');
  });

  it('maps P/E spectrum bar position symmetrically around 50%', () => {
    expect(getPeSpectrumPercent(20, 20)).toBe(50);
    expect(getPeSpectrumPercent(10, 20)).toBeLessThan(15);
    expect(getPeSpectrumPercent(40, 20)).toBeGreaterThan(85);
    expect(getPeSpectrumPercent(null, 20)).toBe(50);
  });

  it('classifies REITs, Capital Markets, Industrial Machinery, Distributors, and ETFs without keyword shadowing', () => {
    // Telecom Tower REITs & Hotel REITs -> Real Estate & REITs (28x), NOT Telecom (14x) or Hospitality (24x)
    expect(getIndustryPeBenchmark('Real Estate', 'Telecom Tower REITs')).toEqual({ pe: 28, label: 'Real Estate & REITs' });
    expect(getIndustryPeBenchmark('Real Estate', 'Hotel & Resort REITs')).toEqual({ pe: 28, label: 'Real Estate & REITs' });

    // Investment Banking & Asset Management/Custody Banks -> Capital Markets (18x), NOT Banking (13x)
    expect(getIndustryPeBenchmark('Financials', 'Investment Banking & Brokerage')).toEqual({ pe: 18, label: 'Capital Markets' });
    expect(getIndustryPeBenchmark('Financials', 'Asset Management & Custody Banks')).toEqual({ pe: 18, label: 'Capital Markets' });

    // Non-healthcare Distributors -> NOT Health Care Services
    expect(getIndustryPeBenchmark('Information Technology', 'Technology Distributors').label).toBe('Tech Hardware');
    expect(getIndustryPeBenchmark('Industrials', 'Trading Companies & Distributors').label).toBe('Industrials');
    expect(getIndustryPeBenchmark('Consumer Staples', 'Food Distributors').label).toBe('Food & Grocery');

    // Agricultural & Farm Machinery (DE) -> Industrials (24x), NOT Food & Grocery
    expect(getIndustryPeBenchmark('Industrials', 'Agricultural & Farm Machinery')).toEqual({ pe: 24, label: 'Industrials' });

    // ETF sub-types & sector ETFs (must not be shadowed by generic 23x ETF catch-all)
    expect(getIndustryPeBenchmark('ETF', 'Canadian Banks ETF').pe).toBe(13);
    expect(getIndustryPeBenchmark('ETF', 'Fixed Income ETF').label).toBe('Fixed Income / Cash ETF');
    expect(getIndustryPeBenchmark('ETF', 'Balanced Growth ETF').label).toBe('Balanced ETF');
    expect(getIndustryPeBenchmark('ETF', 'Energy Sector ETF').pe).toBe(13);
    expect(getIndustryPeBenchmark('ETF', 'Financials Sector ETF').pe).toBe(15);
    expect(getIndustryPeBenchmark('ETF', 'Real Estate ETF').pe).toBe(28);
    expect(getIndustryPeBenchmark('ETF', 'Utilities Sector ETF').pe).toBe(19);
  });
});
