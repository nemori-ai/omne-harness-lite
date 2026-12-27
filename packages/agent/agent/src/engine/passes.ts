import type { ContentBlock } from '@omne-harness/content-block'
import type {
  Access,
  ActionId,
  AgentPoint,
  Adoption,
  AgentExecutionId,
  AgentPass,
  ChainMember,
  Conclusion,
  ExtensionChain,
  ExtensionInvocationResult,
  ExtensionReplayBinding,
  Failure,
  LoopRecordEntry,
  MemberActed,
  Subject,
} from '@omne-harness/agent-contract'
import { overGrowing } from '@omne-harness/canonical-json/record'
import { succeed, type Outcome } from '@omne-harness/operation-result'
import type { AgentDependencies } from '../construction.ts'
import {
  concludeCall,
  membersAt,
  reduceChain,
  replayBinding,
  requestedCall,
  vetoes,
  type Concluded,
  type PassEffect,
  type PassPlace,
} from '../extension-chain.ts'
import { canonical } from '../canonical.ts'
import { agentEvidence } from '../identities.ts'

// A pass at one of Agent's points, driven from the record: the chain read once as it opens, each member concluded in order.

export type PassPorts<P> = Pick<
  AgentDependencies<P, ContentBlock>,
  'adoptions' | 'extensions' | 'enabledExtensions' | 'systemExtensions' | 'clock'
>
type At<P> = Access<P> & Readonly<{ execution: AgentExecutionId }>

export type PassAt = PassPlace & Readonly<{ id: string; action: ActionId | null }>

export const passKey = (call: number, serves: ActionId | null, point: AgentPoint): string =>
  `${call}/${serves ?? '-'}/${point}`

type Named = Readonly<{ declaration: Readonly<{ name: string }>; implementation: unknown }>

/** One member for each extension given more than once alike; the first keeps its place in the chain. */
export function distinct<M extends Named>(members: readonly M[]): readonly M[] {
  const seen = new Set<string>()
  return members.filter(member => {
    const said = canonical([member.declaration, member.implementation])
    if (seen.has(said)) return false
    seen.add(said)
    return true
  })
}

/** Why member `ordinal` does not run: the chain holds the same extension from elsewhere with other content. */
export function conflictOf(members: readonly Named[], ordinal: number): string | null {
  const name = members[ordinal]?.declaration.name
  const rival = members.some((other, at) => at !== ordinal && other.declaration.name === name)
  return rival ? `conflict: ${name} is given more than once with different content` : null
}

export async function chainMembers<P>(
  ports: PassPorts<P>,
  at: At<P>,
  definition: Adoption,
  pass: PassAt,
): Promise<Outcome<readonly string[], Failure>> {
  const chain = await openChain(ports, at, definition, pass)
  return 'failure' in chain
    ? chain
    : succeed(chain.ok.members.map(member => JSON.stringify(member)))
}

/** Every member the definition, the tenant and the assembly give at this place, read once. */
export async function openChain<P>(
  ports: PassPorts<P>,
  at: At<P>,
  definition: Adoption,
  pass: PassAt,
): Promise<Outcome<ExtensionChain, Failure>> {
  const { principal, tenant } = at
  const resolved = await ports.adoptions.resolve({ principal, tenant, adoption: definition })
  if ('failure' in resolved) return resolved
  const { position, dimension, purpose } = pass
  const where = { ...at, position, dimension, purpose }
  const enabled =
    ports.enabledExtensions === undefined
      ? succeed({ members: [], basis: null })
      : await ports.enabledExtensions.read(where)
  if ('failure' in enabled) return enabled
  const system =
    ports.systemExtensions === undefined ? succeed([]) : await ports.systemExtensions.read(where)
  if ('failure' in system) return system
  const members = distinct(
    membersAt(pass, {
      definition: (resolved.ok.extensions ?? []).map(declaration => ({
        declaration,
        implementation: definition,
      })),
      tenant: enabled.ok.members,
      system: system.ok,
    }),
  )
  return succeed({ position, dimension, purpose, pass: pass.id, members, basis: enabled.ok.basis })
}

export function chainOf(pass: PassAt, recorded: AgentPass): ExtensionChain {
  const { position, dimension, purpose } = pass
  const members = recorded.chain.map(item => JSON.parse(item) as ChainMember)
  return { position, dimension, purpose, pass: pass.id, members, basis: null }
}

