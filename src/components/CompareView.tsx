import { useState } from 'react';
import {
  AlertCircle,
  ArrowRight,
  GitCompareArrows,
  Play,
  Sparkles,
  TrendingDown,
  TrendingUp,
} from 'lucide-react';
import { parseExplainPlan } from '../core/parser';
import { comparePlans } from '../core/compare';
import { PRESET_SAMPLES } from '../presets/samples';
import type { MetricDelta, PlanComparison } from '../types/explain';
import { formatBlocks, formatMs, formatNumber, formatPercent } from '../utils/format';

interface CompareViewProps {
  currentRawJson: string;
}

function DeltaCard({
  label,
  beforeText,
  afterText,
  delta,
}: {
  label: string;
  beforeText: string;
  afterText: string;
  delta: MetricDelta;
}) {
  const pctStr =
    Math.abs(delta.pctDelta) < 0.05
      ? '0.0%'
      : `${delta.pctDelta > 0 ? '+' : ''}${delta.pctDelta.toFixed(1)}%`;

  return (
    <div className="telemetry-card">
      <div className="telemetry-card-label">{label}</div>
      <div
        style={{ display: 'flex', alignItems: 'center', gap: 6, marginTop: 4, flexWrap: 'wrap' }}
      >
        <span
          className="mono"
          style={{
            fontSize: 12,
            color: 'var(--text-muted)',
            textDecoration:
              delta.improved && Math.abs(delta.pctDelta) >= 5 ? 'line-through' : undefined,
          }}
        >
          {beforeText}
        </span>
        <ArrowRight size={12} color="var(--text-muted)" />
        <span
          className="mono"
          style={{
            fontSize: 15,
            fontWeight: 700,
            color: delta.improved ? 'var(--accent-emerald)' : 'var(--accent-rose)',
          }}
        >
          {afterText}
        </span>
      </div>
      <div
        className="mono"
        style={{
          fontSize: 11,
          marginTop: 4,
          color: delta.improved ? 'var(--accent-emerald)' : 'var(--accent-rose)',
          display: 'inline-flex',
          alignItems: 'center',
          gap: 3,
        }}
      >
        {delta.improved ? <TrendingDown size={11} /> : <TrendingUp size={11} />}
        {pctStr}
      </div>
    </div>
  );
}

