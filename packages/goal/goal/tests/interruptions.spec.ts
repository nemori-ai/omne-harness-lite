import { describe, expect, it } from 'vitest'
import {
  DEFAULT_GOAL_LIMITS,
  type Broke,
  type GoalDraft,
  type GoalLimits,
  type JudgeReply,
} from '@omne-harness/goal-contract'
import type { DecisionAsk, GoalClosure } from '@omne-harness/goal'
import { JOB, OWNER, refusal, SESSION, TENANT, value, world } from './world.ts'

const CHECK = { tenant: TENANT, subject: 'check' }
const SHORT = { minute: 60_000, hour: 3_600_000 }
/** Not the numbers the release ships. */
const LIMITS: GoalLimits = { stall: 2, againAfterMs: [SHORT.minute, SHORT.hour], askAgain: 0 }
const JUDGED: GoalDraft = {
  purpose: '把改动说明写进 CHANGELOG',
  criteria: [
    { statement: '改动说明写进了 CHANGELOG', evidence: { kind: 'file', path: 'CHANGELOG.md' } },
  ],
}
const THEIRS: GoalDraft = {
  purpose: '换一张首页的图',
  criteria: [
    { statement: '图换上了', evidence: { kind: 'file', path: 'home.png' } },
    { statement: '我看过，好看', evidence: { kind: 'person' } },
  ],
}

function replied(ask: DecisionAsk, criterion: string): JudgeReply {
  const answers = Object.entries(ask.request.questions).map(([name, question]) => {
    if (question.type === 'noul') return [name, { type: 'noul', noul: 0.01 }]
    const option = name.startsWith('A') ? criterion : name.startsWith('N') ? 'kept' : 'none'
    return [name, { type: 'choice', choice: option, probabilities: { [option]: 0.97 } }]
  })
  return Object.fromEntries(answers) as JudgeReply
}

async function at(session = SESSION, draft = JUDGED, limits = LIMITS) {
  const told: GoalClosure[] = []
  const closures = {
    told: async (_tenant: string, closure: GoalClosure) => {
      told.push(closure)
      return { kind: 'taken' } as const
    },
  }
  const w = world(undefined, closures, undefined, limits)
  const draftedBy = session === JOB ? 'creator' : 'person'
  const proposal = { kind: 'set', draft } as const
  value(await w.goals.write(OWNER, w.direct({ session, proposal, draftedBy })))
  w.sessions.woken.length = 0
  w.decisions.answer(ask => replied(ask, 'fails'))
  let rounds = 0
  const record = () => w.store.rows(TENANT).findLast(row => row.session === session)!
  const check = (candidate: 'complete' | 'failed') => {
    rounds += 1
    const execution = `exec-${String(rounds)}`
    const call = `${execution}/before_terminal`
    return w.goals.observe(CHECK, { session, execution, call, candidate })
  }
  /** A round of the work fails, and is over with it. */
  const fails = async (broke?: Broke) => {
    value(await check('failed'))
    w.sessions.came({ kind: 'over', outcome: 'failed', ...(broke && { broke }) })
  }
  const settled = () => w.goals.reconcile(TENANT)
  return { ...w, told, record, check, fails, settled }
}

