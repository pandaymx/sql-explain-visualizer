export interface RawExplainWorker {
  'Worker Number'?: number;
  'Actual Startup Time'?: number;
  'Actual Total Time'?: number;
  'Actual Rows'?: number;
  'Actual Loops'?: number;
  'Sort Method'?: string;
  'Sort Space Used'?: number;
  'Sort Space Type'?: string;
  'Shared Hit Blocks'?: number;
  'Shared Read Blocks'?: number;
  'Shared Dirtied Blocks'?: number;
  'Shared Written Blocks'?: number;
  'Temp Read Blocks'?: number;
  'Temp Written Blocks'?: number;
  'I/O Read Time'?: number;
  'I/O Write Time'?: number;
  'Shared I/O Read Time'?: number;
  'Shared I/O Write Time'?: number;
  'Index Searches'?: number;
  'Peak Memory Usage'?: number;
  [key: string]: unknown;
}

export interface RawExplainNode {
  'Node Type': string;
  'Parallel Aware'?: boolean;
  'Async Capable'?: boolean;
  'Join Type'?: string;
  Strategy?: string;
  'Partial Mode'?: string;
  Operation?: string;
  'Relation Name'?: string;
  Schema?: string;
  Alias?: string;
  'Index Name'?: string;
  'Scan Direction'?: string;
  'Parent Relationship'?: string;
  'Subplan Name'?: string;
  'CTE Name'?: string;
  'Function Name'?: string;
  'Startup Cost'?: number;
  'Total Cost'?: number;
  'Plan Rows'?: number;
  'Plan Width'?: number;
  'Actual Startup Time'?: number;
  'Actual Total Time'?: number;
  'Actual Rows'?: number;
  'Actual Loops'?: number;
  Disabled?: boolean;
  Output?: string[];
  Filter?: string;
  'Rows Removed by Filter'?: number;
  'Index Cond'?: string;
  'Recheck Cond'?: string;
  'Rows Removed by Index Recheck'?: number;
  'Join Filter'?: string;
  'Rows Removed by Join Filter'?: number;
  'Hash Cond'?: string;
  'Merge Cond'?: string;
  'One-Time Filter'?: string;
  'Sort Key'?: string[];
  'Group Key'?: string[];
  'Sort Method'?: string;
  'Sort Space Used'?: number;
  'Sort Space Type'?: string;
  'Hash Buckets'?: number;
  'Original Hash Buckets'?: number;
  'Hash Batches'?: number;
  'Original Hash Batches'?: number;
  'Peak Memory Usage'?: number;
  'Workers Planned'?: number;
  'Workers Launched'?: number;
  Workers?: RawExplainWorker[];
  'Exact Heap Blocks'?: number;
  'Lossy Heap Blocks'?: number;
  'Heap Fetches'?: number;
  'Index Searches'?: number;
  'Cache Key'?: string;
  'Cache Mode'?: string;
  'Cache Hits'?: number;
  'Cache Misses'?: number;
  'Cache Evictions'?: number;
  'Cache Overflows'?: number;
  'Shared Hit Blocks'?: number;
  'Shared Read Blocks'?: number;
  'Shared Dirtied Blocks'?: number;
  'Shared Written Blocks'?: number;
  'Local Hit Blocks'?: number;
  'Local Read Blocks'?: number;
  'Local Dirtied Blocks'?: number;
  'Local Written Blocks'?: number;
  'Temp Read Blocks'?: number;
  'Temp Written Blocks'?: number;
  'I/O Read Time'?: number;
  'I/O Write Time'?: number;
  'Shared I/O Read Time'?: number;
  'Shared I/O Write Time'?: number;
  'Local I/O Read Time'?: number;
  'Local I/O Write Time'?: number;
  'Temp I/O Read Time'?: number;
  'Temp I/O Write Time'?: number;
  'WAL Records'?: number;
  'WAL FPI'?: number;
  'WAL Bytes'?: number;
  Plans?: RawExplainNode[];
  [key: string]: unknown;
}

export interface RawExplainTrigger {
  'Trigger Name'?: string;
  Relation?: string;
  Time?: number;
  Calls?: number;
}

export interface RawExplainJit {
  Functions?: number;
  Options?: Record<string, boolean>;
  Timing?: {
    Generation?: number;
    Inlining?: number;
    Optimization?: number;
    Emission?: number;
    Total?: number;
    [key: string]: number | undefined;
  };
}

export interface RawExplainRoot {
  Plan: RawExplainNode;
  Planning?: Record<string, number>;
  'Planning Time'?: number;
  'Execution Time'?: number;
  Triggers?: RawExplainTrigger[];
  JIT?: RawExplainJit;
  Settings?: Record<string, string>;
  'Query Identifier'?: number | string;
}

export interface BufferMetrics {
  sharedHit: number;
  sharedRead: number;
  sharedDirtied: number;
  sharedWritten: number;
  localHit: number;
  localRead: number;
  localDirtied: number;
  localWritten: number;
  tempRead: number;
  tempWritten: number;
  totalShared: number;
  totalAll: number;
  hitRatio: number; // 0..100, 100 when totalShared === 0
}

export interface EstimationBias {
  factor: number; // >= 1
  direction: 'accurate' | 'under' | 'over';
  severity: 'ok' | 'warn' | 'critical';
  planned: number;
  actual: number;
}

export type NodeCategory =
  'scan' | 'join' | 'sort_agg' | 'parallel' | 'materialize' | 'modify' | 'other';

