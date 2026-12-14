import { buildCitedClaims } from "../src/lib/agent/citation";
import { AgentTraceBuilder } from "../src/lib/agent/trace";
import { runReflection, type ReflectionContext } from "../src/lib/agent/reflection";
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

console.log(JSON.stringify({
  ok: true,
  retry: first.retrySuggestion,
  afterRetry: second.action,
  claims: claims.length,
  traceSteps: snapshot.length,
}, null, 2));