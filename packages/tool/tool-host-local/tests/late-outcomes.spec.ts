import type { ContentBlock } from '@omne-harness/content-block'
import { hostKey, type CallRecord, type LedgerWrite } from '@omne-harness/tool'
import {
  decodeToolOperationId,
  encodeToolInvocationRef,
  type ToolDelivery,
  type ToolTerminal,
} from '@omne-harness/tool-contract'
import {
  decodeToolDeliveryId,
  decodeToolResultVersion,
  decodeToolRevision,
  decodeToolWaitId,
} from '@omne-harness/tool-contract/provider'
import { createLocalInvocationSource, type LateOutcome } from '@omne-harness/tool-host-local'
import { describe, expect, it } from 'vitest'
import { forwardingConsumer, sourceDomain } from '../src/invocation-forwarding.ts'
import { createLocalCallRecords } from '../src/call-records.ts'
import { forwardedControl, type ForwardedEnd } from '../src/forwarded-ends.ts'
import { leftKey } from '../src/late-outcomes.ts'
import { createLocalTextResults } from '../src/text-results.ts'
import { callId, evidence } from './coordinator-values.ts'
import { forwardingFixture, ok } from './forwarding-values.ts'

type Result = Extract<ToolDelivery<ContentBlock>, { kind: 'result' }>
const control = {
  kind: 'interrupted',
  cause: { kind: 'control', operation: ok(decodeToolOperationId('stop-1')), withdrawn: true },
} as const
const asked = (intent: object) =>
  ({
    phase: 'settled',
    terminal: control,
    controls: [{ operation: control.cause.operation, intent }],
  }) as never as Partial<CallRecord['state']>
const CUT_IN = { kind: 'background', otherwise: 'withdraw', by: 'new-input' } as const
const atLimit = { kind: 'interrupted', cause: { kind: 'foreground-limit' } } as const
const STOP = { kind: 'stop' } as const
const LIMIT = { kind: 'background', otherwise: 'stop', by: 'limit' } as const
/** Controls as a call records them, in the order they were taken. */
const taken = (...controls: readonly (readonly [intent: object, progress: string])[]) =>
  controls.map(([intent, kind], nth) => ({
    operation: ok(decodeToolOperationId(`control-${nth}`)),
    intent,
    progress: { kind },
  }))
const LIMIT_ROWS = [
  ['it was stopped before', taken([STOP, 'accepted'], [LIMIT, 'accepted']), false],
  [
    'it was stopped before, and the stop is over by now',
    taken([STOP, 'already-ended'], [LIMIT, 'accepted']),
    false,
  ],
  [
    'it was withdrawn before',
    taken(
      [{ kind: 'withdraw', reach: 'foreground-and-unadmitted' }, 'pending'],
      [LIMIT, 'pending'],
    ),
    false,
  ],
  ['a stop came after', taken([LIMIT, 'accepted'], [STOP, 'already-ended']), true],
  [
    'a withdrawal before did not reach it',
    taken(
      [{ kind: 'withdraw', reach: 'foreground-and-unadmitted' }, 'rejected'],
      [LIMIT, 'accepted'],
    ),
    true,
  ],
  [
    'it was only asked to go to the background before',
    taken(
      [{ kind: 'background', otherwise: 'reject', by: 'person' }, 'rejected'],
      [LIMIT, 'accepted'],
    ),
    true,
  ],
] as const
const lost = { kind: 'failed', cause: 'runtime-lost', diagnostic: 'gone' } as const

