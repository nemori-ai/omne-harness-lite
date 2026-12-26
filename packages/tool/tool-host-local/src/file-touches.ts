import { createHash } from 'node:crypto'
import { basename, dirname, join } from 'node:path'
import { segmentsBelow } from '@omne-harness/execution-environment-contract'
import { workspaceCodec } from '@omne-harness/legal-identity'
import { lineChanges, type LineChanges } from '@omne-harness/line-changes'
import type {
  FileContentDigest,
  FileStamp,
  ToolCallDirectory,
  ToolFileTouch,
  ToolFileTouches,
} from '@omne-harness/tool-contract'
import { FILE_TOUCH_LIMIT, ownerOf, type OwnedPath } from '@omne-harness/tool-contract/provider'
import { HOST_PATHS } from './host-paths.ts'
import {
  COMPARED_BYTES,
  createKnownContents,
  type KnownContent,
  type Look,
} from './known-contents.ts'
import type { SeenContents } from './seen-contents.ts'

/** Of all the changes of one call; past it only the places are told. */
const TEXT_LINES = 400

export const digestOf = (bytes: Uint8Array): FileContentDigest =>
  `sha256:${createHash('sha256').update(bytes).digest('hex')}`

export const textOf = (bytes: Uint8Array): string | null => {
  try {
    return new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes)
  } catch {
    return null
  }
}

/** Half a second for one call: past that, and past so many bytes, nobody says which lines, rather than say others. */
const MOST_STEPS = 16_000_000

function createLineComparison() {
  const spent = { steps: 0 }
  let room = 2 * COMPARED_BYTES
  return (before: Uint8Array | null, after: Uint8Array): LineChanges | null => {
    if (before === null || after.byteLength > COMPARED_BYTES) return null
    room -= before.byteLength + after.byteLength
    if (room < 0 || spent.steps >= MOST_STEPS) return null
    const [old, now] = [textOf(before), textOf(after)]
    return old === null || now === null ? null : lineChanges(old, now, spent)
  }
}

const placesOnly = (lines: LineChanges): LineChanges => ({
  ...lines,
  places: lines.places.map(place => ({ ...place, text: null })),
})

const linesTold = (lines: LineChanges) =>
  lines.places.reduce(
    (sum, { text }) => sum + (text === null ? 0 : text.removed.length + text.added.length),
    0,
  )

type Touch = Readonly<{
  workspace: OwnedPath['workspace']
  touch: ToolFileTouch
  /** The path of a write as the call gave it. */
  given?: string
}>
type Placed = Readonly<{ workspace: OwnedPath['workspace']; path: string }>
type Place = Placed | 'outside' | 'not-known'

const isIn = (place: Place): place is Placed => typeof place === 'object'

/** The latest first, and of the reads of one file only the last. */
function backwards(touches: readonly Touch[]): readonly Touch[] {
  const read = new Set<string>()
  const kept: Touch[] = []
  for (const done of touches.toReversed()) {
    const key = `${done.workspace.instance}/${done.touch.path}`
    if (done.touch.kind === 'read' && read.has(key)) continue
    if (done.touch.kind === 'read') read.add(key)
    kept.push(done)
  }
  return kept
}

function byInstance(touches: readonly Touch[]): ToolFileTouches['instances'] {
  const grouped = new Map<string, { workspace: string; instance: string; files: ToolFileTouch[] }>()
  for (const { workspace, touch } of touches) {
    const { id, instance } = workspace
    const encoded = workspaceCodec.encode(id)
    if (!encoded.ok) continue
    const group = grouped.get(instance) ?? { workspace: encoded.value, instance, files: [] }
    grouped.set(instance, group)
    group.files.push(touch)
  }
  return [...grouped.values()]
}

/** The directories a facility says it went by. One alone is that of every path, wherever a link led, when all are named in one. */
export type Opened = Readonly<{ directories: readonly string[]; isOne: boolean }>

export const openedFor = (directories: readonly string[], paths: readonly string[]): Opened => ({
  directories,
  isOne: directories.length === 1 && new Set(paths.map(path => dirname(path))).size === 1,
})

function createPlacing(roots: ToolCallDirectory['roots']) {
  function realOf(path: string, opened: Opened): string | undefined {
    const directory = dirname(path)
    const { directories, isOne } = opened
    const real = directories.includes(directory) ? directory : isOne ? directories[0] : undefined
    return real === undefined ? undefined : join(real, basename(path))
  }

  function placed(path: string, opened: Opened): Place {
    const real = realOf(path, opened)
    if (real === undefined) return 'not-known'
    const owner = ownerOf(roots, real, HOST_PATHS)
    if (owner === null || owner.below.length === 0) return 'outside'
    return { workspace: owner.workspace, path: owner.below.join('/') }
  }

  const holdsWholeInstance = (path: string, opened: Opened): boolean => {
    const real = realOf(path, opened)
    return roots.some(
      ({ workspace }) =>
        workspace !== null &&
        real !== undefined &&
        segmentsBelow(real, workspace.root, HOST_PATHS) !== undefined,
    )
  }

  return { placed, holdsWholeInstance }
}

type Done = Readonly<{ atMs: number; stamp: FileStamp | null }>

function markPartlySeen(done: Touch[], path: string): void {
  const at = done.findLastIndex(({ given, touch }) => given === path && touch.kind === 'written')
  const last = done[at]
  if (last?.touch.kind === 'written')
    done[at] = { ...last, touch: { ...last.touch, isPartlySeen: true } }
}