const recordedAt = ({
  call,
  point,
  action,
}: Pick<AgentPass, 'call' | 'point' | 'action'>): string =>
  `${String(call)}/${point}/${action ?? ''}`

const concludedIn = overGrowing<LoopRecordEntry, Map<string, Conclusion[]>>(
  () => new Map(),
  (so, entry) => {
    if (entry.kind !== 'agent-member') return
    const key = recordedAt(entry)
    so.set(key, [...(so.get(key) ?? []), entry.conclusion as unknown as Conclusion])
  },
)

export const conclusionsOf = (
  entries: readonly LoopRecordEntry[],
  recorded: AgentPass,
): readonly Conclusion[] => concludedIn(entries).get(recordedAt(recorded)) ?? []

/** Invokes member `ordinal` of the chain and reads what it concluded; replay when this process did not request it. */
export async function concludeMember<P>(
  ports: PassPorts<P>,
  at: At<P>,
  chain: ExtensionChain,
  ordinal: number,
  action: ActionId | null,
  subject: Subject,
  earlier: readonly Conclusion[],
  fresh: boolean,
  signal: AbortSignal,
  asked: MemberCards = NOT_ASKED,
  acted: readonly MemberActed[] | null = null,
): Promise<Outcome<Concluded, Failure>> {
  const { principal, tenant, execution } = at
  const input = agentEvidence(`${chain.pass}/${action ?? ''}/input/${ordinal}`, subject)
  const call = requestedCall(chain, ordinal, action, input)
  const system = chain.members[ordinal]?.source === 'system'
  const owner = system ? ports.systemExtensions : ports.extensions
  const instant = await ports.clock.now()
  if ('failure' in instant) return instant
  const invocation = {
    mode: fresh ? 'fresh' : 'replay',
    subject,
    trigger: null,
    at: instant.ok,
  } as const
  const conflict = conflictOf(chain.members, ordinal)
  if (conflict !== null)
    return succeed(concludeCall(call, invocation, { kind: 'errored', error: conflict }))
  if (asked.given !== null) return succeed(concludeCall(call, invocation, asked.given))
  const resolved = await owner?.resolve({ principal, tenant, passage: call })
  // A member a person answered is called again in replay mode, its binding holding the rounds and the replies.
  const mode =
    asked.rounds.length > 0
      ? ({
          kind: 'replay',
          binding: { passage: call.id, rounds: asked.rounds, control: 'valid' },
        } as const)
      : fresh
        ? ({ kind: 'fresh' } as const)
        : ({ kind: 'replay', binding: replayBinding(call) } as const)
  const request = {
    position: call.position,
    subject,
    earlier,
    execution,
    passage: call.id,
    ...(system && acted !== null && acted.length > 0 && { acted }),
  }
  const result =
    resolved === undefined || 'failure' in resolved
      ? ({ kind: 'notStartedUnavailable' } as const)
      : await resolved.ok.invoke(
          call.dimension === null ? request : { ...request, dimension: call.dimension },
          signal,
          mode,
        )
  if (result.kind === 'act' && system && acted !== null)
    return succeed({ kind: 'act', act: result.act, after: acted.length })
  return succeed(concludeCall(call, invocation, result))
}

export type MemberCards = Readonly<{
  rounds: ExtensionReplayBinding['rounds']
  given: ExtensionInvocationResult | null
}>
const NOT_ASKED: MemberCards = { rounds: [], given: null }

export const ended = (chain: ExtensionChain, conclusions: readonly Conclusion[]): boolean =>
  conclusions.length === chain.members.length || conclusions.some(vetoes)

export const effectOf = (subject: Subject, conclusions: readonly Conclusion[]): PassEffect =>
  reduceChain(subject, conclusions)

export const vetoReason = (effect: PassEffect): string => {
  const output = effect.veto?.output
  return output?.kind === 'veto' && typeof output.reason === 'string'
    ? output.reason
    : 'an extension vetoed the call'
}

export const rewrittenArguments = (effect: PassEffect): string | null => {
  const subject = effect.subject as Readonly<{ effectiveArguments?: unknown }>
  return typeof subject.effectiveArguments === 'string' ? subject.effectiveArguments : null
}
