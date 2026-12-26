import { expect, it } from 'vitest'
import {
  defaultResultPolicy,
  FILE_TOUCH_LIMIT,
  isToolFileTouches,
  tellsOfChange,
} from '@omne-harness/tool-contract/provider'

const digest = `sha256:${'a'.repeat(64)}`
const stamp = { sizeBytes: 3, modifiedMs: 1.5 }
const span = { start: 0, count: 1 }
const lines = {
  places: [{ before: span, after: span, text: { removed: ['a'], added: ['b'] } }],
  more: 0,
}
const read = { kind: 'read', atMs: 1, path: 'src/a.ts', version: digest, stamp }
const written = {
  kind: 'written',
  atMs: 2,
  path: 'src/a.ts',
  before: 'absent',
  version: digest,
  stamp: null,
  lines,
}
const onUnseen = { ...written, isPartlySeen: true }
const moved = { kind: 'moved', atMs: 3, from: 'a', path: 'b', isDirectory: true, stamp: null }
const removed = { kind: 'removed', atMs: 4, path: 'a', isDirectory: false, before: null }
const inInstance = (instance: string, files: readonly unknown[]) => ({
  workspace: 'wsp_1',
  instance,
  files,
})
const touches = (...files: unknown[]) => ({
  instances: [inInstance('wsi_1', files)],
  isWhole: true,
})

it('takes what a call read, wrote, moved and removed, in a result and by itself', () => {
  const all = touches(
    read,
    written,
    { ...written, before: digest, lines: null },
    onUnseen,
    moved,
    removed,
  )
  expect(isToolFileTouches(all)).toBe(true)
  const result = {
    content: [],
    data: { kind: 'none' },
    original: { kind: 'none' },
    attachments: [],
    fileTouches: all,
  }
  expect(defaultResultPolicy.judgeResult(result as never)).toEqual({ ok: result })
  expect(
    defaultResultPolicy.judgeResult({ ...result, fileTouches: touches({ kind: 'read' }) } as never),
  ).toHaveProperty('failure')
})

it.each([
  ['a path out of the instance', { ...read, path: '../a' }],
  ['a path from the root of the system', { ...read, path: '/a' }],
  ['a digest that is none', { ...read, version: 'sha256:a' }],
  ['a field that is not known', { ...read, more: 1 }],
  ['a mark that is not true', { ...written, isPartlySeen: false }],
  ['a time that is none', { ...read, atMs: null }],
  ['a kind that is not known', { ...read, kind: 'seen' }],
  ['a size that is none', { ...read, stamp: { ...stamp, sizeBytes: -1 } }],
  ['lines that are none', { ...written, lines: { places: [{}], more: 0 } }],
])('takes no %s', (_, file) => {
  expect(isToolFileTouches(touches(file))).toBe(false)
})

it('takes no more files than one call tells of, over all of its instances', () => {
  const many = (first: number, second: number) => ({
    instances: [first, second].map((length, index) =>
      inInstance(
        `wsi_${index}`,
        Array.from({ length }, () => removed),
      ),
    ),
    isWhole: true,
  })
  expect(isToolFileTouches(many(FILE_TOUCH_LIMIT - 1, 1))).toBe(true)
  expect(isToolFileTouches(many(FILE_TOUCH_LIMIT, 1))).toBe(false)
})

it.each([
  ['says each instance once', [inInstance('a', [read]), inInstance('b', [read])], true, true],
  ['says no instance twice', [inInstance('a', [read]), inInstance('a', [removed])], true, false],
  ['says no instance without a file of it', [inInstance('a', [])], true, false],
  ['is not there when there is nothing to say', [], true, false],
  ['may say only that something is not known', [], false, true],
])('%s', (_, instances, isWhole, isTaken) => {
  expect(isToolFileTouches({ instances, isWhole })).toBe(isTaken)
})

it('tells of a change when something was changed, or may have been', () => {
  expect(tellsOfChange(undefined)).toBe(false)
  expect(tellsOfChange(touches(read) as never)).toBe(false)
  for (const change of [written, moved, removed])
    expect(tellsOfChange(touches(read, change) as never)).toBe(true)
  expect(tellsOfChange({ instances: [], isWhole: false })).toBe(true)
})
