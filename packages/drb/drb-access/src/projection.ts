import {
  readJsonText,
  writeJsonText,
  type JsonLimits,
  type JsonValue,
} from '@omne-harness/json-text'
import { tenantCodec, type TenantId as LegalTenantId } from '@omne-harness/legal-identity'
import { encodeInstant, parseInstant, type Instant } from '@omne-harness/utc-instant'
import { lastKnownOf, subscriptionsOf, titleOf, watchingOf } from '@omne-harness/drb-contract'
import type {
  Actor,
  Attached,
  AttachedPlace,
  Availability,
  ChangesAnswer,
  Drb,
  DrbId,
  DrbView,
  ImpactView,
  Instant as DrbInstant,
  Json,
  MemberView,
  NamedChange,
  NewMember,
  RecordRead,
  Refusal,
  ResourceRef,
  Seen,
  SleepPolicy,
} from '@omne-harness/drb-contract'
import type {
  DrbAttachedBody,
  DrbBody,
  DrbEntryBody,
  DrbRemarkBody,
  DrbWakingBody,
  DrbImpactBody,
  DrbMemberViewBody,
  DrbPlaceBody,
  DrbRefusalBody,
  DrbSeenBody,
  DrbViewBody,
} from '@omne-harness/drb-protocol'

type JsonObject = Extract<JsonValue, { readonly kind: 'object' }>
export type WireRef = DrbBody['definition']['members'][number]['ref']
type WireRole = DrbBody['definition']['members'][number]['role']

const SECONDS = '0000-00-00T00:00:00'

export function tenantTextOf(tenant: LegalTenantId): string {
  const encoded = tenantCodec.encode(tenant)
  if (!encoded.ok) throw new TypeError('drb-access: tenant is not a minted TenantId')
  return encoded.value
}

/** DRB keeps instants as text with milliseconds; the protocol carries them as instants. */
export function instantOf(text: string): Instant {
  const parsed = parseInstant(text)
  if (!parsed.ok) throw new TypeError('drb-access: the domain kept an invalid instant')
  return parsed.value
}

export function instantText(instant: Instant): DrbInstant {
  const text = encodeInstant(instant)
  const fraction = text.slice(SECONDS.length + 1, -1)
  return `${text.slice(0, SECONDS.length)}.${fraction.replace(/0+$/u, '').padEnd(3, '0')}Z` as DrbInstant
}

/** A value DRB gives back is within what it took in; the entry's own limits still bound the answer. */
const WIDE: JsonLimits = {
  maxBytes: 16_777_216,
  maxDepth: 256,
  maxItems: 1_000_000,
  maxMembers: 100_000,
  maxStringLength: 16_777_216,
  maxNumberLength: 1_000,
}

export function treeOf(value: Json): JsonValue {
  const read = readJsonText(JSON.stringify(value), WIDE)
  if (read.kind !== 'ok')
    throw new TypeError('drb-access: the domain gave a value that is not JSON')
  return read.value
}

export const plainOf = (value: JsonValue): Json => JSON.parse(writeJsonText(value)) as Json

export function refusalOf(refusal: Refusal): DrbRefusalBody {
  const { code, reason, next, detail } = refusal
  return detail === undefined
    ? { code, reason, next }
    : { code, reason, next, detail: treeOf(detail) as JsonObject }
}

const refOf = ({ kind, identity, scope }: ResourceRef): WireRef =>
  scope === undefined ? { kind, identity } : { kind, identity, scope: treeOf(scope) }

export const refIn = ({ kind, identity, scope }: WireRef): ResourceRef =>
  scope === undefined ? { kind, identity } : { kind, identity, scope: plainOf(scope) }

const roleIn = ({ name, purpose }: WireRole) => ({ name, purpose })

export const newMembersIn = (members: readonly Readonly<{ ref: WireRef; role: WireRole }>[]) =>
  members.map((each): NewMember => ({ ref: refIn(each.ref), role: roleIn(each.role) }))

export const sleepIn = (sleep: SleepPolicy | undefined) => (sleep === undefined ? {} : { sleep })

export function actorOf(actor: Actor): DrbBody['createdBy'] {
  if (actor.kind === 'person') return { kind: 'person', principal: actor.principal }
  if (actor.kind === 'system') return { kind: 'system', component: actor.component }
  return { kind: 'agent', principal: actor.principal, consumer: actor.consumer }
}

