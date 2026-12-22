import { ChevronDown, ClipboardPaste, Download, Flame, Moon, ShieldCheck, Sun } from 'lucide-react';
import type { PresetSample } from '../types/explain';

interface HeaderProps {
  presets: PresetSample[];
  activePresetId: string | null;
  onSelectPreset: (presetId: string) => void;
  onOpenInput: () => void;
  onExportMarkdown: () => void;
  theme: 'dark' | 'light';
  onToggleTheme: () => void;
}

export function Header({
  presets,
  activePresetId,
  onSelectPreset,
  onOpenInput,
  onExportMarkdown,
  theme,
  onToggleTheme,
}: HeaderProps) {
  return (
    <header className="app-header">
      <div className="brand-group">
        <div className="brand-logo" aria-hidden="true">
          <Flame size={20} strokeWidth={2.2} />
        </div>
        <div className="brand-text">
          <div className="brand-title-row">
            <h1 className="brand-title">sql-explain-visualizer</h1>
            <span className="privacy-pill" title="所有解析与诊断均在浏览器本地完成，零数据上传">
              <ShieldCheck size={12} />
              PG18 · 零上传纯前端
            </span>
          </div>
          <span className="brand-sub">
            EXPLAIN (ANALYZE, BUFFERS, FORMAT JSON) 火焰图 · 热点树 · 索引顾问
          </span>
        </div>
      </div>

      <div className="header-actions">
        <div className="preset-select-wrap">
          <select
            aria-label="选择示例执行计划"
            className="preset-select"
            value={activePresetId ?? 'custom'}
            onChange={(e) => {
              if (e.target.value !== 'custom') {
                onSelectPreset(e.target.value);
              }
            }}
          >
            {activePresetId === null && <option value="custom">自定义执行计划</option>}
            {presets.map((p) => (
              <option key={p.id} value={p.id}>
                示例：{p.shortTitle}
              </option>
            ))}
          </select>
          <ChevronDown size={14} className="preset-chevron" />
        </div>

        <button className="btn btn-primary" onClick={onOpenInput}>
          <ClipboardPaste size={14} />
          粘贴 EXPLAIN
        </button>

        <button className="btn" onClick={onExportMarkdown} title="导出 Markdown 诊断报告">
          <Download size={14} />
          导出报告
        </button>

        <button
          className="btn btn-icon"
          onClick={onToggleTheme}
          title={theme === 'dark' ? '切换浅色主题' : '切换深色主题'}
          aria-label="切换主题"
        >
          {theme === 'dark' ? <Sun size={15} /> : <Moon size={15} />}
        </button>
      </div>
    </header>
  );
}
