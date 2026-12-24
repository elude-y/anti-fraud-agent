/**
 * Reflection 反思自检 · 作用证明脚本
 *
 * 在同一留出集上，逐样本记录：
 *   - 反思前结论（ragVerdict）与反思后结论（downgrade/retry → 待核验）
 *   - 反思触发了哪些检查（六项里哪些没通过）
 *   - 反思动作分布（accept / retry / downgrade）
 *
 * 并做 ON/OFF 对比：改判了多少条、改判样本的真实标签分布、时间与调用成本。
 *
 * 运行：npx tsx scripts/reflection-ablation.ts [--limit N]
 */
import fs from "node:fs";
import path from "node:path";
import dotenv from "dotenv";
dotenv.config({ path: path.join(__dirname, "../.env.local") });

import { evaluateSample, type HoldoutSample } from "./lib/eval-core";
import { runReflection } from "../src/lib/agent/reflection";
import type { RiskLevel } from "../src/lib/contracts";

function parseLimit(argv: string[]) {
  const i = argv.indexOf("--limit");
  return i >= 0 ? Number(argv[i + 1]) : 0;
}

const CHECK_LABELS: Record<string, string> = {
  evidence_coverage: "证据覆盖",
  tool_contradiction: "工具冲突",
  context_sufficiency: "上下文充分",
  overclaim: "无过度断言",
  prompt_injection: "提示词注入",
  action_safety: "处置安全",
};

async function main() {
  const limit = parseLimit(process.argv.slice(2));
  const holdoutPath = path.join(process.cwd(), "data", "benchmark-holdout.json");
  const holdout = JSON.parse(fs.readFileSync(holdoutPath, "utf8")) as { total: number; samples: HoldoutSample[] };
  const samples = limit > 0 ? holdout.samples.slice(0, limit) : holdout.samples;
  console.log(`留出集 ${holdout.total} 条，本次评估 ${samples.length} 条`);

  const rows: Array<{
    id: string;
    group: string;
    label: RiskLevel;
    before: RiskLevel;
    after: RiskLevel;
    action: string;
    failed: string[];
    changed: boolean;
  }> = [];

  for (const s of samples) {
    const c = await evaluateSample(s);
    const r = c.reflection;
    const failed = r?.checks.filter((ch) => !ch.passed).map((ch) => ch.id) ?? [];
    const action = r?.action ?? "none";
    const before = c.ragVerdict;
    const after = action === "downgrade" || action === "retry" ? "待核验" as RiskLevel : before;
    rows.push({ id: c.id, group: c.group, label: c.label, before, after, action, failed, changed: before !== after });
  }

  // 动作分布
  const byAction: Record<string, number> = {};
  for (const r of rows) byAction[r.action] = (byAction[r.action] ?? 0) + 1;

  // 检查触发分布
  const byCheck: Record<string, number> = {};
  for (const r of rows) for (const id of r.failed) byCheck[id] = (byCheck[id] ?? 0) + 1;

  // 改判样本
  const changed = rows.filter((r) => r.changed);
  const changedByLabel: Record<string, number> = {};
  for (const r of changed) changedByLabel[r.label] = (changedByLabel[r.label] ?? 0) + 1;
  const changedByGroup: Record<string, number> = {};
  for (const r of changed) changedByGroup[r.group] = (changedByGroup[r.group] ?? 0) + 1;

  // 反思时间成本微基准：runReflection 是 6 条确定性规则，无 LLM 调用
  const t0 = performance.now();
  for (let i = 0; i < 10000; i++) {
    runReflection({ input: "测试", verdict: "可疑", confidence: 0.5, ruleScore: 0.1, summary: "", suggestion: "请核实", ragMatch: null, sandbox: null, hasUrl: false });
  }
  const perCallMs = Number(((performance.now() - t0) / 10000).toFixed(3));

  // 输出
  const report: string[] = [];
  const line = (s: string) => { console.log(s); report.push(s); };
  line("=".repeat(64));
  line("Reflection 反思自检 · 作用证明");
  line("=".repeat(64));
  line(`样本数：${rows.length}`);
  line(`动作分布：${Object.entries(byAction).map(([k, v]) => `${k}=${v}`).join("  ")}`);
  line(`反思改判（结论变化）：${changed.length} 条（占 ${(changed.length / rows.length * 100).toFixed(1)}%）`);
  line("");
  line("六项检查触发（未通过）分布：");
  for (const [id, n] of Object.entries(byCheck).sort((a, b) => b[1] - a[1])) {
    line(`  ${CHECK_LABELS[id] ?? id}(${id}): ${n} 条`);
  }
  line("");
  line("改判样本的真实标签分布：");
  for (const [label, n] of Object.entries(changedByLabel)) line(`  ${label}: ${n} 条`);
  line("");
  line("改判样本的分组分布：");
  for (const [g, n] of Object.entries(changedByGroup)) line(`  ${g}: ${n} 条`);
  line("");
  line(`反思自身耗时：约 ${perCallMs} ms/条（确定性规则，无 LLM、无 token 消耗）`);
  line("（「retry 补查」仅在线链路触发，会额外增加 1 次沙箱/检索工具调用，受 tool-budget ≤5 约束）");
  line("");

  // 具体案例（前 3 个改判样本）
  line("── 具体案例（反思前后） ──");
  for (const r of changed.slice(0, 3)) {
    const s = samples.find((x) => x.id === r.id);
    line(`样本 ${r.id} [${r.group}]`);
    line(`  原文：${(s?.input ?? "").slice(0, 80)}${(s?.input?.length ?? 0) > 80 ? "…" : ""}`);
    line(`  真实标签：${r.label}`);
    line(`  反思前结论：${r.before}  →  反思后结论：${r.after}`);
    line(`  触发的检查：${r.failed.map((id) => CHECK_LABELS[id] ?? id).join("、") || "无"}`);
    line("");
  }

  const out = path.join(process.cwd(), ".safeagent-eval", "reflection-ablation.txt");
  fs.mkdirSync(path.dirname(out), { recursive: true });
  fs.writeFileSync(out, report.join("\n"), "utf8");
  console.log(`\n已写入 ${out}`);
}

main().catch((e) => {
  console.error("Reflection 消融失败:", e);
  process.exit(1);
});
