import { describe, expect, it } from 'vitest'
import type { ImOutcome, SentTo } from '@omne-harness/im-contract'
import type { Im } from '../src/index.ts'
import {
  createWorld,
  GROUP,
  heardOf,
  hears,
  inPrivate,
  SHARED,
  TENANT,
  type World,
} from './world.ts'

const LI = 'a/private/li'
const li = inPrivate('li', '小李')
let calls = 0
const send = (
  im: Im,
  target: Parameters<Im['exchanges']['send']>[1]['target'] = { person: 'li' },
) =>
  im.exchanges.send(TENANT, { id: `l-${String((calls += 1))}`, session: 's', text: '在吗', target })
const follow = (im: Im, text = '收到') =>
  im.exchanges.follow(TENANT, {
    id: `l-${String((calls += 1))}`,
    session: 's',
    text,
    exchange: LI,
  })
const fateOf = (outcome: ImOutcome<SentTo>): string =>
  outcome.kind === 'done' ? outcome.value.fate : outcome.kind
const notClear = (reason: string) => ({ reason: { kind: 'not-clear', why: reason } })
const asked = async (world: World = createWorld()) => {
  const im = world.starts()
  expect(fateOf(await send(im))).toBe('sent')
  return { world, im }
}
const comes = async (world: World, im: Im, text: string) => {
  await hears(im, heardOf(world, text, li))
  world.passes(2_000)
  await im.reconcile(TENANT)
}
const FILE = [{ name: '退货.xlsx', type: 'sheet' }]

describe('a file without a word', () => {
  it('reaches the session that asked, and the person where nobody took it', async () => {
    const { world, im } = await asked()
    await hears(im, heardOf(world, '', { ...li, files: FILE }))
    await world.settles(im, 5_000)
    expect(world.textsTo('s')).toEqual([expect.stringContaining('退货.xlsx')])
    await hears(im, heardOf(world, '', { ...li, files: FILE }))
    world.archived.add('s')
    await world.settles(im, 5_000)
    expect([...world.told.values()]).toMatchObject([
      { kind: 'left-unanswered', text: '小李：［附件：退货.xlsx］' },
    ])
  })

  it('was never said where it was taken back before anybody read it', async () => {
    const { world, im } = await asked()
    const file = heardOf(world, '', { ...li, files: FILE })
    await hears(im, file)
    await hears(im, heardOf(world, '', { ...li, kind: 'withdrawn', of: file.id }))
    await world.settles(im, 5_000)
    expect(world.textsTo('s')).toEqual([])
  })
})

describe('an answer in a thread nobody knows yet', () => {
  it('is not called taken until it is known whether our word opened that thread', async () => {
    const world = createWorld()
    const im = world.starts()
    world.faults.push('answer-lost')
    const find = world.hidesNext(1)
    expect(fateOf(await send(im, { group: 'g' }))).toBe('unknown')
    const word = heardOf(world, '周四能给', { place: GROUP, topic: 'own-1' })
    await expect(hears(im, word)).rejects.toThrow('could not be written down')
    const elsewhere = heardOf(world, '另一个群', {
      place: { ...GROUP, id: 'h' },
      topic: 'own-1',
    })
    await hears(im, elsewhere)
    find.shows()
    await world.settles(im, 60_000)
    await hears(im, word)
    await world.settles(im, 5_000)
    expect(world.textsTo('s').filter(text => text.includes('周四能给'))).toHaveLength(1)
  })
})

describe('a storage that fails around a message', () => {
  it('never makes a message that went look as if nothing was done', async () => {
    const world = createWorld()
    const { write } = world.store
    let isAway = false
    world.store.write = (tenant, command) =>
      isAway && command.sending !== undefined
        ? Promise.resolve({ kind: 'rolled-back' })
        : write(tenant, command)
    world.posts(() => {
      isAway = true
    })
    const im = world.starts()
    expect(fateOf(await send(im))).toBe('unknown')
    isAway = false
    await world.settles(im)
    expect(world.posted).toHaveLength(1)
    expect(world.textsTo('s').join()).toContain('did arrive')
  })

  it.each([
    ['stands', true],
    ['does not stand', false],
  ])('reads again what it could not say was written: it %s', async (_name, stands) => {
    const world = createWorld()
    const { write } = world.store
    let isFirst = true
    world.store.write = async (tenant, command) => {
      if (!isFirst || command.sending === undefined) return write(tenant, command)
      isFirst = false
      if (stands) await write(tenant, command)
      return { kind: 'unknown' }
    }
    expect(fateOf(await send(world.starts()))).toBe('sent')
    expect(world.posted).toHaveLength(1)
  })
})

