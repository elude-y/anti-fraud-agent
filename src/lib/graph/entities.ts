// src/lib/graph/entities.ts —— 诈骗知识图谱：实体抽取（工作包二 · 方向 B）
//
// 实体类型（文档给定）：domain / phone / bankcard / qrcode / fingerprint
// fingerprint = 话术指纹（对归一化文本取哈希），用于刻画「同一套话术被反复复用」

import { createHash } from "node:crypto";

export type EntityType = "domain" | "phone" | "bankcard" | "qrcode" | "fingerprint";

export interface Entity {
  type: EntityType;
  value: string;
}

const URL_RE = /https?:\/\/[^\s"'<>，。；、）)】]+/gi;
const PHONE_RE = /(?:1[3-9]\d{9}|0\d{2,3}-?\d{7,8}|4\d{2}-?\d{3}-?\d{4}|95\d{3,5})/g;
const BANKCARD_RE = /\b(?:\d[ -]?){16,19}\b/g;
const QRCODE_RE = /(?:收款码|付款码|二维码.{0,6}(?:扫|扫一扫)|扫码支付)/g;

/** 域名归一：小写、去端口、去主要前缀 */
export function normalizeDomain(rawUrl: string): string | null {
  try {
    const host = new URL(rawUrl).hostname.toLowerCase().replace(/^www\./, "");
    return host || null;
  } catch {
    return null;
  }
}

/** 话术指纹：把文本归一（去空白/标点/URL/数字）后取短哈希，刻画话术骨架 */
export function fingerprintText(text: string): string {
  const skeleton = (text ?? "")
    .replace(URL_RE, " ")
    .replace(/https?:\/\/\S+/g, " ")
    .replace(/[\d٠-٩]+/g, "#")
    .replace(/[^\u4e00-\u9fa5a-zA-Z#]/g, "")
    .slice(0, 200)
    .toLowerCase();
  if (skeleton.length < 6) return "";
  return createHash("sha1").update(skeleton).digest("hex").slice(0, 12);
}

export function extractEntities(text: string): Entity[] {
  const out: Entity[] = [];
  const seen = new Set<string>();
  const push = (type: EntityType, value: string) => {
    const key = `${type}:${value}`;
    if (!seen.has(key)) {
      seen.add(key);
      out.push({ type, value });
    }
  };

  for (const m of (text ?? "").matchAll(URL_RE)) {
    const domain = normalizeDomain(m[0]);
    if (domain) push("domain", domain);
  }
  for (const m of (text ?? "").matchAll(PHONE_RE)) push("phone", m[0].replace(/[-\s]/g, ""));
  for (const m of (text ?? "").matchAll(BANKCARD_RE)) {
    const digits = m[0].replace(/[^\d]/g, "");
    if (digits.length >= 16 && digits.length <= 19) push("bankcard", digits);
  }
  if (QRCODE_RE.test(text ?? "")) {
    const fp = fingerprintText(text);
    if (fp) push("qrcode", `qr-${fp.slice(0, 8)}`);
  }
  const fp = fingerprintText(text);
  if (fp) push("fingerprint", fp);
  return out;
}

/** 把实体键格式化为稳定 ID（type:value） */
export function entityKey(e: Entity): string {
  return `${e.type}:${e.value}`;
}
