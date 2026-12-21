// npm run build && node tests/regions-desktop.mjs
import electron from 'electron';
import assert from 'node:assert/strict';
import { execFileSync, execFile } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { setTimeout as sleep } from 'node:timers/promises';
import { lessons, prompt } from '../benchmarks/regions/lessons.mjs';

const fixtures = path.resolve('benchmarks/regions');
const cli = (...args) => JSON.parse(execFileSync('node', ['packages/cli/dist/index.js', ...args, '--json'],
  { encoding: 'utf8', windowsHide: true }));
if (!process.versions.electron) {
  const { default: sharp } = await import('sharp');
  const { createVisualBrewCore } = await import('@visualbrew/core');
  fs.mkdirSync('.tmp', { recursive: true });
  const root = fs.mkdtempSync(path.resolve('.tmp/issue5-'));
  process.env.VISUALBREW_HOME = path.join(root, 'home');
  process.env.VISUALBREW_LIBRARY = path.join(root, 'library');
  console.log('Evidence:', root);
  const server = http.createServer((req, res) => {
    const file = req.url === '/folio' ? 'folio.html' : 'grid.html';
    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    res.end(fs.readFileSync(path.join(fixtures, file)));
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const url = 'http://127.0.0.1:' + server.address().port;
  const ids = {};
  try {
    for (const name of ['folio', 'grid']) ids[name] = cli('add', url + '/' + name, '--type', 'web').id;
    await promisify(execFile)(electron, ['apps/desktop', '--force-device-scale-factor=1', '--user-data-dir=' + root], {
      env: { ...process.env, VISUALBREW_DESKTOP_SMOKE: '1' }, timeout: 60000, windowsHide: true,
    });
  } finally { server.close(); }
  await sharp(path.join(fixtures, 'orbit.svg')).png().toFile(path.join(root, 'orbit.png'));
  ids.orbit = cli('add', path.join(root, 'orbit.png'), '--visual-source', 'code_art', '--process').id;
  ids.mountains = cli('add', path.join(fixtures, 'mountains-3.png'), '--visual-source', 'diffusion',
    '--prompt', prompt, '--process').id;
  for (const [name, id] of Object.entries(ids)) {
    const { paths, card } = cli('get', id);
    if (name === 'grid' || name === 'folio') {
      assert.ok(paths.viewport && paths.original && paths.webTokens, JSON.stringify(paths));
      const tokens = JSON.parse(fs.readFileSync(paths.webTokens));
      const vp = await sharp(paths.viewport).metadata();
      const full = await sharp(paths.original).metadata();
      assert.ok(Math.abs(vp.width / vp.height - 1.6) < 0.01);
      assert.ok(full.height > vp.height);
      assert.equal(tokens.capture.height, name === 'grid' ? 1504 : 1500);
      const sample = suffix => tokens.style_samples.find(s => s.selector.endsWith(suffix));
      assert.equal(sample('h1:nth-of-type(1)').font_size, name === 'grid' ? '44px' : '108px');
      if (name === 'grid') {
        const s = sample('section:nth-of-type(7)');
        assert.deepEqual(s.rect, { x: 96, y: 1008, width: 400, height: 400 });
        assert.equal(s.radius, '16px');
        assert.deepEqual(s.border, Array(4).fill('1px solid rgb(53, 80, 97)'));
        assert.equal(s.shadow, 'rgba(0, 0, 0, 0.2) 0px 8px 24px 0px');
        const p = tokens.font_samples.find(s => s.selector === 'p');
        assert.match(p.font_family, /Missing Station Font/);
        assert.ok(p.rendered_fonts?.length && !p.rendered_fonts.includes('Missing Station Font'));
      } else {
        assert.equal(sample('button:nth-of-type(1)').radius, '32px');
        assert.equal(sample('button:nth-of-type(1)').shadow, 'none');
        assert.equal(sample('main:nth-of-type(1)').columns, '760px 400px');
      }
    } else {
      assert.equal(card.source_prompt, name === 'mountains' ? prompt : '');
      assert.equal(card.frontmatter.visual_source, name === 'mountains' ? 'diffusion' : 'code_art');
    }
    const file = path.join(root, name + '.json');
    fs.writeFileSync(file, JSON.stringify(lessons[name], null, 2));
    const { original_hash } = cli('regions', id);
    assert.equal(cli('regions', id, '--original-hash', original_hash, '--file', file).entries.length, 1);
    assert.equal(cli('get', id).card.content_hash, card.content_hash);
  }
  const core = createVisualBrewCore({ libraryPath: process.env.VISUALBREW_LIBRARY });
  core.syncIndex({ full: true });
  const cases = core.getDictionary().cases.filter(c => c.position.kind === 'region');
  assert.equal(cases.length, 4);
  assert.ok(cases.every(c => c.status === 'pending'));
  core.close();
  for (const [query, count] of [['大标题小正文', 2], ['Visual Hierarchy', 2], ['空气透视', 1], ['留白', 1]]) {
    const hits = cli('search', '--q', query).items.filter(c => c.region_matches?.length);
    assert.equal(hits.length, count, query);
  }
  execFileSync(electron, [fileURLToPath(import.meta.url), root], { stdio: 'inherit', timeout: 45000, windowsHide: true });
  process.exit(0);
}

const { app, ipcMain } = electron;
const root = process.argv[2];
app.setPath('userData', root);
async function check(win) {
  const js = s => win.webContents.executeJavaScript(s, true);
  const wait = async s => {
    for (let i = 0; i < 100; i++) {
      if (await js('Boolean(' + s + ')')) return;
      await sleep(100);
    }
    throw Error(s + '\n' + await js('document.body.innerText'));
  };
  let copied = '';
  ipcMain.removeHandler('clipboard:writeText');
  let agentPrompt = false;
  ipcMain.handle('clipboard:writeText', (_, value, agent) => { copied = value; agentPrompt = agent; });
  await js(`
    window.one = s => [...document.querySelectorAll(s)].find(e => e.getClientRects().length && !e.closest('[inert]'));
    window.btn = s => [...document.querySelectorAll('button')].find(e => e.innerText.includes(s) && e.getClientRects().length && !e.closest('[inert]'));
    window.fill = (el, value) => {
      Object.getOwnPropertyDescriptor(Object.getPrototypeOf(el), 'value').set.call(el, value);
      el.dispatchEvent(new Event('input', { bubbles: true }));
    };
    void 0;
  `);
  await wait('one("input[placeholder*=搜索]")');
  await js('fill(one("input[placeholder*=搜索]"),"Visual Hierarchy")');
  await wait('btn("定位区域 · 下排左侧气象卡")');
  await js('btn("定位区域 · 下排左侧气象卡").click()');
  await wait('one("[aria-label=已选区域]")?.style.top === "67.02%" && btn("引用区域与取舍")');
  await js('fill(one("article textarea"),"只借鉴温度数字的层级")');
  await wait('!btn("保存个人修改").disabled');
  await js('btn("保存个人修改").click()');
  await wait('btn("保存个人修改").disabled && document.body.innerText.includes("已保存个人修改")');
  await js('btn("引用区域与取舍").click()');
  await sleep(200);
  assert.match(copied, /只借鉴温度数字的层级/);
  assert.match(copied, /"y":6702/);
  assert.equal(agentPrompt, true);
  await js('btn("复制 DESIGN.md 指令").click()');
  await sleep(200);
  assert.match(copied, /DESIGN\.md/);
  assert.equal(agentPrompt, true);
  await js('btn("复制描述").click()');
  await sleep(200);
  assert.equal(copied, '只借鉴温度数字的层级');
  assert.equal(agentPrompt, false);
  win.setSize(1320, 880);
  win.webContents.invalidate();
  await sleep(700);
  fs.writeFileSync(path.join(root, 'detail.png'), (await win.webContents.capturePage()).toPNG());
  await js('btn("查看同类案例").click()');
  await wait('one("[role=dialog] main")?.innerText.includes("待核实 · 2")');
  await js('[...document.querySelectorAll("[role=dialog] article button")].find(b => b.innerText.includes("定位区域")).click()');
  await wait('one("[aria-label=已选区域]") && btn("引用区域与取舍")');
  console.log('PASS: web capture, code art, diffusion, region search, review, clipboard and dictionary');
}

app.once('browser-window-created', (_, win) => {
  win.show = () => {};
  win.webContents.setBackgroundThrottling(false);
  win.webContents.once('did-finish-load', () => check(win).then(() => app.exit(0), err => {
    console.error(err); app.exit(1);
  }));
});
await import('../apps/desktop/dist-electron/main.mjs');
