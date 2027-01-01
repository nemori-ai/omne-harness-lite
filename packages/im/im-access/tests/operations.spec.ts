import type { Barred, ImRefusal } from '@omne-harness/im-contract'
import { describe, expect, it } from 'vitest'
import { AT, LI, SUBJECT, TENANT, WHERE, world } from './world.ts'

const ONE = { ...WHERE, exchange: 'e1' }
const CALLS = [
  ['read-accounts', WHERE],
  ['connect-platform', { ...WHERE, platform: 'slack', operation: 'op-1' }],
  ['list-exchanges', { ...WHERE, before: null }],
  ['read-exchange', { ...ONE, before: null }],
  ['take-over', ONE],
  ['hand-back', ONE],
] as const
const COMMITS = ['connect-platform', 'take-over', 'hand-back']
const DENIED = { outcome: 'denied' }
const UNAVAILABLE = { outcome: 'basis-unavailable' }
const LI_SHOWN = {
  id: 'e1',
  with: '小李',
  place: 'private',
  state: 'talking',
  why: null,
  answers: 'conversation',
  session: 's-1',
  waiting: false,
  lastAt: AT,
}

describe('who gets in', () => {
  it.each(CALLS)(
    '%s: a login that is not let in is denied, and nothing is asked',
    async (name, sample) => {
      const { script, asked, run } = world()
      script.entry = { kind: 'denied' }
      expect(await run(name, sample)).toEqual(DENIED)
      expect(asked).toEqual([])
    },
  )

  it.each(CALLS)(
    '%s: no basis while the entrance cannot tell or the register is away',
    async (name, sample) => {
      const { script, asked, run } = world()
      script.entry = { kind: 'basis-unavailable' }
      const first = await run(name, sample)
      script.entry = new Error('identity is down')
      const second = await run(name, sample)
      script.entry = { kind: 'admitted', subject: SUBJECT }
      script.mounted = false
      expect([first, second, await run(name, sample)]).toEqual([
        UNAVAILABLE,
        UNAVAILABLE,
        UNAVAILABLE,
      ])
      expect(asked).toEqual([])
    },
  )

  it.each(CALLS)(
    '%s: asks for that tenant, and what broke on the way is never a success',
    async (name, sample) => {
      const { script, asked, run } = world()
      script.broken = true
      expect(await run(name, sample)).toEqual(
        COMMITS.includes(name) ? { outcome: 'unknown' } : UNAVAILABLE,
      )
      expect(JSON.stringify(asked[0])).toContain('org_00000000000000000000000000')
    },
  )
})

describe('the accounts', () => {
  it('are shown with what is wrong with them, beside what a platform asks for', async () => {
    const { script, run } = world()
    const faults = [{ kind: 'key-refused', what: 'botToken' }] as const
    script.accounts = {
      kind: 'read',
      value: [
        {
          account: 'a',
          platform: 'slack',
          standing: { state: 'fault', faults, name: null, since: AT },
        },
        { account: 'b', platform: 'slack', standing: null },
      ],
    }
    expect(await run('read-accounts')).toEqual({
      outcome: 'succeeded',
      body: {
        accounts: [
          { account: 'a', platform: 'slack', state: 'fault', faults, name: null, since: AT },
          { account: 'b', platform: 'slack', state: null, faults: [], name: null, since: null },
        ],
        platforms: [
          {
            platform: 'slack',
            title: 'Slack',
            keys: [{ item: 'botToken', title: '机器人的钥匙', hint: 'xoxb-' }],
            steps: [{ says: '建一个应用', link: null }],
          },
        ],
      },
    })
    script.accounts = { kind: 'unavailable' }
    expect(await run('read-accounts')).toEqual(UNAVAILABLE)
  })

  it.each([
    [
      { kind: 'made', account: 'slack-1' },
      { outcome: 'succeeded', body: { account: 'slack-1' } },
    ],
    [{ kind: 'denied' }, DENIED],
    [{ kind: 'unavailable' }, UNAVAILABLE],
    [{ kind: 'unknown' }, { outcome: 'unknown' }],
  ] as const)('are made for the person who asks: %o', async (made, answer) => {
    const { script, asked, run } = world()
    script.made = made
    const [, sample] = CALLS[1]
    expect(await run('connect-platform', sample)).toEqual(answer)
    expect(asked).toMatchObject([
      ['make', { subject: SUBJECT, platform: 'slack', operation: 'op-1' }],
    ])
  })

  it('are not made of a platform nobody has brought', async () => {
    const { asked, run } = world()
    const sample = { ...WHERE, platform: 'other', operation: 'op-1' }
    expect(await run('connect-platform', sample)).toEqual({ outcome: 'not-found', body: {} })
    expect(asked).toEqual([])
  })
})

