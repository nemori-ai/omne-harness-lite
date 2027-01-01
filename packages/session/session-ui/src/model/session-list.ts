import type { ClientOf } from '@omne-harness/sdk/core'
import { encodeInstant } from '@omne-harness/utc-instant'
import type { SessionProtocol } from '@omne-harness/session-protocol'
import type { Notice } from './session-machine.ts'

export type ListAnswer = Awaited<ReturnType<ClientOf<SessionProtocol>['list-sessions']>>
type Listed = Extract<ListAnswer, { outcome: 'succeeded' }>['body']
export type ListedSession = Listed['sessions'][number]
export type ListPage = Readonly<{
  sessions: readonly ListedSession[]
  next: Listed['next']
  completeness: Listed['completeness']
}>
export type ListedWorkspace = NonNullable<Listed['workspaces']>[number]

export type SessionList =
  | Readonly<{ kind: 'unread'; issued: number }>
  | Readonly<{
      kind: 'reading'
      issued: number
      cursor: null
      shown: ListPage | null
      unasked?: true
      again?: true
    }>
  | Readonly<{
      kind: 'reading'
      issued: number
      cursor: string
      shown: ListPage
      again?: true
    }>
  | Readonly<{
      kind: 'reading'
      issued: number
      cursor: string
      shown: ListPage
      unasked: true
      gathered: ListPage
      again?: true
    }>
  | Readonly<{ kind: 'read'; issued: number; page: ListPage }>
  | Readonly<{
      kind: 'failed'
      issued: number
      notice: Notice
      retry: boolean
      shown: ListPage | null
    }>

export type ListEvent =
  | Readonly<{ kind: 'list-load' }>
  | Readonly<{ kind: 'list-back' }>
  | Readonly<{ kind: 'list-changed' }>
  | Readonly<{ kind: 'list-more'; within?: string | undefined }>
  | Readonly<{ kind: 'list-read'; token: number; answer: ListAnswer; within?: string | undefined }>

/** `within`: only the sessions that have this workspace attached. */
export type ListEffect = Readonly<{
  kind: 'list-sessions'
  token: number
  cursor: string | null
  within?: string
}>

export type ListStep = Readonly<{ list: SessionList; effects: readonly ListEffect[] }>

/** What a session is called to a person; one with no title yet is a new session, its id is not on the surface. */
export function sessionName(item: Pick<ListedSession, 'title'>): string {
  return item.title ?? '新会话'
}

/** The rows a person returns to: no session an agent sent out. The list asks the server for exactly these;
 * this keeps the rule with a server that does not narrow yet. */
export function conversationsOf(sessions: readonly ListedSession[]): readonly ListedSession[] {
  return sessions.filter(item => item.relation !== 'child')
}

export const UNREAD: SessionList = { kind: 'unread', issued: 0 }

export function shownBy(list: SessionList): ListPage | null {
  switch (list.kind) {
    case 'unread':
      return null
    case 'read':
      return list.page
    case 'reading':
    case 'failed':
      return list.shown
  }
}

type Reading = Extract<SessionList, { kind: 'reading' }>

function read(reading: Reading): ListStep {
  return {
    list: reading,
    effects: [{ kind: 'list-sessions', token: reading.issued, cursor: reading.cursor }],
  }
}

function readFirst(list: SessionList): ListStep {
  return read({ kind: 'reading', issued: list.issued + 1, cursor: null, shown: shownBy(list) })
}

function readAgain(list: SessionList): ListStep {
  const { issued } = list
  return read({
    kind: 'reading',
    issued: issued + 1,
    cursor: null,
    shown: shownBy(list),
    unasked: true,
  })
}

function readMore(list: SessionList): ListStep {
  if (list.kind !== 'read' || list.page.next === null) return { list, effects: [] }
  return read({
    kind: 'reading',
    issued: list.issued + 1,
    cursor: list.page.next,
    shown: list.page,
  })
}

type PageOf<Item> = Readonly<{
  sessions: readonly Item[]
  next: string | null
  completeness: 'complete' | 'partial'
}>

export function append<Item extends Readonly<{ session: string }>>(
  shown: PageOf<Item>,
  page: PageOf<Item>,
): PageOf<Item> {
  const held = new Set(shown.sessions.map(item => item.session))
  return {
    sessions: [...shown.sessions, ...page.sessions.filter(item => !held.has(item.session))],
    next: page.next,
    completeness:
      shown.completeness === 'partial' || page.completeness === 'partial' ? 'partial' : 'complete',
  }
}

