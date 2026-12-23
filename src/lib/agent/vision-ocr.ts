// src/lib/agent/vision-ocr.ts —— 服务端 OCR（图像层对抗缓解闭环 · P0-A）
//
// 现有 screenshot-ocr.ts 是浏览器端 tesseract.js（依赖 window / createImageBitmap），
// 评测与自动触发在 Node 端跑不了。这里提供 Node 端可用的 OCR：
//   - 复用 public/ocr/ 下的 chi_sim + eng 语言数据（prepare-ocr.mjs 生成）
//   - 单例 worker，避免每次识别都重新加载 WASM
//   - 失败时返回 source:"none"，调用方自行降级并标注「建议上传原图」
//
// 安全边界：OCR 只是把图片转录为文本，转录结果作为「不可信数据」进入现有
// 归一化/规则/RAG 链路，不单独产生结论。

import path from "node:path";

export interface VisionOcrResult {
  text: string;
  source: "tesseract" | "none";
  error?: string;
}

type TesseractWorker = { recognize: (input: string | Buffer, opts?: unknown, conf?: unknown) => Promise<{ data: { text: string } }>; terminate: () => Promise<unknown> };

let workerPromise: Promise<TesseractWorker> | null = null;

async function getWorker(): Promise<TesseractWorker> {
  if (!workerPromise) {
    workerPromise = (async () => {
      const { createWorker } = await import("tesseract.js");
      const worker = await createWorker(["chi_sim", "eng"], 1, {
        langPath: path.join(process.cwd(), "public", "ocr"),
        cachePath: path.join(process.cwd(), ".safeagent-data", "ocr-cache"),
      });
      return worker as unknown as TesseractWorker;
    })().catch((err) => {
      workerPromise = null;
      throw err;
    });
  }
  return workerPromise;
}

/** 中文相邻字之间的空格去除（与浏览器端截图识别一致） */
function compactChinese(value: string): string {
  return value.replace(/(?<=\p{Script=Han})[ \t]+(?=\p{Script=Han})/gu, "");
}

/** 从图片路径恢复文本（服务端 OCR） */
export async function recoverTextFromImage(imagePath: string): Promise<VisionOcrResult> {
  try {
    const worker = await getWorker();
    const { data } = await worker.recognize(imagePath, {}, { blocks: true });
    const text = compactChinese(data.text ?? "").trim();
    return { text, source: "tesseract" };
  } catch (error) {
    return {
      text: "",
      source: "none",
      error: error instanceof Error ? error.message : "OCR 失败",
    };
  }
}

/** 显式关闭 OCR worker，避免 tesseract.js 的 WASM 线程挂住 Node 事件循环导致进程不退出 */
export async function terminateOcrWorker(): Promise<void> {
  if (!workerPromise) return;
  const pending = workerPromise;
  workerPromise = null;
  try {
    const worker = await pending;
    await worker.terminate();
  } catch {
    /* worker 已退出或加载失败，忽略 */
  }
}
