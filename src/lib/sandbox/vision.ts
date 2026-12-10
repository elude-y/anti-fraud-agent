// src/lib/sandbox/vision.ts —— 视觉研判（VLM 读截图 + DOM 交叉验证）
//
// 目标：沙箱不只看「有没有输入框」，还要看「这个页面在冒充谁」。
//
// 设计要点：
//   1. VLM 只回答三个结构化问题：是否仿冒具体品牌 / 是否索取敏感信息 / 是否有施压话术
//   2. 输出强制 JSON，解析失败即视为无结论（不猜）
//   3. 交叉验证：视觉识别出的品牌必须在页面文本/标题中出现，否则标记「存疑」而不是直接采信
//   4. 无 VLM 配置或调用失败时，退化为 DOM 启发式，保证离线演示可用（明确标注来源）

import { readFile } from "node:fs/promises";

import type { VisionFinding } from "@/lib/contracts";

export type { VisionFinding };

export interface VisionInput {
  /** 截图文件路径（本地 Chrome 截图写入的 png） */
  screenshotPath?: string | null;
  /** 页面文本（DOM 提取），用于交叉验证 */
  domText: string;
  /** 页面标题 */
  title?: string;
  /** 目标地址 */
  url: string;
}

const SENSITIVE_PATTERNS = [
  { label: "银行卡号", re: /银行卡|卡号|card\s*number/i },
  { label: "密码", re: /密码|password|passwd/i },
  { label: "验证码", re: /验证码|短信码|otp|verification\s*code/i },
  { label: "身份证", re: /身份证|证件号|id\s*card/i },
  { label: "支付密码", re: /支付密码|交易密码/i },
];

const URGENCY_PATTERNS = [
  /24\s*小时内/,
  /立即/,
  /马上/,
  /逾期/,
  /否则/,
  /停用/,
  /冻结/,
  /最后/,
  /限时/,
  /即将(?:失效|过期|注销)/,
];

/** 常见被仿冒的品牌与其官方域名（用于交叉验证） */
const BRANDS: Array<{ name: string; domains: string[] }> = [
  { name: "工商银行", domains: ["icbc.com.cn"] },
  { name: "建设银行", domains: ["ccb.com"] },
  { name: "农业银行", domains: ["abchina.com"] },
  { name: "中国银行", domains: ["boc.cn"] },
  { name: "招商银行", domains: ["cmbchina.com"] },
  { name: "支付宝", domains: ["alipay.com"] },
  { name: "微信", domains: ["weixin.qq.com", "wechat.com"] },
  { name: "顺丰", domains: ["sf-express.com"] },
  { name: "京东", domains: ["jd.com"] },
  { name: "淘宝", domains: ["taobao.com"] },
  { name: "国家反诈中心", domains: ["mps.gov.cn"] },
  { name: "ETC", domains: ["etc.com.cn"] },
];

function extractJson(raw: string): Record<string, unknown> | null {
  const start = raw.indexOf("{");
  const end = raw.lastIndexOf("}");
  if (start < 0 || end <= start) return null;
  try {
    return JSON.parse(raw.slice(start, end + 1)) as Record<string, unknown>;
  } catch {
    return null;
  }
}

/** 页面文本启发式：不依赖任何外部服务，保证离线可用 */
function heuristicVision(input: VisionInput): VisionFinding {
  const text = `${input.title ?? ""}\n${input.domText}`;
  const host = (() => {
    try {
      return new URL(input.url).hostname.toLowerCase();
    } catch {
      return "";
    }
  })();

  const notes: string[] = [];
  let brand: string | null = null;
  for (const entry of BRANDS) {
    if (text.includes(entry.name)) {
      brand = entry.name;
      const official = entry.domains.some((d) => host === d || host.endsWith(`.${d}`));
      if (!official) {
        notes.push(`页面文本出现「${entry.name}」，但当前域名 ${host} 不是其官方域名`);
      }
      break;
    }
  }

  const sensitive = SENSITIVE_PATTERNS.filter((p) => p.re.test(text)).map((p) => p.label);
  if (sensitive.length) notes.push(`页面要求填写：${sensitive.join("、")}`);

  const urgency = URGENCY_PATTERNS.some((re) => re.test(text));
  if (urgency) notes.push("页面存在限时/施压类措辞");

  const brandImpersonation = Boolean(brand) && notes.some((n) => n.includes("不是其官方域名"));

  return {
    brandImpersonation,
    brand,
    sensitiveForm: sensitive.length > 0,
    urgency,
    consistent: true,
    confidence: 0.5,
    source: "heuristic",
    notes: notes.length ? notes : ["页面文本未发现明显的品牌仿冒或敏感信息索取特征"],
  };
}

