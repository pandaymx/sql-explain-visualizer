import type { DiagnosticFinding, PlanNode, PlanSummary } from '../types/explain';
import {
  buildIndexName,
  cleanColumnRef,
  parseJoinColumns,
  parsePredicates,
  parseSortKeys,
} from './predicateParser';
import {
  escapeSqlIdent,
  formatBias,
  formatBlocks,
  formatKb,
  formatMs,
  formatNumber,
  formatPercent,
  formatQualifiedTable,
  roundWorkMemMb,
} from '../utils/format';

function severityRank(s: DiagnosticFinding['severity']): number {
  return s === 'critical' ? 0 : s === 'warning' ? 1 : 2;
}

function getNodeById(summary: PlanSummary, id: string | null): PlanNode | undefined {
  if (!id) return undefined;
  return summary.allNodes.find((n) => n.id === id);
}

function buildIncludeColumns(
  output: string[] | undefined,
  keyCols: string[],
  alias?: string,
  table?: string,
): string[] {
  if (!output || output.length === 0) return [];
  const keySet = new Set(keyCols.map((c) => c.toLowerCase()));
  const extras: string[] = [];
  for (const out of output) {
    if (/[()+\-*/]/.test(out)) return []; // skip complex expressions
    const col = cleanColumnRef(out, alias, table);
    if (!/^[a-z_][a-z0-9_]*$/i.test(col)) continue;
    if (!keySet.has(col.toLowerCase()) && !extras.includes(col)) {
      extras.push(col);
    }
  }
  return extras.length > 0 && extras.length <= 4 ? extras : [];
}

function findEnclosingSort(summary: PlanSummary, node: PlanNode): PlanNode | undefined {
  let curr = getNodeById(summary, node.parentId);
  let hops = 0;
  while (curr && hops < 2) {
    if (curr.nodeType === 'Sort' || curr.nodeType === 'Incremental Sort') {
      return curr;
    }
    if (
      curr.nodeType === 'Gather' ||
      curr.nodeType === 'Gather Merge' ||
      curr.nodeType === 'Limit'
    ) {
      curr = getNodeById(summary, curr.parentId);
      hops++;
      continue;
    }
    break;
  }
  return undefined;
}

function findNearestJoinAncestor(summary: PlanSummary, node: PlanNode): PlanNode | undefined {
  let curr = getNodeById(summary, node.parentId);
  let hops = 0;
  while (curr && hops < 3) {
    if (curr.category === 'join') return curr;
    if (
      curr.nodeType === 'Materialize' ||
      curr.nodeType === 'Hash' ||
      curr.nodeType === 'Memoize'
    ) {
      curr = getNodeById(summary, curr.parentId);
      hops++;
      continue;
    }
    break;
  }
  return undefined;
}

function isSimpleIdent(s: string): boolean {
  return /^[a-z_][a-z0-9_]*$/i.test(s);
}

