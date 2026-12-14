/**
 * 方向三 · 评测基准（benchmark）
 *
 * 在 250 条留出集上跑完整判定链路，输出二分类 P/R/F1（按分组）、五级混淆矩阵、
 * 拒答率、时延分位、保形校准阈值与「覆盖率-错误率」曲线。
 *
 * 运行：npx tsx scripts/benchmark.ts
 * 输出：src/lib/eval/benchmark-result.json、scripts/benchmark-report.md
 */
import fs from "node:fs";
import path from "node:path";
import dotenv from "dotenv";
dotenv.config({ path: path.join(__dirname, "../.env.local") });

import { calibrate, calibrationCurve } from "../src/lib/agent/calibration";
import type { RiskLevel } from "../src/lib/contracts";
import { evaluateSample, binaryMetrics, percentile, type HoldoutSample } from "./lib/eval-core";

const LEVELS: RiskLevel[] = ["安全", "待核验", "可疑", "高危", "诈骗"];

async function main() {
  const holdoutPath = path.join(process.cwd(), "data", "benchmark-holdout.json");
  const holdout = JSON.parse(fs.readFileSync(holdoutPath, "utf8")) as {
    version: string;
    total: number;
    samples: HoldoutSample[];
  };
  console.log(`留出集：${holdout.total} 条（${holdout.version}）`);

  const cases = [];
  for (const sample of holdout.samples) {
    cases.push(await evaluateSample(sample));
    if (cases.length % 50 === 0) console.log(`  已评测 ${cases.length}/${holdout.samples.length}`);
  }

  const rows = cases.map((c) => ({
    id: c.id,
    group: c.group,
    label: c.label,
    verdict: c.ragVerdict,
    score: c.score,
    refused: c.refused,
    degraded: c.degraded,
    latencyMs: c.latencyMs,
  }));

  const groups = Array.from(new Set(rows.map((r) => r.group)));
  const perGroup = groups.map((g) => ({ group: g, size: rows.filter((r) => r.group === g).length, ...binaryMetrics(rows.filter((r) => r.group === g)) }));
  const overall = binaryMetrics(rows);

  const matrix: Record<string, Record<string, number>> = {};
  for (const label of LEVELS) matrix[label] = Object.fromEntries(LEVELS.map((l) => [l, 0]));
  for (const r of rows) matrix[r.label][r.verdict] += 1;

  const latencies = rows.map((r) => r.latencyMs);
  const calibrationSamples = rows.map((r) => ({ score: r.score, label: r.label }));
  const calibrated = calibrate(calibrationSamples, 0.95);
  const curve = calibrationCurve(calibrationSamples);

  const result = {
    generatedAt: new Date().toISOString(),
    dataset: { version: holdout.version, total: holdout.total, groups },
    overall,
    perGroup,
    confusionMatrix: matrix,
    refusalRate: overall.refusalRate,
    degradedRate: Number((rows.filter((r) => r.degraded).length / rows.length).toFixed(4)),
    latency: { p50: percentile(latencies, 0.5), p95: percentile(latencies, 0.95), max: Math.max(...latencies) },
    calibration: { thresholds: calibrated, curve },
    rows,
  };

  const jsonOut = path.join(process.cwd(), "src", "lib", "eval", "benchmark-result.json");
  fs.mkdirSync(path.dirname(jsonOut), { recursive: true });
  fs.writeFileSync(jsonOut, JSON.stringify(result, null, 2), "utf8");

  const md: string[] = [];
  md.push("# 方向三 · 评测基准报告");
  md.push("");
  md.push(`- 生成时间：${result.generatedAt}`);
  md.push(`- 留出集：${holdout.total} 条（v${holdout.version}）`);
  md.push(`- 拒答率：${(overall.refusalRate * 100).toFixed(1)}%`);
  md.push(`- 检索降级率：${(result.degradedRate * 100).toFixed(1)}%（降级样本未隐藏）`);
  md.push(`- 时延：P50 ${result.latency.p50}ms / P95 ${result.latency.p95}ms / Max ${result.latency.max}ms`);
  md.push("");
  md.push("## 总体（风险 vs 非风险）");
  md.push("");
  md.push("| 指标 | 值 |");
  md.push("| --- | --- |");
  md.push(`| TP / FP / TN / FN | ${overall.tp} / ${overall.fp} / ${overall.tn} / ${overall.fn} |`);
  md.push(`| Precision | ${(overall.precision * 100).toFixed(1)}% |`);
  md.push(`| Recall | ${(overall.recall * 100).toFixed(1)}% |`);
  md.push(`| F1 | ${(overall.f1 * 100).toFixed(1)}% |`);
  md.push(`| Accuracy | ${(overall.accuracy * 100).toFixed(1)}% |`);
  md.push("");
  md.push("## 分组（单类分组 P/R 无定义时记 N/A）");
  md.push("");
  md.push("| 分组 | 样本 | 正例 | Precision | Recall | F1 |");
  md.push("| --- | --- | --- | --- | --- | --- |");
  for (const g of perGroup) {
    const fmt = (v: number) => (g.positives === 0 ? "N/A" : `${(v * 100).toFixed(1)}%`);
    md.push(`| ${g.group} | ${g.size} | ${g.positives} | ${fmt(g.precision)} | ${fmt(g.recall)} | ${fmt(g.f1)} |`);
  }
  md.push("");
  md.push("## 混淆矩阵（行=真实，列=预测）");
  md.push("");
  md.push(`| 真实 \\ 预测 | ${LEVELS.join(" | ")} |`);
  md.push(`| --- | ${LEVELS.map(() => "---").join(" | ")} |`);
  for (const label of LEVELS) {
    md.push(`| ${label} | ${LEVELS.map((l) => matrix[label][l]).join(" | ")} |`);
  }
  md.push("");
  md.push("## 保形校准（95% 覆盖率）");
  md.push("");
  md.push(`- 风险阈值：${calibrated.riskThreshold}`);
  md.push(`- 安全阈值：${calibrated.safeThreshold}`);
  md.push(`- 对应错误率：${(calibrated.errorRate * 100).toFixed(1)}%`);
  md.push("");
  md.push("| 目标覆盖率 | 阈值 | 漏报率 | 误报率 |");
  md.push("| --- | --- | --- | --- |");
  for (const p of curve) {
    md.push(
      `| ${(p.coverage * 100).toFixed(0)}% | ${p.threshold} | ${(p.errorRate * 100).toFixed(1)}% | ${(p.falsePositiveRate * 100).toFixed(1)}% |`,
    );
  }
  md.push("");

  fs.writeFileSync(path.join(process.cwd(), "scripts", "benchmark-report.md"), md.join("\n"), "utf8");

  console.log("");
  console.log(`总体 P/R/F1：${(overall.precision * 100).toFixed(1)}% / ${(overall.recall * 100).toFixed(1)}% / ${(overall.f1 * 100).toFixed(1)}%`);
  console.log(`拒答率：${(overall.refusalRate * 100).toFixed(1)}%`);
  console.log(`时延 P50/P95：${result.latency.p50}ms / ${result.latency.p95}ms`);
  console.log(`校准(95%)：阈值 ${calibrated.riskThreshold}，错误率 ${(calibrated.errorRate * 100).toFixed(1)}%`);
  console.log(`已写入 ${jsonOut}`);
}

main().catch((e) => {
  console.error("评测失败:", e);
  process.exit(1);
});
