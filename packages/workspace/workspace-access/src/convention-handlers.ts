import type { AccessContribution } from '@omne-harness/access-cordis-contract'
import {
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
          directories: declared.directories.map(each => ({
            path: each.path,
            convention: each.standing.convention,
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

function askedOf({ convention, into, install }: DeclarationBody): DeclareAsked | null {
  const name = conventionName(convention)
  return name === null ? null : { convention: name, into, install }
}

const notCommitted = <B>(body: B) => ({ outcome: 'not-committed', body }) as const

function because(why: NotDeclaredReason) {
  return why.kind === 'unreadable' || why.kind === 'refused' || why.kind === 'full'
    ? why
    : { kind: why.kind }
}

function declaredOf(answer: DeclareAnswer) {
  switch (answer.kind) {
    case 'declared':
      return { outcome: 'succeeded', body: { changed: answer.changed } } as const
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
      if (asked === null) return invalid('not-a-convention')
      try {
        const at = { ...ready.at, path: body.path }
        return declaredOf(await ready.conventions.declare(ready.caller, at, body.operation, asked))
      } catch {
        return UNKNOWN
      }
    },

    async 'query-declare-convention'(call, body) {
      const ready = await prepareInstance(input, call.principal, body)
      if (ready.outcome !== null) return ready
      const asked = askedOf(body)
      if (asked === null) return invalid('not-a-convention')
      try {
        const at = { ...ready.at, path: body.path }
        const fate = await ready.conventions.fate(ready.caller, at, body.operation, asked)
        switch (fate.kind) {
          case 'declared':
          case 'unknown':
          case 'not-declared':
            return { outcome: 'succeeded', body: fate }
          default:
            return notReached(fate)
        }
      } catch {
        return UNAVAILABLE
      }
    },
  }
}
