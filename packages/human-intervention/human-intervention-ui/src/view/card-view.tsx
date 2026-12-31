import type { HumanInterventionCardItem } from '@omne-harness/human-intervention-protocol'
import {
  Ago,
  Button,
  ChoiceList,
  ChoiceRow,
  CloseIcon,
  CodeSurface,
  Disclosure,
  DisclosureContent,
  FactList,
  FactRow,
  IconButton,
  KeyCap,
  LoadingState,
  PermissionIcon,
  Prose,
  QuestionIcon,
  RetryIcon,
  StateWord,
  Textarea,
  NoticeLine,
} from '@omne-harness/ui-kit'
import { useId, useState, type JSX, type ReactNode } from 'react'
import type { CardsDriver } from '../model/cards-driver.ts'
import type { Choice, Closed, Draft, Entry, Recorded } from '../model/cards-machine.ts'
import { EMPTY_FORM } from '../model/form-draft.ts'
import { answerOf } from '../model/answered.ts'
import { givenRows, wholeOf } from '../model/given-rows.ts'
import { exposedOf, type Exposed } from '../model/verdict.ts'
import { FormFields } from './form-fields.tsx'
import { CardDetailView } from './release-detail.tsx'
import {
  humanInterventionPaperCard,
  humanInterventionPaperCardAnswer,
  humanInterventionPaperCardTitle,
} from '../parts.ts'

export type Shown =
  | Readonly<{ kind: 'pending'; key: string; entry: Entry; draft: Draft }>
  | Readonly<{ kind: 'closed'; key: string; closed: Closed }>
  | Readonly<{ kind: 'recorded'; key: string; recorded: Recorded }>

const heldOf = (card: Shown): Readonly<{ item: HumanInterventionCardItem; draft: Draft }> => {
  if (card.kind === 'pending') return { item: card.entry.item, draft: card.draft }
  return card.kind === 'closed' ? card.closed : card.recorded
}

export const itemOf = (card: Shown): HumanInterventionCardItem => heldOf(card).item

export const draftOfShown = (card: Shown): Draft => heldOf(card).draft

type Question = HumanInterventionCardItem['card']['question']
type ReleaseQuestion = Extract<Question, { kind: 'release' }>
type ReleaseOption = ReleaseQuestion['options'][number]

const WHO: Readonly<Record<string, string>> = {
  question: 'Agent 在问你',
  extension: '拓展件在问你',
  form: 'Agent 请你填一张表',
}

const OPTION = 'option:'

/** Whose move it is and when it was asked, once at the head of the section: amber while the card waits on the person. */
function KindLine({ card }: Readonly<{ card: Shown }>) {
  const item = itemOf(card)
  const release = item.card.question.kind === 'release'
  const Glyph = release ? PermissionIcon : QuestionIcon
  const submit = card.kind === 'pending' ? card.entry.submit : null
  const waiting = submit !== null && (submit.kind === 'none' || submit.kind === 'refused')
  const word =
    card.kind === 'closed' ? (
      <StateWord state="closed" />
    ) : submit?.kind === 'unknown' ? (
      <StateWord state="unknown" />
    ) : card.kind === 'recorded' ? null : (
      <span>{release ? '需要你授权' : whoOf(item)}</span>
    )
  const asked = item.askedAt
  return (
    <p className="hitl-kind" data-waiting={waiting}>
      <Glyph aria-hidden="true" className="hitl-kind-mark" />
      {word}
      {submit?.kind === 'submitting' ? (
        <LoadingState label="正在提交" className="hitl-kind-trail" />
      ) : asked === undefined ? null : (
        <span className="hitl-kind-trail">
          <Ago at={asked} className="hitl-kind-time" />
        </span>
      )}
    </p>
  )
}

const whoOf = (item: HumanInterventionCardItem): string =>
  WHO[item.card.question.kind] ?? item.card.question.kind

