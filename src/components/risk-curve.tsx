"use client";

// 风险曲线组件（工作包二 · 方向 A 前端）
// 把多轮对话的累积风险画成折线，并标出各轮所处阶段，用于「在你转账前打断」

import styles from "@/app/workspace.module.css";
import {
  STAGE_LABEL,
  type ConversationState,
  checkConversationWarning,
} from "@/lib/agent/conversation";
import { DEFAULT_CALIBRATION } from "@/lib/agent/calibration";

interface RiskCurveProps {
  state: ConversationState;
}

const STAGE_COLOR: Record<string, string> = {
  attract: "#7ba7d4",
  trust: "#5b8fc4",
  pressure: "#d9a032",
  harvest: "#c0392b",
  aborted: "#7f8c8d",
};

const W = 520;
const H = 150;
const PAD_L = 34;
const PAD_R = 16;
const PAD_T = 16;
const PAD_B = 26;

export default function RiskCurve({ state }: RiskCurveProps) {
  const rounds = state.rounds;
  const warning = checkConversationWarning(state);

  if (rounds.length === 0) return null;

  const innerW = W - PAD_L - PAD_R;
  const innerH = H - PAD_T - PAD_B;
  const n = Math.max(2, rounds.length);

  const px = (i: number) => PAD_L + (rounds.length === 1 ? innerW / 2 : (i / (n - 1)) * innerW);
  const py = (risk: number) => PAD_T + (1 - risk) * innerH;

  const points = rounds.map((r, i) => `${px(i)},${py(r.risk)}`).join(" ");
  const thresholdY = py(DEFAULT_CALIBRATION.riskThreshold);

  return (
    <section className={styles.riskCurveCard} aria-label="会话风险曲线">
      <div className={styles.riskCurveHead}>
        <div>
          <strong>会话风险曲线</strong>
          <span className={styles.riskCurveSub}>
            共 {rounds.length} 轮 · 当前阶段「{STAGE_LABEL[state.stage]}」· 风险分{" "}
            {(rounds[rounds.length - 1].risk * 100).toFixed(0)}%
          </span>
        </div>
        {warning.warn ? (
          <span className={styles.riskCurveWarn}>{warning.message}</span>
        ) : (
          <span className={styles.riskCurveOk}>未达预警阈值</span>
        )}
      </div>

      <svg viewBox={`0 0 ${W} ${H}`} className={styles.riskCurveSvg} role="img" aria-label="风险随轮次变化折线">
        {/* 0 / 0.5 / 1 参考线 */}
        {[0, 0.5, 1].map((v) => (
          <g key={v}>
            <line x1={PAD_L} y1={py(v)} x2={W - PAD_R} y2={py(v)} stroke="#e3ecf5" strokeWidth="1" />
            <text x={8} y={py(v) + 3} fontSize="9" fill="#8a9bad">
              {(v * 100).toFixed(0)}
            </text>
          </g>
        ))}
        {/* 校准阈值线 */}
        <line
          x1={PAD_L}
          y1={thresholdY}
          x2={W - PAD_R}
          y2={thresholdY}
          stroke="#d9a032"
          strokeWidth="1"
          strokeDasharray="4 3"
        />
        <text x={W - PAD_R - 4} y={thresholdY - 4} fontSize="8" fill="#b07d1e" textAnchor="end">
          预警阈值
        </text>

        <polyline
          points={points}
          fill="none"
          stroke="#3f6ea8"
          strokeWidth="2"
          strokeLinejoin="round"
          strokeLinecap="round"
          vectorEffect="non-scaling-stroke"
        />

        {rounds.map((r, i) => (
          <g key={r.round}>
            <circle
              cx={px(i)}
              cy={py(r.risk)}
              r={4}
              fill={STAGE_COLOR[r.stageSignal] ?? "#3f6ea8"}
              stroke="#fff"
              strokeWidth="1.5"
            />
            <text x={px(i)} y={H - 8} fontSize="8.5" fill="#6d8098" textAnchor="middle">
              R{r.round}
            </text>
            <text x={px(i)} y={py(r.risk) - 9} fontSize="8.5" fill="#5d7188" textAnchor="middle">
              {STAGE_LABEL[r.stageSignal]}
            </text>
          </g>
        ))}
      </svg>
    </section>
  );
}
