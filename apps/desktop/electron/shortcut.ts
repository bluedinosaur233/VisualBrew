export interface GlobalShortcutBackend {
  register(accelerator: string, callback: () => void): boolean;
  unregister(accelerator: string): void;
}

export interface ShortcutUpdateResult {
  ok: boolean;
  /** 最终保存在 config.json 中的快捷键（失败时保持原值） */
  shortcut: string;
  default_shortcut: string;
  error?: string;
  rolled_back?: boolean;
}

export interface ShortcutManagerOptions {
  backend: GlobalShortcutBackend;
  defaultShortcut: string;
  getConfiguredShortcut: () => string;
  persistShortcut: (accelerator: string) => void;
  onTrigger: () => void;
  enabled?: boolean;
}

export interface ShortcutManager {
  start(): void;
  update(next: string): ShortcutUpdateResult;
  setPaused(paused: boolean): void;
  stop(): void;
}

function toMessage(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

/**
 * 全局快捷键的注册 / 切换 / 回滚。
 * 切换顺序固定为：注销旧键 -> 注册新键 -> 写入配置；
 * 任一步失败都会把旧键重新注册回去，保证「配置里的值」与「实际生效的键」一致。
 */
export function createShortcutManager(options: ShortcutManagerOptions): ShortcutManager {
  const { backend, defaultShortcut, getConfiguredShortcut, persistShortcut, onTrigger } = options;
  const enabled = options.enabled !== false;
  let registered: string | null = null;
  let paused = false;
  let suspendedShortcut: string | null = null;

  const configured = (): string => (getConfiguredShortcut() || defaultShortcut).trim();

  const tryRegister = (accelerator: string): { ok: true } | { ok: false; reason: string } => {
    try {
      if (backend.register(accelerator, onTrigger)) return { ok: true };
      return { ok: false, reason: '该组合键已被其他应用或系统占用' };
    } catch (err) {
      return { ok: false, reason: `该组合键无效或系统不支持（${toMessage(err)}）` };
    }
  };

  const tryUnregister = (accelerator: string): void => {
    try {
      backend.unregister(accelerator);
    } catch {
      // 未注册时注销是安全的空操作
    }
  };

  const restore = (previous: string | null): boolean => {
    if (!previous) return false;
    const res = tryRegister(previous);
    registered = res.ok ? previous : null;
    return res.ok;
  };

  const rollbackTail = (previous: string | null, rolledBack: boolean): string => {
    if (!previous) return '当前没有生效的全局快捷键';
    return rolledBack
      ? `已恢复为原快捷键 ${previous}`
      : `回滚到原快捷键 ${previous} 也失败，重启应用后才会重新注册`;
  };

  return {
    start() {
      if (!enabled) return;
      const target = configured();
      const res = tryRegister(target);
      if (res.ok) {
        registered = target;
      } else {
        console.warn(`[VisualBrew] Failed to register global shortcut ${target}: ${res.reason}`);
      }
    },

    setPaused(nextPaused) {
      if (!enabled) return;
      if (nextPaused) {
        if (paused) return;
        paused = true;
        if (registered) {
          suspendedShortcut = registered;
          tryUnregister(registered);
          registered = null;
        }
        return;
      }

      if (!paused) return;
      paused = false;
      const toRestore = suspendedShortcut;
      suspendedShortcut = null;
      if (!registered && toRestore) {
        restore(toRestore);
      }
    },

    update(nextRaw) {
      const next = typeof nextRaw === 'string' ? nextRaw.trim() : '';

      if (!enabled) {
        return {
          ok: false,
          shortcut: configured(),
          default_shortcut: defaultShortcut,
          error: '当前处于无界面自检模式，无法注册全局快捷键',
        };
      }
      if (!next) {
        return {
          ok: false,
          shortcut: configured(),
          default_shortcut: defaultShortcut,
          error: '快捷键不能为空',
        };
      }

      const previous = registered ?? suspendedShortcut;
      paused = false;
      suspendedShortcut = null;

      if (registered === next) {
        if (configured() === next) {
          return { ok: true, shortcut: next, default_shortcut: defaultShortcut };
        }
        try {
          persistShortcut(next);
          return { ok: true, shortcut: next, default_shortcut: defaultShortcut };
        } catch (err) {
          return {
            ok: false,
            shortcut: configured(),
            default_shortcut: defaultShortcut,
            error: `保存配置失败：${toMessage(err)}。`,
            rolled_back: false,
          };
        }
      }

      if (registered) tryUnregister(registered);
      registered = null;

      const attempt = tryRegister(next);
      if (!attempt.ok) {
        const rolledBack = restore(previous);
        return {
          ok: false,
          shortcut: configured(),
          default_shortcut: defaultShortcut,
          error: `注册 ${next} 失败：${attempt.reason}。${rollbackTail(previous, rolledBack)}`,
          rolled_back: rolledBack,
        };
      }

      registered = next;
      try {
        persistShortcut(next);
      } catch (err) {
        tryUnregister(next);
        const rolledBack = restore(previous);
        return {
          ok: false,
          shortcut: configured(),
          default_shortcut: defaultShortcut,
          error: `保存配置失败：${toMessage(err)}。${rollbackTail(previous, rolledBack)}`,
          rolled_back: rolledBack,
        };
      }

      return { ok: true, shortcut: next, default_shortcut: defaultShortcut };
    },

    stop() {
      paused = false;
      suspendedShortcut = null;
      if (registered) tryUnregister(registered);
      registered = null;
    },
  };
}
