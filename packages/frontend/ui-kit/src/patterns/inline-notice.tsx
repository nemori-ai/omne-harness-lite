import { useRef } from 'react'

import {
  AboutIcon,
  CloseIcon,
  DoneIcon,
  FailedIcon,
  type Icon,
  QuestionIcon,
  WarningIcon,
} from '../icons/index.ts'
import { cn } from '../lib/utils.ts'
import { useRedrawn } from '../redraw/redraw.ts'
import { useArrival } from '../motion/motion.ts'
import { Button } from '../controls/button.tsx'
import { FACT_TONE, TONE_SURFACE, type Tone } from './ai/tone.ts'
import { Disclosure } from './disclosure.tsx'
import { IconButton } from './icon-button.tsx'

const TONE_ICON: Record<Tone, Icon> = {
  neutral: AboutIcon,
  danger: FailedIcon,
  caution: WarningIcon,
  info: AboutIcon,
  good: DoneIcon,
}

export type NoticeTone = Tone | 'unknown'

export interface NoticeAction {
  readonly label: string
  readonly onClick: () => void
  readonly icon?: Icon
}

export interface InlineNoticeProps {
  readonly tone?: NoticeTone
  readonly title?: React.ReactNode
  readonly children?: React.ReactNode
  readonly detail?: string
  readonly detailLabel?: string
  readonly action?: NoticeAction
  readonly onDismiss?: () => void
  readonly dismissLabel?: string
  readonly still?: boolean
  readonly role?: 'alert' | 'status'
  readonly className?: string
  readonly 'data-testid'?: string
}

function defaultRole(tone: Tone): 'alert' | 'status' {
  return tone === 'danger' || tone === 'caution' ? 'alert' : 'status'
}

export function InlineNotice({
  tone: named = 'danger',
  title,
  children,
  detail,
  detailLabel = '详情',
  action,
  onDismiss,
  dismissLabel = '关闭',
  still = false,
  role,
  className,
  'data-testid': testId,
}: InlineNoticeProps): React.JSX.Element {
  const tone = named === 'unknown' ? FACT_TONE.unknown : named
  const root = useRef<HTMLDivElement>(null)
  useArrival(root, { still })
  const ToneIcon = named === 'unknown' ? QuestionIcon : TONE_ICON[tone]
  const subject = { tone, title, body: children, detail, action }
  return useRedrawn('piece', 'inline-notice', subject, () => (
    <div
      ref={root}
      data-inline-notice=""
      data-tone={tone}
      {...(testId !== undefined && { 'data-testid': testId })}
      role={role ?? defaultRole(tone)}
      className={cn(
        'flex flex-wrap items-start gap-x-2 gap-y-1.5 rounded-control px-2.5 py-2 text-sm leading-(--omne-leading-wrapped)',
        TONE_SURFACE[tone],
        className,
      )}
    >
      <ToneIcon aria-hidden="true" className="mt-px size-4 shrink-0" />
      <div className="min-w-0 basis-40 grow [overflow-wrap:anywhere]">
        {title !== undefined && <p>{title}</p>}
        {children}
        {detail !== undefined && detail !== '' && (
          <Disclosure label={detailLabel}>
            <code className="font-mono text-xs">{detail}</code>
          </Disclosure>
        )}
      </div>
      {action !== undefined && (
        <Button
          type="button"
          variant="ghost"
          className="-my-1 ml-auto shrink-0 [&_svg]:text-ink-muted hover:[&_svg]:text-ink-primary focus-visible:[&_svg]:text-ink-primary"
          onClick={action.onClick}
        >
          {action.icon !== undefined && <action.icon aria-hidden="true" />}
          {action.label}
        </Button>
      )}
      {onDismiss !== undefined && (
        <IconButton
          label={dismissLabel}
          size="icon-compact"
          variant="ghost"
          className="-mr-1 shrink-0"
          onClick={onDismiss}
        >
          <CloseIcon aria-hidden="true" />
        </IconButton>
      )}
    </div>
  ))
}

export interface NoticeFact {
  readonly kind: 'refused' | 'unavailable' | 'unknown'
  readonly text: string
  readonly detail?: string | undefined
}

const FACT_NOTICE_TONE = { refused: 'danger', unavailable: 'caution', unknown: 'unknown' } as const

export function NoticeLine({
  notice,
  action,
}: {
  readonly notice: NoticeFact
  readonly action?: NoticeAction | undefined
}): React.JSX.Element {
  return (
    <InlineNotice
      tone={FACT_NOTICE_TONE[notice.kind]}
      role={notice.kind === 'unknown' ? 'status' : 'alert'}
      {...(action === undefined ? {} : { action })}
      {...(notice.detail === undefined ? {} : { detail: notice.detail })}
    >
      <p>{notice.text}</p>
    </InlineNotice>
  )
}

export const PartialNotice = ({
  what = '列表',
}: Readonly<{ what?: string }>): React.JSX.Element => (
  <NoticeLine notice={{ kind: 'unavailable', text: `有的来源暂时读不到，${what}可能不全。` }} />
)
