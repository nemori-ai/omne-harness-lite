import {
  CodeSurface,
  CommandsIcon,
  Disclosure,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
  FactList,
  FactRow,
  IconButton,
  MoreIcon,
  ProcessIcon,
  ProcessLine,
  Prose,
  StateWord,
} from '@omne-harness/ui-kit'
import { memo, useContext, useState, type ReactNode } from 'react'
import type { CallSaid } from '../model/call-controls.ts'
import { callStanding, type CallStanding, type Item, type Part } from '../model/conversation.ts'
import { isRecord, type Plain } from '../model/plain.ts'
import {
  BlockSlotContext,
  ReplySlotContext,
  CallControlContext,
  CallsWaitContext,
  ToolCallSlotContext,
  type ToolCallPart,
} from './block-slot.ts'
import { PreviewContext } from './preview.tsx'
import { PartDrawContext } from './part-draw.ts'
import {
  sessionTranscriptAgentMessage,
  sessionTranscriptBubble,
  sessionTranscriptReasoning,
  sessionTranscriptToolCall,
  sessionTranscriptUserMessage,
} from '../parts.ts'

const isEmptyObject = (value: Plain): boolean => isRecord(value) && Object.keys(value).length === 0

const summary = (value: Plain): string =>
  JSON.stringify(value, function (this: unknown, key: string, item: Plain) {
    return key !== '' && !Array.isArray(this) && isEmptyObject(item) ? undefined : item
  })

function Value({ value }: { readonly value: Plain }) {
  const nested = typeof value === 'object' && value !== null
  const text = nested ? summary(value) : String(value)
  return (
    <span
      className="omne-process-value"
      data-nested={nested || undefined}
      title={nested ? text : undefined}
    >
      {text}
    </span>
  )
}

const INTENT = 'intent'

function intentOf(value: Plain): string | null {
  const intent = isRecord(value) ? value[INTENT] : undefined
  return typeof intent === 'string' && intent.trim() !== '' ? intent : null
}

function Arguments({ value }: { readonly value: Plain }) {
  if (value === null || isEmptyObject(value)) return null
  if (!isRecord(value)) return <CodeSurface name="参数" text={summary(value)} />
  const rows = Object.entries(value).filter(
    ([name, item]) => !isEmptyObject(item) && !(name === INTENT && intentOf(value) !== null),
  )
  if (rows.length === 0) return null
  return (
    <FactList aria-label="参数">
      {rows.map(([name, item]) => (
        <FactRow key={name} term={<code className="omne-process-term">{name}</code>}>
          <Value value={item} />
        </FactRow>
      ))}
    </FactList>
  )
}

type Fact = Readonly<{ name: string; value: Plain }>

const ELEMENT = /^<([A-Za-z][\w-]*)((?:\s+[\w-]+="[^"]*")*)\s*>$/
const ONE_LINE_ELEMENT = /^<([A-Za-z][\w-]*)\b[^>]*>.*<\/\1>$/
const KEY = /\skey="([^"]*)"/

function valueOf(text: string): Plain {
  try {
    return JSON.parse(text) as Plain
  } catch {
    return text
  }
}

/** Each element on lines of its own is one value named by its `key`; a whole JSON object gives its fields. */
function factsOf(text: string): readonly Fact[] | null {
  const lines = text.split('\n').map(line => line.trim())
  const facts: Fact[] = []
  for (let at = 0; at < lines.length; at += 1) {
    const open = ELEMENT.exec(lines[at]!)
    if (open === null) continue
    const end = lines.indexOf(`</${open[1]}>`, at + 1)
    if (end === -1) return null
    const body = lines.slice(at + 1, end).filter(line => !ONE_LINE_ELEMENT.test(line))
    facts.push({ name: KEY.exec(open[2]!)?.[1] ?? open[1]!, value: valueOf(body.join('\n')) })
    at = end
  }
  if (facts.length > 0) return facts
  const whole = valueOf(text.trim())
  return isRecord(whole) ? Object.entries(whole).map(([name, value]) => ({ name, value })) : null
}

function NoteText({ text }: { readonly text: string }) {
  const facts = factsOf(text)
  if (facts === null)
    return (
      <div className="omne-process-reading">
        <Prose text={text} />
      </div>
    )
  return (
    <ul className="omne-process-facts">
      {facts.map((fact, at) => (
        <li key={at} className="omne-process-fact">
          <span className="omne-process-term">{fact.name}</span>：<Value value={fact.value} />
        </li>
      ))}
    </ul>
  )
}

function NoteParts({ parts }: { readonly parts: readonly Part[] }) {
  return (
    <>
      {parts.map(part =>
        part.kind === 'text' ? (
          <NoteText key={part.key} text={part.text} />
        ) : (
          <Parts key={part.key} parts={[part]} live={false} />
        ),
      )}
    </>
  )
}

const RAW_NOTE: Readonly<Record<ToolCallPart['state'], string | null>> = {
  complete: null,
  generating: '还在生成',
  incomplete: '没有生成完',
  unparsed: '解析不了',
}

