"use client";

import {
  ArrowClockwise,
  ArrowRight,
  ArrowsOut,
  Brain,
  CheckCircle,
  Code,
  Cube,
  Fingerprint,
  Gauge,
  GlobeHemisphereEast,
  ImageSquare,
  LinkSimple,
  MagnifyingGlass,
  ShieldCheck,
  ShieldWarning,
  WarningCircle,
  X,
} from "@phosphor-icons/react";
import { motion, useReducedMotion } from "framer-motion";
import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import type { EvidenceConflict, EvidenceNode, SandboxEvidencePayload } from "@/lib/contracts";
import {
  buildAttackChain,
  buildRiskSignals,
  isSimulatedScreenshot,
  type RiskSignalId,
  type RiskTone,
} from "@/lib/risk-explanation";
import styles from "./evidence-chain.module.css";

const nodeIcons = {
  input: Fingerprint,
  rag: MagnifyingGlass,
  confidence: Gauge,
  sandbox: Cube,
  repair: ArrowClockwise,
  model_signal: Brain,
  synthesis: Brain,
  reflection: ShieldCheck,
  conclusion: ShieldCheck,
};

const providerLabels = {
  used: "已使用",
  "not-configured": "未配置",
  skipped: "已跳过",
  failed: "调用失败",
};

const signalIcons: Record<RiskSignalId, typeof WarningCircle> = {
  fields: Fingerprint,
  redirect: LinkSimple,
  scripts: Code,
  ioc: GlobeHemisphereEast,
};

const toneClasses: Record<RiskTone, string> = {
  critical: styles.toneCritical,
  high: styles.toneHigh,
  medium: styles.toneMedium,
  safe: styles.toneSafe,
  neutral: styles.toneNeutral,
};

function isSandboxPayload(payload: unknown): payload is SandboxEvidencePayload {
  if (!payload || typeof payload !== "object") return false;
  return "sandbox" in payload && "sandboxMeta" in payload;
}

interface VisualView {
  brandImpersonation: string | null;
  solicitsSensitive: boolean;
  pressureTactics: boolean;
  summary: string;
}

/** 从沙箱 raw.visualAnalysis 提取视觉研判结果（未配置 VLM 时为 null） */
function visualFromSandbox(sandbox: SandboxEvidencePayload["sandbox"]): VisualView | null {
  const raw = sandbox.raw;
  if (!raw || typeof raw !== "object") return null;
  const visual = (raw as Record<string, unknown>).visualAnalysis;
  if (!visual || typeof visual !== "object") return null;
  const o = visual as Record<string, unknown>;
  return {
    brandImpersonation: typeof o.brandImpersonation === "string" ? o.brandImpersonation : null,
    solicitsSensitive: Boolean(o.solicitsSensitive),
    pressureTactics: Boolean(o.pressureTactics),
    summary: typeof o.summary === "string" ? o.summary : "",
  };
}

function payloadView(node: EvidenceNode) {
  if (!node.payload || typeof node.payload !== "object") {
    return { description: "已记录该阶段的结构化证据。", tags: [] as string[] };
  }

  const payload = node.payload as Record<string, unknown>;
  return {
    description: String(payload.description ?? "已记录该阶段的结构化证据。"),
    tags: Array.isArray(payload.tags) ? payload.tags.map(String) : [],
  };
}

function riskIcon(node: EvidenceNode) {
  if (node.type === "conclusion") return ShieldCheck;
  return nodeIcons[node.type];
}

interface EvidenceChainProps {
  evidence: EvidenceNode[];
  conflicts?: EvidenceConflict[];
  focusEvidenceId?: string | null;
  onEvidenceFocus?: (id: string) => void;
}

