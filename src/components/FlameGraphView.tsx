import { useMemo, useRef, useState } from 'react';
import { ArrowDown, ArrowUp, Download, RotateCcw, Search } from 'lucide-react';
import type { PlanNode, PlanSummary } from '../types/explain';
import {
  formatBias,
  formatBlocks,
  formatCost,
  formatMs,
  formatNumber,
  formatPercent,
} from '../utils/format';

interface FlameGraphViewProps {
  summary: PlanSummary;
  selectedNodeId: string | null;
  onSelectNode: (nodeId: string) => void;
}

type MetricMode = 'time' | 'buffers';
type ColorMode = 'severity' | 'category' | 'bias';
type Orientation = 'flame' | 'icicle';

interface FlameRect {
  node: PlanNode;
  x: number; // 0..1000
  width: number; // 0..1000
  level: number;
  value: number;
}

const SVG_WIDTH = 1000;
const ROW_HEIGHT = 30;
const ROW_GAP = 3;

function nodeMetric(node: PlanNode, metric: MetricMode, hasAnalyze: boolean): number {
  if (metric === 'buffers') {
    return node.inclusiveBuffers.totalShared + node.inclusiveBuffers.tempWritten;
  }
  return hasAnalyze ? node.inclusiveTimeMs : node.totalCost;
}

function getFillColor(node: PlanNode, mode: ColorMode): string {
  if (node.neverExecuted) return '#475569';
  if (mode === 'bias') {
    if (node.estimationBias.severity === 'critical') return '#e11d48';
    if (node.estimationBias.severity === 'warn') return '#d97706';
    return '#0d9488';
  }
  if (mode === 'category') {
    switch (node.category) {
      case 'scan':
        return '#0284c7';
      case 'join':
        return '#7c3aed';
      case 'sort_agg':
        return '#d97706';
      case 'parallel':
        return '#4f46e5';
      case 'materialize':
        return '#0891b2';
      case 'modify':
        return '#db2777';
      default:
        return '#475569';
    }
  }
  // severity mode (default)
  const isSpill =
    node.sortSpaceType === 'Disk' ||
    (node.sortMethod ?? '').toLowerCase().includes('external') ||
    (node.hashBatches ?? 1) > 1 ||
    node.exclusiveBuffers.tempWritten > 0;
  if (isSpill || node.exclusiveTimePct >= 35) return '#e11d48';
  if (node.nodeType === 'Seq Scan' && node.exclusiveTimePct >= 15) return '#ea580c';
  if (node.estimationBias.severity === 'critical') return '#d97706';
  if (node.exclusiveTimePct >= 15) return '#ca8a04';
  if (node.exclusiveTimePct >= 5) return '#0284c7';
  return '#059669';
}

function findPath(root: PlanNode, targetId: string): PlanNode[] {
  if (root.id === targetId) return [root];
  for (const child of root.children) {
    const sub = findPath(child, targetId);
    if (sub.length > 0) return [root, ...sub];
  }
  return [];
}

