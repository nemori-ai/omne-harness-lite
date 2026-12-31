import type { DurableEvidence } from '@omne-harness/agent-contract'
import type { Outcome } from '@omne-harness/operation-result'
import { withPick } from '@omne-harness/permissions'
import {
  deriveSessionOperation,
  type DeclarationChange,
  type SessionFailure,
  type SessionId,
  type SessionManagement,
  type SessionOperationId,
  type WorkSnapshot,
} from '@omne-harness/session-contract'
import type { TenantId } from '@omne-harness/legal-identity'
import type { PermissionDeclaration } from '../../entry/permission-declarations.ts'
import {
  declaredPermission,
  type AskedGate,
  type ToolPermissionAction,
} from './current-tool-permission.ts'

type Gate = Pick<ToolPermissionAction, 'tenant' | 'capability' | 'definition' | 'gate'>
type Actor = Readonly<{
  principal: ToolPermissionAction['principal']
  tenant: TenantId
  session: SessionId
}>
type Assignment = Extract<DeclarationChange, { kind: 'permission-assignment' }>

/** Prohibits a gate, or one target at it, for one session, on the answer a person gave on the card it asked by. */
export type SessionDenials = Readonly<{
  writable(gate: Gate): boolean
  deny(
    input: Gate &
      Readonly<{
        principal: ToolPermissionAction['principal']
        session: string
        /** The gate of the card that was answered: the prohibition is written there or nowhere. */
        asked: AskedGate
        card: DurableEvidence
        source: DurableEvidence
        target?: string
      }>,
  ): Promise<'written' | 'another-gate' | 'not-writable' | 'unavailable'>
}>

export type SessionDenialPorts = Readonly<{
  declarations(tenant: TenantId): readonly PermissionDeclaration[]
  readWork(actor: Actor): Promise<Outcome<WorkSnapshot, SessionFailure>> | undefined
  change(
    actor: Actor,
    operation: SessionOperationId,
    declaration: Assignment,
  ): ReturnType<SessionManagement<unknown>['change']> | undefined
}>

// The permissions of the session moved between the read and the write: read again, a few times.
const ATTEMPTS = 3

function deniable(declarations: readonly PermissionDeclaration[], gate: Gate) {
  const found = declaredPermission(declarations, gate)?.interpretation
  const denies = found?.effects.filter(entry => entry.effect === 'deny') ?? []
  if (found === undefined || denies.length !== 1) return undefined
  return found.definition.assignmentLayers.includes('session')
    ? { ...found, pick: denies[0]!.value }
    : undefined
}

export function createSessionDenials(ports: SessionDenialPorts): SessionDenials {
  type Denial = Parameters<SessionDenials['deny']>[0]
  type Deniable = NonNullable<ReturnType<typeof deniable>>

  async function attempt(input: Denial, { binding, definition, pick }: Deniable) {
    const { principal, tenant, card, source, target } = input
    const session = input.session as SessionId
    const actor = { principal, tenant, session }
    const read = await ports.readWork(actor)
    if (read === undefined || 'failure' in read) return 'unavailable'
    const { revision, assignments } = read.ok.permissions
    const { capabilityId, enforcementKey } = binding
    const held = assignments.find(
      item => item.capabilityId === capabilityId && item.enforcementKey === enforcementKey,
    )?.rule
    const own = target === undefined ? held : held?.targets?.find(entry => entry.target === target)
    if (own?.pick === pick) return 'written'
    const rule = withPick(held ?? null, pick, target)
    if (rule === undefined) return 'not-writable'
    const decision = { kind: 'authorization', session, card, decision: source } as const
    const result = await ports.change(actor, deriveSessionOperation(decision), {
      kind: 'permission-assignment',
      capabilityId,
      enforcementKey,
      definition: definition.reference,
      rule,
      expectedRevision: revision,
      authorization: card,
      answer: source,
    })
    if (result === undefined) return 'unavailable'
    if ('ok' in result) return 'written'
    const { kind } = result.failure
    if (kind === 'changed') return 'moved'
    return kind === 'denied' || kind === 'invalid' ? 'not-writable' : 'unavailable'
  }

  return Object.freeze({
    writable: gate => deniable(ports.declarations(gate.tenant), gate) !== undefined,
    async deny(input) {
      const found = deniable(ports.declarations(input.tenant), input)
      if (found === undefined) return 'not-writable'
      const { capabilityId, enforcementKey } = found.binding
      if (
        capabilityId !== input.asked.capabilityId ||
        enforcementKey !== input.asked.enforcementKey
      )
        return 'another-gate'
      try {
        for (let tried = 0; tried < ATTEMPTS; tried += 1) {
          const written = await attempt(input, found)
          if (written !== 'moved') return written
        }
      } catch {
        return 'unavailable'
      }
      return 'not-writable'
    },
  })
}
