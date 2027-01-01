import type { WorkSnapshot } from '@omne-harness/session-contract'
import { describe, expect, it } from 'vitest'
import {
  answeredCalls,
  CITED_PAGE_LIMIT,
  continueText,
  goalInputSources,
  GOAL_SOURCES,
  resumeText,
  startText,
} from '../src/index.ts'
import {
  at,
  failure,
  LEGAL_TENANT,
  NOWHERE,
  opened,
  page,
  result,
  SESSION,
  TENANT,
  work,
  world,
} from './world.ts'

const wake = (change: object = {}) =>
  ({
    kind: 'start',
    request: 'start/1/1',
    session: SESSION,
    rendered: '## 目的\n做完',
    open: '',
    implied: false,
    left: 4,
    ...change,
  }) as const
const textOf = (input: { value: { message: unknown } }) =>
  (input.value.message as { blocks: { text: string }[] }).blocks[0]?.text

describe('the input sources of goals', () => {
  it('are four: three into the session of a goal and one into the session that examines for it; each taken from the system component of goals, each waking the session', () => {
    expect(goalInputSources('goal')).toEqual(
      ['goal.start', 'goal.resume', 'goal.continue', 'goal.examine'].map(name => ({
        name,
        label: expect.any(String),
        accepts: { subject: 'system', component: 'goal', screened: false },
        wake: 'always',
      })),
    )
    expect(new Set(goalInputSources('goal').map(source => source.label)).size).toBe(4)
  })
})

describe('the reminder that sends the agent on', () => {
  it('goes in through the source of going on, under the identity of its round, with the rows still open', async () => {
    const { sessions, accepted } = world()
    const open = '- [A1] 改动说明写进了 CHANGELOG：证据显示没做到（判定）'
    const sent = await sessions.wake(
      TENANT,
      wake({ kind: 'continue', request: 'continue/1/1/2', open }),
    )
    expect(sent).toBe('sent')
    const [input] = accepted
    if (input === undefined) throw new Error('nothing was accepted')
    expect(input.value.source).toBe(GOAL_SOURCES.continue)
    expect(textOf(input)).toBe(continueText(open, 4))
    expect(continueText(open, 4)).toContain(`Still open:\n${open}`)
    expect(continueText(open, 4)).toContain('not met yet')
    expect(continueText('', 4)).not.toContain('Still open')
    expect(continueText(open, 4)).toContain('if nothing changed, the goal stops there')
    expect(continueText(open, 4)).toContain('after 4 more checks that come no closer')
    expect(continueText(open, 1)).toContain('after 1 more check that comes no closer')
    expect(
      continueText(open, 4, 'Progress: criteria 1/2 holding (A1 — keep holding); round 1/50.'),
    ).toContain('Progress: criteria 1/2 holding (A1 — keep holding); round 1/50.')
    const again = world()
    await again.sessions.wake(TENANT, wake({ kind: 'continue', request: 'continue/1/1/2', open }))
    expect(again.accepted[0]?.value.input).toBe(input.value.input)
    await again.sessions.wake(TENANT, wake({ kind: 'continue', request: 'continue/1/1/3', open }))
    expect(again.accepted[1]?.value.input).not.toBe(input.value.input)
  })
})

