/**
 * 方向三 · 消融实验（ablation）
 *
 * 四组配置在同一 258 条留出集上对比，证明每个环节的增量价值：
 *   A 规则基线      —— 只看规则关键词分
 *   B 规则 + RAG    —— 现有主判定
 *   C 完整工作流    —— B + 保形校准拒答
 *   D 完整 + 反思   —— C + Critic 自检（证据冲突时降级为「待核验」）
 *
 * 运行：npx tsx scripts/eval-ablation.ts
 * 输出：src/lib/eval/ablation-result.json
 */
import fs from "node:fs";
import path from "node:path";
import dotenv from "dotenv";
dotenv.config({ path: path.join(__dirname, "../.env.local") });

import { decideRefusal, DEFAULT_CALIBRATION } from "../src/lib/agent/calibration";
import type { RiskLevel } from "../src/lib/contracts";
import { evaluateSample, binaryMetrics, type HoldoutSample } from "./lib/eval-core";

async function main() {
  const holdoutPath = path.join(process.cwd(), "data", "benchmark-holdout.json");
  const holdout = JSON.parse(fs.readFileSync(holdoutPath, "utf8")) as {
    version: string;
    total: number;
    samples: HoldoutSample[];
  };
  console.log(`留出集：${holdout.total} 条`);

  const cases = [];
  for (const sample of holdout.samples) cases.push(await evaluateSample(sample));
  console.log(`评测完成：${cases.length} 条`);

  const groupA = cases.map((c) => ({ label: c.label, verdict: c.ruleVerdict }));

  const groupB = cases.map((c) => ({ label: c.label, verdict: c.ragVerdict }));

  const groupC = cases.map((c) => {
    const refusal = decideRefusal({
      score: c.score,
      verdict: c.ragVerdict,
      hasTrustedMatch: c.hasTrustedMatch,
      hasSandbox: false,
      ruleScore: c.ruleScore,
      thresholds: DEFAULT_CALIBRATION,
    });
    return { label: c.label, verdict: c.ragVerdict, refused: refusal.refused };
  });

  const groupD = cases.map((c) => {
    // 反思自检（真 reflection.ts）：弱证据「可疑」降级待核验；「需补查沙箱」（离线无法补查）也转待核验。
    let verdict: RiskLevel = c.ragVerdict;
    const baseRefusal = decideRefusal({
      score: c.score,
      verdict,
      hasTrustedMatch: c.hasTrustedMatch,
      hasSandbox: false,
      ruleScore: c.ruleScore,
      thresholds: DEFAULT_CALIBRATION,
    });
    let refused = baseRefusal.refused;
    if (c.reflection?.action === "downgrade" || c.reflection?.action === "retry") {
      verdict = "待核验";
      refused = true;
    }
    return { label: c.label, verdict, refused };
  });

  const avgLatency = Math.round(cases.reduce((s, c) => s + c.latencyMs, 0) / cases.length);

  const result = {
    generatedAt: new Date().toISOString(),
    dataset: { version: holdout.version, total: holdout.total },
    avgLatencyMs: avgLatency,
    configs: [
      { id: "A", name: "规则基线", ...binaryMetrics(groupA) },
      { id: "B", name: "规则 + RAG", ...binaryMetrics(groupB) },
      { id: "C", name: "完整工作流（+校准拒答）", ...binaryMetrics(groupC) },
      { id: "D", name: "完整 + 反思自检", ...binaryMetrics(groupD) },
    ],
  };

  const out = path.join(process.cwd(), "src", "lib", "eval", "ablation-result.json");
  fs.mkdirSync(path.dirname(out), { recursive: true });
  fs.writeFileSync(out, JSON.stringify(result, null, 2), "utf8");

  console.log("");
  console.log("配置\t\t\tP\tR\tF1\t拒答\t覆盖率准确率");
  for (const c of result.configs) {
    console.log(
      `${c.id} ${c.name}\t${(c.precision * 100).toFixed(1)}%\t${(c.recall * 100).toFixed(1)}%\t${(c.f1 * 100).toFixed(1)}%\t${(c.refusalRate * 100).toFixed(1)}%\t${(c.accuracyOnCovered * 100).toFixed(1)}%`,
    );
  }
  console.log(`平均耗时：${avgLatency}ms`);
  console.log(`已写入 ${out}`);
}

main().catch((e) => {
  console.error("消融实验失败:", e);
  process.exit(1);
});
