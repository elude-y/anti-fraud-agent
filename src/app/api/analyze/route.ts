import { createUIMessageStream, createUIMessageStreamResponse } from "ai";
import { NextResponse } from "next/server";
import { z } from "zod";
import { computeConfidence } from "@/lib/agent/confidence";
import { normalize } from "@/lib/agent/normalize";
import { computeRuleScore } from "@/lib/agent/rules";
import { decideRefusal } from "@/lib/agent/calibration";
import { analyzeIntent, INTENT_RISK_THRESHOLD } from "@/lib/agent/intent";
import { analyzeTextUrls } from "@/lib/agent/intent-url";
import { decidePath } from "@/lib/agent/stateMachine";
import { isTrustedDomainSafe, maxRisk } from "@/lib/agent/synthesize";
import { synthesizeWithLLM } from "@/lib/agent/llm-synthesis";
import type {
  AnalysisStage,
  AnalysisStreamResult,
  AnalysisTool,
  EvidenceNode,
  RiskLevel,
  SafeAgentUIMessage,
  SandboxEnvelope,
  SandboxEvidencePayload,
  VerdictResult,
} from "@/lib/contracts";
import { rag_search } from "@/lib/rag/retrieve";
import { sandboxAnalyze } from "@/lib/sandbox/analyze";
import { redactUrlForDisplay } from "@/lib/sandbox/url-utils";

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

const MIN_RAG_SIMILARITY = 0.6;

function asRiskLevel(value: string): RiskLevel {
  return value === "安全" || value === "待核验" || value === "可疑" || value === "高危" || value === "诈骗"
    ? value
    : "待核验";
}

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

function sandboxSourceLabel(source: SandboxEnvelope["source"]) {
  if (source === "urlscan+virustotal") return "urlscan.io + VirusTotal";
  if (source === "urlscan") return "urlscan.io";
  if (source === "lightweight+virustotal") return "轻量动态检查 + VirusTotal";
  if (source === "lightweight") return "轻量动态检查";
  if (source === "virustotal+tier0") return "VirusTotal + Tier0";
  return "Tier0 离线模板";
}

function finalConfidenceScore(
  baseScore: number,
  sandbox: SandboxEnvelope | null,
  trustedMatch: Awaited<ReturnType<typeof rag_search>>["matches"][number] | null,
) {
  if (!sandbox) return baseScore;

  const raw = sandbox.result.raw && typeof sandbox.result.raw === "object"
    ? sandbox.result.raw as Record<string, unknown>
    : null;
  const tier0Behavior = raw?.behavior && typeof raw.behavior === "object"
    ? raw.behavior as Record<string, unknown>
    : raw;
  const trustedDomain = tier0Behavior?.template === "trusted-domain";

  if (sandbox.result.verdict === "安全") {
    if (trustedDomain) return Math.max(baseScore, 0.96);
    if (sandbox.source === "urlscan+virustotal") return Math.max(baseScore, 0.9);
    if (sandbox.source === "urlscan" || sandbox.source === "virustotal+tier0") return Math.max(baseScore, 0.84);
    if (trustedMatch?.riskLabel === "安全") return Math.max(baseScore, 0.82);
    return Math.max(baseScore, 0.68);
  }

  if (sandbox.result.verdict === "诈骗") return Math.max(baseScore, 0.92);
  if (sandbox.result.verdict === "高危") return Math.max(baseScore, 0.84);

  // Tier0 对未知域名只能说明“证据不足”，不应把 0%~2% 展示成最终结论置信度。
  return Math.max(baseScore, sandbox.source === "tier0" ? 0.45 : 0.6);
}

function inputCategory(raw: string): "银行" | "ETC" | "快递" | null {
  if (/工商银行|建设银行|农业银行|中国银行|招商银行|银行(?!卡)|工行|建行|农行|中行|招行|\bbank\b/i.test(raw)) return "银行";
  if (/ETC|高速通行/i.test(raw)) return "ETC";
  if (/快递|包裹|物流|顺丰|中通|圆通|韵达|申通/i.test(raw)) return "快递";
  return null;
}

