// Loaded only in a disposable copy of the ZIP by portable-win.mjs.
import { app, clipboard, dialog, globalShortcut } from 'electron';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';

const { TRIAL_LIBRARY: library, TRIAL_RESULT: result, TRIAL_UPGRADE } = process.env;
const upgrade = TRIAL_UPGRADE === 'true';
assert.equal(os.homedir(), process.env.USERPROFILE);
app.setPath('userData', process.env.APPDATA);
globalShortcut.register = () => true;
dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [library] });
let copied = '';
clipboard.writeText = text => { copied = text; };

function finish(error) {
  fs.writeFileSync(result, JSON.stringify({ pid: process.pid, error: error?.stack, copied }));
  app.quit();
}
setTimeout(() => finish(new Error('Desktop startup timeout')), 25000).unref();
app.once('browser-window-created', (_, win) => {
  win.show = () => {};
  win.webContents.once('did-finish-load', () => check(win.webContents).then(() => finish(), finish));
});

async function check(web) {
  assert.ok(app.isPackaged);
  const js = code => web.executeJavaScript(code, true);
  const wait = async condition => {
    for (let n = 0; n < 80; n++) {
      if (await js('Boolean(' + condition + ')')) return;
      await sleep(80);
    }
    throw new Error(condition + '\n' + await js('document.body.innerText'));
  };
  await js(`
    window.btn = text => [...document.querySelectorAll('button')].find(b => b.innerText.trim() === text);
    window.search = text => {
      const input = document.querySelector('header input');
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(input, text);
      input.dispatchEvent(new Event('input', { bubbles: true }));
    };
    window.tile = () => document.querySelector('main img[alt="蓝色海岸"]');
    void 0;
  `);
  const info = await js('window.visualbrew.getLibraryInfo()');
  assert.equal(info.portable_cli, path.join(path.dirname(result), 'vbrew.exe'));
  assert.equal(info.library_path, upgrade ? library : path.join(os.homedir(), 'Documents/VisualBrewLibrary'));
  assert.ok(info.agent_skills_installed.source_hash, 'Skill source missing');
  if (upgrade) {
    await wait('tile()?.naturalWidth');
    await js('document.querySelector("button[title=\'设置与 Agent 接入\']").click()');
    await wait('btn("立即更新")');
    await js('btn("立即更新").click()');
    await wait('btn("重新覆盖")');
    return;
  }
  await wait('document.body.innerText.includes("安装或更新 Skill")');
  await js('document.querySelector("main button").click()');
  await wait('btn("切换目录")');
  await wait('document.body.innerText.includes("无法下载在线视频") && document.body.innerText.includes("补做缺失媒体")');
  await js('btn("切换目录").click()');
  await wait('document.body.innerText.includes("本地 素材库")');
  await js('document.querySelector(\'[aria-label="安装或更新 Codex Skill"]\').click()');
  await wait('btn("重新覆盖")');
  await js('document.querySelector(\'[aria-label="关闭设置"]\').click()');
  const image = fs.readFileSync(path.join(app.getAppPath(), 'assets/icon.png')).toString('base64');
  await js(`
    const files = new DataTransfer();
    files.items.add(new File([Uint8Array.from(atob("${image}"), c => c.charCodeAt(0))], '蓝色海岸.png', {type:'image/png'}));
    document.querySelector('main').dispatchEvent(new DragEvent('drop', { bubbles: true, dataTransfer: files }));
  `);
  await wait('tile()?.naturalWidth');
  await js('search("nonexistent")');
  await wait('!tile() && btn("收录参考卡")');
  await js('search("海岸")');
  await wait('tile()?.naturalWidth');
  await js('tile().click()');
  await wait('btn("复制给 Agent 参考")');
  await js('btn("复制给 Agent 参考").click()');
  await wait('btn("已复制给 Agent")');
}
