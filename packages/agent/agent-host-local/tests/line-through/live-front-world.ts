import { LIVE_LOOP } from '@omne-harness/agent'
import type {
  LoopData,
  LoopExtensionDeclaration,
  LoopLiveLine,
  LoopNamedCalls,
  LoopPointPosition,
  LoopRecordEntry,
  Opening,
} from '@omne-harness/agent-contract'
import { testAdoption, testEvidence, testModelRequest } from '@omne-harness/agent/testing'
import type { LiveFrame } from '@omne-harness/model-contract'
import { fail, succeed } from '@omne-harness/operation-result'
import type { InputSourceDeclaration, InputSourceName } from '@omne-harness/session-contract'
import { operationId, ordinaryInput } from '@omne-harness/session-contract/testing'
import { LIVE_LIMITS, LIVE_NAMED, liveDouble } from './live-double.ts'
import { appendedTo } from './loop-world.ts'
import { loopsOf } from './test-loops.ts'
import { intakeAccess, ok } from './world.ts'
import { openW2World, replyText, type W2Options, type W2World } from './w2-world.ts'

const AT = '2026-12-07T00:00:00.000Z'

// The official graph as it is shipped; the sources Session derives are named as this world's derived ones.
const RENAMED: Readonly<Record<string, string>> = {
  'session.live-call': 'test.live-call',
  'session.live-trace': 'test.live-trace',
}
export function frontGraph(): LoopData {
  let text = JSON.stringify(LIVE_LOOP.definition.graph)
  for (const [from, to] of Object.entries(RENAMED)) text = text.replaceAll(from, to)
  return JSON.parse(text) as LoopData
}

// Live declares these; this world declares stand-ins of the same names.
const SOURCES: readonly InputSourceDeclaration[] = ['live.leg', 'live.intake', 'live.line'].map(
  name => ({
    name: name as InputSourceName,
    label: `Stand-in of ${name}`,
    accepts: { subject: 'member' },
    wake: 'always',
  }),
)

type Give = Parameters<LoopLiveLine<unknown>['give']>[0]
export type Given = Give['item']

/** The side the call was opened for: takes each thing once by its name, and may be away or refuse. */
export function lineDouble() {
  const taken = new Map<string, Given>()
  const asked: Given[] = []
  const answers = { away: 0, refuses: false }
  const nameOf = ({ item }: Give): string =>
    item.kind === 'errand' ? `errand ${item.id}` : JSON.stringify(item.said)
  return {
    asked,
    answers,
    calls: new Set<string>(),
    all: () => [...taken.values()],
    /** The words given on, as the frames say them. */
    words: () =>
      [...taken.values()].flatMap(item => {
        const event = item.kind === 'heard' ? (item.said as Frame).event : undefined
        return event?.text === undefined ? [] : [event.text]
      }),
    errands: () => [...taken.values()].flatMap(item => (item.kind === 'errand' ? [item] : [])),
    async give(input: Give) {
      asked.push(input.item)
      this.calls.add(input.call)
      if (answers.away > 0) {
        answers.away -= 1
        return fail({ kind: 'unavailable' as const, owner: 'line', diagnostic: 'away' })
      }
      if (answers.refuses) return succeed({ refused: 'archived' })
      const name = nameOf(input)
      if (!taken.has(name)) taken.set(name, input.item)
      return succeed('taken' as const)
    },
  }
}
type Frame = Readonly<{ event?: Readonly<{ text?: string }> }>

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
  /** The limit of one command, in tokens by the estimate. */
  command?: string
  /** The call does not open: the named call is refused before it is formed. */
  refuses?: boolean
  /** A member at the point before the call opens vetoes it. */
  vetoed?: boolean
  /** Optional companion exchange judge for `judge_exchange`. */
  judge?: (fields: Readonly<Record<string, LoopData>>) => ExchangeJudgment
  double?: ReturnType<typeof liveDouble>
  root?: string
  /** Takes up the execution of the process before, on the same root. */
  next?: boolean
}>

export type Front = Awaited<ReturnType<typeof openFront>>

/** A world whose session runs the official live loop. */
export async function openFront(worlds: W2World[], name: string, given: FrontOptions = {}) {
  const double = given.double ?? liveDouble()
  const line = lineDouble()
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
              answers: { hang_now: { type: 'noul', noul: out.hangNow } },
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
    liveLine: line,
    openings: { prepare: async () => succeed(OPENING) },
    sources: SOURCES,
    loops,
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
  const landed = appendedTo(w)
  if (given.next !== true) await w.createSession(`live-front-${name}`)
  return { w, double, line, landed, judgedCalls }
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

/** Opens a call on a leg. */
export async function pickedUp(front: Front, said: LoopData = {}) {
  const { w, double } = front
  await give(w, 'leg-1', 'live.leg', 'Call', said)
  await w.until(() => double.calls().length === 1, 30_000)
}
