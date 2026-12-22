import { Check, Copy, Info, Sparkles } from 'lucide-react';
import { useState } from 'react';
import type { DiagnosticFinding, PlanNode, PlanSummary } from '../types/explain';
import {
  formatBias,
  formatBlocks,
  formatBytes,
  formatCost,
  formatKb,
  formatMs,
  formatNumber,
  formatPercent,
} from '../utils/format';

interface NodeInspectorProps {
  node: PlanNode | null;
  summary: PlanSummary;
  findings: DiagnosticFinding[];
  onOpenAdvisor: () => void;
}

export function NodeInspector({ node, summary, findings, onOpenAdvisor }: NodeInspectorProps) {
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  if (!node) {
    return (
      <aside className="panel inspector-panel">
        <div className="panel-header">
          <div className="panel-title">
            <Info size={14} />
            算子详情检查器
          </div>
        </div>
        <div
          className="inspector-body"
          style={{ color: 'var(--text-muted)', textAlign: 'center', padding: 36 }}
        >
          点击左侧火焰图或执行树中的任意算子，在此查看完整指标、谓词与诊断建议。
        </div>
      </aside>
    );
  }

  const relatedFindings = findings.filter((f) => f.nodeId === node.id);

  const handleCopy = async (text: string, key: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedKey(key);
      setTimeout(() => setCopiedKey(null), 1500);
    } catch {
      // ignore
    }
  };

  return (
    <aside className="panel inspector-panel" aria-label="节点详情">
      <div className="panel-header">
        <div className="panel-title" style={{ minWidth: 0 }}>
          <span
            className="mono"
            style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}
          >
            {node.displayLabel}
          </span>
        </div>
      </div>

      <div className="inspector-body">
        {node.badges.length > 0 && (
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 5 }}>
            {node.badges.map((b) => (
              <span key={b.id} className={`badge ${b.severity}`} title={b.tooltip}>
                {b.label}
              </span>
            ))}
          </div>
        )}

        <div className="inspector-section">
          <div className="inspector-section-title">耗时与成本</div>
          <div className="kv-grid">
            <div className="kv-box">
              <div className="kv-key">独占耗时</div>
              <div className="kv-val">
                {summary.hasAnalyze
                  ? formatMs(node.exclusiveTimeMs)
                  : formatCost(node.exclusiveCost)}
              </div>
            </div>
            <div className="kv-box">
              <div className="kv-key">占比 / 包含</div>
              <div className="kv-val">
                {formatPercent(node.exclusiveTimePct)}
                <span style={{ fontSize: 10.5, color: 'var(--text-muted)', marginLeft: 4 }}>
                  {summary.hasAnalyze ? formatMs(node.inclusiveTimeMs) : ''}
                </span>
              </div>
            </div>
            <div className="kv-box">
              <div className="kv-key">Cost (起..总)</div>
              <div className="kv-val" style={{ fontSize: 11.5 }}>
                {formatCost(node.startupCost)} .. {formatCost(node.totalCost)}
              </div>
            </div>
            <div className="kv-box">
              <div className="kv-key">Loops</div>
              <div className="kv-val">{formatNumber(node.actualLoops)}</div>
            </div>
          </div>
        </div>

        <div className="inspector-section">
          <div className="inspector-section-title">
            <span>行数与优化器估算</span>
            <span
              style={{
                color:
                  node.estimationBias.severity === 'critical'
                    ? 'var(--accent-rose)'
                    : node.estimationBias.severity === 'warn'
                      ? 'var(--accent-amber)'
                      : 'var(--accent-emerald)',
                fontFamily: 'var(--font-mono)',
              }}
            >
              {formatBias(node.estimationBias)}
            </span>
          </div>
          <div className="kv-grid">
            <div className="kv-box">
              <div className="kv-key">规划估算 (总)</div>
              <div className="kv-val">{formatNumber(node.estimationBias.planned)}</div>
            </div>
            <div className="kv-box">
              <div className="kv-key">实际返回 (总)</div>
              <div className="kv-val">{formatNumber(node.actualTotalRows)}</div>
            </div>
            {node.rowsRemovedByFilter > 0 && (
              <div className="kv-box">
                <div className="kv-key">Filter 丢弃</div>
                <div className="kv-val" style={{ color: 'var(--accent-amber)' }}>
                  {formatNumber(node.rowsRemovedByFilter)}
                </div>
              </div>
            )}
            {node.rowsRemovedByIndexRecheck > 0 && (
              <div className="kv-box">
                <div className="kv-key">Recheck 丢弃</div>
                <div className="kv-val" style={{ color: 'var(--accent-amber)' }}>
                  {formatNumber(node.rowsRemovedByIndexRecheck)}
                </div>
              </div>
            )}
            {node.rowsRemovedByJoinFilter > 0 && (
              <div className="kv-box">
                <div className="kv-key">Join Filter 丢弃</div>
                <div className="kv-val" style={{ color: 'var(--accent-amber)' }}>
                  {formatNumber(node.rowsRemovedByJoinFilter)}
                </div>
              </div>
            )}
          </div>
        </div>

        {summary.hasBuffers && (
          <div className="inspector-section">
            <div className="inspector-section-title">
              <span>Buffers（独占 / 包含）</span>
              <span className="mono">{formatPercent(node.exclusiveBuffers.hitRatio)}</span>
            </div>
            <div className="kv-grid">
              <div className="kv-box">
                <div className="kv-key">Shared Hit</div>
                <div className="kv-val" style={{ color: 'var(--accent-emerald)', fontSize: 12 }}>
                  {formatBlocks(node.exclusiveBuffers.sharedHit, false)} /{' '}
                  {formatBlocks(node.inclusiveBuffers.sharedHit, false)}
                </div>
              </div>
              <div className="kv-box">
                <div className="kv-key">Shared Read</div>
                <div
                  className="kv-val"
                  style={{
                    color: node.exclusiveBuffers.sharedRead > 0 ? 'var(--accent-rose)' : undefined,
                    fontSize: 12,
                  }}
                >
                  {formatBlocks(node.exclusiveBuffers.sharedRead, false)} /{' '}
                  {formatBlocks(node.inclusiveBuffers.sharedRead, false)}
                </div>
              </div>
              <div className="kv-box">
                <div className="kv-key">Temp Read</div>
                <div className="kv-val" style={{ fontSize: 12 }}>
                  {formatBlocks(node.exclusiveBuffers.tempRead)}
                </div>
              </div>
              <div className="kv-box">
                <div className="kv-key">Temp Written</div>
                <div
                  className="kv-val"
                  style={{
                    color: node.exclusiveBuffers.tempWritten > 0 ? 'var(--accent-rose)' : undefined,
                    fontSize: 12,
                  }}
                >
                  {formatBlocks(node.exclusiveBuffers.tempWritten)}
                </div>
              </div>
            </div>
          </div>
        )}

        {(node.indexSearches !== undefined ||
          node.heapFetches !== undefined ||
          node.lossyHeapBlocks !== undefined ||
          node.ioReadTimeMs > 0 ||
          node.walBytes > 0 ||
          node.sortMethod ||
          node.hashBatches !== undefined ||
          node.workersPlanned !== undefined ||
          node.memoize) && (
          <div className="inspector-section">
            <div className="inspector-section-title">PG18 执行与资源遥测</div>
            <div className="kv-grid">
              {node.indexSearches !== undefined && (
                <div className="kv-box">
                  <div className="kv-key">Index Searches (PG18)</div>
                  <div className="kv-val">{formatNumber(node.indexSearches)}</div>
                </div>
              )}
              {node.heapFetches !== undefined && (
                <div className="kv-box">
                  <div className="kv-key">Heap Fetches</div>
                  <div
                    className="kv-val"
                    style={{ color: node.heapFetches > 100 ? 'var(--accent-amber)' : undefined }}
                  >
                    {formatNumber(node.heapFetches)}
                  </div>
                </div>
              )}
              {node.exactHeapBlocks !== undefined && (
                <div className="kv-box">
                  <div className="kv-key">Exact / Lossy Blocks</div>
                  <div className="kv-val" style={{ fontSize: 12 }}>
                    {formatNumber(node.exactHeapBlocks)} /{' '}
                    <span
                      style={{
                        color: (node.lossyHeapBlocks ?? 0) > 0 ? 'var(--accent-rose)' : undefined,
                      }}
                    >
                      {formatNumber(node.lossyHeapBlocks ?? 0)}
                    </span>
                  </div>
                </div>
              )}
              {node.sortMethod && (
                <div className="kv-box">
                  <div className="kv-key">Sort Method</div>
                  <div className="kv-val" style={{ fontSize: 11.5 }}>
                    {node.sortMethod}
                    <div
                      style={{
                        fontSize: 10.5,
                        color:
                          node.sortSpaceType === 'Disk'
                            ? 'var(--accent-rose)'
                            : 'var(--text-muted)',
                      }}
                    >
                      {node.sortSpaceType} · {formatKb(node.sortSpaceUsedKb ?? 0)}
                    </div>
                  </div>
                </div>
              )}
              {node.hashBatches !== undefined && (
                <div className="kv-box">
                  <div className="kv-key">Hash Batches / 内存</div>
                  <div className="kv-val" style={{ fontSize: 11.5 }}>
                    {node.hashBatches} / {formatKb(node.peakMemoryKb ?? 0)}
                  </div>
                </div>
              )}
              {node.ioReadTimeMs > 0 && (
                <div className="kv-box">
                  <div className="kv-key">I/O Read (独占 / 包含)</div>
                  <div className="kv-val" style={{ fontSize: 12 }}>
                    {formatMs(node.exclusiveIoReadTimeMs)} / {formatMs(node.ioReadTimeMs)}
                  </div>
                </div>
              )}
              {node.walBytes > 0 && (
                <div className="kv-box">
                  <div className="kv-key">WAL Bytes</div>
                  <div className="kv-val">{formatBytes(node.walBytes)}</div>
                </div>
              )}
              {node.workersPlanned !== undefined && (
                <div className="kv-box">
                  <div className="kv-key">Workers 启动 / 计划</div>
                  <div className="kv-val">
                    {node.workersLaunched ?? 0} / {node.workersPlanned}
                  </div>
                </div>
              )}
              {node.memoize && (
                <div className="kv-box">
                  <div className="kv-key">Memoize 命中率</div>
                  <div className="kv-val">{formatPercent(node.memoize.hitRatio)}</div>
                </div>
              )}
            </div>
          </div>
        )}

        {(node.predicates.indexCond ||
          node.predicates.recheckCond ||
          node.predicates.filter ||
          node.predicates.hashCond ||
          node.predicates.mergeCond ||
          node.predicates.joinFilter ||
          node.sortKey) && (
          <div className="inspector-section">
            <div className="inspector-section-title">条件与排序键</div>
            {node.predicates.indexCond && (
              <div>
                <div className="kv-key" style={{ marginBottom: 3 }}>
                  Index Cond
                </div>
                <pre className="code-block compact">{node.predicates.indexCond}</pre>
              </div>
            )}
            {node.predicates.recheckCond && (
              <div>
                <div className="kv-key" style={{ marginBottom: 3 }}>
                  Recheck Cond
                </div>
                <pre className="code-block compact">{node.predicates.recheckCond}</pre>
              </div>
            )}
            {node.predicates.filter && (
              <div>
                <div className="kv-key" style={{ marginBottom: 3 }}>
                  Filter
                </div>
                <pre className="code-block compact">{node.predicates.filter}</pre>
              </div>
            )}
            {(node.predicates.hashCond ||
              node.predicates.mergeCond ||
              node.predicates.joinFilter) && (
              <div>
                <div className="kv-key" style={{ marginBottom: 3 }}>
                  Join Cond / Filter
                </div>
                <pre className="code-block compact">
                  {node.predicates.hashCond ??
                    node.predicates.mergeCond ??
                    node.predicates.joinFilter}
                </pre>
              </div>
            )}
            {node.sortKey && node.sortKey.length > 0 && (
              <div>
                <div className="kv-key" style={{ marginBottom: 3 }}>
                  Sort Key
                </div>
                <pre className="code-block compact">{node.sortKey.join(', ')}</pre>
              </div>
            )}
          </div>
        )}

        {relatedFindings.length > 0 && (
          <div className="inspector-section">
            <div className="inspector-section-title">
              <span
                style={{
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: 5,
                  color: 'var(--accent-sky)',
                }}
              >
                <Sparkles size={12} />
                本节点关联建议 ({relatedFindings.length})
              </span>
              <button className="btn btn-sm btn-ghost" onClick={onOpenAdvisor}>
                全部建议
              </button>
            </div>
            {relatedFindings.map((f) => (
              <div
                key={f.id}
                style={{
                  border: '1px solid var(--border-subtle)',
                  borderRadius: 6,
                  padding: 8,
                  background: 'var(--bg-canvas)',
                  display: 'flex',
                  flexDirection: 'column',
                  gap: 6,
                }}
              >
                <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                  <span
                    className={`badge ${f.severity === 'critical' ? 'critical' : f.severity === 'warning' ? 'warning' : 'info'}`}
                  >
                    {f.severity === 'critical'
                      ? '高危'
                      : f.severity === 'warning'
                        ? '警告'
                        : '建议'}
                  </span>
                  <span style={{ fontSize: 12, fontWeight: 600 }}>{f.title}</span>
                </div>
                {f.sql && (
                  <div style={{ position: 'relative' }}>
                    <pre className="code-block compact">{f.sql}</pre>
                    <button
                      className="copy-btn-float"
                      onClick={() => handleCopy(f.sql!, f.id)}
                      title="复制 SQL"
                    >
                      {copiedKey === f.id ? <Check size={11} /> : <Copy size={11} />}
                    </button>
                  </div>
                )}
              </div>
            ))}
          </div>
        )}
      </div>
    </aside>
  );
}
