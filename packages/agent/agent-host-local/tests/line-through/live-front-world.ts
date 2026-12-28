import { LIVE_LOOP } from '@omne-harness/agent'
import type {
  LoopData,
  LoopExtensionDeclaration,
  LoopNamedCalls,
  LoopPointPosition,
  LoopRecordEntry,
  Opening,
} from '@omne-harness/agent-contract'
import { testAdoption, testEvidence, testModelRequest } from '@omne-harness/agent/testing'
import type { LiveFrame } from '@omne-harness/model-contract'
import { succeed } from '@omne-harness/operation-result'
import type { InputSourceDeclaration, InputSourceName } from '@omne-harness/session-contract'
import { operationId, ordinaryInput } from '@omne-harness/session-contract/testing'
import { LIVE_LIMITS, LIVE_NAMED, liveDouble } from './live-double.ts'
import { appendedTo } from './loop-world.ts'
import { loopsOf } from './test-loops.ts'
import { intakeAccess, ok } from './world.ts'
import {
  hostService,
  openW2World,
  replyText,
  type ToolStep,
  type W2Options,
  type W2World,
} from './w2-world.ts'

export const PREV = 'planner'
const AT = '2026-12-07T00:00:00.000Z'

// The official graph as it is shipped; the sources Session derives are named as this world's derived ones.
const RENAMED: Readonly<Record<string, string>> = {
  'session.live-call': 'test.live-call',
  'session.live-trace': 'test.live-trace',
}
const SPAWN = (
  LIVE_LOOP.definition.graph as { nodes: Readonly<Record<string, { instruction?: string }>> }
).nodes['spawn_loop']?.instruction
/** What the front tells the session it spawns, as the shipped graph writes it. */
export const BACK_INSTRUCTIONS = JSON.parse(SPAWN ?? '""') as string

export function frontGraph(): LoopData {
  let text = JSON.stringify(LIVE_LOOP.definition.graph)
  for (const [from, to] of Object.entries(RENAMED)) text = text.replaceAll(from, to)
  return JSON.parse(text) as LoopData
}

// Live, Dispatch, Session and the domains of later slices declare these; this world declares stand-ins of the same
// names. The member's words wake a run that asks for them and start none, so a test can queue them before a leg.
const standIn = (name: string, wake: InputSourceDeclaration['wake']): InputSourceDeclaration => ({
  name: name as InputSourceName,
  label: `Stand-in of ${name}`,
  accepts: { subject: 'member' },
  wake,
})
const SOURCES: readonly InputSourceDeclaration[] = [
  ...['live.leg', 'live.intake', 'dispatch.message', 'dispatch.report'].map(name =>
    standIn(name, 'always'),
  ),
  standIn('session.member', 'as-requested'),
]
export const MEMBER = 'session.member'

type Tree = Readonly<Record<string, unknown>>
const string = (value: string | null) =>
  value === null ? { kind: 'null' } : { kind: 'string', value }
const loopsSaid = (data: Readonly<Record<string, string | null>>) => ({
  kind: 'json',
  contract: testAdoption('loops-change'),
  schema: { id: 'loops.change', revision: '1', digest: 'sha256:change' },
  value: {
    kind: 'object',
    entries: Object.entries(data).map(([key, value]) => ({ key, value: string(value) })),
  },
})

export type Staff = ReturnType<typeof staffDouble>
// The outcome of a spawn whose first run answered as BACK_INSTRUCTIONS asks, as Agents dispatch reads it back.
const READY = JSON.stringify({ state: 'reported', report: 'ready' })

/** The tools Agents and Loops as the test holds them: what each call asked, in order, and what each answers. */
export function staffDouble(
  given: Readonly<{ spawns?: boolean; selects?: string; spawned?: Promise<unknown> }> = {},
) {
  const log: Tree[] = []
  const gates = {
    select: Promise.resolve() as Promise<unknown>,
    message: Promise.resolve() as Promise<unknown>,
  }
  const sessions: string[] = []
  const said = { atDispatch: -1 }
  const tool = (index: number, request: { arguments: { effective: string } }): ToolStep => {
    const args = JSON.parse(request.arguments.effective) as Tree
    log.push(args)
    const answer = (text: string) => [replyText(`staff-${index}`, text)]
    switch (args['command']) {
      case 'dispatch':
        if (given.spawns === false)
          return {
            content: [],
            refused: { kind: 'invalid', field: 'request.mode', reason: 'no-spawn-now' } as never,
          }
        return {
          content: answer(given.spawned === undefined ? 'dispatched' : READY),
          background: true,
          hold: given.spawned ?? new Promise(() => {}),
        }
      case 'use':
      case 'clear': {
        const params = args['params'] as Tree
        const loop = typeof params['name'] === 'string' ? params['name'] : null
        const outcome = given.selects ?? (loop === null ? 'cleared' : 'selected')
        return {
          content: answer(outcome),
          data: loopsSaid({ outcome, loop }) as never,
          hold: gates.select,
        }
      }
      case 'message':
        return { content: answer('sent'), hold: gates.message }
      default:
        return { content: answer('done') }
    }
  }
  return {
    spawns: given.spawns,
    log,
    gates,
    said,
    tool,
    sessions,
    of: (command: string) => log.filter(args => args['command'] === command),
    params: (command: string) =>
      log.filter(args => args['command'] === command).map(args => args['params']),
    destinations: {
      of: async ({ call }: { call: string }) => {
        sessions.push(`s-${call}`)
        return succeed({ dispatch: `dsp-${call}`, session: `s-${call}` })
      },
    },
  }
}