export default function EvidenceChain({ evidence, conflicts, focusEvidenceId, onEvidenceFocus }: EvidenceChainProps) {
  const reduceMotion = useReducedMotion();
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [readyScreenshots, setReadyScreenshots] = useState<Set<string>>(() => new Set());
  const [failedScreenshots, setFailedScreenshots] = useState<Set<string>>(() => new Set());

  useEffect(() => {
    if (!previewUrl) return;
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key === "Escape") setPreviewUrl(null);
    };
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    window.addEventListener("keydown", closeOnEscape);
    return () => {
      document.body.style.overflow = previousOverflow;
      window.removeEventListener("keydown", closeOnEscape);
    };
  }, [previewUrl]);

  useEffect(() => {
    if (!focusEvidenceId) return;
    const target = document.getElementById(`evidence-${focusEvidenceId}`);
    if (!target) return;
    target.focus({ preventScroll: true });
    const behavior = window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth";
    target.scrollIntoView({ behavior, block: "center" });
  }, [focusEvidenceId]);
  if (!evidence.length) {
    return (
      <div className={styles.empty}>
        <div>
          <span className={styles.emptyIcon}><Fingerprint size={34} weight="duotone" /></span>
          <h3>等待生成证据链</h3>
        </div>
      </div>
    );
  }

  const labelOf = (id: string) => evidence.find((node) => node.id === id)?.label ?? id;

  return (
    <div className={styles.list} aria-label="研判证据链">
      {conflicts?.length ? (
        <section className={styles.conflictCard} aria-label="证据冲突与裁决">
          <div className={styles.conflictHeading}>
            <span><ShieldWarning size={18} weight="fill" />证据存在分歧</span>
            <small>冲突不会被简单取最高分，下面说明最终裁定依据</small>
          </div>
          {conflicts.map((conflict) => (
            <article className={styles.conflictItem} id={`conflict-${conflict.id}`} key={conflict.id}>
              <h3>{conflict.title}</h3>
              <p>{conflict.summary}</p>
              <div className={styles.conflictSides}>
                <div className={styles.conflictSide}>
                  <span>安全侧信号</span>
                  <strong>{conflict.left.conclusion}</strong>
                  <p>{conflict.left.label}</p>
                  <div className={styles.conflictEvidence}>
                    {conflict.left.evidenceIds.map((id) => (
                      <button type="button" key={id} onClick={() => onEvidenceFocus?.(id)}>{labelOf(id)}</button>
                    ))}
                  </div>
                </div>
                <div className={styles.conflictDivider}>VS</div>
                <div className={styles.conflictSide}>
                  <span>风险侧信号</span>
                  <strong>{conflict.right.conclusion}</strong>
                  <p>{conflict.right.label}</p>
                  <div className={styles.conflictEvidence}>
                    {conflict.right.evidenceIds.map((id) => (
                      <button type="button" key={id} onClick={() => onEvidenceFocus?.(id)}>{labelOf(id)}</button>
                    ))}
                  </div>
                </div>
              </div>
              <div className={styles.conflictResolution}>
                <strong>最终裁定</strong>
                <p>{conflict.resolution}</p>
              </div>
            </article>
          ))}
        </section>
      ) : null}      {evidence.map((node, index) => {
        const Icon = riskIcon(node);
        const view = payloadView(node);
        const sandboxPayload = isSandboxPayload(node.payload) ? node.payload : null;
        const template = sandboxPayload?.sandboxMeta.source === "tier0"
          || sandboxPayload?.sandboxMeta.source === "virustotal+tier0";
        const riskSignals = sandboxPayload ? buildRiskSignals(sandboxPayload.sandbox) : [];
        const attackChain = sandboxPayload ? buildAttackChain(sandboxPayload.sandbox) : [];
        const detectedSignalCount = riskSignals.filter((signal) => signal.active).length;
        const sandboxDangerous = sandboxPayload ? sandboxPayload.sandbox.verdict !== "安全" : false;
        const simulatedScreenshot = sandboxPayload ? isSimulatedScreenshot(sandboxPayload.sandbox) : false;
        const screenshotUrl = sandboxPayload && !simulatedScreenshot ? sandboxPayload.sandbox.screenshotUrl : undefined;
        const screenshotReady = Boolean(screenshotUrl && readyScreenshots.has(screenshotUrl));
        const screenshotFailed = Boolean(screenshotUrl && failedScreenshots.has(screenshotUrl));
        const visual = sandboxPayload ? visualFromSandbox(sandboxPayload.sandbox) : null;
        // 交叉验证：视觉「索取敏感信息/仿冒品牌」应与 DOM 敏感字段或异常行为一致，不一致标存疑
        const visualSuspect = Boolean(visual && sandboxPayload && (
          (visual.solicitsSensitive && sandboxPayload.sandbox.formFields.length === 0)
          || (visual.brandImpersonation && sandboxPayload.sandbox.formFields.length === 0 && sandboxPayload.sandbox.jsBehaviors.length === 0)
        ));

        return (
          <motion.article
            id={`evidence-${node.id}`}
            tabIndex={-1}
            className={`${styles.node} ${node.type === "conclusion" ? styles.conclusion : ""} ${focusEvidenceId === node.id ? styles.nodeFocused : ""}`}
            key={node.id}
            initial={reduceMotion ? false : { opacity: 0, y: 12 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: reduceMotion ? 0 : 0.28, delay: reduceMotion ? 0 : Math.min(index * 0.025, 0.14) }}
          >
            <span className={styles.nodeIcon}><Icon size={22} weight="duotone" /></span>
            <div className={styles.nodeBody}>
              <div className={styles.nodeHeader}>
                <div>
                  <span className={styles.nodeType}>E{index + 1} · {node.type.toUpperCase()}</span>
                  <strong>{node.label}</strong>
                </div>
                <time>{new Date(node.ts).toLocaleTimeString("zh-CN", { hour12: false })}</time>
              </div>
              <p>{view.description}</p>
              {view.tags.length > 0 && (
                <div className={styles.chips}>
                  {view.tags.map((tag, tagIndex) => <span key={`${tag}-${tagIndex}`}>{tag}</span>)}
                </div>
              )}

              {sandboxPayload && (
                <div className={styles.sandboxDetail}>
                  {template && <p className={styles.muted}>以下页面行为、表单和跳转为模板示例。在线信誉查询状态见数据来源。</p>}
                  <section
                    className={`${styles.riskOverview} ${toneClasses[sandboxDangerous ? "critical" : "safe"]}`}
                    aria-label="沙箱风险信号总览"
                  >
                    <div className={styles.riskHeader}>
                      <span className={styles.riskTitleIcon}>
                        {sandboxDangerous
                          ? <ShieldWarning size={23} weight="fill" />
                          : <CheckCircle size={23} weight="fill" />}
                      </span>
                      <div>
                        <span>WHY THIS SCORE</span>
                        <strong>
                          {template ? `模板包含 ${detectedSignalCount} 类示例信号` : sandboxDangerous
                            ? `检测到 ${detectedSignalCount} 类高风险信号`
                            : "未检测到高风险页面行为"}
                        </strong>
                      </div>
                      <em>{template ? "模板结论" : "沙箱结论"}：{sandboxPayload.sandbox.verdict}</em>
                    </div>

                    <div className={styles.riskSignalGrid}>
                      {riskSignals.map((signal) => {
                        const SignalIcon = signalIcons[signal.id];
                        return (
                          <div
                            className={`${styles.riskSignalItem} ${toneClasses[signal.tone]}`}
                            key={signal.id}
                          >
                            <span className={styles.signalIcon}><SignalIcon size={17} weight="fill" /></span>
                            <span className={styles.signalCopy}>
                              <small>{signal.label}</small>
                              <strong>{signal.value}</strong>
                              <em>{signal.detail}</em>
                            </span>
                          </div>
                        );
                      })}
                    </div>
                  </section>

                  <section className={styles.attackBlock} aria-label="风险攻击链">
                    <div className={styles.attackHeading}>
                      <span><WarningCircle size={16} weight="fill" />攻击链推演</span>
                    </div>
                    <div className={styles.attackFlow}>
                      {attackChain.map((stage, stageIndex) => (
                        <div className={styles.attackNodeWrap} key={stage.id}>
                          <div className={`${styles.attackStage} ${toneClasses[stage.tone]}`}>
                            <span className={styles.attackStep}>{stageIndex + 1}</span>
                            <strong>{stage.label}</strong>
                            <small>{stage.detail}</small>
                          </div>
                          {stageIndex < attackChain.length - 1 && (
                            <ArrowRight className={styles.attackArrow} size={17} weight="bold" aria-hidden="true" />
                          )}
                        </div>
                      ))}
                    </div>
                  </section>

                  <div className={`${styles.sandboxGrid} ${!screenshotUrl || screenshotFailed ? styles.sandboxGridWithoutScreenshot : ""}`}>
                    {screenshotUrl && !screenshotFailed && (
                      <section className={styles.shotPanel}>
                        <div className={styles.detailTitle}><ImageSquare size={16} />页面截图</div>
                        <button
                          className={`${styles.shotFrame} ${styles.shotButton} ${screenshotReady ? styles.shotFrameReady : styles.shotLoading}`}
                          type="button"
                          aria-label={screenshotReady ? "查看清晰页面截图" : "页面截图生成中"}
                          disabled={!screenshotReady}
                          onClick={() => setPreviewUrl(screenshotUrl)}
                        >
                          {!screenshotReady && <span className={styles.shotSkeleton} aria-hidden="true" />}
                          {/* eslint-disable-next-line @next/next/no-img-element */}
                          <img
                            src={screenshotUrl}
                            alt={simulatedScreenshot
                              ? "Tier0 模板模拟页面快照"
                              : "沙箱页面截图"}
                            loading="eager"
                            referrerPolicy="no-referrer"
                            onLoad={() => setReadyScreenshots((current) => new Set(current).add(screenshotUrl))}
                            onError={() => {
                              setReadyScreenshots((current) => {
                                const next = new Set(current);
                                next.delete(screenshotUrl);
                                return next;
                              });
                              setFailedScreenshots((current) => new Set(current).add(screenshotUrl));
                            }}
                          />
                          {screenshotReady && <span className={styles.zoomHint}><ArrowsOut size={13} />查看大图</span>}
                          {!screenshotReady && <span className={styles.shotLoadingLabel}>页面截图生成中</span>}
                        </button>

                        <dl className={styles.metaList}>
                          <div><dt>数据来源</dt><dd>{sandboxPayload.sandboxMeta.source}</dd></div>
                          <div><dt>研判耗时</dt><dd>{sandboxPayload.sandboxMeta.latencyMs} ms</dd></div>
                          <div><dt>最终地址</dt><dd>{sandboxPayload.sandbox.finalUrl}</dd></div>
                        </dl>
                      </section>
                    )}

                    <section className={styles.redirectPanel}>
                      <div className={styles.detailTitle}><LinkSimple size={16} />跳转链</div>
                      {sandboxPayload.sandbox.redirectChain.length ? (
                        <ol className={styles.redirects}>
                          {sandboxPayload.sandbox.redirectChain.map((hop, hopIndex) => (
                            <li key={`${hop.url}-${hopIndex}`}>
                              <span>{hopIndex + 1}</span>
                              <div><code>{hop.url}</code><small>{hop.status ? `HTTP ${hop.status}` : "已记录"}</small></div>
                            </li>
                          ))}
                        </ol>
                      ) : <p className={styles.muted}>未捕获跳转，输入中也没有可访问链接。</p>}
                      {(!screenshotUrl || screenshotFailed) && (
                        <dl className={`${styles.metaList} ${styles.redirectMeta}`}>
                          <div><dt>数据来源</dt><dd>{sandboxPayload.sandboxMeta.source}</dd></div>
                          <div><dt>研判耗时</dt><dd>{sandboxPayload.sandboxMeta.latencyMs} ms</dd></div>
                          <div><dt>最终地址</dt><dd>{sandboxPayload.sandbox.finalUrl}</dd></div>
                        </dl>
                      )}
                    </section>
                  </div>

                  <div className={styles.signalGrid}>
                    <section>
                      <div className={styles.detailTitle}><Fingerprint size={16} />表单字段</div>
                      <div className={styles.signalChips}>
                        {sandboxPayload.sandbox.formFields.length
                          ? sandboxPayload.sandbox.formFields.map((field) => <span key={field}>{field}</span>)
                          : <span className={styles.safeTag}>未发现敏感字段</span>}
                      </div>
                    </section>
                    <section>
                      <div className={styles.detailTitle}><WarningCircle size={16} />脚本行为</div>
                      <div className={styles.signalChips}>
                        {sandboxPayload.sandbox.jsBehaviors.length
                          ? sandboxPayload.sandbox.jsBehaviors.map((behavior) => <span key={behavior}>{behavior}</span>)
                          : <span className={styles.safeTag}>未发现异常行为</span>}
                      </div>
                    </section>
                    <section>
                      <div className={styles.detailTitle}><ShieldCheck size={16} />IOC 命中</div>
                      <div className={styles.iocList}>
                        {sandboxPayload.sandbox.iocHits.length
                          ? sandboxPayload.sandbox.iocHits.slice(0, 5).map((hit, hitIndex) => (
                            <div key={`${hit.type}-${hit.value}-${hitIndex}`}>
                              <span>{hit.type.toUpperCase()}</span>
                              <code>{hit.value}</code>
                              <small>{hit.verdict}</small>
                            </div>
                          ))
                          : <p className={styles.muted}>暂无 IOC 命中。</p>}
                      </div>
                    </section>
                  </div>

                  {visual && (
                    <section className={styles.visualBlock} aria-label="多模态视觉研判">
                      <div className={styles.detailTitle}><ImageSquare size={16} />视觉研判（VLM）</div>
                      <p>{visual.summary}</p>
                      <div className={styles.signalChips}>
                        {visual.brandImpersonation && <span>仿冒：{visual.brandImpersonation}</span>}
                        {visual.solicitsSensitive && <span>索取敏感信息</span>}
                        {visual.pressureTactics && <span>施压/限时话术</span>}
                      </div>
                      {visualSuspect && <p className={styles.muted}>视觉结论与页面文本/字段存在分歧，已标记「存疑」。</p>}
                    </section>
                  )}

                  <div className={styles.providerRow}>
                    <span>urlscan.io <strong>{providerLabels[sandboxPayload.sandboxMeta.providers.urlscan]}</strong></span>
                    <span>VirusTotal <strong>{providerLabels[sandboxPayload.sandboxMeta.providers.virustotal]}</strong></span>
                    {sandboxPayload.sandboxMeta.fallbackReasons[0] && (
                      <span className={styles.fallback}>兜底说明 <strong>{sandboxPayload.sandboxMeta.fallbackReasons[0]}</strong></span>
                    )}
                  </div>
                </div>
              )}
            </div>
          </motion.article>
        );
      })}
      {previewUrl && typeof document !== "undefined" && createPortal(
        <div className={styles.previewOverlay} role="dialog" aria-modal="true" aria-label="页面截图清晰预览">
          <button className={styles.previewBackdrop} type="button" aria-label="关闭截图预览" onClick={() => setPreviewUrl(null)} />
          <div className={styles.previewPanel}>
            <button className={styles.previewClose} type="button" aria-label="关闭截图预览" onClick={() => setPreviewUrl(null)}>
              <X size={22} weight="bold" />
            </button>
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={previewUrl} alt="沙箱页面截图清晰预览" />
          </div>
        </div>,
        document.body,
      )}
    </div>
  );
}


