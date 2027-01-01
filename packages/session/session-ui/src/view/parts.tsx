import type { BuiltInDrawing } from '@omne-harness/shell-contract'
import {
  CodeSurface,
  CopyButton,
  Disclosure,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
  FactList,
  FactRow,
  formatClock,
  formatInstant,
  IconButton,
  MediaPile,
  MoreIcon,
  ProcessIcon,
  ProcessLine,
  Prose,
  StateWord,
} from '@omne-harness/ui-kit'
import { memo, useContext, useMemo, useState, type ReactNode } from 'react'
import type { CallSaid } from '../model/call-controls.ts'
import { OthersChanged } from './others-changed.tsx'
import { callPreview } from '../model/call-preview.ts'
import { callStanding, type CallStanding, type Item, type Part } from '../model/conversation.ts'
import { INTENT, intentOf, isRecord, type Plain } from '../model/plain.ts'
import {
  BlockSlotContext,
  ReplySlotContext,
  CallControlContext,
  GatheredSlotContext,
  ToolCallSlotContext,
  type ToolCallPart,
} from './block-slot.ts'
import { CallTranscript } from './call-transcript.tsx'
import { PreviewContext } from './preview.tsx'
import { SawLine } from './looking-chip.tsx'
import type { SaidBy } from '../model/said-passages.ts'
import { SaidMessageContext, SaidPassage } from './said-passage.tsx'
import { NO_MENTIONS, SaidBeside, SaidMentionsContext, SaidWords } from './said-words.tsx'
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
  generating: null,
  incomplete: '参数不完整',
  unparsed: '参数的格式不对',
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

const UNKNOWN_RESULT = <StateWord state="unknown" title="不知道它做没做成" />

/** Working and returned say nothing: the line's ink and the figure show the one, its settling the other. */
const CALL_WORD: Readonly<Record<CallStanding, ReactNode>> = {
  working: null,
  returned: null,
  failed: <StateWord state="failed" />,
  denied: <StateWord state="refused" />,
  background: <StateWord state="background" />,
  cancelled: <StateWord state="cancelled" />,
  withdrawn: <span className="omne-process-word">撤回了</span>,
  kept: (
    <>
      <StateWord state="ended" />
      <span className="omne-process-word">结果留着</span>
    </>
  ),
  ended: UNKNOWN_RESULT,
  'no-result': UNKNOWN_RESULT,
}

function CallEnd({ part }: { readonly part: ToolCallPart }) {
  const brief = part.result?.brief
  return (
    <>
      {CALL_WORD[callStanding(part)]}
      {brief === undefined ? null : <span className="omne-process-word">{brief}</span>}
    </>
  )
}

function CallName({ name, args }: { readonly name: string; readonly args: Plain }) {
  const intent = intentOf(args)
  const { lead, place, name: file, whole } = callPreview(args)
  return (
    <>
      <code className="omne-process-name">{name}</code>
      {intent === null ? null : <span className="omne-process-intent">{intent}</span>}
      {whole === null ? (
        lead === '' ? null : (
          <code className="omne-process-preview">{lead}</code>
        )
      ) : (
        <code className="omne-process-preview" data-file title={whole}>
          <span className="omne-process-act">{lead === '' ? '' : `${lead} `}</span>
          <span className="omne-process-place">{place}</span>
          <span className="omne-process-file">{file}</span>
        </code>
      )}
    </>
  )
}

function ToolCall({ part }: { readonly part: ToolCallPart }) {
  if (part.name === null) return null
  return <NamedCall part={part} name={part.name} />
}

