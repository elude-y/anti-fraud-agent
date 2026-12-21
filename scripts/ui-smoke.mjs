import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { spawn } from "node:child_process";

const chromeCandidates = [
  "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe",
  "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe",
];
const chrome = chromeCandidates.find(existsSync);

if (!chrome) {
  throw new Error("未找到 Chrome 或 Edge，无法执行 UI 冒烟测试");
}

const port = Number(process.env.UI_DEBUG_PORT ?? 9339);
const baseUrl = (process.env.SAFEAGENT_BASE_URL ?? "http://localhost:3000").replace(/\/$/, "");
const profile = `${process.env.TEMP ?? "."}\\safeagent-ui-smoke-${process.pid}-${Date.now()}`;
const input = "https://claim-express.example.cn/refund";
const pageUrl = `${baseUrl}/analyze?input=${encodeURIComponent(input)}`;
const artifactsDirectory = new URL("../artifacts/", import.meta.url);
mkdirSync(artifactsDirectory, { recursive: true });
const browser = spawn(chrome, [
  "--headless=new",
  "--disable-gpu",
  "--no-first-run",
  "--window-size=1536,1000",
  `--remote-debugging-port=${port}`,
  `--user-data-dir=${profile}`,
  "about:blank",
], { stdio: "ignore", windowsHide: true });

const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function waitForDebugger() {
  for (let attempt = 0; attempt < 40; attempt += 1) {
    try {
      const response = await fetch(`http://127.0.0.1:${port}/json/version`);
      if (response.ok) return;
    } catch {
      // Chrome is still starting.
    }
    await delay(250);
  }
  throw new Error("浏览器调试端口未就绪");
}

function createCdpClient(socketUrl) {
  const socket = new WebSocket(socketUrl);
  let sequence = 0;
  const pending = new Map();

  socket.addEventListener("message", (event) => {
    const message = JSON.parse(String(event.data));
    if (!message.id || !pending.has(message.id)) return;
    const { resolve, reject } = pending.get(message.id);
    pending.delete(message.id);
    if (message.error) reject(new Error(message.error.message));
    else resolve(message.result);
  });

  const ready = new Promise((resolve, reject) => {
    socket.addEventListener("open", resolve, { once: true });
    socket.addEventListener("error", reject, { once: true });
  });

  return {
    ready,
    send(method, params = {}) {
      const id = ++sequence;
      return new Promise((resolve, reject) => {
        pending.set(id, { resolve, reject });
        socket.send(JSON.stringify({ id, method, params }));
      });
    },
    close() {
      socket.close();
    },
  };
}

async function evaluate(client, expression) {
  const result = await client.send("Runtime.evaluate", {
    expression,
    awaitPromise: true,
    returnByValue: true,
  });
  if (result.exceptionDetails) {
    const detail = result.exceptionDetails.exception?.description
      ?? result.exceptionDetails.text
      ?? "未知异常";
    throw new Error(`页面脚本执行失败：${detail}`);
  }
  return result.result.value;
}

