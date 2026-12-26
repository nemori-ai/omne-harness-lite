import type { TenantId } from '@omne-harness/public-contract'
import {
  EmptyState,
  IconButton,
  AddIcon,
  calling,
  shownOf,
  type Looks,
  NoticeLine,
  ReadBlock,
  ReadingIcon,
  ViewIcon,
  type NoticeFact,
  useReadAgain,
  type Heard,
} from '@omne-harness/ui-kit'
import { useEffect, useRef, useState, useSyncExternalStore } from 'react'
import { sent, tabsRead, turnNotice, type Answer, type SessionTabs } from '../model/answers.ts'
import { openedByPerson, TABS } from '../model/looks.ts'
import type { BrowserClient } from '../model/client.ts'
import { browserSession } from '../parts.ts'
import { LiveTab } from './live-tab.tsx'
import { TabStrip } from './tab-strip.tsx'

type Reach = Readonly<{ client: BrowserClient; tenant: TenantId; watch: Heard }>

/** The browser of a session: the tabs it and those it sent out have open, and the one being looked at as it is now. It
 *  goes where the agent goes until the person picks a tab. */
export function SessionBrowser({
  session,
  looks,
  ...reach
}: Reach & Readonly<{ session: string; looks: Looks }>) {
  const { client, tenant, watch } = reach
  const [read, again] = useReadAgain(watch, async () =>
    tabsRead(await sent(() => client['list-tabs']({ tenant, session }))),
  )
  const [notice, setNotice] = useState<NoticeFact | null>(null)
  const settle = (answer: Answer) => {
    setNotice(turnNotice(answer))
    again()
  }
  const open = async (url?: string) => {
    const answer = await sent<Answer>(() =>
      client['open-tab']({ tenant, session, ...(url === undefined ? {} : { url }) }),
    )
    if (answer.outcome === 'succeeded') looks.pick(session, (answer.body as { tab: string }).tab)
    settle(answer)
  }
  return (
    <section className="browser-session" {...browserSession.props}>
      {notice === null ? null : <NoticeLine notice={notice} />}
      <ReadBlock read={read} onRetry={again}>
        {listed => (
          <Tabs
            {...reach}
            listed={listed}
            session={session}
            looks={looks}
            onOpen={url => void open(url)}
            onSettled={settle}
          />
        )}
      </ReadBlock>
    </section>
  )
}

function Tabs({
  client,
  tenant,
  listed: { tabs, unplaced },
  session,
  looks,
  onOpen,
  onSettled,
}: Reach &
  Readonly<{
    listed: SessionTabs
    session: string
    looks: Looks
    onOpen: (url?: string) => void
    onSettled: (answer: Answer) => void
  }>) {
  const picked = useSyncExternalStore(looks.subscribe, () => looks.of(session))
  const before = useRef({ tabs, shown: null as string | null })
  const shown = shownOf(tabs, picked, before.current.shown, TABS)
  const opened = openedByPerson(tabs, before.current.tabs)
  useEffect(() => {
    before.current = { tabs, shown: shown?.tab ?? null }
    if (opened !== undefined) looks.pick(session, opened.tab)
  })
  const missing =
    unplaced === 0 ? null : (
      <p className="browser-tab-site">另有 {unplaced} 页说不清是哪个会话打开的，没有列在这里。</p>
    )
  if (shown === undefined)
    return (
      <>
        <EmptyState
          icon={ReadingIcon}
          title="这个会话还没有打开网页"
          action={
            <IconButton label="打开新标签" onClick={() => onOpen()}>
              <AddIcon aria-hidden="true" />
            </IconButton>
          }
        />
        {missing}
      </>
    )
  const call = calling(tabs, shown.tab, TABS)
  const elsewhere = picked !== null && call !== undefined && call.tab !== shown.tab
  return (
    <>
      <div className="browser-top">
        <TabStrip
          tabs={tabs}
          session={session}
          shown={shown.tab}
          onPick={tab => looks.pick(session, tab)}
          onOpen={() => onOpen()}
          onClose={tab =>
            void sent<Answer>(() => client['close-tab']({ tenant, tab })).then(onSettled)
          }
        />
        {elsewhere ? (
          <IconButton
            label={call.hold.holder === 'person' ? '去等你帮忙的那一页' : '去 agent 正在用的那一页'}
            size="icon-compact"
            onClick={() => looks.pick(session, null)}
          >
            <ViewIcon aria-hidden="true" />
          </IconButton>
        ) : null}
      </div>
      {missing}
      <LiveTab
        key={shown.tab}
        client={client}
        tenant={tenant}
        view={shown}
        onOpen={onOpen}
        onTurned={(turn, answer) => {
          // They may have gone to another tab while they waited for the answer.
          if (answer.outcome === 'succeeded' && looks.of(session) === picked)
            // Taken, the tab is where the person is; given back, they go where the agent goes again.
            looks.pick(session, turn === 'done' || turn === 'cannot' ? null : shown.tab)
          onSettled({ outcome: 'succeeded' })
        }}
      />
    </>
  )
}
