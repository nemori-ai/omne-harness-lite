import type { AccessContribution } from '@omne-harness/access-cordis-contract'
import {
  CONVENTION_BOUNDS,
  conventionName,
  offerOf,
  type ConventionHere,
  type ConventionsHere,
  type DeclareAnswer,
  type DeclareAsked,
  type NotDeclaredReason,
} from '@omne-harness/workspace-contract'
import type {
  WorkspaceConventionHereBody,
  WorkspaceConventionsBody,
  WorkspaceProtocol,
} from '@omne-harness/workspace-protocol'
import {
  invalid,
  notReached,
  prepareInstance,
  UNAVAILABLE,
  type WorkspaceContributionInput,
} from './prepare.ts'

type Handlers = Pick<
  AccessContribution<WorkspaceProtocol>['operations'],
  'read-conventions' | 'declare-convention' | 'query-declare-convention'
>
type DeclarationBody = Parameters<Handlers['declare-convention']>[1]

const UNKNOWN = Object.freeze({ outcome: 'unknown' as const })

function standingOf({
  standing,
  stocked,
}: ConventionHere): WorkspaceConventionHereBody['standing'] {
  switch (standing.kind) {
    case 'in-effect':
      return {
        kind: 'in-effect',
        isThere: standing.isThere,
        title: standing.interpretation.title,
      }
    case 'not-installed':
      return {
        kind: 'not-installed',
        isThere: standing.isThere,
        stocked:
          stocked === null
            ? null
            : {
                plugin: stocked.plugin,
                version: stocked.version,
                title: stocked.interpretation.title,
                standing: stocked.standing,
              },
      }
    case 'conflict':
      return { kind: 'conflict', by: [...standing.by] }
    case 'uninterpreted':
      return { kind: 'uninterpreted', reason: standing.reason }
  }
}

const hereOf = ({ declared, proposed }: ConventionsHere): WorkspaceConventionsBody => ({
  declared:
    declared.kind === 'read'
      ? {
          kind: 'read',
          total: declared.total,
          directories: declared.directories.map(each => ({
            path: each.path,
            convention: each.standing.convention,
            writtenIn: each.writtenIn,
            standing: standingOf(each),
          })),
        }
      : declared,
  proposed: proposed.map(({ path, convention, interpretation, from }) => ({
    path,
    convention,
    title: interpretation.title,
    offer: offerOf(interpretation),
    from,
  })),
})

type Asked = Readonly<{ kind: 'asked'; asked: DeclareAsked } | { kind: 'odd'; reason: string }>

/** Only what is to be followed may need a plugin first, and only this machine can be left out. */
function askedOf({ act, convention: text, into, install }: DeclarationBody): Asked {
  const convention = conventionName(text)
  if (convention === null) return { kind: 'odd', reason: 'not-a-convention' }
  if (act === 'follow') return { kind: 'asked', asked: { act, convention, into, install } }
  if (install !== null || (act === 'not-here' && into !== 'local'))
    return { kind: 'odd', reason: 'bad-request' }
  return {
    kind: 'asked',
    asked:
      act === 'withdraw'
        ? { act, convention, into, install }
        : { act, convention, into: 'local', install },
  }
}

const notCommitted = <B>(body: B) => ({ outcome: 'not-committed', body }) as const

function because(why: NotDeclaredReason) {
  switch (why.kind) {
    case 'conflict':
    case 'overridden':
    case 'unavailable':
      return { kind: why.kind }
    default:
      return why
  }
}

function declaredOf(answer: DeclareAnswer) {
  switch (answer.kind) {
    case 'declared':
      return {
        outcome: 'succeeded',
        body: { changed: answer.changed, aside: [...answer.aside] },
      } as const
    case 'not-installed':
      return notCommitted({
        why: 'not-installed',
        reason: answer.reason,
        detail: answer.detail,
      } as const)
    case 'not-declared':
      return notCommitted({
        why: 'not-declared',
        isInstalled: answer.isInstalled,
        because: because(answer.why),
        aside: [...answer.aside],
      } as const)
    case 'forgotten':
      return notCommitted({ why: 'forgotten', afterMs: answer.afterMs } as const)
    case 'ahead':
      return notCommitted({ why: 'ahead', nowMs: answer.nowMs } as const)
    case 'unknown':
      return UNKNOWN
    default:
      return notReached(answer)
  }
}

export function createConventionHandlers(input: WorkspaceContributionInput): Handlers {
  return {
    async 'read-conventions'(call, body) {
      const ready = await prepareInstance(input, call.principal, body)
      if (ready.outcome !== null) return ready
      if (body.lookedAt.length > CONVENTION_BOUNDS.lookedAt) return invalid('too-many')
      try {
        const read = await ready.conventions.read(ready.caller, ready.at, body.lookedAt)
        return read.kind === 'read'
          ? { outcome: 'succeeded', body: hereOf(read) }
          : notReached(read)
      } catch {
        return UNAVAILABLE
      }
    },

    async 'declare-convention'(call, body) {
      const ready = await prepareInstance(input, call.principal, body)
      if (ready.outcome !== null) return ready
      const asked = askedOf(body)
      if (asked.kind === 'odd') return invalid(asked.reason)
      try {
        const at = { ...ready.at, path: body.path }
        return declaredOf(
          await ready.conventions.declare(ready.caller, at, body.operation, asked.asked),
        )
      } catch {
        return UNKNOWN
      }
    },

    async 'query-declare-convention'(call, body) {
      const ready = await prepareInstance(input, call.principal, body)
      if (ready.outcome !== null) return ready
      const asked = askedOf(body)
      if (asked.kind === 'odd') return invalid(asked.reason)
      try {
        const at = { ...ready.at, path: body.path }
        const fate = await ready.conventions.fate(ready.caller, at, body.operation, asked.asked)
        switch (fate.kind) {
          case 'unknown':
            return { outcome: 'succeeded', body: fate }
          case 'declared':
          case 'not-declared':
            return { outcome: 'succeeded', body: { ...fate, aside: [...fate.aside] } }
          default:
            return notReached(fate)
        }
      } catch {
        return UNAVAILABLE
      }
    },
  }
}