/** A target forwarded by a parent, whose outcome is pushed as the runtime does it. */
async function lateFixture() {
  const f = await forwardingFixture({ durableDeclaration: true })
  const told: LateOutcome<string>[] = []
  const teller = { present: true, answers: [] as (boolean | 'throws')[] }
  const source = createLocalInvocationSource({
    ...f.input,
    outcomes: () =>
      teller.present
        ? async outcome => {
            told.push(outcome)
            const answer = teller.answers.shift() ?? true
            if (answer === 'throws') throw new Error('offline')
            return answer
          }
        : undefined,
  })
  const target = await source.forwarding.resolve({
    ...f.parent,
    intent: f.intent,
    target: f.target,
  })
  if (target.kind !== 'bound') throw new Error(JSON.stringify(target))
  const { tenant } = f.parent
  const reference = ok(
    encodeToolInvocationRef({ tenant, call: target.call, admission: target.admission }),
  )
  const payload: Result = {
    kind: 'result',
    key: {
      kind: 'result',
      producer: 'tool',
      reference,
      result: ok(decodeToolResultVersion('result-1')),
    },
    consumer: target.request.consumer,
    delivery: ok(decodeToolDeliveryId('delivery-1')),
    relation: 'original',
    terminal: { kind: 'completed' },
    actualTerminal: null,
    effect: { kind: 'not-started' },
    source: evidence('target'),
    value: ok(createLocalTextResults().text('the person said yes')),
    account: null,
  }
  const push = (delivery: ToolDelivery<ContentBlock> = payload) =>
    source.receiver.push({ access: f.parent, delivery, signal: new AbortController().signal })
  const write = async (
    domain: Parameters<typeof f.memory.commit>[0]['domain'],
    put: LedgerWrite,
  ) => {
    const read = await f.memory.read(domain)
    if (read.kind !== 'complete') throw new Error('fixture read')
    const committed = await f.memory.commit({
      domain,
      expected: read.revision,
      revision: ok(decodeToolRevision(String(BigInt(read.revision) + 1n))),
      writes: [put],
    })
    expect(committed.kind).toBe('committed')
  }
  /** The parent as its own call now stands. */
  const parentIs = (state: Partial<CallRecord['state']>) =>
    write(
      { kind: 'call', tenant, call: f.parent.call },
      {
        kind: 'put',
        record: {
          kind: 'call',
          call: { ...f.call, state: { ...f.call.state, ...state } as CallRecord['state'] },
        },
      },
    )
  /** A wait of the target that closed; by default because it got its answer. */
  const answered = (cause: 'continued' | 'cancelled' = 'continued') => {
    const wait = ok(decodeToolWaitId('wait-1'))
    const record = {
      kind: 'wait',
      wait: {
        record: {
          intent: { kind: 'ask', wait },
          phase: 'closed',
          cause,
          evidence: evidence('yes'),
        },
        fact: evidence('fact'),
        suspension: ok(decodeToolOperationId('suspend-1')),
      },
    }
    return write(
      { kind: 'call', tenant, call: target.call },
      { kind: 'put', record: record as never },
    )
  }
  /** The target as its own call stands, with one control asked of it. */
  const targetAsked = (...controls: readonly object[]) =>
    write(
      { kind: 'call', tenant, call: target.call },
      {
        kind: 'put',
        record: {
          kind: 'call',
          call: {
            ...f.call,
            call: target.call,
            state: { ...f.call.state, controls } as never,
          },
        },
      },
    )
  const leave = () => source.forwarding.leave!(f.parent)
  const marked = async () => {
    const consumer = forwardingConsumer(f.parent.call)
    const read = await f.memory.readRecord(
      sourceDomain(tenant, consumer),
      hostKey(leftKey(consumer)),
    )
    return read.kind === 'complete' && read.record !== null
  }
  const given = { ...f, source, told, teller, target, payload, push, parentIs }
  return { ...given, answered, targetAsked, leave, marked }
}
const RUNNING = { phase: 'running' } as unknown as Partial<CallRecord['state']>

