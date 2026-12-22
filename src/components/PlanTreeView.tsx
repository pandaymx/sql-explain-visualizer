import { useMemo, useState } from 'react';
import { ChevronDown, ChevronRight, ListTree, Table2 } from 'lucide-react';
import type { PlanNode, PlanSummary } from '../types/explain';
import { formatBias, formatCost, formatMs, formatNumber, formatPercent } from '../utils/format';

interface PlanTreeViewProps {
  summary: PlanSummary;
  selectedNodeId: string | null;
  onSelectNode: (nodeId: string) => void;
}

type ViewMode = 'tree' | 'table';
type FilterMode = 'all' | 'critical' | 'bias' | 'spill';
type SortField =
  'exclusive' | 'inclusive' | 'sharedRead' | 'tempWritten' | 'bias' | 'filterRemoved';

function matchesFilter(node: PlanNode, filter: FilterMode): boolean {
  if (filter === 'all') return true;
  if (filter === 'critical') {
    return node.badges.some((b) => b.severity === 'critical') || node.exclusiveTimePct >= 25;
  }
  if (filter === 'bias') {
    return node.estimationBias.severity !== 'ok';
  }
  if (filter === 'spill') {
    return (
      node.sortSpaceType === 'Disk' ||
      (node.sortMethod ?? '').toLowerCase().includes('external') ||
      (node.hashBatches ?? 1) > 1 ||
      node.exclusiveBuffers.tempWritten > 0
    );
  }
  return true;
}

function barColor(pct: number): string {
  if (pct >= 35) return 'var(--accent-rose)';
  if (pct >= 15) return 'var(--accent-amber)';
  if (pct >= 5) return 'var(--accent-sky)';
  return 'var(--accent-emerald)';
}

