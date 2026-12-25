import { describe, expect, it } from 'vitest'
import type { GoalRecord, JudgeReply, ObservedCall } from '@omne-harness/goal-contract'
import type { DecisionAsk, WorkSession } from '@omne-harness/goal'
import { LINE, OWNER, refusal, SESSION, SET, TENANT, value, world } from './world.ts'

const NEXT = 'session-2'
const LAST = 'session-3'
const AGENT = { tenant: TENANT, subject: 'agent' }
const CALL = 'exec-1/cand-1/before_terminal/call/0'
const ELSEWHERE = { kind: 'continued', session: NEXT }
const FILED = {
  kind: 'set',
  draft: {
    purpose: '把改动说明写进 CHANGELOG',
    criteria: [{ statement: '写进了', evidence: { kind: 'file', path: 'CHANGELOG.md' } }],
  },
} as const
const EXAMINED = {
  kind: 'set',
  draft: {
    purpose: '做一个能玩的贪吃蛇',
    criteria: [
      { statement: '验收脚本通过', evidence: { kind: 'rerun', command: 'node accept.js' } },
      { statement: '写了说明', evidence: { kind: 'file', path: 'README.md' } },
    ],
  },
} as const

const replying =
  (choice: 'holds' | 'fails') =>
  (ask: DecisionAsk): JudgeReply =>
    Object.fromEntries(
      Object.entries(ask.request.questions).map(([name, asked]) =>
        asked.type === 'choice'
          ? [name, { type: 'choice', choice, probabilities: { [choice]: 0.97 } }]
          : [name, { type: 'boolean', probability: 0.01 }],
      ),
    ) as JudgeReply
const made = (ref: string, order: number, path: string): ObservedCall => ({
  ref,
  order,
  tool: 'Files write',
  command: null,
  path,
  exit: null,
  output: 'text',
  writes: true,
})

/** A goal set in the first session of a line, and an agent known as the work of the session it names. */
async function begun(proposal: typeof FILED | typeof EXAMINED | typeof SET = FILED) {
  const w = world()
  w.sessions.add(NEXT, 'attended')
  w.sessions.add(LAST, 'attended')
  value(await w.goals.write(OWNER, w.direct({ proposal })))
  w.authority.answer((_action, caller) =>
    caller.subject === 'owner' ? 'permitted' : 'permitted-as-its-work',
  )
  w.sessions.woken.length = 0
  const record = () => w.store.rows(TENANT).at(-1) as GoalRecord
  const observe = (session: string, call = CALL) =>
    w.goals.observe(AGENT, { session, call, candidate: 'complete' })
  return { ...w, record, observe }
}

