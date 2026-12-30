import type {
  BrowserRememberedView,
  BrowserSiteView,
  BrowserTabView,
} from '@omne-harness/browser-protocol'
import type { BlockRead, NoticeFact } from '@omne-harness/ui-kit'
import { compareInstants, encodeInstant, type Instant } from '@omne-harness/utc-instant'

export type Answer = Readonly<{ outcome: string; body?: unknown }>
type Unsent = Readonly<{ outcome: 'unsent' }>

/** What the person is told: how something ended, or a plain word of it. */
export type Told = NoticeFact | Readonly<{ kind: 'said'; text: string }>

export const UNSENT: Unsent = { outcome: 'unsent' }

/** A call that threw was not answered: what the server did is not known. */
export const sent = <T>(call: () => Promise<T>): Promise<T | Unsent> =>
  Promise.resolve()
    .then(call)
    .catch(() => UNSENT)

const UNREADABLE: BlockRead<never> = {
  kind: 'unreadable',
  tone: 'caution',
  text: '浏览器现在不可用',
}

function unread(answer: Answer): BlockRead<never> {
  if (answer.outcome === 'denied') return { kind: 'refused', text: '你现在看不了这里的浏览器。' }
  return UNREADABLE
}

export type SessionTabs = Readonly<{ tabs: readonly BrowserTabView[]; unplaced: number }>
export function tabsRead(answer: Answer): BlockRead<SessionTabs> {
  if (answer.outcome !== 'succeeded') return unread(answer)
  return { kind: 'read', value: answer.body as SessionTabs }
}

export function tabRead(answer: Answer): BlockRead<BrowserTabView> {
  if (answer.outcome === 'not-found') return { kind: 'refused', text: '这一页已经不在了。' }
  if (answer.outcome !== 'succeeded') return unread(answer)
  return { kind: 'read', value: answer.body as BrowserTabView }
}

/** What is remembered of one site: each field of its sign-in form is an entry of its own, and all of them are one account. */
export type Account = Readonly<{
  site: string
  fields: readonly string[]
  /** When the latest of them was remembered. */
  rememberedAt?: Instant
}>

const latest = (entries: readonly BrowserRememberedView[]): Instant | undefined =>
  entries
    .flatMap(({ rememberedAt }) => (rememberedAt === undefined ? [] : [rememberedAt]))
    .toSorted(compareInstants)
    .at(-1)

/** The fields of a sign-in card, in the order it asks for them; any other is shown after these. */
const FIELD_WORDS: ReadonlyMap<string, string> = new Map([
  ['username', '用户名'],
  ['password', '密码'],
])
const inOrder = (names: readonly string[]): readonly string[] => [
  ...[...FIELD_WORDS.keys()].filter(name => names.includes(name)),
  ...names.filter(name => !FIELD_WORDS.has(name)),
]

/** The word of a field; a name nobody gave a word to is written as it is. */
export const fieldWord = (field: string): string => FIELD_WORDS.get(field) ?? field

export function rememberedRead(answer: Answer): BlockRead<readonly Account[]> {
  if (answer.outcome !== 'succeeded') return unread(answer)
  const { entries } = answer.body as { entries: readonly BrowserRememberedView[] }
  return {
    kind: 'read',
    value: [...Map.groupBy(entries, ({ site }) => site)].map(([site, kept]) => {
      const rememberedAt = latest(kept)
      return {
        site,
        fields: inOrder(kept.map(({ name }) => name)),
        ...(rememberedAt === undefined ? {} : { rememberedAt }),
      }
    }),
  }
}

export type KeptSites = Readonly<{
  /** Sites with a page of their own: those somebody was on first, the latest first of all. */
  own: readonly BrowserSiteView[]
  /** Sites with neither on record. */
  others: readonly string[]
}>

