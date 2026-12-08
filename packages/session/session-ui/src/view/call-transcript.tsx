import { DisclosureContent, DisclosureTrigger, formatInstant } from '@omne-harness/ui-kit'
import { createContext, useContext, useId, useState, useSyncExternalStore } from 'react'
import type { CallBlock, CallEnd, CallHead, CallLine } from '../model/live-call.ts'
import { sessionTranscriptCall } from '../parts.ts'

/** Which calls the person folded or unfolded on this page; one the person never touched is open until it ends. */
export class CallFolds {
  readonly #chosen = new Map<string, boolean>()
  readonly #listeners = new Set<() => void>()

  open(call: string, ended: boolean): boolean {
    return this.#chosen.get(call) ?? !ended
  }

  choose(call: string, open: boolean): void {
    this.#chosen.set(call, open)
    for (const listener of this.#listeners) listener()
  }

  subscribe = (listener: () => void): (() => void) => {
    this.#listeners.add(listener)
    return () => void this.#listeners.delete(listener)
  }
}

export const CallFoldsContext = createContext<CallFolds | null>(null)

function useFold(call: string, ended: boolean): [boolean, (open: boolean) => void] {
  const shared = useContext(CallFoldsContext)
  const [own] = useState(() => new CallFolds())
  const folds = shared ?? own
  const open = useSyncExternalStore(folds.subscribe, () => folds.open(call, ended))
  return [open, next => folds.choose(call, next)]
}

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
      <time className="omne-call-at">{line.atMs === null ? '' : callMoment(line.atMs)}</time>
      <span className="omne-call-who">{line.who === 'user' ? '你' : 'Agent'}</span>
      <span className="omne-call-words">{line.text}</span>
    </li>
  )
}

const CLOCK = new Intl.DateTimeFormat('zh-CN', {
  hour: 'numeric',
  minute: '2-digit',
  hourCycle: 'h23',
})
const DAY = new Intl.DateTimeFormat('zh-CN', { month: 'numeric', day: 'numeric' })

/** When a call began, as short as the reader needs: the clock for one of today, the day before it otherwise. */
export function callStart(iso: string, now: number): string {
  const at = Date.parse(iso)
  if (Number.isNaN(at)) return ''
  const today = new Date(at).toDateString() === new Date(now).toDateString()
  return today ? CLOCK.format(at) : `${DAY.format(at)} ${CLOCK.format(at)}`
}

function headWords(head: CallHead, open: boolean, now: number): string {
  const began = head.startedAt === null ? '' : callStart(head.startedAt, now)
  const at = began === '' ? '' : ` · ${began}`
  return open || head.said === 0 ? `通话转写${at}` : `通话转写${at} · ${String(head.said)} 句`
}

/** A stretch of a call's transcript; the first block's head folds the whole call, and an ended call starts folded. */
export function CallTranscript({ block }: { readonly block: CallBlock }) {
  const { head } = block
  const [open, choose] = useFold(block.call, block.ended)
  const region = useId()
  return (
    <section className="omne-call" aria-label="通话转写" {...sessionTranscriptCall.props}>
      {head === null ? null : (
        <p
          className="omne-call-head"
          title={head.startedAt === null ? undefined : formatInstant(head.startedAt, 'h23')}
        >
          <DisclosureTrigger
            open={open}
            controls={region}
            size="compact"
            className="omne-call-fold"
            onToggle={() => choose(!open)}
          >
            {headWords(head, open, Date.now())}
          </DisclosureTrigger>
          {head.end === null ? null : <EndWords end={head.end} />}
        </p>
      )}
      <div id={region}>
        <DisclosureContent open={open}>
          <ol className="omne-call-lines">
            {block.lines.map(line => (
              <Line key={line.key} line={line} />
            ))}
          </ol>
        </DisclosureContent>
      </div>
    </section>
  )
}
