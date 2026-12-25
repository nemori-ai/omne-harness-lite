import { tenantCodec } from '@omne-harness/legal-identity'
import { decodePosition, HANDED_OFF } from '@omne-harness/goal-session'
import {
  createWorkLines,
  type InputId,
  type RoutedInput,
  type RunId,
  type SessionFailure,
  type SessionId,
  type WorkLines,
  type WorkSnapshot,
} from '@omne-harness/session-contract'
import { sessionId, testingTenant } from '@omne-harness/session-contract/testing'

export const LEGAL = testingTenant(
  'org_h0ff0000000000000000000000',
  'acc_h0ff0000000000000000000000',
)
const encoded = tenantCodec.encode(LEGAL)
if (!encoded.ok) throw new Error('the test tenant has no text')
export const TENANT = encoded.value

/** What a domain could get wrong about a line of work. Each must be seen by the comparison. */
export type Fault =
  | 'starts-at-the-head'
  | 'keyed-by-session'
  | 'not-created-is-gone'
  | 'calls-without-segment'
  | 'any-session-acts'

export type Entry = Readonly<{ id: string; kind: string; payload: unknown }>
type Waiting = Readonly<{ input: InputId; role: 'user' | 'system_reminder'; text: string }>
type Seat = {
  readonly id: SessionId
  readonly line: SessionId
  readonly entries: Entry[]
  readonly taken: Set<string>
  waiting: Waiting[]
  next: SessionId | null
  created: boolean
  archived: boolean
  run: Readonly<{ id: RunId; initial: readonly InputId[] }> | null
  calls: number
}
type Ordinary = Extract<RoutedInput, { kind: 'ordinary' }>
export type Delivered = Readonly<{ line: SessionId; source: string; text: string }>

const BATON = 'the baton'
const textOf = ({ message }: Ordinary): string =>
  message.blocks.map(block => ('text' in block ? String(block.text) : '')).join('')
const failed = (failure: object) => ({ failure: failure as SessionFailure })
const hex = (at: number) => sessionId(at.toString(16).padStart(64, '0'))

