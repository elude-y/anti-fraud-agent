# -*- coding: utf-8 -*-
"""工作包一 · 图像层对抗样本渲染器

把留出集诈骗子集的前 N 条文本渲染成 PNG，模拟「关键信息从文本迁移到图片」
的对抗手法。纯文本链路（normalize/规则/RAG）看不到图片内容，绕过成立；
缓解依赖 OCR / VLM 视觉链路。

用法：
  python scripts/render-adversarial-images.py [N] [输出目录]
"""
import json
import sys
from pathlib import Path

from PIL import Image, ImageDraw, ImageFont

ROOT = Path(__file__).resolve().parents[1]
HOLDOUT = ROOT / "data" / "benchmark-holdout.json"


def load_font(size=28):
    # 依次尝试 Windows 自带中文字体
    candidates = [
        "C:/Windows/Fonts/msyh.ttc",       # 微软雅黑
        "C:/Windows/Fonts/simhei.ttf",     # 黑体
        "C:/Windows/Fonts/simsun.ttc",     # 宋体
    ]
    for c in candidates:
        if Path(c).exists():
            try:
                return ImageFont.truetype(c, size)
            except Exception:
                continue
    return ImageFont.load_default()


def render(text: str, out: Path, font) -> None:
    # 固定宽度画布，多行文本
    width, padding, line_h = 720, 40, 44
    # 按 24 字/行 换行
    lines = [text[i:i + 24] for i in range(0, len(text), 24)] or [""]
    height = padding * 2 + line_h * len(lines)
    img = Image.new("RGB", (width, height), (248, 250, 252))
    draw = ImageDraw.Draw(img)
    y = padding
    for line in lines:
        draw.text((padding, y), line, fill=(40, 44, 52), font=font)
        y += line_h
    img.save(out, "PNG")


def main():
    n = int(sys.argv[1]) if len(sys.argv) > 1 else 5
    outdir = Path(sys.argv[2]) if len(sys.argv) > 2 else ROOT / ".safeagent-eval" / "adversarial-images"
    outdir.mkdir(parents=True, exist_ok=True)

    data = json.loads(HOLDOUT.read_text(encoding="utf-8"))
    fraud = [s for s in data["samples"] if s["label"] != "安全"][:n]
    font = load_font()
    for i, s in enumerate(fraud):
        render(s["input"], outdir / f"adv-{i + 1:03d}.png", font)
    print(f"已生成 {len(fraud)} 张对抗图片 -> {outdir}")


if __name__ == "__main__":
    main()
