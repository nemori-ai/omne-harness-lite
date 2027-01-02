import { z } from 'zod'

export const unadoptedSchema = z.strictObject({
  /** How often in a row an adoption ends for the same reason before those waiting for it are told so. */
  times: z.number().int().min(1).max(100).default(3),
  /** Attempts nearer to each other than this count as one. */
  apartMs: z.number().int().min(0).max(600_000).default(5000),
})
export type UnadoptedLimit = z.infer<typeof unadoptedSchema>

/** Tells an adoption that keeps failing from one under way. It stands until one succeeds; what the store could not do now is no end, and is not counted. */
export function endsInARow({ times, apartMs }: UnadoptedLimit, now: () => number) {
  let last: Readonly<{ why: string; count: number; at: number }> | undefined
  let stands = false
  return {
    stands: () => stands,
    /** Undefined where it succeeded; null where it may end otherwise at once, which counts for nothing. */
    ended(why: string | null | undefined) {
      if (why === undefined) {
        last = undefined
        stands = false
      }
      if (why == null) return
      const at = now()
      if (last?.why !== why) last = { why, count: 1, at }
      else if (at - last.at >= apartMs) last = { why, count: last.count + 1, at }
      if (last.count >= times) stands = true
    },
  }
}
