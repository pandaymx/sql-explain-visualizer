import { describe, expect, test } from 'bun:test';
import { comparePlans } from '../src/core/compare';
import { parseExplainPlan } from '../src/core/parser';
import { PRESET_SAMPLES } from '../src/presets/samples';

describe('compare', () => {
  test('computes speedup, buffer reduction, and temp spill elimination on Preset 1 before/after', () => {
    const preset = PRESET_SAMPLES[0];
    const before = parseExplainPlan(preset.explainJson);
    const after = parseExplainPlan(preset.afterExplainJson!);
    const diff = comparePlans(before, after);

    expect(diff.verdict).toBe('improved');
    expect(diff.speedupFactor).toBeGreaterThan(100);
    expect(diff.executionTime.improved).toBe(true);
    expect(diff.sharedRead.after).toBe(0);
    expect(diff.sharedRead.improved).toBe(true);
    expect(diff.tempSpill.after).toBe(0);
    expect(diff.hitRatio.after).toBe(100);
    expect(diff.seqScanCount.before).toBe(1);
    expect(diff.seqScanCount.after).toBe(0);
  });
});
