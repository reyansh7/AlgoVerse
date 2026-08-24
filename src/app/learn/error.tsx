"use client";

import { RouteError } from "@/components/RouteError";

export default function LearnError({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  return <RouteError error={error} reset={reset} title="Learn view failed to render" />;
}
