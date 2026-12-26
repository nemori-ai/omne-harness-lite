import { describe, expect, it } from 'vitest'
import {
  createWorkLines,
  inputSourceName,
  sourceRequestIdentities,
  type InputFate,
  type RoutedInput,
  type RunId,
  type SessionFailure,
  type SessionId,
  type WorkLinePorts,
  type WorkRead,
  type WorkSnapshot,
} from '@omne-harness/session-contract'
import { memoryAccess, ordinaryInput, sessionId } from '@omne-harness/session-contract/testing'

type Ordinary = Extract<RoutedInput, { kind: 'ordinary' }>
const { tenant } = memoryAccess('system')
const [S1, S2, S3] = ['s-1', 's-2', 's-3'].map(sessionId) as [SessionId, SessionId, SessionId]
const SOURCE = inputSourceName('test.notice')
const RUNNING = { kind: 'active', run: 'run-1' }
const FAILED_AND_WAITS = {
  run: { kind: 'terminal', terminal: { run: 'run-1', outcome: 'failed' } },
  awaitingPerson: true,
}

const session = (id: SessionId, more: object = {}): WorkSnapshot =>
  ({
    session: id,
    tenant,
    lifecycle: 'active',
    frozen: null,
    run: { kind: 'none' },
    pending: [],
    ...more,
  }) as unknown as WorkSnapshot
const after = (id: SessionId, chain: readonly SessionId[], more: object = {}) =>
  session(id, {
    line: chain[0],
    relation: { kind: 'handoff', origin: chain.at(-1), chain },
    ...more,
  })

/** A line as the records of its sessions tell it; `accept` and `cancelRun` answer as Session does. */
function lines(
  records: Record<string, WorkSnapshot | 'unavailable'>,
  over: Partial<WorkLinePorts<string>> = {},
) {
  const reads: string[] = []
  const known = new Set<string>()
  const taken: (readonly [SessionId, Ordinary])[] = []
  const stopped: unknown[] = []
  const fates: Record<string, InputFate> = {}
  const work = createWorkLines<string>({
    read: async ({ session: id }): Promise<WorkRead> => {
      reads.push(id)
      return records[id] ?? 'none'
    },
    accept: async ({ session: id, operation, value }) => {
      const record = records[id]
      if (known.has(operation)) return { ok: { recovered: true } }
      if (record === undefined || record === 'unavailable')
        return { failure: { kind: 'denied', action: 'accept' } }
      if (record.continuedBy !== undefined)
        return { failure: { kind: 'continued', successor: record.continuedBy } }
      if (record.lifecycle === 'archived') return { failure: { kind: 'archived' } }
      known.add(operation)
      taken.push([id, value])
      return { ok: {} }
    },
    fate: async ({ session: id, input }) => {
      const found = fates[`${id}/${input}`]
      return found === undefined ? { failure: { kind: 'denied', action: 'fate' } } : { ok: found }
    },
    cancelRun: async input => {
      stopped.push(input)
      return { ok: {} }
    },
    ...over,
  })
  const send = (address: SessionId) =>
    work.send({
      principal: 'system',
      tenant,
      address,
      source: SOURCE,
      request: 'notice-1',
      input: input => ({ ...ordinaryInput('x'), input }),
    })
  const fate = (address: SessionId) =>
    work.fate({ principal: 'system', tenant, address, source: SOURCE, request: 'notice-1' })
  return { work, reads, taken, stopped, send, fates, fate }
}
const inputIn = (id: SessionId) =>
  sourceRequestIdentities({ tenant, source: SOURCE, request: 'notice-1', session: id }).input

const TWO = { [S1]: session(S1, { continuedBy: S2 }), [S2]: after(S2, [S1]) }

