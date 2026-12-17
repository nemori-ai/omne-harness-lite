import type { Context } from '@deepseek-ai/cordis'
import { tenantCodec } from '@omne-harness/legal-identity'
import type {
  ContentReference,
  InvalidReference,
  Preprocess,
  PreprocessFailure,
  Representations,
} from '@omne-harness/media-contract'
import type { Outcome } from '@omne-harness/operation-result'
import {
  localityKey,
  matchAsked,
  type Asked,
  type BodyHandle,
  type Locality,
} from '../../locality/index.ts'

export const MEDIA_RUNNING_TOPIC = 'media.running'
const POLL_MS = 100

type Asking = Readonly<{ slot: string; tenant: string; ref: ContentReference }>
type Told =
  | Readonly<{ kind: 'running' }>
  | Readonly<{ kind: 'failed'; reason: PreprocessFailure }>
  | Readonly<{ kind: 'clear' }>

const FAILURES: readonly PreprocessFailure[] = [
  'basis-unavailable',
  'engine-unavailable',
  'engine-error',
  'timeout',
  'invalid-result',
  'outcome-unknown',
  'cancelled',
]

const isRecord = (value: unknown): value is Readonly<Record<string, unknown>> =>
  typeof value === 'object' && value !== null

const toldOf = (answer: unknown): Told | undefined => {
  if (!isRecord(answer)) return undefined
  const kind = answer['kind']
  if (kind === 'running' || kind === 'clear') return { kind }
  const reason = answer['reason']
  return kind === 'failed' &&
    typeof reason === 'string' &&
    FAILURES.includes(reason as PreprocessFailure)
    ? { kind: 'failed', reason: reason as PreprocessFailure }
    : undefined
}

export type ElsewhereState =
  | Readonly<{ kind: 'running' }>
  | Readonly<{ kind: 'failed'; reason: PreprocessFailure }>
  | Readonly<{ kind: 'none' }>
  | 'unknown'

/** Whether some other worker converts the medium now or kept the failure of the last try: unknown when one of them
 *  cannot be asked and none says it is running. */
export async function stateElsewhere(
  slots: readonly string[],
  self: string,
  ask: (slot: string) => Promise<Asked<Told>>,
): Promise<ElsewhereState> {
  let running = false
  let failure: PreprocessFailure | undefined
  let unknown = false
  for (const slot of slots) {
    if (slot === self) continue
    const told = matchAsked(await ask(slot), {
      answered: answer => answer,
      absent: () => ({ kind: 'clear' as const }),
      unavailable: () => undefined,
      unknown: () => undefined,
    })
    if (told === undefined) unknown = true
    else if (told.kind === 'running') running = true
    else if (told.kind === 'failed' && failure === undefined) failure = told.reason
  }
  if (running) return { kind: 'running' }
  if (unknown) return 'unknown'
  return failure === undefined ? { kind: 'none' } : { kind: 'failed', reason: failure }
}

/** A medium is converted by one worker at a time; the others read it as running from that worker and see the
 *  failure it kept in memory. */
export function representationsOnSlots(local: Representations, ctx: Context): Representations {
  const held: { body: BodyHandle<Asking, Told> | undefined; locality: Locality | undefined } = {
    body: undefined,
    locality: undefined,
  }
  ctx.inject([localityKey], function mediaRunningSlots(child) {
    const locality = child.get(localityKey) as Locality
    if (locality.selfSlot() === undefined) return
    child.effect(() => {
      const body = locality.body<Asking, Told>(
        MEDIA_RUNNING_TOPIC,
        asking => ({ kind: 'slot', slot: asking.slot }),
        {
          async answer(asking) {
            const tenant = tenantCodec.parse(asking.tenant)
            if (!tenant.ok) throw new TypeError('media.running: tenant is not a tenant')
            const here = await local.read({ tenant: tenant.value, ref: asking.ref })
            if ('failure' in here) return { kind: 'clear' }
            if (here.ok.kind === 'running') return { kind: 'running' }
            if (here.ok.kind === 'failed') return { kind: 'failed', reason: here.ok.reason }
            return { kind: 'clear' }
          },
          read: toldOf,
          drop: () => undefined,
        },
      )
      Object.assign(held, { body, locality })
      return () => {
        if (held.body === body) Object.assign(held, { body: undefined, locality: undefined })
        body.withdraw()
      }
    }, 'media.running-slots')
  })

  async function read(
    input: Parameters<Representations['read']>[0],
  ): Promise<Outcome<Preprocess, InvalidReference>> {
    const here = await local.read(input)
    const { body, locality } = held
    const self = locality?.selfSlot()
    if (body === undefined || locality === undefined || self === undefined) return here
    if ('failure' in here || (here.ok.kind !== 'not-started' && here.ok.kind !== 'failed'))
      return here
    const tenant = tenantCodec.encode(input.tenant)
    if (!tenant.ok) return here
    const elsewhere = await stateElsewhere(locality.slots(), self, slot =>
      body.ask({ slot, tenant: tenant.value, ref: input.ref }),
    )
    if (elsewhere === 'unknown')
      throw new Error('media: a worker that may convert the medium cannot be asked')
    if (elsewhere.kind === 'running') return { ok: { kind: 'running' } }
    if (elsewhere.kind === 'failed')
      return 'failure' in here ? here : { ok: { kind: 'failed', reason: elsewhere.reason } }
    return here
  }

  const published: Representations = {
    ensure: input => local.ensure(input),
    read,
    async *watch(input) {
      const { body, locality } = held
      const self = locality?.selfSlot()
      if (body === undefined || locality === undefined || self === undefined) {
        yield* local.watch(input)
        return
      }
      const stop = new AbortController()
      const onAbort = (): void => stop.abort()
      input.signal.addEventListener('abort', onAbort, { once: true })
      let wake = Promise.withResolvers<void>()
      const woken = (): void => wake.resolve()
      const timer = setInterval(woken, POLL_MS)
      let localEnded = false
      const localWatch = (async () => {
        try {
          for await (const _ of local.watch({ ...input, signal: stop.signal })) woken()
        } catch {
          // A watch that breaks is a watch that ended.
        }
        localEnded = true
        woken()
      })()
      try {
        let last: string | undefined
        while (!input.signal.aborted) {
          const now = await read(input)
          if ('failure' in now) return
          const text = JSON.stringify(now.ok)
          if (text !== last) {
            yield now.ok
            last = text
          }
          if (localEnded) return
          await wake.promise
          wake = Promise.withResolvers<void>()
        }
      } finally {
        clearInterval(timer)
        input.signal.removeEventListener('abort', onAbort)
        stop.abort()
        await localWatch
      }
    },
  }
  return published
}