/**
 * 视觉研判主入口。
 * 有 VLM 配置且能拿到截图时走真实视觉模型，否则退回页面文本启发式。
 */
export async function analyzeVision(input: VisionInput): Promise<VisionFinding> {
  const apiKey = process.env.VISION_API_KEY ?? process.env.EMBEDDING_API_KEY;
  const baseUrl = process.env.VISION_BASE_URL ?? "https://api.siliconflow.cn/v1";
  const model = process.env.VISION_MODEL ?? "Qwen/Qwen2.5-VL-7B-Instruct";

  if (!apiKey || !input.screenshotPath) {
    return heuristicVision(input);
  }

  let base64: string;
  try {
    base64 = (await readFile(input.screenshotPath)).toString("base64");
  } catch {
    return heuristicVision(input);
  }

  const prompt = [
    "你是反诈研判助手，正在看一张网页截图。只回答下面三个问题，输出严格 JSON，不要多余文字：",
    '{"brandImpersonation": boolean, "brand": string|null, "sensitiveForm": boolean, "urgency": boolean, "confidence": number}',
    "brandImpersonation：页面是否在冒充某个具体品牌（银行/平台/快递/政府机构）的官方页面。",
    "brand：被冒充的品牌名，没有则填 null。",
    "sensitiveForm：页面是否要求输入密码、验证码、银行卡号、身份证号等敏感信息。",
    "urgency：页面是否有“24小时内”“否则停用”“立即处理”这类施压措辞。",
    "confidence：0 到 1 之间的把握程度。",
  ].join("\n");

  try {
    const response = await fetch(`${baseUrl.replace(/\/$/, "")}/chat/completions`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${apiKey}` },
      body: JSON.stringify({
        model,
        temperature: 0,
        max_tokens: 200,
        messages: [
          {
            role: "user",
            content: [
              { type: "text", text: prompt },
              { type: "image_url", image_url: { url: `data:image/png;base64,${base64}` } },
            ],
          },
        ],
      }),
      signal: AbortSignal.timeout(6000),
    });

    if (!response.ok) return heuristicVision(input);
    const data = (await response.json()) as { choices?: Array<{ message?: { content?: string } }> };
    const parsed = extractJson(data.choices?.[0]?.message?.content ?? "");
    if (!parsed) return heuristicVision(input);

    const brand = typeof parsed.brand === "string" && parsed.brand.trim() ? parsed.brand.trim() : null;
    const notes: string[] = [];

    // 交叉验证：视觉识别出的品牌必须在页面文本中出现，否则标记存疑
    let consistent = true;
    if (brand) {
      const text = `${input.title ?? ""}\n${input.domText}`;
      // 只在页面文本足够充分时才做交叉验证，避免因文本缺失误判「存疑」
      if (text.trim().length > 20 && !text.includes(brand)) {
        consistent = false;
        notes.push(`视觉识别为「${brand}」，但页面文本中未出现该品牌，结论存疑`);
      }
    }

    const sensitiveFromDom = SENSITIVE_PATTERNS.some((p) => p.re.test(input.domText));
    const sensitiveForm = parsed.sensitiveForm === true && (sensitiveFromDom || !input.domText);
    if (parsed.sensitiveForm === true && !sensitiveFromDom && input.domText) {
      notes.push("视觉判断页面索取敏感信息，但 DOM 未检测到对应输入项，结论存疑");
    }

    const confidence = typeof parsed.confidence === "number" ? Math.min(1, Math.max(0, parsed.confidence)) : 0.5;
    if (!notes.length) notes.push("视觉结论与页面文本一致");

    return {
      brandImpersonation: parsed.brandImpersonation === true && consistent,
      brand,
      sensitiveForm,
      urgency: parsed.urgency === true,
      consistent,
      confidence,
      source: "vlm",
      notes,
    };
  } catch {
    return heuristicVision(input);
  }
}

/** 把视觉结论压成一句话，供证据节点与摘要使用 */
export function describeVision(finding: VisionFinding): string {
  const parts: string[] = [];
  if (finding.brandImpersonation && finding.brand) parts.push(`疑似仿冒「${finding.brand}」官方页面`);
  else if (finding.brand) parts.push(`页面出现「${finding.brand}」字样`);
  if (finding.sensitiveForm) parts.push("索取敏感信息");
  if (finding.urgency) parts.push("存在施压措辞");
  if (!finding.consistent) parts.push("视觉与文本结论不一致，已标存疑");
  return parts.length ? parts.join("，") : "未发现明显视觉风险特征";
}
