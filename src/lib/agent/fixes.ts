// src/lib/agent/fixes.ts —— 线上测试修复（P1/P2/P3 裁定层 + 工具层熔断）
//
// 依据《SafeAgent 线上测试报告（HyDE/VLM 可靠性验证）》的问题定位：
//   P1 过度拒答：含 URL → check_ioc 对保留域名连续失败耗光 5 次预算 → 置信度锁 0.4 < 弃权线 → 强制待核验+拒答
//   P2 信息不全判安全：0 风险词 0 实体即输出「安全」，安全结论无充分性门禁与对称弃权
//   P3 检索误报：官方/否定词文本被字面相似案例误判风险，专用模型判「安全」被覆盖
//
// 接入点：
//   - 裁定层：analyze-request.ts 生成最终 result 前调用 applyFixes(result)
//   - 工具层：react.ts / agent-tools.ts 派发 check_ioc 前调用 shouldSkipIoc / shouldRetryIoc

import type { AnalysisStreamResult, ModelSignal, RiskLevel, SandboxResult } from "@/lib/contracts";

const RISK_VERDICTS: RiskLevel[] = ["诈骗", "高危"];
const SENSITIVE_FIELDS = /身份证|银行卡|验证码|密码|人脸|安全账户/i;

// ───────────────────────── P1 工具层熔断 ─────────────────────────

const RESERVED_HOST_RE = /(^|\.)(example\.(cn|com|org|net)|test|invalid|localhost|local|internal)$/i;

/** 保留/演示域名不会提交外部威胁情报，check_ioc 必然失败，直接跳过不消耗预算 */
export function shouldSkipIoc(urlOrDomain: string): boolean {
  try {
    const host = /^https?:\/\//i.test(urlOrDomain)
      ? new URL(urlOrDomain).hostname
      : urlOrDomain.split("/")[0];
    return RESERVED_HOST_RE.test(host);
  } catch {
    return false;
  }
}

/** 确定性失败（保留域名/未配置）绝不重试 */
export function shouldRetryIoc(failureReason: string, alreadyFailed: number): boolean {
  if (alreadyFailed >= 1) return false;
  if (/保留域名|演示|不会提交|未配置|not configured|reserved/i.test(failureReason)) return false;
  return true;
}

// ───────────────────────── P1 裁定层 ─────────────────────────

function sandboxOf(r: AnalysisStreamResult): SandboxResult | null {
  return (r.sandbox as SandboxResult | null) ?? null;
}

/** 是否存在「多路强风险共识」（>=2 路独立强信号） */
export function strongRiskConsensus(r: AnalysisStreamResult): { consensus: boolean; channels: string[]; suggested: RiskLevel } {
  const channels: string[] = [];
  const sb = sandboxOf(r)?.verdict as RiskLevel | undefined;
  const ms: ModelSignal | null | undefined = (r as any).modelSignal;
  const mv = (ms?.effectiveVerdict ?? ms?.verdict ?? null) as RiskLevel | null;
  const mc = ms?.confidence ?? 0;

  if (sb && RISK_VERDICTS.includes(sb)) channels.push(`sandbox=${sb}`);
  if (mv && RISK_VERDICTS.includes(mv) && ms?.accepted !== false) {
    channels.push(`model=${mv}(${Math.round(mc * 100)}%)`);
  }
  const top1 = r.acceptedMatch ?? null;
  if (top1 && (top1.similarity ?? 0) >= 0.6 && top1.riskLabel && top1.riskLabel !== "安全") {
    channels.push(`rag=${top1.riskLabel}(${Math.round((top1.similarity ?? 0) * 100)}%)`);
  }
  const fields = sandboxOf(r)?.formFields ?? [];
  if (fields.some((f) => SENSITIVE_FIELDS.test(f))) channels.push("sensitiveFormFields");

  const consensus = channels.length >= 2;
  const suggested: RiskLevel = sb === "诈骗" && mv === "诈骗" ? "诈骗" : "高危";
  return { consensus, channels, suggested };
}

/** 预算耗尽/拒答时，若多路强证据一致，撤销错误降级 */
function applyP1(r: AnalysisStreamResult, reasons: string[]): AnalysisStreamResult {
  const exhausted = (r.metrics as any)?.toolBudget?.exhausted ?? false;
  const refused = r.refusal?.refused ?? false;
  if (!(r.verdict === "待核验" && (exhausted || refused))) return r;

  const { consensus, channels, suggested } = strongRiskConsensus(r);
  if (!consensus) return r;

  const newConf = Math.min(0.78, 0.58 + 0.05 * (channels.length - 2));
  reasons.push(`P1: 预算耗尽但 ${channels.length} 路强风险证据一致(${channels.join(" + ")})，不再强制降级，改判「${suggested}」`);
  return {
    ...r,
    verdict: suggested,
    confidence: Number(newConf.toFixed(3)),
    refusal: { refused: false, candidates: [], reason: "" },
    suggestion: "不要打开该链接或填写任何敏感信息，通过官方渠道核实；如已填写请立即停用账户并报警。",
    summary: (r.summary ? r.summary + " " : "") + `【修复】预算耗尽降级已撤销：${channels.join("、")} 一致指向风险。`,
  };
}

// ───────────────────────── P2 输入充分性门禁 ─────────────────────────

