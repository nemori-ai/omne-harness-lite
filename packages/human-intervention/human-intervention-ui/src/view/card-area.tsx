import {
  ActionTooltip,
  Button,
  CloseIcon,
  DoneIcon,
  DotPager,
  LoadingIndicator,
  STATE_LABELS,
  useArrival,
  WarningIcon,
  type DotMark,
} from '@omne-harness/ui-kit'
import {
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type JSX,
  type KeyboardEvent,
  type RefObject,
} from 'react'
import type { CardsDriver } from '../model/cards-driver.ts'
import {
  EMPTY_DRAFT,
  busy,
  sheetOf,
  toldOf,
  type Draft,
  type Entry,
  type Sheet,
  type State,
} from '../model/cards-machine.ts'
import { pageAfter, type Page } from '../model/pager.ts'
import { verdictOf, type Exposed } from '../model/verdict.ts'
import { CardView, itemOf, lastingChosen, type Shown } from './card-view.tsx'
import {
  humanInterventionPaper,
  humanInterventionPaperFoot,
  humanInterventionPaperFootSubmit,
  humanInterventionPaperFootActions,
  humanInterventionPaperPager,
} from '../parts.ts'

type Props = Readonly<{ driver: CardsDriver; state: State; group: string }>

function shownOf(state: State, sheet: Sheet): Shown[] {
  return [
    ...sheet.entries.map(entry => ({
      kind: 'pending' as const,
      key: entry.key,
      entry,
      draft: state.drafts[entry.key] ?? EMPTY_DRAFT,
    })),
    ...sheet.closed.map(closed => ({ kind: 'closed' as const, key: closed.key, closed })),
    ...sheet.recorded.map(recorded => ({
      kind: 'recorded' as const,
      key: recorded.key,
      recorded,
    })),
  ]
}

/** A section keeps the place it had on the paper (a closed one stays where it stood); new ones come last. */
function inPlace(shown: readonly Shown[], before: readonly string[]): Shown[] {
  const at = new Map(before.map((key, index) => [key, index]))
  return shown
    .map((card, index) => ({ card, rank: at.get(card.key) ?? before.length + index }))
    .sort((a, b) => a.rank - b.rank)
    .map(({ card }) => card)
}

/** What a section's dot says: amber while it waits on the person, ink once answered, danger when it was not taken, faint when neutral. */
function dotOf(card: Shown): Readonly<{ mark: DotMark; word: string }> {
  if (card.kind === 'closed') return { mark: 'quiet', word: STATE_LABELS.closed }
  if (card.kind === 'recorded') return { mark: 'filled', word: '已记下' }
  const submit = card.entry.submit
  if (submit.kind === 'submitting') return { mark: 'filled', word: '正在提交' }
  if (submit.kind === 'unknown') return { mark: 'quiet', word: STATE_LABELS.unknown }
  if (submit.kind === 'refused') return { mark: 'failed', word: '没有记上' }
  return toldOf(card.entry.item, card.draft) === null
    ? { mark: 'waiting', word: '还没答' }
    : { mark: 'filled', word: '答好了，还没提交' }
}

/** A lasting release option is chosen somewhere on the paper: its one submit arms (D8). */
function armedOf(state: State, sheet: Sheet): boolean {
  return sheet.entries.some(entry => {
    const question = entry.item.card.question
    const draft = state.drafts[entry.key]
    return (
      question.kind === 'release' &&
      draft !== undefined &&
      lastingChosen(question.options, draft.choice)
    )
  })
}

type Verdict = Readonly<{
  options: readonly Exposed[]
  entry: Entry
  draft: Draft
  pick: (option: Exposed) => void
  cancel: () => void
}>

/** A row in a fold is chosen (a lasting option, the person's own words, no answer): 取消 and 提交 stand in. */
function foldChosen({ options, draft }: Verdict): boolean {
  const choice = draft.choice
  if (choice.kind === 'option') return !options.some(option => option.id === choice.optionId)
  return choice.kind !== 'none'
}

function RoleGlyph({ role, waiting }: Readonly<{ role: Exposed['role']; waiting: boolean }>) {
  if (waiting) return <LoadingIndicator />
  if (role === 'approve') return <DoneIcon aria-hidden="true" />
  if (role === 'reject') return <CloseIcon aria-hidden="true" />
  return null
}

function OptionButton({
  option,
  main,
  waiting,
  disabled,
  onPress,
}: Readonly<{
  option: Exposed
  main: boolean
  waiting: boolean
  disabled: boolean
  onPress: () => void
}>): JSX.Element {
  const face = (
    <Button
      variant={main ? 'default' : 'outline'}
      disabled={disabled}
      aria-busy={waiting || undefined}
      onFocus={event => {
        if (!event.currentTarget.matches(':focus-visible')) event.preventDefault()
      }}
      onClick={onPress}
    >
      <RoleGlyph role={option.role} waiting={waiting} />
      {option.label}
    </Button>
  )
  return option.description === '' ? (
    face
  ) : (
    <ActionTooltip label={option.description}>{face}</ActionTooltip>
  )
}

