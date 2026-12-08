import path from 'node:path';
import { test, expect } from './fixtures';

test('popup opens the workspace, which renders its shell without serious axe violations', async ({ context, extensionId }) => {
  const popup = await context.newPage();
  await popup.goto(`chrome-extension://${extensionId}/popup.html`);
  expect(await popup.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);

  const [workspace] = await Promise.all([context.waitForEvent('page'), popup.locator('#workspaceBtn').click()]);
  await expect(workspace).toHaveURL(`chrome-extension://${extensionId}/workspace.html#/text`);
  await expect(workspace.locator('h1')).toBeVisible();
  await expect(workspace.locator('nav a[aria-current="page"]')).toHaveCount(1);

  const { AxeBuilder } = await import('@axe-core/playwright');
  const violations = (await new AxeBuilder({ page: workspace }).analyze()).violations;
  expect(violations.filter((v) => v.impact === 'serious' || v.impact === 'critical')).toEqual([]);
  if (process.env.TAP_TRANSLATE_QA_DIR)
    await workspace.screenshot({ path: path.join(process.env.TAP_TRANSLATE_QA_DIR, 'workspace-shell.png') });
});
