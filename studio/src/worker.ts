/// <reference lib="webworker" />
/**
 * Semantics worker. The session itself lives in session.ts so a standalone page
 * that cannot start a worker can run the same code (see analyst.ts).
 */
import type { ToWorker } from "./protocol";
import { createSession } from "./session";

const ctx = self as unknown as DedicatedWorkerGlobalScope;
const session = createSession((m) => ctx.postMessage(m));
ctx.onmessage = (ev: MessageEvent<ToWorker>) => session.handle(ev.data);
ctx.postMessage({ type: "ready" });
