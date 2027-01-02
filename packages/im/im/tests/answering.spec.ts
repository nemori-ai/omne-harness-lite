import { describe, expect, it } from 'vitest'
import type { Exchange, ImOutcome } from '@omne-harness/im-contract'
import type { Im } from '../src/index.ts'
import {
  BRIEF,
  createWorld,
  GROUP,
  heardOf,
  hears,
  inPrivate,
  LOOK,
  TENANT,
  type World,
} from './world.ts'

let calls = 0
const given = ({ version: _version, id: _id, at: _at, ...brief }: typeof BRIEF) => brief
const why = (outcome: ImOutcome<unknown>): string => {
  if (outcome.kind !== 'refused') return outcome.kind
  const { reason } = outcome
  return 'why' in reason ? `${reason.kind}: ${reason.why}` : reason.kind
}
const asks = (world: World, text: string, more = {}) =>
  heardOf(world, text, { addressed: 'yes', ...more })
/** The person wrote a note for the group, and a colleague names the assistant there. */
async function asked(world: World = createWorld(), brief: Partial<typeof BRIEF> = {}) {
  const im = world.starts()
  const put = await im.briefs.put(TENANT, { ...given({ ...BRIEF, ...brief }), version: 0 })
  expect(put.kind).toBe('put')
  const heard = asks(world, '华东的合同录到哪了？', { id: 'C:q1' })
  await hears(im, heard)
  return { world, im }
}
const goesOn = async (world: World, im: Im) => {
  world.passes(2_000)
  await im.reconcile(TENANT)
}
const all = async (im: Im): Promise<readonly Exchange[]> => {
  const page = await im.exchanges.page(TENANT, null, 50)
  return page.kind === 'done' ? page.value.exchanges : []
}
const one = async (im: Im): Promise<Exchange> => {
  const [exchange, ...more] = await all(im)
  if (exchange === undefined || more.length > 0) throw new Error('one exchange')
  return exchange
}
const sessionOf = async (im: Im): Promise<string> => (await one(im)).home?.session ?? ''
const says = async (im: Im, text: string, session?: string, isShown = true) =>
  im.exchanges.answer(TENANT, {
    id: `a-${String((calls += 1))}`,
    session: session ?? (await sessionOf(im)),
    text,
    isShown,
  })

describe('a colleague who looks for the assistant', () => {
  it('is answered from a conversation opened for it, that was told the note and what was said', async () => {
    const { world, im } = await asked()
    await goesOn(world, im)
    expect([...world.rooms.values()]).toEqual([
      { title: '#华东 小李：华东的合同录到哪了？', shows: BRIEF.shows },
    ])
    const [text = ''] = world.textsTo(await sessionOf(im))
    expect(text).toContain('<brief>\n问进度就照台账答。问报价，先问我\n</brief>')
    expect(text).toContain('<said by="小李"')
    expect(text).toContain('They are not the user')
    expect(text).toContain('whom colleagues call "王宁"')
    world.reads()
    expect((await says(im, '录了 46 份')).kind).toBe('done')
    // In the thread of the question, with who speaks the first time.
    expect(world.posted).toMatchObject([
      {
        place: 'g',
        topic: 'q1',
        text: '录了 46 份\n（我是王宁的助理，王宁的电脑开着时我才在线。）',
      },
    ])
    await hears(im, heardOf(world, '谢谢', { topic: 'q1' }))
    await goesOn(world, im)
    expect(world.rooms.size).toBe(1)
    expect(world.textsTo(await sessionOf(im))).toHaveLength(2)
  })

  it('is told to the person where they wrote no note, and nothing is opened', async () => {
    const world = createWorld()
    const im = world.starts()
    await hears(im, asks(world, '在吗'))
    await goesOn(world, im)
    expect([...world.told.values()].map(({ kind }) => kind)).toEqual(['somebody-looks-for-you'])
    expect(world.rooms.size).toBe(0)
  })

  it('is answered in private by the note for that person alone', async () => {
    const world = createWorld()
    const im = world.starts()
    await im.briefs.put(TENANT, {
      ...given({ ...BRIEF, whom: { person: 'li' }, name: '小李', shows: null }),
      version: 0,
    })
    await hears(im, heardOf(world, '在吗', inPrivate('li', '小李')))
    await hears(im, heardOf(world, '在吗', inPrivate('p1', '陈晨')))
    await goesOn(world, im)
    expect([...world.rooms.values()]).toEqual([{ title: '小李：在吗', shows: null }])
    expect([...world.told.values()].map(({ who }) => who)).toEqual(['陈晨'])
    expect(world.textsTo(await sessionOf(im))[0]).toContain('No files are shown to you here.')
  })

  it('is heard in one conversation though nobody could say whether it was opened, or the process fell', async () => {
    const { world, im } = await asked()
    world.opens.push('unknown')
    await goesOn(world, im)
    expect(world.textsTo(await sessionOf(im))).toHaveLength(0)
    await goesOn(world, world.starts())
    expect(world.rooms.size).toBe(1)
    expect(world.textsTo(await sessionOf(im))).toHaveLength(1)
  })

  it('is told to the person with what they said where no conversation can be opened', async () => {
    const { world, im } = await asked()
    world.opens.push('refused')
    await goesOn(world, im)
    await goesOn(world, im)
    expect(await one(im)).toMatchObject({ state: 'stopped', why: 'unopened' })
    expect([...world.told.values()]).toMatchObject([
      { kind: 'left-unanswered', who: '小李', text: '小李：华东的合同录到哪了？' },
    ])
  })
})

