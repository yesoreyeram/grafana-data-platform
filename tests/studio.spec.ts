import path from 'node:path';
import { expect, Page, test } from '@playwright/test';

const APP = '/a/yesoreyeram-datastudio-app';
const run = Date.now().toString(36);
const connectorId = `orders-e2e-${run}`;
const connectorName = `Orders E2E ${run}`;

async function fillSecrets(page: Page, prefix: string, value: string) {
  const inputs = page.locator(`input[id^="${prefix}"]`);
  await expect(inputs.first()).toBeVisible();
  for (let i = 0; i < (await inputs.count()); i++) {
    await inputs.nth(i).fill(value);
  }
}

test.describe.serial('connector lifecycle', () => {
  test('the app opens on the connectors page', async ({ page }) => {
    await page.goto(APP);
    await expect(page).toHaveURL(/\/connectors$/);
    await expect(page.getByRole('heading', { name: 'Connectors' })).toBeVisible();
  });

  test('discover an OpenAPI document and create a draft', async ({ page }) => {
    await page.goto(`${APP}/connectors/new`);
    await page.getByText('Order Management').first().click();
    await expect(page.getByText('2. Review what was discovered')).toBeVisible();

    // Write operations are listed but cannot be selected.
    const operations = page.getByRole('table', { name: 'Operations' });
    await expect(operations.getByText('write and non-GET operations are excluded').first()).toBeVisible();
    await expect(operations.getByRole('checkbox', { name: 'Include Create order' })).toBeDisabled();

    await page.getByLabel('Name').fill(connectorName);
    await page.getByLabel('Identifier').fill(connectorId);
    await page.getByRole('button', { name: /Create draft with/ }).click();
    await expect(page).toHaveURL(new RegExp(`/connectors/${connectorId}`));
    await expect(page.getByRole('heading', { name: connectorName })).toBeVisible();
  });

  test('edit, validate and save the draft', async ({ page }) => {
    await page.goto(`${APP}/connectors/${connectorId}`);
    await page.getByLabel('Description').fill('Created by the end-to-end test');
    await expect(page.getByText('Unsaved changes')).toBeVisible();
    await page.getByRole('button', { name: 'Save draft' }).click();
    await expect(page.getByText('Unsaved changes')).toBeHidden();
  });

  test('test a capability with live data and transient secrets', async ({ page }) => {
    await page.goto(`${APP}/connectors/${connectorId}?tab=preview`);
    await fillSecrets(page, 'test-secret-', 'wrong-token');
    await page.getByRole('button', { name: 'Run test' }).click();
    await expect(page.getByText('authentication', { exact: true })).toBeVisible();

    await fillSecrets(page, 'test-secret-', 'orders-demo-token');
    await page.getByRole('button', { name: 'Run test' }).click();
    await expect(page.getByText('Success')).toBeVisible();
    await expect(page.getByText(/\d+ rows? · 1 request/)).toBeVisible();
  });

  test('explain a capability without sending it', async ({ page }) => {
    await page.goto(`${APP}/connectors/${connectorId}?tab=preview`);
    await page.getByRole('button', { name: 'Explain' }).click();
    const plan = page.getByRole('table', { name: 'Execution plan' });
    await expect(plan.getByText(/^GET http:\/\/mockapi:8081\//)).toBeVisible();
    await expect(plan.getByText(/\[credential\]/)).toBeVisible();
    await expect(page.getByText('Allowed by the network policy')).toBeVisible();
  });

  test('compare the connector with its API document', async ({ page }) => {
    await page.goto(`${APP}/connectors/${connectorId}`);
    await page
      .locator('input[type="file"]')
      .last()
      .setInputFiles(path.join(__dirname, '..', 'examples', 'order-management', 'openapi.yaml'));
    await expect(page.getByText('The document matches this connector.')).toBeVisible();
  });

  test('search finds connectors by operation name', async ({ page }) => {
    await page.goto(`${APP}/connectors`);
    await page.getByPlaceholder('Search connectors, operations or tags').fill('Orders over time');
    const list = page.getByRole('list', { name: 'Connectors' });
    await expect(list.getByText(connectorName)).toBeVisible();
    await expect(list.getByText(/Matching operations: Orders over time/).first()).toBeVisible();
  });

  test('publish an immutable version', async ({ page }) => {
    await page.goto(`${APP}/connectors/${connectorId}?tab=publish`);
    await expect(page.getByRole('list', { name: 'Publish checklist' })).toBeVisible();
    await page.getByRole('button', { name: 'Publish v1.0.0' }).click();
    const versions = page.getByRole('table', { name: 'Published versions' });
    await expect(versions.getByText('v1.0.0')).toBeVisible();
    await expect(versions.getByText(/sha256:/)).toBeVisible();
  });

  test('create a data source pinned to the version and query it', async ({ page }) => {
    await page.goto(`${APP}/connectors/${connectorId}?tab=publish`);
    await page.getByRole('button', { name: 'Create data source' }).first().click();
    const dialog = page.getByRole('dialog');
    await dialog.getByLabel('Data source name').fill(connectorName);
    await fillSecrets(page, 'ds-secret-', 'orders-demo-token');
    await dialog.getByRole('button', { name: 'Create data source' }).click();

    await expect(page).toHaveURL(/\/connections\/datasources\/edit\//);
    await expect(page.getByText(`${connectorName}`).first()).toBeVisible();
    await page.getByRole('button', { name: /Save & test/ }).click();
    await expect(page.getByText(/Connected to .* v1\.0\.0/)).toBeVisible();

    await page.goto(`${APP}/explore`);
    await page.getByLabel('Data source').first().click();
    await page.getByRole('option', { name: connectorName }).click();
    await expect(page.getByRole('combobox', { name: 'Operation' })).toBeVisible();
    await expect(page.getByText('CUST-001')).toBeVisible();

    await page.getByRole('radio', { name: 'JSON' }).click();
    await expect(page.getByLabel(/Query JSON/)).toHaveValue(/"operation": "listCustomers"/);
  });

  test('save test parameters as an example and run it again', async ({ page }) => {
    await page.goto(`${APP}/connectors/${connectorId}?tab=preview`);
    await fillSecrets(page, 'test-secret-', 'orders-demo-token');
    await page.getByRole('button', { name: 'Run test' }).click();
    await expect(page.getByText('Success')).toBeVisible();
    await page.getByLabel('Example name').fill('Default listing');
    await page.getByRole('button', { name: 'Save as example' }).click();
    await page.getByRole('button', { name: 'Save draft' }).click();
    await expect(page.getByText('Unsaved changes')).toBeHidden();

    await page.reload();
    await expect(page.getByRole('button', { name: 'Default listing' })).toBeVisible();
  });

  test('check data source health from the connections page', async ({ page }) => {
    await page.goto(`${APP}/connections`);
    await page.getByRole('button', { name: 'Check health' }).click();
    const card = page.getByRole('group', { name: connectorName, exact: true });
    await expect(card.getByText('Healthy')).toBeVisible();
  });

  test('the activity log records the lifecycle', async ({ page }) => {
    await page.goto(`${APP}/activity`);
    const table = page.getByRole('table', { name: 'Activity' });
    await expect(table.getByRole('row', { name: new RegExp(`Published ${connectorId}`) })).toBeVisible();
    await expect(table.getByRole('row', { name: new RegExp(`Created ${connectorId}`) })).toBeVisible();
  });
});

test('import an OpenAPI document from an approved URL', async ({ page }) => {
  await page.goto(`${APP}/connectors/new`);
  await page.getByLabel('Import from URL').fill('http://mockapi:8082/openapi.json');
  await page.getByRole('button', { name: 'Import', exact: true }).click();
  await expect(page.getByText('2. Review what was discovered')).toBeVisible();
  await expect(page.getByRole('checkbox', { name: 'Include List deployments' })).toBeVisible();

  await page.goto(`${APP}/connectors/new`);
  await page.getByLabel('Import from URL').fill('http://mockapi:8082/private.json');
  await page.getByRole('button', { name: 'Import', exact: true }).click();
  await expect(page.getByText(/not in the operator's list of approved discovery URLs/)).toBeVisible();
});
