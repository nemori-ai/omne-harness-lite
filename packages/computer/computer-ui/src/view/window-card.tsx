import type { ComputerWindowView } from '@omne-harness/computer-protocol'
import type { TenantId } from '@omne-harness/public-contract'
import { Button, ReadBlock, useReadAgain, type Heard } from '@omne-harness/ui-kit'
import type { ComputerClient } from '../model/client.ts'
import { nameOf, sent, windowRead } from '../model/windows.ts'
import { computerWindowCard } from '../parts.ts'

/** The window a hand-off card is about, and the way to it: what is to be done is done there. */
export function WindowCard({
  client,
  tenant,
  window,
  heard,
  onSee,
}: Readonly<{
  client: ComputerClient
  tenant: TenantId
  window: string
  heard: Heard
  onSee: (view: ComputerWindowView) => void
}>) {
  const [read, again] = useReadAgain(heard, async () =>
    windowRead(await sent(() => client['read-window']({ tenant, window }))),
  )
  return (
    <div className="computer-window-card" {...computerWindowCard.props}>
      <ReadBlock read={read} onRetry={again}>
        {view => (
          <>
            <p className="computer-window-title">{nameOf(view)}</p>
            <p className="computer-window-of">{view.app.name}</p>
            <Button onClick={() => onSee(view)}>去看这扇窗</Button>
          </>
        )}
      </ReadBlock>
    </div>
  )
}
