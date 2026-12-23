import { z } from "zod";
import { normalize } from "@/lib/agent/normalize";
import { computeRuleScore } from "@/lib/agent/rules";
import { analyzeIntent } from "@/lib/agent/intent";
import { analyzeTextUrls } from "@/lib/agent/intent-url";
import {
  appendRound,
  checkConversationWarning,
  newConversation,
  type ConversationState,
  type StageSignals,
} from "@/lib/agent/conversation";
import type { RiskLevel } from "@/lib/contracts";

/**
 * P0-B · 实时流式研判（增量接口）
 *
 * 前端每收到一句（模拟 ASR 字幕流 / 聊天逐条），POST 一句过来，服务端在既有
 * 会话状态上做一次「增量切片 → 轻量单轮研判 → 阶段识别 → 风险累积」，返回
 * 更新后的会话快照与强预警判定。只跑规则/意图/域名仿冒（无 RAG/沙箱），
 * 保证单句端到端延迟可控（目标 ≤ 800ms）。
 */

const bodySchema = z.object({
  text: z.string().trim().min(1).max(500),
  conversation: z.any().optional(), // 前端回传的 ConversationState；缺省则开新会话
});

function lightweightVerdict(text: string, normalized: { raw: string }): { verdict: RiskLevel; signals: StageSignals } {
  const ruleScore = computeRuleScore(normalized as never);
  const intent = analyzeIntent(text);
  const urlIntent = analyzeTextUrls(text);

  let verdict: RiskLevel = "安全";
  if (urlIntent?.brand && !urlIntent.official) verdict = "高危";
  else if (ruleScore >= 0.5) verdict = "高危";
  else if (ruleScore >= 0.3 || (intent?.score ?? 0) >= 0.55 || (urlIntent?.score ?? 0) >= 0.55) verdict = "可疑";

  return {
    verdict,
    signals: { ruleScore, intentScore: intent?.score ?? 0 },
  };
}

export async function POST(request: Request) {
  let parsed: z.infer<typeof bodySchema>;
  try {
    parsed = bodySchema.parse(await request.json());
  } catch {
    return Response.json({ message: "请求格式错误：需要 text 字段。" }, { status: 400 });
  }

  const normalized = await normalize(parsed.text);
  const { verdict, signals } = lightweightVerdict(parsed.text, normalized);

  const prev = (parsed.conversation ?? newConversation()) as ConversationState;
  const conversation = appendRound(prev, parsed.text, verdict, signals);
  const warning = checkConversationWarning(conversation);

  return Response.json(
    {
      conversation,
      round: conversation.rounds.length,
      stage: conversation.stage,
      risk: conversation.rounds.at(-1)?.risk ?? 0,
      verdict,
      warning,
    },
    { headers: { "Cache-Control": "no-store" } },
  );
}
