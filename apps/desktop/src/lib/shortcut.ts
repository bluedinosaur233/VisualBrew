export type ShortcutCaptureResult =
  | { status: 'pending' }
  | { status: 'cancel' }
  | { status: 'invalid'; reason: string }
  | { status: 'ok'; accelerator: string };

const MODIFIER_KEYS = new Set([
  'Control',
  'Shift',
  'Alt',
  'Meta',
  'AltGraph',
  'OS',
  'Fn',
]);

// Electron 加速键要求标点使用符号形式（Minus / Semicolon 这类单词写法会直接报无效）
const CODE_TO_KEY: Record<string, string> = {
  Space: 'Space',
  Enter: 'Return',
  NumpadEnter: 'Return',
  Tab: 'Tab',
  Backspace: 'Backspace',
  Delete: 'Delete',
  Insert: 'Insert',
  Home: 'Home',
  End: 'End',
  PageUp: 'PageUp',
  PageDown: 'PageDown',
  ArrowUp: 'Up',
  ArrowDown: 'Down',
  ArrowLeft: 'Left',
  ArrowRight: 'Right',
  Minus: '-',
  Equal: '=',
  BracketLeft: '[',
  BracketRight: ']',
  Backslash: '\\',
  Semicolon: ';',
  Quote: "'",
  Backquote: '`',
  Comma: ',',
  Period: '.',
  Slash: '/',
  NumpadAdd: 'numadd',
  NumpadSubtract: 'numsub',
  NumpadMultiply: 'nummult',
  NumpadDivide: 'numdiv',
  NumpadDecimal: 'numdec',
  PrintScreen: 'PrintScreen',
  AudioVolumeUp: 'VolumeUp',
  AudioVolumeDown: 'VolumeDown',
  AudioVolumeMute: 'VolumeMute',
  MediaTrackNext: 'MediaNextTrack',
  MediaTrackPrevious: 'MediaPreviousTrack',
  MediaStop: 'MediaStop',
  MediaPlayPause: 'MediaPlayPause',
};

function keyFromCode(code: string): string | null {
  if (/^Key[A-Z]$/.test(code)) return code.slice(3);
  if (/^Digit[0-9]$/.test(code)) return code.slice(5);
  if (/^Numpad[0-9]$/.test(code)) return `num${code.slice(6)}`;
  if (/^F([1-9]|1[0-9]|2[0-4])$/.test(code)) return code;
  return CODE_TO_KEY[code] ?? null;
}

function isFunctionKey(key: string): boolean {
  return /^F([1-9]|1[0-9]|2[0-4])$/.test(key);
}

function isMacPlatform(): boolean {
  return typeof navigator !== 'undefined' && /Mac/i.test(navigator.userAgent);
}

/**
 * 把一次 keydown 事件转换成 Electron 加速键字符串。
 * 只按下的修饰键返回 pending，Esc 返回 cancel，其余按键要么给出可注册的组合键，
 * 要么给出明确的不支持原因（主进程注册时还会再做一次真实校验）。
 */
export function captureShortcutFromEvent(e: KeyboardEvent): ShortcutCaptureResult {
  if (e.key === 'Escape') return { status: 'cancel' };
  if (MODIFIER_KEYS.has(e.key)) return { status: 'pending' };

  const key = keyFromCode(e.code);
  if (!key) {
    return {
      status: 'invalid',
      reason: `暂不支持「${e.code || e.key}」键，请使用字母、数字、功能键（F1–F24）、方向键或常用符号键`,
    };
  }

  const hasPrimaryModifier = e.ctrlKey || e.altKey || e.metaKey;
  if (!hasPrimaryModifier && !isFunctionKey(key)) {
    return {
      status: 'invalid',
      reason: '为避免抢占正常输入，全局快捷键至少需要包含 Ctrl / Alt / Win(⌘) 之一，或直接使用功能键（F1–F24）',
    };
  }

  const parts: string[] = [];
  if (isMacPlatform()) {
    if (e.metaKey) parts.push('CommandOrControl');
    if (e.ctrlKey) parts.push('Control');
  } else {
    if (e.ctrlKey) parts.push('CommandOrControl');
    if (e.metaKey) parts.push('Super');
  }
  if (e.altKey) parts.push('Alt');
  if (e.shiftKey) parts.push('Shift');
  parts.push(key);

  return { status: 'ok', accelerator: parts.join('+') };
}