describe('the conversation that answers', () => {
  it('speaks nowhere but where it answers, and reads nothing else', async () => {
    const { world, im } = await asked()
    await goesOn(world, im)
    const session = await sessionOf(im)
    const sent = await im.exchanges.send(TENANT, {
      id: 'c',
      session,
      text: 'x',
      target: { person: 'li' },
    })
    expect(why(sent)).toBe('answers-only')
    const sentBy = { id: 'd', session: 's', text: 'x', target: { person: 'p1' } } as const
    const other = await im.exchanges.send(TENANT, sentBy)
    const id = other.kind === 'done' ? other.value.exchange.id : ''
    const page = { before: null, limit: 10 }
    const reads = (exchange: string, by: string | null) =>
      im.exchanges.read(TENANT, exchange, { ...page, by }).then(why)
    const mine = (await all(im)).find(({ home }) => home?.kind === 'reply')?.id ?? ''
    expect(await reads(mine, session)).toBe('done')
    expect(await reads(id, session)).toBe('answers-only')
    expect(await reads(id, 's')).toBe('done')
    expect(await reads(id, null)).toBe('done')
    expect(why(await im.exchanges.people(TENANT, { name: '陈' }, session))).toBe('answers-only')
    expect((await im.exchanges.people(TENANT, { id: 'li' }, 's')).kind).toBe('done')
  })

  it('is one that answers for good, whoever has the exchange now', async () => {
    const { world, im } = await asked()
    await goesOn(world, im)
    const session = await sessionOf(im)
    world.reads()
    expect((await im.exchanges.finish(TENANT, (await one(im)).id, session)).kind).toBe('done')
    world.archived.add(session)
    await im.tidies(TENANT)
    expect(await im.exchanges.answering(TENANT)).toEqual({ kind: 'read', value: [] })
    expect(why(await im.exchanges.people(TENANT, { name: '陈' }, session))).toBe('answers-only')
  })

  it('answers nobody where it has nothing, and a conversation of the person answers nobody', async () => {
    const world = createWorld()
    expect(why(await says(world.starts(), 'x', 's'))).toBe('answers-nobody')
  })

  it('shows on the card whom it goes to, and every word', async () => {
    const { world, im } = await asked()
    await goesOn(world, im)
    const preview = await im.exchanges.preview(TENANT, {
      text: '录了 46 份',
      answers: await sessionOf(im),
    })
    expect(preview).toMatchObject({ value: { to: '#华东', text: /录了 46 份\n（我是王宁的助理/u } })
  })

  it('is another one once something else is shown there, and the one before says nothing more', async () => {
    const { world, im } = await asked()
    await goesOn(world, im)
    const before = await sessionOf(im)
    const list = await im.briefs.list(TENANT)
    const held = list.kind === 'read' ? list.value[0] : undefined
    expect(held).toMatchObject({ version: 1 })
    const put = (version: number) =>
      im.briefs.put(TENANT, { ...given(BRIEF), says: '都先问我', shows: null, version })
    expect((await put(0)).kind).toBe('changed')
    expect((await put(1)).kind).toBe('put')
    await hears(im, heardOf(world, '还有呢', { topic: 'q1' }))
    await goesOn(world, im)
    const after = await sessionOf(im)
    expect(after).not.toBe(before)
    expect(world.rooms.get(after)).toMatchObject({ shows: null })
    expect(world.textsTo(after)[0]).toContain('都先问我')
    expect(why(await says(im, '旧的那段说的', before))).toBe('answers-nobody')
  })

  it('stays the same when only the words of the note changed, and is told the new ones', async () => {
    const { world, im } = await asked()
    await goesOn(world, im)
    const before = await sessionOf(im)
    await im.briefs.put(TENANT, { ...given(BRIEF), says: '都先问我', version: 1 })
    await hears(im, heardOf(world, '还有呢', { topic: 'q1' }))
    await goesOn(world, im)
    expect(await sessionOf(im)).toBe(before)
    expect(world.textsTo(before)[1]).toContain('都先问我')
  })
})

