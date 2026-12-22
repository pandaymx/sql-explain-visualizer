import type { EstimationBias } from '../types/explain';

const PG_BLOCK_SIZE_BYTES = 8192;

export function formatMs(ms: number): string {
  if (!Number.isFinite(ms)) return '—';
  if (ms === 0) return '0 ms';
  if (Math.abs(ms) < 0.01) return `${(ms * 1000).toFixed(1)} µs`;
  if (Math.abs(ms) < 1) return `${ms.toFixed(3)} ms`;
  if (Math.abs(ms) < 100) return `${ms.toFixed(2)} ms`;
  if (Math.abs(ms) < 1000) return `${ms.toFixed(1)} ms`;
  return `${(ms / 1000).toFixed(2)} s`;
}

export function formatNumber(n: number): string {
  if (!Number.isFinite(n)) return '—';
  if (Math.abs(n) >= 1_000_000) return `${(n / 1_000_000).toFixed(2)}M`;
  if (Math.abs(n) >= 10_000) return `${(n / 1_000).toFixed(1)}K`;
  return Math.round(n).toLocaleString('zh-CN');
}

export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  if (bytes < 1024) return `${Math.round(bytes)} B`;
  const kb = bytes / 1024;
  if (kb < 1024) return `${kb.toFixed(kb >= 100 ? 0 : 1)} KiB`;
  const mb = kb / 1024;
  if (mb < 1024) return `${mb.toFixed(mb >= 100 ? 0 : 2)} MiB`;
  const gb = mb / 1024;
  return `${gb.toFixed(2)} GiB`;
}

export function formatKb(kb: number): string {
  if (!Number.isFinite(kb) || kb <= 0) return '0 KiB';
  return formatBytes(kb * 1024);
}

export function blocksToBytes(blocks: number): number {
  return Math.max(0, blocks) * PG_BLOCK_SIZE_BYTES;
}

export function formatBlocksSize(blocks: number): string {
  return formatBytes(blocksToBytes(blocks));
}

export function formatBlocks(blocks: number, includeSize = true): string {
  if (!Number.isFinite(blocks) || blocks === 0) return '0';
  const count = formatNumber(blocks);
  if (!includeSize) return count;
  return `${count} (${formatBlocksSize(blocks)})`;
}

export function formatPercent(pct: number, digits = 1): string {
  if (!Number.isFinite(pct)) return '—';
  return `${pct.toFixed(digits)}%`;
}

export function formatCost(cost: number): string {
  if (!Number.isFinite(cost)) return '—';
  if (cost >= 10000) return formatNumber(cost);
  return cost.toFixed(cost >= 100 ? 1 : 2);
}

export function formatBias(bias: EstimationBias): string {
  if (bias.direction === 'accurate' || bias.factor < 1.5) return '1.0×';
  const formatted =
    bias.factor >= 100
      ? `${Math.round(bias.factor).toLocaleString('en-US')}×`
      : bias.factor >= 10
        ? `${bias.factor.toFixed(1)}×`
        : `${bias.factor.toFixed(1)}×`;
  const arrow = bias.direction === 'under' ? '↓' : '↑';
  return `${arrow}${formatted}`;
}

export function formatBiasShort(bias: EstimationBias): string {
  if (bias.direction === 'accurate' || bias.factor < 1.5) return '1×';
  const val = bias.factor >= 10 ? Math.round(bias.factor) : Number(bias.factor.toFixed(1));
  return `×${val}`;
}

export function escapeSqlIdent(ident: string): string {
  const cleaned = ident.trim();
  if (/^[a-z_][a-z0-9_]*$/.test(cleaned)) {
    return cleaned;
  }
  return `"${cleaned.replace(/"/g, '""')}"`;
}

export function formatQualifiedTable(schema?: string, table?: string): string {
  if (!table) return 'unknown_table';
  const t = escapeSqlIdent(table);
  if (schema && schema !== 'public') {
    return `${escapeSqlIdent(schema)}.${t}`;
  }
  return t;
}

export function roundWorkMemMb(neededKb: number): number {
  const mb = Math.ceil((neededKb * 2.5) / 1024);
  const buckets = [8, 16, 32, 64, 128, 256, 512, 1024, 2048];
  for (const b of buckets) {
    if (mb <= b) return b;
  }
  return Math.ceil(mb / 256) * 256;
}
