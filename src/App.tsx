import { useEffect, useMemo, useState } from 'react';
import {
  Check,
  Code2,
  Copy,
  Database,
  Flame,
  GitCompareArrows,
  Info,
  ListTree,
  Sparkles,
  Upload,
  X,
} from 'lucide-react';
import { Header } from './components/Header';
import { KpiStrip } from './components/KpiStrip';
import { FlameGraphView } from './components/FlameGraphView';
import { PlanTreeView } from './components/PlanTreeView';
import { NodeInspector } from './components/NodeInspector';
import { BufferAnalysisView } from './components/BufferAnalysisView';
import { AdvisorView } from './components/AdvisorView';
import { CompareView } from './components/CompareView';
import { InputModal } from './components/InputModal';
import { parseExplainPlan } from './core/parser';
import { analyzePlan, generateMarkdownReport } from './core/advisor';
import { PRESET_SAMPLES } from './presets/samples';
import { formatCost, formatMs, formatPercent } from './utils/format';
import type { PlanSummary } from './types/explain';

type TabKey = 'flame' | 'tree' | 'buffers' | 'advisor' | 'compare';

export function App() {
  const defaultPreset = PRESET_SAMPLES[0];
  const [theme, setTheme] = useState<'dark' | 'light'>('dark');
  const [activePresetId, setActivePresetId] = useState<string | null>(defaultPreset.id);
  const [rawJson, setRawJson] = useState(defaultPreset.explainJson);
  const [rawSql, setRawSql] = useState(defaultPreset.sql);
  const [summary, setSummary] = useState<PlanSummary>(() =>
    parseExplainPlan(defaultPreset.explainJson),
  );
  const [activeTab, setActiveTab] = useState<TabKey>('flame');
  const [selectedNodeId, setSelectedNodeId] = useState<string | null>(null);
  const [inputOpen, setInputOpen] = useState(false);
  const [showHint, setShowHint] = useState(true);
  const [globalDrag, setGlobalDrag] = useState(false);
  const [copiedSql, setCopiedSql] = useState(false);

  const findings = useMemo(() => analyzePlan(summary, rawSql), [summary, rawSql]);

  const selectedNode = useMemo(() => {
    if (!selectedNodeId) return summary.topHotspots[0] ?? summary.root;
    return summary.allNodes.find((n) => n.id === selectedNodeId) ?? summary.root;
  }, [summary, selectedNodeId]);

  useEffect(() => {
    document.documentElement.setAttribute('data-theme', theme);
  }, [theme]);

  const loadPlan = (json: string, sql: string, presetId: string | null): string | null => {
    try {
      const parsed = parseExplainPlan(json);
      setRawJson(json);
      setRawSql(sql);
      setActivePresetId(presetId);
      setSummary(parsed);
      setSelectedNodeId(parsed.topHotspots[0]?.id ?? parsed.root.id);
      if (presetId === null) {
        setShowHint(false);
      }
      return null;
    } catch (err) {
      return err instanceof Error ? err.message : String(err);
    }
  };

  const handleSelectPreset = (presetId: string) => {
    const preset = PRESET_SAMPLES.find((p) => p.id === presetId);
    if (!preset) return;
    loadPlan(preset.explainJson, preset.sql, preset.id);
  };

  const handleJumpToNode = (nodeId: string) => {
    setSelectedNodeId(nodeId);
    if (activeTab === 'advisor' || activeTab === 'buffers' || activeTab === 'compare') {
      setActiveTab('tree');
    }
  };

  const handleExportMarkdown = () => {
    const md = generateMarkdownReport(summary, findings, rawSql);
    const blob = new Blob([md], { type: 'text/markdown;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'pg18-explain-report.md';
    a.click();
    URL.revokeObjectURL(url);
  };

  const criticalCount = findings.filter((f) => f.severity === 'critical').length;
  const activePreset = PRESET_SAMPLES.find((p) => p.id === activePresetId);
  const showInspector = activeTab === 'flame' || activeTab === 'tree';

  return (
    <div
      className="app-shell"
      onDragOver={(e) => {
        if (e.dataTransfer.types.includes('Files')) {
          e.preventDefault();
          setGlobalDrag(true);
        }
      }}
      onDragLeave={(e) => {
        if (e.currentTarget.contains(e.relatedTarget as Node)) return;
        setGlobalDrag(false);
      }}
      onDrop={(e) => {
        e.preventDefault();
        setGlobalDrag(false);
        const file = e.dataTransfer.files[0];
        if (!file) return;
        void file.text().then((text) => {
          const err = loadPlan(text, '', null);
          if (err) {
            setRawJson(text);
            setInputOpen(true);
          }
        });
      }}
    >
      <Header
        presets={PRESET_SAMPLES}
        activePresetId={activePresetId}
        onSelectPreset={handleSelectPreset}
        onOpenInput={() => setInputOpen(true)}
        onExportMarkdown={handleExportMarkdown}
        theme={theme}
        onToggleTheme={() => setTheme((t) => (t === 'dark' ? 'light' : 'dark'))}
      />

      {showHint && activePreset && (
        <div className="hint-banner">
          <div className="hint-banner-left">
            <Info size={14} color="var(--accent-sky)" style={{ flexShrink: 0 }} />
            <span>
              当前预览示例：<strong>{activePreset.title}</strong> — 也可随时粘贴自己的{' '}
              <code className="mono">EXPLAIN (ANALYZE, BUFFERS, FORMAT JSON)</code> 或拖入{' '}
              <code className="mono">.json</code> 文件。
            </span>
          </div>
          <div className="hint-banner-actions">
            <button className="btn btn-sm" onClick={() => setActiveTab('compare')}>
              <GitCompareArrows size={12} />
              查看加索引前后对比
            </button>
            <button
              className="btn btn-icon btn-sm btn-ghost"
              onClick={() => setShowHint(false)}
              aria-label="隐藏提示"
            >
              <X size={13} />
            </button>
          </div>
        </div>
      )}

      <main className="app-main">
        <KpiStrip
          summary={summary}
          findings={findings}
          onJumpToNode={handleJumpToNode}
          onOpenAdvisor={() => setActiveTab('advisor')}
          onOpenBuffers={() => setActiveTab('buffers')}
        />

        <div className="workspace-tabs">
          <nav className="tab-list" aria-label="分析视图">
            <button
              className={`tab-btn ${activeTab === 'flame' ? 'active' : ''}`}
              onClick={() => setActiveTab('flame')}
            >
              <Flame size={15} />
              火焰图 &amp; 热点
            </button>
            <button
              className={`tab-btn ${activeTab === 'tree' ? 'active' : ''}`}
              onClick={() => setActiveTab('tree')}
            >
              <ListTree size={15} />
              执行树 / 排行表
            </button>
            <button
              className={`tab-btn ${activeTab === 'buffers' ? 'active' : ''}`}
              onClick={() => setActiveTab('buffers')}
            >
              <Database size={15} />
              Buffer &amp; I/O
            </button>
            <button
              className={`tab-btn ${activeTab === 'advisor' ? 'active' : ''}`}
              onClick={() => setActiveTab('advisor')}
            >
              <Sparkles size={15} />
              索引与调优顾问
              {findings.length > 0 && (
                <span className={`tab-count ${criticalCount > 0 ? 'critical' : 'warning'}`}>
                  {findings.length}
                </span>
              )}
            </button>
            <button
              className={`tab-btn ${activeTab === 'compare' ? 'active' : ''}`}
              onClick={() => setActiveTab('compare')}
            >
              <GitCompareArrows size={15} />
              优化前后对比
            </button>
          </nav>
        </div>

        <div className={`workspace-grid ${showInspector ? '' : 'full-width'}`}>
          <div>
            {activeTab === 'flame' && (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
                <FlameGraphView
                  summary={summary}
                  selectedNodeId={selectedNode?.id ?? null}
                  onSelectNode={(id) => setSelectedNodeId(id)}
                />

                <div className="panel">
                  <div className="panel-header">
                    <div className="panel-title">
                      <Flame size={14} color="var(--accent-amber)" />
                      Top 热点算子速览
                    </div>
                    <button className="btn btn-sm btn-ghost" onClick={() => setActiveTab('tree')}>
                      查看完整执行树 / 排行表 →
                    </button>
                  </div>
                  <div className="tree-list">
                    {summary.topHotspots.slice(0, 4).map((node) => (
                      <div
                        key={node.id}
                        className={`tree-row ${node.id === selectedNode?.id ? 'selected' : ''}`}
                        style={{ gridTemplateColumns: 'minmax(200px, 1fr) 120px 90px' }}
                        onClick={() => setSelectedNodeId(node.id)}
                      >
                        <div className="tree-node-text">
                          <div className="tree-node-title">
                            <span>{node.displayLabel}</span>
                            {node.badges.slice(0, 3).map((b) => (
                              <span key={b.id} className={`badge ${b.severity}`} title={b.tooltip}>
                                {b.label}
                              </span>
                            ))}
                          </div>
                        </div>
                        <div className="time-bar-cell">
                          <div className="mini-bar-track">
                            <div
                              className="mini-bar-fill"
                              style={{
                                width: `${Math.max(2, node.exclusiveTimePct)}%`,
                                background:
                                  node.exclusiveTimePct >= 35
                                    ? 'var(--accent-rose)'
                                    : node.exclusiveTimePct >= 15
                                      ? 'var(--accent-amber)'
                                      : node.exclusiveTimePct >= 5
                                        ? 'var(--accent-sky)'
                                        : 'var(--accent-emerald)',
                              }}
                            />
                          </div>
                        </div>
                        <div className="num-cell">
                          <div style={{ fontWeight: 600 }}>
                            {summary.hasAnalyze
                              ? formatMs(node.exclusiveTimeMs)
                              : formatCost(node.exclusiveCost)}
                          </div>
                          <div style={{ fontSize: 10.5, color: 'var(--text-muted)' }}>
                            {formatPercent(node.exclusiveTimePct)}
                          </div>
                        </div>
                      </div>
                    ))}
                  </div>
                </div>

                {rawSql.trim() && (
                  <div className="panel">
                    <div className="panel-header">
                      <div className="panel-title">
                        <Code2 size={14} color="var(--accent-sky)" />
                        当前分析 SQL
                      </div>
                      <button
                        className="btn btn-sm"
                        onClick={async () => {
                          try {
                            await navigator.clipboard.writeText(rawSql.trim());
                            setCopiedSql(true);
                            setTimeout(() => setCopiedSql(false), 1600);
                          } catch {
                            // ignore
                          }
                        }}
                      >
                        {copiedSql ? <Check size={12} /> : <Copy size={12} />}
                        {copiedSql ? '已复制' : '复制 SQL'}
                      </button>
                    </div>
                    <div className="panel-body">
                      <pre className="code-block">{rawSql.trim()}</pre>
                    </div>
                  </div>
                )}
              </div>
            )}
            {activeTab === 'tree' && (
              <PlanTreeView
                summary={summary}
                selectedNodeId={selectedNode?.id ?? null}
                onSelectNode={(id) => setSelectedNodeId(id)}
              />
            )}
            {activeTab === 'buffers' && (
              <BufferAnalysisView
                summary={summary}
                onSelectNode={(id) => {
                  setSelectedNodeId(id);
                  setActiveTab('tree');
                }}
              />
            )}
            {activeTab === 'advisor' && (
              <AdvisorView findings={findings} onJumpToNode={handleJumpToNode} />
            )}
            {activeTab === 'compare' && <CompareView currentRawJson={rawJson} />}
          </div>

          {showInspector && (
            <NodeInspector
              node={selectedNode}
              summary={summary}
              findings={findings}
              onOpenAdvisor={() => setActiveTab('advisor')}
            />
          )}
        </div>
      </main>

      <InputModal
        open={inputOpen}
        initialJson={rawJson}
        initialSql={rawSql}
        onClose={() => setInputOpen(false)}
        onAnalyze={(json, sql) => loadPlan(json, sql, null)}
      />

      {globalDrag && (
        <div className="drag-overlay">
          <div className="drag-overlay-box">
            <Upload size={36} color="var(--accent-sky)" />
            <div style={{ fontSize: 16, fontWeight: 700 }}>释放以在本地解析 EXPLAIN JSON</div>
            <div style={{ fontSize: 12.5, color: 'var(--text-muted)' }}>
              全程浏览器内存处理，零上传
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
export default App;