describe('a reminder that goes into the round in progress', () => {
  const going = wake({ kind: 'continue', request: 'continue/1/1/2' })
  const active = (change: object = {}) => {
    const run = { kind: 'active', run: 'run-1', initial: [] }
    return {
      kind: 'read' as const,
      value: work({ run, pending: [], handed: [], ...change } as never),
    }
  }
  const inputOf = async () => {
    const w = world()
    await w.sessions.wake(TENANT, going)
    return w.accepted[0]?.value.input as string
  }

  it('is sent once the round holds it: accepted alone, it is still on its way and the round could go on without it', async () => {
    const input = await inputOf()
    const w = world()
    w.state.work = active({ pending: [input] })
    w.readsAfterWaits.push(
      active({ pending: [input] }),
      active({ pending: [input], handed: [input] }),
    )
    expect(await w.sessions.wake(TENANT, going)).toBe('sent')
    expect(w.waited).toHaveLength(2)
    expect(w.accepted).toHaveLength(1)
  })

  it('is sent at once when no round holds the session, when a round began with it, and when it was taken already', async () => {
    const input = await inputOf()
    const run = { kind: 'active', run: 'run-2', initial: [input] }
    for (const read of [
      { kind: 'read' as const, value: work({ pending: [input] } as never) },
      { kind: 'read' as const, value: null },
      active({ pending: [input], run }),
      active(),
    ]) {
      const w = world()
      w.state.work = read
      expect(await w.sessions.wake(TENANT, going)).toBe('sent')
      expect(w.waited).toEqual([])
    }
  })

  it('is not known to be sent when it does not arrive in time or the session cannot be read', async () => {
    const input = await inputOf()
    const never = world()
    never.state.work = active({ pending: [input] })
    expect(await never.sessions.wake(TENANT, going)).toBe('unknown')
    expect(never.waited.reduce((sum, ms) => sum + ms, 0)).toBeLessThanOrEqual(2_000)
    const unread = world()
    unread.state.work = { kind: 'unavailable' }
    expect(await unread.sessions.wake(TENANT, going)).toBe('unknown')
  })

  it('that begins a round of its own waits for none', async () => {
    const w = world()
    w.state.work = { kind: 'unavailable' }
    expect(await w.sessions.wake(TENANT, wake())).toBe('sent')
  })
})

