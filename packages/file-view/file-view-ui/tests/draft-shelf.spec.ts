import {
  openedFile,
  stepDraft,
  storedDraft,
  type StoredDraft,
} from '@omne-harness/file-view-contract'
import fc from 'fast-check'
import { expect, it, onTestFinished, vi } from 'vitest'
import type { DeviceDrafts } from '../src/model/device-drafts.ts'
import { DraftShelf } from '../src/model/draft-shelf.ts'
import { FileDesk } from '../src/model/file-desk.ts'
import { heldUntilKept } from '../src/model/held-window.ts'

const draftOf = (draft: string): StoredDraft => {
  const opened = openedFile({ content: 'a\n', version: 'v1' }, true)
  const stored = storedDraft(stepDraft(opened, { kind: 'typed', draft }).state)
  if (stored === null) throw new Error('no draft')
  return stored
}

function device(kept: Record<string, unknown> = {}) {
  const has = new Map(Object.entries(kept))
  const log: string[] = []
  const state = { isFull: false, isDeaf: false, wait: Promise.resolve() }
  const port: DeviceDrafts = {
    read: async identity => {
      if (state.isDeaf) throw new Error('no database')
      return has.get(identity)
    },
    writeAll: async (entries, gone) => {
      const texts = entries.map(([, draft]) => (draft as StoredDraft).draft as string)
      log.push(texts.length === 0 ? 'remove' : `write ${texts.join()}`)
      await state.wait
      if (state.isFull && entries.length > 0) throw new Error('quota')
      for (const each of gone) has.delete(each)
      for (const [identity, draft] of entries) has.set(identity, draft)
    },
    identities: async () => [...has.keys()],
  }
  return { has, log, state, port }
}
const settled = () => new Promise(resolve => setTimeout(resolve))

it('writes one at a time and always the latest, and takes a draft away once it is saved', async () => {
  const { has, log, state, port } = device()
  let go: () => void = () => undefined
  state.wait = new Promise(resolve => (go = resolve))
  const shelf = new DraftShelf(port)
  await settled()
  for (const text of ['1', '2', '3']) shelf.keep('f', draftOf(text))
  expect(shelf.read().get('f')).toBe('drafted')
  expect(await shelf.find('f')).toEqual(draftOf('3'))
  go()
  await settled()
  expect(log).toEqual(['write 1', 'write 3'])
  expect(has.get('f')).toEqual(draftOf('3'))
  shelf.keep('f', null)
  await settled()
  expect([has.size, shelf.read().size, await shelf.find('f')]).toEqual([0, 0, undefined])
  shelf.keep('f', null)
  await settled()
  expect(log).toEqual(['write 1', 'write 3', 'remove'])
})

it('says that a draft is only here when the device does not take it, and that it is kept once it does', async () => {
  const { state, port } = device()
  state.isFull = true
  const shelf = new DraftShelf(port)
  const heard = vi.fn()
  shelf.watch(heard)
  shelf.keep('f', draftOf('1'))
  await settled()
  expect(shelf.read().get('f')).toBe('only-here')
  expect(await shelf.find('f')).toEqual(draftOf('1'))
  state.isFull = false
  shelf.keep('f', draftOf('2'))
  await settled()
  expect(shelf.read().get('f')).toBe('drafted')
  expect(heard).toHaveBeenCalledTimes(3)
})

it('without a device a draft lasts as long as the window', async () => {
  const shelf = new DraftShelf()
  shelf.keep('f', draftOf('1'))
  expect(shelf.read().get('f')).toBe('only-here')
  expect(await shelf.find('f')).toEqual(draftOf('1'))
  shelf.keep('f', null)
  expect(shelf.read().size).toBe(0)
})

it('knows from the start which files have a draft on the device', async () => {
  const shelf = new DraftShelf(device({ one: draftOf('1') }).port)
  await vi.waitFor(() => expect([...shelf.read()]).toEqual([['one', 'drafted']]))
})

