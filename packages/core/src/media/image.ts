import fs from 'node:fs';
import sharp from 'sharp';
import type { ColorFamily } from '../types.js';
import {
  deriveColorFamilies,
  rgbToHex,
  rgbToHsl,
} from '../colors.js';
import { atomicWriteFileSync } from '../fs-utils.js';

// Disable libvips file handle caching on Windows so files can always be renamed/deleted cleanly
sharp.cache(false);

export interface CoverAndColorsResult {
  coverPath: string;
  dominant_colors: string[];
  color_families: ColorFamily[];
  width: number;
  height: number;
}

interface ColorBucket {
  rSum: number;
  gSum: number;
  bSum: number;
  count: number;
  avgR: number;
  avgG: number;
  avgB: number;
  saturation: number;
  lightness: number;
}

function rgbDistance(
  a: { r: number; g: number; b: number },
  b: { r: number; g: number; b: number }
): number {
  const dr = a.r - b.r;
  const dg = a.g - b.g;
  const db = a.b - b.b;
  return Math.sqrt(dr * dr + dg * dg + db * db);
}

export async function extractDominantColors(
  imagePath: string | Buffer,
  maxColors = 5
): Promise<{ dominant_colors: string[]; color_families: ColorFamily[] }> {
  const input = typeof imagePath === 'string' ? fs.readFileSync(imagePath) : imagePath;
  const { data, info } = await sharp(input)
    .resize(72, 72, { fit: 'inside', withoutEnlargement: true })
    .removeAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });

  const channels = info.channels;
  const buckets = new Map<number, ColorBucket>();

  // Quantize into 5-bit per channel bins (32x32x32)
  for (let i = 0; i < data.length; i += channels) {
    const r = data[i];
    const g = data[i + 1];
    const b = data[i + 2];
    const key = ((r >> 3) << 10) | ((g >> 3) << 5) | (b >> 3);
    const existing = buckets.get(key);
    if (existing) {
      existing.rSum += r;
      existing.gSum += g;
      existing.bSum += b;
      existing.count++;
    } else {
      buckets.set(key, {
        rSum: r,
        gSum: g,
        bSum: b,
        count: 1,
        avgR: r,
        avgG: g,
        avgB: b,
        saturation: 0,
        lightness: 0,
      });
    }
  }

  const totalPixels = Math.max(1, info.width * info.height);
  const allBuckets: ColorBucket[] = [];
  for (const b of buckets.values()) {
    b.avgR = Math.round(b.rSum / b.count);
    b.avgG = Math.round(b.gSum / b.count);
    b.avgB = Math.round(b.bSum / b.count);
    const hsl = rgbToHsl(b.avgR, b.avgG, b.avgB);
    b.saturation = hsl.s;
    b.lightness = hsl.l;
    allBuckets.push(b);
  }

  if (allBuckets.length === 0) {
    return { dominant_colors: [], color_families: [] };
  }

  // First slot: strictly the most dominant base color (e.g. dark canvas #0A0A0F)
  allBuckets.sort((a, b) => b.count - a.count);
  const chosen: Array<{ r: number; g: number; b: number }> = [];

  const first = allBuckets[0];
  chosen.push({ r: first.avgR, g: first.avgG, b: first.avgB });

  // Remaining slots: blend frequency with visual salience (saturation boost for accent colors)
  const scored = allBuckets
    .slice(1)
    .map((b) => {
      const freq = b.count / totalPixels;
      // Ignore tiny 1-pixel noise (< 0.4% of image)
      if (freq < 0.004) return { bucket: b, score: 0 };
      const accentBoost =
        b.saturation > 0.25 && b.lightness > 0.14 && b.lightness < 0.88
          ? 1 + b.saturation * 2.8
          : 1;
      return { bucket: b, score: freq * accentBoost };
    })
    .filter((x) => x.score > 0)
    .sort((a, b) => b.score - a.score);

  for (const candidate of scored) {
    if (chosen.length >= maxColors) break;
    const rgb = {
      r: candidate.bucket.avgR,
      g: candidate.bucket.avgG,
      b: candidate.bucket.avgB,
    };
    const isDistinct = chosen.every((c) => rgbDistance(c, rgb) >= 42);
    if (isDistinct) {
      chosen.push(rgb);
    }
  }

  const dominant_colors = chosen.map((c) => rgbToHex(c.r, c.g, c.b));
  const color_families = deriveColorFamilies(dominant_colors);
  return { dominant_colors, color_families };
}

export async function generateCoverAndColors(params: {
  sourceImagePath: string;
  outputCoverPath: string;
  cropTallWebpage?: boolean;
  maxWidth?: number;
}): Promise<CoverAndColorsResult> {
  const {
    sourceImagePath,
    outputCoverPath,
    cropTallWebpage = false,
    maxWidth = 800,
  } = params;

  const sourceBuf = fs.readFileSync(sourceImagePath);
  const meta = await sharp(sourceBuf).metadata();
  const srcWidth = meta.width ?? maxWidth;
  const srcHeight = meta.height ?? maxWidth;

  let pipeline = sharp(sourceBuf);

  // For tall full-page webpage captures, keep the crisp top above-the-fold hero for the cover thumbnail
  if (cropTallWebpage && srcWidth > 0 && srcHeight > srcWidth * 1.6) {
    const cropHeight = Math.min(srcHeight, Math.round(srcWidth * 1.25));
    pipeline = pipeline.extract({
      left: 0,
      top: 0,
      width: srcWidth,
      height: cropHeight,
    });
  }

  const { data: webpBuffer, info } = await pipeline
    .resize({ width: maxWidth, withoutEnlargement: true })
    .webp({ quality: 82 })
    .toBuffer({ resolveWithObject: true });

  atomicWriteFileSync(outputCoverPath, webpBuffer);

  const { dominant_colors, color_families } = await extractDominantColors(
    webpBuffer,
    5
  );

  return {
    coverPath: outputCoverPath,
    dominant_colors,
    color_families,
    width: info.width,
    height: info.height,
  };
}
