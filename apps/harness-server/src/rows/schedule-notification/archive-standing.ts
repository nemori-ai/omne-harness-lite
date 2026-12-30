import { accountCodec, tenantCodec } from '@omne-harness/legal-identity'
import {
  standingItemsSchema,
  type StandingItem,
  type StandingRead,
} from '@omne-harness/notification-contract'
import type { StaticContribution } from '@omne-harness/runtime-context-contract'
import {
  archiveStandingOf,
  sessionBehind,
  type ScheduleCallContext,
  type ScheduleQueries,
  type ScheduleView,
} from '@omne-harness/schedule-contract'
import type { ConversationOf } from '../notification/conversation.ts'
import { standingBlock, standingItemsBinding } from '../notification/standing.ts'
import { ARCHIVE_AWAITING, ARCHIVE_AWAITING_KEY, SCHEDULE_JOBS } from './sources.ts'

const WHO = 'schedule/archive-standing'
const PAGE = 200
const PAGES = 50
const TITLE_MAX = 200
const clipped = (text: string) => {
  const letters = [...text]
  return letters.length <= TITLE_MAX ? text : `${letters.slice(0, TITLE_MAX - 1).join('')}…`
}

/** Whether a schedule whose archive waits for its owner still has, or may still get, a period to archive: one in draft, in effect or paused, and one used up after it accepted Jobs. A stopped or replaced one is not listed; its owner confirms it on the schedule. */
const owes = (view: ScheduleView): boolean =>
  view.control === 'draft' ||
  view.control === 'active' ||
  view.control === 'paused' ||
  (view.control === 'exhausted' && view.acceptedJobCount > 0)

async function placeOf(
  { definition, author }: ScheduleView,
  conversation: (session: string) => Promise<string>,
): Promise<string | null> {
  const session = sessionBehind(definition.purpose, author)
  return session === null ? null : conversation(session)
}

/** One standing item per schedule an agent made whose archive waits for the owner's confirmation. */
export async function archiveAwaitingItems(
  views: readonly ScheduleView[],
  conversation: (session: string) => Promise<string>,
): Promise<readonly StandingItem[]> {
  const awaiting = views.filter(view => owes(view) && archiveStandingOf(view).kind === 'awaiting')
  return standingItemsSchema.parse(
    await Promise.all(
      awaiting.map(async view => ({
        id: `${SCHEDULE_JOBS.name}/${view.scheduleId}/${ARCHIVE_AWAITING}`,
        source: SCHEDULE_JOBS.name,
        type: ARCHIVE_AWAITING,
        subject: view.scheduleId,
        place: await placeOf(view, conversation),
        title: clipped(`「${view.definition.label}」每期的成果要归档，等你确认一次`),
        locator: { kind: 'schedule', ref: view.scheduleId },
        since: view.createdAt,
      })),
    ),
  )
}

function ownerContext(tenantRef: string): ScheduleCallContext | undefined {
  const tenant = tenantCodec.parse(tenantRef)
  const account = tenant.ok ? accountCodec.encode(tenant.value.account) : undefined
  if (!tenant.ok || account === undefined || !account.ok) return undefined
  return {
    principalRef: WHO,
    owner: { kind: 'tenant', tenantId: tenantRef, ownerId: account.value },
    actor: { kind: 'human', actorRef: account.value },
    authContextRef: WHO,
    requestId: WHO,
    originatingSessionRef: null,
  }
}

/** Every schedule of work of the tenant, read as its owner; undefined when a page cannot be read or they do not end. */
async function schedulesOf(
  queries: ScheduleQueries,
  context: ScheduleCallContext,
): Promise<readonly ScheduleView[] | undefined> {
  const all: ScheduleView[] = []
  let cursor: string | null = null
  for (let page = 0; page < PAGES; page += 1) {
    const read = await queries.list(context, {
      agentRef: null,
      control: null,
      standing: null,
      createdBy: null,
      targetDeviceRef: null,
      calendarId: null,
      purpose: 'execution',
      cursor,
      limit: PAGE,
    })
    if (read.kind !== 'ok') return undefined
    all.push(...read.value.items)
    cursor = read.value.nextCursor
    if (cursor === null) return all
  }
  return undefined
}

/** 归档等确认 of a tenant as a block bound to Notification's need; not known while the schedules cannot be read. */
export function archiveAwaitingContribution(
  queries: () => ScheduleQueries | undefined,
  conversation: ConversationOf,
): StaticContribution {
  const read = async (tenant: string): Promise<StandingRead> => {
    const context = ownerContext(tenant)
    const service = queries()
    if (context === undefined || service === undefined) return { kind: 'unknown' }
    const views = await schedulesOf(service, context).catch(() => undefined)
    if (views === undefined) return { kind: 'unknown' }
    const items = await archiveAwaitingItems(views, session => conversation(tenant, session))
    return { kind: 'ok', items }
  }
  return Object.freeze({
    blocks: [standingBlock(ARCHIVE_AWAITING_KEY, read)],
    needs: [standingItemsBinding(ARCHIVE_AWAITING_KEY)],
  })
}
