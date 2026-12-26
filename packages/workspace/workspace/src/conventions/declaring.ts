import type { Access } from '@omne-harness/legal-identity'
import {
  conventionsIn,
  isNotSettings,
  pathSegments,
  readDeclarations,
  relativePath,
  withConvention,
  type ConventionName,
  type DeclareAnswer,
  type DeclareAsked,
  type FileAt,
  type NotDeclaredReason,
  type NotReached,
  type RelativePath,
  type WorkspaceConventions,
  type WriteAnswer,
  type WriteName,
} from '@omne-harness/workspace-contract'
import { rootOf, type Root } from '../instance-place.ts'
import type { ConventionsDependencies } from './dependencies.ts'
import { FILE_OF, readBothTexts, readSettings } from './settings-files.ts'

type Declaring<P> = Readonly<{
  access: Access<P>
  at: FileAt
  root: Root
  path: RelativePath
  name: WriteName
  asked: DeclareAsked
}>
type Declared = Extract<DeclareAnswer, { kind: 'declared' }>
type NotDeclared = Readonly<{ kind: 'not-declared'; why: NotDeclaredReason }>
type Tried =
  | Declared
  | NotDeclared
  | Readonly<{ kind: 'met-another' }>
  | Extract<DeclareAnswer, { kind: 'unknown' | 'forgotten' | 'ahead' }>
  | NotReached

/** Each write under one name has a name of its own, so that asking for them asks for this one. */
const ROUNDS = ['1', '2'] as const
/** Whether the directory is there now, the write into it tells. */
const GOES_ON: ReadonlySet<WriteAnswer['kind']> = new Set(['written', 'conflict', 'unknown'])
const MET_ANOTHER = { kind: 'met-another' } as const
const NOT_KNOWN = { kind: 'unknown', step: 'declare' } as const
const DECLARED = { kind: 'declared', changed: true } as const

const partOf = ({ id, atMs }: WriteName, part: string): WriteName => ({ id: `${id}/${part}`, atMs })
const not = (why: NotDeclaredReason): NotDeclared => ({ kind: 'not-declared', why })
const directoryOf = (path: RelativePath) => pathSegments(path).slice(0, -1).join('/')

type Edited =
  | Readonly<{ kind: 'edited'; text: string }>
  | Readonly<{ kind: 'same' }>
  | Readonly<{ kind: 'not-settings'; reason: string }>

function edited(text: string | null, path: RelativePath, convention: ConventionName): Edited {
  try {
    const next = withConvention(text, path, convention)
    return next === text ? { kind: 'same' } : { kind: 'edited', text: next }
  } catch (error) {
    if (isNotSettings(error)) return { kind: 'not-settings', reason: error.message }
    throw error
  }
}

