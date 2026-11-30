import {
  DisclosureContent,
  FactList,
  FactRow,
  QuestionIcon,
  StateWord,
  TraceHeader,
} from '@omne-harness/ui-kit'
import { useId, useState, type ReactNode } from 'react'
import { answerWords, askRecord, askSummary, type AskRecord } from '../model/ask.ts'
import type { ToolCallSubject } from './code-card.tsx'

/** The tool whose calls in the conversation are drawn as a record of questions and answers. */
export const ASK_TOOL = 'Ask'

function word(state: string): ReactNode {
  if (state === 'working') return <StateWord state="reply" />
  if (state === 'completed') return <StateWord state="completed" />
  return <span className="omne-process-word">没有结果</span>
}

/** A process line (glyph, first question, state word) unfolding into each answer; a record, never a card to answer. */
function Record({ record, state }: { readonly record: AskRecord; readonly state: string }) {
  const [open, setOpen] = useState(false)
  const region = useId()
  return (
    <div className="omne-process">
      <TraceHeader
        state={state === 'working' ? 'live' : 'settled'}
        quiet
        announce={false}
        icon={QuestionIcon}
        label={
          <span className="omne-process-label">
            <span>{askSummary(record)}</span>
            {word(state)}
          </span>
        }
        expanded={open}
        controls={region}
        onToggle={() => setOpen(!open)}
      />
      <div id={region}>
        <DisclosureContent open={open}>
          <div className="omne-process-body">
            <FactList aria-label="问与答">
              {record.questions.map((question, at) => (
                <FactRow key={at} term={question.title}>
                  {question.answer === null ? '还没有回答' : answerWords(question.answer)}
                </FactRow>
              ))}
            </FactList>
          </div>
        </DisclosureContent>
      </div>
    </div>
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