describe('what comes of a forwarded call goes one way: its parent brings it back, or it is told', () => {
  it('saved before the parent leaves: the parent is told to bring it back, and nobody else is told', async () => {
    const f = await lateFixture()
    await f.parentIs(RUNNING)
    ok(await f.push())
    expect(await f.leave()).toBe('received')
    expect(await f.marked()).toBe(false)
    await f.parentIs({ phase: 'settled' })
    ok(await f.push())
    expect(f.told).toEqual([])
  })

  it('comes after the parent left, settled or not yet: it is told once and wakes, and only then it is saved', async () => {
    const f = await lateFixture()
    await f.parentIs(RUNNING)
    expect(await f.leave()).toBe('told')
    expect(await f.leave()).toBe('told')
    f.teller.answers = [false, 'throws']
    for (let nth = 0; nth < 2; nth++)
      expect(await f.push()).toEqual({
        failure: { kind: 'unavailable', dependency: 'late-outcomes' },
      })
    const { principal, tenant } = f.parent
    const { reference, result } = f.payload.key
    const received = () =>
      f.source.forwarding.received({
        principal,
        tenant,
        reference,
        result,
        consumer: f.payload.consumer,
      })
    expect(await received()).toBe(false)
    ok(await f.push())
    expect(await received()).toBe(true)
    ok(await f.push())
    expect(f.told).toHaveLength(3)
    expect(new Set(f.told.map(({ request }) => request))).toEqual(
      new Set([`tool-outcome/${f.target.call}/result-1`]),
    )
    expect(f.told[2]).toMatchObject({ parent: f.parent.call, wake: true })
    expect(f.told[2]).toMatchObject({
      said: 'The read_file call you made through Tools has ended. What came of it:',
      content: [{ kind: 'text', text: 'the person said yes' }],
      readBack: expect.stringContaining('read it with Tools {"command":"read_result"'),
    })
  })

  it('a mark written while the outcome is being saved is seen: the save is tried again and the outcome is told', async () => {
    const f = await lateFixture()
    await f.parentIs(RUNNING)
    const { readRecord } = f.memory
    let left: Promise<unknown> | undefined
    f.memory.readRecord = async (domain, key) => {
      const read = await readRecord.call(f.memory, domain, key)
      if (key === hostKey(leftKey(f.payload.consumer)) && left === undefined) {
        left = f.leave()
        await left
      }
      return read
    }
    ok(await f.push())
    expect(await left).toBe('told')
    expect(f.told).toHaveLength(1)
  })

  it.each([
    ['the parent broke off with its process', { terminal: lost }, false, true],
    ['the parent was stopped and nobody answered the target', { terminal: control }, false, false],
    [
      'the parent was stopped and a person answered the target since',
      { terminal: control },
      true,
      true,
    ],
    ['a person cut in, and the parent gave way', asked(CUT_IN), false, true],
    ['the parent came to its longest time', { terminal: atLimit }, false, true],
    ['the parent was stopped by name', asked({ kind: 'stop' }), false, false],
    [
      'the parent was withdrawn with its turn',
      asked({ kind: 'withdraw', reach: 'foreground-and-unadmitted' }),
      false,
      false,
    ],
  ] as const)('%s, without a mark: it is told', async (_, state, isAnswered, wake) => {
    const f = await lateFixture()
    await f.parentIs(state)
    if (isAnswered) await f.answered()
    ok(await f.push())
    expect(f.told).toMatchObject([{ wake }])
  })

  it('a wait of the target that was cancelled is no answer', async () => {
    const f = await lateFixture()
    await f.parentIs({ terminal: control })
    await f.answered('cancelled')
    ok(await f.push())
    expect(f.told).toMatchObject([{ wake: false }])
  })

  it('a parent that left with a pending answer and whose records are gone since: it is told and wakes', async () => {
    const f = await lateFixture()
    await f.leave()
    f.deleteParent()
    ok(await f.push())
    expect(f.told).toMatchObject([{ wake: true }])
  })

  it('the records of the parent are gone: it is told and wakes', async () => {
    const f = await lateFixture()
    f.deleteParent()
    ok(await f.push())
    expect(f.told).toMatchObject([{ wake: true }])
  })

  it.each([
    ['ended by a control', control, false],
    ['came to its own longest time', atLimit, true],
    [
      'could not go on after its wait',
      { kind: 'interrupted', cause: { kind: 'resume-rejected', exclusion: evidence('excluded') } },
      true,
    ],
    ['broke off with its process', lost, true],
  ] as const)(
    'a target that %s is told: only one that was stopped wakes nobody',
    async (_, terminal, wake) => {
      const f = await lateFixture()
      await f.leave()
      ok(await f.push({ ...f.payload, terminal }))
      expect(f.told).toMatchObject([{ wake }])
    },
  )

  const WITH_ITS_RUN = { kind: 'withdraw', reach: 'foreground-and-unadmitted' } as const
  it.each([
    ['a stop was taken before', taken([STOP, 'accepted']), false],
    ['a stop was taken before, and found it ended', taken([STOP, 'already-ended']), false],
    ['a stop was refused', taken([STOP, 'rejected']), true],
    [
      'a turn that was cancelled did not reach it',
      taken([CUT_IN, 'relation-changed'], [WITH_ITS_RUN, 'rejected']),
      true,
    ],
    ['it was moved to the background for a message', taken([CUT_IN, 'relation-changed']), true],
  ] as const)(
    'a target that did its work to the end, or failed, and %s: it is told whole, once, and wakes as a direct call would',
    async (_, controls, wake) => {
      for (const terminal of [{ kind: 'completed' }, { ...lost, cause: 'executor' }] as const) {
        const f = await lateFixture()
        await f.leave()
        await f.targetAsked(...controls)
        ok(await f.push({ ...f.payload, terminal }))
        ok(await f.push({ ...f.payload, terminal }))
        expect(f.told).toMatchObject([{ wake, content: f.payload.value.content }])
      }
    },
  )

  it('a parent that did its work to the end answered, whatever was asked of it', async () => {
    const f = await lateFixture()
    await f.parentIs({
      terminal: { kind: 'completed' },
      controls: taken([STOP, 'accepted']),
    } as never)
    ok(await f.push())
    expect(f.told).toMatchObject([{ wake: true }])
  })

  it.each(LIMIT_ROWS)(
    'a target that came to its longest time, and %s: it is told, and wakes unless a stop was asked of it',
    async (_, controls, isUnstopped) => {
      const wake = isUnstopped && !controls.some(({ intent }) => intent === STOP)
      const f = await lateFixture()
      await f.leave()
      await f.targetAsked(...controls)
      ok(await f.push({ ...f.payload, terminal: atLimit }))
      expect(f.told).toMatchObject([{ wake }])
    },
  )

  it.each(LIMIT_ROWS)(
    'a parent that came to its longest time, and %s: what it left wakes only when nobody stopped it before',
    async (_, controls, wake) => {
      const f = await lateFixture()
      await f.parentIs({ terminal: atLimit, controls } as never)
      ok(await f.push())
      expect(f.told).toMatchObject([{ wake }])
    },
  )

  it.each([
    ['withdrew it with everything', { kind: 'withdraw', reach: 'all' }, 'pending', false],
    ['did not reach it', { kind: 'withdraw', reach: 'all' }, 'rejected', true],
    ['stopped it alone', { kind: 'stop' }, 'accepted', true],
    ['was its parent, sent on', { kind: 'withdraw', reach: 'all' }, 'pending', true],
  ] as const)(
    'whoever asked it to end %s: the outcome is saved, and told unless it was dismissed',
    async (who, intent, progress, isTold) => {
      const operation = who.startsWith('was')
        ? forwardedControl(callId('parent'), ok(decodeToolOperationId('end-1')))
        : ok(decodeToolOperationId('end-1'))
      const f = await lateFixture()
      await f.leave()
      await f.targetAsked({ operation, intent, progress: { kind: progress } })
      ok(await f.push())
      expect(f.told).toHaveLength(isTold ? 1 : 0)

      const g = await lateFixture()
      await g.parentIs(RUNNING)
      ok(await g.push())
      await g.targetAsked({ operation, intent, progress: { kind: progress } })
      expect(await g.source.releaseReceivedCopies({ ...g.parent, terminal: lost })).toBe('released')
      expect(g.told).toHaveLength(isTold ? 1 : 0)
    },
  )

  it('one that comes after the parent ended is told once, mark or no mark: only a saved one is brought back', async () => {
    const f = await lateFixture()
    ok(await f.push())
    ok(await f.push())
    expect(f.told).toHaveLength(1)
  })

  it('one saved while the parent ran, and brought back by it, is not told when it comes again', async () => {
    const f = await lateFixture()
    await f.parentIs(RUNNING)
    ok(await f.push())
    await f.parentIs({ phase: 'settled', terminal: { kind: 'completed' } })
    ok(await f.push())
    expect(f.told).toEqual([])
  })

  it('only the original outcome is told: a later version of it is saved and not told', async () => {
    const f = await lateFixture()
    await f.leave()
    ok(await f.push({ ...f.payload, relation: 'late' }))
    expect(f.told).toEqual([])
  })

  it('while the mark, the asker or the target cannot be read it is neither saved nor told', async () => {
    for (const kind of ['record', 'read'] as const) {
      let unread = 0
      for (let nth = 0; nth < 12; nth++) {
        const f = await lateFixture()
        await f.parentIs({ terminal: control })
        f.blind(kind, nth)
        const pushed = await f.push()
        if (f.sighted()) break
        expect(pushed, `${kind} ${String(nth)}`).toMatchObject({ failure: { kind: 'unavailable' } })
        expect(f.told).toEqual([])
        unread += 1
      }
      expect(unread, kind).toBeGreaterThan(1)
    }
  })

  it('while the place cannot be read the asker is promised nothing', async () => {
    const f = await lateFixture()
    f.blind('read', 0)
    expect(await f.leave()).toBe('untold')
    expect(await f.marked()).toBe(false)
  })
})