export function createDeclaring<P>({
  instances,
  contents,
  writes,
  stock,
}: ConventionsDependencies<P>): Pick<WorkspaceConventions<P>, 'declare' | 'fate'> {
  /** Whether the file says it now; null when that cannot be told. */
  async function isSaid({ root, path, asked }: Declaring<P>): Promise<boolean | null> {
    const read = await readSettings(contents, root, asked.into)
    if (read.kind !== 'read') return null
    const { kind } = edited(read.text, path, asked.convention)
    return kind === 'not-settings' ? null : kind === 'same'
  }

  async function isWritten(
    { access, at, name }: Declaring<P>,
    part: string,
  ): Promise<boolean | null> {
    const fate = await writes.fate(access, at, partOf(name, part)).catch(() => null)
    if (fate?.kind === 'never-seen') return false
    if (fate?.kind !== 'ended' || fate.end.kind === 'unknown') return null
    return fate.end.kind === 'written'
  }

  /** Nothing came back of a write: it is asked for first, and then the file is read. */
  async function settled(declaring: Declaring<P>, part: string): Promise<Tried> {
    const wasWritten = await isWritten(declaring, part)
    if (wasWritten === false) return MET_ANOTHER
    return wasWritten === true || (await isSaid(declaring)) === true ? DECLARED : NOT_KNOWN
  }

  /** What the two files say together. What is on this machine goes first: a shared declaration under another one
   * there would do nothing. */
  async function saidAlready({
    root,
    path,
    asked,
  }: Declaring<P>): Promise<Declared | NotDeclared | NotReached | null> {
    const read = await readBothTexts(contents, root)
    if (read.kind !== 'texts') return read.kind === 'unreadable' ? not(read) : read
    const { texts } = read
    const said = readDeclarations(texts)
    if (said.kind === 'unreadable') return not(said)
    if (said.declared.some(each => each.path === path && each.convention === asked.convention))
      return { kind: 'declared', changed: false }
    const isUnderLocal =
      asked.into === 'shared' && texts.local !== null && conventionsIn(texts.local).has(path)
    return isUnderLocal ? not({ kind: 'overridden' }) : null
  }

  async function triedOf(
    answer: WriteAnswer,
    declaring: Declaring<P>,
    part: string,
  ): Promise<Tried> {
    switch (answer.kind) {
      case 'written':
        return DECLARED
      case 'conflict':
        return MET_ANOTHER
      case 'unknown':
      case 'parts-missing':
      case 'parts-unseen':
        return settled(declaring, part)
      case 'absent':
        return not({ kind: 'refused', reason: 'absent' })
      case 'asked-before':
        return not({ kind: 'refused', reason: 'asked-before' })
      case 'refused':
        // It came before and found another text: how that one ended is the answer.
        return answer.reason === 'name-taken'
          ? settled(declaring, part)
          : not({ kind: 'refused', reason: answer.reason })
      case 'full':
        return not({ kind: 'full', room: answer.room })
      default:
        return answer
    }
  }

  async function round(declaring: Declaring<P>, part: string): Promise<Tried> {
    const { access, at, root, path, name, asked } = declaring
    const file = FILE_OF[asked.into]
    const read = await readSettings(contents, root, asked.into)
    if (read.kind !== 'read') return read.kind === 'unreadable' ? not(read) : read
    const next = edited(read.text, path, asked.convention)
    if (next.kind === 'same') return { kind: 'declared', changed: part !== ROUNDS[0] }
    if (next.kind === 'not-settings') return not({ kind: 'unreadable', file, reason: next.reason })
    if (read.text === null) {
      const directory = { ...at, path: directoryOf(file) }
      const made = await writes.write(access, directory, partOf(name, 'directory'), {
        kind: 'make-directory',
      })
      if (!GOES_ON.has(made.kind)) return triedOf(made, declaring, part)
    }
    const content = { kind: 'whole', bytes: new TextEncoder().encode(next.text) } as const
    const write = { kind: 'put', content, over: read.version } as const
    const answer = await writes.write(access, { ...at, path: file }, partOf(name, part), write)
    return triedOf(answer, declaring, part)
  }

  async function reached(
    access: Access<P>,
    at: FileAt,
    name: WriteName,
    asked: DeclareAsked,
  ): Promise<Readonly<{ kind: 'reached'; declaring: Declaring<P> }> | NotDeclared | NotReached> {
    const place = await rootOf(instances, access, at)
    if (place.kind !== 'root') return place
    const path = relativePath(at.path)
    if (path === null) return not({ kind: 'refused', reason: 'bad-path' })
    return { kind: 'reached', declaring: { access, at, root: place.root, path, name, asked } }
  }

  async function directoryRefusal({ root, path }: Declaring<P>): Promise<NotDeclared | null> {
    const looked = await contents.stat({ ...root, path })
    switch (looked.kind) {
      case 'read':
        if (looked.value.kind === 'directory') return null
        return not({
          kind: 'refused',
          reason: looked.value.kind === 'link' ? 'is-link' : 'not-a-directory',
        })
      case 'absent':
        return not({ kind: 'refused', reason: 'absent' })
      case 'refused':
        return not(looked)
      default:
        return not({ kind: 'unavailable' })
    }
  }

  async function written(
    declaring: Declaring<P>,
  ): Promise<Exclude<Tried, { kind: 'met-another' }>> {
    const already = await saidAlready(declaring)
    if (already !== null) return already
    for (const part of ROUNDS) {
      const tried = await round(declaring, part)
      if (tried.kind !== 'met-another') return tried
    }
    return not({ kind: 'conflict' })
  }

  return {
    async declare(access, at, name, asked) {
      const place = await reached(access, at, name, asked)
      if (place.kind === 'not-declared') return { ...place, isInstalled: false }
      if (place.kind !== 'reached') return place
      const { declaring } = place
      const refusal = await directoryRefusal(declaring)
      if (refusal !== null) return { ...refusal, isInstalled: false }
      const { install } = asked
      if (install !== null) {
        const installed = await stock
          .install(access, name.id, install)
          .catch(() => ({ kind: 'unknown' }) as const)
        if (installed.kind === 'unknown') return { kind: 'unknown', step: 'install' }
        if (installed.kind !== 'installed') return installed
      }
      const answer = await written(declaring)
      const isInstalled = install !== null
      if (answer.kind === 'not-declared') return { ...answer, isInstalled }
      return isInstalled && answer.kind === 'unavailable'
        ? { ...not({ kind: 'unavailable' }), isInstalled }
        : answer
    },

    async fate(access, at, name, asked) {
      const place = await reached(access, at, name, asked)
      if (place.kind === 'not-declared') return { kind: 'not-declared', isInstalled: null }
      if (place.kind !== 'reached') return place
      const { declaring } = place
      const wasWritten = [
        await isWritten(declaring, ROUNDS[0]),
        await isWritten(declaring, ROUNDS[1]),
      ]
      if (wasWritten.includes(true) || (await isSaid(declaring)) === true)
        return { kind: 'declared' }
      if (wasWritten.includes(null)) return { kind: 'unknown' }
      const isInstalled =
        asked.install === null
          ? null
          : await stock.installed(access, name.id, asked.install).catch(() => null)
      return { kind: 'not-declared', isInstalled }
    },
  }
}
