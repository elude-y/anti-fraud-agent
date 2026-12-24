"use client";

// 团伙关系图（工作包二 · 方向 B 展示层）
// 节点 = 实体（域名/电话/卡号/收款码/话术指纹），边 = 共现/复用/同主
// 布局：力导向（相连节点聚簇、全局排斥拉开），避免环状布局的边线交叉
// 点击节点高亮其邻居与关联边，右侧展示案件时间线

import { useMemo, useState } from "react";
import styles from "@/app/workspace.module.css";
import graphData from "@/lib/graph/graph-data.json";

interface Node {
  key: string;
  type: string;
  value: string;
  degree: number;
  caseIds: string[];
}

interface Edge {
  src: string;
  dst: string;
  kind: string;
  weight: number;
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
  nodes: Node[];
  edges: Edge[];
  cases: GraphCase[];
};

const TYPE_LABEL: Record<string, string> = {
  domain: "域名",
  phone: "电话",
  bankcard: "银行卡",
  qrcode: "收款码",
  fingerprint: "话术指纹",
};

const TYPE_COLOR: Record<string, string> = {
  domain: "#4a80bd",
  phone: "#c08a3e",
  bankcard: "#b5555f",
  qrcode: "#7a5fb0",
  fingerprint: "#2f9e6e",
};

const KIND_LABEL: Record<string, string> = {
  CO_OCCURS: "共现",
  REUSES: "复用话术",
  SAME_OWNER: "同一收款方",
};

const TYPE_ORDER = ["fingerprint", "domain", "phone", "bankcard", "qrcode"];

/** 节点短标签（图谱里显示，避免长域名/长指纹撑破画布） */
function shortLabel(n: Node): string {
  if (n.type === "fingerprint") return n.value.split("-")[0];
  const v = n.value;
  return v.length > 11 ? `${v.slice(0, 10)}…` : v;
}

/**
 * 力导向布局：确定性（固定随机种子），多次迭代后相连节点聚簇、全局铺开。
 * 相比环形布局，能明显减少边线交叉与节点重叠。
 */
function forceLayout(nodes: Node[], edges: Edge[]) {
  const W = 800;
  const H = 520;
  const pos = new Map<string, { x: number; y: number; vx: number; vy: number }>();

  // 确定性随机（避免每次渲染抖动）
  let seed = 987654321;
  const rnd = () => {
    seed = (seed * 1103515245 + 12345) & 0x7fffffff;
    return seed / 0x7fffffff;
  };

  for (const n of nodes) {
    pos.set(n.key, {
      x: W / 2 + (rnd() - 0.5) * W * 0.55,
      y: H / 2 + (rnd() - 0.5) * H * 0.55,
      vx: 0,
      vy: 0,
    });
  }

  const REPULSION = 2800;
  const SPRING = 0.055;
  const REST_LEN = 74;
  const CENTER = 0.012;
  const DAMP = 0.84;
  const ITERS = 220;

  const keys = [...pos.keys()];
  for (let iter = 0; iter < ITERS; iter++) {
    // 1) 全局排斥：拉开距离，避免重叠
    for (let i = 0; i < keys.length; i++) {
      for (let j = i + 1; j < keys.length; j++) {
        const a = pos.get(keys[i])!;
        const b = pos.get(keys[j])!;
        let dx = a.x - b.x;
        let dy = a.y - b.y;
        let d2 = dx * dx + dy * dy;
        if (d2 < 0.5) {
          dx = rnd() - 0.5;
          dy = rnd() - 0.5;
          d2 = dx * dx + dy * dy + 0.5;
        }
        const d = Math.sqrt(d2);
        const f = REPULSION / d2;
        const fx = (dx / d) * f;
        const fy = (dy / d) * f;
        a.vx += fx;
        a.vy += fy;
        b.vx -= fx;
        b.vy -= fy;
      }
    }
    // 2) 弹簧引力：相连节点拉近到自然长度
    for (const e of edges) {
      const a = pos.get(e.src);
      const b = pos.get(e.dst);
      if (!a || !b) continue;
      const dx = b.x - a.x;
      const dy = b.y - a.y;
      const d = Math.max(1, Math.sqrt(dx * dx + dy * dy));
      const f = SPRING * (d - REST_LEN);
      const fx = (dx / d) * f;
      const fy = (dy / d) * f;
      a.vx += fx;
      a.vy += fy;
      b.vx -= fx;
      b.vy -= fy;
    }
    // 3) 积分 + 向心 + 阻尼 + 边界钳制
    for (const k of keys) {
      const p = pos.get(k)!;
      p.vx = (p.vx + (W / 2 - p.x) * CENTER) * DAMP;
      p.vy = (p.vy + (H / 2 - p.y) * CENTER) * DAMP;
      p.x += p.vx;
      p.y += p.vy;
      p.x = Math.max(26, Math.min(W - 26, p.x));
      p.y = Math.max(20, Math.min(H - 26, p.y));
    }
  }

  const out = new Map<string, { x: number; y: number }>();
  for (const [k, p] of pos) out.set(k, { x: Math.round(p.x), y: Math.round(p.y) });
  return { pos: out, W, H };
}

