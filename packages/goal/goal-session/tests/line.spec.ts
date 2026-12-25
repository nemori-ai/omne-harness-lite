import { describe, expect, it } from 'vitest'
import type { SessionId } from '@omne-harness/session-contract'
import type { DecisionAsk, GoalDecisions } from '@omne-harness/goal'
import {
  createGoalLines,
  createGoalSessions,
  decodePosition,
  encodePosition,
  HISTORY_PAGE_LIMIT,
} from '../src/index.ts'
import {
  AGENT,
  lineOf,
  lineWorld,
  OWNER,
  value,
  type GoalDraft,
  type LineWorld,
} from './line-world.ts'
import { SESSION, TENANT } from './world.ts'

const [A, B, C] = ['a', 'b', 'c'].map(letter => letter.repeat(64)) as [string, string, string]
type JudgeReply = Awaited<ReturnType<GoalDecisions['ask']>>
const TESTED: GoalDraft = {
  purpose: '用例全过',
  criteria: [
    {
      statement: '用例全过',
      evidence: { kind: 'command', command: 'pnpm test' },
      pass: { kind: 'exit-zero' },
    },
  ],
}
const NOTED: GoalDraft = {
  purpose: '写进 CHANGELOG',
  criteria: [{ statement: '写进了', evidence: { kind: 'file', path: 'CHANGELOG.md' } }],
}
const RERUN: GoalDraft = {
  purpose: '验收脚本通过',
  criteria: [{ statement: '通过', evidence: { kind: 'rerun', command: 'node accept.js' } }],
}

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

async function set(w: LineWorld, session: string, draft: GoalDraft) {
  value(
    await w.goals.write(OWNER, {
      session,
      operation: 'op-1',
      proposal: { kind: 'set', draft },
      words: null,
      draftedBy: 'person',
      by: 'acc-1',
    }),
  )
}
const observe = async (w: LineWorld, session: string, call: string) =>
  value(await w.goals.observe(AGENT, { session, call, candidate: 'complete' }))
const cite = (w: LineWorld, session: string, refs: string[]) =>
  w.goals.track(AGENT, {
    session,
    patch: { criteria: { A1: { status: 'claimed-done', refs, note: '' } } },
  })
const reminded = (w: LineWorld, session: string) =>
  w.entriesOf(session, 'message.system_reminder').length

describe('a place in the history of a line', () => {
  it('names its session and its entry, and reads back; before the first entry it is entry 0', () => {
    for (const session of [SESSION, 'odd#name'])
      for (const entry of ['41', null]) {
        const place = { session: session as never, entry }
        expect(decodePosition(encodePosition(place))).toEqual(place)
      }
    expect(encodePosition({ session: SESSION as never, entry: null })).toBe(`${SESSION}#0`)
  })
  it.each(['41', '', '#41', `${SESSION}#`])('%j names none', text =>
    expect(decodePosition(text)).toBeNull(),
  )
})

describe('the line of a session as goals read it', () => {
  it('is its own while Session knows nothing of it, and cannot be told while Session is away', async () => {
    const own = { line: SESSION, segments: [SESSION], created: true }
    const none = createGoalLines({ standing: async () => ({ kind: 'none' }) })
    expect(await none.read(TENANT, SESSION)).toEqual({ kind: 'read', value: own })
    expect(await none.read('no tenant', SESSION)).toEqual({ kind: 'read', value: own })
    const away = createGoalLines({ standing: async () => ({ kind: 'unavailable' }) })
    expect(await away.read(TENANT, SESSION)).toEqual({ kind: 'unavailable' })
  })
})