describe('a goal belongs to the line of work, and the session the work is in goes on with it', () => {
  it('a person reads and commands the one goal from any session of the line', async () => {
    const w = await begun()
    w.lines.handOn(SESSION, NEXT)
    w.lines.handOn(NEXT, LAST)
    const read = [SESSION, NEXT, LAST].map(async session =>
      value(await w.goals.read(OWNER, session)),
    )
    expect(await Promise.all(read)).toEqual([w.record(), w.record(), w.record()])
    value(await w.goals.command(OWNER, { session: SESSION, command: { kind: 'pause' } }))
    expect(value(await w.goals.read(OWNER, LAST))?.state.status).toBe('paused')
    expect(w.store.rows(TENANT)).toHaveLength(1)
  })

  it('a session that is another line has no goal of this one', async () => {
    const w = await begun()
    expect(value(await w.goals.read(OWNER, NEXT))).toBeNull()
  })

  it('the authority is asked about the session the caller named, before the line is read', async () => {
    const w = await begun()
    w.lines.handOn(SESSION, NEXT)
    w.authority.asked.length = 0
    w.authority.answer('denied')
    w.lines.readable(false)
    expect(refusal(await w.goals.read(OWNER, NEXT))).toEqual({ kind: 'denied' })
    expect(w.authority.asked).toEqual([{ caller: OWNER, session: NEXT, action: 'read' }])
  })

  it('the agent of a session whose work went on reads its goal, writes nothing, and is told where the work goes on', async () => {
    const w = await begun()
    w.lines.handOn(SESSION, NEXT)
    const before = w.record()
    const at = { session: SESSION }
    expect(value(await w.goals.read(AGENT, SESSION))).toEqual(before)
    expect(refusal(await w.goals.propose(AGENT, { ...at, proposal: SET }))).toEqual(ELSEWHERE)
    expect(refusal(await w.goals.confirm(AGENT, { ...at, card: 'c', proposal: SET }))).toEqual(
      ELSEWHERE,
    )
    expect(refusal(await w.goals.track(AGENT, { ...at, patch: { notes: ['x'] } }))).toEqual(
      ELSEWHERE,
    )
    expect(w.record()).toEqual(before)
    expect(value(await w.goals.track(AGENT, { session: NEXT, patch: { notes: ['x'] } }))).toEqual(
      w.record(),
    )
  })

  it('a round of a session whose work went on ends without a check, and implies no goal', async () => {
    const w = await begun()
    w.lines.handOn(SESSION, NEXT)
    w.sessions.drive(SESSION, { since: '7', text: '再看看' })
    const before = w.record()
    expect(value(await w.observe(SESSION))).toEqual({ kind: 'pass' })
    expect(value(await w.goals.compacted(AGENT, SESSION))).toBeNull()
    value(await w.goals.command(OWNER, { session: SESSION, command: { kind: 'cancel' } }))
    expect(value(await w.observe(SESSION, 'exec-2/cand-1'))).toEqual({ kind: 'pass' })
    expect(w.store.rows(TENANT)).toHaveLength(1)
    expect(w.record().state.rounds).toBe(before.state.rounds)
    expect(w.decisions.asked).toEqual([])
  })

  it('the round of the next session is judged as itself, and the count goes on', async () => {
    const w = await begun()
    w.decisions.answer(replying('fails'))
    w.history.made(made('s1:call_1', 1, 'a.md'))
    expect(value(await w.observe(SESSION))).toEqual({ kind: 'continue' })
    w.lines.handOn(SESSION, NEXT)
    w.history.made(made('s2:call_1', 2, 'b.md'))
    expect(value(await w.observe(NEXT, 'exec-2/cand-1'))).toEqual({ kind: 'continue' })
    expect(w.record().state).toMatchObject({ generation: 1, revision: 1, rounds: 2 })
    expect([...new Set(w.decisions.asked.map(ask => ask.session))]).toEqual([SESSION, NEXT])
    expect(w.sessions.woken.map(wake => wake.session)).toEqual([SESSION, NEXT])
  })

  it('the model chosen for the judging is the one of the line', async () => {
    const w = await begun()
    value(await w.goals.chooseJudge(OWNER, { session: SESSION, model: 'typesafe/jev-1.14' }))
    w.lines.handOn(SESSION, NEXT)
    expect(value(await w.goals.judgeOf(OWNER, { session: NEXT }))).toBe('typesafe/jev-1.14')
    w.decisions.answer(replying('holds'))
    w.history.made(made('s2:call_1', 1, 'CHANGELOG.md'))
    value(await w.goals.track(AGENT, { session: NEXT, patch: {} }))
    value(await w.observe(NEXT))
    expect(new Set(w.decisions.asked.map(ask => ask.model))).toEqual(new Set(['typesafe/jev-1.14']))
  })

  it('a write is told once, for the line; a closure names the line and the session the work is in', async () => {
    const w = await begun()
    w.lines.handOn(SESSION, NEXT)
    w.changed.length = 0
    value(await w.goals.command(OWNER, { session: NEXT, command: { kind: 'pause' } }))
    expect(w.changed).toEqual([`${TENANT}/${SESSION}`])

    const told: unknown[] = []
    const c = world(undefined, {
      told: async (_tenant, closure) => {
        told.push([closure.line, closure.session])
        return { kind: 'taken' }
      },
    })
    value(await c.goals.write(OWNER, c.direct()))
    c.lines.handOn(SESSION, NEXT)
    value(await c.goals.command(OWNER, { session: SESSION, command: { kind: 'cancel' } }))
    expect(told).toEqual([[LINE, NEXT as WorkSession]])
  })
})

