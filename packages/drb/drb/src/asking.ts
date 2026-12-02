import type { ResourceKinds } from '@omne-harness/drb-contract'
import {
  DRB_KIND,
  DRB_KIND_VIEW,
  innerAvailability,
  NO_CONTRIBUTION,
  standingOf,
  type Asker,
  type Availability,
  type ChangesAnswer,
  type Contribution,
  type Drb,
  type DrbId,
  type KindView,
  type Member,
  type OperationSpec,
  type Resolved,
  type ResourceKind,
  type ResourceRef,
  type Supported,
} from '@omne-harness/drb-contract'

export type Asking = Readonly<{
  resolve(ref: ResourceRef): Promise<Resolved>
  availability(ref: ResourceRef): Promise<Availability>
  operations(member: Member): Promise<Supported<readonly OperationSpec[]>>
  changes(ref: ResourceRef): Promise<ChangesAnswer>
  /** The same answer, or null when the kind is not there, threw or ran out of time: not answering is not saying no. */
  changesTold(ref: ResourceRef): Promise<ChangesAnswer | null>
  contributes(ref: ResourceRef): Promise<Contribution | null>
  kind(ref: ResourceRef): ResourceKind | null
  /** The kinds a member can be now, DRB itself first. Undefined: the point cannot be read. */
  kinds(): readonly KindView[] | undefined
}>

const absent = (name: string) => `no resource kind "${name}" is there now`
const failed = (name: string, error: unknown) =>
  `the resource kind "${name}" did not answer: ${error instanceof Error ? error.message : 'it threw'}`

const slow = (name: string, ms: number) =>
  `the resource kind "${name}" did not answer within ${String(ms / 1000)} s, the time one answer may take; only this member is affected, ask again`

/** One answer of a kind within a time limit: a throw or a timeout is the fallback for this member only. */
async function within<T>(
  ms: number,
  name: string,
  ask: () => Promise<T>,
  fallback: (reason: string) => T,
) {
  let timer: ReturnType<typeof setTimeout> | undefined
  const late = new Promise<T>(resolve => {
    timer = setTimeout(() => resolve(fallback(slow(name, ms))), ms)
  })
  try {
    return await Promise.race([
      ask().catch((error: unknown) => fallback(failed(name, error))),
      late,
    ])
  } finally {
    clearTimeout(timer)
  }
}

/** DRB as a member of another: its own facts answer, read from the DRBs of the tenant given. */
function innerKind(live: ReadonlyMap<DrbId, Drb>): Pick<Asking, 'resolve' | 'availability'> {
  const of = (ref: ResourceRef) => live.get(ref.identity as DrbId)
  return {
    async resolve(ref) {
      const drb = of(ref)
      return drb === undefined
        ? { state: 'not-found' }
        : { state: 'found', title: drb.definition.title, describe: drb.definition.purpose }
    },
    availability: async ref => innerAvailability(standingOf(of(ref))),
  }
}

/** The questions of the resource protocol as one asker asks them now; DRB members are answered from `live`. */
export function askingOf(
  kinds: ResourceKinds,
  asker: Asker,
  live: ReadonlyMap<DrbId, Drb>,
  timeoutMs: number,
): Asking {
  const inner = innerKind(live)
  const kind = (ref: ResourceRef) => {
    const found = kinds.lookup(ref.kind, asker.tenant)
    return found.kind === 'registered' ? found.resource : null
  }
  const ask = <T>(
    ref: ResourceRef,
    run: (kind: ResourceKind) => Promise<T>,
    failing: (reason: string) => T,
    gone: (reason: string) => T = failing,
  ) => {
    const found = kind(ref)
    if (found === null) return Promise.resolve(gone(absent(ref.kind)))
    return within(timeoutMs, ref.kind, () => run(found), failing)
  }
  const basis = (reason: string) => ({ state: 'basis-unavailable', reason }) as const
  const kindViews = () => {
    const listed = kinds.list(asker.tenant)
    if (listed === undefined) return undefined
    const views = listed.map(({ name, resource }) => ({
      kind: name,
      title: resource.title,
      reference: resource.reference,
    }))
    return [DRB_KIND_VIEW, ...views.filter(each => each.kind !== DRB_KIND)]
  }
  return {
    kind,
    kinds: kindViews,
    resolve: ref =>
      ref.kind === DRB_KIND
        ? inner.resolve(ref)
        : ask(ref, each => each.resolve(ref, asker), basis),
    availability: ref =>
      ref.kind === DRB_KIND
        ? inner.availability(ref)
        : ask(
            ref,
            each => each.availability(ref, asker),
            basis,
            reason => ({ state: 'unavailable', reason }),
          ),
    operations: member =>
      member.ref.kind === DRB_KIND
        ? Promise.resolve({ state: 'unsupported', reason: 'name one of its members by path' })
        : ask(
            member.ref,
            each => each.operations(member.ref, member.role, asker),
            reason => ({ state: 'unsupported', reason }),
          ),
    changes: ref =>
      ref.kind === DRB_KIND
        ? Promise.resolve({ state: 'query-only', how: 'show reads it' })
        : ask(
            ref,
            each => each.changes(ref, asker),
            reason => ({ state: 'unsupported', reason }),
          ),
    changesTold: ref =>
      ask<ChangesAnswer | null>(
        ref,
        each => each.changes(ref, asker),
        () => null,
      ),
    contributes: ref =>
      ref.kind === DRB_KIND
        ? Promise.resolve(NO_CONTRIBUTION)
        : ask<Contribution | null>(
            ref,
            each => each.contributes(ref, asker),
            () => null,
          ),
  }
}
