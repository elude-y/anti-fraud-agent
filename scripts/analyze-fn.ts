/**
 * 漏报分析：把 benchmark 中「标为风险却判为安全」的样本逐条拆开，定位原因。
 *
 * 运行：npx tsx scripts/analyze-fn.ts
 * 输出：scripts/fn-analysis.md
 */
import fs from "node:fs";
import path from "node:path";
import dotenv from "dotenv";
dotenv.config({ path: path.join(__dirname, "../.env.local") });

import { normalize } from "../src/lib/agent/normalize";
import { computeRuleScore } from "../src/lib/agent/rules";
import { computeConfidence } from "../src/lib/agent/confidence";
import { deriveVerdict } from "../src/lib/agent/synthesize";
import { rag_search } from "../src/lib/rag/retrieve";
import type { RiskLevel } from "../src/lib/contracts";

interface HoldoutSample {
  id: string;
  input: string;
  label: RiskLevel;
  group: string;
}

interface FnCase {
  id: string;
  group: string;
  input: string;
  ruleScore: number;
  topSimilarity: number;
  score: number;
  verdict: RiskLevel;
  riskKeywords: string[];
  topMatch: string;
  reason: string;
}

/** 归因：给每条漏报打一个主要原因标签 */
function classify(c: Omit<FnCase, "reason">): string {
  if (c.ruleScore === 0 && c.topSimilarity < 0.5) return "规则与检索双弱（无任何信号）";
  if (c.ruleScore === 0) return "规则零命中（关键词未覆盖该话术）";
  if (c.ruleScore < 0.3 && c.topSimilarity < 0.6) return "规则弱信号 + 检索未达阈值";
  if (c.topSimilarity < 0.6) return "检索相似度不足 0.6（案例库缺同类）";
  return "其他";
}

async function main() {
  const holdout = JSON.parse(
    fs.readFileSync(path.join(process.cwd(), "data", "benchmark-holdout.json"), "utf8"),
  ) as { samples: HoldoutSample[] };

  const cases: FnCase[] = [];
  for (const sample of holdout.samples) {
    const normalized = await normalize(sample.input);
    const ruleScore = computeRuleScore(normalized);
    const rag = await rag_search(normalized.raw);
    const confidence = computeConfidence(rag.topSimilarity, rag.labelAgreement, rag.coverageScore, ruleScore);
    const verdict = deriveVerdict(confidence, rag.matches, null, normalized.raw);
    const isRiskLabel = sample.label !== "安全";
    if (!isRiskLabel || verdict !== "安全") continue;

    const base = {
      id: sample.id,
      group: sample.group,
      input: sample.input,
      ruleScore: Number(ruleScore.toFixed(2)),
      topSimilarity: Number(rag.topSimilarity.toFixed(3)),
      score: Number(confidence.score.toFixed(3)),
      verdict,
      riskKeywords: normalized.riskKeywords,
      topMatch: rag.matches[0] ? `${rag.matches[0].category}／${rag.matches[0].similarity.toFixed(2)}` : "无",
    };
    cases.push({ ...base, reason: classify(base) });
  }

  const byReason = new Map<string, FnCase[]>();
  for (const c of cases) {
    const list = byReason.get(c.reason) ?? [];
    list.push(c);
    byReason.set(c.reason, list);
  }
  const byGroup = new Map<string, number>();
  for (const c of cases) byGroup.set(c.group, (byGroup.get(c.group) ?? 0) + 1);

  const md: string[] = [];
  md.push("# 典型诈骗漏报分析");
  md.push("");
  md.push(`留出集 250 条中，标为风险却判为安全的样本：**${cases.length} 条**`);
  md.push("");
  md.push("## 按组分布");
  md.push("");
  md.push("| 分组 | 漏报数 |");
  md.push("| --- | --- |");
  for (const [g, n] of byGroup) md.push(`| ${g} | ${n} |`);
  md.push("");
  md.push("## 按原因归类");
  md.push("");
  md.push("| 原因 | 条数 |");
  md.push("| --- | --- |");
  for (const [reason, list] of [...byReason.entries()].sort((a, b) => b[1].length - a[1].length)) {
    md.push(`| ${reason} | ${list.length} |`);
  }
  md.push("");
  md.push("## 逐条明细");
  md.push("");
  md.push("| ID | 组 | 规则分 | top1 相似度 | 置信度 | 命中风险词 | 最相似案例 | 原因 |");
  md.push("| --- | --- | --- | --- | --- | --- | --- | --- |");
  for (const c of cases) {
    md.push(
      `| ${c.id} | ${c.group} | ${c.ruleScore} | ${c.topSimilarity} | ${c.score} | ${c.riskKeywords.join("、") || "无"} | ${c.topMatch} | ${c.reason} |`,
    );
  }
  md.push("");
  md.push("## 原文");
  md.push("");
  for (const c of cases) md.push(`- **${c.id}**（${c.group}）：${c.input}`);
  md.push("");

  fs.writeFileSync(path.join(process.cwd(), "scripts", "fn-analysis.md"), md.join("\n"), "utf8");

  console.log(`漏报 ${cases.length} 条`);
  for (const [reason, list] of [...byReason.entries()].sort((a, b) => b[1].length - a[1].length)) {
    console.log(`  ${reason}: ${list.length}`);
  }
  console.log("已写入 scripts/fn-analysis.md");
}

main().catch((e) => {
  console.error("分析失败:", e);
  process.exit(1);
});