describe('an asker that ended without its answer leaves with the last step of its own delivery', () => {
  const ended = async (terminal: ToolTerminal) => {
    const f = await lateFixture()
    await f.parentIs(RUNNING)
    const { tenant, call, request } = f.parent
    const { principal } = f.parent
    const sent: ForwardedEnd<string>[] = []
    const taken: boolean[] = []
    const farewell = () =>
      f.source.releaseReceivedCopies({ principal, tenant, call, request, terminal }, async end => {
        sent.push(end)
        return taken.shift() ?? true
      })
    return { ...f, sent, taken, farewell, ends: () => f.parentIs({ phase: 'settled', terminal }) }
  }

  it('an outcome saved while it still waited is told then, and again until it is heard', async () => {
    const f = await ended(lost)
    ok(await f.push())
    expect(f.told).toEqual([])
    await f.ends()
    f.teller.answers = [false]
    expect(await f.farewell()).toBe('unavailable')
    expect(await f.farewell()).toBe('released')
    expect(f.told).toMatchObject([{ wake: true }, { wake: true }])
    expect(f.told[1]!.request).toBe(f.told[0]!.request)
    ok(await f.push())
    expect(f.told).toHaveLength(2)
  })

  it('one that came after it answered and could not say, before the next process looks, is told once', async () => {
    const f = await ended({ kind: 'completed' })
    await f.ends()
    ok(await f.push())
    expect(await f.farewell()).toBe('released')
    expect(f.told).toHaveLength(1)
  })

  it.each([
    [false, false],
    [true, true],
  ])('stopped, with the target answered %s: what it left wakes %s', async (isAnswered, wake) => {
    const f = await ended(control)
    if (isAnswered) await f.answered()
    ok(await f.push())
    await f.ends()
    expect(await f.farewell()).toBe('released')
    expect(f.told).toMatchObject([{ wake }])
  })

  it.each([
    ['it was stopped', { kind: 'stop' }, false],
    ['a person cut in', CUT_IN, true],
  ] as const)(
    'with nothing saved yet it leaves its mark; that %s holds after its own records are gone',
    async (_, intent, wake) => {
      const f = await ended(control)
      await f.parentIs(asked(intent))
      expect(await f.farewell()).toBe('released')
      expect(await f.marked()).toBe(true)
      f.deleteParent()
      ok(await f.push())
      expect(f.told).toMatchObject([{ wake }])
    },
  )

  it('an outcome saved before a person cut in is told once, and wakes', async () => {
    const f = await ended(control)
    ok(await f.push())
    await f.parentIs(asked(CUT_IN))
    expect(await f.farewell()).toBe('released')
    ok(await f.push())
    expect(f.told).toMatchObject([{ wake: true }])
  })

  it('while what ended it cannot be read its step stays owed, and nothing says that it was stopped', async () => {
    const f = await ended(control)
    await f.parentIs(asked(CUT_IN))
    const { readRecord } = f.memory
    f.memory.readRecord = async (domain, key) =>
      domain.kind === 'call'
        ? { kind: 'unavailable', diagnostic: 'offline' }
        : readRecord.call(f.memory, domain, key)
    expect(await f.farewell()).toBe('unavailable')
    expect(await f.marked()).toBe(false)
    f.memory.readRecord = readRecord
    expect(await f.farewell()).toBe('released')
    ok(await f.push())
    expect(f.told).toMatchObject([{ wake: true }])
  })

  it('a control that ended it goes on to the target, the same one each time until it is taken; another end does not', async () => {
    const f = await ended(control)
    const intent = { kind: 'withdraw', reach: 'all' } as const
    await f.parentIs({
      phase: 'settled',
      terminal: control,
      controls: [{ operation: control.cause.operation, intent } as never],
    })
    f.taken.push(false)
    expect(await f.farewell()).toBe('unavailable')
    expect(await f.farewell()).toBe('released')
    expect(f.sent).toHaveLength(2)
    expect(f.sent[0]).toMatchObject({ principal: 'alice', intent, target: { call: f.target.call } })
    expect(f.sent[1]!.operation).toBe(f.sent[0]!.operation)

    for (const [terminal, isSaved] of [
      [lost, false],
      [control, true],
    ] as const) {
      const other = await ended(terminal)
      if (isSaved) ok(await other.push())
      await other.ends()
      expect(await other.farewell()).toBe('released')
      expect(other.sent).toEqual([])
    }
  })

  it.each(LIMIT_ROWS)(
    'a parent that came to its longest time, and %s: only a stop from before goes on to the target',
    async (_, controls, isLeftAlone) => {
      const f = await ended(atLimit)
      await f.parentIs({ phase: 'settled', terminal: atLimit, controls } as never)
      expect(await f.farewell()).toBe('released')
      expect(f.sent.map(({ intent }) => intent)).toEqual(isLeftAlone ? [] : [controls[0]!.intent])
    },
  )

  it('a parent that was stopped, and gave way to a new message before it ended, is a stopped one', async () => {
    const f = await ended(control)
    const [stop, way] = taken([STOP, 'accepted'], [CUT_IN, 'pending'])
    const terminal = { kind: 'interrupted', cause: { ...control.cause, operation: way!.operation } }
    await f.parentIs({ phase: 'settled', terminal, controls: [stop, way] } as never)
    ok(await f.push())
    expect(f.told).toMatchObject([{ wake: false }])
  })

  it('without the record of that control it asks what the end still says', async () => {
    for (const [withdrawn, intent] of [
      [true, { kind: 'withdraw', reach: 'foreground-and-unadmitted' }],
      [false, { kind: 'stop' }],
    ] as const) {
      const f = await ended({ ...control, cause: { ...control.cause, withdrawn } })
      await f.ends()
      expect(await f.farewell()).toBe('released')
      expect(f.sent).toMatchObject([{ intent }])
    }
  })

  it('a mark that cannot be written keeps the step owed', async () => {
    const f = await ended(lost)
    f.arm('unavailable')
    expect(await f.farewell()).toBe('unavailable')
    expect(await f.farewell()).toBe('released')
  })

  it('one that answered, and one with nobody to tell, write and tell nothing', async () => {
    const f = await ended({ kind: 'completed' })
    expect(await f.farewell()).toBe('released')
    const g = await ended(lost)
    g.teller.present = false
    ok(await g.push())
    expect(await g.farewell()).toBe('released')
    expect([await f.marked(), await g.marked()]).toEqual([false, false])
    expect([...f.told, ...g.told]).toEqual([])
  })

  it.each([true, false])(
    'one that answered to a process that is gone, its outcome saved %s: what is saved is not told again, and the mark is left for what is not',
    async isSaved => {
      const f = await ended({ kind: 'completed' })
      if (isSaved) ok(await f.push())
      await f.ends()
      const { principal, tenant, call, request } = f.parent
      const next = createLocalInvocationSource({
        ...f.input,
        outcomes: () => async outcome => (f.told.push(outcome), true),
      })
      const terminal = { kind: 'completed' } as const
      const given = { principal, tenant, call, request, terminal }
      for (let nth = 0; nth < 2; nth++)
        expect(await next.releaseReceivedCopies(given)).toBe('released')
      expect(await f.marked()).toBe(!isSaved)
      expect(f.told).toEqual([])
      ok(
        await next.receiver.push({
          access: f.parent,
          delivery: f.payload,
          signal: new AbortController().signal,
        }),
      )
      expect(f.told).toHaveLength(isSaved ? 0 : 1)
    },
  )

  it('one that never forwarded anything has nothing to leave', async () => {
    const f = await forwardingFixture({ durableDeclaration: true })
    const source = createLocalInvocationSource({ ...f.input, outcomes: () => async () => true })
    const given = { ...f.parent, terminal: lost }
    expect(await source.releaseReceivedCopies(given)).toBe('released')
  })
})

