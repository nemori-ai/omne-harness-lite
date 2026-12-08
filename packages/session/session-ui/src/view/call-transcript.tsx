import { formatInstant } from '@omne-harness/ui-kit'
import type { CallBlock, CallEnd, CallLine } from '../model/live-call.ts'
import { sessionTranscriptCall } from '../parts.ts'

const FAILED_BECAUSE: Readonly<Record<string, string>> = {
  'upstream-unavailable': '没接通',
  'stream-lost': '连接断了',
  'runtime-lost': '服务端那边断了',
}

/** Where in the call a line was said, as minutes and seconds. */
export function callMoment(ms: number): string {
  const seconds = Math.floor(ms / 1000)
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`
}

function EndWords({ end }: { readonly end: CallEnd }) {
  if (end.outcome === 'interrupted')
    return (
      <span className="omne-call-end" data-tone="danger">
        通话被中断了
      </span>
    )
  if (end.outcome !== 'failed') return null
  const because = end.reason === null ? undefined : FAILED_BECAUSE[end.reason]
  return (
    <span className="omne-call-end" data-tone="danger" title={end.reason ?? undefined}>
      {because === undefined ? '通话失败了' : `通话失败了：${because}`}
    </span>
  )
}

function Line({ line }: { readonly line: CallLine }) {
  if (line.kind !== 'said')
    return (
      <li className="omne-call-note">
        <span className="omne-call-words">
          {line.kind === 'gap' ? '这里有一段没有转写出来' : '交出了一件事'}
        </span>
      </li>
    )
  return (
    <li className="omne-call-line" data-role={line.who === 'user' ? 'user' : 'assistant'}>
      <span className="omne-message-speaker">{line.who === 'user' ? '你' : 'Agent'}</span>
      {line.atMs === null ? null : <time className="omne-call-at">{callMoment(line.atMs)}</time>}
      <span className="omne-call-words">{line.text}</span>
    </li>
  )
}

/** A stretch of a live call's transcript: its head on the call's first block, a line for each thing said. */
export function CallTranscript({ block }: { readonly block: CallBlock }) {
  const { head } = block
  return (
    <section className="omne-call" aria-label="通话转写" {...sessionTranscriptCall.props}>
      {head === null ? null : (
        <p className="omne-call-head">
          {head.startedAt === null
            ? '通话转写'
            : `通话转写 · ${formatInstant(head.startedAt, 'h23')}`}
          {head.end === null ? null : <EndWords end={head.end} />}
        </p>
      )}
      <ol className="omne-call-lines">
        {block.lines.map(line => (
          <Line key={line.key} line={line} />
        ))}
      </ol>
    </section>
  )
}
