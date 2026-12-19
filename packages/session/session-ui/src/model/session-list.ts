import { encodeInstant } from '@omne-harness/utc-instant'
import type { ClientOf } from '@omne-harness/sdk/core'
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

export type SessionList =
  | Readonly<{ kind: 'unread'; issued: number }>
  | Readonly<{ kind: 'reading'; issued: number; cursor: null; shown: ListPage | null }>
  | Readonly<{ kind: 'reading'; issued: number; cursor: string; shown: ListPage }>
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
  | Readonly<{ kind: 'list-more' }>
  | Readonly<{ kind: 'list-read'; token: number; answer: ListAnswer }>

export type ListEffect = Readonly<{ kind: 'list-sessions'; token: number; cursor: string | null }>

export type ListStep = Readonly<{ list: SessionList; effects: readonly ListEffect[] }>

/** What a session is called to a person; one with no title yet is a new session, its id is not on the surface. */
export function sessionName(item: ListedSession): string {
  return item.title ?? '新会话'
}

/** The rows a person returns to: no session an agent sent out. The list asks the server for exactly these;
 * this keeps the rule with a server that does not narrow yet. */
export function conversationsOf(sessions: readonly ListedSession[]): readonly ListedSession[] {
  return sessions.filter(item => item.relation !== 'child')
}

export type ListSection = Readonly<{ label: string; rows: readonly ListedSession[] }>

const SECTIONS = ['今天', '昨天', '过去 7 天', '更早'] as const

/** The rows in the order given, under when each was last active by the days of this device; no time is 更早. */
export function sectionsOf(
  sessions: readonly ListedSession[],
  now: number,
): readonly ListSection[] {
  const day = new Date(now)
  day.setHours(0, 0, 0, 0)
  const startOf = (back: number) => new Date(day).setDate(day.getDate() - back)
  const bounds = [startOf(0), startOf(1), startOf(6)]
  const sections: ListSection[] = []
  let label: string | null = null
  let rows: ListedSession[] = []
  for (const item of sessions) {
    const at =
      item.lastActivityAt === null ? Number.NaN : Date.parse(encodeInstant(item.lastActivityAt))
    const index = bounds.findIndex(bound => at >= bound)
    const next = SECTIONS[index === -1 ? 3 : index] ?? '更早'
    if (next !== label) {
      rows = []
      sections.push({ label: next, rows })
      label = next
    }
    rows.push(item)
  }
  return sections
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

function readMore(list: SessionList): ListStep {
  if (list.kind !== 'read' || list.page.next === null) return { list, effects: [] }
  return read({
    kind: 'reading',
    issued: list.issued + 1,
    cursor: list.page.next,
    shown: list.page,
  })
}

function append(shown: ListPage, page: ListPage): ListPage {
  const held = new Set(shown.sessions.map(item => item.session))
  return {
    sessions: [...shown.sessions, ...page.sessions.filter(item => !held.has(item.session))],
    next: page.next,
    completeness:
      shown.completeness === 'partial' || page.completeness === 'partial' ? 'partial' : 'complete',
  }
}

export function stepList(list: SessionList, event: ListEvent): ListStep {
  switch (event.kind) {
    case 'list-load':
      return readFirst(list)
    case 'list-back':
      return list.kind === 'reading' ? { list, effects: [] } : readFirst(list)
    case 'list-more':
      return readMore(list)
    case 'list-read':
      return list.kind === 'reading' && list.issued === event.token
        ? { list: answered(list, event.answer), effects: [] }
        : { list, effects: [] }
  }
}

function answered(list: Reading, answer: ListAnswer): SessionList {
  switch (answer.outcome) {
    case 'succeeded':
      return {
        kind: 'read',
        issued: list.issued,
        page: list.cursor === null ? answer.body : append(list.shown, answer.body),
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
