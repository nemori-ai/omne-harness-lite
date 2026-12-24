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

function linesBetween(before: Uint8Array | null, after: Uint8Array): LineChanges | null {
  if (before === null || after.byteLength > COMPARED_BYTES) return null
  const [old, now] = [textOf(before), textOf(after)]
  return old === null || now === null ? null : lineChanges(old, now)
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

export const withoutLines = (touches: ToolFileTouches): ToolFileTouches => ({
  ...touches,
  files: touches.files.map(file => (file.kind === 'written' ? { ...file, lines: null } : file)),
})

/** The last ones, and of the reads of one file only the last. */
function latest(files: readonly ToolFileTouch[]): readonly ToolFileTouch[] {
  const read = new Set<string>()
  const kept: ToolFileTouch[] = []
  for (const file of files.toReversed()) {
    if (file.kind === 'read' && read.has(file.path)) continue
    if (file.kind === 'read') read.add(file.path)
    kept.push(file)
  }
  return kept.slice(0, FILE_TOUCH_LIMIT).reverse()
}

/** Those of one instance: a call and the calls it made are pinned to the same one. */
export function joinedTouches(
  all: readonly (ToolFileTouches | undefined)[],
): ToolFileTouches | undefined {
  const [first, ...rest] = all.filter(each => each !== undefined)
  if (first === undefined) return undefined
  const same = rest.filter(
    each => each.workspace === first.workspace && each.instance === first.instance,
  )
  return { ...first, files: latest([first, ...same].flatMap(each => each.files)) }
}

export type FileTouches = ReturnType<typeof createFileTouches>

export function createFileTouches(pinned: ToolCallDirectory | undefined) {
  const root = pinned?.workspace == null ? undefined : pinned.path
  const readings = new Map<string, Reading>()
  const known = new Map<string, KnownContent>()
  const files: ToolFileTouch[] = []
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

    read(path: string, opened: readonly string[], version: string, stamp: FileStamp | null): void {
      const at = placed(path, opened)
      if (at === undefined) return
      const content = known.get(path)
      files.push({
        kind: 'read',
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
        stamp: FileStamp | null
      }>,
    ): void {
      known.delete(path)
      const at = placed(path, opened)
      if (at === undefined) return
      const { before, bytes, stamp } = change
      const old =
        before === 'absent'
          ? new Uint8Array()
          : typeof before === 'object' && before !== null
            ? before.bytes
            : null
      files.push({
        kind: 'written',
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
      found: Readonly<{ isDirectory: boolean; stamp: FileStamp | null }>,
    ): void {
      const [from, to] = [placed(move.from, opened), placed(move.to, opened)]
      known.delete(move.from)
      known.delete(move.to)
      if (from !== undefined && to !== undefined)
        files.push({ kind: 'moved', from, path: to, ...found })
      else if (from !== undefined)
        files.push({ kind: 'removed', path: from, isDirectory: found.isDirectory, before: null })
      else if (to !== undefined && !found.isDirectory)
        files.push({
          kind: 'written',
          path: to,
          before: null,
          version: null,
          stamp: found.stamp,
          lines: null,
        })
    },

    removed(path: string, opened: readonly string[], isDirectory: boolean): void {
      const at = placed(path, opened)
      const before = known.get(path)?.digest ?? null
      known.delete(path)
      if (at !== undefined) files.push({ kind: 'removed', path: at, isDirectory, before })
    },

    receipt(): ToolFileTouches | undefined {
      if (pinned?.workspace == null || files.length === 0) return undefined
      const workspace = workspaceCodec.encode(pinned.workspace.id)
      if (!workspace.ok) return undefined
      return {
        workspace: workspace.value,
        instance: pinned.workspace.instance,
        files: latest(files),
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

type OfChildren = (mayHaveEarlier: boolean) => Promise<readonly ToolFileTouches[]>
const ofChildren = new WeakMap<object, OfChildren>()

/** What the calls did that a program has made, those of its earlier segments among them, once it is over. */
export const rememberChildTouches = (context: object, touches: OfChildren): void =>
  void ofChildren.set(context, touches)

export const childTouchesOf = async (
  context: object,
  mayHaveEarlier: boolean,
): Promise<readonly ToolFileTouches[]> =>
  (await ofChildren
    .get(context)?.(mayHaveEarlier)
    .catch(() => undefined)) ?? []
