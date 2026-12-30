// An idle machine starts the release tree in four to five seconds. The limit stays far above that, so a
// busy machine does not turn a slow start into a failed one; the test's own timeout is the bound.
export const READINESS_TIMEOUT_MS = 100_000
