/**
 * M6: /trace is retired on architecture/v1. Studio is the player.
 * This route stays so existing links do not 404. Learn is unchanged.
 */
export default function TraceRetiredPage() {
  return (
    <main style={{ maxWidth: 640, margin: "12vh auto", padding: "0 24px", fontFamily: "ui-sans-serif, system-ui, sans-serif", lineHeight: 1.5 }}>
      <p style={{ letterSpacing: "0.08em", textTransform: "uppercase", fontSize: 12, color: "#667" }}>Algoverse</p>
      <h1 style={{ fontSize: 28, letterSpacing: "-0.02em" }}>The /trace player has moved</h1>
      <p>
        Interactive replay now lives in <strong>Algoverse Studio</strong>. Open
        an <code>.avtrace</code> recording, or a legacy v0.x JSON trace, in
        Studio (it starts automatically when you run a traced program, or open
        a saved file from the Studio toolbar).
      </p>
      <p>
        This page is a compatibility notice so older links keep working. The
        Learn pages are unchanged. See <code>docs/architecture/MIGRATION-studio.md</code>.
      </p>
    </main>
  );
}