export function analyzePlan(summary: PlanSummary, _optionalSql?: string): DiagnosticFinding[] {
  const findings: DiagnosticFinding[] = [];
  const emittedIndexKeys = new Set<string>();
  let idx = 1;
  const push = (f: Omit<DiagnosticFinding, 'id'>) => {
    findings.push({ id: `f${idx++}`, ...f });
  };

  for (const node of summary.allNodes) {
    if (node.neverExecuted) continue;

    const qualTable = node.relationName
      ? formatQualifiedTable(node.schema, node.relationName)
      : undefined;
    const rawTableName = node.relationName ?? 'table';

    // Check predicates across filter, indexCond, recheckCond
    const allPredText = [node.predicates.filter, node.predicates.recheckCond]
      .filter(Boolean)
      .join(' AND ');
    const parsedFilterPreds = parsePredicates(
      allPredText || undefined,
      node.alias,
      node.relationName,
    );
    const parentSort = findEnclosingSort(summary, node);
    const parsedSorts = parentSort
      ? parseSortKeys(parentSort.sortKey, node.alias, node.relationName)
      : [];

    // 1. Specialized indexes: pg_trgm, jsonb GIN, array GIN, vector HNSW, expression index
    if (
      node.relationName &&
      (parsedFilterPreds.length > 0 || parsedSorts.some((s) => s.isVectorOrder))
    ) {
      for (const pred of parsedFilterPreds) {
        if (pred.kind === 'like_contains') {
          const dedup = `trgm:${rawTableName}:${pred.column}`;
          if (!emittedIndexKeys.has(dedup)) {
            emittedIndexKeys.add(dedup);
            const ixName = buildIndexName(rawTableName, [pred.column], 'trgm');
            push({
              ruleId: 'specialized-trgm',
              severity:
                node.exclusiveTimePct >= 15 || node.nodeType === 'Seq Scan'
                  ? 'critical'
                  : 'warning',
              category: 'index',
              title: `模糊匹配 ${pred.column} ${pred.operator} 无法命中普通 B-Tree`,
              summary: `前导通配符/不区分大小写匹配导致无法走常规 B-Tree，建议使用 pg_trgm GIN 索引。`,
              detail: `命中条件：\`${pred.rawFragment}\`。节点丢弃 ${formatNumber(node.rowsRemovedByFilter)} 行，耗时占比 ${formatPercent(node.exclusiveTimePct)}。`,
              nodeId: node.id,
              nodeLabel: node.displayLabel,
              tableName: qualTable,
              impactMetric: `耗时 ${formatMs(node.exclusiveTimeMs)}`,
              sql: `CREATE EXTENSION IF NOT EXISTS pg_trgm;\nCREATE INDEX CONCURRENTLY ${ixName}\n  ON ${qualTable} USING gin (${escapeSqlIdent(pred.column)} gin_trgm_ops);`,
              sqlNote:
                'pg_trgm 对 3 字符以上子串模糊搜索加速显著；写多读少表可改用 gin(..., fastupdate = on)。',
            });
          }
        } else if (pred.kind === 'jsonb') {
          const dedup = `jsonb:${rawTableName}:${pred.column}`;
          if (!emittedIndexKeys.has(dedup)) {
            emittedIndexKeys.add(dedup);
            const ixName = buildIndexName(rawTableName, [pred.column], 'gin');
            const opClass = pred.operator === '@>' ? ' jsonb_path_ops' : '';
            push({
              ruleId: 'specialized-jsonb',
              severity:
                node.nodeType === 'Seq Scan' || node.exclusiveTimePct >= 15 ? 'warning' : 'info',
              category: 'index',
              title: `JSONB 字段 ${pred.column} 缺少 GIN 倒排索引`,
              summary: `运算符 \`${pred.operator}\` 建议建立 GIN 索引避免全表解包 JSONB。`,
              detail: `使用 \`${opClass.trim() || 'jsonb_ops'}\` 可支持 \`${pred.operator}\` 高效过滤（\`jsonb_path_ops\` 体积更小，仅支持 \`@>\`）。`,
              nodeId: node.id,
              nodeLabel: node.displayLabel,
              tableName: qualTable,
              impactMetric: `扫描 ${formatNumber(node.actualTotalRows + node.rowsRemovedByFilter)} 行`,
              sql: `CREATE INDEX CONCURRENTLY ${ixName}\n  ON ${qualTable} USING gin (${escapeSqlIdent(pred.column)}${opClass});`,
            });
          }
        } else if (pred.kind === 'array') {
          const dedup = `array:${rawTableName}:${pred.column}`;
          if (!emittedIndexKeys.has(dedup)) {
            emittedIndexKeys.add(dedup);
            const ixName = buildIndexName(rawTableName, [pred.column], 'gin');
            push({
              ruleId: 'specialized-array',
              severity: 'warning',
              category: 'index',
              title: `数组字段 ${pred.column} 缺少 GIN 索引`,
              summary: `数组包含/重叠运算符 \`${pred.operator}\` 建议创建 GIN 索引。`,
              detail: `当前节点：${node.displayLabel}，丢弃 ${formatNumber(node.rowsRemovedByFilter)} 行。`,
              nodeId: node.id,
              nodeLabel: node.displayLabel,
              tableName: qualTable,
              impactMetric: `耗时 ${formatMs(node.exclusiveTimeMs)}`,
              sql: `CREATE INDEX CONCURRENTLY ${ixName}\n  ON ${qualTable} USING gin (${escapeSqlIdent(pred.column)});`,
            });
          }
        } else if (pred.kind === 'func_expr' && pred.funcExpr) {
          const dedup = `expr:${rawTableName}:${pred.funcExpr}`;
          if (!emittedIndexKeys.has(dedup)) {
            emittedIndexKeys.add(dedup);
            const ixName = buildIndexName(rawTableName, [pred.column], 'expr');
            push({
              ruleId: 'specialized-expr',
              severity: node.nodeType === 'Seq Scan' ? 'warning' : 'info',
              category: 'index',
              title: `非 SARGable 函数表达式 ${pred.funcExpr} 阻断索引`,
              summary: `在索引列上包裹函数会导致普通 B-Tree 失效，建议创建函数表达式索引或改写 SQL。`,
              detail: `原始过滤条件：\`${pred.rawFragment}\`。确保表达式满足 IMMUTABLE 约束。`,
              nodeId: node.id,
              nodeLabel: node.displayLabel,
              tableName: qualTable,
              impactMetric: `耗时 ${formatMs(node.exclusiveTimeMs)}`,
              sql: `CREATE INDEX CONCURRENTLY ${ixName}\n  ON ${qualTable} ((${pred.funcExpr}));`,
            });
          }
        }
      }

      // Vector HNSW ordering
      const vecSort = parsedSorts.find((s) => s.isVectorOrder);
      if (vecSort && node.relationName) {
        const dedup = `hnsw:${rawTableName}:${vecSort.column}`;
        if (!emittedIndexKeys.has(dedup)) {
          emittedIndexKeys.add(dedup);
          const op = vecSort.vectorExpr?.includes('<->')
            ? 'vector_l2_ops'
            : vecSort.vectorExpr?.includes('<#>')
              ? 'vector_ip_ops'
              : 'vector_cosine_ops';
          const ixName = buildIndexName(rawTableName, [vecSort.column], 'hnsw');
          push({
            ruleId: 'specialized-vector',
            severity: 'warning',
            category: 'index',
            title: `向量距离排序 ${vecSort.column} 建议启用 pgvector HNSW 索引`,
            summary: `全表计算向量距离开销随行数线性增长，HNSW 近似最近邻索引可将延迟降至毫秒级。`,
            detail: `检测到 Sort Key \`${vecSort.raw}\`，匹配操作符类 \`${op}\`。`,
            nodeId: node.id,
            nodeLabel: node.displayLabel,
            tableName: qualTable,
            impactMetric: `耗时 ${formatMs(node.exclusiveTimeMs)}`,
            sql: `CREATE INDEX CONCURRENTLY ${ixName}\n  ON ${qualTable} USING hnsw (${escapeSqlIdent(vecSort.column)} ${op})\n  WITH (m = 16, ef_construction = 64);`,
            sqlNote:
              '若查询带强租户过滤条件，PG18/pgvector 0.8+ 可开启 iterative scan 提升召回率。',
          });
        }
      }
    }

    // 2. Seq Scan + Filter / Sort elimination (ESR Rule)
    if (
      node.nodeType === 'Seq Scan' &&
      node.relationName &&
      (node.actualTotalRows + node.rowsRemovedByFilter >= 1000 ||
        node.exclusiveTimePct >= 10 ||
        node.inclusiveBuffers.sharedRead >= 100)
    ) {
      const eqCols: string[] = [];
      const rangeCols: string[] = [];
      const partialClauses: string[] = [];
      const allKeyCols: string[] = [];

      const joinAnc = findNearestJoinAncestor(summary, node);
      const joinCols = joinAnc
        ? [
            ...parseJoinColumns(joinAnc.predicates.hashCond, node.alias, node.relationName),
            ...parseJoinColumns(joinAnc.predicates.mergeCond, node.alias, node.relationName),
            ...parseJoinColumns(joinAnc.predicates.joinFilter, node.alias, node.relationName),
          ]
        : [];

      for (const pred of parsedFilterPreds) {
        if (!isSimpleIdent(pred.column)) continue;
        if (pred.kind === 'is_null' || pred.isPartialCandidate) {
          partialClauses.push(pred.rawFragment);
          continue;
        }
        if (pred.kind === 'eq' || pred.kind === 'in') {
          if (!eqCols.includes(pred.column)) eqCols.push(pred.column);
        } else if (pred.kind === 'range' || pred.kind === 'like_prefix') {
          if (!rangeCols.includes(pred.column)) rangeCols.push(pred.column);
        }
      }

      // If no high-cardinality filter cols, fall back to join key or sort key
      if (joinAnc?.nodeType === 'Nested Loop') {
        for (const jc of joinCols) {
          if (!eqCols.includes(jc) && isSimpleIdent(jc)) eqCols.unshift(jc);
        }
      }

      const sortCols: string[] = [];
      const sortExprs: string[] = [];
      for (const sk of parsedSorts) {
        if (sk.isVectorOrder || !isSimpleIdent(sk.column)) continue;
        if (!eqCols.includes(sk.column) && !sortCols.includes(sk.column)) {
          sortCols.push(sk.column);
          const dir = sk.direction === 'DESC' ? ' DESC' : '';
          sortExprs.push(`${escapeSqlIdent(sk.column)}${dir}`);
        }
      }

      // ESR ordering: Equality -> Sort -> Range
      const indexExprs: string[] = [];
      for (const c of eqCols) {
        allKeyCols.push(c);
        indexExprs.push(escapeSqlIdent(c));
      }
      for (let i = 0; i < sortCols.length; i++) {
        allKeyCols.push(sortCols[i]);
        indexExprs.push(sortExprs[i]);
      }
      for (const c of rangeCols) {
        if (!allKeyCols.includes(c)) {
          allKeyCols.push(c);
          indexExprs.push(escapeSqlIdent(c));
        }
      }

      if (allKeyCols.length > 0) {
        const dedup = `btree:${rawTableName}:${allKeyCols.join(',')}:${partialClauses.join(',')}`;
        if (!emittedIndexKeys.has(dedup)) {
          emittedIndexKeys.add(dedup);
          const suffix = partialClauses.length > 0 ? 'partial' : undefined;
          const ixName = buildIndexName(rawTableName, allKeyCols, suffix);
          const includeCols = buildIncludeColumns(
            node.predicates.output,
            [...allKeyCols, ...partialClauses.map((p) => p.split(/\s+/)[0])],
            node.alias,
            node.relationName,
          );
          const whereClause =
            partialClauses.length > 0 ? `\n  WHERE ${partialClauses.join(' AND ')}` : '';
          const includeClause =
            includeCols.length > 0
              ? `\n  INCLUDE (${includeCols.map(escapeSqlIdent).join(', ')})`
              : '';
          const hasSortElim = sortCols.length > 0;
          const sev =
            node.exclusiveTimePct >= 30 ||
            node.rowsRemovedByFilter >= 20000 ||
            node.inclusiveBuffers.sharedRead >= 2000
              ? 'critical'
              : 'warning';

          push({
            ruleId: 'seq-scan-index',
            severity: sev,
            category: 'index',
            title: hasSortElim
              ? `${rawTableName} 全表扫描 + 排序：建议按 ESR 顺序建联合索引`
              : `${rawTableName} 全表扫描过滤丢弃 ${formatPercent(node.filterLossPct)} 行`,
            summary: hasSortElim
              ? `复合索引（等值 → 排序 → 范围）${partialClauses.length > 0 ? ' + 部分索引谓词' : ''}可同时消除 Seq Scan 与额外 Sort。`
              : `Seq Scan 读取了 ${formatNumber(node.actualTotalRows + node.rowsRemovedByFilter)} 行，仅保留 ${formatNumber(node.actualTotalRows)} 行。`,
            detail: `物理读 ${formatBlocks(node.inclusiveBuffers.sharedRead)}，自身耗时 ${formatMs(node.exclusiveTimeMs)}（${formatPercent(node.exclusiveTimePct)}）。按 ESR 规则排列列顺序：等值 [${eqCols.join(', ') || '无'}] → 排序 [${sortCols.join(', ') || '无'}] → 范围 [${rangeCols.join(', ') || '无'}]。`,
            nodeId: node.id,
            nodeLabel: node.displayLabel,
            tableName: qualTable,
            impactMetric: `耗时 ${formatMs(node.exclusiveTimeMs)} · 过滤 -${formatNumber(node.rowsRemovedByFilter)}`,
            sql: `CREATE INDEX CONCURRENTLY ${ixName}\n  ON ${qualTable} (${indexExprs.join(', ')})${includeClause}${whereClause};`,
            sqlNote: '使用 CONCURRENTLY 避免阻塞线上写入；不可在 BEGIN/COMMIT 事务块内执行。',
          });
        }
      }
    }

    // 3. Index Scan / Bitmap Heap Scan with heavy filter loss
    if (
      (node.nodeType === 'Index Scan' ||
        node.nodeType === 'Index Only Scan' ||
        node.nodeType === 'Bitmap Heap Scan') &&
      node.relationName &&
      node.rowsRemovedByFilter >= 500 &&
      node.filterLossPct >= 50
    ) {
      const idxPreds = parsePredicates(node.predicates.indexCond, node.alias, node.relationName);
      const existingCols = idxPreds.map((p) => p.column).filter(isSimpleIdent);
      const extraFilterCols = parsedFilterPreds
        .filter(
          (p) =>
            (p.kind === 'eq' || p.kind === 'in' || p.kind === 'range') && isSimpleIdent(p.column),
        )
        .map((p) => p.column)
        .filter((c) => !existingCols.includes(c));
      const partialClauses = parsedFilterPreds
        .filter((p) => p.kind === 'is_null' || p.isPartialCandidate)
        .map((p) => p.rawFragment);

      if (extraFilterCols.length > 0 || partialClauses.length > 0) {
        const combined = [...new Set([...existingCols, ...extraFilterCols])];
        const dedup = `extend:${rawTableName}:${combined.join(',')}`;
        if (!emittedIndexKeys.has(dedup)) {
          emittedIndexKeys.add(dedup);
          const ixName = buildIndexName(
            rawTableName,
            combined,
            partialClauses.length ? 'ext_p' : 'ext',
          );
          const whereClause =
            partialClauses.length > 0 ? `\n  WHERE ${partialClauses.join(' AND ')}` : '';
          push({
            ruleId: 'index-filter-extend',
            severity: node.filterLossPct >= 85 ? 'critical' : 'warning',
            category: 'index',
            title: `索引 ${node.indexName ?? rawTableName} 存在严重二次回表过滤`,
            summary: `命中索引后仍有 ${formatPercent(node.filterLossPct)}（${formatNumber(node.rowsRemovedByFilter)} 行）被 Filter 丢弃。`,
            detail: `现有索引未覆盖 Filter 列 [${extraFilterCols.join(', ') || partialClauses.join(', ')}]，导致大量无谓回表 I/O。`,
            nodeId: node.id,
            nodeLabel: node.displayLabel,
            tableName: qualTable,
            impactMetric: `丢弃 ${formatNumber(node.rowsRemovedByFilter)} 行`,
            sql: `CREATE INDEX CONCURRENTLY ${ixName}\n  ON ${qualTable} (${combined.map(escapeSqlIdent).join(', ')})${whereClause};`,
            sqlNote: '验证新索引生效后再用 DROP INDEX CONCURRENTLY 移除被完全覆盖的旧索引。',
          });
        }
      }
    }

    // 4. Sort Disk Spill
    const isDiskSort =
      node.sortSpaceType === 'Disk' || (node.sortMethod ?? '').toLowerCase().includes('external');
    if (isDiskSort) {
      const spaceKb = node.sortSpaceUsedKb ?? node.exclusiveBuffers.tempWritten * 8;
      const suggestedMb = roundWorkMemMb(Math.max(spaceKb, 4096));
      push({
        ruleId: 'sort-disk-spill',
        severity: 'critical',
        category: 'memory',
        title: `Sort 排序溢出至磁盘（${node.sortMethod ?? 'external merge'}）`,
        summary: `临时排序占用 ${formatKb(spaceKb)}，触发磁盘归并并大幅拉高延迟。`,
        detail: `优先通过联合索引消除 Sort；若为低频分析查询，可在会话级调大 \`work_mem\`（建议 ${suggestedMb}MB，注意并发连接总内存上限）。`,
        nodeId: node.id,
        nodeLabel: node.displayLabel,
        impactMetric: `磁盘溢出 ${formatKb(spaceKb)}`,
        sql: `-- 仅在当前事务/会话生效，避免全局放大 OOM 风险\nSET LOCAL work_mem = '${suggestedMb}MB';`,
      });
    }

    // 5. Hash / Materialize Temp Disk Spill
    const hashBatches = node.hashBatches ?? 1;
    if (hashBatches > 1 || (!isDiskSort && node.exclusiveBuffers.tempWritten > 0)) {
      const tempKb = Math.max(
        node.exclusiveBuffers.tempWritten * 8,
        (node.peakMemoryKb ?? 0) * Math.max(2, hashBatches),
      );
      const suggestedMb = roundWorkMemMb(Math.max(tempKb, 4096));
      push({
        ruleId: 'hash-disk-spill',
        severity:
          hashBatches >= 4 || node.exclusiveBuffers.tempWritten >= 500 ? 'critical' : 'warning',
        category: 'memory',
        title:
          hashBatches > 1
            ? `Hash 分批溢出磁盘（${hashBatches} Batches）`
            : `${node.nodeType} 写入临时磁盘文件`,
        summary: `内存不足以容纳中间结果集，写入临时块 ${formatBlocks(node.exclusiveBuffers.tempWritten)}。`,
        detail: `Hash Peak Memory: ${formatKb(node.peakMemoryKb ?? 0)}，Temp Read: ${formatBlocks(node.exclusiveBuffers.tempRead)}，Temp Written: ${formatBlocks(node.exclusiveBuffers.tempWritten)}。`,
        nodeId: node.id,
        nodeLabel: node.displayLabel,
        impactMetric: `Temp 写 ${formatBlocks(node.exclusiveBuffers.tempWritten, false)} blk`,
        sql: `SET LOCAL work_mem = '${suggestedMb}MB';\n-- 若伴随估算行数严重偏低，先执行 ANALYZE 以避免错误 Hash 策略`,
      });
    }

    // 6. Bitmap Heap Scan Lossy Blocks
    if ((node.lossyHeapBlocks ?? 0) > 0) {
      const lossy = node.lossyHeapBlocks ?? 0;
      const exact = node.exactHeapBlocks ?? 0;
      const suggestedMb = roundWorkMemMb(Math.max((lossy + exact) * 8, 8192));
      push({
        ruleId: 'bitmap-lossy',
        severity: lossy >= 1000 ? 'critical' : 'warning',
        category: 'memory',
        title: `Bitmap 退化为 Lossy 页级位图（${formatNumber(lossy)} blocks）`,
        summary: `位图超出 work_mem 后失去精确行指针，触发大量 Rows Removed by Index Recheck（${formatNumber(node.rowsRemovedByIndexRecheck)} 行）。`,
        detail: `Exact Blocks: ${formatNumber(exact)}，Lossy Blocks: ${formatNumber(lossy)}。调高会话 \`work_mem\` 或提升前导索引选择性即可消除 Recheck。`,
        nodeId: node.id,
        nodeLabel: node.displayLabel,
        tableName: qualTable,
        impactMetric: `Recheck -${formatNumber(node.rowsRemovedByIndexRecheck)}`,
        sql: `SET LOCAL work_mem = '${suggestedMb}MB';`,
      });
    }

    // 7. Row Estimation Bias & PG18 Extended Statistics
    if (node.estimationBias.severity !== 'ok' && node.relationName) {
      const filterCols = [...new Set(parsedFilterPreds.map((p) => p.column).filter(isSimpleIdent))];
      const hasMultiCol = filterCols.length >= 2;
      const statsName = buildIndexName(rawTableName, filterCols.slice(0, 3), 'stats').replace(
        /^idx_/,
        'st_',
      );
      const sql = hasMultiCol
        ? `CREATE STATISTICS IF NOT EXISTS ${statsName} (dependencies, ndistinct, mcv)\n  ON ${filterCols.slice(0, 4).map(escapeSqlIdent).join(', ')}\n  FROM ${qualTable};\nANALYZE ${qualTable};`
        : `ALTER TABLE ${qualTable}\n  ALTER COLUMN ${escapeSqlIdent(filterCols[0] ?? 'id')} SET STATISTICS 500;\nANALYZE ${qualTable};`;

      push({
        ruleId: 'row-estimation-bias',
        severity: node.estimationBias.severity === 'critical' ? 'critical' : 'warning',
        category: 'stats',
        title: `${rawTableName} 行数估算严重偏差（${formatBias(node.estimationBias)}）`,
        summary: hasMultiCol
          ? `多列相关性导致优化器估算失真，建议建立 PG18 扩展统计信息（dependencies, ndistinct, mcv）。`
          : `规划估算 ${formatNumber(node.estimationBias.planned)} 行，实际 ${formatNumber(node.estimationBias.actual)} 行，易误导 Join/Index 选型。`,
        detail: `估算偏差超过阈值可能导致 NestLoop 误选或 Hash 内存不足。${hasMultiCol ? `检测到同表关联过滤列：${filterCols.join(', ')}。` : '建议刷新 ANALYZE 或提升直方图采样桶数。'}`,
        nodeId: node.id,
        nodeLabel: node.displayLabel,
        tableName: qualTable,
        impactMetric: `偏差 ${formatBias(node.estimationBias)}`,
        sql,
      });
    }

    // 8. Index Only Scan high Heap Fetches
    if (
      node.nodeType === 'Index Only Scan' &&
      node.relationName &&
      (node.heapFetches ?? 0) >= 100 &&
      (node.heapFetches ?? 0) / Math.max(1, node.actualTotalRows) >= 0.1
    ) {
      const ratio = ((node.heapFetches ?? 0) / Math.max(1, node.actualTotalRows)) * 100;
      push({
        ruleId: 'ios-heap-fetches',
        severity: ratio >= 50 ? 'warning' : 'info',
        category: 'vacuum',
        title: `Index Only Scan 退化：回表检查 Heap Fetches ${formatNumber(node.heapFetches ?? 0)} 次`,
        summary: `Visibility Map（VM）未及时置位，导致覆盖索引仍需访问堆表确认可见性（回表率 ${formatPercent(ratio, 0)}）。`,
        detail: `表 ${qualTable} 写入/更新较频繁，建议立即执行 \`VACUUM (ANALYZE)\` 并为高频热点表调低 autovacuum 触发阈值。`,
        nodeId: node.id,
        nodeLabel: node.displayLabel,
        tableName: qualTable,
        impactMetric: `Heap Fetches ${formatNumber(node.heapFetches ?? 0)}`,
        sql: `VACUUM (ANALYZE) ${qualTable};\n-- 可选：调优热点表 autovacuum 频率\nALTER TABLE ${qualTable} SET (autovacuum_vacuum_scale_factor = 0.02);`,
      });
    }

    // 9. Nested Loop high-loop explosion
    if (node.nodeType === 'Nested Loop' && node.children.length >= 2) {
      const inner = node.children[1];
      if (
        !inner.neverExecuted &&
        inner.actualLoops >= 500 &&
        (inner.nodeType === 'Seq Scan' || inner.inclusiveTimePct >= 20)
      ) {
        const innerJoinCols = [
          ...parseJoinColumns(node.predicates.joinFilter, inner.alias, inner.relationName),
          ...parsePredicates(inner.predicates.filter, inner.alias, inner.relationName).map(
            (p) => p.column,
          ),
        ].filter(isSimpleIdent);
        const targetTable = inner.relationName
          ? formatQualifiedTable(inner.schema, inner.relationName)
          : undefined;
        const sql =
          inner.relationName && innerJoinCols.length > 0
            ? `CREATE INDEX CONCURRENTLY ${buildIndexName(inner.relationName, [innerJoinCols[0]])}\n  ON ${targetTable} (${escapeSqlIdent(innerJoinCols[0])});`
            : targetTable
              ? `ANALYZE ${targetTable};`
              : undefined;

        push({
          ruleId: 'nested-loop-explosion',
          severity: 'critical',
          category: 'join',
          title: `Nested Loop 内表循环爆炸（${formatNumber(inner.actualLoops)} 次）`,
          summary: `内层 ${inner.displayLabel} 被反复执行 ${formatNumber(inner.actualLoops)} 次，累计耗时 ${formatMs(inner.inclusiveTimeMs)}。`,
          detail: `通常由外层行数低估或内层缺少连接键索引导致。补齐内表索引或执行 \`ANALYZE\` 促使优化器切换为 Hash Join / Merge Join。`,
          nodeId: inner.id,
          nodeLabel: inner.displayLabel,
          tableName: targetTable,
          impactMetric: `${formatNumber(inner.actualLoops)} loops · ${formatMs(inner.inclusiveTimeMs)}`,
          sql,
        });
      }
    }

    // 10. Parallel Worker Starvation
    if (
      node.workersPlanned !== undefined &&
      node.workersPlanned > 0 &&
      (node.workersLaunched ?? 0) < node.workersPlanned
    ) {
      const launched = node.workersLaunched ?? 0;
      push({
        ruleId: 'parallel-starvation',
        severity: launched === 0 ? 'warning' : 'info',
        category: 'parallel',
        title: `并行 Worker 启动不足（${launched}/${node.workersPlanned}）`,
        summary: `计划申请 ${node.workersPlanned} 个并行 Worker，实际仅获取到 ${launched} 个，可能触发并行池争用。`,
        detail: `检查实例参数 \`max_parallel_workers\`、\`max_worker_processes\` 与并发查询数量，或调优 \`max_parallel_workers_per_gather\`。`,
        nodeId: node.id,
        nodeLabel: node.displayLabel,
        impactMetric: `Worker ${launched}/${node.workersPlanned}`,
        sql: `SHOW max_worker_processes;\nSHOW max_parallel_workers;\nSHOW max_parallel_workers_per_gather;`,
      });
    }
  }

  // 11. JIT Overhead on short query
  if (summary.jit && summary.hasAnalyze && summary.executionTimeMs > 0) {
    const jitShare = summary.jit.totalTimeMs / summary.executionTimeMs;
    if (summary.executionTimeMs < 1000 && jitShare >= 0.2) {
      push({
        ruleId: 'jit-overhead',
        severity: jitShare >= 0.35 ? 'warning' : 'info',
        category: 'jit',
        title: `短查询触发 JIT 编译开销过高（占 ${formatPercent(jitShare * 100)}）`,
        summary: `JIT 编译耗时 ${formatMs(summary.jit.totalTimeMs)}，占总执行耗时 ${formatMs(summary.executionTimeMs)} 的 ${formatPercent(jitShare * 100)}。`,
        detail: `对于耗时低于 1s 的 OLTP 查询，JIT（LLVM 编译 ${summary.jit.functions} 个函数）往往得不偿失，建议调高 \`jit_above_cost\` 或在会话级关闭。`,
        impactMetric: `JIT ${formatMs(summary.jit.totalTimeMs)}`,
        sql: `-- OLTP 会话级验证收益\nSET LOCAL jit = off;\n-- 或调高全局触发阈值\n-- ALTER SYSTEM SET jit_above_cost = 500000;`,
      });
    }
  }

  // 12. Low Shared Buffer Hit Ratio
  if (
    summary.hasBuffers &&
    summary.totalBuffers.totalShared >= 500 &&
    summary.totalBuffers.hitRatio < 95
  ) {
    const topReadNode = [...summary.allNodes]
      .filter((n) => n.exclusiveBuffers.sharedRead > 0)
      .sort((a, b) => b.exclusiveBuffers.sharedRead - a.exclusiveBuffers.sharedRead)[0];
    push({
      ruleId: 'low-buffer-hit',
      severity: summary.totalBuffers.hitRatio < 85 ? 'critical' : 'warning',
      category: 'buffer',
      title: `Buffer 缓存命中率偏低（${formatPercent(summary.totalBuffers.hitRatio)}）`,
      summary: `共发生 ${formatBlocks(summary.totalBuffers.sharedRead)} 物理磁盘读${summary.ioReadTimeMs > 0 ? `，I/O 读耗时 ${formatMs(summary.ioReadTimeMs)}` : ''}。`,
      detail: topReadNode
        ? `物理读主要集中在节点 ${topReadNode.displayLabel}（独占读 ${formatBlocks(topReadNode.exclusiveBuffers.sharedRead)}）。优先通过索引裁剪扫描页数，其次评估实例 \`shared_buffers\` 与 PG18 异步 I/O (\`io_method\`)。`
        : `优先通过索引减少无效页扫描，必要时结合 PG18 异步 I/O 配置评估缓存水位。`,
      nodeId: topReadNode?.id,
      nodeLabel: topReadNode?.displayLabel,
      impactMetric: `命中率 ${formatPercent(summary.totalBuffers.hitRatio)}`,
    });
  }

  findings.sort((a, b) => {
    const r = severityRank(a.severity) - severityRank(b.severity);
    if (r !== 0) return r;
    return a.id.localeCompare(b.id);
  });

  return findings;
}

