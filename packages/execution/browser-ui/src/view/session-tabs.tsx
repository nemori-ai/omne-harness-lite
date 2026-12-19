import type { BrowserTabView } from '@omne-harness/browser-protocol'
import type { TenantId } from '@omne-harness/public-contract'
import {
  Disclosure,
  EmptyState,
  FoldIcon,
  IconButton,
  NoticeLine,
  OpenIcon,
  ReadBlock,
  ReadingIcon,
  StateWord,
  TurnIcon,
  type NoticeFact,
} from '@omne-harness/ui-kit'
import { useState } from 'react'
import { doneNotice, pictureRead, sent, siteOf, tabsRead } from '../model/answers.ts'
import type { BrowserClient, BrowserWatch } from '../model/watch.ts'
import { browserSessionTabs } from '../parts.ts'
import { TabPicture } from './tab-picture.tsx'
import { useRead } from './use-read.ts'

type Reach = Readonly<{ client: BrowserClient; tenant: TenantId; watch: BrowserWatch }>
type Operation = 'show-tab' | 'hide-tab' | 'return-tab'

function holding(view: BrowserTabView) {
  if (view.holder === 'agent') return <StateWord state="withAgent" />
  return <StateWord state={view.why === 'card' ? 'reply' : 'withYou'} />
}

function Looked({ client, tenant, watch, tab }: Reach & Readonly<{ tab: string }>) {
  const [read, again] = useRead(watch, async () =>
    pictureRead(await sent(() => client['read-tab-picture']({ tenant, tab }))),
  )
  return (
    <ReadBlock read={read} onRetry={again}>
      {({ tab: view, picture }) => <TabPicture picture={picture} alt={view.title || view.url} />}
    </ReadBlock>
  )
}

/** The tabs a session has open in the browser of its tenant, and what the person may do to each. */
export function SessionTabs({ session, ...reach }: Reach & Readonly<{ session: string }>) {
  const { client, tenant, watch } = reach
  const [read, again] = useRead(watch, async () =>
    tabsRead(await sent(() => client['list-tabs']({ tenant, session }))),
  )
  const [notice, setNotice] = useState<NoticeFact | null>(null)
  const act = async (operation: Operation, tab: string) => {
    const body = { tenant, tab }
    const answer = await sent<Readonly<{ outcome: string; body?: unknown }>>(() => {
      if (operation === 'show-tab') return client['show-tab'](body)
      return operation === 'hide-tab' ? client['hide-tab'](body) : client['return-tab'](body)
    })
    setNotice(doneNotice(answer))
    again()
  }
  return (
    <section className="browser-session-tabs" {...browserSessionTabs.props}>
      <ReadBlock read={read} onRetry={again}>
        {tabs =>
          tabs.length === 0 ? (
            <EmptyState icon={ReadingIcon} title="这个会话还没有打开网页" />
          ) : (
            <ul className="browser-tab-list">
              {tabs.map(view => (
                <li key={view.tab} className="browser-tab-row">
                  <div className="browser-tab-head">
                    <span className="browser-tab-title">{view.title || view.url}</span>
                    {view.holder === 'person' && view.window === 'shown' ? (
                      <IconButton label="收起窗口" onClick={() => void act('hide-tab', view.tab)}>
                        <FoldIcon aria-hidden="true" />
                      </IconButton>
                    ) : (
                      <IconButton label="打开这一页" onClick={() => void act('show-tab', view.tab)}>
                        <OpenIcon aria-hidden="true" />
                      </IconButton>
                    )}
                    {view.holder === 'person' ? (
                      <IconButton
                        label="还给 agent"
                        onClick={() => void act('return-tab', view.tab)}
                      >
                        <TurnIcon aria-hidden="true" />
                      </IconButton>
                    ) : null}
                  </div>
                  <div className="browser-tab-meta">
                    <span className="browser-tab-site">{siteOf(view.url)}</span>
                    {holding(view)}
                  </div>
                  <Disclosure label="这一页现在的样子">
                    <Looked {...reach} tab={view.tab} />
                  </Disclosure>
                </li>
              ))}
            </ul>
          )
        }
      </ReadBlock>
      {notice === null ? null : <NoticeLine notice={notice} />}
    </section>
  )
}
