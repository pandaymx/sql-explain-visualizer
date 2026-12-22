import type {
  BufferMetrics,
  EstimationBias,
  JitSummary,
  MemoizeStats,
  NodeBadge,
  NodeCategory,
  PlanNode,
  PlanSummary,
  RawExplainNode,
  RawExplainRoot,
  TriggerSummary,
} from '../types/explain';
import { formatBiasShort, formatKb, formatNumber } from '../utils/format';

function num(value: unknown, fallback = 0): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback;
}

function emptyBuffers(): BufferMetrics {
  return {
    sharedHit: 0,
    sharedRead: 0,
    sharedDirtied: 0,
    sharedWritten: 0,
    localHit: 0,
    localRead: 0,
    localDirtied: 0,
    localWritten: 0,
    tempRead: 0,
    tempWritten: 0,
    totalShared: 0,
    totalAll: 0,
    hitRatio: 100,
  };
}

function finalizeBuffers(
  b: Omit<BufferMetrics, 'totalShared' | 'totalAll' | 'hitRatio'>,
): BufferMetrics {
  const totalShared = b.sharedHit + b.sharedRead;
  const totalAll =
    totalShared +
    b.sharedDirtied +
    b.sharedWritten +
    b.localHit +
    b.localRead +
    b.localDirtied +
    b.localWritten +
    b.tempRead +
    b.tempWritten;
  const hitRatio = totalShared > 0 ? (b.sharedHit / totalShared) * 100 : 100;
  return { ...b, totalShared, totalAll, hitRatio };
}

function extractBuffersFromRaw(raw: Record<string, unknown> | undefined): BufferMetrics {
  if (!raw) return emptyBuffers();
  return finalizeBuffers({
    sharedHit: num(raw['Shared Hit Blocks']),
    sharedRead: num(raw['Shared Read Blocks']),
    sharedDirtied: num(raw['Shared Dirtied Blocks']),
    sharedWritten: num(raw['Shared Written Blocks']),
    localHit: num(raw['Local Hit Blocks']),
    localRead: num(raw['Local Read Blocks']),
    localDirtied: num(raw['Local Dirtied Blocks']),
    localWritten: num(raw['Local Written Blocks']),
    tempRead: num(raw['Temp Read Blocks']),
    tempWritten: num(raw['Temp Written Blocks']),
  });
}

function subtractBuffers(parent: BufferMetrics, children: BufferMetrics[]): BufferMetrics {
  const sum = (key: keyof BufferMetrics) => children.reduce((acc, c) => acc + c[key], 0);
  return finalizeBuffers({
    sharedHit: Math.max(0, parent.sharedHit - sum('sharedHit')),
    sharedRead: Math.max(0, parent.sharedRead - sum('sharedRead')),
    sharedDirtied: Math.max(0, parent.sharedDirtied - sum('sharedDirtied')),
    sharedWritten: Math.max(0, parent.sharedWritten - sum('sharedWritten')),
    localHit: Math.max(0, parent.localHit - sum('localHit')),
    localRead: Math.max(0, parent.localRead - sum('localRead')),
    localDirtied: Math.max(0, parent.localDirtied - sum('localDirtied')),
    localWritten: Math.max(0, parent.localWritten - sum('localWritten')),
    tempRead: Math.max(0, parent.tempRead - sum('tempRead')),
    tempWritten: Math.max(0, parent.tempWritten - sum('tempWritten')),
  });
}

function cleanPsqlWrappedOutput(input: string): string {
  const lines = input.split(/\r?\n/);
  const cleaned: string[] = [];
  for (const line of lines) {
    const trimmed = line.trim();
    if (/^QUERY PLAN$/i.test(trimmed)) continue;
    if (/^[-+=\s]{3,}$/.test(trimmed) && trimmed.includes('-')) continue;
    if (/^\(\d+\s+rows?\)$/i.test(trimmed)) continue;
    if (/^EXPLAIN\b/i.test(trimmed)) continue;
    // Remove psql trailing "+" line continuation marker
    const withoutCont = line.replace(/\s*\+\s*$/, '');
    cleaned.push(withoutCont);
  }
  return cleaned.join('\n').trim();
}