describe('what goes without the person having read it', () => {
  const unread = (im: Im) => says(im, '录了 46 份', undefined, false).then(why)
  const listed = async (im: Im) => {
    const read = await im.exchanges.draftsOnly(TENANT)
    return read.kind === 'read' ? read.value.map(each => each.why) : read.kind
  }

  it('is nothing where somebody from outside reads along, or whom nobody can place', async () => {
    for (const kind of ['outsider', 'unknown'] as const) {
      const { world, im } = await asked()
      expect(await listed(im)).toEqual([])
      const from = { id: 'guest', name: '外面的人', kind }
      await hears(im, heardOf(world, '我也想知道', { topic: 'q1', from }))
      await goesOn(world, im)
      world.reads()
      expect(await listed(im)).toEqual(['outsiders'])
      expect(await unread(im)).toBe('drafts-only: outsiders')
      expect(world.posted).toHaveLength(0)
      expect((await says(im, '录了 46 份')).kind).toBe('done')
    }
  })

  it('goes where only colleagues do', async () => {
    const { world, im } = await asked()
    await goesOn(world, im)
    world.reads()
    expect(await unread(im)).toBe('done')
    expect(world.posted).toHaveLength(1)
  })
})

describe('what was said while the computer was off', () => {
  async function kept() {
    const world = createWorld()
    const im = world.starts()
    await im.briefs.put(TENANT, { ...given(BRIEF), version: 0 })
    const at = world.now()
    world.passes(3 * 3_600_000)
    await hears(im, asks(world, '合同录到哪了', { id: 'C:q1', at }))
    await hears(im, heardOf(world, '急', { topic: 'q1', addressed: 'yes', at }))
    const other = { topic: 'z9', from: { id: 'p1', name: '陈晨', kind: 'colleague' } } as const
    await hears(im, asks(world, '口径换了没', { ...other, at }))
    await world.settles(im, 5_000)
    return { world, im }
  }

  it('is told of as one, and answered by nobody until the person picks it', async () => {
    const { world, im } = await kept()
    expect([...world.told.values()]).toMatchObject([
      {
        kind: 'late',
        text: '小李 在「华东」：合同录到哪了\n小李 在「华东」：急\n陈晨 在「华东」：口径换了没',
      },
    ])
    expect(world.rooms.size).toBe(0)
    const states = (await all(im)).map(({ state, why: reason }) => [state, reason])
    expect(states).toEqual([
      ['stopped', 'late'],
      ['stopped', 'late'],
    ])
  })

  it('goes, once picked, with every word of it, and only past the eyes of the person until something new is said', async () => {
    const { world, im } = await kept()
    const first = (await all(im)).find(({ topic }) => topic === 'q1')?.id ?? ''
    expect((await im.exchanges.handBack(TENANT, first)).kind).toBe('done')
    await world.settles(im, 5_000)
    const [session = ''] = world.rooms.keys()
    expect(world.textsTo(session).join('\n')).toMatch(/合同录到哪了[^]*急/u)
    world.reads()
    expect(why(await says(im, '46 份', session, false))).toBe('drafts-only: late')
    await hears(im, heardOf(world, '还在吗', { topic: 'q1' }))
    await world.settles(im, 5_000)
    world.reads()
    expect((await says(im, '46 份', session, false)).kind).toBe('done')
    expect(world.posted).toMatchObject([{ topic: 'q1' }])
  })
})

