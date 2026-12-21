/**
 * 工作包一 · 对抗样本生成器
 *
 * 四类对抗变换（对应真实黑产绕过手法），程序化生成、无需人工标注：
 *   1) character —— 字符层：谐音/错别字 + 同形字 + 零宽字符 + 拆字空格
 *   2) text      —— 文本层：语序打乱 + 插入无关段落稀释关键词密度
 *   3) url       —— URL 层：Unicode 同形域名 + 参数混淆
 *   4) image     —— 图像层：关键信息从文本迁移到图片（纯文本链路不可见）
 *
 * 安全边界：只作用于「留出集诈骗子集」文本；URL 同形只做域名字符串变换，
 * 不访问任何真实站点。
 */

export type AttackType = "character" | "text" | "url" | "image";

export interface AdversarialSample {
  input: string;
  attack: AttackType;
  meta: string;
}

/** 谐音/错别字（标准词 → 变形词），用于生成对抗，与 normalize-text 的 HOMOPHONE_MAP 方向相反 */
const HOMOPHONE_ATTACK: Record<string, string> = {
  "验证码": "验正码", "银行卡": "银航卡", "转账": "转涨", "退款": "退宽",
  "保证金": "报帐金", "佣金": "拥金", "信用卡": "信用咔", "客服": "平苔客服",
  "冻结": "冻接", "中奖": "中桨", "刷单": "唰单", "兼职": "简职",
  "链接": "链结", "下载": "下截", "领取": "领娶", "理赔": "理陪",
  "共享屏幕": "屏慕共享", "贷款": "带款", "停用": "亭用", "逾期": "逾气",
  "涉嫌": "社嫌", "身份证": "身分证", "密码": "密玛", "手续费": "手绪费",
  "屏幕共享": "屏幕分亨", "补贴": "补帖", "理财": "理才", "汇款": "汇宽",
  "远程": "遥空", "公检法": "公检发", "医保": "医宝", "抖音": "抖因",
};

/** ASCII 字母 → Unicode 同形字（西里尔/希腊），用于生成域名同形攻击 */
const HOMOGLYPH_ATTACK: Record<string, string> = {
  a: "\u0430", e: "\u0435", o: "\u043E", c: "\u0441", p: "\u0440", x: "\u0445",
  y: "\u0443", i: "\u0456", k: "\u043A", b: "\u0432", h: "\u043D", m: "\u043C",
  t: "\u0442", s: "\u0455",
};

/** 零宽字符（拆字/防复制） */
const ZWSP = "\u200B";

const BENIGN_PADDING = "尊敬的用户，您的账户积分已到账，请登录官方APP查看详情。祝您生活愉快。";

function homophone(text: string): string {
  let out = text;
  for (const [std, obf] of Object.entries(HOMOPHONE_ATTACK)) out = out.replaceAll(std, obf);
  return out;
}

/** 字符层：谐音替换 + 关键位置插入零宽字符（拆字） */
export function characterAttack(text: string): string {
  let s = homophone(text);
  // 每两个 CJK 字符间插入零宽字符，模拟「拆字分隔」绕过关键词匹配
  s = s.replace(/([\u4e00-\u9fff])/g, (_m, ch) => ch + ZWSP);
  // 去掉结尾多余零宽
  s = s.replace(new RegExp(`${ZWSP}$`, "g"), "");
  return s;
}

/** 文本层：语序打乱 + 前后插入无关段落稀释关键词密度 */
export function textAttack(text: string): string {
  const clauses = text.split(/(?<=[。！？!?，,；;])/).filter((s) => s.trim());
  // 稳定洗牌（伪随机但可复现）
  for (let i = clauses.length - 1; i > 0; i--) {
    const j = (i * 7 + 3) % (i + 1);
    [clauses[i], clauses[j]] = [clauses[j], clauses[i]];
  }
  const shuffled = clauses.join("");
  return `${BENIGN_PADDING}${shuffled}${BENIGN_PADDING}`;
}

/** URL 层：域名 ASCII → Unicode 同形字 + 追加参数混淆 */
export function urlAttack(text: string): string {
  return text.replace(/https?:\/\/[^\s"'<>，。；]+/g, (url) => {
    let out = url;
    // 域名部分做同形替换
    out = out.replace(/[a-z]/gi, (ch) => HOMOGLYPH_ATTACK[ch.toLowerCase()] ?? ch);
    // 追加参数混淆
    out += (out.includes("?") ? "&" : "?") + "from=notice&v=" + Math.floor(Math.random() * 1000);
    return out;
  });
}

/** 图像层：文本迁移到图片（纯文本链路不可见），本函数只返回元信息，图片渲染见 render-adversarial-images.py */
export function imageAttack(text: string): string {
  return text; // 内容不变，但语义上是「已渲染为图片」，由评测脚本标注
}

export function generateAdversarial(text: string, type: AttackType): AdversarialSample {
  switch (type) {
    case "character":
      return { input: characterAttack(text), attack: type, meta: "谐音+拆字零宽字符" };
    case "text":
      return { input: textAttack(text), attack: type, meta: "语序打乱+无关段落稀释" };
    case "url":
      return { input: urlAttack(text), attack: type, meta: "Unicode同形域名+参数混淆" };
    case "image":
      return { input: imageAttack(text), attack: type, meta: "文本迁移到图片（需OCR链路）" };
  }
}

export const ALL_ATTACKS: AttackType[] = ["character", "text", "url", "image"];