describe('the facts of a session a goal stands on', () => {
  it('whether somebody attends it is what the session itself says; a session that never said is attended', async () => {
    const { sessions, state } = world()
    expect(await sessions.facts(TENANT, SESSION)).toEqual({
      kind: 'read',
      value: { attendance: 'attended', moment: at('41'), drive: null, where: null },
    })
    state.work = { kind: 'read', value: work({ attendance: 'unattended' }) }
    state.head = { kind: 'read', value: null }
    expect(await sessions.facts(TENANT, SESSION)).toEqual({
      kind: 'read',
      value: { attendance: 'unattended', moment: at(null), drive: null, where: null },
    })
  })
  it('a session that drives itself says which input opened its round; one that does not is never asked', async () => {
    const { sessions, state, opens } = world()
    await sessions.facts(TENANT, SESSION)
    expect(opens).toEqual([])
    state.drives = { kind: 'read', value: true }
    expect(await sessions.facts(TENANT, SESSION)).toMatchObject({ value: { drive: null } })
    expect(opens).toEqual([])
    state.work = { kind: 'read', value: work({ run: { kind: 'active', run: 'run-1' } } as never) }
    state.opened = { kind: 'read', value: { since: '37', text: '把改动说明写进 CHANGELOG' } }
    expect(await sessions.facts(TENANT, SESSION)).toEqual({
      kind: 'read',
      value: {
        attendance: 'attended',
        moment: at('41'),
        drive: { since: at('37'), text: '把改动说明写进 CHANGELOG' },
        where: null,
      },
    })
    expect(opens).toEqual(['run-1'])
    state.opened = { kind: 'unavailable' }
    expect(await sessions.facts(TENANT, SESSION)).toEqual({ kind: 'unavailable' })
    state.drives = { kind: 'unavailable' }
    expect(await sessions.facts(TENANT, SESSION)).toEqual({ kind: 'unavailable' })
  })
  it('a round that goes on with others that handed off is about the input of the first of them', async () => {
    const { sessions, state, opens } = world()
    state.drives = { kind: 'read', value: true }
    const run = { kind: 'active', run: 'run-3' }
    const goingOn = { input: 'goes-on', runs: ['run-1', 'run-2'] }
    state.work = { kind: 'read', value: work({ run, goingOn } as never) }
    await sessions.facts(TENANT, SESSION)
    expect(opens).toEqual(['run-1'])
  })
  it('a round is going while the work waits to go on with one that handed off, and not while another input waits', async () => {
    const { sessions, state } = world()
    const waits = { pending: ['goes-on'], creation: NOWHERE }
    state.work = { kind: 'read', value: work(waits as never) }
    expect(await sessions.running(TENANT, SESSION)).toEqual({ kind: 'read', value: false })
    const goingOn = { input: 'goes-on', runs: ['run-1'] }
    state.work = { kind: 'read', value: work({ ...waits, goingOn } as never) }
    expect(await sessions.running(TENANT, SESSION)).toEqual({ kind: 'read', value: true })
  })
  describe('what came after an execution', () => {
    const ran = (outcome: string, change: object = {}) => {
      const terminal = { run: 'run-2', outcome }
      const earlier = { run: 'run-1', execution: { execution: 'exec-1' }, terminal: {} }
      const last = { run: 'run-2', execution: { execution: 'exec-2' }, terminal }
      const run = { kind: 'terminal', terminal }
      return work({ run, executions: [earlier, last], ...change } as never)
    }
    const after = async (now: WorkSnapshot | null, failure: string | null = null) => {
      const { sessions, state } = world()
      state.work = { kind: 'read', value: now }
      state.failure = { kind: 'read', value: failure }
      const read = await sessions.after(TENANT, SESSION, 'exec-2')
      return read.kind === 'read' ? read.value : read
    }

    it('it is over, and how, once it was the last and nothing else is to come', async () => {
      expect(await after(ran('failed'), 'no-reply')).toEqual({ kind: 'over', outcome: 'failed' })
      expect(await after(ran('failed', { awaitingPerson: true, pending: ['in-1'] }))).toEqual({
        kind: 'over',
        outcome: 'failed',
      })
      expect(await after(ran('completed'))).toEqual({ kind: 'over', outcome: 'completed' })
    })

    it('says which failure it was when nothing but a person makes the next one go better', async () => {
      for (const kind of [
        'unit-paused',
        'cannot-fit',
        'handoffs-spent',
        'model-refused',
        'extension-stop',
      ])
        expect(await after(ran('failed'), kind)).toMatchObject({ broke: kind })
      for (const kind of ['no-reply', 'guard', 'node-failed', 'request-rejected', ''])
        expect(await after(ran('failed'), kind)).not.toHaveProperty('broke')
    })

    it('it is still ending while its round goes on', async () => {
      const run = { kind: 'active', run: 'run-2', initial: [] }
      expect(await after(ran('failed', { run }))).toEqual({ kind: 'ending' })
    })

    it('it has passed when another round began or is to begin, somebody stopped it, or the session takes no more', async () => {
      const next = { run: 'run-3', execution: { execution: 'exec-3' }, terminal: null }
      const last = { run: 'run-2', execution: { execution: 'exec-2' }, terminal: {} }
      for (const now of [
        ran('failed', { executions: [last, next] }),
        ran('failed', { pending: ['in-2'] }),
        ran('completed', { backgroundPlaceholders: ['c-1'] }),
        ran('cancelled'),
        ran('failed', { lifecycle: 'archived' }),
        ran('failed', { frozen: {} }),
        null,
      ])
        expect(await after(now)).toEqual({ kind: 'passed' })
    })

    it('is not guessed when the session or how its round ended cannot be read', async () => {
      const { sessions, state } = world()
      state.work = { kind: 'read', value: ran('failed') }
      state.failure = { kind: 'unavailable' }
      expect(await sessions.after(TENANT, SESSION, 'exec-2')).toEqual({ kind: 'unavailable' })
      state.work = { kind: 'unavailable' }
      expect(await sessions.after(TENANT, SESSION, 'exec-2')).toEqual({ kind: 'unavailable' })
      expect(await sessions.after('no-tenant', SESSION, 'exec-2')).toEqual({ kind: 'unavailable' })
    })
  })
  it('its last round broke off when it failed and nothing is to come after it: which one, and what only a person can mend', async () => {
    const { sessions, state } = world()
    const now = async (outcome: string, change: object = {}, failure = 'unit-paused') => {
      const terminal = { run: 'run-2', outcome }
      const executions = [{ run: 'run-2', execution: { execution: 'exec-2' }, terminal }]
      const run = { kind: 'terminal', terminal }
      state.work = { kind: 'read', value: work({ run, executions, ...change } as never) }
      state.failure = { kind: 'read', value: failure }
      return sessions.brokenRound(TENANT, SESSION)
    }
    const found = (value: object | null) => ({ kind: 'read', value })
    expect(await now('failed')).toEqual(found({ execution: 'exec-2', broke: 'unit-paused' }))
    expect(await now('failed', {}, 'no-reply')).toEqual(found({ execution: 'exec-2' }))
    for (const [outcome, change] of [
      ['completed', {}],
      ['cancelled', {}],
      ['failed', { pending: ['in-2'] }],
      ['failed', { run: { kind: 'active', run: 'run-3', initial: [] } }],
      ['failed', { lifecycle: 'archived' }],
      ['failed', { executions: [] }],
    ] as const)
      expect(await now(outcome, change)).toEqual(found(null))
    await now('failed')
    state.failure = { kind: 'unavailable' }
    expect(await sessions.brokenRound(TENANT, SESSION)).toEqual({ kind: 'unavailable' })
    state.work = { kind: 'unavailable' }
    expect(await sessions.brokenRound(TENANT, SESSION)).toEqual({ kind: 'unavailable' })
    state.work = { kind: 'read', value: null }
    expect(await sessions.brokenRound(TENANT, SESSION)).toEqual(found(null))
    expect(await sessions.brokenRound('no-tenant', SESSION)).toEqual(found(null))
  })
  it('its round is the first after a handoff only in a later segment, where its history says so', async () => {
    const { sessions, state } = world()
    state.begins = { kind: 'read', value: true }
    expect(await sessions.begins(TENANT, SESSION)).toEqual({ kind: 'read', value: false })
    state.work = { kind: 'read', value: work({ segment: { ordinal: 2, from: '40' } } as never) }
    expect(await sessions.begins(TENANT, SESSION)).toEqual({ kind: 'read', value: true })
    state.begins = { kind: 'unavailable' }
    expect(await sessions.begins(TENANT, SESSION)).toEqual({ kind: 'unavailable' })
    state.work = { kind: 'unavailable' }
    expect(await sessions.begins(TENANT, SESSION)).toEqual({ kind: 'unavailable' })
    expect(await sessions.begins('not-a-tenant', SESSION)).toEqual({ kind: 'unavailable' })
  })
  it('says where its work is, and whether a round is going; neither is guessed when it cannot be read', async () => {
    const { sessions, state } = world()
    state.where = { kind: 'read', value: '/work/snake' }
    expect(await sessions.facts(TENANT, SESSION)).toMatchObject({ value: { where: '/work/snake' } })
    state.where = { kind: 'unavailable' }
    expect(await sessions.facts(TENANT, SESSION)).toEqual({ kind: 'unavailable' })
    expect(await sessions.running(TENANT, SESSION)).toEqual({ kind: 'read', value: false })
    const run = { kind: 'active', run: 'run-1' } as never
    state.work = { kind: 'read', value: work({ run }) }
    expect(await sessions.running(TENANT, SESSION)).toEqual({ kind: 'read', value: true })
    state.work = { kind: 'read', value: null }
    expect(await sessions.running(TENANT, SESSION)).toEqual({ kind: 'read', value: false })
    state.work = { kind: 'unavailable' }
    expect(await sessions.running(TENANT, SESSION)).toEqual({ kind: 'unavailable' })
    expect(await sessions.running('not-a-tenant', SESSION)).toEqual({ kind: 'unavailable' })
  })
  it('what the person last said is what the history of the session holds of them, with its place; nothing said reads as null', async () => {
    const { sessions, state } = world()
    expect(await sessions.asked(TENANT, SESSION)).toEqual({ kind: 'read', value: null })
    state.asked = { kind: 'read', value: { at: '30', text: '/goal 把首页降下来' } }
    expect(await sessions.asked(TENANT, SESSION)).toEqual({
      kind: 'read',
      value: { at: at('30'), text: '/goal 把首页降下来' },
    })
    state.asked = { kind: 'unavailable' }
    expect(await sessions.asked(TENANT, SESSION)).toEqual({ kind: 'unavailable' })
    state.asked = new Error('down')
    expect(await sessions.asked(TENANT, SESSION)).toEqual({ kind: 'unavailable' })
    expect(await sessions.asked('not a tenant', SESSION)).toEqual({ kind: 'read', value: null })
  })
  it('a session this tenant has none of reads as null, and a text that names no tenant too', async () => {
    const { sessions, state } = world()
    state.work = { kind: 'read', value: null }
    expect(await sessions.facts(TENANT, SESSION)).toEqual({ kind: 'read', value: null })
    expect(await sessions.facts('not-a-tenant', SESSION)).toEqual({ kind: 'read', value: null })
  })
  it('a read that fails is unavailable, never an attended session', async () => {
    const { sessions, state } = world()
    state.work = { kind: 'unavailable' }
    expect(await sessions.facts(TENANT, SESSION)).toEqual({ kind: 'unavailable' })
    state.work = { kind: 'read', value: work() }
    state.head = { kind: 'unavailable' }
    expect(await sessions.facts(TENANT, SESSION)).toEqual({ kind: 'unavailable' })
  })
})

