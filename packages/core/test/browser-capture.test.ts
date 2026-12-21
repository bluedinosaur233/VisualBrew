import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import {
  browserCardInput, createVisualBrewCore, readBrowserCapture, videoLink, videoPositions,
  type BrowserCapture,
} from '../src/index.js';

function capture(target: BrowserCapture['target']): BrowserCapture {
  return {
    target, request_id: randomUUID(), page_title: '轨道收拢', active_ms: 982,
    page_url: 'https://www.bilibili.com/video/BV1?p=2&t=1', captured_at: new Date().toISOString(),
  };
}

test('browser links, entire videos and clips keep one source position on different local timelines', async t => {
  const libraryPath = fs.mkdtempSync(path.join(os.tmpdir(), 'vb-browser-'));
  const core = createVisualBrewCore({ libraryPath });
  t.after(() => {
    core.close();
    fs.rmSync(libraryPath, { recursive: true, force: true });
  });
  for (const mode of ['link', 'full', 'clip'] as const) {
    const source = capture({ kind: 'video', position_ms: 61125, mode, end_ms: 75250 });
    const input = await browserCardInput({ capture: source });
    assert.ok(input);
    const { card, media_job } = await core.add(input);
    const id = card.frontmatter.id;
    assert.equal(media_job.steps.original.status, mode === 'link' ? 'skipped' : 'pending');
    assert.equal(card.frontmatter.video_mode, mode === 'link' ? null : mode);
    assert.equal(card.frontmatter.clip_range, mode === 'clip' ? '01:01.125-01:15.25' : null);
    await core.enrich(id, { title: '新的标题' });
    core.syncIndex({ full: true });
    const saved = core.get(id);
    assert.deepEqual(saved.card.frontmatter.extra_frontmatter?.browser_capture, source);
    const [point] = videoPositions(saved.card, saved.media_job);
    assert.equal(point.start_ms, mode === 'clip' ? 0 : 61125);
    assert.equal(point.source_range, '01:01.125');
    assert.equal(core.search({ q: '浏览器收藏' }).find(c => c.id === id)?.segment_matches?.[0].source_range, point.source_range);
    assert.equal((await core.add(input)).card.frontmatter.title, '新的标题');
  }
  assert.equal(core.search({}).length, 3);
  assert.equal(videoLink('https://example.org/a.webm#t=4', 3210), 'https://example.org/a.webm#t=3.21');
});

test('browser input preserves referring page and only accepts supported targets', async () => {
  const image = capture({ kind: 'image', url: 'https://example.org/image.png' });
  const input = await browserCardInput({ capture: image, source_file: 'ignored', processMediaNow: true });
  assert.equal(input?.type, 'image');
  assert.equal(input.source_url, 'https://example.org/image.png');
  assert.equal(input.browser_capture?.page_url, image.page_url);
  assert.equal(input.source_file, undefined);
  assert.equal(input.processMediaNow, undefined);
  const page = await browserCardInput({ capture: capture({ kind: 'page' }) });
  assert.equal(page?.type, 'web');
  assert.equal(page.source_url, image.page_url);
  assert.equal(await browserCardInput({ capture: capture({ kind: 'prompt' }), prompt: '  ' }), null);
  assert.equal(readBrowserCapture({ ...image, request_id: '../invalid' }), null);
  assert.equal(readBrowserCapture({ ...image, page_url: 'file:///local' }), null);
  assert.equal(videoLink('https://notyoutube.com/watch?v=x', 0), null);
  const rect = { x: 20, y: 30, width: 40, height: 50, viewport_width: 100, viewport_height: 100, scroll_x: 0, scroll_y: 1200 };
  assert.equal(readBrowserCapture(capture({ kind: 'region', rect: { ...rect, width: 85 } })), null);
  assert.equal(await browserCardInput({ capture: capture({ kind: 'region', rect }), region_png: 'data:image/png;base64,AAAA' }), null);
});
