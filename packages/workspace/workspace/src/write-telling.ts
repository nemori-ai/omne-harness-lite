import { lineChanges, type LineChanges } from '@omne-harness/line-changes'
import type { Access } from '@omne-harness/legal-identity'
import {
  WRITE_BOUNDS,
  type ChangeAuthor,
  type ChangedFile,
  type ContentsAt,
  type ContentsWrite,
  type ContentsWritten,
  type FileChange,
  type InstanceAt,
  type NotReached,
  type PutAside,
  type RelativePath,
  type WorkspaceContents,
  type WorkspaceFileChanges,
  type WorkspaceFileNews,
  type WriteEnd,
  type WriteName,
} from '@omne-harness/workspace-contract'
import { versionOf } from './content-parts.ts'
import { digestOf } from './gate.ts'
import { INSTANCE_REPLACED, type Root } from './instance-place.ts'

export type WriteTellingDependencies<P> = Readonly<{
  contents: Pick<WorkspaceContents, 'read' | 'write'>
  news: Pick<WorkspaceFileNews, 'tell'>
  changes: Pick<WorkspaceFileChanges<P>, 'record' | 'missed' | 'madeAs'>
  now: () => number
  /** Told of a change to the files that no record tells of, and why. */
  diagnose: (found: string) => void
}>

export type AskedWrite = Readonly<{ path: RelativePath; to: RelativePath | null }>

type Told<P> = Readonly<{
  access: Access<P>
  at: InstanceAt
  root: Root
  name: WriteName
  by: ChangeAuthor
}>

const textOf = (bytes: Uint8Array): string | null => {
  try {
    return new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes)
  } catch {
    return null
  }
}

function linesOf(before: string | null, bytes: Uint8Array): LineChanges | null {
  const after = before === null ? null : textOf(bytes)
  return before === null || after === null ? null : lineChanges(before, after)
}

/** What the write did to a file; a directory that was made is none. */
function changedFile(
  { path, to }: AskedWrite,
  write: ContentsWrite,
  before: string | null,
): ChangedFile | null {
  switch (write.kind) {
    case 'put':
      return {
        kind: 'written',
        path,
        before: write.over,
        after: versionOf(write.bytes),
        lines: linesOf(before, write.bytes),
      }
    case 'make-directory':
      return null
    case 'move':
      return to === null ? null : { kind: 'moved', from: path, path: to }
    case 'remove':
      return {
        kind: 'removed',
        path,
        before: write.seen.kind === 'file' ? write.seen.version : null,
      }
  }
}

const changeOf = ({ path, to }: AskedWrite, by: FileChange['by']): FileChange =>
  to === null
    ? { files: [path], moved: [], by }
    : { files: [path, to], moved: [{ from: path, to }], by }

const endOf = (written: ContentsWritten): WriteEnd =>
  written.kind === 'replaced' ? INSTANCE_REPLACED : written

const recordOf = ({ instance }: InstanceAt, { id, atMs }: WriteName) =>
  `write:${digestOf([instance, id, atMs])}`

/** Makes a write, and what it changed is recorded and told of before it is answered. */
export function createWriteTelling<P>(deps: WriteTellingDependencies<P>) {
  const { contents, news, changes, now, diagnose } = deps

  /** The text a write is about to take the place of; null when there is none to compare with. */
  async function textBefore(at: ContentsAt, write: ContentsWrite): Promise<string | null> {
    if (write.kind !== 'put') return null
    if (write.over === 'absent') return ''
    const range = { from: 0, bytes: WRITE_BOUNDS.contentBytes }
    const read = await contents.read(at, range).catch(() => null)
    if (read?.kind !== 'read' || read.value.version !== write.over) return null
    const { part, bytes } = read.value
    return part.byteLength === bytes ? textOf(part) : null
  }

  async function unrecorded(...asked: Parameters<typeof changes.record>): Promise<string | null> {
    try {
      const recorded = await changes.record(...asked)
      if (recorded.kind === 'recorded') return null
      return recorded.kind === 'refused' ? recorded.reason : recorded.diagnostic
    } catch (error) {
      return String(error)
    }
  }

  /** The record tells whoever listens; what has none is told of here. */
  async function tell(
    { access, at, name, by }: Told<P>,
    asked: AskedWrite,
    file: ChangedFile | null,
    { overwritten, leftover }: PutAside,
  ): Promise<void> {
    const made = {
      id: recordOf(at, name),
      atMs: now(),
      by,
      aside: { overwritten, leftover },
    }
    if (file !== null) {
      const why = await unrecorded(access.tenant, at, { ...made, files: [file] })
      if (why === null) return
      diagnose(`the write ${name.id} to ${at.instance} was made and not recorded: ${why}`)
      await changes.missed(access.tenant, at, 'try-on')
    }
    const change = changeOf(asked, { tenant: access.tenant, ...by })
    news.tell({ instance: at.instance, change })
  }

  async function run(write: ContentsWrite, asked: AskedWrite, told: Told<P>): Promise<WriteEnd> {
    const at = { ...told.root, path: asked.path }
    const before = await textBefore(at, write)
    const end = await contents
      .write(at, write)
      .then(endOf, (): WriteEnd => ({ kind: 'unknown', overwritten: null, leftover: null }))
    if (end.kind === 'written') await tell(told, asked, changedFile(asked, write, before), end)
    if (end.kind === 'unknown') {
      news.tell({ instance: told.at.instance, change: null })
      await changes.missed(told.access.tenant, told.at, 'try-on')
    }
    return end
  }

  /** The end of a write that was made, from its record. Null when there is none: whether it was made nothing tells. */
  async function recorded(
    access: Access<P>,
    at: InstanceAt,
    name: WriteName,
  ): Promise<Extract<WriteEnd, { kind: 'written' }> | NotReached | null> {
    const found = await changes.madeAs(access, at, recordOf(at, name))
    if (found.kind === 'not-recorded') return null
    if (found.kind !== 'found') return found
    const [file] = found.files
    const version = file?.kind === 'written' ? file.after : null
    const { overwritten, leftover } = found
    return { kind: 'written', version, overwritten, leftover }
  }

  return { run, recorded }
}
