import { serviceKey } from '@omne-harness/shell-contract'
import type { ComponentType } from 'react'

/** The session a call belongs to, with the tenant as the page holds it. */
export type LivePlace = Readonly<{ tenant: string; session: string }>

/** What the call holds on the page now: nothing, a word on how the last one went, a call being made, or one on. */
export type LiveStanding = 'none' | 'notice' | 'pending' | 'call'

export type LiveCellProps = LivePlace & Readonly<{ at: 'bar' | 'stage' }>

/** The cells the call fills the page's places with; the page lays them out and owns all else on it. */
export type LiveCallFace = Readonly<{
  subscribe(place: LivePlace, listener: () => void): () => void
  standing(place: LivePlace): LiveStanding
  Entry: ComponentType<LivePlace>
  Status: ComponentType<LiveCellProps>
  Waits: ComponentType<LiveCellProps>
  Sources: ComponentType<LiveCellProps>
  Mute: ComponentType<LiveCellProps>
  HangUp: ComponentType<LiveCellProps>
}>

export const liveCallFaceKey = serviceKey<LiveCallFace>('live.call-face')
