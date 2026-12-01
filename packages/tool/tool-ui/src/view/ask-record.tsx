import { FactList, FactRow, ProcessLine, QuestionIcon, StateWord } from '@omne-harness/ui-kit'
import type { ReactNode } from 'react'
import { answerWords, askRecord, askSummary, type AskRecord } from '../model/ask.ts'
import type { ToolCallSubject } from './code-card.tsx'

/** The tool whose calls in the conversation are drawn as a record of questions and answers. */
export const ASK_TOOL = 'Ask'

/** Asked and answered say nothing: the card on screen is the waiting, the answers in the fold are the result. */
function word(state: string): ReactNode {
  if (state === 'working' || state === 'completed') return null
  if (state === 'failed') return <StateWord state="failed" />
  return <StateWord state="unknown" title="不知道它做没做成" />
}

/** A process line (glyph, first question, state word) unfolding into each answer; a record, never a card to answer. */
function Record({ record, state }: { readonly record: AskRecord; readonly state: string }) {
  return (
    <ProcessLine
      icon={QuestionIcon}
      name={<span>{askSummary(record)}</span>}
      word={word(state)}
      live={state === 'working'}
    >
      <FactList aria-label="问与答">
        {record.questions.map((question, at) => (
          <FactRow key={at} term={question.title}>
            {question.answer === null ? '还没有回答' : answerWords(question.answer)}
          </FactRow>
        ))}
      </FactList>
    </ProcessLine>
  )
}

/** A call of Ask as its record; a call that does not read as one keeps the conversation's own line, nothing lost. */
export function AskCall({
  subject,
  generic,
}: {
  readonly subject: ToolCallSubject
  readonly generic: () => ReactNode
}) {
  const record = askRecord(subject.arguments, subject.result)
  return record === null ? generic() : <Record record={record} state={subject.state} />
}
