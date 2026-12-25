import type { Context } from '@deepseek-ai/cordis'
import { tenantEquals, type TenantId } from '@omne-harness/legal-identity'
import { fail, succeed, type Outcome } from '@omne-harness/operation-result'
import {
  sendAlongLine,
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
type WentOn = Readonly<{ continuedBy: SessionId }>
type Heard = Outcome<WordHeard, SessionFailure>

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
  /** The Run a session has now, null for none, or the session that goes on with its work; undefined while it cannot be read. */
  running: (at: Where) => Promise<string | null | WentOn | undefined>
  accept: (
    input: Where & Readonly<{ operation: string; value: Ordinary }>,
  ) => Promise<Answer> | undefined
  interrupt: (
    input: Where & Readonly<{ operation: string; run?: string; urgent: Ordinary }>,
  ) => Promise<Answer> | undefined
}>

const AWAY = fail<SessionFailure>({
  kind: 'unavailable',
  owner: '@omne-harness/session-input-sources',
  diagnostic: 'Session is not here now',
})
/** What a refusal tells of a word: the operation is of this word alone, so a conflict is the same word taken into another Run. */
const HEARD: Partial<Record<SessionFailure['kind'], Heard>> = {
  terminal: succeed('idle'),
  conflict: succeed('interrupted'),
}
const inserted = (answer: Answer): boolean =>
  'ok' in answer && (answer.ok as { progress?: unknown } | null)?.progress !== null

export function systemWords(deps: SystemWordDeps) {
  async function sessionOf(tenant: TenantId, scope: string): Promise<SessionId | undefined> {
    const owner = await deps.owners()?.lookup({ ref: scope } as never)
    return owner?.kind === 'bound' && tenantEquals(owner.tenant, tenant) ? owner.session : undefined
  }
  /** One word to one session of the line; the session that goes on is asked when this one does not. */
  async function tellOne(at: Where, word: SystemWord): Promise<Heard> {
    const ids = sourceRequestIdentities({ ...at, source: word.source, request: word.name })
    const input = word.input(ids.input)
    if (word.wakes) {
      const accepted = (await deps.accept({ ...at, operation: ids.accept, value: input })) ?? AWAY
      return 'ok' in accepted ? succeed('woken') : accepted
    }
    const run = await deps.running(at)
    if (run === undefined) return AWAY
    if (run === null) return succeed('idle')
    const asked = { ...at, operation: ids.accept, urgent: input }
    // A session that handed its work on is asked too: it knows a word it took before that, whose answer was lost.
    const answer =
      (await deps.interrupt(typeof run === 'string' ? { ...asked, run } : asked)) ?? AWAY
    if ('ok' in answer) return succeed(inserted(answer) ? 'interrupted' : 'idle')
    return HEARD[answer.failure.kind] ?? answer
  }
  async function tell(tenant: TenantId, word: SystemWord): Promise<WordHeard> {
    const address = await sessionOf(tenant, word.scope)
    if (address === undefined) return 'not-told'
    const heard = await sendAlongLine(address, session => tellOne({ tenant, session }, word))
    return 'ok' in heard ? heard.ok : 'not-told'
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
    const work = await readWork({ principal: issued.ok, ...at, opensAtRest: true })
    if (work === undefined || 'failure' in work) return undefined
    const { run, continuedBy } = work.ok
    if (continuedBy !== undefined) return { continuedBy }
    return run.kind === 'active' ? run.run : null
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