export default function GraphView() {
  // 只保留度最高的 30 个节点（力导向布局下足够清晰），边也相应裁剪
  const { nodes, edges } = useMemo(() => {
    const top = [...DATA.nodes].sort((a, b) => b.degree - a.degree).slice(0, 30);
    const keep = new Set(top.map((n) => n.key));
    return {
      nodes: top,
      edges: DATA.edges.filter((e) => keep.has(e.src) && keep.has(e.dst)),
    };
  }, []);

  const { pos, W, H } = useMemo(() => forceLayout(nodes, edges), [nodes, edges]);
  const [active, setActive] = useState<Node | null>(null);

  const neighborSet = useMemo(() => {
    if (!active) return new Set<string>();
    const s = new Set<string>([active.key]);
    for (const e of edges) {
      if (e.src === active.key) s.add(e.dst);
      else if (e.dst === active.key) s.add(e.src);
    }
    return s;
  }, [active, edges]);

  const relatedCases = useMemo(() => {
    if (!active) return [];
    const ids = new Set(active.caseIds);
    return DATA.cases
      .filter((c) => ids.has(c.id))
      .sort((a, b) => (b.publishedAt ?? "").localeCompare(a.publishedAt ?? ""));
  }, [active]);

  return (
    <section className={styles.panel} aria-label="团伙关系图">
      <div className={styles.panelHeader}>
        <div className={styles.panelIconTitle}>
          <span>
            <GraphIcon />
          </span>
          <div>
            <h2>团伙关系图</h2>
            <p>
              {DATA.stats.cases} 起案件抽出 {DATA.stats.nodes} 个实体、{DATA.stats.edges} 条关系、
              {DATA.stats.clusters} 个案件簇（展示度最高的 30 个实体）
            </p>
          </div>
        </div>
        <span className={styles.softBadge}>点击节点回溯案件</span>
      </div>

      <div className={styles.graphWrap}>
        <svg viewBox={`0 0 ${W} ${H}`} className={styles.graphSvg} role="img" aria-label="诈骗知识图谱">
          {edges.map((e) => {
            const a = pos.get(e.src);
            const b = pos.get(e.dst);
            if (!a || !b) return null;
            const isNeighborEdge = active && (e.src === active.key || e.dst === active.key);
            const dimmed = active && !isNeighborEdge;
            return (
              <line
                key={`${e.kind}-${e.src}-${e.dst}`}
                x1={a.x}
                y1={a.y}
                x2={b.x}
                y2={b.y}
                stroke={isNeighborEdge ? "#2f5c8f" : e.kind === "REUSES" ? "#a8c4dc" : "#ccd9e6"}
                strokeWidth={isNeighborEdge ? 1.8 : e.kind === "REUSES" ? 1.1 : 0.6}
                opacity={dimmed ? 0.14 : isNeighborEdge ? 0.95 : 0.5}
              />
            );
          })}

          {nodes.map((n) => {
            const p = pos.get(n.key);
            if (!p) return null;
            const r = Math.min(15, 5.5 + Math.sqrt(n.degree) * 1.5);
            const isActive = active?.key === n.key;
            const isNeighbor = neighborSet.has(n.key);
            const dimmed = active && !isNeighbor;
            return (
              <g
                key={n.key}
                onClick={() => setActive(isActive ? null : n)}
                style={{ cursor: "pointer" }}
              >
                <circle
                  cx={p.x}
                  cy={p.y}
                  r={r}
                  fill={TYPE_COLOR[n.type] ?? "#8a9bad"}
                  stroke={isActive ? "#16324f" : isNeighbor ? "#2f5c8f" : "rgba(255,255,255,0.95)"}
                  strokeWidth={isActive ? 2.5 : isNeighbor ? 1.6 : 1}
                  opacity={dimmed ? 0.28 : 1}
                />
                <text
                  x={p.x}
                  y={p.y + r + 10}
                  textAnchor="middle"
                  fontSize="8.5"
                  fill={isActive ? "#16324f" : "#5d7188"}
                  fontWeight={isActive ? 700 : 400}
                >
                  {shortLabel(n)}
                </text>
              </g>
            );
          })}
        </svg>

        <aside className={styles.graphSide}>
          {active ? (
            <>
              <div className={styles.graphNodeHead}>
                <span className={styles.graphTypeTag} style={{ background: TYPE_COLOR[active.type] }}>
                  {TYPE_LABEL[active.type] ?? active.type}
                </span>
                <strong>{active.value}</strong>
              </div>
              <p className={styles.evalNote}>
                关联 {active.caseIds.length} 起案件 · 度 {active.degree}
              </p>
              <div className={styles.feedbackList}>
                {relatedCases.map((c) => (
                  <div className={styles.feedbackItem} key={c.id}>
                    <div className={styles.feedbackItemHead}>
                      <span className={styles.feedbackTag}>{c.category}</span>
                      <span>{c.publishedAt ?? "日期未知"}</span>
                    </div>
                    <p className={styles.feedbackInput}>{c.title}</p>
                    {c.sourceUrl && (
                      <a
                        className={styles.feedbackLink}
                        href={c.sourceUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                      >
                        查看原文
                      </a>
                    )}
                  </div>
                ))}
              </div>
            </>
          ) : (
            <>
              <p className={styles.evalNote}>
                点击任意节点，查看它关联的案件时间线；相连节点会一起高亮。
              </p>
              <ul className={styles.graphLegend}>
                {TYPE_ORDER.map((t) => (
                  <li key={t}>
                    <span className={styles.graphDot} style={{ background: TYPE_COLOR[t] }} />
                    {TYPE_LABEL[t]}
                  </li>
                ))}
              </ul>
              <ul className={styles.graphLegend}>
                {Object.entries(KIND_LABEL).map(([k, label]) => (
                  <li key={k}>
                    <span className={styles.graphLine} />
                    {label}
                  </li>
                ))}
              </ul>
              <p className={styles.evalNote}>
                只展示度最高的 30 个节点；完整数据见 src/lib/graph/graph-data.json
              </p>
            </>
          )}
        </aside>
      </div>
    </section>
  );
}

function GraphIcon() {
  return (
    <svg width="21" height="21" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6">
      <circle cx="6" cy="7" r="2.4" />
      <circle cx="17" cy="6" r="2.4" />
      <circle cx="12" cy="17" r="2.4" />
      <path d="M8 8.5l7 6M15.5 8l-2 7M8 8l7.5-1.2" />
    </svg>
  );
}