function Result({ parts }: { readonly parts: readonly Part[] }) {
  const text = parts.flatMap(part => (part.kind === 'text' ? [part.text] : []))
  const others = parts.filter(part => part.kind !== 'text')
  return (
    <>
      {text.length === 0 ? null : <CodeSurface name="结果" text={text.join('\n')} />}
      <Parts parts={others} live={false} />
    </>
  )
}

const quiet = (text: string): ReactNode => <span className="omne-process-word">{text}</span>

/** A result the tool did not give is no success: not run, not ended, moved away each say so, neutral. */
const CALL_WORD: Readonly<Record<CallStanding, ReactNode>> = {
  working: <StateWord state="working" />,
  returned: <StateWord state="completed" />,
  denied: quiet('没有放行'),
  background: <StateWord state="background" />,
  cancelled: <StateWord state="cancelled" />,
  ended: quiet('没有结果'),
  'no-result': quiet('没有结果'),
}

function CallName({ part }: { readonly part: ToolCallPart }) {
  const intent = intentOf(part.arguments)
  return (
    <>
      <code className="omne-process-name">{part.name ?? '（名字还没生成）'}</code>
      {intent === null ? null : <span className="omne-process-intent">{intent}</span>}
    </>
  )
}

function ToolCall({ part }: { readonly part: ToolCallPart }) {
  const standing = callStanding(part)
  const held = useContext(CallsWaitContext)
  const live = standing === 'working'
  const note = RAW_NOTE[part.state]
  const [said, setSaid] = useState<CallSaid>(null)
  return (
    <ProcessLine
      icon={CommandsIcon}
      name={<CallName part={part} />}
      word={live && held ? null : CALL_WORD[standing]}
      live={live}
      end={
        live && part.callId !== null ? (
          <CallControls call={part.callId} onSaid={setSaid} />
        ) : undefined
      }
      note={
        said === null || !live ? undefined : (
          <p
            className="omne-process-note"
            data-tone={said.failed ? 'danger' : undefined}
            role="status"
          >
            {said.text}
          </p>
        )
      }
      {...sessionTranscriptToolCall.props}
    >
      {part.raw === null ? (
        <Arguments value={part.arguments} />
      ) : (
        <>
          <CodeSurface name="参数" text={part.raw} />
          {note === null ? null : <p className="omne-process-note">{note}</p>}
        </>
      )}
      {part.result === null ? null : <Result parts={part.result.parts} />}
    </ProcessLine>
  )
}

