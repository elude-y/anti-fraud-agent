"use client";

import {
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
import FeedbackBar from "@/components/feedback-bar";
import { useState } from "react";
import type { AnalysisStreamResult, RiskLevel } from "@/lib/contracts";
import { buildRiskReasons, type RiskReasonId } from "@/lib/risk-explanation";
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
}

export default function ResultCard({ result }: ResultCardProps) {
  const reduceMotion = useReducedMotion();
  const [copyState, setCopyState] = useState<"idle" | "copied" | "failed">("idle");

  if (!result) {
    return (
      <div className={styles.empty}>
        <div>
          <span className={styles.emptyIcon}><ShieldCheck size={34} weight="duotone" /></span>
          <h3>尚未形成结论</h3>
          <p>系统完成六个研判阶段后，将在这里给出风险等级、置信度、数据来源与处置建议。</p>
        </div>
      </div>
    );
  }

  const dangerous = result.verdict !== "安全";
  const reasons = buildRiskReasons(result).slice(0, 4);
  const copyReport = async () => {
    const report = [
      `SafeAgent 研判报告`,
      `结论：${result.verdict}`,
      `综合置信度：${(result.confidence * 100).toFixed(0)}%`,
      `摘要：${result.summary}`,
      `处置建议：${result.suggestion}`,
      `主要依据：${reasons.map((reason) => `${reason.label}（${reason.detail}）`).join("；")}`,
      `证据节点：${result.evidenceChain.length} 个`,
      `沙箱来源：${sourceLabel(result.sandboxMeta?.source ?? null)}`,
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
      role="status"
      aria-live="polite"
      initial={reduceMotion ? false : { opacity: 0, y: 14 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: reduceMotion ? 0 : 0.35 }}
    >
      <div className={styles.heading}>
        <span className={`${styles.riskMark} ${riskClass(result.verdict, styles)}`}>
          {dangerous ? <WarningCircle size={34} weight="fill" /> : <CheckCircle size={34} weight="fill" />}
        </span>
        <div>
          <span className={styles.eyebrow}>FINAL VERDICT</span>
          <h3>{result.verdict}</h3>
          <p>{result.summary}</p>
        </div>
      </div>

      {result.refusal?.refused && (
        <div className={styles.refusalBox} role="note">
          <strong>证据不足，暂不给确定结论</strong>
          <p>{result.refusal.reason}</p>
          <p className={styles.refusalCandidates}>
            候选结论：
            {result.refusal.candidates.map((candidate) => (
              <span key={candidate}>{candidate}</span>
            ))}
          </p>
        </div>
      )}

      <section className={styles.reasonSection} aria-label={`为什么判为${result.verdict}`}>
        <div className={styles.reasonHeader}>
          <span>{dangerous ? "为什么判为危险" : "为什么判为安全"}</span>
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
        <div><span>综合置信度</span><strong>{(result.confidence * 100).toFixed(0)}%</strong></div>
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
        <span><CheckCircle size={15} />链路状态<strong>可回放</strong></span>
      </div>
    </motion.div>
  );
}
