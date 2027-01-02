import type { ContentBlock } from '@omne-harness/content-block'
import type { Message } from '@omne-harness/message'
import type { ToolDelivery, ToolResultData } from '@omne-harness/tool-contract'
import { loopPass } from '@omne-harness/agent-contract'
import type {
  AgentExecutionId,
  AgentPoint,
  ActionId,
  LoopCall,
  LoopData,
  LoopFailureCause,
  LoopFinishTarget,
  LoopIssueTarget,
  LoopRecordEntry,
  LoopRecordRead,
  LoopRecordView,
} from '@omne-harness/agent-contract'
import { overGrowing } from '@omne-harness/canonical-json/record'

import { askedAgainReminder } from '../asked-again-reminder.ts'
import { truncationReminder } from '../truncation-reminder.ts'

// What the engine reads off results and records: answers for the decider, whether an end is asked, what ends the execution. A node gives what it hears to models: nothing that is for a person alone stands beside their words, and an input that is nothing else, such as words of a live call, is told whole.

type AskedEnd = Extract<LoopCall, { kind: 'issued' }> & Readonly<{ target: LoopFinishTarget }>

export type AskedEntry = Extract<LoopRecordEntry, { kind: 'asked' }>
type ToolTarget = Extract<LoopIssueTarget, { kind: 'tool' }>
export type AskedTool = AskedEntry & Readonly<{ target: ToolTarget }>
export type IssuedTool = Extract<LoopCall, { kind: 'issued' }> & Readonly<{ target: ToolTarget }>

export type Blockable = Readonly<{ call: number; target: LoopIssueTarget }>

export const actionOf = (target: Extract<LoopCall, { kind: 'issued' }>['target']): string | null =>
  'action' in target ? target.action : null

export const asksToCancel = ({ controls }: LoopRecordRead): boolean =>
  controls.some(control => control.command.kind === 'cancel')

/** An end the loop asked, complete or failed, that is not written yet. */
export const isAskedEnd = (call: LoopCall): call is AskedEnd =>
  call.kind === 'issued' && !call.fed && call.target.kind === 'finish'

type Blocks = readonly (ContentBlock | Message['blocks'][number])[]
const wordsOf = (blocks: Blocks): string =>
  blocks.flatMap(block => (block.kind === 'text' ? [block.text] : [])).join('\n')
const forModel = (blocks: Blocks): Blocks => blocks.filter(block => block.visibility.toModel)

export const textOf = ({ blocks }: Message): string => wordsOf(forModel(blocks)) || wordsOf(blocks)

export const mediaOf = (message: Message): LoopData =>
  message.blocks.flatMap(block => ('ref' in block ? [{ ...block.ref }] : []))

export function toolAnswer(
  delivery: Extract<ToolDelivery<ContentBlock>, { kind: 'result' }>,
): LoopData {
  const text = wordsOf(forModel(delivery.value.content))
  const { data } = delivery.value
  const { terminal } = delivery
  const withdrawn =
    terminal.kind === 'interrupted' && terminal.cause.kind === 'control' && terminal.cause.withdrawn
  return {
    ok: terminal.kind === 'completed',
    text: terminal.kind === 'failed' ? `${text}\n${terminal.diagnostic}` : text,
    data: data.kind === 'json' ? plainOf(data.value) : null,
    ...(withdrawn ? { withdrawn: true } : {}),
  }
}

type Tree = Extract<ToolResultData, { kind: 'json' }>['value']

/** The value a result carries, as the data a node reads: the tree of a JSON value, member by member. */
function plainOf(tree: Tree): LoopData {
  switch (tree.kind) {
    case 'null':
      return null
    case 'boolean':
    case 'string':
      return tree.value
    case 'number':
      return Number(tree.lexeme)
    case 'array':
      return tree.items.map(plainOf)
    case 'object':
      return Object.fromEntries(tree.entries.map(({ key, value }) => [key, plainOf(value)]))
  }
}

/** A failure the record already holds, not yet stamped with the instant the execution ends on it. */
export type Aside = Readonly<{ diagnostic: string; from: number }> &
  (LoopFailureCause | Readonly<{ kind: 'extension-stop' }>)

