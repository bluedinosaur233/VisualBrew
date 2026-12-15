import { execFile } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import sharp from 'sharp';
import {
  formatMediaTime,
  formatSecondsAsTimestamp,
  parseClipRange,
  parseTimeToSeconds,
} from '../url-classifier.js';
import { VisualBrewError } from '../types.js';
import {
  atomicWriteFileSync,
  fileExistsNonEmpty,
  makeTempSiblingPath,
  renameWithRetrySync,
} from '../fs-utils.js';

sharp.cache(false);
import { resolveToolBinary } from './tools.js';

const execFileAsync = promisify(execFile);

export function assertDistinctVideoOutput(source: string, output: string): void {
  if (!fs.existsSync(output) || !fs.existsSync(source)) return;
  // Catch hard links, symlinks and case-insensitive aliases as well as equal paths.
  const src = fs.statSync(source, { bigint: true });
  const dest = fs.statSync(output, { bigint: true });
  if (dest.dev === src.dev && dest.ino === src.ino) {
    throw new VisualBrewError('INVALID_ARGUMENT', 'Cannot overwrite the original video.');
  }
}

export async function requireFfmpeg(): Promise<string> {
  const status = await resolveToolBinary('ffmpeg');
  if (!status.available || !status.path) {
    throw new Error(
      'ffmpeg is not installed. Run `vbrew doctor --install` or install ffmpeg to process video.'
    );
  }
  return status.path;
}

export async function requireFfprobe(): Promise<string> {
  const status = await resolveToolBinary('ffprobe');
  if (!status.available || !status.path) {
    throw new Error(
      'ffprobe is not installed. Run `vbrew doctor --install` or install ffmpeg to probe video.'
    );
  }
  return status.path;
}

export async function probeVideo(videoPath: string) {
  const ffprobe = await requireFfprobe();
  const { stdout } = await execFileAsync(ffprobe, [
    '-v', 'error', '-show_entries',
    'stream=codec_type,width,height,start_time,duration:stream_disposition=attached_pic:format=duration',
    '-of', 'json', videoPath,
  ], { timeout: 15_000 });
  const { streams, format } = JSON.parse(stdout) as {
    streams: Array<{
      codec_type: string;
      width: number;
      height: number;
      duration?: string;
      start_time?: string;
      disposition?: { attached_pic?: number };
    }>;
    format: { duration?: string };
  };
  const video = streams.find((s) => s.codec_type === 'video' && !s.disposition?.attached_pic);
  // The audio track can run longer than the video. Never round up for bounds checks.
  const durationSec = Number(video?.duration) || Number(format.duration);
  if (!video || !Number.isFinite(durationSec) || durationSec <= 0) {
    throw new VisualBrewError('INVALID_VIDEO', 'No video stream with a known duration.');
  }
  return {
    durationSec,
    startSec: Number(video.start_time) || 0,
    width: video.width,
    height: video.height,
    hasAudio: streams.some((s) => s.codec_type === 'audio'),
  };
}

export async function probeVideoDuration(videoPath: string): Promise<number | null> {
  try {
    return (await probeVideo(videoPath)).durationSec;
  } catch {
    return null;
  }
}

async function checkedRange(videoPath: string, range: string) {
  const parsed = parseClipRange(range);
  const { durationSec } = await probeVideo(videoPath);
  if (parsed.endSec > durationSec) {
    throw new VisualBrewError('TIME_OUT_OF_RANGE',
      `Range must be within 00:00-${formatMediaTime(durationSec)} on this card.`, { durationSec });
  }
  return parsed;
}

