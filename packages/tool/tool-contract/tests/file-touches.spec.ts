import { expect, it } from 'vitest'
import {
  defaultResultPolicy,
  FILE_TOUCH_LIMIT,
  isToolFileTouches,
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
const moved = { kind: 'moved', atMs: 3, from: 'a', path: 'b', isDirectory: true, stamp: null }
const removed = { kind: 'removed', atMs: 4, path: 'a', isDirectory: false, before: null }
const touches = (...files: unknown[]) => ({ workspace: 'wsp_1', instance: 'wsi_1', files })

it('takes what a call read, wrote, moved and removed, in a result and by itself', () => {
  const all = touches(read, written, { ...written, before: digest, lines: null }, moved, removed)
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
  ['a time that is none', { ...read, atMs: null }],
  ['a kind that is not known', { ...read, kind: 'seen' }],
  ['a size that is none', { ...read, stamp: { ...stamp, sizeBytes: -1 } }],
  ['lines that are none', { ...written, lines: { places: [{}], more: 0 } }],
])('takes no %s', (_, file) => {
  expect(isToolFileTouches(touches(file))).toBe(false)
})

it('takes no more files than one call tells of', () => {
  const many = (count: number) => touches(...Array.from({ length: count }, () => removed))
  expect(isToolFileTouches(many(FILE_TOUCH_LIMIT))).toBe(true)
  expect(isToolFileTouches(many(FILE_TOUCH_LIMIT + 1))).toBe(false)
})