type Member = Extract<LoopRecordEntry, { kind: 'agent-member' }>
type Output = Readonly<{ kind?: unknown; reason?: unknown; terminal?: unknown }>
const outputOf = (entry: Member) => (entry.conclusion as Readonly<{ output?: Output }>).output

type StopAsked = Readonly<{ key: string; output: LoopData }>
type Reply = Readonly<{
  call: number
  answer: 'received' | 'rejected' | 'truncated'
  broken: boolean
}>
type Injected = Readonly<{
  entry: Member | Extract<LoopRecordEntry, { kind: 'member' }>
  message: Message
}>

type Noticed = {
  readonly stops: StopAsked[]
  readonly replies: Reply[]
  readonly injected: Injected[]
  aside: Aside | null
  handedOff: boolean
}

const noticedIn = overGrowing<LoopRecordEntry, Noticed>(
  () => ({ stops: [], replies: [], injected: [], aside: null, handedOff: false }),
  (so, entry) => {
    if (entry.kind === 'fed') noticeAnswer(so, entry)
    if (entry.kind === 'agent-member') noticeStop(so, entry)
    if (entry.kind !== 'agent-member' && entry.kind !== 'member') return
    const message = injected(entry.conclusion)
    if (message !== null) so.injected.push({ entry, message })
  },
)

function noticeAnswer(
  so: Noticed,
  { call, answer }: Extract<LoopRecordEntry, { kind: 'fed' }>,
): void {
  if (answer.kind === 'handed-off') so.handedOff = true
  if (answer.kind === 'received' || answer.kind === 'rejected' || answer.kind === 'truncated') {
    const broken = answer.kind === 'truncated' && answer.source === 'stream-broken'
    so.replies.push({ call, answer: answer.kind, broken })
  }
  if (answer.kind === 'failed')
    so.aside ??= {
      ...answer.cause,
      diagnostic: `call ${call}: ${answer.diagnostic}`,
      from: call,
    }
}

function noticeStop(so: Noticed, entry: Member): void {
  const output = outputOf(entry)
  if (output?.kind !== 'stop') return
  if (output.terminal !== 'cancelled') {
    so.aside ??= {
      kind: 'extension-stop',
      from: entry.call,
      diagnostic: `${entry.point}: an extension stopped the execution: ${String(output.reason ?? 'no reason')}`,
    }
    return
  }
  const served = entry.action === null ? '' : `-${entry.action}`
  const key = `loop-${entry.call}-${entry.point}${served}-stop-${entry.index}`
  so.stops.push({ key, output: output as LoopData })
}

/** Each stop a member asked as cancelled: not an end of its own but a cancel request, keyed by the member (Agent SPEC 293). */
export const stopsAsked = (entries: readonly LoopRecordEntry[]): readonly StopAsked[] => [
  ...noticedIn(entries).stops,
]

export const handedOff = (entries: readonly LoopRecordEntry[]): boolean =>
  noticedIn(entries).handedOff

export const asideOf = (entries: readonly LoopRecordEntry[]): Aside | null =>
  noticedIn(entries).aside

export const lastReplyRejected = (entries: readonly LoopRecordEntry[]): boolean =>
  noticedIn(entries).replies.at(-1)?.answer === 'rejected'

const BEFORE_THE_REQUEST: readonly AgentPoint[] = [
  'execution_started',
  'before_model_call',
  'before_terminal',
]

export type OwedReminder = Readonly<{
  call: number
  passage: string
  slot: string
  message: Message
  written: Extract<LoopRecordEntry, { kind: 'reminded' | 'truncation-reminded' | 'again-reminded' }>
}>

function injectedReminder(
  call: number,
  point: string,
  action: ActionId | null,
  index: number,
  message: Message,
): OwedReminder {
  const at = action === null ? point : `${point}/${action}`
  return {
    call,
    passage: `${at}/${index}`,
    slot: `remind-${at}-${index}`,
    message,
    written: { kind: 'reminded', call, point, action, index },
  }
}

