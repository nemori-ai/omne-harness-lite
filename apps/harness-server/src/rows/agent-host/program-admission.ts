import type { Context, Plugin } from '@deepseek-ai/cordis'
import {
  decodeActionId,
  decodeAgentExecutionId,
  type NestedActionAdmission,
  type NestedActionVerdict,
} from '@omne-harness/agent-contract'
import { agentNestedActionsKey } from '@omne-harness/agent-cordis-contract/cordis'
import { principalIssuerKey, principalVerifierKey } from '@omne-harness/identity/cordis'
import { tenantCodec } from '@omne-harness/legal-identity'
import type { ConsumerRef } from '@omne-harness/tool-contract'
import type { ProgramActionAdmission } from '@omne-harness/tool-contract/provider'
import {
  ToolProgramAdmissionService,
  toolProgramAdmissionKey,
} from '@omne-harness/tool-cordis-contract/cordis'
import {
  createSessionCalls,
  localityKey,
  type Locality,
  type SessionCalls,
  type SlotAccess,
} from '../../locality/index.ts'
import { OWNER_ENDED, type LocalInvocationSource } from '@omne-harness/tool-host-local'
import { AGENT_CONSUMER_OWNER } from '../tool-runtime/access.ts'
import { toolRuntimeHolder } from '../tool-runtime/holder.ts'
import { sessionWorkOf } from '../tool-runtime/session-work.ts'

const NOT_AN_ACTION =
  'no Agent action made the call that runs this program, so nothing can release what the program does'

/** The topic the process that holds a session judges the nested actions of its Agent run on. */
export const NESTED_ACTIONS_TOPIC = 'agent.nested-actions'

export type NestedOp = 'admit' | 'withdraw'
/** One nested action as the Agent judges it, without the wait that only the judging process can hold. */
type Asked = Omit<Parameters<NestedActionAdmission<unknown>['admit']>[0], 'signal'>

const VERDICTS = new Set(['allowed', 'denied', 'unanswerable', 'moved', 'asks'])
const away = (diagnostic: string): NestedActionVerdict => ({ kind: 'unanswerable', diagnostic })

const verdictOf = (value: unknown): NestedActionVerdict | undefined =>
  typeof value === 'object' &&
  value !== null &&
  VERDICTS.has((value as { kind?: unknown }).kind as string)
    ? (value as NestedActionVerdict)
    : undefined

/** The nested actions of the executions whose session this process holds; one wait per position, withdrawn when its program stops. */
export function nestedOps(
  nestedOf: () => NestedActionAdmission<unknown> | undefined,
): Readonly<Record<NestedOp, (input: SlotAccess) => Promise<unknown>>> {
  const waits = new Map<string, AbortController>()
  const keyOf = (input: SlotAccess): string => {
    const tenant = tenantCodec.encode(input.tenant)
    return JSON.stringify([
      tenant.ok ? tenant.value : '',
      input['execution'],
      input['parent'],
      input['ordinal'],
    ])
  }
  return {
    async admit(input) {
      const nested = nestedOf()
      if (nested === undefined) return away('no Agent host answers nested actions now')
      const key = keyOf(input)
      const wait = waits.get(key) ?? new AbortController()
      waits.set(key, wait)
      try {
        return await nested.admit({ ...(input as unknown as Asked), signal: wait.signal })
      } finally {
        if (waits.get(key) === wait) waits.delete(key)
      }
    },
    async withdraw(input) {
      waits.get(keyOf(input))?.abort()
      return { kind: 'withdrawn' }
    },
  }
}

