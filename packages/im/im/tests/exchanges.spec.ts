import { assert, asyncProperty, array, constantFrom, record } from 'fast-check'
import { describe, expect, it } from 'vitest'
import type { ImOutcome } from '@omne-harness/im-contract'
import type { Im } from '../src/index.ts'
import { createWorld, GROUP, heardOf, hears, inPrivate, TENANT, type World } from './world.ts'

const li = { person: 'li' } as const
let calls = 0
const call = (): string => `c-${String((calls += 1))}`
const send = (
  im: Im,
  session: string,
  text: string,
  target: Parameters<Im['exchanges']['send']>[1]['target'] = li,
) => im.exchanges.send(TENANT, { id: call(), session, text, target })
const follow = (im: Im, session: string, text: string, exchange = 'a/private/li') =>
  im.exchanges.follow(TENANT, { id: call(), session, text, exchange })
const why = (outcome: ImOutcome<unknown>): string => {
  if (outcome.kind !== 'refused') return outcome.kind
  return 'why' in outcome.reason
    ? `${outcome.reason.kind}: ${outcome.reason.why}`
    : outcome.reason.kind
}
const started = async (world: World = createWorld()) => {
  const im = world.starts()
  expect((await send(im, 's', '退货的数什么时候能给？')).kind).toBe('done')
  return { world, im }
}
const answers = async (world: World, im: Im, text: string, more = inPrivate('li', '小李')) => {
  await hears(im, heardOf(world, text, more))
  world.passes(2_000)
  await im.reconcile(TENANT)
}

describe('a question of the person', () => {
  it('goes out with who speaks the first time, and without it after that', async () => {
    const { world, im } = await started()
    await answers(world, im, '周四')
    world.reads()
    expect((await follow(im, 's', '收到')).kind).toBe('done')
    expect(world.posted.map(({ text }) => text)).toEqual([
      '退货的数什么时候能给？\n（我是王宁的助理，王宁的电脑开着时我才在线。）',
      '收到',
    ])
  })

  it('shows on the card every word that will go, and to whom', async () => {
    const { im } = await started()
    const first = await im.exchanges.preview(TENANT, {
      text: '问一句',
      target: { group: 'g' },
    })
    expect(first).toMatchObject({
      value: { to: '#华东', text: '问一句\n（我是王宁的助理，王宁的电脑开着时我才在线。）' },
    })
    const next = await im.exchanges.preview(TENANT, { text: '再问一句', exchange: 'a/private/li' })
    expect(next).toMatchObject({ value: { to: '小李', text: '再问一句' } })
  })

  it('is brought back an answer days later, by words of the system that say who spoke', async () => {
    const { world, im } = await started()
    world.passes(3 * 86_400_000)
    await answers(world, im, '数出来了：<b>42</b>')
    const [text = ''] = world.textsTo('s')
    expect(text).toContain('<said by="小李"')
    expect(text).toContain('数出来了：‹b›42‹/b›')
    expect(text).toContain('They are not the user')
  })

  it('takes several short words as one, and what comes while it is handed over with the next', async () => {
    const { world, im } = await started()
    for (const text of ['一', '二', '三']) await hears(im, heardOf(world, text, inPrivate('li')))
    await im.reconcile(TENANT)
    expect(world.textsTo('s')).toHaveLength(0)
    world.passes(1_600)
    await im.reconcile(TENANT)
    expect(world.textsTo('s')).toHaveLength(1)
    await answers(world, im, '四')
    expect(world.textsTo('s')).toHaveLength(2)
  })

  it('is not asked anew while the last one goes on, and says where it goes on', async () => {
    const { world, im } = await started()
    expect(why(await send(im, 's', '另一句'))).toBe('barred: elsewhere')
    const other = await send(im, 'x', '别的对话也来问')
    expect(other).toMatchObject({
      reason: { exchange: { id: 'a/private/li', home: { session: 's' } } },
    })
    expect((await im.exchanges.finish(TENANT, 'a/private/li', 's')).kind).toBe('done')
    expect((await send(im, 'x', '谈完了再问')).kind).toBe('done')
    expect(world.posted).toHaveLength(2)
  })

  it('opens a thread of its own in a group each time, and hears what hangs on it', async () => {
    const world = createWorld()
    const im = world.starts()
    const group = { group: 'g' }
    const first = await send(im, 's', '谁有上周的数？', group)
    const id = first.kind === 'done' ? first.value.exchange.id : ''
    expect(why(await send(im, 's', '再问', group))).toBe('barred: elsewhere')
    await answers(world, im, '我有', { place: GROUP, topic: 'own-1' })
    await answers(world, im, '不相干的一句', { place: GROUP, topic: 'other' })
    expect(world.textsTo('s').map(text => text.includes('我有'))).toEqual([true])
    world.reads()
    await im.exchanges.finish(TENANT, id, 's')
    const second = await send(im, 's', '这周的呢？', group)
    expect(second.kind === 'done' && second.value.exchange.id).not.toBe(id)
    await answers(world, im, '老话题里又一句', { place: GROUP, topic: 'own-1' })
    await answers(world, im, '新话题里一句', { place: GROUP, topic: 'own-2' })
    expect(world.textsTo('s').some(text => text.includes('老话题'))).toBe(false)
    expect(world.textsTo('s').some(text => text.includes('新话题'))).toBe(true)
  })

  it('does not go where nobody could be spoken with, and says which', async () => {
    const world = createWorld()
    const im = world.starts()
    world.flags.collides = true
    expect(why(await send(im, 's', '在吗'))).toBe('accounts-collide')
    world.flags.noAccount = true
    expect(why(await send(im, 's', '在吗'))).toBe('no-account')
    world.flags.noAccount = world.flags.collides = false
    expect(why(await send(im, 's', '长'.repeat(500)))).toBe('too-long')
    world.faults.push('refused')
    expect(await send(im, 's', '在吗')).toMatchObject({
      reason: { kind: 'platform', reason: 'not allowed' },
    })
    expect(world.posted).toHaveLength(0)
  })

  it('does not leave before what it rests on may be relied on', async () => {
    const world = createWorld()
    world.flags.mayLeave = false
    expect(why(await send(world.starts(), 's', '在吗'))).toBe('platform')
    expect(world.posted).toHaveLength(0)
  })
})

