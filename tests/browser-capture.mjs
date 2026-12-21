// Run after npm run build. Use an isolated library and launch Electron twice.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import electron from 'electron';
import { createVisualBrewCore, videoPositions, videoLink } from '@visualbrew/core';

const region = {
  x: 10, y: 20, width: 80, height: 40, viewport_width: 1280, viewport_height: 720,
  scroll_x: 0, scroll_y: 339,
};
const capture = (target, title) => ({
  request_id: crypto.randomUUID(), page_title: title, page_url: 'https://www.youtube.com/watch?v=test&t=9',
  captured_at: '2026-12-16T06:12:34.000Z', active_ms: 1234, target,
});

if (!process.versions.electron) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'vb-browser-'));
  try {
    const probe = net.createServer();
    await new Promise(resolve => probe.listen(0, '127.0.0.1', resolve));
    const port = probe.address().port;
    await new Promise(resolve => probe.close(resolve));
    const core = createVisualBrewCore({ libraryPath: path.join(root, 'library') });
    core.updateConfig({ http_bridge_port: port });
    core.close();
    for (const pass of ['save', 'reopen']) {
      execFileSync(electron, [fileURLToPath(import.meta.url), root, pass], {
        windowsHide: true, stdio: 'inherit', timeout: 40000,
      });
    }
    console.log('PASS browser pairing, inbox, offline positions, restart, deduplication and source jump');
  } finally {
    fs.rmSync(root, { recursive: true, force: true, maxRetries: 5 });
  }
  process.exit(0);
}

const { app, ipcMain, clipboard, nativeImage } = electron;
const [, , root, pass] = process.argv;
app.setPath('userData', root);
process.env.VISUALBREW_LIBRARY = path.join(root, 'library');
const manifest = JSON.parse(fs.readFileSync('apps/extension/dist/manifest.json', 'utf8'));
assert.equal(manifest.manifest_version, 3);
assert.deepEqual(manifest.host_permissions, ['http://127.0.0.1/*']);
const origin = 'chrome-extension://' + createHash('sha256').update(Buffer.from(manifest.key, 'base64'))
  .digest('hex').slice(0, 32).replace(/./g, x => String.fromCharCode(97 + parseInt(x, 16)));

