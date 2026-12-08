import { isIP } from "node:net";
import { lookup } from "node:dns/promises";

const reservedSuffixes = [
  ".example",
  ".example.com",
  ".example.net",
  ".example.org",
  ".example.cn",
  ".invalid",
  ".local",
  ".localhost",
  ".test",
];

const dynamicDnsSuffixes = [
  "nip.io",
  "sslip.io",
  "xip.io",
  "localtest.me",
  "lvh.me",
  "vcap.me",
];

function isDynamicDnsHostname(hostname: string) {
  const normalized = hostname.toLowerCase().replace(/\.$/, "");
  return dynamicDnsSuffixes.some((suffix) => normalized === suffix || normalized.endsWith("." + suffix));
}

export function isReservedAnalysisHost(hostname: string) {
  return reservedSuffixes.some((suffix) => hostname === suffix.slice(1) || hostname.endsWith(suffix));
}

function isPrivateIpv4(hostname: string) {
  const octets = hostname.split(".").map(Number);
  if (octets.length !== 4 || octets.some((item) => !Number.isInteger(item))) return false;
  const [a, b] = octets;
  return a === 10
    || a === 127
    || a === 0
    || (a === 169 && b === 254)
    || (a === 172 && b >= 16 && b <= 31)
    || (a === 192 && b === 168)
    || (a === 100 && b >= 64 && b <= 127);
}

function isPrivateIpv6(hostname: string) {
  const normalized = hostname.replace(/^\[|\]$/g, "").toLowerCase();
  return normalized === "::1"
    || normalized === "::"
    || normalized.startsWith("fc")
    || normalized.startsWith("fd")
    || normalized.startsWith("fe80:");
}

/** 判断解析出的地址是否私网/回环（含 IPv4 映射的 IPv6） */
export function isPrivateAddress(addr: string) {
  const raw = addr.replace(/^\[|\]$/g, "").toLowerCase();
  // IPv4-mapped IPv6 形如 ::ffff:127.0.0.1
  const mapped = raw.match(/::ffff:(\d+\.\d+\.\d+\.\d+)$/);
  if (mapped) return isPrivateIpv4(mapped[1]);
  const version = isIP(raw);
  if (version === 4) return isPrivateIpv4(raw);
  if (version === 6) return isPrivateIpv6(raw);
  return false;
}

/**
 * 解析域名并返回第一个公网 IP。
 * 任何私网/回环地址都直接抛错，调用方据此拒绝访问。
 */
export async function resolvePublicAddress(hostname: string): Promise<{ address: string; family: 4 | 6 }> {
  const normalizedHostname = hostname.replace(/^\[|\]$/g, "");
  if (isDynamicDnsHostname(normalizedHostname)) throw new Error("动态 DNS 域名不允许访问");
  const resolved = await lookup(normalizedHostname, { all: true });
  if (resolved.length === 0) throw new Error("域名无法解析");
  if (resolved.some((item) => isPrivateAddress(item.address))) {
    throw new Error("解析到私有/回环地址");
  }
  const publicAddr = resolved[0];
  if (!publicAddr || (publicAddr.family !== 4 && publicAddr.family !== 6)) {
    throw new Error("解析结果不是有效公网地址");
  }
  return { address: publicAddr.address, family: publicAddr.family };
}

export function extractHttpUrl(input: string) {
  const candidate = input.match(/https?:\/\/[^\s，。；;！!）)\]}]+/i)?.[0]
    ?? (/^[\w.-]+\.[a-z]{2,}(?:\/\S*)?$/i.test(input.trim()) ? `https://${input.trim()}` : "");

  if (!candidate) return null;

  try {
    const url = new URL(candidate);
    return url.protocol === "http:" || url.protocol === "https:" ? url : null;
  } catch {
    return null;
  }
}

export async function getExternalAnalysisSkipReason(url: URL | null): Promise<string | null> {
  if (!url) return "输入中没有可提交的 HTTP(S) 链接";

  const hostname = url.hostname.toLowerCase();
  if (hostname === "localhost" || hostname.endsWith(".localhost")) return "本地域名不会提交给外部服务";
  if (isReservedAnalysisHost(hostname)) {
    return "演示或保留域名不会提交给外部服务";
  }
  if (isDynamicDnsHostname(hostname)) {
    return "动态 DNS 域名不会提交给外部服务";
  }

  const ipVersion = isIP(hostname.replace(/^\[|\]$/g, ""));
  if (ipVersion === 4 && isPrivateIpv4(hostname)) return "私有 IPv4 地址不会提交给外部服务";
  if (ipVersion === 6 && isPrivateIpv6(hostname)) return "私有 IPv6 地址不会提交给外部服务";
  if (!hostname.includes(".") && ipVersion === 0) return "单标签内网域名不会提交给外部服务";

  // 关键：DNS 解析后逐个判私网，防止 nip.io / localtest.me 等公共域名解析到回环/内网绕过
  try {
    const resolved = await lookup(hostname, { all: true });
    if (resolved.some((item) => isPrivateAddress(item.address))) {
      return "解析到私有/回环地址的域名不会提交给外部服务";
    }
  } catch {
    return "域名无法解析，不会提交给外部服务";
  }

  return null;
}

export function redactUrlForDisplay(url: string) {
  try {
    const parsed = new URL(url);
    for (const key of [...parsed.searchParams.keys()]) {
      if (/token|code|key|password|passwd|otp|phone|mobile|idcard|card/i.test(key)) {
        parsed.searchParams.set(key, "[已脱敏]");
      }
    }
    parsed.username = "";
    parsed.password = "";
    return parsed.toString();
  } catch {
    return url;
  }
}
