import { judgeContentBlock, type ContentBlock } from '@omne-harness/content-block'
import type { LiveLimits } from '@omne-harness/model-contract'
import type { Message, MessagePart, RecordEntryRef } from '@omne-harness/message'
import { succeed, type Outcome } from '@omne-harness/operation-result'
import type { Adoption, EpochId } from './refs.js'
import type { RepresentationPolicyPort } from './ports.js'
import { chooseRepresentations, type NativeCapability } from './representation.js'
import type { Coverage, HistoryUpper, ProjectedMessage } from './values.js'

export const OPENING_PLACEHOLDERS = Object.freeze({
  image: '[image]',
  voice: '[voice]',
  file: '[file]',
} as const)

/** A live model hears the history as words: the opening takes the text of each block, never its medium. */
const WORDS_ONLY: NativeCapability = Object.freeze({ input: Object.freeze(['text'] as const) })

export type OpeningRole = 'developer' | 'user' | 'assistant'
export type OpeningTurn = Readonly<{ role: OpeningRole; text: string; from: RecordEntryRef }>
/** All an opening is made from, uncut: the instructions, what was said as words, and the messages themselves. */
export type OpeningView = Readonly<{
  instructions: string
  turns: readonly OpeningTurn[]
  placeholders: number
  messages: readonly ProjectedMessage[]
  history: Readonly<{ epoch: EpochId; upper: HistoryUpper }>
  prompt: Readonly<{ sections: Coverage['prompt']['sections']; digest: string }>
}>
export type OpeningCoverage = Readonly<{
  recipient: Readonly<{ route: string; profile: Adoption }>
  history: Readonly<{
    epoch: EpochId
    upper: HistoryUpper
    read: number
    dropped: number
    delivered: number
    tokens: number
  }>
  measurement: 'counted'
  instructions: Readonly<{ tokens: number; cut: number }>
  placeholders: number
  prompt: OpeningView['prompt']
}>
export type OpeningSaid = Pick<OpeningTurn, 'role' | 'text'>
export type OpeningFit = Readonly<{
  instructions: string
  history: readonly OpeningSaid[]
  /** How many of the first turns a shorter opening keeps, the longest first, for an upstream that refuses this one. */
  shorter: readonly number[]
  coverage: OpeningCoverage
}>
export type OpeningRequest = Readonly<{
  recipient: Readonly<{ route: string; profile: Adoption; limits: LiveLimits }>
  instructions: Readonly<{ own: string; joint: string }>
}>
/** The tokens of each text as the recipient counts them, and what each turn costs beside its text. */
export type OpeningMeasure<F> = (
  texts: readonly string[],
) => Promise<Outcome<Readonly<{ tokens: readonly number[]; perMessage: number }>, F>>
/** What is told of the messages an opening does not give as they were. */
export type OpeningHandover = Readonly<{
  /** The entries that are themselves told short: an opening tells them again in its own form. */
  folds: ReadonlySet<RecordEntryRef>
  /** What the agent has begun and not answered yet; null when it is at rest. */
  doing: string | null
  /** What was said and done, within about so many tokens; empty when there is nothing to tell. */
  earlier(tokens: number): string
}>

export type OpeningMaterial = Readonly<{
  history: Readonly<{ epoch: EpochId; upper: HistoryUpper; messages: readonly ProjectedMessage[] }>
  prompt: Readonly<{
    blocks: readonly ContentBlock[]
    sections: Coverage['prompt']['sections']
    digest: string
  }>
  policy: RepresentationPolicyPort
}>

const ROLES: Readonly<Partial<Record<Message['role'], OpeningRole>>> = {
  user: 'user',
  assistant: 'assistant',
  system_reminder: 'developer',
  compaction: 'developer',
}

type Said = Readonly<{ text: string; placeholders: number }>

/** The words of one block: its own or its chosen text; a placeholder when it has none. Null: no words of a person or a model. */
function wordsOf(
  message: Message,
  part: MessagePart,
  policy: RepresentationPolicyPort,
): Said | null {
  const judged = judgeContentBlock(part)
  if ('rejected' in judged || judged.ok.kind === 'thinking') return null
  const block = judged.ok
  if (block.kind === 'text') return { text: block.text, placeholders: 0 }
  const alone = { ...message, blocks: [block] } as Message
  const chosen = chooseRepresentations({ messages: [alone], capability: WORDS_ONLY, policy })
  const [taken] = chosen.kind === 'chosen' ? (chosen.messages[0]?.blocks ?? []) : []
  return taken !== undefined && 'kind' in taken && taken.kind === 'text'
    ? { text: taken.text, placeholders: 0 }
    : { text: OPENING_PLACEHOLDERS[block.kind], placeholders: 1 }
}

