/**
 * What the engine knows that differs by source language. Only this module compares a language's
 * name or a file's extension (language.test.ts); the rest of the engine asks it.
 */

/** A recording that names no language is Python, whose tracer was the first and left it out. */
export const readsAsPython = (lang: string | undefined): boolean => lang === undefined || lang === "python";

/** The source says it is Python: a list's negative index then counts from its end. */
export const indexesWrap = (lang: string | undefined): boolean => lang === "python";

/** Python by the recording's own word or by the file's name. */
export const looksPython = (source: { lang?: string; path: string } | undefined): boolean =>
  !!source && (/^py/i.test(source.lang ?? "") || /\.py$/i.test(source.path));

/** A C or C++ recording publishes a vector whole after each line, changed or not. */
export const publishesWholeVectors = (lang: string | undefined): boolean =>
  ["c", "cpp", "c++"].includes((lang ?? "").toLowerCase());

/**
 * Whether the tracer records each branch it takes. Where it does not (C, C++, Java), a comparison is
 * worked out from stored values; where it does, the condition's text alone would invent a decision.
 */
export function emitsBranches(lang: string | undefined, path: string | undefined): boolean {
  const named = (lang ?? "").toLowerCase()
    || (/\.py$/.test(path ?? "") ? "python" : /\.(js|mjs|cjs|ts|tsx)$/.test(path ?? "") ? "javascript" : "");
  return /^(python|py|javascript|js|typescript|ts|ruby)$/.test(named);
}

/** A function's body is the lines indented under its header, not what braces enclose. */
export const blocksByIndent = (lang: string): boolean => lang === "python";

const STRING = String.raw`"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'`;
const HASH_NOISE = new RegExp(`(${STRING})|#.*`, "g");
const SLASH_NOISE = new RegExp(String.raw`(${STRING})|//.*|/\*.*?(?:\*/|$)`, "g");

/** A line without what its comments and strings say: ``x = d.pop()  # not d.popleft()`` calls ``pop``. */
export const codeOf = (lang: string, line: string): string =>
  line.replace(lang === "python" ? HASH_NOISE : SLASH_NOISE, (_, string) => (string ? '""' : ""));

/** A call's end (the front or the back) and whether it adds. */
export type End = [front: boolean, adds: boolean];
const BACK_IN: End = [false, true], BACK_OUT: End = [false, false], FRONT_IN: End = [true, true], FRONT_OUT: End = [true, false];
const scripted: Record<string, End> = { push: BACK_IN, unshift: FRONT_IN, pop: BACK_OUT, shift: FRONT_OUT };
const native: Record<string, End> = { push_back: BACK_IN, emplace_back: BACK_IN, push_front: FRONT_IN, emplace_front: FRONT_IN, pop_back: BACK_OUT, pop_front: FRONT_OUT };
const CALLS: Record<string, Record<string, End>> = {
  python: { append: BACK_IN, appendleft: FRONT_IN, pop: BACK_OUT, popleft: FRONT_OUT },
  java: {
    push: FRONT_IN, addFirst: FRONT_IN, offerFirst: FRONT_IN, add: BACK_IN, addLast: BACK_IN, offer: BACK_IN, offerLast: BACK_IN,
    pop: FRONT_OUT, poll: FRONT_OUT, pollFirst: FRONT_OUT, remove: FRONT_OUT, removeFirst: FRONT_OUT, pollLast: BACK_OUT, removeLast: BACK_OUT,
  },
  cpp: native, c: native, javascript: scripted, typescript: scripted,
};

/** Whether this language's container calls are known by name. */
export const namesEndCalls = (lang: string): boolean => !!CALLS[lang];

/** The end a call works at, or undefined when it works elsewhere or is not known. */
export function endOfCall(lang: string, method: string, args: string): End | undefined {
  const calls = CALLS[lang];
  // Putting in or taking out at a stated position is an end only when the position is the first.
  let end: End | undefined = Object.hasOwn(calls, method) ? calls[method] : undefined;
  if (lang === "python" && method === "pop" && !/^\s*(?:-1\s*)?\)?$/.test(args)) end = /^\s*0\s*$/.test(args) ? FRONT_OUT : undefined;
  if (lang === "python" && method === "insert") end = /^\s*0\s*,/.test(args) ? FRONT_IN : undefined;
  if (lang === "java" && method === "add" && /^\s*[\w.]+\s*,/.test(args)) end = /^\s*0\s*,/.test(args) ? FRONT_IN : undefined;
  if (lang === "java" && method === "remove" && args.trim()) end = undefined;
  return end;
}
