import { rename } from 'node:fs/promises'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { createCopies } from '@omne-harness/workspace'
import type { InstanceAt, LandingEnd, LandingId, Toward } from '@omne-harness/workspace-contract'
import { smallShop, withLine, type SmallShop } from './small-shop.ts'
import { ALICE, filesOf, line, op, put, type World } from './world.ts'

let here: World
let lines: SmallShop['lines']
let root: string
let at: InstanceAt
let fee: SmallShop['fee']
beforeEach(async () => {
  const shop = await smallShop()
  ;({ here, lines, root, at, fee } = shop)
})
afterEach(() => here.clear())

const never = new AbortController().signal
let asked = 0
const move = async (landing: LandingId, toward: Toward) => {
  const operation = op(`ends-${(asked += 1)}`)
  expect(await here.service.landed.move(ALICE, { operation, landing, toward, by: null })).toEqual({
    kind: 'accepted',
  })
  await lines.work(at)
}
const landed = async (of = 'fee'): Promise<LandingId> => {
  for (let times = 0; times < 5; times += 1) {
    const { end } = (await lines.land(of, at)) as { end?: LandingEnd }
    if (end?.kind === 'landed') return end.landing
  }
  throw new Error('it never landed')
}

/** One file is new in the copy, one is written, and then two are taken away: the source is gone once so many of them are done. */
const goneAfter = (files: number) => {
  let done = 0
  const isIn = (file: string) => file.startsWith(fee.directory)
  const goes = async () => {
    delete here.disk.hooks.before
    delete here.disk.hooks.after
    await rename(root, `${root}-away`)
    throw new Error('and with it all that is asked of its repository')
  }
  here.disk.hooks.before = async ({ file }) => {
    if (isIn(file) && files === 0) await goes()
  }
  here.disk.hooks.after = async ({ file }) => {
    if (isIn(file) && (done += 1) === files) await goes()
  }
}

type Way = Readonly<{ whileGone?(): Promise<unknown>; after?(): Promise<unknown>; of?: string }>
const calledAway = () => here.service.callAway(ALICE, line('fee'), op('midway'))
let stood: Awaited<ReturnType<World['service']['stand']>>
const WAYS: Readonly<Record<string, Way>> = {
  'it goes on': {},
  'it is stopped': {
    async whileGone() {
      await lines.work(at)
      expect((await lines.finish('fee', 'midway')).copies[0]?.finished).toMatchObject({
        end: { kind: 'stopped', stop: { kind: 'source-gone' } },
      })
    },
  },
  'its line works on': {
    whileGone: calledAway,
    after: () => here.service.takeIn(ALICE, line('fee'), fee.copy, never),
  },
  'the copy is discarded and brought back': {
    whileGone: async () =>
      expect((await here.service.discard(ALICE, fee.copy)).kind).toBe('closed'),
    async after() {
      await here.service.tidy()
      expect((await here.service.bringBack(ALICE, fee.copy)).kind).toBe('open')
    },
  },
  'the copy goes back, and from there to how it was': {
    whileGone: calledAway,
    async after() {
      if ('missing' in stood) throw new Error(stood.missing)
      expect(await here.service.goBack(ALICE, fee.copy, stood)).toMatchObject({ kind: 'gone-back' })
      expect(await here.service.goBack(ALICE, fee.copy, 'before-it-went-back')).toMatchObject({
        kind: 'gone-back',
      })
    },
  },
  'the copy goes back to where a step after that began': {
    async whileGone() {
      await calledAway()
      stood = await here.service.stand(ALICE, fee.copy)
    },
    async after() {
      await here.service.takeIn(ALICE, line('fee'), fee.copy, never)
      if ('missing' in stood) throw new Error(stood.missing)
      expect(await here.service.goBack(ALICE, fee.copy, stood)).toMatchObject({ kind: 'gone-back' })
    },
  },
  'another line goes on in the copy': {
    async whileGone() {
      await calledAway()
      const goesOn = here.service.continueWith(ALICE, fee.copy, line('second'))
      expect(await goesOn).toMatchObject({ kind: 'done' })
    },
    of: 'second',
  },
}

describe.each(Object.entries(WAYS))(
  'half of what the source brought is no work of the copy it is in: %s',
  (_name, { whileGone, after, of }) => {
    const comesInWhole = async (files: number) => {
      const rates = { 'src/a-rate.ts': 'rate\n', 'src/b-rate.ts': 'rate, too\n' }
      await put(fee.directory, rates)
      const first = await landed()
      await move(first, 'out')
      await put(root, { 'src/price.ts': 'theirs\n', 'src/coupon.ts': 'coupon\n' })
      await put(fee.directory, { 'src/cart.ts': withLine(2, 'fee') })
      stood = await here.service.stand(ALICE, fee.copy)
      goneAfter(files)
      await lines.finish('fee', 'midway')
      await lines.work(at)
      expect((await here.recordOf(fee.copy)).more.taking).not.toBeNull()
      await whileGone?.()
      await rename(`${root}-away`, root)

      await move(first, 'in')
      await after?.()
      await landed(of)
      const all = {
        ...rates,
        'src/price.ts': 'theirs\n',
        'src/coupon.ts': 'coupon\n',
        'src/cart.ts': withLine(2, 'fee'),
      }
      expect(await filesOf(root)).toMatchObject(all)
      expect(await filesOf(fee.directory)).toMatchObject(all)
      expect((await here.recordOf(fee.copy)).more.taking).toBeNull()
    }
    it('where one is taken away and one is to go yet', () => comesInWhole(3))
    it.each([
      [0, 'none of its files is written'],
      [1, 'one is new there'],
      [4, 'all are, and nobody said so'],
    ])('after %i, where %s', { tags: ['slow'], timeout: 60_000 }, comesInWhole)
  },
)

