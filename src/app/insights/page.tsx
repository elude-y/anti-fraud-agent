import { readFile } from "node:fs/promises";
import path from "node:path";
import styles from "./page.module.css";

export const dynamic = "force-dynamic";

interface BenchmarkSummary {
  total: number;
  classifiable: number;
  tp: number;
  fp: number;
  tn: number;
  fn: number;
  refused: number;
  precision: number;
  recall: number;
  f1: number;
  refusalRate: number;
  boundaryRefused: string;
  avgLatencyMs: number;
  generatedAt: string;
}

export default async function InsightsPage() {
  let benchmark: { summary: BenchmarkSummary } | null = null;
  try {
    const raw = await readFile(path.join(process.cwd(), ".safeagent-eval", "benchmark.json"), "utf8");
    benchmark = JSON.parse(raw);
  } catch {
    benchmark = null;
  }

  return (
    <main className={styles.main}>
      <header className={styles.header}>
        <h1>模型洞察</h1>
        <p>把「AI 效果」从口头描述变成可复现、可量化的指标。</p>
      </header>

      <section className={styles.section}>
        <h2>评测基准构成</h2>
        <p>自建评测集覆盖四类样本，分别验证不同能力：</p>
        <div className={styles.grid}>
          <div className={styles.card}>
            <strong>正常通知</strong>
            <p>银行到账、快递签收、物业通知等，考察「不误伤」。</p>
          </div>
          <div className={styles.card}>
            <strong>典型诈骗</strong>
            <p>覆盖刷单、冒充公检法、贷款、中奖、客服退款等类型。</p>
          </div>
          <div className={styles.card}>
            <strong>对抗变体</strong>
            <p>谐音、拆字、全角、符号分隔，考察逃逸对抗鲁棒性。</p>
          </div>
          <div className={styles.card}>
            <strong>边界样本</strong>
            <p>信息不足、难以判定的内容，考察「不乱下结论」。</p>
          </div>
        </div>
      </section>

      <section className={styles.section}>
        <h2>评价指标</h2>
        <table className={styles.table}>
          <thead>
            <tr><th>指标</th><th>含义</th></tr>
          </thead>
          <tbody>
            <tr><td>Precision（精确率）</td><td>判为风险的样本中，真正是风险的比例——衡量「少误报」。</td></tr>
            <tr><td>Recall（召回率）</td><td>真正的风险样本中，被正确识别的比例——衡量「少漏报」。</td></tr>
            <tr><td>F1</td><td>精确率与召回率的调和平均。</td></tr>
            <tr><td>拒答率</td><td>证据不足时输出「待核验」的比例——衡量「不乱猜」。</td></tr>
            <tr><td>时延 P50/P95</td><td>研判主链路耗时分布，量化性能优化效果。</td></tr>
          </tbody>
        </table>
      </section>

      <section className={styles.section}>
        <h2>消融评测</h2>
        <p>固定四组对照，证明每个环节的增量价值：</p>
        <ol className={styles.ol}>
          <li>仅规则引擎（rule-only）</li>
          <li>规则 + RAG 检索</li>
          <li>完整工作流（规则 + RAG + 沙箱）</li>
          <li>完整工作流 + 反思自检（Reflection）</li>
        </ol>
        <p className={styles.hint}>运行 <code>npx tsx scripts/benchmark.ts</code> 生成结果，写入 <code>.safeagent-eval/benchmark.json</code>。</p>
      </section>

      <section className={styles.section}>
        <h2>当前评测结果</h2>
        {benchmark ? (
          <div className={styles.metrics}>
            <div><span>样本数</span><strong>{benchmark.summary.classifiable}</strong></div>
            <div><span>精确率</span><strong>{(benchmark.summary.precision * 100).toFixed(1)}%</strong></div>
            <div><span>召回率</span><strong>{(benchmark.summary.recall * 100).toFixed(1)}%</strong></div>
            <div><span>F1</span><strong>{(benchmark.summary.f1 * 100).toFixed(1)}%</strong></div>
            <div><span>拒答率</span><strong>{(benchmark.summary.refusalRate * 100).toFixed(1)}%</strong></div>
            <div><span>平均时延</span><strong>{benchmark.summary.avgLatencyMs} ms</strong></div>
          </div>
        ) : (
          <p className={styles.hint}>尚未运行评测。执行 <code>npx tsx scripts/benchmark.ts</code> 后刷新本页查看。</p>
        )}
      </section>
    </main>
  );
}
