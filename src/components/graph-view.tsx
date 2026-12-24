"use client";

// 团伙关系图（工作包二 · 方向 B 展示层）
// 力导向布局 + 缩放/拖拽 + 左上角图例说明 + 节点悬停提示

import { useEffect, useMemo, useRef, useState } from "react";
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

function shortLabel(n: Node): string {
  if (n.type === "fingerprint") return n.value.split("-")[0];
  const v = n.value;
  return v.length > 11 ? `${v.slice(0, 10)}…` : v;
}

function forceLayout(nodes: Node[], edges: Edge[]) {
  const W = 800;
  const H = 520;
  const pos = new Map<string, { x: number; y: number; vx: number; vy: number }>();

  let seed = 987654321;
  const rnd = () => {
    seed = (seed * 1103515245 + 12345) & 0x7fffffff;
    return seed / 0x7fffffff;
  };

  for (const n of nodes) {
    pos.set(n.key, { x: W / 2 + (rnd() - 0.5) * W * 0.55, y: H / 2 + (rnd() - 0.5) * H * 0.55, vx: 0, vy: 0 });
  }

  const REPULSION = 2800;
  const SPRING = 0.055;
  const REST_LEN = 74;
  const CENTER = 0.012;
  const DAMP = 0.84;
  const ITERS = 220;
  const keys = [...pos.keys()];

  for (let iter = 0; iter < ITERS; iter++) {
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
  const { nodes, edges } = useMemo(() => {
    const top = [...DATA.nodes].sort((a, b) => b.degree - a.degree).slice(0, 30);
    const keep = new Set(top.map((n) => n.key));
    return { nodes: top, edges: DATA.edges.filter((e) => keep.has(e.src) && keep.has(e.dst)) };
  }, []);

  const { pos, W, H } = useMemo(() => forceLayout(nodes, edges), [nodes, edges]);
  const [active, setActive] = useState<Node | null>(null);

  // 缩放/拖拽视图：viewBox = { x, y, w, h }
  const [view, setView] = useState({ x: 0, y: 0, w: W, h: H });
  const viewRef = useRef(view);
  viewRef.current = view;
  const svgRef = useRef<SVGSVGElement>(null);
  const [drag, setDrag] = useState<{ sx: number; sy: number; vx: number; vy: number } | null>(null);

  const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

  function zoomAt(factor: number, cx: number, cy: number) {
    const v = viewRef.current;
    const px = v.x + cx * v.w;
    const py = v.y + cy * v.h;
    const nw = clamp(v.w * factor, W * 0.3, W * 4);
    const nh = (nw * H) / W;
    setView({ x: px - cx * nw, y: py - cy * nh, w: nw, h: nh });
  }

  function zoomBy(factor: number) {
    zoomAt(factor, 0.5, 0.5);
  }

  useEffect(() => {
    const svg = svgRef.current;
    if (!svg) return;
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      const rect = svg.getBoundingClientRect();
      const cx = (e.clientX - rect.left) / rect.width;
      const cy = (e.clientY - rect.top) / rect.height;
      zoomAt(e.deltaY < 0 ? 0.85 : 1.18, cx, cy);
    };
    svg.addEventListener("wheel", onWheel, { passive: false });
    return () => svg.removeEventListener("wheel", onWheel);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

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
    return DATA.cases.filter((c) => ids.has(c.id)).sort((a, b) => (b.publishedAt ?? "").localeCompare(a.publishedAt ?? ""));
  }, [active]);

  const onMouseDown = (e: React.MouseEvent) => {
    setDrag({ sx: e.clientX, sy: e.clientY, vx: viewRef.current.x, vy: viewRef.current.y });
  };
  const onMouseMove = (e: React.MouseEvent) => {
    if (!drag || !svgRef.current) return;
    const rect = svgRef.current.getBoundingClientRect();
    const dx = ((e.clientX - drag.sx) / rect.width) * viewRef.current.w;
    const dy = ((e.clientY - drag.sy) / rect.height) * viewRef.current.h;
    setView({ ...viewRef.current, x: drag.vx - dx, y: drag.vy - dy });
  };
  const onMouseUp = () => setDrag(null);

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
        <span className={styles.softBadge}>滚轮缩放 · 拖拽平移 · 点击回溯</span>
      </div>

      <div className={styles.graphWrap}>
        <div className={styles.graphCanvas}>
          <svg
            ref={svgRef}
            viewBox={`${view.x} ${view.y} ${view.w} ${view.h}`}
            className={styles.graphSvg}
            role="img"
            aria-label="诈骗知识图谱"
            onMouseDown={onMouseDown}
            onMouseMove={onMouseMove}
            onMouseUp={onMouseUp}
            onMouseLeave={onMouseUp}
          >
            <defs>
              <pattern id="graph-dots" width="22" height="22" patternUnits="userSpaceOnUse">
                <circle cx="1.2" cy="1.2" r="1.2" fill="#e6edf5" />
              </pattern>
            </defs>
            <rect x={view.x} y={view.y} width={view.w} height={view.h} fill="url(#graph-dots)" />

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
                  <title>{`${TYPE_LABEL[n.type] ?? n.type}：${n.value}\n关联 ${n.caseIds.length} 起案件 · 度 ${n.degree}`}</title>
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

          <div className={styles.graphLegendOverlay}>
            <div className={styles.graphLegendTitle}>图例说明</div>
            <ul className={styles.graphLegend}>
              {TYPE_ORDER.map((t) => (
                <li key={t}>
                  <span className={styles.graphDot} style={{ background: TYPE_COLOR[t] }} />
                  {TYPE_LABEL[t]}
                </li>
              ))}
            </ul>
            <div className={styles.graphLegendNote}>域名节点多为媒体报道来源，非团伙成员</div>
          </div>

          <div className={styles.graphControls}>
            <button type="button" onClick={() => zoomBy(0.8)} aria-label="放大">
              +
            </button>
            <button type="button" onClick={() => zoomBy(1.25)} aria-label="缩小">
              −
            </button>
            <button type="button" onClick={() => setView({ x: 0, y: 0, w: W, h: H })} aria-label="重置">
              ⟳
            </button>
          </div>
        </div>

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
                      <a className={styles.feedbackLink} href={c.sourceUrl} target="_blank" rel="noopener noreferrer">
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
