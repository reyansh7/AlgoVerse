import { readFileSync } from "node:fs";
import { IrStream } from "../packages/trace/src/ir1/stream";
import { analyse } from "../packages/trace/src/ir1/semantics";
for (const f of process.argv.slice(2)) {
  const s = new IrStream(); s.pushText(readFileSync(".fixtures/" + f, "utf8"));
  const a = analyse(s);
  console.log("##", f, a.scene, a.steps.length, a.graph ? `nodes=${a.graph.nodes.length} frontier=${a.graph.frontierOid} visited=${a.graph.visitedOid}` : "");
  const show = a.steps.length > 14 ? [...a.steps.slice(0, 8), ...a.steps.slice(-5)] : a.steps;
  console.log(show.map((x) => `${x.i} [${x.tone}] L${x.line} ${x.sentence}`).join("\n"));
}