export async function generateVideoPreview(params: {
  videoPath: string;
  outputPreviewPath: string;
  durationSec?: number | null;
}): Promise<string> {
  const ffmpeg = await requireFfmpeg();
  const tmpPath = makeTempSiblingPath(params.outputPreviewPath);

  // Keep hover preview lightweight: <= 12s, 480px wide, muted VP9 (with VP8 fallback)
  const previewLimitSec =
    params.durationSec && params.durationSec > 12 ? '12' : null;

  const baseArgs = [
    '-y',
    '-hide_banner',
    '-loglevel',
    'error',
    '-i',
    params.videoPath,
    ...(previewLimitSec ? ['-t', previewLimitSec] : []),
    '-an',
    '-vf',
    'scale=w=480:h=-2:force_original_aspect_ratio=decrease,fps=24',
  ];

  try {
    try {
      await execFileAsync(
        ffmpeg,
        [
          ...baseArgs,
          '-c:v',
          'libvpx-vp9',
          '-b:v',
          '420k',
          '-crf',
          '35',
          '-deadline',
          'realtime',
          '-cpu-used',
          '6',
          '-row-mt',
          '1',
          tmpPath,
        ],
        { timeout: 180_000 }
      );
    } catch {
      // Fallback to libvpx (VP8) if VP9 encoder is unavailable
      await execFileAsync(
        ffmpeg,
        [
          ...baseArgs,
          '-c:v',
          'libvpx',
          '-b:v',
          '480k',
          '-crf',
          '32',
          '-deadline',
          'realtime',
          '-cpu-used',
          '5',
          tmpPath,
        ],
        { timeout: 180_000 }
      );
    }

    if (!fileExistsNonEmpty(tmpPath)) {
      throw new Error('ffmpeg completed but preview.webm was not created');
    }
    renameWithRetrySync(tmpPath, params.outputPreviewPath);
    return params.outputPreviewPath;
  } catch (err) {
    try {
      if (fs.existsSync(tmpPath)) fs.unlinkSync(tmpPath);
    } catch {
      // Ignore cleanup
    }
    throw err;
  }
}

interface FrameOptions {
  videoPath: string;
  timestampSec: number;
  outputImagePath: string;
  width?: number;
}

export async function extractSingleFrame(params: FrameOptions): Promise<string> {
  assertDistinctVideoOutput(params.videoPath, params.outputImagePath);
  await writeFrame(await requireFfmpeg(), params);
  return params.outputImagePath;
}

async function writeFrame(ffmpeg: string, params: FrameOptions) {
  const scaleFilter = params.width
    ? `,scale=w=${params.width}:h=-2:force_original_aspect_ratio=decrease`
    : '';

  const { stderr } = await execFileAsync(
    ffmpeg,
    [
      '-y',
      '-hide_banner',
      '-nostats',
      '-ss',
      Math.max(0, params.timestampSec).toFixed(6),
      '-i',
      params.videoPath,
      '-map',
      '0:V:0',
      '-frames:v',
      '1',
      '-vf',
      'settb=AVTB,showinfo=checksum=0' + scaleFilter,
      '-fps_mode', 'passthrough',
      params.outputImagePath,
    ],
    { timeout: 30_000 }
  );

  const pts = /\bpts:\s*(-?\d+)/.exec(stderr);
  if (!pts || !fileExistsNonEmpty(params.outputImagePath)) return null;
  // Accurate seeks can advance to the next frame. Label the image we actually wrote.
  return (Math.round(Math.max(0, params.timestampSec) * 1e6) + Number(pts[1])) / 1e6;
}

const sampleWidth = 128;
const sampleHeight = 72;

interface StoryboardSample {
  time: number;
  black: boolean;
  sharpness: number;
  cut: boolean;
}

// Analyze small luma planes. A cut is a large change from the previous sample.
// Laplacian energy favors crisp edges over smeared transition frames.
function analyzeSample(time: number, pixels: Buffer, previous?: Buffer): StoryboardSample {
  let lit = 0;
  let diff = 0;
  let energy = 0;
  const w = sampleWidth;
  for (let i = w; i < pixels.length - w; i++) {
    if (i % w === 0 || i % w === w - 1) continue;
    if (pixels[i] > 24) lit++;
    if (previous) diff += Math.abs(pixels[i] - previous[i]);
    const lap = 4 * pixels[i] - pixels[i - 1] - pixels[i + 1] - pixels[i - w] - pixels[i + w];
    energy += lap * lap;
  }
  return {
    time,
    black: lit < pixels.length * 0.01,
    sharpness: Math.log1p(energy / pixels.length),
    cut: diff > pixels.length * 30,
  };
}

