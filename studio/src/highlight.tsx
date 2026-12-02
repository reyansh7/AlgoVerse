/** Minimal, dependency-free Python syntax colouring for the code panel. */
import type { ReactNode } from "react";

const KW = new Set("def return for in if elif else while break continue pass import from as with try except finally raise class lambda yield global nonlocal not and or is async await del assert".split(" "));
const CONST = new Set(["None", "True", "False"]);
const BUILTIN = new Set("len range print min max sum enumerate zip list dict set tuple sorted reversed abs int str float isinstance append popleft pop".split(" "));
const TOKEN = /(#.*$)|("""[\s\S]*?"""|'''[\s\S]*?'''|"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*')|(@[A-Za-z_][\w.]*)|(\b\d+(?:\.\d+)?\b)|([A-Za-z_]\w*)|(\s+)|(.)/g;

export function highlight(line: string): ReactNode[] {
  const out: ReactNode[] = [];
  let m: RegExpExecArray | null;
  let k = 0;
  TOKEN.lastIndex = 0;
  let prevWord = "";
  while ((m = TOKEN.exec(line))) {
    const [tok, com, str, deco, num, word] = m;
    let cls: string | null = null;
    if (com) cls = "tk-com";
    else if (str) cls = "tk-str";
    else if (deco) cls = "tk-deco";
    else if (num) cls = "tk-num";
    else if (word) {
      if (KW.has(word)) cls = "tk-kw";
      else if (CONST.has(word)) cls = "tk-const";
      else if (prevWord === "def") cls = "tk-fn";
      else if (BUILTIN.has(word)) cls = "tk-bi";
      prevWord = word;
    }
    out.push(cls ? <span key={k++} className={cls}>{tok}</span> : tok);
  }
  return out;
}
