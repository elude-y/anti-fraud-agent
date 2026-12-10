/** 视觉研判模块自测：启发式路径 + 交叉验证逻辑 */
import { analyzeVision, describeVision } from "../src/lib/sandbox/vision";

const CASES = [
  {
    name: "仿冒银行（文本含品牌但域名非官方）",
    url: "http://icbc-secure.example.cn/login",
    domText: "中国工商银行 安全登录 请填写银行卡号 密码 验证码",
    title: "工商银行网银登录",
  },
  {
    name: "正常域名",
    url: "https://www.icbc.com.cn/login",
    domText: "中国工商银行 个人网银登录",
    title: "中国工商银行",
  },
  {
    name: "无品牌但索要敏感信息",
    url: "http://claim.example.cn",
    domText: "请填写您的银行卡号与短信验证码，24小时内处理，否则停用",
    title: "理赔中心",
  },
  {
    name: "空页面",
    url: "https://example.com",
    domText: "",
    title: "",
  },
];

(async () => {
  for (const c of CASES) {
    const finding = await analyzeVision({
      screenshotPath: null,
      domText: c.domText,
      title: c.title,
      url: c.url,
    });
    console.log(
      [
        c.name,
        `source=${finding.source}`,
        `impersonation=${finding.brandImpersonation}`,
        `brand=${finding.brand ?? "-"}`,
        `sensitive=${finding.sensitiveForm}`,
        `urgency=${finding.urgency}`,
        `→ ${describeVision(finding)}`,
      ].join(" | "),
    );
  }
})();
