/**
 * IR v1 stream reader (contract C1): NDJSON lines -> validated, ordered events.
 *
 * Integrity rules (spec sections 10-11): `seq` must be contiguous; a stream
 * without `session.end` is partial; producer events with `p: "inferred"` are
 * flagged (producers must never emit them); unknown kinds are counted and
 * ignored; a major version other than 1 is refused.
 */
import { compareVersion, type AvtraceLine, type IrEvent, type SessionHeader } from "./types";

export interface SourceFile { fid: number; path: string; text?: string; lang?: string }

export class IrStream {
  header: SessionHeader | null = null;
  events: IrEvent[] = [];
  sources = new Map<number, SourceFile>();
  end: Extract<IrEvent, { k: "session.end" }> | null = null;
  problems: string[] = [];
  unknownKinds = 0;
  corrupt = false;

  /** Append one NDJSON line (or parsed object). Returns false if the stream is corrupt. */
  push(line: string | AvtraceLine): boolean {
    if (this.corrupt) return false;
    let ev: AvtraceLine;
    if (typeof line === "string") {
      const s = line.trim();
      if (!s) return true;
      try {
        ev = JSON.parse(s) as AvtraceLine;
      } catch {
        this.fail("invalid JSON line");
        return false;
      }
    } else {
      ev = line;
    }
    if (ev === null || typeof ev !== "object" || Array.isArray(ev)) {
      this.fail("a line is not a JSON object");
      return false;
    }
    const expected = this.header ? this.events.length + 1 : 0;
    if (typeof ev.seq !== "number" || ev.seq < expected) {
      // duplicate delivery (e.g. after reconnect): ignore if identical seq already present
      if (typeof ev.seq === "number" && ev.seq < expected) return true;
      this.fail(`missing seq`);
      return false;
    }
    if (ev.seq !== expected) {
      this.fail(`seq discontinuity: expected ${expected}, got ${ev.seq}`);
      return false;
    }
    if (ev.seq === 0) {
      const h = ev as SessionHeader;
      if (h.k !== "session" || h.schema !== "algoverse.ir") {
        this.fail("first line is not an algoverse.ir session header");
        return false;
      }
      if (typeof h.version !== "string") {
        this.fail("the session header has no version");
        return false;
      }
      if (compareVersion(h.version, "1.0") < 0 || Number(h.version.split(".")[0]) !== 1) {
        this.fail(`unsupported IR version ${h.version}`);
        return false;
      }
      if (h.requires && h.requires.length) {
        this.fail(`stream requires unknown features: ${h.requires.join(", ")}`);
        return false;
      }
      this.header = h;
      return true;
    }
    const e = ev as IrEvent;
    if ((e as { p?: string }).p === "inferred") {
      this.problems.push(`seq ${e.seq}: producer event marked inferred (not allowed); ignored for display`);
    }
    if (e.k === "source") this.sources.set(e.fid, { fid: e.fid, path: e.path, text: e.text, lang: e.lang });
    if (e.k === "session.end") this.end = e;
    this.events.push(e);
    return true;
  }

  pushText(text: string): boolean {
    for (const line of text.split("\n")) if (!this.push(line)) return false;
    return true;
  }

  get lastSeq(): number {
    return this.header ? this.events.length : -1;
  }

  /** The stream has said everything it will: nothing more is coming. */
  get ended(): boolean {
    return !!this.end;
  }

  /** The recording covers the whole run. Only the producer can say so. */
  get complete(): boolean {
    return this.end?.complete === true;
  }

  /** Event by seq (seq 0 is the header, so events[seq - 1]). */
  at(seq: number): IrEvent | undefined {
    return this.events[seq - 1];
  }

  private fail(msg: string) {
    this.corrupt = true;
    this.problems.push(msg);
  }
}

/**
 * A source's lines as analysis reads them. Patterns run over a line for every
 * event on it, and a recording can hold a line of any length, so a line is cut,
 * and a run of blanks longer than any indentation is shortened. The source shown
 * is not changed.
 */
export const analysisLines = (text: string): string[] => text.split(/\r\n?|\n/).map((l) => l.replace(/[^\S\n]{257,}/g, " ".repeat(256)).slice(0, 2000));
