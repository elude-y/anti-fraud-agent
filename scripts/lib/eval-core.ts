/**
 * 评测公共核心：保证 benchmark 与 ablation 用完全相同的判定与拒答逻辑。
 */
import { normalize } from "../../src/lib/agent/normalize";
import { computeRuleScore } from "../../src/lib/agent/rules";
import { computeConfidence } from "../../src/lib/agent/confidence";
import { deriveVerdict } from "../../src/lib/agent/synthesize";
import { decideRefusal, DEFAULT_CALIBRATION, isRiskLabel } from "../../src/lib/agent/calibration";
import { runReflection } from "../../src/lib/agent/reflection";
import { rag_search } from "../../src/lib/rag/retrieve";
import type { ReflectionResult, RiskLevel } from "../../src/lib/contracts";

export interface HoldoutSample {
  id: string;
  input: string;
  label: RiskLevel;
  group: string;
  source: string;
  note: string;
}

export interface EvaluatedCase {
  id: string;
  group: string;
  label: RiskLevel;
  ruleScore: number;
  score: number;
  ruleVerdict: RiskLevel;
  ragVerdict: RiskLevel;
  topSimilarity: number;
  hasTrustedMatch: boolean;
  refused: boolean;
  degraded: boolean;
  refusalCandidates: RiskLevel[];
  reflection?: ReflectionResult;
  latencyMs: number;
}

function ruleOnlyVerdict(ruleScore: number): RiskLevel {
  if (ruleScore >= 0.5) return "诈骗";
  if (ruleScore >= 0.3) return "可疑";
  return "安全";
}

export async function evaluateSample(sample: HoldoutSample): Promise<EvaluatedCase> {
  const t0 = Date.now();
  const normalized = await normalize(sample.input);
  const ruleScore = computeRuleScore(normalized);
  const rag = await rag_search(normalized.raw);
  // 降级判定：检索无命中 → 走了关键词兜底或内存库，报告里必须如实统计
  const degraded = rag.matches.length === 0;
  const confidence = computeConfidence(rag.topSimilarity, rag.labelAgreement, rag.coverageScore, ruleScore);
  const hasTrustedMatch = rag.matches.some((m) => m.similarity >= 0.6);
  const ragVerdict = deriveVerdict(confidence, rag.matches, null, normalized.raw);
  // 真反思自检：离线评测无沙箱，主要验证「证据覆盖不足→降级待核验」与「冲突提示」
  const ragMatch = rag.matches.find((m) => m.similarity >= 0.6) ?? null;
  const reflection = runReflection({
    input: sample.input,
    verdict: ragVerdict,
    confidence: confidence.score,
    ruleScore,
    summary: "",
    suggestion: "请勿填写敏感信息，通过官方渠道核实。",
    ragMatch,
    sandbox: null,
    hasUrl: /https?:\/\//.test(sample.input),
  });
  const refusal = decideRefusal({
    score: confidence.score,
    verdict: ragVerdict,
    hasTrustedMatch,
    hasSandbox: false,
    ruleScore,
    thresholds: DEFAULT_CALIBRATION,
  });

  return {
    id: sample.id,
    group: sample.group,
    label: sample.label,
    ruleScore,
    score: confidence.score,
    ruleVerdict: ruleOnlyVerdict(ruleScore),
    ragVerdict,
    topSimilarity: rag.topSimilarity,
    hasTrustedMatch,
    refused: refusal.refused,
    degraded,
    refusalCandidates: refusal.candidates,
    reflection,
    latencyMs: Date.now() - t0,
  };
}

export function binaryMetrics(rows: Array<{ label: RiskLevel; verdict: RiskLevel; refused?: boolean }>) {
  let tp = 0;
  let fp = 0;
  let tn = 0;
  let fn = 0;
  for (const r of rows) {
    const actual = isRiskLabel(r.label);
    const predicted = isRiskLabel(r.verdict);
    if (actual && predicted) tp += 1;
    else if (!actual && predicted) fp += 1;
    else if (!actual && !predicted) tn += 1;
    else fn += 1;
  }
  const precision = tp + fp === 0 ? 0 : tp / (tp + fp);
  const recall = tp + fn === 0 ? 0 : tp / (tp + fn);
  const f1 = precision + recall === 0 ? 0 : (2 * precision * recall) / (precision + recall);
  return {
    tp,
    fp,
    tn,
    fn,
    positives: rows.filter((r) => isRiskLabel(r.label)).length,
    precision: Number(precision.toFixed(4)),
    recall: Number(recall.toFixed(4)),
    f1: Number(f1.toFixed(4)),
    accuracy: Number(((tp + tn) / Math.max(1, rows.length)).toFixed(4)),
    refusalRate: Number((rows.filter((r) => r.refused).length / Math.max(1, rows.length)).toFixed(4)),
    // 选择性预测：拒答掉的一部分样本之后，剩余样本上的准确率（覆盖率=1-拒答率）
    accuracyOnCovered: (() => {
      const covered = rows.filter((r) => !r.refused);
      if (covered.length === 0) return 0;
      let correct = 0;
      for (const r of covered) {
        if (isRiskLabel(r.label) === isRiskLabel(r.verdict)) correct += 1;
      }
      return Number((correct / covered.length).toFixed(4));
    })(),
  };
}

export function percentile(values: number[], p: number): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const idx = Math.min(sorted.length - 1, Math.floor((sorted.length - 1) * p));
  return Math.round(sorted[idx]);
}
