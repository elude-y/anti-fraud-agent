/**
 * 从 src/lib/graph/graph-data.json 生成 Supabase 种子 SQL。
 *
 * 先执行 supabase/migrations/08_graph_tables.sql 建表，
 * 再执行本脚本生成的 supabase/seed/08_graph_seed.sql 灌入数据，
 * 即可把离线图谱落地为生产可查的 entities / edges 表。
 *
 * 运行：npx tsx scripts/graph-seed.ts
 */
import fs from "node:fs";
import path from "node:path";
import graphData from "../src/lib/graph/graph-data.json";

interface NodeRow { key: string; type: string; value: string; }
interface EdgeRow { src: string; dst: string; kind: string; weight: number; }

const data = graphData as unknown as { nodes: NodeRow[]; edges: EdgeRow[] };

function sqlStr(s: string): string {
  return `'${s.replace(/'/g, "''")}'`;
}

/** node.key 格式为 type:value，按第一个冒号切分 */
function parseKey(key: string): { type: string; value: string } {
  const i = key.indexOf(":");
  return { type: key.slice(0, i), value: key.slice(i + 1) };
}

function main() {
  const lines: string[] = [];
  lines.push("-- SafeAgent 诈骗知识图谱种子数据（由 scripts/graph-seed.ts 生成）");
  lines.push(`-- 生成时间：${new Date().toISOString()}`);
  lines.push("-- 前置：先执行 supabase/migrations/08_graph_tables.sql 建表");
  lines.push("");
  lines.push("BEGIN;");
  lines.push("");
  lines.push("-- ===== 实体 ===== ");
  lines.push("INSERT INTO entities (type, value) VALUES");
  const entityValues = data.nodes.map((n) => `  (${sqlStr(n.type)}, ${sqlStr(n.value)})`);
  lines.push(entityValues.join(",\n"));
  lines.push("ON CONFLICT (type, value) DO NOTHING;");
  lines.push("");
  lines.push("-- ===== 边 ===== ");
  for (const e of data.edges) {
    const s = parseKey(e.src);
    const d = parseKey(e.dst);
    lines.push("INSERT INTO edges (src, dst, kind, weight)");
    lines.push(`SELECT a.id, b.id, ${sqlStr(e.kind)}, ${e.weight}`);
    lines.push("FROM entities a, entities b");
    lines.push(`WHERE a.type = ${sqlStr(s.type)} AND a.value = ${sqlStr(s.value)}`);
    lines.push(`  AND b.type = ${sqlStr(d.type)} AND b.value = ${sqlStr(d.value)}`);
    lines.push("ON CONFLICT (src, dst, kind) DO NOTHING;");
  }
  lines.push("");
  lines.push("COMMIT;");
  lines.push("");

  const out = path.join(process.cwd(), "supabase", "seed", "08_graph_seed.sql");
  fs.mkdirSync(path.dirname(out), { recursive: true });
  fs.writeFileSync(out, lines.join("\n"), "utf8");
  console.log(`实体 ${data.nodes.length} 个、边 ${data.edges.length} 条`);
  console.log(`已写入 ${out}`);
}

main();