/** A narrowed list read anew is read as far as it was shown and then takes its place whole: a session that left it stands on none of its pages, and no row tells so. */
function gather(list: Reading, answer: ListAnswer): ListStep | null {
  const { shown, issued, again } = list
  if (!('unasked' in list) || shown === null || answer.outcome !== 'succeeded') return null
  const gathered = 'gathered' in list ? append(list.gathered, answer.body) : answer.body
  if (gathered.next !== null && gathered.sessions.length < shown.sessions.length)
    return read({
      kind: 'reading',
      issued: issued + 1,
      cursor: gathered.next,
      shown,
      unasked: true,
      gathered,
      ...(again === true ? { again } : {}),
    })
  const whole: SessionList = { kind: 'read', issued, page: keepingUnchanged(shown, gathered) }
  return again === true ? readAgain(whole) : { list: whole, effects: [] }
}

export function stepList(list: SessionList, event: ListEvent, narrowed = false): ListStep {
  switch (event.kind) {
    case 'list-load':
      return readFirst(list)
    case 'list-back':
      return list.kind === 'reading' ? { list, effects: [] } : readAgain(list)
    case 'list-changed':
      return list.kind === 'reading'
        ? { list: { ...list, again: true }, effects: [] }
        : readAgain(list)
    case 'list-more':
      return readMore(list)
    case 'list-read':
      if (list.kind !== 'reading' || list.issued !== event.token) return { list, effects: [] }
      return (
        (narrowed ? gather(list, event.answer) : null) ??
        (list.again === true
          ? readAgain(answered(list, event.answer))
          : { list: answered(list, event.answer), effects: [] })
      )
  }
}

const lastAt = ({ lastActivityAt: at }: ListedSession): number =>
  at === null ? Number.NEGATIVE_INFINITY : Date.parse(encodeInstant(at))

/** A first page read anew over pages already shown: the rows that stand below it stay, and so does where they end. */
function over(shown: ListPage, page: ListPage): ListPage {
  const end = page.sessions.at(-1)
  if (page.next === null || end === undefined || shown.sessions.length <= page.sessions.length)
    return page
  const held = new Set(page.sessions.map(item => item.session))
  const below = shown.sessions.filter(
    item => !held.has(item.session) && item.pinned !== true && lastAt(item) <= lastAt(end),
  )
  return below.length === 0
    ? page
    : { ...page, sessions: [...page.sessions, ...below], next: shown.next }
}

function writtenOut({ createdAt, lastActivityAt, ...rest }: ListedSession): string {
  const times = [createdAt, lastActivityAt].map(at => (at === null ? at : encodeInstant(at)))
  return JSON.stringify([rest, times])
}

function keepingUnchanged(shown: ListPage | null, page: ListPage): ListPage {
  const held = new Map(shown?.sessions.map(item => [item.session, item]))
  const sessions = page.sessions.map(item => {
    const was = held.get(item.session)
    return was !== undefined && writtenOut(was) === writtenOut(item) ? was : item
  })
  return { ...page, sessions }
}

function pageOf(list: Reading, page: ListPage): ListPage {
  if (list.cursor !== null) return append(list.shown, page)
  return 'unasked' in list && list.shown !== null ? over(list.shown, page) : page
}

export function workOf(item: ListedSession): 'working' | 'awaitingBackground' | null {
  if (item.lifecycle === 'active') return 'working'
  return (item.backgroundCalls ?? 0) > 0 ? 'awaitingBackground' : null
}

function answered(list: Reading, answer: ListAnswer): SessionList {
  switch (answer.outcome) {
    case 'succeeded':
      return {
        kind: 'read',
        issued: list.issued,
        page: keepingUnchanged(list.shown, pageOf(list, answer.body)),
      }
    case 'denied':
      return {
        kind: 'failed',
        issued: list.issued,
        notice: { kind: 'refused', text: '没有权限，或登录已失效。' },
        retry: false,
        shown: null,
      }
    default:
      return {
        kind: 'failed',
        issued: list.issued,
        notice: { kind: 'unavailable', text: '会话列表暂时读不到。' },
        retry: true,
        shown: list.shown,
      }
  }
}