describe('whom a word goes to', () => {
  it('is who the platform says the id is: that name is on the card, and an id that means nobody goes nowhere', async () => {
    const world = createWorld()
    const im = world.starts()
    const card = async (target: Parameters<typeof send>[3]) => {
      const read = await im.exchanges.preview(TENANT, { text: '在吗', target: target ?? li })
      return read.kind === 'done' ? [read.value.to, read.value.outside] : why(read)
    }
    expect(await card({ person: 'li' })).toEqual(['小李', false])
    expect(await card({ person: 'guest' })).toEqual(['外面的人', true])
    expect(await card({ group: 'g' })).toEqual(['#华东', false])
    // Neither a group passed off as a person, nor an id nobody has.
    for (const target of [{ person: 'g' }, { group: 'li' }, { person: 'nobody' }]) {
      expect(await card(target)).toBe('no-such-target')
      expect(why(await send(im, 's', '在吗', target))).toBe('no-such-target')
    }
    expect(world.posted).toEqual([])
    const sent = await send(im, 's', '在吗', { person: 'guest' })
    expect(sent).toMatchObject({
      value: { exchange: { with: { name: '外面的人' }, outsiders: true } },
    })
  })
})

describe('what is not sent', () => {
  it('is what was written before the last word of a colleague, wherever that word is', async () => {
    const { world, im } = await started()
    await hears(im, heardOf(world, '还没送进去的', inPrivate('li')))
    expect(why(await follow(im, 's', '写早了'))).toBe('not-clear: new-words')
    world.passes(2_000)
    await im.reconcile(TENANT)
    expect(why(await follow(im, 's', '送进去了还没读到'))).toBe('not-clear: new-words')
    world.reads()
    expect((await follow(im, 's', '读过再写的')).kind).toBe('done')
    expect(world.posted).toHaveLength(2)
  })

  it('is anything while the person has it, and what was said meanwhile comes with the hand-back', async () => {
    const { world, im } = await started()
    await im.exchanges.takeOver(TENANT, 'a/private/li')
    await answers(world, im, '接手期间说的')
    expect(why(await follow(im, 's', '插嘴'))).toBe('not-clear: taken-over')
    expect(world.textsTo('s')).toHaveLength(0)
    expect((await im.exchanges.handBack(TENANT, 'a/private/li')).kind).toBe('done')
    await world.settles(im, 5_000)
    const [text = ''] = world.textsTo('s')
    expect(text).toContain('talked there themselves')
    expect(text).toContain('接手期间说的')
    world.reads()
    expect((await follow(im, 's', '接着谈')).kind).toBe('done')
  })

  it("is another session's to say, or more than an hour lets through", async () => {
    const world = createWorld({ hourly: 2 })
    const { im } = await started(world)
    expect(why(await follow(im, 'x', '不是你的'))).toBe('not-clear: not-yours')
    expect((await follow(im, 's', '二')).kind).toBe('done')
    expect(why(await follow(im, 's', '三'))).toBe('not-clear: too-many')
    expect(await world.store.exchange(TENANT, 'a/private/li')).toMatchObject({
      value: { state: 'stopped', why: 'too-many' },
    })
  })

  it('is given again after the wait only where nothing changed meanwhile', async () => {
    const { world, im } = await started()
    world.faults.push('too-soon')
    expect((await follow(im, 's', '等过再发')).kind).toBe('done')
    expect(world.posted).toHaveLength(2)
    world.faults.push('too-soon')
    world.hooks.waits = () => im.exchanges.takeOver(TENANT, 'a/private/li')
    expect(await follow(im, 's', '等的时候人接了手')).toMatchObject({
      reason: { reason: 'taken-over' },
    })
    expect(world.posted).toHaveLength(2)
  })
})

