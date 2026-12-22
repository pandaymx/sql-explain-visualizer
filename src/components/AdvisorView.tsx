import { useMemo, useState } from 'react';
import { Check, Copy, Download, FileCode2, Info, Navigation, Sparkles } from 'lucide-react';
import type { DiagnosticCategory, DiagnosticFinding, DiagnosticSeverity } from '../types/explain';
import { generateSqlScript } from '../core/advisor';

interface AdvisorViewProps {
  findings: DiagnosticFinding[];
  onJumpToNode: (nodeId: string) => void;
}

const CATEGORY_LABELS: Record<DiagnosticCategory, string> = {
  index: '索引优化',
  stats: '统计信息',
  memory: '内存/溢出',
  vacuum: 'Vacuum/VM',
  join: 'Join 策略',
  jit: 'JIT',
  parallel: '并行度',
  buffer: 'Buffer/I/O',
};

export function AdvisorView({ findings, onJumpToNode }: AdvisorViewProps) {
  const [sevFilter, setSevFilter] = useState<'all' | DiagnosticSeverity>('all');
  const [catFilter, setCatFilter] = useState<'all' | DiagnosticCategory>('all');
  const [copiedId, setCopiedId] = useState<string | null>(null);

  const filtered = useMemo(
    () =>
      findings.filter((f) => {
        if (sevFilter !== 'all' && f.severity !== sevFilter) return false;
        if (catFilter !== 'all' && f.category !== catFilter) return false;
        return true;
      }),
    [findings, sevFilter, catFilter],
  );

  const counts = useMemo(() => {
    const c = { critical: 0, warning: 0, info: 0 };
    for (const f of findings) c[f.severity]++;
    return c;
  }, [findings]);

  const categoriesPresent = useMemo(
    () => [...new Set(findings.map((f) => f.category))],
    [findings],
  );

  const fullScript = useMemo(() => generateSqlScript(findings), [findings]);

  const handleCopy = async (text: string, key: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedId(key);
      setTimeout(() => setCopiedId(null), 1600);
    } catch {
      // ignore
    }
  };

  const handleDownloadSql = () => {
    const blob = new Blob([fullScript], { type: 'text/sql;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'pg18-tuning-suggestions.sql';
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
      <div className="panel">
        <div className="panel-header">
          <div className="panel-title">
            <Sparkles size={15} color="var(--accent-sky)" />
            PG18 智能索引与调优顾问
            <span className="badge critical">{counts.critical} 高危</span>
            <span className="badge warning">{counts.warning} 警告</span>
            <span className="badge info">{counts.info} 建议</span>
          </div>

          <div className="flame-toolbar">
            <div className="segmented" role="group" aria-label="严重度筛选">
              <button
                className={sevFilter === 'all' ? 'active' : ''}
                onClick={() => setSevFilter('all')}
              >
                全部
              </button>
              <button
                className={sevFilter === 'critical' ? 'active' : ''}
                onClick={() => setSevFilter('critical')}
              >
                高危
              </button>
              <button
                className={sevFilter === 'warning' ? 'active' : ''}
                onClick={() => setSevFilter('warning')}
              >
                警告
              </button>
              <button
                className={sevFilter === 'info' ? 'active' : ''}
                onClick={() => setSevFilter('info')}
              >
                建议
              </button>
            </div>

            {categoriesPresent.length > 1 && (
              <select
                className="preset-select"
                style={{ maxWidth: 150, padding: '4px 26px 4px 8px', fontSize: 12 }}
                value={catFilter}
                onChange={(e) => setCatFilter(e.target.value as 'all' | DiagnosticCategory)}
                aria-label="按类别筛选"
              >
                <option value="all">所有类别</option>
                {categoriesPresent.map((cat) => (
                  <option key={cat} value={cat}>
                    {CATEGORY_LABELS[cat]}
                  </option>
                ))}
              </select>
            )}
          </div>
        </div>

        <div className="panel-body">
          {filtered.length === 0 ? (
            <div style={{ padding: 28, textAlign: 'center', color: 'var(--text-muted)' }}>
              {findings.length === 0
                ? '当前执行计划未命中任何性能反模式，表现良好！'
                : '当前筛选条件下暂无建议项。'}
            </div>
          ) : (
            <div className="advisor-list">
              {filtered.map((f) => (
                <article key={f.id} className={`finding-card ${f.severity}`}>
                  <div className="finding-top">
                    <div className="finding-title-group">
                      <span
                        className={`badge ${f.severity === 'critical' ? 'critical' : f.severity === 'warning' ? 'warning' : 'info'}`}
                      >
                        {f.severity === 'critical'
                          ? '高危'
                          : f.severity === 'warning'
                            ? '警告'
                            : '建议'}
                      </span>
                      <span className="badge neutral">{CATEGORY_LABELS[f.category]}</span>
                      <span className="finding-title">{f.title}</span>
                    </div>

                    <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                      <span className="badge info mono">{f.impactMetric}</span>
                      {f.nodeId && (
                        <button
                          className="btn btn-sm"
                          onClick={() => onJumpToNode(f.nodeId!)}
                          title={`定位到节点 ${f.nodeLabel ?? ''}`}
                        >
                          <Navigation size={12} />
                          定位节点
                        </button>
                      )}
                    </div>
                  </div>

                  <p className="finding-summary">{f.summary}</p>
                  <p className="finding-detail">{f.detail}</p>

                  {f.sql && (
                    <div style={{ position: 'relative' }}>
                      <pre className="code-block">{f.sql}</pre>
                      <button className="copy-btn-float" onClick={() => handleCopy(f.sql!, f.id)}>
                        {copiedId === f.id ? <Check size={12} /> : <Copy size={12} />}
                        {copiedId === f.id ? '已复制' : '复制 SQL'}
                      </button>
                    </div>
                  )}

                  {f.sqlNote && (
                    <div className="finding-note">
                      <Info size={12} />
                      <span>{f.sqlNote}</span>
                    </div>
                  )}
                </article>
              ))}
            </div>
          )}
        </div>
      </div>

      {findings.some((f) => f.sql) && (
        <div className="panel">
          <div className="panel-header">
            <div className="panel-title">
              <FileCode2 size={15} />
              汇总优化 SQL 脚本（可直接用于 TEST 环境验证）
            </div>
            <div style={{ display: 'flex', gap: 6 }}>
              <button className="btn btn-sm" onClick={() => handleCopy(fullScript, '__full__')}>
                {copiedId === '__full__' ? <Check size={12} /> : <Copy size={12} />}
                {copiedId === '__full__' ? '已复制全部' : '复制脚本'}
              </button>
              <button className="btn btn-sm btn-primary" onClick={handleDownloadSql}>
                <Download size={12} />
                下载 .sql
              </button>
            </div>
          </div>
          <div className="panel-body">
            <pre className="code-block" style={{ maxHeight: 360 }}>
              {fullScript}
            </pre>
          </div>
        </div>
      )}
    </div>
  );
}
