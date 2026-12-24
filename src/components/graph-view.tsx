"use client";

// 团伙与话术关联图谱（工作包二 · 方向 B 六色有机知识星图）
// 100% 真实数据（179 起案件 + 41 个复用话术簇 + 12 个来源/对照枢纽），
// 统一球形星图 + 六色水彩星云光晕 + 渐进式语义放大（最高 600% + 全屏大图）+ 底部六类彩色分区索引

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ArrowLeft,
  ArrowSquareOut,
  ArrowsIn,
  ArrowsOut,
  Compass,
  Graph,
  MagnifyingGlass,
  MagnifyingGlassPlus,
  Minus,
  Plus,
  Rows,
  X,
} from "@phosphor-icons/react";
import graphData from "@/lib/graph/graph-data.json";
import styles from "./graph-view.module.css";

interface RawGraphNode {
  key: string;
  type: "domain" | "phone" | "bankcard" | "qrcode" | "fingerprint" | string;
  value: string;
  degree: number;
  caseIds: string[];
  inText?: boolean;
}

interface RawGraphEdge {
  src: string;
  dst: string;
  kind: string;
  weight: number;
}

interface RawGraphCluster {
  id: string;
  kind: string;
  caseIds: string[];
  label: string;
}

interface GraphCase {
  id: string;
  title: string;
  category: string;
  publishedAt: string | null;
  sourceUrl: string | null;
}

const DATA = graphData as unknown as {
  stats: { cases: number; nodes: number; edges: number; clusters: number };
  nodes: RawGraphNode[];
  edges: RawGraphEdge[];
  clusters: RawGraphCluster[];
  cases: GraphCase[];
};

const CASE_BY_ID = new Map<string, GraphCase>(DATA.cases.map((c) => [c.id, c]));

const MEDIA_PORTAL_NAME: Record<string, string> = {
  "m.gmw.cn": "光明网",
  "daan.cpd.com.cn": "中国警察网",
  "news.cctv.cn": "央视网",
  "news.cn": "新华网",
  "cbgc.scol.com.cn": "四川在线",
  "epaper.sxxynews.com.cn": "咸阳日报",
  "news.ycwb.com": "羊城晚报",
  "news.youth.cn": "中国青年网",
};

const PHONE_LABEL: Record<string, string> = {
  "95588": "工行 95588",
  "95555": "招行 95555",
  "0261020001": "政务热线",
};

// 六大反诈星区色彩体系（丰富的翡翠绿 / 钴蓝 / 暖橙 / 鸢尾紫 / 绯红 / 鎏金，还原高阶知识星图层次）
export interface SectorDef {
  id: string;
  name: string;
  shortName: string;
  en: string;
  desc: string;
  color: string;
  secondaryColor: string;
  lightColor: string;
  tintBg: string;
  angleDeg: number; // 星区中心方位角（度）
  spanDeg: number; // 星区张角
  categories: string[];
}

const SECTORS: SectorDef[] = [
  {
    id: "finance",
    name: "金融与虚拟币",
    shortName: "金融虚拟币",
    en: "Finance & Crypto",
    desc: "虚拟货币、投资理财、贷款、刷单",
    color: "#0e9f75",
    secondaryColor: "#0891b2",
    lightColor: "#34d399",
    tintBg: "#ecfdf5",
    angleDeg: -75,
    spanDeg: 62,
    categories: ["虚拟货币与AI伪造", "虚假投资理财", "贷款/信用服务", "刷单返利"],
  },
  {
    id: "impersonation",
    name: "身份冒充与交友",
    shortName: "身份冒充",
    en: "Impersonation",
    desc: "冒充领导、公检法、客服、婚恋",
    color: "#2563eb",
    secondaryColor: "#4f46e5",
    lightColor: "#60a5fa",
    tintBg: "#eff6ff",
    angleDeg: -138,
    spanDeg: 58,
    categories: ["冒充领导/熟人", "冒充客服", "网络婚恋/交友", "冒充公检法"],
  },
  {
    id: "commerce",
    name: "交易与出行理赔",
    shortName: "交易理赔",
    en: "Trade & Claims",
    desc: "游戏交易、中奖、快递、机票、ETC",
    color: "#ea580c",
    secondaryColor: "#f59e0b",
    lightColor: "#fb923c",
    tintBg: "#fff7ed",
    angleDeg: 162,
    spanDeg: 60,
    categories: ["网络游戏交易", "中奖", "快递理赔", "机票退改签", "ETC", "退费"],
  },
  {
    id: "livelihood",
    name: "民生养老与社保",
    shortName: "民生社保",
    en: "Livelihood & KYC",
    desc: "医保社保、养老诈骗、账户核验",
    color: "#7c3aed",
    secondaryColor: "#a855f7",
    lightColor: "#a78bfa",
    tintBg: "#f5f3ff",
    angleDeg: -10,
    spanDeg: 64,
    categories: ["医保社保", "养老诈骗", "KYC/账户核验", "其他电信网络诈骗", "其他与求职购物"],
  },
  {
    id: "illicit",
    name: "黑产跑分与资产",
    shortName: "黑产资产",
    en: "Illicit Assets",
    desc: "两卡跑分洗钱、涉案收款码",
    color: "#e11d48",
    secondaryColor: "#db2777",
    lightColor: "#fb7185",
    tintBg: "#fff1f2",
    angleDeg: 54,
    spanDeg: 54,
    categories: ["两卡/跑分洗钱"],
  },
  {
    id: "sources",
    name: "报道源与官方对照",
    shortName: "报道对照",
    en: "Sources & Ref",
    desc: "权威报道网站、95588 正常通知对照",
    color: "#ca8a04",
    secondaryColor: "#d97706",
    lightColor: "#facc15",
    tintBg: "#fefce8",
    angleDeg: 108,
    spanDeg: 52,
    categories: ["正常服务", "银行"],
  },
];

const SECTOR_BY_ID = new Map(SECTORS.map((s) => [s.id, s]));

function sectorForCategory(category: string): SectorDef {
  for (const s of SECTORS) {
    if (s.categories.includes(category)) return s;
  }
  return SECTORS[3];
}

interface ParsedFingerprint {
  category: string;
  code: string;
  credential: boolean;
  transfer: boolean;
  urgency: boolean;
  action: boolean;
  tags: Array<{ key: "C" | "T" | "U" | "A" | "N"; label: string; short: string; detail: string }>;
  compactLabel: string;
}

function parseFingerprint(rawValue: string): ParsedFingerprint {
  const m = rawValue.match(/^(.*)-(C[01]T[01]U[01]A[01])$/);
  const category = m ? m[1] : rawValue;
  const code = m ? m[2] : "C0T0U0A0";
  const credential = code.includes("C1");
  const transfer = code.includes("T1");
  const urgency = code.includes("U1");
  const action = code.includes("A1");

  const tags: ParsedFingerprint["tags"] = [];
  if (credential) tags.push({ key: "C", label: "索要凭证", short: "要凭证", detail: "卡号 / 验证码 / 密码 / 人脸" });
  if (transfer) tags.push({ key: "T", label: "诱导转账", short: "诱转账", detail: "汇款 / 保证金 / 验资 / 安全账户" });
  if (urgency) tags.push({ key: "U", label: "制造紧迫", short: "催时限", detail: "冻结 / 逾期 / 停用倒计时" });
  if (action) tags.push({ key: "A", label: "引导跳转", short: "引跳转", detail: "点链接 / 扫码 / 下载第三方App" });
  if (tags.length === 0) {
    tags.push({ key: "N", label: "隐蔽话术", short: "情境诱导", detail: "无显式敏感词，偏信任或情感渗透" });
  }

  const compactLabel =
    tags.length === 1
      ? tags[0].label
      : tags
          .slice(0, 2)
          .map((t) => t.short)
          .join("+");

  return { category, code, credential, transfer, urgency, action, tags, compactLabel };
}

function tacticPillClass(key: "C" | "T" | "U" | "A" | "N"): string {
  if (key === "C") return styles.tacticC;
  if (key === "T") return styles.tacticT;
  if (key === "U") return styles.tacticU;
  if (key === "A") return styles.tacticA;
  return styles.tacticN;
}

type GalaxyNodeKind = "cluster" | "case" | "source" | "phone" | "qrcode";

interface GalaxyNode {
  id: string;
  kind: GalaxyNodeKind;
  sectorId: string;
  color: string;
  isDarkAccent: boolean;
  title: string;
  subtitle: string;
  rawCode: string;
  caseIds: string[];
  fp?: ParsedFingerprint;
  x: number;
  y: number;
  r: number;
  isLandmark: boolean;
  landmarkLabel?: string;
}

