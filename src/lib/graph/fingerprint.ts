// 话术指纹（聚类版）：用「意图签名」代替逐字哈希
//
// 文档里指纹来自 embedding 聚类。当前离线环境没有可用的 embedding 服务，
// 改用确定性近似：按「案件类别 + 意图组合签名」聚类。
// 同一类诈骗 + 同一套意图组合（要凭证/要转账/制造紧迫/催行动）→ 视为同一话术指纹，
// 这样图谱里会出现「同话术复用」的连接，而不是每个案件一个孤立指纹。

const CREDENTIAL_NOUNS = /银行卡|卡号|验证码|短信码|密码|身份证|证件号|支付密码|人脸|刷脸/;
const REQUEST_VERBS = /提供|填写|输入|发送|告知|上报|提交|上传|报一下|发一下|给我/;
const TRANSFER_WORDS = /转账|汇款|打款|安全账户|解冻|验资|保证金|刷流水|充值|垫付|缴纳/;
const URGENCY_WORDS = /24小时|48小时|立即|马上|尽快|否则|逾期|停用|冻结|注销|失效|最后|限时|即将/;
const ACTION_WORDS = /点击链接|点击|扫码|二维码|下载APP|下载app|下载应用|加微信|加QQ|关注公众号/;

export interface IntentSignature {
  credential: boolean;
  transfer: boolean;
  urgency: boolean;
  action: boolean;
  /** 形如 "C1T0U1A1" 的组合签名 */
  code: string;
}

export function intentSignature(text: string): IntentSignature {
  const credential = CREDENTIAL_NOUNS.test(text) && REQUEST_VERBS.test(text);
  const transfer = TRANSFER_WORDS.test(text);
  const urgency = URGENCY_WORDS.test(text);
  const action = ACTION_WORDS.test(text);
  const code = `${credential ? "C1" : "C0"}${transfer ? "T1" : "T0"}${urgency ? "U1" : "U0"}${action ? "A1" : "A0"}`;
  return { credential, transfer, urgency, action, code };
}

/** 话术指纹值：类别 + 意图签名（确定性、可解释） */
export function clusterFingerprint(category: string, text: string): string {
  const sig = intentSignature(text);
  const cat = (category || "未分类").trim();
  return `${cat}-${sig.code}`;
}