describe('the implied goal of a round that was handed on', () => {
  it('goes on with its purpose, revision and rounds, however often the work is handed on', async () => {
    const w = world()
    const input = { since: 'session-1#41', text: '把改动说明写进 CHANGELOG' }
    for (const session of [SESSION, NEXT, LAST]) {
      w.sessions.add(session, 'attended')
      w.sessions.drive(session, input)
    }
    w.decisions.answer(replying('fails'))
    const observe = (session: string, call: string) => {
      w.history.made(made(`${session}:${call}`, 1, `${call}.md`))
      return w.goals.observe(AGENT, { session, call, candidate: 'complete' })
    }
    value(await observe(SESSION, 'a'))
    w.lines.handOn(SESSION, NEXT)
    value(await observe(NEXT, 'b'))
    w.lines.handOn(NEXT, LAST)
    value(await observe(LAST, 'c'))
    const rows = w.store.rows(TENANT)
    expect(rows).toHaveLength(1)
    expect(rows[0]).toMatchObject({
      session: `implied/${SESSION}`,
      body: { purpose: input.text },
      state: { status: 'active', revision: 1, rounds: 3 },
    })
  })
})

describe('the reminder a line is owed', () => {
  it('begins at the session it was first sent to, though the work went on meanwhile', async () => {
    const w = await begun()
    value(await w.goals.command(OWNER, { session: SESSION, command: { kind: 'pause' } }))
    w.sessions.sendNext('unknown')
    value(await w.goals.command(OWNER, { session: SESSION, command: { kind: 'resume' } }))
    w.lines.handOn(SESSION, NEXT)
    await w.goals.reconcile(TENANT)
    const [first, again] = w.sessions.woken
    expect(again).toEqual(first)
    expect(again?.session).toBe(SESSION)
    expect(w.record().wake).toBeNull()
  })

  it('is first sent to a session that is there: the last one before a head not created yet', async () => {
    const w = await begun()
    value(await w.goals.command(OWNER, { session: SESSION, command: { kind: 'pause' } }))
    w.lines.handOn(SESSION, NEXT)
    w.lines.handOn(NEXT, LAST, false)
    value(await w.goals.command(OWNER, { session: SESSION, command: { kind: 'resume' } }))
    expect(w.sessions.woken.at(-1)?.session).toBe(NEXT)
  })

  it('is not written while the line cannot be read: nothing is resumed that nobody is told of', async () => {
    const w = await begun()
    value(await w.goals.command(OWNER, { session: SESSION, command: { kind: 'pause' } }))
    const before = w.record()
    w.lines.readable(false)
    const resumed = await w.goals.command(OWNER, {
      session: SESSION,
      command: { kind: 'resume' },
    })
    expect(resumed).toEqual({ kind: 'basis-unavailable' })
    expect(w.record()).toEqual(before)
  })
})

describe('the calls an agent cites on a line', () => {
  it('a call id alone is one of its own session, though an earlier one had the same', async () => {
    const w = await begun()
    w.calls.made('s1:call_1', 's2:call_1')
    const cite = (session: string, refs: string[]) =>
      w.goals.track(AGENT, {
        session,
        patch: { criteria: { A1: { status: 'doing', refs, note: '' } } },
      })
    value(await cite(SESSION, ['call_1']))
    expect(w.record().progress.criteria).toMatchObject({ A1: { refs: ['s1:call_1'] } })
    w.lines.handOn(SESSION, NEXT)
    value(await cite(NEXT, ['s1:call_1', 'call_1']))
    expect(w.record().progress.criteria).toMatchObject({ A1: { refs: ['s1:call_1', 's2:call_1'] } })
  })

  it('names in the metrics and the obstacle are full too, and what cites nothing real is refused', async () => {
    const w = await begun({
      kind: 'set',
      draft: {
        purpose: '首页快起来',
        criteria: [{ statement: '到目标', evidence: { kind: 'metric', metric: 'M1' } }],
        metrics: [
          {
            statement: '加载时间',
            measure: { command: 'node ms.js', path: '.ms' },
            direction: 'lower',
            target: 1,
          },
        ],
      },
    } as never)
    w.calls.made('s1:call_1', 's1:call_2')
    const patch = {
      metrics: { M1: { ref: 'call_1' } },
      obstacle: { what: '慢', tried: ['call_2'], exit: null },
    }
    value(await w.goals.track(AGENT, { session: SESSION, patch }))
    expect(w.record().progress).toMatchObject({
      metrics: { M1: { ref: 's1:call_1' } },
      obstacle: { tried: ['s1:call_2'] },
    })
    const lost = { ...patch, metrics: { M1: { ref: 'call_9' } } }
    expect(refusal(await w.goals.track(AGENT, { session: SESSION, patch: lost }))).toMatchObject({
      kind: 'invalid',
      issues: [{ problem: expect.stringContaining('call_9') as string }],
    })
  })
})

