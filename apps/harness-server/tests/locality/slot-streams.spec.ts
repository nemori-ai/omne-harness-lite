import { inProcessPrincipalAuthority, type PrincipalAuthority } from '@omne-harness/identity'
import { tenantCodec } from '@omne-harness/legal-identity'
import { describe, expect, it } from 'vitest'
import {
  createSlotStreams,
  type Here,
  type Locality,
  type SlotAccess,
  type UnitRef,
} from '../../src/locality/index.ts'

const TENANT = (() => {
  const parsed = tenantCodec.parse(
    JSON.stringify({
      organization: 'org_1agv4vfym4e07zx6k6nt7md0nr',
      account: 'acc_znvan1y6t8hz4rr91pmkan1cx4',
    }),
  )
  if (!parsed.ok) throw new Error('bad tenant fixture')
  return parsed.value
})()

type Frame = Readonly<{ kind: string; reason?: string; n?: number; diagnostic?: string }>
type Bus = Map<string, Here<unknown, unknown>>
const SLOTS = ['worker-1', 'worker-2', 'worker-3']
const STALE: Frame = { kind: 'ended', reason: 'stale-stream' }

function processOf(bus: Bus, self: string | undefined): Locality {
  return {
    slots: () => (self === undefined ? [] : SLOTS),
    selfSlot: () => self,
    body<A, R>(topic: string, of: (asking: A) => UnitRef, here: Here<A, R>) {
      bus.set(`${topic}@${self}`, here as Here<unknown, unknown>)
      return {
        async ask(asking: A) {
          const unit = of(asking)
          const there = unit.kind === 'slot' ? bus.get(`${topic}@${unit.slot}`) : undefined
          if (there === undefined) return { kind: 'unknown', diagnostic: 'unit_holder_unreachable' }
          const raw = JSON.parse(JSON.stringify(here.packAsking?.(asking) ?? asking))
          const answer = await there.answer((there.unpackAsking?.(raw) ?? raw) as never)
          const read = here.read(JSON.parse(JSON.stringify(answer ?? null)))
          return read === undefined
            ? { kind: 'unknown', diagnostic: 'malformed' }
            : { kind: 'answered', answer: read }
        },
        withdraw: () => void bus.delete(`${topic}@${self}`),
      }
    },
  } as unknown as Locality
}

function principalOf(authority: PrincipalAuthority) {
  const actor = authority.issuer.issueSystem({ component: 'observer' })
  if (!('ok' in actor)) throw new Error('actor')
  const acting = authority.issuer.issueActingForTenant({
    actor: actor.ok,
    tenant: TENANT,
    work: { owner: 'member', work: 'login-1' },
  })
  if (!('ok' in acting)) throw new Error('acting')
  return acting.ok
}

/** A worker whose local streams are the table: a stream it does not have opens on a stale end. */
function worker(
  bus: Bus,
  self: string | undefined,
  streams: Record<string, () => AsyncIterable<Frame>>,
) {
  const authority = inProcessPrincipalAuthority()
  const stopped: string[] = []
  const relay = createSlotStreams({
    locality: processOf(bus, self),
    topic: 'stream',
    verifier: () => authority.verifier,
    issuer: () => authority.issuer,
    open: (input: SlotAccess, signal: AbortSignal) => {
      signal.addEventListener('abort', () => stopped.push(String(input['ref'])), { once: true })
      const made = streams[String(input['ref'])]
      return made === undefined
        ? (async function* () {
            yield STALE
          })()
        : made()
    },
    notHere: first =>
      (first as Frame).kind === 'ended' && (first as Frame).reason === 'stale-stream',
    lost: diagnostic => ({ kind: 'ended', reason: 'unavailable', diagnostic }),
    now: () => 0,
  })
  const access = (ref: string): SlotAccess => ({
    principal: principalOf(authority),
    tenant: TENANT,
    ref,
  })
  return { relay, access, stopped }
}

