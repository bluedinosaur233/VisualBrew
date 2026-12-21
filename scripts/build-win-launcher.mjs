import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const ASSETS_DIR = path.join(ROOT, 'apps', 'desktop', 'assets');
const ICO_PATH = path.join(ASSETS_DIR, 'icon.ico');
const PNG_PATH = path.join(ASSETS_DIR, 'icon.png');
const OUT_EXE = path.join(ROOT, 'VisualBrew.exe');
const portable = process.argv[2] === '--portable' ? process.argv[3] : undefined;

fs.mkdirSync(ASSETS_DIR, { recursive: true });

// 1. Render crisp VisualBrew app icon (PNG + multi-size Windows ICO)
const ICON_SVG = `<svg xmlns="http://www.w3.org/2000/svg" width="512" height="512" viewBox="0 0 512 512">
  <defs>
    <linearGradient id="bg" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0%" stop-color="#8B5CF6"/>
      <stop offset="100%" stop-color="#4F46E5"/>
    </linearGradient>
    <linearGradient id="shine" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0%" stop-color="#FFFFFF" stop-opacity="0.32"/>
      <stop offset="100%" stop-color="#FFFFFF" stop-opacity="0"/>
    </linearGradient>
  </defs>
  <rect x="24" y="24" width="464" height="464" rx="112" fill="url(#bg)"/>
  <rect x="24" y="24" width="464" height="232" rx="112" fill="url(#shine)"/>
  <!-- Minimalist Spark / Brew Star -->
  <path d="M256 106 C268 190 322 244 406 256 C322 268 268 322 256 406 C244 322 190 268 106 256 C190 244 244 190 256 106 Z" fill="#FFFFFF"/>
  <circle cx="358" cy="154" r="24" fill="#DDD6FE"/>
</svg>`;

function encodePngFramesToIco(pngBuffers) {
  const count = pngBuffers.length;
  const header = Buffer.alloc(6);
  header.writeUInt16LE(0, 0); // reserved
  header.writeUInt16LE(1, 2); // icon type
  header.writeUInt16LE(count, 4);

  const dirEntries = [];
  let offset = 6 + count * 16;

  for (const { size, buf } of pngBuffers) {
    const entry = Buffer.alloc(16);
    entry.writeUInt8(size >= 256 ? 0 : size, 0);
    entry.writeUInt8(size >= 256 ? 0 : size, 1);
    entry.writeUInt8(0, 2); // palette colors
    entry.writeUInt8(0, 3); // reserved
    entry.writeUInt16LE(1, 4); // planes
    entry.writeUInt16LE(32, 6); // bpp
    entry.writeUInt32LE(buf.length, 8);
    entry.writeUInt32LE(offset, 12);
    dirEntries.push(entry);
    offset += buf.length;
  }

  return Buffer.concat([header, ...dirEntries, ...pngBuffers.map((p) => p.buf)]);
}

if (!portable) {
  const sizes = [256, 64, 48, 32, 16];
  const pngFrames = [];
  for (const size of sizes) {
    const buf = await sharp(Buffer.from(ICON_SVG))
      .resize(size, size)
      .png()
      .toBuffer();
    pngFrames.push({ size, buf });
    if (size === 256) {
      fs.writeFileSync(PNG_PATH, buf);
    }
  }
  fs.writeFileSync(ICO_PATH, encodePngFramesToIco(pngFrames));
  console.log(`Generated icon: ${ICO_PATH}`);
}

// 2. Compile silent Windows GUI launcher (VisualBrew.exe)
if (process.platform !== 'win32') {
  console.log('Skipping Windows .exe compilation on non-Windows platform.');
  process.exit(0);
}

const cscCandidates = [
  'C:\\Windows\\Microsoft.NET\\Framework64\\v4.0.30319\\csc.exe',
  'C:\\Windows\\Microsoft.NET\\Framework\\v4.0.30319\\csc.exe',
];
const cscPath = cscCandidates.find((p) => fs.existsSync(p));
if (!cscPath) {
  throw new Error('Could not find .NET Framework csc.exe on this Windows machine.');
}

if (portable) {
  for (const cli of [false, true]) {
    const exe = path.join(portable, cli ? 'vbrew.exe' : 'VisualBrew.exe');
    execFileSync(cscPath, [
      '/nologo', '/optimize+', '/codepage:65001', `/win32icon:${ICO_PATH}`, `/out:${exe}`,
      ...(cli ? ['/target:exe', '/define:CLI'] : ['/target:winexe', '/reference:System.Windows.Forms.dll']),
      path.join(ROOT, 'scripts', 'portable.cs'),
    ], { stdio: 'inherit' });
  }
  process.exit(0);
}

const csSource = `
using System;
using System.Diagnostics;
using System.IO;
using System.Windows.Forms;

namespace VisualBrewLauncher {
  static class Program {
    [STAThread]
    static void Main(string[] args) {
      try {
        string rootDir = AppDomain.CurrentDomain.BaseDirectory.TrimEnd('\\\\', '/');
        string electronExe = Path.Combine(rootDir, "node_modules", "electron", "dist", "electron.exe");
        string desktopDir = Path.Combine(rootDir, "apps", "desktop");
        string mainEntry = Path.Combine(desktopDir, "dist-electron", "main.mjs");

        if (!File.Exists(electronExe)) {
          MessageBox.Show(
            "未找到 Electron 运行时：" + electronExe + "\\n\\n请先在 VisualBrew 目录执行一次 npm install。",
            "VisualBrew",
            MessageBoxButtons.OK,
            MessageBoxIcon.Error
          );
          return;
        }

        if (!File.Exists(mainEntry)) {
          MessageBox.Show(
            "未找到已构建的桌面端程序：" + mainEntry + "\\n\\n请先在 VisualBrew 目录执行一次 npm run build。",
            "VisualBrew",
            MessageBoxButtons.OK,
            MessageBoxIcon.Warning
          );
          return;
        }

        var psi = new ProcessStartInfo();
        psi.FileName = electronExe;
        psi.Arguments = "\\"" + desktopDir + "\\"";
        psi.WorkingDirectory = desktopDir;
        psi.UseShellExecute = false;
        psi.CreateNoWindow = true;
        Process.Start(psi);
      } catch (Exception ex) {
        MessageBox.Show(
          "启动 VisualBrew 失败：" + ex.Message,
          "VisualBrew",
          MessageBoxButtons.OK,
          MessageBoxIcon.Error
        );
      }
    }
  }
}
`;

const tmpCs = path.join(os.tmpdir(), `visualbrew-launcher-${process.pid}.cs`);
try {
  fs.writeFileSync(tmpCs, csSource, 'utf8');
  execFileSync(
    cscPath,
    [
      '/nologo',
      '/target:winexe',
      '/optimize+',
      `/win32icon:${ICO_PATH}`,
      `/out:${OUT_EXE}`,
      '/reference:System.Windows.Forms.dll',
      tmpCs,
    ],
    { stdio: 'inherit' }
  );
  console.log(`Built native Windows launcher: ${OUT_EXE}`);
} finally {
  if (fs.existsSync(tmpCs)) fs.unlinkSync(tmpCs);
}
