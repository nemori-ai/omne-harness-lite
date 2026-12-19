import type { TenantId } from '@omne-harness/public-contract'
import { Button, NoticeLine, ReadBlock, type NoticeFact } from '@omne-harness/ui-kit'
import { useState } from 'react'
import { doneNotice, pictureRead, sent, siteOf } from '../model/answers.ts'
import type { BrowserClient, BrowserWatch } from '../model/watch.ts'
import { browserTabCard } from '../parts.ts'
import { TabPicture } from './tab-picture.tsx'
import { useRead } from './use-read.ts'

type Props = Readonly<{ client: BrowserClient; tenant: TenantId; tab: string; watch: BrowserWatch }>

/** The page a hand-off card is about: what it looks like now, and its window opened or put away. */
export function TabCard({ client, tenant, tab, watch }: Props) {
  const [read, again] = useRead(watch, async () =>
    pictureRead(await sent(() => client['read-tab-picture']({ tenant, tab }))),
  )
  const [notice, setNotice] = useState<NoticeFact | null>(null)
  const [busy, setBusy] = useState(false)
  const act = async (operation: 'show-tab' | 'hide-tab') => {
    setBusy(true)
    setNotice(doneNotice(await sent(() => client[operation]({ tenant, tab }))))
    setBusy(false)
    again()
  }
  return (
    <div className="browser-tab-card" {...browserTabCard.props}>
      <ReadBlock read={read} onRetry={again}>
        {({ tab: view, picture }) => (
          <>
            <TabPicture picture={picture} alt={view.title === '' ? view.url : view.title} />
            <p className="browser-tab-title">{view.title === '' ? view.url : view.title}</p>
            <p className="browser-tab-site">{siteOf(view.url)}</p>
            {view.holder === 'person' && view.window === 'shown' ? (
              <Button variant="outline" disabled={busy} onClick={() => void act('hide-tab')}>
                收起
              </Button>
            ) : (
              <Button disabled={busy} onClick={() => void act('show-tab')}>
                打开这一页
              </Button>
            )}
          </>
        )}
      </ReadBlock>
      {notice === null ? null : <NoticeLine notice={notice} />}
    </div>
  )
}
