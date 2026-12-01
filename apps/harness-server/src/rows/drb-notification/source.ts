import { drbIdSchema, tenantIdSchema, type DrbServices } from '@omne-harness/drb-contract'
import {
  eventTypeNameSchema,
  sourceNameSchema,
  type EventTypeDeclaration,
  type EventTypeName,
  type Level,
  type SourceDeclaration,
  type SourceScopes,
} from '@omne-harness/notification-contract'

export const DRB_SOURCE = sourceNameSchema.parse('drb.drbs')
export const DRB_OPERATION = eventTypeNameSchema.parse('drb.operation')
export const DRB_MEMBER = eventTypeNameSchema.parse('drb.member')
export const DRB_RELEASED = eventTypeNameSchema.parse('drb.released')
/** The types a subscription to one DRB is written for; its closing reaches every subscription on it. */
export const ORDINARY_TYPES: readonly EventTypeName[] = [DRB_OPERATION, DRB_MEMBER]

function eventType(
  name: EventTypeName,
  label: string,
  description: string,
  level: Level,
): EventTypeDeclaration {
  return {
    name,
    label,
    description,
    kind: { kind: 'event' },
    subject: {
      presence: 'required',
      hint: '哪一份 DRB：它的身份，drb_ 开头',
      accepts: subject => drbIdSchema.safeParse(subject).success,
    },
    subscribable: ['person', 'agent'],
    nameable: [],
    defaults: { person: level, agent: level },
    external: false,
  }
}

/** DRB as a source: its scope is one DRB, open while it is in use and closed once it is released. */
export function drbSource(
  admit: SourceScopes['admit'],
): SourceDeclaration & Readonly<{ scopes: SourceScopes }> {
  return {
    name: DRB_SOURCE,
    label: 'DRB',
    types: [
      eventType(
        DRB_OPERATION,
        '经它做了一个操作',
        '经这份 DRB 对它的一样成员做了一个操作。内容写是谁做的、哪样成员、哪个操作、指向的调用。对象是这份 DRB。',
        'off',
      ),
      eventType(
        DRB_MEMBER,
        '成员的生命周期变了',
        '这份 DRB 里作为成员的另一份 DRB 被释放或删除了。对象是持有它的这份 DRB。',
        'off',
      ),
      eventType(
        DRB_RELEASED,
        '已释放',
        '这份 DRB 已释放或删除：订了它的各收到这一条，之后不再收到它的变化。对象是这份 DRB。',
        'strong',
      ),
    ],
    scopes: { closing: DRB_RELEASED, admit },
  }
}

/** A DRB is open while it stands awake or asleep; released, deleted and never there are closed; a read that fails is unavailable. */
export function drbAdmission(services: () => DrbServices | undefined): SourceScopes['admit'] {
  return async (tenant, scope) => {
    const drb = drbIdSchema.safeParse(scope)
    const owner = tenantIdSchema.safeParse(tenant)
    if (!drb.success || !owner.success) return 'closed'
    const use = services()?.use
    if (use === undefined) return 'unavailable'
    const read = await use
      .standing({ tenant: owner.data, principal: null }, drb.data)
      .catch(() => null)
    if (read?.kind !== 'done') return 'unavailable'
    return read.value === 'awake' || read.value === 'sleeping' ? 'open' : 'closed'
  }
}
