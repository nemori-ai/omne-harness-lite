import type { DeclarationChange, FreedMark, WorkSnapshot } from '@omne-harness/session-contract'
import {
  carriedMarkSchema,
  workingDirectorySchema,
  type CarriedMark,
  type WorkingDirectory,
} from '../working-directory-schema.ts'
import { lastCommitted } from './context-records.ts'
import { workingDirectoryDescriptor } from './working-directory-block.ts'

export type Move = Readonly<{ drb: string | null; entered: boolean; frees: readonly FreedMark[] }>
/** What a step starts from: the marks carried so far, and all the session did since they were written down: the DRBs it went through, and its selections one after another. */
export type SinceLastStep = Readonly<{
  carried: readonly CarriedMark[]
  passed: readonly string[]
  moves: readonly Move[]
  /** How many times it has selected by now. */
  through: string
}>

type WorkspaceChange = Extract<DeclarationChange, { kind: 'workspace' }>
type Read = Pick<WorkSnapshot, 'creation' | 'changes' | 'contextRecords'>

const isSelection = (change: DeclarationChange): change is WorkspaceChange =>
  change.kind === 'workspace'
const drbIn = ({ drb }: Pick<WorkspaceChange, 'drb'>) => drb?.drb ?? null
const drbOf = ({ drb }: Pick<WorkspaceChange, 'drb'>) => (drb === undefined ? [] : [drb.drb])

type Selected = Pick<WorkspaceChange, 'drb' | 'frees'>
function movesOf(selected: readonly Selected[], from: string | null): readonly Move[] {
  let stands = from
  return selected.map(({ frees = [], ...each }) => {
    const drb = drbIn(each)
    const entered = drb !== null && drb !== stands
    stands = drb
    return { drb, entered, frees }
  })
}

/** Reads the last block of the whole log, in whatever scope it was committed: a scope that is made anew starts without one, and what was marked before still is. */
export function sinceLastStep({
  creation,
  changes = [],
  contextRecords = [],
}: Read): SinceLastStep {
  const selections = changes.filter(isSelection)
  const written = lastCommitted(contextRecords, workingDirectoryDescriptor.key)
  const last = written === null ? null : workingDirectorySchema.parse(written.value)
  const at = Number(last?.selections ?? '0')
  // Before its first selection the session comes to where it was made.
  const since = selections.slice(at)
  // The one it stood at then counts too: a mark made there after it left cannot be told from one made before.
  const stood = at === 0 ? creation : selections[at - 1]!
  return {
    carried: last === null ? bornWith(creation) : (last.readonlyMarks ?? []),
    passed: [...new Set([stood, ...since].flatMap(drbOf))],
    moves: movesOf(at === 0 ? [creation, ...since] : since, at === 0 ? null : drbIn(stood)),
    through: String(selections.length),
  }
}

const bornWith = ({ carried = [] }: Read['creation']): readonly CarriedMark[] =>
  carriedMarkSchema.array().parse(carried)

/** A value with what the step carries on; nothing is said of what there is none of. */
export function carrying(
  value: WorkingDirectory,
  { carried, through }: Pick<SinceLastStep, 'carried' | 'through'>,
): WorkingDirectory {
  return {
    ...value,
    ...(carried.length === 0 ? {} : { readonlyMarks: carried }),
    ...(through === '0' ? {} : { selections: through }),
  }
}