function receiptOf(done: readonly Touch[], isSure: boolean): ToolFileTouches | undefined {
  const latest = backwards(done)
  const isCut = latest.slice(FILE_TOUCH_LIMIT).some(({ touch }) => touch.kind !== 'read')
  const instances = byInstance(latest.slice(0, FILE_TOUCH_LIMIT).reverse())
  const isWhole = isSure && !isCut
  return instances.length === 0 && isWhole ? undefined : { instances, isWhole }
}

export type FileTouches = ReturnType<typeof createFileTouches>

export function createFileTouches(pinned: ToolCallDirectory | undefined, contents?: SeenContents) {
  const roots = pinned?.roots ?? []
  const { placed, holdsWholeInstance } = createPlacing(roots)
  const { known, page, at: contentAt, looked, lookAt } = createKnownContents()
  const done: Touch[] = []
  const linesBetween = createLineComparison()
  let textLines = 0
  let underWay = 0
  let isUnsure = false

  function changeAt(path: string, opened: Opened): Placed | undefined {
    const at = placed(path, opened)
    if (at === 'not-known') isUnsure = true
    return isIn(at) ? at : undefined
  }

  const add = ({ workspace }: Placed, touch: ToolFileTouch, given?: string) =>
    void done.push({ workspace, touch, ...(given === undefined ? {} : { given }) })

  function bounded(lines: LineChanges | null): LineChanges | null {
    if (lines === null) return null
    const count = linesTold(lines)
    if (textLines + count > TEXT_LINES) return placesOnly(lines)
    textLines += count
    return lines
  }

  function read(path: string, opened: Opened, { atMs, version, stamp }: Look['found']): void {
    const at = placed(path, opened)
    if (!isIn(at)) return
    const content = contentAt(path, version)
    if (content?.bytes) contents?.keep(content.digest, content.bytes)
    add(at, { kind: 'read', atMs, path: at.path, version: content?.digest ?? null, stamp })
  }

  return {
    enabled: roots.some(({ workspace }) => workspace !== null),
    known: (path: string) => known.get(path),
    page,
    read,
    looked,

    lookedAt(path: string) {
      const look = lookAt(path)
      const content = look && contentAt(path, look.found.version)
      const at = look && placed(path, look.opened)
      return content && at && isIn(at) ? { ...at, content } : undefined
    },

    shown(path: string): void {
      const { opened, found } = lookAt(path) ?? {}
      if (opened && found) read(path, opened, found)
    },

    notAllShown: (path: string) => markPartlySeen(done, path),

    written(
      path: string,
      opened: Opened,
      change: Readonly<{
        before: KnownContent | FileContentDigest | 'absent' | null
        bytes: Uint8Array | null
      }> &
        Done,
    ): void {
      known.delete(path)
      const at = changeAt(path, opened)
      if (at === undefined) return
      const { atMs, before, bytes, stamp } = change
      const version = bytes && digestOf(bytes)
      if (bytes && version) contents?.keep(version, bytes)
      const old =
        before === 'absent'
          ? new Uint8Array()
          : typeof before === 'object' && before !== null
            ? before.bytes
            : null
      const touch = {
        kind: 'written',
        atMs,
        path: at.path,
        before: typeof before === 'object' && before !== null ? before.digest : before,
        version,
        stamp,
        lines: bytes === null ? null : bounded(linesBetween(old, bytes)),
      } as const
      add(at, touch, path)
    },

    moved(
      move: Readonly<{ from: string; to: string }>,
      opened: Opened,
      found: Readonly<{ isDirectory: boolean | null }> & Done,
    ): void {
      const [from, to] = [changeAt(move.from, opened), changeAt(move.to, opened)]
      if (holdsWholeInstance(move.from, opened)) isUnsure = true
      known.delete(move.from)
      known.delete(move.to)
      const { atMs, stamp } = found
      const isDirectory = found.isDirectory ?? false
      if (from !== undefined && to?.workspace.instance === from.workspace.instance) {
        add(to, { kind: 'moved', atMs, from: from.path, path: to.path, isDirectory, stamp })
        return
      }
      if (from !== undefined)
        add(from, { kind: 'removed', atMs, path: from.path, isDirectory, before: null })
      if (to === undefined) return
      if (found.isDirectory !== false) isUnsure = true
      else
        add(to, {
          kind: 'written',
          atMs,
          path: to.path,
          before: null,
          version: null,
          stamp,
          lines: null,
        })
    },

    removed(
      path: string,
      opened: Opened,
      { atMs, isDirectory }: Readonly<{ atMs: number; isDirectory: boolean }>,
    ): void {
      const at = changeAt(path, opened)
      const before = known.get(path)?.digest ?? null
      known.delete(path)
      if (holdsWholeInstance(path, opened)) isUnsure = true
      if (at !== undefined) add(at, { kind: 'removed', atMs, path: at.path, isDirectory, before })
    },

    unsure: () => void (isUnsure = true),

    /** While a change is under way, what is told is not whole. */
    async changing<T>(change: () => Promise<T>): Promise<T> {
      underWay += 1
      try {
        return await change()
      } finally {
        underWay -= 1
      }
    },

    receipt: () => receiptOf(done, !isUnsure && underWay === 0),
  }
}

const observed = new WeakMap<object, FileTouches>()

export const rememberFileTouches = (environment: object, touches: FileTouches): void =>
  void observed.set(environment, touches)

export const fileTouchesOf = (environment: unknown): ToolFileTouches | undefined =>
  typeof environment === 'object' && environment !== null
    ? observed.get(environment)?.receipt()
    : undefined