const URL_RE = /https?:\/\/[^\s]+|[a-z0-9-]+\.(com|cn|net|org|top|xyz|vip|cc|io)(\/|$)/i;
const ASK_PATTERN = /(能点吗|可以点吗|是不是真的|是真的吗|安全吗|有没有风险|能打开吗|是不是诈骗|帮我看看|网址|链接能|这个.*吗)[？?]?$/;
const RISK_WORD_RE = /验证码|银行卡|密码|转账|汇款|安全账户|冻结|理赔|退款|退费|保证金|手续费|点击链接|下载APP|屏幕共享|刷单|兼职|中奖|领取|过期|停用|涉[嫌案]|洗钱|认证/i;
const ENTITY_RE = /(【[^】]+】)|(\d{6,})|(@[\w.-]+)/;
const DESCRIPTIVE_SIGNAL_RE = /官方|政务|服务平台|客服热线|办理|查询|公告|通知|门户|中心|热线|www\.|\.gov/i;

export function inputSufficiencyGate(input: string) {
  const text = (input ?? "").trim();
  const hasUrl = URL_RE.test(text);
  const hasRiskWord = RISK_WORD_RE.test(text);
  const hasEntity = ENTITY_RE.test(text);
  const isConsultation = ASK_PATTERN.test(text) || text.length <= 12;
  const length = text.length;
  const descriptive = length >= 24 && !ASK_PATTERN.test(text);
  const hasOfficialSignal = DESCRIPTIVE_SIGNAL_RE.test(text);
  const sufficient = hasUrl || hasRiskWord || (hasEntity && !isConsultation)
    || (descriptive && (hasOfficialSignal || hasEntity)) || (hasOfficialSignal && !isConsultation);
  return {
    sufficient,
    reason: sufficient ? "输入含可研判要素" : "输入缺少链接、风险话术或具体实体，且为咨询式短句，不足以给出确定性结论",
  };
}

/** 安全结论对称弃权：信息不足时绝不输出「安全」 */
function applyP2(r: AnalysisStreamResult, reasons: string[]): AnalysisStreamResult {
  if (r.verdict !== "安全") return r;
  const gate = inputSufficiencyGate(r.input);
  if (!gate.sufficient) {
    reasons.push(`P2: 输入充分性门禁拦截(${gate.reason})，安全结论改为待核验`);
    return {
      ...r,
      verdict: "待核验",
      confidence: Math.min(r.confidence, 0.45),
      refusal: { refused: true, candidates: ["待核验"], reason: "请补充完整的链接或短信原文后再研判；信息不足时不予判定安全。" },
      followUp: "请把收到的完整短信或链接原样粘贴，并说明对方让你做什么。",
      suggestion: "在核实来源前，请勿点击链接、填写信息或转账。",
      summary: `【修复】${gate.reason}，已阻止输出「安全」。`,
    };
  }
  return r;
}

// ───────────────────────── P3 检索误报裁定 ─────────────────────────

const OFFICIAL_SIGNALS = [
  /无需点击(任何)?链接/,
  /官方\s?(App|APP|应用|网站|渠道|平台|客服)/,
  /(?:\.gov\.cn|\.gov\.com\.cn)/i,
  /12345|12333|12366|955\d{2}/,
  /办理完成|查询进度|汇算已|已办理/,
  /个人所得税官方/,
  /(税务局|国家政务服务平台|公安|市场监管)(官方)?(提醒|通知|提示)?/,
];

function officialWhitelistHit(input: string): string[] {
  return OFFICIAL_SIGNALS.filter((re) => re.test(input ?? "")).map((re) => re.source);
}

/** 系统判风险、但模型判安全，且命中官方白名单 → 撤销检索误报 */
function applyP3(r: AnalysisStreamResult, reasons: string[]): AnalysisStreamResult {
  if (!["可疑", "高危", "诈骗"].includes(r.verdict)) return r;
  const ms = (r as any).modelSignal as ModelSignal | null | undefined;
  const modelVerdict = (ms?.effectiveVerdict ?? ms?.verdict ?? null) as RiskLevel | null;
  if (modelVerdict !== "安全" || ms?.accepted === false) return r;

  const hits = officialWhitelistHit(r.input);
  if (hits.length === 0) return r;

  reasons.push(`P3: 命中官方/否定词护栏(${hits.length}项)，专用模型判「安全」，撤销检索误报`);
  return {
    ...r,
    verdict: "安全",
    confidence: Math.max(r.confidence, 0.68),
    refusal: { refused: false, candidates: [], reason: "" },
    summary: `【修复】命中官方渠道信号，不采信 Top-1 相似案例，采纳专用模型「安全」信号。`,
    suggestion: "仍建议通过官方 App / 官网独立核实，不要点击短信中的陌生链接。",
  };
}

// ───────────────────────── 统一入口 ─────────────────────────

export interface FixMeta {
  applied: string[];
  before: { verdict: RiskLevel; confidence: number; refused: boolean };
  after: { verdict: RiskLevel; confidence: number; refused: boolean };
  reasons: string[];
}

export function applyFixes(input: AnalysisStreamResult): { result: AnalysisStreamResult; fix: FixMeta } {
  const before = { verdict: input.verdict, confidence: input.confidence, refused: !!input.refusal?.refused };
  const reasons: string[] = [];
  const applied: string[] = [];

  let r = input;
  const r1 = applyP1(r, reasons);
  if (r1 !== r) applied.push("P1");
  r = r1;

  const r2 = applyP2(r, reasons);
  if (r2 !== r) applied.push("P2");
  r = r2;

  const r3 = applyP3(r, reasons);
  if (r3 !== r) applied.push("P3");
  r = r3;

  return {
    result: r,
    fix: {
      applied,
      before,
      after: { verdict: r.verdict, confidence: r.confidence, refused: !!r.refusal?.refused },
      reasons,
    },
  };
}
