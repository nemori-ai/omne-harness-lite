import { DropdownMenuItem, DropdownMenuSeparator } from '@omne-harness/ui-kit'
import { useEffect, useState } from 'react'
import { outcomeSentence } from '../model/notices.ts'
import { denialKey, type SessionDenial, type SessionDenials } from '../model/session-denials.ts'
import { FoldedChoice } from './heading-fold.tsx'

const DENIED = 'denied'
const OPTIONS = [
  { value: DENIED, label: '这段对话里禁止' },
  { value: 'lifted', label: '改回来', detail: '下次要用时，照你的设置办' },
]
const nameOf = ({ title, target }: SessionDenial): string =>
  target === undefined ? title : `${title}（${target}）`

/** In the `⋯` of a session: each thing prohibited for it alone, and the way back. */
export function Denials({
  store,
  tenant,
  session,
  say,
}: {
  readonly store: SessionDenials
  readonly tenant: string
  readonly session: string
  readonly say: (text: string) => void
}) {
  const [read, setRead] = useState<readonly SessionDenial[] | string>([])
  useEffect(() => {
    let isShown = true
    void store.read(tenant, session).then(answer => {
      if (isShown) setRead(answer)
    })
    return () => {
      isShown = false
    }
  }, [store, tenant, session])
  if (read.length === 0) return null
  const lift = (denial: SessionDenial): void => {
    void store.lift(tenant, session, denial).then(text => {
      if (text !== null) say(text)
    })
  }
  return (
    <>
      {typeof read === 'string' ? (
        <DropdownMenuItem disabled>
          {`这一段禁止了什么读不到：${outcomeSentence(read)}`}
        </DropdownMenuItem>
      ) : (
        read.map(denial => (
          <FoldedChoice
            key={denialKey(denial)}
            label={nameOf(denial)}
            value={DENIED}
            shown="这一段禁止"
            options={OPTIONS}
            onPick={value => {
              if (value !== DENIED) lift(denial)
            }}
          />
        ))
      )}
      <DropdownMenuSeparator />
    </>
  )
}