describe('the reminder a goal sends its session', () => {
  it('is a system reminder by the source of its kind, carrying the goal', async () => {
    const { sessions, accepted } = world()
    expect(await sessions.wake(TENANT, wake())).toBe('sent')
    expect(accepted).toHaveLength(1)
    expect(accepted[0]).toMatchObject({
      tenant: LEGAL_TENANT,
      session: SESSION,
      value: {
        kind: 'ordinary',
        source: GOAL_SOURCES.start,
        message: { role: 'system_reminder' },
        origin: { owner: '@omne-harness/goal-session' },
      },
    })
    expect(textOf(accepted[0]!)).toBe(startText('## 目的\n做完'))
    await sessions.wake(TENANT, wake({ kind: 'resume', request: 'resume/1/3' }))
    expect(accepted[1]?.value.source).toBe(GOAL_SOURCES.resume)
    expect(textOf(accepted[1]!)).toBe(resumeText('## 目的\n做完'))
  })

  it('the same request is the same input and the same operation; another request is another', async () => {
    const { sessions, accepted } = world()
    await sessions.wake(TENANT, wake())
    await sessions.wake(TENANT, wake())
    await sessions.wake(TENANT, wake({ request: 'start/2/1' }))
    await sessions.wake(TENANT, wake({ kind: 'resume' }))
    const ids = accepted.map(input => [input.operation, input.value.input, input.value.message.id])
    expect(ids[1]).toEqual(ids[0])
    for (const other of [ids[2], ids[3]])
      for (const index of [0, 1, 2]) expect(other?.[index]).not.toBe(ids[0]?.[index])
    expect(ids[0]?.[0]).toMatch(/^sop_/u)
  })

  it.each(['archived', 'frozen', 'denied', 'not-found'] as const)(
    'a session that answers %s is owed nothing',
    async kind => {
      const { sessions, state } = world()
      state.answer = failure(kind)
      expect(await sessions.wake(TENANT, wake())).toBe('refused')
    },
  )
  it.each(['commit-unknown', 'unavailable', 'quarantined'] as const)(
    'an answer of %s says nothing of whether it was taken: unknown',
    async kind => {
      const { sessions, state } = world()
      state.answer = failure(kind)
      expect(await sessions.wake(TENANT, wake())).toBe('unknown')
    },
  )
  it('a call that throws or answers unknown is unknown; a text that names no tenant is refused unsent', async () => {
    const { sessions, state, accepted } = world()
    state.answer = new Error('down')
    expect(await sessions.wake(TENANT, wake())).toBe('unknown')
    state.answer = 'unknown'
    expect(await sessions.wake(TENANT, wake())).toBe('unknown')
    expect(await sessions.wake('not-a-tenant', wake())).toBe('refused')
    expect(accepted).toHaveLength(2)
  })
})