export function FlameGraphView({ summary, selectedNodeId, onSelectNode }: FlameGraphViewProps) {
  const [metric, setMetric] = useState<MetricMode>('time');
  const [colorMode, setColorMode] = useState<ColorMode>('severity');
  const [orientation, setOrientation] = useState<Orientation>('icicle');
  const [zoomNodeId, setZoomNodeId] = useState<string | null>(null);
  const [search, setSearch] = useState('');
  const [hoverInfo, setHoverInfo] = useState<{
    node: PlanNode;
    x: number;
    y: number;
  } | null>(null);
  const svgRef = useRef<SVGSVGElement>(null);

  const zoomPath = useMemo(() => {
    if (!zoomNodeId) return [summary.root];
    const p = findPath(summary.root, zoomNodeId);
    return p.length > 0 ? p : [summary.root];
  }, [summary.root, zoomNodeId]);

  const activeRoot = zoomPath[zoomPath.length - 1];

  const { rects, maxLevel } = useMemo(() => {
    const list: FlameRect[] = [];
    let deepest = 0;

    const layout = (node: PlanNode, x: number, width: number, level: number) => {
      if (width < 2) return;
      deepest = Math.max(deepest, level);
      const val = nodeMetric(node, metric, summary.hasAnalyze);
      list.push({ node, x, width, level, value: val });

      if (node.children.length === 0) return;

      const childValues = node.children.map((c) =>
        Math.max(0, nodeMetric(c, metric, summary.hasAnalyze)),
      );
      const childSum = childValues.reduce((a, b) => a + b, 0);
      const parentVal = Math.max(val, childSum);

      let cursorX = x;
      node.children.forEach((child, idx) => {
        const cv = childValues[idx];
        // Give tiny executed nodes a sliver of space, fall back to equal shares if all zero
        const share =
          parentVal > 0 ? cv / parentVal : childSum === 0 ? 1 / node.children.length : 0;
        const cw = Math.max(child.neverExecuted ? 8 : 6, width * share);
        const clampedW = Math.min(cw, x + width - cursorX);
        if (clampedW > 0) {
          layout(child, cursorX, clampedW, level + 1);
          cursorX += clampedW;
        }
      });
    };

    layout(activeRoot, 0, SVG_WIDTH, 0);
    return { rects: list, maxLevel: deepest };
  }, [activeRoot, metric, summary.hasAnalyze]);

  const totalHeight = Math.max(180, (maxLevel + 1) * (ROW_HEIGHT + ROW_GAP) + 16);
  const query = search.trim().toLowerCase();

  const handleExportSvg = () => {
    if (!svgRef.current) return;
    const serializer = new XMLSerializer();
    const source = serializer.serializeToString(svgRef.current);
    const blob = new Blob([source], { type: 'image/svg+xml;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `pg18-explain-${orientation}.svg`;
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="panel">
      <div className="panel-header">
        <div className="panel-title">执行火焰图 / 冰柱图</div>
        <div className="flame-toolbar">
          <div className="segmented" role="group" aria-label="指标维度">
            <button className={metric === 'time' ? 'active' : ''} onClick={() => setMetric('time')}>
              {summary.hasAnalyze ? '耗时 ms' : 'Cost'}
            </button>
            <button
              className={metric === 'buffers' ? 'active' : ''}
              onClick={() => setMetric('buffers')}
              disabled={!summary.hasBuffers}
              title={!summary.hasBuffers ? '未包含 BUFFERS 数据' : undefined}
            >
              Buffer 块数
            </button>
          </div>

          <div className="segmented" role="group" aria-label="配色模式">
            <button
              className={colorMode === 'severity' ? 'active' : ''}
              onClick={() => setColorMode('severity')}
            >
              热点
            </button>
            <button
              className={colorMode === 'category' ? 'active' : ''}
              onClick={() => setColorMode('category')}
            >
              算子
            </button>
            <button
              className={colorMode === 'bias' ? 'active' : ''}
              onClick={() => setColorMode('bias')}
            >
              偏差
            </button>
          </div>

          <button
            className="btn btn-sm"
            onClick={() => setOrientation((o) => (o === 'flame' ? 'icicle' : 'flame'))}
            title="切换火焰图 / 冰柱图方向"
          >
            {orientation === 'flame' ? <ArrowUp size={13} /> : <ArrowDown size={13} />}
            {orientation === 'flame' ? '火焰图' : '冰柱图'}
          </button>

          <div className="search-input">
            <Search size={13} color="var(--text-muted)" />
            <input
              type="text"
              placeholder="高亮表名/算子..."
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />
          </div>

          <button className="btn btn-sm" onClick={handleExportSvg} title="下载 SVG 矢量图">
            <Download size={13} />
            SVG
          </button>
        </div>
      </div>

      <div className="flame-breadcrumbs">
        <button
          className="btn btn-sm btn-ghost"
          onClick={() => setZoomNodeId(null)}
          disabled={zoomPath.length <= 1}
          title="重置缩放"
        >
          <RotateCcw size={12} />
        </button>
        {zoomPath.map((node, i) => (
          <span key={node.id} style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
            {i > 0 && <span style={{ color: 'var(--text-muted)' }}>›</span>}
            <button
              className={`crumb-btn ${i === zoomPath.length - 1 ? 'active' : ''}`}
              onClick={() => {
                setZoomNodeId(i === 0 ? null : node.id);
                onSelectNode(node.id);
              }}
            >
              {node.nodeType}
              {node.relationName ? ` (${node.relationName})` : ''}
            </button>
          </span>
        ))}
        <span style={{ marginLeft: 'auto', fontSize: 11, color: 'var(--text-muted)' }}>
          单击节点查看详情 · 双击缩放子树
        </span>
      </div>

      <div className="flame-canvas-wrap">
        <svg
          ref={svgRef}
          className="flame-svg"
          viewBox={`0 0 ${SVG_WIDTH} ${totalHeight}`}
          role="img"
          aria-label="PostgreSQL 执行计划火焰图"
        >
          {rects.map(({ node, x, width, level }) => {
            const y =
              orientation === 'icicle'
                ? 8 + level * (ROW_HEIGHT + ROW_GAP)
                : totalHeight - 8 - (level + 1) * ROW_HEIGHT - level * ROW_GAP;
            const fill = getFillColor(node, colorMode);
            const isSelected = node.id === selectedNodeId;
            const isMatch =
              !query ||
              node.displayLabel.toLowerCase().includes(query) ||
              (node.relationName ?? '').toLowerCase().includes(query) ||
              (node.indexName ?? '').toLowerCase().includes(query);

            const metricText =
              metric === 'buffers'
                ? `${formatNumber(node.inclusiveBuffers.totalShared)} blk`
                : summary.hasAnalyze
                  ? formatMs(node.inclusiveTimeMs)
                  : formatCost(node.totalCost);

            const labelText =
              width >= 210
                ? `${node.displayLabel} · ${metricText}`
                : width >= 110
                  ? `${node.nodeType}${node.relationName ? ` (${node.relationName})` : ''} · ${metricText}`
                  : width >= 54
                    ? node.nodeType
                    : '';

            return (
              <g
                key={node.id}
                opacity={isMatch ? 1 : 0.24}
                onClick={() => onSelectNode(node.id)}
                onDoubleClick={() => setZoomNodeId(node.id === summary.root.id ? null : node.id)}
                onMouseMove={(e) => {
                  setHoverInfo({ node, x: e.clientX, y: e.clientY });
                }}
                onMouseLeave={() => setHoverInfo(null)}
              >
                <rect
                  className="flame-rect"
                  x={x + 1}
                  y={y}
                  width={Math.max(2, width - 2)}
                  height={ROW_HEIGHT}
                  rx={4}
                  fill={fill}
                  stroke={isSelected ? 'var(--text-primary)' : 'rgba(11,15,23,0.35)'}
                  strokeWidth={isSelected ? 2.5 : 1}
                />
                {labelText && (
                  <text
                    x={x + 8}
                    y={y + ROW_HEIGHT / 2 + 4}
                    fill="#ffffff"
                    fontSize={11.5}
                    fontWeight={600}
                    fontFamily="ui-monospace, SFMono-Regular, Menlo, monospace"
                    style={{ pointerEvents: 'none' }}
                  >
                    {labelText.length > Math.floor((width - 14) / 6.7)
                      ? `${labelText.slice(0, Math.max(3, Math.floor((width - 22) / 6.7)))}…`
                      : labelText}
                  </text>
                )}
              </g>
            );
          })}
        </svg>
      </div>

      <div className="flame-legend">
        {colorMode === 'severity' && (
          <>
            <span className="legend-item">
              <span className="legend-swatch" style={{ background: '#e11d48' }} />
              磁盘溢出 / 热点 ≥35%
            </span>
            <span className="legend-item">
              <span className="legend-swatch" style={{ background: '#ea580c' }} />
              高耗时 Seq Scan
            </span>
            <span className="legend-item">
              <span className="legend-swatch" style={{ background: '#d97706' }} />
              严重估算偏差 (≥10×)
            </span>
            <span className="legend-item">
              <span className="legend-swatch" style={{ background: '#0284c7' }} />
              中等耗时 (5–15%)
            </span>
            <span className="legend-item">
              <span className="legend-swatch" style={{ background: '#059669' }} />
              健康 (&lt;5%)
            </span>
          </>
        )}
        {colorMode === 'category' && (
          <>
            <span className="legend-item">
              <span className="legend-swatch" style={{ background: '#0284c7' }} />
              Scan
            </span>
            <span className="legend-item">
              <span className="legend-swatch" style={{ background: '#7c3aed' }} />
              Join
            </span>
            <span className="legend-item">
              <span className="legend-swatch" style={{ background: '#d97706' }} />
              Sort / Agg / Limit
            </span>
            <span className="legend-item">
              <span className="legend-swatch" style={{ background: '#4f46e5' }} />
              Gather 并行
            </span>
            <span className="legend-item">
              <span className="legend-swatch" style={{ background: '#0891b2' }} />
              Hash / Materialize
            </span>
          </>
        )}
        {colorMode === 'bias' && (
          <>
            <span className="legend-item">
              <span className="legend-swatch" style={{ background: '#e11d48' }} />
              严重偏差 (≥10×)
            </span>
            <span className="legend-item">
              <span className="legend-swatch" style={{ background: '#d97706' }} />
              警告偏差 (3–10×)
            </span>
            <span className="legend-item">
              <span className="legend-swatch" style={{ background: '#0d9488' }} />
              估算精准 (&lt;3×)
            </span>
          </>
        )}
      </div>

      {hoverInfo && (
        <div
          className="flame-tooltip"
          style={{
            left: Math.min(window.innerWidth - 360, hoverInfo.x + 14),
            top: Math.min(window.innerHeight - 210, hoverInfo.y + 14),
          }}
        >
          <div className="flame-tooltip-title">{hoverInfo.node.displayLabel}</div>
          <div className="tooltip-grid">
            <span>包含 / 独占耗时</span>
            <span>
              {summary.hasAnalyze
                ? `${formatMs(hoverInfo.node.inclusiveTimeMs)} / ${formatMs(hoverInfo.node.exclusiveTimeMs)} (${formatPercent(hoverInfo.node.exclusiveTimePct)})`
                : `${formatCost(hoverInfo.node.totalCost)} / ${formatCost(hoverInfo.node.exclusiveCost)}`}
            </span>
            <span>Loops / 实际行</span>
            <span>
              {formatNumber(hoverInfo.node.actualLoops)} × {formatNumber(hoverInfo.node.actualRows)}
            </span>
            <span>规划估算 / 偏差</span>
            <span>
              {formatNumber(hoverInfo.node.estimationBias.planned)} (
              {formatBias(hoverInfo.node.estimationBias)})
            </span>
            {summary.hasBuffers && (
              <>
                <span>Shared Hit / Read</span>
                <span>
                  {formatBlocks(hoverInfo.node.inclusiveBuffers.sharedHit, false)} /{' '}
                  {formatBlocks(hoverInfo.node.inclusiveBuffers.sharedRead, false)}
                </span>
                <span>命中率 / Temp 写</span>
                <span>
                  {formatPercent(hoverInfo.node.inclusiveBuffers.hitRatio)} /{' '}
                  {formatNumber(hoverInfo.node.inclusiveBuffers.tempWritten)}
                </span>
              </>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