function tryJsonParse(text: string): unknown {
  let parsed: unknown = JSON.parse(text);
  // Handle double-encoded JSON string
  if (typeof parsed === 'string') {
    const inner = parsed.trim();
    if (inner.startsWith('[') || inner.startsWith('{')) {
      parsed = JSON.parse(inner);
    }
  }
  return parsed;
}

export function extractJsonFromInput(rawInput: string): RawExplainRoot {
  const stripped = rawInput.replace(/^\uFEFF/, '').trim();
  if (!stripped) {
    throw new Error('输入内容为空，请粘贴 EXPLAIN (ANALYZE, BUFFERS, FORMAT JSON) 输出。');
  }

  let parsed: unknown = null;
  let lastError: string | null = null;

  const candidates = [stripped, cleanPsqlWrappedOutput(stripped)];

  // Also try slicing from first [ or { to last ] or }
  for (const base of [...candidates]) {
    const firstBracket = base.indexOf('[');
    const firstBrace = base.indexOf('{');
    let start = -1;
    let end = -1;
    if (firstBracket !== -1 && (firstBrace === -1 || firstBracket < firstBrace)) {
      start = firstBracket;
      end = base.lastIndexOf(']');
    } else if (firstBrace !== -1) {
      start = firstBrace;
      end = base.lastIndexOf('}');
    }
    if (start !== -1 && end > start) {
      candidates.push(base.slice(start, end + 1));
    }
  }

  const seen = new Set<string>();
  for (const candidate of candidates) {
    if (!candidate || seen.has(candidate)) continue;
    seen.add(candidate);
    try {
      parsed = tryJsonParse(candidate);
      break;
    } catch (err) {
      lastError = err instanceof Error ? err.message : String(err);
    }
  }

  if (parsed === null) {
    throw new Error(
      `无法解析 JSON 格式的执行计划（请确认使用了 FORMAT JSON）：${lastError ?? '语法无效'}`,
    );
  }

  const rootObj = Array.isArray(parsed) ? parsed[0] : parsed;
  if (!rootObj || typeof rootObj !== 'object') {
    throw new Error(
      'EXPLAIN JSON 顶层结构无效：期望数组 [{ "Plan": ... }] 或对象 { "Plan": ... }。',
    );
  }

  const record = rootObj as Record<string, unknown>;
  if (!record['Plan'] || typeof record['Plan'] !== 'object') {
    // Allow pasting a bare Plan node directly for convenience
    if (typeof record['Node Type'] === 'string') {
      return { Plan: record as unknown as RawExplainNode };
    }
    throw new Error(
      '未找到 "Plan" 字段，请确认粘贴的是完整的 PostgreSQL EXPLAIN (FORMAT JSON) 输出。',
    );
  }

  return record as unknown as RawExplainRoot;
}

function classifyNodeCategory(nodeType: string): NodeCategory {
  if (
    /Scan$/i.test(nodeType) ||
    nodeType === 'Bitmap Heap Scan' ||
    nodeType === 'Bitmap Index Scan'
  ) {
    return 'scan';
  }
  if (/Join|Nested Loop/i.test(nodeType)) {
    return 'join';
  }
  if (/Sort|Aggregate|Group|WindowAgg|Unique|Limit|SetOp|Incremental Sort/i.test(nodeType)) {
    return 'sort_agg';
  }
  if (/Gather/i.test(nodeType)) {
    return 'parallel';
  }
  if (
    /Hash|Materialize|Memoize|CTE|Result|Append|Merge Append|Subquery|ProjectSet/i.test(nodeType)
  ) {
    return 'materialize';
  }
  if (/ModifyTable|Insert|Update|Delete|Merge|LockRows/i.test(nodeType)) {
    return 'modify';
  }
  return 'other';
}