function answerByNumber(event: KeyboardEvent<HTMLDivElement>): void {
  const { key, target, currentTarget: paper } = event
  const modified = event.metaKey || event.ctrlKey || event.altKey || event.shiftKey
  if (!/^[1-9]$/u.test(key) || modified || event.repeat || event.nativeEvent.isComposing) return
  if (target instanceof HTMLElement && target.closest('input, textarea, select') !== null) return
  const row = paper.querySelector<HTMLElement>(
    `[data-card]:not([inert]) [aria-keyshortcuts="${key}"]:not(:disabled)`,
  )
  if (row === null) return
  event.preventDefault()
  row.focus()
  if (row instanceof HTMLButtonElement) row.click()
}

const lastingLabel = ({ entry, draft }: Verdict): string | undefined => {
  const { question } = entry.item.card
  const { choice } = draft
  return question.kind === 'release' && choice.kind === 'option'
    ? question.options.find(option => option.lasting && option.id === choice.optionId)?.label
    : undefined
}

function saysItsOwnWait({ item: { card } }: Entry): boolean {
  const detail = 'detail' in card.question ? card.question.detail : undefined
  return detail?.state === 'given' && 'typed' in detail
}

function Foot({
  sheet,
  armed,
  verdict,
  go,
  submit,
}: {
  readonly sheet: Sheet
  readonly armed: boolean
  readonly verdict: Verdict | null
  readonly go: (key: string) => void
  readonly submit: () => void
}): JSX.Element {
  const quiet = useId()
  const unanswered = sheet.missing.length > 0 ? sheet.missing : sheet.ready ? [] : sheet.open
  const first = unanswered[0]
  const firstOpen = sheet.open[0]
  const linked = !sheet.running && sheet.entries.length > 1
  const held = verdict !== null && (sheet.running || busy(verdict.entry.submit))
  const choice = verdict?.draft.choice
  const options = verdict !== null && !foldChosen(verdict) ? verdict.options : null
  const again = sheet.entries.some(entry => entry.submit.kind === 'refused')
  const word =
    (verdict === null ? undefined : lastingLabel(verdict)) ?? (again ? '再交一次' : '提交')
  return (
    <div className="hitl-foot" {...humanInterventionPaperFoot.props}>
      {!linked ? null : first !== undefined ? (
        <Button variant="link" className="hitl-missing" onClick={() => go(first)}>
          {`还差 ${unanswered.length} 题`}
        </Button>
      ) : firstOpen === undefined ? null : (
        <Button variant="link" className="hitl-missing" onClick={() => go(firstOpen)}>
          {`另有 ${sheet.open.length} 张放行卡没答，可以先提交已答的`}
        </Button>
      )}
      {sheet.running || first === undefined || sheet.entries.some(saysItsOwnWait) ? null : (
        <p className="hitl-waits">不处理，它会一直等你。</p>
      )}
      <div className="hitl-actions" {...humanInterventionPaperFootActions.props}>
        {options !== null ? (
          options.map((option, at) => {
            const waiting =
              sheet.running && choice?.kind === 'option' && choice.optionId === option.id
            return (
              <OptionButton
                key={option.id}
                option={option}
                main={at === options.length - 1}
                waiting={waiting}
                disabled={held || !option.offered}
                onPress={() => verdict?.pick(option)}
              />
            )
          })
        ) : (
          <>
            {verdict === null ? null : (
              <Button variant="outline" disabled={held} onClick={verdict.cancel}>
                取消
              </Button>
            )}
            <Button
              variant="default"
              {...humanInterventionPaperFootSubmit.props}
              disabled={!sheet.ready}
              aria-busy={sheet.running || undefined}
              {...(armed && { 'aria-describedby': quiet })}
              onClick={submit}
            >
              {sheet.running ? <LoadingIndicator /> : <DoneIcon aria-hidden="true" />}
              {word}
            </Button>
          </>
        )}
      </div>
      {armed ? <Arming id={quiet} /> : null}
    </div>
  )
}

function Arming({ id }: Readonly<{ id: string }>): JSX.Element {
  const line = useRef<HTMLParagraphElement>(null)
  useArrival(line)
  return (
    <p ref={line} id={id} className="hitl-quiet hitl-arming" role="status">
      <WarningIcon aria-hidden="true" />
      选了有持续效果的一档：以后同一类动作照它处理。
    </p>
  )
}

type Paging = Readonly<{
  current: string | undefined
  turn: (key: string) => void
  go: (key: string) => void
}>