export function drbOf(drb: Drb): DrbBody {
  const { definition, life } = drb
  return {
    id: drb.id,
    definition: {
      revision: definition.revision,
      title: titleOf(definition),
      ...(definition.onlyFor === undefined ? {} : { onlyFor: definition.onlyFor }),
      purpose: definition.purpose,
      scope: definition.scope,
      members: definition.members.map(member => ({
        id: member.id,
        ref: refOf(member.ref),
        role: roleIn(member.role),
      })),
      ...(definition.kept === undefined
        ? {}
        : {
            kept: definition.kept.map(({ id, ref, role }) => ({
              id,
              ref: refOf(ref),
              role: roleIn(role),
            })),
          }),
      sleep: definition.sleep,
    },
    minted: drb.minted,
    createdBy: actorOf(drb.createdBy),
    derivedFrom: drb.derivedFrom,
    life:
      life.state === 'open'
        ? { state: 'open', sleep: life.sleep }
        : { state: life.state, at: instantOf(life.at), by: actorOf(life.by) },
    createdAt: instantOf(drb.createdAt),
    updatedAt: instantOf(drb.updatedAt),
  }
}

export function memberViewOf(view: MemberView): DrbMemberViewBody {
  const { member, resolved, availability, operations, changes } = view
  return {
    member: { id: member.id, ref: refOf(member.ref), role: roleIn(member.role) },
    resolved,
    operations:
      'unsupported' in operations
        ? { state: 'unsupported', reason: operations.unsupported }
        : {
            state: 'supported',
            list: operations.map(each => ({
              name: each.name,
              summary: each.summary,
              parameters: treeOf(each.parameters),
              effect: each.effect,
              conditions: each.conditions,
            })),
          },
    availability: availabilityOf(availability),
    changes: changesOf(changes),
  }
}

function availabilityOf(answer: Availability): DrbMemberViewBody['availability'] {
  if (answer.state !== 'basis-unavailable') return answer
  const last = lastKnownOf(answer)
  const unread = { state: answer.state, reason: answer.reason }
  return last === null
    ? unread
    : { ...unread, lastKnown: { state: last.state, at: instantOf(last.at) } }
}

function changesOf(answer: ChangesAnswer): DrbMemberViewBody['changes'] {
  if (answer.state !== 'observable') return answer
  const subscriptions = subscriptionsOf(answer)?.map(({ type, scope, filter }) => ({
    type,
    ...(scope === undefined ? {} : { scope }),
    ...(filter === undefined ? {} : { filter: treeOf(filter) }),
  }))
  const watched = watchingOf(answer)
  const standing =
    watched?.state === 'interrupted' ? { ...watched, since: instantOf(watched.since) } : watched
  return {
    state: 'observable',
    source: answer.source,
    filter: treeOf(answer.filter),
    ...(subscriptions === undefined ? {} : { subscriptions }),
    ...(standing === null ? {} : { standing }),
  }
}

type Wired = Readonly<{ entries: DrbEntryBody[]; notes?: DrbRemarkBody[]; wakes?: DrbWakingBody[] }>
/** The record as the protocol carries it: a remark is no entry of the kinds revision 1 knows, so remarks go in a list of their own. */
export function recordOf(read: readonly RecordRead[]): Wired {
  const entries: DrbEntryBody[] = []
  const notes: DrbRemarkBody[] = []
  const wakes: DrbWakingBody[] = []
  for (const { seq, at, by, what, fate } of read) {
    const head = { seq, at: instantOf(at), by: actorOf(by) }
    if (what.kind === 'checked') {
      wakes.push({ ...head, members: what.members.map(each => ({ ...each })) })
      continue
    }
    if (what.kind === 'note') {
      const { member, words, request } = what
      notes.push({ ...head, member: member === null ? null : [...member], words, request })
    } else entries.push(fate === null ? { ...head, what } : { ...head, what, fate })
  }
  return {
    entries,
    ...(notes.length === 0 ? {} : { notes }),
    ...(wakes.length === 0 ? {} : { wakes }),
  }
}