describe('a place no target took is sealed when its parent waits no more', () => {
  const fixture = async (state: Partial<CallRecord['state']> = RUNNING) => {
    const f = await forwardingFixture({ durableDeclaration: true })
    const teller = { present: true }
    const source = createLocalInvocationSource({
      ...f.input,
      outcomes: () => (teller.present ? async () => true : undefined),
    })
    const domain = { kind: 'call', tenant: f.parent.tenant, call: f.parent.call } as const
    const parentIs = async (next: Partial<CallRecord['state']>) => {
      const read = await f.memory.read(domain)
      if (read.kind !== 'complete') throw new Error('fixture read')
      const call = { ...f.call, state: { ...f.call.state, ...next } as CallRecord['state'] }
      await f.memory.commit({
        domain,
        expected: read.revision,
        revision: ok(decodeToolRevision(String(BigInt(read.revision) + 1n))),
        writes: [{ kind: 'put', record: { kind: 'call', call } }],
      })
    }
    await parentIs(state)
    const { tenant, call, request, principal } = f.parent
    const register = () =>
      source.forwarding.resolve({ ...f.parent, intent: f.intent, target: f.target })
    const farewell = (terminal: ToolTerminal) =>
      source.releaseReceivedCopies({ principal, tenant, call, request, terminal })
    const lookup = (by = principal) =>
      source.forwarding.lookup({ principal: by, tenant, reference: f.reference })
    const place = sourceDomain(tenant, forwardingConsumer(call))
    return { ...f, source, teller, parentIs, register, farewell, lookup, place }
  }

  it('sealed first: a registration that comes later is refused, and every look says that nothing ran', async () => {
    const f = await fixture()
    expect(await f.source.forwarding.leave!(f.parent)).toBe('not-executed')
    expect(await f.register()).toEqual({ kind: 'not-executed' })
    expect(ok(await f.lookup())).toEqual({ kind: 'not-executed' })
    expect(await f.source.forwarding.leave!(f.parent)).toBe('not-executed')
  })

  it('a registration on its way is overtaken by the seal, and a seal on its way by the registration', async () => {
    for (const first of ['seal', 'registration'] as const) {
      const f = await fixture()
      const { commit } = f.memory
      const leave = () => f.source.forwarding.leave!(f.parent)
      let isFirst = true
      f.memory.commit = async input => {
        if (isFirst) {
          isFirst = false
          await (first === 'seal' ? leave() : f.register())
        }
        return commit.call(f.memory, input)
      }
      const last = first === 'seal' ? await f.register() : await leave()
      if (first === 'seal') expect(last).toEqual({ kind: 'not-executed' })
      else expect(last).toBe('told')
    }
  })

  it('with nobody to tell it is sealed all the same', async () => {
    const f = await fixture()
    f.teller.present = false
    expect(await f.source.forwarding.leave!(f.parent)).toBe('not-executed')
  })

  it.each([
    ['cut off', control, 'not-executed'],
    ['lost', lost, 'not-executed'],
    ['answered with a refusal', { kind: 'failed', cause: 'executor', diagnostic: '' }, 'bound'],
    ['answered, heard by a process that is gone', { kind: 'completed' }, 'not-executed'],
  ] as const)(
    'a parent that was %s: its last step seals only what may still be on its way',
    async (_, terminal, then) => {
      const f = await fixture()
      expect(await f.farewell(terminal)).toBe('released')
      expect((await f.register()).kind).toBe(then)
    },
  )

  it('a parent that answered without being sure seals with its last step, which stays owed until it is written', async () => {
    const f = await fixture()
    f.arm('unavailable')
    expect(await f.source.forwarding.leave!(f.parent)).toBe('untold')
    f.source.forwarding.undecided!(f.parent)
    f.arm('unavailable')
    expect(await f.farewell({ kind: 'completed' })).toBe('unavailable')
    expect(await f.farewell({ kind: 'completed' })).toBe('released')
    expect(await f.register()).toEqual({ kind: 'not-executed' })
  })

  it('a target taken while its parent was not sure is told: the last step leaves the mark', async () => {
    const f = await fixture()
    await f.register()
    f.source.forwarding.undecided!(f.parent)
    expect(await f.farewell({ kind: 'completed' })).toBe('released')
    const consumer = forwardingConsumer(f.parent.call)
    const read = await f.memory.readRecord(f.place, hostKey(leftKey(consumer)))
    expect(read.kind === 'complete' && read.record !== null).toBe(true)
  })

  it('says whether the parent has ended, and only to the subject of the parent', async () => {
    const f = await fixture()
    expect(ok(await f.lookup())).toEqual({ kind: 'unresolved', ended: false })
    await f.parentIs({ phase: 'settled' })
    expect(ok(await f.lookup())).toEqual({ kind: 'unresolved', ended: true })
    expect(await f.lookup('mallory')).toMatchObject({ failure: { kind: 'denied' } })
  })

  it('goes with the records of the parent; a place a target took stays with that target', async () => {
    for (const isTaken of [false, true]) {
      const f = await fixture()
      if (isTaken) await f.register()
      await f.source.forwarding.leave!(f.parent)
      const { tenant, call, request } = f.parent
      const remove = createLocalCallRecords(f.memory)
      expect(await remove(tenant, call, request)).toEqual({ ok: 'removed' })
      const read = await f.memory.read(f.place)
      if (read.kind !== 'complete') throw new Error('fixture read')
      expect(read.records.length > 0).toBe(isTaken)
    }
  })
})