/** Which section the paper shows: it follows its card (pager.ts); `go` also brings the section into view and focuses its first answer row. */
function usePage(
  paper: RefObject<HTMLDivElement | null>,
  keys: readonly string[],
  unanswered: (key: string) => boolean,
): Paging {
  const focusOn = useRef<string | null>(null)
  const [page, setPage] = useState<Page>(null)
  const current = pageAfter(keys, page, unanswered)
  const now: Page = current === undefined ? null : { key: current, at: keys.indexOf(current) }
  if (now?.key !== page?.key || now?.at !== page?.at) setPage(now)
  const reveal = (key: string) => {
    const section = [...(paper.current?.querySelectorAll<HTMLElement>('[data-card]') ?? [])].find(
      candidate => candidate.dataset['card'] === key,
    )
    section?.scrollIntoView({ block: 'nearest' })
    section
      ?.querySelector<HTMLElement>('textarea:not(:disabled), [role="radio"]:not(:disabled)')
      ?.focus({ preventScroll: true })
  }
  useLayoutEffect(() => {
    const key = focusOn.current
    if (key === null) return
    focusOn.current = null
    reveal(key)
  })
  const turn = (key: string) => setPage({ key, at: keys.indexOf(key) })
  const go = (key: string) => {
    focusOn.current = key
    turn(key)
  }
  return { current, turn, go }
}

function Pager({
  shown,
  current,
  ids,
  turn,
}: Readonly<{
  shown: readonly Shown[]
  current: string
  ids: string
  turn: (key: string) => void
}>) {
  return (
    <div className="hitl-pager" {...humanInterventionPaperPager.props}>
      <DotPager
        label="这张纸上的题"
        dots={shown.map((card, at) => {
          const dot = dotOf(card)
          return {
            key: card.key,
            label: `第 ${at + 1} 题：${dot.word}`,
            mark: dot.mark,
            controls: `${ids}-${at}`,
          }
        })}
        current={current}
        onCurrentChange={turn}
        previousLabel="上一题"
        nextLabel="下一题"
      />
    </div>
  )
}

const scrollerOf = (element: HTMLElement): HTMLElement | null => {
  for (let at = element.parentElement; at !== null; at = at.parentElement)
    if (/auto|scroll/.test(getComputedStyle(at).overflowY)) return at
  return null
}

function useTopInView(paper: RefObject<HTMLDivElement | null>, drawn: boolean): void {
  useLayoutEffect(() => {
    const element = paper.current
    const view = element === null ? null : scrollerOf(element)
    if (element === null || view === null || typeof ResizeObserver === 'undefined') return undefined
    let frame = 0
    const fit = () => {
      const box = element.getBoundingClientRect()
      const seen = view.getBoundingClientRect()
      const footSeen = box.bottom <= seen.top + view.clientHeight
      if (box.height > view.clientHeight && box.top < seen.top && footSeen)
        view.scrollTop += box.top - seen.top
    }
    const observer = new ResizeObserver(() => {
      cancelAnimationFrame(frame)
      frame = requestAnimationFrame(fit)
    })
    observer.observe(element)
    observer.observe(view)
    return () => {
      cancelAnimationFrame(frame)
      observer.disconnect()
    }
  }, [paper, drawn])
}

/** One group of cards is one paper: one section shown at a time under a row of dots, the others stacked unseen in the same cell, and one submit at its foot. */
export function CardArea({ driver, state, group }: Props): JSX.Element | null {
  const paper = useRef<HTMLDivElement>(null)
  const order = useRef<readonly string[]>([])
  const ids = useId()
  const [cancels, setCancels] = useState(0)
  const sheet = sheetOf(state, group)
  const shown = inPlace(shownOf(state, sheet), order.current)
  const keys = shown.map(card => card.key)
  order.current = keys
  const unanswered = new Set([...sheet.missing, ...sheet.open])
  const { current, turn, go } = usePage(paper, keys, key => unanswered.has(key))
  useTopInView(paper, current !== undefined)
  if (current === undefined) return null
  const buttons = verdictOf(shown.map(itemOf))
  const [only] = sheet.entries
  const draft = only === undefined ? EMPTY_DRAFT : (state.drafts[only.key] ?? EMPTY_DRAFT)
  const verdict: Verdict | null =
    buttons === null || only === undefined
      ? null
      : {
          options: buttons,
          entry: only,
          draft,
          pick: option => {
            driver.draft(only.key, { ...draft, choice: { kind: 'option', optionId: option.id } })
            driver.submitGroup(group)
          },
          cancel: () => {
            driver.draft(only.key, { ...draft, choice: { kind: 'none' } })
            setCancels(count => count + 1)
          },
        }
  return (
    <div
      className="hitl-paper"
      ref={paper}
      data-waiting={unanswered.size > 0 || undefined}
      onKeyDown={answerByNumber}
      {...humanInterventionPaper.props}
    >
      {shown.length === 1 ? null : <Pager shown={shown} current={current} ids={ids} turn={turn} />}
      <div className="omne-paged">
        {shown.map((card, at) => (
          <CardView
            key={card.key}
            card={card}
            id={`${ids}-${at}`}
            shown={card.key === current}
            optionsAsButtons={buttons !== null}
            cancels={cancels}
            disabled={card.kind !== 'pending' || sheet.running || busy(card.entry.submit)}
            driver={driver}
            onDraft={value => driver.draft(card.key, value)}
          />
        ))}
      </div>
      {sheet.entries.length === 0 ? null : (
        <Foot
          sheet={sheet}
          armed={armedOf(state, sheet)}
          verdict={verdict}
          go={go}
          submit={() => driver.submitGroup(group)}
        />
      )}
    </div>
  )
}
