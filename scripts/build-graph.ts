/**
 * 从案例快照构建诈骗知识图谱，产出 src/lib/graph/graph-data.json（洞察页关系图数据源）
 *
 * 运行：npx tsx scripts/build-graph.ts
 */
import fs from "node:fs";
import path from "node:path";
import { buildGraph, type CaseInput } from "../src/lib/graph/build";

interface RawCase {
  id: string;
  title?: string;
  category?: string;
  content?: string;
  scriptText?: string | null;
  publishedAt?: string | null;
  sourceUrl?: string | null;
}

function main() {
  const src = path.join(process.cwd(), "src", "lib", "data", "cases-fallback.json");
  const cases = JSON.parse(fs.readFileSync(src, "utf8")) as RawCase[];
  const inputs: CaseInput[] = cases.map((c) => ({
    id: c.id,
    title: c.title,
    category: c.category,
    content: c.content,
    scriptText: c.scriptText,
    publishedAt: c.publishedAt,
    sourceUrl: c.sourceUrl,
  }));

  const graph = buildGraph(inputs);

  // 只保留有连接价值的节点（degree ≥ 1）与对应边，避免页面被孤立节点淹没
  const connected = new Set<string>();
  for (const e of graph.edges) {
    connected.add(e.src);
    connected.add(e.dst);
  }
  const nodes = graph.nodes.filter((n) => connected.has(n.key));
  const edges = graph.edges;

  const out = {
    generatedAt: new Date().toISOString(),
    stats: {
      cases: graph.cases.length,
      nodes: nodes.length,
      edges: edges.length,
      clusters: graph.clusters.length,
      byType: nodes.reduce<Record<string, number>>((acc, n) => {
        acc[n.type] = (acc[n.type] ?? 0) + 1;
        return acc;
      }, {}),
      byKind: edges.reduce<Record<string, number>>((acc, e) => {
        acc[e.kind] = (acc[e.kind] ?? 0) + 1;
        return acc;
      }, {}),
    },
    nodes,
    edges,
    clusters: graph.clusters,
    cases: graph.cases.map((c) => ({
      id: c.id,
      title: c.title,
      category: c.category,
      publishedAt: c.publishedAt ?? null,
      sourceUrl: c.sourceUrl ?? null,
    })),
  };

  const dest = path.join(process.cwd(), "src", "lib", "graph", "graph-data.json");
  fs.mkdirSync(path.dirname(dest), { recursive: true });
  fs.writeFileSync(dest, JSON.stringify(out, null, 2), "utf8");

  console.log(`案例 ${out.stats.cases} 起`);
  console.log(`节点 ${out.stats.nodes} 个：${JSON.stringify(out.stats.byType)}`);
  console.log(`边   ${out.stats.edges} 条：${JSON.stringify(out.stats.byKind)}`);
  console.log(`案件簇 ${out.stats.clusters} 个`);
  console.log(`已写入 ${dest}`);
}

main();
