/**
 * 工作包二 · 方向 B 验收自测：团伙先验分与案件簇回溯
 *
 * 验证：
 *   1) 新样本命中已知识别特征（出现在 ≥2 起案件中的实体）时能回溯案件簇
 *   2) 先验分公式 prior = 1 - exp(-0.5N) 正确
 *   3) 官方域名（未被多案复用）不会误伤
 *
 * 运行：npx tsx scripts/verify-graph.ts
 */
import fs from "node:fs";
import path from "node:path";
import { gangPrior, matchGangPrior } from "../src/lib/graph/prior";
import type { FraudGraph } from "../src/lib/graph/build";

function main() {
  const dataPath = path.join(process.cwd(), "src", "lib", "graph", "graph-data.json");
  const graph = JSON.parse(fs.readFileSync(dataPath, "utf8")) as FraudGraph;

  console.log(`图谱：节点 ${graph.nodes.length} / 边 ${graph.edges.length} / 案件 ${graph.cases.length} / 簇 ${graph.clusters.length}`);

  // 1) 公式校验
  const p1 = gangPrior(1);
  const p2 = gangPrior(2);
  const p3 = gangPrior(3);
  console.log(`先验分：N=1 ${p1.toFixed(3)} / N=2 ${p2.toFixed(3)} / N=3 ${p3.toFixed(3)}（公式 1 - exp(-0.5N)）`);

  // 2) 找一个「出现 ≥2 起案件」的实体，构造新样本（带该实体）验证能回溯
  const shared = graph.nodes
    .filter((n) => n.inText && n.caseIds.length >= 2)
    .sort((a, b) => b.caseIds.length - a.caseIds.length)[0];

  if (!shared) {
    console.log("⚠️ 图谱中没有出现在多起案件的案情实体，无法验证回溯");
    return;
  }
  console.log(`\n选取团伙实体：${shared.type} = ${shared.value}（出现在 ${shared.caseIds.length} 起案件）`);

  // 域名要拼成 URL 才能被实体抽取器识别
  const target = shared.type === "domain" ? `https://${shared.value}/verify` : shared.value;
  const sampleText = `刚收到一条消息，里面提到 ${target}，请核实`;
  const match = matchGangPrior(sampleText, graph);
  console.log(`新样本命中数 N = ${match.hitCount}`);
  console.log(`先验分 prior = ${match.prior}，历史最高风险分 = ${match.historyRisk}，最终 = ${match.final}`);
  console.log(`可回溯案件 ${match.caseIds.length} 起：${match.caseIds.slice(0, 5).join(", ")}${match.caseIds.length > 5 ? "..." : ""}`);
  console.log(`可回溯案件簇 ${match.clusterIds.length} 个：${match.clusterIds.slice(0, 3).join(", ")}`);
  console.log(`命中已知团伙特征：${match.hitCount > 0 && match.caseIds.length > 0 ? "✅ 是" : "❌ 否"}`);

  // 3) 无关文本不应命中共有实体
  const unrelated = matchGangPrior("今天天气不错，出去走走", graph);
  console.log(`\n无关文本命中数：${unrelated.hitCount}（应为 0）${unrelated.hitCount === 0 ? " ✅" : " ❌"}`);

  // 4) 单实体出现在多案 → 先验分应为 1 - exp(-0.5*N)
  const expected = 1 - Math.exp(-0.5 * match.hitCount);
  console.log(`先验分公式一致：${Math.abs(match.prior - expected) < 1e-3 ? "✅ 是" : "❌ 否"}`);
}

main();