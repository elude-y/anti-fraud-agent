// src/lib/contracts.ts 

import type { UIMessage } from "ai";

// ────────────────────────────────────────────────────────────
// 契约① RAG 检索结果（B 实现 rag_search 的返回，A 消费）
// ────────────────────────────────────────────────────────────
export interface RagMatch {
  caseId: string;
  title: string;
  category: string; // 冒充客服 / 快递理赔 / ETC / KYC / 中奖 / 刷单 / 杀猪盘 ...
  riskLabel: '安全' | '可疑' | '高危' | '诈骗';
  content: string; // 命中片段/摘要
  similarity: number; // 余弦相似度 [0,1]
  source: string;
}

export interface RagSearchResult {
  matches: RagMatch[];
  topSimilarity: number; // top-1 相似度 [0,1]
  labelAgreement: number; // top-K 标签一致性 [0,1]
  coverageScore: number; // 关键要素覆盖度 [0,1]
  /**
   * 检索路径诊断：supabase-vector(+hyde/rrf) / memory-vector / keyword-fallback。
   * 供外部判断是否真正启用 HyDE 改写、RRF 融合，还是退化到关键词兜底。
   */
  retrievalMode?: string;
  /**
   * 命中的话术模式（patterns 表），与案例互补：
   * 案例回答"是什么案子"，话术模式回答"这类骗术的套路长什么样"。
   * 该字段为可选，A 侧不消费时不受影响（向后兼容）。
   */
  patterns?: RagPatternMatch[];
  /**
   * 黑白名单命中结果（确定性判定，优先级高于向量召回）。
   *   list = 'white' + decisive = true ：输入只是一个裸实体（纯 URL/域名/号码），可直接判「安全」
   *   list = 'white' + decisive = false：句子中提及了可信实体，但内容仍需按向量检索结果判断
   *   list = 'black'                   ：命中已知恶意实体，应直接判「诈骗」，matches 仅作证据
   * 未命中时为 null。
   */
  listMatch?: ListMatch | null;
}

export interface ListMatch {
  list: 'white' | 'black';
  type: string; // domain / phone / url / shortlink / ip
  value: string;
  verdict: string; // 安全 / 恶意
  matchedBy: 'domain' | 'phone' | 'url' | 'ip';
  /** 该名单命中是否足以直接决定结论（白名单仅对裸实体生效） */
  decisive?: boolean;
}

export interface RagPatternMatch {
  patternId: string;
  pattern: string; // 话术模式描述
  category: string;
  keywords: string[];
  similarity: number; // 余弦相似度 [0,1]
}

// ────────────────────────────────────────────────────────────
// 契约② 沙箱行为证据（C 实现 sandbox_analyze 的返回，A 消费）
// ────────────────────────────────────────────────────────────
export interface RedirectHop {
  url: string;
  status?: number;
}

export interface IocHit {
  type: 'domain' | 'url' | 'ip';
  value: string;
  verdict: string;
}

export interface SandboxResult {
  redirectChain: RedirectHop[];
  finalUrl: string;
  screenshotUrl?: string;
  formFields: string[]; // ['密码','银行卡号','验证码','身份证',...]
  jsBehaviors: string[]; // ['cookie读取','表单外发','键盘监听','隐藏iframe',...]
  brandImpersonation?: string; // 仿冒品牌
  iocHits: IocHit[];
  verdict: string;
  raw?: unknown;
}

export type SandboxSource =
  | 'tier0'
  | 'lightweight'
  | 'urlscan'
  | 'virustotal+tier0'
  | 'lightweight+virustotal'
  | 'urlscan+virustotal';

export type ProviderState = 'used' | 'not-configured' | 'skipped' | 'failed';

export interface SandboxEnvelope {
  observedVerdict?: RiskLevel;
  source: SandboxSource;
  latencyMs: number;
  result: SandboxResult;
  providers: {
    urlscan: ProviderState;
    virustotal: ProviderState;
  };
  fallbackReasons: string[];
}

export interface SandboxEvidencePayload {
  description: string;
  tags: string[];
  sandbox: SandboxResult;
  sandboxMeta: Omit<SandboxEnvelope, 'result'>;
}

