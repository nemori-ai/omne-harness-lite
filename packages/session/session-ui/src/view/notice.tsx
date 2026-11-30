import { InlineNotice, type NoticeAction } from '@omne-harness/ui-kit'
import type { Notice } from '../model/session-machine.ts'

const TONE = { refused: 'danger', unavailable: 'caution', unknown: 'unknown' } as const

export function NoticeLine({
  notice,
  action,
  neutral = false,
}: {
  readonly notice: Notice
  readonly action?: NoticeAction | undefined
  readonly neutral?: boolean
}) {
  return (
    <InlineNotice
      tone={neutral ? 'neutral' : TONE[notice.kind]}
      role={notice.kind === 'unknown' ? 'status' : 'alert'}
      {...(action === undefined ? {} : { action })}
    >
      {notice.text}
    </InlineNotice>
  )
}