describe('a batch handed out before the work was handed on', () => {
  async function handedOut() {
    const w = await begun(EXAMINED)
    w.sessions.at(SESSION, '/work/snake')
    w.sessions.at(NEXT, '/work/snake')
    w.decisions.answer(replying('holds'))
    w.history.made(made('s1:call_1', 1, 'README.md'))
    value(await w.observe(SESSION))
    return w
  }

  it('comes back after it and counts, and the goal is achieved', async () => {
    const w = await handedOut()
    const [batch] = w.examining.handed
    w.lines.handOn(SESSION, NEXT)
    const results = [{ criterion: 'A1', exit: 0, note: 'exit 0' }]
    const session = String(batch?.line)
    value(await w.goals.reran(OWNER, { session, request: String(batch?.request), results }))
    expect(w.record().state).toMatchObject({ status: 'settled', outcome: { kind: 'achieved' } })
  })

  it('a batch that is out once more after it has the same identity, beside the session the work is in', async () => {
    const w = await handedOut()
    const [first] = w.examining.seen
    const out = w.record()
    await w.store.commit(TENANT, {
      session: out.session,
      expected: out.version,
      next: {
        ...out,
        examination: {
          ...out.examination,
          batch: { ...out.examination.batch!, delivery: 'unknown' },
        },
      },
    })
    w.lines.handOn(SESSION, NEXT)
    await w.goals.reconcile(TENANT)
    const again = w.examining.seen.at(-1)
    expect([again?.line, again?.request]).toEqual([first?.line, first?.request])
    expect([first?.beside, again?.beside]).toEqual([SESSION, NEXT])
  })

  it('waits for its verdict while the next session is recorded and not created yet', async () => {
    const w = await handedOut()
    const [batch] = w.examining.handed
    w.lines.handOn(SESSION, NEXT, false)
    const before = w.record()
    const results = [{ criterion: 'A1', exit: 0, note: 'exit 0' }]
    const handIn = () =>
      w.goals.reran(OWNER, {
        session: String(batch?.line),
        request: String(batch?.request),
        results,
      })
    expect(await handIn()).toEqual({ kind: 'basis-unavailable' })
    expect(w.record()).toEqual(before)
    w.lines.handOn(SESSION, NEXT)
    value(await handIn())
    expect(w.record().state.status).toBe('settled')
  })
})

describe('what the agent of the next session is told as a round begins', () => {
  it('the goal in progress, in the first round of a session that took the work over', async () => {
    const w = await begun()
    w.sessions.beginning(SESSION)
    expect(value(await w.goals.begun(AGENT, SESSION))).toBeNull()
    w.lines.handOn(SESSION, NEXT)
    expect(value(await w.goals.begun(AGENT, NEXT))).toBeNull()
    w.sessions.beginning(NEXT)
    const note = value(await w.goals.begun(AGENT, NEXT))
    expect(note).toContain('This session goes on with the work of an earlier session.')
    expect(note).toContain('Purpose: 把改动说明写进 CHANGELOG')
    expect(value(await w.goals.begun(AGENT, SESSION))).toBeNull()
  })

  it('nothing of a goal that stands paused, or that there is none', async () => {
    const w = await begun()
    w.lines.handOn(SESSION, NEXT)
    w.sessions.beginning(NEXT)
    value(await w.goals.command(OWNER, { session: NEXT, command: { kind: 'pause' } }))
    expect(value(await w.goals.begun(AGENT, NEXT))).toBeNull()
    const bare = world()
    bare.lines.handOn(SESSION, NEXT)
    bare.sessions.beginning(NEXT)
    expect(value(await bare.goals.begun(AGENT, NEXT))).toBeNull()
  })

  it('has no basis while the goal cannot be read, so the round waits', async () => {
    const w = await begun()
    w.lines.handOn(SESSION, NEXT)
    w.sessions.readable(false)
    expect(await w.goals.begun(AGENT, NEXT)).toEqual({ kind: 'basis-unavailable' })
  })
})