describe('with nobody to tell', () => {
  it('a parent leaves no mark and is promised nothing; the outcome is saved for a read', async () => {
    const f = await lateFixture()
    f.teller.present = false
    expect(await f.leave()).toBe('untold')
    expect(await f.marked()).toBe(false)
    await f.parentIs({ terminal: lost })
    ok(await f.push())
    expect(f.told).toEqual([])
  })

  it('an outcome that was promised waits until someone can tell it', async () => {
    const f = await lateFixture()
    await f.leave()
    f.teller.present = false
    expect(await f.push()).toMatchObject({ failure: { dependency: 'late-outcomes' } })
    f.teller.present = true
    ok(await f.push())
    expect(f.told).toHaveLength(1)
  })

  it.each(['unavailable', 'rejected'] as const)(
    'a mark the store answers %s to promises nothing',
    async fault => {
      const f = await lateFixture()
      f.arm(fault)
      expect(await f.leave()).toBe('untold')
      expect(await f.marked()).toBe(false)
    },
  )

  it.each(['lost', 'unwritten'] as const)(
    'a mark whose answer is %s is asked for again',
    async fault => {
      const f = await lateFixture()
      f.arm(fault)
      expect(await f.leave()).toBe('told')
      expect(await f.marked()).toBe(true)
    },
  )
})

