import {
  titleOf,
  type Actor,
  type DrbId,
  type DrbServices,
  type Member,
  type OutboxItem,
  type TenantId as DrbTenantId,
} from '@omne-harness/drb-contract'
import {
  tenantIdSchema,
  type CallContext,
  type NotificationSending,
} from '@omne-harness/notification-contract'
import type { ConversationOf } from '../notification/conversation.ts'
import { sendAsSource, sourceRequest, type SourceEvent } from '../notification/source-send.ts'
import {
  DRB_MEMBER,
  DRB_NOTE,
  DRB_OPERATION,
  DRB_RELEASED,
  DRB_SOURCE,
  DRB_WOKE,
} from './source.ts'

const shortOf = (ref: string) => (ref.length > 12 ? `${ref.slice(0, 8)}…` : ref)
function whoOf(by: Actor, short = false): string {
  if (by.kind === 'person') return '人'
  if (by.kind === 'system') return '系统'
  return `agent（会话 ${short ? shortOf(by.consumer) : by.consumer}）`
}
const verbOf = (how: 'released' | 'deleted') => (how === 'released' ? '已释放' : '已删除')
const locatorOf = (drb: DrbId) => ({ kind: 'drb', ref: drb })
export const ABOUT_LIMIT = 16

function aboutOf(
  outers: readonly DrbId[] | undefined,
): Readonly<{ alsoAbout: DrbId[]; more: string }> {
  const all = outers ?? []
  const more = all.length - ABOUT_LIMIT
  return {
    alsoAbout: all.slice(0, ABOUT_LIMIT),
    more: more > 0 ? `另有 ${String(more)} 份外层没列。` : '',
  }
}

type Facts = Readonly<{ title: string; by: Actor | null }>

/** The title and who closed it, as DRB shows it now; a DRB it cannot show is named by its id. */
async function factsOf(services: DrbServices, tenant: DrbTenantId, drb: DrbId): Promise<Facts> {
  const shown = await services.manage.show({ tenant, principal: null }, drb).catch(() => null)
  if (shown?.kind !== 'done') return { title: drb, by: null }
  const { definition, life } = shown.value.drb
  return {
    title: titleOf(definition) || drb,
    by: life.state === 'open' ? null : life.by,
  }
}

function base(
  tenant: DrbTenantId,
  item: OutboxItem,
): Pick<SourceEvent, 'tenant' | 'source' | 'eventId' | 'at' | 'named'> {
  return { tenant, source: DRB_SOURCE, eventId: item.id, at: item.at, named: [] }
}

async function membersOf(
  services: DrbServices,
  tenant: DrbTenantId,
  drb: DrbId,
): Promise<readonly Member[]> {
  const shown = await services.manage.show({ tenant, principal: null }, drb).catch(() => null)
  return shown?.kind === 'done' ? shown.value.drb.definition.members : []
}

async function pathNames(
  services: DrbServices,
  tenant: DrbTenantId,
  drb: DrbId,
  path: readonly string[],
): Promise<string> {
  const names: string[] = []
  let holder: DrbId | null = drb
  for (const id of path) {
    const members: readonly Member[] =
      holder === null ? [] : await membersOf(services, tenant, holder)
    const member = members.find(each => each.id === id)
    names.push(member?.role.name ?? id)
    holder = member?.ref.kind === 'drb' ? (member.ref.identity as DrbId) : null
  }
  return names.join('/')
}

/** An operation done through a DRB, under the identity of its record: handed again, it is recalled. */
export function operationEvent(
  tenant: DrbTenantId,
  item: Extract<OutboxItem, { kind: 'operation' }>,
  named: Readonly<{ title: string; path: string }>,
): SourceEvent {
  const call = item.call === null ? '没有发出调用' : `调用 ${item.call}`
  const who = whoOf(item.by)
  const { alsoAbout, more } = aboutOf(item.outers)
  return {
    ...base(tenant, item),
    type: DRB_OPERATION,
    subject: item.drb,
    alsoAbout,
    title: `${named.title}：${whoOf(item.by, true)}在「${named.path}」做了 ${item.operation}`,
    body: `发起者：${who}；成员：${named.path}（${item.member.join('/')}）；操作：${item.operation}；${call}${more === '' ? '' : `。${more}`}`,
    locator: locatorOf(item.drb),
  }
}

