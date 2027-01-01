import { z } from 'zod'

const MEGABYTE = 1024 * 1024
const positive = z.number().int().positive()

export const officeFilesConfigSchema = z.strictObject({
  reading: z
    .strictObject({
      fileBytes: positive.default(50 * MEGABYTE),
      /** Parts in one file, and bytes of them all unpacked. */
      entries: positive.default(10_000),
      expandedBytes: positive.default(256 * MEGABYTE),
      /** Characters one file may say in all. */
      saidCharacters: positive.default(20_000_000),
      concurrency: positive.default(2),
      timeMs: positive.default(20_000),
      heapMegabytes: positive.default(768),
      idleMs: positive.default(30_000),
      /** Characters of one file that are put before the model; the rest is counted, not told. */
      pageCharacters: positive.default(40_000),
    })
    .prefault({}),
})
export type OfficeFilesConfig = z.output<typeof officeFilesConfigSchema>