/** HS-52: what a program does is judged as an action of the Agent run that the consumer of its Code call names, by the process that holds its session. */
class ReleaseProgramAdmission extends ToolProgramAdmissionService<unknown> {
  readonly admit: ProgramActionAdmission<unknown>['admit']
  constructor(ctx: Context) {
    super(ctx)
    const ops = nestedOps(() => ctx.get(agentNestedActionsKey, false) ?? undefined)
    let calls: SessionCalls<NestedOp> | undefined
    ctx.inject([localityKey], function agentNestedActionsCalls(child) {
      const locality = child.get(localityKey) as Locality
      child.effect(() => {
        const made = createSessionCalls<NestedOp>({
          locality,
          topic: NESTED_ACTIONS_TOPIC,
          verifier: () => child.get(principalVerifierKey, false) ?? undefined,
          issuer: () => child.get(principalIssuerKey, false) ?? undefined,
          ops,
        })
        calls = made
        return () => {
          if (calls === made) calls = undefined
          made.withdraw()
        }
      }, 'agent-host.nested-actions-calls')
    })
    this.admit = async (input, signal) => {
      const found = await madeBy(toolRuntimeHolder(ctx).bundle?.value.programSources(), input)
      if ('kind' in found) return found
      const { owner, work, position } = found
      const execution = decodeAgentExecutionId(work)
      const parent = decodeActionId(position)
      if (owner !== AGENT_CONSUMER_OWNER || 'failure' in execution || 'failure' in parent)
        return { kind: 'denied', reason: NOT_AN_ACTION }
      const { principal, tenant, ordinal, target, relation, asking } = input
      const asked = {
        principal,
        tenant,
        execution: execution.ok,
        parent: parent.ok,
        ordinal,
        target,
        relation,
        asking,
      }
      const session = sessionWorkOf(principal, tenant)?.session
      const through = calls
      if (session === undefined || through === undefined) return admitHere(ctx, asked, signal)
      return admitThrough(through, { ...asked, session }, signal)
    }
  }
}

type ProgramCall = Parameters<ProgramActionAdmission<unknown>['admit']>[0]
type Owners = Pick<LocalInvocationSource<unknown>['programs'], 'ownerOf'>

/** HS-52: the consumer the program's actions belong to. A program called through Tools acts as the Tools call that forwarded it, found in what was kept of both, and only while that one waits. */
export async function madeBy(
  owners: Owners | undefined,
  {
    principal,
    tenant,
    call,
    request,
  }: Pick<ProgramCall, 'principal' | 'tenant' | 'call' | 'request'>,
): Promise<ConsumerRef | NestedActionVerdict> {
  if (owners === undefined) return away('the source of the calls is away')
  const owner = await owners.ownerOf({ principal, tenant, call, request })
  if ('ok' in owner)
    return owner.ok.kind === 'waits' ? owner.ok.consumer : { kind: 'denied', reason: OWNER_ENDED }
  return owner.failure.kind === 'denied'
    ? { kind: 'denied', reason: NOT_AN_ACTION }
    : away('the call that runs this program could not be verified now')
}

export const programAdmissionPlugin: Plugin.Object = {
  name: 'agent-program-admission',
  provide: toolProgramAdmissionKey,
  apply(ctx: Context) {
    new ReleaseProgramAdmission(ctx)
  },
}

function admitHere(ctx: Context, asked: Asked, signal: AbortSignal): Promise<NestedActionVerdict> {
  const nested = ctx.get(agentNestedActionsKey, false)
  if (nested === undefined) return Promise.resolve(away('no Agent host answers nested actions now'))
  return nested.admit({ ...asked, signal })
}

/** The answer of the holder, or none while the program waits no longer: then the holder is told the wait is withdrawn. */
export async function admitThrough(
  calls: SessionCalls<NestedOp>,
  asked: Asked & Readonly<{ session: string }>,
  signal: AbortSignal,
): Promise<NestedActionVerdict> {
  const stopped = Promise.withResolvers<'stopped'>()
  const stop = () => stopped.resolve('stopped')
  if (signal.aborted) stop()
  else signal.addEventListener('abort', stop, { once: true })
  try {
    const sent = asked as unknown as SlotAccess & Readonly<{ session: string }>
    const said = await Promise.race([calls.call('admit', sent), stopped.promise])
    if (said === 'stopped') {
      void calls.call('withdraw', sent).catch(() => undefined)
      return away('the program stopped waiting')
    }
    if (said.kind === 'answered')
      return verdictOf(said.answer) ?? away('the holder gave no verdict')
    return away(said.kind === 'absent' ? 'no holder answered' : (said.diagnostic ?? said.kind))
  } finally {
    signal.removeEventListener('abort', stop)
  }
}
