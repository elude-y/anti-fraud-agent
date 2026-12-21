"use client";

// 团伙关系图（工作包二 · 方向 B 展示层）
// 节点 = 实体（域名/电话/卡号/收款码/话术指纹），边 = 共现/复用/同主
// 点击节点展示该实体关联的案件时间线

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
  fingerprint: "#3f8f74",
};

const KIND_LABEL: Record<string, string> = {
  CO_OCCURS: "共现",
  REUSES: "复用话术",
  SAME_OWNER: "同一收款方",
};

const TYPE_ORDER = ["fingerprint", "domain", "phone", "bankcard", "qrcode"];

/** 确定性环形布局：按类型分区，节点沿圆周排布 */
function layout(nodes: Node[]) {
  const W = 760;
  const H = 460;
  const cx = W / 2;
  const cy = H / 2;
  const pos = new Map<string, { x: number; y: number }>();

  const groups = new Map<string, Node[]>();
  for (const n of nodes) {
    const list = groups.get(n.type) ?? [];
    list.push(n);
    groups.set(n.type, list);
  }

  TYPE_ORDER.forEach((type, gi) => {
    const list = groups.get(type) ?? [];
    const radius = 70 + gi * 42;
    list.forEach((n, i) => {
      const angle = (i / Math.max(1, list.length)) * Math.PI * 2 + gi * 0.6;
      pos.set(n.key, {
        x: cx + Math.cos(angle) * radius,
        y: cy + Math.sin(angle) * radius * 0.72,
      });
    });
  });

  return { pos, W, H };
}

export default function GraphView() {
  // 只画度靠前的节点，避免 127 个节点挤成一团
  const { nodes, edges } = useMemo(() => {
    const top = [...DATA.nodes].sort((a, b) => b.degree - a.degree).slice(0, 48);
    const keep = new Set(top.map((n) => n.key));
    return {
      nodes: top,
      edges: DATA.edges.filter((e) => keep.has(e.src) && keep.has(e.dst)),
    };
  }, []);

  const { pos, W, H } = useMemo(() => layout(nodes), [nodes]);
  const [active, setActive] = useState<Node | null>(null);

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
              {DATA.stats.clusters} 个案件簇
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
            const highlight = active && (e.src === active.key || e.dst === active.key);
            return (
              <line
                key={`${e.kind}-${e.src}-${e.dst}`}
                x1={a.x}
                y1={a.y}
                x2={b.x}
                y2={b.y}
                stroke={highlight ? "#2f5c8f" : e.kind === "REUSES" ? "#9dbdd8" : "#c8d6e5"}
                strokeWidth={highlight ? 1.8 : e.kind === "REUSES" ? 1.1 : 0.7}
                opacity={highlight ? 0.95 : 0.6}
              />
            );
          })}

          {nodes.map((n) => {
            const p = pos.get(n.key);
            if (!p) return null;
            const r = Math.min(14, 5 + Math.sqrt(n.degree) * 1.6);
            const isActive = active?.key === n.key;
            return (
              <g
                key={n.key}
                onClick={() => setActive(active?.key === n.key ? null : n)}
                style={{ cursor: "pointer" }}
              >
                <circle
                  cx={p.x}
                  cy={p.y}
                  r={r}
                  fill={TYPE_COLOR[n.type] ?? "#8a9bad"}
                  stroke={isActive ? "#16324f" : "rgba(255,255,255,0.9)"}
                  strokeWidth={isActive ? 2.5 : 1}
                  opacity={active && !isActive ? 0.55 : 1}
                />
                {n.type === "fingerprint" && (
                  <text x={p.x} y={p.y + r + 9} textAnchor="middle" fontSize="8" fill="#6d8098">
                    {n.value.split("-")[0]}
                  </text>
                )}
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
                点击任意节点，查看它关联的案件时间线。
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
                只展示度最高的 48 个节点；完整数据见 src/lib/graph/graph-data.json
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
