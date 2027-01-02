import { describe, expect, it, vi } from 'vitest'
import type { JsonValue } from '@omne-harness/json-text'
import { fail, succeed } from '@omne-harness/operation-result'
import { createIndependentToolScope } from '@omne-harness/tool'
import {
  programToolsOf,
  type ProgramCallAnswer,
  type ToolFailure,
  type ToolInvocationRef,
  type ToolInvokeOutcome,
  type ToolResultVersion,
  type ToolStartRecord,
} from '@omne-harness/tool-contract'
import {
  toolInvokeRequestOf,
  type NestedAdmission,
  type NestedAdmissionInput,
  type PositionExclusion,
  type ProgramParent,
  type ProgramPosition,
  type ToolChildren,
} from '@omne-harness/tool-contract/provider'
import { createLocalProgramCalls, type ArgumentsVerdict } from '../src/program-calls.ts'
import { createProgramArrivals } from '../src/program-receiver.ts'
import { positionTargetOf, programConsumer, type PreparedPosition } from '../src/program-source.ts'
import { adoption, callId, operationId, request, tenantA } from './coordinator-values.ts'

const fixed = request()
const parentCall = callId('call-parent')
const parent: ProgramParent<unknown> = {
  principal: 'alice',
  tenant: tenantA,
  call: parentCall,
  request: fixed,
  start: { kind: 'start', operation: operationId('start-1') } as Extract<
    ToolStartRecord,
    { kind: 'start' }
  >,
}
const base = {
  ordinal: 1,
  child: callId('call-child'),
  admission: operationId('admit-child'),
  target: positionTargetOf(fixed),
}
const at = (state: 'registered' | 'handed'): ProgramPosition =>
  state === 'registered' ? { ...base, state } : { ...base, state, background: false }
const excludedAt = (exclusion: PositionExclusion): ProgramPosition => ({
  ...base,
  state: 'excluded',
  exclusion,
})
const unavailable: ToolFailure = { kind: 'unavailable', dependency: 'store', diagnostic: 'down' }
const handedOff: ToolFailure = { kind: 'invalid', field: 'position', reason: 'handed-off' }
const reference = 'tb1.reference' as ToolInvocationRef
const object: JsonValue = { kind: 'object', entries: [] }

type Over = Partial<{
  absent: 'source' | 'runtime' | 'children' | 'admission'
  target: ToolFailure
  prepared: PreparedPosition
  arguments: ArgumentsVerdict
  register: Awaited<ReturnType<ToolChildren<unknown>['register']>>
  admit: () => Promise<NestedAdmission>
  /** The parent call was accepted in the background. */
  background: boolean
  /** What the table answers a mark with, in order; the last again once they run out. */
  marks: readonly Awaited<ReturnType<ToolChildren<unknown>['asking']>>[]
  handOff: ToolFailure
  exclude: ToolFailure
  close: ToolFailure
  invoke: ToolInvokeOutcome
  table: readonly ProgramPosition[]
  readTable: ToolFailure
  targetThrows: boolean
  stopped: boolean
  retryMs: number
  retryCapMs: number
}>