type Props = Readonly<{
  card: Shown
  id: string
  shown: boolean
  optionsAsButtons: boolean
  cancels: number
  disabled: boolean
  driver: CardsDriver
  onDraft: (draft: Draft) => void
}>

/** One section of the paper: the kind line, the question, the answer rows, and what came of sending it. */
export function CardView({
  card,
  id,
  shown,
  optionsAsButtons,
  cancels,
  disabled,
  driver,
  onDraft,
}: Props): JSX.Element {
  const item = itemOf(card)
  const question = item.card.question
  const release = question.kind === 'release'
  const title = useId()
  const state = card.kind === 'pending' ? card.entry.submit.kind : card.kind
  return (
    <article
      id={id}
      inert={!shown}
      className="hitl-section"
      {...humanInterventionPaperCard.props}
      data-card={card.key}
      data-kind={question.kind}
      data-state={state}
      aria-labelledby={title}
    >
      <KindLine card={card} />
      <h3
        id={title}
        className="hitl-title"
        {...humanInterventionPaperCardTitle.props}
        data-face={release ? 'ui' : 'reading'}
      >
        {question.title}
      </h3>
      {card.kind === 'closed' ? null : (
        <>
          {release || question.description === '' ? null : (
            <div className="hitl-text">
              <Prose text={question.description} unlinked />
            </div>
          )}
          {question.kind === 'question' && question.detail !== undefined ? (
            <CardDetailView detail={question.detail} />
          ) : null}
          {release ? <ReleaseCall question={question} /> : null}
          <Answer
            key={cancels}
            item={item}
            draft={draftOfShown(card)}
            buttons={optionsAsButtons}
            disabled={disabled}
            onDraft={onDraft}
          />
        </>
      )}
      <Outcome card={card} driver={driver} />
    </article>
  )
}

const optionValue = (id: string) => `${OPTION}${id}`

const valueOf = (choice: Choice): string | undefined =>
  choice.kind === 'option' ? optionValue(choice.optionId) : undefined

const choiceOf = (value: string): Choice => ({
  kind: 'option',
  optionId: value.slice(OPTION.length),
})

function restOf(draft: Draft): Choice {
  if (draft.form !== undefined) return { kind: 'form' }
  return draft.text.trim() === '' ? { kind: 'none' } : { kind: 'words' }
}

/** The line for one's own words, always there under the options, and 不回答这一题 beside it: typing in it chooses the words. */
function OwnWords({
  question,
  draft,
  keys,
  disabled,
  onDraft,
}: Readonly<{
  question: Question
  draft: Draft
  keys: string | undefined
  disabled: boolean
  onDraft: (draft: Draft) => void
}>): JSX.Element {
  const words = draft.choice.kind === 'words'
  const declined = draft.choice.kind === 'decline'
  const written = draft.text.trim() !== ''
  return (
    <div className="hitl-own">
      <div className="hitl-own-line">
        <div className="hitl-field" data-chosen={words}>
          <Textarea
            aria-label="用自己的话回答"
            placeholder="用自己的话回答……"
            rows={1}
            {...(keys !== undefined && { 'aria-keyshortcuts': keys })}
            value={draft.text}
            disabled={disabled}
            onPointerDown={() => {
              if (written && !words) onDraft({ ...draft, choice: { kind: 'words' } })
            }}
            onChange={event =>
              onDraft({ ...draft, choice: { kind: 'words' }, text: event.target.value })
            }
          />
          {keys === undefined || draft.text !== '' ? null : (
            <span aria-hidden="true" className="hitl-field-keys">
              <KeyCap>{keys}</KeyCap>
            </span>
          )}
        </div>
        <Button
          variant="link"
          className="hitl-decline-link"
          aria-pressed={declined}
          disabled={disabled}
          onClick={() =>
            onDraft({ ...draft, choice: declined ? restOf(draft) : { kind: 'decline' } })
          }
        >
          不回答这一题
        </Button>
      </div>
      {question.declineConsequence === '' ? null : (
        <DisclosureContent open={declined}>
          <p className="hitl-decline-text">{question.declineConsequence}</p>
        </DisclosureContent>
      )}
    </div>
  )
}

