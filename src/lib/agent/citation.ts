import type { CitedClaim, CitedClaimType, EvidenceNode } from "@/lib/contracts";

const EVIDENCE_TYPES = ["input", "rag", "confidence", "sandbox", "repair", "model_signal", "synthesis", "reflection", "conclusion"] as const;

function splitClaims(summary: string) {
  const matches = summary.match(/[^。！？!?；;]+[。！？!?；;]?/gu) ?? [];
  return matches.map((item) => item.trim()).filter(Boolean);
}

function clamp(value: number) {
  return Math.max(0, Math.min(1, Number.isFinite(value) ? value : 0));
}

function classifyClaim(text: string): CitedClaimType {
  if (/(?:模板|推演|待核验|证据不足|无法确认|未实际观测)/.test(text)) return "unverified_assumption";
  if (/(?:案例|相似|话术|参考案例)/.test(text)) return "case_similarity";
  if (/(?:识别|检查|检测到|返回|提取|命中|已通过|检查得到)/.test(text)) return "observed_fact";
  return "rule_inference";
}

function idsFor(text: string, evidence: EvidenceNode[]) {
  const byType = new Map(evidence.map((node) => [node.type, node.id] as const));
  const ids = new Set<string>();
  const add = (type: EvidenceNode["type"]) => {
    const id = byType.get(type);
    if (id) ids.add(id);
  };

  if (/(?:识别|输入|提取|实体|风险词|链接输入)/.test(text)) add("input");
  if (/(?:案例|相似|话术|参考案例|RAG)/i.test(text)) add("rag");
  if (/(?:链接|域名|页面|跳转|表单|脚本|截图|沙箱|模板|落地页)/.test(text)) add("sandbox");
  if (/(?:规则|诱导|转账|验证码|敏感|风险特征|操作要求|要求你)/.test(text)) add("confidence");
  if (/(?:补查|补充检索|受控补查)/.test(text)) add("repair");
  if (/(?:专用模型|模型裁决|模型信号)/.test(text)) add("model_signal");
  if (/(?:自检|反思|冲突|降级)/.test(text)) add("reflection");

  if (ids.size === 0) {
    add("input");
    add("confidence");
  }
  if (ids.size === 0) {
    const independent = evidence.find((node) => !["synthesis", "reflection", "conclusion"].includes(node.type));
    if (independent) ids.add(independent.id);
    else if (evidence[0]) ids.add(evidence[0].id);
  }
  return [...ids];
}

/**
 * 将研判摘要拆成可逐句定位的 claim，并把 claim 映射回证据节点。
 * 这是确定性的引用生成器，不做额外的自由生成，方便复现和离线评测。
 */
export function buildCitedClaims(summary: string, evidence: EvidenceNode[], baseConfidence: number): CitedClaim[] {
  if (!evidence.length) return [];
  const claims = splitClaims(summary);
  const source = claims.length ? claims : [summary];
  return source.map((text, index) => {
    const claimType = classifyClaim(text);
    const typeConfidence = claimType === "observed_fact"
      ? 0.94
      : claimType === "case_similarity"
        ? 0.82
        : claimType === "rule_inference"
          ? 0.76
          : 0.58;
    return {
      id: `claim-${index + 1}`,
      text,
      evidenceIds: idsFor(text, evidence),
      claimType,
      confidence: clamp(Math.min(typeConfidence, baseConfidence + 0.04)),
    };
  });
}

export function claimTypeLabel(type: CitedClaimType) {
  if (type === "observed_fact") return "观测事实";
  if (type === "case_similarity") return "案例相似";
  if (type === "unverified_assumption") return "待核验推断";
  return "规则推断";
}

export function evidenceNodeTypeLabel(type: EvidenceNode["type"]) {
  if (type === "input") return "输入";
  if (type === "rag") return "案例检索";
  if (type === "confidence") return "前置评估";
  if (type === "sandbox") return "沙箱验证";
  if (type === "repair") return "受控补查";
  if (type === "model_signal") return "专用模型信号";
  if (type === "synthesis") return "综合研判";
  if (type === "reflection") return "反思自检";
  return "结论";
}

// Keep the allowed node types explicit for smoke tests and future schema checks.
export const CITATION_EVIDENCE_TYPES = EVIDENCE_TYPES;
