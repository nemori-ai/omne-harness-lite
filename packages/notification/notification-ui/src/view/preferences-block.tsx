import type { TenantId } from '@omne-harness/public-contract'
import { RailPane } from '@omne-harness/ui-kit'
import { useState, type JSX } from 'react'
import type { Reader } from '@omne-harness/shell-contract'
import type { InboxHub } from '../model/inbox-hub.ts'
import type { SessionTitles } from '../model/sessions.ts'
import { PANES, type Pane } from '../model/preferences-machine.ts'
import {
  notificationPreferences,
  notificationPreferencesPane,
  notificationPreferencesTab,
  notificationPreferencesTabs,
} from '../parts.ts'
import { DestinationsPane } from './destinations-pane.tsx'
import { PANE_LABELS, type ObjectPicker, type PaneProps } from './pane.ts'
import { StrategyPane } from './strategy-pane.tsx'
import { SubscriptionsPane } from './subscriptions-pane.tsx'
import { usePreferences } from './use-preferences.ts'

const DRAWN: Readonly<Record<Pane, (props: PaneProps) => JSX.Element>> = {
  subscriptions: SubscriptionsPane,
  strategy: StrategyPane,
  destinations: DestinationsPane,
}

export type PreferencesBlockProps = Readonly<{
  hub: InboxHub
  tenant: TenantId
  /** The tenant as the shell gives it, for a picker. */
  tenantText: string
  picker: ObjectPicker
  titles?: Reader<SessionTitles> | undefined
}>

/** What the person subscribes to, how they are reminded and where it goes: three panes, one shown at a time. */
export function PreferencesBlock(props: PreferencesBlockProps): JSX.Element {
  const { driver, state } = usePreferences(props.hub, props.tenant)
  const [shown, setShown] = useState<Pane>('subscriptions')
  const pane: PaneProps = {
    driver,
    state,
    tenant: props.tenantText,
    picker: props.picker,
    titles: props.titles,
  }
  return (
    <section
      className="notification-preferences"
      aria-label="订阅与提醒"
      {...notificationPreferences.props}
    >
      <RailPane
        label="订阅、提醒与去处"
        selected={shown}
        onSelect={id => setShown(id as Pane)}
        railData={notificationPreferencesTabs.props}
        rowData={notificationPreferencesTab.props}
        paneData={notificationPreferencesPane.props}
        items={PANES.map(id => {
          const Drawn = DRAWN[id]
          return { id, label: PANE_LABELS[id], pane: <Drawn {...pane} /> }
        })}
      />
    </section>
  )
}
