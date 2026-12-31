import type {
  Destination,
  DestinationKey,
  ReachAnswer,
  ReachOpen,
} from '@omne-harness/execution-environment-contract'
import type { DoorLimits } from './door.ts'
import type { HolderId } from './reach-table.ts'
import type { ConnectionRecord } from './record.ts'
import type { UpstreamSetting } from './upstream.ts'

export type PortRange = Readonly<{ from: number; count: number }>
export type ProgramSetting = Readonly<{
  limits: DoorLimits
  upstream: UpstreamSetting | null
}>

/** What the process of the proxy is told. Those with an `n` are answered by a `done` with the same one. */
export type Order =
  | Readonly<{ order: 'setting'; setting: ProgramSetting }>
  | Readonly<{
      order: 'open'
      n: number
      door: string
      ports: readonly number[]
      holder: HolderId | null
      opened: readonly (readonly [DestinationKey, ReachOpen])[]
    }>
  | Readonly<{ order: 'held-by'; n: number; door: string; holder: HolderId | null }>
  | Readonly<{ order: 'report' | 'close'; n: number; door: string }>
  | Readonly<{
      order: 'answer'
      door: string
      holder: HolderId
      to: DestinationKey
      answer: ReachAnswer
    }>
  | Readonly<{ order: 'written'; line: number; ok: boolean }>

export type News =
  | Readonly<{ news: 'done'; n: number; value: unknown }>
  | Readonly<{ news: 'ask'; door: string; holder: HolderId; to: Destination }>
  | Readonly<{ news: 'let-go'; door: string; holder: HolderId; to: DestinationKey }>
  | Readonly<{ news: 'write'; line: number; door: string; record: ConnectionRecord }>
