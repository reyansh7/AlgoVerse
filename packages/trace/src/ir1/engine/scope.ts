/**
 * Where each step ran: the calls and loop passes around it. Overview playback
 * groups steps by this. Nothing is renumbered or dropped.
 */
import { frameIndex, type FrameState, type State } from "../replay";
import { bodyEnd } from "./loops";

export interface CallScope {
  kind: "call";
  key: string;
  name: string;
  /** compiler-made scope (module, lambda, comprehension): not a call the reader made */
  implicit: boolean;
  args?: string;
  result?: string;
  unwound?: boolean;
}

export interface PassScope {
  kind: "pass";
  key: string;
  head: number;
  end: number;
  k: number;
  item?: string;
  value?: string;
  /** the body ran. A header check that ended the loop is not a pass. */
  entered: boolean;
}

export type Scope = CallScope | PassScope;

/** Every step keeps the scopes around it, so a very deep stack is grouped by its outer calls and passes. */
const MAX_SCOPES = 64;

const LOOP = /^\s*(for|while)\b/;
const VARIABLE = /^\s*for\s+([A-Za-z_]\w*)\s+in\b|^\s*for\s*\(\s*(?:[\w:<>,[\]]+[\s*&]+)+([A-Za-z_]\w*)\s*[=:]/;

export class ScopeTracker {
  private calls = new Map<number, CallScope>();
  private open = new Map<number, PassScope[]>(); // per frame, outermost first
  private last = new Map<number, number>();
  private headers = new Map<string, number | null>(); // fid:line -> last body line
  /** frame -> the outer calls around it, itself included, and the frame it was found standing on */
  private chains = new Map<number, { below: number | undefined; frames: FrameState[] }>();

  constructor(private line: (fid: number, l: number) => string | undefined, private lines: (fid: number) => string[]) {}

  call(fr: number, name: string, implicit: boolean): CallScope {
    let call = this.calls.get(fr);
    if (!call) this.calls.set(fr, (call = { kind: "call", key: `c${fr}`, name, implicit }));
    return call;
  }

  private bodyOf(fid: number, l: number): number | null {
    const key = `${fid}:${l}`;
    let end = this.headers.get(key);
    if (end === undefined) {
      const found = LOOP.test(this.line(fid, l) ?? "") ? bodyEnd(this.lines(fid), l) : l;
      this.headers.set(key, (end = found > l ? found : null));
    }
    return end;
  }

  /** Feed one executed line. `value` reads a local of that frame as it is shown. */
  step(fr: number, fid: number, l: number, value: (name: string) => string | undefined): void {
    const previous = this.last.get(fr);
    this.last.set(fr, l);
    let passes = (this.open.get(fr) ?? []).filter((p) => l >= p.head && l <= p.end);
    const end = this.bodyOf(fid, l);
    if (end !== null && previous !== l) {
      const at = passes.findIndex((p) => p.head === l);
      const k = at < 0 ? 0 : passes[at].k + 1;
      if (at >= 0) passes = passes.slice(0, at);
      const outer = passes.at(-1)?.key ?? `c${fr}`;
      const match = VARIABLE.exec(this.line(fid, l) ?? "");
      passes = [...passes, { kind: "pass", key: `${outer}/${l}.${k}`, head: l, end, k, item: match?.[1] ?? match?.[2], entered: false }];
    }
    for (const p of passes) {
      if (l <= p.head || p.entered) continue;
      p.entered = true;
      if (p.item) p.value = value(p.item);
    }
    this.open.set(fr, passes);
  }

  /**
   * The calls around the frame at `at`, outermost first, `MAX_SCOPES` at most. Remembered for each frame,
   * so that a step deep in a recursion does not walk the whole stack again.
   */
  private chain(state: State, at: number): FrameState[] {
    const missing: { frame: FrameState; below: number | undefined }[] = [];
    let held: FrameState[] = [];
    for (let i = at; i >= 0;) {
      const frame = state.frames[i];
      // The recorded caller when there is one, so another thread's frames are not ancestors.
      let caller = i - 1;
      if (frame.parent !== undefined) while (caller >= 0 && state.frames[caller].fr !== frame.parent) caller--;
      const below = caller >= 0 ? state.frames[caller].fr : undefined;
      const known = this.chains.get(frame.fr);
      if (known && known.below === below) {
        held = known.frames;
        break;
      }
      missing.push({ frame, below });
      i = caller;
    }
    for (let k = missing.length - 1; k >= 0; k--) {
      const { frame, below } = missing[k];
      if (held.length < MAX_SCOPES) held = [...held, frame];
      this.chains.set(frame.fr, { below, frames: held });
    }
    return held;
  }

  /** The calls and passes around frame `fr`, outermost first. */
  path(state: State, fr: number | undefined): Scope[] {
    const at = fr === undefined ? state.frames.length - 1 : frameIndex(state, fr);
    if (at < 0) return [];
    return this.chain(state, at)
      .flatMap((f) => [this.call(f.fr, f.name, !!f.implicit), ...(this.open.get(f.fr) ?? [])])
      .slice(0, MAX_SCOPES);
  }
}
