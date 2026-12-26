import { chmod, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { InstanceAt } from '@omne-harness/workspace-contract'
import { smallShop, withLine, type SmallShop } from './small-shop.ts'
import { ALICE, filesOf, put, TERMS, type World } from './world.ts'

let here: World
let lines: SmallShop['lines']
let root: string
let at: InstanceAt
let fee: SmallShop['fee']
let shop: SmallShop
beforeEach(async () => {
  shop = await smallShop({ checks: { check: async () => ({ kind: 'passed' }) } })
  ;({ here, lines, root, at, fee } = shop)
})
afterEach(() => here.clear())

const CHECKED = { '.omne/workspace.json': '{"copies":{"check":"pnpm test"}}' }
const finishedOf = async (pass: string) => (await lines.finish('fee', pass)).copies.at(-1)?.finished

/** As many steps as whoever does the landings may take in an hour of asking again. */
async function untilNothingIsLeft(steps = 60) {
  const landings = here.landings()
  for (let times = 0; times < steps; times += 1) {
    const step = await landings.step(at.instance)
    if (step.kind === 'idle') return
    if (step.kind === 'hindered') here.clock.now += TERMS.awayMs
  }
  throw new Error('the place is held for ever')
}

/** Nobody has the place, so another line lands. */
async function expectOthersLand() {
  const other = await here.copyOf('other', at)
  await put(other.directory, { 'src/by-other.ts': 'other\n' })
  expect(await lines.land('other', at)).toMatchObject({ end: { kind: 'landed' } })
  expect(await filesOf(root)).toHaveProperty(['src/by-other.ts'])
}

describe('a landing with a part in the source ends', () => {
  it('although its tenant takes no part any more, and says where the words of a person are', async () => {
    await put(fee.directory, { 'src/cart.ts': withLine(2, 'fee') })
    shop.inInstantOf('src/cart.ts', withLine(8, 'a person'))
    here.disk.hooks.after = async () => here.authority.tenantIs(() => 'not-member')
    await lines.finish('fee', 'one')
    await untilNothingIsLeft()
    const [record] = await shop.landings()
    expect(record).toMatchObject({
      isPartly: true,
      putAside: [{ path: 'src/cart.ts', kept: 'kept-1' }],
    })
    expect(await here.store.tellingsOwed(5)).toMatchObject({
      value: [{ what: 'unfinished', landing: record!.landing }],
    })
    expect((await here.recordOf(fee.copy)).state).toEqual({ kind: 'unfinished' })
    here.authority.tenantIs(() => 'member')
    delete here.disk.hooks.after
    await expectOthersLand()
    expect(await here.service.discard(ALICE, fee.copy)).toMatchObject({ kind: 'closed' })
  })

  it('although its copy cannot be read, after as long as a source may be away', async () => {
    await put(fee.directory, { 'src/cart.ts': withLine(2, 'fee') })
    shop.inInstantOf('src/cart.ts', withLine(8, 'a person'))
    await lines.finish('fee', 'one')
    const landings = here.landings({
      copies: {
        ...here.copies,
        checkpointsOf: workspace => {
          const all = here.copies.checkpointsOf(workspace)
          return {
            ...all,
            record: (asked, signal) =>
              asked.directory === fee.directory && here.disk.kept.size > 0
                ? Promise.resolve({ kind: 'unavailable', reason: 'no index' })
                : all.record(asked, signal),
          }
        },
      },
    })
    let last
    for (let times = 0; times < 20 && last?.kind !== 'ended'; times += 1) {
      last = await landings.step(at.instance)
      here.clock.now += TERMS.awayMs
    }
    expect(last).toMatchObject({ kind: 'ended', end: { stop: { kind: 'source-away' } } })
  })

  it('although it goes on being hindered while it is written', async () => {
    await put(fee.directory, { 'src/cart.ts': withLine(2, 'fee') })
    here.disk.hooks.before = async () => ({ kind: 'unavailable', diagnostic: 'asleep' })
    await lines.finish('fee', 'one')
    await untilNothingIsLeft()
    expect(await finishedOf('one')).toMatchObject({ end: { stop: { kind: 'source-away' } } })
    expect((await here.recordOf(fee.copy)).state).toEqual({ kind: 'unfinished' })
    delete here.disk.hooks.before
    await expectOthersLand()
    await lines.land('fee', at)
    expect(await lines.land('fee', at)).toMatchObject({ end: { kind: 'landed' } })
    expect((await filesOf(root))['src/cart.ts']).toBe(withLine(2, 'fee'))
  })

  it.each(['unavailable', 'gone'] as const)(
    'although what it was to write is %s in the store of the checkpoints',
    async kind => {
      await put(fee.directory, { 'src/cart.ts': withLine(2, 'fee') })
      await lines.finish('fee', 'one')
      const lost = here.landings({
        copies: {
          ...here.copies,
          checkpointsOf: workspace => {
            const all = here.copies.checkpointsOf(workspace)
            const trouble = async (checkpoint = 'x') =>
              kind === 'gone'
                ? ({ kind, checkpoint: checkpoint as never } as const)
                : ({ kind, reason: 'an object is missing' } as const)
            const isWriting = async () => {
              const read = await here.store.sourceAt(at.instance)
              return read.kind === 'read' && read.value.work !== null
            }
            return {
              ...all,
              compare: async (from, to) =>
                (await isWriting()) ? trouble(from) : all.compare(from, to),
              hold: async (line, checkpoints) =>
                (await isWriting()) ? trouble() : all.hold(line, checkpoints),
            }
          },
        },
      })
      for (let times = 0; times < 20; times += 1) {
        if ((await lost.step(at.instance)).kind === 'idle') break
        here.clock.now += TERMS.awayMs
      }
      expect(await finishedOf('one')).toMatchObject({ end: { kind: 'stopped' } })
      await expectOthersLand()
      expect(await here.service.discard(ALICE, fee.copy)).toMatchObject({ kind: 'closed' })
    },
  )
})

describe('what comes with the source does not come for ever', () => {
  it('into a file of the copy that cannot be written, and says which it is and why', async () => {
    await put(fee.directory, { ...CHECKED, 'src/fee.ts': 'fee\n' })
    await put(root, { 'src/price.ts': 'theirs\n' })
    await chmod(join(fee.directory, 'src/price.ts'), 0o444)
    await lines.finish('fee', 'one')
    await untilNothingIsLeft()
    expect(await finishedOf('one')).toMatchObject({
      end: {
        kind: 'stopped',
        stop: {
          kind: 'copy-cannot-take',
          files: [{ path: 'src/price.ts', why: 'read-only' }],
          count: 1,
        },
      },
    })
    await expectOthersLand()
    await chmod(join(fee.directory, 'src/price.ts'), 0o644)
    expect(await lines.land('fee', at)).toMatchObject({ end: { kind: 'landed' } })
    expect(await filesOf(root)).toMatchObject({ 'src/price.ts': 'theirs\n', 'src/fee.ts': 'fee\n' })
  })

  it('while something goes on writing in the source', async () => {
    await put(fee.directory, { ...CHECKED, 'src/fee.ts': 'fee\n' })
    let times = 0
    const landings = here.landings({
      copies: {
        ...here.copies,
        checkpointsOf: workspace => {
          const all = here.copies.checkpointsOf(workspace)
          return {
            ...all,
            record: async (asked, signal) => {
              if (asked.directory === root)
                await writeFile(join(root, 'src/log.txt'), `${(times += 1)}\n`)
              return all.record(asked, signal)
            },
          }
        },
      },
    })
    await lines.finish('fee', 'one')
    for (let steps = 0; steps < 60; steps += 1)
      if ((await landings.step(at.instance)).kind === 'idle') break
    expect(await finishedOf('one')).toMatchObject({
      end: { kind: 'stopped', stop: { kind: 'source-keeps-changing' } },
    })
    await expectOthersLand()
  })
})