it('never writes over what it was told to leave alone, until that is given up', async () => {
  const strange = { format: 9 }
  const { has, port } = device({ f: strange })
  const shelf = new DraftShelf(port)
  await settled()
  shelf.seal('f')
  shelf.keep('f', draftOf('1'))
  await settled()
  expect([has.get('f'), shelf.read().get('f')]).toEqual([strange, 'only-here'])
  shelf.keep('f', null)
  await settled()
  expect([has.get('f'), shelf.read().get('f')]).toEqual([strange, 'drafted'])
  shelf.keep('f', draftOf('2'))
  await shelf.giveUp('f')
  await settled()
  expect([has.get('f'), shelf.read().get('f')]).toEqual([draftOf('2'), 'drafted'])
})

it('a device that cannot tell what it has is not written over either', async () => {
  const { has, state, port } = device({ f: draftOf('before') })
  state.isDeaf = true
  const shelf = new DraftShelf(port)
  await settled()
  expect(await shelf.find('f')).toBeUndefined()
  shelf.keep('f', draftOf('now'))
  await settled()
  expect([has.get('f'), shelf.read().get('f')]).toEqual([draftOf('before'), 'only-here'])
})

it('takes a draft where its file went, unless the file is open or a draft is there already', async () => {
  const [mine, other] = [draftOf('mine'), draftOf('other')]
  const { has, port } = device({ a: mine, b: other, c: mine, d: mine })
  const shelf = new DraftShelf(port)
  await settled()
  await shelf.relocate('a', 'lib/a')
  await settled()
  expect([has.get('lib/a'), has.has('a')]).toEqual([mine, false])
  await shelf.relocate('c', 'b')
  expect([has.get('b'), has.get('c')]).toEqual([other, mine])
  const letGo = shelf.hold('d')
  await shelf.relocate('d', 'lib/d')
  expect(has.has('d')).toBe(true)
  letGo()
  await shelf.relocate('d', 'lib/d')
  await settled()
  expect([has.has('d'), has.get('lib/d')]).toEqual([false, mine])
  await shelf.relocate('none', 'lib/none')
  expect([...shelf.read().keys()].toSorted()).toEqual(['b', 'c', 'lib/a', 'lib/d'])
})

it('a draft that goes with its file is on the device under the old name until it is there under the new one', async () => {
  const mine = draftOf('mine')
  const { has, state, port } = device({ a: mine })
  const shelf = new DraftShelf(port)
  await settled()
  state.isFull = true
  await shelf.relocate('a', 'b')
  await settled()
  expect([...has.keys()]).toEqual(['a'])
  expect([...shelf.read()]).toEqual([['b', 'only-here']])
  expect(await shelf.find('a')).toBeUndefined()
  await shelf.relocate('b', 'c')
  await settled()
  expect([[...has.keys()], [...shelf.read().keys()]]).toEqual([['a'], ['c']])
  state.isFull = false
  shelf.keep('c', draftOf('more'))
  await settled()
  expect([...has]).toEqual([['c', draftOf('more')]])
  expect([...shelf.read()]).toEqual([['c', 'drafted']])
})

it('a draft made under a name another had before stays when that other lands', async () => {
  const [mine, fresh] = [draftOf('mine'), draftOf('fresh')]
  const { has, state, port } = device({ a: mine })
  const shelf = new DraftShelf(port)
  await settled()
  state.isFull = true
  await shelf.relocate('a', 'b')
  await settled()
  state.isFull = false
  shelf.keep('a', fresh)
  shelf.keep('b', mine)
  await settled()
  expect([has.get('a'), has.get('b')]).toEqual([fresh, mine])
})

it('goes through several names while the device takes nothing; one of them taken again keeps what is typed there', async () => {
  const [mine, fresh] = [draftOf('mine'), draftOf('fresh')]
  const { has, state, port } = device({ a: mine })
  const shelf = new DraftShelf(port)
  await settled()
  state.isFull = true
  for (const [from, to] of ['ab', 'bc'].map(way => way.split(''))) {
    await shelf.relocate(from!, to!)
    await settled()
  }
  shelf.keep('b', fresh)
  await settled()
  state.isFull = false
  shelf.keep('b', fresh)
  await settled()
  expect([...has.keys()].sort()).toEqual(['a', 'b'])
  shelf.keep('c', mine)
  await settled()
  expect(Object.fromEntries(has)).toEqual({ b: fresh, c: mine })
  expect(await shelf.find('b')).toEqual(fresh)
})