function buildDisplayLabel(raw: RawExplainNode): string {
  const parts: string[] = [];
  if (raw['Parallel Aware']) parts.push('Parallel');
  parts.push(raw['Node Type']);
  if (raw['Join Type'] && !raw['Node Type'].includes(raw['Join Type'])) {
    parts.push(`(${raw['Join Type']})`);
  }
  if (raw['Relation Name']) {
    const schemaPrefix = raw['Schema'] && raw['Schema'] !== 'public' ? `${raw['Schema']}.` : '';
    const aliasPart =
      raw['Alias'] && raw['Alias'] !== raw['Relation Name'] ? ` ${raw['Alias']}` : '';
    parts.push(`on ${schemaPrefix}${raw['Relation Name']}${aliasPart}`);
  } else if (raw['Index Name']) {
    parts.push(`using ${raw['Index Name']}`);
  } else if (raw['CTE Name']) {
    parts.push(`on ${raw['CTE Name']}`);
  } else if (raw['Function Name']) {
    parts.push(`on ${raw['Function Name']}`);
  }
  return parts.join(' ');
}

function computeEstimationBias(
  planRows: number,
  actualTotalRows: number,
  actualLoops: number,
  hasAnalyze: boolean,
  neverExecuted: boolean,
): EstimationBias {
  if (!hasAnalyze || neverExecuted) {
    return {
      factor: 1,
      direction: 'accurate',
      severity: 'ok',
      planned: planRows,
      actual: actualTotalRows,
    };
  }
  const planned = planRows * Math.max(1, actualLoops);
  const actual = actualTotalRows;

  if (planned === 0 && actual === 0) {
    return { factor: 1, direction: 'accurate', severity: 'ok', planned, actual };
  }

  let factor = 1;
  let direction: EstimationBias['direction'] = 'accurate';

  if (planned === 0) {
    factor = actual;
    direction = 'under';
  } else if (actual === 0) {
    factor = planned;
    direction = 'over';
  } else if (actual > planned) {
    factor = actual / planned;
    direction = 'under';
  } else {
    factor = planned / actual;
    direction = 'over';
  }

  // Ignore tiny absolute noise
  if (factor < 2 || Math.abs(actual - planned) < 50) {
    return { factor: Math.max(1, factor), direction: 'accurate', severity: 'ok', planned, actual };
  }

  const severity: EstimationBias['severity'] =
    factor >= 10 ? 'critical' : factor >= 3 ? 'warn' : 'ok';
  return { factor, direction, severity, planned, actual };
}

function getIoReadTime(raw: RawExplainNode): number {
  const splitSum =
    num(raw['Shared I/O Read Time']) +
    num(raw['Local I/O Read Time']) +
    num(raw['Temp I/O Read Time']);
  if (splitSum > 0) return splitSum;
  return num(raw['I/O Read Time']);
}

function getIoWriteTime(raw: RawExplainNode): number {
  const splitSum =
    num(raw['Shared I/O Write Time']) +
    num(raw['Local I/O Write Time']) +
    num(raw['Temp I/O Write Time']);
  if (splitSum > 0) return splitSum;
  return num(raw['I/O Write Time']);
}

function buildMemoizeStats(raw: RawExplainNode): MemoizeStats | undefined {
  if (raw['Node Type'] !== 'Memoize') return undefined;
  const hits = num(raw['Cache Hits']);
  const misses = num(raw['Cache Misses']);
  const total = hits + misses;
  return {
    cacheKey: raw['Cache Key'],
    cacheMode: raw['Cache Mode'],
    hits,
    misses,
    evictions: num(raw['Cache Evictions']),
    overflows: num(raw['Cache Overflows']),
    hitRatio: total > 0 ? (hits / total) * 100 : 100,
  };
}