const WORDS_LIMIT = 2000
export function noteEvent(
  tenant: DrbTenantId,
  item: Extract<OutboxItem, { kind: 'note' }>,
  named: Readonly<{ title: string; path: string | null }>,
): SourceEvent {
  const { alsoAbout, more } = aboutOf(item.outers)
  const where = named.path === null ? '' : `对「${named.path}」`
  const words =
    item.words.length > WORDS_LIMIT
      ? `${item.words.slice(0, WORDS_LIMIT)}…（全文在这份 DRB 的经手里）`
      : item.words
  return {
    ...base(tenant, item),
    type: DRB_NOTE,
    subject: item.drb,
    alsoAbout,
    title: `${named.title}：${whoOf(item.by, true)}${where}留了反馈`,
    body: `${whoOf(item.by)}${where}留的反馈：${words}${more === '' ? '' : `\n${more}`}`,
    locator: locatorOf(item.drb),
  }
}

export function wokeEvent(
  tenant: DrbTenantId,
  item: Extract<OutboxItem, { kind: 'woke' }>,
  title: string,
): SourceEvent {
  const { alsoAbout, more } = aboutOf(item.outers)
  const checked = item.checks.filter(each => each.verified).map(each => `「${each.role}」`)
  const unchecked = item.checks
    .filter(each => !each.verified)
    .map(each => `「${each.role}」（${each.note ?? '没有说明'}）`)
  const lines = [
    '它睡着期间的变化没有被感知：要知道现在的样子，重新查看。',
    checked.length === 0 ? '' : `醒来时核对到了：${checked.join('、')}。`,
    unchecked.length === 0 ? '' : `核不了：${unchecked.join('、')}。`,
    more,
  ]
  return {
    ...base(tenant, item),
    type: DRB_WOKE,
    subject: item.drb,
    alsoAbout,
    title: `${title}：醒了${unchecked.length === 0 ? '' : `，有 ${String(unchecked.length)} 样核不了`}`,
    body: lines.filter(line => line !== '').join('\n'),
    locator: locatorOf(item.drb),
  }
}

export function memberEvent(
  tenant: DrbTenantId,
  item: Extract<OutboxItem, { kind: 'member-life' }>,
  member: Facts,
): SourceEvent {
  const { alsoAbout, more } = aboutOf(item.outers)
  return {
    ...base(tenant, item),
    type: DRB_MEMBER,
    subject: item.holder,
    alsoAbout,
    title: `成员${verbOf(item.how)}：${member.title}`,
    body: `这份 DRB 的成员 ${member.title}（${item.member}）${verbOf(item.how)}。${more}`,
    locator: locatorOf(item.holder),
  }
}

export function closingEvent(
  tenant: DrbTenantId,
  item: Extract<OutboxItem, { kind: 'source-closed' }>,
  drb: Facts,
): SourceEvent {
  const who = drb.by === null ? '' : `${whoOf(drb.by)}`
  return {
    ...base(tenant, item),
    type: DRB_RELEASED,
    subject: item.drb,
    title: `DRB ${verbOf(item.how)}：${drb.title}`,
    body: `${who}${item.how === 'released' ? '释放' : '删除'}了这份 DRB；之后不再收到它的变化。`,
    locator: locatorOf(item.drb),
  }
}

export type OutboxReads = Readonly<{
  services(): DrbServices | undefined
  conversation: ConversationOf
  sending(): NotificationSending | undefined
}>

/** What an agent did or left goes with the conversation it did that in; what no session did belongs to none. */
async function placeOf(
  reads: OutboxReads,
  tenant: DrbTenantId,
  { by }: Readonly<{ by: Actor }>,
): Promise<string | null> {
  return by.kind === 'agent' ? reads.conversation(tenant, by.consumer) : null
}

