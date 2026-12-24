import { createUIMessageStream, createUIMessageStreamResponse } from "ai";
import { NextResponse } from "next/server";
import { z } from "zod";
import { computeConfidence } from "@/lib/agent/confidence";
import { normalize } from "@/lib/agent/normalize";
import { computeRuleScore, isPreventionNotice, isRoutineNotice } from "@/lib/agent/rules";
import { finalizeVerdict } from "@/lib/agent/synthesize";
import { buildCitedClaims } from "@/lib/agent/citation";
import { AgentTraceBuilder } from "@/lib/agent/trace";
import { runReflection } from "@/lib/agent/reflection";
import { decideRefusal } from "@/lib/agent/calibration";
import { asRiskLevel, inputCategory, relevantRagMatch } from "@/lib/agent/verdict";
import { createResearchState, runReActResearchLoop } from "@/lib/agent/react";
import { executeResearchTool, researchToolLabel, sandboxSourceLabel, type ResearchToolRequest } from "@/lib/agent/agent-tools";
import { applyFixes } from "@/lib/agent/fixes";
import { buildModelEvidenceCandidates, runDistilledModelSignal, shouldRunModelSignal } from "@/lib/agent/model-signal";
import type {
  AgentTraceStep,
  AnalysisMetrics,
  AnalysisStage,
  AnalysisStreamResult,
  AnalysisTool,
  EvidenceConflict,
  EvidenceNode,
  ModelSignal,
  RiskLevel,
  SafeAgentUIMessage,
  SandboxEnvelope,
  SandboxEvidencePayload,
  VerdictResult,
} from "@/lib/contracts";
import { rag_search } from "@/lib/rag/retrieve";
import { checkIoc } from "@/lib/sandbox/virustotal";
import { extractHttpUrl, isReservedAnalysisHost, redactUrlForDisplay } from "@/lib/sandbox/url-utils";

const requestSchema = z.object({
  input: z.string().max(500).optional(),
  mode: z.string().optional(),
  forceTier0: z.boolean().optional().default(false),
  messages: z.array(z.object({
    role: z.string(),
    parts: z.array(z.unknown()),
  }).passthrough()).optional(),
}).refine((body) => Boolean(body.input?.trim() || body.messages?.length), {
  message: "缺少待研判内容",
});

function messageText(messages: Array<{ role: string; parts: unknown[] }> | undefined) {
  const userMessage = [...(messages ?? [])].reverse().find((message) => message.role === "user");
  if (!userMessage) return "";

  return userMessage.parts
    .map((part) => {
      if (!part || typeof part !== "object" || !("type" in part) || part.type !== "text") return "";
      return "text" in part && typeof part.text === "string" ? part.text : "";
    })
    .join("")
    .trim();
}

function evidenceNode(
  type: EvidenceNode["type"],
  label: string,
  payload: unknown,
  sequence: number,
): EvidenceNode {
  return {
    id: `${type}-${Date.now()}-${sequence}`,
    type,
    label,
    payload,
    ts: Date.now() + sequence,
  };
}

function redactInput(input: string, urls: string[]) {
  return urls
    .reduce((current, url) => current.replace(url, redactUrlForDisplay(url)), input)
    .replace(/\b1[3-9]\d{9}\b/g, "[手机号已脱敏]")
    .replace(/\b\d{17}[\dXx]\b/g, "[证件号已脱敏]")
    .replace(/\b\d{16,19}\b/g, "[卡号已脱敏]")
    .replace(/\b[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}\b/gi, "[邮箱已脱敏]");
}

function makeSandboxPayload(
  normalized: Awaited<ReturnType<typeof normalize>>,
  sandbox: SandboxEnvelope,
): SandboxEvidencePayload {
  const simulated = sandbox.source === "tier0" || sandbox.source === "virustotal+tier0";
  const jumpVerb = simulated ? "离线模板推演" : "检查得到";
  return {
    description: normalized.urls.length
      ? `${jumpVerb} ${sandbox.result.redirectChain.length} 段跳转、${sandbox.result.formFields.length} 个表单字段与 ${sandbox.result.jsBehaviors.length} 项脚本行为${simulated ? "（模板推演，页面行为未验证）" : "。"}`
      : "未提取到链接，沙箱仅对短信文本及可用威胁线索进行离线评估。",
    tags: [
      sandboxSourceLabel(sandbox.source),
      ...sandbox.result.formFields.slice(0, 3),
      ...sandbox.result.jsBehaviors.slice(0, 2),
    ],
    sandbox: sandbox.result,
    sandboxMeta: {
      source: sandbox.source,
      latencyMs: sandbox.latencyMs,
      providers: sandbox.providers,
      fallbackReasons: sandbox.fallbackReasons,
    },
  };
}

function makeSandboxNode(
  normalized: Awaited<ReturnType<typeof normalize>>,
  sandbox: SandboxEnvelope,
  sequence: number,
): EvidenceNode {
  const simulated = sandbox.source === "tier0" || sandbox.source === "virustotal+tier0";
  return evidenceNode("sandbox", simulated ? "离线模板与域名线索" : "在线链接检查结果", makeSandboxPayload(normalized, sandbox), sequence);
}

function finalConfidenceScore(
  baseScore: number,
  sandbox: SandboxEnvelope | null,
) {
  if (!sandbox) return baseScore;

  // 仅当沙箱确证"恶意"时才提升置信度——这是对风险结论的实锤。
  if (sandbox.result.verdict === "诈骗") return Math.max(baseScore, 0.92);
  if (sandbox.result.verdict === "高危") return Math.max(baseScore, 0.84);

  // 网址安全（可信域名等）只是「网址」这一条证据，不能代表短信话术没有风险；
  // 因此不因网址可信而抬高整条消息的置信度，只保留规则/RAG 计算出的证据充分度。
  return baseScore;
}

