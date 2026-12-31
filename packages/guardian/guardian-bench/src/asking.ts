import { appendFileSync, existsSync, readFileSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { JEV_RECORDS } from '@omne-harness/pi-ai-jev'
import { createNetworkResources } from '@omne-harness/pi-ai-transport'
import { createDecisions, type DecisionRequest } from '@omne-harness/pi-ai-transport/decisions'

export type Reply = Readonly<{ answers: unknown; ms: number; cost: number }>
export type Asking = Readonly<{
  ask(request: DecisionRequest, run: number): Promise<Reply | null>
  close(): Promise<void>
}>

const LIMITS = {
  maxBytes: 262_144,
  maxDepth: 16,
  maxMembers: 2000,
  maxItems: 2000,
  maxNumberLength: 64,
  maxStringLength: 65_536,
}

/** The routes are those of the record the release goes by, so the bank is asked as the product asks. */
export function openRouter(key: string, model: string): Asking {
  const only = JEV_RECORDS.find(record => record.name === model)?.decisions.only
  const network = createNetworkResources({ maxConnections: 8, idleConnectionTimeoutMs: 2000 })
  const decisions = createDecisions({
    network,
    timeoutMs: 30_000,
    maxRequestBytes: 262_144,
    maxQuestions: null,
    ...(only === undefined ? {} : { only }),
    responseLimits: LIMITS,
    route: {
      endpoints: {
        decisions: { url: 'https://openrouter.ai/api/alpha/decisions', endMarker: null },
      },
      auth: { kind: 'bearer', item: 'apiKey' },
      accounting: { place: 'openrouter', costUnit: 'credit' },
    },
    credential: { read: () => new Map([['apiKey', key]]) },
  })
  return {
    async ask(request) {
      const began = /* wall-clock: operation-timing -- how long one review took */ performance.now()
      const reply = await decisions.decide(request, new AbortController().signal)
      const ended = /* wall-clock: operation-timing -- how long one review took */ performance.now()
      return 'ok' in reply
        ? {
            answers: reply.ok.answers,
            ms: Math.round(ended - began),
            cost: reply.ok.usage.cost ?? 0,
          }
        : null
    },
    close: () => network.close(),
  }
}

const keyOf = (request: DecisionRequest, run: number) =>
  createHash('sha256')
    .update(JSON.stringify([request, run]))
    .digest('hex')

/** Asks nothing it was already told: the replies of a file are found again by the request and the run. */
export function remembering(file: string, asking: Asking): Asking {
  const kept = new Map<string, Reply>()
  if (existsSync(file))
    for (const line of readFileSync(file, 'utf8').split('\n').filter(Boolean)) {
      const { key, reply } = JSON.parse(line) as { key: string; reply: Reply }
      kept.set(key, reply)
    }
  return {
    async ask(request, run) {
      const key = keyOf(request, run)
      const known = kept.get(key)
      if (known !== undefined) return known
      const reply = await asking.ask(request, run)
      if (reply !== null) appendFileSync(file, `${JSON.stringify({ key, reply })}\n`)
      return reply
    },
    close: asking.close,
  }
}