function world(over: Over = {}) {
  const log: string[] = []
  const arrivals = createProgramArrivals()
  const consumer = programConsumer(parentCall, 1)
  const prepared: PreparedPosition = over.prepared ?? {
    kind: 'prepared',
    parent: {} as Extract<PreparedPosition, { kind: 'prepared' }>['parent'],
    consumer,
    child: base.child,
    admission: base.admission,
    request: fixed,
    requestDigest: 'sha256:request',
    target: base.target,
  }
  let marksAsked = 0
  const children: ToolChildren<unknown> = {
    register: async () => {
      log.push('register')
      return over.register ?? succeed(at('registered'))
    },
    exclude: async given => {
      log.push(`exclude:${given.exclusion.kind}`)
      return over.exclude === undefined ? succeed(excludedAt(given.exclusion)) : fail(over.exclude)
    },
    handOff: async () => {
      log.push('handOff')
      return over.handOff === undefined ? succeed(at('handed')) : fail(over.handOff)
    },
    asking: async () => {
      log.push('asking')
      const given = over.marks ?? [succeed({ ...at('registered'), asking: true as const })]
      return given[Math.min(marksAsked++, given.length - 1)] as (typeof given)[number]
    },
    answered: async () => succeed(at('handed')),
    background: async () => succeed(at('handed')),
    retain: async () => succeed(at('handed')),
    stopping: async () => succeed(at('handed')),
    close: async given => {
      log.push(`close:${given.reach}:${given.cause}`)
      return over.close === undefined
        ? succeed({ phase: 'closing', positions: over.table ?? [] })
        : fail(over.close)
    },
    dispose: async () => {
      log.push('dispose')
      return succeed({ phase: 'closing', positions: [] })
    },
    seal: async () => {
      log.push('seal')
      return succeed({ phase: 'sealed', positions: over.table ?? [] })
    },
    table: async () =>
      over.readTable !== undefined
        ? fail(over.readTable)
        : succeed({
            phase: 'sealed',
            positions: log.some(one => one.startsWith('exclude')) ? [] : (over.table ?? []),
          }),
  }
  const controller = new AbortController()
  if (over.stopped === true) controller.abort()
  const intents: unknown[] = []
  const asked: NestedAdmissionInput<unknown>[] = []
  const scope = createIndependentToolScope({
    limits: {
      authorBufferBytes: 1024,
      authorBufferItems: 8,
      authorWaitHistoryBytes: 1024,
      authorWaitHistoryItems: 8,
    },
    signal: controller.signal,
    process: null,
    waits: null,
  })
  if ('failure' in scope) throw new Error('scope')
  const present = <T>(name: Over['absent'], value: T) => (over.absent === name ? undefined : value)
  const calls = createLocalProgramCalls<unknown>({
    source: () => present('source', { prepare: async () => prepared, arrivals }),
    runtime: () =>
      present('runtime', {
        invoke: async () => {
          log.push('invoke')
          return (
            over.invoke ?? { kind: 'accepted', reference, state: {} as never, recovered: false }
          )
        },
      }),
    children: () => present('children', children),
    admission: () =>
      present('admission', {
        admit: async input => {
          asked.push(input)
          log.push('admit')
          return (await over.admit?.()) ?? { kind: 'allowed' }
        },
      }),
    functions: async () => succeed([]),
    prepareTarget: async (_parent, intent) => {
      intents.push([intent.name, intent.command])
      if (over.targetThrows === true) throw new Error('view broke')
      return over.target === undefined ? succeed(toolInvokeRequestOf(fixed)) : fail(over.target)
    },
    checkArguments: async () => over.arguments ?? { kind: 'valid' },
    retryMs: over.retryMs ?? 5,
    ...(over.retryCapMs === undefined ? {} : { retryCapMs: over.retryCapMs }),
  })
  const accepted =
    over.background === true
      ? { ...parent, request: { ...fixed, mode: 'background' as const } }
      : parent
  const bound = calls.bind(accepted, scope.ok)
  const tools = programToolsOf(bound.context)
  if (tools === undefined) throw new Error('not attached')
  return {
    tools,
    log,
    intents,
    asked,
    stop: () => controller.abort(),
    finish: bound.finish,
    call: (argumentsValue: JsonValue = object, entry = 'Echo.say') =>
      tools.call({ ordinal: 1, entry, arguments: argumentsValue }),
    arrive: (terminal: Parameters<typeof arrivals.arrived>[2]['terminal']) =>
      arrivals.arrived(tenantA, consumer, {
        result: 'v1' as ToolResultVersion,
        terminal,
        effect: { kind: 'not-started' },
        data: { kind: 'none' },
      }),
  }
}
const failureOf = (answer: ProgramCallAnswer) =>
  answer.kind === 'failure' ? [answer.failure.kind, answer.failure.effect] : ['value', answer.value]

const UNKNOWN =
  'Echo say: whether the call was made is not known. Nothing here can tell, and sending it again may do it twice.'

