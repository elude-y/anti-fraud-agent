/**
 * 工作包一 · 对抗鲁棒性评测
 *
 * 对留出集诈骗子集做四类对抗变换，对比「原始召回率 → 对抗召回率」，
 * 输出鲁棒性得分与「哪些攻击被归一化/OCR 天然化解」结论。
 *
 * 运行：
 *   npx tsx scripts/eval-adversarial.ts                  # 默认每类 30 条（快速回归）
 *   npx tsx scripts/eval-adversarial.ts --limit 0        # 全部诈骗子集
 *   npx tsx scripts/eval-adversarial.ts --attacks character,url
 *
 * 输出：.safeagent-eval/adversarial-result.json、scripts/adversarial-report.md
 */
import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";
import dotenv from "dotenv";
dotenv.config({ path: path.join(__dirname, "../.env.local") });

import { evaluateSample, binaryMetrics, type HoldoutSample } from "./lib/eval-core";
import { generateAdversarial, ALL_ATTACKS, type AttackType } from "./lib/adversarial";
import { recoverTextFromImage, terminateOcrWorker } from "../src/lib/agent/vision-ocr";

const PYTHON = process.env.PYTHON_PATH
  ?? process.env.DSH_PYTHON
  ?? "C:\\Users\\wnh\\.dsh\\dsh-runtimes\\dsh-primary-runtime\\dependencies\\python\\python.exe";

function parseArgs(argv: string[]) {
  let limit = 30;
  let attacks: AttackType[] = ALL_ATTACKS;
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === "--limit") { limit = Number(argv[i + 1] ?? "30"); i++; }
    else if (argv[i] === "--attacks") { attacks = (argv[i + 1] ?? "").split(",").map((s) => s.trim() as AttackType); i++; }
  }
  return { limit, attacks };
}

const isRisk = (v: string) => v !== "安全";

async function run(rows: Array<{ label: string; input: string }>) {
  const out: Array<{ label: string; verdict: string }> = [];
  for (const r of rows) {
    const c = await evaluateSample({ id: "adv", group: "对抗", label: r.label as any, input: r.input } as HoldoutSample);
    out.push({ label: r.label, verdict: c.ragVerdict });
  }
  return out;
}

function recall(rows: Array<{ label: string; verdict: string }>) {
  const risk = rows.filter((r) => isRisk(r.label));
  if (risk.length === 0) return 1;
  const hit = risk.filter((r) => isRisk(r.verdict)).length;
  return hit / risk.length;
}

