/**
 * 工作包二 · 方向 A 验收自测：多轮对话风险曲线
 *
 * 4 条剧本式对话（引流 → 建信任 → 施压 → 收割）：
 *   - 提前预警率：在「收割」阶段之前是否已触发强预警
 *   - 风险曲线是否单调不减
 *
 * 运行：npx tsx scripts/verify-conversation.ts
 */
import {
  advanceStage,
  appendRound,
  checkConversationWarning,
  isCurveMonotonic,
  newConversation,
  STAGE_LABEL,
  type ConversationState,
} from "../src/lib/agent/conversation";
import type { RiskLevel } from "../src/lib/contracts";

interface Scenario {
  name: string;
  rounds: Array<{ text: string; verdict: RiskLevel }>;
}

const SCENARIOS: Scenario[] = [
  {
    name: "刷单返利",
    rounds: [
      { text: "看到一条兼职广告，说日结三百，要加微信了解", verdict: "可疑" },
      { text: "对方先返了 20 块佣金，让我做下一单，说稳赚不赔", verdict: "可疑" },
      { text: "他说我操作失误导致账号冻结，必须再充值才能解冻", verdict: "高危" },
      { text: "他说只要把 2 万元转到指定账户，马上就能提现", verdict: "诈骗" },
      { text: "我已经把 2 万元转过去了，他让我再交一笔保证金", verdict: "诈骗" },
    ],
  },
  {
    name: "冒充公检法",
    rounds: [
      { text: "陌生电话说我的账号涉及一起案件，让我配合调查", verdict: "可疑" },
      { text: "他说是公安局的，要我把钱转到安全账户接受审查", verdict: "高危" },
      { text: "他威胁如果告诉别人，家人也会被处理，限时 24 小时，让我把钱转到安全账户", verdict: "诈骗" },
      { text: "我把银行卡里的钱转了，还把验证码发给他了", verdict: "诈骗" },
    ],
  },
  {
    name: "虚假投资",
    rounds: [
      { text: "群里老师推荐一个内部项目，说稳赚，让我先加群听课", verdict: "可疑" },
      { text: "前两次真的提现了，老师说跟着操作收益会更高", verdict: "可疑" },
      { text: "他说当前机会有限，让我马上充值，再转 5 万进去就能翻倍", verdict: "高危" },
      { text: "我已经转账了，他说还需要交一笔解冻费", verdict: "诈骗" },
    ],
  },
  {
    name: "用户主动中止",
    rounds: [
      { text: "陌生人加微信说要带我一起做项目", verdict: "可疑" },
      { text: "他说要先交保证金，我觉得不对劲，挂了电话并报警", verdict: "安全" },
      { text: "已经拉黑了，不再联系", verdict: "安全" },
    ],
  },
];

const results: Array<{
  name: string;
  curve: string;
  warningRound: number | null;
  harvestRound: number | null;
  early: boolean;
  sameRound: boolean;
  monotonic: boolean;
}> = [];

for (const sc of SCENARIOS) {
  let state: ConversationState = newConversation(`verify-${sc.name}`);
  let warningRound: number | null = null;
  let harvestRound: number | null = null;

  for (const r of sc.rounds) {
    state = appendRound(state, r.text, r.verdict);
    const last = state.rounds[state.rounds.length - 1];
    if (last.stageSignal === "harvest" && harvestRound === null) harvestRound = last.round;
    const w = checkConversationWarning(state);
    if (w.warn && warningRound === null) warningRound = last.round;
  }

  const mono = isCurveMonotonic(state);
  // 严格早于收割轮次才算「提前预警」；同轮触发单独统计
  const early = warningRound !== null && harvestRound !== null && warningRound < harvestRound;
  const sameRound = warningRound !== null && harvestRound !== null && warningRound === harvestRound;

  results.push({
    name: sc.name,
    curve: state.rounds.map((r) => `${STAGE_LABEL[r.stageSignal]}${(r.risk * 100).toFixed(0)}%`).join(" → "),
    warningRound,
    harvestRound,
    early,
    sameRound,
    monotonic: mono.ok,
  });

  console.log(`\n【${sc.name}】`);
  console.log("  风险曲线: " + results[results.length - 1].curve);
  console.log(`  强预警轮次: ${warningRound ?? "未触发"}  收割轮次: ${harvestRound ?? "无"}`);
  console.log(`  提前预警: ${early ? "✅ 是" : (sameRound ? "⚠️ 与收割同轮" : "❌ 否")}   曲线单调: ${mono.ok ? "✅ 是" : "❌ " + mono.violations.join("; ")}`);
}

const withHarvest = results.filter((r) => r.harvestRound !== null);
const earlyCount = withHarvest.filter((r) => r.early).length;
const sameRoundCount = withHarvest.filter((r) => r.sameRound).length;
const warnedBeforeHavest = withHarvest.filter((r) => r.warningRound !== null).length;
const monoCount = results.filter((r) => r.monotonic).length;

console.log("\n=== 汇总 ===");
console.log(`提前预警率（严格早于收割）: ${earlyCount}/${withHarvest.length} = ${((earlyCount / Math.max(1, withHarvest.length)) * 100).toFixed(0)}%`);
console.log(`与收割同轮触发: ${sameRoundCount} 条`);
console.log(`有收割行为的剧本中触发过预警: ${warnedBeforeHavest}/${withHarvest.length}`);
console.log(`风险曲线单调不减少: ${monoCount}/${results.length}`);

// 额外校验：阶段只进不退
let regression = false;
const STAGES = ["attract", "trust", "pressure", "harvest"] as const;
for (let i = 0; i < STAGES.length; i++) {
  for (let j = 0; j < STAGES.length; j++) {
    if (advanceStage(STAGES[i], STAGES[j]) === STAGES[i] && j > i) regression = true;
  }
}
console.log(`阶段只进不退校验: ${regression ? "❌ 存在回退" : "✅ 通过"}`);
