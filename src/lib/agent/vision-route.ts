// src/lib/agent/vision-route.ts —— 视觉路由判定（P0-A · 图像层对抗缓解闭环）
//
// 目标：不盲目对所有输入跑 OCR/VLM（成本与时延失控），只在命中「规避信号」时
// 自动升级到视觉链路。触发条件按优先级组合：
//   1) 显式图像输入：用户上传了截图（前端已走 OCR/VLM，此分支用于服务端兜底）
//   2) 文本异常稀疏：有效文本过短（如仅「点击查看」「领取」）但存在截图
//   3) 内容-结构矛盾：文本判「安全/待核验」但命中域名仿冒/短链/诱导话术等弱信号
//
// 返回触发原因，供证据链标注「视觉补查（自动触发）」来源与理由。

export interface VisionRouteDecision {
  trigger: boolean;
  reason: string;
}

const SPARSE_THRESHOLD = 12; // 有效文本低于此长度视为「异常稀疏」
const GUIDE_RE = /(点击|查看|领取|领取|扫码|进群|下载|打开|详见|如图|见图片|看图)/;
const WEAK_SIGNAL_RE = /(https?:\/\/|短链|t\.cn|验证码|银行卡|退款|理赔|中奖|红包|返利|佣金|限时|冻结|停用)/i;

export function shouldTriggerVision(
  input: string,
  hasScreenshot: boolean,
  textVerdict?: "安全" | "待核验" | "可疑" | "高危" | "诈骗",
): VisionRouteDecision {
  const text = (input ?? "").trim();
  if (!hasScreenshot) return { trigger: false, reason: "" };

  // 1) 文本异常稀疏：有效文本过短，且含引导词或干脆为空
  if (text.length === 0 || (text.length < SPARSE_THRESHOLD && GUIDE_RE.test(text))) {
    return { trigger: true, reason: "文本异常稀疏（引导词或无正文），存在截图，自动触发 OCR/VLM 视觉补查" };
  }

  // 2) 内容-结构矛盾：文本判安全/待核验，但命中域名/短链/诱导等弱信号
  if ((textVerdict === "安全" || textVerdict === "待核验") && WEAK_SIGNAL_RE.test(text)) {
    return { trigger: true, reason: "文本判安全但命中域名/短链/诱导话术弱信号，自动触发 VLM 交叉验证" };
  }

  return { trigger: false, reason: "" };
}
