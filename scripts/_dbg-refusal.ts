import { normalize } from "../src/lib/agent/normalize";
import { computeRuleScore } from "../src/lib/agent/rules";
import { computeConfidence } from "../src/lib/agent/confidence";
import { deriveVerdict } from "../src/lib/agent/synthesize";
import { decideRefusal, DEFAULT_CALIBRATION } from "../src/lib/agent/calibration";
import { rag_search } from "../src/lib/rag/retrieve";

const texts = [
  "您的快递丢失，请联系客服申请三倍理赔，点击：http://loss-claim.example.cn",
  "【顺丰】您的包裹在运输途中破损，请点击链接申请理赔：http://claim-sf.example.cn",
  "【银行】您尾号1234的账户完成一笔消费，金额98.00元",
];

(async () => {
  console.log("DEFAULT_CALIBRATION:", JSON.stringify(DEFAULT_CALIBRATION));
  for (const t of texts) {
    const n = await normalize(t);
    const rule = computeRuleScore(n);
    const rag = await rag_search(n.raw);
    const conf = computeConfidence(rag.topSimilarity, rag.labelAgreement, rag.coverageScore, rule);
    const verdict = deriveVerdict(conf, rag.matches, null);
    const hasTrusted = rag.matches.some((m) => m.similarity >= 0.6);
    const refusal = decideRefusal({
      score: conf.score,
      verdict,
      hasTrustedMatch: hasTrusted,
      hasSandbox: false,
      ruleScore: rule,
    });
    console.log(
      `rule=${rule.toFixed(2)} score=${conf.score.toFixed(3)} verdict=${verdict} trusted=${hasTrusted} → refused=${refusal.refused} ${refusal.reason.slice(0, 30)}`,
    );
  }
})();