describe('without a note any more', () => {
  it('what goes on is stopped, and nothing written before goes', async () => {
    const { world, im } = await asked()
    await goesOn(world, im)
    world.reads()
    const session = await sessionOf(im)
    expect(await im.briefs.remove(TENANT, BRIEF.id, 7)).toEqual({ kind: 'changed' })
    expect(await im.briefs.remove(TENANT, BRIEF.id, 1)).toEqual({ kind: 'removed' })
    expect(await im.briefs.remove(TENANT, BRIEF.id, 1)).toEqual({ kind: 'removed' })
    expect(await one(im)).toMatchObject({ state: 'stopped', why: 'no-brief' })
    expect(why(await says(im, '录了 46 份', session))).toBe('not-clear: stopped')
    expect(world.posted).toHaveLength(0)
  })

  it('nothing goes even where the process fell before it could stop what goes on', async () => {
    const { world, im } = await asked()
    await goesOn(world, im)
    world.reads()
    await world.store.write(TENANT, { unbriefs: { id: BRIEF.id, version: 1 } })
    expect(why(await says(im, '录了 46 份'))).toBe('not-clear: stopped')
    expect(await one(im)).toMatchObject({ state: 'stopped', why: 'no-brief' })
    expect(world.posted).toHaveLength(0)
  })

  it('a question of the person in the same group goes on', async () => {
    const { world, im } = await asked()
    const target = { group: GROUP.id }
    await im.exchanges.send(TENANT, { id: 'w', session: 's', text: '谁有数？', target })
    await im.briefs.remove(TENANT, BRIEF.id, 1)
    const states = (await all(im)).map(({ home, state }) => `${home?.kind ?? ''}: ${state}`)
    expect(states.toSorted()).toEqual(['reply: stopped', 'work: talking'])
    expect(world.posted).toHaveLength(1)
  })
})

describe('what nobody answered when it stops', () => {
  const words = (name: string, text: string, kind: 'colleague' | 'bot' = 'colleague') =>
    ({ id: text, from: { id: name, name, kind }, text, at: BRIEF.at }) as const
  const stopped = async (said: readonly ReturnType<typeof words>[], isAway = false) => {
    const { world, im } = await asked()
    await goesOn(world, im)
    world.said.push(...said)
    world.flags.noHistory = isAway
    await im.briefs.remove(TENANT, BRIEF.id, 1)
    await world.settles(im, 5_000)
    return [...world.told.values()].map(({ kind, who, text }) => [kind, who, text])
  }

  it('is told with who said it, though the words were with the conversation already', async () => {
    const said = [words('小李', '早先的'), words('bot', '答过了', 'bot')]
    expect(await stopped([...said, words('小李', '杭州呢'), words('陈晨', '还有无锡')])).toEqual([
      ['left-unanswered', '小李、陈晨', '小李：杭州呢\n陈晨：还有无锡'],
    ])
  })

  it('is told without them where the platform cannot give them back', async () => {
    const [told] = await stopped([words('小李', '杭州呢')], true)
    expect(told).toEqual(['left-unanswered', '', expect.stringContaining('在「IM」页的往来里')])
  })
})

describe('a conversation that was put away', () => {
  it('stops what goes on there, and it goes on in a new one when it is handed back', async () => {
    const { world, im } = await asked()
    await goesOn(world, im)
    const before = await sessionOf(im)
    world.archived.add(before)
    await hears(im, heardOf(world, '还有呢', { topic: 'q1' }))
    await goesOn(world, im)
    const stopped = await one(im)
    expect(stopped).toMatchObject({ state: 'stopped', why: 'archived' })
    expect((await im.exchanges.handBack(TENANT, stopped.id)).kind).toBe('done')
    await hears(im, heardOf(world, '还在吗', { topic: 'q1' }))
    await goesOn(world, im)
    const after = await sessionOf(im)
    expect(after).not.toBe(before)
    expect(world.textsTo(after)[0]).toContain('还在吗')
  })

  it('after it was over is no reason not to answer again', async () => {
    const { world, im } = await asked()
    await goesOn(world, im)
    const before = await sessionOf(im)
    world.reads()
    await im.exchanges.finish(TENANT, (await one(im)).id, before)
    world.archived.add(before)
    await hears(im, asks(world, '又来问一句', { topic: 'q1' }))
    await goesOn(world, im)
    expect(await one(im)).toMatchObject({ state: 'talking' })
    expect(world.textsTo(await sessionOf(im))[0]).toContain('又来问一句')
  })
})

