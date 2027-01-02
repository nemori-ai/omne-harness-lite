import type { Barred, Brief, ImRefusal, Look } from '@omne-harness/im-contract'
import { describe, expect, it } from 'vitest'
import { AGENDA, AT, BRIEF, LI, SUBJECT, TENANT, WHERE, world } from './world.ts'

const ONE = { ...WHERE, exchange: 'e1' }
const WRITTEN = {
  ...WHERE,
  account: 'slack-1',
  kind: 'group',
  whom: 'C1',
  name: 'huadong',
  says: ' 问进度照台账答 ',
  workspace: 'wsp_1',
  instance: 'wsi_1',
  version: null,
} as const
const CALLS = [
  ['read-accounts', WHERE],
  ['connect-platform', { ...WHERE, platform: 'slack', operation: 'op-1' }],
  ['list-exchanges', { ...WHERE, before: null }],
  ['read-exchange', { ...ONE, before: null }],
  ['take-over', ONE],
  ['hand-back', ONE],
  ['read-briefs', WHERE],
  ['write-brief', WRITTEN],
  ['remove-brief', { ...WHERE, id: BRIEF.id, version: '2' }],
  ['find-whom', { ...WHERE, name: '华东' }],
  ['read-services', WHERE],
] as const
const COMMITS = ['connect-platform', 'take-over', 'hand-back', 'write-brief', 'remove-brief']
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
    script.hearsUnaddressed = false
    expect(await run('read-accounts')).toMatchObject({ body: { platforms: [{ deaf: true }] } })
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

