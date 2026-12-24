import {
  openedFile,
  stepDraft,
  storedDraft,
  type StoredDraft,
} from '@omne-harness/file-view-contract'
import { expect, it, vi } from 'vitest'
import type { DeviceDrafts } from '../src/model/device-drafts.ts'
import { DraftShelf } from '../src/model/draft-shelf.ts'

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
    write: async (identity, draft) => {
      log.push(`write ${(draft as StoredDraft).draft as string}`)
      await state.wait
      if (state.isFull) throw new Error('quota')
      has.set(identity, draft)
    },
    remove: async identity => {
      log.push('remove')
      has.delete(identity)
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
  expect(shelf.read().get('f')).toBe('on-device')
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
  expect(shelf.read().get('f')).toBe('on-device')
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
  await vi.waitFor(() => expect([...shelf.read()]).toEqual([['one', 'on-device']]))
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
  expect([has.get('f'), shelf.read().get('f')]).toEqual([strange, 'on-device'])
  shelf.keep('f', draftOf('2'))
  await shelf.giveUp('f')
  await settled()
  expect([has.get('f'), shelf.read().get('f')]).toEqual([draftOf('2'), 'on-device'])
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