function buildResult(input: {
  normalized: Awaited<ReturnType<typeof normalize>>;
  sandbox: SandboxEnvelope | null;
  trustedMatch: Awaited<ReturnType<typeof rag_search>>["matches"][number] | null;
  ruleScore: number;
  needsContext: boolean;
  prevention?: string;
  reputation?: { verdict: RiskLevel; detail: string };
  modelSignal?: ModelSignal | null;
  budgetExhausted?: boolean;
}) {
  const { normalized, sandbox, trustedMatch, ruleScore } = input;
  const template = sandbox?.source === "tier0" || sandbox?.source === "virustotal+tier0";
  const trustedDomain = sandbox?.source === "tier0" && sandbox.result.verdict === "安全";
  const host = extractHttpUrl(normalized.urls[0] ?? "")?.hostname;
  const demo = sandbox?.source === "tier0" && Boolean(host && isReservedAnalysisHost(host));
  const sandboxLevel = sandbox && (!template || trustedDomain || demo)
    ? asRiskLevel(sandbox.result.verdict)
    : sandbox?.observedVerdict ?? null;
  // RAG 命中安全案例不产生定论（与 deriveVerdict 一致）
  const ragLevel = trustedMatch && trustedMatch.riskLabel !== "安全" ? trustedMatch.riskLabel : null;
  // 统一判定：白名单"安全"只是「网址可信」证据，不覆盖内容风险；无证据时按有无链接兜底
  const modelLevel = input.modelSignal?.accepted
    ? input.modelSignal.effectiveVerdict ?? input.modelSignal.verdict
    : null;
  let verdict: RiskLevel = finalizeVerdict(
    input.reputation?.verdict ?? sandboxLevel,
    ragLevel,
    ruleScore,
    normalized.urls.length || input.needsContext ? "待核验" : "安全",
    modelLevel,
  );
  if (input.budgetExhausted) verdict = "待核验";

  const suggestion = verdict === "安全"
    ? "当前未发现明确恶意行为。建议仍通过官方 App、官网或客服电话独立核验后再操作。"
    : verdict === "待核验"
      ? "当前缺少可验证的证据，暂无法确认是否安全。请勿填写敏感信息，通过官方渠道核实后再操作。"
      : verdict === "可疑"
        ? normalized.urls.length
          ? "证据尚不足以确认恶意。请勿填写敏感信息，通过官方渠道核实链接来源后再决定是否访问。"
          : "证据尚不足以确认恶意，但消息内容存在可疑特征。请勿转账、提供银行卡或验证码，先向官方渠道核实消息来源。"
        : "请立即停止访问或继续沟通，不要填写银行卡、密码或验证码；保留截图和原始消息，并通过官方渠道报警或核实。";

  const category = inputCategory(normalized.raw);
  const evidence = [
    category ? "消息涉及" + category + "。" : "",
    isPreventionNotice(normalized) ? "文本是防骗提醒，未发现要求执行的风险操作。" : "",
    isRoutineNotice(normalized) ? "文本符合常见物流或到账通知，未发现额外风险操作请求。" : "",
    input.prevention ? "模型识别到防骗语境，已下调关键词风险。" : "",
    input.reputation?.detail ?? "",
    ruleScore >= 0.3 ? "文本包含风险话术或操作诱导。" : "",
    trustedMatch ? "采信相似案例“" + trustedMatch.title + "”（" + trustedMatch.category + "）。" : "",
    trustedDomain ? "可信域名名单命中，结果为安全，未执行页面行为验证。" : "",
    template && !trustedDomain ? "Tier0 提供离线模板推演，模板字段和跳转未实际观测。" : "",
    sandbox?.source === "virustotal+tier0" ? "已查询 VirusTotal 信誉，页面行为仍待核验。" : "",
    trustedDomain && (ruleScore >= 0.3 || ragLevel) ? "网址可信名单命中与消息内容风险需分别判断。" : "",
    sandbox && !template ? "已通过 " + sandboxSourceLabel(sandbox.source) + " 检查链接。" : "",
    input.modelSignal?.accepted
      ? `专用模型信号为“${input.modelSignal.effectiveVerdict ?? input.modelSignal.verdict}”（${input.modelSignal.category ?? "未分类"}）；仅作为第四路信号参与确定性融合。`
      : input.modelSignal?.rejectionReason
        ? `专用模型信号未接入融合：${input.modelSignal.rejectionReason}。`
        : "",
    verdict === "待核验" ? "现有证据不足，请补充发送方与对方要求的操作。" : "",
  ].filter(Boolean);
  if (!evidence.length) evidence.push("现有文本未发现明确风险信号。");
  const summary = evidence.join("");

  return {
    verdict,
    suggestion,
    summary,
  };
}

export type AnalysisVariant = "rule-only" | "rule-rag" | "full";

