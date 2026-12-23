import { EditIcon, IconButton, UndoIcon } from '@omne-harness/ui-kit'
import { useContext, useState } from 'react'
import type { QueuedInput, SessionWorkStore } from '../model/session-work.ts'
import type { InLine, Words } from '../model/waiting-words.ts'
import { ComposerKeysContext } from './composer.tsx'

export type LineOf = Readonly<{
  store: SessionWorkStore
  tenant: string
  session: string
  inLine: InLine
  /** Attaches to the message being written what words taken back carried. */
  attach: (session: string, attachments: Words['attachments']) => void
}>

/** Puts words into the composer of the session on show; false when there is none to hold them. */
function usePutBack({ session, attach }: Pick<LineOf, 'session' | 'attach'>) {
  const keys = useContext(ComposerKeysContext)
  const holder = () => {
    const shown = keys?.handles.current()
    return shown?.session === session && shown.reachable() ? shown : undefined
  }
  return {
    ready: () => holder() !== undefined,
    put({ text, attachments }: Words): boolean {
      const shown = holder()
      if (shown === undefined) return false
      if (attachments.length > 0) attach(session, attachments)
      shown.putBack(text)
      return true
    },
  }
}

/** The words that wait, each with a way to write it again and one to take it back while no agent has read it. */
export function WaitingWords({
  items,
  line,
}: {
  readonly items: readonly QueuedInput[]
  readonly line: LineOf
}) {
  const { store, tenant, session, inLine } = line
  const back = usePutBack(line)
  const [asking, setAsking] = useState<string | null>(null)
  const takeBack = async (item: QueuedInput, words: Words | null, again: boolean) => {
    setAsking(item.input)
    const taken = await store.takeBack(tenant, session, item.input, words)
    if (taken && again && words !== null && back.put(words)) store.forget(tenant, session)
    setAsking(null)
  }
  return (
    <ul className="omne-session-work-list">
      {items.map(item => {
        const words = inLine(item.position)
        const busy = asking !== null
        return (
          <li key={item.input}>
            <span className="omne-waiting-words">{item.preview}</span>
            {words === undefined ? null : (
              <span className="omne-waiting-actions" aria-busy={asking === item.input}>
                {words === null ? null : (
                  <IconButton
                    label="编辑：先收回，放回输入框"
                    size="icon-compact"
                    disabled={busy}
                    onClick={() => void takeBack(item, words, back.ready())}
                  >
                    <EditIcon aria-hidden="true" />
                  </IconButton>
                )}
                <IconButton
                  label="收回"
                  size="icon-compact"
                  disabled={busy}
                  onClick={() => void takeBack(item, words, false)}
                >
                  <UndoIcon aria-hidden="true" />
                </IconButton>
              </span>
            )}
          </li>
        )
      })}
    </ul>
  )
}

/** What came of the last take-back: the words are kept here until they are put back or others are sent. */
export function TakenBackNote({ line }: { readonly line: LineOf }) {
  const { store, tenant, session } = line
  const back = usePutBack(line)
  const { note } = store.read(tenant, session)
  if (note === null) return null
  const { words } = note
  return (
    <p className="omne-session-work-line omne-taken-back" role="status">
      {note.text}
      {words === null ? null : (
        <IconButton
          label="放回输入框"
          size="icon-compact"
          onClick={() => {
            if (back.put(words)) store.forget(tenant, session)
          }}
        >
          <EditIcon aria-hidden="true" />
        </IconButton>
      )}
    </p>
  )
}
