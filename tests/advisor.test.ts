import { describe, expect, test } from 'bun:test';
import { analyzePlan, generateMarkdownReport, generateSqlScript } from '../src/core/advisor';
import { parseExplainPlan } from '../src/core/parser';
import { PRESET_SAMPLES } from '../src/presets/samples';

describe('advisor', () => {
  test('generates ESR CREATE INDEX CONCURRENTLY, Disk Sort work_mem, and extended stats for Preset 1', () => {
    const preset = PRESET_SAMPLES[0];
    const summary = parseExplainPlan(preset.explainJson);
    const findings = analyzePlan(summary, preset.sql);

    const seqFinding = findings.find((f) => f.ruleId === 'seq-scan-index')!;
    expect(seqFinding).toBeDefined();
    expect(seqFinding.sql).toContain('CREATE INDEX CONCURRENTLY');
    expect(seqFinding.sql).toContain('tenant_id');
    expect(seqFinding.sql).toContain('created_at DESC');
    expect(seqFinding.sql).toContain('WHERE deleted_at IS NULL');

    const sortFinding = findings.find((f) => f.ruleId === 'sort-disk-spill')!;
    expect(sortFinding).toBeDefined();
    expect(sortFinding.severity).toBe('critical');
    expect(sortFinding.sql).toContain('SET LOCAL work_mem');

    const statsFinding = findings.find((f) => f.ruleId === 'row-estimation-bias')!;
    expect(statsFinding).toBeDefined();
    expect(statsFinding.sql).toContain('CREATE STATISTICS');
    expect(statsFinding.sql).toContain('dependencies, ndistinct, mcv');

    const script = generateSqlScript(findings);
    expect(script).toContain('CREATE INDEX CONCURRENTLY');
    expect(script).not.toMatch(/^\s*BEGIN\s*;/m);

    const md = generateMarkdownReport(summary, findings, preset.sql);
    expect(md).toContain('# PostgreSQL 18 EXPLAIN 性能诊断报告');
    expect(md).toContain('CREATE INDEX CONCURRENTLY');
  });

  test('detects Nested Loop explosion and Bitmap lossy recheck on Preset 2', () => {
    const preset = PRESET_SAMPLES.find((p) => p.id === 'nested-loop-lossy')!;
    const summary = parseExplainPlan(preset.explainJson);
    const findings = analyzePlan(summary);

    const nlFinding = findings.find((f) => f.ruleId === 'nested-loop-explosion')!;
    expect(nlFinding).toBeDefined();
    expect(nlFinding.sql).toContain('order_id');

    const lossyFinding = findings.find((f) => f.ruleId === 'bitmap-lossy')!;
    expect(lossyFinding).toBeDefined();
    expect(lossyFinding.severity).toBe('critical');
  });

  test('detects PG18 Heap Fetches, JIT overhead, and Parallel Worker starvation on Preset 3', () => {
    const preset = PRESET_SAMPLES.find((p) => p.id === 'pg18-ios-jit-parallel')!;
    const summary = parseExplainPlan(preset.explainJson);
    const findings = analyzePlan(summary);

    expect(findings.some((f) => f.ruleId === 'ios-heap-fetches')).toBe(true);
    expect(findings.some((f) => f.ruleId === 'jit-overhead')).toBe(true);
    expect(findings.some((f) => f.ruleId === 'parallel-starvation')).toBe(true);

    const ios = findings.find((f) => f.ruleId === 'ios-heap-fetches')!;
    expect(ios.sql).toContain('VACUUM (ANALYZE)');
  });

  test('detects pg_trgm, jsonb_path_ops, expression index, and HNSW vector index on Preset 4', () => {
    const preset = PRESET_SAMPLES.find((p) => p.id === 'jsonb-trgm-vector')!;
    const summary = parseExplainPlan(preset.explainJson);
    const findings = analyzePlan(summary);

    const trgm = findings.find((f) => f.ruleId === 'specialized-trgm')!;
    expect(trgm?.sql).toContain('gin_trgm_ops');

    const jsonb = findings.find((f) => f.ruleId === 'specialized-jsonb')!;
    expect(jsonb?.sql).toContain('jsonb_path_ops');

    const expr = findings.find((f) => f.ruleId === 'specialized-expr')!;
    expect(expr?.sql).toContain('lower(');

    const vec = findings.find((f) => f.ruleId === 'specialized-vector')!;
    expect(vec?.sql).toContain('USING hnsw');
    expect(vec?.sql).toContain('vector_cosine_ops');
  });

  test('suggests index extension when Index Scan suffers heavy filter loss', () => {
    const json = JSON.stringify([
      {
        Plan: {
          'Node Type': 'Index Scan',
          'Relation Name': 'messages',
          'Index Name': 'idx_messages_room',
          'Total Cost': 820,
          'Plan Rows': 50,
          'Actual Total Time': 48.2,
          'Actual Rows': 42,
          'Actual Loops': 1,
          'Index Cond': '(room_id = 123)',
          Filter: "((status)::text = 'UNREAD'::text)",
          'Rows Removed by Filter': 9500,
          'Shared Hit Blocks': 4100,
          'Shared Read Blocks': 320,
        },
        'Execution Time': 48.5,
      },
    ]);
    const summary = parseExplainPlan(json);
    const findings = analyzePlan(summary);
    const ext = findings.find((f) => f.ruleId === 'index-filter-extend')!;
    expect(ext).toBeDefined();
    expect(ext.sql).toContain('CREATE INDEX CONCURRENTLY');
    expect(ext.sql).toContain('room_id');
  });
});
