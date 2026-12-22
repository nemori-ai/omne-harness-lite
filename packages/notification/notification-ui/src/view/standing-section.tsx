import { Ago, Button, GlideMenu, InlineNotice, RetryIcon, WarningIcon } from '@omne-harness/ui-kit'
import { encodeInstant } from '@omne-harness/utc-instant'
import { useEffect, useSyncExternalStore, type JSX } from 'react'
import type { StandingDriver, StandingEntry } from '../model/standing.ts'
import { notificationStanding, notificationStandingRow } from '../parts.ts'
import { SectionTitle } from './section-title.tsx'

/** Where a locator leads and what going there is called; undefined when nothing on this client shows that kind. */
export type Locate = (
  locator: NonNullable<StandingEntry['locator']>,
) => Readonly<{ name: string; go: () => void }> | undefined

export type StandingSectionProps = Readonly<{
  driver: StandingDriver
  /** Changes whenever the inbox was read again: the open items are read again with it. */
  readAgain: unknown
  sourceLabel: (source: string) => string | undefined
  locate: Locate
}>

const TITLE = '要你处理'

function Row(
  props: Pick<StandingSectionProps, 'sourceLabel' | 'locate'> & { item: StandingEntry },
) {
  const { item } = props
  const place = item.locator === null ? undefined : props.locate(item.locator)
  const source = props.sourceLabel(item.source)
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

/** What sources say is open now and is for the person. Not being able to read it is said, never drawn as none. */
export function StandingSection(props: StandingSectionProps): JSX.Element | null {
  const { driver, readAgain } = props
  const standing = useSyncExternalStore(driver.subscribe, driver.getState)
  useEffect(() => driver.read(), [driver, readAgain])
  if (standing.kind === 'unreadable')
    return (
      <section
        className="notification-section"
        role="region"
        aria-label={TITLE}
        {...notificationStanding.props}
      >
        <SectionTitle title={TITLE} />
        <InlineNotice
          tone="caution"
          role="status"
          action={{ label: '重试', icon: RetryIcon, onClick: driver.read }}
        >
          <p>要你处理的事现在读不出。</p>
        </InlineNotice>
      </section>
    )
  if (standing.kind !== 'read' || standing.items.length === 0) return null
  return (
    <section
      className="notification-section"
      role="region"
      aria-label={TITLE}
      {...notificationStanding.props}
    >
      <SectionTitle title={TITLE} count={standing.items.length} />
      <GlideMenu>
        <ul className="notification-list">
          {standing.items.map(item => (
            <Row
              key={`${item.source} ${item.id}`}
              item={item}
              sourceLabel={props.sourceLabel}
              locate={props.locate}
            />
          ))}
        </ul>
      </GlideMenu>
    </section>
  )
}