function CallControls({
  call,
  onSaid,
}: {
  readonly call: string
  readonly onSaid: (said: CallSaid) => void
}) {
  const controls = useContext(CallControlContext)
  if (controls === null) return null
  const act = (control: (call: string) => Promise<CallSaid>) => () => {
    onSaid(null)
    void control(call).then(onSaid)
  }
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <IconButton label="这个调用" size="icon-compact" tooltipSide="bottom">
          <MoreIcon aria-hidden="true" />
        </IconButton>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start">
        <DropdownMenuItem onSelect={act(controls.background)}>转到后台</DropdownMenuItem>
        <DropdownMenuItem onSelect={act(controls.stop)}>停掉这个调用</DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

function DrawnToolCall({ part }: { readonly part: ToolCallPart }) {
  const slot = useContext(ToolCallSlotContext)
  const generic = (): ReactNode => <ToolCall part={part} />
  return slot === null ? generic() : slot(part, generic)
}

function Reasoning({ text, live }: { readonly text: string; readonly live: boolean }) {
  return (
    <ProcessLine
      icon={ProcessIcon}
      name="推理"
      word={<StateWord state={live ? 'thinking' : 'completed'} />}
      live={live}
      {...sessionTranscriptReasoning.props}
    >
      <div className="omne-process-reading">
        <Prose text={text} isAnimating={live} />
      </div>
    </ProcessLine>
  )
}

const inBubble = (part: Part): boolean =>
  part.kind === 'text' || part.kind === 'named' || part.kind === 'media' || part.kind === 'unknown'

function MediaPart({ part }: { readonly part: Extract<Part, { kind: 'media' }> }) {
  const slot = useContext(BlockSlotContext)
  const placeholder = (
    <p className="omne-placeholder">
      〔{part.media}〕{part.detail}
    </p>
  )
  return slot === null || part.source === null
    ? placeholder
    : slot(part.media, part.source, placeholder)
}

function BubblePart({
  part,
  live,
  linked,
}: {
  readonly part: Part
  readonly live: boolean
  readonly linked: boolean
}) {
  const preview = useContext(PreviewContext)
  const onLink = linked ? preview?.openLink : undefined
  switch (part.kind) {
    case 'text':
      return (
        <Prose text={part.text} isAnimating={live} {...(onLink === undefined ? {} : { onLink })} />
      )
    case 'named':
      return (
        <Disclosure label={`引用了 ${part.name}`}>
          <Prose
            text={part.text}
            isAnimating={false}
            {...(onLink === undefined ? {} : { onLink })}
          />
        </Disclosure>
      )
    case 'media':
      return <MediaPart part={part} />
    case 'unknown':
      return <p className="omne-placeholder">不认识的内容种类：{part.partKind}</p>
    default:
      return null
  }
}

function LinePart({ part, live }: { readonly part: Part; readonly live: boolean }) {
  switch (part.kind) {
    case 'thinking':
      return <Reasoning text={part.text} live={live} />
    case 'tool-call':
      return <DrawnToolCall part={part} />
    case 'tool-result':
      return (
        <ProcessLine icon={CommandsIcon} name="工具结果">
          <p className="omne-process-note">
            <code className="omne-process-name">{part.callId}</code>
          </p>
          <Result parts={part.result.parts} />
        </ProcessLine>
      )
    default:
      return null
  }
}

type Run = Readonly<{ key: string; words: readonly Part[] }> | Readonly<{ key: string; line: Part }>

function runsOf(parts: readonly Part[]): readonly Run[] {
  const runs: Run[] = []
  let words: Part[] | null = null
  for (const part of parts) {
    if (!inBubble(part)) {
      words = null
      runs.push({ key: part.key, line: part })
    } else if (words === null) {
      words = [part]
      runs.push({ key: part.key, words })
    } else words.push(part)
  }
  return runs
}

export function Bubble({
  role,
  live,
  children,
}: {
  readonly role: string
  readonly live: boolean
  readonly children: ReactNode
}) {
  const drawer = useContext(PartDrawContext)
  const builtIn = (): ReactNode => (
    <div className="omne-message-body" data-role={role} {...sessionTranscriptBubble.props}>
      {children}
    </div>
  )
  if (drawer === null) return builtIn()
  return sessionTranscriptBubble.draw(drawer, builtIn, { role, live, content: children })
}

function Parts({
  parts,
  live,
  role,
}: {
  readonly parts: readonly Part[]
  readonly live: boolean
  readonly role?: string
}) {
  const last = parts.at(-1)?.key
  return (
    <>
      {runsOf(parts).map(run => {
        if ('line' in run)
          return <LinePart key={run.key} part={run.line} live={live && run.key === last} />
        const words = run.words.map(part => (
          <BubblePart
            key={part.key}
            part={part}
            live={live}
            linked={role === 'assistant' || role === 'tool'}
          />
        ))
        return role === undefined ? (
          <div key={run.key} className="omne-process-reading">
            {words}
          </div>
        ) : (
          <Bubble key={run.key} role={role} live={live}>
            {words}
          </Bubble>
        )
      })}
    </>
  )
}

/** Who said a message: not drawn, read out to screen readers. */
const SPEAKER: Readonly<Record<string, string>> = { user: '你', assistant: 'Agent', tool: '工具' }

/** Whose turn a transcript row belongs to; a change of speaker is a wider gap. Markers belong to nobody. */
export function speakerOf(item: Item): 'user' | 'agent' | undefined {
  if (item.kind === 'message') return item.role === 'user' ? 'user' : 'agent'
  return item.kind === 'note' ? 'agent' : undefined
}

const messagePart = (role: string): typeof sessionTranscriptUserMessage =>
  role === 'user' ? sessionTranscriptUserMessage : sessionTranscriptAgentMessage

/** Words on their way: how far the sending got, and what is said under them. */
export type Sending = Readonly<{ status: string; note: ReactNode }>

function Message({
  item,
  sending,
}: {
  readonly item: Extract<Item, { kind: 'message' }>
  readonly sending?: Sending | undefined
}) {
  const drawer = useContext(PartDrawContext)
  const part = messagePart(item.role)
  const content = (
    <>
      <Parts parts={item.parts} live={item.live} role={item.role} />
      {sending?.note}
    </>
  )
  const builtIn = (): ReactNode => (
    <article
      className="omne-message"
      data-role={item.role}
      data-live={item.live}
      data-pending={sending?.status}
      {...part.props}
    >
      <span className="omne-message-speaker">{SPEAKER[item.role]}</span>
      {content}
    </article>
  )
  if (drawer === null) return builtIn()
  return part.draw(drawer, builtIn, { role: item.role, live: item.live === true, content })
}

function Receipt({ run }: { readonly run: string | undefined }) {
  const slot = useContext(ReplySlotContext)
  return slot === null || run === undefined ? null : slot(run)
}

export const ItemView = memo(function ItemView({
  item,
  failed = false,
  receipt = false,
  sending,
}: {
  readonly item: Item
  /** A marker of a run that failed: its words take the failure colour. */
  readonly failed?: boolean
  readonly receipt?: boolean
  readonly sending?: Sending
}) {
  switch (item.kind) {
    case 'message':
      return <Message item={item} sending={sending} />
    case 'note':
      return (
        <ProcessLine name={item.label} light>
          <NoteParts parts={item.parts} />
        </ProcessLine>
      )
    case 'marker':
      return receipt ? (
        <Receipt run={item.run} />
      ) : (
        <div className="omne-marker" data-tone={failed ? 'danger' : undefined}>
          {item.label}
        </div>
      )
    case 'unknown':
      return <div className="omne-placeholder">不认识的历史条目种类：{item.entryKind}</div>
  }
})
