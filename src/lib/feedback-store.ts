// src/lib/feedback-store.ts —— 研判反馈与 badcase 池（localStorage 持久化）
//
// 方向三要求：反馈可保存、刷新恢复、进入待复核列表；无反馈时不显示任何「准确率」。

export type FeedbackKind = "correct" | "false-positive" | "false-negative" | "extra-evidence";

export interface FeedbackRecord {
  id: string;
  kind: FeedbackKind;
  input: string;
  verdict: string;
  confidence: number;
  note?: string;
  createdAt: number;
  reviewed: boolean;
}

const STORAGE_KEY = "safeagent-feedback-v1";
const MAX_RECORDS = 200;

export const FEEDBACK_LABELS: Record<FeedbackKind, string> = {
  correct: "判断正确",
  "false-positive": "疑似误报",
  "false-negative": "疑似漏报",
  "extra-evidence": "补充证据",
};

export const FEEDBACK_KINDS: FeedbackKind[] = [
  "correct",
  "false-positive",
  "false-negative",
  "extra-evidence",
];

function isBrowser(): boolean {
  return typeof window !== "undefined" && typeof window.localStorage !== "undefined";
}

export function loadFeedback(): FeedbackRecord[] {
  if (!isBrowser()) return [];
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return [];
    return parsed.filter((item): item is FeedbackRecord => {
      if (!item || typeof item !== "object") return false;
      const record = item as FeedbackRecord;
      return typeof record.id === "string" && typeof record.input === "string" && FEEDBACK_KINDS.includes(record.kind);
    });
  } catch {
    return [];
  }
}

export function saveFeedback(record: Omit<FeedbackRecord, "id" | "createdAt" | "reviewed">): FeedbackRecord {
  const full: FeedbackRecord = {
    ...record,
    id: `fb-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
    createdAt: Date.now(),
    reviewed: false,
  };
  const next = [full, ...loadFeedback()].slice(0, MAX_RECORDS);
  if (isBrowser()) {
    try {
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
      window.dispatchEvent(new CustomEvent("safeagent:feedback-updated"));
    } catch {
      // localStorage 写满或被禁用时静默失败，不影响主流程
    }
  }
  return full;
}

export function markReviewed(id: string): void {
  const next = loadFeedback().map((item) => (item.id === id ? { ...item, reviewed: true } : item));
  if (isBrowser()) {
    try {
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
      window.dispatchEvent(new CustomEvent("safeagent:feedback-updated"));
    } catch {
      /* 同上 */
    }
  }
}

export function clearFeedback(): void {
  if (!isBrowser()) return;
  try {
    window.localStorage.removeItem(STORAGE_KEY);
    window.dispatchEvent(new CustomEvent("safeagent:feedback-updated"));
  } catch {
    /* 同上 */
  }
}

/**
 * 反馈统计：只统计「用户明确判定」的样本。
 * 注意：样本量低于 20 时调用方不应展示准确率类指标（防止用几条反馈造出虚假准确率）。
 */
export function feedbackStats(records: FeedbackRecord[]) {
  const total = records.length;
  const correct = records.filter((r) => r.kind === "correct").length;
  const falsePositive = records.filter((r) => r.kind === "false-positive").length;
  const falseNegative = records.filter((r) => r.kind === "false-negative").length;
  const extraEvidence = records.filter((r) => r.kind === "extra-evidence").length;
  const pending = records.filter((r) => !r.reviewed).length;
  const labeled = correct + falsePositive + falseNegative;
  return {
    total,
    correct,
    falsePositive,
    falseNegative,
    extraEvidence,
    pending,
    labeled,
    // 低于 20 条不展示比例，避免用极少样本得出「准确率」
    userAccuracy: labeled >= 20 ? Number((correct / labeled).toFixed(4)) : null,
  };
}
