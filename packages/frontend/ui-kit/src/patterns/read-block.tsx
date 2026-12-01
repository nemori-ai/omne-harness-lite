import { RetryIcon } from '../icons/index.ts'
import { STATE_LABELS } from './ai/state-labels.ts'
import { InlineNotice, type NoticeTone } from './inline-notice.tsx'
import { LoadingState } from './loading-state.tsx'

const UNREAD = '读不出来。'

export type BlockRead<T> =
  | { readonly kind: 'reading' }
  | { readonly kind: 'read'; readonly value: T }
  | { readonly kind: 'refused'; readonly text: string }
  | { readonly kind: 'unreadable'; readonly tone: NoticeTone; readonly text?: string }

export function ReadBlock<T>({
  read,
  onRetry,
  children,
}: {
  readonly read: BlockRead<T>
  readonly onRetry: () => void
  readonly children?: (value: T) => React.ReactNode
}): React.ReactNode {
  switch (read.kind) {
    case 'reading':
      return <LoadingState label="读取中" />
    case 'read':
      return children?.(read.value) ?? null
    case 'refused':
      return <InlineNotice tone="neutral">{read.text}</InlineNotice>
    case 'unreadable':
      return (
        <InlineNotice
          tone={read.tone}
          action={{ label: '重试', icon: RetryIcon, onClick: onRetry }}
        >
          {read.text === undefined ? UNREAD : `${STATE_LABELS.unreadable}：${read.text}`}
        </InlineNotice>
      )
  }
}
