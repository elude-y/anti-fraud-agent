// src/lib/agent/conversation.ts —— 会话级风险状态机（工作包二 · 方向 A）
//
// 把研判对象从「单条消息」扩展为「一段对话」：
//   - 五阶段剧本：引流 attract → 建信任 trust → 施压 pressure → 收割 harvest → 中止 aborted
//   - 风险累积：R_t = clamp( max(R_{t-1} * decay, stageRisk(s_t)), 0, 1 )
//   - 阶段只进不退（诈骗剧本不会自己退回），只有 aborted 表示用户主动中止
//   - 达到保形校准阈值才触发强预警（与单轮研判共用同一套阈值）

import type { RiskLevel } from "@/lib/contracts";
import { DEFAULT_CALIBRATION } from "./calibration";

export type Stage = "attract" | "trust" | "pressure" | "harvest" | "aborted";

/** 各阶段的基础风险分（文档给定） */
export const STAGE_RISK: Record<Stage, number> = {
  attract: 0.2,
  trust: 0.3,
  pressure: 0.7,
  harvest: 0.95,
  aborted: 0,
};

/** 无风险信号时的衰减系数 */
export const DECAY = 0.98;

const STAGE_ORDER: Record<Stage, number> = {
  attract: 0,
  trust: 1,
  pressure: 2,
  harvest: 3,
  aborted: 4,
};

export const STAGE_LABEL: Record<Stage, string> = {
  attract: "引流",
  trust: "建信任",
  pressure: "施压",
  harvest: "收割",
  aborted: "中止",
};

export interface RoundAnalysis {
  round: number;
  input: string;
  singleVerdict: RiskLevel; // 复用现有单次研判结论
  stageSignal: Stage; // 本轮阶段识别输出
  risk: number; // 本轮累积风险分
  at: number;
}

export interface ConversationState {
  id: string;
  rounds: RoundAnalysis[];
  stage: Stage;
  riskCurve: Array<{ round: number; stage: Stage; risk: number }>;
  updatedAt: number;
}

export interface StageSignals {
  verdict?: RiskLevel;
  ruleScore?: number;
  intentScore?: number;
  ragRisk?: boolean;
}

const ABORT_RE = /(不转了|不玩了|报警|举报|挂断|挂了电话|挂掉电话|不再联系|拉黑|退出了|取消了|算了)/;
const HARVEST_RE =
  /(已经?转(?:账|了|过去)|转账了|转了(?:钱|过去)|已经把.{0,10}转|已汇款|已经?支付|付款成功|已经?提供|发了?验证码|验证码.{0,6}发|填了(?:银行卡|验证码)|已经?充值|已经?垫付|交付了现金|已经?取现)/;
const PRESSURE_RE = /(限时|24小时|48小时|否则|冻结|停用|逾期|最后|威胁|起诉|立案|影响征信|马上|立即|如果不|后果|转账|汇款|打款|验证码|密码|共享屏幕|银行卡号|安全账户|保证金|解冻|充值|刷流水|垫付|取现)/;
const TRUST_RE = /(提现到账|收益|老师|指导|放心|返现|佣金|稳赚|内部|包赔|已经赚|回款|相信|专业)/;
const ATTRACT_RE = /(加微信|加QQ|私聊|兼职|刷单|约会|交友|中奖|免费领|领取|内部渠道|进群|扫码|下载APP)/;

/**
 * 阶段识别：只看文本特征，输出枚举（不生成自由文本）。
 * 特征优先级：中止 > 收割 > 施压 > 建信任 > 引流
 */
export function detectStage(text: string, signals: StageSignals = {}): Stage {
  const t = text ?? "";
  if (ABORT_RE.test(t)) return "aborted";
  if (HARVEST_RE.test(t)) return "harvest";
  if (PRESSURE_RE.test(t)) return "pressure";

  // 单轮研判结论作为辅助信号：已确认风险（诈骗/高危）时至少进入「施压」；
  // 「可疑」只算弱信号，继续看文本特征，避免把刚引流的第一轮直接判成施压
  const verdict = signals.verdict;
  if (verdict === "诈骗" || verdict === "高危") return "pressure";

  if (TRUST_RE.test(t)) return "trust";
  if (ATTRACT_RE.test(t)) return "attract";

  // 规则/意图信号强但没有显式关键词 → 归入施压；否则默认引流（首次接触）
  if ((signals.ruleScore ?? 0) >= 0.3 || (signals.intentScore ?? 0) >= 0.5) return "pressure";
  if (signals.ragRisk) return "trust";
  return "attract";
}