const OPENING: Opening = {
  kind: 'ready',
  instructions: 'You help the person.',
  history: [{ role: 'user', text: 'what is on today' }],
  shorter: [0],
  coverage: {
    history: { epoch: 'e-1', read: 1, dropped: 0, delivered: 1, tokens: 6 },
    measurement: 'counted',
    instructions: { tokens: 7, cut: 0 },
    placeholders: 0,
    record: { owner: 'context', record: 'coverage-1', revision: '1', digest: 'd' },
  },
}

const VETO_BASIS = { owner: 'test', record: 'enabled', revision: '1', digest: 'test:on' }
const VETO_VERSION = { owner: 'test', name: 'warden', revision: '1', digest: 'test:warden' }
const VETO: LoopExtensionDeclaration<LoopPointPosition> = {
  name: 'warden',
  position: 'tested.before_open',
  power: 'veto',
  implementation: { kind: 'builtin', builtinName: 'warden' },
}

export type ExchangeJudgment = Readonly<{
  choice: 'ongoing_task_or_substep' | 'hold_quote_or_aside' | 'call_closing_complete'
  probabilities: Readonly<{
    ongoing_task_or_substep: number
    hold_quote_or_aside: number
    call_closing_complete: number
  }>
  hangNow: number
}>

export type FrontOptions = Readonly<{
  /** The loop the block says was selected before; `unreadable` when the block cannot be read. */
  prev?: string | null | 'unreadable'
  /** The limit of one command, in tokens by the estimate. */
  command?: string
  /** The call does not open: the named call is refused before it is formed. */
  refuses?: boolean
  /** A member at the point before the call opens vetoes it. */
  vetoed?: boolean
  /** Optional companion exchange judge for `judge_exchange`. */
  judge?: (fields: Readonly<Record<string, LoopData>>) => ExchangeJudgment
  staff?: Staff
  double?: ReturnType<typeof liveDouble>
  root?: string
  /** Takes up the execution of the process before, on the same root. */
  next?: boolean
}>

export type Front = Awaited<ReturnType<typeof openFront>>

/** A world whose session runs the official live loop; the selection block waits for `ready` before it answers. */
export async function openFront(worlds: W2World[], name: string, given: FrontOptions = {}) {
  const double = given.double ?? liveDouble()
  const staff = given.staff ?? staffDouble()
  const ready = Promise.withResolvers<void>()
  const prev = given.prev === undefined ? PREV : given.prev
  const decideRequest = testModelRequest()
  const liveCallIds = new Set<string>()
  const judgedCalls: Readonly<Record<string, LoopData>>[] = []
  const named: LoopNamedCalls<unknown> = {
    ...LIVE_NAMED,
    live: async ({ model }) => ({
      ok: {
        kind: 'live',
        route: model ?? 'v-1',
        profile: testAdoption('live'),
        limits: { ...LIVE_LIMITS, commandTokens: given.command ?? LIVE_LIMITS.commandTokens },
      },
    }),
    ...(given.judge === undefined
      ? {}
      : {
          decisions: async () => ({ ok: { kind: 'decisions', route: 'd-judge' } }),
          form: async input =>
            input.call.command === 'decide'
              ? {
                  ok: {
                    kind: 'formed',
                    request: decideRequest,
                    fixed: testEvidence('decide-request'),
                  },
                }
              : LIVE_NAMED.form(input),
          read: input => {
            if (input.call.command !== 'decide') return LIVE_NAMED.read(input)
            // The sentence judge is another question: here it leaves every sentence to talking.
            if (input.call.fields['name'] === 'work') return { ok: true, choice: 'talk_handles' }
            judgedCalls.push(input.call.fields)
            const out = given.judge!(input.call.fields)
            return {
              ok: true,
              choice: out.choice,
              probabilities: out.probabilities,
              checks: { hang_now: out.hangNow },
            }
          },
        }),
    ...(given.refuses === true
      ? { form: async () => ({ ok: { kind: 'refused', text: 'no upstream answered' } }) }
      : {}),
  }
  const loops = loopsOf({ tested: frontGraph() }, { tested: LIVE_LOOP.definition.points })
  const options: W2Options = {
    model: admission =>
      liveCallIds.has(admission.call)
        ? { parts: [], reason: 'stop' as const, hold: double.hold(admission.call) }
        : { parts: [replyText('decided', 'ok')], reason: 'stop' as const },
    namedCalls: named,
    wrapModels: models => {
      const wrapped = double.wrapModels(models)
      return {
        ...wrapped,
        calls: {
          ...wrapped.calls,
          admit(input) {
            if (input.request.kind === 'live') liveCallIds.add(input.call)
            return wrapped.calls.admit(input)
          },
        },
      }
    },
    wrapModelReceiver: double.wrapModelReceiver,
    liveCalls: double.liveCalls,
    tool: staff.tool as never,
    destinations: staff.destinations as never,
    sources: SOURCES,
    loops,
    contextReads: {
      read: async () => {
        await ready.promise
        return succeed(
          prev === 'unreadable'
            ? { kind: 'unavailable', reason: 'the selection is away' }
            : {
                kind: 'read',
                values: { 'session.loop-selection': { current: 'tested', previous: prev } },
                missing: [],
              },
        )
      },
    },
    ...(given.root === undefined ? {} : { root: given.root }),
    ...(given.next === true ? { deployedTenants: [intakeAccess.tenant] } : {}),
    ...(given.vetoed === true
      ? {
          enabledExtensions: {
            async read() {
              return succeed({ members: [], basis: VETO_BASIS })
            },
            async readPoint(input) {
              const members =
                input.point === VETO.position
                  ? [{ declaration: VETO, implementation: VETO_VERSION }]
                  : []
              return succeed({ members, basis: VETO_BASIS })
            },
          },
        }
      : {}),
  }
  const w = await openW2World(options)
  worlds.push(w)
  loops.choose('tested')
  if (given.vetoed === true)
    w.extensions.always(async () =>
      succeed({
        implementation: VETO_VERSION,
        invoke: async () => ({
          kind: 'output' as const,
          value: { kind: 'veto', reason: 'not now' },
        }),
      }),
    )
  const requests = hostService(w, 'requests') as { prepareOpening: unknown }
  requests.prepareOpening = async () => succeed(OPENING)
  const landed = appendedTo(w)
  if (given.next !== true) await w.createSession(`live-front-${name}`)
  return { w, double, staff, landed, judgedCalls, ready: () => ready.resolve() }
}

