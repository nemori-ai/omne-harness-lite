// The 32 scenarios of round 7's registered A/B (#2163): recorded first under the old instructions (mtdev, mtheld,
// mtfresh), then again with the closing line (mtona, mtonb). Copied from opt/j/build-on.mjs of #2163.
const pad = n => String(n).padStart(2, '0')
const ids = (cat, ns) => ns.map(n => `mt-${cat}-${pad(n)}`)
export const PICKED = [
  ...ids('offer-none', [1, 2, 3, 4, 5, 6, 7, 8]),
  ...ids('offer-accept', [1, 2, 3, 4, 5, 6, 7, 8]),
  ...ids('false-preclose', [1, 2, 3, 4]),
  ...ids('keep-open', [1, 2, 3, 4]),
  ...ids('list-done', [1, 2, 3, 4]),
  ...ids('short-yes', [1, 2]),
  ...ids('decline-step', [1, 2]),
]