it('nor is it where the copy is discarded right before that is said to be in', async () => {
  await put(fee.directory, { 'src/a-rate.ts': 'rate\n' })
  const first = await landed()
  await move(first, 'out')
  await put(root, { 'src/coupon.ts': 'coupon\n' })
  const { store } = here.deps
  const slow = createCopies({
    ...here.deps,
    store: {
      ...store,
      async onCopies(script, command) {
        if (script === 'took-in')
          expect((await here.service.discard(ALICE, fee.copy)).kind).toBe('closed')
        return store.onCopies(script, command)
      },
    },
  })
  await slow.takeIn(ALICE, line('fee'), fee.copy, never)
  await move(first, 'in')
  await here.service.tidy()
  await here.collect()
  expect((await here.service.bringBack(ALICE, fee.copy)).kind).toBe('open')
  await put(fee.directory, { 'src/more.ts': 'more\n' })
  await landed()
  expect(await filesOf(root)).toMatchObject({
    'src/a-rate.ts': 'rate\n',
    'src/coupon.ts': 'coupon\n',
    'src/more.ts': 'more\n',
  })
})

it('nor is it where the landing ends with a part in the source and what a person wrote there still to come', async () => {
  await put(fee.directory, { 'src/cart.ts': withLine(2, 'fee') })
  const both = withLine(8, 'a person', withLine(2, 'fee'))
  here.disk.hooks.between = async ({ file, path }) => {
    if (!file.startsWith(root) || path !== 'src/cart.ts') return
    delete here.disk.hooks.between
    await put(root, { 'src/cart.ts': withLine(8, 'a person'), 'src/gone.ts': null })
  }
  here.disk.hooks.after = async ({ file, path }) => {
    if (!file.startsWith(fee.directory) || path !== 'src/gone.ts') return
    delete here.disk.hooks.after
    await rename(root, `${root}-away`)
    throw new Error('and with it all that is asked of its repository')
  }
  await lines.finish('fee', 'partly')
  await lines.work(at)
  await lines.work(at)
  expect((await lines.finish('fee', 'partly')).copies[0]?.finished).toMatchObject({
    end: { kind: 'stopped', stop: { kind: 'source-gone' } },
  })
  expect((await here.recordOf(fee.copy)).state.kind).toBe('unfinished')
  expect(await filesOf(fee.directory)).toMatchObject({ 'src/cart.ts': both })
  await rename(`${root}-away`, root)
  await put(root, { 'src/gone.ts': 'gone\n' })
  await landed()
  expect(await filesOf(root)).toMatchObject({ 'src/cart.ts': both, 'src/gone.ts': 'gone\n' })
})

it.each(['is stopped', 'is called away', 'is discarded with its copy'])(
  'a clash that came in halfway is told of before anything lands, where the landing %s',
  async how => {
    const image = (text: string) => `\0${text}`
    await put(root, { 'src/logo.bin': image('first') })
    await here.service.takeIn(ALICE, line('fee'), fee.copy, never)
    await put(fee.directory, { 'src/logo.bin': image('of its agent') })
    await put(root, { 'src/logo.bin': image('of a person'), 'src/coupon.ts': 'coupon\n' })
    goneAfter(1)
    await lines.finish('fee', 'midway')
    await lines.work(at)
    expect((await here.recordOf(fee.copy)).more.taking).not.toBeNull()
    if (how.startsWith('is stopped')) await lines.work(at)
    if (how.startsWith('is called')) await calledAway()
    if (how.startsWith('is discarded')) await here.service.discard(ALICE, fee.copy)
    await rename(`${root}-away`, root)
    if (how.startsWith('is discarded')) {
      await here.service.tidy()
      expect((await here.service.bringBack(ALICE, fee.copy)).kind).toBe('open')
    }
    await here.service.takeIn(ALICE, line('fee'), fee.copy, never)
    const told = await lines.land('fee', at)
    expect(told).toMatchObject({
      end: {
        kind: 'sent-back',
        rework: { kind: 'clashing', clashes: [{ path: 'src/logo.bin', kind: 'whole-file' }] },
      },
    })
    expect(await filesOf(root)).toMatchObject({ 'src/logo.bin': image('of a person') })
    await landed()
    expect(await filesOf(root)).toMatchObject({
      'src/logo.bin': image('of its agent'),
      'src/coupon.ts': 'coupon\n',
    })
  },
)

it('what came in with the clash that gave it up comes in once, and is told once', async () => {
  const clash = async (text: string) => {
    await put(fee.directory, { 'src/cart.ts': withLine(5, `fee ${text}`) })
    await put(root, { 'src/cart.ts': withLine(5, text), [`src/${text}.ts`]: `${text}\n` })
    return (await lines.land('fee', at)) as { end?: LandingEnd }
  }
  let last = ''
  for (let times = 0; ; times += 1) {
    last = `time-${times}`
    if ((await clash(last)).end?.kind === 'stopped') break
    expect(times).toBeLessThan(9)
  }
  const { more } = await here.recordOf(fee.copy)
  expect(more.taking).toBeNull()
  await put(fee.directory, { 'src/cart.ts': withLine(5, last), [`src/${last}.ts`]: null })
  expect(await here.service.takeIn(ALICE, line('fee'), fee.copy, never)).toEqual({
    kind: 'nothing',
  })
  expect(await filesOf(fee.directory)).not.toHaveProperty([`src/${last}.ts`])
  expect((await here.recordOf(fee.copy)).more.marks).toEqual(more.marks)
})
