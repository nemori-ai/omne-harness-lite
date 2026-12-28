import { rename, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { createCopies } from '@omne-harness/workspace'
import type {
  InstanceAt,
  LandingId,
  LandingMoved,
  LandingTold,
  Toward,
} from '@omne-harness/workspace-contract'
import { dyingAt } from './lines.ts'
import { DONE, smallShop, withLine, type SmallShop } from './small-shop.ts'
import { ALICE, BOB, CART, filesOf, line, op, put, TERMS, type World } from './world.ts'

let shop: SmallShop
let here: World
let lines: SmallShop['lines']
let root: string
let at: InstanceAt
let fee: SmallShop['fee']
beforeEach(async () => {
  shop = await smallShop()
  ;({ here, lines, root, at, fee } = shop)
})
afterEach(() => here.clear())

let asked = 0
const move = async (landing: LandingId, toward: Toward = 'out', by: string | null = null) =>
  (
    await here.service.landed.move(ALICE, {
      operation: op(`move-${(asked += 1)}`),
      landing,
      toward,
      by: by === null ? null : line(by),
    })
  ).kind as LandingMoved['kind']
/** Asked for, and done by whoever does the landings. */
async function moved(landing: LandingId, toward: Toward = 'out', by: string | null = null) {
  expect(await move(landing, toward, by)).toBe('accepted')
  await lines.work(at)
}
async function landed(of: string): Promise<LandingId> {
  const finished = await lines.land(of, at)
  if (finished.kind !== 'ended' || finished.end.kind !== 'landed')
    throw new Error(JSON.stringify(finished))
  return finished.end.landing
}
async function told(landing: LandingId): Promise<Extract<LandingTold, { kind: 'own' }>> {
  const read = await here.service.landed.read(ALICE, landing)
  if (read.kind !== 'read' || read.value.landing.kind !== 'own') throw new Error(read.kind)
  return read.value.landing
}
const standingOf = async (landing: LandingId) => (await told(landing)).standing
const words = async () => {
  const read = await here.store.tellingsOwed(9)
  return read.kind === 'read' ? read.value.map(({ what, line: of }) => [what, of]) : read
}

describe('one that landed is taken out again', () => {
  it('and only what it brought goes: what people and later lines wrote stays, in the same file too', async () => {
    await put(fee.directory, DONE)
    const before = await filesOf(root)
    const first = await landed('fee')
    const coupon = await here.copyOf('coupon', at)
    await put(coupon.directory, { 'src/cart.ts': withLine(8, 'coupon', withLine(2, 'fee')) })
    const second = await landed('coupon')
    await put(root, {
      'src/cart.ts': withLine(5, 'a person', withLine(8, 'coupon', withLine(2, 'fee'))),
    })

    await moved(first)
    expect(await filesOf(root)).toEqual({
      ...before,
      'src/cart.ts': withLine(5, 'a person', withLine(8, 'coupon')),
    })
    expect(await standingOf(first)).toMatchObject({ kind: 'out', couldNot: null })
    expect(await standingOf(second)).toMatchObject({ kind: 'in' })
    expect(await words()).toEqual([['undone', 'fee']])
  })

  it('is brought in again, and taken out once more, as often as anybody likes', async () => {
    await put(fee.directory, DONE)
    const before = await filesOf(root)
    const id = await landed('fee')
    const after = await filesOf(root)
    for (const toward of ['out', 'in', 'out', 'in'] as const) {
      await moved(id, toward)
      expect(await filesOf(root)).toEqual(toward === 'out' ? before : after)
      expect((await standingOf(id)).kind).toBe(toward)
      expect(await move(id, toward)).toBe('no-change')
    }
    const listed = await here.service.landed.list(ALICE, at, { before: null, limit: 10 })
    expect(listed).toMatchObject({ landings: [{ landing: id, name: 'fee' }], next: null })
  })

  it.each(['told', 'read', 'list'] as const)(
    'is never said to stand where it was before, though it is moved while somebody asks: %s',
    async how => {
      await put(fee.directory, DONE)
      const landing = await landed('fee')
      const meanwhile = async <T>(reads: Promise<T>): Promise<T> => {
        const had = await reads
        await lines.work(at)
        return had
      }
      const store: typeof here.store = {
        ...here.store,
        landing: id => meanwhile(here.store.landing(id)),
        landings: (...asked) => meanwhile(here.store.landings(...asked)),
      }
      const { landed: asked } = createCopies({ ...here.deps, store })
      await move(landing)
      const said = {
        told: () => asked.told(ALICE, landing),
        read: () => asked.read(ALICE, landing),
        list: () => asked.list(ALICE, at, { before: null, limit: 1 }),
      }
      const kind = /"standing":\{"kind":"(\w+)"/u.exec(JSON.stringify(await said[how]()))?.[1]
      expect(['going', 'out']).toContain(kind)
    },
  )

  it('is once the same operation, however often it is asked for', async () => {
    await put(fee.directory, DONE)
    const landing = await landed('fee')
    const once = { operation: op('one'), landing, toward: 'out' as const, by: null }
    const { landed: of } = here.service
    expect(await of.wasAsked(ALICE, once)).toEqual({ kind: 'not-accepted' })
    expect(await of.move(ALICE, once)).toEqual({ kind: 'accepted' })
    expect(await of.move(ALICE, once)).toEqual({ kind: 'accepted' })
    expect(await move(landing)).toBe('going')
    await lines.work(at)
    expect(await of.move(ALICE, once)).toEqual({ kind: 'accepted' })
    expect(await of.wasAsked(ALICE, once)).toEqual({ kind: 'accepted' })
    expect(await of.wasAsked(ALICE, { ...once, toward: 'in' })).toEqual({ kind: 'conflict' })
    expect(await words()).toHaveLength(1)
  })

  it('goes from the copies with what they take in next, also from the one it came from', async () => {
    await put(fee.directory, DONE)
    const id = await landed('fee')
    const coupon = await here.copyOf('coupon', at)
    await moved(id)
    await put(coupon.directory, { 'src/coupon.ts': 'coupon\n' })
    expect(await lines.land('coupon', at)).toMatchObject({
      end: { rework: { kind: 'brought-in' } },
    })
    await landed('coupon')
    await put(fee.directory, { 'src/more.ts': 'more\n' })
    expect(await lines.land('fee', at)).toMatchObject({ end: { rework: { kind: 'brought-in' } } })
    await landed('fee')
    expect(await filesOf(root)).toMatchObject({
      'src/cart.ts': CART,
      'src/gone.ts': 'gone\n',
      'src/coupon.ts': 'coupon\n',
      'src/more.ts': 'more\n',
    })
    expect(await filesOf(root)).not.toHaveProperty(['src/fee/new.ts'])
  })

  it('goes before a landing that waits, which then sees the source without it', async () => {
    await put(fee.directory, { 'src/fee.ts': 'fee\n' })
    const id = await landed('fee')
    const coupon = await here.copyOf('coupon', at)
    await put(coupon.directory, { 'src/coupon.ts': 'coupon\n' })
    await lines.finish('coupon', 'waits')
    expect(await move(id)).toBe('accepted')
    expect(await standingOf(id)).toEqual({ kind: 'going', toward: 'out', waitsFor: null })
    await lines.work(at)
    expect(await filesOf(root)).not.toHaveProperty(['src/fee.ts'])
    const { copies } = await lines.finish('coupon', 'waits')
    expect(copies[0]?.finished).toMatchObject({ end: { rework: { kind: 'brought-in' } } })
  })

  it('by the tenant whose it is, or whoever governs the workspace, until it is kept no more', async () => {
    const grant = { operation: op('grant'), workspace: at.workspace, target: BOB.tenant }
    await here.governance.grantParticipation(ALICE, grant)
    await put(fee.directory, DONE)
    const id = await landed('fee')
    const theirs = { operation: op('b'), landing: id, toward: 'out' as const, by: null }
    expect(await here.service.landed.move(BOB, theirs)).toEqual({ kind: 'not-permitted' })
    const seen = await here.service.landed.read(BOB, id)
    expect(seen).toMatchObject({
      value: { landing: { kind: 'another-participant', mayUndo: false }, settled: [] },
    })
    expect(JSON.stringify(seen)).not.toContain('what fee did')
    here.clock.now += TERMS.keepLandingMs
    expect(await move(id)).toBe('kept-no-more')
    expect(await standingOf(id)).toEqual({ kind: 'in', untilMs: null, couldNot: null })
  })

  it('changes nothing where nothing of it is left, and it is out all the same', async () => {
    await put(fee.directory, { 'src/fee.ts': 'fee\n' })
    const id = await landed('fee')
    await rm(join(root, 'src/fee.ts'))
    await moved(id)
    expect((await standingOf(id)).kind).toBe('out')
  })

  it('leaves a file it made that a person gave another name, and says which was not in its place', async () => {
    const made = {
      'src/fee.ts': 'fee\n',
      'src/rate.ts': 'rate\n',
      'src/cart.ts': withLine(2, 'fee'),
    }
    await put(fee.directory, made)
    const id = await landed('fee')
    await rename(join(root, 'src/fee.ts'), join(root, 'src/shipping.ts'))
    await moved(id)
    const files = await filesOf(root)
    expect(files).toMatchObject({ 'src/shipping.ts': 'fee\n', 'src/cart.ts': CART })
    expect(files).not.toHaveProperty(['src/rate.ts'])
    expect(await standingOf(id)).toMatchObject({
      kind: 'out',
      notThere: { count: 1, first: ['src/fee.ts'] },
    })
    await moved(id, 'in')
    expect(await standingOf(id)).not.toHaveProperty('notThere')
    await moved(id)
    expect(await standingOf(id)).toMatchObject({ notThere: { count: 1, first: ['src/fee.ts'] } })

    await moved(id, 'in')
    await put(root, { 'src/fee.ts': 'another one by now\n' })
    await moved(id)
    expect(await standingOf(id)).toMatchObject({ notThere: { count: 1, first: ['src/fee.ts'] } })
    expect(await filesOf(root)).toMatchObject({ 'src/fee.ts': 'another one by now\n' })
  })

  it.each([2, 4, 6, 8])(
    'says so as well after a stop at the effect number %i, and says it of nothing it took out itself',
    async nth => {
      await put(fee.directory, { 'src/fee.ts': 'fee\n', 'src/rate.ts': 'rate\n' })
      const id = await landed('fee')
      await rename(join(root, 'src/fee.ts'), join(root, 'src/shipping.ts'))
      expect(await move(id)).toBe('accepted')
      const dying = dyingAt(here, nth)
      for (let step = 0; step < 30 && !dying.isDead(); step += 1)
        if ((await dying.landings.step(at.instance)).kind === 'idle') break
      await lines.work(at)
      expect(await standingOf(id)).toMatchObject({
        kind: 'out',
        notThere: { count: 1, first: ['src/fee.ts'] },
      })
    },
  )
})

describe('one that later changes hang together with', () => {
  const entangled = async () => {
    await put(fee.directory, { 'src/cart.ts': withLine(5, 'fee'), 'src/fee.ts': 'fee\n' })
    const first = await landed('fee')
    const coupon = await here.copyOf('coupon', at)
    await put(coupon.directory, { 'src/cart.ts': withLine(5, 'fee and coupon') })
    await landed('coupon')
    return first
  }

  const tellTo = async (of: string) => {
    const owed = await here.store.tellingsOwed(1)
    if (owed.kind !== 'read') throw new Error(owed.kind)
    const { telling } = owed.value[0]!
    await here.store.onCopies('word-going', { telling, line: line(of) })
    await here.store.onCopies('word-taken', { telling, taken: { kind: 'told', line: line(of) } })
  }

  it('is not taken out: the source keeps every byte, and it is told what hangs together, and with whom', async () => {
    const id = await entangled()
    const before = await filesOf(root)
    await moved(id)
    expect(await filesOf(root)).toEqual(before)
    expect(await standingOf(id)).toMatchObject({
      kind: 'entangled',
      toward: 'out',
      with: [{ kind: 'named', name: 'coupon' }],
      places: [{ path: 'src/cart.ts', lines: [5] }],
      moved: { count: 0 },
      sorting: { kind: 'nobody' },
    })
    expect(await words()).toEqual([['entangled', 'fee']])
  })

  it('is out once the line that was asked took it out by hand, and not when it did nothing', async () => {
    const id = await entangled()
    await moved(id)
    const told = { kind: 'told', line: line('other') } as const
    const [word] = (await here.store.tellingsOwed(1)).kind === 'read' ? [1] : []
    expect(word).toBe(1)
    const owed = await here.store.tellingsOwed(1)
    if (owed.kind !== 'read') throw new Error()
    await here.store.onCopies('word-taken', { telling: owed.value[0]!.telling, taken: told })
    expect(await standingOf(id)).toMatchObject({ sorting: { kind: 'asked', line: 'other' } })
    expect(await move(id)).toBe('entangled')

    const { landed: of } = here.service
    const said = { landed: null, said: 'it cannot go' }
    expect(await of.sorted(ALICE, line('someone'), said)).toBe('nothing')
    expect(await of.sorted(ALICE, line('other'), said)).toBe('noted')
    expect(await standingOf(id)).toMatchObject({
      sorting: { kind: 'not-sorted', reason: 'it cannot go' },
    })
    const again = { operation: op('hand'), landing: id, line: line('third') }
    expect(await of.sortOut(ALICE, again)).toEqual({ kind: 'accepted' })
    expect(await of.sorted(ALICE, line('third'), said)).toBe('nothing')
    await tellTo('third')
    await put(root, { 'src/cart.ts': withLine(5, 'coupon') })
    expect(await of.sorted(ALICE, line('third'), said)).toBe('noted')
    expect(await standingOf(id)).toMatchObject({ sorting: { kind: 'not-sorted', line: 'third' } })
    await put(root, { 'src/fee.ts': null })
    expect(await of.sorted(ALICE, line('third'), said)).toBe('noted')
    expect(await standingOf(id)).toMatchObject({ sorting: { kind: 'sorted', line: 'third' } })
  })

  it('is not told as taken out where only a person went on in the same file', async () => {
    const id = await entangled()
    await moved(id)
    await tellTo('fee')
    await put(root, { 'src/cart.ts': `${withLine(5, 'fee and coupon')}a person went on\n` })
    await here.service.landed.sorted(ALICE, line('fee'), { landed: null, said: 'I could not' })
    expect(await standingOf(id)).toMatchObject({
      sorting: { kind: 'not-sorted', reason: 'I could not' },
    })
    expect(await move(id)).toBe('accepted')
  })

  it('once taken out by hand it can be called out, and brought in again with all it had', async () => {
    const id = await entangled()
    await moved(id)
    await tellTo('fee')
    await put(root, { 'src/cart.ts': withLine(5, 'coupon'), 'src/fee.ts': null })
    await here.service.landed.sorted(ALICE, line('fee'), { landed: null, said: '' })
    await moved(id)
    expect(await standingOf(id)).toMatchObject({ kind: 'out' })
    await put(root, { 'src/cart.ts': CART })
    await moved(id, 'in')
    expect(await standingOf(id)).toMatchObject({ kind: 'in' })
    expect(await filesOf(root)).toMatchObject({
      'src/cart.ts': withLine(5, 'fee'),
      'src/fee.ts': 'fee\n',
    })
  })

  it('stays with whom a person named, though the word of before is settled only then', async () => {
    const id = await entangled()
    await moved(id)
    const first = await here.store.tellingsOwed(1)
    if (first.kind !== 'read') throw new Error(first.kind)
    const { landed: of } = here.service
    await of.sortOut(ALICE, { operation: op('to-bee'), landing: id, line: line('bee') })
    await here.store.onCopies('word-taken', {
      telling: first.value[0]!.telling,
      taken: { kind: 'nobody' },
    })
    expect(await standingOf(id)).toMatchObject({ sorting: { kind: 'asked', line: 'bee' } })
    expect(await words()).toEqual([['entangled', 'bee']])
  })

  it('met midway: what is out by then has a record of its own, and the rest is for somebody to take out by hand', async () => {
    const ours = { 'src/a.ts': 'fee\n', 'src/cart.ts': withLine(5, 'fee') }
    await put(fee.directory, { ...ours, 'src/price.ts': 'price of fee\n' })
    const id = await landed('fee')
    shop.inInstantOf('src/cart.ts', withLine(5, 'a person'))
    await moved(id)
    expect(await filesOf(root)).toMatchObject({
      'src/cart.ts': withLine(5, 'a person'),
      'src/price.ts': 'price\n',
      'src/a.ts': 'fee\n',
    })
    const standing = await standingOf(id)
    expect(standing).toMatchObject({
      kind: 'entangled',
      places: [{ path: 'src/cart.ts' }],
      moved: { count: 1, first: ['src/price.ts'] },
    })
    expect(await words()).toEqual([['entangled', 'fee']])
  })
})

it('that a source cannot be written is told, and nothing of it is out', async () => {
  await put(fee.directory, { 'src/cart.ts': withLine(5, 'fee') })
  const id = await landed('fee')
  await rm(root, { recursive: true })
  await moved(id)
  expect(await standingOf(id)).toMatchObject({
    kind: 'in',
    couldNot: { toward: 'out', why: { kind: 'source-gone' } },
  })
  expect(await words()).toEqual([])
})

it('that half of it is out, and nobody can read how far, is told as that, and an agent is to look', async () => {
  await put(fee.directory, { 'src/a.ts': 'a\n', 'src/b.ts': 'b\n', 'src/c.ts': 'c\n' })
  const id = await landed('fee')
  expect(await move(id)).toBe('accepted')
  let writes = 0
  const { contents } = here.deps
  const away = here.landings({
    contents: {
      ...contents,
      write: async (...given) => {
        writes += 1
        if (writes === 2) await rename(root, `${root}.away`)
        return writes < 2
          ? contents.write(...given)
          : { kind: 'unavailable', diagnostic: 'the disk went away' }
      },
    },
  })
  for (let step = 0; step < 12; step += 1) {
    const { kind } = await away.step(at.instance)
    if (kind === 'idle') break
    if (kind === 'hindered') here.clock.now += TERMS.awayMs
  }
  await rename(`${root}.away`, root)
  expect(await standingOf(id)).toMatchObject({
    kind: 'entangled',
    isUnseen: true,
    moved: { count: 3 },
    why: { kind: 'source-gone' },
  })
  expect(await words()).toEqual([['entangled', 'fee']])
})

it('an agent takes out only what it might write there itself, and is told which files; a person is not held to that', async () => {
  await put(fee.directory, { 'src/a.ts': 'a\n', 'src/b.ts': 'b\n' })
  const id = await landed('fee')
  const asked: unknown[] = []
  const kept = here.landings({
    permits: {
      mayWrite: async ({ line: of, paths }) => {
        asked.push([of, [...paths].toSorted()])
        return { kind: 'denied', paths: paths.filter(path => path.endsWith('a.ts')) }
      },
    },
  })
  const before = await filesOf(root)
  expect(await move(id, 'out', 'other')).toBe('accepted')
  await lines.work(at, kept)
  expect(asked).toEqual([['other', ['src/a.ts', 'src/b.ts']]])
  expect(await filesOf(root)).toEqual(before)
  expect(await standingOf(id)).toMatchObject({
    kind: 'in',
    couldNot: {
      why: { kind: 'cannot-write', files: [{ path: 'src/a.ts', why: 'not-allowed' }] },
    },
  })
  expect(await move(id)).toBe('accepted')
  await lines.work(at, kept)
  expect(asked).toHaveLength(1)
  expect(await standingOf(id)).toMatchObject({ kind: 'out' })
})

describe('whatever stops it midway, whoever takes over tells what is out by then, and nobody loses a word', () => {
  it.each(Array.from({ length: 14 }, (_, nth) => nth + 1))('at the effect number %i', async nth => {
    await put(fee.directory, DONE)
    const before = await filesOf(root)
    const id = await landed('fee')
    shop.inInstantOf('src/gone.ts', 'written meanwhile\n')
    expect(await move(id)).toBe('accepted')
    const dying = dyingAt(here, nth)
    for (let step = 0; step < 30 && !dying.isDead(); step += 1) {
      const { kind } = await dying.landings.step(at.instance)
      if (kind === 'idle') break
    }
    await lines.work(at)
    const now = await filesOf(root)
    expect(now).toMatchObject({ 'src/cart.ts': before['src/cart.ts'], 'src/price.ts': 'price\n' })
    const standing = await standingOf(id)
    expect(['out', 'entangled']).toContain(standing.kind)
    const isTold =
      standing.kind === 'entangled' &&
      !standing.moved.first.some(path => path === ('src/fee/new.ts' as never))
    expect('src/fee/new.ts' in now).toBe(isTold)
    expect(Object.values(now)).toContain('written meanwhile\n')
    expect(await words()).toHaveLength(1)
  })
})

it('shows what one landing brought, beside whatever others wrote while it landed, and what it settled', async () => {
  await put(fee.directory, { 'src/cart.ts': withLine(5, 'fee'), 'src/fee.ts': 'fee\n' })
  await put(root, { 'src/cart.ts': withLine(5, 'a person') })
  await lines.land('fee', at)
  await put(fee.directory, { 'src/cart.ts': withLine(5, 'fee for a person') })
  shop.inInstantOf('src/fee.ts', 'somebody else\n')
  const id = await landed('fee').catch(async () => {
    await put(fee.directory, { 'src/fee.ts': 'fee and somebody else\n' })
    return landed('fee')
  })
  const read = await here.service.landed.read(ALICE, id)
  expect(read).toMatchObject({
    value: {
      landing: { name: 'fee', about: 'what fee did', checked: { kind: 'no-check' } },
      changes: [{ path: 'src/cart.ts' }, { path: 'src/fee.ts' }],
    },
  })
  const settled = read.kind === 'read' ? read.value.settled : []
  expect(settled.find(({ path }) => path === 'src/cart.ts')).toMatchObject({
    now: { line: 5, lines: ['fee for a person'], more: 0 },
  })
  const file = async (side: 'before' | 'after', path = 'src/cart.ts') => {
    const of = { landing: id, path: path as never, side }
    const answer = await here.service.landed.readFile(ALICE, of, { from: 0, bytes: 1_000 })
    if (answer.kind !== 'read') throw new Error(answer.kind)
    return answer.value.kind === 'file' ? new TextDecoder().decode(answer.value.part) : answer.value
  }
  expect(await file('before')).toBe(withLine(5, 'a person'))
  expect(await file('after')).toBe(withLine(5, 'fee for a person'))
  expect(await file('after', 'src/price.ts')).toEqual({ kind: 'not-found', what: 'path' })
})
