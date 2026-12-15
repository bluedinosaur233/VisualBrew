// Original, shareable silent fixtures. Same central animation in both takes.
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import sharp from 'sharp';
import { requireFfmpeg } from '@visualbrew/core';

const output = path.resolve(process.argv[2] || '.tmp/issue21');
fs.mkdirSync(output, { recursive: true });
const ffmpeg = await requireFfmpeg();

function panel(x, y, scale, color, index) {
  const bars = Array.from({ length: 9 }, (_, i) => {
    const h = 12 + (index * 73 + i * 31) % 85;
    return `<rect x="${i * 26 - 113}" y="${67 - h}" width="18" height="${h}" rx="5" fill="${color}"/>`;
  });
  return `<g transform="translate(${x} ${y}) scale(${scale})">
    <rect x="-144" y="-90" width="288" height="180" rx="15" fill="#101a32" stroke="${color}" stroke-width="2"/>
    <circle cx="-112" cy="-58" r="9" fill="${color}"/>
    <rect x="-94" y="-63" width="80" height="10" rx="5" fill="#e7edff"/>
    <path d="M-115 0 H115 M-115 33 H115 M-115 67 H115" stroke="#43506c"/>
    ${bars.join('')}</g>`;
}

for (const take of ['A', 'B']) {
  const frames = [];
  for (let n = 0; n < 96; n++) {
    const t = Math.min(1, Math.max(0, (n - 12) / 72));
    const travel = 2.4 * (1 - Math.cos(Math.PI * t)) / 2;
    const main = 2.65 / (1 + travel);
    // Fixed pinhole camera focal length. In A the second plane starts twice as far away.
    // In B the whole layout lies on a single plane and scales uniformly.
    const back = 1.325 / (1 + travel / (take === 'A' ? 2 : 1));
    const side = [-1, 1].map(sign => panel(480 + sign * 350 * back, 270, back,
      sign < 0 ? '#6adbc5' : '#f9ae66', sign + 2));
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="960" height="540">
      <rect width="960" height="540" fill="#080e20"/>
      ${side.join('')}${panel(480, 270, main, '#aa94ff', 0)}</svg>`;
    frames.push(await sharp(Buffer.from(svg)).png().toBuffer());
  }
  const file = path.join(output, take + '.mp4');
  execFileSync(ffmpeg, ['-v', 'error', '-y', '-f', 'image2pipe', '-framerate', '24', '-i', '-',
    '-an', '-pix_fmt', 'yuv420p', '-c:v', 'libx264', '-crf', '16', '-movflags', '+faststart', file],
  { input: Buffer.concat(frames) });
  console.log(file);
}
