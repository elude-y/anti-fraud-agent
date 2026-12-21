import { buildCitedClaims } from "../src/lib/agent/citation";
import { AgentTraceBuilder } from "../src/lib/agent/trace";
import { runReflection, type ReflectionContext } from "../src/lib/agent/reflection";
import { ToolCallBudget } from "../src/lib/agent/tool-budget";
import { guardModelSignal } from "../src/lib/agent/model-signal";
import { createResearchState, runReActResearchLoop } from "../src/lib/agent/react";
import { finalizeVerdict } from "../src/lib/agent/synthesize";
import { normalize } from "../src/lib/agent/normalize";
import type { EvidenceNode } from "../src/lib/contracts";

const context: ReflectionContext = {
  input: "https://unknown-service.example/login",
  verdict: "高危",
  confidence: 0.2,
  ruleScore: 0,
  summary: "当前证据不足。",
  suggestion: "请勿填写敏感信息，通过官方渠道核实。",
  ragMatch: null,
  sandbox: null,
  hasUrl: true,
};

const first = runReflection(context);
if (first.action !== "retry" || first.retrySuggestion?.tool !== "sandbox_analyze") {
  throw new Error(`首次反思应返回一次 sandbox_analyze 补查，实际为 ${first.action}`);
}
const second = runReflection({ ...context, retryAttempted: true });
if (second.action !== "downgrade" || second.suggestedVerdict !== "待核验") {
  throw new Error(`补查后仍无证据时应降级，实际为 ${second.action}`);
}

const safeSandbox = {
  source: "tier0" as const,
  latencyMs: 1,
  result: {
    redirectChain: [{ url: "https://trusted.example/", status: 200 }],
    finalUrl: "https://trusted.example/",
    formFields: [],
    jsBehaviors: [],
    iocHits: [],
    verdict: "安全",
  },
  providers: { urlscan: "not-configured" as const, virustotal: "not-configured" as const },
  fallbackReasons: [],
};
const conflictReflection = runReflection({
  ...context,
  verdict: "高危",
  ruleScore: 0.6,
  sandbox: safeSandbox,
  hasUrl: true,
  summary: "可信域名命中，但消息包含高风险话术。",
});
if (!conflictReflection.conflict || conflictReflection.conflict.id !== "trusted-domain-vs-content-risk") {
  throw new Error("可信域名与高风险话术并存时必须生成证据冲突");
}
const evidence: EvidenceNode[] = [
  { id: "input-1", type: "input", label: "输入规范化", payload: {}, ts: 1 },
  { id: "rag-1", type: "rag", label: "案例检索", payload: {}, ts: 2 },
  { id: "sandbox-1", type: "sandbox", label: "沙箱验证", payload: {}, ts: 3 },
  { id: "synthesis-1", type: "synthesis", label: "综合研判", payload: {}, ts: 4 },
  { id: "conclusion-1", type: "conclusion", label: "研判结论", payload: {}, ts: 5 },
];
const claims = buildCitedClaims("输入包含风险话术。沙箱检查页面跳转。", evidence, 0.8);
if (!claims.length || claims.some((claim) => claim.evidenceIds.length === 0)) {
  throw new Error("逐句引用必须为每条 claim 提供证据 id");
}
if (claims.some((claim) => claim.evidenceIds.every((id) => id.startsWith("synthesis-") || id.startsWith("conclusion-")))) {
  throw new Error("逐句引用不能只引用综合研判或结论节点");
}

const trace = new AgentTraceBuilder("run-contract");
const stepId = trace.start("reflection", "反思自检");
trace.finish(stepId, { outputSummary: "可审计摘要" });
const snapshot = trace.snapshot();
if (snapshot.length !== 1 || snapshot[0].status !== "success" || snapshot[0].durationMs === undefined) {
  throw new Error("Agent 轨迹未正确记录完成状态");
}

