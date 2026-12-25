import type { JsonValue } from '@omne-harness/sql-contract'
import type { ReadHandlerModule } from '@omne-harness/sql-contract/worker'
import { z } from 'zod'
import {
  allPendingOf,
  keptForOf,
  listOf,
  onlyForOf,
  sqlTxn,
  touchedOf,
  usedByOf,
  usersOfDrb,
  type SqlPort,
} from './facts.ts'
import { HANDLER, PROTOCOL } from './schema.ts'

/** One request per read of the repository. `args` are the arguments of that read, in order. */
export type ReadRequest = Readonly<{ read: ReadName; args: readonly unknown[] }>
export type ReadName = keyof typeof READS

/** Each read of the repository port, by its name. The arguments come from this member's own store adapter. */
const READS = {
  keptFor: keptForOf,
  kept: (port: SqlPort, consumer: string) => sqlTxn(port).kept(consumer),
  request: (port: SqlPort, scope: string, request: string) => sqlTxn(port).request(scope, request),
  get: (port: SqlPort, id: never) => sqlTxn(port).drb(id),
  live: (port: SqlPort) => sqlTxn(port).live(),
  list: listOf,
  onlyFor: onlyForOf,
  records: (port: SqlPort, drb: never, after: number, limit: number) =>
    sqlTxn(port).records(drb, after, limit),
  touched: touchedOf,
  operations: (port: SqlPort, drb: never) => sqlTxn(port).operations(drb),
  outbox: (port: SqlPort) => sqlTxn(port).outbox(),
  pendingOf: (port: SqlPort, drb: never) => sqlTxn(port).pending(drb),
  allPending: allPendingOf,
  adoption: (port: SqlPort, key: string) => sqlTxn(port).adoption(key),
  usedBy: usedByOf,
  usersOf: usersOfDrb,
  following(port: SqlPort) {
    const txn = sqlTxn(port)
    return { intents: txn.intents(), feeds: txn.feeds(), written: txn.written() }
  },
} as const

const requestSchema = z.strictObject({
  read: z.enum(Object.keys(READS) as [ReadName, ...ReadName[]]),
  args: z.array(z.unknown()),
})

export default {
  handler: HANDLER,
  protocol: PROTOCOL,
  read(input, port) {
    const request = requestSchema.safeParse(input)
    if (!request.success) return { kind: 'failed', diagnostic: 'invalid_drb_read' }
    const run = READS[request.data.read] as (port: SqlPort, ...args: unknown[]) => unknown
    return { kind: 'read', output: (run(port, ...request.data.args) ?? null) as JsonValue }
  },
} satisfies ReadHandlerModule
