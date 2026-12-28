import { createHash } from 'node:crypto'
import { createConventions, createFileWrites } from '@omne-harness/workspace'
import { fakeAccess, fakeWorkspaceId } from '@omne-harness/workspace/testing'
import {
  conventionName,
  loadBasis,
  type ContentsWrite,
  type ContentsWritten,
  type ConventionName,
  type ConventionStock,
  type FileRefusal,
  type Installed,
  type InstanceId,
  type Interpretation,
  type Present,
  type RelativePath,
  type StockedConvention,
  type StockedConventions,
  type WorkspaceContents,
  type WorkspaceFileWrites,
} from '@omne-harness/workspace-contract'

export const ALICE = fakeAccess(1)
export const STRANGER = fakeAccess(3)
export const HERE = {
  workspace: fakeWorkspaceId(1),
  instance: 'wsi_00000000000000000000000001' as InstanceId,
}
export const SHARED = '.omne/workspace.json'
export const LOCAL = '.omne.local/workspace.json'
export const VAULT = conventionName('obsidian-vault')!
export const vault: Interpretation = {
  title: 'Obsidian 库',
  says: '这里是一座笔记库。',
  signs: ['.obsidian'],
  offer: '按知识库看',
}
export const STOCKED: StockedConvention = {
  plugin: 'obsidian-vault',
  version: 'sha256:1',
  convention: VAULT,
  interpretation: vault,
  standing: 'absent',
}

const DIRECTORY = Symbol('directory')
type Refused = Readonly<{ refused: FileRefusal }>
type Thing = string | Uint8Array | typeof DIRECTORY | Refused
const sha = (bytes: string | Uint8Array) =>
  `sha256:${createHash('sha256').update(bytes).digest('hex')}` as const
const parentOf = (path: string) => (path.includes('/') ? path.slice(0, path.lastIndexOf('/')) : '.')

