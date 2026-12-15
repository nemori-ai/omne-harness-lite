import type { Context } from '@deepseek-ai/cordis'
import type { ForwardedAnswer, ForwardedCall, ServerEntry } from '@omne-harness/server-entry'
import { localityKey, type Locality } from '../../locality/index.ts'

export const FORWARDED_TOPIC = 'entry.forwarded-call'

type Asking = ForwardedCall & Readonly<{ owner: string }>

type Forward = (owner: string, call: ForwardedCall) => Promise<ForwardedAnswer>

const NOT_HERE: ForwardedAnswer = {
  kind: 'answer',
  answer: { kind: 'not-executed', reason: 'unavailable' },
}

const KINDS: readonly unknown[] = ['settled', 'answer', 'elsewhere', 'lost']

const isAnswer = (raw: unknown): raw is ForwardedAnswer =>
  typeof raw === 'object' && raw !== null && KINDS.includes(Reflect.get(raw, 'kind'))

/** Calls handed between the entries of two workers, over the unit port of the one named: an answer that did not come back is lost. */
export function forwardingOver(
  locality: Locality,
  entry: () => ServerEntry | undefined,
): Readonly<{ forward: Forward; withdraw(): void }> {
  const body = locality.body<Asking, ForwardedAnswer>(
    FORWARDED_TOPIC,
    asking => ({ kind: 'slot', slot: asking.owner }),
    {
      answer: async ({ owner: _owner, ...call }) =>
        (await entry()?.callForwarded(call)) ?? NOT_HERE,
      read: raw => (isAnswer(raw) ? raw : undefined),
      drop: () => undefined,
    },
  )
  return {
    async forward(owner, call) {
      const told = await body.ask({ ...call, owner })
      return told.kind === 'answered' ? told.answer : { kind: 'lost' }
    },
    withdraw: () => body.withdraw(),
  }
}

/** A call made in process whose unit another worker holds goes to that worker, by the name its gate gave. */
export function forwardedCalls(ctx: Context, entry: () => ServerEntry | undefined): Forward {
  let current: ReturnType<typeof forwardingOver> | undefined
  ctx.inject([localityKey], function entryForwards(child) {
    const made = forwardingOver(child.get(localityKey) as Locality, entry)
    current = made
    child.effect(
      () => () => {
        made.withdraw()
        if (current === made) current = undefined
      },
      'server-entry.forwarded-calls',
    )
  })
  return (owner, call) => current?.forward(owner, call) ?? Promise.resolve(NOT_HERE)
}
