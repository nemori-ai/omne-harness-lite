// An idle machine starts the release tree in four to five seconds. The limit stays far above that, so a
// busy machine does not turn a slow start into a failed one; the test's own timeout is the bound.
export const READINESS_TIMEOUT_MS = 100_000

/** The timeout of a test of the fast tier that starts the whole release tree and stops it. */
export const RELEASE_TREE_TEST_MS = READINESS_TIMEOUT_MS + 20_000