describe('one program position, port by port (TL-65, TL-68, TL-72)', () => {
  it.each(['source', 'runtime', 'children', 'admission'] as const)(
    'without the %s the call says so and registers nothing',
    async absent => {
      const w = world({ absent })
      expect(failureOf(await w.call())).toEqual(['failed', 'none'])
      expect(w.log).toEqual([])
    },
  )

  it.each([
    ['arguments that are not one object', {}, { kind: 'array', items: [] } as JsonValue, 'invalid'],
    ['a name the view does not have', { target: handedOff }, object, 'unsupported'],
    ['a view that cannot be read', { target: unavailable }, object, 'failed'],
    [
      'a target closed to programs',
      {
        prepared: {
          kind: 'rejected',
          failure: { kind: 'unsupported', adoption: adoption('x'), reason: 'closed' },
        },
      },
      object,
      'unsupported',
    ],
    [
      'a parent that cannot be verified',
      { prepared: { kind: 'association-unknown' } },
      object,
      'failed',
    ],
    [
      'arguments outside the contract',
      { arguments: { kind: 'invalid', reason: 'text' } },
      object,
      'invalid',
    ],
    ['a parser that is absent', { arguments: { kind: 'unavailable' } }, object, 'failed'],
  ] as const)(
    '%s is refused by name before the position is registered',
    async (_, over, args, kind) => {
      const w = world(over as Over)
      expect(failureOf(await w.call(args))).toEqual([kind, 'none'])
      expect(w.log).toEqual([])
    },
  )

  it('a view whose answer is not known gives unknown, and still registers nothing', async () => {
    const w = world({ target: { kind: 'commit-unknown', operation: operationId('op') } })
    expect(failureOf(await w.call())).toEqual(['unknown', 'unknown'])
    expect(w.log).toEqual([])
  })

  it('asks, hands off, then invokes, in that order, and answers with what arrives', async () => {
    const w = world()
    const answer = w.call()
    await expect.poll(() => w.log).toEqual(['register', 'admit', 'handOff', 'invoke'])
    w.arrive({ kind: 'unavailable', reason: 'the target left' })
    expect(failureOf(await answer)).toEqual(['unavailable', 'none'])
  })

  it('an admission that throws is asked again at the same position; a denial excludes it and nothing is invoked', async () => {
    let asked = 0
    const w = world({
      admit: async () => {
        if (asked++ === 0) throw new Error('down')
        return { kind: 'denied', reason: 'no' }
      },
    })
    expect(await w.call()).toEqual({
      kind: 'failure',
      failure: {
        kind: 'denied',
        effect: 'none',
        message:
          'Echo say did not run: no. Nothing in this call changes that: take another way, or tell the person.',
      },
    })
    expect(w.log).toEqual(['register', 'admit', 'admit', 'exclude:denied'])
  })

  it('a position that could not be handed off is not invoked', async () => {
    const w = world({ handOff: unavailable })
    expect(failureOf(await w.call())).toEqual(['failed', 'none'])
    expect(w.log).toEqual(['register', 'admit', 'handOff'])
  })

  it('a position recalled as excluded answers its exclusion without asking again', async () => {
    const w = world({ register: succeed(excludedAt({ kind: 'denied', reason: 'before' })) })
    expect(await w.call()).toMatchObject({
      failure: {
        kind: 'denied',
        message:
          'Echo say did not run: before. Nothing in this call changes that: take another way, or tell the person.',
      },
    })
    expect(w.log).toEqual(['register'])
  })

  it('a call that was not accepted is excluded under its own identity and answers the refusal', async () => {
    const invoke: ToolInvokeOutcome = {
      kind: 'rejected',
      failure: { kind: 'unsupported', adoption: adoption('x'), reason: 'closed at the ledger' },
    }
    const w = world({ invoke })
    expect(await w.call()).toEqual({
      kind: 'failure',
      failure: {
        kind: 'unsupported',
        effect: 'none',
        message: 'Echo say did not run: closed at the ledger. Sending it again will not help.',
      },
    })
    expect(w.log.at(-1)).toBe('exclude:not-accepted')
  })

  it('when neither the acceptance nor its exclusion is known, the program is told unknown', async () => {
    const w = world({ invoke: { kind: 'commit-unknown', reference }, exclude: unavailable })
    expect(failureOf(await w.call())).toEqual(['unknown', 'unknown'])
  })

  it('when the exclusion finds the call accepted after all, the position waits for its result', async () => {
    const w = world({ invoke: { kind: 'association-unknown' }, exclude: handedOff })
    const answer = w.call()
    await expect.poll(() => w.log.at(-1)).toBe('exclude:not-accepted')
    w.arrive({ kind: 'completed' })
    expect(await answer).toEqual({ kind: 'value', value: null, external: false })
  })

  it('a program that ends while a call waits is told interrupted; after the end no call is made', async () => {
    const w = world()
    const answer = w.call()
    await expect.poll(() => w.log.at(-1)).toBe('invoke')
    w.stop()
    expect(failureOf(await answer)).toEqual(['interrupted', 'unknown'])
    const late = await w.tools.call({ ordinal: 2, entry: 'Echo.say', arguments: object })
    expect(failureOf(late)).toEqual(['interrupted', 'none'])
    expect(await w.tools.functions(['Echo'])).toMatchObject({ failure: { kind: 'unavailable' } })
    expect(w.log.filter(one => one === 'register')).toHaveLength(1)
  })

  it('a program that ends while the admission cannot answer leaves the position registered', async () => {
    const w = world({ admit: async () => ({ kind: 'unanswerable', diagnostic: 'later' }) })
    const answer = w.call()
    await expect.poll(() => w.log.filter(one => one === 'admit').length).toBeGreaterThan(1)
    w.stop()
    expect(failureOf(await answer)).toEqual(['interrupted', 'none'])
    expect(w.log).not.toContain('handOff')
    expect(w.log.some(one => one.startsWith('exclude'))).toBe(false)
  })

  it('an admission that goes on giving no answer is asked ever less often, and as soon as at first once it has answered', async () => {
    vi.useFakeTimers()
    try {
      const asks = { kind: 'asks' } as const
      const away = { kind: 'unanswerable', diagnostic: 'later' } as const
      const ends = [...Array.from({ length: 8 }, () => away), asks, away, away]
      const from = Date.now()
      const at: number[] = []
      const w = world({
        retryMs: 250,
        retryCapMs: 5000,
        admit: async () => {
          at.push(Date.now() - from)
          return ends.shift() ?? { kind: 'allowed' }
        },
      })
      const answer = w.call()
      await vi.advanceTimersByTimeAsync(40_000)
      const gaps = at.slice(1).map((each, index) => each - at[index]!)
      expect(gaps).toEqual([250, 500, 1000, 2000, 4000, 5000, 5000, 5000, 0, 250, 500])
      expect(w.log).toContain('handOff')
      w.stop()
      await answer
    } finally {
      vi.useRealTimers()
    }
  })

  it('settling closes registration and excludes a position that was never released', async () => {
    const w = world({ handOff: unavailable, table: [at('registered')] })
    await w.call()
    const settling = w.tools.settle()
    await expect.poll(() => w.log.slice(-2)).toEqual(['seal', 'exclude:unavailable'])
    expect(await settling).toMatchObject({ ok: { phase: 'sealed', positions: [] } })
  })

  it('settling without the position table answers unavailable', async () => {
    expect(await world({ absent: 'children' }).tools.settle()).toMatchObject({
      failure: { kind: 'unavailable' },
    })
  })

  it.each([
    [
      'source',
      'Echo say broke inside: a program cannot call anything here now: the source of the calls is away. This is a fault of the tool, not of your call. Nothing was done.',
    ],
    [
      'runtime',
      'Echo say broke inside: a program cannot call anything here now: the tools are away. This is a fault of the tool, not of your call. Nothing was done.',
    ],
    [
      'children',
      'Echo say broke inside: a program cannot call anything here now: the record of its calls is away. This is a fault of the tool, not of your call. Nothing was done.',
    ],
    [
      'admission',
      'Echo say broke inside: a program cannot call anything here now: nobody can say what is allowed. This is a fault of the tool, not of your call. Nothing was done.',
    ],
  ] as const)('the answer names the missing %s', async (absent, message) => {
    expect(await world({ absent }).call()).toEqual({
      kind: 'failure',
      failure: { kind: 'failed', effect: 'none', message },
    })
  })

  const refused = (failure: ToolFailure): Over => ({
    prepared: { kind: 'rejected', failure } as never,
  })
  it.each([
    [
      { kind: 'denied', action: 'admit' },
      'denied',
      'none',
      'Echo say did not run: this session may not make this call. Nothing in this call changes that: take another way, or tell the person.',
    ],
    [
      { kind: 'invalid', field: 'ordinal', reason: 'range' },
      'invalid',
      'none',
      'Echo say did not run: one thing to correct. ordinal: range.',
    ],
    [
      { kind: 'conflict', operation: operationId('op') },
      'failed',
      'none',
      'Echo say broke inside: the call was not taken (conflict). This is a fault of the tool, not of your call. Nothing was done.',
    ],
    [
      unavailable,
      'failed',
      'none',
      'Echo say broke inside: down. This is a fault of the tool, not of your call. Nothing was done.',
    ],
    [{ kind: 'commit-unknown', operation: operationId('op') }, 'unknown', 'unknown', UNKNOWN],
    [
      { kind: 'not-settled' },
      'failed',
      'none',
      'Echo say broke inside: the call was not taken (not-settled). This is a fault of the tool, not of your call. Nothing was done.',
    ],
  ] as const)(
    'a refusal %j reaches the program as %s with effect %s',
    async (failure, kind, effect, message) => {
      expect(await world(refused(failure as ToolFailure)).call()).toEqual({
        kind: 'failure',
        failure: { kind, effect, message },
      })
    },
  )

  it.each([
    [
      { target: handedOff },
      object,
      'Echo say did not run: it is not a function this program can call. Sending it again will not help. Instead: Tools inspect with name "Echo" shows the functions of a tool.',
    ],
    [
      {},
      { kind: 'string', value: 'x' } as JsonValue,
      'Echo say did not run: one thing to correct. the argument: it takes one object with the fields by name, as in Echo.say({ ... }); you gave string.',
    ],
    [
      { prepared: { kind: 'association-unknown' } },
      object,
      'Echo say broke inside: a program cannot call anything here now: the call of the program itself is not found. This is a fault of the tool, not of your call. Nothing was done.',
    ],
    [
      { arguments: { kind: 'unavailable' } },
      object,
      'Echo say broke inside: a program cannot call anything here now: its arguments cannot be checked. This is a fault of the tool, not of your call. Nothing was done.',
    ],
    [{ arguments: { kind: 'invalid', reason: 'text: required' } }, object, 'text: required'],
  ] as const)('a refusal before registration says why: %j', async (over, args, message) => {
    expect(await world(over as Over).call(args)).toMatchObject({
      failure: { effect: 'none', message },
    })
  })

  it('reads the tool and the command from the name the program wrote', async () => {
    const w = world({ target: handedOff })
    await w.call(object, 'Echo.say')
    await w.tools.call({ ordinal: 2, entry: 'Lookup', arguments: object })
    await w.tools.call({ ordinal: 3, entry: 'Files.read.more', arguments: object })
    expect(w.intents).toEqual([
      ['Echo', 'say'],
      ['Lookup', null],
      ['Files', 'read.more'],
    ])
  })

  it.each([
    [
      { kind: 'denied', reason: 'before' },
      'denied',
      'Echo say did not run: before. Nothing in this call changes that: take another way, or tell the person.',
    ],
    [{ kind: 'not-accepted', reason: 'never' }, 'unavailable', 'The call was not made: never.'],
    [{ kind: 'unavailable', reason: 'gone' }, 'unavailable', 'The call was not made: gone.'],
  ] as const)(
    'a position recalled as excluded for %j answers %s, and nothing happened',
    async (exclusion, kind, message) => {
      const w = world({ register: succeed(excludedAt(exclusion)) })
      expect(await w.call()).toEqual({
        kind: 'failure',
        failure: { kind, effect: 'none', message },
      })
    },
  )

  it('a position that cannot be registered, or whose denial cannot be recorded, answers the refusal', async () => {
    const unregistered = world({ register: fail(unavailable) })
    expect(failureOf(await unregistered.call())).toEqual(['failed', 'none'])
    expect(unregistered.log).toEqual(['register'])
    const unrecorded = world({
      admit: async () => ({ kind: 'denied', reason: 'no' }),
      exclude: unavailable,
    })
    expect(await unrecorded.call()).toMatchObject({
      failure: {
        kind: 'failed',
        message:
          'Echo say broke inside: down. This is a fault of the tool, not of your call. Nothing was done.',
      },
    })
  })

  it('a call whose acceptance is unknown and whose exclusion then holds was not accepted', async () => {
    const w = world({ invoke: { kind: 'commit-unknown', reference } })
    expect(await w.call()).toEqual({
      kind: 'failure',
      failure: {
        kind: 'failed',
        effect: 'none',
        message:
          'Echo say broke inside: the call was not taken. This is a fault of the tool, not of your call. Nothing was done.',
      },
    })
    const unknown = world({ invoke: { kind: 'commit-unknown', reference }, exclude: unavailable })
    expect(await unknown.call()).toMatchObject({
      failure: { message: UNKNOWN },
    })
  })

  it('says why a call that ended with the program has no result', async () => {
    const waiting = world()
    const answer = waiting.call()
    await expect.poll(() => waiting.log.at(-1)).toBe('invoke')
    waiting.stop()
    expect(await answer).toMatchObject({
      failure: {
        message:
          'The program ended before this call gave a result. Whether part of it was done is not known: check before you call it again.',
      },
    })
    const asking = world({ admit: async () => ({ kind: 'unanswerable', diagnostic: 'later' }) })
    const unreleased = asking.call()
    await expect.poll(() => asking.log.includes('admit')).toBe(true)
    asking.stop()
    expect(await unreleased).toMatchObject({
      failure: { message: 'The program ended before this call was allowed, so it was not made.' },
    })
  })

  it('a program that was stopped before it started, or has finished, makes no call', async () => {
    const stopped = world({ stopped: true })
    expect(await stopped.call()).toEqual({
      kind: 'failure',
      failure: {
        kind: 'interrupted',
        effect: 'none',
        message: 'The program has ended, so the call was not made.',
      },
    })
    expect(await stopped.tools.functions(['Echo'])).toEqual({
      failure: {
        kind: 'unavailable',
        dependency: 'program-calls',
        diagnostic: 'The program has ended.',
      },
    })
    const finished = world()
    await finished.finish({ kind: 'returned' } as never).catch(() => undefined)
    expect(failureOf(await finished.call())).toEqual(['interrupted', 'none'])
    expect([...stopped.log, ...finished.log]).toEqual([])
  })

  it('the same position asked again gives the same answer; another call at it is refused', async () => {
    const w = world({ handOff: unavailable })
    const first = w.call()
    expect(w.call()).toBe(first)
    await first
    expect(await w.tools.call({ ordinal: 1, entry: 'Echo.shout', arguments: object })).toEqual({
      kind: 'failure',
      failure: {
        kind: 'failed',
        effect: 'none',
        message:
          'Echo shout broke inside: this call has the number of another call of the program. This is a fault of the tool, not of your call. Nothing was done.',
      },
    })
    expect(w.log.filter(one => one === 'register')).toHaveLength(1)
  })

  it('a step that throws is reported as unknown, not as a value', async () => {
    expect(await world({ targetThrows: true }).call()).toEqual({
      kind: 'failure',
      failure: {
        kind: 'unknown',
        effect: 'unknown',
        message: UNKNOWN,
      },
    })
  })

  it('settling leaves a handed-off position alone and reports a table that cannot be read', async () => {
    const handed = world({ table: [at('handed')] })
    const settling = handed.tools.settle()
    await new Promise(resolve => setTimeout(resolve, 30))
    expect(handed.log.some(one => one.startsWith('exclude'))).toBe(false)
    handed.stop()
    expect(await settling).toMatchObject({ ok: { positions: [{ state: 'handed' }] } })
    const unreadable = world({ table: [at('registered')], readTable: unavailable })
    expect(await unreadable.tools.settle()).toEqual({ failure: unavailable })
    expect(await world({ absent: 'children' }).tools.settle()).toEqual({
      failure: {
        kind: 'unavailable',
        dependency: 'program-calls',
        diagnostic: 'The position table is absent.',
      },
    })
  })

  it('TL-69 abandoning closes the table for every call with the cause failed, then disposes once', async () => {
    const failing = world({ table: [at('handed')] })
    expect(await failing.tools.abandon()).toEqual({ ok: { phase: 'closing', positions: [] } })
    expect(failing.log).toEqual(['close:all:failed', 'dispose'])
    const refused = world({ close: unavailable })
    expect(await refused.tools.abandon()).toEqual({ failure: unavailable })
    expect(refused.log).toEqual(['close:all:failed'])
    const absent = { kind: 'unavailable', dependency: 'program-calls' }
    expect(await world({ absent: 'children' }).tools.abandon()).toMatchObject({ failure: absent })
  })

  it('reads the table as it stands without closing or sealing it', async () => {
    const standing = world({ table: [at('handed')] })
    expect(await standing.tools.table()).toMatchObject({ ok: { positions: [{ state: 'handed' }] } })
    expect(standing.log).toEqual([])
    expect(await world({ absent: 'children' }).tools.table()).toMatchObject({
      failure: { kind: 'unavailable', dependency: 'program-calls' },
    })
  })

  it.each([0, -1, 1.5, Number.NaN])('refuses a retry interval of %s', retryMs => {
    expect(() => world({ retryMs })).toThrow('retryMs: range')
  })
})