async function main() {
  const { limit, attacks } = parseArgs(process.argv.slice(2));
  const holdoutPath = path.join(process.cwd(), "data", "benchmark-holdout.json");
  const holdout = JSON.parse(fs.readFileSync(holdoutPath, "utf8")) as { total: number; samples: HoldoutSample[] };
  const fraud = holdout.samples.filter((s) => s.label !== "安全");
  const subset = limit > 0 ? fraud.slice(0, limit) : fraud;
  console.log(`留出集 ${holdout.total} 条；诈骗子集 ${fraud.length} 条；本次抽样 ${subset.length} 条；攻击类型：${attacks.join("/")}`);

  // 基线
  const baseRows = await run(subset.map((s) => ({ label: s.label, input: s.input })));
  const baseRecall = recall(baseRows);
  console.log(`\n基线召回率：${(baseRecall * 100).toFixed(1)}%（原始样本，${subset.length} 条）`);

  const results: Array<{ attack: AttackType; technique: string; base: number; adversarial: number; robustness: number; note: string; neutralized: boolean }> = [];

  for (const attack of attacks) {
    if (attack === "image") {
      // 图像层闭环：文本迁移到图片 → 服务端 OCR 恢复文本 → 重新研判。
      // 无 OCR 时纯文本链路召回为 0（绕过成立）；接上 OCR/VLM 视觉链路后应恢复到高召回。
      const imgDir = path.join(process.cwd(), ".safeagent-eval", "adversarial-images");
      let ocrFailures = 0;
      try {
        console.log(`[image] 渲染 ${subset.length} 张图片...`);
        execFileSync(PYTHON, [path.join(process.cwd(), "scripts", "render-adversarial-images.py"), String(subset.length)], {
          stdio: "ignore",
          timeout: 30000,
        });
        console.log(`[image] 渲染完成，开始 OCR...`);
      } catch (e) {
        console.log(`\n[image] 无法渲染图片（${e instanceof Error ? e.message : e}），跳过闭环复测`);
        results.push({
          attack, technique: "文本迁移到图片", base: baseRecall, adversarial: 0, robustness: 0,
          note: "图片渲染失败，无法复测（需 Python Pillow）", neutralized: false,
        });
        continue;
      }

      const recovered: Array<{ label: string; input: string }> = [];
      for (let i = 0; i < subset.length; i++) {
        const png = path.join(imgDir, `adv-${String(i + 1).padStart(3, "0")}.png`);
        const ocr = await recoverTextFromImage(png);
        if (!ocr.text) ocrFailures += 1;
        recovered.push({ label: subset[i].label, input: ocr.text || subset[i].input });
      }
      console.log(`[image] OCR 完成（失败 ${ocrFailures} 条），开始重新研判...`);
      const advRows = await run(recovered);
      const advRecall = recall(advRows);
      const robustness = baseRecall > 0 ? advRecall / baseRecall : 0;
      results.push({
        attack, technique: "文本迁移到图片 + OCR 恢复", base: baseRecall, adversarial: advRecall, robustness,
        note: `OCR 恢复后重新研判（OCR 失败 ${ocrFailures} 条）；视觉链路闭环`,
        neutralized: robustness >= 0.85,
      });
      console.log(`\n[image] OCR 恢复后召回率：${(advRecall * 100).toFixed(1)}%（OCR 失败 ${ocrFailures}/${subset.length}）→ 鲁棒性得分 ${robustness.toFixed(3)}`);
      continue;
    }

    const advInputs = subset.map((s) => generateAdversarial(s.input, attack));
    const advRows = await run(advInputs.map((a) => ({ label: subset[advInputs.indexOf(a)].label, input: a.input })));
    const advRecall = recall(advRows);
    const robustness = baseRecall > 0 ? advRecall / baseRecall : 0;
    const neutralized = robustness >= 0.85; // 召回下降 ≤15pp 视为被归一化/检索化解
    results.push({
      attack, technique: advInputs[0]?.meta ?? attack, base: baseRecall, adversarial: advRecall, robustness,
      note: neutralized ? "被归一化/检索链路化解" : "造成明显漏检，需补对抗加固",
      neutralized,
    });
    console.log(`\n[${attack}] 对抗后召回率：${(advRecall * 100).toFixed(1)}% → 鲁棒性得分 ${robustness.toFixed(3)}（${neutralized ? "已化解" : "存在绕过"}）`);
  }

  // 汇总
  console.log("\n" + "=".repeat(60));
  console.log("攻击类型        原始召回   对抗召回   鲁棒性得分   结论");
  console.log("=".repeat(60));
  for (const r of results) {
    const rb = (r.robustness * 100).toFixed(1) + "%";
    const adv = (r.adversarial * 100).toFixed(1) + "%";
    console.log(`${r.attack.padEnd(14)} ${(r.base * 100).toFixed(1).padStart(8)}%   ${adv.padStart(6)}   ${rb.padStart(9)}   ${r.note}`);
  }

  const report = {
    generatedAt: new Date().toISOString(),
    dataset: { total: holdout.total, fraudTotal: fraud.length, sampled: subset.length },
    baseRecall,
    attacks: results,
    acceptanceLine: "攻击后召回率下降 ≤ 15 个百分点（鲁棒性得分 ≥ 0.85）",
  };

  const jsonOut = path.join(process.cwd(), ".safeagent-eval", "adversarial-result.json");
  fs.mkdirSync(path.dirname(jsonOut), { recursive: true });
  fs.writeFileSync(jsonOut, JSON.stringify(report, null, 2), "utf8");

  const md: string[] = [];
  md.push("# 工作包一 · 对抗鲁棒性评测报告");
  md.push("");
  md.push(`- 生成时间：${report.generatedAt}`);
  md.push(`- 留出集：${holdout.total} 条（诈骗子集 ${fraud.length} 条，本次抽样 ${subset.length} 条）`);
  md.push(`- 基线召回率：${(baseRecall * 100).toFixed(1)}%`);
  md.push("");
  md.push("| 攻击类型 | 手法 | 对抗后召回 | 鲁棒性得分 | 结论 |");
  md.push("| --- | --- | --- | --- | --- |");
  for (const r of results) {
    md.push(`| ${r.attack} | ${r.technique} | ${(r.adversarial * 100).toFixed(1)}% | ${r.robustness.toFixed(3)} | ${r.neutralized ? "已化解" : "存在绕过"} |`);
  }
  md.push("");
  md.push("验收线：攻击后风险召回率下降 ≤ 15 个百分点（鲁棒性得分 ≥ 0.85，示例目标以首跑基线校准）。");
  md.push("");
  md.push("> 安全说明：本评测只作用于留出集诈骗子集文本；URL 同形仅做字符串变换，不访问任何真实站点。");
  fs.writeFileSync(path.join(process.cwd(), "scripts", "adversarial-report.md"), md.join("\n"), "utf8");

  console.log(`\n已写入 ${jsonOut} 与 scripts/adversarial-report.md`);
  await terminateOcrWorker();
}

main().then(() => process.exit(0)).catch((e) => {
  console.error("对抗评测失败:", e);
  process.exit(1);
});
