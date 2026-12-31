import type { JsonValue } from '@omne-harness/sql-contract'
import type { ReadHandlerModule } from '@omne-harness/sql-contract/worker'
import { z } from 'zod'
import { linesOf, loaded, owingAt, versionOf, wordsBetween, type SqlPort } from './rows.ts'
import { HANDLER, PROTOCOL } from './schema.ts'

const READS = {
  load: loaded,
  version: versionOf,
  words: wordsBetween,
  lines: linesOf,
  owing: owingAt,
} as const
export type ReadName = keyof typeof READS

/** One request per read of the books. `args` are the arguments of that read, in order. */
const requestSchema = z.strictObject({
  read: z.enum(Object.keys(READS) as [ReadName, ...ReadName[]]),
  args: z.array(z.unknown()),
})

export default {
  handler: HANDLER,
  protocol: PROTOCOL,
  read(input, port) {
    const request = requestSchema.safeParse(input)
    if (!request.success) return { kind: 'failed', diagnostic: 'invalid_long_run_read' }
    const run = READS[request.data.read] as (port: SqlPort, ...args: unknown[]) => unknown
    return { kind: 'read', output: run(port, ...request.data.args) as JsonValue }
  },
} satisfies ReadHandlerModule
