// src/lib/agent/intent.ts —— 意图信号（补关键词的盲区）
//
// 背景：漏报分析显示 69% 的漏报是「规则弱信号 + 检索未达阈值」——
// 这些话术往往用词温和（没有「理赔」「中奖」这类高危词），但意图很明确：
// 要凭证、要转账、制造紧迫、催你点链接。
//
// 这里不看单个词，而看「意图组合」：
//   凭证类名词（银行卡/验证码/密码/身份证） × 索取动作（提供/填写/发送/告知）
//   资金类（转账/汇款/安全账户/解冻/验资）
//   紧迫类（24小时/立即/否则/停用/冻结/逾期）
//   行动类（点击链接/扫码/下载APP/加微信）

export interface IntentSignals {
  /** 是否在索取凭证类信息 */
  credential: boolean;
  /** 是否涉及转账/账户操作 */
  transfer: boolean;
  /** 是否制造紧迫感 */
  urgency: boolean;
  /** 是否催促执行动作 */
  action: boolean;
  /** 是否利诱（红包/免费/返利/抽奖等） */
  lure: boolean;
  /** 0~1 综合意图分 */
  score: number;
  /** 命中的组合说明，用于证据节点与解释 */
  hits: string[];
}

const CREDENTIAL_NOUNS = /银行卡|卡号|验证码|短信码|密码|身份证|证件号|支付密码|人脸|刷脸/;
const REQUEST_VERBS = /提供|填写|输入|发送|告知|上报|提交|上传|报一下|发一下|给我/;
const TRANSFER_WORDS = /转账|汇款|打款|安全账户|解冻|验资|保证金|刷流水|充值|垫付|缴纳/;
const URGENCY_WORDS = /24小时|48小时|立即|马上|尽快|否则|逾期|停用|冻结|注销|失效|最后|限时|即将/;
const ACTION_WORDS = /点击链接|点击|扫码|二维码|下载APP|下载app|下载应用|加微信|加QQ|关注公众号/;
const LURE_WORDS = /领红包|返利|佣金|抽奖|中奖|领奖|提额|秒到账|稳赚|日结|高薪/;

export function analyzeIntent(text: string): IntentSignals {
  const hits: string[] = [];

  const credential = CREDENTIAL_NOUNS.test(text) && REQUEST_VERBS.test(text);
  if (credential) hits.push("索取凭证类信息（银行卡/验证码/密码/身份证 + 提供/填写）");

  const transfer = TRANSFER_WORDS.test(text);
  if (transfer) hits.push("涉及资金转移或账户操作（转账/解冻/验资/保证金）");

  const urgency = URGENCY_WORDS.test(text);
  if (urgency) hits.push("制造紧迫感（限时/否则停用/冻结/逾期）");

  const action = ACTION_WORDS.test(text);
  if (action) hits.push("催促执行动作（点击链接/扫码/下载APP/加好友）");

  const lure = LURE_WORDS.test(text);
  if (lure) hits.push("利诱（红包/免费/返利/佣金/抽奖/高薪）");

  // 权重：凭证索取与资金操作是最强信号；紧迫、行动与利诱属于辅助信号
  let score = 0;
  if (credential) score += 0.45;
  if (transfer) score += 0.4;
  if (urgency) score += 0.15;
  if (action) score += 0.15;
  if (lure) score += 0.3;
  // 凭证 + 行动（常见钓鱼组合）额外加成
  if (credential && action) score += 0.1;
  // 利诱 + 行动（扫码领红包/点击领奖）额外加成
  if (lure && action) score += 0.1;

  return {
    credential,
    transfer,
    urgency,
    action,
    lure,
    score: Number(Math.min(1, score).toFixed(3)),
    hits,
  };
}

/** 意图分达到该阈值即视为「有风险信号」，用于补关键词盲区 */
export const INTENT_RISK_THRESHOLD = 0.55;
