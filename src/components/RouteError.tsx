"use client";

interface Props {
  error: Error & { digest?: string };
  reset: () => void;
  title?: string;
}

/** Shared App Router error UI — keep route `error.tsx` files thin. */
export function RouteError({
  error,
  reset,
  title = "Something went wrong",
}: Props) {
  return (
    <div className="flex min-h-[50vh] flex-col items-center justify-center gap-4 px-6 py-16 text-center">
      <p className="text-xs uppercase tracking-wider text-text-muted">AlgoVerse</p>
      <h1 className="font-display text-2xl font-semibold text-text-primary">
        {title}
      </h1>
      <p className="max-w-md text-sm text-text-muted">
        {error.message || "An unexpected error interrupted this view."}
      </p>
      <button
        type="button"
        onClick={reset}
        className="rounded-md border border-white/15 bg-white/5 px-4 py-2 text-sm text-text-primary hover:bg-white/10"
      >
        Try again
      </button>
    </div>
  );
}
