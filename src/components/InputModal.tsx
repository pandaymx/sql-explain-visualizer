import { useEffect, useRef, useState } from 'react';
import { AlertCircle, Check, Copy, FileJson, Play, ShieldCheck, Upload, X } from 'lucide-react';

interface InputModalProps {
  open: boolean;
  initialJson: string;
  initialSql: string;
  onClose: () => void;
  onAnalyze: (json: string, sql: string) => string | null; // returns error or null
}

const PG18_COMMAND = `EXPLAIN (ANALYZE, BUFFERS, VERBOSE, SETTINGS, FORMAT JSON)\nSELECT ...;`;

export function InputModal({ open, initialJson, initialSql, onClose, onAnalyze }: InputModalProps) {
  const [jsonText, setJsonText] = useState(initialJson);
  const [sqlText, setSqlText] = useState(initialSql);
  const [error, setError] = useState<string | null>(null);
  const [copiedCmd, setCopiedCmd] = useState(false);
  const [dragActive, setDragActive] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (open) {
      setJsonText(initialJson);
      setSqlText(initialSql);
      setError(null);
    }
  }, [open, initialJson, initialSql]);

  if (!open) return null;

  const handleFile = async (file: File) => {
    const text = await file.text();
    setJsonText(text);
    setError(null);
  };

  const handleCopyCommand = async () => {
    try {
      await navigator.clipboard.writeText(PG18_COMMAND);
      setCopiedCmd(true);
      setTimeout(() => setCopiedCmd(false), 1800);
    } catch {
      // ignore
    }
  };

  const handleSubmit = () => {
    const err = onAnalyze(jsonText, sqlText);
    if (err) {
      setError(err);
    } else {
      setError(null);
      onClose();
    }
  };

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div
        className="modal-card"
        onClick={(e) => e.stopPropagation()}
        role="dialog"
        aria-modal="true"
        aria-label="导入 EXPLAIN JSON"
      >
        <div className="modal-header">
          <div
            style={{ display: 'flex', alignItems: 'center', gap: 8, fontWeight: 700, fontSize: 14 }}
          >
            <FileJson size={17} color="var(--accent-sky)" />
            粘贴 PostgreSQL EXPLAIN JSON 执行计划
          </div>
          <button className="btn btn-icon btn-ghost" onClick={onClose} aria-label="关闭">
            <X size={16} />
          </button>
        </div>

        <div className="modal-body">
          <div
            className={`dropzone ${dragActive ? 'active' : ''}`}
            onDragOver={(e) => {
              e.preventDefault();
              setDragActive(true);
            }}
            onDragLeave={() => setDragActive(false)}
            onDrop={(e) => {
              e.preventDefault();
              setDragActive(false);
              const f = e.dataTransfer.files[0];
              if (f) void handleFile(f);
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
              <Upload size={15} color="var(--accent-sky)" />
              <span>
                支持标准 JSON、<strong>psql 表格包裹输出</strong>（自动去除 QUERY PLAN / +
                换行），或拖入 `.json` / `.txt`
              </span>
            </div>
            <input
              ref={fileRef}
              type="file"
              accept=".json,.txt,.log"
              style={{ display: 'none' }}
              onChange={(e) => {
                const f = e.target.files?.[0];
                if (f) void handleFile(f);
              }}
            />
            <button className="btn btn-sm" onClick={() => fileRef.current?.click()}>
              选择文件
            </button>
          </div>

          <div>
            <div
              style={{
                display: 'flex',
                justifyContent: 'space-between',
                alignItems: 'center',
                marginBottom: 6,
              }}
            >
              <label style={{ fontSize: 12, fontWeight: 600 }}>推荐采集命令（PG18）</label>
              <button className="btn btn-sm" onClick={handleCopyCommand}>
                {copiedCmd ? <Check size={12} /> : <Copy size={12} />}
                {copiedCmd ? '已复制' : '复制命令'}
              </button>
            </div>
            <pre className="code-block compact">{PG18_COMMAND}</pre>
          </div>

          <div>
            <label style={{ display: 'block', fontSize: 12, fontWeight: 600, marginBottom: 6 }}>
              EXPLAIN JSON 输出 <span style={{ color: 'var(--accent-rose)' }}>*</span>
            </label>
            <textarea
              className="compare-textarea"
              style={{ minHeight: 220 }}
              placeholder='粘贴 [{ "Plan": { ... }, "Execution Time": ... }] 或 psql 输出...'
              value={jsonText}
              onChange={(e) => {
                setJsonText(e.target.value);
                if (error) setError(null);
              }}
              spellCheck={false}
            />
          </div>

          <div>
            <label style={{ display: 'block', fontSize: 12, fontWeight: 600, marginBottom: 6 }}>
              原始 SQL（可选，用于附带在导出报告中）
            </label>
            <textarea
              className="compare-textarea"
              style={{ minHeight: 72 }}
              placeholder="SELECT * FROM posts WHERE ..."
              value={sqlText}
              onChange={(e) => setSqlText(e.target.value)}
              spellCheck={false}
            />
          </div>

          {error && (
            <div className="error-banner" role="alert">
              <AlertCircle size={15} style={{ flexShrink: 0, marginTop: 2 }} />
              <span>{error}</span>
            </div>
          )}
        </div>

        <div className="modal-footer">
          <div
            style={{
              display: 'flex',
              alignItems: 'center',
              gap: 6,
              fontSize: 11.5,
              color: 'var(--accent-emerald)',
            }}
          >
            <ShieldCheck size={14} />
            数据仅在当前浏览器标签页内存中解析，绝不发送任何网络请求
          </div>
          <div style={{ display: 'flex', gap: 8 }}>
            <button className="btn" onClick={onClose}>
              取消
            </button>
            <button className="btn btn-primary" onClick={handleSubmit}>
              <Play size={14} />
              立即解析诊断
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
