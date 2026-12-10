"use client";

// 洞察页 · 反馈待复核列表（方向三）
import { useCallback, useEffect, useState } from "react";
import { ArrowClockwise, Trash } from "@phosphor-icons/react";
import styles from "@/app/workspace.module.css";
import {
  clearFeedback,
  FEEDBACK_LABELS,
  feedbackStats,
  loadFeedback,
  markReviewed,
  type FeedbackRecord,
} from "@/lib/feedback-store";

export default function FeedbackPool() {
  const [records, setRecords] = useState<FeedbackRecord[]>([]);

  const refresh = useCallback(() => setRecords(loadFeedback()), []);

  useEffect(() => {
    // localStorage 只能在客户端读取：放到宏任务里同步，避免在 effect 体内同步 setState
    const timer = window.setTimeout(refresh, 0);
    const handler = () => refresh();
    window.addEventListener("safeagent:feedback-updated", handler);
    window.addEventListener("storage", handler);
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener("safeagent:feedback-updated", handler);
      window.removeEventListener("storage", handler);
    };
  }, [refresh]);

  const stats = feedbackStats(records);

  return (
    <section className={styles.panel} aria-label="反馈待复核">
      <div className={styles.panelHeader}>
        <div className={styles.panelIconTitle}>
          <span>
            <ArrowClockwise size={21} />
          </span>
          <div>
            <h2>反馈待复核（badcase 池）</h2>
            <p>来自研判结果卡的反馈，保存在本机浏览器</p>
          </div>
        </div>
        <span className={styles.softBadge}>{stats.pending} 条待复核</span>
      </div>

      <div className={styles.evalNote}>
        共 {stats.total} 条反馈：判断正确 {stats.correct} · 疑似误报 {stats.falsePositive} · 疑似漏报{" "}
        {stats.falseNegative} · 补充证据 {stats.extraEvidence}
        {stats.userAccuracy === null
          ? "（有效标注不足 20 条，不展示用户反馈准确率，避免用极少样本得出口径）"
          : `（用户口径准确率 ${(stats.userAccuracy * 100).toFixed(1)}%）`}
      </div>

      {records.length === 0 ? (
        <p className={styles.evalNote}>暂无反馈。在「智能研判」的结果卡下点击任意反馈按钮即可记录。</p>
      ) : (
        <div className={styles.feedbackList} style={{ marginTop: 10 }}>
          {records.map((record) => (
            <div className={styles.feedbackItem} key={record.id}>
              <div className={styles.feedbackItemHead}>
                <span className={styles.feedbackTag}>{FEEDBACK_LABELS[record.kind]}</span>
                <span>判定：{record.verdict}</span>
                <span>置信度 {(record.confidence * 100).toFixed(0)}%</span>
                <span>{new Date(record.createdAt).toLocaleString("zh-CN")}</span>
                {record.reviewed ? (
                  <span>已复核</span>
                ) : (
                  <button
                    type="button"
                    className={styles.feedbackButton}
                    onClick={() => {
                      markReviewed(record.id);
                      refresh();
                    }}
                  >
                    标记已复核
                  </button>
                )}
              </div>
              <p className={styles.feedbackInput}>{record.input || "（无输入记录）"}</p>
            </div>
          ))}
        </div>
      )}

      {records.length > 0 && (
        <button
          type="button"
          className={styles.feedbackButton}
          style={{ marginTop: 10 }}
          onClick={() => {
            clearFeedback();
            refresh();
          }}
        >
          <Trash size={14} /> 清空反馈
        </button>
      )}
    </section>
  );
}
