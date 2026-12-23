// src/lib/agent/rules.ts —— 规则信号：把规范化输入转成 [0,1] 的规则分
import type { NormalizedInput } from './normalize';
import { normalizeText } from './normalize-text';

const STRONG_RISK = ['银行卡', '身份证', '验证码', '冻结', '解冻', '扣款', '逾期', '保证金', '安全账户', '盗刷', '检察院', '涉嫌', '涉案', '远程核查', '远程操控', '共享屏幕', '屏幕共享', '远程控制', '远程协助', '百万保障', '数字人民币', '数字钱包', '征信', '人脸识别', '裸聊', '通缉', '洗钱'];
const MEDIUM_RISK = ['理赔', '退款', '中奖', '过期', '贷款', '刷单', '兼职', '点击链接', '领取', '兑换', '理财', '投资', '稳赚', '补贴', '补助', '就医补助', '社保', '医保', '认领', '培训费', '服装费', '报名费', '高薪', '入职培训', '抖音客服', '抖店', '京东白条', '京东金条', '花呗', '借呗', '微粒贷', '退改签', '杀猪盘', '网恋', '博彩', '虚拟币', 'usdt', '佣金', '返利', '垫付', '误开通', '无货源电商', '月入过万', '代抢', '预付定金', '内部渠道', '证件代办', '出证', '扫码进群', '裂变'];

export function isPreventionNotice(input: NormalizedInput): boolean {
  if (input.urls.length) return false;
  const clauses = input.raw.trim().replace(/^【?(?:校园|社区|银行)?(?:(?:反诈|防诈|防骗|安全)(?:宣传|警示|提示|提醒)|安全课)】?[:：]?\s*/, "")
    .split(/[，,。！!；;\n]+/).map((clause) => clause.trim()).filter(Boolean);
  return clauses.length > 0 && clauses.every((clause) =>
    /^(?:请)?(?:不要|切勿|勿|严禁|拒绝|谨防|警惕)/.test(clause)
    && !/(?:但是|不过|而是|改用|改为|务必|请.{0,4}(?:先|把|点击|访问|转账|扫码)|立即办理)/.test(clause)
  );
}

export function isRoutineNotice(input: NormalizedInput): boolean {
  if (input.urls.length) return false;
  const text = normalizeText(input.raw);
  if (/(?:转账|汇款|垫付|保证金|手续费|退款|理赔|异常|冻结|验证码|密码|银行卡|下载|添加|扫码|联系|核验|上传|安装|访问|点击|支付|寄回)/.test(text)) return false;
  return /(?:快递|包裹).*(?:已签收|已送达|已到.{0,12}驿站|取件码)/.test(text)
    || /(?:工资|薪资).*(?:已到账|已入账)/.test(text);
}

/**
 * 证据不足模板：账号/订单/费用状态通知，既可能正常也可能钓鱼，缺关键上下文。
 * 命中且无强风险信号时路由到「待核验」，而不是硬判安全或硬判诈骗。
 */
export function isUncertainNotice(text: string): boolean {
  const t = text ?? "";
  return /(?:订单.{0,8}(?:待支付|未付款|未支付|待付款))|(?:异地登录)|(?:登录.{0,6}异常)|(?:密码强度)|(?:修改密码)|(?:已?欠费)|(?:支付账户.{0,8}异常)|(?:账户.{0,8}异常交易)|(?:身份(?:信息)?.{0,6}(?:被?注册))/.test(t);
}

/**
 * 正常通知保护：官方 APP/官网查询、体检报告、订单发货、航班改签、税务退税等常规通知，
 * 不含索要凭证/转账/威胁时，视为正常通知，阻断风险 RAG 覆盖（防止 H227 体检/订单发货被误报）。
 */
export function isNormalAppNotice(text: string): boolean {
  const t = text ?? "";
  const hasNormalTheme = /体检报告|订单.{0,6}发货|物流单号|航班.{0,6}(?:取消|延误|改签)|退税|个人所得税APP|官方APP|官网|官方渠道|官方小程序/.test(t);
  const hasCredentialRequest = /转账|汇款|验证码|密码|卡号|付款|支付|提供|填写|输入|发送|告知|提交|上传|点击链接|扫码|下载|添加|解冻|冻结|逾期|威胁|起诉|账户异常|认证|核验|核实/.test(t);
  return hasNormalTheme && !hasCredentialRequest;
}

export function computeRuleScore(input: NormalizedInput): number {
  // 先做谐音/拆字归一化，让「身 份 证」「点☆击☆领☆取」「理才」也能命中规则词
  if (isPreventionNotice(input) || isRoutineNotice(input)) return 0;
  // 归一化后统一转小写，让 ASCII 关键词（usdt 等）不区分大小写命中；中文无大小写不受影响
  const text = normalizeText(input.raw).toLowerCase();
  let score = 0;
  if (STRONG_RISK.some((k) => text.includes(k))) score += 0.5; // 索要敏感信息 = 强信号
  if (MEDIUM_RISK.some((k) => text.includes(k))) score += 0.3; // 常见诈骗话术
  if (input.resolvedUrls.length > 0) score += 0.3;                  // 命中短链
  if (/(?:验证|核验|点击|账户异常).{0,35}(?:转账|汇款|打款)/.test(text)
    || /(?:转账|汇款|打款).{0,20}(?:验证|核验|解冻)/.test(text)) {
    score = Math.max(score, 0.5);
  }
  // 冒充领导/熟人：领导/老板/经理 + 转账/汇款/转钱（「先帮我转一笔钱给供应商」）
  if (/领导|老板|经理|主任/.test(text) && /(?:转账|汇款|打款|转.{0,3}钱|转.{0,3}款)/.test(text)) {
    score = Math.max(score, 0.5);
  }
  // 点击诱导：请点/点击/点开/访问 + 链接或查看（如「请点 g5d.cn 查看」「点击链接领取」）
  if (/(?:请点|点击|点开|访问|打开|戳|进).{0,12}(?:链接|网址|查看|办理|领取|兑换|核验|认证)/.test(text)
    || /(?:请点|点击|点开)\s*[a-zA-Z0-9]/.test(text)) {
    score = Math.max(score, 0.4);
  }
  if (input.urls.length > 0) score += 0.1;                          // 含链接

  // 到账/入账/收款通知本身是正常短信；但若命中其它风险词（贷款/理财/投资/验证码等）则不是普通到账通知，不降权
  const isArrivalNotice = /到账|入账|收款|余额变动/.test(text);
  const hasOtherRisk = [...STRONG_RISK, ...MEDIUM_RISK].some((k) => k !== "银行卡" && k !== "身份证" && text.includes(k));
  if (isArrivalNotice && !hasOtherRisk) {
    score = Math.max(0, score - 0.5);
  }

  return Math.min(1, score);
}