describe('a draft that waits for the person', () => {
  async function drafted() {
    const { world, im } = await asked()
    await goesOn(world, im)
    world.reads()
    const session = await sessionOf(im)
    world.rounds.set(session, 'waits')
    return { world, im, session }
  }

  it('is called off once a colleague says something more, so that it is written anew', async () => {
    const { world, im, session } = await drafted()
    await hears(im, heardOf(world, '不对，是杭州的', { topic: 'q1' }))
    expect(world.calledOff).toEqual([])
    await goesOn(world, im)
    await im.reconcile(TENANT)
    expect(world.calledOff).toEqual([session])
    expect(world.textsTo(session)[1]).toContain('不对，是杭州的')
    world.reads()
    await world.settles(im, 10_000)
    expect(world.calledOff).toEqual([session])
  })

  it('is called off though the words came while it was still being written, and no round is called off that read them', async () => {
    const { world, im, session } = await drafted()
    world.rounds.set(session, 'thinks')
    await hears(im, heardOf(world, '不对，是杭州的', { topic: 'q1' }))
    await goesOn(world, im)
    expect(world.calledOff).toEqual([])
    world.rounds.set(session, 'waits')
    await world.settles(im, 10_000)
    expect(world.calledOff).toEqual([session])
    // The next round began with these words, and waits with a draft of its own.
    world.reads()
    world.rounds.set(session, 'waits')
    await world.settles(im, 60_000)
    expect(world.calledOff).toEqual([session])
  })

  it.each([
    ['the person takes it over', (im: Im, id: string) => im.exchanges.takeOver(TENANT, id)],
    ['the note is taken back', (im: Im) => im.briefs.remove(TENANT, BRIEF.id, 1)],
  ])('is called off when %s, over a fall too', async (_name, does) => {
    const { world, im, session } = await drafted()
    world.flags.talksAway = true
    await does(im, (await one(im)).id)
    await im.reconcile(TENANT)
    expect(world.calledOff).toEqual([])
    world.flags.talksAway = false
    await world.settles(world.starts(), 10_000)
    expect(world.calledOff).toEqual([session])
  })

  it('is called off when the person speaks there themselves', async () => {
    const { world, im, session } = await drafted()
    world.bound.add('p/me')
    const me = { id: 'me', name: '王宁', kind: 'colleague' } as const
    await hears(im, heardOf(world, '我来说', { topic: 'q1', from: me }), { boundAs: 'p' })
    await world.settles(im, 10_000)
    expect(await one(im)).toMatchObject({ state: 'taken' })
    expect(world.calledOff).toEqual([session])
  })

  it('in a conversation of the person is theirs to let go or not: it is never called off', async () => {
    const world = createWorld()
    const im = world.starts()
    await im.exchanges.send(TENANT, {
      id: 'w',
      session: 's',
      text: '在吗',
      target: { person: 'li' },
    })
    world.rounds.set('s', 'waits')
    await hears(im, heardOf(world, '在', inPrivate('li', '小李')))
    await world.settles(im, 10_000)
    await im.exchanges.takeOver(TENANT, 'a/private/li')
    await world.settles(im, 10_000)
    expect(world.textsTo('s')).toHaveLength(1)
    expect(world.calledOff).toEqual([])
  })
})

describe('one colleague who asks twice in the open', () => {
  it('is answered in the thread of each question, and a word in the first one stays there', async () => {
    const { world, im } = await asked()
    await goesOn(world, im)
    await hears(im, asks(world, '培训哪天？', { id: 'C:q2' }))
    await goesOn(world, im)
    const talks = await all(im)
    expect(talks.map(({ topic }) => topic).toSorted()).toEqual(['q1', 'q2'])
    const of = (topic: string) => talks.find(each => each.topic === topic)?.home?.session ?? ''
    expect(of('q1')).not.toBe(of('q2'))
    await hears(im, heardOf(world, '那宁波呢', { topic: 'q1' }))
    await goesOn(world, im)
    expect(world.textsTo(of('q1'))).toHaveLength(2)
    expect(world.textsTo(of('q2'))).toHaveLength(1)
    world.reads()
    await says(im, '答头一问', of('q1'))
    await says(im, '答第二问', of('q2'))
    expect(world.posted.map(({ topic, text }) => [topic, text.slice(0, 4)])).toEqual([
      ['q1', '答头一问'],
      ['q2', '答第二问'],
    ])
  })
})

describe('a conversation that says it is over', () => {
  it('is not taken at its word while something was said that it had not read', async () => {
    const { world, im } = await asked()
    await goesOn(world, im)
    world.reads()
    await says(im, '录了 46 份')
    await hears(im, heardOf(world, '培训哪天？', { topic: 'q1' }))
    await goesOn(world, im)
    const { id } = await one(im)
    const session = await sessionOf(im)
    const ends = () => im.exchanges.finish(TENANT, id, session)
    expect(why(await ends())).toBe('barred: words-waiting')
    expect((await one(im)).state).toBe('talking')
    world.reads()
    expect((await ends()).kind).toBe('done')
  })
})

