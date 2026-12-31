import { expect, test } from '@playwright/test';

test.describe('TrueWealth Atelier E2E Smoke Suite', () => {
  test('zero horizontal overflow at 375px mobile across default, Date mode, pinned, goal-seeker, and period schedule views', async ({
    page
  }) => {
    await page.setViewportSize({ width: 375, height: 812 });
    await page.goto('/wealth/');

    const assertNoOverflow = async (label: string) => {
      const overflow = await page.evaluate(() => ({
        scrollWidth: document.documentElement.scrollWidth,
        clientWidth: document.documentElement.clientWidth
      }));
      expect(overflow.scrollWidth, `overflow in ${label}`).toBeLessThanOrEqual(overflow.clientWidth);
    };

    await assertNoOverflow('default age 18-65 view');

    // Pin Plan A and tweak contribution
    await page.click('#btn-pin');
    await page.click('[data-contrib-preset="2"]');
    await assertNoOverflow('pinned comparison');

    // Open Reverse Goal-Seeker
    await page.click('#stat-goal-card');
    await expect(page.locator('#goal-seeker-card')).toBeVisible();
    await assertNoOverflow('goal-seeker open');
    await page.click('#btn-goal-close');

    // Switch to Date mode
    await page.click('.seg-btn[data-mode="date"]');
    await expect(page.locator('#in-start-date')).toBeVisible();
    await assertNoOverflow('date horizon mode');

    // Switch to Monthly schedule view
    await page.click('#schedule-btn-period');
    await assertNoOverflow('monthly schedule');

    // Open both Step-Up toggles (By Age + By Time Frame) and verify zero overflow at 375px
    await page.click('label[for="toggle-age-step"]');
    await expect(page.locator('#age-step-panel')).toBeVisible();
    await assertNoOverflow('age step-up panel open');

    await page.click('label[for="toggle-interval-step"]');
    await expect(page.locator('#interval-step-panel')).toBeVisible();
    await assertNoOverflow('both age and time-frame step-up panels open');
  });

  test('Age 18 to 65 S&P 500 default, weekly/bi-weekly/monthly/yearly switching, and Today\'s Dollars toggle', async ({
    page
  }) => {
    await page.goto('/wealth/');

    await expect(page.locator('#hero-label')).toContainText('AGE 65');
    const nominalText = await page.locator('#out-ending-wealth').textContent();
    expect(nominalText).toMatch(/\$[\d,]+/);

    // Switch target age to 55
    await page.click('[data-target-age="55"]');
    await expect(page.locator('#hero-label')).toContainText('AGE 55');

    // Switch to Weekly frequency
    await page.selectOption('#in-frequency', 'weekly');
    await expect(page.locator('#schedule-btn-period')).toHaveText('Weekly');
    await expect(page.locator('#contrib-equiv-badge')).toContainText('/yr');

    // Toggle Today's Dollars
    await page.click('label.hero-toggle');
    await expect(page.locator('#hero-label')).toContainText("TODAY'S PURCHASING POWER");
  });

  test('Pin & Compare, Reverse Goal-Seeker with Undo, 8-Slide Chart Carousel, and URL round-trip', async ({ page }) => {
    await page.goto('/wealth/');

    // Pin Plan A, double contributions -> positive delta
    await page.click('#btn-pin');
    await expect(page.locator('#pinned-bar')).toBeVisible();
    await page.click('[data-contrib-preset="2"]'); // $500/mo
    await expect(page.locator('#delta-wealth')).toContainText('+');
    await page.click('#btn-pin-restore'); // back to $250/mo
    await page.click('#btn-pin-clear');
    await expect(page.locator('#pinned-bar')).toBeHidden();

    // Reverse Goal-Seeker for $5M from $250/mo and Apply + Undo
    await page.click('#stat-goal-card');
    await page.click('[data-goal-target="5000000"]');
    await expect(page.locator('#goal-result-text')).toContainText('Requires');
    await page.click('#btn-goal-apply');
    await expect(page.locator('#toast')).toBeVisible();
    await page.click('.toast-action'); // Undo
    await expect(page.locator('#in-contribution')).toHaveValue('250');

    // Cycle through chart tabs
    for (let i = 1; i < 8; i++) {
      await page.click(`#chart-tab-${i}`);
      await expect(page.locator(`#chart-tab-${i}`)).toHaveClass(/active/);
    }

    // URL hydration round-trip
    await page.goto('/wealth/?cur=CAD&mode=age&age=20&to=60&init=5000&contrib=100&freq=weekly&ret=9.5&real=1');
    await expect(page.locator('#in-start-age')).toHaveValue('20');
    await expect(page.locator('#in-end-age')).toHaveValue('60');
    await expect(page.locator('#in-starting-sum')).toHaveValue('5,000');
    await expect(page.locator('#in-frequency')).toHaveValue('weekly');
    await expect(page.locator('#hero-label')).toContainText("TODAY'S PURCHASING POWER AT AGE 60");
  });

  test('Step up by Age and Step up by Time Frame toggles, presets, custom numbers, and URL round-trip', async ({
    page
  }) => {
    await page.goto('/wealth/');
    const baseText = (await page.locator('#out-ending-wealth').textContent()) || '$0';
    const baseVal = parseFloat(baseText.replace(/[^0-9.]/g, ''));

    // 1. Enable Step up by Age -> Career Ladder preset increases ending wealth dramatically
    await page.click('label[for="toggle-age-step"]');
    await expect(page.locator('#age-step-panel')).toBeVisible();
    await expect(page.locator('#age-step-boost')).toBeVisible();
    const ageText = (await page.locator('#out-ending-wealth').textContent()) || '$0';
    const ageVal = parseFloat(ageText.replace(/[^0-9.]/g, ''));
    expect(ageVal).toBeGreaterThan(baseVal * 2);

    // Click Peak Earner preset, add a custom age step, and edit a custom amount
    await page.click('[data-age-preset="peak"]');
    await expect(page.locator('#age-step-list .age-step-row')).toHaveCount(3);
    await page.click('#btn-add-age-step');
    await expect(page.locator('#age-step-list .age-step-row')).toHaveCount(4);
    await page.locator('#age-step-list .age-step-amount').first().fill('1250');
    await expect(page.locator('#pill-age-custom')).toHaveClass(/active/);

    // 2. Enable Step up by Time Frame -> test 5-yr pill and plug-in-your-own custom cadence
    await page.click('label[for="toggle-age-step"]'); // turn off age step
    await page.click('label[for="toggle-interval-step"]');
    await expect(page.locator('#interval-step-panel')).toBeVisible();
    await page.click('[data-interval-years="5"]');
    await page.click('[data-interval-amt-idx="2"]'); // +$100
    await expect(page.locator('#interval-step-preview')).toContainText('step-ups');
    await page.fill('#in-interval-years', '3');
    await page.fill('#in-interval-amount', '75');
    await expect(page.locator('#interval-step-summary')).toContainText('every 3 yrs');

    // 3. URL hydration for both step-up toggles
    await page.goto('/wealth/?age=18&to=65&init=1000&contrib=250&freq=monthly&ret=10.2&ageSteps=25:600,35:1400&stepYrs=2&stepAmt=50');
    await expect(page.locator('#age-step-panel')).toBeVisible();
    await expect(page.locator('#age-step-list .age-step-row')).toHaveCount(2);
    await expect(page.locator('#interval-step-panel')).toBeVisible();
    await expect(page.locator('#in-interval-years')).toHaveValue('2');
    await expect(page.locator('#in-interval-amount')).toHaveValue('50');
  });

  test('Wealth Horizons box explanations: hover, click-to-pin, and Explain On/Off toggle', async ({ page }) => {
    await page.goto('/wealth/');

    // Hovering 50% Gains box reveals rich live explanation drawer
    const halfCard = page.locator('.milestone-card[data-milestone-key="halfgrowth"]');
    await halfCard.hover();
    await expect(page.locator('#milestone-explain-panel')).toBeVisible();
    await expect(page.locator('#milestone-explain-panel')).toContainText('more than half of your entire balance');

    // Clicking pins it open with Close button
    await halfCard.click();
    await expect(page.locator('#btn-explain-close')).toBeVisible();

    // Toggling Explain boxes OFF hides the explanation drawer immediately and prevents hover from reopening
    await page.click('label[for="toggle-milestone-explain"]');
    await expect(page.locator('#milestone-explain-panel')).toBeHidden();
    await halfCard.hover();
    await expect(page.locator('#milestone-explain-panel')).toBeHidden();

    // Toggling back ON restores hover explanations
    await page.click('label[for="toggle-milestone-explain"]');
    await page.locator('.milestone-card[data-milestone-key="crossover"]').hover();
    await expect(page.locator('#milestone-explain-panel')).toBeVisible();
    await expect(page.locator('#milestone-explain-panel')).toContainText('Yearly pace tipping point');
  });

  test('Home button opens Atelier Suite switcher to True Mortgage Math (same tab), flushes state before leaving, and isolates storage keys', async ({
    page
  }) => {
    await page.goto('/wealth/');

    const trigger = page.locator('#btn-suite-menu');
    const popover = page.locator('#suite-popover');
    const mortgageLink = page.locator('#link-suite-mortgage');

    await expect(trigger).toBeVisible();
    await expect(popover).toBeHidden();

    // Open suite switcher via Home button
    await trigger.click();
    await expect(popover).toBeVisible();
    await expect(trigger).toHaveAttribute('aria-expanded', 'true');
    await expect(mortgageLink).toHaveAttribute('href', '/');
    await expect(mortgageLink).not.toHaveAttribute('target', '_blank');

    // Escape closes switcher
    await page.keyboard.press('Escape');
    await expect(popover).toBeHidden();

    // Edit contribution (within 220ms debounce) and navigate LIVE to / -> flushes synchronously before leaving
    await page.fill('#in-contribution', '775');
    await trigger.click();
    await expect(popover).toBeVisible();
    await Promise.all([page.waitForURL((u) => u.pathname === '/'), mortgageLink.click()]);

    await expect(page.locator('h1.brand-name')).toHaveText('TRUE MORTGAGE MATH');
    const storageAudit = await page.evaluate(() => {
      const saved = JSON.parse(localStorage.getItem('truewealth:v1.0') || '{}');
      return {
        contributionAmount: saved.contributionAmount
      };
    });
    expect(storageAudit.contributionAmount).toBe(775);

    // Return to /wealth/ and confirm saved contribution & zero mobile overflow with popover open
    await page.goto('/wealth/');
    await expect(page.locator('#in-contribution')).toHaveValue('775');
    await page.click('#btn-suite-menu');
    await expect(page.locator('#suite-popover')).toBeVisible();
    for (const width of [375, 320]) {
      await page.setViewportSize({ width, height: 812 });
      const overflow = await page.evaluate(
        () => document.documentElement.scrollWidth - document.documentElement.clientWidth
      );
      expect(overflow, `wealth mobile overflow at ${width}px`).toBeLessThanOrEqual(0);
    }
  });

  test('Desktop Wide Studio toggle widens canvas, composes side-by-side editorial grid, persists across reload, and hides on mobile', async ({
    page
  }) => {
    await page.setViewportSize({ width: 1920, height: 1080 });
    await page.goto('/wealth/');

    const wideBtn = page.locator('#btn-layout-wide');
    await expect(wideBtn).toBeVisible();
    await expect(wideBtn).toHaveAttribute('aria-pressed', 'false');

    const standardLayoutWidth = (await page.locator('main.layout').boundingBox())!.width;
    expect(standardLayoutWidth).toBeLessThanOrEqual(1141);

    // Enable Wide Studio layout
    await wideBtn.click();
    await expect(wideBtn).toHaveAttribute('aria-pressed', 'true');
    expect(await page.evaluate(() => document.documentElement.getAttribute('data-layout'))).toBe('wide');

    // Wait for smooth max-width transition to settle and confirm expanded studio width & side-by-side cards
    await expect
      .poll(async () => (await page.locator('main.layout').boundingBox())!.width, { timeout: 3000 })
      .toBeGreaterThan(1635);
    const wideLayoutWidth = (await page.locator('main.layout').boundingBox())!.width;
    expect(wideLayoutWidth).toBeGreaterThan(1450);

    const heroBox = (await page.locator('.hero').boundingBox())!;
    const statsBox = (await page.locator('.stats').boundingBox())!;
    expect(statsBox.x).toBeGreaterThan(heroBox.x + heroBox.width - 2);

    const chartBox = (await page.locator('#chart-card').boundingBox())!;
    const breakdownBox = (await page.locator('.breakdown-card').boundingBox())!;
    expect(breakdownBox.x).toBeGreaterThan(chartBox.x + chartBox.width - 2);

    // Enlarging chart (+) spans full panoramic width and drops breakdown below
    await page.click('#chart-expand-btn');
    const expandedChartBox = (await page.locator('#chart-card').boundingBox())!;
    expect(expandedChartBox.width).toBeGreaterThan(chartBox.width + 150);
    const droppedBreakdownBox = (await page.locator('.breakdown-card').boundingBox())!;
    expect(droppedBreakdownBox.y).toBeGreaterThan(expandedChartBox.y + expandedChartBox.height - 2);
    await page.click('#chart-expand-btn');

    // Persists across reload without layout flash
    await page.reload();
    expect(await page.evaluate(() => document.documentElement.getAttribute('data-layout'))).toBe('wide');
    await expect(wideBtn).toHaveAttribute('aria-pressed', 'true');

    // Toggle back to standard layout
    await wideBtn.click();
    await expect(wideBtn).toHaveAttribute('aria-pressed', 'false');
    expect(await page.evaluate(() => document.documentElement.getAttribute('data-layout'))).toBeNull();

    // Button hides cleanly on mobile viewports (< 1200px)
    await page.setViewportSize({ width: 375, height: 812 });
    await expect(wideBtn).toBeHidden();
  });

  test('Mortgage and Wealth share pixel-aligned header, buttons, columns, 5-scale luminance tone, and Wide Studio mode when switching', async ({
    page
  }) => {
    const captureGeometry = async (selectors: string[]) =>
      page.evaluate((sels) => {
        const result: Record<string, { x: number; y: number; width: number; height: number } | null> = {};
        for (const sel of sels) {
          const el = document.querySelector(sel);
          if (!el) {
            result[sel] = null;
            continue;
          }
          const r = el.getBoundingClientRect();
          result[sel] = { x: r.x, y: r.y, width: r.width, height: r.height };
        }
        return result;
      }, selectors);

    const headerSelectors = [
      '.app-header',
      '#btn-suite-menu',
      '#btn-pin',
      '#btn-share',
      '#btn-theme',
      '#btn-layout-wide',
      '#btn-print',
      '#btn-reset'
    ];

    // 1. Desktop Standard (1440x900): verify header buttons, suite popover order/geometry, and 2-column grid match exactly
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto('/');
    await page.click('#btn-theme');
    await page.click('[data-theme-opt="3"]'); // Argilla
    await page.keyboard.press('Escape');

    const mtgStdHeader = await captureGeometry(headerSelectors);
    const mtgStdCols = await captureGeometry(['main.layout', 'form.inputs', 'section.results']);
    await page.click('#btn-suite-menu');
    await page.locator('#suite-popover').evaluate((el) => Promise.all(el.getAnimations().map((a) => a.finished)));
    const mtgPopover = (await page.locator('#suite-popover').boundingBox())!;
    const mtgTitles = await page.locator('#suite-popover .suite-item-title').allTextContents();
    expect(mtgTitles).toEqual(['True Mortgage Math', 'TrueWealth', 'True Stock Tracker', 'True Marginal Tax']);

    // Switch live to Wealth via Suite popover -> luminance tone 3 persists with zero flash
    await Promise.all([page.waitForURL('**/wealth/**'), page.click('#link-suite-wealth')]);
    await expect(page.locator('h1.brand-name')).toHaveText('TRUE WEALTH');
    await page.evaluate(() => Promise.all(document.getAnimations().map((a) => a.finished)));
    const wealthTheme = await page.evaluate(() => ({
      level: document.documentElement.getAttribute('data-theme-level'),
      theme: document.documentElement.getAttribute('data-theme'),
      meta: document.querySelector('meta[name="theme-color"]')?.getAttribute('content')
    }));
    expect(wealthTheme).toEqual({ level: '3', theme: 'light', meta: '#9ca0a8' });

    const wltStdHeader = await captureGeometry(headerSelectors);
    const wltStdCols = await captureGeometry(['main.layout', 'form.inputs', 'section.results']);
    const stdHeaderHeightDelta = mtgStdHeader['.app-header']!.height - wltStdHeader['.app-header']!.height;
    expect(stdHeaderHeightDelta, 'Mortgage header includes subtitle row').toBeGreaterThan(10);
    expect(stdHeaderHeightDelta, 'Mortgage header subtitle stays compact').toBeLessThan(48);
    for (const sel of headerSelectors) {
      expect(Math.abs(wltStdHeader[sel]!.x - mtgStdHeader[sel]!.x), `std ${sel} x`).toBeLessThanOrEqual(1);
      expect(Math.abs(wltStdHeader[sel]!.y - mtgStdHeader[sel]!.y), `std ${sel} y`).toBeLessThanOrEqual(1);
      expect(Math.abs(wltStdHeader[sel]!.width - mtgStdHeader[sel]!.width), `std ${sel} width`).toBeLessThanOrEqual(1);
      if (sel !== '.app-header') {
        expect(Math.abs(wltStdHeader[sel]!.height - mtgStdHeader[sel]!.height), `std ${sel} height`).toBeLessThanOrEqual(1);
      }
    }
    for (const sel of ['main.layout', 'form.inputs', 'section.results']) {
      expect(Math.abs(wltStdCols[sel]!.x - mtgStdCols[sel]!.x), `std ${sel} x`).toBeLessThanOrEqual(1);
      expect(
        Math.abs(mtgStdCols[sel]!.y - wltStdCols[sel]!.y - stdHeaderHeightDelta),
        `std ${sel} y tracks subtitle height`
      ).toBeLessThanOrEqual(2);
      expect(Math.abs(wltStdCols[sel]!.width - mtgStdCols[sel]!.width), `std ${sel} width`).toBeLessThanOrEqual(1);
    }

    // Suite popover matches exact position/size and canonical app order; Theme popover closes Suite popover
    await page.click('#btn-suite-menu');
    await page.locator('#suite-popover').evaluate((el) => Promise.all(el.getAnimations().map((a) => a.finished)));
    const wltPopover = (await page.locator('#suite-popover').boundingBox())!;
    const wltTitles = await page.locator('#suite-popover .suite-item-title').allTextContents();
    expect(wltTitles).toEqual(['True Mortgage Math', 'TrueWealth', 'True Stock Tracker', 'True Marginal Tax']);
    expect(Math.abs(wltPopover.x - mtgPopover.x)).toBeLessThanOrEqual(1);
    expect(Math.abs(wltPopover.y - mtgPopover.y)).toBeLessThanOrEqual(1);
    expect(Math.abs(wltPopover.width - mtgPopover.width)).toBeLessThanOrEqual(1);
    expect(Math.abs(wltPopover.height - mtgPopover.height)).toBeLessThanOrEqual(1);

    await page.click('#btn-theme');
    await expect(page.locator('#theme-popover')).toBeVisible();
    await expect(page.locator('#suite-popover')).toBeHidden();
    await page.click('[data-theme-opt="4"]'); // Switch to Graphite from Wealth
    await page.keyboard.press('Escape');

    // 2. Desktop Wide Studio (1920x1080): enable Wide Studio on Wealth, switch back to Mortgage -> stays Wide + Graphite + exact alignment
    await page.setViewportSize({ width: 1920, height: 1080 });
    await page.click('#btn-layout-wide');
    await expect
      .poll(async () => (await page.locator('.app-header').boundingBox())!.width, { timeout: 3000 })
      .toBeGreaterThan(1635);
    await page.locator('.app-header').evaluate((el) => Promise.all(el.getAnimations().map((a) => a.finished)));
    await page.locator('main.layout').evaluate((el) => Promise.all(el.getAnimations().map((a) => a.finished)));
    const wltWideHeader = await captureGeometry(headerSelectors);
    const wltWideCols = await captureGeometry(['form.inputs', 'section.results', '.hero', '.stats', '#chart-card', '.breakdown-card']);

    await page.click('#btn-suite-menu');
    await Promise.all([page.waitForURL((u) => u.pathname === '/'), page.click('#link-suite-mortgage')]);
    await page.evaluate(() => Promise.all(document.getAnimations().map((a) => a.finished)));
    await expect
      .poll(async () => (await page.locator('.app-header').boundingBox())!.width, { timeout: 3000 })
      .toBeGreaterThan(1635);
    await page.locator('.app-header').evaluate((el) => Promise.all(el.getAnimations().map((a) => a.finished)));
    await page.locator('main.layout').evaluate((el) => Promise.all(el.getAnimations().map((a) => a.finished)));

    const mtgSynced = await page.evaluate(() => ({
      layout: document.documentElement.getAttribute('data-layout'),
      level: document.documentElement.getAttribute('data-theme-level'),
      theme: document.documentElement.getAttribute('data-theme')
    }));
    expect(mtgSynced).toEqual({ layout: 'wide', level: '4', theme: 'dark' });

    const mtgWideHeader = await captureGeometry(headerSelectors);
    const mtgWideCols = await captureGeometry(['form.inputs', 'section.results', '.hero', '.stats', '#chart-card', '.breakdown-card']);
    const wideHeaderHeightDelta = mtgWideHeader['.app-header']!.height - wltWideHeader['.app-header']!.height;
    expect(wideHeaderHeightDelta, 'Wide Mortgage header includes subtitle row').toBeGreaterThan(10);
    expect(wideHeaderHeightDelta, 'Wide Mortgage header subtitle stays compact').toBeLessThan(48);
    for (const sel of headerSelectors) {
      expect(Math.abs(wltWideHeader[sel]!.x - mtgWideHeader[sel]!.x), `wide ${sel} x`).toBeLessThanOrEqual(1);
      expect(Math.abs(wltWideHeader[sel]!.y - mtgWideHeader[sel]!.y), `wide ${sel} y`).toBeLessThanOrEqual(1);
      expect(Math.abs(wltWideHeader[sel]!.width - mtgWideHeader[sel]!.width), `wide ${sel} width`).toBeLessThanOrEqual(1);
      if (sel !== '.app-header') {
        expect(Math.abs(wltWideHeader[sel]!.height - mtgWideHeader[sel]!.height), `wide ${sel} height`).toBeLessThanOrEqual(1);
      }
    }
    for (const sel of ['form.inputs', 'section.results', '.hero', '.stats', '#chart-card', '.breakdown-card']) {
      expect(Math.abs(wltWideCols[sel]!.x - mtgWideCols[sel]!.x), `wide ${sel} x`).toBeLessThanOrEqual(1);
      expect(Math.abs(wltWideCols[sel]!.width - mtgWideCols[sel]!.width), `wide ${sel} width`).toBeLessThanOrEqual(1);
    }

    // 3. Mobile (375x812): top-row buttons stay locked at exact coordinates when switching live via Suite menu
    const mobileButtons = ['#btn-suite-menu', '#btn-pin', '#btn-share', '#btn-theme', '#btn-print', '#btn-reset'];
    await page.setViewportSize({ width: 375, height: 812 });
    await page.goto('/');
    const mtgMobBtns = await captureGeometry(mobileButtons);
    await page.click('#btn-suite-menu');
    await Promise.all([page.waitForURL('**/wealth/**'), page.click('#link-suite-wealth')]);
    await page.evaluate(() => Promise.all(document.getAnimations().map((a) => a.finished)));
    const wltMobBtns = await captureGeometry(mobileButtons);
    for (const sel of mobileButtons) {
      expect(Math.abs(wltMobBtns[sel]!.x - mtgMobBtns[sel]!.x), `mobile ${sel} x`).toBeLessThanOrEqual(1);
      expect(Math.abs(wltMobBtns[sel]!.y - mtgMobBtns[sel]!.y), `mobile ${sel} y`).toBeLessThanOrEqual(1);
      expect(Math.abs(wltMobBtns[sel]!.width - mtgMobBtns[sel]!.width), `mobile ${sel} width`).toBeLessThanOrEqual(1);
      expect(Math.abs(wltMobBtns[sel]!.height - mtgMobBtns[sel]!.height), `mobile ${sel} height`).toBeLessThanOrEqual(1);
    }
  });

  test('Verifies stepped contribution badge, accurate active age-step count, European decimal input, and skip-link visibility', async ({
    page
  }) => {
    await page.setViewportSize({ width: 1280, height: 860 });
    await page.goto('/wealth/?age=35&to=65&contrib=0&ageSteps=25:500,30:1000,40:1500,64.5:2500');

    // Year-1 active contribution reflects the Age-30 milestone ($1,000/mo -> $12k/yr · stepped), NOT "No recurring deposits"
    await expect(page.locator('#contrib-equiv-badge')).not.toContainText('No recurring deposits');
    await expect(page.locator('#contrib-equiv-badge')).toContainText('$12k/yr');
    await expect(page.locator('#contrib-equiv-badge')).toContainText('stepped');

    // Active age steps count excludes superseded Age 25 & unreached Age 64.5 -> exactly "2 active steps" (30 & 40)
    await expect(page.locator('#age-step-summary')).toContainText('2 active steps');

    // European decimal-comma currency input parses cleanly into starting sum
    await page.fill('#in-starting-sum', '1.250,50 €');
    await page.locator('#in-starting-sum').blur();
    await expect(page.locator('#in-starting-sum')).toHaveValue('1,250.5');

    // Skip link becomes visible on focus
    await page.locator('.skip-link').focus();
    const skipBox = (await page.locator('.skip-link').boundingBox())!;
    expect(skipBox.y).toBeGreaterThanOrEqual(0);
  });
});