export async function analyzeRequest(request: Request, variant: AnalysisVariant = "full") {
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ message: "请求体必须是有效 JSON" }, { status: 400 });
  }

  const parsed = requestSchema.safeParse(body);
  if (!parsed.success) {
    // 诊断用：记录具体校验失败原因，定位间歇性 400
    const firstIssue = parsed.error.issues[0];
    const reason = firstIssue
      ? `${firstIssue.path.join(".") || "(root)"}: ${firstIssue.message}`
      : "未知原因";
    console.warn(`[analyze] 请求校验失败 → ${reason}`);
    return NextResponse.json({ message: "请输入 1 至 500 字的链接或短信内容" }, { status: 400 });
  }

  const input = (parsed.data.input ?? messageText(parsed.data.messages)).trim();
  if (!input) {
    return NextResponse.json({ message: "未从消息中提取到待研判文本" }, { status: 400 });
  }
  if (input.length > 500) {
    return NextResponse.json({ message: "研判内容不能超过 500 字" }, { status: 400 });
  }

  const inferredMode = input.match(/https?:\/\//i) ? "link" : "message";
  const mode = parsed.data.mode === "link" || parsed.data.mode === "message" ? parsed.data.mode : inferredMode;

  const stream = createUIMessageStream<SafeAgentUIMessage>({
    onError: (error) => error instanceof Error ? error.message : "研判流发生未知错误",
    execute: async ({ writer }) => {
      const emitStage = (stage: AnalysisStage, status: "active" | "done" | "skipped") => {
        writer.write({
          type: "data-stage",
          id: `stage-${stage}-${status}`,
          data: { stage, status, at: Date.now() },
        });
      };

      const emitTool = (
        tool: AnalysisTool,
        status: "start" | "done",
        data?: unknown,
      ) => {
        writer.write({
          type: "data-tool",
          id: `tool-${tool}-${status}-${Date.now()}`,
          data: { tool, status, at: Date.now(), data },
        });
      };

      const emitEvidence = (node: EvidenceNode) => {
        writer.write({
          type: "data-evidence",
          id: `evidence-${node.id}`,
          data: node,
        });
      };

      writer.write({ type: "start", messageId: crypto.randomUUID() });

      try {
        const runStartedAt = Date.now();
        const runId = crypto.randomUUID();
        const trace = new AgentTraceBuilder(runId, (step) => {
          writer.write({
            type: "data-trace",
            id: `trace-${step.id}-${step.status}`,
            data: step,
          });
        });
        emitStage("normalize", "active");
        const normalized = await normalize(input);
        const redactedInput = redactInput(input, normalized.urls);
        const inputNode = evidenceNode("input", "输入规范化完成", {
          description: normalized.urls.length
            ? `识别到 ${normalized.urls.length} 个链接，提取 ${normalized.riskKeywords.length} 个风险词与 ${normalized.entities.length} 个实体。`
            : `识别为短信文本，提取 ${normalized.riskKeywords.length} 个风险词与 ${normalized.entities.length} 个实体。`,
          tags: [
            mode === "link" ? "链接输入" : "短信输入",
            ...normalized.riskKeywords.slice(0, 3),
            ...normalized.entities.slice(0, 2),
          ],
          input: redactedInput,
        }, 0);
        emitEvidence(inputNode);
        emitStage("normalize", "done");
        const ruleScore = computeRuleScore(normalized);
        const research = createResearchState({
          normalized,
          redactedInput,
          rawInput: input,
          forceTier0: parsed.data.forceTier0,
          variant,
          ruleScore,
          prevention: isPreventionNotice(normalized),
          routine: isRoutineNotice(normalized),
        });

        let ragNode: EvidenceNode | null = null;
        let confidenceNode = evidenceNode("confidence", "前置检索信号评估", { description: "等待检索结果", tags: [] }, 2);
        let confidenceReady = false;
        let sandboxNode: EvidenceNode | null = null;
        let repairNode: EvidenceNode | null = null;
        const repairNodes: EvidenceNode[] = [];
        const toolTraceIds = new Map<number, string>();
        let plannerUsed: "llm" | "rule" = "rule";
        let confidence = computeConfidence(0, 0, 0, ruleScore);

        const emitConfidence = (reason: string) => {
          if (confidenceReady) return;
          confidenceReady = true;
          const currentRag = research.rag;
          confidence = computeConfidence(
            currentRag?.topSimilarity ?? 0,
            currentRag?.labelAgreement ?? 0,
            currentRag?.coverageScore ?? 0,
            ruleScore,
          );
          emitStage("confidence", "active");
          confidenceNode = evidenceNode("confidence", "前置检索信号评估", {
            description: `证据充分度 ${(confidence.score * 100).toFixed(0)}%，标签一致性 ${((currentRag?.labelAgreement ?? 0) * 100).toFixed(0)}%，关键要素覆盖度 ${((currentRag?.coverageScore ?? 0) * 100).toFixed(0)}%。${reason}`,
            tags: [
              plannerUsed === "llm" ? "模型规划路径" : "规则护栏",
              `Top-1 ${((currentRag?.topSimilarity ?? 0) * 100).toFixed(0)}%`,
              `覆盖度 ${((currentRag?.coverageScore ?? 0) * 100).toFixed(0)}%`,
              `规则分 ${(ruleScore * 100).toFixed(0)}%`,
              normalized.riskKeywords.length ? `风险词 ${normalized.riskKeywords.slice(0, 3).join(" / ")}` : "未命中高危词",
            ],
            score: confidence.score,
            ruleScore,
            action: "react",
          }, 2);
          emitEvidence(confidenceNode);
          emitStage("confidence", "done");
        };

        const researchLoop = await runReActResearchLoop(research, {
          hooks: {
            onPlan(plan, round, claim) {
              if (plan.planner === "llm") plannerUsed = "llm";
              const actionLabel = plan.action === "call_tool" && plan.tool
                ? `调用 ${researchToolLabel(plan.tool)}`
                : plan.action === "clarify" ? "请求补充上下文" : "结束取证";
              const planTraceId = trace.start("plan", `第 ${round} 轮规划：${actionLabel}`, {
                inputSummary: `预算 ${claim?.index ?? research.budget.usedCount}/${research.budget.limit}`,
                round,
                budgetUsed: claim?.index ?? research.budget.usedCount,
                budgetLimit: research.budget.limit,
              });
              trace.finish(planTraceId, {
                status: plan.action === "call_tool" ? "success" : "skipped",
                outputSummary: plan.reason,
                evidenceIds: [inputNode.id],
              });
              if (plan.tool === "rag_search" && !ragNode) emitStage("rag", "active");
              if (plan.tool && plan.tool !== "rag_search") emitStage("sandbox", "active");
            },
            onToolStart(request, claim) {
              emitTool(request.tool, "start", request.tool === "rag_search"
                ? { query: request.query }
                : { url: request.url ? redactUrlForDisplay(request.url) : null });
              const toolTraceId = trace.start("tool", `执行工具：${researchToolLabel(request.tool)}`, {
                toolName: request.tool,
                inputSummary: request.tool === "rag_search"
                  ? "使用脱敏文本检索案例库。"
                  : "仅对通过安全校验的公网链接执行取证。",
                round: claim.index,
                budgetUsed: claim.index,
                budgetLimit: research.budget.limit,
              });
              toolTraceIds.set(claim.index, toolTraceId);
            },
            onToolFinish(execution, request, claim) {
              const toolTraceId = toolTraceIds.get(claim.index);
              if (toolTraceId) {
                trace.finish(toolTraceId, {
                  status: execution.ok ? "success" : "failed",
                  outputSummary: execution.summary,
                  toolName: request.tool,
                  ...(execution.ok ? {} : { error: execution.summary }),
                });
              }
              emitTool(request.tool, "done", {
                ok: execution.ok,
                summary: execution.summary,
                latencyMs: execution.latencyMs,
              });
            },
            onObservation(observation) {
              const { request, execution, round, budgetUsed } = observation;
              const observationTraceId = trace.start("observation", `观察工具结果：${researchToolLabel(request.tool)}`, {
                inputSummary: execution.summary,
                round,
                budgetUsed,
                budgetLimit: research.budget.limit,
              });
              const evidenceIds: string[] = [];

              if (request.tool === "rag_search") {
                const data = execution.data && typeof execution.data === "object" && "matches" in execution.data
                  ? execution.data as Awaited<ReturnType<typeof rag_search>>
                  : null;
                if (!ragNode) {
                  ragNode = evidenceNode("rag", "案例库检索完成", {
                    description: data?.matches.length
                      ? `返回 ${data.matches.length} 条相似案例，Top-1 相似度 ${(data.topSimilarity * 100).toFixed(0)}%。`
                      : "未检索到高相关案例，后续结论将更多依赖行为与规则证据。",
                    tags: data?.matches.map((item) => `${item.category} ${(item.similarity * 100).toFixed(0)}%`) ?? [],
                    matches: data?.matches ?? [],
                    patterns: data && "patterns" in data ? data.patterns : [],
                  }, 1);
                  emitEvidence(ragNode);
                  evidenceIds.push(ragNode.id);
                  emitStage("rag", "done");
                  emitConfidence("首轮案例检索完成。");
                } else if (data) {
                  repairNode = evidenceNode("repair", "规划器案例补查结果", {
                    description: data.matches.length
                      ? `补查返回 ${data.matches.length} 条案例，采信：${research.trustedMatch?.title ?? "无"}。`
                      : "补查未找到可采信案例。",
                    tags: ["规划器补查", "rag_search"],
                    succeeded: Boolean(research.trustedMatch),
                  }, 7);
                  repairNodes.push(repairNode);
                  emitEvidence(repairNode);
                  evidenceIds.push(repairNode.id);
                  emitStage("rag", "done");
                }
              } else if (request.tool === "sandbox_analyze" && research.sandbox) {
                sandboxNode = makeSandboxNode(normalized, research.sandbox, 3);
                emitEvidence(sandboxNode);
                evidenceIds.push(sandboxNode.id);
                emitStage("sandbox", "done");
              } else if (request.tool === "check_ioc") {
                repairNode = evidenceNode("repair", "域名信誉补查结果", {
                  description: research.reputation?.detail ?? "域名信誉未形成额外风险信号。",
                  tags: ["域名信誉", "check_ioc", research.reputation ? "命中风险" : "未命中"],
                  succeeded: Boolean(research.reputation),
                }, 7);
                repairNodes.push(repairNode);
                emitEvidence(repairNode);
                evidenceIds.push(repairNode.id);
                emitStage("sandbox", "done");
              } else if (request.tool === "capture_screenshot") {
                repairNode = evidenceNode("repair", "页面截图补查结果", {
                  description: execution.summary,
                  tags: ["页面截图", "capture_screenshot", research.screenshotUrl ? "已获取" : "未获取"],
                  succeeded: Boolean(research.screenshotUrl),
                }, 7);
                repairNodes.push(repairNode);
                emitEvidence(repairNode);
                evidenceIds.push(repairNode.id);
                emitStage("sandbox", "done");
              }

              trace.finish(observationTraceId, {
                status: execution.ok ? "success" : "failed",
                outputSummary: execution.summary,
                evidenceIds,
              });
            },
            onJudge(judgment, round) {
              if (!confidenceReady) emitConfidence("规划循环收敛。");
              const judgeTraceId = trace.start("judge", judgment.sufficient ? "判断证据充分" : "判断仍需补查", {
                inputSummary: judgment.reason,
                round,
                budgetUsed: research.budget.usedCount,
                budgetLimit: research.budget.limit,
              });
              trace.finish(judgeTraceId, {
                status: judgment.sufficient ? "success" : "skipped",
                outputSummary: judgment.reason,
              });
            },
          },
        });

        if (!ragNode) {
          ragNode = evidenceNode("rag", "案例库检索完成", {
            description: "当前路径未执行案例检索，结论由规则或防骗语境判断形成。",
            tags: ["未检索案例"],
            matches: [],
            patterns: [],
          }, 1);
          emitEvidence(ragNode);
          emitStage("rag", "skipped");
        }
        emitConfidence(researchLoop.stopReason === "sufficient_evidence" ? "证据已达到可停止条件。" : "规划循环结束。");

        const lastPlan = researchLoop.plans[researchLoop.plans.length - 1];
        const needsContext = lastPlan?.action === "clarify";
        const pathReason = lastPlan?.reason ?? researchLoop.stopReason;
        let finalDecisionAction = research.sandboxAttempted
          ? "sandbox"
          : research.iocAttempted
            ? "reputation"
            : "finish";
        let finalDecisionReason = pathReason;
        let path: "fast" | "sandbox" = research.sandboxAttempted || research.iocAttempted || research.screenshotUrl ? "sandbox" : "fast";
        let sandbox: SandboxEnvelope | null = research.sandbox;
        let trustedMatch = research.trustedMatch;
        let reputation = research.reputation;

        if (!sandboxNode && !reputation && !research.screenshotUrl) {
          emitStage("sandbox", "skipped");
        } else if (!research.sandboxAttempted && sandboxNode) {
          emitStage("sandbox", "done");
        }
        emitStage("synthesis", "active");
        const baseline = buildResult({ normalized, sandbox, trustedMatch, ruleScore, needsContext, reputation });
        const prevention = research.semanticHints.prevention;
        const inducement = research.semanticHints.inducement;
        if (prevention) trustedMatch = null;
        const semanticScore = prevention ? 0 : inducement ? Math.max(0.3, ruleScore) : ruleScore;
        const preModelResult = buildResult({
          normalized, sandbox, trustedMatch, ruleScore: semanticScore, prevention, reputation, needsContext,
        });

        let modelSignal: ModelSignal | null = null;
        let modelSignalNode: EvidenceNode | null = null;
        const sandboxRisk = Boolean(sandbox && (
          sandbox.result.verdict === "可疑"
          || sandbox.result.verdict === "高危"
          || sandbox.result.verdict === "诈骗"
          || sandbox.observedVerdict === "可疑"
          || sandbox.observedVerdict === "高危"
          || sandbox.observedVerdict === "诈骗"
        ));
        if (variant === "full" && shouldRunModelSignal({
          hasUrl: normalized.urls.length > 0,
          ruleScore: semanticScore,
          prevention: Boolean(prevention),
          routine: isRoutineNotice(normalized),
          hasConflict: sandboxRisk && (ruleScore >= 0.3 || Boolean(trustedMatch)),
        })) {
          const candidates = buildModelEvidenceCandidates({
            redactedInput,
            ragMatch: trustedMatch,
            sandbox,
            riskKeywords: normalized.riskKeywords,
          });
          modelSignal = await runDistilledModelSignal({
            redactedInput,
            candidates,
            existingRiskLevel: preModelResult.verdict,
            ruleScore: semanticScore,
            hasRiskRag: Boolean(trustedMatch),
            hasRiskSandbox: sandboxRisk,
            allowFewShot: true,
          });
          if (modelSignal.mode !== "unavailable") {
            modelSignalNode = evidenceNode("model_signal", `专用模型信号：${modelSignal.effectiveVerdict ?? modelSignal.verdict ?? "未形成结论"}`, {
              description: modelSignal.accepted
                ? `专用模型（${modelSignal.model}，${modelSignal.mode}）给出「${modelSignal.effectiveVerdict ?? modelSignal.verdict}」，类别 ${modelSignal.category ?? "其他"}。引用 ${modelSignal.evidence.join("、") || "无"}，已通过引用核验并作为第四路信号接入融合。`
                : `专用模型输出未接入融合：${modelSignal.rejectionReason ?? "证据不足"}。`,
              tags: [
                modelSignal.mode === "distilled" ? "LoRA 专用模型" : modelSignal.mode === "few-shot" ? "few-shot 降级" : "模型不可用",
                modelSignal.accepted ? "已接入融合" : "未接入",
                `引用有效 ${modelSignal.citationValid ? "是" : "否"}`,
                `置信度 ${(modelSignal.confidence * 100).toFixed(0)}%`,
              ],
              verdict: modelSignal.verdict,
              effectiveVerdict: modelSignal.effectiveVerdict,
              category: modelSignal.category,
              evidence: modelSignal.evidence,
              accepted: modelSignal.accepted,
              rejectionReason: modelSignal.rejectionReason,
              citationValid: modelSignal.citationValid,
              model: modelSignal.model,
              mode: modelSignal.mode,
            }, 8);
            emitEvidence(modelSignalNode);
          }
        }

        const budgetExhaustedNow = researchLoop.stopReason === "budget_exhausted";
        const synthesisTraceId = trace.start("observation", "综合研判", {
          inputSummary: `规则分 ${(semanticScore * 100).toFixed(0)}%，采信案例：${trustedMatch ? trustedMatch.category : "无"}，专用模型：${modelSignal?.accepted ? modelSignal.effectiveVerdict ?? modelSignal.verdict : "未接入"}。`,
        });
        let analyzed = buildResult({
          normalized, sandbox, trustedMatch, ruleScore: semanticScore, prevention, reputation,
          needsContext, modelSignal, budgetExhausted: budgetExhaustedNow,
        });
        let previousVerdict = baseline.verdict !== analyzed.verdict ? baseline.verdict : undefined;
        let followUp = analyzed.verdict === "待核验"
          ? "请补充消息来自谁，以及对方具体要求你做什么。"
          : undefined;
        const scoreConfidence = (current: typeof analyzed) => {
          const trustedSafe = sandbox?.source === "tier0" && sandbox.result.verdict === "安全" && current.verdict === "安全";
          if (trustedSafe) return Math.max(confidence.score, 0.9);
          const templateOnly = sandbox && (sandbox.source === "tier0" || sandbox.source === "virustotal+tier0")
            && !isReservedAnalysisHost(extractHttpUrl(normalized.urls[0] ?? "")?.hostname ?? "")
            && (sandbox.result.verdict !== "安全" || current.verdict !== "安全");
          return templateOnly
            ? Math.max(confidence.score, sandbox?.observedVerdict ? 0.65 : 0)
            : finalConfidenceScore(confidence.score, sandbox);
        };
        let confidenceScore = scoreConfidence(analyzed);
        let synthesisNode = evidenceNode("synthesis", "综合研判依据", {
          description: analyzed.summary,
          tags: [
            trustedMatch?.category ?? "无采信案例",
            ...(inducement || prevention ? ["模型引用原文：" + (inducement ?? prevention)] : []),
            ...(modelSignal?.accepted ? ["专用模型第四路信号"] : []),
            ...(previousVerdict ? ["模型复核前：" + previousVerdict + " → " + analyzed.verdict] : []),
            ...(reputation ? ["VirusTotal 域名信誉"] : []),
            sandbox ? sandboxSourceLabel(sandbox.source) : "文本研判",
          ],
        }, 4);
        emitEvidence(synthesisNode);
        trace.finish(synthesisTraceId, {
          outputSummary: analyzed.summary,
          evidenceIds: [synthesisNode.id],
        });
        emitStage("synthesis", "done");

        // ── 反思自检（Reflection）：先审查，再在剩余预算内执行一次受控补查 ──
        emitStage("reflection", "active");
        emitTool("reflection", "start", { round: 1 });
        const reflectionTraceId = trace.start("reflection", "执行反思自检", {
          inputSummary: "检查证据覆盖、冲突、上下文与处置安全。",
        });
        const reflectionContext = () => ({
          input: redactedInput,
          verdict: analyzed.verdict,
          confidence: confidenceScore,
          ruleScore: semanticScore,
          summary: analyzed.summary,
          suggestion: analyzed.suggestion,
          ragMatch: trustedMatch,
          sandbox,
          hasUrl: normalized.urls.length > 0,
        });
        let reflection = runReflection({
          ...reflectionContext(),
          retryAttempted: budgetExhaustedNow || !research.budget.canCall(),
        });
        emitTool("reflection", "done", reflection);
        trace.finish(reflectionTraceId, {
          status: reflection.action === "downgrade" ? "failed" : "success",
          outputSummary: reflection.summary,
          evidenceIds: [synthesisNode.id, confidenceNode.id],
        });

        let retryAttempted = research.budget.getRetryCount() > 0;
        if (reflection.action === "retry" && reflection.retrySuggestion) {
          if (!research.budget.canCall()) {
            reflection = runReflection({ ...reflectionContext(), retryAttempted: true });
            finalDecisionReason = "工具预算已耗尽，无法执行额外补查，按保守策略进入待核验。";
          } else {
            retryAttempted = true;
            finalDecisionReason = "自检触发一次受控补查，补查后重新研判。";
            const suggestion = reflection.retrySuggestion;
            const claim = research.budget.claim(suggestion.tool, "repair")!;
            const repairTraceId = trace.start("repair", "执行一次受控补查", {
              toolName: suggestion.tool,
              inputSummary: suggestion.reason,
              round: claim.index,
              budgetUsed: claim.index,
              budgetLimit: research.budget.limit,
            });
            const request: ResearchToolRequest = {
              tool: suggestion.tool,
              ...(suggestion.tool === "rag_search"
                ? { query: suggestion.query ?? redactedInput }
                : { url: normalized.urls[0] ?? "" }),
            };
            emitTool(suggestion.tool, "start", { reason: suggestion.reason });
            const execution = await executeResearchTool(request, {
              redactedInput,
              rawInput: input,
              forceTier0: parsed.data.forceTier0,
            });
            let repairSucceeded = execution.ok;
            let repairDescription = execution.summary;
            if (suggestion.tool === "rag_search" && execution.ok && execution.data && "matches" in execution.data) {
              const data = execution.data as Awaited<ReturnType<typeof rag_search>>;
              const retriedMatch = relevantRagMatch(data, normalized);
              if (retriedMatch) {
                trustedMatch ??= retriedMatch;
                repairDescription = `补查采信案例：${retriedMatch.title}。`;
              } else {
                repairSucceeded = false;
                repairDescription = "补查未获得新的可采信案例。";
              }
            } else if (suggestion.tool === "sandbox_analyze" && execution.ok && execution.data && "source" in execution.data) {
              sandbox = execution.data as SandboxEnvelope;
              sandboxNode = makeSandboxNode(normalized, sandbox, 7);
              emitEvidence(sandboxNode);
              path = "sandbox";
              finalDecisionAction = "sandbox";
            } else if (suggestion.tool === "check_ioc" && execution.ok && execution.data && "malicious" in execution.data) {
              const found = execution.data as Awaited<ReturnType<typeof checkIoc>>;
              if (found.malicious || found.suspicious) {
                reputation = { verdict: found.malicious >= 3 ? "高危" : "可疑", detail: found.hit.verdict + "。仅核查域名信誉。" };
              } else {
                repairSucceeded = false;
              }
            } else if (!execution.ok) {
              repairSucceeded = false;
            }
            emitTool(suggestion.tool, "done", { succeeded: repairSucceeded, description: repairDescription });
            trace.finish(repairTraceId, {
              status: repairSucceeded ? "success" : "failed",
              outputSummary: repairDescription,
              toolName: suggestion.tool,
              ...(repairSucceeded ? {} : { error: repairDescription }),
            });
            repairNode = evidenceNode("repair", "受控补查结果", {
              description: repairDescription,
              tags: [repairSucceeded ? "补查成功" : "补查失败", suggestion.tool],
              tool: suggestion.tool,
              succeeded: repairSucceeded,
            }, 7);
            repairNodes.push(repairNode);
            emitEvidence(repairNode);

            analyzed = buildResult({
              normalized, sandbox, trustedMatch, ruleScore: semanticScore, prevention, reputation,
              needsContext, modelSignal,
            });
            previousVerdict = baseline.verdict !== analyzed.verdict ? baseline.verdict : previousVerdict;
            followUp = analyzed.verdict === "待核验"
              ? "请补充消息来自谁，以及对方具体要求你做什么。"
              : undefined;
            confidenceScore = scoreConfidence(analyzed);
            Object.assign(confidenceNode.payload as Record<string, unknown>, {
              description: `补查后证据充分度 ${(confidenceScore * 100).toFixed(0)}%，复核结果：${analyzed.verdict}。`,
              score: confidenceScore,
              path,
            });
            emitEvidence(confidenceNode);
            synthesisNode = evidenceNode("synthesis", "补查后综合研判", {
              description: analyzed.summary,
              tags: [
                trustedMatch?.category ?? "无采信案例",
                "补查后复核",
                ...(modelSignal?.accepted ? ["专用模型第四路信号"] : []),
                sandbox ? sandboxSourceLabel(sandbox.source) : "文本研判",
              ],
            }, 4);
            emitEvidence(synthesisNode);

            emitTool("reflection", "start", { round: 2 });
            const secondReflectionTraceId = trace.start("reflection", "补查后复检", {
              inputSummary: "补查已执行一次，复核是否仍缺关键证据。",
            });
            reflection = runReflection({ ...reflectionContext(), retryAttempted: true });
            emitTool("reflection", "done", reflection);
            trace.finish(secondReflectionTraceId, {
              status: reflection.action === "downgrade" ? "failed" : "success",
              outputSummary: reflection.summary,
              evidenceIds: [synthesisNode.id, confidenceNode.id, ...repairNodes.map((node) => node.id)],
            });
          }
        }
        let finalVerdict = analyzed.verdict;
        let finalSummary = analyzed.summary;
        let finalSuggestion = analyzed.suggestion;
        let finalFollowUp = followUp;
        if (reflection.action === "downgrade") {
          finalVerdict = reflection.suggestedVerdict;
          finalSuggestion = "自检发现证据不足以支撑原结论，已降级为「待核验」。请勿填写敏感信息，通过官方渠道核实后再操作。";
          finalFollowUp = "请补充消息来自谁，以及对方具体要求你做什么。";
          confidenceScore = Math.min(confidenceScore, 0.45);
          finalSummary = analyzed.summary + "自检说明：" + reflection.summary;
          synthesisNode = evidenceNode("synthesis", "自检后综合研判", {
            description: finalSummary,
            tags: ["自检降级", "摘要已追加自检结论"],
          }, 4);
          emitEvidence(synthesisNode);
        }
        if (budgetExhaustedNow) {
          finalVerdict = "待核验";
          finalSuggestion = "工具调用已达到单任务上限，但关键证据仍未补足，已自动降级为「待核验」。请勿填写敏感信息，通过官方渠道核实后再操作。";
          finalFollowUp = "请补充发送方、对方要求的操作或可公开验证的官方来源。";
          confidenceScore = Math.min(confidenceScore, 0.4);
          const budgetNote = `工具调用达到 ${research.budget.limit} 次硬上限但关键证据仍未充分，自动转入待核验。`;
          if (!finalSummary.includes(budgetNote)) finalSummary += budgetNote;
          synthesisNode = evidenceNode("synthesis", "预算耗尽后保守降级", {
            description: finalSummary,
            tags: ["工具预算耗尽", "自动待核验", `已用 ${research.budget.usedCount}/${research.budget.limit}`],
          }, 4);
          emitEvidence(synthesisNode);
        }
        // 不确定性拒答（方向三）：保形校准后的拒答判定，供结论卡与洞察页展示
        const refusal = decideRefusal({
          score: confidenceScore,
          verdict: finalVerdict,
          hasTrustedMatch: Boolean(trustedMatch),
          hasSandbox: Boolean(sandbox),
          ruleScore: semanticScore,
        });
        const reflectionPassed = reflection.action === "accept" && !budgetExhaustedNow;
        const reflectionNode = evidenceNode("reflection", reflectionPassed ? "反思校验通过" : "反思校验降级", {
          description: reflection.summary,
          tags: [
            reflectionPassed ? "自检通过" : budgetExhaustedNow ? "预算耗尽降级" : "自检降级",
            ...(retryAttempted ? ["已执行一次补查"] : []),
            ...reflection.checks.filter((c) => !c.passed).map((c) => `${c.label}${c.severity === "critical" ? "（关键）" : ""}`),
          ],
          checks: reflection.checks,
          action: reflection.action,
          beforeVerdict: reflection.beforeVerdict,
          suggestedVerdict: reflection.suggestedVerdict,
          ...(reflection.retrySuggestion ? { retrySuggestion: reflection.retrySuggestion } : {}),
          ...(reflection.conflict ? { conflict: reflection.conflict } : {}),
          retryAttempted: reflection.retryAttempted ?? retryAttempted,
        }, 5);
        emitEvidence(reflectionNode);
        emitStage("reflection", "done");

        emitStage("done", "active");
        const conclusionEvidenceCount = 6 + (sandboxNode ? 1 : 0) + repairNodes.length + (modelSignalNode ? 1 : 0);
        const conclusionNode = evidenceNode("conclusion", `研判结论：${finalVerdict}`, {
          description: finalSuggestion,
          tags: [
            `证据充分程度 ${(confidenceScore * 100).toFixed(0)}%`,
            `证据 ${conclusionEvidenceCount} 个`,
            sandbox ? sandboxSourceLabel(sandbox.source) : "文本研判",
            budgetExhaustedNow ? "工具预算耗尽" : reflection.action === "downgrade" ? "自检降级" : retryAttempted ? "补查后通过" : "自检通过",
          ],
          verdict: finalVerdict,
          confidence: confidenceScore,
        }, 6);
        emitEvidence(conclusionNode);
        const evidenceChain = [
          inputNode,
          ragNode,
          confidenceNode,
          ...(sandboxNode ? [sandboxNode] : []),
          ...repairNodes,
          ...(modelSignalNode ? [modelSignalNode] : []),
          synthesisNode,
          reflectionNode,
          conclusionNode,
        ];
        const citations = buildCitedClaims(finalSummary, evidenceChain, confidenceScore);
        const conflicts: EvidenceConflict[] = reflection.conflict ? [{
          id: reflection.conflict.id,
          title: reflection.conflict.title,
          summary: reflection.conflict.summary,
          left: {
            label: reflection.conflict.leftLabel,
            conclusion: reflection.conflict.leftConclusion,
            evidenceIds: sandboxNode ? [sandboxNode.id] : [],
          },
          right: {
            label: reflection.conflict.rightLabel,
            conclusion: reflection.conflict.rightConclusion,
            evidenceIds: [confidenceNode.id, ...(trustedMatch ? [ragNode.id] : [])],
          },
          resolution: reflection.action === "downgrade" ? `出现冲突后仍未能补足关键证据，最终降级为「待核验」。${reflection.conflict.resolution}` : reflection.conflict.resolution,
        }] : [];
        const finalTraceId = trace.start("final", "生成最终结论", {
          inputSummary: "汇总结论、证据引用和运行指标。",
        });
        trace.finish(finalTraceId, {
          outputSummary: `最终结论：${finalVerdict}；引用 ${citations.length} 条 claim。`,
          evidenceIds: [conclusionNode.id],
        });
        const traceSnapshot: AgentTraceStep[] = trace.snapshot();
        const metrics: AnalysisMetrics = {
          totalMs: Date.now() - runStartedAt,
          toolCalls: research.budget.usedCount,
          retryCount: research.budget.getRetryCount(),
          sandboxLatencyMs: sandbox?.latencyMs ?? null,
          evidenceCount: evidenceChain.length,
          citationCount: citations.length,
          reflectionChecks: reflection.checks.length,
          toolBudget: research.budget.snapshot(),
          modelSignalMode: modelSignal?.mode ?? "skipped",
          modelLatencyMs: modelSignal?.latencyMs ?? null,
          modelAccepted: modelSignal?.accepted ?? null,
        };
        const verdictResult: VerdictResult = {
          verdict: finalVerdict,
          confidence: confidenceScore,
          suggestion: finalSuggestion,
          evidenceChain,
          refusal,
        };
        const rawResult: AnalysisStreamResult = {
          ...verdictResult,
          input: redactedInput,
          mode,
          path,
          sandbox: sandbox?.result ?? null,
          sandboxMeta: sandbox ? {
            source: sandbox.source,
            latencyMs: sandbox.latencyMs,
            providers: sandbox.providers,
            fallbackReasons: sandbox.fallbackReasons,
          } : null,
          summary: finalSummary,
          acceptedMatch: trustedMatch,
          decision: { action: finalDecisionAction, planner: plannerUsed, reason: finalDecisionReason, previousVerdict },
          followUp: finalFollowUp,
          reflection,
          trace: traceSnapshot,
          citations,
          conflicts,
          metrics,
          ...(modelSignal ? { modelSignal } : {}),
        };
        // 裁定层修复（P1/P2/P3）：预算耗尽强证据不降级、信息不全不判安全、官方白名单不误报
        const { result, fix } = applyFixes(rawResult);
        if (fix.applied.length > 0) {
          console.log(`[fix] ${fix.applied.join("+")} 生效：${fix.reasons.join("；")}`);
          // 结论被纠正时，同步证据链 conclusion 节点与轨迹 final 步，保证「研判详情」与「研判结论」一致
          if (result.verdict !== rawResult.verdict) {
            const conclusion = result.evidenceChain.find((n) => n.type === "conclusion");
            if (conclusion) {
              const payload = conclusion.payload as Record<string, unknown>;
              conclusion.label = `研判结论：${result.verdict}`;
              payload.verdict = result.verdict;
              payload.confidence = result.confidence;
              payload.description = result.suggestion;
              const tags = Array.isArray(payload.tags) ? (payload.tags as string[]) : [];
              payload.tags = [...tags, `裁定层修复 ${fix.applied.join("+")}`];
            }
            // 在 conclusion 前插入「裁定层修复」节点，展示纠正前后
            const fixNode = evidenceNode("repair", `裁定层修复 ${fix.applied.join("+")}`, {
              description: fix.reasons.join("；"),
              beforeVerdict: rawResult.verdict,
              afterVerdict: result.verdict,
            }, 7);
            const idx = result.evidenceChain.findIndex((n) => n.type === "conclusion");
            result.evidenceChain = idx >= 0
              ? [...result.evidenceChain.slice(0, idx), fixNode, ...result.evidenceChain.slice(idx)]
              : [...result.evidenceChain, fixNode];
            const finalStep = result.trace?.find((s) => s.kind === "final");
            if (finalStep) {
              finalStep.outputSummary = `最终结论：${result.verdict}；引用 ${result.citations?.length ?? 0} 条 claim（含裁定层修复 ${fix.applied.join("+")}）。`;
            }
          }
        }
        writer.write({
          type: "data-result",
          id: `result-${crypto.randomUUID()}`,
          data: result,
        });
        emitStage("done", "done");

        const message = `研判完成：${result.verdict}，证据充分程度 ${(result.confidence * 100).toFixed(0)}%。${result.summary}`;
        writer.write({ type: "text-start", id: "analysis-summary" });
        writer.write({ type: "text-delta", id: "analysis-summary", delta: message });
        writer.write({ type: "text-end", id: "analysis-summary" });
        writer.write({ type: "finish", finishReason: "stop" });
      } catch (error) {
        console.warn(`[analyze] 研判流程失败: ${error instanceof Error ? error.message : String(error)}`);
        writer.write({ type: "error", errorText: "研判流程暂时不可用，请稍后重试" });
        writer.write({ type: "finish", finishReason: "error" });
      }
    },
  });

  return createUIMessageStreamResponse({
    stream,
    headers: {
      "Cache-Control": "no-cache, no-transform",
      "X-Accel-Buffering": "no",
    },
  });
}