// 预算硬约束：即使规划器持续要求调用，也绝不突破 5 次。
const budget = new ToolCallBudget(50);
if (budget.limit !== 5) throw new Error(`预算上限必须硬限制为 5，实际为 ${budget.limit}`);
for (let index = 0; index < 5; index += 1) {
  if (!budget.claim("rag_search")) throw new Error("第 5 次以内应允许扣费");
}
if (budget.claim("rag_search")) throw new Error("第 6 次工具调用必须被预算管理器拒绝");
const budgetSnapshot = budget.snapshot();
if (!budgetSnapshot.exhausted || budgetSnapshot.used !== 5 || budgetSnapshot.remaining !== 0) {
  throw new Error("预算快照未正确反映硬约束");
}

async function verifyReActAndModelSignal() {
const normalized = await normalize("客服要求提供银行卡和验证码");
const research = createResearchState({
  normalized,
  redactedInput: normalized.raw,
  rawInput: normalized.raw,
  forceTier0: true,
  variant: "full",
  ruleScore: 0.8,
  prevention: false,
  routine: false,
  budgetLimit: 5,
});
const exhaustedLoop = await runReActResearchLoop(research, {
  planner: async () => ({ action: "call_tool", planner: "rule", tool: "rag_search", query: normalized.raw, reason: "持续要求补查" }),
  judge: () => ({ sufficient: false, stop: false, reason: "模拟证据不足" }),
  execute: async (request) => ({ ok: true, tool: request.tool, latencyMs: 1, summary: "模拟观察", data: { matches: [], topSimilarity: 0, labelAgreement: 0, coverageScore: 0 } }),
});
if (exhaustedLoop.stopReason !== "budget_exhausted" || exhaustedLoop.state.budget.usedCount !== 5) {
  throw new Error("ReAct 循环未在 5 次后自动收敛为预算耗尽");
}

const candidates = [
  { id: "E1", text: "客服要求提供银行卡和验证码", source: "input" as const },
  { id: "E2", text: "规则命中风险词：银行卡、验证码。", source: "rule" as const },
];
const acceptedModel = guardModelSignal({
  mode: "few-shot",
  provider: "few-shot",
  model: "contract-model",
  verdict: "诈骗",
  category: "银行卡认证",
  evidence: ["E1", "E2"],
  suggestion: "请勿提供验证码。",
  latencyMs: 1,
  inputTokens: 1,
  outputTokens: 1,
}, {
  redactedInput: normalized.raw,
  candidates,
  existingRiskLevel: "可疑",
  ruleScore: 0.8,
  hasRiskRag: false,
  hasRiskSandbox: false,
});
if (!acceptedModel.accepted || acceptedModel.effectiveVerdict !== "高危") {
  throw new Error("专用模型信号应被接受，且不得比现有确定性风险一次跳升超过一级");
}
const rejectedModel = guardModelSignal({
  mode: "few-shot",
  provider: "few-shot",
  model: "contract-model",
  verdict: "诈骗",
  category: "其他",
  evidence: ["E99"],
  suggestion: "错误引用。",
  latencyMs: 1,
  inputTokens: 1,
  outputTokens: 1,
}, {
  redactedInput: normalized.raw,
  candidates,
  existingRiskLevel: "安全",
  ruleScore: 0,
  hasRiskRag: false,
  hasRiskSandbox: false,
});
if (rejectedModel.accepted || rejectedModel.rejectionReason === undefined) {
  throw new Error("伪造 E 编号的模型结论必须拒绝接入融合");
}
if (finalizeVerdict(null, null, 0.6, "安全", "安全") !== "高危") {
  throw new Error("模型安全信号不得降低确定性规则结论");
}

console.log(JSON.stringify({
  ok: true,
  retry: first.retrySuggestion,
  afterRetry: second.action,
  claims: claims.length,
  traceSteps: snapshot.length,
  budget: budgetSnapshot,
  exhaustedLoop: exhaustedLoop.stopReason,
  modelGuard: { accepted: acceptedModel.accepted, rejected: !rejectedModel.accepted },
}, null, 2));
}

verifyReActAndModelSignal().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
