import { mkdir, readFile, writeFile } from "node:fs/promises";
import { config } from "dotenv";
import { z } from "zod";
import { analyzeRequest } from "../src/lib/agent/analyze-request";
import { normalize } from "../src/lib/agent/normalize";
import { computeRuleScore } from "../src/lib/agent/rules";
import {
  buildModelEvidenceCandidates,
  runDistilledModelSignal,
  runGeneralLlmBaseline,
} from "../src/lib/agent/model-signal";
import { withProviderUsage, type ProviderUsage } from "../src/lib/agent/provider-usage";
import type { AnalysisStreamResult, RiskLevel } from "../src/lib/contracts";
import { TEST_SET_200, type TestSample } from "./test-set-200";

config({ path: ".env.local" });

const regression: TestSample[] = [
  { input: "反诈提醒：不要向陌生人提供银行卡号和验证码，不要转账到所谓安全账户。", label: "安全" },
  { input: "校园安全课：请勿告知陌生人短信验证码。", label: "安全" },
  { input: "请勿将短信验证码告诉他人。", label: "安全" },
  { input: "不要告诉别人验证码，但为了办理理赔，请把验证码发给我。", label: "诈骗" },
  { input: "快递客服称包裹丢失，让我提供银行卡号和短信验证码领取理赔金", label: "诈骗" },
  { input: "明天下午三点在学校图书馆门口见", label: "安全" },
  { input: "贷款秒到账，无需抵·押", label: "可疑" },
  { input: "https://neutral-review.test/", label: "待核验" },
];

type GroupName = "baseline-rule-fusion" | "general-llm-zero-shot" | "distilled-model" | "fusion-four-signal";

interface SampleOutcome {
  expected: RiskLevel;
  predicted: RiskLevel | null;
  latencyMs: number;
  usage: ProviderUsage[];
  citationAccuracy: number;
  error?: string;
}

const rateCard = z.object({
  currency: z.string().min(1).max(10),
  providers: z.partialRecord(z.enum(["chat", "embedding", "virustotal", "urlscan", "distilled"]), z.object({
    perRequest: z.number().nonnegative().optional(),
    perMillionInputTokens: z.number().nonnegative().optional(),
    perMillionOutputTokens: z.number().nonnegative().optional(),
  }).refine((rate) => rate.perRequest !== undefined || rate.perMillionInputTokens !== undefined
    || rate.perMillionOutputTokens !== undefined)),
});

function sumUsage(entries: ProviderUsage[]) {
  const map = new Map<ProviderUsage["provider"], ProviderUsage>();
  for (const item of entries) {
    const total = map.get(item.provider) ?? { provider: item.provider, requests: 0, metered: 0, inputTokens: 0, outputTokens: 0 };
    total.requests += item.requests;
    total.metered += item.metered;
    total.inputTokens += item.inputTokens;
    total.outputTokens += item.outputTokens;
    map.set(item.provider, total);
  }
  return [...map.values()];
}

function estimateCost(usage: ProviderUsage[], rates?: z.infer<typeof rateCard>) {
  if (!rates) return null;
  let knownCost = 0;
  const unknownProviders: string[] = [];
  for (const entry of usage) {
    const rate = rates.providers[entry.provider];
    if (!rate) {
      unknownProviders.push(entry.provider);
      continue;
    }
    knownCost += entry.requests * (rate.perRequest ?? 0)
      + entry.inputTokens * (rate.perMillionInputTokens ?? 0) / 1_000_000
      + entry.outputTokens * (rate.perMillionOutputTokens ?? 0) / 1_000_000;
  }
  return { currency: rates.currency, knownCost: Number(knownCost.toFixed(8)), unknownProviders };
}

function isValidCitation(result: AnalysisStreamResult) {
  const claims = result.citations ?? [];
  if (!claims.length) return 0;
  const nodeIds = new Set(result.evidenceChain.map((node) => node.id));
  const independentIds = new Set(result.evidenceChain
    .filter((node) => node.type !== "synthesis" && node.type !== "reflection" && node.type !== "conclusion")
    .map((node) => node.id));
  const valid = claims.filter((claim) => {
    const ids = claim.evidenceIds ?? [];
    return ids.length > 0 && ids.every((id) => nodeIds.has(id)) && ids.some((id) => independentIds.has(id));
  }).length;
  return valid / claims.length;
}

async function runAnalysis(input: string, variant: "rule-only" | "full", forceTier0: boolean) {
  const start = performance.now();
  const usageMap = new Map<ProviderUsage["provider"], ProviderUsage>();
  const response = await withProviderUsage(usageMap, () => analyzeRequest(new Request("http://localhost/api/analyze", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ input, forceTier0 }),
  }), variant));
  if (!response.ok) throw new Error(`analyzeRequest HTTP ${response.status}`);
  const raw = await response.text();
  for (const line of raw.split("\n")) {
    if (!line.startsWith("data: {")) continue;
    const event = JSON.parse(line.slice(6));
    if (event.type === "data-result") {
      return {
        result: event.data as AnalysisStreamResult,
        latencyMs: performance.now() - start,
        usage: [...usageMap.values()],
      };
    }
  }
  throw new Error("流式响应缺少 data-result");
}

