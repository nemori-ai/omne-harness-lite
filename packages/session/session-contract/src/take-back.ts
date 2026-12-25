import type { TenantId } from '@omne-harness/legal-identity'
import { entries, invalid, originOf, rejected, sourceOf, tenantTextOf } from './decision-support.ts'
import { encodeEntry, fromJsonValue } from './entries.ts'
import type { HistoryEntry } from './faces.ts'
import type { InputId, SessionId, SessionOperationId } from './identity.ts'
import type { AdmittedSource } from './input-sources.ts'
import type { DecideReads, Decision } from './judgments.ts'
import { INGRESS_FAMILIES, deriveIngressOperation } from './operations.ts'
import type { SessionCommand } from './ports.ts'
import type { WorkSnapshot } from './values.ts'

type TakeBack = Extract<SessionCommand, { kind: 'takeBackInput' }>

/** What the log says of one input: whose words it is, and whether an agent has read it. Null: never accepted here. */
export type TakeBackFacts = Readonly<{ role: AdmittedSource['role']; read: boolean }>

/** The kinds the facts are read from: the acceptance of the input, and a delivery of it after that. */
export const TAKE_BACK_KINDS = Object.freeze(['intake.routed', 'message.delivered'] as const)

export const takeBackOf = (
  tenant: TenantId,
  session: SessionId,
  input: InputId,
): SessionOperationId =>
  deriveIngressOperation(INGRESS_FAMILIES.takeBack, [tenantTextOf(tenant), session, input])

type Row = Pick<HistoryEntry, 'kind' | 'payload'>

/** Folds the rows of `TAKE_BACK_KINDS`, newest first, down to the acceptance of the input. A stored delivery may
 *  keep its message elsewhere, so a row is asked only which input it names, and whose. */
export function takeBackFacts(
  input: InputId,
  newestFirst: Iterable<Row>,
): TakeBackFacts | null | 'unreadable' {
  let read = false
  for (const { kind, payload } of newestFirst) {
    const data = payload.kind === 'object' ? fromJsonValue(payload) : null
    if (!isRecord(data)) return 'unreadable'
    if (data['input'] !== input) continue
    if (kind === 'message.delivered') read = true
    else {
      const role = isRecord(data['source']) ? data['source']['role'] : undefined
      return role === 'user' || role === 'system_reminder' ? { role, read } : 'unreadable'
    }
  }
  return null
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

/** The facts from a log held in memory, oldest first. */
export function takeBackReads(
  command: SessionCommand,
  log: readonly HistoryEntry[] | undefined,
): Pick<DecideReads, 'takeBack'> {
  if (command.kind !== 'takeBackInput') return {}
  const kinds: readonly string[] = TAKE_BACK_KINDS
  const rows = (log ?? []).filter(row => kinds.includes(row.kind)).reverse()
  const facts = takeBackFacts(command.input.input, rows)
  return facts === 'unreadable' ? {} : { takeBack: facts }
}

const begunWith = (snapshot: WorkSnapshot, input: InputId): boolean =>
  snapshot.run.kind === 'active' && snapshot.run.initial.includes(input)

/** Takes back words no agent has read; a Run begun for them counts as having read them. */
export function decideTakeBack(
  snapshot: WorkSnapshot,
  command: TakeBack,
  { takeBack }: Pick<DecideReads, 'takeBack'>,
): Decision {
  const { tenant, session, input, operation } = command.input
  if (operation !== takeBackOf(tenant, session, input))
    return invalid('operation', 'not the take-back of its input')
  if (takeBack === undefined)
    return rejected({
      kind: 'unavailable',
      owner: '@omne-harness/session-contract',
      diagnostic: 'the store gave no facts of the input to take back',
    })
  if (takeBack === null || takeBack.role !== 'user')
    return rejected({ kind: 'denied', action: 'takeBackInput' })
  if (snapshot.continuedBy !== undefined && snapshot.wentAlong?.includes(input) === true)
    return rejected({ kind: 'continued', successor: snapshot.continuedBy })
  if (snapshot.lifecycle === 'archived') return rejected({ kind: 'archived' })
  if (takeBack.read || !snapshot.pending.includes(input) || begunWith(snapshot, input))
    return rejected({ kind: 'conflict', operation })
  return entries([
    encodeEntry({ kind: 'intake.taken-back', input }, originOf(sourceOf(operation, 'take-back'))),
  ])
}