async function sampleStoryboard(ffmpeg: string, videoPath: string, duration: number) {
  // Bound the raw buffer to ~1800 samples. For longer sources avoid decoding
  // every interframe. Sparse keyframes are supplemented by the bin midpoints.
  const interval = Math.max(Math.min(0.16, duration / 48), duration / 1800);
  const { stdout, stderr } = await execFileAsync(ffmpeg, [
    '-hide_banner', '-nostats',
    ...(duration > 300 ? ['-skip_frame', 'nokey'] : []),
    '-i', videoPath, '-map', '0:V:0',
    '-vf', `select='isnan(prev_selected_t)+gte(t-prev_selected_t,${interval})',` +
      `scale=${sampleWidth}:${sampleHeight}:flags=fast_bilinear,format=gray,settb=AVTB,showinfo`,
    '-fps_mode', 'passthrough', '-f', 'rawvideo', 'pipe:1',
  ], { encoding: 'buffer', timeout: 90_000, maxBuffer: 20 * 1024 * 1024 });

  // Read integer microseconds. showinfo's pts_time rounds on longer videos.
  const times = [...stderr.toString().matchAll(/\bpts:\s*(-?\d+)/g)];
  const size = sampleWidth * sampleHeight;
  if (times.length * size !== stdout.length) return [];
  let previous: Buffer | undefined;
  return times.map((match, i) => {
    const pixels = stdout.subarray(i * size, (i + 1) * size);
    const sample = analyzeSample(Number(match[1]) / 1e6, pixels, previous);
    previous = pixels;
    return sample;
  });
}

export function selectStoryboardTimestamps(
  duration: number,
  samples: StoryboardSample[],
  targetCount: number
): number[] {
  const count = Math.min(targetCount, Math.max(1, Math.ceil(duration * 2)));
  const span = duration / count;
  return Array.from({ length: count }, (_, i) => {
    const start = span * i;
    const center = start + span / 2;
    let best = center;
    let bestScore = -Infinity;
    for (const [j, sample] of samples.entries()) {
      if (sample.time < start || sample.time >= start + span) continue;
      // Prefer the settled frame following a cut, never let early cuts
      // consume another time bin's slot. Keep blank frames as a last resort.
      const distance = Math.abs(sample.time - center) / span;
      const score = sample.sharpness - 6 * distance - (sample.black ? 40 : 0)
        - (sample.cut ? 12 : 0) + (samples[j - 1]?.cut ? 1 : 0);
      if (score > bestScore) {
        bestScore = score;
        best = sample.time;
      }
    }
    return best;
  });
}

function makeTimestampBadgeSvg(label: string): Buffer {
  const width = Math.max(66, label.length * 10 + 18);
  const svg = `<svg width="${width}" height="26" xmlns="http://www.w3.org/2000/svg">
    <rect x="0" y="0" width="${width}" height="26" rx="5" fill="#09090B" fill-opacity="0.82" stroke="#FFFFFF" stroke-opacity="0.18" stroke-width="1"/>
    <text x="${width / 2}" y="17" text-anchor="middle" font-family="Consolas, Monaco, monospace" font-size="13" font-weight="600" fill="#F8FAFC">${label}</text>
  </svg>`;
  return Buffer.from(svg);
}

function makeHeaderSvg(width: number, text: string): Buffer {
  const escaped = text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
  const svg = `<svg width="${width}" height="38" xmlns="http://www.w3.org/2000/svg">
    <rect x="0" y="0" width="${width}" height="38" fill="#0B0B10"/>
    <text x="16" y="24" font-family="Segoe UI, Arial, sans-serif" font-size="14" font-weight="600" fill="#E2E8F0">${escaped}</text>
  </svg>`;
  return Buffer.from(svg);
}