describe('a round that failed', () => {
  it('is followed by another once a while went by and that round is over, with a reminder that says so', async () => {
    const s = await at()
    value(await s.check('failed'))
    s.pass(SHORT.minute)
    await s.settled()
    expect(s.sessions.woken).toEqual([])
    s.sessions.came({ kind: 'over', outcome: 'failed' })
    await s.settled()
    expect(s.sessions.woken).toMatchObject([{ kind: 'again', session: SESSION }])
    expect(s.sessions.woken[0]?.open).toContain('[A1]')
    expect(s.record()).toMatchObject({ wake: null, state: { status: 'active', rounds: 0 } })
    await s.settled()
    expect(s.sessions.woken).toHaveLength(1)
  })

  it('waits as long as the deployment says, longer each time in a row', async () => {
    const s = await at()
    await s.fails()
    s.pass(SHORT.minute - 10_000)
    await s.settled()
    expect(s.sessions.woken).toHaveLength(0)
    s.pass(10_000)
    await s.settled()
    expect(s.sessions.woken).toHaveLength(1)
    await s.fails()
    s.pass(SHORT.minute)
    await s.settled()
    expect(s.sessions.woken).toHaveLength(1)
    s.pass(SHORT.hour)
    await s.settled()
    expect(s.sessions.woken).toHaveLength(2)
    expect(new Set(s.sessions.woken.map(wake => wake.request)).size).toBe(2)
  })

  it('that comes once more than the waits there are stops the goal: the person decides, and is told', async () => {
    const s = await at()
    for (let count = 0; count < 3; count += 1) await s.fails()
    expect(s.record()).toMatchObject({
      wake: null,
      state: { status: 'paused', pause: { by: 'verdict', row: 9 } },
    })
    expect(s.told).toMatchObject([{ kind: 'waits', session: SESSION }])
    expect(s.told[0]).toHaveProperty('why', expect.stringContaining('接连中断'))
    value(await s.goals.command(OWNER, { session: SESSION, command: { kind: 'resume' } }))
    await s.fails()
    expect(s.record().state).toMatchObject({ status: 'active', interrupted: 1 })
  })

  it('stops the goal of a Job only then, as aborted, and tells nobody in the session', async () => {
    const s = await at(JOB)
    await s.fails()
    await s.fails()
    expect(s.record()).toMatchObject({ wake: { kind: 'again' }, state: { status: 'active' } })
    await s.fails()
    expect(s.record().state).toMatchObject({ status: 'settled', outcome: { kind: 'aborted' } })
    expect(s.told).toEqual([])
  })

  it('counts from none again once a check could be judged', async () => {
    const s = await at()
    await s.fails()
    await s.fails()
    expect(value(await s.check('complete'))).toEqual({ kind: 'continue' })
    expect(s.record().state).not.toHaveProperty('interrupted')
    await s.fails()
    expect(s.record().state).toMatchObject({ status: 'active', interrupted: 1 })
  })

  it('is not begun again when another round came after it or somebody stopped the work', async () => {
    const s = await at()
    await s.fails()
    s.sessions.came({ kind: 'passed' })
    s.pass(SHORT.hour)
    await s.settled()
    expect(s.sessions.woken).toEqual([])
    expect(s.record()).toMatchObject({ wake: null, state: { status: 'active' } })
  })

  it('is not begun again when only a person can mend it: the goal stops at once', async () => {
    const s = await at()
    await s.fails('model-refused')
    await s.settled()
    expect(s.sessions.woken).toEqual([])
    expect(s.record().state).toMatchObject({
      status: 'paused',
      pause: { row: 9, broke: 'model-refused' },
    })
    const job = await at(JOB)
    await job.fails('model-refused')
    await job.settled()
    expect(job.record().state).toMatchObject({ outcome: { kind: 'aborted' } })
  })

  it('asked about twice in the same pass counts once', async () => {
    const s = await at()
    const same = { session: SESSION, execution: 'e', call: 'e/1', candidate: 'failed' } as const
    value(await s.goals.observe(CHECK, same))
    const { version } = s.record()
    expect(value(await s.goals.observe(CHECK, same))).toEqual({ kind: 'pass' })
    expect(s.record()).toMatchObject({ version, state: { interrupted: 1 } })
  })

  it('changes nothing of a goal that is paused or settled', async () => {
    const s = await at()
    value(await s.goals.command(OWNER, { session: SESSION, command: { kind: 'pause' } }))
    const before = s.record()
    value(await s.check('failed'))
    expect(s.record()).toEqual(before)
  })
})

