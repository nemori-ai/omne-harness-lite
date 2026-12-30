import { setImmediate as nextTurn } from 'node:timers/promises'
import { setFlagsFromString } from 'node:v8'
import { runInNewContext } from 'node:vm'
import { expect, it } from 'vitest'
import { ClosedKeep } from '../src/cordis/closed-keep.ts'
import { HeldBlocks } from '../src/cordis/held-blocks.ts'
import { rested } from '../src/cordis/settled-executions.ts'
import { emptySessionView } from '../src/journal/index.ts'

it('what was worked out from the blocks of a book goes when the book rests', async () => {
  setFlagsFromString('--expose-gc')
  const gc = runInNewContext('gc') as () => void
  const book = {
    copy: {},
    view: emptySessionView(),
    published: 3,
    blobs: new HeldBlocks().set('row', '{}'),
    parsed: new Map<string, unknown>(),
    loaded: new Set<string>(),
    settled: new Set<string>(),
    full: new Map<string, unknown>(),
    kept: new ClosedKeep(),
  }
  const memo = new WeakMap<object, object>()
  const body = (() => {
    const made = { record: {} }
    memo.set(book.blobs, made)
    return new WeakRef(made)
  })()
  const alive = async (): Promise<boolean> => {
    await nextTurn()
    gc()
    return body.deref() !== undefined
  }
  expect(await alive()).toBe(true)
  rested(book)
  expect(await alive()).toBe(false)
  expect(book.blobs.size).toBe(0)
})
