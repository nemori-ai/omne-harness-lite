import {
  goalKey,
  type DirectWrite,
  type GoalCaller,
  type GoalDraft,
} from '@omne-harness/goal-contract'
import {
  createGoalLocalApplication,
  type GoalLocalOptions,
  type Timers,
} from '@omne-harness/goal-local'
import {
  fakeAuthority,
  fakeCalls,
  fakeCards,
  fakeDecisions,
  fakeHistory,
  fakeExamining,
  fakeJudging,
  fakeSessions,
} from '@omne-harness/goal/testing'
import type { SqlWorld } from './storage/world.ts'

export const T1 = 't1'
export const SESSION = 'session-1'
export const KEY = goalKey(SESSION)
export const OWNER: GoalCaller = { tenant: T1, subject: 'owner' }
export const SET: DirectWrite = {
  session: SESSION,
  operation: 'op-1',
  proposal: {
    kind: 'set',
    draft: {
      purpose: '把事做完',
      criteria: [{ statement: '做完了', evidence: { kind: 'person' } }],
    },
  },
  words: null,
  draftedBy: 'person',
  by: 'acc-1',
}
/** A goal with a command to run again, a criterion to examine, and a file the round wrote. */
export const SNAKE = {
  purpose: '做一个能玩的贪吃蛇',
  criteria: [
    { statement: '验收脚本通过', evidence: { kind: 'rerun', command: 'node accept.js' } },
    { statement: '方向键能控制蛇', evidence: { kind: 'examination', method: '用 node 走一局' } },
    { statement: '写了说明', evidence: { kind: 'file', path: 'README.md' } },
  ],
} as const satisfies GoalDraft
export const CHECKED = {
  session: SESSION,
  call: 'exec-1/cand-1/before_terminal/call/0',
  candidate: 'complete',
} as never
export const INTERVAL = 60_000

/** Waits that fire only when a test says so. */
export function manualTimers() {
  const pending = new Map<number, () => void>()
  let next = 0
  const timers: Timers = {
    after(_delayMs, run) {
      next += 1
      const id = next
      pending.set(id, run)
      return () => void pending.delete(id)
    },
  }
  return {
    timers,
    pending: () => pending.size,
    fire(): void {
      const due = [...pending]
      pending.clear()
      for (const [, run] of due) run()
    },
  }
}

/** The ports of one process lifetime of the world: they outlive an application, as the real ones do. */
export function fakePorts() {
  const sessions = fakeSessions()
  sessions.add(SESSION, 'attended')
  return {
    authority: fakeAuthority(),
    sessions,
    cards: fakeCards(),
    calls: fakeCalls(),
    history: fakeHistory(),
    decisions: fakeDecisions(),
    judging: fakeJudging(),
    examining: fakeExamining(),
  }
}
export type Ports = ReturnType<typeof fakePorts>
/** The ports as a round that wrote the file and asks to end leaves them: every question of the judge holds. */
export function examined(ports: ReturnType<typeof fakePorts>) {
  ports.history.made({
    ref: 'call-1',
    order: 1,
    tool: 'Files write',
    command: null,
    path: 'README.md',
    exit: null,
    output: '# 贪吃蛇',
    writes: true,
  })
  ports.sessions.at(SESSION, '/work/snake')
  ports.decisions.answer(ask =>
    Object.fromEntries(
      Object.keys(ask.request.questions).map(name => [
        name,
        { type: 'choice', choice: 'holds', probabilities: { holds: 0.97 } },
      ]),
    ),
  )
  ports.examining.made(`examiner-of-${SESSION}`, 'examine/1/1/call-1', ['x-1', 'x-2'])
  return ports
}

export function optionsOf(world: SqlWorld, ports: Ports, change: Partial<GoalLocalOptions> = {}) {
  const manual = manualTimers()
  const options: GoalLocalOptions = {
    policy: { reconcileIntervalMs: INTERVAL },
    sql: { storage: world.storage, bind: tenant => world.bind(tenant), tenants: async () => [T1] },
    ports,
    clock: { now: () => '2026-11-25T00:00:00.000Z' },
    timers: manual.timers,
    ...change,
  }
  return { options, manual }
}

export async function openApplication(world: SqlWorld, ports: Ports) {
  const { options, manual } = optionsOf(world, ports)
  return { application: await createGoalLocalApplication(options), manual }
}

/** Lets the promises a fired timer started run to their end. */
export const settled = () => new Promise<void>(resolve => setTimeout(resolve, 50))

/** Lets what needs no answer of the storage run as far as it can. */
export const turns = () => new Promise<void>(resolve => setImmediate(resolve))

/** The storage of the world, whose reads of the tenants a test holds stay unanswered until it lets them go. */
export function heldReads(world: SqlWorld) {
  const held: (() => void)[] = []
  let holding: readonly string[] = []
  const seen = { started: 0, most: 0 }
  const storage = new Proxy(world.storage, {
    get(target, key, receiver) {
      if (key !== 'read') return Reflect.get(target, key, receiver) as unknown
      return async (...args: Parameters<typeof target.read>) => {
        seen.started += 1
        const { scope } = args[0].domain
        if (scope.kind === 'tenant' && holding.includes(scope.tenant)) {
          await new Promise<void>(resolve => {
            held.push(resolve)
            seen.most = Math.max(seen.most, held.length)
          })
        }
        return target.read(...args)
      }
    },
  })
  return {
    storage,
    seen,
    hold: (...tenants: readonly string[]) => void (holding = tenants),
    letGo() {
      holding = []
      for (const resolve of held.splice(0)) resolve()
    },
  }
}
