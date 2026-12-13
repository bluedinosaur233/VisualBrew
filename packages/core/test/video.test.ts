import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import sharp from 'sharp';
import {
  exportVideoClip,
  exportVideoFrame,
  generateVideoStoryboard,
  parseClipRange,
  parseTimeToSeconds,
  resolveToolBinary,
  selectStoryboardTimestamps,
} from '../src/index.js';

test('subsecond ranges survive normalization, invalid clocks are rejected', () => {
  assert.deepEqual(parseClipRange('01:02.125-63.25'), {
    startSec: 62.125, endSec: 63.25, normalized: '01:02.125-01:03.25',
  });
  assert.equal(parseTimeToSeconds('01:02:03.004'), 3723.004);
  for (const time of ['00:61', '1:60:00', '-1', '0:2x', 'NaN', '1.2:3', '']) {
    assert.equal(parseTimeToSeconds(time), null);
  }
  for (const range of ['00:99-02:00', '2-1', '0-0', '0:0.5-0:0.5']) {
    assert.throws(() => parseClipRange(range), { code: 'INVALID_CLIP_RANGE' });
  }
});

test('one pick per time bin even on long, uncut and densely edited videos', () => {
  const clean = { black: false, sharpness: 6, cut: false };
  for (const duration of [12, 120, 300, 3600]) {
    const span = duration / 12;
    const cuts = Array.from({ length: 80 }, (_, i) => ({
      ...clean, time: i * span / 80, cut: true,
    }));
    const late = span * 11.4;
    const samples = [
      ...cuts,
      { ...clean, time: late - 0.1, cut: true },
      { ...clean, time: late },
      { ...clean, time: span * 11.5, black: true },
      { ...clean, time: span * 11.6, sharpness: 0 },
    ];
    for (const input of [[], samples]) {
      const times = selectStoryboardTimestamps(duration, input, 12);
      assert.equal(times.length, 12);
      times.forEach((time, i) => assert.equal(Math.floor(time / span), i));
      assert.equal(times[11], input.length ? late : 11.5 * span);
    }
  }
  assert.deepEqual(selectStoryboardTimestamps(0.2, [], 4), [0.1]);
});

test('rendered storyboard covers all 12 brightness steps, skipping black transitions', async (t) => {
  const ffmpeg = (await resolveToolBinary('ffmpeg')).path;
  if (!ffmpeg) return t.skip('requires FFmpeg');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'vbrew-bins-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const videoPath = path.join(dir, 'steps.mp4');
  const outputStoryboardPath = path.join(dir, 'storyboard.jpg');
  // A black interval around every midpoint makes a blind uniform fallback fail.
  execFileSync(ffmpeg, [
    '-v', 'error', '-f', 'lavfi', '-i', 'color=s=128x72:r=5:d=120',
    '-vf', "geq=lum='if(lt(abs(mod(T,10)-5),0.6),16,45+15*floor(T/10))':cb=128:cr=128",
    '-c:v', 'libx264', '-preset', 'ultrafast', videoPath,
  ]);
  await generateVideoStoryboard({ videoPath, outputStoryboardPath, durationSec: 120 });
  const { data, info } = await sharp(outputStoryboardPath).greyscale().raw()
    .toBuffer({ resolveWithObject: true });
  for (let i = 0; i < 12; i++) {
    const x = 8 + (i % 3) * 428 + 210;
    const y = 46 + Math.floor(i / 3) * 244 + 118;
    const actual = data[y * info.width + x];
    const expected = (45 + 15 * i - 16) * 255 / 219;
    assert.ok(Math.abs(actual - expected) < 6, `tile ${i}: ${actual} vs ${expected}`);
  }
});

test('core video exports refuse to overwrite the local input', async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'vbrew-original-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const videoPath = path.join(dir, 'source.mp4');
  fs.writeFileSync(videoPath, 'unchanged');
  const same = { videoPath, outputPath: videoPath };
  await assert.rejects(exportVideoFrame({ ...same, at: '1' }), { code: 'INVALID_ARGUMENT' });
  await assert.rejects(exportVideoClip({ ...same, range: '0-1' }), { code: 'INVALID_ARGUMENT' });
  assert.equal(fs.readFileSync(videoPath, 'utf8'), 'unchanged');
});