export function CompareView({ currentRawJson }: CompareViewProps) {
  const sampleWithAfter = PRESET_SAMPLES.find((p) => Boolean(p.afterExplainJson))!;
  const [beforeText, setBeforeText] = useState(currentRawJson || sampleWithAfter.explainJson);
  const [afterText, setAfterText] = useState(sampleWithAfter.afterExplainJson ?? '');
  const [error, setError] = useState<string | null>(null);
  const [comparison, setComparison] = useState<PlanComparison | null>(() => {
    try {
      const b = parseExplainPlan(currentRawJson || sampleWithAfter.explainJson);
      const a = parseExplainPlan(sampleWithAfter.afterExplainJson ?? '');
      return comparePlans(b, a);
    } catch {
      return null;
    }
  });

  const handleRunCompare = () => {
    try {
      const b = parseExplainPlan(beforeText);
      const a = parseExplainPlan(afterText);
      setComparison(comparePlans(b, a));
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  };

  const handleLoadDemo = () => {
    setBeforeText(sampleWithAfter.explainJson);
    setAfterText(sampleWithAfter.afterExplainJson ?? '');
    const b = parseExplainPlan(sampleWithAfter.explainJson);
    const a = parseExplainPlan(sampleWithAfter.afterExplainJson ?? '');
    setComparison(comparePlans(b, a));
    setError(null);
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
      <div className="panel">
        <div className="panel-header">
          <div className="panel-title">
            <GitCompareArrows size={15} color="var(--accent-sky)" />
            Before / After 执行计划对比
          </div>
          <div style={{ display: 'flex', gap: 8 }}>
            <button className="btn btn-sm" onClick={handleLoadDemo}>
              <Sparkles size={12} />
              加载示例对比（加索引前后）
            </button>
            <button className="btn btn-sm btn-primary" onClick={handleRunCompare}>
              <Play size={12} />
              执行对比
            </button>
          </div>
        </div>

        <div className="panel-body" style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
          <div className="compare-inputs">
            <div>
              <label style={{ display: 'block', fontSize: 12, fontWeight: 600, marginBottom: 6 }}>
                优化前（Before EXPLAIN JSON）
              </label>
              <textarea
                className="compare-textarea"
                value={beforeText}
                onChange={(e) => setBeforeText(e.target.value)}
                spellCheck={false}
              />
            </div>
            <div>
              <label style={{ display: 'block', fontSize: 12, fontWeight: 600, marginBottom: 6 }}>
                优化后（After EXPLAIN JSON）
              </label>
              <textarea
                className="compare-textarea"
                value={afterText}
                onChange={(e) => setAfterText(e.target.value)}
                spellCheck={false}
              />
            </div>
          </div>

          {error && (
            <div className="error-banner" role="alert">
              <AlertCircle size={15} style={{ flexShrink: 0, marginTop: 2 }} />
              <span>{error}</span>
            </div>
          )}
        </div>
      </div>

      {comparison && (
        <>
          <div className={`verdict-banner ${comparison.verdict}`}>
            <div>
              <div style={{ fontWeight: 700, fontSize: 16 }}>{comparison.verdictTitle}</div>
              <div style={{ fontSize: 12.5, color: 'var(--text-secondary)', marginTop: 3 }}>
                {comparison.verdictSummary}
              </div>
            </div>
            <span
              className={`badge ${comparison.verdict === 'improved' ? 'ok' : comparison.verdict === 'regressed' ? 'critical' : 'warning'}`}
              style={{ fontSize: 13, padding: '5px 12px' }}
            >
              {comparison.speedupFactor >= 1
                ? `${comparison.speedupFactor >= 100 ? Math.round(comparison.speedupFactor) : comparison.speedupFactor.toFixed(1)}× FASTER`
                : `${(1 / Math.max(0.001, comparison.speedupFactor)).toFixed(1)}× SLOWER`}
            </span>
          </div>

          <div className="delta-grid">
            <DeltaCard
              label="执行耗时 (Execution Time)"
              beforeText={formatMs(comparison.executionTime.before)}
              afterText={formatMs(comparison.executionTime.after)}
              delta={comparison.executionTime}
            />
            <DeltaCard
              label="总共享块数 (Hit + Read)"
              beforeText={formatNumber(comparison.sharedTotal.before)}
              afterText={formatNumber(comparison.sharedTotal.after)}
              delta={comparison.sharedTotal}
            />
            <DeltaCard
              label="物理磁盘读 (Shared Read)"
              beforeText={formatBlocks(comparison.sharedRead.before, false)}
              afterText={formatBlocks(comparison.sharedRead.after, false)}
              delta={comparison.sharedRead}
            />
            <DeltaCard
              label="Buffer 命中率"
              beforeText={formatPercent(comparison.hitRatio.before)}
              afterText={formatPercent(comparison.hitRatio.after)}
              delta={comparison.hitRatio}
            />
            <DeltaCard
              label="Temp 溢写块数"
              beforeText={formatNumber(comparison.tempSpill.before)}
              afterText={formatNumber(comparison.tempSpill.after)}
              delta={comparison.tempSpill}
            />
            <DeltaCard
              label="Seq Scan 数量"
              beforeText={String(comparison.seqScanCount.before)}
              afterText={String(comparison.seqScanCount.after)}
              delta={comparison.seqScanCount}
            />
          </div>

          <div className="compare-inputs">
            <div className="panel">
              <div className="panel-header">
                <div className="panel-title">Before Top 热点算子</div>
              </div>
              <div className="data-table-wrap">
                <table className="data-table">
                  <thead>
                    <tr>
                      <th>算子</th>
                      <th className="right">独占耗时</th>
                      <th className="right">占比</th>
                    </tr>
                  </thead>
                  <tbody>
                    {comparison.before.topHotspots.slice(0, 5).map((n) => (
                      <tr key={n.id}>
                        <td className="mono">{n.displayLabel}</td>
                        <td className="right mono">{formatMs(n.exclusiveTimeMs)}</td>
                        <td className="right mono">{formatPercent(n.exclusiveTimePct)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>

            <div className="panel">
              <div className="panel-header">
                <div className="panel-title">After Top 热点算子</div>
              </div>
              <div className="data-table-wrap">
                <table className="data-table">
                  <thead>
                    <tr>
                      <th>算子</th>
                      <th className="right">独占耗时</th>
                      <th className="right">占比</th>
                    </tr>
                  </thead>
                  <tbody>
                    {comparison.after.topHotspots.slice(0, 5).map((n) => (
                      <tr key={n.id}>
                        <td className="mono">{n.displayLabel}</td>
                        <td className="right mono">{formatMs(n.exclusiveTimeMs)}</td>
                        <td className="right mono">{formatPercent(n.exclusiveTimePct)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          </div>
        </>
      )}
    </div>
  );
}