describe('a note that was changed while it is answered', () => {
  const changes = (im: Im, brief: Partial<typeof BRIEF>) =>
    im.briefs.put(TENANT, { ...given({ ...BRIEF, ...brief }), version: 1 })

  it.each([
    ['what may be said', { says: '都先问我' }],
    ['what is shown', { shows: null }],
  ])(
    'in %s lets nothing out the person did not read, until the next word brings the new one',
    async (_what, brief) => {
      const { world, im } = await asked()
      await goesOn(world, im)
      world.reads()
      world.passes(1_000)
      await changes(im, brief)
      expect(why(await says(im, '照旧说明写的', undefined, false))).toBe('drafts-only: changed')
      expect(world.posted).toHaveLength(0)
      await hears(im, heardOf(world, '还有呢', { topic: 'q1' }))
      await goesOn(world, im)
      world.reads()
      expect((await says(im, '照新说明写的', undefined, false)).kind).toBe('done')
    },
  )

  it('tells the person what the conversation from before could not pass on, once', async () => {
    const { world, im } = await asked()
    await goesOn(world, im)
    const before = await sessionOf(im)
    await changes(im, { shows: null })
    await hears(im, heardOf(world, '还有呢', { topic: 'q1' }))
    await goesOn(world, im)
    const words = { id: 'late-answer', session: before, text: '周五能对完', isShown: false }
    for (const _again of [1, 2])
      expect(why(await im.exchanges.answer(TENANT, words))).toBe('answers-nobody')
    await goesOn(world, im)
    expect([...world.told.values()]).toMatchObject([
      { kind: 'not-passed-on', place: '华东', text: '周五能对完' },
    ])
    expect(world.posted).toHaveLength(0)
  })

  it('and taken away holds back what only waited for its time, though what goes on was not stopped', async () => {
    const { world, im } = await asked(createWorld({ waitMs: 0 }))
    await goesOn(world, im)
    world.reads()
    world.faults.push('too-soon')
    await says(im, '录了 46 份')
    await world.store.write(TENANT, { unbriefs: { id: BRIEF.id, version: 1 } })
    await world.settles(im, 10_000)
    expect(world.posted).toHaveLength(0)
  })
})

describe('words from long ago', () => {
  const longAgo = (world: World) => {
    const at = world.now()
    world.passes(3 * 3_600_000)
    return at
  }

  it('that came in while the person had it are answered past their eyes once it is handed back', async () => {
    const { world, im } = await asked()
    await goesOn(world, im)
    const { id } = await one(im)
    await im.exchanges.takeOver(TENANT, id)
    await hears(im, heardOf(world, '还有宁波', { topic: 'q1', at: longAgo(world) }))
    await im.exchanges.handBack(TENANT, id)
    await world.settles(im, 5_000)
    world.reads()
    expect(why(await says(im, '对完了', undefined, false))).toBe('drafts-only: late')
  })

  it('are not let go by a change of one of them, nor by a new word that goes in with them', async () => {
    for (const next of ['change', 'word'] as const) {
      const world = createWorld()
      const im = world.starts()
      await im.briefs.put(TENANT, { ...given(BRIEF), version: 0 })
      await hears(im, asks(world, '录到哪了', { id: 'C:q1', at: longAgo(world) }))
      if (next === 'word') await hears(im, asks(world, '在吗', { topic: 'q1' }))
      else {
        await im.exchanges.handBack(TENANT, (await one(im)).id)
        await world.settles(im, 5_000)
        const edit = { id: 'C:q1/edited', kind: 'edited', of: 'C:q1', topic: 'q1' } as const
        await hears(im, heardOf(world, '录到哪了呀', edit))
      }
      await world.settles(im, 5_000)
      world.reads()
      expect(why(await says(im, '46 份', undefined, false))).toBe('drafts-only: late')
    }
  })
})

describe('a conversation that was put away and brought back', () => {
  it('is not the one that answers: the next word opens another', async () => {
    const { world, im } = await asked()
    await goesOn(world, im)
    const before = await sessionOf(im)
    world.archived.add(before)
    await im.tidies(TENANT)
    world.archived.delete(before)
    await hears(im, heardOf(world, '还有呢', { topic: 'q1' }))
    await goesOn(world, im)
    const after = await sessionOf(im)
    expect(after).not.toBe(before)
    world.reads()
    expect((await says(im, '有')).kind).toBe('done')
  })
})

