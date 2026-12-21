"use client";

import {
  Brain,
  CheckCircle,
  ClipboardText,
  Clock,
  Cube,
  Fingerprint,
  LinkSimple,
  ShieldCheck,
  WarningCircle,
} from "@phosphor-icons/react";
import { motion, useReducedMotion } from "framer-motion";
import { useState } from "react";
import type { AnalysisStreamResult, RiskLevel } from "@/lib/contracts";
import { buildRiskReasons, type RiskReasonId } from "@/lib/risk-explanation";
import FeedbackBar from "@/components/feedback-bar";
import styles from "./result-card.module.css";

function riskClass(level: RiskLevel, classes: Record<string, string>) {
  if (level === "诈骗") return classes.fraud;
  if (level === "高危") return classes.high;
  if (level === "可疑") return classes.suspicious;
  if (level === "待核验") return classes.pending;
  return classes.safe;
}

function sourceLabel(source: NonNullable<AnalysisStreamResult["sandboxMeta"]>["source"] | null) {
  if (!source) return "未调用";
  if (source === "tier0") return "Tier0 离线模板";
  if (source === "urlscan") return "urlscan.io";
  if (source === "urlscan+virustotal") return "双源在线";
  if (source === "lightweight") return "轻量动态检查";
  if (source === "lightweight+virustotal") return "轻量检查 + VirusTotal";
  return "VirusTotal + Tier0";
}

const reasonIcons: Record<RiskReasonId, typeof WarningCircle> = {
  brand: WarningCircle,
  fields: Fingerprint,
  redirect: LinkSimple,
  scripts: WarningCircle,
  ioc: ShieldCheck,
  rag: ShieldCheck,
  "safe-domain": ShieldCheck,
  "safe-fields": CheckCircle,
  "safe-scripts": CheckCircle,
};

const toneClasses = {
  critical: styles.toneCritical,
  high: styles.toneHigh,
  medium: styles.toneMedium,
  safe: styles.toneSafe,
  neutral: styles.toneNeutral,
};

interface ResultCardProps {
  result: AnalysisStreamResult | null;
  onCitationClick?: (evidenceId: string) => void;
}