// ────────────────────────────────────────────────────────────
// 契约③ 案例库（B 提供 GET /api/cases，C 消费）
// ────────────────────────────────────────────────────────────
export interface CaseItem {
  id: string;
  title: string;
  category: string;
  riskLabel: '安全' | '可疑' | '高危' | '诈骗';
  content: string;
  source: string;
  /** 以下为可选字段（来源可追溯 + 防范建议），C 可按需展示 */
  sourceUrl?: string | null;
  sourceTitle?: string | null;
  publishedAt?: string | null;
  /** official=官方通报 media=媒体报道 seed=自建种子 */
  sourceKind?: string | null;
  riskFeatures?: string[];
  prevention?: string | null;
  scriptText?: string | null;
}

export interface CasesResponse {
  items: CaseItem[];
  total: number;
}

// ────────────────────────────────────────────────────────────
// 契约④ 证据链节点（A 生产，C 渲染）
// ────────────────────────────────────────────────────────────
export type EvidenceNodeType =
  | 'input'
  | 'rag'
  | 'confidence'
  | 'sandbox'
  | 'repair'
  | 'model_signal'
  | 'synthesis'
  | 'reflection'
  | 'conclusion';

export interface EvidenceNode {
  id: string;
  type: EvidenceNodeType;
  label: string;
  payload: unknown; 
  ts: number;
}

// ────────────────────────────────────────────────────────────
// 契约⑤ 研判结论（A 生产，C 渲染最终结论卡）
// ────────────────────────────────────────────────────────────
export type RiskLevel = '安全' | '待核验' | '可疑' | '高危' | '诈骗';

export interface VerdictResult {
  verdict: RiskLevel;
  confidence: number; // [0,1]
  suggestion: string; // 处置建议
  evidenceChain: EvidenceNode[];
  /** 不确定性拒答（方向三）：候选集合过大或证据不足时给出 */
  refusal?: RefusalInfo;
}

/** 保形预测校准后的拒答信息 */
export interface RefusalInfo {
  refused: boolean;
  candidates: RiskLevel[];
  reason: string;
}

// ────────────────────────────────────────────────────────────
// 契约⑥ 反思自检（Reflection）：结论输出前审查证据是否自洽
// ────────────────────────────────────────────────────────────
export type ReflectionCheckId =
  | 'evidence_coverage'
  | 'tool_contradiction'
  | 'context_sufficiency'
  | 'overclaim'
  | 'prompt_injection'
  | 'action_safety';

export interface ReflectionCheck {
  id: ReflectionCheckId;
  label: string;
  passed: boolean;
  severity: 'info' | 'warning' | 'critical';
  reason: string;
}

export type ReflectionAction = 'accept' | 'retry' | 'downgrade';

export interface ReflectionRetrySuggestion {
  tool: 'rag_search' | 'sandbox_analyze' | 'check_ioc';
  query?: string;
  url?: string;
  reason: string;
}

export interface ReflectionConflict {
  id: string;
  title: string;
  summary: string;
  leftLabel: string;
  leftConclusion: string;
  rightLabel: string;
  rightConclusion: string;
  resolution: string;
}

export interface ReflectionResult {
  action: ReflectionAction;
  checks: ReflectionCheck[];
  beforeVerdict: RiskLevel;
  suggestedVerdict: RiskLevel;
  summary: string;
  retrySuggestion?: ReflectionRetrySuggestion;
  conflict?: ReflectionConflict;
  retryAttempted?: boolean;
}

export type AgentTraceKind = 'plan' | 'tool' | 'observation' | 'judge' | 'reflection' | 'repair' | 'final';

export type ResearchToolName = 'rag_search' | 'sandbox_analyze' | 'check_ioc' | 'capture_screenshot';

export type ToolBudgetStopReason =
  | 'sufficient_evidence'
  | 'planner_finish'
  | 'clarify'
  | 'budget_exhausted'
  | 'variant_complete'
  | 'error';

export interface ToolBudgetSnapshot {
  limit: number;
  used: number;
  remaining: number;
  exhausted: boolean;
  stopReason?: ToolBudgetStopReason;
}

