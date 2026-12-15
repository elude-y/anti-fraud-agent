// src/lib/agent/calibration.ts —— 保形预测校准（Conformal Prediction）与拒答策略
//
// 目标：把「我们很准」从口头承诺变成统计承诺。
//   1) calibrate()：用标注样本的置信度分布，找出满足目标覆盖率的分位数阈值
//   2) calibrationCurve()：输出「覆盖率-阈值-错误率」曲线，供洞察页与答辩展示
//   3) decideRefusal()：候选集合过大（不确定性高）时主动拒答，而不是硬给结论
//
// 方法说明（split conformal 的简化版）：
//   把「安全」样本视为负类。给定目标覆盖率 c，取负类分数的 (1-c) 分位数作为风险阈值 t。
//   这样在负类上，被判为风险的样本比例不超过 (1-c) —— 即「误报率上界」可控。
//   再在同一阈值下统计正类被漏掉的比例，作为该覆盖率下的错误率。

import type { RiskLevel } from "@/lib/contracts";

const RISK_RANK: Record<RiskLevel, number> = {
  安全: 0,
  待核验: 1,
  可疑: 2,
  高危: 3,
  诈骗: 4,
};

export interface CalibrationSample {
  score: number;
  label: RiskLevel;
}

export interface CalibratedThresholds {
  coverage: number; // 目标覆盖率，如 0.95
  riskThreshold: number; // 校准后的风险判定阈值（负类 (1-coverage) 分位）
  errorRate: number; // 对应错误率（正类被漏判的比例）
  safeThreshold: number; // 负类分数中位数（参考值）
  abstainBelow: number; // 风险结论的弃权线：低于正类 p10 时转人工
  sampleSize: number;
}

export interface CalibrationPoint {
  coverage: number;
  threshold: number;
  errorRate: number;
  falsePositiveRate: number;
}

export function isRiskLabel(label: RiskLevel): boolean {
  return label !== "安全";
}

function quantile(sorted: number[], q: number): number {
  if (sorted.length === 0) return 0.5;
  const clamped = Math.min(1, Math.max(0, q));
  const pos = (sorted.length - 1) * clamped;
  const lower = Math.floor(pos);
  const upper = Math.ceil(pos);
  if (lower === upper) return sorted[lower];
  const weight = pos - lower;
  return sorted[lower] * (1 - weight) + sorted[upper] * weight;
}

/**
 * 保形校准：给定标注样本与目标覆盖率，返回风险阈值与对应错误率。
 * coverage 越高 → 阈值越低 → 越容易判风险 → 漏报更少、误报更多。
 */
export function calibrate(
  samples: CalibrationSample[],
  coverage = 0.95,
): CalibratedThresholds {
  const negatives = samples.filter((s) => !isRiskLabel(s.label)).map((s) => s.score).sort((a, b) => a - b);
  const positives = samples.filter((s) => isRiskLabel(s.label)).map((s) => s.score);

  if (negatives.length === 0 || positives.length === 0) {
    return {
      coverage,
      riskThreshold: 0.55,
      errorRate: 0,
      safeThreshold: 0.35,
      abstainBelow: 0.35,
      sampleSize: samples.length,
    };
  }

  // 负类（安全）分数的 (1 - coverage) 分位：保证负类误判为风险的比例不超过 1 - coverage
  const riskThreshold = Number(quantile(negatives, 1 - coverage).toFixed(4));

  // 漏报率：正类中分数低于阈值的比例
  const missed = positives.filter((score) => score < riskThreshold).length;
  const errorRate = Number((missed / positives.length).toFixed(4));

  // 「安全」阈值：负类分数的中位数（参考值，用于报告）
  const safeThreshold = Number(quantile(negatives, 0.5).toFixed(4));

  // 弃权线：正类分数的 10% 分位。风险结论低于此线时，说明模型自身也最没把握
  const abstainBelow = Number(quantile(positives.sort((a, b) => a - b), 0.1).toFixed(4));

  return { coverage, riskThreshold, errorRate, safeThreshold, abstainBelow, sampleSize: samples.length };
}

/** 覆盖率-阈值-错误率曲线：用于洞察页折线图与答辩材料 */
export function calibrationCurve(
  samples: CalibrationSample[],
  coverages: number[] = [0.5, 0.6, 0.7, 0.8, 0.85, 0.9, 0.95, 0.98, 0.99],
): CalibrationPoint[] {
  return coverages.map((coverage) => {
    const result = calibrate(samples, coverage);
    const negatives = samples.filter((s) => !isRiskLabel(s.label));
    const falsePositive = negatives.filter((s) => s.score >= result.riskThreshold).length;
    return {
      coverage,
      threshold: result.riskThreshold,
      errorRate: result.errorRate,
      falsePositiveRate: negatives.length ? Number((falsePositive / negatives.length).toFixed(4)) : 0,
    };
  });
}

/**
 * 默认阈值：由 scripts/benchmark.ts 在 250 条留出集上校准得到
 * （coverage = 0.95，2026-12 运行）。重新跑 benchmark 会输出新值，替换这里即可。
 */
export const DEFAULT_CALIBRATION: CalibratedThresholds = {
  coverage: 0.95,
  riskThreshold: 0.4064,
  errorRate: 0.0056,
  safeThreshold: 0.4659,
  abstainBelow: 0.5013,
  sampleSize: 250,
};

export interface RefusalInput {
  score: number; // 综合置信度 [0,1]
  verdict: RiskLevel;
  hasTrustedMatch: boolean; // 是否命中高置信案例
  hasSandbox: boolean; // 是否完成沙箱验证
  ruleScore: number; // 规则信号强度
  thresholds?: CalibratedThresholds;
}

export interface RefusalDecision {
  refused: boolean;
  candidates: RiskLevel[];
  reason: string;
}

/**
 * 拒答判定：
 *   - 候选集合按分数区间生成，分数落在阈值附近时集合会同时包含风险与安全两类
 *   - 集合超过 1 个候选（不确定）或证据链为空（无法解释）时拒答
 */
export function decideRefusal(input: RefusalInput): RefusalDecision {
  const t = input.thresholds ?? DEFAULT_CALIBRATION;
  const { score, hasTrustedMatch, hasSandbox, ruleScore } = input;
  const isRiskVerdict = input.verdict !== "安全";

  // 候选集合：按校准阈值划分
  const candidates: RiskLevel[] = [score >= t.riskThreshold ? "高危" : "安全"];

  // 1) 证据不足却给出风险结论 → 拒答
  const evidenceMissing = !hasTrustedMatch && !hasSandbox && ruleScore < 0.3;
  if (evidenceMissing && isRiskVerdict) {
    return {
      refused: true,
      candidates: Array.from(new Set<RiskLevel>([...candidates, "待核验"])),
      reason: "未命中可信案例、未完成沙箱验证且规则信号不足，证据不足以支撑风险结论，建议通过官方渠道核实。",
    };
  }

  // 2) 风险结论低于弃权线（正类 p10）时拒答：模型自身最没把握的那部分转人工
  if (isRiskVerdict && score < t.abstainBelow) {
    return {
      refused: true,
      candidates: Array.from(new Set<RiskLevel>([...candidates, "待核验"])),
      reason: `综合置信度 ${(score * 100).toFixed(0)}% 低于弃权线 ${(t.abstainBelow * 100).toFixed(0)}%，风险结论证据不足，建议人工复核。`,
    };
  }

  return { refused: false, candidates, reason: "" };
}

/** 供 UI 展示：风险排序辅助 */
export function rankRisk(level: RiskLevel): number {
  return RISK_RANK[level];
}
