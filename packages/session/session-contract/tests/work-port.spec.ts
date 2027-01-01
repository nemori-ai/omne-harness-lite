import { describe, expect, it } from 'vitest'
import {
  createWorkPort,
  inputSourceName,
  sourceRequestIdentities,
  type InputFate,
  type RoutedInput,
  type RunId,
  type SessionFailure,
  type WorkPorts,
  type WorkRead,
  type WorkSnapshot,
} from '@omne-harness/session-contract'
import { memoryAccess, ordinaryInput, sessionId } from '@omne-harness/session-contract/testing'

type Ordinary = Extract<RoutedInput, { kind: 'ordinary' }>
const { tenant } = memoryAccess('system')
const session = sessionId('s-1')
const AT = { tenant, session }
const ASKED = { ...AT, source: inputSourceName('test.notice'), request: 'notice-1' }
const MINE = sourceRequestIdentities(ASKED).input
const RUNNING = { kind: 'active', run: 'run-1' }
const FAILED_AND_WAITS = {
  run: { kind: 'terminal', terminal: { run: 'run-1', outcome: 'failed' } },
  awaitingPerson: true,
}
const GOES_ON = { pending: ['in-g'], goingOn: { input: 'in-g', runs: ['run-0', 'run-x', 'run-1'] } }

const record = (more: object = {}): WorkSnapshot =>
  ({
    ...AT,
    lifecycle: 'dormant',
    frozen: null,
    run: { kind: 'none' },
    pending: [],
    ...more,
  }) as unknown as WorkSnapshot

function portOver(read: WorkRead, over: Partial<WorkPorts> = {}) {
  const taken: Ordinary[] = []
  const stopped: unknown[] = []
  const port = createWorkPort({
    callOf: () => null,
    read: async () => read,
    accept: async ({ value }) => {
      taken.push(value)
      return { ok: {} }
    },
    fate: async () => ({ failure: { kind: 'denied', action: 'fate' } }),
    cancelRun: async input => {
      stopped.push(input)
      return { ok: {} }
    },
    ...over,
  })
  return { port, taken, stopped }
}
const refuses = (failure: SessionFailure) => async () => ({ failure })
const throws = async () => {
  throw new Error('gone')
}

describe('what is sent about a call of the work', () => {
  const call = {
    consumption: 'c-1',
    producer: { kind: 'tool', call: 'ref of call-1' },
    ordinal: 3,
    startedIn: 1,
    label: { intent: 'ask the helper', tool: 'Agents', command: 'dispatch', preview: 'helper' },
    source: 'launched',
    settled: 'input',
  }
  const callOf = (reference: string) => /^ref of (.*)$/u.exec(reference)?.[1] ?? null
  const openings = async (work: WorkRead, about?: string) => {
    const heard: (string | null)[] = []
    const { port, taken } = portOver(work, { callOf })
    const sent = await port.send({
      ...ASKED,
      ...(about === undefined ? {} : { about }),
      input: (id, opening) => (heard.push(opening), { ...ordinaryInput('late'), input: id }),
    })
    return { heard, taken: taken.length, sent }
  }

  it('opens by its short number and what it was for, long after it settled and in any session of the thread', async () => {
    const work = record({ backgroundCalls: [call], segment: { ordinal: 4, from: '90' } })
    expect((await openings(work, 'call-1')).heard).toEqual([
      'This is background call b3 (Agents dispatch: ask the helper).',
    ])
  })

  it('has no opening for a call that was at no time in the background, or for what comes of none', async () => {
    const work = record({ backgroundCalls: [call] })
    expect((await openings(work, 'call-2')).heard).toEqual([null])
    expect((await openings(work)).heard).toEqual([null])
    expect((await openings(record(), 'call-1')).heard).toEqual([null])
  })

  it('waits while the work cannot be read: it is never sent without saying which call it is of', async () => {
    const { heard, taken, sent } = await openings('unavailable', 'call-1')
    expect([heard, taken, sent.kind]).toEqual([[], 0, 'later'])
    expect((await openings('unavailable')).sent.kind).toBe('arrived')
  })
})

describe('how some work stands', () => {
  it.each([
    ['running', { run: RUNNING }],
    ['running', { run: RUNNING, frozen: {} }],
    ['waiting', { pending: ['in-1'] }],
    ['waiting', GOES_ON],
    ['waiting', { backgroundPlaceholders: [{}] }],
    ['quiet', { pending: ['in-1'], quietInputs: ['in-1'] }],
    ['quiet', { ...FAILED_AND_WAITS, pending: ['in-1'] }],
    ['quiet', { ...FAILED_AND_WAITS, backgroundPlaceholders: [{}] }],
    ['archived', { lifecycle: 'archived' }],
    ['frozen', { frozen: {} }],
  ])('%s: %j', async (stands, more) => {
    const work = record(more)
    expect(await portOver(work).port.standing(AT)).toEqual({ kind: 'work', stands, work })
  })

  it('is none for a session that is not there, and unavailable when that is not known', async () => {
    expect(await portOver('none').port.standing(AT)).toEqual({ kind: 'none' })
    expect(await portOver('unavailable').port.standing(AT)).toEqual({ kind: 'unavailable' })
    const { port } = portOver('none', { read: throws })
    expect(await port.standing(AT)).toEqual({ kind: 'unavailable' })
  })
})