// A reminder that only tells how things stand is about where the agent works, not something that was said.
const standing = ({ message, delivered }: ProjectedMessage): boolean =>
  message.role === 'system_reminder' && delivered !== true

/** The turns of a history: calls, results and standing reminders are left out, and so is a message left with no words. */
export function openingTurns(
  messages: readonly ProjectedMessage[],
  policy: RepresentationPolicyPort,
): Readonly<{ turns: readonly OpeningTurn[]; placeholders: number }> {
  const turns: OpeningTurn[] = []
  let placeholders = 0
  for (const each of messages) {
    const { message, entry } = each
    const role = ROLES[message.role]
    if (role === undefined || standing(each)) continue
    const said = message.blocks.flatMap(part => {
      const words = wordsOf(message, part, policy)
      return words === null ? [] : [words]
    })
    if (said.length === 0) continue
    placeholders += said.reduce((sum, each) => sum + each.placeholders, 0)
    turns.push({ role, text: said.map(each => each.text).join('\n\n'), from: entry })
  }
  return { turns, placeholders }
}

const systemText = (blocks: readonly ContentBlock[]) =>
  blocks.flatMap(block => (block.kind === 'text' ? [block.text] : [])).join('\n\n')

export function openingOf({ history, prompt, policy }: OpeningMaterial): OpeningView {
  const { messages, epoch, upper } = history
  return {
    instructions: systemText(prompt.blocks),
    ...openingTurns(messages, policy),
    messages,
    history: { epoch, upper },
    prompt: { sections: prompt.sections, digest: prompt.digest },
  }
}

const joined = (system: string, { own, joint }: OpeningRequest['instructions']) =>
  system === '' ? own : `${system}${joint}${own}`

/** No text of so many characters has fewer tokens than these, by far: what is longer is cut before it is counted. */
const CHARS_A_TOKEN = 16
const OF_A_TURN = 1 / 4
const OF_EARLIER = 0.4

function endsOf(text: string, characters: number): string {
  if (text.length <= characters) return text
  const head = Math.floor((characters * 2) / 3)
  const tail = text.length - (characters - head)
  const left = `\n[${String(tail - head)} characters left out]\n`
  return `${text.slice(0, head)}${left}${text.slice(tail)}`.toWellFormed()
}

/** Shortens a text by its own rule until it counts at most so many tokens; every round takes away a tenth or more. */
async function within<F>(
  text: string,
  most: number,
  measure: OpeningMeasure<F>,
  shorten: (text: string, characters: number) => string,
): Promise<Outcome<Readonly<{ text: string; tokens: number }>, F>> {
  let characters = Math.min(text.length, Math.max(0, most) * CHARS_A_TOKEN)
  for (;;) {
    const shown = shorten(text, characters)
    const counted = await measure([shown])
    if ('failure' in counted) return counted
    const [tokens = 0] = counted.ok.tokens
    if (tokens <= most || characters === 0) return succeed({ text: shown, tokens })
    characters = Math.floor(characters * Math.min(0.9, most / tokens))
  }
}

const fromStart = (text: string, characters: number) => text.slice(0, characters).toWellFormed()

/** The instructions cut from the end of the system prompt until they fit beside the node's own words. */
async function fitInstructions<F>(
  system: string,
  request: OpeningRequest,
  measure: OpeningMeasure<F>,
) {
  const most = Number(request.recipient.limits.instructionsTokens)
  const own = request.instructions
  const fitted = await within(
    system,
    most,
    async ([text = '']) => measure([joined(text, own)]),
    fromStart,
  )
  if ('failure' in fitted) return fitted
  const { text, tokens } = fitted.ok
  return succeed({ text, tokens, cut: system.length - text.length })
}

type Kept = Readonly<{ said: readonly OpeningSaid[]; tokens: number; words: number }>

