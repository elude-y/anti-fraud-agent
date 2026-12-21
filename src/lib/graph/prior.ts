// src/lib/graph/prior.ts —— 团伙先验分（工作包二 · 方向 B）
//
// 公式（文档给定）：
//   prior = clamp( 1 - exp(-lambda * N), 0, 1 )    N = 命中团伙实体数, lambda ≈ 0.5
//   final = max( prior, 团伙历史最高风险标签对应分 )
//
// 先验分作为额外信号输入现有置信度融合模块（不改变单轮研判的判定逻辑：
// 调用方自行决定是否把它作为额外证据）。

import type { RiskLevel } from "@/lib/contracts";
import { extractEntities, entityKey } from "./entities";
import type { FraudGraph } from "./build";
import { intentSignature } from "./fingerprint";

export const GANG_LAMBDA = 0.5;

const RISK_SCORE: Record<RiskLevel, number> = {
  安全: 0,
  待核验: 0.25,
  可疑: 0.55,
  高危: 0.8,
  诈骗: 0.95,
};

export function gangPrior(hitCount: number, lambda = GANG_LAMBDA): number {
  const n = Math.max(0, hitCount);
  return Math.min(1, Math.max(0, 1 - Math.exp(-lambda * n)));
}

export interface PriorMatch {
  /** 命中的团伙实体数（出现在 ≥2 起案件中的实体） */
  hitCount: number;
  prior: number;
  /** 团伙历史最高风险标签对应的分 */
  historyRisk: number;
  final: number;
  matchedEntities: string[];
  /** 可回溯的案件簇 */
  clusterIds: string[];
  caseIds: string[];
}

/**
 * 给定一段文本，在已有图谱中计算团伙先验分与可回溯的案件簇。
 * 只有「出现在 ≥2 起案件」的实体才算团伙特征（单次出现不算团伙）。
 */
export function matchGangPrior(text: string, graph: FraudGraph): PriorMatch {
  const entities = extractEntities(text);
  const keys = new Set(entities.map(entityKey));
  // 话术指纹节点是「类别 + 意图签名」，文本侧用同一套签名去比，
  // 而不是拿逐字哈希去匹配（两者算法本来就不同）
  const sig = intentSignature(text ?? "");

  const matchedEntities: string[] = [];
  const caseIds = new Set<string>();
  const clusterIds = new Set<string>();

  for (const node of graph.nodes) {
    if (!node.inText) continue; // 只来自报道来源链接的域名不算团伙特征
    const isFingerprintHit =
      node.type === "fingerprint" &&
      node.value.endsWith(`-${sig.code}`) &&
      text.includes(node.value.slice(0, node.value.lastIndexOf("-")));
    if (!keys.has(node.key) && !isFingerprintHit) continue;
    if (node.caseIds.length < 2) continue; // 团伙特征：同实体出现在 ≥2 起案件
    matchedEntities.push(node.key);
    for (const cid of node.caseIds) caseIds.add(cid);
  }
  for (const cluster of graph.clusters) {
    if (cluster.caseIds.some((cid) => caseIds.has(cid))) clusterIds.add(cluster.id);
  }

  const hitCount = matchedEntities.length;
  const prior = gangPrior(hitCount);

  let historyRisk = 0;
  for (const cid of caseIds) {
    const gc = graph.cases.find((c) => c.id === cid);
    if (!gc) continue;
    // 案件本身不带风险标签时按「诈骗」处理（案例库均为诈骗案例）
    const label: RiskLevel = "诈骗";
    historyRisk = Math.max(historyRisk, RISK_SCORE[label]);
  }

  return {
    hitCount,
    prior: Number(prior.toFixed(4)),
    historyRisk,
    final: Number(Math.max(prior, historyRisk).toFixed(4)),
    matchedEntities,
    clusterIds: [...clusterIds],
    caseIds: [...caseIds],
  };
}
