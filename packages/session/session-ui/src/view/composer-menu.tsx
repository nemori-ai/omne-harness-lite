import { Button, GlideMenu } from '@omne-harness/ui-kit'
import { Fragment } from 'react'
import type { Assist } from '../model/composer-assistant.ts'

export const optionId = (menu: string, at: number): string => `${menu}-${String(at)}`

export function Menu({
  assist,
  id,
  onTake,
}: {
  readonly assist: Assist
  readonly id: string
  readonly onTake: (at: number) => void
}) {
  const menu = assist.menu
  if (menu === null) return null
  return (
    <div className="omne-composer-menu">
      <GlideMenu activeId={menu.items.length === 0 ? undefined : optionId(id, menu.selected)}>
        <ul id={id} role="listbox" aria-label="能点名的">
          {menu.items.map((item, n) => (
            <Fragment key={item.id}>
              {item.kind === menu.items[n - 1]?.kind ? null : (
                <li role="presentation" data-group="">
                  {item.kind}
                </li>
              )}
              <li
                id={optionId(id, n)}
                role="option"
                aria-selected={n === menu.selected}
                aria-disabled={item.unavailable !== null}
                data-glide-row=""
                data-selected={n === menu.selected}
                onMouseDown={event => {
                  event.preventDefault()
                  onTake(n)
                }}
              >
                <code>{item.label}</code>
                <span title={item.title}>{item.title}</span>
                {item.unavailable === null ? null : <span data-why="">{item.unavailable}</span>}
              </li>
            </Fragment>
          ))}
        </ul>
      </GlideMenu>
      <p>{menu.note}</p>
    </div>
  )
}

/** Why the words cannot go as they are, with the way to send them as plain words; hidden while the menu is open. */
export function Blocked({
  assist,
  isReady,
  onLiteral,
}: {
  readonly assist: Assist
  readonly isReady: boolean
  readonly onLiteral: () => void
}) {
  if (assist.blocked === null || assist.menu !== null) return null
  return (
    <p className="omne-composer-blocked" role="status">
      {assist.blocked}
      <Button type="button" variant="link" size="compact" disabled={!isReady} onClick={onLiteral}>
        按原样发送
      </Button>
    </p>
  )
}
