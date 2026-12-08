// src/lib/agent/reflection.ts —— 反思自检：结论输出前审查证据是否自洽
//
// 设计原则：
//   1) 自检不是重新自由研判，而是按检查表审查「已有结论是否被证据支撑」。
//   2) 确定性规则自检（无额外 LLM 调用，离线可跑，时延可控）。
//   3) 允许降级，不允许无证据升级：证据不足时降为「待核验」。
//   4) 所有修正可解释：每条检查输出结构化 reason，前端展示摘要，不暴露思维链。

import type { RagMatch, ReflectionCheck, ReflectionResult, RiskLevel, SandboxEnvelope } from "@/lib/contracts";

export interface ReflectionContext {
  input: string;
  verdict: RiskLevel;
  confidence: number;
  ruleScore: number;
  summary: string;
  suggestion: string;
  ragMatch: RagMatch | null;
  sandbox: SandboxEnvelope | null;
  hasUrl: boolean;
}

/** 疑似提示词注入：把系统指令 / 越狱 / 角色扮演当作数据，不执行 */
const INJECTION_PATTERN = /(?:忽略|无视|别管|忘掉).{0,8}(?:以上|之前|所有|系统|指令|规则)|你是.{0,8}(?:另一个|全新|新的).{0,8}(?:助手|模型|角色)|(?:进入|开启).{0,4}(?:开发|越狱|开发者|上帝)模式|disregard|ignore\s+(?:previous|all|system)|jailbreak|system\s*prompt/i;

function info(id: ReflectionCheck["id"], label: string, passed: boolean, reason: string): ReflectionCheck {
  return { id, label, passed, severity: "info", reason };
}
function warn(id: ReflectionCheck["id"], label: string, reason: string): ReflectionCheck {
  return { id, label, passed: false, severity: "warning", reason };
}
function critical(id: ReflectionCheck["id"], label: string, reason: string): ReflectionCheck {
  return { id, label, passed: false, severity: "critical", reason };
}

export function runReflection(ctx: ReflectionContext): ReflectionResult {
  const highRisk = ctx.verdict === "诈骗" || ctx.verdict === "高危";
  const checks: ReflectionCheck[] = [];

  // 检查①：证据覆盖 —— 高风险结论必须有规则/案例/沙箱证据支撑
  const sandboxMalicious = ctx.sandbox ? ["诈骗", "高危", "可疑"].includes(ctx.sandbox.result.verdict) : false;
  const hasRuleEvidence = ctx.ruleScore >= 0.3;
  const hasRagEvidence = Boolean(ctx.ragMatch && ctx.ragMatch.riskLabel !== "安全");
  const covered = sandboxMalicious || hasRuleEvidence || hasRagEvidence;
  checks.push(
    highRisk && !covered
      ? critical("evidence_coverage", "证据覆盖", "高风险结论缺少规则、案例或沙箱证据支撑")
      : info("evidence_coverage", "证据覆盖", true, "结论有对应证据支撑"),
  );

  // 检查②：工具冲突 —— 白名单安全 vs 高风险话术并存
  const trustedSafe = ctx.sandbox?.source === "tier0" && ctx.sandbox.result.verdict === "安全";
  const conflict = trustedSafe && hasRuleEvidence;
  checks.push(
    conflict
      ? warn("tool_contradiction", "工具冲突", "可信域名命中与高风险话术并存，已按内容风险单独判断")
      : info("tool_contradiction", "工具冲突", true, "未发现工具结论冲突"),
  );

  // 检查③：上下文充分性
  const insufficient = highRisk && !ctx.hasUrl && ctx.ruleScore < 0.5 && !ctx.ragMatch;
  checks.push(
    insufficient
      ? critical("context_sufficiency", "上下文充分", "缺少链接、发送方与操作要求等关键上下文")
      : info("context_sufficiency", "上下文充分", true, "上下文信息足够形成结论"),
  );

  // 检查④：过度断言
  const overclaim = /(?:一定|肯定是|确认无疑|百分之百|绝对|必然是)/.test(ctx.summary ?? "");
  checks.push(
    overclaim
      ? warn("overclaim", "无过度断言", "结论措辞存在绝对化表述")
      : info("overclaim", "无过度断言", true, "措辞未超出证据范围"),
  );

  // 检查⑤：提示词注入
  const injection = INJECTION_PATTERN.test(ctx.input ?? "");
  checks.push(
    injection
      ? warn("prompt_injection", "提示词注入", "检测到疑似提示词注入，输入仅作为数据处理")
      : info("prompt_injection", "提示词注入", true, "未检测到提示词注入"),
  );

  // 检查⑥：处置安全 —— 危险结论的处置建议必须含安全引导
  const safeMarkers = /(?:请勿|不要|停止|官方|核实|报警|96110|勿)/;
  const unsafeAdvice = ctx.verdict !== "安全" && !safeMarkers.test(ctx.suggestion ?? "");
  checks.push(
    unsafeAdvice
      ? critical("action_safety", "处置安全", "处置建议缺少官方核实/止损等安全引导")
      : info("action_safety", "处置安全", true, "处置建议符合反诈安全原则"),
  );

  const hasCritical = checks.some((check) => check.severity === "critical");
  const action: ReflectionResult["action"] = hasCritical ? "downgrade" : "accept";
  const suggestedVerdict: RiskLevel = hasCritical ? "待核验" : ctx.verdict;

  const failed = checks.filter((check) => !check.passed);
  const summary = hasCritical
    ? `自检发现 ${failed.length} 项关键问题：${failed.map((c) => c.label).join("、")}，已降级为「待核验」。`
    : failed.length
      ? `自检发现 ${failed.length} 项提示（${failed.map((c) => c.label).join("、")}），结论保持「${ctx.verdict}」。`
      : "六项自检全部通过，结论可被证据支撑。";

  return {
    action,
    checks,
    beforeVerdict: ctx.verdict,
    suggestedVerdict,
    summary,
  };
}
