/** Null stands for what the host of the call could not tell. */
export type FileMark = Readonly<{
  /** The digest of the whole content. */
  version: string | null
  stamp: Readonly<{ sizeBytes: number; modifiedMs: number }> | null
}>

export type FileTouch =
  | Readonly<{ kind: 'seen'; path: string } & FileMark>
  | Readonly<{ kind: 'moved'; from: string; path: string; isDirectory: boolean } & FileMark>
  | Readonly<{ kind: 'gone'; path: string; isDirectory: boolean }>

/** What one call read, wrote, moved and removed of the files of an instance, in that order of time. */
export type SessionFileTouches = Readonly<{
  workspace: string
  instance: string
  files: readonly FileTouch[]
}>

/** A file this session has read or written, as it was the last time. */
export type TouchedFile = Readonly<{ workspace: string; instance: string; path: string }> & FileMark

export const TOUCHED_FILES = 1_000

const markOf = ({ version, stamp }: FileMark): FileMark => ({ version, stamp })

const isSame = (left: FileMark['stamp'] | undefined, right: FileMark['stamp']) =>
  left != null &&
  right !== null &&
  left.sizeBytes === right.sizeBytes &&
  left.modifiedMs === right.modifiedMs

/** The file touched last comes last. Past so many the ones before count as never touched. */
export function touchedFilesAfter(
  before: readonly TouchedFile[],
  { workspace, instance, files }: SessionFileTouches,
): readonly TouchedFile[] {
  const place = (path: string) => JSON.stringify([workspace, instance, path])
  const held = new Map(
    before.map(file => [JSON.stringify([file.workspace, file.instance, file.path]), file]),
  )
  const put = (path: string, mark: FileMark) => {
    held.delete(place(path))
    held.set(place(path), { workspace, instance, path, ...mark })
  }
  const below = (directory: string) =>
    [...held.values()].filter(
      file =>
        file.workspace === workspace &&
        file.instance === instance &&
        file.path.startsWith(`${directory}/`),
    )
  for (const touch of files)
    switch (touch.kind) {
      case 'seen': {
        // A part read of a file that has not changed since it was read whole.
        const known = held.get(place(touch.path))
        const version = touch.version ?? (isSame(known?.stamp, touch.stamp) ? known?.version : null)
        put(touch.path, { version: version ?? null, stamp: touch.stamp })
        break
      }
      case 'moved': {
        const { from, path } = touch
        for (const file of touch.isDirectory ? below(from) : []) {
          held.delete(place(file.path))
          put(`${path}${file.path.slice(from.length)}`, markOf(file))
        }
        if (touch.isDirectory) break
        const known = held.get(place(from))
        held.delete(place(from))
        put(path, { version: touch.version ?? known?.version ?? null, stamp: touch.stamp })
        break
      }
      case 'gone':
        held.delete(place(touch.path))
        for (const file of touch.isDirectory ? below(touch.path) : []) held.delete(place(file.path))
        break
    }
  return [...held.values()].slice(-TOUCHED_FILES)
}
