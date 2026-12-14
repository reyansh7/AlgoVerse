import type { OutputView } from "./protocol";

/**
 * Text as a person reads it: line endings normalised and terminal colour codes removed. Nothing else
 * is changed, and the text is only ever drawn as text (never as markup).
 */
export function readable(text: string): string {
  return text
    .replace(/\x1b\[[0-9;?]*[ -/]*[@-~]/g, "")
    .replace(/\r\n/g, "\n")
    .replace(/\r/g, "\n");
}

const LABEL: Record<OutputView["stream"], string> = { stdout: "Standard output", stderr: "Standard error" };

/** What the program wrote to stdout and stderr over the whole run, as recorded. */
export function OutputPanel({ output, complete }: { output: OutputView[] | undefined; complete: boolean }) {
  const streams = (["stdout", "stderr"] as const).map((s) => output?.find((o) => o.stream === s));
  if (!streams[0] && !streams[1]) {
    return (
      <p className="io-empty" data-testid="output-empty">
        {complete ? "No output was recorded for this run." : "No output yet. It is recorded when the program finishes."}
      </p>
    );
  }
  return (
    <div className="io" data-testid="output">
      <p className="io-note">The whole run, not tied to the current step.</p>
      {streams.map((o, i) =>
        o ? (
          <section key={o.stream} className={`io-stream ${o.stream}`} aria-label={LABEL[o.stream]} data-testid={`output-${o.stream}`}>
            <h4>{LABEL[o.stream]}<span className="io-bytes">{o.bytes.toLocaleString()} bytes</span></h4>
            <pre tabIndex={0}>{readable(o.text)}</pre>
            {o.truncated && <p className="io-warn">Cut: only the start is shown, and the recording says it is incomplete.</p>}
            {o.lossy && <p className="io-warn">Some bytes were not valid UTF-8 and appear as the replacement character.</p>}
          </section>
        ) : (
          <p key={i === 0 ? "stdout" : "stderr"} className="io-none">{LABEL[i === 0 ? "stdout" : "stderr"]}: nothing written.</p>
        ),
      )}
    </div>
  );
}
