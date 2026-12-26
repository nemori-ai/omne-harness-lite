import type { Access } from '@omne-harness/legal-identity'
import {
  declaringStep,
  editedSettings,
  pathSegments,
  type DeclareAnswer,
  type DeclareAsked,
  type DeclareFate,
  type FileAt,
  type NotDeclaredReason,
  type NotReached,
  type RelativePath,
  type KeptAside,
  type WriteAnswer,
  type WriteEnd,
  type WriteName,
} from '@omne-harness/workspace-contract'
import type { Root } from '../instance-place.ts'
import type { ConventionsDependencies } from './dependencies.ts'
import { FILE_OF, readBothSettings, type SettingsRead } from './settings-files.ts'

export type Declaring<P> = Readonly<{
  access: Access<P>
  at: FileAt
  root: Root
  path: RelativePath
  name: WriteName
  asked: DeclareAsked
}>
export type NotDeclared = Readonly<{ kind: 'not-declared'; why: NotDeclaredReason }>
type Passed = Extract<DeclareAnswer, { kind: 'unknown' | 'forgotten' | 'ahead' }> | NotReached
type Tried =
  | Readonly<{ kind: 'declared' }>
  | Readonly<{ kind: 'met-another' }>
  | NotDeclared
  | Passed
type Next =
  | Readonly<{ kind: 'said' }>
  | Readonly<{ kind: 'put'; file: RelativePath; text: string; over: SettingsRead['version'] }>
  | NotDeclared
  | NotReached
type Written =
  | Extract<DeclareAnswer, { kind: 'declared' }>
  | (NotDeclared & Readonly<{ aside: readonly KeptAside[] }>)
  | Passed
type Fate =
  | Extract<DeclareFate, { kind: 'declared' | 'unknown' }>
  | Readonly<{ kind: 'not-declared'; aside: readonly KeptAside[] }>

/** Each write under one name has a name of its own, so that asking for them asks for this one. */
const ROUNDS = ['1', '2'] as const
/** Whether the directory is there now, the write into it tells. */
const GOES_ON: ReadonlySet<WriteAnswer['kind']> = new Set(['written', 'conflict', 'unknown'])
const MET_ANOTHER = { kind: 'met-another' } as const
const NOT_KNOWN = { kind: 'unknown', step: 'declare' } as const
const DECLARED = { kind: 'declared' } as const

const partOf = ({ id, atMs }: WriteName, part: string): WriteName => ({ id: `${id}/${part}`, atMs })
export const not = (why: NotDeclaredReason): NotDeclared => ({ kind: 'not-declared', why })
const directoryOf = (path: RelativePath) => pathSegments(path).slice(0, -1).join('/')

/** What the writes of one declaration put away. A conflict may have: what came in between was taken back out. */
class PutAway {
  readonly #kept = new Map<string, KeptAside>()

  saw(end: WriteAnswer | null): void {
    for (const what of ['overwritten', 'leftover'] as const) {
      const id = (end as Readonly<Partial<Record<typeof what, string | null>>> | null)?.[what]
      if (typeof id === 'string') this.#kept.set(id, { what, id })
    }
  }