export async function generateVideoStoryboard(params: {
  videoPath: string;
  outputStoryboardPath: string;
  durationSec?: number | null;
}): Promise<string> {
  assertDistinctVideoOutput(params.videoPath, params.outputStoryboardPath);
  const ffmpeg = await requireFfmpeg();
  const duration =
    params.durationSec ?? (await probeVideoDuration(params.videoPath)) ?? 10;

  const targetFrames = duration < 4 ? 4 : duration < 10 ? 6 : duration < 30 ? 9 : 12;
  const cols = targetFrames <= 4 ? 2 : 3;

  const samples = await sampleStoryboard(ffmpeg, params.videoPath, duration).catch(() => []);
  const timestamps = selectStoryboardTimestamps(duration, samples, targetFrames);

  const tmpFramesDir = fs.mkdtempSync(path.join(os.tmpdir(), 'vbrew-sb-'));

  const tileW = 420;
  const tileH = 236;
  const gap = 8;
  const headerH = 38;

  try {
    const tileBuffers: Array<{ buf: Buffer; label: string }> = [];

    for (let i = 0; i < timestamps.length; i++) {
      const ts = timestamps[i];
      const framePath = path.join(tmpFramesDir, `frame_${i}.jpg`);
      const actual = await writeFrame(ffmpeg, {
        videoPath: params.videoPath,
        timestampSec: ts,
        outputImagePath: framePath,
        width: tileW,
      });

      if (actual === null) continue;

      const label = formatMediaTime(Math.ceil(actual * 1000) / 1000);
      const badge = makeTimestampBadgeSvg(label);

      const frameBuf = fs.readFileSync(framePath);
      const tileBuf = await sharp(frameBuf)
        .resize(tileW, tileH, {
          fit: 'contain',
          background: { r: 10, g: 10, b: 15, alpha: 1 },
        })
        .composite([{ input: badge, top: 8, left: 8 }])
        .png()
        .toBuffer();

      tileBuffers.push({ buf: tileBuf, label });
    }

    if (tileBuffers.length === 0) {
      throw new Error('Failed to extract any storyboard frames from video');
    }

    const rows = Math.ceil(tileBuffers.length / cols);
    const canvasW = cols * tileW + (cols + 1) * gap;
    const canvasH = headerH + rows * tileH + (rows + 1) * gap;

    const composites: sharp.OverlayOptions[] = [
      {
        input: makeHeaderSvg(
          canvasW,
          `VisualBrew Storyboard · Duration ${formatSecondsAsTimestamp(duration)} · ${tileBuffers.length} Key Frames${samples.some((s) => s.cut) ? ' (Scene-Aware)' : ''}`
        ),
        top: 0,
        left: 0,
      },
    ];

    for (let i = 0; i < tileBuffers.length; i++) {
      const col = i % cols;
      const row = Math.floor(i / cols);
      composites.push({
        input: tileBuffers[i].buf,
        left: gap + col * (tileW + gap),
        top: headerH + gap + row * (tileH + gap),
      });
    }

    const jpegBuf = await sharp({
      create: {
        width: canvasW,
        height: canvasH,
        channels: 3,
        background: { r: 12, g: 12, b: 18 },
      },
    })
      .composite(composites)
      .jpeg({ quality: 86, mozjpeg: true })
      .toBuffer();

    atomicWriteFileSync(params.outputStoryboardPath, jpegBuf);
    return params.outputStoryboardPath;
  } finally {
    fs.rmSync(tmpFramesDir, { recursive: true, force: true });
  }
}

// A normal input seek returns the next frame, which can be missing near EOF.
// Decode from the preceding keyframe to find the frame displayed at the request,
// including on variable-frame-rate sources. PTS here is relative to -ss.
async function displayedFrameTime(ffmpeg: string, videoPath: string, at: number) {
  const { stderr } = await execFileAsync(ffmpeg, [
    '-hide_banner', '-nostats', '-ss', at.toFixed(6), '-noaccurate_seek',
    '-i', videoPath, '-map', '0:V:0', '-vf', 'trim=end_pts=1,settb=AVTB,showinfo=checksum=0',
    '-fps_mode', 'passthrough', '-f', 'null', '-',
  ], { timeout: 30_000, maxBuffer: 8 * 1024 * 1024 });
  const last = [...stderr.matchAll(/\bpts:\s*(-?\d+)/g)].at(-1);
  if (!last) throw new VisualBrewError('FRAME_MISSING', 'No frame available at this time.');
  return Math.max(0, Math.round(at * 1e6) + Number(last[1])) / 1e6;
}

