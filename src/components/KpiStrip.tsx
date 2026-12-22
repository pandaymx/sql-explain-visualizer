import { AlertTriangle, Clock, Cpu, Database, Flame, Sparkles } from 'lucide-react';
import type { DiagnosticFinding, PlanSummary } from '../types/explain';
import { formatBias, formatBlocks, formatCost, formatMs, formatPercent } from '../utils/format';

interface KpiStripProps {
  summary: PlanSummary;
  findings: DiagnosticFinding[];
  onJumpToNode: (nodeId: string) => void;
  onOpenAdvisor: () => void;
  onOpenBuffers: () => void;
}

export function KpiStrip({
  summary,
  findings,
  onJumpToNode,
  onOpenAdvisor,
  onOpenBuffers,
}: KpiStripProps) {
  const criticalCount = findings.filter((f) => f.severity === 'critical').length;
  const hitRatio = summary.totalBuffers.hitRatio;
  const hitClass = !summary.hasBuffers
    ? ''
    : hitRatio >= 98
      ? 'ok'
      : hitRatio >= 90
        ? 'warn'
        : 'critical';

  const biasClass = !summary.worstBias
    ? 'ok'
    : summary.worstBias.bias.severity === 'critical'
      ? 'critical'
      : 'warn';

  const topHotspot = summary.topHotspots[0];

  const timeParts: string[] = [];
  if (summary.planningTimeMs > 0) timeParts.push(`Planning ${formatMs(summary.planningTimeMs)}`);
  if (summary.jit) timeParts.push(`JIT ${formatMs(summary.jit.totalTimeMs)}`);
  if (summary.hasAnalyze) timeParts.push(`Cost ${formatCost(summary.totalCost)}`);

  return (
    <section className="kpi-strip" aria-label="核心性能指标">
      <div className="kpi-card">
        <div className="kpi-label">
          <span>{summary.hasAnalyze ? '执行总耗时' : '规划总 Cost（无 ANALYZE）'}</span>
          <Clock size={14} color="var(--accent-sky)" />
        </div>
        <div className="kpi-value accent">
          {summary.hasAnalyze ? formatMs(summary.executionTimeMs) : formatCost(summary.totalCost)}
        </div>
        <div className="kpi-sub mono">
          {timeParts.length > 0 ? timeParts.join(' · ') : '未包含计时信息'}
        </div>
      </div>

      <div
        className={`kpi-card clickable ${hitClass === 'critical' ? 'sev-critical' : hitClass === 'warn' ? 'sev-warning' : summary.hasBuffers ? 'sev-ok' : ''}`}
        onClick={onOpenBuffers}
        title="点击查看 Buffer 与 I/O 详情"
      >
        <div className="kpi-label">
          <span>Buffer 缓存命中率</span>
          <Database
            size={14}
            color={
              hitClass === 'critical'
                ? 'var(--accent-rose)'
                : hitClass === 'warn'
                  ? 'var(--accent-amber)'
                  : 'var(--accent-emerald)'
            }
          />
        </div>
        <div className={`kpi-value ${hitClass}`}>
          {summary.hasBuffers ? formatPercent(hitRatio) : '—'}
        </div>
        <div className="kpi-sub mono">
          {summary.hasBuffers
            ? `Read ${formatBlocks(summary.totalBuffers.sharedRead)} · Temp ${formatBlocks(summary.totalBuffers.tempWritten, false)}`
            : '请使用 EXPLAIN (ANALYZE, BUFFERS)'}
        </div>
      </div>

      <div
        className={`kpi-card ${summary.worstBias ? 'clickable' : ''} ${biasClass === 'critical' ? 'sev-critical' : biasClass === 'warn' ? 'sev-warning' : 'sev-ok'}`}
        onClick={() => summary.worstBias && onJumpToNode(summary.worstBias.node.id)}
        title={summary.worstBias ? '点击定位估算偏差最大节点' : '估算误差均在合理范围内'}
      >
        <div className="kpi-label">
          <span>最大行数估算偏差</span>
          <AlertTriangle
            size={14}
            color={
              biasClass === 'critical'
                ? 'var(--accent-rose)'
                : biasClass === 'warn'
                  ? 'var(--accent-amber)'
                  : 'var(--accent-emerald)'
            }
          />
        </div>
        <div className={`kpi-value ${biasClass}`}>
          {summary.worstBias ? formatBias(summary.worstBias.bias) : '精准'}
        </div>
        <div className="kpi-sub">
          {summary.worstBias ? summary.worstBias.node.displayLabel : '未检测到显著偏差（≥ 2×）'}
        </div>
      </div>

      <div
        className={`kpi-card clickable ${criticalCount > 0 ? 'sev-critical' : findings.length > 0 ? 'sev-warning' : 'sev-ok'}`}
        onClick={onOpenAdvisor}
        title="点击查看优化建议与 SQL 脚本"
      >
        <div className="kpi-label">
          <span>调优与索引建议</span>
          <Sparkles
            size={14}
            color={criticalCount > 0 ? 'var(--accent-rose)' : 'var(--accent-sky)'}
          />
        </div>
        <div
          className={`kpi-value ${criticalCount > 0 ? 'critical' : findings.length > 0 ? 'warn' : 'ok'}`}
        >
          {findings.length} 项
        </div>
        <div className="kpi-sub mono">
          {criticalCount > 0
            ? `含 ${criticalCount} 项高危 · ${summary.diskSpillNodes.length} 个磁盘溢出`
            : `${summary.seqScanCount} 个全表扫描 · ${summary.diskSpillNodes.length} 个磁盘溢出`}
        </div>
      </div>

      <div
        className={`kpi-card ${topHotspot ? 'clickable' : ''}`}
        onClick={() => topHotspot && onJumpToNode(topHotspot.id)}
        title={topHotspot ? '点击定位头号热点算子' : undefined}
      >
        <div className="kpi-label">
          <span>头号独占耗时热点</span>
          {topHotspot?.category === 'parallel' ? (
            <Cpu size={14} color="var(--accent-indigo)" />
          ) : (
            <Flame size={14} color="var(--accent-amber)" />
          )}
        </div>
        <div className="kpi-value" style={{ fontSize: 16 }}>
          {topHotspot ? topHotspot.nodeType : '—'}
        </div>
        <div className="kpi-sub mono">
          {topHotspot
            ? `${topHotspot.relationName ?? topHotspot.indexName ?? '无目标表'} · ${formatPercent(topHotspot.exclusiveTimePct)} (${summary.hasAnalyze ? formatMs(topHotspot.exclusiveTimeMs) : formatCost(topHotspot.exclusiveCost)})`
            : '—'}
        </div>
      </div>
    </section>
  );
}