describe('TL-88 who the host asks follows the relation of the parent call', () => {
  const denies = async (): Promise<NestedAdmission> => ({ kind: 'denied', reason: 'not this one' })
  /** Answers in order, the last answer again once they run out. */
  const answers = (...given: NestedAdmission[]) => {
    let next = 0
    return async () => given[Math.min(next++, given.length - 1)] as NestedAdmission
  }

  it('asks for the very position and target, with the relation the parent call was accepted in', async () => {
    const front = world({ admit: denies })
    expect(failureOf(await front.call())).toEqual(['denied', 'none'])
    const { adoption: definition, name } = fixed.availability.definition
    expect(front.asked).toMatchObject([
      {
        call: parentCall,
        ordinal: 1,
        relation: 'foreground',
        target: { definition, name, command: fixed.command, arguments: fixed.arguments.effective },
      },
    ])
    const behind = world({ admit: denies, background: true })
    await behind.call()
    expect(behind.asked.map(one => one.relation)).toEqual(['background'])
  })

  it('asks again in the background once it hears the parent moved there, and every later position starts there', async () => {
    const w = world({ admit: answers({ kind: 'moved' }, { kind: 'denied', reason: 'no' }) })
    expect(failureOf(await w.call())).toEqual(['denied', 'none'])
    expect(w.asked.map(one => one.relation)).toEqual(['foreground', 'background'])
    await w.tools.call({ ordinal: 2, entry: 'Echo.say', arguments: object })
    expect(w.asked.map(one => [one.ordinal, one.relation])).toEqual([
      [1, 'foreground'],
      [1, 'background'],
      [2, 'background'],
    ])
  })

  it('goes on asking in the background when it hears moved there too, until it has a conclusion', async () => {
    const w = world({
      background: true,
      admit: answers({ kind: 'moved' }, { kind: 'moved' }, { kind: 'denied', reason: 'no' }),
    })
    expect(failureOf(await w.call())).toEqual(['denied', 'none'])
    expect(w.asked.map(one => one.relation)).toEqual(['background', 'background', 'background'])
  })

  it('TL-87 marks the position before a person is asked, and asks again with the mark', async () => {
    const w = world({ admit: answers({ kind: 'asks' }, { kind: 'denied', reason: 'no' }) })
    expect(failureOf(await w.call())).toEqual(['denied', 'none'])
    expect(w.asked.map(one => [one.relation, one.asking])).toEqual([
      ['foreground', false],
      ['foreground', true],
    ])
    expect(w.log.slice(0, 4)).toEqual(['register', 'admit', 'asking', 'admit'])
  })

  it('TL-87 takes the mark once: an asker that hears again that a person is asked waits and asks with the same mark', async () => {
    const w = world({
      admit: answers({ kind: 'asks' }, { kind: 'asks' }, { kind: 'denied', reason: 'no' }),
    })
    expect(failureOf(await w.call())).toEqual(['denied', 'none'])
    expect(w.asked.map(one => one.asking)).toEqual([false, true, true])
    expect(w.log.filter(one => one === 'asking')).toEqual(['asking'])
  })

  it('TL-87 asks the background instead when the mark finds the parent call there: no person is asked', async () => {
    const w = world({
      admit: answers({ kind: 'asks' }, { kind: 'denied', reason: 'nobody' }),
      marks: [succeed({ kind: 'in-background' })],
    })
    expect(failureOf(await w.call())).toEqual(['denied', 'none'])
    expect(w.asked.map(one => [one.relation, one.asking])).toEqual([
      ['foreground', false],
      ['background', false],
    ])
  })

  it('TL-87 asks no person while the mark could not be taken: it asks again unmarked until the table takes it', async () => {
    const w = world({
      admit: answers(
        { kind: 'asks' },
        { kind: 'asks' },
        { kind: 'asks' },
        { kind: 'denied', reason: 'no' },
      ),
      marks: [
        fail(unavailable),
        succeed(at('registered')),
        succeed({ ...at('registered'), asking: true }),
      ],
    })
    expect(failureOf(await w.call())).toEqual(['denied', 'none'])
    expect(w.asked.map(one => one.asking)).toEqual([false, false, false, true])
  })
})