describe('evidence on a line of work', () => {
  it('when both sessions call something call_1, only the one that is meant counts', async () => {
    const w = lineWorld()
    w.open(A)
    await set(w, A, NOTED)
    w.calls(A, 'call_1', { writes: 'CHANGELOG.md', shows: 'the note' })
    w.handsOn(A, B)
    w.calls(B, 'call_1', { runs: 'ls', shows: 'nothing of it' })
    value(await cite(w, B, ['call_1']))
    expect(w.record().progress.criteria).toMatchObject({ A1: { refs: ['s2:call_1'] } })
    value(await cite(w, B, ['s1:call_1']))
    expect(w.record().progress.criteria).toMatchObject({ A1: { refs: ['s1:call_1'] } })
    const calls = await w.history.calls(TENANT, await lineOf(w, B), w.record().since)
    expect(calls).toMatchObject({
      value: [
        { ref: 's1:call_1', order: 0, path: 'CHANGELOG.md', output: 'the note' },
        { ref: 's2:call_1', order: 1, command: 'ls', output: 'nothing of it' },
      ],
    })
  })

  it('an id the session itself did not call is refused, though an earlier one has it; so is a session that is not on the line', async () => {
    const w = lineWorld()
    w.open(A)
    await set(w, A, NOTED)
    w.calls(A, 'call_7', { writes: 'CHANGELOG.md' })
    w.handsOn(A, B)
    for (const ref of ['call_7', 's2:call_7', 's9:call_7'])
      expect(await cite(w, B, [ref])).toMatchObject({
        kind: 'refused',
        reason: { kind: 'invalid', issues: [{ problem: expect.stringContaining('s1:call_7') }] },
      })
    expect(await cite(w, B, ['s1:call_7'])).toMatchObject({ kind: 'done' })
  })

  it('a call made before the goal was set is no evidence, whichever name it is cited by', async () => {
    const w = lineWorld()
    w.open(A)
    w.calls(A, 'call_1', { writes: 'CHANGELOG.md' })
    await set(w, A, NOTED)
    for (const ref of ['call_1', 's1:call_1'])
      expect(await cite(w, A, [ref])).toMatchObject({ kind: 'refused' })
  })

  it('what is done in a session after it handed the work on changes no reading', async () => {
    const w = lineWorld()
    w.open(A)
    await set(w, A, TESTED)
    w.handsOn(A, B)
    w.calls(B, 'call_1', { runs: 'pnpm test', exit: 0 })
    w.calls(A, 'call_2', { writes: 'src/app.ts' })
    expect(await cite(w, B, ['s1:call_2'])).toMatchObject({ kind: 'refused' })
    await observe(w, B, 'exec-2')
    expect(w.record().state).toMatchObject({ status: 'settled', outcome: { kind: 'achieved' } })
  })

  it('a pass in the first session goes out of date by a write in the next one', async () => {
    const w = lineWorld()
    w.decisions.answer(replying('fails'))
    w.open(A)
    await set(w, A, TESTED)
    w.calls(A, 'call_1', { runs: 'pnpm test', exit: 0 })
    w.handsOn(A, B)
    w.calls(B, 'call_1', { writes: 'src/app.ts' })
    await observe(w, B, 'exec-2')
    expect(w.record().state.status).toBe('active')
    expect(w.record().readings.criteria).toMatchObject({ A1: { value: 'stale' } })
  })

  it('a result is never paired with a call of the same id in another session', async () => {
    const w = lineWorld()
    w.open(A)
    w.says(A, 'hi')
    await set(w, A, NOTED)
    w.handsOn(A, B)
    w.calls(B, 'call_1', { runs: 'one' })
    const line = await lineOf(w, B)
    const since = encodePosition({ session: B as never, entry: '2' })
    expect(await w.history.calls(TENANT, line, since)).toEqual({ kind: 'read', value: [] })
  })

  it('what the agent said last is said in the session the work is in', async () => {
    const w = lineWorld()
    w.open(A)
    await set(w, A, NOTED)
    w.answers(A, '写好了。')
    w.handsOn(A, B)
    const line = await lineOf(w, B)
    expect(await w.history.said(TENANT, line, w.record().since)).toEqual({
      kind: 'read',
      value: null,
    })
    w.answers(B, '都好了。')
    expect(await w.history.said(TENANT, line, w.record().since)).toMatchObject({
      value: '都好了。',
    })
  })

  it('a place on another line cannot be read from', async () => {
    const w = lineWorld()
    w.open(A)
    w.open(C)
    const line = await lineOf(w, A)
    const since = encodePosition({ session: C as never, entry: null })
    expect(await w.history.calls(TENANT, line, since)).toEqual({ kind: 'unavailable' })
  })
})

