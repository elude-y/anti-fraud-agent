"use client";

import { useChat } from "@ai-sdk/react";
import {
  ArrowClockwise,
  Brain,
  ChartBar,
  ChatCircleDots,
  Cube,
  DownloadSimple,
  Gauge,
  ImageSquare,
  LinkSimple,
  Sparkle,
} from "@phosphor-icons/react";
import { DefaultChatTransport } from "ai";
import { useEffect, useRef, useState, type KeyboardEvent } from "react";
import EvidenceChain from "@/components/evidence-chain/evidence-chain";
import AgentTrace from "@/components/agent-trace/agent-trace";
import RunMetrics from "@/components/run-metrics/run-metrics";
import ResultCard from "@/components/result-card/result-card";
import RiskCurve from "@/components/risk-curve";
import { appendRound, emptyConversation, type ConversationState } from "@/lib/agent/conversation";
import ScreenshotInput from "@/components/screenshot-input";
import StageTimeline from "@/components/stages/stage-timeline";
import { loadStoredAnalysis, saveStoredAnalysis } from "@/lib/analysis-store";
import type {
  AgentTraceStep,
  AnalysisStage,
  AnalysisStreamResult,
  EvidenceNode,
  SafeAgentUIMessage,
  StageStreamData,
  ToolStreamData,
} from "@/lib/contracts";
import type { HistoryRecord } from "@/lib/demo-data";
import styles from "@/app/workspace.module.css";

type Mode = "link" | "message" | "screenshot";
type InspectorTab = "evidence" | "trace" | "metrics";

const transport = new DefaultChatTransport<SafeAgentUIMessage>({
  api: "/api/analyze",
});

const stageIndexes: Partial<Record<AnalysisStage, number>> = {
  normalize: 0,
  rag: 1,
  confidence: 2,
  sandbox: 3,
  synthesis: 4,
  reflection: 5,
  done: 6,
};

const runningLabels: Record<string, string> = {
  rag_search: "检索案例中",
  sandbox_analyze: "沙箱验证中",
  check_ioc: "查询威胁情报",
  capture_screenshot: "补充页面截图",
  reflection: "反思自检中",
};

const samples: Record<Mode, string[]> = {
  link: [
    "https://claim-express.example.cn/refund",
    "https://etc-renew.example.cn/security",
    "https://www.gov.cn/zhengce/",
  ],
  message: [
    "【顺丰速运】您的包裹运输破损，点击链接领取理赔金：http://claim-express.example.cn",
    "【ETC】您的账户已过期失效，请点击链接续约，逾期将停用：https://etc-renew.example.cn",
    "我是平台客服，您的订单异常需要办理退款，请添加客服并提供验证码",
  ],
  screenshot: [],
};

function sourceLabel(source: NonNullable<AnalysisStreamResult["sandboxMeta"]>["source"] | null) {
  if (!source) return "文本研判";
  if (source === "tier0") return "Tier0 离线模板";
  if (source === "urlscan") return "urlscan.io";
  if (source === "urlscan+virustotal") return "urlscan.io + VirusTotal";
  if (source === "lightweight") return "轻量动态检查";
  if (source === "lightweight+virustotal") return "轻量动态检查 + VirusTotal";
  return "VirusTotal + Tier0";
}

function readHistory() {
  try {
    const parsed = JSON.parse(localStorage.getItem("safeagent:history") ?? "[]") as unknown;
    return Array.isArray(parsed) ? parsed as HistoryRecord[] : [];
  } catch {
    return [];
  }
}

