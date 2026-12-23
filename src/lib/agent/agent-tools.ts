import type { RagSearchResult, ResearchToolName, SandboxEnvelope } from "@/lib/contracts";
import { rag_search } from "@/lib/rag/retrieve";
import { sandboxAnalyze } from "@/lib/sandbox/analyze";
import { captureLocalScreenshot, hasLocalScreenshotBrowser } from "@/lib/sandbox/local-screenshot";
import { buildRemoteScreenshot } from "@/lib/sandbox/remote-screenshot";
import { extractHttpUrl, getExternalAnalysisSkipReason } from "@/lib/sandbox/url-utils";
import { checkIoc, isVirusTotalConfigured, type VirusTotalLookup } from "@/lib/sandbox/virustotal";
import { shouldSkipIoc } from "@/lib/agent/fixes";

export interface ResearchToolRequest {
  tool: ResearchToolName;
  query?: string;
  url?: string;
}

export interface ResearchToolContext {
  redactedInput: string;
  rawInput: string;
  forceTier0: boolean;
}

export interface ScreenshotToolData {
  screenshotUrl: string | null;
  provider: "local-chrome" | "thum-io" | "remote-service" | "none";
  captured: boolean;
}

export interface ResearchToolExecution {
  ok: boolean;
  tool: ResearchToolName;
  summary: string;
  data?: RagSearchResult | SandboxEnvelope | VirusTotalLookup | ScreenshotToolData;
  error?: string;
  latencyMs: number;
}

export function sandboxSourceLabel(source: SandboxEnvelope["source"]) {
  if (source === "urlscan+virustotal") return "urlscan.io + VirusTotal";
  if (source === "urlscan") return "urlscan.io";
  if (source === "lightweight+virustotal") return "轻量动态检查 + VirusTotal";
  if (source === "lightweight") return "轻量动态检查";
  if (source === "virustotal+tier0") return "VirusTotal + Tier0";
  return "Tier0 离线模板";
}

export function researchToolLabel(tool: ResearchToolName) {
  if (tool === "rag_search") return "案例库检索";
  if (tool === "sandbox_analyze") return "沙箱行为验证";
  if (tool === "check_ioc") return "域名信誉查询";
  return "页面截图补强";
}

function elapsed(startedAt: number) {
  return Math.max(0, Date.now() - startedAt);
}

export function canCaptureScreenshot(url: string | undefined, forceTier0: boolean) {
  if (forceTier0 || !url) return false;
  const target = extractHttpUrl(url);
  if (!target) return false;
  if (hasLocalScreenshotBrowser()) return true;
  return process.env.SAFEAGENT_REMOTE_SCREENSHOT !== "0";
}

export function canCheckIoc(url: string | undefined, forceTier0: boolean) {
  if (forceTier0 || !url || !isVirusTotalConfigured()) return false;
  return Boolean(extractHttpUrl(url));
}

/**
 * 标准工具适配层。ReAct 规划器只能选择工具和参数，不直接接触裁决函数。
 * 每个工具返回统一结构，便于预算管理器扣费、trace 记录和测试替换。
 */
export async function executeResearchTool(
  request: ResearchToolRequest,
  context: ResearchToolContext,
): Promise<ResearchToolExecution> {
  const startedAt = Date.now();
  try {
    if (request.tool === "rag_search") {
      const query = (request.query ?? context.redactedInput).trim().slice(0, 500);
      if (!query) throw new Error("RAG 查询不能为空");
      const data = await rag_search(query);
      return {
        ok: true,
        tool: request.tool,
        data,
        summary: data.matches.length
          ? `返回 ${data.matches.length} 条案例，Top-1 相似度 ${(data.topSimilarity * 100).toFixed(0)}%。`
          : "未检索到高相关案例。",
        latencyMs: elapsed(startedAt),
      };
    }

    if (request.tool === "sandbox_analyze") {
      const target = request.url ?? context.rawInput;
      const data = await sandboxAnalyze(target, context.rawInput, { forceTier0: context.forceTier0 });
      return {
        ok: true,
        tool: request.tool,
        data,
        summary: `沙箱来源：${sandboxSourceLabel(data.source)}；结论：${data.result.verdict}。`,
        latencyMs: elapsed(startedAt),
      };
    }

    if (request.tool === "check_ioc") {
      const target = extractHttpUrl(request.url ?? context.rawInput);
      if (!target) throw new Error("没有可查询的域名或 URL");
      // P1 工具层熔断：保留/演示域名不会提交外部威胁情报，check_ioc 必然失败，直接跳过不消耗预算
      if (shouldSkipIoc(target.hostname)) throw new Error("保留/演示域名不提交外部威胁情报，跳过域名信誉查询。");
      if (!isVirusTotalConfigured()) throw new Error("VirusTotal API 未配置");
      const skip = await getExternalAnalysisSkipReason(target);
      if (skip) throw new Error(skip);
      const data = await checkIoc(target.hostname, "domain");
      return {
        ok: true,
        tool: request.tool,
        data,
        summary: `${data.hit.verdict}（恶意 ${data.malicious}，可疑 ${data.suspicious}）。`,
        latencyMs: elapsed(startedAt),
      };
    }

    const target = extractHttpUrl(request.url ?? context.rawInput);
    if (!target) throw new Error("没有可截图的 HTTP(S) 页面");
    const skip = await getExternalAnalysisSkipReason(target);
    if (skip) throw new Error(skip);

    let data: ScreenshotToolData = { screenshotUrl: null, provider: "none", captured: false };
    if (hasLocalScreenshotBrowser()) {
      const screenshotUrl = await captureLocalScreenshot(target);
      data = {
        screenshotUrl,
        provider: screenshotUrl ? "local-chrome" : "none",
        captured: Boolean(screenshotUrl),
      };
    } else {
      const remote = buildRemoteScreenshot(target);
      data = remote
        ? { screenshotUrl: remote.url, provider: remote.provider, captured: true }
        : data;
    }
    return {
      ok: data.captured,
      tool: "capture_screenshot",
      data,
      summary: data.captured ? `已补充页面截图（${data.provider}）。` : "当前环境无法生成页面截图。",
      ...(data.captured ? {} : { error: "截图不可用" }),
      latencyMs: elapsed(startedAt),
    };
  } catch (error) {
    const message = error instanceof Error ? error.message : "工具调用失败";
    return {
      ok: false,
      tool: request.tool,
      summary: message,
      error: message,
      latencyMs: elapsed(startedAt),
    };
  }
}

/** 便于单测替换的轻量注册表。 */
export type ResearchToolExecutor = typeof executeResearchTool;