it('without a device it goes along too', async () => {
  const shelf = new DraftShelf()
  shelf.keep('a', draftOf('mine'))
  await shelf.relocate('a', 'b')
  expect([...shelf.read()]).toEqual([['b', 'only-here']])
  expect([await shelf.find('a'), await shelf.find('b')]).toEqual([undefined, draftOf('mine')])
})

it.each(['aba', 'abab', 'abcb', 'abcab'])(
  'goes from name to name before the device answers, and is there once, under the last: %s',
  async ways => {
    const { has, state, port } = device({ a: draftOf('mine') })
    const shelf = new DraftShelf(port)
    await settled()
    let go: () => void = () => undefined
    state.wait = new Promise(resolve => (go = resolve))
    for (let at = 1; at < ways.length; at += 1) await shelf.relocate(ways[at - 1]!, ways[at]!)
    go()
    await settled()
    const last = ways.at(-1)!
    expect([...has]).toEqual([[last, draftOf('mine')]])
    expect([...shelf.read()]).toEqual([[last, 'drafted']])
    expect(await shelf.find(last)).toEqual(draftOf('mine'))
  },
)

it('left while it is being written, it goes to another name and back, and is there', async () => {
  const { has, state, port } = device()
  const shelf = new DraftShelf(port)
  await settled()
  let go: () => void = () => undefined
  state.wait = new Promise(resolve => (go = resolve))
  shelf.keep('a', draftOf('mine'))
  await shelf.relocate('a', 'b')
  await shelf.relocate('b', 'a')
  go()
  await settled()
  expect([[...has.keys()], [...shelf.read()]]).toEqual([['a'], [['a', 'drafted']]])
})

it('saved right after it went along, it is on the device under neither name', async () => {
  const { has, state, port } = device({ a: draftOf('mine') })
  const shelf = new DraftShelf(port)
  await settled()
  state.isFull = true
  await shelf.relocate('a', 'b')
  await settled()
  shelf.keep('b', null)
  await settled()
  expect([has.size, shelf.read().size]).toEqual([0, 0])
})

it('whether the device has all that was typed is known once it says so, and what it does not take is only here', async () => {
  const { state, port } = device()
  const shelf = new DraftShelf(port)
  await settled()
  let go: () => void = () => undefined
  state.wait = new Promise(resolve => (go = resolve))
  shelf.keep('f', draftOf('1'))
  shelf.keep('f', draftOf('2'))
  expect(shelf.isAllKept()).toBe(false)
  const answers = Promise.all([shelf.kept('f'), shelf.kept('other'), shelf.allKept()])
  go()
  expect(await answers).toEqual([true, true, true])
  expect([shelf.isAllKept(), shelf.read().get('f')]).toEqual([true, 'drafted'])
  state.isFull = true
  shelf.keep('f', draftOf('3'))
  expect(await shelf.kept('f')).toBe(false)
  expect([shelf.isAllKept(), shelf.read().get('f')]).toEqual([false, 'only-here'])
  shelf.keep('f', null)
  expect(shelf.isAllKept()).toBe(true)
})

it('a device that takes too long is not waited for: the draft is only here until it is there after all', async () => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
  onTestFinished(() => void vi.useRealTimers())
  const { state, port } = device()
  const shelf = new DraftShelf(port)
  let go: () => void = () => undefined
  state.wait = new Promise(resolve => (go = resolve))
  shelf.keep('f', draftOf('1'))
  const answer = shelf.kept('f')
  await vi.advanceTimersByTimeAsync(3_000)
  expect(await answer).toBe(false)
  expect(shelf.read().get('f')).toBe('only-here')
  go()
  await vi.advanceTimersByTimeAsync(0)
  expect([await shelf.kept('f'), shelf.read().get('f')]).toEqual([true, 'drafted'])
})

