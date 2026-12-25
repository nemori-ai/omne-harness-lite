import type { BrowserTabView } from '@omne-harness/browser-protocol'
import type { TenantId } from '@omne-harness/public-contract'
import { Button, ReadBlock } from '@omne-harness/ui-kit'
import { sent, siteOf, tabRead } from '../model/answers.ts'
import type { BrowserClient, BrowserWatch } from '../model/watch.ts'
import { browserTabCard } from '../parts.ts'
import { nameOf } from './tab-strip.tsx'
import { useRead } from './use-read.ts'

type Props = Readonly<{
  client: BrowserClient
  tenant: TenantId
  tab: string
  watch: BrowserWatch
  /** Absent: there is nowhere to see it. */
  onSee?: ((view: BrowserTabView) => void) | undefined
}>

/** The page a hand-off card is about, and the way to it: what is to be done is done there. */
export function TabCard({ client, tenant, tab, watch, onSee }: Props) {
  const [read, again] = useRead(watch, async () =>
    tabRead(await sent(() => client['read-tab']({ tenant, tab }))),
  )
  return (
    <div className="browser-tab-card" {...browserTabCard.props}>
      <ReadBlock read={read} onRetry={again}>
        {view => (
          <>
            <p className="browser-tab-title">{nameOf(view)}</p>
            <p className="browser-tab-site">{siteOf(view.url)}</p>
            {onSee === undefined ? null : <Button onClick={() => onSee(view)}>去看这一页</Button>}
          </>
        )}
      </ReadBlock>
    </div>
  )
}
