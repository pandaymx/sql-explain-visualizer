import { Database, HardDrive, Settings, Zap } from 'lucide-react';
import type { PlanSummary } from '../types/explain';
import {
  formatBlocks,
  formatBlocksSize,
  formatBytes,
  formatKb,
  formatMs,
  formatNumber,
  formatPercent,
} from '../utils/format';

interface BufferAnalysisViewProps {
  summary: PlanSummary;
  onSelectNode: (nodeId: string) => void;
}

export function BufferAnalysisView({ summary, onSelectNode }: BufferAnalysisViewProps) {
  const b = summary.totalBuffers;
  const hitRatio = b.hitRatio;
  const strokeColor =
    hitRatio >= 98
      ? 'var(--accent-emerald)'
      : hitRatio >= 90
        ? 'var(--accent-amber)'
        : 'var(--accent-rose)';

  const radius = 58;
  const circumference = 2 * Math.PI * radius;
  const dashOffset = circumference * (1 - Math.min(100, Math.max(0, hitRatio)) / 100);

  const totalBarBlocks = Math.max(
    1,
    b.sharedHit + b.sharedRead + b.tempWritten + b.sharedDirtied + b.sharedWritten,
  );
  const segPct = (v: number) => `${(v / totalBarBlocks) * 100}%`;

  const ioNodes = [...summary.allNodes]
    .filter(
      (n) =>
        n.exclusiveBuffers.totalAll > 0 ||
        n.exclusiveIoReadTimeMs > 0 ||
        n.sortSpaceType === 'Disk' ||
        (n.hashBatches ?? 1) > 1,
    )
    .sort(
      (a, c) =>
        c.exclusiveBuffers.sharedRead +
        c.exclusiveBuffers.tempWritten * 2 -
        (a.exclusiveBuffers.sharedRead + a.exclusiveBuffers.tempWritten * 2),
    );

  const settingEntries = Object.entries(summary.settings);

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
      <div className="panel">
        <div className="panel-header">
          <div className="panel-title">
            <Database size={15} />
            Buffer 命中率与页级分布（8 KiB / Block）
          </div>
          {!summary.hasBuffers && <span className="badge warning">当前计划未采集 BUFFERS</span>}
        </div>
        <div className="panel-body">
          <div className="buffer-hero">
            <div className="gauge-wrap">
              <svg
                width={150}
                height={150}
                viewBox="0 0 150 150"
                aria-label={`缓存命中率 ${hitRatio.toFixed(1)}%`}
              >
                <circle
                  cx={75}
                  cy={75}
                  r={radius}
                  fill="none"
                  stroke="rgba(148,163,184,0.16)"
                  strokeWidth={13}
                />
                <circle
                  cx={75}
                  cy={75}
                  r={radius}
                  fill="none"
                  stroke={summary.hasBuffers ? strokeColor : 'var(--text-muted)'}
                  strokeWidth={13}
                  strokeLinecap="round"
                  strokeDasharray={circumference}
                  strokeDashoffset={summary.hasBuffers ? dashOffset : circumference}
                  transform="rotate(-90 75 75)"
                />
                <text
                  x={75}
                  y={72}
                  textAnchor="middle"
                  fill="var(--text-primary)"
                  fontSize={22}
                  fontWeight={700}
                  fontFamily="ui-monospace, SFMono-Regular, Menlo, monospace"
                >
                  {summary.hasBuffers ? `${hitRatio.toFixed(1)}%` : '—'}
                </text>
                <text x={75} y={92} textAnchor="middle" fill="var(--text-muted)" fontSize={11}>
                  Shared Hit Ratio
                </text>
              </svg>
            </div>

            <div style={{ display: 'flex', flexDirection: 'column', gap: 12, minWidth: 0 }}>
              <div className="stacked-bar" role="img" aria-label="Buffer 块分布">
                <div
                  className="stacked-seg"
                  style={{ width: segPct(b.sharedHit), background: 'var(--accent-emerald)' }}
                  title={`Shared Hit: ${b.sharedHit}`}
                />
                <div
                  className="stacked-seg"
                  style={{ width: segPct(b.sharedRead), background: 'var(--accent-rose)' }}
                  title={`Shared Read: ${b.sharedRead}`}
                />
                <div
                  className="stacked-seg"
                  style={{ width: segPct(b.tempWritten), background: 'var(--accent-amber)' }}
                  title={`Temp Written: ${b.tempWritten}`}
                />
                <div
                  className="stacked-seg"
                  style={{ width: segPct(b.sharedDirtied), background: 'var(--accent-indigo)' }}
                  title={`Dirtied: ${b.sharedDirtied}`}
                />
                <div
                  className="stacked-seg"
                  style={{ width: segPct(b.sharedWritten), background: 'var(--accent-teal)' }}
                  title={`Written: ${b.sharedWritten}`}
                />
              </div>

              <div className="telemetry-grid">
                <div className="telemetry-card">
                  <div className="telemetry-card-label">Shared Hit（内存命中）</div>
                  <div className="telemetry-card-val" style={{ color: 'var(--accent-emerald)' }}>
                    {formatNumber(b.sharedHit)}
                  </div>
                  <div className="telemetry-card-sub mono">{formatBlocksSize(b.sharedHit)}</div>
                </div>
                <div className="telemetry-card">
                  <div className="telemetry-card-label">Shared Read（物理读）</div>
                  <div
                    className="telemetry-card-val"
                    style={{ color: b.sharedRead > 0 ? 'var(--accent-rose)' : undefined }}
                  >
                    {formatNumber(b.sharedRead)}
                  </div>
                  <div className="telemetry-card-sub mono">{formatBlocksSize(b.sharedRead)}</div>
                </div>
                <div className="telemetry-card">
                  <div className="telemetry-card-label">Temp Read / Written</div>
                  <div
                    className="telemetry-card-val"
                    style={{ color: b.tempWritten > 0 ? 'var(--accent-amber)' : undefined }}
                  >
                    {formatNumber(b.tempRead)} / {formatNumber(b.tempWritten)}
                  </div>
                  <div className="telemetry-card-sub mono">
                    溢写 {formatBlocksSize(b.tempWritten)}
                  </div>
                </div>
                <div className="telemetry-card">
                  <div className="telemetry-card-label">Planning Buffers</div>
                  <div className="telemetry-card-val">
                    {formatNumber(summary.planningBuffers.sharedHit)} /{' '}
                    {formatNumber(summary.planningBuffers.sharedRead)}
                  </div>
                  <div className="telemetry-card-sub mono">Hit / Read（规划阶段）</div>
                </div>
              </div>
            </div>
          </div>
        </div>
      </div>

      <div className="telemetry-grid">
        <div className="telemetry-card">
          <div
            className="telemetry-card-label"
            style={{ display: 'flex', alignItems: 'center', gap: 5 }}
          >
            <HardDrive size={12} /> I/O 读写耗时 (TRACK_IO_TIMING)
          </div>
          <div className="telemetry-card-val">
            {summary.ioReadTimeMs > 0 || summary.ioWriteTimeMs > 0
              ? `${formatMs(summary.ioReadTimeMs)} / ${formatMs(summary.ioWriteTimeMs)}`
              : '未开启 / 0 ms'}
          </div>
          <div className="telemetry-card-sub">支持 PG17/18 分项 Shared/Local/Temp I/O</div>
        </div>

        <div className="telemetry-card">
          <div className="telemetry-card-label">WAL 写入统计</div>
          <div className="telemetry-card-val">
            {summary.walBytes > 0 ? formatBytes(summary.walBytes) : '0 B'}
          </div>
          <div className="telemetry-card-sub mono">
            {formatNumber(summary.walRecords)} records · {formatNumber(summary.walFpi)} FPI
          </div>
        </div>

        <div className="telemetry-card">
          <div
            className="telemetry-card-label"
            style={{ display: 'flex', alignItems: 'center', gap: 5 }}
          >
            <Zap size={12} /> JIT LLVM 编译
          </div>
          <div
            className="telemetry-card-val"
            style={{
              color:
                summary.jit && summary.jit.totalTimeMs >= 20 ? 'var(--accent-amber)' : undefined,
            }}
          >
            {summary.jit ? formatMs(summary.jit.totalTimeMs) : '未触发'}
          </div>
          <div className="telemetry-card-sub mono">
            {summary.jit
              ? `${summary.jit.functions} fn · Opt ${formatMs(summary.jit.optimizationMs)} · Emit ${formatMs(summary.jit.emissionMs)}`
              : '未达 jit_above_cost 阈值'}
          </div>
        </div>

        <div className="telemetry-card">
          <div
            className="telemetry-card-label"
            style={{ display: 'flex', alignItems: 'center', gap: 5 }}
          >
            <Settings size={12} /> 非默认运行参数
          </div>
          <div className="telemetry-card-val">{settingEntries.length} 项</div>
          <div className="telemetry-card-sub">
            {settingEntries.length > 0
              ? settingEntries
                  .slice(0, 2)
                  .map(([k, v]) => `${k}=${v}`)
                  .join(', ')
              : '使用 EXPLAIN (SETTINGS) 采集'}
          </div>
        </div>
      </div>

      {settingEntries.length > 0 && (
        <div className="panel">
          <div className="panel-header">
            <div className="panel-title">
              <Settings size={14} />
              非默认 PostgreSQL 配置项（SETTINGS）
            </div>
          </div>
          <div className="panel-body" style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
            {settingEntries.map(([k, v]) => (
              <span
                key={k}
                className="badge info mono"
                style={{ padding: '4px 8px', fontSize: 11.5 }}
              >
                {k} = {v}
              </span>
            ))}
          </div>
        </div>
      )}

      <div className="panel">
        <div className="panel-header">
          <div className="panel-title">各算子独占 I/O 与磁盘溢出明细</div>
        </div>
        <div className="data-table-wrap">
          <table className="data-table">
            <thead>
              <tr>
                <th>算子</th>
                <th className="right">独占 Hit</th>
                <th className="right">独占 Read</th>
                <th className="right">命中率</th>
                <th className="right">Temp 写</th>
                <th className="right">I/O 读耗时</th>
                <th>内存 / 磁盘状态</th>
              </tr>
            </thead>
            <tbody>
              {ioNodes.length === 0 ? (
                <tr>
                  <td
                    colSpan={7}
                    style={{ textAlign: 'center', color: 'var(--text-muted)', padding: 20 }}
                  >
                    无 Buffer I/O 数据
                  </td>
                </tr>
              ) : (
                ioNodes.map((n) => (
                  <tr key={n.id} className="clickable" onClick={() => onSelectNode(n.id)}>
                    <td className="mono" style={{ fontWeight: 600 }}>
                      {n.displayLabel}
                    </td>
                    <td className="right mono">{formatNumber(n.exclusiveBuffers.sharedHit)}</td>
                    <td
                      className="right mono"
                      style={{
                        color: n.exclusiveBuffers.sharedRead > 0 ? 'var(--accent-rose)' : undefined,
                      }}
                    >
                      {formatBlocks(n.exclusiveBuffers.sharedRead, false)}
                    </td>
                    <td className="right mono">{formatPercent(n.exclusiveBuffers.hitRatio)}</td>
                    <td
                      className="right mono"
                      style={{
                        color:
                          n.exclusiveBuffers.tempWritten > 0 ? 'var(--accent-amber)' : undefined,
                      }}
                    >
                      {formatBlocks(n.exclusiveBuffers.tempWritten)}
                    </td>
                    <td className="right mono">
                      {n.exclusiveIoReadTimeMs > 0 ? formatMs(n.exclusiveIoReadTimeMs) : '—'}
                    </td>
                    <td className="mono" style={{ fontSize: 11.5 }}>
                      {n.sortMethod
                        ? `${n.sortMethod} (${n.sortSpaceType} ${formatKb(n.sortSpaceUsedKb ?? 0)})`
                        : (n.hashBatches ?? 1) > 1
                          ? `Hash ${n.hashBatches} batches`
                          : (n.lossyHeapBlocks ?? 0) > 0
                            ? `Lossy ${formatNumber(n.lossyHeapBlocks ?? 0)} blk`
                            : '内存内完成'}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
