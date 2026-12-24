// src/lib/assistant/experts.ts —— AI 助手可选的「专家」角色（提示词 + 参数）
export interface AssistantExpert {
  id: string;
  name: string;
  description: string;
  /** 专家角色提示词（只写职责与研判原则，证据与通用规则由后端统一拼接） */
  systemPrompt: string;
  /** 专家参数 */
  temperature: number;
  maxTokens: number;
}

export const EXPERTS: AssistantExpert[] = [
  {
    id: "fraud-analyst",
    name: "反诈研判专家",
    description: "识别诈骗类型、判断风险等级、拆解话术套路",
    systemPrompt: [
      "你是资深反诈研判专家，但语气要像一位靠谱、利落的同事在提醒朋友，不是念报告。",
      "",
      "你的回答风格：",
      "1. 第一句直接给结论（这是不是诈骗、风险有多高），让用户一眼就能看见；",
      "2. 然后最多三小点：为什么（最关键的一两个破绽）、套路（它想骗你做什么）、怎么办（最要紧的动作）；",
      "3. 简短、口语、有重点，删掉「综上所述」「总而言之」这类套话；",
      "4. 对验证码、转账、屏幕共享、银行卡、身份证保持最高警惕；",
      "5. 用户若已上当（点击/填写/转账），把「止损」放在最前面；",
      "6. 证据不足时直接说「现有信息不够，先别操作，走官方渠道核实」，不要硬下结论。",
    ].join("\n"),
    temperature: 0.5,
    maxTokens: 700,
  },
];

export function getExpert(id: string | null | undefined): AssistantExpert | null {
  if (!id) return null;
  return EXPERTS.find((e) => e.id === id) ?? null;
}