// Choosing a row keeps the words and sends only that row; 取消 on the paper remounts this, folding the fold.
function Answer({
  item,
  draft,
  buttons,
  disabled,
  onDraft,
}: Readonly<{
  item: HumanInterventionCardItem
  draft: Draft
  buttons: boolean
  disabled: boolean
  onDraft: (draft: Draft) => void
}>): JSX.Element {
  const question = item.card.question
  const rows = buttons ? [] : exposedOf(question)
  const numbered = rows.length > 0 && question.kind !== 'release' && question.kind !== 'form'
  const own = (
    <OwnWords
      question={question}
      draft={draft}
      keys={numbered ? String(rows.length + 1) : undefined}
      disabled={disabled}
      onDraft={onDraft}
    />
  )
  const kind = draft.choice.kind
  const form =
    question.kind === 'form' ? (
      <FormFields
        question={question}
        form={draft.form ?? EMPTY_FORM}
        chosen={kind === 'form' || kind === 'none'}
        disabled={disabled}
        onForm={next => onDraft({ ...draft, choice: { kind: 'form' }, form: next })}
        onReturn={() => {
          if (draft.form !== undefined && kind !== 'form')
            onDraft({ ...draft, choice: { kind: 'form' } })
        }}
      />
    ) : null
  if (question.options.length === 0)
    return (
      <div className="hitl-answer" {...humanInterventionPaperCardAnswer.props}>
        {form}
        {own}
      </div>
    )
  const chosen = valueOf(draft.choice)
  const lasting =
    question.kind === 'release' ? question.options.filter(option => option.lasting) : []
  return (
    <div
      className="hitl-answer"
      {...humanInterventionPaperCardAnswer.props}
      data-verdict={buttons ? 'buttons' : 'rows'}
    >
      {form}
      {rows.length === 0 && lasting.length === 0 ? null : (
        <ChoiceList
          label="作答"
          value={chosen}
          onValueChange={value => onDraft({ ...draft, choice: choiceOf(value) })}
          disabled={disabled}
          className="hitl-options"
        >
          {rows.map((option, at) => (
            <Row key={option.id} option={option} keys={numbered ? String(at + 1) : undefined} />
          ))}
          {lasting.length === 0 ? null : (
            <Fold
              label="这一类动作"
              held={lasting.some(option => optionValue(option.id) === chosen)}
              startsOpen={onlyLastingRefusal(lasting, question.options)}
            >
              {lasting.map(option => (
                <Row key={option.id} option={option} />
              ))}
            </Fold>
          )}
        </ChoiceList>
      )}
      {own}
    </div>
  )
}

function Row({ option, keys }: Readonly<{ option: Exposed; keys?: string | undefined }>) {
  return (
    <ChoiceRow
      value={optionValue(option.id)}
      label={option.label}
      {...(option.description === '' ? {} : { description: option.description })}
      {...(keys === undefined ? {} : { keys })}
      {...(option.recommended === true ? { note: '推荐' } : {})}
      disabled={!option.offered}
    />
  )
}

export function lastingChosen(options: readonly ReleaseOption[], choice: Draft['choice']): boolean {
  return (
    choice.kind === 'option' &&
    options.some(option => option.lasting && option.id === choice.optionId)
  )
}

/** Where nothing outside the fold refuses, the refusal inside it is not left for the person to find. */
const onlyLastingRefusal = (
  lasting: readonly ReleaseOption[],
  options: readonly Readonly<{ id: string; role?: 'approve' | 'reject' }>[],
): boolean =>
  lasting.some(({ role }) => role === 'reject') &&
  !options.some(option => option.role === 'reject' && !lasting.some(({ id }) => id === option.id))

