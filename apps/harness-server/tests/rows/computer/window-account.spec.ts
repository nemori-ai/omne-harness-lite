import { mkdtempSync, realpathSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { KeptSide } from '@omne-harness/computer'
import type { SqlStorage } from '@omne-harness/sql-contract'
import { createSqliteStorage } from '@omne-harness/sqlite-provider'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { windowAccount } from '../../../src/rows/computer/window-account.ts'
import { productionStorageCatalog } from '../../../src/rows/storage/production-catalog.ts'
import { providerConfig } from '../storage/fixtures/tree.ts'

const TAKEN: KeptSide = {
  hold: { holder: 'person', locked: true, operating: true, why: 'person', token: null },
  word: { name: 'app#1|7/m/1/taken', what: 'taken' },
  interrupted: false,
  returnAfterMs: 1_800_000,
}
const ASKED: KeptSide = {
  hold: { holder: 'person', locked: false, operating: false, why: 'card', token: 'call-1' },
  word: null,
  interrupted: true,
  returnAfterMs: null,
}

const undo: (() => unknown)[] = []
let storage: SqlStorage
const warned: string[] = []
const account = (of: () => SqlStorage | undefined = () => storage) =>
  windowAccount(of, why => void warned.push(why))

beforeAll(async () => {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'computer-windows-')))
  undo.push(() => rmSync(root, { recursive: true, force: true }))
  const made = await createSqliteStorage({
    config: providerConfig(root),
    materials: await productionStorageCatalog(),
    closeLeases: { admit: () => ({}), release() {} },
  })
  if (made.kind !== 'created') throw new Error(JSON.stringify(made))
  undo.unshift(() => made.control.close({ initiator: 'disposal' }))
  storage = made.storage
  // The whole schema of the product is laid out here.
}, 60_000)
afterAll(async () => {
  for (const each of undo) await each()
})

describe('the account of the windows and the locks', () => {
  it('outlives the one who keeps it, and takes nothing more from one who no longer does', async () => {
    const first = account()
    expect(await first.window('app#1|7', 'mine')).toBe(false)
    expect(await first.read()).toEqual({ windows: {}, sides: {}, locks: {}, ways: [] })
    expect(await first.window('app#1|7', 'mine')).toBe(true)
    expect(await first.window('app#1|8', 'mine')).toBe(true)
    expect(await first.window('app#1|8', 'other')).toBe(true)

    expect(await first.side('app#1|7', TAKEN)).toBe(true)
    expect(await first.side('app#1|8', ASKED)).toBe(true)
    expect(await first.lock('l1', ['s'])).toBe(true)
    expect(await first.way('native pick', 'front')).toBe(true)
    expect(await first.way('native pick', 'order')).toBe(true)

    const second = account()
    expect(await second.read()).toEqual({
      windows: { 'app#1|7': 'mine', 'app#1|8': 'other' },
      sides: { 'app#1|7': TAKEN, 'app#1|8': ASKED },
      locks: { l1: ['s'] },
      ways: ['native pick'],
    })
    expect(await first.way('native pick', null)).toBe(false)
    expect(await second.way('page click', 'order')).toBe(true)
    expect(await second.way('page click', null)).toBe(true)
    expect(await second.lock('l1', [])).toBe(true)
    expect(await second.lock('l2', ['s', 't'])).toBe(true)
    expect(await second.lock('l1', null)).toBe(true)
    expect(await first.lock('l2', null)).toBe(false)
    expect(await first.window('app#1|7', null)).toBe(false)
    expect(await first.side('app#1|7', null)).toBe(false)
    expect(await second.side('app#1|8', null)).toBe(true)
    expect(await second.window('app#1|8', null)).toBe(true)
    expect(await account().read()).toEqual({
      windows: { 'app#1|7': 'mine' },
      sides: { 'app#1|7': TAKEN },
      locks: { l2: ['s', 't'] },
      ways: ['native pick'],
    })
    expect(await second.window('app#1|9', 'mine')).toBe(false)
    expect(warned).toEqual([])
  })

  it('is not read, and keeps nothing, while the storage is away or fails, and is once it answers', async () => {
    let now: SqlStorage | undefined
    const later = account(() => now)
    expect(await later.read()).toBeUndefined()
    now = { ...storage, registerCombination: () => Promise.reject(new Error('down')) }
    expect(await later.read()).toBeUndefined()
    expect(warned.join()).toContain('down')
    now = storage
    expect(await later.read()).toMatchObject({ windows: { 'app#1|7': 'mine' } })
  })
})
