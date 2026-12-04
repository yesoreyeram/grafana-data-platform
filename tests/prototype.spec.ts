import path from 'node:path';
import { expect, Page, test } from '@playwright/test';

test.use({ viewport: { width: 1440, height: 1000 } });

const APP = '/a/yesoreyeram-datastudio-app';
const modules = [
  'Overview',
  'Connectors',
  'Connections',
  'Capability Explorer',
  'Data Catalog',
  'Query Studio',
  'Pipeline Studio',
  'Function Studio',
  'Semantic Studio',
  'Test Lab',
  'Publishing Studio',
  'Consumer Playground',
  'Agent Playground',
  'Execution Inspector',
  'Governance Studio',
  'Settings',
];

async function open(page: Page, module: string) {
  await page
    .getByRole('navigation', { name: 'Data Studio modules' })
    .getByRole('button', { name: module, exact: true })
    .click();
  await expect(page.getByRole('heading', { name: module, exact: true })).toBeVisible();
}

test.beforeEach(async ({ page }) => {
  await page.goto('/login');
  await page.getByRole('textbox', { name: /email or username/i }).fill('admin');
  await page
    .getByPlaceholder('password', { exact: true })
    .fill(process.env.GRAFANA_PASSWORD ?? 'studio-local');
  await page.getByRole('button', { name: /log in/i }).click();
  await expect(page).not.toHaveURL(/\/login/);
  await page.goto(APP);
  await expect(page.getByRole('heading', { name: 'Overview', exact: true })).toBeVisible();
});