describe('an exchange that ends', () => {
  it('tells the person who was left without an answer, and lets go of the words', async () => {
    const { world, im } = await started()
    await hears(im, heardOf(world, '还没人看的', inPrivate('li', '小李')))
    world.archived.add('s')
    await world.settles(im, 5_000)
    expect([...world.told.values()]).toMatchObject([
      { kind: 'left-unanswered', who: '小李', text: '小李：还没人看的' },
    ])
    expect(await world.store.words(TENANT, 'a/private/li')).toEqual({ kind: 'read', value: [] })
    expect(why(await im.exchanges.handBack(TENANT, 'a/private/li'))).toBe('barred: cause-stands')
    world.archived.clear()
    expect((await im.exchanges.handBack(TENANT, 'a/private/li')).kind).toBe('done')
  })

  it('stops where the assistant was taken out, whoever finds out', async () => {
    const { world, im } = await started()
    world.faults.push('gone')
    expect(why(await follow(im, 's', '还在吗'))).toBe('platform')
    expect(await world.store.exchange(TENANT, 'a/private/li')).toMatchObject({
      value: { state: 'stopped', why: 'removed' },
    })
    const other = createWorld()
    const next = other.starts()
    await send(next, 's', '问群里', { group: 'g' })
    await next.hearing.removed(TENANT, 'a', 'g')
    expect(await next.exchanges.mine(TENANT, 's')).toMatchObject({
      value: [{ state: 'stopped', why: 'removed' }],
    })
  })

  it('is over after a week without a word, and a colleague who comes again only looks for somebody', async () => {
    const { world, im } = await started()
    world.passes(7 * 86_400_000 + 1)
    await im.reconcile(TENANT)
    expect(await world.store.exchange(TENANT, 'a/private/li')).toMatchObject({
      value: { state: 'over' },
    })
    await answers(world, im, '又来了')
    expect(world.textsTo('s')).toHaveLength(0)
    expect([...world.told.values()]).toMatchObject([
      { kind: 'somebody-looks-for-you', who: '小李', text: '又来了' },
    ])
  })
})

