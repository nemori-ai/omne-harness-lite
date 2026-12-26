import { isLineChanges, type LineChanges } from '@omne-harness/line-changes'
import { fail, succeed } from '@omne-harness/operation-result'
import {
  bool,
  filled,
  list,
  literal,
  nonNegativeSafeInteger,
  nullable,
  record,
  reject,
  variant,
  yes,
  type Check,
} from './shape.ts'

/** `sha256:` and the digest of the whole content. */
export type FileContentDigest = `sha256:${string}`

export type FileStamp = Readonly<{ sizeBytes: number; modifiedMs: number }>

/** One thing a call did with a file of its workspace. Null stands for what the host could not tell. */
export type ToolFileTouch = Readonly<{
  /** When a read was begun, or a change was done. */
  atMs: number
}> &
  (
    | Readonly<{
        kind: 'read'
        path: string
        version: FileContentDigest | null
        stamp: FileStamp | null
      }>
    | Readonly<{
        kind: 'written'
        path: string
        before: FileContentDigest | 'absent' | null
        version: FileContentDigest | null
        stamp: FileStamp | null
        lines: LineChanges | null
        /** Something of what it holds now was never shown to whoever the call works for. */
        isPartlySeen?: true
      }>
    | Readonly<{
        kind: 'moved'
        from: string
        path: string
        isDirectory: boolean
        stamp: FileStamp | null
      }>
    | Readonly<{
        kind: 'removed'
        path: string
        isDirectory: boolean
        before: FileContentDigest | null
      }>
  )

/** In the order they were done. Paths go down from the root of the instance, their parts joined by `/`. */
export type ToolInstanceTouches = Readonly<{
  workspace: string
  instance: string
  files: readonly ToolFileTouch[]
}>

/** Each instance once. Not whole: something else was changed, or may have been, and it is not known which file. */
export type ToolFileTouches = Readonly<{
  instances: readonly ToolInstanceTouches[]
  isWhole: boolean
}>

export const FILE_TOUCH_LIMIT = 1_000

export const tellsOfChange = (touches: ToolFileTouches | undefined): boolean =>
  touches !== undefined &&
  (!touches.isWhole ||
    touches.instances.some(({ files }) => files.some(({ kind }) => kind !== 'read')))

const DIGEST = /^sha256:[0-9a-f]{64}$/u
const digest: Check<FileContentDigest> = (value, at) =>
  typeof value === 'string' && DIGEST.test(value)
    ? succeed(value as FileContentDigest)
    : reject(at, 'digest')

const isPart = (part: string) => part !== '' && part !== '.' && part !== '..'
const path: Check<string> = (value, at) =>
  typeof value === 'string' && !value.includes('\0') && value.split('/').every(isPart)
    ? succeed(value)
    : reject(at, 'path')

const time: Check<number> = (value, at) =>
  typeof value === 'number' && Number.isFinite(value) ? succeed(value) : reject(at, 'time')

const lines: Check<LineChanges> = (value, at) =>
  isLineChanges(value) ? succeed(structuredClone(value)) : reject(at, 'line-changes')

const stamp = nullable(record({ sizeBytes: nonNegativeSafeInteger, modifiedMs: time }))

const before: Check<FileContentDigest | 'absent' | null> = (value, at) =>
  value === null || value === 'absent' ? succeed(value) : digest(value, at)

const touch: Check<ToolFileTouch> = variant('kind', {
  read: record({ kind: literal('read'), atMs: time, path, version: nullable(digest), stamp }),
  written: record(
    {
      kind: literal('written'),
      atMs: time,
      path,
      before,
      version: nullable(digest),
      stamp,
      lines: nullable(lines),
    },
    { isPartlySeen: yes },
  ),
  moved: record({
    kind: literal('moved'),
    atMs: time,
    from: path,
    path,
    isDirectory: bool,
    stamp,
  }),
  removed: record({
    kind: literal('removed'),
    atMs: time,
    path,
    isDirectory: bool,
    before: nullable(digest),
  }),
})

const touches: Check<ToolFileTouches> = record({
  instances: list(record({ workspace: filled, instance: filled, files: list(touch) })),
  isWhole: bool,
})

export const fileTouches: Check<ToolFileTouches> = (value, at) => {
  const checked = touches(value, at)
  if ('failure' in checked) return checked
  const { instances, isWhole } = checked.ok
  const refused = (reason: string) => fail({ field: `${at}.instances`, reason })
  const count = instances.reduce((sum, { files }) => sum + files.length, 0)
  if (count > FILE_TOUCH_LIMIT) return refused('length')
  if (instances.some(({ files }) => files.length === 0) || (count === 0 && isWhole))
    return refused('empty')
  return new Set(instances.map(({ instance }) => instance)).size === instances.length
    ? checked
    : refused('duplicate')
}

export const isToolFileTouches = (value: unknown): value is ToolFileTouches =>
  'ok' in fileTouches(value, 'fileTouches')