export function generateSqlScript(findings: DiagnosticFinding[]): string {
  const sqlFindings = findings.filter((f) => Boolean(f.sql));
  if (sqlFindings.length === 0) {
    return '-- 当前执行计划未生成需立即执行的 DDL/调优 SQL。\n';
  }

  const lines: string[] = [
    '-- ============================================================================',
    '-- SQL Explain Visualizer — PostgreSQL 18 自动优化建议脚本',
    '-- 注意：CREATE INDEX CONCURRENTLY 不可在事务块 (BEGIN ... COMMIT) 内执行',
    '-- 建议先在 TEST 环境验证收益与索引体积，再按低峰窗口上线生产',
    '-- ============================================================================',
    '',
    '-- 防护设置：避免 DDL 长时间阻塞线上并发读写',
    "SET lock_timeout = '5s';",
    "SET statement_timeout = '10min';",
    "SET maintenance_work_mem = '512MB';",
    '',
  ];

  sqlFindings.forEach((f, index) => {
    lines.push(`-- [${index + 1}/${sqlFindings.length}] [${f.severity.toUpperCase()}] ${f.title}`);
    if (f.impactMetric) {
      lines.push(`-- 预期影响指标：${f.impactMetric}`);
    }
    if (f.sqlNote) {
      lines.push(`-- 提示：${f.sqlNote}`);
    }
    lines.push(f.sql!.trim());
    lines.push('');
  });

  return lines.join('\n');
}

