import type {
  FileSource,
  SourceFacts,
  SourceNews,
  SourceRead,
} from '@omne-harness/file-view-contract'
import { createHash } from 'node:crypto'
import { PreviewTools } from '../../src/view/preview-tools.tsx'
import type { WholeViewProps } from '../../src/view/whole-view.ts'

export const TENANT = 'tenant'

export const versionOf = (bytes: Uint8Array): string =>
  `sha256:${createHash('sha256').update(bytes).digest('hex')}`

export type MemorySource = FileSource &
  Readonly<{
    /** Every read asked of it, in order. */
    reads: readonly unknown[]
    /** What is read is another file by now, while the facts still name the old one. */
    hold: (read: SourceRead) => void
    become: (facts: Partial<SourceFacts>, bytes?: Uint8Array) => void
  }>

/** A file kept in memory, handed out as any owner of files would. */
export function memorySource(
  name: string,
  mediaType: string,
  bytes: Uint8Array,
  given: Partial<SourceFacts> & Pick<FileSource, 'openBeside'> = {},
): MemorySource {
  const { openBeside, ...said } = given
  const listeners = new Set<(news: SourceNews) => void>()
  const reads: unknown[] = []
  let held: SourceRead = { kind: 'read', bytes }
  let facts: SourceFacts = {
    name,
    origin: '内存里的',
    mediaType,
    bytes: bytes.byteLength,
    version: versionOf(bytes),
    scriptsOpen: 'reading',
    access: { kind: 'read-only', reason: '用例里的文件不能改' },
    ...said,
  }
  return {
    identity: JSON.stringify([TENANT, 'memory', name, `sha256:${name}`]),
    facts: () => facts,
    read: async range => {
      reads.push(range)
      return held
    },
    watch: listener => {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
    ...(openBeside === undefined ? {} : { openBeside }),
    reads,
    hold: read => {
      held = read
    },
    become: (next, content) => {
      if (content !== undefined) held = { kind: 'read', bytes: content }
      facts = {
        ...facts,
        ...(content === undefined
          ? {}
          : { bytes: content.byteLength, version: versionOf(content) }),
        ...next,
      }
      for (const listener of listeners) listener({ kind: 'changed' })
    },
  }
}

/** What the shell would give a view of this file that takes all of it. */
export const previewed = (
  source: FileSource,
  bytes: Uint8Array,
  rest: Partial<WholeViewProps> = {},
): WholeViewProps => {
  const { access: _, mediaType = '', ...facts } = source.facts()
  return {
    file: { ...facts, mediaType, identity: source.identity },
    bytes,
    before: null,
    read: source.read,
    draft: null,
    Tools: PreviewTools,
    place: { was: null, keep: () => undefined },
    ownsSave: () => undefined,
    follow: () => undefined,
    choose: () => undefined,
    goTo: null,
    host: {},
    ...rest,
  }
}
