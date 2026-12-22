import { describe, expect, test } from 'bun:test';
import { extractJsonFromInput, parseExplainPlan } from '../src/core/parser';
import { PRESET_SAMPLES } from '../src/presets/samples';

describe('parser', () => {
  test('parses standard JSON array and computes exclusive time & buffers', () => {
    const preset = PRESET_SAMPLES[0];
    const summary = parseExplainPlan(preset.explainJson);

    expect(summary.hasAnalyze).toBe(true);
    expect(summary.hasBuffers).toBe(true);
    expect(summary.executionTimeMs).toBeCloseTo(416.32, 2);
    expect(summary.planningTimeMs).toBeCloseTo(0.84, 2);

    const sortNode = summary.allNodes.find((n) => n.nodeType === 'Sort')!;
    const scanNode = summary.allNodes.find((n) => n.nodeType === 'Seq Scan')!;

    expect(sortNode).toBeDefined();
    expect(scanNode).toBeDefined();

    // Sort exclusive time = 412.82 - 264.15 = 148.67
    expect(sortNode.exclusiveTimeMs).toBeCloseTo(148.67, 1);
    // Buffers are inclusive in PG JSON, so Sort exclusive sharedRead must be 0
    expect(sortNode.exclusiveBuffers.sharedRead).toBe(0);
    expect(sortNode.exclusiveBuffers.tempWritten).toBe(3856);
    expect(scanNode.exclusiveBuffers.sharedRead).toBe(19420);
    expect(sortNode.exclusiveIoReadTimeMs).toBe(0);
    expect(scanNode.exclusiveIoReadTimeMs).toBeCloseTo(168.42, 2);

    // Hit ratio = 8912 / (8912 + 19420) * 100
    expect(summary.totalBuffers.hitRatio).toBeCloseTo(31.46, 1);
    expect(summary.worstBias?.bias.factor).toBeGreaterThan(40);
    expect(summary.diskSpillNodes.length).toBe(1);
    expect(summary.ioReadTimeMs).toBeCloseTo(168.42, 2);
  });

  test('parses single JSON object without array wrapper', () => {
    const single = JSON.stringify({
      Plan: {
        'Node Type': 'Seq Scan',
        'Relation Name': 'users',
        'Total Cost': 12.5,
        'Plan Rows': 100,
        'Actual Total Time': 0.85,
        'Actual Rows': 98,
        'Actual Loops': 1,
        'Shared Hit Blocks': 10,
        'Shared Read Blocks': 0,
      },
      'Execution Time': 0.9,
    });
    const summary = parseExplainPlan(single);
    expect(summary.root.nodeType).toBe('Seq Scan');
    expect(summary.executionTimeMs).toBeCloseTo(0.9, 2);
    expect(summary.totalBuffers.hitRatio).toBe(100);
  });

  test('cleans psql wrapped output with QUERY PLAN header and + continuations', () => {
    const psqlOutput = `              QUERY PLAN
--------------------------------------
 [                                    +
   {                                  +
     "Plan": {                        +
       "Node Type": "Seq Scan",       +
       "Relation Name": "items",      +
       "Total Cost": 42.0,            +
       "Plan Rows": 100,              +
       "Actual Total Time": 1.25,     +
       "Actual Rows": 100,            +
       "Actual Loops": 1,             +
       "Shared Hit Blocks": 8,        +
       "Shared Read Blocks": 2        +
     },                               +
     "Execution Time": 1.40           +
   }                                  +
 ]
(1 row)`;
    const root = extractJsonFromInput(psqlOutput);
    expect(root.Plan['Node Type']).toBe('Seq Scan');
    const summary = parseExplainPlan(psqlOutput);
    expect(summary.totalBuffers.hitRatio).toBeCloseTo(80, 1);
  });

  test('handles parallel Gather without negative exclusive time and detects worker starvation', () => {
    const iosPreset = PRESET_SAMPLES.find((p) => p.id === 'pg18-ios-jit-parallel')!;
    const summary = parseExplainPlan(iosPreset.explainJson);

    const gather = summary.allNodes.find((n) => n.nodeType === 'Gather')!;
    const ios = summary.allNodes.find((n) => n.nodeType === 'Index Only Scan')!;

    expect(gather.exclusiveTimeMs).toBeGreaterThanOrEqual(0);
    expect(gather.workersPlanned).toBe(4);
    expect(gather.workersLaunched).toBe(1);
    expect(ios.indexSearches).toBe(14);
    expect(ios.heapFetches).toBe(48200);
    expect(summary.jit?.totalTimeMs).toBeCloseTo(44.6, 1);
  });

  test('marks Actual Loops = 0 nodes as neverExecuted', () => {
    const json = JSON.stringify([
      {
        Plan: {
          'Node Type': 'Append',
          'Total Cost': 20,
          'Plan Rows': 10,
          'Actual Total Time': 0.5,
          'Actual Rows': 5,
          'Actual Loops': 1,
          Plans: [
            {
              'Node Type': 'Seq Scan',
              'Relation Name': 'p_old',
              'Total Cost': 10,
              'Plan Rows': 5000,
              'Actual Total Time': 0,
              'Actual Rows': 0,
              'Actual Loops': 0,
            },
          ],
        },
        'Execution Time': 0.6,
      },
    ]);
    const summary = parseExplainPlan(json);
    const skipped = summary.allNodes.find((n) => n.relationName === 'p_old')!;
    expect(skipped.neverExecuted).toBe(true);
    expect(skipped.inclusiveTimeMs).toBe(0);
    expect(skipped.badges.some((b) => b.id === 'never-exec')).toBe(true);
    expect(summary.neverExecutedCount).toBe(1);
  });

  test('supports plan-only mode without ANALYZE', () => {
    const json = JSON.stringify([
      {
        Plan: {
          'Node Type': 'Seq Scan',
          'Relation Name': 'events',
          'Startup Cost': 0,
          'Total Cost': 4500,
          'Plan Rows': 20000,
          'Plan Width': 32,
        },
      },
    ]);
    const summary = parseExplainPlan(json);
    expect(summary.hasAnalyze).toBe(false);
    expect(summary.hasBuffers).toBe(false);
    expect(summary.totalCost).toBe(4500);
    expect(summary.root.exclusiveTimePct).toBeCloseTo(100, 1);
  });

  test('throws descriptive Chinese error on invalid input', () => {
    expect(() => extractJsonFromInput('')).toThrow(/为空/);
    expect(() => extractJsonFromInput('not valid json')).toThrow(/无法解析 JSON/);
    expect(() => extractJsonFromInput('{"foo": 1}')).toThrow(/未找到 "Plan"/);
  });
});
