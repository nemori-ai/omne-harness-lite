import type { TenantId } from '@omne-harness/legal-identity'
import type {
  CommitInput,
  CommitRef,
  ContextBlockKey,
  RegistrationChange,
  ReplayBlock,
  ReplayMaterial,
  ScopeRef,
  StepRef,
} from '@omne-harness/runtime-context-contract'
import type { EntryId } from '@omne-harness/session-contract'
import type { Registered } from './context-scope-readers.ts'

type WithoutAfter<C> = C extends { readonly after: unknown } ? Omit<C, 'after'> : C

export type RecordedCommit = WithoutAfter<CommitInput>

export type ContextRecord = Readonly<{ entry: EntryId; input: RecordedCommit }>

export type Folded = Readonly<{
  material: ReplayMaterial
  final: ReadonlyMap<ContextBlockKey, Registered>
}>

type Latest = Readonly<{ position: number; commit: CommitRef; step: StepRef; value: unknown }>
type ReplayCheckpoint = ReplayMaterial['checkpoints'][number]

export function targetOf(input: RecordedCommit): Readonly<{ scope: ScopeRef; tenant: TenantId }> {
  switch (input.kind) {
    case 'registration':
      return { scope: input.change.scope, tenant: input.change.tenant }
    case 'step':
      return { scope: input.stepCommit.scope, tenant: input.tenant }
    case 'scope':
      return { scope: input.scope, tenant: input.tenant }
    default: {
      const exhaustive: never = input
      return exhaustive
    }
  }
}

export function chained(input: RecordedCommit, after: CommitRef | null): CommitInput {
  return input.kind === 'scope' ? input : { ...input, after }
}

export function endsScope(input: RecordedCommit): boolean {
  return input.scopeEnded === true
}

export function applyChange(
  final: Map<ContextBlockKey, Registered>,
  change: RegistrationChange,
): void {
  switch (change.kind) {
    case 'add':
      final.set(change.key, {
        bindings: change.bindings,
        checkpointed:
          change.declaration?.kind === 'stateful' &&
          change.declaration.persistence === 'checkpointed',
      })
      return
    case 'update': {
      const existing = final.get(change.key)
      if (existing !== undefined) final.set(change.key, { ...existing, bindings: change.bindings })
      return
    }
    case 'remove':
      final.delete(change.key)
      return
    default: {
      const exhaustive: never = change
      return exhaustive
    }
  }
}

/** The records of one scope folded one after another: what is kept grows with its blocks, not with its steps. */
export class Folding {
  /** The commit of the last record taken in. */
  last: CommitRef | null = null
  readonly #registrations: { commit: CommitRef; change: RegistrationChange }[] = []
  readonly #final = new Map<ContextBlockKey, Registered>()
  readonly #latest = new Map<ContextBlockKey, Latest>()
  #end: ReplayMaterial['end'] = null
  #taken = 0

  take({ input }: Pick<ContextRecord, 'input'>): void {
    switch (input.kind) {
      case 'registration':
        this.#registrations.push({ commit: input.commit, change: input.change })
        applyChange(this.#final, input.change)
        if (input.change.kind === 'remove') this.#latest.delete(input.change.key)
        break
      case 'step':
        for (const block of input.stepCommit.committed)
          this.#latest.set(block.key, {
            position: this.#taken,
            commit: input.commit,
            step: input.stepCommit.step,
            value: block.value,
          })
        break
      case 'scope':
        break
      default: {
        const exhaustive: never = input
        return exhaustive
      }
    }
    if (this.#end === null && endsScope(input)) this.#end = { commit: input.commit }
    this.last = input.commit
    this.#taken += 1
  }

  stepCommitted(): readonly ContextBlockKey[] {
    return [...this.#final]
      .filter(([key, registered]) => registered.checkpointed && this.#latest.has(key))
      .map(([key]) => key)
  }

  folded(): Folded {
    const groups = new Map<number, ReplayCheckpoint & { blocks: ReplayBlock[] }>()
    for (const key of this.stepCommitted()) {
      const { position, commit, step, value } = this.#latest.get(key)!
      const group = groups.get(position) ?? { commit, step, blocks: [] }
      group.blocks.push({ key, value, updates: [] })
      groups.set(position, group)
    }
    const checkpoints = [...groups]
      .sort(([left], [right]) => left - right)
      .map(([, checkpoint]) => checkpoint)
    return {
      material: { registrations: [...this.#registrations], checkpoints, end: this.#end },
      final: new Map(this.#final),
    }
  }
}

export function fold(records: readonly ContextRecord[]): Folding {
  const folding = new Folding()
  for (const record of records) folding.take(record)
  return folding
}

export function upTo(
  records: readonly ContextRecord[],
  through: CommitRef | null,
): readonly ContextRecord[] | undefined {
  if (through === null) return []
  for (let at = records.length - 1; at >= 0; at--)
    if (records[at]?.input.commit.commit === through.commit) return records.slice(0, at + 1)
  return undefined
}
