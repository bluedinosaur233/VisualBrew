import { ALL_COLOR_FAMILIES, type ColorFamily } from './types.js';

export interface RgbColor {
  r: number;
  g: number;
  b: number;
}

export function normalizeHex(hex: string): string | null {
  const cleaned = hex.trim().replace(/^#/, '');
  if (/^[0-9a-fA-F]{3}$/.test(cleaned)) {
    const expanded = cleaned
      .split('')
      .map((c) => c + c)
      .join('');
    return `#${expanded.toUpperCase()}`;
  }
  if (/^[0-9a-fA-F]{6}$/.test(cleaned)) {
    return `#${cleaned.toUpperCase()}`;
  }
  return null;
}

export function hexToRgb(hex: string): RgbColor | null {
  const normalized = normalizeHex(hex);
  if (!normalized) return null;
  const intVal = Number.parseInt(normalized.slice(1), 16);
  return {
    r: (intVal >> 16) & 0xff,
    g: (intVal >> 8) & 0xff,
    b: intVal & 0xff,
  };
}

export function rgbToHex(r: number, g: number, b: number): string {
  const clamp = (v: number) => Math.max(0, Math.min(255, Math.round(v)));
  const toHex = (v: number) => clamp(v).toString(16).padStart(2, '0').toUpperCase();
  return `#${toHex(r)}${toHex(g)}${toHex(b)}`;
}

export function rgbToHsl(r: number, g: number, b: number): {
  h: number;
  s: number;
  l: number;
} {
  const rn = r / 255;
  const gn = g / 255;
  const bn = b / 255;
  const max = Math.max(rn, gn, bn);
  const min = Math.min(rn, gn, bn);
  const l = (max + min) / 2;

  if (max === min) {
    return { h: 0, s: 0, l };
  }

  const d = max - min;
  const s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
  let h = 0;
  switch (max) {
    case rn:
      h = ((gn - bn) / d + (gn < bn ? 6 : 0)) * 60;
      break;
    case gn:
      h = ((bn - rn) / d + 2) * 60;
      break;
    case bn:
      h = ((rn - gn) / d + 4) * 60;
      break;
  }

  return { h, s, l };
}

export function hexToColorFamily(hex: string): ColorFamily | null {
  const rgb = hexToRgb(hex);
  if (!rgb) return null;
  return rgbToColorFamily(rgb.r, rgb.g, rgb.b);
}

export function rgbToColorFamily(r: number, g: number, b: number): ColorFamily {
  const { h, s, l } = rgbToHsl(r, g, b);

  // Very dark colors map to black regardless of mild tint
  if (l <= 0.14 || (l <= 0.2 && s < 0.35)) {
    return 'black';
  }
  // Low saturation or very high lightness map to white_gray
  if (s <= 0.13 || l >= 0.92) {
    return 'white_gray';
  }

  if (h < 18 || h >= 338) return 'red';
  if (h < 45) return 'orange';
  if (h < 70) return 'yellow';
  if (h < 162) return 'green';
  if (h < 200) return 'cyan';
  if (h < 252) return 'blue';
  if (h < 338) return 'purple';
  return 'red';
}

export function deriveColorFamilies(hexColors: string[]): ColorFamily[] {
  const seen = new Set<ColorFamily>();
  for (const raw of hexColors) {
    const family = hexToColorFamily(raw);
    if (family) {
      seen.add(family);
    }
  }
  return Array.from(seen);
}

const COLOR_ALIASES: Record<string, ColorFamily> = {
  red: 'red',
  crimson: 'red',
  scarlet: 'red',
  红: 'red',
  红色: 'red',
  orange: 'orange',
  amber: 'orange',
  橙: 'orange',
  橙色: 'orange',
  橘: 'orange',
  橘色: 'orange',
  yellow: 'yellow',
  gold: 'yellow',
  黄: 'yellow',
  黄色: 'yellow',
  金: 'yellow',
  金色: 'yellow',
  green: 'green',
  emerald: 'green',
  绿: 'green',
  绿色: 'green',
  cyan: 'cyan',
  teal: 'cyan',
  aqua: 'cyan',
  青: 'cyan',
  青色: 'cyan',
  blue: 'blue',
  indigo: 'blue',
  navy: 'blue',
  蓝: 'blue',
  蓝色: 'blue',
  purple: 'purple',
  violet: 'purple',
  magenta: 'purple',
  pink: 'purple',
  紫: 'purple',
  紫色: 'purple',
  粉紫: 'purple',
  black: 'black',
  dark: 'black',
  charcoal: 'black',
  黑: 'black',
  黑色: 'black',
  暗黑: 'black',
  黑底: 'black',
  white_gray: 'white_gray',
  white: 'white_gray',
  gray: 'white_gray',
  grey: 'white_gray',
  silver: 'white_gray',
  白: 'white_gray',
  白色: 'white_gray',
  灰: 'white_gray',
  灰色: 'white_gray',
  白灰: 'white_gray',
};

export function normalizeColorFamily(input: string): ColorFamily | null {
  const key = input.trim().toLowerCase().replace(/[\s-]+/g, '_');
  if (COLOR_ALIASES[key]) {
    return COLOR_ALIASES[key];
  }
  if ((ALL_COLOR_FAMILIES as readonly string[]).includes(key)) {
    return key as ColorFamily;
  }
  return null;
}

export function normalizeDominantColors(colors: string[]): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  for (const c of colors) {
    const norm = normalizeHex(c);
    if (norm && !seen.has(norm)) {
      seen.add(norm);
      out.push(norm);
    }
  }
  return out;
}
