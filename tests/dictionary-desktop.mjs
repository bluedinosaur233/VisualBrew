// npm run build && node tests/breakdown-samples.mjs && node tests/dictionary-desktop.mjs
import electron from 'electron';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';

if (!process.versions.electron) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'vb-dictionary-ui-'));
  const { createVisualBrewCore } = await import('@visualbrew/core');
  const core = createVisualBrewCore({ libraryPath: path.join(root, 'library') });
  try {
    for (const take of ['A', 'B']) {
      const record = await core.add({ input: path.resolve('.tmp/issue21', take + '.mp4'),
        title: '窗口 ' + take, processMediaNow: true });
      await core.changeSegment(record.card.frontmatter.id, { action: 'add', draft: {
        start_ms: take === 'A' ? 500 : 1250, end_ms: 3500,
        note: take === 'A' ? '界面缩小，周围出现更多卡片' : '镜头拉远，整组卡片同比缩小',
      } });
    }
    const { default: sharp } = await import('sharp');
    for (const type of ['image', 'web']) {
      const { paths, card } = await core.add({ type, title: '样图 ' + type });
      const grid = '<svg xmlns="http://www.w3.org/2000/svg" width="640" height="' + (type === 'web' ? 2500 : 480) + '">' +
        '<pattern id="dots" width="16" height="16" patternUnits="userSpaceOnUse">' +
        '<rect width="16" height="16" fill="#15213a"/><circle cx="8" cy="8" r="2" fill="#ad9bff"/></pattern>' +
        '<rect width="100%" height="100%" fill="url(#dots)"/></svg>';
      await sharp(Buffer.from(grid)).png().toFile(path.join(paths.mediaDir, 'original.png'));
      await core.changeDictionary({ action: 'region', region: {
        card_id: card.frontmatter.id, term_id: 'style.dot-grid', rect: { x: 2500, y: 4000, width: 3000, height: 1200 },
        note: '选区 ' + type,
      } });
    }
    execFileSync(electron, [fileURLToPath(import.meta.url), root], {
      stdio: 'inherit', windowsHide: true, timeout: 60000,
    });
  } finally {
    core.close();
    fs.rmSync(root, { recursive: true, force: true, maxRetries: 5 });
  }
  process.exit(0);
}

const { app } = electron;
const temp = process.argv[2];
app.setPath('userData', temp);
process.env.VISUALBREW_HOME = path.join(temp, 'home');
process.env.VISUALBREW_LIBRARY = path.join(temp, 'library');

