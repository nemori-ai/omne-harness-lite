import type { ComputerWayOff } from '@omne-harness/computer-protocol'
import type { TenantId } from '@omne-harness/public-contract'
import { IconButton, NoticeLine, UndoIcon, type NoticeFact } from '@omne-harness/ui-kit'
import { useEffect, useState } from 'react'
import type { ComputerClient } from '../model/client.ts'
import { wordsOf } from '../model/ways-off.ts'
import { sent, turnNotice } from '../model/windows.ts'
import { computerWaysOff } from '../parts.ts'

const nameOf = ({ way, app }: ComputerWayOff) => `${way} ${app?.key ?? ''}`

/** The ways of acting that are off, for they touched what the person had. Where there are none, nothing is said of it. */
export function WaysOff({
  client,
  tenant,
  disabled,
  round,
}: Readonly<{
  client: ComputerClient
  tenant: TenantId
  disabled: boolean
  /** Goes up whenever the page around it reads anew. */
  round: number
}>) {
  const [ways, setWays] = useState<readonly ComputerWayOff[]>([])
  const [asked, setAsked] = useState(0)
  const [opening, setOpening] = useState<string | null>(null)
  const [told, setTold] = useState<NoticeFact | null>(null)
  useEffect(() => {
    let live = true
    void sent(() => client['list-ways-off']({ tenant })).then(({ outcome, body }) => {
      if (live && outcome === 'succeeded') setWays((body as { ways: ComputerWayOff[] }).ways)
    })
    return () => {
      live = false
    }
  }, [client, tenant, asked, round])
  const open = async (off: ComputerWayOff) => {
    setOpening(nameOf(off))
    const { way, app } = off
    const answer = await sent(() =>
      client['reopen-way']({ tenant, way, ...(app && { app: app.key }) }),
    )
    setOpening(null)
    setTold(turnNotice(answer))
    setAsked(count => count + 1)
  }
  if (ways.length === 0) return told === null ? null : <NoticeLine notice={told} />
  return (
    <div className="computer-keep-out" {...computerWaysOff.props}>
      <span className="computer-keep-out-source">
        这几种做法碰过你的前台、键盘或窗口次序，已经停用；agent
        改走别的办法，没有别的办法就如实说做不了
      </span>
      <ul className="computer-keep-out-list" aria-label="停用的做法">
        {ways.map(off => {
          const [name, words] = [nameOf(off), wordsOf(off)]
          return (
            <li key={name} className="computer-keep-out-row">
              <span className="computer-keep-out-text">
                <span className="computer-keep-out-name">{words}</span>
                <span className="computer-keep-out-source">
                  {off.app?.name ?? '在两个以上的应用里碰过，到处都停用了'}
                </span>
              </span>
              <IconButton
                label={`重新启用：${words}`}
                size="icon-compact"
                disabled={disabled || opening !== null}
                aria-busy={opening === name}
                onClick={() => void open(off)}
              >
                <UndoIcon aria-hidden="true" />
              </IconButton>
            </li>
          )
        })}
      </ul>
      {told === null ? null : <NoticeLine notice={told} />}
    </div>
  )
}