describe('an old draft', () => {
  it('does not go where the person takes over between the last look and the message, after a wait', async () => {
    const { world, im } = await asked()
    world.faults.push('too-soon')
    const { exchange } = world.store
    const next = world.starts()
    let reads = 0
    world.hooks.waits = async () => {
      world.store.exchange = async (tenant, id) => {
        const read = await exchange(tenant, id)
        if ((reads += 1) === 1) await im.exchanges.takeOver(TENANT, LI)
        return read
      }
    }
    expect(await follow(next)).toMatchObject({ reason: { reason: 'taken-over' } })
    expect(world.posted).toHaveLength(1)
  })

  it('does not go where a word arrives while it is asked what was read', async () => {
    const { world, im } = await asked()
    await comes(world, im, '一')
    world.reads()
    await hears(im, heardOf(world, '二', li))
    world.passes(2_000)
    world.hooks.unread = async () => {
      world.hooks.unread = () => Promise.resolve()
      await im.reconcile(TENANT)
    }
    expect(await follow(im)).toMatchObject(notClear('new-words'))
    expect(world.posted).toHaveLength(1)
  })

  it('is still behind a word nobody read, whatever was said and taken back after it', async () => {
    const { world, im } = await asked()
    await comes(world, im, '没读到的')
    const gone = heardOf(world, '收回的', li)
    await hears(im, gone)
    await hears(im, heardOf(world, '', { ...li, kind: 'withdrawn', of: gone.id }))
    await world.settles(im, 5_000)
    expect(await follow(im)).toMatchObject(notClear('new-words'))
    world.reads()
    expect(fateOf(await follow(im))).toBe('sent')
  })
})

describe('what an outsider reads', () => {
  it('is said on the card of a group shared with another company, from the first word on', async () => {
    const world = createWorld()
    const im = world.starts()
    const target = { group: SHARED.id }
    expect(await im.exchanges.preview(TENANT, { text: '在吗', target })).toMatchObject({
      value: { to: '#两家', outside: true },
    })
    expect(await send(im, target)).toMatchObject({ value: { exchange: { outsiders: true } } })
  })

  it('is told apart in what the agent reads', async () => {
    const { world, im } = await asked()
    const from = { id: 'li', name: '小李', kind: 'outsider' } as const
    await hears(im, heardOf(world, '外面来的', { ...li, from }))
    await world.settles(im, 5_000)
    expect(world.textsTo('s').join()).toContain('<said by="小李" company="outside"')
  })
})

describe('words on their way', () => {
  it('arrive once, though the person takes over just then and hands back after another word', async () => {
    const { world, im } = await asked()
    world.hooks.said = async () => {
      world.hooks.said = () => Promise.resolve()
      await im.exchanges.takeOver(TENANT, LI)
      // The process that was handing them over is gone; another goes on.
      throw new Error('fell')
    }
    await comes(world, im, '先说的')
    const next = world.starts()
    await hears(next, heardOf(world, '接手时说的', li))
    await next.exchanges.handBack(TENANT, LI)
    await world.settles(next, 5_000)
    const texts = world.textsTo('s').join()
    expect(texts.split('先说的')).toHaveLength(2)
    expect(texts.split('接手时说的')).toHaveLength(2)
  })

  it('are not let go of where they cannot be read, and the stop is not called done', async () => {
    const { world, im } = await asked()
    await hears(im, heardOf(world, '还没人看的', li))
    const { words } = world.store
    world.store.words = () => Promise.resolve({ kind: 'unavailable' })
    const broken = world.starts()
    await expect(broken.hearing.removed(TENANT, 'a', 'dm-li')).rejects.toThrow('written down')
    world.store.words = words
    await world.starts().hearing.removed(TENANT, 'a', 'dm-li')
    await world.settles(world.starts(), 3_000)
    expect([...world.told.values()]).toMatchObject([{ text: '小李：还没人看的' }])
  })
})

describe('what is older than the ids that are kept', () => {
  it('is not taken: nobody could tell whether it was before', async () => {
    const world = createWorld()
    const word = heardOf(world, '很久以前', { ...li, addressed: 'yes' })
    world.passes(14 * 86_400_000 + 1)
    const im = world.starts()
    await hears(im, word)
    await world.settles(im, 3_000)
    expect(world.told.size).toBe(0)
  })
})

describe('whether the numbers of messages come back', () => {
  it('is not said for good where the message itself could not be read', async () => {
    const world = createWorld()
    const find = world.hidesNext(9)
    await send(world.starts())
    const marks = async () => {
      const read = await world.store.account(TENANT, 'a')
      return read.kind === 'read' ? read.value.marks : read.kind
    }
    expect(await marks()).toBeNull()
    find.shows()
    world.flags.hidesMarks = true
    await send(world.starts(), { group: 'g' })
    expect(await marks()).toBe(false)
  })
})