describe('the reminder a goal owes a line', () => {
  it('when its answer was lost before the work was handed on, it arrives once', async () => {
    const w = lineWorld()
    w.decisions.answer(replying('fails'))
    w.open(A)
    await set(w, A, NOTED)
    const before = reminded(w, A)
    w.calls(A, 'call_1', { writes: 'other.md' })
    w.state.loseNextAnswer = true
    const check = { session: A, call: 'exec-1', candidate: 'complete' } as const
    expect(await w.goals.observe(AGENT, check)).toEqual({ kind: 'basis-unavailable' })
    expect(w.record().wake).toMatchObject({ kind: 'continue', to: A })
    w.handsOn(A, B)
    const baton = reminded(w, B)
    await w.goals.reconcile(TENANT)
    expect(w.record().wake).toBeNull()
    expect([reminded(w, A) - before, reminded(w, B) - baton]).toEqual([1, 0])
  })

  it('that was not taken before goes to the session the work is in, once, and stays owed until that one is there', async () => {
    const w = lineWorld()
    w.open(A)
    await set(w, A, NOTED)
    value(await w.goals.command(OWNER, { session: A, command: { kind: 'pause' } }))
    w.handsOn(A, B, { created: false })
    const baton = reminded(w, B)
    value(await w.goals.command(OWNER, { session: A, command: { kind: 'resume' } }))
    expect(w.record().wake).toMatchObject({ kind: 'resume', to: A })
    await w.goals.reconcile(TENANT)
    expect(w.record().wake).not.toBeNull()
    w.open(B)
    await w.goals.reconcile(TENANT)
    await w.goals.reconcile(TENANT)
    expect(w.record().wake).toBeNull()
    expect(reminded(w, B) - baton).toBe(1)
  })
})

describe('a session that is recorded and not created yet', () => {
  it('has no facts and no standing, and is never a session that is not there', async () => {
    const w = lineWorld()
    w.open(A)
    await set(w, A, NOTED)
    w.handsOn(A, B, { created: false })
    const line = await lineOf(w, A)
    const from = A as SessionId
    const standing = async () =>
      ({
        kind: 'on-the-way',
        line: A as never,
        segments: [from],
        from,
        next: B as SessionId,
      }) as const
    const sessions = createGoalSessions({ lines: { standing } } as never, async () => undefined)
    expect(line.created).toBe(false)
    expect(await sessions.facts(TENANT, line)).toEqual({ kind: 'unavailable' })
    expect(await sessions.running(TENANT, line)).toEqual({ kind: 'unavailable' })
    expect(await sessions.begins(TENANT, line)).toEqual({ kind: 'unavailable' })
    const revise = { kind: 'revise', changes: [] } as const
    const written = await w.goals.write(OWNER, {
      session: A,
      operation: 'op-2',
      proposal: revise,
      words: null,
      draftedBy: 'person',
      by: 'acc-1',
    })
    expect(written).toEqual({ kind: 'basis-unavailable' })
  })
})

describe('the implied goal of a session that drives itself', () => {
  it('keeps the purpose and the rounds of the input it is about, over two sessions that took the work over', async () => {
    const w = lineWorld()
    w.state.drives = true
    w.decisions.answer(replying('fails'))
    w.open(A)
    const opening = w.says(A, '把改动说明写进 CHANGELOG')
    w.runs(A)
    const work = async (session: string) => {
      w.calls(session, 'call_1', { writes: `${session.slice(0, 1)}.md` })
      expect(await observe(w, session, `exec-${session}`)).toEqual({ kind: 'continue' })
    }
    await work(A)
    w.runs(w.handsOn(A, B))
    await work(B)
    w.runs(w.handsOn(B, C))
    await work(C)
    expect(w.store.rows(TENANT)).toHaveLength(1)
    expect(w.record()).toMatchObject({
      body: { purpose: '把改动说明写进 CHANGELOG' },
      state: { status: 'active', revision: 1, rounds: 3 },
      since: encodePosition({ session: A as never, entry: opening }),
    })
  })

  it('begins anew in a later round of the next session: that round is about another input', async () => {
    const w = lineWorld()
    w.state.drives = true
    w.decisions.answer(replying('fails'))
    w.open(A)
    w.says(A, '先写说明')
    w.runs(A)
    w.calls(A, 'call_1', { writes: 'a.md' })
    await observe(w, A, 'exec-1')
    w.runs(w.handsOn(A, B))
    w.says(B, '再改标题')
    w.runs(B)
    w.calls(B, 'call_1', { writes: 'b.md' })
    await observe(w, B, 'exec-2')
    expect(w.record()).toMatchObject({
      body: { purpose: '再改标题' },
      state: { revision: 2, rounds: 1 },
    })
  })
})

