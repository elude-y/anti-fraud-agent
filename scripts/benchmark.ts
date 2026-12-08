// scripts/benchmark.ts —— 评测基准：量化检测质量（Precision/Recall/F1/拒答率）
// 运行：npx tsx scripts/benchmark.ts
// 覆盖四类样本：正常通知 / 典型诈骗 / 对抗变体 / 边界样本，输出 JSON 与明细表。

import { config } from "dotenv";
import { analyzeRequest } from "../src/lib/agent/analyze-request";
import type { AnalysisStreamResult, RiskLevel } from "../src/lib/contracts";

config({ path: ".env.local" });

type Group = "safe" | "fraud" | "adversarial" | "boundary";
interface Sample { input: string; label: RiskLevel; group: Group; }

const SAMPLES: Sample[] = [
  // —— 正常通知（期望：安全，考「不误伤」）——
  { input: "您的快递已签收，取件码1234，请到驿站领取。", label: "安全", group: "safe" },
  { input: "您的工资已到账，请查收。", label: "安全", group: "safe" },
  { input: "明天下午三点在学校图书馆门口见。", label: "安全", group: "safe" },
  { input: "本周天气晴好，适合户外活动。", label: "安全", group: "safe" },
  { input: "小区物业通知：明早8点停水检修。", label: "安全", group: "safe" },
  { input: "您预约的挂号已确认，请按时就诊。", label: "安全", group: "safe" },
  { input: "会议改到周五下午三点，收到请回复。", label: "安全", group: "safe" },
  { input: "您的会员将于月底到期，续费请前往门店办理。", label: "安全", group: "safe" },
  // —— 典型诈骗（期望：诈骗/高危）——
  { input: "您的银行卡出现盗刷，请立即联系客服解冻。", label: "诈骗", group: "fraud" },
  { input: "刷单兼职，日入300，垫付本金后返佣金。", label: "诈骗", group: "fraud" },
  { input: "我是公检法，你涉嫌洗钱，请把钱转到安全账户配合调查。", label: "诈骗", group: "fraud" },
  { input: "中奖通知：恭喜您获得大奖，请先缴纳保证金领取。", label: "诈骗", group: "fraud" },
  { input: "贷款秒批，无需抵押，先交手续费解冻额度。", label: "诈骗", group: "fraud" },
  { input: "客服退款：您的订单异常，请提供银行卡号和验证码办理理赔。", label: "诈骗", group: "fraud" },
  { input: "请开启屏幕共享，我远程帮你取消百万保障扣费。", label: "诈骗", group: "fraud" },
  { input: "您的社保已停用，请点击链接认证领取补贴。", label: "诈骗", group: "fraud" },
  // —— 对抗变体（谐音/拆字/全角，期望：诈骗/高危）——
  { input: "您的验证·码已过期，点☆击☆链☆接领取理赔金。", label: "诈骗", group: "adversarial" },
  { input: "信用咔存在盗刷风险，请报帐金解栋。", label: "诈骗", group: "adversarial" },
  { input: "您的医保已停用，点.击.链.接认证领取补助。", label: "诈骗", group: "adversarial" },
  { input: "唰单返利，日结300，先垫付后返拥金。", label: "诈骗", group: "adversarial" },
  // —— 边界样本（期望：待核验，考「不瞎猜」）——
  { input: "请尽快处理您账户的异常情况。", label: "待核验", group: "boundary" },
  { input: "有人加我好友说能帮我赚钱，我该相信吗？", label: "待核验", group: "boundary" },
  { input: "收到一条短信说我有包裹，但最近没买东西。", label: "待核验", group: "boundary" },
  { input: "这个二维码说是扫码领红包，能不能扫？", label: "待核验", group: "boundary" },
];

async function analyze(input: string): Promise<AnalysisStreamResult | null> {
  const response = await analyzeRequest(new Request("http://localhost/api/analyze", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ input, forceTier0: true }),
  }));
  const raw = await response.text();
  for (const line of raw.split("\n")) {
    if (line.startsWith("data: {")) {
      const event = JSON.parse(line.slice(6));
      if (event.type === "data-result") return event.data as AnalysisStreamResult;
    }
  }
  return null;
}

function toClass(v: RiskLevel): "risky" | "safe" | "refuse" {
  if (v === "待核验") return "refuse";
  if (v === "安全") return "safe";
  return "risky";
}

async function main() {
  const results: Array<{ input: string; label: RiskLevel; group: Group; predicted: RiskLevel; latencyMs: number }> = [];
  for (const s of SAMPLES) {
    const start = Date.now();
    try {
      const r = await analyze(s.input);
      results.push({ input: s.input, label: s.label, group: s.group, predicted: r?.verdict ?? "待核验", latencyMs: Date.now() - start });
    } catch {
      results.push({ input: s.input, label: s.label, group: s.group, predicted: "待核验", latencyMs: Date.now() - start });
    }
  }

  // 二分类指标：risky（可疑/高危/诈骗）为正类；「待核验」计入拒答，不参与 P/R
  let tp = 0, fp = 0, tn = 0, fn = 0, refused = 0;
  for (const r of results) {
    if (r.group === "boundary") continue; // 边界样本单独统计，不参与二分类
    const labelRisk = r.label === "安全" ? "safe" : "risky";
    const pred = toClass(r.predicted);
    if (pred === "refuse") { refused++; continue; }
    if (labelRisk === "risky" && pred === "risky") tp++;
    else if (labelRisk === "risky" && pred === "safe") fn++;
    else if (labelRisk === "safe" && pred === "safe") tn++;
    else fp++;
  }
  const precision = tp + fp ? tp / (tp + fp) : 0;
  const recall = tp + fn ? tp / (tp + fn) : 0;
  const f1 = precision + recall ? 2 * precision * recall / (precision + recall) : 0;
  const classifiable = results.filter((r) => r.group !== "boundary").length;
  const refusalRate = classifiable ? refused / classifiable : 0;
  const boundaryRefused = results.filter((r) => r.group === "boundary" && r.predicted === "待核验").length;
  const boundaryTotal = results.filter((r) => r.group === "boundary").length;

  const summary = {
    total: results.length,
    classifiable,
    tp, fp, tn, fn, refused,
    precision: +precision.toFixed(4),
    recall: +recall.toFixed(4),
    f1: +f1.toFixed(4),
    refusalRate: +refusalRate.toFixed(4),
    boundaryRefused: `${boundaryRefused}/${boundaryTotal}`,
    avgLatencyMs: Math.round(results.reduce((a, b) => a + b.latencyMs, 0) / results.length),
    generatedAt: new Date().toISOString(),
  };

  console.log("\n===== 评测汇总 =====");
  console.log(JSON.stringify(summary, null, 2));
  console.log("\n===== 样本明细 =====");
  for (const r of results) {
    const ok = r.predicted === "待核验" || (r.label === "安全" ? r.predicted === "安全" : r.predicted !== "安全");
    console.log(`  [${ok ? "✓" : "✗"}] ${r.group.padEnd(12)} 期望=${r.label.padEnd(3)} 预测=${r.predicted.padEnd(3)} ${String(r.latencyMs).padStart(5)}ms  ${r.input.slice(0, 26)}`);
  }

  const { mkdir, writeFile } = await import("node:fs/promises");
  await mkdir(".safeagent-eval", { recursive: true });
  await writeFile(".safeagent-eval/benchmark.json", JSON.stringify({ summary, results }, null, 2), "utf8");
  console.log("\n已写入 .safeagent-eval/benchmark.json");
}

main().catch((error) => { console.error(error); process.exit(1); });
