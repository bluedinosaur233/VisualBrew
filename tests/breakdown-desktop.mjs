// Run after npm run build and node tests/breakdown-samples.mjs.
// node tests/breakdown-desktop.mjs
import electron from 'electron';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';

const samples = path.resolve('.tmp/issue21');
if (!process.versions.electron) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'vb-breakdown-ui-'));
  try {
    execFileSync(electron, [fileURLToPath(import.meta.url), root], {
      stdio: 'inherit', windowsHide: true, timeout: 60000,
    });
  } finally {
    fs.rmSync(root, { recursive: true, force: true, maxRetries: 5 });
  }
  process.exit(0);
}
const { app, ipcMain } = electron;
const temp = process.argv[2];
app.setPath('userData', temp);
process.env.VISUALBREW_LIBRARY = path.join(temp, 'library');
const run = (...args) => JSON.parse(execFileSync('node', ['packages/cli/dist/index.js', ...args, '--json'],
  { encoding: 'utf8', windowsHide: true }));
const { id } = run('add', path.join(samples, 'A.mp4'), '--title', 'Space lesson', '--recipe', '旧配方', '--process');
const counter = run('add', path.join(samples, 'B.mp4'), '--title', 'Second lesson', '--process');

async function check(win) {
  const web = win.webContents;
  const js = source => web.executeJavaScript(source, true).catch(error => {
    throw new Error('Renderer check failed: ' + source, { cause: error });
  });
  const wait = async predicate => {
    for (let n = 0; n < 100; n++) {
      if (await js('Boolean(' + predicate + ')')) return;
      await sleep(100);
    }
    throw Error('Timed out: ' + predicate + '\n' + await js('document.body.innerText'));
  };
  // Inspect the outgoing clipboard payload without changing the user's clipboard.
  let copied = '';
  ipcMain.removeHandler('clipboard:writeText');
  ipcMain.handle('clipboard:writeText', (_, text) => { copied = text; });
  await js(`
    window.btn = name => [...document.querySelectorAll('button')].find(
      b => b.getClientRects().length && b.innerText.includes(name));
    window.setField = (label, value) => {
      const el = document.querySelector('[aria-label="' + label + '"]');
      Object.getOwnPropertyDescriptor(Object.getPrototypeOf(el), 'value').set.call(el, value);
      el.dispatchEvent(new Event(el.tagName === 'SELECT' ? 'change' : 'input', { bubbles: true }));
    };
    window.player = () => document.querySelector('video[controls]');
    void 0;
  `);
  const open = async (title = 'Space lesson') => {
    const tile = `document.querySelector("img[alt='${title}']")`;
    await wait(tile);
    await js(tile + '.click()');
    await wait('player()?.readyState && btn("视觉拆解")');
    await js('btn("视觉拆解").click()');
  };
  await open();
  await wait('document.body.innerText.includes("尚未拆解")');
  await js('btn("复制拆解指令").click()');
  await sleep(100);
  assert.ok(copied.includes('vbrew breakdown ' + id + ' --start --json'));
  await js('setField("拆解范围","range")');
  await wait('btn("当前作起点")');
  await js('setField("拆解起点","00:00.500");setField("拆解终点","00:03.500");btn("复制拆解指令").click()');
  await sleep(100);
  assert.match(copied, /--start --range "00:00.500-00:03.500"/);
  assert.match(copied, /--run <run> --file/);
  const { latest } = run('breakdown', id, '--start', '--range', '00:00.500-00:03.500');
  await wait('document.body.innerText.includes("Agent 处理中")');
  const file = path.join(temp, 'lessons.json');
  const entry = {
    start_ms: 500, end_ms: 3500, term_id: 'camera.dolly-out',
    observation: '紫色窗口缩小，两侧的图表从它背后露出来。',
    evidence: '对照 0.5、1.5、2.5 和 3.5 秒的画面。',
    basis: '紫色前窗比两侧缩小得快，原来被遮住的边缘逐渐显露。',
    uncertainty: '不同图层分别缩放也能模拟这种变化。',
    effect: '从一项指标过渡到整组数据。', suitable: '介绍仪表盘全貌。', unsuitable: '读图表上的数字时。',
    description: '等读者看清中心卡片，再拉远到整个面板。',
  };
  fs.writeFileSync(file, JSON.stringify([entry, { ...entry, term_id: null, start_ms: 1000, end_ms: 2000,
    observation: '两侧图表上方的标题线逐渐露出。' }]));
  run('breakdown', id, '--run', latest.id, '--file', file);
  await wait('btn("紫色窗口")');
  assert.ok(await js('document.body.innerText.includes("原件无音轨")'));
  await js('setField("按概念筛选","camera.dolly-out")');
  assert.equal(await js('document.querySelectorAll("article:not([hidden])").length'), 1);
  await js('btn("紫色窗口").click()');
  await wait('player().currentTime >= 0.5 && !player().paused');
  await sleep(300);
  if (process.env.VB_TEST_SCREENSHOT) {
    win.setSkipTaskbar(true);
    win.setOpacity(0);
    win.showInactive();
    await sleep(700);
    fs.writeFileSync(path.join(samples, 'desktop.png'), (await web.capturePage()).resize({ width: 1280 }).toPNG());
    win.hide();
  }
  await js('player().currentTime = 3.4');
  await wait('player().currentTime < 1 && !player().seeking && !player().paused');
  await js('btn("退出循环").click(); player().currentTime = 3.4');
  await wait('player().currentTime > 3.6');
  await js('setField("我的创作描述","缩小日程卡，露出团队日历。");setField("我的纠错","也可能是分层缩放");setField("避免","图表");');
  await js('btn("保存个人修改").click()');
  await wait('btn("已纠错")');
  await js('btn("引用区间与取舍").click()');
  await sleep(100);
  assert.ok(copied.includes('避免 图表') && copied.includes('--range 00:00.5-00:03.5'));
  await js('window.dispatchEvent(new KeyboardEvent("keydown", {key:"Escape"}))');
  await wait('!player()');
  await open();
  await wait('btn("已纠错")');
  await js('btn("复制描述").click()');
  await sleep(100);
  assert.equal(copied, '缩小日程卡，露出团队日历。');
  assert.equal(run('get', id).card.vibe_recipe, '旧配方');
  await js('window.dispatchEvent(new KeyboardEvent("keydown", {key:"Escape"}))');
  await wait('!player()');
  await open('Second lesson');
  await wait('document.body.innerText.includes("尚未拆解")');
  assert.equal(await js('document.body.innerText.includes("Dolly Out")'), false);
  const mark = await js(`window.visualbrew.changeSegment('${counter.id}', {
    action:"add", draft:{ start_ms:500, end_ms:3500, note:"第二段", borrow:"中心不动", tags:["后拉观感"] }
  }).then(r => r.card.segments[0])`);
  await wait('document.querySelector("option[value=\'' + mark.id + '\']")');
  await js(`setField("拆解范围", "${mark.id}");btn("复制拆解指令").click()`);
  await sleep(100);
  assert.ok(copied.includes('--start --segment ' + mark.id));
  const second = run('breakdown', counter.id, '--start', '--segment', mark.id);
  fs.writeFileSync(file, JSON.stringify([{
    ...entry, term_id: 'camera.pull-back-look', observation: '三张卡片一起缩小，两边仍有一部分被挡住。',
    basis: '侧窗的高度始终约为中央窗口的一半。', uncertainty: '同比缩小不能区分变焦和整体缩放。',
    description: '让整组日程卡同比缩小，保留中心日程对两侧卡片的遮挡。',
  }]));
  run('breakdown', counter.id, '--run', second.latest.id, '--file', file);
  await wait('btn("三张卡片一起缩小")?.innerText.includes("后拉观感")');
  await js('btn("引用区间与取舍").click()');
  await sleep(100);
  assert.ok(copied.includes(mark.id) && copied.includes('中心不动'));
  // Search a Chinese mark in English, open the top hit and replay its lesson.
  await js('window.dispatchEvent(new KeyboardEvent("keydown", {key:"Escape"}))');
  await wait('!player()');
  await js(`
    const search = document.querySelector('header input[placeholder*="搜索"]');
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(search, 'Pull-back impression');
    search.dispatchEvent(new Event('input', { bubbles:true }));
  `);
  await wait('btn("第二段")');
  await open('Second lesson');
  await wait('btn("退出预览") && player().currentTime >= 0.5 && player().currentTime < 3.5');
  await wait('btn("三张卡片一起缩小")');
  await js('btn("三张卡片一起缩小").click()');
  await wait('btn("退出循环") && player().currentTime >= 0.5 && !player().paused');
  await js('btn("退出循环").click()');
  await js(`window.visualbrew.changeSegment('${counter.id}', {action:"delete", expected:${JSON.stringify(mark)}})`);
  await wait('document.body.innerText.includes("引用失效")');
  assert.ok(await js('btn("引用区间与取舍").disabled'));
  console.log('PASS: Electron selection, live results, filter, loop, exit, edits, reopen, counterexample, bilingual search and stale mark');
}

app.once('browser-window-created', (_, win) => {
  win.show = () => {};
  win.webContents.setBackgroundThrottling(false);
  win.webContents.once('did-finish-load', async () => {
    try {
      await check(win);
      app.exit(0);
    } catch (err) {
      console.error(err);
      app.exit(1);
    }
  });
});
setTimeout(() => app.exit(1), 45000);
await import('../apps/desktop/dist-electron/main.mjs');
