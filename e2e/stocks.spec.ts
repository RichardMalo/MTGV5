import { expect, test, type Page } from '@playwright/test';

async function mockMarketNetwork(page: Page) {
  await page.route('**/api/market/quotes**', async (route) => {
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        source: 'mock-test',
        timestamp: Date.now(),
        quotes: [
          {
            symbol: 'AAPL',
            shortName: 'Apple Inc.',
            longName: 'Apple Inc.',
            fullExchangeName: 'NASDAQ',
            currency: 'USD',
            regularMarketPrice: 235.5,
            regularMarketPreviousClose: 232.0,
            regularMarketChange: 3.5,
            regularMarketChangePercent: 1.51,
            trailingPE: 34.2,
            dividendYield: 0.0044,
            regularMarketTime: Math.floor(Date.now() / 1000)
          },
          {
            symbol: 'RY.TO',
            shortName: 'Royal Bank of Canada',
            longName: 'Royal Bank of Canada',
            fullExchangeName: 'Toronto',
            currency: 'CAD',
            regularMarketPrice: 174.0,
            regularMarketPreviousClose: 172.5,
            regularMarketChange: 1.5,
            regularMarketChangePercent: 0.87,
            trailingPE: 14.5,
            dividendYield: 0.034,
            regularMarketTime: Math.floor(Date.now() / 1000)
          },
          {
            symbol: 'USDCAD=X',
            shortName: 'USD/CAD',
            currency: 'CAD',
            regularMarketPrice: 1.4,
            regularMarketPreviousClose: 1.4,
            regularMarketChange: 0,
            regularMarketChangePercent: 0
          }
        ]
      })
    });
  });

  await page.route('**/api/market/search**', async (route) => {
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ quotes: [] })
    });
  });

  await page.route('https://scanner.tradingview.com/**', async (route) => {
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ data: [] })
    });
  });
}