export function PlanTreeView({ summary, selectedNodeId, onSelectNode }: PlanTreeViewProps) {
  const [viewMode, setViewMode] = useState<ViewMode>('tree');
  const [filterMode, setFilterMode] = useState<FilterMode>('all');
  const [collapsed, setCollapsed] = useState<Set<string>>(new Set());
  const [sortField, setSortField] = useState<SortField>('exclusive');
  const [sortDesc, setSortDesc] = useState(true);

  const toggleCollapse = (id: string, e: React.MouseEvent) => {
    e.stopPropagation();
    setCollapsed((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const visibleTreeNodes = useMemo(() => {
    const out: PlanNode[] = [];
    const visit = (node: PlanNode) => {
      const pass = matchesFilter(node, filterMode);
      if (pass || filterMode === 'all') {
        out.push(node);
      }
      if (!collapsed.has(node.id) || filterMode !== 'all') {
        for (const child of node.children) visit(child);
      }
    };
    visit(summary.root);
    return out;
  }, [summary.root, collapsed, filterMode]);

  const sortedNodes = useMemo(() => {
    const list = summary.allNodes.filter((n) => matchesFilter(n, filterMode));
    const val = (n: PlanNode): number => {
      switch (sortField) {
        case 'exclusive':
          return summary.hasAnalyze ? n.exclusiveTimeMs : n.exclusiveCost;
        case 'inclusive':
          return summary.hasAnalyze ? n.inclusiveTimeMs : n.totalCost;
        case 'sharedRead':
          return n.exclusiveBuffers.sharedRead;
        case 'tempWritten':
          return n.exclusiveBuffers.tempWritten;
        case 'bias':
          return n.estimationBias.factor;
        case 'filterRemoved':
          return n.rowsRemovedByFilter;
      }
    };
    return list.sort((a, b) => (sortDesc ? val(b) - val(a) : val(a) - val(b)));
  }, [summary.allNodes, summary.hasAnalyze, filterMode, sortField, sortDesc]);

  const handleSort = (field: SortField) => {
    if (sortField === field) setSortDesc((d) => !d);
    else {
      setSortField(field);
      setSortDesc(true);
    }
  };

  return (
    <div className="panel">
      <div className="panel-header">
        <div className="panel-title">
          {viewMode === 'tree' ? <ListTree size={15} /> : <Table2 size={15} />}
          {viewMode === 'tree' ? '执行计划树' : '热点算子排行表'}
          <span className="badge neutral">{summary.allNodes.length} 节点</span>
        </div>

        <div className="flame-toolbar">
          <div className="segmented" role="group" aria-label="过滤条件">
            <button
              className={filterMode === 'all' ? 'active' : ''}
              onClick={() => setFilterMode('all')}
            >
              全部
            </button>
            <button
              className={filterMode === 'critical' ? 'active' : ''}
              onClick={() => setFilterMode('critical')}
            >
              高危
            </button>
            <button
              className={filterMode === 'bias' ? 'active' : ''}
              onClick={() => setFilterMode('bias')}
            >
              估算偏差
            </button>
            <button
              className={filterMode === 'spill' ? 'active' : ''}
              onClick={() => setFilterMode('spill')}
            >
              磁盘溢出
            </button>
          </div>

          <div className="segmented" role="group" aria-label="视图切换">
            <button
              className={viewMode === 'tree' ? 'active' : ''}
              onClick={() => setViewMode('tree')}
            >
              树视图
            </button>
            <button
              className={viewMode === 'table' ? 'active' : ''}
              onClick={() => setViewMode('table')}
            >
              排行表
            </button>
          </div>
        </div>
      </div>

      {viewMode === 'tree' ? (
        <div className="tree-list">
          <div className="tree-row tree-head">
            <span>算子 / 目标对象</span>
            <span style={{ textAlign: 'right' }}>独占耗时</span>
            <span style={{ textAlign: 'right' }}>包含耗时</span>
            <span className="col-hide-sm" style={{ textAlign: 'right' }}>
              估算偏差
            </span>
            <span className="col-hide-sm" style={{ textAlign: 'right' }}>
              实际行 / Loop
            </span>
          </div>

          {visibleTreeNodes.length === 0 ? (
            <div style={{ padding: 28, textAlign: 'center', color: 'var(--text-muted)' }}>
              当前过滤条件下无匹配节点
            </div>
          ) : (
            visibleTreeNodes.map((node) => {
              const hasChildren = node.children.length > 0;
              const isCollapsed = collapsed.has(node.id);
              const isSelected = node.id === selectedNodeId;
              const indentPx = filterMode === 'all' ? node.depth * 18 : 0;

              return (
                <div
                  key={node.id}
                  className={`tree-row ${isSelected ? 'selected' : ''} ${node.neverExecuted ? 'never-exec' : ''}`}
                  onClick={() => onSelectNode(node.id)}
                >
                  <div className="tree-node-cell">
                    <div className="tree-indent" style={{ width: indentPx }} />
                    {hasChildren && filterMode === 'all' ? (
                      <button
                        className="tree-toggle"
                        onClick={(e) => toggleCollapse(node.id, e)}
                        aria-label={isCollapsed ? '展开子节点' : '折叠子节点'}
                      >
                        {isCollapsed ? <ChevronRight size={13} /> : <ChevronDown size={13} />}
                      </button>
                    ) : (
                      <span style={{ width: 18, flexShrink: 0 }} />
                    )}

                    <div className="tree-node-text">
                      <div className="tree-node-title">
                        <span>{node.displayLabel}</span>
                        {node.badges.map((b) => (
                          <span key={b.id} className={`badge ${b.severity}`} title={b.tooltip}>
                            {b.label}
                          </span>
                        ))}
                      </div>
                      <div className="tree-node-sub mono">
                        {node.predicates.indexCond && `Index Cond: ${node.predicates.indexCond} `}
                        {node.predicates.filter && `Filter: ${node.predicates.filter} `}
                        {node.sortMethod && `Sort: ${node.sortMethod} (${node.sortSpaceType})`}
                        {!node.predicates.indexCond &&
                        !node.predicates.filter &&
                        !node.sortMethod &&
                        node.indexName
                          ? `Index: ${node.indexName}`
                          : null}
                      </div>
                    </div>
                  </div>

                  <div className="time-bar-cell">
                    <span className="mono" style={{ fontWeight: 600 }}>
                      {summary.hasAnalyze
                        ? formatMs(node.exclusiveTimeMs)
                        : formatCost(node.exclusiveCost)}
                    </span>
                    <div className="mini-bar-track">
                      <div
                        className="mini-bar-fill"
                        style={{
                          width: `${Math.max(2, node.exclusiveTimePct)}%`,
                          background: barColor(node.exclusiveTimePct),
                        }}
                      />
                    </div>
                    <span className="mono" style={{ fontSize: 10.5, color: 'var(--text-muted)' }}>
                      {formatPercent(node.exclusiveTimePct)}
                    </span>
                  </div>

                  <div className="num-cell" style={{ color: 'var(--text-secondary)' }}>
                    {summary.hasAnalyze
                      ? formatMs(node.inclusiveTimeMs)
                      : formatCost(node.totalCost)}
                  </div>

                  <div
                    className="num-cell col-hide-sm"
                    style={{
                      color:
                        node.estimationBias.severity === 'critical'
                          ? 'var(--accent-rose)'
                          : node.estimationBias.severity === 'warn'
                            ? 'var(--accent-amber)'
                            : 'var(--text-muted)',
                      fontWeight: node.estimationBias.severity !== 'ok' ? 700 : 400,
                    }}
                  >
                    {formatBias(node.estimationBias)}
                  </div>

                  <div className="num-cell col-hide-sm">
                    <div>{formatNumber(node.actualTotalRows)}</div>
                    {node.actualLoops > 1 && (
                      <div style={{ fontSize: 10.5, color: 'var(--text-muted)' }}>
                        {formatNumber(node.actualLoops)} loops
                      </div>
                    )}
                  </div>
                </div>
              );
            })
          )}
        </div>
      ) : (
        <div className="data-table-wrap">
          <table className="data-table">
            <thead>
              <tr>
                <th>算子</th>
                <th className="right sortable" onClick={() => handleSort('exclusive')}>
                  独占耗时 {sortField === 'exclusive' ? (sortDesc ? '↓' : '↑') : ''}
                </th>
                <th className="right sortable" onClick={() => handleSort('inclusive')}>
                  包含耗时 {sortField === 'inclusive' ? (sortDesc ? '↓' : '↑') : ''}
                </th>
                <th className="right sortable" onClick={() => handleSort('sharedRead')}>
                  独占读 blk {sortField === 'sharedRead' ? (sortDesc ? '↓' : '↑') : ''}
                </th>
                <th className="right sortable" onClick={() => handleSort('tempWritten')}>
                  Temp 写 blk {sortField === 'tempWritten' ? (sortDesc ? '↓' : '↑') : ''}
                </th>
                <th className="right sortable" onClick={() => handleSort('bias')}>
                  估算偏差 {sortField === 'bias' ? (sortDesc ? '↓' : '↑') : ''}
                </th>
                <th className="right sortable" onClick={() => handleSort('filterRemoved')}>
                  Filter 丢弃 {sortField === 'filterRemoved' ? (sortDesc ? '↓' : '↑') : ''}
                </th>
              </tr>
            </thead>
            <tbody>
              {sortedNodes.map((n) => (
                <tr
                  key={n.id}
                  className={`clickable ${n.id === selectedNodeId ? 'selected' : ''}`}
                  onClick={() => onSelectNode(n.id)}
                >
                  <td className="mono" style={{ fontWeight: 600 }}>
                    {n.displayLabel}
                  </td>
                  <td className="right mono">
                    {summary.hasAnalyze ? formatMs(n.exclusiveTimeMs) : formatCost(n.exclusiveCost)}{' '}
                    <span style={{ color: 'var(--text-muted)', fontSize: 10.5 }}>
                      ({formatPercent(n.exclusiveTimePct)})
                    </span>
                  </td>
                  <td className="right mono">
                    {summary.hasAnalyze ? formatMs(n.inclusiveTimeMs) : formatCost(n.totalCost)}
                  </td>
                  <td className="right mono">{formatNumber(n.exclusiveBuffers.sharedRead)}</td>
                  <td
                    className="right mono"
                    style={{
                      color: n.exclusiveBuffers.tempWritten > 0 ? 'var(--accent-rose)' : undefined,
                    }}
                  >
                    {formatNumber(n.exclusiveBuffers.tempWritten)}
                  </td>
                  <td
                    className="right mono"
                    style={{
                      color:
                        n.estimationBias.severity === 'critical'
                          ? 'var(--accent-rose)'
                          : n.estimationBias.severity === 'warn'
                            ? 'var(--accent-amber)'
                            : 'var(--text-muted)',
                    }}
                  >
                    {formatBias(n.estimationBias)}
                  </td>
                  <td className="right mono">{formatNumber(n.rowsRemovedByFilter)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
