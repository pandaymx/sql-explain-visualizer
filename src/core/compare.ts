import type { MetricDelta, PlanComparison, PlanSummary } from '../types/explain';

function delta(before: number, after: number, lowerIsBetter: boolean): MetricDelta {
  const absDelta = after - before;
  const pctDelta = before > 0 ? ((after - before) / before) * 100 : after > 0 ? 100 : 0;
  const improved = lowerIsBetter ? after <= before : after >= before;
  return { before, after, absDelta, pctDelta, improved };
}

export function comparePlans(before: PlanSummary, after: PlanSummary): PlanComparison {
  const beforeTime = before.hasAnalyze ? before.executionTimeMs : before.totalCost;
  const afterTime = after.hasAnalyze ? after.executionTimeMs : after.totalCost;
  const speedupFactor = afterTime > 0 ? beforeTime / afterTime : beforeTime > 0 ? 999 : 1;

  const executionTime = delta(beforeTime, afterTime, true);
  const planningTime = delta(before.planningTimeMs, after.planningTimeMs, true);
  const sharedTotal = delta(before.totalBuffers.totalShared, after.totalBuffers.totalShared, true);
  const sharedRead = delta(before.totalBuffers.sharedRead, after.totalBuffers.sharedRead, true);
  const hitRatio = delta(before.totalBuffers.hitRatio, after.totalBuffers.hitRatio, false);
  const tempSpill = delta(before.totalBuffers.tempWritten, after.totalBuffers.tempWritten, true);
  const worstBiasFactor = delta(
    before.worstBias?.bias.factor ?? 1,
    after.worstBias?.bias.factor ?? 1,
    true,
  );
  const seqScanCount = delta(before.seqScanCount, after.seqScanCount, true);

  let verdict: PlanComparison['verdict'] = 'improved';
  let verdictTitle = '优化成效显著';
  let verdictSummary = '';

  if (
    speedupFactor >= 1.15 &&
    (sharedTotal.after <= sharedTotal.before || tempSpill.after < tempSpill.before)
  ) {
    verdict = 'improved';
    verdictTitle = `执行加速 ${speedupFactor >= 100 ? Math.round(speedupFactor) : speedupFactor.toFixed(1)}×`;
    verdictSummary = `耗时下降 ${Math.abs(executionTime.pctDelta).toFixed(1)}%，物理读变化 ${sharedRead.pctDelta.toFixed(1)}%，临时溢出减少 ${Math.max(0, tempSpill.before - tempSpill.after).toLocaleString('zh-CN')} blocks。`;
  } else if (speedupFactor < 0.9) {
    verdict = 'regressed';
    verdictTitle = `执行回退 ${(1 / Math.max(0.001, speedupFactor)).toFixed(1)}×`;
    verdictSummary = '优化后耗时上升，请检查是否引入了额外回表、误用索引或冷缓存干扰。';
  } else {
    verdict = 'mixed';
    verdictTitle = '指标小幅波动 / 互有增减';
    verdictSummary = '耗时变化幅度小于 15%，建议重点关注 Shared Read 与 Temp 溢出指标。';
  }

  return {
    before,
    after,
    executionTime,
    planningTime,
    speedupFactor,
    sharedTotal,
    sharedRead,
    hitRatio,
    tempSpill,
    worstBiasFactor,
    seqScanCount,
    verdict,
    verdictTitle,
    verdictSummary,
  };
}
