import StreamDemo from "@/components/stream-demo";

export default function StreamDemoPage() {
  return (
    <main style={{ maxWidth: 960, margin: "0 auto", padding: 24 }}>
      <h1 style={{ fontSize: 22, margin: "12px 0 4px" }}>实时流式研判（P0-B 演示）</h1>
      <p style={{ color: "#7b899f", fontSize: 13, marginBottom: 16 }}>
        播放一段模拟「刷单返利」通话字幕流，观察风险曲线逐句爬升，并在施压/收割阶段弹出阻断预警。
      </p>
      <StreamDemo />
    </main>
  );
}
