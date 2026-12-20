export function isNextPrerenderInterruption(error: unknown): boolean {
  return (
    typeof error === "object" &&
    error !== null &&
    "digest" in error &&
    error.digest === "NEXT_PRERENDER_INTERRUPTED"
  );
}
