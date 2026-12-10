
// ────────────────────────────────────────────────────────────
// 域名仿冒检测：漏报里很大一部分是「纯链接」样本（没有话术文本），
// 关键词与意图词都无从命中，但域名本身已经暴露了问题。
// ────────────────────────────────────────────────────────────

interface BrandDomain {
  name: string;
  tokens: string[];
  official: string[];
}

const BRAND_DOMAINS: BrandDomain[] = [
  { name: "工商银行", tokens: ["icbc"], official: ["icbc.com.cn"] },
  { name: "建设银行", tokens: ["ccb"], official: ["ccb.com"] },
  { name: "农业银行", tokens: ["abchina", "abc-bank"], official: ["abchina.com"] },
  { name: "中国银行", tokens: ["boc", "bank-of-china"], official: ["boc.cn"] },
  { name: "招商银行", tokens: ["cmbchina", "cmb"], official: ["cmbchina.com"] },
  { name: "人民银行", tokens: ["pbc"], official: ["pbc.gov.cn"] },
  { name: "支付宝", tokens: ["alipay"], official: ["alipay.com"] },
  { name: "淘宝", tokens: ["taobao", "tmall"], official: ["taobao.com", "tmall.com"] },
  { name: "京东", tokens: ["jd"], official: ["jd.com"] },
  { name: "顺丰", tokens: ["sf-express", "shunfeng"], official: ["sf-express.com"] },
  { name: "微信", tokens: ["weixin", "wechat"], official: ["weixin.qq.com", "wechat.com"] },
];

const SUSPICIOUS_PATH = /verify|login|signin|secure|account|update|cert|auth|validate|confirm/i;

export interface UrlIntent {
  brand: string | null;
  /** 域名是否属于该品牌官方域名 */
  official: boolean;
  /** 路径是否含认证/登录/更新类敏感动作 */
  sensitivePath: boolean;
  score: number;
  hits: string[];
}

export function analyzeUrlIntent(rawUrl: string): UrlIntent | null {
  let url: URL;
  try {
    url = new URL(rawUrl);
  } catch {
    return null;
  }
  const host = url.hostname.toLowerCase();
  const hits: string[] = [];

  const brand = BRAND_DOMAINS.find((b) => b.tokens.some((t) => host.includes(t)));
  const official = Boolean(brand?.official.some((d) => host === d || host.endsWith(`.${d}`)));
  const sensitivePath = SUSPICIOUS_PATH.test(url.pathname);

  let score = 0;
  if (brand && !official) {
    score += 0.6;
    hits.push(`域名 ${host} 含「${brand.name}」字样，但不是其官方域名`);
  }
  if (sensitivePath) {
    score += 0.15;
    hits.push(`路径含认证/登录/更新类动作：${url.pathname}`);
  }
  if (brand && !official && sensitivePath) score += 0.1;

  return {
    brand: brand?.name ?? null,
    official,
    sensitivePath,
    score: Number(Math.min(1, score).toFixed(3)),
    hits,
  };
}

/** 从一段文本里提取所有 URL 的仿冒信号，取最高分 */
export function analyzeTextUrls(text: string): UrlIntent | null {
  const urls = text.match(/https?:\/\/[^\s"'<>]+/g) ?? [];
  let best: UrlIntent | null = null;
  for (const url of urls) {
    const intent = analyzeUrlIntent(url);
    if (intent && (!best || intent.score > best.score)) best = intent;
  }
  return best;
}