describe('the words a person confirms a goal with', () => {
  it('are looked for back to the session where they said them, and not after it handed the work on', async () => {
    const w = lineWorld()
    w.open(A)
    const spoken = w.says(A, '写进 CHANGELOG')
    w.handsOn(A, B)
    w.handsOn(B, C)
    w.says(A, '另一件事')
    const propose = { session: C, proposal: { kind: 'set', draft: NOTED } } as const
    const { digest, base } = value(await w.goals.propose(AGENT, propose))
    w.cards.answer({ card: 'c1', by: 'acc-1', byMember: true, confirmed: true, digest, base })
    const goal = value(await w.goals.confirm(AGENT, { ...propose, card: 'c1' }))
    expect(goal.history[0]).toMatchObject({
      words: '写进 CHANGELOG',
      wordsAt: encodePosition({ session: A as never, entry: spoken }),
    })
  })
})

describe('a batch, a pause and a long line', () => {
  it('a batch handed out before the work was handed on comes back after it and counts', async () => {
    const w = lineWorld()
    w.open(A)
    await set(w, A, RERUN)
    w.calls(A, 'call_1', { writes: 'accept.js' })
    await observe(w, A, 'exec-1')
    const [batch] = w.examining.handed
    expect(batch?.request).toBe('examine/1/1/s1:call_1')
    w.handsOn(A, B)
    w.calls(B, 'call_1', { runs: 'ls' })
    const results = [{ criterion: 'A1', exit: 0, note: 'exit 0' }]
    const given = { session: String(batch?.line), request: String(batch?.request), results }
    value(await w.goals.reran(OWNER, given))
    expect(w.record().state).toMatchObject({ status: 'settled', outcome: { kind: 'achieved' } })
  })

  it('the readings of a batch are out of date once the next session wrote, though its call has the same id', async () => {
    const w = lineWorld()
    w.open(A)
    await set(w, A, RERUN)
    w.calls(A, 'call_1', { writes: 'accept.js' })
    await observe(w, A, 'exec-1')
    const [batch] = w.examining.handed
    w.handsOn(A, B)
    w.calls(B, 'call_1', { writes: 'game.js' })
    const results = [{ criterion: 'A1', exit: 0, note: 'exit 0' }]
    const given = { session: String(batch?.line), request: String(batch?.request), results }
    value(await w.goals.reran(OWNER, given))
    expect(w.record().state.status).toBe('active')
  })

  it('a paused goal is still paused in the next session: nothing is judged and nobody is woken', async () => {
    const w = lineWorld()
    w.open(A)
    await set(w, A, NOTED)
    value(await w.goals.command(OWNER, { session: A, command: { kind: 'pause' } }))
    w.runs(w.handsOn(A, B))
    const baton = reminded(w, B)
    expect(await observe(w, B, 'exec-2')).toEqual({ kind: 'pass' })
    expect(value(await w.goals.begun(AGENT, B))).toBeNull()
    expect(w.record().state).toMatchObject({ status: 'paused', rounds: 0 })
    expect([w.decisions.asked.length, reminded(w, B) - baton]).toEqual([0, 0])
  })

  it('ten sessions are judged with each limit taken by one session, and one that ended is read once', async () => {
    const pageSize = 2
    const w = lineWorld(pageSize)
    w.decisions.answer(replying('fails'))
    const sessions = Array.from({ length: 10 }, (_, at) => String(at).repeat(64))
    const [first = ''] = sessions
    w.open(first)
    await set(w, first, NOTED)
    const long = HISTORY_PAGE_LIMIT / 2
    for (const [at, session] of sessions.entries()) {
      if (at > 0) w.handsOn(sessions[at - 1] ?? first, session)
      for (let call = 0; call < long; call += 1)
        w.calls(session, `call_${String(call)}`, { runs: 'ls' })
    }
    const last = sessions.at(-1) ?? first
    expect(w.pagesRead).toEqual([])
    expect(await observe(w, last, 'exec-10')).toEqual({ kind: 'continue' })
    const pages = sessions.map(session => w.pagesRead.filter(read => read === session).length)
    expect(pages.slice(0, -1)).toEqual(Array.from({ length: 9 }, () => long + 1))
    expect(pages.at(-1)).toBe(2 * long)
  })
})
