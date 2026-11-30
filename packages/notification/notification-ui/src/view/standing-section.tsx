import { Ago, Button, GlideMenu, InlineNotice, RetryIcon } from '@omne-harness/ui-kit'
import { encodeInstant } from '@omne-harness/utc-instant'
import { useEffect, useSyncExternalStore, type JSX } from 'react'
import type { StandingDriver, StandingEntry } from '../model/standing.ts'
import { notificationStanding, notificationStandingRow } from '../parts.ts'

/** Where a locator of a standing item leads; undefined when nothing on this client shows that kind. */
export type Locate = (locator: NonNullable<StandingEntry['locator']>) => (() => void) | undefined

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
  const go = item.locator === null ? undefined : props.locate(item.locator)
  const source = props.sourceLabel(item.source)
  return (
    <li className="notification-row" {...notificationStandingRow.props}>
      <div className="notification-head" {...(go !== undefined && { 'data-glide-row': '' })}>
        <span className="notification-mark">
          {item.level === 'strong' ? (
            <span className="notification-dot" aria-hidden="true" />
          ) : null}
        </span>
        <div className="notification-copy">
          {go === undefined ? (
            <p className="notification-standing-title">{item.title}</p>
          ) : (
            <Button variant="ghost" className="notification-title" onClick={go}>
              {item.title}
            </Button>
          )}
          <p className="notification-meta">
            {source === undefined ? null : `${source} · `}
            <Ago at={encodeInstant(item.since)} />
            {item.locator === null || go !== undefined ? null : (
              <>
                {' · '}
                {item.locator.kind} <code className="notification-code">{item.locator.ref}</code>
              </>
            )}
          </p>
        </div>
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
        <h3 className="notification-section-title">{TITLE}</h3>
        <InlineNotice
          tone="caution"
          role="status"
          action={{ label: '重试', icon: RetryIcon, onClick: driver.read }}
        >
          <p>还开着的事现在读不出。</p>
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
      <h3 className="notification-section-title">
        {TITLE}（{standing.items.length}）
      </h3>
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
