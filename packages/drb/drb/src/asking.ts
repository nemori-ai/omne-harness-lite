import type { ResourceKinds } from '@omne-harness/drb-contract'
import {
  DRB_KIND,
  DRB_KIND_VIEW,
  innerAvailability,
  NO_CONTRIBUTION,
  standingOf,
  titleOf,
  type Asker,
  type Availability,
  type ChangesAnswer,
  type Contribution,
  type DirectoryRoot,
  type Drb,
  type DrbId,
  type KindView,
  type Member,
  type Named,
  type OperationSpec,
  type Resolved,
  type ResourceKind,
  type ResourceRef,
  type Supported,
} from '@omne-harness/drb-contract'

export type Asking = Readonly<{
  named(ref: ResourceRef): Promise<Named>
  resolve(ref: ResourceRef): Promise<Resolved>
  availability(ref: ResourceRef): Promise<Availability>
  operations(member: Member): Promise<Supported<readonly OperationSpec[]>>
  changes(ref: ResourceRef): Promise<ChangesAnswer>
  /** The same answer, or null when the kind is not there, threw or ran out of time: not answering is not saying no. */
  changesTold(ref: ResourceRef): Promise<ChangesAnswer | null>
  contributes(ref: ResourceRef): Promise<Contribution | Readonly<{ unread: string }>>
  kind(ref: ResourceRef): ResourceKind | null
  /** The kinds a member can be now, DRB itself first. Undefined: the point cannot be read. */
  kinds(): readonly KindView[] | undefined
}>

const absent = (name: string) => `no resource kind "${name}" is there now`
const failed = (name: string, error: unknown) =>
  `the resource kind "${name}" did not answer: ${error instanceof Error ? error.message : 'it threw'}`

const unfit = (name: string) =>
  `the resource kind "${name}" answered with something the resource protocol does not take; only this member is affected`

const stated = (value: unknown, states: readonly string[]): boolean =>
  typeof value === 'object' &&
  value !== null &&
  states.includes((value as { state?: unknown }).state as string)

const listed = (value: unknown, key: string): boolean =>
  Array.isArray((value as Record<string, unknown>)[key])

const isRoot = (root: unknown): boolean => {
  if (typeof root !== 'object' || root === null) return false
  const { directory, name, writable } = root as Partial<DirectoryRoot>
  return typeof directory === 'string' && typeof name === 'string' && typeof writable === 'boolean'
}

const isRefOf = (kind: string, value: unknown): boolean => {
  if (typeof value !== 'object' || value === null) return false
  const ref = value as Partial<ResourceRef>
  return ref.kind === kind && typeof ref.identity === 'string'
}

/** What each question of the resource protocol takes back. A kind that answers otherwise is read as not answering. */
const FITS = {
  named: (value: unknown, kind: string) =>
    stated(value, ['not-found', 'basis-unavailable']) ||
    (stated(value, ['named']) && isRefOf(kind, (value as { ref?: unknown }).ref)),
  availability: (value: unknown) =>
    stated(value, ['ready', 'missing', 'unavailable', 'basis-unavailable']),
  supported: (value: unknown) =>
    stated(value, ['unsupported']) || (stated(value, ['supported']) && listed(value, 'value')),
  changes: (value: unknown) => stated(value, ['observable', 'query-only', 'unsupported']),
  contributes: (value: unknown, directory: boolean) =>
    typeof value === 'object' &&
    value !== null &&
    listed(value, 'roots') &&
    listed(value, 'layer') &&
    (value as Contribution).roots.every(root => directory && isRoot(root)),
} as const

const slow = (name: string, ms: number) =>
  `the resource kind "${name}" did not answer within ${String(ms / 1000)} s, the time one answer may take; only this member is affected, ask again`

/** One answer of a kind within a time limit: a throw or a timeout is the fallback for this member only. */
async function within<T>(
  ms: number,
  name: string,
  ask: () => Promise<T>,
  fallback: (reason: string) => T,
  fits?: (value: unknown) => boolean,
) {
  let timer: ReturnType<typeof setTimeout> | undefined
  const late = new Promise<T>(resolve => {
    timer = setTimeout(() => resolve(fallback(slow(name, ms))), ms)
  })
  try {
    return await Promise.race([
      ask().then(
        value => (fits === undefined || fits(value) ? value : fallback(unfit(name))),
        (error: unknown) => fallback(failed(name, error)),
      ),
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
        : { state: 'found', title: titleOf(drb.definition), describe: drb.definition.purpose }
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
    fits?: (value: unknown) => boolean,
  ) => {
    const found = kind(ref)
    if (found === null) return Promise.resolve(gone(absent(ref.kind)))
    return within(timeoutMs, ref.kind, () => run(found), failing, fits)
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
    named(ref) {
      const asIs = { state: 'named', ref } as const
      if (ref.kind === DRB_KIND || kind(ref)?.named === undefined) return Promise.resolve(asIs)
      return ask<Named>(
        ref,
        async each => (await each.named?.(ref, asker)) ?? asIs,
        basis,
        undefined,
        value => FITS.named(value, ref.kind),
      )
    },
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
            FITS.availability,
          ),
    operations: member =>
      member.ref.kind === DRB_KIND
        ? Promise.resolve({ state: 'unsupported', reason: 'name one of its members by path' })
        : ask(
            member.ref,
            each => each.operations(member.ref, member.role, asker),
            reason => ({ state: 'unsupported', reason }),
            undefined,
            FITS.supported,
          ),
    changes: ref =>
      ref.kind === DRB_KIND
        ? Promise.resolve({ state: 'query-only', how: 'show reads it' })
        : ask(
            ref,
            each => each.changes(ref, asker),
            reason => ({ state: 'unsupported', reason }),
            undefined,
            FITS.changes,
          ),
    changesTold: ref =>
      ask<ChangesAnswer | null>(
        ref,
        each => each.changes(ref, asker),
        () => null,
        undefined,
        value => value === null || FITS.changes(value),
      ),
    contributes: ref =>
      ref.kind === DRB_KIND
        ? Promise.resolve(NO_CONTRIBUTION)
        : ask<Contribution | Readonly<{ unread: string }>>(
            ref,
            each => each.contributes(ref, asker),
            reason => ({ unread: reason }),
            undefined,
            value => FITS.contributes(value, kind(ref)?.directory === true),
          ),
  }
}
