// The policy of the worker.
export const RETRY_LIMIT = 17
export const BACKOFF_MS = 2_450

export function next(attempt: number): number | null {
  return attempt >= RETRY_LIMIT ? null : BACKOFF_MS * attempt
}