describe('a round that Session ended itself, so that no check saw it', () => {
  const E = 'exec-9'

  it('is followed by another as one its check saw fail, and stops the goal once it came too often', async () => {
    const s = await at()
    s.sessions.breaks(SESSION, { execution: E })
    expect(await s.goals.look(TENANT, SESSION)).toBe(true)
    expect(s.record()).toMatchObject({
      state: { status: 'active', interrupted: 1 },
      wake: { kind: 'again', after: { why: 'round-failed', execution: E } },
    })
    expect(s.hinted).toEqual([TENANT])
    s.sessions.came({ kind: 'over', outcome: 'failed' })
    s.pass(SHORT.minute)
    await s.settled()
    expect(s.sessions.woken).toMatchObject([{ kind: 'again', session: SESSION }])
    for (const execution of ['exec-10', 'exec-11']) {
      s.sessions.breaks(SESSION, { execution })
      await s.goals.look(TENANT, SESSION)
    }
    expect(s.record().state).toMatchObject({ status: 'paused', pause: { broke: 'kept-breaking' } })
  })

  it('that only a person can mend stops the goal at once and says why: a Job settles, a person is told', async () => {
    const s = await at()
    s.sessions.breaks(SESSION, { execution: E, broke: 'unit-paused' })
    await s.goals.look(TENANT, SESSION)
    expect(s.record()).toMatchObject({
      wake: null,
      state: { status: 'paused', pause: { row: 9, broke: 'unit-paused' } },
    })
    expect(s.told).toMatchObject([{ kind: 'waits', why: expect.stringContaining('意外退出') }])
    const job = await at(JOB)
    job.sessions.breaks(JOB, { execution: E, broke: 'unit-paused' })
    await job.goals.look(TENANT, JOB)
    expect(job.record().state).toMatchObject({
      status: 'settled',
      outcome: { kind: 'aborted', broke: 'unit-paused' },
    })
  })

  it('counts once however often it is looked at, and not again after its check, nor once its reminder went out', async () => {
    const s = await at()
    value(await s.check('failed'))
    s.sessions.breaks(SESSION, { execution: 'exec-1' })
    const { version } = s.record()
    await s.goals.look(TENANT, SESSION)
    await s.goals.look(TENANT)
    expect(s.record()).toMatchObject({ version, state: { interrupted: 1 } })
    s.sessions.came({ kind: 'over', outcome: 'failed' })
    s.pass(SHORT.minute)
    await s.settled()
    expect(s.record().wake).toBeNull()
    await s.goals.look(TENANT, SESSION)
    expect(s.record()).toMatchObject({ wake: null, state: { interrupted: 1 } })
  })

  it('goes on although a reminder of an earlier round still waited', async () => {
    const s = await at()
    value(await s.check('failed'))
    s.sessions.breaks(SESSION, { execution: E })
    await s.goals.look(TENANT, SESSION)
    expect(s.record()).toMatchObject({
      wake: { after: { execution: E } },
      state: { interrupted: 2 },
    })
  })

  /** The session took the reminder and began its round, but the goal does not know that yet. */
  async function owesTheStart() {
    const w = world(undefined, undefined, undefined, LIMITS)
    w.sessions.sendNext('unknown')
    value(await w.goals.write(OWNER, w.direct()))
    w.sessions.breaks(SESSION, { execution: E })
    return { ...w, only: () => w.store.rows(TENANT)[0] }
  }

  it.each([['of the session', SESSION] as const, ['of every session', undefined] as const])(
    'that a reminder began which still counts as owed is to be looked at again, and is gone on from once the reminder is cleared: a look %s',
    async (_name, session) => {
      const w = await owesTheStart()
      expect(await w.goals.look(TENANT, session)).toBe(false)
      expect(w.only()).toMatchObject({ wake: { kind: 'start' }, state: { status: 'active' } })
      expect(w.only()?.state).not.toHaveProperty('interrupted')
      await w.goals.reconcile(TENANT)
      expect(w.only()).toMatchObject({ wake: null, state: { status: 'active' } })
      expect(await w.goals.look(TENANT, session)).toBe(true)
      expect(w.only()).toMatchObject({
        wake: { kind: 'again', after: { why: 'round-failed', execution: E } },
        state: { status: 'active', interrupted: 1 },
      })
    },
  )

  it('counts for nothing when the reminder still owed begins another round', async () => {
    const w = await owesTheStart()
    expect(await w.goals.look(TENANT, SESSION)).toBe(false)
    await w.goals.reconcile(TENANT)
    w.sessions.breaks(SESSION, null)
    expect(await w.goals.look(TENANT, SESSION)).toBe(true)
    expect(w.only()?.wake).toBeNull()
    expect(w.only()?.state).not.toHaveProperty('interrupted')
  })

  it('leaves a goal that is paused, settled or not there as it is', async () => {
    const s = await at()
    s.sessions.breaks(SESSION, { execution: E })
    for (const kind of ['pause', 'cancel'] as const) {
      value(await s.goals.command(OWNER, { session: SESSION, command: { kind } }))
      const before = s.record()
      expect(await s.goals.look(TENANT, SESSION)).toBe(true)
      expect(s.record()).toEqual(before)
    }
    const none = world()
    none.sessions.breaks(SESSION, { execution: E })
    expect(await none.goals.look(TENANT, SESSION)).toBe(true)
    expect(none.store.rows(TENANT)).toEqual([])
  })

  it('is looked for in every session with a goal in progress when none is named, and in no other', async () => {
    const s = await at()
    value(await s.goals.write(OWNER, s.direct({ session: JOB, draftedBy: 'creator' })))
    s.sessions.breaks(JOB, { execution: E })
    expect(await s.goals.look(TENANT)).toBe(true)
    expect(s.sessions.looked.toSorted()).toEqual([JOB, SESSION].toSorted())
    expect(s.store.rows(TENANT).find(row => row.session === JOB)?.state).toMatchObject({
      interrupted: 1,
    })
    value(await s.goals.command(OWNER, { session: SESSION, command: { kind: 'pause' } }))
    s.sessions.looked.length = 0
    await s.goals.look(TENANT)
    expect(s.sessions.looked).toEqual([JOB])
  })

  it('is to be looked for again when the session cannot be read; one that did not fail never reads the registry', async () => {
    const s = await at()
    s.sessions.readable(false)
    expect(await s.goals.look(TENANT, SESSION)).toBe(false)
    expect(await s.goals.look(TENANT)).toBe(false)
    s.sessions.readable(true)
    let reads = 0
    const latest = s.store.latest.bind(s.store)
    Object.assign(s.store, {
      latest: (...input: Parameters<typeof latest>) => {
        reads += 1
        return latest(...input)
      },
    })
    expect(await s.goals.look(TENANT, SESSION)).toBe(true)
    expect(reads).toBe(0)
  })
})