it('the window is held back for what is only in it, of everyone who was signed in, and not for what the device has', async () => {
  const [window, { state, port }] = [new EventTarget(), device()]
  const isHeld = () => !window.dispatchEvent(new Event('beforeunload', { cancelable: true }))
  let person = 'ann'
  const desk = new FileDesk({
    drafts: port,
    person: { get: () => person, subscribe: () => () => undefined },
  })
  const letGo = heldUntilKept(window as Window, desk.isEveryonesKept)
  desk.shelf().keep('f', draftOf('mine'))
  expect(isHeld()).toBe(true)
  expect([await desk.everyonesKept(), isHeld()]).toEqual([true, false])
  state.isFull = true
  desk.shelf().keep('f', draftOf('of ann'))
  person = 'ben'
  desk.shelf().keep('g', null)
  expect([await desk.everyonesKept(), isHeld(), desk.marks.read().size]).toEqual([false, true, 0])
  letGo()
  expect(isHeld()).toBe(false)
})

/** A device that answers when it is told to, and in the order it was asked, as a database does. */
function answering() {
  const has = new Map<string, StoredDraft>()
  const asked: ((isTaken: boolean) => void)[] = []
  const port: DeviceDrafts = {
    read: async identity => has.get(identity),
    writeAll: (entries, gone) =>
      new Promise((resolve, reject) =>
        asked.push(isTaken => {
          if (!isTaken) return reject(new Error('quota'))
          for (const each of gone) has.delete(each)
          for (const [identity, draft] of entries) has.set(identity, draft as StoredDraft)
          resolve()
        }),
      ),
    identities: async () => [...has.keys()],
  }
  return { has, asked, port }
}

type Act =
  | Readonly<{ kind: 'type' | 'let go'; at: string }>
  | Readonly<{ kind: 'move'; at: string; to: string }>
  | Readonly<{ kind: 'taken' | 'refused' }>
const name = fc.constantFrom('a', 'b', 'c')
const acts = fc.array(
  fc.oneof(
    { weight: 3, arbitrary: fc.record({ kind: fc.constantFrom('type' as const), at: name }) },
    fc.record({ kind: fc.constantFrom('let go' as const), at: name }),
    { weight: 2, arbitrary: fc.record({ kind: fc.constant('move' as const), at: name, to: name }) },
    { weight: 3, arbitrary: fc.record({ kind: fc.constantFrom('taken', 'taken', 'refused') }) },
  ) as fc.Arbitrary<Act>,
  { maxLength: 24, size: 'max' },
)

it('whatever is typed, goes along or is saved, and whatever the device refuses, what it had of a draft it has until it has more', async () => {
  const counted = { refused: 0, swapped: 0 }
  await fc.assert(
    fc.asyncProperty(acts, async given => {
      const { has, asked, port } = answering()
      const shelf = new DraftShelf(port)
      const there = new Map<string, StoredDraft>()
      const had = new Map<StoredDraft, string>()
      let typed = 0
      for (const act of given) {
        if (act.kind === 'type') {
          const draft = draftOf(`${act.at}${(typed += 1)}`)
          there.set(act.at, draft)
          shelf.keep(act.at, draft)
        } else if (act.kind === 'let go') {
          there.delete(act.at)
          shelf.keep(act.at, null)
        } else if (act.kind === 'move') {
          const draft = there.get(act.at)
          if (draft === undefined || there.has(act.to)) continue
          await shelf.relocate(act.at, act.to)
          there.set(act.to, draft)
          there.delete(act.at)
          counted.swapped += 1
        } else {
          const answer = asked.shift()
          if (answer === undefined) continue
          answer(act.kind === 'taken')
          if (act.kind === 'refused') counted.refused += 1
        }
        await settled()
        const kept = [...has.values()]
        for (const [identity, draft] of there) {
          expect(await shelf.find(identity)).toEqual(draft)
          if (kept.includes(draft)) had.set(draft, identity)
          else expect(had.has(draft), `the device lost ${String(draft.draft)}`).toBe(false)
        }
        expect([...shelf.read().keys()].toSorted()).toEqual([...there.keys()].toSorted())
      }
      while (asked.length > 0) {
        asked.shift()!(true)
        await settled()
      }
      for (const [identity, place] of shelf.read())
        if (place === 'drafted') expect(has.get(identity)).toEqual(there.get(identity))
    }),
    { numRuns: 400 },
  )
  expect(counted.refused).toBeGreaterThan(100)
  expect(counted.swapped).toBeGreaterThan(100)
})
