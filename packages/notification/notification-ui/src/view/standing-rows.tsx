import { Ago, Button, GlideMenu, WarningIcon } from '@omne-harness/ui-kit'
import { encodeInstant } from '@omne-harness/utc-instant'
import { useEffect, useSyncExternalStore, type JSX } from 'react'
import { labelOf, type State } from '../model/inbox-machine.ts'
import type { Standing, StandingDriver, StandingEntry } from '../model/standing.ts'
import { notificationStanding, notificationStandingRow } from '../parts.ts'

/** Where a locator leads and what going there is called; undefined when nothing on this client shows that kind. */
export type Locate = (
  locator: NonNullable<StandingEntry['locator']>,
) => Readonly<{ name: string; go: () => void }> | undefined

/** `readAgain` changes whenever the inbox was read again: the open items are read again with it. */
export function useStanding(driver: StandingDriver, readAgain: unknown): Standing {
  const standing = useSyncExternalStore(driver.subscribe, driver.getState)
  useEffect(() => driver.read(), [driver, readAgain])
  return standing
}

type RowProps = Readonly<{ state: State; locate: Locate }>

function Row({ item, state, locate }: RowProps & { item: StandingEntry }): JSX.Element {
  const place = item.locator === null ? undefined : locate(item.locator)
  const source = labelOf(state, item.source)
  return (
    <li className="notification-row" {...notificationStandingRow.props}>
      <div className="notification-head" {...(place !== undefined && { 'data-glide-row': '' })}>
        <span className="notification-mark">
          {item.level === 'strong' ? (
            <WarningIcon className="notification-care" aria-hidden="true" />
          ) : null}
        </span>
        <div className="notification-copy">
          {place === undefined ? (
            <p className="notification-standing-title">{item.title}</p>
          ) : (
            <Button variant="ghost" className="notification-title" onClick={place.go}>
              {item.title}
            </Button>
          )}
          <p className="notification-meta">
            {source === undefined ? null : `${source} · `}
            <Ago at={encodeInstant(item.since)} />
          </p>
        </div>
        {place === undefined ? null : (
          <span className="notification-place" aria-hidden="true">
            {place.name}
          </span>
        )}
      </div>
    </li>
  )
}

/** What sources say is open now and is for the person, among what belongs to one place. */
export function StandingRows({
  items,
  ...row
}: RowProps & { items: readonly StandingEntry[] }): JSX.Element | null {
  if (items.length === 0) return null
  return (
    <GlideMenu>
      <ul className="notification-list" aria-label="要你处理" {...notificationStanding.props}>
        {items.map(item => (
          <Row key={`${item.source} ${item.id}`} item={item} {...row} />
        ))}
      </ul>
    </GlideMenu>
  )
}