const frames = (...n: number[]) =>
  async function* () {
    for (const each of n) yield { kind: 'delta', n: each }
    yield { kind: 'ended', reason: 'source-closed' }
  }

async function collect(stream: AsyncIterable<unknown>, max = 20): Promise<unknown[]> {
  const out: unknown[] = []
  for await (const frame of stream) {
    out.push(frame)
    if (out.length >= max) break
  }
  return out
}

describe('a stream is observed on the slot that has it', () => {
  it('a stream of this slot is read here, as it comes', async () => {
    const bus: Bus = new Map()
    const one = worker(bus, 'worker-1', { r: frames(1, 2) })
    worker(bus, 'worker-2', {})
    const seen = await collect(one.relay.observe(one.access('r'), new AbortController().signal))
    expect(seen).toEqual([
      { kind: 'delta', n: 1 },
      { kind: 'delta', n: 2 },
      { kind: 'ended', reason: 'source-closed' },
    ])
  })

  it('a stream of this slot is let go when its reader leaves, at the last frame as before it', async () => {
    const bus: Bus = new Map()
    let open = 0
    const counted = () =>
      (async function* () {
        open += 1
        try {
          yield* frames(1, 2)()
        } finally {
          open -= 1
        }
      })()
    const one = worker(bus, 'worker-1', { r: counted })
    for (const read of [1, 3]) {
      await collect(one.relay.observe(one.access('r'), new AbortController().signal), read)
      expect(open).toBe(0)
    }
  })

  it('a stream of another slot comes through in order, and that slot lets it go at the end', async () => {
    const bus: Bus = new Map()
    const one = worker(bus, 'worker-1', {})
    worker(bus, 'worker-2', {})
    const three = worker(bus, 'worker-3', { r: frames(1, 2, 3) })
    const seen = await collect(one.relay.observe(one.access('r'), new AbortController().signal))
    expect(seen).toEqual([
      { kind: 'delta', n: 1 },
      { kind: 'delta', n: 2 },
      { kind: 'delta', n: 3 },
      { kind: 'ended', reason: 'source-closed' },
    ])
    expect(three.stopped).toEqual(['r'])
  })

  it('a stream no slot has ends as stale; one a slot that cannot be asked may have ends unavailable', async () => {
    const bus: Bus = new Map()
    const one = worker(bus, 'worker-1', {})
    worker(bus, 'worker-2', {})
    worker(bus, 'worker-3', {})
    expect(await collect(one.relay.observe(one.access('r'), new AbortController().signal))).toEqual(
      [STALE],
    )
    bus.delete('stream@worker-3')
    expect(await collect(one.relay.observe(one.access('r'), new AbortController().signal))).toEqual(
      [{ kind: 'ended', reason: 'unavailable', diagnostic: 'unit_holder_unreachable' }],
    )
  })

  it('an observer that stops is followed by the slot that streams, which stops its stream', async () => {
    const bus: Bus = new Map()
    const one = worker(bus, 'worker-1', {})
    const endless = async function* () {
      for (let n = 0; ; n += 1) {
        yield { kind: 'delta', n }
        await new Promise(done => setTimeout(done, 1))
      }
    }
    const two = worker(bus, 'worker-2', { r: endless })
    const observer = new AbortController()
    const seen: unknown[] = []
    for await (const frame of one.relay.observe(one.access('r'), observer.signal)) {
      seen.push(frame)
      if (seen.length === 3) observer.abort()
    }
    await new Promise(done => setTimeout(done, 5))
    expect(seen.length).toBeGreaterThanOrEqual(3)
    expect(two.stopped).toEqual(['r'])
  })

  it('one process alone reads its own stream and asks no one', async () => {
    const bus: Bus = new Map()
    const alone = worker(bus, undefined, {})
    expect(
      await collect(alone.relay.observe(alone.access('r'), new AbortController().signal)),
    ).toEqual([STALE])
  })
})
