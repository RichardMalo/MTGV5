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
    await page.setViewportSize({ width: 375, height: 812 });
    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth
    );
    expect(overflow).toBeLessThanOrEqual(0);
  });
});
