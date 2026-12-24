import {
  ChartBar,
  CheckCircle,
  Clock,
  Database,
  GlobeHemisphereEast,
  Lightning,
  ShieldCheck,
  Target,
  TrendUp,
  WarningCircle,
} from "@phosphor-icons/react/dist/ssr";
import AppHeader from "@/components/app-header";
import FeedbackPool from "@/components/feedback-pool";
import GraphView from "@/components/graph-view";
import benchmarkResult from "@/lib/eval/benchmark-result.json";
import ablationResult from "@/lib/eval/ablation-result.json";
import { categoryStats, trendData } from "@/lib/demo-data";
import styles from "@/app/workspace.module.css";

const intelligenceRows = [
  { title: "恶意域名命中", detail: "过去 24 小时", count: "436", icon: GlobeHemisphereEast },
  { title: "敏感表单采集", detail: "银行卡/验证码/身份信息", count: "298", icon: WarningCircle },
  { title: "异常跳转链", detail: "两次以上跨域跳转", count: "184", icon: TrendUp },
  { title: "安全样本确认", detail: "白名单与低风险结果", count: "672", icon: CheckCircle },
] as const;

export default function InsightsPage() {
  const maxTrend = Math.max(...trendData);

  return (
    <main className={`${styles.page} ${styles.gridPage}`}>
      <AppHeader />
      <div className={styles.main}>
        <header className={styles.pageHeading}>
          <div>
            <span className={styles.kicker}><ChartBar size={16} weight="fill" />THREAT INSIGHTS</span>
            <h1>研判数据洞察</h1>
            <p>下方「评测基准」与「消融实验」为 258 条留出集上的真实评测结果，可用 npx tsx scripts/benchmark.ts 与 npx tsx scripts/eval-ablation.ts 复现；趋势与分布卡片仍为演示数据。</p>
          </div>
          <div className={styles.headingMeta}><span className={styles.liveBadge}>评测结果 · 可复现</span></div>
        </header>

        <section className={styles.statsGrid} aria-label="平台核心指标">
          <article className={styles.statCard}><span className={styles.statIcon}><Database size={25} weight="duotone" /></span><div><strong>{benchmarkResult.dataset.total}</strong><small>留出集样本量</small></div></article>
          <article className={styles.statCard}><span className={styles.statIcon}><ShieldCheck size={25} weight="duotone" /></span><div><strong>{(benchmarkResult.overall.f1 * 100).toFixed(1)}%</strong><small>风险识别 F1</small></div></article>
          <article className={styles.statCard}><span className={styles.statIcon}><Lightning size={25} weight="duotone" /></span><div><strong>{benchmarkResult.latency.p50} ms</strong><small>研判时延 P50</small></div></article>
          <article className={styles.statCard}><span className={styles.statIcon}><Clock size={25} weight="duotone" /></span><div><strong>{(benchmarkResult.refusalRate * 100).toFixed(1)}%</strong><small>拒答率（转人工）</small></div></article>
        </section>

        <div className={styles.dashboardGrid}>
          <section className={styles.panel}>
            <div className={styles.panelHeader}><div className={styles.panelIconTitle}><span><TrendUp size={21} /></span><div><h2>近 12 小时研判趋势</h2><p>每小时完成的链接与短信研判数量（演示数据）</p></div></div><span className={styles.softBadge}>演示数据</span></div>
            <div className={styles.chartBody}>
              <div className={styles.trendChart} aria-label="研判数量柱状图">
                <div className={styles.trendGrid} aria-hidden="true" />
                <div className={styles.trendBars}>
                  {trendData.map((value, index) => <div className={styles.trendBar} style={{ height: `${Math.max(14, (value / maxTrend) * 100)}%`, animationDelay: `${index * 45}ms` }} key={`${value}-${index}`}><span>{String(index + 8).padStart(2, "0")}:00</span></div>)}
                </div>
              </div>
            </div>
          </section>

          <section className={styles.panel}>
            <div className={styles.panelHeader}><div className={styles.panelIconTitle}><span><ChartBar size={21} /></span><div><h2>风险类型分布</h2><p>今日高风险样本分类占比（演示数据）</p></div></div></div>
            <div className={styles.donutWrap}>
              <div className={styles.donut}><span className={styles.donutLabel}><strong>1,286</strong><small>今日样本</small></span></div>
              <div className={styles.legend}>
                {categoryStats.map((item) => <div className={styles.legendItem} key={item.label}><span className={styles.legendDot} style={{ background: item.color }} /><span>{item.label}</span><strong>{item.value}%</strong></div>)}
              </div>
            </div>
          </section>
        </div>


        <section className={`${styles.panel} ${styles.sectionGap}`} aria-label="评测基准结果">
          <div className={styles.panelHeader}>
            <div className={styles.panelIconTitle}>
              <span><Target size={21} /></span>
              <div><h2>评测基准（258 条留出集）</h2><p>风险 vs 非风险二分类，按分组拆分；单类分组 P/R 无定义，记 N/A</p></div>
            </div>
            <span className={styles.softBadge}>F1 {(benchmarkResult.overall.f1 * 100).toFixed(1)}%</span>
          </div>
          <table className={styles.evalTable}>
            <thead>
              <tr><th>分组</th><th>样本</th><th>正例</th><th>Precision</th><th>Recall</th><th>F1</th></tr>
            </thead>
            <tbody>
              {benchmarkResult.perGroup.map((group) => (
                <tr key={group.group}>
                  <td>{group.group}</td>
                  <td>{group.size}</td>
                  <td>{group.positives}</td>
                  <td>{group.positives === 0 ? "N/A" : `${(group.precision * 100).toFixed(1)}%`}</td>
                  <td>{group.positives === 0 ? "N/A" : `${(group.recall * 100).toFixed(1)}%`}</td>
                  <td>{group.positives === 0 ? "N/A" : `${(group.f1 * 100).toFixed(1)}%`}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <p className={styles.evalNote}>
            总体：TP {benchmarkResult.overall.tp} / FP {benchmarkResult.overall.fp} / TN {benchmarkResult.overall.tn} / FN{" "}
            {benchmarkResult.overall.fn}；时延 P50 {benchmarkResult.latency.p50}ms、P95 {benchmarkResult.latency.p95}ms。
          </p>
        </section>

        <div className={styles.dashboardGrid}>
          <section className={styles.panel}>
            <div className={styles.panelHeader}>
              <div className={styles.panelIconTitle}>
                <span><ChartBar size={21} /></span>
                <div><h2>保形校准曲线</h2><p>覆盖率越高，阈值越低，漏报更少、误报更多</p></div>
              </div>
              <span className={styles.softBadge}>95% 覆盖率</span>
            </div>
            <table className={styles.evalTable}>
              <thead><tr><th>目标覆盖率</th><th>风险阈值</th><th>漏报率</th><th>误报率</th></tr></thead>
              <tbody>
                {benchmarkResult.calibration.curve.map((point) => (
                  <tr key={point.coverage}>
                    <td>{(point.coverage * 100).toFixed(0)}%</td>
                    <td>{point.threshold}</td>
                    <td>{(point.errorRate * 100).toFixed(1)}%</td>
                    <td>{(point.falsePositiveRate * 100).toFixed(1)}%</td>
                  </tr>
                ))}
              </tbody>
            </table>
            <p className={styles.evalNote}>
              95% 覆盖率下：风险阈值 {benchmarkResult.calibration.thresholds.riskThreshold}，弃权线{" "}
              {benchmarkResult.calibration.thresholds.abstainBelow}，错误率 {(benchmarkResult.calibration.thresholds.errorRate * 100).toFixed(1)}%。
            </p>
          </section>

          <section className={styles.panel}>
            <div className={styles.panelHeader}>
              <div className={styles.panelIconTitle}>
                <span><TrendUp size={21} /></span>
                <div><h2>消融实验（四组对照）</h2><p>证明每个环节的增量价值</p></div>
              </div>
              <span className={styles.softBadge}>同一留出集</span>
            </div>
            <table className={styles.evalTable}>
              <thead><tr><th>配置</th><th>P</th><th>R</th><th>F1</th><th>拒答</th></tr></thead>
              <tbody>
                {ablationResult.configs.map((config) => (
                  <tr key={config.id}>
                    <td>{config.id} {config.name}</td>
                    <td>{(config.precision * 100).toFixed(1)}%</td>
                    <td>{(config.recall * 100).toFixed(1)}%</td>
                    <td>{(config.f1 * 100).toFixed(1)}%</td>
                    <td>{(config.refusalRate * 100).toFixed(1)}%</td>
                  </tr>
                ))}
              </tbody>
            </table>
            <p className={styles.evalNote}>
              平均单条耗时 {ablationResult.avgLatencyMs}ms。拒答比例即「转人工复核」的样本占比，覆盖率 = 1 − 拒答率。
            </p>
          </section>
        </div>

        <section className={`${styles.panel} ${styles.sectionGap}`} aria-label="混淆矩阵">
          <div className={styles.panelHeader}>
            <div className={styles.panelIconTitle}>
              <span><ShieldCheck size={21} /></span>
              <div><h2>五级混淆矩阵</h2><p>行=真实标签，列=模型判定，对角线之外即误判</p></div>
            </div>
          </div>
          <table className={styles.evalTable}>
            <thead>
              <tr>
                <th>真实 \ 预测</th>
                {["安全", "待核验", "可疑", "高危", "诈骗"].map((level) => <th key={level}>{level}</th>)}
              </tr>
            </thead>
            <tbody>
              {["安全", "待核验", "可疑", "高危", "诈骗"].map((label) => (
                <tr key={label}>
                  <td>{label}</td>
                  {["安全", "待核验", "可疑", "高危", "诈骗"].map((level) => (
                    <td key={level}>{(benchmarkResult.confusionMatrix as Record<string, Record<string, number>>)[label][level]}</td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </section>

        <GraphView />

        <FeedbackPool />

        <section className={`${styles.panel} ${styles.sectionGap}`}>
          <div className={styles.panelHeader}><div className={styles.panelIconTitle}><span><GlobeHemisphereEast size={21} /></span><div><h2>威胁情报概览（演示数据）</h2><p>示例信号，接入真实沙箱/IOC 统计后替换</p></div></div><span className={styles.softBadge}>演示数据</span></div>
          <div className={styles.intelList}>
            {intelligenceRows.map((item) => {
              const Icon = item.icon;
              return <article className={styles.intelRow} key={item.title}><span className={styles.intelIcon}><Icon size={20} weight="duotone" /></span><div><strong>{item.title}</strong><small>{item.detail}</small></div><span className={styles.intelCount}>{item.count}</span></article>;
            })}
          </div>
        </section>
      </div>
    </main>
  );
}
