import {
  coverablePrefix,
  decodeCompactionOutcome,
  type CompactionInput,
  type CompactionInputReader,
  type CompactionOutcome,
  type CompactionRequest,
  type CompactionTaskRef,
} from '@omne-harness/agent-contract'
import {
  createContextCompaction,
  type CompactionExecutor,
  type CompactionRecord,
  type CompactionStore,
} from '@omne-harness/context-compaction'
import { succeed } from '@omne-harness/operation-result'

/** What the provider makes of a request: a summary of the history, one too long to fit, one over a range the history
 * does not have, an end, or no end yet. */
export type CompactionStep =
  | 'summary'
  | 'long-summary'
  | 'off-range'
  | 'pending'
  | Exclude<CompactionOutcome, { kind: 'completed' | 'cancelled' }>

/** A task as the provider met it: the request, with the input it names read. */
export type SeenCompaction = Omit<CompactionRequest, 'input'> & Readonly<{ input: CompactionInput }>

export const SUMMARY = 'summary-marker: the readme was read and said hello.'

// The real compaction provider over a store in memory; the executor summarizes what it may cover of the history and
// keeps the protected entries and the person's messages there, as the release tree's rules provider does.
export function scriptedCompaction(script: (request: SeenCompaction) => CompactionStep) {
  const requests: SeenCompaction[] = []
  const cancelled: CompactionRequest[] = []
  // The world hands over the holder of the frozen inputs once it stands; this double reads as whoever admitted the task.
  let holder: (() => CompactionInputReader<unknown>) | null = null
  let principal: unknown = null
  const records = new Map<string, CompactionRecord>()
  const key = (ref: CompactionTaskRef) =>
    JSON.stringify([ref.authority, ref.task, ref.requestDigest])
  const store: CompactionStore = {
    read: async ref => succeed(records.get(key(ref)) ?? null),
    async change(ref, decide) {
      const decided = decide(records.get(key(ref)) ?? null)
      if ('failure' in decided) return decided
      if (decided.ok.record === null) records.delete(key(ref))
      else records.set(key(ref), decided.ok.record)
      return succeed(decided.ok.value)
    },
    pending: async () => succeed({ refs: [], next: null }),
  }
  const executor: CompactionExecutor = {
    async advance(named, input, generation) {
      const request = { ...named, input }
      requests.push(request)
      const step = script(request)
      if (step === 'pending')
        return succeed({ phase: 'pending', knowledge: 'accepted', physical: 'pending' })
      if (typeof step === 'object')
        return succeed({ phase: 'terminal', physical: 'settled', outcome: step })
      const { history } = request.input
      const coverable = coverablePrefix(history)
      const text = step === 'long-summary' ? 'memo '.repeat(1_200) : SUMMARY
      const judged = decodeCompactionOutcome(
        JSON.stringify({
          kind: 'completed',
          message: {
            role: 'compaction',
            id: request.input.outputMessageId,
            blocks: [
              { kind: 'text', id: 'summary', text, visibility: { toModel: true, toHuman: true } },
            ],
            covers: {
              from: history.origin,
              to: step === 'off-range' ? '999999' : coverable.at(-1),
            },
            retained: coverable.filter(
              ref =>
                history.protected.includes(ref) ||
                history.entries.some(entry => entry.ref === ref && entry.message.role === 'user'),
            ),
            derivation: generation,
          },
        }),
      )
      if ('failure' in judged || judged.ok.kind === 'cancelled')
        throw new Error(JSON.stringify(judged))
      return succeed({ phase: 'terminal', physical: 'settled', outcome: judged.ok })
    },
    async cancel(request) {
      cancelled.push(request)
      return succeed('settled')
    },
  }
  const provider = createContextCompaction<unknown>({
    authority: 'test-compaction',
    adoption: { owner: 'test', name: 'compaction', revision: '1', digest: 'd' },
    store,
    executor,
    async input(request) {
      if (holder === null) throw new Error('the world gave no holder of frozen inputs')
      const { tenant } = request.ref
      return holder().read({ principal, tenant, reference: request.input })
    },
    authorize: async () => succeed(undefined),
    custody: async () => succeed(undefined),
  })
  // The release tree drives accepted tasks from a reconciler, one at a time; here each look at a task drives it once first.
  let driven: Promise<unknown> = Promise.resolve()
  const service = {
    ...provider.service,
    admit(input: Parameters<typeof provider.service.admit>[0]) {
      principal = input.principal
      return provider.service.admit(input)
    },
    async inspect(input: Parameters<typeof provider.service.inspect>[0]) {
      // What broke off with the process that drove it is not the end of the ones after it.
      const turn = driven.then(() => provider.reconcile(input.ref))
      driven = turn.catch(() => undefined)
      await turn
      return provider.service.inspect(input)
    },
  }
  const readsFrom = (inputs: () => CompactionInputReader<unknown>) => {
    holder = inputs
  }
  return { service: { ...service, readsFrom }, requests, cancelled }
}