export default function ResultCard({ result, onCitationClick }: ResultCardProps) {
  const reduceMotion = useReducedMotion();
  const [copyState, setCopyState] = useState<"idle" | "copied" | "failed">("idle");

  if (!result) {
    return (
      <div className={styles.empty}>
        <div>
          <span className={styles.emptyIcon}><ShieldCheck size={34} weight="duotone" /></span>
          <h3>尚未形成结论</h3>
        </div>
      </div>
    );
  }

  const dangerous = result.verdict !== "安全";
  const reasons = buildRiskReasons(result).slice(0, 4);
  const citations = result.citations ?? [];
  const conflicts = result.conflicts ?? [];
  const evidenceLabel = (id: string) => result.evidenceChain.find((node) => node.id === id)?.label ?? id;
  const evidenceNumber = new Map(result.evidenceChain.map((node, index) => [node.id, `E${index + 1}`]));
  const evidenceRefLabel = (id: string) => `${evidenceNumber.get(id) ?? "E?"} · ${evidenceLabel(id)}`;
  const reflectionLabel = result.reflection?.action === "accept" ? "通过" : result.reflection?.action === "retry" ? "已补查" : "降级";
  const modelSignal = result.modelSignal;
  const modelLabel = !modelSignal || modelSignal.mode === "skipped" || modelSignal.mode === "unavailable"
    ? "未接入"
    : modelSignal.accepted
      ? `${modelSignal.effectiveVerdict ?? modelSignal.verdict ?? "待核验"}（已核验）`
      : "已拒绝";
  const claimTypeLabel = (type: string) => type === "observed_fact" ? "观测事实" : type === "case_similarity" ? "案例相似" : type === "unverified_assumption" ? "待核验推断" : "规则推断";
  const copyReport = async () => {
    const report = [
      `SafeAgent 研判报告`,
      `结论：${result.verdict}`,
      `证据充分程度：${(result.confidence * 100).toFixed(0)}%`,
      `摘要：${result.summary}`,
      `处置建议：${result.suggestion}`,
      `主要依据：${reasons.map((reason) => `${reason.label}（${reason.detail}）`).join("；")}`,
      `证据节点：${result.evidenceChain.length} 个`,
      `沙箱来源：${sourceLabel(result.sandboxMeta?.source ?? null)}`,
      `逐句引用：${citations.map((claim) => `${claim.text} [${claim.evidenceIds.map(evidenceRefLabel).join("、")}]`).join("；") || "无"}`,
      `证据冲突：${conflicts.map((conflict) => `${conflict.title}；${conflict.resolution}`).join("；") || "无"}`,
      `专用模型信号：${modelSignal ? `${modelSignal.mode} / ${modelSignal.model} / 原始=${modelSignal.verdict ?? "无"} / 接入=${modelSignal.accepted ? "是" : "否"}${modelSignal.rejectionReason ? `（${modelSignal.rejectionReason}）` : ""}` : "无"}`,
      `工具预算：${result.metrics?.toolCalls ?? 0}/${result.metrics?.toolBudget?.limit ?? 5}，停止原因=${result.metrics?.toolBudget?.stopReason ?? "未记录"}`,
    ].join("\n");

    try {
      await navigator.clipboard.writeText(report);
      setCopyState("copied");
      window.setTimeout(() => setCopyState("idle"), 1800);
    } catch {
      setCopyState("failed");
    }
  };

  return (
    <motion.div
      className={styles.body}
      initial={reduceMotion ? false : { opacity: 0, y: 14 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: reduceMotion ? 0 : 0.35 }}
    >
      <div className={styles.heading}>
        <span className={`${styles.riskMark} ${riskClass(result.verdict, styles)}`}>
          {dangerous ? <WarningCircle size={34} weight="fill" /> : <CheckCircle size={34} weight="fill" />}
        </span>
        <div>
          <h3>{result.verdict}</h3>
          <p>{result.summary}</p>
        </div>
      </div>

      {result.refusal?.refused && (
        <div className={styles.refusalBox} role="note">
          <strong>证据不足，暂不给确定结论</strong>
          <p>{result.refusal.reason}</p>
          <p className={styles.refusalCandidates}>
            候选结论：{result.refusal.candidates.map((candidate) => <span key={candidate}>{candidate}</span>)}
          </p>
        </div>
      )}

      {citations.length > 0 && (
        <section className={styles.citations} aria-label="逐句证据引用">
          <div className={styles.citationHeader}>
            <span>逐句证据引用</span>
            <strong>{citations.length} 条</strong>
          </div>
          <div className={styles.citationList}>
            {citations.map((claim, index) => (
              <div className={styles.citationItem} key={claim.id}>
                <div className={styles.citationCopy}>
                  <span>{index + 1}</span>
                  <p>{claim.text}</p>
                </div>
                <div className={styles.citationRefs}>
                  <small>{claimTypeLabel(claim.claimType)} · 该句置信度 {(claim.confidence * 100).toFixed(0)}%</small>
                  {claim.evidenceIds.map((id) => (
                    <button
                      type="button"
                      key={id}
                      aria-label={`查看证据：${evidenceRefLabel(id)}`}
                      onClick={() => onCitationClick?.(id)}
                    >
                      <LinkSimple size={11} />{evidenceRefLabel(id)}
                    </button>
                  ))}
                </div>
              </div>
            ))}
          </div>
        </section>
      )}
      {conflicts.length > 0 && (
        <div className={styles.conflictNotice}>
          <WarningCircle size={14} weight="fill" />
          证据存在分歧，已在证据链顶部解释最终裁定依据。
        </div>
      )}
      <section className={styles.reasonSection} aria-label={`为什么判为${result.verdict}`}>
        <div className={styles.reasonHeader}>
          <span>{result.verdict === "待核验" ? "还缺哪些证据" : dangerous ? "为什么判为危险" : "为什么判为安全"}</span>
          <strong>{reasons.length} 项依据</strong>
        </div>
        <div className={styles.reasonList}>
          {reasons.map((reason) => {
            const Icon = reasonIcons[reason.id];
            return (
              <div className={`${styles.reasonRow} ${toneClasses[reason.tone]}`} key={reason.id}>
                <span className={styles.reasonIcon}><Icon size={16} weight="fill" /></span>
                <div>
                  <strong>{reason.label}</strong>
                  <p>{reason.detail}</p>
                </div>
              </div>
            );
          })}
        </div>
      </section>

      <div className={styles.confidence}>
        <div><span>证据充分程度</span><strong>{(result.confidence * 100).toFixed(0)}%</strong></div>
        <div className={styles.track}><span style={{ width: `${result.confidence * 100}%` }} /></div>
      </div>

      <p className={styles.suggestion}>{result.suggestion}</p>

      <FeedbackBar input={result.input} verdict={result.verdict} confidence={result.confidence} />

      <button className={styles.copyButton} type="button" onClick={copyReport}>
        {copyState === "copied" ? <CheckCircle size={16} weight="fill" /> : <ClipboardText size={16} />}
        {copyState === "copied" ? "检测报告已复制" : copyState === "failed" ? "复制失败，请重试" : "一键复制检测报告"}
      </button>

      <div className={styles.meta}>
        <span><ShieldCheck size={15} />证据节点<strong>{result.evidenceChain.length} 个</strong></span>
        <span><Cube size={15} />沙箱来源<strong>{sourceLabel(result.sandboxMeta?.source ?? null)}</strong></span>
        <span><Clock size={15} />沙箱响应<strong>{result.sandboxMeta ? `${result.sandboxMeta.latencyMs} ms` : "无需调用"}</strong></span>
        <span><CheckCircle size={15} />快照状态<strong>已保存到本机</strong></span>
        {result.reflection && (
          <span><ShieldCheck size={15} />自检<strong>{reflectionLabel}</strong></span>
        )}
        <span><Brain size={15} />专用模型<strong>{modelLabel}</strong></span>
        <span><ShieldCheck size={15} />工具预算<strong>{result.metrics?.toolCalls ?? 0}/{result.metrics?.toolBudget?.limit ?? 5}</strong></span>
      </div>
    </motion.div>
  );
}