/** Sessions as a domain meets them through the work line: histories, runs, and a handoff that can be made at any step. */
// That an input on a line is processed once is held by the checks of Session itself, on its real decisions.
export function sessionWorld(fault: Fault | null = null) {
  const seats = new Map<SessionId, Seat>()
  const delivered: Delivered[] = []
  const callNumbers = new Map<string, number>()
  const names = new Map<string, string>()
  const state = { losesNextAnswer: false, stopped: 0, step: 0 }
  let made = 0

  const seat = (session: string): Seat => {
    const found = seats.get(session as SessionId)
    if (found === undefined) throw new Error(`no session ${session}`)
    return found
  }
  function add(id: SessionId, line: SessionId, created: boolean): Seat {
    const blank = { entries: [], taken: new Set<string>(), waiting: [], next: null }
    const fresh: Seat = { id, line, ...blank, created, archived: false, run: null, calls: 0 }
    seats.set(id, fresh)
    return fresh
  }
  const segmentsOf = (line: SessionId) => [...seats.values()].filter(each => each.line === line)
  function headOf(session: string): Seat {
    let at = seat(session)
    while (at.next !== null) at = seat(at.next)
    return at
  }
  const append = ({ entries }: Seat, kind: string, payload: unknown = {}) =>
    void entries.push({ id: String(entries.length + 1), kind, payload })
  const said = (at: Seat, role: string, text: string) =>
    append(at, `message.${role}`, { message: { role, blocks: [{ kind: 'text', text }] } })

  function begin(at: Seat, inputs: readonly Waiting[]) {
    for (const { role, text } of inputs) said(at, role, text)
    append(at, 'run.started')
    made += 1
    at.run = { id: `run-${String(made)}` as RunId, initial: inputs.map(({ input }) => input) }
  }

  function snapshotOf(at: Seat): WorkSnapshot {
    const chain = segmentsOf(at.line)
      .slice(0, segmentsOf(at.line).indexOf(at))
      .map(({ id }) => id)
    const line = fault === 'keyed-by-session' ? at.id : at.line
    const took = { line, relation: { kind: 'handoff', origin: chain.at(-1), chain } }
    return {
      tenant: LEGAL,
      session: at.id,
      lifecycle: at.archived ? 'archived' : at.run === null ? 'dormant' : 'active',
      frozen: null,
      attendance: 'unattended',
      definition: { name: 'coding', adopted: { revision: '1' } },
      creation: { workspace: null, workspaceAttachment: null },
      run:
        at.run === null
          ? { kind: 'none' }
          : { kind: 'active', run: at.run.id, initial: at.run.initial },
      pending: at.waiting.map(({ input }) => input),
      ...(chain.length === 0 ? {} : took),
      ...(at.next === null ? {} : { continuedBy: at.next }),
    } as unknown as WorkSnapshot
  }

  const real = createWorkLines<unknown>({
    async read({ session }) {
      const found = seats.get(session)
      return found?.created === true ? snapshotOf(found) : 'none'
    },
    async accept({ session, operation, value }) {
      const at = seats.get(session)
      if (at?.created !== true) return failed({ kind: 'denied', action: 'accept' })
      if (!at.taken.has(operation)) {
        if (at.next !== null) return failed({ kind: 'continued', successor: at.next })
        if (at.archived) return failed({ kind: 'archived' })
        at.taken.add(operation)
        const text = textOf(value)
        at.waiting.push({ input: value.input, role: 'system_reminder', text })
        delivered.push({ line: at.line, source: value.source, text })
      }
      const lost = state.losesNextAnswer
      state.losesNextAnswer = false
      return lost ? failed({ kind: 'commit-unknown', operation }) : { ok: null }
    },
    fate: async () => failed({ kind: 'denied', action: 'fate' }),
    async cancelRun({ session, run }) {
      const at = seat(session)
      if (at.run?.id === run) {
        at.run = null
        state.stopped += 1
      }
      return { ok: null }
    },
  })

  const gone = fault === 'not-created-is-gone'
  const broken: Partial<WorkLines<unknown>> = {
    ...(fault === 'keyed-by-session' && {
      lineOf: async at => ({ kind: 'line', line: at.session as never }),
      async standing(at) {
        const now = await real.standing(at)
        return now.kind === 'none' || now.kind === 'unavailable'
          ? now
          : { ...now, line: at.session as never }
      },
    }),
    ...(gone && {
      async standing(at) {
        const now = await real.standing(at)
        return now.kind === 'on-the-way' ? { kind: 'none' } : now
      },
      async send(request) {
        const sent = await real.send(request)
        return sent.kind === 'later' ? { kind: 'refused', reason: 'denied', detail: '' } : sent
      },
    }),
    ...(fault === 'starts-at-the-head' && {
      async send(request) {
        const at = await real.standing({ tenant: request.tenant, session: request.address })
        return real.send(at.kind === 'work' ? { ...request, address: at.session } : request)
      },
    }),
  }
  const lines: WorkLines<unknown> = { ...real, ...broken }

  /** The entries of the work itself up to a place, over every session before it: the same number wherever the handoffs were. */
  function placeOf(position: string): number {
    const place = decodePosition(position)
    if (place === null) throw new Error(`no place: ${position}`)
    const segments = segmentsOf(seat(place.session).line)
    const before = segments.slice(0, segments.indexOf(seat(place.session)))
    const until = seat(place.session).entries.filter(({ id }) => Number(id) <= Number(place.entry))
    const all = [...before.flatMap(({ entries }) => entries), ...until]
    return all.filter(({ kind }) => /^message\.(?:user|assistant|tool)$/u.test(kind)).length
  }
  const named = /s(\d+):(call_\d+)/gu
  const placed = /\b([0-9a-f]{64})#(\d+)/gu
  const identity = /\b(?:[a-z]+_)?[0-9a-f]{64}\b/gu

  return {
    lines,
    state,
    delivered,
    seat,
    headOf,
    segmentsOf: (session: string) => segmentsOf(seat(session).line).map(({ id }) => id),
    open(name: string): SessionId {
      made += 1
      names.set(hex(made), name)
      return add(hex(made), hex(made), true).id
    },
    /** A session a domain makes itself, known to the comparison by a name of its own. */
    opens(id: SessionId, name: string) {
      names.set(id, name)
      if (!seats.has(id)) add(id, id, true)
    },
    names,
    snapshotOf: (session: string): WorkSnapshot | null => {
      const found = seats.get(session as SessionId)
      return found?.created === true ? snapshotOf(found) : null
    },
    /** A person says something where the work is. */
    says(session: string, text: string) {
      made += 1
      headOf(session).waiting.push({ input: `in-${String(made)}` as InputId, role: 'user', text })
    },
    /** The session takes up what waits; false when it is at work already or nothing waits. */
    takesUp(session: string): boolean {
      const at = headOf(session)
      if (!at.created || at.archived || at.run !== null || at.waiting.length === 0) return false
      const { waiting } = at
      at.waiting = []
      begin(at, waiting)
      return true
    },
    rests: (session: string) => void (headOf(session).run = null),
    /** One tool call of the agent, asked for and answered; its name is counted per session, as a model does. */
    calls(session: string, name: string, args: Readonly<Record<string, string>>, shown: string) {
      const at = headOf(session)
      at.calls += 1
      const callId = `call_${String(at.calls)}`
      const entries = Object.entries(args).map(([key, value]) => ({
        key,
        value: { kind: 'string', value },
      }))
      const asked = { kind: 'tool_call', callId, name, arguments: { kind: 'object', entries } }
      append(at, 'message.assistant', { message: { role: 'assistant', blocks: [asked] } })
      const blocks = [
        { kind: 'tool_result', callId },
        { kind: 'text', text: shown },
      ]
      append(at, 'message.tool', { message: { role: 'tool', blocks } })
      const segments = segmentsOf(at.line)
      const ref = `s${String(segments.indexOf(at) + 1)}:${callId}`
      const before = segments
        .slice(0, segments.indexOf(at))
        .reduce((sum, { calls }) => sum + calls, 0)
      callNumbers.set(`${at.line}/${ref}`, before + at.calls)
      return { ref, callId }
    },
    /** The session at work hands the work on; the next one is recorded and not there yet. */
    handsOn(session: string): boolean {
      const at = headOf(session)
      if (at.run === null || !at.created) return false
      append(at, HANDED_OFF)
      at.run = null
      made += 1
      const next = add(hex(made), at.line, false)
      next.waiting = at.waiting
      at.waiting = []
      at.next = next.id
      return true
    },
    isOnTheWay: (session: string) => !headOf(session).created,
    /** The next session is made and goes on with the round it took over. */
    arrives(session: string) {
      const at = headOf(session)
      if (at.created) return
      at.created = true
      begin(at, [{ input: `baton-${at.id}` as InputId, role: 'system_reminder', text: BATON }])
    },
    archive: (session: string) => void (seat(session).archived = true),
    /** A value as the work has it: a session, a place or a call named by what it is on its line. */
    inTermsOfTheWork<T>(session: string, value: T): unknown {
      const { line } = seat(session)
      const text = JSON.stringify(value)
        .replace(placed, place => `@${String(placeOf(place))}`)
        .replace(named, ref => `#${String(callNumbers.get(`${line}/${ref}`) ?? ref)}`)
        .replace(identity, id => names.get(seats.get(id as SessionId)?.line ?? id) ?? id)
      return JSON.parse(text) as unknown
    },
  }
}
export type SessionWorld = ReturnType<typeof sessionWorld>