interface GalaxyEdge {
  id: string;
  src: string;
  dst: string;
  color: string;
  kind: "cluster-case" | "source-link" | "cross-bridge";
  weight: number;
}

interface GalaxyModel {
  nodes: GalaxyNode[];
  edges: GalaxyEdge[];
  nodeMap: Map<string, GalaxyNode>;
  sectorCenters: Map<string, { x: number; y: number; r: number }>;
  bounds: { x: number; y: number; w: number; h: number };
}

/** 确定性伪随机生成器（确保服务端与客户端渲染 100% 稳定一致，零 Hydration 差异） */
function mulberry32(seedInit: number) {
  let a = seedInit >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * 构建 100% 真实数据驱动的「六色统一球形知识星图」：
 * - 41 个真实话术簇（双环核心节点）
 * - 179 起真实案件（围绕话术簇与来源有机排布的彩色节点）
 * - 12 个真实报道源/官方热线/涉案收款码（深墨色标杆锚点）
 * 总计 232 个真实可点击节点 + 400+ 条语义关系边
 */
function buildGalaxyModel(): GalaxyModel {
  const rand = mulberry32(20261224);
  const CX = 560;
  const CY = 390;
  const MAX_R = 335;

  const nodes: GalaxyNode[] = [];
  const edges: GalaxyEdge[] = [];
  const edgeDedup = new Set<string>();

  const addEdge = (src: string, dst: string, color: string, kind: GalaxyEdge["kind"], weight = 1) => {
    if (src === dst) return;
    const key = src < dst ? `${src}|${dst}` : `${dst}|${src}`;
    if (edgeDedup.has(key)) return;
    edgeDedup.add(key);
    edges.push({ id: key, src, dst, color, kind, weight });
  };

  // 建立 案件ID → 所属话术簇ID 的映射
  const caseToClusterId = new Map<string, string>();
  const clusterMeta = DATA.clusters.map((c) => {
    const fp = parseFingerprint(c.id.replace(/^fp-/, ""));
    const sector = sectorForCategory(fp.category);
    for (const cid of c.caseIds) {
      if (!caseToClusterId.has(cid)) caseToClusterId.set(cid, `cluster:${c.id}`);
    }
    return { cluster: c, fp, sector };
  });

  // 按星区分组话术簇，并在每个星区扇形中按「类别聚合 + 径向分层」排布
  const clustersBySector = new Map<string, typeof clusterMeta>();
  for (const s of SECTORS) clustersBySector.set(s.id, []);
  for (const item of clusterMeta) {
    clustersBySector.get(item.sector.id)!.push(item);
  }

  // 每个星区均衡挑选 1~2 个体量最大的旗舰地标，确保六大色区（含紫色民生区与玫红黑产区）均有清晰浮标
  const sectorCenters = new Map<string, { x: number; y: number; r: number }>();

  for (const sector of SECTORS) {
    const list = clustersBySector.get(sector.id) ?? [];
    list.sort((a, b) => b.cluster.caseIds.length - a.cluster.caseIds.length);

    const baseRad = (sector.angleDeg * Math.PI) / 180;
    const spanRad = (sector.spanDeg * Math.PI) / 180;

    // 星区水彩星云中心点
    sectorCenters.set(sector.id, {
      x: Math.round(CX + Math.cos(baseRad) * 165),
      y: Math.round(CY + Math.sin(baseRad) * 158),
      r: sector.id === "illicit" || sector.id === "sources" ? 165 : 215,
    });

    // 同一类别的话术簇排在相近角度，并使用主/辅双色调让色彩层次更丰盈
    const catOrder = [...new Set(list.map((x) => x.fp.category))];
    const catCount = Math.max(1, catOrder.length);
    const pickedInSector = new Set<string>();
    const maxLandmarksForSector = sector.id === "illicit" || sector.id === "sources" ? 1 : 2;

    list.forEach((item, idx) => {
      const catIdx = catOrder.indexOf(item.fp.category);
      const frac = catCount === 1 ? 0.5 : (catIdx + 0.5) / catCount;
      const angleOffset = (frac - 0.5) * spanRad + (rand() - 0.5) * 0.2;
      const angle = baseRad + angleOffset;
      const ringDist = 88 + ((idx % 3) * 66 + (rand() - 0.5) * 28);
      const x = CX + Math.cos(angle) * Math.min(265, ringDist);
      const y = CY + Math.sin(angle) * Math.min(255, ringDist);
      const r = Math.min(15.5, 9 + Math.sqrt(item.cluster.caseIds.length) * 2.2);

      const canBeLandmark =
        pickedInSector.size < maxLandmarksForSector && !pickedInSector.has(item.fp.category);
      if (canBeLandmark) pickedInSector.add(item.fp.category);

      const nodeColor = catIdx % 2 === 1 ? sector.secondaryColor : sector.color;

      nodes.push({
        id: `cluster:${item.cluster.id}`,
        kind: "cluster",
        sectorId: sector.id,
        color: nodeColor,
        isDarkAccent: false,
        title: `${item.fp.category} · ${item.fp.compactLabel}`,
        subtitle: item.fp.tags.map((t) => t.label).join(" · "),
        rawCode: item.cluster.id,
        caseIds: item.cluster.caseIds,
        fp: item.fp,
        x,
        y,
        r,
        isLandmark: canBeLandmark,
        landmarkLabel: canBeLandmark ? `${item.fp.category} · ${item.cluster.caseIds.length}起` : undefined,
      });
    });

    // 同类别的不同话术变体之间建立脊柱连线
    for (let i = 0; i < list.length; i++) {
      for (let j = i + 1; j < list.length; j++) {
        if (list[i].fp.category === list[j].fp.category) {
          addEdge(`cluster:${list[i].cluster.id}`, `cluster:${list[j].cluster.id}`, sector.color, "cluster-case", 2);
        }
      }
    }
  }

  // 加入 12 个真实来源 / 热线 / 收款码枢纽（参考图里的深墨色圆形标杆节点，增加画面层次感）
  const entityHubs = DATA.nodes.filter((n) => n.type === "domain" || n.type === "phone" || n.type === "qrcode");
  const nodePosTmp = new Map(nodes.map((n) => [n.id, n]));

  entityHubs.forEach((hub, idx) => {
    const linkedClusters = new Set<string>();
    for (const cid of hub.caseIds) {
      const clId = caseToClusterId.get(cid);
      if (clId && nodePosTmp.has(clId)) linkedClusters.add(clId);
    }

    let x: number;
    let y: number;
    if (linkedClusters.size > 0) {
      let sx = 0;
      let sy = 0;
      for (const clId of linkedClusters) {
        const cl = nodePosTmp.get(clId)!;
        sx += cl.x;
        sy += cl.y;
      }
      // 放在关联簇的重心略偏内侧，形成自然的跨簇桥梁
      x = CX + (sx / linkedClusters.size - CX) * 0.72 + (rand() - 0.5) * 44;
      y = CY + (sy / linkedClusters.size - CY) * 0.72 + (rand() - 0.5) * 44;
    } else {
      const a = ((95 + idx * 14) * Math.PI) / 180;
      x = CX + Math.cos(a) * 215;
      y = CY + Math.sin(a) * 205;
    }

    const isQr = hub.type === "qrcode";
    const isPhone = hub.type === "phone";
    const sectorId = isQr ? "illicit" : "sources";
    const color = isQr ? "#df486b" : isPhone ? "#c59024" : "#1e293b";
    const label =
      hub.type === "domain"
        ? MEDIA_PORTAL_NAME[hub.value] ?? hub.value
        : isPhone
          ? PHONE_LABEL[hub.value] ?? hub.value
          : "涉案收款码";

    const isKeyPin =
      hub.value === "m.gmw.cn" ||
      hub.value === "daan.cpd.com.cn" ||
      hub.value === "news.cctv.cn" ||
      hub.value === "95588" ||
      isQr;

    const gNode: GalaxyNode = {
      id: `entity:${hub.key}`,
      kind: isQr ? "qrcode" : isPhone ? "phone" : "source",
      sectorId,
      color,
      isDarkAccent: !isQr,
      title: label,
      subtitle:
        hub.type === "domain"
          ? `权威媒体报道来源 (${hub.value}) · 不计入团伙风险分`
          : isPhone
            ? "正常官方通知对照热线 · 排除误报基线"
            : "刷单返利涉案收款码特征",
      rawCode: hub.value,
      caseIds: hub.caseIds,
      x,
      y,
      r: Math.min(15.5, 9.5 + Math.sqrt(hub.caseIds.length) * 1.9),
      isLandmark: isKeyPin,
      landmarkLabel: isKeyPin ? `${label} · ${hub.caseIds.length}起` : undefined,
    };
    nodes.push(gNode);
    nodePosTmp.set(gNode.id, gNode);

    for (const clId of linkedClusters) {
      addEdge(gNode.id, clId, "#475569", "source-link", 1.5);
    }
  });

  // 案件 -> 来源实体 索引
  const caseToEntityIds = new Map<string, string[]>();
  for (const hub of entityHubs) {
    for (const cid of hub.caseIds) {
      const arr = caseToEntityIds.get(cid) ?? [];
      arr.push(`entity:${hub.key}`);
      caseToEntityIds.set(cid, arr);
    }
  }

  // 加入全部 179 起真实案件作为有机卫星节点（围绕其话术簇散布，并连接同源/同类别邻近节点）
  const casesByCluster = new Map<string, GalaxyNode[]>();
  const sectorClustersList = new Map<string, GalaxyNode[]>();
  for (const n of nodes) {
    if (n.kind === "cluster") {
      const arr = sectorClustersList.get(n.sectorId) ?? [];
      arr.push(n);
      sectorClustersList.set(n.sectorId, arr);
    }
  }

  DATA.cases.forEach((c, idx) => {
    const sector = sectorForCategory(c.category);
    const parentClusterId = caseToClusterId.get(c.id);
    const parentCluster = parentClusterId ? nodePosTmp.get(parentClusterId) : undefined;
    const baseRad = (sector.angleDeg * Math.PI) / 180;
    const spanRad = (sector.spanDeg * Math.PI) / 180;

    let x: number;
    let y: number;
    if (parentCluster) {
      const a = rand() * Math.PI * 2;
      const dist = 26 + rand() * 54;
      x = parentCluster.x + Math.cos(a) * dist;
      y = parentCluster.y + Math.sin(a) * dist;
    } else {
      // 未落入 ≥2 案复用簇的独立真实案件，按其类别放入所属星区的有机云团中
      const a = baseRad + (rand() - 0.5) * spanRad * 0.96;
      const dist = 90 + rand() * 225;
      x = CX + Math.cos(a) * dist;
      y = CY + Math.sin(a) * dist;
    }

    // 12 色调丰富色彩层次：主色 + 辅色 + 少量深石墨锚点
    const isDarkAccent = idx % 8 === 0 && !parentCluster;
    const caseColor = isDarkAccent
      ? "#273345"
      : parentCluster
        ? parentCluster.color
        : idx % 2 === 1
          ? sector.secondaryColor
          : sector.color;
    const caseNode: GalaxyNode = {
      id: `case:${c.id}`,
      kind: "case",
      sectorId: sector.id,
      color: caseColor,
      isDarkAccent,
      title: c.title,
      subtitle: `${c.category}${c.publishedAt ? ` · ${c.publishedAt}` : " · 内部留存样本"}`,
      rawCode: c.id,
      caseIds: [c.id],
      x,
      y,
      r: parentCluster ? 4.4 + (idx % 3) * 0.65 : 3.8 + (idx % 2) * 0.7,
      isLandmark: false,
    };
    nodes.push(caseNode);
    nodePosTmp.set(caseNode.id, caseNode);

    if (parentCluster) {
      addEdge(caseNode.id, parentCluster.id, sector.color, "cluster-case", 1);
      const siblings = casesByCluster.get(parentCluster.id) ?? [];
      if (siblings.length > 0) {
        // 链式连接同簇内相邻案件，形成柔和有机的多边形网格感
        addEdge(caseNode.id, siblings[siblings.length - 1].id, sector.lightColor, "cluster-case", 0.7);
      }
      siblings.push(caseNode);
      casesByCluster.set(parentCluster.id, siblings);
    } else {
      // 连到同星区最近的同类别话术簇，保持整个星图连通有机
      const candidates = (sectorClustersList.get(sector.id) ?? []).filter(
        (cl) => cl.fp?.category === c.category,
      );
      const pool = candidates.length > 0 ? candidates : sectorClustersList.get(sector.id) ?? [];
      if (pool.length > 0) {
        let best = pool[0];
        let bestD = Infinity;
        for (const cand of pool) {
          const d = Math.hypot(cand.x - x, cand.y - y);
          if (d < bestD) {
            bestD = d;
            best = cand;
          }
        }
        addEdge(caseNode.id, best.id, sector.color, "cluster-case", 0.75);
      }
    }

    // 若案件有对应报道源/官方热线/收款码，补上真实连线
    for (const entId of caseToEntityIds.get(c.id) ?? []) {
      addEdge(caseNode.id, entId, "#64748b", "source-link", 0.8);
    }
  });

  // 跨星区语义桥接：共享相同高危意图组合（如同时命中「索要凭证+诱导转账」或「诱导转账+制造紧迫」）的核心簇轻连细丝
  const clusterNodes = nodes.filter((n) => n.kind === "cluster");
  for (let i = 0; i < clusterNodes.length; i++) {
    const a = clusterNodes[i];
    if (!a.fp || a.fp.code === "C0T0U0A0") continue;
    let bridgeCount = 0;
    for (let j = i + 1; j < clusterNodes.length && bridgeCount < 2; j++) {
      const b = clusterNodes[j];
      if (!b.fp || a.sectorId === b.sectorId) continue;
      if (a.fp.code === b.fp.code) {
        addEdge(a.id, b.id, "#94a3b8", "cross-bridge", 0.7);
        bridgeCount++;
      }
    }
  }

  // 轻微有机排斥松弛 + 球形边界约束，让 232 个节点疏密错落、绝不重叠成团
  for (let iter = 0; iter < 42; iter++) {
    for (let i = 0; i < nodes.length; i++) {
      const a = nodes[i];
      for (let j = i + 1; j < nodes.length; j++) {
        const b = nodes[j];
        const dx = a.x - b.x;
        const dy = a.y - b.y;
        const dist = Math.max(0.5, Math.hypot(dx, dy));
        const minGap = a.r + b.r + (a.kind === "cluster" && b.kind === "cluster" ? 34 : 11);
        if (dist < minGap) {
          const push = ((minGap - dist) / dist) * 0.36;
          const ox = dx * push;
          const oy = dy * push;
          a.x += ox;
          a.y += oy;
          b.x -= ox;
          b.y -= oy;
        }
      }
    }

    // 边轻度弹性拉回 + 限制在优雅的圆形星图轮廓内
    for (const e of edges) {
      if (e.kind === "cross-bridge") continue;
      const a = nodePosTmp.get(e.src);
      const b = nodePosTmp.get(e.dst);
      if (!a || !b) continue;
      const dx = b.x - a.x;
      const dy = b.y - a.y;
      const d = Math.max(1, Math.hypot(dx, dy));
      const rest = e.kind === "source-link" ? 88 : 42;
      if (d > rest) {
        const pull = (d - rest) * 0.014;
        const px = (dx / d) * pull;
        const py = (dy / d) * pull;
        a.x += px;
        a.y += py;
        b.x -= px;
        b.y -= py;
      }
    }

    for (const n of nodes) {
      const dx = n.x - CX;
      const dy = n.y - CY;
      const r = Math.hypot(dx, dy);
      if (r > MAX_R) {
        const k = MAX_R / r;
        n.x = CX + dx * k;
        n.y = CY + dy * k;
      }
    }
  }

  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;
  for (const n of nodes) {
    n.x = Math.round(n.x * 10) / 10;
    n.y = Math.round(n.y * 10) / 10;
    minX = Math.min(minX, n.x);
    maxX = Math.max(maxX, n.x);
    minY = Math.min(minY, n.y);
    maxY = Math.max(maxY, n.y);
  }

  // 按实际星云包络紧贴视口，确保默认 100% 视角球体饱满铺满画布、清晰大气
  const padX = 76;
  const padY = 52;
  const bw = Math.round(maxX - minX + padX * 2);
  const bh = Math.round(maxY - minY + padY * 2);

  return {
    nodes,
    edges,
    nodeMap: nodePosTmp,
    sectorCenters,
    bounds: { x: Math.round(minX - padX), y: Math.round(minY - padY), w: bw, h: bh },
  };
}

const GALAXY = buildGalaxyModel();

type ViewTab = "galaxy" | "clusters";

export default function GraphView() {
  const [viewTab, setViewTab] = useState<ViewTab>("galaxy");
  const [activeSectorId, setActiveSectorId] = useState<string | null>(null);
  const [activeNode, setActiveNode] = useState<GalaxyNode | null>(null);
  const [search, setSearch] = useState("");
  const [isFullscreen, setIsFullscreen] = useState(false);

  // 缩放视角状态（无 effect 内 setState，支持最高 600% 无损矢量放大）
  const [view, setView] = useState(GALAXY.bounds);
  const viewRef = useRef(view);
  useEffect(() => {
    viewRef.current = view;
  }, [view]);

  const svgRef = useRef<SVGSVGElement>(null);
  const dragRef = useRef<{ sx: number; sy: number; vx: number; vy: number; moved: boolean } | null>(null);
  const [isDragging, setIsDragging] = useState(false);

  useEffect(() => {
    if (!isFullscreen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setIsFullscreen(false);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [isFullscreen]);

  const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

  const zoomAt = useCallback((factor: number, cx: number, cy: number) => {
    const v = viewRef.current;
    const bw = GALAXY.bounds.w;
    const bh = GALAXY.bounds.h;
    const px = v.x + cx * v.w;
    const py = v.y + cy * v.h;
    // 支持 70% ~ 600% 极大倍率清晰放大
    const nw = clamp(v.w * factor, bw / 6, bw / 0.7);
    const nh = (nw * bh) / bw;
    setView({ x: px - cx * nw, y: py - cy * nh, w: nw, h: nh });
  }, []);

  const setZoomPercent = useCallback((percent: number) => {
    const v = viewRef.current;
    const bw = GALAXY.bounds.w;
    const bh = GALAXY.bounds.h;
    const pct = clamp(percent, 70, 600);
    const nw = bw / (pct / 100);
    const nh = (nw * bh) / bw;
    const cx = v.x + v.w / 2;
    const cy = v.y + v.h / 2;
    setView({ x: cx - nw / 2, y: cy - nh / 2, w: nw, h: nh });
  }, []);

  const fitAll = useCallback(() => {
    setView(GALAXY.bounds);
  }, []);

  /** 聚焦放大到指定主键大球（话术簇 / 报道源 / 热线 / 收款码），并向左偏置视口中心避开右侧详情抽屉 */
  const focusOnCluster = useCallback((primaryNode: GalaxyNode) => {
    const bw = GALAXY.bounds.w;
    const bh = GALAXY.bounds.h;
    const aspect = bw / Math.max(1, bh);

    // 收集该主键大球直接相连的节点（话术簇取其案件，报道源/热线/收款码取其关联簇与案件）
    let minX = primaryNode.x - 46;
    let maxX = primaryNode.x + 46;
    let minY = primaryNode.y - 46;
    let maxY = primaryNode.y + 46;
    for (const e of GALAXY.edges) {
      if (e.kind === "cross-bridge") continue;
      const otherId = e.src === primaryNode.id ? e.dst : e.dst === primaryNode.id ? e.src : null;
      if (!otherId) continue;
      const nb = GALAXY.nodeMap.get(otherId);
      if (!nb) continue;
      minX = Math.min(minX, nb.x - 24);
      maxX = Math.max(maxX, nb.x + 24);
      minY = Math.min(minY, nb.y - 24);
      maxY = Math.max(maxY, nb.y + 24);
    }

    const cx = (minX + maxX) / 2;
    const cy = (minY + maxY) / 2;
    const spanW = Math.max(210, maxX - minX + 95);
    const spanH = Math.max(185, maxY - minY + 90);
    // 右侧抽屉大约占据画布右侧 28% 宽度，因此将视口总宽适当放大并把簇重心放在画面约 37% 处
    const neededW = Math.max(spanW * 1.48, spanH * aspect);
    const nw = clamp(neededW, bw / 3.8, bw / 1.75);
    const nh = nw / aspect;
    setView({ x: cx - nw * 0.37, y: cy - nh * 0.5, w: nw, h: nh });
  }, []);

  const focusOnSector = useCallback((sectorId: string) => {
    const sectorNodes = GALAXY.nodes.filter((n) => n.sectorId === sectorId);
    if (sectorNodes.length === 0) return;
    let minX = Infinity;
    let maxX = -Infinity;
    let minY = Infinity;
    let maxY = -Infinity;
    for (const n of sectorNodes) {
      minX = Math.min(minX, n.x);
      maxX = Math.max(maxX, n.x);
      minY = Math.min(minY, n.y);
      maxY = Math.max(maxY, n.y);
    }
    const cx = (minX + maxX) / 2;
    const cy = (minY + maxY) / 2;
    const spanW = Math.max(240, maxX - minX + 120);
    const spanH = Math.max(210, maxY - minY + 110);
    const aspect = GALAXY.bounds.w / GALAXY.bounds.h;
    const nw = clamp(Math.max(spanW, spanH * aspect), GALAXY.bounds.w / 4.2, GALAXY.bounds.w * 0.78);
    const nh = nw / aspect;
    setView({ x: cx - nw / 2, y: cy - nh / 2, w: nw, h: nh });
  }, []);

  const selectPrimaryCluster = useCallback(
    (node: GalaxyNode) => {
      if (node.kind === "case") return;
      if (activeNode?.id === node.id) {
        setActiveNode(null);
        if (activeSectorId) focusOnSector(activeSectorId);
        else fitAll();
        return;
      }
      setActiveNode(node);
      focusOnCluster(node);
    },
    [activeNode?.id, activeSectorId, fitAll, focusOnCluster, focusOnSector],
  );

  // 绑定滚轮缩放（以指针位置为中心无损缩放）
  useEffect(() => {
    const svg = svgRef.current;
    if (!svg || viewTab !== "galaxy") return;
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      const rect = svg.getBoundingClientRect();
      const cx = (e.clientX - rect.left) / rect.width;
      const cy = (e.clientY - rect.top) / rect.height;
      zoomAt(e.deltaY < 0 ? 0.84 : 1.19, cx, cy);
    };
    svg.addEventListener("wheel", onWheel, { passive: false });
    return () => svg.removeEventListener("wheel", onWheel);
  }, [viewTab, zoomAt]);

  const zoomRatio = GALAXY.bounds.w / Math.max(1, view.w);
  const zoomPercent = Math.round(zoomRatio * 100);

  // 渐进式语义细节（LOD）：随着放大自动解锁更细颗粒度标签，彻底解决放大看不清问题
  const showClusterLabels = zoomRatio >= 1.55 || activeSectorId !== null;
  const showCaseLabels = zoomRatio >= 2.75;

  // 搜索匹配集合
  const searchMatchedIds = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return null;
    const set = new Set<string>();
    for (const n of GALAXY.nodes) {
      const hay = `${n.title} ${n.subtitle} ${n.rawCode}`.toLowerCase();
      if (hay.includes(q)) set.add(n.id);
    }
    return set;
  }, [search]);

  // 仅在点击主键大球时才高亮关联线与节点，悬停绝不闪烁
  const focusNode = activeNode;

  const { highlightedIds, activeEdgeIds } = useMemo(() => {
    if (focusNode) {
      const nodeSet = new Set<string>([focusNode.id]);
      const edgeSet = new Set<string>();
      for (const e of GALAXY.edges) {
        if (e.src === focusNode.id) {
          nodeSet.add(e.dst);
          edgeSet.add(e.id);
        } else if (e.dst === focusNode.id) {
          nodeSet.add(e.src);
          edgeSet.add(e.id);
        }
      }
      return { highlightedIds: nodeSet, activeEdgeIds: edgeSet };
    }
    if (searchMatchedIds) {
      const set = new Set<string>(searchMatchedIds);
      for (const e of GALAXY.edges) {
        if (searchMatchedIds.has(e.src)) set.add(e.dst);
        if (searchMatchedIds.has(e.dst)) set.add(e.src);
      }
      return { highlightedIds: set, activeEdgeIds: new Set<string>() };
    }
    if (activeSectorId) {
      return {
        highlightedIds: new Set<string>(GALAXY.nodes.filter((n) => n.sectorId === activeSectorId).map((n) => n.id)),
        activeEdgeIds: new Set<string>(),
      };
    }
    return { highlightedIds: null, activeEdgeIds: new Set<string>() };
  }, [activeSectorId, focusNode, searchMatchedIds]);

  // 六大星区统计数字（真实案件数）
  const sectorStats = useMemo(() => {
    return SECTORS.map((s) => {
      const cases = DATA.cases.filter((c) => s.categories.includes(c.category)).length;
      const clusters = DATA.clusters.filter((cl) =>
        s.categories.includes(parseFingerprint(cl.id.replace(/^fp-/, "")).category),
      ).length;
      return { ...s, caseCount: cases, clusterCount: clusters };
    });
  }, []);

  // 底部左侧「高频案件与套路溯源」清单（随星区切换联动）
  const traceItems = useMemo(() => {
    const pool = GALAXY.nodes.filter((n) => {
      if (n.kind !== "cluster") return false;
      if (activeSectorId && n.sectorId !== activeSectorId) return false;
      if (searchMatchedIds && !searchMatchedIds.has(n.id)) return false;
      return true;
    });
    return pool.sort((a, b) => b.caseIds.length - a.caseIds.length).slice(0, 6);
  }, [activeSectorId, searchMatchedIds]);

  // 选中节点关联的真实案件详情
  const activeCases = useMemo(() => {
    if (!activeNode) return [];
    return activeNode.caseIds
      .map((id) => CASE_BY_ID.get(id))
      .filter((c): c is GraphCase => Boolean(c))
      .sort((a, b) => (b.publishedAt ?? "").localeCompare(a.publishedAt ?? ""));
  }, [activeNode]);

  // 选中大球关联的其他主键大球（含话术簇与媒体报道源/热线/收款码，点击可继续切换放大）
  const activeNeighbors = useMemo(() => {
    if (!activeNode) return [];
    const list: GalaxyNode[] = [];
    for (const e of GALAXY.edges) {
      const otherId = e.src === activeNode.id ? e.dst : e.dst === activeNode.id ? e.src : null;
      if (!otherId) continue;
      const other = GALAXY.nodeMap.get(otherId);
      if (other && other.kind !== "case") list.push(other);
    }
    return list.slice(0, 8);
  }, [activeNode]);

  // 41 案件簇全景（第二视图）
  const groupedClusters = useMemo(() => {
    const q = search.trim().toLowerCase();
    const byCat = new Map<
      string,
      { category: string; sector: SectorDef; totalCases: number; items: Array<{ cluster: RawGraphCluster; fp: ParsedFingerprint }> }
    >();
    for (const cluster of DATA.clusters) {
      const fp = parseFingerprint(cluster.id.replace(/^fp-/, ""));
      const sector = sectorForCategory(fp.category);
      if (activeSectorId && sector.id !== activeSectorId) continue;
      if (q && !`${fp.category} ${fp.tags.map((t) => t.label).join(" ")}`.toLowerCase().includes(q)) continue;
      const entry = byCat.get(fp.category) ?? { category: fp.category, sector, totalCases: 0, items: [] };
      entry.totalCases += cluster.caseIds.length;
      entry.items.push({ cluster, fp });
      byCat.set(fp.category, entry);
    }
    const list = [...byCat.values()];
    for (const g of list) g.items.sort((a, b) => b.cluster.caseIds.length - a.cluster.caseIds.length);
    return list.sort((a, b) => b.totalCases - a.totalCases);
  }, [activeSectorId, search]);

  const maxClusterSize = useMemo(() => Math.max(1, ...DATA.clusters.map((c) => c.caseIds.length)), []);

  // 画布鼠标交互
  const handleMouseDown = (e: React.MouseEvent<SVGSVGElement>) => {
    if (e.button !== 0) return;
    dragRef.current = {
      sx: e.clientX,
      sy: e.clientY,
      vx: viewRef.current.x,
      vy: viewRef.current.y,
      moved: false,
    };
    setIsDragging(true);
  };

  const handleMouseMove = (e: React.MouseEvent<SVGSVGElement>) => {
    const d = dragRef.current;
    if (!d || !svgRef.current) return;
    if (Math.hypot(e.clientX - d.sx, e.clientY - d.sy) > 4) d.moved = true;
    const rect = svgRef.current.getBoundingClientRect();
    const dx = ((e.clientX - d.sx) / rect.width) * viewRef.current.w;
    const dy = ((e.clientY - d.sy) / rect.height) * viewRef.current.h;
    setView({ ...viewRef.current, x: d.vx - dx, y: d.vy - dy });
  };

  const handleMouseUp = () => {
    dragRef.current = null;
    setIsDragging(false);
  };

  // 计算字号反向微调因子：确保缩放后浮标文字始终清晰锐利，不会糊成一团也不会过大挡住节点
  const invScale = clamp(1 / Math.pow(zoomRatio, 0.55), 0.38, 1.05);

  // 2D 碰撞避让引擎：自动错开或隐藏重叠浮标，保证任何放大倍数下标签零重叠、清晰锐利
  const placedLabels = useMemo(() => {
    interface Candidate {
      node: GalaxyNode;
      text: string;
      isPrimary: boolean;
      priority: number;
    }
    const candidates: Candidate[] = [];
    for (const node of GALAXY.nodes) {
      const isActive = activeNode?.id === node.id;
      const isHit = !highlightedIds || highlightedIds.has(node.id);
      if (!isHit && !isActive) continue;

      const inView =
        node.x >= view.x - 45 &&
        node.x <= view.x + view.w + 45 &&
        node.y >= view.y - 45 &&
        node.y <= view.y + view.h + 45;

      if (isActive) {
        candidates.push({
          node,
          text: `${node.title} (${node.caseIds.length}起)`,
          isPrimary: true,
          priority: 1000,
        });
      } else if (activeNode && highlightedIds?.has(node.id) && inView) {
        // 点击大球放大后，将其关联的案件和关联节点标题清晰展开在周边
        candidates.push({
          node,
          text:
            node.kind === "case"
              ? node.title.length > 14
                ? `${node.title.slice(0, 13)}…`
                : node.title
              : node.title,
          isPrimary: node.kind !== "case",
          priority: node.kind === "cluster" ? 420 : node.kind === "case" ? 260 : 320,
        });
      } else if (node.isLandmark) {
        candidates.push({
          node,
          text: node.landmarkLabel ?? node.title,
          isPrimary: true,
          priority: 500 + node.caseIds.length * 5 + (node.kind === "cluster" ? 30 : 0),
        });
      } else if (showClusterLabels && node.kind !== "case" && inView) {
        candidates.push({
          node,
          text: `${node.title} (${node.caseIds.length})`,
          isPrimary: false,
          priority: 200 + node.caseIds.length * 4,
        });
      } else if (showCaseLabels && node.kind === "case" && inView) {
        candidates.push({
          node,
          text: node.title.length > 13 ? `${node.title.slice(0, 12)}…` : node.title,
          isPrimary: false,
          priority: 50,
        });
      }
    }

    candidates.sort((a, b) => b.priority - a.priority);

    const occupied: Array<{ x1: number; y1: number; x2: number; y2: number }> = [];
    // 为当前选中的主键大球预留保护区，避免周边案件浮标遮挡大球本体
    if (activeNode) {
      const ar = activeNode.r * Math.max(0.7, invScale) + 6 * invScale;
      occupied.push({
        x1: activeNode.x - ar,
        y1: activeNode.y - ar,
        x2: activeNode.x + ar,
        y2: activeNode.y + ar,
      });
    }
    const results: Array<{
      node: GalaxyNode;
      text: string;
      isPrimary: boolean;
      px: number;
      py: number;
      pillW: number;
      pillH: number;
      fontSize: number;
      padX: number;
      dotR: number;
    }> = [];

    const overlaps = (x1: number, y1: number, x2: number, y2: number) => {
      const m = 4 * invScale;
      for (const box of occupied) {
        if (!(x2 + m < box.x1 || x1 - m > box.x2 || y2 + m < box.y1 || y1 - m > box.y2)) {
          return true;
        }
      }
      return false;
    };

    for (const c of candidates) {
      const { node, text, isPrimary } = c;
      const fontSize = (isPrimary ? 11.4 : node.kind === "case" ? 9.4 : 10.2) * invScale;
      const padX = (isPrimary ? 9.5 : 7) * invScale;
      const dotR = (isPrimary ? 3.4 : 2.5) * invScale;
      let charUnits = 0;
      for (const ch of text) charUnits += ch.charCodeAt(0) > 255 ? 1.02 : 0.56;
      const pillW = charUnits * fontSize + padX * 2 + dotR * 2 + 6 * invScale;
      const pillH = (isPrimary ? 23 : 18.5) * invScale;
      const nr = node.r * Math.max(0.7, invScale);
      const gap = 6 * invScale;

      const slots = [
        { px: node.x - pillW / 2, py: node.y - nr - gap - pillH },
        { px: node.x - pillW / 2, py: node.y + nr + gap },
        { px: node.x + nr + gap, py: node.y - pillH / 2 },
        { px: node.x - nr - gap - pillW, py: node.y - pillH / 2 },
      ];

      let chosen: { px: number; py: number } | null = null;
      for (const s of slots) {
        if (!overlaps(s.px, s.py, s.px + pillW, s.py + pillH)) {
          chosen = s;
          break;
        }
      }
      if (!chosen && c.priority >= 950) chosen = slots[0];
      if (!chosen) continue;

      occupied.push({
        x1: chosen.px,
        y1: chosen.py,
        x2: chosen.px + pillW,
        y2: chosen.py + pillH,
      });
      results.push({ node, text, isPrimary, px: chosen.px, py: chosen.py, pillW, pillH, fontSize, padX, dotR });
    }

    return results;
  }, [activeNode, highlightedIds, invScale, showCaseLabels, showClusterLabels, view.h, view.w, view.x, view.y]);

  return (
    <>
      {isFullscreen && (
        <div className={styles.fullscreenBackdrop} onClick={() => setIsFullscreen(false)} aria-hidden="true" />
      )}
      <section
        className={`${styles.panel} ${isFullscreen ? styles.panelFullscreen : styles.sectionGap}`}
        aria-label="团伙与话术关联图谱"
      >
        {/* ── 顶栏：标题 + 双视图 + 全屏大图 ── */}
        <header className={styles.header}>
          <div className={styles.titleGroup}>
            <span className={styles.iconBadge} aria-hidden="true">
              <Graph size={22} weight="duotone" />
            </span>
            <div className={styles.titleText}>
              <h2>
                团伙与话术关联图谱
                <span className={styles.titlePill}>六色星图 · 渐进放大</span>
              </h2>
              <p>
                全量呈现 <strong>{DATA.stats.cases}</strong> 起真实案件、<strong>{DATA.stats.clusters}</strong>{" "}
                个复用话术簇与 <strong>12</strong> 个来源/对照锚点；点击任意<strong>双环主键大球</strong>即可展开关联线并放大聚焦该话术簇。
              </p>
            </div>
          </div>

          <div className={styles.headerControls}>
            <div className={styles.modeSwitch} role="tablist" aria-label="视图切换">
              <button
                type="button"
                role="tab"
                aria-selected={viewTab === "galaxy"}
                className={viewTab === "galaxy" ? styles.modeActive : ""}
                onClick={() => setViewTab("galaxy")}
              >
                <Graph size={15} weight={viewTab === "galaxy" ? "fill" : "regular"} />
                知识星图
                <span className={styles.modeCount}>{GALAXY.nodes.length}</span>
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={viewTab === "clusters"}
                className={viewTab === "clusters" ? styles.modeActive : ""}
                onClick={() => {
                  setViewTab("clusters");
                }}
              >
                <Rows size={15} weight={viewTab === "clusters" ? "fill" : "regular"} />
                话术簇清单
                <span className={styles.modeCount}>{DATA.stats.clusters}</span>
              </button>
            </div>

            <button
              type="button"
              className={`${styles.expandBtn} ${isFullscreen ? styles.expandBtnActive : ""}`}
              onClick={() => setIsFullscreen((prev) => !prev)}
            >
              {isFullscreen ? <ArrowsIn size={15} weight="bold" /> : <ArrowsOut size={15} weight="bold" />}
              {isFullscreen ? "退出全屏" : "全屏大图"}
            </button>
          </div>
        </header>

        {/* ── 独立操控栏：缩放滑块 + 2×/3.5×一键放大 + LOD 层级提示 + 搜索 ── */}
        <div className={styles.controlStrip}>
          <div className={styles.zoomBar}>
            {viewTab === "galaxy" && (
              <>
                <div className={styles.zoomGroup} role="group" aria-label="图谱缩放滑块">
                  <button
                    type="button"
                    className={styles.zoomIconBtn}
                    onClick={() => zoomAt(1.26, 0.5, 0.5)}
                    aria-label="缩小"
                    title="缩小"
                  >
                    <Minus size={14} weight="bold" />
                  </button>
                  <input
                    type="range"
                    min={75}
                    max={550}
                    step={5}
                    value={Math.min(550, Math.max(75, zoomPercent))}
                    onChange={(e) => setZoomPercent(Number(e.target.value))}
                    className={styles.zoomSlider}
                    aria-label="调整放大倍数"
                  />
                  <button
                    type="button"
                    className={styles.zoomIconBtn}
                    onClick={() => zoomAt(0.76, 0.5, 0.5)}
                    aria-label="放大"
                    title="放大"
                  >
                    <Plus size={14} weight="bold" />
                  </button>
                  <span className={styles.zoomPercent}>{zoomPercent}%</span>
                </div>

                <button
                  type="button"
                  className={`${styles.presetBtn} ${zoomPercent >= 180 && zoomPercent < 300 ? styles.presetBtnActive : ""}`}
                  onClick={() => setZoomPercent(220)}
                >
                  <MagnifyingGlassPlus size={13} weight="bold" />
                  2.2× 看话术簇
                </button>
                <button
                  type="button"
                  className={`${styles.presetBtn} ${zoomPercent >= 300 ? styles.presetBtnActive : ""}`}
                  onClick={() => setZoomPercent(350)}
                >
                  <MagnifyingGlassPlus size={13} weight="bold" />
                  3.5× 看单起案件
                </button>
                <button
                  type="button"
                  className={styles.presetBtn}
                  onClick={() => {
                    setActiveSectorId(null);
                    setActiveNode(null);
                    fitAll();
                  }}
                >
                  <Compass size={14} weight="duotone" />
                  还原全景
                </button>

                <span className={styles.lodPill}>
                  {activeNode
                    ? `已聚焦${activeNode.kind === "cluster" ? "话术簇" : activeNode.kind === "source" ? "报道源" : "锚点"}：${activeNode.fp?.category ?? activeNode.title}`
                    : showCaseLabels
                      ? "精细层级：点击双环大球可查看关联线"
                      : showClusterLabels
                        ? "中景层级：点击任意双环大球展开关联线"
                        : "点击双环主键大球 · 展开关联线并放大"}
                </span>
              </>
            )}
          </div>

          <label className={styles.searchWrap}>
            <MagnifyingGlass size={14} />
            <input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="搜诈骗类型、案件关键词或报道源..."
              aria-label="搜索星图节点"
            />
            {search && (
              <button type="button" className={styles.clearBtn} onClick={() => setSearch("")} aria-label="清空">
                <X size={11} />
              </button>
            )}
          </label>
        </div>

        {/* ── 主画布区：纯白六色星图 OR 41 簇卡片矩阵 ── */}
        {viewTab === "galaxy" ? (
          <div className={styles.stageShell}>
            {activeSectorId && (
              <button
                type="button"
                className={styles.sectorReturnBtn}
                onClick={() => {
                  setActiveSectorId(null);
                  setActiveNode(null);
                  fitAll();
                }}
              >
                <ArrowLeft size={14} weight="bold" />
                返回六大星区全景（当前：{SECTOR_BY_ID.get(activeSectorId)?.name}）
              </button>
            )}

            <svg
              ref={svgRef}
              viewBox={`${view.x} ${view.y} ${view.w} ${view.h}`}
              className={`${styles.svg} ${isDragging ? styles.svgDragging : ""}`}
              role="img"
              aria-label="六色反诈知识星图"
              onMouseDown={handleMouseDown}
              onMouseMove={handleMouseMove}
              onMouseUp={handleMouseUp}
              onMouseLeave={handleMouseUp}
              onDoubleClick={(e) => {
                const svg = svgRef.current;
                if (!svg) return;
                const rect = svg.getBoundingClientRect();
                const cx = (e.clientX - rect.left) / rect.width;
                const cy = (e.clientY - rect.top) / rect.height;
                zoomAt(0.54, cx, cy);
              }}
              onClick={() => {
                if (dragRef.current?.moved) return;
                if (activeNode) {
                  setActiveNode(null);
                  if (activeSectorId) focusOnSector(activeSectorId);
                  else fitAll();
                }
              }}
            >
              <defs>
                {/* 六大星区柔和的水彩放射光晕 */}
                {SECTORS.map((s) => (
                  <radialGradient key={`grad-${s.id}`} id={`nebula-${s.id}`} cx="50%" cy="50%" r="50%">
                    <stop offset="0%" stopColor={s.lightColor} stopOpacity="0.22" />
                    <stop offset="52%" stopColor={s.lightColor} stopOpacity="0.08" />
                    <stop offset="100%" stopColor={s.lightColor} stopOpacity="0" />
                  </radialGradient>
                ))}
                <filter id="pill-shadow" x="-30%" y="-40%" width="160%" height="180%">
                  <feDropShadow dx="0" dy="2.5" stdDeviation="3.5" floodColor="#0f172a" floodOpacity="0.12" />
                </filter>
              </defs>

              {/* 第一层：柔和六色星云水彩底晕 + 外圈轨道细丝（还原参考图清透画廊感） */}
              <g pointerEvents="none">
                {SECTORS.map((s) => {
                  const sc = GALAXY.sectorCenters.get(s.id);
                  if (!sc) return null;
                  const dimmed = Boolean(activeSectorId && activeSectorId !== s.id);
                  return (
                    <circle
                      key={`nebula-circle-${s.id}`}
                      cx={sc.x}
                      cy={sc.y}
                      r={sc.r}
                      fill={`url(#nebula-${s.id})`}
                      opacity={dimmed ? 0.2 : 1}
                    />
                  );
                })}
                {/* 极细轨道装饰弧，增强天体星图精致度 */}
                <path
                  d="M 218 250 A 356 356 0 0 1 285 148"
                  fill="none"
                  stroke="#cbd5e1"
                  strokeWidth="1"
                  strokeDasharray="3 5"
                  opacity="0.7"
                />
                <path
                  d="M 248 632 A 356 356 0 0 1 205 520"
                  fill="none"
                  stroke="#cbd5e1"
                  strokeWidth="1"
                  strokeDasharray="3 5"
                  opacity="0.7"
                />
                <path
                  d="M 885 520 A 356 356 0 0 1 820 626"
                  fill="none"
                  stroke="#cbd5e1"
                  strokeWidth="1"
                  strokeDasharray="3 5"
                  opacity="0.65"
                />
              </g>

              {/* 第二层：常态保留清透的有机星图细丝网（悬停零闪烁）；点击主键大球后，高亮呈现该话术簇的强关联线 */}
              <g pointerEvents="none">
                {GALAXY.edges.map((e) => {
                  const a = GALAXY.nodeMap.get(e.src);
                  const b = GALAXY.nodeMap.get(e.dst);
                  if (!a || !b) return null;

                  const isActiveEdge = Boolean(activeNode && activeEdgeIds.has(e.id));
                  const isBothInFilter =
                    highlightedIds ? highlightedIds.has(e.src) && highlightedIds.has(e.dst) : true;

                  if (activeNode) {
                    if (isActiveEdge) {
                      const isCross = e.kind === "cross-bridge" || e.kind === "source-link";
                      return (
                        <line
                          key={e.id}
                          x1={a.x}
                          y1={a.y}
                          x2={b.x}
                          y2={b.y}
                          stroke={isCross ? "#475569" : activeNode.color}
                          strokeWidth={(isCross ? 1.55 : 2.15) * invScale}
                          strokeDasharray={isCross ? "4 3" : undefined}
                          strokeLinecap="round"
                          opacity={isCross ? 0.72 : 0.94}
                        />
                      );
                    }
                    return (
                      <line
                        key={e.id}
                        x1={a.x}
                        y1={a.y}
                        x2={b.x}
                        y2={b.y}
                        stroke={e.color}
                        strokeWidth={0.6 * invScale}
                        opacity={0.07}
                      />
                    );
                  }

                  const dimmed = Boolean(highlightedIds && !isBothInFilter);
                  return (
                    <line
                      key={e.id}
                      x1={a.x}
                      y1={a.y}
                      x2={b.x}
                      y2={b.y}
                      stroke={e.color}
                      strokeWidth={
                        e.kind === "cluster-case"
                          ? (e.weight > 1 ? 1.15 : 0.72) * invScale
                          : 0.65 * invScale
                      }
                      strokeDasharray={e.kind === "cross-bridge" ? "3 3" : undefined}
                      opacity={
                        dimmed
                          ? 0.07
                          : e.kind === "cross-bridge"
                            ? 0.22
                            : e.kind === "source-link"
                              ? 0.28
                              : 0.48
                      }
                    />
                  );
                })}
              </g>

              {/* 第三层：232 个真实节点（41 个话术簇 + 12 个报道源/热线/收款码均为双环主键大球可点击，179 个案件小点不可点击且绝不闪烁） */}
              <g>
                {GALAXY.nodes.map((node) => {
                  const isPrimaryBall = node.kind !== "case";
                  const isActive = activeNode?.id === node.id;
                  const isHit = !highlightedIds || highlightedIds.has(node.id);
                  const opacity = isHit ? 1 : 0.14;
                  const r = node.r * (node.kind === "case" ? Math.max(0.72, invScale) : Math.max(0.68, invScale));

                  if (isPrimaryBall) {
                    const fillColor = node.kind === "source" ? "#1e293b" : node.color;
                    const ringColor = node.kind === "source" ? "#334155" : node.color;
                    return (
                      <g
                        key={node.id}
                        opacity={opacity}
                        className={styles.primaryBall}
                        onClick={(e) => {
                          e.stopPropagation();
                          if (dragRef.current?.moved) return;
                          selectPrimaryCluster(node);
                        }}
                      >
                        <circle
                          cx={node.x}
                          cy={node.y}
                          r={r + (isActive ? 6.2 : 3.4) * invScale}
                          fill={ringColor}
                          fillOpacity={isActive ? 0.24 : 0.12}
                          stroke={ringColor}
                          strokeWidth={(isActive ? 1.8 : 1.1) * invScale}
                          strokeOpacity={isActive ? 0.95 : 0.52}
                          className={styles.primaryBallRing}
                        />
                        <circle
                          cx={node.x}
                          cy={node.y}
                          r={r}
                          fill={fillColor}
                          stroke={isActive ? "#2563eb" : "#ffffff"}
                          strokeWidth={(isActive ? 2.4 : 1.75) * invScale}
                        />
                        <text
                          x={node.x}
                          y={node.y + 3.4 * Math.max(0.72, invScale)}
                          textAnchor="middle"
                          fontSize={9.5 * Math.max(0.72, invScale)}
                          fontWeight={800}
                          fill="#ffffff"
                          pointerEvents="none"
                        >
                          {node.caseIds.length}
                        </text>
                      </g>
                    );
                  }

                  return (
                    <g key={node.id} opacity={opacity} pointerEvents="none">
                      <circle
                        cx={node.x}
                        cy={node.y}
                        r={r}
                        fill={node.color}
                        stroke="#ffffff"
                        strokeWidth={0.85 * invScale}
                      />
                    </g>
                  );
                })}
              </g>

              {/* 第四层：2D 碰撞避让后的磨砂白浮标标签（所有主键大球的标签同样支持点击放大聚焦） */}
              <g>
                {placedLabels.map(({ node, text, isPrimary, px, py, pillW, pillH, fontSize, padX, dotR }) => {
                  const isActive = activeNode?.id === node.id;
                  const canClick = node.kind !== "case";
                  return (
                    <g
                      key={`lbl-${node.id}`}
                      filter={isPrimary ? "url(#pill-shadow)" : undefined}
                      style={{ cursor: canClick ? "pointer" : "default", pointerEvents: canClick ? "auto" : "none" }}
                      onClick={
                        canClick
                          ? (e) => {
                              e.stopPropagation();
                              if (dragRef.current?.moved) return;
                              selectPrimaryCluster(node);
                            }
                          : undefined
                      }
                    >
                      <rect
                        x={px}
                        y={py}
                        width={pillW}
                        height={pillH}
                        rx={6 * invScale}
                        fill={isActive ? "#eff6ff" : "rgba(255, 255, 255, 0.96)"}
                        stroke={isActive ? "#2563eb" : isPrimary ? "#cbd5e1" : "rgba(203,213,225,0.8)"}
                        strokeWidth={(isActive ? 1.45 : 0.9) * invScale}
                      />
                      <circle cx={px + padX + dotR} cy={py + pillH / 2} r={dotR} fill={node.color} />
                      <text
                        x={px + padX + dotR * 2 + 5 * invScale}
                        y={py + pillH / 2 + fontSize * 0.35}
                        fontSize={fontSize}
                        fontWeight={isPrimary ? 760 : 630}
                        fill="#0f172a"
                      >
                        {text}
                      </text>
                    </g>
                  );
                })}
              </g>
            </svg>

            {/* 右侧滑入式情报详情抽屉（仅在点击主键大球后滑出） */}
            {activeNode && (
              <aside className={styles.drawer} aria-label="节点溯源详情">
                <div className={styles.drawerHead}>
                  <div className={styles.drawerHeadMain}>
                    <span
                      className={styles.hoverChip}
                      style={{
                        color: activeNode.color,
                        background: SECTOR_BY_ID.get(activeNode.sectorId)?.tintBg ?? "#f1f5f9",
                        border: `1px solid ${activeNode.color}38`,
                      }}
                    >
                      {SECTOR_BY_ID.get(activeNode.sectorId)?.name} ·{" "}
                      {activeNode.kind === "cluster"
                        ? "复用话术簇"
                        : activeNode.kind === "case"
                          ? "单起真实案件"
                          : activeNode.kind === "source"
                            ? "权威报道来源"
                            : activeNode.kind === "phone"
                              ? "官方对照热线"
                              : "涉案收款码"}
                    </span>
                    <h3>{activeNode.title}</h3>
                    <code className={styles.drawerCode}>{activeNode.rawCode}</code>
                  </div>
                  <button
                    type="button"
                    className={styles.closeBtn}
                    onClick={() => {
                      setActiveNode(null);
                      if (activeSectorId) focusOnSector(activeSectorId);
                      else fitAll();
                    }}
                    aria-label="关闭详情并返回"
                  >
                    <X size={14} weight="bold" />
                  </button>
                </div>

                <div className={styles.drawerBody}>
                  <div className={styles.kpiRow}>
                    <div className={styles.kpiBox}>
                      <small>关联案件</small>
                      <strong>{activeCases.length} 起</strong>
                    </div>
                    <div className={styles.kpiBox}>
                      <small>所属星区</small>
                      <strong>{SECTOR_BY_ID.get(activeNode.sectorId)?.shortName}</strong>
                    </div>
                    <div className={styles.kpiBox}>
                      <small>模型先验</small>
                      <strong>
                        {activeNode.kind === "source"
                          ? "仅报道源"
                          : activeNode.sectorId === "sources"
                            ? "对照基线"
                            : "参与计算"}
                      </strong>
                    </div>
                  </div>

                  {activeNode.fp && (
                    <div>
                      <h4 className={styles.sectionLabel}>
                        话术四维意图拆解 <span>指纹 {activeNode.fp.code}</span>
                      </h4>
                      <div className={styles.intentGrid}>
                        {[
                          { k: "C", on: activeNode.fp.credential, t: "索要凭证", d: "卡号 / 验证码 / 人脸" },
                          { k: "T", on: activeNode.fp.transfer, t: "诱导转账", d: "汇款 / 验资 / 保证金" },
                          { k: "U", on: activeNode.fp.urgency, t: "制造紧迫", d: "冻结 / 逾期 / 倒计时" },
                          { k: "A", on: activeNode.fp.action, t: "引导跳转", d: "点链接 / 扫码 / 下App" },
                        ].map((dim) => (
                          <div key={dim.k} className={`${styles.intentCell} ${dim.on ? styles.intentCellActive : ""}`}>
                            <div className={styles.intentCellTop}>
                              <span>{dim.t}</span>
                              <span>{dim.on ? "命中" : "未触发"}</span>
                            </div>
                            <small>{dim.d}</small>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}

                  {activeNeighbors.length > 0 && (
                    <div>
                      <h4 className={styles.sectionLabel}>
                        直接关联枢纽 <span>点击定位</span>
                      </h4>
                      <div style={{ display: "flex", flexWrap: "wrap", gap: 6 }}>
                        {activeNeighbors.map((nb) => (
                          <button
                            key={nb.id}
                            type="button"
                            className={styles.presetBtn}
                            style={{ height: 28, fontSize: 11 }}
                            onClick={() => {
                              setActiveNode(nb);
                              focusOnCluster(nb);
                            }}
                          >
                            <span className={styles.traceDot} style={{ background: nb.color }} />
                            {nb.title}
                          </button>
                        ))}
                      </div>
                    </div>
                  )}

                  <div>
                    <h4 className={styles.sectionLabel}>
                      真实案件溯源 <span>共 {activeCases.length} 起</span>
                    </h4>
                    <div className={styles.caseList}>
                      {activeCases.map((c) => (
                        <article
                          key={c.id}
                          className={styles.caseCard}
                          style={{ ["--accent-color" as string]: activeNode.color }}
                        >
                          <div className={styles.caseMeta}>
                            <span className={styles.caseCat}>{c.category}</span>
                            <span className={styles.caseDate}>{c.publishedAt ?? "内部留存样本"}</span>
                          </div>
                          <p className={styles.caseTitle}>{c.title}</p>
                          {c.sourceUrl && (
                            <a
                              className={styles.caseLink}
                              href={c.sourceUrl}
                              target="_blank"
                              rel="noopener noreferrer"
                            >
                              查看报道原文
                              <ArrowSquareOut size={12} weight="bold" />
                            </a>
                          )}
                        </article>
                      ))}
                    </div>
                  </div>
                </div>
              </aside>
            )}
          </div>
        ) : (
          /* ── 第二视图：41 个话术簇全景卡片矩阵 ── */
          <div className={styles.clusterStage}>
            <div className={styles.clusterGrid}>
              {groupedClusters.map((group) => (
                <article
                  key={group.category}
                  className={styles.categoryCard}
                  style={{ ["--sector-color" as string]: group.sector.color }}
                >
                  <div className={styles.categoryHead}>
                    <strong>{group.category}</strong>
                    <span className={styles.categoryTotal}>
                      {group.items.length} 簇 · {group.totalCases} 起
                    </span>
                  </div>
                  <div className={styles.clusterRows}>
                    {group.items.map(({ cluster, fp }) => {
                      const targetNode = GALAXY.nodeMap.get(`cluster:${cluster.id}`);
                      const isSel = activeNode?.id === `cluster:${cluster.id}`;
                      const pct = Math.max(18, Math.round((cluster.caseIds.length / maxClusterSize) * 100));
                      return (
                        <button
                          key={cluster.id}
                          type="button"
                          className={`${styles.clusterRowBtn} ${isSel ? styles.clusterRowActive : ""}`}
                          onClick={() => {
                            if (targetNode) {
                              setViewTab("galaxy");
                              setActiveSectorId(group.sector.id);
                              setActiveNode(targetNode);
                              focusOnCluster(targetNode);
                            }
                          }}
                        >
                          <div className={styles.clusterRowTop}>
                            <div className={styles.clusterTagRow}>
                              {fp.tags.map((t) => (
                                <span key={t.key} className={`${styles.tacticPill} ${tacticPillClass(t.key)}`}>
                                  {t.label}
                                </span>
                              ))}
                            </div>
                            <span className={styles.clusterCaseNum}>{cluster.caseIds.length} 起</span>
                          </div>
                          <div className={styles.clusterBarTrack}>
                            <div
                              className={styles.clusterBarFill}
                              style={{ width: `${pct}%`, background: group.sector.color }}
                            />
                          </div>
                        </button>
                      );
                    })}
                  </div>
                </article>
              ))}
            </div>
          </div>
        )}

        {/* ── 底部建筑级双栏索引台：左「高频复用溯源」+ 右「六大彩色反诈星区」 ── */}
        <footer className={styles.bottomDeck}>
          <div className={styles.deckLeft}>
            <div className={styles.deckHead}>
              <span className={styles.deckKicker}>HIGH-FREQUENCY CLUSTERS / 高频套路溯源</span>
              <span className={styles.deckSub}>点击直接放大定位</span>
            </div>
            <div className={styles.traceList}>
              {traceItems.map((item) => {
                const isSel = activeNode?.id === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    className={`${styles.traceRow} ${isSel ? styles.traceRowActive : ""}`}
                    onClick={() => {
                      setViewTab("galaxy");
                      setActiveNode(item);
                      focusOnCluster(item);
                    }}
                  >
                    <span className={styles.traceDot} style={{ background: item.color }} />
                    <span className={styles.traceTitle}>{item.fp?.category ?? item.title}</span>
                    <span className={styles.traceTactic}>{item.fp?.compactLabel ?? ""}</span>
                    <span className={styles.traceCount}>{item.caseIds.length} 起</span>
                  </button>
                );
              })}
            </div>
          </div>

          <div className={styles.deckRight}>
            <div className={styles.deckHead}>
              <span className={styles.deckKicker}>FRAUD SECTORS / 六大反诈星区</span>
              <span className={styles.deckSub}>点击任意彩色分区聚焦放大</span>
            </div>
            <div className={styles.sectorGrid}>
              {sectorStats.map((sec) => {
                const selected = activeSectorId === sec.id;
                return (
                  <button
                    key={sec.id}
                    type="button"
                    className={`${styles.sectorCard} ${selected ? styles.sectorCardActive : ""}`}
                    style={{
                      ["--sector-color" as string]: sec.color,
                      ["--sector-tint" as string]: sec.tintBg,
                    }}
                    onClick={() => {
                      setViewTab("galaxy");
                      if (selected) {
                        setActiveSectorId(null);
                        setActiveNode(null);
                        fitAll();
                      } else {
                        setActiveSectorId(sec.id);
                        setActiveNode(null);
                        focusOnSector(sec.id);
                      }
                    }}
                  >
                    <div className={styles.sectorCardText}>
                      <div className={styles.sectorCardName}>
                        <strong>{sec.name}</strong>
                        <span>/ {sec.en}</span>
                      </div>
                      <div className={styles.sectorCardSub}>{sec.desc}</div>
                    </div>
                    <span className={styles.sectorCardCount}>{sec.caseCount}</span>
                  </button>
                );
              })}
            </div>
          </div>
        </footer>
      </section>
    </>
  );
}
