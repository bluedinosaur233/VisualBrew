import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';
import { VisualBrewCore } from '../packages/core/dist/index.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const CLI_ENTRY = path.join(ROOT, 'packages/cli/dist/index.js');
const DESKTOP_DIR = path.join(ROOT, 'apps/desktop');
const ELECTRON_BIN = path.join(
  ROOT,
  'node_modules/electron/dist',
  process.platform === 'win32' ? 'electron.exe' : 'electron'
);

function runVbrew(args, envExtra = {}) {
  const res = spawnSync(process.execPath, [CLI_ENTRY, ...args], {
    encoding: 'utf8',
    env: { ...process.env, ...envExtra },
  });
  return {
    status: res.status ?? 1,
    stdout: res.stdout ?? '',
    stderr: res.stderr ?? '',
  };
}

function runElectronAsync(envExtra = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(ELECTRON_BIN, [DESKTOP_DIR], {
      env: { ...process.env, ...envExtra },
    });
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', (chunk) => {
      stdout += chunk.toString('utf8');
    });
    child.stderr.on('data', (chunk) => {
      stderr += chunk.toString('utf8');
    });
    const timer = setTimeout(() => {
      child.kill();
      reject(new Error(`Electron smoke timed out.\nSTDOUT:\n${stdout}\nSTDERR:\n${stderr}`));
    }, 45_000);
    child.on('error', (err) => {
      clearTimeout(timer);
      reject(err);
    });
    child.on('close', (code) => {
      clearTimeout(timer);
      resolve({ status: code ?? 1, stdout, stderr });
    });
  });
}

async function startFixtureWebServer() {
  const html = `<!doctype html>
  <html lang="en">
    <head>
      <meta charset="utf-8" />
      <title>Linear Style Demo Showcase</title>
      <meta name="description" content="Dark minimal motion and glowing purple UI showcase" />
      <style>
        body {
          margin: 0;
          background: #0A0A0F;
          color: #F8FAFC;
          font-family: "Space Grotesk", "Inter", sans-serif;
          min-height: 1600px;
          padding: 80px;
        }
        .hero {
          background: #12121D;
          border: 1px solid #7C3AED;
          border-radius: 20px;
          padding: 64px;
        }
        h1 { font-size: 56px; color: #F8FAFC; margin: 0 0 24px; }
        .cta {
          display: inline-block;
          background: #7C3AED;
          color: #FFFFFF;
          padding: 18px 36px;
          border-radius: 12px;
          font-size: 20px;
          font-weight: 600;
        }
        .glow-panel {
          margin-top: 48px;
          height: 360px;
          background: #7C3AED;
          border-radius: 24px;
        }
      </style>
    </head>
    <body>
      <main class="hero">
        <h1>Brew Visual References</h1>
        <p style="color:#94A3B8;font-size:20px;font-family:'VB Missing Fixture 20', sans-serif">Dark minimal surface with restrained violet glow.</p>
        <code></code>
        <button class="cta">Get Started</button>
        <div class="glow-panel"></div>
      </main>
    </body>
  </html>`;

  const server = http.createServer((_req, res) => {
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    res.end(html);
  });

  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const addr = server.address();
  return {
    server,
    url: `http://127.0.0.1:${addr.port}/showcase`,
  };
}