/** An input of a source this world declares, with what its producer said of it. */
export async function give(
  w: W2World,
  name: string,
  source: string,
  text: string,
  said?: LoopData,
) {
  const plain = ordinaryInput(name, text)
  ok(
    await w.intake.work.accept({
      ...intakeAccess,
      operation: operationId(`${name}-accept`),
      value: {
        ...plain,
        source: source as InputSourceName,
        ...(said === undefined ? {} : { said }),
      },
    }),
  )
}

export const transcript = (seq: number, text: string, startMs = 0, endMs = 300): LiveFrame => ({
  seq,
  at: AT,
  event: { t: 'transcript', who: 'caller', startMs, endMs, text },
})
export const modelSaid = (seq: number, text: string, startMs = 300, endMs = 600): LiveFrame => ({
  seq,
  at: AT,
  event: { t: 'transcript', who: 'model', startMs, endMs, text },
})
/** An answer of the upstream to a question of the call, about what one side just said. */
export const answer = (
  seq: number,
  name: string,
  who: 'caller' | 'model',
  probability = 1,
  [startMs, endMs] = who === 'caller' ? [0, 300] : [300, 600],
): LiveFrame => ({
  seq,
  at: AT,
  event: { t: 'answer', name, who, probability, startMs, endMs },
})
/** How many times the record asked a live call to end. */
export const endsAsked = (landed: readonly LoopRecordEntry[]) =>
  landed.filter(
    entry => entry.kind === 'asked' && entry.target.kind === 'live' && entry.target.act === 'end',
  ).length
export const delegation = (seq: number, id: string): LiveFrame => ({
  seq,
  at: AT,
  event: { t: 'delegation', id, offsetMs: 0 },
})

/** What the front said into the call, as Model took it. */
export const spoken = (front: Pick<Front, 'double'>, at = 0) =>
  (front.double.calls()[at]?.said ?? []).map(each => ({ ...each }))

/** Every live_say the record asked, in order: its use, the delegation it answers and its words. */
export const saysAsked = (landed: readonly LoopRecordEntry[]) =>
  landed.flatMap(entry =>
    entry.kind === 'asked' && entry.target.kind === 'live' && entry.target.act === 'say'
      ? [entry.request]
      : [],
  )

// Session hands what it accepted to the execution a moment after the commit; a take before that does not see it.
export const settle = () => new Promise(resolve => setTimeout(resolve, 1_000))

/** Opens a call on a leg the member gave after typing `typed`: the call is open and the session spawned once. */
export async function pickedUp(front: Front, typed?: string, said: LoopData = {}) {
  const { w, double, staff } = front
  if (typed !== undefined) await give(w, 'typed-1', MEMBER, typed)
  await give(w, 'leg-1', 'live.leg', 'Call', said)
  await settle()
  front.ready()
  await w.until(
    () =>
      double.calls().length === 1 &&
      staff.of('dispatch').length === 1 &&
      (staff.sessions.length === 1 || staff.spawns === false),
    30_000,
  )
}