function buildReportText(result: AnalysisStreamResult, evidence: EvidenceNode[]): string {
  const lines: string[] = [];
  lines.push("# SafeAgent 研判报告");
  lines.push("");
  lines.push(`- 生成时间：${new Date().toLocaleString("zh-CN")}`);
  lines.push(`- 检测内容：${result.input}`);
  lines.push(`- 检测类型：${result.mode === "link" ? "链接" : "短信"}`);
  lines.push(`- 研判路径：${result.path === "fast" ? "文本与案例研判" : "链接验证"}`);
  lines.push("");
  lines.push("## 结论");
  lines.push(`- 风险等级：${result.verdict}`);
  lines.push(`- 证据充分程度：${(result.confidence * 100).toFixed(0)}%`);
  lines.push(`- 处置建议：${result.suggestion}`);
  lines.push("");
  lines.push("## 研判摘要");
  lines.push(result.summary);
  if (result.decision) lines.push(result.decision.reason);
  if (result.decision?.previousVerdict) lines.push("模型复核前 " + result.decision.previousVerdict + " → " + result.verdict);
  if (result.followUp) lines.push(result.followUp);
  if (result.modelSignal) {
    lines.push(`专用模型信号：${result.modelSignal.mode} / ${result.modelSignal.model}；原始结论 ${result.modelSignal.verdict ?? "无"}；接入融合 ${result.modelSignal.accepted ? "是" : "否"}${result.modelSignal.rejectionReason ? `（${result.modelSignal.rejectionReason}）` : ""}`);
  }
  if (result.metrics?.toolBudget) {
    lines.push(`工具预算：${result.metrics.toolBudget.used}/${result.metrics.toolBudget.limit}；停止原因 ${result.metrics.toolBudget.stopReason ?? "未记录"}`);
  }
  lines.push("");
  lines.push("## 证据链");
  evidence.forEach((node, index) => {
    lines.push(`${index + 1}. ${node.label}`);
    const payload = node.payload;
    if (payload && typeof payload === "object" && "description" in payload && typeof payload.description === "string") {
      lines.push(`   - ${payload.description}`);
    }
  });
  lines.push("");
  if (result.citations?.length) {
    lines.push("## 逐句证据引用");
    result.citations.forEach((claim, index) => {
      const labels = claim.evidenceIds.map((id) => { const index = evidence.findIndex((node) => node.id === id); return index >= 0 ? `E${index + 1} ${evidence[index].label}` : "E? 引用缺失"; }).join("、");
      lines.push(`${index + 1}. ${claim.text}（证据：${labels}；置信度 ${(claim.confidence * 100).toFixed(0)}%）`);
    });
    lines.push("");
  }
  if (result.conflicts?.length) {
    lines.push("## 证据冲突与裁决");
    result.conflicts.forEach((conflict) => {
      lines.push(`- ${conflict.title}：${conflict.left.label}=${conflict.left.conclusion}；${conflict.right.label}=${conflict.right.conclusion}。裁决：${conflict.resolution}`);
    });
    lines.push("");
  }
  if (result.trace?.length) {
    lines.push("## Agent 执行轨迹（可审计摘要）");
    result.trace.forEach((step) => {
      const duration = typeof step.durationMs === "number" ? `${step.durationMs}ms` : "未记录";
      lines.push(`${step.step}. [${step.kind}] ${step.title}：${step.status}；耗时 ${duration}${step.outputSummary ? `；${step.outputSummary}` : ""}`);
    });
    lines.push("");
  }
  lines.push("---");
  lines.push("本报告由 SafeAgent 自动生成，仅供风险提示参考，不构成正式安全认定。");
  return lines.join("\n");
}