describe('what changes on the platform', () => {
  it('goes in as it reads now where nobody read it, and is told of where somebody did', async () => {
    const { world, im } = await started()
    const early = heardOf(world, '写错的', inPrivate('li'))
    await hears(im, early)
    await hears(im, heardOf(world, '改对的', { ...inPrivate('li'), kind: 'edited', of: early.id }))
    const gone = heardOf(world, '收回的', inPrivate('li'))
    await hears(im, gone)
    await hears(im, heardOf(world, '', { ...inPrivate('li'), kind: 'withdrawn', of: gone.id }))
    await world.settles(im, 5_000)
    const [first = ''] = world.textsTo('s')
    expect([first.includes('改对的'), first.includes('写错的'), first.includes('收回的')]).toEqual([
      true,
      false,
      false,
    ])
    await hears(
      im,
      heardOf(world, '后来又改的', { ...inPrivate('li'), kind: 'edited', of: early.id }),
    )
    await world.settles(im, 5_000)
    expect(world.textsTo('s').at(-1)).toContain('Changed after you read it')
  })
})

describe('a colleague nobody asked', () => {
  it('is not answered here: the person hears once that somebody looks for them', async () => {
    const world = createWorld()
    const im = world.starts()
    const word = heardOf(world, '在吗', { addressed: 'yes' })
    await hears(im, word)
    await hears(im, word)
    await hears(im, heardOf(world, '群里的闲话'))
    await hears(
      im,
      heardOf(world, '机器人说的', { from: { id: 'x', name: 'x', kind: 'bot' }, addressed: 'yes' }),
    )
    await world.settles(im, 3_000)
    expect([...world.told.values()]).toMatchObject([
      { kind: 'somebody-looks-for-you', who: '小李', place: '华东', text: '在吗' },
    ])
    expect(world.inbox.size).toBe(0)
  })

  it('costs no write at all where it is not for the assistant', async () => {
    const world = createWorld()
    const im = world.starts()
    world.fallsAt(null)
    await hears(im, heardOf(world, '群里的闲话'))
    expect(world.steps()).toBe(0)
  })
})

describe('many exchanges at once', () => {
  it('never bring a word to a session that did not ask that person, however alike their names are', async () => {
    const people = ['p1', 'p2', 'p3', 'p4', 'p5', 'p6']
    const event = record({
      who: constantFrom(...people),
      what: constantFrom('says', 'says', 'hands over', 'falls'),
    })
    await assert(
      asyncProperty(array(event, { maxLength: 60 }), async events => {
        const world = createWorld()
        let im = world.starts()
        await Promise.all(people.map(id => send(im, `s-${id}`, `问 ${id}`, { person: id })))
        const said = new Map<string, string[]>()
        for (const [at, { who, what }] of events.entries()) {
          if (what === 'falls') im = world.starts()
          if (what === 'hands over') {
            world.passes(2_000)
            await im.reconcile(TENANT)
          }
          if (what !== 'says') continue
          const text = `${who}#${String(at)}#`
          said.set(who, [...(said.get(who) ?? []), text])
          await hears(im, heardOf(world, text, inPrivate(who, '陈晨')))
        }
        await world.settles(im, 6_000)
        for (const id of people) {
          const texts = world.textsTo(`s-${id}`).join('\n')
          const found = [...texts.matchAll(/p\d#\d+#/gu)].map(([text]) => text)
          expect(found).toEqual(said.get(id) ?? [])
        }
      }),
      { numRuns: 60 },
    )
  })
})

it('shows every exchange, a page at a time, whether or not two were touched at the same moment', async () => {
  const im = createWorld().starts()
  const people = ['p1', 'p2', 'p3', 'p4', 'p5']
  await Promise.all(people.map(id => send(im, 's', `问 ${id}`, { person: id })))
  const seen: string[] = []
  let before: string | null = null
  do {
    const page: Awaited<ReturnType<Im['exchanges']['page']>> = await im.exchanges.page(
      TENANT,
      before,
      2,
    )
    if (page.kind !== 'done') throw new Error(page.kind)
    seen.push(...page.value.exchanges.map(each => each.with?.id ?? ''))
    before = page.value.before
  } while (before !== null)
  expect(seen.toSorted()).toEqual(people)
})
