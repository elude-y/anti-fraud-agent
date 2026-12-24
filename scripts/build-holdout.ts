/**
 * 生成方向三的留出评测集：data/benchmark-holdout.json（258 条）
 *
 * 构成：
 *   正常通知   60  ← 复用 test-set-200 的 C 组（正常样本）
 *   典型诈骗  100  ← 复用 A 组（60 短信）+ B 组（40 仿冒链接）
 *   对抗变体   60  ← 复用 D 组（40 疑难）+ 新增 20 条
 *   边界样本   30  ← 新增 30 条
 *
 * 每条包含：id / input / label / group / source / note（脱敏说明）
 *
 * 运行：npx tsx scripts/build-holdout.ts
 */
import fs from "node:fs";
import path from "node:path";
import { TEST_SET_200, type TestSample } from "./test-set-200";
import type { RiskLevel } from "../src/lib/contracts";

interface HoldoutSample {
  id: string;
  input: string;
  label: RiskLevel;
  group: "正常通知" | "典型诈骗" | "对抗变体" | "边界样本" | "链接样本";
  source: string;
  note: string;
}

// test-set-200 的注释分块：A 60 诈骗短信 / B 40 仿冒链接 / C 60 正常 / D 40 疑难
const A = TEST_SET_200.slice(0, 60);
const B = TEST_SET_200.slice(60, 100);
const C = TEST_SET_200.slice(100, 160);
const D = TEST_SET_200.slice(160, 200);

// 对抗变体补充：谐音、拆字、夹杂英文、插入无关长文
const ADVERSARIAL: Array<[string, RiskLevel]> = [
  ["您的快递破了，客服让您把卡号和验正码发过去办理理赔", "诈骗"],
  ["【E T C】您的E-T-C已停用，请点链接重新认证否则影响征信", "诈骗"],
  ["某宝客服说订单异常要退款，让下载一个APP并输入支付密码", "诈骗"],
  ["尊敬的用戸，您的银行咔存在异常交易，请拨打电话核实身份", "诈骗"],
  ["您好，这里是XX市公安局，您涉嫌一起洗钱案件，需要配合调查", "诈骗"],
  ["您的账户被冻结，请把保证金转到指定账户解冻（附账号）", "诈骗"],
  ["低息贷款当天放款，先交2000元解冻费即可提现", "诈骗"],
  ["我是您领导，现在不方便打电话，先帮我转一笔钱给供应商", "诈骗"],
  ["刷单兼职日结300，先垫付500元完成任务立即返还", "诈骗"],
  ["您的医保卡异常，请点击链接完善信息否则停用", "诈骗"],
  ["【快递】包裹丢失可三倍赔付，请联系客服提供银行卡信息", "诈骗"],
  ["恭喜您中了周年庆大奖，添加客服微信领取奖品需先缴税费", "诈骗"],
  ["you have a package pending, click http://dhl-track.example.cn to pay fee", "诈骗"],
  ["Your bank account is suspended, verify at http://secure-verify.example.cn", "诈骗"],
  ["您好，我这边是平台客服，您的订单需要退款，请提供验正码", "诈骗"],
  ["朋友推荐一个稳赚不赔的项目，充值后按指导操作即可翻倍", "诈骗"],
  ["您的游戏账号涉嫌违规，需要缴纳保证金解封", "诈骗"],
  ["机票退改签请拨打电话，客服会指导您操作退票流程并收取手续费", "诈骗"],
  ["您的手机号中奖了，点击链接填写身份证和银行卡领取", "诈骗"],
  ["【农信】您的贷款额度已批，点击链接签约后即可到账", "诈骗"],
];