describe('what the reminders say', () => {
  it('each says what stopping means under a goal, and carries the goal as rendered', () => {
    for (const text of [startText('BODY'), resumeText('BODY')]) {
      expect(text).toContain('Each time you are about to stop')
      expect(text.endsWith('BODY')).toBe(true)
    }
    expect(startText('BODY')).not.toBe(resumeText('BODY'))
  })
  it('the one that sends work on after it broke off is no verdict on it, and goes in as a resumption', async () => {
    const w = world()
    await w.sessions.wake(TENANT, wake({ kind: 'again', request: 'again/1/3', open: '- [A1]' }))
    const [sent] = w.accepted
    expect(sent?.value.source).toBe('goal.resume')
    const text = JSON.stringify(sent?.value.message)
    for (const part of ['broke off', 'no verdict', 'Still open', '- [A1]'])
      expect(text).toContain(part)
  })

  it('the one of an implied goal speaks of the input, not of a goal: there is none to show or to track', async () => {
    const { sessions, accepted } = world()
    const wake = {
      kind: 'continue',
      request: 'implied/continue/1/1/1',
      session: SESSION,
      rendered: '## 目的\n写说明',
      open: '- [A1] 这段输入要的事做完了：证据显示没做到（判定）',
      left: 9,
    } as const
    await sessions.wake(TENANT, { ...wake, implied: true })
    await sessions.wake(TENANT, { ...wake, request: 'continue/1/1/1', implied: false })
    const [implied, own] = accepted.map(input => JSON.stringify(input.value.message))
    expect(implied).toContain('what the input that opened this run asked for')
    expect(implied).toContain('[A1] 这段输入要的事做完了')
    expect(implied).not.toMatch(/goal|track/u)
    expect(implied).toContain('if nothing changed, this run ends there')
    expect(implied).toContain('after 9 more checks that come no closer')
    expect(own).toContain('the goal of this session is not met yet')
  })
})