/** 阶段只进不退；进度型阶段到 aborted 之后保持 aborted */
export function advanceStage(previous: Stage | null, signal: Stage): Stage {
  if (!previous) return signal;
  if (previous === "aborted") return "aborted";
  if (signal === "aborted") return "aborted";
  return STAGE_ORDER[signal] > STAGE_ORDER[previous] ? signal : previous;
}

export function clamp01(v: number): number {
  return Math.min(1, Math.max(0, v));
}

/** 风险累积：R_t = clamp( max(R_{t-1} * decay, stageRisk(s_t)), 0, 1 ) */
export function accumulateRisk(previousRisk: number, stage: Stage): number {
  return clamp01(Math.max(previousRisk * DECAY, STAGE_RISK[stage]));
}

export function newConversation(id?: string): ConversationState {
  return {
    id: id ?? `conv-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`,
    rounds: [],
    stage: "attract",
    riskCurve: [],
    updatedAt: Date.now(),
  };
}

/**
 * 确定性的空会话：用于组件初始状态。
 * 不调用 Date.now / Math.random，否则 Next.js 预渲染会报
 * 「unstable value Date.now() in a Client Component」。
 */
export function emptyConversation(): ConversationState {
  return {
    id: "conv-local",
    rounds: [],
    stage: "attract",
    riskCurve: [],
    updatedAt: 0,
  };
}

/** 追加一轮：更新阶段、风险分与风险曲线 */
export function appendRound(
  state: ConversationState,
  input: string,
  singleVerdict: RiskLevel,
  signals: StageSignals = {},
): ConversationState {
  const round = state.rounds.length + 1;
  const stageSignal = detectStage(input, { ...signals, verdict: singleVerdict });
  const stage = advanceStage(state.rounds.length ? state.stage : null, stageSignal);
  const previousRisk = state.rounds.length ? state.rounds[state.rounds.length - 1].risk : 0;
  // 中止时风险不再衰减：验收要求「风险曲线单调不减」，用户中止后保持当前风险分，
  // 由前端标注「已中止」，而不是把历史风险抹掉。
  const risk = stage === "aborted" ? previousRisk : accumulateRisk(previousRisk, stage);

  const rounds: RoundAnalysis[] = [
    ...state.rounds,
    { round, input, singleVerdict, stageSignal, risk, at: Date.now() },
  ];

  return {
    ...state,
    rounds,
    stage,
    riskCurve: rounds.map((r) => ({ round: r.round, stage: r.stageSignal, risk: r.risk })),
    updatedAt: Date.now(),
  };
}

export interface ConversationWarning {
  warn: boolean;
  stage: Stage;
  risk: number;
  /** 强预警触发时给出的提示语 */
  message: string;
}

/**
 * 强预警判定：沿用现有保形校准阈值（DEFAULT_CALIBRATION.riskThreshold）。
 * 风险分达到阈值即预警 —— 典型情况下在「施压」阶段（0.70）就会触发，
 * 早于「收割」阶段（0.95），这就是「在你转账前打断」的依据。
 */
export function checkConversationWarning(state: ConversationState): ConversationWarning {
  const risk = state.rounds.length ? state.rounds[state.rounds.length - 1].risk : 0;
  const threshold = DEFAULT_CALIBRATION.riskThreshold;
  const warn = state.stage !== "aborted" && risk >= threshold && state.rounds.length >= 2;
  return {
    warn,
    stage: state.stage,
    risk,
    message: warn
      ? `对话已进入「${STAGE_LABEL[state.stage]}」阶段（风险分 ${(risk * 100).toFixed(0)}%），立即停止转账与信息提供。`
      : "",
  };
}

/** 风险曲线是否单调不减且每步衰减不超过 decay（验收自检用） */
export function isCurveMonotonic(state: ConversationState): { ok: boolean; violations: string[] } {
  const violations: string[] = [];
  for (let i = 1; i < state.rounds.length; i++) {
    const prev = state.rounds[i - 1];
    const cur = state.rounds[i];
    if (cur.risk + 1e-9 < prev.risk) {
      violations.push(`第 ${i + 1} 轮风险下降：${prev.risk.toFixed(3)} → ${cur.risk.toFixed(3)}`);
    }
    if (cur.risk > Math.max(prev.risk + 1, 1)) violations.push(`第 ${i + 1} 轮风险跃升异常`);
  }
  return { ok: violations.length === 0, violations };
}
