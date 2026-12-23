// src/lib/agent/synthesize.ts —— 综合研判：确定性分级 + 处置建议
import type { RiskLevel, SandboxResult } from '@/lib/contracts';
import type { ConfidenceResult } from './confidence';
import { analyzeIntent, INTENT_RISK_THRESHOLD } from './intent';
import { analyzeTextUrls } from './intent-url';
import { isNormalAppNotice, isUncertainNotice } from './rules';

const RISK_RANK: Record<RiskLevel, number> = { "安全": 0, "待核验": 1, "可疑": 2, "高危": 3, "诈骗": 4 };

/** 与生产 relevantRagMatch 一致：RAG 相似度低于此阈值不采信 */
export const MIN_RAG_SIMILARITY = 0.6;

/** 取更高风险的结论（统一封装，评测脚本与生产接口共用同一套判定） */
export function maxRisk(...levels: Array<RiskLevel | null | undefined>): RiskLevel {
  return levels
    .filter((level): level is RiskLevel => Boolean(level))
    .reduce((current, level) => (RISK_RANK[level] > RISK_RANK[current] ? level : current), "安全" as RiskLevel);
}

/** 白名单可信域名 → 权威"安全"，不被 RAG 覆盖 */
export function isTrustedDomainSafe(sandbox: SandboxResult | null): boolean {
  if (!sandbox || sandbox.verdict !== "安全") return false;
  const raw = sandbox.raw as { template?: string } | undefined;
  return raw?.template === "trusted-domain";
}

/**
 * 最终风险判定（唯一封装，网站接口与评测脚本共用）。
 *
 * 关键原则：白名单"安全"只是「网址可信」这一条安全证据，不能覆盖消息内容的
 * 高风险话术 / RAG 风险标签。取「沙箱 + RAG + 规则」三者的最高风险，
 * 因此"可信网址 + 诱导转账话术"会判为风险，而不是被白名单压成"安全"。
 *
 * 无任何证据时返回 fallback（生产接口用"待核验"，评测二分类用"安全"）。
 */
export function finalizeVerdict(
  sandboxVerdict: RiskLevel | null,
  ragVerdict: RiskLevel | null,
  ruleScore: number,
  fallback: RiskLevel,
  modelVerdict: RiskLevel | null = null,
): RiskLevel {
  const ruleVerdict: RiskLevel | null = ruleScore >= 0.5 ? "高危" : ruleScore >= 0.3 ? "可疑" : null;
  if (!sandboxVerdict && !ragVerdict && !ruleVerdict && !modelVerdict) return fallback;
  return maxRisk(sandboxVerdict, ragVerdict, ruleVerdict, modelVerdict);
}

export function deriveVerdict(
  confidence: ConfidenceResult,
  matches: Array<{ riskLabel: RiskLevel; similarity: number }>,
  sandbox: SandboxResult | null,
  rawText = "",
): RiskLevel {
  // 1) 白名单可信域名：权威安全，不被 RAG 覆盖
  if (isTrustedDomainSafe(sandbox)) return "安全";

  // 1.4) 正常通知保护：官方APP/官网查询、体检报告、订单发货、航班改签、税务退税等
  // 常规通知（不含索要凭证/转账/威胁），阻断高风险 RAG 案例的误覆盖（修复 H227 漂移与 4 条误报）。
  if (isNormalAppNotice(rawText)) return "安全";

  // 1.5) 证据不足模板（订单待支付/异地登录/欠费/密码强度/账户异常/身份被注册）：
  // 先于 RAG 覆盖判定，阻断这些「信息不全、需核实」句型被高风险案例（similarity=1.0）
  // 错误升级为诈骗；但若同时命中强规则（规则分 ≥0.5，如转账/验证码），仍按风险处理。
  if (isUncertainNotice(rawText) && confidence.signals.rule < 0.5) return "待核验";

  const sandboxVerdict: RiskLevel | null = sandbox ? (sandbox.verdict as RiskLevel) : null;
  // 2) RAG 只在相似度足够高且为"风险标签"时采信；RAG 命中安全案例不产生定论
  const ragVerdict = matches.length > 0
    && matches[0].similarity >= MIN_RAG_SIMILARITY
    && matches[0].riskLabel !== "安全"
    ? matches[0].riskLabel
    : null;

  // 3) 统一判定：取沙箱与 RAG 中风险更高的一方
  if (sandboxVerdict || ragVerdict) return maxRisk(sandboxVerdict, ragVerdict);

  // 4) 无沙箱无高置信 RAG：认规则信号 + 意图/域名仿冒组合信号（补关键词盲区）
  const intent = rawText ? analyzeIntent(rawText) : null;
  const urlIntent = rawText ? analyzeTextUrls(rawText) : null;
  // 品牌域名仿冒（含品牌字样但非官方域名）是强信号，直接判「高危」而非「可疑」，
  // 避免「icbc-verify.example.cn」这类明确仿冒被弱判成可疑后又被反思误降级为待核验。
  if (urlIntent?.brand && !urlIntent.official) return "高危";
  const hasSignal =
    confidence.signals.rule >= 0.3
    || (intent?.score ?? 0) >= INTENT_RISK_THRESHOLD
    || (urlIntent?.score ?? 0) >= INTENT_RISK_THRESHOLD;
  if (hasSignal) return "可疑";
  // 证据不足模板（订单待支付/异地登录/欠费/密码强度/账户异常/身份被注册）：缺关键上下文，
  // 路由到「待核验」而非硬判安全，体现系统对不确定性的处理能力
  if (isUncertainNotice(rawText)) return "待核验";
  return "安全";
}

export function deriveSuggestion(verdict: RiskLevel): string {
  switch (verdict) {
    case '诈骗':
      return '这是典型诈骗话术，请勿点击链接、勿提供任何个人信息，建议向 96110 举报。';
    case '高危':
      return '存在较高风险，请勿访问或填写信息，通过官方渠道核实后再处理。';
    case '可疑':
      return '存在可疑特征，请谨慎对待，核实来源后再决定是否继续。';
    case '待核验':
      return '暂未完成真实验证，无法确认该链接是否安全，请先通过官方渠道核实后再访问。';
    case '安全':
      return '未发现明显风险，可通过官方入口再次核验后访问。';
  }
}