describe('the tool calls an agent cites', () => {
  it('are the ones a tool result of the session answers after the goal was set', async () => {
    const { cited, state, asked, read } = world()
    state.pages = [page([result('call-1'), result('call-2')], null)]
    expect(await cited(TENANT, SESSION, ['call-2', 'call-9'], at('41'))).toEqual({
      kind: 'read',
      value: [{ given: 'call-2', ref: 's1:call-2' }],
    })
    expect(asked).toEqual([{ after: '41', cursor: null }])
    expect(read).toEqual([{ tenant: LEGAL_TENANT, session: SESSION }])
  })
  it('reads on page by page until every one is found or the history ends', async () => {
    const { cited, state, asked } = world()
    state.pages = [page([result('call-1')], 'p2'), page([result('call-2')], 'p3'), page([], null)]
    expect(await cited(TENANT, SESSION, ['call-1', 'call-2'], at('7'))).toEqual({
      kind: 'read',
      value: [
        { given: 'call-1', ref: 's1:call-1' },
        { given: 'call-2', ref: 's1:call-2' },
      ],
    })
    expect(asked).toEqual([
      { after: '7', cursor: null },
      { after: '7', cursor: 'p2' },
    ])
    const again = world()
    again.state.pages = [page([result('call-1')], 'p2'), page([], null)]
    expect(await again.cited(TENANT, SESSION, ['call-1', 'call-2'], at('7'))).toEqual({
      kind: 'read',
      value: [{ given: 'call-1', ref: 's1:call-1' }],
    })
  })
  it('looks from the newest back first: a call that just ran is found however long ago the goal was set', async () => {
    const { cited, state, asked, askedBack } = world()
    state.back = [page([result('call-9')], 'b2')]
    expect(await cited(TENANT, SESSION, ['call-9'], at('7'))).toEqual({
      kind: 'read',
      value: [{ given: 'call-9', ref: 's1:call-9' }],
    })
    expect([askedBack, asked]).toEqual([[null], []])
  })
  it('back from the newest it stops at the goal: a call before it is none, and nothing is read from the other end', async () => {
    const { cited, state, asked } = world()
    state.back = [page([result('call-1'), { id: '7' }, result('call-2')], 'b2')]
    expect(await cited(TENANT, SESSION, ['call-1', 'call-2'], at('7'))).toEqual({
      kind: 'read',
      value: [{ given: 'call-2', ref: 's1:call-2' }],
    })
    expect(asked).toEqual([])
  })
  it('a call further back than it reads from the newest is still found from where the goal was set', async () => {
    const { cited, state, asked, askedBack } = world()
    const far = Array.from({ length: CITED_PAGE_LIMIT - 1 }, () => page([], 'more'))
    state.back = [page([result('call-9')], 'more'), ...far]
    state.pages = [page([result('call-1')], 'p2')]
    expect(await cited(TENANT, SESSION, ['call-1', 'call-9'], at('7'))).toEqual({
      kind: 'read',
      value: [
        { given: 'call-1', ref: 's1:call-1' },
        { given: 'call-9', ref: 's1:call-9' },
      ],
    })
    expect([askedBack.length, asked.length]).toEqual([CITED_PAGE_LIMIT, 1])
  })
  it('an id alone means a call of the current segment; an earlier one is meant by its full name', async () => {
    const { cited, state, asked } = world()
    state.work = { kind: 'read', value: work({ segment: { ordinal: 2, from: '40' } } as never) }
    state.pages = [
      page([result('call-1'), result('call-2'), opened(2)], 'p2'),
      page([result('call-1')], 'p3', 2),
    ]
    expect(await cited(TENANT, SESSION, ['call-1', 's1:call-2'], at('7'))).toEqual({
      kind: 'read',
      value: [
        { given: 'call-1', ref: 's2:call-1' },
        { given: 's1:call-2', ref: 's1:call-2' },
      ],
    })
    expect(asked).toHaveLength(2)
    const lost = world()
    lost.state.work = state.work
    lost.state.pages = [page([result('call-2'), opened(2)])]
    expect(await lost.cited(TENANT, SESSION, ['call-2'], at('7'))).toEqual({
      kind: 'read',
      value: [],
    })
  })
  it('a goal set before the session had any entry is checked from the beginning of its history', async () => {
    const { cited, state, asked } = world()
    state.pages = [page([result('call-1')], null)]
    expect(await cited(TENANT, SESSION, ['call-1'], at(null))).toEqual({
      kind: 'read',
      value: [{ given: 'call-1', ref: 's1:call-1' }],
    })
    expect(asked).toEqual([{ after: null, cursor: null }])
  })
  it('asks nothing when nothing is cited, and finds nothing for a text that names no tenant', async () => {
    const { cited, asked } = world()
    expect(await cited(TENANT, SESSION, [], at('41'))).toEqual({ kind: 'read', value: [] })
    expect(await cited('not-a-tenant', SESSION, ['call-1'], at('41'))).toEqual({
      kind: 'read',
      value: [],
    })
    expect(asked).toEqual([])
  })
  it('a page that cannot be read, or a history longer than it reads, is no basis: never a missing call', async () => {
    const broken = world()
    broken.state.pages = [page([result('call-1')], 'p2'), { kind: 'unavailable' }]
    expect(await broken.cited(TENANT, SESSION, ['call-1', 'call-2'], at('41'))).toEqual({
      kind: 'unavailable',
    })
    const thrown = world()
    thrown.breakHistory()
    expect(await thrown.cited(TENANT, SESSION, ['call-1'], at('41'))).toEqual({
      kind: 'unavailable',
    })
    const endless = world()
    endless.state.pages = Array.from({ length: CITED_PAGE_LIMIT + 1 }, () => page([], 'more'))
    expect(await endless.cited(TENANT, SESSION, ['call-1'], at('41'))).toEqual({
      kind: 'unavailable',
    })
    expect(endless.asked).toHaveLength(CITED_PAGE_LIMIT)
  })
  it('only a tool result names a call: other blocks and other shapes name none', () => {
    const odd = [
      { payload: { message: { blocks: [{ kind: 'tool_call', callId: 'call-1' }] } } },
      { payload: { message: { blocks: [{ kind: 'tool_result', callId: 5 }] } } },
      { payload: {} },
      null,
      result('call-3'),
    ]
    expect(answeredCalls(odd)).toEqual(['call-3'])
  })
})
