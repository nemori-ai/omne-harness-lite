import { createHash, type Hash } from 'node:crypto'
import { basename, dirname, isAbsolute, join, relative, sep } from 'node:path'
import { workspaceCodec } from '@omne-harness/legal-identity'
import { lineChanges, type LineChanges } from '@omne-harness/line-changes'
import type {
  FileContentDigest,
  FileStamp,
  ToolCallDirectory,
  ToolFileTouch,
  ToolFileTouches,
} from '@omne-harness/tool-contract'
import { FILE_TOUCH_LIMIT } from '@omne-harness/tool-contract/provider'

/** What a file held when this call read it to its end; `bytes` only while it is small enough to compare. */
export type KnownContent = Readonly<{
  digest: FileContentDigest
  version: string
  bytes: Uint8Array | null
}>

type Reading = {
  readonly version: string
  readonly hash: Hash
  next: number
  held: Uint8Array[] | null
  bytes: number
}

export const COMPARED_BYTES = 4 * 1024 * 1024
/** Of all the changes of one call; past it only the places are told. */
const TEXT_LINES = 400

export const digestOf = (bytes: Uint8Array): FileContentDigest =>
  `sha256:${createHash('sha256').update(bytes).digest('hex')}`

const textOf = (bytes: Uint8Array): string | null => {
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

/** The latest first, and of the reads of one file only the last. */
function backwards(files: readonly ToolFileTouch[]): readonly ToolFileTouch[] {
  const read = new Set<string>()
  const kept: ToolFileTouch[] = []
  for (const file of files.toReversed()) {
    if (file.kind === 'read' && read.has(file.path)) continue
    if (file.kind === 'read') read.add(file.path)
    kept.push(file)
  }
  return kept
}

/** What was read of each file, page by page, once it was read to its end. */
function createKnownContents() {
  const readings = new Map<string, Reading>()
  const known = new Map<string, KnownContent>()
  return {
    known,
    page(
      path: string,
      offset: number,
      page: Readonly<{ version: string; bytes: Uint8Array; eof: boolean }>,
    ): void {
      const current = readings.get(path)
      const isNext = current?.version === page.version && current.next === offset
      if (offset !== 0 && !isNext) return
      const reading: Reading =
        offset === 0 || current === undefined
          ? { version: page.version, hash: createHash('sha256'), next: 0, held: [], bytes: 0 }
          : current
      reading.hash.update(page.bytes)
      reading.next += page.bytes.byteLength
      reading.bytes += page.bytes.byteLength
      if (reading.bytes > COMPARED_BYTES) reading.held = null
      else reading.held?.push(page.bytes)
      if (!page.eof) {
        readings.set(path, reading)
        return
      }
      readings.delete(path)
      known.set(path, {
        digest: `sha256:${reading.hash.digest('hex')}`,
        version: page.version,
        bytes: reading.held === null ? null : Buffer.concat(reading.held),
      })
    },
  }
}

type Done = Readonly<{ atMs: number; stamp: FileStamp | null }>

export type FileTouches = ReturnType<typeof createFileTouches>

export function createFileTouches(pinned: ToolCallDirectory | undefined) {
  const root = pinned?.workspace == null ? undefined : pinned.path
  const { known, page } = createKnownContents()
  const files: ToolFileTouch[] = []
  const linesBetween = createLineComparison()
  let textLines = 0

  /** The way down from the root, by the directory the facility says it opened; none for what is outside. */
  function placed(path: string, opened: readonly string[]): string | undefined {
    const directory = dirname(path)
    const real = opened.includes(directory)
      ? directory
      : opened.length === 1
        ? opened[0]
        : undefined
    if (root === undefined || real === undefined) return undefined
    const down = relative(root, join(real, basename(path)))
    return down === '' || down === '..' || down.startsWith(`..${sep}`) || isAbsolute(down)
      ? undefined
      : down.split(sep).join('/')
  }

  function bounded(lines: LineChanges | null): LineChanges | null {
    if (lines === null) return null
    const count = linesTold(lines)
    if (textLines + count > TEXT_LINES) return placesOnly(lines)
    textLines += count
    return lines
  }

  return {
    enabled: root !== undefined,
    known: (path: string) => known.get(path),
    page,

    read(
      path: string,
      opened: readonly string[],
      { atMs, version, stamp }: Done & Readonly<{ version: string }>,
    ): void {
      const at = placed(path, opened)
      if (at === undefined) return
      const content = known.get(path)
      files.push({
        kind: 'read',
        atMs,
        path: at,
        version: content?.version === version ? content.digest : null,
        stamp,
      })
    },

    written(
      path: string,
      opened: readonly string[],
      change: Readonly<{
        before: KnownContent | FileContentDigest | 'absent' | null
        bytes: Uint8Array | null
      }> &
        Done,
    ): void {
      known.delete(path)
      const at = placed(path, opened)
      if (at === undefined) return
      const { atMs, before, bytes, stamp } = change
      const old =
        before === 'absent'
          ? new Uint8Array()
          : typeof before === 'object' && before !== null
            ? before.bytes
            : null
      files.push({
        kind: 'written',
        atMs,
        path: at,
        before: typeof before === 'object' && before !== null ? before.digest : before,
        version: bytes === null ? null : digestOf(bytes),
        stamp,
        lines: bytes === null ? null : bounded(linesBetween(old, bytes)),
      })
    },

    moved(
      move: Readonly<{ from: string; to: string }>,
      opened: readonly string[],
      found: Readonly<{ isDirectory: boolean }> & Done,
    ): void {
      const [from, to] = [placed(move.from, opened), placed(move.to, opened)]
      known.delete(move.from)
      known.delete(move.to)
      if (from !== undefined && to !== undefined)
        files.push({ kind: 'moved', from, path: to, ...found })
      else if (from !== undefined)
        files.push({
          kind: 'removed',
          atMs: found.atMs,
          path: from,
          isDirectory: found.isDirectory,
          before: null,
        })
      else if (to !== undefined && !found.isDirectory)
        files.push({
          kind: 'written',
          atMs: found.atMs,
          path: to,
          before: null,
          version: null,
          stamp: found.stamp,
          lines: null,
        })
    },

    removed(
      path: string,
      opened: readonly string[],
      { atMs, isDirectory }: Readonly<{ atMs: number; isDirectory: boolean }>,
    ): void {
      const at = placed(path, opened)
      const before = known.get(path)?.digest ?? null
      known.delete(path)
      if (at !== undefined) files.push({ kind: 'removed', atMs, path: at, isDirectory, before })
    },

    leftOut: (): boolean =>
      files.length > FILE_TOUCH_LIMIT &&
      backwards(files)
        .slice(FILE_TOUCH_LIMIT)
        .some(({ kind }) => kind !== 'read'),

    receipt(): ToolFileTouches | undefined {
      if (pinned?.workspace == null || files.length === 0) return undefined
      const workspace = workspaceCodec.encode(pinned.workspace.id)
      if (!workspace.ok) return undefined
      return {
        workspace: workspace.value,
        instance: pinned.workspace.instance,
        files: backwards(files).slice(0, FILE_TOUCH_LIMIT).reverse(),
      }
    },
  }
}

const observed = new WeakMap<object, FileTouches>()

export const rememberFileTouches = (environment: object, touches: FileTouches): void =>
  void observed.set(environment, touches)

export const fileTouchesOf = (environment: unknown): ToolFileTouches | undefined =>
  typeof environment === 'object' && environment !== null
    ? observed.get(environment)?.receipt()
    : undefined

export const changesLeftOut = (environment: unknown): boolean =>
  typeof environment === 'object' &&
  environment !== null &&
  (observed.get(environment)?.leftOut() ?? false)