test.describe('True Stock Tracker (/stocks/) Atelier Suite Integration & E2E', () => {
  test('serves /stocks/ and static assets with zero 404s, canonical metadata, and distinct matching Amethyst icon color', async ({
    page
  }) => {
    const failedUrls: string[] = [];
    page.on('response', (res) => {
      if (res.status() >= 400) failedUrls.push(`${res.status()} ${res.url()}`);
    });

    // Both /stocks and /stocks/ resolve to True Stock Tracker
    await page.goto('/stocks');
    expect(new URL(page.url()).pathname).toMatch(/^\/stocks\/?$/);
    await expect(page.locator('h1.brand-name')).toHaveText('TRUE STOCK TRACKER');

    const html = await page.content();
    expect(html).toContain('https://truemortgagemath.com/stocks/');

    for (const asset of ['/stocks/favicon.svg', '/stocks/manifest.json']) {
      const res = await page.request.get(asset);
      expect(res.ok(), `stocks asset ${asset} should return 200`).toBe(true);
    }

    // Verify Suite icon color matches brand emblem color and all 3 suite tools have distinct colors
    await page.click('#btn-suite-menu');
    await expect(page.locator('#suite-popover')).toBeVisible();
    const colors = await page.evaluate(() => ({
      emblem: getComputedStyle(document.getElementById('btn-suite-menu')!).color,
      mortgage: getComputedStyle(document.querySelector('.suite-icon-mortgage')!).color,
      wealth: getComputedStyle(document.querySelector('.suite-icon-wealth')!).color,
      stocks: getComputedStyle(document.querySelector('.suite-icon-stocks')!).color
    }));
    expect(colors.emblem).toBe(colors.stocks);
    expect(colors.stocks).not.toBe(colors.mortgage);
    expect(colors.stocks).not.toBe(colors.wealth);
    expect(colors.mortgage).not.toBe(colors.wealth);

    expect(failedUrls, 'zero 4xx/5xx responses on /stocks/ load').toEqual([]);
  });

  test('Mortgage (/), TrueWealth (/wealth/), and True Stock Tracker (/stocks/) share pixel-aligned header, Suite popover, 5-scale theme, and Wide Studio transitions', async ({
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

    const sharedDesktopSelectors = ['.app-header', '#btn-suite-menu', '#btn-share', '#btn-theme', '#btn-layout-wide', '#btn-print'];

    // 1. Desktop Standard (1440x900)
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto('/');
    await page.click('#btn-theme');
    await page.click('[data-theme-opt="3"]'); // Argilla
    await page.keyboard.press('Escape');

    const mtgStd = await captureGeometry(sharedDesktopSelectors);
    await page.click('#btn-suite-menu');
    await page.locator('#suite-popover').evaluate((el) => Promise.all(el.getAnimations().map((a) => a.finished)));
    const mtgPopover = (await page.locator('#suite-popover').boundingBox())!;
    const mtgColors = await page.evaluate(() => ({
      mortgage: getComputedStyle(document.querySelector('.suite-icon-mortgage')!).color,
      wealth: getComputedStyle(document.querySelector('.suite-icon-wealth')!).color,
      stocks: getComputedStyle(document.querySelector('.suite-icon-stocks')!).color
    }));

    // Navigate LIVE to /stocks/ via Suite menu -> Argilla (3) & meta theme-color persist seamlessly
    await Promise.all([page.waitForURL('**/stocks/**'), page.click('#link-suite-stocks')]);
    await expect(page.locator('h1.brand-name')).toHaveText('TRUE STOCK TRACKER');
    await page.evaluate(() => Promise.all(document.getAnimations().map((a) => a.finished)));
    const stocksTheme = await page.evaluate(() => ({
      level: document.documentElement.getAttribute('data-theme-level'),
      theme: document.documentElement.getAttribute('data-theme'),
      meta: document.querySelector('meta[name="theme-color"]')?.getAttribute('content')
    }));
    expect(stocksTheme).toEqual({ level: '3', theme: 'light', meta: '#9ca0a8' });

    const stkStd = await captureGeometry(sharedDesktopSelectors);
    // Header & home button match exact x, y, width, height
    for (const sel of ['.app-header', '#btn-suite-menu']) {
      expect(Math.abs(stkStd[sel]!.x - mtgStd[sel]!.x), `std ${sel} x`).toBeLessThanOrEqual(1);
      expect(Math.abs(stkStd[sel]!.y - mtgStd[sel]!.y), `std ${sel} y`).toBeLessThanOrEqual(1);
      expect(Math.abs(stkStd[sel]!.width - mtgStd[sel]!.width), `std ${sel} width`).toBeLessThanOrEqual(1);
      expect(Math.abs(stkStd[sel]!.height - mtgStd[sel]!.height), `std ${sel} height`).toBeLessThanOrEqual(1);
    }
    // Shared action buttons match exact vertical y, height, and width
    for (const sel of ['#btn-share', '#btn-theme', '#btn-layout-wide', '#btn-print']) {
      expect(Math.abs(stkStd[sel]!.y - mtgStd[sel]!.y), `std ${sel} y`).toBeLessThanOrEqual(1);
      expect(Math.abs(stkStd[sel]!.height - mtgStd[sel]!.height), `std ${sel} height`).toBeLessThanOrEqual(1);
      expect(Math.abs(stkStd[sel]!.width - mtgStd[sel]!.width), `std ${sel} width`).toBeLessThanOrEqual(1);
    }

    // Suite popover matches exact x, y, width, height, canonical 3-app order, and identical icon colors
    await page.click('#btn-suite-menu');
    await page.locator('#suite-popover').evaluate((el) => Promise.all(el.getAnimations().map((a) => a.finished)));
    const stkPopover = (await page.locator('#suite-popover').boundingBox())!;
    const stkTitles = await page.locator('#suite-popover .suite-item-title').allTextContents();
    expect(stkTitles).toEqual(['True Mortgage Math', 'TrueWealth', 'True Stock Tracker']);
    expect(Math.abs(stkPopover.x - mtgPopover.x)).toBeLessThanOrEqual(1);
    expect(Math.abs(stkPopover.y - mtgPopover.y)).toBeLessThanOrEqual(1);
    expect(Math.abs(stkPopover.width - mtgPopover.width)).toBeLessThanOrEqual(1);
    expect(Math.abs(stkPopover.height - mtgPopover.height)).toBeLessThanOrEqual(1);

    const stkColors = await page.evaluate(() => ({
      mortgage: getComputedStyle(document.querySelector('.suite-icon-mortgage')!).color,
      wealth: getComputedStyle(document.querySelector('.suite-icon-wealth')!).color,
      stocks: getComputedStyle(document.querySelector('.suite-icon-stocks')!).color
    }));
    expect(stkColors).toEqual(mtgColors);

    // Opening Theme popover cleanly closes Suite popover; switch to Scale 4 (Graphite)
    await page.click('#btn-theme');
    await expect(page.locator('#theme-popover')).toBeVisible();
    await expect(page.locator('#suite-popover')).toBeHidden();
    await page.click('[data-theme-opt="4"]');
    expect(await page.evaluate(() => document.querySelector('meta[name="theme-color"]')?.getAttribute('content'))).toBe(
      '#303542'
    );
    await page.keyboard.press('Escape');

    // 2. Desktop Wide Studio (1920x1080): enable Wide on Stocks -> switches cleanly to /wealth/ and / at identical 1640px width
    await page.setViewportSize({ width: 1920, height: 1080 });
    await page.click('#btn-layout-wide');
    await expect(page.locator('#btn-layout-wide')).toHaveAttribute('aria-pressed', 'true');
    await expect
      .poll(async () => (await page.locator('.app-header').boundingBox())!.width, { timeout: 3000 })
      .toBeGreaterThan(1635);
    await page.locator('.app-header').evaluate((el) => Promise.all(el.getAnimations().map((a) => a.finished)));
    await page.locator('main.shell').evaluate((el) => Promise.all(el.getAnimations().map((a) => a.finished)));
    const stkWideHeader = (await page.locator('.app-header').boundingBox())!;
    const stkWideShell = (await page.locator('main.shell').boundingBox())!;
    expect(Math.abs(stkWideHeader.width - stkWideShell.width)).toBeLessThanOrEqual(1);

    // Switch LIVE from Stocks -> Wealth via Suite menu -> Wide Studio + Graphite (4) stay locked
    await page.click('#btn-suite-menu');
    await Promise.all([page.waitForURL('**/wealth/**'), page.click('#link-suite-wealth')]);
    await page.evaluate(() => Promise.all(document.getAnimations().map((a) => a.finished)));
    await expect
      .poll(async () => (await page.locator('.app-header').boundingBox())!.width, { timeout: 3000 })
      .toBeGreaterThan(1635);
    await page.locator('.app-header').evaluate((el) => Promise.all(el.getAnimations().map((a) => a.finished)));
    const wltWideHeader = (await page.locator('.app-header').boundingBox())!;
    expect(Math.abs(stkWideHeader.x - wltWideHeader.x)).toBeLessThanOrEqual(1);
    expect(Math.abs(stkWideHeader.y - wltWideHeader.y)).toBeLessThanOrEqual(1);
    expect(Math.abs(stkWideHeader.width - wltWideHeader.width)).toBeLessThanOrEqual(1);
    expect(Math.abs(stkWideHeader.height - wltWideHeader.height)).toBeLessThanOrEqual(1);
    expect(await page.evaluate(() => document.documentElement.getAttribute('data-theme-level'))).toBe('4');

    // 3. Mobile (375x812) & Narrow Mobile (320x640): top-row header buttons stay locked at exact coordinates across /, /wealth/, and /stocks/
    for (const width of [375, 320]) {
      await page.setViewportSize({ width, height: 812 });
      await page.goto('/');
      const mtgMob = await captureGeometry(['.app-header', '#btn-suite-menu', '#btn-share', '#btn-theme', '#btn-print']);
      await page.click('#btn-suite-menu');
      await Promise.all([page.waitForURL('**/wealth/**'), page.click('#link-suite-wealth')]);
      await page.evaluate(() => Promise.all(document.getAnimations().map((a) => a.finished)));
      const wltMob = await captureGeometry(['.app-header', '#btn-suite-menu', '#btn-share', '#btn-theme', '#btn-print']);
      await page.click('#btn-suite-menu');
      await Promise.all([page.waitForURL('**/stocks/**'), page.click('#link-suite-stocks')]);
      await page.evaluate(() => Promise.all(document.getAnimations().map((a) => a.finished)));
      const stkMob = await captureGeometry(['.app-header', '#btn-suite-menu', '#btn-share', '#btn-theme', '#btn-print']);

      // Header x, y, width match across all 3 apps; at 375px single-line header height matches TrueWealth identically
      expect(Math.abs(stkMob['.app-header']!.x - mtgMob['.app-header']!.x), `mobile ${width} header x`).toBeLessThanOrEqual(1);
      expect(Math.abs(stkMob['.app-header']!.y - mtgMob['.app-header']!.y), `mobile ${width} header y`).toBeLessThanOrEqual(1);
      expect(Math.abs(stkMob['.app-header']!.width - mtgMob['.app-header']!.width), `mobile ${width} header width`).toBeLessThanOrEqual(1);
      if (width === 375) {
        expect(Math.abs(stkMob['.app-header']!.height - wltMob['.app-header']!.height), `mobile ${width} header height vs wealth`).toBeLessThanOrEqual(1);
      }

      // Suite menu Home button stays pixel-locked in x, y, width, height across all 3 apps
      expect(Math.abs(stkMob['#btn-suite-menu']!.x - mtgMob['#btn-suite-menu']!.x), `mobile ${width} home x`).toBeLessThanOrEqual(1);
      expect(Math.abs(stkMob['#btn-suite-menu']!.y - mtgMob['#btn-suite-menu']!.y), `mobile ${width} home y`).toBeLessThanOrEqual(1);
      expect(Math.abs(stkMob['#btn-suite-menu']!.width - mtgMob['#btn-suite-menu']!.width), `mobile ${width} home width`).toBeLessThanOrEqual(1);
      expect(Math.abs(stkMob['#btn-suite-menu']!.height - mtgMob['#btn-suite-menu']!.height), `mobile ${width} home height`).toBeLessThanOrEqual(1);

      for (const sel of ['#btn-share', '#btn-theme', '#btn-print']) {
        expect(Math.abs(stkMob[sel]!.y - mtgMob[sel]!.y), `mobile ${width} ${sel} y`).toBeLessThanOrEqual(1);
        expect(Math.abs(stkMob[sel]!.width - mtgMob[sel]!.width), `mobile ${width} ${sel} width`).toBeLessThanOrEqual(1);
        expect(Math.abs(stkMob[sel]!.height - mtgMob[sel]!.height), `mobile ${width} ${sel} height`).toBeLessThanOrEqual(1);
      }
      await expect(page.locator('#btn-layout-wide')).toBeHidden();
    }
  });

  test('adds stocks, switches suite tools without losing holdings or colliding storage, and stays overflow-free on mobile', async ({
    page
  }) => {
    await mockMarketNetwork(page);

    // Seed Mortgage & Wealth storage first
    await page.goto('/');
    await page.fill('#in-extra', '275');
    await page.click('#btn-suite-menu');
    await Promise.all([page.waitForURL('**/stocks/**'), page.click('#link-suite-stocks')]);

    // Starts clean with empty portfolio
    await expect(page.locator('#empty-state')).toBeVisible();
    await expect(page.locator('#tab-count-badge')).toHaveText('0');

    // Open Add / Subtract Stocks screen and add 10 shares of AAPL @ $210 via autocomplete search
    await page.click('#tab-screen-manage');
    await expect(page.locator('#screen-manage')).toBeVisible();
    await page.fill('#in-stock-search', 'AAPL');
    await page.keyboard.press('Enter');
    await expect(page.locator('#selected-stock-banner')).toBeVisible();
    await page.fill('#in-shares', '10');
    await page.fill('#in-cost', '210');
    await page.click('#btn-submit-position');

    // Return to Portfolio screen and verify holding & live mocked valuation
    await page.click('#tab-screen-portfolio');
    await expect(page.locator('#tab-count-badge')).toHaveText('1');
    await expect(page.locator('#holdings-tbody')).toContainText('AAPL');
    await expect(page.locator('#out-market-value')).toContainText('$2,355.00');

    // Switch live back to Mortgage -> verify both Mortgage & Stocks persisted independently
    await page.click('#btn-suite-menu');
    await Promise.all([page.waitForURL((u) => u.pathname === '/'), page.click('#link-suite-mortgage')]);
    await expect(page.locator('#in-extra')).toHaveValue('275');

    // Return to /stocks/ -> holding restored cleanly
    await page.click('#btn-suite-menu');
    await Promise.all([page.waitForURL('**/stocks/**'), page.click('#link-suite-stocks')]);
    await expect(page.locator('#tab-count-badge')).toHaveText('1');
    await expect(page.locator('#holdings-tbody')).toContainText('AAPL');

    // Zero horizontal overflow at 375px and 320px across Portfolio, Manage, Suite popover, and Share modal
    for (const width of [375, 320]) {
      await page.setViewportSize({ width, height: 812 });

      const assertNoOverflow = async (label: string) => {
        const diff = await page.evaluate(
          () => document.documentElement.scrollWidth - document.documentElement.clientWidth
        );
        expect(diff, `stocks overflow at ${width}px (${label})`).toBeLessThanOrEqual(0);
      };

      await assertNoOverflow('portfolio screen');

      await page.click('#btn-suite-menu');
      await expect(page.locator('#suite-popover')).toBeVisible();
      await assertNoOverflow('suite popover open');
      await page.keyboard.press('Escape');

      await page.click('#tab-screen-manage');
      await assertNoOverflow('manage screen');
      await page.click('#tab-screen-portfolio');

      await page.click('#btn-share');
      await expect(page.locator('#share-modal')).toBeVisible();
      await assertNoOverflow('share modal open');
      await page.click('#btn-share-close');
    }
  });
});