describe('the exchanges', () => {
  it('say who it is with, who answers, and whether words wait; and where the next page starts', async () => {
    const { script, asked, run } = world()
    const group = { id: 'C1', name: '华东运营', kind: 'group' } as const
    const reply = { kind: 'reply', session: null } as const
    script.page = {
      exchanges: [
        LI,
        {
          ...LI,
          id: 'e2',
          place: group,
          with: null,
          home: reply,
          state: 'stopped',
          why: 'too-many',
          heard: 2,
        },
        { ...LI, id: 'e3', home: null, state: 'taken', noted: true },
      ],
      before: 'next',
    }
    expect(await run('list-exchanges', { ...WHERE, before: 'here' })).toEqual({
      outcome: 'succeeded',
      body: {
        exchanges: [
          LI_SHOWN,
          {
            ...LI_SHOWN,
            id: 'e2',
            with: '华东运营',
            place: 'group',
            state: 'stopped',
            why: 'too-many',
            answers: 'assistant',
            session: null,
            waiting: true,
          },
          { ...LI_SHOWN, id: 'e3', state: 'taken', session: null, waiting: true },
        ],
        before: 'next',
      },
    })
    expect(asked).toEqual([['page', TENANT, 'here', 50]])
  })

  it('are read back from the platform, and are not empty where it cannot be asked', async () => {
    const { script, run } = world()
    const [, sample] = CALLS[3]
    const from = (kind: 'bot' | 'colleague', name: string) => ({ id: name, name, kind })
    const messages = [
      { id: '1', from: from('bot', '助理'), text: '问一下', at: AT },
      { id: '2', from: from('colleague', '小李'), text: '周五', at: AT },
    ]
    script.back = {
      kind: 'done',
      value: { exchange: LI, history: { kind: 'read', messages, more: '0' } },
    }
    expect(await run('read-exchange', sample)).toEqual({
      outcome: 'succeeded',
      body: {
        messages: [
          { id: '1', from: '助理', ours: true, text: '问一下', at: AT },
          { id: '2', from: '小李', ours: false, text: '周五', at: AT },
        ],
        before: '0',
      },
    })
    script.back = {
      kind: 'done',
      value: { exchange: LI, history: { kind: 'unavailable', reason: 'x' } },
    }
    expect(await run('read-exchange', sample)).toEqual(UNAVAILABLE)
    script.back = { kind: 'refused', reason: { kind: 'no-such-exchange', exchange: 'e1' } }
    expect(await run('read-exchange', sample)).toEqual({ outcome: 'not-found', body: {} })
    script.back = { kind: 'refused', reason: { kind: 'no-account' } }
    expect(await run('read-exchange', sample)).toEqual(UNAVAILABLE)
  })

  const barred = (why: Barred): ImRefusal => ({ kind: 'barred', why, exchange: LI })
  it.each([
    [barred('no-brief'), { outcome: 'conflict', body: { reason: 'no-brief' } }],
    [barred('cause-stands'), { outcome: 'conflict', body: { reason: 'cause-stands' } }],
    [barred('taken-over'), UNAVAILABLE],
    [
      { kind: 'no-such-exchange', exchange: 'e1' },
      { outcome: 'not-found', body: {} },
    ],
    [{ kind: 'no-account' }, UNAVAILABLE],
  ] as const)('are not moved where the register refuses: %o', async (reason, answer) => {
    const { script, run } = world()
    script.moved = { kind: 'refused', reason }
    expect([await run('take-over', ONE), await run('hand-back', ONE)]).toEqual([answer, answer])
  })

  it('are taken over and handed back, each by its own move', async () => {
    const { script, asked, run } = world()
    const shown = { outcome: 'succeeded', body: { exchange: LI_SHOWN } }
    expect([await run('take-over', ONE), await run('hand-back', ONE)]).toEqual([shown, shown])
    expect(asked).toEqual([
      ['take over', TENANT, 'e1'],
      ['hand back', TENANT, 'e1'],
    ])
    script.moved = { kind: 'unavailable' }
    expect(await run('take-over', ONE)).toEqual(UNAVAILABLE)
  })
})

it('tells at once, and at each change of the tenant, that there is something to read', async () => {
  const of = world()
  const opened = await of.observe()
  if (opened.outcome !== 'succeeded') throw new Error(opened.outcome)
  const { frames } = opened
  const changed = { done: false, value: { kind: 'changed' } }
  expect(await frames.next()).toEqual(changed)
  of.listeners.get(`${TENANT}/im`)?.changed()
  expect(await frames.next()).toEqual(changed)
  of.script.entry = { kind: 'denied' }
  of.listeners.get(`${TENANT}/im`)?.changed()
  expect(await frames.next()).toEqual({ done: true, value: 'denied' })
  of.script.entry = { kind: 'admitted', subject: SUBJECT }
  of.script.fed = false
  expect(await of.observe()).toEqual(UNAVAILABLE)
})