function buildNodeBadges(node: PlanNode): NodeBadge[] {
  const badges: NodeBadge[] = [];

  if (node.disabled) {
    badges.push({
      id: 'disabled',
      label: 'DISABLED',
      severity: 'warning',
      tooltip: 'PG18 标记该节点为 Disabled（可能因 enable_*=off 或约束导致非最优算子）',
    });
  }

  if (node.neverExecuted) {
    badges.push({
      id: 'never-exec',
      label: 'NEVER EXEC',
      severity: 'neutral',
      tooltip: 'Actual Loops = 0，该分支在运行时从未执行',
    });
    return badges;
  }

  if (
    node.nodeType === 'Seq Scan' &&
    (node.actualTotalRows + node.rowsRemovedByFilter >= 1000 || node.exclusiveTimePct >= 15)
  ) {
    badges.push({
      id: 'seq-scan',
      label: 'SEQ SCAN',
      severity:
        node.exclusiveTimePct >= 25 || node.rowsRemovedByFilter >= 10000 ? 'critical' : 'warning',
      tooltip: `全表扫描 ${node.relationName ?? ''}，输出 ${formatNumber(node.actualTotalRows)} 行，过滤丢弃 ${formatNumber(node.rowsRemovedByFilter)} 行`,
    });
  }

  if (node.estimationBias.severity !== 'ok') {
    badges.push({
      id: 'bias',
      label: `ROWS ${formatBiasShort(node.estimationBias)}`,
      severity: node.estimationBias.severity === 'critical' ? 'critical' : 'warning',
      tooltip: `估算 ${formatNumber(node.estimationBias.planned)} 行，实际 ${formatNumber(node.estimationBias.actual)} 行（${node.estimationBias.direction === 'under' ? '低估' : '高估'}）`,
    });
  }

  const isDiskSort =
    node.sortSpaceType === 'Disk' || (node.sortMethod ?? '').toLowerCase().includes('external');
  const isHashSpill = (node.hashBatches ?? 1) > 1;
  const hasTempWrite = node.exclusiveBuffers.tempWritten > 0;
  if (isDiskSort || isHashSpill || hasTempWrite) {
    badges.push({
      id: 'disk-spill',
      label: 'DISK SPILL',
      severity: 'critical',
      tooltip: isDiskSort
        ? `排序溢出至磁盘：${node.sortMethod ?? 'external'} ${formatKb(node.sortSpaceUsedKb ?? 0)}`
        : isHashSpill
          ? `Hash 分批溢出磁盘：${node.hashBatches} batches`
          : `产生临时文件写入：${formatNumber(node.exclusiveBuffers.tempWritten)} blocks`,
    });
  }

  if (node.filterLossPct >= 50 && node.rowsRemovedByFilter >= 500) {
    badges.push({
      id: 'filter-loss',
      label: `FILTER -${Math.round(node.filterLossPct)}%`,
      severity: node.filterLossPct >= 85 ? 'critical' : 'warning',
      tooltip: `Filter 丢弃了 ${formatNumber(node.rowsRemovedByFilter)} 行（丢弃率 ${node.filterLossPct.toFixed(1)}%）`,
    });
  }

  if ((node.lossyHeapBlocks ?? 0) > 0) {
    badges.push({
      id: 'lossy',
      label: 'LOSSY BITMAP',
      severity: 'warning',
      tooltip: `Bitmap 退化为页级 Lossy：${formatNumber(node.lossyHeapBlocks ?? 0)} blocks，触发 Recheck`,
    });
  }

  if (
    node.nodeType === 'Index Only Scan' &&
    (node.heapFetches ?? 0) >= 100 &&
    (node.heapFetches ?? 0) / Math.max(1, node.actualTotalRows) >= 0.1
  ) {
    badges.push({
      id: 'heap-fetches',
      label: 'HEAP FETCHES',
      severity: 'warning',
      tooltip: `Index Only Scan 仍回表检查 ${formatNumber(node.heapFetches ?? 0)} 次，可能 Visibility Map 过期`,
    });
  }

  if (node.workersPlanned !== undefined && node.workersPlanned > 0) {
    const launched = node.workersLaunched ?? 0;
    badges.push({
      id: 'parallel',
      label: `W ${launched}/${node.workersPlanned}`,
      severity: launched < node.workersPlanned ? 'warning' : 'info',
      tooltip: `并行 Worker：计划 ${node.workersPlanned}，实际启动 ${launched}`,
    });
  }

  return badges;
}

function detectAnalyzeAndBuffers(node: RawExplainNode): {
  hasAnalyze: boolean;
  hasBuffers: boolean;
} {
  let hasAnalyze = false;
  let hasBuffers = false;

  const visit = (n: RawExplainNode) => {
    if (
      n['Actual Total Time'] !== undefined ||
      n['Actual Rows'] !== undefined ||
      n['Actual Loops'] !== undefined
    ) {
      hasAnalyze = true;
    }
    if (
      n['Shared Hit Blocks'] !== undefined ||
      n['Shared Read Blocks'] !== undefined ||
      n['Temp Read Blocks'] !== undefined ||
      n['Temp Written Blocks'] !== undefined ||
      n['Local Hit Blocks'] !== undefined
    ) {
      hasBuffers = true;
    }
    if (Array.isArray(n['Plans'])) {
      for (const child of n['Plans']) visit(child);
    }
  };
  visit(node);
  return { hasAnalyze, hasBuffers };
}

