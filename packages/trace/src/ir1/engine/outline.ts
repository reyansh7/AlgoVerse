/**
 * Steps grouped into the calls and loop passes they ran in, for Overview
 * playback. A card is a contiguous range of steps, so playing, expanding and
 * seeking stay in step positions and every step is in exactly one card at
 * every level.
 */
import type { Scope } from "./scope";

/** A card says this many changes in full, and is split once it holds more. */
export const CARD_CHANGES = 5;
const SHOWN = 3;

export interface OutlineStep {
  sentence: string;
  line?: number;
  scope?: Scope[];
  /** the step shows a variable or object that changed */
  drew?: boolean;
  /** says the recording is incomplete or the program failed: never folded into a card with other steps */
  alone?: boolean;
}

export interface Card {
  key: string;
  /** first and last step, inclusive */
  from: number;
  to: number;
  title: string;
  /** steps in the card that change something */
  changes: number;
  /** what the first few of those steps say */
  lines: string[];
  /** smaller cards covering the same range */
  cards?: Card[];
  /** shown as its smaller cards unless the reader closes it */
  split: boolean;
  /** has a step inside that must be seen */
  holds?: boolean;
}

export function outline(steps: readonly OutlineStep[]): Card[] {
  // A header check that left the loop is not a pass of it.
  const paths = steps.map((s) => (s.scope ?? []).filter((x) => x.kind === "call" || x.entered));
  const used = new Map<string, number>();
  /** A generator or a second thread can return to a scope: each visit is its own card. */
  const unique = (key: string) => {
    const n = (used.get(key) ?? 0) + 1;
    used.set(key, n);
    return n === 1 ? key : `${key}#${n}`;
  };
  const changed = (from: number, to: number) => {
    const out: string[] = [];
    for (let i = from; i <= to; i++) if (steps[i].drew) out.push(steps[i].sentence);
    return out;
  };

  const alone = [0]; // alone[i] = how many such steps there are before step i
  for (const s of steps) alone.push(alone[alone.length - 1] + (s.alone ? 1 : 0));

  const card = (from: number, to: number, key: string, title: string, cards?: Card[]): Card => {
    const all = changed(from, to);
    const smaller = cards && cards.length > 1 ? cards : undefined;
    const holds = alone[to + 1] > alone[from];
    return {
      key: unique(key), from, to, title, changes: all.length, lines: all.slice(0, SHOWN), cards: smaller,
      // Splitting is only worth it when a smaller card still gathers something, or to bring out a failure.
      split: !!smaller && (holds || (all.length > CARD_CHANGES && smaller.some((c) => c.changes > 1 && c.to > c.from))),
      ...(holds ? { holds } : {}),
    };
  };

  const single = (i: number) => card(i, i, `s${i}`, steps[i].sentence);

  /** Steps that sit directly in one scope, between its calls and passes. */
  const run = (from: number, to: number): Card[] => {
    const out: Card[] = [];
    let start = from;
    let changes = 0;
    for (let i = from; i <= to; i++) {
      if (steps[i].drew) changes++;
      if (i < to && changes < CARD_CHANGES && !steps[i].alone && !steps[i + 1].alone) continue;
      if (i === start) out.push(single(i));
      else {
        const lines = steps.slice(start, i + 1).flatMap((s) => (s.line ? [s.line] : []));
        const first = Math.min(...lines), last = Math.max(...lines);
        // One change names the card; several are named by where they happen.
        const said = changed(start, i);
        const title = said.length === 1 ? said[0] : !said.length || !lines.length ? steps[start].sentence : first === last ? `Line ${first}` : `Lines ${first}–${last}`;
        out.push(card(start, i, `r${start}`, title, Array.from({ length: i - start + 1 }, (_, q) => single(start + q))));
      }
      start = i + 1;
      changes = 0;
    }
    return out;
  };

  const titleOf = (s: Scope): string => {
    if (s.kind === "pass") return s.item && s.value !== undefined ? `Loop on line ${s.head} · ${s.item} = ${s.value}` : `Loop on line ${s.head} · pass ${s.k + 1}`;
    const head = `${s.name}(${s.args ?? ""})`;
    return s.unwound ? `${head} left by an exception` : s.result !== undefined ? `${head} returns ${s.result}` : head;
  };

  /** Steps that change nothing are not an operation of their own: they close the card before them. */
  const add = (out: Card[], next: Card) => {
    const last = out.at(-1);
    if (!last || next.changes || next.holds || (last.holds && !last.cards)) { out.push(next); return; }
    if (last.cards) last.cards.push(...(next.cards ?? [next]));
    last.to = next.to;
  };

  /**
   * The cards for steps [from, to], all of which share their first `depth` scopes.
   * `calling` names the functions already entered above them.
   */
  const level = (from: number, to: number, depth: number, calling: ReadonlySet<string>): Card[] => {
    const out: Card[] = [];
    let i = from;
    while (i <= to) {
      const scope = paths[i][depth];
      let j = i;
      if (!scope) {
        while (j < to && !paths[j + 1][depth]) j++;
        for (const c of run(i, j)) add(out, c);
      } else {
        while (j < to && paths[j + 1][depth]?.key === scope.key) j++;
        const name = scope.kind === "call" ? scope.name : undefined;
        const inner = level(i, j, depth + 1, name === undefined ? calling : new Set([...calling, name]));
        if (scope.kind === "call" && scope.implicit) for (const c of inner) add(out, c);
        else {
          // One smaller card over the same steps says everything this one would.
          const next = card(i, j, scope.key, titleOf(scope), inner.length === 1 && inner[0].cards ? inner[0].cards : inner);
          // A call inside itself stays closed: opening every level of a recursion is the step list again.
          if (name !== undefined && calling.has(name) && !next.holds) next.split = false;
          add(out, next);
        }
      }
      i = j + 1;
    }
    return out;
  };

  return steps.length ? level(0, steps.length - 1, 0, new Set()) : [];
}

/** The cards on screen. `toggled` holds the keys the reader opened or closed against the default. */
export function visibleCards(cards: readonly Card[], toggled: ReadonlySet<string> = new Set()): Card[] {
  return cards.flatMap((c) => (c.cards && c.split !== toggled.has(c.key) ? visibleCards(c.cards, toggled) : [c]));
}

/** The open cards around step `i`, outermost first: what the reader can close again. */
export function openAncestors(cards: readonly Card[], i: number, toggled: ReadonlySet<string> = new Set()): Card[] {
  const at = cards[cardAt(cards, i)];
  return at?.cards && at.split !== toggled.has(at.key) ? [at, ...openAncestors(at.cards, i, toggled)] : [];
}

/** The card holding step `i`. */
export function cardAt(cards: readonly Card[], i: number): number {
  let low = 0, high = cards.length - 1;
  while (low < high) {
    const mid = (low + high) >> 1;
    if (cards[mid].to < i) low = mid + 1;
    else high = mid;
  }
  return low;
}