test('connector, connection and saved query share state after reload', async ({ page }) => {
  await page.getByRole('button', { name: 'Build a connector' }).click();
  await page.getByRole('button', { name: 'Continue', exact: true }).click();
  await page.getByLabel('Connector name').fill('Payments test connector');
  await page.getByRole('button', { name: 'Discover capabilities' }).click();
  await expect(page.getByRole('checkbox', { name: 'Refund payment' })).toBeDisabled();
  await page.getByRole('button', { name: 'Continue', exact: true }).click();
  await page.getByRole('button', { name: 'Continue', exact: true }).click();
  await expect(page.getByText('ORD-1042', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Continue', exact: true }).click();
  await page.getByRole('button', { name: 'Publish connector' }).click();
  await expect(page.getByRole('heading', { name: 'Connections', exact: true })).toBeVisible();
  await page.getByLabel('Connection name').fill('Payments preview connection');
  await page.getByRole('button', { name: 'Save connection' }).click();
  const connection = page
    .locator('section')
    .filter({ has: page.getByRole('heading', { name: 'Payments preview connection' }) })
    .filter({ has: page.getByRole('button', { name: 'Query', exact: true }) })
    .last();
  await connection.getByRole('button', { name: 'Query', exact: true }).click();
  await page.getByLabel('Order status').selectOption('Failed');
  await page.getByLabel('Region', { exact: true }).selectOption('EU');
  await page.getByLabel('Reusable query name').fill('EU payment failures');
  await page.getByRole('button', { name: 'Run query' }).click();
  await expect(page.getByRole('cell', { name: 'ORD-1042', exact: true })).toBeVisible();
  await expect(page.getByRole('cell', { name: 'ORD-1044', exact: true })).toHaveCount(0);
  await page.getByRole('button', { name: 'Save query' }).click();
  await expect(page.getByText('Query saved', { exact: true })).toBeVisible();
  await page.reload();
  await open(page, 'Data Catalog');
  await page.getByLabel('Search the catalog').fill('EU payment failures');
  await page.getByRole('button', { name: 'EU payment failures', exact: true }).click();
  await expect(page.getByText(/Lineage.*Payments preview connection/)).toBeVisible();
  await page.getByLabel('Search the catalog').fill('Order details');
  await page.getByRole('button', { name: 'Order details', exact: true }).first().click();
  await page.getByRole('button', { name: 'Open capability', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Order details', exact: true })).toBeVisible();

  await open(page, 'Query Studio');
  await page.getByLabel('Connection', { exact: true }).selectOption('deployments-production');
  await expect(page.getByLabel('Order status')).toHaveCount(0);
  await page.getByLabel('Team', { exact: true }).selectOption('Platform');
  await page.getByLabel('Service', { exact: true }).selectOption('identity');
  await page.getByRole('button', { name: 'Run query', exact: true }).click();
  await expect(page.getByRole('cell', { name: 'identity', exact: true })).toBeVisible();
  await expect(page.getByRole('cell', { name: 'catalog', exact: true })).toHaveCount(0);
});

test('compose, publish and consume a pipeline without an external API', async ({ page }) => {
  await open(page, 'Pipeline Studio');
  await page.getByLabel('Node type').selectOption('Filter');
  await page.getByRole('button', { name: 'Add node' }).click();
  await page.getByLabel('Node configuration').fill('service=checkout');
  await page.getByRole('checkbox', { name: 'Join: service' }).press('Space');
  await page
    .getByRole('group', { name: 'Pipeline graph' })
    .getByRole('button', { name: 'Output dataset DeploymentHealth' })
    .click();
  await page.getByRole('checkbox', { name: 'Join: service' }).press('Space');
  await page.getByRole('checkbox', { name: 'Filter: service=checkout' }).press('Space');
  await page.getByRole('button', { name: 'Run pipeline' }).click();
  await expect(page.getByRole('cell', { name: 'checkout', exact: true })).toBeVisible();
  await expect(page.getByRole('cell', { name: 'catalog', exact: true })).toHaveCount(0);
  await page.getByRole('button', { name: 'Publish as virtual datasource' }).click();
  await page.getByRole('button', { name: 'Continue publication' }).click();
  await page.getByRole('checkbox', { name: 'MCP', exact: true }).press('Space');
  await page.getByRole('button', { name: 'Continue publication' }).click();
  await page.getByRole('button', { name: 'Publish product', exact: true }).click();
  await expect(page.getByText('Product published', { exact: true })).toBeVisible();
  const product = page
    .locator('section')
    .filter({ has: page.getByRole('heading', { name: 'DeploymentHealth', exact: true }) })
    .last();
  await product.getByRole('button', { name: 'Consume' }).click();
  await page.getByLabel('Consumer interface').selectOption('MCP');
  await page.getByRole('button', { name: 'Run consumer preview' }).click();
  await expect(page.getByRole('cell', { name: 'checkout', exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Open agent playground' }).click();
  await page.getByRole('button', { name: 'Invoke tool' }).click();
  await expect(page.getByText(/returned 1 matching rows/)).toBeVisible();
  await page.getByRole('button', { name: 'Inspect tool trace' }).click();
  await expect(page.getByRole('heading', { name: 'Request and response metadata' })).toBeVisible();
});

test('reproduce a contract change, edit the mapping and recover', async ({ page }) => {
  const scenario = page
    .locator('section')
    .filter({ has: page.getByRole('heading', { name: 'Connector Maintenance', exact: true }) })
    .last();
  await scenario.getByRole('button', { name: 'Open scenario' }).click();
  await page.getByRole('button', { name: 'Run test', exact: true }).click();
  await expect(page.getByText(/fixture renamed status to state/)).toBeVisible();
  await page.getByRole('button', { name: 'Edit connector mapping' }).click();
  await page.getByLabel('Response mapping').fill('state');
  await page.getByRole('button', { name: 'Continue', exact: true }).click();
  await page.getByRole('button', { name: 'Continue', exact: true }).click();
  await page.getByRole('button', { name: 'Save draft' }).click();
  await open(page, 'Test Lab');
  await page.getByRole('button', { name: 'Run test', exact: true }).click();
  await expect(page.getByRole('cell', { name: 'Failed', exact: true }).first()).toBeVisible();
  await expect(page.getByRole('columnheader', { name: 'state', exact: true })).toBeVisible();
});

test('all modules open and the demo can be reset', async ({ page }) => {
  const screenshots = process.env.STUDIO_SCREENSHOTS;
  for (const [i, name] of modules.entries()) {
    await open(page, name);
    if (screenshots) {
      const actions: Record<string, [string, string]> = {
        'Query Studio': ['Run query', 'ORD-1042'],
        'Pipeline Studio': ['Run pipeline', 'checkout'],
        'Function Studio': ['Invoke', '82'],
        'Semantic Studio': ['Resolve identities', 'checkout'],
        'Test Lab': ['Run test', 'ORD-1042'],
        'Consumer Playground': ['Run consumer preview', 'ORD-1042'],
        'Agent Playground': ['Invoke tool', 'Structured response'],
      };
      const action = actions[name];
      if (action) {
        await page.getByRole('button', { name: action[0], exact: true }).click();
        await expect(page.getByText(action[1], { exact: true }).first()).toBeVisible();
      }
      await page.screenshot({
        path: path.join(
          screenshots,
          `${String(i + 1).padStart(2, '0')}-${name.toLowerCase().replaceAll(' ', '-')}.png`
        ),
        fullPage: true,
      });
    }
  }
  await page.getByRole('button', { name: 'Start empty' }).click();
  await page.getByRole('button', { name: 'Confirm reset' }).click();
  await expect(page.getByRole('heading', { name: 'Set up your first workspace' })).toBeVisible();
  await page.reload();
  await expect(page.getByRole('heading', { name: 'Set up your first workspace' })).toBeVisible();
  await page.getByRole('button', { name: 'Load enterprise demo' }).click();
  await expect(page.getByRole('heading', { name: 'Recent executions' }).first()).toBeVisible();
});

test('the workspace follows Grafana light and dark preferences', async ({ page }) => {
  const preferences = await page.request.get('/api/user/preferences');
  expect(preferences.ok()).toBe(true);
  const original = (await preferences.json()).theme as string;
  const heading = page.getByRole('heading', { name: 'Grafana Data Studio', exact: true });
  const color = () => heading.evaluate((element) => getComputedStyle(element).color);
  async function theme(value: string) {
    const response = await page.request.patch('/api/user/preferences', { data: { theme: value } });
    expect(response.ok()).toBe(true);
    await page.reload();
    await expect(heading).toBeVisible();
  }
  try {
    await theme('dark');
    const dark = await color();
    await theme('light');
    expect(await color()).not.toBe(dark);
    if (process.env.STUDIO_SCREENSHOTS) {
      await page.screenshot({
        path: path.join(process.env.STUDIO_SCREENSHOTS, '17-overview-light.png'),
        fullPage: true,
      });
    }
  } finally {
    await theme(original);
  }
});

test('module navigation stays keyboard accessible on a narrow viewport', async ({ page }) => {
  await page.setViewportSize({ width: 430, height: 900 });
  const navigation = page.getByRole('navigation', { name: 'Data Studio modules' });
  const query = navigation.getByRole('button', { name: 'Query Studio', exact: true });
  await query.focus();
  await page.keyboard.press('Enter');
  await expect(page.getByRole('heading', { name: 'Query Studio', exact: true })).toBeVisible();
  await expect(query).toHaveAttribute('aria-current', 'page');
  await expect(page.getByRole('button', { name: 'Run query', exact: true })).toBeVisible();
});