try {
  await waitForDebugger();
  const targetResponse = await fetch(
    `http://127.0.0.1:${port}/json/new?${encodeURIComponent("about:blank")}`,
    { method: "PUT" },
  );
  const target = await targetResponse.json();
  const client = createCdpClient(target.webSocketDebuggerUrl);
  await client.ready;
  await client.send("Runtime.enable");
  await client.send("Page.enable");
  await client.send("Page.navigate", { url: pageUrl });

  for (let attempt = 0; attempt < 120; attempt += 1) {
    const ready = await evaluate(client, "document.readyState === 'complete'");
    if (ready) break;
    await delay(200);
  }
  let hydrated = false;
  for (let attempt = 0; attempt < 50; attempt += 1) {
    hydrated = await evaluate(client, `(() => {
      const textarea = document.querySelector('textarea');
      const button = [...document.querySelectorAll('button')]
        .find((item) => item.textContent.includes('启动智能研判'));
      return Boolean(textarea?.value.includes('claim-express') && button && !button.disabled);
    })()`);
    if (hydrated) break;
    await delay(200);
  }
  if (!hydrated) {
    const diagnostic = await evaluate(client, `({
      href: location.href,
      text: document.body?.innerText.slice(0, 500) ?? '',
    })`);
    throw new Error(`页面尚未完成交互水合：${JSON.stringify(diagnostic)}`);
  }

  const clicked = await evaluate(client, `(() => {
    const button = [...document.querySelectorAll('button')]
      .find((item) => item.textContent.includes('启动智能研判'));
    if (!button) return false;
    button.click();
    return true;
  })()`);
  if (!clicked) {
    const diagnostic = await evaluate(client, `({
      href: location.href,
      text: document.body.innerText.slice(0, 500),
    })`);
    throw new Error(`未找到启动智能研判按钮：${JSON.stringify(diagnostic)}`);
  }

  let state;
  for (let attempt = 0; attempt < 120; attempt += 1) {
    await delay(300);
    state = await evaluate(client, `(() => {
      if (!document.body) return { text: '', saved: 0 };
      let saved = 0;
      try {
        saved = JSON.parse(localStorage.getItem('safeagent:history') || '[]').length;
      } catch {}
      return { text: document.body.innerText, saved };
    })()`);
    if ((state.text.includes("研判结论：诈骗") || state.text.includes("研判结论：高危")) && state.saved > 0) break;
  }

  let streamFinished = false;
  for (let attempt = 0; attempt < 20; attempt += 1) {
    streamFinished = await evaluate(client, `(() => {
      const button = [...document.querySelectorAll('button')]
        .find((item) => item.textContent.includes('启动智能研判'));
      return Boolean(button && !button.disabled);
    })()`);
    if (streamFinished) break;
    await delay(150);
  }

  const checks = {
    verdict: state.text.includes("研判结论：诈骗") || state.text.includes("研判结论：高危"),
    evidence: state.text.includes("离线模板与域名线索"),
    fallback: state.text.includes("Tier0 离线"),
    history: state.saved > 0,
    riskVisualization: state.text.includes("模板包含 4 类示例信号")
      && state.text.includes("攻击链推演")
      && state.text.includes("为什么判为危险"),
    snapshot: !state.text.includes("TIER0 模拟快照")
      && !state.text.includes("页面截图"),
    providerStatus: state.text.includes("URLScan")
      && state.text.includes("VirusTotal")
      && state.text.includes("Tier0"),
    streamFinished,
  };
  const snapshotId = await evaluate(client, `(() => {
    try {
      const history = JSON.parse(localStorage.getItem('safeagent:history') || '[]');
      return history[0]?.snapshotId ?? '';
    } catch {
      return '';
    }
  })()`);
  if (snapshotId) {
    await client.send("Page.navigate", {
      url: `${baseUrl}/analyze?replay=${encodeURIComponent(snapshotId)}`,
    });
    for (let attempt = 0; attempt < 25; attempt += 1) {
      await delay(200);
      const replayText = await evaluate(client, "document.body?.innerText ?? ''");
      if (replayText.includes("已载入") && replayText.includes("研判快照") && replayText.includes("离线模板与域名线索")) break;
    }
    const replayText = await evaluate(client, "document.body?.innerText ?? ''");
    checks.replay = replayText.includes("已载入") && replayText.includes("研判快照") && replayText.includes("离线模板与域名线索");
  } else {
    checks.replay = false;
  }

  await client.send("Page.navigate", { url: `${pageUrl}&autorun=1` });
  for (let attempt = 0; attempt < 90; attempt += 1) {
    await delay(300);
    const autorunState = await evaluate(client, `(() => ({
      value: document.querySelector('textarea')?.value ?? '',
      text: document.body?.innerText ?? '',
    }))()`);
    if (autorunState.value.includes("claim-express") && autorunState.text.includes("研判结论：诈骗")) {
      checks.autorun = true;
      break;
    }
  }
  checks.autorun ??= false;

  const initialInspector = await evaluate(client, `(() => ({
    hasDetailTitle: document.body.innerText.includes("Agent 研判详情"),
    defaultEvidence: document.querySelector("#inspector-tab-evidence")?.getAttribute("aria-selected") === "true",
    hasTabs: ["证据链", "Agent 轨迹", "运行指标"].every((label) => [...document.querySelectorAll("[role=tab]")].some((item) => item.textContent.includes(label))),
    citationButtons: document.querySelectorAll("[class*=citationRefs] button").length,
  }))()`);
  checks.inspectorTabs = initialInspector.hasDetailTitle && initialInspector.defaultEvidence && initialInspector.hasTabs;
  checks.citations = initialInspector.citationButtons > 0;

  await evaluate(client, `document.querySelector("#inspector-tab-trace")?.click()`);
  await delay(180);
  const tracePanelText = await evaluate(client, "document.body.innerText");
  checks.agentTrace = tracePanelText.includes("可审计执行摘要") && tracePanelText.includes("案例库检索") && tracePanelText.includes("反思自检");
  const traceScreenshot = await client.send("Page.captureScreenshot", { format: "png", fromSurface: true });
  writeFileSync(new URL("../artifacts/review-agent-trace.png", import.meta.url), Buffer.from(traceScreenshot.data, "base64"));

  await evaluate(client, `document.querySelector("#inspector-tab-metrics")?.click()`);
  await delay(180);
  const metricsPanelText = await evaluate(client, "document.body.innerText");
  checks.runMetrics = metricsPanelText.includes("受控补查")
    && metricsPanelText.includes("工具调用")
    && metricsPanelText.includes("专用模型")
    && metricsPanelText.includes("执行轨迹")
    && metricsPanelText.includes("/5 次");
  const metricsScreenshot = await client.send("Page.captureScreenshot", { format: "png", fromSurface: true });
  writeFileSync(new URL("../artifacts/review-run-metrics.png", import.meta.url), Buffer.from(metricsScreenshot.data, "base64"));

  const citationClicked = await evaluate(client, `(() => { const button = document.querySelector("[class*=citationRefs] button"); if (!button) return false; button.click(); return true; })()`);
  await delay(180);
  checks.citationJump = citationClicked && await evaluate(client, `document.querySelector("#inspector-tab-evidence")?.getAttribute("aria-selected") === "true"`);

  const failed = Object.entries(checks).filter(([, value]) => !value).map(([key]) => key);
  if (failed.length) throw new Error(`UI 冒烟测试失败：${failed.join(", ")}`);

  const screenshot = await client.send("Page.captureScreenshot", {
    format: "png",
    fromSurface: true,
  });
  writeFileSync(
    new URL("../artifacts/review-analysis-result.png", import.meta.url),
    Buffer.from(screenshot.data, "base64"),
  );

  await evaluate(client, `(() => {
    const heading = [...document.querySelectorAll('h2')]
      .find((item) => item.textContent.includes('研判结论'));
    heading?.closest('aside')?.scrollIntoView({ block: 'center' });
    return true;
  })()`);
  await delay(250);
  const conclusionScreenshot = await client.send("Page.captureScreenshot", {
    format: "png",
    fromSurface: true,
  });
  writeFileSync(
    new URL("../artifacts/review-analysis-conclusion.png", import.meta.url),
    Buffer.from(conclusionScreenshot.data, "base64"),
  );

  await client.send("Emulation.setDeviceMetricsOverride", {
    width: 390,
    height: 844,
    deviceScaleFactor: 1,
    mobile: true,
  });
  await client.send("Page.navigate", {
    url: `${baseUrl}/analyze?input=${encodeURIComponent(input)}&autorun=1`,
  });
  let mobileText = "";
  for (let attempt = 0; attempt < 50; attempt += 1) {
    await delay(300);
    mobileText = await evaluate(client, "document.body?.innerText ?? ''");
    if (mobileText.includes("研判结论：诈骗") && mobileText.includes("离线模板与域名线索")) break;
  }
  checks.mobileResult = mobileText.includes("研判结论：诈骗")
    && mobileText.includes("离线模板与域名线索");
  if (!checks.mobileResult) throw new Error("移动端未完成研判结果渲染");

  const mobileLayout = await evaluate(client, `({
    viewport: document.documentElement.clientWidth,
    content: document.documentElement.scrollWidth,
  })`);
  if (mobileLayout.content > mobileLayout.viewport) {
    throw new Error(`移动端出现横向溢出：${JSON.stringify(mobileLayout)}`);
  }

  const mobileInspectorLayouts = await evaluate(client, `(async () => {
    const viewport = document.documentElement.clientWidth;
    const ids = ["evidence", "trace", "metrics"];
    const results = [];
    for (const id of ids) {
      document.querySelector("#inspector-tab-" + id)?.click();
      await new Promise((resolve) => setTimeout(resolve, 100));
      const button = document.querySelector("#inspector-tab-" + id);
      const panel = document.querySelector("#inspector-panel");
      const rect = button?.getBoundingClientRect();
      results.push({
        id,
        selected: button?.getAttribute("aria-selected") === "true",
        buttonInside: Boolean(rect && rect.left >= 0 && rect.right <= viewport),
        panelWidth: panel?.scrollWidth ?? 0,
        panelClientWidth: panel?.clientWidth ?? 0,
      });
    }
    document.querySelector("#inspector-tab-evidence")?.click();
    return { viewport, results };
  })()`);
  checks.mobileInspector = mobileInspectorLayouts.results.every((item) => item.selected
    && item.buttonInside
    && item.panelWidth <= item.panelClientWidth + 1);
  if (!checks.mobileInspector) throw new Error(`移动端研判详情标签异常：${JSON.stringify(mobileInspectorLayouts)}`);

  await evaluate(client, `(() => {
    const riskOverview = document.querySelector('[class*="riskOverview"]');
    riskOverview?.scrollIntoView({ block: 'center' });
    return true;
  })()`);
  await delay(250);
  const mobileScreenshot = await client.send("Page.captureScreenshot", {
    format: "png",
    fromSurface: true,
  });
  writeFileSync(
    new URL("../artifacts/review-mobile-final.png", import.meta.url),
    Buffer.from(mobileScreenshot.data, "base64"),
  );

  const fastInput = "骗子冒充快递，说包裹运输破损，要给理赔，不让用官方APP，诱导下载第三方陌生软件办理理赔，窃取手机信息。";
  await client.send("Emulation.clearDeviceMetricsOverride");
  await client.send("Page.navigate", {
    url: `${baseUrl}/analyze?input=${encodeURIComponent(fastInput)}&autorun=1`,
  });
  let fastText = "";
  for (let attempt = 0; attempt < 50; attempt += 1) {
    await delay(300);
    fastText = await evaluate(client, "document.body?.innerText ?? ''");
    if (fastText.includes("研判结论：诈骗") && fastText.includes("无需调用")) break;
  }
  checks.fastPathRendering = fastText.includes("综合研判依据")
    && fastText.includes("无需调用")
    && !fastText.includes("离线模板与域名线索");
  if (!checks.fastPathRendering) throw new Error("快速路径未正确渲染跳过状态和无沙箱结论");

  const noScreenshotInput = "https://neutral-review.test/";
  await client.send("Page.navigate", {
    url: `${baseUrl}/analyze?input=${encodeURIComponent(noScreenshotInput)}&autorun=1`,
  });
  let noScreenshotText = "";
  for (let attempt = 0; attempt < 50; attempt += 1) {
    await delay(300);
    noScreenshotText = await evaluate(client, "document.body?.innerText ?? ''");
    if (noScreenshotText.includes("研判结论：待核验") && noScreenshotText.includes("离线模板与域名线索")) break;
  }
  const noScreenshotLayout = await evaluate(client, `(() => {
    const grid = document.querySelector('[class*="sandboxGrid"]');
    const screenshot = document.querySelector('[class*="shotPanel"]');
    const redirect = document.querySelector('[class*="redirectPanel"]');
    return {
      hasScreenshotPanel: Boolean(screenshot),
      gridWidth: grid?.getBoundingClientRect().width ?? 0,
      redirectWidth: redirect?.getBoundingClientRect().width ?? 0,
    };
  })()`);
  checks.noScreenshotPlaceholder = noScreenshotText.includes("跳转链")
    && noScreenshotText.includes("数据来源")
    && !noScreenshotText.includes("页面截图")
    && !noScreenshotText.includes("未生成远程截图")
    && !noScreenshotLayout.hasScreenshotPanel
    && Math.abs(noScreenshotLayout.gridWidth - noScreenshotLayout.redirectWidth) < 2;
  if (!checks.noScreenshotPlaceholder) {
    throw new Error(`无截图状态仍显示截图区域：${JSON.stringify(noScreenshotLayout)}`);
  }

  await evaluate(client, "localStorage.removeItem('safeagent:assistant-messages')");
  await client.send("Page.navigate", { url: `${baseUrl}/assistant` });
  let assistantReady = false;
  for (let attempt = 0; attempt < 120; attempt += 1) {
    await delay(200);
    assistantReady = await evaluate(client, `(() => {
      const text = document.body?.innerText ?? '';
      const textarea = document.querySelector('textarea[aria-label="输入反诈问题"]');
      return text.includes('有什么可以帮你分析的？')
        && text.includes('新对话')
        && Boolean(textarea);
    })()`);
    if (assistantReady) break;
  }
  if (!assistantReady) throw new Error("AI 助手页面未正确渲染空状态和输入框");

  const suggestionClicked = await evaluate(client, `(() => {
    const button = [...document.querySelectorAll('button')]
      .find((item) => item.textContent.includes('陌生客服索要验证码'));
    if (!button) return false;
    button.click();
    return true;
  })()`);
  if (!suggestionClicked) throw new Error("AI 助手推荐问题不可点击");

  let assistantText = "";
  for (let attempt = 0; attempt < 70; attempt += 1) {
    await delay(300);
    assistantText = await evaluate(client, "document.body?.innerText ?? ''");
    if (assistantText.includes("陌生客服索要验证码") && assistantText.includes("验证码") && (assistantText.includes("官方") || assistantText.includes("客服"))) break;
  }
  checks.assistantConversation = assistantText.includes("陌生客服索要验证码")
    && assistantText.includes("验证码")
    && (assistantText.includes("官方") || assistantText.includes("客服"))
  if (!checks.assistantConversation) throw new Error("AI 助手未完成本地兜底对话");

  const assistantScreenshot = await client.send("Page.captureScreenshot", {
    format: "png",
    fromSurface: true,
  });
  writeFileSync(
    new URL("../artifacts/review-ai-assistant.png", import.meta.url),
    Buffer.from(assistantScreenshot.data, "base64"),
  );

  await client.send("Emulation.setDeviceMetricsOverride", {
    width: 390,
    height: 844,
    deviceScaleFactor: 1,
    mobile: true,
  });
  await client.send("Page.navigate", { url: `${baseUrl}/assistant` });
  await delay(500);
  const assistantMobileLayout = await evaluate(client, `({
    viewport: document.documentElement.clientWidth,
    content: document.documentElement.scrollWidth,
    hasComposer: Boolean(document.querySelector('textarea[aria-label="输入反诈问题"]')),
  })`);
  checks.assistantMobile = assistantMobileLayout.hasComposer
    && assistantMobileLayout.content <= assistantMobileLayout.viewport;
  if (!checks.assistantMobile) {
    throw new Error(`AI 助手移动端布局异常：${JSON.stringify(assistantMobileLayout)}`);
  }
  await client.send("Emulation.clearDeviceMetricsOverride");

  console.log(JSON.stringify({ ok: true, checks, savedHistory: state.saved, mobileLayout }, null, 2));
  client.close();
} finally {
  browser.kill();
}