export function generateMarkdownReport(
  summary: PlanSummary,
  findings: DiagnosticFinding[],
  sql?: string,
): string {
  const lines: string[] = [
    '# PostgreSQL 18 EXPLAIN 性能诊断报告',
    '',
    `> 生成时间：${new Date().toLocaleString('zh-CN')} · 数据全程在浏览器本地分析，零上传`,
    '',
    '## 一、核心指标总览',
    '',
    '| 指标 | 数值 |',
    '| :--- | :--- |',
    `| 执行耗时 (Execution Time) | ${summary.hasAnalyze ? formatMs(summary.executionTimeMs) : 'Plan Only（无 ANALYZE）'} |`,
    `| 规划耗时 (Planning Time) | ${formatMs(summary.planningTimeMs)} |`,
    `| 总 Cost | ${summary.totalCost.toFixed(2)} |`,
    `| Buffer 命中率 | ${summary.hasBuffers ? formatPercent(summary.totalBuffers.hitRatio) : '—'} |`,
    `| Shared Hit / Read | ${formatBlocks(summary.totalBuffers.sharedHit)} / ${formatBlocks(summary.totalBuffers.sharedRead)} |`,
    `| Temp Read / Written | ${formatBlocks(summary.totalBuffers.tempRead)} / ${formatBlocks(summary.totalBuffers.tempWritten)} |`,
    `| 最大行数估算偏差 | ${summary.worstBias ? `${formatBias(summary.worstBias.bias)} (${summary.worstBias.node.displayLabel})` : '正常 (≤ 2×)'} |`,
    `| Seq Scan 算子数 | ${summary.seqScanCount} |`,
    `| 磁盘溢出节点数 | ${summary.diskSpillNodes.length} |`,
  ];

  if (summary.jit) {
    lines.push(
      `| JIT 编译耗时 | ${formatMs(summary.jit.totalTimeMs)} (${summary.jit.functions} functions) |`,
    );
  }

  lines.push('', '## 二、Top 热点节点（按独占耗时）', '');
  lines.push('| 算子 | 独占耗时 | 占比 | 实际行数 | 估算偏差 | Shared Read | Temp Write |');
  lines.push('| :--- | ---: | ---: | ---: | ---: | ---: | ---: |');
  for (const n of summary.topHotspots.slice(0, 6)) {
    lines.push(
      `| ${n.displayLabel} | ${summary.hasAnalyze ? formatMs(n.exclusiveTimeMs) : n.exclusiveCost.toFixed(1)} | ${formatPercent(n.exclusiveTimePct)} | ${formatNumber(n.actualTotalRows)} | ${formatBias(n.estimationBias)} | ${formatNumber(n.exclusiveBuffers.sharedRead)} | ${formatNumber(n.exclusiveBuffers.tempWritten)} |`,
    );
  }

  lines.push('', `## 三、诊断发现与优化建议（共 ${findings.length} 项）`, '');
  if (findings.length === 0) {
    lines.push('未发现显著性能瓶颈。');
  } else {
    findings.forEach((f, i) => {
      const icon =
        f.severity === 'critical' ? '🔴 高危' : f.severity === 'warning' ? '🟡 警告' : '🔵 建议';
      lines.push(`### ${i + 1}. [${icon}] ${f.title}`, '');
      lines.push(`- **影响**：${f.impactMetric}`);
      lines.push(`- **说明**：${f.summary}`);
      lines.push(`- **详情**：${f.detail}`);
      if (f.sql) {
        lines.push('', '```sql', f.sql.trim(), '```');
      }
      lines.push('');
    });
  }

  if (sql?.trim()) {
    lines.push('## 四、附：分析 SQL', '', '```sql', sql.trim(), '```', '');
  }

  return lines.join('\n');
}
