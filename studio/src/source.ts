/**
 * Where events come from: the local hub (SSE over fetch so the token travels in
 * a header, never a query string; resumes with Last-Event-ID) or a dropped
 * .avtrace file. A token in the URL fragment is moved to sessionStorage for
 * this tab and stripped from the address bar; a one-time launch code stays
 * there until the hub has answered for it, so a reload cannot lose it.
 */
export type LinkStatus = "idle" | "connecting" | "live" | "reconnecting" | "complete" | "offline" | "unreachable" | "denied" | "file";

/** A failed fetch with no HTTP status: nothing is listening. A 404 is the hub, not this. */
export function isUnreachable(err: unknown): boolean {
  if (err instanceof TypeError) return true;
  const msg = err instanceof Error ? err.message : "";
  return /failed to fetch|networkerror|econnrefused|fetch failed/i.test(msg);
}

export interface HubParams { session: string | null; token: string | null; code: string | null }

/** Remove a secret from the address bar, leaving the rest of the fragment. */
function strip(key: "token" | "code") {
  const h = new URLSearchParams(location.hash.replace(/^#/, ""));
  if (!h.has(key)) return;
  h.delete(key);
  history.replaceState(null, "", `${location.pathname}${location.search}${h.toString() ? "#" + h : ""}`);
}

export function readParams(): HubParams {
  const h = new URLSearchParams(location.hash.replace(/^#/, ""));
  let token = h.get("token");
  let session = h.get("session");
  const code = h.get("code");
  if (token) {
    try {
      sessionStorage.setItem("algoverse.token", token);
    } catch {
      /* storage disabled: keep in memory */
    }
  } else {
    try {
      token = sessionStorage.getItem("algoverse.token");
    } catch {
      token = null;
    }
  }
  if (h.has("token")) strip("token");
  if (!session) session = null;
  return { session, token, code };
}

/** The browser was launched with a one-time code, not the token. A spent code
 *  (a reload) leaves whatever token this tab already holds. */
export async function redeemCode(code: string, held: string | null): Promise<string | null> {
  try {
    const r = await fetch("/v1/redeem", { method: "POST", body: code, headers: { "Content-Type": "text/plain" }, cache: "no-store" });
    if (!r.ok) {
      strip("code"); // refused: spent or expired, and of no further use
      return held;
    }
    const token = String((await r.json()).token);
    try {
      sessionStorage.setItem("algoverse.token", token);
    } catch {
      /* storage disabled: keep in memory */
    }
    strip("code");
    return token;
  } catch {
    return held;
  }
}

export async function latestSession(token: string): Promise<string | null> {
  const r = await fetch("/v1/sessions", { headers: { "X-Algoverse-Token": token }, cache: "no-store" });
  if (!r.ok) return null;
  const body = (await r.json()) as { sessions?: { id: string; created?: number; updated?: number }[] };
  const list = body.sessions ?? [];
  if (!list.length) return null;
  return list[list.length - 1].id;
}

/**
 * Follow a session's event stream until `event: end`. Calls onLines with raw
 * NDJSON lines (the worker validates them). Reconnects with Last-Event-ID.
 */
export async function follow(
  session: string,
  token: string,
  onLines: (lines: string[]) => void,
  onStatus: (s: LinkStatus) => void,
  signal: AbortSignal,
): Promise<void> {
  let last = -1;
  let failures = 0;
  onStatus("connecting");
  while (!signal.aborted) {
    try {
      const headers: Record<string, string> = { "X-Algoverse-Token": token, Accept: "text/event-stream" };
      if (last >= 0) headers["Last-Event-ID"] = String(last);
      const res = await fetch(`/v1/sessions/${encodeURIComponent(session)}/stream`, { headers, cache: "no-store", signal });
      if (res.status === 401 || res.status === 403) {
        onStatus("denied");
        return;
      }
      if (res.status === 404) throw new Error("HTTP 404");
      if (!res.ok || !res.body) throw new Error(`HTTP ${res.status}`);
      onStatus("live");
      failures = 0;
      const reader = res.body.getReader();
      const dec = new TextDecoder("utf-8");
      let buf = "";
      for (;;) {
        const { value, done } = await reader.read();
        if (done) break;
        buf += dec.decode(value, { stream: true });
        const batch: string[] = [];
        let cut: number;
        let ended = false;
        while ((cut = buf.indexOf("\n\n")) >= 0) {
          const block = buf.slice(0, cut);
          buf = buf.slice(cut + 2);
          let id: string | null = null;
          let event = "message";
          const data: string[] = [];
          for (const ln of block.split("\n")) {
            if (ln.startsWith("id:")) id = ln.slice(3).trim();
            else if (ln.startsWith("event:")) event = ln.slice(6).trim();
            else if (ln.startsWith("data:")) data.push(ln.slice(5).replace(/^ /, ""));
          }
          if (event === "end") {
            ended = true;
            break;
          }
          if (event !== "message" || !data.length) continue;
          batch.push(data.join("\n"));
          if (id !== null && /^\d+$/.test(id)) last = Number(id);
        }
        if (batch.length) onLines(batch);
        if (ended) {
          onStatus("complete");
          reader.cancel().catch(() => undefined);
          // The program has finished. Keep the hub alive while this page is open.
          const beat = window.setInterval(() => {
            if (signal.aborted) {
              window.clearInterval(beat);
              return;
            }
            fetch("/v1/health", { headers: { "X-Algoverse-Token": token }, cache: "no-store" }).catch(() => undefined);
          }, 20_000);
          signal.addEventListener("abort", () => window.clearInterval(beat), { once: true });
          return;
        }
      }
      throw new Error("stream closed");
    } catch (err) {
      if (signal.aborted) return;
      failures++;
      const missing = err instanceof Error && err.message === "HTTP 404";
      if (isUnreachable(err)) onStatus("unreachable");
      else if (missing) onStatus(failures > 8 ? "offline" : "reconnecting");
      else onStatus(failures > 40 ? "offline" : failures > 3 ? "reconnecting" : "connecting");
      if ((isUnreachable(err) && failures > 8) || failures > 40 || (missing && failures > 8)) return;
      await new Promise((r) => setTimeout(r, Math.min(1500, 100 * failures)));
    }
  }
}

/** A recording larger than this, unpacked, is not opened: a few bytes of gzip can hold gigabytes. */
const MAX_FILE_BYTES = 512 * 1024 * 1024;

/** Read a dropped or opened trace. Supports gzip when the browser does. */
export async function readFileText(file: File, limit = MAX_FILE_BYTES): Promise<string> {
  const tooLarge = () => new Error(`${file.name} holds more than ${Math.ceil(limit / 1048576)} MiB and was not opened.`);
  if (file.name.endsWith(".gz") && "DecompressionStream" in globalThis) {
    let size = 0;
    const bounded = new TransformStream<Uint8Array, Uint8Array>({
      transform(chunk, out) {
        size += chunk.byteLength;
        if (size > limit) out.error(tooLarge());
        else out.enqueue(chunk);
      },
    });
    try {
      return await new Response(file.stream().pipeThrough(new DecompressionStream("gzip")).pipeThrough(bounded)).text();
    } catch (err) {
      // A browser reports a failed stream in its own words ("Failed to fetch"), not in ours.
      throw size > limit ? tooLarge() : err;
    }
  }
  if (file.size > limit) throw tooLarge();
  return await file.text();
}