describe('who is answered in the name of the person', () => {
  const linked = { account: 'slack-1', platform: 'slack', standing: null }
  const own = () => {
    const made = world()
    made.script.accounts = { kind: 'read', value: [linked] }
    return made
  }
  const SHOWN = {
    id: BRIEF.id,
    account: 'slack-1',
    kind: 'group',
    whom: 'C1',
    name: 'huadong',
    says: BRIEF.says,
    workspace: 'wsp_1',
    instance: 'wsi_1',
    target: 'slack-1/group/C1',
    version: '2',
    looks: [],
  }

  it('is read as it was written, a group and a colleague in private alike', async () => {
    const { script, run } = own()
    const li = { ...BRIEF, id: 'p', whom: { person: 'U1' }, name: '小李', shows: null }
    script.briefs = { kind: 'read', value: [BRIEF, li] }
    expect(await run('read-briefs')).toEqual({
      outcome: 'succeeded',
      body: {
        briefs: [
          SHOWN,
          {
            ...SHOWN,
            id: 'p',
            kind: 'private',
            whom: 'U1',
            target: 'slack-1/person/U1',
            name: '小李',
            workspace: null,
            instance: null,
          },
        ],
        most: 2_000,
        model: 'openai/gpt-5',
      },
    })
    const there = { ...BRIEF, shows: { ...BRIEF.shows!, madeThere: true } } as const
    script.briefs = { kind: 'read', value: [there] }
    expect(await run('read-briefs')).toMatchObject({ body: { briefs: [{ madeThere: true }] } })
    for (const goesTo of [null, new Error('no reading')]) {
      script.goesTo = goesTo
      expect(await run('read-briefs')).toMatchObject({ body: { model: null } })
    }
    script.briefs = { kind: 'unavailable' }
    expect(await run('read-briefs')).toEqual(UNAVAILABLE)
  })

  it('is written for the person who asks, who may open what they show', async () => {
    const { asked, run } = own()
    expect(await run('write-brief', WRITTEN)).toEqual({
      outcome: 'succeeded',
      body: { brief: SHOWN },
    })
    expect(asked.slice(1)).toEqual([
      ['may show', SUBJECT, 'wsp_1', 'wsi_1'],
      ['briefs', TENANT],
      [
        'put',
        TENANT,
        {
          account: 'slack-1',
          whom: { group: 'C1' },
          name: 'huadong',
          says: '问进度照台账答',
          shows: BRIEF.shows,
          looks: [],
          version: 0,
        },
      ],
    ])
    asked.length = 0
    await run('write-brief', { ...WRITTEN, madeThere: true })
    expect(asked.at(-1)).toMatchObject(['put', TENANT, { shows: { madeThere: true } }])
    asked.length = 0
    await run('write-brief', {
      ...WRITTEN,
      kind: 'private',
      whom: 'U1',
      workspace: null,
      instance: null,
      version: '2',
    })
    expect(asked.slice(2)).toMatchObject([
      ['put', TENANT, { whom: { person: 'U1' }, shows: null, version: 2 }],
    ])
  })

  it.each([
    ['empty', { says: '  ' }, {}],
    ['too-long', { says: '长'.repeat(2_001) }, {}],
    ['no-account', { account: 'other' }, {}],
    ['no-workspace', {}, { mayShow: { kind: 'may-not' } }],
    ['changed', {}, { put: { kind: 'changed' } }],
  ])('is not written where it is %s', async (reason, more, scripted) => {
    const { script, asked, run } = own()
    Object.assign(script, scripted)
    expect(await run('write-brief', { ...WRITTEN, ...more })).toEqual({
      outcome: 'conflict',
      body: { reason },
    })
    expect(asked.filter(([what]: any) => what === 'put')).toHaveLength(reason === 'changed' ? 1 : 0)
  })

  it('is not written while what it rests on cannot be read', async () => {
    for (const scripted of [
      { accounts: { kind: 'unavailable' } },
      { mayShow: { kind: 'unavailable' } },
      { put: { kind: 'unavailable' } },
      { briefs: { kind: 'unavailable' } },
    ]) {
      const { script, run } = own()
      Object.assign(script, scripted)
      expect(await run('write-brief', WRITTEN)).toEqual(UNAVAILABLE)
    }
  })

  describe('and what may be looked up for them', () => {
    const LOOK = {
      name: '看忙闲',
      tool: 'mcp__agenda',
      action: 'free-busy',
      seen: 'd1',
      fixed: [{ field: 'calendar', value: '"mine"' }],
      asks: ['day'],
    }
    const put = (asked: unknown[]) =>
      (asked.find(([what]: any) => what === 'put') as [string, string, Pick<Brief, 'looks'>])?.[2]
    async function opens(looks: readonly object[], before: readonly Look[] = []) {
      const made = own()
      made.script.briefs = { kind: 'read', value: [{ ...BRIEF, looks: before }] }
      const answer = await made.run('write-brief', { ...WRITTEN, looks })
      return { ...made, answer, looks: put(made.asked)?.looks }
    }

    it('is kept with what the service says of each place that is left open', async () => {
      const { looks } = await opens([LOOK])
      expect(looks).toEqual([
        {
          name: '看忙闲',
          id: expect.stringMatching(/^[0-9a-f]{24}$/u),
          tool: 'mcp__agenda',
          action: 'free-busy',
          seen: 'd1',
          fixed: { calendar: 'mine' },
          asks: [{ field: 'day', says: 'as 2027-01-05', type: 'text', needed: true }],
        },
      ])
    })

    it('is another one with another word written in or another place left open, and the same one under another name', async () => {
      const idOf = async (more: object) => (await opens([{ ...LOOK, ...more }])).looks?.[0]?.id
      const id = await idOf({})
      expect(await idOf({ name: '哪几点有空' })).toBe(id)
      const theirs = [{ field: 'calendar', value: '"theirs"' }]
      const all = [{ field: 'day', value: '"x"' }, ...LOOK.fixed]
      const others = [await idOf({ fixed: theirs }), await idOf({ fixed: all, asks: [] })]
      expect(new Set([id, ...others]).size).toBe(3)
    })

    it.each([
      ['no-service', { tool: 'mcp__other' }],
      ['no-service', { action: 'list-events' }],
      ['changed', { seen: 'd0' }],
      ['not-whole', { asks: [] }],
      ['not-whole', { asks: ['day', 'calendar'] }],
      ['not-whole', { fixed: [{ field: 'calendar', value: 'mine' }] }],
      ['not-whole', { fixed: [...LOOK.fixed, ...LOOK.fixed] }],
      ['no-name', { name: '  ' }],
      ['no-name', { name: '长'.repeat(41) }],
    ])('is not opened where it is %s: %j', async (why, more) => {
      const { answer, looks } = await opens([{ ...LOOK, ...more }])
      const name = 'name' in more ? String(more.name).trim() : LOOK.name
      expect(answer).toEqual({
        outcome: 'conflict',
        body: { reason: 'changed', look: { name, why } },
      })
      expect(looks).toBeUndefined()
    })

    it('has eight at most, each with a name of its own', async () => {
      const many = (count: number) =>
        Array.from({ length: count }, (_each, at) => ({ ...LOOK, name: `看${String(at)}` }))
      expect((await opens(many(8))).looks).toHaveLength(8)
      expect((await opens(many(9))).answer).toMatchObject({ body: { look: { why: 'too-many' } } })
      expect((await opens([LOOK, LOOK])).answer).toMatchObject({
        body: { look: { why: 'no-name' } },
      })
    })

    it('stays as it was where the rest of the note is written while the service is away, and is dropped only where that is said', async () => {
      const { looks: before = [] } = await opens([LOOK])
      const again = async (looks: readonly object[] | undefined) => {
        const made = own()
        made.script.briefs = { kind: 'read', value: [{ ...BRIEF, looks: before }] }
        made.script.services = { kind: 'unavailable' }
        const answer = await made.run('write-brief', { ...WRITTEN, ...(looks && { looks }) })
        return { answer, looks: put(made.asked)?.looks }
      }
      expect((await again(undefined)).looks).toEqual(before)
      expect((await again([{ ...LOOK, name: '哪几点有空' }])).looks).toEqual([
        { ...before[0], name: '哪几点有空' },
      ])
      expect((await again([])).looks).toEqual([])
      expect((await again([{ ...LOOK, seen: 'd2' }])).answer).toEqual(UNAVAILABLE)
    })

    it('is shown as the person wrote it, with where always looking is kept', async () => {
      const { looks = [] } = await opens([LOOK])
      const { script, run } = own()
      script.briefs = { kind: 'read', value: [{ ...BRIEF, looks }] }
      expect(await run('read-briefs')).toMatchObject({
        body: {
          briefs: [{ looks: [{ ...LOOK, target: `slack-1/group/C1/look/${looks[0]!.id}` }] }],
        },
      })
    })

    it('can be picked from what the services say they do', async () => {
      const { script, asked, run } = own()
      expect(await run('read-services')).toEqual({
        outcome: 'succeeded',
        body: { services: [AGENDA] },
      })
      expect(asked).toEqual([['services', TENANT]])
      for (const services of [{ kind: 'unavailable' } as const, new Error('gone')]) {
        script.services = services
        expect(await run('read-services')).toEqual(UNAVAILABLE)
      }
    })
  })

  it('is taken back at the version the person saw', async () => {
    const { script, asked, run } = own()
    const one = { ...WHERE, id: BRIEF.id, version: '2' }
    expect(await run('remove-brief', one)).toEqual({ outcome: 'succeeded', body: {} })
    expect(asked).toEqual([['remove', TENANT, BRIEF.id, 2]])
    script.removed = { kind: 'changed' }
    expect(await run('remove-brief', one)).toEqual({
      outcome: 'conflict',
      body: { reason: 'changed' },
    })
    script.removed = { kind: 'unavailable' }
    expect(await run('remove-brief', one)).toEqual(UNAVAILABLE)
  })

  it('may be a group or a colleague the platform knows by that name', async () => {
    const { script, asked, run } = own()
    const people = [{ id: 'U1', name: '小李', title: '仓库', outside: false }]
    const groups = [{ id: 'C1', name: 'huadong', kind: 'group', outside: true }] as const
    script.found = { kind: 'done', value: { kind: 'read', people, groups } }
    expect(await run('find-whom', { ...WHERE, name: '华东' })).toEqual({
      outcome: 'succeeded',
      body: {
        found: [
          { kind: 'group', id: 'C1', name: 'huadong', title: null, outside: true },
          { kind: 'private', id: 'U1', name: '小李', title: '仓库', outside: false },
        ],
      },
    })
    expect(asked).toEqual([['people', TENANT, { name: '华东' }, null]])
    script.found = { kind: 'refused', reason: { kind: 'no-account' } }
    expect(await run('find-whom', { ...WHERE, name: '华东' })).toEqual(UNAVAILABLE)
  })
})
