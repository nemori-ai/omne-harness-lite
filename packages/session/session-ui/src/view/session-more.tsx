import {
  CopyIcon,
  DoneIcon,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
  IconButton,
  MoreIcon,
  ValuePill,
} from '@omne-harness/ui-kit'
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { useModelChoiceAsked, usePermissionChoiceAsked } from '../model/model-choice-ask.ts'
import { sessionHeaderMore } from '../parts.ts'
import { FOLD_RANK, HeadingFoldContext, useSaidOnce, type HeadingFold } from './heading-fold.tsx'

const SHOWN_ID = 12

const shortened = (session: string): string =>
  session.length > SHOWN_ID ? `${session.slice(0, SHOWN_ID)}…` : session

export function SessionMore({
  session,
  verbs,
  folded,
  choices,
}: {
  readonly session: string
  readonly verbs: ((session: string, say: (text: string) => void) => ReactNode) | null
  readonly folded: number
  readonly choices: (session: string) => ReactNode
}) {
  const [said, say] = useState<string | null>(null)
  const [open, setOpen] = useState<'shut' | 'open' | 'model' | 'mode'>('shut')
  const menu = useMemo<HeadingFold>(
    () => ({
      place: 'menu',
      folded,
      say,
      ...(open === 'model' || open === 'mode' ? { opening: FOLD_RANK[open] } : {}),
    }),
    [folded, open],
  )
  const asked = useCallback(() => {
    if (folded >= FOLD_RANK.model) setOpen('model')
  }, [folded])
  const askedMode = useCallback(() => {
    if (folded >= FOLD_RANK.mode) setOpen('mode')
  }, [folded])
  useModelChoiceAsked(session, asked)
  usePermissionChoiceAsked(session, askedMode)
  useSaidOnce(said, say)
  return (
    <>
      {said === null ? null : (
        <span className="omne-session-receipt" role="status">
          {said}
        </span>
      )}
      <DropdownMenu open={open !== 'shut'} onOpenChange={next => setOpen(next ? 'open' : 'shut')}>
        <DropdownMenuTrigger asChild>
          <IconButton label="更多" tooltipSide="bottom" {...sessionHeaderMore.props}>
            <MoreIcon aria-hidden="true" />
          </IconButton>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="omne-session-more">
          {folded === 0 ? null : (
            <>
              <HeadingFoldContext.Provider value={menu}>
                {choices(session)}
              </HeadingFoldContext.Provider>
              <DropdownMenuSeparator />
            </>
          )}
          <DropdownMenuLabel className="omne-session-facts">
            <dl>
              <dt>会话标识</dt>
              <dd title={session}>
                <ValuePill mono>{shortened(session)}</ValuePill>
              </dd>
            </dl>
          </DropdownMenuLabel>
          <CopyItem value={session} />
          {verbs === null ? null : (
            <>
              <DropdownMenuSeparator />
              {verbs(session, say)}
            </>
          )}
        </DropdownMenuContent>
      </DropdownMenu>
    </>
  )
}

const COPIED_SHOWN_MS = 1500
const COPY_LABEL = {
  idle: '复制会话标识',
  copied: '已复制会话标识',
  failed: '没有复制成',
} as const

function CopyItem({ value }: { readonly value: string }) {
  const [outcome, setOutcome] = useState<keyof typeof COPY_LABEL>('idle')
  const revert = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  useEffect(() => () => clearTimeout(revert.current), [])
  const copy = async (): Promise<void> => {
    let copied = false
    try {
      await navigator.clipboard.writeText(value)
      copied = true
    } catch {
      copied = false
    }
    setOutcome(copied ? 'copied' : 'failed')
    clearTimeout(revert.current)
    revert.current = setTimeout(() => setOutcome('idle'), COPIED_SHOWN_MS)
  }
  return (
    <DropdownMenuItem
      aria-label={COPY_LABEL[outcome]}
      onSelect={event => {
        event.preventDefault()
        void copy()
      }}
    >
      {outcome === 'copied' ? <DoneIcon aria-hidden="true" /> : <CopyIcon aria-hidden="true" />}
      {outcome === 'failed' ? COPY_LABEL.failed : COPY_LABEL.idle}
    </DropdownMenuItem>
  )
}