describe('the work of a session, asked from any session of its line', () => {
  it('has one name, and is of the session that goes on with it', async () => {
    const { work } = lines(TWO)
    for (const at of [S1, S2]) {
      expect(await work.lineOf({ tenant, session: at })).toEqual({ kind: 'line', line: S1 })
      expect(await work.standing({ tenant, session: at })).toMatchObject({
        kind: 'work',
        line: S1,
        segments: [S1, S2],
        session: S2,
        stands: 'quiet',
      })
    }
  })

  it.each([
    ['running', { run: RUNNING }],
    ['running', { run: RUNNING, frozen: {} }],
    ['waiting', { pending: ['in-1'] }],
    ['waiting', { backgroundPlaceholders: [{}] }],
    ['quiet', { pending: ['in-1'], quietInputs: ['in-1'] }],
    ['quiet', { ...FAILED_AND_WAITS, pending: ['in-1'] }],
    ['quiet', { ...FAILED_AND_WAITS, backgroundPlaceholders: [{}] }],
    ['archived', { lifecycle: 'archived' }],
    ['frozen', { frozen: {} }],
  ])('stands %s', async (stands, more) => {
    const { work } = lines({ ...TWO, [S2]: after(S2, [S1], more) })
    expect(await work.standing({ tenant, session: S1 })).toMatchObject({ session: S2, stands })
  })

  it('is told of the one snapshot that says who goes on: a handoff after it changes nothing in the answer', async () => {
    const { work, reads } = lines({ [S1]: session(S1, { run: RUNNING }) })
    expect(await work.standing({ tenant, session: S1 })).toMatchObject({ stands: 'running' })
    expect(reads).toEqual([S1])
  })

  it('is on its way while the session that goes on is not created: neither at rest, nor over, nor nobody’s', async () => {
    const { work, send } = lines({ [S1]: session(S1, { continuedBy: S2 }) })
    const at = { tenant, session: S1 }
    expect(await work.standing(at)).toEqual({
      kind: 'on-the-way',
      line: S1,
      segments: [S1],
      from: S1,
      next: S2,
    })
    expect(await work.voiceOf(at)).toEqual({ kind: 'moved', to: S2 })
    expect(await work.stop({ ...at, request: 'r', urgency: 'graceful' })).toBe('later')
    expect((await send(S1)).kind).toBe('later')
  })

  it('tells what it cannot read, and what is not there, apart from everything else', async () => {
    const away = lines({ [S1]: session(S1, { continuedBy: S2 }), [S2]: 'unavailable' })
    expect(await away.work.standing({ tenant, session: S1 })).toEqual({ kind: 'unavailable' })
    expect(await away.work.voiceOf({ tenant, session: S1 })).toEqual({ kind: 'unavailable' })
    const none = lines({})
    for (const ask of [none.work.standing, none.work.lineOf, none.work.voiceOf])
      expect(await ask({ tenant, session: S1 })).toEqual({ kind: 'none' })
    const thrown = lines({}, { read: () => Promise.reject(new Error('gone')) })
    expect(await thrown.work.lineOf({ tenant, session: S1 })).toEqual({ kind: 'unavailable' })
  })

  it('is spoken for by the agent of the session that goes on with it, and by no earlier one', async () => {
    const { work } = lines({
      ...TWO,
      [S2]: after(S2, [S1], { continuedBy: S3 }),
      [S3]: after(S3, [S1, S2]),
    })
    expect(await work.voiceOf({ tenant, session: S3 })).toEqual({ kind: 'acts', line: S1 })
    for (const at of [S1, S2])
      expect(await work.voiceOf({ tenant, session: at })).toEqual({ kind: 'moved', to: S3 })
  })
})

describe('a request to the work of a session', () => {
  it('begins at the session it was addressed to and arrives once in the one that goes on', async () => {
    const { send, taken } = lines(TWO)
    const arrived = { kind: 'arrived', session: S2, input: inputIn(S2) }
    expect(await send(S1)).toEqual(arrived)
    expect(await send(S1)).toEqual(arrived)
    expect(taken.map(([id, { input }]) => [id, input])).toEqual([[S2, inputIn(S2)]])
  })

  it('is recognised where it arrived before the work was handed on', async () => {
    const records: Record<string, WorkSnapshot> = { [S1]: session(S1) }
    const { send, taken } = lines(records)
    await send(S1)
    Object.assign(records, TWO)
    expect(await send(S1)).toEqual({ kind: 'arrived', session: S1, input: inputIn(S1) })
    expect(taken).toHaveLength(1)
  })

  it.each([
    [{ kind: 'conflict', operation: 'known' }, 'arrived'],
    [{ kind: 'archived' }, 'refused'],
    [{ kind: 'commit-unknown', operation: 'x' }, 'unknown'],
  ])('%j means %s', async (failure, kind) => {
    const { send } = lines(TWO, { accept: async () => ({ failure: failure as SessionFailure }) })
    expect((await send(S1)).kind).toBe(kind)
  })

  it('that threw may have arrived: it is to be made again', async () => {
    const { send } = lines(TWO, { accept: () => Promise.reject(new Error('gone')) })
    expect((await send(S1)).kind).toBe('unknown')
  })
})