/** A directory in memory, and what is said on it. The writes meet as they do in a process that serves. */
export function world(files: Readonly<Record<string, string>> = {}) {
  const things = new Map<string, Thing>([['.', DIRECTORY]])
  const put = (path: string, content: Thing): void => {
    for (let above = parentOf(path); !things.has(above); above = parentOf(above))
      things.set(above, DIRECTORY)
    things.set(path, content)
  }
  for (const [path, content] of Object.entries(files)) put(path, content)
  const made: string[] = []
  const authors: string[] = []
  let beforeWrite: (path: string) => void = () => undefined
  let looks = { now: 0, most: 0, all: 0 }
  type Contents = Pick<WorkspaceContents, 'read' | 'stat'>
  type Instead<K extends keyof Contents> = (
    path: string,
  ) => Awaited<ReturnType<Contents[K]>> | undefined
  let readsAs: Instead<'read'> | null = null
  let looksAs: Instead<'stat'> | null = null
  let answerOf: (written: ContentsWritten) => ContentsWritten = written => written

  function write(path: string, asked: ContentsWrite): ContentsWritten {
    const there = things.get(path)
    if (asked.kind === 'make-directory') {
      if (there !== undefined)
        return { kind: 'conflict', path: path as never, present: null, overwritten: null }
      put(path, DIRECTORY)
      made.push(path)
      return { kind: 'written', version: null, overwritten: null, leftover: null }
    }
    if (asked.kind !== 'put') throw new Error('nothing else is written here')
    if (!things.has(parentOf(path))) return { kind: 'absent' }
    if (typeof there === 'object' && 'refused' in there)
      return { kind: 'refused', reason: there.refused }
    const present = there === undefined || there === DIRECTORY ? null : sha(there)
    if (asked.over === 'absent' ? present !== null : present !== asked.over)
      return { kind: 'conflict', path: path as never, present, overwritten: null }
    put(path, new TextDecoder('utf-8', { ignoreBOM: true }).decode(asked.bytes))
    made.push(path)
    return { kind: 'written', version: sha(asked.bytes), overwritten: null, leftover: null }
  }

  const contents: Pick<WorkspaceContents, 'read' | 'stat' | 'write' | 'spelled'> = {
    /** This disk takes any case for one name, and tells the one it was made by. */
    async spelled({ path }) {
      const same = (each: string) => each.toLowerCase() === path.toLowerCase()
      return { kind: 'read', value: ([...things.keys()].find(same) ?? path) as RelativePath }
    },
    async read({ path }, range) {
      const instead = readsAs?.(path)
      if (instead !== undefined) return instead
      const there = things.get(path)
      if (there === undefined) return { kind: 'absent' }
      if (there === DIRECTORY) return { kind: 'refused', reason: 'not-a-file' }
      if (typeof there === 'object' && 'refused' in there)
        return { kind: 'refused', reason: there.refused }
      const all = typeof there === 'string' ? new TextEncoder().encode(there) : there
      const part = all.subarray(range.from, range.from + range.bytes)
      return { kind: 'read', value: { version: sha(all), bytes: all.byteLength, from: 0, part } }
    },
    async stat({ path }) {
      looks = { now: looks.now + 1, most: Math.max(looks.most, looks.now + 1), all: looks.all + 1 }
      await Promise.resolve()
      looks = { ...looks, now: looks.now - 1 }
      const instead = looksAs?.(path)
      if (instead !== undefined) return instead
      const there = things.get(path)
      if (there === undefined) return { kind: 'absent' }
      if (there === DIRECTORY) return { kind: 'read', value: { kind: 'directory', modifiedMs: 1 } }
      if (typeof there === 'object' && 'refused' in there)
        return { kind: 'read', value: { kind: 'link' } }
      return { kind: 'read', value: { kind: 'file', bytes: there.length, modifiedMs: 1 } }
    },
    async write({ path }, asked) {
      beforeWrite(path)
      return answerOf(write(path, asked))
    },
  }
  const instances = {
    verify: async (access: typeof ALICE) =>
      access.principal === STRANGER.principal
        ? ({ kind: 'not-permitted' } as const)
        : ({
            kind: 'attachable',
            directory: '/shop',
            rootIdentity: '1:2',
            attachment: { instance: HERE.instance, basis: loadBasis('unpinned') },
            evidence: { owner: 'workspace', record: 'r', revision: '1', digest: 'd' },
          } as const),
  }
  const clock = { now: 1_000 }
  const writes: WorkspaceFileWrites<string> = createFileWrites<string>({
    instances,
    contents,
    copies: { mergeFile: async () => ({ kind: 'not-lines' }) },
    news: { tell: () => undefined },
    diagnose: () => undefined,
    changes: {
      async record(_tenant, _at, { by }) {
        authors.push(by.reference)
        return { kind: 'recorded', position: 1 }
      },
      missed: async () => true,
      madeAs: async () => ({ kind: 'not-recorded' }),
    },
    now: () => clock.now,
    parts: { heldBytes: 1_000, keepMs: 600, after: () => () => undefined },
  })
  clock.now = 9_000

  const present = new Map<ConventionName, Present>()
  let isReadable = true
  let stocked: StockedConventions | (() => never) = { kind: 'read', stocked: [] }
  const installs: string[] = []
  let isInstalled = (install: string): boolean => installs.includes(install)
  let install: () => Installed = () => ({ kind: 'installed' })
  const stock: ConventionStock<string> = {
    list: async () => (typeof stocked === 'function' ? stocked() : stocked),
    async install(_, operation, { plugin }) {
      const done = install()
      if (done.kind === 'installed') installs.push(`${operation} ${plugin}`)
      return done
    },
    installed: async (_, operation, { plugin }) => isInstalled(`${operation} ${plugin}`),
  }
  let across: (writes: WorkspaceFileWrites<string>) => WorkspaceFileWrites<string> = same => same
  const conventions = createConventions<string>({
    instances,
    contents,
    writes: {
      write: (...asked) => across(writes).write(...asked),
      fate: (...asked) => across(writes).fate(...asked),
    },
    stock,
    interpretations: {
      presentFor: (_, convention) =>
        isReadable
          ? (present.get(convention) ?? { kind: 'none' })
          : { kind: 'unreadable', reason: 'undeclared' },
      all: () =>
        isReadable
          ? new Map(
              [...present].flatMap(([name, each]) =>
                each.kind === 'one' ? [[name, each.interpretation] as const] : [],
              ),
            )
          : null,
    },
  })
  return {
    conventions,
    writes,
    made,
    authors,
    looks: () => looks,
    installs,
    put,
    remove: (path: string) => void things.delete(path),
    text: (path: string) => {
      const there = things.get(path)
      return typeof there === 'string' ? there : null
    },
    paths: () => [...things.keys()].sort(),
    place: (convention: ConventionName, what: Present) => void present.set(convention, what),
    takeAway: (convention: ConventionName) => void present.delete(convention),
    unreadPoint: () => void (isReadable = false),
    inStock: (next: StockedConventions | readonly StockedConvention[] | (() => never)) =>
      void (stocked =
        typeof next === 'function' || 'kind' in next ? next : { kind: 'read', stocked: next }),
    tellingInstalls: (next: typeof isInstalled) => void (isInstalled = next),
    reading: (next: typeof readsAs) => void (readsAs = next),
    looking: (next: typeof looksAs) => void (looksAs = next),
    installing: (next: () => Installed) => void (install = next),
    beforeWrite: (next: typeof beforeWrite) => void (beforeWrite = next),
    answering: (next: typeof answerOf) => void (answerOf = next),
    between: (next: typeof across) => void (across = next),
  }
}