describe('a judge that does not answer', () => {
  it('lets the round end, and is asked again in a while with calls of its own', async () => {
    const s = await at()
    s.decisions.answer(() => null)
    expect(value(await s.check('complete'))).toEqual({ kind: 'pass' })
    expect(s.record()).toMatchObject({
      state: { status: 'active', interrupted: 1 },
      wake: { kind: 'again', after: { why: 'judge-silent', execution: 'exec-1' } },
    })
    s.sessions.came({ kind: 'over', outcome: 'completed' })
    s.pass(SHORT.minute)
    await s.settled()
    expect(s.sessions.woken).toHaveLength(1)
    s.decisions.answer(ask => replied(ask, 'holds'))
    expect(value(await s.check('complete'))).toEqual({ kind: 'pass' })
    expect(s.record().state).toMatchObject({ outcome: { kind: 'achieved' } })
    const [first, second] = s.decisions.asked.map(({ identity }) => identity)
    expect(second).not.toBe(first)
  })

  it('that keeps silent stops the goal after as many waits as there are', async () => {
    for (const [session, state] of [
      [SESSION, { status: 'paused', pause: { by: 'verdict', row: 8 } }],
      [JOB, { status: 'settled', outcome: { kind: 'judge-unavailable' } }],
    ] as const) {
      const s = await at(session)
      s.decisions.answer(() => null)
      for (let count = 0; count < 2; count += 1)
        expect(value(await s.check('complete'))).toEqual({ kind: 'pass' })
      const last = value(await s.check('complete'))
      expect(last.kind).toBe(session === SESSION ? 'tell' : 'pass')
      expect(s.record().state).toMatchObject(state)
    }
  })

  it('is asked each request as often as the deployment says', async () => {
    const s = await at(SESSION, JUDGED, { ...LIMITS, askAgain: 4 })
    s.decisions.answer(() => null)
    value(await s.check('complete'))
    expect(s.decisions.asked).toHaveLength(5)
  })
})

it('a goal stops for coming no closer after as many checks as the deployment says', async () => {
  const s = await at()
  const write = (order: number) =>
    s.history.made({
      ref: `s1:w${String(order)}`,
      order,
      tool: 'Files write',
      command: null,
      path: 'CHANGELOG.md',
      exit: null,
      output: '',
      writes: true,
    })
  const answers: string[] = []
  for (let count = 0; count < 3; count += 1) {
    write(count)
    answers.push(value(await s.check('complete')).kind)
  }
  expect(answers).toEqual(['continue', 'continue', 'tell'])
  expect(DEFAULT_GOAL_LIMITS.stall).not.toBe(LIMITS.stall)
})

