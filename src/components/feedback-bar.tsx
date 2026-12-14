"use client";

// 结论卡下方的反馈入口（方向三）。写入 localStorage 的 badcase 池，供洞察页「待复核」使用。
import { useState } from "react";
import { CheckCircle, ChatCircleText, Flag, WarningCircle } from "@phosphor-icons/react";
import styles from "@/app/workspace.module.css";
import { FEEDBACK_KINDS, FEEDBACK_LABELS, saveFeedback, type FeedbackKind } from "@/lib/feedback-store";

interface FeedbackBarProps {
  input: string;
  verdict: string;
  confidence: number;
}

const ICONS: Record<FeedbackKind, typeof CheckCircle> = {
  correct: CheckCircle,
  "false-positive": WarningCircle,
  "false-negative": Flag,
  "extra-evidence": ChatCircleText,
};

export default function FeedbackBar({ input, verdict, confidence }: FeedbackBarProps) {
  const [submitted, setSubmitted] = useState<FeedbackKind | null>(null);

  function submit(kind: FeedbackKind) {
    saveFeedback({ kind, input: input.slice(0, 200), verdict, confidence });
    setSubmitted(kind);
  }

  return (
    <div className={styles.feedbackBar} role="group" aria-label="研判结果反馈">
      <span className={styles.feedbackTitle}>
        {submitted ? `已记录：${FEEDBACK_LABELS[submitted]}，可在「历史与洞察」查看待复核列表` : "这个判断准确吗？"}
      </span>
      <div className={styles.feedbackButtons}>
        {FEEDBACK_KINDS.map((kind) => {
          const Icon = ICONS[kind];
          return (
            <button
              key={kind}
              type="button"
              className={`${styles.feedbackButton} ${submitted === kind ? styles.feedbackButtonActive : ""}`}
              onClick={() => submit(kind)}
            >
              <Icon size={14} />
              {FEEDBACK_LABELS[kind]}
            </button>
          );
        })}
      </div>
    </div>
  );
}
