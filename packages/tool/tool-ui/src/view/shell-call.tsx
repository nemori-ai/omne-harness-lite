import { CodeSurface, CommandsIcon, ProcessLine, StateWord } from '@omne-harness/ui-kit'
import type { ReactNode } from 'react'
import { shellResult, type ShellResult } from '../model/shell-result.ts'
import { toolShellCall } from '../parts.ts'
import type { ToolCallSubject } from './code-card.tsx'

/** The tool whose finished calls are drawn with what the command wrote, and how it ended in one line. */
export const SHELL_TOOL = 'Shell'

function textAt(given: unknown, ...path: readonly string[]): string | null {
  let value = given
  for (const name of path) {
    if (typeof value !== 'object' || value === null) return null
    value = (value as Readonly<Record<string, unknown>>)[name]
  }
  return typeof value === 'string' && value.trim() !== '' ? value : null
}

function ending({ exit, signal, durationMs }: ShellResult): string {
  const how =
    exit !== null
      ? `退出码 ${exit}`
      : signal !== null
        ? `被信号 ${signal} 停下`
        : '结束得怎样不知道'
  return durationMs === null ? how : `${how} · ${durationMs} 毫秒`
}

/** A command that exited 0 says nothing; one stopped by a signal or exiting otherwise failed; one with neither is not known. */
function word({ exit, signal }: ShellResult): ReactNode {
  if (exit === 0) return null
  if (exit === null && signal === null)
    return <StateWord state="unknown" title="不知道它做没做成" />
  return <StateWord state="failed" />
}

/** A finished Shell call: the line says whether it went well, the body holds the command and only its output. */
export function ShellCall({
  subject,
  generic,
}: {
  readonly subject: ToolCallSubject
  readonly generic: () => ReactNode
}) {
  const result =
    subject.state === 'completed' && subject.result !== null ? shellResult(subject.result) : null
  if (result === null) return generic()
  const intent = textAt(subject.arguments, 'intent')
  const { brief } = subject
  const script = textAt(subject.arguments, 'params', 'script')
  return (
    <ProcessLine
      icon={CommandsIcon}
      name={
        <>
          <code className="omne-process-name">{subject.name}</code>
          {intent === null ? null : <span className="omne-process-intent">{intent}</span>}
          {script === null ? null : (
            <code className="omne-process-preview">
              {[textAt(subject.arguments, 'command'), script.trim().split('\n')[0]]
                .join(' ')
                .trim()}
            </code>
          )}
        </>
      }
      word={
        <>
          {word(result)}
          {brief == null ? null : <span className="omne-process-word">{brief}</span>}
        </>
      }
      {...toolShellCall.props}
    >
      {script === null ? null : <CodeSurface name="命令" text={script} />}
      <p className="omne-process-note">{ending(result)}</p>
      {result.sandbox.map(line => (
        <p key={line} className="omne-process-note">
          {line}
        </p>
      ))}
      {result.output === '' ? null : <CodeSurface name="输出" text={result.output} />}
    </ProcessLine>
  )
}