export default function AnalysisWorkbench() {
  const [mode, setMode] = useState<Mode>("link");
  const [input, setInput] = useState("");
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const [activeStage, setActiveStage] = useState(-1);
  const [completedStages, setCompletedStages] = useState(0);
  const [skippedStages, setSkippedStages] = useState<number[]>([]);
  const [evidence, setEvidence] = useState<EvidenceNode[]>([]);
  const [result, setResult] = useState<AnalysisStreamResult | null>(null);
  const [activeTool, setActiveTool] = useState("");
  const [error, setError] = useState("");
  const [replayLabel, setReplayLabel] = useState("");
  const [conversation, setConversation] = useState<ConversationState>(() => emptyConversation());
  const persistedRef = useRef(false);
  const [caseSource, setCaseSource] = useState<{ url: string; title: string } | null>(null);
  const [inspectorTab, setInspectorTab] = useState<InspectorTab>("evidence");
  const [liveTrace, setLiveTrace] = useState<AgentTraceStep[]>([]);
  const [focusedEvidenceId, setFocusedEvidenceId] = useState<string | null>(null);

  function resetRunState() {
    setActiveStage(-1);
    setCompletedStages(0);
    setSkippedStages([]);
    setEvidence([]);
    setResult(null);
    setActiveTool("");
    setError("");
    setReplayLabel("");
    persistedRef.current = false;
    setInspectorTab("evidence");
    setLiveTrace([]);
    setFocusedEvidenceId(null);
  }

  function focusEvidence(id: string) {
    setInspectorTab("evidence");
    setFocusedEvidenceId(id);
    window.setTimeout(() => {
      const behavior = window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth";
      document.getElementById(`evidence-${id}`)?.scrollIntoView({ behavior, block: "center" });
      setFocusedEvidenceId(null);
    }, 80);
  }

  function handleInspectorKeyDown(event: KeyboardEvent<HTMLButtonElement>, index: number) {
    const tabs: InspectorTab[] = ["evidence", "trace", "metrics"];
    if (!["ArrowLeft", "ArrowRight", "Home", "End"].includes(event.key)) return;
    event.preventDefault();
    const nextIndex = event.key === "Home"
      ? 0
      : event.key === "End"
        ? tabs.length - 1
        : event.key === "ArrowLeft"
          ? (index - 1 + tabs.length) % tabs.length
          : (index + 1) % tabs.length;
    const nextTab = tabs[nextIndex];
    setInspectorTab(nextTab);
    window.setTimeout(() => document.getElementById(`inspector-tab-${nextTab}`)?.focus(), 0);
  }
  function persistResult(analysis: AnalysisStreamResult) {
    if (persistedRef.current) return;
    persistedRef.current = true;

    const now = new Date();
    const id = `AG-${Date.now().toString().slice(-10)}`;
    const snapshotId = `SNAP-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
    const createdAt = new Intl.DateTimeFormat("zh-CN", {
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      hour12: false,
    }).format(now).replaceAll("/", "-");

    saveStoredAnalysis({
      id: snapshotId,
      input: analysis.input,
      mode: analysis.mode,
      createdAt: now.toISOString(),
      result: analysis,
    });

    const record: HistoryRecord = {
      id,
      input: analysis.input,
      inputType: analysis.mode === "link" ? "链接" : "短信",
      verdict: analysis.verdict,
      confidence: analysis.confidence,
      summary: analysis.summary,
      evidenceCount: analysis.evidenceChain.length,
      createdAt,
      source: sourceLabel(analysis.sandboxMeta?.source ?? null),
      snapshotId,
    };
    localStorage.setItem("safeagent:history", JSON.stringify([record, ...readHistory()].slice(0, 30)));
  }

  function downloadReport() {
    if (!result) return;
    const text = buildReportText(result, evidence);
    const blob = new Blob([text], { type: "text/markdown;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = `SafeAgent-研判报告-${new Date().toISOString().slice(0, 10)}.md`;
    document.body.appendChild(anchor);
    anchor.click();
    document.body.removeChild(anchor);
    URL.revokeObjectURL(url);
  }

  const {
    sendMessage,
    setMessages,
    stop,
    clearError,
    status,
    error: chatError,
  } = useChat<SafeAgentUIMessage>({
    transport,
    onData: (part) => {
      if (part.type === "data-stage") {
        const data = part.data as StageStreamData;
        const index = stageIndexes[data.stage];
        if (typeof index !== "number") return;

        if (data.status === "active") {
          setActiveStage(index);
        } else {
          if (data.status === "skipped") {
            setSkippedStages((current) => current.includes(index) ? current : [...current, index]);
          }
          setCompletedStages((current) => Math.max(current, index + 1));
          setActiveStage(index < 6 ? index + 1 : -1);
        }
        return;
      }

      if (part.type === "data-tool") {
        const data = part.data as ToolStreamData;
        const label = runningLabels[data.tool] ?? "研判中";
        setActiveTool((current) => data.status === "start"
          ? label
          : current === label ? "" : current);
        return;
      }

      if (part.type === "data-evidence") {
        const node = part.data as EvidenceNode;
        setEvidence((current) => current.some((n) => n.id === node.id) ? current.map((item) => item.id === node.id ? node : item) : [...current, node]);
        return;
      }

      if (part.type === "data-trace") {
        const step = part.data as AgentTraceStep;
        setLiveTrace((current) => {
          const index = current.findIndex((item) => item.id === step.id);
          if (index < 0) return [...current, step];
          const next = [...current];
          next[index] = step;
          return next;
        });
        return;
      }

      if (part.type === "data-result") {
        const result = part.data as AnalysisStreamResult;
        setResult(result);
        setEvidence(result.evidenceChain);
        setLiveTrace(result.trace ?? []);
        setCompletedStages(7);
        setActiveStage(-1);
        setActiveTool("");
        persistResult(result);
        setConversation((prev) => {
          const next = appendRound(prev, result.input, result.verdict);
          try {
            window.localStorage.setItem("safeagent-conversation-v1", JSON.stringify(next));
          } catch {
            /* 存储不可用时忽略 */
          }
          return next;
        });
      }
    },
    onError: (caught) => {
      setError(caught.message);
      setActiveStage(-1);
      setActiveTool("");
    },
    onFinish: () => setActiveTool(""),
  });

  const running = status === "submitted" || status === "streaming";
  const displayedError = error || chatError?.message || "";
  const sendMessageRef = useRef(sendMessage);

  useEffect(() => {
    sendMessageRef.current = sendMessage;
  }, [sendMessage]);

  // 恢复会话快照（工作包二 · 会话与关系）：刷新后风险曲线不丢。
  // 放到宏任务里，避免在 effect 体内同步 setState。
  useEffect(() => {
    const timer = window.setTimeout(() => {
      try {
        const raw = window.localStorage.getItem("safeagent-conversation-v1");
        if (!raw) return;
        const parsed = JSON.parse(raw) as ConversationState;
        if (parsed && Array.isArray(parsed.rounds) && parsed.rounds.length) setConversation(parsed);
      } catch {
        /* 快照损坏时忽略 */
      }
    }, 0);
    return () => window.clearTimeout(timer);
  }, []);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      const params = new URLSearchParams(window.location.search);
      const replayId = params.get("replay");
      const query = params.get("input");

      if (replayId) {
        const snapshot = loadStoredAnalysis(replayId);
        if (snapshot) {
          setInput(snapshot.input);
          setMode(snapshot.mode);
          setEvidence(snapshot.result.evidenceChain);
          setResult(snapshot.result);
          setLiveTrace(snapshot.result.trace ?? []);
          setInspectorTab("evidence");
          setCompletedStages(7);
          setSkippedStages(snapshot.result.path === "fast" && snapshot.result.decision?.action !== "reputation" ? [3] : []);
          setReplayLabel(`已载入 ${snapshot.result.verdict} 研判快照`);
          return;
        }
        setError("未找到该研判快照，可能已被浏览器清理。");
      }

      if (query) {
        const nextMode: Mode = query.match(/https?:\/\//i) ? "link" : "message";
        setInput(query);
        setMode(nextMode);
        const source = params.get("source");
        const title = params.get("title");
        if (source || title) {
          setCaseSource({ url: /^https?:\/\//i.test(source ?? "") ? source ?? "" : "", title: title ?? "" });
          window.history.replaceState(null, "", window.location.pathname + window.location.hash);
        }
        if (params.get("autorun") === "1") {
          void sendMessageRef.current({ text: query }, { body: { mode: nextMode } });
        }
      }
    }, 0);

    return () => {
      window.clearTimeout(timer);
    };
  }, []);

  const resetAnalysis = () => {
    void stop();
    clearError();
    setMessages([]);
    resetRunState();
  };

  const runAnalysis = () => {
    const nextInput = input.trim();
    if (!nextInput) {
      setError(`请先输入需要研判的${mode === "link" ? "链接" : mode === "screenshot" ? "截图内容" : "短信内容"}`);
      return;
    }

    clearError();
    resetRunState();
    setMessages([]);
    void sendMessage({ text: nextInput }, { body: { mode: mode === "screenshot" ? "message" : mode } });
  };

  const switchMode = (nextMode: Mode) => {
    setMode(nextMode);
    setInput("");
    setCaseSource(null);
    resetAnalysis();
  };

  return (
    <>
      <div className={styles.analysisTop}>
        <section className={styles.panel}>
          <div className={styles.panelHeader}>
            <div className={styles.panelIconTitle}>
              <span><Sparkle size={21} weight="fill" /></span>
              <h2>提交研判对象</h2>
            </div>
            <div className={styles.modeSwitch} role="tablist" aria-label="研判类型">
              <button className={mode === "link" ? styles.modeActive : ""} type="button" role="tab" aria-selected={mode === "link"} onClick={() => switchMode("link")}>
                <LinkSimple size={16} />链接
              </button>
              <button className={mode === "message" ? styles.modeActive : ""} type="button" role="tab" aria-selected={mode === "message"} onClick={() => switchMode("message")}>
                <ChatCircleDots size={16} />短信
              </button>
              <button className={mode === "screenshot" ? styles.modeActive : ""} type="button" role="tab" aria-selected={mode === "screenshot"} onClick={() => switchMode("screenshot")}>
                <ImageSquare size={16} />截图 / 二维码
              </button>
            </div>
          </div>

          <div className={styles.inputPanel}>
            <div className={styles.inputArea}>
              <textarea
                ref={inputRef}
                value={input}
                maxLength={500}
                aria-label={mode === "link" ? "输入可疑链接" : mode === "screenshot" ? "截图识别文本" : "输入可疑短信"}
                aria-invalid={Boolean(displayedError)}
                aria-describedby={displayedError ? "analysis-input-error" : undefined}
                placeholder={mode === "link" ? "粘贴需要研判的链接，例如：https://example.com" : mode === "screenshot" ? "上传截图后自动识别文字，可手动补充或修改" : "粘贴完整短信内容，保留发送方、话术和链接信息"}
                onChange={(event) => { setInput(event.target.value); setError(""); }}
                disabled={running}
                onKeyDown={(event) => {
                  if ((event.ctrlKey || event.metaKey) && event.key === "Enter") runAnalysis();
                }}
              />
              <span className={styles.charCount}>{input.length}/500</span>
            </div>
            {mode !== "link" && <ScreenshotInput disabled={running} onText={(text) => { setInput(text); setError(""); setCaseSource(null); }} />}
            {displayedError && <p className={styles.inputError} id="analysis-input-error" role="alert">{displayedError}</p>}
            {caseSource && (
              <div className={styles.caseSource} role="note">
                <span className={styles.caseSourceLabel}>来自案例</span>
                <span className={styles.caseSourceTitle}>{caseSource.title}</span>
                {caseSource.url && (
                  <a className={styles.caseSourceLink} href={caseSource.url} target="_blank" rel="noopener">
                    查看原文
                  </a>
                )}
              </div>
            )}
            {replayLabel && <p className={styles.replayNotice} role="status">{replayLabel}</p>}
            <div className={styles.sampleRow}>
              {samples[mode].map((sample, index) => (
                <button type="button" key={sample} disabled={running} onClick={() => { setInput(sample); setError(""); }}>
                  示例 {index + 1}
                </button>
              ))}
            </div>
            <div className={styles.runRow}>
              <button className={styles.primaryButton} type="button" disabled={running} aria-busy={running} onClick={runAnalysis}>
                {running
                  ? <><ArrowClockwise size={17} className={styles.spinning} />{activeTool || "研判进行中"}</>
                  : <><Sparkle size={17} weight="fill" />启动智能研判</>}
              </button>
            </div>
          </div>
        </section>

        <aside className={styles.panel}>
          <div className={styles.panelHeader}>
            <div className={styles.panelIconTitle}>
              <span><Gauge size={21} /></span>
              <h2>研判阶段</h2>
            </div>
            <span className={styles.softBadge}>{completedStages}/7</span>
          </div>
          <StageTimeline activeStage={activeStage} completedStages={completedStages} skippedStages={skippedStages} />
        </aside>
      </div>

      <div className={styles.resultsGrid}>
        <section className={`${styles.panel} ${styles.analysisDetail}`}>
          <div className={styles.panelHeader}>
            <div className={styles.panelIconTitle}>
              <span><Cube size={21} /></span>
              <h2>Agent 研判详情</h2>
            </div>
            {evidence.length > 0 && (
              <div className={styles.panelHeaderActions}>
                <button className={styles.textButton} type="button" onClick={resetAnalysis}>
                  <ArrowClockwise size={15} />重新研判
                </button>
              </div>
            )}
          </div>
          <div className={styles.inspectorTabs} role="tablist" aria-label="研判详情视图">
            <button
              id="inspector-tab-evidence"
              type="button"
              role="tab"
              aria-selected={inspectorTab === "evidence"}
              aria-controls="inspector-panel"
              tabIndex={inspectorTab === "evidence" ? 0 : -1}
              className={inspectorTab === "evidence" ? styles.inspectorTabActive : ""}
              onClick={() => setInspectorTab("evidence")}
              onKeyDown={(event) => handleInspectorKeyDown(event, 0)}
            >
              <Cube size={15} />证据链
            </button>
            <button
              id="inspector-tab-trace"
              type="button"
              role="tab"
              aria-selected={inspectorTab === "trace"}
              aria-controls="inspector-panel"
              tabIndex={inspectorTab === "trace" ? 0 : -1}
              className={inspectorTab === "trace" ? styles.inspectorTabActive : ""}
              onClick={() => setInspectorTab("trace")}
              onKeyDown={(event) => handleInspectorKeyDown(event, 1)}
            >
              <Brain size={15} />Agent 轨迹
            </button>
            <button
              id="inspector-tab-metrics"
              type="button"
              role="tab"
              aria-selected={inspectorTab === "metrics"}
              aria-controls="inspector-panel"
              tabIndex={inspectorTab === "metrics" ? 0 : -1}
              className={inspectorTab === "metrics" ? styles.inspectorTabActive : ""}
              onClick={() => setInspectorTab("metrics")}
              onKeyDown={(event) => handleInspectorKeyDown(event, 2)}
            >
              <ChartBar size={15} />运行指标
            </button>
          </div>
          <div
            id="inspector-panel"
            role="tabpanel"
            aria-labelledby={`inspector-tab-${inspectorTab}`}
            className={styles.inspectorPanel}
          >
            {inspectorTab === "evidence" && (
              <EvidenceChain
                evidence={evidence}
                conflicts={result?.conflicts}
                focusEvidenceId={focusedEvidenceId}
                onEvidenceFocus={focusEvidence}
              />
            )}
            {inspectorTab === "trace" && <AgentTrace trace={result?.trace?.length ? result.trace : liveTrace} />}
            {inspectorTab === "metrics" && <RunMetrics result={result} />}
          </div>
        </section>
        <aside className={styles.panel + " " + styles.analysisConclusion}>
          <div className={styles.panelHeader}>
            <div className={styles.panelIconTitle}>
              <span><Sparkle size={21} /></span>
              <h2>研判结论</h2>
            </div>
            {result && (
              <button className={styles.textButton} type="button" onClick={downloadReport}>
                <DownloadSimple size={15} />下载报告
              </button>
            )}
          </div>
          <RiskCurve state={conversation} />
<ResultCard result={result} onCitationClick={focusEvidence} />
          {result?.followUp && (
            <div className={styles.followUp}>
              <p>{result.followUp}</p>
              <button type="button" className={styles.textButton} disabled={running} onClick={() => {
                setInput(result.input);
                inputRef.current?.focus();
              }}>补充内容后重新研判</button>
            </div>
          )}
        </aside>
      </div>
    </>
  );
}