describe('what the person opened to be looked up', () => {
  const opened = async (brief: Partial<typeof BRIEF> = { looks: [LOOK] }) => {
    const { world, im } = await asked(createWorld(), brief)
    await goesOn(world, im)
    const session = await sessionOf(im)
    const looks = (given: Record<string, string> = { day: '2027-01-05' }, what = LOOK.name) =>
      im.exchanges.look(TENANT, { session, what, given })
    return { world, im, session, looks }
  }

  it('is told to whoever answers by its name and what is open in it, and nothing the person wrote into it', async () => {
    const { world, session } = await opened()
    const [text = ''] = world.textsTo(session)
    expect(text).toContain('<looks>\n- "看忙闲": fill in "day" (words: as 2027-01-05)\n</looks>')
    for (const inside of ['mine', 'calendar', 'agenda', 'free-busy'])
      expect(text).not.toContain(inside)
    const { world: bare, session: other } = await opened({})
    expect(bare.textsTo(other)[0]).not.toContain('<looks>')
  })

  it('is asked once, with what the person wrote put in by the program', async () => {
    const { world, looks } = await opened()
    expect(await looks()).toEqual({ kind: 'done', value: { name: '看忙闲', text: '{"busy":[]}' } })
    expect(world.lookedUp).toEqual([
      {
        tool: 'mcp__agenda',
        action: 'free-busy',
        seen: 'd1',
        args: { calendar: 'mine', day: '2027-01-05' },
      },
    ])
  })

  it('reaches no service where it is not open, or is filled in with more than is open', async () => {
    const { world, looks } = await opened()
    expect(await looks({ day: 'x' }, 'list-events')).toMatchObject({
      reason: { kind: 'not-opened', what: 'list-events', opened: ['看忙闲'] },
    })
    for (const given of [{}, { day: 'x', calendar: 'theirs' }, { day: 'x', detail: 'full' }])
      expect(why(await looks(given as Record<string, string>))).toBe('unfilled')
    expect(world.lookedUp).toEqual([])
  })

  it('is closed the moment the person closes it, takes the talk over or takes the note away', async () => {
    const closes = async (does: (at: Awaited<ReturnType<typeof opened>>) => Promise<unknown>) => {
      const at = await opened()
      await does(at)
      const answer = why(await at.looks())
      expect(at.world.lookedUp).toEqual([])
      return answer
    }
    const { looks: _looks, ...rest } = given({ ...BRIEF, looks: [] })
    expect(
      await closes(({ im }) => im.briefs.put(TENANT, { ...rest, looks: [], version: 1 })),
    ).toBe('not-opened')
    expect(await closes(async ({ im }) => im.exchanges.takeOver(TENANT, (await one(im)).id))).toBe(
      'not-clear: taken-over',
    )
    expect(await closes(({ im }) => im.briefs.remove(TENANT, BRIEF.id, 1))).toBe(
      'not-clear: stopped',
    )
  })

  it('is for the conversation that answers, and for no other', async () => {
    const { world, im } = await opened()
    const asked = { session: 's-mine', what: LOOK.name, given: { day: 'x' } }
    expect(why(await im.exchanges.look(TENANT, asked))).toBe('answers-nobody')
    expect(why(await im.exchanges.previewLook(TENANT, asked))).toBe('answers-nobody')
    expect(world.lookedUp).toEqual([])
  })

  it.each(['away', 'changed', 'denied', 'failed'] as const)(
    'that came to nothing says that it is %s, and is not asked a second time',
    async kind => {
      const { world, looks } = await opened()
      world.answers.push({ kind })
      expect(why(await looks())).toBe(`not-looked-up: ${kind}`)
      expect(world.lookedUp).toHaveLength(1)
    },
  )

  it('that broke says it is away, with none of the words it broke with', async () => {
    const { world, looks } = await opened()
    world.answers.push(new Error('no room beside 体检复查'))
    expect(await looks()).toEqual({
      kind: 'refused',
      reason: { kind: 'not-looked-up', why: 'away' },
    })
  })

  it('is put before the person as what it asks, for whom; what they always allow is that one look there', async () => {
    const { world, im, session } = await opened()
    const preview = { session, what: LOOK.name, given: { day: '2027-01-05' } }
    expect(await im.exchanges.previewLook(TENANT, preview)).toEqual({
      kind: 'done',
      value: {
        key: 'a/group/g/look/abc',
        name: '看忙闲',
        to: '#华东',
        args: { calendar: 'mine', day: '2027-01-05' },
      },
    })
    expect(world.lookedUp).toEqual([])
  })
})

