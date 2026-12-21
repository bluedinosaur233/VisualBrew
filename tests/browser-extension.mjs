// npm run build && npx playwright-core install chromium && npm run test:extension
import assert from 'node:assert/strict';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { chromium } from 'playwright-core';
import { createVisualBrewCore } from '@visualbrew/core';
import { startBrowserBridge } from '../apps/desktop/electron/browser-bridge.ts';

const dir = path.resolve('apps/extension/dist');
const context = await chromium.launchPersistentContext('', {
  channel: 'chromium', headless: true, deviceScaleFactor: 1.5,
  viewport: { width: 1280, height: 720 },
  args: ['--enable-unsafe-extension-debugging', '--disable-extensions-except=' + dir, '--load-extension=' + dir],
});
context.setDefaultTimeout(8000);
const libraryPath = fs.mkdtempSync(path.join(os.tmpdir(), 'vb-chromium-'));
const core = createVisualBrewCore({ libraryPath });
let bridge;
try {
  const probe = net.createServer();
  await new Promise(resolve => probe.listen(0, '127.0.0.1', resolve));
  core.updateConfig({ http_bridge_port: probe.address().port });
  await new Promise(resolve => probe.close(resolve));
  const start = () => startBrowserBridge(core, () => {});
  bridge = await start();
  const page = context.pages()[0];
  await page.route('https://sample.test/**', route => route.fulfill({
    contentType: 'text/html',
    body: '<title>Example</title><body style="height:2000px;background:linear-gradient(pink,teal)">Sample</body>',
  }));
  await page.goto('https://sample.test/');
  await page.evaluate(() => scrollTo(0, 208));

  // Trigger the toolbar action so Chromium grants activeTab on this specific tab.
  const worker = context.serviceWorkers()[0] ?? await context.waitForEvent('serviceworker');
  // A new service worker is reported before installation and listener registration finish.
  await worker.evaluate(async () => {
    const deadline = Date.now() + 8000;
    while (self.registration.active?.state !== 'activated' || !chrome.action.onClicked.hasListeners()) {
      if (Date.now() >= deadline) throw Error('VisualBrew toolbar action did not become ready');
      await new Promise(resolve => setTimeout(resolve, 50));
    }
  });
  const browser = await context.browser().newBrowserCDPSession();
  const { targetInfos } = await browser.send('Target.getTargets', { filter: [{ type: 'tab' }] });
  const { targetId } = targetInfos.find(t => t.url === page.url());
  const [popup] = await Promise.all([
    context.waitForEvent('page'),
    browser.send('Extensions.triggerAction', { id: new URL(worker.url()).host, targetId }),
  ]);
  await popup.fill('#code', bridge.pairingCode);
  await popup.click('#pair button');
  await popup.locator('#pair').waitFor({ state: 'hidden' });
  await popup.selectOption('#kind', 'region');
  await popup.waitForFunction(() => document.querySelector('canvas').width > 300 && !document.querySelector('#submit').disabled);
  const bitmap = await popup.locator('canvas').evaluate(c => [c.width, c.height]);
  const { x, y, width, height } = await popup.locator('canvas').boundingBox();
  await popup.mouse.move(x + width / 4, y + height / 4);
  await popup.mouse.down();
  await popup.mouse.move(x + width / 2, y + height / 2);
  await popup.mouse.up();
  await popup.fill('#note', '背景渐变');
  await popup.fill('#tags', '粉色，青色');
  bridge.close();
  await popup.click('#submit');
  await popup.getByText('重试收藏').waitFor();
  assert.equal(core.search().length, 0);
  bridge = await start();
  await popup.click('#submit');
  await popup.locator('#capture').waitFor({ state: 'hidden' });
  await core.processMedia();
  const cards = core.search();
  assert.equal(cards.length, 1);
  const { card, media_job, paths } = core.get(cards[0].id);
  const capture = card.frontmatter.extra_frontmatter.browser_capture;
  assert.equal(capture.page_url, page.url());
  assert.equal(card.frontmatter.user_note, '背景渐变');
  assert.deepEqual(card.frontmatter.tags, ['粉色', '青色']);
  const rect = capture.target.rect;
  assert.equal(rect.scroll_y, 208);
  const png = fs.readFileSync(paths.original);
  for (const [actual, expected] of [[rect.x, 320], [rect.y, 180], [rect.width, 320], [rect.height, 180],
    [png.readUInt32BE(16), bitmap[0] / 4], [png.readUInt32BE(20), bitmap[1] / 4]]) {
    assert.ok(Math.abs(actual - expected) <= 3, 'Expected ' + expected + ', got ' + actual);
  }
  assert.ok(paths.cover && capture.active_ms > 0);
  console.log('PASS Chromium toolbar, crop and retry', {
    bitmap, active_ms: capture.active_ms, cover_ms: media_job.steps.cover.duration_ms,
  });
} finally {
  await context.close();
  bridge?.close();
  core.close();
  fs.rmSync(libraryPath, { recursive: true, force: true });
}