function Fold({
  label,
  held,
  startsOpen,
  children,
}: Readonly<{ label: string; held: boolean; startsOpen: boolean; children: ReactNode }>) {
  const [open, setOpen] = useState(startsOpen)
  return (
    <Disclosure
      label={label}
      open={open || held}
      onOpenChange={setOpen}
      className="hitl-choice-fold"
      contentClassName="hitl-choice-fold-rows"
    >
      {children}
    </Disclosure>
  )
}

const COPY = { label: '复制原文', copiedLabel: '已复制', failedLabel: '没有复制成' }

// The call as a fact table, then what the tool said it would do, or what it was given as rows with the text behind 详情.
function ReleaseCall({ question }: Readonly<{ question: ReleaseQuestion }>): JSX.Element {
  const { target, arguments: given, detail } = question
  const rows = detail?.state === 'given' ? null : givenRows(given.text, given.truncated)
  const whole = wholeOf(target.preview, rows)
  const others = rows?.filter(row => row !== whole) ?? []
  const call = [target.tool, target.command, whole === null ? target.preview : null]
    .filter(part => part !== null && part !== '')
    .join(' ')
  return (
    <>
      {whole === null ? null : (
        <div className="hitl-whole">
          <CodeSurface name="原文" text={whole.value} copy={COPY} />
        </div>
      )}
      <FactList className="hitl-facts">
        <FactRow term="工具">
          <code className="hitl-call">{call}</code>
        </FactRow>
        <FactRow term="动作类别">{`${target.tool}：${question.gateTitle}`}</FactRow>
        {question.origin.program === true ? <FactRow term="来源">由程序发起</FactRow> : null}
        {question.because === undefined ? null : (
          <FactRow term="为什么问你">{question.because}</FactRow>
        )}
      </FactList>
      {detail?.state === 'given' ? <CardDetailView detail={detail} /> : null}
      {others.length === 0 ? null : (
        <FactList className="hitl-detail-rows hitl-given-rows" aria-label="这次调用给的参数">
          {others.map(row => (
            <FactRow key={row.name} term={<code className="hitl-call">{row.name}</code>}>
              {row.value}
            </FactRow>
          ))}
        </FactList>
      )}
      {detail?.state === 'unavailable' ? (
        <p className="hitl-quiet-line">工具没能给出这次调用的详情</p>
      ) : null}
      {detail?.state === 'given' ? null : (
        <Disclosure label="详情" className="hitl-fold" contentClassName="hitl-fold-body">
          <CodeSurface name="参数" text={given.text} />
          {given.truncated ? <p className="hitl-quiet-line">参数太长，只显示开头。</p> : null}
        </Disclosure>
      )}
    </>
  )
}

function Outcome({ card, driver }: Readonly<{ card: Shown; driver: CardsDriver }>) {
  if (card.kind === 'recorded') return null
  if (card.kind === 'closed') {
    const answer = answerOf(card.closed)
    return (
      <div className="hitl-outcome hitl-closed">
        <p className="hitl-closed-line">
          <span>{card.closed.notice.text}</span>
          {answer === null ? null : <span>{`你填的是「${answer.text}」。`}</span>}
        </p>
        <IconButton label="知道了" size="icon-compact" onClick={() => driver.dismiss(card.key)}>
          <CloseIcon aria-hidden="true" />
        </IconButton>
      </div>
    )
  }
  const submit = card.entry.submit
  if (submit.kind === 'refused')
    return (
      <div className="hitl-outcome">
        <NoticeLine notice={submit.notice} />
      </div>
    )
  if (submit.kind !== 'unknown') return null
  return (
    <div className="hitl-outcome">
      <NoticeLine
        notice={submit.notice}
        action={
          submit.confirming
            ? undefined
            : { label: '再确认一次', icon: RetryIcon, onClick: () => driver.confirm(card.key) }
        }
      />
    </div>
  )
}