async function check(win) {
  const js = source => win.webContents.executeJavaScript(source, true);
  const wait = async condition => {
    for (let n = 0; n < 90; n++) {
      if (await js('Boolean(' + condition + ')')) return;
      await sleep(100);
    }
    throw Error('Timed out: ' + condition + '\n' + await js('document.body.innerText'));
  };
  await js(`
    window.one = s => [...document.querySelectorAll(s)].find(x => !x.closest('[inert]') && x.getClientRects().length);
    window.btn = (text, scope = document) => [...scope.querySelectorAll('button')].find(b =>
      !b.closest('[inert]') && b.getClientRects().length && (b.innerText.includes(text) || b.ariaLabel === text));
    window.row = text => [...document.querySelectorAll('[role=dialog] article')].find(r => r.innerText.includes(text));
    window.setField = (label, value) => {
      const el = one('[aria-label="' + label + '"]') || one('#personal-note');
      Object.getOwnPropertyDescriptor(Object.getPrototypeOf(el), 'value').set.call(el, value);
      el.dispatchEvent(new Event(el.tagName === 'SELECT' ? 'change' : 'input', { bubbles: true }));
    };
    window.player = () => one('video[controls]');
    window.esc = () => window.dispatchEvent(new KeyboardEvent('keydown', {key:'Escape'}));
    void 0;
  `);
  await wait('one("img[alt=\'窗口 A\']")');
  await js('one("img[alt=\'窗口 A\']").click()');
  await wait('player()?.readyState && btn("后拉观感 · 同类案例")');
  await js('player().currentTime = 1.1');
  await wait('Math.abs(player().currentTime - 1.1) < 0.03');
  await js('btn("后拉观感 · 同类案例").click()');
  await wait('one("[role=dialog] main")?.innerText.includes("待核实 · 2")');
  await js('btn("收藏概念").click()');
  await wait('btn("取消收藏")');
  await js('setField("我的解释","看主体和背景的比例")');
  await wait('!btn("保存解释").disabled');
  await js('btn("保存解释").click()');
  await wait('btn("保存解释").disabled');
  for (const name of ['窗口 A', '窗口 B']) {
    await js('btn("确认关联",row("' + name + '")).click()');
    await wait('btn("加入参考板",row("' + name + '"))');
  }
  await wait('one("[role=dialog] main").innerText.includes("2 个案例 · 2 张卡片")');
  await wait('row("窗口 B").querySelector("video")?.readyState >= 2');
  assert.equal(await js('row("窗口 B").querySelector("video").currentTime'), 1.25);
  assert.ok(await js('document.elementFromPoint(innerWidth / 2, innerHeight / 2)?.closest("[role=dialog]") !== null'));
  if (process.env.VB_DICTIONARY_SCREENSHOT) {
    win.setSize(1320, 880);
    win.webContents.invalidate();
    await sleep(800);
    fs.writeFileSync(process.env.VB_DICTIONARY_SCREENSHOT, (await win.webContents.capturePage()).toPNG());
  }
  await js('btn("加入参考板",row("窗口 B")).click()');
  await wait('btn("参考板 · 1")');
  await js('btn("播放区间",row("窗口 B")).click()');
  await wait('player() && !player().paused && player().currentTime >= 1.25 && player().currentTime < 3.5');
  await js('esc()');
  await wait('btn("关闭词典")');
  await js('esc()');
  await wait('player() && !one("[role=dialog]")');
  assert.ok(await js('Math.abs(player().currentTime - 1.1) < 0.03 && player().paused'));
  await js('esc()');
  await wait('!player()');
  await js('btn("视觉词典").click()');
  await wait('btn("参考板 · 1")');
  await js('btn("参考板 · 1").click()');
  await wait('btn("回看案例")');
  await js('setField("查找概念","Pull-back impression")');
  await wait('one("#personal-note")?.value === "看主体和背景的比例" && btn("取消收藏")');
  await js('setField("更正概念","effect.layered-scaling")');
  await wait('one("[role=dialog] main")?.innerText.includes("已从「后拉观感」更正")');
  await js('setField("概念类别","type")');
  await wait('one("[role=dialog] nav")?.innerText.includes("Sans-serif")');
  assert.equal(await js('one("[role=dialog] nav").innerText.includes("Dolly Out")'), false);
  await js('setField("概念类别","")');
  await js('setField("查找概念","圆点网格")');
  await wait('row("样图 image") && row("样图 web")');
  await wait('row("样图 image").querySelector("canvas")?.getContext("2d").getImageData(160,90,1,1).data[3] === 255');
  for (const type of ['image', 'web']) {
    await js('btn("定位区域",row("样图 ' + type + '")).click()');
    await wait('one("[aria-label=已选区域]")');
    assert.equal(await js('one("[aria-label=已选区域]").style.left'), '25%');
    assert.equal(await js('one("[aria-label=已选区域]").style.top'), '40%');
    await js('esc()');
    await wait('btn("关闭词典")');
  }
  console.log('PASS: dictionary, two videos, personal notes, board, return to original time and web/image regions');
}

app.once('browser-window-created', (_, win) => {
  win.show = () => {};
  win.webContents.setBackgroundThrottling(false);
  win.webContents.once('did-finish-load', async () => {
    try {
      await check(win);
      app.exit(0);
    } catch (error) {
      console.error(error);
      app.exit(1);
    }
  });
});
setTimeout(() => app.exit(1), 45000);
await import('../apps/desktop/dist-electron/main.mjs');