export type ModelSignalMode = 'distilled' | 'few-shot' | 'unavailable' | 'skipped';

export interface ModelSignalEvidenceCandidate {
  id: string;
  text: string;
  source: 'input' | 'rag' | 'sandbox' | 'rule';
}

export interface ModelSignal {
  mode: ModelSignalMode;
  provider: 'local-lora' | 'few-shot' | 'none';
  model: string;
  verdict: RiskLevel | null;
  /** 经证据与风险护栏校正后、可供融合使用的结论；不得低于其他确定性信号。 */
  effectiveVerdict?: RiskLevel | null;
  category: string | null;
  evidence: string[];
  suggestion: string | null;
  confidence: number;
  latencyMs: number;
  accepted: boolean;
  rejectionReason?: string;
  evidenceCandidates?: ModelSignalEvidenceCandidate[];
  citationValid: boolean;
  inputTokens?: number;
  outputTokens?: number;
}

export interface AgentTraceStep {
  id: string;
  runId: string;
  step: number;
  kind: AgentTraceKind;
  title: string;
  status: 'pending' | 'running' | 'success' | 'failed' | 'skipped';
  inputSummary?: string;
  outputSummary?: string;
  startedAt: number;
  durationMs?: number;
  toolName?: 'rag_search' | 'sandbox_analyze' | 'check_ioc' | 'capture_screenshot' | 'reflection';
  evidenceIds?: string[];
  error?: string;
  round?: number;
  budgetUsed?: number;
  budgetLimit?: number;
}

export type CitedClaimType = 'observed_fact' | 'case_similarity' | 'rule_inference' | 'unverified_assumption';

export interface CitedClaim {
  id: string;
  text: string;
  evidenceIds: string[];
  claimType: CitedClaimType;
  confidence: number;
}

export interface EvidenceConflictSide {
  label: string;
  conclusion: string;
  evidenceIds: string[];
}

export interface EvidenceConflict {
  id: string;
  title: string;
  summary: string;
  left: EvidenceConflictSide;
  right: EvidenceConflictSide;
  resolution: string;
}

export interface AnalysisMetrics {
  totalMs: number;
  toolCalls: number;
  retryCount: number;
  sandboxLatencyMs: number | null;
  evidenceCount: number;
  citationCount: number;
  reflectionChecks: number;
  toolBudget: ToolBudgetSnapshot;
  modelSignalMode?: ModelSignalMode;
  modelLatencyMs?: number | null;
  modelAccepted?: boolean | null;
}

export type AnalysisStage =
  | 'normalize'
  | 'rag'
  | 'confidence'
  | 'sandbox'
  | 'synthesis'
  | 'reflection'
  | 'done';

export type AnalysisTool = 'rag_search' | 'sandbox_analyze' | 'check_ioc' | 'capture_screenshot' | 'reflection';

export interface StageStreamData {
  stage: AnalysisStage;
  status: 'active' | 'done' | 'skipped';
  at: number;
}

export interface ToolStreamData {
  tool: AnalysisTool;
  status: 'start' | 'done';
  at: number;
  data?: unknown;
}

export interface AnalysisStreamResult extends VerdictResult {
  input: string;
  mode: 'link' | 'message';
  path: 'fast' | 'sandbox';
  sandbox: SandboxResult | null;
  sandboxMeta: Omit<SandboxEnvelope, 'result'> | null;
  summary: string;
  acceptedMatch?: RagMatch | null;
  decision?: { action: string; planner: "llm" | "rule"; reason: string; previousVerdict?: RiskLevel };
  followUp?: string;
  reflection?: ReflectionResult;
  trace?: AgentTraceStep[];
  citations?: CitedClaim[];
  conflicts?: EvidenceConflict[];
  metrics?: AnalysisMetrics;
  modelSignal?: ModelSignal;
}

export type SafeAgentUIMessage = UIMessage<
  never,
  {
    stage: StageStreamData;
    tool: ToolStreamData;
    evidence: EvidenceNode;
    trace: AgentTraceStep;
    result: AnalysisStreamResult;
  }
>;
