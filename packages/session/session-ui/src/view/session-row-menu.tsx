import { menuPointOf, PointMenu, type MenuPoint } from '@omne-harness/ui-kit'
import {
  useCallback,
  useLayoutEffect,
  useRef,
  useState,
  type MouseEvent,
  type ReactNode,
} from 'react'
import { sessionName, type ListedSession } from '../model/session-list.ts'
import type { SessionNames } from '../model/session-names.ts'
import { TitleField } from './session-title.tsx'
import { SessionVerbs, type SessionVerbStores } from './session-verbs.tsx'

export type RowVerbs = SessionVerbStores & Readonly<{ names: SessionNames }>

type Asked = Readonly<{ item: ListedSession; at: MenuPoint; open: boolean }>
/** What came of a verb, under the row it was asked of, or where the row was once it has left the list. */
type Said = Readonly<{ session: string; index: number; text: string }>

export type AskRow = (item: ListedSession, event: MouseEvent<HTMLElement>) => void

export type RowMenu = Readonly<{
  ask: AskRow | undefined
  asked: string | null
  field: (item: ListedSession) => ReactNode
  said: Said | null
  menu: ReactNode
}>

const NO_MENU: RowMenu = { ask: undefined, asked: null, field: () => null, said: null, menu: null }

/** The menu of a row of the session list: opened on the row, it renames the session in the row itself. */
export function useRowMenu(
  verbs: RowVerbs | undefined,
  at: Readonly<{ tenant: string | undefined; sessions: readonly ListedSession[] }>,
  reload: () => void,
  rowOf: (session: string) => HTMLElement | null | undefined,
): RowMenu {
  const [asked, setAsked] = useState<Asked | null>(null)
  const [naming, setNaming] = useState<string | null>(null)
  const [said, setSaid] = useState<Said | null>(null)
  const handed = useRef(false)
  const named = useRef<string | null>(null)
  const ask = useCallback<AskRow>((item, event) => {
    event.preventDefault()
    setSaid(null)
    setAsked({ item, at: menuPointOf(event), open: true })
  }, [])
  // Once the field is gone the focus it had goes back to its row, unless it went somewhere else.
  useLayoutEffect(() => {
    const was = named.current
    named.current = naming
    const held = document.activeElement
    if (was !== null && naming === null && (held === null || held === document.body))
      rowOf(was)?.focus({ preventScroll: true })
  }, [naming, rowOf])
  const { tenant, sessions } = at
  if (verbs === undefined || tenant === undefined) return NO_MENU
  const say = (session: string, text: string): void =>
    setSaid({ session, index: sessions.findIndex(item => item.session === session), text })
  const done = (session: string, name: string | undefined): void => {
    setNaming(null)
    if (name === undefined) return
    void verbs.names.rename(tenant, session, name).then(failed => {
      if (failed !== null) say(session, failed)
      reload()
    })
  }
  const closed = (session: string): void => {
    if (!handed.current) return rowOf(session)?.focus({ preventScroll: true })
    handed.current = false
    setNaming(session)
  }
  return {
    ask,
    asked: asked?.open === true ? asked.item.session : null,
    said,
    field: item =>
      item.session === naming ? (
        <TitleField title={sessionName(item)} done={name => done(item.session, name)} />
      ) : null,
    menu:
      asked === null ? null : (
        <PointMenu
          open={asked.open}
          at={asked.at}
          label={`「${sessionName(asked.item)}」的操作`}
          onClose={() => setAsked({ ...asked, open: false })}
          onClosed={() => closed(asked.item.session)}
        >
          <SessionVerbs
            stores={verbs}
            tenant={tenant}
            session={asked.item.session}
            reload={reload}
            pinned={asked.item.pinned === true}
            rename={() => void (handed.current = true)}
            say={text => say(asked.item.session, text)}
          />
        </PointMenu>
      ),
  }
}