export interface NodeBadge {
  id: string;
  label: string;
  severity: 'critical' | 'warning' | 'info' | 'neutral';
  tooltip: string;
}

export interface MemoizeStats {
  cacheKey?: string;
  cacheMode?: string;
  hits: number;
  misses: number;
  evictions: number;
  overflows: number;
  hitRatio: number;
}

export interface NodePredicates {
  filter?: string;
  indexCond?: string;
  recheckCond?: string;
  hashCond?: string;
  mergeCond?: string;
  joinFilter?: string;
  oneTimeFilter?: string;
  output?: string[];
}

export interface PlanNode {
  id: string;
  parentId: string | null;
  depth: number;
  nodeType: string;
  displayLabel: string;
  category: NodeCategory;
  relationName?: string;
  schema?: string;
  alias?: string;
  indexName?: string;
  scanDirection?: string;
  joinType?: string;
  parentRelationship?: string;
  subplanName?: string;
  parallelAware: boolean;
  asyncCapable: boolean;
  neverExecuted: boolean;
  disabled: boolean;

  startupCost: number;
  totalCost: number;
  exclusiveCost: number;

  planRows: number;
  planWidth: number;
  actualRows: number;
  actualLoops: number;
  actualTotalRows: number;
  actualStartupTime: number;
  actualTotalTime: number;

  inclusiveTimeMs: number;
  exclusiveTimeMs: number;
  inclusiveTimePct: number;
  exclusiveTimePct: number;

  inclusiveBuffers: BufferMetrics;
  exclusiveBuffers: BufferMetrics;

  ioReadTimeMs: number;
  ioWriteTimeMs: number;
  exclusiveIoReadTimeMs: number;
  exclusiveIoWriteTimeMs: number;
  walRecords: number;
  walFpi: number;
  walBytes: number;

  indexSearches?: number;
  heapFetches?: number;
  exactHeapBlocks?: number;
  lossyHeapBlocks?: number;
  workersPlanned?: number;
  workersLaunched?: number;

  rowsRemovedByFilter: number;
  rowsRemovedByIndexRecheck: number;
  rowsRemovedByJoinFilter: number;
  filterLossPct: number;

  sortMethod?: string;
  sortSpaceUsedKb?: number;
  sortSpaceType?: string;
  sortKey?: string[];
  groupKey?: string[];

  hashBuckets?: number;
  hashBatches?: number;
  originalHashBatches?: number;
  peakMemoryKb?: number;

  memoize?: MemoizeStats;
  estimationBias: EstimationBias;
  predicates: NodePredicates;
  badges: NodeBadge[];
  children: PlanNode[];
  raw: RawExplainNode;
}

export interface JitSummary {
  functions: number;
  options: Record<string, boolean>;
  generationMs: number;
  inliningMs: number;
  optimizationMs: number;
  emissionMs: number;
  totalTimeMs: number;
}

export interface TriggerSummary {
  name: string;
  relation: string;
  timeMs: number;
  calls: number;
}

export interface PlanSummary {
  root: PlanNode;
  allNodes: PlanNode[];
  hasAnalyze: boolean;
  hasBuffers: boolean;
  executionTimeMs: number;
  planningTimeMs: number;
  totalTimeMs: number;
  totalCost: number;
  totalBuffers: BufferMetrics;
  planningBuffers: BufferMetrics;
  ioReadTimeMs: number;
  ioWriteTimeMs: number;
  walRecords: number;
  walFpi: number;
  walBytes: number;
  jit: JitSummary | null;
  triggers: TriggerSummary[];
  settings: Record<string, string>;
  queryIdentifier?: string;
  worstBias: { node: PlanNode; bias: EstimationBias } | null;
  diskSpillNodes: PlanNode[];
  seqScanCount: number;
  neverExecutedCount: number;
  topHotspots: PlanNode[];
}

export type DiagnosticSeverity = 'critical' | 'warning' | 'info';

export type DiagnosticCategory =
  'index' | 'stats' | 'memory' | 'vacuum' | 'join' | 'jit' | 'parallel' | 'buffer';

export interface DiagnosticFinding {
  id: string;
  ruleId: string;
  severity: DiagnosticSeverity;
  category: DiagnosticCategory;
  title: string;
  summary: string;
  detail: string;
  nodeId?: string;
  nodeLabel?: string;
  tableName?: string;
  impactMetric: string;
  sql?: string;
  sqlNote?: string;
}

export interface MetricDelta {
  before: number;
  after: number;
  absDelta: number;
  pctDelta: number; // (after - before) / before * 100
  improved: boolean;
}

export interface PlanComparison {
  before: PlanSummary;
  after: PlanSummary;
  executionTime: MetricDelta;
  planningTime: MetricDelta;
  speedupFactor: number; // before / after (>1 means faster)
  sharedTotal: MetricDelta;
  sharedRead: MetricDelta;
  hitRatio: MetricDelta;
  tempSpill: MetricDelta;
  worstBiasFactor: MetricDelta;
  seqScanCount: MetricDelta;
  verdict: 'improved' | 'mixed' | 'regressed';
  verdictTitle: string;
  verdictSummary: string;
}

export interface PresetSample {
  id: string;
  title: string;
  shortTitle: string;
  subtitle: string;
  tags: string[];
  sql: string;
  explainJson: string;
  afterExplainJson?: string;
  afterSql?: string;
  afterLabel?: string;
}
