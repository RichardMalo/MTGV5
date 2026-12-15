import { describe, expect, it } from 'vitest';
import { WLTH_DEFAULT_INPUTS } from '../../wealth/src/core/presets.js';
import { analyzeWealth } from '../../wealth/src/core/wealth.js';
import { wlthGetNiceTicks, wlthGetThemeColors } from '../../wealth/src/charts/chart-utils.js';
import { WLTH_INSIGHT_CHARTS, wlthComputeInsights } from '../../wealth/src/charts/insight-charts.js';

describe('TrueWealth Chart Utilities & Insight Definitions', () => {
  const analysis = analyzeWealth(WLTH_DEFAULT_INPUTS);
  const insights = wlthComputeInsights(analysis);

  it('generates clean monotonic nice ticks covering max value', () => {
    for (const maxVal of [100, 12_500, 480_000, 3_062_000, 28_500_000]) {
      const ticks = wlthGetNiceTicks(maxVal, 5);
      expect(ticks[0]).toBe(0);
      expect(ticks[ticks.length - 1]!).toBeGreaterThanOrEqual(maxVal);
      for (let i = 1; i < ticks.length; i++) {
        expect(ticks[i]!).toBeGreaterThan(ticks[i - 1]!);
      }
    }
  });

  it('provides complete light theme colors in non-DOM test runtime', () => {
    const colors = wlthGetThemeColors();
    expect(colors.isDark).toBe(false);
    expect(colors.growthColor).toMatch(/^#/);
    expect(colors.contribColor).toMatch(/^#/);
  });

  it('produces valid captions, tooltips, hit-testing, and apply actions for all 5 insight charts', () => {
    const dims = {
      width: 640,
      height: 264,
      padding: { top: 22, right: 20, bottom: 38, left: 66 },
      plotWidth: 554,
      plotHeight: 204
    };

    for (const [id, chart] of Object.entries(WLTH_INSIGHT_CHARTS)) {
      const caption = chart.caption(analysis, insights);
      expect(caption.length, `${id} caption`).toBeGreaterThan(15);

      const hitIdx = chart.hit(dims.padding.left + dims.plotWidth * 0.5, dims.padding.top + 60, dims, analysis, insights);
      expect(hitIdx, `${id} mid-canvas hit`).not.toBeNull();

      const tip = chart.tooltip(hitIdx!, analysis, insights);
      expect(tip, `${id} tooltip`).toContain('tip-header');
    }

    // Strategies click-to-apply returns a patch for non-current items
    const nonCurrentIdx = insights.strategies.findIndex((s) => !s.isCurrent && !s.isApplied);
    expect(nonCurrentIdx).toBeGreaterThanOrEqual(0);
    const stratAction = WLTH_INSIGHT_CHARTS.strategies.apply!(nonCurrentIdx, analysis, insights);
    expect(stratAction).not.toBeNull();
    expect(stratAction!.patch).toBeTruthy();

    // Contribution curve click-to-apply returns contribution patch for non-current index
    const otherContribIdx = insights.sweep!.points.findIndex((p) => !p.isCurrent);
    const contribAction = WLTH_INSIGHT_CHARTS.contribution.apply!(otherContribIdx, analysis, insights);
    expect(contribAction).not.toBeNull();
    expect(contribAction!.patch.contributionAmount).toBe(insights.sweep!.points[otherContribIdx]!.amount);
  });
});