async function check(win) {
  const js = source => win.webContents.executeJavaScript(source, true);
  const wait = async predicate => {
    for (let n = 0; n < 120; n++) {
      if (await js('Boolean(' + predicate + ')')) return;
      await sleep(70);
    }
    throw Error('Timed out waiting for ' + predicate + '\n' + await js('document.body.innerText'));
  };
  let code;
  clipboard.writeText = value => { code = value; };
  let opened;
  ipcMain.removeHandler('shell:openExternal');
  ipcMain.handle('shell:openExternal', (_, url) => { opened = url; });
  await js(`window.findText = (tag, label) => [...document.querySelectorAll(tag)]
    .find(node => node.textContent.includes(label)); void 0`);
  await wait('document.querySelector("button[title*=设置]")');
  await js('document.querySelector("button[title*=设置]").click()');
  await wait('findText("button", "复制配对码")?.disabled === false');
  await js('findText("button","复制配对码").click()');
  for (let n = 0; !code && n < 50; n++) await sleep(50);
  assert.ok(code);
  const [port, token] = code.split('.');
  const headers = { Origin: origin, Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' };
  const endpoint = 'http://127.0.0.1:' + port + '/v1/';
  const health = (patch = {}) => fetch(endpoint + 'health', { headers: { ...headers, ...patch } });
  assert.equal((await health()).status, 200);
  assert.equal((await health({ Origin: 'https://example.org' })).status, 403);
  assert.equal((await health({ Authorization: 'Bearer expired' })).status, 401);
  const submit = body => fetch(endpoint + 'cards', { method: 'POST', headers, body: JSON.stringify(body) });
  const add = async body => {
    const res = await submit(body);
    assert.equal(res.status, 200);
    const { id } = await res.json();
    assert.ok(id);
    return id;
  };
  const saved = path.join(root, 'fixture.json');
  if (pass === 'save') {
    assert.equal((await submit({ capture: capture({ kind: 'image', url: 'file:///a' }, 'invalid') })).status, 400);
    assert.equal((await submit({ capture: capture({ kind: 'video', position_ms: 500, mode: 'clip', end_ms: 1 }, 'invalid') })).status, 400);
    const png = nativeImage.createFromPath(path.resolve('apps/desktop/assets/icon.png'))
      .resize({ width: 160, height: 80 }).toPNG();
    const body = { capture: capture({ kind: 'region', rect: region }, 'Crop test'), tags: ['crop'],
      note: '蓝紫渐变', region_png: 'data:image/png;base64,' + png.toString('base64') };
    const [id, duplicate] = await Promise.all([add(body), add(body)]);
    assert.equal(id, duplicate);
    const video = await add({ capture: capture({ kind: 'video', position_ms: 16375, mode: 'link' }, 'Video test') });
    await add({ capture: capture({ kind: 'prompt' }, 'Prompt test'), prompt: 'A glass garden' });
    const fixture = http.createServer((req, res) => {
      if (req.url === '/image.png') res.writeHead(200, { 'Content-Type': 'image/png' }).end(png);
      else res.writeHead(200, { 'Content-Type': 'text/html' }).end('<title>Local page</title><h1>VisualBrew</h1>');
    });
    await new Promise(resolve => fixture.listen(0, '127.0.0.1', resolve));
    try {
      const page_url = 'http://127.0.0.1:' + fixture.address().port + '/';
      const page = await add({ capture: { ...capture({ kind: 'page' }, 'Page test'), page_url } });
      const image = await add({ capture: {
        ...capture({ kind: 'image', url: page_url + 'image.png' }, 'Image test'), page_url,
      } });
      await wait('findText("h3", "Crop test") && findText("h3", "Video test") && findText("h3", "Image test")');
      for (const key of [id, page, image]) {
        for (let n = 0; n < 160; n++) {
          if (await js(`window.visualbrew.getCard("${key}").then(r => r.paths.cover !== null)`)) break;
          await sleep(75);
        }
        assert.ok(await js(`window.visualbrew.getCard("${key}").then(r => r.paths.cover !== null)`));
      }
    } finally {
      fixture.close();
    }
    fs.writeFileSync(saved, JSON.stringify({ id, video, body, tokenHash: createHash('sha256').update(token).digest('hex') }));
    return;
  }
  const { id, video, body, tokenHash } = JSON.parse(fs.readFileSync(saved, 'utf8'));
  assert.equal(tokenHash, createHash('sha256').update(token).digest('hex'));
  assert.equal(await add(body), id);
  await js('window.visualbrew.processMedia(' + JSON.stringify({ cardId: id, force: true }) + ')');
  await js('window.visualbrew.reindex(true)');
  const cards = await js('window.visualbrew.searchCards({})');
  assert.equal(cards.length, 5);
  const get = key => js(`window.visualbrew.getCard("${key}")`);
  const crop = await get(id);
  assert.deepEqual(crop.card.frontmatter.extra_frontmatter.browser_capture, body.capture);
  assert.equal(crop.card.frontmatter.user_note, body.note);
  assert.deepEqual(crop.card.frontmatter.tags, body.tags);
  assert.equal(fs.readFileSync(crop.paths.original).toString('base64'), body.region_png.split(',')[1]);
  assert.equal(crop.paths.webTokens, null);
  assert.ok(crop.paths.cover && crop.media_job.steps.cover.duration_ms >= 0);
  const page = await get(cards.find(c => c.title === 'Page test').id);
  const image = await get(cards.find(c => c.type === 'image').id);
  assert.ok(page.paths.original && page.paths.webTokens);
  assert.equal(image.card.frontmatter.extra_frontmatter.browser_capture.page_url, page.card.frontmatter.source_url);
  assert.equal(image.card.frontmatter.source_url, page.card.frontmatter.source_url + 'image.png');
  assert.equal((await get(cards.find(c => c.type === 'prompt').id)).card.source_prompt, 'A glass garden');
  const bookmark = await get(video);
  assert.equal(bookmark.media_job.steps.original.status, 'skipped');
  assert.equal(videoPositions(bookmark.card, bookmark.media_job)[0].start_ms, 16375);
  await js('window.dispatchEvent(new KeyboardEvent("keydown", {key:"Escape"}))');
  await js('findText("h3","Crop test").click()');
  await wait('document.body.innerText.includes("网页选区 (10, 359)") && findText("button", "选区原图")');
  await js('findText("button","选区原图").click()');
  await wait(`document.querySelector('[aria-label="区域标记"] img[alt="Crop test 选区原图"]')?.naturalWidth && findText("button","框选区域")`);
  await js('window.dispatchEvent(new KeyboardEvent("keydown", {key:"Escape"}))');
  await wait('!findText("button", "选区原图")');
  await js('findText("h3","Video test").click()');
  await wait('findText("button","跳到源视频 00:16.375")');
  await js('findText("button","跳到源视频").click()');
  await sleep(150);
  assert.equal(opened, 'https://www.youtube.com/watch?v=test&t=16');
  assert.equal(videoLink('https://www.bilibili.com/video/BV1?p=2', 16500), 'https://www.bilibili.com/video/BV1?p=2&t=16');
  console.log('Crop active ms', body.capture.active_ms, 'cover ms', crop.media_job.steps.cover.duration_ms);
}

app.once('browser-window-created', (_, win) => {
  win.show = () => {};
  win.webContents.setBackgroundThrottling(false);
  win.webContents.once('did-finish-load', () => check(win).then(() => app.exit(0), error => {
    console.error(error);
    app.exit(1);
  }));
});
setTimeout(() => app.exit(1), 30000);
await import('../apps/desktop/dist-electron/main.mjs');