function parseJit(raw: RawExplainRoot['JIT']): JitSummary | null {
  if (!raw) return null;
  const timing = raw['Timing'] ?? {};
  const total = num(timing['Total']);
  const functions = num(raw['Functions']);
  if (functions === 0 && total === 0) return null;
  return {
    functions,
    options: raw['Options'] ?? {},
    generationMs: num(timing['Generation']),
    inliningMs: num(timing['Inlining']),
    optimizationMs: num(timing['Optimization']),
    emissionMs: num(timing['Emission']),
    totalTimeMs: total,
  };
}

function parseTriggers(raw: RawExplainRoot['Triggers']): TriggerSummary[] {
  if (!Array.isArray(raw)) return [];
  return raw.map((t) => ({
    name: t['Trigger Name'] ?? 'trigger',
    relation: t['Relation'] ?? '',
    timeMs: num(t['Time']),
    calls: num(t['Calls']),
  }));
}

export function parseExplainPlan(rawInput: string): PlanSummary {
  const rootRaw = extractJsonFromInput(rawInput);
  const { hasAnalyze, hasBuffers } = detectAnalyzeAndBuffers(rootRaw.Plan);

  const allNodes: PlanNode[] = [];
  let seqId = 1;

  const walk = (raw: RawExplainNode, parentId: string | null, depth: number): PlanNode => {
    const id = `n${seqId++}`;
    const rawChildren = Array.isArray(raw['Plans']) ? raw['Plans'] : [];
    const children = rawChildren.map((child) => walk(child, id, depth + 1));

    const actualLoops = hasAnalyze ? num(raw['Actual Loops'], 0) : 1;
    const neverExecuted = hasAnalyze && actualLoops === 0;

    const planRows = num(raw['Plan Rows']);
    const actualRows = neverExecuted ? 0 : num(raw['Actual Rows']);
    const actualTotalRows = neverExecuted ? 0 : actualRows * actualLoops;

    const actualStartupTime = neverExecuted ? 0 : num(raw['Actual Startup Time']);
    const actualTotalTime = neverExecuted ? 0 : num(raw['Actual Total Time']);

    const startupCost = num(raw['Startup Cost']);
    const totalCost = num(raw['Total Cost']);
    const childrenCost = children.reduce((acc, c) => acc + c.totalCost, 0);
    const exclusiveCost = Math.max(0, totalCost - childrenCost);

    let inclusiveTimeMs = 0;
    let exclusiveTimeMs = 0;

    if (hasAnalyze) {
      inclusiveTimeMs = neverExecuted ? 0 : actualTotalTime * actualLoops;
      const isGather = raw['Node Type'] === 'Gather' || raw['Node Type'] === 'Gather Merge';
      const workersLaunched = num(raw['Workers Launched'], 0);

      let effectiveChildrenTime = 0;
      for (const child of children) {
        if (child.parentRelationship === 'InitPlan') {
          // InitPlan contributes once to root/parent timing
          effectiveChildrenTime += child.inclusiveTimeMs;
        } else if (
          isGather &&
          workersLaunched > 0 &&
          (child.parallelAware || child.actualLoops > 1)
        ) {
          effectiveChildrenTime += child.inclusiveTimeMs / (workersLaunched + 1);
        } else {
          effectiveChildrenTime += child.inclusiveTimeMs;
        }
      }
      exclusiveTimeMs = Math.max(0, inclusiveTimeMs - effectiveChildrenTime);
    }

    const inclusiveBuffers = extractBuffersFromRaw(raw as unknown as Record<string, unknown>);
    const exclusiveBuffers = subtractBuffers(
      inclusiveBuffers,
      children.map((c) => c.inclusiveBuffers),
    );

    const rowsRemovedByFilter = num(raw['Rows Removed by Filter']);
    const rowsRemovedByIndexRecheck = num(raw['Rows Removed by Index Recheck']);
    const rowsRemovedByJoinFilter = num(raw['Rows Removed by Join Filter']);
    const scannedBeforeFilter = actualTotalRows + rowsRemovedByFilter;
    const filterLossPct =
      scannedBeforeFilter > 0 && rowsRemovedByFilter > 0
        ? (rowsRemovedByFilter / scannedBeforeFilter) * 100
        : 0;

    const estimationBias = computeEstimationBias(
      planRows,
      actualTotalRows,
      actualLoops,
      hasAnalyze,
      neverExecuted,
    );

    const ioReadTimeMs = getIoReadTime(raw);
    const ioWriteTimeMs = getIoWriteTime(raw);
    const exclusiveIoReadTimeMs = Math.max(
      0,
      ioReadTimeMs - children.reduce((acc, c) => acc + c.ioReadTimeMs, 0),
    );
    const exclusiveIoWriteTimeMs = Math.max(
      0,
      ioWriteTimeMs - children.reduce((acc, c) => acc + c.ioWriteTimeMs, 0),
    );

    const node: PlanNode = {
      id,
      parentId,
      depth,
      nodeType: raw['Node Type'],
      displayLabel: buildDisplayLabel(raw),
      category: classifyNodeCategory(raw['Node Type']),
      relationName: raw['Relation Name'],
      schema: raw['Schema'],
      alias: raw['Alias'],
      indexName: raw['Index Name'],
      scanDirection: raw['Scan Direction'],
      joinType: raw['Join Type'],
      parentRelationship: raw['Parent Relationship'],
      subplanName: raw['Subplan Name'],
      parallelAware: Boolean(raw['Parallel Aware']),
      asyncCapable: Boolean(raw['Async Capable']),
      neverExecuted,
      disabled: Boolean(raw['Disabled']),
      startupCost,
      totalCost,
      exclusiveCost,
      planRows,
      planWidth: num(raw['Plan Width']),
      actualRows,
      actualLoops,
      actualTotalRows,
      actualStartupTime,
      actualTotalTime,
      inclusiveTimeMs,
      exclusiveTimeMs,
      inclusiveTimePct: 0,
      exclusiveTimePct: 0,
      inclusiveBuffers,
      exclusiveBuffers,
      ioReadTimeMs,
      ioWriteTimeMs,
      exclusiveIoReadTimeMs,
      exclusiveIoWriteTimeMs,
      walRecords: num(raw['WAL Records']),
      walFpi: num(raw['WAL FPI']),
      walBytes: num(raw['WAL Bytes']),
      indexSearches: typeof raw['Index Searches'] === 'number' ? raw['Index Searches'] : undefined,
      heapFetches: typeof raw['Heap Fetches'] === 'number' ? raw['Heap Fetches'] : undefined,
      exactHeapBlocks:
        typeof raw['Exact Heap Blocks'] === 'number' ? raw['Exact Heap Blocks'] : undefined,
      lossyHeapBlocks:
        typeof raw['Lossy Heap Blocks'] === 'number' ? raw['Lossy Heap Blocks'] : undefined,
      workersPlanned:
        typeof raw['Workers Planned'] === 'number' ? raw['Workers Planned'] : undefined,
      workersLaunched:
        typeof raw['Workers Launched'] === 'number' ? raw['Workers Launched'] : undefined,
      rowsRemovedByFilter,
      rowsRemovedByIndexRecheck,
      rowsRemovedByJoinFilter,
      filterLossPct,
      sortMethod: raw['Sort Method'],
      sortSpaceUsedKb:
        typeof raw['Sort Space Used'] === 'number' ? raw['Sort Space Used'] : undefined,
      sortSpaceType: raw['Sort Space Type'],
      sortKey: Array.isArray(raw['Sort Key']) ? raw['Sort Key'] : undefined,
      groupKey: Array.isArray(raw['Group Key']) ? raw['Group Key'] : undefined,
      hashBuckets: typeof raw['Hash Buckets'] === 'number' ? raw['Hash Buckets'] : undefined,
      hashBatches: typeof raw['Hash Batches'] === 'number' ? raw['Hash Batches'] : undefined,
      originalHashBatches:
        typeof raw['Original Hash Batches'] === 'number' ? raw['Original Hash Batches'] : undefined,
      peakMemoryKb:
        typeof raw['Peak Memory Usage'] === 'number' ? raw['Peak Memory Usage'] : undefined,
      memoize: buildMemoizeStats(raw),
      estimationBias,
      predicates: {
        filter: raw['Filter'],
        indexCond: raw['Index Cond'],
        recheckCond: raw['Recheck Cond'],
        hashCond: raw['Hash Cond'],
        mergeCond: raw['Merge Cond'],
        joinFilter: raw['Join Filter'],
        oneTimeFilter: raw['One-Time Filter'],
        output: Array.isArray(raw['Output']) ? raw['Output'] : undefined,
      },
      badges: [],
      children,
      raw,
    };

    allNodes.push(node);
    return node;
  };

  const root = walk(rootRaw.Plan, null, 0);

  // Restore top-down pre-order for allNodes so trees/lists are intuitive
  allNodes.reverse();

  const planningTimeMs = num(rootRaw['Planning Time']);
  const executionTimeMs = hasAnalyze ? num(rootRaw['Execution Time'], root.inclusiveTimeMs) : 0;
  const totalTimeMs = hasAnalyze ? executionTimeMs : root.totalCost;
  const denom =
    totalTimeMs > 0
      ? totalTimeMs
      : hasAnalyze
        ? Math.max(0.001, root.inclusiveTimeMs)
        : Math.max(0.001, root.totalCost);

  for (const node of allNodes) {
    if (hasAnalyze) {
      node.inclusiveTimePct = Math.min(100, (node.inclusiveTimeMs / denom) * 100);
      node.exclusiveTimePct = Math.min(100, (node.exclusiveTimeMs / denom) * 100);
    } else {
      node.inclusiveTimePct = Math.min(100, (node.totalCost / denom) * 100);
      node.exclusiveTimePct = Math.min(100, (node.exclusiveCost / denom) * 100);
    }
    node.badges = buildNodeBadges(node);
  }

  const planningBuffers = extractBuffersFromRaw(rootRaw['Planning']);
  const totalBuffers = root.inclusiveBuffers;

  let worstBias: PlanSummary['worstBias'] = null;
  for (const node of allNodes) {
    if (node.estimationBias.severity !== 'ok') {
      if (!worstBias || node.estimationBias.factor > worstBias.bias.factor) {
        worstBias = { node, bias: node.estimationBias };
      }
    }
  }

  const diskSpillNodes = allNodes.filter((n) => {
    const sortDisk =
      n.sortSpaceType === 'Disk' || (n.sortMethod ?? '').toLowerCase().includes('external');
    const hashDisk = (n.hashBatches ?? 1) > 1;
    return sortDisk || hashDisk || n.exclusiveBuffers.tempWritten > 0;
  });

  const seqScanCount = allNodes.filter((n) => n.nodeType === 'Seq Scan' && !n.neverExecuted).length;
  const neverExecutedCount = allNodes.filter((n) => n.neverExecuted).length;

  const topHotspots = [...allNodes]
    .filter((n) => !n.neverExecuted)
    .sort((a, b) =>
      hasAnalyze ? b.exclusiveTimeMs - a.exclusiveTimeMs : b.exclusiveCost - a.exclusiveCost,
    )
    .slice(0, 8);

  return {
    root,
    allNodes,
    hasAnalyze,
    hasBuffers,
    executionTimeMs,
    planningTimeMs,
    totalTimeMs: executionTimeMs + planningTimeMs,
    totalCost: root.totalCost,
    totalBuffers,
    planningBuffers,
    ioReadTimeMs:
      root.ioReadTimeMs || allNodes.reduce((acc, n) => acc + n.exclusiveIoReadTimeMs, 0),
    ioWriteTimeMs:
      root.ioWriteTimeMs || allNodes.reduce((acc, n) => acc + n.exclusiveIoWriteTimeMs, 0),
    walRecords: root.walRecords,
    walFpi: root.walFpi,
    walBytes: root.walBytes,
    jit: parseJit(rootRaw['JIT']),
    triggers: parseTriggers(rootRaw['Triggers']),
    settings: rootRaw['Settings'] ?? {},
    queryIdentifier:
      rootRaw['Query Identifier'] !== undefined ? String(rootRaw['Query Identifier']) : undefined,
    worstBias,
    diskSpillNodes,
    seqScanCount,
    neverExecutedCount,
    topHotspots,
  };
}
