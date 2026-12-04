import { expect, test } from '@playwright/test';

test('loads Data Studio and renders a backend DataFrame in a standard Grafana table', async ({ page }) => {
  await page.goto('/login');
  await page.getByRole('textbox', { name: /email or username/i }).fill('admin');
  await page.getByPlaceholder('password', { exact: true }).fill(process.env.GRAFANA_PASSWORD ?? 'studio-local');
  await page.getByRole('button', { name: /log in/i }).click();
  await expect(page).not.toHaveURL(/\/login/);

  await page.goto('/a/yesoreyeram-datastudio-app');
  await expect(page.getByRole('heading', { name: 'Grafana Data Studio' })).toBeVisible();

  const queryResponse = page.waitForResponse((response) => response.url().includes('/api/ds/query'));
  await page.getByRole('link', { name: 'Open sample dashboard' }).click();
  const response = await queryResponse;
  expect(response.ok()).toBe(true);
  const body = await response.json();
  expect(body.results.A.frames[0].schema.fields.map(({ name, type }: { name: string; type: string }) => [name, type]))
    .toEqual([['service', 'string'], ['requests', 'number']]);
  await expect(page.getByText('Gateway', { exact: true })).toBeVisible();
  await expect(page.getByText('42', { exact: true })).toBeVisible();
  await expect(page.getByText('Scheduler', { exact: true })).toBeVisible();

  await page.goto('/d/studio-demo/data-studio-demo?editPanel=1');
  const textField = page.getByRole('textbox', { name: /^Text field/ });
  await expect(textField).toHaveValue('service');
  await expect(page.getByRole('textbox', { name: /^Number field/ })).toHaveValue('requests');
  await textField.fill('');
  await textField.fill('service');
  const editedQuery = page.waitForResponse((response) => response.url().includes('/api/ds/query'));
  await page.getByRole('button', { name: 'Run query', exact: true }).click();
  expect((await editedQuery).ok()).toBe(true);
  await expect(page.getByText('Gateway', { exact: true })).toBeVisible();
});
