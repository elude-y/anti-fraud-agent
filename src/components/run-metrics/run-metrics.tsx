"use client";

import {
  ArrowsClockwise,
  Brain,
  ChartBar,
  CheckCircle,
  Clock,
  FileText,
  Gauge,
  ShieldCheck,
  Stack,
  Table,
} from "@phosphor-icons/react";
import type { AnalysisStreamResult } from "@/lib/contracts";
import styles from "./run-metrics.module.css";

function percent(value: number) {
  return `${Math.round(value * 100)}%`;
}

function duration(value?: number | null) {
  if (typeof value !== "number") return "—";
  return value < 1000 ? `${value}ms` : `${(value / 1000).toFixed(2)}s`;
}

function stopReasonLabel(reason?: string) {
  if (reason === "sufficient_evidence") return "证据充分，提前停止";
  if (reason === "budget_exhausted") return "预算耗尽，自动待核验";
  if (reason === "planner_finish") return "规划器正常结束";
  if (reason === "clarify") return "需要补充上下文";
  if (reason === "variant_complete") return "当前评测组完成";
  return "等待记录";
}

export default function RunMetrics({ result }: { result: AnalysisStreamResult | null }) {
  if (!result) {
    return (
      <div className={styles.empty}>
        <span className={styles.emptyIcon}><ChartBar size={34} weight="duotone" /></span>
        <h3>等待生成运行指标</h3>
        <p>研判完成后展示补查次数、工具调用、证据数量、引用数量和自检结果。</p>
      </div>
    );
  }

  const metrics = result.metrics;
  const checks = result.reflection?.checks ?? [];
  const passed = checks.filter((check) => check.passed).length;
  const citations = result.citations?.length ?? 0;
  const traces = result.trace?.length ?? 0;
  const budget = metrics?.toolBudget;
  const model = result.modelSignal;
  const modelLabel = !model || model.mode === "skipped" || model.mode === "unavailable"
    ? "未接入"
    : model.accepted
      ? model.effectiveVerdict ?? model.verdict ?? "待核验"
      : "已拒绝";

  return (
    <div className={styles.body} aria-label="运行指标">
      <div className={styles.grid}>
        <article className={styles.card}>
          <span><Clock size={18} /></span>
          <small>总耗时</small>
          <strong>{duration(metrics?.totalMs)}</strong>
          <p>从输入规范化到最终结论</p>
        </article>
        <article className={styles.card}>
          <span><ArrowsClockwise size={18} /></span>
          <small>受控补查</small>
          <strong>{metrics?.retryCount ?? 0} 次</strong>
          <p>补查同样计入单任务 5 次预算</p>
        </article>
        <article className={styles.card}>
          <span><Table size={18} /></span>
          <small>工具调用</small>
          <strong>{metrics?.toolCalls ?? 0}/{budget?.limit ?? 5} 次</strong>
          <p>{stopReasonLabel(budget?.stopReason)}</p>
        </article>
        <article className={styles.card}>
          <span><Brain size={18} /></span>
          <small>专用模型信号</small>
          <strong>{modelLabel}</strong>
          <p>
            {model?.mode === "distilled" ? "LoRA 专用模型" : model?.mode === "few-shot" ? "few-shot 弱版本" : "未配置专用端点"}
            {model ? ` · ${duration(model.latencyMs)}` : ""}
          </p>
        </article>
        <article className={styles.card}>
          <span><Gauge size={18} /></span>
          <small>证据充分度</small>
          <strong>{percent(result.confidence)}</strong>
          <p>{metrics?.evidenceCount ?? result.evidenceChain.length} 个证据节点</p>
        </article>
        <article className={styles.card}>
          <span><FileText size={18} /></span>
          <small>逐句引用</small>
          <strong>{citations} 条</strong>
          <p>结论摘要中的可定位 claim</p>
        </article>
        <article className={styles.card}>
          <span><Stack size={18} /></span>
          <small>执行轨迹</small>
          <strong>{traces} 步</strong>
          <p>只记录可审计摘要</p>
        </article>
      </div>

      <section className={styles.reflection}>
        <div className={styles.sectionHeader}>
          <span><ShieldCheck size={17} />反思自检</span>
          <strong>{checks.length ? `${passed}/${checks.length} 项通过` : "未返回自检明细"}</strong>
        </div>
        <div className={styles.checkGrid}>
          {checks.map((check) => (
            <div className={`${styles.check} ${check.passed ? styles.checkPassed : styles.checkFailed}`} key={check.id}>
              <span>{check.passed ? <CheckCircle size={14} weight="fill" /> : "!"}</span>
              <div><strong>{check.label}</strong><p>{check.reason}</p></div>
            </div>
          ))}
        </div>
        {result.reflection?.summary && <p className={styles.summary}>{result.reflection.summary}</p>}
      </section>
    </div>
  );
}
