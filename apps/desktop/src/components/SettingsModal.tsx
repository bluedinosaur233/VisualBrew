import React from 'react';
import {
  Bot,
  CheckCircle2,
  Copy,
  Database,
  Download,
  FolderOpen,
  Keyboard,
  Moon,
  RefreshCw,
  RotateCcw,
  Sun,
  Wrench,
  X,
  XCircle,
} from 'lucide-react';
import type {
  DirectAgentTarget,
  DoctorReport,
  LibraryInfo,
} from '../types/electron';
import { captureShortcutFromEvent } from '../lib/shortcut';

interface SettingsModalProps {
  libraryInfo: LibraryInfo | null;
  doctor: DoctorReport | null;
  theme: 'light' | 'dark';
  onChangeTheme: (next: 'light' | 'dark') => void;
  onClose: () => void;
  onRefreshAll: () => Promise<void>;
  onToast: (msg: string) => void;
}

export const SettingsModal: React.FC<SettingsModalProps> = ({
  libraryInfo,
  doctor,
  theme,
  onChangeTheme,
  onClose,
  onRefreshAll,
  onToast,
}) => {
  const [installingTools, setInstallingTools] = React.useState(false);
  const [reindexing, setReindexing] = React.useState(false);
  const [loggingInSite, setLoggingInSite] = React.useState<string | null>(null);
  const [copiedGenericPrompt, setCopiedGenericPrompt] = React.useState(false);
  const [recording, setRecording] = React.useState(false);
  const [shortcutBusy, setShortcutBusy] = React.useState(false);
  const [shortcutError, setShortcutError] = React.useState<string | null>(null);
  const [defaultShortcut, setDefaultShortcut] = React.useState('CommandOrControl+Shift+V');
  const [effectiveShortcut, setEffectiveShortcut] = React.useState<string | null>(null);

  const currentShortcut = effectiveShortcut ?? libraryInfo?.config.shortcut ?? '';

  React.useEffect(() => {
    void window.visualbrew
      .getDefaultShortcut()
      .then(setDefaultShortcut)
      .catch(() => {
        // 读取默认值失败时保留内置兜底值
      });
  }, []);

  React.useEffect(() => {
    // 切换素材库后以新库配置为准
    setEffectiveShortcut(null);
  }, [libraryInfo?.library_path]);

  const handleChooseLibrary = async () => {
    const next = await window.visualbrew.chooseLibraryDirectory();
    if (next) {
      await onRefreshAll();
      onToast(`已切换素材库到：${next}`);
    }
  };

  const handleReindex = async () => {
    setReindexing(true);
    try {
      const res = await window.visualbrew.reindex(true);
      await onRefreshAll();
      onToast(`索引重建完成：共 ${res.total} 张卡片（耗时 ${res.duration_ms}ms）`);
    } finally {
      setReindexing(false);
    }
  };

  const handleInstallTools = async () => {
    setInstallingTools(true);
    onToast('正在后台下载便携版 ffmpeg / yt-dlp 到 ~/.visualbrew/bin/，请稍候...');
    try {
      const { doctor } = await window.visualbrew.installPortableTools();
      await onRefreshAll();
      const missing = Object.values(doctor.tools).filter(tool => !tool.available);
      onToast(missing.length
        ? `仍缺少 ${missing.map(tool => tool.name).join('、')}，请检查网络后重试或手动安装`
        : '视频工具已就绪，可在卡片中补做缺失媒体');
    } catch (err) {
      onToast(`安装失败：${err instanceof Error ? err.message : String(err)}`);
    } finally {
      setInstallingTools(false);
    }
  };

  const handleSetupSkill = async (target: DirectAgentTarget) => {
    try {
      const res = await window.visualbrew.setupAgentSkill(target);
      await onRefreshAll();
      onToast(`已安装/更新 VisualBrew SKILL.md 到 ${res.destination}`);
    } catch (err) {
      onToast(`安装失败：${err instanceof Error ? err.message : String(err)}`);
    }
  };

  const handleSyncAllSkills = async () => {
    try {
      const res = await window.visualbrew.syncAllAgentSkills();
      await onRefreshAll();
      if (res.updated.length === 0) {
        onToast('当前尚无已安装的 Agent Skill');
      } else {
        onToast(
          `已将 ${res.updated.length} 个 Agent 全部同步至最新版本 (#${res.source_hash})`
        );
      }
    } catch (err) {
      onToast(`同步失败：${err instanceof Error ? err.message : String(err)}`);
    }
  };

  const handleUninstallSkill = async (target: DirectAgentTarget) => {
    try {
      const res = await window.visualbrew.uninstallAgentSkill(target);
      await onRefreshAll();
      onToast(
        res.removed
          ? `已卸载 ${target} 的 VisualBrew Skill（已清理 ${res.directory}）`
          : `${target} 未安装 VisualBrew Skill`
      );
    } catch (err) {
      onToast(`卸载失败：${err instanceof Error ? err.message : String(err)}`);
    }
  };

  const handleCopyGenericInstallPrompt = async () => {
    try {
      const promptText = await window.visualbrew.getGenericInstallPrompt();
      await window.visualbrew.copyText(promptText);
      setCopiedGenericPrompt(true);
      onToast('已复制完整 Skill 安装指令，直接粘贴发给任意 Coding Agent 让它自行安装即可');
      setTimeout(() => setCopiedGenericPrompt(false), 2000);
    } catch (err) {
      onToast(`复制失败：${err instanceof Error ? err.message : String(err)}`);
    }
  };

  const handleCopyAgentsSnippet = async () => {
    const snippet = await window.visualbrew.getAgentsSnippet();
    await window.visualbrew.copyText(snippet);
    onToast('已复制通用 AGENTS.md 引用片段');
  };

  const handleCookiesBrowserChange = async (
    browser: 'none' | 'chrome' | 'edge' | 'firefox' | 'brave'
  ) => {
    await window.visualbrew.updateLibraryConfig({
      yt_dlp_cookies_browser: browser,
    });
    await onRefreshAll();
    onToast(
      browser === 'none'
        ? '已关闭浏览器 Cookies 读取'
        : `已设置 yt-dlp 读取 ${browser} 浏览器 Cookies`
    );
  };

  const handleChooseCookiesFile = async () => {
    const file = await window.visualbrew.chooseFile('cookies');
    if (!file) return;
    try {
      const res = await window.visualbrew.mergeCookiesFile(file);
      await onRefreshAll();
      const sites = [
        res.logged_in.bilibili ? 'B站' : null,
        res.logged_in.youtube ? 'YouTube' : null,
        res.logged_in.x ? 'X' : null,
      ].filter(Boolean);
      onToast(
        `已合并 ${res.imported_count} 条 Cookies（总计 ${res.cookie_count} 条${
          sites.length > 0 ? ` · 已生效：${sites.join(' / ')}` : ''
        }）`
      );
    } catch (err) {
      onToast(`导入失败：${err instanceof Error ? err.message : String(err)}`);
    }
  };

  const handleClearCookiesFile = async () => {
    await window.visualbrew.clearAuthCookies();
    await onRefreshAll();
    onToast('已清除全部登录 Cookies');
  };

  const handleBuiltInLogin = async (site: 'bilibili' | 'x') => {
    setLoggingInSite(site);
    const label = site === 'bilibili' ? 'B站' : 'X';
    onToast(`正在打开内置 ${label} 登录窗口，登录成功后再关闭窗口即可自动同步`);
    try {
      const res = await window.visualbrew.openAuthLoginWindow(site);
      await onRefreshAll();
      if (res.logged_in?.[site]) {
        onToast(
          `${label} 登录态已同步成功（共 ${res.cookie_count} 条 Cookies），现在回画廊点「补跑」即可下载！`
        );
      } else if (res.cookie_count > 0) {
        onToast(
          `已保存 ${res.cookie_count} 条 Cookies，但未检测到 ${label} 正式登录态，请确认扫码/登录成功后再关窗`
        );
      } else {
        onToast('未检测到新的登录 Cookies');
      }
    } catch (err) {
      onToast(`登录同步失败：${err instanceof Error ? err.message : String(err)}`);
    } finally {
      setLoggingInSite(null);
    }
  };

  const applyShortcut = React.useCallback(
    async (accelerator: string) => {
      setShortcutBusy(true);
      setShortcutError(null);
      try {
        const res = await window.visualbrew.updateGlobalShortcut(accelerator);
        setEffectiveShortcut(res.shortcut);
        if (res.ok) {
          onToast(`全局快捷键已更新为 ${res.shortcut}，立即生效`);
        } else {
          const msg = res.error || '全局快捷键注册失败';
          setShortcutError(msg);
          onToast(msg);
        }
        await onRefreshAll();
      } catch (err) {
        const msg = `快捷键更新失败：${err instanceof Error ? err.message : String(err)}`;
        setShortcutError(msg);
        onToast(msg);
      } finally {
        setShortcutBusy(false);
      }
    },
    [onRefreshAll, onToast]
  );

  React.useEffect(() => {
    if (!recording) return;
    void window.visualbrew.setShortcutRecording(true);
    const onKeyDown = (e: KeyboardEvent) => {
      e.preventDefault();
      e.stopPropagation();
      if (e.repeat) return;
      const result = captureShortcutFromEvent(e);
      if (result.status === 'pending') return;
      setRecording(false);
      if (result.status === 'cancel') return;
      if (result.status === 'invalid') {
        setShortcutError(result.reason);
        onToast(result.reason);
        return;
      }
      void applyShortcut(result.accelerator);
    };
    const onBlur = () => setRecording(false);
    window.addEventListener('keydown', onKeyDown, true);
    window.addEventListener('blur', onBlur);
    return () => {
      window.removeEventListener('keydown', onKeyDown, true);
      window.removeEventListener('blur', onBlur);
      void window.visualbrew.setShortcutRecording(false);
    };
  }, [recording, applyShortcut, onToast]);

  const handleVideoQualityChange = async (
    quality: 'best' | '1080p' | '720p'
  ) => {
    try {
      await window.visualbrew.updateLibraryConfig({ video_quality: quality });
      await onRefreshAll();
      onToast(
        `视频下载清晰度已保存为 ${quality === 'best' ? '最佳画质' : quality}，对新收录的视频生效`
      );
    } catch (err) {
      onToast(`保存失败：${err instanceof Error ? err.message : String(err)}`);
    }
  };

  const renderToolRow = (
    label: string,
    tool?: DoctorReport['tools']['ffmpeg']
  ) => (
    <div className="flex items-center justify-between py-2 border-b border-zinc-200/70 dark:border-white/[0.05] last:border-0 text-xs">
      <div className="flex items-center gap-2">
        {tool?.available ? (
          <CheckCircle2 className="w-4 h-4 text-emerald-500" />
        ) : (
          <XCircle className="w-4 h-4 text-amber-500" />
        )}
        <span className="font-mono text-zinc-800 dark:text-zinc-200">{label}</span>
      </div>
      <div className="text-right text-[11px] font-mono text-zinc-500 dark:text-zinc-400 truncate max-w-[340px]">
        {tool?.available ? `${tool.source}: ${tool.path}` : '未安装'}
      </div>
    </div>
  );

  return (
    <div
      onClick={onClose}
      className="fixed inset-0 z-50 bg-black/45 dark:bg-black/75 backdrop-blur-sm flex items-center justify-center p-4"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-2xl rounded-2xl bg-white dark:bg-[#111119] border border-zinc-200 dark:border-white/[0.09] shadow-2xl overflow-hidden flex flex-col max-h-[85vh]"
      >
        <div className="px-5 py-3.5 border-b border-zinc-200/80 dark:border-white/[0.07] bg-zinc-50 dark:bg-[#0D0D13] flex items-center justify-between">
          <h2 className="text-sm font-semibold text-zinc-900 dark:text-zinc-100">
            VisualBrew 设置、外观主题、媒体自检与 Agent 接入
          </h2>
          <button
            onClick={onClose}
            aria-label="关闭设置"
            className="p-1 rounded-lg hover:bg-zinc-200/70 dark:hover:bg-white/[0.08] text-zinc-500 dark:text-zinc-400 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto p-5 space-y-5">
          {/* Theme Switcher */}
          <section className="rounded-xl bg-zinc-50 dark:bg-[#161621] border border-zinc-200/80 dark:border-white/[0.07] p-4 flex items-center justify-between">
            <div>
              <div className="text-xs font-semibold text-zinc-900 dark:text-zinc-200">
                界面外观主题
              </div>
              <div className="text-[11px] text-zinc-500 dark:text-zinc-400 mt-0.5">
                默认使用清爽浅色画廊，也可随时切回暗黑模式
              </div>
            </div>
            <div className="inline-flex rounded-lg bg-white dark:bg-black/30 p-0.5 border border-zinc-200 dark:border-white/[0.08]">
              <button
                onClick={() => onChangeTheme('light')}
                className={`px-3 py-1.5 rounded-md text-xs font-medium flex items-center gap-1.5 transition-colors cursor-pointer ${
                  theme === 'light'
                    ? 'bg-violet-600 text-white'
                    : 'text-zinc-600 dark:text-zinc-400 hover:text-zinc-900 dark:hover:text-zinc-200'
                }`}
              >
                <Sun className="w-3.5 h-3.5" />
                浅色
              </button>
              <button
                onClick={() => onChangeTheme('dark')}
                className={`px-3 py-1.5 rounded-md text-xs font-medium flex items-center gap-1.5 transition-colors cursor-pointer ${
                  theme === 'dark'
                    ? 'bg-violet-600 text-white'
                    : 'text-zinc-600 dark:text-zinc-400 hover:text-zinc-900 dark:hover:text-zinc-200'
                }`}
              >
                <Moon className="w-3.5 h-3.5" />
                深色
              </button>
            </div>
          </section>

          {/* Global Shortcut & Video Download Quality */}
          <section className="rounded-xl bg-zinc-50 dark:bg-[#161621] border border-zinc-200/80 dark:border-white/[0.07] p-4 space-y-3">
            <div className="flex items-center gap-2 text-xs font-semibold text-zinc-900 dark:text-zinc-200">
              <Keyboard className="w-4 h-4 text-violet-500" />
              <span>全局快捷键与视频下载清晰度</span>
            </div>

            <div className="flex items-center justify-between gap-3">
              <div className="min-w-0">
                <div className="text-xs text-zinc-700 dark:text-zinc-300">
                  全局快速收录快捷键
                </div>
                <div className="text-[11px] text-zinc-500 dark:text-zinc-400 mt-0.5">
                  在任意软件里按下组合键即可唤起快速收录窗口；默认 {defaultShortcut}
                </div>
              </div>
              <div className="flex items-center gap-1.5 shrink-0">
                <button
                  type="button"
                  onClick={() => {
                    setShortcutError(null);
                    setRecording((prev) => !prev);
                  }}
                  disabled={shortcutBusy}
                  className={`h-8 min-w-[210px] px-3 rounded-lg border font-mono text-xs transition-colors cursor-pointer disabled:opacity-50 ${
                    recording
                      ? 'bg-violet-600 text-white border-violet-500'
                      : 'bg-white dark:bg-black/40 border-zinc-200 dark:border-white/[0.08] text-zinc-800 dark:text-zinc-200 hover:border-violet-400'
                  }`}
                >
                  {recording ? '请按下组合键（Esc 取消）' : currentShortcut || '未设置'}
                </button>
                <button
                  type="button"
                  onClick={() => void applyShortcut(defaultShortcut)}
                  disabled={shortcutBusy || recording || currentShortcut === defaultShortcut}
                  className="h-8 px-2.5 rounded-lg text-xs bg-zinc-100 hover:bg-zinc-200 dark:bg-white/[0.06] dark:hover:bg-white/[0.12] text-zinc-700 dark:text-zinc-200 disabled:opacity-50 flex items-center gap-1 cursor-pointer"
                >
                  <RotateCcw className="w-3.5 h-3.5" />
                  <span>恢复默认</span>
                </button>
              </div>
            </div>

            {shortcutError && (
              <div className="text-[11px] text-rose-600 dark:text-rose-300 bg-rose-500/10 border border-rose-500/25 rounded-lg px-2.5 py-1.5">
                {shortcutError}
              </div>
            )}

            <div className="flex items-center justify-between gap-3 text-xs pt-3 border-t border-zinc-200/80 dark:border-white/[0.06]">
              <span className="text-zinc-500 dark:text-zinc-400">
                视频下载清晰度（对之后新下载的视频生效）
              </span>
              <select
                value={libraryInfo?.config.video_quality || '1080p'}
                onChange={(e) =>
                  void handleVideoQualityChange(
                    e.target.value as 'best' | '1080p' | '720p'
                  )
                }
                className="h-8 px-2.5 rounded-lg bg-white dark:bg-black/40 border border-zinc-200 dark:border-white/[0.08] text-xs text-zinc-800 dark:text-zinc-200 outline-none"
              >
                <option value="best">最佳画质（不限分辨率）</option>
                <option value="1080p">1080p 以内</option>
                <option value="720p">720p 以内</option>
              </select>
            </div>
          </section>

          {/* Library Location & Index */}
          <section className="rounded-xl bg-zinc-50 dark:bg-[#161621] border border-zinc-200/80 dark:border-white/[0.07] p-4 space-y-3">
            <div className="flex items-center gap-2 text-xs font-semibold text-zinc-900 dark:text-zinc-200">
              <Database className="w-4 h-4 text-violet-500" />
              <span>本地明文素材库与 SQLite 加速索引</span>
            </div>

            <div className="flex items-center justify-between gap-2 bg-white dark:bg-black/30 rounded-lg px-3 py-2 border border-zinc-200 dark:border-white/[0.06]">
              <span className="text-xs font-mono text-zinc-700 dark:text-zinc-300 break-all select-text">
                {libraryInfo?.library_path || 'Loading...'}
              </span>
              <button
                onClick={handleChooseLibrary}
                className="px-2.5 py-1 rounded-md text-xs bg-zinc-100 hover:bg-zinc-200 dark:bg-white/[0.06] dark:hover:bg-white/[0.12] text-zinc-700 dark:text-zinc-200 flex items-center gap-1 shrink-0 cursor-pointer"
              >
                <FolderOpen className="w-3.5 h-3.5" />
                <span>切换目录</span>
              </button>
            </div>

            <div className="flex items-center justify-between text-xs text-zinc-500 dark:text-zinc-400">
              <span>
                磁盘卡片：{doctor?.disk_card_count ?? 0} · 索引卡片：
                {doctor?.sqlite_card_count ?? 0}
              </span>
              <button
                onClick={handleReindex}
                disabled={reindexing}
                className="px-3 py-1.5 rounded-lg bg-white dark:bg-white/[0.05] hover:bg-zinc-100 dark:hover:bg-white/[0.1] border border-zinc-200 dark:border-white/[0.08] text-zinc-700 dark:text-zinc-200 flex items-center gap-1.5 cursor-pointer"
              >
                <RefreshCw
                  className={`w-3.5 h-3.5 ${reindexing ? 'animate-spin' : ''}`}
                />
                <span>{reindexing ? '重建中...' : '全量重建 SQLite 索引'}</span>
              </button>
            </div>
          </section>

          <section className="rounded-xl bg-zinc-50 dark:bg-[#161621] border border-zinc-200/80 dark:border-white/[0.07] p-4 flex items-center justify-between gap-4 text-xs">
            <div className="space-y-1">
              <h3 className="font-semibold text-zinc-900 dark:text-zinc-200">Chrome / Edge 快速收藏</h3>
              <p className="text-zinc-500 dark:text-zinc-400">
                {libraryInfo?.browser_ready
                  ? `本机端口 ${libraryInfo.config.http_bridge_port} 已就绪。将配对码粘贴到扩展，切换素材库后需重新配对。`
                  : '本地连接未启动，请检查素材库配置中的 http_bridge_port 是否有效或被占用，然后重启桌面端。'}
              </p>
            </div>
            <button
              disabled={!libraryInfo?.browser_ready}
              onClick={async () => onToast(await window.visualbrew.copyPairingCode()
                ? '已复制本库配对码，请勿分享' : '本地连接未启动')}
              className="shrink-0 px-3 py-1.5 rounded-lg bg-violet-600 text-white disabled:opacity-40 cursor-pointer"
            >复制配对码</button>
          </section>

          {/* Media Tools Doctor & Cookies */}
          <section className="rounded-xl bg-zinc-50 dark:bg-[#161621] border border-zinc-200/80 dark:border-white/[0.07] p-4 space-y-3">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2 text-xs font-semibold text-zinc-900 dark:text-zinc-200">
                <Wrench className="w-4 h-4 text-sky-500" />
                <span>视频处理工具自检 (Doctor)</span>
              </div>
              <button
                onClick={handleInstallTools}
                disabled={installingTools}
                className="px-3 py-1.5 rounded-lg bg-violet-600 hover:bg-violet-500 disabled:opacity-50 text-white text-xs font-medium flex items-center gap-1.5 cursor-pointer"
              >
                <Download className="w-3.5 h-3.5" />
                <span>
                  {installingTools ? '正在下载安装...' : '一键安装便携版工具'}
                </span>
              </button>
            </div>

            <div className="bg-white dark:bg-black/25 rounded-lg px-3 py-1 border border-zinc-200/80 dark:border-white/[0.05]">
              {renderToolRow('ffmpeg', doctor?.tools.ffmpeg)}
              {renderToolRow('ffprobe', doctor?.tools.ffprobe)}
              {renderToolRow('yt-dlp', doctor?.tools.ytDlp)}
            </div>

            {doctor && Object.values(doctor.tools).some(tool => !tool.available) && (
              <div className="text-xs leading-5 text-amber-800 dark:text-amber-300">
                {(!doctor.tools.ffmpeg.available || !doctor.tools.ffprobe.available) && (
                  <p>缺少 ffmpeg 或 ffprobe，视频信息、预览、分镜、抽帧和剪辑可能不可用。</p>
                )}
                {!doctor.tools.ytDlp.available && <p>缺少 yt-dlp，无法下载在线视频。</p>}
                <p>图片收藏、搜索和引用不受影响。可一键安装，或手动放入下方目录并重启，再打开卡片点「补做缺失媒体」。</p>
              </div>
            )}
            <div className="text-[11px] text-zinc-500 font-mono select-text break-all">
              便携工具目录：{doctor?.portable_bin_dir}
            </div>

            <div className="pt-3 border-t border-zinc-200/80 dark:border-white/[0.06] space-y-2.5">
              <div className="text-xs font-medium text-zinc-900 dark:text-zinc-200">
                视频下载认证（解决 B站 412 / YouTube 登录验证 / 解锁 1080p）
              </div>
              <p className="text-[11px] text-zinc-500 dark:text-zinc-400 leading-relaxed">
                <strong className="text-zinc-800 dark:text-zinc-200">B 站 / X</strong> 可直接点下方按钮在内置窗口扫码登录；
                <strong className="text-zinc-800 dark:text-zinc-200">YouTube</strong> 因 Google 安全策略禁止内嵌窗口登录，请在你常用的 Edge / Chrome 浏览器中登录 YouTube 后，用扩展（如 <code className="px-1 py-0.5 rounded bg-zinc-200/80 dark:bg-white/10 text-zinc-800 dark:text-zinc-200">Get cookies.txt LOCALLY</code>）导出 <code className="px-1 py-0.5 rounded bg-zinc-200/80 dark:bg-white/10 text-zinc-800 dark:text-zinc-200">cookies.txt</code> 并点下方「导入并合并」——会与 B 站登录态自动合并，互不覆盖。
              </p>

              <div className="grid grid-cols-3 gap-2">
                <button
                  onClick={() => void handleBuiltInLogin('bilibili')}
                  disabled={loggingInSite !== null}
                  className={`h-9 px-2.5 rounded-lg border text-xs font-medium disabled:opacity-50 transition-colors cursor-pointer flex items-center justify-center gap-1.5 ${
                    libraryInfo?.auth_status?.bilibili
                      ? 'bg-emerald-500/12 hover:bg-emerald-500/20 border-emerald-500/35 text-emerald-700 dark:text-emerald-200'
                      : 'bg-violet-600/12 hover:bg-violet-600/20 border-violet-500/35 text-violet-700 dark:text-violet-100'
                  }`}
                >
                  {libraryInfo?.auth_status?.bilibili && (
                    <CheckCircle2 className="w-3.5 h-3.5 text-emerald-500 shrink-0" />
                  )}
                  <span>
                    {loggingInSite === 'bilibili'
                      ? '等待登录...'
                      : libraryInfo?.auth_status?.bilibili
                        ? 'B 站 已登录'
                        : '内置登录 B 站'}
                  </span>
                </button>

                <button
                  onClick={() => void handleChooseCookiesFile()}
                  className={`h-9 px-2.5 rounded-lg border text-xs font-medium transition-colors cursor-pointer flex items-center justify-center gap-1.5 ${
                    libraryInfo?.auth_status?.youtube
                      ? 'bg-emerald-500/12 hover:bg-emerald-500/20 border-emerald-500/35 text-emerald-700 dark:text-emerald-200'
                      : 'bg-violet-600/12 hover:bg-violet-600/20 border-violet-500/35 text-violet-700 dark:text-violet-100'
                  }`}
                >
                  {libraryInfo?.auth_status?.youtube && (
                    <CheckCircle2 className="w-3.5 h-3.5 text-emerald-500 shrink-0" />
                  )}
                  <span>
                    {libraryInfo?.auth_status?.youtube
                      ? 'YouTube 已导入'
                      : '导入 YouTube Cookies'}
                  </span>
                </button>

                <button
                  onClick={() => void handleBuiltInLogin('x')}
                  disabled={loggingInSite !== null}
                  className={`h-9 px-2.5 rounded-lg border text-xs font-medium disabled:opacity-50 transition-colors cursor-pointer flex items-center justify-center gap-1.5 ${
                    libraryInfo?.auth_status?.x
                      ? 'bg-emerald-500/12 hover:bg-emerald-500/20 border-emerald-500/35 text-emerald-700 dark:text-emerald-200'
                      : 'bg-violet-600/12 hover:bg-violet-600/20 border-violet-500/35 text-violet-700 dark:text-violet-100'
                  }`}
                >
                  {libraryInfo?.auth_status?.x && (
                    <CheckCircle2 className="w-3.5 h-3.5 text-emerald-500 shrink-0" />
                  )}
                  <span>
                    {loggingInSite === 'x'
                      ? '等待登录...'
                      : libraryInfo?.auth_status?.x
                        ? 'X 已登录'
                        : '内置登录 X'}
                  </span>
                </button>
              </div>

              <div className="flex items-center justify-between gap-2 bg-white dark:bg-black/25 rounded-lg px-3 py-2 border border-zinc-200 dark:border-white/[0.06]">
                <span className="text-[11px] font-mono text-zinc-600 dark:text-zinc-300 truncate">
                  {libraryInfo?.config.yt_dlp_cookies_file
                    ? `${libraryInfo.config.yt_dlp_cookies_file} (${libraryInfo.auth_status?.total ?? 0} 条)`
                    : '尚未同步/导入 cookies.txt'}
                </span>
                <div className="flex items-center gap-1.5 shrink-0">
                  <button
                    onClick={handleChooseCookiesFile}
                    className="px-2.5 py-1 rounded-md text-[11px] bg-zinc-100 hover:bg-zinc-200 dark:bg-white/[0.06] dark:hover:bg-white/[0.12] text-zinc-700 dark:text-zinc-200 cursor-pointer"
                  >
                    导入并合并
                  </button>
                  {libraryInfo?.config.yt_dlp_cookies_file && (
                    <button
                      onClick={handleClearCookiesFile}
                      className="px-2 py-1 rounded-md text-[11px] bg-rose-500/12 hover:bg-rose-500/20 text-rose-600 dark:text-rose-300 cursor-pointer"
                    >
                      清空
                    </button>
                  )}
                </div>
              </div>

              <div className="flex items-center justify-between gap-3 text-xs">
                <span className="text-zinc-500 dark:text-zinc-400">
                  备选：直接从浏览器读取 Cookies
                </span>
                <select
                  value={libraryInfo?.config.yt_dlp_cookies_browser || 'none'}
                  onChange={(e) =>
                    void handleCookiesBrowserChange(
                      e.target.value as 'none' | 'chrome' | 'edge' | 'firefox' | 'brave'
                    )
                  }
                  className="h-8 px-2.5 rounded-lg bg-white dark:bg-black/40 border border-zinc-200 dark:border-white/[0.08] text-xs text-zinc-800 dark:text-zinc-200 outline-none"
                >
                  <option value="none">不使用（推荐，优先用内置登录/导入）</option>
                  <option value="firefox">Firefox</option>
                  <option value="edge">Microsoft Edge（运行中可能锁库）</option>
                  <option value="chrome">Google Chrome（运行中可能锁库）</option>
                  <option value="brave">Brave（运行中可能锁库）</option>
                </select>
              </div>
            </div>
          </section>

          {/* Multi-Agent Skill Version Manager */}
          <section className="rounded-xl bg-zinc-50 dark:bg-[#161621] border border-zinc-200/80 dark:border-white/[0.07] p-4 space-y-3">
            <div className="flex items-center justify-between gap-2 flex-wrap">
              <div className="flex items-center gap-2 text-xs font-semibold text-zinc-900 dark:text-zinc-200">
                <Bot className="w-4 h-4 text-emerald-500" />
                <span>多 Coding Agent Skill 版本管理</span>
                {libraryInfo?.agent_skills_installed?.source_hash && (
                  <span className="px-1.5 py-0.5 rounded bg-zinc-200/80 dark:bg-white/[0.07] font-mono text-[10px] font-normal text-zinc-600 dark:text-zinc-400">
                    源 #{libraryInfo.agent_skills_installed.source_hash.slice(0, 8)}
                  </span>
                )}
              </div>
              <div className="flex items-center gap-1.5">
                {(libraryInfo?.agent_skills_installed?.installed_count ?? 0) > 0 && (
                  <button
                    onClick={() => void handleSyncAllSkills()}
                    className={`px-2.5 py-1 rounded-lg text-xs font-medium flex items-center gap-1 cursor-pointer transition-colors ${
                      (libraryInfo?.agent_skills_installed?.outdated_count ?? 0) > 0
                        ? 'bg-amber-500 hover:bg-amber-400 text-white'
                        : 'bg-violet-600 hover:bg-violet-500 text-white'
                    }`}
                  >
                    <RefreshCw className="w-3 h-3" />
                    <span>
                      {(libraryInfo?.agent_skills_installed?.outdated_count ?? 0) > 0
                        ? `一键同步过期项 (${libraryInfo?.agent_skills_installed?.outdated_count})`
                        : `同步全部已安装 (${libraryInfo?.agent_skills_installed?.installed_count})`}
                    </span>
                  </button>
                )}
                <button
                  onClick={handleCopyAgentsSnippet}
                  className="px-2.5 py-1 rounded-lg bg-white dark:bg-white/[0.05] hover:bg-zinc-100 dark:hover:bg-white/[0.1] border border-zinc-200 dark:border-white/[0.08] text-xs text-zinc-700 dark:text-zinc-200 flex items-center gap-1 cursor-pointer"
                >
                  <Copy className="w-3 h-3" />
                  <span>AGENTS.md</span>
                </button>
              </div>
            </div>

            <p className="text-[11px] text-zinc-500 dark:text-zinc-400 leading-relaxed">
              Skill 让 Agent 默认只做轻整理（标题、记忆词、标签、位置、候选概念），想学时再按需拆解，引用时优先给原件。更新后同步已安装的副本即可。
            </p>

            {libraryInfo?.portable_cli && (
              <div className="text-xs text-zinc-600 dark:text-zinc-300 leading-5">
                <p>便携版已在引用指令中写入 CLI 路径。退出画廊后仍可使用，移动程序后请更新 Skill 并重新复制指令。</p>
                <code className="select-text break-all">{libraryInfo.portable_cli}</code>
              </div>
            )}
            <div className="grid grid-cols-2 gap-2.5">
              {(
                [
                  { id: 'antigravity', name: 'Antigravity', path: '~/.gemini/antigravity/skills/visualbrew/' },
                  { id: 'minimax', name: 'MiniMax Code', path: '~/.minimax/skills/visualbrew/' },
                  { id: 'agents', name: '公共 .agents（DSH 等）', path: '~/.agents/skills/visualbrew/' },
                  { id: 'codex', name: 'Codex', path: '~/.codex/skills/visualbrew/' },
                  { id: 'claude', name: 'Claude Code', path: '~/.claude/skills/visualbrew/' },
                ] as const
              ).map((item) => {
                const state = libraryInfo?.agent_skills_installed?.targets?.[item.id];
                const isInstalled = Boolean(state?.installed);
                const isUpToDate = state?.status === 'up_to_date';
                const isOutdated = state?.status === 'outdated';

                return (
                  <div
                    key={item.id}
                    className={`p-3 rounded-xl border transition-all flex flex-col justify-between gap-2.5 ${
                      isOutdated
                        ? 'bg-amber-500/8 dark:bg-amber-500/10 border-amber-500/40'
                        : isUpToDate
                          ? 'bg-emerald-500/8 dark:bg-emerald-500/10 border-emerald-500/35'
                          : 'bg-white dark:bg-black/25 border-zinc-200 dark:border-white/[0.07]'
                    }`}
                  >
                    <div>
                      <div className="flex items-center justify-between text-xs font-medium text-zinc-900 dark:text-zinc-100 gap-1">
                        <span className="truncate">{item.name}</span>
                        {isUpToDate && (
                          <span className="inline-flex items-center gap-1 text-[10px] font-medium text-emerald-600 dark:text-emerald-400 shrink-0">
                            <CheckCircle2 className="w-3.5 h-3.5" />
                            最新版
                          </span>
                        )}
                        {isOutdated && (
                          <span className="inline-flex items-center gap-1 text-[10px] font-medium text-amber-600 dark:text-amber-300 shrink-0">
                            <RefreshCw className="w-3 h-3" />
                            有新版本
                          </span>
                        )}
                      </div>
                      <div className="text-[10px] font-mono text-zinc-400 dark:text-zinc-500 mt-1 truncate">
                        {item.path}
                        {state?.installed_hash ? ` · #${state.installed_hash.slice(0, 6)}` : ''}
                      </div>
                    </div>

                    <div className="flex items-center gap-1.5">
                      <button
                        onClick={() => void handleSetupSkill(item.id)}
                        aria-label={`安装或更新 ${item.name} Skill`}
                        className={`flex-1 h-7 px-2 rounded-lg text-[11px] font-medium transition-colors cursor-pointer ${
                          isOutdated
                            ? 'bg-amber-500 hover:bg-amber-400 text-white'
                            : isInstalled
                              ? 'bg-white dark:bg-white/[0.06] hover:bg-zinc-100 dark:hover:bg-white/[0.12] border border-zinc-200 dark:border-white/[0.08] text-zinc-700 dark:text-zinc-200'
                              : 'bg-violet-600 hover:bg-violet-500 text-white'
                        }`}
                      >
                        {isOutdated ? '立即更新' : isInstalled ? '重新覆盖' : '一键安装'}
                      </button>
                      {isInstalled && (
                        <button
                          onClick={() => void handleUninstallSkill(item.id)}
                          className="h-7 px-2.5 rounded-lg text-[11px] font-medium bg-rose-500/10 hover:bg-rose-500/20 border border-rose-500/25 text-rose-600 dark:text-rose-300 transition-colors cursor-pointer"
                        >
                          卸载
                        </button>
                      )}
                    </div>
                  </div>
                );
              })}

              {/* 6th Card: Other Agents -> Copy self-contained install prompt */}
              <div className="p-3 rounded-xl bg-white dark:bg-black/25 border border-zinc-200 dark:border-white/[0.07] flex flex-col justify-between gap-2.5">
                <div>
                  <div className="flex items-center justify-between text-xs font-medium text-zinc-900 dark:text-zinc-100">
                    <span>其他 Agent / 手动安装</span>
                  </div>
                  <div className="text-[10px] text-zinc-500 dark:text-zinc-400 mt-1 leading-relaxed">
                    复制完整 SKILL.md 安装指令，直接发给对应 Agent 让它自行安装
                  </div>
                </div>
                <button
                  onClick={() => void handleCopyGenericInstallPrompt()}
                  className="w-full h-7 px-2.5 rounded-lg text-[11px] font-medium bg-zinc-100 hover:bg-violet-50 dark:bg-white/[0.06] dark:hover:bg-violet-500/20 border border-zinc-200 hover:border-violet-300 dark:border-white/[0.08] text-zinc-800 hover:text-violet-700 dark:text-zinc-200 flex items-center justify-center gap-1.5 transition-colors cursor-pointer"
                >
                  {copiedGenericPrompt ? (
                    <>
                      <CheckCircle2 className="w-3.5 h-3.5 text-emerald-500" />
                      <span>已复制安装指令</span>
                    </>
                  ) : (
                    <>
                      <Copy className="w-3.5 h-3.5 text-violet-500" />
                      <span>复制给 Agent 自行安装</span>
                    </>
                  )}
                </button>
              </div>
            </div>
          </section>
        </div>
      </div>
    </div>
  );
};
