import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createVisualBrewCore, resolveToolBinary } from '@visualbrew/core';

const cli = fileURLToPath(new URL('../../dist/index.js', import.meta.url));

test('video CLI uses the local original, exports sound and recovers a two-frame flash', async (t) => {
  const ffmpeg = (await resolveToolBinary('ffmpeg')).path;
  const ffprobe = (await resolveToolBinary('ffprobe')).path;
  if (!ffmpeg || !ffprobe) return t.skip('requires FFmpeg and FFprobe');

  const lib = fs.mkdtempSync(path.join(os.tmpdir(), 'vbrew-video-'));
  t.after(() => fs.rmSync(lib, { recursive: true, force: true }));
  function run(args: string[], error?: string) {
    const result = spawnSync(process.execPath, [cli, ...args, '--library', lib, '--json'], {
      encoding: 'utf8',
    });
    assert.equal(result.status, error ? 1 : 0, result.stderr + result.stdout);
    const json = JSON.parse(result.stdout);
    assert.equal(json.code, error);
    return json;
  }
  function add(file: string, ...flags: string[]) {
    const { id } = run(['add', file, ...flags]);
    const job = run(['process', id, '--step', 'original']);
    assert.deepEqual(job.processed[0].failed_steps, []);
    return run(['get', id]);
  }
  function probe(file: string) {
    return JSON.parse(execFileSync(ffprobe!, [
      '-v', 'error', '-show_entries', 'stream=codec_type,width,height,duration,nb_frames',
      '-of', 'json', file,
    ], { encoding: 'utf8' })).streams;
  }
  function isRed(file: string, time = '0') {
    const [red, , blue] = execFileSync(ffmpeg!, [
      '-v', 'error', '-ss', time, '-i', file, '-frames:v', '1',
      '-vf', 'scale=1:1', '-pix_fmt', 'rgb24', '-f', 'rawvideo', '-',
    ]);
    assert.ok(red > 200 || blue > 200);
    return red > blue;
  }

  const source = path.join(lib, 'source.mp4');
  execFileSync(ffmpeg, [
    '-v', 'error', '-f', 'lavfi', '-i', 'color=blue:s=160x90:r=10:d=126',
    '-f', 'lavfi', '-i', 'sine=frequency=440:duration=126',
    '-vf', "drawbox=color=red:t=fill:enable='between(n,632,633)'",
    '-c:v', 'libx264', '-preset', 'ultrafast', '-c:a', 'aac', source,
  ]);
  const full = add(source);
  const part = add(source, '--clip-range', '01:00-01:20');
  const id = part.card.frontmatter.id;
  const original = part.paths.original;
  const before = fs.readFileSync(original);
  const fullId = full.card.frontmatter.id;
  const frame = run(['frames', id, '--at', '00:03.299']);
  assert.equal(frame.timestampSec, 3.2);
  assert.equal(frame.sourceTimestampSec, 63.2);
  assert.equal(frame.width, 160);
  assert.equal(frame.height, 90);
  assert.equal(probe(frame.outputPath)[0].width, 160);
  assert.ok(isRed(frame.outputPath));
  assert.ok(!isRed(run(['frames', fullId, '--at', '63.199']).outputPath));
  assert.equal(run(['frames', id, '--at', '19.999']).timestampSec, 19.9);
  const strip = run(['frames', id, '--range', '3.1-3.6', '--fps', '4']);
  assert.equal(strip.frameCount, 3);
  assert.equal(strip.range, '00:03.1-00:03.6');

  const clip = run(['clip', id, '--range', '00:03-00:06']);
  assert.equal(clip.range, '00:03-00:06');
  assert.equal(clip.sourceStartSec, 63);
  assert.equal(clip.sourceEndSec, 66);
  assert.equal(clip.hasAudio, true);
  const [video, audio] = probe(clip.outputPath);
  assert.equal(video.width, 160);
  assert.equal(video.height, 90);
  assert.equal(video.nb_frames, '30');
  assert.equal(audio.codec_type, 'audio');
  assert.ok(isRed(clip.outputPath, '0.2'));
  assert.ok(!isRed(clip.outputPath, '0.4'));

  const core = createVisualBrewCore({ libraryPath: lib });
  try {
    const mark = (await core.changeSegment(id, { action: 'add', draft: {
      start_ms: 3000, end_ms: 6000, note: '红色闪帧', borrow: '短促节奏', avoid: '频闪', tags: [],
    } })).card.segments[0];
    run(['reindex']);
    const [hit] = run(['search', '--q', '短促节奏']).items;
    assert.equal(hit.id, id);
    assert.equal(hit.segment_matches[0].id, mark.id);
    assert.equal(hit.segment_matches[0].range, '00:03-00:06');
    const ref = ['--segment', mark.id];
    const task = run(['breakdown', id, '--start', ...ref]).latest;
    assert.equal(task.has_audio, true);
    assert.equal(task.range, '00:03-00:06');
    const file = path.join(lib, 'lessons.json');
    fs.writeFileSync(file, '\uFEFF' + JSON.stringify([{
      start_ms: 3200, end_ms: 3400, observation: '蓝色画面短暂变红', term_id: null,
      evidence: '原片 3.2 秒和 3.3 秒帧，未听音轨', basis: '画面颜色突变',
      uncertainty: '无法确认实现手法', effect: '吸引注意', suitable: '节奏强调', unsuitable: '长时间阅读',
      description: '在状态切换时短暂改变底色。',
    }]));
    const done = run(['breakdown', id, '--run', task.id, '--file', file]);
    assert.equal(done.latest.status, 'ready');
    assert.equal(done.entries[0].source_range, '01:03.2-01:03.4');
    assert.deepEqual(run(['breakdown', id]), done);
    assert.equal(run(['get', id, ...ref]).segment.source_range, '01:03-01:06');
    assert.equal(run(['clip', id, ...ref]).sourceStartSec, 63);
    assert.equal(run(['frames', id, ...ref]).range, '00:03-00:06');
    run(['clip', id, ...ref, '--range', '1-2'], 'INVALID_ARGUMENT');
    await core.changeSegment(id, { action: 'delete', expected: mark });
    run(['get', id, ...ref], 'SEGMENT_NOT_FOUND');
    run(['clip', id, ...ref], 'SEGMENT_NOT_FOUND');
    assert.deepEqual(fs.readFileSync(original), before);
  } finally {
    core.close();
  }

  const silent = path.join(lib, 'silent.mp4');
  execFileSync(ffmpeg, ['-v', 'error', '-i', source, '-t', '2', '-an', '-c:v', 'copy', silent]);
  const silentId = add(silent).card.frontmatter.id;
  const whole = run(['breakdown', silentId, '--start']).latest;
  assert.equal(whole.has_audio, false);
  assert.equal(whole.end_ms, 2000);
  assert.equal(run(['breakdown', silentId, '--run', whole.id, '--error', '未能查看']).latest.status, 'failed');
  run(['breakdown', silentId, '--range', '0-1'], 'INVALID_ARGUMENT');
  const out = path.join(lib, 'silent export.mp4');
  const result = run(['clip', silentId, '--range', '0-2', '--out', out]);
  assert.equal(result.hasAudio, false);
  assert.equal(result.outputPath, out);
  assert.equal(probe(out).length, 1);

  run(['frames', id, '--at', '20'], 'TIME_OUT_OF_RANGE');
  run(['frames', id, '--at', '-1'], 'INVALID_ARGUMENT');
  run(['frames', id, '--at', '2', '--range', '1-3'], 'INVALID_ARGUMENT');
  run(['frames', id, '--range', '19-21'], 'TIME_OUT_OF_RANGE');
  run(['clip', id, '--range', '2-1'], 'INVALID_CLIP_RANGE');
  run(['clip', id, '--range', '19-20.001'], 'TIME_OUT_OF_RANGE');
  for (const dest of [source, original]) {
    run(['clip', id, '--range', '1-2', '--out', dest], 'INVALID_ARGUMENT');
  }
  assert.deepEqual(fs.readFileSync(original), before);
  fs.renameSync(original, path.join(part.paths.mediaDir, 'preview.webm'));
  run(['frames', id, '--at', '1'], 'MEDIA_MISSING');
  run(['clip', id, '--range', '1-2'], 'MEDIA_MISSING');
});
