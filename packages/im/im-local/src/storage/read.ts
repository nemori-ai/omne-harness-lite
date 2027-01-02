import type { JsonValue } from '@omne-harness/sql-contract'
import type { ReadHandlerModule } from '@omne-harness/sql-contract/worker'
import { z } from 'zod'
import {
  accountOf,
  answered,
  answeredBy,
  answering,
  briefOf,
  briefsOf,
  byKey,
  cardOf,
  cardsOf,
  exchangeOf,
  goingOn,
  heeds,
  jobOf,
  jobsOf,
  openedOf,
  owingAt,
  page,
  sendingOf,
  sessionsOf,
  wordOf,
  wordsOf,
} from './rows.ts'
import { HANDLER, PROTOCOL } from './schema.ts'
import type { SqlPort } from './write.ts'

const READS = {
  heeds,
  exchange: exchangeOf,
  byKey,
  words: wordsOf,
  word: wordOf,
  sending: sendingOf,
  account: accountOf,
  answeredBy,
  sessions: sessionsOf,
  goingOn,
  page,
  cards: cardsOf,
  card: cardOf,
  brief: briefOf,
  briefs: briefsOf,
  opened: openedOf,
  answering,
  answered,
  job: jobOf,
  jobs: jobsOf,
  owing: owingAt,
} as const
export type ReadName = keyof typeof READS

/** One request per read of the register. `args` are the arguments of that read, in order. */
const requestSchema = z.strictObject({
  read: z.enum(Object.keys(READS) as [ReadName, ...ReadName[]]),
  args: z.array(z.unknown()),
})

export default {
  handler: HANDLER,
  protocol: PROTOCOL,
  read(input, port) {
    const request = requestSchema.safeParse(input)
    if (!request.success) return { kind: 'failed', diagnostic: 'invalid_im_read' }
    const run = READS[request.data.read] as (port: SqlPort, ...args: unknown[]) => unknown
    return { kind: 'read', output: run(port, ...request.data.args) as JsonValue }
  },
} satisfies ReadHandlerModule