function relevantRagMatch(rag: Awaited<ReturnType<typeof rag_search>>, raw: string) {
  const top = rag.matches[0];
  if (!top || rag.topSimilarity < MIN_RAG_SIMILARITY || top.similarity < MIN_RAG_SIMILARITY) return null;
  const category = inputCategory(raw);
  if (category === "银行" && !/银行|KYC/i.test(top.category)) return null;
  if (category === "ETC" && !/ETC/i.test(top.category)) return null;
  if (category === "快递" && !/快递|物流/i.test(top.category)) return null;
  return top;
}

function buildResult(input: {
  normalized: Awaited<ReturnType<typeof normalize>>;
  mode: "link" | "message";
  sandbox: SandboxEnvelope | null;
  trustedMatch: Awaited<ReturnType<typeof rag_search>>["matches"][number] | null;
  confidenceScore: number;
}) {
  const { normalized, mode, sandbox, trustedMatch, confidenceScore } = input;
  const sandboxLevel = sandbox ? asRiskLevel(sandbox.result.verdict) : null;
  // RAG 命中安全案例不产生定论（与 deriveVerdict 一致，交给沙箱/待核验）
  const ragLevel = trustedMatch && trustedMatch.riskLabel !== "安全" ? trustedMatch.riskLabel : null;
  // 综合判定：白名单可信域名 → 权威安全；否则取沙箱与 RAG 中风险更高的一方；
  // 无任何有效证据时标「待核验」
  const intent = analyzeIntent(normalized.raw);
  const urlIntent = analyzeTextUrls(normalized.raw);
  const verdict: RiskLevel = isTrustedDomainSafe(sandbox?.result ?? null)
    ? "安全"
    : (sandboxLevel || ragLevel)
      ? maxRisk(sandboxLevel ?? "安全", ragLevel ?? "安全")
      : intent.score >= INTENT_RISK_THRESHOLD || (urlIntent?.score ?? 0) >= INTENT_RISK_THRESHOLD
        ? "可疑"
        : "待核验";

  const suggestion = verdict === "安全"
    ? "当前未发现明确恶意行为。建议仍通过官方 App、官网或客服电话独立核验后再操作。"
    : verdict === "待核验"
      ? "当前缺少可验证的证据，暂无法确认是否安全。请勿填写敏感信息，通过官方渠道核实后再操作。"
      : verdict === "可疑"
        ? "证据尚不足以确认恶意。请勿填写敏感信息，通过官方渠道核实链接来源后再决定是否访问。"
        : "请立即停止访问或继续沟通，不要填写银行卡、密码或验证码；保留截图和原始消息，并通过官方渠道报警或核实。";

  // 不确定性拒答（方向三）：证据不足或分数贴近校准阈值时，不给硬结论
  const ruleScore = computeRuleScore(normalized);
  const refusal = decideRefusal({
    score: confidenceScore,
    verdict,
    hasTrustedMatch: Boolean(trustedMatch),
    hasSandbox: Boolean(sandbox),
    ruleScore,
  });
  const riskyIocCount = sandbox?.result.iocHits.filter(
    (item) => !/白名单|低风险|暂无|暂未|安全/.test(item.verdict),
  ).length ?? 0;
  const category = inputCategory(normalized.raw);
  const categoryContext = category ? `输入涉及${category}，` : "";
  const matchContext = `${categoryContext}${trustedMatch ? `命中“${trustedMatch.category}”相似案例，` : ""}`;
  const conflict = Boolean(trustedMatch && sandboxLevel && trustedMatch.riskLabel !== sandboxLevel);
  const insufficientEvidence = !sandbox && !trustedMatch && normalized.riskKeywords.length === 0 && confidenceScore < 0.55;

  let summary: string;
  if (verdict === "待核验") {
    summary = "当前未完成真实验证，无法确认该链接是否安全。建议通过官方渠道核实后再操作。";
  } else if (verdict === "安全") {
    summary = sandbox
      ? sandbox.source === "tier0"
        ? "离线白名单与规则判定为安全；建议仍通过官方入口核验。"
        : "沙箱与白名单证据指向安全；建议仍通过官方入口核验。"
      : `${matchContext}案例检索与规则未发现明显风险，建议通过官方入口再次核验。`;
  } else if (riskyIocCount) {
    summary = `${matchContext}沙箱发现 ${riskyIocCount} 条风险 IOC 与 ${sandbox?.result.formFields.length ?? 0} 个敏感字段。`;
  } else if (sandbox) {
    summary = normalized.urls.length
      ? `${matchContext}完成案例检索与 ${sandboxSourceLabel(sandbox.source)} 验证，现有证据指向“${verdict}”。`
      : `${matchContext}未提取到可验证的链接，现有短信与案例证据指向“${verdict}”，请核实消息来源。`;
  } else {
    summary = `${matchContext}高置信度案例检索与规则信号指向“${verdict}”，未调用沙箱。`;
  }

  // 证据冲突 / 证据不足时，明确告知用户，而不是含糊带过
  if (conflict) {
    summary = `检测结果存在冲突：案例检索指向“${trustedMatch?.riskLabel}”，行为检测指向“${sandboxLevel}”，已按更严格标准判定为“${verdict}”。`;
  } else if (insufficientEvidence && (verdict === "可疑" || verdict === "待核验")) {
    summary = "现有证据不足，无法确认风险等级，暂判定为“待核验”。建议通过官方渠道（如 96110 反诈专线）进一步核实。";
  }

  return {
    verdict,
    confidence: confidenceScore,
    suggestion,
    refusal,
    summary,
    inputType: mode,
    normalized,
    sandbox,
    sandboxLevel,
    conflict,
    insufficientEvidence,
  };
}