export async function exportVideoFrame(params: {
  videoPath: string;
  outputPath: string;
  at: string;
}) {
  const { videoPath, outputPath } = params;
  assertDistinctVideoOutput(videoPath, outputPath);
  const requestedSec = parseTimeToSeconds(params.at);
  if (requestedSec === null) {
    throw new VisualBrewError('INVALID_ARGUMENT', 'Expected --at in seconds or [HH:]MM:SS.sss.');
  }
  const { durationSec } = await probeVideo(videoPath);
  if (requestedSec >= durationSec) {
    throw new VisualBrewError('TIME_OUT_OF_RANGE',
      `Frame time must be before ${formatMediaTime(durationSec)} on this card.`, { durationSec });
  }
  const ffmpeg = await requireFfmpeg();
  const timestampSec = await displayedFrameTime(ffmpeg, videoPath, requestedSec);
  const tmp = makeTempSiblingPath(outputPath);
  try {
    const actual = await writeFrame(ffmpeg, { videoPath, timestampSec, outputImagePath: tmp });
    if (actual === null) throw new VisualBrewError('FRAME_MISSING', 'Cannot extract frame.');
    const { width, height } = await sharp(tmp).metadata();
    renameWithRetrySync(tmp, outputPath);
    return { outputPath, requestedSec, timestampSec: actual, width, height };
  } finally {
    fs.rmSync(tmp, { force: true });
  }
}

export interface MotionStripResult {
  outputPath: string;
  range: string;
  fps: number;
  frameCount: number;
  timestamps: string[];
}

export async function generateMotionStrip(params: {
  videoPath: string;
  outputPath: string;
  range: string;
  fps?: number;
  maxFrames?: number;
}): Promise<MotionStripResult> {
  assertDistinctVideoOutput(params.videoPath, params.outputPath);
  const parsed = await checkedRange(params.videoPath, params.range);
  const ffmpeg = await requireFfmpeg();
  const { startSec, endSec } = parsed;

  const fps = Math.max(1, Math.min(8, params.fps ?? 4));
  const maxFrames = Math.max(2, Math.min(24, params.maxFrames ?? 16));
  const span = endSec - startSec;
  const rawCount = Math.max(2, Math.round(span * fps) + 1);
  const frameCount = Math.min(maxFrames, rawCount);

  const sampleTimes: number[] = [];
  for (let i = 0; i < frameCount; i++) {
    const t =
      frameCount === 1
        ? startSec
        : startSec + (span * i) / (frameCount - 1);
    sampleTimes.push(t);
  }

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'vbrew-motion-'));
  const tileW = 360;
  const tileH = 202;
  const gap = 8;
  const headerH = 38;
  const cols = frameCount <= 4 ? frameCount : 4;

  try {
    const tiles: Array<{ buf: Buffer; label: string }> = [];
    for (let i = 0; i < sampleTimes.length; i++) {
      const ts = sampleTimes[i];
      const framePath = path.join(tmpDir, `m_${i}.jpg`);
      const options = { videoPath: params.videoPath, outputImagePath: framePath, width: tileW };
      let actual = await writeFrame(ffmpeg, { ...options, timestampSec: ts });
      if (actual === null) {
        const last = await displayedFrameTime(ffmpeg, params.videoPath, ts);
        actual = await writeFrame(ffmpeg, { ...options, timestampSec: last });
      }
      if (actual === null) continue;

      const label = formatMediaTime(actual);
      const badge = makeTimestampBadgeSvg(label);
      const frameBuf = fs.readFileSync(framePath);
      const tileBuf = await sharp(frameBuf)
        .resize(tileW, tileH, {
          fit: 'contain',
          background: { r: 10, g: 10, b: 15, alpha: 1 },
        })
        .composite([{ input: badge, top: 8, left: 8 }])
        .png()
        .toBuffer();

      tiles.push({ buf: tileBuf, label });
    }

    if (tiles.length === 0) {
      throw new Error(`Failed to extract motion frames for range ${params.range}`);
    }

    const rows = Math.ceil(tiles.length / cols);
    const canvasW = cols * tileW + (cols + 1) * gap;
    const canvasH = headerH + rows * tileH + (rows + 1) * gap;

    const composites: sharp.OverlayOptions[] = [
      {
        input: makeHeaderSvg(
          canvasW,
          `VisualBrew Motion Strip · Range ${parsed.normalized} · ${tiles.length} Frames (~${fps} fps)`
        ),
        top: 0,
        left: 0,
      },
    ];

    for (let i = 0; i < tiles.length; i++) {
      const col = i % cols;
      const row = Math.floor(i / cols);
      composites.push({
        input: tiles[i].buf,
        left: gap + col * (tileW + gap),
        top: headerH + gap + row * (tileH + gap),
      });
    }

    const jpegBuf = await sharp({
      create: {
        width: canvasW,
        height: canvasH,
        channels: 3,
        background: { r: 12, g: 12, b: 18 },
      },
    })
      .composite(composites)
      .jpeg({ quality: 88, mozjpeg: true })
      .toBuffer();

    atomicWriteFileSync(params.outputPath, jpegBuf);
    return {
      outputPath: params.outputPath,
      range: parsed.normalized,
      fps,
      frameCount: tiles.length,
      timestamps: tiles.map((t) => t.label),
    };
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
}

