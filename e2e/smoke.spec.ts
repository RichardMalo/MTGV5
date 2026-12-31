import { expect, test } from '@playwright/test';

test.describe('True Mortgage Math UI & Visual Regression Smoke Tests', () => {
  test('zero horizontal overflow at 375px mobile across default, pinned, goal-seeker, monthly schedule, and AU views', async ({
    page
  }) => {
    await page.setViewportSize({ width: 375, height: 812 });
    await page.goto('/');

    const assertNoOverflow = async (label: string) => {
      const overflow = await page.evaluate(() => ({
        scrollWidth: document.documentElement.scrollWidth,
        clientWidth: document.documentElement.clientWidth
      }));
      expect(overflow.scrollWidth, `overflow in ${label}`).toBeLessThanOrEqual(overflow.clientWidth);
    };

    await assertNoOverflow('default purchase view');

    // Pin Plan A and tweak rate + add condo fees
    await page.click('#btn-pin');
    await page.click('#btn-rate-minus');
    await page.click('#costs-section summary');
    await page.fill('#in-fees', '450');
    await assertNoOverflow('pinned comparison + housing costs');

    // Open Reverse Goal-Seeker
    await page.click('#stat-payoff-card');
    await expect(page.locator('#goal-seeker-card')).toBeVisible();
    await assertNoOverflow('goal-seeker open');
    await page.click('#btn-goal-close');

    // Switch to Monthly schedule view
    await page.click('#schedule-btn-period');
    await assertNoOverflow('monthly schedule');

    // Switch to Australia (offset field visible)
    await page.selectOption('#in-country', 'AU');
    await expect(page.locator('#in-offset')).toBeVisible();
    await assertNoOverflow('Australia view');
  });

  test('URL round-trip hydration with comma-formatted currency display, term, one-time lump, and AU offset', async ({
    page
  }) => {
    const query =
      '?country=AU&mode=purchase&price=850000&down=170000&rate=5.85&years=25&term=3&once=15000&onceDate=2026-06-01&offset=40000&extra=200&extraTiming=start';
    await page.goto(`/${query}`);

    await expect(page.locator('#in-country')).toHaveValue('AU');
    await expect(page.locator('#in-price')).toHaveValue('850,000');
    await expect(page.locator('#in-down')).toHaveValue('170,000');
    await expect(page.locator('#in-extra')).toHaveValue('200');
    await expect(page.locator('[data-extra-timing="start"]')).toHaveClass(/active/);
    await expect(page.locator('[data-extra-timing="start"]')).toHaveAttribute('aria-checked', 'true');
    await expect(page.locator('#in-onetime-lump')).toHaveValue('15,000');
    await expect(page.locator('#in-offset')).toBeVisible();
    await expect(page.locator('#in-offset')).toHaveValue('40,000');
    await expect(page.locator('[data-term="3"]')).toHaveClass(/active/);
    await expect(page.locator('#renewal-card')).toBeVisible();
    await expect(page.locator('#renewal-title')).toHaveText('Year-3 Renewal Stress-Test');
    await expect(page.locator('#out-savings-return')).toBeVisible();
  });

  test('Pin & Compare flow shows inline deltas, ghost curve legend, Swap, and Clear', async ({ page }) => {
    await page.goto('/');
    await expect(page.locator('#pinned-bar')).toBeHidden();

    // Pin Plan A (CA 770k, 20% down, 5%, 25y)
    await expect(page.locator('#in-amort')).toHaveValue('25');
    await expect(page.locator('[data-amort="25"]')).toHaveClass(/active/);
    await page.click('#btn-pin');
    await expect(page.locator('#pinned-bar')).toBeVisible();
    await expect(page.locator('#legend-pinned')).toBeVisible();

    // Change amortization to 20y -> lower total interest & sooner payoff, higher monthly payment
    await page.click('[data-amort="20"]');
    await expect(page.locator('#delta-payment')).toBeVisible();
    await expect(page.locator('#delta-interest')).toBeVisible();
    await expect(page.locator('#delta-payoff')).toContainText('sooner');

    // Swap restores 25y into current and pins 20y
    await page.click('#btn-pin-swap');
    await expect(page.locator('#in-amort')).toHaveValue('25');
    await expect(page.locator('#delta-payoff')).toContainText('later');

    // Clear removes comparison state
    await page.click('#btn-pin-clear');
    await expect(page.locator('#pinned-bar')).toBeHidden();
    await expect(page.locator('#delta-interest')).toBeHidden();
  });

  test('Configurable Term pills, Renewal Stress-Test, Reverse Goal-Seeker with Undo, and LTV Cliff nudge', async ({
    page
  }) => {
    await page.goto('/');

    // Term pill 2y updates renewal stress-test & horizons milestone
    await page.click('[data-term="2"]');
    await expect(page.locator('#renewal-title')).toHaveText('Year-2 Renewal Stress-Test');
    await expect(page.locator('#milestones-showcase')).toContainText('2-Yr Term');
    await expect(page.locator('#out-renewal-cushion')).toBeVisible();

    // Shock +2% updates renewal rate input
    await page.click('[data-shock="2"]');
    await expect(page.locator('#in-renewal-rate')).toHaveValue('7');

    // Reverse Goal-Seeker solves for 15 yrs, applies, and supports Undo
    await page.click('#stat-payoff-card');
    await expect(page.locator('#goal-seeker-card')).toBeVisible();
    await page.click('[data-goal-years="15"]');
    await expect(page.locator('#goal-result-text')).toContainText('Requires');
    await page.click('#btn-goal-apply');
    const appliedExtra = await page.locator('#in-extra').inputValue();
    expect(appliedExtra.length).toBeGreaterThan(0);
    await expect(page.locator('#toast')).toBeVisible();

    // Undo restores $0 extra
    await page.click('.toast-action');
    await expect(page.locator('#in-extra')).toHaveValue('');

    // LTV Cliff Nudge at 18% down in CA -> 1-click Apply 20% down
    await page.fill('#in-down-pct', '18');
    await expect(page.locator('#notes')).toContainText('LTV cliff');
    await page.click('.note-action-btn');
    await expect(page.locator('#in-down')).toHaveValue('154,000');
  });

  test('Keyboard tablist & chart navigation, tighter a11y live region, and canvas aria-labels', async ({ page }) => {
    await page.goto('/');

    // Results section no longer wraps the 360-row table in aria-live; dedicated sr-summary handles announcements
    await expect(page.locator('section.results')).not.toHaveAttribute('aria-live', 'polite');
    await expect(page.locator('#sr-summary')).toHaveAttribute('aria-live', 'polite');

    // Balance canvas has role="img" and descriptive aria-label
    const balanceCanvas = page.locator('#chart-balance canvas');
    await expect(balanceCanvas).toHaveAttribute('role', 'img');
    const ariaLabel = await balanceCanvas.getAttribute('aria-label');
    expect(ariaLabel).toContain('Balance over time chart');

    // Keyboard tablist ArrowRight switches to Cash Flow
    await page.locator('#chart-tab-0').focus();
    await page.keyboard.press('ArrowRight');
    await expect(page.locator('#chart-tab-1')).toHaveAttribute('aria-selected', 'true');
    await expect(page.locator('#chart-active-title')).toHaveText('Annual Cash Flow');

    // Keyboard ArrowDown on viewport opens floating tooltip, Escape closes it
    await page.locator('#chart-carousel-viewport').focus();
    await page.keyboard.press('ArrowDown');
    await expect(page.locator('.chart-floating-tooltip')).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(page.locator('.chart-floating-tooltip')).toBeHidden();
  });

  test('Curated multi-chart print mode shows Balance + Tipping Point together regardless of active tab', async ({
    page
  }) => {
    await page.goto('/');

    // Switch away to Lifetime tab (index 7) before printing
    await page.click('#chart-tab-7');
    await expect(page.locator('#chart-active-title')).toHaveText('Lifetime Breakdown');

    // Trigger print preparation & print media emulation
    await page.evaluate(() => window.dispatchEvent(new Event('beforeprint')));
    await page.emulateMedia({ media: 'print' });

    await expect(page.locator('#chart-slide-0')).toBeVisible();
    await expect(page.locator('#chart-slide-4')).toBeVisible();
    await expect(page.locator('#chart-slide-0 .print-chart-title')).toBeVisible();
    await expect(page.locator('#chart-slide-4 .print-chart-title')).toBeVisible();
    await expect(page.locator('#chart-slide-7')).toBeHidden();
    await expect(page.locator('#mortgage-form')).toBeHidden();

    // Restore screen mode
    await page.emulateMedia({ media: 'screen' });
    await page.evaluate(() => window.dispatchEvent(new Event('afterprint')));
  });

  test('Eliminates theme FOUC on load via inline head script and supports upgraded Breakdown card', async ({
    page
  }) => {
    await page.goto('/');
    await page.evaluate(() => localStorage.setItem('truemortgage:theme', 'dark'));

    // Reload and verify legacy 'dark' maps immediately to data-theme="dark" & level 5 via <head> script
    await page.reload();
    const legacyState = await page.evaluate(() => ({
      theme: document.documentElement.getAttribute('data-theme'),
      level: document.documentElement.getAttribute('data-theme-level')
    }));
    expect(legacyState).toEqual({ theme: 'dark', level: '5' });

    // Verify numeric scale '4' (Graphite) persists cleanly without FOUC across reloads via atelier:theme
    await page.evaluate(() => {
      localStorage.removeItem('truemortgage:theme');
      localStorage.setItem('atelier:theme', '4');
    });
    await page.reload();
    const scale4State = await page.evaluate(() => ({
      theme: document.documentElement.getAttribute('data-theme'),
      level: document.documentElement.getAttribute('data-theme-level')
    }));
    expect(scale4State).toEqual({ theme: 'dark', level: '4' });

    // Breakdown header shows repayment ratio, extra segment appears when extraMonthly > 0, and monthly flow bar appears with tax
    await expect(page.locator('#out-repay-ratio')).toContainText('repaid per');
    await page.fill('#in-extra', '300');
    await expect(page.locator('#legend-bar-extra')).toBeVisible();

    await page.click('#costs-section summary');
    await page.fill('#in-tax', '6000');
    await expect(page.locator('#monthly-cost')).toBeVisible();
    await expect(page.locator('#monthly-flow-bar')).toBeVisible();
    await expect(page.locator('#out-monthly-equity-share')).toContainText('builds equity');
  });

  test('Hairline extra slider updates inputs live, CSV downloads with descriptive filename, and root-path assets serve with zero 404s', async ({
    page
  }) => {
    const failedUrls: string[] = [];
    page.on('response', (res) => {
      if (res.status() >= 400) failedUrls.push(`${res.status()} ${res.url()}`);
    });
    await page.goto('/');
    expect(failedUrls, 'no 4xx/5xx responses on root load').toEqual([]);

    // Scrub hairline extra slider to $500/mo
    await page.locator('#slider-extra').fill('500');
    await page.locator('#slider-extra').dispatchEvent('input');
    await expect(page.locator('#in-extra')).toHaveValue('500');
    await expect(page.locator('#savings-card')).toBeVisible();

    // Download CSV and verify descriptive filename + cumulative columns
    const [download] = await Promise.all([page.waitForEvent('download'), page.click('#btn-csv')]);
    expect(download.suggestedFilename()).toBe('truemortgagemath-CA-616k-5pct.csv');

    // Verify all root-served static assets return HTTP 200 and contain zero stale /MTGV5/ paths
    for (const asset of [
      '/sw.js',
      '/manifest.json',
      '/favicon.ico',
      '/apple-touch-icon.png',
      '/assets/og-image.png',
      '/robots.txt',
      '/sitemap.xml'
    ]) {
      const res = await page.request.get(asset);
      expect(res.ok(), `root asset ${asset} should return 200`).toBe(true);
    }
    const swText = await (await page.request.get('/sw.js')).text();
    expect(swText).toContain('CACHE_NAME');
    const html = await page.content();
    expect(html).not.toMatch(/(?:["']|github\.io)\/MTGV5\//);
    expect(html).toContain('https://truemortgagemath.com/');
  });

  test('Apply extra each month switch toggles Beginning vs End of month, updates interest, hint, and hero subtitle', async ({
    page
  }) => {
    await page.goto('/');

    const startBtn = page.locator('[data-extra-timing="start"]');
    const endBtn = page.locator('[data-extra-timing="end"]');
    await expect(endBtn).toHaveClass(/active/);
    await expect(endBtn).toHaveAttribute('aria-checked', 'true');
    await expect(startBtn).toHaveAttribute('aria-checked', 'false');

    // Verify vertical grouping: Extra each month -> Apply extra each month -> Lump sum each year -> Apply yearly lump sum
    const extraBox = await page.locator('#in-extra').boundingBox();
    const extraTimingBox = await page.locator('#extra-timing-switch').boundingBox();
    const lumpBox = await page.locator('#in-lump').boundingBox();
    const lumpTimingBox = await page.locator('#lump-timing-switch').boundingBox();
    expect(extraBox).not.toBeNull();
    expect(extraTimingBox).not.toBeNull();
    expect(lumpBox).not.toBeNull();
    expect(lumpTimingBox).not.toBeNull();
    expect(extraBox!.y).toBeLessThan(extraTimingBox!.y);
    expect(extraTimingBox!.y).toBeLessThan(lumpBox!.y);
    expect(lumpBox!.y).toBeLessThan(lumpTimingBox!.y);

    await page.fill('#in-extra', '2500');
    const parseMoney = (s: string) => Number(s.replace(/[^0-9.-]/g, ''));
    const endInterest = parseMoney((await page.locator('#out-interest').textContent()) || '0');
    await expect(page.locator('#out-hero-sub')).toContainText('end of month');
    await expect(page.locator('#lump-sum-hint')).toContainText('end of each month');

    await startBtn.click();
    await expect(startBtn).toHaveClass(/active/);
    await expect(startBtn).toHaveAttribute('aria-checked', 'true');
    await expect(endBtn).toHaveAttribute('aria-checked', 'false');

    const startInterest = parseMoney((await page.locator('#out-interest').textContent()) || '0');
    expect(startInterest).toBeLessThan(endInterest);
    await expect(page.locator('#out-hero-sub')).toContainText('start of month');
    await expect(page.locator('#lump-sum-hint')).toContainText('beginning of each month');

    // Keyboard ArrowRight switches back to End of month
    await startBtn.focus();
    await page.keyboard.press('ArrowRight');
    await expect(endBtn).toHaveClass(/active/);
    const restoredInterest = parseMoney((await page.locator('#out-interest').textContent()) || '0');
    expect(restoredInterest).toBe(endInterest);
  });

  test('Amortization schedule rows and Mortgage Horizons cards jump back to Balance over time chart and briefly highlight the point', async ({
    page
  }) => {
    await page.goto('/');

    const balanceCanvas = page.locator('#chart-balance canvas');

    // Switch away to Lifetime tab (index 7) to verify jumping back restores the Balance tab
    await page.click('#chart-tab-7');
    await expect(page.locator('#chart-active-title')).toHaveText('Lifetime Breakdown');

    // Click Year 10 (regular yearly row) -> switches to Balance chart and highlights period 120
    await page.click('#schedule-row-year-10');
    await expect(page.locator('#chart-tab-0')).toHaveAttribute('aria-selected', 'true');
    await expect(page.locator('#chart-active-title')).toHaveText('Balance over time');
    await expect(balanceCanvas).toHaveAttribute('data-highlight-period', '120');
    await expect(page.locator('#sr-summary')).toContainText('Highlighted Year 10');

    // Click a milestone row (Year 5 = 5-Yr Term) -> highlights the term landmark jewel
    await page.click('#schedule-row-year-5');
    await expect(balanceCanvas).toHaveAttribute('data-highlight-period', '60');
    await expect(balanceCanvas).toHaveAttribute('data-highlight-milestone', 'term');

    // Click "Chart ↑" button on the 50% Equity Mortgage Horizons card -> highlights the half-equity landmark
    await page.click('#chart-tab-1');
    await expect(page.locator('#chart-active-title')).toHaveText('Annual Cash Flow');
    await page.click('.milestone-card-half [data-milestone-action="chart"]');
    await expect(page.locator('#chart-tab-0')).toHaveAttribute('aria-selected', 'true');
    await expect(balanceCanvas).toHaveAttribute('data-highlight-milestone', 'half');

    // Switch to Monthly view and click Payment #42 -> highlights exact period 42
    await page.click('#schedule-btn-period');
    await page.click('#schedule-row-month-42');
    await expect(balanceCanvas).toHaveAttribute('data-highlight-period', '42');
    await expect(page.locator('#sr-summary')).toContainText('payment #42');

    // Keyboard roving navigation (ArrowDown + Enter) jumps back to Balance chart for payment #43
    await page.locator('#schedule-row-month-42').focus();
    await page.keyboard.press('ArrowDown');
    await expect(page.locator('#schedule-row-month-43')).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(balanceCanvas).toHaveAttribute('data-highlight-period', '43');

    // P1-9: Secondary milestone chip keyboard activation spotlights the focused chip's milestone,
    // and mobile milestone pips are never wrapped in aria-hidden="true"
    await page.click('.schedule-header-switch [data-schedule-view="yearly"]');
    if ((await page.locator('#payoff-section').getAttribute('open')) === null) {
      await page.click('#payoff-section > summary');
    }
    await page.fill('#in-extra', '2000');
    const multiChipRow = page.locator('#schedule-body tr').filter({
      has: page.locator('.milestone-badge-desktop .milestone-chip-link >> nth=1')
    }).first();
    await expect(multiChipRow).toBeVisible();
    const secondChip = multiChipRow.locator('.milestone-badge-desktop .milestone-chip-link').nth(1);
    const secondMilestoneKey = (await secondChip.getAttribute('data-milestone'))!;
    expect(secondMilestoneKey).toBeTruthy();
    await secondChip.focus();
    await page.keyboard.press('Enter');
    await expect(balanceCanvas).toHaveAttribute('data-highlight-milestone', secondMilestoneKey);

    await page.setViewportSize({ width: 375, height: 812 });
    const ariaHiddenFocusableCount = await page.evaluate(() => {
      const pips = document.querySelectorAll('#schedule-body .milestone-pip-mobile');
      let violations = 0;
      pips.forEach((pip) => {
        if (pip.getAttribute('aria-hidden') === 'true' || pip.closest('[aria-hidden="true"]')) {
          violations += 1;
        }
      });
      return { pipCount: pips.length, violations };
    });
    expect(ariaHiddenFocusableCount.pipCount).toBeGreaterThan(0);
    expect(ariaHiddenFocusableCount.violations).toBe(0);

    // Highlight briefly illuminates then clears automatically
    await expect(balanceCanvas).not.toHaveAttribute('data-highlight-period', /.+/, { timeout: 4500 });
  });

  test('Inline Yearly/Monthly toggle sits between Mortgage Horizons and Amortization Table, stays synced with header toggle, and fits mobile cleanly', async ({
    page
  }) => {
    await page.goto('/');

    const horizonsBox = (await page.locator('#milestones-showcase-wrap').boundingBox())!;
    const inlineSwitch = page.locator('#schedule-switch-inline');
    const inlineSwitchBox = (await inlineSwitch.boundingBox())!;
    const tableBox = (await page.locator('#schedule-table').boundingBox())!;

    expect(inlineSwitchBox).not.toBeNull();
    expect(inlineSwitchBox.y).toBeGreaterThanOrEqual(horizonsBox.y + horizonsBox.height - 2);
    expect(inlineSwitchBox.y + inlineSwitchBox.height).toBeLessThanOrEqual(tableBox.y + 2);

    const headerYearly = page.locator('.schedule-header-switch .schedule-switch-btn[data-schedule-view="yearly"]');
    const headerPeriod = page.locator('#schedule-btn-period');
    const inlineYearly = page.locator('#schedule-inline-btn-yearly');
    const inlinePeriod = page.locator('#schedule-inline-btn-period');

    // Default Yearly state synchronized on both toggles
    await expect(headerYearly).toHaveAttribute('aria-checked', 'true');
    await expect(inlineYearly).toHaveAttribute('aria-checked', 'true');
    await expect(headerPeriod).toHaveAttribute('aria-checked', 'false');
    await expect(inlinePeriod).toHaveAttribute('aria-checked', 'false');

    // Clicking inline Monthly switches schedule and syncs header toggle
    await inlinePeriod.click();
    await expect(page.locator('#schedule-table')).toHaveAttribute('data-view', 'monthly');
    await expect(page.locator('#schedule-title')).toHaveText('Monthly schedule');
    await expect(headerPeriod).toHaveClass(/active/);
    await expect(headerPeriod).toHaveAttribute('aria-checked', 'true');
    await expect(inlinePeriod).toHaveClass(/active/);
    await expect(inlinePeriod).toHaveAttribute('aria-checked', 'true');
    await expect(headerYearly).toHaveAttribute('aria-checked', 'false');
    await expect(inlineYearly).toHaveAttribute('aria-checked', 'false');

    // Keyboard ArrowLeft inside inline radiogroup stays focused within inline group and switches back to Yearly
    await inlinePeriod.focus();
    await page.keyboard.press('ArrowLeft');
    await expect(inlineYearly).toBeFocused();
    await expect(page.locator('#schedule-table')).toHaveAttribute('data-view', 'yearly');
    await expect(headerYearly).toHaveAttribute('aria-checked', 'true');
    await expect(inlineYearly).toHaveAttribute('aria-checked', 'true');

    // Frequency change updates period label on BOTH header and inline switches
    await page.selectOption('#in-frequency', 'accelerated-bi-weekly');
    await expect(headerPeriod).toHaveText('Bi-weekly');
    await expect(inlinePeriod).toHaveText('Bi-weekly');

    // Print mode cleanly hides the inline toolbar
    await page.emulateMedia({ media: 'print' });
    await expect(page.locator('#schedule-table-toolbar-wrap')).toBeHidden();
    await page.emulateMedia({ media: 'screen' });
    await expect(page.locator('#schedule-table-toolbar-wrap')).toBeVisible();

    // Zero horizontal overflow at 375px and 320px with Bi-weekly label active
    for (const width of [375, 320]) {
      await page.setViewportSize({ width, height: 812 });
      const overflow = await page.evaluate(
        () => document.documentElement.scrollWidth - document.documentElement.clientWidth
      );
      expect(overflow, `mobile overflow at ${width}px with inline schedule toggle`).toBeLessThanOrEqual(0);
    }
  });

  test('Cross-platform polish: 320px zero overflow, >=16px mobile inputs, theme-color sync, shared URL storage safety, leading-decimal typing, and stable slider drag', async ({
    page
  }) => {
    // 1. Seed user's saved mortgage, then visit a shared URL and verify localStorage is not clobbered before edit
    await page.goto('/');
    await page.fill('#in-price', '910000');
    await page.locator('#in-price').blur();
    await page.waitForTimeout(350);
    const savedBefore = await page.evaluate(() => localStorage.getItem('truemortgage:v5.1'));
    expect(savedBefore).toContain('910000');

    await page.goto('/?country=US&mode=purchase&price=500000&down=100000&rate=6.25&years=30');
    await expect(page.locator('#in-price')).toHaveValue('500,000');
    await page.waitForTimeout(350);
    const savedAfterShareLoad = await page.evaluate(() => localStorage.getItem('truemortgage:v5.1'));
    expect(savedAfterShareLoad).toBe(savedBefore);

    // 2. Semantic <h1> brand heading and 5-scale luminance selector with dynamic <meta name="theme-color"> sync
    await expect(page.locator('h1.brand-name')).toBeVisible();
    await expect(page.locator('h1.brand-name')).toHaveText('TRUE MORTGAGE MATH');
    await expect(page.locator('footer.disclaimer .disclaimer-legal')).toContainText(
      'independent educational calculator and is not a mortgage lender, broker, or affiliated with any financial institution'
    );
    await page.click('#btn-theme');
    await expect(page.locator('#theme-popover')).toBeVisible();
    const expectedScales: Array<[string, string, string]> = [
      ['1', 'light', '#f8f9fa'],
      ['2', 'light', '#ccced2'],
      ['3', 'light', '#9ca0a8'],
      ['4', 'dark', '#303542'],
      ['5', 'dark', '#090b10']
    ];
    for (const [lvl, polarity, metaColor] of expectedScales) {
      await page.click(`[data-theme-opt="${lvl}"]`);
      const state = await page.evaluate(() => ({
        level: document.documentElement.getAttribute('data-theme-level'),
        theme: document.documentElement.getAttribute('data-theme'),
        meta: document.querySelector('meta[name="theme-color"]')?.getAttribute('content')
      }));
      expect(state).toEqual({ level: lvl, theme: polarity, meta: metaColor });
    }
    await page.keyboard.press('Escape');
    await expect(page.locator('#theme-popover')).toBeHidden();

    // 3. Leading-decimal live typing (".5" -> "0.5" with caret at end, no jump)
    const extraInput = page.locator('#in-extra');
    await extraInput.click();
    await extraInput.fill('');
    await page.keyboard.type('.50');
    await expect(extraInput).toHaveValue('0.50');

    // 4. Extra slider max stays frozen during active drag (no runaway loop), then expands cleanly on release
    const extraSlider = page.locator('#slider-extra');
    await extraSlider.scrollIntoViewIfNeeded();
    const maxBeforeDrag = await extraSlider.getAttribute('max');
    const sliderBox = (await extraSlider.boundingBox())!;
    await page.mouse.move(sliderBox.x + 10, sliderBox.y + sliderBox.height / 2);
    await page.mouse.down();
    await page.mouse.move(sliderBox.x + sliderBox.width - 2, sliderBox.y + sliderBox.height / 2, { steps: 6 });
    expect(await extraSlider.getAttribute('max')).toBe(maxBeforeDrag);
    await page.mouse.up();
    const maxAfterRelease = Number(await extraSlider.getAttribute('max'));
    expect(maxAfterRelease).toBeGreaterThan(Number(maxBeforeDrag));

    // 5. 320px narrow mobile viewport: zero horizontal overflow + >=16px inputs (prevents iOS auto-zoom)
    await page.setViewportSize({ width: 320, height: 640 });
    await page.goto('/');
    await page.click('#stat-payoff-card'); // open goal seeker
    const mobileAudit = await page.evaluate(() => {
      const renewalFs = parseFloat(getComputedStyle(document.getElementById('in-renewal-rate')!).fontSize);
      const goalYearFs = parseFloat(getComputedStyle(document.getElementById('in-goal-year')!).fontSize);
      return {
        overflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
        renewalFs,
        goalYearFs
      };
    });
    expect(mobileAudit.overflow).toBeLessThanOrEqual(0);
    expect(mobileAudit.renewalFs).toBeGreaterThanOrEqual(16);
    expect(mobileAudit.goalYearFs).toBeGreaterThanOrEqual(16);
  });

  test('Multiple lump sums via + / − toggle wording between One-time lump sum and Lump sum, update projections, hydrate from URL, and stay overflow-free on mobile', async ({
    page
  }) => {
    await page.goto('/');

    const parseMoney = (s: string) => Number(s.replace(/[^0-9.-]/g, ''));

    // Initial state: singular "One-time lump sum" & "Lump sum date", remove hidden, add visible
    await expect(page.locator('#label-onetime-lump')).toHaveText('One-time lump sum');
    await expect(page.locator('#label-onetime-date')).toHaveText('Lump sum date');
    await expect(page.locator('#btn-lump-remove-0')).toBeHidden();
    await expect(page.locator('#btn-lump-add')).toBeVisible();
    await expect(page.locator('#lump-sums-summary')).toBeHidden();

    // Enter primary one-time lump sum
    await page.fill('#in-onetime-lump', '50000');
    await page.fill('#in-onetime-date', '2027-07-01');
    const singleInterest = parseMoney((await page.locator('#out-interest').textContent()) || '0');
    await expect(page.locator('#out-hero-sub')).toContainText('$50,000 one-time');

    // Click "+" -> wording switches to numbered "Lump sum 1" / "Date", remove button appears, 2nd row appears & focuses
    await page.click('#btn-lump-add');
    await expect(page.locator('#label-onetime-lump')).toHaveText('Lump sum 1');
    await expect(page.locator('#label-onetime-date')).toHaveText('Date');
    await expect(page.locator('label[for="in-onetime-lump-2"]')).toHaveText('Lump sum 2');
    await expect(page.locator('#btn-lump-remove-0')).toBeVisible();
    await expect(page.locator('#in-onetime-lump-2')).toBeFocused();

    // Fill 2nd lump sum -> comma formatting, total summary, lower interest, hero subtitle updated
    await page.fill('#in-onetime-lump-2', '25000');
    await expect(page.locator('#in-onetime-lump-2')).toHaveValue('25,000');
    await page.fill('#in-onetime-date-2', '2028-07-01');
    const twoLumpsInterest = parseMoney((await page.locator('#out-interest').textContent()) || '0');
    expect(twoLumpsInterest).toBeLessThan(singleInterest);
    await expect(page.locator('#lump-sums-summary')).toBeVisible();
    await expect(page.locator('#lump-sums-summary')).toContainText('2 scheduled lump sums');
    await expect(page.locator('#lump-sums-summary')).toContainText('$75,000 total');
    await expect(page.locator('#out-hero-sub')).toContainText('$75,000 in 2 lump sums');

    // Add 3rd lump sum
    await page.click('#btn-lump-add');
    await page.fill('#in-onetime-lump-3', '10000');
    await page.fill('#in-onetime-date-3', '2029-07-01');
    const threeLumpsInterest = parseMoney((await page.locator('#out-interest').textContent()) || '0');
    expect(threeLumpsInterest).toBeLessThan(twoLumpsInterest);
    await expect(page.locator('#lump-sums-summary')).toContainText('$85,000 total');

    // Remove 3rd row (0-based index 2) -> still 2 rows, wording remains "Lump sum 1"
    await page.click('[data-lump-remove="2"]');
    await expect(page.locator('#label-onetime-lump')).toHaveText('Lump sum 1');
    await expect(page.locator('#in-onetime-lump-3')).toHaveCount(0);
    expect(parseMoney((await page.locator('#out-interest').textContent()) || '0')).toBe(twoLumpsInterest);

    // Remove 2nd row (0-based index 1) -> back to single row, wording reverts to "One-time lump sum" / "Lump sum date"
    await page.click('[data-lump-remove="1"]');
    await expect(page.locator('#label-onetime-lump')).toHaveText('One-time lump sum');
    await expect(page.locator('#label-onetime-date')).toHaveText('Lump sum date');
    await expect(page.locator('#btn-lump-remove-0')).toBeHidden();
    await expect(page.locator('#lump-sums-summary')).toBeHidden();
    expect(parseMoney((await page.locator('#out-interest').textContent()) || '0')).toBe(singleInterest);

    // Undo toast restores 2nd row & "Lump sum 1" wording cleanly
    await page.click('.toast-action');
    await expect(page.locator('#label-onetime-lump')).toHaveText('Lump sum 1');
    await expect(page.locator('#in-onetime-lump-2')).toHaveValue('25,000');
    expect(parseMoney((await page.locator('#out-interest').textContent()) || '0')).toBe(twoLumpsInterest);

    // Removing Row 0 promotes Row 1 to primary and reverts wording to "One-time lump sum"
    await page.click('#btn-lump-remove-0');
    await expect(page.locator('#label-onetime-lump')).toHaveText('One-time lump sum');
    await expect(page.locator('#in-onetime-lump')).toHaveValue('25,000');
    await expect(page.locator('#in-onetime-date')).toHaveValue('2028-07-01');

    // URL hydration with multiple lump sums opens directly in activated "Lump sum 1" state
    await page.goto('/?country=CA&mode=purchase&price=770000&down=154000&rate=5&years=25&once=50000&onceDate=2027-07-01&lumps=25000_2028-07-01~15000_2029-07-01');
    await expect(page.locator('#label-onetime-lump')).toHaveText('Lump sum 1');
    await expect(page.locator('#in-onetime-lump')).toHaveValue('50,000');
    await expect(page.locator('#in-onetime-lump-2')).toHaveValue('25,000');
    await expect(page.locator('#in-onetime-date-2')).toHaveValue('2028-07-01');
    await expect(page.locator('#in-onetime-lump-3')).toHaveValue('15,000');
    await expect(page.locator('#lump-sums-summary')).toContainText('$90,000 total');

    // Verify zero horizontal overflow at 375px & 320px mobile viewports with multiple lump sums active
    for (const width of [375, 320]) {
      await page.setViewportSize({ width, height: 812 });
      const overflow = await page.evaluate(
        () => document.documentElement.scrollWidth - document.documentElement.clientWidth
      );
      expect(overflow, `mobile overflow at ${width}px`).toBeLessThanOrEqual(0);
    }
  });

  test('Initial OS dark/light theme defaults to Option 5 (dark) or Option 2 (light), detects first-use country, and remembers subsequent user states', async ({
    browser
  }) => {
    // 1. Dark device + US timezone on first visit -> Option 5 (Obsidian) + US (Full term)
    const darkUsCtx = await browser.newContext({
      colorScheme: 'dark',
      timezoneId: 'America/New_York',
      locale: 'en-US'
    });
    const darkUsPage = await darkUsCtx.newPage();
    await darkUsPage.goto('/');

    const darkInitial = await darkUsPage.evaluate(() => ({
      level: document.documentElement.getAttribute('data-theme-level'),
      theme: document.documentElement.getAttribute('data-theme'),
      meta: document.querySelector('meta[name="theme-color"]')?.getAttribute('content'),
      storedTheme: localStorage.getItem('atelier:theme')
    }));
    expect(darkInitial).toEqual({
      level: '5',
      theme: 'dark',
      meta: '#090b10',
      storedTheme: null
    });
    await expect(darkUsPage.locator('#in-country')).toHaveValue('US');
    await expect(darkUsPage.locator('#in-amort')).toHaveValue('30');
    await expect(darkUsPage.locator('[data-term="0"]')).toHaveClass(/active/);
    await darkUsPage.click('#btn-theme');
    await expect(darkUsPage.locator('#theme-popover-label')).toHaveText('5 · Obsidian');
    await expect(darkUsPage.locator('[data-theme-opt="5"]')).toHaveAttribute('aria-checked', 'true');

    // Live OS toggle before manual theme choice smoothly switches to Option 2 (Pietra)
    await darkUsPage.emulateMedia({ colorScheme: 'light' });
    await expect(darkUsPage.locator('#theme-popover-label')).toHaveText('2 · Pietra');
    expect(await darkUsPage.evaluate(() => document.documentElement.getAttribute('data-theme-level'))).toBe('2');

    // User chooses Option 3 (Argilla), switches country to UK, changes price, and immediately reloads -> all states remembered
    await darkUsPage.click('[data-theme-opt="3"]');
    await darkUsPage.selectOption('#in-country', 'UK');
    await darkUsPage.fill('#in-price', '620000');
    await darkUsPage.reload();

    expect(await darkUsPage.evaluate(() => document.documentElement.getAttribute('data-theme-level'))).toBe('3');
    expect(await darkUsPage.evaluate(() => document.documentElement.getAttribute('data-theme'))).toBe('light');
    await expect(darkUsPage.locator('#in-country')).toHaveValue('UK');
    await expect(darkUsPage.locator('#in-price')).toHaveValue('620,000');
    await darkUsCtx.close();

    // 2. Light device + AU timezone (even with en-US browser language) -> Option 2 (Pietra) + Australia (offset visible)
    const lightAuCtx = await browser.newContext({
      colorScheme: 'light',
      timezoneId: 'Australia/Sydney',
      locale: 'en-US'
    });
    const lightAuPage = await lightAuCtx.newPage();
    await lightAuPage.goto('/');

    const lightInitial = await lightAuPage.evaluate(() => ({
      level: document.documentElement.getAttribute('data-theme-level'),
      theme: document.documentElement.getAttribute('data-theme'),
      meta: document.querySelector('meta[name="theme-color"]')?.getAttribute('content')
    }));
    expect(lightInitial).toEqual({ level: '2', theme: 'light', meta: '#ccced2' });
    await expect(lightAuPage.locator('#in-country')).toHaveValue('AU');
    await expect(lightAuPage.locator('#in-offset')).toBeVisible();
    await expect(lightAuPage.locator('[data-term="0"]')).toHaveClass(/active/);
    await lightAuCtx.close();

    // 3. Light device + UK timezone -> Option 2 (Pietra) + UK (£ currency, 5y term)
    const lightUkCtx = await browser.newContext({
      colorScheme: 'light',
      timezoneId: 'Europe/London',
      locale: 'en-GB'
    });
    const lightUkPage = await lightUkCtx.newPage();
    await lightUkPage.goto('/');
    await expect(lightUkPage.locator('#in-country')).toHaveValue('UK');
    await expect(lightUkPage.locator('#in-price').locator('..').locator('.prefix')).toHaveText('£');
    await expect(lightUkPage.locator('[data-term="5"]')).toHaveClass(/active/);
    await lightUkCtx.close();

    // 4. Canada first visit starts at 25 years for both "Buying a home" and "I have a mortgage"
    const caCtx = await browser.newContext({
      colorScheme: 'dark',
      timezoneId: 'America/Toronto',
      locale: 'en-CA'
    });
    const caPage = await caCtx.newPage();
    await caPage.goto('/');
    await expect(caPage.locator('#in-country')).toHaveValue('CA');
    await expect(caPage.locator('#in-amort')).toHaveValue('25');
    await expect(caPage.locator('[data-amort="25"]')).toHaveClass(/active/);
    await caPage.click('[data-mode="existing"]');
    await expect(caPage.locator('#in-amort')).toHaveValue('25');
    await expect(caPage.locator('[data-amort="25"]')).toHaveClass(/active/);
    await caCtx.close();

    // 5. New Zealand first visit: Pacific/Auckland auto-detects NZ, 30y amort, 2y term, offset account, LVR & Body corporate labels, LEM cliff nudge
    const nzCtx = await browser.newContext({
      colorScheme: 'dark',
      timezoneId: 'Pacific/Auckland',
      locale: 'en-NZ'
    });
    const nzPage = await nzCtx.newPage();
    await nzPage.goto('/');
    await expect(nzPage.locator('#in-country')).toHaveValue('NZ');
    await expect(nzPage.locator('#in-amort')).toHaveValue('30');
    await expect(nzPage.locator('[data-term="2"]')).toHaveClass(/active/);
    await expect(nzPage.locator('#renewal-title')).toHaveText('Year-2 Renewal Stress-Test');
    await expect(nzPage.locator('#in-offset')).toBeVisible();
    await expect(nzPage.locator('#ltv-badge')).toContainText('LVR');
    await expect(nzPage.locator('#out-loan-sub')).toContainText('deposit');

    // Localized housing cost labels (Council rates & Body corporate)
    await nzPage.click('#costs-section summary');
    await expect(nzPage.locator('[data-label="tax"]')).toHaveText('Council rates');
    await expect(nzPage.locator('[data-label="fees"]')).toHaveText('Body corporate');

    // Offset account reduces total interest live & updates hero subtitle
    const parseMoney = (s: string) => Number(s.replace(/[^0-9.-]/g, ''));
    const baseNzInterest = parseMoney((await nzPage.locator('#out-interest').textContent()) || '0');
    await nzPage.fill('#in-offset', '50000');
    const offsetNzInterest = parseMoney((await nzPage.locator('#out-interest').textContent()) || '0');
    expect(offsetNzInterest).toBeLessThan(baseNzInterest);
    await expect(nzPage.locator('#out-hero-sub')).toContainText('$50,000 offset');

    // 18% deposit -> Low Equity Margin note + 1-click Apply 20% deposit cliff nudge
    await nzPage.fill('#in-down-pct', '18');
    await expect(nzPage.locator('#ltv-badge')).toContainText('Low Equity (LEM)');
    await expect(nzPage.locator('#notes')).toContainText('Low Equity Margin');
    await expect(nzPage.locator('#notes')).toContainText('LVR cliff');
    await nzPage.click('.note-action-btn');
    await expect(nzPage.locator('#in-down')).toHaveValue('154,000');
    await expect(nzPage.locator('#ltv-badge')).toContainText('80.0% LVR');

    // Zero horizontal overflow on 375px mobile in NZ view
    await nzPage.setViewportSize({ width: 375, height: 812 });
    const nzOverflow = await nzPage.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth
    );
    expect(nzOverflow).toBeLessThanOrEqual(0);
    await nzCtx.close();
  });

  test('Desktop Wide Studio toggle widens canvas, composes side-by-side editorial grid, persists across reload, and hides on mobile', async ({
    page
  }) => {
    await page.setViewportSize({ width: 1920, height: 1080 });
    await page.goto('/');

    const wideBtn = page.locator('#btn-layout-wide');
    await expect(wideBtn).toBeVisible();
    await expect(wideBtn).toHaveAttribute('aria-pressed', 'false');

    const standardLayoutWidth = (await page.locator('main.layout').boundingBox())!.width;
    expect(standardLayoutWidth).toBeLessThanOrEqual(1141);

    // Enable Wide Studio layout
    await wideBtn.click();
    await expect(wideBtn).toHaveAttribute('aria-pressed', 'true');
    expect(await page.evaluate(() => document.documentElement.getAttribute('data-layout'))).toBe('wide');

    // Wait for smooth max-width transition and confirm expanded studio width & side-by-side cards
    await page.waitForTimeout(300);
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

  test('Beginner Ideas to Play With guide starts collapsed, previews live savings, applies 1-click experiments with Undo, and fits mobile cleanly', async ({
    page
  }) => {
    await page.goto('/');

    const guide = page.locator('#starter-guide');
    await expect(guide).toBeVisible();
    await expect(guide).not.toHaveAttribute('open', '');

    // Open guide -> live personalized savings appear on all 4 cards
    await page.click('#starter-guide summary');
    await expect(guide).toHaveAttribute('open', '');
    await expect(page.locator('#idea-impact-extra')).toContainText('Saves $');
    await expect(page.locator('#idea-impact-biweekly')).toContainText('Saves $');
    await expect(page.locator('#idea-impact-lump')).toContainText('Saves $');
    await expect(page.locator('#idea-impact-rate')).toContainText('Saves $');

    // All 4 inline Undo buttons stay hidden until their own box is clicked/activated
    for (const id of ['extra', 'biweekly', 'lump', 'rate']) {
      await expect(page.locator(`#btn-idea-undo-${id}`)).toBeHidden();
      await expect(page.locator(`.starter-card[data-idea="${id}"]`)).not.toHaveClass(/is-activated/);
    }

    // 1. Clicking the suggestion box itself activates +$150/mo, reveals only its Undo button, and Toast Undo hides it again
    await page.click('.starter-card[data-idea="extra"] .starter-card-title');
    await expect(page.locator('#in-extra')).toHaveValue('150');
    await expect(page.locator('#btn-idea-undo-extra')).toBeVisible();
    await expect(page.locator('#btn-idea-undo-extra')).toHaveText('↺ Undo');
    await expect(page.locator('.starter-card[data-idea="extra"]')).toHaveClass(/is-activated/);
    await expect(page.locator('#btn-idea-undo-biweekly')).toBeHidden();
    await expect(page.locator('#toast')).toBeVisible();
    await page.click('.toast-action');
    await expect(page.locator('#in-extra')).toHaveValue('');
    await expect(page.locator('#btn-idea-undo-extra')).toBeHidden();

    // 2. Activate both Extra AND Bi-weekly, then undo Extra independently without touching Bi-weekly
    await page.click('#btn-idea-extra');
    await page.click('#btn-idea-biweekly');
    await expect(page.locator('#in-extra')).toHaveValue('150');
    await expect(page.locator('#in-frequency')).toHaveValue('accelerated-bi-weekly');
    await expect(page.locator('#btn-idea-biweekly')).toHaveText('✓ Active');
    await expect(page.locator('#btn-idea-biweekly')).toBeDisabled();
    await expect(page.locator('#btn-idea-undo-extra')).toBeVisible();
    await expect(page.locator('#btn-idea-undo-biweekly')).toBeVisible();

    await page.click('#btn-idea-undo-extra');
    await expect(page.locator('#in-extra')).toHaveValue('');
    await expect(page.locator('#btn-idea-undo-extra')).toBeHidden();
    await expect(page.locator('#in-frequency')).toHaveValue('accelerated-bi-weekly');
    await expect(page.locator('#btn-idea-undo-biweekly')).toBeVisible();

    await page.click('#btn-idea-undo-biweekly');
    await expect(page.locator('#in-frequency')).toHaveValue('monthly');
    await expect(page.locator('#btn-idea-biweekly')).toBeEnabled();
    await expect(page.locator('#btn-idea-undo-biweekly')).toBeHidden();

    // 3. Lump sum clicked twice -> Undo (2) steps back cleanly one click at a time
    await page.click('#btn-idea-lump');
    await expect(page.locator('#in-onetime-lump')).toHaveValue('10,000');
    await expect(page.locator('#btn-idea-undo-lump')).toHaveText('↺ Undo');
    await page.click('#btn-idea-lump');
    await expect(page.locator('#in-onetime-lump-2')).toHaveValue('10,000');
    await expect(page.locator('#btn-idea-undo-lump')).toHaveText('↺ Undo (2)');
    await page.click('#btn-idea-undo-lump');
    await expect(page.locator('#in-onetime-lump-2')).toHaveCount(0);
    await expect(page.locator('#in-onetime-lump')).toHaveValue('10,000');
    await expect(page.locator('#btn-idea-undo-lump')).toHaveText('↺ Undo');
    await page.click('#btn-idea-undo-lump');
    await expect(page.locator('#in-onetime-lump')).toHaveValue('');
    await expect(page.locator('#btn-idea-undo-lump')).toBeHidden();

    // 4. Rate box click -> drops rate from 5% to 4.5%, inline Undo restores 5% and hides Undo
    await page.click('.starter-card[data-idea="rate"] .starter-card-title');
    await expect(page.locator('#in-rate')).toHaveValue('4.5');
    await expect(page.locator('#btn-idea-undo-rate')).toBeVisible();
    await page.click('#btn-idea-undo-rate');
    await expect(page.locator('#in-rate')).toHaveValue('5');
    await expect(page.locator('#btn-idea-undo-rate')).toBeHidden();

    // 5. Manual form edit clears stale inline Undo on that box
    await page.click('#btn-idea-extra');
    await expect(page.locator('#btn-idea-undo-extra')).toBeVisible();
    await page.fill('#in-extra', '400');
    await expect(page.locator('#btn-idea-undo-extra')).toBeHidden();

    // Re-activate Extra & Bi-weekly, reload page, and confirm Undo persists across reload
    await page.fill('#in-extra', '0');
    await page.click('#btn-idea-extra');
    await page.click('#btn-idea-biweekly');
    await page.click('#btn-idea-lump');
    await expect(page.locator('#btn-idea-undo-extra')).toBeVisible();
    await expect(page.locator('#btn-idea-undo-biweekly')).toBeVisible();
    await expect(page.locator('#btn-idea-undo-lump')).toBeVisible();

    await page.reload();
    await page.click('#starter-guide summary');
    await expect(page.locator('#btn-idea-undo-extra')).toBeVisible();
    await expect(page.locator('#btn-idea-undo-biweekly')).toBeVisible();
    await expect(page.locator('#btn-idea-undo-lump')).toBeVisible();

    // When accelerated-bi-weekly is present without an experiment undo stack, Active card does not show a false Undo button
    await page.evaluate(() => localStorage.removeItem('truemortgage:idea-undo:v1'));
    await page.reload();
    await page.click('#starter-guide summary');
    await expect(page.locator('#btn-idea-biweekly')).toHaveText('✓ Active');
    await expect(page.locator('#btn-idea-undo-biweekly')).toBeHidden();
    await page.selectOption('#in-frequency', 'monthly');
    await expect(page.locator('#in-frequency')).toHaveValue('monthly');

    // Re-activate two boxes so mobile overflow check also verifies inline Undo layout
    await page.click('#btn-idea-biweekly');
    await page.click('#btn-idea-lump');
    await expect(page.locator('#btn-idea-undo-biweekly')).toBeVisible();
    await expect(page.locator('#btn-idea-undo-lump')).toBeVisible();

    // Footer link opens Reverse Goal-Seeker
    await page.click('#btn-idea-goal');
    await expect(page.locator('#goal-seeker-card')).toBeVisible();

    // Zero horizontal overflow on 375px & 320px mobile with guide expanded
    for (const width of [375, 320]) {
      await page.setViewportSize({ width, height: 812 });
      const overflow = await page.evaluate(
        () => document.documentElement.scrollWidth - document.documentElement.clientWidth
      );
      expect(overflow, `mobile overflow at ${width}px with guide open`).toBeLessThanOrEqual(0);
    }
  });

  test('Home button opens Atelier Suite switcher to /wealth/ subfolder (same tab), preserves both apps state live, and isolates storage keys', async ({
    page
  }) => {
    const failedUrls: string[] = [];
    page.on('response', (res) => {
      if (res.status() >= 400) failedUrls.push(`${res.status()} ${res.url()}`);
    });

    await page.goto('/');

    const trigger = page.locator('#btn-suite-menu');
    const popover = page.locator('#suite-popover');
    const wealthLink = page.locator('#link-suite-wealth');

    await expect(trigger).toBeVisible();
    await expect(popover).toBeHidden();

    // Open suite switcher via Home button
    await trigger.click();
    await expect(popover).toBeVisible();
    await expect(trigger).toHaveAttribute('aria-expanded', 'true');
    const homeBtnColor = await trigger.evaluate((el) => getComputedStyle(el).color);
    const menuHouseColor = await page.locator('.suite-icon-mortgage').evaluate((el) => getComputedStyle(el).color);
    expect(homeBtnColor).toBe(menuHouseColor);
    await expect(wealthLink).toHaveAttribute('href', '/wealth/');
    await expect(wealthLink).not.toHaveAttribute('target', '_blank');
    const stocksLink = page.locator('#link-suite-stocks');
    await expect(stocksLink).toHaveAttribute('href', '/stocks/');
    await expect(stocksLink).not.toHaveAttribute('target', '_blank');

    // Opening Theme popover cleanly closes Suite popover
    await page.click('#btn-theme');
    await expect(page.locator('#theme-popover')).toBeVisible();
    await expect(popover).toBeHidden();

    // Re-open via brand title, then close via Escape
    await page.click('#brand-trigger');
    await expect(popover).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(popover).toBeHidden();

    // Edit mortgage extra payment (within debounce window) and navigate LIVE to /wealth/
    await page.fill('#in-extra', '375');
    await trigger.click();
    await expect(popover).toBeVisible();
    await Promise.all([page.waitForURL('**/wealth/**'), wealthLink.click()]);

    // Verify TrueWealth loads cleanly at /wealth/ and edits independently
    await expect(page.locator('.brand-name')).toHaveText('TRUE WEALTH');
    await expect(page.locator('#out-ending-wealth')).toContainText('$');
    await page.fill('#in-contribution', '775');

    // Switch LIVE back to True Mortgage Math via TrueWealth's Home button
    await page.click('#btn-suite-menu');
    await expect(page.locator('#link-suite-mortgage')).toHaveAttribute('href', '/');
    await Promise.all([page.waitForURL((u) => u.pathname === '/'), page.click('#link-suite-mortgage')]);

    // Mortgage figures were preserved across same-tab switch AND TrueWealth figures coexist with zero key collision
    await expect(page.locator('#in-extra')).toHaveValue('375');
    const storageAudit = await page.evaluate(() => {
      const mtg = JSON.parse(localStorage.getItem('truemortgage:v5.1') || '{}');
      const wealth = JSON.parse(localStorage.getItem('truewealth:v1.0') || '{}');
      return { extraMonthly: mtg.extraMonthly, contributionAmount: wealth.contributionAmount };
    });
    expect(storageAudit.extraMonthly).toBe(375);
    expect(storageAudit.contributionAmount).toBe(775);
    expect(failedUrls, 'zero 404s across / and /wealth/').toEqual([]);

    // Zero horizontal overflow on 375px & 320px mobile with Suite popover open
    await page.click('#btn-suite-menu');
    await expect(page.locator('#suite-popover')).toBeVisible();
    for (const width of [375, 320]) {
      await page.setViewportSize({ width, height: 812 });
      const overflow = await page.evaluate(
        () => document.documentElement.scrollWidth - document.documentElement.clientWidth
      );
      expect(overflow, `mobile overflow at ${width}px with suite menu open`).toBeLessThanOrEqual(0);
    }
  });

  test('Hero subtitle, tucked lazy theme icon menu, Share privacy tooltip, Open Graph tags, dynamic country localization, and collapsible Math & FAQ section', async ({
    page
  }) => {
    await page.goto('/');

    // 1. Clear 1-sentence hero subtitle directly inside the top header beneath TRUE MORTGAGE MATH (above the fold on desktop & mobile)
    const subtitle = page.locator('header.app-header #app-hero-subtitle');
    await expect(subtitle).toBeVisible();
    await expect(subtitle).toContainText('100% private in your browser');
    const brandBox = (await page.locator('h1.brand-name').boundingBox())!;
    const subBox = (await subtitle.boundingBox())!;
    const formBox = (await page.locator('form.inputs').boundingBox())!;
    expect(subBox.y).toBeGreaterThan(brandBox.y);
    expect(subBox.y + subBox.height).toBeLessThanOrEqual(formBox.y + 1);
    expect(subBox.y + subBox.height).toBeLessThan(200);

    // Also verify subtitle sits above the fold above form.inputs on 375x812 mobile
    await page.setViewportSize({ width: 375, height: 812 });
    const mobSubBox = (await subtitle.boundingBox())!;
    const mobFormBox = (await page.locator('form.inputs').boundingBox())!;
    expect(mobSubBox.y + mobSubBox.height).toBeLessThanOrEqual(mobFormBox.y + 1);
    expect(mobSubBox.y + mobSubBox.height).toBeLessThan(180);
    await page.setViewportSize({ width: 1440, height: 900 });

    // 2. Theme switcher is tucked as a quiet utility icon button and lazily hydrated (no inline Luminance text in initial DOM)
    await expect(page.locator('#btn-theme.btn-header-utility')).toBeVisible();
    await expect(page.locator('#theme-popover')).toBeHidden();
    expect(await page.locator('#theme-popover').innerHTML()).toBe('');
    await page.click('#btn-theme');
    await expect(page.locator('#theme-popover')).toBeVisible();
    await expect(page.locator('#theme-scale [data-theme-opt]')).toHaveCount(5);
    await page.keyboard.press('Escape');
    await expect(page.locator('#theme-popover')).toBeHidden();

    // 3. Open Graph, Twitter Card, and WebApplication + FAQPage JSON-LD metadata are valid and complete
    const metaAudit = await page.evaluate(() => ({
      canonical: document.querySelector('link[rel="canonical"]')?.getAttribute('href'),
      ogSiteName: document.querySelector('meta[property="og:site_name"]')?.getAttribute('content'),
      ogTitle: document.querySelector('meta[property="og:title"]')?.getAttribute('content'),
      ogDesc: document.querySelector('meta[property="og:description"]')?.getAttribute('content'),
      ogImageType: document.querySelector('meta[property="og:image:type"]')?.getAttribute('content'),
      ogImageWidth: document.querySelector('meta[property="og:image:width"]')?.getAttribute('content'),
      ogImageHeight: document.querySelector('meta[property="og:image:height"]')?.getAttribute('content'),
      ogImageAlt: document.querySelector('meta[property="og:image:alt"]')?.getAttribute('content'),
      twitterCard: document.querySelector('meta[name="twitter:card"]')?.getAttribute('content'),
      jsonLd: document.querySelector('script[type="application/ld+json"]')?.textContent || ''
    }));
    expect(metaAudit.canonical).toBe('https://truemortgagemath.com/');
    expect(metaAudit.ogSiteName).toBe('True Mortgage Math');
    expect(metaAudit.ogTitle).toContain('True Mortgage Math');
    expect(metaAudit.ogDesc).toContain('100% private');
    expect(metaAudit.ogImageType).toBe('image/png');
    expect(metaAudit.ogImageWidth).toBe('1200');
    expect(metaAudit.ogImageHeight).toBe('630');
    expect(metaAudit.ogImageAlt).toContain('True Mortgage Math');
    expect(metaAudit.twitterCard).toBe('summary_large_image');
    const parsedLd = JSON.parse(metaAudit.jsonLd) as {
      '@graph': Array<{ '@type': string; isAccessibleForFree?: boolean; mainEntity?: Array<{ name: string }> }>;
    };
    const webAppLd = parsedLd['@graph'].find((n) => n['@type'] === 'WebApplication');
    const faqLd = parsedLd['@graph'].find((n) => n['@type'] === 'FAQPage');
    expect(webAppLd?.isAccessibleForFree).toBe(true);
    expect(faqLd?.mainEntity?.length).toBeGreaterThanOrEqual(8);
    // Every visible <details class="faq-item"> question matches an entry in FAQPage JSON-LD
    const visibleFaqQuestions = await page.locator('.faq-item .faq-question').allTextContents();
    for (const q of visibleFaqQuestions) {
      expect(faqLd!.mainEntity!.some((item) => item.name.trim() === q.trim()), `JSON-LD includes FAQ "${q}"`).toBe(true);
    }

    // 3b. Prepayment timing helper reacts dynamically to BOTH Beginning/End toggles (monthly & yearly) and Reset
    await page.click('[data-lump-timing="start"]');
    await expect(page.locator('#lump-sum-hint')).toContainText('beginning of each loan year');
    await page.click('[data-extra-timing="start"]');
    await expect(page.locator('#lump-sum-hint')).toContainText('beginning of each month');
    await expect(page.locator('#lump-sum-hint')).toContainText('beginning of each loan year');
    await page.click('#btn-reset');
    await expect(page.locator('#lump-sum-hint')).toContainText('end of each month');
    await expect(page.locator('#lump-sum-hint')).toContainText('end of each loan year');

    // 3c. Renewal Stress-Test stays fully hidden (hidden + aria-hidden + inert + cleared) when Full term is selected
    await expect(page.locator('#renewal-card')).toBeVisible();
    await page.click('[data-term="0"]');
    await expect(page.locator('[data-term="0"]')).toHaveAttribute('aria-pressed', 'true');
    const renewalFullAudit = await page.evaluate(() => {
      const card = document.getElementById('renewal-card') as HTMLElement;
      return {
        hidden: card.hidden,
        ariaHidden: card.getAttribute('aria-hidden'),
        inert: card.inert,
        display: getComputedStyle(card).display,
        balanceText: document.getElementById('out-renewal-balance')?.textContent
      };
    });
    expect(renewalFullAudit).toEqual({
      hidden: true,
      ariaHidden: 'true',
      inert: true,
      display: 'none',
      balanceText: '—'
    });
    await page.emulateMedia({ media: 'print' });
    await expect(page.locator('#renewal-card')).toBeHidden();
    await page.emulateMedia({ media: 'screen' });
    await page.click('[data-term="5"]');
    await expect(page.locator('#renewal-card')).toBeVisible();
    expect(await page.locator('#renewal-card').getAttribute('aria-hidden')).toBeNull();

    // 3d. Abbreviated responsive table spans (.th-short, .date-yr-short) carry aria-hidden="true" in both Yearly & Monthly views
    await page.click('details.schedule > summary');
    const yearlyTableA11y = await page.evaluate(() => {
      const shorts = Array.from(document.querySelectorAll('#schedule-table .th-short, #schedule-table .date-yr-short'));
      return {
        count: shorts.length,
        allHidden: shorts.every((el) => el.getAttribute('aria-hidden') === 'true')
      };
    });
    expect(yearlyTableA11y.count).toBeGreaterThan(10);
    expect(yearlyTableA11y.allHidden).toBe(true);

    await page.click('[data-schedule-view="monthly"]');
    const monthlyTableA11y = await page.evaluate(() => {
      const shorts = Array.from(document.querySelectorAll('#schedule-table .th-short, #schedule-table .date-yr-short'));
      return {
        count: shorts.length,
        allHidden: shorts.every((el) => el.getAttribute('aria-hidden') === 'true')
      };
    });
    expect(monthlyTableA11y.count).toBeGreaterThan(20);
    expect(monthlyTableA11y.allHidden).toBe(true);
    await page.click('[data-schedule-view="yearly"]');
    await page.click('details.schedule > summary');

    // 4. Share privacy tooltip reinforces client-side URL encoding
    const shareBtn = page.locator('#btn-share');
    const shareTooltip = page.locator('#share-tooltip');
    await expect(shareBtn).toHaveAttribute('aria-describedby', 'share-tooltip');
    await expect(shareTooltip).toContainText('Encodes your scenario in the link — nothing is saved on a server');
    await shareBtn.hover();
    await expect(shareTooltip).toHaveCSS('visibility', 'visible');

    // 5. Dynamic country field localization & defaults
    // Canada (default): Down payment, Amortization, Term (5y active), Renewal visible, Mortgage Default Insurance (CMHC)
    await expect(page.locator('[data-label="down"]')).toHaveText('Down payment');
    await expect(page.locator('[data-label="amort"]')).toHaveText('Amortization');
    await expect(page.locator('[data-label="term"]')).toHaveText('Term');
    await expect(page.locator('#renewal-card')).toBeVisible();
    await page.click('#costs-section summary');
    await expect(page.locator('#out-cmhc-field')).toBeVisible();
    await expect(page.locator('#out-cmhc-field')).toHaveValue('0% · Not required');
    await expect(page.locator('#in-pmi')).toBeHidden();
    await expect(page.locator('#in-lmi')).toBeHidden();
    await page.fill('#in-down-pct', '10');
    await expect(page.locator('#out-cmhc-field')).toHaveValue(/3\.10%/);
    await page.fill('#in-down-pct', '20');

    // United States: Loan term (30y), Rate lock (5y/7y/10y/Full with Full active), Renewal hidden, Homeowners insurance, HOA fees, PMI visible
    await page.selectOption('#in-country', 'US');
    await expect(page.locator('[data-label="amort"]')).toHaveText('Loan term');
    await expect(page.locator('[data-label="term"]')).toHaveText('Rate lock');
    await expect(page.locator('[data-term="7"]')).toBeVisible();
    await expect(page.locator('[data-term="10"]')).toBeVisible();
    await expect(page.locator('[data-term="2"]')).toBeHidden();
    await expect(page.locator('[data-term="0"]')).toHaveClass(/active/);
    await expect(page.locator('#renewal-card')).toBeHidden();
    await expect(page.locator('[data-label="ins"]')).toHaveText('Homeowners insurance');
    await expect(page.locator('[data-label="fees"]')).toHaveText('HOA fees');
    await expect(page.locator('#in-pmi')).toBeVisible();
    await expect(page.locator('#out-cmhc-field')).toBeHidden();
    await expect(page.locator('#in-lmi')).toBeHidden();
    await page.click('[data-term="7"]');
    await expect(page.locator('#renewal-card')).toBeVisible();
    await expect(page.locator('#renewal-title')).toHaveText('Year-7 Rate-Reset Stress-Test');

    // Australia: Deposit, Loan term (30y), Fixed period (Full active), Building insurance, Strata fees, LMI rate visible + LVR cliff nudge
    await page.selectOption('#in-country', 'AU');
    await expect(page.locator('[data-label="down"]')).toHaveText('Deposit');
    await expect(page.locator('[data-label="term"]')).toHaveText('Fixed period');
    await expect(page.locator('[data-label="ins"]')).toHaveText('Building insurance');
    await expect(page.locator('[data-label="fees"]')).toHaveText('Strata fees');
    await expect(page.locator('#renewal-card')).toBeHidden();
    await expect(page.locator('#in-lmi')).toBeVisible();
    await expect(page.locator('#in-lmi')).toHaveValue('2');
    await expect(page.locator('#in-pmi')).toBeHidden();
    await expect(page.locator('#out-cmhc-field')).toBeHidden();
    await page.fill('#in-down-pct', '18');
    await expect(page.locator('#ltv-badge')).toContainText('LMI Required');
    await expect(page.locator('#out-loan-sub')).toContainText('LMI');
    await expect(page.locator('#notes')).toContainText('Lenders Mortgage Insurance (LMI)');
    await expect(page.locator('#notes')).toContainText('LVR cliff');

    // United Kingdom: Deposit, Mortgage term (25y), Fixed deal (5y active), Remortgage Stress-Test, Council tax, Buildings insurance, no PMI/CMHC/LMI
    await page.selectOption('#in-country', 'UK');
    await expect(page.locator('[data-label="down"]')).toHaveText('Deposit');
    await expect(page.locator('[data-label="amort"]')).toHaveText('Mortgage term');
    await expect(page.locator('[data-label="term"]')).toHaveText('Fixed deal');
    await expect(page.locator('#renewal-title')).toHaveText('Year-5 Remortgage Stress-Test');
    await expect(page.locator('[data-label="ins"]')).toHaveText('Buildings insurance');
    await expect(page.locator('#in-pmi')).toBeHidden();
    await expect(page.locator('#out-cmhc-field')).toBeHidden();
    await expect(page.locator('#in-lmi')).toBeHidden();

    // 6. Collapsible "How the Math Works" & FAQ section below the calculator
    const mathFaq = page.locator('#math-faq-details');
    await expect(mathFaq).toBeVisible();
    await expect(mathFaq).not.toHaveAttribute('open', '');
    await page.click('#math-faq-details > summary');
    await expect(mathFaq).toHaveAttribute('open', '');
    await expect(mathFaq).toContainText('Compounding rules by country');
    await expect(mathFaq).toContainText('Accelerated vs. regular bi-weekly & weekly');
    await expect(mathFaq).toContainText('Renewal stress-testing & fixed terms');
    await expect(mathFaq).toContainText('Offset accounts');

    // Expand an inner FAQ item
    const firstFaq = page.locator('.faq-item').first();
    await firstFaq.locator('summary').click();
    await expect(firstFaq).toHaveAttribute('open', '');

    // Print mode hides Math & FAQ section cleanly
    await page.emulateMedia({ media: 'print' });
    await expect(page.locator('#math-faq-section')).toBeHidden();
    await page.emulateMedia({ media: 'screen' });
    await expect(page.locator('#math-faq-section')).toBeVisible();

    // Zero horizontal overflow on 375px & 320px mobile with Math & FAQ + Schedule open
    await page.click('details.schedule > summary');
    for (const width of [375, 320]) {
      await page.setViewportSize({ width, height: 812 });
      const overflow = await page.evaluate(
        () => document.documentElement.scrollWidth - document.documentElement.clientWidth
      );
      expect(overflow, `mobile overflow at ${width}px with Math & FAQ + Schedule open`).toBeLessThanOrEqual(0);
    }
  });

  test('Lightweight country-preset URLs (?country=ca, ?country=au, ?country=uk, ?country=nz) load localized defaults cleanly', async ({
    page
  }) => {
    await page.goto('/?country=au');
    await expect(page.locator('#in-country')).toHaveValue('AU');
    await expect(page.locator('#in-amort')).toHaveValue('30');
    await expect(page.locator('[data-term="0"]')).toHaveClass(/active/);
    await expect(page.locator('#renewal-card')).toBeHidden();
    await expect(page.locator('#in-offset')).toBeVisible();
    await expect(page.locator('[data-country-preset="AU"]')).toHaveAttribute('aria-current', 'page');
    expect(await page.title()).toContain('Australia');

    await page.goto('/?country=uk');
    await expect(page.locator('#in-country')).toHaveValue('UK');
    await expect(page.locator('#in-amort')).toHaveValue('25');
    await expect(page.locator('[data-term="5"]')).toHaveClass(/active/);
    await expect(page.locator('#renewal-card')).toBeVisible();
    await expect(page.locator('#renewal-title')).toHaveText('Year-5 Remortgage Stress-Test');
    await expect(page.locator('[data-country-preset="UK"]')).toHaveAttribute('aria-current', 'page');
    expect(await page.title()).toContain('United Kingdom');

    await page.goto('/?country=ca');
    await expect(page.locator('#in-country')).toHaveValue('CA');
    await expect(page.locator('#in-amort')).toHaveValue('25');
    await expect(page.locator('[data-term="5"]')).toHaveClass(/active/);
    await expect(page.locator('[data-country-preset="CA"]')).toHaveAttribute('aria-current', 'page');
    expect(await page.title()).toContain('Canada');
  });

  test('Guaranteed tax-free return badges, UK £ parity across UI/charts/CSV/print, prepayment-cap caveat, dark-theme print audit, 1200x630 PNG OG image, mobile CLS guard, and footer feedback link', async ({
    page
  }) => {
    await page.goto('/');

    // 1. Guaranteed tax-free return badges are surfaced immediately with $0 extra payment (drawer + Extra Impact tab)
    const payoffBadge = page.locator('#payoff-return-badge');
    await expect(payoffBadge).toBeVisible();
    await expect(payoffBadge).toContainText('5.06% tax-free');
    await expect(payoffBadge).toContainText('35%–47%');

    await page.click('#chart-tab-5');
    const extraBadge = page.locator('#extra-impact-return-badge');
    await expect(extraBadge).toBeVisible();
    await expect(extraBadge).toContainText('5.06% tax-free');
    await expect(extraBadge).toContainText('35%–47% marginal brackets');

    // Prepayment-cap caveat is visible in Pay it off faster drawer and localizes per country
    const capHint = page.locator('#prepay-cap-hint');
    await expect(capHint).toBeVisible();
    await expect(capHint).toContainText('10%–20%/yr');

    // 2. Switch to United Kingdom -> verify £ everywhere (inputs, hero, stats, starter guide, tooltips, CSV, print)
    await page.selectOption('#in-country', 'UK');
    await expect(capHint).toContainText('10%/yr');
    await expect(capHint).toContainText('Early Repayment Charges');

    const currencyPrefixes = await page.locator('[data-currency]:visible').allTextContents();
    expect(currencyPrefixes.length).toBeGreaterThanOrEqual(5);
    expect(currencyPrefixes.every((s) => s.trim() === '£')).toBe(true);

    await page.fill('#in-extra', '200');
    await expect(page.locator('#out-payment')).toContainText('£');
    await expect(page.locator('#out-loan')).toContainText('£');
    await expect(page.locator('#out-interest')).toContainText('£');
    await expect(page.locator('#out-savings-title')).toContainText('£');
    await expect(page.locator('#out-savings-return')).toContainText('35%–47% marginal brackets');
    await expect(page.locator('#out-repay-ratio')).toContainText('repaid per £1 borrowed');

    // Open Ideas to Play With in UK mode -> £ and "pound" wording, zero "$"
    await page.click('#starter-guide summary');
    const starterText = (await page.locator('#starter-guide').textContent()) || '';
    expect(starterText).toContain('£5-a-day');
    expect(starterText).toContain('Every extra pound');
    expect(starterText).toContain('£150/mo');
    expect(starterText).toContain('£10,000');
    expect(starterText).not.toContain('$');

    // Chart tooltip on Extra Impact in UK mode uses £ and zero "$"
    const viewport = page.locator('#chart-carousel-viewport');
    await viewport.scrollIntoViewIfNeeded();
    await viewport.focus();
    await page.keyboard.press('ArrowDown');
    const tooltip = page.locator('.chart-floating-tooltip');
    await expect(tooltip).toBeVisible();
    await expect(tooltip).toContainText('£');
    const tooltipText = (await tooltip.textContent()) || '';
    expect(tooltipText).not.toContain('$');
    await page.keyboard.press('Escape');

    // Download UK CSV -> verify 6 self-documenting header rows + £ column headers + zero "$"
    const [download] = await Promise.all([page.waitForEvent('download'), page.click('#btn-csv')]);
    expect(download.suggestedFilename()).toBe('truemortgagemath-UK-616k-5pct.csv');
    const csvStream = await download.createReadStream();
    const chunks: Buffer[] = [];
    for await (const chunk of csvStream) chunks.push(Buffer.from(chunk));
    const csvContent = Buffer.concat(chunks).toString('utf8').replace(/^\uFEFF/, '');
    const csvLines = csvContent.split('\n');
    expect(csvLines[0]).toContain('United Kingdom (GBP · £)');
    expect(csvLines[1]).toContain('£770,000');
    expect(csvLines[2]).toContain('£616,000');
    expect(csvLines[3]).toContain('monthly compounding');
    expect(csvLines[4]).toContain('Monthly');
    expect(csvLines[5]).toContain('+£200/mo');
    expect(csvLines[7]).toContain('Payment (£)');
    expect(csvLines[7]).toContain('Cumulative Principal Paid (£)');
    expect(csvContent).not.toContain('$');

    // 3. Dark luminance theme (Scale 5 Obsidian) + Print Statement audit: clean white background, dark text, zero UI chrome
    await page.click('#btn-theme');
    await page.click('[data-theme-opt="5"]');
    await page.click('#math-faq-details > summary');
    await page.evaluate(() => window.dispatchEvent(new Event('beforeprint')));
    await page.emulateMedia({ media: 'print' });

    const printAudit = await page.evaluate(() => {
      const bodyStyle = getComputedStyle(document.body);
      const heroStyle = getComputedStyle(document.querySelector('.hero')!);
      return {
        bodyBg: bodyStyle.backgroundColor,
        bodyColor: bodyStyle.color,
        heroBg: heroStyle.backgroundColor,
        heroColor: heroStyle.color,
        printMeta: document.getElementById('out-print-meta')?.textContent || ''
      };
    });
    expect(printAudit.bodyBg).toBe('rgb(255, 255, 255)');
    expect(printAudit.bodyColor).toBe('rgb(0, 0, 0)');
    expect(printAudit.heroBg).toBe('rgb(255, 255, 255)');
    expect(printAudit.heroColor).toBe('rgb(0, 0, 0)');
    expect(printAudit.printMeta).toContain('£');
    expect(printAudit.printMeta).not.toContain('$');

    for (const selector of [
      '#btn-suite-menu',
      '.brand-tag',
      '#suite-popover',
      '#theme-popover',
      '.header-actions',
      '#starter-guide',
      '.chart-tabs',
      '.chart-footer',
      '#math-faq-section',
      '.country-preset-nav',
      '#link-report-edge-case'
    ]) {
      await expect(page.locator(selector), `${selector} should be hidden in print mode`).toBeHidden();
    }

    await page.emulateMedia({ media: 'screen' });
    await page.evaluate(() => window.dispatchEvent(new Event('afterprint')));
    await page.keyboard.press('Escape');

    // 4. Verify 1200x630 true PNG OG image binary header & dimensions
    const ogRes = await page.request.get('/assets/og-image.png');
    expect(ogRes.ok()).toBe(true);
    const ogBuf = await ogRes.body();
    expect(ogBuf[0]).toBe(0x89);
    expect(ogBuf[1]).toBe(0x50);
    expect(ogBuf[2]).toBe(0x4e);
    expect(ogBuf[3]).toBe(0x47);
    expect(ogBuf.readUInt32BE(16)).toBe(1200);
    expect(ogBuf.readUInt32BE(20)).toBe(630);

    // 5. Verify zero-tracker footer feedback link
    const feedbackLink = page.locator('#link-report-edge-case');
    await expect(feedbackLink).toBeVisible();
    await expect(feedbackLink).toHaveText('Report a math edge case');
    await expect(feedbackLink).toHaveAttribute('href', /github\.com\/RichardMalo\/MTGV5\/issues\/new/);
    await expect(feedbackLink).toHaveAttribute('target', '_blank');
    await expect(feedbackLink).toHaveAttribute('rel', 'noopener noreferrer');

    // 6. Verify mobile CLS min-height reservation on chart container & zero overflow at 375px and 320px
    for (const width of [375, 320]) {
      await page.setViewportSize({ width, height: 812 });
      const clsAudit = await page.evaluate(() => ({
        chartMinH: parseFloat(getComputedStyle(document.getElementById('chart-balance')!).minHeight),
        viewportMinH: parseFloat(getComputedStyle(document.getElementById('chart-carousel-viewport')!).minHeight),
        cardMinH: parseFloat(getComputedStyle(document.getElementById('chart-card')!).minHeight),
        overflow: document.documentElement.scrollWidth - document.documentElement.clientWidth
      }));
      expect(clsAudit.chartMinH).toBeGreaterThanOrEqual(240);
      expect(clsAudit.viewportMinH).toBeGreaterThanOrEqual(270);
      expect(clsAudit.cardMinH).toBeGreaterThanOrEqual(400);
      expect(clsAudit.overflow, `mobile overflow at ${width}px`).toBeLessThanOrEqual(0);
    }
  });

  test('Verifies skip-link visibility, inset schedule focus outline, visible Renewal inert cleanup, and sub-year payoff pill accuracy', async ({
    page
  }) => {
    await page.setViewportSize({ width: 1280, height: 860 });
    await page.goto('/');

    // 1. Skip link translates into viewport on focus
    await page.locator('.skip-link').focus();
    const skipBox = (await page.locator('.skip-link').boundingBox())!;
    expect(skipBox.y).toBeGreaterThanOrEqual(0);

    // 2. Visible Renewal card has no stale inert attribute (Safari 14.1–15.4 & Firefox < 112 safety)
    await expect(page.locator('#renewal-card')).toBeVisible();
    expect(await page.locator('#renewal-card').getAttribute('inert')).toBeNull();

    // 3. Schedule row focus ring uses inset outline-offset: -2px (never clipped by .table-wrap overflow: hidden)
    const firstRow = page.locator('#schedule-body tr.schedule-row-interactive').first();
    await firstRow.focus();
    const outlineOffset = await firstRow.evaluate((el) => getComputedStyle(el).outlineOffset);
    expect(outlineOffset).toBe('-2px');

    // 4. Sub-year loan with unapplied end-of-year annualLumpSum keeps #payoff-status-pill hidden
    await page.goto('/?country=CA&mode=existing&balance=100000&rate=5&years=0.5&lump=25000&lumpTiming=end');
    await expect(page.locator('#payoff-status-pill')).toBeHidden();
  });
});