function delay(ms: number) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export async function POST(request: Request) {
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
    console.warn(`[analyze] 请求校验失败 → ${reason}`, JSON.stringify(body).slice(0, 400));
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
      const emitStage = async (stage: AnalysisStage, status: "active" | "done" | "skipped") => {
        writer.write({
          type: "data-stage",
          id: `stage-${stage}-${status}`,
          data: { stage, status, at: Date.now() },
        });
        await delay(status === "active" ? 180 : 90);
      };

      const emitTool = async (
        tool: AnalysisTool,
        status: "start" | "done",
        data?: unknown,
      ) => {
        writer.write({
          type: "data-tool",
          id: `tool-${tool}-${status}-${Date.now()}`,
          data: { tool, status, at: Date.now(), data },
        });
        await delay(70);
      };

      const emitEvidence = async (node: EvidenceNode) => {
        writer.write({
          type: "data-evidence",
          id: `evidence-${node.id}`,
          data: node,
        });
        await delay(90);
      };

      writer.write({ type: "start", messageId: crypto.randomUUID() });

      try {
        await emitStage("normalize", "active");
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
        await emitEvidence(inputNode);
        await emitStage("normalize", "done");

        await emitStage("rag", "active");
        await emitTool("rag_search", "start", { query: redactedInput });
        const rag = await rag_search(input);
        await delay(240);
        await emitTool("rag_search", "done", rag);
        const ragNode = evidenceNode("rag", "案例库检索完成", {
          description: rag.matches.length
            ? `返回 ${rag.matches.length} 条相似案例，Top-1 相似度 ${(rag.topSimilarity * 100).toFixed(0)}%。`
            : "未检索到高相关案例，后续结论将更多依赖行为与规则证据。",
          tags: rag.matches.map((item) => `${item.category} ${(item.similarity * 100).toFixed(0)}%`),
          matches: rag.matches,
        }, 1);
        await emitEvidence(ragNode);
        await emitStage("rag", "done");

        await emitStage("confidence", "active");
        const ruleScore = computeRuleScore(normalized);
        const confidence = computeConfidence(rag.topSimilarity, rag.labelAgreement, rag.coverageScore, ruleScore);
        const trustedMatch = relevantRagMatch(rag, normalized.raw);
        const pathDecision = await decidePath(confidence, normalized);
        const path = pathDecision.path === "fast" && !trustedMatch ? "sandbox" : pathDecision.path;
        const pathReason = pathDecision.path === "fast" && !trustedMatch
          ? "检索结果相关性不足或案例类别与输入不符，转入沙箱验证。"
          : pathDecision.reason;
        const confidenceNode = evidenceNode("confidence", "前置检索信号评估", {
          description: `沙箱前置信度 ${(confidence.score * 100).toFixed(0)}%，标签一致性 ${(rag.labelAgreement * 100).toFixed(0)}%，关键要素覆盖度 ${(rag.coverageScore * 100).toFixed(0)}%。${pathReason}`,
          tags: [
            pathDecision.planner === "llm" ? "模型规划路径" : "规则护栏",
            `Top-1 ${(rag.topSimilarity * 100).toFixed(0)}%`,
            `覆盖度 ${(rag.coverageScore * 100).toFixed(0)}%`,
            `规则分 ${(ruleScore * 100).toFixed(0)}%`,
            normalized.riskKeywords.length ? `风险词 ${normalized.riskKeywords.slice(0, 3).join(" / ")}` : "未命中高危词",
          ],
          score: confidence.score,
          path,
        }, 2);
        await emitEvidence(confidenceNode);
        await emitStage("confidence", "done");

        let sandbox: SandboxEnvelope | null = null;
        let sandboxNode: EvidenceNode | null = null;
        if (path === "sandbox") {
          await emitStage("sandbox", "active");
          await emitTool("sandbox_analyze", "start", {
            url: normalized.urls[0] ? redactUrlForDisplay(normalized.urls[0]) : null,
          });
          if (normalized.urls[0]) await emitTool("check_ioc", "start", { target: redactUrlForDisplay(normalized.urls[0]) });
          sandbox = await sandboxAnalyze(normalized.urls[0] ?? input, input, {
            forceTier0: parsed.data.forceTier0,
          });
          await emitTool("sandbox_analyze", "done", {
            source: sandbox.source,
            providers: sandbox.providers,
            fallbackReasons: sandbox.fallbackReasons,
          });
          if (normalized.urls[0]) {
            await emitTool("check_ioc", "done", {
              virusTotal: sandbox.providers.virustotal,
              iocHits: sandbox.result.iocHits,
            });
          }
          const simulated = (sandbox.result.raw as { simulated?: boolean } | undefined)?.simulated === true;
          const jumpVerb = simulated ? "离线模板推演" : "捕获";
          const sandboxPayload: SandboxEvidencePayload = {
            description: normalized.urls.length
              ? `${jumpVerb} ${sandbox.result.redirectChain.length} 段跳转、${sandbox.result.formFields.length} 个表单字段与 ${sandbox.result.jsBehaviors.length} 项脚本行为${simulated ? "（离线模拟，未真实访问目标）" : "。"}`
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
          sandboxNode = evidenceNode("sandbox", "沙箱行为证据已回传", sandboxPayload, 3);
          await emitEvidence(sandboxNode);

          // 视觉研判证据节点：沙箱看「页面在冒充谁」
          const vision = sandbox.result.vision;
          if (vision) {
            const visionSummary = [
              vision.brandImpersonation && vision.brand ? `疑似仿冒「${vision.brand}」官方页面` : "未判定为品牌仿冒",
              vision.sensitiveForm ? "页面索取敏感信息" : "未发现敏感信息索取",
              vision.urgency ? "存在施压措辞" : "无施压措辞",
              vision.consistent ? "视觉与文本一致" : "视觉与文本不一致（存疑）",
            ].join("；");
            const visionNode = evidenceNode(
              "sandbox",
              `视觉研判：${visionSummary}`,
              {
                description: vision.notes.join("；") || visionSummary,
                tags: [
                  vision.source === "vlm" ? "VLM 视觉模型" : "页面文本启发式",
                  `置信度 ${(vision.confidence * 100).toFixed(0)}%`,
                  ...(vision.brand ? [vision.brand] : []),
                ],
              },
              3,
            );
            await emitEvidence(visionNode);
          }
          await emitStage("sandbox", "done");
        } else {
          await emitStage("sandbox", "skipped");
        }

        await emitStage("synthesis", "active");
        const confidenceScore = finalConfidenceScore(confidence.score, sandbox, trustedMatch);
        const analyzed = buildResult({ normalized, mode, sandbox, trustedMatch, confidenceScore });
        const fallbackDescription = analyzed.conflict
          ? `可信案例给出“${trustedMatch?.riskLabel}”，${normalized.urls.length ? "沙箱行为" : "短信文本规则"}证据指向“${analyzed.sandboxLevel}”，综合判定为“${analyzed.verdict}”。`
          : sandbox
            ? `案例检索与${normalized.urls.length ? "沙箱行为" : "短信文本规则"}已完成综合研判，当前证据指向“${analyzed.verdict}”。`
            : `高置信度案例检索与规则信号指向“${analyzed.verdict}”，快速路径无需沙箱。`;
        // LLM 主链路：用 DeepSeek 综合已有证据生成最终研判摘要；失败则回退到规则模板
        const llmSummary = await synthesizeWithLLM({
          verdict: analyzed.verdict,
          confidence: confidenceScore,
          category: trustedMatch?.category ?? inputCategory(normalized.raw) ?? "其他",
          summary: analyzed.summary,
          suggestion: analyzed.suggestion,
          ragTop: trustedMatch
            ? {
              title: trustedMatch.title,
              category: trustedMatch.category,
              riskLabel: trustedMatch.riskLabel,
              similarity: trustedMatch.similarity,
            }
            : null,
          sandbox: sandbox
            ? {
              source: sandbox.source,
              formFields: sandbox.result.formFields,
              iocHits: sandbox.result.iocHits,
            }
            : null,
        });
        const synthesisDescription = llmSummary ?? fallbackDescription;
        const synthesisNode = evidenceNode("synthesis", "多源证据交叉验证", {
          description: synthesisDescription,
          tags: [
            trustedMatch?.category ?? "无可信案例匹配",
            ...(sandbox ? [
              sandbox.result.brandImpersonation ? `疑似仿冒 ${sandbox.result.brandImpersonation}` : "未确认品牌仿冒",
              `${sandbox.result.iocHits.length} 条 IOC`,
            ] : ["快速路径"]),
          ],
        }, 4);
        await emitEvidence(synthesisNode);
        await emitStage("synthesis", "done");

        await emitStage("done", "active");
        const conclusionNode = evidenceNode("conclusion", `研判结论：${analyzed.verdict}`, {
          description: analyzed.suggestion,
          tags: [
            `置信度 ${(analyzed.confidence * 100).toFixed(0)}%`,
            `证据 ${sandboxNode ? 6 : 5} 个`,
            sandbox ? sandboxSourceLabel(sandbox.source) : "快速路径",
          ],
          verdict: analyzed.verdict,
          confidence: analyzed.confidence,
        }, 5);
        await emitEvidence(conclusionNode);
        const evidenceChain = [
          inputNode,
          ragNode,
          confidenceNode,
          ...(sandboxNode ? [sandboxNode] : []),
          synthesisNode,
          conclusionNode,
        ];
        const verdictResult: VerdictResult = {
          verdict: analyzed.verdict,
          confidence: analyzed.confidence,
          suggestion: analyzed.suggestion,
          evidenceChain,
          refusal: analyzed.refusal,
        };
        const result: AnalysisStreamResult = {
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
          summary: analyzed.summary,
        };
        writer.write({
          type: "data-result",
          id: `result-${crypto.randomUUID()}`,
          data: result,
        });
        await emitStage("done", "done");

        const message = `研判完成：${result.verdict}，综合置信度 ${(result.confidence * 100).toFixed(0)}%。${result.summary}`;
        writer.write({ type: "text-start", id: "analysis-summary" });
        writer.write({ type: "text-delta", id: "analysis-summary", delta: message });
        writer.write({ type: "text-end", id: "analysis-summary" });
        writer.write({ type: "finish", finishReason: "stop" });
      } catch (error) {
        const errorText = error instanceof Error ? error.message : "研判流程暂时不可用";
        writer.write({ type: "error", errorText });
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
