// src/lib/graph/build.ts —— 从案例构建诈骗知识图谱（工作包二 · 方向 B）
//
// 边类型（文档给定）：
//   CO_OCCURS  —— 同案例内实体共现
//   REUSES     —— 复用同一话术指纹（两个案件的话术指纹相同）
//   SAME_OWNER —— 相同收款账户/收款码（bankcard / qrcode 在多起案件中出现）

import type { Entity, EntityType } from "./entities";
import { extractEntities, entityKey } from "./entities";
import { clusterFingerprint } from "./fingerprint";
import { getTrustedDomain } from "@/lib/trusted-domains";

export type EdgeKind = "CO_OCCURS" | "REUSES" | "SAME_OWNER";

export interface GraphCase {
  id: string;
  title: string;
  category: string;
  publishedAt?: string;
  sourceUrl?: string;
  entities: Entity[];
}

export interface GraphNode {
  key: string;
  type: EntityType;
  value: string;
  degree: number;
  caseIds: string[];
  /** 是否出现在案情文本中（false = 只来自报道来源链接，不能当团伙特征） */
  inText: boolean;
}

export interface GraphEdge {
  src: string;
  dst: string;
  kind: EdgeKind;
  weight: number;
}

export interface FraudGraph {
  nodes: GraphNode[];
  edges: GraphEdge[];
  cases: GraphCase[];
  /** 案件簇：共享同一话术指纹或收款账户的一组案件 */
  clusters: Array<{ id: string; kind: EdgeKind; caseIds: string[]; label: string }>;
}

export interface CaseInput {
  id: string;
  title?: string;
  category?: string;
  content?: string;
  scriptText?: string | null;
  publishedAt?: string | null;
  sourceUrl?: string | null;
}

