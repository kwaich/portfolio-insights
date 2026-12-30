import { expect, test } from '@playwright/test';

test.describe('Portfolio Insights (mocked SDK)', () => {
  test('renders summary, every ContributionChart Y-axis label, and unsigned Avg weight with zero errors', async ({ page }) => {
    const errors: string[] = [];
    page.on('pageerror', (err) => errors.push(`pageerror: ${err.message}`));
    page.on('console', (msg) => {
      if (msg.type() === 'error') errors.push(`console.error: ${msg.text()}`);
    });

    await page.goto('/');

    // Wait for the attribution report to finish loading.
    await expect(page.getByRole('list', { name: 'Return breakdown' })).toBeVisible();
    await expect(page.getByText('Price', { exact: true }).first()).toBeVisible();
    await expect(page.getByText('FX', { exact: true }).first()).toBeVisible();
    await expect(page.getByText('Income', { exact: true }).first()).toBeVisible();
    await expect(page.getByText(/Total gain/).first()).toBeVisible();
    await expect(page.getByRole('button', { name: /Wealthfolio TWR/ })).toContainText('+8.72%');
    await expect(page.getByRole('button', { name: /IRR/ })).toContainText('+8.54%');

    // Risk tooltip shows unsigned Volatility and signed Max drawdown.
    await page.getByRole('list', { name: 'Return breakdown' }).locator('..').getByRole('button', { name: 'Risk' }).focus();
    const riskTooltip = page.getByRole('tooltip');
    await expect(riskTooltip).toContainText('11.40%');
    await expect(riskTooltip).not.toContainText('+11.40%');
    await expect(riskTooltip).toContainText('−6.20%');
    await page.keyboard.press('Escape');

    const bodyText = await page.locator('body').innerText();
    expect(bodyText).not.toContain('NaN');
    expect(bodyText).not.toContain('undefined');

    // Every non-zero bar in ContributionChart must have a rendered Y-axis label (no skipped alternating ticks).
    const barCount = await page.locator('.recharts-bar-rectangle').count();
    expect(barCount).toBeGreaterThan(0);
    const yTicks = page.locator('.recharts-yAxis-tick-labels text');
    await expect(yTicks).toHaveCount(9);
    const yTickLabels = await yTicks.evaluateAll((els) =>
      els.map((el) => (el.querySelector('title')?.textContent ?? el.textContent ?? '').trim()),
    );
    expect(yTickLabels).toEqual(['VOO', 'ASML.AS', 'VWRA.L', 'Cash EUR', 'SCHD', '7203.T', 'Cash CHF', 'NESN.SW', 'Cash JPY']);

    // Avg weight column (body + footer) must never include a leading '+'.
    const headerTexts = (await page.locator('table thead th').allTextContents()).map((t) => t.trim());
    const avgWeightIdx = headerTexts.findIndex((t) => t.includes('Avg weight'));
    expect(avgWeightIdx).toBeGreaterThan(-1);

    const bodyWeights = await page.locator(`table tbody tr td:nth-child(${avgWeightIdx + 1})`).allTextContents();
    expect(bodyWeights.length).toBeGreaterThan(0);
    for (const w of bodyWeights) {
      const trimmed = w.trim();
      if (trimmed !== '–') {
        expect(trimmed).not.toMatch(/^\+/);
        expect(trimmed).toMatch(/^\d+\.\d{2}%$/);
      }
    }
    const footerWeight = (await page.locator(`table tfoot tr td:nth-child(${avgWeightIdx + 1})`).innerText()).trim();
    expect(footerWeight).toBe('100.00%');

    expect(errors).toEqual([]);
  });

  test('renders n/a instead of NaN% when host calculateSummary returns non-finite metrics', async ({ page }) => {
    await page.goto('/?scenario=nan-twr');
    await expect(page.getByRole('list', { name: 'Return breakdown' })).toBeVisible();
    await expect(page.getByRole('button', { name: /Wealthfolio TWR/ })).toContainText('n/a');
    expect(await page.locator('body').innerText()).not.toContain('NaN');
  });

  test('supports chart view/unit toggles, TableToolbar filters, CSV export/copy, HoldingDrawer, and Group by', async ({ page }) => {
    await page.goto('/');
    await expect(page.getByRole('list', { name: 'Return breakdown' })).toBeVisible();

    // Switch chart from By holding -> Over time and toggle % -> USD.
    await page.getByRole('button', { name: 'Over time' }).click();
    await expect(page.locator('.recharts-area')).toHaveCount(3);
    await page.getByRole('group', { name: 'Chart unit' }).getByRole('button', { name: 'USD' }).click();
    await expect(page.getByRole('group', { name: 'Chart unit' }).getByRole('button', { name: 'USD' })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    await page.getByRole('button', { name: 'By holding' }).click();
    await expect(page.locator('.recharts-bar').first()).toBeVisible();

    // TableToolbar: filter by search and Hide cash.
    const initialRows = await page.locator('table tbody tr').count();
    await page.getByRole('switch', { name: /Hide cash/i }).click();
    const withoutCashRows = await page.locator('table tbody tr').count();
    expect(withoutCashRows).toBeLessThan(initialRows);

    const search = page.getByRole('searchbox', { name: 'Search holdings' });
    await search.fill('VOO');
    await expect(page.locator('table tbody tr')).toHaveCount(1);
    await expect(page.locator('table tbody tr').first()).toContainText('VOO');
    await search.fill('');

    // CSV Copy & Export buttons run without error and emit valid CSV payloads.
    await page.getByRole('button', { name: 'Copy CSV' }).click();
    await expect.poll(async () => page.evaluate(() => navigator.clipboard.readText())).toContain('VOO');
    await page.getByRole('button', { name: 'Export CSV' }).click();
    await expect
      .poll(async () =>
        page.evaluate(() => {
          const saved = (window as Window & { __savedCsv?: Array<{ name: string; content: string }> }).__savedCsv ?? [];
          return saved.at(-1) ?? null;
        }),
      )
      .toMatchObject({
        name: expect.stringMatching(/\.csv$/),
        content: expect.stringContaining('VOO'),
      });

    // HoldingDrawer drill-down shows unsigned Average weight.
    await page.locator('table tbody').getByRole('button', { name: 'VOO' }).click();
    const drawer = page.getByRole('dialog');
    await expect(drawer).toBeVisible();
    await expect(drawer).toContainText('Vanguard S&P 500 ETF');
    const drawerWeight = (await drawer.locator('dt', { hasText: 'Average weight' }).locator('+ dd').innerText()).trim();
    expect(drawerWeight).not.toMatch(/^\+/);
    expect(drawerWeight).toMatch(/^\d+\.\d{2}%$/);
    await drawer.locator('.recharts-area').first().waitFor({ state: 'visible' });
    await page.keyboard.press('Escape');
    await expect(drawer).toBeHidden();

    // Switch Group by holding -> currency.
    const groupSelect = page
      .getByRole('combobox')
      .filter({ hasText: /holding/i })
      .first();
    await groupSelect.click();
    await page.getByRole('option', { name: /currency/i }).click();
    await expect(page.locator('table tbody tr', { hasText: 'USD' }).first()).toBeVisible();
    await expect(page.locator('table tbody tr', { hasText: 'EUR' }).first()).toBeVisible();
  });

  test('adapts cleanly to 390px mobile viewport without page overflow or oversized chart Y-axis', async ({ page }) => {
    const errors: string[] = [];
    page.on('pageerror', (err) => errors.push(`pageerror: ${err.message}`));
    page.on('console', (msg) => {
      if (msg.type() === 'error') errors.push(`console.error: ${msg.text()}`);
    });

    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto('/');
    await expect(page.getByRole('list', { name: 'Return breakdown' })).toBeVisible();

    const overflow = await page.evaluate(() => ({
      scrollW: document.documentElement.scrollWidth,
      clientW: document.documentElement.clientWidth,
    }));
    expect(overflow.scrollW).toBeLessThanOrEqual(overflow.clientW + 1);

    // Period toggle bar scrolls inside its own wrapper so Custom remains accessible.
    const customBtn = page.getByRole('button', { name: 'Custom' });
    await customBtn.scrollIntoViewIfNeeded();
    await expect(customBtn).toBeVisible();

    // ContributionChart Y-axis shrinks to compact width once ResizeObserver runs.
    await expect.poll(async () => (await page.locator('.recharts-yAxis').first().boundingBox())?.width ?? 999).toBeLessThanOrEqual(110);

    expect(errors).toEqual([]);
  });

  test('switches to Risk view and renders drawdown, risk contribution, correlation matrix, and table with zero errors', async ({
    page,
  }) => {
    const errors: string[] = [];
    page.on('pageerror', (err) => errors.push(`pageerror: ${err.message}`));
    page.on('console', (msg) => {
      if (msg.type() === 'error') errors.push(`console.error: ${msg.text()}`);
    });

    await page.goto('/');
    await expect(page.getByRole('list', { name: 'Return breakdown' })).toBeVisible();

    // AnimatedToggleGroup in @wealthfolio/ui renders role="group" with aria-pressed buttons.
    const reportViewGroup = page.getByRole('group', { name: 'Report view' });
    await reportViewGroup.getByRole('button', { name: 'Risk' }).click();

    await expect(page.getByRole('button', { name: /Annualized vol/ })).toBeVisible();
    await expect(page.getByRole('button', { name: /Max drawdown/ })).toBeVisible();
    // @wealthfolio/ui CardTitle renders a div (no heading ARIA role).
    await expect(page.getByText('Underwater drawdown', { exact: true })).toBeVisible();
    await expect(page.getByText('Risk contribution', { exact: true })).toBeVisible();
    await expect(page.getByText('Correlation matrix', { exact: true })).toBeVisible();
    await expect(page.getByText('Risk breakdown', { exact: true })).toBeVisible();

    await expect.poll(async () => page.locator('.recharts-area').count()).toBeGreaterThan(0);
    await expect.poll(async () => page.locator('.recharts-bar-rectangle').count()).toBeGreaterThan(0);

    const bodyText = await page.locator('body').innerText();
    expect(bodyText).not.toContain('NaN');
    expect(bodyText).not.toContain('undefined');

    await reportViewGroup.getByRole('button', { name: 'Attribution' }).click();
    await expect(page.getByRole('list', { name: 'Return breakdown' })).toBeVisible();

    expect(errors).toEqual([]);
  });
});