describe('a criterion the person reads', () => {
  const attest = (holds: boolean, note: string | null = null, criterion = 'A2') =>
    ({ kind: 'attest', criterion: criterion as 'A2', holds, note }) as const
  const asked = async () => {
    const s = await at(SESSION, THEIRS)
    s.decisions.answer(ask => replied(ask, 'holds'))
    const answer = value(await s.check('complete'))
    const say = (...said: Parameters<typeof attest>) =>
      s.goals.command(OWNER, { session: SESSION, command: attest(...said) })
    return { ...s, answer, say }
  }

  it("is not the judge's to say, whatever it says; once all else stands the round ends and the person is told what to look at", async () => {
    const s = await asked()
    expect(s.answer).toMatchObject({ kind: 'tell', note: expect.stringContaining('我看过，好看') })
    expect(s.record().readings.criteria.A2).toMatchObject({
      value: 'no-evidence',
      source: 'person',
    })
    expect(s.record().state).toMatchObject({ status: 'active', rounds: 0 })
    expect(s.told).toMatchObject([{ kind: 'waits' }])
  })

  it('that they confirm achieves the goal, with no round and no judge', async () => {
    const s = await asked()
    const before = s.decisions.asked.length
    value(await s.say(true))
    expect(s.record().state).toMatchObject({ outcome: { kind: 'achieved' } })
    expect(s.record().readings.criteria.A2).toMatchObject({ value: 'holds', source: 'person' })
    expect(s.decisions.asked).toHaveLength(before)
    expect(s.sessions.woken).toEqual([])
    expect(s.told.map(({ kind }) => kind)).toEqual(['waits', 'closed'])
  })

  it('that they find missing sends the agent on, with what they said', async () => {
    const s = await asked()
    value(await s.say(false, '太暗了'))
    expect(s.record().state).toMatchObject({ status: 'active', rounds: 1 })
    expect(s.sessions.woken).toMatchObject([{ kind: 'continue' }])
    expect(s.sessions.woken[0]?.open).toContain('太暗了')
  })

  it('is to be read again once a file was written after they read it', async () => {
    const s = await asked()
    value(await s.say(false, '太暗了'))
    s.history.made({
      ref: 's1:w9',
      order: 9,
      tool: 'Files write',
      command: null,
      path: 'home.png',
      exit: null,
      output: '',
      writes: true,
    })
    expect(value(await s.check('complete'))).toMatchObject({ kind: 'tell' })
    expect(s.record().readings.criteria.A2?.value).toBe('stale')
    value(await s.say(true))
    expect(s.record().state).toMatchObject({ outcome: { kind: 'achieved' } })
  })

  it('read while a round is going is only written down, for that round to stand on', async () => {
    const s = await asked()
    s.sessions.run(SESSION, true)
    value(await s.say(true))
    expect(s.record().state.status).toBe('active')
    s.sessions.run(SESSION, false)
    await s.settled()
    expect(s.record().state).toMatchObject({ outcome: { kind: 'achieved' } })
  })

  it('is theirs alone: no other criterion, no goal that is over, and none of a Job can be read so', async () => {
    const s = await asked()
    const not = { kind: 'state', reason: 'not-its-cause' }
    expect(refusal(await s.say(true, null, 'A1'))).toEqual(not)
    expect(refusal(await s.say(true, null, 'A9'))).toEqual(not)
    const command = attest(true)
    const later = { session: SESSION, command, generation: 7 }
    expect(refusal(await s.goals.command(OWNER, later))).toEqual({ kind: 'another-goal' })
    value(await s.say(true))
    expect(refusal(await s.say(true))).toEqual({ kind: 'state', reason: 'no-live-goal' })
    const job = await at(JOB)
    const theirs = await job.goals.command(OWNER, { session: JOB, command })
    expect(refusal(theirs)).toEqual({ kind: 'state', reason: 'nobody-attends' })
    const none = world()
    const nothing = await none.goals.command(OWNER, { session: SESSION, command })
    expect(refusal(nothing)).toEqual({ kind: 'state', reason: 'no-live-goal' })
  })
})
