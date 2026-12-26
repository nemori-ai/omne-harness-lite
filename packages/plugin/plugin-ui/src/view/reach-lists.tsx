import { memberName } from '@omne-harness/plugin-protocol'
import { FactList, FactRow } from '@omne-harness/ui-kit'
import type { JSX } from 'react'
import type { PlacedMember } from './plugin-port.ts'

export function CodeList({ places }: Readonly<{ places: readonly PlacedMember[] }>): JSX.Element {
  if (places.length === 0) return <p>它只带数据，没有会运行的代码。</p>
  return (
    <ul className="plugin-view-taken-back">
      {places.map(place => (
        <li key={`${place.point}\n${place.key}\n${place.id ?? ''}`}>
          {memberName(place)}：{place.side === 'server' ? '在服务端跑' : '在客户端跑'}
        </li>
      ))}
    </ul>
  )
}

export function Reaches({
  hosts,
}: Readonly<{ hosts: readonly string[] | undefined }>): JSX.Element | null {
  if (hosts === undefined || hosts.length === 0) return null
  return (
    <FactList>
      <FactRow term="会连">
        <ul className="plugin-view-hosts">
          {hosts.map(host => (
            <li key={host}>{host}</li>
          ))}
        </ul>
      </FactRow>
    </FactList>
  )
}