export function owedTruncationReminder(
  view: LoopRecordView,
  execution: AgentExecutionId,
): OwedReminder | null {
  const cut = view.cuts.find(item => !item.reminded)
  if (cut === undefined) return null
  const next = view.calls.some(
    call =>
      call.kind === 'asked' &&
      !call.fed &&
      call.target.kind === 'model' &&
      call.target.named === undefined,
  )
  if (!next) return null
  return {
    call: cut.call,
    passage: 'truncation',
    slot: 'remind-truncation',
    message: truncationReminder(execution, cut),
    written: { kind: 'truncation-reminded', call: cut.call },
  }
}

type Told = { readonly main: Set<number>; readonly takes: Set<number>; replied: boolean }

const toldOnlyItsReply = overGrowing<LoopRecordEntry, Told>(
  () => ({ main: new Set(), takes: new Set(), replied: false }),
  (so, entry) => {
    switch (entry.kind) {
      case 'issued':
        if (entry.target.kind === 'model' && entry.target.named === undefined)
          so.main.add(entry.call)
        break
      case 'taken':
        so.takes.add(entry.call)
        break
      case 'fed':
        if (so.main.has(entry.call)) so.replied ||= entry.answer.kind === 'received'
        else if (so.takes.has(entry.call) && tookInput(entry.answer)) so.replied = false
        break
      case 'said':
      case 'reminded':
      case 'truncation-reminded':
      case 'again-reminded':
        so.replied = false
        break
      default:
    }
  },
)

function tookInput(answer: Extract<LoopRecordEntry, { kind: 'fed' }>['answer']): boolean {
  if (answer.kind !== 'inline') return false
  const { inputs } = (answer.value ?? {}) as Readonly<{ inputs?: unknown }>
  return Array.isArray(inputs) && inputs.length > 0
}

export function owedAgainReminder(
  entries: readonly LoopRecordEntry[],
  execution: AgentExecutionId,
  call: number,
): OwedReminder | null {
  if (!toldOnlyItsReply(entries).replied) return null
  return {
    call,
    passage: 'again',
    slot: 'remind-again',
    message: askedAgainReminder(execution, call),
    written: { kind: 'again-reminded', call },
  }
}

export function repliesBrokenInARow(
  view: LoopRecordView,
  entries: readonly LoopRecordEntry[],
): number {
  const { replies } = noticedIn(entries)
  let broken = 0
  for (let at = replies.length - 1; at >= 0; at -= 1) {
    const reply = replies[at]!
    if (!isMainModel(view, reply.call)) continue
    if (!reply.broken) break
    broken += 1
  }
  return broken
}

function isMainModel(view: LoopRecordView, at: number): boolean {
  const call = view.calls[at - 1]
  return call?.kind === 'issued' && call.target.kind === 'model' && call.target.named === undefined
}

const injected = (conclusion: LoopData): Message | null => {
  const { output } = conclusion as Readonly<{ output?: Readonly<{ kind?: unknown }> }>
  return output?.kind === 'inject' ? (output as Readonly<{ message: Message }>).message : null
}

/** The first injected reminder not in history yet that is due: its pass ended, and the call it serves is answered unless the point precedes the request; at a loop's point, once the decider is answered. */
export function owedReminder(
  view: LoopRecordView,
  entries: readonly LoopRecordEntry[],
): OwedReminder | null {
  for (const { entry, message } of noticedIn(entries).injected) {
    if (entry.kind === 'member') {
      const pass = view.calls[entry.call - 1]
      if (pass?.kind !== 'pass' || !pass.fed || pass.reminded.includes(entry.index)) continue
      return injectedReminder(entry.call, pass.point, null, entry.index, message)
    }
    const { call, point, action, index } = entry
    const pass = loopPass(view, { call, point, action })
    if (pass === undefined || pass.outcome === null || pass.reminded.includes(index)) continue
    if (!BEFORE_THE_REQUEST.includes(point) && view.calls[call - 1]?.fed === false) continue
    return injectedReminder(call, point, action, index, message)
  }
  return null
}
