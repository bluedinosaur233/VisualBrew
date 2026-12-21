import { build } from 'esbuild';
import { copyFileSync, cpSync } from 'node:fs';

cpSync('public', 'dist', { recursive: true });
copyFileSync('../desktop/assets/icon.png', 'dist/icon.png');
await build({
  entryPoints: ['src/background.ts', 'src/popup.ts'],
  outdir: 'dist', bundle: true, platform: 'browser', target: 'chrome116',
});
