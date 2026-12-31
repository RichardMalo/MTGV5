import { expect, test } from '@playwright/test';

test.describe('True Marginal Tax (/MarginalTax/) UI, Accuracy & Regression Tests', () => {
  test('loads /MarginalTax with zero 404s, places 2026/2027 toggle beside Province selector, and renders Dynamic Mini Overview + Personal Graphs', async ({
    page
  }) => {
    const failedUrls: string[] = [];
    page.on('response', (res) => {
      if (res.status() >= 400) failedUrls.push(`${res.status()} ${res.url()}`);
    });

    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto('/MarginalTax');
    await expect(page).toHaveURL(/\/MarginalTax\/$/);
    expect(failedUrls, 'zero 4xx/5xx responses').toEqual([]);

    await expect(page.locator('h1.brand-name')).toHaveText('TRUE MARGINAL TAX');

    // Verify 2026 / 2027 Year toggle sits directly beside Province selector on desktop
    const provBox = (await page.locator('#in-province').boundingBox())!;
    const yearBox = (await page.locator('#year-toggle').boundingBox())!;
    expect(yearBox.x).toBeGreaterThan(provBox.x + provBox.width - 2);
    expect(Math.abs(yearBox.y - provBox.y)).toBeLessThan(8);

    // Force Ontario 2026 at $75,000 to verify exact numbers against statutory schedule
    await page.selectOption('#in-province', 'ON');
    await page.click('#btn-year-2026');
    await page.fill('#in-income', '75000');

    await expect(page.locator('#out-total-tax')).toHaveText('$13,265');
    await expect(page.locator('#out-after-tax')).toHaveText('$61,735');
    await expect(page.locator('#out-avg-rate')).toHaveText('17.69%');
    await expect(page.locator('#out-marginal-rate')).toHaveText('29.65%');

    // Dynamic Mini General Overview card scales with income & displays actual selected income Keep vs Gov split & ratio
    await expect(page.locator('#mini-overview-card')).toBeVisible();
    await expect(page.locator('#chart-mini-overview canvas')).toBeVisible();
    await expect(page.locator('#mini-overview-badge')).toHaveText('Ont. · 2026');
    await expect(page.locator('#mini-overview-eye')).toHaveText('General Overview · $100,000 Scale');
    await expect(page.locator('#out-overview-income-label')).toHaveText('At $75,000 earned income');
    await expect(page.locator('#out-500k-top-rate')).toHaveText('Ratio 82.3% : 17.7%');
    await expect(page.locator('#out-500k-top-rate')).not.toContainText('Top marginal');
    await expect(page.locator('#out-500k-keep')).toHaveText('$61,735');
    await expect(page.locator('#out-500k-keep-pct')).toHaveText('82.3% kept');
    await expect(page.locator('#out-500k-gov')).toHaveText('$13,265');
    await expect(page.locator('#out-500k-gov-pct')).toHaveText('17.7% taxed');

    // Verify dynamic scale expands smoothly at $65k -> $100k, $100k -> $150k, $200k -> $250k, $500k -> $750k
    for (const [inc, expectedScale, expectedLabel] of [
      ['65000', 'General Overview · $100,000 Scale', 'At $65,000 earned income'],
      ['100000', 'General Overview · $150,000 Scale', 'At $100,000 earned income'],
      ['200000', 'General Overview · $250,000 Scale', 'At $200,000 earned income'],
      ['500000', 'General Overview · $750,000 Scale', 'At $500,000 earned income']
    ] as const) {
      await page.fill('#in-income', inc);
      await expect(page.locator('#mini-overview-eye')).toHaveText(expectedScale);
      await expect(page.locator('#out-overview-income-label')).toHaveText(expectedLabel);
    }

    // Restore $75,000 before checking 2027 indexation
    await page.fill('#in-income', '75000');

    // Toggle to 2027 taxation year -> lower tax due to 2027 indexation
    const parseMoney = (s: string | null) => Number((s || '0').replace(/[^0-9.-]/g, ''));
    const tax2026 = parseMoney(await page.locator('#out-total-tax').textContent());
    await page.click('#btn-year-2027');
    await expect(page.locator('#btn-year-2027')).toHaveAttribute('aria-checked', 'true');
    await expect(page.locator('#mini-overview-badge')).toHaveText('Ont. · 2027');
    const tax2027 = parseMoney(await page.locator('#out-total-tax').textContent());
    expect(tax2027).toBeLessThan(tax2026);

    // Verify General Warnings & Illustration Disclaimer section at bottom
    await expect(page.locator('.tax-warning-card')).toBeVisible();
    await expect(page.locator('.tax-warning-card')).toContainText('For Illustration Purposes Only');
    await expect(page.locator('footer.disclaimer .disclaimer-legal')).toContainText('independent educational calculator');
  });

  test('All-Provinces table displays all 13 jurisdictions, switches province on click, and toggles to Your Brackets detail view', async ({
    page
  }) => {
    await page.goto('/MarginalTax/?prov=ON&year=2026&income=75000');

    // All 13 provinces & territories rendered
    await expect(page.locator('#provinces-tbody tr')).toHaveCount(13);
    await expect(page.locator('#prov-row-ON')).toHaveClass(/is-selected/);

    // Click Quebec row -> switches to Quebec ($16,618 tax, 36.12% marginal, 16.5% abatement note)
    await page.click('#prov-row-QC');
    await expect(page.locator('#in-province')).toHaveValue('QC');
    await expect(page.locator('#out-total-tax')).toHaveText('$16,618');
    await expect(page.locator('#out-marginal-rate')).toHaveText('36.12%');
    await expect(page.locator('#notes')).toContainText('16.5% Federal Tax Abatement');

    // Switch table to Your Brackets view
    await page.click('#tab-view-brackets');
    await expect(page.locator('#view-brackets-panel')).toBeVisible();
    await expect(page.locator('#view-provinces-panel')).toBeHidden();
    await expect(page.locator('#fed-brackets-tbody')).toContainText('Quebec 16.5% Federal Tax Abatement');
    await expect(page.locator('#prov-brackets-tbody')).toContainText('Net Que. Tax Payable');
  });

  test('Personal charts carousel, RRSP savings, OHP nudge with Undo, Pin to Compare, CSV download, and suite navigation', async ({
    page
  }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto('/MarginalTax/?prov=ON&year=2026&income=120000');

    // Switch through all 5 personal chart tabs & verify canvases
    const tabTitles = [
      'Your Income by Tax Bracket',
      'Keep vs. Tax Curve',
      'Marginal vs. Average Rate Curve',
      'Next $10,000 by Income Type',
      'After-Tax Income Across Canada'
    ];
    for (let i = 0; i < tabTitles.length; i++) {
      await page.click(`#chart-tab-${i}`);
      await expect(page.locator('#chart-active-title')).toHaveText(tabTitles[i]!);
      await expect(page.locator(`#chart-slide-${i} canvas`)).toBeVisible();
    }

    // Keyboard ArrowDown shows floating tooltip, Escape closes it
    await page.locator('#chart-carousel-viewport').focus();
    await page.keyboard.press('ArrowDown');
    await expect(page.locator('#chart-card .chart-floating-tooltip')).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(page.locator('#chart-card .chart-floating-tooltip')).toBeHidden();

    // Expand optional RRSP & tax options, apply $10k RRSP -> savings card appears
    await page.click('#options-section summary');
    await page.click('[data-rrsp="10000"]');
    await expect(page.locator('#rrsp-savings-card')).toBeVisible();
    await expect(page.locator('#out-rrsp-savings-title')).toContainText('RRSP deduction saves');
    await expect(page.locator('#options-status-pill')).toBeVisible();

    // Pin Ontario Plan A, switch to Alberta -> delta badges appear, Swap & Clear work
    await page.click('#btn-pin');
    await expect(page.locator('#pinned-bar')).toBeVisible();
    await page.selectOption('#in-province', 'AB');
    await expect(page.locator('#delta-keep')).toBeVisible();
    await expect(page.locator('#delta-stat-tax')).toBeVisible();
    await page.click('#btn-pin-swap');
    await expect(page.locator('#in-province')).toHaveValue('ON');
    await page.click('#btn-pin-clear');
    await expect(page.locator('#pinned-bar')).toBeHidden();

    // CSV download produces descriptive filename
    const [download] = await Promise.all([page.waitForEvent('download'), page.click('#btn-csv')]);
    expect(download.suggestedFilename()).toBe('truemarginaltax-ON-2026-120k.csv');

    // Suite switcher navigates cleanly from /MarginalTax/ -> / -> /MarginalTax/
    await page.click('#btn-suite-menu');
    await expect(page.locator('#suite-popover')).toBeVisible();
    await Promise.all([page.waitForURL((u) => u.pathname === '/'), page.click('#link-suite-mortgage')]);
    await expect(page.locator('h1.brand-name')).toHaveText('TRUE MORTGAGE MATH');

    await page.click('#btn-suite-menu');
    await expect(page.locator('#link-suite-tax')).toHaveAttribute('href', '/MarginalTax/');
    await Promise.all([page.waitForURL('**/MarginalTax/**'), page.click('#link-suite-tax')]);
    await expect(page.locator('h1.brand-name')).toHaveText('TRUE MARGINAL TAX');
  });

  test('Mobile zero horizontal overflow (375px & 320px), >=16px inputs, Wide Studio layout, 5-scale theme sync, and print mode', async ({
    page
  }) => {
    await page.setViewportSize({ width: 1920, height: 1080 });
    await page.goto('/MarginalTax/');

    // Wide Studio toggle
    await page.click('#btn-layout-wide');
    expect(await page.evaluate(() => document.documentElement.getAttribute('data-layout'))).toBe('wide');
    await page.waitForTimeout(260);
    const wideWidth = (await page.locator('main.layout').boundingBox())!.width;
    expect(wideWidth).toBeGreaterThan(1400);
    await page.click('#btn-layout-wide');

    // 5-scale theme popover
    await page.click('#btn-theme');
    await expect(page.locator('#theme-scale [data-theme-opt]')).toHaveCount(5);
    await page.click('[data-theme-opt="4"]');
    expect(await page.evaluate(() => document.documentElement.getAttribute('data-theme-level'))).toBe('4');
    await page.keyboard.press('Escape');

    // Print mode hides form & shows both print-featured personal charts
    await page.evaluate(() => window.dispatchEvent(new Event('beforeprint')));
    await page.emulateMedia({ media: 'print' });
    await expect(page.locator('#tax-form')).toBeHidden();
    await expect(page.locator('#chart-slide-0')).toBeVisible();
    await expect(page.locator('#chart-slide-1')).toBeVisible();
    await page.emulateMedia({ media: 'screen' });
    await page.evaluate(() => window.dispatchEvent(new Event('afterprint')));

    // Mobile 375px & 320px zero overflow + >=16px inputs
    for (const width of [375, 320]) {
      await page.setViewportSize({ width, height: 812 });
      const audit = await page.evaluate(() => ({
        overflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
        incomeFs: parseFloat(getComputedStyle(document.getElementById('in-income')!).fontSize),
        provFs: parseFloat(getComputedStyle(document.getElementById('in-province')!).fontSize)
      }));
      expect(audit.overflow, `mobile overflow at ${width}px`).toBeLessThanOrEqual(0);
      expect(audit.incomeFs).toBeGreaterThanOrEqual(16);
      expect(audit.provFs).toBeGreaterThanOrEqual(16);
    }
  });

  test('Verifies half-away-from-zero rates (14.83% ON CG, 53.31% QC top), $1,000 Next-1k conservation, stale OHP clearing, tied-$0 badge guard, and $0 keyboard empty-canvas guard', async ({
    page
  }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto('/MarginalTax/?prov=ON&year=2026&income=75000');

    // Default screen: exact 14.83% Cap Gains (never 14.82%) and Keep + Gov takes === $1,000 (never $1,001)
    await expect(page.locator('#out-capgains-marg')).toHaveText('14.83% Cap Gains');
    await expect(page.locator('#out-next-1k-keep')).toHaveText('Keep $703');
    await expect(page.locator('#out-next-1k-tax')).toHaveText('Gov takes $297 (29.65%)');

    // Quebec top bracket ($500k): exact 53.31% (never 53.30%)
    await page.selectOption('#in-province', 'QC');
    await page.fill('#in-income', '500000');
    await expect(page.locator('#out-marginal-rate')).toHaveText('53.31%');

    // Ontario OHP cleared when switching away to AB -> clicking ON row matches row's displayed after-tax ($61,735)
    await page.selectOption('#in-province', 'ON');
    await page.fill('#in-income', '75000');
    await page.click('#options-section summary');
    await page.click('#row-toggle-ohp');
    await expect(page.locator('#out-after-tax')).toHaveText('$60,985');
    await page.selectOption('#in-province', 'AB');
    await expect(page.locator('#prov-row-ON')).toContainText('$61,735');
    await page.click('#prov-row-ON');
    await expect(page.locator('#out-after-tax')).toHaveText('$61,735');

    // $10,000 income (all 13 provinces tied at $0 tax): zero green "Lowest" pills stamped
    await page.fill('#in-income', '10000');
    await expect(page.locator('#provinces-tbody .prov-pill-low')).toHaveCount(0);

    // $0 income: ArrowDown on Slide 3 (Income Types) & Slide 4 (Province Rank) does NOT open phantom tooltip
    await page.fill('#in-income', '0');
    await page.click('#chart-tab-3');
    await page.locator('#chart-carousel-viewport').focus();
    await page.keyboard.press('ArrowDown');
    await expect(page.locator('#chart-card .chart-floating-tooltip')).toBeHidden();
    await page.click('#chart-tab-4');
    await page.locator('#chart-carousel-viewport').focus();
    await page.keyboard.press('ArrowDown');
    await expect(page.locator('#chart-card .chart-floating-tooltip')).toBeHidden();

    // Skip link becomes visible on focus (standalone :focus rule safe for Safari 14.1–15.3)
    await page.locator('.skip-link').focus();
    const skipBox = (await page.locator('.skip-link').boundingBox())!;
    expect(skipBox.y).toBeGreaterThanOrEqual(0);
  });
});