type Value = Extract<ToolDelivery<ContentBlock>, { kind: 'result' }>['value']

describe('what an outcome is told with', () => {
  const toldWith = async (change: (value: Value) => Value): Promise<LateOutcome<string>> => {
    const f = await lateFixture()
    await f.leave()
    ok(await f.push({ ...f.payload, value: change(f.payload.value) }))
    expect(f.told).toHaveLength(1)
    return f.told[0]!
  }
  const adding = (block: unknown) => (value: Value) => ({
    ...value,
    content: [...value.content, block as ContentBlock],
  })

  it('a text up to what a result carries itself comes whole', async () => {
    const value = ok(createLocalTextResults().text('字'.repeat(20_000)))
    const { said, content } = await toldWith(() => value)
    expect(content).toEqual(value.content)
    expect(said).not.toContain('read_result')
  })

  it('a picture comes as the block it is', async () => {
    const picture = {
      kind: 'image',
      id: 'picture',
      visibility: { toHuman: true, toModel: true },
      ref: { key: 'k' },
      transcript: null,
    }
    const { said, content } = await toldWith(adding(picture))
    expect(content).toHaveLength(2)
    expect(content[1]).toEqual(picture)
    expect(said).not.toContain('read_result')
  })

  it('a text for the person alone stays for the person alone, and is not in the words for the model', async () => {
    const aside = {
      kind: 'text',
      id: 'aside',
      visibility: { toHuman: true, toModel: false },
      text: 'only you read this',
    }
    const { said, content } = await toldWith(adding(aside))
    expect(said).not.toContain('only you read this')
    expect(content[1]).toEqual(aside)
  })

  it('a body that is kept apart is said to be, and how to read it', async () => {
    const { said } = await toldWith(value => ({
      ...value,
      original: { kind: 'offloaded' } as never,
    }))
    expect(said).toContain('read it with Tools {"command":"read_result"')
  })
})
