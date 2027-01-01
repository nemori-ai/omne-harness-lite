import { memo, type ReactNode } from 'react'
import type { Item } from '../model/conversation.ts'
import { sameReading } from '../model/same-reading.ts'
import { ItemView, speakerOf } from './parts.tsx'
import { TranscriptRow } from './transcript-arrivals.tsx'

export type MarkerWeight = 'unspoken' | 'receipt' | 'failed'

type RowProps = Readonly<{
  arriving: boolean
  /** Of a line the log has. */
  entry?: string
  found?: boolean
  weight?: MarkerWeight | undefined
}> &
  (Readonly<{ item: Item; sent?: undefined }> | Readonly<{ sent: ReactNode; item?: undefined }>)

/** One line of the transcript, the same from the moment it is sent. Each new entry makes the committed lines anew, so a line is told by what it says: one that says the same is not drawn again. */
export const Row = memo(
  function Row({ item, sent, arriving, entry, found = false, weight }: RowProps) {
    return item === undefined ? (
      <TranscriptRow arriving={arriving} speaker="user">
        {sent}
      </TranscriptRow>
    ) : (
      <TranscriptRow
        arriving={arriving}
        speaker={speakerOf(item)}
        found={found}
        {...(entry === undefined ? {} : { entry })}
      >
        <ItemView item={item} failed={weight === 'failed'} receipt={weight === 'receipt'} />
      </TranscriptRow>
    )
  },
  ({ sent: was, ...before }, { sent: now, ...after }) => was === now && sameReading(before, after),
)