function NamedCall({ part, name }: { readonly part: ToolCallPart; readonly name: string }) {
  const standing = callStanding(part)
  const live = standing === 'working'
  const note = RAW_NOTE[part.state]
  const [said, setSaid] = useState<CallSaid>(null)
  return (
    <ProcessLine
      icon={ProcessIcon}
      name={<CallName name={name} args={part.arguments} />}
      word={<CallEnd part={part} />}
      live={live}
      end={
        live && part.reference !== undefined ? (
          <CallControls call={part.reference} onSaid={setSaid} />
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

function Gathered({ parts }: { readonly parts: readonly ToolCallPart[] }) {
  const slot = useContext(GatheredSlotContext)
  const each = (part: ToolCallPart): ReactNode => <DrawnToolCall key={part.key} part={part} />
  return slot === null ? parts.map(each) : slot(parts, each)
}

function Reasoning({ text, live }: { readonly text: string; readonly live: boolean }) {
  return (
    <ProcessLine icon={ProcessIcon} name="推理" live={live} {...sessionTranscriptReasoning.props}>
      <div className="omne-process-reading">
        <Prose text={text} isAnimating={live} />
      </div>
    </ProcessLine>
  )
}

const inBubble = (part: Part): boolean =>
  part.kind === 'text' || part.kind === 'named' || part.kind === 'media' || part.kind === 'unknown'

const MEDIA_WORD: Readonly<Record<string, string>> = { image: '图片', voice: '语音', file: '文件' }

type MediaPart = Extract<Part, { kind: 'media' }>

function MediaPart({ part }: { readonly part: MediaPart }) {
  const slot = useContext(BlockSlotContext)
  const placeholder = (
    <p className="omne-placeholder">
      〔{MEDIA_WORD[part.media] ?? '附件'}〕{part.detail}
    </p>
  )
  return slot === null || part.source === null
    ? placeholder
    : slot(part.media, part.source, placeholder)
}

const MEDIA_NOUN: Readonly<Record<string, string>> = {
  image: '张图',
  voice: '段语音',
  file: '个文件',
}

function MediaGroup({
  items,
  side,
}: {
  readonly items: readonly MediaPart[]
  readonly side: 'start' | 'end'
}) {
  const kinds = new Set(items.map(item => item.media))
  const noun = kinds.size === 1 ? (MEDIA_NOUN[items[0]!.media] ?? '项') : '项'
  return (
    <MediaPile
      side={side}
      label={`${String(items.length)} ${noun}`}
      items={items.map(part => ({ key: part.key, content: <MediaPart part={part} /> }))}
    />
  )
}

type GroupedMedia = Readonly<{
  kind: 'media-group'
  key: string
  items: readonly MediaPart[]
}>

function groupMedia(words: readonly Part[]): readonly (Part | GroupedMedia)[] {
  const runs: (Part | GroupedMedia)[] = []
  let media: MediaPart[] = []
  const close = () => {
    if (media.length === 1) runs.push(media[0] as MediaPart)
    else if (media.length > 1) runs.push({ kind: 'media-group', key: media[0]!.key, items: media })
    media = []
  }
  for (const part of words) {
    if (part.kind === 'media') media.push(part)
    else {
      close()
      runs.push(part)
    }
  }
  close()
  return runs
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
        <SaidPassage block={part.block} text={part.text}>
          <SaidWords text={part.text} live={live} onLink={onLink} />
        </SaidPassage>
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
      return <p className="omne-placeholder">这一段内容在这里显示不了</p>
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
    case 'gathered':
      return <Gathered parts={part.calls} />
    case 'tool-result':
      return (
        <ProcessLine icon={ProcessIcon} name="工具结果">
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
  const builtIn: BuiltInDrawing = name => (
    <div className="omne-message-body" data-role={role} {...name}>
      {children}
    </div>
  )
  if (drawer === null) return builtIn(sessionTranscriptBubble.props)
  return sessionTranscriptBubble.draw(drawer, builtIn, { role, live, content: children })
}

const isText = (part: Part): part is Extract<Part, { kind: 'text' }> => part.kind === 'text'

function Beside({
  time,
  copied,
}: {
  readonly time: string | undefined
  readonly copied: readonly Part[] | undefined
}) {
  return (
    <span className="omne-message-beside">
      {time === undefined ? null : (
        <time dateTime={time} title={formatInstant(time)}>
          {formatClock(time)}
        </time>
      )}
      {copied === undefined ? null : <CopyReply parts={copied} />}
    </span>
  )
}

const CopyReply = ({ parts }: { readonly parts: readonly Part[] }) => (
  <CopyButton
    value={() =>
      parts
        .filter(isText)
        .map(part => part.text)
        .join('\n\n')
    }
    label="复制这条回复"
    copiedLabel="已复制"
    failedLabel="没有复制成"
    size="icon-compact"
  />
)

function Parts({
  parts,
  live,
  role,
  time,
}: {
  readonly parts: readonly Part[]
  readonly live: boolean
  readonly role?: string
  readonly time?: string | undefined
}) {
  const last = parts.at(-1)?.key
  const runs = runsOf(parts)
  const copied = role === 'assistant' && !live && parts.some(isText)
  const beside = copied || time !== undefined
  const lastBubble = beside ? runs.findLast(run => 'words' in run)?.key : undefined
  return (
    <>
      {runs.map(run => {
        if ('line' in run)
          return <LinePart key={run.key} part={run.line} live={live && run.key === last} />
        const words = groupMedia(run.words).map(part =>
          part.kind === 'media-group' ? (
            <MediaGroup
              key={part.key}
              items={part.items}
              side={role === 'user' ? 'start' : 'end'}
            />
          ) : (
            <BubblePart
              key={part.key}
              part={part}
              live={live}
              linked={role === 'assistant' || role === 'tool'}
            />
          ),
        )
        return role === undefined ? (
          <div key={run.key} className="omne-process-reading">
            {words}
          </div>
        ) : (
          <Bubble key={run.key} role={role} live={live}>
            {words}
            {run.key === lastBubble ? (
              <Beside time={time} copied={copied ? parts : undefined} />
            ) : null}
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
  const id = item.live || sending !== undefined ? undefined : item.message
  const by: SaidBy = item.role === 'user' ? 'user' : 'assistant'
  const said = useMemo(() => (id === undefined ? null : { id, by }), [id, by])
  const content = (
    <>
      <SaidMessageContext.Provider value={said}>
        <SaidMentionsContext.Provider value={item.mentions ?? NO_MENTIONS}>
          <Parts parts={item.parts} live={item.live} role={item.role} time={item.time} />
          <SaidBeside />
        </SaidMentionsContext.Provider>
      </SaidMessageContext.Provider>
      <SawLine saw={item.saw} />
      {sending?.note}
    </>
  )
  const builtIn: BuiltInDrawing = name => (
    <article
      className="omne-message"
      data-role={item.role}
      data-live={item.live}
      data-pending={sending?.status}
      {...name}
    >
      <span className="omne-message-speaker">{SPEAKER[item.role]}</span>
      {content}
    </article>
  )
  if (drawer === null) return builtIn(part.props)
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
    case 'marker': {
      if (receipt) return <Receipt run={item.run} />
      return (
        <div className="omne-marker" data-tone={failed ? 'danger' : undefined}>
          {item.label}
        </div>
      )
    }
    case 'call':
      return <CallTranscript block={item} />
    case 'others-changed':
      return <OthersChanged files={item.files} landings={item.landings} />
    case 'unknown':
      return <div className="omne-placeholder">这一条记录在这里显示不了</div>
  }
})
