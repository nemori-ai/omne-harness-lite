import type { JsonValue } from '@omne-harness/sql-contract'
import type { ReadHandlerModule } from '@omne-harness/sql-contract/worker'
import { z } from 'zod'
import { lately, latest, read, type SqlPort } from './reviews.ts'
import { HANDLER, PROTOCOL } from './schema.ts'

const READS = { read, lately, latest } as const
export type ReadName = keyof typeof READS

const requestSchema = z.strictObject({
  read: z.enum(Object.keys(READS) as [ReadName, ...ReadName[]]),
  args: z.array(z.union([z.string(), z.number()])),
})

export default {
  handler: HANDLER,
  protocol: PROTOCOL,
  read(input, port) {
    const request = requestSchema.safeParse(input)
    if (!request.success) return { kind: 'failed', diagnostic: 'invalid_guardian_read' }
    const run = READS[request.data.read] as (port: SqlPort, ...args: unknown[]) => unknown
    return { kind: 'read', output: run(port, ...request.data.args) as JsonValue }
  },
} satisfies ReadHandlerModule