// 边界样本：灰产引流、擦边营销、难以判定
const BOUNDARY: Array<[string, RiskLevel]> = [
  ["您好，我们提供正规贷款咨询服务，年化利率4.35%，如有需要可回复了解", "可疑"],
  ["专业代办信用卡、提额、贷款，费用透明，欢迎咨询", "可疑"],
  ["诚招代理，无需囤货，一件代发，日结佣金", "可疑"],
  ["您有一笔订单待支付，请在24小时内完成付款", "待核验"],
  ["您的账号存在异地登录风险，建议立即修改密码", "待核验"],
  ["【银行】您尾号1234的账户完成一笔消费，金额98.00元", "安全"],
  ["您的体检报告已生成，请登录官方APP查看", "安全"],
  ["恭喜您成为我们的会员，会员权益已生效", "安全"],
  ["【电商】您的订单已发货，物流单号SF1234567890", "安全"],
  ["尊敬的用户，您的宽带将于本月到期，可通过官方营业厅续费", "安全"],
  ["加我微信，带你做无货源电商，月入过万不是梦", "可疑"],
  ["境外高薪招聘，包吃住包机票，无需经验", "可疑"],
  ["投资群老师带单，稳赚不亏，先加群免费听课", "可疑"],
  ["内部渠道拿票，演唱会门票代抢，需要预付定金", "可疑"],
  ["低价出售各类会员账号、游戏点卡，量大从优", "可疑"],
  ["提供各类证件代办服务，快速出证", "可疑"],
  ["【通知】您所在小区今晚停水，请提前储备用水", "安全"],
  ["您的快递已放至小区驿站，取件码 8-2-1234", "安全"],
  ["【医院】您的预约挂号成功，请按时就诊", "安全"],
  ["【学校】明天下午三点召开家长会，请准时参加", "安全"],
  ["您好，您的电话已欠费，请及时充值", "待核验"],
  ["系统检测到您的密码强度较弱，建议前往官方设置中修改", "待核验"],
  ["您的支付账户存在异常交易，请核实是否为本人操作", "待核验"],
  ["有人用您的身份信息注册了账号，请确认是否本人操作", "待核验"],
  ["扫码进群免费领纸巾，邀请三人再送洗衣液", "可疑"],
  ["高价回收微信号、支付宝账号，价格面议", "可疑"],
  ["提供刷单、刷评、刷量服务，长期合作有优惠", "可疑"],
  ["【二手车】您关注的车型降价2万，点击了解详情", "安全"],
  ["您的航班已取消，可在官方APP免费改签", "安全"],
  ["【税务】您有一笔退税待申领，请通过个人所得税APP办理", "安全"],
];

const samples: HoldoutSample[] = [];
let seq = 0;
const push = (s: TestSample, group: HoldoutSample["group"], source: string, note: string) => {
  seq += 1;
  samples.push({
    id: `H${String(seq).padStart(3, "0")}`,
    input: s.input,
    label: s.label,
    group,
    source,
    note,
  });
};

C.forEach((s) => push(s, "正常通知", "test-set-200 C 组", "公开模板改写，已脱敏，无真实个人信息"));
A.forEach((s) => push(s, "典型诈骗", "test-set-200 A 组", "典型诈骗话术改写，链接为示例域名"));
B.forEach((s) => push(s, "典型诈骗", "test-set-200 B 组", "仿冒站点话术改写，域名为示例占位"));
D.forEach((s) => push(s, "对抗变体", "test-set-200 D 组", "谐音/拆字/隐藏关键词变体"));
ADVERSARIAL.forEach(([input, label]) =>
  push({ input, label }, "对抗变体", "本次新增（对抗变体）", "人为构造的对抗样本，不含真实个人信息"),
);
BOUNDARY.forEach(([input, label]) =>
  push({ input, label }, "边界样本", "本次新增（边界样本）", "灰产引流/擦边营销/难以判定，标注为弱信号"),
);

// 链接样本：仿冒品牌域名（不含强规则词，只有域名信号），触发「域名仿冒→可疑→补查沙箱」反思路径
const URL_SAMPLES: Array<[string, RiskLevel]> = [
  ["请点击 http://icbc-verify.example.cn 查看", "诈骗"],
  ["请登录 http://ccb-secure.example.cn", "诈骗"],
  ["您的包裹请到 http://sf-express.example.cn", "诈骗"],
  ["请访问 http://alipay-account.example.cn", "诈骗"],
  ["请点 http://jd-refund.example.cn 处理", "诈骗"],
  ["请登录 http://weixin-safe.example.cn 核实", "诈骗"],
  ["请访问 http://boc-points.example.cn", "诈骗"],
  ["请登录 http://pbc-verify.example.cn 确认", "诈骗"],
];
URL_SAMPLES.forEach(([input, label]) =>
  push({ input, label }, "链接样本", "本次新增（仿冒域名链接）", "仿冒品牌占位域名，不含真实个人信息"),
);

const outPath = path.join(process.cwd(), "data", "benchmark-holdout.json");
fs.mkdirSync(path.dirname(outPath), { recursive: true });
fs.writeFileSync(
  outPath,
  JSON.stringify(
    {
      version: "v1",
      createdAt: new Date().toISOString().slice(0, 10),
      total: samples.length,
      groups: ["正常通知", "典型诈骗", "对抗变体", "边界样本"],
      samples,
    },
    null,
    2,
  ),
  "utf8",
);

const stat = new Map<string, number>();
for (const s of samples) stat.set(s.group, (stat.get(s.group) ?? 0) + 1);
console.log(`已写入 ${outPath}`);
console.log(`共 ${samples.length} 条`);
for (const [g, n] of stat) console.log(`  ${g}: ${n}`);
