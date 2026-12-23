import type {
  BrowserPicture,
  BrowserRememberedView,
  BrowserSiteView,
  BrowserTabView,
} from '@omne-harness/browser-protocol'
import type { BlockRead, NoticeFact } from '@omne-harness/ui-kit'
import { encodeInstant } from '@omne-harness/utc-instant'

type Answer = Readonly<{ outcome: string; body?: unknown }>
type Unsent = Readonly<{ outcome: 'unsent' }>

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

export function tabsRead(answer: Answer): BlockRead<readonly BrowserTabView[]> {
  if (answer.outcome !== 'succeeded') return unread(answer)
  return { kind: 'read', value: (answer.body as { tabs: readonly BrowserTabView[] }).tabs }
}

export function rememberedRead(answer: Answer): BlockRead<readonly BrowserRememberedView[]> {
  if (answer.outcome !== 'succeeded') return unread(answer)
  return {
    kind: 'read',
    value: (answer.body as { entries: readonly BrowserRememberedView[] }).entries,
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

export type Pictured = Readonly<{ tab: BrowserTabView; picture: BrowserPicture }>

export function pictureRead(answer: Answer): BlockRead<Pictured> {
  if (answer.outcome === 'not-found') return { kind: 'refused', text: '这一页已经不在了。' }
  if (answer.outcome !== 'succeeded') return unread(answer)
  return { kind: 'read', value: answer.body as Pictured }
}

const NOT_ALLOWED: NoticeFact = { kind: 'refused', text: '你现在不能这样做。' }
const SAID: Readonly<Record<string, NoticeFact>> = {
  'not-present': { kind: 'unavailable', text: '你不在浏览器所在的那台机器前，窗口打不开。' },
  failed: { kind: 'refused', text: '窗口没能打开。' },
  'card-waits': { kind: 'refused', text: '这一页还在等你答卡，答了卡它就回到 agent 手里。' },
  denied: NOT_ALLOWED,
  'basis-unavailable': { kind: 'unavailable', text: '浏览器现在不可用，什么也没变。' },
}
const NOT_KNOWN: NoticeFact = {
  kind: 'unknown',
  text: '不知道成没成，已重新读取，以现在显示的为准。',
}

/** What a show, a hide or a give-back says to the person; nothing when it was done or the tab is gone, which a read shows. */
export function doneNotice(answer: Answer): NoticeFact | null {
  if (answer.outcome === 'succeeded' || answer.outcome === 'not-found') return null
  if (answer.outcome === 'conflict') {
    const reason = (answer.body as { reason?: string } | undefined)?.reason ?? ''
    return SAID[reason] ?? NOT_KNOWN
  }
  return SAID[answer.outcome] ?? NOT_KNOWN
}

const KEPT: Readonly<Record<string, NoticeFact>> = {
  'not-found': { kind: 'refused', text: '这个账号已经不在了。' },
  'not-committed': { kind: 'refused', text: '没有写成，什么也没变。' },
  invalid: { kind: 'refused', text: '这个密码存不下，换一个再试。' },
  denied: NOT_ALLOWED,
  'basis-unavailable': { kind: 'unavailable', text: '浏览器记住的东西现在读不到，什么也没变。' },
}

/** What a replace or a delete of a remembered account says; nothing when it was done, which a read shows. */
export function keptNotice(answer: Answer): NoticeFact | null {
  if (answer.outcome === 'succeeded') return null
  return KEPT[answer.outcome] ?? NOT_KNOWN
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
