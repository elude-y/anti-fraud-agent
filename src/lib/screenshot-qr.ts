// src/lib/screenshot-qr.ts —— 截图二维码检测/解码
//
// 用 jsqr 在客户端解码二维码（纯 JS、零依赖、图片不出浏览器）。
// 先等比缩放到约 1200px 以内再解码，兼顾速度与精度；
// 支持正/反色（白底黑码 / 深色底白码），常见聊天截图两种都有。

import jsQR from "jsqr";

const MAX_EDGE = 1200;

export async function detectQrCodes(file: File): Promise<string[]> {
  try {
    const bitmap = await createImageBitmap(file);
    const scale = Math.min(1, MAX_EDGE / Math.max(bitmap.width, bitmap.height));
    const width = Math.max(1, Math.round(bitmap.width * scale));
    const height = Math.max(1, Math.round(bitmap.height * scale));

    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext("2d", { willReadFrequently: true });
    if (!ctx) return [];
    ctx.drawImage(bitmap, 0, 0, width, height);
    const imageData = ctx.getImageData(0, 0, width, height);
    bitmap.close();

    const decoded = jsQR(imageData.data, width, height, { inversionAttempts: "attemptBoth" });
    canvas.width = canvas.height = 0;
    return decoded?.data ? [decoded.data] : [];
  } catch {
    return [];
  }
}
