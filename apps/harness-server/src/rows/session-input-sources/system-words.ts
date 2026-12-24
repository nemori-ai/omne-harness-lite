import type { Context } from '@deepseek-ai/cordis'
import { tenantEquals, type TenantId } from '@omne-harness/legal-identity'
import {
  sourceRequestIdentities,
  type InputId,
  type InputSourceName,
  type RoutedInput,
  type SessionFailure,
  type SessionId,
} from '@omne-harness/session-contract'
import type { SessionScopeOwnershipSource } from '../../entry/session-scope-source.ts'
import { sessionWorkReaderOf } from '../../entry/tool-requests.ts'
import { coordinatorPrincipalsOf } from '../session-adapters/coordinator.ts'
import { toolHitlHolder } from '../tool-hitl/holder.ts'
import { interruptOf, sessionsPortDeps } from './port.ts'

type Ordinary = Extract<RoutedInput, { kind: 'ordinary' }>
type Answer = Readonly<{ ok: unknown }> | Readonly<{ failure: SessionFailure }>
type Where = Readonly<{ tenant: TenantId; session: SessionId }>

/** What a part of the system has to say to the session of a scope. By its name it is one word, however often it is told. */
export type SystemWord = Readonly<{
  scope: string
  name: string
  source: InputSourceName
  /** It wakes a session at rest; else it is only for a Run at work. */
  wakes: boolean
  input: (input: InputId) => Ordinary
}>
export type WordHeard = 'interrupted' | 'woken' | 'idle' | 'not-told'

export type SystemWordDeps = Readonly<{
  owners: () => SessionScopeOwnershipSource | undefined
  /** The Run a session has now; null for none, undefined while it cannot be read. */
  running: (at: Where) => Promise<string | null | undefined>
  accept: (
    input: Where & Readonly<{ operation: string; value: Ordinary }>,
  ) => Promise<Answer> | undefined
  interrupt: (
    input: Where & Readonly<{ operation: string; run: string; urgent: Ordinary }>,
  ) => Promise<Answer> | undefined
}>

const inserted = (answer: Answer): boolean =>
  'ok' in answer && (answer.ok as { progress?: unknown } | null)?.progress !== null

export function systemWords(deps: SystemWordDeps) {
  async function sessionOf(tenant: TenantId, scope: string): Promise<SessionId | undefined> {
    const owner = await deps.owners()?.lookup({ ref: scope } as never)
    return owner?.kind === 'bound' && tenantEquals(owner.tenant, tenant) ? owner.session : undefined
  }
  async function tell(tenant: TenantId, word: SystemWord): Promise<WordHeard> {
    const session = await sessionOf(tenant, word.scope)
    if (session === undefined) return 'not-told'
    const at = { tenant, session }
    const ids = sourceRequestIdentities({ ...at, source: word.source, request: word.name })
    const input = word.input(ids.input)
    if (word.wakes) {
      const accepted = await deps.accept({ ...at, operation: ids.accept, value: input })
      return accepted !== undefined && 'ok' in accepted ? 'woken' : 'not-told'
    }
    const run = await deps.running(at)
    if (run === undefined) return 'not-told'
    if (run === null) return 'idle'
    const answer = await deps.interrupt({ ...at, operation: ids.accept, run, urgent: input })
    if (answer === undefined) return 'not-told'
    if ('failure' in answer) return answer.failure.kind === 'terminal' ? 'idle' : 'not-told'
    return inserted(answer) ? 'interrupted' : 'idle'
  }
  return {
    tell: (tenant: TenantId, word: SystemWord) =>
      tell(tenant, word).catch(() => 'not-told' as const),
  }
}

function runOf(ctx: Context): SystemWordDeps['running'] {
  const readWork = sessionWorkReaderOf(ctx)
  return async at => {
    const issued = await coordinatorPrincipalsOf(ctx)(at)
    if ('failure' in issued) return undefined
    const work = await readWork({ principal: issued.ok, ...at })
    if (work === undefined || 'failure' in work) return undefined
    return work.ok.run.kind === 'active' ? work.ok.run.run : null
  }
}

export function systemWordDepsOf(ctx: Context, system: unknown): SystemWordDeps {
  const accept = sessionsPortDeps(ctx).accept
  const interrupt = interruptOf(ctx)
  return {
    owners: () => toolHitlHolder(ctx).scopeOwners(),
    running: runOf(ctx),
    accept: input => accept()?.({ principal: system, ...input } as never),
    interrupt: input =>
      interrupt()?.({ principal: system, ...input, decision: input.urgent.origin } as never),
  }
}