export function sitesRead(answer: Answer): BlockRead<KeptSites> {
  if (answer.outcome !== 'succeeded') return unread(answer)
  const { sites } = answer.body as { sites: readonly BrowserSiteView[] }
  const at = ({ how, usedAt }: BrowserSiteView) =>
    how === 'used' ? `1${usedAt === undefined ? '' : encodeInstant(usedAt)}` : '0'
  return {
    kind: 'read',
    value: {
      own: sites
        .filter(each => each.how !== 'other')
        .toSorted((a, b) => at(b).localeCompare(at(a)) || a.site.localeCompare(b.site)),
      others: sites.filter(each => each.how === 'other').map(each => each.site),
    },
  }
}

const NOT_ALLOWED: NoticeFact = { kind: 'refused', text: '你现在不能这样做。' }
const SAID: Readonly<Record<string, NoticeFact>> = {
  'card-waits': { kind: 'refused', text: '答复没有交成，这一页已经还给 agent，再答一次那张卡。' },
  'no-room': { kind: 'refused', text: '打开的网页已经到上限了，先关掉几页。' },
  'session-ended': { kind: 'refused', text: '这个会话已经收起来了，打不开新网页。' },
  invalid: { kind: 'refused', text: '这个网址打不开。' },
  denied: NOT_ALLOWED,
  'basis-unavailable': { kind: 'unavailable', text: '浏览器现在不可用，什么也没变。' },
}
const NOT_KNOWN: NoticeFact = {
  kind: 'unknown',
  text: '不知道成没成，已重新读取，以现在显示的为准。',
}
const NOT_TOLD: NoticeFact = {
  kind: 'unavailable',
  text: 'agent 已经碰不了这一页，但还没能告诉它。再按一次，会再告诉它一遍。',
}

/** What the person hears after they turned a tab over; nothing when it was done, which the page itself shows. */
export function turnNotice(answer: Answer): NoticeFact | null {
  if (answer.outcome === 'not-found') return null
  if (answer.outcome === 'succeeded') {
    const agent = (answer.body as { agent?: string } | undefined)?.agent
    return agent === 'not-told' ? NOT_TOLD : null
  }
  const reason = (answer.body as { reason?: string } | undefined)?.reason
  return SAID[reason ?? answer.outcome] ?? NOT_KNOWN
}

const KEPT: Readonly<Record<string, NoticeFact>> = {
  'not-found': { kind: 'refused', text: '这个账号已经不在了。' },
  'not-committed': { kind: 'refused', text: '没有写成，什么也没变。' },
  invalid: { kind: 'refused', text: '这个值存不下，换一个再试。' },
  denied: NOT_ALLOWED,
  'basis-unavailable': { kind: 'unavailable', text: '浏览器记住的东西现在读不到，什么也没变。' },
}

export function keptNotice(answer: Answer): NoticeFact | null {
  if (answer.outcome === 'succeeded') return null
  return KEPT[answer.outcome] ?? NOT_KNOWN
}

/** Whether a field asked away is away: deleted now, or gone before. */
export const isAway = ({ outcome }: Answer): boolean =>
  outcome === 'succeeded' || outcome === 'not-found'

/** What the person hears once an account was deleted field by field, up to the first that did not go. */
export function deletedNotice(answers: readonly Answer[]): NoticeFact | null {
  const last = answers.at(-1)
  if (last === undefined) return null
  if (!answers.some(({ outcome }) => outcome === 'succeeded')) return keptNotice(last)
  if (isAway(last)) return null
  const kind = keptNotice(last)?.kind ?? 'unknown'
  return {
    kind,
    text:
      kind === 'unknown'
        ? '只删掉一部分，剩下的不知道成没成，已重新读取，以现在显示的为准。'
        : '只删掉一部分，剩下的还在，可以再删一次。',
  }
}

const CLEAR: Readonly<Record<string, NoticeFact>> = {
  denied: NOT_ALLOWED,
  'basis-unavailable': { kind: 'unavailable', text: '登录状态现在清不了，稍后再试。' },
}

/** Clearing again is harmless, so a clear whose end is not known asks for another. */
export function clearNotice(answer: Answer): NoticeFact | null {
  if (answer.outcome === 'succeeded') return null
  return CLEAR[answer.outcome] ?? { kind: 'unknown', text: '不知道清没清掉，可以再清一次。' }
}

export function siteOf(url: string): string {
  try {
    return new URL(url).host
  } catch {
    return url
  }
}
