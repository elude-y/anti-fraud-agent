/**
 * 验证 rerank 的 LLM 超时改动：
 *   ① 用「故意不响应」的本地服务冒充 DeepSeek，测实际超时时间是否收敛到新上限
 *   ② 断言超时后返回的排序与「纯混合打分」完全一致（即结论不受影响）
 *
 * 运行：npx tsx scripts/verify-rerank-timeout.ts
 */
import http from "node:http";
import type { RagMatch } from "../src/lib/contracts";

process.env.DEEPSEEK_API_KEY = "test-key";
process.env.DEEPSEEK_BASE_URL = "http://127.0.0.1:3999/v1";

const server = http.createServer(() => {
  /* 故意不响应，触发客户端超时 */
});

const MATCHES: RagMatch[] = [
  {
    caseId: "c1",
    title: "冒充快递客服谎称包裹破损理赔",
    category: "快递理赔",
    riskLabel: "诈骗",
    content: "对方称包裹破损可三倍理赔，要求填写银行卡号与验证码。",
    similarity: 0.82,
    source: "测试",
  },
  {
    caseId: "c2",
    title: "ETC 停用短信诱导认证",
    category: "ETC",
    riskLabel: "诈骗",
    content: "短信称 ETC 已停用，点击链接认证否则影响征信。",
    similarity: 0.64,
    source: "测试",
  },
  {
    caseId: "c3",
    title: "银行账户到账通知",
    category: "正常通知",
    riskLabel: "安全",
    content: "您的账户完成一笔消费。",
    similarity: 0.41,
    source: "测试",
  },
];

async function main() {
  await new Promise<void>((resolve) => server.listen(3999, "127.0.0.1", resolve));

  const { rerank, hybridRerank } = await import("../src/lib/rag/rerank");
  const query = "您的快递破损可以三倍理赔，请填写银行卡号和验证码";

  // ① 计时：LLM 调用应在新超时（2500ms）附近放弃
  const t0 = Date.now();
  const result = await rerank(query, { matches: MATCHES, topSimilarity: 0.82, labelAgreement: 0.8, coverageScore: 0.7 });
  const elapsed = Date.now() - t0;

  // ② 断言：超时放弃后，排序应与纯混合打分一致
  const expected = hybridRerank(query, MATCHES).map((m) => m.caseId).join(",");
  const actual = result.matches.map((m) => m.caseId).join(",");

  console.log(`LLM 重排耗时：${elapsed}ms（新上限 2500ms）`);
  console.log(`混合打分排序：${expected}`);
  console.log(`超时后排序：  ${actual}`);
  console.log(`排序一致：${expected === actual ? "✅ 是（结论不受影响）" : "❌ 否"}`);
  console.log(`耗时落在预期区间：${elapsed >= 2400 && elapsed <= 3200 ? "✅ 是" : `⚠️ 否（${elapsed}ms）`}`);

  server.close();
}

main().catch((e) => {
  console.error("验证失败:", e);
  process.exit(1);
});