/** Hands one item to Notification; true only when Notification took it. */
type Handed = Exclude<OutboxItem, { kind: 'subscriptions' | 'unsubscribe-members' | 'select' }>
async function handOver(reads: OutboxReads, tenant: DrbTenantId, item: Handed): Promise<boolean> {
  const services = reads.services()
  if (services === undefined) return false
  if (item.kind === 'operation') {
    const named = {
      title: (await factsOf(services, tenant, item.drb)).title,
      path: await pathNames(services, tenant, item.drb, item.member),
    }
    const event = operationEvent(tenant, item, named)
    const place = await placeOf(reads, tenant, item)
    return (await sendAsSource(reads.sending(), { ...event, place })).kind === 'taken'
  }
  if (item.kind === 'note') {
    const named = {
      title: (await factsOf(services, tenant, item.drb)).title,
      path: item.member === null ? null : await pathNames(services, tenant, item.drb, item.member),
    }
    const event = noteEvent(tenant, item, named)
    const place = await placeOf(reads, tenant, item)
    return (await sendAsSource(reads.sending(), { ...event, place })).kind === 'taken'
  }
  if (item.kind === 'woke') {
    const { title } = await factsOf(services, tenant, item.drb)
    return (await sendAsSource(reads.sending(), wokeEvent(tenant, item, title))).kind === 'taken'
  }
  if (item.kind === 'member-life') {
    const member = await factsOf(services, tenant, item.member)
    const event = memberEvent(tenant, item, member)
    return (await sendAsSource(reads.sending(), event)).kind === 'taken'
  }
  const sending = reads.sending()
  const notified = tenantIdSchema.safeParse(tenant)
  if (sending === undefined || !notified.success) return false
  const facts = await factsOf(services, tenant, item.drb)
  const { identity, event } = sourceRequest(closingEvent(tenant, item, facts))
  const closing = { identity, scope: item.drb, at: event.at, content: event.content }
  const ctx = {
    tenant: notified.data,
    subject: null,
    actor: { kind: 'system', source: DRB_SOURCE },
  }
  const answer = await sending.closeScope(ctx as CallContext, closing).catch(() => null)
  return answer?.kind === 'done'
}

/** Hands every pending item of a tenant over in the order committed; only what Notification took is
 * marked handed, the rest waits for the next commit or the next start. */
export async function drainOutbox(reads: OutboxReads, tenant: DrbTenantId): Promise<void> {
  const outbox = reads.services()?.outbox
  if (outbox === undefined) return
  const pending = await outbox.pending(tenant)
  if (pending.kind !== 'read') return
  const held = new Set<DrbId>()
  for (const item of pending.value) {
    if (item.kind === 'source-closed' && held.has(item.drb)) continue
    if (item.kind === 'select') await outbox.settle(tenant, item).catch(() => null)
    else if (item.kind === 'subscriptions' || item.kind === 'unsubscribe-members') {
      const settled = await outbox.settle(tenant, item).catch(() => null)
      if (settled?.kind === 'done') await outbox.handed(tenant, item.id)
      else if (item.kind === 'unsubscribe-members') held.add(item.drb)
    } else if (await handOver(reads, tenant, item)) await outbox.handed(tenant, item.id)
  }
}

export function withFirstPass(reads: OutboxReads, drain: (tenant: DrbTenantId) => Promise<void>) {
  const passed = new Set<string>()
  return async (tenant: DrbTenantId): Promise<void> => {
    const outbox = reads.services()?.outbox
    if (outbox !== undefined && !passed.has(tenant)) {
      const first = await outbox.settle(tenant, { kind: 'subscriptions' }).catch(() => null)
      if (first?.kind === 'done') passed.add(tenant)
    }
    await drain(tenant)
  }
}

/** One drain at a time per tenant: a commit during a drain runs one more after it. */
export function serialDrains(drain: (tenant: DrbTenantId) => Promise<void>) {
  const running = new Map<string, { again: boolean; done: Promise<void> }>()
  return (tenant: DrbTenantId): Promise<void> => {
    const now = running.get(tenant)
    if (now !== undefined) {
      now.again = true
      return now.done
    }
    const slot = { again: true, done: Promise.resolve() }
    slot.done = (async () => {
      while (slot.again) {
        slot.again = false
        await drain(tenant).catch(() => {})
      }
      running.delete(tenant)
    })()
    running.set(tenant, slot)
    return slot.done
  }
}