export function viewOf(view: DrbView): DrbViewBody {
  const { aggregate, users } = view
  const recent = recordOf(view.recent)
  if (view.standing === 'deleted' || view.standing === 'absent')
    throw new TypeError('drb-access: a view of a DRB that is not there')
  return {
    drb: drbOf(view.drb),
    standing: view.standing,
    members: view.members === null ? null : view.members.map(memberViewOf),
    aggregate:
      aggregate === null
        ? null
        : { ready: aggregate.ready, notReady: aggregate.notReady, unknown: aggregate.unknown },
    users:
      users.kind === 'read'
        ? {
            kind: 'read',
            value: users.value.map(({ ref, idleSince }) => ({
              ref,
              idleSince: idleSince === null ? null : instantOf(idleSince),
            })),
          }
        : users,
    subscribers: view.subscribers,
    follows: view.follows.map(({ recipient, member, level }) => ({
      recipient,
      member: member === null ? null : [...member],
      level,
    })),
    recorded: view.recorded,
    recent: recent.entries,
    handoffs: recordOf(view.handoffs).entries,
    ...(recent.notes === undefined ? {} : { notes: recent.notes }),
    ...(recent.wakes === undefined ? {} : { wakes: recent.wakes }),
    pending: view.pending.map(({ member, event, since, reason }) => ({
      member,
      event,
      since: instantOf(since),
      reason,
    })),
  }
}

export function impactOf(view: ImpactView): DrbImpactBody {
  return {
    action: view.action,
    impact: view.impact,
    basis: view.basis,
    stays: view.stays,
    seenSeq: view.seenSeq,
    calls: view.calls,
  }
}

type WireChange = Readonly<{
  title?: string
  purpose?: string
  scope?: string
  sleep?: SleepPolicy
  remove?: readonly string[]
  add?: readonly Readonly<{ ref: WireRef; role: WireRole; at?: number }>[]
  move?: readonly Readonly<{ id: string; to: number }>[]
  roles?: readonly Readonly<{ id: string; role: WireRole }>[]
  readonly?: readonly Readonly<{ id: string; readonly: boolean }>[]
}>

export function changeIn(change: WireChange): NamedChange {
  const { add, move, roles, remove, readonly, ...words } = change
  return {
    ...words,
    ...(remove === undefined ? {} : { remove }),
    ...(readonly === undefined ? {} : { readonly }),
    ...(add === undefined
      ? {}
      : {
          add: add.map(({ ref, role, at }) => ({
            ref: refIn(ref),
            role: roleIn(role),
            ...(at === undefined ? {} : { at }),
          })),
        }),
    ...(move === undefined ? {} : { move }),
    ...(roles === undefined
      ? {}
      : { roles: roles.map(({ id, role }) => ({ id, role: roleIn(role) })) }),
  }
}

const seenOf = (seen: Seen): DrbSeenBody =>
  seen.kind === 'resource' ? { kind: 'resource', ref: refOf(seen.ref) } : seen

export const seenIn = (seen: DrbSeenBody): Seen => {
  if (seen.kind === 'resource') return { kind: 'resource', ref: refIn(seen.ref) }
  return seen.kind === 'drb' ? { ...seen, drb: seen.drb as DrbId } : seen
}

function placeOf({ ref, role, brought, readonly, gave }: AttachedPlace, at: number): DrbPlaceBody {
  const root = gave.state === 'given' ? gave.roots[0] : undefined
  const reason = 'reason' in gave ? gave.reason : 'it gives no directory'
  const state = gave.state === 'given' || gave.state === 'nothing' ? 'unread' : gave.state
  return {
    ref: refOf(ref),
    name: root?.name ?? role.name,
    role: roleIn(role),
    main: at === 0,
    readonly,
    writable: !readonly && (root?.writable ?? true),
    brought,
    standing:
      root === undefined ? { state, reason } : { state: 'usable', directory: root.directory },
  }
}

export const attachedOf = ({ seen, drb, places, held }: Attached): DrbAttachedBody => ({
  seen: seenOf(seen),
  drb,
  places: places.map(placeOf),
  held: held.map(({ over: _over, ref, ...each }) => ({
    ...each,
    directories: [...each.directories],
    ...(ref === undefined ? {} : { ref: refOf(ref) }),
  })),
})
