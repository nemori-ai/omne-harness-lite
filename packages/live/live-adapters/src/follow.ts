import { tenantCodec, tenantEquals, type TenantId } from '@omne-harness/legal-identity'
import type { Leg } from '@omne-harness/live-contract'
import type { SessionId, WorkPort } from '@omne-harness/session-contract'
import { frontOf } from './front.ts'
import {
  LINE_KINDS,
  LINE_START,
  lineAfter,
  type LineEntry,
  type LineSaid,
  type LineState,
} from './line.ts'
import { LIVE_LINE } from './sources.ts'
import { MODEL, systemInput } from './system-input.ts'

export const LINE_AGAIN_MS = 1000

/** The entries of the session after one of them, oldest first; `more`: there are others behind these. */
export type LinePage = Readonly<{ entries: readonly LineEntry[]; more: boolean }>
export type LinePorts = Readonly<{
  read(
    at: Readonly<{ tenant: TenantId; session: SessionId; after: string | null }>,
  ): Promise<LinePage | 'unavailable'>
  send: WorkPort['send']
  pause(ms: number, until: AbortSignal): Promise<void>
}>

type Open = {
  readonly leg: string
  readonly tenant: TenantId
  readonly session: SessionId
  readonly front: SessionId
  readonly over: AbortController
  /** The last entry told, and what is folded up to it. */
  after: string | null
  state: LineState
  /** Said while the call was not there yet: the call is told, nobody is spoken to. */
  before: boolean
  going: boolean
  again: boolean
}

const UNKNOWN = { kind: 'unknown' } as const
/** The ends of a leg that leave its call open on the other side, for as long as the upstream does not notice. */
const LEFT_OPEN: ReadonlySet<string> = new Set(['left', 'runtime-lost'])
const HANG_UP_TRIES = 30

const RELEVANT: ReadonlySet<string> = new Set(LINE_KINDS)

/** The session each open call of this process is with, followed while the call is open: what it says goes to the front. */
export class LineFollower {
  readonly #ports: LinePorts
  readonly #after = new Map<string, string | null>()
  readonly #calls = new Map<string, Open>()
  readonly #gone = new AbortController()

  constructor(ports: LinePorts) {
    this.#ports = ports
  }

  begins(front: string, after: string | null): void {
    if (!this.#after.has(front)) this.#after.set(front, after)
  }

  changed({ ref, front, phase }: Leg): void {
    if (phase.state === 'connected') return this.#open(ref, front)
    if (phase.state !== 'ended') return
    const call = this.#calls.get(front)
    if (call?.leg === ref.leg) {
      call.over.abort()
      this.#calls.delete(front)
      if (LEFT_OPEN.has(phase.reason.kind)) void this.#hangUp(call)
    }
    if (phase.reason.kind !== 'superseded') this.#after.delete(front)
  }

  committed(tenant: TenantId, session: SessionId, kinds: readonly string[]): void {
    if (!kinds.some(kind => RELEVANT.has(kind))) return
    const call = this.#of(tenant, session)
    if (call !== undefined) void this.#go(call)
  }

  /** The errands nobody answered yet of the call open with this session; null while none is open. */
  errandsOf(tenant: TenantId, session: SessionId): readonly string[] | null {
    const call = this.#of(tenant, session)
    return call === undefined ? null : [...call.state.open.values()].map(({ errand }) => errand)
  }

  dispose(): void {
    this.#gone.abort()
    for (const { over } of this.#calls.values()) over.abort()
    this.#calls.clear()
    this.#after.clear()
  }

  #of(tenant: TenantId, session: SessionId): Open | undefined {
    return [...this.#calls.values()].find(
      call => call.session === session && tenantEquals(call.tenant, tenant),
    )
  }

  #open(ref: Leg['ref'], front: string): void {
    const tenant = tenantCodec.parse(ref.tenant)
    const after = this.#after.get(front)
    if (!tenant.ok || this.#calls.has(front) || after === undefined) return
    const call: Open = {
      leg: ref.leg,
      tenant: tenant.value,
      session: ref.session as SessionId,
      front: frontOf(tenant.value, front).session,
      over: new AbortController(),
      after,
      state: LINE_START,
      before: true,
      going: false,
      again: false,
    }
    this.#calls.set(front, call)
    void this.#go(call)
  }

  async #go(call: Open): Promise<void> {
    call.again = true
    if (call.going) return
    call.going = true
    while (call.again && !call.over.signal.aborted) {
      call.again = false
      await this.#drain(call)
    }
    call.going = false
  }

  async #drain(call: Open): Promise<void> {
    const { tenant, session, over } = call
    while (!over.signal.aborted) {
      const page = await this.#ports
        .read({ tenant, session, after: call.after })
        .catch(() => 'unavailable' as const)
      if (page === 'unavailable') {
        await this.#ports.pause(LINE_AGAIN_MS, over.signal)
        continue
      }
      for (const entry of page.entries) {
        const { state, said } = lineAfter(call.state, call.front, entry)
        if (said !== null) await this.#tell(call, entry.id, said)
        if (over.signal.aborted) return
        call.state = state
        call.after = entry.id
      }
      if (page.more) continue
      call.before = false
      return
    }
  }

  async #hangUp({ tenant, front, leg }: Open): Promise<void> {
    const words = { text: 'The person hung up.', seen: MODEL, said: { over: true } }
    const at = { tenant, session: front, source: LIVE_LINE, request: `${leg}/over` }
    for (let tries = 0; tries < HANG_UP_TRIES; tries += 1) {
      const sent = await this.#ports
        .send({ ...at, input: id => systemInput(LIVE_LINE, id, words) })
        .catch(() => UNKNOWN)
      if (sent.kind === 'arrived' || sent.kind === 'refused') return
      await this.#ports.pause(LINE_AGAIN_MS, this.#gone.signal)
      if (this.#gone.signal.aborted) return
    }
  }

  async #tell(call: Open, entry: string, said: LineSaid): Promise<void> {
    const { text, settles } = said
    const speak = said.speak && !call.before
    while (!call.over.signal.aborted) {
      const sent = await this.#ports
        .send({
          tenant: call.tenant,
          session: call.front,
          source: LIVE_LINE,
          request: entry,
          input: id =>
            systemInput(LIVE_LINE, id, {
              text,
              seen: MODEL,
              said: { speak, settles: [...settles] },
            }),
        })
        .catch(() => UNKNOWN)
      if (sent.kind === 'arrived' || sent.kind === 'refused') return
      await this.#ports.pause(LINE_AGAIN_MS, call.over.signal)
    }
  }
}
