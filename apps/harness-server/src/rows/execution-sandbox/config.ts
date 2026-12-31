import { isAbsolute } from 'node:path'
import { z } from 'zod'

const place = z.string().refine(isAbsolute)
const count = z.int().positive()

export const sandboxConfig = z.strictObject({
  /** What this system keeps of itself, out of sight in every sandbox but for the places it shows or lets be worked in. */
  own: z.strictObject({
    roots: z.array(place),
    shown: z.array(place),
    worked: z.array(place),
  }),
  stateDirectory: place,
  cacheDirectory: place,
  connectionsDirectory: place,
  /** Secrets of this deployment beside those every sandbox hides. */
  secrets: z.array(place).default([]),
  installed: z.array(place).default([]),
  /** Sandboxes at once, and with them the doors: each more costs every start a little. */
  capacity: count.max(256).default(256),
  doorsFrom: count.max(60_000).default(41_000),
  holdMs: count.default(25_000),
  connections: count.default(256),
  connectionDays: count.default(14),
  maintainIntervalMs: count.default(60_000),
  /** `host`: by the proxy this computer itself goes out by, if it has one. */
  upstream: z
    .union([
      z.literal(['host', 'none']),
      z.strictObject({ host: z.string().min(1), port: count, bypass: z.array(z.string()) }),
    ])
    .default('host'),
})
export type SandboxConfig = z.output<typeof sandboxConfig>