  all(): readonly KeptAside[] {
    return [...this.#kept.values()]
  }
}

export type DeclarationWriting<P> = Readonly<{
  write(declaring: Declaring<P>): Promise<Written>
  fate(declaring: Declaring<P>): Promise<Fate>
}>

export function createDeclarationWriting<P>({
  contents,
  writes,
}: Pick<ConventionsDependencies<P>, 'contents' | 'writes'>): DeclarationWriting<P> {
  async function nextOf({ root, path, asked }: Declaring<P>): Promise<Next> {
    const read = await readBothSettings(contents, root)
    if (read.kind === 'unreadable' || read.kind === 'file-refused') return not(read)
    if (read.kind !== 'both') return read
    const { shared, local } = read
    const step = declaringStep({ shared: shared.text, local: local.text }, path, asked)
    if (step.kind === 'said') return step
    if (step.kind === 'overridden' || step.kind === 'unreadable') return not(step)
    const { text, version } = read[step.file]
    const file = FILE_OF[step.file]
    const next = editedSettings(text, step)
    return next === null
      ? not({ kind: 'not-editable', file })
      : { kind: 'put', file, text: next, over: version }
  }

  /** How the write of that round ended: `never` when it did not get there, null when that cannot be told. */
  async function endOf(
    { access, at, name }: Declaring<P>,
    part: string,
    aside: PutAway,
  ): Promise<WriteEnd['kind'] | 'never' | null> {
    const fate = await writes.fate(access, at, partOf(name, part)).catch(() => null)
    if (fate?.kind === 'never-seen') return 'never'
    if (fate?.kind !== 'ended') return null
    aside.saw(fate.end)
    return fate.end.kind === 'unknown' ? null : fate.end.kind
  }

  /** Nothing came back of a write: it is asked for first, and then the file is read. */
  async function settled(declaring: Declaring<P>, part: string, aside: PutAway): Promise<Tried> {
    const end = await endOf(declaring, part, aside)
    if (end === 'written') return DECLARED
    if (end !== null) return MET_ANOTHER
    return (await nextOf(declaring)).kind === 'said' ? DECLARED : NOT_KNOWN
  }

  async function triedOf(
    answer: WriteAnswer,
    declaring: Declaring<P>,
    part: string,
    aside: PutAway,
  ): Promise<Tried> {
    aside.saw(answer)
    switch (answer.kind) {
      case 'written':
        return DECLARED
      case 'conflict':
        return MET_ANOTHER
      case 'unknown':
      case 'parts-missing':
      case 'parts-unseen':
        return settled(declaring, part, aside)
      case 'absent':
        return not({ kind: 'refused', reason: 'absent' })
      case 'asked-before':
        return not({ kind: 'refused', reason: 'asked-before' })
      case 'refused':
        // It came before and found another text: how that one ended is the answer.
        return answer.reason === 'name-taken'
          ? settled(declaring, part, aside)
          : not({ kind: 'refused', reason: answer.reason })
      case 'full':
        return not({ kind: 'full', room: answer.room })
      default:
        return answer
    }
  }

  async function put(
    declaring: Declaring<P>,
    { file, text, over }: Extract<Next, { kind: 'put' }>,
    part: string,
    aside: PutAway,
  ): Promise<Tried> {
    const { access, at, name } = declaring
    if (over === 'absent') {
      const directory = { ...at, path: directoryOf(file) }
      const made = await writes.write(access, directory, partOf(name, 'directory'), {
        kind: 'make-directory',
      })
      if (!GOES_ON.has(made.kind)) return triedOf(made, declaring, part, aside)
    }
    const content = { kind: 'whole', bytes: new TextEncoder().encode(text) } as const
    const write = { kind: 'put', content, over } as const
    const answer = await writes.write(access, { ...at, path: file }, partOf(name, part), write)
    return triedOf(answer, declaring, part, aside)
  }

  return {
    async write(declaring) {
      const aside = new PutAway()
      for (const part of ROUNDS) {
        const next = await nextOf(declaring)
        if (next.kind === 'said')
          return { kind: 'declared', changed: part !== ROUNDS[0], aside: aside.all() }
        const tried = next.kind === 'put' ? await put(declaring, next, part, aside) : next
        if (tried.kind === 'met-another') continue
        if (tried.kind === 'declared') return { ...DECLARED, changed: true, aside: aside.all() }
        return tried.kind === 'not-declared' ? { ...tried, aside: aside.all() } : tried
      }
      return { ...not({ kind: 'conflict' }), aside: aside.all() }
    },

    async fate(declaring) {
      const aside = new PutAway()
      const ends = [
        await endOf(declaring, ROUNDS[0], aside),
        await endOf(declaring, ROUNDS[1], aside),
      ]
      const isDone = ends.includes('written') || (await nextOf(declaring)).kind === 'said'
      if (isDone) return { ...DECLARED, aside: aside.all() }
      return ends.includes(null)
        ? { kind: 'unknown' }
        : { kind: 'not-declared', aside: aside.all() }
    },
  }
}
