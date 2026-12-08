// scripts/check-evasion.ts —— 对抗样本自测（路线 A：检测准确率/逃逸对抗）
//
// 运行：npx tsx scripts/check-evasion.ts
// 覆盖：混淆归一化（谐音/拆字/全角/零宽/同形字/emoji）单元断言 + 规则打分端到端回归。
// 不联网（样本不含短链），可在离线环境跑。

import { normalizeText } from "../src/lib/agent/normalize-text";
import { normalize } from "../src/lib/agent/normalize";
import { computeRuleScore } from "../src/lib/agent/rules";

let passed = 0;
let failed = 0;

function check(name: string, actual: unknown, expected: unknown) {
  const ok = actual === expected;
  if (ok) {
    passed += 1;
    console.log(`  \u2713 ${name}`);
  } else {
    failed += 1;
    console.log(`  \u2717 ${name}\n      \u671f\u671b: ${JSON.stringify(expected)}\n      \u5b9e\u9645: ${JSON.stringify(actual)}`);
  }
}

async function main() {
  console.log("\n== normalizeText 单元断言 ==");
  check("拆字分隔符 验☆证·码", normalizeText("验☆证·码"), "验证码");
  check("谐音 验正码→验证码", normalizeText("验正码"), "验证码");
  check("谐音 信用咔→信用卡", normalizeText("信用咔"), "信用卡");
  check("谐音 报帐金→保证金", normalizeText("报帐金"), "保证金");
  check("谐音 平苔客服→平台客服", normalizeText("平苔客服"), "平台客服");
  check("零宽字符 验[ZWSP]证码", normalizeText("验\u200B证码"), "验证码");
  check("全角 ASCII ＵＳＤＴ→USDT", normalizeText("ＵＳＤＴ"), "USDT");
  check("全角标点 社保，已停用", normalizeText("社保，已停用"), "社保已停用");
  check("同形字 b[西里尔а]nk→bank", normalizeText("b\u0430nk"), "bank");
  check("同形字 [西里尔ЕТС]→ETC", normalizeText("\u0415\u0422\u0421"), "ETC");
  check("中文间句点 点.击.链.接", normalizeText("点.击.链.接"), "点击链接");
  check("emoji 分隔 验证🔒码", normalizeText("验证🔒码"), "验证码");
  check("负例 克服困难 不应变客服", normalizeText("克服困难"), "克服困难");

  console.log("\n== computeRuleScore 端到端 ==");
  const scamSplit = await normalize("您的验证·码已过期，点☆击☆链☆接领取");
  check("拆字诈骗 应≥0.5（强信号）", computeRuleScore(scamSplit) >= 0.5, true);

  const scamHomo = await normalize("您的银行卡出现盗刷，请报帐金解栋");
  check("谐音诈骗 应≥0.5（强信号）", computeRuleScore(scamHomo) >= 0.5, true);

  const scamShare = await normalize("共享屏幕远程控制你的手机");
  check("共享屏幕 应≥0.5（强信号）", computeRuleScore(scamShare) >= 0.5, true);

  const scamUsdt = await normalize("充值ＵＳＤＴ稳赚不赔");
  check("全角 USDT 应≥0.3（可疑）", computeRuleScore(scamUsdt) >= 0.3, true);

  const safePrevention = await normalize("反诈提醒：不要向陌生人提供验证码，不要转账");
  check("防骗提醒 应=0（不被误判）", computeRuleScore(safePrevention) === 0, true);

  const safeRoutine = await normalize("您的快递已签收，取件码1234");
  check("常规到账/签收通知 应=0", computeRuleScore(safeRoutine) === 0, true);

  console.log(`\n结果：${passed} 通过，${failed} 失败`);
  process.exit(failed ? 1 : 0);
}

main().catch((err) => {
  console.error("自测执行失败：", err);
  process.exit(1);
});