/** The turns from the last one back, as many as fit; one that is much too long shows its two ends. */
async function latest<F>(
  turns: readonly OpeningTurn[],
  room: Readonly<{ tokens: number; messages: number }>,
  measure: OpeningMeasure<F>,
): Promise<Outcome<Kept, F>> {
  const most = Math.floor(room.tokens * OF_A_TURN)
  const near = turns.slice(-Math.max(1, room.messages)).map(turn => ({
    role: turn.role,
    text: endsOf(turn.text, most * CHARS_A_TOKEN),
  }))
  const counted = await measure(near.map(turn => turn.text))
  if ('failure' in counted) return counted
  const { tokens: counts, perMessage } = counted.ok
  const said: OpeningSaid[] = []
  let tokens = 0
  for (let at = near.length - 1; at >= 0 && said.length < room.messages; at -= 1) {
    const turn = near[at]!
    let size = counts[at] ?? 0
    let { text } = turn
    if (size > most) {
      const cut = await within(text, most, measure, endsOf)
      if ('failure' in cut) return cut
      size = cut.ok.tokens
      text = cut.ok.text
    }
    if (tokens + size + perMessage > room.tokens) break
    tokens += size + perMessage
    said.unshift({ role: turn.role, text })
  }
  return succeed({ said, tokens, words: said.length })
}

const developer = (text: string): OpeningSaid => ({ role: 'developer', text })

/** The history as the live model opens on it: as it was when that fits, else told short and then the latest words. */
async function fitHistory<F>(
  { turns }: OpeningView,
  { recipient }: OpeningRequest,
  measure: OpeningMeasure<F>,
  handover: OpeningHandover,
): Promise<Outcome<Readonly<{ kept: Kept; earlier: boolean }>, F>> {
  const messages = Number(recipient.limits.historyMessages)
  const budget = Number(recipient.limits.historyTokens)
  const words = turns.filter(turn => !handover.folds.has(turn.from))
  const last = handover.doing === null ? [] : [developer(handover.doing)]
  const all = [...words, ...last]
  const mayFit =
    words.length === turns.length &&
    all.length <= messages &&
    all.every(({ text }) => text.length <= budget * CHARS_A_TOKEN)
  if (mayFit) {
    const counted = await measure(all.map(turn => turn.text))
    if ('failure' in counted) return counted
    const { tokens: counts, perMessage } = counted.ok
    const tokens = counts.reduce((sum, each) => sum + each + perMessage, 0)
    if (tokens <= budget) {
      const said = all.map(({ role, text }) => ({ role, text }))
      return succeed({ kept: { said, tokens, words: words.length }, earlier: false })
    }
  }
  const measured = async (text: string, most: number, shorten: typeof endsOf) => {
    if (text === '') return succeed({ said: [] as OpeningSaid[], tokens: 0 })
    const fitted = await within(text, most, measure, shorten)
    if ('failure' in fitted) return fitted
    const cost = await measure([])
    if ('failure' in cost) return cost
    const tokens = fitted.ok.tokens + cost.ok.perMessage
    return succeed({ said: [developer(fitted.ok.text)], tokens })
  }
  const share = Math.floor(budget * OF_EARLIER)
  const told = await measured(handover.earlier(share), share, fromStart)
  if ('failure' in told) return told
  const doing = await measured(handover.doing ?? '', Math.floor(budget * OF_A_TURN), fromStart)
  if ('failure' in doing) return doing
  const beside = told.ok.said.length + doing.ok.said.length
  const room = {
    tokens: budget - told.ok.tokens - doing.ok.tokens,
    messages: Math.max(0, messages - beside),
  }
  const near = await latest(words, room, measure)
  if ('failure' in near) return near
  const kept = {
    said: [...told.ok.said, ...near.ok.said, ...doing.ok.said].slice(-messages),
    tokens: told.ok.tokens + near.ok.tokens + doing.ok.tokens,
    words: near.ok.words,
  }
  return succeed({ kept, earlier: told.ok.said.length > 0 })
}

/** The opening of a live call within the limits of its recipient, by the recipient's own count. */
export async function fitOpening<F>(
  view: OpeningView,
  request: OpeningRequest,
  measure: OpeningMeasure<F>,
  handover: OpeningHandover,
): Promise<Outcome<OpeningFit, F>> {
  const instructions = await fitInstructions(view.instructions, request, measure)
  if ('failure' in instructions) return instructions
  const fitted = await fitHistory(view, request, measure, handover)
  if ('failure' in fitted) return fitted
  const { kept, earlier } = fitted.ok
  const { route, profile } = request.recipient
  const sizes = earlier ? [1, 0] : [0]
  return succeed({
    instructions: instructions.ok.text,
    history: kept.said,
    shorter: sizes.filter(size => size < kept.said.length),
    coverage: {
      recipient: { route, profile },
      history: {
        ...view.history,
        read: view.turns.length,
        dropped: view.turns.length - kept.words,
        delivered: kept.words,
        tokens: kept.tokens,
      },
      measurement: 'counted',
      instructions: { tokens: instructions.ok.tokens, cut: instructions.ok.cut },
      placeholders: view.placeholders,
      prompt: view.prompt,
    },
  })
}