export async function trimLocalVideoClip(params: {
  sourcePath: string;
  outputPath: string;
  startSec: number;
  endSec: number;
}): Promise<string> {
  assertDistinctVideoOutput(params.sourcePath, params.outputPath);
  await encodeClip(params);
  return params.outputPath;
}

export async function exportVideoClip(params: {
  videoPath: string;
  outputPath: string;
  range: string;
}) {
  assertDistinctVideoOutput(params.videoPath, params.outputPath);
  const { startSec, endSec, normalized } = await checkedRange(params.videoPath, params.range);
  const { outputPath } = params;
  const video = await encodeClip({ sourcePath: params.videoPath, outputPath, startSec, endSec });
  // First/last video samples may not land exactly on the requested boundaries.
  const actualStart = Number((startSec + video.startSec).toFixed(6));
  const actualEnd = Number((actualStart + video.durationSec).toFixed(6));
  return {
    ...video, outputPath, requestedRange: normalized,
    range: `${formatMediaTime(actualStart)}-${formatMediaTime(actualEnd)}`,
    startSec: actualStart, endSec: actualEnd,
  };
}

async function encodeClip(params: {
  sourcePath: string;
  outputPath: string;
  startSec: number;
  endSec: number;
}) {
  const ffmpeg = await requireFfmpeg();
  const tmpOut = makeTempSiblingPath(params.outputPath);

  try {
    await execFileAsync(
      ffmpeg,
      [
        '-y',
        '-hide_banner',
        '-loglevel',
        'error',
        '-ss',
        params.startSec.toFixed(6),
        '-i',
        params.sourcePath,
        '-t',
        (params.endSec - params.startSec).toFixed(6),
        '-map', '0:V:0',
        '-map', '0:a:0?',
        '-fps_mode', 'passthrough',
        '-enc_time_base:v', '1:90000',
        '-movie_timescale', '90000',
        '-c:v',
        'libx264',
        '-preset',
        'veryfast',
        '-crf',
        '16',
        '-c:a',
        'aac',
        '-b:a', '256k',
        '-movflags',
        '+faststart',
        tmpOut,
      ],
      { timeout: 180_000 }
    );
    const video = await probeVideo(tmpOut);
    renameWithRetrySync(tmpOut, params.outputPath);
    return video;
  } finally {
    fs.rmSync(tmpOut, { force: true });
  }
}
