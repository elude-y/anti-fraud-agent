// src/lib/screenshot-qr-server.ts —— 服务端二维码解码兜底（P5）
//
// 前端 jsQR 是单点（依赖浏览器 canvas），纯二维码/低对比码可能解码失败。
// 这里用 sharp 解码图片 → RGBA，再用 jsQR 解码二维码，作为服务端兜底。
// sharp 是 Next.js 的传递依赖，动态 import，缺失时优雅降级返回 null。

import jsQR from "jsqr";

type SharpFn = (input: Buffer) => {
  ensureAlpha: () => { raw: () => { toBuffer: (opts: { resolveWithObject: true }) => Promise<{ data: Buffer; info: { width: number; height: number } }> } };
};

let sharpImpl: SharpFn | null | undefined;

async function getSharp(): Promise<SharpFn | null> {
  if (sharpImpl === undefined) {
    try {
      const mod = await import("sharp");
      sharpImpl = ((mod as any).default ?? mod) as SharpFn;
    } catch {
      sharpImpl = null;
    }
  }
  return sharpImpl;
}

/** 服务端二维码解码：图片 Buffer → 解码文本；失败返回 null */
export async function decodeQrServerSide(imageBuffer: Buffer): Promise<string | null> {
  try {
    const sharp = await getSharp();
    if (!sharp) return null;
    const { data, info } = await sharp(imageBuffer).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
    const rgba = new Uint8ClampedArray(data.buffer, data.byteOffset, data.byteLength);
    const decoded = jsQR(rgba, info.width, info.height, { inversionAttempts: "attemptBoth" });
    return decoded?.data ?? null;
  } catch {
    return null;
  }
}