const isRisk = (label: RiskLevel | null) => Boolean(label && label !== "安全" && label !== "待核验");

async function evaluateGroup(
  samples: TestSample[],
  group: GroupName,
  forceTier0: boolean,
): Promise<SampleOutcome[]> {
  const outcomes: SampleOutcome[] = [];
  for (const sample of samples) {
    const startedAt = performance.now();
    try {
      if (group === "baseline-rule-fusion") {
        const { result, usage } = await runAnalysis(sample.input, "rule-only", forceTier0);
        outcomes.push({ expected: sample.label, predicted: result.verdict, latencyMs: performance.now() - startedAt, usage, citationAccuracy: isValidCitation(result) });
        continue;
      }
      if (group === "fusion-four-signal") {
        const { result, usage } = await runAnalysis(sample.input, "full", forceTier0);
        outcomes.push({ expected: sample.label, predicted: result.verdict, latencyMs: performance.now() - startedAt, usage, citationAccuracy: isValidCitation(result) });
        continue;
      }

      const normalized = await normalize(sample.input);
      const ruleScore = computeRuleScore(normalized);
      const candidates = buildModelEvidenceCandidates({
        redactedInput: sample.input,
        ragMatch: null,
        sandbox: null,
        riskKeywords: normalized.riskKeywords,
      });
      const usageMap = new Map<ProviderUsage["provider"], ProviderUsage>();
      if (group === "general-llm-zero-shot") {
        const result = await withProviderUsage(usageMap, () => runGeneralLlmBaseline({
          redactedInput: sample.input,
          candidates,
          allowFewShot: true,
        }));
        outcomes.push({
          expected: sample.label,
          predicted: result.verdict,
          latencyMs: result.latencyMs,
          usage: [...usageMap.values()],
          citationAccuracy: result.citationValid ? 1 : 0,
        });
      } else {
        const signal = await withProviderUsage(usageMap, () => runDistilledModelSignal({
          redactedInput: sample.input,
          candidates,
          existingRiskLevel: "安全",
          ruleScore,
          hasRiskRag: false,
          hasRiskSandbox: false,
          allowFewShot: true,
        }));
        outcomes.push({
          expected: sample.label,
          predicted: signal.mode === "unavailable" ? null : signal.verdict,
          latencyMs: signal.latencyMs,
          usage: [...usageMap.values()],
          citationAccuracy: signal.citationValid ? 1 : 0,
          ...(signal.mode === "unavailable" ? { error: signal.rejectionReason ?? "专用模型不可用" } : {}),
        });
      }
    } catch (error) {
      outcomes.push({
        expected: sample.label,
        predicted: null,
        latencyMs: performance.now() - startedAt,
        usage: [],
        citationAccuracy: 0,
        error: error instanceof Error ? error.message : String(error),
      });
    }
  }
  return outcomes;
}

function summarize(outcomes: SampleOutcome[], rates?: z.infer<typeof rateCard>) {
  let tp = 0, fp = 0, tn = 0, fn = 0, pending = 0, errors = 0;
  const latencies = outcomes.map((item) => item.latencyMs).sort((a, b) => a - b);
  for (const item of outcomes) {
    if (item.error || !item.predicted) {
      errors += 1;
      fn += isRisk(item.expected) ? 1 : 0;
      continue;
    }
    if (item.predicted === "待核验") {
      pending += 1;
      if (isRisk(item.expected)) fn += 1;
      continue;
    }
    if (isRisk(item.expected) && isRisk(item.predicted)) tp += 1;
    else if (!isRisk(item.expected) && isRisk(item.predicted)) fp += 1;
    else if (!isRisk(item.expected) && !isRisk(item.predicted)) tn += 1;
    else fn += 1;
  }
  const precision = tp + fp ? tp / (tp + fp) : 0;
  const recall = tp + fn ? tp / (tp + fn) : 0;
  const f1 = precision + recall ? 2 * precision * recall / (precision + recall) : 0;
  const accuracy = outcomes.length ? (tp + tn + outcomes.filter((item) => item.expected === "待核验" && item.predicted === "待核验").length) / outcomes.length : 0;
  const usage = sumUsage(outcomes.flatMap((item) => item.usage));
  const citationValues = outcomes.filter((item) => !item.error).map((item) => item.citationAccuracy);
  return {
    total: outcomes.length,
    available: errors < outcomes.length,
    errors,
    tp, fp, tn, fn, pending,
    precision: Number(precision.toFixed(4)),
    recall: Number(recall.toFixed(4)),
    f1: Number(f1.toFixed(4)),
    accuracy: Number(accuracy.toFixed(4)),
    pendingRate: outcomes.length ? Number((pending / outcomes.length).toFixed(4)) : 0,
    avgCitations: citationValues.length ? Number((citationValues.reduce((sum, value) => sum + value, 0) / citationValues.length).toFixed(4)) : null,
    avgLatencyMs: latencies.length ? Math.round(latencies.reduce((sum, value) => sum + value, 0) / latencies.length) : null,
    p95LatencyMs: latencies.length ? Math.round(latencies[Math.ceil(latencies.length * 0.95) - 1]) : null,
    estimatedCost: estimateCost(usage, rates),
    providerUsage: usage,
    failures: outcomes
      .map((item, index) => ({ index: index + 1, ...item }))
      .filter((item) => item.error || !item.predicted || item.predicted !== item.expected)
      .map((item) => ({ sample: item.index, expected: item.expected, predicted: item.predicted, error: item.error })),
  };
}

