import { describe, expect, it } from 'vitest'
import type { DecisionAsk, GoalDecisions } from '@omne-harness/goal'
import { decodePosition, encodePosition } from '@omne-harness/session-reading'
import {
  AGENT,
  OWNER,
  SESSION,
  TENANT,
  threadWorld,
  value,
  type GoalDraft,
  type ThreadWorld,
} from './thread-world.ts'
import { at } from './world.ts'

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
const PASSED = [{ criterion: 'A1', exit: 0, note: 'exit 0' }]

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

async function set(w: ThreadWorld, draft: GoalDraft) {
  value(
    await w.goals.write(OWNER, {
      session: SESSION,
      operation: 'op-1',
      proposal: { kind: 'set', draft },
      words: null,
      draftedBy: 'person',
      by: 'acc-1',
    }),
  )
}
const command = async (w: ThreadWorld, kind: 'pause' | 'resume') =>
  value(await w.goals.command(OWNER, { session: SESSION, command: { kind } }))
const observe = async (w: ThreadWorld, call: string) =>
  value(
    await w.goals.observe(AGENT, {
      session: SESSION,
      execution: 'exec-1',
      call,
      candidate: 'complete',
    }),
  )
const cite = (w: ThreadWorld, ...refs: string[]) =>
  w.goals.track(AGENT, {
    session: SESSION,
    patch: { criteria: { A1: { status: 'claimed-done', refs, note: '' } } },
  })