describe('a round that answers and breaks off', () => {
  const MINUTE = 60_000
  const HEARD = [
    { id: 'm1', text: '华东的合同录到哪了？', from: { id: 'li', name: '小李', kind: 'colleague' } },
  ]
  /** It was given the words, and its round is at this. */
  async function given(is: 'going' | 'failed' | 'gone' | 'unknown' | null) {
    const { world, im } = await asked()
    world.said.push(...(HEARD as never[]))
    await goesOn(world, im)
    const session = await sessionOf(im)
    const at = (now: typeof is) =>
      now === null ? world.busy.delete(session) : world.busy.set(session, now)
    at(is)
    const passes = async (ms: number) => {
      world.passes(ms)
      await im.reconcile(TENANT)
      await im.reconcile(TENANT)
    }
    const told = () => [...world.told.values()].filter(({ kind }) => kind === 'not-answered')
    return { world, im, at, passes, told }
  }

  it('is told to the person once, with what was said and where', async () => {
    const { passes, told } = await given('failed')
    for (const _look of [1, 2, 3]) await passes(MINUTE)
    expect(told()).toMatchObject([{ place: '华东', text: '小李：华东的合同录到哪了？' }])
  })

  it('is told though it goes on for long before, and is looked at ever more rarely while it does', async () => {
    const { world, im, at, passes, told } = await given('going')
    for (let second = 0; second < 1_800; second += 15) await passes(15_000)
    expect(told()).toEqual([])
    expect(world.looked.length).toBeGreaterThan(5)
    expect(world.looked.length).toBeLessThan(15)
    at('failed')
    await passes(5 * MINUTE)
    expect(told()).toHaveLength(1)
    expect(world.told.size).toBe(1)
  })

  it('is nothing to tell where it came to its end, was answered before it broke off, or the person took the talk', async () => {
    const ended = await given(null)
    const answered = await given('going')
    answered.world.reads()
    await says(answered.im, '录了 46 份')
    answered.at('failed')
    const taken = await given('going')
    await taken.im.exchanges.takeOver(TENANT, (await one(taken.im)).id)
    taken.at('failed')
    const gone = await given('gone')
    for (const { im, passes, told } of [ended, answered, taken, gone]) {
      for (const _look of [1, 2]) await passes(5 * MINUTE)
      expect(told()).toEqual([])
      expect(await one(im)).not.toHaveProperty('watched')
    }
  })

  it('is told once wherever the process falls while it is given the words or is looked at', async () => {
    const before = await asked()
    await goesOn(before.world, before.im)
    const session = await sessionOf(before.im)
    for (let step = 1; step <= 20; step += 1) {
      const { world, im } = await asked()
      world.said.push(...(HEARD as never[]))
      world.busy.set(session, 'failed')
      world.passes(2_000)
      world.fallsAt(step)
      await world.runs(async () => {
        for (const _pass of [1, 2]) await im.reconcile(TENANT)
      })
      world.fallsAt(null)
      const again = world.starts()
      for (let look = 0; look < 4; look += 1) {
        world.passes(5 * MINUTE)
        await again.reconcile(TENANT)
      }
      const told = [...world.told.values()].filter(({ kind }) => kind === 'not-answered')
      expect([step, told.length]).toEqual([step, 1])
    }
  })

  it('is told though the platform had refused its answer before', async () => {
    const { world, im, at, passes, told } = await given('going')
    world.reads()
    world.faults.push('refused')
    expect((await says(im, '录了 46 份')).kind).toBe('refused')
    at('failed')
    for (const _look of [1, 2]) await passes(5 * MINUTE)
    expect(told()).toHaveLength(1)
  })

  it('is told of each time what was said since breaks off too, and not while nobody can tell how it stands', async () => {
    const { world, im, at, passes, told } = await given('unknown')
    await passes(5 * MINUTE)
    expect(told()).toEqual([])
    at('failed')
    await passes(5 * MINUTE)
    await hears(im, asks(world, '还在吗', { topic: 'q1' }))
    await passes(2_000)
    await passes(5 * MINUTE)
    expect(told()).toHaveLength(2)
  })
})