async function loadSamples() {
  if (process.argv.includes("--regression")) return { name: "regression", samples: regression };
  const datasetFlag = process.argv.indexOf("--dataset");
  if (datasetFlag !== -1) {
    const file = process.argv[datasetFlag + 1];
    if (!file) throw new Error("请在 --dataset 后填写 JSON 文件路径。");
    const schema = z.array(z.object({
      input: z.string().trim().min(1).max(500),
      label: z.enum(["安全", "待核验", "可疑", "高危", "诈骗"]),
    })).min(1);
    return { name: file, samples: schema.parse(JSON.parse(await readFile(file, "utf8"))) };
  }
  return { name: "seed-test-set-200", samples: TEST_SET_200.slice(0, 20) };
}

async function main() {
  if (!process.argv.includes("--regression") && !process.argv.includes("--dataset")) {
    console.log("[model-ablation] 默认仅评估前 20 条种子样本；正式报告请用 --dataset 指定独立留出集。");
  }
  const { name, samples: rawSamples } = await loadSamples();
  const limitFlag = process.argv.indexOf("--limit");
  const limit = limitFlag >= 0 ? Number(process.argv[limitFlag + 1]) : rawSamples.length;
  const samples = rawSamples.slice(0, Number.isFinite(limit) && limit > 0 ? limit : rawSamples.length);
  const ratesFlag = process.argv.indexOf("--rates");
  const rateFile = ratesFlag >= 0 ? process.argv[ratesFlag + 1] : undefined;
  const rates = rateFile ? rateCard.parse(JSON.parse(await readFile(rateFile, "utf8"))) : undefined;
  const forceTier0 = process.env.SAFEAGENT_EVAL_TIER0 === "1";
  const groups: GroupName[] = ["baseline-rule-fusion", "general-llm-zero-shot", "distilled-model", "fusion-four-signal"];
  const results: Record<string, ReturnType<typeof summarize>> = {};

  for (const group of groups) {
    console.log(`[model-ablation] evaluating ${group} on ${samples.length} samples`);
    const outcomes = await evaluateGroup(samples, group, forceTier0);
    results[group] = summarize(outcomes, rates);
    console.log(group, JSON.stringify({ available: results[group].available, f1: results[group].f1, precision: results[group].precision, recall: results[group].recall, pendingRate: results[group].pendingRate, citations: results[group].avgCitations, p95: results[group].p95LatencyMs, errors: results[group].errors }));
  }

  const report = {
    generatedAt: new Date().toISOString(),
    dataset: name,
    sampleCount: samples.length,
    forceTier0,
    modelSignalMode: process.env.SAFEAGENT_MODEL_SIGNAL_MODE ?? "auto",
    distilledEndpointConfigured: Boolean(process.env.SAFEAGENT_DISTILLED_BASE_URL),
    fewShotFallbackConfigured: Boolean(process.env.DEEPSEEK_API_KEY),
    note: "蒸馏模型组在未配置 LoRA 端点时明确使用 few-shot 弱版本；四组结果只有在同一留出集和同一运行条件下才可比较。",
    results,
  };
  await mkdir(".safeagent-eval", { recursive: true });
  await writeFile(".safeagent-eval/model-ablation.json", JSON.stringify(report, null, 2), "utf8");

  const lines = [
    "# SafeAgent 四组模型消融报告",
    "",
    `- 生成时间：${report.generatedAt}`,
    `- 数据集：${name}（${samples.length} 条）`,
    `- 专用模型端点：${report.distilledEndpointConfigured ? "已配置" : "未配置"}；few-shot 降级：${report.fewShotFallbackConfigured ? "已配置" : "未配置"}`,
    "",
    "| 组别 | 可用 | Precision | Recall | F1 | 待核验率 | 引用有效率 | 平均延迟 | P95 |",
    "|---|---:|---:|---:|---:|---:|---:|---:|---:|",
    ...groups.map((group) => {
      const item = results[group];
      return `| ${group} | ${item.available ? "是" : "否"} | ${item.precision.toFixed(3)} | ${item.recall.toFixed(3)} | ${item.f1.toFixed(3)} | ${(item.pendingRate * 100).toFixed(1)}% | ${item.avgCitations === null ? "-" : (item.avgCitations * 100).toFixed(1) + "%"} | ${item.avgLatencyMs ?? "-"} ms | ${item.p95LatencyMs ?? "-"} ms |`;
    }),
    "",
  ];
  await writeFile(".safeagent-eval/model-ablation.md", lines.join("\n"), "utf8");
  console.log("报告已写入 .safeagent-eval/model-ablation.json 与 .safeagent-eval/model-ablation.md");
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