describe('a place in the history of a session', () => {
  it('names the session and its entry, and reads back; before the first entry it is entry 0', () => {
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
  it('of another session cannot be read from', async () => {
    const { history } = threadWorld()
    expect(await history.calls(TENANT, SESSION, `${'c'.repeat(64)}#0`)).toEqual({
      kind: 'unavailable',
    })
  })
})

describe('evidence on both sides of a handoff', () => {
  it('when both segments call something call_1, only the one that is meant counts', async () => {
    const w = threadWorld()
    await set(w, NOTED)
    w.calls('call_1', { writes: 'CHANGELOG.md', shows: 'the note' })
    w.handsOff()
    w.calls('call_1', { runs: 'ls', shows: 'nothing of it' })
    value(await cite(w, 'call_1'))
    expect(w.record().progress.criteria).toMatchObject({ A1: { refs: ['s2:call_1'] } })
    value(await cite(w, 's1:call_1'))
    expect(w.record().progress.criteria).toMatchObject({ A1: { refs: ['s1:call_1'] } })
    expect(await w.history.calls(TENANT, SESSION, w.record().since)).toMatchObject({
      value: [
        { ref: 's1:call_1', order: 0, path: 'CHANGELOG.md', output: 'the note' },
        { ref: 's2:call_1', order: 1, command: 'ls', output: 'nothing of it' },
      ],
    })
  })

  it('an id the current segment did not call is refused, though an earlier one has it', async () => {
    const w = threadWorld()
    await set(w, NOTED)
    w.calls('call_7', { writes: 'CHANGELOG.md' })
    w.handsOff()
    for (const ref of ['call_7', 's2:call_7', 's9:call_7'])
      expect(await cite(w, ref)).toMatchObject({
        kind: 'refused',
        reason: { kind: 'invalid', issues: [{ problem: expect.stringContaining('s1:call_7') }] },
      })
    expect(await cite(w, 's1:call_7')).toMatchObject({ kind: 'done' })
  })

  it('a call made before the goal was set is no evidence, whichever name it is cited by', async () => {
    const w = threadWorld()
    w.calls('call_1', { writes: 'CHANGELOG.md' })
    await set(w, NOTED)
    for (const ref of ['call_1', 's1:call_1'])
      expect(await cite(w, ref)).toMatchObject({ kind: 'refused' })
  })

  it('a pass in the first segment goes out of date by a write in the next one, though its call has the same id', async () => {
    const w = threadWorld()
    w.decisions.answer(replying('fails'))
    await set(w, TESTED)
    w.calls('call_1', { runs: 'pnpm test', exit: 0 })
    w.handsOff()
    w.calls('call_1', { writes: 'src/app.ts' })
    await observe(w, 'exec-2')
    expect(w.record().state.status).toBe('active')
    expect(w.record().readings.criteria).toMatchObject({ A1: { value: 'stale' } })
  })

  it('a pass in the first segment that nothing was written after settles the goal in the next one', async () => {
    const w = threadWorld()
    await set(w, TESTED)
    w.calls('call_1', { runs: 'pnpm test', exit: 0 })
    w.handsOff()
    w.calls('call_1', { runs: 'ls' })
    await observe(w, 'exec-2')
    expect(w.record().state).toMatchObject({ status: 'settled', outcome: { kind: 'achieved' } })
  })

  it('what the agent said last is said in the current segment', async () => {
    const w = threadWorld()
    await set(w, NOTED)
    w.answers('写好了。')
    w.handsOff()
    const said = () => w.history.said(TENANT, SESSION, w.record().since)
    expect(await said()).toEqual({ kind: 'read', value: null })
    w.answers('都好了。')
    expect(await said()).toEqual({ kind: 'read', value: '都好了。' })
  })

  it('a batch handed out before the handoff comes back after it and counts, unless the next segment wrote', async () => {
    for (const [given, status] of [
      [{ runs: 'ls' }, 'settled'],
      [{ writes: 'game.js' }, 'active'],
    ] as const) {
      const w = threadWorld()
      await set(w, RERUN)
      w.calls('call_1', { writes: 'accept.js' })
      await observe(w, 'exec-1')
      const [batch] = w.examining.handed
      expect(batch).toMatchObject({ session: SESSION, request: 'examine/1/1/s1:call_1' })
      w.handsOff()
      w.runs()
      w.calls('call_1', given)
      w.ends()
      const request = String(batch?.request)
      value(await w.goals.reran(OWNER, { session: SESSION, request, results: PASSED }))
      expect(w.record().state.status).toBe(status)
    }
  })

  it('a batch that comes back between a handoff and the round that goes on is kept for that round to judge', async () => {
    const w = threadWorld()
    await set(w, RERUN)
    w.runs()
    w.calls('call_1', { writes: 'accept.js' })
    await observe(w, 'exec-1')
    const request = String(w.examining.handed[0]?.request)
    w.handsOff()
    value(await w.goals.reran(OWNER, { session: SESSION, request, results: PASSED }))
    expect(w.record().state.status).toBe('active')
    w.runs()
    await observe(w, 'exec-2')
    expect(w.record().state).toMatchObject({ status: 'settled', outcome: { kind: 'achieved' } })
  })
})

describe('a goal over a handoff', () => {
  const steps: readonly ((w: ThreadWorld) => unknown)[] = [
    w => set(w, NOTED),
    w => w.calls('call_1', { writes: 'other.md' }),
    async w => {
      const made = await w.history.calls(TENANT, SESSION, w.record().since)
      value(await cite(w, made.kind === 'read' ? (made.value[0]?.ref ?? '') : ''))
    },
    w => observe(w, 'exec-1'),
    w => command(w, 'pause'),
    w => observe(w, 'exec-2'),
    w => command(w, 'resume'),
    w => w.calls('call_2', { writes: 'CHANGELOG.md' }),
    w => observe(w, 'exec-3'),
    w => w.decisions.answer(replying('holds')),
    w => w.calls('call_3', { runs: 'ls' }),
    w => observe(w, 'exec-4'),
  ]
  /** What is left of the goal once these steps were taken, with a handoff before each step named; the calls without their segment. */
  async function left(handoffs: readonly number[]) {
    const w = threadWorld()
    w.decisions.answer(replying('fails'))
    w.runs()
    const before = w.reminded()
    for (const [at, step] of steps.entries()) {
      if (handoffs.includes(at)) {
        w.handsOff()
        w.runs()
      }
      await step(w)
    }
    const { since: _since, ...record } = w.record()
    const reminders = w.reminded() - before - 2 * handoffs.length
    return { reminders, record: JSON.parse(JSON.stringify(record).replaceAll(/s[1-9]:/gu, '')) }
  }

  it('stands as it would without one, wherever the work is handed on: every count, reading, revision and reminder', async () => {
    const without = await left([])
    expect(without.record.state).toMatchObject({
      status: 'settled',
      rounds: 2,
      outcome: { kind: 'achieved' },
    })
    for (const at of steps.keys()) expect(await left([at])).toEqual(without)
    expect(await left([1, 3, 7, 8])).toEqual(without)
  })

  it('a reminder whose answer was lost before the handoff arrives once', async () => {
    const w = threadWorld()
    w.decisions.answer(replying('fails'))
    await set(w, NOTED)
    w.runs()
    w.calls('call_1', { writes: 'other.md' })
    const before = w.reminded()
    w.state.loseNextAnswer = true
    const check = {
      session: SESSION,
      execution: 'exec-1',
      call: 'exec-1',
      candidate: 'complete',
    } as const
    expect(await w.goals.observe(AGENT, check)).toEqual({ kind: 'basis-unavailable' })
    expect(w.record().wake).toMatchObject({ kind: 'continue' })
    w.handsOff()
    await w.goals.reconcile(TENANT)
    expect(w.record().wake).toBeNull()
    expect(w.reminded() - before).toBe(1 + 2)
  })

  it('is told to the agent in the first round after it, and not in the one after that', async () => {
    const w = threadWorld()
    await set(w, NOTED)
    w.runs()
    expect(value(await w.goals.begun(AGENT, SESSION))).toBeNull()
    w.handsOff()
    w.runs()
    expect(value(await w.goals.begun(AGENT, SESSION))).toContain('Purpose: 写进 CHANGELOG')
    w.ends()
    w.runs()
    expect(value(await w.goals.begun(AGENT, SESSION))).toBeNull()
  })

  it('is confirmed with the words of the person, never with those of the handoff', async () => {
    const w = threadWorld()
    const spoken = w.says('写进 CHANGELOG')
    w.handsOff()
    w.handsOff()
    const propose = { session: SESSION, proposal: { kind: 'set', draft: NOTED } } as const
    const { digest, base } = value(await w.goals.propose(AGENT, propose))
    w.cards.answer({ card: 'c1', by: 'acc-1', byMember: true, confirmed: true, digest, base })
    const goal = value(await w.goals.confirm(AGENT, { ...propose, card: 'c1' }))
    expect(goal.history[0]).toMatchObject({ words: '写进 CHANGELOG', wordsAt: at(spoken) })
  })
})

describe('the implied goal of a session that drives itself', () => {
  function driving() {
    const w = threadWorld()
    w.state.drives = true
    w.decisions.answer(replying('fails'))
    return w
  }

  it('keeps the purpose and the rounds of the input it is about, however often the work is handed on', async () => {
    const w = driving()
    const opening = w.says('把改动说明写进 CHANGELOG')
    for (const segment of [1, 2, 3]) {
      if (segment > 1) w.handsOff()
      w.runs()
      w.calls('call_1', { writes: `${String(segment)}.md` })
      expect(await observe(w, `exec-${String(segment)}`)).toEqual({ kind: 'continue' })
    }
    expect(w.store.rows(TENANT)).toHaveLength(1)
    expect(w.record()).toMatchObject({
      body: { purpose: '把改动说明写进 CHANGELOG' },
      state: { status: 'active', revision: 1, rounds: 3 },
      since: at(opening),
    })
  })

  it('begins anew in a later round: that round is about another input', async () => {
    const w = driving()
    w.says('先写说明')
    w.runs()
    w.calls('call_1', { writes: 'a.md' })
    await observe(w, 'exec-1')
    w.handsOff()
    w.runs()
    w.ends()
    w.says('再改标题')
    w.runs()
    w.calls('call_1', { writes: 'b.md' })
    await observe(w, 'exec-2')
    expect(w.record()).toMatchObject({
      body: { purpose: '再改标题' },
      state: { revision: 2, rounds: 1 },
    })
  })
})
