// src/lib/agent/vision-guard.ts —— VLM 提示词与视觉线索后处理（P4/P5）
//
// P4：VLM 误标「冒充官方平台身份」——提示词把「自称官方/引导官方渠道」当冒充，
//     缺正反例校准。修复：VLM_SYSTEM_PROMPT 明确「自称官方非风险」「仿冒须基于矛盾证据」，
//     normalizeVisualClues 过滤无矛盾证据的官方自称误报线索。
// P5：纯/残二维码漏检——VLM 只 OCR 不解码二维码。修复：提示词要求标注「二维码不完整」，
//     assessQrIntegrity 基于线索框位置/尺寸 + 是否解码判定完整性。

export const VLM_SYSTEM_PROMPT = `你是反诈截图视觉分析助手。请从图片中提取文字与风险线索。

【判定原则 - 重要】
1. "自称官方"本身不是风险证据。正常政务/银行/运营商官网也会写"国家政务服务平台""官方渠道""客服热线"。
2. 判定"仿冒/冒充官方"必须基于【矛盾证据】，至少满足其一：
   - 品牌名称与域名/网址明显不符（如"顺丰"却用 sf-claim.top 之类非官方域名）
   - 要求提供身份证号、银行卡号、短信验证码、人脸，或要求转账/汇款到"安全账户"
   - 诱导点击陌生链接、下载非应用商店 App、开启屏幕共享
   - 制造紧迫感（限时、逾期冻结/停用）并伴随上述敏感索取
3. "请通过官方渠道办理""官方App查询""客服热线12345""无需点击链接"属于【安全正向信号】，不得标注为风险线索。
4. 每条 clues 的 label 必须客观描述画面内容；仅在存在上述矛盾证据时，才可写"疑似仿冒"。

【正例（应判无风险，clues 可为空或只给中性描述）】
- "国家政务服务平台 / 欢迎访问官方政务服务门户 / 请通过官方渠道办理 / 客服热线12345"
- "【税务局】个税汇算已办理完成，请到个人所得税官方App查询，无需点击任何链接"

【反例（应判风险，给出具体线索）】
- "顺丰速运理赔中心 / 领取理赔金298元 / 扫码添加专员 / 需身份证号银行卡号验证码 / 限时30分钟"
- "银行账户涉洗钱将被冻结 / 点击链接转入安全账户"

【二维码完整性】
若图中二维码被裁切、遮挡、模糊或定位角缺失，必须在 clues 中标注"二维码不完整，无法扫码核验"，
不得笼统标注"二维码"暗示可正常扫码。

【输出格式】
严格返回 JSON：{"text": "识别到的全部文字", "clues": [{"label": "...", "x":0..1,"y":0..1,"width":0..1,"height":0..1}], "truncated": false}`;

const FALSE_IMPERSONATION_RE = /冒充官方平台身份|自称官方|官方政务服务|引导通过官方渠道|提供客服热线/i;
const POSITIVE_SIGNAL_RE = /官方渠道|官方App|客服热线|无需点击|办理完成/;

/** P4 后处理：滤掉把正常官方表述当冒充的误报线索 */
export function normalizeVisualClues<T extends { label: string }>(
  clues: T[],
  ocrText: string,
): { clues: T[]; dropped: string[] } {
  const hasPositive = POSITIVE_SIGNAL_RE.test(ocrText);
  const hasInducement = /验证码|银行卡|转账|安全账户|扫码|下载|屏幕共享|限时|冻结|理赔金/i.test(ocrText);
  const dropped: string[] = [];

  const kept = clues.filter((c) => {
    if (FALSE_IMPERSONATION_RE.test(c.label) && hasPositive && !hasInducement) {
      dropped.push(c.label);
      return false;
    }
    return true;
  });
  return { clues: kept, dropped };
}

export interface QrIntegrity {
  detected: boolean;
  complete: boolean;
  decodedText: string;
  reason: string;
  hint: string;
}

/** P5 二维码完整性检测：基于 VLM 线索框位置/尺寸 + 是否成功解码 */
export function assessQrIntegrity(
  qrClues: Array<{ x: number; y: number; width: number; height: number }>,
  decodedText: string,
): QrIntegrity {
  const detected = qrClues.length > 0 || decodedText.length > 0;
  if (!detected) {
    return {
      detected: false,
      complete: false,
      decodedText: "",
      reason: "未识别到文字、二维码或线索",
      hint: "若图片含二维码，请重新拍摄完整、清晰的二维码，或改用「本机识别文字」；纯二维码无法核验时请勿盲扫。",
    };
  }
  const box = qrClues[0];
  const clipped =
    box &&
    (box.x < 0.01 || box.y < 0.01 || box.x + box.width > 0.99 || box.y + box.height > 0.99 || box.width < 0.18 || box.height < 0.18);

  if (!decodedText) {
    return {
      detected: true,
      complete: false,
      decodedText: "",
      reason: clipped ? "二维码疑似被裁切/遮挡或不完整，无法解码" : "检测到二维码但未能解码，可能模糊或分辨率不足",
      hint: "二维码不完整或无法解码，请勿盲扫；请上传完整清晰的二维码截图。",
    };
  }
  return { detected: true, complete: true, decodedText, reason: "二维码已完整解码", hint: "" };
}
