import type { AnswerOf } from '@omne-harness/access-cordis-contract'
import {
  BRIEF_CHARS,
  briefId,
  targetKey,
  type Brief,
  type BriefShows,
  type Found,
  type ImOutcome,
  type Target,
} from '@omne-harness/im-contract'
import type { ImBriefView, ImFoundView, imProtocol } from '@omne-harness/im-protocol'
import type { TenantId } from '@omne-harness/legal-identity'
import { looksOf, lookView, type LookAsked, type LooksRead } from './looks.ts'
import type { ImFace, ShowingPlace } from './ports.ts'

type Operations = (typeof imProtocol)['operations']
type Written = AnswerOf<Operations['write-brief']>

const UNAVAILABLE = Object.freeze({ outcome: 'basis-unavailable' as const })

const briefView = (brief: Brief): ImBriefView => {
  const { id, account, whom, name, says, shows, looks, version } = brief
  return {
    id,
    account,
    kind: 'group' in whom ? 'group' : 'private',
    whom: 'group' in whom ? whom.group : whom.person,
    name,
    says,
    workspace: shows?.workspace ?? null,
    instance: shows?.instance ?? null,
    ...(shows?.madeThere === true ? { madeThere: true } : {}),
    target: targetKey(account, whom),
    version: String(version),
    looks: looks.map(lookView(brief)),
  }
}
const foundView = ({ people, groups }: Found): readonly ImFoundView[] => [
  ...groups.map(({ id, name, outside }) => ({
    kind: 'group' as const,
    id,
    name,
    title: null,
    outside,
  })),
  ...people.map(({ id, name, title, outside }) => ({
    kind: 'private' as const,
    id,
    name,
    title,
    outside,
  })),
]

export type BriefAsked = Omit<ImBriefView, 'id' | 'target' | 'version' | 'looks'> &
  Readonly<{ tenant: TenantId; version: string | null; looks?: readonly LookAsked[] }>
type Asking = Readonly<{ tenant: string; im: ImFace; subject: unknown; showing: ShowingPlace }>

/** What the person wrote about who is answered in their name, read and written as the page asks. */
export async function readsBriefs(
  { tenant, im }: Pick<Asking, 'tenant' | 'im'>,
  goesTo: () => Promise<string | null>,
): Promise<AnswerOf<Operations['read-briefs']>> {
  const read = await im.briefs.list(tenant).catch(() => null)
  if (read?.kind !== 'read') return UNAVAILABLE
  const model = await goesTo().catch(() => null)
  const briefs = read.value.map(briefView)
  return { outcome: 'succeeded', body: { briefs, most: BRIEF_CHARS, model } }
}

const numberOf = (version: string | null): number => (version === null ? 0 : Number(version))

export async function writesBrief(
  { tenant, im, subject, showing }: Asking,
  asked: BriefAsked,
): Promise<Written> {
  const { account, kind, whom: id, name, workspace, instance, version } = asked
  const says = asked.says.trim()
  if (says === '') return { outcome: 'conflict', body: { reason: 'empty' } }
  if ([...says].length > BRIEF_CHARS) return { outcome: 'conflict', body: { reason: 'too-long' } }
  const accounts = await im.accounts.list(tenant)
  if (accounts.kind !== 'read') return UNAVAILABLE
  if (!accounts.value.some(each => each.account === account))
    return { outcome: 'conflict', body: { reason: 'no-account' } }
  let shows: BriefShows | null = null
  if (workspace !== null && instance !== null) {
    const may = await showing.mayShow({ tenant: asked.tenant, subject, workspace, instance })
    if (may.kind !== 'may')
      return may.kind === 'unavailable'
        ? UNAVAILABLE
        : { outcome: 'conflict', body: { reason: 'no-workspace' } }
    const at = { workspace, instance, place: may.place }
    shows = asked.madeThere === true ? { ...at, madeThere: true } : at
  }
  const whom: Target = kind === 'group' ? { group: id } : { person: id }
  const before = await im.briefs.list(tenant)
  if (before.kind !== 'read') return UNAVAILABLE
  const held = before.value.find(each => each.id === briefId(account, whom))?.looks ?? []
  const read: LooksRead =
    asked.looks === undefined
      ? { kind: 'looks', looks: held }
      : await looksOf(asked.looks, held, () => im.briefs.services(tenant))
  if (read.kind === 'unavailable') return UNAVAILABLE
  if (read.kind === 'refused')
    return { outcome: 'conflict', body: { reason: 'changed', look: read.look } }
  const { looks } = read
  const given = { account, whom, name, says, shows, looks, version: numberOf(version) }
  const put = await im.briefs.put(tenant, given)
  if (put.kind === 'put') return { outcome: 'succeeded', body: { brief: briefView(put.brief) } }
  return put.kind === 'changed' ? { outcome: 'conflict', body: { reason: 'changed' } } : UNAVAILABLE
}

export async function removesBrief(
  { tenant, im }: Pick<Asking, 'tenant' | 'im'>,
  { id, version }: Readonly<{ id: string; version: string }>,
): Promise<AnswerOf<Operations['remove-brief']>> {
  const { kind } = await im.briefs.remove(tenant, id, numberOf(version))
  if (kind === 'removed') return { outcome: 'succeeded', body: {} }
  return kind === 'changed' ? { outcome: 'conflict', body: { reason: 'changed' } } : UNAVAILABLE
}

export async function findsWhom(
  { tenant, im }: Pick<Asking, 'tenant' | 'im'>,
  name: string,
): Promise<AnswerOf<Operations['find-whom']>> {
  const found: ImOutcome<Found> = await im.exchanges
    .people(tenant, { name }, null)
    .catch(() => ({ kind: 'unavailable' }) as const)
  return found.kind === 'done'
    ? { outcome: 'succeeded', body: { found: foundView(found.value) } }
    : UNAVAILABLE
}
