import { Input } from '@omne-harness/ui-kit'
import { useRef, useState, type ReactNode } from 'react'
import { sessionName, type ListedSession } from '../model/session-list.ts'
import { TITLE_CHARACTERS, type SessionNames } from '../model/session-names.ts'
import type { State } from '../model/session-machine.ts'
import type { Renaming } from './session-more.tsx'

type Named = Readonly<{ session: string; title: string }>

/** The title of the session on show: its row of the list, else what its place says, else the last one seen. */
export function useTitle(
  state: State,
  listed: ListedSession | undefined,
  placed: string | null | undefined,
): string {
  const [named, setNamed] = useState<Named | null>(null)
  if (state.kind === 'none') return ''
  if (state.kind === 'creating') return '正在建会话'
  const title = listed === undefined ? (placed ?? undefined) : sessionName(listed)
  if (title !== undefined && (named?.session !== state.session || named.title !== title))
    setNamed({ session: state.session, title })
  return title ?? (named?.session === state.session ? named.title : '新会话')
}

/** The title as a field: Enter and leaving it give the name, Escape and an unchanged title give none. */
export function TitleField({
  title,
  done,
}: {
  readonly title: string
  readonly done: (name: string | undefined) => void
}) {
  const [text, setText] = useState(title)
  const ended = useRef(false)
  const end = (name: string | undefined): void => {
    if (ended.current) return
    ended.current = true
    done(name)
  }
  const commit = (): void => {
    const name = text.replace(/\s+/gu, ' ').trim()
    end(name === title ? undefined : name)
  }
  return (
    <Input
      autoFocus
      aria-label="会话标题"
      className="omne-session-title-field"
      maxLength={TITLE_CHARACTERS}
      placeholder="清空就用缺省标题"
      value={text}
      onFocus={event => event.target.select()}
      onChange={event => setText(event.target.value)}
      onBlur={commit}
      onKeyDown={event => {
        event.stopPropagation()
        if (event.key === 'Escape') end(undefined)
        if (event.key !== 'Enter' || event.nativeEvent.isComposing) return
        event.preventDefault()
        commit()
      }}
    />
  )
}

type Held = Readonly<{ field: ReactNode | null; renaming: Renaming | undefined }>

/** The rename of the open session: its field while up, and what the menu needs to ask for it. */
export function useRenaming(
  names: SessionNames | undefined,
  at: Readonly<{ tenant: string | undefined; session: string | null; title: string }>,
  reload: () => void,
): Held {
  const [under, setUnder] = useState<string | null>(null)
  const [heard, setHeard] = useState<Readonly<{ text: string }> | null>(null)
  const { tenant, session, title } = at
  if (names === undefined || tenant === undefined || session === null)
    return { field: null, renaming: undefined }
  const done = (name: string | undefined): void => {
    setUnder(null)
    if (name === undefined) return
    void names.rename(tenant, session, name).then(failed => {
      if (failed !== null) setHeard({ text: failed })
      reload()
    })
  }
  const up = under === session
  return {
    field: up ? <TitleField key={session} title={title} done={done} /> : null,
    renaming: { ask: () => setUnder(session), under: up, heard },
  }
}
