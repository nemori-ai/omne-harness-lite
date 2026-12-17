import { z } from 'zod'

const positive = z.number().int().min(1).max(Number.MAX_SAFE_INTEGER)
const MIB = 1024 * 1024
const GIB = 1024 * MIB
const HOUR_MS = 60 * 60 * 1000

/** A part is sent as base64 inside a message of the `input` limit: 256 KiB of bytes fit with room. */
export const mediaConfig = z.strictObject({
  writeTo: z.string().min(1).default('local'),
  maxBytes: z
    .strictObject({
      image: positive.default(20 * MIB),
      voice: positive.default(25 * MIB),
      video: positive.default(256 * MIB),
      file: positive.default(32 * MIB),
    })
    .prefault({}),
  /** Products a referrer inside the server stores: pictures and recordings are read whole to be measured. */
  productMaxBytes: z
    .strictObject({
      image: positive.default(20 * MIB),
      voice: positive.default(25 * MIB),
      video: positive.default(16 * GIB),
      file: positive.default(16 * GIB),
    })
    .prefault({}),
  partBytes: positive.max(512 * 1024).default(256 * 1024),
  uploadTtlMs: positive.default(24 * HOUR_MS),
  stagingTtlMs: positive.default(24 * HOUR_MS),
  variantCacheBytes: positive.default(64 * MIB),
  conversion: z
    .strictObject({
      timeoutMs: positive.default(120_000),
      queueLimit: positive.default(16),
      inlineTextBytes: positive.default(16 * 1024),
    })
    .prefault({}),
})

/** The largest file `Files` publishes: the largest product media takes, whatever its type. */
export const publishMaxBytesOf = (limits: Readonly<Record<string, number>>): number =>
  Math.max(...Object.values(limits))
