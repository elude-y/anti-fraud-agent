"use client";

import {
  ArrowRight,
  Brain,
  CheckCircle,
  CircleNotch,
  Clock,
  Compass,
  Flag,
  MagnifyingGlass,
  ShieldCheck,
  Wrench,
  XCircle,
} from "@phosphor-icons/react";
import type { AgentTraceKind, AgentTraceStep } from "@/lib/contracts";
import styles from "./agent-trace.module.css";

const kindMeta: Record<AgentTraceKind, { label: string; icon: typeof Compass }> = {
  plan: { label: "计划", icon: Compass },
  tool: { label: "工具", icon: MagnifyingGlass },
  observation: { label: "观察", icon: Brain },
  judge: { label: "判断", icon: CheckCircle },
  reflection: { label: "反思", icon: ShieldCheck },
  repair: { label: "补查", icon: Wrench },
  final: { label: "最终", icon: Flag },
};

const statusLabel: Record<AgentTraceStep["status"], string> = {
  pending: "等待",
  running: "运行中",
  success: "完成",
  failed: "失败",
  skipped: "跳过",
};

function duration(value?: number) {
  if (typeof value !== "number") return "—";
  return value < 1000 ? `${value}ms` : `${(value / 1000).toFixed(2)}s`;
}

function toolLabel(tool?: AgentTraceStep["toolName"]) {
  if (tool === "rag_search") return "RAG 案例检索";
  if (tool === "sandbox_analyze") return "沙箱行为验证";
  if (tool === "check_ioc") return "IOC 信誉查询";
  if (tool === "capture_screenshot") return "页面截图补强";
  if (tool === "reflection") return "反思自检";
  return "";
}

function StatusIcon({ status }: { status: AgentTraceStep["status"] }) {
  if (status === "success") return <CheckCircle size={16} weight="fill" />;
  if (status === "failed") return <XCircle size={16} weight="fill" />;
  if (status === "running") return <CircleNotch size={16} className={styles.spin} />;
  if (status === "skipped") return <ArrowRight size={16} />;
  return <Clock size={16} />;
}

export default function AgentTrace({ trace }: { trace?: AgentTraceStep[] }) {
  if (!trace?.length) {
    return (
      <div className={styles.empty}>
        <span className={styles.emptyIcon}><Brain size={34} weight="duotone" /></span>
        <h3>等待生成执行轨迹</h3>
        <p>研判开始后会记录计划、工具、观察、反思和最终结论，不展示模型原始思维链。</p>
      </div>
    );
  }

  return (
    <div className={styles.list} aria-label="Agent 执行轨迹">
      <div className={styles.disclaimer}>可审计执行摘要，不包含原始 chain-of-thought。</div>
      {trace.map((step) => {
        const meta = kindMeta[step.kind];
        const Icon = meta.icon;
        return (
          <article className={`${styles.step} ${styles[step.status]}`} key={step.id}>
            <span className={styles.stepIcon}><Icon size={19} weight="duotone" /></span>
            <div className={styles.stepBody}>
              <div className={styles.stepHeader}>
                <div className={styles.titleWrap}>
                  <span className={styles.kind}>{meta.label}</span>
                  <strong>{step.title}</strong>
                </div>
                <span className={styles.status}><StatusIcon status={step.status} />{statusLabel[step.status]}</span>
              </div>
              <div className={styles.metaRow}>
                <span>步骤 {step.step}</span>
                {step.round ? <span>第 {step.round} 轮</span> : null}
                {typeof step.budgetLimit === "number" ? <span>预算 {step.budgetUsed ?? 0}/{step.budgetLimit}</span> : null}
                {step.toolName && <span>{toolLabel(step.toolName)}</span>}
                <span>耗时 {duration(step.durationMs)}</span>
                {step.evidenceIds?.length ? <span>{step.evidenceIds.length} 个证据节点</span> : null}
              </div>
              {step.inputSummary && <p className={styles.summary}><b>输入摘要：</b>{step.inputSummary}</p>}
              {step.outputSummary && <p className={styles.summary}><b>观察结果：</b>{step.outputSummary}</p>}
              {step.error && <p className={styles.error}>{step.error}</p>}
            </div>
          </article>
        );
      })}
    </div>
  );
}
