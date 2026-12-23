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
import type { SessionVerbsAt } from './session-verbs.tsx'
import { FOLD_RANK, HeadingFoldContext, useSaidOnce, type HeadingFold } from './heading-fold.tsx'

const SHOWN_ID = 12

const shortened = (session: string): string =>
  session.length > SHOWN_ID ? `${session.slice(0, SHOWN_ID)}…` : session

/** The rename of the session on show: how to ask for it, whether its field is up, and what the last try said. */
export type Renaming = Readonly<{
  ask: () => void
  under: boolean
  heard: Readonly<{ text: string }> | null
}>

// Once the title field is gone, the focus it had goes back to the button the rename was asked from,
// unless it went somewhere else.
function useHandBack(button: React.RefObject<HTMLButtonElement | null>, under: boolean): void {
  const was = useRef(under)
  useEffect(() => {
    const ended = was.current && !under
    was.current = under
    const at = document.activeElement
    if (ended && (at === null || at === document.body)) button.current?.focus()
  }, [button, under])
}

export function SessionMore({
  session,
  verbs,
  pinned,
  folded,
  choices,
  renaming,
}: {
  readonly session: string
  readonly verbs: ((session: string, at: SessionVerbsAt) => ReactNode) | null
  readonly pinned: boolean | null
  readonly folded: number
  readonly choices: (session: string) => ReactNode
  readonly renaming?: Renaming | undefined
}) {
  const [said, say] = useState<string | null>(null)
  const button = useRef<HTMLButtonElement>(null)
  // The menu holds the focus until it has shut, then gives it back to its button. A rename asked from
  // it starts at that moment and keeps the focus for the title field.
  const handed = useRef(false)
  const heard = renaming?.heard ?? null
  useEffect(() => {
    if (heard !== null) say(heard.text)
  }, [heard])
  useHandBack(button, renaming?.under === true)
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
          <IconButton ref={button} label="更多" tooltipSide="bottom" {...sessionHeaderMore.props}>
            <MoreIcon aria-hidden="true" />
          </IconButton>
        </DropdownMenuTrigger>
        <DropdownMenuContent
          align="end"
          className="omne-session-more"
          onCloseAutoFocus={event => {
            if (!handed.current) return
            handed.current = false
            event.preventDefault()
            renaming?.ask()
          }}
        >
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
              {verbs(session, {
                pinned,
                say,
                rename: renaming === undefined ? undefined : () => void (handed.current = true),
              })}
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
