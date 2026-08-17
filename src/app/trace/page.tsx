"use client";

import { TraceWorkspace } from "@/components/trace/TraceWorkspace";

/**
 * Direct client import — next/dynamic(ssr:false) left the Trace page blank
 * under Turbopack (loader stub never resolved the workspace chunk).
 */
export default function TracePage() {
  return <TraceWorkspace />;
}