describe('what became of a request to the work of a session', () => {
  const waits = { kind: 'pending', returnedFrom: null } as const
  const done = { kind: 'answered', run: 'run-1' as RunId, terminal: 'completed' } as const
  const THREE = {
    ...TWO,
    [S2]: after(S2, [S1], { continuedBy: S3 }),
    [S3]: after(S3, [S1, S2]),
  }

  it('is told by the session that has it, also when it was sent on from the address', async () => {
    const { fates, fate } = lines(THREE)
    expect(await fate(S1)).toEqual({ kind: 'absent' })
    fates[`${S3}/${inputIn(S3)}`] = waits
    expect(await fate(S1)).toEqual({ kind: 'known', session: S3, fate: waits })
    fates[`${S3}/${inputIn(S3)}`] = done
    for (const address of [S1, S2, S3])
      expect(await fate(address)).toEqual({ kind: 'known', session: S3, fate: done })
  })

  it('goes along with an input that was forwarded while it waited, under the identity it had', async () => {
    const { fates, fate } = lines(THREE)
    fates[`${S1}/${inputIn(S1)}`] = { ...waits, continuedBy: S2 }
    expect(await fate(S1)).toMatchObject({ kind: 'known', session: S2, fate: { kind: 'pending' } })
    fates[`${S2}/${inputIn(S1)}`] = { ...waits, continuedBy: S3 }
    fates[`${S3}/${inputIn(S1)}`] = done
    expect(await fate(S1)).toEqual({ kind: 'known', session: S3, fate: done })
  })

  it('names the session that goes on with the work it opened, and says no more than the Run that took it', async () => {
    const { fates, fate } = lines(TWO)
    fates[`${S1}/${inputIn(S1)}`] = { ...done, continuedBy: S2 }
    expect(await fate(S1)).toMatchObject({ session: S2, fate: { kind: 'answered' } })
  })

  it('is not known while a session of the line does not answer or cannot be read', async () => {
    const gone = lines(TWO, { fate: () => Promise.reject(new Error('gone')) })
    const away = lines({ [S1]: 'unavailable' })
    const full = { failure: { kind: 'quarantined', diagnostic: 'x' } } as never
    const kept = lines(TWO, { fate: async () => full })
    for (const { fate } of [gone, away, kept]) expect((await fate(S1)).kind).toBe('unavailable')
  })
})

describe('a stop of the work of a session', () => {
  const stop = { tenant, session: S1, request: 'stop-1', urgency: 'force' } as const

  it('ends the Run of the session that goes on, or of the one that is leaving; at rest there is nothing to stop', async () => {
    const going = lines({ ...TWO, [S2]: after(S2, [S1], { run: RUNNING }) })
    expect(await going.work.stop(stop)).toBe('asked')
    expect(going.stopped).toMatchObject([{ session: S2, run: 'run-1', urgency: 'force' }])
    const leaving = lines({ [S1]: session(S1, { continuedBy: S2, run: RUNNING }) })
    expect(await leaving.work.stop(stop)).toBe('asked')
    expect(leaving.stopped).toMatchObject([{ session: S1 }])
    expect(await lines(TWO).work.stop(stop)).toBe('stopped')
    expect(await lines({}).work.stop(stop)).toBe('stopped')
  })

  it('is over when the Run failed and gave its input back: only a person opens the next one', async () => {
    const stood = (more: object) => lines({ ...TWO, [S2]: after(S2, [S1], more) }).work.stop(stop)
    expect(await stood({ ...FAILED_AND_WAITS, pending: ['in-1'] })).toBe('stopped')
    expect(await stood({ ...FAILED_AND_WAITS, backgroundPlaceholders: [{}] })).toBe('later')
  })

  it('is asked again while an input is to open a Run, or the answer is not known', async () => {
    const waiting = lines({ ...TWO, [S2]: after(S2, [S1], { pending: ['in-1'] }) })
    expect(await waiting.work.stop(stop)).toBe('later')
    const running = { ...TWO, [S2]: after(S2, [S1], { run: RUNNING }) }
    const lost = lines(running, { cancelRun: () => Promise.reject(new Error('gone')) })
    const refused = { failure: { kind: 'not-ready' } } as const
    const early = lines(running, { cancelRun: async () => refused })
    const away = lines({ [S1]: 'unavailable' })
    for (const { work } of [lost, early, away]) expect(await work.stop(stop)).toBe('later')
  })

  it('is one operation however often it is asked, and another for another request, Run or session', async () => {
    const named = async (id: SessionId, run: string, request: string) => {
      const { work, stopped } = lines({ [id]: session(id, { run: { kind: 'active', run } }) })
      await work.stop({ tenant, session: id, request, urgency: 'force' })
      return (stopped[0] as { operation: string }).operation
    }
    const first = await named(S1, 'run-1', 'stop-1')
    expect(await named(S1, 'run-1', 'stop-1')).toBe(first)
    const others = [
      await named(S2, 'run-1', 'stop-1'),
      await named(S1, 'run-2', 'stop-1'),
      await named(S1, 'run-1', 'stop-2'),
    ]
    expect(new Set([first, ...others]).size).toBe(4)
  })
})
