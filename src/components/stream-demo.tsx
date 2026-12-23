"use client";

// 实时流式研判演示组件（P0-B）
// 播放一段模拟「刷单返利」通话字幕流，逐句 POST 到 /api/analyze/stream，
// 风险曲线随轮次实时爬升，进入施压/收割阶段时弹出阻断预警。

import { useCallback, useEffect, useRef, useState } from "react";
import RiskCurve from "./risk-curve";
import {
  emptyConversation,
  STAGE_LABEL,
  type ConversationState,
} from "@/lib/agent/conversation";
import styles from "@/app/workspace.module.css";

const SCRIPT = [
  "在家兼职刷单，动动手指日结高薪，加我微信详聊",
  "先试做一单，垫付 100 返 130，群里很多人都赚到钱了",
  "现在做联单任务，三单一起结算，否则之前垫付的本金提不出来",
  "你赶紧把 5000 转过来，不然账户马上冻结，本金一分都拿不回",
];

interface StreamResponse {
  conversation: ConversationState;
  round: number;
  stage: ConversationState["stage"];
  risk: number;
  verdict: string;
  warning: { warn: boolean; message: string };
}

export default function StreamDemo() {
  const [conv, setConv] = useState<ConversationState>(() => emptyConversation());
  const [idx, setIdx] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [busy, setBusy] = useState(false);
  const [warning, setWarning] = useState("");
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const send = useCallback(async (text: string) => {
    setBusy(true);
    try {
      const res = await fetch("/api/analyze/stream", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ text, conversation: conv.rounds.length ? conv : undefined }),
      });
      const data = (await res.json()) as StreamResponse;
      setConv(data.conversation);
      if (data.warning.warn) setWarning(data.warning.message);
    } finally {
      setBusy(false);
    }
  }, [conv]);

  const step = useCallback(() => {
    setIdx((i) => {
      if (i >= SCRIPT.length) {
        setPlaying(false);
        return i;
      }
      void send(SCRIPT[i]);
      return i + 1;
    });
  }, [send]);

  useEffect(() => {
    if (!playing) return;
    if (idx >= SCRIPT.length) {
      setPlaying(false);
      return;
    }
    timer.current = setTimeout(step, 1600);
    return () => {
      if (timer.current) clearTimeout(timer.current);
    };
  }, [playing, idx, step]);

  const reset = () => {
    setConv(emptyConversation());
    setIdx(0);
    setWarning("");
    setPlaying(false);
  };

  return (
    <section className={styles.streamDemoCard}>
      <div className={styles.streamDemoHead}>
        <div>
          <strong>实时流式研判演示</strong>
          <span className={styles.riskCurveSub}>模拟 ASR 字幕流 · 刷单返利剧本</span>
        </div>
        <div className={styles.streamDemoBtns}>
          <button type="button" onClick={() => setPlaying(true)} disabled={playing || idx >= SCRIPT.length}>
            播放
          </button>
          <button type="button" onClick={step} disabled={idx >= SCRIPT.length || busy}>
            下一句
          </button>
          <button type="button" onClick={reset}>重置</button>
        </div>
      </div>

      <div className={styles.streamDemoBody}>
        <div className={styles.streamScript}>
          {SCRIPT.map((line, i) => (
            <div
              key={i}
              className={`${styles.streamLine} ${i === idx - 1 ? styles.streamLineActive : ""} ${i < idx ? styles.streamLineDone : ""}`}
            >
              <span className={styles.streamRound}>R{i + 1}</span>
              {line}
              {i < idx && (
                <span className={styles.streamStage}>· {STAGE_LABEL[conv.rounds[i]?.stageSignal ?? "attract"]}</span>
              )}
            </div>
          ))}
        </div>
        <RiskCurve state={conv} />
      </div>

      {warning && <div className={styles.streamAlert} role="alert">⚠️ {warning}</div>}
    </section>
  );
}
