import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import sharp from 'sharp';
import {
  buildYtDlpArgs,
  createVisualBrewCore,
  extractDominantColors,
  generateCoverAndColors,
  sanitizeVideoUrlForYtDlp,
} from '../src/index.js';

function makeTempDir(prefix = 'vbrew-media-test-'): string {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

async function createLinearStyleSampleImage(destPath: string): Promise<void> {
  // 400x300 dark canvas (#0A0A0F) with purple glow block (#7C3AED) and crisp light title strip (#E2E8F0)
  const svg = `<svg width="400" height="300" xmlns="http://www.w3.org/2000/svg">
    <rect width="400" height="300" fill="#0A0A0F"/>
    <rect x="60" y="130" width="280" height="90" rx="14" fill="#7C3AED"/>
    <rect x="50" y="40" width="260" height="36" rx="6" fill="#E2E8F0"/>
  </svg>`;
  await sharp(Buffer.from(svg)).png().toFile(destPath);
}

test('image pipeline generates cover.webp, extracts dark+purple dominant colors, and indexes color_families', async () => {
  const lib = makeTempDir();
  const sampleImg = path.join(lib, 'input-linear-ref.png');
  await createLinearStyleSampleImage(sampleImg);

  const core = createVisualBrewCore({ libraryPath: lib });
  try {
    const rec = await core.add({
      input: sampleImg,
      user_note: '黑底紫光卡片视觉参考',
      processMediaNow: true,
    });

    assert.equal(rec.card.frontmatter.type, 'image');
    assert.equal(rec.media_job.steps.original.status, 'done');
    assert.equal(rec.media_job.steps.cover.status, 'done');
    assert.ok(rec.paths.original && fs.existsSync(rec.paths.original));
    assert.ok(rec.paths.cover && fs.existsSync(rec.paths.cover));

    const meta = await sharp(fs.readFileSync(rec.paths.cover!)).metadata();
    assert.equal(meta.format, 'webp');

    // Verify dominant colors include dark canvas and purple accent
    assert.ok(rec.card.frontmatter.dominant_colors.length >= 2);
    assert.ok(
      rec.card.frontmatter.color_families.includes('black'),
      `expected black in ${JSON.stringify(rec.card.frontmatter.color_families)}`
    );
    assert.ok(
      rec.card.frontmatter.color_families.includes('purple'),
      `expected purple in ${JSON.stringify(rec.card.frontmatter.color_families)}`
    );

    // Search by color immediately finds this card
    const purpleHits = core.search({ color: 'purple' });
    assert.equal(purpleHits.length, 1);
    assert.equal(purpleHits[0].id, rec.card.frontmatter.id);
  } finally {
    core.close();
    fs.rmSync(lib, { recursive: true, force: true });
  }
});

test('tall webpage screenshot is cropped to hero ratio for cover.webp while keeping full original', async () => {
  const tmp = makeTempDir();
  try {
    const tallPng = path.join(tmp, 'tall-page.png');
    await sharp({
      create: {
        width: 1000,
        height: 4000,
        channels: 3,
        background: { r: 15, g: 23, b: 42 },
      },
    })
      .png()
      .toFile(tallPng);

    const coverOut = path.join(tmp, 'cover.webp');
    const res = await generateCoverAndColors({
      sourceImagePath: tallPng,
      outputCoverPath: coverOut,
      cropTallWebpage: true,
      maxWidth: 800,
    });

    assert.equal(res.width, 800);
    assert.ok(res.height <= 1100, `expected hero-cropped cover height, got ${res.height}`);
    const colors = await extractDominantColors(coverOut);
    assert.ok(colors.dominant_colors.length >= 1);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('buildYtDlpArgs handles full video and clip_range sections accurately', () => {
  const fullArgs = buildYtDlpArgs({
    url: 'https://www.bilibili.com/video/BV1test',
    outputTemplate: 'C:/tmp/original.tmp.%(ext)s',
    videoMode: 'full',
    clipRange: null,
    quality: '1080p',
    ffmpegDir: 'C:/Users/me/.visualbrew/bin',
  });
  assert.ok(fullArgs.includes('--no-playlist'));
  assert.ok(fullArgs.includes('--ffmpeg-location'));
  assert.equal(fullArgs.includes('--download-sections'), false);

  const clipArgs = buildYtDlpArgs({
    url: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ',
    outputTemplate: 'C:/tmp/original.tmp.%(ext)s',
    videoMode: 'clip',
    clipRange: '00:12-00:25',
    quality: '720p',
    ffmpegDir: null,
  });
  const sectionIdx = clipArgs.indexOf('--download-sections');
  assert.ok(sectionIdx >= 0);
  assert.equal(clipArgs[sectionIdx + 1], '*00:12-00:25');
  assert.ok(clipArgs.includes('--force-keyframes-at-cuts'));

  // Bilibili tracking query params are stripped while keeping meaningful params like p & t
  assert.equal(
    sanitizeVideoUrlForYtDlp(
      'https://www.bilibili.com/video/BV1Jwhy6BEMJ/?spm_id_from=333.337&vd_source=abc&p=2&t=12'
    ),
    'https://www.bilibili.com/video/BV1Jwhy6BEMJ/?p=2&t=12'
  );

  // Browser cookies flag & Node JS runtime are passed cleanly when configured
  const authArgs = buildYtDlpArgs({
    url: 'https://www.bilibili.com/video/BV1Jwhy6BEMJ/?spm_id_from=333.337',
    outputTemplate: 'C:/tmp/original.tmp.%(ext)s',
    videoMode: 'full',
    clipRange: null,
    quality: '1080p',
    ffmpegDir: null,
    nodeRuntimePath: 'D:/Program Files/nodejs/node.exe',
    cookiesBrowser: 'firefox',
  });
  const jsIdx = authArgs.indexOf('--js-runtimes');
  assert.ok(jsIdx >= 0);
  assert.equal(authArgs[jsIdx + 1], 'node:D:/Program Files/nodejs/node.exe');
  const chunkIdx = authArgs.indexOf('--http-chunk-size');
  assert.ok(chunkIdx >= 0);
  assert.equal(authArgs[chunkIdx + 1], '10M');
  const cbIdx = authArgs.indexOf('--cookies-from-browser');
  assert.ok(cbIdx >= 0);
  assert.equal(authArgs[cbIdx + 1], 'firefox');
  assert.equal(
    authArgs[authArgs.length - 1],
    'https://www.bilibili.com/video/BV1Jwhy6BEMJ/'
  );
});

test('video_quality maps to the matching yt-dlp format selector and persists in .visualbrew/config.json', () => {
  const base = {
    url: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ',
    outputTemplate: 'C:/tmp/original.tmp.%(ext)s',
    videoMode: 'full' as const,
    clipRange: null,
    ffmpegDir: null,
  };
  const formatOf = (quality: 'best' | '1080p' | '720p'): string => {
    const args = buildYtDlpArgs({ ...base, quality });
    const idx = args.indexOf('-f');
    assert.ok(idx >= 0);
    return args[idx + 1];
  };

  assert.equal(formatOf('best'), 'bv*+ba/b');
  assert.equal(formatOf('1080p'), 'bv*[height<=1080]+ba/b[height<=1080]/b');
  assert.equal(formatOf('720p'), 'bv*[height<=720]+ba/b[height<=720]/b');

  const lib = makeTempDir();
  const core = createVisualBrewCore({ libraryPath: lib });
  try {
    assert.equal(core.getConfig().video_quality, '1080p');

    core.updateConfig({ video_quality: '720p', shortcut: 'CommandOrControl+Alt+V' });

    const persisted = JSON.parse(
      fs.readFileSync(path.join(lib, '.visualbrew', 'config.json'), 'utf8')
    );
    assert.equal(persisted.video_quality, '720p');
    assert.equal(persisted.shortcut, 'CommandOrControl+Alt+V');

    // 下载时实时读取配置：新清晰度立即对后续下载生效
    assert.equal(core.getConfig().video_quality, '720p');
  } finally {
    core.close();
    fs.rmSync(lib, { recursive: true, force: true });
  }
});

test('partial failure in media pipeline resumes only failed steps without re-running completed steps', async () => {
  const lib = makeTempDir();
  let originalRuns = 0;
  let storyboardRuns = 0;
  let shouldFailStoryboard = true;

  const core = createVisualBrewCore({
    libraryPath: lib,
    mediaHandlers: {
      async original(ctx) {
        originalRuns++;
        const dest = path.join(ctx.mediaDir, 'original.mp4');
        fs.writeFileSync(dest, Buffer.from('fake-mp4-content'));
        return { outputRelativePath: 'media/original.mp4', status: 'done' };
      },
      async cover(ctx) {
        const dest = path.join(ctx.derivedDir, 'cover.webp');
        fs.writeFileSync(dest, Buffer.from('fake-cover'));
        return { outputRelativePath: 'derived/cover.webp', status: 'done' };
      },
      async preview(ctx) {
        const dest = path.join(ctx.mediaDir, 'preview.webm');
        fs.writeFileSync(dest, Buffer.from('fake-preview'));
        return { outputRelativePath: 'media/preview.webm', status: 'done' };
      },
      async storyboard(ctx) {
        storyboardRuns++;
        if (shouldFailStoryboard) {
          throw new Error('simulated transient ffmpeg crash');
        }
        const dest = path.join(ctx.derivedDir, 'storyboard.jpg');
        fs.writeFileSync(dest, Buffer.from('fake-storyboard'));
        return { outputRelativePath: 'derived/storyboard.jpg', status: 'done' };
      },
    },
  });

  try {
    const rec = await core.add({
      input: 'https://www.bilibili.com/video/BV1resumetest',
      clip_range: '00:05-00:15',
    });
    const id = rec.card.frontmatter.id;

    // Attempt 1: original/cover/preview succeed, storyboard fails
    const run1 = await core.processMedia({ cardId: id });
    assert.deepEqual(run1.processed[0].executed_steps, [
      'original',
      'cover',
      'preview',
    ]);
    assert.equal(run1.processed[0].failed_steps.length, 1);
    assert.equal(run1.processed[0].failed_steps[0].step, 'storyboard');
    assert.equal(originalRuns, 1);
    assert.equal(storyboardRuns, 1);

    // 每个步骤都单独记录最近一次耗时（失败的尝试也记录）
    const jobAfterRun1 = run1.processed[0].media_job;
    assert.equal(typeof jobAfterRun1.steps.original.duration_ms, 'number');
    assert.ok((jobAfterRun1.steps.original.duration_ms ?? -1) >= 0);
    assert.equal(typeof jobAfterRun1.steps.storyboard.duration_ms, 'number');

    // Attempt 2: storyboard recovers; original MUST NOT re-run!
    shouldFailStoryboard = false;
    const run2 = await core.processMedia({ cardId: id });
    assert.deepEqual(run2.processed[0].executed_steps, ['storyboard']);
    assert.equal(run2.processed[0].failed_steps.length, 0);
    assert.equal(originalRuns, 1);
    assert.equal(storyboardRuns, 2);

    const finalRec = core.get(id);
    assert.equal(finalRec.media_job.steps.storyboard.status, 'done');
    assert.equal(typeof finalRec.media_job.steps.storyboard.duration_ms, 'number');
    assert.equal(finalRec.media_job.clip_range, '00:05-00:15');
  } finally {
    core.close();
    fs.rmSync(lib, { recursive: true, force: true });
  }
});

test('doctor reports library stats and external tool availability cleanly', async () => {
  const lib = makeTempDir();
  const core = createVisualBrewCore({ libraryPath: lib });
  try {
    await core.add({ input: 'https://linear.app' });
    const report = await core.doctor();
    assert.equal(report.library_path, lib);
    assert.equal(report.library_exists, true);
    assert.equal(report.disk_card_count, 1);
    assert.equal(report.sqlite_card_count, 1);
    assert.equal(report.pending_desktop_cards, 1);
    assert.equal(typeof report.tools.ffmpeg.available, 'boolean');
    assert.equal(typeof report.tools.ytDlp.available, 'boolean');
  } finally {
    core.close();
    fs.rmSync(lib, { recursive: true, force: true });
  }
});