export function buildGraph(inputs: CaseInput[]): FraudGraph {
  const caseMap = new Map<string, GraphCase>();
  const nodeMap = new Map<string, GraphNode>();
  const edgeKey = (a: string, b: string, kind: EdgeKind) => `${kind}|${a <= b ? a : b}|${a <= b ? b : a}`;
  const edgeMap = new Map<string, GraphEdge>();

  const addNode = (e: Entity, caseId: string, inText: boolean) => {
    const key = entityKey(e);
    let node = nodeMap.get(key);
    if (!node) {
      node = { key, type: e.type, value: e.value, degree: 0, caseIds: [], inText: false };
      nodeMap.set(key, node);
    }
    if (!node.caseIds.includes(caseId)) node.caseIds.push(caseId);
    if (inText) node.inText = true;
    return node;
  };

  for (const input of inputs) {
    // 案情文本（标题/正文/话术）与来源链接分开抽实体：
    // 来源域名（如 m.gmw.cn）是媒体报道站点，不是诈骗团伙特征，不能混进先验计算
    const bodyText = [input.title, input.content, input.scriptText].filter(Boolean).join("\n");
    const bodyEntities = extractEntities(bodyText ?? "").filter((e) => {
      if (e.type === "fingerprint") return false;
      // 可信官方域名不算团伙特征
      if (e.type === "domain" && getTrustedDomain(`https://${e.value}`)) return false;
      return true;
    });
    const sourceEntities = input.sourceUrl
      ? extractEntities(input.sourceUrl).filter(
          (e) => e.type === "domain" && !getTrustedDomain(`https://${e.value}`),
        )
      : [];
    const entities: Entity[] = [...bodyEntities];
    for (const se of sourceEntities) {
      if (!entities.some((e) => entityKey(e) === entityKey(se))) entities.push(se);
    }
    // 用「类别 + 意图签名」的聚类指纹替换逐字指纹（离线近似 embedding 聚类）
    const clusterFp = clusterFingerprint(input.category ?? "", bodyText ?? "");
    if (clusterFp) entities.push({ type: "fingerprint", value: clusterFp });
    // 只保留「有连接价值」的实体：指纹、域名、账户、二维码、电话
    const caseId = input.id;
    const gc: GraphCase = {
      id: caseId,
      title: input.title ?? "",
      category: input.category ?? "",
      publishedAt: input.publishedAt ?? undefined,
      sourceUrl: input.sourceUrl ?? undefined,
      entities,
    };
    caseMap.set(caseId, gc);

    for (const e of entities) {
      const fromBody =
        e.type === "fingerprint" || bodyEntities.some((be) => entityKey(be) === entityKey(e));
      addNode(e, caseId, fromBody);
    }

    // CO_OCCURS：同案例内实体两两共现（跳过指纹自身与实体的自环）
    const keys = entities.map(entityKey);
    for (let i = 0; i < keys.length; i++) {
      for (let j = i + 1; j < keys.length; j++) {
        const a = keys[i];
        const b = keys[j];
        if (a === b) continue;
        const kind: EdgeKind = "CO_OCCURS";
        const k = edgeKey(a, b, kind);
        const prev = edgeMap.get(k);
        if (prev) prev.weight += 1;
        else edgeMap.set(k, { src: a, dst: b, kind, weight: 1 });
      }
    }
  }

  // REUSES / SAME_OWNER：跨案件复用
  const byFingerprint = new Map<string, string[]>();
  const byOwner = new Map<string, string[]>();
  for (const gc of caseMap.values()) {
    for (const e of gc.entities) {
      if (e.type === "fingerprint") {
        const list = byFingerprint.get(e.value) ?? [];
        list.push(gc.id);
        byFingerprint.set(e.value, list);
      }
      if (e.type === "bankcard" || e.type === "qrcode") {
        const list = byOwner.get(`${e.type}:${e.value}`) ?? [];
        if (!list.includes(gc.id)) list.push(gc.id);
        byOwner.set(`${e.type}:${e.value}`, list);
      }
    }
  }

  const clusters: FraudGraph["clusters"] = [];

  // 同一话术指纹出现在多个案件 → REUSES 边 + 一个案件簇
  for (const [fp, caseIds] of byFingerprint) {
    if (caseIds.length < 2) continue;
    const nodeKey = `fingerprint:${fp}`;
    // 同一指纹下，把各案件的实体都连到指纹节点（端点必须是实体 key，不是案件 id）
    for (const caseId of caseIds) {
      const gc = caseMap.get(caseId);
      if (!gc) continue;
      for (const e of gc.entities) {
        if (e.type === "fingerprint") continue;
        const k = edgeKey(nodeKey, entityKey(e), "REUSES");
        if (!edgeMap.has(k)) edgeMap.set(k, { src: nodeKey, dst: entityKey(e), kind: "REUSES", weight: 1 });
      }
    }
    clusters.push({ id: `fp-${fp}`, kind: "REUSES", caseIds, label: `话术指纹 ${fp}` });
  }

  // 同一收款账户 / 收款码出现在多个案件 → SAME_OWNER 边 + 案件簇
  for (const [ownerKey, caseIds] of byOwner) {
    if (caseIds.length < 2) continue;
    // 同一收款账户出现在多起案件：把它连到这些案件的话术指纹上
    for (const caseId of caseIds) {
      const gc = caseMap.get(caseId);
      if (!gc) continue;
      const fp = gc.entities.find((e) => e.type === "fingerprint");
      if (!fp) continue;
      const k = edgeKey(ownerKey, entityKey(fp), "SAME_OWNER");
      if (!edgeMap.has(k)) edgeMap.set(k, { src: ownerKey, dst: entityKey(fp), kind: "SAME_OWNER", weight: 1 });
    }
    clusters.push({ id: `own-${ownerKey}`, kind: "SAME_OWNER", caseIds, label: `收款账户 ${ownerKey}` });
  }

  // 度统计
  for (const edge of edgeMap.values()) {
    for (const key of [edge.src, edge.dst]) {
      const n = nodeMap.get(key);
      if (n) n.degree += 1;
    }
  }

  return {
    nodes: [...nodeMap.values()],
    edges: [...edgeMap.values()],
    cases: [...caseMap.values()],
    clusters,
  };
}
