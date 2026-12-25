import type { FileSource, SourceFacts, SourceNews } from '@omne-harness/file-view-contract'
import type { DraftMarks, FileSources, PreviewFile } from '../../src/model/preview-files.ts'

type Block = Readonly<{
  id: string
  name?: string
  ref: Readonly<{ storage: string; key: string; digest: string; bytes?: string }>
}>
const blocks = new WeakMap<FileSource, string>()

/** Which block of a message a source was made of. */
export const blockOf = (source: FileSource): string => blocks.get(source) ?? ''

export type TestSource = FileSource & Readonly<{ rename: (name: string) => void }>

/** A source that says who it is and can learn another name; its content is not for these cases. */
export function testSource(
  identity: string,
  name: string,
  origin = '用例的',
  openBeside?: FileSource['openBeside'],
): TestSource {
  const listeners = new Set<(news: SourceNews) => void>()
  let facts: SourceFacts = {
    name,
    origin,
    bytes: 1,
    version: 'sha256:one',
    scriptsOpen: 'reading',
    access: { kind: 'read-only', reason: '用例里的文件' },
  }
  return {
    identity,
    facts: () => facts,
    read: async () => ({ kind: 'gone' }),
    watch: listener => {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
    ...(openBeside === undefined ? {} : { openBeside }),
    rename: next => {
      facts = { ...facts, name: next }
      for (const listener of listeners) listener({ kind: 'changed' })
    },
  }
}

type Marks = ReturnType<DraftMarks['read']>

/** Which files have a draft, as whoever draws files says: `mark` says it anew. */
export function testDrafts(
  marks: Marks = new Map(),
): DraftMarks &
  Readonly<{ mark: (marks: Marks) => void; keepUntil: (kept: Promise<void>) => void }> {
  const listeners = new Set<() => void>()
  let now = marks
  let keeping = Promise.resolve()
  return {
    read: () => now,
    kept: async identity => {
      await keeping
      return now.get(identity) !== 'only-here'
    },
    keepUntil: kept => {
      keeping = kept
    },
    watch: listener => {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
    mark: next => {
      now = next
      for (const listener of listeners) listener()
    },
  }
}

/** Stands in for the domain that keeps the files: one reference is one file, whichever message carries it. */
export const blockSources: FileSources = {
  of: ({ content, delivered, openBeside }): PreviewFile => {
    const { id, name, ref } = content as Block
    const identity = JSON.stringify([ref.storage, ref.key, ref.digest])
    const origin = delivered ? '交付的' : '人给的'
    const source = testSource(identity, name ?? '文件', origin, openBeside)
    blocks.set(source, id)
    return { source }
  },
}
