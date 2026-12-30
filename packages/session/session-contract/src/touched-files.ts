import type { ToldMark } from './told-files.ts'

/** Null stands for what the host of the call could not tell. */
export type FileMark = Readonly<{
  version: string | null
  stamp: Readonly<{ sizeBytes: number; modifiedMs: number }> | null
}>

export type FileTouch = Readonly<{ atMs: number; path: string }> &
  (
    | Readonly<{ kind: 'seen' } & FileMark>
    | Readonly<{ kind: 'moved'; from: string; isDirectory: boolean } & FileMark>
    | Readonly<{ kind: 'gone'; isDirectory: boolean }>
  )

export type InInstance = Readonly<{ workspace: string; instance: string }>

export type SessionFileTouches = InInstance & Readonly<{ files: readonly FileTouch[] }>

/** As it was the last time. One that is gone keeps out what an earlier call saw and tells only later. */
export type TouchedFile = InInstance &
  Readonly<{
    path: string
    atMs: number
    sinceMs?: number
    told?: ToldMark
  }> &
  (Readonly<{ kind: 'seen' } & FileMark> | Readonly<{ kind: 'gone'; isDirectory: boolean }>)

export const TOUCHED_FILES = 1_000

const isSame = (left: FileMark['stamp'], right: FileMark['stamp']) =>
  left !== null &&
  right !== null &&
  left.sizeBytes === right.sizeBytes &&
  left.modifiedMs === right.modifiedMs

export const isDirectoryGone = (file: TouchedFile) => file.kind === 'gone' && file.isDirectory

export const touchedSince = ({ sinceMs, atMs }: TouchedFile): number => sinceMs ?? atMs

function bare(file: TouchedFile): TouchedFile {
  const { sinceMs: _since, told: _told, ...left } = file
  return left
}

const aboveOf = (path: string): readonly string[] =>
  [...path.matchAll(/\//gu)].map(({ index }) => path.slice(0, index))

/** Calls tell in any order; the time of each touch decides. */
function heldIn(before: readonly TouchedFile[], { workspace, instance }: InInstance) {
  const keyOf = (path: string, isDirectory: boolean) =>
    JSON.stringify([workspace, instance, path, isDirectory])
  const held = new Map(
    before.map(file => [
      JSON.stringify([file.workspace, file.instance, file.path, isDirectoryGone(file)]),
      file,
    ]),
  )
  const isLater = (key: string, atMs: number) => (held.get(key)?.atMs ?? -Infinity) > atMs

  function put(file: TouchedFile, before = held.get(keyOf(file.path, false))): void {
    const key = keyOf(file.path, isDirectoryGone(file))
    const since = Math.min(file.atMs, before === undefined ? file.atMs : touchedSince(before))
    const told = before?.told !== undefined && before.told.atMs >= file.atMs ? before.told : null
    held.delete(key)
    held.set(key, {
      ...bare(file),
      ...(since < file.atMs && !isDirectoryGone(file) ? { sinceMs: since } : {}),
      ...(told === null ? {} : { told }),
    })
  }

  return {
    all: () => [...held.values()].sort((left, right) => left.atMs - right.atMs),
    seen(path: string) {
      const file = held.get(keyOf(path, false))
      return file?.kind === 'seen' ? file : undefined
    },
    hasLater: (path: string, atMs: number) =>
      isLater(keyOf(path, false), atMs) ||
      [path, ...aboveOf(path)].some(directory => isLater(keyOf(directory, true), atMs)),
    see: (path: string, atMs: number, { version, stamp }: FileMark, before?: TouchedFile) =>
      put({ kind: 'seen', workspace, instance, path, atMs, version, stamp }, before),
    touchedAt(path: string, atMs: number): void {
      const key = keyOf(path, false)
      const known = held.get(key)
      if (known !== undefined && atMs < touchedSince(known))
        held.set(key, { ...known, sinceMs: atMs })
    },
    lose: (path: string, atMs: number) =>
      put({ kind: 'gone', workspace, instance, path, atMs, isDirectory: false }),
    loseDirectory(path: string, atMs: number): readonly TouchedFile[] {
      const below = [...held].filter(
        ([, file]) =>
          file.workspace === workspace &&
          file.instance === instance &&
          file.path.startsWith(`${path}/`) &&
          file.atMs <= atMs,
      )
      for (const [key] of below) held.delete(key)
      if (!isLater(keyOf(path, true), atMs))
        put({ kind: 'gone', workspace, instance, path, atMs, isDirectory: true })
      return below.map(([, file]) => file)
    },
  }
}

type Held = ReturnType<typeof heldIn>

function seeIn(
  held: Held,
  { path, atMs, version, stamp }: Extract<FileTouch, { kind: 'seen' }>,
): void {
  const known = held.seen(path)
  const isUnchanged = known !== undefined && isSame(known.stamp, stamp)
  if (!held.hasLater(path, atMs))
    // A part read of a file that has not changed since it was read whole.
    held.see(path, atMs, { version: version ?? (isUnchanged ? known.version : null), stamp })
  else if (isUnchanged && known.version === null) held.see(path, known.atMs, { version, stamp })
  held.touchedAt(path, atMs)
}

function moveIn(held: Held, touch: Extract<FileTouch, { kind: 'moved' }>): void {
  const { from, path, atMs, isDirectory, version, stamp } = touch
  if (isDirectory) {
    for (const file of held.loseDirectory(from, atMs)) {
      const to = `${path}${file.path.slice(from.length)}`
      if (file.kind === 'seen' && !held.hasLater(to, atMs)) held.see(to, atMs, file, file)
    }
    return
  }
  const known = held.seen(from)
  const isMadeAgain = held.hasLater(from, atMs)
  if (!isMadeAgain) held.lose(from, atMs)
  if (!held.hasLater(path, atMs))
    held.see(
      path,
      atMs,
      { version: version ?? (isMadeAgain ? null : (known?.version ?? null)), stamp },
      known,
    )
}

/** What a person showed of a file stands for having read it only where it was not read: else a change since that reading would go untold. */
export function shownFilesAfter(
  before: readonly TouchedFile[],
  shown: readonly (InInstance & Readonly<{ path: string; atMs: number; version: string | null }>)[],
): readonly TouchedFile[] {
  return shown.reduce((files, { workspace, instance, path, atMs, version }) => {
    const held = heldIn(files, { workspace, instance })
    if (version === null || held.seen(path) !== undefined || held.hasLater(path, atMs)) return files
    held.see(path, atMs, { version, stamp: null })
    return held.all().slice(-TOUCHED_FILES)
  }, before)
}

/** The file touched last comes last. Past so many the ones before count as never touched. */
export function touchedFilesAfter(
  before: readonly TouchedFile[],
  { files, ...place }: SessionFileTouches,
): readonly TouchedFile[] {
  const held = heldIn(before, place)
  for (const touch of files)
    switch (touch.kind) {
      case 'seen':
        seeIn(held, touch)
        break
      case 'moved':
        moveIn(held, touch)
        break
      case 'gone':
        if (touch.isDirectory) held.loseDirectory(touch.path, touch.atMs)
        else if (!held.hasLater(touch.path, touch.atMs)) held.lose(touch.path, touch.atMs)
    }
  return held.all().slice(-TOUCHED_FILES)
}
