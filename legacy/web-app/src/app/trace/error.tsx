"use client";

import { RouteError } from "@/components/RouteError";

export default function TraceError({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  return (
    <RouteError error={error} reset={reset} title="Trace player failed to render" />
  );
}