async function main() {
  const lib = fs.mkdtempSync(path.join(os.tmpdir(), 'vbrew-e2e-accept-'));
  const { server, url: fixtureUrl } = await startFixtureWebServer();

  try {
    console.log('=== Acceptance Step 1: CLI offline capture (Desktop closed) ===');

    // 1a. Capture web card offline via CLI -> must return ID and web_capture=pending_desktop
    const addWeb = runVbrew([
      'add',
      fixtureUrl,
      '--note',
      '初始网页备注',
      '--library',
      lib,
      '--json',
    ]);
    assert.equal(addWeb.status, 0, addWeb.stderr);
    const webAddJson = JSON.parse(addWeb.stdout);
    assert.equal(webAddJson.type, 'web');
    assert.equal(webAddJson.web_capture, 'pending_desktop');
    const webId = webAddJson.id;
    console.log(`  [OK] Web card added offline: ${webId} (web_capture=${webAddJson.web_capture})`);

    // 1b. Capture video clip card via CLI -> must persist clip_range
    const addVideo = runVbrew([
      'add',
      'https://www.bilibili.com/video/BV1vbrewclip',
      '--clip-range',
      '00:12-00:25',
      '--note',
      '视频片段初始备注',
      '--library',
      lib,
      '--json',
    ]);
    assert.equal(addVideo.status, 0, addVideo.stderr);
    const videoAddJson = JSON.parse(addVideo.stdout);
    assert.equal(videoAddJson.type, 'video');
    assert.equal(videoAddJson.video_mode, 'clip');
    assert.equal(videoAddJson.clip_range, '00:12-00:25');
    const videoId = videoAddJson.id;
    console.log(`  [OK] Video clip card added offline: ${videoId} (clip_range=${videoAddJson.clip_range})`);

    // 1c. Capture a local image card & process immediately via CLI so we can verify Desktop does NOT re-run done steps
    const sampleImg = path.join(lib, 'already-done-input.png');
    await sharp({
      create: {
        width: 240,
        height: 160,
        channels: 3,
        background: { r: 20, g: 184, b: 166 },
      },
    })
      .png()
      .toFile(sampleImg);
    const addImg = runVbrew([
      'add',
      sampleImg,
      '--process',
      '--library',
      lib,
      '--json',
    ]);
    assert.equal(addImg.status, 0, addImg.stderr);
    const imgAddJson = JSON.parse(addImg.stdout);
    const imgCoverPath = imgAddJson.paths.cover;
    assert.ok(imgCoverPath && fs.existsSync(imgCoverPath));
    const imgCoverMtimeBefore = fs.statSync(imgCoverPath).mtimeMs;
    console.log(`  [OK] Local image pre-processed via CLI: ${imgAddJson.id}`);

    console.log('=== Acceptance Step 2: Launch Desktop (ElectronWebCaptureProvider auto-resume) ===');
    assert.ok(
      fs.existsSync(ELECTRON_BIN),
      `Electron binary not found at ${ELECTRON_BIN}`
    );

    const electronRun = await runElectronAsync({
      VISUALBREW_LIBRARY: lib,
      VISUALBREW_DESKTOP_SMOKE: '1',
    });
    assert.equal(
      electronRun.status,
      0,
      `Electron smoke failed:\nSTDOUT:\n${electronRun.stdout}\nSTDERR:\n${electronRun.stderr}`
    );

    const smokeLine = electronRun.stdout
      .split(/\r?\n/)
      .find((line) => line.trim().startsWith('{"smoke":true'));
    assert.ok(smokeLine, `Missing smoke JSON in Electron output:\n${electronRun.stdout}`);
    const smokePayload = JSON.parse(smokeLine);

    const webProcessed = smokePayload.result.processed.find(
      (p) => p.card_id === webId
    );
    assert.ok(webProcessed, 'Web card should be auto-processed by Desktop startup');
    assert.deepEqual(webProcessed.executed_steps, ['web_capture', 'cover']);

    // Verify already-completed image card was NOT re-processed!
    const imgReprocessed = smokePayload.result.processed.find(
      (p) => p.card_id === imgAddJson.id
    );
    assert.equal(imgReprocessed, undefined, 'Already-completed image card must NOT re-run');
    assert.equal(fs.statSync(imgCoverPath).mtimeMs, imgCoverMtimeBefore);

    // Inspect captured webpage artifacts
    const webAfterDesktop = JSON.parse(
      runVbrew(['get', webId, '--library', lib, '--json']).stdout
    );
    assert.equal(webAfterDesktop.media_job.steps.web_capture.status, 'done');
    assert.equal(webAfterDesktop.media_job.steps.cover.status, 'done');
    assert.ok(fs.existsSync(webAfterDesktop.paths.original));
    assert.ok(fs.existsSync(webAfterDesktop.paths.cover));
    assert.ok(fs.existsSync(webAfterDesktop.paths.webTokens));
    assert.equal(
      webAfterDesktop.card.frontmatter.title,
      'Linear Style Demo Showcase'
    );
    assert.ok(
      webAfterDesktop.card.frontmatter.color_families.includes('black') &&
        webAfterDesktop.card.frontmatter.color_families.includes('purple'),
      `Expected black & purple from real Electron capture, got ${JSON.stringify(webAfterDesktop.card.frontmatter.color_families)}`
    );
    const tokens = JSON.parse(
      fs.readFileSync(webAfterDesktop.paths.webTokens, 'utf8')
    );
    assert.ok(tokens.fonts.includes('Space Grotesk'));
    const heading = tokens.font_samples.find(s => s.selector === 'h1');
    assert.match(heading.font_family, /Space Grotesk.*Inter.*sans-serif/);
    const paragraph = tokens.font_samples.find(s => s.selector === 'p');
    assert.match(paragraph.font_family, /VB Missing Fixture 20.*sans-serif/);
    assert.ok(paragraph.rendered_fonts?.length > 0);
    assert.ok(!paragraph.rendered_fonts.includes('VB Missing Fixture 20'));
    assert.equal(tokens.font_samples.find(s => s.selector === 'code').rendered_fonts, null);
    console.log('  [OK] CSS fallback verified by glyph usage:', paragraph);
    console.log(
      `  [OK] Real Electron BrowserWindow captured screenshot + CSS tokens (${tokens.colors.join(', ')}) & skipped already-done card`
    );

    console.log('=== Acceptance Step 3: Concurrent Agent enrich + Desktop user_note edit + CONFLICT guard ===');
    const oldRecipeHash = webAfterDesktop.recipe_hash;

    // Desktop user edits user_note while Agent is analyzing
    const desktopCore = new VisualBrewCore({ libraryPath: lib });
    try {
      await desktopCore.update(webId, {
        user_note: '桌面端用户实时修改的备注：深炭黑配紫色发光边框太高级了',
      });
    } finally {
      desktopCore.close();
    }

    // Agent writes back patch via CLI `vbrew enrich` with oldRecipeHash
    const recipeFile = path.join(lib, 'agent-recipe.md');
    fs.writeFileSync(
      recipeFile,
      `### DESIGN.md 风格配方\n- 背景基色：\`#0A0A0F\`\n- 紫光强调：\`#7C3AED\`\n- 字体：Space Grotesk\n`,
      'utf8'
    );
    const enrichOk = runVbrew([
      'enrich',
      webId,
      '--tags',
      '暗黑科技,Linear风,网页参考',
      '--mood',
      '克制,高级感',
      '--plain-memory',
      '黑底配淡淡紫色光晕的极简暗黑网页，像Linear发布会风格',
      '--recipe-file',
      recipeFile,
      '--expected-recipe-hash',
      oldRecipeHash,
      '--library',
      lib,
      '--json',
    ]);
    assert.equal(enrichOk.status, 0, enrichOk.stdout + enrichOk.stderr);
    const enriched = JSON.parse(enrichOk.stdout);
    assert.equal(enriched.card.frontmatter.status, 'ready');
    assert.equal(
      enriched.card.frontmatter.user_note,
      '桌面端用户实时修改的备注：深炭黑配紫色发光边框太高级了'
    );
    assert.match(enriched.card.vibe_recipe, /Space Grotesk/);
    console.log('  [OK] Concurrent user_note edit + Agent enrich merged losslessly');

    // Now test TRUE conflict on vibe_recipe
    const preConflictHash = enriched.recipe_hash;
    const desktopCore2 = new VisualBrewCore({ libraryPath: lib });
    try {
      await desktopCore2.update(webId, {
        vibe_recipe: '用户手改了风格配方：强调青绿色光晕',
      });
    } finally {
      desktopCore2.close();
    }

    const conflictAttempt = runVbrew([
      'enrich',
      webId,
      '--recipe',
      'Agent 基于旧哈希的盲写尝试',
      '--expected-recipe-hash',
      preConflictHash,
      '--library',
      lib,
      '--json',
    ]);
    assert.equal(conflictAttempt.status, 2);
    const conflictJson = JSON.parse(conflictAttempt.stdout);
    assert.equal(conflictJson.code, 'CONFLICT');
    const afterConflict = JSON.parse(
      runVbrew(['get', webId, '--library', lib, '--json']).stdout
    );
    assert.match(afterConflict.card.vibe_recipe, /用户手改了风格配方/);
    console.log('  [OK] Same-section concurrent edit properly rejected with CONFLICT (exit 2)');

    console.log('=== Acceptance Step 4: Delete index.sqlite -> rebuild -> fuzzy + color recall & zero media re-run ===');
    const dbPath = path.join(lib, '.visualbrew', 'index.sqlite');
    for (const suffix of ['', '-wal', '-shm']) {
      if (fs.existsSync(dbPath + suffix)) fs.unlinkSync(dbPath + suffix);
    }
    assert.equal(fs.existsSync(dbPath), false);

    const reindex = runVbrew(['reindex', '--library', lib, '--json']);
    assert.equal(reindex.status, 0, reindex.stderr);
    const reindexJson = JSON.parse(reindex.stdout);
    assert.equal(reindexJson.total, 3);

    const recalled = JSON.parse(
      runVbrew([
        'search',
        '--q',
        '黑底 紫光 Linear',
        '--color',
        'purple',
        '--library',
        lib,
        '--json',
      ]).stdout
    );
    assert.equal(recalled.count, 1);
    assert.equal(recalled.items[0].id, webId);
    assert.equal(
      recalled.items[0].user_note,
      '桌面端用户实时修改的备注：深炭黑配紫色发光边框太高级了'
    );

    // Video clip parameters still intact after DB deletion & rebuild
    const videoAfterRebuild = JSON.parse(
      runVbrew(['get', videoId, '--library', lib, '--json']).stdout
    );
    assert.equal(videoAfterRebuild.card.frontmatter.clip_range, '00:12-00:25');
    assert.equal(videoAfterRebuild.media_job.clip_range, '00:12-00:25');

    // Running Electron smoke a second time must NOT re-capture the already-done web card!
    const webOrigMtime = fs.statSync(webAfterDesktop.paths.original).mtimeMs;
    const secondElectron = await runElectronAsync({
      VISUALBREW_LIBRARY: lib,
      VISUALBREW_DESKTOP_SMOKE: '1',
    });
    assert.equal(secondElectron.status, 0);
    const secondSmokeLine = secondElectron.stdout
      .split(/\r?\n/)
      .find((line) => line.trim().startsWith('{"smoke":true'));
    const secondSmoke = JSON.parse(secondSmokeLine);
    assert.equal(
      secondSmoke.result.processed.find((p) => p.card_id === webId),
      undefined,
      'Completed web card must NOT be re-captured on second Desktop launch'
    );
    assert.equal(
      fs.statSync(webAfterDesktop.paths.original).mtimeMs,
      webOrigMtime
    );
    console.log('  [OK] SQLite deleted & rebuilt cleanly; fuzzy+color recall, clip_range, and idempotent media artifacts verified!');
    console.log('\nALL 4 MVP ARCHITECTURE ACCEPTANCE SCENARIOS PASSED!');
  } finally {
    server.close();
    fs.rmSync(lib, { recursive: true, force: true });
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