describe('what is sent to some work', () => {
  const input = (id: Ordinary['input']) => ({ ...ordinaryInput('x'), input: id })

  it('goes in under the identity its source and request give it', async () => {
    const { port, taken } = portOver(record())
    expect(await port.send({ ...ASKED, input })).toEqual({ kind: 'arrived', input: MINE })
    expect(taken.map(value => value.input)).toEqual([MINE])
  })

  it.each([
    [refuses({ kind: 'archived' }), { kind: 'refused', reason: 'archived' }],
    [refuses({ kind: 'not-ready' }), { kind: 'later' }],
    [throws, { kind: 'unknown' }],
  ])('is told apart when it did not', async (accept, told) => {
    expect(await portOver(record(), { accept }).port.send({ ...ASKED, input })).toMatchObject(told)
  })

  it('has a fate, was never there, or cannot be asked now', async () => {
    const fate: InputFate = { kind: 'pending', returnedFrom: null }
    const asked = async (answer: WorkPorts['fate']) =>
      (await portOver(record(), { fate: answer }).port.fate(ASKED)) as unknown
    const of: unknown[] = []
    const known = async (input: unknown) => (of.push(input), { ok: fate })
    expect(await asked(known)).toEqual({ kind: 'known', fate })
    expect(of).toEqual([{ ...AT, input: MINE }])
    expect(await asked(refuses({ kind: 'denied', action: 'x' }))).toEqual({ kind: 'absent' })
    expect(await asked(refuses({ kind: 'quarantined', diagnostic: 'aside' }))).toEqual({
      kind: 'unavailable',
      diagnostic: 'aside',
    })
    expect(await asked(throws)).toMatchObject({ kind: 'unavailable' })
  })
})

describe('stopping some work', () => {
  const stop = (read: WorkRead, over: Partial<WorkPorts> = {}) => {
    const { port, stopped } = portOver(read, over)
    return port.stop({ ...AT, request: 'r', urgency: 'graceful' }).then(told => ({ told, stopped }))
  }

  it.each([
    ['the Run that is going', { run: RUNNING }, 'run-1'],
    ['the last one while the work is between two', GOES_ON, 'run-1'],
  ])('names %s', async (_what, more, run) => {
    const { told, stopped } = await stop(record(more))
    expect(told).toBe('asked')
    expect(stopped).toEqual([expect.objectContaining({ ...AT, run, urgency: 'graceful' })])
  })

  it.each<[string, WorkRead]>([
    ['stopped', 'none'],
    ['stopped', record()],
    ['later', 'unavailable'],
    ['later', record({ pending: ['in-1'] })],
    ['stopped', record({ ...FAILED_AND_WAITS, pending: ['in-1'] })],
    ['later', record({ ...FAILED_AND_WAITS, backgroundPlaceholders: [{}] })],
  ])('is %s with no Run to name', async (told, read) => {
    expect(await stop(read)).toEqual({ told, stopped: [] })
  })

  it('is asked again when the answer did not come, or was a refusal', async () => {
    const going = record({ run: RUNNING })
    expect((await stop(going, { cancelRun: throws })).told).toBe('later')
    const cancelRun = refuses({ kind: 'not-ready' })
    expect((await stop(going, { cancelRun })).told).toBe('later')
  })

  it('stops the Run that was named and none that came after it', async () => {
    const going = record({ run: { kind: 'active', run: 'run-2' } })
    const named = async (run: string) => {
      const { port, stopped } = portOver(going)
      const asked = { ...AT, request: 'r', urgency: 'graceful', run: run as RunId } as const
      return [await port.stop(asked), stopped.length]
    }
    expect(await named('run-1')).toEqual(['stopped', 0])
    expect(await named('run-2')).toEqual(['asked', 1])
  })

  it('reads the work it stops, and is one operation for one request about one Run', async () => {
    const reads: unknown[] = []
    const { port, stopped } = portOver('none', {
      read: async at => (
        reads.push(at),
        record({ run: { kind: 'active', run: reads.length < 3 ? 'run-1' : 'run-2' } })
      ),
    })
    for (const request of ['r', 'r', 'r', 'other'])
      await port.stop({ ...AT, request, urgency: 'graceful' })
    expect(reads).toEqual([AT, AT, AT, AT])
    const [first, again, ofAnother, another] = stopped.map(
      item => (item as { operation: string }).operation,
    )
    expect(again).toBe(first)
    expect(new Set([first, ofAnother, another]).size).toBe(3)
  })
})
